//! Auto-resume after a usage limit: the row a refused turn arms, and the pure
//! decision the scheduler reads it with.
//!
//! A turn refused at a Claude usage limit carries the time the limit resets.
//! When auto-resume is on, the refusal arms one row in `sessions.db`'s
//! `auto_resumes` table, keyed by the session's line so it survives a
//! rotation and a relaunch. Every evaluation reads each row against the wall
//! clock through [`auto_resume_action`], which is pure, so the timing rules
//! are tested here without a clock, a ledger or a session.
//!
//! The scheduler evaluates on events and never on a schedule: once at boot,
//! then at one deadline timer set to the nearest armed row's next moment, and
//! whenever something it reads changes — Tug.app saying the Mac woke, a
//! session reaching Live, a turn ending, the arc log growing. The settings
//! domain changing re-syncs keep-awake at once.
//!
//! The wall clock is the clock on purpose. The clock behind tokio's timers
//! stops while macOS sleeps, so the deadline timer fires late after a sleep by
//! the sleep's length; the wake notice is what evaluates on time. There is no
//! fallback tick: without Tug.app attached the timer is simply late, and a
//! resume later than [`AUTO_RESUME_LATE_SECS`] is asked about (`Missed`)
//! rather than fired.

use std::future::Future;
use std::path::PathBuf;
use std::sync::Arc;
use std::sync::atomic::{AtomicU8, Ordering};
use std::time::{Duration, SystemTime, UNIX_EPOCH};

use tokio::sync::mpsc;
use tokio_util::sync::CancellationToken;
use tracing::{info, warn};
use tugbank_core::TugbankClient;
use tugcast_core::{FeedId, Frame};
use tugcore::instance::Paths;

use crate::feeds::agent_supervisor::AgentSupervisor;
use crate::session_ledger::SessionLedger;

/// Seconds past the reset before a resume fires, so the first turn after it
/// is not refused by a limit that has not quite reset on the server's side.
pub const AUTO_RESUME_GRACE_SECS: u64 = 60;

/// How late past its due time a resume may still fire on its own. Later than
/// this it is Missed and asks, whatever made it late: a sleep, Tug not
/// running, or a session that stayed busy. Wide enough for staggered resumes
/// and a session finishing a turn, narrow enough that the user is plausibly
/// still there.
pub const AUTO_RESUME_LATE_SECS: u64 = 600;

/// The tugbank domain and key of **Auto-resume after a usage limit**. Absent,
/// wrongly typed and unreadable all read as on: the setting is on by default.
pub const AUTO_RESUME_DOMAIN: &str = "dev.tugapp.autoresume";
pub const AUTO_RESUME_ENABLED_KEY: &str = "enabled";

/// The gap between two resumes that fall due on one evaluation. The limit is the
/// account's, so a burst of resumes would spend the fresh window at once.
pub const AUTO_RESUME_STAGGER: Duration = Duration::from_secs(5);

/// What a plain session is sent: the refused prompt is already in Claude's
/// history, and a limit can land among tool calls, where a re-send would
/// duplicate the user's message.
pub const AUTO_RESUME_PROMPT: &str = "continue";

/// The origin the "continue" is drawn under: the wheel's own row, the server's
/// one voice for a prompt nobody typed.
const AUTO_RESUME_ORIGIN: &str = "wheel";

/// The tugbank keys of **Keep the Mac awake while auto-resume is waiting**
/// (a bool, off by default) and **Stop keeping awake below** (`"20"`, `"10"`,
/// `"5"` or `"never"`, 20 by default), in [`AUTO_RESUME_DOMAIN`].
pub const AUTO_RESUME_KEEP_AWAKE_KEY: &str = "keep_awake";
pub const AUTO_RESUME_BATTERY_FLOOR_KEY: &str = "battery_floor";
/// Whether this Mac has a battery, as Tug.app reports it: the settings hide
/// the battery floor on a Mac without one. Written by tugcast, read by the
/// deck; absent reads as having one.
pub const AUTO_RESUME_HAS_BATTERY_KEY: &str = "has_battery";

/// The battery floor the setting names: a percentage, or `None` for Never.
/// Anything unrecognised reads as the default, 20.
pub fn parse_battery_floor(stored: Option<&str>) -> Option<u8> {
    match stored {
        Some("never") => None,
        Some("10") => Some(10),
        Some("5") => Some(5),
        _ => Some(20),
    }
}

/// What tugcast asks of Tug.app: hold the Mac awake or not, and below which
/// charge to stop. The app owns the battery facts and decides the hold.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct KeepAwake {
    pub on: bool,
    pub battery_floor: Option<u8>,
}

/// Keep-awake is wanted while the setting is on and some resume is armed —
/// nothing else is waiting on the clock.
pub fn keep_awake_wanted(rows: &[AutoResumeRow], setting_on: bool) -> bool {
    setting_on && rows.iter().any(|r| r.state == AutoResumeState::Armed)
}

/// The floor Tug.app last reported it dropped the hold below, `0` for none.
/// One Mac, one battery: the fact is the process's, and every armed offer
/// it publishes — a replay on spawn included — carries it.
static LOW_BATTERY_FLOOR: AtomicU8 = AtomicU8::new(0);

fn low_battery_floor() -> Option<u8> {
    match LOW_BATTERY_FLOOR.load(Ordering::Relaxed) {
        0 => None,
        floor => Some(floor),
    }
}

/// What a resume does: re-prompt a plain session, or resume an arc.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum AutoResumeKind {
    /// A plain session: a "continue" sent as Tug.
    Turn,
    /// An arc: the arc's own resume on its bound session.
    Arc,
}

impl AutoResumeKind {
    pub fn as_str(self) -> &'static str {
        match self {
            Self::Turn => "turn",
            Self::Arc => "arc",
        }
    }

    pub fn parse(s: &str) -> Option<Self> {
        match s {
            "turn" => Some(Self::Turn),
            "arc" => Some(Self::Arc),
            _ => None,
        }
    }
}

/// The four states the offer draws.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum AutoResumeState {
    /// Waiting for the reset, and will fire on its own.
    Armed,
    /// Not armed: the user turned it off, or the setting was off at the
    /// refusal, or the refusal named no reset time still to come.
    Off,
    /// The resume fell due more than [`AUTO_RESUME_LATE_SECS`] ago without
    /// firing; the offer asks.
    Missed,
    /// It fired.
    Done,
}

impl AutoResumeState {
    pub fn as_str(self) -> &'static str {
        match self {
            Self::Armed => "armed",
            Self::Off => "off",
            Self::Missed => "missed",
            Self::Done => "done",
        }
    }

    pub fn parse(s: &str) -> Option<Self> {
        match s {
            "armed" => Some(Self::Armed),
            "off" => Some(Self::Off),
            "missed" => Some(Self::Missed),
            "done" => Some(Self::Done),
            _ => None,
        }
    }
}

/// One `auto_resumes` row: the refusal it came from and where it stands.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct AutoResumeRow {
    /// The line the refused session is a segment of. The key.
    pub line_id: String,
    /// The segment that was refused.
    pub session_id: String,
    pub kind: AutoResumeKind,
    /// The arc's name, for an [`AutoResumeKind::Arc`] row.
    pub arc_name: Option<String>,
    pub project_dir: String,
    /// When the limit resets, in epoch seconds, when the refusal said.
    pub resets_at: Option<u64>,
    pub rate_limit_type: Option<String>,
    /// The notice or receipt the offer is drawn on.
    pub anchor: String,
    pub state: AutoResumeState,
    /// When the row was armed (or last moved), in epoch seconds.
    pub armed_at: u64,
}

impl AutoResumeRow {
    /// The wall-clock second a resume becomes due, past the grace.
    pub fn due_at(&self) -> Option<u64> {
        self.resets_at
            .map(|at| at.saturating_add(AUTO_RESUME_GRACE_SECS))
    }
}

/// What the scheduler knows about a row's session at a check.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Default)]
pub struct AutoResumeFacts {
    /// The line still has a session: it was not trashed. A card's close is
    /// told to the scheduler as its own event, since a closed segment keeps
    /// its ledger row for a later reopen.
    pub line_open: bool,
    /// The session's process is up and can take a turn.
    pub live: bool,
    /// A turn is in flight on it.
    pub busy: bool,
    /// The user acted on the line after the row was armed — a typed turn, a
    /// manual resume, an arc stopped by hand, discarded or joined.
    pub cancelled: bool,
}

/// What to do with a row at a check.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum AutoResumeAction {
    /// Resume now.
    Fire,
    /// Nothing yet.
    Wait,
    /// The resume is too late to fire on its own: ask rather than fire.
    MarkMissed,
    /// The row is over: remove it.
    Drop,
}

/// Decide a row against the wall clock. `now` is epoch seconds.
///
/// A closed line or a cancelling act drops the row whatever its state, since
/// the offer it backs no longer applies. Only an armed row moves on its own:
/// once due, it fires as soon as the session is live and idle, for up to
/// [`AUTO_RESUME_LATE_SECS`]; past that it is marked missed. Why it is late
/// is not read, so a sleep, a relaunch and a session that stayed busy all end
/// the same way: asked, never fired unasked.
pub fn auto_resume_action(
    row: &AutoResumeRow,
    facts: &AutoResumeFacts,
    now: u64,
) -> AutoResumeAction {
    if !facts.line_open || facts.cancelled {
        return AutoResumeAction::Drop;
    }
    if row.state != AutoResumeState::Armed {
        return AutoResumeAction::Wait;
    }
    let Some(due) = row.due_at() else {
        // Nothing to count down to: an armed row with no reset cannot fire.
        return AutoResumeAction::Drop;
    };
    if now < due {
        return AutoResumeAction::Wait;
    }
    if now > due.saturating_add(AUTO_RESUME_LATE_SECS) {
        return AutoResumeAction::MarkMissed;
    }
    if !facts.live || facts.busy {
        return AutoResumeAction::Wait;
    }
    AutoResumeAction::Fire
}

/// A press on the offer, forwarded by the supervisor.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum AutoResumePress {
    /// Turn an armed resume off (after the deck's confirmation), or answer a
    /// missed one with Not now. Either way the offer goes to Off.
    Cancel,
    /// Arm it again from Off.
    Arm,
    /// Resume now: Off's Resume and Missed's Resume now.
    Now,
}

/// What the scheduler is told.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum AutoResumeEvent {
    /// A turn on `session` was refused at a usage limit.
    Refused {
        session: String,
        resets_at: Option<u64>,
        rate_limit_type: Option<String>,
        /// The refused turn's `msg_id`, which the deck draws the notice in.
        anchor: String,
    },
    /// A prompt opened a turn on `session`.
    TurnOpened { session: String },
    /// The card holding `session` closed: its line's row goes, whatever its
    /// state, since nothing is left to resume or to draw the offer on.
    LineClosed { session: String },
    /// The deck pressed the offer on `session`.
    Press {
        session: String,
        press: AutoResumePress,
    },
    /// Tug.app says whether it let go of keep-awake for a low battery, and
    /// below which floor, and whether the Mac has a battery at all.
    Power {
        low_battery_floor: Option<u8>,
        has_battery: Option<bool>,
    },
    /// Tug.app says the Mac woke: the deadline timer's clock stood still
    /// through the sleep, so every row is read again now.
    Woke,
    /// `session` reached Live and can take a turn: a due row waiting on it
    /// may fire.
    SessionReady { session: String },
    /// A turn ended on `session`: a due row waiting on it may fire.
    TurnEnded { session: String },
    /// An arc log grew: an arc row whose arc was picked up or ended goes.
    ArcLogChanged,
    /// The auto-resume settings domain changed: keep-awake follows it now.
    SettingsChanged,
    /// The arc runner wrote a `usage limit` stop for `arc`, bound on
    /// `session`: the line's row is the arc's. Sent after the stop is in the
    /// arc's log, so the row never reads its arc as already picked up.
    ArcLimitStopped {
        session: String,
        project_dir: String,
        arc: String,
        resets_at: Option<u64>,
        rate_limit_type: Option<String>,
    },
}

impl AutoResumeEvent {
    /// Whether this event changes a fact a row is decided on, so every row
    /// is read again after it.
    fn evaluates(&self) -> bool {
        matches!(
            self,
            Self::Woke | Self::SessionReady { .. } | Self::TurnEnded { .. } | Self::ArcLogChanged
        )
    }
}

/// The refused turn's `msg_id`, from its `turn_complete` payload: the anchor
/// the deck matches the notice it draws the offer on. Empty when absent.
pub(crate) fn refusal_anchor(payload: &[u8]) -> String {
    serde_json::from_slice::<serde_json::Value>(payload)
        .ok()
        .and_then(|v| v.get("msg_id")?.as_str().map(str::to_owned))
        .unwrap_or_default()
}

/// The SESSION_SIDEBAND payload for a line's auto-resume — `state: "none"`
/// when it has none. `tug_session_id` is spliced in by the publish.
pub(crate) fn auto_resume_payload(row: Option<&AutoResumeRow>) -> Vec<u8> {
    auto_resume_payload_with(row, low_battery_floor())
}

/// [`auto_resume_payload`] with the power fact given: an armed offer says
/// the Mac may sleep, `mac_may_sleep_below` the floor it fell under.
pub(crate) fn auto_resume_payload_with(
    row: Option<&AutoResumeRow>,
    low_battery: Option<u8>,
) -> Vec<u8> {
    let value = match row {
        None => serde_json::json!({ "type": "auto_resume", "state": "none" }),
        Some(row) => serde_json::json!({
            "type": "auto_resume",
            "state": row.state.as_str(),
            "kind": row.kind.as_str(),
            "arc": row.arc_name,
            "resets_at": row.resets_at,
            "rate_limit_type": row.rate_limit_type,
            "anchor": row.anchor,
            "at": row.armed_at,
            "mac_may_sleep_below": low_battery.filter(|_| row.state == AutoResumeState::Armed),
        }),
    };
    serde_json::to_vec(&value).unwrap_or_default()
}

/// Epoch seconds by the wall clock — the clock that keeps running through a
/// sleep, which is why the scheduler reads it rather than tokio's.
pub(crate) fn now_secs() -> u64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_secs())
        .unwrap_or(0)
}

/// What the scheduler asks of the process it runs in: the facts it cannot
/// read from the ledger, and the acts a fire performs. Production is
/// [`SupervisorHost`]; the tests drive a recording fake.
pub(crate) trait AutoResumeHost: Send + Sync {
    /// Whether the session is live, and whether a turn is in flight on it.
    fn liveness(&self, session: &str) -> impl Future<Output = (bool, bool)> + Send;
    /// Whether the arc is still stopped at its usage limit: not picked up,
    /// not ended.
    fn arc_waiting_on_limit(
        &self,
        project_dir: &str,
        arc: &str,
    ) -> impl Future<Output = bool> + Send;
    /// Send a plain session its "continue". `Err` when the session did not
    /// take the turn.
    fn send_continue(&self, session: &str) -> impl Future<Output = Result<(), String>> + Send;
    /// Resume an arc on its bound session. `Err` carries the refusal.
    fn resume_arc(
        &self,
        session: &str,
        project_dir: &str,
        arc: &str,
    ) -> impl Future<Output = Result<(), String>> + Send;
    /// Publish a line's state to the session's card.
    fn publish(&self, session: &str, payload: &[u8]);
    /// The **Auto-resume after a usage limit** setting, read at each refusal.
    fn enabled(&self) -> bool;
    /// The keep-awake setting and its battery floor, as stored.
    fn keep_awake_setting(&self) -> (bool, Option<u8>);
    /// Tell Tug.app what keep-awake is wanted; false when it could not be
    /// told (no app attached yet), so the next sync tries again.
    fn send_keep_awake(&self, keep: KeepAwake) -> bool;
    /// Store whether the Mac has a battery, where the settings read it.
    fn record_has_battery(&self, has_battery: bool);
}

/// The scheduler: arms a row on each refusal, reads every row on a clock, and
/// fires, marks or drops it as [`auto_resume_action`] decides.
pub(crate) struct AutoResumeScheduler<H> {
    pub host: H,
    pub ledger: Arc<SessionLedger>,
    /// What Tug.app was last told about keep-awake, so it is told only when
    /// that changes.
    pub keep_awake_sent: parking_lot::Mutex<Option<KeepAwake>>,
}

impl<H: AutoResumeHost> AutoResumeScheduler<H> {
    /// The segment of the row's line that is live now, which is where a
    /// resume is sent and the card that draws the offer listens. An arc
    /// rotates its card onto fresh session ids, so the refused segment is
    /// often not it.
    fn target(&self, row: &AutoResumeRow) -> String {
        self.ledger
            .live_segment_of(&row.session_id)
            .ok()
            .flatten()
            .unwrap_or_else(|| row.session_id.clone())
    }

    fn publish(&self, session: &str, row: Option<&AutoResumeRow>) {
        self.host.publish(session, &auto_resume_payload(row));
    }

    /// Publish the line's row as the ledger now holds it, or its absence.
    fn publish_line_of(&self, session: &str) {
        let row = self.ledger.auto_resume_for_session(session).ok().flatten();
        self.publish(session, row.as_ref());
    }

    /// Act on one event.
    pub async fn handle(&self, event: AutoResumeEvent, now: u64) {
        match event {
            AutoResumeEvent::Refused {
                session,
                resets_at,
                rate_limit_type,
                anchor,
            } => self.arm(&session, resets_at, rate_limit_type, anchor, now),
            AutoResumeEvent::TurnOpened { session } => {
                let Some(row) = self.ledger.auto_resume_for_session(&session).ok().flatten() else {
                    return;
                };
                // A row already fired is spared: its own "continue" opens a
                // turn here too, and the Done line is what the offer shows.
                if row.state == AutoResumeState::Done {
                    return;
                }
                if let Err(err) = self.ledger.delete_auto_resume(&row.line_id) {
                    warn!(error = %err, "auto_resume cancel on a typed turn failed");
                }
                self.publish(&session, None);
            }
            AutoResumeEvent::LineClosed { session } => {
                let Some(row) = self.ledger.auto_resume_for_session(&session).ok().flatten() else {
                    return;
                };
                if let Err(err) = self.ledger.delete_auto_resume(&row.line_id) {
                    warn!(error = %err, "auto_resume cancel on a closed card failed");
                }
                self.publish(&session, None);
            }
            AutoResumeEvent::Press { session, press } => self.press(&session, press, now).await,
            AutoResumeEvent::ArcLimitStopped {
                session,
                project_dir,
                arc,
                resets_at,
                rate_limit_type,
            } => self.arc_stopped(&session, project_dir, arc, resets_at, rate_limit_type, now),
            AutoResumeEvent::Power {
                low_battery_floor,
                has_battery,
            } => {
                if let Some(has_battery) = has_battery {
                    self.host.record_has_battery(has_battery);
                }
                self.power(low_battery_floor);
            }
            // Read in the evaluation that follows, or, for the settings, in
            // the keep-awake sync below.
            AutoResumeEvent::Woke
            | AutoResumeEvent::SessionReady { .. }
            | AutoResumeEvent::TurnEnded { .. }
            | AutoResumeEvent::ArcLogChanged
            | AutoResumeEvent::SettingsChanged => {}
        }
        self.sync_keep_awake();
    }

    /// Tug.app's battery fact changed: every armed offer says it again.
    fn power(&self, low_battery: Option<u8>) {
        LOW_BATTERY_FLOOR.store(low_battery.unwrap_or(0), Ordering::Relaxed);
        let Ok(rows) = self.ledger.list_auto_resumes() else {
            return;
        };
        for row in rows.iter().filter(|r| r.state == AutoResumeState::Armed) {
            let target = self.target(row);
            self.host
                .publish(&target, &auto_resume_payload_with(Some(row), low_battery));
        }
    }

    /// Tell Tug.app whether to keep the Mac awake, when that has changed: on
    /// while the setting is on and a resume is armed. The setting is read on
    /// every sync, and a change to it is an event of its own, so it reaches
    /// the app at once.
    pub fn sync_keep_awake(&self) {
        let Ok(rows) = self.ledger.list_auto_resumes() else {
            return;
        };
        let (setting_on, battery_floor) = self.host.keep_awake_setting();
        let keep = KeepAwake {
            on: keep_awake_wanted(&rows, setting_on),
            battery_floor,
        };
        let mut sent = self.keep_awake_sent.lock();
        if *sent != Some(keep) && self.host.send_keep_awake(keep) {
            *sent = Some(keep);
        }
    }

    /// The state a new row for `resets_at` takes: Armed when the setting is
    /// on and the due time is still to come, Off otherwise. A due time
    /// already passed gives nothing to wait for, so a resume refused again
    /// before the limit has really reset stops after one try. And a row that
    /// is Off for the same reset stays Off: the user's cancel answered that
    /// limit, not one turn. A later reset is a new limit and arms as before.
    fn new_state(
        &self,
        prior: Option<&AutoResumeRow>,
        resets_at: Option<u64>,
        now: u64,
    ) -> AutoResumeState {
        let kept_off = prior.is_some_and(|prior| {
            prior.state == AutoResumeState::Off && prior.resets_at == resets_at
        });
        let due_ahead = resets_at
            .map(|at| at.saturating_add(AUTO_RESUME_GRACE_SECS))
            .is_some_and(|due| due > now);
        if !kept_off && due_ahead && self.host.enabled() {
            AutoResumeState::Armed
        } else {
            AutoResumeState::Off
        }
    }

    /// A refusal arms the line's turn row, replacing any earlier one, in the
    /// state [`Self::new_state`] decides. Whether the row is an arc's is the
    /// arc's stop to say, never the card's binding: a refusal on an
    /// arc-bound card outside a running stage has no arc stop coming, and
    /// keeps its offer under the notice. When the stop came first, the line
    /// already holds the arc's row for this reset, and the refusal only
    /// gives it the notice's anchor.
    fn arm(
        &self,
        session: &str,
        resets_at: Option<u64>,
        rate_limit_type: Option<String>,
        anchor: String,
        now: u64,
    ) {
        let Ok(Some(owner)) = self.ledger.get(session) else {
            warn!(
                session,
                "auto_resume: a refusal on a session the ledger does not hold"
            );
            return;
        };
        let prior = self.ledger.auto_resume_for_session(session).ok().flatten();
        if let Some(prior) = prior
            .as_ref()
            .filter(|p| p.kind == AutoResumeKind::Arc && p.resets_at == resets_at)
        {
            let row = AutoResumeRow {
                session_id: session.to_owned(),
                anchor,
                rate_limit_type: prior.rate_limit_type.clone().or(rate_limit_type),
                ..prior.clone()
            };
            if let Err(err) = self.ledger.upsert_auto_resume(&row) {
                warn!(error = %err, "auto_resume anchor write failed");
            }
            self.publish_line_of(session);
            return;
        }
        let state = self.new_state(prior.as_ref(), resets_at, now);
        let row = AutoResumeRow {
            line_id: String::new(),
            session_id: session.to_owned(),
            kind: AutoResumeKind::Turn,
            arc_name: None,
            project_dir: owner.project_dir,
            resets_at,
            rate_limit_type,
            anchor,
            state,
            armed_at: now,
        };
        if let Err(err) = self.ledger.upsert_auto_resume(&row) {
            warn!(error = %err, "auto_resume arm failed");
            return;
        }
        self.publish_line_of(session);
    }

    /// The arc runner stopped `arc` at its usage limit: the line's row is
    /// the arc's. A row for the same reset — the refusal's, when it came
    /// first — becomes the arc's and keeps its state, since that was decided
    /// at the refusal. With none, the stop arms the row itself, as a refusal
    /// would, so the order the two arrive in does not matter.
    fn arc_stopped(
        &self,
        session: &str,
        project_dir: String,
        arc: String,
        resets_at: Option<u64>,
        rate_limit_type: Option<String>,
        now: u64,
    ) {
        let prior = self.ledger.auto_resume_for_session(session).ok().flatten();
        let row = match prior.as_ref().filter(|p| p.resets_at == resets_at) {
            Some(prior) => AutoResumeRow {
                session_id: session.to_owned(),
                kind: AutoResumeKind::Arc,
                arc_name: Some(arc),
                project_dir,
                rate_limit_type: prior.rate_limit_type.clone().or(rate_limit_type),
                ..prior.clone()
            },
            None => AutoResumeRow {
                line_id: String::new(),
                session_id: session.to_owned(),
                kind: AutoResumeKind::Arc,
                arc_name: Some(arc),
                project_dir,
                resets_at,
                rate_limit_type,
                anchor: String::new(),
                state: self.new_state(prior.as_ref(), resets_at, now),
                armed_at: now,
            },
        };
        if let Err(err) = self.ledger.upsert_auto_resume(&row) {
            warn!(error = %err, "auto_resume arc row write failed");
            return;
        }
        self.publish_line_of(session);
    }

    async fn press(&self, session: &str, press: AutoResumePress, now: u64) {
        let Some(row) = self.ledger.auto_resume_for_session(session).ok().flatten() else {
            // Nothing to press: say so, so a stale offer clears.
            self.publish(session, None);
            return;
        };
        match press {
            AutoResumePress::Cancel => self.move_to(&row, session, AutoResumeState::Off, now),
            // Asked for over a reset already past: nothing to count down to,
            // so it resumes now.
            AutoResumePress::Arm if row.due_at().is_some_and(|due| due <= now) => {
                self.fire(&row, now).await;
            }
            AutoResumePress::Arm if row.resets_at.is_some() => {
                self.move_to(&row, session, AutoResumeState::Armed, now);
            }
            // Nothing to count down to: the offer stays Off.
            AutoResumePress::Arm => self.publish(session, Some(&row)),
            AutoResumePress::Now => self.fire(&row, now).await,
        }
    }

    fn move_to(&self, row: &AutoResumeRow, session: &str, state: AutoResumeState, now: u64) {
        if let Err(err) = self.ledger.set_auto_resume_state(&row.line_id, state, now) {
            warn!(error = %err, "auto_resume state write failed");
        }
        self.publish_line_of(session);
    }

    /// Resume the row's work, marking it Done first so the turn the resume
    /// opens does not read as the user's cancelling act. Done means the
    /// resume was accepted: a refused one moves the row to Off, where the
    /// offer says Resume again rather than claiming it worked.
    async fn fire(&self, row: &AutoResumeRow, now: u64) {
        let target = self.target(row);
        if let Err(err) =
            self.ledger
                .set_auto_resume_state(&row.line_id, AutoResumeState::Done, now)
        {
            warn!(error = %err, "auto_resume could not mark its row done; not firing");
            return;
        }
        self.publish_line_of(&target);
        info!(
            target: "dev::session-lifecycle",
            event = "auto_resume.fire",
            session = %target,
            kind = row.kind.as_str(),
        );
        let outcome = match (row.kind, row.arc_name.as_deref()) {
            (AutoResumeKind::Arc, Some(arc)) => {
                self.host.resume_arc(&target, &row.project_dir, arc).await
            }
            _ => self.host.send_continue(&target).await,
        };
        if let Err(reason) = outcome {
            warn!(
                session = %target,
                kind = row.kind.as_str(),
                reason = %reason,
                "auto_resume: the resume was refused; the offer goes back to Off",
            );
            self.move_to(row, &target, AutoResumeState::Off, now);
        }
    }

    /// Read every row against the wall clock, and act. Resumes that fall due
    /// together are `stagger` apart.
    pub async fn check(&self, now: u64, stagger: Duration) {
        let rows = match self.ledger.list_auto_resumes() {
            Ok(rows) => rows,
            Err(err) => {
                warn!(error = %err, "auto_resume could not read its rows");
                return;
            }
        };
        let mut fired = 0usize;
        for row in rows {
            let target = self.target(&row);
            let (live, busy) = self.host.liveness(&target).await;
            let cancelled = match (row.kind, row.arc_name.as_deref(), row.state) {
                (_, _, AutoResumeState::Done) => false,
                (AutoResumeKind::Arc, Some(arc), _) => {
                    !self.host.arc_waiting_on_limit(&row.project_dir, arc).await
                }
                _ => false,
            };
            let facts = AutoResumeFacts {
                line_open: self.ledger.get(&target).ok().flatten().is_some(),
                live,
                busy,
                cancelled,
            };
            match auto_resume_action(&row, &facts, now) {
                AutoResumeAction::Wait => {}
                AutoResumeAction::MarkMissed => {
                    self.move_to(&row, &target, AutoResumeState::Missed, now);
                }
                AutoResumeAction::Drop => {
                    if let Err(err) = self.ledger.delete_auto_resume(&row.line_id) {
                        warn!(error = %err, "auto_resume drop failed");
                    }
                    self.publish(&target, None);
                }
                AutoResumeAction::Fire => {
                    if fired > 0 && !stagger.is_zero() {
                        tokio::time::sleep(stagger).await;
                    }
                    self.fire(&row, now).await;
                    fired += 1;
                }
            }
        }
        self.sync_keep_awake();
    }

    /// The next wall-clock second an armed row's decision changes on its own,
    /// after `now`: its due time, or, once due and still waiting on its
    /// session, the edge of the late window where it turns Missed. `None`
    /// when no row is armed, and then nothing is timed.
    pub fn next_deadline(&self, now: u64) -> Option<u64> {
        let rows = self.ledger.list_auto_resumes().ok()?;
        next_deadline(&rows, now)
    }
}

/// [`AutoResumeScheduler::next_deadline`] over rows already read.
pub fn next_deadline(rows: &[AutoResumeRow], now: u64) -> Option<u64> {
    rows.iter()
        .filter(|row| row.state == AutoResumeState::Armed)
        .filter_map(AutoResumeRow::due_at)
        .map(|due| {
            if now < due {
                due
            } else {
                due.saturating_add(AUTO_RESUME_LATE_SECS).saturating_add(1)
            }
        })
        .filter(|at| *at > now)
        .min()
}

/// The scheduler's loop. One evaluation at boot, which is where a reset
/// missed while Tug was not running is marked; then an evaluation at the
/// deadline timer and after every event that changes what a row is decided
/// on. Nothing wakes on a schedule to look.
///
/// `_settings` is the tugbank subscription that sends
/// [`AutoResumeEvent::SettingsChanged`], held here for as long as the loop
/// runs, since dropping it unregisters the callback.
pub(crate) async fn run_auto_resume<H: AutoResumeHost>(
    scheduler: AutoResumeScheduler<H>,
    mut events: mpsc::UnboundedReceiver<AutoResumeEvent>,
    _settings: Option<tugbank_core::CallbackHandle>,
    cancel: CancellationToken,
) {
    scheduler.check(now_secs(), AUTO_RESUME_STAGGER).await;
    loop {
        let wait = scheduler
            .next_deadline(now_secs())
            .map(|at| Duration::from_secs(at.saturating_sub(now_secs())));
        let deadline = async {
            match wait {
                Some(wait) => tokio::time::sleep(wait).await,
                None => std::future::pending().await,
            }
        };
        tokio::select! {
            () = cancel.cancelled() => break,
            event = events.recv() => match event {
                Some(event) => {
                    let evaluates = event.evaluates();
                    scheduler.handle(event, now_secs()).await;
                    if evaluates {
                        scheduler.check(now_secs(), AUTO_RESUME_STAGGER).await;
                    }
                }
                None => break,
            },
            () = deadline => scheduler.check(now_secs(), AUTO_RESUME_STAGGER).await,
        }
    }
}

/// Hand the scheduler each session that reaches Live, read off the
/// SESSION_STATE broadcast the supervisor already publishes at that edge. A
/// lagged receiver has missed edges it cannot name, so it asks for an
/// evaluation of every row instead.
pub(crate) async fn forward_session_ready(
    mut states: tokio::sync::broadcast::Receiver<Frame>,
    tx: mpsc::UnboundedSender<AutoResumeEvent>,
    cancel: CancellationToken,
) {
    use tokio::sync::broadcast::error::RecvError;
    loop {
        let frame = tokio::select! {
            () = cancel.cancelled() => return,
            frame = states.recv() => frame,
        };
        let event = match frame {
            Ok(frame) => match session_ready(&frame.payload) {
                Some(session) => AutoResumeEvent::SessionReady { session },
                None => continue,
            },
            Err(RecvError::Lagged(_)) => AutoResumeEvent::Woke,
            Err(RecvError::Closed) => return,
        };
        if tx.send(event).is_err() {
            return;
        }
    }
}

/// The session a SESSION_STATE payload says reached Live.
fn session_ready(payload: &[u8]) -> Option<String> {
    let value = serde_json::from_slice::<serde_json::Value>(payload).ok()?;
    if value.get("state")?.as_str()? != "live" {
        return None;
    }
    value.get("tug_session_id")?.as_str().map(str::to_owned)
}

/// The production host: the supervisor for sessions, the arc log for arcs,
/// and tugbank for the setting.
pub(crate) struct SupervisorHost {
    pub supervisor: Arc<AgentSupervisor>,
    pub paths: Arc<Paths>,
    pub bank: Option<Arc<TugbankClient>>,
    pub host_link: crate::control::HostLink,
}

impl AutoResumeHost for SupervisorHost {
    async fn liveness(&self, session: &str) -> (bool, bool) {
        self.supervisor.auto_resume_liveness(session).await
    }

    async fn arc_waiting_on_limit(&self, project_dir: &str, arc: &str) -> bool {
        let paths = Arc::clone(&self.paths);
        let (project, arc) = (PathBuf::from(project_dir), arc.to_owned());
        tokio::task::spawn_blocking(move || {
            !tugarc_core::arc_has_ended(&paths, &project, &arc)
                && tugarc_core::read_arc(&paths, &project, &arc)
                    .is_some_and(|record| record.limit.is_some())
        })
        .await
        .unwrap_or(false)
    }

    async fn send_continue(&self, session: &str) -> Result<(), String> {
        // The wheel's own delivery: the opener on CODE_OUTPUT so the card
        // draws the row, the submission through the dispatcher, and Tug's
        // record that it was not the user who typed it.
        let submission_id = uuid::Uuid::new_v4().to_string();
        self.supervisor.code_output.publish_tagged(Frame::new(
            FeedId::CODE_OUTPUT,
            crate::feeds::base_motion::notice_payload(
                session,
                AUTO_RESUME_ORIGIN,
                AUTO_RESUME_PROMPT,
                None,
                Some(&submission_id),
            ),
        ));
        let accepted = self
            .supervisor
            .dispatch_accepted(Frame::new(
                FeedId::CODE_INPUT,
                crate::feeds::base_motion::user_message_payload(
                    session,
                    AUTO_RESUME_PROMPT,
                    &submission_id,
                ),
            ))
            .await;
        if !accepted {
            return Err("the session did not take the turn".to_owned());
        }
        self.supervisor
            .sessions_recorder
            .record_wheel_prompt(session, AUTO_RESUME_PROMPT);
        Ok(())
    }

    async fn resume_arc(&self, session: &str, project_dir: &str, arc: &str) -> Result<(), String> {
        self.supervisor
            .auto_resume_arc(session, project_dir, arc)
            .await
    }

    fn publish(&self, session: &str, payload: &[u8]) {
        self.supervisor.session_sideband.publish(session, payload);
    }

    fn enabled(&self) -> bool {
        let Some(bank) = self.bank.as_ref() else {
            return true;
        };
        !matches!(
            bank.get(AUTO_RESUME_DOMAIN, AUTO_RESUME_ENABLED_KEY),
            Ok(Some(tugbank_core::Value::Bool(false)))
        )
    }

    fn keep_awake_setting(&self) -> (bool, Option<u8>) {
        let Some(bank) = self.bank.as_ref() else {
            return (false, parse_battery_floor(None));
        };
        let on = matches!(
            bank.get(AUTO_RESUME_DOMAIN, AUTO_RESUME_KEEP_AWAKE_KEY),
            Ok(Some(tugbank_core::Value::Bool(true)))
        );
        let floor = match bank.get(AUTO_RESUME_DOMAIN, AUTO_RESUME_BATTERY_FLOOR_KEY) {
            Ok(Some(tugbank_core::Value::String(s))) => parse_battery_floor(Some(&s)),
            _ => parse_battery_floor(None),
        };
        (on, floor)
    }

    fn send_keep_awake(&self, keep: KeepAwake) -> bool {
        self.host_link.keep_awake(keep)
    }

    fn record_has_battery(&self, has_battery: bool) {
        let Some(bank) = self.bank.as_ref() else {
            return;
        };
        let value = tugbank_core::Value::Bool(has_battery);
        if matches!(bank.get(AUTO_RESUME_DOMAIN, AUTO_RESUME_HAS_BATTERY_KEY), Ok(Some(ref v)) if *v == value)
        {
            return;
        }
        if let Err(err) = bank.set(AUTO_RESUME_DOMAIN, AUTO_RESUME_HAS_BATTERY_KEY, value) {
            warn!(error = %err, "auto_resume could not record has_battery");
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    const RESET: u64 = 1_793_074_200;

    fn row(state: AutoResumeState) -> AutoResumeRow {
        AutoResumeRow {
            line_id: "line-1".into(),
            session_id: "s1".into(),
            kind: AutoResumeKind::Turn,
            arc_name: None,
            project_dir: "/proj".into(),
            resets_at: Some(RESET),
            rate_limit_type: Some("five_hour".into()),
            anchor: "notice-1".into(),
            state,
            armed_at: RESET - 7_200,
        }
    }

    fn ready() -> AutoResumeFacts {
        AutoResumeFacts {
            line_open: true,
            live: true,
            busy: false,
            cancelled: false,
        }
    }

    fn due() -> u64 {
        RESET + AUTO_RESUME_GRACE_SECS
    }

    #[test]
    fn an_armed_row_fires_once_its_reset_and_grace_have_passed() {
        let r = row(AutoResumeState::Armed);
        assert_eq!(
            auto_resume_action(&r, &ready(), due()),
            AutoResumeAction::Fire
        );
    }

    #[test]
    fn an_armed_row_waits_until_the_grace_after_its_reset() {
        let r = row(AutoResumeState::Armed);
        assert_eq!(
            auto_resume_action(&r, &ready(), RESET - 1),
            AutoResumeAction::Wait
        );
        assert_eq!(
            auto_resume_action(&r, &ready(), due() - 1),
            AutoResumeAction::Wait
        );
    }

    #[test]
    fn a_resume_fires_on_its_own_only_within_the_late_window() {
        // A check that comes late, as a sleep or a relaunch makes it, still
        // fires up to the window's edge; one past it asks instead.
        let r = row(AutoResumeState::Armed);
        assert_eq!(
            auto_resume_action(&r, &ready(), due() + AUTO_RESUME_LATE_SECS),
            AutoResumeAction::Fire
        );
        assert_eq!(
            auto_resume_action(&r, &ready(), due() + AUTO_RESUME_LATE_SECS + 1),
            AutoResumeAction::MarkMissed
        );
    }

    #[test]
    fn a_reset_that_passed_over_a_long_sleep_is_missed_not_fired_on_wake() {
        // The long weekend: the Mac slept through the reset and wakes days
        // later. Nothing fires unasked.
        let r = row(AutoResumeState::Armed);
        assert_eq!(
            auto_resume_action(&r, &ready(), due() + 3 * 86_400),
            AutoResumeAction::MarkMissed
        );
    }

    #[test]
    fn a_session_that_stayed_busy_past_the_window_is_missed_too() {
        let r = row(AutoResumeState::Armed);
        let busy = AutoResumeFacts {
            busy: true,
            ..ready()
        };
        assert_eq!(
            auto_resume_action(&r, &busy, due() + AUTO_RESUME_LATE_SECS + 1),
            AutoResumeAction::MarkMissed
        );
    }

    #[test]
    fn a_due_row_waits_for_a_session_that_is_not_live_or_is_busy() {
        let r = row(AutoResumeState::Armed);
        let down = AutoResumeFacts {
            live: false,
            ..ready()
        };
        let busy = AutoResumeFacts {
            busy: true,
            ..ready()
        };
        assert_eq!(auto_resume_action(&r, &down, due()), AutoResumeAction::Wait);
        assert_eq!(auto_resume_action(&r, &busy, due()), AutoResumeAction::Wait);
    }

    #[test]
    fn a_cancelling_act_drops_the_row_in_every_state() {
        let cancelled = AutoResumeFacts {
            cancelled: true,
            ..ready()
        };
        for state in [
            AutoResumeState::Armed,
            AutoResumeState::Off,
            AutoResumeState::Missed,
            AutoResumeState::Done,
        ] {
            assert_eq!(
                auto_resume_action(&row(state), &cancelled, due()),
                AutoResumeAction::Drop,
                "{state:?}"
            );
        }
    }

    #[test]
    fn a_closed_line_drops_its_row() {
        let closed = AutoResumeFacts {
            line_open: false,
            ..ready()
        };
        assert_eq!(
            auto_resume_action(&row(AutoResumeState::Armed), &closed, RESET - 10),
            AutoResumeAction::Drop
        );
    }

    #[test]
    fn only_an_armed_row_moves_on_its_own() {
        for state in [
            AutoResumeState::Off,
            AutoResumeState::Missed,
            AutoResumeState::Done,
        ] {
            assert_eq!(
                auto_resume_action(&row(state), &ready(), due() + 10),
                AutoResumeAction::Wait,
                "{state:?}"
            );
        }
    }

    #[test]
    fn an_armed_row_with_no_reset_is_dropped() {
        let r = AutoResumeRow {
            resets_at: None,
            ..row(AutoResumeState::Armed)
        };
        assert_eq!(
            auto_resume_action(&r, &ready(), due()),
            AutoResumeAction::Drop
        );
    }

    // ── the scheduler's wiring, over a recording host ───────────────────────

    #[derive(Default)]
    struct FakeHost {
        /// Sessions that are live; a session missing here is down.
        live: std::sync::Mutex<Vec<String>>,
        busy: std::sync::Mutex<Vec<String>>,
        disabled: bool,
        /// Whether arcs still read as stopped at their limit.
        arc_picked_up: bool,
        /// Whether a resume is refused, as a session gone or an arc that
        /// will not bind refuses it.
        refuse: bool,
        acts: std::sync::Mutex<Vec<String>>,
        published: std::sync::Mutex<Vec<(String, serde_json::Value)>>,
        /// The keep-awake setting, and whether the app is attached to hear it.
        keep_awake_on: std::sync::atomic::AtomicBool,
        no_app: bool,
        keep_awake: std::sync::Mutex<Vec<KeepAwake>>,
    }

    impl FakeHost {
        fn acts(&self) -> Vec<String> {
            self.acts.lock().unwrap().clone()
        }
        fn last_state(&self) -> String {
            let published = self.published.lock().unwrap();
            let (_, payload) = published.last().expect("something was published");
            payload["state"].as_str().unwrap().to_owned()
        }
    }

    impl AutoResumeHost for FakeHost {
        async fn liveness(&self, session: &str) -> (bool, bool) {
            (
                self.live.lock().unwrap().iter().any(|s| s == session),
                self.busy.lock().unwrap().iter().any(|s| s == session),
            )
        }
        async fn arc_waiting_on_limit(&self, _project_dir: &str, _arc: &str) -> bool {
            !self.arc_picked_up
        }
        async fn send_continue(&self, session: &str) -> Result<(), String> {
            self.acts
                .lock()
                .unwrap()
                .push(format!("continue {session}"));
            if self.refuse {
                return Err("refused".into());
            }
            Ok(())
        }
        async fn resume_arc(
            &self,
            session: &str,
            _project_dir: &str,
            arc: &str,
        ) -> Result<(), String> {
            self.acts
                .lock()
                .unwrap()
                .push(format!("resume {arc} on {session}"));
            if self.refuse {
                return Err("unknown_session".into());
            }
            Ok(())
        }
        fn publish(&self, session: &str, payload: &[u8]) {
            self.published
                .lock()
                .unwrap()
                .push((session.to_owned(), serde_json::from_slice(payload).unwrap()));
        }
        fn enabled(&self) -> bool {
            !self.disabled
        }
        fn keep_awake_setting(&self) -> (bool, Option<u8>) {
            (self.keep_awake_on.load(Ordering::Relaxed), Some(10))
        }
        fn send_keep_awake(&self, keep: KeepAwake) -> bool {
            if self.no_app {
                return false;
            }
            self.keep_awake.lock().unwrap().push(keep);
            true
        }
        fn record_has_battery(&self, has_battery: bool) {
            self.acts
                .lock()
                .unwrap()
                .push(format!("has_battery {has_battery}"));
        }
    }

    const NOW: u64 = RESET - 600;

    fn scheduler(host: FakeHost) -> AutoResumeScheduler<FakeHost> {
        let ledger = Arc::new(SessionLedger::open_in_memory().unwrap());
        ledger
            .record_spawn(
                tugcore::engine::Engine::default(),
                "s1",
                "ws",
                "/proj",
                "card-1",
                0,
                "line-1",
                None,
            )
            .unwrap();
        host.live.lock().unwrap().push("s1".into());
        AutoResumeScheduler {
            host,
            ledger,
            keep_awake_sent: parking_lot::Mutex::new(None),
        }
    }

    fn refused(resets_at: Option<u64>) -> AutoResumeEvent {
        AutoResumeEvent::Refused {
            session: "s1".into(),
            resets_at,
            rate_limit_type: Some("five_hour".into()),
            anchor: "msg-9".into(),
        }
    }

    fn stored(s: &AutoResumeScheduler<FakeHost>) -> Option<AutoResumeRow> {
        s.ledger.auto_resume_for_session("s1").unwrap()
    }

    #[tokio::test]
    async fn a_refusal_arms_the_line_and_publishes_the_offer() {
        let s = scheduler(FakeHost::default());
        s.handle(refused(Some(RESET)), NOW).await;
        let row = stored(&s).expect("armed");
        assert_eq!(row.state, AutoResumeState::Armed);
        assert_eq!(row.kind, AutoResumeKind::Turn);
        assert_eq!(row.anchor, "msg-9");
        let published = s.host.published.lock().unwrap().clone();
        let (session, payload) = published.last().unwrap();
        assert_eq!(session, "s1");
        assert_eq!(payload["state"], "armed");
        assert_eq!(payload["resets_at"], RESET);
        assert_eq!(payload["anchor"], "msg-9");
    }

    #[tokio::test]
    async fn a_refusal_with_the_setting_off_or_no_reset_arrives_off() {
        let off = scheduler(FakeHost {
            disabled: true,
            ..FakeHost::default()
        });
        off.handle(refused(Some(RESET)), NOW).await;
        assert_eq!(stored(&off).unwrap().state, AutoResumeState::Off);

        let no_reset = scheduler(FakeHost::default());
        no_reset.handle(refused(None), NOW).await;
        assert_eq!(stored(&no_reset).unwrap().state, AutoResumeState::Off);
    }

    #[tokio::test]
    async fn a_due_row_fires_once_and_is_done() {
        let s = scheduler(FakeHost::default());
        s.handle(refused(Some(RESET)), NOW).await;
        s.check(due() - 1, Duration::ZERO).await;
        assert!(s.host.acts().is_empty(), "not due yet");
        s.check(due(), Duration::ZERO).await;
        s.check(due() + 30, Duration::ZERO).await;
        assert_eq!(s.host.acts(), vec!["continue s1"]);
        assert_eq!(stored(&s).unwrap().state, AutoResumeState::Done);
        assert_eq!(s.host.last_state(), "done");
    }

    #[tokio::test]
    async fn a_due_row_waits_for_a_busy_session() {
        let s = scheduler(FakeHost::default());
        s.host.busy.lock().unwrap().push("s1".into());
        s.handle(refused(Some(RESET)), NOW).await;
        s.check(due(), Duration::ZERO).await;
        assert!(s.host.acts().is_empty());
        assert_eq!(stored(&s).unwrap().state, AutoResumeState::Armed);
    }

    #[tokio::test]
    async fn a_typed_turn_cancels_a_waiting_row_but_not_a_fired_one() {
        let s = scheduler(FakeHost::default());
        s.handle(refused(Some(RESET)), NOW).await;
        s.handle(
            AutoResumeEvent::TurnOpened {
                session: "s1".into(),
            },
            NOW + 1,
        )
        .await;
        assert!(stored(&s).is_none());
        assert_eq!(s.host.last_state(), "none");

        s.handle(refused(Some(RESET)), NOW).await;
        s.check(due(), Duration::ZERO).await;
        // The resume's own "continue" opens a turn too.
        s.handle(
            AutoResumeEvent::TurnOpened {
                session: "s1".into(),
            },
            due(),
        )
        .await;
        assert_eq!(stored(&s).unwrap().state, AutoResumeState::Done);
    }

    #[tokio::test]
    async fn a_closed_card_drops_its_row_and_its_keep_awake() {
        // A card's close takes its line's row whatever the row's state, and
        // lets go of the keep-awake it was holding. The closed segment's
        // ledger row is still there, which is why the close is its own event
        // rather than a fact the clock could read.
        let s = scheduler(FakeHost {
            keep_awake_on: true.into(),
            ..FakeHost::default()
        });
        s.handle(refused(Some(RESET)), NOW).await;
        s.ledger.mark_closed("s1").unwrap();
        s.check(NOW + 1, Duration::ZERO).await;
        assert!(
            stored(&s).is_some(),
            "a closed segment alone is not a close"
        );
        s.handle(
            AutoResumeEvent::LineClosed {
                session: "s1".into(),
            },
            NOW + 2,
        )
        .await;
        assert!(stored(&s).is_none());
        assert_eq!(s.host.last_state(), "none");
        let sent = s.host.keep_awake.lock().unwrap().clone();
        assert_eq!(sent.last().map(|k| k.on), Some(false));
        s.check(due(), Duration::ZERO).await;
        assert!(s.host.acts().is_empty(), "nothing fires for a closed card");
    }

    #[tokio::test]
    async fn a_resume_checked_past_the_late_window_is_marked_and_asked_not_fired() {
        // Whether Tug was closed or the Mac asleep, the first check after the
        // reset comes an hour late.
        let s = scheduler(FakeHost::default());
        s.handle(refused(Some(RESET)), NOW).await;
        s.check(due() + 3_600, Duration::ZERO).await;
        assert!(s.host.acts().is_empty());
        assert_eq!(stored(&s).unwrap().state, AutoResumeState::Missed);
        assert_eq!(s.host.last_state(), "missed");
    }

    #[tokio::test]
    async fn the_presses_move_the_offer_between_its_states() {
        let s = scheduler(FakeHost::default());
        s.handle(refused(Some(RESET)), NOW).await;
        let press = |press| AutoResumeEvent::Press {
            session: "s1".into(),
            press,
        };

        s.handle(press(AutoResumePress::Cancel), NOW + 1).await;
        assert_eq!(stored(&s).unwrap().state, AutoResumeState::Off);
        s.check(due(), Duration::ZERO).await;
        assert!(
            s.host.acts().is_empty(),
            "an Off row never fires on its own"
        );

        // Armed again before the reset: it counts down and fires.
        s.handle(press(AutoResumePress::Arm), NOW + 2).await;
        assert_eq!(stored(&s).unwrap().state, AutoResumeState::Armed);
        s.check(due() + 30, Duration::ZERO).await;
        assert_eq!(s.host.acts(), vec!["continue s1"]);

        s.handle(refused(Some(RESET + 10_000)), due() + 40).await;
        s.handle(press(AutoResumePress::Now), due() + 50).await;
        assert_eq!(s.host.acts(), vec!["continue s1", "continue s1"]);
        assert_eq!(stored(&s).unwrap().state, AutoResumeState::Done);
    }

    fn arc_stop(resets_at: Option<u64>) -> AutoResumeEvent {
        AutoResumeEvent::ArcLimitStopped {
            session: "s1".into(),
            project_dir: "/proj".into(),
            arc: "gpu-wedge".into(),
            resets_at,
            rate_limit_type: Some("five_hour".into()),
        }
    }

    /// A limit with no reset time, as Codex reports one, gives nothing to
    /// wait for: neither the refusal nor the arc's stop arms a resume, in
    /// either order, and nothing runs however long it is left.
    #[tokio::test]
    async fn an_arc_stopped_at_a_limit_with_no_reset_time_arms_nothing() {
        for stop_first in [false, true] {
            let s = scheduler(FakeHost::default());
            bound(&s);
            let mut events = vec![refused(None), arc_stop(None)];
            if stop_first {
                events.reverse();
            }
            for event in events {
                s.handle(event, NOW).await;
            }
            let row = stored(&s).unwrap();
            assert_eq!(row.kind, AutoResumeKind::Arc);
            assert_eq!(row.state, AutoResumeState::Off);
            s.check(due() + 1_000_000, Duration::ZERO).await;
            assert!(s.host.acts().is_empty(), "stop first: {stop_first}");
        }
    }

    fn bound(s: &AutoResumeScheduler<FakeHost>) {
        s.ledger
            .set_arc_binding("s1", Some(("arc-id", "gpu-wedge")))
            .unwrap();
    }

    #[tokio::test]
    async fn the_arcs_stop_after_the_refusal_makes_the_row_the_arcs() {
        let s = scheduler(FakeHost::default());
        bound(&s);
        s.handle(refused(Some(RESET)), NOW).await;
        assert_eq!(
            stored(&s).unwrap().kind,
            AutoResumeKind::Turn,
            "a refusal alone arms a turn row, whatever the card's binding"
        );
        s.handle(arc_stop(Some(RESET)), NOW + 2).await;
        let row = stored(&s).unwrap();
        assert_eq!(row.kind, AutoResumeKind::Arc);
        assert_eq!(row.arc_name.as_deref(), Some("gpu-wedge"));
        assert_eq!(row.state, AutoResumeState::Armed);
        assert_eq!(row.anchor, "msg-9", "the refusal's anchor is kept");
        assert_eq!(
            s.host.published.lock().unwrap().last().unwrap().1["kind"],
            "arc"
        );
        s.check(due(), Duration::ZERO).await;
        assert_eq!(s.host.acts(), vec!["resume gpu-wedge on s1"]);
    }

    #[tokio::test]
    async fn the_arcs_stop_before_the_refusal_makes_the_same_row() {
        let s = scheduler(FakeHost::default());
        bound(&s);
        s.handle(arc_stop(Some(RESET)), NOW).await;
        let row = stored(&s).expect("the stop arms the row itself");
        assert_eq!(row.kind, AutoResumeKind::Arc);
        assert_eq!(row.state, AutoResumeState::Armed);
        s.handle(refused(Some(RESET)), NOW + 2).await;
        let row = stored(&s).unwrap();
        assert_eq!(
            row.kind,
            AutoResumeKind::Arc,
            "the late refusal keeps the arc's row"
        );
        assert_eq!(row.arc_name.as_deref(), Some("gpu-wedge"));
        assert_eq!(row.state, AutoResumeState::Armed);
        assert_eq!(row.anchor, "msg-9");
        s.check(due(), Duration::ZERO).await;
        assert_eq!(s.host.acts(), vec!["resume gpu-wedge on s1"]);
    }

    #[tokio::test]
    async fn the_arcs_stop_keeps_a_row_the_user_turned_off() {
        let s = scheduler(FakeHost::default());
        s.handle(refused(Some(RESET)), NOW).await;
        let cancel = AutoResumeEvent::Press {
            session: "s1".into(),
            press: AutoResumePress::Cancel,
        };
        s.handle(cancel, NOW + 1).await;
        s.handle(arc_stop(Some(RESET)), NOW + 2).await;
        let row = stored(&s).unwrap();
        assert_eq!(row.kind, AutoResumeKind::Arc);
        assert_eq!(row.state, AutoResumeState::Off);
    }

    #[tokio::test]
    async fn a_refusal_on_an_arc_bound_card_outside_a_stage_keeps_its_turn_offer() {
        // No stage is running, so no arc stop comes: the row stays a turn's,
        // drawn under the notice, and no arc reading drops it.
        let s = scheduler(FakeHost {
            arc_picked_up: true,
            ..FakeHost::default()
        });
        bound(&s);
        s.handle(refused(Some(RESET)), NOW).await;
        s.check(NOW + 300, Duration::ZERO).await;
        let row = stored(&s).expect("the offer stays");
        assert_eq!(row.kind, AutoResumeKind::Turn);
        assert_eq!(row.arc_name, None);
        s.check(due(), Duration::ZERO).await;
        assert_eq!(s.host.acts(), vec!["continue s1"]);
    }

    #[tokio::test]
    async fn an_arc_resumed_by_hand_drops_its_row_at_the_next_reading() {
        // The row is the arc's only once the stop is in the arc's log, so
        // there is no gap to wait out: an arc no longer stopped at its limit
        // was picked up, and the row goes.
        let s = scheduler(FakeHost {
            arc_picked_up: true,
            ..FakeHost::default()
        });
        bound(&s);
        s.handle(refused(Some(RESET)), NOW).await;
        s.handle(arc_stop(Some(RESET)), NOW + 1).await;
        s.check(NOW + 2, Duration::ZERO).await;
        assert!(stored(&s).is_none());
        assert!(s.host.acts().is_empty());
    }

    #[test]
    fn the_anchor_is_the_refused_turns_msg_id() {
        assert_eq!(
            refusal_anchor(br#"{"type":"turn_complete","msg_id":"m-1"}"#),
            "m-1"
        );
        assert_eq!(refusal_anchor(b"not json"), "");
        let none: serde_json::Value = serde_json::from_slice(&auto_resume_payload(None)).unwrap();
        assert_eq!(none["state"], "none");
    }

    #[tokio::test]
    async fn a_refusal_whose_due_time_has_passed_arms_nothing() {
        // A resume refused again because the limit has not really reset
        // names a reset already behind it: it stops after the one try.
        let s = scheduler(FakeHost::default());
        s.handle(refused(Some(NOW - AUTO_RESUME_GRACE_SECS)), NOW)
            .await;
        assert_eq!(stored(&s).unwrap().state, AutoResumeState::Off);
        assert_eq!(s.host.last_state(), "off");
        s.check(NOW + 30, Duration::ZERO).await;
        assert!(s.host.acts().is_empty(), "nothing re-fires");
    }

    #[tokio::test]
    async fn a_refusal_for_the_reset_the_user_turned_off_keeps_it_off() {
        let s = scheduler(FakeHost::default());
        s.handle(refused(Some(RESET)), NOW).await;
        s.handle(
            AutoResumeEvent::Press {
                session: "s1".into(),
                press: AutoResumePress::Cancel,
            },
            NOW + 1,
        )
        .await;
        // A turn the user opened is refused again at the same limit: the
        // cancel answered the limit, so the offer stays off, drawn under the
        // new notice.
        s.handle(
            AutoResumeEvent::Refused {
                session: "s1".into(),
                resets_at: Some(RESET),
                rate_limit_type: Some("five_hour".into()),
                anchor: "msg-10".into(),
            },
            NOW + 5,
        )
        .await;
        let row = stored(&s).unwrap();
        assert_eq!(row.state, AutoResumeState::Off);
        assert_eq!(row.anchor, "msg-10");

        // A later reset is a new limit, and arms.
        s.handle(refused(Some(RESET + 18_000)), NOW + 10).await;
        assert_eq!(stored(&s).unwrap().state, AutoResumeState::Armed);
    }

    #[tokio::test]
    async fn auto_resume_pressed_on_a_reset_already_past_resumes_now() {
        let s = scheduler(FakeHost::default());
        s.handle(refused(Some(RESET)), NOW).await;
        let press = |press| AutoResumeEvent::Press {
            session: "s1".into(),
            press,
        };
        s.handle(press(AutoResumePress::Cancel), NOW + 1).await;
        s.handle(press(AutoResumePress::Arm), due() + 3_600).await;
        assert_eq!(s.host.acts(), vec!["continue s1"]);
        assert_eq!(stored(&s).unwrap().state, AutoResumeState::Done);
    }

    #[tokio::test]
    async fn a_refused_resume_goes_back_to_off_and_offers_resume_again() {
        let s = scheduler(FakeHost {
            refuse: true,
            ..FakeHost::default()
        });
        s.handle(refused(Some(RESET)), NOW).await;
        s.check(due(), Duration::ZERO).await;
        assert_eq!(s.host.acts(), vec!["continue s1"], "it was tried once");
        assert_eq!(stored(&s).unwrap().state, AutoResumeState::Off);
        assert_eq!(s.host.last_state(), "off");
        s.check(due() + 30, Duration::ZERO).await;
        assert_eq!(
            s.host.acts().len(),
            1,
            "an Off row never fires again on its own"
        );

        // The same for an arc whose resume will not bind.
        let arc = scheduler(FakeHost {
            refuse: true,
            ..FakeHost::default()
        });
        bound(&arc);
        arc.handle(refused(Some(RESET)), NOW).await;
        arc.handle(arc_stop(Some(RESET)), NOW).await;
        arc.check(due(), Duration::ZERO).await;
        assert_eq!(arc.host.acts(), vec!["resume gpu-wedge on s1"]);
        assert_eq!(stored(&arc).unwrap().state, AutoResumeState::Off);
    }

    // ── a relaunch: the row from the ledger file, read by a new process ─────

    /// A ledger file holding the row a refused turn armed before the
    /// relaunch, anchored on that turn's `msg_id`, as the live supervisor
    /// hands it over. The tugcast that armed it is gone when this returns.
    async fn ledger_armed_before_relaunch(dir: &std::path::Path) -> std::path::PathBuf {
        let path = dir.join("sessions.db");
        let ledger = Arc::new(
            SessionLedger::open_with_claude_home(&path, tugcore::claude_home::ClaudeHome::at(dir))
                .unwrap(),
        );
        ledger
            .record_spawn(
                tugcore::engine::Engine::default(),
                "s1",
                "ws",
                "/proj",
                "card-1",
                0,
                "line-1",
                None,
            )
            .unwrap();
        let before = AutoResumeScheduler {
            host: FakeHost::default(),
            ledger,
            keep_awake_sent: parking_lot::Mutex::new(None),
        };
        let refused_turn = br#"{"type":"turn_complete","msg_id":"msg_limit","result":"success","usage_limit":{"resets_at":1793074200,"rate_limit_type":"five_hour"}}"#;
        let limit = crate::feeds::agent_supervisor::turn_usage_limit(refused_turn).unwrap();
        before
            .handle(
                AutoResumeEvent::Refused {
                    session: "s1".into(),
                    resets_at: limit.resets_at,
                    rate_limit_type: limit.rate_limit_type,
                    anchor: refusal_anchor(refused_turn),
                },
                NOW,
            )
            .await;
        path
    }

    fn reopened(dir: &std::path::Path, path: &std::path::Path) -> AutoResumeScheduler<FakeHost> {
        let ledger = Arc::new(
            SessionLedger::open_with_claude_home(path, tugcore::claude_home::ClaudeHome::at(dir))
                .unwrap(),
        );
        let host = FakeHost::default();
        host.live.lock().unwrap().push("s1".into());
        AutoResumeScheduler {
            host,
            ledger,
            keep_awake_sent: parking_lot::Mutex::new(None),
        }
    }

    #[tokio::test]
    async fn a_relaunch_reads_the_row_back_with_the_refused_turns_anchor() {
        let dir = tempfile::tempdir().unwrap();
        let path = ledger_armed_before_relaunch(dir.path()).await;
        let s = reopened(dir.path(), &path);
        let row = stored(&s).expect("the row outlives the process");
        assert_eq!(row.state, AutoResumeState::Armed);
        assert_eq!(row.resets_at, Some(RESET));
        assert_eq!(row.anchor, "msg_limit");
        // What a card opened after the relaunch is sent: the offer anchored
        // on the message the replayed notice is keyed on.
        let replay: serde_json::Value =
            serde_json::from_slice(&auto_resume_payload(Some(&row))).unwrap();
        assert_eq!(replay["anchor"], "msg_limit");
        assert_eq!(replay["state"], "armed");
        assert_eq!(s.next_deadline(NOW), Some(due()));

        s.check(due() + 30, Duration::ZERO).await;
        assert_eq!(s.host.acts(), vec!["continue s1"]);
        assert_eq!(stored(&s).unwrap().state, AutoResumeState::Done);
    }

    #[tokio::test]
    async fn a_relaunch_past_the_late_window_asks_and_fires_nothing() {
        let dir = tempfile::tempdir().unwrap();
        let path = ledger_armed_before_relaunch(dir.path()).await;
        let s = reopened(dir.path(), &path);
        s.check(due() + AUTO_RESUME_LATE_SECS + 1, Duration::ZERO)
            .await;
        assert!(s.host.acts().is_empty());
        let row = stored(&s).unwrap();
        assert_eq!(row.state, AutoResumeState::Missed);
        assert_eq!(
            row.anchor, "msg_limit",
            "the Missed offer finds its notice too"
        );
        assert_eq!(s.host.last_state(), "missed");
    }

    // ── events in place of a clock ──────────────────────────────────────────

    #[test]
    fn the_deadline_is_the_nearest_armed_rows_due_time() {
        let later = AutoResumeRow {
            line_id: "line-2".into(),
            resets_at: Some(RESET + 3_600),
            ..row(AutoResumeState::Armed)
        };
        let rows = [later, row(AutoResumeState::Armed)];
        assert_eq!(next_deadline(&rows, NOW), Some(due()));
    }

    #[test]
    fn a_due_row_still_waiting_is_timed_to_the_edge_of_its_late_window() {
        // Due, but its session is busy: the next moment its decision changes
        // on its own is where it turns Missed, which also lets go of
        // keep-awake.
        let rows = [row(AutoResumeState::Armed)];
        assert_eq!(
            next_deadline(&rows, due() + 5),
            Some(due() + AUTO_RESUME_LATE_SECS + 1)
        );
    }

    #[test]
    fn nothing_is_timed_without_an_armed_row() {
        let rows = [
            row(AutoResumeState::Off),
            row(AutoResumeState::Missed),
            row(AutoResumeState::Done),
        ];
        assert_eq!(next_deadline(&rows, NOW), None);
        assert_eq!(next_deadline(&[], NOW), None);
        // Past its late window an armed row is not timed again: the next
        // evaluation marks it, and a deadline in the past would spin.
        let stale = [row(AutoResumeState::Armed)];
        assert_eq!(
            next_deadline(&stale, due() + AUTO_RESUME_LATE_SECS + 1),
            None
        );
    }

    #[test]
    fn a_session_reaching_live_is_read_off_its_state_frame() {
        assert_eq!(
            session_ready(br#"{"tug_session_id":"s1","state":"live","detail":null}"#),
            Some("s1".to_owned())
        );
        assert_eq!(
            session_ready(br#"{"tug_session_id":"s1","state":"spawning"}"#),
            None
        );
        assert_eq!(session_ready(b"not json"), None);
    }

    #[test]
    fn only_the_events_that_change_a_rows_facts_evaluate_every_row() {
        let session = || "s1".to_owned();
        assert!(AutoResumeEvent::Woke.evaluates());
        assert!(AutoResumeEvent::SessionReady { session: session() }.evaluates());
        assert!(AutoResumeEvent::TurnEnded { session: session() }.evaluates());
        assert!(AutoResumeEvent::ArcLogChanged.evaluates());
        assert!(!AutoResumeEvent::SettingsChanged.evaluates());
        assert!(!AutoResumeEvent::TurnOpened { session: session() }.evaluates());
    }

    #[tokio::test]
    async fn a_settings_change_reaches_keep_awake_at_once() {
        let s = scheduler(FakeHost {
            keep_awake_on: true.into(),
            ..FakeHost::default()
        });
        s.handle(refused(Some(RESET)), NOW).await;
        assert_eq!(
            s.host.keep_awake.lock().unwrap().last().map(|k| k.on),
            Some(true)
        );
        // The user turns keep-awake off: the app hears it on the change, not
        // at some later evaluation.
        s.host.keep_awake_on.store(false, Ordering::Relaxed);
        s.handle(AutoResumeEvent::SettingsChanged, NOW + 1).await;
        assert_eq!(
            s.host.keep_awake.lock().unwrap().last().map(|k| k.on),
            Some(false)
        );
        assert!(s.host.acts().is_empty(), "a settings change fires nothing");
    }

    // ── keep-awake ──────────────────────────────────────────────────────────

    #[test]
    fn the_battery_floor_reads_its_stored_words_and_defaults_to_twenty() {
        assert_eq!(parse_battery_floor(Some("never")), None);
        assert_eq!(parse_battery_floor(Some("10")), Some(10));
        assert_eq!(parse_battery_floor(Some("5")), Some(5));
        assert_eq!(parse_battery_floor(Some("20")), Some(20));
        assert_eq!(parse_battery_floor(Some("bogus")), Some(20));
        assert_eq!(parse_battery_floor(None), Some(20));
    }

    #[test]
    fn keep_awake_is_wanted_only_with_the_setting_on_and_a_row_armed() {
        let armed = [row(AutoResumeState::Armed)];
        let waiting = [row(AutoResumeState::Off), row(AutoResumeState::Done)];
        assert!(keep_awake_wanted(&armed, true));
        assert!(!keep_awake_wanted(&armed, false));
        assert!(!keep_awake_wanted(&waiting, true));
        assert!(!keep_awake_wanted(&[], true));
    }

    #[test]
    fn only_an_armed_offer_says_the_mac_may_sleep() {
        let read = |state, low| -> serde_json::Value {
            serde_json::from_slice(&auto_resume_payload_with(Some(&row(state)), low)).unwrap()
        };
        assert_eq!(
            read(AutoResumeState::Armed, Some(20))["mac_may_sleep_below"],
            20
        );
        assert!(read(AutoResumeState::Armed, None)["mac_may_sleep_below"].is_null());
        assert!(read(AutoResumeState::Off, Some(20))["mac_may_sleep_below"].is_null());
    }

    #[tokio::test]
    async fn the_app_is_told_to_keep_awake_while_a_row_is_armed_and_only_on_a_change() {
        let s = scheduler(FakeHost {
            keep_awake_on: true.into(),
            ..FakeHost::default()
        });
        s.check(NOW, Duration::ZERO).await;
        s.handle(refused(Some(RESET)), NOW).await;
        s.check(NOW, Duration::ZERO).await;
        s.handle(
            AutoResumeEvent::Press {
                session: "s1".into(),
                press: AutoResumePress::Cancel,
            },
            NOW,
        )
        .await;
        let off = KeepAwake {
            on: false,
            battery_floor: Some(10),
        };
        let on = KeepAwake { on: true, ..off };
        assert_eq!(*s.host.keep_awake.lock().unwrap(), vec![off, on, off]);
    }

    #[tokio::test]
    async fn an_app_not_yet_attached_is_told_on_a_later_sync() {
        let s = scheduler(FakeHost {
            keep_awake_on: true.into(),
            no_app: true,
            ..FakeHost::default()
        });
        s.handle(refused(Some(RESET)), NOW).await;
        assert_eq!(*s.keep_awake_sent.lock(), None, "nothing heard it");
    }

    #[tokio::test]
    async fn a_low_battery_report_republishes_each_armed_offer_with_its_floor() {
        let s = scheduler(FakeHost::default());
        s.handle(refused(Some(RESET)), NOW).await;
        s.handle(
            AutoResumeEvent::Power {
                low_battery_floor: Some(20),
                has_battery: Some(true),
            },
            NOW,
        )
        .await;
        assert_eq!(s.host.acts(), vec!["has_battery true".to_owned()]);
        let published = s.host.published.lock().unwrap().clone();
        let (session, payload) = published.last().unwrap();
        assert_eq!(session, "s1");
        assert_eq!(payload["state"], "armed");
        assert_eq!(payload["mac_may_sleep_below"], 20);
        s.handle(
            AutoResumeEvent::Power {
                low_battery_floor: None,
                has_battery: None,
            },
            NOW,
        )
        .await;
        let published = s.host.published.lock().unwrap().clone();
        assert!(published.last().unwrap().1["mac_may_sleep_below"].is_null());
    }

    #[test]
    fn kind_and_state_round_trip_through_their_stored_words() {
        for kind in [AutoResumeKind::Turn, AutoResumeKind::Arc] {
            assert_eq!(AutoResumeKind::parse(kind.as_str()), Some(kind));
        }
        for state in [
            AutoResumeState::Armed,
            AutoResumeState::Off,
            AutoResumeState::Missed,
            AutoResumeState::Done,
        ] {
            assert_eq!(AutoResumeState::parse(state.as_str()), Some(state));
        }
        assert_eq!(AutoResumeState::parse("nope"), None);
    }
}
