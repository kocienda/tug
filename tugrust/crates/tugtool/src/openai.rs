//! `tugtool openai login|status|models|request|refresh|logout` — Sign in with
//! ChatGPT, driven end to end from the command line.
//!
//! This is the first proof of the second session engine
//! (`briefs/second-session-engine-brief.md`, [B11] and [B16]): it runs the
//! documented sign-in against a real account, keeps and renews the tokens,
//! lists the account's models and streams one request. The protocol is
//! `tugopenai-core`; this file is the network, the loopback listener and the
//! store.
//!
//! **The store.** One record, machine-wide: the registration OpenAI issued
//! (which outlives a sign-out, so the next sign-in reuses it) and the tokens.
//! It lives in the login Keychain. Every read-renew-write happens under one
//! file lock, because a refresh token is replaced each time it is used and a
//! reused one ends the sign-in. `TUG_OPENAI_CREDENTIAL_FILE` names a file to
//! use in the Keychain's place, written `0600`, for a test or a scratch run.
//!
//! No verb here prints a token, and none puts one on a command line.

use std::fs::{self, File, OpenOptions};
use std::io::{BufRead, BufReader, Read, Write};
use std::net::{TcpListener, TcpStream};
use std::os::fd::AsRawFd;
use std::path::{Path, PathBuf};
use std::process::ExitCode;
use std::time::{Duration, Instant, SystemTime, UNIX_EPOCH};

use serde::{Deserialize, Serialize};
use serde_json::{Value, json};
use tugcore::instance::Paths;
use tugopenai_core::authorize::{Attempt, CallbackError, Reauthorize, read_callback};
use tugopenai_core::stream::{
    ResponseEvent, SseParser, read_error_body, read_event, read_models, request_body,
};
use tugopenai_core::token::{
    Credential, Expected, RefreshFailure, TokenResponse, classify_refresh_error,
    code_exchange_form, error_code_of, refresh_form, revoke_form, split_scopes, verify_id_token,
};
use tugopenai_core::{
    DEFAULT_CALLBACK_PORT, DISCOVERY_URL, ISSUER, RESOURCE, TOKEN_URL, advice_for, redirect_uri,
};

use crate::changes::AppError;
use crate::cli::OpenaiCommands;
use crate::output::print_ok;

/// The name shown on OpenAI's consent screen at a first sign-in.
const AGENT_NAME: &str = "Tug";
/// How long `login` waits for the browser to come back.
const CALLBACK_WAIT: Duration = Duration::from_secs(300);
const KEYCHAIN_SERVICE: &str = "dev.tugapp.openai";
const KEYCHAIN_ACCOUNT: &str = "chatgpt-plan";

pub fn dispatch(cmd: OpenaiCommands, json: bool) -> ExitCode {
    let paths = Paths::from_env();
    let (name, result) = match cmd {
        OpenaiCommands::Login {
            port,
            no_browser,
            fresh,
        } => (
            "openai login",
            run_login(&paths, port, no_browser, fresh, json),
        ),
        OpenaiCommands::Status => ("openai status", run_status(&paths, json)),
        OpenaiCommands::Models { all, dump } => (
            "openai models",
            run_models(&paths, all, dump.as_deref(), json),
        ),
        OpenaiCommands::Request {
            model,
            prompt,
            instructions,
            headers,
            dump,
        } => (
            "openai request",
            run_request(
                &paths,
                &model,
                &prompt,
                instructions.as_deref(),
                headers,
                dump.as_deref(),
            ),
        ),
        OpenaiCommands::Run { command } => ("openai run", run_child(&paths, &command)),
        OpenaiCommands::Refresh => ("openai refresh", run_refresh(&paths, json)),
        OpenaiCommands::Logout => ("openai logout", run_logout(&paths, json)),
    };
    match result {
        Ok(()) => ExitCode::SUCCESS,
        Err(e) => e.report(name, json),
    }
}

fn now() -> i64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_secs() as i64)
        .unwrap_or(0)
}

fn fail(code: &'static str, message: impl Into<String>) -> AppError {
    AppError::Exit1(code, message.into())
}

// ---------------------------------------------------------------------------
// The store
// ---------------------------------------------------------------------------

/// What a sign-out leaves behind, so the next sign-in goes back to the same
/// registered client and the same account.
#[derive(Clone, Serialize, Deserialize)]
struct Registration {
    client_id: String,
    subject: String,
    email: Option<String>,
    /// The last ID token, kept only to be sent as `id_token_hint`.
    id_token: String,
}

#[derive(Default, Serialize, Deserialize)]
struct Stored {
    registration: Option<Registration>,
    credential: Option<Credential>,
}

/// The exclusive lock every read-renew-write of the store holds. Released
/// when dropped.
struct StoreLock {
    file: File,
}

impl Drop for StoreLock {
    fn drop(&mut self) {
        // SAFETY: `flock` on an fd this struct owns; it keeps no pointer.
        unsafe { libc::flock(self.file.as_raw_fd(), libc::LOCK_UN) };
    }
}

fn openai_dir(paths: &Paths) -> Result<PathBuf, AppError> {
    let dir = paths.base_data_dir.join("openai");
    fs::create_dir_all(&dir)
        .map_err(|e| fail("store", format!("cannot create {}: {e}", dir.display())))?;
    Ok(dir)
}

fn lock_store(paths: &Paths) -> Result<StoreLock, AppError> {
    let path = openai_dir(paths)?.join("credential.lock");
    let file = OpenOptions::new()
        .create(true)
        .truncate(false)
        .write(true)
        .open(&path)
        .map_err(|e| fail("store", format!("cannot open {}: {e}", path.display())))?;
    // SAFETY: `flock` on an fd that outlives the call; it keeps no pointer.
    if unsafe { libc::flock(file.as_raw_fd(), libc::LOCK_EX) } != 0 {
        return Err(fail("store", "cannot lock the OpenAI credential"));
    }
    Ok(StoreLock { file })
}

/// This installation's host id: an opaque `urn:uuid:`, chosen before the
/// first sign-in and never changed. It identifies the host to OpenAI and is
/// not a credential.
fn host_id(paths: &Paths) -> Result<String, AppError> {
    let path = openai_dir(paths)?.join("host-id");
    if let Ok(existing) = fs::read_to_string(&path) {
        let existing = existing.trim();
        if existing.starts_with("urn:uuid:") {
            return Ok(existing.to_string());
        }
    }
    let id = format!("urn:uuid:{}", uuid::Uuid::new_v4());
    fs::write(&path, format!("{id}\n"))
        .map_err(|e| fail("store", format!("cannot write {}: {e}", path.display())))?;
    Ok(id)
}

fn credential_file_override() -> Option<PathBuf> {
    std::env::var_os("TUG_OPENAI_CREDENTIAL_FILE")
        .filter(|v| !v.is_empty())
        .map(PathBuf::from)
}

fn read_file_store(path: &Path) -> Result<Option<Vec<u8>>, AppError> {
    match fs::read(path) {
        Ok(bytes) => Ok(Some(bytes)),
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => Ok(None),
        Err(e) => Err(fail(
            "store",
            format!("cannot read {}: {e}", path.display()),
        )),
    }
}

/// Write the record beside its destination and rename it into place, so a
/// reader never sees half of one. The file is `0600` from its first byte.
fn write_file_store(path: &Path, bytes: &[u8]) -> Result<(), AppError> {
    use std::os::unix::fs::OpenOptionsExt;
    let tmp = path.with_extension("tmp");
    let io = |e: std::io::Error| fail("store", format!("cannot write {}: {e}", path.display()));
    let mut file = OpenOptions::new()
        .create(true)
        .truncate(true)
        .write(true)
        .mode(0o600)
        .open(&tmp)
        .map_err(io)?;
    file.write_all(bytes).map_err(io)?;
    file.sync_all().map_err(io)?;
    fs::rename(&tmp, path).map_err(io)
}

#[cfg(target_os = "macos")]
mod keychain {
    use super::{KEYCHAIN_ACCOUNT, KEYCHAIN_SERVICE};
    use security_framework::passwords::{
        delete_generic_password, get_generic_password, set_generic_password,
    };

    /// `errSecItemNotFound`.
    const NOT_FOUND: i32 = -25300;

    pub fn read() -> Result<Option<Vec<u8>>, String> {
        match get_generic_password(KEYCHAIN_SERVICE, KEYCHAIN_ACCOUNT) {
            Ok(bytes) => Ok(Some(bytes)),
            Err(e) if e.code() == NOT_FOUND => Ok(None),
            Err(e) => Err(format!("the Keychain refused the read: {e}")),
        }
    }

    pub fn write(bytes: &[u8]) -> Result<(), String> {
        set_generic_password(KEYCHAIN_SERVICE, KEYCHAIN_ACCOUNT, bytes)
            .map_err(|e| format!("the Keychain refused the write: {e}"))
    }

    pub fn delete() -> Result<(), String> {
        match delete_generic_password(KEYCHAIN_SERVICE, KEYCHAIN_ACCOUNT) {
            Ok(()) => Ok(()),
            Err(e) if e.code() == NOT_FOUND => Ok(()),
            Err(e) => Err(format!("the Keychain refused the delete: {e}")),
        }
    }
}

#[cfg(not(target_os = "macos"))]
mod keychain {
    const WHY: &str = "there is no Keychain on this system; set TUG_OPENAI_CREDENTIAL_FILE";
    pub fn read() -> Result<Option<Vec<u8>>, String> {
        Err(WHY.to_string())
    }
    pub fn write(_bytes: &[u8]) -> Result<(), String> {
        Err(WHY.to_string())
    }
    pub fn delete() -> Result<(), String> {
        Err(WHY.to_string())
    }
}

fn load(_lock: &StoreLock) -> Result<Stored, AppError> {
    let bytes = match credential_file_override() {
        Some(path) => read_file_store(&path)?,
        None => keychain::read().map_err(|e| fail("store", e))?,
    };
    match bytes {
        None => Ok(Stored::default()),
        Some(bytes) => serde_json::from_slice(&bytes)
            .map_err(|_| fail("store", "the stored OpenAI credential is not readable")),
    }
}

fn save(_lock: &StoreLock, stored: &Stored) -> Result<(), AppError> {
    if stored.registration.is_none() && stored.credential.is_none() {
        return match credential_file_override() {
            Some(path) => match fs::remove_file(&path) {
                Ok(()) => Ok(()),
                Err(e) if e.kind() == std::io::ErrorKind::NotFound => Ok(()),
                Err(e) => Err(fail(
                    "store",
                    format!("cannot remove {}: {e}", path.display()),
                )),
            },
            None => keychain::delete().map_err(|e| fail("store", e)),
        };
    }
    let bytes = serde_json::to_vec(stored)
        .map_err(|e| fail("store", format!("cannot encode the credential: {e}")))?;
    match credential_file_override() {
        Some(path) => write_file_store(&path, &bytes),
        None => keychain::write(&bytes).map_err(|e| fail("store", e)),
    }
}

// ---------------------------------------------------------------------------
// The network
// ---------------------------------------------------------------------------

/// A client for the short calls: tokens, discovery, the model list.
fn agent() -> ureq::Agent {
    ureq::Agent::config_builder()
        .http_status_as_error(false)
        .timeout_global(Some(Duration::from_secs(30)))
        .build()
        .into()
}

/// A client for a streamed answer: it must connect and begin answering
/// promptly, and may then stream for as long as the model writes.
fn streaming_agent() -> ureq::Agent {
    ureq::Agent::config_builder()
        .http_status_as_error(false)
        .timeout_connect(Some(Duration::from_secs(15)))
        .timeout_recv_response(Some(Duration::from_secs(120)))
        .build()
        .into()
}

fn get_json(agent: &ureq::Agent, url: &str, what: &str) -> Result<Value, AppError> {
    let mut response = agent
        .get(url)
        .call()
        .map_err(|e| fail("network", format!("cannot reach {what}: {e}")))?;
    let status = response.status().as_u16();
    if status != 200 {
        return Err(fail("network", format!("{what} answered HTTP {status}")));
    }
    response
        .body_mut()
        .read_json()
        .map_err(|e| fail("network", format!("{what} did not answer JSON: {e}")))
}

/// A token endpoint's answer: the tokens, or the error code and its status.
enum TokenAnswer {
    Tokens(Box<TokenResponse>),
    Refused { status: u16, code: Option<String> },
}

fn post_token_form(
    agent: &ureq::Agent,
    form: Vec<(&'static str, String)>,
) -> Result<TokenAnswer, AppError> {
    let mut response = agent
        .post(TOKEN_URL)
        .send_form(form.iter().map(|(k, v)| (*k, v.as_str())))
        .map_err(|e| fail("network", format!("cannot reach the token endpoint: {e}")))?;
    let status = response.status().as_u16();
    let body: Value = response.body_mut().read_json().unwrap_or(Value::Null);
    if status == 200 {
        let tokens: TokenResponse = serde_json::from_value(body)
            .map_err(|_| fail("token", "the token endpoint's answer is missing a field"))?;
        return Ok(TokenAnswer::Tokens(Box::new(tokens)));
    }
    Ok(TokenAnswer::Refused {
        status,
        code: error_code_of(&body),
    })
}

/// Renew the stored tokens under the lock and keep what comes back. A
/// refresh token that is spent clears the tokens and keeps the registration.
fn refresh_locked(
    lock: &StoreLock,
    stored: &mut Stored,
    agent: &ureq::Agent,
) -> Result<Credential, AppError> {
    let credential = stored
        .credential
        .clone()
        .ok_or_else(|| fail("signed_out", "not signed in; run `tugtool openai login`"))?;
    match post_token_form(agent, refresh_form(&credential))? {
        TokenAnswer::Tokens(tokens) => {
            let next = credential.refreshed(*tokens, now());
            stored.credential = Some(next.clone());
            if let Some(registration) = stored.registration.as_mut() {
                registration.id_token = next.id_token.clone();
            }
            save(lock, stored)?;
            Ok(next)
        }
        TokenAnswer::Refused { status, code } => {
            let code = code.unwrap_or_default();
            match classify_refresh_error(&code) {
                RefreshFailure::SignInAgain => {
                    stored.credential = None;
                    save(lock, stored)?;
                    Err(fail(
                        "signed_out",
                        format!(
                            "the sign-in has ended ({code}); run `tugtool openai login` to sign in again"
                        ),
                    ))
                }
                RefreshFailure::Misconfigured => Err(fail(
                    "token",
                    format!("the registered client was refused ({code}); the sign-in is kept"),
                )),
                RefreshFailure::Transient => Err(fail(
                    "network",
                    format!(
                        "the token endpoint answered HTTP {status} {code}; the sign-in is kept, try again"
                    ),
                )),
            }
        }
    }
}

/// The credential to make a request with, renewed first when its access
/// token is spent or nearly so.
fn fresh_credential(paths: &Paths, agent: &ureq::Agent) -> Result<Credential, AppError> {
    let lock = lock_store(paths)?;
    let mut stored = load(&lock)?;
    let credential = stored
        .credential
        .clone()
        .ok_or_else(|| fail("signed_out", "not signed in; run `tugtool openai login`"))?;
    if !credential.allows_plan_usage() {
        return Err(fail(
            "no_plan_usage",
            "signed in, but plan usage was not granted; run `tugtool openai login` and allow it",
        ));
    }
    if credential.needs_refresh(now()) {
        return refresh_locked(&lock, &mut stored, agent);
    }
    Ok(credential)
}

// ---------------------------------------------------------------------------
// login
// ---------------------------------------------------------------------------

const DONE_PAGE: &str = "<!doctype html><meta charset=utf-8><title>Tug</title>\
<body style=\"font:16px -apple-system,sans-serif;margin:4em auto;max-width:28em\">\
<h2>Signed in</h2><p>You can close this window and return to Tug.</p>";
const DECLINED_PAGE: &str = "<!doctype html><meta charset=utf-8><title>Tug</title>\
<body style=\"font:16px -apple-system,sans-serif;margin:4em auto;max-width:28em\">\
<h2>Not signed in</h2><p>Nothing was changed. You can close this window.</p>";

fn respond(stream: &mut TcpStream, status: &str, body: &str) {
    let _ = write!(
        stream,
        "HTTP/1.1 {status}\r\nContent-Type: text/html; charset=utf-8\r\nContent-Length: {}\r\nCache-Control: no-store\r\nConnection: close\r\n\r\n{body}",
        body.len()
    );
    let _ = stream.flush();
}

/// The target of the request line: `/auth/callback?…` of `GET … HTTP/1.1`.
fn request_target(stream: &mut TcpStream) -> Option<String> {
    stream.set_nonblocking(false).ok()?;
    stream.set_read_timeout(Some(Duration::from_secs(5))).ok()?;
    let mut line = String::new();
    BufReader::new(stream.take(16 * 1024))
        .read_line(&mut line)
        .ok()?;
    let mut words = line.split_whitespace();
    match (words.next(), words.next()) {
        (Some("GET"), Some(target)) => Some(target.to_string()),
        _ => None,
    }
}

/// Bind the loopback listener: the asked-for port, else the documented one,
/// else any free one. Only the port of the redirect may vary.
fn bind_listener(port: Option<u16>) -> Result<TcpListener, AppError> {
    let bind = |p: u16| TcpListener::bind(("127.0.0.1", p));
    let listener = match port {
        Some(p) => {
            bind(p).map_err(|e| fail("listener", format!("cannot listen on 127.0.0.1:{p}: {e}")))?
        }
        None => bind(DEFAULT_CALLBACK_PORT)
            .or_else(|_| bind(0))
            .map_err(|e| fail("listener", format!("cannot listen on 127.0.0.1: {e}")))?,
    };
    Ok(listener)
}

fn run_login(
    paths: &Paths,
    port: Option<u16>,
    no_browser: bool,
    fresh: bool,
    json: bool,
) -> Result<(), AppError> {
    let host_id = host_id(paths)?;
    // The saved registration is read now and the lock dropped: the wait for
    // the browser can be minutes, and no other process should queue behind it.
    let saved: Option<Registration> = if fresh {
        None
    } else {
        let lock = lock_store(paths)?;
        load(&lock)?.registration
    };

    let listener = bind_listener(port)?;
    let bound = listener
        .local_addr()
        .map_err(|e| fail("listener", format!("cannot read the listener's port: {e}")))?
        .port();
    listener
        .set_nonblocking(true)
        .map_err(|e| fail("listener", format!("cannot poll the listener: {e}")))?;

    let attempt = Attempt::new(redirect_uri(bound)).map_err(|e| fail("random", e))?;
    let reauthorize = saved.as_ref().map(|r| Reauthorize {
        client_id: &r.client_id,
        id_token_hint: Some(&r.id_token),
        login_hint: r.email.as_deref(),
    });
    let url = attempt.authorize_url(&host_id, AGENT_NAME, reauthorize.as_ref());

    if no_browser {
        eprintln!("Open this URL in a browser on this Mac:\n\n{url}\n");
    } else {
        eprintln!("Opening the browser to sign in with ChatGPT…");
        let opened = std::process::Command::new("/usr/bin/open")
            .arg(&url)
            .status()
            .map(|s| s.success())
            .unwrap_or(false);
        if !opened {
            return Err(fail(
                "browser",
                "could not open the browser; run again with --no-browser to get the URL",
            ));
        }
    }
    eprintln!("Waiting for the sign-in to finish (listening on 127.0.0.1:{bound})…");

    let saved_client = saved.as_ref().map(|r| r.client_id.as_str());
    let deadline = Instant::now() + CALLBACK_WAIT;
    let callback = loop {
        if Instant::now() >= deadline {
            return Err(fail(
                "timeout",
                "no sign-in arrived within five minutes; nothing was changed",
            ));
        }
        let mut stream = match listener.accept() {
            Ok((stream, _)) => stream,
            Err(e) if e.kind() == std::io::ErrorKind::WouldBlock => {
                std::thread::sleep(Duration::from_millis(100));
                continue;
            }
            Err(e) => return Err(fail("listener", format!("the listener failed: {e}"))),
        };
        let Some(target) = request_target(&mut stream) else {
            respond(&mut stream, "400 Bad Request", "");
            continue;
        };
        match read_callback(&target, &attempt, saved_client) {
            Ok(callback) => {
                respond(&mut stream, "200 OK", DONE_PAGE);
                break callback;
            }
            Err(CallbackError::NotTheCallback) | Err(CallbackError::StateMismatch) => {
                respond(&mut stream, "404 Not Found", "");
            }
            Err(CallbackError::Declined) => {
                respond(&mut stream, "200 OK", DECLINED_PAGE);
                return Err(fail(
                    "declined",
                    "the sign-in was declined; nothing was changed",
                ));
            }
            Err(CallbackError::Server { error, description }) => {
                respond(&mut stream, "200 OK", DECLINED_PAGE);
                let detail = description.map(|d| format!(": {d}")).unwrap_or_default();
                return Err(fail(
                    "refused",
                    format!("OpenAI refused the sign-in ({error}{detail})"),
                ));
            }
            Err(CallbackError::Invalid(why)) => {
                respond(&mut stream, "200 OK", DECLINED_PAGE);
                return Err(fail(
                    "callback",
                    format!("the sign-in came back wrong: {why}"),
                ));
            }
        }
    };
    drop(listener);

    let agent = agent();
    let tokens = match post_token_form(&agent, code_exchange_form(&attempt, &callback))? {
        TokenAnswer::Tokens(tokens) => *tokens,
        TokenAnswer::Refused { status, code } => {
            return Err(fail(
                "token",
                format!(
                    "the code was refused (HTTP {status} {}); run the sign-in again",
                    code.unwrap_or_default()
                ),
            ));
        }
    };
    let (Some(id_token), Some(refresh_token)) =
        (tokens.id_token.clone(), tokens.refresh_token.clone())
    else {
        return Err(fail(
            "token",
            "the token endpoint answered without an ID token or a refresh token",
        ));
    };

    let discovery = get_json(&agent, DISCOVERY_URL, "OpenAI's discovery document")?;
    let jwks_uri = discovery
        .get("jwks_uri")
        .and_then(Value::as_str)
        .ok_or_else(|| fail("token", "the discovery document names no key set"))?;
    let jwks = get_json(&agent, jwks_uri, "OpenAI's signing keys")?;
    let claims = verify_id_token(
        &id_token,
        &jwks,
        &Expected {
            issuer: ISSUER,
            audience: &callback.client_id,
            nonce: Some(&attempt.nonce),
            now: now(),
        },
    )
    .map_err(|e| fail("id_token", format!("{e}; nothing was saved")))?;

    let scopes = split_scopes(
        tokens
            .scope
            .as_deref()
            .or(callback.scope.as_deref())
            .unwrap_or_default(),
    );
    let credential = Credential {
        issuer: ISSUER.to_string(),
        subject: claims.subject.clone(),
        email: claims.email.clone(),
        client_id: callback.client_id.clone(),
        host_id,
        id_token: id_token.clone(),
        access_token: tokens.access_token,
        refresh_token,
        token_type: tokens.token_type.unwrap_or_else(|| "Bearer".to_string()),
        expires_in: tokens.expires_in.unwrap_or(3600),
        scopes,
        saved_at: now(),
        earliest_refresh_at: tokens.earliest_refresh_at,
    };
    let registered = saved.is_none();
    let lock = lock_store(paths)?;
    save(
        &lock,
        &Stored {
            registration: Some(Registration {
                client_id: credential.client_id.clone(),
                subject: credential.subject.clone(),
                email: credential.email.clone(),
                id_token,
            }),
            credential: Some(credential.clone()),
        },
    )?;
    drop(lock);

    let mut summary = status_of(Some(&credential));
    summary["registered_client"] = json!(registered);
    if json {
        print_ok("openai login", &summary);
    } else {
        println!(
            "Signed in{}.",
            credential
                .email
                .as_deref()
                .map(|e| format!(" as {e}"))
                .unwrap_or_default()
        );
        println!(
            "  client      {}{}",
            credential.client_id,
            if registered {
                " (newly registered)"
            } else {
                ""
            }
        );
        print_grant(&credential);
    }
    Ok(())
}

// ---------------------------------------------------------------------------
// status, refresh, logout
// ---------------------------------------------------------------------------

fn status_of(credential: Option<&Credential>) -> Value {
    match credential {
        None => json!({"signed_in": false}),
        Some(c) => json!({
            "signed_in": true,
            "email": c.email,
            "subject": c.subject,
            "client_id": c.client_id,
            "host_id": c.host_id,
            "scopes": c.scopes,
            "plan_usage": c.allows_plan_usage(),
            "access_token_expires_at": c.expires_at(),
            "access_token_expires_in": c.expires_at() - now(),
            "earliest_refresh_at": c.earliest_refresh_at,
        }),
    }
}

fn print_grant(credential: &Credential) {
    println!(
        "  plan usage  {}",
        if credential.allows_plan_usage() {
            "granted"
        } else {
            "NOT granted (identity only)"
        }
    );
    println!("  scopes      {}", credential.scopes.join(" "));
    let left = credential.expires_at() - now();
    if left > 0 {
        println!("  access      expires in {} min", left / 60);
    } else {
        println!("  access      expired; the next request renews it");
    }
    if let Some(at) = &credential.earliest_refresh_at {
        println!("  earliest_refresh_at  {at}");
    }
}

fn run_status(paths: &Paths, json: bool) -> Result<(), AppError> {
    let lock = lock_store(paths)?;
    let stored = load(&lock)?;
    drop(lock);
    if json {
        let mut status = status_of(stored.credential.as_ref());
        status["registered_client_id"] =
            json!(stored.registration.as_ref().map(|r| r.client_id.clone()));
        print_ok("openai status", &status);
        return Ok(());
    }
    match &stored.credential {
        Some(credential) => {
            println!(
                "Signed in{}.",
                credential
                    .email
                    .as_deref()
                    .map(|e| format!(" as {e}"))
                    .unwrap_or_default()
            );
            println!("  client      {}", credential.client_id);
            print_grant(credential);
        }
        None => match &stored.registration {
            Some(r) => println!(
                "Signed out. Client {} is still registered; `tugtool openai login` reuses it.",
                r.client_id
            ),
            None => println!("Not signed in. Run `tugtool openai login`."),
        },
    }
    Ok(())
}

fn run_refresh(paths: &Paths, json: bool) -> Result<(), AppError> {
    let lock = lock_store(paths)?;
    let mut stored = load(&lock)?;
    let before = stored.credential.as_ref().map(|c| c.refresh_token.clone());
    let credential = refresh_locked(&lock, &mut stored, &agent())?;
    drop(lock);
    let rotated = before.as_deref() != Some(credential.refresh_token.as_str());
    if json {
        let mut status = status_of(Some(&credential));
        status["refresh_token_rotated"] = json!(rotated);
        print_ok("openai refresh", &status);
    } else {
        println!(
            "Renewed. The refresh token was {}.",
            if rotated { "replaced" } else { "kept" }
        );
        print_grant(&credential);
    }
    Ok(())
}

fn run_logout(paths: &Paths, json: bool) -> Result<(), AppError> {
    let lock = lock_store(paths)?;
    let mut stored = load(&lock)?;
    let Some(credential) = stored.credential.take() else {
        if json {
            print_ok(
                "openai logout",
                json!({"signed_in": false, "revoked": false}),
            );
        } else {
            println!("Not signed in.");
        }
        return Ok(());
    };
    let agent = agent();
    // Three tries with a growing pause: a network fault or a 5xx is worth a
    // retry, and an empty 200 is the answer for a token already invalid too.
    let mut revoked = false;
    let mut last = String::new();
    let endpoint = get_json(&agent, DISCOVERY_URL, "OpenAI's discovery document")
        .ok()
        .and_then(|d| {
            d.get("revocation_endpoint")
                .and_then(Value::as_str)
                .map(str::to_string)
        });
    match endpoint {
        None => last = "the discovery document names no revocation endpoint".to_string(),
        Some(endpoint) => {
            let form = revoke_form(&credential);
            for pause in [0u64, 1, 3] {
                std::thread::sleep(Duration::from_secs(pause));
                match agent
                    .post(&endpoint)
                    .send_form(form.iter().map(|(k, v)| (*k, v.as_str())))
                {
                    Ok(response) if response.status().as_u16() == 200 => {
                        revoked = true;
                        break;
                    }
                    Ok(response) => {
                        let status = response.status().as_u16();
                        last = format!("HTTP {status}");
                        if status < 500 {
                            break;
                        }
                    }
                    Err(e) => last = e.to_string(),
                }
            }
        }
    }
    // The tokens leave this Mac whether or not OpenAI confirmed: an
    // unconfirmed revocation is told to the user, never kept as a sign-in.
    save(&lock, &stored)?;
    drop(lock);
    if json {
        print_ok(
            "openai logout",
            json!({"signed_in": false, "revoked": revoked, "detail": last}),
        );
    } else if revoked {
        println!("Signed out. OpenAI confirmed the session is revoked.");
    } else {
        println!(
            "Signed out on this Mac, but OpenAI did not confirm the revocation ({last}). \
             Remove Tug's access at https://chatgpt.com/settings/usage to be sure."
        );
    }
    Ok(())
}

/// Run `command` with the access token in its environment. The store's lock
/// is released before the child starts, so a long-lived child never holds up
/// another process's refresh.
fn run_child(paths: &Paths, command: &[String]) -> Result<(), AppError> {
    let credential = fresh_credential(paths, &agent())?;
    let (program, args) = command
        .split_first()
        .ok_or_else(|| fail("usage", "name a command after `--`"))?;
    let status = std::process::Command::new(program)
        .args(args)
        .env("ACCESS_TOKEN", &credential.access_token)
        .status()
        .map_err(|e| fail("spawn", format!("cannot run {program}: {e}")))?;
    match status.code() {
        Some(0) => Ok(()),
        Some(code) => Err(AppError::ExitStatus(code.clamp(1, 255) as u8)),
        None => Err(AppError::ExitStatus(1)),
    }
}

// ---------------------------------------------------------------------------
// models, request
// ---------------------------------------------------------------------------

fn write_dump(path: &Path, bytes: &[u8]) -> Result<(), AppError> {
    fs::write(path, bytes)
        .map_err(|e| fail("dump", format!("cannot write {}: {e}", path.display())))
}

/// Say what a refusal means, with the advice this code has, if any.
fn api_failure(status: u16, body: &Value) -> AppError {
    let (code, message) = read_error_body(body);
    let mut text = format!("OpenAI answered HTTP {status}");
    if let Some(code) = &code {
        text.push_str(&format!(" {code}"));
    }
    if let Some(message) = message {
        text.push_str(&format!(": {message}"));
    }
    if let Some(advice) = code.as_deref().and_then(advice_for) {
        text.push_str(&format!("\n{advice}"));
    } else if status == 401 {
        text.push_str("\nthe token was not accepted; try `tugtool openai refresh`, then `login`");
    }
    fail("api", text)
}

fn run_models(paths: &Paths, all: bool, dump: Option<&Path>, json: bool) -> Result<(), AppError> {
    let agent = agent();
    let credential = fresh_credential(paths, &agent)?;
    let mut response = agent
        .get(&format!("{RESOURCE}/models"))
        .header(
            "Authorization",
            &format!("Bearer {}", credential.access_token),
        )
        .call()
        .map_err(|e| fail("network", format!("cannot reach the model list: {e}")))?;
    let status = response.status().as_u16();
    let text = response
        .body_mut()
        .read_to_string()
        .map_err(|e| fail("network", format!("the model list did not arrive: {e}")))?;
    if let Some(path) = dump {
        write_dump(path, text.as_bytes())?;
    }
    let body: Value = serde_json::from_str(&text).unwrap_or(Value::Null);
    if status != 200 {
        return Err(api_failure(status, &body));
    }
    let models: Vec<_> = read_models(&body)
        .into_iter()
        .filter(|m| all || m.is_listed())
        .collect();
    if json {
        let rows: Vec<Value> = models
            .iter()
            .map(|m| {
                json!({"slug": m.slug, "display_name": m.display_name, "visibility": m.visibility})
            })
            .collect();
        print_ok("openai models", json!({"models": rows}));
        return Ok(());
    }
    if models.is_empty() {
        println!("The account lists no models.");
    }
    let width = models.iter().map(|m| m.slug.len()).max().unwrap_or(0);
    for m in &models {
        let name = m.display_name.as_deref().unwrap_or("");
        let hidden = if m.is_listed() { "" } else { "  (not listed)" };
        println!("{:<width$}  {name}{hidden}", m.slug);
    }
    Ok(())
}

/// Response headers worth reading when asking what OpenAI reports about
/// limits and usage.
fn is_telling_header(name: &str) -> bool {
    [
        "ratelimit",
        "usage",
        "retry",
        "request-id",
        "openai",
        "quota",
        "limit",
    ]
    .iter()
    .any(|part| name.contains(part))
}

fn run_request(
    paths: &Paths,
    model: &str,
    prompt: &str,
    instructions: Option<&str>,
    headers: bool,
    dump: Option<&Path>,
) -> Result<(), AppError> {
    let credential = fresh_credential(paths, &agent())?;
    let response = streaming_agent()
        .post(&format!("{RESOURCE}/responses"))
        .header(
            "Authorization",
            &format!("Bearer {}", credential.access_token),
        )
        .header("Accept", "text/event-stream")
        .send_json(request_body(model, prompt, instructions))
        .map_err(|e| fail("network", format!("cannot reach the Responses API: {e}")))?;
    let status = response.status().as_u16();
    if headers {
        eprintln!("HTTP {status}");
        for (name, value) in response.headers() {
            if is_telling_header(name.as_str()) {
                eprintln!("{name}: {}", value.to_str().unwrap_or("<binary>"));
            }
        }
    }
    if status != 200 {
        let text = response.into_body().read_to_string().unwrap_or_default();
        if let Some(path) = dump {
            write_dump(path, text.as_bytes())?;
        }
        let body: Value = serde_json::from_str(&text).unwrap_or(Value::Null);
        return Err(api_failure(status, &body));
    }

    let mut dump_file = match dump {
        Some(path) => Some(
            File::create(path)
                .map_err(|e| fail("dump", format!("cannot write {}: {e}", path.display())))?,
        ),
        None => None,
    };
    let mut parser = SseParser::default();
    let mut verdict: Option<Result<Value, AppError>> = None;
    let mut kinds: Vec<(String, usize)> = Vec::new();
    let mut wrote_text = false;
    let stdout = std::io::stdout();
    let mut handle = |event: tugopenai_core::stream::SseEvent| match read_event(&event) {
        ResponseEvent::TextDelta(text) => {
            let mut out = stdout.lock();
            let _ = out.write_all(text.as_bytes());
            let _ = out.flush();
            wrote_text = true;
        }
        ResponseEvent::Completed(response) => verdict = Some(Ok(response)),
        ResponseEvent::Failed { code, message } => {
            let mut text = format!(
                "the request failed{}",
                code.as_deref()
                    .map(|c| format!(" ({c})"))
                    .unwrap_or_default()
            );
            if let Some(message) = message {
                text.push_str(&format!(": {message}"));
            }
            if let Some(advice) = code.as_deref().and_then(advice_for) {
                text.push_str(&format!("\n{advice}"));
            }
            verdict = Some(Err(fail("api", text)));
        }
        ResponseEvent::Incomplete(response) => {
            let why = response
                .get("incomplete_details")
                .map(Value::to_string)
                .unwrap_or_default();
            verdict = Some(Err(fail(
                "incomplete",
                format!("the response ended incomplete {why}"),
            )));
        }
        ResponseEvent::Other(kind) => match kinds.iter_mut().find(|(k, _)| *k == kind) {
            Some((_, n)) => *n += 1,
            None => kinds.push((kind, 1)),
        },
        ResponseEvent::Unreadable => {}
    };
    for line in BufReader::new(response.into_body().into_reader()).lines() {
        let line = line.map_err(|e| fail("network", format!("the stream broke: {e}")))?;
        if let Some(file) = dump_file.as_mut() {
            let _ = writeln!(file, "{line}");
        }
        if let Some(event) = parser.push_line(&line) {
            handle(event);
        }
    }
    if let Some(event) = parser.finish() {
        handle(event);
    }
    if wrote_text {
        println!();
    }
    // Only `response.completed` makes the request a success: a stream that
    // simply ends is a failure, however much text it carried.
    let response = verdict.unwrap_or_else(|| {
        Err(fail(
            "incomplete",
            "the stream ended without `response.completed`",
        ))
    })?;
    if headers {
        match response.get("usage") {
            Some(usage) => eprintln!("usage: {usage}"),
            None => eprintln!("usage: none reported"),
        }
        let other: Vec<String> = kinds.iter().map(|(k, n)| format!("{k}×{n}")).collect();
        eprintln!("other events: {}", other.join(", "));
    }
    Ok(())
}
