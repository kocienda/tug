//! The wheel — the layer that seats a claude session under a card.
//!
//! tugcast can retire the claude session seated under a card and seat a fresh
//! one — on a chosen model, with a chosen opening prompt — while the card, its
//! transcript, its callsign, and its durable ink all stay exactly where they
//! were. That act is a **rotation**, and this module is where it lives.
//!
//! The arc run was its first and for a long time its only client, which is why
//! the act used to be a private function in the arc's runner. It is not the
//! arc's: the arc *decides* which stage runs next and this *performs* the
//! seating, and the two halves have different reasons to change.
//! `arc.rs` keeps every decision it makes; the runner keeps its re-read
//! guard, its in-flight bookkeeping, and everything it records.
//!
//! The wheel borrows a [`AgentSupervisor`] rather than owning one: it needs
//! that supervisor's per-session ledger, its spawn queue, and its dispatcher,
//! and a wheel that owned them would be a second supervisor.

use parking_lot::Mutex as SyncMutex;
use std::collections::{HashMap, HashSet};
use std::path::Path;
use std::sync::Arc;
use tugcore::instance::Paths;

use tokio::sync::mpsc;
use tokio_util::sync::CancellationToken;
use tracing::{info, warn};
use tugarc_core::arc::ArcStopReason;
use tugcast_core::protocol::{Frame, TugSessionId};

use crate::feeds::agent_supervisor::{AgentSupervisor, QueuePush, SpawnState, code_input_frame};

pub mod prompt;

/// What a rotation carries — everything the frames are composed from, and
/// nothing a model wrote.
///
/// # The invariant floor
///
/// A rotation is defined as much by what it *cannot* change as by what it
/// carries, and the floor is written here as absence rather than as prose.
/// Three kinds of thing pass through a rotation:
///
/// - **Invariants** — the card, the tug session id, the transcript and its
///   durable ink, the lineage chain, and the user's own model to return to.
///   None of them is a field, so nothing a caller writes can address them. The
///   rotated session keeps its callsign, its name, and its ink — a rotation is
///   not a fork — and the lineage follows from the provenance edge
///   `agent_bridge.rs` writes (`set_fork_provenance(…, None)`), which the
///   wheel never calls and cannot parameterize; the
///   model to return to is `LedgerEntry::deck_model`, which only a WebSocket
///   client's own `model_change` ever writes.
/// - **Parameters** — the model, the effort, the prompt, the stage label, the
///   arc, and the divider facts an arc supplies. Those are the fields below.
/// - **Always dropped** — the retiring claude's context. A rotation is a fresh
///   claude session by definition; carrying context across one is `/compact`'s
///   job, not the wheel's.
///
/// `session` names *which card rotates*. It is never a parameter of what the
/// card rotates *into*.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct RotationRequest {
    /// The card's tug session id — the session that rotates.
    session: TugSessionId,
    /// The stage's opening prompt. Composed from documents, never a caller's
    /// sentence, when the caller is an arc.
    prompt: String,
    /// The stage label — free text. `devise` / `review` / `implement` are the
    /// arc's three, and the divider renders whatever it is given.
    stage: String,
    /// The model this stage runs on. `None` is the account default, which
    /// sends no `model_change` frame at all.
    model: Option<String>,
    /// The reasoning effort this stage runs at. `None` leaves it as it is.
    /// It rides the `session_command`, so tugcode applies it before the spawn
    /// rather than respawning behind one.
    effort: Option<String>,
    /// The arc driving this rotation — today an arc name, reaching tugcode as
    /// `arc` and the child as `TUG_ARC`.
    arc: Option<String>,
    /// The document the arc opened on, repo-relative.
    document: Option<String>,
    /// The plan the stage drives, once one exists.
    plan: Option<String>,
    /// The inclusive step range a *continued* implement stage walks, `N-M`.
    /// `None` on every other stage, which is what tells the transcript's
    /// divider a continued stage from a first one.
    steps: Option<String>,
    /// The harness's own autocompact line, as a percent of the window, for the
    /// stage's claude to spawn under. `None` on every stage but implement,
    /// which leaves the harness at its default.
    autocompact_pct: Option<u32>,
}

impl RotationRequest {
    /// A rotation of `session`, opening on `prompt`, labelled `stage`.
    ///
    /// Everything else is optional and set through the builders below. There
    /// is no constructor that takes more, because there is nothing more a
    /// rotation is allowed to name.
    pub fn new(session: TugSessionId, prompt: impl Into<String>, stage: impl Into<String>) -> Self {
        Self {
            session,
            prompt: prompt.into(),
            stage: stage.into(),
            model: None,
            effort: None,
            arc: None,
            document: None,
            plan: None,
            steps: None,
            autocompact_pct: None,
        }
    }

    /// The model to seat the fresh session on. Unset is the account default.
    pub fn model(mut self, model: Option<String>) -> Self {
        self.model = model;
        self
    }

    /// The reasoning effort to seat the fresh session at.
    pub fn effort(mut self, effort: Option<String>) -> Self {
        self.effort = effort;
        self
    }

    /// The arc this rotation belongs to — an arc name today.
    pub fn arc(mut self, arc: Option<String>) -> Self {
        self.arc = arc;
        self
    }

    /// The document the arc opened on.
    pub fn document(mut self, document: Option<String>) -> Self {
        self.document = document;
        self
    }

    /// The plan the stage drives.
    pub fn plan(mut self, plan: Option<String>) -> Self {
        self.plan = plan;
        self
    }

    /// The step range a continued implement stage walks.
    pub fn steps(mut self, steps: Option<String>) -> Self {
        self.steps = steps;
        self
    }

    /// The harness's autocompact line for the stage's claude, a percent.
    pub fn autocompact_pct(mut self, pct: Option<u32>) -> Self {
        self.autocompact_pct = pct;
        self
    }
}

/// How a rotation's frames reached the card.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Delivery {
    /// Sent on a live tugcode's stdin.
    Sent,
    /// Queued behind a spawn in flight; the promotion drains them in order.
    Queued,
}

/// Why a rotation could not happen.
///
/// Returned rather than logged: a client stops with this as the recorded
/// reason, so a rotation that cannot happen is visible on the card instead of
/// leaving its caller waiting forever ([L31]).
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Refusal {
    /// No ledger entry for the session — the card is gone.
    UnknownSession,
    /// The session has no claude running to rotate.
    Idle,
    Errored,
    Closed,
    /// The spawn-window queue was already full of user input.
    QueueOverflow,
    /// `Live` with no stdin sender installed.
    NoInputTx,
    /// The stdin channel closed under the send.
    SendFailed,
    /// The card is already running an arc, and a card runs at most one.
    /// Two schedulers driving one card can interleave, and refusing
    /// is the one behavior that cannot.
    ArcRunning,
}

impl Refusal {
    /// The word recorded in `arc-stop`'s note and shown on the card.
    pub fn reason(&self) -> &'static str {
        match self {
            Refusal::UnknownSession => "session gone",
            Refusal::Idle => "session idle",
            Refusal::Errored => "session errored",
            Refusal::Closed => "session closed",
            Refusal::QueueOverflow => "spawn queue full",
            Refusal::NoInputTx => "no stdin",
            Refusal::SendFailed => "stdin closed",
            Refusal::ArcRunning => "arc running",
        }
    }

    /// The stop this refusal becomes when it ends an arc.
    ///
    /// A total mapping rather than a bijection: `UnknownSession` already
    /// answers "session gone", which is `ArcStopReason::SessionGone`'s word, so
    /// it maps onto that rather than growing a duplicate.
    pub fn stop_reason(&self) -> ArcStopReason {
        match self {
            Refusal::UnknownSession => ArcStopReason::SessionGone,
            Refusal::Idle => ArcStopReason::SessionIdle,
            Refusal::Errored => ArcStopReason::SessionErrored,
            Refusal::Closed => ArcStopReason::SessionClosed,
            Refusal::QueueOverflow => ArcStopReason::SpawnQueueFull,
            Refusal::NoInputTx => ArcStopReason::NoStdin,
            Refusal::SendFailed => ArcStopReason::StdinClosed,
            Refusal::ArcRunning => ArcStopReason::ArcRunning,
        }
    }
}

/// The wheel's own state: what a card has been promised, and what it is
/// owed back.
///
/// The parked rotations are in memory and are dropped by a tugcast restart, on
/// purpose: a parked rotation is a promise about the end of a turn that is in
/// flight *right now*, and a restart ends that turn by killing the claude
/// running it, so a request that survived would fire into a session that never
/// finished the work it was scheduled behind.
///
/// The **hand-backs are not like that**, and used to be treated as though they
/// were. A hand-back is a debt about the card's *model*, and the model outlives
/// every turn: tugcode records the selector on its manager and reuses it for
/// every later spawn, so a card whose arcless rotation named a model stays
/// on that model — through the user's own `/new`, and forever — unless the
/// restore goes out. Dropping the arming on restart left the card pinned with
/// nothing left to un-pin it. So the armed set is mirrored into the session
/// ledger, and [`WheelState::attach_ledger`] reads it back at startup.
#[derive(Default)]
pub struct WheelState {
    /// At most one rotation per tug session id. A second request replaces the
    /// first — the natural reading of a caller changing its mind mid-turn.
    pending: SyncMutex<HashMap<String, RotationRequest>>,
    /// Tug session ids owed a hand-back: an arcless rotation onto a named
    /// model pins the card there permanently unless somebody restores the
    /// deck's own selector, and no arc's ending will.
    ///
    /// The fast copy. `sessions.hand_back_owed` is the durable one; the two
    /// move together in [`Self::arm_hand_back`] and [`Self::take_hand_back`].
    hand_backs: SyncMutex<HashSet<String>>,
    /// Where the armed set is written down so a restart cannot lose it.
    ///
    /// Optional because a `WheelState::default()` is a perfectly good wheel
    /// for a test that never restarts, and refusing to build one without a
    /// ledger would put a database behind every rotation unit test. Attached
    /// once, at startup, by [`Self::attach_ledger`].
    ledger: SyncMutex<Option<Arc<crate::session_ledger::SessionLedger>>>,
    /// The arc runner's per-arc memory, held here so a stop performed from
    /// outside the runner — the CONTROL-frame user stop — evicts the entry
    /// the runner wrote ([P11]). The runner reads and writes it on every
    /// sweep; every other holder only ever evicts.
    pub(crate) arc_memory: crate::feeds::arc_runner::ArcMemory,
}

impl WheelState {
    /// Park `request` against its session. `true` means it replaced one.
    pub fn park(&self, request: RotationRequest) -> bool {
        let key = request.session.as_str().to_string();
        self.pending.lock().insert(key, request).is_some()
    }

    /// Withdraw a session's pending rotation. `true` means there was one.
    pub fn withdraw(&self, session_id: &str) -> bool {
        self.pending.lock().remove(session_id).is_some()
    }

    /// Take a session's pending rotation, leaving nothing behind.
    pub fn take(&self, session_id: &str) -> Option<RotationRequest> {
        self.pending.lock().remove(session_id)
    }

    /// Owe `session_id` a hand-back at its next turn's end. Arming twice is
    /// arming once: the card is handed back after the last stage, not once per
    /// stage.
    pub fn arm_hand_back(&self, session_id: &str) {
        self.hand_backs.lock().insert(session_id.to_owned());
        self.write_hand_back(session_id, true);
    }

    /// Take the hand-back a session is owed. `true` means one was owed.
    pub fn take_hand_back(&self, session_id: &str) -> bool {
        let owed = self.hand_backs.lock().remove(session_id);
        if owed {
            self.write_hand_back(session_id, false);
        }
        owed
    }

    /// Attach the ledger the armed set is mirrored into, and refill the set
    /// from what a previous process left there.
    ///
    /// Called once at startup, before the first turn can end. A debt read back
    /// here is settled the ordinary way — at the session's next turn end — so
    /// nothing about the restore is a special case downstream.
    pub fn attach_ledger(&self, ledger: Arc<crate::session_ledger::SessionLedger>) {
        let owed = ledger.sessions_owed_hand_back().unwrap_or_default();
        *self.ledger.lock() = Some(ledger);
        if owed.is_empty() {
            return;
        }
        info!(
            sessions = owed.len(),
            "wheel restored armed hand-backs across a restart",
        );
        let mut hand_backs = self.hand_backs.lock();
        hand_backs.extend(owed);
    }

    /// Mirror one arming into the ledger. Best-effort and loud: the in-memory
    /// set is what this process reads, so a failed write costs the *next*
    /// process the debt and costs this one nothing.
    fn write_hand_back(&self, session_id: &str, owed: bool) {
        let ledger = self.ledger.lock().clone();
        let Some(ledger) = ledger else { return };
        if let Err(error) = ledger.set_hand_back_owed(session_id, owed) {
            warn!(
                session = session_id,
                owed,
                %error,
                "wheel could not write down a hand-back; a restart would lose it",
            );
        }
    }
}

/// Whether the card `session_id` sits on is already running an arc.
///
/// Read the same way the arc runner reads it: the session's arc binding names
/// a project and an arc, and that arc's run record is live unless it is `done`
/// or `stopped`. No binding, no record, or a finished one all mean no arc is
/// running, so a rotation is free to park.
pub fn arc_is_running(ledger: &crate::session_ledger::SessionLedger, session_id: &str) -> bool {
    let Ok(Some(row)) = ledger.get(session_id) else {
        return false;
    };
    let Some(arc) = row.arc_name.as_deref() else {
        return false;
    };
    match tugarc_core::arc::read_arc(&Paths::from_env(), Path::new(&row.project_dir), arc) {
        Some(record) => !record.done && record.stopped.is_none(),
        None => false,
    }
}

/// What the drain task needs to run.
pub struct WheelContext {
    pub supervisor: Arc<AgentSupervisor>,
    pub state: Arc<WheelState>,
    pub cancel: CancellationToken,
}

/// Perform parked rotations, and hand cards back, on the turn-end edge.
///
/// The tick is the same idle transition base-motion and the arc runner already
/// consume, on a third sibling channel because an mpsc has one consumer.
/// Waiting for that edge is the whole placement: a rotation performed
/// mid-turn kills the claude that asked for it, and a request is *always*
/// parked — there is no perform-at-request-time path, because `turn_active`
/// reads idle for a turn tugcast did not itself open, and parking is safe under
/// a wrong reading where performing is not.
pub async fn run_wheel(ctx: WheelContext, mut tick_rx: mpsc::Receiver<String>) {
    loop {
        tokio::select! {
            _ = ctx.cancel.cancelled() => return,
            received = tick_rx.recv() => match received {
                Some(session_id) => on_tick(&ctx, &session_id).await,
                None => return,
            },
        }
    }
}

/// One session's turn just ended.
///
/// A tick performs a rotation **or** a hand-back, never both: the rotation's
/// own turn has not ended yet, so the card it seats is owed nothing until the
/// next edge.
async fn on_tick(ctx: &WheelContext, session_id: &str) {
    if let Some(request) = ctx.state.take(session_id) {
        // An arcless rotation onto a named model is a one-stage arc, so its
        // ending is scheduled here — nothing else will ever end it. A
        // rotation naming no model changed nothing and has nothing to restore.
        let owes_hand_back = request.model.is_some() && request.arc.is_none();
        match rotate(&ctx.supervisor, &request).await {
            Ok(delivery) => {
                if owes_hand_back {
                    ctx.state.arm_hand_back(session_id);
                }
                info!(
                    session = session_id,
                    stage = %request.stage,
                    ?delivery,
                    "wheel rotated a session",
                );
            }
            // Logged and dropped rather than retried: the refusal already
            // reached the caller, who exited non-zero with it.
            Err(refusal) => warn!(
                session = session_id,
                stage = %request.stage,
                reason = refusal.reason(),
                "wheel rotation refused",
            ),
        }
        return;
    }
    if ctx.state.take_hand_back(session_id) {
        let session = TugSessionId::new(session_id.to_string());
        if let Err(refusal) = hand_back(&ctx.supervisor, &session).await {
            warn!(
                session = session_id,
                reason = refusal.reason(),
                "wheel could not hand the card back",
            );
        }
    }
}

/// The frames a rotation is made of, in the order they must be sent.
///
/// Returned as `(before, prompt)` because the two halves take different doors:
/// `before` goes to the session's stdin or its spawn queue, and the prompt goes
/// through the dispatcher so it opens a journal row and marks the turn active
/// exactly as a typed prompt would.
///
/// Model **first**, because tugcode records the selector and its next spawn
/// reuses it — a model set after the spawn would be flipped underneath a claude
/// that had already started. A rotation declaring no model sends no
/// `model_change` frame at all rather than one carrying `"default"`: omitting
/// it leaves the card on whatever it was, which is what "the account default"
/// means here.
pub fn frames_for(request: &RotationRequest) -> (Vec<Frame>, Frame) {
    let session = request.session.as_str();
    let mut frames: Vec<Frame> = Vec::with_capacity(2);
    if let Some(model) = request.model.as_deref() {
        frames.push(code_input_frame(&serde_json::json!({
            "type": "model_change",
            "tug_session_id": session,
            "model": model,
        })));
    }
    let mut stage = serde_json::json!({ "name": request.stage });
    if let Some(document) = request.document.as_deref() {
        stage["document"] = serde_json::Value::String(document.to_owned());
    }
    if let Some(arc) = request.arc.as_deref() {
        stage["arc"] = serde_json::Value::String(arc.to_owned());
    }
    if let Some(plan) = request.plan.as_deref() {
        stage["plan"] = serde_json::Value::String(plan.to_owned());
    }
    if let Some(steps) = request.steps.as_deref() {
        stage["steps"] = serde_json::Value::String(steps.to_owned());
    }
    if let Some(effort) = request.effort.as_deref() {
        stage["effort"] = serde_json::Value::String(effort.to_owned());
    }
    if let Some(pct) = request.autocompact_pct {
        stage["autocompact_pct"] = serde_json::Value::from(pct);
    }
    // The prompt rides the command as well as its own frame: tugcode echoes it
    // on the rotation's `session_segment`, which is how the deck opens the turn
    // it is about to watch.
    stage["prompt"] = serde_json::Value::String(request.prompt.clone());
    // The prompt's submission id rides the command too, for the same reason:
    // tugcode echoes it on the `session_segment`, the deck opens its cycle
    // under it, and the turn latch names the turn by it once the prompt
    // reaches the dispatcher — so the card and the latch name one turn.
    let submission_id = uuid::Uuid::new_v4().to_string();
    stage["submission_id"] = serde_json::Value::String(submission_id.clone());
    frames.push(code_input_frame(&serde_json::json!({
        "type": "session_command",
        "tug_session_id": session,
        "command": "new",
        "stage": stage,
    })));
    // The prompt itself is a `user_message` in the deck's own wire shape —
    // Anthropic content blocks — and it goes through the dispatcher like one of
    // the deck's. Only the prompt takes that door: the dispatcher reads a
    // `model_change` as the deck's own selector, which a stage's model
    // is not.
    let prompt = code_input_frame(&serde_json::json!({
        "type": "user_message",
        "tug_session_id": session,
        "content": [{ "type": "text", "text": request.prompt }],
        "submission_id": submission_id,
    }));
    (frames, prompt)
}

/// Rotate a stage onto a card's own tugcode.
///
/// The frames are exactly the ones the deck sends when a user picks a model and
/// starts a fresh session with a prompt; the only new thing is who sends them.
///
/// The `SpawnState` matrix is `do_request_replay`'s, with one difference that
/// matters: this **returns its refusal** instead of logging and dropping it
/// ([L31]). A rotation that cannot happen must reach its caller with a reason
/// rather than leave it waiting for a stage that will never start.
pub async fn rotate(
    supervisor: &AgentSupervisor,
    request: &RotationRequest,
) -> Result<Delivery, Refusal> {
    let tug_session_id = &request.session;
    let entry_arc = {
        let ledger = supervisor.ledger.lock().await;
        match ledger.get(tug_session_id) {
            Some(e) => e.clone(),
            None => return Err(Refusal::UnknownSession),
        }
    };

    let (frames, prompt) = frames_for(request);

    // Branch inside the lock, exactly as `do_request_replay` does: `Spawning`
    // enqueues here; `Live` snapshots `input_tx` and sends after the lock is
    // released, so a blocking mpsc send never holds the per-session mutex.
    let snapshot = {
        let mut entry = entry_arc.lock().await;
        match entry.spawn_state {
            SpawnState::Spawning => {
                // Back-pushed in order so the stage's frames stay in the order
                // they were built once the queue drains.
                for frame in frames {
                    if entry.queue.push(frame) == QueuePush::Overflow {
                        return Err(Refusal::QueueOverflow);
                    }
                }
                drop(entry);
                // Queued in order behind the command: the dispatcher buffers
                // into the same queue while the entry spawns.
                supervisor.dispatch_one(prompt).await;
                supervisor
                    .sessions_recorder
                    .record_wheel_prompt(tug_session_id.as_str(), &request.prompt);
                tracing::info!(
                    target: "dev::session-lifecycle",
                    event = "wheel.stage_queued",
                    tug_session_id = %tug_session_id,
                    stage = %request.stage,
                    arc = request.arc.as_deref().unwrap_or(""),
                );
                return Ok(Delivery::Queued);
            }
            SpawnState::Live => entry.input_tx.clone(),
            SpawnState::Idle => return Err(Refusal::Idle),
            SpawnState::Errored => return Err(Refusal::Errored),
            SpawnState::Closed => return Err(Refusal::Closed),
        }
    };

    // `Live` with no `input_tx` is a programming error — the worker installs
    // the sender before the bridge promotes the entry — but a client must not
    // hang on it, so it is a refusal like any other.
    let Some(tx) = snapshot else {
        return Err(Refusal::NoInputTx);
    };
    for frame in frames {
        if tx.send(frame).await.is_err() {
            return Err(Refusal::SendFailed);
        }
    }
    supervisor.dispatch_one(prompt).await;
    supervisor
        .sessions_recorder
        .record_wheel_prompt(tug_session_id.as_str(), &request.prompt);
    tracing::info!(
        target: "dev::session-lifecycle",
        event = "wheel.stage_sent",
        tug_session_id = %tug_session_id,
        stage = %request.stage,
        arc = request.arc.as_deref().unwrap_or(""),
    );
    Ok(Delivery::Sent)
}

/// Hand the card back on the deck's own model.
///
/// Exactly one `model_change` frame, carrying the last selector a WebSocket
/// client sent for this session, or `"default"` when it never sent one — which
/// `handleModelChange` maps to "no `--model`". An arc sends it when the arc
/// ends, **before** its receipt, so the card the user is handed back is already
/// theirs.
///
/// Without it a rotation's model change is permanent: tugcode records a
/// selector on its manager and every later spawn reuses it, so a card whose
/// arc ended on the implement model would stay there — including through the
/// user's own `/new`.
pub async fn hand_back(
    supervisor: &AgentSupervisor,
    tug_session_id: &TugSessionId,
) -> Result<(), Refusal> {
    let model = {
        let ledger = supervisor.ledger.lock().await;
        let entry_arc = match ledger.get(tug_session_id) {
            Some(e) => e.clone(),
            None => return Err(Refusal::UnknownSession),
        };
        drop(ledger);
        let entry = entry_arc.lock().await;
        entry
            .deck_model
            .clone()
            .unwrap_or_else(|| "default".to_string())
    };
    send_model(supervisor, tug_session_id, &model).await
}

/// Put the card on `model` with exactly one `model_change` frame.
///
/// The delivery half of [`hand_back`], lifted out because the reversal needs
/// the same act pointed the other way: a stop hands the card back to the
/// deck's model, and a stop being *undone* has to put the stage's model back
/// on. Which model is the caller's question; getting one frame there, or a
/// refusal naming why not, is this one's.
///
/// The `Spawning` arm queues rather than sends, because a card mid-spawn has
/// no input channel yet and the queue is what the spawn drains.
pub async fn send_model(
    supervisor: &AgentSupervisor,
    tug_session_id: &TugSessionId,
    model: &str,
) -> Result<(), Refusal> {
    let entry_arc = {
        let ledger = supervisor.ledger.lock().await;
        match ledger.get(tug_session_id) {
            Some(e) => e.clone(),
            None => return Err(Refusal::UnknownSession),
        }
    };
    let snapshot = {
        let entry = entry_arc.lock().await;
        match entry.spawn_state {
            SpawnState::Spawning => {
                drop(entry);
                let frame = code_input_frame(&serde_json::json!({
                    "type": "model_change",
                    "tug_session_id": tug_session_id.as_str(),
                    "model": model,
                }));
                let mut entry = entry_arc.lock().await;
                if entry.queue.push(frame) == QueuePush::Overflow {
                    return Err(Refusal::QueueOverflow);
                }
                return Ok(());
            }
            SpawnState::Live => entry.input_tx.clone(),
            SpawnState::Idle => return Err(Refusal::Idle),
            SpawnState::Errored => return Err(Refusal::Errored),
            SpawnState::Closed => return Err(Refusal::Closed),
        }
    };
    let Some(tx) = snapshot else {
        return Err(Refusal::NoInputTx);
    };
    let frame = code_input_frame(&serde_json::json!({
        "type": "model_change",
        "tug_session_id": tug_session_id.as_str(),
        "model": model,
    }));
    if tx.send(frame).await.is_err() {
        return Err(Refusal::SendFailed);
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::feeds::agent_supervisor::{
        insert_ledger_entry_for_tests, test_minimal_supervisor, test_minimal_supervisor_with_ledger,
    };
    use tokio::sync::mpsc;
    use tugcore::instance::Paths;

    /// Every refusal the wheel can return becomes a stop the receipt can
    /// explain. Total, not injective: `UnknownSession` and a session that is
    /// simply gone say the same thing, and they share the reason that says it.
    #[test]
    fn every_wheel_refusal_maps_to_a_stop_reason() {
        const ALL: &[Refusal] = &[
            Refusal::UnknownSession,
            Refusal::Idle,
            Refusal::Errored,
            Refusal::Closed,
            Refusal::QueueOverflow,
            Refusal::NoInputTx,
            Refusal::SendFailed,
            Refusal::ArcRunning,
        ];
        for refusal in ALL {
            assert_eq!(
                refusal.stop_reason().as_str(),
                refusal.reason(),
                "{refusal:?} maps onto a reason that spells itself differently",
            );
        }
    }

    fn request(model: Option<&str>) -> RotationRequest {
        RotationRequest::new(
            TugSessionId::new("sess-stage-live"),
            "/tugplug:arc-devise a plan for arc/some-brief.md",
            "devise",
        )
        .document(Some("arc/some-brief.md".to_string()))
        .arc(Some("some-arc".to_string()))
        .model(model.map(str::to_owned))
    }

    /// The `type` of each frame, in order.
    fn frame_types(frames: &[Frame]) -> Vec<String> {
        frames
            .iter()
            .map(|f| {
                serde_json::from_slice::<serde_json::Value>(&f.payload).unwrap()["type"]
                    .as_str()
                    .unwrap()
                    .to_string()
            })
            .collect()
    }

    fn body(frame: &Frame) -> serde_json::Value {
        serde_json::from_slice(&frame.payload).unwrap()
    }

    /// The stage object with its submission id taken out, after asserting the
    /// id is there and is the prompt's own: one turn, named once.
    fn stage_without_its_id(command: &Frame, prompt: &Frame) -> serde_json::Value {
        let mut stage = body(command)["stage"].clone();
        let id = stage
            .as_object_mut()
            .expect("a stage object")
            .remove("submission_id")
            .expect("the stage carries the prompt's submission id");
        assert!(id.is_string());
        assert_eq!(id, body(prompt)["submission_id"], "one id on both frames");
        stage
    }

    #[test]
    fn a_named_model_puts_a_model_change_first_and_an_unnamed_one_sends_none() {
        let (with, _) = frames_for(&request(Some("opus")));
        assert_eq!(
            frame_types(&with),
            vec!["model_change", "session_command"],
            "model first — tugcode records the selector and its next spawn reuses it"
        );
        assert_eq!(body(&with[0])["model"], "opus");

        let (without, _) = frames_for(&request(None));
        assert_eq!(
            frame_types(&without),
            vec!["session_command"],
            "omitting the frame is what 'the account default' means"
        );
    }

    /// The `String` → `Option` change in `document` and `arc` is the one shape
    /// change the extraction forces. For an arc's rotation both are always
    /// present, so the emitted object must be byte-identical to what the arc
    /// sent before — asserted rather than assumed — beside the prompt's own
    /// submission id, which every rotation now carries.
    #[test]
    fn a_scores_stage_object_is_what_the_arc_always_sent() {
        let request = RotationRequest::new(
            TugSessionId::new("sess-1"),
            "/tugplug:arc-implement arc/some.md Steps 4-9",
            "implement",
        )
        .document(Some("arc/some-brief.md".to_string()))
        .plan(Some("arc/some.md".to_string()))
        .arc(Some("some-arc".to_string()))
        .steps(Some("4-9".to_string()));
        let (frames, prompt) = frames_for(&request);
        let stage = stage_without_its_id(&frames[0], &prompt);
        assert_eq!(
            stage,
            serde_json::json!({
                "name": "implement",
                "document": "arc/some-brief.md",
                "arc": "some-arc",
                "plan": "arc/some.md",
                "steps": "4-9",
                "prompt": "/tugplug:arc-implement arc/some.md Steps 4-9",
            })
        );
    }

    /// An implement stage's backstop rides the stage object as the percent
    /// tugcode hands the harness, and a stage that names none sends no key.
    #[test]
    fn a_stages_autocompact_line_rides_the_stage_object_only_when_named() {
        let named = RotationRequest::new(TugSessionId::new("sess-1"), "go", "implement")
            .autocompact_pct(Some(85));
        let (frames, _) = frames_for(&named);
        assert_eq!(body(&frames[0])["stage"]["autocompact_pct"], 85);

        let unnamed = RotationRequest::new(TugSessionId::new("sess-1"), "go", "review");
        let (frames, _) = frames_for(&unnamed);
        assert!(body(&frames[0])["stage"].get("autocompact_pct").is_none());
    }

    /// The invariant floor cannot be widened without editing this test: a
    /// request built from the constructor's three arguments alone emits a
    /// stage object carrying nothing but the label, the prompt, and the
    /// prompt's submission id.
    #[test]
    fn the_constructors_three_arguments_are_the_whole_of_a_bare_rotation() {
        let request = RotationRequest::new(TugSessionId::new("sess-1"), "hello", "review");
        let (frames, prompt) = frames_for(&request);
        assert_eq!(frame_types(&frames), vec!["session_command"]);
        assert_eq!(
            stage_without_its_id(&frames[0], &prompt),
            serde_json::json!({ "name": "review", "prompt": "hello" })
        );
        assert_eq!(body(&prompt)["content"][0]["text"], "hello");
    }

    /// A continued implement stage carries its step range onto the wire, so
    /// the transcript's divider can say `implement, continued · steps N–M`
    /// without re-deriving a range the runner already computed.
    #[tokio::test]
    async fn a_continued_implement_stage_carries_its_step_range() {
        let (sup, _register_rx) = test_minimal_supervisor();
        let tug_id = TugSessionId::new("sess-steps");
        let entry_arc = insert_ledger_entry_for_tests(&sup, &tug_id).await;
        let (input_tx, mut input_rx) = mpsc::channel::<Frame>(8);
        {
            let mut entry = entry_arc.lock().await;
            entry.spawn_state = SpawnState::Live;
            entry.input_tx = Some(input_tx);
        }

        let request = RotationRequest::new(
            tug_id.clone(),
            "/tugplug:arc-implement arc/some.md Steps 4-9",
            "implement",
        )
        .document(Some("arc/some-brief.md".to_string()))
        .plan(Some("arc/some.md".to_string()))
        .arc(Some("some-arc".to_string()))
        .steps(Some("4-9".to_string()));
        rotate(&sup, &request).await.unwrap();

        let command = input_rx.recv().await.expect("session_command frame");
        assert_eq!(body(&command)["stage"]["steps"], "4-9");

        // A first implement stage carries none, which is what tells the two
        // apart on the wire.
        let first = request.steps(None);
        rotate(&sup, &first).await.unwrap();
        let command = input_rx.recv().await.expect("session_command frame");
        assert!(body(&command)["stage"].get("steps").is_none());
    }

    #[tokio::test]
    async fn a_live_rotation_sends_exactly_the_three_frames_in_order() {
        let (sup, _register_rx) = test_minimal_supervisor();
        let tug_id = TugSessionId::new("sess-stage-live");
        let entry_arc = insert_ledger_entry_for_tests(&sup, &tug_id).await;
        let (input_tx, mut input_rx) = mpsc::channel::<Frame>(8);
        {
            let mut entry = entry_arc.lock().await;
            entry.spawn_state = SpawnState::Live;
            entry.input_tx = Some(input_tx);
        }

        let delivery = rotate(&sup, &request(Some("opus")))
            .await
            .expect("a live card takes the rotation");
        assert_eq!(delivery, Delivery::Sent);

        let mut sent = Vec::new();
        while let Ok(frame) = input_rx.try_recv() {
            sent.push(frame);
        }
        assert_eq!(
            frame_types(&sent),
            vec!["model_change", "session_command", "user_message"],
            "model first — tugcode records the selector and its next spawn reuses it"
        );

        let model = body(&sent[0]);
        assert_eq!(model["model"], "opus");
        assert_eq!(model["tug_session_id"], "sess-stage-live");

        let command = body(&sent[1]);
        assert_eq!(command["command"], "new");
        assert_eq!(command["stage"]["name"], "devise");
        assert_eq!(command["stage"]["document"], "arc/some-brief.md");
        assert_eq!(command["stage"]["arc"], "some-arc");
        assert!(
            command["stage"].get("plan").is_none(),
            "a stage with no plan yet names none"
        );
        assert_eq!(
            command["stage"]["prompt"], "/tugplug:arc-devise a plan for arc/some-brief.md",
            "the command carries the prompt for the deck's benefit"
        );

        // The prompt frame is in the deck's own wire shape: content blocks,
        // never a bare `text` — tugcode forwards `content` to claude verbatim,
        // and a frame without it arrives as an empty message.
        let prompt = body(&sent[2]);
        assert_eq!(prompt["type"], "user_message");
        assert_eq!(
            prompt["content"][0]["text"],
            "/tugplug:arc-devise a plan for arc/some-brief.md"
        );
        assert!(prompt.get("text").is_none());
    }

    /// The mode the user switched to off-cycle is the mode that survives a
    /// rotation — the thing the user actually saw go wrong, at the altitude
    /// the rotation happens.
    ///
    /// Two halves, and both matter. The rotation names no permission mode of
    /// its own: `session` says which card rotates and never what it rotates
    /// into, so the mode is not a rotation's to carry. And the entry it
    /// rotates still reads the switched-to mode, because `entry.permission_mode`
    /// is what the next spawn hands the child as `--permission-mode`. A card
    /// whose entry had gone back to its birth mode would come back in it.
    #[tokio::test]
    async fn a_rotation_carries_no_mode_and_leaves_the_switched_to_one_standing() {
        let (sup, _register_rx) = test_minimal_supervisor();
        let tug_id = TugSessionId::new("sess-stage-live");
        let entry_arc = insert_ledger_entry_for_tests(&sup, &tug_id).await;
        let (input_tx, mut input_rx) = mpsc::channel::<Frame>(8);
        {
            let mut entry = entry_arc.lock().await;
            entry.spawn_state = SpawnState::Live;
            entry.input_tx = Some(input_tx);
            entry.permission_mode = Some("auto".to_string());
        }

        // The chip's switch, mid-stage: the deck's own frame, off any cycle
        // the wheel drives.
        sup.dispatch_one(code_input_frame(&serde_json::json!({
            "tug_session_id": "sess-stage-live",
            "type": "permission_mode",
            "mode": "bypassPermissions",
        })))
        .await;
        let forwarded = input_rx.recv().await.expect("the frame reaches tugcode");
        assert_eq!(
            body(&forwarded)["type"],
            "permission_mode",
            "the stamp reads the frame on the way past and never eats it",
        );

        rotate(&sup, &request(Some("opus")))
            .await
            .expect("a live card takes the rotation");

        let mut sent = Vec::new();
        while let Ok(frame) = input_rx.try_recv() {
            sent.push(frame);
        }
        assert_eq!(
            frame_types(&sent),
            vec!["model_change", "session_command", "user_message"],
            "a rotation's frames are the same three; none of them is about the mode",
        );
        assert!(
            sent.iter().all(|frame| body(frame).get("mode").is_none()),
            "no rotation frame names a permission mode",
        );

        assert_eq!(
            entry_arc.lock().await.permission_mode.as_deref(),
            Some("bypassPermissions"),
            "the rotated card's next spawn carries the mode the user switched to",
        );
    }

    #[tokio::test]
    async fn a_spawning_rotation_queues_its_frames_in_order() {
        let (sup, _register_rx) = test_minimal_supervisor();
        let tug_id = TugSessionId::new("sess-stage-spawning");
        let entry_arc = insert_ledger_entry_for_tests(&sup, &tug_id).await;
        {
            let mut entry = entry_arc.lock().await;
            entry.spawn_state = SpawnState::Spawning;
        }

        let mut request = request(Some("sonnet"));
        request.session = tug_id.clone();
        let delivery = rotate(&sup, &request)
            .await
            .expect("queued behind the spawn");
        assert_eq!(delivery, Delivery::Queued);

        let mut entry = entry_arc.lock().await;
        let mut queued = Vec::new();
        while let Some(frame) = entry.queue.pop() {
            queued.push(frame);
        }
        assert_eq!(
            frame_types(&queued),
            vec!["model_change", "session_command", "user_message"],
            "the drain order is the order they were built"
        );
    }

    #[tokio::test]
    async fn a_rotation_with_nobody_to_receive_it_returns_its_refusal() {
        // [L31]: the caller must be able to stop with a reason. A silent drop
        // here would leave an arc waiting for a stage that is never going to
        // start.
        let (sup, _register_rx) = test_minimal_supervisor();

        let mut unknown = request(None);
        unknown.session = TugSessionId::new("sess-stage-nobody");
        assert_eq!(rotate(&sup, &unknown).await, Err(Refusal::UnknownSession));

        let tug_id = TugSessionId::new("sess-stage-idle");
        let entry_arc = insert_ledger_entry_for_tests(&sup, &tug_id).await;
        let mut request = request(None);
        request.session = tug_id.clone();
        for (state, expected) in [
            (SpawnState::Idle, Refusal::Idle),
            (SpawnState::Errored, Refusal::Errored),
            (SpawnState::Closed, Refusal::Closed),
        ] {
            entry_arc.lock().await.spawn_state = state;
            assert_eq!(
                rotate(&sup, &request).await,
                Err(expected),
                "an {state:?} card has no claude to rotate"
            );
        }

        // Live with no stdin installed is a programming error, but a client
        // must surface it rather than hang on it.
        {
            let mut entry = entry_arc.lock().await;
            entry.spawn_state = SpawnState::Live;
            entry.input_tx = None;
        }
        assert_eq!(rotate(&sup, &request).await, Err(Refusal::NoInputTx));

        // Every refusal carries a word a client can record and a card can show.
        for refusal in [
            Refusal::UnknownSession,
            Refusal::Idle,
            Refusal::Errored,
            Refusal::Closed,
            Refusal::QueueOverflow,
            Refusal::NoInputTx,
            Refusal::SendFailed,
        ] {
            assert!(!refusal.reason().is_empty());
        }
    }

    #[tokio::test]
    async fn only_a_deck_model_change_is_remembered_for_the_hand_back() {
        // The dispatcher is the one place every WebSocket-client frame
        // passes, and a rotation bypasses it — so what lands in `deck_model` is
        // by construction the deck's own choice.
        let (sup, _register_rx) = test_minimal_supervisor();
        let tug_id = TugSessionId::new("sess-deck-model");
        let entry_arc = insert_ledger_entry_for_tests(&sup, &tug_id).await;
        assert_eq!(entry_arc.lock().await.deck_model, None);

        sup.dispatch_one(code_input_frame(&serde_json::json!({
            "tug_session_id": "sess-deck-model",
            "type": "model_change",
            "model": "opus",
        })))
        .await;
        assert_eq!(
            entry_arc.lock().await.deck_model.as_deref(),
            Some("opus"),
            "the deck's selector is what the card goes back to when the arc ends"
        );

        let (input_tx, mut input_rx) = mpsc::channel::<Frame>(8);
        {
            let mut entry = entry_arc.lock().await;
            entry.spawn_state = SpawnState::Live;
            entry.input_tx = Some(input_tx);
        }
        let mut request = request(Some("sonnet"));
        request.session = tug_id.clone();
        rotate(&sup, &request).await.expect("sent");
        assert_eq!(
            entry_arc.lock().await.deck_model.as_deref(),
            Some("opus"),
            "the stage's model is the stage's, not the card's"
        );

        // And the hand-back is that remembered selector, one frame, nothing
        // else.
        while input_rx.try_recv().is_ok() {}
        hand_back(&sup, &tug_id).await.expect("handed back");
        let frame = input_rx.recv().await.expect("model_change frame");
        assert_eq!(body(&frame)["type"], "model_change");
        assert_eq!(body(&frame)["model"], "opus");
    }

    /// A rotation writes down what it said.
    ///
    /// Claude's JSONL records the wheel's opening prompt exactly as it records
    /// one the user typed, so unless the wheel keeps its own record the prompt
    /// comes back after a reload attributed to the user. This is that record
    /// being written; tugcode's replay reads it.
    #[tokio::test]
    async fn a_rotation_records_the_prompt_the_wheel_sent() {
        let (sup, sessions, _register_rx) = test_minimal_supervisor_with_ledger();
        let tug_id = TugSessionId::new("sess-stage-live");
        sessions
            .record_spawn(
                tugcore::engine::Engine::default(),
                tug_id.as_str(),
                "ws",
                "/proj",
                "card-1",
                1_000,
                "line-1",
                None,
            )
            .expect("record_spawn");
        let entry_arc = insert_ledger_entry_for_tests(&sup, &tug_id).await;
        let (input_tx, _input_rx) = mpsc::channel::<Frame>(8);
        {
            let mut entry = entry_arc.lock().await;
            entry.spawn_state = SpawnState::Live;
            entry.input_tx = Some(input_tx);
        }

        rotate(&sup, &request(None)).await.expect("sent");

        assert_eq!(
            sessions
                .list_wheel_prompts_for_line(tug_id.as_str())
                .unwrap(),
            vec!["/tugplug:arc-devise a plan for arc/some-brief.md"],
        );
    }

    /// The queued door writes the same record as the live one — a stage
    /// rotated onto a card that is still spawning is still the wheel talking.
    #[tokio::test]
    async fn a_queued_rotation_records_its_prompt_too() {
        let (sup, sessions, _register_rx) = test_minimal_supervisor_with_ledger();
        let tug_id = TugSessionId::new("sess-stage-live");
        sessions
            .record_spawn(
                tugcore::engine::Engine::default(),
                tug_id.as_str(),
                "ws",
                "/proj",
                "card-1",
                1_000,
                "line-1",
                None,
            )
            .expect("record_spawn");
        let entry_arc = insert_ledger_entry_for_tests(&sup, &tug_id).await;
        {
            let mut entry = entry_arc.lock().await;
            entry.spawn_state = SpawnState::Spawning;
        }

        assert_eq!(
            rotate(&sup, &request(None)).await.expect("queued"),
            Delivery::Queued,
        );
        assert_eq!(
            sessions
                .list_wheel_prompts_for_line(tug_id.as_str())
                .unwrap(),
            vec!["/tugplug:arc-devise a plan for arc/some-brief.md"],
        );
    }

    /// The registry holds at most one request per session, and a tick performs
    /// it and nothing else. Nothing may reach the card before that tick: a
    /// rotation performed at request time would kill the claude that asked for
    /// it.
    #[tokio::test]
    async fn a_parked_request_sends_nothing_until_the_tick() {
        for turn_active in [true, false] {
            let (sup, _register_rx) = test_minimal_supervisor();
            let tug_id = TugSessionId::new("sess-parked");
            let entry_arc = insert_ledger_entry_for_tests(&sup, &tug_id).await;
            {
                let mut entry = entry_arc.lock().await;
                entry.spawn_state = SpawnState::Spawning;
                entry.stage_turn_active(turn_active);
            }
            let ctx = WheelContext {
                supervisor: Arc::clone(&sup),
                state: Arc::new(WheelState::default()),
                cancel: CancellationToken::new(),
            };

            let mut request = request(Some("opus"));
            request.session = tug_id.clone();
            assert!(!ctx.state.park(request), "nothing to replace");
            assert_eq!(
                entry_arc.lock().await.queue.len(),
                0,
                "parking sends nothing, whatever `turn_active` reads ({turn_active})"
            );

            on_tick(&ctx, "sess-parked").await;
            let mut entry = entry_arc.lock().await;
            let mut queued = Vec::new();
            while let Some(frame) = entry.queue.pop() {
                queued.push(frame);
            }
            assert_eq!(
                frame_types(&queued),
                vec!["model_change", "session_command", "user_message"],
                "the tick is what performs it, with the model first"
            );
        }
    }

    /// An arcless rotation onto a named model is a one-stage arc: nothing
    /// else will ever end it, so the wheel ends it itself, one turn later.
    #[tokio::test]
    async fn a_scoreless_rotation_onto_a_model_hands_the_card_back_one_turn_later() {
        let (sup, _register_rx) = test_minimal_supervisor();
        let tug_id = TugSessionId::new("sess-handback");
        let entry_arc = insert_ledger_entry_for_tests(&sup, &tug_id).await;
        let (input_tx, mut input_rx) = mpsc::channel::<Frame>(16);
        {
            let mut entry = entry_arc.lock().await;
            entry.spawn_state = SpawnState::Live;
            entry.input_tx = Some(input_tx);
            entry.deck_model = Some("sonnet".to_string());
        }
        let ctx = WheelContext {
            supervisor: Arc::clone(&sup),
            state: Arc::new(WheelState::default()),
            cancel: CancellationToken::new(),
        };

        ctx.state.park(
            RotationRequest::new(tug_id.clone(), "/tugplug:arc-review arc/x.md", "review")
                .model(Some("opus".to_string())),
        );
        on_tick(&ctx, "sess-handback").await;
        while input_rx.try_recv().is_ok() {}

        // The rotation's own turn ends: now the card is owed its model back.
        on_tick(&ctx, "sess-handback").await;
        let frame = input_rx.recv().await.expect("model_change frame");
        let restored = body(&frame);
        assert_eq!(restored["type"], "model_change");
        assert_eq!(restored["model"], "sonnet");
        assert!(input_rx.try_recv().is_err(), "one frame, nothing else");

        // And once handed back, it stays handed back.
        on_tick(&ctx, "sess-handback").await;
        assert!(input_rx.try_recv().is_err());
    }

    /// A rotation that changed no model has nothing to restore, and one on an
    /// arc is ended by that arc.
    #[tokio::test]
    async fn a_rotation_with_no_model_and_one_on_an_arc_arm_no_hand_back() {
        let (sup, _register_rx) = test_minimal_supervisor();
        let ctx = WheelContext {
            supervisor: Arc::clone(&sup),
            state: Arc::new(WheelState::default()),
            cancel: CancellationToken::new(),
        };

        for (name, request) in [
            (
                "sess-nomodel",
                RotationRequest::new(TugSessionId::new("sess-nomodel"), "hi", "review"),
            ),
            (
                "sess-on-arc",
                RotationRequest::new(TugSessionId::new("sess-on-arc"), "hi", "review")
                    .model(Some("opus".to_string()))
                    .arc(Some("some-arc".to_string())),
            ),
        ] {
            let tug_id = TugSessionId::new(name);
            let entry_arc = insert_ledger_entry_for_tests(&sup, &tug_id).await;
            entry_arc.lock().await.spawn_state = SpawnState::Spawning;
            ctx.state.park(request);
            on_tick(&ctx, name).await;
            assert!(
                !ctx.state.take_hand_back(name),
                "{name} is owed no hand-back"
            );
        }
    }

    /// An ending arms a hand-back rather than sending one, because the stage
    /// may be mid-turn. This is the mechanism it relies on: the next turn-end
    /// tick takes the arming and restores the card's own model.
    #[tokio::test]
    async fn an_armed_hand_back_fires_on_the_next_turn_end() {
        let (sup, _register_rx) = test_minimal_supervisor();
        let tug_id = TugSessionId::new("sess-armed");
        let entry_arc = insert_ledger_entry_for_tests(&sup, &tug_id).await;
        {
            let mut entry = entry_arc.lock().await;
            entry.spawn_state = SpawnState::Spawning;
            entry.deck_model = Some("sonnet".to_string());
        }
        let ctx = WheelContext {
            supervisor: Arc::clone(&sup),
            state: Arc::new(WheelState::default()),
            cancel: CancellationToken::new(),
        };

        ctx.state.arm_hand_back("sess-armed");
        on_tick(&ctx, "sess-armed").await;

        let frames = {
            let mut entry = entry_arc.lock().await;
            let mut out = Vec::new();
            while let Some(frame) = entry.queue.pop() {
                out.push(frame);
            }
            out
        };
        assert_eq!(frames.len(), 1, "the card gets its model back");
        let parsed: serde_json::Value = serde_json::from_slice(&frames[0].payload).unwrap();
        assert_eq!(parsed["type"], "model_change");
        assert_eq!(parsed["model"], "sonnet");
        assert!(
            !ctx.state.take_hand_back("sess-armed"),
            "and the arming is spent, so a later tick restores nothing twice",
        );
    }

    /// **An armed hand-back survives the process that armed it.**
    ///
    /// A parked rotation is rightly dropped by a restart — the turn it was
    /// scheduled behind is over. A hand-back is not that: it is a debt about
    /// the card's *model*, tugcode reuses its manager's selector for every
    /// later spawn, and nothing but the restore takes the card off a stage
    /// model. Dropping the arming left it pinned there through the user's own
    /// `/new`, permanently, with no gesture that would have fixed it.
    ///
    /// Two wheels over one ledger are the restart: the first arms, the second
    /// reads the debt back at attach and settles it on the next turn end.
    #[tokio::test]
    async fn an_armed_hand_back_is_read_back_after_a_restart() {
        let ledger = Arc::new(crate::session_ledger::SessionLedger::open_in_memory().unwrap());
        ledger
            .record_spawn(
                tugcore::engine::Engine::default(),
                "sess-restart",
                "ws",
                "/tmp/p",
                "card-1",
                1_000,
                "line-1",
                None,
            )
            .unwrap();

        let before = WheelState::default();
        before.attach_ledger(Arc::clone(&ledger));
        before.arm_hand_back("sess-restart");

        // tugcast goes away. Everything the first wheel held goes with it.
        drop(before);

        let (sup, _register_rx) = test_minimal_supervisor();
        let tug_id = TugSessionId::new("sess-restart");
        let entry_arc = insert_ledger_entry_for_tests(&sup, &tug_id).await;
        {
            let mut entry = entry_arc.lock().await;
            entry.spawn_state = SpawnState::Spawning;
            entry.deck_model = Some("sonnet".to_string());
        }
        let after = Arc::new(WheelState::default());
        after.attach_ledger(Arc::clone(&ledger));
        let ctx = WheelContext {
            supervisor: Arc::clone(&sup),
            state: Arc::clone(&after),
            cancel: CancellationToken::new(),
        };

        on_tick(&ctx, "sess-restart").await;

        let frames = {
            let mut entry = entry_arc.lock().await;
            let mut out = Vec::new();
            while let Some(frame) = entry.queue.pop() {
                out.push(frame);
            }
            out
        };
        assert_eq!(frames.len(), 1, "the card still gets its model back");
        let parsed: serde_json::Value = serde_json::from_slice(&frames[0].payload).unwrap();
        assert_eq!(parsed["model"], "sonnet");

        // And the debt is settled on disk too, so a *second* restart does not
        // re-owe a hand-back that has already gone out.
        assert!(
            ledger.sessions_owed_hand_back().unwrap().is_empty(),
            "taking the arming clears the durable copy as well as the fast one"
        );
    }

    /// A closed session's debt is not carried forward. A hand-back is a frame
    /// sent to a running card, and a row with no card left has no turn that
    /// could ever end to settle it.
    #[test]
    fn a_closed_sessions_hand_back_is_not_restored() {
        let ledger = Arc::new(crate::session_ledger::SessionLedger::open_in_memory().unwrap());
        ledger
            .record_spawn(
                tugcore::engine::Engine::default(),
                "sess-gone",
                "ws",
                "/tmp/p",
                "card-1",
                1_000,
                "line-1",
                None,
            )
            .unwrap();
        let state = WheelState::default();
        state.attach_ledger(Arc::clone(&ledger));
        state.arm_hand_back("sess-gone");
        ledger.mark_closed("sess-gone").unwrap();

        let after = WheelState::default();
        after.attach_ledger(ledger);
        assert!(
            !after.take_hand_back("sess-gone"),
            "there is no card to hand back to"
        );
    }

    #[test]
    fn a_second_request_replaces_the_first_and_a_withdrawal_leaves_nothing() {
        let state = WheelState::default();
        let id = TugSessionId::new("sess-registry");

        assert!(!state.park(RotationRequest::new(id.clone(), "first", "review")));
        assert!(
            state.park(RotationRequest::new(id.clone(), "second", "review")),
            "a caller changing its mind replaces rather than queues"
        );
        let taken = state.take("sess-registry").expect("one request");
        assert_eq!(taken.prompt, "second", "the last word wins");
        assert!(state.take("sess-registry").is_none(), "taking is once");

        assert!(!state.withdraw("sess-registry"), "nothing pending");
        state.park(RotationRequest::new(id, "third", "review"));
        assert!(state.withdraw("sess-registry"));
        assert!(state.take("sess-registry").is_none());
    }

    /// A withdrawn request leaves the tick with nothing to do — the promise is
    /// gone, not merely unspoken.
    #[tokio::test]
    async fn a_withdrawn_request_makes_the_tick_a_no_op() {
        let (sup, _register_rx) = test_minimal_supervisor();
        let tug_id = TugSessionId::new("sess-withdrawn");
        let entry_arc = insert_ledger_entry_for_tests(&sup, &tug_id).await;
        entry_arc.lock().await.spawn_state = SpawnState::Spawning;
        let ctx = WheelContext {
            supervisor: Arc::clone(&sup),
            state: Arc::new(WheelState::default()),
            cancel: CancellationToken::new(),
        };

        ctx.state
            .park(RotationRequest::new(tug_id.clone(), "hi", "review"));
        assert!(ctx.state.withdraw("sess-withdrawn"));
        on_tick(&ctx, "sess-withdrawn").await;
        assert_eq!(entry_arc.lock().await.queue.len(), 0);
    }

    /// A card runs at most one arc. The check reads the session's
    /// arc binding and that arc's run record, exactly as the arc runner does.
    #[test]
    fn a_card_running_a_live_arc_is_on_one_and_a_finished_card_is_not() {
        let dir = tempfile::tempdir().unwrap();
        let root = dir.path();
        std::fs::create_dir_all(root.join(".tugtool")).unwrap();
        std::fs::write(
            root.join(".tugtool/config.toml"),
            "[tugtool.arc]\ndocs = \"arc\"\n",
        )
        .unwrap();

        let ledger = crate::session_ledger::SessionLedger::open_in_memory().unwrap();
        ledger
            .record_spawn(
                tugcore::engine::Engine::default(),
                "claude-on-arc",
                "ws-test",
                &root.to_string_lossy(),
                "card-1",
                1_000,
                "claude-on-arc",
                None,
            )
            .unwrap();

        // No binding at all: nothing is driving this card.
        assert!(!arc_is_running(&ledger, "claude-on-arc"));

        ledger
            .set_arc_binding("claude-on-arc", Some(("tugarc/demo#1", "demo")))
            .unwrap();
        // Bound, but no arc record — an arc is not an arc running.
        assert!(!arc_is_running(&ledger, "claude-on-arc"));

        tugarc_core::arc::append_arc_start(&Paths::from_env(), root, "demo", "arc/demo-brief.md")
            .unwrap();
        assert!(arc_is_running(&ledger, "claude-on-arc"));

        tugarc_core::arc::append_arc_done(&Paths::from_env(), root, "demo").unwrap();
        assert!(
            !arc_is_running(&ledger, "claude-on-arc"),
            "a finished arc is not one running"
        );

        // A session nobody knows about is on no arc either.
        assert!(!arc_is_running(&ledger, "claude-unknown"));
    }

    /// A card that never had a selector goes back to `"default"`, which
    /// `handleModelChange` maps to "no `--model`".
    #[tokio::test]
    async fn a_card_with_no_selector_hands_back_the_account_default() {
        let (sup, _register_rx) = test_minimal_supervisor();
        let tug_id = TugSessionId::new("sess-no-selector");
        let entry_arc = insert_ledger_entry_for_tests(&sup, &tug_id).await;
        let (input_tx, mut input_rx) = mpsc::channel::<Frame>(8);
        {
            let mut entry = entry_arc.lock().await;
            entry.spawn_state = SpawnState::Live;
            entry.input_tx = Some(input_tx);
        }
        hand_back(&sup, &tug_id).await.expect("handed back");
        let frame = input_rx.recv().await.expect("model_change frame");
        assert_eq!(body(&frame)["model"], "default");
    }
}
