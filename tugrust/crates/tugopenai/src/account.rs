//! The two accounts a Codex session can run on, a ChatGPT plan and an OpenAI
//! API key, and the rules for which one is in use.
//!
//! The plan comes first, and only the user's own act moves a session onto
//! the key, because a key is billed by the token: an account that stops
//! working leaves nothing in use, never the other one. The rules are
//! [`Stored`]'s methods, pure over the record; the functions here put them
//! under the store's lock.
//!
//! The key is never formatted into a message, and neither is OpenAI's own
//! text about it, which quotes it back.

use serde::{Deserialize, Serialize};
use tugcore::instance::Paths;
use tugopenai_core::stream::read_models;
use tugopenai_core::token::Credential;

use crate::client::{self, TokenPoster};
use crate::store::{StoreLock, Stored, load, lock_store, save};
use crate::{OpenaiError, fail, fresh_credential_locked};

/// An account a Codex session can run on.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Account {
    Plan,
    Key,
}

/// What the user last chose, as the record keeps it.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Default, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum Choice {
    /// The plan, which is also what a record that says nothing means.
    #[default]
    Plan,
    Key,
    /// The key in use was removed, and nothing has been chosen since.
    Unmade,
}

/// An OpenAI API key. It has no `Debug` or `Display`, so it cannot reach a
/// log or a message by accident.
#[derive(Clone, Serialize, Deserialize)]
#[serde(transparent)]
pub struct ApiKey(String);

/// The shortest text taken for a key. OpenAI's are far longer; this keeps the
/// four characters a surface shows from being most of what was typed.
const KEY_MIN_CHARS: usize = 16;

impl ApiKey {
    /// Read a pasted key. The ends are trimmed; anything that could not be
    /// sent as a bearer token is refused here, without asking OpenAI.
    pub fn parse(pasted: &str) -> Result<Self, OpenaiError> {
        let key = pasted.trim();
        if key.len() < KEY_MIN_CHARS || !key.chars().all(|c| c.is_ascii_graphic()) {
            return Err(fail("not_a_key", "that is not an OpenAI API key"));
        }
        Ok(Self(key.to_string()))
    }

    /// The key itself, for a request header or a child's environment.
    pub fn secret(&self) -> &str {
        &self.0
    }

    /// The part a surface may show.
    pub fn last_four(&self) -> &str {
        // `parse` admits ASCII alone, but the record is a file: find the
        // boundary rather than trust it.
        match self.0.char_indices().rev().nth(3) {
            Some((at, _)) if self.0.len() >= KEY_MIN_CHARS => &self.0[at..],
            _ => "",
        }
    }
}

impl Stored {
    /// Whether there is a sign-in that can spend a plan.
    fn has_usable_plan(&self) -> bool {
        self.credential
            .as_ref()
            .is_some_and(Credential::allows_plan_usage)
    }

    /// The account Codex sessions run on, or `None` when the chosen one
    /// cannot be used. The other account is never the answer to that.
    pub fn account_in_use(&self) -> Option<Account> {
        match self.choice {
            Choice::Plan if self.has_usable_plan() => Some(Account::Plan),
            Choice::Key if self.api_key.is_some() => Some(Account::Key),
            _ => None,
        }
    }

    /// Keep a key. With no usable plan, adding it is choosing it.
    fn add_key(&mut self, key: ApiKey) {
        self.api_key = Some(key);
        if !self.has_usable_plan() {
            self.choice = Choice::Key;
        }
    }

    /// Forget the key. When it was in use, nothing is until the user chooses.
    /// Returns whether there was one.
    fn remove_key(&mut self) -> bool {
        let had = self.api_key.take().is_some();
        if self.choice == Choice::Key {
            self.choice = Choice::Unmade;
        }
        had
    }

    /// Note a finished ChatGPT sign-in, which chooses the plan. One that was
    /// granted no plan usage has no plan to choose, so it leaves a key that
    /// is in use alone.
    pub(crate) fn signed_in_with_chatgpt(&mut self) {
        if self.has_usable_plan() || self.account_in_use() != Some(Account::Key) {
            self.choice = Choice::Plan;
        }
    }

    /// Make `account` the one in use, or say why it cannot be.
    fn choose(&mut self, account: Account) -> Result<(), OpenaiError> {
        self.choice = match account {
            Account::Plan if self.credential.is_none() => {
                return Err(fail("signed_out", "not signed in with ChatGPT"));
            }
            Account::Plan if !self.has_usable_plan() => {
                return Err(fail(
                    "no_plan_usage",
                    "this ChatGPT sign-in was not granted plan usage",
                ));
            }
            Account::Key if self.api_key.is_none() => {
                return Err(fail("no_key", "no OpenAI API key has been added"));
            }
            Account::Plan => Choice::Plan,
            Account::Key => Choice::Key,
        };
        Ok(())
    }
}

/// Whatever asks OpenAI for the model list with a key, and says with what
/// HTTP status it answered. The network is one; a test's stand-in is another.
trait KeyChecker {
    fn models_status(&self, key: &ApiKey) -> Result<u16, OpenaiError>;
}

impl KeyChecker for ureq::Agent {
    fn models_status(&self, key: &ApiKey) -> Result<u16, OpenaiError> {
        client::fetch_models(self, key.secret()).map(|answer| answer.status)
    }
}

/// A key that was stored.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct KeyAdded {
    /// The account in use now, which adding a key beside a plan leaves alone.
    pub in_use: Option<Account>,
    /// Why the key could not be checked, when it could not. It is stored
    /// all the same: a restricted key or a lost network is not a wrong key.
    pub unchecked: Option<String>,
}

/// Check a pasted key with OpenAI and store it. A key OpenAI refuses is not
/// stored, and whatever was stored before it stays.
pub fn add_key(paths: &Paths, pasted: &str) -> Result<KeyAdded, OpenaiError> {
    add_key_with(pasted, &client::agent(), || lock_store(paths))
}

fn add_key_with(
    pasted: &str,
    checker: &dyn KeyChecker,
    lock: impl FnOnce() -> Result<StoreLock, OpenaiError>,
) -> Result<KeyAdded, OpenaiError> {
    let key = ApiKey::parse(pasted)?;
    // Asked before the lock is taken, so nothing queues behind the network.
    let unchecked = match checker.models_status(&key) {
        Ok(200) => None,
        Ok(401) => return Err(fail("key_refused", "OpenAI did not accept this API key")),
        Ok(status) => Some(format!("OpenAI answered HTTP {status}")),
        Err(e) => Some(e.message),
    };
    let lock = lock()?;
    let mut stored = load(&lock)?;
    stored.add_key(key);
    save(&lock, &stored)?;
    Ok(KeyAdded {
        in_use: stored.account_in_use(),
        unchecked,
    })
}

/// The ids of the models a key can call. OpenAI's list on a key holds no
/// names, no effort levels and nothing to say which are for chat. Its
/// refusal quotes the key, so only the status is told.
pub fn key_model_ids(key: &ApiKey) -> Result<Vec<String>, OpenaiError> {
    let answer = client::fetch_models(&client::agent(), key.secret())?;
    match answer.status {
        200 => {
            let body = serde_json::from_str(&answer.text).unwrap_or_default();
            Ok(read_models(&body).into_iter().map(|m| m.slug).collect())
        }
        401 => Err(fail("key_refused", "OpenAI did not accept this API key")),
        status => Err(fail("api", format!("OpenAI answered HTTP {status}"))),
    }
}

/// Remove the key from this Mac, leaving the sign-in alone. Returns whether
/// there was one.
pub fn remove_key(paths: &Paths) -> Result<bool, OpenaiError> {
    let lock = lock_store(paths)?;
    let mut stored = load(&lock)?;
    let had = stored.remove_key();
    save(&lock, &stored)?;
    Ok(had)
}

/// Make `account` the one Codex sessions run on.
pub fn choose_account(paths: &Paths, account: Account) -> Result<(), OpenaiError> {
    let lock = lock_store(paths)?;
    let mut stored = load(&lock)?;
    stored.choose(account)?;
    save(&lock, &stored)
}

/// What Codex sessions run on.
pub enum InUse {
    Plan,
    Key(ApiKey),
}

/// What Codex sessions run on now, read from the store alone: no network,
/// and nothing is renewed. `None` when the chosen account cannot be used.
pub fn in_use(paths: &Paths) -> Result<Option<InUse>, OpenaiError> {
    let lock = lock_store(paths)?;
    let stored = load(&lock)?;
    Ok(match stored.account_in_use() {
        Some(Account::Plan) => Some(InUse::Plan),
        Some(Account::Key) => stored.api_key.map(InUse::Key),
        None => None,
    })
}

/// What a Codex process is started with.
pub enum AccountCredential {
    /// The plan's tokens, renewed first when they were spent or nearly so.
    Plan(Box<Credential>),
    /// The key, which has no expiry and is never renewed.
    Key(ApiKey),
}

/// The credential of the account in use. An account that cannot be used is
/// an error that says why, whatever the other one holds.
pub fn account_credential(paths: &Paths) -> Result<AccountCredential, OpenaiError> {
    let lock = lock_store(paths)?;
    account_credential_locked(&lock, &client::agent())
}

fn account_credential_locked(
    lock: &StoreLock,
    poster: &dyn TokenPoster,
) -> Result<AccountCredential, OpenaiError> {
    let stored = load(lock)?;
    match (stored.choice, stored.api_key) {
        (Choice::Plan, _) => {
            fresh_credential_locked(lock, poster).map(|c| AccountCredential::Plan(Box::new(c)))
        }
        (Choice::Key, Some(key)) => Ok(AccountCredential::Key(key)),
        (Choice::Key, None) | (Choice::Unmade, _) => {
            Err(fail("signed_out", "no account is chosen for Codex"))
        }
    }
}

#[cfg(test)]
mod tests {
    use std::os::unix::fs::PermissionsExt;
    use std::path::{Path, PathBuf};

    use tugopenai_core::PLAN_SCOPE;

    use super::*;
    use crate::client::TokenAnswer;
    use crate::now;
    use crate::store::{credential_path, lock_at};

    const KEY: &str = "sk-test-0123456789-wxyz";

    /// OpenAI, answering every check the same way.
    struct Answers(Result<u16, OpenaiError>);

    impl KeyChecker for Answers {
        fn models_status(&self, _key: &ApiKey) -> Result<u16, OpenaiError> {
            self.0.clone()
        }
    }

    /// A token endpoint that says the refresh token is spent.
    struct Refuses;

    impl TokenPoster for Refuses {
        fn post_token_form(
            &self,
            _form: Vec<(&'static str, String)>,
        ) -> Result<TokenAnswer, OpenaiError> {
            Ok(TokenAnswer::Refused {
                status: 400,
                code: Some("refresh_token_reused".to_string()),
            })
        }
    }

    fn sign_in_granting(scope: &str, saved_at: i64) -> Credential {
        serde_json::from_value(serde_json::json!({
            "issuer": "https://auth.openai.com",
            "subject": "user-1",
            "email": null,
            "client_id": "client-1",
            "host_id": "urn:uuid:00000000-0000-4000-8000-000000000000",
            "id_token": "id-1",
            "access_token": "access-1",
            "refresh_token": "refresh-1",
            "token_type": "Bearer",
            "expires_in": 3600,
            "scopes": ["openid", scope],
            "saved_at": saved_at,
            "earliest_refresh_at": null,
        }))
        .unwrap()
    }

    fn with_plan() -> Stored {
        Stored {
            credential: Some(sign_in_granting(PLAN_SCOPE, now())),
            ..Stored::default()
        }
    }

    fn key() -> ApiKey {
        ApiKey::parse(KEY).ok().unwrap()
    }

    fn file_in(dir: &Path) -> (Paths, PathBuf) {
        let paths = Paths::under(dir);
        let file = credential_path(&paths).unwrap();
        (paths, file)
    }

    fn add(
        dir: &Path,
        pasted: &str,
        answer: Result<u16, OpenaiError>,
    ) -> Result<KeyAdded, OpenaiError> {
        let (paths, file) = file_in(dir);
        add_key_with(pasted, &Answers(answer), || lock_at(&paths, file))
    }

    fn read(dir: &Path) -> Stored {
        let (paths, file) = file_in(dir);
        load(&lock_at(&paths, file).unwrap()).unwrap()
    }

    fn write(dir: &Path, stored: &Stored) {
        let (paths, file) = file_in(dir);
        save(&lock_at(&paths, file).unwrap(), stored).unwrap();
    }

    #[test]
    fn a_key_added_beside_a_plan_changes_nothing() {
        let mut stored = with_plan();
        stored.add_key(key());
        assert!(stored.api_key.is_some());
        assert_eq!(stored.account_in_use(), Some(Account::Plan));
    }

    #[test]
    fn a_key_chosen_beside_a_plan_stands_until_the_plan_is_chosen_or_signed_in_again() {
        let mut stored = with_plan();
        stored.add_key(key());
        stored.choose(Account::Key).unwrap();
        assert_eq!(stored.account_in_use(), Some(Account::Key));
        // Another key in its place is still the key.
        stored.add_key(key());
        assert_eq!(stored.account_in_use(), Some(Account::Key));

        stored.choose(Account::Plan).unwrap();
        assert_eq!(stored.account_in_use(), Some(Account::Plan));

        stored.choose(Account::Key).unwrap();
        stored.signed_in_with_chatgpt();
        assert_eq!(stored.account_in_use(), Some(Account::Plan));
    }

    #[test]
    fn a_key_added_with_no_usable_plan_is_chosen() {
        let mut signed_out = Stored::default();
        signed_out.add_key(key());
        assert_eq!(signed_out.account_in_use(), Some(Account::Key));

        let mut identity_only = Stored {
            credential: Some(sign_in_granting("email", now())),
            ..Stored::default()
        };
        identity_only.add_key(key());
        assert_eq!(identity_only.account_in_use(), Some(Account::Key));
    }

    #[test]
    fn a_plan_that_ends_leaves_nothing_in_use_though_a_key_is_stored() {
        let mut stored = with_plan();
        stored.add_key(key());
        stored.credential = None;
        assert_eq!(stored.account_in_use(), None);
        // The key is there to be chosen.
        stored.choose(Account::Key).unwrap();
        assert_eq!(stored.account_in_use(), Some(Account::Key));
    }

    #[test]
    fn removing_the_key_in_use_leaves_nothing_in_use_though_a_plan_is_signed_in() {
        let mut stored = with_plan();
        stored.add_key(key());
        stored.choose(Account::Key).unwrap();
        assert!(stored.remove_key());
        assert_eq!(stored.account_in_use(), None);
        assert!(stored.credential.is_some());
        stored.choose(Account::Plan).unwrap();
        assert_eq!(stored.account_in_use(), Some(Account::Plan));
    }

    #[test]
    fn removing_a_key_that_is_not_in_use_leaves_the_plan_in_use() {
        let mut stored = with_plan();
        stored.add_key(key());
        assert!(stored.remove_key());
        assert_eq!(stored.account_in_use(), Some(Account::Plan));
        assert!(!stored.remove_key());
    }

    #[test]
    fn a_sign_in_with_no_plan_leaves_the_key_in_use() {
        let mut stored = Stored::default();
        stored.add_key(key());
        stored.credential = Some(sign_in_granting("email", now()));
        stored.signed_in_with_chatgpt();
        assert_eq!(stored.account_in_use(), Some(Account::Key));
    }

    #[test]
    fn an_account_that_is_not_there_cannot_be_chosen() {
        let mut stored = with_plan();
        assert_eq!(stored.choose(Account::Key).unwrap_err().code, "no_key");
        assert_eq!(stored.account_in_use(), Some(Account::Plan));

        let mut keyed = Stored::default();
        keyed.add_key(key());
        assert_eq!(keyed.choose(Account::Plan).unwrap_err().code, "signed_out");
        keyed.credential = Some(sign_in_granting("email", now()));
        assert_eq!(
            keyed.choose(Account::Plan).unwrap_err().code,
            "no_plan_usage"
        );
        assert_eq!(keyed.account_in_use(), Some(Account::Key));
    }

    #[test]
    fn an_accepted_key_is_stored_in_the_private_record_beside_the_sign_in() {
        let dir = tempfile::tempdir().unwrap();
        write(dir.path(), &with_plan());
        let added = add(dir.path(), &format!("  {KEY}\n"), Ok(200)).unwrap();
        assert_eq!(
            added,
            KeyAdded {
                in_use: Some(Account::Plan),
                unchecked: None
            }
        );
        let stored = read(dir.path());
        assert_eq!(stored.api_key.unwrap().secret(), KEY);
        assert_eq!(stored.credential.unwrap().refresh_token, "refresh-1");
        let mode = std::fs::metadata(file_in(dir.path()).1)
            .unwrap()
            .permissions()
            .mode();
        assert_eq!(mode & 0o777, 0o600);
    }

    #[test]
    fn a_refused_key_is_not_stored_and_the_one_before_it_stays() {
        let dir = tempfile::tempdir().unwrap();
        add(dir.path(), KEY, Ok(200)).unwrap();
        let error = add(dir.path(), "sk-another-key-0000", Ok(401)).unwrap_err();
        assert_eq!(error.code, "key_refused");
        assert!(!error.message.contains("sk-"));
        assert_eq!(read(dir.path()).api_key.unwrap().secret(), KEY);
    }

    #[test]
    fn a_key_that_could_not_be_checked_is_stored_and_says_so() {
        for answer in [Ok(403), Ok(500), Err(fail("network", "no route"))] {
            let dir = tempfile::tempdir().unwrap();
            let added = add(dir.path(), KEY, answer).unwrap();
            assert!(added.unchecked.is_some());
            assert_eq!(added.in_use, Some(Account::Key));
            assert!(read(dir.path()).api_key.is_some());
        }
    }

    #[test]
    fn text_that_could_not_be_a_key_is_refused_unasked() {
        for pasted in [
            "",
            "   ",
            "sk-short",
            "sk-0123456789 0123456789",
            "sk-0123456789\u{2026}0123456789",
        ] {
            let error = ApiKey::parse(pasted).err().expect("taken for a key");
            assert_eq!(error.code, "not_a_key");
        }
        assert_eq!(key().last_four(), "wxyz");
    }

    #[test]
    fn an_earlier_record_reads_as_the_plan_with_no_key() {
        let dir = tempfile::tempdir().unwrap();
        let (_, file) = file_in(dir.path());
        let mut record = serde_json::to_value(with_plan()).unwrap();
        let fields = record.as_object_mut().unwrap();
        fields.remove("api_key").unwrap();
        fields.remove("choice").unwrap();
        std::fs::write(&file, serde_json::to_vec(&record).unwrap()).unwrap();
        let stored = read(dir.path());
        assert!(stored.api_key.is_none());
        assert_eq!(stored.account_in_use(), Some(Account::Plan));
    }

    #[test]
    fn a_record_with_a_key_alone_keeps_its_file_until_the_key_goes() {
        let dir = tempfile::tempdir().unwrap();
        add(dir.path(), KEY, Ok(200)).unwrap();
        let (_, file) = file_in(dir.path());
        assert!(file.exists());
        let mut stored = read(dir.path());
        stored.remove_key();
        write(dir.path(), &stored);
        assert!(!file.exists());
    }

    #[test]
    fn the_credential_handed_out_is_the_chosen_accounts() {
        let dir = tempfile::tempdir().unwrap();
        let (paths, file) = file_in(dir.path());
        let handed = || {
            let lock = lock_at(&paths, file.clone()).unwrap();
            account_credential_locked(&lock, &Refuses)
        };
        let mut stored = with_plan();
        stored.add_key(key());
        write(dir.path(), &stored);
        assert!(matches!(handed(), Ok(AccountCredential::Plan(c)) if c.access_token == "access-1"));
        stored.choose(Account::Key).unwrap();
        write(dir.path(), &stored);
        assert!(matches!(handed(), Ok(AccountCredential::Key(k)) if k.secret() == KEY));
        stored.remove_key();
        write(dir.path(), &stored);
        assert_eq!(handed().err().unwrap().code, "signed_out");
    }

    #[test]
    fn a_refused_renewal_ends_the_plan_and_hands_out_no_key() {
        let dir = tempfile::tempdir().unwrap();
        let (paths, file) = file_in(dir.path());
        let mut stored = Stored {
            credential: Some(sign_in_granting(PLAN_SCOPE, now() - 7200)),
            ..Stored::default()
        };
        stored.add_key(key());
        write(dir.path(), &stored);
        // The renewal that is refused, and the spawn after it.
        for _ in 0..2 {
            let lock = lock_at(&paths, file.clone()).unwrap();
            let handed = account_credential_locked(&lock, &Refuses);
            assert_eq!(handed.err().unwrap().code, "signed_out");
        }
        let after = read(dir.path());
        assert!(after.credential.is_none());
        assert!(after.api_key.is_some());
        assert_eq!(after.account_in_use(), None);
    }
}
