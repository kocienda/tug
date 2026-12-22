//! The network: the token endpoint, discovery, revocation and the model
//! list, over a blocking client.

use std::time::Duration;

use serde_json::Value;
use tugopenai_core::stream::read_error_body;
use tugopenai_core::token::{
    Credential, RefreshFailure, TokenResponse, classify_refresh_error, error_code_of, refresh_form,
    revoke_form,
};
use tugopenai_core::{DISCOVERY_URL, RESOURCE, TOKEN_URL, advice_for};

use crate::store::{StoreLock, Stored, save};
use crate::{OpenaiError, fail, now};

/// A client for the short calls: tokens, discovery, the model list.
pub fn agent() -> ureq::Agent {
    ureq::Agent::config_builder()
        .http_status_as_error(false)
        .timeout_global(Some(Duration::from_secs(30)))
        .build()
        .into()
}

/// A client for a streamed answer: it must connect and begin answering
/// promptly, and may then stream for as long as the model writes.
pub fn streaming_agent() -> ureq::Agent {
    ureq::Agent::config_builder()
        .http_status_as_error(false)
        .timeout_connect(Some(Duration::from_secs(15)))
        .timeout_recv_response(Some(Duration::from_secs(120)))
        .build()
        .into()
}

pub(crate) fn get_json(agent: &ureq::Agent, url: &str, what: &str) -> Result<Value, OpenaiError> {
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
pub enum TokenAnswer {
    Tokens(Box<TokenResponse>),
    Refused { status: u16, code: Option<String> },
}

/// Whatever posts a form to the token endpoint. The network is one; a test's
/// stand-in is another.
pub trait TokenPoster {
    fn post_token_form(
        &self,
        form: Vec<(&'static str, String)>,
    ) -> Result<TokenAnswer, OpenaiError>;
}

impl TokenPoster for ureq::Agent {
    fn post_token_form(
        &self,
        form: Vec<(&'static str, String)>,
    ) -> Result<TokenAnswer, OpenaiError> {
        let mut response = self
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
}

/// Renew the stored tokens under the lock and keep what comes back. A
/// refresh token that is spent clears the tokens and keeps the registration.
pub(crate) fn refresh_locked(
    lock: &StoreLock,
    stored: &mut Stored,
    poster: &dyn TokenPoster,
) -> Result<Credential, OpenaiError> {
    let credential = stored
        .credential
        .clone()
        .ok_or_else(|| fail("signed_out", "not signed in; run `tugtool openai login`"))?;
    match poster.post_token_form(refresh_form(&credential))? {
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

/// The pause before each revocation attempt, in seconds: three attempts in
/// all, and a refusal below 500 ends them early. With the short agent's 30 s
/// limit on each call, a sign-out waits at most four seconds of pauses and
/// four calls (discovery and three attempts), and never more.
const REVOKE_PAUSES_SECS: &[u64] = &[0, 1, 3];

/// Ask OpenAI to revoke the credential's session. `Ok(())` when it
/// confirmed; otherwise why it did not.
///
/// Three tries with a growing pause: a network fault or a 5xx is worth a
/// retry, and an empty 200 is the answer for a token already invalid too.
pub(crate) fn revoke(agent: &ureq::Agent, credential: &Credential) -> Result<(), String> {
    let endpoint = get_json(agent, DISCOVERY_URL, "OpenAI's discovery document")
        .ok()
        .and_then(|d| {
            d.get("revocation_endpoint")
                .and_then(Value::as_str)
                .map(str::to_string)
        });
    let Some(endpoint) = endpoint else {
        return Err("the discovery document names no revocation endpoint".to_string());
    };
    let form = revoke_form(credential);
    let mut last = String::new();
    for pause in REVOKE_PAUSES_SECS {
        std::thread::sleep(Duration::from_secs(*pause));
        match agent
            .post(&endpoint)
            .send_form(form.iter().map(|(k, v)| (*k, v.as_str())))
        {
            Ok(response) if response.status().as_u16() == 200 => return Ok(()),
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
    Err(last)
}

/// Say what a refusal means, with the advice this code has, if any.
pub fn api_failure(status: u16, body: &Value) -> OpenaiError {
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

/// The model list's answer as it arrived: the status and the body's text.
pub struct ModelsAnswer {
    pub status: u16,
    pub text: String,
}

pub(crate) fn fetch_models(
    agent: &ureq::Agent,
    credential: &Credential,
) -> Result<ModelsAnswer, OpenaiError> {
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
    Ok(ModelsAnswer { status, text })
}
