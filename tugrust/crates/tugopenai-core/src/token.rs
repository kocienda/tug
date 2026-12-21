//! Tokens: the requests that obtain, renew and revoke them, the record that
//! is kept, and the check an ID token must pass before its claims are used.

use base64::Engine;
use base64::engine::general_purpose::URL_SAFE_NO_PAD;
use serde::{Deserialize, Serialize};
use serde_json::Value;

use crate::authorize::{Attempt, Callback};
use crate::{PLAN_SCOPE, RESOURCE};

/// What the token endpoint answers, for a code and for a refresh alike.
#[derive(Clone, Deserialize)]
pub struct TokenResponse {
    pub access_token: String,
    pub refresh_token: Option<String>,
    pub id_token: Option<String>,
    #[serde(default)]
    pub token_type: Option<String>,
    #[serde(default)]
    pub expires_in: Option<i64>,
    #[serde(default)]
    pub scope: Option<String>,
    /// Named in the documentation's field list and not defined there, so it
    /// is kept as it arrived.
    #[serde(default)]
    pub earliest_refresh_at: Option<Value>,
}

/// One signed-in account, as it is kept. Every field is written together, so
/// a client id is never paired with another registration's tokens.
#[derive(Clone, Serialize, Deserialize)]
pub struct Credential {
    pub issuer: String,
    pub subject: String,
    pub email: Option<String>,
    /// The id OpenAI issued at registration, never the dynamic one.
    pub client_id: String,
    pub host_id: String,
    pub id_token: String,
    pub access_token: String,
    pub refresh_token: String,
    pub token_type: String,
    pub expires_in: i64,
    pub scopes: Vec<String>,
    /// Unix seconds at which the tokens were received.
    pub saved_at: i64,
    #[serde(default)]
    pub earliest_refresh_at: Option<Value>,
}

/// A credential never prints its tokens, in a panic or a debug line.
impl std::fmt::Debug for Credential {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.debug_struct("Credential")
            .field("subject", &self.subject)
            .field("client_id", &self.client_id)
            .field("scopes", &self.scopes)
            .field("saved_at", &self.saved_at)
            .finish_non_exhaustive()
    }
}

/// How long before expiry an access token is treated as spent.
pub const REFRESH_MARGIN_SECS: i64 = 300;

impl Credential {
    /// Unix seconds at which the access token expires.
    pub fn expires_at(&self) -> i64 {
        self.saved_at + self.expires_in
    }

    pub fn needs_refresh(&self, now: i64) -> bool {
        now >= self.expires_at() - REFRESH_MARGIN_SECS
    }

    /// A valid sign-in is not yet permission to spend the plan: the grant
    /// must carry the direct-use scope.
    pub fn allows_plan_usage(&self) -> bool {
        self.scopes.iter().any(|s| s == PLAN_SCOPE)
    }

    /// The credential a refresh leaves: the same registration and identity,
    /// with every token the response carried replacing the old one.
    pub fn refreshed(&self, response: TokenResponse, now: i64) -> Credential {
        Credential {
            access_token: response.access_token,
            refresh_token: response
                .refresh_token
                .unwrap_or_else(|| self.refresh_token.clone()),
            id_token: response.id_token.unwrap_or_else(|| self.id_token.clone()),
            token_type: response
                .token_type
                .unwrap_or_else(|| self.token_type.clone()),
            expires_in: response.expires_in.unwrap_or(self.expires_in),
            scopes: response
                .scope
                .map(|s| split_scopes(&s))
                .unwrap_or_else(|| self.scopes.clone()),
            saved_at: now,
            earliest_refresh_at: response.earliest_refresh_at,
            ..self.clone()
        }
    }
}

pub fn split_scopes(scope: &str) -> Vec<String> {
    scope.split_whitespace().map(str::to_string).collect()
}

/// The form that exchanges a callback's code. The redirect and the resource
/// repeat the authorize request's exactly; there is no client secret.
pub fn code_exchange_form(attempt: &Attempt, callback: &Callback) -> Vec<(&'static str, String)> {
    vec![
        ("grant_type", "authorization_code".to_string()),
        ("client_id", callback.client_id.clone()),
        ("code", callback.code.clone()),
        ("code_verifier", attempt.verifier.clone()),
        ("redirect_uri", attempt.redirect_uri.clone()),
        ("resource", RESOURCE.to_string()),
    ]
}

/// The form that renews a credential. No scope is sent, which keeps the grant.
pub fn refresh_form(credential: &Credential) -> Vec<(&'static str, String)> {
    vec![
        ("grant_type", "refresh_token".to_string()),
        ("client_id", credential.client_id.clone()),
        ("refresh_token", credential.refresh_token.clone()),
        ("resource", RESOURCE.to_string()),
    ]
}

/// The form that revokes a credential's refresh token at sign-out.
pub fn revoke_form(credential: &Credential) -> Vec<(&'static str, String)> {
    vec![
        ("token", credential.refresh_token.clone()),
        ("token_type_hint", "refresh_token".to_string()),
        ("client_id", credential.client_id.clone()),
    ]
}

/// What a failed refresh means for the credential.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum RefreshFailure {
    /// The refresh token is spent, expired, reused or revoked: clear the
    /// tokens and sign in again with the saved client id.
    SignInAgain,
    /// The client itself is wrong. Signing in again will not help.
    Misconfigured,
    /// Anything else, a network fault or a 5xx among them: keep the
    /// credential and try later.
    Transient,
}

pub fn classify_refresh_error(error_code: &str) -> RefreshFailure {
    match error_code {
        "invalid_grant"
        | "invalid_refresh_token"
        | "token_expired"
        | "refresh_token_expired"
        | "refresh_token_invalidated"
        | "refresh_token_reused" => RefreshFailure::SignInAgain,
        "invalid_client" => RefreshFailure::Misconfigured,
        _ => RefreshFailure::Transient,
    }
}

/// The `error` code of a token endpoint's error body, when it has one. The
/// endpoint answers either `{"error": "code"}` or `{"error": {"code": …}}`.
pub fn error_code_of(body: &Value) -> Option<String> {
    match body.get("error")? {
        Value::String(code) => Some(code.clone()),
        Value::Object(obj) => obj
            .get("code")
            .or_else(|| obj.get("type"))
            .and_then(Value::as_str)
            .map(str::to_string),
        _ => None,
    }
}

/// What an ID token is checked against.
#[derive(Debug, Clone)]
pub struct Expected<'a> {
    pub issuer: &'a str,
    /// The issued client id.
    pub audience: &'a str,
    /// The attempt's nonce. `None` for a token a refresh returned, which
    /// answers no authorize request.
    pub nonce: Option<&'a str>,
    /// Unix seconds.
    pub now: i64,
}

/// The claims this crate reads from a verified ID token.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct IdClaims {
    pub subject: String,
    pub email: Option<String>,
}

/// Seconds of clock difference tolerated on `exp`.
const CLOCK_LEEWAY_SECS: i64 = 60;

fn b64(part: &str) -> Result<Vec<u8>, String> {
    URL_SAFE_NO_PAD
        .decode(part.trim_end_matches('='))
        .map_err(|_| "the ID token is not base64url".to_string())
}

fn jwk_bytes(key: &Value, field: &str) -> Result<Vec<u8>, String> {
    let text = key
        .get(field)
        .and_then(Value::as_str)
        .ok_or_else(|| format!("a signing key has no `{field}`"))?;
    b64(text)
}

fn signature_holds(
    alg: &str,
    key: &Value,
    message: &[u8],
    signature: &[u8],
) -> Result<bool, String> {
    match alg {
        "RS256" => {
            let n = jwk_bytes(key, "n")?;
            let e = jwk_bytes(key, "e")?;
            let public = ring::signature::RsaPublicKeyComponents { n: &n, e: &e };
            Ok(public
                .verify(
                    &ring::signature::RSA_PKCS1_2048_8192_SHA256,
                    message,
                    signature,
                )
                .is_ok())
        }
        "ES256" => {
            let mut point = vec![0x04];
            point.extend(jwk_bytes(key, "x")?);
            point.extend(jwk_bytes(key, "y")?);
            let public = ring::signature::UnparsedPublicKey::new(
                &ring::signature::ECDSA_P256_SHA256_FIXED,
                point,
            );
            Ok(public.verify(message, signature).is_ok())
        }
        other => Err(format!(
            "the ID token is signed with `{other}`, which this build does not check"
        )),
    }
}

/// Check an ID token: its signature against the published keys, then its
/// issuer, audience, expiry and nonce. Only a token that passes all of them
/// yields claims.
pub fn verify_id_token(
    jwt: &str,
    jwks: &Value,
    expected: &Expected<'_>,
) -> Result<IdClaims, String> {
    let mut parts = jwt.split('.');
    let (Some(head), Some(body), Some(sig), None) =
        (parts.next(), parts.next(), parts.next(), parts.next())
    else {
        return Err("the ID token is not three dot-separated parts".to_string());
    };
    let header: Value =
        serde_json::from_slice(&b64(head)?).map_err(|_| "the ID token's header is not JSON")?;
    let claims: Value =
        serde_json::from_slice(&b64(body)?).map_err(|_| "the ID token's claims are not JSON")?;
    let signature = b64(sig)?;
    let alg = header
        .get("alg")
        .and_then(Value::as_str)
        .ok_or("the ID token names no algorithm")?;
    let kid = header.get("kid").and_then(Value::as_str);

    let keys = jwks
        .get("keys")
        .and_then(Value::as_array)
        .ok_or("the published key set has no `keys`")?;
    let candidates: Vec<&Value> = keys
        .iter()
        .filter(|key| match (kid, key.get("kid").and_then(Value::as_str)) {
            (Some(wanted), Some(have)) => wanted == have,
            _ => true,
        })
        .collect();
    if candidates.is_empty() {
        return Err("no published key matches the ID token's key id".to_string());
    }
    let message = format!("{head}.{body}");
    let mut held = false;
    for key in candidates {
        if signature_holds(alg, key, message.as_bytes(), &signature)? {
            held = true;
            break;
        }
    }
    if !held {
        return Err("the ID token's signature does not verify".to_string());
    }

    if claims.get("iss").and_then(Value::as_str) != Some(expected.issuer) {
        return Err("the ID token is from another issuer".to_string());
    }
    let audience_ok = match claims.get("aud") {
        Some(Value::String(aud)) => aud == expected.audience,
        Some(Value::Array(auds)) => auds.iter().any(|a| a.as_str() == Some(expected.audience)),
        _ => false,
    };
    if !audience_ok {
        return Err("the ID token was issued to another client".to_string());
    }
    let exp = claims
        .get("exp")
        .and_then(Value::as_i64)
        .ok_or("the ID token has no expiry")?;
    if expected.now > exp + CLOCK_LEEWAY_SECS {
        return Err("the ID token has expired".to_string());
    }
    if let Some(nonce) = expected.nonce {
        if claims.get("nonce").and_then(Value::as_str) != Some(nonce) {
            return Err("the ID token answers a different sign-in attempt".to_string());
        }
    }
    let subject = claims
        .get("sub")
        .and_then(Value::as_str)
        .filter(|s| !s.is_empty())
        .ok_or("the ID token names no subject")?
        .to_string();
    Ok(IdClaims {
        subject,
        email: claims
            .get("email")
            .and_then(Value::as_str)
            .map(str::to_string),
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    /// A token signed with a throwaway 2048-bit key made for this test; its
    /// claims are issuer `https://auth.openai.com`, audience `oaiapp_test`,
    /// subject `user-1`, nonce `n1`, expiry 1800003600.
    const JWT: &str = "eyJhbGciOiJSUzI1NiIsImtpZCI6ImsxIiwidHlwIjoiSldUIn0.eyJpc3MiOiJodHRwczovL2F1dGgub3BlbmFpLmNvbSIsImF1ZCI6Im9haWFwcF90ZXN0Iiwic3ViIjoidXNlci0xIiwiZW1haWwiOiJ1QGV4YW1wbGUuY29tIiwibm9uY2UiOiJuMSIsImlhdCI6MTgwMDAwMDAwMCwiZXhwIjoxODAwMDAzNjAwfQ.cIGischukTZDr2CCck7mYDgydZVZGRFo8xVW4LZUD6K81UoWJI45e09ukO5xO4uRgzPjfh4yGXpFbe5ijsKODwqiYYkAASQmDtx1VEnWkb_p5MyoGggygXroX64OvBec2YpEbKZya1KC8-DbaJTo5ilXxgJmrFFSuMxtX5GeCUFNc5BVQHUH_fPMT7iVfQJE74z9mKONhIWUqwFxd-7uEf_F12v4PdKrxqjwmp1W_zGQl-IRXquDz1Uqn1V0Zl8WoxDDqChY6b9U85F63QMT5KTHjPuAACepkY82NDZqMOmVAzaVisleBa1xanoQlB4oSMnsNeEb8BYQ71WGFNztfw";
    const N: &str = "rSBJFk-5FZkaydNCqotQ9fvNUvfJG1ddfFc02p__0A7MbX50keLBqMGaihMHeUw6xVLkKaIu0dxJ8-r0hlfKPGOoNbfpXjV2HwqlUHlj4mMN5dOEyAzJo2G-tycRtt1WXBsU7xF8vF9sDWqvxAaqhKZNejBVDYwPJ59LefIpx5-WVa25cxOI7yHc3cTKhQ33RE9nJCJUeyKGmsQJqfSNPC_hBeo0L77pAj4JaN9ca8zUV4SQyE6mcnAGAos8lC6pieNi-EHoDBYpyE9LV6gzF-gKv58anprIafUfdqLi8EeOUBPGvKqWeR0Py3Nb0wEbDn6SU2GXUGN84Mh108MmWQ";

    fn jwks() -> Value {
        json!({"keys": [
            {"kty": "RSA", "kid": "other", "n": "AQAB", "e": "AQAB"},
            {"kty": "RSA", "kid": "k1", "n": N, "e": "AQAB"},
        ]})
    }

    fn expected() -> Expected<'static> {
        Expected {
            issuer: "https://auth.openai.com",
            audience: "oaiapp_test",
            nonce: Some("n1"),
            now: 1_800_000_100,
        }
    }

    #[test]
    fn a_good_token_yields_its_claims() {
        assert_eq!(
            verify_id_token(JWT, &jwks(), &expected()),
            Ok(IdClaims {
                subject: "user-1".into(),
                email: Some("u@example.com".into()),
            })
        );
    }

    #[test]
    fn each_check_refuses_on_its_own() {
        let wrong = |change: fn(&mut Expected<'static>)| {
            let mut e = expected();
            change(&mut e);
            verify_id_token(JWT, &jwks(), &e)
        };
        assert!(wrong(|e| e.issuer = "https://evil.example").is_err());
        assert!(wrong(|e| e.audience = "oaiapp_other").is_err());
        assert!(wrong(|e| e.nonce = Some("n2")).is_err());
        assert!(wrong(|e| e.now = 1_800_003_600 + 61).is_err());
        // A refreshed token answers no attempt, so no nonce is asked of it.
        assert!(wrong(|e| e.nonce = None).is_ok());
    }

    #[test]
    fn a_tampered_token_or_a_missing_key_is_refused() {
        let (head, rest) = JWT.split_once('.').unwrap();
        let (_, sig) = rest.split_once('.').unwrap();
        let forged_claims = URL_SAFE_NO_PAD.encode(
            br#"{"iss":"https://auth.openai.com","aud":"oaiapp_test","sub":"admin","nonce":"n1","exp":1800003600}"#,
        );
        let forged = format!("{head}.{forged_claims}.{sig}");
        assert_eq!(
            verify_id_token(&forged, &jwks(), &expected()),
            Err("the ID token's signature does not verify".to_string())
        );
        let none = json!({"keys": [{"kty": "RSA", "kid": "zz", "n": N, "e": "AQAB"}]});
        assert!(verify_id_token(JWT, &none, &expected()).is_err());
        assert!(verify_id_token("a.b", &jwks(), &expected()).is_err());
    }

    #[test]
    fn an_es256_token_is_checked_too() {
        use ring::signature::{ECDSA_P256_SHA256_FIXED_SIGNING, EcdsaKeyPair, KeyPair};
        let rng = ring::rand::SystemRandom::new();
        let pkcs8 = EcdsaKeyPair::generate_pkcs8(&ECDSA_P256_SHA256_FIXED_SIGNING, &rng).unwrap();
        let pair = EcdsaKeyPair::from_pkcs8(&ECDSA_P256_SHA256_FIXED_SIGNING, pkcs8.as_ref(), &rng)
            .unwrap();
        let point = pair.public_key().as_ref();
        let key = json!({"keys": [{
            "kty": "EC", "crv": "P-256",
            "x": URL_SAFE_NO_PAD.encode(&point[1..33]),
            "y": URL_SAFE_NO_PAD.encode(&point[33..65]),
        }]});
        let head = URL_SAFE_NO_PAD.encode(br#"{"alg":"ES256"}"#);
        let body = URL_SAFE_NO_PAD.encode(
            br#"{"iss":"https://auth.openai.com","aud":["x","oaiapp_test"],"sub":"user-2","nonce":"n1","exp":1800003600}"#,
        );
        let message = format!("{head}.{body}");
        let sig = pair.sign(&rng, message.as_bytes()).unwrap();
        let jwt = format!("{message}.{}", URL_SAFE_NO_PAD.encode(sig.as_ref()));
        let claims = verify_id_token(&jwt, &key, &expected()).unwrap();
        assert_eq!(claims.subject, "user-2");
        assert_eq!(claims.email, None);
    }

    #[test]
    fn an_unknown_algorithm_is_named_not_passed() {
        let head = URL_SAFE_NO_PAD.encode(br#"{"alg":"none"}"#);
        let jwt = format!("{head}.e30.AA");
        let err = verify_id_token(&jwt, &jwks(), &expected()).unwrap_err();
        assert!(err.contains("`none`"), "{err}");
    }

    fn credential() -> Credential {
        Credential {
            issuer: "https://auth.openai.com".into(),
            subject: "user-1".into(),
            email: None,
            client_id: "oaiapp_1".into(),
            host_id: "urn:uuid:1".into(),
            id_token: "id-old".into(),
            access_token: "at-old".into(),
            refresh_token: "rt-old".into(),
            token_type: "Bearer".into(),
            expires_in: 3600,
            scopes: split_scopes("openid chatgpt.tokens.use.direct"),
            saved_at: 1000,
            earliest_refresh_at: None,
        }
    }

    #[test]
    fn expiry_and_the_plan_scope_are_read_from_the_record() {
        let c = credential();
        assert_eq!(c.expires_at(), 4600);
        assert!(!c.needs_refresh(4299));
        assert!(c.needs_refresh(4300));
        assert!(c.allows_plan_usage());
        let mut identity_only = c.clone();
        identity_only.scopes = split_scopes("openid email");
        assert!(!identity_only.allows_plan_usage());
    }

    #[test]
    fn a_refresh_replaces_the_tokens_and_keeps_the_registration() {
        let response: TokenResponse = serde_json::from_value(json!({
            "access_token": "at-new", "refresh_token": "rt-new", "expires_in": 3600
        }))
        .unwrap();
        let next = credential().refreshed(response, 5000);
        assert_eq!(next.access_token, "at-new");
        assert_eq!(next.refresh_token, "rt-new");
        assert_eq!(next.id_token, "id-old");
        assert_eq!(next.client_id, "oaiapp_1");
        assert_eq!(next.saved_at, 5000);
        assert!(next.allows_plan_usage());
    }

    #[test]
    fn debug_output_carries_no_token() {
        let text = format!("{:?}", credential());
        for secret in ["at-old", "rt-old", "id-old"] {
            assert!(!text.contains(secret), "{text}");
        }
    }

    #[test]
    fn refresh_errors_sort_into_three_outcomes() {
        assert_eq!(
            classify_refresh_error("refresh_token_reused"),
            RefreshFailure::SignInAgain
        );
        assert_eq!(
            classify_refresh_error("invalid_client"),
            RefreshFailure::Misconfigured
        );
        assert_eq!(
            classify_refresh_error("server_error"),
            RefreshFailure::Transient
        );
        assert_eq!(
            error_code_of(&json!({"error": "invalid_grant"})).as_deref(),
            Some("invalid_grant")
        );
        assert_eq!(
            error_code_of(&json!({"error": {"code": "token_expired"}})).as_deref(),
            Some("token_expired")
        );
    }

    #[test]
    fn the_forms_carry_what_the_documentation_lists() {
        let attempt = Attempt {
            state: "s".into(),
            nonce: "n".into(),
            verifier: "v".into(),
            redirect_uri: crate::redirect_uri(1455),
        };
        let callback = Callback {
            code: "c".into(),
            client_id: "oaiapp_1".into(),
            scope: None,
        };
        let names = |form: Vec<(&'static str, String)>| -> Vec<&'static str> {
            form.into_iter().map(|(k, _)| k).collect()
        };
        assert_eq!(
            names(code_exchange_form(&attempt, &callback)),
            [
                "grant_type",
                "client_id",
                "code",
                "code_verifier",
                "redirect_uri",
                "resource"
            ]
        );
        assert_eq!(
            names(refresh_form(&credential())),
            ["grant_type", "client_id", "refresh_token", "resource"]
        );
        assert_eq!(
            names(revoke_form(&credential())),
            ["token", "token_type_hint", "client_id"]
        );
    }
}
