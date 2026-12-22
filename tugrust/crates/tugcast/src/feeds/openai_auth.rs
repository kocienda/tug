//! The ChatGPT sign-in and the Codex CLI, as tugcast asks about them.
//!
//! The sign-in is `tugopenai`'s: one store and one lock, shared with
//! `tugtool openai`, so a refresh made here and one made there never
//! disagree. Its calls block (a short HTTP call, or minutes on the loopback
//! listener while the user is in the browser), so every function here that
//! is not `async` is meant for `tokio::task::spawn_blocking`.
//!
//! Codex is installed by the user and never bundled. It is found the way
//! `claude` is, asked its version, and held to the floor in
//! `capabilities-codex/FLOOR`.
//!
//! Nothing here logs a token, and no value that leaves this module for the
//! deck carries one.

use parking_lot::{Mutex, MutexGuard};
use std::ffi::OsString;
use std::path::{Path, PathBuf};
use std::time::Duration;

use serde_json::{Value, json};
use tugcore::instance::Paths;
use tugopenai::{SignInCancel, SignInOptions, SignInPrompt};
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

// ---------------------------------------------------------------------------
// The sign-in
// ---------------------------------------------------------------------------

/// The sign-in as the deck is told of it. It never carries a token.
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
        Ok(status) if !status.signed_in => AuthStatus {
            signed_in: Some(false),
            reason: Some("signed_out"),
            ..AuthStatus::default()
        },
        // A sign-in without the plan scope is an identity and nothing more:
        // it is told as not signed in, with the reason that says why.
        Ok(status) if !status.plan_usage => AuthStatus {
            signed_in: Some(false),
            reason: Some("no_plan_usage"),
            email: status.email,
            plan_type: None,
        },
        Ok(status) => AuthStatus {
            signed_in: Some(true),
            reason: None,
            email: status.email,
            plan_type: None,
        },
    }
}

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
    tugopenai::sign_out(&Paths::from_env())
        .map(|out| out.revoked)
        .map_err(|e| e.message)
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

/// The account's listed models. One network call, and a refresh first when
/// the access token is spent. Blocking.
pub fn models() -> Result<Vec<Value>, String> {
    tugopenai::models(&Paths::from_env())
        .map(|models| capability_models(&models))
        .map_err(|e| e.message)
}

/// An access token for one Codex process, and when it stops working. Its
/// `Debug` shows no token.
#[derive(Clone, PartialEq, Eq)]
pub struct OpenaiToken {
    pub access_token: String,
    /// Unix seconds at which the token expires.
    pub expires_at: i64,
}

impl std::fmt::Debug for OpenaiToken {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.debug_struct("OpenaiToken")
            .field("expires_at", &self.expires_at)
            .finish_non_exhaustive()
    }
}

/// The token a Codex process is started with, renewed first when it is
/// spent, or the reason no Codex session can start. A version probe that
/// did not answer does not stand in the way: the spawn finds out.
pub async fn fresh_token() -> Result<OpenaiToken, Readiness> {
    match codex_readiness().await {
        Readiness::Ready | Readiness::Unknown => {}
        other => return Err(other),
    }
    let fetched =
        tokio::task::spawn_blocking(|| tugopenai::fresh_credential(&Paths::from_env())).await;
    match fetched {
        Ok(Ok(credential)) => Ok(OpenaiToken {
            expires_at: credential.expires_at(),
            access_token: credential.access_token,
        }),
        Ok(Err(e)) if matches!(e.code, "signed_out" | "no_plan_usage") => Err(Readiness::SignedOut),
        Ok(Err(e)) => {
            tracing::warn!(code = e.code, error = %e.message, "openai token unavailable");
            Err(Readiness::Unknown)
        }
        Err(_) => Err(Readiness::Unknown),
    }
}

// ---------------------------------------------------------------------------
// Codex
// ---------------------------------------------------------------------------

fn codex_in(path: Option<OsString>, fallbacks: &[&Path]) -> Option<PathBuf> {
    if let Some(path) = path {
        for dir in std::env::split_paths(&path) {
            let candidate = dir.join("codex");
            if candidate.is_file() {
                return Some(candidate);
            }
        }
    }
    fallbacks
        .iter()
        .map(|dir| dir.join("codex"))
        .find(|candidate| candidate.is_file())
}

/// Where `codex` is, when it is anywhere Tug looks: `PATH`, then Homebrew's
/// two prefixes. A GUI launch's `PATH` is launchd's, which holds neither.
pub fn codex_path() -> Option<PathBuf> {
    codex_in(
        std::env::var_os("PATH"),
        &[Path::new("/opt/homebrew/bin"), Path::new("/usr/local/bin")],
    )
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

/// Whether a Codex session can start, from what the version probe and the
/// store answered. An install problem is told before a sign-in one, since
/// signing in does not help a machine with no Codex.
pub fn readiness_from(version: &CodexVersion, auth: &AuthStatus) -> Readiness {
    match version {
        CodexVersion::Missing => return Readiness::Missing,
        CodexVersion::Installed(installed) => {
            match (version_triple(installed), version_triple(CODEX_FLOOR)) {
                (Some(have), Some(floor)) if have < floor => {
                    return Readiness::BelowFloor {
                        installed: installed.clone(),
                        floor: CODEX_FLOOR.to_string(),
                    };
                }
                _ => {}
            }
        }
        CodexVersion::Unreadable => {}
    }
    match auth.signed_in {
        Some(false) => Readiness::SignedOut,
        None => Readiness::Unknown,
        Some(true) if *version == CodexVersion::Unreadable => Readiness::Unknown,
        Some(true) => Readiness::Ready,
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

/// The `codex_version_result` body.
pub fn version_result_body(version: &CodexVersion, path: Option<&Path>) -> Value {
    json!({
        "action": "codex_version_result",
        "installed": match version {
            CodexVersion::Installed(v) => Some(v.as_str()),
            _ => None,
        },
        "floor": CODEX_FLOOR,
        "latest": CODEX_LATEST,
        "path": path.map(|p| p.to_string_lossy().into_owned()),
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    fn signed_in() -> AuthStatus {
        AuthStatus {
            signed_in: Some(true),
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
        }));
        assert_eq!(status.signed_in, Some(false));
        assert_eq!(status.reason, Some("no_plan_usage"));
        assert_eq!(
            readiness_from(&installed("0.179.0"), &status),
            Readiness::SignedOut
        );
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

    #[test]
    fn openai_codex_is_found_on_the_path_before_the_fallbacks() {
        let on_path = tempfile::tempdir().unwrap();
        let fallback = tempfile::tempdir().unwrap();
        std::fs::write(fallback.path().join("codex"), "").unwrap();
        let path = Some(on_path.path().as_os_str().to_owned());
        assert_eq!(
            codex_in(path.clone(), &[fallback.path()]),
            Some(fallback.path().join("codex"))
        );
        std::fs::write(on_path.path().join("codex"), "").unwrap();
        assert_eq!(
            codex_in(path, &[fallback.path()]),
            Some(on_path.path().join("codex"))
        );
        assert_eq!(codex_in(None, &[]), None);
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
