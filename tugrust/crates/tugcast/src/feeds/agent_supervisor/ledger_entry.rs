//! [`LedgerEntry`]: one session's row in the supervisor's ledger, and the
//! horizons its reapers read.

use super::*;

/// A segment's staged **provenance** ([P04]) — what a `session_segment`
/// announcement carried, waiting for the `session_init` that names its id.
///
/// Provenance only. Identity is the line's and the entry already knows which
/// line that is, so there is nothing here to inherit and nothing a mismatch
/// could strand.
#[derive(Debug, Clone)]
pub struct PendingSegment {
    /// The new claude session id this announcement precedes the init of.
    pub new_session_id: String,
    /// The session being left: the one a rewind forked from, the one a
    /// rotation replaced, the one a respawn re-identified away from.
    pub parent_session_id: String,
    /// What made the id change. Only `new` births a line ([P03]).
    pub kind: String,
    /// The prompt uuid of the rewind point, or `None` for a stage rotation.
    ///
    /// A stage has no branch point because nothing was copied, and the column
    /// is written `NULL` rather than given an invented value: the provenance
    /// columns are what tells a rewind from a rotation.
    pub fork_point: Option<String>,
    /// What a rotation seated this session as — the stage label the divider
    /// renders — or `None` for a rewind-fork, which seats nothing ([P10]).
    pub stage_label: Option<String>,
    /// The model the rotation seated it on, or `None` for the account default.
    pub stage_model: Option<String>,
    /// The engine the new segment runs on: the entry's, since an announcement
    /// names a new id on the engine the card is already running.
    pub engine: tugcore::engine::Engine,
}

/// What opened a turn — the distinction [P02] rests on.
///
/// A turn the *harness* opened is not a turn the stage was asked. A
/// backgrounded job completing re-invokes the model with a
/// `<task-notification>`, and that re-invocation ends a turn like any other;
/// six of them in a row are six turn ends and exactly one ask. The arc
/// runner's quiet-turn horizon counts answers, so it counts only the turns a
/// prompt opened, and that is the whole of what this enum is for.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum TurnOpener {
    /// A `user_message` reached the dispatcher — somebody, or the wheel,
    /// asked.
    Prompt,
    /// A `wake_started` marker opened it — the harness did.
    Wake,
}

/// The busy latch as the outermost replay bracket found it: the turn flag, its
/// opener, the id of the turn it names, and the keys of the jobs then open.
/// Whatever replay moves inside the bracket is put back to this at its close
/// ([`LedgerEntry::restore_replay_latch`]).
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct ReplayLatch {
    pub turn_active: bool,
    pub turn_opener: Option<TurnOpener>,
    pub turn_id: Option<String>,
    pub jobs: std::collections::BTreeSet<String>,
}

/// Per-session ledger record, keyed by [`TugSessionId`] in the supervisor.
///
/// Shape follows the supervisor ledger contract. Notably, there is no
/// `ReplayBuffer` field — the CODE_OUTPUT replay buffer stays shared at the
/// router level per [D06]; the supervisor only routes `system_metadata`
/// per-session.
pub struct LedgerEntry {
    /// Client-authoritative UUID for this session.
    pub tug_session_id: TugSessionId,
    /// Populated once `session_init` arrives from the subprocess.
    pub engine_session_id: Option<String>,
    /// The engine this session's segments run on ([`tugcore::engine`]).
    /// Claude on a fresh entry; a rebound one reads it off its ledger row.
    pub engine: tugcore::engine::Engine,
    /// Canonical `WorkspaceKey` returned by `WorkspaceRegistry::get_or_create`.
    /// Used by `do_close_session` to call `registry.release`.
    pub workspace_key: WorkspaceKey,
    /// Caller-supplied path (pre-canonicalization). Passed to
    /// `ChildSpawner::spawn_child` in `run_session_bridge` as the spawned
    /// Claude Code process's cwd, and retained for reset-session to
    /// respawn without losing the binding.
    pub project_dir: PathBuf,
    /// User's spawn-time new-vs-resume choice.
    /// Forwarded as `--session-mode new|resume` to the tugcode subprocess.
    /// Reconnects reuse this value so the tugcode side of the session
    /// doesn't flip modes mid-life.
    pub session_mode: SessionMode,
    /// Deck-wide / per-card default permission mode tugdeck resolved at the
    /// first `spawn_session` for this session, forwarded to the tugcode
    /// subprocess as `--permission-mode` so the spawned claude starts in the
    /// right mode. Set once on the fresh insert and preserved across reconnects
    /// / crash-loop respawns (like `session_mode`) so the tugcode side doesn't
    /// flip modes mid-life. `None` when tugdeck sent no mode — tugcode keeps
    /// its own default.
    pub permission_mode: Option<String>,
    /// The reasoning-effort level this session is at, forwarded to tugcode as
    /// `--effort` on every spawn so claude is born at it. Stamped from the
    /// first `spawn_session` (the card's seed level) on the same fresh/Idle
    /// path as `permission_mode`, and moved by a live `effort_change` frame so
    /// a respawn carries the level in force. `None` when the card has none.
    pub effort: Option<String>,
    /// The conversation this session forks from when a card changed its
    /// project directory ([P03], [P07]). Stamped on the fresh insert or while
    /// `Idle`, and read by the bridge on every spawn so a respawn or relaunch
    /// before the first turn re-forks. `None` for every session that did not
    /// move.
    pub relocate_from: Option<RelocateOrigin>,
    /// The `engine_handover` body a switch built for this segment ([P14]),
    /// forwarded ahead of the next `user_message` and then cleared. `None`
    /// on every segment no switch has just seated.
    pub pending_handover: Option<serde_json::Value>,
    /// The ledger holds a handover this segment's engine has not said it
    /// took. Set when one is staged and cleared by the engine's
    /// `handover_taken`; the ledger row is the truth, and this mirror only
    /// spares the dispatcher a read on every message.
    pub handover_owed: bool,
    /// The staged handover was sent to the running child. Cleared when that
    /// child is gone without having answered, so the next message stages
    /// and sends it again.
    pub handover_sent: bool,
    /// The folders the session holds beyond its own directory, in grant
    /// order. `None` until the bridge first spawns, when it is read off the
    /// ledger row the session resumes; then moved by every grant tugcode
    /// confirms, and cleared by a new session or a rotation, which start
    /// without them. Read on every spawn and forwarded as `--granted-dir`.
    pub granted_dirs: Option<Vec<String>>,
    /// Provisional mnemonic tag tugdeck minted "from the drop" and sent on the
    /// first `spawn_session`. Set once on the fresh insert and preserved across
    /// reconnects (like `permission_mode`); the ledger's `record_spawn` claims
    /// or suffixes it authoritatively, and the final value rides back on
    /// `session_updated`. `None` when tugdeck sent no tag. Tug-side only — never
    /// forwarded into the child spawn args ([P07]).
    pub tag: Option<String>,
    /// The line of work this card is on ([P01]). Every segment the bridge
    /// records joins it **by reference** — the entry is asked, never the
    /// ledger — which is what makes an id change cost nothing to attach.
    ///
    /// `None` only between [`LedgerEntry::new`] and the spawn payload's
    /// arrival: `do_spawn_session` sets it from the payload (or, on a resume
    /// that carries none, from the row it is resuming), and
    /// `rebind_from_ledger` sets it from the row.
    pub line_id: Option<String>,
    /// Announced segments waiting for the `session_init` that names them
    /// ([P04]).
    ///
    /// A **queue**, not a slot: two announcements can be in flight before
    /// either init arrives, and a single slot let the second overwrite the
    /// first — which left one segment attached to nothing. Each init takes
    /// the entry whose `new_session_id` matches, so an init for anything else
    /// cannot consume one.
    pub pending_segments: std::collections::VecDeque<PendingSegment>,
    /// Lifecycle state.
    pub spawn_state: SpawnState,
    /// Whether a tugcode subprocess for this entry has ever reached `Live`
    /// **in this tugcast process**.
    ///
    /// The one fact that tells the two `Idle`s apart, and they mean opposite
    /// things to anything judging a card. An entry rebound from tugbank at
    /// startup sits `Idle` because nothing has spawned it yet — a wait, and
    /// reading it as a death would stop every in-flight arc on every relaunch
    /// ([`crate::feeds::arc_runner`]). An entry that ran here and is
    /// `Idle` again lost the child it was running: a killed claude, a reset.
    /// That is not a wait, and the ninety seconds an arc spent sitting over
    /// one is what this field exists to end.
    ///
    /// In memory on purpose, like [`Self::context_window_tokens`]: it is a
    /// claim about *this* process's own observations, so a restart clearing it
    /// is the correct reading rather than lost state.
    pub ever_live_here: bool,
    /// Whether this entry currently owns a `WorkspaceRegistry` refcount for its
    /// `workspace_key`. Exactly one refcount belongs to a live entry for its
    /// lifetime; this flag is the single authority for who releases it.
    ///
    /// A fresh spawn (or the first spawn of an entry rebound from the ledger)
    /// adopts the `get_or_create` refcount and sets this `true`; a genuine
    /// reconnect of an entry that already owns one releases the excess and
    /// leaves this `true`; `do_close_session` releases iff this is `true`.
    ///
    /// Critically, an entry rebound by `rebind_from_ledger` starts `false` — the
    /// rebind registers no workspace (lazy, to avoid a boot-time canonicalize /
    /// TCC storm) — so `!inserted` alone must NOT be read as "a refcount is
    /// held." That mis-read tore down a resumed project's workspace on restore.
    pub holds_workspace_refcount: bool,
    /// When the token the running child was started with expires, in unix
    /// seconds. Set at each spawn of an engine that is handed one, `None`
    /// otherwise, and `None` for an API key, which has no expiry. A child's
    /// token cannot be replaced, so this is how tugcast knows a child is about
    /// to stop being able to answer.
    pub token_expires_at: Option<i64>,
    /// The OpenAI account the running child was started on, set at each spawn
    /// and `None` for an engine that is handed no credential.
    pub openai_account: Option<tugopenai::Account>,
    /// True from the moment the relay decides to restart the child for a new
    /// token until the child that replaces it sends `session_init`. While it
    /// stands the child was stopped on purpose, the next relay forwards no
    /// input, and nothing about the gap is a crash.
    pub planned_restart: bool,
    /// The `user_message` the relay held back when it chose the restart. The
    /// next relay writes it first, after `session_init`, ahead of anything
    /// that arrived while the child was being replaced.
    pub held_for_restart: Option<Frame>,
    /// The clock token expiry is read against. The system's, except in a test
    /// that drives expiry.
    pub clock: Arc<dyn crate::feeds::agent_bridge::Clock>,
    /// Per-session crash budget (3 crashes / 60s by convention).
    pub crash_budget: CrashBudget,
    /// CODE_INPUT buffer used during the `Spawning` window.
    pub queue: BoundedQueue<Frame>,
    /// Latest `system_metadata` payload for this session, for on-subscribe
    /// replay per [D14].
    pub latest_metadata: Option<Frame>,
    /// Latest `session_capabilities` payload for this session, for
    /// on-subscribe replay. Distinct from `latest_metadata`: capabilities
    /// (the turn-free `initialize` model list / command catalog) are
    /// broadcast once per spawn, so a card that subscribes *after* that
    /// frame flew — reconnect, HMR remount, a late-binding card — would
    /// otherwise never see the model list and the `/model` picker would
    /// have no data. Retained here and replayed on bind, the same shape
    /// `latest_metadata` uses for `system_metadata`. In-memory only (not
    /// persisted to sqlite): capabilities are re-emitted fresh on the
    /// next spawn's handshake, so they need not survive a tugcast restart.
    pub latest_capabilities: Option<Frame>,
    /// Latest `rate_limit_event` payload for this session, for
    /// on-subscribe replay. Distinct slot from `latest_metadata` /
    /// `latest_capabilities`: the per-turn quota broadcast carries the
    /// Z4B rate-limit chip's state, and a card that binds *after* the
    /// last broadcast flew (reconnect, HMR remount) would otherwise show
    /// no quota state until the next turn re-broadcasts. That tail
    /// matters most precisely when the session is hard rate-limited — the
    /// user cannot start a turn to refresh it — so the last-known frame
    /// is replayed on bind, the same shape `latest_capabilities` uses.
    /// In-memory only (not persisted to sqlite): `resetsAt` is an
    /// absolute time that self-corrects on the next live broadcast, so a
    /// stale value need not survive a tugcast restart.
    pub latest_rate_limit: Option<Frame>,
    /// OS pid of the live tugcode child, captured at spawn as the activity
    /// sampler's subtree root ([P08]). `None` between spawns (before the
    /// bridge spawns, and after the relay tears the child down).
    pub child_pid: Option<u32>,
    /// When this entry last lost its child with nothing having replaced it —
    /// `None` while a child is running, and while none has ever run.
    ///
    /// **The fact that makes a dead stage sayable.** `spawn_state` says what
    /// the *bridge* believes, and a bridge whose child crashed is retrying, so
    /// it goes on saying `Live` — correctly, for the second it takes to spawn
    /// again. What it cannot say is that the retry never came back. Driven in
    /// `at0505`: the stage's tugcode is killed, nothing replaces it, tugcast
    /// holds no child for the card at all, and the entry reads `Live`
    /// indefinitely — so `session_live` was true over a session with no
    /// process, and the arc had no reason to stop and no reason to move.
    ///
    /// A stamp rather than a flag, because the honest reading is a *duration*:
    /// a child gone for a second is a respawn in flight, and a child gone for
    /// [`CHILD_GONE_GRACE`] is a session that is not coming back. The reader
    /// is [`crate::feeds::arc_runner`]'s `session_snapshot`, which is the
    /// one place that turns this into `SessionGone`.
    ///
    /// In memory, like [`Self::context_window_tokens`]: it is a claim about
    /// this process's own observations, and a restart clearing it is the right
    /// reading rather than lost state.
    pub child_gone_at: Option<std::time::Instant>,
    /// The child's process start time (seconds since epoch), captured
    /// alongside `child_pid` as the PID-reuse guard baseline ([P20]). The
    /// sampler attributes the subtree only while the live pid's start time
    /// still matches this. `None` between spawns.
    pub child_start_time: Option<u64>,
    /// True while a turn is in flight — set by the dispatcher's inbound
    /// `user_message` intercept (and the merger's `wake_started` marker),
    /// cleared when the merger sees `turn_complete` / `turn_cancelled` or
    /// the relay tears the child down. The activity sampler attributes OS
    /// work only while this is set: The beat measures the session *working*,
    /// not the idle claude process's event-loop heartbeat.
    ///
    /// Private to this module, because the latch has a second copy: the
    /// session ledger's `turn_latches`, which every `session_updated` row push
    /// reads. A write that moved this one and not that one leaves the row
    /// saying busy while [`Self::is_quiet`] says idle, and the next push
    /// re-busies a card the deck had idled. So a writer outside this module
    /// goes through [`write_turn_latch`], which records what it wrote; a
    /// writer inside it ([`Self::reap_stuck_turn`],
    /// [`Self::restore_replay_latch`]) answers whether the latch moved, and
    /// its caller publishes. Read it with [`Self::turn_active`].
    turn_active: bool,
    /// The id of the turn the latch last opened: the `submission_id` the
    /// dispatcher journaled for a prompt, or the id the merger minted for a
    /// live wake. Written only on the latch's closed → open edge, so a
    /// steering message mid-turn does not rename the turn, and kept after the
    /// close, so an idle reading says which turn ended — the mark a card
    /// places a latch reading by. Same write discipline as `turn_active`:
    /// moved only through [`TurnLatchEdit`] or by this module's own restores.
    /// Read it with [`Self::turn_id`].
    turn_id: Option<String>,
    /// When the turn now in flight last showed it was alive — stamped at the
    /// open, and again at every edge the merger already holds this entry for
    /// (a turn end, a job opening or closing, a `task_progress` heartbeat).
    /// Read only by [`LedgerEntry::reap_stuck_turn`], and `None` between
    /// turns.
    ///
    /// Not stamped on every frame, and it does not need to be: a genuinely
    /// long turn is protected by having a live claude child under its bridge,
    /// which is the discriminator that reaper actually turns on. This is the
    /// clock for a turn that has nothing under it and is therefore not
    /// speaking to anybody.
    pub turn_last_frame_at: Option<std::time::Instant>,
    /// How many turns the claude session named by `engine_session_id` has
    /// ended — counted at the same edge that clears `turn_active`, reset
    /// when a `session_init` names a different claude session, and seeded
    /// from the ledger row on rebind. Zero is the state between a spawn and
    /// its first `turn_complete`: seated, idle, and never yet run.
    pub turns_ended: u32,
    /// What opened the turn now in flight, or `None` between turns and for a
    /// turn whose opener was never recorded ([P02]).
    ///
    /// Written `Prompt` by the dispatcher's `user_message` intercept and
    /// `Wake` by the merger's `wake_started` fold; cleared at the same edge
    /// that increments `turns_ended`. A turn tugcast inherited across a
    /// restart has none, and an absent opener counts as `Prompt` at the
    /// turn's end — today's behaviour, and the direction Risk R05 accepts.
    pub turn_opener: Option<TurnOpener>,
    /// How many of `turns_ended` were opened by a prompt — the count the arc
    /// runner's horizon, its `stage_turn_ended`, and its in-flight retirement
    /// read ([P02]). An unrecorded opener counts here.
    pub prompt_turns_ended: u32,
    /// How many of `turns_ended` were opened by a wake. Still an
    /// idle edge for the settle; never an answer.
    pub wake_turns_ended: u32,
    /// The most recent turn ended in an API error (`turn_complete` with
    /// `is_api_error`) — the stage did not run. Overwritten at every turn end,
    /// reset when a `session_init` names a different claude session.
    pub turn_api_error: bool,
    /// The most recent turn was refused at a usage limit (`turn_complete`
    /// with `usage_limit`), with the reset time and window when the refusal
    /// carried them. Cleared when the next turn opens and overwritten at every
    /// turn end, so it names the refusal only while that refusal is the
    /// session's last word; reset when a `session_init` names a different
    /// claude session.
    pub turn_usage_limit: Option<TurnUsageLimit>,
    /// The most recent turn was cancelled **by the user** (`turn_cancelled`
    /// with no `is_recovery` marker). Overwritten at every turn end, reset
    /// when a `session_init` names a different claude session.
    ///
    /// A user cancel only, because that reset cannot cover the other kind:
    /// tugcode's wedge recovery force-terminates claude and respawns
    /// `--resume` against the *same* claude id, so no `session_init` ever
    /// names a different one and the flag would latch on a session that is
    /// still alive and still working. The cause rides the frame instead.
    pub turn_cancelled: bool,
    /// The step this session closed (`arc step done` / `withdraw`) **in the
    /// turn now in flight**, or `None` when the turn has closed none.
    ///
    /// The turn boundary is the single most load-bearing discipline in an
    /// arc: the Wheel acts only between turns, so a stage that closes a
    /// step and keeps working locks it out of pacing, `/compact`, rotation and
    /// the idle clock alike. Enforcing that needs one fact the PreToolUse hook
    /// cannot have — the hook is a fresh process with no notion of a turn, and
    /// turns are tugcast's. So the verb reports the close here, the gate asks,
    /// and this clears at the same edge that increments `turns_ended`.
    ///
    /// In memory, like `deck_model` and `context_window_tokens`: a restart
    /// drops it, and dropping it degrades the gate **open**, which is the only
    /// direction a gate over ordinary editing may fail in.
    pub step_closed_this_turn: Option<u32>,
    /// Background jobs this session has launched and not yet seen end, from
    /// claude's `task_id` to the job's **liveness stamp** — a `Bash` or an
    /// `Agent` running with `run_in_background: true`, and the `Monitor`
    /// watchers that share their lifecycle.
    ///
    /// `turn_active` alone cannot answer whether a session is finished. A turn
    /// ends the moment the model stops speaking; work it backgrounded — a test
    /// sweep, a subagent — keeps running, and its completion wakes a *new*
    /// turn. So between the `turn_complete` and that wake there is a window
    /// where the session looks idle and is not, and this set is exactly that
    /// window. [`is_quiet`](LedgerEntry::is_quiet) is the two facts read
    /// together.
    ///
    /// Opened by `task_started`, closed by `task_updated` or `wake_started`
    /// carrying a terminal status — the wake because a job whose only terminal
    /// is claude's `task_notification` reaches this wire under no other name.
    /// Cleared wholesale when the relay tears the child down, because
    /// a job whose claude is gone will never report and a set that leaked
    /// would leave the session permanently un-quiet.
    ///
    /// **Two kinds of key live here.** A confirmed job is keyed by its
    /// `task_id`. A job that has been *launched* and not yet confirmed is
    /// keyed `launch:<tool_use_id>` — opened by the launching `tool_use`
    /// itself rather than by the `task_started` that follows it, because the
    /// window this set exists to cover starts at the launch. The incident's
    /// six background completions each opened and closed inside that window,
    /// and a latch armed only at `task_started` is a latch the runner can
    /// read around. A `task_started` naming the launch **re-keys** the entry
    /// to its `task_id`, carrying the launch's own stamp across so the reaper
    /// clocks the job from when it actually began.
    ///
    /// A provisional key is retired three ways: by the `task_started` that
    /// confirms it, by any `wake_started` (the model is speaking again, so
    /// the gap the latch covers is over), and by the reaper, which treats it
    /// exactly like any other key. That third one is what bounds Risk R02 —
    /// a `Monitor` call whose `task_started` never arrives holds the session
    /// busy until its wake or the horizon, never forever.
    ///
    /// The stamp is the guarantee layer behind those two corrections: set at
    /// the open, refreshed by `task_progress` heartbeats, and read by
    /// [`LedgerEntry::reap_stuck_jobs`] so a wire shape nothing here foresaw
    /// degrades `holders_busy` to *late*, never *forever*.
    ///
    /// **The read point is the reap point, and there are two of them**: the
    /// recompute's read of busyness ([`BusyProbe::busy_session_ids`]) and the arc
    /// runner's read of one entry (`session_snapshot`). Both reap on their way
    /// past, so no timer task is needed and the bound holds on an arc nobody
    /// happens to be recomputing ([B04]).
    ///
    /// **A confirmed job leaves this set three ways**, not two: by its own
    /// terminal edge, by the reaper, and by the close of the step it was
    /// launched inside — [`AgentSupervisor::end_step_jobs`], because a job
    /// whose step is over has nothing left to report to (brief [B01]).
    pub open_jobs: std::collections::BTreeMap<String, OpenJob>,
    /// The submissions claude holds in its input queue: reported `queued`
    /// by a `command_lifecycle` frame and not yet `started` or ended. A
    /// prompt sent into a running turn is either steered into it or held
    /// here and run as a turn of its own once the running one ends, and
    /// only claude knows which; a session whose turn just ended with one
    /// held here is about to start another, so it is not quiet.
    pub queued_commands: std::collections::BTreeSet<String>,
    /// The launching calls' `tool_use_id`s whose provisional jobs a step
    /// close ended before their `task_started` arrived. That confirmation,
    /// when it comes, is consumed here and opens nothing — even when it says
    /// `is_backgrounded` — so a job whose step is over is not reopened by a
    /// frame that was merely late.
    pub ended_launches: std::collections::BTreeSet<String>,
    /// The Bash calls a running command's progress report may belong to,
    /// keyed by `tool_use_id` ([`OpenRun`] has the lifecycle).
    ///
    /// A report posted through `/api/session` names its session but not its
    /// call — a shell command cannot know the id of the call that ran it — so
    /// [`AgentSupervisor::publish_report`] matches it against this map
    /// and attaches it to a block only when exactly one run fits. Capped at
    /// [`OPEN_RUNS_CAP`], oldest out first.
    pub open_runs: std::collections::BTreeMap<String, OpenRun>,
    /// The Bash calls a line has been asked for, so a call is asked about
    /// once however many frames carry it. Held only to refuse a repeat, and
    /// emptied when it passes [`super::OPEN_RUNS_CAP`] entries: a call that
    /// old has had every frame it will have.
    pub described_calls: std::collections::HashSet<String>,
    /// The stretches of finished work a line has been asked for, held for the
    /// same reason and emptied at the same size.
    pub summarized_work: std::collections::HashSet<crate::work_summaries::WorkKey>,
    /// The last state each progress report label showed — its `done` count
    /// and its unit rows — kept on the session rather than on a run, because
    /// a card-level report with no call attached is still the session's
    /// work. [`LedgerEntry::report_advanced`] reads and moves it, so a report
    /// that moved credits an activity beat and one that repeats credits
    /// nothing. Capped at [`REPORT_MARKS_CAP`] labels.
    pub report_marks: std::collections::HashMap<String, ReportMark>,
    /// Notified at exactly the edges where [`LedgerEntry::is_quiet`] can
    /// become true, so a waiter watches the session rather than polling it
    /// ([P05]).
    ///
    /// Three sites fire it, and they are the only three: the frame loop's
    /// turn-end arm, after `turn_active` is cleared and the counters have
    /// moved; [`AgentSupervisor::apply_job_edge`], on the transition into
    /// quiet it already reports; and the `stop_all_work_done` arm, which is
    /// the only one that can fire with several jobs open at once ([P12]).
    /// Each notifies from inside the same entry guard that wrote the fact, so
    /// a waiter cannot observe a half-applied edge.
    ///
    /// An `Arc` rather than a plain `Notify` because the stop clones the
    /// handle out and drops every guard before awaiting on it: the wait must
    /// never hold the map lock or an entry lock across an await, or the very
    /// frames that would release it cannot be folded (Risk R01).
    pub quiesced: Arc<tokio::sync::Notify>,
    /// The last `model_change` selector a **WebSocket client** sent for this
    /// session — the deck's own choice ([P15]).
    ///
    /// The arc hands the card back on this value when it ends, because
    /// tugcode records a selector on its manager and reuses it for every later
    /// spawn: a card whose arc ended on the implement model would otherwise
    /// stay there. `None` means the deck never sent one, which restores as
    /// `"default"` — the honest expression of "no `--model`".
    ///
    /// Deliberately in memory rather than in the ledger: it is a live fact
    /// about a running card, and a tugcast restart mid-arc resumes on whatever
    /// the deck sends next, which its own mount restore already handles.
    /// Frames the runner originates never write it — only the dispatcher does,
    /// and the runner bypasses the dispatcher.
    pub deck_model: Option<String>,
    /// Stdin sender when `Live`.
    pub input_tx: Option<mpsc::Sender<Frame>>,
    /// Cancels the per-session worker on `close_session`.
    pub cancel: CancellationToken,
    /// Card id this session is bound to. Set on the first
    /// `spawn_session` and preserved across lifecycle transitions
    /// (close, errored, crash-exhausted) so the persisted ledger row
    /// retains the binding for client-side restore. Liveness is encoded
    /// in `spawn_state`, not by nullity of this field; the
    /// "live-elsewhere" check in `do_spawn_session` gates on
    /// `spawn_state ∈ {Spawning, Live}` plus a card mismatch.
    pub card_id: Option<String>,
    /// Count of replay brackets currently in flight on this session's
    /// outbound stream — incremented on each `replay_started` the merger
    /// observes, saturating-decremented on each `replay_complete`. The
    /// merger's `apply_outbound_turn_intercept` skips its journal-consume
    /// work while this counter is non-zero, so replay-emitted
    /// `turn_complete` frames (from `translateJsonlSession`'s
    /// committed-turn output) don't get treated as live `turn_complete`s
    /// and don't pop the user's still-pending journal row. Mid-turn-replay
    /// [Step 5.10](arc/tugplan-dev-mid-turn-replay.md#step-5) is the
    /// post-Step-5.9 fix for the HMR-mid-stream regression.
    ///
    /// It cannot latch. Every bracket is closed by a `replay_complete`,
    /// and where tugcode will not send one the relay does: its watchdog
    /// closes a bracket left open past `REPLAY_BRACKET_DEADLINE`, and a
    /// relay that ends inside one — tugcode crashed, the relay panicked,
    /// the session was cancelled — closes it on the way out. Behind both,
    /// every end of a relay zeroes the counter outright, as does a bridge
    /// task that unwinds, so a dead bridge never leaves a count for the
    /// next one to nest into.
    ///
    /// Counter (not bool) so a stray close is a no-op:
    /// `u32::saturating_sub(1)` at zero stays zero, where a bool would
    /// need every close to be matched. The relay's own close and a late
    /// one from tugcode can both arrive for one bracket, and that is the
    /// case the shape is for. tugcode's `runReplay` re-entrancy guard
    /// prevents legitimate overlapping brackets, so in healthy operation
    /// the counter is 0 between brackets and 1 during one.
    pub replay_brackets_open: u32,
    /// What the busy latch read when the outermost replay bracket opened —
    /// taken at the counter's `0 → 1` edge and spent at its `1 → 0` edge by
    /// [`Self::restore_replay_latch`], so the bracket closes on the entry it
    /// found rather than on a quiet one. `None` outside a bracket, and after
    /// a close has spent it, so a stray `replay_complete` restores nothing.
    pub replay_latch_found: Option<ReplayLatch>,
    /// The resident context window after this session's latest turn, in
    /// tokens — the four-token sum of `cost_update.usage`, which tugcode
    /// documents as exactly that figure.
    ///
    /// The persisted `context_breakdown_latest` row cannot answer this: it
    /// carries the *static* half of the breakdown (`context_max` plus the
    /// session-stable categories) and deliberately no total and no `messages`
    /// category, both of which the deck derives feed-exact. So the arc's
    /// rotation reading is this window over that row's `context_max`
    /// ([P07]).
    ///
    /// In memory, like [`Self::deck_model`]: a tugcast restart drops it, and
    /// the runner's declared fallback for a missing reading is to continue the
    /// stage rather than act on a guess. It moves *live*: every
    /// `streaming_usage` frame of the open turn overwrites it, and the
    /// turn-final `cost_update` is the authoritative last write. A
    /// `session_init` naming a different claude clears it, so a fresh session
    /// is never judged on the window of the one it replaced.
    pub context_window_tokens: Option<i64>,
    /// How many live `compact_boundary` frames this entry has relayed — every
    /// compaction its sessions performed, whoever asked for it.
    ///
    /// A count, not a flag, because the reader is the arc runner, which holds
    /// the previous reading and asks whether one *happened* since: that is how
    /// a compaction the harness's own autocompact drove reaches the wheel
    /// ([B09]). A replayed boundary is history and is not counted.
    pub compact_boundaries: u32,
    /// What the last live turn left in the prompt cache — when it ended,
    /// which family ran it, and the lifetime its writes bought — read by a
    /// `/compact-then` to decide which model compacts.
    ///
    /// In memory, like [`Self::context_window_tokens`]: the merger writes it
    /// at each live `cost_update` and a live `compact_boundary` retires it,
    /// because the cached prefix it described is gone. A replayed frame
    /// never writes it. A missing reading reads cold.
    pub last_turn_cache: Option<crate::compact_then::CacheReading>,
    /// The session ids the most recent `request_replay` carried, oldest
    /// first, or `None` when it carried no lineage ([B02]).
    ///
    /// The `replay_complete` stamp sums `engine_turn_count` over exactly
    /// these files, so the bar's denominator counts the population its
    /// numerator was built from. Remembered rather than recomputed: what a
    /// replay *walked* is a fact about that request, and recomputing the
    /// chain at stamp time would usually agree without ever guaranteeing it.
    ///
    /// `None` on every card that is not an arc, and on any entry whose last
    /// replay predates this field — both sum the tip alone, which is the
    /// behaviour before this existed.
    ///
    /// In memory, like [`Self::context_window_tokens`]: it describes a
    /// request this process forwarded, and a restart with no replay behind it
    /// has nothing to remember.
    pub replayed_lineage: Option<Vec<String>>,
}

impl LedgerEntry {
    /// Create a fresh `Idle` entry for a newly registered session.
    pub fn new(
        tug_session_id: TugSessionId,
        workspace_key: WorkspaceKey,
        project_dir: PathBuf,
        session_mode: SessionMode,
        crash_budget: CrashBudget,
    ) -> Self {
        Self {
            tug_session_id,
            engine_session_id: None,
            engine: tugcore::engine::Engine::default(),
            workspace_key,
            project_dir,
            session_mode,
            permission_mode: None,
            effort: None,
            relocate_from: None,
            pending_handover: None,
            handover_owed: false,
            handover_sent: false,
            granted_dirs: None,
            tag: None,
            line_id: None,
            pending_segments: std::collections::VecDeque::new(),
            deck_model: None,
            context_window_tokens: None,
            compact_boundaries: 0,
            last_turn_cache: None,
            replayed_lineage: None,
            spawn_state: SpawnState::Idle,
            ever_live_here: false,
            holds_workspace_refcount: false,
            crash_budget,
            token_expires_at: None,
            openai_account: None,
            planned_restart: false,
            held_for_restart: None,
            clock: Arc::new(crate::feeds::agent_bridge::SystemClock),
            queue: BoundedQueue::new(),
            latest_metadata: None,
            latest_capabilities: None,
            latest_rate_limit: None,
            child_pid: None,
            child_gone_at: None,
            child_start_time: None,
            turn_active: false,
            turn_id: None,
            turn_last_frame_at: None,
            turns_ended: 0,
            turn_opener: None,
            prompt_turns_ended: 0,
            wake_turns_ended: 0,
            turn_api_error: false,
            turn_usage_limit: None,
            turn_cancelled: false,
            step_closed_this_turn: None,
            open_jobs: std::collections::BTreeMap::new(),
            queued_commands: std::collections::BTreeSet::new(),
            ended_launches: std::collections::BTreeSet::new(),
            open_runs: std::collections::BTreeMap::new(),
            described_calls: std::collections::HashSet::new(),
            summarized_work: std::collections::HashSet::new(),
            report_marks: std::collections::HashMap::new(),
            quiesced: Arc::new(tokio::sync::Notify::new()),
            input_tx: None,
            cancel: CancellationToken::new(),
            card_id: None,
            replay_brackets_open: 0,
            replay_latch_found: None,
        }
    }
}

impl LedgerEntry {
    /// Whether the running child's token is inside the renewal margin, or
    /// past it. False for a child that was handed no token.
    pub fn token_needs_renewal(&self) -> bool {
        self.token_expires_at.is_some_and(|expires_at| {
            expires_at.saturating_sub(self.clock.now_unix())
                < tugopenai_core::token::REFRESH_MARGIN_SECS
        })
    }

    /// Whether the running child's token has expired.
    pub fn token_expired(&self) -> bool {
        self.token_expires_at
            .is_some_and(|expires_at| self.clock.now_unix() >= expires_at)
    }

    /// Whether a turn is in flight. See the field for who may write it.
    pub fn turn_active(&self) -> bool {
        self.turn_active
    }

    /// The id of the turn the latch last opened, kept after its close. See
    /// the field.
    pub fn turn_id(&self) -> Option<&str> {
        self.turn_id.as_deref()
    }

    /// Set the latch with nothing recorded, for a test that stages an entry's
    /// state. Production writes go through [`write_turn_latch`].
    #[cfg(test)]
    pub fn stage_turn_active(&mut self, active: bool) {
        self.turn_active = active;
    }

    /// Set the latch and the id of the turn it names, for a test that stages
    /// a turn opening and ending.
    #[cfg(test)]
    pub fn stage_turn(&mut self, id: Option<&str>, active: bool) {
        self.turn_id = id.map(str::to_owned);
        self.turn_active = active;
    }

    /// Drop every `request_replay` this entry's queue still holds, and say
    /// which went: one entry per dropped replay, carrying the `ask_id` the
    /// card named it with, if any. A replay is queued only while a spawn is
    /// coming up; one still queued when the entry is re-armed after that spawn
    /// died was asked of a child that never ran. Kept, it would fire on the
    /// next spawn as a replay nobody asked that child for. The caller tells
    /// the card each named ask is gone ([`build_request_replay_dropped_frame`]),
    /// so a card waiting on one stops at once rather than at its deadline.
    /// User input queued beside it is left as it is.
    ///
    /// [`build_request_replay_dropped_frame`]: super::build_request_replay_dropped_frame
    pub fn drop_queued_replays(&mut self) -> Vec<Option<String>> {
        let replay_of = |frame: &Frame| -> Option<Option<String>> {
            let v = serde_json::from_slice::<serde_json::Value>(&frame.payload).ok()?;
            (v.get("type").and_then(|t| t.as_str()) == Some("request_replay"))
                .then(|| v.get("ask_id").and_then(|a| a.as_str()).map(str::to_owned))
        };
        let mut dropped = Vec::new();
        self.queue.retain(|frame| match replay_of(frame) {
            Some(ask_id) => {
                dropped.push(ask_id);
                false
            }
            None => true,
        });
        dropped
    }

    /// Whether this session is **finished**, not merely between frames.
    ///
    /// One reading of a fact that is genuinely two: the model is not speaking
    /// *and* nothing it started is still running. Every surface that waits for
    /// a session to be done asks this rather than `turn_active` alone, because
    /// the two disagree for exactly as long as a backgrounded test sweep takes
    /// to finish — the window in which an arc would otherwise be offered for
    /// joining while its own tests were still deciding whether it works.
    ///
    /// A provisional `launch:` entry counts exactly as a confirmed job does,
    /// which is the whole of [P04]: the window opens at the launch, so the
    /// answer here has to be *busy* from the launch and not from the
    /// `task_started` that confirms it.
    pub fn is_quiet(&self) -> bool {
        !self.turn_active && self.open_jobs.is_empty() && self.queued_commands.is_empty()
    }

    /// Whether `report` moved since the last report under its label — its
    /// `done` count rose, its unit rows changed, or its counter moved — and
    /// record its state as the label's last. A report that repeats it answers
    /// `false`, so a waiting loop that re-posts one line credits nothing.
    pub fn report_advanced(&mut self, report: &Report) -> bool {
        let label = report.label.clone().unwrap_or_default();
        let last = self.report_marks.get(&label);
        let last_done = last.and_then(|m| m.done);
        let done_rose = report.done.unwrap_or(0) > last_done.unwrap_or(0);
        let units_moved = report.units.is_some() && last.map(|m| &m.units) != Some(&report.units);
        let level_moved = report.level.is_some() && last.map(|m| &m.level) != Some(&report.level);
        if !self.report_marks.contains_key(&label) && self.report_marks.len() >= REPORT_MARKS_CAP {
            // A forgotten label costs at most one beat when it reports again.
            self.report_marks.clear();
        }
        self.report_marks.insert(
            label,
            ReportMark {
                // A count that went down is a new run under the label, and
                // the next rise from there is progress.
                done: report.done.or(last_done),
                units: report.units.clone(),
                level: report.level.clone(),
            },
        );
        done_rose || units_moved || level_moved
    }

    /// Which open run a progress report belongs to, by Spec S05's rules:
    /// an exact id that names a candidate, else the one candidate, else the
    /// one candidate whose command holds a needle — else `None`, which the
    /// caller publishes card-level rather than guess.
    ///
    /// A candidate is a foreground run, or a background run whose job is
    /// still open. A background run whose job is gone leaves the map here, as
    /// it is found: this read is the one place that liveness is asked.
    pub fn attach_run(&mut self, tool_use_id: Option<&str>, needles: &[String]) -> Option<String> {
        let open_jobs = &self.open_jobs;
        self.open_runs.retain(|id, run| {
            !run.background
                || open_jobs.contains_key(&launch_key(id))
                || run
                    .task_id
                    .as_ref()
                    .is_some_and(|task| open_jobs.contains_key(task))
        });
        if let Some(id) = tool_use_id
            && self.open_runs.contains_key(id)
        {
            return Some(id.to_owned());
        }
        if self.open_runs.len() == 1 {
            return self.open_runs.keys().next().cloned();
        }
        let mut matched = self.open_runs.iter().filter(|(_, run)| {
            needles
                .iter()
                .any(|needle| !needle.is_empty() && run.command.contains(needle.as_str()))
        });
        match (matched.next(), matched.next()) {
            (Some((id, _)), None) => Some(id.clone()),
            _ => None,
        }
    }

    /// Why [`Self::attach_run`] found no run for a report, in the words the
    /// card's "unattached" tag shows on a debug build ([F15]): no candidate
    /// at all, or several with no needle naming exactly one. Read after an
    /// `attach_run` that answered `None`, so the map is already pruned.
    pub fn unattached_reason(&self, needles: &[String]) -> String {
        let candidates = self.open_runs.len();
        if candidates == 0 {
            return "no open run".to_owned();
        }
        let matched = self
            .open_runs
            .values()
            .filter(|run| {
                needles
                    .iter()
                    .any(|needle| !needle.is_empty() && run.command.contains(needle.as_str()))
            })
            .count();
        if matched == 0 {
            format!("{candidates} candidates, no needle matched")
        } else {
            format!("{matched} candidates matched its needles")
        }
    }

    /// Drop every open job whose stamp has gone stale with the turn ended —
    /// the bound that turns an unforeseen wire shape from *wedged forever*
    /// into *offered late*, the one direction the busy latch is allowed to
    /// fail in. Reaping only after the turn has ended keeps a long turn's own
    /// silence off the clock, and each reaped job `warn!`s with its ids so
    /// the trace names what happened.
    ///
    /// A provisional `launch:` key is reaped like any other, and that is the
    /// bound under Risk R02: a `Monitor` call whose `task_started` never
    /// arrives holds the session busy until its wake or this horizon, and
    /// never past it.
    ///
    /// `now` is the caller's clock, injected so tests need no real one.
    pub fn reap_stuck_jobs(&mut self, now: std::time::Instant) {
        if self.turn_active {
            return;
        }
        self.open_jobs.retain(|task, job| {
            let stale = now.saturating_duration_since(job.since) > JOB_REAP_HORIZON;
            if stale {
                warn!(
                    target: "dev::ledger",
                    event = "job_reaped",
                    session_id = %self.tug_session_id,
                    task_id = %task,
                    "background job silent past the reap horizon with its turn \
                     ended — dropped so the session cannot read busy forever",
                );
            }
            !stale
        });
    }

    /// Drop a turn flag that has outlived the turn it was set for — the
    /// [`Self::reap_stuck_jobs`] doctrine extended to `turn_active` verbatim
    /// ([B02]): the latch may fail toward *offered late*, never toward
    /// *wedged forever*.
    ///
    /// Two conditions, and the second is what makes this safe. A turn is
    /// reaped only when it has shown no sign of life for
    /// [`JOB_REAP_HORIZON`] **and** its bridge has no live claude child —
    /// the `(child_pid, child_start_time)` pair
    /// [`AgentSupervisor::live_session_processes`] reports a session by. A
    /// genuinely long turn has a child under its bridge and is never touched,
    /// however quiet the wire goes; a turn with no child is one nothing can
    /// end, because the process whose `turn_complete` would end it is gone.
    ///
    /// `now` is the caller's clock, injected so tests need no real one.
    ///
    /// Answers whether it dropped the latch, and a caller that hears `true`
    /// calls [`publish_turn_latch`] once it has let the entry go: the row's
    /// copy of the latch is not this one, and left standing it says busy over
    /// a session [`Self::is_quiet`] calls idle.
    #[must_use = "a dropped latch is published, or the session row still reads busy"]
    pub fn reap_stuck_turn(&mut self, now: std::time::Instant) -> bool {
        if !self.turn_active {
            return false;
        }
        if self.child_pid.is_some() && self.child_start_time.is_some() {
            return false;
        }
        // No stamp at all is a turn this process inherited across a restart,
        // or one a path nobody foresaw opened. Either way there is nothing to
        // age it against, so it is stamped now and reaped a horizon later —
        // late, never forever.
        let Some(since) = self.turn_last_frame_at else {
            self.turn_last_frame_at = Some(now);
            return false;
        };
        if now.saturating_duration_since(since) <= JOB_REAP_HORIZON {
            return false;
        }
        warn!(
            target: "dev::ledger",
            event = "turn_reaped",
            session_id = %self.tug_session_id,
            opener = match self.turn_opener {
                Some(TurnOpener::Wake) => "wake",
                Some(TurnOpener::Prompt) => "prompt",
                None => "unknown",
            },
            "a turn went silent past the reap horizon with no claude child \
             under its bridge — the latch is dropped so the session cannot \
             read busy forever",
        );
        self.turn_active = false;
        self.turn_opener = None;
        self.turn_last_frame_at = None;
        self.quiesced.notify_waiters();
        true
    }

    /// When either reaper above would next drop something, or `None` with
    /// nothing for them to age. The arc runner sleeps to it rather than looking
    /// again on a timer. A turn with a child under its bridge is never reaped,
    /// so it never has a moment here.
    pub fn next_reap_at(&self) -> Option<std::time::Instant> {
        // Past the horizon, not at it: both reapers compare strictly.
        let past = JOB_REAP_HORIZON + std::time::Duration::from_millis(1);
        if !self.turn_active {
            return self.open_jobs.values().map(|job| job.since + past).min();
        }
        if self.child_pid.is_some() && self.child_start_time.is_some() {
            return None;
        }
        self.turn_last_frame_at.map(|since| since + past)
    }

    /// Stamp the turn in flight as alive. A no-op between turns, so a caller
    /// on a hot path need not ask first.
    pub fn touch_turn(&mut self) {
        if self.turn_active {
            self.turn_last_frame_at = Some(std::time::Instant::now());
        }
    }

    /// Note what the busy latch reads as the outermost replay bracket opens.
    /// Called by the merger at the counter's `0 → 1` edge, before it counts
    /// the bracket.
    pub fn note_replay_latch(&mut self) {
        self.replay_latch_found = Some(ReplayLatch {
            turn_active: self.turn_active,
            turn_opener: self.turn_opener,
            turn_id: self.turn_id.clone(),
            jobs: self.open_jobs.keys().cloned().collect(),
        });
    }

    /// Put the busy latch back as the outermost replay bracket found it, and
    /// answer whether anything had to move.
    ///
    /// Replay describes turns and jobs that ended with the session that ran
    /// them, so the entry a bracket closes on must read exactly as it read
    /// before the bracket opened. Every fold that could latch it is guarded on
    /// `replay_brackets_open == 0` — but a guard list is only complete until
    /// the next wire shape is added, and the incident was one missing entry in
    /// it. So the bracket's own close asserts the invariant rather than
    /// trusting the guards: whatever a replayed frame moved is put back here
    /// with a `warn!` naming what moved it ([B01]).
    ///
    /// Put back, not forced quiet. A catch-up asked for during a live turn
    /// opens its bracket over a latch the live turn set, and that turn's own
    /// end is still in claude's pipe behind the bracket, so clearing the latch
    /// would read the session idle for the rest of a turn that is running.
    /// A job the live session had open before the bracket is kept for the
    /// same reason; one the bracket added is dropped. A close with no latch
    /// noted — a stray `replay_complete` after the bracket already closed —
    /// moves nothing.
    pub fn restore_replay_latch(&mut self) -> bool {
        let Some(found) = self.replay_latch_found.take() else {
            return false;
        };
        let mut moved = false;
        if self.turn_active != found.turn_active
            || self.turn_opener != found.turn_opener
            || self.turn_id != found.turn_id
        {
            warn!(
                target: "dev::ledger",
                event = "replay_residue_cleared",
                session_id = %self.tug_session_id,
                field = "turn_active",
                kind = match self.turn_opener {
                    Some(TurnOpener::Wake) => "wake_started",
                    Some(TurnOpener::Prompt) => "user_message",
                    None => "unknown",
                },
                found = found.turn_active,
                "a replayed frame moved the turn latch — restored at the \
                 bracket's close to what it read when the bracket opened",
            );
            self.turn_active = found.turn_active;
            self.turn_opener = found.turn_opener;
            self.turn_id = found.turn_id;
            moved = true;
        }
        let added: Vec<String> = self
            .open_jobs
            .keys()
            .filter(|task| !found.jobs.contains(*task))
            .cloned()
            .collect();
        if !added.is_empty() {
            warn!(
                target: "dev::ledger",
                event = "replay_residue_cleared",
                session_id = %self.tug_session_id,
                field = "open_jobs",
                kind = "tool_use",
                jobs = ?added,
                "replayed frames left jobs open whose work died with the \
                 session that ran them — dropped at the bracket's close",
            );
            for task in &added {
                self.open_jobs.remove(task);
            }
            moved = true;
        }
        moved
    }
}

/// How long an open job may sit silent — no edge, no `task_progress` — after
/// its turn has ended before the reap drops it. Generous on purpose: a
/// backgrounded bash job emits no progress frames at all, so a tight horizon
/// would reap real work and offer its join early (Risk R01's residual is a
/// silent job longer than this, accepted as the cost of never wedging).
///
/// Read at both reap points — [`BusyProbe::busy_session_ids`], the recompute's read of
/// busyness, and the arc runner's `session_snapshot`, its read of one entry —
/// which is why it is visible past this module.
pub(crate) const JOB_REAP_HORIZON: std::time::Duration = std::time::Duration::from_secs(30 * 60);

/// How long after a client connects the orphan sweep waits before it judges
/// ([B07]).
///
/// Longer than a reconnect and shorter than a user noticing, which is the
/// whole of what the window has to be. A deck's re-announcement is a burst of
/// `spawn_session` frames landing within a second or two of the socket coming
/// up, so a minute is two orders of magnitude of headroom on the fast side;
/// and an orphan bridge is invisible until somebody goes looking for why a
/// session still reads live, which the incident shows takes hours. The one
/// session that may legitimately be held by nobody for longer — a headless
/// one, per `briefs/background-session-card-adoption-brief.md` — is excluded
/// by its card id rather than by waiting for it, so the window does not have
/// to cover that case at all.
pub(super) const BRIDGE_ORPHAN_SETTLE: std::time::Duration = std::time::Duration::from_secs(60);

/// The one write path for a turn latch from outside this module: it writes the
/// entry and records the set, so the entry's latch and the session row's copy
/// of it cannot part.
///
/// `edit` runs under the entry's lock with a [`TurnLatchEdit`], the only handle
/// that can set the latch, and changes whatever else the edge changes in the
/// same guard and in its own order — a conditional edge (a turn end inside a
/// replay bracket moves nothing) simply does not set it. The record is made
/// after the guard is released, by [`publish_turn_latch`], which reads the
/// latch back and records it under the entry's claude id: two writers racing
/// each publish what stands when they look, so the last record is the last
/// write. The recorder pushes the row only when the latch moved, so a caller
/// need not know whether its edge changed anything.
pub(crate) async fn write_turn_latch(
    sessions_recorder: &Arc<dyn SessionsRecorder>,
    ledger_entry: &Arc<Mutex<LedgerEntry>>,
    edit: impl FnOnce(&mut TurnLatchEdit<'_>),
) {
    edit_turn_latch(ledger_entry, edit).await;
    publish_turn_latch(sessions_recorder, ledger_entry).await;
}

/// The guard half of [`write_turn_latch`]: `edit` runs under the entry's lock
/// with a [`TurnLatchEdit`], and nothing is recorded. **The caller owes
/// [`publish_turn_latch`]** once it has done whatever has to happen between
/// the edit and the record.
///
/// It exists for the merger alone, which moves the latch *before* it forwards
/// the frame that moved it — so a card that hears `turn_complete` and sends a
/// queued prompt at once finds the latch already closed when that prompt
/// reaches the dispatcher — and pushes the row *after* the forward. Every
/// other writer goes through [`write_turn_latch`].
pub(super) async fn edit_turn_latch(
    ledger_entry: &Arc<Mutex<LedgerEntry>>,
    edit: impl FnOnce(&mut TurnLatchEdit<'_>),
) {
    let mut entry = ledger_entry.lock().await;
    edit(&mut TurnLatchEdit { entry: &mut entry });
}

/// A ledger entry held by [`write_turn_latch`]: the entry itself, through
/// `Deref`, plus the one setter for its turn latch. It exists only inside that
/// function, so a latch set through it is a latch that gets recorded.
pub(crate) struct TurnLatchEdit<'a> {
    entry: &'a mut LedgerEntry,
}

impl TurnLatchEdit<'_> {
    /// Open the latch, naming the turn on its closed → open edge only: a
    /// prompt that reaches an open latch (a steering message) keeps the id of
    /// the turn it joined.
    pub(crate) fn open_turn(&mut self, id: Option<String>) {
        if !self.entry.turn_active {
            self.entry.turn_id = id;
        }
        self.entry.turn_active = true;
        // A new turn is a new answer: the refusal the last one ended in no
        // longer describes the session.
        self.entry.turn_usage_limit = None;
    }

    /// Close the latch. The turn's id is kept, so the row still names the
    /// turn that ended.
    pub(crate) fn close_turn(&mut self) {
        self.entry.turn_active = false;
    }

    /// One submission's move through claude's input queue. `queued` holds
    /// it; any other state lets it go. A submission claude `started` while
    /// the latch is closed is a turn of its own that claude ran from its
    /// queue after the turn it waited behind ended, so it opens the latch,
    /// named by the submission as a dispatched prompt's turn is. Started
    /// into an open latch, it was steered into the running turn and changes
    /// nothing. Returns whether the latch opened.
    pub(crate) fn command_moved(&mut self, submission: &str, state: &str) -> bool {
        if state == "queued" {
            self.entry.queued_commands.insert(submission.to_owned());
            return false;
        }
        self.entry.queued_commands.remove(submission);
        if state != "started" || self.entry.turn_active {
            return false;
        }
        self.open_turn(Some(submission.to_owned()));
        self.entry.turn_opener = Some(TurnOpener::Prompt);
        self.entry.touch_turn();
        true
    }
}

impl std::ops::Deref for TurnLatchEdit<'_> {
    type Target = LedgerEntry;
    fn deref(&self) -> &LedgerEntry {
        self.entry
    }
}

impl std::ops::DerefMut for TurnLatchEdit<'_> {
    fn deref_mut(&mut self) -> &mut LedgerEntry {
        self.entry
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    /// An open job stamped `since`, of the kind most of these tests are about:
    /// a backgrounded `Bash` command. The kind is recorded at the launch
    /// ([P03]), and a test that reaches into `open_jobs` directly is standing in
    /// for that launch.
    fn bash_job(since: std::time::Instant) -> OpenJob {
        OpenJob {
            since,
            kind: JobKind::Bash,
            from_roster: false,
            follow: Default::default(),
        }
    }

    /// The whole point of the pair: a turn that ends with a test sweep still
    /// running has finished nothing.
    #[test]
    fn quiet_is_the_turn_and_the_jobs_together() {
        let mut entry = LedgerEntry::new(
            TugSessionId::new("s1".to_owned()),
            WorkspaceKey::from_test_str("/proj"),
            std::path::PathBuf::from("/proj"),
            SessionMode::New,
            CrashBudget::new(3, Duration::from_secs(60)),
        );
        assert!(entry.is_quiet(), "a seated, idle session is quiet");

        entry.turn_active = true;
        assert!(!entry.is_quiet());

        // The model stops speaking, but it backgrounded a test sweep first.
        entry
            .open_jobs
            .insert("t1".to_owned(), bash_job(std::time::Instant::now()));
        entry.turn_active = false;
        assert!(!entry.is_quiet(), "the turn ended; the work did not");

        entry.open_jobs.remove("t1");
        assert!(entry.is_quiet());
    }

    /// The bracket's close is an assertion, not a hope ([B01]). Whatever a
    /// replayed frame latched — a turn flag, an open job — is cleared when the
    /// outermost bracket closes, so a guard list that is not complete costs a
    /// session that reads quiet early rather than one wedged busy forever.
    #[test]
    fn a_bracket_close_clears_whatever_replay_latched() {
        let mut entry = LedgerEntry::new(
            TugSessionId::new("s1".to_owned()),
            WorkspaceKey::from_test_str("/proj"),
            std::path::PathBuf::from("/proj"),
            SessionMode::Resume,
            CrashBudget::new(3, Duration::from_secs(60)),
        );
        // An entry replay left alone owes nothing, and says so.
        entry.note_replay_latch();
        assert!(!entry.restore_replay_latch(), "a quiet entry is untouched");

        // Some unguarded fold latched both facts `is_quiet` reads.
        entry.note_replay_latch();
        entry.turn_active = true;
        entry.turn_opener = Some(TurnOpener::Wake);
        entry
            .open_jobs
            .insert("t1".to_owned(), bash_job(std::time::Instant::now()));

        assert!(entry.restore_replay_latch(), "residue is reported cleared");
        assert!(entry.is_quiet(), "the bracket closes on a quiet entry");
        assert_eq!(entry.turn_opener, None, "the opener goes with the turn");
    }

    /// The latch names its turn on the open edge and nowhere else ([P01]): a
    /// steering message into an open turn keeps the first id, a close keeps
    /// it so an idle reading says which turn ended, and the next open names
    /// the next turn.
    #[test]
    fn the_latch_names_its_turn_on_the_open_edge_and_keeps_it_closed() {
        let mut entry = LedgerEntry::new(
            TugSessionId::new("s1".to_owned()),
            WorkspaceKey::from_test_str("/proj"),
            std::path::PathBuf::from("/proj"),
            SessionMode::New,
            CrashBudget::new(3, Duration::from_secs(60)),
        );
        assert_eq!(entry.turn_id(), None, "a fresh entry names no turn");

        TurnLatchEdit { entry: &mut entry }.open_turn(Some("t1".to_owned()));
        assert!(entry.turn_active());
        assert_eq!(entry.turn_id(), Some("t1"));

        TurnLatchEdit { entry: &mut entry }.open_turn(Some("steer".to_owned()));
        assert_eq!(
            entry.turn_id(),
            Some("t1"),
            "steering does not rename the turn"
        );

        TurnLatchEdit { entry: &mut entry }.close_turn();
        assert!(!entry.turn_active());
        assert_eq!(
            entry.turn_id(),
            Some("t1"),
            "the close keeps the turn it ended"
        );

        TurnLatchEdit { entry: &mut entry }.open_turn(Some("t2".to_owned()));
        assert_eq!(
            entry.turn_id(),
            Some("t2"),
            "the next open names the next turn"
        );
    }

    /// **A prompt claude holds in its queue keeps the session busy, and the
    /// turn it runs opens the latch.** A prompt sent into a running turn is
    /// `queued`; when the running turn ends and closes the latch, the session
    /// is still not quiet, and the queued prompt's `started` opens the latch
    /// for its own turn. A prompt steered into an open turn opens nothing,
    /// and a queued prompt claude drops lets the session go quiet.
    #[test]
    fn a_queued_prompt_is_a_turn_still_to_run() {
        let mut entry = LedgerEntry::new(
            TugSessionId::new("s1".to_owned()),
            WorkspaceKey::from_test_str("/proj"),
            std::path::PathBuf::from("/proj"),
            SessionMode::New,
            CrashBudget::new(3, Duration::from_secs(60)),
        );
        let mut latch = TurnLatchEdit { entry: &mut entry };
        latch.open_turn(Some("notice".to_owned()));
        assert!(!latch.command_moved("notice", "started"), "already open");
        assert!(!latch.command_moved("say", "queued"));
        latch.close_turn();
        assert!(!latch.turn_active());
        assert!(
            !latch.is_quiet(),
            "the turn ended with a prompt still to run"
        );

        assert!(
            latch.command_moved("say", "started"),
            "its turn opens the latch"
        );
        assert!(latch.turn_active());
        assert_eq!(latch.turn_id(), Some("say"));
        latch.close_turn();
        assert!(!latch.command_moved("say", "completed"));
        assert!(latch.is_quiet());

        // Steered: queued and started inside the open turn, ending with it.
        latch.open_turn(Some("t3".to_owned()));
        latch.command_moved("steer", "queued");
        assert!(!latch.command_moved("steer", "started"));
        assert_eq!(
            latch.turn_id(),
            Some("t3"),
            "steering does not rename the turn"
        );
        latch.close_turn();
        latch.command_moved("steer", "completed");
        assert!(latch.is_quiet());

        // A queued prompt claude drops is no turn to wait for.
        latch.command_moved("gone", "queued");
        assert!(!latch.is_quiet());
        assert!(!latch.command_moved("gone", "discarded"));
        assert!(latch.is_quiet());
    }

    /// A replayed frame that renamed the latch's turn is put back at the
    /// bracket's close, with the flag and the opener.
    #[test]
    fn a_bracket_close_restores_the_turn_id_it_found() {
        let mut entry = LedgerEntry::new(
            TugSessionId::new("s1".to_owned()),
            WorkspaceKey::from_test_str("/proj"),
            std::path::PathBuf::from("/proj"),
            SessionMode::Resume,
            CrashBudget::new(3, Duration::from_secs(60)),
        );
        TurnLatchEdit { entry: &mut entry }.open_turn(Some("live".to_owned()));
        TurnLatchEdit { entry: &mut entry }.close_turn();

        entry.note_replay_latch();
        // An unguarded fold inside the bracket opened and named a turn.
        entry.turn_active = true;
        entry.turn_id = Some("replayed".to_owned());
        assert!(
            entry.restore_replay_latch(),
            "what replay moved is reported"
        );
        assert!(!entry.turn_active());
        assert_eq!(entry.turn_id(), Some("live"), "the id the bracket found");

        // A bracket that only renamed the turn is residue too.
        entry.note_replay_latch();
        entry.turn_id = Some("replayed".to_owned());
        assert!(entry.restore_replay_latch());
        assert_eq!(entry.turn_id(), Some("live"));
    }

    /// A catch-up asked for mid-turn opens its bracket over the live turn's
    /// latch, and the live turn's own end is still behind the bracket in
    /// claude's pipe. So the close puts back what it found: the turn stays
    /// busy, a job the live session had open stays open, and only what the
    /// replay itself latched is dropped ([B03]).
    #[test]
    fn a_bracket_close_restores_the_live_turn_it_found() {
        let mut entry = LedgerEntry::new(
            TugSessionId::new("s1".to_owned()),
            WorkspaceKey::from_test_str("/proj"),
            std::path::PathBuf::from("/proj"),
            SessionMode::Resume,
            CrashBudget::new(3, Duration::from_secs(60)),
        );
        let now = std::time::Instant::now();
        // The live turn: a prompt opened it, and it backgrounded a job.
        entry.turn_active = true;
        entry.turn_opener = Some(TurnOpener::Prompt);
        entry.open_jobs.insert("live".to_owned(), bash_job(now));

        entry.note_replay_latch();
        // Inside the bracket an unguarded fold moves the opener and opens a
        // historical job.
        entry.turn_opener = Some(TurnOpener::Wake);
        entry.open_jobs.insert("replayed".to_owned(), bash_job(now));

        assert!(
            entry.restore_replay_latch(),
            "what replay moved is reported"
        );
        assert!(entry.turn_active, "the live turn is still running");
        assert_eq!(entry.turn_opener, Some(TurnOpener::Prompt));
        assert!(entry.open_jobs.contains_key("live"), "the live job is kept");
        assert!(
            !entry.open_jobs.contains_key("replayed"),
            "the replayed job is dropped"
        );

        // A bracket that moved nothing over a live turn reports nothing and
        // leaves the turn alone.
        entry.note_replay_latch();
        assert!(!entry.restore_replay_latch());
        assert!(entry.turn_active);

        // A stray close, with the latch already spent, moves nothing either —
        // even over a turn opened after the bracket closed.
        entry.open_jobs.insert("later".to_owned(), bash_job(now));
        assert!(!entry.restore_replay_latch(), "a stray close is a no-op");
        assert!(entry.open_jobs.contains_key("later"));
    }

    /// The guarantee layer: whatever wire shape the fixtures have not
    /// captured, a job that goes silent past the horizon with its turn ended
    /// is dropped, so `holders_busy` degrades to *late*, never *forever*.
    #[test]
    fn a_stale_job_is_reaped_and_a_fresh_one_is_not() {
        let mut entry = LedgerEntry::new(
            TugSessionId::new("s1".to_owned()),
            WorkspaceKey::from_test_str("/proj"),
            std::path::PathBuf::from("/proj"),
            SessionMode::New,
            CrashBudget::new(3, Duration::from_secs(60)),
        );
        let now = std::time::Instant::now();
        entry.open_jobs.insert("t1".to_owned(), bash_job(now));
        entry.turn_active = false;

        // Within the horizon the job still holds the session busy.
        entry.reap_stuck_jobs(now + Duration::from_secs(60));
        assert!(!entry.is_quiet(), "a fresh job is work, not a wedge");

        // Past it, the job is gone and the session reads quiet.
        entry.reap_stuck_jobs(now + JOB_REAP_HORIZON + Duration::from_secs(1));
        assert!(entry.open_jobs.is_empty());
        assert!(entry.is_quiet(), "late, never forever");
    }

    /// **[B02].** The turn flag ages out the way a job does, and on the same
    /// terms: silent past the horizon with no claude child under its bridge.
    #[test]
    fn a_turn_with_no_child_is_reaped_past_the_horizon() {
        let mut entry = LedgerEntry::new(
            TugSessionId::new("s1".to_owned()),
            WorkspaceKey::from_test_str("/proj"),
            std::path::PathBuf::from("/proj"),
            SessionMode::Resume,
            CrashBudget::new(3, Duration::from_secs(60)),
        );
        let now = std::time::Instant::now();
        entry.turn_active = true;
        entry.turn_opener = Some(TurnOpener::Wake);
        entry.turn_last_frame_at = Some(now);

        // Inside the horizon the turn stands. A turn is a turn until it is
        // demonstrably not one.
        assert!(!entry.reap_stuck_turn(now + Duration::from_secs(60)));
        assert!(entry.turn_active, "a fresh turn is work, not a wedge");

        assert!(
            entry.reap_stuck_turn(now + JOB_REAP_HORIZON + Duration::from_secs(1)),
            "a reap says it dropped the latch, so its caller publishes"
        );
        assert!(!entry.turn_active, "late, never forever");
        assert_eq!(entry.turn_opener, None, "the opener goes with the turn");
        assert!(entry.is_quiet());
    }

    /// And the condition that makes it safe: a turn whose bridge still has a
    /// claude child is a turn somebody is running, however quiet the wire.
    /// The incident's own audit turn ran for hours with a live child.
    #[test]
    fn a_long_turn_with_a_live_child_is_never_reaped() {
        let mut entry = LedgerEntry::new(
            TugSessionId::new("s1".to_owned()),
            WorkspaceKey::from_test_str("/proj"),
            std::path::PathBuf::from("/proj"),
            SessionMode::Resume,
            CrashBudget::new(3, Duration::from_secs(60)),
        );
        let now = std::time::Instant::now();
        entry.turn_active = true;
        entry.turn_last_frame_at = Some(now);
        entry.child_pid = Some(63836);
        entry.child_start_time = Some(1_700_000_000);

        assert!(!entry.reap_stuck_turn(now + JOB_REAP_HORIZON * 20));
        assert!(
            entry.turn_active,
            "a turn with a claude child under its bridge is never reaped",
        );
    }

    /// A turn with no stamp — one inherited across a restart, or opened by a
    /// path nobody foresaw — is clocked from the first sweep that sees it
    /// rather than reaped on sight or left forever.
    #[test]
    fn an_unstamped_turn_is_clocked_before_it_is_reaped() {
        let mut entry = LedgerEntry::new(
            TugSessionId::new("s1".to_owned()),
            WorkspaceKey::from_test_str("/proj"),
            std::path::PathBuf::from("/proj"),
            SessionMode::Resume,
            CrashBudget::new(3, Duration::from_secs(60)),
        );
        let now = std::time::Instant::now();
        entry.turn_active = true;
        assert_eq!(entry.turn_last_frame_at, None);

        assert!(!entry.reap_stuck_turn(now));
        assert!(
            entry.turn_active,
            "the first sweep clocks it, never reaps it"
        );
        assert_eq!(entry.turn_last_frame_at, Some(now));

        assert!(entry.reap_stuck_turn(now + JOB_REAP_HORIZON + Duration::from_secs(1)));
        assert!(!entry.turn_active);
    }

    /// `touch_turn` is the clock's one writer on the hot path, and it asks
    /// nothing of its caller: between turns it does nothing at all.
    #[test]
    fn touching_a_turn_that_is_not_running_stamps_nothing() {
        let mut entry = LedgerEntry::new(
            TugSessionId::new("s1".to_owned()),
            WorkspaceKey::from_test_str("/proj"),
            std::path::PathBuf::from("/proj"),
            SessionMode::Resume,
            CrashBudget::new(3, Duration::from_secs(60)),
        );
        entry.touch_turn();
        assert_eq!(entry.turn_last_frame_at, None, "no turn, no clock");

        entry.turn_active = true;
        entry.touch_turn();
        assert!(entry.turn_last_frame_at.is_some());
    }

    /// A live turn keeps the reaper off entirely — a long turn's own silence
    /// is not a stuck job.
    #[test]
    fn the_reap_waits_for_the_turn_to_end() {
        let mut entry = LedgerEntry::new(
            TugSessionId::new("s1".to_owned()),
            WorkspaceKey::from_test_str("/proj"),
            std::path::PathBuf::from("/proj"),
            SessionMode::New,
            CrashBudget::new(3, Duration::from_secs(60)),
        );
        let now = std::time::Instant::now();
        entry.open_jobs.insert("t1".to_owned(), bash_job(now));
        entry.turn_active = true;
        entry.reap_stuck_jobs(now + JOB_REAP_HORIZON + Duration::from_secs(1));
        assert_eq!(entry.open_jobs.len(), 1, "mid-turn, nothing is reaped");
    }
}
