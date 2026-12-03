//! Auto-resume after a usage limit: the row a refused turn arms, and the pure
//! decision the scheduler reads it with.
//!
//! A turn refused at a Claude usage limit carries the time the limit resets.
//! When auto-resume is on, the refusal arms one row in `sessions.db`'s
//! `auto_resumes` table, keyed by the session's line so it survives a
//! rotation and a relaunch. Every check reads each row against the wall
//! clock through [`auto_resume_action`], which is pure, so the timing rules
//! are tested here without a clock, a ledger or a session.
//!
//! The wall clock is the clock on purpose. The clock behind tokio's timers
//! stops while macOS sleeps, so a timer armed for the reset would fire late
//! after a sleep; comparing `now` against the reset fires on the first check
//! after waking instead. A reset that passed while the Mac slept with Tug
//! running is therefore fired on wake, and only one that passed before this
//! tugcast started is asked about (`Missed`).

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

/// The tugbank domain and key of **Auto-resume after a usage limit**. Absent,
/// wrongly typed and unreadable all read as on: the setting is on by default.
pub const AUTO_RESUME_DOMAIN: &str = "dev.tugapp.autoresume";
pub const AUTO_RESUME_ENABLED_KEY: &str = "enabled";

/// How often every row is read against the wall clock.
pub const AUTO_RESUME_CHECK: Duration = Duration::from_secs(30);

/// The gap between two resumes that fall due on one check. The limit is the
/// account's, so a burst of resumes would spend the fresh window at once.
pub const AUTO_RESUME_STAGGER: Duration = Duration::from_secs(5);

/// How long after arming an arc row its arc may not yet show the limit. The
/// arc runner writes the arc's `usage limit` stop on the sweep the refused
/// turn's end wakes, which is moments after the refusal arms the row here; a
/// check in that gap must not read the arc as picked up already.
pub const AUTO_RESUME_ARC_SETTLE_SECS: u64 = 120;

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
    /// refusal, or the refusal named no reset time.
    Off,
    /// The reset passed while Tug was not running; the offer asks.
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
    /// The reset passed before this tugcast started: ask rather than fire.
    MarkMissed,
    /// The row is over: remove it.
    Drop,
}

/// Decide a row against the wall clock. `now` and `boot_at` are epoch
/// seconds; `boot_at` is when this tugcast started.
///
/// A closed line or a cancelling act drops the row whatever its state, since
/// the offer it backs no longer applies. Only an armed row moves on its own:
/// once due, it is marked missed when its due time fell before this tugcast
/// started, and otherwise fires as soon as the session is live and idle.
pub fn auto_resume_action(
    row: &AutoResumeRow,
    facts: &AutoResumeFacts,
    now: u64,
    boot_at: u64,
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
    // Missed means the reset passed while Tug was not running to see it: due
    // before this tugcast started, on a row armed before it started too. A
    // row armed again after boot over a reset already past is the user asking
    // for the resume, and fires.
    if due < boot_at && row.armed_at < boot_at {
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
    /// Send a plain session its "continue".
    fn send_continue(&self, session: &str) -> impl Future<Output = ()> + Send;
    /// Resume an arc on its bound session.
    fn resume_arc(
        &self,
        session: &str,
        project_dir: &str,
        arc: &str,
    ) -> impl Future<Output = ()> + Send;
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
    /// When this tugcast started, in epoch seconds.
    pub boot_at: u64,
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
            AutoResumeEvent::Power {
                low_battery_floor,
                has_battery,
            } => {
                if let Some(has_battery) = has_battery {
                    self.host.record_has_battery(has_battery);
                }
                self.power(low_battery_floor);
            }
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
    /// every sync, so a change to it reaches the app by the next check.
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

    /// A refusal arms the line's row, replacing any earlier one: Armed when
    /// the setting is on and the refusal named a reset, Off otherwise.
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
        let state = if resets_at.is_some() && self.host.enabled() {
            AutoResumeState::Armed
        } else {
            AutoResumeState::Off
        };
        let row = AutoResumeRow {
            line_id: String::new(),
            session_id: session.to_owned(),
            kind: if owner.arc_name.is_some() {
                AutoResumeKind::Arc
            } else {
                AutoResumeKind::Turn
            },
            arc_name: owner.arc_name,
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

    async fn press(&self, session: &str, press: AutoResumePress, now: u64) {
        let Some(row) = self.ledger.auto_resume_for_session(session).ok().flatten() else {
            // Nothing to press: say so, so a stale offer clears.
            self.publish(session, None);
            return;
        };
        match press {
            AutoResumePress::Cancel => self.move_to(&row, session, AutoResumeState::Off, now),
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
    /// opens does not read as the user's cancelling act.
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
        match (row.kind, row.arc_name.as_deref()) {
            (AutoResumeKind::Arc, Some(arc)) => {
                self.host.resume_arc(&target, &row.project_dir, arc).await;
            }
            _ => self.host.send_continue(&target).await,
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
                    now >= row.armed_at.saturating_add(AUTO_RESUME_ARC_SETTLE_SECS)
                        && !self.host.arc_waiting_on_limit(&row.project_dir, arc).await
                }
                _ => false,
            };
            let facts = AutoResumeFacts {
                line_open: self.ledger.get(&target).ok().flatten().is_some(),
                live,
                busy,
                cancelled,
            };
            match auto_resume_action(&row, &facts, now, self.boot_at) {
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
}

/// The scheduler's loop: a check at once — which is where a reset missed
/// while Tug was not running is marked — then one on every tick of the
/// clock, and an event whenever one arrives.
pub(crate) async fn run_auto_resume<H: AutoResumeHost>(
    scheduler: AutoResumeScheduler<H>,
    mut events: mpsc::Receiver<AutoResumeEvent>,
    cancel: CancellationToken,
) {
    let mut clock = tokio::time::interval(AUTO_RESUME_CHECK);
    clock.set_missed_tick_behavior(tokio::time::MissedTickBehavior::Delay);
    loop {
        tokio::select! {
            () = cancel.cancelled() => break,
            event = events.recv() => match event {
                Some(event) => scheduler.handle(event, now_secs()).await,
                None => break,
            },
            _ = clock.tick() => scheduler.check(now_secs(), AUTO_RESUME_STAGGER).await,
        }
    }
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

    async fn send_continue(&self, session: &str) {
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
        self.supervisor
            .dispatch_one(Frame::new(
                FeedId::CODE_INPUT,
                crate::feeds::base_motion::user_message_payload(
                    session,
                    AUTO_RESUME_PROMPT,
                    &submission_id,
                ),
            ))
            .await;
        self.supervisor
            .sessions_recorder
            .record_wheel_prompt(session, AUTO_RESUME_PROMPT);
    }

    async fn resume_arc(&self, session: &str, project_dir: &str, arc: &str) {
        self.supervisor
            .auto_resume_arc(session, project_dir, arc)
            .await;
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
    const BOOT: u64 = RESET - 3_600;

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
            auto_resume_action(&r, &ready(), due(), BOOT),
            AutoResumeAction::Fire
        );
    }

    #[test]
    fn an_armed_row_waits_until_the_grace_after_its_reset() {
        let r = row(AutoResumeState::Armed);
        assert_eq!(
            auto_resume_action(&r, &ready(), RESET - 1, BOOT),
            AutoResumeAction::Wait
        );
        assert_eq!(
            auto_resume_action(&r, &ready(), due() - 1, BOOT),
            AutoResumeAction::Wait
        );
    }

    #[test]
    fn a_reset_that_passed_before_tugcast_started_is_missed() {
        let r = row(AutoResumeState::Armed);
        let boot = due() + 1;
        assert_eq!(
            auto_resume_action(&r, &ready(), boot + 30, boot),
            AutoResumeAction::MarkMissed
        );
    }

    #[test]
    fn a_reset_that_passed_while_the_mac_slept_with_tug_running_fires_on_wake() {
        // Tug started before the reset and the first check after it comes
        // hours late, as a sleep makes it: that fires, it does not ask.
        let r = row(AutoResumeState::Armed);
        assert_eq!(
            auto_resume_action(&r, &ready(), due() + 6 * 3_600, BOOT),
            AutoResumeAction::Fire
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
        assert_eq!(
            auto_resume_action(&r, &down, due(), BOOT),
            AutoResumeAction::Wait
        );
        assert_eq!(
            auto_resume_action(&r, &busy, due(), BOOT),
            AutoResumeAction::Wait
        );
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
                auto_resume_action(&row(state), &cancelled, due(), BOOT),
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
            auto_resume_action(&row(AutoResumeState::Armed), &closed, RESET - 10, BOOT),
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
                auto_resume_action(&row(state), &ready(), due() + 10, BOOT),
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
            auto_resume_action(&r, &ready(), due(), BOOT),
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
        acts: std::sync::Mutex<Vec<String>>,
        published: std::sync::Mutex<Vec<(String, serde_json::Value)>>,
        /// The keep-awake setting, and whether the app is attached to hear it.
        keep_awake_on: bool,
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
        async fn send_continue(&self, session: &str) {
            self.acts
                .lock()
                .unwrap()
                .push(format!("continue {session}"));
        }
        async fn resume_arc(&self, session: &str, _project_dir: &str, arc: &str) {
            self.acts
                .lock()
                .unwrap()
                .push(format!("resume {arc} on {session}"));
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
            (self.keep_awake_on, Some(10))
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
            .record_spawn("s1", "ws", "/proj", "card-1", 0, "line-1", None)
            .unwrap();
        host.live.lock().unwrap().push("s1".into());
        AutoResumeScheduler {
            host,
            ledger,
            boot_at: BOOT,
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
            keep_awake_on: true,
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
    async fn a_reset_missed_before_boot_is_marked_and_asked_not_fired() {
        let mut s = scheduler(FakeHost::default());
        s.handle(refused(Some(RESET)), NOW).await;
        // This tugcast started after the reset had come and gone.
        s.boot_at = due() + 3_600;
        s.check(s.boot_at + 5, Duration::ZERO).await;
        assert!(s.host.acts().is_empty());
        assert_eq!(stored(&s).unwrap().state, AutoResumeState::Missed);
        assert_eq!(s.host.last_state(), "missed");
    }

    #[tokio::test]
    async fn the_presses_move_the_offer_between_its_states() {
        let mut s = scheduler(FakeHost::default());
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

        // Armed again after a boot that came after the reset: the user asked
        // for it, so it fires rather than being marked missed.
        s.boot_at = due() + 10;
        s.handle(press(AutoResumePress::Arm), due() + 20).await;
        assert_eq!(stored(&s).unwrap().state, AutoResumeState::Armed);
        s.check(due() + 30, Duration::ZERO).await;
        assert_eq!(s.host.acts(), vec!["continue s1"]);

        s.handle(refused(Some(RESET + 10_000)), due() + 40).await;
        s.handle(press(AutoResumePress::Now), due() + 50).await;
        assert_eq!(s.host.acts(), vec!["continue s1", "continue s1"]);
        assert_eq!(stored(&s).unwrap().state, AutoResumeState::Done);
    }

    #[tokio::test]
    async fn an_arc_row_resumes_its_arc_and_drops_once_the_arc_is_picked_up() {
        let s = scheduler(FakeHost::default());
        s.ledger
            .set_arc_binding("s1", Some(("arc-id", "gpu-wedge")))
            .unwrap();
        s.handle(refused(Some(RESET)), NOW).await;
        let row = stored(&s).unwrap();
        assert_eq!(row.kind, AutoResumeKind::Arc);
        assert_eq!(row.arc_name.as_deref(), Some("gpu-wedge"));
        s.check(due(), Duration::ZERO).await;
        assert_eq!(s.host.acts(), vec!["resume gpu-wedge on s1"]);

        // An arc resumed by hand before its reset: past the settle, the arc
        // no longer waits on the limit, and the row goes.
        let by_hand = scheduler(FakeHost {
            arc_picked_up: true,
            ..FakeHost::default()
        });
        by_hand
            .ledger
            .set_arc_binding("s1", Some(("arc-id", "gpu-wedge")))
            .unwrap();
        by_hand.handle(refused(Some(RESET)), NOW).await;
        by_hand.check(NOW + 1, Duration::ZERO).await;
        assert!(
            stored(&by_hand).is_some(),
            "the stop may not be written yet"
        );
        by_hand
            .check(NOW + AUTO_RESUME_ARC_SETTLE_SECS, Duration::ZERO)
            .await;
        assert!(stored(&by_hand).is_none());
        assert!(by_hand.host.acts().is_empty());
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

    #[test]
    fn a_row_armed_after_boot_over_a_past_reset_fires_rather_than_asks() {
        let r = AutoResumeRow {
            armed_at: BOOT + 10,
            ..row(AutoResumeState::Armed)
        };
        let boot = due() + 1;
        let rearmed = AutoResumeRow {
            armed_at: boot + 5,
            ..r
        };
        assert_eq!(
            auto_resume_action(&rearmed, &ready(), boot + 30, boot),
            AutoResumeAction::Fire
        );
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
            keep_awake_on: true,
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
            keep_awake_on: true,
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
