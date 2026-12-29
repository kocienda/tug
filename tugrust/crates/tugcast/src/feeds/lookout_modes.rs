//! The Lookout card's update modes: what causes a read.
//!
//! The event stream is GitHub's alone. GitLab merge requests
//! ([`super::lookout_gitlab`]) have no listeners and are read by the timer,
//! Refresh and the wakes ([D243]).
//!
//! The user picks one of two from the card's `⋯` menu, and the choice is kept
//! in tugbank as one value for the card:
//!
//! - **Automatic** (the default) watches two ways at once, because each sees
//!   what the other cannot:
//!   - **GitHub's event stream.** One `gh event listen --follow` child per
//!     open PR, up to [`LISTENER_CAP`] of them, the most recently active.
//!     Every event it prints causes one read, and so does every line saying
//!     its stream attached, since events lost while it was detached are not
//!     replayed. This is what makes a merge, a close, a push, a review or a
//!     check suite finishing show at once.
//!   - **The checks timer.** The stream says when a check suite finishes and
//!     never when one starts, so a read every [`TIMER_INTERVAL`] runs while
//!     there is something only a timer can see ([`watching`]): a check queued
//!     or running, or a PR that opened or moved its head within
//!     [`CHECKS_START_WINDOW_MS`] and shows no checks yet. With nothing to
//!     watch the timer is idle and reads nothing. A timer that has run for
//!     [`WATCH_HORIZON_MS`] without going idle stops and says so, and Refresh
//!     starts it again, so no watch is without a horizon ([L33]).
//!   - **The card on screen.** GitHub's stream follows only PRs already
//!     known and says nothing when one opens, so a PR opened from github.com,
//!     a terminal or another Tug can only be found by asking. While the
//!     Lookout card is on screen the timer stays armed, and each tick reads
//!     when the user has touched the keyboard or trackpad within
//!     [`PRESENT_WITHIN`] ([`tick_reads`]); a tick while they are away reads
//!     nothing. Showing the card reads at once. This is the exception the
//!     user set: a timer only while the card is shown and they are active.
//! - **Manual.** A read when the card first loads and on Refresh, never
//!   otherwise.
//!
//! **An account that cannot listen still gets the timer.** The event stream
//! is a GitHub preview; when a listener exits because the account is not in
//! it, is not on github.com, or has no subscription left ([`ListenerExit::Off`]),
//! Automatic carries on with the timer alone, and the mode line says the
//! events are off, with GitHub's words. Any other exit leaves that one PR to
//! the timer and the other PRs' reads. Neither is restarted on a timer, since
//! `gh` already retries what can be retried; Refresh starts both again.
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
//! **Beyond the mode, three wakes cause a read** ([`wake_reads`]): the user
//! taking up a code host or stopping one, which reads in both modes; the open
//! projects changing, which changes the repos read; and a session opening a
//! PR with `gh pr create` or pushing with `git push`, from Claude's Bash or
//! the card's own shell; the event stream listens only to a PR already known,
//! so this is how a new one is seen. In Automatic all three read, so the card
//! is current from launch; in Manual, of the last two, only a change of
//! projects does, and only once the card has read, since that is the card's
//! first load of the new project.
//!
//! The timer is the product's one timer, a recorded exception to the rule
//! that the product does not poll ([D240]).
//!
//! What this module holds is the part that can be read without a network:
//! the mode values, the decisions, the reading of a listener's lines and its
//! exit, and the plan of which listeners to start and stop. The processes it
//! runs are the thin rest.

use std::collections::{BTreeSet, HashMap};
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

/// The timer's one interval. Even run all day, 120 reads an hour leave
/// GitHub's 5,000 an hour untouched.
pub const TIMER_INTERVAL: Duration = Duration::from_secs(30);

/// How long a PR that opened or moved its head counts as watched while it
/// shows no checks: GitHub queues checks seconds after a push, rarely
/// minutes, and a repo that runs none stops being watched after this.
pub const CHECKS_START_WINDOW_MS: i64 = 5 * 60 * 1000;

/// How long the timer runs without going idle before it stops and waits on
/// Refresh: a check stuck queued for a day is not worth a read every 30 s.
pub const WATCH_HORIZON_MS: i64 = 6 * 60 * 60 * 1000;

/// How recently the user must have touched the keyboard or trackpad for a
/// tick of the timer to read while the card is on screen and no check runs.
/// Past this the user is away, and a PR opened meanwhile waits for them.
pub const PRESENT_WITHIN: Duration = Duration::from_secs(5 * 60);

/// Whether a tick of the timer reads GitHub: always while checks run
/// (`checks_running`), and otherwise only while the user is at the machine,
/// read from the input idle clock (`idle`; `None` where it cannot be read,
/// which counts as present, since the card is on screen). A tick that does
/// not read costs one look at that clock and nothing on the network.
pub fn tick_reads(checks_running: bool, idle: Option<Duration>) -> bool {
    checks_running || idle.is_none_or(|idle| idle < PRESENT_WITHIN)
}

/// The most PRs listened to at once. Each is one `gh` process, so the cap
/// bounds what the stream costs the machine; the PRs listened to are the most
/// recently active, the order the search returns, and the rest are read by
/// every read the others and the timer cause.
pub const LISTENER_CAP: usize = 20;

/// How long a subscription list or delete may run.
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
    Automatic,
    Manual,
}

impl UpdateMode {
    /// The mode a card that has never been set reads in.
    pub const DEFAULT: UpdateMode = UpdateMode::Automatic;

    /// The value kept in tugbank, which is also the wire name.
    pub fn as_str(self) -> &'static str {
        match self {
            UpdateMode::Automatic => "automatic",
            UpdateMode::Manual => "manual",
        }
    }

    /// The mode a kept or asked-for value names, or `None` for any other.
    pub fn parse(value: &str) -> Option<Self> {
        match value {
            "automatic" => Some(UpdateMode::Automatic),
            "manual" => Some(UpdateMode::Manual),
            _ => None,
        }
    }
}

// ── The checks timer ───────────────────────────────────────────────────────

/// What the timer reads from one open PR.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct PrPulse {
    pub url: String,
    pub head: String,
    /// How many checks a read found on its head commit.
    pub checks: usize,
    /// A check on its head is queued or running.
    pub pending: bool,
}

/// When each open PR's head was first seen, by its URL: the head, and the
/// time in ms since the epoch.
pub type HeadsSeen = HashMap<String, (String, i64)>;

/// Bring `seen` up to a read of `prs` at `now`: a PR new to it, or with a
/// head unlike the one it holds, is seen now; a PR no longer open is
/// forgotten.
pub fn note_heads(seen: &mut HeadsSeen, prs: &[PrPulse], now: i64) {
    seen.retain(|url, _| prs.iter().any(|p| &p.url == url));
    for pr in prs {
        let fresh = seen.get(&pr.url).is_none_or(|(head, _)| *head != pr.head);
        if fresh {
            seen.insert(pr.url.clone(), (pr.head.clone(), now));
        }
    }
}

/// Whether the timer has something to watch: a check queued or running, or
/// a PR whose head was first seen within [`CHECKS_START_WINDOW_MS`] of `now`
/// that shows no checks yet.
pub fn watching(prs: &[PrPulse], seen: &HeadsSeen, now: i64) -> bool {
    prs.iter().any(|pr| {
        pr.pending
            || (pr.checks == 0
                && seen
                    .get(&pr.url)
                    .is_some_and(|(_, at)| now - at < CHECKS_START_WINDOW_MS))
    })
}

/// How the timer stands, as the card shows it.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub enum TimerState {
    /// Reading every [`TIMER_INTERVAL`].
    Running,
    /// Nothing to watch, so nothing is read.
    Idle,
    /// Ran for [`WATCH_HORIZON_MS`] without going idle; Refresh starts it.
    Stopped,
}

/// How the timer stands in `mode`, given whether there is something to watch
/// and when it last started running (`running_since`), and what
/// `running_since` becomes. In Manual there is no timer.
pub fn timer_state(
    mode: UpdateMode,
    watching: bool,
    running_since: Option<i64>,
    now: i64,
) -> (Option<TimerState>, Option<i64>) {
    if mode != UpdateMode::Automatic {
        return (None, None);
    }
    if !watching {
        return (Some(TimerState::Idle), None);
    }
    let since = running_since.unwrap_or(now);
    if now - since >= WATCH_HORIZON_MS {
        (Some(TimerState::Stopped), Some(since))
    } else {
        (Some(TimerState::Running), Some(since))
    }
}

// ── The event stream ───────────────────────────────────────────────────────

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
    /// subscription left: the events are off, for this reason, until Refresh
    /// or a mode pick, and Automatic runs on the timer alone.
    Off(String),
    /// This PR's listener stopped for this reason; the PR is left to the
    /// timer and the other PRs' reads until Refresh starts it again.
    Stopped(String),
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
    let account_wide = lower.contains("not enabled for this account")
        || lower.contains("subscription limit")
        || (lower.contains("github.com") && lower.contains("only"));
    if account_wide {
        ListenerExit::Off(reason)
    } else {
        ListenerExit::Stopped(reason)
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

/// The listeners wanted for the `open` PRs, most recently active first, when
/// `listen` says the mode and the account allow listening, given those
/// `running` and those whose listener stopped and waits on Refresh
/// (`stopped`). Listening, each of the first [`LISTENER_CAP`] open PRs with
/// neither is started and every running one outside them is ended; otherwise
/// every running one is ended. An ended listener's subscription is retired
/// only when its PR left the search while its repo is among `read_repos`,
/// the repos the last read searched.
pub fn plan_listeners(
    listen: bool,
    open: &[String],
    running: &BTreeSet<String>,
    stopped: &BTreeSet<String>,
    read_repos: &BTreeSet<String>,
) -> ListenerPlan {
    let mut wanted: Vec<&String> = Vec::new();
    if listen {
        for url in open {
            if wanted.len() == LISTENER_CAP {
                break;
            }
            if !wanted.contains(&url) {
                wanted.push(url);
            }
        }
    }
    let start: Vec<String> = wanted
        .iter()
        .filter(|url| !running.contains(**url) && !stopped.contains(**url))
        .map(|url| (*url).clone())
        .collect();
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
        Err(e) => return ListenerExit::Stopped(format!("could not run gh: {e}")),
    };
    let (Some(stdout), Some(stderr)) = (child.stdout.take(), child.stderr.take()) else {
        return ListenerExit::Stopped("could not read gh's output".to_string());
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

// ── Wakes ──────────────────────────────────────────────────────────────────

/// What woke the feed, beyond the mode's own reads.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Wake {
    /// The open projects changed, so the repos read may have.
    ProjectSet,
    /// A session opened a PR with `gh pr create` or pushed with `git push`.
    SessionActivity,
    /// The user took up a code host or stopped using one.
    HostsInUse,
}

/// Whether `wake` causes a read in `mode`, given whether any read has run
/// (`read_before`). Automatic reads on every one; Manual reads on a change of
/// projects after a first read, which is that project's first load, and on a
/// change of the hosts in use, since the user has just asked for it.
pub fn wake_reads(wake: Wake, mode: UpdateMode, read_before: bool) -> bool {
    match mode {
        UpdateMode::Automatic => true,
        UpdateMode::Manual => match wake {
            Wake::ProjectSet => read_before,
            Wake::SessionActivity => false,
            Wake::HostsInUse => true,
        },
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn pulse(url: &str, head: &str, checks: usize, pending: bool) -> PrPulse {
        PrPulse {
            url: url.into(),
            head: head.into(),
            checks,
            pending,
        }
    }

    fn set(urls: &[&str]) -> BTreeSet<String> {
        urls.iter().map(|s| s.to_string()).collect()
    }

    fn list(urls: &[&str]) -> Vec<String> {
        urls.iter().map(|s| s.to_string()).collect()
    }

    #[test]
    fn a_mode_keeps_and_reads_back_as_its_one_word() {
        for mode in [UpdateMode::Automatic, UpdateMode::Manual] {
            assert_eq!(UpdateMode::parse(mode.as_str()), Some(mode));
            assert_eq!(
                serde_json::to_value(mode).unwrap(),
                Value::String(mode.as_str().into())
            );
        }
        // An earlier mode's word reads as nothing kept, so the card takes
        // the default.
        assert_eq!(UpdateMode::parse("live"), None);
        assert_eq!(UpdateMode::parse("timer"), None);
        assert_eq!(UpdateMode::DEFAULT, UpdateMode::Automatic);
    }

    #[test]
    fn a_head_is_seen_when_its_pr_opens_or_moves_and_forgotten_when_it_closes() {
        let mut seen = HeadsSeen::new();
        note_heads(&mut seen, &[pulse("a", "h1", 0, false)], 100);
        assert_eq!(seen["a"], ("h1".into(), 100));
        note_heads(&mut seen, &[pulse("a", "h1", 3, false)], 200);
        assert_eq!(seen["a"].1, 100, "the same head keeps when it was seen");
        note_heads(
            &mut seen,
            &[pulse("a", "h2", 0, false), pulse("b", "x", 0, false)],
            300,
        );
        assert_eq!(seen["a"], ("h2".into(), 300), "a push is seen anew");
        note_heads(&mut seen, &[pulse("b", "x", 0, false)], 400);
        assert!(!seen.contains_key("a"), "a closed PR is forgotten");
    }

    #[test]
    fn checks_running_or_a_fresh_head_with_no_checks_yet_are_watched() {
        let mut seen = HeadsSeen::new();
        let now = 10 * CHECKS_START_WINDOW_MS;
        let fresh = [pulse("a", "h", 0, false)];
        note_heads(&mut seen, &fresh, now);
        assert!(watching(&fresh, &seen, now), "checks have not started yet");
        assert!(
            !watching(&fresh, &seen, now + CHECKS_START_WINDOW_MS),
            "a repo that runs no checks stops being watched"
        );
        let running = [pulse("a", "h", 2, true)];
        assert!(watching(&running, &seen, now + 2 * CHECKS_START_WINDOW_MS));
        let done = [pulse("a", "h", 2, false)];
        assert!(
            !watching(&done, &seen, now),
            "finished checks are not watched"
        );
    }

    #[test]
    fn the_timer_runs_while_watching_goes_idle_without_and_stops_at_its_horizon() {
        assert_eq!(
            timer_state(UpdateMode::Manual, true, Some(1), 2),
            (None, None)
        );
        assert_eq!(
            timer_state(UpdateMode::Automatic, false, Some(1), 2),
            (Some(TimerState::Idle), None)
        );
        assert_eq!(
            timer_state(UpdateMode::Automatic, true, None, 50),
            (Some(TimerState::Running), Some(50))
        );
        assert_eq!(
            timer_state(
                UpdateMode::Automatic,
                true,
                Some(50),
                50 + WATCH_HORIZON_MS - 1
            ),
            (Some(TimerState::Running), Some(50))
        );
        assert_eq!(
            timer_state(UpdateMode::Automatic, true, Some(50), 50 + WATCH_HORIZON_MS),
            (Some(TimerState::Stopped), Some(50))
        );
    }

    #[test]
    fn a_tick_reads_while_checks_run_or_the_user_is_at_the_machine() {
        let secs = Duration::from_secs;
        assert!(tick_reads(true, Some(secs(3600))), "checks run: always");
        assert!(tick_reads(false, Some(secs(10))), "present");
        assert!(!tick_reads(false, Some(PRESENT_WITHIN)), "away");
        assert!(tick_reads(false, None), "no reading counts as present");
    }

    #[test]
    fn automatic_reads_on_every_wake_and_manual_on_new_projects_after_a_read_and_new_hosts() {
        for wake in [Wake::ProjectSet, Wake::SessionActivity, Wake::HostsInUse] {
            assert!(wake_reads(wake, UpdateMode::Automatic, false), "{wake:?}");
        }
        assert!(wake_reads(Wake::ProjectSet, UpdateMode::Manual, true));
        assert!(!wake_reads(Wake::ProjectSet, UpdateMode::Manual, false));
        assert!(!wake_reads(Wake::SessionActivity, UpdateMode::Manual, true));
        assert!(wake_reads(Wake::HostsInUse, UpdateMode::Manual, false));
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
    fn an_account_wide_refusal_turns_the_events_off_and_any_other_exit_is_the_pr_s() {
        let tail = list(&[
            "Listening for events.",
            "HTTP 403: Event subscriptions are not enabled for this account",
        ]);
        assert_eq!(
            listener_exit(Some(1), &tail),
            ListenerExit::Off(
                "HTTP 403: Event subscriptions are not enabled for this account".into()
            )
        );
        assert!(matches!(
            listener_exit(Some(1), &list(&["HTTP 422: Subscription limit exceeded"])),
            ListenerExit::Off(_)
        ));
        assert_eq!(
            listener_exit(Some(1), &list(&["HTTP 404: Not Found"])),
            ListenerExit::Stopped("HTTP 404: Not Found".into())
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
            ListenerExit::Stopped("the listener stopped (exit 2)".into())
        );
    }

    #[test]
    fn listening_starts_each_open_pr_once_and_ends_what_left_the_search() {
        let plan = plan_listeners(
            true,
            &list(&["a", "b", "c", "c"]),
            &set(&["a", "gone"]),
            &set(&["c"]),
            &set(&[]),
        );
        // `a` already runs, `c` waits on Refresh, `gone` merged or closed.
        assert_eq!(plan.start, list(&["b"]));
        assert_eq!(plan.stop, list(&["gone"]));
    }

    const PR1: &str = "https://github.com/octo/tug/pull/1";
    const PR2: &str = "https://github.com/octo/tug/pull/2";
    const OTHER: &str = "https://github.com/octo/other/pull/3";

    #[test]
    fn not_listening_ends_every_listener_and_deletes_no_subscription_another_may_share() {
        let plan = plan_listeners(
            false,
            &list(&[PR1, PR2]),
            &set(&[PR1, PR2]),
            &set(&[]),
            &set(&["octo/tug"]),
        );
        assert!(plan.start.is_empty());
        assert_eq!(plan.stop, list(&[PR1, PR2]));
        assert!(plan.retire.is_empty(), "both PRs are still open");
    }

    #[test]
    fn only_a_pr_that_left_the_search_of_a_repo_still_read_is_retired() {
        // PR2 merged; OTHER's project closed, so its repo is no longer read
        // and its PR may well be open: its subscription is left.
        let plan = plan_listeners(
            true,
            &list(&[PR1]),
            &set(&[PR1, PR2, OTHER]),
            &set(&[]),
            &set(&["Octo/Tug"]),
        );
        assert_eq!(plan.stop, list(&[OTHER, PR2]));
        assert_eq!(plan.retire, list(&[PR2]));
    }

    #[test]
    fn listening_takes_the_most_recent_up_to_the_cap_and_ends_what_fell_past_it() {
        let open: Vec<String> = (0..LISTENER_CAP + 3)
            .map(|n| format!("https://github.com/octo/tug/pull/{n}"))
            .collect();
        let last = open[LISTENER_CAP].clone();
        let plan = plan_listeners(
            true,
            &open,
            &set(&[last.as_str()]),
            &set(&[]),
            &set(&["octo/tug"]),
        );
        assert_eq!(plan.start, open[..LISTENER_CAP].to_vec());
        assert_eq!(plan.stop, vec![last]);
        assert!(plan.retire.is_empty(), "past the cap is still open");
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
