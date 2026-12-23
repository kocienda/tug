//! Sign in with ChatGPT, with the IO in it: the credential store and its
//! lock, token renewal and revocation, the loopback sign-in and the model
//! list. The protocol is `tugopenai-core`; this crate is the network, the
//! listener and the store, behind blocking calls. `tugtool openai` is a thin
//! front over it, and tugcast calls it off its async workers.
//!
//! One store and one lock serve every caller, because a refresh token is
//! replaced each time it is used and two refreshers that disagreed would end
//! the sign-in.
//!
//! Beside the sign-in the store can hold an OpenAI API key, a second account
//! the user may choose for Codex (`account`).
//!
//! Nothing here logs a token or a key, or formats one into a message.

use std::time::{SystemTime, UNIX_EPOCH};

use serde_json::Value;
use tugcore::instance::Paths;
use tugopenai_core::stream::{Model, read_models};
use tugopenai_core::token::Credential;

pub mod account;
pub mod client;
pub mod login;
pub mod store;

pub use account::{
    Account, AccountCredential, ApiKey, InUse, KeyAdded, account_credential, add_key,
    choose_account, in_use, key_model_ids, remove_key,
};
pub use client::{ModelsAnswer, TokenAnswer, TokenPoster, api_failure, streaming_agent};
pub use login::{CALLBACK_WAIT, SignInCancel, SignInOptions, SignInPrompt, SignedIn, sign_in};

use store::{StoreLock, load, lock_store, save};

/// A failure with a short stable code and a sentence for a person.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct OpenaiError {
    pub code: &'static str,
    pub message: String,
}

impl std::fmt::Display for OpenaiError {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.write_str(&self.message)
    }
}

impl std::error::Error for OpenaiError {}

pub(crate) fn fail(code: &'static str, message: impl Into<String>) -> OpenaiError {
    OpenaiError {
        code,
        message: message.into(),
    }
}

/// Unix seconds, now.
pub fn now() -> i64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_secs() as i64)
        .unwrap_or(0)
}

fn fresh_credential_locked(
    lock: &StoreLock,
    poster: &dyn TokenPoster,
) -> Result<Credential, OpenaiError> {
    let mut stored = load(lock)?;
    let credential = stored
        .credential
        .clone()
        .ok_or_else(|| fail("signed_out", "not logged in; run `tugtool openai login`"))?;
    if !credential.allows_plan_usage() {
        return Err(fail(
            "no_plan_usage",
            "logged in, but plan usage was not granted; run `tugtool openai login` and allow it",
        ));
    }
    if credential.needs_refresh(now()) {
        return client::refresh_locked(lock, &mut stored, poster);
    }
    Ok(credential)
}

/// The credential to make a request with, renewed first when its access
/// token is spent or nearly so. The store's lock is released before this
/// returns.
pub fn fresh_credential(paths: &Paths) -> Result<Credential, OpenaiError> {
    let lock = lock_store(paths)?;
    fresh_credential_locked(&lock, &client::agent())
}

/// A renewal that was asked for by name.
pub struct Refreshed {
    pub credential: Credential,
    /// Whether the refresh token was replaced.
    pub rotated: bool,
}

/// Renew the tokens now, whatever their age.
pub fn refresh(paths: &Paths) -> Result<Refreshed, OpenaiError> {
    let lock = lock_store(paths)?;
    let mut stored = load(&lock)?;
    let before = stored.credential.as_ref().map(|c| c.refresh_token.clone());
    let credential = client::refresh_locked(&lock, &mut stored, &client::agent())?;
    let rotated = before.as_deref() != Some(credential.refresh_token.as_str());
    Ok(Refreshed {
        credential,
        rotated,
    })
}

/// What a sign-out did.
pub struct SignedOut {
    /// False when there was no sign-in to end.
    pub was_signed_in: bool,
    /// Whether OpenAI confirmed the session is revoked.
    pub revoked: bool,
    /// Why it did not, when it did not.
    pub detail: String,
}

/// Sign out: ask OpenAI to revoke the session and remove the tokens from
/// this Mac. The registration is kept, so the next sign-in reuses it, and so
/// is an API key, which nothing starts using because of this.
pub fn sign_out(paths: &Paths) -> Result<SignedOut, OpenaiError> {
    let lock = lock_store(paths)?;
    let mut stored = load(&lock)?;
    let Some(credential) = stored.credential.take() else {
        return Ok(SignedOut {
            was_signed_in: false,
            revoked: false,
            detail: String::new(),
        });
    };
    let outcome = client::revoke(&client::agent(), &credential);
    // The tokens leave this Mac whether or not OpenAI confirmed: an
    // unconfirmed revocation is told to the user, never kept as a sign-in.
    save(&lock, &stored)?;
    Ok(SignedOut {
        was_signed_in: true,
        revoked: outcome.is_ok(),
        detail: outcome.err().unwrap_or_default(),
    })
}

/// The account's model list as it arrived, for a caller that keeps the raw
/// answer. A refusal is an answer here, with its status.
pub fn models_answer(paths: &Paths) -> Result<ModelsAnswer, OpenaiError> {
    let agent = client::agent();
    let credential = {
        let lock = lock_store(paths)?;
        fresh_credential_locked(&lock, &agent)?
    };
    client::fetch_models(&agent, &credential.access_token)
}

/// The account's models, hidden ones included; `Model::is_listed` tells
/// them apart.
pub fn models(paths: &Paths) -> Result<Vec<Model>, OpenaiError> {
    let answer = models_answer(paths)?;
    let body: Value = serde_json::from_str(&answer.text).unwrap_or(Value::Null);
    if answer.status != 200 {
        return Err(api_failure(answer.status, &body));
    }
    Ok(read_models(&body))
}

/// The store as it stands, for a caller that prints the sign-in's details.
pub struct Snapshot {
    pub credential: Option<Credential>,
    /// The client id of the kept registration, signed in or not.
    pub registered_client_id: Option<String>,
    /// The account Codex sessions run on, when the chosen one can be used.
    pub in_use: Option<Account>,
    /// The end of the stored API key, which is all of it a surface may show.
    pub key_last_four: Option<String>,
}

/// Read the store. No network, and nothing is renewed.
pub fn snapshot(paths: &Paths) -> Result<Snapshot, OpenaiError> {
    let lock = lock_store(paths)?;
    let stored = load(&lock)?;
    Ok(Snapshot {
        in_use: stored.account_in_use(),
        key_last_four: stored.api_key.as_ref().map(|k| k.last_four().to_string()),
        credential: stored.credential,
        registered_client_id: stored.registration.map(|r| r.client_id),
    })
}

/// The accounts as a surface may show them. It never carries a token or a key.
#[derive(Debug, Clone, PartialEq, Eq, Default)]
pub struct Status {
    pub signed_in: bool,
    /// Whether the grant carries the scope that spends the plan.
    pub plan_usage: bool,
    pub email: Option<String>,
    /// Unix seconds at which the access token expires.
    pub expires_at: Option<i64>,
    /// The account Codex sessions run on, when the chosen one can be used.
    pub in_use: Option<Account>,
    /// The end of the stored API key, when there is one.
    pub key_last_four: Option<String>,
}

fn status_of(snapshot: Snapshot) -> Status {
    let credential = snapshot.credential.as_ref();
    Status {
        signed_in: credential.is_some(),
        plan_usage: credential.is_some_and(Credential::allows_plan_usage),
        email: credential.and_then(|c| c.email.clone()),
        expires_at: credential.map(Credential::expires_at),
        in_use: snapshot.in_use,
        key_last_four: snapshot.key_last_four,
    }
}

/// Whether there is a sign-in and what it allows, whether there is a key, and
/// which of them is in use. No network, and nothing is renewed.
pub fn credential_status(paths: &Paths) -> Result<Status, OpenaiError> {
    Ok(status_of(snapshot(paths)?))
}

/// True when no registration is kept, so the next sign-in is this
/// installation's first: OpenAI will register a client and show its consent
/// screen. Read it before the sign-in that would write one.
pub fn is_first_sign_in(paths: &Paths) -> Result<bool, OpenaiError> {
    Ok(snapshot(paths)?.registered_client_id.is_none())
}

#[cfg(test)]
mod tests {
    use std::cell::RefCell;
    use std::os::unix::fs::PermissionsExt;
    use std::path::Path;

    use tugopenai_core::PLAN_SCOPE;
    use tugopenai_core::token::{REFRESH_MARGIN_SECS, TokenResponse};

    use super::*;
    use crate::store::{Registration, Stored, credential_path, lock_at};

    /// A token endpoint that answers from a script and keeps what it was sent.
    struct FakePoster {
        answer: RefCell<Option<TokenAnswer>>,
        forms: RefCell<Vec<Vec<(&'static str, String)>>>,
    }

    impl FakePoster {
        fn new(answer: Option<TokenAnswer>) -> Self {
            Self {
                answer: RefCell::new(answer),
                forms: RefCell::new(Vec::new()),
            }
        }
    }

    impl TokenPoster for FakePoster {
        fn post_token_form(
            &self,
            form: Vec<(&'static str, String)>,
        ) -> Result<TokenAnswer, OpenaiError> {
            self.forms.borrow_mut().push(form);
            Ok(self
                .answer
                .borrow_mut()
                .take()
                .expect("the token endpoint was asked more often than scripted"))
        }
    }

    fn credential(saved_at: i64) -> Credential {
        Credential {
            issuer: "https://auth.openai.com".to_string(),
            subject: "user-1".to_string(),
            email: Some("someone@example.com".to_string()),
            client_id: "client-1".to_string(),
            host_id: "urn:uuid:00000000-0000-4000-8000-000000000000".to_string(),
            id_token: "id-1".to_string(),
            access_token: "access-1".to_string(),
            refresh_token: "refresh-1".to_string(),
            token_type: "Bearer".to_string(),
            expires_in: 3600,
            scopes: vec!["openid".to_string(), PLAN_SCOPE.to_string()],
            saved_at,
            earliest_refresh_at: None,
        }
    }

    fn signed_in(saved_at: i64) -> Stored {
        let credential = credential(saved_at);
        Stored {
            registration: Some(Registration {
                client_id: credential.client_id.clone(),
                subject: credential.subject.clone(),
                email: credential.email.clone(),
                id_token: credential.id_token.clone(),
            }),
            credential: Some(credential),
            ..Stored::default()
        }
    }

    fn lock_in(dir: &Path) -> (StoreLock, std::path::PathBuf) {
        let paths = Paths::under(dir);
        let file = credential_path(&paths).unwrap();
        let lock = lock_at(&paths, file.clone()).unwrap();
        (lock, file)
    }

    #[test]
    fn a_saved_record_reads_back_and_is_private() {
        let dir = tempfile::tempdir().unwrap();
        let (lock, file) = lock_in(dir.path());
        save(&lock, &signed_in(now())).unwrap();
        assert_eq!(
            std::fs::metadata(&file).unwrap().permissions().mode() & 0o777,
            0o600
        );
        let stored = load(&lock).unwrap();
        assert_eq!(stored.credential.unwrap().refresh_token, "refresh-1");
        assert_eq!(stored.registration.unwrap().client_id, "client-1");
    }

    #[test]
    fn the_record_lives_in_tugs_data_directory() {
        let dir = tempfile::tempdir().unwrap();
        let paths = Paths::under(dir.path());
        assert_eq!(
            credential_path(&paths).unwrap(),
            paths.base_data_dir.join("openai").join("credential.json")
        );
    }

    #[test]
    fn a_leftover_temporary_file_does_not_widen_the_record() {
        let dir = tempfile::tempdir().unwrap();
        let (lock, file) = lock_in(dir.path());
        let tmp = file.with_extension("tmp");
        std::fs::write(&tmp, b"{}").unwrap();
        std::fs::set_permissions(&tmp, std::fs::Permissions::from_mode(0o644)).unwrap();
        save(&lock, &signed_in(now())).unwrap();
        assert_eq!(
            std::fs::metadata(&file).unwrap().permissions().mode() & 0o777,
            0o600
        );
    }

    #[test]
    fn an_empty_record_removes_the_file() {
        let dir = tempfile::tempdir().unwrap();
        let (lock, file) = lock_in(dir.path());
        save(&lock, &signed_in(now())).unwrap();
        assert!(file.exists());
        save(&lock, &Stored::default()).unwrap();
        assert!(!file.exists());
        assert!(load(&lock).unwrap().credential.is_none());
    }

    #[test]
    fn a_credential_outside_the_margin_is_returned_without_the_network() {
        let dir = tempfile::tempdir().unwrap();
        let (lock, _) = lock_in(dir.path());
        save(&lock, &signed_in(now())).unwrap();
        let poster = FakePoster::new(None);
        let credential = fresh_credential_locked(&lock, &poster).unwrap();
        assert_eq!(credential.access_token, "access-1");
        assert!(poster.forms.borrow().is_empty());
    }

    #[test]
    fn a_credential_inside_the_margin_is_renewed_and_the_new_refresh_token_kept() {
        let dir = tempfile::tempdir().unwrap();
        let (lock, _) = lock_in(dir.path());
        // Saved long enough ago that expiry is inside the margin.
        save(&lock, &signed_in(now() - 3600 + REFRESH_MARGIN_SECS - 10)).unwrap();
        let tokens: TokenResponse = serde_json::from_value(serde_json::json!({
            "access_token": "access-2",
            "refresh_token": "refresh-2",
            "id_token": "id-2",
            "expires_in": 3600,
        }))
        .unwrap();
        let poster = FakePoster::new(Some(TokenAnswer::Tokens(Box::new(tokens))));
        let credential = fresh_credential_locked(&lock, &poster).unwrap();
        assert_eq!(credential.access_token, "access-2");

        let forms = poster.forms.borrow();
        assert_eq!(forms.len(), 1);
        let sent = |key: &str| {
            forms[0]
                .iter()
                .find(|(k, _)| *k == key)
                .map(|(_, v)| v.as_str())
        };
        assert_eq!(sent("grant_type"), Some("refresh_token"));
        assert_eq!(sent("refresh_token"), Some("refresh-1"));

        let stored = load(&lock).unwrap();
        assert_eq!(stored.credential.unwrap().refresh_token, "refresh-2");
        assert_eq!(stored.registration.unwrap().id_token, "id-2");
    }

    #[test]
    fn a_reused_refresh_token_clears_the_tokens_and_keeps_the_registration() {
        let dir = tempfile::tempdir().unwrap();
        let (lock, _) = lock_in(dir.path());
        save(&lock, &signed_in(now() - 7200)).unwrap();
        let poster = FakePoster::new(Some(TokenAnswer::Refused {
            status: 400,
            code: Some("refresh_token_reused".to_string()),
        }));
        let error = fresh_credential_locked(&lock, &poster).unwrap_err();
        assert_eq!(error.code, "signed_out");
        let stored = load(&lock).unwrap();
        assert!(stored.credential.is_none());
        assert_eq!(stored.registration.unwrap().client_id, "client-1");
    }

    #[test]
    fn a_status_carries_no_token() {
        let status = status_of(Snapshot {
            credential: Some(credential(1000)),
            registered_client_id: None,
            in_use: Some(Account::Plan),
            key_last_four: Some("wxyz".to_string()),
        });
        assert_eq!(
            status,
            Status {
                signed_in: true,
                plan_usage: true,
                email: Some("someone@example.com".to_string()),
                expires_at: Some(4600),
                in_use: Some(Account::Plan),
                key_last_four: Some("wxyz".to_string()),
            }
        );
    }
}
