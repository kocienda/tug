//! The Lookout card's update modes: what causes a read.
//!
//! The user picks one of two from the card's `⋯` menu, and the choice is kept
//! in tugbank as one value for the card:
//!
//! - **Every 30 s while checks run** (`timer`, the default). One read every
//!   [`TIMER_INTERVAL`], but only while there is something to watch
//!   ([`watching`]): a check on an open PR queued or running, or a PR that
//!   opened or moved its head within [`CHECKS_START_WINDOW_MS`] and shows no
//!   checks yet, because GitHub queues a PR's checks some seconds after the
//!   push that causes them. With nothing to watch the timer is idle and reads
//!   nothing. A timer that has run for [`WATCH_HORIZON_MS`] without going idle
//!   stops and says so, and Refresh starts it again, so no watch is without a
//!   horizon ([L33]).
//! - **Manual.** A read when the card first loads and on Refresh, never
//!   otherwise.
//!
//! **Beyond the mode, two wakes cause a read** ([`wake_reads`]): the open
//! projects changing, which changes the repos read, and a session opening a
//! PR with `gh pr create` or pushing with `git push`, which is when checks
//! start. Under the timer both read, so the card is current from launch and
//! a push arms the timer at once; in Manual only a change of projects does,
//! and only once the card has read, since that is the card's first load of
//! the new project.
//!
//! The timer is the product's one timer, a recorded exception to the rule
//! that the product does not poll ([D240]). GitHub's event stream
//! (`gh event listen`) was tried first and removed: it says when a check
//! suite finishes and never when one starts, so a card driven by it could
//! not show checks running.
//!
//! What this module holds is the part that can be read without a network:
//! the mode values and the decisions. The feed runs them.

use std::collections::HashMap;
use std::time::Duration;

use serde::{Deserialize, Serialize};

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

/// How the card's reads are caused.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum UpdateMode {
    Timer,
    Manual,
}

impl UpdateMode {
    /// The mode a card that has never been set reads in.
    pub const DEFAULT: UpdateMode = UpdateMode::Timer;

    /// The value kept in tugbank, which is also the wire name.
    pub fn as_str(self) -> &'static str {
        match self {
            UpdateMode::Timer => "timer",
            UpdateMode::Manual => "manual",
        }
    }

    /// The mode a kept or asked-for value names, or `None` for any other.
    pub fn parse(value: &str) -> Option<Self> {
        match value {
            "timer" => Some(UpdateMode::Timer),
            "manual" => Some(UpdateMode::Manual),
            _ => None,
        }
    }
}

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
/// `running_since` becomes. Outside the timer mode there is no timer.
pub fn timer_state(
    mode: UpdateMode,
    watching: bool,
    running_since: Option<i64>,
    now: i64,
) -> (Option<TimerState>, Option<i64>) {
    if mode != UpdateMode::Timer {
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

/// What woke the feed, beyond the mode's own reads.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Wake {
    /// The open projects changed, so the repos read may have.
    ProjectSet,
    /// A session opened a PR with `gh pr create` or pushed with `git push`.
    SessionActivity,
}

/// Whether `wake` causes a read in `mode`, given whether any read has run
/// (`read_before`). The timer mode reads on both; Manual reads only on a
/// change of projects after a first read, which is that project's first load.
pub fn wake_reads(wake: Wake, mode: UpdateMode, read_before: bool) -> bool {
    match mode {
        UpdateMode::Timer => true,
        UpdateMode::Manual => wake == Wake::ProjectSet && read_before,
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::Value;

    fn pulse(url: &str, head: &str, checks: usize, pending: bool) -> PrPulse {
        PrPulse {
            url: url.into(),
            head: head.into(),
            checks,
            pending,
        }
    }

    #[test]
    fn a_mode_keeps_and_reads_back_as_its_one_word() {
        for mode in [UpdateMode::Timer, UpdateMode::Manual] {
            assert_eq!(UpdateMode::parse(mode.as_str()), Some(mode));
            assert_eq!(
                serde_json::to_value(mode).unwrap(),
                Value::String(mode.as_str().into())
            );
        }
        // The removed mode reads as nothing kept, so the card takes the default.
        assert_eq!(UpdateMode::parse("live"), None);
        assert_eq!(UpdateMode::DEFAULT, UpdateMode::Timer);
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
            timer_state(UpdateMode::Timer, false, Some(1), 2),
            (Some(TimerState::Idle), None)
        );
        assert_eq!(
            timer_state(UpdateMode::Timer, true, None, 50),
            (Some(TimerState::Running), Some(50))
        );
        assert_eq!(
            timer_state(UpdateMode::Timer, true, Some(50), 50 + WATCH_HORIZON_MS - 1),
            (Some(TimerState::Running), Some(50))
        );
        assert_eq!(
            timer_state(UpdateMode::Timer, true, Some(50), 50 + WATCH_HORIZON_MS),
            (Some(TimerState::Stopped), Some(50))
        );
    }

    #[test]
    fn the_timer_reads_on_every_wake_and_manual_only_on_new_projects_after_a_read() {
        for wake in [Wake::ProjectSet, Wake::SessionActivity] {
            assert!(wake_reads(wake, UpdateMode::Timer, false), "{wake:?}");
        }
        assert!(wake_reads(Wake::ProjectSet, UpdateMode::Manual, true));
        assert!(!wake_reads(Wake::ProjectSet, UpdateMode::Manual, false));
        assert!(!wake_reads(Wake::SessionActivity, UpdateMode::Manual, true));
    }
}
