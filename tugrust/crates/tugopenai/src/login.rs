//! The loopback sign-in: a listener on `127.0.0.1`, the browser sent to
//! OpenAI, the callback read, the code exchanged and the ID token checked.

use std::io::{BufRead, BufReader, Read, Write};
use std::net::{TcpListener, TcpStream};
use std::time::{Duration, Instant};

use serde_json::Value;
use tugcore::instance::Paths;
use tugopenai_core::authorize::{Attempt, CallbackError, Reauthorize, read_callback};
use tugopenai_core::token::{
    Credential, Expected, code_exchange_form, split_scopes, verify_id_token,
};
use tugopenai_core::{DEFAULT_CALLBACK_PORT, DISCOVERY_URL, ISSUER, redirect_uri};

use crate::client::{TokenAnswer, TokenPoster, agent, get_json};
use crate::store::{Registration, Stored, host_id, load, lock_store, save};
use crate::{OpenaiError, fail, now};

/// The name shown on OpenAI's consent screen at a first sign-in.
const AGENT_NAME: &str = "Tug";
/// How long a sign-in waits for the browser to come back.
const CALLBACK_WAIT: Duration = Duration::from_secs(300);

const DONE_PAGE: &str = "<!doctype html><meta charset=utf-8><title>Tug</title>\
<body style=\"font:16px -apple-system,sans-serif;margin:4em auto;max-width:28em\">\
<h2>Signed in</h2><p>You can close this window and return to Tug.</p>";
const DECLINED_PAGE: &str = "<!doctype html><meta charset=utf-8><title>Tug</title>\
<body style=\"font:16px -apple-system,sans-serif;margin:4em auto;max-width:28em\">\
<h2>Not signed in</h2><p>Nothing was changed. You can close this window.</p>";

/// What a sign-in is asked for.
#[derive(Clone, Copy, Debug, Default)]
pub struct SignInOptions {
    /// The loopback port to listen on; the documented one, else any free
    /// one, when absent.
    pub port: Option<u16>,
    /// Ignore the saved registration and register a new client.
    pub fresh: bool,
}

/// What the caller is handed to send the user's browser to.
pub struct SignInPrompt<'a> {
    /// The authorize URL.
    pub url: &'a str,
    /// The loopback port the listener is bound to.
    pub port: u16,
}

/// A sign-in that finished and was saved.
pub struct SignedIn {
    pub credential: Credential,
    /// True when no saved registration was used, so OpenAI registered a
    /// client and showed its consent screen.
    pub registered: bool,
}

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
fn bind_listener(port: Option<u16>) -> Result<TcpListener, OpenaiError> {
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

/// Sign in with ChatGPT. `open` is handed the authorize URL once the
/// listener is bound, and sends the user's browser to it however the caller
/// does that; its error ends the sign-in with nothing changed.
pub fn sign_in(
    paths: &Paths,
    options: SignInOptions,
    open: &mut dyn FnMut(&SignInPrompt<'_>) -> Result<(), OpenaiError>,
) -> Result<SignedIn, OpenaiError> {
    let host_id = host_id(paths)?;
    // The saved registration is read now and the lock dropped: the wait for
    // the browser can be minutes, and no other process should queue behind it.
    let saved: Option<Registration> = if options.fresh {
        None
    } else {
        let lock = lock_store(paths)?;
        load(&lock)?.registration
    };

    let listener = bind_listener(options.port)?;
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
    open(&SignInPrompt {
        url: &url,
        port: bound,
    })?;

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
    let tokens = match agent.post_token_form(code_exchange_form(&attempt, &callback))? {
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
    Ok(SignedIn {
        credential,
        registered,
    })
}
