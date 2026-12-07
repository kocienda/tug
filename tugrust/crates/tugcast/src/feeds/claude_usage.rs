//! Single-shot subscription-usage fetch via `claude -p "/usage"`.
//!
//! The `/usage` panel (limit gauges + reset times + the "what's contributing"
//! breakdown) is owned by the `claude` CLI: it fetches the account-global
//! windows from `GET /api/oauth/usage` and computes the local-session
//! contribution characteristics itself. Rather than duplicate that (and handle
//! the OAuth token ourselves), we ask `claude` for it — exactly as
//! [`super::claude_auth`] shells out to `claude auth status`. `claude -p
//! "/usage"` runs the command headlessly and prints the whole panel as text,
//! which we forward verbatim for the deck to parse.
//!
//! The Anthropic auth env vars are scrubbed (via
//! [`super::claude_auth::claude_command`]) so the figures reflect the user's
//! subscription — the auth path that actually has usage limits — rather than a
//! stray `ANTHROPIC_API_KEY`.
//!
//! Every fetch asks who is signed in first (`claude auth status`, about a
//! tenth of a second), and a result is reused only for the account it was
//! fetched as. The user switches accounts outside Tug as often as inside it,
//! so nothing but the probe knows the account changed; a result kept by time
//! alone showed the old account's limits after a switch. A signed-out or
//! missing `claude` is answered at once rather than by a `/usage` run that
//! can only fail.

use std::time::{Duration, Instant};

use tokio::sync::Mutex;

use super::claude_auth::{AccountInfo, AuthState, LoginSource, claude_command};

/// Hard ceiling on the `claude -p "/usage"` round-trip. The limit gauges come
/// back in seconds, but the "what's contributing" breakdown walks every local
/// transcript under `~/.claude/projects`, and that cost grows with the store.
/// In October 2026 87 GB of app-test seeds the harness had stranded there
/// (now cleaned up as each run ends, and swept by
/// `tugcore::janitor::sweep_seeded_transcripts`) pushed it to 63s and timed
/// every fetch out; over 2.4 GB of real sessions it takes about 2.5s. The
/// ceiling exists only to bound a pathological hang (an update check, an auth
/// re-prompt) so the sheet surfaces an error rather than spinning forever.
const USAGE_TIMEOUT: Duration = Duration::from_secs(30);

/// How long a finished fetch answers a request that queued behind it, and an
/// explicit Refresh. Any request that arrives while a fetch is running waits
/// for it and takes its result, rather than starting a second transcript scan
/// of its own. A failed fetch is reused for no longer than this, so a retry
/// after an account switch is never answered by the failure before it.
const COALESCE_WINDOW: Duration = Duration::from_secs(5);

/// How long a successful fetch answers a plain re-open of the sheet for the
/// same account, so opening it twice in a row does not re-scan the store.
const FRESH_WINDOW: Duration = Duration::from_secs(30);

type UsageResult = (bool, String, Option<String>);

/// Who a fetch ran as, for deciding whether a kept result answers for the
/// account signed in now. `None` is a login the probe could not read, which
/// no kept result answers for.
#[derive(Debug, Clone, PartialEq, Eq)]
struct AccountKey {
    email: Option<String>,
    org_name: Option<String>,
    auth_method: Option<String>,
    source: LoginSource,
}

impl AccountKey {
    fn of(info: &AccountInfo) -> Self {
        Self {
            email: info.email.clone(),
            org_name: info.org_name.clone(),
            auth_method: info.auth_method.clone(),
            source: info.source,
        }
    }
}

/// One finished fetch: when, as whom, and what it said.
#[derive(Debug, Clone)]
struct Kept {
    at: Instant,
    account: Option<AccountKey>,
    result: UsageResult,
}

/// Whether a kept result answers a request made now, as `account`. Pure, so
/// the rules are tested without a clock or a `claude`.
fn reuse(kept: &Kept, account: Option<&AccountKey>, force: bool, now: Instant) -> bool {
    let Some(account) = account else {
        return false;
    };
    if kept.account.as_ref() != Some(account) {
        return false;
    }
    let ok = kept.result.0;
    let window = if force || !ok {
        COALESCE_WINDOW
    } else {
        FRESH_WINDOW
    };
    now.saturating_duration_since(kept.at) < window
}

/// What a probe that found no usable login answers, without running `/usage`.
fn refusal(auth: &AuthState) -> Option<UsageResult> {
    let reason = match auth {
        AuthState::ClaudeMissing => "Claude Code isn't installed",
        AuthState::LoggedOut => "Not signed in to Claude Code",
        AuthState::LoggedIn(_) | AuthState::Unknown => return None,
    };
    Some((false, String::new(), Some(reason.to_string())))
}

/// The one in-flight fetch's lock, and the result it last produced.
static LAST_FETCH: Mutex<Option<Kept>> = Mutex::const_new(None);

/// Probe the login, then answer with `(ok, stdout_text, error)` and the login
/// it was answered for.
///
/// `ok` is true only on a zero exit; on failure `error` carries the last stderr
/// line (or a not-found / spawn / timeout message) so the deck can surface a
/// reason instead of a blank sheet. A missing `claude` binary resolves to a
/// friendly "Claude Code isn't installed" rather than a raw OS error. The child
/// is `kill_on_drop`, so a timeout reaps it rather than orphaning a process.
///
/// Fetches are serialized and coalesced: a request that queued behind a
/// running fetch takes that fetch's result instead of shelling out again, as
/// long as it was fetched as the same account. `force` is the sheet's Refresh,
/// which only a fetch that just finished answers.
pub async fn fetch_usage(force: bool) -> (UsageResult, AuthState) {
    let auth = super::claude_auth::probe().await;
    if let Some(refused) = refusal(&auth) {
        return (refused, auth);
    }
    let account = match &auth {
        AuthState::LoggedIn(info) => Some(AccountKey::of(info)),
        _ => None,
    };
    let mut last = LAST_FETCH.lock().await;
    if let Some(kept) = last.as_ref()
        && reuse(kept, account.as_ref(), force, Instant::now())
    {
        return (kept.result.clone(), auth);
    }
    let result = run_usage_command().await;
    *last = Some(Kept {
        at: Instant::now(),
        account,
        result: result.clone(),
    });
    (result, auth)
}

async fn run_usage_command() -> UsageResult {
    let mut cmd = claude_command(&["-p", "/usage"]);
    cmd.kill_on_drop(true);
    let result = match tokio::time::timeout(USAGE_TIMEOUT, cmd.output()).await {
        Ok(result) => result,
        Err(_elapsed) => {
            return (
                false,
                String::new(),
                Some("Timed out fetching usage".to_string()),
            );
        }
    };
    match result {
        Ok(out) if out.status.success() => (
            true,
            String::from_utf8_lossy(&out.stdout).into_owned(),
            None,
        ),
        Ok(out) => {
            let stderr = String::from_utf8_lossy(&out.stderr);
            let detail = stderr
                .trim()
                .lines()
                .last()
                .filter(|l| !l.is_empty())
                .unwrap_or("`claude /usage` failed")
                .to_string();
            (
                false,
                String::from_utf8_lossy(&out.stdout).into_owned(),
                Some(detail),
            )
        }
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => (
            false,
            String::new(),
            Some("Claude Code isn't installed".to_string()),
        ),
        Err(e) => (false, String::new(), Some(e.to_string())),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn key(email: &str) -> AccountKey {
        AccountKey {
            email: Some(email.to_string()),
            org_name: Some(format!("{email}'s Organization")),
            auth_method: Some("claude.ai".to_string()),
            source: LoginSource::Subscription,
        }
    }

    fn kept(account: Option<AccountKey>, ok: bool, at: Instant) -> Kept {
        Kept {
            at,
            account,
            result: (ok, "panel".to_string(), None),
        }
    }

    #[test]
    fn a_result_never_answers_for_another_account() {
        let t0 = Instant::now();
        let k = kept(Some(key("a@example.com")), true, t0);
        assert!(reuse(&k, Some(&key("a@example.com")), false, t0));
        assert!(!reuse(&k, Some(&key("b@example.com")), false, t0));
    }

    #[test]
    fn an_unreadable_login_is_never_answered_from_the_cache() {
        let t0 = Instant::now();
        assert!(!reuse(
            &kept(Some(key("a@example.com")), true, t0),
            None,
            false,
            t0
        ));
        assert!(!reuse(&kept(None, true, t0), None, false, t0));
    }

    #[test]
    fn a_reopen_reuses_a_success_for_the_fresh_window_and_refresh_only_the_coalesce_window() {
        let t0 = Instant::now();
        let a = key("a@example.com");
        let k = kept(Some(a.clone()), true, t0);
        let mid = t0 + Duration::from_secs(10);
        assert!(reuse(&k, Some(&a), false, mid));
        assert!(!reuse(&k, Some(&a), true, mid));
        assert!(!reuse(&k, Some(&a), false, t0 + FRESH_WINDOW));
    }

    #[test]
    fn a_failure_is_reused_only_by_a_request_queued_behind_it() {
        let t0 = Instant::now();
        let a = key("a@example.com");
        let k = kept(Some(a.clone()), false, t0);
        assert!(reuse(&k, Some(&a), false, t0 + Duration::from_secs(1)));
        assert!(!reuse(&k, Some(&a), false, t0 + COALESCE_WINDOW));
    }

    #[test]
    fn no_login_is_answered_without_running_usage() {
        assert_eq!(
            refusal(&AuthState::LoggedOut).and_then(|r| r.2).as_deref(),
            Some("Not signed in to Claude Code")
        );
        assert!(refusal(&AuthState::ClaudeMissing).is_some());
        assert!(refusal(&AuthState::Unknown).is_none());
        assert!(refusal(&AuthState::LoggedIn(AccountInfo::default())).is_none());
    }
}
