//! The loopback sign-in: a listener on `127.0.0.1`, the browser sent to
//! OpenAI, the callback read, the code exchanged and the ID token checked.
//!
//! The wait for the browser blocks on the listening socket, with no sleep
//! loop: `poll` until a connection arrives or the deadline passes, and a
//! [`SignInCancel`] wakes it by connecting to the same socket.

use parking_lot::Mutex;
use std::io::{BufRead, BufReader, Read, Write};
use std::net::{SocketAddr, TcpListener, TcpStream};
use std::os::fd::AsRawFd;
use std::sync::Arc;
use std::sync::atomic::{AtomicBool, Ordering};
use std::time::{Duration, Instant};

use serde_json::Value;
use tugcore::instance::Paths;
use tugopenai_core::authorize::{Attempt, Callback, CallbackError, Reauthorize, read_callback};
use tugopenai_core::token::{
    Credential, Expected, code_exchange_form, split_scopes, verify_id_token,
};
use tugopenai_core::{DEFAULT_CALLBACK_PORT, DISCOVERY_URL, ISSUER, redirect_uri};

use crate::client::{TokenAnswer, TokenPoster, agent, get_json};
use crate::store::{Registration, host_id, load, lock_store, save};
use crate::{OpenaiError, fail, now};

/// The name shown on OpenAI's consent screen at a first sign-in.
const AGENT_NAME: &str = "Tug";
/// How long a sign-in waits for the browser to come back.
pub const CALLBACK_WAIT: Duration = Duration::from_secs(300);

const DONE_PAGE: &str = "<!doctype html><meta charset=utf-8><title>Tug</title>\
<body style=\"font:16px -apple-system,sans-serif;margin:4em auto;max-width:28em\">\
<h2>Signed in</h2><p>You can close this window and return to Tug.</p>";
const DECLINED_PAGE: &str = "<!doctype html><meta charset=utf-8><title>Tug</title>\
<body style=\"font:16px -apple-system,sans-serif;margin:4em auto;max-width:28em\">\
<h2>Not signed in</h2><p>Nothing was changed. You can close this window.</p>";

/// A way to end a sign-in that is waiting on the browser, from another
/// thread. Cancelling sets a flag and connects to the loopback listener, so
/// the wait, blocked on that socket, wakes at once and reads the flag. A
/// cancel that lands before the listener is bound is read when it is.
#[derive(Clone, Debug, Default)]
pub struct SignInCancel {
    inner: Arc<CancelInner>,
}

#[derive(Debug, Default)]
struct CancelInner {
    cancelled: AtomicBool,
    port: Mutex<Option<u16>>,
}

impl SignInCancel {
    pub fn new() -> Self {
        Self::default()
    }

    /// End the sign-in. Idempotent; a sign-in that already finished is
    /// unaffected.
    pub fn cancel(&self) {
        self.inner.cancelled.store(true, Ordering::SeqCst);
        let port = *self.inner.port.lock();
        if let Some(port) = port {
            // The wake: the waiting `poll` sees this connection, and the
            // wait reads the flag before any request.
            let _ = TcpStream::connect_timeout(
                &SocketAddr::from(([127, 0, 0, 1], port)),
                Duration::from_secs(1),
            );
        }
    }

    pub fn is_cancelled(&self) -> bool {
        self.inner.cancelled.load(Ordering::SeqCst)
    }

    /// Name the port a cancel wakes. The wait reads the flag after the port
    /// is written, so a cancel racing the bind is seen by one side or the
    /// other.
    fn arm(&self, port: u16) {
        *self.inner.port.lock() = Some(port);
    }
}

/// What a sign-in is asked for.
#[derive(Clone, Debug, Default)]
pub struct SignInOptions {
    /// The loopback port to listen on; the documented one, else any free
    /// one, when absent.
    pub port: Option<u16>,
    /// Ignore the saved registration and register a new client.
    pub fresh: bool,
    /// A handle that ends the wait for the browser, when the caller offers
    /// one.
    pub cancel: Option<SignInCancel>,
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

fn cancelled() -> OpenaiError {
    fail(
        "cancelled",
        "the sign-in was cancelled; nothing was changed",
    )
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

/// Block until `listener` has a connection to accept or `timeout` passes.
/// `Ok(false)` is the timeout, or a signal that interrupted the wait.
fn wait_readable(listener: &TcpListener, timeout: Duration) -> std::io::Result<bool> {
    let mut fd = libc::pollfd {
        fd: listener.as_raw_fd(),
        events: libc::POLLIN,
        revents: 0,
    };
    // Rounded up, so a deadline under a millisecond away is waited for rather
    // than spun on.
    let millis = timeout.as_nanos().div_ceil(1_000_000).min(i32::MAX as u128) as libc::c_int;
    // SAFETY: one valid `pollfd` on a descriptor the listener owns for the
    // length of the call.
    let ready = unsafe { libc::poll(&mut fd, 1, millis) };
    if ready < 0 {
        let error = std::io::Error::last_os_error();
        if error.kind() == std::io::ErrorKind::Interrupted {
            return Ok(false);
        }
        return Err(error);
    }
    Ok(ready > 0)
}

/// Wait for the browser's callback: block on the listener until a request
/// arrives, the deadline passes, or `cancel` wakes it. A request that is not
/// the callback is answered and the wait goes on.
fn wait_for_callback(
    listener: &TcpListener,
    deadline: Instant,
    cancel: &SignInCancel,
    attempt: &Attempt,
    saved_client: Option<&str>,
) -> Result<Callback, OpenaiError> {
    listener
        .set_nonblocking(true)
        .map_err(|e| fail("listener", format!("cannot wait on the listener: {e}")))?;
    loop {
        if cancel.is_cancelled() {
            return Err(cancelled());
        }
        let left = deadline.saturating_duration_since(Instant::now());
        if left.is_zero() {
            return Err(fail(
                "timeout",
                "no sign-in arrived within five minutes; nothing was changed",
            ));
        }
        if !wait_readable(listener, left)
            .map_err(|e| fail("listener", format!("the listener failed: {e}")))?
        {
            continue;
        }
        let mut stream = match listener.accept() {
            Ok((stream, _)) => stream,
            // Readable and then gone: the peer closed before the accept.
            Err(e)
                if matches!(
                    e.kind(),
                    std::io::ErrorKind::WouldBlock | std::io::ErrorKind::Interrupted
                ) =>
            {
                continue;
            }
            Err(e) => return Err(fail("listener", format!("the listener failed: {e}"))),
        };
        if cancel.is_cancelled() {
            return Err(cancelled());
        }
        let Some(target) = request_target(&mut stream) else {
            respond(&mut stream, "400 Bad Request", "");
            continue;
        };
        match read_callback(&target, attempt, saved_client) {
            Ok(callback) => {
                respond(&mut stream, "200 OK", DONE_PAGE);
                return Ok(callback);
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
    }
}

/// Sign in with ChatGPT. `open` is handed the authorize URL once the
/// listener is bound, and sends the user's browser to it however the caller
/// does that; its error ends the sign-in with nothing changed.
pub fn sign_in(
    paths: &Paths,
    options: SignInOptions,
    open: &mut dyn FnMut(&SignInPrompt<'_>) -> Result<(), OpenaiError>,
) -> Result<SignedIn, OpenaiError> {
    let cancel = options.cancel.unwrap_or_default();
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
    cancel.arm(bound);
    if cancel.is_cancelled() {
        return Err(cancelled());
    }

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
    let callback = wait_for_callback(
        &listener,
        Instant::now() + CALLBACK_WAIT,
        &cancel,
        &attempt,
        saved_client,
    )?;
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
    // The API key in the record is not the sign-in's to replace. A record
    // that cannot be read has none to keep, and is written over.
    let mut stored = load(&lock).unwrap_or_default();
    stored.registration = Some(Registration {
        client_id: credential.client_id.clone(),
        subject: credential.subject.clone(),
        email: credential.email.clone(),
        id_token,
    });
    stored.credential = Some(credential.clone());
    stored.signed_in_with_chatgpt();
    save(&lock, &stored)?;
    drop(lock);
    Ok(SignedIn {
        credential,
        registered,
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    fn listening() -> (TcpListener, u16, Attempt) {
        let listener = bind_listener(Some(0)).unwrap();
        let port = listener.local_addr().unwrap().port();
        let attempt = Attempt::new(redirect_uri(port)).unwrap();
        (listener, port, attempt)
    }

    #[test]
    fn a_cancel_wakes_the_wait_and_changes_nothing() {
        let (listener, port, attempt) = listening();
        let cancel = SignInCancel::new();
        cancel.arm(port);
        let canceller = cancel.clone();
        let waker = std::thread::spawn(move || canceller.cancel());
        // An hour's deadline: only the cancel can end this wait.
        let outcome = wait_for_callback(
            &listener,
            Instant::now() + Duration::from_secs(3600),
            &cancel,
            &attempt,
            None,
        );
        waker.join().unwrap();
        assert_eq!(outcome.err().map(|e| e.code), Some("cancelled"));
    }

    #[test]
    fn a_cancel_before_the_wait_is_read_when_it_starts() {
        let (listener, _port, attempt) = listening();
        let cancel = SignInCancel::new();
        cancel.cancel();
        let outcome = wait_for_callback(
            &listener,
            Instant::now() + Duration::from_secs(3600),
            &cancel,
            &attempt,
            None,
        );
        assert_eq!(outcome.err().map(|e| e.code), Some("cancelled"));
    }

    #[test]
    fn a_passed_deadline_ends_the_wait() {
        let (listener, _port, attempt) = listening();
        let outcome = wait_for_callback(
            &listener,
            Instant::now(),
            &SignInCancel::new(),
            &attempt,
            None,
        );
        assert_eq!(outcome.err().map(|e| e.code), Some("timeout"));
    }

    #[test]
    fn a_request_that_is_not_the_callback_is_answered_and_the_wait_goes_on() {
        let (listener, port, attempt) = listening();
        let cancel = SignInCancel::new();
        cancel.arm(port);
        let canceller = cancel.clone();
        let visitor = std::thread::spawn(move || {
            let mut stream = TcpStream::connect(("127.0.0.1", port)).unwrap();
            write!(
                stream,
                "GET /favicon.ico HTTP/1.1\r\nHost: localhost\r\n\r\n"
            )
            .unwrap();
            let mut answer = String::new();
            stream.read_to_string(&mut answer).unwrap();
            // The wait answered and is still waiting: only now end it.
            canceller.cancel();
            answer
        });
        let outcome = wait_for_callback(
            &listener,
            Instant::now() + Duration::from_secs(3600),
            &cancel,
            &attempt,
            None,
        );
        let answer = visitor.join().unwrap();
        assert!(answer.starts_with("HTTP/1.1 404"), "{answer}");
        assert_eq!(outcome.err().map(|e| e.code), Some("cancelled"));
    }
}
