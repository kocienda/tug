//! One sign-in attempt: its secrets, the URL the browser is sent to, and the
//! reading of what comes back on the loopback listener.

use base64::Engine;
use base64::engine::general_purpose::URL_SAFE_NO_PAD;
use percent_encoding::{AsciiSet, NON_ALPHANUMERIC, percent_decode_str, utf8_percent_encode};
use ring::rand::{SecureRandom, SystemRandom};
use sha2::{Digest, Sha256};

use crate::{AUTHORIZE_URL, DYNAMIC_CLIENT_ID, RESOURCE, SCOPES};

/// RFC 3986 unreserved characters stay; everything else is escaped.
const QUERY_VALUE: &AsciiSet = &NON_ALPHANUMERIC
    .remove(b'-')
    .remove(b'.')
    .remove(b'_')
    .remove(b'~');

/// The fresh values of one attempt. Made once, used for the URL, the callback
/// check and the code exchange, and then dropped.
#[derive(Debug, Clone)]
pub struct Attempt {
    pub state: String,
    pub nonce: String,
    pub verifier: String,
    pub redirect_uri: String,
}

/// A sign-in by an account that has signed in before: the client id OpenAI
/// issued it, and the hints that take the user straight to that account.
#[derive(Debug, Clone)]
pub struct Reauthorize<'a> {
    pub client_id: &'a str,
    /// The last ID token, expired or not. It goes to the authorize endpoint
    /// and nowhere else.
    pub id_token_hint: Option<&'a str>,
    pub login_hint: Option<&'a str>,
}

/// 32 random bytes, base64url without padding: 43 characters, which is a
/// valid PKCE verifier and ample for a state or a nonce.
fn random_token() -> Result<String, String> {
    let mut bytes = [0u8; 32];
    SystemRandom::new()
        .fill(&mut bytes)
        .map_err(|_| "the system random source failed".to_string())?;
    Ok(URL_SAFE_NO_PAD.encode(bytes))
}

impl Attempt {
    pub fn new(redirect_uri: String) -> Result<Self, String> {
        Ok(Self {
            state: random_token()?,
            nonce: random_token()?,
            verifier: random_token()?,
            redirect_uri,
        })
    }

    /// The S256 challenge of this attempt's verifier.
    pub fn challenge(&self) -> String {
        URL_SAFE_NO_PAD.encode(Sha256::digest(self.verifier.as_bytes()))
    }

    /// The URL the system browser opens.
    ///
    /// A first sign-in registers a client: it sends the dynamic client id and
    /// the app's name. A later one sends the issued id and its hints, and
    /// leaves the name out, as the documentation asks.
    pub fn authorize_url(
        &self,
        host_id: &str,
        agent_name: &str,
        reauthorize: Option<&Reauthorize<'_>>,
    ) -> String {
        let mut pairs: Vec<(&str, &str)> = Vec::new();
        let challenge = self.challenge();
        match reauthorize {
            None => {
                pairs.push(("client_id", DYNAMIC_CLIENT_ID));
                pairs.push(("agent_name_hint", agent_name));
            }
            Some(re) => {
                pairs.push(("client_id", re.client_id));
                if let Some(hint) = re.id_token_hint {
                    pairs.push(("id_token_hint", hint));
                }
                if let Some(hint) = re.login_hint {
                    pairs.push(("login_hint", hint));
                }
            }
        }
        pairs.push(("ext_agent_host_id", host_id));
        pairs.push(("response_type", "code"));
        pairs.push(("redirect_uri", &self.redirect_uri));
        pairs.push(("scope", SCOPES));
        pairs.push(("resource", RESOURCE));
        pairs.push(("state", &self.state));
        pairs.push(("nonce", &self.nonce));
        pairs.push(("code_challenge_method", "S256"));
        pairs.push(("code_challenge", &challenge));
        let query: Vec<String> = pairs
            .iter()
            .map(|(k, v)| format!("{k}={}", utf8_percent_encode(v, QUERY_VALUE)))
            .collect();
        format!("{AUTHORIZE_URL}?{}", query.join("&"))
    }
}

/// What a good callback carries.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Callback {
    pub code: String,
    /// The client id to exchange the code with: the one OpenAI just issued,
    /// or the saved one this attempt was made for.
    pub client_id: String,
    /// The scopes the callback names, when it names any.
    pub scope: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum CallbackError {
    /// The request was for some other path, such as a favicon. Keep listening.
    NotTheCallback,
    /// The user declined. Stop; there is no code to exchange.
    Declined,
    /// The server reported an error other than a decline.
    Server {
        error: String,
        description: Option<String>,
    },
    /// The state does not match this attempt. Keep listening: it is not ours.
    StateMismatch,
    /// The callback is ours and is malformed.
    Invalid(String),
}

fn decode(value: &str) -> String {
    let spaced = value.replace('+', " ");
    percent_decode_str(&spaced).decode_utf8_lossy().into_owned()
}

fn query_pairs(query: &str) -> Vec<(String, String)> {
    query
        .split('&')
        .filter(|part| !part.is_empty())
        .map(|part| match part.split_once('=') {
            Some((k, v)) => (decode(k), decode(v)),
            None => (decode(part), String::new()),
        })
        .collect()
}

/// Read the target of the browser's request to the loopback listener, such as
/// `/auth/callback?code=…&state=…`.
///
/// `saved_client_id` is the issued id this attempt was made with, or `None`
/// for a first sign-in. A first sign-in must come back with a newly issued
/// id; a later one must not come back with a different one.
pub fn read_callback(
    target: &str,
    attempt: &Attempt,
    saved_client_id: Option<&str>,
) -> Result<Callback, CallbackError> {
    let (path, query) = target.split_once('?').unwrap_or((target, ""));
    if path != crate::CALLBACK_PATH {
        return Err(CallbackError::NotTheCallback);
    }
    let pairs = query_pairs(query);
    let get = |name: &str| {
        pairs
            .iter()
            .find(|(k, _)| k == name)
            .map(|(_, v)| v.as_str())
    };
    if get("state") != Some(attempt.state.as_str()) {
        return Err(CallbackError::StateMismatch);
    }
    if let Some(error) = get("error") {
        if error == "access_denied" {
            return Err(CallbackError::Declined);
        }
        return Err(CallbackError::Server {
            error: error.to_string(),
            description: get("error_description").map(str::to_string),
        });
    }
    let code = match get("code") {
        Some(code) if !code.is_empty() => code.to_string(),
        _ => return Err(CallbackError::Invalid("no code".to_string())),
    };
    let client_id = match (saved_client_id, get("client_id")) {
        (Some(saved), Some(returned)) if saved != returned => {
            return Err(CallbackError::Invalid(
                "the callback names a different client than the one signed in with".to_string(),
            ));
        }
        (Some(saved), _) => saved.to_string(),
        (None, Some(issued)) if !issued.is_empty() && issued != DYNAMIC_CLIENT_ID => {
            issued.to_string()
        }
        (None, _) => {
            return Err(CallbackError::Invalid(
                "a first sign-in came back without an issued client id".to_string(),
            ));
        }
    };
    Ok(Callback {
        code,
        client_id,
        scope: get("scope").map(str::to_string),
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    fn attempt() -> Attempt {
        Attempt {
            state: "st".into(),
            nonce: "no".into(),
            verifier: "dBjftJeZ4CVP-mB92K27uhbUJU1p1r_wW1gFWFOEjXk".into(),
            redirect_uri: crate::redirect_uri(1455),
        }
    }

    #[test]
    fn challenge_is_the_rfc_7636_example() {
        assert_eq!(
            attempt().challenge(),
            "E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM"
        );
    }

    #[test]
    fn fresh_attempts_differ_and_fit_pkce() {
        let a = Attempt::new(crate::redirect_uri(1455)).unwrap();
        let b = Attempt::new(crate::redirect_uri(1455)).unwrap();
        assert_ne!(a.state, b.state);
        assert_ne!(a.verifier, a.nonce);
        assert_eq!(a.verifier.len(), 43);
    }

    #[test]
    fn first_sign_in_registers_and_names_the_app() {
        let url = attempt().authorize_url("urn:uuid:1", "Tug", None);
        assert!(url.starts_with("https://auth.openai.com/api/accounts/authorize?"));
        assert!(url.contains("client_id=dynamic_agent_client&"));
        assert!(url.contains("agent_name_hint=Tug&"));
        assert!(url.contains("ext_agent_host_id=urn%3Auuid%3A1&"));
        assert!(url.contains("redirect_uri=http%3A%2F%2F127.0.0.1%3A1455%2Fauth%2Fcallback&"));
        assert!(url.contains(
            "scope=openid%20profile%20email%20offline_access%20resource.invoke%20chatgpt.tokens.use.direct&"
        ));
        assert!(url.contains("resource=https%3A%2F%2Fapi.openai.com%2Fv1&"));
        assert!(url.contains("code_challenge_method=S256&"));
        assert!(!url.contains("id_token_hint"));
    }

    #[test]
    fn a_later_sign_in_sends_the_issued_id_and_no_name() {
        let re = Reauthorize {
            client_id: "oaiapp_1",
            id_token_hint: Some("a.b.c"),
            login_hint: Some("u@example.com"),
        };
        let url = attempt().authorize_url("urn:uuid:1", "Tug", Some(&re));
        assert!(url.contains("client_id=oaiapp_1&"));
        assert!(url.contains("id_token_hint=a.b.c&"));
        assert!(url.contains("login_hint=u%40example.com&"));
        assert!(!url.contains("agent_name_hint"));
    }

    #[test]
    fn a_first_callback_yields_the_issued_client() {
        let got = read_callback(
            "/auth/callback?code=c1&state=st&client_id=oaiapp_9&scope=openid+email",
            &attempt(),
            None,
        );
        assert_eq!(
            got,
            Ok(Callback {
                code: "c1".into(),
                client_id: "oaiapp_9".into(),
                scope: Some("openid email".into()),
            })
        );
    }

    #[test]
    fn a_first_callback_without_an_issued_client_is_refused() {
        for target in [
            "/auth/callback?code=c1&state=st",
            "/auth/callback?code=c1&state=st&client_id=dynamic_agent_client",
        ] {
            assert!(matches!(
                read_callback(target, &attempt(), None),
                Err(CallbackError::Invalid(_))
            ));
        }
    }

    #[test]
    fn a_later_callback_keeps_the_saved_client_and_refuses_another() {
        let ok = read_callback(
            "/auth/callback?code=c&state=st",
            &attempt(),
            Some("oaiapp_1"),
        );
        assert_eq!(ok.unwrap().client_id, "oaiapp_1");
        let other = read_callback(
            "/auth/callback?code=c&state=st&client_id=oaiapp_2",
            &attempt(),
            Some("oaiapp_1"),
        );
        assert!(matches!(other, Err(CallbackError::Invalid(_))));
    }

    #[test]
    fn decline_state_and_stray_requests_are_told_apart() {
        let a = attempt();
        assert_eq!(
            read_callback("/favicon.ico", &a, None),
            Err(CallbackError::NotTheCallback)
        );
        assert_eq!(
            read_callback("/auth/callback?code=c&state=other", &a, None),
            Err(CallbackError::StateMismatch)
        );
        assert_eq!(
            read_callback("/auth/callback?error=access_denied&state=st", &a, None),
            Err(CallbackError::Declined)
        );
        assert_eq!(
            read_callback(
                "/auth/callback?error=server_error&error_description=try%20later&state=st",
                &a,
                None
            ),
            Err(CallbackError::Server {
                error: "server_error".into(),
                description: Some("try later".into()),
            })
        );
    }
}
