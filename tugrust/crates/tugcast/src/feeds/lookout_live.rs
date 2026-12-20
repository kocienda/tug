//! The Lookout card's update modes: what causes a read.
//!
//! The user picks one of three from the card's `⋯` menu, and the choice is
//! kept in tugbank as one value for the card:
//!
//! - **Live.** One `gh event listen --follow` child per open PR. Every event
//!   it prints on stdout causes one read, and so does every line saying the
//!   stream attached, because events lost while it was detached are not
//!   replayed and a read is what covers them. Live listens to at most
//!   [`LIVE_LISTENER_CAP`] PRs, the most recently active; a row past the cap
//!   says so and is read by every read the others cause.
//! - **Every 60 s.** One read a minute while at least one PR is open, and none
//!   otherwise. This is the product's one timer, allowed because the user
//!   chooses it and its row says its interval; it is never a default and never
//!   a fallback.
//! - **Manual.** A read when the card first loads and on Refresh, never
//!   otherwise.
//!
//! Choosing Live asks `gh event subscription list` first, a read-only call an
//! account outside the event preview is refused, and a refusal leaves the mode
//! where it was with GitHub's words on the card. On first use the same check
//! picks the default: Live when it passes, Manual when it does not.
//!
//! **A subscription is shared, so it is deleted only when its PR is done.**
//! `gh event listen` reuses the subscription an earlier listener on the same
//! PR made, so a dev and a release Tug, or a `gh event listen` in a terminal,
//! all listen through one. Ending a listener therefore never deletes it by
//! itself: a mode change, the cap, or a project closing leaves it to lapse
//! after its day. Only a PR that left the search while its repo is still read,
//! which is a PR merged or closed, has its subscription deleted
//! ([`ListenerPlan::retire`]), since nothing more will happen on it.
//!
//! **Beyond the mode, two things cause a read** ([`wake_reads`]): the open
//! projects changing, which changes the repos read, and a session opening a
//! PR with `gh pr create`. In Live and Every 60 s both read, so the card is
//! current from launch without being drawn; in Manual only a change of
//! projects does, and only once the card has read, since that is the card's
//! first load of the new project.
//!
//! A listener that exits is never restarted on a timer: `gh` already retries
//! what can be retried, so an exit is final. A preview refusal or the
//! subscription limit drops the card to Manual with the reason shown; any
//! other exit shows its reason on that PR's row, and Refresh starts it again.
//!
//! What this module holds is the part that can be read without a network:
//! the mode values, the decisions, the reading of a listener's lines and its
//! exit, and the plan of which listeners to start and stop. The processes it
//! runs are the thin rest.

use std::collections::BTreeSet;
use std::path::Path;
use std::process::Stdio;
use std::time::Duration;

use serde::{Deserialize, Serialize};
use serde_json::Value;
use tokio::io::{AsyncBufReadExt, BufReader};
use tracing::{debug, warn};

/// The tugbank domain the card's setting is kept in.
pub const LOOKOUT_DOMAIN: &str = "dev.tugapp.lookout";

/// The key of the update mode in [`LOOKOUT_DOMAIN`].
pub const UPDATE_MODE_KEY: &str = "update_mode";

/// The timer mode's one interval. Sixty reads an hour leave GitHub's 5,000
/// an hour untouched.
pub const TIMER_INTERVAL: Duration = Duration::from_secs(60);

/// The most PRs Live listens to at once. Each is one `gh` process, so the
/// cap bounds what Live costs the machine; the PRs listened to are the most
/// recently active, the order the search returns.
pub const LIVE_LISTENER_CAP: usize = 20;

/// What a row past [`LIVE_LISTENER_CAP`] says in Live.
pub fn over_cap_note() -> String {
    format!(
        "Live listens to the {LIVE_LISTENER_CAP} most recently active pull requests; \
         this one is read when they are"
    )
}

/// How long the eligibility check and a subscription delete may run.
const GH_CALL_TIMEOUT: Duration = Duration::from_secs(15);

/// Every event type a listener asks for: a review, a state change, a new
/// head, a merge conflict, and a check suite completing.
pub const LISTEN_EVENTS: &str = "com.github.pull_request.review.submitted.v1,\
com.github.pull_request.state.changed.v1,\
com.github.pull_request.head.changed.v1,\
com.github.pull_request.merge_conflict.v1,\
com.github.pull_request.check_suite.status.changed.v1";

/// The status line `gh event listen` prints on stderr each time its stream
/// attaches, read from a run on 2026-12-19 against gh 2.105.0. The next line,
/// "Changes made before this point are not reported; read the current state
/// now.", is the same moment and causes no second read.
const ATTACH_LINE: &str = "Listening for events";

/// How the card's reads are caused.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum UpdateMode {
    Live,
    Timer,
    Manual,
}

impl UpdateMode {
    /// The value kept in tugbank, which is also the wire name.
    pub fn as_str(self) -> &'static str {
        match self {
            UpdateMode::Live => "live",
            UpdateMode::Timer => "timer",
            UpdateMode::Manual => "manual",
        }
    }

    /// The mode a kept or asked-for value names, or `None` for any other.
    pub fn parse(value: &str) -> Option<Self> {
        match value {
            "live" => Some(UpdateMode::Live),
            "timer" => Some(UpdateMode::Timer),
            "manual" => Some(UpdateMode::Manual),
            _ => None,
        }
    }
}

/// What asking for `requested` comes to, given the eligibility check's answer
/// when the ask is for Live. Live takes the mode only when the check passed;
/// a refusal is the reason, in its own words, and the mode stays where it
/// was. Every other mode is taken as asked.
pub fn choose_mode(
    requested: UpdateMode,
    eligibility: Option<Result<(), String>>,
) -> Result<UpdateMode, String> {
    match requested {
        UpdateMode::Live => match eligibility {
            Some(Ok(())) => Ok(UpdateMode::Live),
            Some(Err(reason)) => Err(reason),
            None => Err("Live needs gh signed in".to_string()),
        },
        other => Ok(other),
    }
}

/// The mode the card takes on first use, and the reason to show with it: Live
/// when the check passes, Manual with the check's refusal when it does not.
/// The timer is never the default.
pub fn first_use_mode(eligibility: Result<(), String>) -> (UpdateMode, Option<String>) {
    match eligibility {
        Ok(()) => (UpdateMode::Live, None),
        Err(reason) => (UpdateMode::Manual, Some(reason)),
    }
}

/// Whether a line a listener printed on stdout is an event: one JSON object
/// per line, so any object is one. Anything else is not read as an event.
pub fn is_event_line(line: &str) -> bool {
    matches!(
        serde_json::from_str::<Value>(line.trim()),
        Ok(Value::Object(_))
    )
}

/// Whether a line a listener printed on stderr says its stream attached.
pub fn is_attach_line(line: &str) -> bool {
    line.trim().starts_with(ATTACH_LINE)
}

/// Whether a stderr line is one of the listener's own status lines rather
/// than the reason it stopped.
fn is_status_line(line: &str) -> bool {
    let line = line.trim();
    is_attach_line(line)
        || line.starts_with("Changes made before this point")
        || line.starts_with("Subscription expired")
        || line.starts_with("Reconnecting")
}

/// How a listener's exit is answered.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum ListenerExit {
    /// The account or the host cannot listen at all, or the account has no
    /// subscription left: the card drops to Manual with this reason.
    FallToManual(String),
    /// This PR's listener stopped for this reason, shown on its row until
    /// Refresh starts it again.
    Row(String),
}

/// Read a listener's exit from its exit code and the last lines it printed
/// on stderr. The reason is the last line that is not one of its own status
/// lines, in `gh`'s words.
pub fn listener_exit(code: Option<i32>, stderr_tail: &[String]) -> ListenerExit {
    let reason = stderr_tail
        .iter()
        .rev()
        .map(|l| l.trim())
        .find(|l| !l.is_empty() && !is_status_line(l))
        .map(str::to_string)
        .unwrap_or_else(|| match code {
            Some(code) => format!("the listener stopped (exit {code})"),
            None => "the listener stopped".to_string(),
        });
    let lower = reason.to_lowercase();
    let ends_live = lower.contains("not enabled for this account")
        || lower.contains("subscription limit")
        || (lower.contains("github.com") && lower.contains("only"));
    if ends_live {
        ListenerExit::FallToManual(reason)
    } else {
        ListenerExit::Row(reason)
    }
}

/// Which listeners to start and which to end.
#[derive(Debug, Clone, Default, PartialEq, Eq)]
pub struct ListenerPlan {
    pub start: Vec<String>,
    pub stop: Vec<String>,
    /// The stopped listeners whose PR is done, merged or closed: their
    /// subscriptions are deleted. Every other stop leaves its subscription.
    pub retire: Vec<String>,
}

/// The listeners `mode` wants for the `open` PRs, most recently active first,
/// given those `running` and those whose listener stopped and waits on
/// Refresh (`stopped`). In Live, each of the first [`LIVE_LISTENER_CAP`] open
/// PRs with neither is started and every running one outside them is ended;
/// in any other mode every running one is ended. An ended listener's
/// subscription is retired only when its PR left the search while its repo
/// is among `read_repos`, the repos the last read searched.
pub fn plan_listeners(
    mode: Option<UpdateMode>,
    open: &[String],
    running: &BTreeSet<String>,
    stopped: &BTreeSet<String>,
    read_repos: &BTreeSet<String>,
) -> ListenerPlan {
    let mut wanted: Vec<&String> = Vec::new();
    if mode == Some(UpdateMode::Live) {
        for url in open {
            if wanted.len() == LIVE_LISTENER_CAP {
                break;
            }
            if !wanted.contains(&url) {
                wanted.push(url);
            }
        }
    }
    let mut start: Vec<String> = Vec::new();
    for url in &wanted {
        if !running.contains(*url) && !stopped.contains(*url) {
            start.push((*url).clone());
        }
    }
    let stop: Vec<String> = running
        .iter()
        .filter(|url| !wanted.contains(url))
        .cloned()
        .collect();
    let read: BTreeSet<String> = read_repos.iter().map(|r| r.to_lowercase()).collect();
    let retire = stop
        .iter()
        .filter(|url| !open.contains(url))
        .filter(|url| repo_of_pull_url(url).is_some_and(|r| read.contains(&r)))
        .cloned()
        .collect();
    ListenerPlan {
        start,
        stop,
        retire,
    }
}

/// The `owner/repo` of a PR URL, lowercased, or `None` for any other URL.
fn repo_of_pull_url(url: &str) -> Option<String> {
    let rest = url.strip_prefix("https://github.com/")?;
    let mut parts = rest.split('/');
    let owner = parts.next().filter(|s| !s.is_empty())?;
    let repo = parts.next().filter(|s| !s.is_empty())?;
    (parts.next()? == "pull").then(|| format!("{owner}/{repo}").to_lowercase())
}

/// What woke the feed, beyond the mode's own reads.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Wake {
    /// The open projects changed, so the repos read may have.
    ProjectSet,
    /// A session opened a PR with `gh pr create`.
    PrOpened,
}

/// Whether `wake` causes a read in `mode`, given whether any read has run
/// (`read_before`). Live and Every 60 s read on both, so they are current
/// from launch; Manual, and a card that has not chosen yet, read only on a
/// change of projects after a first read, which is that project's first load.
pub fn wake_reads(wake: Wake, mode: Option<UpdateMode>, read_before: bool) -> bool {
    match mode {
        Some(UpdateMode::Live) | Some(UpdateMode::Timer) => true,
        Some(UpdateMode::Manual) | None => wake == Wake::ProjectSet && read_before,
    }
}

/// Whether the timer mode wants its next read armed.
pub fn timer_wanted(mode: Option<UpdateMode>, open_prs: usize) -> bool {
    mode == Some(UpdateMode::Timer) && open_prs > 0
}

/// The ids of the subscriptions on `url` in a `gh event subscription list
/// --json id,resourceUrl` answer.
pub fn subscriptions_for(list: &Value, url: &str) -> Vec<String> {
    list.as_array()
        .map(|subs| {
            subs.iter()
                .filter(|s| s["resourceUrl"].as_str() == Some(url))
                .filter_map(|s| s["id"].as_str().map(str::to_string))
                .collect()
        })
        .unwrap_or_default()
}

/// The last non-empty line of a process's stderr, or `fallback`.
fn last_line(stderr: &[u8], fallback: &str) -> String {
    String::from_utf8_lossy(stderr)
        .lines()
        .map(str::trim)
        .rfind(|l| !l.is_empty())
        .unwrap_or(fallback)
        .to_string()
}

/// Ask whether this account can listen: `gh event subscription list`, which
/// creates nothing. Passes on exit 0; a refusal is `gh`'s last line.
pub async fn check_eligibility(gh: &Path) -> Result<(), String> {
    let mut cmd = tokio::process::Command::from(tugcore::host_tools::gh_command(gh));
    cmd.args(["event", "subscription", "list", "--limit", "1"])
        .kill_on_drop(true);
    match tokio::time::timeout(GH_CALL_TIMEOUT, cmd.output()).await {
        Err(_) => Err(format!(
            "GitHub did not answer within {} s",
            GH_CALL_TIMEOUT.as_secs()
        )),
        Ok(Err(e)) => Err(format!("could not run gh: {e}")),
        Ok(Ok(out)) if out.status.success() => Ok(()),
        Ok(Ok(out)) => Err(last_line(&out.stderr, "gh event subscription list failed")),
    }
}

/// Delete every subscription on `url`, a PR that merged or closed. `gh event
/// listen` does not delete its own when it is ended, so a done PR would
/// otherwise hold one of the account's places for a day. Never called for a
/// PR still open: its subscription may be another listener's too.
pub async fn delete_subscriptions(gh: &Path, url: &str) {
    let mut list = tokio::process::Command::from(tugcore::host_tools::gh_command(gh));
    list.args([
        "event",
        "subscription",
        "list",
        "--limit",
        "100",
        "--json",
        "id,resourceUrl",
    ])
    .kill_on_drop(true);
    let ids = match tokio::time::timeout(GH_CALL_TIMEOUT, list.output()).await {
        Ok(Ok(out)) if out.status.success() => serde_json::from_slice::<Value>(&out.stdout)
            .map(|v| subscriptions_for(&v, url))
            .unwrap_or_default(),
        _ => {
            debug!(%url, "lookout: could not list subscriptions to delete");
            return;
        }
    };
    for id in ids {
        let mut delete = tokio::process::Command::from(tugcore::host_tools::gh_command(gh));
        delete
            .args(["event", "subscription", "delete", &id])
            .kill_on_drop(true);
        match tokio::time::timeout(GH_CALL_TIMEOUT, delete.output()).await {
            Ok(Ok(out)) if out.status.success() => {
                debug!(%url, %id, "lookout: subscription deleted")
            }
            _ => debug!(%url, %id, "lookout: subscription delete failed"),
        }
    }
}

/// The most stderr lines a listener keeps for the reason it stopped.
const STDERR_TAIL: usize = 8;

/// Run one listener on `url` until it exits, calling `on_read` for every
/// event and every attach line. The child is killed when this future is
/// dropped, which is how a listener is ended.
pub async fn run_listener(gh: &Path, url: &str, on_read: impl Fn()) -> ListenerExit {
    let mut cmd = tokio::process::Command::from(tugcore::host_tools::gh_command(gh));
    cmd.args([
        "event",
        "listen",
        "--resource",
        url,
        "--event",
        LISTEN_EVENTS,
        "--follow",
    ])
    .stdout(Stdio::piped())
    .stderr(Stdio::piped())
    .kill_on_drop(true);
    let mut child = match cmd.spawn() {
        Ok(child) => child,
        Err(e) => return ListenerExit::Row(format!("could not run gh: {e}")),
    };
    let (Some(stdout), Some(stderr)) = (child.stdout.take(), child.stderr.take()) else {
        return ListenerExit::Row("could not read gh's output".to_string());
    };
    let mut out_lines = BufReader::new(stdout).lines();
    let mut err_lines = BufReader::new(stderr).lines();
    let mut tail: Vec<String> = Vec::new();
    let (mut out_open, mut err_open) = (true, true);
    while out_open || err_open {
        tokio::select! {
            line = out_lines.next_line(), if out_open => match line {
                Ok(Some(line)) => {
                    if is_event_line(&line) {
                        on_read();
                    }
                }
                _ => out_open = false,
            },
            line = err_lines.next_line(), if err_open => match line {
                Ok(Some(line)) => {
                    if is_attach_line(&line) {
                        on_read();
                    }
                    tail.push(line);
                    if tail.len() > STDERR_TAIL {
                        tail.remove(0);
                    }
                }
                _ => err_open = false,
            },
        }
    }
    let code = match child.wait().await {
        Ok(status) => status.code(),
        Err(e) => {
            warn!(error = %e, %url, "lookout: listener wait failed");
            None
        }
    };
    listener_exit(code, &tail)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn set(urls: &[&str]) -> BTreeSet<String> {
        urls.iter().map(|s| s.to_string()).collect()
    }

    fn list(urls: &[&str]) -> Vec<String> {
        urls.iter().map(|s| s.to_string()).collect()
    }

    #[test]
    fn a_mode_keeps_and_reads_back_as_its_one_word() {
        for mode in [UpdateMode::Live, UpdateMode::Timer, UpdateMode::Manual] {
            assert_eq!(UpdateMode::parse(mode.as_str()), Some(mode));
            assert_eq!(
                serde_json::to_value(mode).unwrap(),
                Value::String(mode.as_str().into())
            );
        }
        assert_eq!(UpdateMode::parse("every60"), None);
    }

    #[test]
    fn live_is_taken_only_when_the_check_passes_and_a_refusal_keeps_its_words() {
        assert_eq!(
            choose_mode(UpdateMode::Live, Some(Ok(()))),
            Ok(UpdateMode::Live)
        );
        let refusal = "HTTP 403: Event subscriptions are not enabled for this account".to_string();
        assert_eq!(
            choose_mode(UpdateMode::Live, Some(Err(refusal.clone()))),
            Err(refusal)
        );
        assert!(choose_mode(UpdateMode::Live, None).is_err());
        assert_eq!(choose_mode(UpdateMode::Timer, None), Ok(UpdateMode::Timer));
        assert_eq!(
            choose_mode(UpdateMode::Manual, Some(Err("x".into()))),
            Ok(UpdateMode::Manual)
        );
    }

    #[test]
    fn first_use_is_live_when_eligible_and_manual_otherwise_never_the_timer() {
        assert_eq!(first_use_mode(Ok(())), (UpdateMode::Live, None));
        assert_eq!(
            first_use_mode(Err("not github.com".into())),
            (UpdateMode::Manual, Some("not github.com".into()))
        );
    }

    #[test]
    fn an_event_is_a_json_object_on_a_line_and_the_attach_line_is_gh_s_status() {
        assert!(is_event_line(
            r#"{"specversion":"1.0","type":"com.github.pull_request.check_suite.status.changed.v1","data":{"api_url":"https://api.github.com/x","conclusion":"failure"}}"#
        ));
        assert!(!is_event_line(""));
        assert!(!is_event_line("Listening for events."));
        assert!(!is_event_line("[1,2]"));
        // The two lines gh 2.105.0 printed on attach; only the first reads.
        assert!(is_attach_line("Listening for events."));
        assert!(!is_attach_line(
            "Changes made before this point are not reported; read the current state now."
        ));
        assert!(!is_attach_line("Timed out waiting for events."));
    }

    #[test]
    fn a_preview_refusal_or_the_limit_falls_to_manual_and_any_other_exit_is_the_row_s() {
        let tail = list(&[
            "Listening for events.",
            "HTTP 403: Event subscriptions are not enabled for this account",
        ]);
        assert_eq!(
            listener_exit(Some(1), &tail),
            ListenerExit::FallToManual(
                "HTTP 403: Event subscriptions are not enabled for this account".into()
            )
        );
        assert!(matches!(
            listener_exit(Some(1), &list(&["HTTP 422: Subscription limit exceeded"])),
            ListenerExit::FallToManual(_)
        ));
        assert_eq!(
            listener_exit(Some(1), &list(&["HTTP 404: Not Found"])),
            ListenerExit::Row("HTTP 404: Not Found".into())
        );
        // Only status lines: the reason is the exit itself.
        assert_eq!(
            listener_exit(
                Some(2),
                &list(&[
                    "Listening for events.",
                    "Changes made before this point are not reported; read the current state now."
                ])
            ),
            ListenerExit::Row("the listener stopped (exit 2)".into())
        );
    }

    #[test]
    fn live_starts_each_open_pr_once_and_ends_what_left_the_search() {
        let plan = plan_listeners(
            Some(UpdateMode::Live),
            &list(&["a", "b", "c", "c"]),
            &set(&["a", "gone"]),
            &set(&["c"]),
            &set(&[]),
        );
        // `a` already runs, `c` waits on Refresh, `gone` merged or closed.
        assert_eq!(plan.start, list(&["b"]));
        assert_eq!(plan.stop, list(&["gone"]));
    }

    #[test]
    fn leaving_live_ends_every_listener_and_starts_none() {
        for mode in [Some(UpdateMode::Timer), Some(UpdateMode::Manual), None] {
            let plan = plan_listeners(
                mode,
                &list(&["a", "b"]),
                &set(&["a", "b"]),
                &set(&[]),
                &set(&[]),
            );
            assert_eq!(plan.start, Vec::<String>::new());
            assert_eq!(plan.stop, list(&["a", "b"]));
        }
    }

    const PR1: &str = "https://github.com/octo/tug/pull/1";
    const PR2: &str = "https://github.com/octo/tug/pull/2";
    const OTHER: &str = "https://github.com/octo/other/pull/3";

    #[test]
    fn a_mode_change_ends_listeners_but_deletes_no_subscription_another_may_share() {
        for mode in [Some(UpdateMode::Timer), Some(UpdateMode::Manual), None] {
            let plan = plan_listeners(
                mode,
                &list(&[PR1, PR2]),
                &set(&[PR1, PR2]),
                &set(&[]),
                &set(&["octo/tug"]),
            );
            assert_eq!(plan.stop, list(&[PR1, PR2]));
            assert!(plan.retire.is_empty(), "both PRs are still open");
        }
    }

    #[test]
    fn only_a_pr_that_left_the_search_of_a_repo_still_read_is_retired() {
        // PR2 merged; OTHER's project closed, so its repo is no longer read
        // and its PR may well be open: its subscription is left.
        let plan = plan_listeners(
            Some(UpdateMode::Live),
            &list(&[PR1]),
            &set(&[PR1, PR2, OTHER]),
            &set(&[]),
            &set(&["Octo/Tug"]),
        );
        assert_eq!(plan.stop, list(&[OTHER, PR2]));
        assert_eq!(plan.retire, list(&[PR2]));
    }

    #[test]
    fn live_listens_to_the_most_recent_up_to_the_cap_and_ends_what_fell_past_it() {
        let open: Vec<String> = (0..LIVE_LISTENER_CAP + 3)
            .map(|n| format!("https://github.com/octo/tug/pull/{n}"))
            .collect();
        let last = open[LIVE_LISTENER_CAP].clone();
        let plan = plan_listeners(
            Some(UpdateMode::Live),
            &open,
            &set(&[last.as_str()]),
            &set(&[]),
            &set(&["octo/tug"]),
        );
        assert_eq!(plan.start, open[..LIVE_LISTENER_CAP].to_vec());
        assert_eq!(plan.stop, vec![last]);
        assert!(plan.retire.is_empty(), "past the cap is still open");
    }

    #[test]
    fn live_and_the_timer_read_on_every_wake_and_manual_only_on_new_projects_after_a_read() {
        for mode in [Some(UpdateMode::Live), Some(UpdateMode::Timer)] {
            for wake in [Wake::ProjectSet, Wake::PrOpened] {
                assert!(wake_reads(wake, mode, false), "{mode:?} {wake:?}");
            }
        }
        for mode in [Some(UpdateMode::Manual), None] {
            assert!(wake_reads(Wake::ProjectSet, mode, true));
            assert!(!wake_reads(Wake::ProjectSet, mode, false));
            assert!(!wake_reads(Wake::PrOpened, mode, true));
        }
    }

    #[test]
    fn the_timer_reads_only_in_its_mode_and_only_while_a_pr_is_open() {
        assert!(timer_wanted(Some(UpdateMode::Timer), 1));
        assert!(!timer_wanted(Some(UpdateMode::Timer), 0));
        assert!(!timer_wanted(Some(UpdateMode::Live), 3));
        assert!(!timer_wanted(Some(UpdateMode::Manual), 3));
        assert!(!timer_wanted(None, 3));
    }

    #[test]
    fn a_pr_s_subscriptions_are_found_by_its_url() {
        let answer = serde_json::json!([
            {"id": "sub_1", "resourceUrl": "https://github.com/o/r/pull/1"},
            {"id": "sub_2", "resourceUrl": "https://github.com/o/r/pull/2"},
            {"id": "sub_3", "resourceUrl": "https://github.com/o/r/pull/1"}
        ]);
        assert_eq!(
            subscriptions_for(&answer, "https://github.com/o/r/pull/1"),
            list(&["sub_1", "sub_3"])
        );
        assert!(subscriptions_for(&Value::Null, "x").is_empty());
    }
}
