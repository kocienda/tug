//! The ChatGPT sign-in, the OpenAI API key and the Codex CLI, as tugcast asks
//! about them.
//!
//! The sign-in is `tugopenai`'s: one store and one lock, shared with
//! `tugtool openai`, so a refresh made here and one made there never
//! disagree. Its calls block (a short HTTP call, or minutes on the loopback
//! listener while the user is in the browser), so every function here that
//! is not `async` is meant for `tokio::task::spawn_blocking`.
//!
//! Codex is installed by the user and never bundled. It is found where
//! `tugcore::host_tools` looks for any tool the user installs, asked its
//! version, and held to the floor in `capabilities-codex/FLOOR`. When it is
//! missing or too old, the deck is given the one command that suits this Mac.
//!
//! Nothing here logs a token or a key, and no value that leaves this module
//! for the deck carries one: of a key, a surface is told the last four
//! characters.

use parking_lot::{Mutex, MutexGuard};
use std::ffi::OsString;
use std::path::{Path, PathBuf};
use std::process::Stdio;
use std::sync::LazyLock;
use std::sync::atomic::{AtomicU64, Ordering};
use std::time::Duration;

use serde_json::{Value, json};
use tokio::io::{AsyncBufReadExt, AsyncWriteExt, BufReader};
use tokio::sync::watch;
use tugcore::host_tools;
use tugcore::instance::Paths;
use tugopenai::{Account, AccountCredential, SignInCancel, SignInOptions, SignInPrompt};
use tugopenai_core::stream::Model;

use super::agent_bridge::Readiness;

/// The oldest Codex Tug runs against.
pub const CODEX_FLOOR: &str = include_str!("../../../../../capabilities-codex/FLOOR").trim_ascii();
/// The newest Codex whose protocol has been captured.
pub const CODEX_LATEST: &str =
    include_str!("../../../../../capabilities-codex/LATEST").trim_ascii();

/// How long `codex --version` may take before its answer stops being waited
/// for.
const VERSION_TIMEOUT: Duration = Duration::from_secs(5);

/// How long Codex may take to start and list its models.
const CATALOG_TIMEOUT: Duration = Duration::from_secs(10);

// ---------------------------------------------------------------------------
// The sign-in
// ---------------------------------------------------------------------------

/// The accounts as the deck is told of them. It never carries a token or a
/// key. `signed_in`, `reason` and `email` are the ChatGPT sign-in's alone;
/// `account` is what a Codex session runs on.
#[derive(Debug, Clone, PartialEq, Eq, Default)]
pub struct AuthStatus {
    /// `None` when the store could not be read, so the state is unknown.
    pub signed_in: Option<bool>,
    /// Why not, when not: `signed_out`, `no_plan_usage` or `probe_failed`.
    pub reason: Option<&'static str>,
    pub email: Option<String>,
    /// The plan's name. The store does not hold one, so this is `None` until
    /// something that knows it fills it in.
    pub plan_type: Option<String>,
    /// The account in use, `None` when the chosen one cannot be.
    pub account: Option<Account>,
    /// The end of the stored API key, when there is one.
    pub key_last_four: Option<String>,
}

fn status_from(read: Result<tugopenai::Status, tugopenai::OpenaiError>) -> AuthStatus {
    match read {
        Err(e) => {
            tracing::warn!(code = e.code, error = %e.message, "openai credential store unreadable");
            AuthStatus {
                signed_in: None,
                reason: Some("probe_failed"),
                ..AuthStatus::default()
            }
        }
        Ok(status) => {
            // A sign-in without the plan scope is an identity and nothing
            // more: it is told as not signed in, with the reason why.
            let reason = match (status.signed_in, status.plan_usage) {
                (false, _) => Some("signed_out"),
                (true, false) => Some("no_plan_usage"),
                (true, true) => None,
            };
            AuthStatus {
                signed_in: Some(reason.is_none()),
                reason,
                email: status.email,
                plan_type: None,
                account: status.in_use,
                key_last_four: status.key_last_four,
            }
        }
    }
}

/// An account's name on the wire, to the deck and to tugcode.
pub fn account_wire(account: Account) -> &'static str {
    match account {
        Account::Plan => "plan",
        Account::Key => "key",
    }
}

fn account_from_wire(name: &str) -> Option<Account> {
    [Account::Plan, Account::Key]
        .into_iter()
        .find(|account| account_wire(*account) == name)
}

/// The variable other tools read an OpenAI key from. Tug never does.
pub const OPENAI_API_KEY_ENV: &str = "OPENAI_API_KEY";

/// Whether there is a sign-in. No network, and nothing is renewed. Blocking.
pub fn status() -> AuthStatus {
    status_from(tugopenai::credential_status(&Paths::from_env()))
}

/// The `openai_auth_result` body: what the store says, and nothing about any
/// sign-in. It is broadcast to every page whenever one asks, so a page
/// waiting on the browser reads the state from it and goes on waiting.
pub fn auth_result_body(status: &AuthStatus) -> Value {
    json!({
        "action": "openai_auth_result",
        "signedIn": status.signed_in,
        "reason": status.reason,
        "email": status.email,
        "planType": status.plan_type,
        "account": status.account.map(account_wire),
        "keyLastFour": status.key_last_four,
        // Set for other work: the deck says that Tug does not use it.
        "environmentKey": std::env::var_os(OPENAI_API_KEY_ENV).is_some_and(|v| !v.is_empty()),
    })
}

/// The `openai_auth_result` body that answers a sign-in, marked `signIn`:
/// the one reply that ends a page's wait on the browser.
pub fn sign_in_result_body(outcome: &SignInOutcome) -> Value {
    let mut body = auth_result_body(&outcome.status);
    body["signIn"] = json!(true);
    body["firstSignIn"] = json!(outcome.first_sign_in);
    if let Some(error) = &outcome.error {
        body["error"] = json!(error);
    }
    if outcome.cancelled {
        body["cancelled"] = json!(true);
    }
    body
}

/// The answer to a sign-in asked for while another waits: that one's page
/// was brought forward, and its result will answer both.
pub fn sign_in_open_body(status: &AuthStatus) -> Value {
    let mut body = auth_result_body(status);
    body["signIn"] = json!(true);
    body["signInOpen"] = json!(true);
    body
}

/// What a sign-in attempt came to.
#[derive(Default)]
pub struct SignInOutcome {
    pub status: AuthStatus,
    /// True when this sign-in was the first to store a credential on this
    /// machine, which is what shows OpenAI's one-time notice.
    pub first_sign_in: bool,
    /// Why the sign-in did not finish, when it did not.
    pub error: Option<String>,
    /// True when the user cancelled it, which is not a failure: nothing was
    /// asked of OpenAI and nothing changed.
    pub cancelled: bool,
}

/// The sign-in waiting on the browser: the handle that ends it and, once
/// its listener is bound, the page the browser was sent to.
struct OpenSignIn {
    cancel: SignInCancel,
    url: Option<String>,
}

/// One sign-in at a time: the loopback listener is one port and one browser
/// tab. A second request while the first waits brings the first's page
/// forward rather than starting another.
static OPEN_SIGN_IN: Mutex<Option<OpenSignIn>> = Mutex::new(None);

fn open_sign_in() -> MutexGuard<'static, Option<OpenSignIn>> {
    OPEN_SIGN_IN.lock()
}

struct SignInSlot;

impl SignInSlot {
    fn take() -> Option<(Self, SignInCancel)> {
        let mut open = open_sign_in();
        if open.is_some() {
            return None;
        }
        let cancel = SignInCancel::new();
        *open = Some(OpenSignIn {
            cancel: cancel.clone(),
            url: None,
        });
        Some((SignInSlot, cancel))
    }
}

impl Drop for SignInSlot {
    fn drop(&mut self) {
        *open_sign_in() = None;
    }
}

fn open_url(url: &str) -> Result<(), tugopenai::OpenaiError> {
    let opened = std::process::Command::new("/usr/bin/open")
        .arg(url)
        .status()
        .map(|s| s.success())
        .unwrap_or(false);
    if opened {
        Ok(())
    } else {
        Err(tugopenai::OpenaiError {
            code: "browser",
            message: "could not open the browser".to_string(),
        })
    }
}

/// Sign in with ChatGPT: open the browser and wait on the loopback for it to
/// come back. Blocking, for minutes. `None` when a sign-in is already
/// waiting: its page is sent to the browser again, and its result will
/// answer for both.
pub fn sign_in() -> Option<SignInOutcome> {
    let Some((_slot, cancel)) = SignInSlot::take() else {
        bring_open_sign_in_forward();
        return None;
    };
    let paths = Paths::from_env();
    let mut open = |prompt: &SignInPrompt<'_>| {
        if let Some(open) = open_sign_in().as_mut() {
            open.url = Some(prompt.url.to_string());
        }
        open_url(prompt.url)
    };
    let options = SignInOptions {
        cancel: Some(cancel),
        ..SignInOptions::default()
    };
    let outcome = tugopenai::sign_in(&paths, options, &mut open);
    announce_in_use(&paths);
    Some(match outcome {
        Ok(signed_in) => SignInOutcome {
            status: status(),
            first_sign_in: signed_in.registered,
            error: None,
            cancelled: false,
        },
        Err(e) => {
            tracing::warn!(code = e.code, error = %e.message, "openai sign-in did not finish");
            SignInOutcome {
                status: status(),
                first_sign_in: false,
                cancelled: e.code == "cancelled",
                error: Some(e.message),
            }
        }
    })
}

/// Send the waiting sign-in's page to the browser again, which brings it
/// forward. Nothing when no sign-in waits or its listener is not bound yet.
fn bring_open_sign_in_forward() {
    let url = open_sign_in().as_ref().and_then(|open| open.url.clone());
    if let Some(url) = url
        && let Err(e) = open_url(&url)
    {
        tracing::warn!(error = %e.message, "could not bring the open sign-in forward");
    }
}

/// End the sign-in waiting on the browser. Returns whether one was waiting;
/// when one was, its own result reports the cancel. Blocking, briefly.
pub fn cancel_sign_in() -> bool {
    let cancel = open_sign_in().as_ref().map(|open| open.cancel.clone());
    match cancel {
        Some(cancel) => {
            cancel.cancel();
            true
        }
        None => false,
    }
}

/// Sign out. `Ok(revoked)`: whether OpenAI confirmed the session is revoked;
/// the tokens leave this Mac either way. Blocking.
pub fn sign_out() -> Result<bool, String> {
    let paths = Paths::from_env();
    let outcome = tugopenai::sign_out(&paths)
        .map(|out| out.revoked)
        .map_err(|e| e.message);
    announce_in_use(&paths);
    outcome
}

/// What Codex sessions run on, as something to compare: the plan, or one key
/// by its fingerprint, so a key replaced by another reads as a change and no
/// copy of either is held.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum InUse {
    Plan,
    Key(u64),
}

impl InUse {
    fn key(secret: &str) -> Self {
        use std::hash::{DefaultHasher, Hash, Hasher};
        let mut hasher = DefaultHasher::new();
        secret.hash(&mut hasher);
        Self::Key(hasher.finish())
    }
}

/// Told after every change the user makes to the accounts in this Tug. The
/// value is what the change left in use.
static IN_USE: LazyLock<watch::Sender<Option<InUse>>> = LazyLock::new(|| watch::Sender::new(None));

/// Hear of each change from now on. The value held before the first one says
/// nothing: only a change is news.
pub fn account_changes() -> watch::Receiver<Option<InUse>> {
    IN_USE.subscribe()
}

/// Tell running sessions what a change left in use. A store that cannot be
/// read is no news: the sessions stay as they are.
fn announce_in_use(paths: &Paths) {
    match tugopenai::in_use(paths) {
        Ok(in_use) => {
            IN_USE.send_replace(in_use.map(|in_use| match in_use {
                tugopenai::InUse::Plan => InUse::Plan,
                tugopenai::InUse::Key(key) => InUse::key(key.secret()),
            }));
        }
        Err(e) => {
            tracing::warn!(code = e.code, error = %e.message, "the openai account in use could not be read");
        }
    }
}

/// A change to the accounts the deck asked for.
///
/// It has no `Debug`, because adding a key carries one.
pub enum AccountRequest {
    AddKey(String),
    RemoveKey,
    Choose(Account),
}

impl AccountRequest {
    /// Read `openai_add_key`'s payload, `{key}`.
    pub fn add_key(payload: &[u8]) -> Option<Self> {
        #[derive(serde::Deserialize)]
        struct Payload {
            key: String,
        }
        serde_json::from_slice::<Payload>(payload)
            .ok()
            .map(|p| Self::AddKey(p.key))
    }

    /// Read `openai_choose_account`'s payload, `{account: "plan" | "key"}`.
    pub fn choose(payload: &[u8]) -> Option<Self> {
        let payload: Value = serde_json::from_slice(payload).ok()?;
        account_from_wire(payload.get("account")?.as_str()?).map(Self::Choose)
    }

    fn wire(&self) -> &'static str {
        match self {
            Self::AddKey(_) => "add_key",
            Self::RemoveKey => "remove_key",
            Self::Choose(_) => "choose",
        }
    }
}

/// Make the change, and return the `openai_account_result` body that answers
/// it: `ok`, and `code` with `error` when it was refused, or `unchecked` when
/// a key was stored that OpenAI could not be asked about. Blocking, with one
/// network call for a key.
pub fn change_account(request: AccountRequest) -> Value {
    let paths = Paths::from_env();
    let mut body = json!({
        "action": "openai_account_result",
        "request": request.wire(),
        "ok": true,
    });
    let outcome = match request {
        AccountRequest::AddKey(key) => tugopenai::add_key(&paths, &key).map(|a| a.unchecked),
        AccountRequest::RemoveKey => tugopenai::remove_key(&paths).map(|_| None),
        AccountRequest::Choose(account) => {
            tugopenai::choose_account(&paths, account).map(|()| None)
        }
    };
    announce_in_use(&paths);
    match outcome {
        Ok(None) => {}
        Ok(Some(why)) => body["unchecked"] = json!(why),
        Err(e) => {
            tracing::warn!(code = e.code, error = %e.message, "openai account change refused");
            body["ok"] = json!(false);
            body["code"] = json!(e.code);
            body["error"] = json!(e.message);
        }
    }
    body
}

/// The listed models as the deck's model settings read them: the id as
/// `value`, and the reasoning levels as effort.
pub fn capability_models(models: &[Model]) -> Vec<Value> {
    models
        .iter()
        .filter(|m| m.is_listed())
        .map(|m| {
            let mut entry = json!({
                "value": m.slug,
                "displayName": m.display_name.clone().unwrap_or_else(|| m.slug.clone()),
            });
            if let Some(description) = &m.description {
                entry["description"] = json!(description);
            }
            if !m.reasoning_levels.is_empty() {
                entry["supportsEffort"] = json!(true);
                entry["supportedEffortLevels"] = json!(m.reasoning_levels);
            }
            entry
        })
        .collect()
}

/// Work whose one answer reaches everybody who asked. A request that arrives
/// while a run is under way is answered by the next run, which every other
/// request waiting then shares: a run always starts after the request it
/// answers, so none is answered from before a change it was made for.
struct SharedRun {
    asked: AtomicU64,
    /// The newest request a run has started for, held while one runs.
    covered: tokio::sync::Mutex<u64>,
}

impl SharedRun {
    const fn new() -> Self {
        Self {
            asked: AtomicU64::new(0),
            covered: tokio::sync::Mutex::const_new(0),
        }
    }

    /// `None` when a run started for another request has answered this one.
    async fn run<T>(&self, work: impl Future<Output = T>) -> Option<T> {
        let request = self.asked.fetch_add(1, Ordering::SeqCst) + 1;
        let mut covered = self.covered.lock().await;
        if *covered >= request {
            return None;
        }
        *covered = self.asked.load(Ordering::SeqCst);
        Some(work.await)
    }
}

static MODEL_LISTING: SharedRun = SharedRun::new();

/// [`models`] for an answer that is broadcast. Every page that connects sets
/// off a request, and on a key each listing starts a Codex, so a launch's
/// requests share theirs. `None` when another request's answer serves.
pub async fn models_for_broadcast() -> Option<Result<Vec<Value>, String>> {
    MODEL_LISTING.run(models()).await
}

/// The models of the account in use. On the plan OpenAI's list says it all.
/// On a key it is ids alone, so the names and reasoning levels are Codex's,
/// and a model is offered when both lists hold it.
async fn models() -> Result<Vec<Value>, String> {
    enum Listed {
        Plan(Vec<Model>),
        Key(Vec<String>),
    }
    let listed = tokio::task::spawn_blocking(|| {
        let paths = Paths::from_env();
        match tugopenai::account_credential(&paths)? {
            AccountCredential::Plan(_) => tugopenai::models(&paths).map(Listed::Plan),
            AccountCredential::Key(key) => tugopenai::key_model_ids(&key).map(Listed::Key),
        }
    })
    .await
    .map_err(|e| format!("the model list could not be read: {e}"))?
    .map_err(|e| e.message)?;
    match listed {
        Listed::Plan(models) => Ok(capability_models(&models)),
        Listed::Key(ids) => {
            let catalog = tokio::time::timeout(CATALOG_TIMEOUT, codex_model_list())
                .await
                .map_err(|_| "Codex did not list its models in time".to_string())??;
            Ok(capability_models(&key_models(&catalog, &ids)))
        }
    }
}

/// The models of Codex's `model/list` answer that `ids` holds, in Codex's
/// order, with what it hides left out.
fn key_models(catalog: &Value, ids: &[String]) -> Vec<Model> {
    let text = |entry: &Value, field: &str| entry[field].as_str().map(str::to_string);
    catalog["data"]
        .as_array()
        .into_iter()
        .flatten()
        .filter(|m| m["hidden"] != true)
        .filter_map(|m| {
            let slug = text(m, "model").or_else(|| text(m, "id"))?;
            ids.contains(&slug).then(|| Model {
                slug,
                display_name: text(m, "displayName"),
                visibility: None,
                description: text(m, "description"),
                reasoning_levels: m["supportedReasoningEfforts"]
                    .as_array()
                    .into_iter()
                    .flatten()
                    .filter_map(|level| text(level, "reasoningEffort"))
                    .collect(),
            })
        })
        .collect()
}

/// Codex's `model/list`, from an app-server started for the question in a
/// home that is thrown away. It is given no credential: the catalog does not
/// depend on one, so the key goes nowhere it is not needed.
async fn codex_model_list() -> Result<Value, String> {
    let failed = |what: &str| format!("Codex could not list its models: {what}");
    let home = tempfile::tempdir().map_err(|e| failed(&e.to_string()))?;
    let mut child = tokio::process::Command::new(codex_executable())
        .args(["app-server", "--listen", "stdio://"])
        .current_dir(home.path())
        .env("CODEX_HOME", home.path())
        .env_remove(OPENAI_API_KEY_ENV)
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::null())
        .kill_on_drop(true)
        .spawn()
        .map_err(|e| failed(&e.to_string()))?;
    let (Some(mut stdin), Some(stdout)) = (child.stdin.take(), child.stdout.take()) else {
        return Err(failed("it has no standard streams"));
    };
    let asked = [
        json!({"id": 1, "method": "initialize", "params": {
            "clientInfo": {"name": "tug", "title": "Tug", "version": "1"},
        }}),
        json!({"method": "initialized"}),
        json!({"id": 2, "method": "model/list", "params": {}}),
    ];
    let asked: String = asked.iter().map(|m| format!("{m}\n")).collect();
    stdin
        .write_all(asked.as_bytes())
        .await
        .map_err(|e| failed(&e.to_string()))?;
    let mut lines = BufReader::new(stdout).lines();
    let answer = loop {
        match lines.next_line().await {
            Ok(Some(line)) => {
                let message: Value = serde_json::from_str(&line).unwrap_or_default();
                if message["id"] == 2 && message.get("method").is_none() {
                    break message
                        .get("result")
                        .cloned()
                        .ok_or_else(|| failed("it refused"));
                }
            }
            Ok(None) => break Err(failed("it exited")),
            Err(e) => break Err(failed(&e.to_string())),
        }
    };
    // Gone before its home is.
    let _ = child.kill().await;
    answer
}

/// What one Codex process spends: the plan's token and when it stops
/// working, or an API key, which does not. Its `Debug` shows neither secret.
#[derive(Clone, PartialEq, Eq)]
pub struct OpenaiCredential {
    account: Account,
    secret: String,
    expires_at: Option<i64>,
}

impl OpenaiCredential {
    /// The plan's access token, which stops working at `expires_at`, in unix
    /// seconds.
    pub fn plan(access_token: String, expires_at: i64) -> Self {
        Self {
            account: Account::Plan,
            secret: access_token,
            expires_at: Some(expires_at),
        }
    }

    pub fn key(key: String) -> Self {
        Self {
            account: Account::Key,
            secret: key,
            expires_at: None,
        }
    }

    pub fn account(&self) -> Account {
        self.account
    }

    /// This credential's account, to compare with a change's.
    pub fn in_use(&self) -> InUse {
        match self.account {
            Account::Plan => InUse::Plan,
            Account::Key => InUse::key(&self.secret),
        }
    }

    /// The bearer itself, for the child's environment and nothing else.
    pub fn secret(&self) -> &str {
        &self.secret
    }

    pub fn expires_at(&self) -> Option<i64> {
        self.expires_at
    }
}

impl std::fmt::Debug for OpenaiCredential {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.debug_struct("OpenaiCredential")
            .field("account", &self.account)
            .field("expires_at", &self.expires_at)
            .finish_non_exhaustive()
    }
}

/// What a Codex process is started with, from the account in use: a plan's
/// token, renewed first when it is spent, or the key. Otherwise the reason no
/// Codex session can start. A version probe that did not answer does not
/// stand in the way: the spawn finds out.
pub async fn spawn_credential() -> Result<OpenaiCredential, Readiness> {
    match codex_readiness().await {
        Readiness::Ready | Readiness::Unknown => {}
        other => return Err(other),
    }
    let fetched =
        tokio::task::spawn_blocking(|| tugopenai::account_credential(&Paths::from_env())).await;
    match fetched {
        Ok(Ok(AccountCredential::Plan(credential))) => {
            let expires_at = credential.expires_at();
            Ok(OpenaiCredential::plan(credential.access_token, expires_at))
        }
        Ok(Ok(AccountCredential::Key(key))) => Ok(OpenaiCredential::key(key.secret().to_string())),
        Ok(Err(e)) if matches!(e.code, "signed_out" | "no_plan_usage") => Err(Readiness::SignedOut),
        Ok(Err(e)) => {
            tracing::warn!(code = e.code, error = %e.message, "openai credential unavailable");
            Err(Readiness::Unknown)
        }
        Err(_) => Err(Readiness::Unknown),
    }
}

// ---------------------------------------------------------------------------
// Codex
// ---------------------------------------------------------------------------

/// Where `codex` is, when it is anywhere Tug looks: `PATH`, then
/// `~/.local/bin`, then Homebrew's two prefixes. A GUI launch's `PATH` is
/// launchd's, which holds none of them.
pub fn codex_path() -> Option<PathBuf> {
    host_tools::tool_executable("codex")
}

/// OpenAI's own installer, which needs nothing else on the Mac. It puts
/// `codex` in `~/.local/bin`, and run again it updates it.
const CODEX_INSTALLER: &str = "curl -fsSL https://chatgpt.com/codex/install.sh | sh";
const CODEX_BREW_INSTALL: &str = "brew install --cask codex";

/// The command that updates the `codex` at `followed`, its symlinks followed,
/// by the way it was installed: a second copy installed another way could lose
/// to this one on `PATH`, and nothing would have changed.
fn codex_update_command(followed: &Path) -> &'static str {
    let parts: Vec<_> = followed.iter().collect();
    let has = |name: &str| parts.iter().any(|part| *part == name);
    let in_brew = |cellar: &str| {
        parts
            .windows(2)
            .any(|pair| pair[0] == cellar && pair[1] == "codex")
    };
    if in_brew("Caskroom") {
        "brew upgrade --cask codex"
    } else if in_brew("Cellar") {
        "brew upgrade codex"
    } else if has(".bun") {
        "bun install -g @openai/codex@latest"
    } else if has("node_modules") {
        "npm install -g @openai/codex@latest"
    } else {
        CODEX_INSTALLER
    }
}

/// The one command to show for `codex`, run by the user in a terminal and
/// never by Tug: the install that suits this Mac when there is none, the
/// update for the one that is here when it is too old or does not answer, and
/// nothing when it is fine. `followed` is where it is, its symlinks followed.
pub fn codex_command(
    version: &CodexVersion,
    followed: Option<&Path>,
    homebrew: bool,
) -> Option<&'static str> {
    if let CodexVersion::Installed(installed) = version
        && !below_floor(installed)
    {
        return None;
    }
    Some(match followed {
        Some(followed) => codex_update_command(followed),
        None if homebrew => CODEX_BREW_INSTALL,
        None => CODEX_INSTALLER,
    })
}

/// The `codex` to run: its resolved path, else the bare name, which fails
/// with the standard "not found" a caller already handles.
pub fn codex_executable() -> OsString {
    codex_path()
        .map(PathBuf::into_os_string)
        .unwrap_or_else(|| OsString::from("codex"))
}

/// What asking `codex` for its version came to.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum CodexVersion {
    /// No `codex` could be run.
    Missing,
    /// It ran and did not answer in time, or answered something that is not
    /// a version.
    Unreadable,
    Installed(String),
}

/// Read a version out of `codex --version`, which answers `codex-cli 0.179.0`.
fn parse_codex_version(text: &str) -> Option<String> {
    tugcore::version::parse_version_after_words(text, 1)
        .or_else(|| tugcore::version::parse_leading_version(text))
}

/// Ask the installed `codex` its version.
pub async fn codex_installed_version() -> CodexVersion {
    let mut command = tokio::process::Command::new(codex_executable());
    command.arg("--version").kill_on_drop(true);
    match tokio::time::timeout(VERSION_TIMEOUT, command.output()).await {
        Err(_) => CodexVersion::Unreadable,
        Ok(Err(e)) if e.kind() == std::io::ErrorKind::NotFound => CodexVersion::Missing,
        Ok(Err(_)) => CodexVersion::Unreadable,
        Ok(Ok(output)) => match parse_codex_version(&String::from_utf8_lossy(&output.stdout)) {
            Some(version) => CodexVersion::Installed(version),
            None => CodexVersion::Unreadable,
        },
    }
}

/// `MAJOR.MINOR.PATCH` as numbers, a pre-release suffix on the patch dropped.
fn version_triple(version: &str) -> Option<(u64, u64, u64)> {
    let mut parts = version.splitn(3, '.');
    let major = parts.next()?.parse().ok()?;
    let minor = parts.next()?.parse().ok()?;
    let patch = parts.next()?.split(['-', '+', '.']).next()?.parse().ok()?;
    Some((major, minor, patch))
}

/// Whether `installed` is older than Tug runs against. A version that cannot
/// be read as numbers is not held against it.
fn below_floor(installed: &str) -> bool {
    matches!(
        (version_triple(installed), version_triple(CODEX_FLOOR)),
        (Some(have), Some(floor)) if have < floor
    )
}

/// Whether a Codex session can start, from what the version probe and the
/// store answered. An install problem is told before an account one, since
/// signing in does not help a machine with no Codex. An account that is held
/// and not in use does not count: only the user moves a session onto it.
pub fn readiness_from(version: &CodexVersion, auth: &AuthStatus) -> Readiness {
    match version {
        CodexVersion::Missing => return Readiness::Missing,
        CodexVersion::Installed(installed) if below_floor(installed) => {
            return Readiness::BelowFloor {
                installed: installed.clone(),
                floor: CODEX_FLOOR.to_string(),
            };
        }
        CodexVersion::Installed(_) | CodexVersion::Unreadable => {}
    }
    match (auth.signed_in, auth.account) {
        (None, _) => Readiness::Unknown,
        (Some(_), None) => Readiness::SignedOut,
        _ if *version == CodexVersion::Unreadable => Readiness::Unknown,
        _ => Readiness::Ready,
    }
}

/// Whether a Codex session can start on this machine now.
pub async fn codex_readiness() -> Readiness {
    let (version, auth) = tokio::join!(
        codex_installed_version(),
        tokio::task::spawn_blocking(status),
    );
    let auth = auth.unwrap_or(AuthStatus {
        signed_in: None,
        reason: Some("probe_failed"),
        ..AuthStatus::default()
    });
    readiness_from(&version, &auth)
}

/// The `codex_version_result` body: what `codex` is here, beside the command
/// that installs or updates it when it has to be.
pub fn version_result_body(version: &CodexVersion, path: Option<&Path>, homebrew: bool) -> Value {
    let followed = path.map(host_tools::follow_links);
    json!({
        "action": "codex_version_result",
        "installed": match version {
            CodexVersion::Installed(v) => Some(v.as_str()),
            _ => None,
        },
        "floor": CODEX_FLOOR,
        "latest": CODEX_LATEST,
        "path": path.map(|p| p.to_string_lossy().into_owned()),
        "command": codex_command(version, followed.as_deref(), homebrew),
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    fn signed_in() -> AuthStatus {
        AuthStatus {
            signed_in: Some(true),
            account: Some(Account::Plan),
            ..AuthStatus::default()
        }
    }

    fn signed_out() -> AuthStatus {
        status_from(Ok(tugopenai::Status::default()))
    }

    fn installed(version: &str) -> CodexVersion {
        CodexVersion::Installed(version.to_string())
    }

    #[test]
    fn the_openai_floor_and_latest_are_the_files_trimmed_text() {
        let root = Path::new(env!("CARGO_MANIFEST_DIR")).join("../../../capabilities-codex");
        let read = |name: &str| std::fs::read_to_string(root.join(name)).unwrap();
        assert_eq!(CODEX_FLOOR, read("FLOOR").trim());
        assert_eq!(CODEX_LATEST, read("LATEST").trim());
        assert!(version_triple(CODEX_FLOOR).is_some());
        assert!(version_triple(CODEX_LATEST) >= version_triple(CODEX_FLOOR));
    }

    #[test]
    fn openai_only_an_answer_to_a_sign_in_is_marked_as_one() {
        // A status read is broadcast to every page whenever one asks, and
        // must not end the wait of a page whose sign-in is in the browser.
        assert_eq!(auth_result_body(&signed_out()).get("signIn"), None);

        let ended = sign_in_result_body(&SignInOutcome {
            status: signed_in(),
            first_sign_in: true,
            ..SignInOutcome::default()
        });
        assert_eq!(ended["signIn"], true);
        assert_eq!(ended["signedIn"], true);
        assert_eq!(ended["firstSignIn"], true);
        assert_eq!(ended.get("error"), None);
        assert_eq!(ended.get("cancelled"), None);

        let cancelled = sign_in_result_body(&SignInOutcome {
            status: signed_out(),
            cancelled: true,
            error: Some("the sign-in was cancelled".to_string()),
            ..SignInOutcome::default()
        });
        assert_eq!(cancelled["signIn"], true);
        assert_eq!(cancelled["cancelled"], true);
        assert_eq!(cancelled["error"], "the sign-in was cancelled");

        let open = sign_in_open_body(&signed_out());
        assert_eq!(open["signIn"], true);
        assert_eq!(open["signInOpen"], true);
    }

    #[test]
    fn openai_codex_readiness_follows_the_version_and_the_sign_in() {
        assert_eq!(
            readiness_from(&CodexVersion::Missing, &signed_in()),
            Readiness::Missing
        );
        assert_eq!(
            readiness_from(&installed("0.165.9"), &signed_in()),
            Readiness::BelowFloor {
                installed: "0.165.9".to_string(),
                floor: CODEX_FLOOR.to_string(),
            }
        );
        assert_eq!(
            readiness_from(&installed("0.166.0"), &signed_in()),
            Readiness::Ready
        );
        assert_eq!(
            readiness_from(&installed("0.179.0"), &signed_in()),
            Readiness::Ready
        );
        assert_eq!(
            readiness_from(&installed("0.179.0"), &signed_out()),
            Readiness::SignedOut
        );
        assert_eq!(
            readiness_from(&CodexVersion::Unreadable, &signed_in()),
            Readiness::Unknown
        );
        // No Codex is told before no sign-in.
        assert_eq!(
            readiness_from(&CodexVersion::Missing, &signed_out()),
            Readiness::Missing
        );
    }

    #[test]
    fn openai_sign_in_without_the_plan_scope_is_not_signed_in() {
        let status = status_from(Ok(tugopenai::Status {
            signed_in: true,
            plan_usage: false,
            email: Some("someone@example.com".to_string()),
            expires_at: Some(10),
            ..tugopenai::Status::default()
        }));
        assert_eq!(status.signed_in, Some(false));
        assert_eq!(status.reason, Some("no_plan_usage"));
        assert_eq!(
            readiness_from(&installed("0.179.0"), &status),
            Readiness::SignedOut
        );
    }

    #[test]
    fn openai_readiness_follows_the_account_in_use_and_not_the_one_held() {
        let read = |plan: bool, in_use: Option<Account>| {
            readiness_from(
                &installed("0.179.0"),
                &status_from(Ok(tugopenai::Status {
                    signed_in: plan,
                    plan_usage: plan,
                    in_use,
                    key_last_four: Some("wxyz".to_string()),
                    ..tugopenai::Status::default()
                })),
            )
        };
        assert_eq!(read(false, Some(Account::Key)), Readiness::Ready);
        // A key is stored, and the plan that was in use has ended.
        assert_eq!(read(false, None), Readiness::SignedOut);
        // A plan is signed in, and the key that was in use was removed.
        assert_eq!(read(true, None), Readiness::SignedOut);
    }

    #[test]
    fn openai_a_credential_shows_neither_secret_and_a_key_has_no_expiry() {
        let key = OpenaiCredential::key("sk-secret-key".to_string());
        assert_eq!(key.expires_at(), None);
        let plan = OpenaiCredential::plan("secret-token".to_string(), 1_800_000_000);
        let shown = format!("{key:?} {plan:?}");
        assert!(!shown.contains("secret"), "{shown}");
        assert!(
            shown.contains("Key") && shown.contains("1800000000"),
            "{shown}"
        );
    }

    #[test]
    fn openai_account_requests_are_read_from_their_payloads() {
        assert!(matches!(
            AccountRequest::add_key(br#"{"action":"openai_add_key","key":"sk-1"}"#),
            Some(AccountRequest::AddKey(k)) if k == "sk-1"
        ));
        assert!(AccountRequest::add_key(br#"{"key":7}"#).is_none());
        assert!(matches!(
            AccountRequest::choose(br#"{"account":"key"}"#),
            Some(AccountRequest::Choose(Account::Key))
        ));
        assert!(AccountRequest::choose(br#"{"account":"other"}"#).is_none());
    }

    #[test]
    fn openai_a_key_is_chosen_and_removed_and_no_answer_or_status_carries_it() {
        const KEY: &str = "sk-test-0123456789-wxyz";
        let dir = tempfile::tempdir().unwrap();
        let file = dir.path().join("credential.json");
        // SAFETY: nextest runs each test in its own process, so no other
        // thread reads the environment while it is set.
        unsafe {
            std::env::set_var("TUG_DATA_DIR", dir.path());
            std::env::set_var("TUG_OPENAI_CREDENTIAL_FILE", &file);
            std::env::set_var(OPENAI_API_KEY_ENV, "sk-exported-for-other-work");
        }
        let refused = change_account(AccountRequest::Choose(Account::Key));
        assert_eq!(refused["ok"], false);
        assert_eq!(refused["code"], "no_key");
        // Text that is no key is refused before OpenAI is asked.
        let refused = change_account(AccountRequest::AddKey("sk-short".to_string()));
        assert_eq!(refused["request"], "add_key");
        assert_eq!(refused["code"], "not_a_key");
        assert!(!refused.to_string().contains("sk-short"));

        // Stored, and in use by nothing until it is chosen.
        std::fs::write(&file, json!({"api_key": KEY}).to_string()).unwrap();
        let held = auth_result_body(&status());
        assert_eq!(held["account"], Value::Null);
        assert_eq!(held["keyLastFour"], "wxyz");
        assert_eq!(held["environmentKey"], true);

        assert_eq!(
            change_account(AccountRequest::Choose(Account::Key))["ok"],
            true
        );
        let chosen = auth_result_body(&status());
        assert_eq!(chosen["account"], "key");
        assert_eq!(chosen["signedIn"], false);
        assert!(!chosen.to_string().contains("sk-"), "{chosen}");

        // Running sessions hear of the choice as the credential they would
        // be started with, and of the removal as nothing in use.
        let mut changes = account_changes();
        let told = *changes.borrow_and_update();
        assert!(told == Some(OpenaiCredential::key(KEY.to_string()).in_use()));
        assert!(told != Some(OpenaiCredential::key("sk-another-key".to_string()).in_use()));
        assert_eq!(change_account(AccountRequest::RemoveKey)["ok"], true);
        assert!(changes.has_changed().unwrap());
        assert!(changes.borrow_and_update().is_none());
        let removed = auth_result_body(&status());
        assert_eq!(removed["account"], Value::Null);
        assert_eq!(removed["keyLastFour"], Value::Null);
    }

    #[test]
    fn openai_codex_version_is_read_from_its_own_dialect() {
        assert_eq!(
            parse_codex_version("codex-cli 0.179.0\n"),
            Some("0.179.0".to_string())
        );
        assert_eq!(parse_codex_version("0.166.0"), Some("0.166.0".to_string()));
        assert_eq!(parse_codex_version("usage: codex"), None);
        assert_eq!(version_triple("0.180.0-alpha.2"), Some((0, 180, 0)));
    }

    #[test]
    fn openai_models_keeps_listed_models_and_reads_levels_as_effort() {
        // The shape `GET /v1/models` answers under a plan token.
        let body = json!({"models": [
            {
                "slug": "gpt-6.3-astra",
                "display_name": "GPT-6.3-Astra",
                "description": "Our most capable and intuitive model.",
                "visibility": "list",
                "default_reasoning_level": "medium",
                "supported_reasoning_levels": [
                    {"effort": "low", "description": "Fast responses with lighter reasoning"},
                    {"effort": "medium", "description": "Balances speed and reasoning depth"},
                ],
            },
            {"slug": "gpt-reserve", "display_name": "Reserve", "visibility": "hide",
             "supported_reasoning_levels": [{"effort": "low"}]},
            {"slug": "plain", "visibility": "list"},
        ]});
        let models = capability_models(&tugopenai_core::stream::read_models(&body));
        assert_eq!(
            models,
            vec![
                json!({
                    "value": "gpt-6.3-astra",
                    "displayName": "GPT-6.3-Astra",
                    "description": "Our most capable and intuitive model.",
                    "supportsEffort": true,
                    "supportedEffortLevels": ["low", "medium"],
                }),
                json!({"value": "plain", "displayName": "plain"}),
            ]
        );
    }

    #[tokio::test]
    async fn openai_requests_that_arrive_during_a_listing_share_the_next_one() {
        let shared = SharedRun::new();
        let runs = AtomicU64::new(0);
        let ask = || {
            shared.run(async {
                tokio::task::yield_now().await;
                runs.fetch_add(1, Ordering::SeqCst)
            })
        };
        let (first, second, third, fourth) = tokio::join!(ask(), ask(), ask(), ask());
        assert_eq!(
            [first, second, third, fourth],
            [Some(0), Some(1), None, None]
        );
        // One asked for after they are done is a listing of its own.
        assert_eq!(ask().await, Some(2));
    }

    /// The answer Codex gave `method` in one probe of the capture.
    fn recorded_answer(probe: &str, method: &str) -> Value {
        let path = Path::new(env!("CARGO_MANIFEST_DIR"))
            .join("../../../capabilities-codex")
            .join(CODEX_LATEST)
            .join("traffic.jsonl");
        let text = std::fs::read_to_string(path).unwrap();
        let lines: Vec<Value> = text
            .lines()
            .filter(|line| line.contains(probe))
            .map(|line| serde_json::from_str(line).unwrap())
            .collect();
        let id = &lines
            .iter()
            .find(|l| l["dir"] == "send" && l["msg"]["method"] == method)
            .unwrap()["msg"]["id"];
        lines
            .iter()
            .find(|l| l["dir"] == "recv" && &l["msg"]["id"] == id)
            .unwrap()["msg"]["result"]
            .clone()
    }

    #[test]
    fn openai_models_on_a_key_are_the_ones_both_lists_hold() {
        let catalog = recorded_answer("key-models", "model/list");
        // `codex-auto-review` is hidden, and OpenAI's list has models that
        // are not for Codex at all.
        let ids = ["gpt-5.5", "gpt-6.3-astra", "codex-auto-review", "whisper-1"].map(String::from);
        let models = capability_models(&key_models(&catalog, &ids));
        let values: Vec<_> = models
            .iter()
            .map(|m| m["value"].as_str().unwrap())
            .collect();
        assert_eq!(values, ["gpt-6.3-astra", "gpt-5.5"]);
        assert_eq!(models[1]["displayName"], "GPT-5.5");
        assert_eq!(
            models[1]["supportedEffortLevels"],
            json!(["low", "medium", "high", "xhigh"])
        );
        assert!(key_models(&json!({}), &ids).is_empty());
    }

    #[test]
    fn openai_codex_install_names_homebrew_only_to_a_mac_that_has_it() {
        let missing = CodexVersion::Missing;
        assert_eq!(
            codex_command(&missing, None, true),
            Some("brew install --cask codex")
        );
        assert_eq!(
            codex_command(&missing, None, false),
            Some("curl -fsSL https://chatgpt.com/codex/install.sh | sh")
        );
    }

    #[test]
    fn openai_an_old_codex_is_updated_the_way_it_was_installed() {
        let old = installed("0.150.0");
        for (followed, command) in [
            (
                "/opt/homebrew/Caskroom/codex/0.150.0/bin/codex",
                "brew upgrade --cask codex",
            ),
            (
                "/usr/local/Cellar/codex/0.150.0/bin/codex",
                "brew upgrade codex",
            ),
            // npm's prefix is Homebrew's when its node is, and is npm's still.
            (
                "/opt/homebrew/lib/node_modules/@openai/codex/bin/codex.js",
                "npm install -g @openai/codex@latest",
            ),
            (
                "/Users/a/.bun/install/global/node_modules/@openai/codex/bin/codex.js",
                "bun install -g @openai/codex@latest",
            ),
            (
                "/Users/a/.codex/packages/standalone/releases/0.150.0/bin/codex",
                CODEX_INSTALLER,
            ),
        ] {
            for homebrew in [true, false] {
                assert_eq!(
                    codex_command(&old, Some(Path::new(followed)), homebrew),
                    Some(command),
                    "{followed}"
                );
            }
        }
        let cask = Path::new("/opt/homebrew/Caskroom/codex/0.179.0/bin/codex");
        assert_eq!(codex_command(&installed("0.179.0"), Some(cask), true), None);
        // One that is here and does not answer is put right the same way.
        assert_eq!(
            codex_command(&CodexVersion::Unreadable, Some(cask), true),
            Some("brew upgrade --cask codex")
        );
    }

    #[test]
    fn openai_the_version_answer_reads_the_install_through_its_link() {
        let dir = tempfile::tempdir().unwrap();
        let real = dir.path().join("lib/node_modules/@openai/codex/bin");
        std::fs::create_dir_all(&real).unwrap();
        std::fs::write(real.join("codex.js"), "").unwrap();
        let link = dir.path().join("codex");
        std::os::unix::fs::symlink(real.join("codex.js"), &link).unwrap();
        let body = version_result_body(&installed("0.150.0"), Some(&link), true);
        assert_eq!(body["path"], link.to_string_lossy().as_ref());
        assert_eq!(body["command"], "npm install -g @openai/codex@latest");
        let current = version_result_body(&installed("0.179.0"), Some(&link), true);
        assert_eq!(current["command"], Value::Null);
    }

    #[test]
    fn openai_auth_result_for_an_empty_store_says_signed_out_and_holds_no_token() {
        let dir = tempfile::tempdir().unwrap();
        // SAFETY: nextest runs each test in its own process, so no other
        // thread reads the environment while it is set.
        unsafe {
            std::env::set_var("TUG_DATA_DIR", dir.path());
            std::env::set_var(
                "TUG_OPENAI_CREDENTIAL_FILE",
                dir.path().join("credential.json"),
            );
        }
        let body = auth_result_body(&status());
        assert_eq!(body["action"], "openai_auth_result");
        assert_eq!(body["signedIn"], false);
        assert_eq!(body["reason"], "signed_out");
        assert_eq!(body.get("firstSignIn"), None);
        let keys: Vec<&String> = body.as_object().unwrap().keys().collect();
        assert!(
            keys.iter().all(|k| !k.to_lowercase().contains("token")),
            "{keys:?}"
        );
    }
}
