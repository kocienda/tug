//! Sign in with ChatGPT, for an open-source app that runs on the user's Mac.
//!
//! This crate is the protocol with no network in it: it builds the authorize
//! URL, reads the loopback callback, shapes the token requests, checks the ID
//! token, and parses the Responses event stream. The caller does the HTTP, so
//! `tugtool` can drive it with a blocking client and tugcast with an async
//! one, and both follow one reading of OpenAI's documentation
//! (`https://developers.openai.com/siwc/llms.txt`, the open-source pages).
//!
//! Nothing here logs, and nothing here formats a token into a message. A
//! credential leaves this crate only as the fields of [`token::Credential`].

pub mod authorize;
pub mod stream;
pub mod token;

/// The authorization server.
pub const ISSUER: &str = "https://auth.openai.com";
/// Where the system browser is sent.
pub const AUTHORIZE_URL: &str = "https://auth.openai.com/api/accounts/authorize";
/// Where a code or a refresh token is exchanged.
pub const TOKEN_URL: &str = "https://auth.openai.com/api/accounts/oauth/token";
/// The discovery document, which names the JWKS and the revocation endpoint.
pub const DISCOVERY_URL: &str = "https://auth.openai.com/.well-known/openid-configuration";
/// The resource every token is asked for, and the API's base.
pub const RESOURCE: &str = "https://api.openai.com/v1";
/// The client id of a first sign-in, before OpenAI has issued one.
pub const DYNAMIC_CLIENT_ID: &str = "dynamic_agent_client";
/// Identity, plus the three scopes plan usage needs.
pub const SCOPES: &str =
    "openid profile email offline_access resource.invoke chatgpt.tokens.use.direct";
/// The scope without which a sign-in is an identity and nothing more.
pub const PLAN_SCOPE: &str = "chatgpt.tokens.use.direct";
/// The callback's path. Only the port of the redirect may vary.
pub const CALLBACK_PATH: &str = "/auth/callback";
/// The port the documentation's examples use, tried first.
pub const DEFAULT_CALLBACK_PORT: u16 = 1455;

/// The redirect for a loopback listener on `port`. The host is the literal
/// address: the documentation forbids `localhost` here.
pub fn redirect_uri(port: u16) -> String {
    format!("http://127.0.0.1:{port}{CALLBACK_PATH}")
}

/// What the app should do about a structured error code from the Responses
/// API, in one sentence. `None` for a code this crate does not know.
pub fn advice_for(code: &str) -> Option<&'static str> {
    Some(match code {
        "subscription_sharing_user_not_eligible" => {
            "this account, workspace or policy does not allow plan usage here; signing in again will not change it"
        }
        "subscription_sharing_usage_limit_exceeded" => {
            "the plan's usage limit is reached; manage it at https://chatgpt.com/settings/usage"
        }
        "subscription_sharing_usage_unavailable" | "subscription_sharing_user_unavailable" => {
            "temporarily unavailable; retry after a pause"
        }
        "subscription_sharing_unsupported_capability" => {
            "the request used a field or tool this preview does not accept; do not retry it unchanged"
        }
        "subscription_sharing_route_not_supported" => {
            "this endpoint or method is not open to plan usage"
        }
        "subscription_sharing_invalid_user" => "sign in again",
        "chatpass_v2_scope_not_authorized" | "chatpass_v2_invalid_authorization_context" => {
            "the client or its grant is misconfigured"
        }
        _ => return None,
    })
}
