//! Agent bridge module
//!
//! Per-session relay between the supervisor and a tugcode subprocess. Each
//! live Claude Code session runs an instance of [`run_session_bridge`], which
//! spawns the configured subprocess, performs the protocol handshake, and
//! relays CODE_INPUT frames to stdin and splice-stamped stdout lines to the
//! supervisor's merger channel.
//!
//! Subprocess spawning is abstracted behind [`ChildSpawner`] so unit tests
//! can simulate crash loops, handshake failures, and `session_init` emissions
//! without actually executing a binary.

use std::collections::{HashMap, VecDeque};
use std::io;
use std::path::{Path, PathBuf};
use std::pin::Pin;
use std::process::Stdio;
use std::sync::Arc;
use std::sync::atomic::{AtomicBool, Ordering};
use std::time::{Duration, Instant};
use tugcore::engine::Engine;
use tugcore::instance::Paths;

use futures::FutureExt;
use tokio::io::{AsyncBufReadExt, AsyncRead, AsyncWrite, AsyncWriteExt, BufReader, Lines};
use tokio::process::Command;
use tokio::sync::{Mutex, broadcast, mpsc, watch};
use tokio::time::sleep;
use tokio_util::sync::CancellationToken;
use tracing::{debug, error, info, warn};
use tugcast_core::protocol::{FeedId, Frame, TugSessionId};

use super::agent_supervisor::{
    LedgerEntry, SessionRecord, SessionsRecorder, SpawnState, TurnOpener,
    build_session_state_frame, offload_recorder, publish_turn_latch, submission_id_of,
    write_turn_latch,
};
use super::attribution::{
    CMD_ORIGIN, CommandClaims, DeclaredPromotions, InspectedReplayBatch, InspectedToolResult,
    InspectedToolUse, OpenBracket, PendingCalls, PendingCmd, PendingCmds, RECEIPT_MARKER,
    bash_command_for_tool, canonicalize_declared, declared_ops_for_command, exact_op_for_tool,
    file_path_for_tool, file_repo_root, hunk_spans, op_for_declared_kind, op_for_receipt,
    parse_receipt_line, repo_root_for, snapshot_worktree, spans_for_tool_input, top_level_type,
};
use super::code::{parse_code_input, splice_tug_session_id};
use super::openai_auth::{InUse, OPENAI_API_KEY_ENV, OpenaiCredential, account_wire};
use crate::path_resolver::CanonicalPath;
use tugarc_core::arc::{ArcStage, append_arc_owner, append_arc_stage};
use tugchanges_core::shell_ops::DeclaredKind;

// ---------------------------------------------------------------------------
// CrashBudget
// ---------------------------------------------------------------------------

/// Crash budget tracking
#[derive(Debug)]
pub struct CrashBudget {
    timestamps: VecDeque<Instant>,
    max_crashes: usize,
    window: Duration,
}

impl CrashBudget {
    /// Create a new crash budget
    pub fn new(max_crashes: usize, window: Duration) -> Self {
        Self {
            timestamps: VecDeque::new(),
            max_crashes,
            window,
        }
    }

    /// Record a crash and return true if budget is exhausted
    pub fn record_crash(&mut self) -> bool {
        let now = Instant::now();
        self.timestamps.push_back(now);

        // Remove crashes outside the window
        while let Some(&first) = self.timestamps.front() {
            if now.duration_since(first) > self.window {
                self.timestamps.pop_front();
            } else {
                break;
            }
        }

        self.is_exhausted()
    }

    /// Check if crash budget is exhausted
    pub fn is_exhausted(&self) -> bool {
        self.timestamps.len() >= self.max_crashes
    }
}

// ---------------------------------------------------------------------------
// resolve_tugcode_path
// ---------------------------------------------------------------------------

/// Resolve tugcode binary path
///
/// Priority order:
/// 1. CLI override if provided
/// 2. Sibling binary (next to current executable)
/// 3. PATH lookup
/// 4. `.ts` fallback via `bun run` (debug-only)
pub fn resolve_tugcode_path(cli_override: Option<&Path>) -> PathBuf {
    // CLI override has highest priority
    if let Some(path) = cli_override {
        return path.to_path_buf();
    }

    // Try sibling binary
    if let Ok(exe) = std::env::current_exe() {
        if let Some(parent) = exe.parent() {
            let sibling = parent.join("tugcode");
            if sibling.exists() {
                info!("Found tugcode sibling binary at {}", sibling.display());
                return sibling;
            }
        }
    }

    // Try PATH lookup
    if let Ok(path_var) = std::env::var("PATH") {
        for dir in path_var.split(':') {
            let candidate = PathBuf::from(dir).join("tugcode");
            if candidate.exists() {
                info!("Found tugcode in PATH at {}", candidate.display());
                return candidate;
            }
        }
    }

    // Fallback: bun-run the `.ts` source directly. Dev-only — a shipped
    // Tug.app bundles a compiled tugcode at Contents/MacOS/tugcode and
    // the sibling lookup above resolves it. Release tugcast that reaches
    // this point without finding a sibling or PATH binary is a bug.
    #[cfg(debug_assertions)]
    {
        info!("tugcode binary not found, falling back to bun run");
        crate::resources::source_tree().join("tugcode/src/main.ts")
    }
    #[cfg(not(debug_assertions))]
    panic!(
        "tugcode binary not found via sibling (Contents/MacOS/tugcode) or PATH; \
         required in release builds"
    );
}

// ---------------------------------------------------------------------------
// SessionMode
// ---------------------------------------------------------------------------

/// User's choice of session mode on spawn. Threaded from the tugdeck
/// `spawn_session` CONTROL payload through the supervisor into
/// `ChildSpawner::spawn_child`, which surfaces it as a `--session-mode`
/// CLI flag on the tugcode subprocess.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum SessionMode {
    /// Fresh Claude session: tugcode passes `--session-id <id>` so
    /// claude claims the tugdeck-generated UUID as its own session id.
    New,
    /// Resume an existing session: tugcode passes `--resume <id>` so
    /// claude reopens the prior conversation under that same id.
    Resume,
}

impl SessionMode {
    /// CLI flag value for `--session-mode`.
    pub fn as_flag_value(&self) -> &'static str {
        match self {
            SessionMode::New => "new",
            SessionMode::Resume => "resume",
        }
    }

    /// JSON/wire identifier. Matches `as_flag_value` today; kept as a
    /// separate method so the two callers (tugcode CLI vs JSON ack)
    /// stay independently evolvable.
    pub fn as_wire_str(&self) -> &'static str {
        self.as_flag_value()
    }

    /// Decode a wire string (`"new"` / `"resume"`) into a `SessionMode`.
    /// Unknown / absent values default to `New`.
    pub fn from_wire_str(raw: Option<&str>) -> SessionMode {
        match raw {
            Some("resume") => SessionMode::Resume,
            _ => SessionMode::New,
        }
    }
}

// ---------------------------------------------------------------------------
// ChildSpawner abstraction
// ---------------------------------------------------------------------------

/// Pinned-boxed future produced by [`ChildSpawner::spawn_child`].
pub type SpawnFuture = Pin<Box<dyn std::future::Future<Output = io::Result<SessionChild>> + Send>>;

/// Number of trailing stderr lines retained per spawn for diagnostics.
/// On crash-budget exhaustion the bridge folds these into the errored
/// `SESSION_STATE` detail so the card surfaces *why* the subprocess died
/// (claude API failure, auth error, missing config) instead of an opaque
/// `crash_budget_exhausted`.
const STDERR_TAIL_CAP: usize = 40;

/// Grace period after a relay crash before snapshotting the subprocess
/// stderr tail. The dying child may flush a final error line (panic,
/// claude API failure) onto stderr *after* its stdout closes — the signal
/// the relay uses to detect the crash. This lets the stderr-forwarding
/// task drain those last lines so they make it into the errored detail.
const STDERR_DRAIN_GRACE: Duration = Duration::from_millis(50);

/// Thin boxed wrapper around an active subprocess' stdin/stdout. The
/// `_keepalive` field owns whatever handle is needed to keep the child alive
/// and cleaned up on drop (e.g., `tokio::process::Child` with
/// `kill_on_drop(true)`).
pub struct SessionChild {
    pub stdin: Box<dyn AsyncWrite + Send + Unpin>,
    pub stdout: Box<dyn AsyncRead + Send + Unpin>,
    /// OS pid of the spawned tugcode child, captured at spawn for the
    /// activity sampler's subtree root ([P08], [P20]). `None` for mock
    /// spawners that don't back a real process.
    pub pid: Option<u32>,
    pub _keepalive: Box<dyn std::any::Any + Send>,
    /// Ring of the last [`STDERR_TAIL_CAP`] stderr lines this subprocess
    /// emitted, populated by the stderr-forwarding task. Read by
    /// `run_session_bridge` after a crash to attach the real failure
    /// reason to the errored frame. Mock spawners leave it empty.
    pub stderr_tail: Arc<parking_lot::Mutex<VecDeque<String>>>,
}

/// Abstraction over subprocess spawning so the supervisor can inject a
/// mock in unit tests without a real binary on disk. Production uses
/// [`TugcodeSpawner`].
///
/// `spawn_child` takes everything about one spawn in one [`SpawnRequest`],
/// including the target `project_dir`, rather than capturing any of it at
/// spawner construction. A single spawner instance services every session,
/// each with its own workspace. The request is owned, so an implementation
/// moves it into the returned `SpawnFuture`, which outlives the call frame.
pub trait ChildSpawner: Send + Sync + 'static {
    fn spawn_child(&self, request: SpawnRequest) -> SpawnFuture;
}

/// Everything one spawn of a session's child is told: which engine runs it,
/// where, under which id, and the state it is born holding.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct SpawnRequest {
    /// The user-typed path tugdeck sent in the `spawn_session` CONTROL
    /// payload; tugcode uses it as the subprocess cwd.
    pub project_dir: PathBuf,
    /// The single identifier for this session: the same UUID that tugdeck
    /// pre-generated for fresh spawns (or picked from the sessions record
    /// for resume), that tugcast uses as the feed routing key, and that
    /// claude adopts as its own session id (via `--session-id` for new,
    /// `--resume` for resume).
    pub session_id: String,
    /// The user's new-vs-resume choice from the Dev picker. Forwarded to
    /// tugcode as `--session-mode new|resume`.
    pub session_mode: SessionMode,
    /// The engine that runs this segment, read off its ledger entry.
    /// Forwarded to tugcode as `--engine <name>`.
    pub engine: Engine,
    /// The persisted engine thread id for resume spawns whose id has
    /// diverged from `session_id` (e.g., after a fork). When `Some`, tugcode
    /// forwards it to claude as `--resume <id>` instead of falling back to
    /// `session_id`. `None` for fresh spawns and for resume spawns whose id
    /// was never captured (in which case tugcode still uses `session_id` for
    /// `--resume`, which works for un-forked sessions because their two ids
    /// match).
    pub resume_engine_session_id: Option<String>,
    /// The deck-wide / per-card default permission mode tugdeck resolved at
    /// spawn time. Forwarded to tugcode as `--permission-mode <mode>` so the
    /// spawned claude process starts in the right mode. `None` when tugdeck
    /// sent no mode (older client, or a card with no configured default).
    pub permission_mode: Option<String>,
    /// The conversation a directory change forks from, forwarded as
    /// `--relocate-from` / `--relocate-from-dir`. `None` for every session
    /// that did not move.
    pub relocate_from: Option<RelocateOrigin>,
    /// The folders the session was granted beyond its own directory, in
    /// grant order, forwarded as one `--granted-dir` each so tugcode spawns
    /// claude with them. Empty for a session granted none.
    pub granted_dirs: Vec<String>,
    /// The reasoning-effort level tugdeck resolved for the card at spawn
    /// time, kept on the ledger entry and moved by a live `effort_change`
    /// frame. Forwarded to tugcode as `--effort <level>` so the first claude
    /// starts at it rather than at the default and being respawned to apply
    /// it. `None` when the card has no level (no per-card level, no default).
    pub effort: Option<String>,
    /// True on every spawn after the loop's first: the child before this one
    /// died. Forwarded as `--crash-respawn`, so tugcode re-creates a session
    /// claude never wrote to disk instead of resuming it. A segment killed
    /// before its first message has no conversation file, and `--resume` of
    /// it is "No conversation found".
    pub crash_respawn: bool,
    /// What a Codex child spends, handed to tugcode in its environment and
    /// nowhere else. `None` for every other engine. Its `Debug` shows no
    /// secret, so neither does this request's.
    pub openai_credential: Option<OpenaiCredential>,
}

#[cfg(test)]
impl SpawnRequest {
    /// A request for a session on the default engine holding nothing beyond
    /// its directory, id and mode; a test sets the rest by name. Production
    /// names every field, so a field added later cannot be left defaulted.
    pub fn new(
        project_dir: impl Into<PathBuf>,
        session_id: impl Into<String>,
        session_mode: SessionMode,
    ) -> Self {
        Self {
            project_dir: project_dir.into(),
            session_id: session_id.into(),
            session_mode,
            engine: Engine::default(),
            resume_engine_session_id: None,
            permission_mode: None,
            relocate_from: None,
            granted_dirs: Vec::new(),
            effort: None,
            crash_respawn: false,
            openai_credential: None,
        }
    }
}

/// The conversation a directory change forks from: the parent's claude id and
/// the directory its transcript lives under. Carried on a moved session's
/// ledger entry for as long as the fork is unwritten, and forwarded to tugcode
/// as `--relocate-from <id> --relocate-from-dir <dir>` on every spawn, so a
/// respawn or relaunch before the first turn re-forks rather than starting
/// empty ([P03]).
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct RelocateOrigin {
    pub parent_session_id: String,
    pub parent_project_dir: String,
}

/// Production spawner: launches `tugcode --dir <project_dir>` (or the bun
/// fallback when the resolved path ends in `.ts`).
///
/// Stateless with respect to `project_dir` — the supervisor
/// passes the target workspace to each `spawn_child` call. The only
/// captured state is the path to the tugcode binary.
pub struct TugcodeSpawner {
    pub tugcode_path: PathBuf,
}

impl TugcodeSpawner {
    pub fn new(tugcode_path: PathBuf) -> Self {
        Self { tugcode_path }
    }
}

/// Resolve the `(program, args)` pair for invoking tugcode at `tugcode_path`
/// for one spawn. Pure helper extracted so unit tests can assert the exact
/// argv without spawning a real subprocess.
///
/// - Paths ending in `.ts` are run via `bun run <path>` (dev fallback).
/// - Anything else is invoked directly.
///
/// The returned args vector always carries
/// `["--dir", <project_dir>, "--session-id", <uuid>, "--engine", <name>, "--session-mode", <new|resume>]`,
/// and additionally `["--resume-session", <engine_session_id>]` when
/// `resume_engine_session_id` is `Some` (only emitted for resume spawns
/// whose thread id has diverged from `session_id`), one
/// `["--granted-dir", <path>]` per folder in `granted_dirs`,
/// `["--effort", <level>]` when `effort` is `Some`, and `--crash-respawn`
/// last on a respawn.
pub(crate) fn build_tugcode_command(
    tugcode_path: &Path,
    request: &SpawnRequest,
) -> (String, Vec<String>) {
    let (program, mut args): (String, Vec<String>) =
        if tugcode_path.extension().and_then(|s| s.to_str()) == Some("ts") {
            (
                "bun".to_string(),
                vec!["run".to_string(), tugcode_path.display().to_string()],
            )
        } else {
            (
                tugcode_path
                    .to_str()
                    .map(|s| s.to_string())
                    .unwrap_or_else(|| "tugcode".to_string()),
                Vec::new(),
            )
        };
    args.push("--dir".to_string());
    args.push(request.project_dir.display().to_string());
    args.push("--session-id".to_string());
    args.push(request.session_id.clone());
    // The engine is always named, so tugcode never has to guess which one a
    // session runs on; tugcode itself defaults to Claude only for a harness
    // that predates the flag.
    args.push("--engine".to_string());
    args.push(request.engine.as_str().to_string());
    args.push("--session-mode".to_string());
    args.push(request.session_mode.as_flag_value().to_string());
    // A directory change's origin rides beside `--session-mode new`: tugcode
    // forks from it until the fork's JSONL exists. Absent, the argv is exactly
    // what it was before directory changes existed.
    if let Some(origin) = &request.relocate_from {
        args.push("--relocate-from".to_string());
        args.push(origin.parent_session_id.clone());
        args.push("--relocate-from-dir".to_string());
        args.push(origin.parent_project_dir.clone());
    }
    if let Some(id) = &request.resume_engine_session_id {
        args.push("--resume-session".to_string());
        args.push(id.clone());
    }
    // The deck-wide / per-card default permission mode tugdeck resolved at
    // spawn time, forwarded so the spawned claude process starts in the
    // right mode rather than tugcode's hardcoded fallback (`--permission-mode`
    // is fixed at spawn; a post-spawn `permission_mode` frame can only change
    // it at runtime, racing the first turn). `None` when tugdeck sent no
    // mode (older client, or a card with neither a per-card mode nor a
    // configured default) — tugcode then keeps its own default.
    if let Some(mode) = &request.permission_mode {
        args.push("--permission-mode".to_string());
        args.push(mode.clone());
    }
    // The folders the session was granted, read off its ledger row, so a
    // resume across launches or a crash respawn spawns claude able to reach
    // them. Absent for a session granted none, which is the argv it had
    // before grants existed.
    for dir in &request.granted_dirs {
        args.push("--granted-dir".to_string());
        args.push(dir.clone());
    }
    // The card's reasoning effort, so the first claude is spawned at it. A
    // level applied after spawn costs a respawn, and on a new card that
    // respawn landed over its first prompt. Absent, the argv is the one it was
    // before effort rode the spawn.
    if let Some(level) = &request.effort {
        args.push("--effort".to_string());
        args.push(level.clone());
    }
    if request.crash_respawn {
        args.push("--crash-respawn".to_string());
    }
    (program, args)
}

/// The variable a Codex child's credential reaches tugcode in, whichever
/// account it is from. tugcode reads it once, removes it from its own
/// environment, and gives it to `codex` under the name Codex reads.
pub const OPENAI_ACCESS_TOKEN_ENV: &str = "TUG_OPENAI_ACCESS_TOKEN";

/// Which account that credential is from: `plan` or `key`.
pub const OPENAI_ACCOUNT_ENV: &str = "TUG_OPENAI_ACCOUNT";

/// When a plan's token expires, in unix seconds. Unset for a key.
pub const OPENAI_TOKEN_EXPIRES_AT_ENV: &str = "TUG_OPENAI_TOKEN_EXPIRES_AT";

/// Where `codex` is, as tugcast resolved it, handed to a Codex child so
/// tugcode runs the same executable tugcast's readiness check found and
/// never resolves its own.
pub const CODEX_PATH_ENV: &str = "TUG_CODEX_PATH";

/// Put a session's credentials in its environment, and take out every one
/// that must not ride in from tugcast's own.
///
/// The Anthropic variables go so the claude CLI authenticates via
/// `~/.claude.json` (the user's Max/Pro subscription) rather than per-token
/// API billing, whatever the developer has exported for other work. Keep them
/// in sync with `AUTH_ENV_VARS` in
/// `tugrust/crates/tugcast/tests/common/catalog.rs` and the destructure in
/// `tugcode/src/spawn-config.ts::buildClaudeSpawnEnv`.
///
/// The `TUG_OPENAI_*` variables are tugcast's own channel to a Codex child:
/// removed so a value in tugcast's environment never rides into a session,
/// then set only for the spawn that was handed a credential.
///
/// `OPENAI_API_KEY` goes from a Codex session alone, so a key exported for
/// other work cannot be what the session spends. A Claude session keeps it,
/// where it can only be something the user's own commands read.
fn set_credential_env(
    command: &mut Command,
    engine: Engine,
    credential: Option<&OpenaiCredential>,
) {
    command
        .env_remove("ANTHROPIC_API_KEY")
        .env_remove("ANTHROPIC_AUTH_TOKEN")
        .env_remove("CLAUDE_CODE_OAUTH_TOKEN")
        .env_remove(OPENAI_ACCESS_TOKEN_ENV)
        .env_remove(OPENAI_ACCOUNT_ENV)
        .env_remove(OPENAI_TOKEN_EXPIRES_AT_ENV);
    match engine {
        Engine::Codex => {
            command.env_remove(OPENAI_API_KEY_ENV);
        }
        Engine::Claude => {}
    }
    if let Some(credential) = credential {
        command
            .env(OPENAI_ACCESS_TOKEN_ENV, credential.secret())
            .env(OPENAI_ACCOUNT_ENV, account_wire(credential.account()));
        if let Some(expires_at) = credential.expires_at() {
            command.env(OPENAI_TOKEN_EXPIRES_AT_ENV, expires_at.to_string());
        }
    }
}

impl ChildSpawner for TugcodeSpawner {
    fn spawn_child(&self, request: SpawnRequest) -> SpawnFuture {
        let tugcode_path = self.tugcode_path.clone();
        Box::pin(async move {
            let (cmd, args) = build_tugcode_command(&tugcode_path, &request);
            let SpawnRequest {
                project_dir,
                session_id,
                session_mode,
                resume_engine_session_id,
                openai_credential,
                engine,
                ..
            } = request;
            tracing::info!(
                target: "dev::session-lifecycle",
                event = "bridge.tugcode_spawn",
                tug_session_id = %session_id,
                session_mode = session_mode.as_wire_str(),
                resume_engine_session_id = resume_engine_session_id.as_deref().unwrap_or(""),
                cmd = %cmd,
                args = ?args,
                cwd = %project_dir.display(),
            );

            let mut command = Command::new(&cmd);
            // tugcode and the claude under it live as long as the session.
            // Sealed, they inherit nothing but their own three pipes: a
            // stray pipe end carried into them is held until the session
            // ends, and whoever reads that pipe waits as long.
            unsafe {
                command.pre_exec(|| {
                    tugcore::child_fds::seal_above_stdio();
                    Ok(())
                });
            }
            command.args(&args).env_remove(CODEX_PATH_ENV);
            set_credential_env(&mut command, engine, openai_credential.as_ref());
            // Only a Codex session is told where `codex` is.
            let codex_path = match engine {
                Engine::Codex => crate::feeds::openai_auth::codex_path(),
                Engine::Claude => None,
            };
            if let Some(path) = codex_path {
                command.env(CODEX_PATH_ENV, path);
            }
            let mut child = command
                // Self-identification for the session subprocess chain:
                // tugcode's `scrubbedEnv` passes this through unmodified
                // (it strips only the three auth keys above), and claude
                // forwards its environment to Bash tool calls — so a
                // skill or CLI run inside this session can read
                // `$TUG_SESSION_ID` to know which session it is. This is
                // load-bearing for `tugtool changes`, which keys the
                // file-event query on it. The value is the tug session id
                // (also passed as claude's `--session-id`, so the two
                // coincide).
                .env("TUG_SESSION_ID", &session_id)
                // The shell route's mark that a command is the user's own; a
                // Tug launched from that shell must not hand it to an engine.
                .env_remove("TUG_USER_SHELL")
                // Where this instance's session ledger is. tugcode reads it
                // through its own bun:sqlite handle — the pending-submission
                // journal and the wheel's record of what it put on the wire —
                // and it must be the ledger THIS tugcast opened. Resolving it
                // again in the child from its own inherited environment would
                // be the same answer by coincidence rather than by contract,
                // and was silently the wrong one once the ledger became
                // per-instance: the child fell back to the pre-instances
                // top-level file, which nothing writes any more.
                .envs(
                    tugcore::instance::resolve_sessions_db_path()
                        .map(|p| (tugcore::instance::ENV_SESSIONS_DB, p)),
                )
                .stdin(Stdio::piped())
                .stdout(Stdio::piped())
                .stderr(Stdio::piped())
                .kill_on_drop(true)
                .spawn()?;
            let stdin = child
                .stdin
                .take()
                .ok_or_else(|| io::Error::other("tugcode stdin not available"))?;
            let stdout = child
                .stdout
                .take()
                .ok_or_else(|| io::Error::other("tugcode stdout not available"))?;
            // Forward tugcode's stderr (which also carries Claude's
            // stderr via the `stderr: "inherit"` chain in
            // `tugcode/src/session.ts::spawnClaude`) into tugcast's
            // tracing log. Without this the subprocess stderr pipe
            // is lost to `launchd` when Tug.app is launched via
            // `open` (`just app`), and real errors (Claude API
            // failures, auth problems, missing configs) never reach
            // the operator. Each line is forwarded verbatim under
            // the `tugcast::tugcode_stderr` target so consumers can
            // grep by that tag.
            let stderr_tail: Arc<parking_lot::Mutex<VecDeque<String>>> =
                Arc::new(parking_lot::Mutex::new(VecDeque::new()));
            if let Some(stderr) = child.stderr.take() {
                let tail = Arc::clone(&stderr_tail);
                tokio::spawn(async move {
                    let mut lines = BufReader::new(stderr).lines();
                    loop {
                        match lines.next_line().await {
                            Ok(Some(line)) => {
                                tracing::warn!(
                                    target: "tugcast::tugcode_stderr",
                                    "{line}",
                                );
                                {
                                    let mut buf = tail.lock();
                                    buf.push_back(line);
                                    while buf.len() > STDERR_TAIL_CAP {
                                        buf.pop_front();
                                    }
                                }
                            }
                            Ok(None) => break,
                            Err(err) => {
                                tracing::warn!(
                                    target: "tugcast::tugcode_stderr",
                                    "stderr read error: {err}",
                                );
                                break;
                            }
                        }
                    }
                });
            }
            let pid = child.id();
            Ok(SessionChild {
                stdin: Box::new(stdin),
                stdout: Box::new(stdout),
                pid,
                _keepalive: Box::new(child),
                stderr_tail,
            })
        })
    }
}

// ---------------------------------------------------------------------------
// run_session_bridge — outer loop (spawn, handshake, relay, crash budget)
// ---------------------------------------------------------------------------

/// Outcome of a single relay iteration, consumed by [`run_session_bridge`]
/// to decide whether to re-spawn the subprocess or exit the session.
///
/// There is no `ClosedNormally` variant: stdout EOF on a tugcode subprocess
/// is indistinguishable from a crash at this layer (we have no way to read
/// the exit status without losing the ability to drain remaining stdout
/// lines), so orderly shutdowns come through the cancel path.
#[derive(Debug, PartialEq, Eq)]
pub enum RelayOutcome {
    /// Cancellation token fired or the merger receiver closed — bridge exits.
    Cancelled,
    /// Subprocess died abnormally (or closed stdout) — bridge records a
    /// crash and may retry up to the per-session crash budget.
    Crashed,
    /// Subprocess emitted `resume_failed` and then exited. The outer loop
    /// must NOT retry — re-spawning would just hit the same stale
    /// `--resume` id and loop until crash-budget exhausted. The bridge
    /// publishes `SESSION_STATE = errored { detail: "resume_failed" }`
    /// and tears down.
    ResumeFailed {
        stale_session_id: String,
        reason: String,
    },
    /// The relay stopped forwarding on purpose, because the child's sign-in
    /// is spent or about to be and a running child's token cannot be
    /// replaced. The bridge quiesces the child and starts another on a fresh
    /// token, resuming the same conversation; no crash is recorded. `held`
    /// is the `user_message` that was not forwarded, which the next child is
    /// given first.
    PlannedRestart { held: Option<Frame> },
}

/// The clock a token's expiry is read against, injected so a test drives
/// expiry instead of waiting an hour for it.
pub trait Clock: Send + Sync {
    /// Now, in unix seconds.
    fn now_unix(&self) -> i64;
}

/// The system clock. What every entry holds outside a test.
pub struct SystemClock;

impl Clock for SystemClock {
    fn now_unix(&self) -> i64 {
        std::time::SystemTime::now()
            .duration_since(std::time::UNIX_EPOCH)
            .map(|d| d.as_secs() as i64)
            .unwrap_or(0)
    }
}

/// Default retry backoff between crash-loop iterations.
pub const DEFAULT_RETRY_DELAY: Duration = Duration::from_secs(1);

/// How the bridge learns whether the session's engine is ready to run: its
/// binary is there and signed in.
///
/// The respawn auth gate below shells out to the real `claude` binary, which
/// makes its verdict a fact about the HOST rather than about the session: a
/// machine with no `claude` on `PATH` answers
/// [`AuthState::ClaudeMissing`](crate::feeds::claude_auth::AuthState::ClaudeMissing)
/// and the gate ends the bridge before the retry spawns. That is exactly right
/// in production, and it silently decides the outcome of any test about what a
/// retry spawns — which is how `a_crash_loop_respawn_carries_the_mode_the_session_is_in`
/// came to pass on a developer's Mac and fail on CI, where no `claude` exists.
///
/// So the probe is injected, for the reason [`run_session_bridge`]'s
/// `retry_delay` is: a test states the host fact it is not testing instead of
/// inheriting it. Every sibling crash test avoids the gate only by spending its
/// budget on the first crash, which is luck rather than a decision.
#[derive(Debug, Clone)]
pub enum AuthProbe {
    /// Ask the segment's own engine, read off the ledger entry at the respawn.
    /// What production passes. Claude's arm runs `claude auth status --json`.
    ByEngine,
    /// Answer without a subprocess. What a test passes to say which host it
    /// means — including a logged-out one, which no test could reach before.
    ///
    /// `cfg(test)` rather than `allow(dead_code)`: production has no honest use
    /// for a fixed verdict, and the arm existing only where it is constructed is
    /// what keeps the dead-code lint meaning something on this enum.
    #[cfg(test)]
    Fixed(Readiness),
    /// Hand each spawn the next credential in the queue, or refuse it. What a
    /// test about a credential's life passes; an empty queue hands out a plan
    /// token that never expires.
    #[cfg(test)]
    Credentials {
        queue: Arc<parking_lot::Mutex<VecDeque<Result<OpenaiCredential, Readiness>>>>,
        /// The test's own channel of account changes.
        changes: watch::Receiver<Option<InUse>>,
    },
}

/// One session's ear for a change of OpenAI account, and what its running
/// child spends. The default hears nothing.
#[derive(Default)]
struct AccountWatch {
    changes: Option<watch::Receiver<Option<InUse>>>,
    /// What the running child was started on. `None` for an engine that is
    /// handed no credential, which no change concerns.
    running: Option<InUse>,
    /// The user has left the running child's account, so it is to be
    /// replaced as soon as no turn is on it.
    left: bool,
}

impl AccountWatch {
    /// Called before a spawn reads its credential: whatever changed until
    /// now is in what it reads.
    fn about_to_spawn(&mut self) {
        if let Some(changes) = self.changes.as_mut() {
            changes.mark_unchanged();
        }
        self.left = false;
    }

    fn listening(&self) -> bool {
        self.changes.is_some() && self.running.is_some()
    }

    /// Wait for the next change and take in what it means for the running
    /// child. A change back to the child's own account undoes `left`.
    async fn changed(&mut self) {
        let Some(changes) = self.changes.as_mut() else {
            return std::future::pending().await;
        };
        if changes.changed().await.is_ok() {
            self.left = *changes.borrow_and_update() != self.running;
        } else {
            self.changes = None;
        }
    }
}

/// Whether an engine's session can start on this machine, in one vocabulary
/// for every engine. Each engine maps its own answer onto it.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum Readiness {
    Ready,
    /// The engine's program is not installed.
    Missing,
    /// It is installed, and older than Tug runs against.
    BelowFloor {
        installed: String,
        floor: String,
    },
    /// Installed, and nobody is signed in with a login that can be spent.
    SignedOut,
    /// A probe did not answer, so the state is not known either way.
    Unknown,
}

impl AuthProbe {
    /// Where the session hears that the user changed the OpenAI account.
    fn account_changes(&self) -> Option<watch::Receiver<Option<InUse>>> {
        match self {
            Self::ByEngine => Some(crate::feeds::openai_auth::account_changes()),
            #[cfg(test)]
            Self::Fixed(_) => None,
            #[cfg(test)]
            Self::Credentials { changes, .. } => Some(changes.clone()),
        }
    }

    /// Whether a spawn of `engine` may go ahead, and what it is handed: the
    /// credential a Codex child is started with, nothing for Claude. `Err` is the
    /// reason it may not, in the one vocabulary every engine maps onto.
    ///
    /// Claude is asked on a respawn only. That is where an instant exit has
    /// to be told apart from a crash, and `claude auth status` costs about
    /// 200 ms of CLI startup that a first open should not pay; a logged-out
    /// first open fails once and the second iteration says why. Codex is
    /// asked before every spawn, the first too, because it cannot start
    /// without the credential this returns.
    async fn admit(
        &self,
        engine: Engine,
        respawn: bool,
    ) -> Result<Option<OpenaiCredential>, Readiness> {
        use crate::feeds::claude_auth::AuthState;
        let readiness = match self {
            Self::ByEngine => match engine {
                Engine::Claude => {
                    if !respawn {
                        return Ok(None);
                    }
                    match crate::feeds::claude_auth::probe().await {
                        AuthState::LoggedIn(_) => Readiness::Ready,
                        AuthState::ClaudeMissing => Readiness::Missing,
                        AuthState::LoggedOut => Readiness::SignedOut,
                        AuthState::Unknown => Readiness::Unknown,
                    }
                }
                Engine::Codex => {
                    return crate::feeds::openai_auth::spawn_credential()
                        .await
                        .map(Some);
                }
            },
            #[cfg(test)]
            Self::Credentials { queue, .. } => {
                return queue
                    .lock()
                    .pop_front()
                    .unwrap_or_else(|| {
                        Ok(OpenaiCredential::plan("probe-token".to_string(), i64::MAX))
                    })
                    .map(Some);
            }
            #[cfg(test)]
            Self::Fixed(_) if !respawn && engine_asks_on_respawn_only(engine) => Readiness::Ready,
            #[cfg(test)]
            Self::Fixed(state) => state.clone(),
        };
        match (readiness, engine_needs_token(engine)) {
            // A fixed verdict of ready stands in for a signed-in machine.
            (Readiness::Ready, true) => Ok(Some(OpenaiCredential::plan(
                "fixed-probe-token".to_string(),
                i64::MAX,
            ))),
            (Readiness::Ready, false) => Ok(None),
            // A probe that did not answer is not an answer, so it does not
            // close a session that needs nothing from it: the spawn goes
            // ahead, and if the engine really is signed out it exits at once
            // and the next respawn's probe says so.
            (Readiness::Unknown, false) => Ok(None),
            (other, _) => Err(other),
        }
    }
}

/// Whether `engine` is asked for its readiness on a respawn only.
#[cfg(test)]
fn engine_asks_on_respawn_only(engine: Engine) -> bool {
    !engine_needs_token(engine)
}

/// Whether a spawn of `engine` cannot start without a token from tugcast.
fn engine_needs_token(engine: Engine) -> bool {
    match engine {
        Engine::Claude => false,
        Engine::Codex => true,
    }
}

/// The errored detail a refused spawn is published with, or `None` for a
/// refusal that is not a known state of the machine. The first line is the
/// word the deck reads; anything after it is for the person.
fn readiness_detail(engine: Engine, readiness: &Readiness) -> Option<String> {
    let detail = match engine {
        Engine::Claude => match readiness {
            Readiness::Missing => "claude_missing".to_string(),
            Readiness::SignedOut => "auth_required".to_string(),
            // Tug holds Claude to no floor at spawn; its installer does.
            Readiness::BelowFloor { .. } | Readiness::Ready | Readiness::Unknown => return None,
        },
        Engine::Codex => match readiness {
            Readiness::Missing => "codex_missing".to_string(),
            Readiness::SignedOut => "openai_auth_required".to_string(),
            Readiness::BelowFloor { installed, floor } => format!(
                "codex_below_floor\nCodex {installed} is installed; Tug needs {floor} or newer."
            ),
            Readiness::Ready | Readiness::Unknown => return None,
        },
    };
    Some(detail)
}

/// Ask a cancelled session's tugcode to quiesce, and wait for it to exit.
///
/// A SIGKILL to tugcode skips the only ladder that signals claude, and a claude
/// inside a tool call does not exit on a closed stdin, so everything the session
/// was running would outlive its card. The wait runs after the bridge has
/// cleared the entry's child facts and holds no lock, so a respawn on the same
/// entry neither waits on this child nor has its own facts overwritten. Dropping
/// the keepalive afterwards leaves `kill_on_drop` as the backstop for a tugcode
/// that did not exit in time. A mock spawner's keepalive holds no process.
async fn quiesce_cancelled_child(
    tug_session_id: &TugSessionId,
    keepalive: &mut Box<dyn std::any::Any + Send>,
    deadline: Duration,
) {
    let Some(child) = keepalive.downcast_mut::<tokio::process::Child>() else {
        return;
    };
    // `None` once the child has been reaped, so a recycled pid is never signalled.
    let Some(pid) = child.id() else {
        return;
    };
    // SAFETY: `kill` takes no pointers, and the pid is a live child of ours.
    unsafe { libc::kill(pid as libc::pid_t, libc::SIGTERM) };
    if tokio::time::timeout(deadline, child.wait()).await.is_err() {
        warn!(
            session = %tug_session_id,
            pid,
            "tugcode did not exit within the quiesce deadline; killing it"
        );
    }
}

/// Per-session bridge task. Spawns and supervises the tugcode subprocess
/// for a single `TugSessionId`. On crash, re-spawns until the per-session
/// `CrashBudget` (lives inside the ledger entry) is exhausted, at which point
/// publishes `SESSION_STATE = errored{detail: "crash_budget_exhausted"}` and
/// drops the dispatcher sender so the dispatcher stops forwarding input.
///
/// `retry_delay` is the backoff between crash-loop iterations. Production
/// uses [`DEFAULT_RETRY_DELAY`]; tests pass a sub-millisecond value so the
/// crash-loop completes synchronously.
/// The two durable ink ledgers, as the fork arc needs them.
#[allow(clippy::too_many_arguments)]
pub async fn run_session_bridge(
    tug_session_id: TugSessionId,
    ledger_entry: Arc<Mutex<LedgerEntry>>,
    mut input_rx: mpsc::Receiver<Frame>,
    merger_tx: mpsc::Sender<Frame>,
    state_tx: broadcast::Sender<Frame>,
    // The CONTROL feed, so a fork that takes its parent's name can push the
    // parent's cleared row. A client un-learns a name only through a
    // `session_updated` carrying `name_user_set: false`; the list-level
    // refresh seeds names non-clobberingly and returns early on a blank.
    // `None` in harnesses with no control feed wired.
    control_tx: Option<broadcast::Sender<Frame>>,
    spawner: Arc<dyn ChildSpawner>,
    project_dir: PathBuf,
    session_mode: SessionMode,
    sessions_recorder: Arc<dyn SessionsRecorder>,
    // Optional handle to the sqlite session ledger. When present, the
    // relay loop loads per-turn telemetry on `replay_started` and
    // inlines it onto each replayed `turn_complete` frame before
    // forwarding to the wire. When `None` (test harnesses that don't
    // wire a ledger), replayed `turn_complete` frames pass through
    // unchanged and the client reducer's merge falls back to its
    // zero-telemetry derived block — correct behavior, no crash.
    session_ledger: Option<crate::ledger_handle::LedgerHandle>,
    // The durable ink ledgers, so a rewind-fork can carry its line of work's
    // receipts and search history across with its callsign.
    // Recompute signal for the workspace's ChangesetFeed, fired after
    // each file-event write so the changeset card updates without
    // waiting for the poll.
    changeset_bumper: crate::feeds::changeset::ChangesetBumper,
    cancel: CancellationToken,
    retry_delay: Duration,
    // How the respawn auth gate decides whether the session's engine is ready.
    // Production passes `AuthProbe::ByEngine`; a test passes the verdict it means
    // rather than inheriting the build machine's.
    auth_probe: AuthProbe,
    // Hands a `/compact-then` prompt back when the child goes away: a crash
    // mid-compaction sends no turn end, so the merger's edge never fires.
    // `None` in harnesses with no supervisor behind them.
    held_return: Option<crate::feeds::agent_supervisor::HeldReturn>,
) {
    // `tug_session_id` is also the session id we pass to tugcode via
    // `--session-id` — the single identifier for this session.
    let session_id_str = tug_session_id.as_str().to_string();
    let project_dir_str = project_dir.display().to_string();
    // The attribution bucket key is canonical: two spellings of one project
    // (firmlink / synthetic symlink) must land in one `file_events` bucket, and
    // the compose query keys on the canonical form. Resolved once per session
    // (the gateway memoizes); logging keeps the raw typed path.
    let canonical_project_dir_str = crate::path_resolver::CanonicalPath::from_raw(&project_dir)
        .as_str()
        .to_string();
    // Trailing stderr (or spawn error) from the most recent failed spawn,
    // carried across crash-loop iterations so the top-of-loop budget-
    // exhaustion publish can fold the real failure reason into the errored
    // detail instead of an opaque `crash_budget_exhausted`.
    let mut last_failure_reason: Option<String> = None;
    // False only for the loop's first iteration. The auth gate below runs on
    // RESPAWN iterations only: that is where an instant claude exit needs to
    // be told apart from a crash. The first spawn skips the probe — `claude
    // auth status --json` costs ~200ms of CLI startup, and paying it on the
    // happy path delays tugcode spawn (and therefore replay's first frames)
    // by that much on every session open. A logged-out first open just fails
    // fast once and the second iteration's probe surfaces the auth state.
    let mut is_respawn = false;
    // True for the one iteration that follows a planned restart: the child
    // was stopped on purpose, so the spawn is neither a crash respawn nor a
    // reason to spend the crash budget, and it resumes the conversation.
    let mut planned_restart = false;
    let mut session_mode = session_mode;
    let mut account = AccountWatch {
        changes: auth_probe.account_changes(),
        ..AccountWatch::default()
    };
    loop {
        // Auth gate. A logged-out (or entirely missing) `claude` exits the
        // instant it's spawned, which the relay can't distinguish from a crash
        // — so without this it would crash-loop to a useless
        // `crash_budget_exhausted`. Probe on respawn and surface an actionable
        // auth state instead; a mid-session logout is caught on the next
        // respawn, exactly as before.
        //
        // Not when the budget is already spent, though: that iteration spawns
        // nothing, so there is no instant exit left to explain, and the
        // verdict below is the same whoever is logged in.
        let planned = std::mem::take(&mut planned_restart);
        let crash_respawn = is_respawn && !planned;
        // A child that is being replaced took whatever handover it was sent
        // with it; one it never acknowledged is owed to the next.
        if is_respawn {
            ledger_entry.lock().await.handover_sent = false;
        }
        is_respawn = true;
        let (gate_engine, budget_spent) = {
            let entry = ledger_entry.lock().await;
            (entry.engine, entry.crash_budget.is_exhausted())
        };
        // What a Codex child is started with; `None` for Claude. Taken fresh
        // at every spawn, so a respawn never reuses a spent one.
        let mut openai_credential: Option<OpenaiCredential> = None;
        let mut auth_detail = None;
        if !budget_spent {
            account.about_to_spawn();
            match auth_probe.admit(gate_engine, crash_respawn).await {
                Ok(credential) => openai_credential = credential,
                Err(refusal) => match readiness_detail(gate_engine, &refusal) {
                    Some(detail) => auth_detail = Some(detail),
                    // A restart taken to renew the sign-in that cannot renew
                    // it has nothing to start a child with, and retrying
                    // inside the crash budget would only spend it: the
                    // session ends asking for the sign-in.
                    None if planned => auth_detail = Some("openai_auth_required".to_string()),
                    // No token and no known reason: a credential that could
                    // not be read or renewed just now. That is a failed
                    // spawn like any other, retried inside the crash budget.
                    None => {
                        warn!(session = %tug_session_id, "no engine credential for the spawn");
                        last_failure_reason =
                            Some("the login for this engine could not be read".to_string());
                        ledger_entry.lock().await.crash_budget.record_crash();
                        tokio::select! {
                            _ = sleep(retry_delay) => continue,
                            _ = cancel.cancelled() => return,
                        }
                    }
                },
            }
        }
        {
            let mut entry = ledger_entry.lock().await;
            entry.token_expires_at = openai_credential.as_ref().and_then(|c| c.expires_at());
            entry.openai_account = openai_credential.as_ref().map(|c| c.account());
        }
        account.running = openai_credential.as_ref().map(|c| c.in_use());
        if let Some(detail) = auth_detail {
            let mut entry = ledger_entry.lock().await;
            let already_closed = entry.spawn_state == SpawnState::Closed;
            if !already_closed {
                entry.spawn_state = SpawnState::Errored;
            }
            entry.input_tx = None;
            entry.planned_restart = false;
            entry.held_for_restart = None;
            drop(entry);
            if !already_closed {
                info!(session = %tug_session_id, detail = %detail, "engine readiness gate: spawn refused");
                let _ = state_tx.send(build_session_state_frame(
                    &tug_session_id,
                    "errored",
                    Some(detail.as_str()),
                ));
            }
            return;
        }

        // Crash-budget check: if exhausted, flip state + drop dispatcher
        // sender under a single lock acquisition so a racing `close_session`
        // can't have its `Closed` flip clobbered by our `Errored` assignment.
        // If close beat us here, skip the `errored` publish entirely —
        // close_session has already published `closed` and the client
        // observing both would see a conflicting lifecycle.
        {
            let mut entry = ledger_entry.lock().await;
            if entry.crash_budget.is_exhausted() {
                let already_closed = entry.spawn_state == SpawnState::Closed;
                if !already_closed {
                    entry.spawn_state = SpawnState::Errored;
                }
                entry.input_tx = None;
                // `card_id` is preserved across the errored transition;
                // liveness is encoded in `spawn_state`.
                let claude_id = entry.engine_session_id.clone();
                drop(entry);
                // Crash exhaustion is a `failed` lifecycle ending: the
                // session row stays in the ledger as a diagnostic crumb so
                // the picker can show what happened. Sessions that never
                // reached `session_init` have no row yet — nothing to mark.
                if let Some(id) = claude_id {
                    offload_recorder(&sessions_recorder, move |r| r.mark_failed(&id)).await;
                }
                if !already_closed {
                    error!(session = %tug_session_id, "crash budget exhausted");
                    // Fold the last spawn's stderr (or spawn error) into the
                    // detail so the card shows *why* the subprocess died. The
                    // first line stays `crash_budget_exhausted` (the strip
                    // summary + the token existing consumers match on); any
                    // captured diagnostic follows on subsequent lines and the
                    // client routes it to the error detail panel.
                    let detail = match &last_failure_reason {
                        Some(reason) if !reason.is_empty() => {
                            format!("crash_budget_exhausted\n{reason}")
                        }
                        _ => "crash_budget_exhausted".to_string(),
                    };
                    let _ = state_tx.send(build_session_state_frame(
                        &tug_session_id,
                        "errored",
                        Some(detail.as_str()),
                    ));
                }
                return;
            }
        }

        // Read the persisted engine_session_id off the ledger entry
        // before each spawn iteration. On the first iteration after
        // rebind, this carries the value that `rebind_from_tugbank` read
        // from tugbank. On a crash-loop retry mid-life, it carries the
        // value the previous `relay_session_io` captured at session_init.
        // For fresh `do_spawn_session(mode=new)` flows the entry's id is
        // `None`, so the spawner falls back to the legacy `--resume
        // <session_id>` path that works because tug and claude ids are
        // equal for un-forked sessions.
        let resume_engine_session_id = {
            let entry = ledger_entry.lock().await;
            entry.engine_session_id.clone()
        };

        // The mode the session is *in*, read fresh on every iteration for the
        // same reason `resume_engine_session_id` is: a live `permission_mode`
        // frame moves `entry.permission_mode` while the child is up, and a
        // crash-loop respawn is the one respawn that never leaves this
        // function. Read once above the loop it would hand every retry the
        // mode the bridge began on, silently undoing the switch the user made
        // — the same defect the entry's stamp exists to close, surviving on
        // the one path that never goes back round `spawn_session_worker`.
        let permission_mode = {
            let entry = ledger_entry.lock().await;
            entry.permission_mode.clone()
        };

        // The directory change this session forks from, read fresh per
        // iteration like the mode above: a crash respawn before the first
        // turn must re-fork, and the entry is where the origin lives.
        let relocate_from = {
            let entry = ledger_entry.lock().await;
            entry.relocate_from.clone()
        };

        // The effort the session is at, read fresh per iteration like the
        // permission mode: a live `effort_change` frame moves the entry while
        // the child is up, so a crash respawn carries the level in force.
        let effort = {
            let entry = ledger_entry.lock().await;
            entry.effort.clone()
        };

        // The engine this segment runs on, fixed for the segment's life.
        let engine = ledger_entry.lock().await.engine;

        // The folders the session was granted, read once from the ledger row
        // it resumes and kept on the entry after that, where a grant made
        // while it runs moves them; a crash respawn then carries what the
        // session holds now rather than what it was born with.
        let granted_dirs = {
            let cached = ledger_entry.lock().await.granted_dirs.clone();
            match cached {
                Some(dirs) => dirs,
                None => {
                    let row = resume_engine_session_id
                        .clone()
                        .unwrap_or_else(|| tug_session_id.as_str().to_owned());
                    let dirs = match session_ledger.as_ref() {
                        Some(ledger) => ledger.run(move |l| l.granted_dirs(&row)).await,
                        None => Vec::new(),
                    };
                    ledger_entry.lock().await.granted_dirs = Some(dirs.clone());
                    dirs
                }
            }
        };

        // Spawn subprocess — interruptible by cancel so
        // `close_session` can tear down a stalled spawner.
        tracing::info!(
            target: "dev::session-lifecycle",
            event = "spawn.child_invoke",
            tug_session_id = %tug_session_id,
            session_mode = session_mode.as_wire_str(),
            resume_engine_session_id = resume_engine_session_id.as_deref().unwrap_or(""),
            project_dir = %project_dir_str,
        );
        let spawn_result = tokio::select! {
            result = spawner.spawn_child(SpawnRequest {
                project_dir: project_dir.clone(),
                session_id: session_id_str.clone(),
                session_mode,
                engine,
                resume_engine_session_id: resume_engine_session_id.clone(),
                permission_mode: permission_mode.clone(),
                relocate_from: relocate_from.clone(),
                granted_dirs: granted_dirs.clone(),
                effort: effort.clone(),
                crash_respawn,
                openai_credential: openai_credential.clone(),
            }) => result,
            _ = cancel.cancelled() => return,
        };
        let child = match spawn_result {
            Ok(c) => c,
            Err(e) => {
                error!(session = %tug_session_id, error = %e, "failed to spawn tugcode");
                last_failure_reason = Some(format!("spawn failed: {e}"));
                ledger_entry.lock().await.crash_budget.record_crash();
                tokio::select! {
                    _ = sleep(retry_delay) => continue,
                    _ = cancel.cancelled() => return,
                }
            }
        };

        // Retain the child's (pid, start_time) on the ledger entry for the
        // activity sampler ([P08], [P20]). Captured now, at spawn, so a pid
        // recycled after this session exits is rejected by the start-time
        // guard rather than misattributed. Cleared when the relay ends below.
        if let Some(pid) = child.pid {
            let start_time = crate::feeds::activity::resource::process_start_time(pid);
            let mut entry = ledger_entry.lock().await;
            entry.child_pid = Some(pid);
            entry.child_start_time = start_time;
            // A child again, so nothing is missing — the stamp the tear-down
            // below leaves is what says one is.
            entry.child_gone_at = None;
        }

        // Run one relay iteration.
        let lines = BufReader::new(child.stdout).lines();
        let (outcome, relay_panic) = run_relay_contained(
            &tug_session_id,
            &ledger_entry,
            &mut input_rx,
            &merger_tx,
            &state_tx,
            control_tx.as_ref(),
            child.stdin,
            lines,
            &canonical_project_dir_str,
            &sessions_recorder,
            session_ledger.as_ref(),
            &changeset_bumper,
            &cancel,
            &mut account,
        )
        .await;

        // Hold a handle to this spawn's captured stderr before the child
        // drops, so the crash arm below can snapshot the tail as the
        // failure reason.
        let stderr_tail = Arc::clone(&child.stderr_tail);

        // `child._keepalive` holds the tokio::process::Child, and
        // `kill_on_drop(true)` cleans up when it drops. Only a crashed or
        // ended relay drops it here. A cancelled one keeps it for the arm
        // below, which asks tugcode to quiesce first.
        let cancelled_child = if matches!(
            outcome,
            RelayOutcome::Cancelled | RelayOutcome::PlannedRestart { .. }
        ) {
            Some(child._keepalive)
        } else {
            drop(child._keepalive);
            None
        };

        // The child is gone — clear its (pid, start_time) so the sampler stops
        // attributing a subtree to a dead process, and drop any in-flight
        // turn flag (a crash mid-turn never sends `turn_complete`). A retry
        // re-captures on the next spawn above.
        write_turn_latch(&sessions_recorder, &ledger_entry, |entry| {
            entry.child_pid = None;
            entry.child_start_time = None;
            // Stamped here and cleared at the next spawn above, so the gap is
            // measurable rather than merely possible. An ordinary crash-retry
            // closes it in about a second; a retry that never returns leaves
            // it standing, which is the whole of what tells a session that is
            // coming back from one that is not.
            entry.child_gone_at = Some(std::time::Instant::now());
            entry.close_turn();
            // Claude's input queue died with it.
            entry.queued_commands.clear();
            // No relay, no bracket. The in-band close above settles the
            // count for a merger still working through its queue; this
            // settles it for one that had already counted the open, and for
            // a bridge that ends here and never respawns.
            entry.replay_brackets_open = 0;
            entry.replay_latch_found = None;
            // Whatever it had backgrounded died with it; a job that will never
            // report must not leave the session permanently unfinished. That
            // covers the provisional `launch:` entries too, and for the same
            // reason with more force: a launch the dead child made will never
            // produce its `task_started`, so the entry holding the session
            // busy has nothing left that could ever close it.
            entry.open_jobs.clear();
            // And no call it was running can report any more.
            entry.open_runs.clear();
        })
        .await;
        // The arc runner starts this absence's grace now: a dead child ends no
        // turn, so nothing else would bring it to look.
        crate::feeds::arc_runner::wake();
        // A prompt held over a compaction this child was running will never
        // see the turn end it waits on, so it goes back to the card now. Every
        // errored ending below runs after a child went away here, so this one
        // edge covers them all.
        if let Some(held_return) = held_return.as_ref() {
            held_return.session_ended(&session_id_str);
        }

        match outcome {
            RelayOutcome::Cancelled => {
                tracing::info!(
                    target: "dev::session-lifecycle",
                    event = "bridge.relay_outcome",
                    tug_session_id = %tug_session_id,
                    outcome = "cancelled",
                );
                if let Some(mut keepalive) = cancelled_child {
                    quiesce_cancelled_child(
                        &tug_session_id,
                        &mut keepalive,
                        Duration::from_millis(tugcore::quiesce::DRAIN_DEADLINE_MS),
                    )
                    .await;
                }
                return;
            }
            RelayOutcome::Crashed => {
                tracing::info!(
                    target: "dev::session-lifecycle",
                    event = "bridge.relay_outcome",
                    tug_session_id = %tug_session_id,
                    outcome = "crashed",
                );
                // Let the stderr reader drain any final line the dying child
                // flushed after stdout closed, then snapshot the tail as the
                // failure reason for a possible budget exhaustion next round.
                sleep(STDERR_DRAIN_GRACE).await;
                if let Some(panic) = relay_panic {
                    // The relay died, not tugcode: its stderr has nothing to
                    // say about why. The panic is the failure reason.
                    last_failure_reason = Some(format!("bridge {panic}"));
                } else {
                    let buf = stderr_tail.lock();
                    if !buf.is_empty() {
                        last_failure_reason =
                            Some(buf.iter().cloned().collect::<Vec<_>>().join("\n"));
                    }
                }
                ledger_entry.lock().await.crash_budget.record_crash();
                info!(session = %tug_session_id, "tugcode crashed; retrying");
                tokio::select! {
                    _ = sleep(retry_delay) => continue,
                    _ = cancel.cancelled() => return,
                }
            }
            RelayOutcome::PlannedRestart { held } => {
                tracing::info!(
                    target: "dev::session-lifecycle",
                    event = "bridge.relay_outcome",
                    tug_session_id = %tug_session_id,
                    outcome = "planned_restart",
                    held = held.is_some(),
                );
                // The same ask a cancelled child gets, so whatever it was
                // running is stopped before its replacement starts.
                if let Some(mut keepalive) = cancelled_child {
                    quiesce_cancelled_child(
                        &tug_session_id,
                        &mut keepalive,
                        Duration::from_millis(tugcore::quiesce::DRAIN_DEADLINE_MS),
                    )
                    .await;
                }
                if held.is_some() {
                    ledger_entry.lock().await.held_for_restart = held;
                }
                // The conversation exists, so the next child resumes it
                // whatever mode the session was opened in.
                session_mode = SessionMode::Resume;
                planned_restart = true;
                if cancel.is_cancelled() {
                    return;
                }
                continue;
            }
            RelayOutcome::ResumeFailed {
                stale_session_id,
                reason,
            } => {
                tracing::info!(
                    target: "dev::session-lifecycle",
                    event = "bridge.relay_outcome",
                    tug_session_id = %tug_session_id,
                    outcome = "resume_failed",
                    stale_session_id = stale_session_id.as_str(),
                    reason = reason.as_str(),
                );
                // tugcode emitted `resume_failed` and exited.
                // Re-spawning would just hit the same stale id again,
                // so mark the session errored and return without
                // retrying. The bridge has already forwarded the
                // `resume_failed` CODE_OUTPUT frame to the card, and
                // `relay_session_io` already called `mark_failed` on the
                // stale session id (so its ledger row is retained as a
                // `failed` diagnostic crumb).
                let mut entry = ledger_entry.lock().await;
                let already_closed = entry.spawn_state == SpawnState::Closed;
                if !already_closed {
                    entry.spawn_state = SpawnState::Errored;
                }
                entry.input_tx = None;
                // `card_id` is preserved across the errored transition;
                // liveness is encoded in `spawn_state`.
                drop(entry);
                if !already_closed {
                    info!(
                        session = %tug_session_id,
                        stale_session_id,
                        reason,
                        "resume failed terminally; not retrying"
                    );
                    let _ = state_tx.send(build_session_state_frame(
                        &tug_session_id,
                        "errored",
                        Some("resume_failed"),
                    ));
                }
                return;
            }
        }
    }
}

/// How long a replay bracket may stay open before the relay declares it
/// wedged, forces live capture back on, and closes the bracket itself (the
/// watchdog arm of the relay's `select!`). A real replay completes in
/// milliseconds-to-seconds; one open this long is not coming back.
pub(crate) const REPLAY_BRACKET_DEADLINE: Duration = Duration::from_secs(120);

/// A `replay_complete` the relay writes itself, for a bracket tugcode will
/// not close. The deck's phase and the merger's bracket counter both end a
/// bracket on this frame and on nothing else, so every way a bracket can be
/// orphaned closes through it rather than each reader growing a private
/// timeout: `replay_timeout` when the watchdog fires on a bracket left open,
/// `replay_exception` — the kind tugcode uses for a bracket that ended by
/// throwing — when the relay itself ends inside one.
///
/// It travels the merger channel, behind the `replay_started` it answers, so
/// the two are counted in order however far behind the merger is running.
fn synthetic_replay_complete(tug_session_id: &TugSessionId, kind: &str, message: &str) -> Frame {
    let line = serde_json::json!({
        "type": "replay_complete",
        "count": 0,
        "error": { "kind": kind, "message": message },
    })
    .to_string();
    Frame::new(
        FeedId::CODE_OUTPUT,
        splice_tug_session_id(line.as_bytes(), tug_session_id.as_str()),
    )
}

/// One relay iteration with its unwind caught at the boundary.
///
/// A panic anywhere under [`relay_session_io`] used to unwind the whole
/// bridge task, whose `JoinHandle` nobody holds: no outcome, no crash-budget
/// tick, no respawn, no `SESSION_STATE` frame, and a card waiting forever on
/// a `replay_complete` that could no longer come. Caught here instead, a
/// panic is a [`RelayOutcome::Crashed`] like any other relay death — the
/// caller ticks the budget, retries, and at exhaustion publishes `errored`
/// with the panic as its reason — and a bracket the relay had opened is
/// closed with an error frame before anything else happens.
///
/// The second value is the panic's description when there was one, so the
/// caller can name it as the failure reason rather than reading a stderr
/// tail that belongs to a child that did nothing wrong.
///
/// `AssertUnwindSafe`: everything the relay borrows is either behind a tokio
/// `Mutex` (no poisoning; a guard held across the panic drops with the
/// unwind) or a channel handle, and the caller discards this iteration's
/// child either way.
#[allow(clippy::too_many_arguments)]
async fn run_relay_contained(
    tug_session_id: &TugSessionId,
    ledger_entry: &Arc<Mutex<LedgerEntry>>,
    input_rx: &mut mpsc::Receiver<Frame>,
    merger_tx: &mpsc::Sender<Frame>,
    state_tx: &broadcast::Sender<Frame>,
    control_tx: Option<&broadcast::Sender<Frame>>,
    stdin: Box<dyn AsyncWrite + Send + Unpin>,
    lines: Lines<BufReader<Box<dyn AsyncRead + Send + Unpin>>>,
    project_dir: &str,
    sessions_recorder: &Arc<dyn SessionsRecorder>,
    session_ledger: Option<&crate::ledger_handle::LedgerHandle>,
    changeset_bumper: &crate::feeds::changeset::ChangesetBumper,
    cancel: &CancellationToken,
    account: &mut AccountWatch,
) -> (RelayOutcome, Option<String>) {
    let bracket_open = AtomicBool::new(false);
    let caught = std::panic::AssertUnwindSafe(relay_session_io_tracked(
        tug_session_id,
        ledger_entry,
        input_rx,
        merger_tx,
        state_tx,
        control_tx,
        stdin,
        lines,
        project_dir,
        sessions_recorder,
        session_ledger,
        changeset_bumper,
        cancel,
        &bracket_open,
        account,
    ))
    .catch_unwind()
    .await;
    let mid_bracket = bracket_open.load(Ordering::Relaxed);
    let (outcome, panic) = match caught {
        Ok(outcome) => (outcome, None),
        Err(payload) => {
            // Before any await: the hook's report is thread-local.
            let panic = crate::panic_hook::describe_caught(payload.as_ref());
            error!(
                session = %tug_session_id,
                mid_bracket,
                "session relay {panic}; treating as a crash"
            );
            (RelayOutcome::Crashed, Some(panic))
        }
    };
    // However the relay ended — tugcode crashed, the relay panicked, the
    // session was cancelled — a bracket it left open has no one else to close
    // it. A send that fails means the merger is gone, and the counter with it.
    if mid_bracket {
        let close = synthetic_replay_complete(
            tug_session_id,
            "replay_exception",
            "The session stopped unexpectedly during the restore.",
        );
        if merger_tx.send(close).await.is_err() {
            debug!(session = %tug_session_id, "merger receiver closed before the bracket close");
        }
    }
    (outcome, panic)
}

/// Resolve (and cache) the canonical repo root for the canonical
/// `project_dir`. Sticky once found; while `None`, re-probes each call so a
/// repo that appears mid-session (a `git init` inside a Bash tool call, or an
/// external one) starts being projected — matching the per-Bash-call probe
/// behaviour this replaces. `project_dir` is already canonical, so the returned
/// root is canonical too.
async fn ensure_repo_root(
    cache: &mut Option<CanonicalPath>,
    project_dir: &str,
) -> Option<CanonicalPath> {
    if let Some(root) = cache {
        return Some(root.clone());
    }
    let root = repo_root_for(Path::new(project_dir)).await?;
    let cp = CanonicalPath::from_raw(&root);
    *cache = Some(cp.clone());
    Some(cp)
}

// MARK: - Facts library recorders

/// How many Bash calls may be in flight for the facts library before the
/// oldest is dropped. The same order of magnitude as [`PENDING_CALLS_CAP`],
/// and for the same reason: a relay that never saw a result must not grow a
/// map forever.
const PENDING_SHELL_FACTS_CAP: usize = 512;

/// One Bash `tool_use` waiting for its result, so the command text and its
/// outcome can be recorded together — the only moment both are in hand.
#[derive(Debug, Clone)]
struct PendingShellFact {
    command: String,
    at_ms: i64,
}

/// Every Bash call the relay has seen, unfiltered, keyed by `tool_use_id`.
///
/// **This is deliberately not `pending_cmds` or `open_bash`** ([P06]). Both of
/// those are filtered in ways that exclude exactly the commands the facts
/// library exists to capture: `pending_cmds` admits a call only when
/// `declared_ops_for_command` parses it as a file operation (`cargo build`
/// returns `None`), and `open_bash` opens only for a live, in-repo call. Every
/// build, every test run, and every replayed command is absent from both — so
/// hooking either would leave `test_run` facts essentially never firing, since
/// a test run is never a file-operation command.
///
/// Never cleared on `turn_complete`, for the same reason `pending_calls` is
/// not: a subagent's pair can straddle a turn boundary.
#[derive(Debug)]
struct PendingShellFacts {
    map: HashMap<String, PendingShellFact>,
    /// Insertion order of live keys, for oldest-first eviction. A taken key
    /// stays as a tombstone; eviction skips ids already gone from `map`.
    order: VecDeque<String>,
}

impl PendingShellFacts {
    fn new() -> Self {
        Self {
            map: HashMap::new(),
            order: VecDeque::new(),
        }
    }

    fn insert(&mut self, tool_use_id: String, pending: PendingShellFact) {
        if self.map.insert(tool_use_id.clone(), pending).is_none() {
            self.order.push_back(tool_use_id);
            while self.map.len() > PENDING_SHELL_FACTS_CAP {
                match self.order.pop_front() {
                    Some(oldest) => {
                        self.map.remove(&oldest);
                    }
                    None => break,
                }
            }
            // Tombstones are only ever drained by an eviction, and a relay
            // whose calls all settle promptly never evicts — so a long-lived
            // session would grow one dead id per Bash call forever. Drop them
            // whenever they come to outnumber the live entries this map is
            // sized for; a live key can be reached this way too, which is the
            // eviction the cap already sanctions.
            while self.order.len() > PENDING_SHELL_FACTS_CAP * 2 {
                match self.order.pop_front() {
                    Some(oldest) => {
                        self.map.remove(&oldest);
                    }
                    None => break,
                }
            }
        }
    }

    fn take(&mut self, tool_use_id: &str) -> Option<PendingShellFact> {
        self.map.remove(tool_use_id)
    }
}

/// Write one fact, best-effort. A failed write warns and is forgotten — a
/// recorder rides someone else's hot path and must never gate the forward.
fn record_fact_best_effort(
    ledger: &crate::session_ledger::SessionLedger,
    tug_session_id: &TugSessionId,
    fact: &crate::session_ledger::NewFact,
) {
    if let Err(err) = ledger.record_fact(fact) {
        warn!(
            session = %tug_session_id,
            kind = %fact.kind,
            error = %err,
            "record_fact failed; the frame is unaffected"
        );
    }
}

/// Settle one Bash call into its `shell` fact, and into a `test_run` fact when
/// the output says it was a test run.
///
/// `ok` comes from the tool call, and reaches the `shell` fact only. The
/// `test_run` verdict is read from the runner's own summary ([P07]): a red
/// suite is a perfectly successful Bash invocation, so a verdict taken from
/// `is_error` would call every failing run a pass.
///
/// The `edit_failed` fact is read the same way, from the marker rather than
/// from `is_error`: an edit verb prints one only when a program refused, so
/// the marker's presence *is* the gate, and gating on `is_error` as well
/// would lose the failure inside a compound command that went on to exit
/// zero. The receipt gate beside it stays exactly as strict as it was —
/// proof rows are a different claim, and only a successful run can make it.
fn record_shell_facts(
    ledger: &crate::session_ledger::SessionLedger,
    tug_session_id: &TugSessionId,
    pending: PendingShellFact,
    tool_use_id: &str,
    output: &str,
    is_error: bool,
) {
    use crate::feeds::facts_library;
    // Inside the function, and never at its two call sites: both have already
    // run `pending_shell_facts.take(…)`, so a guard placed above the take
    // would leak the pending entry and grow the map forever.
    if !facts_library::shell_call_ran(output) {
        return;
    }
    // The row's id, because these keys are what stops a replay recording a
    // call twice, and a relaunch replays a Codex session under its row's id.
    let row_id = ledger.row_id_of(tug_session_id.as_str());
    let session = row_id.as_str();
    let key = facts_library::shell_key(session, tool_use_id);
    record_fact_best_effort(
        ledger,
        tug_session_id,
        &facts_library::shell_fact(
            pending.at_ms,
            Some(session),
            &facts_library::ShellFact {
                command: &pending.command,
                route: facts_library::ShellRoute::Claude,
                ok: !is_error,
                exit_code: None,
                cwd: None,
            },
            Some(key.clone()),
        ),
    );
    if let Some(run) = facts_library::classify_test_run(&pending.command, output) {
        record_fact_best_effort(
            ledger,
            tug_session_id,
            &facts_library::test_run_fact(
                pending.at_ms,
                Some(session),
                &run,
                Some(facts_library::test_run_key(&key)),
            ),
        );
    }
    if let Some(marker) = crate::feeds::attribution::parse_edit_error_line(output) {
        record_fact_best_effort(
            ledger,
            tug_session_id,
            &facts_library::edit_failed_fact(
                pending.at_ms,
                Some(session),
                &marker,
                Some(facts_library::edit_failed_key(session, tool_use_id)),
            ),
        );
    }
}

/// A compaction boundary as the wire carries it. Every field is optional:
/// claude reports `compact_metadata` when it has it, and often reports a
/// pre-compaction count with no post-compaction one.
fn record_compact_fact(
    ledger: &crate::session_ledger::SessionLedger,
    tug_session_id: &TugSessionId,
    frame: &serde_json::Value,
    at_ms: i64,
) {
    let int = |name: &str| frame.get(name).and_then(serde_json::Value::as_i64);
    record_fact_best_effort(
        ledger,
        tug_session_id,
        &crate::feeds::facts_library::compact_fact(
            at_ms,
            tug_session_id.as_str(),
            frame.get("trigger").and_then(|v| v.as_str()),
            int("pre_tokens"),
            int("post_tokens"),
        ),
    );
}

/// Resolve and record one exact-tool row from a consumed [`PendingCall`]
/// ([P03]/[P04]) — the single write path shared by the live `tool_result`
/// intercept and the `replay_batch` unwrap, so the per-file repo-root rule
/// and the replay timestamp rule live in exactly one place. `replayed`
/// selects `at`: a replayed row keeps its historical frame time (so the
/// upsert PK collapses re-streams at a stable value), a live row stamps now.
/// Returns the recorded repo-relative path on success; a ledger error is
/// warned and yields `None` — best-effort, never gates wire delivery.
#[allow(clippy::too_many_arguments)]
async fn record_exact_pending(
    pending: crate::feeds::attribution::PendingCall,
    tool_use_id: &str,
    result_timestamp: Option<i64>,
    origin: &'static str,
    replayed: bool,
    tug_session_id: &TugSessionId,
    canonical_project_dir: &CanonicalPath,
    repo_root_cache: &mut Option<CanonicalPath>,
    project_dir: &str,
    ledger: &crate::ledger_handle::LedgerHandle,
) -> Option<String> {
    let at = if replayed {
        pending
            .timestamp
            .or(result_timestamp)
            .unwrap_or_else(crate::session_ledger::now_millis)
    } else {
        crate::session_ledger::now_millis()
    };
    // Repo membership is a per-file fact: the row's project_dir is the
    // file's OWN repo root (a nested worktree's root for a worktree file),
    // never the session's. A file in no repo at all is measured against the
    // session's repo, and falls outside it — such a call records nothing.
    let file_root = file_repo_root(&pending.file_path).await;
    let (row_project_dir, row_repo_root) = match file_root {
        Some(root) => (root.clone(), Some(root)),
        None => (
            canonical_project_dir.clone(),
            ensure_repo_root(repo_root_cache, project_dir).await,
        ),
    };
    let named_path = pending.file_path.clone();
    let spans = pending.spans.clone();
    let Some(row) = pending.into_row(
        tug_session_id.as_str(),
        tool_use_id,
        &row_project_dir,
        row_repo_root.as_ref(),
        origin,
        at,
    ) else {
        debug!(
            session = %tug_session_id,
            path = %named_path,
            "file event outside the project repo; not recorded"
        );
        return None;
    };
    let file_path = row.file_path.clone();
    match ledger
        .run(move |l| l.record_file_event_with_spans(&row, &spans))
        .await
    {
        Ok(()) => Some(file_path),
        Err(err) => {
            crate::ledger_integrity::health::note_error("changes", &err);
            warn!(
                session = %tug_session_id,
                error = %err,
                "record_file_event failed; frame forwarded unchanged"
            );
            None
        }
    }
}

/// Record one proof-class `cmd` row for an absolute path a Bash command named —
/// a parsed operand the delta confirmed, a rename's old name, a replayed
/// command's declared operation, or a verb receipt's op. Shares
/// [`record_exact_pending`]'s per-file repo resolution: the row's `project_dir`
/// is the *file's* own repo root, so a path in a nested worktree keys to that
/// worktree (the Where axiom).
#[allow(clippy::too_many_arguments)]
async fn record_cmd_event(
    file_path: &Path,
    op: &str,
    tool_use_id: &str,
    parent_tool_use_id: Option<String>,
    spans: &[crate::session_ledger::FileEventSpan],
    at: i64,
    tug_session_id: &TugSessionId,
    canonical_project_dir: &CanonicalPath,
    repo_root_cache: &mut Option<CanonicalPath>,
    project_dir: &str,
    ledger: &crate::ledger_handle::LedgerHandle,
) -> Option<String> {
    let absolute = file_path.to_string_lossy().into_owned();
    let file_root = file_repo_root(&absolute).await;
    let (row_project_dir, row_repo_root) = match file_root {
        Some(root) => (root.clone(), Some(root)),
        None => (
            canonical_project_dir.clone(),
            ensure_repo_root(repo_root_cache, project_dir).await,
        ),
    };
    // A deleted or moved-away path cannot canonicalize itself — resolve through
    // its nearest surviving ancestor so the row's key lands in the same space
    // git's status output does.
    let canonical = canonicalize_declared(file_path);
    let Some(projected) = crate::feeds::attribution::repo_relative_key(
        row_repo_root.as_ref().map(|root| root.as_path()),
        &canonical,
    ) else {
        debug!(
            session = %tug_session_id,
            path = %canonical.display(),
            "cmd file event outside the project repo; not recorded"
        );
        return None;
    };
    let row = crate::session_ledger::FileEventRow {
        tug_session_id: tug_session_id.as_str().to_owned(),
        tool_use_id: tool_use_id.to_owned(),
        file_path: projected,
        tool_name: "Bash".to_owned(),
        op: op.to_owned(),
        origin: CMD_ORIGIN.to_owned(),
        ambiguous: false,
        parent_tool_use_id,
        project_dir: row_project_dir.as_str().to_owned(),
        at,
    };
    let file_path = row.file_path.clone();
    let spans = spans.to_vec();
    match ledger
        .run(move |l| l.record_file_event_with_spans(&row, &spans))
        .await
    {
        Ok(()) => Some(file_path),
        Err(err) => {
            crate::ledger_integrity::health::note_error("changes", &err);
            warn!(
                session = %tug_session_id,
                error = %err,
                "record_file_event (cmd) failed; frame forwarded unchanged"
            );
            None
        }
    }
}

/// The evidence a bracket row promoted to proof records ([P05]).
///
/// The bracket itself knows only fingerprints — a status letter and an mtime,
/// never content — so an edit-precise anchor is out of reach here. What is in
/// reach is the path's working diff at the moment the command finished, which
/// is exactly the content state the promotion asserts authorship over, and
/// whose hunk ids are the identity the whole contention system is keyed on.
/// Recording them is what makes a promotion falsifiable: revert the content
/// and the ids drift, the evidence stops placing, and the claim narrows or
/// retires instead of asserting the file forever.
///
/// Best-effort by construction. A diff that will not read, or a path with no
/// hunks to read (an untracked file's tracked diff is empty), yields no spans
/// and the row records in today's span-less shape — never a blocked frame.
async fn promoted_row_spans(
    repo_root: &Path,
    file_path: &str,
) -> Vec<crate::session_ledger::FileEventSpan> {
    let Some(diff) = super::git::fetch_git_diff(repo_root, &[file_path.to_owned()]).await else {
        return Vec::new();
    };
    let ids: Vec<String> = tugchanges_core::parse_hunks(&diff)
        .into_iter()
        .map(|hunk| hunk.id)
        .collect();
    if ids.is_empty() {
        return Vec::new();
    }
    hunk_spans(&ids)
}

/// Mint `cmd` rows straight from a replayed command's declared operations —
/// the replay half of the rule, where no fingerprint survives to intersect
/// with. The command text replays even though the pre-command tree state is
/// gone (G1), so what the command *named* is still proof; the paired
/// successful result supplies the outcome half. Rows carry the frames'
/// historical times, and the PK collapses re-streamed batches.
#[allow(clippy::too_many_arguments)]
async fn mint_replayed_cmd_rows(
    cmd: crate::feeds::attribution::PendingCmd,
    tool_use_id: &str,
    result_timestamp: Option<i64>,
    tug_session_id: &TugSessionId,
    canonical_project_dir: &CanonicalPath,
    repo_root_cache: &mut Option<CanonicalPath>,
    project_dir: &str,
    ledger: &crate::ledger_handle::LedgerHandle,
) -> bool {
    let at = cmd
        .timestamp
        .or(result_timestamp)
        .unwrap_or_else(crate::session_ledger::now_millis);
    let mut recorded = false;
    for op in &cmd.ops {
        // A restore writes the repository's recorded bytes; the session
        // authored none of them, so it mints no proof row.
        if matches!(op.kind, DeclaredKind::Restore) {
            continue;
        }
        // A rename records both names under one tool_use_id: the destination,
        // and the takeoff point the file left.
        let mut targets: Vec<(&Path, &str)> =
            vec![(op.path.as_path(), op_for_declared_kind(&op.kind))];
        if let DeclaredKind::Move { orig } = &op.kind {
            targets.push((orig.as_path(), "renamed"));
        }
        for (path, row_op) in targets {
            if record_cmd_event(
                path,
                row_op,
                tool_use_id,
                cmd.parent_tool_use_id.clone(),
                // A parsed command names files, not regions ([Q03]).
                &[],
                at,
                tug_session_id,
                canonical_project_dir,
                repo_root_cache,
                project_dir,
                ledger,
            )
            .await
            .is_some()
            {
                recorded = true;
            }
        }
    }
    recorded
}

/// Mint `cmd` rows from any `tugtool file` receipt a successful Bash result
/// carries. Every Bash result is scanned rather than only parsed `tugtool file`
/// invocations, so the receipt still counts when the verb runs through a
/// wrapper the grammar can't read. Forgery is not a risk: rows are relay-local,
/// so a session echoing the marker can only attribute files to itself.
#[allow(clippy::too_many_arguments)]
async fn mint_receipt_rows(
    output: &str,
    tool_use_id: &str,
    at: i64,
    tug_session_id: &TugSessionId,
    canonical_project_dir: &CanonicalPath,
    repo_root_cache: &mut Option<CanonicalPath>,
    project_dir: &str,
    ledger: &crate::ledger_handle::LedgerHandle,
) -> Vec<String> {
    let scan = parse_receipt_line(output);
    if scan.malformed {
        warn!(
            session = %tug_session_id,
            "a tugtool file receipt failed to parse; its operations are unattributed"
        );
    }
    let mut recorded = Vec::new();
    for receipt_op in &scan.ops {
        let Some(op) = op_for_receipt(&receipt_op.op) else {
            warn!(
                session = %tug_session_id,
                op = %receipt_op.op,
                "unknown receipt op; skipped"
            );
            continue;
        };
        // The verb's own testimony of which hunks it applied is the
        // strongest anchor there is — the id is already what the current
        // diff's hunks are keyed by (Spec S05). It belongs to the path the
        // bytes landed on; a rename's takeoff point carries none.
        let hunk_spans = crate::feeds::attribution::hunk_spans(&receipt_op.hunks);
        // A rename names both ends, same as a parsed one.
        let mut targets: Vec<(&str, &[crate::session_ledger::FileEventSpan])> =
            vec![(receipt_op.path.as_str(), &hunk_spans)];
        if let Some(orig) = receipt_op.orig_path.as_deref() {
            targets.push((orig, &[]));
        }
        for (target, spans) in targets {
            if let Some(path) = record_cmd_event(
                Path::new(target),
                op,
                tool_use_id,
                None,
                spans,
                at,
                tug_session_id,
                canonical_project_dir,
                repo_root_cache,
                project_dir,
                ledger,
            )
            .await
            {
                recorded.push(path);
            }
        }
    }
    recorded
}

// ---------------------------------------------------------------------------
// relay_session_io — generic, testable inner relay
// ---------------------------------------------------------------------------

/// Single relay iteration: handshake with the child, pump CODE_INPUT into
/// stdin, splice-stamp stdout lines into the merger channel, populate
/// `engine_session_id` on `session_init`, and publish `SESSION_STATE = live`
/// once a `session_init` arrives.
///
/// Generic over the stdin/stdout concrete types so tests can drive this
/// directly with [`tokio::io::duplex`] streams instead of a real subprocess.
///
/// This spelling is the tests' entry point. The bridge runs the same body
/// through [`run_relay_contained`], which also needs to see the bracket flag.
#[cfg(test)]
#[allow(clippy::too_many_arguments)]
pub async fn relay_session_io(
    tug_session_id: &TugSessionId,
    ledger_entry: &Arc<Mutex<LedgerEntry>>,
    input_rx: &mut mpsc::Receiver<Frame>,
    merger_tx: &mpsc::Sender<Frame>,
    state_tx: &broadcast::Sender<Frame>,
    control_tx: Option<&broadcast::Sender<Frame>>,
    stdin: Box<dyn AsyncWrite + Send + Unpin>,
    lines: Lines<BufReader<Box<dyn AsyncRead + Send + Unpin>>>,
    project_dir: &str,
    sessions_recorder: &Arc<dyn SessionsRecorder>,
    session_ledger: Option<&crate::ledger_handle::LedgerHandle>,
    changeset_bumper: &crate::feeds::changeset::ChangesetBumper,
    cancel: &CancellationToken,
) -> RelayOutcome {
    let bracket_open = AtomicBool::new(false);
    relay_session_io_tracked(
        tug_session_id,
        ledger_entry,
        input_rx,
        merger_tx,
        state_tx,
        control_tx,
        stdin,
        lines,
        project_dir,
        sessions_recorder,
        session_ledger,
        changeset_bumper,
        cancel,
        &bracket_open,
        &mut AccountWatch::default(),
    )
    .await
}

/// [`relay_session_io`], publishing whether a replay bracket is open.
///
/// `bracket_open` mirrors the relay's own `in_replay` — true from the
/// `replay_started` it forwards to the `replay_complete` that closes it. It
/// lives outside the future so it outlives it: when the relay unwinds
/// mid-bracket, its locals are gone, and the flag is how
/// [`run_relay_contained`] knows a bracket is still open downstream and owes
/// a close.
#[allow(clippy::too_many_arguments)]
async fn relay_session_io_tracked(
    tug_session_id: &TugSessionId,
    ledger_entry: &Arc<Mutex<LedgerEntry>>,
    input_rx: &mut mpsc::Receiver<Frame>,
    merger_tx: &mpsc::Sender<Frame>,
    state_tx: &broadcast::Sender<Frame>,
    // The CONTROL feed — see [`run_session_bridge`]. `None` in harnesses with
    // no control feed wired.
    control_tx: Option<&broadcast::Sender<Frame>>,
    mut stdin: Box<dyn AsyncWrite + Send + Unpin>,
    mut lines: Lines<BufReader<Box<dyn AsyncRead + Send + Unpin>>>,
    project_dir: &str,
    sessions_recorder: &Arc<dyn SessionsRecorder>,
    // Optional `SessionLedger` handle for per-turn telemetry reads
    // during the replay window. `None` in tests that don't wire a
    // ledger — replayed `turn_complete` frames pass through unchanged.
    session_ledger: Option<&crate::ledger_handle::LedgerHandle>,
    // Fired after each file-event write so the workspace's ChangesetFeed
    // recomputes immediately. Disconnected in harnesses without a
    // workspace registry.
    changeset_bumper: &crate::feeds::changeset::ChangesetBumper,
    cancel: &CancellationToken,
    bracket_open: &AtomicBool,
    // Whether the user has left the account this child spends.
    account: &mut AccountWatch,
) -> RelayOutcome {
    // Captured when tugcode emits `resume_failed`. tugcode then
    // exits cleanly (no silent fresh-spawn fallback); we promote the
    // subsequent EOF from `Crashed` (would retry) to `ResumeFailed`
    // (terminal).
    let mut resume_failed: Option<(String, String)> = None;

    // Replay-window flag. Set when tugcode emits `replay_started`,
    // cleared on `replay_complete`. Gates `record_turn` so replayed
    // `turn_complete` frames (one per persisted turn from JSONL) do
    // NOT re-bump the ledger row's `turn_count` — only LIVE turns
    // count. Without this gate every reconnect / restore inflates
    // the picker's "N turns" subtitle by the full transcript length.
    let mut in_replay = false;

    // Per-replay-window telemetry index. Built once on `replay_started`
    // (when we have the claude session id from a prior `session_init`)
    // and consulted on every replayed `turn_complete` for the inline
    // attach. `None` between replay windows; `Some(empty)` when no
    // telemetry rows exist for the session (still a valid lookup, the
    // get just misses and the frame passes through unchanged).
    //
    // Built up-front rather than per-row to amortize the sqlite query
    // — one `list_turn_telemetry` call per replay window, then O(1)
    // HashMap lookups per turn.
    let mut replay_telemetry: Option<
        std::collections::HashMap<String, crate::session_ledger::TurnTelemetryRow>,
    > = None;

    // Replay-window forward instrumentation: wall-clock anchor + count
    // of frames forwarded to the merger inside the window. Emitted as
    // a `perf.replay_forward` session-lifecycle trace on the bracket
    // close so the per-resume waterfall has the tugcast leg. The mpsc
    // send to the merger is awaited (backpressure, never dropped);
    // the lossy hop is the per-client broadcast downstream, counted
    // separately at the router's lag-recovery branch.
    let mut replay_forward_started: Option<std::time::Instant> = None;
    let mut replay_frames_forwarded: u64 = 0;
    // Turns whose persisted multi-clock timing was overlaid onto the
    // replayed `turn_complete` inside this window. Reported alongside
    // the forwarded-frame count: the overlay is a silent best-effort
    // path, and `injected=0` against a non-empty row index is exactly
    // the shape of a lost-timings regression (every replayed turn's
    // TIME then reads `—`).
    let mut replay_telemetry_injected: u64 = 0;

    // Attribution pending map ([P04]). Populated on each exact-tool
    // `tool_use`, consumed on its successful `tool_result`. Relay-local
    // (one per session's relay), size-capped with oldest eviction, and
    // never cleared on `turn_complete` — a background agent's child
    // `tool_use`/`tool_result` pair can straddle a turn boundary
    // (subagent-tail re-emission), and clearing at the boundary would
    // orphan exactly the edits attribution exists to catch.
    let mut pending_calls = PendingCalls::new();

    // `project_dir` arrives already canonical (the caller ran it through the
    // gateway). Adopt it as the bucket key and cache the session's canonical
    // repo root: sticky once found, re-probed while `None` so a repo that
    // appears mid-session (a `git init`) starts being projected.
    let canonical_project_dir = CanonicalPath::from_canonical(project_dir);
    let mut repo_root_cache: Option<CanonicalPath> = None;

    // Fingerprint brackets ([P05]), both relay-local — capture is a private,
    // per-session affair that never observes (or marks) another session; the
    // cross-session question ("is this file contended?") is answered at read
    // time from ledger rows, per-file ([D112]).
    //
    // - `open_bash`: per-call Bash brackets keyed by `tool_use_id`, opened on
    //   the Bash `tool_use`, closed by its `tool_result`.
    // - `open_turn`: the turn-scoped fallback bracket, opened when a
    //   `user_message` is forwarded to tugcode stdin, closed on that turn's
    //   non-replayed `turn_complete`. It mints `origin='turn'` rows only for
    //   working-tree deltas no exact/Bash row already recorded this turn (G2
    //   pre-snapshot race, G3 relay crash mid-Bash within a live turn),
    //   deduped via `turn_recorded_paths`.
    //
    // Relay-local means no cleanup ceremony: a crashed relay just drops its
    // brackets, and the read side's bucket surfacing covers the residual gap.
    let mut open_bash: HashMap<String, OpenBracket> = HashMap::new();
    let mut open_turn: Option<OpenBracket> = None;
    // The command-text half of the parse∩delta rule: what each in-flight Bash
    // call literally declared, keyed by `tool_use_id`. Populated on the
    // `tool_use` frame (live and replayed alike), consumed at its result.
    let mut pending_cmds = PendingCmds::new();
    // The facts library's own Bash map ([P06]) — unfiltered, so a `cargo
    // nextest run` (which names no file and so enters neither map above) still
    // becomes a `shell` fact and a `test_run` fact.
    let mut pending_shell_facts = PendingShellFacts::new();
    let mut turn_recorded_paths: std::collections::HashSet<String> =
        std::collections::HashSet::new();
    // Paths a verb reported it wrote and then put back byte-identical, for the
    // whole turn. A `tugtool file probe` restore is the only source: the tree
    // moved and moved back, so neither the command's own bracket nor the
    // turn's has anything to attribute. Accumulated across the turn because
    // the turn bracket closes long after the probe's own tool_use, and cleared
    // with `turn_recorded_paths` at `turn_complete`.
    let mut turn_restored_paths: std::collections::HashSet<CanonicalPath> =
        std::collections::HashSet::new();

    // Handshake: write protocol_init, then wait up to 5s for protocol_ack.
    let protocol_init = b"{\"type\":\"protocol_init\",\"version\":1}\n";
    if let Err(e) = stdin.write_all(protocol_init).await {
        error!(session = %tug_session_id, error = %e, "failed to write protocol_init");
        return RelayOutcome::Crashed;
    }

    let ack = tokio::time::timeout(Duration::from_secs(5), lines.next_line()).await;
    match ack {
        Ok(Ok(Some(line))) if line.contains("\"type\":\"protocol_ack\"") => {
            info!(session = %tug_session_id, "protocol handshake successful");
        }
        Ok(Ok(Some(line))) => {
            error!(session = %tug_session_id, line, "invalid protocol_ack");
            return RelayOutcome::Crashed;
        }
        Ok(Ok(None)) => {
            error!(session = %tug_session_id, "tugcode stdout closed before protocol_ack");
            return RelayOutcome::Crashed;
        }
        Ok(Err(e)) => {
            error!(session = %tug_session_id, error = %e, "read error during protocol_ack");
            return RelayOutcome::Crashed;
        }
        Err(_) => {
            error!(session = %tug_session_id, "protocol_ack timed out");
            return RelayOutcome::Crashed;
        }
    }

    // Replay-bracket watchdog. Armed at `replay_started`, disarmed at
    // `replay_complete` (the arm below is guarded on `in_replay`), and its own
    // arm of the select — so it fires on the clock whether or not tugcode
    // ever writes another line. The case it exists for is a bracket opened
    // and never closed, which is exactly the case in which no further line
    // arrives to run a check that lived in the line arm.
    let replay_deadline = sleep(REPLAY_BRACKET_DEADLINE);
    tokio::pin!(replay_deadline);

    // After a planned restart the relay forwards no input until the new
    // child's `session_init`, and then the frame the last relay held goes
    // first, ahead of anything that arrived while the child was replaced.
    let mut awaiting_init = ledger_entry.lock().await.planned_restart;
    let replaces_a_child = awaiting_init;
    let mut backlog: VecDeque<Frame> = VecDeque::new();
    // The next `user_message` is the one the last relay held.
    let mut held_next = false;
    // Set by this child's `session_init`: from then on there is a
    // conversation its replacement can resume.
    let mut announced = false;
    let quiesced = Arc::clone(&ledger_entry.lock().await.quiesced);

    // Relay loop.
    loop {
        // The user changed the account and no turn is on the old one: the
        // child is replaced now, by the path a spent token takes, so what
        // the card says it runs on is what its next turn spends. A turn in
        // flight, or one tugcode still holds in its queue, finishes first.
        // The wait is armed before the look, so a turn that ends between
        // the two is not missed.
        let turn_ended = quiesced.notified();
        tokio::pin!(turn_ended);
        if account.left && announced && !in_replay {
            turn_ended.as_mut().enable();
            let mut entry = ledger_entry.lock().await;
            if !entry.turn_active() && entry.queued_commands.is_empty() {
                entry.planned_restart = true;
                drop(entry);
                info!(session = %tug_session_id, "openai account changed; restarting the child between turns");
                return RelayOutcome::PlannedRestart { held: None };
            }
        }
        tokio::select! {
            biased;
            _ = cancel.cancelled() => {
                info!(session = %tug_session_id, "relay cancelled");
                return RelayOutcome::Cancelled;
            }
            _ = account.changed(), if account.listening() => {}
            _ = &mut turn_ended, if account.left => {}
            // tugcode guarantees a `replay_complete` for every
            // `replay_started`, but a latched bracket is too expensive to
            // leave to one process's good behavior: while `in_replay` is stuck
            // true the relay opens no Bash brackets, never closes the turn
            // bracket, and mislabels exact rows — a standing attribution
            // outage (the 2026-07-25 blackout class) — and downstream the
            // deck sits in `replaying` and the merger's counter sits above
            // zero. Force live mode, say so, and close the bracket for both of
            // them through the frame they already end one on.
            _ = &mut replay_deadline, if in_replay => {
                warn!(
                    session = %tug_session_id,
                    open_secs = REPLAY_BRACKET_DEADLINE.as_secs(),
                    "replay bracket open past deadline; forcing live capture and closing it (bash/turn attribution was suppressed while open)"
                );
                in_replay = false;
                bracket_open.store(false, Ordering::Relaxed);
                replay_telemetry = None;
                replay_forward_started = None;
                let close = synthetic_replay_complete(
                    tug_session_id,
                    "replay_timeout",
                    "The restore stopped making progress.",
                );
                if merger_tx.send(close).await.is_err() {
                    warn!(session = %tug_session_id, "merger receiver closed; ending relay");
                    return RelayOutcome::Cancelled;
                }
            }
            line_result = lines.next_line() => {
                match line_result {
                    Ok(Some(line)) => {
                        // Set by a live `turn_complete` that failed on a
                        // spent sign-in; read after the frame is forwarded.
                        let mut restart_after_forward = false;
                        // Every change of the live claude session id is
                        // announced here, immediately BEFORE the `session_init`
                        // that records it ([P05]). The announcement stages
                        // **provenance only** — where the segment came from —
                        // because identity is the line's and the entry already
                        // knows which line that is ([P04]).
                        if line.contains("\"type\":\"session_segment\"") {
                            // The `arc-stage` line is written here rather than
                            // by the runner that dispatched the rotation,
                            // because the record names the stage's **claude**
                            // session id and nobody knows that id until claude
                            // announces it. What the runner asked for and what
                            // actually started are then the same fact, which
                            // is what the lineage restore reads back ([P10]).
                            let announcement = parse_session_segment(line.as_bytes());
                            if let Some(segment) = announcement.as_ref() {
                                if segment.kind == "rotation" {
                                    if let (Some(arc_name), Some(kind)) = (
                                        segment.arc.as_deref(),
                                        segment.stage.as_deref().and_then(ArcStage::parse),
                                    ) {
                                        // The owner goes down first, so no
                                        // gap leaves a seat unattributed. A
                                        // launch with no instance id writes
                                        // nothing — an unowned arc is every
                                        // runner's to judge, as it always was.
                                        let paths = Paths::from_env();
                                        if let Some(instance) = paths.instance_id.as_deref() {
                                            if let Err(err) = append_arc_owner(
                                                &paths,
                                                Path::new(project_dir),
                                                arc_name,
                                                instance,
                                            ) {
                                                warn!(
                                                    session = %tug_session_id,
                                                    arc = %arc_name,
                                                    error = %err,
                                                    "arc owner line write failed"
                                                );
                                            }
                                        }
                                        if let Err(err) = append_arc_stage(
                                            &paths,
                                            Path::new(project_dir),
                                            arc_name,
                                            kind,
                                            &segment.new_session_id,
                                            segment.model.as_deref(),
                                        ) {
                                            warn!(
                                                session = %tug_session_id,
                                                arc = %arc_name,
                                                error = %err,
                                                "arc stage line write failed"
                                            );
                                        }
                                    }
                                }
                            }
                            if let Some(segment) = announcement {
                                info!(
                                    session = %tug_session_id,
                                    parent = %segment.parent_session_id,
                                    kind = %segment.kind,
                                    stage = segment.stage.as_deref().unwrap_or("-"),
                                    "a segment was announced"
                                );
                                let mut entry = ledger_entry.lock().await;
                                let engine = entry.engine;
                                // A queue, not a slot: two announcements can be
                                // in flight before either init arrives, and a
                                // slot let the second overwrite the first —
                                // which left one segment attached to nothing.
                                entry.pending_segments.push_back(
                                    crate::feeds::agent_supervisor::PendingSegment {
                                        new_session_id: segment.new_session_id.clone(),
                                        parent_session_id: segment.parent_session_id.clone(),
                                        kind: segment.kind.clone(),
                                        // `None` on everything but a rewind:
                                        // `fork_point IS NULL` is what tells a
                                        // rotation edge from a rewind edge.
                                        fork_point: segment.fork_point.clone(),
                                        // Recorded from the announcement so the
                                        // restore can redraw this divider
                                        // without an arc record to consult
                                        // ([P10]).
                                        stage_label: segment.stage.clone(),
                                        stage_model: segment.model.clone(),
                                        engine,
                                    },
                                );
                            }
                        }

                        // `session_init` path: atomic promote. Lock the
                        // ledger entry once and perform all four side
                        // effects — populate `engine_session_id`, flip
                        // `spawn_state` to `Live`, drain the per-session
                        // queue into `input_tx`, and publish the wire
                        // `SESSION_STATE = live` frame — so there is no
                        // intermediate state visible to other tasks where
                        // `spawn_state == Live` but the queue still holds
                        // frames that must precede any dispatcher-forwarded
                        // frame on input_tx.
                        //
                        // This is the sole point in the supervisor where
                        // ledger `Live` and wire `live` are established;
                        // the two are now semantically identical
                        // ("handshake done and session_init received").
                        //
                        // Guard: only promote if we're still in `Spawning`.
                        // A racing `close_session` that has already flipped
                        // us to `Closed`, or a previous iteration that
                        // already promoted, both short-circuit cleanly.
                        if line.contains("\"type\":\"session_init\"") {
                            announced = true;
                            if awaiting_init {
                                awaiting_init = false;
                                let mut entry = ledger_entry.lock().await;
                                entry.planned_restart = false;
                                backlog.extend(entry.held_for_restart.take());
                                held_next = !backlog.is_empty();
                            }
                            let claude_id = parse_engine_session_id(line.as_bytes());
                            tracing::info!(
                                target: "dev::session-lifecycle",
                                event = "session_init.parse",
                                tug_session_id = %tug_session_id,
                                engine_session_id = claude_id.as_deref().unwrap_or(""),
                            );
                            // Snapshot the per-session bookkeeping fields the
                            // ledger needs (workspace key + bound card id) under
                            // the same lock that promotes Spawning→Live. These
                            // are populated by `do_spawn_session` before the
                            // bridge starts, so they're guaranteed present.
                            //
                            // Persistence of the (card_id → session) binding
                            // flows through the `sessions_recorder.record(...)`
                            // call below, which writes into the sqlite-backed
                            // `SessionLedger` keyed by claude's session id. The
                            // ledger row's `card_id` column is the source of
                            // truth for the client-side restore (consumed via
                            // the `list_card_bindings` CONTROL verb).
                            let (
                                workspace_key,
                                card_id,
                                tag,
                                segment,
                                entry_line_id,
                                rebound,
                                previous_claude_id,
                                engine,
                            ) = {
                                let mut entry = ledger_entry.lock().await;
                                let previous_claude_id = entry.engine_session_id.clone();
                                if let Some(id) = &claude_id {
                                    if entry.engine_session_id.as_deref() != Some(id.as_str()) {
                                        entry.turns_ended = 0;
                                        // The split counts go with the total
                                        // ([P02]). `stage_turn_ended` reads
                                        // `prompt_turns_ended`, so a count
                                        // carried across a rotation tells the
                                        // wheel the fresh stage has already
                                        // answered — and an audit seated a
                                        // moment ago is stopped as one that
                                        // ended without marking. The opener
                                        // stays: the rotation's own prompt
                                        // wrote it before this init arrived.
                                        entry.prompt_turns_ended = 0;
                                        entry.wake_turns_ended = 0;
                                        entry.turn_api_error = false;
                                        entry.turn_usage_limit = None;
                                        // Without this the cancel latches
                                        // across a rotation and the next
                                        // stage stops the moment it ends its
                                        // first turn.
                                        entry.turn_cancelled = false;
                                        // The window belongs to the claude
                                        // that filled it. Carried across, a
                                        // rotation's fresh session would be
                                        // judged on the context it was
                                        // spawned to escape — and compacted
                                        // or rotated again on its first step.
                                        entry.context_window_tokens = None;
                                    }
                                    entry.engine_session_id = Some(id.clone());
                                }
                                // The announcement this init names ([P04]),
                                // taken from wherever it sits in the queue —
                                // two can be in flight, and an init consumes
                                // only the one that named its id.
                                let segment = claude_id.as_deref().and_then(|id| {
                                    let at = entry
                                        .pending_segments
                                        .iter()
                                        .position(|s| s.new_session_id == id)?;
                                    entry.pending_segments.remove(at)
                                });
                                if entry.spawn_state == SpawnState::Spawning {
                                    entry.spawn_state.try_transition(SpawnState::Live).ok();
                                    // This process has now watched a child run
                                    // for this entry, which is what makes a
                                    // later `Idle` a death rather than a card
                                    // that has not spawned yet ([P05]).
                                    entry.ever_live_here = true;
                                    // An arc seated here before a relaunch has
                                    // been waiting for exactly this.
                                    crate::feeds::arc_runner::wake();
                                    if let Some(tx) = entry.input_tx.clone() {
                                        while let Some(queued) = entry.queue.pop() {
                                            if tx.try_send(queued).is_err() {
                                                break;
                                            }
                                        }
                                    }
                                    // broadcast::Sender::send is synchronous,
                                    // so we can publish the wire frame while
                                    // the ledger lock is still held.
                                    let _ = state_tx.send(build_session_state_frame(
                                        tug_session_id,
                                        "live",
                                        None,
                                    ));
                                }
                                // Which line this segment joins. A plain
                                // `/new` is the one kind that births one
                                // ([P03]); every other kind is another segment
                                // of the line the card already has, and joins
                                // it by reference — the entry is asked, never
                                // the ledger.
                                // `relocate` — a directory change's fork —
                                // deliberately joins too: the deck provisioned
                                // a fresh line for it on the spawn payload, so
                                // the entry's line is already the new one
                                // ([P06]).
                                let mut rebound = None;
                                if segment.as_ref().is_some_and(|s| s.kind == "new") {
                                    if let Some(ledger) = session_ledger {
                                        let owner = claude_id
                                            .as_deref()
                                            .unwrap_or_else(|| tug_session_id.as_str())
                                            .to_string();
                                        let card = entry.card_id.clone();
                                        let dir = project_dir.to_string();
                                        match ledger
                                            .run(move |l| {
                                                l.birth_line(
                                                    None,
                                                    &owner,
                                                    card.as_deref(),
                                                    &dir,
                                                    None,
                                                    crate::session_ledger::now_millis(),
                                                )
                                            })
                                            .await
                                        {
                                            Ok(line) => {
                                                entry.line_id = Some(line.line_id.clone());
                                                rebound = Some(line);
                                            }
                                            Err(err) => warn!(
                                                session = %tug_session_id,
                                                error = %err,
                                                "line birth failed; the new session joins the card's existing line"
                                            ),
                                        }
                                    }
                                } else if entry.line_id.is_none() {
                                    // An entry nothing has told about its line —
                                    // a bridge started before the spawn payload
                                    // carried one. Read it off the parent the
                                    // announcement named, else off whatever row
                                    // this id already has.
                                    entry.line_id = match session_ledger {
                                        Some(ledger) => {
                                            let parent = segment
                                                .as_ref()
                                                .map(|s| s.parent_session_id.clone());
                                            let own = claude_id.clone();
                                            ledger
                                                .run(move |l| {
                                                    parent
                                                        .as_deref()
                                                        .and_then(|p| l.line_of(p))
                                                        .or_else(|| {
                                                            own.as_deref()
                                                                .and_then(|id| l.line_of(id))
                                                        })
                                                })
                                                .await
                                        }
                                        None => None,
                                    };
                                }
                                // An id that changed with nothing announcing it
                                // is the case that used to strand a segment from
                                // its line. It is recorded on the entry's line
                                // anyway — never as a stranger — and said out
                                // loud, because a silent one is invisible.
                                if segment.is_none()
                                    && claude_id.is_some()
                                    && previous_claude_id.is_some()
                                    && previous_claude_id != claude_id
                                {
                                    warn!(
                                        event = "segment.unannounced",
                                        session = %tug_session_id,
                                        previous = previous_claude_id.as_deref().unwrap_or("-"),
                                        current = claude_id.as_deref().unwrap_or("-"),
                                        "the claude session id changed with no announcement; \
                                         recording the segment on the card's line"
                                    );
                                }
                                (
                                    entry.workspace_key.as_ref().to_owned(),
                                    entry.card_id.clone(),
                                    entry.tag.clone(),
                                    segment,
                                    entry.line_id.clone(),
                                    rebound,
                                    previous_claude_id,
                                    // The engine the segment runs on, which a
                                    // pending segment takes from the entry too.
                                    entry.engine,
                                )
                            };
                            // The card's line moved, so the binding must follow
                            // it — and with it every deck store keyed by line.
                            if let (Some(tx), Some(line), Some(card)) =
                                (control_tx, rebound.as_ref(), card_id.as_deref())
                            {
                                let _ = tx.send(
                                    crate::feeds::agent_supervisor::build_session_line_rebound_frame(
                                        card,
                                        tug_session_id.as_str(),
                                        line,
                                    ),
                                );
                            }

                            // Record under claude's own session id — that
                            // is the on-disk file name, the only thing
                            // `--resume` accepts, and the unforgeable
                            // identity of the conversation. Tugdeck's
                            // prompt history follows the same id (read
                            // from `CodeSessionStore.claudeSessionId`,
                            // which is captured from this same
                            // `session_init`), so picker → sessions
                            // record → prompt history all key on the
                            // string claude told us, never on a value
                            // we assumed and forced.
                            //
                            // If claude failed to emit one we still need
                            // SOMETHING to key by; fall back to the
                            // tug session id and log loudly. In practice
                            // this only happens on malformed payloads.
                            let record_id = match claude_id.as_deref() {
                                Some(id) => id,
                                None => {
                                    warn!(
                                        tug_session_id = %tug_session_id,
                                        "session_init payload missing session_id; \
                                         recording under tug_session_id as a fallback"
                                    );
                                    tug_session_id.as_str()
                                }
                            };
                            // `card_id` is `None` only if `do_spawn_session`
                            // didn't populate it (which only happens for ledger
                            // entries rebound from tugbank at startup). The
                            // ledger column tolerates that — the row tracks
                            // "live, no current card" and a later real bind
                            // overwrites it.
                            let card_id_for_ledger = card_id.as_deref().unwrap_or("");
                            {
                                let record_id = record_id.to_owned();
                                let workspace_key = workspace_key.clone();
                                let project_dir = project_dir.to_owned();
                                let card_id = card_id_for_ledger.to_owned();
                                let tag = tag.clone();
                                let line_id = entry_line_id.clone();
                                offload_recorder(sessions_recorder, move |r| {
                                    r.record(SessionRecord {
                                        session_id: &record_id,
                                        workspace_key: &workspace_key,
                                        project_dir: &project_dir,
                                        card_id: &card_id,
                                        tag: tag.as_deref(),
                                        line_id: line_id.as_deref(),
                                        engine,
                                    })
                                })
                                .await;
                            }
                            // An engine that mints its own ids leaves the
                            // card's address with no row, so the ledger is
                            // told which row it stands for.
                            if record_id != tug_session_id.as_str()
                                && let Some(ledger) = session_ledger
                            {
                                let alias = tug_session_id.to_string();
                                let row_id = record_id.to_owned();
                                if let Err(err) = ledger
                                    .run(move |l| l.note_session_alias(&alias, &row_id))
                                    .await
                                {
                                    warn!(
                                        session = %tug_session_id,
                                        error = %err,
                                        "note_session_alias failed; what this session records will not reach its row"
                                    );
                                }
                            }
                            // A prompt that beat this init opened its turn
                            // with no claude id to file the latch under, and
                            // the row it belongs on exists only now: file it
                            // here, or the row reads idle for the whole turn.
                            // Pushes only when the latch moved.
                            publish_turn_latch(sessions_recorder, ledger_entry).await;
                            // **The card's seat moved.** The row push above
                            // told the deck the segment exists and which line
                            // it is on; it did not say the card is now sitting
                            // on it, and the deck has no way to work that out —
                            // a rotation leaves the retired segment's row
                            // `live` too, so "the newest live row on this line"
                            // is not an answer, it is a race (`at0503`).
                            //
                            // Sent after `record`, so the ordering W2 settled
                            // is untouched: the row push, then `bind_arc_ok`,
                            // then this. Only for an id the deck has not been
                            // told: one that *changed*, or a first one that is
                            // not the address the spawn ack named, which is
                            // every fresh Codex thread. Never for a `/new`,
                            // which births a line and has
                            // `session_line_rebound` for exactly this job.
                            if let (Some(tx), Some(card), Some(line), Some(current)) = (
                                control_tx,
                                card_id.as_deref(),
                                entry_line_id.as_deref(),
                                claude_id.as_deref(),
                            ) && rebound.is_none()
                                && previous_claude_id
                                    .as_deref()
                                    .unwrap_or_else(|| tug_session_id.as_str())
                                    != current
                            {
                                let _ = tx.send(
                                    crate::feeds::agent_supervisor::build_session_line_seated_frame(
                                        card,
                                        tug_session_id.as_str(),
                                        current,
                                        line,
                                    ),
                                );
                            }
                            // The latch belongs to the entry's current
                            // segment only. A prompt queued while this
                            // segment spawned (a rotation's stage prompt)
                            // filed its open under the segment it replaces,
                            // whose row stays `live`; nothing would ever close
                            // it there, so the latch leaves that row here.
                            //
                            // Last, after the new row holds the turn and the
                            // card is seated on it: the deck reads a card's
                            // turn off the row the card is seated on, so a
                            // push of the old row any earlier tells a card
                            // whose turn is just starting that it has none.
                            // And the turn moved rather than ended, so the old
                            // row stops naming it.
                            if let (Some(previous), Some(current)) =
                                (previous_claude_id.clone(), claude_id.as_deref())
                                && previous != current
                            {
                                offload_recorder(sessions_recorder, move |r| {
                                    r.record_turn_moved_off(&previous)
                                })
                                .await;
                            }
                            // The folders the session holds follow it onto
                            // the new row, so a fork, a rewind or a continue
                            // resumed after a relaunch still holds them. A
                            // `/new` and a rotation are new sessions, which
                            // start without them; tugcode clears its own list
                            // on the same two.
                            if let Some(ledger) = session_ledger {
                                let fresh = segment
                                    .as_ref()
                                    .is_some_and(|s| s.kind == "new" || s.kind == "rotation");
                                let dirs = {
                                    let mut entry = ledger_entry.lock().await;
                                    if fresh {
                                        entry.granted_dirs = Some(Vec::new());
                                    }
                                    entry.granted_dirs.clone().unwrap_or_default()
                                };
                                if !dirs.is_empty() {
                                    let row = record_id.to_string();
                                    if let Err(err) =
                                        ledger.run(move |l| l.set_granted_dirs(&row, &dirs)).await
                                    {
                                        warn!(
                                            session = %tug_session_id,
                                            error = %err,
                                            "set_granted_dirs failed; the new segment will not carry its folders across a relaunch"
                                        );
                                    }
                                }
                            }
                            // The segment now exists on its line; write its
                            // provenance beside it.
                            if let (Some(ledger), Some(fork)) = (session_ledger, &segment) {
                                let record_id = record_id.to_string();
                                let fork = fork.clone();
                                let sid = tug_session_id.clone();
                                ledger
                                    .run(move |ledger| {
                                        if let Err(err) = ledger.set_fork_provenance(
                                            &record_id,
                                            &fork.parent_session_id,
                                            fork.fork_point.as_deref(),
                                        ) {
                                            warn!(
                                                session = %sid,
                                                error = %err,
                                                "set_fork_provenance failed; the fork keeps its callsign but loses its parentage record"
                                            );
                                        }
                                        // The engine the new id is a thread on,
                                        // written with the fork's provenance.
                                        if let Err(err) =
                                            ledger.set_engine(&record_id, fork.engine)
                                        {
                                            warn!(
                                                session = %sid,
                                                error = %err,
                                                "set_engine failed; the segment reads as the default engine"
                                            );
                                        }
                                        // What the rotation seated it as, beside where
                                        // it came from: the fork edge and these two
                                        // columns are the whole of what a restore needs
                                        // to redraw the transcript's divider ([P10]).
                                        if let Some(label) = fork.stage_label.as_deref() {
                                            if let Err(err) = ledger.set_stage_provenance(
                                                &record_id,
                                                label,
                                                fork.stage_model.as_deref(),
                                            ) {
                                                warn!(
                                                    session = %sid,
                                                    error = %err,
                                                    "set_stage_provenance failed; the rotation lands but its divider will not survive a relaunch"
                                                );
                                            }
                                        }
                                    })
                                    .await;
                            }
                        }

                        // Track replay window so the LIVE-turn check
                        // below skips replayed `turn_complete` frames.
                        // Tugcode brackets every replay run with
                        // `replay_started` ... `replay_complete`; turn
                        // events between those markers are persisted
                        // history, not new turns, and must not re-bump
                        // the ledger's `turn_count`.
                        if line.contains("\"type\":\"replay_started\"") {
                            in_replay = true;
                            bracket_open.store(true, Ordering::Relaxed);
                            replay_deadline
                                .as_mut()
                                .reset(tokio::time::Instant::now() + REPLAY_BRACKET_DEADLINE);
                            replay_forward_started = Some(std::time::Instant::now());
                            replay_frames_forwarded = 0;
                            // Lazily populate the per-replay-window
                            // telemetry index. The claude session id is
                            // set by a prior `session_init` (cold-boot
                            // path resumes only run after handshake);
                            // if it's absent we skip the load and
                            // replayed `turn_complete` frames pass
                            // through unchanged — the client reducer's
                            // zero-derived block applies.
                            if let Some(ledger) = session_ledger {
                                let claude_id = {
                                    let entry = ledger_entry.lock().await;
                                    entry.engine_session_id.clone()
                                };
                                if let Some(id) = claude_id {
                                    let (telemetry, breakdown) = ledger
                                        .run(move |l| {
                                            (
                                                l.list_turn_telemetry(&id),
                                                l.get_context_breakdown(&id),
                                            )
                                        })
                                        .await;
                                    match telemetry {
                                        Ok(rows) => {
                                            let map = rows
                                                .into_iter()
                                                .map(|r| (r.msg_id.clone(), r))
                                                .collect();
                                            replay_telemetry = Some(map);
                                        }
                                        Err(e) => {
                                            warn!(
                                                session = %tug_session_id,
                                                error = %e,
                                                "list_turn_telemetry failed; replay will carry zero-derived telemetry"
                                            );
                                        }
                                    }
                                    // Bind-time inline of the persisted
                                    // `/context`-style breakdown. Synthesize
                                    // a `context_breakdown` wire frame from
                                    // the stored payload and emit it ahead
                                    // of the replayed transcript so the
                                    // popover renders pre-populated instead
                                    // of falling through to the 20.4.7.C
                                    // `cost_update`-derived view.
                                    //
                                    // `from_supervisor_attach: true` tells
                                    // the tugdeck reducer to project this
                                    // frame onto its snapshot but NOT
                                    // dispatch a `record_context_breakdown`
                                    // effect — the row already exists, the
                                    // round-trip would be a no-op UPSERT.
                                    //
                                    // Parse-and-rebuild rather than
                                    // byte-splice: the parse cost is
                                    // microseconds for a payload of this
                                    // size, and the resulting JSON is
                                    // robust to any whitespace / key-order
                                    // shifts in how the payload was
                                    // originally serialized.
                                    match breakdown {
                                        Ok(Some(row)) => {
                                            match serde_json::from_slice::<serde_json::Value>(
                                                &row.payload,
                                            ) {
                                                Ok(payload_value) => {
                                                    let mut wire = serde_json::json!({
                                                        "type": "context_breakdown",
                                                        "ipc_version": 2,
                                                        "from_supervisor_attach": true,
                                                    });
                                                    if let (
                                                        Some(payload_obj),
                                                        Some(wire_obj),
                                                    ) = (
                                                        payload_value.as_object(),
                                                        wire.as_object_mut(),
                                                    ) {
                                                        for (k, v) in payload_obj {
                                                            wire_obj
                                                                .insert(k.clone(), v.clone());
                                                        }
                                                        match serde_json::to_vec(&wire) {
                                                            Ok(bytes) => {
                                                                let spliced =
                                                                    splice_tug_session_id(
                                                                        &bytes,
                                                                        tug_session_id.as_str(),
                                                                    );
                                                                let frame = Frame::new(
                                                                    FeedId::CODE_OUTPUT,
                                                                    spliced,
                                                                );
                                                                if merger_tx
                                                                    .send(frame)
                                                                    .await
                                                                    .is_err()
                                                                {
                                                                    warn!(
                                                                        session = %tug_session_id,
                                                                        "merger receiver closed during context_breakdown bind-attach"
                                                                    );
                                                                    return RelayOutcome::Cancelled;
                                                                }
                                                            }
                                                            Err(e) => {
                                                                warn!(
                                                                    session = %tug_session_id,
                                                                    error = %e,
                                                                    "context_breakdown bind-attach serialize failed; falling through"
                                                                );
                                                            }
                                                        }
                                                    } else {
                                                        warn!(
                                                            session = %tug_session_id,
                                                            "persisted context_breakdown payload not a JSON object; skipping bind-attach"
                                                        );
                                                    }
                                                }
                                                Err(e) => {
                                                    warn!(
                                                        session = %tug_session_id,
                                                        error = %e,
                                                        "persisted context_breakdown payload not valid JSON; falling through"
                                                    );
                                                }
                                            }
                                        }
                                        Ok(None) => {
                                            // No persisted breakdown for this
                                            // session yet — popover hits the
                                            // 20.4.7.C fallback view until
                                            // the first live `context_breakdown`
                                            // frame lands.
                                        }
                                        Err(e) => {
                                            warn!(
                                                session = %tug_session_id,
                                                error = %e,
                                                "get_context_breakdown failed during bind-attach; falling through"
                                            );
                                        }
                                    }
                                }
                            }
                        }
                        // Set when a replay_complete frame is stamped with the
                        // engine count; consumed by the emit step below.
                        let mut replay_complete_emit: Option<Vec<u8>> = None;
                        if line.contains("\"type\":\"replay_complete\"") {
                            in_replay = false;
                            bracket_open.store(false, Ordering::Relaxed);
                            replay_telemetry = None;
                            if let Some(t0) = replay_forward_started.take() {
                                tracing::info!(
                                    target: "dev::session-lifecycle",
                                    event = "perf.replay_forward",
                                    tug_session_id = %tug_session_id,
                                    frames = replay_frames_forwarded,
                                    telemetry_injected = replay_telemetry_injected,
                                    ms = t0.elapsed().as_millis() as u64,
                                );
                            }
                            replay_telemetry_injected = 0;
                            // Reconcile + validate-and-stamp to the single count
                            // authority `engine(file)` ([P08], [Q01]). The ledger
                            // count is `engine(file)` — read it (the
                            // fingerprint-validated cached value, or the engine on
                            // the resolved path) and SET the row. Then compare
                            // tugcode's wire `totalTurns` to the engine: on a
                            // mismatch, log a contract breach and let the engine
                            // win; stamp the engine value onto the outgoing frame
                            // so the window indices can never silently diverge
                            // from the count. An error frame carries no
                            // `totalTurns`, so the stamp/compare is skipped and the
                            // engine lookup (file missing) returns `None` —
                            // nothing is zeroed.
                            let (claude_id, lineage) = {
                                let entry = ledger_entry.lock().await;
                                (
                                    entry.engine_session_id.clone(),
                                    entry.replayed_lineage.clone(),
                                )
                            };
                            if let Some(id) = claude_id {
                                // The tip's count and the lineage sum, read
                                // in one trip off the worker.
                                let counts = {
                                    let id = id.clone();
                                    let lineage = lineage.clone();
                                    let project_dir = project_dir.to_owned();
                                    offload_recorder(sessions_recorder, move |r| {
                                        let engine_total =
                                            r.engine_turn_count(&id, &project_dir)?;
                                    // The denominator counts the segments this
                                    // replay actually walked ([B01]). *X* is
                                    // every turn the transcript holds and a
                                    // lineage replay commits several segments'
                                    // worth, so a tip-only *Y* is a fraction
                                    // over two populations — the `18 of 4` the
                                    // brief is named for. An ancestor whose
                                    // JSONL is unreadable contributes a divider
                                    // and no turns to the deck, and `None` → 0
                                    // here, so the two degrade together. No
                                    // remembered lineage sums the tip alone.
                                    let stamped_total = match &lineage {
                                        Some(ids) => ids
                                            .iter()
                                            .map(|segment| {
                                                if segment == &id {
                                                    engine_total
                                                } else {
                                                    r.engine_turn_count(segment, &project_dir)
                                                        .unwrap_or(0)
                                                }
                                            })
                                            .sum(),
                                        None => engine_total,
                                    };
                                        Some((engine_total, stamped_total))
                                    })
                                    .await
                                };
                                if let Some((engine_total, stamped_total)) = counts {
                                    if let Some(wire_total) =
                                        parse_replay_complete_total_turns(&line)
                                    {
                                        // Tip against tip ([B05]). tugcode
                                        // windows and counts the tip's file, so
                                        // comparing its total against a lineage
                                        // sum would breach on every arc restore
                                        // and mean nothing.
                                        if wire_total != engine_total {
                                            warn!(
                                                target: "dev::turn-metric",
                                                event = "contract_breach.replay_total_turns",
                                                tug_session_id = %tug_session_id,
                                                session_id = id.as_str(),
                                                wire_total,
                                                engine_total,
                                                "tugcode replay totalTurns != engine(file); engine wins",
                                            );
                                        }
                                        replay_complete_emit = Some(
                                            stamp_replay_complete_total_turns(&line, stamped_total),
                                        );
                                    }
                                    // The tip's row keeps the tip's own count
                                    // ([B04]): `line_turn_count` sums these
                                    // rows, so writing the lineage sum here
                                    // would double-count the line and set the
                                    // masthead climbing on every restore.
                                    offload_recorder(sessions_recorder, move |r| {
                                        r.set_turn_count(&id, engine_total)
                                    })
                                    .await;
                                }
                            }
                        }

                        // `turn_complete` events mark the end of an
                        // assistant turn. Each LIVE one touches the ledger
                        // row's `last_used_at` only — the turn COUNT is
                        // `engine(file)` ([P08]), refreshed by the
                        // scan-on-`list_sessions` path, never incremented
                        // here. Tugcode emits this once per turn — substring
                        // match is sufficient given the surrounding
                        // stream-json shape; a more careful parser would be
                        // `serde_json::from_str` over the whole line, but
                        // that pays the deserialize cost on every output
                        // line for negligible benefit.
                        //
                        // Replay-bracketed `turn_complete` frames are
                        // skipped from the LIVE turn-count bump (they
                        // re-emit persisted history on every reconnect /
                        // restore, and counting them would inflate the
                        // picker subtitle by the full transcript length)
                        // BUT they are the surface where we INJECT the
                        // persisted per-turn telemetry — the client
                        // reducer's merge function adopts the inline
                        // payload on the replay path. See plan
                        // `#step-20-3-4`.
                        let line_to_emit: Vec<u8> = if let Some(stamped) = replay_complete_emit {
                            // The replay_complete frame, its `totalTurns`
                            // re-stamped from `engine(file)` (the authority).
                            stamped
                        } else if line.contains("\"type\":\"turn_complete\"") {
                            if in_replay {
                                // A live turn ending inside a replay bracket
                                // is the incident signature ([G8]): its turn
                                // bracket cannot close here, so its delta
                                // goes unattributed. Loud, never silent —
                                // the watchdog above bounds how long this
                                // state can persist.
                                if open_turn.is_some() {
                                    warn!(
                                        session = %tug_session_id,
                                        "turn_complete during replay with an open turn bracket; this turn's delta is not attributed"
                                    );
                                }
                                if let Some(ref map) = replay_telemetry {
                                    let (bytes, injected) =
                                        inject_replay_telemetry(line.as_bytes(), map);
                                    replay_telemetry_injected += injected as u64;
                                    bytes
                                } else {
                                    line.as_bytes().to_vec()
                                }
                            } else {
                                let claude_id = {
                                    let entry = ledger_entry.lock().await;
                                    // Only a plan's token is renewed by a
                                    // restart. A refused key would be handed
                                    // straight back, so its turn just ends.
                                    restart_after_forward = entry.openai_account
                                        == Some(tugopenai::Account::Plan)
                                        && spent_sign_in_failure(&line, entry.token_expired());
                                    entry.engine_session_id.clone()
                                };
                                if let Some(id) = claude_id {
                                    // Only a turn that ended with a result
                                    // raises the unread mark ([B03]); an
                                    // errored end keeps its own reading.
                                    let completed = turn_complete_succeeded(&line);
                                    offload_recorder(sessions_recorder, move |r| {
                                        r.record_turn(&id, completed)
                                    })
                                    .await;
                                }
                                // Close the turn-scoped fallback bracket ([P05]):
                                // attribute any working-tree delta this live turn
                                // that no exact/Bash row already covered, as
                                // `origin='turn'` rows. Best-effort — a snapshot
                                // or ledger error is logged, never gates the
                                // frame. The set is cleared for the next turn.
                                if let (Some(bracket), Some(ledger)) =
                                    (open_turn.take(), session_ledger)
                                {
                                    let post = snapshot_worktree(&bracket.repo_root).await;
                                    let at = crate::session_ledger::now_millis();
                                    let rows: Vec<_> = bracket.into_delta_rows(
                                        &post,
                                        &canonical_project_dir,
                                        "Turn",
                                        "turn",
                                        // A turn spans arbitrarily many commands;
                                        // no single command's operands can speak
                                        // for its delta.
                                        // A path a probe wrote and put back is
                                        // not this turn's work either. The
                                        // per-command suppression below cannot
                                        // reach here — the turn bracket closes
                                        // long after that tool_use — so the
                                        // restores accumulate across the turn.
                                        // A path genuinely edited elsewhere in
                                        // the same turn is unaffected: that
                                        // edit minted a row, which puts it in
                                        // `turn_recorded_paths` and skips it
                                        // one line below regardless.
                                        &CommandClaims::restoring(&turn_restored_paths),
                                        at,
                                    )
                                    .into_iter()
                                    .filter(|row| !turn_recorded_paths.contains(&row.file_path))
                                    .collect();
                                    let sid = tug_session_id.clone();
                                    let recorded = ledger
                                        .run(move |ledger| {
                                            let mut recorded = false;
                                            for row in rows {
                                                if let Err(err) = ledger.record_file_event(&row) {
                                                    crate::ledger_integrity::health::note_error(
                                                        "changes", &err,
                                                    );
                                                    warn!(
                                                        session = %sid,
                                                        error = %err,
                                                        "record_file_event (turn) failed; frame forwarded unchanged"
                                                    );
                                                } else {
                                                    recorded = true;
                                                }
                                            }
                                            recorded
                                        })
                                        .await;
                                    if recorded {
                                        changeset_bumper.bump(Path::new(project_dir));
                                    }
                                    turn_recorded_paths.clear();
                                    turn_restored_paths.clear();
                                }
                                line.as_bytes().to_vec()
                            }
                        } else if line.contains("\"type\":\"system_metadata\"") {
                            // Bridge intercept for LIVE-ONLY session
                            // metadata. The live path delivers a rich
                            // payload (model with `[1m]` suffix, cwd,
                            // permissionMode, tools, …); the replay
                            // path (`tugcode/src/replay.ts:984`)
                            // synthesizes a bare-model payload with
                            // every other field empty. Without this
                            // merge the replay would clobber the live
                            // values on every resume.
                            //
                            // Key the ledger by `engine_session_id`
                            // (captured by the session_init interceptor
                            // above), NOT by the line's own
                            // `session_id` field — the live path's
                            // payload can have an empty session_id
                            // when the SDK omits it. See plan
                            // `#step-20-3-6` "Intercept-key sourcing".
                            //
                            // If the merge cannot proceed (ledger
                            // absent, engine_session_id absent, parse
                            // error, ledger write error), the line
                            // passes through unchanged. The wire
                            // delivery must not depend on persistence
                            // success.
                            let claude_id = {
                                let entry = ledger_entry.lock().await;
                                entry.engine_session_id.clone()
                            };
                            match (session_ledger, claude_id) {
                                (Some(ledger), Some(id)) => {
                                    let bytes = line.as_bytes().to_vec();
                                    let sid = tug_session_id.clone();
                                    ledger
                                        .run(move |l| {
                                            merge_and_persist_system_metadata(&bytes, l, &id, &sid)
                                        })
                                        .await
                                }
                                _ => line.as_bytes().to_vec(),
                            }
                        } else {
                            line.as_bytes().to_vec()
                        };

                        // `directory_result` peek: a grant or removal tugcode
                        // confirmed moves the folders the session holds, on
                        // the entry (so a crash respawn carries them) and on
                        // the ledger row (so a resume across launches does).
                        // Keyed by claude's id, as the title below is.
                        // Best-effort, like the title: the frame forwards
                        // either way.
                        if line.contains("\"type\":\"directory_result\"") {
                            if let Some(dirs) = parse_granted_dirs(line.as_bytes()) {
                                let row_id = {
                                    let mut entry = ledger_entry.lock().await;
                                    entry.granted_dirs = Some(dirs.clone());
                                    entry.engine_session_id.clone()
                                }
                                .unwrap_or_else(|| tug_session_id.as_str().to_owned());
                                if let Some(ledger) = session_ledger {
                                    let row = row_id.clone();
                                    if let Err(err) =
                                        ledger.run(move |l| l.set_granted_dirs(&row, &dirs)).await
                                    {
                                        warn!(
                                            session = %tug_session_id,
                                            row = %row_id,
                                            error = %err,
                                            "set_granted_dirs failed; the grant or removal holds until the process ends"
                                        );
                                    }
                                }
                            }
                        }

                        // `session_title` peek: claude's auto-generated
                        // `ai-title`, forwarded live by tugcode instead of
                        // waiting for the next external scan to read it out
                        // of the JSONL. The write never clobbers a `/rename`
                        // (`record_auto_title` gates on `name_user_set`), and
                        // it is best-effort — a ledger error is logged and the
                        // frame still forwards.
                        //
                        // Keyed by claude's session id, NOT the tug session id
                        // — ledger rows are recorded under claude's own id
                        // (see the `record_id` choice at `session_init`), and
                        // the two diverge the moment claude rotates its id or
                        // a rewind fork respawns inside this same relay. Keyed
                        // by the tug id, a fork's title would land on the
                        // PARENT's row, whose `name_user_set` is typically 0
                        // and so would not refuse it. The tug id remains the
                        // fallback for the malformed-payload case that
                        // `record_id` also falls back on.
                        if line.contains("\"type\":\"session_title\"") {
                            if let (Some(ledger), Some(title)) =
                                (session_ledger, parse_session_title(line.as_bytes()))
                            {
                                let row_id = {
                                    let entry = ledger_entry.lock().await;
                                    entry.engine_session_id.clone()
                                }
                                .unwrap_or_else(|| tug_session_id.as_str().to_owned());
                                let title_row = row_id.clone();
                                match ledger
                                    .run(move |l| l.record_auto_title(&title_row, &title))
                                    .await
                                {
                                    Ok(true) => info!(
                                        session = %tug_session_id,
                                        row = %row_id,
                                        "recorded auto session title"
                                    ),
                                    Ok(false) => {}
                                    Err(err) => warn!(
                                        session = %tug_session_id,
                                        error = %err,
                                        "record_auto_title failed"
                                    ),
                                }
                            }
                        }

                        // `resume_failed` peek: tugcode emits this when
                        // a `--resume` attempt aborts before `session_init`.
                        // The stale id is no longer usable; the ledger row
                        // for it transitions to `failed` as a diagnostic
                        // crumb the picker can show. The frame still gets
                        // forwarded to the card so `lastError` surfaces a
                        // notice.
                        if line.contains("\"type\":\"resume_failed\"") {
                            let reason = parse_resume_failed_reason(line.as_bytes())
                                .unwrap_or_else(|| "resume failed".to_string());
                            if let Some(stale) = parse_resume_failed_id(line.as_bytes()) {
                                tracing::info!(
                                    target: "dev::session-lifecycle",
                                    event = "bridge.resume_failed_recv",
                                    tug_session_id = %tug_session_id,
                                    stale_session_id = stale.as_str(),
                                    reason = reason.as_str(),
                                );
                                {
                                    let stale = stale.clone();
                                    offload_recorder(sessions_recorder, move |r| {
                                        r.mark_failed(&stale)
                                    })
                                    .await;
                                }
                                resume_failed = Some((stale, reason));
                            }
                        }

                        // Attribution intercept ([P03]–[P06]). Exact file
                        // events for Write/Edit/MultiEdit/NotebookEdit are
                        // captured as a pure side effect: `tool_use`
                        // populates the pending map; a successful
                        // `tool_result` resolves it to a `file_events`
                        // upsert. Result-gated so denied/errored calls
                        // don't pollute the record; `origin='replay'` and
                        // the tool_use timestamp are used on the replay
                        // path so a resumed session backfills historical
                        // rows idempotently (the PK collapses re-streams).
                        // Every branch is best-effort — a parse or ledger
                        // error is logged and the frame still forwards
                        // unchanged; attribution must never gate wire
                        // delivery. (Bash bracketing is layered on in the
                        // next step.)
                        // A compaction boundary, on the same line-inspection
                        // fast path attribution uses. Inside a `replay_batch`
                        // it arrives as an inner frame, so both shapes are
                        // walked; the [P03] key is built from the frame's own
                        // timestamp, which is what makes a resume's re-stream
                        // land on the row it already wrote.
                        if let Some(ledger) = session_ledger
                            && line.contains("\"type\":\"compact_boundary\"")
                            && let Ok(value) =
                                serde_json::from_str::<serde_json::Value>(&line)
                        {
                            let frame_at = |frame: &serde_json::Value| {
                                frame
                                    .get("timestamp")
                                    .and_then(serde_json::Value::as_i64)
                                    .unwrap_or_else(crate::session_ledger::now_millis)
                            };
                            match value.get("frames").and_then(|f| f.as_array()) {
                                Some(frames) => {
                                    let boundaries: Vec<(serde_json::Value, i64)> = frames
                                        .iter()
                                        .filter(|frame| {
                                            frame.get("type").and_then(|t| t.as_str())
                                                == Some("compact_boundary")
                                        })
                                        .map(|frame| (frame.clone(), frame_at(frame)))
                                        .collect();
                                    let sid = tug_session_id.clone();
                                    ledger
                                        .run(move |l| {
                                            for (frame, at) in &boundaries {
                                                record_compact_fact(l, &sid, frame, *at);
                                            }
                                        })
                                        .await;
                                }
                                None => {
                                    if value.get("type").and_then(|t| t.as_str())
                                        == Some("compact_boundary")
                                    {
                                        let at = frame_at(&value);
                                        let sid = tug_session_id.clone();
                                        ledger
                                            .run(move |l| record_compact_fact(l, &sid, &value, at))
                                            .await;
                                    }
                                }
                            }
                        }
                        if let Some(ledger) = session_ledger {
                            if line.contains("\"type\":\"replay_batch\"") {
                                // Batched replay frames. tugcode's replay
                                // path flushes committed-turn content as one
                                // `replay_batch` line of up to 256 inner
                                // frames — including every historical
                                // `tool_use`/`tool_result` pair the replay
                                // backfill exists to re-record, and any live
                                // frames a mid-turn replay swallowed into
                                // its bracket. Unwrap and run the same
                                // exact-tool intercept per inner frame
                                // (origin='replay', historical `at`, PK
                                // collapses re-streams). Bash is never
                                // bracketed here: a batched frame is
                                // replayed history and the pre-command
                                // fingerprint is gone (G1).
                                match InspectedReplayBatch::from_slice(line.as_bytes()) {
                                    Some(batch) => {
                                        let mut recorded_any = false;
                                        for inner in &batch.frames {
                                            let bytes = inner.get().as_bytes();
                                            if let Some(tu) = InspectedToolUse::from_slice(bytes) {
                                                // Every Bash call, before any
                                                // attribution filter sees it
                                                // ([P06]). Replayed history
                                                // becomes facts too — that is
                                                // the desirable back-fill the
                                                // dedupe key makes safe.
                                                if let Some(command) =
                                                    bash_command_for_tool(&tu.tool_name, &tu.input)
                                                {
                                                    pending_shell_facts.insert(
                                                        tu.tool_use_id.clone(),
                                                        PendingShellFact {
                                                            command,
                                                            at_ms: tu.timestamp.unwrap_or_else(
                                                                crate::session_ledger::now_millis,
                                                            ),
                                                        },
                                                    );
                                                }
                                                if let (Some(op), Some(path)) = (
                                                    exact_op_for_tool(&tu.tool_name),
                                                    file_path_for_tool(&tu.tool_name, &tu.input),
                                                ) {
                                                    // The anchors come from the
                                                    // tool input, which replays
                                                    // — so a backfilled row
                                                    // carries the same evidence
                                                    // a live one does.
                                                    let spans = spans_for_tool_input(
                                                        &tu.tool_name,
                                                        &tu.input,
                                                    );
                                                    pending_calls.insert(
                                                        tu.tool_use_id.clone(),
                                                        crate::feeds::attribution::PendingCall {
                                                            tool_name: tu.tool_name,
                                                            file_path: path,
                                                            op,
                                                            parent_tool_use_id: tu.parent_tool_use_id,
                                                            timestamp: tu.timestamp,
                                                            spans,
                                                        },
                                                    );
                                                } else if let Some(command) =
                                                    bash_command_for_tool(&tu.tool_name, &tu.input)
                                                {
                                                    // No bracket replays (G1),
                                                    // but the command text does
                                                    // — and what it named is
                                                    // proof on its own.
                                                    if let Some(ops) = declared_ops_for_command(
                                                        &command,
                                                        Path::new(project_dir),
                                                    ) {
                                                        pending_cmds.insert(
                                                            tu.tool_use_id.clone(),
                                                            PendingCmd {
                                                                ops,
                                                                parent_tool_use_id: tu
                                                                    .parent_tool_use_id,
                                                                timestamp: tu.timestamp,
                                                            },
                                                        );
                                                    }
                                                }
                                            } else if let Some(tr) =
                                                InspectedToolResult::from_slice(bytes)
                                            {
                                                if let Some(pending) =
                                                    pending_shell_facts.take(&tr.tool_use_id)
                                                {
                                                    let (sid, tool_use_id, output, is_error) = (
                                                        tug_session_id.clone(),
                                                        tr.tool_use_id.to_string(),
                                                        tr.output.to_string(),
                                                        tr.is_error,
                                                    );
                                                    ledger
                                                        .run(move |l| {
                                                            record_shell_facts(
                                                                l,
                                                                &sid,
                                                                pending,
                                                                &tool_use_id,
                                                                &output,
                                                                is_error,
                                                            )
                                                        })
                                                        .await;
                                                }
                                                if let Some(cmd) =
                                                    pending_cmds.take(&tr.tool_use_id)
                                                {
                                                    if !tr.is_error
                                                        && mint_replayed_cmd_rows(
                                                            cmd,
                                                            &tr.tool_use_id,
                                                            tr.timestamp,
                                                            tug_session_id,
                                                            &canonical_project_dir,
                                                            &mut repo_root_cache,
                                                            project_dir,
                                                            ledger,
                                                        )
                                                        .await
                                                    {
                                                        recorded_any = true;
                                                    }
                                                }
                                                if !tr.is_error
                                                    && tr.output.contains(RECEIPT_MARKER)
                                                    && !mint_receipt_rows(
                                                        &tr.output,
                                                        &tr.tool_use_id,
                                                        tr.timestamp.unwrap_or_else(
                                                            crate::session_ledger::now_millis,
                                                        ),
                                                        tug_session_id,
                                                        &canonical_project_dir,
                                                        &mut repo_root_cache,
                                                        project_dir,
                                                        ledger,
                                                    )
                                                    .await
                                                    .is_empty()
                                                {
                                                    recorded_any = true;
                                                }
                                                if let Some(pending) =
                                                    pending_calls.take(&tr.tool_use_id)
                                                {
                                                    if !tr.is_error
                                                        && record_exact_pending(
                                                            pending,
                                                            &tr.tool_use_id,
                                                            tr.timestamp,
                                                            "replay",
                                                            true,
                                                            tug_session_id,
                                                            &canonical_project_dir,
                                                            &mut repo_root_cache,
                                                            project_dir,
                                                            ledger,
                                                        )
                                                        .await
                                                        .is_some()
                                                    {
                                                        recorded_any = true;
                                                    }
                                                }
                                            }
                                        }
                                        if recorded_any {
                                            changeset_bumper.bump(Path::new(project_dir));
                                        }
                                    }
                                    None => {
                                        warn!(
                                            session = %tug_session_id,
                                            "replay_batch line failed to parse; its frames are invisible to attribution"
                                        );
                                    }
                                }
                            } else if line.contains("\"type\":\"tool_use\"")
                                || line.contains("\"type\":\"tool_result\"")
                            {
                                // The parse decides, not the substring: a
                                // `tool_result` whose output embeds the
                                // `tool_use` literal (any edit to this very
                                // codebase does it) must still resolve as a
                                // result, and a frame that IS a tool frame
                                // but fails both parses is shape drift that
                                // must be loud, not silent.
                                if let Some(tu) = InspectedToolUse::from_slice(line.as_bytes()) {
                                    // Every Bash call, ahead of every filter
                                    // ([P06]) — the attribution maps below
                                    // admit only file-operation commands in a
                                    // live repo, which is precisely not what a
                                    // build or a test run looks like.
                                    if let Some(command) =
                                        bash_command_for_tool(&tu.tool_name, &tu.input)
                                    {
                                        pending_shell_facts.insert(
                                            tu.tool_use_id.clone(),
                                            PendingShellFact {
                                                command,
                                                at_ms: tu.timestamp.unwrap_or_else(
                                                    crate::session_ledger::now_millis,
                                                ),
                                            },
                                        );
                                    }
                                    if let (Some(op), Some(path)) = (
                                        exact_op_for_tool(&tu.tool_name),
                                        file_path_for_tool(&tu.tool_name, &tu.input),
                                    ) {
                                        let spans =
                                            spans_for_tool_input(&tu.tool_name, &tu.input);
                                        pending_calls.insert(
                                            tu.tool_use_id.clone(),
                                            crate::feeds::attribution::PendingCall {
                                                tool_name: tu.tool_name,
                                                file_path: path,
                                                op,
                                                parent_tool_use_id: tu.parent_tool_use_id,
                                                timestamp: tu.timestamp,
                                                spans,
                                            },
                                        );
                                    } else if tu.tool_name == "Bash" {
                                        // The command text is evidence in its
                                        // own right: the operands it literally
                                        // names are proof, the same way an
                                        // exact tool's `file_path` is. Read it
                                        // on every Bash call, replayed or live
                                        // — the live path intersects it with
                                        // the bracket delta, the replay path
                                        // (which has no fingerprint) mints from
                                        // it directly. Operands resolve against
                                        // the session's project dir: that is
                                        // the command's working directory.
                                        if let Some(command) =
                                            bash_command_for_tool(&tu.tool_name, &tu.input)
                                        {
                                            if let Some(ops) = declared_ops_for_command(
                                                &command,
                                                Path::new(project_dir),
                                            ) {
                                                pending_cmds.insert(
                                                    tu.tool_use_id.clone(),
                                                    PendingCmd {
                                                        ops,
                                                        parent_tool_use_id: tu
                                                            .parent_tool_use_id
                                                            .clone(),
                                                        timestamp: tu.timestamp,
                                                    },
                                                );
                                            }
                                        }
                                        // Open a working-tree bracket now
                                        // (before the command runs — the
                                        // tool_use frame precedes execution,
                                        // [R01]). Never in replay ([P06]: no
                                        // fingerprint is reconstructable after
                                        // the fact). Non-repo dirs open no
                                        // bracket.
                                        if let Some(repo_root) = if in_replay {
                                            None
                                        } else {
                                            ensure_repo_root(&mut repo_root_cache, project_dir).await
                                        } {
                                            let root = repo_root.as_path().to_path_buf();
                                            let pre = snapshot_worktree(&root).await;
                                            open_bash.insert(
                                                tu.tool_use_id.clone(),
                                                OpenBracket {
                                                    tug_session_id: tug_session_id
                                                        .as_str()
                                                        .to_owned(),
                                                    tool_use_id: tu.tool_use_id,
                                                    parent_tool_use_id: tu.parent_tool_use_id,
                                                    opened_at: crate::session_ledger::now_millis(),
                                                    repo_root: root,
                                                    pre,
                                                },
                                            );
                                        }
                                    }
                                } else if let Some(tr) =
                                    InspectedToolResult::from_slice(line.as_bytes())
                                {
                                    if let Some(pending) =
                                        pending_shell_facts.take(&tr.tool_use_id)
                                    {
                                        let (sid, tool_use_id, output, is_error) = (
                                            tug_session_id.clone(),
                                            tr.tool_use_id.to_string(),
                                            tr.output.to_string(),
                                            tr.is_error,
                                        );
                                        ledger
                                            .run(move |l| {
                                                record_shell_facts(
                                                    l,
                                                    &sid,
                                                    pending,
                                                    &tool_use_id,
                                                    &output,
                                                    is_error,
                                                )
                                            })
                                            .await;
                                    }
                                    if let Some(pending) = pending_calls.take(&tr.tool_use_id) {
                                        // Exact call. is_error → dropped
                                        // (already taken from the map): a
                                        // refused or failed exact call records
                                        // nothing.
                                        if !tr.is_error {
                                            let origin = if in_replay { "replay" } else { "exact" };
                                            if let Some(recorded_path) = record_exact_pending(
                                                pending,
                                                &tr.tool_use_id,
                                                tr.timestamp,
                                                origin,
                                                in_replay,
                                                tug_session_id,
                                                &canonical_project_dir,
                                                &mut repo_root_cache,
                                                project_dir,
                                                ledger,
                                            )
                                            .await
                                            {
                                                if open_turn.is_some() {
                                                    turn_recorded_paths.insert(recorded_path);
                                                }
                                                changeset_bumper.bump(Path::new(project_dir));
                                            }
                                        }
                                    } else {
                                        // A Bash result. Three things can
                                        // attribute here: the bracket delta
                                        // (live), the declared operations
                                        // (replay, where no fingerprint
                                        // exists), and any `tugtool file`
                                        // receipt the output carries.
                                        let mut recorded = false;
                                        // The restore declaration, read before
                                        // anything attributes and read
                                        // WITHOUT the `is_error` gate below.
                                        // A probe's exit status is the probed
                                        // command's, so probing a failing test
                                        // — the ordinary case — arrives as an
                                        // error result, and its restore is no
                                        // less real for that: the verb puts
                                        // the tree back on every exit path,
                                        // including a panic. Safe to honour
                                        // unconditionally because it can only
                                        // ever DROP a weak `bash` hint, never
                                        // mint a row.
                                        let restored_here: std::collections::HashSet<
                                            CanonicalPath,
                                        > = if tr.output.contains(RECEIPT_MARKER) {
                                            parse_receipt_line(&tr.output)
                                                .restored
                                                .iter()
                                                .map(|p| {
                                                    CanonicalPath::from_raw(Path::new(p))
                                                })
                                                .collect()
                                        } else {
                                            std::collections::HashSet::new()
                                        };
                                        turn_restored_paths
                                            .extend(restored_here.iter().cloned());
                                        // A verb receipt is proof (`cmd`), and
                                        // it is read FIRST — before the bracket
                                        // delta below writes its weak `bash`
                                        // hint for the same file. The insert is
                                        // ON CONFLICT (session, tool_use_id,
                                        // file_path) DO NOTHING, so whichever
                                        // origin lands first wins the row; proof
                                        // must, or a `tugtool file`/`tugedit`
                                        // edit to an in-tree file loses its
                                        // receipt to the hint and reads as
                                        // UNATTRIBUTED. Read from any successful
                                        // Bash result, whatever ran it — the
                                        // verb says exactly which files it
                                        // touched.
                                        if !tr.is_error && tr.output.contains(RECEIPT_MARKER) {
                                            let at = if in_replay {
                                                tr.timestamp.unwrap_or_else(
                                                    crate::session_ledger::now_millis,
                                                )
                                            } else {
                                                crate::session_ledger::now_millis()
                                            };
                                            for path in mint_receipt_rows(
                                                &tr.output,
                                                &tr.tool_use_id,
                                                at,
                                                tug_session_id,
                                                &canonical_project_dir,
                                                &mut repo_root_cache,
                                                project_dir,
                                                ledger,
                                            )
                                            .await
                                            {
                                                if open_turn.is_some() {
                                                    turn_recorded_paths.insert(path);
                                                }
                                                recorded = true;
                                            }
                                        }
                                        if let Some(bracket) = open_bash.remove(&tr.tool_use_id) {
                                        // Bash call: close the bracket and
                                        // attribute the delta — regardless of
                                        // is_error, since a failing command
                                        // can have mutated files before it
                                        // failed. The session's own
                                        // project_dir owns the rows (so Bash
                                        // and exact events share a bucket).
                                        let post = snapshot_worktree(&bracket.repo_root).await;
                                        let at = crate::session_ledger::now_millis();
                                        // parse ∩ delta: a path the command
                                        // named AND the tree observed change is
                                        // proof, and its row is minted `cmd`
                                        // instead of `bash`. How far the naming
                                        // reaches depends on the verb, so the
                                        // ops are partitioned into exact and
                                        // subtree promotions ([P02]).
                                        let declared_cmd = pending_cmds.take(&tr.tool_use_id);
                                        let declared = declared_cmd
                                            .as_ref()
                                            .map(|cmd| DeclaredPromotions::from_ops(cmd.ops.iter()))
                                            .unwrap_or_default();
                                        let bracket_root = bracket.repo_root.clone();
                                        for row in bracket.into_delta_rows(
                                            &post,
                                            &canonical_project_dir,
                                            "Bash",
                                            "bash",
                                            &CommandClaims {
                                                declared: &declared,
                                                restored: &restored_here,
                                            },
                                            at,
                                        ) {
                                            // A promotion asserts authorship;
                                            // it records what it is asserting
                                            // over so the diff can later
                                            // contradict it ([P05]). A hint
                                            // asserts nothing and carries no
                                            // spans.
                                            let spans = if row.origin == CMD_ORIGIN {
                                                promoted_row_spans(&bracket_root, &row.file_path)
                                                    .await
                                            } else {
                                                Vec::new()
                                            };
                                            let file_path = row.file_path.clone();
                                            let recording = ledger
                                                .run(move |l| {
                                                    if spans.is_empty() {
                                                        l.record_file_event(&row)
                                                    } else {
                                                        l.record_file_event_with_spans(&row, &spans)
                                                    }
                                                })
                                                .await;
                                            if let Err(err) = recording {
                                                crate::ledger_integrity::health::note_error(
                                                    "changes", &err,
                                                );
                                                warn!(
                                                    session = %tug_session_id,
                                                    error = %err,
                                                    "record_file_event (bash) failed; frame forwarded unchanged"
                                                );
                                            } else {
                                                if open_turn.is_some() {
                                                    turn_recorded_paths.insert(file_path);
                                                }
                                                recorded = true;
                                            }
                                        }
                                        // A rename's old name never shows in the
                                        // post-delta — the file left the dirty
                                        // set under it — so the takeoff row is
                                        // synthesized from the parse, paired
                                        // with the new-path row under one
                                        // tool_use_id.
                                        if let Some(cmd) = declared_cmd.as_ref() {
                                            for op in &cmd.ops {
                                                let DeclaredKind::Move { orig } = &op.kind else {
                                                    continue;
                                                };
                                                let landed = CanonicalPath::from_raw(&op.path);
                                                if !post.contains_key(landed.as_path()) {
                                                    continue;
                                                }
                                                if let Some(path) = record_cmd_event(
                                                    orig,
                                                    "renamed",
                                                    &tr.tool_use_id,
                                                    cmd.parent_tool_use_id.clone(),
                                                    &[],
                                                    at,
                                                    tug_session_id,
                                                    &canonical_project_dir,
                                                    &mut repo_root_cache,
                                                    project_dir,
                                                    ledger,
                                                )
                                                .await
                                                {
                                                    if open_turn.is_some() {
                                                        turn_recorded_paths.insert(path);
                                                    }
                                                    recorded = true;
                                                }
                                            }
                                        }
                                        } else if let Some(cmd) =
                                            pending_cmds.take(&tr.tool_use_id)
                                        {
                                            // A parsed Bash call that closed no
                                            // bracket: replayed history (no
                                            // fingerprint exists to intersect
                                            // with), where the declared
                                            // operations mint directly. Outside
                                            // replay this means the project dir
                                            // is in no repo, and the take is
                                            // only cleanup.
                                            if in_replay
                                                && !tr.is_error
                                                && mint_replayed_cmd_rows(
                                                    cmd,
                                                    &tr.tool_use_id,
                                                    tr.timestamp,
                                                    tug_session_id,
                                                    &canonical_project_dir,
                                                    &mut repo_root_cache,
                                                    project_dir,
                                                    ledger,
                                                )
                                                .await
                                            {
                                                recorded = true;
                                            }
                                        }

                                        if recorded {
                                            changeset_bumper.bump(Path::new(project_dir));
                                        }
                                    }
                                } else if matches!(
                                    top_level_type(line.as_bytes()).as_deref(),
                                    Some("tool_use" | "tool_result")
                                ) {
                                    // A genuine tool frame that neither
                                    // inspected parse accepts is wire-shape
                                    // drift — the exact silent-miss class the
                                    // 2026-07-25 capture blackout hid. Lines
                                    // of another type that merely embed the
                                    // substring (streamed text quoting this
                                    // codebase) stay silent by design.
                                    warn!(
                                        session = %tug_session_id,
                                        preview = %line.chars().take(200).collect::<String>(),
                                        "tool frame failed the attribution parse; exact capture missed this call (shape drift?)"
                                    );
                                }
                            }
                        }

                        // A replayed prompt goes out with when the user
                        // pressed send, which claude's JSONL does not know.
                        let line_to_emit = match session_ledger {
                            Some(ledger)
                                if in_replay
                                    && line_to_emit
                                        .windows(ADD_USER_MESSAGE_MARK.len())
                                        .any(|w| w == ADD_USER_MESSAGE_MARK) =>
                            {
                                stamp_prompt_presses(line_to_emit, ledger, tug_session_id).await
                            }
                            _ => line_to_emit,
                        };

                        let spliced = splice_tug_session_id(&line_to_emit, tug_session_id.as_str());
                        let frame = Frame::new(FeedId::CODE_OUTPUT, spliced);
                        if in_replay {
                            replay_frames_forwarded += 1;
                        }
                        if merger_tx.send(frame).await.is_err() {
                            warn!(session = %tug_session_id, "merger receiver closed; ending relay");
                            return RelayOutcome::Cancelled;
                        }
                        // The turn failed on a spent sign-in. The card has
                        // the failure; the child is replaced on a fresh
                        // token and the card may offer the turn again. It is
                        // offered, never resent: a command may have run
                        // before the token gave out.
                        if restart_after_forward {
                            ledger_entry.lock().await.planned_restart = true;
                            info!(session = %tug_session_id, "turn failed on a spent sign-in; restarting the child");
                            if let Some(tx) = control_tx {
                                let _ = tx.send(
                                    crate::feeds::agent_supervisor::build_engine_turn_retry_offer_frame(
                                        tug_session_id.as_str(),
                                    ),
                                );
                            }
                            return RelayOutcome::PlannedRestart { held: None };
                        }
                        // A replayed `tool_result` closes its call in the
                        // deck; the runs recorded when the call ended follow
                        // the line, so the block draws the finished panel it
                        // drew live. One read for the ids this line carries,
                        // never a whole session's runs per replay window.
                        if in_replay
                            && line_to_emit.windows(TOOL_RESULT_MARK.len()).any(|w| w == TOOL_RESULT_MARK)
                            && let Some(ledger) = session_ledger
                        {
                            let ids = tool_result_ids(&line_to_emit);
                            if !ids.is_empty() {
                                match ledger.run(move |l| l.settled_runs_for(&ids)).await {
                                    Ok(calls) if !calls.is_empty() => {
                                        let restore = Frame::new(
                                            FeedId::CODE_OUTPUT,
                                            splice_tug_session_id(
                                                &settled_runs_frame(&calls),
                                                tug_session_id.as_str(),
                                            ),
                                        );
                                        if merger_tx.send(restore).await.is_err() {
                                            warn!(session = %tug_session_id, "merger receiver closed; ending relay");
                                            return RelayOutcome::Cancelled;
                                        }
                                    }
                                    Ok(_) => {}
                                    Err(e) => {
                                        warn!(
                                            session = %tug_session_id,
                                            error = %e,
                                            "settled_runs_for failed; replayed calls draw no recorded panel"
                                        );
                                    }
                                }
                            }
                        }
                        // The line written for a call that had no description
                        // follows the replayed `tool_use`, not its result: a
                        // card that reloads or wakes while the command still
                        // runs replays the call with no result to follow.
                        if in_replay
                            && line_to_emit.windows(TOOL_USE_MARK.len()).any(|w| w == TOOL_USE_MARK)
                            && let Some(ledger) = session_ledger
                        {
                            let ids = bash_call_ids(&line_to_emit);
                            if !ids.is_empty() {
                                match ledger.run(move |l| l.command_descriptions_for(&ids)).await {
                                    Ok(calls) if !calls.is_empty() => {
                                        let restore = Frame::new(
                                            FeedId::CODE_OUTPUT,
                                            splice_tug_session_id(
                                                &crate::describe_commands::command_descriptions_frame(&calls),
                                                tug_session_id.as_str(),
                                            ),
                                        );
                                        if merger_tx.send(restore).await.is_err() {
                                            warn!(session = %tug_session_id, "merger receiver closed; ending relay");
                                            return RelayOutcome::Cancelled;
                                        }
                                    }
                                    Ok(_) => {}
                                    Err(e) => {
                                        warn!(
                                            session = %tug_session_id,
                                            error = %e,
                                            "command_descriptions_for failed; replayed calls show their commands"
                                        );
                                    }
                                }
                            }
                            // A stretch of work ends at a call of any tool,
                            // so its line follows whichever call that was.
                            let ids = tool_use_ids(&line_to_emit);
                            match ledger.run(move |l| l.work_summaries_ending_at(&ids)).await {
                                Ok(summaries) if !summaries.is_empty() => {
                                    let restore = Frame::new(
                                        FeedId::CODE_OUTPUT,
                                        splice_tug_session_id(
                                            &crate::work_summaries::work_summaries_frame(&summaries),
                                            tug_session_id.as_str(),
                                        ),
                                    );
                                    if merger_tx.send(restore).await.is_err() {
                                        warn!(session = %tug_session_id, "merger receiver closed; ending relay");
                                        return RelayOutcome::Cancelled;
                                    }
                                }
                                Ok(_) => {}
                                Err(e) => {
                                    warn!(
                                        session = %tug_session_id,
                                        error = %e,
                                        "work_summaries_ending_at failed; replayed rows show their counted titles"
                                    );
                                }
                            }
                        }
                    }
                    Ok(None) => {
                        if let Some((stale, reason)) = resume_failed.take() {
                            info!(
                                session = %tug_session_id,
                                stale_session_id = stale,
                                "tugcode exited after resume_failed; not retrying"
                            );
                            return RelayOutcome::ResumeFailed {
                                stale_session_id: stale,
                                reason,
                            };
                        }
                        warn!(session = %tug_session_id, "tugcode stdout closed");
                        return RelayOutcome::Crashed;
                    }
                    Err(e) => {
                        if let Some((stale, reason)) = resume_failed.take() {
                            info!(
                                session = %tug_session_id,
                                stale_session_id = stale,
                                error = %e,
                                "tugcode stdout error after resume_failed; not retrying"
                            );
                            return RelayOutcome::ResumeFailed {
                                stale_session_id: stale,
                                reason,
                            };
                        }
                        error!(session = %tug_session_id, error = %e, "stdout read error");
                        return RelayOutcome::Crashed;
                    }
                }
            }
            maybe_frame = async {
                match backlog.pop_front() {
                    Some(frame) => Some(frame),
                    None => input_rx.recv().await,
                }
            }, if !awaiting_init => {
                let Some(frame) = maybe_frame else {
                    // Dispatcher sender dropped — we're being torn down.
                    return RelayOutcome::Cancelled;
                };
                if let Some(json) = parse_code_input(&frame) {
                    // Capture the most-recent user-message text before
                    // forwarding it to claude. Claude does not echo user
                    // inputs back through stream-json (the assistant turn
                    // arrives alone), so this branch is the only place
                    // the picker's prompt snippet can be recorded. The
                    // ledger's `record_user_prompt` overwrites on every
                    // call — the picker shows the latest prompt so the
                    // user recognizes the most-recent thread.
                    let is_user_message = parse_user_message_text(json.as_bytes());
                    // A token inside its renewal margin will not last the
                    // turn, and a running child's token cannot be replaced.
                    // Between turns is the one moment a restart loses
                    // nothing, so the message is held for the next child.
                    //
                    // The dispatcher opens the turn before it forwards the
                    // message, so an open turn is not by itself a running
                    // one: a turn this message opened has not started yet.
                    // One it joined has another message's id.
                    if is_user_message.is_some() {
                        let submission = submission_id_of(json.as_bytes()).map(|(id, _)| id);
                        let mut entry = ledger_entry.lock().await;
                        let opened_by_this =
                            submission.is_some() && entry.turn_id() == submission.as_deref();
                        if engine_needs_token(entry.engine)
                            && (!entry.turn_active() || opened_by_this)
                            && (entry.token_needs_renewal()
                                || (account.left && announced && entry.queued_commands.is_empty()))
                        {
                            entry.planned_restart = true;
                            drop(entry);
                            info!(session = %tug_session_id, "sign-in near expiry or account changed; restarting the child before the turn");
                            return RelayOutcome::PlannedRestart { held: Some(frame) };
                        }
                        // The old child's end closed the turn the held
                        // message had opened. It starts here, so it is open
                        // again under the same id. So is the turn of a
                        // message that was dispatched as the old child ended
                        // and had not reached it.
                        let reopen = (held_next || (replaces_a_child && opened_by_this))
                            && !entry.turn_active();
                        held_next = false;
                        drop(entry);
                        if reopen {
                            write_turn_latch(sessions_recorder, ledger_entry, |entry| {
                                entry.open_turn(submission);
                                entry.turn_opener = Some(TurnOpener::Prompt);
                                entry.touch_turn();
                            })
                            .await;
                        }
                    }
                    if let Some(text) = &is_user_message {
                        let claude_id = {
                            let entry = ledger_entry.lock().await;
                            entry.engine_session_id.clone()
                        };
                        if let Some(id) = claude_id {
                            let truncated = crate::session_ledger::truncate_user_prompt(text);
                            let truncated = truncated.to_owned();
                            offload_recorder(sessions_recorder, move |r| {
                                r.record_user_prompt(&id, &truncated)
                            })
                            .await;
                        }
                        // The same prompt, kept whole and kept forever. The
                        // snippet above is one overwritten 256-char field the
                        // picker reads; this is what the Operator answers
                        // "what did I ask earlier" from. Keyed by the tug
                        // session id, which is the id every other fact and
                        // every verb uses.
                        if let Some(ledger) = session_ledger
                            && !crate::feeds::facts_library::is_local_command_bookkeeping(text)
                        {
                            let (sid, text) = (tug_session_id.clone(), text.to_string());
                            ledger
                                .run(move |l| {
                                    record_fact_best_effort(
                                        l,
                                        &sid,
                                        &crate::feeds::facts_library::prompt_fact(
                                            crate::session_ledger::now_millis(),
                                            sid.as_str(),
                                            &text,
                                        ),
                                    )
                                })
                                .await;
                        }
                    }

                    let mut line = json;
                    line.push('\n');
                    if let Err(e) = stdin.write_all(line.as_bytes()).await {
                        error!(session = %tug_session_id, error = %e, "stdin write error");
                        return RelayOutcome::Crashed;
                    }

                    // Open the turn-scoped fallback bracket ([P05]) on the first
                    // user_message of a turn, right after the stdin forward: the
                    // pre-snapshot happens seconds before the model can emit a
                    // command, so a fast Bash whose per-call bracket loses the
                    // race (G2) or is dropped by a mid-Bash crash (G3) is still
                    // caught by this turn-wide window. A second queued
                    // user_message before turn_complete does not reopen — the
                    // wider window already brackets everything. Best-effort:
                    // never gates the forward; skipped in a non-repo dir or
                    // without a ledger to record into.
                    if is_user_message.is_some()
                        && open_turn.is_none()
                        && session_ledger.is_some()
                    {
                        if let Some(repo_root) =
                            ensure_repo_root(&mut repo_root_cache, project_dir).await
                        {
                            let root = repo_root.as_path().to_path_buf();
                            let pre = snapshot_worktree(&root).await;
                            let opened_at = crate::session_ledger::now_millis();
                            open_turn = Some(OpenBracket {
                                tug_session_id: tug_session_id.as_str().to_owned(),
                                tool_use_id: format!("turn:{opened_at}"),
                                parent_tool_use_id: None,
                                opened_at,
                                repo_root: root,
                                pre,
                            });
                        }
                    }
                }
            }
        }
    }
}

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

/// Extract Claude Code's internal `session_id` field from a `session_init`
/// stream-json line. Used to populate `LedgerEntry::engine_session_id`.
fn parse_engine_session_id(line: &[u8]) -> Option<String> {
    let value: serde_json::Value = serde_json::from_slice(line).ok()?;
    value
        .get("session_id")
        .and_then(|v| v.as_str())
        .map(|s| s.to_string())
}

/// Read tugcode's wire `totalTurns` off a `replay_complete` line — for the
/// **validate-and-stamp** comparison only ([Q01]), NOT as a count source.
/// The count authority is `engine(file)` ([P08]); this value is compared to
/// it (a mismatch is a logged contract breach, engine wins). Returns `Some`
/// for a SUCCESS frame carrying window metadata, `None` for an error/legacy
/// frame with no `totalTurns`. Reads `totalTurns`, never the sibling `count`
/// (the windowed `turnsCommitted`, which undercounts a windowed restore).
fn parse_replay_complete_total_turns(line: &str) -> Option<i64> {
    serde_json::from_str::<serde_json::Value>(line.trim())
        .ok()
        .as_ref()
        .and_then(|v| v.get("totalTurns"))
        .and_then(|t| t.as_i64())
}

/// Re-stamp a `replay_complete` line's `totalTurns` with the engine count
/// (the single authority, [P08]/[Q01]). Parses the frame, overwrites the
/// `totalTurns` field, and re-serializes. In the healthy case the wire value
/// already equals the engine, so this is a faithful round-trip; on a
/// mismatch (a logged contract breach) it makes the engine value win on the
/// wire so the window indices stay coherent with the count. Falls back to the
/// original bytes if the line does not parse as a JSON object.
fn stamp_replay_complete_total_turns(line: &str, engine_total: i64) -> Vec<u8> {
    let Ok(mut value) = serde_json::from_str::<serde_json::Value>(line.trim()) else {
        return line.as_bytes().to_vec();
    };
    let Some(obj) = value.as_object_mut() else {
        return line.as_bytes().to_vec();
    };
    obj.insert(
        "totalTurns".to_string(),
        serde_json::Value::from(engine_total),
    );
    match serde_json::to_vec(&value) {
        Ok(bytes) => bytes,
        Err(_) => line.as_bytes().to_vec(),
    }
}

/// Extract the `stale_session_id` field from a `resume_failed` IPC line.
/// Used by the bridge to remove the stale sessions record after a
/// failed `--resume` attempt.
fn parse_resume_failed_id(line: &[u8]) -> Option<String> {
    let value: serde_json::Value = serde_json::from_slice(line).ok()?;
    value
        .get("stale_session_id")
        .and_then(|v| v.as_str())
        .map(|s| s.to_string())
}

/// Extract the `reason` field from a `resume_failed` IPC line.
/// Used by the bridge to thread the human-readable reason into the
/// `SESSION_STATE = errored { detail }` frame so the card surfaces it.
fn parse_resume_failed_reason(line: &[u8]) -> Option<String> {
    let value: serde_json::Value = serde_json::from_slice(line).ok()?;
    value
        .get("reason")
        .and_then(|v| v.as_str())
        .map(|s| s.to_string())
}

/// A parsed `session_segment` IPC line — tugcode's announcement that the live
/// claude session id has changed, and how ([P05]).
///
/// One shape for every kind, because the fact is one fact. What varies is
/// which optional fields ride along: a `rewind` carries its branch point, a
/// `rotation` carries the divider's facts, and the rest carry neither.
struct SessionSegmentAnnouncement {
    parent_session_id: String,
    new_session_id: String,
    /// `rotation` | `rewind` | `fork` | `continue` | `respawn` | `new`.
    kind: String,
    /// The rewound-to prompt uuid. Present on a `rewind` and on nothing else:
    /// a rotation copies no history, so it has no branch point, and inventing
    /// one would make it look like a rewind to every reader of the provenance
    /// columns.
    fork_point: Option<String>,
    /// What a rotation seated the segment as. Present on a `rotation`.
    stage: Option<String>,
    /// The arc this rotation is keyed by. Present on every rotation the runner
    /// originates; absent on a rotation no arc is driving.
    arc: Option<String>,
    /// The model the stage was rotated with, or `None` for the account
    /// default — which the log spells `-`.
    model: Option<String>,
}

/// Parse a `session_segment` IPC line. Parent, id, and kind are required: an
/// announcement missing any of the three says nothing a segment can be
/// attached by, and is better ignored than guessed at.
fn parse_session_segment(line: &[u8]) -> Option<SessionSegmentAnnouncement> {
    let value: serde_json::Value = serde_json::from_slice(line).ok()?;
    let field = |key: &str| -> Option<String> {
        let s = value.get(key)?.as_str()?.trim();
        (!s.is_empty()).then(|| s.to_owned())
    };
    Some(SessionSegmentAnnouncement {
        parent_session_id: field("parentSessionId")?,
        new_session_id: field("newSessionId")?,
        kind: field("kind")?,
        fork_point: field("forkPoint"),
        stage: field("stage"),
        arc: field("arc"),
        model: field("model"),
    })
}

/// The session's whole granted list from a done `directory_result` IPC
/// line, a grant or a removal alike, or `None` for a refusal or a line that
/// does not parse — a refusal leaves the list where it was, so there is
/// nothing to record.
///
/// The list is persisted on the session's row, so every folder passes the
/// [L29] gateway here, whatever spelling tugcode reported; two spellings of
/// one folder become one entry.
fn parse_granted_dirs(line: &[u8]) -> Option<Vec<String>> {
    let value: serde_json::Value = serde_json::from_slice(line).ok()?;
    if !value.get("ok")?.as_bool()? {
        return None;
    }
    let reported: Vec<String> = value
        .get("additional_directories")?
        .as_array()?
        .iter()
        .map(|dir| dir.as_str().map(str::to_owned))
        .collect::<Option<_>>()?;
    let mut dirs: Vec<String> = Vec::with_capacity(reported.len());
    for dir in reported {
        let canonical = crate::path_resolver::resolve_to_claude_form(Path::new(&dir))
            .to_string_lossy()
            .into_owned();
        if !dirs.contains(&canonical) {
            dirs.push(canonical);
        }
    }
    Some(dirs)
}

/// Extract the `title` field from a `session_title` IPC line — claude's
/// auto-generated `ai-title`, forwarded live by tugcode. Blank titles are
/// treated as absent; there is nothing to record.
fn parse_session_title(line: &[u8]) -> Option<String> {
    let value: serde_json::Value = serde_json::from_slice(line).ok()?;
    let title = value.get("title")?.as_str()?.trim();
    (!title.is_empty()).then(|| title.to_owned())
}

/// Inline the per-turn telemetry payload onto a replayed
/// `turn_complete` stream-json line. Looks up the frame's `msg_id`
/// against the per-replay-window `HashMap<msg_id, TurnTelemetryRow>`
/// built at `replay_started`; on hit, **overlays only the multi-clock
/// timing fields** from the row onto the frame's existing `telemetry`
/// object, re-serializes. On miss (no persisted row for this turn —
/// pre-persistence-feature historical turns, see plan `#step-20-3-4`
/// "no retroactive backfill" caveat) or on a parse error, returns the
/// line bytes unchanged. The second return value is how many turns
/// were overlaid, which the relay sums per replay window into the
/// `perf.replay_forward` trace.
///
/// Handles BOTH wire shapes a replayed `turn_complete` arrives in: a
/// raw one-frame line, and a `replay_batch` envelope of up to 256
/// inner frames — the shape cold replay actually emits for all but the
/// smallest transcripts. A batch line matches the relay's
/// `"type":"turn_complete"` substring gate (the string is right there
/// in a nested frame) but carries no top-level `msg_id`, so treating
/// it as a single frame silently overlays nothing: every batched turn
/// reaches the client with the zero-timing block and its TIME reads
/// `—`. Same `replay_batch` opacity the attribution intercept unwraps.
///
/// **The JSONL is authoritative for cost and model.** tugcode's replay
/// translator reconstructs each turn's `cost` (and `sessionInitTokens`)
/// from the file's own `message.usage` and attaches it to the
/// `turn_complete.telemetry` before this point. The `turn_telemetry`
/// side-table is the authoritative source only for the timing the JSONL
/// cannot carry (wall/active/ttft). So this overlay writes **only** the
/// timing keys (`wallClockMs … maxStreamGapMs`, and `endedAt`, when the card
/// saw the turn end) and never touches `cost`
/// or `sessionInitTokens` — the JSONL cost survives even when a (possibly
/// stale) side-table row exists. See plan `[P03]` / Risk R02.
///
/// If the line carries no `telemetry` object yet (a legacy turn_complete
/// from a tugcode that predates the cost-on-replay emit), a fresh
/// timing-only object is attached — no cost is invented.
///
/// Field names are camelCase to mirror tugdeck's `TurnTelemetry` (what
/// the reducer's merge reads); the schema rows are snake_case and the
/// conversion happens here at the wire boundary.
fn inject_replay_telemetry(
    line: &[u8],
    telemetry_by_msg_id: &std::collections::HashMap<
        String,
        crate::session_ledger::TurnTelemetryRow,
    >,
) -> (Vec<u8>, usize) {
    let Ok(mut value) = serde_json::from_slice::<serde_json::Value>(line) else {
        return (line.to_vec(), 0);
    };
    let is_batch = value.get("type").and_then(|v| v.as_str()) == Some("replay_batch");
    let injected = if is_batch {
        match value.get_mut("frames") {
            Some(serde_json::Value::Array(frames)) => frames
                .iter_mut()
                .map(|frame| usize::from(inject_turn_timing(frame, telemetry_by_msg_id)))
                .sum(),
            _ => 0,
        }
    } else {
        usize::from(inject_turn_timing(&mut value, telemetry_by_msg_id))
    };
    if injected == 0 {
        return (line.to_vec(), 0);
    }
    (
        serde_json::to_vec(&value).unwrap_or_else(|_| line.to_vec()),
        injected,
    )
}

/// The bytes every line carrying a `tool_result` holds, tested before a
/// replayed line is parsed for its ids.
const TOOL_RESULT_MARK: &[u8] = b"\"type\":\"tool_result\"";

/// The bytes every line carrying a `tool_use` holds, tested the same way.
const TOOL_USE_MARK: &[u8] = b"\"type\":\"tool_use\"";

/// The bytes every line carrying an `add_user_message` holds, tested the same
/// way.
const ADD_USER_MESSAGE_MARK: &[u8] = b"\"type\":\"add_user_message\"";

/// `line` with `submittedAt` on every `add_user_message` whose press the
/// ledger holds, a raw frame and a `replay_batch` alike. A line with none of
/// them, or one that does not parse, is returned as it came.
async fn stamp_prompt_presses(
    line: Vec<u8>,
    ledger: &crate::ledger_handle::LedgerHandle,
    session: &TugSessionId,
) -> Vec<u8> {
    let Ok(mut value) = serde_json::from_slice::<serde_json::Value>(&line) else {
        return line;
    };
    let frames = if value["type"] == "replay_batch" {
        value["frames"].as_array_mut().map(Vec::as_mut_slice)
    } else {
        Some(std::slice::from_mut(&mut value))
    };
    let mut prompts: Vec<(String, &mut serde_json::Value)> = frames
        .unwrap_or_default()
        .iter_mut()
        .filter(|frame| frame["type"] == "add_user_message")
        .filter_map(|frame| Some((frame.get("submissionId")?.as_str()?.to_owned(), frame)))
        .collect();
    let ids: Vec<String> = prompts.iter().map(|(id, _)| id.clone()).collect();
    let presses = match ledger.run(move |l| l.prompt_presses_for(&ids)).await {
        Ok(presses) => presses,
        Err(e) => {
            warn!(
                session = %session,
                error = %e,
                "prompt_presses_for failed; replayed prompts carry the time claude took them in"
            );
            return line;
        }
    };
    let mut stamped = false;
    for (id, frame) in &mut prompts {
        if let Some(at) = presses.get(id) {
            frame["submittedAt"] = serde_json::Value::from(*at);
            stamped = true;
        }
    }
    if !stamped {
        return line;
    }
    serde_json::to_vec(&value).unwrap_or(line)
}

/// The `tool_use_id` of every `tool_result` a line carries.
fn tool_result_ids(line: &[u8]) -> Vec<String> {
    tool_frame_ids(line, |frame| frame["type"] == "tool_result")
}

/// The `tool_use_id` of every `tool_use` a line carries, whatever the tool.
fn tool_use_ids(line: &[u8]) -> Vec<String> {
    tool_frame_ids(line, |frame| frame["type"] == "tool_use")
}

/// The `tool_use_id` of every Bash `tool_use` a line carries.
fn bash_call_ids(line: &[u8]) -> Vec<String> {
    tool_frame_ids(line, |frame| {
        frame["type"] == "tool_use" && frame["tool_name"] == "Bash"
    })
}

/// The `tool_use_id` of every frame of a line that `wanted` picks: the line
/// itself, or each frame of a `replay_batch`. An unparseable line carries none.
fn tool_frame_ids(line: &[u8], wanted: impl Fn(&serde_json::Value) -> bool) -> Vec<String> {
    let Ok(value) = serde_json::from_slice::<serde_json::Value>(line) else {
        return Vec::new();
    };
    let id_of = |frame: &serde_json::Value| -> Option<String> {
        if !wanted(frame) {
            return None;
        }
        frame
            .get("tool_use_id")
            .and_then(|id| id.as_str())
            .filter(|id| !id.is_empty())
            .map(str::to_string)
    };
    if value.get("type").and_then(|t| t.as_str()) == Some("replay_batch") {
        return value
            .get("frames")
            .and_then(|f| f.as_array())
            .map(|frames| frames.iter().filter_map(id_of).collect())
            .unwrap_or_default();
    }
    id_of(&value).into_iter().collect()
}

/// The `settled_runs` frame for the calls a replayed line closed: each
/// call's recorded runs, which are a JSON array of run bodies, given back
/// as they were written. A row whose bytes do not parse is left out rather
/// than sent broken.
fn settled_runs_frame(calls: &[(String, Vec<u8>)]) -> Vec<u8> {
    let calls: Vec<serde_json::Value> = calls
        .iter()
        .filter_map(|(id, runs)| {
            let runs = serde_json::from_slice::<serde_json::Value>(runs).ok()?;
            runs.is_array()
                .then(|| serde_json::json!({"tool_use_id": id, "runs": runs}))
        })
        .collect();
    serde_json::to_vec(&serde_json::json!({"type": "settled_runs", "calls": calls}))
        .expect("plain json serializes")
}

/// Whether a live `turn_complete` line ended the turn with a result — the
/// one turn end that raises a session's unread mark ([B03]). Tugcode writes
/// `result: "error"` for a turn whose result was not a success and
/// `is_api_error: true` for one that never ran; either is an errored end,
/// which keeps its own reading. A line with no `result` is tugcode's
/// default, a success. An unparseable line raises nothing.
fn turn_complete_succeeded(line: &str) -> bool {
    let Ok(frame) = serde_json::from_str::<serde_json::Value>(line) else {
        return false;
    };
    let result_ok = frame
        .get("result")
        .and_then(|v| v.as_str())
        .is_none_or(|r| r == "success");
    let api_error = frame.get("is_api_error").and_then(|v| v.as_bool()) == Some(true);
    result_ok && !api_error
}

/// Whether a live `turn_complete` line is a turn that failed because the
/// sign-in it ran on was refused: an engine failure the upstream answered
/// 401, or any engine failure once the token's own clock has run out. A
/// failure before expiry with another status is the engine's to report.
fn spent_sign_in_failure(line: &str, token_expired: bool) -> bool {
    let Ok(frame) = serde_json::from_str::<serde_json::Value>(line) else {
        return false;
    };
    if frame.get("is_api_error").and_then(|v| v.as_bool()) != Some(true) {
        return false;
    }
    let Some(engine_error) = frame.get("engine_error").filter(|v| v.is_object()) else {
        return false;
    };
    engine_error.get("http_status").and_then(|v| v.as_u64()) == Some(401) || token_expired
}

/// Overlay one `turn_complete` frame's persisted timing keys in place.
/// Returns whether anything was written — the caller re-serializes only
/// on a hit, so a miss forwards the original bytes untouched.
///
/// Non-`turn_complete` frames (a batch carries assistant text, tool
/// calls, everything) are skipped by type, so a frame that merely
/// happens to carry a `msg_id` is never rewritten.
fn inject_turn_timing(
    frame: &mut serde_json::Value,
    telemetry_by_msg_id: &std::collections::HashMap<
        String,
        crate::session_ledger::TurnTelemetryRow,
    >,
) -> bool {
    if frame.get("type").and_then(|v| v.as_str()) != Some("turn_complete") {
        return false;
    }
    let Some(msg_id) = frame.get("msg_id").and_then(|v| v.as_str()) else {
        return false;
    };
    let Some(row) = telemetry_by_msg_id.get(msg_id) else {
        return false;
    };

    // The timing keys this overlay owns — and ONLY these. `cost` /
    // `sessionInitTokens` / `turnEndReason` on the existing object are
    // left untouched (JSONL-authoritative — [P03]).
    let timing = [
        ("wallClockMs", serde_json::json!(row.wall_clock_ms)),
        (
            "awaitingApprovalMs",
            serde_json::json!(row.awaiting_approval_ms),
        ),
        (
            "transportDowntimeMs",
            serde_json::json!(row.transport_downtime_ms),
        ),
        ("activeMs", serde_json::json!(row.active_ms)),
        ("ttftMs", serde_json::json!(row.ttft_ms)),
        ("ttftcMs", serde_json::json!(row.ttftc_ms)),
        ("reconnectCount", serde_json::json!(row.reconnect_count)),
        ("maxStreamGapMs", serde_json::json!(row.max_stream_gap_ms)),
        ("endedAt", serde_json::json!(row.ended_at)),
    ];

    let serde_json::Value::Object(obj) = frame else {
        return false;
    };
    // Overlay onto the existing telemetry object (tugcode attached it
    // with the JSONL-authoritative cost); create a timing-only object
    // if the frame is a legacy telemetry-free turn_complete.
    let telemetry = obj
        .entry("telemetry")
        .or_insert_with(|| serde_json::Value::Object(serde_json::Map::new()));
    if !telemetry.is_object() {
        *telemetry = serde_json::Value::Object(serde_json::Map::new());
    }
    if let serde_json::Value::Object(tel) = telemetry {
        for (key, val) in timing {
            tel.insert(key.to_string(), val);
        }
    }
    true
}

/// Merge a `system_metadata` line against the persisted
/// `session_metadata` row, write the merged payload back, and return
/// the merged line for forwarding. Pure pass-through fallback on any
/// failure mode so the wire delivery never depends on persistence
/// success.
///
/// Wall-clock millisecond `captured_at` uses
/// `SystemTime::now()` — purely diagnostic / staleness audits; the
/// merge rule itself does not consult timestamps.
fn merge_and_persist_system_metadata(
    line: &[u8],
    ledger: &crate::session_ledger::SessionLedger,
    engine_session_id: &str,
    tug_session_id: &TugSessionId,
) -> Vec<u8> {
    let Ok(incoming) = serde_json::from_slice::<serde_json::Value>(line) else {
        return line.to_vec();
    };

    let current_payload_bytes = match ledger.get_session_metadata(engine_session_id) {
        Ok(Some(row)) => Some(row.payload),
        Ok(None) => None,
        Err(e) => {
            warn!(
                session = %tug_session_id,
                error = %e,
                "get_session_metadata failed; forwarding system_metadata unmerged",
            );
            return line.to_vec();
        }
    };
    let current_value: Option<serde_json::Value> = current_payload_bytes
        .as_deref()
        .and_then(|bytes| serde_json::from_slice(bytes).ok());

    let merged_map =
        crate::session_metadata_merge::merge_session_metadata(current_value.as_ref(), &incoming);
    if merged_map.is_empty() {
        // The merge refused (malformed incoming non-object). Pass
        // through and let downstream consumers handle the malformed
        // payload — we don't have a better answer.
        return line.to_vec();
    }
    let merged_value = serde_json::Value::Object(merged_map);
    let Ok(merged_bytes) = serde_json::to_vec(&merged_value) else {
        return line.to_vec();
    };

    let captured_at = std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|d| d.as_millis() as i64)
        .unwrap_or(0);
    if let Err(e) = ledger.record_session_metadata(engine_session_id, &merged_bytes, captured_at) {
        crate::ledger_integrity::health::note_error("sessions", &e);
        warn!(
            session = %tug_session_id,
            error = %e,
            "record_session_metadata failed; forwarding merged payload without persistence",
        );
    }

    merged_bytes
}

/// Extract the user's text from a CODE_INPUT frame's JSON payload, when
/// it is a `user_message`. Returns `None` for any other inbound message
/// shape (interrupt, tool_approval, etc.) so the ledger only sees actual
/// user prompts. The picker uses this snippet to label resume rows.
///
/// A `user_message` carries an Anthropic-API `content` array of blocks. The
/// text is what [`crate::external_sessions::submission_text`] reads of it, as
/// a scan of the session's file does: every `text` block the user wrote, and
/// none that Tug appended for the model. An image block contributes nothing.
/// A payload with a top-level `text` field and no content is read by that.
fn parse_user_message_text(json: &[u8]) -> Option<String> {
    let value: serde_json::Value = serde_json::from_slice(json).ok()?;
    if value.get("type").and_then(|v| v.as_str()) != Some("user_message") {
        return None;
    }
    if let Some(content) = value.get("content") {
        let text = crate::external_sessions::submission_text(content);
        if !text.is_empty() {
            return Some(text);
        }
    }
    value
        .get("text")
        .and_then(|v| v.as_str())
        .filter(|s| !s.is_empty())
        .map(|s| s.to_string())
}

// ---------------------------------------------------------------------------
// Tests
// ---------------------------------------------------------------------------

#[cfg(test)]
mod tests {
    use super::*;

    /// The shell route builds its row inline rather than through `into_row`,
    /// so it is an independent producer and needs its own proof: a declared
    /// path outside the repo records nothing, an in-repo one records
    /// repo-relative. Drives the real `record_cmd_event` against a real
    /// ledger and reads the rows back.
    #[cfg(unix)]
    #[tokio::test]
    async fn record_cmd_event_skips_paths_outside_the_repo() {
        let repo_dir = tempfile::tempdir().expect("tempdir");
        let root = repo_dir.path().canonicalize().expect("canonicalize");
        tugcore::test_fixtures::git::GitFixture::init(&root);
        std::fs::write(root.join("a.rs"), "x").expect("write");

        let away = tempfile::tempdir().expect("tempdir");
        let away_file = away
            .path()
            .canonicalize()
            .expect("canonicalize")
            .join("note.md");
        std::fs::write(&away_file, "x").expect("write");

        let ledger =
            Arc::new(crate::session_ledger::SessionLedger::open_in_memory().expect("ledger"));
        let handle = crate::ledger_handle::LedgerHandle::new(Arc::clone(&ledger));
        let session = TugSessionId::new("sess");
        let canonical_project_dir = CanonicalPath::from_raw(&root);
        let project_dir = root.to_string_lossy().into_owned();
        let mut cache: Option<CanonicalPath> = None;

        let inside = record_cmd_event(
            &root.join("a.rs"),
            "modified",
            "tu-1",
            None,
            &[],
            1,
            &session,
            &canonical_project_dir,
            &mut cache,
            &project_dir,
            &handle,
        )
        .await;
        assert_eq!(inside.as_deref(), Some("a.rs"), "in-repo, repo-relative");

        let outside = record_cmd_event(
            &away_file,
            "modified",
            "tu-2",
            None,
            &[],
            2,
            &session,
            &canonical_project_dir,
            &mut cache,
            &project_dir,
            &handle,
        )
        .await;
        assert!(outside.is_none(), "outside the repo records nothing");

        let rows = ledger
            .file_events_for_project(canonical_project_dir.as_str())
            .expect("read back");
        assert_eq!(rows.len(), 1, "only the in-repo row landed: {rows:?}");
    }

    /// The skip measures a file against its OWN repo, so work in a second
    /// checkout is recorded there — repo-relative, keyed to that root — rather
    /// than discarded for not being under the session's repo.
    #[cfg(unix)]
    #[tokio::test]
    async fn record_exact_pending_homes_a_file_in_another_repo() {
        let session_dir = tempfile::tempdir().expect("tempdir");
        let session_root = session_dir.path().canonicalize().expect("canonicalize");
        tugcore::test_fixtures::git::GitFixture::init(&session_root);

        let other_dir = tempfile::tempdir().expect("tempdir");
        let other_root = other_dir.path().canonicalize().expect("canonicalize");
        tugcore::test_fixtures::git::GitFixture::init(&other_root);
        std::fs::create_dir(other_root.join("src")).expect("mkdir");
        std::fs::write(other_root.join("src/b.rs"), "x").expect("write");

        let ledger =
            Arc::new(crate::session_ledger::SessionLedger::open_in_memory().expect("ledger"));
        let handle = crate::ledger_handle::LedgerHandle::new(Arc::clone(&ledger));
        let session = TugSessionId::new("sess");
        let canonical_project_dir = CanonicalPath::from_raw(&session_root);
        let project_dir = session_root.to_string_lossy().into_owned();
        let mut cache: Option<CanonicalPath> = None;

        let pending = crate::feeds::attribution::PendingCall {
            tool_name: "Write".to_owned(),
            file_path: other_root.join("src/b.rs").to_string_lossy().into_owned(),
            op: "write",
            parent_tool_use_id: None,
            timestamp: None,
            spans: Vec::new(),
        };
        let recorded = record_exact_pending(
            pending,
            "tu-1",
            None,
            "exact",
            false,
            &session,
            &canonical_project_dir,
            &mut cache,
            &project_dir,
            &handle,
        )
        .await;
        assert_eq!(recorded.as_deref(), Some("src/b.rs"));

        let other_canonical = CanonicalPath::from_raw(&other_root);
        assert_eq!(
            ledger
                .file_events_for_project(other_canonical.as_str())
                .expect("read back")
                .len(),
            1,
            "the row is keyed to the other repo's root"
        );
        assert!(
            ledger
                .file_events_for_project(canonical_project_dir.as_str())
                .expect("read back")
                .is_empty(),
            "and not to the session's"
        );
    }

    /// Spans ride the row they belong to, through the same write — an Edit's
    /// anchors are in the ledger the moment its row is, keyed to that row.
    #[tokio::test]
    async fn record_exact_pending_writes_the_calls_spans_with_its_row() {
        let dir = tempfile::tempdir().expect("tempdir");
        let root = dir.path().canonicalize().expect("canonicalize");
        tugcore::test_fixtures::git::GitFixture::init(&root);
        std::fs::write(root.join("a.rs"), "x").expect("write");

        let ledger =
            Arc::new(crate::session_ledger::SessionLedger::open_in_memory().expect("ledger"));
        let handle = crate::ledger_handle::LedgerHandle::new(Arc::clone(&ledger));
        let session = TugSessionId::new("sess");
        let canonical_project_dir = CanonicalPath::from_raw(&root);
        let project_dir = root.to_string_lossy().into_owned();
        let mut cache: Option<CanonicalPath> = None;

        let input = serde_json::json!({
            "file_path": root.join("a.rs").to_string_lossy(),
            "old_string": "x",
            "new_string": "y",
        });
        let pending = crate::feeds::attribution::PendingCall {
            tool_name: "Edit".to_owned(),
            file_path: root.join("a.rs").to_string_lossy().into_owned(),
            op: "edit",
            parent_tool_use_id: None,
            timestamp: None,
            spans: spans_for_tool_input("Edit", &input),
        };
        let recorded = record_exact_pending(
            pending,
            "tu-1",
            None,
            "exact",
            false,
            &session,
            &canonical_project_dir,
            &mut cache,
            &project_dir,
            &handle,
        )
        .await;
        assert_eq!(recorded.as_deref(), Some("a.rs"));

        let spans = ledger
            .file_event_spans_for_paths(canonical_project_dir.as_str(), &["a.rs".to_owned()])
            .expect("read back spans");
        assert_eq!(spans.len(), 1, "the Edit's anchor landed: {spans:?}");
        assert_eq!(spans[0].tug_session_id, "sess");
        assert_eq!(spans[0].span.kind, "replace");
    }

    /// A session opened on a non-repo dir caches `None` and re-probes; once a
    /// repo appears (a mid-session `git init`), the next probe finds it and
    /// the cache goes sticky — the projection self-heals for the "Initialize
    /// git" flow.
    #[cfg(unix)]
    #[tokio::test]
    async fn repo_root_reprobes_after_git_init() {
        let tmp = tempfile::tempdir().expect("tempdir");
        let dir = tmp.path().canonicalize().expect("canonicalize");
        let mut cache: Option<CanonicalPath> = None;

        assert!(
            ensure_repo_root(&mut cache, dir.to_str().unwrap())
                .await
                .is_none(),
            "non-repo dir resolves no root"
        );
        assert!(
            cache.is_none(),
            "cache stays None so the next event re-probes"
        );

        tugcore::test_fixtures::git::GitFixture::init(&dir);

        let root = ensure_repo_root(&mut cache, dir.to_str().unwrap()).await;
        assert!(
            root.is_some(),
            "re-probe finds the repo that appeared mid-session"
        );
        assert!(cache.is_some(), "cache is now sticky");
    }

    // ---- relay attribution intercept harness ([P03]–[P06]) -----------

    /// Forwarded frame captured off the merger channel.
    struct ForwardedFrame {
        payload: Vec<u8>,
    }

    /// Drive the real [`relay_session_io`] over a scripted tugcode stdout:
    /// a `protocol_ack`, then each line in `frames`, then EOF. Returns the
    /// frames forwarded to the merger (post-splice, exactly what the card
    /// would see). Attribution is a pure side effect against `ledger`, so
    /// the returned frames also prove the intercept never mutates delivery.
    async fn drive_relay(
        ledger: Arc<crate::session_ledger::SessionLedger>,
        tug_id: &str,
        project_dir: &str,
        frames: &[&str],
    ) -> Vec<ForwardedFrame> {
        use crate::feeds::agent_supervisor::NoopSessionsRecorder;
        use crate::feeds::workspace_registry::WorkspaceKey;

        let tug_session_id = TugSessionId::new(tug_id.to_string());
        let ledger_entry = Arc::new(Mutex::new(
            crate::feeds::agent_supervisor::LedgerEntry::new(
                tug_session_id.clone(),
                WorkspaceKey::from_test_str("ws-test"),
                PathBuf::from(project_dir),
                SessionMode::New,
                CrashBudget::new(3, Duration::from_secs(60)),
            ),
        ));

        let (_input_tx, mut input_rx) = mpsc::channel::<Frame>(16);
        let (merger_tx, mut merger_rx) = mpsc::channel::<Frame>(256);
        let (state_tx, _state_rx) = broadcast::channel::<Frame>(64);
        let cancel = CancellationToken::new();

        // tugcode stdin: the relay writes `protocol_init` here; we hold the
        // read end only so the small write never blocks (never read).
        let (relay_stdin_w, _tugcode_stdin_r) = tokio::io::duplex(64 * 1024);
        // tugcode stdout: the relay reads; we script the bytes.
        let (relay_stdout_r, mut feed_w) = tokio::io::duplex(256 * 1024);
        let reader: Box<dyn AsyncRead + Send + Unpin> = Box::new(relay_stdout_r);
        let lines = BufReader::new(reader).lines();

        let project_dir_owned = project_dir.to_string();
        let ledger_for_relay = ledger.clone();
        let relay = tokio::spawn(async move {
            let recorder: Arc<dyn SessionsRecorder> = Arc::new(NoopSessionsRecorder);
            relay_session_io(
                &tug_session_id,
                &ledger_entry,
                &mut input_rx,
                &merger_tx,
                &state_tx,
                None,
                Box::new(relay_stdin_w),
                lines,
                &project_dir_owned,
                &recorder,
                Some(&crate::ledger_handle::LedgerHandle::new(Arc::clone(
                    &ledger_for_relay,
                ))),
                &crate::feeds::changeset::ChangesetBumper::disconnected(),
                &cancel,
            )
            .await
        });

        // Script the stdout: handshake ack, the frames, then EOF (drop).
        feed_w
            .write_all(b"{\"type\":\"protocol_ack\"}\n")
            .await
            .expect("write ack");
        for f in frames {
            feed_w.write_all(f.as_bytes()).await.expect("write frame");
            feed_w.write_all(b"\n").await.expect("write newline");
        }
        drop(feed_w);

        // Relay ends on EOF; then drain everything it forwarded.
        let _ = relay.await.expect("relay task");
        let mut out = Vec::new();
        while let Ok(frame) = merger_rx.try_recv() {
            out.push(ForwardedFrame {
                payload: frame.payload,
            });
        }
        out
    }

    // ---- the replay's stamped denominator ([B01]/[B04]/[B05]) --------------

    /// Drive one `replay_started` / `replay_complete` bracket through the real
    /// relay against a recorder that answers `engine_turn_count` from a table.
    ///
    /// The entry is seated the way a restore leaves it — the tip's claude id
    /// filled, and `replayed_lineage` holding whatever the request walked — so
    /// what comes back is the frame the card would actually receive, plus every
    /// `set_turn_count` the stamp made on its way there.
    async fn drive_replay_stamp(
        claude_id: &str,
        lineage: Option<&[&str]>,
        counts: &[(&str, i64)],
        replay_complete: &str,
    ) -> (Vec<u8>, Vec<(String, i64)>) {
        use crate::feeds::agent_supervisor::CountingSessionsRecorder;
        use crate::feeds::workspace_registry::WorkspaceKey;

        let tug_session_id = TugSessionId::new("tug-stamp".to_string());
        let ledger_entry = Arc::new(Mutex::new(
            crate::feeds::agent_supervisor::LedgerEntry::new(
                tug_session_id.clone(),
                WorkspaceKey::from_test_str("ws-test"),
                PathBuf::from("/proj"),
                SessionMode::Resume,
                CrashBudget::new(3, Duration::from_secs(60)),
            ),
        ));
        {
            let mut entry = ledger_entry.lock().await;
            entry.engine_session_id = Some(claude_id.to_string());
            entry.replayed_lineage =
                lineage.map(|ids| ids.iter().map(|id| (*id).to_string()).collect::<Vec<_>>());
        }

        let recorder = Arc::new(CountingSessionsRecorder::new(counts));
        let (_input_tx, mut input_rx) = mpsc::channel::<Frame>(16);
        let (merger_tx, mut merger_rx) = mpsc::channel::<Frame>(256);
        let (state_tx, _state_rx) = broadcast::channel::<Frame>(64);
        let cancel = CancellationToken::new();

        let (relay_stdin_w, _tugcode_stdin_r) = tokio::io::duplex(64 * 1024);
        let (relay_stdout_r, mut feed_w) = tokio::io::duplex(256 * 1024);
        let reader: Box<dyn AsyncRead + Send + Unpin> = Box::new(relay_stdout_r);
        let lines = BufReader::new(reader).lines();

        let recorder_for_relay: Arc<dyn SessionsRecorder> = recorder.clone();
        let relay = tokio::spawn(async move {
            relay_session_io(
                &tug_session_id,
                &ledger_entry,
                &mut input_rx,
                &merger_tx,
                &state_tx,
                None,
                Box::new(relay_stdin_w),
                lines,
                "/proj",
                &recorder_for_relay,
                None,
                &crate::feeds::changeset::ChangesetBumper::disconnected(),
                &cancel,
            )
            .await
        });

        feed_w
            .write_all(b"{\"type\":\"protocol_ack\"}\n")
            .await
            .expect("write ack");
        for frame in [r#"{"type":"replay_started"}"#, replay_complete] {
            feed_w.write_all(frame.as_bytes()).await.expect("write");
            feed_w.write_all(b"\n").await.expect("write newline");
        }
        drop(feed_w);
        let _ = relay.await.expect("relay task");

        let mut forwarded = Vec::new();
        while let Ok(frame) = merger_rx.try_recv() {
            forwarded.push(frame.payload);
        }
        let stamped = forwarded
            .into_iter()
            .find(|p| {
                std::str::from_utf8(p)
                    .map(|s| s.contains("\"type\":\"replay_complete\""))
                    .unwrap_or(false)
            })
            .expect("the replay_complete was forwarded");
        let writes = recorder.writes.lock().clone();
        (stamped, writes)
    }

    /// [B01] and [B04] together, which is the whole of the fix: the frame's
    /// denominator counts every segment the replay walked, because the
    /// transcript it produced holds every one of their turns — while the tip's
    /// ledger row keeps the tip's own count, since `line_turn_count` sums those
    /// rows and a lineage sum written there would double-count the line.
    #[tokio::test]
    async fn a_remembered_lineage_stamps_the_sum_and_leaves_the_tip_row_alone() {
        let (stamped, writes) = drive_replay_stamp(
            "s-tip",
            Some(&["s-first", "s-middle", "s-tip"]),
            &[("s-first", 1), ("s-middle", 13), ("s-tip", 4)],
            r#"{"type":"replay_complete","count":4,"firstLoadedTurnIndex":0,"totalTurns":4,"hasOlder":false,"ipc_version":2}"#,
        )
        .await;

        let body: serde_json::Value = serde_json::from_slice(&stamped).unwrap();
        assert_eq!(
            body["totalTurns"], 18,
            "the fraction's denominator is the population its numerator was built from",
        );
        assert_eq!(
            body["firstLoadedTurnIndex"], 0,
            "the tip-coordinate index is untouched ([B03])",
        );
        assert_eq!(
            writes,
            vec![("s-tip".to_string(), 4)],
            "the row records the tip's own count, not the line's ([B04])",
        );
    }

    /// An ancestor whose JSONL is unreadable contributes a divider and no turns
    /// to the deck, so it contributes nothing to the sum either — the two
    /// degrade together rather than leaving a fraction that cannot be reached.
    #[tokio::test]
    async fn an_unreadable_ancestor_contributes_no_turns_to_the_sum() {
        let (stamped, _writes) = drive_replay_stamp(
            "s-tip",
            Some(&["s-gone", "s-tip"]),
            &[("s-tip", 4)],
            r#"{"type":"replay_complete","count":4,"firstLoadedTurnIndex":0,"totalTurns":4,"hasOlder":false,"ipc_version":2}"#,
        )
        .await;

        let body: serde_json::Value = serde_json::from_slice(&stamped).unwrap();
        assert_eq!(body["totalTurns"], 4);
    }

    /// The other end of [B01]: nearly every card walks one file, and its frame
    /// must be exactly the one it was before any of this existed.
    #[tokio::test]
    async fn a_replay_with_no_remembered_lineage_stamps_the_tip_alone() {
        let line = r#"{"type":"replay_complete","count":4,"firstLoadedTurnIndex":0,"totalTurns":4,"hasOlder":false,"ipc_version":2}"#;
        let (stamped, writes) = drive_replay_stamp("s-solo", None, &[("s-solo", 4)], line).await;

        assert_eq!(
            stamped,
            splice_tug_session_id(&stamp_replay_complete_total_turns(line, 4), "tug-stamp"),
            "no lineage is byte-identical to the frame this path always sent",
        );
        assert_eq!(writes, vec![("s-solo".to_string(), 4)]);
    }

    // ---- every new segment joins the card's line ([P04]) -------------------

    /// Drive a run of tugcode frames through the real relay against a real
    /// ledger, with the entry seated on `line` and bound to a card.
    ///
    /// Returns the entry (so a test can read where the line ended up) and the
    /// CONTROL frames the relay pushed.
    async fn drive_segments(
        ledger: Arc<crate::session_ledger::SessionLedger>,
        tug_id: &str,
        line: Option<&str>,
        frames: &[&str],
    ) -> (
        Arc<Mutex<crate::feeds::agent_supervisor::LedgerEntry>>,
        Vec<serde_json::Value>,
    ) {
        drive_segments_with(ledger, tug_id, line, frames, |_| {}).await
    }

    /// [`drive_segments`], with `prepare` run on the entry before any frame.
    async fn drive_segments_with(
        ledger: Arc<crate::session_ledger::SessionLedger>,
        tug_id: &str,
        line: Option<&str>,
        frames: &[&str],
        prepare: impl FnOnce(&mut crate::feeds::agent_supervisor::LedgerEntry),
    ) -> (
        Arc<Mutex<crate::feeds::agent_supervisor::LedgerEntry>>,
        Vec<serde_json::Value>,
    ) {
        use crate::feeds::agent_supervisor::LedgerSessionsRecorder;
        use crate::feeds::workspace_registry::WorkspaceKey;

        let tug_session_id = TugSessionId::new(tug_id.to_string());
        let ledger_entry = Arc::new(Mutex::new(
            crate::feeds::agent_supervisor::LedgerEntry::new(
                tug_session_id.clone(),
                WorkspaceKey::from_test_str("ws-test"),
                PathBuf::from("/proj"),
                SessionMode::New,
                CrashBudget::new(3, Duration::from_secs(60)),
            ),
        ));
        {
            let mut entry = ledger_entry.lock().await;
            entry.card_id = Some("card-1".to_string());
            entry.line_id = line.map(str::to_owned);
            // A session that has been running has a window; the reset test is
            // the one that cares which claude it belongs to.
            entry.context_window_tokens = Some(700_000);
            prepare(&mut entry);
        }

        let (_input_tx, mut input_rx) = mpsc::channel::<Frame>(16);
        let (merger_tx, _merger_rx) = mpsc::channel::<Frame>(256);
        let (state_tx, _state_rx) = broadcast::channel::<Frame>(64);
        let (control_tx, mut control_rx) = broadcast::channel::<Frame>(64);
        let cancel = CancellationToken::new();

        let (relay_stdin_w, _tugcode_stdin_r) = tokio::io::duplex(64 * 1024);
        let (relay_stdout_r, mut feed_w) = tokio::io::duplex(256 * 1024);
        let reader: Box<dyn AsyncRead + Send + Unpin> = Box::new(relay_stdout_r);
        let lines = BufReader::new(reader).lines();

        let ledger_for_relay = ledger.clone();
        let entry_for_relay = ledger_entry.clone();
        let control_for_relay = control_tx.clone();
        let relay = tokio::spawn(async move {
            let recorder: Arc<dyn SessionsRecorder> =
                Arc::new(LedgerSessionsRecorder::with_broadcast(
                    Arc::clone(&ledger_for_relay),
                    control_for_relay.clone(),
                ));
            relay_session_io(
                &tug_session_id,
                &entry_for_relay,
                &mut input_rx,
                &merger_tx,
                &state_tx,
                Some(&control_for_relay),
                Box::new(relay_stdin_w),
                lines,
                "/proj",
                &recorder,
                Some(&crate::ledger_handle::LedgerHandle::new(Arc::clone(
                    &ledger_for_relay,
                ))),
                &crate::feeds::changeset::ChangesetBumper::disconnected(),
                &cancel,
            )
            .await
        });

        feed_w
            .write_all(b"{\"type\":\"protocol_ack\"}\n")
            .await
            .expect("write ack");
        for f in frames {
            feed_w.write_all(f.as_bytes()).await.expect("write frame");
            feed_w.write_all(b"\n").await.expect("write newline");
        }
        drop(feed_w);
        let _ = relay.await.expect("relay task");

        let mut pushed = Vec::new();
        while let Ok(frame) = control_rx.try_recv() {
            if let Ok(v) = serde_json::from_slice::<serde_json::Value>(&frame.payload) {
                pushed.push(v);
            }
        }
        (ledger_entry, pushed)
    }

    fn segment_line(kind: &str, parent: &str, new_id: &str, extra: &str) -> String {
        format!(
            r#"{{"type":"session_segment","kind":"{kind}","parentSessionId":"{parent}","newSessionId":"{new_id}"{extra},"ipc_version":2}}"#
        )
    }

    fn init_line(id: &str) -> String {
        format!(r#"{{"type":"session_init","session_id":"{id}"}}"#)
    }

    #[tokio::test]
    async fn a_rotation_segment_joins_the_entrys_line() {
        let sessions = Arc::new(crate::session_ledger::SessionLedger::open_in_memory().unwrap());
        sessions
            .record_spawn(
                tugcore::engine::Engine::default(),
                "root",
                "ws-test",
                "/proj",
                "card-1",
                1,
                "line-1",
                None,
            )
            .expect("seed the root");

        let stage = segment_line("rotation", "root", "stage-1", r#","stage":"devise""#);
        let init = init_line("stage-1");
        let (_entry, _pushed) =
            drive_segments(sessions.clone(), "root", Some("line-1"), &[&stage, &init]).await;

        assert_eq!(
            sessions.line_of("stage-1").as_deref(),
            Some("line-1"),
            "the stage is another segment of the card's line"
        );
        // Same line, so the same callsign — nothing was transferred to make
        // that true.
        assert_eq!(
            sessions.get("stage-1").unwrap().unwrap().tag,
            sessions.get("root").unwrap().unwrap().tag
        );
        assert_eq!(
            sessions.stage_provenance("stage-1"),
            Some(("devise".to_string(), None))
        );
    }

    /// A rotation seats a fresh claude, and the window belongs to the claude
    /// that filled it. Carried across, the fresh session would be judged on
    /// the context it was spawned to escape.
    #[tokio::test]
    async fn a_session_init_naming_a_fresh_claude_clears_the_window() {
        let sessions = Arc::new(crate::session_ledger::SessionLedger::open_in_memory().unwrap());
        sessions
            .record_spawn(
                tugcore::engine::Engine::default(),
                "root",
                "ws-test",
                "/proj",
                "card-1",
                1,
                "line-1",
                None,
            )
            .expect("seed the root");

        let stage = segment_line("rotation", "root", "stage-1", r#","stage":"implement""#);
        let (entry, _pushed) = drive_segments(
            sessions.clone(),
            "root",
            Some("line-1"),
            &[&stage, &init_line("stage-1")],
        )
        .await;
        assert_eq!(
            entry.lock().await.context_window_tokens,
            None,
            "a fresh claude starts with no reading"
        );
    }

    /// The split turn counts start over with the claude they count. The arc
    /// runner's `stage_turn_ended` reads `prompt_turns_ended`, so a count the
    /// retiring stage left behind — or a cancel its teardown emitted after the
    /// rotation's prompt latched — told the wheel a stage seated a moment ago
    /// had already answered, and the `app-help` audit was stopped 0.3 s after
    /// it was seated as one that "ended without marking the arc audited".
    #[tokio::test]
    async fn a_session_init_naming_a_fresh_claude_starts_the_turn_counts_over() {
        let sessions = Arc::new(crate::session_ledger::SessionLedger::open_in_memory().unwrap());
        sessions
            .record_spawn(
                tugcore::engine::Engine::default(),
                "root",
                "ws-test",
                "/proj",
                "card-1",
                1,
                "line-1",
                None,
            )
            .expect("seed the root");

        let stage = segment_line("rotation", "root", "stage-1", r#","stage":"audit""#);
        let (entry, _pushed) = drive_segments_with(
            sessions.clone(),
            "root",
            Some("line-1"),
            &[&stage, &init_line("stage-1")],
            |entry| {
                entry.engine_session_id = Some("root".to_string());
                entry.turns_ended = 10;
                entry.prompt_turns_ended = 10;
                entry.wake_turns_ended = 2;
            },
        )
        .await;

        let entry = entry.lock().await;
        assert_eq!(
            (
                entry.turns_ended,
                entry.prompt_turns_ended,
                entry.wake_turns_ended
            ),
            (0, 0, 0),
            "a fresh claude has ended no turn of any kind"
        );
    }

    /// A rotation's stage prompt can reach tugcast while the new segment is
    /// still spawning, so its turn opens under the segment being replaced. That
    /// row stays `live`, and nothing else would ever close its latch: the init
    /// that seats the new segment moves the latch onto it.
    #[tokio::test]
    async fn a_session_init_naming_a_fresh_claude_moves_the_turn_latch_onto_it() {
        let sessions = Arc::new(crate::session_ledger::SessionLedger::open_in_memory().unwrap());
        sessions
            .record_spawn(
                tugcore::engine::Engine::default(),
                "root",
                "ws-test",
                "/proj",
                "card-1",
                1,
                "line-1",
                None,
            )
            .expect("seed the root");
        sessions.set_turn_latch(
            "root",
            crate::session_ledger::TurnLatch {
                active: true,
                turn_id: Some("t-root".to_owned()),
            },
        );

        let stage = segment_line("rotation", "root", "stage-1", r#","stage":"implement""#);
        let (_entry, pushed) = drive_segments_with(
            sessions.clone(),
            "root",
            Some("line-1"),
            &[&stage, &init_line("stage-1")],
            |entry| {
                entry.engine_session_id = Some("root".to_string());
                entry.stage_turn_active(true);
            },
        )
        .await;

        assert!(
            !sessions.turn_active("root"),
            "the retired segment has no turn open"
        );
        assert!(
            sessions.turn_active("stage-1"),
            "the turn is the new segment's"
        );

        // The card reads its turn off the row it is seated on, so what reaches
        // the deck, in order, must never say the turn it is running is over.
        let row_at = |id: &str, active: bool| {
            pushed.iter().position(|f| {
                f["action"] == "session_updated"
                    && f["session_id"] == id
                    && f["fields"]["turn_active"] == active
            })
        };
        let opened = row_at("stage-1", true).expect("the new row says the turn is open");
        let seated = pushed
            .iter()
            .position(|f| f["action"] == "session_line_seated")
            .expect("the card is seated on the new segment");
        let released = row_at("root", false).expect("the old row lets the turn go");
        assert!(
            opened < seated && seated < released,
            "opened {opened}, seated {seated}, released {released}"
        );
        assert!(
            pushed[released]["fields"]["turn_id"].is_null(),
            "a turn that moved is not one the old row says ended"
        );
    }

    #[tokio::test]
    async fn a_rewind_segment_joins_the_line_and_records_its_fork_point() {
        let sessions = Arc::new(crate::session_ledger::SessionLedger::open_in_memory().unwrap());
        sessions
            .record_spawn(
                tugcore::engine::Engine::default(),
                "root",
                "ws-test",
                "/proj",
                "card-1",
                1,
                "line-1",
                None,
            )
            .expect("seed the root");

        let rewind = segment_line("rewind", "root", "fork-1", r#","forkPoint":"prompt-uuid""#);
        let init = init_line("fork-1");
        drive_segments(sessions.clone(), "root", Some("line-1"), &[&rewind, &init]).await;

        assert_eq!(sessions.line_of("fork-1").as_deref(), Some("line-1"));
        // The branch point is what tells a rewind edge from a rotation edge.
        assert_eq!(
            sessions.fork_point_for_test("fork-1").as_deref(),
            Some("prompt-uuid")
        );
    }

    #[tokio::test]
    async fn a_new_segment_births_a_line_and_rebinds_the_entry() {
        let sessions = Arc::new(crate::session_ledger::SessionLedger::open_in_memory().unwrap());
        sessions
            .record_spawn(
                tugcore::engine::Engine::default(),
                "root",
                "ws-test",
                "/proj",
                "card-1",
                1,
                "line-1",
                None,
            )
            .expect("seed the root");

        let fresh = segment_line("new", "root", "fresh-1", "");
        let init = init_line("fresh-1");
        let (entry, pushed) =
            drive_segments(sessions.clone(), "root", Some("line-1"), &[&fresh, &init]).await;

        let born = sessions
            .line_of("fresh-1")
            .expect("the fresh session has a line");
        assert_ne!(born, "line-1", "a plain `/new` is a different conversation");
        assert_eq!(
            entry.lock().await.line_id.as_deref(),
            Some(born.as_str()),
            "the entry follows the line it just birthed"
        );
        // The card's binding has to follow it, or every store keyed by line
        // goes on writing under the old one.
        let rebound = pushed
            .iter()
            .find(|v| v["action"] == "session_line_rebound")
            .expect("the rebind is pushed");
        assert_eq!(rebound["card_id"], "card-1");
        assert_eq!(rebound["line_id"], born);
        assert!(rebound["tag"].is_string());
        // And the old line is untouched — a different conversation, not a
        // rename of this one.
        assert_eq!(sessions.line_of("root").as_deref(), Some("line-1"));
    }

    #[tokio::test]
    async fn two_announcements_before_their_inits_both_resolve() {
        // The single-slot bug ([F10]): with one pending slot the second
        // announcement overwrote the first, and the first init then matched
        // nothing — leaving a segment attached to whatever the fallback found.
        let sessions = Arc::new(crate::session_ledger::SessionLedger::open_in_memory().unwrap());
        sessions
            .record_spawn(
                tugcore::engine::Engine::default(),
                "root",
                "ws-test",
                "/proj",
                "card-1",
                1,
                "line-1",
                None,
            )
            .expect("seed the root");

        let first = segment_line("rewind", "root", "seg-a", r#","forkPoint":"point-a""#);
        let second = segment_line("rewind", "seg-a", "seg-b", r#","forkPoint":"point-b""#);
        drive_segments(
            sessions.clone(),
            "root",
            Some("line-1"),
            &[&first, &second, &init_line("seg-a"), &init_line("seg-b")],
        )
        .await;

        for id in ["seg-a", "seg-b"] {
            assert_eq!(sessions.line_of(id).as_deref(), Some("line-1"), "{id}");
        }
        // Each init consumed the announcement that named *its* id, so neither
        // wears the other's branch point.
        assert_eq!(
            sessions.fork_point_for_test("seg-a").as_deref(),
            Some("point-a")
        );
        assert_eq!(
            sessions.fork_point_for_test("seg-b").as_deref(),
            Some("point-b")
        );
    }

    #[tokio::test]
    async fn an_unannounced_id_change_joins_the_line_and_warns() {
        // A claude that re-identifies itself with nothing announcing it is
        // recorded on the entry's line anyway — never as a stranger, which is
        // what used to leave a segment orphaned.
        let sessions = Arc::new(crate::session_ledger::SessionLedger::open_in_memory().unwrap());
        sessions
            .record_spawn(
                tugcore::engine::Engine::default(),
                "root",
                "ws-test",
                "/proj",
                "card-1",
                1,
                "line-1",
                None,
            )
            .expect("seed the root");

        drive_segments(
            sessions.clone(),
            "root",
            Some("line-1"),
            &[&init_line("root"), &init_line("stranger")],
        )
        .await;

        assert_eq!(
            sessions.line_of("stranger").as_deref(),
            Some("line-1"),
            "an unannounced id change still joins the card's line"
        );
    }

    #[tokio::test]
    async fn a_first_init_on_another_id_seats_the_card_and_names_the_row() {
        // What a fresh Codex thread is: the card is addressed by the Tug id
        // and the engine answers with an id of its own.
        let sessions = Arc::new(crate::session_ledger::SessionLedger::open_in_memory().unwrap());
        let (_, control) = drive_segments(
            sessions.clone(),
            "tug-1",
            Some("line-1"),
            &[&init_line("thread-1")],
        )
        .await;
        assert_eq!(sessions.row_id_of("tug-1"), "thread-1");
        let seated: Vec<_> = control
            .iter()
            .filter(|f| f["action"] == "session_line_seated")
            .collect();
        assert_eq!(seated.len(), 1, "{control:?}");
        assert_eq!(seated[0]["session_id"], "thread-1");
    }

    #[tokio::test]
    async fn a_first_init_on_the_cards_own_id_seats_nothing() {
        let sessions = Arc::new(crate::session_ledger::SessionLedger::open_in_memory().unwrap());
        let (_, control) = drive_segments(
            sessions.clone(),
            "root",
            Some("line-1"),
            &[&init_line("root")],
        )
        .await;
        assert_eq!(sessions.row_id_of("root"), "root");
        assert!(control.iter().all(|f| f["action"] != "session_line_seated"));
    }

    #[tokio::test]
    async fn a_segment_line_missing_a_required_field_stages_nothing() {
        let parse = |s: &str| parse_session_segment(s.as_bytes());
        // Parent, id, and kind are the three an announcement must carry: with
        // any of them missing there is nothing a segment can be attached by,
        // and a guess is worse than silence.
        assert!(
            parse(r#"{"type":"session_segment","newSessionId":"n","kind":"rotation"}"#).is_none()
        );
        assert!(
            parse(
                r#"{"type":"session_segment","parentSessionId":"p","newSessionId":"","kind":"rotation"}"#
            )
            .is_none()
        );
        assert!(
            parse(r#"{"type":"session_segment","parentSessionId":"p","newSessionId":"n"}"#)
                .is_none()
        );
        assert!(parse("not json").is_none());

        let parsed = parse(
            r#"{"type":"session_segment","parentSessionId":"p","newSessionId":"n","kind":"rotation","stage":"review"}"#,
        )
        .expect("parses");
        assert_eq!(parsed.parent_session_id, "p");
        assert_eq!(parsed.new_session_id, "n");
        assert_eq!(parsed.kind, "rotation");
        assert_eq!(parsed.stage.as_deref(), Some("review"));
        // A rotation with no score behind it names no arc and no document,
        // and that absence is what keeps `arc-stage` unwritten: the write is
        // guarded on an arc name *and* a parsable stage, so a `None` here
        // cannot reach the arc log at all.
        assert!(parsed.arc.is_none());
        assert!(
            parsed.stage.as_deref().and_then(ArcStage::parse).is_some(),
            "the label still parses; it is the missing arc that stops the write"
        );

        // A rewind carries its branch point and nothing else; every other kind
        // carries neither, which is what tells a rotation edge from a rewind.
        let rewind = parse(
            r#"{"type":"session_segment","parentSessionId":"p","newSessionId":"n","kind":"rewind","forkPoint":"u"}"#,
        )
        .expect("parses");
        assert_eq!(rewind.fork_point.as_deref(), Some("u"));
        assert!(rewind.stage.is_none());
        let plain = parse(
            r#"{"type":"session_segment","parentSessionId":"p","newSessionId":"n","kind":"new"}"#,
        )
        .expect("parses");
        assert!(plain.fork_point.is_none());
        assert!(plain.stage.is_none());
    }
    // ---- the facts library, driven through the real relay ([P06], [P07]) ----

    /// The map holds calls awaiting a result, and a settled call leaves a dead
    /// id behind. Nothing evicts in a relay whose pairs all close, so without
    /// compaction a day-long session would carry one dead id per Bash command
    /// for as long as tugcast runs.
    #[test]
    fn the_shell_fact_map_forgets_settled_calls_rather_than_growing_forever() {
        let mut pending = PendingShellFacts::new();
        for i in 0..(PENDING_SHELL_FACTS_CAP * 4) {
            let id = format!("tu-{i}");
            pending.insert(
                id.clone(),
                PendingShellFact {
                    command: "cargo nextest run".to_string(),
                    at_ms: 1_700_000_000_000,
                },
            );
            assert!(pending.take(&id).is_some(), "the pair settled");
        }
        assert!(pending.map.is_empty(), "nothing is still in flight");
        assert!(
            pending.order.len() <= PENDING_SHELL_FACTS_CAP * 2,
            "dead ids are dropped: {}",
            pending.order.len()
        );
    }

    /// Every fact the relay recorded, as `(kind, subject, text)` in id order.
    fn relay_facts(ledger: &crate::session_ledger::SessionLedger) -> Vec<(String, String, String)> {
        ledger.facts_for_test()
    }

    /// The regression pin for [P06]. `cargo nextest run` names no file, so
    /// `declared_ops_for_command` refuses it and it never enters `pending_cmds`
    /// — and it opens no bracket outside a repo. A shell-fact recorder hooked
    /// to either of those maps produces nothing here, which is exactly the
    /// silent hole this test exists to catch: the entire `test_run` source is
    /// commands of this shape.
    #[tokio::test]
    async fn a_test_run_command_no_attribution_map_admits_still_records_both_facts() {
        let ledger = Arc::new(crate::session_ledger::SessionLedger::open_in_memory().unwrap());
        let tool_use = r#"{"type":"tool_use","tool_name":"Bash","tool_use_id":"tu-1","input":{"command":"cd tugrust && cargo nextest run"},"timestamp":1700000000000}"#;
        let tool_result = r#"{"type":"tool_result","tool_use_id":"tu-1","output":"     Summary [  12.5s] 1539 tests run: 1539 passed, 5 skipped","is_error":false}"#;

        drive_relay(ledger.clone(), "tug-1", "/proj", &[tool_use, tool_result]).await;

        let facts = relay_facts(&ledger);
        assert_eq!(facts.len(), 2, "a shell fact and its test_run: {facts:?}");
        assert_eq!(facts[0].0, "shell");
        assert_eq!(facts[0].2, "$ cd tugrust && cargo nextest run → ok");
        assert_eq!(facts[1].0, "test_run");
        assert_eq!(
            facts[1].2,
            "tests: cargo nextest — passed (1539 passed, 0 failed)"
        );
        // No file event: the command names no file, which is the whole point.
        assert!(ledger.file_events_for_session("tug-1").unwrap().is_empty());
    }

    /// The verdict is read from the runner's summary, never from the tool
    /// call's success — a red suite is a perfectly successful Bash call.
    #[tokio::test]
    async fn a_failing_suite_records_a_failed_verdict_beside_a_successful_call() {
        let ledger = Arc::new(crate::session_ledger::SessionLedger::open_in_memory().unwrap());
        let tool_use = r#"{"type":"tool_use","tool_name":"Bash","tool_use_id":"tu-1","input":{"command":"cargo nextest run"},"timestamp":1700000000000}"#;
        let tool_result = r#"{"type":"tool_result","tool_use_id":"tu-1","output":"     Summary [ 0.3s] 10 tests run: 8 passed, 2 failed, 0 skipped","is_error":false}"#;

        drive_relay(ledger.clone(), "tug-1", "/proj", &[tool_use, tool_result]).await;

        let facts = relay_facts(&ledger);
        assert!(facts[0].2.ends_with("→ ok"), "the call itself succeeded");
        assert_eq!(
            facts[1].2,
            "tests: cargo nextest — failed (8 passed, 2 failed)"
        );
    }

    /// A recognized runner is a second fact; anything else is a shell fact
    /// and nothing more.
    #[tokio::test]
    async fn a_build_records_a_shell_fact_and_no_test_run() {
        let ledger = Arc::new(crate::session_ledger::SessionLedger::open_in_memory().unwrap());
        let tool_use = r#"{"type":"tool_use","tool_name":"Bash","tool_use_id":"tu-1","input":{"command":"cargo build"},"timestamp":1700000000000}"#;
        let tool_result = r#"{"type":"tool_result","tool_use_id":"tu-1","output":"    Finished in 3s","is_error":true}"#;

        drive_relay(ledger.clone(), "tug-1", "/proj", &[tool_use, tool_result]).await;

        let facts = relay_facts(&ledger);
        assert_eq!(facts.len(), 1);
        assert_eq!(facts[0].0, "shell");
        assert_eq!(facts[0].2, "$ cargo build → err", "is_error reached `ok`");
    }

    /// A call the gate refused never ran, so there is nothing about the shell
    /// to record — and an `InputValidationError` is the same fact for a second
    /// reason. `is_error` is true here exactly as it is for `cargo build`
    /// above, which is why the wrapper and not the flag is the discriminator
    /// ([P09]).
    #[tokio::test]
    async fn an_input_validation_error_records_no_shell_fact() {
        let ledger = Arc::new(crate::session_ledger::SessionLedger::open_in_memory().unwrap());
        let tool_use = r#"{"type":"tool_use","tool_name":"Bash","tool_use_id":"tu-1","input":{"command":"cargo nextest run"},"timestamp":1700000000000}"#;
        let tool_result = r#"{"type":"tool_result","tool_use_id":"tu-1","output":"<tool_use_error>InputValidationError: Bash failed due to the following issue:\nThe required parameter `command` is missing</tool_use_error>","is_error":true}"#;

        drive_relay(ledger.clone(), "tug-1", "/proj", &[tool_use, tool_result]).await;

        let facts = relay_facts(&ledger);
        assert!(facts.is_empty(), "nothing ran: {facts:?}");
    }

    /// A `just app-test` run is read off the recipe's `VERDICT:` line.
    #[tokio::test]
    async fn an_app_test_verdict_line_records_a_test_run() {
        let ledger = Arc::new(crate::session_ledger::SessionLedger::open_in_memory().unwrap());
        let tool_use = r#"{"type":"tool_use","tool_name":"Bash","tool_use_id":"tu-1","input":{"command":"just app-test at0287.test.ts"},"timestamp":1700000000000}"#;
        let tool_result = r#"{"type":"tool_result","tool_use_id":"tu-1","output":"VERDICT: PASS  (1/1 files green; 7/7 tests passed)","is_error":false}"#;

        drive_relay(ledger.clone(), "tug-1", "/proj", &[tool_use, tool_result]).await;

        let facts = relay_facts(&ledger);
        assert_eq!(facts[1].0, "test_run");
        assert_eq!(
            facts[1].2,
            "tests: just app-test — passed (7 passed, 0 failed)"
        );
    }

    /// The relay re-streams replayed frames on every resume. Back-fill is
    /// desirable — a resumed session's pre-tugcast history becomes facts —
    /// and the dedupe key is what makes it safe to do twice.
    #[tokio::test]
    async fn a_replayed_bash_batch_driven_twice_records_one_shell_fact() {
        let ledger = Arc::new(crate::session_ledger::SessionLedger::open_in_memory().unwrap());
        let batch = r#"{"type":"replay_batch","frames":[{"type":"tool_use","tool_name":"Bash","tool_use_id":"tu-r1","input":{"command":"cargo nextest run"},"timestamp":1753460000000},{"type":"tool_result","tool_use_id":"tu-r1","output":"     Summary [ 1.0s] 3 tests run: 3 passed, 0 skipped","is_error":false}],"ipc_version":2}"#;

        drive_relay(ledger.clone(), "tug-1", "/proj", &[batch]).await;
        assert_eq!(relay_facts(&ledger).len(), 2, "shell + test_run");

        drive_relay(ledger.clone(), "tug-1", "/proj", &[batch]).await;
        let facts = relay_facts(&ledger);
        assert_eq!(facts.len(), 2, "the resume added nothing: {facts:?}");
    }

    /// The failure is read from the marker, not from `is_error` — and the
    /// receipt gate beside it is untouched, so a failed call still mints no
    /// proof rows.
    #[tokio::test]
    async fn a_failed_edit_program_records_an_edit_failed_fact() {
        let ledger = Arc::new(crate::session_ledger::SessionLedger::open_in_memory().unwrap());
        let tool_use = r#"{"type":"tool_use","tool_name":"Bash","tool_use_id":"tu-1","input":{"command":"tugtool file edit"},"timestamp":1700000000000}"#;
        let tool_result = r#"{"type":"tool_result","tool_use_id":"tu-1","output":"error: nothing was written\nTUG-EDIT-ERROR: {\"class\":\"resolve\",\"exit\":3,\"message\":\"stale\",\"ops_resolved\":1,\"ops_total\":3,\"files\":[\"a.rs\"],\"program\":\"file a.rs\\n\"}","is_error":true}"#;

        drive_relay(ledger.clone(), "tug-1", "/proj", &[tool_use, tool_result]).await;

        let facts = relay_facts(&ledger);
        assert_eq!(
            facts.len(),
            2,
            "a shell fact and its edit_failed: {facts:?}"
        );
        assert_eq!(facts[1].0, "edit_failed");
        assert_eq!(
            facts[1].2,
            "edit program failed to resolve: 2 of 3 ops stale in a.rs"
        );
        assert!(
            ledger.file_events_for_session("tug-1").unwrap().is_empty(),
            "a failed run proves nothing about files"
        );
    }

    /// The relay re-streams replayed frames on every resume, and the
    /// per-call key is what keeps one failure one fact.
    #[tokio::test]
    async fn a_replayed_edit_failure_driven_twice_records_one_fact() {
        let ledger = Arc::new(crate::session_ledger::SessionLedger::open_in_memory().unwrap());
        let batch = r#"{"type":"replay_batch","frames":[{"type":"tool_use","tool_name":"Bash","tool_use_id":"tu-r1","input":{"command":"tugedit"},"timestamp":1753460000000},{"type":"tool_result","tool_use_id":"tu-r1","output":"TUG-EDIT-ERROR: {\"class\":\"parse\",\"exit\":2,\"message\":\"2:3: bad op\"}","is_error":true}],"ipc_version":2}"#;

        drive_relay(ledger.clone(), "tug-1", "/proj", &[batch]).await;
        assert_eq!(relay_facts(&ledger).len(), 2, "shell + edit_failed");

        drive_relay(ledger.clone(), "tug-1", "/proj", &[batch]).await;
        let facts = relay_facts(&ledger);
        assert_eq!(facts.len(), 2, "the resume added nothing: {facts:?}");
        assert_eq!(facts[1].2, "edit program failed to parse: 2:3: bad op");
    }

    /// The timid posture, end to end: a marker whose JSON cannot be read
    /// records nothing rather than a failure with invented fields.
    #[tokio::test]
    async fn a_malformed_marker_records_no_edit_failed_fact() {
        let ledger = Arc::new(crate::session_ledger::SessionLedger::open_in_memory().unwrap());
        let tool_use = r#"{"type":"tool_use","tool_name":"Bash","tool_use_id":"tu-1","input":{"command":"tugedit"},"timestamp":1700000000000}"#;
        let tool_result = r#"{"type":"tool_result","tool_use_id":"tu-1","output":"TUG-EDIT-ERROR: {\"class\":","is_error":true}"#;

        drive_relay(ledger.clone(), "tug-1", "/proj", &[tool_use, tool_result]).await;

        let facts = relay_facts(&ledger);
        assert_eq!(facts.len(), 1, "the shell fact alone: {facts:?}");
        assert_eq!(facts[0].0, "shell");
    }

    /// A compaction boundary, live and inside a replay batch, and idempotent
    /// across the resume that re-streams it.
    #[tokio::test]
    async fn a_compaction_boundary_records_once_however_often_it_is_replayed() {
        let ledger = Arc::new(crate::session_ledger::SessionLedger::open_in_memory().unwrap());
        let batch = r#"{"type":"replay_batch","frames":[{"type":"compact_boundary","trigger":"auto","pre_tokens":140000,"timestamp":1753460000000}],"ipc_version":2}"#;

        drive_relay(ledger.clone(), "tug-1", "/proj", &[batch]).await;
        drive_relay(ledger.clone(), "tug-1", "/proj", &[batch]).await;

        let facts = relay_facts(&ledger);
        assert_eq!(facts.len(), 1, "one row across two replays: {facts:?}");
        assert_eq!(facts[0].0, "session.compacted");
        // No `post_tokens` on the wire, so the rendering says what it has.
        assert_eq!(facts[0].2, "context compacted (auto): from 140000 tokens");
    }

    /// The relay's ledger writes — a shell fact, an exact file event, a
    /// compaction fact — driven on real workers under the strict gauge: a
    /// `SessionLedger` lock taken on a worker outside the facade panics the
    /// relay task, so the rows landing is the proof they ran off the worker.
    #[test]
    fn bridge_ledger_paths_never_lock_on_a_worker() {
        use crate::worker_gauge::{strict_test_runtime, violations};

        let rt = strict_test_runtime(2);
        let ledger = Arc::new(crate::session_ledger::SessionLedger::open_in_memory().unwrap());
        let bash_use = r#"{"type":"tool_use","tool_name":"Bash","tool_use_id":"tu-bash","input":{"command":"cargo build"},"timestamp":1700000000000}"#;
        let bash_result = r#"{"type":"tool_result","tool_use_id":"tu-bash","output":"    Finished in 3s","is_error":false}"#;
        let write_use = r#"{"type":"tool_use","tool_name":"Write","tool_use_id":"tu-write","input":{"file_path":"/proj/a.rs","content":"x"}}"#;
        let write_result =
            r#"{"type":"tool_result","tool_use_id":"tu-write","output":"ok","is_error":false}"#;
        let compact = r#"{"type":"compact_boundary","trigger":"auto","pre_tokens":140000,"timestamp":1753460000000}"#;

        let relay_ledger = Arc::clone(&ledger);
        rt.block_on(rt.spawn(async move {
            drive_relay(
                relay_ledger,
                "tug-1",
                "/proj",
                &[bash_use, bash_result, write_use, write_result, compact],
            )
            .await;
        }))
        .expect("the relay never locked the ledger on a worker");

        let kinds: Vec<String> = relay_facts(&ledger).into_iter().map(|f| f.0).collect();
        assert_eq!(kinds, ["shell", "session.compacted"]);
        let rows = ledger.file_events_for_session("tug-1").unwrap();
        assert_eq!(rows.len(), 1, "the Write landed as one exact event");
        assert_eq!(rows[0].file_path, "/proj/a.rs");
        assert_eq!(violations(), 0);
    }

    #[tokio::test]
    async fn attribution_records_one_row_for_write_and_forwards_frames_unchanged() {
        let ledger = Arc::new(crate::session_ledger::SessionLedger::open_in_memory().unwrap());
        let tool_use = r#"{"type":"tool_use","tool_name":"Write","tool_use_id":"tu-1","input":{"file_path":"/proj/a.rs","content":"x"}}"#;
        let tool_result =
            r#"{"type":"tool_result","tool_use_id":"tu-1","output":"ok","is_error":false}"#;

        let forwarded =
            drive_relay(ledger.clone(), "tug-1", "/proj", &[tool_use, tool_result]).await;

        let rows = ledger.file_events_for_session("tug-1").unwrap();
        assert_eq!(rows.len(), 1, "one exact event recorded");
        assert_eq!(rows[0].file_path, "/proj/a.rs");
        assert_eq!(rows[0].tool_name, "Write");
        assert_eq!(rows[0].op, "write");
        assert_eq!(rows[0].origin, "exact");
        assert_eq!(rows[0].project_dir, "/proj");

        // The intercept is side-effect only: each frame is forwarded exactly
        // as the splice path would emit it without attribution.
        assert_eq!(forwarded.len(), 2);
        assert_eq!(
            forwarded[0].payload,
            splice_tug_session_id(tool_use.as_bytes(), "tug-1")
        );
        assert_eq!(
            forwarded[1].payload,
            splice_tug_session_id(tool_result.as_bytes(), "tug-1")
        );
    }

    /// Regression pin for the 2026-07-25 capture blackout, half one:
    /// tugcode's replay path flushes committed-turn content as ONE
    /// `replay_batch` wire line of up to 256 inner frames. The line-oriented
    /// intercept used to match the `tool_use` substring, fail the flat
    /// parse, and silently skip — so the replay backfill (the doctrine's
    /// healing layer for missed live capture) recorded nothing, ever. The
    /// relay must unwrap the envelope and record each inner exact pair with
    /// `origin='replay'` at its historical timestamp.
    #[tokio::test]
    async fn attribution_unwraps_replay_batch_and_backfills_exact_rows() {
        let ledger = Arc::new(crate::session_ledger::SessionLedger::open_in_memory().unwrap());
        let batch = r#"{"type":"replay_batch","frames":[{"type":"assistant_text","text":"editing now"},{"type":"tool_use","tool_name":"Edit","tool_use_id":"tu-b1","input":{"file_path":"/proj/b.rs"},"timestamp":1753460000000},{"type":"tool_result","tool_use_id":"tu-b1","output":"ok","is_error":false,"timestamp":1753460000500}],"ipc_version":2}"#;

        let forwarded = drive_relay(ledger.clone(), "tug-2", "/proj", &[batch]).await;

        let rows = ledger.file_events_for_session("tug-2").unwrap();
        assert_eq!(rows.len(), 1, "batched exact pair backfills one row");
        assert_eq!(rows[0].file_path, "/proj/b.rs");
        assert_eq!(rows[0].op, "edit");
        assert_eq!(rows[0].origin, "replay");
        assert_eq!(
            rows[0].at, 1753460000000,
            "backfilled row keeps the historical frame time"
        );

        // The envelope forwards unchanged — unwrapping is capture-only.
        assert_eq!(forwarded.len(), 1);
        assert_eq!(
            forwarded[0].payload,
            splice_tug_session_id(batch.as_bytes(), "tug-2")
        );
    }

    #[tokio::test]
    async fn replayed_bash_commands_backfill_cmd_rows_at_historical_times() {
        // The fingerprint is gone (G1) but the command text replays, and what
        // it literally named is proof on its own.
        let ledger = Arc::new(crate::session_ledger::SessionLedger::open_in_memory().unwrap());
        let batch = r#"{"type":"replay_batch","frames":[{"type":"tool_use","tool_name":"Bash","tool_use_id":"tu-rm","input":{"command":"rm a.rs"},"timestamp":1753460000000},{"type":"tool_result","tool_use_id":"tu-rm","output":"","is_error":false,"timestamp":1753460000500}],"ipc_version":2}"#;

        drive_relay(ledger.clone(), "tug-replay-rm", "/proj", &[batch]).await;

        let rows = ledger.file_events_for_session("tug-replay-rm").unwrap();
        assert_eq!(rows.len(), 1);
        assert_eq!(rows[0].file_path, "/proj/a.rs");
        assert_eq!(rows[0].op, "deleted");
        assert_eq!(rows[0].origin, "cmd");
        assert_eq!(rows[0].tool_name, "Bash");
        assert_eq!(
            rows[0].at, 1753460000000,
            "a backfilled row keeps its historical frame time"
        );

        // Re-streaming the same batch converges under the PK.
        drive_relay(ledger.clone(), "tug-replay-rm", "/proj", &[batch]).await;
        assert_eq!(
            ledger
                .file_events_for_session("tug-replay-rm")
                .unwrap()
                .len(),
            1,
            "a re-streamed batch does not duplicate"
        );
    }

    #[tokio::test]
    async fn a_replayed_rename_backfills_both_names() {
        let ledger = Arc::new(crate::session_ledger::SessionLedger::open_in_memory().unwrap());
        let batch = r#"{"type":"replay_batch","frames":[{"type":"tool_use","tool_name":"Bash","tool_use_id":"tu-mv","input":{"command":"git mv old.rs new.rs"},"timestamp":1753460000000},{"type":"tool_result","tool_use_id":"tu-mv","output":"","is_error":false,"timestamp":1753460000500}],"ipc_version":2}"#;

        drive_relay(ledger.clone(), "tug-replay-mv", "/proj", &[batch]).await;

        let rows = ledger.file_events_for_session("tug-replay-mv").unwrap();
        let paths: std::collections::HashSet<&str> =
            rows.iter().map(|r| r.file_path.as_str()).collect();
        assert!(paths.contains("/proj/new.rs"));
        assert!(paths.contains("/proj/old.rs"));
        for r in &rows {
            assert_eq!(r.op, "renamed");
            assert_eq!(r.origin, "cmd");
            assert_eq!(r.tool_use_id, "tu-mv", "both names are one operation");
        }
    }

    #[tokio::test]
    async fn a_replayed_restore_backfills_nothing_but_its_siblings_still_mint() {
        // `git checkout <rev> -- <path>` writes the repository's recorded
        // bytes; the session authored none of them. The `git mv` on the same
        // line still names files this session did author.
        let ledger = Arc::new(crate::session_ledger::SessionLedger::open_in_memory().unwrap());
        let batch = r#"{"type":"replay_batch","frames":[{"type":"tool_use","tool_name":"Bash","tool_use_id":"tu-mix","input":{"command":"git mv old.rs new.rs && git checkout 69ed16c -- restored.rs"},"timestamp":1753460000000},{"type":"tool_result","tool_use_id":"tu-mix","output":"","is_error":false,"timestamp":1753460000500}],"ipc_version":2}"#;

        drive_relay(ledger.clone(), "tug-replay-restore", "/proj", &[batch]).await;

        let rows = ledger
            .file_events_for_session("tug-replay-restore")
            .unwrap();
        let paths: std::collections::HashSet<&str> =
            rows.iter().map(|r| r.file_path.as_str()).collect();
        assert_eq!(
            paths,
            ["/proj/new.rs", "/proj/old.rs"].into_iter().collect(),
            "the move's two names mint; the restored path does not"
        );
    }

    #[tokio::test]
    async fn a_failed_replayed_command_backfills_nothing() {
        let ledger = Arc::new(crate::session_ledger::SessionLedger::open_in_memory().unwrap());
        let batch = r#"{"type":"replay_batch","frames":[{"type":"tool_use","tool_name":"Bash","tool_use_id":"tu-bad","input":{"command":"rm a.rs"},"timestamp":1753460000000},{"type":"tool_result","tool_use_id":"tu-bad","output":"No such file","is_error":true,"timestamp":1753460000500}],"ipc_version":2}"#;

        drive_relay(ledger.clone(), "tug-replay-bad", "/proj", &[batch]).await;

        assert!(
            ledger
                .file_events_for_session("tug-replay-bad")
                .unwrap()
                .is_empty(),
            "intent without a successful outcome is not proof"
        );
    }

    #[tokio::test]
    async fn an_unreadable_replayed_command_backfills_nothing() {
        let ledger = Arc::new(crate::session_ledger::SessionLedger::open_in_memory().unwrap());
        let batch = r#"{"type":"replay_batch","frames":[{"type":"tool_use","tool_name":"Bash","tool_use_id":"tu-glob","input":{"command":"rm -rf apptest-*"},"timestamp":1753460000000},{"type":"tool_result","tool_use_id":"tu-glob","output":"","is_error":false,"timestamp":1753460000500}],"ipc_version":2}"#;

        drive_relay(ledger.clone(), "tug-replay-glob", "/proj", &[batch]).await;

        assert!(
            ledger
                .file_events_for_session("tug-replay-glob")
                .unwrap()
                .is_empty(),
            "a glob operand names nothing the grammar can prove"
        );
    }

    /// Regression pin, half two: a `tool_result` whose structured `output`
    /// OBJECT embeds a raw `"type":"tool_use"` member (string payloads
    /// escape their quotes; nested objects do not) used to be routed down
    /// the substring-matched `tool_use` arm, fail the flat parse, and never
    /// resolve — the pending call leaked and the edit went unrecorded. The
    /// parse, not the substring, must decide which arm handles the line.
    #[tokio::test]
    async fn attribution_resolves_tool_result_that_embeds_tool_use_literal() {
        let ledger = Arc::new(crate::session_ledger::SessionLedger::open_in_memory().unwrap());
        let tool_use = r#"{"type":"tool_use","tool_name":"Edit","tool_use_id":"tu-e1","input":{"file_path":"/proj/agent_bridge.rs"}}"#;
        let tool_result = r#"{"type":"tool_result","tool_use_id":"tu-e1","output":{"type":"tool_use","note":"structured echo"},"is_error":false}"#;
        assert!(
            tool_result.contains("\"type\":\"tool_use\""),
            "fixture embeds the raw literal the pre-filter matches on"
        );

        drive_relay(ledger.clone(), "tug-3", "/proj", &[tool_use, tool_result]).await;

        let rows = ledger.file_events_for_session("tug-3").unwrap();
        assert_eq!(
            rows.len(),
            1,
            "embedded literal does not derail the resolve"
        );
        assert_eq!(rows[0].file_path, "/proj/agent_bridge.rs");
        assert_eq!(rows[0].origin, "exact");
    }

    #[tokio::test]
    async fn attribution_drops_errored_tool_result() {
        let ledger = Arc::new(crate::session_ledger::SessionLedger::open_in_memory().unwrap());
        let tool_use = r#"{"type":"tool_use","tool_name":"Edit","tool_use_id":"tu-1","input":{"file_path":"/proj/a.rs"}}"#;
        let errored = r#"{"type":"tool_result","tool_use_id":"tu-1","output":"old_string not found","is_error":true}"#;

        let forwarded = drive_relay(ledger.clone(), "tug-1", "/proj", &[tool_use, errored]).await;

        assert!(
            ledger.file_events_for_session("tug-1").unwrap().is_empty(),
            "an errored exact call records nothing"
        );
        // Still forwarded byte-for-byte (post-splice).
        assert_eq!(forwarded.len(), 2);
        assert_eq!(
            forwarded[1].payload,
            splice_tug_session_id(errored.as_bytes(), "tug-1")
        );
    }

    #[tokio::test]
    async fn attribution_ignores_bash_in_this_step() {
        // Bash is bracketed in the next step; the exact intercept must not
        // record anything for it (no file_path on the input, no exact op).
        let ledger = Arc::new(crate::session_ledger::SessionLedger::open_in_memory().unwrap());
        let tool_use = r#"{"type":"tool_use","tool_name":"Bash","tool_use_id":"tu-1","input":{"command":"sed -i s/a/b/ x"}}"#;
        let tool_result =
            r#"{"type":"tool_result","tool_use_id":"tu-1","output":"","is_error":false}"#;

        drive_relay(ledger.clone(), "tug-1", "/proj", &[tool_use, tool_result]).await;

        assert!(ledger.file_events_for_session("tug-1").unwrap().is_empty());
    }

    #[tokio::test]
    async fn attribution_replay_backfills_historical_time_idempotently() {
        // Replay-bracketed frames (between replay_started / replay_complete)
        // carry `timestamp` and backfill rows with `origin='replay'` at that
        // historical `at`. Replaying the same history twice leaves the row
        // count and the row unchanged (PK upsert, #replay-idempotency).
        let ledger = Arc::new(crate::session_ledger::SessionLedger::open_in_memory().unwrap());
        let replay_started = r#"{"type":"replay_started"}"#;
        let tool_use = r#"{"type":"tool_use","tool_name":"Write","tool_use_id":"tu-1","input":{"file_path":"/proj/a.rs"},"timestamp":1700000000123}"#;
        let tool_result = r#"{"type":"tool_result","tool_use_id":"tu-1","output":"ok","is_error":false,"timestamp":1700000000456}"#;
        let replay_complete = r#"{"type":"replay_complete"}"#;
        let script = &[replay_started, tool_use, tool_result, replay_complete];

        drive_relay(ledger.clone(), "tug-1", "/proj", script).await;
        let after_first = ledger.file_events_for_session("tug-1").unwrap();
        assert_eq!(after_first.len(), 1);
        assert_eq!(after_first[0].origin, "replay");
        assert_eq!(
            after_first[0].at, 1_700_000_000_123,
            "replay row keeps the tool_use timestamp as `at`"
        );

        // Resume again: same history re-streamed, no new/changed rows.
        drive_relay(ledger.clone(), "tug-1", "/proj", script).await;
        let after_second = ledger.file_events_for_session("tug-1").unwrap();
        assert_eq!(after_second, after_first, "replay is idempotent");
    }

    #[tokio::test]
    async fn a_receipt_in_the_output_mints_rows_without_any_delta() {
        // The glob path: the verb expanded what the grammar refused and says
        // which files it touched. No bracket, no fingerprint — the receipt is
        // the evidence.
        let ledger = Arc::new(crate::session_ledger::SessionLedger::open_in_memory().unwrap());
        let receipt = r#"TUG-FILE-RECEIPT: {\"ops\":[{\"op\":\"deleted\",\"path\":\"/proj/gone.rs\"},{\"op\":\"renamed\",\"path\":\"/proj/new.rs\",\"orig_path\":\"/proj/old.rs\"}]}"#;
        let tool_use = r#"{"type":"tool_use","tool_name":"Bash","tool_use_id":"tu-verb","input":{"command":"tugtool file rm 'x*'"}}"#;
        let tool_result = format!(
            r#"{{"type":"tool_result","tool_use_id":"tu-verb","output":"{receipt}","is_error":false}}"#
        );

        drive_relay(
            ledger.clone(),
            "tug-receipt",
            "/proj",
            &[tool_use, &tool_result],
        )
        .await;

        let rows = ledger.file_events_for_session("tug-receipt").unwrap();
        let by_path: std::collections::HashMap<&str, (&str, &str)> = rows
            .iter()
            .map(|r| (r.file_path.as_str(), (r.op.as_str(), r.origin.as_str())))
            .collect();
        assert_eq!(by_path.get("/proj/gone.rs"), Some(&("deleted", "cmd")));
        assert_eq!(by_path.get("/proj/new.rs"), Some(&("renamed", "cmd")));
        assert_eq!(
            by_path.get("/proj/old.rs"),
            Some(&("renamed", "cmd")),
            "a receipt rename names both ends"
        );
        assert!(rows.iter().all(|r| r.tool_use_id == "tu-verb"));
    }

    #[tokio::test]
    async fn a_receipt_on_a_failed_result_mints_nothing() {
        let ledger = Arc::new(crate::session_ledger::SessionLedger::open_in_memory().unwrap());
        let receipt =
            r#"TUG-FILE-RECEIPT: {\"ops\":[{\"op\":\"deleted\",\"path\":\"/proj/gone.rs\"}]}"#;
        let tool_use = r#"{"type":"tool_use","tool_name":"Bash","tool_use_id":"tu-fail","input":{"command":"tugtool file rm 'x*'"}}"#;
        let tool_result = format!(
            r#"{{"type":"tool_result","tool_use_id":"tu-fail","output":"{receipt}","is_error":true}}"#
        );

        drive_relay(
            ledger.clone(),
            "tug-receipt-fail",
            "/proj",
            &[tool_use, &tool_result],
        )
        .await;

        assert!(
            ledger
                .file_events_for_session("tug-receipt-fail")
                .unwrap()
                .is_empty()
        );
    }

    #[tokio::test]
    async fn a_malformed_receipt_mints_nothing() {
        let ledger = Arc::new(crate::session_ledger::SessionLedger::open_in_memory().unwrap());
        let tool_use = r#"{"type":"tool_use","tool_name":"Bash","tool_use_id":"tu-bad","input":{"command":"tugtool file rm 'x*'"}}"#;
        let tool_result = r#"{"type":"tool_result","tool_use_id":"tu-bad","output":"TUG-FILE-RECEIPT: {not json","is_error":false}"#;

        drive_relay(
            ledger.clone(),
            "tug-receipt-bad",
            "/proj",
            &[tool_use, tool_result],
        )
        .await;

        assert!(
            ledger
                .file_events_for_session("tug-receipt-bad")
                .unwrap()
                .is_empty(),
            "a receipt that cannot be read attributes nothing (and warns)"
        );
    }

    #[tokio::test]
    async fn a_flat_replayed_bash_frame_backfills_a_cmd_row() {
        // The same backfill on the unbatched replay path: frames arriving one
        // per line inside a replay bracket, where no Bash bracket ever opens.
        let ledger = Arc::new(crate::session_ledger::SessionLedger::open_in_memory().unwrap());
        let script = &[
            r#"{"type":"replay_started"}"#,
            r#"{"type":"tool_use","tool_name":"Bash","tool_use_id":"tu-rm","input":{"command":"rm doomed.rs"},"timestamp":1700000000123}"#,
            r#"{"type":"tool_result","tool_use_id":"tu-rm","output":"","is_error":false,"timestamp":1700000000456}"#,
            r#"{"type":"replay_complete"}"#,
        ];

        drive_relay(ledger.clone(), "tug-flat", "/proj", script).await;

        let rows = ledger.file_events_for_session("tug-flat").unwrap();
        assert_eq!(rows.len(), 1);
        assert_eq!(rows[0].file_path, "/proj/doomed.rs");
        assert_eq!(rows[0].origin, "cmd");
        assert_eq!(rows[0].op, "deleted");
        assert_eq!(rows[0].at, 1_700_000_000_123);
    }

    #[tokio::test]
    async fn attribution_records_subagent_parent_id() {
        let ledger = Arc::new(crate::session_ledger::SessionLedger::open_in_memory().unwrap());
        let tool_use = r#"{"type":"tool_use","tool_name":"Write","tool_use_id":"tu-child","input":{"file_path":"/proj/sub.rs"},"parent_tool_use_id":"agent-1"}"#;
        let tool_result =
            r#"{"type":"tool_result","tool_use_id":"tu-child","output":"ok","is_error":false}"#;

        drive_relay(ledger.clone(), "tug-1", "/proj", &[tool_use, tool_result]).await;

        let rows = ledger.file_events_for_session("tug-1").unwrap();
        assert_eq!(rows.len(), 1);
        assert_eq!(rows[0].parent_tool_use_id.as_deref(), Some("agent-1"));
    }

    #[tokio::test]
    async fn attribution_pending_map_survives_turn_boundary() {
        // A background agent's child tool_use can arrive before a
        // turn_complete with its tool_result after (subagent-tail
        // re-emission). The pending map is NOT cleared on turn_complete, so
        // the straddling pair still records.
        let ledger = Arc::new(crate::session_ledger::SessionLedger::open_in_memory().unwrap());
        let tool_use = r#"{"type":"tool_use","tool_name":"Write","tool_use_id":"tu-1","input":{"file_path":"/proj/a.rs"},"parent_tool_use_id":"agent-1"}"#;
        let turn_complete = r#"{"type":"turn_complete","msg_id":"m1"}"#;
        let tool_result =
            r#"{"type":"tool_result","tool_use_id":"tu-1","output":"ok","is_error":false}"#;

        drive_relay(
            ledger.clone(),
            "tug-1",
            "/proj",
            &[tool_use, turn_complete, tool_result],
        )
        .await;

        assert_eq!(
            ledger.file_events_for_session("tug-1").unwrap().len(),
            1,
            "the tool_use/tool_result pair straddling turn_complete still records"
        );
    }

    /// A real git repo with one committed file, so a bracket's pre-snapshot
    /// starts from a clean tree.
    fn init_bracket_repo() -> tempfile::TempDir {
        let repo = tempfile::tempdir().expect("tempdir");
        let root = repo.path().to_path_buf();
        let fixture = tugcore::test_fixtures::git::GitFixture::init(&root);
        let git = |args: &[&str]| {
            fixture.git(args);
        };
        std::fs::write(root.join("a.txt"), "one\n").unwrap();
        git(&["add", "a.txt"]);
        git(&["commit", "-q", "-m", "init"]);
        repo
    }

    /// Wait for the relay to forward the frame `matches` picks out.
    ///
    /// The relay forwards a line only once it has finished with it: a Bash
    /// `tool_use` after its pre-snapshot, a `tool_result` or `turn_complete`
    /// after its delta rows are recorded. So the forward is the signal a
    /// bracket test waits on; a fixed sleep loses to a slow `git status` on a
    /// loaded machine, and the "command" then runs before the snapshot.
    async fn await_forwarded(
        merger_rx: &mut mpsc::Receiver<Frame>,
        matches: impl Fn(&serde_json::Value) -> bool,
    ) {
        loop {
            let frame = merger_rx
                .recv()
                .await
                .expect("the relay ended before forwarding the awaited frame");
            if serde_json::from_slice(&frame.payload).is_ok_and(|value| matches(&value)) {
                return;
            }
        }
    }

    /// Wait for one tool frame of `kind` to be forwarded.
    async fn await_tool_frame(
        merger_rx: &mut mpsc::Receiver<Frame>,
        kind: &str,
        tool_use_id: &str,
    ) {
        await_forwarded(merger_rx, |value| {
            value["type"] == kind && value["tool_use_id"] == tool_use_id
        })
        .await;
    }

    /// Wait for the turn bracket a sent `user_message` opens. Its pre-snapshot
    /// is taken right after the message reaches the child's stdin and before
    /// the relay reads another line, so a marker line written once the message
    /// has arrived is forwarded only when the snapshot has landed.
    async fn await_turn_bracket(
        child_stdin: tokio::io::DuplexStream,
        feed_w: &mut tokio::io::DuplexStream,
        merger_rx: &mut mpsc::Receiver<Frame>,
    ) -> tokio::io::Lines<BufReader<tokio::io::DuplexStream>> {
        use tokio::io::AsyncWriteExt;

        let mut stdin_lines = BufReader::new(child_stdin).lines();
        loop {
            let line = stdin_lines
                .next_line()
                .await
                .unwrap()
                .expect("the relay ended before forwarding the user message");
            if line.contains("\"user_message\"") {
                break;
            }
        }
        feed_w
            .write_all(b"{\"type\":\"test_marker\"}\n")
            .await
            .unwrap();
        await_forwarded(merger_rx, |value| value["type"] == "test_marker").await;
        // Handed back so the child's stdin stays open for the caller.
        stdin_lines
    }

    /// Drive one real Bash bracket through the relay: the `tool_use` frame
    /// opens it, `mutate` performs what the command would have done to the real
    /// repo, and the `tool_result` frame closes it. Returns every row the
    /// session recorded.
    async fn bash_bracket_rows(
        root: &Path,
        session: &str,
        command: &str,
        mutate: impl FnOnce(),
    ) -> Vec<crate::session_ledger::FileEventRow> {
        let ledger = bash_bracket_ledger(root, session, command, mutate).await;
        ledger.file_events_for_session(session).unwrap()
    }

    /// The same bracket, handing back the whole ledger — for the cases that
    /// need to read a row's spans, not just the row.
    async fn bash_bracket_ledger(
        root: &Path,
        session: &str,
        command: &str,
        mutate: impl FnOnce(),
    ) -> Arc<crate::session_ledger::SessionLedger> {
        use crate::feeds::agent_supervisor::NoopSessionsRecorder;
        use crate::feeds::workspace_registry::WorkspaceKey;
        use tokio::io::AsyncWriteExt;

        let ledger = Arc::new(crate::session_ledger::SessionLedger::open_in_memory().unwrap());
        let project_dir = root.to_str().unwrap().to_string();
        let tug_session_id = TugSessionId::new(session.to_string());
        let ledger_entry = Arc::new(Mutex::new(
            crate::feeds::agent_supervisor::LedgerEntry::new(
                tug_session_id.clone(),
                WorkspaceKey::from_test_str("ws-test"),
                PathBuf::from(&project_dir),
                SessionMode::New,
                CrashBudget::new(3, Duration::from_secs(60)),
            ),
        ));
        let (_input_tx, mut input_rx) = mpsc::channel::<Frame>(16);
        let (merger_tx, mut merger_rx) = mpsc::channel::<Frame>(256);
        let (state_tx, _state_rx) = broadcast::channel::<Frame>(64);
        let cancel = CancellationToken::new();
        let (relay_stdin_w, _tugcode_stdin_r) = tokio::io::duplex(64 * 1024);
        let (relay_stdout_r, mut feed_w) = tokio::io::duplex(256 * 1024);
        let reader: Box<dyn AsyncRead + Send + Unpin> = Box::new(relay_stdout_r);
        let lines = BufReader::new(reader).lines();

        let ledger_for_relay = ledger.clone();
        let relay = tokio::spawn(async move {
            let recorder: Arc<dyn SessionsRecorder> = Arc::new(NoopSessionsRecorder);
            relay_session_io(
                &tug_session_id,
                &ledger_entry,
                &mut input_rx,
                &merger_tx,
                &state_tx,
                None,
                Box::new(relay_stdin_w),
                lines,
                &project_dir,
                &recorder,
                Some(&crate::ledger_handle::LedgerHandle::new(Arc::clone(
                    &ledger_for_relay,
                ))),
                &crate::feeds::changeset::ChangesetBumper::disconnected(),
                &cancel,
            )
            .await
        });

        feed_w
            .write_all(b"{\"type\":\"protocol_ack\"}\n")
            .await
            .unwrap();
        let use_frame = serde_json::json!({
            "type": "tool_use",
            "tool_name": "Bash",
            "tool_use_id": "tu-b",
            "input": { "command": command },
        });
        feed_w
            .write_all(format!("{use_frame}\n").as_bytes())
            .await
            .unwrap();
        // Let the pre-snapshot land before the command's effect.
        await_tool_frame(&mut merger_rx, "tool_use", "tu-b").await;
        mutate();
        feed_w
            .write_all(
                b"{\"type\":\"tool_result\",\"tool_use_id\":\"tu-b\",\"output\":\"\",\"is_error\":false}\n",
            )
            .await
            .unwrap();
        await_tool_frame(&mut merger_rx, "tool_result", "tu-b").await;
        drop(feed_w);
        let _ = relay.await.expect("relay task");
        ledger
    }

    #[tokio::test]
    async fn a_literal_rm_is_proof_and_a_glob_rm_is_only_a_hint() {
        let repo = init_bracket_repo();
        let root = repo.path().to_path_buf();
        std::fs::write(root.join("doomed.txt"), "bye\n").unwrap();

        let target = root.join("doomed.txt");
        let rows = bash_bracket_rows(&root, "tug-rm", "rm doomed.txt", move || {
            std::fs::remove_file(&target).unwrap();
        })
        .await;
        let row = rows
            .iter()
            .find(|r| r.file_path == "doomed.txt")
            .expect("the removed path is recorded");
        assert_eq!(row.origin, "cmd", "the command named the file: proof");
        assert_eq!(row.op, "deleted");
        assert_eq!(row.tool_name, "Bash");

        // The same deletion through a glob is unreadable, so it stays a hint.
        std::fs::write(root.join("doomed.txt"), "bye again\n").unwrap();
        let target = root.join("doomed.txt");
        let rows = bash_bracket_rows(&root, "tug-glob", "rm doomed.*", move || {
            std::fs::remove_file(&target).unwrap();
        })
        .await;
        let row = rows
            .iter()
            .find(|r| r.file_path == "doomed.txt")
            .expect("the removed path is still recorded");
        assert_eq!(row.origin, "bash", "a glob operand proves nothing");
    }

    /// Spans a session recorded for one repo-relative path, as `(kind,
    /// anchor)` pairs.
    fn spans_for(
        ledger: &crate::session_ledger::SessionLedger,
        root: &Path,
        path: &str,
    ) -> Vec<(String, String)> {
        ledger
            .file_event_spans_for_paths(root.to_str().unwrap(), &[path.to_owned()])
            .unwrap()
            .into_iter()
            .map(|row| (row.span.kind, row.span.anchor))
            .collect()
    }

    #[tokio::test]
    async fn a_promoted_row_records_the_hunks_it_claims_authorship_over() {
        // A promotion asserts this session wrote what is in the file. What it
        // is asserting over is the path's working diff at close, and its hunk
        // ids are what a later read can find gone.
        let repo = init_bracket_repo();
        let root = repo.path().to_path_buf();
        let named = root.join("a.txt");
        let unnamed = root.join("b.txt");
        let ledger = bash_bracket_ledger(
            &root,
            "tug-spans",
            "sed -i '' 's/one/two/' a.txt",
            move || {
                std::fs::write(&named, "two\n").unwrap();
                std::fs::write(&unnamed, "hand-saved\n").unwrap();
            },
        )
        .await;

        let rows = ledger.file_events_for_session("tug-spans").unwrap();
        let promoted = rows
            .iter()
            .find(|r| r.file_path == "a.txt")
            .expect("the named path is recorded");
        assert_eq!(promoted.origin, "cmd");

        let spans = spans_for(&ledger, &root, "a.txt");
        assert!(!spans.is_empty(), "a promoted row carries evidence");
        // The ids name the file's real hunks — the same identity the readers
        // key contention on.
        let live_ids: std::collections::HashSet<String> =
            tugchanges_core::file_hunks(&root, "a.txt")
                .unwrap()
                .into_iter()
                .map(|h| h.id)
                .collect();
        for (kind, anchor) in &spans {
            assert_eq!(kind, "hunk");
            let tugchanges_core::Anchor::Hunk { id } =
                tugchanges_core::Anchor::from_span(kind, anchor)
            else {
                panic!("a promoted row's evidence is hunk-kind");
            };
            assert!(
                live_ids.contains(&id),
                "{id} is not a hunk the file actually has: {live_ids:?}"
            );
        }

        // A bracket hint asserts nothing, so it records nothing to falsify.
        assert!(spans_for(&ledger, &root, "b.txt").is_empty());
    }

    #[tokio::test]
    async fn a_promoted_row_on_a_created_file_records_no_evidence() {
        // An untracked file has no tracked diff to read ids from, and ids
        // minted from a synthesized one would be unreproducible by either
        // read side. It records span-less, the unfalsifiable floor.
        let repo = init_bracket_repo();
        let root = repo.path().to_path_buf();
        let fresh = root.join("fresh.txt");
        let ledger = bash_bracket_ledger(&root, "tug-fresh", "echo hi > fresh.txt", move || {
            std::fs::write(&fresh, "hi\n").unwrap();
        })
        .await;

        let rows = ledger.file_events_for_session("tug-fresh").unwrap();
        let row = rows
            .iter()
            .find(|r| r.file_path == "fresh.txt")
            .expect("the created path is recorded");
        assert_eq!(row.origin, "cmd");
        assert!(spans_for(&ledger, &root, "fresh.txt").is_empty());
    }

    #[tokio::test]
    async fn promoted_ids_place_against_the_sync_engines_spelling() {
        // The whole payoff rests on this: the writer mints ids through the
        // async diff spelling (`fetch_git_diff` + `parse_hunks`) while the
        // sync engine reads them through `file_hunks`
        // (`std::process::Command`). Both carry HUNK_DIFF_FLAGS by contract,
        // but this is the first writer to depend on it, so pin it.
        let repo = init_bracket_repo();
        let root = repo.path().to_path_buf();
        let named = root.join("a.txt");
        let ledger = bash_bracket_ledger(
            &root,
            "tug-agree",
            "sed -i '' 's/one/rewritten/' a.txt",
            move || {
                std::fs::write(&named, "rewritten\n").unwrap();
            },
        )
        .await;

        let written: Vec<tugchanges_core::Anchor> = spans_for(&ledger, &root, "a.txt")
            .iter()
            .map(|(kind, anchor)| tugchanges_core::Anchor::from_span(kind, anchor))
            .collect();
        assert!(!written.is_empty());
        let hunks = tugchanges_core::file_hunks(&root, "a.txt").unwrap();
        let verdict = tugchanges_core::classify_contention(
            &hunks,
            &[tugchanges_core::OwnerAnchors {
                session: "tug-agree".to_owned(),
                anchors: written,
                live: true,
            }],
            None,
        );
        assert_eq!(
            verdict.hunks_of("tug-agree", &hunks),
            hunks.iter().map(|h| h.id.clone()).collect::<Vec<_>>(),
            "evidence written by one spelling places under the other"
        );
    }

    #[tokio::test]
    async fn a_hand_save_the_command_never_named_stays_correlation() {
        let repo = init_bracket_repo();
        let root = repo.path().to_path_buf();
        let named = root.join("named.txt");
        let unnamed = root.join("a.txt");
        let rows = bash_bracket_rows(&root, "tug-mixed", "echo hi > named.txt", move || {
            std::fs::write(&named, "hi\n").unwrap();
            // The user saves their own file while the command runs.
            std::fs::write(&unnamed, "one\nhand-edited\n").unwrap();
        })
        .await;
        let by_path: std::collections::HashMap<&str, &str> = rows
            .iter()
            .map(|r| (r.file_path.as_str(), r.origin.as_str()))
            .collect();
        assert_eq!(by_path.get("named.txt"), Some(&"cmd"));
        assert_eq!(
            by_path.get("a.txt"),
            Some(&"bash"),
            "a file the command never named can never be proved by the delta"
        );
    }

    #[tokio::test]
    async fn a_recursive_rm_proves_every_file_beneath_the_named_directory() {
        let repo = init_bracket_repo();
        let root = repo.path().to_path_buf();
        std::fs::create_dir_all(root.join("out/nested")).unwrap();
        std::fs::write(root.join("out/one.txt"), "1\n").unwrap();
        std::fs::write(root.join("out/nested/two.txt"), "2\n").unwrap();

        let dir = root.join("out");
        let rows = bash_bracket_rows(&root, "tug-rmr", "rm -rf out", move || {
            std::fs::remove_dir_all(&dir).unwrap();
        })
        .await;
        let by_path: std::collections::HashMap<&str, &str> = rows
            .iter()
            .map(|r| (r.file_path.as_str(), r.origin.as_str()))
            .collect();
        assert_eq!(by_path.get("out/one.txt"), Some(&"cmd"));
        assert_eq!(by_path.get("out/nested/two.txt"), Some(&"cmd"));
    }

    #[tokio::test]
    async fn a_git_mv_records_both_names_under_one_tool_use_id() {
        let repo = init_bracket_repo();
        let root = repo.path().to_path_buf();
        let moved_root = root.clone();
        let rows = bash_bracket_rows(&root, "tug-mv", "git mv a.txt b.txt", move || {
            assert!(
                tugcore::test_fixtures::git::command()
                    .args(["mv", "a.txt", "b.txt"])
                    .current_dir(&moved_root)
                    .output()
                    .expect("git mv")
                    .status
                    .success()
            );
        })
        .await;
        let by_path: std::collections::HashMap<&str, (&str, &str)> = rows
            .iter()
            .map(|r| (r.file_path.as_str(), (r.op.as_str(), r.origin.as_str())))
            .collect();
        assert_eq!(
            by_path.get("b.txt"),
            Some(&("renamed", "cmd")),
            "the destination is proved by the parse and the delta"
        );
        assert_eq!(
            by_path.get("a.txt"),
            Some(&("renamed", "cmd")),
            "the takeoff row is synthesized from the parse — the old name left the dirty set"
        );
        assert!(
            rows.iter().all(|r| r.tool_use_id == "tu-b"),
            "both names are one operation"
        );
    }

    #[tokio::test]
    async fn a_declared_path_spelled_through_an_alt_root_still_joins() {
        // The bracket's delta keys are canonical while the command's operands are
        // spelled through an alias — exactly the drift the canonical join at the
        // intersection exists to absorb.
        //
        // The alias is built here rather than inherited from the platform. On
        // macOS the tempdir root (`/var/...`) is already a symlink to
        // `/private/var/...` and supplies the drift for free, but on Linux
        // `/tmp` is a real directory, so leaning on the tempdir made this test
        // abort on its own precondition off-macOS.
        let repo = init_bracket_repo();
        let real_root = std::fs::canonicalize(repo.path()).unwrap();
        let alias_home = tempfile::tempdir().expect("tempdir");
        let root = alias_home.path().join("alias");
        std::os::unix::fs::symlink(&real_root, &root).unwrap();
        assert_ne!(
            std::fs::canonicalize(&root).unwrap(),
            root,
            "the aliased spelling must differ from the canonical one"
        );
        std::fs::write(root.join("aliased.txt"), "x\n").unwrap();
        let absolute = root.join("aliased.txt");
        let command = format!("rm {}", absolute.display());
        let target = absolute.clone();
        let rows = bash_bracket_rows(&root, "tug-alt", &command, move || {
            std::fs::remove_file(&target).unwrap();
        })
        .await;
        let row = rows
            .iter()
            .find(|r| r.file_path == "aliased.txt")
            .expect("the removed path is recorded");
        assert_eq!(row.origin, "cmd");
    }

    #[tokio::test]
    async fn git_rm_cached_records_one_sane_row() {
        // `--cached` leaves the file on disk but drops the index entry, so
        // porcelain reports the path twice (`1 D.` and `? path`) — last wins.
        let repo = init_bracket_repo();
        let root = repo.path().to_path_buf();
        let cached_root = root.clone();
        let rows = bash_bracket_rows(&root, "tug-cached", "git rm --cached a.txt", move || {
            assert!(
                tugcore::test_fixtures::git::command()
                    .args(["rm", "-q", "--cached", "a.txt"])
                    .current_dir(&cached_root)
                    .output()
                    .expect("git rm")
                    .status
                    .success()
            );
        })
        .await;
        let for_path: Vec<_> = rows.iter().filter(|r| r.file_path == "a.txt").collect();
        assert_eq!(for_path.len(), 1, "one row per path per call");
        assert_eq!(for_path[0].origin, "cmd");
    }

    #[tokio::test]
    async fn attribution_brackets_a_real_bash_edit_end_to_end() {
        use crate::feeds::agent_supervisor::NoopSessionsRecorder;
        use crate::feeds::workspace_registry::WorkspaceKey;
        use tokio::io::AsyncWriteExt;

        // Real git repo with a committed file (clean pre-snapshot).
        let repo = tempfile::tempdir().expect("tempdir");
        let root = repo.path().to_path_buf();
        let fixture = tugcore::test_fixtures::git::GitFixture::init(&root);
        let git = |args: &[&str]| {
            fixture.git(args);
        };
        std::fs::write(root.join("a.txt"), "one\n").unwrap();
        git(&["add", "a.txt"]);
        git(&["commit", "-q", "-m", "init"]);

        let ledger = Arc::new(crate::session_ledger::SessionLedger::open_in_memory().unwrap());
        let project_dir = root.to_str().unwrap().to_string();

        // Hand-driven relay so the file can be mutated *between* the Bash
        // tool_use (pre-snapshot) and its tool_result (post-snapshot) — the
        // real bracket window.
        let tug_session_id = TugSessionId::new("tug-bash".to_string());
        let ledger_entry = Arc::new(Mutex::new(
            crate::feeds::agent_supervisor::LedgerEntry::new(
                tug_session_id.clone(),
                WorkspaceKey::from_test_str("ws-test"),
                PathBuf::from(&project_dir),
                SessionMode::New,
                CrashBudget::new(3, Duration::from_secs(60)),
            ),
        ));
        let (_input_tx, mut input_rx) = mpsc::channel::<Frame>(16);
        let (merger_tx, mut merger_rx) = mpsc::channel::<Frame>(256);
        let (state_tx, _state_rx) = broadcast::channel::<Frame>(64);
        let cancel = CancellationToken::new();
        let (relay_stdin_w, _tugcode_stdin_r) = tokio::io::duplex(64 * 1024);
        let (relay_stdout_r, mut feed_w) = tokio::io::duplex(256 * 1024);
        let reader: Box<dyn AsyncRead + Send + Unpin> = Box::new(relay_stdout_r);
        let lines = BufReader::new(reader).lines();

        let ledger_for_relay = ledger.clone();
        let relay = tokio::spawn(async move {
            let recorder: Arc<dyn SessionsRecorder> = Arc::new(NoopSessionsRecorder);
            relay_session_io(
                &tug_session_id,
                &ledger_entry,
                &mut input_rx,
                &merger_tx,
                &state_tx,
                None,
                Box::new(relay_stdin_w),
                lines,
                &project_dir,
                &recorder,
                Some(&crate::ledger_handle::LedgerHandle::new(Arc::clone(
                    &ledger_for_relay,
                ))),
                &crate::feeds::changeset::ChangesetBumper::disconnected(),
                &cancel,
            )
            .await
        });

        // Handshake + Bash tool_use → relay takes the (clean) pre-snapshot.
        feed_w
            .write_all(b"{\"type\":\"protocol_ack\"}\n")
            .await
            .unwrap();
        feed_w
            .write_all(b"{\"type\":\"tool_use\",\"tool_name\":\"Bash\",\"tool_use_id\":\"tu-b\",\"input\":{\"command\":\"echo two >> a.txt\"}}\n")
            .await
            .unwrap();
        // Let the pre-snapshot land before the "command" mutates the tree.
        await_tool_frame(&mut merger_rx, "tool_use", "tu-b").await;
        std::fs::write(root.join("a.txt"), "one\ntwo\n").unwrap();
        std::fs::write(root.join("c.txt"), "created\n").unwrap();
        // tool_result closes the bracket → post-snapshot + delta rows.
        feed_w
            .write_all(b"{\"type\":\"tool_result\",\"tool_use_id\":\"tu-b\",\"output\":\"\",\"is_error\":false}\n")
            .await
            .unwrap();
        // Give the close path time to record before EOF ends the relay.
        await_tool_frame(&mut merger_rx, "tool_result", "tu-b").await;
        drop(feed_w);
        let _ = relay.await.expect("relay task");

        let rows = ledger.file_events_for_session("tug-bash").unwrap();
        let by_path: std::collections::HashMap<String, String> = rows
            .iter()
            .map(|r| (r.file_path.clone(), r.op.clone()))
            .collect();
        // file_path is stored repo-relative at capture time.
        assert_eq!(
            by_path.get("a.txt"),
            Some(&"modified".to_owned()),
            "the Bash-edited tracked file is attributed"
        );
        assert_eq!(
            by_path.get("c.txt"),
            Some(&"created".to_owned()),
            "the Bash-created file is attributed"
        );
        let by_origin: std::collections::HashMap<String, String> = rows
            .iter()
            .map(|r| (r.file_path.clone(), r.origin.clone()))
            .collect();
        // The command's redirect names a.txt, and the delta confirms it moved:
        // named AND observed is proof.
        assert_eq!(by_origin.get("a.txt"), Some(&"cmd".to_owned()));
        // c.txt only moved during the window — correlation, a hint at most.
        assert_eq!(by_origin.get("c.txt"), Some(&"bash".to_owned()));
        for r in &rows {
            assert_eq!(r.tool_name, "Bash");
            assert!(!r.ambiguous);
        }
    }

    /// The regression: a `tugtool file`/`tugedit` edit to a file in the
    /// session's own live tree. The command is opaque to the grammar, so the
    /// bracket delta sees the file move and would attribute it a weak `bash`
    /// hint — but the result carries a receipt naming that same file. Both
    /// name the same `(session, tool_use_id, file_path)` key, and the insert
    /// is `ON CONFLICT DO NOTHING`, so the row belongs to whichever origin is
    /// written first. Proof must win: the receipt is read before the bracket,
    /// so the row is `cmd`, not `bash`. Before the fix it was `bash`, and the
    /// file read as UNATTRIBUTED with the receipt silently discarded.
    #[tokio::test]
    async fn a_receipt_beats_the_bracket_hint_for_the_same_file() {
        use crate::feeds::agent_supervisor::NoopSessionsRecorder;
        use crate::feeds::workspace_registry::WorkspaceKey;
        use tokio::io::AsyncWriteExt;

        let repo = tempfile::tempdir().expect("tempdir");
        let root = repo.path().to_path_buf();
        let fixture = tugcore::test_fixtures::git::GitFixture::init(&root);
        let git = |args: &[&str]| {
            fixture.git(args);
        };
        std::fs::write(root.join("a.txt"), "one\n").unwrap();
        git(&["add", "a.txt"]);
        git(&["commit", "-q", "-m", "init"]);

        let ledger = Arc::new(crate::session_ledger::SessionLedger::open_in_memory().unwrap());
        let project_dir = root.to_str().unwrap().to_string();
        let abs_a = root.join("a.txt");
        let abs_a = abs_a.to_str().unwrap().to_string();

        let tug_session_id = TugSessionId::new("tug-receipt".to_string());
        let ledger_entry = Arc::new(Mutex::new(
            crate::feeds::agent_supervisor::LedgerEntry::new(
                tug_session_id.clone(),
                WorkspaceKey::from_test_str("ws-test"),
                PathBuf::from(&project_dir),
                SessionMode::New,
                CrashBudget::new(3, Duration::from_secs(60)),
            ),
        ));
        let (_input_tx, mut input_rx) = mpsc::channel::<Frame>(16);
        let (merger_tx, mut merger_rx) = mpsc::channel::<Frame>(256);
        let (state_tx, _state_rx) = broadcast::channel::<Frame>(64);
        let cancel = CancellationToken::new();
        let (relay_stdin_w, _tugcode_stdin_r) = tokio::io::duplex(64 * 1024);
        let (relay_stdout_r, mut feed_w) = tokio::io::duplex(256 * 1024);
        let reader: Box<dyn AsyncRead + Send + Unpin> = Box::new(relay_stdout_r);
        let lines = BufReader::new(reader).lines();

        let ledger_for_relay = ledger.clone();
        let relay = tokio::spawn(async move {
            let recorder: Arc<dyn SessionsRecorder> = Arc::new(NoopSessionsRecorder);
            relay_session_io(
                &tug_session_id,
                &ledger_entry,
                &mut input_rx,
                &merger_tx,
                &state_tx,
                None,
                Box::new(relay_stdin_w),
                lines,
                &project_dir,
                &recorder,
                Some(&crate::ledger_handle::LedgerHandle::new(Arc::clone(
                    &ledger_for_relay,
                ))),
                &crate::feeds::changeset::ChangesetBumper::disconnected(),
                &cancel,
            )
            .await
        });

        feed_w
            .write_all(b"{\"type\":\"protocol_ack\"}\n")
            .await
            .unwrap();
        // An opaque command: the grammar names no file, so the bracket can
        // only offer a `bash` hint for whatever the window observed move.
        feed_w
            .write_all(b"{\"type\":\"tool_use\",\"tool_name\":\"Bash\",\"tool_use_id\":\"tu-r\",\"input\":{\"command\":\"tugedit prog.edit\"}}\n")
            .await
            .unwrap();
        await_tool_frame(&mut merger_rx, "tool_use", "tu-r").await;
        std::fs::write(root.join("a.txt"), "one\ntwo\n").unwrap();
        // The result carries the receipt an edit program prints, naming the
        // absolute path — exactly what `tugtool file edit` emits.
        let receipt = format!(
            "TUG-FILE-RECEIPT: {{\\\"ops\\\":[{{\\\"op\\\":\\\"modified\\\",\\\"path\\\":\\\"{abs_a}\\\"}}]}}"
        );
        let result = format!(
            "{{\"type\":\"tool_result\",\"tool_use_id\":\"tu-r\",\"output\":\"{receipt}\",\"is_error\":false}}\n"
        );
        feed_w.write_all(result.as_bytes()).await.unwrap();
        await_tool_frame(&mut merger_rx, "tool_result", "tu-r").await;
        drop(feed_w);
        let _ = relay.await.expect("relay task");

        let rows = ledger.file_events_for_session("tug-receipt").unwrap();
        let a_rows: Vec<_> = rows.iter().filter(|r| r.file_path == "a.txt").collect();
        assert_eq!(
            a_rows.len(),
            1,
            "one row per (session, tool_use, file); got {a_rows:?}"
        );
        assert_eq!(
            a_rows[0].origin, "cmd",
            "the receipt is proof and must beat the bracket's `bash` hint"
        );
        assert_eq!(a_rows[0].op, "modified");
    }

    #[tokio::test]
    async fn turn_bracket_attributes_unbracketed_delta_and_dedups_exact_rows() {
        use crate::feeds::agent_supervisor::NoopSessionsRecorder;
        use crate::feeds::workspace_registry::WorkspaceKey;
        use tokio::io::AsyncWriteExt;

        // Real git repo with a committed file (clean pre-snapshot).
        let repo = tempfile::tempdir().expect("tempdir");
        let root = repo.path().to_path_buf();
        let fixture = tugcore::test_fixtures::git::GitFixture::init(&root);
        let git = |args: &[&str]| {
            fixture.git(args);
        };
        std::fs::write(root.join("a.txt"), "one\n").unwrap();
        git(&["add", "a.txt"]);
        git(&["commit", "-q", "-m", "init"]);

        let ledger = Arc::new(crate::session_ledger::SessionLedger::open_in_memory().unwrap());
        let project_dir = root.to_str().unwrap().to_string();
        let tug_session_id = TugSessionId::new("tug-turn".to_string());
        let ledger_entry = Arc::new(Mutex::new(
            crate::feeds::agent_supervisor::LedgerEntry::new(
                tug_session_id.clone(),
                WorkspaceKey::from_test_str("ws-test"),
                PathBuf::from(&project_dir),
                SessionMode::New,
                CrashBudget::new(3, Duration::from_secs(60)),
            ),
        ));
        let (input_tx, mut input_rx) = mpsc::channel::<Frame>(16);
        let (merger_tx, mut merger_rx) = mpsc::channel::<Frame>(256);
        let (state_tx, _state_rx) = broadcast::channel::<Frame>(64);
        let cancel = CancellationToken::new();
        let (relay_stdin_w, child_stdin) = tokio::io::duplex(64 * 1024);
        let (relay_stdout_r, mut feed_w) = tokio::io::duplex(256 * 1024);
        let reader: Box<dyn AsyncRead + Send + Unpin> = Box::new(relay_stdout_r);
        let lines = BufReader::new(reader).lines();

        let ledger_for_relay = ledger.clone();
        let relay = tokio::spawn(async move {
            let recorder: Arc<dyn SessionsRecorder> = Arc::new(NoopSessionsRecorder);
            relay_session_io(
                &tug_session_id,
                &ledger_entry,
                &mut input_rx,
                &merger_tx,
                &state_tx,
                None,
                Box::new(relay_stdin_w),
                lines,
                &project_dir,
                &recorder,
                Some(&crate::ledger_handle::LedgerHandle::new(Arc::clone(
                    &ledger_for_relay,
                ))),
                &crate::feeds::changeset::ChangesetBumper::disconnected(),
                &cancel,
            )
            .await
        });

        // Handshake.
        feed_w
            .write_all(b"{\"type\":\"protocol_ack\"}\n")
            .await
            .unwrap();

        // A user_message forwarded to stdin opens the (relay-local) turn
        // bracket; let the relay process the input frame and take the clean
        // pre-snapshot before mutating the tree.
        input_tx
            .send(Frame::new(
                FeedId::CODE_INPUT,
                br#"{"type":"user_message","text":"go"}"#.to_vec(),
            ))
            .await
            .unwrap();
        let _child_stdin = await_turn_bracket(child_stdin, &mut feed_w, &mut merger_rx).await;

        // An exact Write records `exact.rs` (also created on disk so it is
        // dirty at the post-snapshot) — its path must NOT be re-recorded by the
        // turn close.
        std::fs::write(root.join("exact.rs"), "e\n").unwrap();
        let exact_use = format!(
            r#"{{"type":"tool_use","tool_name":"Write","tool_use_id":"tu-e","input":{{"file_path":"{}"}}}}"#,
            root.join("exact.rs").to_str().unwrap()
        );
        feed_w.write_all(exact_use.as_bytes()).await.unwrap();
        feed_w.write_all(b"\n").await.unwrap();
        feed_w
            .write_all(
                br#"{"type":"tool_result","tool_use_id":"tu-e","output":"ok","is_error":false}"#,
            )
            .await
            .unwrap();
        feed_w.write_all(b"\n").await.unwrap();

        // A file mutated with NO surrounding Bash bracket — the G2 race the
        // turn bracket exists to catch.
        std::fs::write(root.join("new.rs"), "n\n").unwrap();

        // turn_complete closes the turn bracket → post-snapshot + delta.
        feed_w
            .write_all(b"{\"type\":\"turn_complete\",\"msg_id\":\"m1\"}\n")
            .await
            .unwrap();
        await_forwarded(&mut merger_rx, |value| value["type"] == "turn_complete").await;
        drop(feed_w);
        let _ = relay.await.expect("relay task");

        let rows = ledger.file_events_for_session("tug-turn").unwrap();
        let by_path: std::collections::HashMap<String, (String, String)> = rows
            .iter()
            .map(|r| (r.file_path.clone(), (r.origin.clone(), r.tool_name.clone())))
            .collect();
        // The exact edit stays an exact row.
        assert_eq!(
            by_path.get("exact.rs"),
            Some(&("exact".to_owned(), "Write".to_owned())),
            "exact.rs is the exact row"
        );
        // The unbracketed edit is caught by the turn fallback.
        assert_eq!(
            by_path.get("new.rs"),
            Some(&("turn".to_owned(), "Turn".to_owned())),
            "new.rs is the origin='turn' fallback row"
        );
        // A path already covered by an exact row this turn gets no turn row.
        assert_eq!(
            rows.iter().filter(|r| r.file_path == "exact.rs").count(),
            1,
            "exact.rs is not re-recorded by the turn bracket"
        );
        assert_eq!(rows.len(), 2, "exactly two rows: one exact, one turn");
        // Capture records provenance only — no row carries a cross-session
        // judgment.
        assert!(
            rows.iter().all(|r| !r.ambiguous),
            "no capture row is ever marked ambiguous"
        );
    }

    #[tokio::test]
    async fn concurrent_sessions_never_mark_each_others_rows_ambiguous() {
        // The pinned regression: session A sits mid-turn (turn bracket open)
        // while session B runs a Bash edit on the same checkout. Wall-clock
        // overlap between sessions is not evidence of contention — all
        // brackets are relay-local and capture records provenance only, so
        // B's rows come out clean. (Genuine same-file contention surfaces at
        // read time, when both sessions hold rows for the same path.)
        use crate::feeds::agent_supervisor::NoopSessionsRecorder;
        use crate::feeds::workspace_registry::WorkspaceKey;
        use tokio::io::AsyncWriteExt;

        // Real git repo, clean.
        let repo = tempfile::tempdir().expect("tempdir");
        let root = repo.path().to_path_buf();
        let fixture = tugcore::test_fixtures::git::GitFixture::init(&root);
        let git = |args: &[&str]| {
            fixture.git(args);
        };
        std::fs::write(root.join("a.txt"), "one\n").unwrap();
        git(&["add", "a.txt"]);
        git(&["commit", "-q", "-m", "init"]);

        let project_dir = root.to_str().unwrap().to_string();

        // --- Session A: hold a turn bracket open for the whole test window ---
        let ledger_a = Arc::new(crate::session_ledger::SessionLedger::open_in_memory().unwrap());
        let tug_a = TugSessionId::new("tug-A".to_string());
        let ledger_entry_a = Arc::new(Mutex::new(
            crate::feeds::agent_supervisor::LedgerEntry::new(
                tug_a.clone(),
                WorkspaceKey::from_test_str("ws-test"),
                PathBuf::from(&project_dir),
                SessionMode::New,
                CrashBudget::new(3, Duration::from_secs(60)),
            ),
        ));
        let (input_tx_a, mut input_rx_a) = mpsc::channel::<Frame>(16);
        let (merger_tx_a, mut merger_rx_a) = mpsc::channel::<Frame>(256);
        let (state_tx_a, _state_rx_a) = broadcast::channel::<Frame>(64);
        let cancel_a = CancellationToken::new();
        let (relay_stdin_w_a, child_stdin_a) = tokio::io::duplex(64 * 1024);
        let (relay_stdout_r_a, mut feed_w_a) = tokio::io::duplex(256 * 1024);
        let reader_a: Box<dyn AsyncRead + Send + Unpin> = Box::new(relay_stdout_r_a);
        let lines_a = BufReader::new(reader_a).lines();
        let project_a = project_dir.clone();
        let ledger_a_for_relay = ledger_a.clone();
        let relay_a = tokio::spawn(async move {
            let recorder: Arc<dyn SessionsRecorder> = Arc::new(NoopSessionsRecorder);
            relay_session_io(
                &tug_a,
                &ledger_entry_a,
                &mut input_rx_a,
                &merger_tx_a,
                &state_tx_a,
                None,
                Box::new(relay_stdin_w_a),
                lines_a,
                &project_a,
                &recorder,
                Some(&crate::ledger_handle::LedgerHandle::new(Arc::clone(
                    &ledger_a_for_relay,
                ))),
                &crate::feeds::changeset::ChangesetBumper::disconnected(),
                &cancel_a,
            )
            .await
        });
        feed_w_a
            .write_all(b"{\"type\":\"protocol_ack\"}\n")
            .await
            .unwrap();
        // A's user_message opens A's (relay-local) turn bracket; it stays open
        // for the rest of the test (no turn_complete sent to A).
        input_tx_a
            .send(Frame::new(
                FeedId::CODE_INPUT,
                br#"{"type":"user_message","text":"go"}"#.to_vec(),
            ))
            .await
            .unwrap();
        let _child_stdin_a =
            await_turn_bracket(child_stdin_a, &mut feed_w_a, &mut merger_rx_a).await;

        // --- Session B: a Bash edit on the same checkout while A is mid-turn ---
        let ledger_b = Arc::new(crate::session_ledger::SessionLedger::open_in_memory().unwrap());
        let tug_b = TugSessionId::new("tug-B".to_string());
        let ledger_entry_b = Arc::new(Mutex::new(
            crate::feeds::agent_supervisor::LedgerEntry::new(
                tug_b.clone(),
                WorkspaceKey::from_test_str("ws-test"),
                PathBuf::from(&project_dir),
                SessionMode::New,
                CrashBudget::new(3, Duration::from_secs(60)),
            ),
        ));
        let (_input_tx_b, mut input_rx_b) = mpsc::channel::<Frame>(16);
        let (merger_tx_b, mut merger_rx_b) = mpsc::channel::<Frame>(256);
        let (state_tx_b, _state_rx_b) = broadcast::channel::<Frame>(64);
        let cancel_b = CancellationToken::new();
        let (relay_stdin_w_b, _stdin_r_b) = tokio::io::duplex(64 * 1024);
        let (relay_stdout_r_b, mut feed_w_b) = tokio::io::duplex(256 * 1024);
        let reader_b: Box<dyn AsyncRead + Send + Unpin> = Box::new(relay_stdout_r_b);
        let lines_b = BufReader::new(reader_b).lines();
        let project_b = project_dir.clone();
        let ledger_b_for_relay = ledger_b.clone();
        let relay_b = tokio::spawn(async move {
            let recorder: Arc<dyn SessionsRecorder> = Arc::new(NoopSessionsRecorder);
            relay_session_io(
                &tug_b,
                &ledger_entry_b,
                &mut input_rx_b,
                &merger_tx_b,
                &state_tx_b,
                None,
                Box::new(relay_stdin_w_b),
                lines_b,
                &project_b,
                &recorder,
                Some(&crate::ledger_handle::LedgerHandle::new(Arc::clone(
                    &ledger_b_for_relay,
                ))),
                &crate::feeds::changeset::ChangesetBumper::disconnected(),
                &cancel_b,
            )
            .await
        });
        feed_w_b
            .write_all(b"{\"type\":\"protocol_ack\"}\n")
            .await
            .unwrap();
        // B's Bash tool_use opens B's relay-local Bash bracket → pre-snapshot.
        feed_w_b
            .write_all(b"{\"type\":\"tool_use\",\"tool_name\":\"Bash\",\"tool_use_id\":\"tu-b\",\"input\":{\"command\":\"echo x >> a.txt\"}}\n")
            .await
            .unwrap();
        await_tool_frame(&mut merger_rx_b, "tool_use", "tu-b").await;
        std::fs::write(root.join("a.txt"), "one\ntwo\n").unwrap();
        feed_w_b
            .write_all(b"{\"type\":\"tool_result\",\"tool_use_id\":\"tu-b\",\"output\":\"\",\"is_error\":false}\n")
            .await
            .unwrap();
        await_tool_frame(&mut merger_rx_b, "tool_result", "tu-b").await;
        drop(feed_w_b);
        let _ = relay_b.await.expect("relay B");

        // B's Bash edit is attributed and, crucially, NOT ambiguous — A's
        // mid-turn window is invisible to B's capture.
        let rows_b = ledger_b.file_events_for_session("tug-B").unwrap();
        assert!(!rows_b.is_empty(), "B's Bash edit is attributed");
        assert!(
            rows_b.iter().all(|r| !r.ambiguous),
            "A's mid-turn window must not mark B's Bash rows ambiguous"
        );

        // Tear down A: EOF on its stdout ends the relay.
        drop(feed_w_a);
        drop(input_tx_a);
        let _ = relay_a.await;
    }

    #[tokio::test]
    async fn replayed_turn_complete_records_no_turn_rows() {
        // A replayed turn_complete (inside replay_started/replay_complete)
        // opens no bracket (user messages don't replay through input_rx) and
        // its close is gated off by `in_replay` — no origin='turn' rows appear.
        let ledger = Arc::new(crate::session_ledger::SessionLedger::open_in_memory().unwrap());
        let replay_started = r#"{"type":"replay_started"}"#;
        let turn_complete = r#"{"type":"turn_complete","msg_id":"m1"}"#;
        let replay_complete = r#"{"type":"replay_complete"}"#;

        drive_relay(
            ledger.clone(),
            "tug-r",
            "/proj",
            &[replay_started, turn_complete, replay_complete],
        )
        .await;

        assert!(
            ledger.file_events_for_session("tug-r").unwrap().is_empty(),
            "a replayed turn_complete records nothing"
        );
    }

    #[test]
    fn test_crash_budget_within_window() {
        let mut budget = CrashBudget::new(3, Duration::from_secs(60));
        assert!(!budget.record_crash());
        assert!(!budget.record_crash());
        assert!(budget.record_crash());
        assert!(budget.is_exhausted());
    }

    #[test]
    fn test_crash_budget_outside_window() {
        let mut budget = CrashBudget::new(3, Duration::from_millis(1));
        // Exhaust the budget
        budget.record_crash();
        budget.record_crash();
        assert!(budget.record_crash());
        assert!(budget.is_exhausted());

        // Wait for the window to expire
        std::thread::sleep(Duration::from_millis(10));

        // Budget should reset — old crashes fall outside the window
        assert!(!budget.record_crash());
        assert!(!budget.is_exhausted());
    }

    #[test]
    fn test_resolve_cli_override_returns_exact_path() {
        let override_path = Path::new("/custom/path/tugcode");
        let result = resolve_tugcode_path(Some(override_path));
        assert_eq!(result, override_path);
    }

    #[test]
    fn test_resolve_without_override_finds_sibling_or_falls_back() {
        let result = resolve_tugcode_path(None);
        let s = result.to_str().unwrap();
        // In test builds, the tugcode binary sits next to the test binary in target/debug/,
        // so the sibling check succeeds. In environments without a sibling, it falls back
        // to the bun-run path (tugcode/src/main.ts).
        assert!(
            s.ends_with("/tugcode") || s.contains("tugcode/src/main.ts"),
            "Expected sibling binary or bun fallback, got: {s}"
        );
    }

    // ---- build_tugcode_command + TugcodeSpawner argv composition ----

    #[test]
    fn test_build_tugcode_command_binary_passes_all_args() {
        let (program, args) = build_tugcode_command(
            Path::new("/opt/tugtool/tugcode"),
            &SpawnRequest::new(
                Path::new("/work/alpha"),
                "sess-alpha-uuid",
                SessionMode::New,
            ),
        );
        assert_eq!(program, "/opt/tugtool/tugcode");
        assert_eq!(
            args,
            vec![
                "--dir".to_string(),
                "/work/alpha".to_string(),
                "--session-id".to_string(),
                "sess-alpha-uuid".to_string(),
                "--engine".to_string(),
                "claude".to_string(),
                "--session-mode".to_string(),
                "new".to_string(),
            ]
        );
    }

    #[test]
    fn test_build_tugcode_command_ts_uses_bun_run_and_passes_all_args() {
        let (program, args) = build_tugcode_command(
            Path::new("/u/src/tugtool/tugcode/src/main.ts"),
            &SpawnRequest::new(Path::new("/work/beta"), "sess-beta-uuid", SessionMode::New),
        );
        assert_eq!(program, "bun");
        assert_eq!(
            args,
            vec![
                "run".to_string(),
                "/u/src/tugtool/tugcode/src/main.ts".to_string(),
                "--dir".to_string(),
                "/work/beta".to_string(),
                "--session-id".to_string(),
                "sess-beta-uuid".to_string(),
                "--engine".to_string(),
                "claude".to_string(),
                "--session-mode".to_string(),
                "new".to_string(),
            ]
        );
    }

    #[test]
    fn test_tugcode_spawner_uses_per_call_project_dir_and_session_id() {
        // Belt-and-suspenders: the same TugcodeSpawner instance must
        // produce commands with per-call `project_dir` + `session_id`
        // arguments, not captured construction-time state.
        let spawner = TugcodeSpawner::new(PathBuf::from("/opt/tugtool/tugcode"));
        let (_p1, args1) = build_tugcode_command(
            &spawner.tugcode_path,
            &SpawnRequest::new(Path::new("/work/a"), "sess-a", SessionMode::New),
        );
        let (_p2, args2) = build_tugcode_command(
            &spawner.tugcode_path,
            &SpawnRequest::new(Path::new("/work/b"), "sess-b", SessionMode::New),
        );
        assert!(args1.iter().any(|a| a == "/work/a"));
        assert!(args1.iter().any(|a| a == "sess-a"));
        assert!(!args1.iter().any(|a| a == "/work/b"));
        assert!(!args1.iter().any(|a| a == "sess-b"));
        assert!(args2.iter().any(|a| a == "/work/b"));
        assert!(args2.iter().any(|a| a == "sess-b"));
    }

    #[test]
    fn the_argv_names_the_engine_the_request_carries() {
        let (_, args) = build_tugcode_command(
            Path::new("/opt/tugtool/tugcode"),
            &SpawnRequest {
                engine: Engine::Claude,
                ..SpawnRequest::new(Path::new("/work/n"), "sess-n", SessionMode::Resume)
            },
        );
        let i = args
            .iter()
            .position(|a| a == "--engine")
            .expect("--engine is always on the argv");
        assert_eq!(args[i + 1], Engine::Claude.as_str());
        assert_eq!(
            args.iter().filter(|a| *a == "--engine").count(),
            1,
            "the engine is named once: {args:?}"
        );
    }

    #[test]
    fn test_build_tugcode_command_emits_session_mode_resume() {
        let (_, args) = build_tugcode_command(
            Path::new("/opt/tugtool/tugcode"),
            &SpawnRequest::new(Path::new("/work/x"), "sess-x", SessionMode::Resume),
        );
        let i = args
            .iter()
            .position(|a| a == "--session-mode")
            .expect("--session-mode flag must be present");
        assert_eq!(args.get(i + 1).map(String::as_str), Some("resume"));
    }

    /// When `resume_engine_session_id` is `Some`, the helper
    /// appends `--resume-session <id>` after `--session-mode`. When
    /// `None`, the flag is omitted entirely (legacy fallback path —
    /// tugcode then uses `--session-id` for its `--resume <id>` claude
    /// invocation, which works for un-forked sessions whose tug and
    /// claude ids are equal).
    #[test]
    fn test_build_tugcode_command_emits_resume_session_when_id_is_some() {
        let (_, args) = build_tugcode_command(
            Path::new("/opt/tugtool/tugcode"),
            &SpawnRequest {
                resume_engine_session_id: Some("claude-internal-id-7".into()),
                ..SpawnRequest::new(Path::new("/work/y"), "sess-y-tug-uuid", SessionMode::Resume)
            },
        );
        let i = args
            .iter()
            .position(|a| a == "--resume-session")
            .expect("--resume-session must be present when id is Some");
        assert_eq!(
            args.get(i + 1).map(String::as_str),
            Some("claude-internal-id-7")
        );
        // `--session-id` still carries the tug id; `--resume-session`
        // carries the claude id. They're distinct fields by design.
        let j = args
            .iter()
            .position(|a| a == "--session-id")
            .expect("--session-id still emitted alongside --resume-session");
        assert_eq!(args.get(j + 1).map(String::as_str), Some("sess-y-tug-uuid"));
    }

    #[test]
    fn test_build_tugcode_command_omits_resume_session_when_id_is_none() {
        let (_, args) = build_tugcode_command(
            Path::new("/opt/tugtool/tugcode"),
            &SpawnRequest::new(Path::new("/work/z"), "sess-z", SessionMode::Resume),
        );
        assert!(
            !args.iter().any(|a| a == "--resume-session"),
            "--resume-session must be absent when id is None"
        );
    }

    /// When `permission_mode` is `Some`, the helper appends
    /// `--permission-mode <mode>` so the spawned claude starts in tugdeck's
    /// resolved default. When `None`, the flag is omitted and tugcode keeps
    /// its own default.
    #[test]
    fn test_build_tugcode_command_emits_permission_mode_when_some() {
        let (_, args) = build_tugcode_command(
            Path::new("/opt/tugtool/tugcode"),
            &SpawnRequest {
                permission_mode: Some("plan".into()),
                ..SpawnRequest::new(Path::new("/work/p"), "sess-p", SessionMode::New)
            },
        );
        let i = args
            .iter()
            .position(|a| a == "--permission-mode")
            .expect("--permission-mode must be present when mode is Some");
        assert_eq!(args.get(i + 1).map(String::as_str), Some("plan"));
    }

    /// A directory change's origin rides right after `--session-mode new`;
    /// with none, the argv is byte-identical to the one without the parameter.
    #[test]
    fn test_build_tugcode_command_emits_relocation_after_session_mode() {
        let origin = RelocateOrigin {
            parent_session_id: "parent-claude-id".to_string(),
            parent_project_dir: "/work/a".to_string(),
        };
        let (_, args) = build_tugcode_command(
            Path::new("/opt/tugtool/tugcode"),
            &SpawnRequest {
                relocate_from: Some(origin.clone()),
                ..SpawnRequest::new(Path::new("/work/b"), "sess-moved", SessionMode::New)
            },
        );
        let mode = args
            .iter()
            .position(|a| a == "--session-mode")
            .expect("--session-mode");
        assert_eq!(
            &args[mode..mode + 6],
            &[
                "--session-mode",
                "new",
                "--relocate-from",
                "parent-claude-id",
                "--relocate-from-dir",
                "/work/a",
            ]
        );

        let (_, plain) = build_tugcode_command(
            Path::new("/opt/tugtool/tugcode"),
            &SpawnRequest::new(Path::new("/work/b"), "sess-moved", SessionMode::New),
        );
        assert_eq!(
            plain,
            vec![
                "--dir",
                "/work/b",
                "--session-id",
                "sess-moved",
                "--engine",
                "claude",
                "--session-mode",
                "new"
            ]
        );
    }

    #[test]
    fn test_build_tugcode_command_passes_one_granted_dir_per_folder() {
        let dirs = vec!["/Users/me/notes".to_string(), "/Users/me/specs".to_string()];
        let (_, args) = build_tugcode_command(
            Path::new("/opt/tugtool/tugcode"),
            &SpawnRequest {
                granted_dirs: dirs.clone(),
                ..SpawnRequest::new(Path::new("/work/g"), "sess-g", SessionMode::Resume)
            },
        );
        let granted: Vec<&str> = args
            .iter()
            .enumerate()
            .filter(|(_, a)| *a == "--granted-dir")
            .map(|(i, _)| args[i + 1].as_str())
            .collect();
        assert_eq!(granted, vec!["/Users/me/notes", "/Users/me/specs"]);
    }

    #[test]
    fn granted_dirs_are_read_only_from_a_granted_result() {
        assert_eq!(
            parse_granted_dirs(
                br#"{"type":"directory_result","op":"add","directory":"/b","ok":true,"additional_directories":["/a","/b"]}"#
            ),
            Some(vec!["/a".to_string(), "/b".to_string()])
        );
        // A refusal leaves the list where it was: nothing to record.
        assert_eq!(
            parse_granted_dirs(
                br#"{"type":"directory_result","op":"add","directory":"/x","ok":false,"reason":"no","additional_directories":["/a"]}"#
            ),
            None
        );
        assert_eq!(parse_granted_dirs(br#"{"type":"directory_result"}"#), None);
        assert_eq!(parse_granted_dirs(b"not json"), None);
    }

    #[test]
    fn granted_dirs_are_read_from_a_removal_too() {
        // A removal's list is the session's whole list after it, so a
        // relaunch re-applies the folders that remain and not the one given
        // back.
        assert_eq!(
            parse_granted_dirs(
                br#"{"type":"directory_result","op":"remove","directory":"/a","ok":true,"additional_directories":["/b"]}"#
            ),
            Some(vec!["/b".to_string()])
        );
        // The removal that empties the list is an empty list to record, not
        // nothing to record: `None` would leave the removed folder on the
        // row, and the next respawn would grant it again.
        assert_eq!(
            parse_granted_dirs(
                br#"{"type":"directory_result","op":"remove","directory":"/a","ok":true,"additional_directories":[]}"#
            ),
            Some(Vec::new())
        );
        // A refused removal changed nothing.
        assert_eq!(
            parse_granted_dirs(
                br#"{"type":"directory_result","op":"remove","directory":"/a","ok":false,"reason":"no","additional_directories":["/a"]}"#
            ),
            None
        );
    }

    #[test]
    fn granted_dirs_are_persisted_in_their_canonical_spelling() {
        // [L29]: the list lands on the session's row, so a folder reported
        // through a symlink is stored as the folder, and the two spellings of
        // one folder are one entry.
        let scratch = tempfile::tempdir().expect("tempdir");
        let real = scratch.path().join("real");
        std::fs::create_dir(&real).expect("mkdir");
        let alias = scratch.path().join("alias");
        std::os::unix::fs::symlink(&real, &alias).expect("symlink");
        let canonical = crate::path_resolver::resolve_to_claude_form(&real)
            .to_string_lossy()
            .into_owned();
        let line = serde_json::json!({
            "type": "directory_result",
            "op": "add",
            "directory": alias,
            "ok": true,
            "additional_directories": [alias, real],
        });
        assert_eq!(
            parse_granted_dirs(line.to_string().as_bytes()),
            Some(vec![canonical])
        );
    }

    #[test]
    fn test_build_tugcode_command_omits_permission_mode_when_none() {
        let (_, args) = build_tugcode_command(
            Path::new("/opt/tugtool/tugcode"),
            &SpawnRequest::new(Path::new("/work/q"), "sess-q", SessionMode::New),
        );
        assert!(
            !args.iter().any(|a| a == "--permission-mode"),
            "--permission-mode must be absent when mode is None"
        );
    }

    #[test]
    /// The card's effort rides the spawn, so the first claude is born at it
    /// rather than respawned into it over the card's first prompt.
    fn test_build_tugcode_command_emits_effort_when_some() {
        let (_, args) = build_tugcode_command(
            Path::new("/opt/tugtool/tugcode"),
            &SpawnRequest {
                effort: Some("medium".into()),
                ..SpawnRequest::new(Path::new("/work/e"), "sess-e", SessionMode::New)
            },
        );
        let i = args
            .iter()
            .position(|a| a == "--effort")
            .expect("--effort must be present when effort is Some");
        assert_eq!(args[i + 1], "medium");
    }

    #[test]
    fn test_build_tugcode_command_omits_effort_when_none() {
        let (_, args) = build_tugcode_command(
            Path::new("/opt/tugtool/tugcode"),
            &SpawnRequest::new(Path::new("/work/e"), "sess-e", SessionMode::New),
        );
        assert!(
            !args.iter().any(|a| a == "--effort"),
            "--effort must be absent when effort is None"
        );
    }

    #[test]
    fn test_session_mode_wire_roundtrip() {
        assert_eq!(SessionMode::from_wire_str(Some("new")), SessionMode::New);
        assert_eq!(
            SessionMode::from_wire_str(Some("resume")),
            SessionMode::Resume
        );
        // Absent / unknown values default to New.
        assert_eq!(SessionMode::from_wire_str(None), SessionMode::New);
        assert_eq!(SessionMode::from_wire_str(Some("bogus")), SessionMode::New);
        assert_eq!(SessionMode::New.as_wire_str(), "new");
        assert_eq!(SessionMode::Resume.as_wire_str(), "resume");
    }

    #[test]
    fn test_parse_engine_session_id_present() {
        let line = br#"{"type":"session_init","session_id":"claude-abc"}"#;
        assert_eq!(parse_engine_session_id(line), Some("claude-abc".into()));
    }

    #[test]
    fn test_parse_engine_session_id_absent() {
        let line = br#"{"type":"session_init"}"#;
        assert_eq!(parse_engine_session_id(line), None);
        assert_eq!(parse_engine_session_id(b"not json"), None);
    }

    // ── reconcile decision (parse_replay_complete_total_turns) ───────────────

    #[test]
    fn reconcile_reads_total_turns_not_count_on_success() {
        // A SUCCESS replay_complete carries window metadata. The windowed
        // `count` (5) undercounts a windowed restore; reconcile must read
        // `totalTurns` (22) — the authority.
        let line = r#"{"type":"replay_complete","count":5,"firstLoadedTurnIndex":17,"totalTurns":22,"hasOlder":true,"ipc_version":2}"#;
        assert_eq!(parse_replay_complete_total_turns(line), Some(22));
    }

    #[test]
    fn reconcile_skips_error_frame_with_no_metadata() {
        // An error frame (missing/unreadable JSONL) carries count:0 and NO
        // totalTurns — reconcile must skip it, or it would zero a real count.
        let err = r#"{"type":"replay_complete","count":0,"error":{"kind":"jsonl_missing","message":"gone"},"ipc_version":2}"#;
        assert_eq!(parse_replay_complete_total_turns(err), None);
        // A legacy full replay (no window) also has no totalTurns: skip too.
        let legacy = r#"{"type":"replay_complete","count":3,"ipc_version":2}"#;
        assert_eq!(parse_replay_complete_total_turns(legacy), None);
        // A trailing newline (stream framing) does not defeat parsing.
        let with_nl = "{\"type\":\"replay_complete\",\"count\":2,\"totalTurns\":2}\n";
        assert_eq!(parse_replay_complete_total_turns(with_nl), Some(2));
    }

    #[test]
    fn stamp_overrides_wire_total_turns_with_engine_value() {
        // Validate-and-stamp ([Q01]): when tugcode's wire totalTurns
        // disagrees with engine(file), the engine value is stamped onto the
        // outgoing frame so the window indices stay coherent with the count.
        let line = r#"{"type":"replay_complete","count":5,"firstLoadedTurnIndex":17,"totalTurns":59,"hasOlder":true,"ipc_version":2}"#;
        let stamped = stamp_replay_complete_total_turns(line, 81);
        let v: serde_json::Value = serde_json::from_slice(&stamped).unwrap();
        assert_eq!(v["totalTurns"], 81, "engine value wins on the wire");
        // Other fields are preserved through the round-trip.
        assert_eq!(v["firstLoadedTurnIndex"], 17);
        assert_eq!(v["count"], 5);
        assert_eq!(v["hasOlder"], true);
        // Re-reading the stamped frame yields the engine value.
        assert_eq!(
            parse_replay_complete_total_turns(std::str::from_utf8(&stamped).unwrap()),
            Some(81)
        );
    }

    #[test]
    fn stamp_preserves_session_created_field() {
        // tugcast only re-stamps `totalTurns`; every other field tugcode put
        // on the frame must ride through untouched. `sessionCreatedAtMs`
        // (the dev transcript's "Session created" anchor) is a passthrough —
        // lock it so a future stamp refactor can't silently drop it.
        let line = r#"{"type":"replay_complete","count":5,"firstLoadedTurnIndex":17,"totalTurns":59,"hasOlder":true,"sessionCreatedAtMs":1750166400000,"ipc_version":2}"#;
        let stamped = stamp_replay_complete_total_turns(line, 81);
        let v: serde_json::Value = serde_json::from_slice(&stamped).unwrap();
        assert_eq!(v["totalTurns"], 81, "engine value still wins");
        assert_eq!(
            v["sessionCreatedAtMs"], 1750166400000_i64,
            "session-created anchor survives the re-stamp"
        );
    }

    #[test]
    fn stamp_passes_through_unparseable_line() {
        let garbage = "not json at all";
        assert_eq!(
            stamp_replay_complete_total_turns(garbage, 81),
            garbage.as_bytes().to_vec()
        );
    }

    #[tokio::test]
    async fn test_session_child_drop_kills_subprocess() {
        // Verify `kill_on_drop(true)` on the tokio `Child` wrapped
        // inside `SessionChild` actually fires when
        // the `SessionChild` is dropped. This is the mechanism the
        // supervisor relies on to reap tugcode subprocesses when a session
        // closes or its bridge task exits. Using `/bin/sleep` (POSIX,
        // always present) avoids needing a built tugcode binary.
        use tokio::process::Command;

        let mut child = Command::new("/bin/sleep")
            .arg("300")
            .stdin(Stdio::piped())
            .stdout(Stdio::piped())
            .stderr(Stdio::piped())
            .kill_on_drop(true)
            .spawn()
            .expect("spawn /bin/sleep");
        let pid = child.id().expect("sleep should have a PID") as i32;
        let stdin = child.stdin.take().unwrap();
        let stdout = child.stdout.take().unwrap();
        let session_child = SessionChild {
            stdin: Box::new(stdin),
            stdout: Box::new(stdout),
            pid: Some(pid as u32),
            _keepalive: Box::new(child),
            stderr_tail: Arc::new(parking_lot::Mutex::new(VecDeque::new())),
        };

        // Confirm the process is alive before the drop.
        assert_eq!(
            unsafe { libc::kill(pid, 0) },
            0,
            "sleep subprocess should be alive before drop"
        );

        drop(session_child);

        // Subprocess teardown is asynchronous in the kernel: `kill_on_drop`
        // queues SIGKILL on drop, the kernel schedules the death, tokio's
        // driver reaps the zombie via SIGCHLD. We have no handle to block
        // on (the `Child` was consumed by the drop above), so a poll is
        // unavoidable here. Deterministic alternatives — `pidfd_open`,
        // `signal-hook`-backed SIGCHLD channel — are heavier than a single
        // kill_on_drop regression warrants.
        //
        // Constants chosen to make the test cheap on the happy path and
        // slow-to-false-fail on the pathological one:
        //   * `MAX_WAIT`: long enough that a real bug is the only way we
        //     time out, even on a contended CI host.
        //   * `POLL_INTERVAL`: short enough that the happy path returns
        //     in essentially one scheduler tick.
        const MAX_WAIT: Duration = Duration::from_secs(10);
        const POLL_INTERVAL: Duration = Duration::from_millis(5);
        let deadline = Instant::now() + MAX_WAIT;
        let mut reaped = false;
        while Instant::now() < deadline {
            // `kill(pid, 0)` returns ESRCH once the kernel has reaped
            // the process. Until then — including the zombie window —
            // it returns 0.
            if unsafe { libc::kill(pid, 0) } != 0 {
                reaped = true;
                break;
            }
            tokio::time::sleep(POLL_INTERVAL).await;
        }

        assert!(
            reaped,
            "SessionChild drop must terminate the underlying subprocess within {MAX_WAIT:?} \
             (kill_on_drop(true) is load-bearing for tugcode cleanup)"
        );
    }

    /// Spawns one real shell in place of tugcode, running `script` with the
    /// given arguments.
    struct ShellSpawner {
        script: &'static str,
        args: Vec<PathBuf>,
    }

    impl ChildSpawner for ShellSpawner {
        fn spawn_child(&self, _request: crate::feeds::agent_bridge::SpawnRequest) -> SpawnFuture {
            let mut command = tokio::process::Command::new("/bin/sh");
            command
                .env_clear()
                .env("PATH", "/usr/bin:/bin")
                .env("HOME", std::env::temp_dir())
                .arg("-c")
                .arg(self.script)
                .arg("sh")
                .args(&self.args)
                .stdin(Stdio::piped())
                .stdout(Stdio::piped())
                .stderr(Stdio::null())
                .kill_on_drop(true);
            Box::pin(async move {
                let mut child = command.spawn().expect("spawn /bin/sh");
                let pid = child.id();
                let stdin = child.stdin.take().unwrap();
                let stdout = child.stdout.take().unwrap();
                Ok(SessionChild {
                    stdin: Box::new(stdin),
                    stdout: Box::new(stdout),
                    pid,
                    _keepalive: Box::new(child),
                    stderr_tail: Arc::new(parking_lot::Mutex::new(VecDeque::new())),
                })
            })
        }
    }

    async fn wait_for_file(path: &std::path::Path) {
        let deadline = Instant::now() + Duration::from_secs(10);
        while !path.exists() {
            assert!(
                Instant::now() < deadline,
                "{} never appeared",
                path.display()
            );
            tokio::time::sleep(Duration::from_millis(5)).await;
        }
    }

    #[tokio::test]
    async fn a_cancelled_bridge_signals_tugcode_and_waits_for_it_before_the_drop() {
        // tugcode's quiesce is the only code that signals claude, and it runs on
        // SIGTERM. A SIGKILL from the drop would never reach this trap, and a
        // bridge that did not wait could return before the marker was written,
        // so reading the marker with no poll proves both.
        let dir = tempfile::tempdir().expect("tempdir");
        let ready = dir.path().join("ready");
        let quiesced = dir.path().join("quiesced");
        let spawner = ShellSpawner {
            script: r#"trap ': > "$2"; exit 0' TERM
                echo '{"type":"protocol_ack","version":1}'
                : > "$1"
                while :; do sleep 0.02; done"#,
            args: vec![ready.clone(), quiesced.clone()],
        };

        let tug_id = TugSessionId::new("sess-cancel-quiesces");
        let entry = Arc::new(Mutex::new(LedgerEntry::new(
            tug_id.clone(),
            crate::feeds::workspace_registry::WorkspaceKey::from_test_str(env!(
                "CARGO_MANIFEST_DIR"
            )),
            PathBuf::from(env!("CARGO_MANIFEST_DIR")),
            SessionMode::New,
            CrashBudget::new(1, Duration::from_secs(60)),
        )));
        let (_input_tx, input_rx) = mpsc::channel::<Frame>(4);
        let (merger_tx, _merger_rx) = mpsc::channel::<Frame>(16);
        let (state_tx, _state_rx) = broadcast::channel::<Frame>(16);
        let cancel = CancellationToken::new();
        let bridge = tokio::spawn(run_session_bridge(
            tug_id,
            entry,
            input_rx,
            merger_tx,
            state_tx,
            None,
            Arc::new(spawner),
            PathBuf::from(env!("CARGO_MANIFEST_DIR")),
            SessionMode::New,
            Arc::new(crate::feeds::agent_supervisor::NoopSessionsRecorder),
            None,
            crate::feeds::changeset::ChangesetBumper::disconnected(),
            cancel.clone(),
            Duration::from_millis(1),
            AuthProbe::Fixed(Readiness::Ready),
            None,
        ));

        wait_for_file(&ready).await;
        cancel.cancel();
        bridge.await.expect("the bridge ends");

        assert!(
            quiesced.exists(),
            "a cancelled bridge must SIGTERM tugcode and wait for it before dropping it"
        );
    }

    /// A spawner that keeps each request it was handed and starts nothing.
    struct RecordingSpawner {
        requests: Arc<parking_lot::Mutex<Vec<SpawnRequest>>>,
        /// The entry the bridge runs, read at each spawn for the token expiry
        /// it holds while a child is being started.
        entry: Arc<Mutex<LedgerEntry>>,
        expiry_at_spawn: Arc<parking_lot::Mutex<Option<i64>>>,
    }

    impl ChildSpawner for RecordingSpawner {
        fn spawn_child(&self, request: SpawnRequest) -> SpawnFuture {
            self.requests.lock().push(request);
            if let Ok(entry) = self.entry.try_lock() {
                *self.expiry_at_spawn.lock() = entry.token_expires_at;
            }
            Box::pin(async {
                Err(std::io::Error::other(
                    "the recording spawner starts nothing",
                ))
            })
        }
    }

    /// Run the bridge for a new session on `engine` under a fixed readiness,
    /// and return what it asked the spawner for, the `SESSION_STATE` frames it
    /// published, and the token expiry the entry held when the spawn was asked for.
    async fn spawn_under(
        engine: Engine,
        readiness: Readiness,
    ) -> (Vec<SpawnRequest>, Vec<String>, Option<i64>) {
        let requests = Arc::new(parking_lot::Mutex::new(Vec::new()));
        let tug_id = TugSessionId::new("sess-readiness");
        let mut entry = LedgerEntry::new(
            tug_id.clone(),
            crate::feeds::workspace_registry::WorkspaceKey::from_test_str(env!(
                "CARGO_MANIFEST_DIR"
            )),
            PathBuf::from(env!("CARGO_MANIFEST_DIR")),
            SessionMode::New,
            CrashBudget::new(1, Duration::from_secs(60)),
        );
        entry.engine = engine;
        let entry = Arc::new(Mutex::new(entry));
        let expiry_at_spawn = Arc::new(parking_lot::Mutex::new(None));
        let (_input_tx, input_rx) = mpsc::channel::<Frame>(4);
        let (merger_tx, _merger_rx) = mpsc::channel::<Frame>(16);
        let (state_tx, mut state_rx) = broadcast::channel::<Frame>(16);
        run_session_bridge(
            tug_id,
            entry.clone(),
            input_rx,
            merger_tx,
            state_tx,
            None,
            Arc::new(RecordingSpawner {
                requests: requests.clone(),
                entry: entry.clone(),
                expiry_at_spawn: expiry_at_spawn.clone(),
            }),
            PathBuf::from(env!("CARGO_MANIFEST_DIR")),
            SessionMode::New,
            Arc::new(crate::feeds::agent_supervisor::NoopSessionsRecorder),
            None,
            crate::feeds::changeset::ChangesetBumper::disconnected(),
            CancellationToken::new(),
            Duration::from_millis(1),
            AuthProbe::Fixed(readiness),
            None,
        )
        .await;
        let mut states = Vec::new();
        while let Ok(frame) = state_rx.try_recv() {
            states.push(String::from_utf8_lossy(&frame.payload).into_owned());
        }
        assert_eq!(
            entry.lock().await.token_expires_at,
            None,
            "with no child running the entry holds no expiry"
        );
        let expires = *expiry_at_spawn.lock();
        let requests = requests.lock().clone();
        (requests, states, expires)
    }

    #[tokio::test]
    async fn a_codex_spawn_is_refused_before_it_starts_with_the_detail_for_its_reason() {
        let below = || Readiness::BelowFloor {
            installed: "0.100.0".to_string(),
            floor: "0.166.0".to_string(),
        };
        for (readiness, detail) in [
            (Readiness::Missing, "codex_missing"),
            (Readiness::SignedOut, "openai_auth_required"),
            (below(), "codex_below_floor"),
        ] {
            let (requests, states, expires) = spawn_under(Engine::Codex, readiness).await;
            assert!(requests.is_empty(), "{detail}: nothing is spawned");
            assert_eq!(states.len(), 1, "{detail}: one state frame: {states:?}");
            assert!(states[0].contains("errored"), "{}", states[0]);
            assert!(states[0].contains(detail), "{}", states[0]);
            assert_eq!(expires, None);
        }
        let (_, states, _) = spawn_under(Engine::Codex, below()).await;
        assert!(states[0].contains("0.100.0") && states[0].contains("0.166.0"));
    }

    #[tokio::test]
    async fn a_ready_codex_spawn_carries_a_token_and_a_claude_spawn_carries_none() {
        let (requests, _, expires) = spawn_under(Engine::Codex, Readiness::Ready).await;
        assert_eq!(requests.len(), 1);
        let token = requests[0]
            .openai_credential
            .as_ref()
            .expect("a Codex spawn is handed a token");
        assert_eq!(expires, token.expires_at());
        assert_eq!(requests[0].engine, Engine::Codex);

        // Claude's first spawn asks nothing, whatever the probe would say.
        let (requests, states, expires) = spawn_under(Engine::Claude, Readiness::SignedOut).await;
        assert_eq!(requests.len(), 1);
        assert_eq!(requests[0].openai_credential, None);
        assert_eq!(expires, None);
        assert!(
            states.iter().all(|s| !s.contains("auth_required")),
            "{states:?}"
        );
    }

    #[tokio::test]
    async fn a_codex_spawn_with_no_credential_to_read_is_retried_inside_the_budget() {
        let (requests, states, _) = spawn_under(Engine::Codex, Readiness::Unknown).await;
        assert!(requests.is_empty(), "no token, so nothing is spawned");
        assert!(
            states.iter().any(|s| s.contains("crash_budget_exhausted")),
            "{states:?}"
        );
    }

    #[test]
    fn each_engine_names_its_own_refusals() {
        assert_eq!(
            readiness_detail(Engine::Claude, &Readiness::Missing).as_deref(),
            Some("claude_missing")
        );
        assert_eq!(
            readiness_detail(Engine::Claude, &Readiness::SignedOut).as_deref(),
            Some("auth_required")
        );
        for engine in Engine::ALL {
            assert_eq!(readiness_detail(*engine, &Readiness::Ready), None);
            assert_eq!(readiness_detail(*engine, &Readiness::Unknown), None);
        }
    }

    #[test]
    fn a_codex_request_names_its_engine_and_shows_no_token() {
        let request = SpawnRequest {
            engine: Engine::Codex,
            openai_credential: Some(OpenaiCredential::plan(
                "secret-access-token".to_string(),
                1_800_000_000,
            )),
            ..SpawnRequest::new(Path::new("/work/n"), "sess-n", SessionMode::New)
        };
        let (_, args) = build_tugcode_command(Path::new("/opt/tugtool/tugcode"), &request);
        let i = args.iter().position(|a| a == "--engine").expect("--engine");
        assert_eq!(args[i + 1], "codex");
        assert!(
            !args.iter().any(|a| a.contains("secret-access-token")),
            "the token is never an argument: {args:?}"
        );
        let shown = format!("{request:?}");
        assert!(!shown.contains("secret-access-token"), "{shown}");
        assert!(shown.contains("1800000000"), "{shown}");
    }

    #[test]
    fn a_session_is_given_its_own_credential_and_no_other() {
        // `Some(value)` for a variable set, `None` for one taken out; a
        // variable left alone is absent.
        let env = |engine, credential: Option<OpenaiCredential>| {
            let mut command = Command::new("tugcode");
            set_credential_env(&mut command, engine, credential.as_ref());
            command
                .as_std()
                .get_envs()
                .map(|(k, v)| {
                    let text = |s: &std::ffi::OsStr| s.to_string_lossy().into_owned();
                    (text(k), v.map(text))
                })
                .collect::<HashMap<_, _>>()
        };
        let set = |value: &str| Some(Some(value.to_string()));

        let plan = OpenaiCredential::plan("plan-token".to_string(), 1_800_000_000);
        let on_plan = env(Engine::Codex, Some(plan));
        assert_eq!(
            on_plan.get(OPENAI_ACCESS_TOKEN_ENV).cloned(),
            set("plan-token")
        );
        assert_eq!(on_plan.get(OPENAI_ACCOUNT_ENV).cloned(), set("plan"));
        assert_eq!(
            on_plan.get(OPENAI_TOKEN_EXPIRES_AT_ENV).cloned(),
            set("1800000000")
        );
        assert_eq!(on_plan.get("OPENAI_API_KEY"), Some(&None));

        let on_key = env(
            Engine::Codex,
            Some(OpenaiCredential::key("the-key".to_string())),
        );
        assert_eq!(on_key.get(OPENAI_ACCESS_TOKEN_ENV).cloned(), set("the-key"));
        assert_eq!(on_key.get(OPENAI_ACCOUNT_ENV).cloned(), set("key"));
        assert_eq!(on_key.get(OPENAI_TOKEN_EXPIRES_AT_ENV), Some(&None));
        assert_eq!(on_key.get("OPENAI_API_KEY"), Some(&None));

        // A Claude session keeps the user's own variable.
        let claude = env(Engine::Claude, None);
        assert_eq!(claude.get("OPENAI_API_KEY"), None);
        assert_eq!(claude.get(OPENAI_ACCESS_TOKEN_ENV), Some(&None));
        assert_eq!(claude.get("ANTHROPIC_API_KEY"), Some(&None));
    }

    #[tokio::test]
    async fn a_tugcode_that_ignores_the_quiesce_is_killed_by_the_drop_past_the_deadline() {
        let dir = tempfile::tempdir().expect("tempdir");
        let ready = dir.path().join("ready");
        let spawner = ShellSpawner {
            script: r#"trap '' TERM; : > "$1"; while :; do sleep 0.02; done"#,
            args: vec![ready.clone()],
        };
        let child = spawner
            .spawn_child(SpawnRequest::new(
                ".",
                "sess-ignores-term",
                SessionMode::New,
            ))
            .await
            .expect("spawn");
        wait_for_file(&ready).await;
        let pid = child.pid.expect("a real child") as i32;

        let mut keepalive = child._keepalive;
        quiesce_cancelled_child(
            &TugSessionId::new("sess-ignores-term"),
            &mut keepalive,
            Duration::from_millis(50),
        )
        .await;
        assert_eq!(
            unsafe { libc::kill(pid, 0) },
            0,
            "the child ignored SIGTERM, so the deadline is what ended the wait"
        );

        drop(keepalive);
        let deadline = Instant::now() + Duration::from_secs(10);
        while unsafe { libc::kill(pid, 0) } == 0 {
            assert!(
                Instant::now() < deadline,
                "kill_on_drop remains the backstop"
            );
            tokio::time::sleep(Duration::from_millis(5)).await;
        }
    }

    #[tokio::test]
    async fn tugcode_spawn_exports_tug_session_id_to_the_child_env() {
        // The env chain that lets a skill / CLI inside the session self-
        // identify (and `tugtool changes` scope its query) starts here:
        // tugcast must set TUG_SESSION_ID on the tugcode spawn. Drive the
        // real `TugcodeSpawner::spawn_child` against a stand-in "tugcode"
        // that ignores its argv and echoes the variable, then read it back
        // off the child's stdout.
        use tokio::io::AsyncReadExt;

        let dir = tempfile::tempdir().expect("tempdir");
        // Named `tugcode` so `build_tugcode_command` runs it directly as a
        // binary (the `.ts` path would route through `bun run`).
        let script = dir.path().join("tugcode");
        std::fs::write(&script, "#!/bin/sh\nprintf '%s' \"$TUG_SESSION_ID\"\n")
            .expect("write stand-in tugcode");
        #[cfg(unix)]
        {
            use std::os::unix::fs::PermissionsExt;
            std::fs::set_permissions(&script, std::fs::Permissions::from_mode(0o755))
                .expect("chmod +x");
        }

        let spawner = TugcodeSpawner::new(script);
        let mut child = spawner
            .spawn_child(SpawnRequest::new(
                dir.path(),
                "tug-sess-xyz",
                SessionMode::New,
            ))
            .await
            .expect("spawn stand-in tugcode");

        let mut out = String::new();
        child
            .stdout
            .read_to_string(&mut out)
            .await
            .expect("read child stdout");
        assert_eq!(
            out, "tug-sess-xyz",
            "tugcode child must inherit TUG_SESSION_ID set on the spawn"
        );
    }

    #[tokio::test]
    async fn tugcode_spawn_says_crash_respawn_only_when_asked() {
        // A crash respawn is the one spawn whose session claude may never
        // have written to disk, and tugcode can only re-create it rather
        // than resume it if it is told which spawn this is. Drive the real
        // spawner against a stand-in that echoes its argv, once each way.
        use tokio::io::AsyncReadExt;

        let dir = tempfile::tempdir().expect("tempdir");
        let script = dir.path().join("tugcode");
        std::fs::write(&script, "#!/bin/sh\nprintf '%s ' \"$@\"\n")
            .expect("write stand-in tugcode");
        #[cfg(unix)]
        {
            use std::os::unix::fs::PermissionsExt;
            std::fs::set_permissions(&script, std::fs::Permissions::from_mode(0o755))
                .expect("chmod +x");
        }

        let spawner = TugcodeSpawner::new(script);
        let mut argv = Vec::new();
        for crash_respawn in [false, true] {
            let mut child = spawner
                .spawn_child(SpawnRequest {
                    resume_engine_session_id: Some("claude-seg-2".into()),
                    crash_respawn,
                    ..SpawnRequest::new(dir.path(), "tug-sess-xyz", SessionMode::Resume)
                })
                .await
                .expect("spawn stand-in tugcode");
            let mut out = String::new();
            child
                .stdout
                .read_to_string(&mut out)
                .await
                .expect("read child stdout");
            argv.push(out);
        }
        assert!(
            !argv[0].contains("--crash-respawn"),
            "a first spawn is not a respawn: {}",
            argv[0]
        );
        assert!(
            argv[1].contains("--crash-respawn"),
            "a respawn says so: {}",
            argv[1]
        );
        assert!(
            argv[1].contains("--resume-session claude-seg-2"),
            "and still names the segment: {}",
            argv[1]
        );
    }

    // ── parse_user_message_text ──────────────────────────────────────────────

    #[test]
    fn parse_user_message_text_extracts_legacy_text_field() {
        let json =
            br#"{"tug_session_id":"abc","type":"user_message","text":"hello","attachments":[]}"#;
        assert_eq!(parse_user_message_text(json), Some("hello".to_owned()));
    }

    #[test]
    fn parse_user_message_text_concatenates_content_text_blocks() {
        let json = br#"{
            "tug_session_id":"abc",
            "type":"user_message",
            "content":[
                {"type":"text","text":"hello "},
                {"type":"image","source":{"type":"base64","media_type":"image/png","data":"PNG"}},
                {"type":"text","text":"world"}
            ]
        }"#;
        assert_eq!(
            parse_user_message_text(json),
            Some("hello world".to_owned())
        );
    }

    /// What Tug appends for the model is not what the user said: neither the
    /// card's line under its name nor the Operator's record of a prompt holds
    /// it, and a message of a picture alone still has no text.
    #[test]
    fn parse_user_message_text_leaves_out_what_tug_appended() {
        let text = |text: &str| serde_json::json!({"type": "text", "text": text});
        let appended = text(&crate::answer_figures::answer_figures_block());
        let parse = |content: serde_json::Value| {
            let message = serde_json::json!({"type": "user_message", "content": content});
            parse_user_message_text(&serde_json::to_vec(&message).unwrap())
        };
        assert_eq!(
            parse(serde_json::json!([text("keep the comma"), appended])),
            Some("keep the comma".to_owned())
        );
        let picture = serde_json::json!({
            "type": "image",
            "source": {"type": "base64", "media_type": "image/png", "data": "PNG"},
        });
        assert_eq!(parse(serde_json::json!([picture, appended])), None);
    }

    #[test]
    fn parse_user_message_text_returns_none_for_image_only_content() {
        let json = br#"{
            "tug_session_id":"abc",
            "type":"user_message",
            "content":[
                {"type":"image","source":{"type":"base64","media_type":"image/png","data":"PNG"}}
            ]
        }"#;
        assert_eq!(parse_user_message_text(json), None);
    }

    #[test]
    fn parse_user_message_text_returns_none_for_other_types() {
        let json = br#"{"tug_session_id":"abc","type":"interrupt"}"#;
        assert_eq!(parse_user_message_text(json), None);
        let json = br#"{"tug_session_id":"abc","type":"tool_approval","request_id":"r","decision":"allow"}"#;
        assert_eq!(parse_user_message_text(json), None);
    }

    #[test]
    fn parse_user_message_text_returns_none_for_empty_text() {
        let json = br#"{"tug_session_id":"abc","type":"user_message","text":"","attachments":[]}"#;
        assert_eq!(parse_user_message_text(json), None);
    }

    #[test]
    fn parse_user_message_text_returns_none_for_malformed_json() {
        assert_eq!(parse_user_message_text(b"not json"), None);
    }

    // ---- inject_replay_telemetry --------------------------------------

    fn sample_telemetry_row(msg_id: &str) -> crate::session_ledger::TurnTelemetryRow {
        crate::session_ledger::TurnTelemetryRow {
            session_id: "s1".to_string(),
            msg_id: msg_id.to_string(),
            input_tokens: 100,
            output_tokens: 50,
            cache_creation_input_tokens: 10,
            cache_read_input_tokens: 20,
            total_cost_usd: 0.0123,
            wall_clock_ms: 4_000,
            awaiting_approval_ms: 200,
            transport_downtime_ms: 100,
            active_ms: 3_700,
            ttft_ms: Some(150),
            ttftc_ms: Some(300),
            reconnect_count: 0,
            max_stream_gap_ms: 90,
            ended_at: 1_000,
            session_init_tokens: Some(18_575),
        }
    }

    /// A `turn_complete` carrying tugcode's JSONL-authoritative
    /// telemetry (cost + sessionInitTokens + turnEndReason + zero
    /// timing) — the line shape the overlay augments.
    fn turn_complete_with_jsonl_telemetry() -> Vec<u8> {
        serde_json::json!({
            "type": "turn_complete",
            "msg_id": "msg-A",
            "seq": 1,
            "result": "success",
            "telemetry": {
                "cost": {
                    "inputTokens": 7,
                    "outputTokens": 8,
                    "cacheCreationInputTokens": 9,
                    "cacheReadInputTokens": 11,
                    "totalCostUsd": 0,
                },
                "wallClockMs": 0,
                "awaitingApprovalMs": 0,
                "transportDowntimeMs": 0,
                "activeMs": 0,
                "ttftMs": serde_json::Value::Null,
                "ttftcMs": serde_json::Value::Null,
                "reconnectCount": 0,
                "maxStreamGapMs": 0,
                "sessionInitTokens": 4_130,
                "turnEndReason": "complete",
            },
            "ipc_version": 2,
        })
        .to_string()
        .into_bytes()
    }

    #[test]
    fn inject_replay_telemetry_overlays_timing_and_preserves_jsonl_cost() {
        // Row-present overlay onto a line that ALREADY carries the
        // JSONL-authoritative cost: the cost must survive byte-for-byte
        // (Risk R02, refute direction) AND every timing key must equal
        // the row's value (the add direction — guards a TIME-popover
        // regression for row-present sessions).
        let line = turn_complete_with_jsonl_telemetry();
        let before: serde_json::Value = serde_json::from_slice(&line).unwrap();
        let mut map = std::collections::HashMap::new();
        map.insert("msg-A".to_string(), sample_telemetry_row("msg-A"));
        let (out, injected) = inject_replay_telemetry(&line, &map);
        assert_eq!(injected, 1);
        let parsed: serde_json::Value = serde_json::from_slice(&out).unwrap();
        let telemetry = parsed.get("telemetry").expect("telemetry present");

        // Cost UNCHANGED — the JSONL value, NOT the row's (100/50/10/20).
        assert_eq!(telemetry["cost"], before["telemetry"]["cost"]);
        assert_eq!(telemetry["cost"]["inputTokens"], 7);
        // sessionInitTokens UNCHANGED — JSONL value, not the row's 18_575.
        assert_eq!(telemetry["sessionInitTokens"], 4_130);
        // turnEndReason UNTOUCHED.
        assert_eq!(telemetry["turnEndReason"], "complete");

        // Timing OVERLAID from the row.
        assert_eq!(telemetry["wallClockMs"], 4_000);
        assert_eq!(telemetry["awaitingApprovalMs"], 200);
        assert_eq!(telemetry["transportDowntimeMs"], 100);
        assert_eq!(telemetry["activeMs"], 3_700);
        assert_eq!(telemetry["ttftMs"], 150);
        assert_eq!(telemetry["ttftcMs"], 300);
        assert_eq!(telemetry["reconnectCount"], 0);
        assert_eq!(telemetry["maxStreamGapMs"], 90);
        // The end the card saw, for the prompts pressed around it.
        assert_eq!(telemetry["endedAt"], 1_000);

        // Original top-level fields preserved.
        assert_eq!(parsed["type"], "turn_complete");
        assert_eq!(parsed["msg_id"], "msg-A");
        assert_eq!(parsed["result"], "success");
    }

    #[test]
    fn only_a_successful_turn_complete_raises_the_unread_mark() {
        assert!(turn_complete_succeeded(
            r#"{"type":"turn_complete","msg_id":"m","seq":1,"result":"success"}"#
        ));
        // tugcode's default when the result carried no value.
        assert!(turn_complete_succeeded(
            r#"{"type":"turn_complete","msg_id":"m"}"#
        ));
        assert!(!turn_complete_succeeded(
            r#"{"type":"turn_complete","msg_id":"m","result":"error"}"#
        ));
        assert!(!turn_complete_succeeded(
            r#"{"type":"turn_complete","msg_id":"m","result":"success","is_api_error":true}"#
        ));
        assert!(!turn_complete_succeeded("not json"));
    }

    #[test]
    fn inject_replay_telemetry_legacy_no_telemetry_attaches_timing_only() {
        // A legacy turn_complete with NO telemetry object (a tugcode
        // predating the cost-on-replay emit): timing is attached, but
        // no cost is invented — the JSONL is the only cost source.
        let line = br#"{"type":"turn_complete","msg_id":"msg-A","seq":1,"result":"success","ipc_version":2}"#;
        let mut map = std::collections::HashMap::new();
        map.insert("msg-A".to_string(), sample_telemetry_row("msg-A"));
        let (out, injected) = inject_replay_telemetry(line, &map);
        assert_eq!(injected, 1);
        let parsed: serde_json::Value = serde_json::from_slice(&out).unwrap();
        let telemetry = parsed
            .get("telemetry")
            .expect("timing-only telemetry attached");
        assert_eq!(telemetry["wallClockMs"], 4_000);
        assert_eq!(telemetry["activeMs"], 3_700);
        // No cost invented from the row.
        assert!(telemetry.get("cost").is_none());
        assert!(telemetry.get("sessionInitTokens").is_none());
    }

    #[test]
    fn inject_replay_telemetry_serializes_null_ttft_fields() {
        let line = turn_complete_with_jsonl_telemetry();
        let mut row = sample_telemetry_row("msg-A");
        row.ttft_ms = None;
        row.ttftc_ms = None;
        let mut map = std::collections::HashMap::new();
        map.insert("msg-A".to_string(), row);
        let (out, _) = inject_replay_telemetry(&line, &map);
        let parsed: serde_json::Value = serde_json::from_slice(&out).unwrap();
        assert!(parsed["telemetry"]["ttftMs"].is_null());
        assert!(parsed["telemetry"]["ttftcMs"].is_null());
    }

    #[test]
    fn inject_replay_telemetry_passes_through_on_miss() {
        // No row for this msg_id — line returns unchanged (the
        // client reducer's zero-derived block applies, per the
        // "no retroactive backfill" caveat in #step-20-3-4).
        let line = br#"{"type":"turn_complete","msg_id":"unknown","seq":1,"result":"success","ipc_version":2}"#;
        let map: std::collections::HashMap<String, crate::session_ledger::TurnTelemetryRow> =
            std::collections::HashMap::new();
        let (out, injected) = inject_replay_telemetry(line, &map);
        assert_eq!(out, line.to_vec());
        assert_eq!(injected, 0);
    }

    #[test]
    fn inject_replay_telemetry_passes_through_on_no_msg_id() {
        // A turn_complete without msg_id has nothing to look up;
        // pass through unchanged.
        let line = br#"{"type":"turn_complete","seq":1,"result":"success","ipc_version":2}"#;
        let mut map = std::collections::HashMap::new();
        map.insert("msg-A".to_string(), sample_telemetry_row("msg-A"));
        let (out, injected) = inject_replay_telemetry(line, &map);
        assert_eq!(out, line.to_vec());
        assert_eq!(injected, 0);
    }

    #[test]
    fn inject_replay_telemetry_overlays_every_turn_in_a_replay_batch() {
        // The shape cold replay actually emits: committed-turn frames
        // flushed as one `replay_batch` wire line. Each inner
        // `turn_complete` with a persisted row gets its timing; the
        // non-turn frames ride along untouched.
        let batch = serde_json::json!({
            "type": "replay_batch",
            "frames": [
                { "type": "assistant_text", "msg_id": "msg-A", "text": "hello" },
                { "type": "turn_complete", "msg_id": "msg-A", "seq": 1, "result": "success" },
                { "type": "turn_complete", "msg_id": "msg-B", "seq": 2, "result": "success" },
                { "type": "turn_complete", "msg_id": "msg-none", "seq": 3, "result": "success" },
            ],
            "ipc_version": 2,
        })
        .to_string()
        .into_bytes();
        let mut map = std::collections::HashMap::new();
        map.insert("msg-A".to_string(), sample_telemetry_row("msg-A"));
        let mut row_b = sample_telemetry_row("msg-B");
        row_b.active_ms = 11_000;
        map.insert("msg-B".to_string(), row_b);

        let (out, injected) = inject_replay_telemetry(&batch, &map);
        assert_eq!(injected, 2);
        let parsed: serde_json::Value = serde_json::from_slice(&out).unwrap();
        let frames = parsed["frames"].as_array().expect("frames array");

        // The `assistant_text` frame shares msg-A's id but is not a
        // turn boundary — no telemetry is attached to it.
        assert!(frames[0].get("telemetry").is_none());
        assert_eq!(frames[1]["telemetry"]["activeMs"], 3_700);
        assert_eq!(frames[1]["telemetry"]["wallClockMs"], 4_000);
        assert_eq!(frames[2]["telemetry"]["activeMs"], 11_000);
        // No row for msg-none — that frame is left as it arrived.
        assert!(frames[3].get("telemetry").is_none());
        assert_eq!(parsed["ipc_version"], 2);
    }

    #[test]
    fn inject_replay_telemetry_passes_through_a_batch_with_no_matching_turn() {
        // Nothing to overlay — the original bytes forward untouched
        // rather than round-tripping through serde.
        let batch = br#"{"type":"replay_batch","frames":[{"type":"turn_complete","msg_id":"msg-unknown","seq":1}],"ipc_version":2}"#;
        let mut map = std::collections::HashMap::new();
        map.insert("msg-A".to_string(), sample_telemetry_row("msg-A"));
        let (out, injected) = inject_replay_telemetry(batch, &map);
        assert_eq!(out, batch.to_vec());
        assert_eq!(injected, 0);
    }

    #[test]
    fn inject_replay_telemetry_passes_through_on_malformed_json() {
        let line = b"not json at all";
        let map: std::collections::HashMap<String, crate::session_ledger::TurnTelemetryRow> =
            std::collections::HashMap::new();
        let (out, injected) = inject_replay_telemetry(line, &map);
        assert_eq!(out, line.to_vec());
        assert_eq!(injected, 0);
    }

    // ---- settled runs on replay ---------------------------------------

    #[test]
    fn tool_result_ids_reads_a_line_and_every_frame_of_a_batch() {
        let single =
            br#"{"type":"tool_result","tool_use_id":"toolu_1","output":"","is_error":false}"#;
        assert_eq!(tool_result_ids(single), ["toolu_1"]);
        let batch = serde_json::json!({
            "type": "replay_batch",
            "frames": [
                { "type": "tool_use", "tool_use_id": "toolu_1", "tool_name": "Bash" },
                { "type": "tool_result", "tool_use_id": "toolu_1", "output": "" },
                { "type": "assistant_text", "msg_id": "m", "text": "a \"type\":\"tool_result\" quoted" },
                { "type": "tool_result", "tool_use_id": "toolu_2", "output": "" },
                { "type": "tool_result", "tool_use_id": "", "output": "" },
            ],
            "ipc_version": 2,
        })
        .to_string()
        .into_bytes();
        assert_eq!(tool_result_ids(&batch), ["toolu_1", "toolu_2"]);
        assert!(tool_result_ids(b"not json").is_empty());
        assert!(tool_result_ids(br#"{"type":"turn_complete","msg_id":"m"}"#).is_empty());
    }

    #[test]
    fn bash_call_ids_reads_only_bash_calls() {
        let batch = serde_json::json!({
            "type": "replay_batch",
            "frames": [
                { "type": "tool_use", "tool_use_id": "toolu_1", "tool_name": "Bash" },
                { "type": "tool_use", "tool_use_id": "toolu_2", "tool_name": "Read" },
                { "type": "tool_result", "tool_use_id": "toolu_3", "output": "" },
                { "type": "tool_use", "tool_use_id": "toolu_4", "tool_name": "Bash" },
            ],
        })
        .to_string()
        .into_bytes();
        assert_eq!(bash_call_ids(&batch), ["toolu_1", "toolu_4"]);
        assert!(bash_call_ids(b"not json").is_empty());
    }

    #[test]
    fn settled_runs_frame_gives_each_calls_runs_back_as_written() {
        let calls = vec![
            (
                "toolu_1".to_string(),
                br#"[{"run_id":"r","unit":"file"}]"#.to_vec(),
            ),
            ("toolu_bad".to_string(), b"not json".to_vec()),
        ];
        let frame: serde_json::Value = serde_json::from_slice(&settled_runs_frame(&calls)).unwrap();
        assert_eq!(
            frame,
            serde_json::json!({
                "type": "settled_runs",
                "calls": [{"tool_use_id": "toolu_1", "runs": [{"run_id": "r", "unit": "file"}]}],
            })
        );
    }

    /// Feed `frames` to the real relay as tugcode's lines, over `ledger`, and
    /// return every frame it forwarded.
    async fn relayed(
        ledger: Arc<crate::session_ledger::SessionLedger>,
        frames: &[&str],
    ) -> Vec<serde_json::Value> {
        use crate::feeds::agent_supervisor::CountingSessionsRecorder;
        use crate::feeds::workspace_registry::WorkspaceKey;

        let handle = crate::ledger_handle::LedgerHandle::new(ledger);

        let tug_session_id = TugSessionId::new("tug-settled".to_string());
        let ledger_entry = Arc::new(Mutex::new(
            crate::feeds::agent_supervisor::LedgerEntry::new(
                tug_session_id.clone(),
                WorkspaceKey::from_test_str("ws-test"),
                PathBuf::from("/proj"),
                SessionMode::Resume,
                CrashBudget::new(3, Duration::from_secs(60)),
            ),
        ));
        ledger_entry.lock().await.engine_session_id = Some("claude-1".to_string());
        let recorder: Arc<dyn SessionsRecorder> = Arc::new(CountingSessionsRecorder::new(&[]));
        let (_input_tx, mut input_rx) = mpsc::channel::<Frame>(16);
        let (merger_tx, mut merger_rx) = mpsc::channel::<Frame>(256);
        let (state_tx, _state_rx) = broadcast::channel::<Frame>(64);
        let cancel = CancellationToken::new();
        let (relay_stdin_w, _tugcode_stdin_r) = tokio::io::duplex(64 * 1024);
        let (relay_stdout_r, mut feed_w) = tokio::io::duplex(256 * 1024);
        let reader: Box<dyn AsyncRead + Send + Unpin> = Box::new(relay_stdout_r);
        let lines = BufReader::new(reader).lines();
        let relay = tokio::spawn(async move {
            relay_session_io(
                &tug_session_id,
                &ledger_entry,
                &mut input_rx,
                &merger_tx,
                &state_tx,
                None,
                Box::new(relay_stdin_w),
                lines,
                "/proj",
                &recorder,
                Some(&handle),
                &crate::feeds::changeset::ChangesetBumper::disconnected(),
                &cancel,
            )
            .await
        });

        for frame in frames {
            feed_w.write_all(frame.as_bytes()).await.expect("write");
            feed_w.write_all(b"\n").await.expect("write newline");
        }
        drop(feed_w);
        let _ = relay.await.expect("relay task");

        let mut forwarded = Vec::new();
        while let Ok(frame) = merger_rx.try_recv() {
            if let Ok(value) = serde_json::from_slice(&frame.payload) {
                forwarded.push(value);
            }
        }
        forwarded
    }

    /// End to end through the real relay: a call's recorded runs follow the
    /// replayed line that carried its `tool_result`, spliced like every
    /// CODE_OUTPUT frame; a live `tool_result` outside the bracket brings
    /// nothing back.
    #[tokio::test]
    async fn a_replayed_tool_result_is_followed_by_its_recorded_runs() {
        let ledger =
            Arc::new(crate::session_ledger::SessionLedger::open_in_memory().expect("ledger"));
        ledger
            .record_settled_runs(
                "toolu_R",
                "claude-1",
                br#"[{"run_id":"r","unit":"file","units":[]}]"#,
                1,
            )
            .expect("record");
        let forwarded = relayed(
            ledger,
            &[
                r#"{"type":"protocol_ack"}"#,
                r#"{"type":"replay_started"}"#,
                r#"{"type":"tool_result","tool_use_id":"toolu_R","output":"","is_error":false}"#,
                r#"{"type":"replay_complete","count":0,"firstLoadedTurnIndex":0,"totalTurns":0,"hasOlder":false,"ipc_version":2}"#,
                r#"{"type":"tool_result","tool_use_id":"toolu_R","output":"","is_error":false}"#,
            ],
        )
        .await;

        let mut kinds = Vec::new();
        let mut restore = None;
        for value in forwarded {
            let kind = value["type"].as_str().unwrap_or("").to_string();
            if kind == "settled_runs" {
                restore = Some(value.clone());
            }
            if matches!(
                kind.as_str(),
                "tool_result" | "settled_runs" | "replay_complete"
            ) {
                kinds.push(kind);
            }
        }
        assert_eq!(
            kinds,
            [
                "tool_result",
                "settled_runs",
                "replay_complete",
                "tool_result"
            ],
            "the recorded runs follow the replayed result, and only that one"
        );
        let restore = restore.unwrap();
        assert_eq!(restore["tug_session_id"], "tug-settled");
        assert_eq!(restore["calls"][0]["tool_use_id"], "toolu_R");
        assert_eq!(restore["calls"][0]["runs"][0]["run_id"], "r");
    }

    /// A call still running when its card reloads replays with no
    /// `tool_result`, so the line written for it follows the `tool_use`. A
    /// live `tool_use` outside the bracket brings nothing back.
    #[tokio::test]
    async fn a_replayed_running_call_is_followed_by_its_written_line() {
        let ledger =
            Arc::new(crate::session_ledger::SessionLedger::open_in_memory().expect("ledger"));
        ledger
            .record_command_description("toolu_W", "claude-1", "Run the tests", 1)
            .expect("record");
        let call = r#"{"type":"tool_use","msg_id":"m","seq":1,"tool_name":"Bash","tool_use_id":"toolu_W","input":{"command":"just test"},"ipc_version":2}"#;
        let forwarded = relayed(
            ledger,
            &[
                r#"{"type":"protocol_ack"}"#,
                r#"{"type":"replay_started"}"#,
                call,
                r#"{"type":"replay_complete","count":0,"firstLoadedTurnIndex":0,"totalTurns":0,"hasOlder":false,"ipc_version":2}"#,
                call,
            ],
        )
        .await;
        let kinds: Vec<&str> = forwarded
            .iter()
            .filter_map(|frame| frame["type"].as_str())
            .filter(|kind| {
                matches!(
                    *kind,
                    "tool_use" | "command_descriptions" | "replay_complete"
                )
            })
            .collect();
        assert_eq!(
            kinds,
            [
                "tool_use",
                "command_descriptions",
                "replay_complete",
                "tool_use"
            ]
        );
        let restore = forwarded
            .iter()
            .find(|frame| frame["type"] == "command_descriptions")
            .unwrap();
        assert_eq!(restore["tug_session_id"], "tug-settled");
        assert_eq!(restore["calls"][0]["tool_use_id"], "toolu_W");
        assert_eq!(restore["calls"][0]["text"], "Run the tests");
    }

    /// A replayed prompt carries when the user pressed send, alone on its line
    /// or in a batch. One with no recorded press goes as tugcode wrote it, and
    /// so does one outside the bracket.
    #[tokio::test]
    async fn a_replayed_prompt_carries_when_it_was_pressed() {
        let ledger =
            Arc::new(crate::session_ledger::SessionLedger::open_in_memory().expect("ledger"));
        for (id, at) in [("sub-1", 100), ("sub-2", 200)] {
            ledger.record_prompt_press(id, "s", at).expect("record");
        }
        let prompt = |id: &str| {
            format!(
                r#"{{"type":"add_user_message","content":[],"timestamp":900,"submissionId":"{id}","ipc_version":2}}"#
            )
        };
        let batch = format!(
            r#"{{"type":"replay_batch","frames":[{},{}],"ipc_version":2}}"#,
            prompt("sub-2"),
            prompt("sub-3")
        );
        let forwarded = relayed(
            ledger,
            &[
                r#"{"type":"protocol_ack"}"#,
                r#"{"type":"replay_started"}"#,
                &prompt("sub-1"),
                &batch,
                r#"{"type":"replay_complete","count":0,"firstLoadedTurnIndex":0,"totalTurns":0,"hasOlder":false,"ipc_version":2}"#,
                &prompt("sub-1"),
            ],
        )
        .await;
        let read = |frame: &serde_json::Value| {
            (
                frame["submissionId"].as_str().unwrap_or("").to_owned(),
                frame["submittedAt"].as_i64(),
                frame["timestamp"].as_i64(),
            )
        };
        let prompts: Vec<_> = forwarded
            .iter()
            .flat_map(|frame| match frame["frames"].as_array() {
                Some(frames) => frames.clone(),
                None => vec![frame.clone()],
            })
            .filter(|frame| frame["type"] == "add_user_message")
            .map(|frame| read(&frame))
            .collect();
        assert_eq!(
            prompts,
            [
                ("sub-1".to_owned(), Some(100), Some(900)),
                ("sub-2".to_owned(), Some(200), Some(900)),
                ("sub-3".to_owned(), None, Some(900)),
                ("sub-1".to_owned(), None, Some(900)),
            ]
        );
    }

    /// The lines of finished work come back after the replayed `tool_use`
    /// that ends each stretch, whatever the tool, and never outside the
    /// bracket.
    #[tokio::test]
    async fn a_replayed_stretch_is_followed_by_its_written_line() {
        use crate::work_summaries::{WorkKey, WorkScope, WorkSummary};
        let ledger =
            Arc::new(crate::session_ledger::SessionLedger::open_in_memory().expect("ledger"));
        ledger
            .record_work_summary(
                "claude-1",
                &WorkSummary {
                    key: WorkKey {
                        scope: WorkScope::Row,
                        first_call: "toolu_1".to_owned(),
                        last_call: "toolu_2".to_owned(),
                    },
                    text: "Traced the inset".to_owned(),
                },
                1,
            )
            .expect("record");
        let call = |id: &str| {
            format!(
                r#"{{"type":"tool_use","msg_id":"m","seq":1,"tool_name":"Read","tool_use_id":"{id}","input":{{"file_path":"a.ts"}},"ipc_version":2}}"#
            )
        };
        let (first, last) = (call("toolu_1"), call("toolu_2"));
        let forwarded = relayed(
            ledger,
            &[
                r#"{"type":"protocol_ack"}"#,
                r#"{"type":"replay_started"}"#,
                &first,
                &last,
                r#"{"type":"replay_complete","count":0,"firstLoadedTurnIndex":0,"totalTurns":0,"hasOlder":false,"ipc_version":2}"#,
                &last,
            ],
        )
        .await;
        let kinds: Vec<&str> = forwarded
            .iter()
            .filter_map(|frame| frame["type"].as_str())
            .filter(|kind| matches!(*kind, "tool_use" | "work_summaries" | "replay_complete"))
            .collect();
        assert_eq!(
            kinds,
            [
                "tool_use",
                "tool_use",
                "work_summaries",
                "replay_complete",
                "tool_use"
            ]
        );
        let restore = forwarded
            .iter()
            .find(|frame| frame["type"] == "work_summaries")
            .unwrap();
        assert_eq!(restore["tug_session_id"], "tug-settled");
        assert_eq!(restore["summaries"][0]["first_call"], "toolu_1");
        assert_eq!(restore["summaries"][0]["text"], "Traced the inset");
    }

    // ---- parse_session_title ------------------------------------------

    #[test]
    fn session_title_parses_and_rejects_the_empty_cases() {
        assert_eq!(
            parse_session_title(br#"{"type":"session_title","title":"Parser bug"}"#),
            Some("Parser bug".to_owned())
        );
        assert_eq!(
            parse_session_title(br#"{"type":"session_title","title":"  padded  "}"#),
            Some("padded".to_owned())
        );
        assert_eq!(
            parse_session_title(br#"{"type":"session_title","title":"   "}"#),
            None
        );
        assert_eq!(parse_session_title(br#"{"type":"session_title"}"#), None);
        assert_eq!(parse_session_title(b"not json"), None);
    }

    // ---- merge_and_persist_system_metadata ----------------------------

    fn live_system_metadata_line(model: &str) -> Vec<u8> {
        // Mirror what `tugcode/src/session.ts:511-528` emits — rich
        // payload, suffixed model.
        serde_json::json!({
            "type": "system_metadata",
            "session_id": "sess-1",
            "cwd": "/home/user/project",
            "tools": ["Read", "Bash"],
            "model": model,
            "permissionMode": "default",
            "slash_commands": ["help"],
            "plugins": [],
            "agents": [],
            "skills": ["tugplug:plan"],
            "mcp_servers": [],
            "version": "2.1.105",
            "output_style": "",
            "fast_mode_state": "",
            "apiKeySource": "anthropic",
            "ipc_version": 2,
        })
        .to_string()
        .into_bytes()
    }

    fn replay_system_metadata_line(model: &str) -> Vec<u8> {
        // Mirror what `tugcode/src/replay.ts:989-1006` synthesizes —
        // bare model, every other field empty / empty-array.
        serde_json::json!({
            "type": "system_metadata",
            "session_id": "sess-1",
            "cwd": "",
            "tools": [],
            "model": model,
            "permissionMode": "",
            "slash_commands": [],
            "plugins": [],
            "agents": [],
            "skills": [],
            "mcp_servers": [],
            "version": "",
            "output_style": "",
            "fast_mode_state": "",
            "apiKeySource": "",
            "ipc_version": 2,
        })
        .to_string()
        .into_bytes()
    }

    fn test_tug_session_id() -> TugSessionId {
        TugSessionId::new("test-tug-session")
    }

    #[test]
    fn merge_and_persist_writes_first_observation_verbatim() {
        let ledger = crate::session_ledger::SessionLedger::open_in_memory().unwrap();
        let tug_id = test_tug_session_id();
        let line = live_system_metadata_line("claude-opus-4-7[1m]");
        let out = merge_and_persist_system_metadata(&line, &ledger, "sess-1", &tug_id);
        // Output line carries the full payload.
        let parsed: serde_json::Value = serde_json::from_slice(&out).unwrap();
        assert_eq!(parsed["model"], "claude-opus-4-7[1m]");
        assert_eq!(parsed["cwd"], "/home/user/project");
        // Ledger holds the same payload.
        let row = ledger.get_session_metadata("sess-1").unwrap().unwrap();
        let persisted: serde_json::Value = serde_json::from_slice(&row.payload).unwrap();
        assert_eq!(persisted["model"], "claude-opus-4-7[1m]");
    }

    #[test]
    fn merge_and_persist_preserves_suffix_on_replay_after_live() {
        // The canary case. Live arrives first, then a bare-model
        // replay-synthesized payload. Without the merge, the wire
        // delivered to the client would carry the bare name and the
        // window-utilization gauge would regress 1M → 200k.
        let ledger = crate::session_ledger::SessionLedger::open_in_memory().unwrap();
        let tug_id = test_tug_session_id();

        let live = live_system_metadata_line("claude-opus-4-7[1m]");
        let _ = merge_and_persist_system_metadata(&live, &ledger, "sess-1", &tug_id);

        let replay = replay_system_metadata_line("claude-opus-4-7");
        let out = merge_and_persist_system_metadata(&replay, &ledger, "sess-1", &tug_id);

        let parsed: serde_json::Value = serde_json::from_slice(&out).unwrap();
        assert_eq!(
            parsed["model"], "claude-opus-4-7[1m]",
            "bridge intercept must preserve the [1m] suffix across resume",
        );
        // And the persisted payload retains the suffix.
        let row = ledger.get_session_metadata("sess-1").unwrap().unwrap();
        let persisted: serde_json::Value = serde_json::from_slice(&row.payload).unwrap();
        assert_eq!(persisted["model"], "claude-opus-4-7[1m]");
    }

    #[test]
    fn merge_and_persist_preserves_non_empty_fields_on_replay() {
        let ledger = crate::session_ledger::SessionLedger::open_in_memory().unwrap();
        let tug_id = test_tug_session_id();

        let _ = merge_and_persist_system_metadata(
            &live_system_metadata_line("claude-opus-4-7[1m]"),
            &ledger,
            "sess-1",
            &tug_id,
        );

        let replay = replay_system_metadata_line("claude-opus-4-7");
        let out = merge_and_persist_system_metadata(&replay, &ledger, "sess-1", &tug_id);

        let parsed: serde_json::Value = serde_json::from_slice(&out).unwrap();
        assert_eq!(parsed["cwd"], "/home/user/project");
        assert_eq!(parsed["permissionMode"], "default");
        assert_eq!(parsed["version"], "2.1.105");
        assert_eq!(parsed["apiKeySource"], "anthropic");
        // Array fields too.
        assert_eq!(parsed["tools"].as_array().unwrap().len(), 2);
        assert_eq!(parsed["slash_commands"].as_array().unwrap().len(), 1);
        assert_eq!(parsed["skills"].as_array().unwrap().len(), 1);
    }

    #[test]
    fn merge_and_persist_passes_through_on_malformed_incoming() {
        let ledger = crate::session_ledger::SessionLedger::open_in_memory().unwrap();
        let tug_id = test_tug_session_id();
        let line = b"not valid json";
        let out = merge_and_persist_system_metadata(line, &ledger, "sess-1", &tug_id);
        assert_eq!(
            out,
            line.to_vec(),
            "malformed incoming returns the line unchanged"
        );
        // And nothing was written to the ledger.
        assert!(ledger.get_session_metadata("sess-1").unwrap().is_none());
    }

    #[test]
    fn merge_and_persist_passes_through_when_incoming_is_not_an_object() {
        // The merge returns an empty map for a non-object incoming;
        // the helper detects that and forwards unchanged rather than
        // emitting `{}` on the wire.
        let ledger = crate::session_ledger::SessionLedger::open_in_memory().unwrap();
        let tug_id = test_tug_session_id();
        let line = br#""just a string""#;
        let out = merge_and_persist_system_metadata(line, &ledger, "sess-1", &tug_id);
        assert_eq!(out, line.to_vec());
        assert!(ledger.get_session_metadata("sess-1").unwrap().is_none());
    }

    #[test]
    fn merge_and_persist_idempotent_on_repeat_writes() {
        // Steady-state operation: the same payload is forwarded
        // multiple times (e.g., reconnect → live session_init → live
        // session_init again). The merged output is byte-stable and
        // the ledger row is overwritten with the same bytes.
        let ledger = crate::session_ledger::SessionLedger::open_in_memory().unwrap();
        let tug_id = test_tug_session_id();
        let line = live_system_metadata_line("claude-opus-4-7[1m]");
        let out1 = merge_and_persist_system_metadata(&line, &ledger, "sess-1", &tug_id);
        let out2 = merge_and_persist_system_metadata(&line, &ledger, "sess-1", &tug_id);
        let parsed1: serde_json::Value = serde_json::from_slice(&out1).unwrap();
        let parsed2: serde_json::Value = serde_json::from_slice(&out2).unwrap();
        assert_eq!(parsed1, parsed2);
    }

    #[test]
    fn merge_and_persist_upgrades_when_suffix_arrives_second() {
        // Symmetric edge: bare arrives first, suffix arrives second.
        // The wire must surface the upgrade so the client window-
        // utilization gauge picks up 1M.
        let ledger = crate::session_ledger::SessionLedger::open_in_memory().unwrap();
        let tug_id = test_tug_session_id();
        let _ = merge_and_persist_system_metadata(
            &replay_system_metadata_line("claude-opus-4-7"),
            &ledger,
            "sess-1",
            &tug_id,
        );
        let out = merge_and_persist_system_metadata(
            &live_system_metadata_line("claude-opus-4-7[1m]"),
            &ledger,
            "sess-1",
            &tug_id,
        );
        let parsed: serde_json::Value = serde_json::from_slice(&out).unwrap();
        assert_eq!(parsed["model"], "claude-opus-4-7[1m]");
    }

    // ---- token life ----

    /// A clock that reads one instant, so a test places a token's expiry
    /// against it instead of against the machine's.
    struct FixedClock(i64);

    impl Clock for FixedClock {
        fn now_unix(&self) -> i64 {
            self.0
        }
    }

    const NOW: i64 = 1_800_000_000;

    /// The test's end of one spawned child: it plays tugcode.
    struct FakeChild {
        stdin: Lines<BufReader<tokio::io::DuplexStream>>,
        stdout: tokio::io::DuplexStream,
    }

    impl FakeChild {
        /// Answer the handshake and announce the conversation.
        async fn come_up(&mut self, thread: &str) {
            let init = self.next_input().await.expect("protocol_init");
            assert!(init.contains("protocol_init"), "{init}");
            self.say(r#"{"type":"protocol_ack","version":1}"#).await;
            self.say(&init_line(thread)).await;
        }

        async fn say(&mut self, line: &str) {
            self.stdout.write_all(line.as_bytes()).await.unwrap();
            self.stdout.write_all(b"\n").await.unwrap();
        }

        /// The next line the bridge wrote, or `None` once it closed stdin.
        async fn next_input(&mut self) -> Option<String> {
            self.stdin.next_line().await.unwrap()
        }
    }

    /// Hands each spawn's far end to the test and keeps what was asked for.
    struct DuplexSpawner {
        requests: Arc<parking_lot::Mutex<Vec<SpawnRequest>>>,
        children: mpsc::UnboundedSender<FakeChild>,
    }

    impl ChildSpawner for DuplexSpawner {
        fn spawn_child(&self, request: SpawnRequest) -> SpawnFuture {
            self.requests.lock().push(request);
            let (in_w, in_r) = tokio::io::duplex(1 << 16);
            let (out_w, out_r) = tokio::io::duplex(1 << 16);
            let _ = self.children.send(FakeChild {
                stdin: BufReader::new(in_r).lines(),
                stdout: out_w,
            });
            Box::pin(async move {
                Ok(SessionChild {
                    stdin: Box::new(in_w),
                    stdout: Box::new(out_r),
                    pid: None,
                    _keepalive: Box::new(()),
                    stderr_tail: Arc::new(parking_lot::Mutex::new(VecDeque::new())),
                })
            })
        }
    }

    struct TokenLife {
        entry: Arc<Mutex<LedgerEntry>>,
        requests: Arc<parking_lot::Mutex<Vec<SpawnRequest>>>,
        children: mpsc::UnboundedReceiver<FakeChild>,
        input: mpsc::Sender<Frame>,
        merger: mpsc::Receiver<Frame>,
        states: broadcast::Receiver<Frame>,
        control: broadcast::Receiver<Frame>,
        cancel: CancellationToken,
        bridge: tokio::task::JoinHandle<()>,
        account: watch::Sender<Option<InUse>>,
    }

    impl TokenLife {
        /// A Codex session's bridge whose spawns are handed tokens expiring
        /// at `expiries`, in order, read against a clock standing at `NOW`.
        fn start(expiries: Vec<Result<i64, Readiness>>) -> Self {
            Self::start_on(
                expiries
                    .into_iter()
                    .map(|expiry| {
                        expiry.map(|at| OpenaiCredential::plan("probe-token".to_string(), at))
                    })
                    .collect(),
            )
        }

        /// As `start`, with the credentials themselves.
        fn start_on(credentials: Vec<Result<OpenaiCredential, Readiness>>) -> Self {
            let tug_id = TugSessionId::new("sess-token-life");
            let mut entry = LedgerEntry::new(
                tug_id.clone(),
                crate::feeds::workspace_registry::WorkspaceKey::from_test_str(env!(
                    "CARGO_MANIFEST_DIR"
                )),
                PathBuf::from(env!("CARGO_MANIFEST_DIR")),
                SessionMode::New,
                CrashBudget::new(1, Duration::from_secs(60)),
            );
            entry.engine = Engine::parse("codex").unwrap();
            entry.spawn_state = SpawnState::Spawning;
            entry.clock = Arc::new(FixedClock(NOW));
            let entry = Arc::new(Mutex::new(entry));
            let requests = Arc::new(parking_lot::Mutex::new(Vec::new()));
            let (children_tx, children) = mpsc::unbounded_channel();
            let (input, input_rx) = mpsc::channel::<Frame>(8);
            let (merger_tx, merger) = mpsc::channel::<Frame>(256);
            let (state_tx, states) = broadcast::channel::<Frame>(64);
            let (control_tx, control) = broadcast::channel::<Frame>(64);
            let cancel = CancellationToken::new();
            let account = watch::Sender::new(None);
            let bridge = tokio::spawn(run_session_bridge(
                tug_id,
                entry.clone(),
                input_rx,
                merger_tx,
                state_tx,
                Some(control_tx),
                Arc::new(DuplexSpawner {
                    requests: requests.clone(),
                    children: children_tx,
                }),
                PathBuf::from(env!("CARGO_MANIFEST_DIR")),
                SessionMode::New,
                Arc::new(crate::feeds::agent_supervisor::NoopSessionsRecorder),
                None,
                crate::feeds::changeset::ChangesetBumper::disconnected(),
                cancel.clone(),
                Duration::from_millis(1),
                AuthProbe::Credentials {
                    queue: Arc::new(parking_lot::Mutex::new(credentials.into())),
                    changes: account.subscribe(),
                },
                None,
            ));
            Self {
                entry,
                requests,
                children,
                input,
                merger,
                states,
                control,
                cancel,
                bridge,
                account,
            }
        }

        /// The first child, up and announced, with the entry live on it.
        async fn first_child(&mut self) -> FakeChild {
            let mut child = self.children.recv().await.expect("a first spawn");
            child.come_up("thread-1").await;
            loop {
                let frame = self.states.recv().await.expect("a state frame");
                if String::from_utf8_lossy(&frame.payload).contains("\"live\"") {
                    return child;
                }
            }
        }

        async fn send_prompt(&self, text: &str) {
            let line = format!(r#"{{"type":"user_message","text":"{text}"}}"#);
            self.input
                .send(Frame::new(FeedId::CODE_INPUT, line.into_bytes()))
                .await
                .unwrap();
        }

        /// Send a prompt as the dispatcher does: the turn is opened under
        /// the submission's id, or joined when one is open, and only then is
        /// the message forwarded.
        async fn dispatch_prompt(&self, text: &str, submission: &str) {
            {
                let mut entry = self.entry.lock().await;
                if !entry.turn_active() {
                    entry.stage_turn(Some(submission), true);
                }
            }
            let line = format!(
                r#"{{"type":"user_message","text":"{text}","submission_id":"{submission}"}}"#
            );
            self.input
                .send(Frame::new(FeedId::CODE_INPUT, line.into_bytes()))
                .await
                .unwrap();
        }

        /// Read what the bridge forwarded until a `turn_complete` passes.
        async fn forwarded_turn_complete(&mut self) -> String {
            loop {
                let frame = self.merger.recv().await.expect("a forwarded frame");
                let text = String::from_utf8_lossy(&frame.payload).into_owned();
                if text.contains("\"type\":\"turn_complete\"") {
                    return text;
                }
            }
        }

        async fn finish(self) {
            self.cancel.cancel();
            self.bridge.await.expect("the bridge ends");
        }
    }

    fn failed_turn(http_status: u16) -> String {
        format!(
            r#"{{"type":"turn_complete","msg_id":"m1","result":"error","is_api_error":true,"engine_error":{{"kind":"other","http_status":{http_status}}}}}"#
        )
    }

    #[tokio::test]
    async fn a_token_ten_minutes_from_expiry_forwards_the_prompt() {
        let mut life = TokenLife::start(vec![Ok(NOW + 600)]);
        let mut child = life.first_child().await;
        life.send_prompt("hello").await;
        let got = child.next_input().await.expect("the prompt is forwarded");
        assert!(got.contains("hello"), "{got}");
        assert_eq!(life.requests.lock().len(), 1);
        assert!(!life.entry.lock().await.planned_restart);
        life.finish().await;
    }

    #[tokio::test]
    async fn a_token_four_minutes_from_expiry_restarts_once_and_delivers_the_prompt() {
        let mut life = TokenLife::start(vec![Ok(NOW + 240), Ok(NOW + 3600)]);
        let mut first = life.first_child().await;
        life.send_prompt("hello").await;
        // The first child is never given the prompt: its stdin just closes.
        assert_eq!(first.next_input().await, None);

        let mut second = life.children.recv().await.expect("a second spawn");
        second.come_up("thread-1").await;
        let got = second.next_input().await.expect("the held prompt");
        assert!(got.contains("hello"), "{got}");

        {
            let requests = life.requests.lock();
            assert_eq!(requests.len(), 2);
            assert_eq!(requests[1].session_mode, SessionMode::Resume);
            assert_eq!(
                requests[1].resume_engine_session_id.as_deref(),
                Some("thread-1")
            );
            assert!(!requests[1].crash_respawn);
            assert_eq!(
                requests[1]
                    .openai_credential
                    .as_ref()
                    .and_then(|c| c.expires_at()),
                Some(NOW + 3600)
            );
        }
        let entry = life.entry.lock().await;
        assert!(!entry.crash_budget.is_exhausted(), "no crash was recorded");
        assert!(!entry.planned_restart);
        assert_eq!(entry.token_expires_at, Some(NOW + 3600));
        drop(entry);
        life.finish().await;
    }

    const OPENER: &str = "11111111-1111-4111-8111-111111111111";
    const JOINER: &str = "22222222-2222-4222-8222-222222222222";

    /// The dispatcher opens the turn before the relay sees the message, so
    /// this is the order every message a user sends arrives in.
    #[tokio::test]
    async fn a_prompt_whose_turn_the_dispatcher_opened_still_renews_the_sign_in() {
        for text in ["hello", "/compact"] {
            let mut life = TokenLife::start(vec![Ok(NOW - 1), Ok(NOW + 3600)]);
            let mut first = life.first_child().await;
            life.dispatch_prompt(text, OPENER).await;
            assert_eq!(first.next_input().await, None, "{text}");

            let mut second = life.children.recv().await.expect("a second spawn");
            second.come_up("thread-1").await;
            let got = second.next_input().await.expect("the held prompt");
            assert!(got.contains(text), "{got}");
            {
                let entry = life.entry.lock().await;
                assert!(entry.turn_active(), "the held prompt's turn is open again");
                assert_eq!(entry.turn_id(), Some(OPENER));
            }
            assert!(life.control.try_recv().is_err(), "nothing failed");
            life.finish().await;
        }
    }

    #[tokio::test]
    async fn a_message_sent_into_a_running_turn_never_restarts_the_child() {
        let mut life = TokenLife::start(vec![Ok(NOW + 240)]);
        let mut child = life.first_child().await;
        life.entry.lock().await.stage_turn(Some(OPENER), true);
        life.dispatch_prompt("steer", JOINER).await;
        let got = child.next_input().await.expect("the message is forwarded");
        assert!(got.contains("steer"), "{got}");
        assert_eq!(life.requests.lock().len(), 1);
        life.finish().await;
    }

    #[tokio::test]
    async fn input_that_arrives_during_a_restart_follows_the_held_prompt() {
        let mut life = TokenLife::start(vec![Ok(NOW + 240), Ok(NOW + 3600)]);
        let mut first = life.first_child().await;
        life.send_prompt("first").await;
        assert_eq!(first.next_input().await, None);
        life.send_prompt("second").await;

        let mut second = life.children.recv().await.expect("a second spawn");
        second.come_up("thread-1").await;
        let one = second.next_input().await.expect("the held prompt");
        let two = second.next_input().await.expect("the later prompt");
        assert!(one.contains("first"), "{one}");
        assert!(two.contains("second"), "{two}");
        life.finish().await;
    }

    #[tokio::test]
    async fn a_turn_that_failed_with_401_restarts_and_offers_the_turn_again() {
        let mut life = TokenLife::start(vec![Ok(NOW + 3600), Ok(NOW + 7200)]);
        let mut first = life.first_child().await;
        first.say(&failed_turn(401)).await;

        let forwarded = life.forwarded_turn_complete().await;
        assert!(forwarded.contains("\"http_status\":401"), "{forwarded}");
        let offer = life.control.recv().await.expect("the offer");
        let offer: serde_json::Value = serde_json::from_slice(&offer.payload).unwrap();
        assert_eq!(offer["action"], "engine_turn_retry_offer");
        assert_eq!(offer["tug_session_id"], "sess-token-life");
        assert_eq!(first.next_input().await, None);

        let mut second = life.children.recv().await.expect("a second spawn");
        second.come_up("thread-1").await;
        life.send_prompt("again").await;
        let got = second.next_input().await.expect("the next prompt");
        assert!(got.contains("again"), "{got}");
        {
            let requests = life.requests.lock();
            assert_eq!(requests.len(), 2);
            assert_eq!(requests[1].session_mode, SessionMode::Resume);
            assert!(!requests[1].crash_respawn);
        }
        assert!(!life.entry.lock().await.crash_budget.is_exhausted());
        life.finish().await;
    }

    #[tokio::test]
    async fn a_key_that_is_refused_ends_the_turn_and_nothing_is_restarted_or_offered() {
        let key = OpenaiCredential::key("the-key".to_string());
        let mut life = TokenLife::start_on(vec![Ok(key)]);
        let mut child = life.first_child().await;
        {
            let entry = life.entry.lock().await;
            assert_eq!(entry.openai_account, Some(tugopenai::Account::Key));
            assert_eq!(entry.token_expires_at, None);
        }
        child.say(&failed_turn(401)).await;
        let forwarded = life.forwarded_turn_complete().await;
        assert!(forwarded.contains("\"http_status\":401"), "{forwarded}");
        // The same child takes the next prompt: no margin, no renewal.
        life.send_prompt("next").await;
        let got = child.next_input().await.expect("the same child is fed");
        assert!(got.contains("next"), "{got}");
        assert_eq!(life.requests.lock().len(), 1);
        assert!(life.control.try_recv().is_err(), "no offer was made");
        life.finish().await;
    }

    #[tokio::test]
    async fn a_turn_that_failed_with_400_before_expiry_does_not_restart() {
        let mut life = TokenLife::start(vec![Ok(NOW + 3600)]);
        let mut child = life.first_child().await;
        child.say(&failed_turn(400)).await;
        life.forwarded_turn_complete().await;
        life.send_prompt("next").await;
        let got = child
            .next_input()
            .await
            .expect("the same child is still fed");
        assert!(got.contains("next"), "{got}");
        assert_eq!(life.requests.lock().len(), 1);
        assert!(life.control.try_recv().is_err(), "no offer was made");
        life.finish().await;
    }

    #[tokio::test]
    async fn a_turn_that_failed_with_400_after_expiry_restarts() {
        let mut life = TokenLife::start(vec![Ok(NOW - 1), Ok(NOW + 3600)]);
        let mut first = life.first_child().await;
        first.say(&failed_turn(400)).await;
        life.forwarded_turn_complete().await;
        assert_eq!(first.next_input().await, None);
        let mut second = life.children.recv().await.expect("a second spawn");
        second.come_up("thread-1").await;
        let offer = life.control.recv().await.expect("the offer");
        assert!(String::from_utf8_lossy(&offer.payload).contains("engine_turn_retry_offer"));
        assert_eq!(life.requests.lock().len(), 2);
        life.finish().await;
    }

    #[tokio::test]
    async fn a_restart_that_cannot_renew_the_sign_in_ends_asking_for_it() {
        let mut life = TokenLife::start(vec![Ok(NOW + 240), Err(Readiness::Unknown)]);
        let mut first = life.first_child().await;
        life.send_prompt("hello").await;
        assert_eq!(first.next_input().await, None);
        life.bridge.await.expect("the bridge ends");

        let mut states = Vec::new();
        while let Ok(frame) = life.states.try_recv() {
            states.push(String::from_utf8_lossy(&frame.payload).into_owned());
        }
        assert!(
            states
                .iter()
                .any(|s| s.contains("errored") && s.contains("openai_auth_required")),
            "{states:?}"
        );
        assert_eq!(life.requests.lock().len(), 1, "nothing was respawned");
        let entry = life.entry.lock().await;
        assert!(!entry.crash_budget.is_exhausted(), "no crash was recorded");
        assert_eq!(entry.spawn_state, SpawnState::Errored);
    }

    fn a_key() -> OpenaiCredential {
        OpenaiCredential::key("the-key".to_string())
    }

    fn the_plan() -> OpenaiCredential {
        OpenaiCredential::plan("probe-token".to_string(), NOW + 3600)
    }

    /// Close the turn as the merger does when its end passes.
    async fn end_turn(entry: &Arc<Mutex<LedgerEntry>>) {
        let recorder: Arc<dyn SessionsRecorder> =
            Arc::new(crate::feeds::agent_supervisor::NoopSessionsRecorder);
        write_turn_latch(&recorder, entry, |entry| {
            entry.close_turn();
            entry.quiesced.notify_waiters();
        })
        .await;
    }

    #[tokio::test]
    async fn another_account_replaces_an_idle_child_and_resumes_its_conversation() {
        for (from, to) in [(the_plan(), a_key()), (a_key(), the_plan())] {
            let mut life = TokenLife::start_on(vec![Ok(from), Ok(to.clone())]);
            let mut first = life.first_child().await;
            life.account.send_replace(Some(to.in_use()));
            assert_eq!(first.next_input().await, None, "nothing was sent to it");

            let mut second = life.children.recv().await.expect("a second spawn");
            second.come_up("thread-1").await;
            life.send_prompt("hello").await;
            let got = second.next_input().await.expect("the prompt");
            assert!(got.contains("hello"), "{got}");
            {
                let requests = life.requests.lock();
                assert_eq!(requests.len(), 2);
                assert_eq!(requests[1].session_mode, SessionMode::Resume);
                assert_eq!(
                    requests[1].resume_engine_session_id.as_deref(),
                    Some("thread-1")
                );
                assert!(!requests[1].crash_respawn);
                assert!(requests[1].openai_credential == Some(to.clone()));
            }
            let entry = life.entry.lock().await;
            assert_eq!(entry.openai_account, Some(to.account()));
            assert!(!entry.crash_budget.is_exhausted(), "no crash was recorded");
            drop(entry);
            assert!(
                life.control.try_recv().is_err(),
                "no turn was offered again"
            );
            life.finish().await;
        }
    }

    #[tokio::test]
    async fn a_turn_in_flight_finishes_on_the_account_it_began_with() {
        let mut life = TokenLife::start_on(vec![Ok(the_plan()), Ok(a_key())]);
        let mut first = life.first_child().await;
        life.dispatch_prompt("long", OPENER).await;
        assert!(
            first
                .next_input()
                .await
                .expect("the prompt")
                .contains("long")
        );
        life.account.send_replace(Some(a_key().in_use()));
        // A message into the running turn still reaches the same child.
        life.dispatch_prompt("steer", JOINER).await;
        assert!(
            first
                .next_input()
                .await
                .expect("the steer")
                .contains("steer")
        );
        assert_eq!(life.requests.lock().len(), 1);

        // A message tugcode queued behind the turn holds the child too.
        life.entry
            .lock()
            .await
            .queued_commands
            .insert(JOINER.to_string());
        first
            .say(r#"{"type":"turn_complete","msg_id":"m1","result":"success"}"#)
            .await;
        life.forwarded_turn_complete().await;
        end_turn(&life.entry).await;
        for _ in 0..50 {
            tokio::task::yield_now().await;
        }
        assert_eq!(life.requests.lock().len(), 1);

        life.entry.lock().await.queued_commands.clear();
        end_turn(&life.entry).await;
        assert_eq!(first.next_input().await, None);
        let mut second = life.children.recv().await.expect("a second spawn");
        second.come_up("thread-1").await;
        assert_eq!(life.requests.lock().len(), 2);
        life.finish().await;
    }

    #[tokio::test]
    async fn a_change_that_leaves_the_account_as_it_was_restarts_nothing() {
        let mut life = TokenLife::start_on(vec![Ok(a_key())]);
        let mut child = life.first_child().await;
        life.entry.lock().await.stage_turn(Some(OPENER), true);
        // Away and back again while a turn runs.
        life.account.send_replace(Some(InUse::Plan));
        for _ in 0..50 {
            tokio::task::yield_now().await;
        }
        life.account.send_replace(Some(a_key().in_use()));
        for _ in 0..50 {
            tokio::task::yield_now().await;
        }
        end_turn(&life.entry).await;
        life.send_prompt("next").await;
        let got = child.next_input().await.expect("the same child is fed");
        assert!(got.contains("next"), "{got}");
        assert_eq!(life.requests.lock().len(), 1);
        life.finish().await;
    }

    #[tokio::test]
    async fn a_key_replaced_by_another_replaces_the_child() {
        let other = OpenaiCredential::key("another-key".to_string());
        let mut life = TokenLife::start_on(vec![Ok(a_key()), Ok(other.clone())]);
        let mut first = life.first_child().await;
        life.account.send_replace(Some(other.in_use()));
        assert_eq!(first.next_input().await, None);
        let mut second = life.children.recv().await.expect("a second spawn");
        second.come_up("thread-1").await;
        assert!(life.requests.lock()[1].openai_credential == Some(other));
        life.finish().await;
    }

    #[tokio::test]
    async fn losing_the_account_in_use_ends_the_session_asking_for_one() {
        let mut life = TokenLife::start_on(vec![Ok(a_key()), Err(Readiness::SignedOut)]);
        let mut first = life.first_child().await;
        life.account.send_replace(None);
        assert_eq!(first.next_input().await, None);
        life.bridge.await.expect("the bridge ends");
        let mut states = Vec::new();
        while let Ok(frame) = life.states.try_recv() {
            states.push(String::from_utf8_lossy(&frame.payload).into_owned());
        }
        assert!(
            states
                .iter()
                .any(|s| s.contains("errored") && s.contains("openai_auth_required")),
            "{states:?}"
        );
        assert_eq!(life.requests.lock().len(), 1, "no other account was used");
        assert_eq!(life.entry.lock().await.openai_account, None);
    }

    #[test]
    fn only_an_engine_failure_reads_as_a_spent_sign_in() {
        assert!(spent_sign_in_failure(&failed_turn(401), false));
        assert!(!spent_sign_in_failure(&failed_turn(400), false));
        assert!(spent_sign_in_failure(&failed_turn(400), true));
        // A failure the engine did not describe is not one, whatever the clock says.
        assert!(!spent_sign_in_failure(
            r#"{"type":"turn_complete","msg_id":"m","result":"error","is_api_error":true}"#,
            true
        ));
        assert!(!spent_sign_in_failure(
            r#"{"type":"turn_complete","msg_id":"m","result":"success"}"#,
            true
        ));
    }
}
