//! Per-instance identity and path helpers.
//!
//! Every long-lived per-instance resource (tugbank DB, session
//! ledger, notify socket, log directory, bundle-path marker) derives
//! its path from a single environment variable: `TUG_INSTANCE_ID`,
//! set by Swift at launch and inherited by every spawned child
//! (see [D12]). When the variable is unset, callers see legacy
//! single-instance paths so the helpers are safe to drop into
//! existing code with no behavioral change for unmodified callers.
//!
//! The instance ID itself is `<profile>-<branch-slug>` — for
//! example `release-main` or `debug-dev-wake-1`. Tug code
//! does not parse the ID; downstream readers treat it as an opaque
//! filesystem-safe token.
//!
//! [D12] of the multi-instance design record names this variable.

use std::env;
use std::path::{Component, Path, PathBuf};

/// Environment variable name carrying the runtime instance ID.
pub const ENV_INSTANCE_ID: &str = "TUG_INSTANCE_ID";

/// Environment variable relocating the application-data root that every
/// Tug path derives from. Set by test harnesses and by `.cargo/config.toml`
/// so no cargo-driven process resolves the user's live data.
pub const ENV_DATA_DIR: &str = "TUG_DATA_DIR";

/// Environment variable asserting that this process must never resolve a
/// path inside the user's real application-data directory. When set,
/// every path helper here checks its result and panics on a live path.
pub const ENV_TEST_ISOLATION: &str = "TUG_TEST_ISOLATION";

/// Environment variable name carrying the absolute path of the
/// running app bundle. Swift sets this when spawning tugcast so
/// tugcast can write the per-instance bundle-path marker.
pub const ENV_BUNDLE_PATH: &str = "TUG_BUNDLE_PATH";

/// File name of the per-instance bundle-path marker. The marker
/// anchors `tugtool host instance prune`'s orphan detection: a data dir
/// is reachable iff `cat <data-dir>/<MARKER>` points at an extant
/// bundle.
pub const BUNDLE_PATH_MARKER: &str = "bundle-path";

/// The instance every released build runs as.
pub const RELEASE_INSTANCE: &str = "release-main";

/// The instance v0.9.5 ran as. It was built on a detached HEAD, so its
/// identity followed the commit instead of staying [`RELEASE_INSTANCE`], and
/// everyone who ran it has a data dir under this name. The next release's
/// first launch renames that dir to `release-main` before anything opens it
/// (`tugapp/Sources/InstanceAdoption.swift`, which mirrors this constant);
/// [`crate::session_index::SessionIndex::adopt_instance`] moves the
/// machine-wide rows to match.
pub const STRANDED_RELEASE_INSTANCE: &str = "release-detached-3937df43";

/// Resolve the runtime instance ID from `TUG_INSTANCE_ID`.
///
/// Returns `None` when the variable is unset or empty. An empty
/// value is treated the same as unset — neither a sensible default
/// nor an error — because `TUG_INSTANCE_ID=` from a shell would
/// otherwise resolve to a data dir under `instances//`.
pub fn instance_id() -> Option<String> {
    env::var(ENV_INSTANCE_ID).ok().filter(|s| !s.is_empty())
}

/// Short, fixed-width token for an arbitrary instance ID (FNV-1a
/// 32-bit, lower-hex). Pure function of the ID — use this to key
/// resources for an instance *other* than the current process's (e.g.
/// reaping a removed worktree's tmux server). Mirrors
/// `InstanceConfig.shortToken` in Swift (identical FNV-1a + `%08x`).
pub fn short_token_for(instance_id: &str) -> String {
    format!("{:08x}", crate::ports::fnv1a_32(instance_id.as_bytes()))
}

/// Short, fixed-width token derived from the *runtime* instance ID.
/// Returns `None` when no instance ID is set.
///
/// Fixed-length resource names that must stay under the Unix-domain
/// socket path limit (`sockaddr_un.sun_path` is ~104 bytes on macOS)
/// key on this rather than the raw ID: the app-test harness mints
/// `apptest-<uuid>`, whose full ID plus the `$TMPDIR` prefix overflows
/// `sun_path` and fails to bind. Same ID → same token.
pub fn short_token() -> Option<String> {
    Paths::from_env().short_token()
}

/// Per-instance tmux server socket label for an arbitrary instance ID:
/// `tug-<short_token>`. Pure function of the ID.
pub fn tmux_socket_label_for(instance_id: &str) -> String {
    format!("tug-{}", short_token_for(instance_id))
}

/// Per-instance tmux server socket label for the runtime instance:
/// `tug-<short_token>`.
///
/// Passed as `tmux -L <label>` so every instance owns a private tmux
/// server — a tmux operation in one instance can never reach another
/// instance's sessions or server. Returns `None` when no instance ID
/// is set (legacy / standalone launches use the default tmux server).
pub fn tmux_socket_label() -> Option<String> {
    Paths::from_env().tmux_socket_label()
}

/// Path to the tmux binary every Tug process should invoke.
///
/// Tug.app bundles a self-contained tmux and points `TUG_TMUX` at it, so
/// the user needs nothing installed. Returns that path when set, otherwise
/// falls back to `"tmux"` resolved from `PATH` (dev builds, standalone
/// launches). Setting `TUG_USE_SYSTEM_TMUX` forces the `PATH` lookup even
/// when `TUG_TMUX` is set — the escape hatch for users who deliberately
/// want their own tmux. All tmux invocations route through here so the
/// bundled client and the bundled server are always the same version.
pub fn tmux_bin() -> String {
    if std::env::var_os("TUG_USE_SYSTEM_TMUX").is_none() {
        if let Some(path) = std::env::var_os("TUG_TMUX") {
            if !path.is_empty() {
                return path.to_string_lossy().into_owned();
            }
        }
    }
    "tmux".to_string()
}

/// Reap the tmux server/session belonging to `instance_id`. A running
/// instance owns a private `tug-<token>` server (current scheme) hosting a
/// `cc-<id>` session; pre-isolation builds put `cc-<id>` on the shared default
/// server. Both are killed best-effort so a removed instance's tmux never
/// outlives it. tmux's "no server"/"no session" errors when the instance never
/// launched an app are expected and ignored.
///
/// Shared home for the reaper so both `tugtool host instance` and `tugtool arc`'s
/// worktree teardown drive the exact same identity math.
pub fn reap_instance_tmux(instance_id: &str) {
    Paths::from_env().reap_instance_tmux(instance_id)
}

/// Non-destructively test whether the `cc-<instance_id>` session is live on the
/// instance's private `tug-<token>` server. Used to decide whether it is safe to
/// touch a worktree an instance's app might still be holding (e.g. the
/// `.tugtree/` → `.tug/worktrees/` migration): `has-session` exits 0 only when
/// the session exists, so a dead/never-launched instance reads as not-live.
pub fn instance_tmux_live(instance_id: &str) -> bool {
    Paths::from_env().instance_tmux_live(instance_id)
}

/// Every path this module resolves, resolved once.
///
/// [`Paths::from_env`] reads the environment exactly as the free functions
/// below do — they are thin calls through it — and is meant to run once, at
/// a process's edge, so the code below the edge takes a `&Paths` and reads
/// no `TUG_` variable itself. [`Paths::under`] roots everything at a given
/// directory with no instance and no overrides, which is what a test hands
/// a library instead of setting `TUG_DATA_DIR` process-wide.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Paths {
    /// The runtime instance ID; see [`instance_id`].
    pub instance_id: Option<String>,
    /// The application-data root; see [`base_data_dir`].
    pub base_data_dir: PathBuf,
    /// The per-instance data directory; see [`data_dir`].
    pub data_dir: PathBuf,
    /// The session ledger, fully resolved; see [`resolve_sessions_db_path`].
    pub sessions_db: PathBuf,
    /// The per-instance semantic index; see [`semantic_db_path`].
    pub semantic_db: PathBuf,
    /// See [`changes_db_path`].
    pub changes_db: PathBuf,
    /// See [`prompt_history_db_path`].
    pub prompt_history_db: PathBuf,
    /// See [`session_index_db_path`].
    pub session_index_db: PathBuf,
    /// See [`emblem_rotation_db_path`].
    pub emblem_rotation_db: PathBuf,
    /// See [`report_gaps_db_path`].
    pub report_gaps_db: PathBuf,
    /// See [`apptest_results_db_path`].
    pub apptest_results_db: PathBuf,
    /// See [`test_results_db_path`].
    pub test_results_db: PathBuf,
    /// See [`jots_path`].
    pub jots: PathBuf,
    /// The tmux binary every tmux call runs; see [`tmux_bin`].
    pub tmux_bin: String,
}

impl Paths {
    /// Resolve every path from the environment: the per-ledger overrides
    /// first, then `TUG_DATA_DIR` and `TUG_INSTANCE_ID`, with
    /// [`ENV_TEST_ISOLATION`] enforced on each result.
    pub fn from_env() -> Self {
        let overridden = |var: &str| {
            env::var_os(var)
                .filter(|v| !v.is_empty())
                .map(PathBuf::from)
        };
        Self::resolve(
            base_data_dir(),
            instance_id(),
            tmux_bin(),
            overridden,
            guard_isolated,
        )
    }

    /// Root every path at `dir` as `TUG_DATA_DIR=<dir>` would — `Tug` is
    /// still appended — with no instance ID and no per-ledger override.
    /// Reads nothing from the environment; tmux resolves from `PATH`.
    pub fn under(dir: &Path) -> Self {
        Self::resolve(dir.join("Tug"), None, "tmux".to_string(), |_| None, |p| p)
    }

    fn resolve(
        base_data_dir: PathBuf,
        instance_id: Option<String>,
        tmux_bin: String,
        overridden: impl Fn(&str) -> Option<PathBuf>,
        guard: fn(PathBuf) -> PathBuf,
    ) -> Self {
        let data_dir = guard(match &instance_id {
            Some(id) => base_data_dir.join("instances").join(id),
            None => base_data_dir.clone(),
        });
        let sessions_db = match (overridden(ENV_SESSIONS_DB), &instance_id) {
            (Some(p), _) => guard(p),
            (None, Some(_)) => data_dir.join("sessions.db"),
            (None, None) => guard(legacy_data_dir_of(&base_data_dir).join("sessions.db")),
        };
        let shared = |var: &str, name: &str| {
            guard(overridden(var).unwrap_or_else(|| base_data_dir.join(name)))
        };
        Self {
            sessions_db,
            semantic_db: guard(
                overridden(ENV_SEMANTIC_DB).unwrap_or_else(|| data_dir.join("semantic.db")),
            ),
            changes_db: shared(ENV_CHANGES_DB, "changes.db"),
            prompt_history_db: shared(ENV_PROMPT_HISTORY_DB, "prompt_history.db"),
            session_index_db: shared(ENV_SESSION_INDEX_DB, "session_index.db"),
            emblem_rotation_db: shared(ENV_EMBLEM_ROTATION_DB, "emblem_rotation.db"),
            report_gaps_db: shared(ENV_REPORT_GAPS_DB, "report_gaps.db"),
            apptest_results_db: shared(ENV_APPTEST_RESULTS_DB, "apptest_results.db"),
            test_results_db: shared(ENV_TEST_RESULTS_DB, "test_results.db"),
            jots: shared(ENV_JOTS_PATH, "jots.json"),
            instance_id,
            base_data_dir,
            data_dir,
            tmux_bin,
        }
    }

    /// Whether the data root is the user's real one rather than a redirect.
    pub fn is_live(&self) -> bool {
        self.base_data_dir.starts_with(platform_data_root())
    }

    /// See [`log_dir`].
    pub fn log_dir(&self) -> PathBuf {
        self.data_dir.join("Logs")
    }

    /// See [`tugbank_db_path`].
    pub fn tugbank_db(&self) -> Option<PathBuf> {
        self.instance_id
            .as_ref()
            .map(|_| self.data_dir.join("tugbank.db"))
    }

    /// The per-instance session ledger, `None` without an instance ID; see
    /// [`sessions_db_path`]. [`Paths::sessions_db`] is the full resolution.
    pub fn instance_sessions_db(&self) -> Option<PathBuf> {
        self.instance_id
            .as_ref()
            .map(|_| self.data_dir.join("sessions.db"))
    }

    /// See [`bundle_path_marker`].
    pub fn bundle_path_marker(&self) -> PathBuf {
        self.data_dir.join(BUNDLE_PATH_MARKER)
    }

    /// See [`short_token`].
    pub fn short_token(&self) -> Option<String> {
        self.instance_id.as_deref().map(short_token_for)
    }

    /// See [`tmux_socket_label`].
    pub fn tmux_socket_label(&self) -> Option<String> {
        self.instance_id.as_deref().map(tmux_socket_label_for)
    }

    /// See [`notify_socket_path`].
    pub fn notify_socket_path(&self) -> PathBuf {
        let dir = env::temp_dir();
        match self.short_token() {
            Some(tok) => dir.join(format!("tugbank-notify-{tok}.sock")),
            None => dir.join("tugbank-notify.sock"),
        }
    }

    /// See [`reap_instance_tmux`].
    pub fn reap_instance_tmux(&self, instance_id: &str) {
        let label = tmux_socket_label_for(instance_id);
        let _ = std::process::Command::new(&self.tmux_bin)
            .args(["-L", &label, "kill-server"])
            .output();
        let _ = std::process::Command::new(&self.tmux_bin)
            .args(["kill-session", "-t", &format!("cc-{instance_id}")])
            .output();
    }

    /// See [`instance_tmux_live`].
    pub fn instance_tmux_live(&self, instance_id: &str) -> bool {
        let label = tmux_socket_label_for(instance_id);
        std::process::Command::new(&self.tmux_bin)
            .args([
                "-L",
                &label,
                "has-session",
                "-t",
                &format!("cc-{instance_id}"),
            ])
            .output()
            .map(|o| o.status.success())
            .unwrap_or(false)
    }
}

/// Per-instance data directory.
///
/// - With `TUG_INSTANCE_ID=<id>`: `<base>/Tug/instances/<id>/`
/// - Without: legacy `<base>/Tug/`
///
/// where `<base>` is `dirs::data_dir()` on macOS, `~/Library/
/// Application Support`. Falls back to the system temp directory
/// if no home directory is resolvable.
///
/// This function does *not* create the directory — callers that
/// need a writable path on disk should `fs::create_dir_all` it.
pub fn data_dir() -> PathBuf {
    Paths::from_env().data_dir
}

/// Per-instance log directory: `<data-dir>/Logs/`.
///
/// With `TUG_INSTANCE_ID` set this is per-instance; without it,
/// callers see the legacy single-instance log path
/// (`~/Library/Application Support/Tug/Logs/`).
pub fn log_dir() -> PathBuf {
    Paths::from_env().log_dir()
}

/// Per-instance tugbank database path.
///
/// Returns `Some(<data-dir>/tugbank.db)` when `TUG_INSTANCE_ID` is
/// set, otherwise `None`. Callers fall back to their existing
/// path resolution (e.g. `~/.tugbank.db`) when this returns `None`.
pub fn tugbank_db_path() -> Option<PathBuf> {
    Paths::from_env().tugbank_db()
}

/// Environment variable overriding the per-instance session-ledger path.
/// Set by test harnesses (the tugtool CLI suite) so isolated runs read a
/// seeded `sessions.db` without depending on platform data-dir resolution
/// (`dirs::data_dir()` keys off `XDG_DATA_HOME` on Linux, so a bare `HOME`
/// override is not enough). Mirrors [`ENV_CHANGES_DB`].
pub const ENV_SESSIONS_DB: &str = "TUG_SESSIONS_DB";

/// Per-instance session ledger database path.
///
/// Returns `Some(<data-dir>/sessions.db)` when `TUG_INSTANCE_ID`
/// is set, otherwise `None`.
pub fn sessions_db_path() -> Option<PathBuf> {
    Paths::from_env().instance_sessions_db()
}

/// Full resolution order for the session ledger, shared by every reader in
/// the workspace: the [`ENV_SESSIONS_DB`] override, then the per-instance
/// path, then the legacy single-instance location a standalone tugcast
/// launch used before instances existed.
///
/// `None` only when the platform has no resolvable data directory. Callers
/// treat that as a misconfigured environment.
pub fn resolve_sessions_db_path() -> Option<PathBuf> {
    Some(Paths::from_env().sessions_db)
}

/// Whether `resolved` is the session ledger of the instance this process
/// *is*, measured against that process's data directory.
///
/// True only when the file sits **directly in** `data_dir`, which is where
/// both shapes put it: `<base>/instances/<id>/sessions.db` with
/// [`ENV_INSTANCE_ID`] set, and the legacy `<base>/sessions.db` without. The
/// parent-equality test is what makes the instance-less case answer right —
/// a foreign instance's ledger lives one directory *below* the legacy path,
/// so a `starts_with` test would read `<base>/instances/other/sessions.db`
/// as this process's own.
///
/// Both sides are normalized lexically rather than canonicalized: an
/// override is whatever string a parent handed down, and neither file need
/// exist yet for the question to have an answer.
pub fn sessions_db_is_own_at(resolved: &Path, data_dir: &Path) -> bool {
    let resolved = lexically_normalized(resolved);
    let dir = lexically_normalized(data_dir);
    resolved.parent() == Some(dir.as_path())
}

/// The refusal a starting tugcast owes its user: `Some((override, own dir))`
/// when [`ENV_SESSIONS_DB`] names a ledger outside this process's own data
/// directory, and `None` on every launch that is allowed to proceed.
///
/// The override exists so a *child* reads the ledger its parent opened; it
/// was never meant to let a new tugcast adopt a parent's. Inherited by a
/// fresh launch it makes the process open another instance's file, where its
/// startup demote lands on rows a live foreign process owns. Refusing at the
/// door is what turns that silent write into a sentence.
///
/// [`ENV_TEST_ISOLATION`] waives the check: a harness that has asserted
/// isolation built its environment on purpose, and `guard_isolated` already
/// holds it to a scratch data root.
pub fn foreign_sessions_db_override() -> Option<(PathBuf, PathBuf)> {
    if env::var_os(ENV_TEST_ISOLATION).is_some_and(|v| !v.is_empty()) {
        return None;
    }
    let raw = env::var_os(ENV_SESSIONS_DB).filter(|v| !v.is_empty())?;
    let overridden = PathBuf::from(raw);
    let own = data_dir();
    if sessions_db_is_own_at(&overridden, &own) {
        None
    } else {
        Some((overridden, own))
    }
}

/// Drop `.` components and pop `..` ones without touching the filesystem.
fn lexically_normalized(path: &Path) -> PathBuf {
    let mut out = PathBuf::new();
    for component in path.components() {
        match component {
            Component::CurDir => {}
            Component::ParentDir => {
                if !out.pop() {
                    out.push("..");
                }
            }
            other => out.push(other.as_os_str()),
        }
    }
    out
}

/// The pre-instances data directory for the data root `base`. macOS has
/// always used `Tug`; other platforms named it after the process that owned
/// the ledger.
pub(crate) fn legacy_data_dir_of(base: &Path) -> PathBuf {
    #[cfg(target_os = "macos")]
    {
        base.to_path_buf()
    }
    #[cfg(not(target_os = "macos"))]
    {
        base.with_file_name("tugcast")
    }
}

/// Environment variable overriding the shared changes-ledger path.
/// Set by test harnesses (the app-test driver, the tugtool CLI suite)
/// so isolated runs never touch the user's real ledger.
pub const ENV_CHANGES_DB: &str = "TUG_CHANGES_DB";

/// The **machine-global** changes-ledger database path: one `changes.db`
/// for every app instance, holding the `file_events` attribution rows
/// keyed by canonical repo root. Deliberately independent of
/// `TUG_INSTANCE_ID` — the working tree is machine-global, so splitting
/// attribution per instance splits the truth (a second instance on the
/// same checkout would see the first's work as ownerless). Honors the
/// [`ENV_CHANGES_DB`] override for isolated test runs.
pub fn changes_db_path() -> PathBuf {
    Paths::from_env().changes_db
}

/// Environment variable overriding the shared prompt-history ledger path.
/// Set by test harnesses (the app-test driver, the tugtool CLI suite)
/// so isolated runs never touch the user's real prompt corpus.
pub const ENV_PROMPT_HISTORY_DB: &str = "TUG_PROMPT_HISTORY_DB";

/// The **machine-global** prompt-history ledger path: one
/// `prompt_history.db` for every app instance, holding one append-only row
/// per prompt the user has submitted. Deliberately independent of
/// `TUG_INSTANCE_ID` — the prompts are the user's corpus, not an
/// instance's, so partitioning per instance splits the truth (switching
/// from release to a debug build would present an empty recall history
/// while the release instance holds it all). Honors the
/// [`ENV_PROMPT_HISTORY_DB`] override for isolated test runs.
pub fn prompt_history_db_path() -> PathBuf {
    Paths::from_env().prompt_history_db
}

/// Environment variable overriding the shared session-index ledger path.
/// Set by test harnesses (the app-test driver, the tugtool CLI suite)
/// so isolated runs never write rows the user's real instances would
/// then resolve as sessions living elsewhere on the machine.
pub const ENV_SESSION_INDEX_DB: &str = "TUG_SESSION_INDEX_DB";

/// The **machine-global** session-index ledger path: one
/// `session_index.db` for every app instance, holding one row per session
/// segment — the facts needed to *find* a session (uuid, callsign,
/// project dir, owning instance) and nothing else. Deliberately
/// independent of `TUG_INSTANCE_ID`, and that is the whole point: the
/// question it answers ("does this callsign name a session that exists on
/// this machine?") cannot be answered from inside one instance's
/// `sessions.db`, which is where the rest of a session's truth stays.
/// Not `sessions.db` — that top-level filename is the legacy no-instance
/// session ledger and must not be shadowed. Honors the
/// [`ENV_SESSION_INDEX_DB`] override for isolated test runs.
pub fn session_index_db_path() -> PathBuf {
    Paths::from_env().session_index_db
}

/// Environment variable overriding the shared emblem rotation record path.
/// Set by every harness that spawns tugcast or tugtool, so a throwaway
/// instance's givings never count against the user's real rotation.
pub const ENV_EMBLEM_ROTATION_DB: &str = "TUG_EMBLEM_ROTATION_DB";

/// The **machine-global** emblem rotation record: one `emblem_rotation.db`
/// for every app instance, holding how often each emblem has been given
/// ([`crate::emblem_rotation`]). Independent of `TUG_INSTANCE_ID`, because
/// emblems are worn across every instance at once. Honors the
/// [`ENV_EMBLEM_ROTATION_DB`] override for isolated test runs.
pub fn emblem_rotation_db_path() -> PathBuf {
    Paths::from_env().emblem_rotation_db
}

/// Environment variable overriding the shared report-gaps record path. Set by
/// every harness that spawns tugcast, so a throwaway instance's long calls
/// never land in the user's real record.
pub const ENV_REPORT_GAPS_DB: &str = "TUG_REPORT_GAPS_DB";

/// The **machine-global** report-gaps record path: one `report_gaps.db` for every
/// app instance, holding one row per long Bash call that ended with no
/// report attached. Deliberately independent of `TUG_INSTANCE_ID`:
/// the question it answers ("which long runs go unreported?") is about the
/// user's habits across every project. Honors the [`ENV_REPORT_GAPS_DB`]
/// override for isolated test runs.
pub fn report_gaps_db_path() -> PathBuf {
    Paths::from_env().report_gaps_db
}

/// Environment variable overriding the semantic index path. Set by every
/// harness that spawns tugcast, so a throwaway instance never embeds into the
/// user's real index.
pub const ENV_SEMANTIC_DB: &str = "TUG_SEMANTIC_DB";

/// The **per-instance** semantic index path, `<data-dir>/semantic.db`, matching
/// `sessions.db`: what it indexes is that instance's. Honors the
/// [`ENV_SEMANTIC_DB`] override for isolated test runs.
pub fn semantic_db_path() -> PathBuf {
    Paths::from_env().semantic_db
}

/// Environment variable overriding the shared app-test results ledger path.
/// Set by test harnesses (the tugtool CLI suite, the recipe's own
/// integration checks) so isolated runs never touch the real record.
pub const ENV_APPTEST_RESULTS_DB: &str = "TUG_APPTEST_RESULTS_DB";

/// The **machine-global** app-test results ledger path: one
/// `apptest_results.db` for every app instance, holding one row per file
/// per app-test run. Deliberately independent of `TUG_INSTANCE_ID` — the
/// question it answers ("was this file already red before I touched it?")
/// is about the checkout, not about which build was driving, so a run
/// recorded from a debug instance must answer a query made from the
/// release one. Honors the [`ENV_APPTEST_RESULTS_DB`] override for
/// isolated test runs.
pub fn apptest_results_db_path() -> PathBuf {
    Paths::from_env().apptest_results_db
}

/// Environment variable overriding the shared unit-test results ledger path.
/// Set by the tugtool CLI suite and by any probe that records a scratch run,
/// so isolated runs never touch the real record.
pub const ENV_TEST_RESULTS_DB: &str = "TUG_TEST_RESULTS_DB";

/// The **machine-global** unit-test results ledger path: one
/// `test_results.db` for every app instance, holding one row per recorded
/// test-suite invocation and one per failing case in it. Instance-independent
/// for the same reason as [`apptest_results_db_path`]: the question it
/// answers ("what failed in the last run?") is about the checkout, not about
/// which build ran the suite. Honors the [`ENV_TEST_RESULTS_DB`] override for
/// isolated test runs.
pub fn test_results_db_path() -> PathBuf {
    Paths::from_env().test_results_db
}

/// Environment variable overriding the shared jots-file path.
/// Set by test harnesses so isolated runs never touch the user's real
/// jots file.
pub const ENV_JOTS_PATH: &str = "TUG_JOTS_PATH";

/// The **machine-global** jots file path: one `jots.json` for
/// every app instance, holding the user's reusable prompt fragments.
/// Deliberately independent of `TUG_INSTANCE_ID` — jots are the
/// user's phrasebook, the same across every build (debug, release, any
/// branch), so partitioning per instance would split the truth (a second
/// instance would see an empty list while the first holds the jots).
/// Honors the [`ENV_JOTS_PATH`] override for isolated test runs.
pub fn jots_path() -> PathBuf {
    Paths::from_env().jots
}

/// Per-instance tugbank notify socket path.
///
/// - With `TUG_INSTANCE_ID=<id>`: `$TMPDIR/tugbank-notify-<short_token>.sock`
/// - Without: legacy `$TMPDIR/tugbank-notify.sock`
///
/// Keyed on [`short_token`] rather than the raw ID so the path stays
/// under `sun_path`'s ~104-byte limit even for long IDs (the app-test
/// harness mints `apptest-<uuid>`). Swift's
/// `InstanceConfig.notifySocketPath` resolves the identical path.
///
/// `$TMPDIR` is the per-user runtime directory on macOS, picked up
/// via `std::env::temp_dir()`.
pub fn notify_socket_path() -> PathBuf {
    Paths::from_env().notify_socket_path()
}

/// Path to the per-instance bundle-path marker file.
///
/// Tugcast writes the absolute path of its containing app bundle to
/// this file on first launch when `TUG_BUNDLE_PATH` is set in the
/// environment. `tugtool host instance prune` later compares the marker
/// against the live filesystem to identify orphaned data dirs whose
/// bundles have been moved or removed.
///
/// The marker lives inside the data dir; without `TUG_INSTANCE_ID`
/// this returns the legacy `Tug/bundle-path` path, which no normal
/// flow writes — it exists for symmetry only.
pub fn bundle_path_marker() -> PathBuf {
    Paths::from_env().bundle_path_marker()
}

/// Read the path Swift passed via `TUG_BUNDLE_PATH`, if any.
///
/// Returns `None` when the variable is unset or empty.
pub fn bundle_path_from_env() -> Option<PathBuf> {
    env::var(ENV_BUNDLE_PATH)
        .ok()
        .filter(|s| !s.is_empty())
        .map(PathBuf::from)
}

/// Outcome of a [`write_bundle_path_marker`] call.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum MarkerWrite {
    /// The marker did not exist (or differed from `path`) and was written.
    Written,
    /// The marker already contained `path` byte-for-byte; no write was performed.
    Unchanged,
    /// `TUG_INSTANCE_ID` or `TUG_BUNDLE_PATH` was unset; nothing was written.
    /// Tugcast launched standalone for testing falls into this branch.
    Skipped,
}

/// Write the per-instance bundle-path marker if both
/// `TUG_INSTANCE_ID` and `TUG_BUNDLE_PATH` are set.
///
/// Tugcast calls this once at startup, after creating the per-instance
/// data dir, so `tugtool host instance prune` (Step 14) has an anchor to
/// detect orphaned data dirs whose owning bundle has been moved or
/// removed.
///
/// To avoid needless filesystem churn (and to keep mtimes stable for
/// observers), the function reads the existing marker and skips the
/// write when its content already matches the desired path. Any I/O
/// error during the existence-check is treated as "marker absent" so
/// the next write attempt proceeds.
///
/// Returns a [`MarkerWrite`] describing what happened.
pub fn write_bundle_path_marker() -> std::io::Result<MarkerWrite> {
    let Some(bundle) = bundle_path_from_env() else {
        return Ok(MarkerWrite::Skipped);
    };
    if instance_id().is_none() {
        return Ok(MarkerWrite::Skipped);
    }

    let dir = data_dir();
    std::fs::create_dir_all(&dir)?;

    let marker = dir.join(BUNDLE_PATH_MARKER);
    let desired = bundle.to_string_lossy().into_owned();

    if let Ok(existing) = std::fs::read_to_string(&marker)
        && existing == desired
    {
        return Ok(MarkerWrite::Unchanged);
    }

    std::fs::write(&marker, desired.as_bytes())?;
    Ok(MarkerWrite::Written)
}

/// The Tug application-data root — `<platform-data-dir>/Tug` — and the
/// single origin of every path in this module.
///
/// [`ENV_DATA_DIR`] relocates the platform data dir when set and non-empty;
/// `Tug` is still appended, so an override of `/tmp/x` yields `/tmp/x/Tug`.
/// Every other resolver in the workspace routes through here rather than
/// calling `dirs::data_dir()` itself, so one variable moves the whole tree
/// and a test run cannot reach live state through a forgotten call site.
pub fn base_data_dir() -> PathBuf {
    match env::var_os(ENV_DATA_DIR).filter(|v| !v.is_empty()) {
        Some(dir) => PathBuf::from(dir).join("Tug"),
        None => platform_data_root(),
    }
}

/// The user's real data root, ignoring [`ENV_DATA_DIR`]. The isolation guard
/// measures against this; nothing else should call it.
fn platform_data_root() -> PathBuf {
    dirs::data_dir().unwrap_or_else(env::temp_dir).join("Tug")
}

/// Enforce [`ENV_TEST_ISOLATION`]: when the caller has asserted isolation,
/// a resolved path inside the user's real data root is a bug in the test's
/// environment, not something to write through.
///
/// Returns `path` unchanged in every other case, so the check costs one
/// env lookup on the normal path and is a no-op in the shipping app.
fn guard_isolated(path: PathBuf) -> PathBuf {
    if env::var_os(ENV_TEST_ISOLATION).is_none_or(|v| v.is_empty()) {
        return path;
    }
    let live = platform_data_root();
    assert!(
        !path.starts_with(&live),
        "{ENV_TEST_ISOLATION} is set, but {} resolved inside the live data root {}. \
         Set {ENV_DATA_DIR} to a scratch directory before resolving Tug paths.",
        path.display(),
        live.display(),
    );
    path
}

#[cfg(test)]
mod tests {
    use super::*;
    use serial_test::serial;
    use std::ffi::OsString;

    /// RAII guard that restores `TUG_INSTANCE_ID` and `TUG_BUNDLE_PATH`
    /// to their original values when dropped. Tests that mutate the
    /// process environment use this so a panic mid-test cannot leak
    /// state into the next.
    struct EnvGuard {
        instance: Option<OsString>,
        bundle: Option<OsString>,
    }

    impl EnvGuard {
        fn snapshot() -> Self {
            Self {
                instance: env::var_os(ENV_INSTANCE_ID),
                bundle: env::var_os(ENV_BUNDLE_PATH),
            }
        }
    }

    impl Drop for EnvGuard {
        fn drop(&mut self) {
            unsafe {
                match &self.instance {
                    Some(v) => env::set_var(ENV_INSTANCE_ID, v),
                    None => env::remove_var(ENV_INSTANCE_ID),
                }
                match &self.bundle {
                    Some(v) => env::set_var(ENV_BUNDLE_PATH, v),
                    None => env::remove_var(ENV_BUNDLE_PATH),
                }
            }
        }
    }

    fn set_instance(id: Option<&str>) {
        unsafe {
            match id {
                Some(v) => env::set_var(ENV_INSTANCE_ID, v),
                None => env::remove_var(ENV_INSTANCE_ID),
            }
        }
    }

    fn set_bundle(path: Option<&str>) {
        unsafe {
            match path {
                Some(v) => env::set_var(ENV_BUNDLE_PATH, v),
                None => env::remove_var(ENV_BUNDLE_PATH),
            }
        }
    }

    #[test]
    #[serial]
    fn instance_id_reads_env() {
        let _g = EnvGuard::snapshot();
        set_instance(Some("test-id"));
        assert_eq!(instance_id().as_deref(), Some("test-id"));
    }

    #[test]
    #[serial]
    fn instance_id_none_when_unset() {
        let _g = EnvGuard::snapshot();
        set_instance(None);
        assert_eq!(instance_id(), None);
    }

    #[test]
    #[serial]
    fn instance_id_none_when_empty() {
        let _g = EnvGuard::snapshot();
        set_instance(Some(""));
        assert_eq!(instance_id(), None);
    }

    #[test]
    #[serial]
    fn data_dir_with_instance_id_uses_instances_subdir() {
        let _g = EnvGuard::snapshot();
        set_instance(Some("debug-foo"));
        let dir = data_dir();
        assert!(
            dir.ends_with("Tug/instances/debug-foo"),
            "expected .../Tug/instances/debug-foo, got {}",
            dir.display()
        );
    }

    #[test]
    #[serial]
    fn data_dir_legacy_when_instance_id_unset() {
        let _g = EnvGuard::snapshot();
        set_instance(None);
        let dir = data_dir();
        assert!(
            dir.ends_with("Tug"),
            "expected legacy .../Tug, got {}",
            dir.display()
        );
    }

    #[test]
    #[serial]
    fn log_dir_is_under_data_dir() {
        let _g = EnvGuard::snapshot();
        set_instance(Some("debug-bar"));
        let dir = log_dir();
        assert!(dir.ends_with("Tug/instances/debug-bar/Logs"));
    }

    #[test]
    #[serial]
    fn log_dir_legacy_when_instance_id_unset() {
        let _g = EnvGuard::snapshot();
        set_instance(None);
        let dir = log_dir();
        assert!(dir.ends_with("Tug/Logs"));
    }

    #[test]
    #[serial]
    fn tugbank_and_sessions_db_paths_none_when_unset() {
        let _g = EnvGuard::snapshot();
        set_instance(None);
        assert_eq!(tugbank_db_path(), None);
        assert_eq!(sessions_db_path(), None);
    }

    #[test]
    #[serial]
    fn tugbank_and_sessions_db_paths_some_when_set() {
        let _g = EnvGuard::snapshot();
        set_instance(Some("debug-baz"));
        let tb = tugbank_db_path().expect("expected Some when ID set");
        let sl = sessions_db_path().expect("expected Some when ID set");
        assert!(tb.ends_with("Tug/instances/debug-baz/tugbank.db"));
        assert!(sl.ends_with("Tug/instances/debug-baz/sessions.db"));
    }

    /// Snapshot/restore for one arbitrary variable.
    struct VarGuard(&'static str, Option<OsString>);

    impl VarGuard {
        fn set(key: &'static str, value: Option<&std::path::Path>) -> Self {
            let g = Self(key, env::var_os(key));
            unsafe {
                match value {
                    Some(v) => env::set_var(key, v),
                    None => env::remove_var(key),
                }
            }
            g
        }
    }

    impl Drop for VarGuard {
        fn drop(&mut self) {
            unsafe {
                match &self.1 {
                    Some(v) => env::set_var(self.0, v),
                    None => env::remove_var(self.0),
                }
            }
        }
    }

    /// The data root must be resolved in exactly one place. A crate that
    /// calls `dirs::data_dir()` or `dirs::home_dir()` itself is invisible
    /// to [`ENV_DATA_DIR`], so a test run resolves the user's live
    /// databases and a second process maps a live SQLite `-shm` — the
    /// shape of the tugcast SIGBUS crashes of 2026-08-02.
    #[test]
    fn no_ad_hoc_data_dir_resolution() {
        let crates_root = crate::source_scan::crates_root();
        let chokepoint = crates_root.join("tugcore/src/instance.rs");
        let mut offenders = Vec::new();
        for (path, production) in crate::source_scan::production_sources() {
            if path == chokepoint {
                continue;
            }
            // Comments and doc prose legitimately spell these out; only
            // code counts. `dirs::home_dir()` is deliberately NOT banned —
            // tilde expansion in path completion and permissions is a
            // different concern from the data root.
            for line in production.lines() {
                let code = line.trim_start();
                if code.starts_with("//") || code.starts_with('*') {
                    continue;
                }
                for call in ["dirs::data_dir(", "Application Support/Tug"] {
                    if code.contains(call) {
                        offenders.push(format!("{} ({call})", path.display()));
                    }
                }
            }
        }
        assert!(
            offenders.is_empty(),
            "data-root resolution outside tugcore::instance::base_data_dir — \
             route these through it so {ENV_DATA_DIR} moves the whole tree: {offenders:#?}"
        );
    }

    /// Crates that take their instance paths as a [`Paths`] value built once at
    /// their caller's edge. Listing a crate here is how it adopts the struct:
    /// from then on the test below holds it to having no other way in.
    const ADOPTED_PATHS: &[&str] = &["tugarc-core"];

    /// A crate that has adopted [`Paths`] reads the environment nowhere. Its
    /// paths arrive as a value, which is what lets its tests hand it
    /// `Paths::under(tempdir)` instead of setting a process-wide variable and
    /// serializing on it. Two things would reopen that door: a raw `env::var`
    /// of a `TUG_` name, and a call to one of the free functions here (or in
    /// `tugtool_core::paths`) that reads the environment on the crate's behalf.
    #[test]
    fn adopted_crates_take_their_paths_from_paths() {
        const ENV_READING: &[&str] = &[
            "instance_id(",
            "base_data_dir(",
            "data_dir(",
            "log_dir(",
            "tugbank_db_path(",
            "sessions_db_path(",
            "resolve_sessions_db_path(",
            "changes_db_path(",
            "prompt_history_db_path(",
            "session_index_db_path(",
            "emblem_rotation_db_path(",
            "report_gaps_db_path(",
            "apptest_results_db_path(",
            "test_results_db_path(",
            "jots_path(",
            "notify_socket_path(",
            "bundle_path_marker(",
            "short_token(",
            "tmux_socket_label(",
            "tmux_bin(",
            "reap_instance_tmux(",
            "instance_tmux_live(",
            "project_state_dir(",
            "arc_log_path(",
        ];
        let crates_root = crate::source_scan::crates_root();
        let mut offenders = Vec::new();
        for (path, production) in crate::source_scan::production_sources() {
            let rel = path.strip_prefix(&crates_root).expect("under crates/");
            let krate = rel.components().next().expect("crate dir");
            if !ADOPTED_PATHS.iter().any(|c| krate.as_os_str() == *c) {
                continue;
            }
            for (n, line) in production.lines().enumerate() {
                let code = line.trim_start();
                if code.starts_with("//") || code.starts_with('*') {
                    continue;
                }
                let at = format!("{}:{}", rel.display(), n + 1);
                for read in ["env::var(", "env::var_os("] {
                    for (i, _) in code.match_indices(read) {
                        let arg = code[i + read.len()..].trim_start();
                        let plain = arg.starts_with('"') && !arg[1..].starts_with("TUG_");
                        if !plain {
                            offenders.push(format!("{at} ({read}{arg})"));
                        }
                    }
                }
                for read in ["env::vars(", "env::vars_os("] {
                    if code.contains(read) {
                        offenders.push(format!("{at} ({read})"));
                    }
                }
                for call in ENV_READING {
                    for (i, _) in code.match_indices(call) {
                        let before = &code[..i];
                        let joined = before
                            .chars()
                            .next_back()
                            .is_some_and(|c| c.is_alphanumeric() || c == '_' || c == '.');
                        if !joined && !before.ends_with("fn ") {
                            offenders.push(format!("{at} ({call})"));
                        }
                    }
                }
            }
        }
        assert!(
            offenders.is_empty(),
            "a crate that has adopted Paths reached the environment — take the \
             path from the `Paths` its caller passed instead: {offenders:#?}"
        );
    }

    #[test]
    #[serial]
    fn data_dir_override_relocates_the_whole_tree() {
        let _e = EnvGuard::snapshot();
        let tmp = tempfile::tempdir().unwrap();
        let _d = VarGuard::set(ENV_DATA_DIR, Some(tmp.path()));
        let _i = VarGuard::set(ENV_TEST_ISOLATION, None);
        set_instance(Some("debug-relocated"));

        // `Tug` is still appended, so an override of `/x` yields `/x/Tug` —
        // the same contract tugcode's `tugDataRoot()` implements.
        assert_eq!(base_data_dir(), tmp.path().join("Tug"));
        for p in [
            data_dir(),
            changes_db_path(),
            jots_path(),
            prompt_history_db_path(),
            session_index_db_path(),
            emblem_rotation_db_path(),
            report_gaps_db_path(),
        ] {
            assert!(p.starts_with(tmp.path()), "{} escaped", p.display());
        }
        assert!(
            sessions_db_path().unwrap().starts_with(tmp.path()),
            "sessions.db escaped the override"
        );
    }

    #[test]
    #[serial]
    #[should_panic(expected = "resolved inside the live data root")]
    fn the_guard_fires_when_isolation_is_asserted_but_unconfigured() {
        let _e = EnvGuard::snapshot();
        let _d = VarGuard::set(ENV_DATA_DIR, None);
        let _i = VarGuard::set(ENV_TEST_ISOLATION, Some(std::path::Path::new("1")));
        set_instance(Some("debug-guard"));
        // No ENV_DATA_DIR, so this resolves the user's real ledger directory.
        let _ = data_dir();
    }

    #[test]
    #[serial]
    fn the_guard_is_silent_when_the_path_is_redirected() {
        let _e = EnvGuard::snapshot();
        let tmp = tempfile::tempdir().unwrap();
        let _d = VarGuard::set(ENV_DATA_DIR, Some(tmp.path()));
        let _i = VarGuard::set(ENV_TEST_ISOLATION, Some(std::path::Path::new("1")));
        set_instance(Some("debug-quiet"));
        assert!(data_dir().starts_with(tmp.path()));
    }

    #[test]
    #[serial]
    fn resolve_sessions_db_prefers_override_then_instance() {
        let _e = EnvGuard::snapshot();
        let tmp = tempfile::tempdir().unwrap();
        let _d = VarGuard::set(ENV_DATA_DIR, Some(tmp.path()));
        let _i = VarGuard::set(ENV_TEST_ISOLATION, None);
        let seeded = tmp.path().join("seeded.db");
        let _s = VarGuard::set(ENV_SESSIONS_DB, Some(&seeded));
        set_instance(Some("debug-resolve"));
        assert_eq!(resolve_sessions_db_path(), Some(seeded));

        let _s2 = VarGuard::set(ENV_SESSIONS_DB, None);
        assert_eq!(resolve_sessions_db_path(), sessions_db_path());

        // With no instance, the legacy single-instance location — still
        // inside the override, so a test run never reaches the real one.
        set_instance(None);
        let legacy = resolve_sessions_db_path().unwrap();
        assert!(legacy.starts_with(tmp.path()), "{}", legacy.display());
        assert!(legacy.ends_with("sessions.db"));
    }

    /// Snapshot/restore for `TUG_JOTS_PATH` (not covered by `EnvGuard`).
    struct JotsEnvGuard(Option<OsString>);
    impl JotsEnvGuard {
        fn snapshot() -> Self {
            Self(env::var_os(ENV_JOTS_PATH))
        }
    }
    impl Drop for JotsEnvGuard {
        fn drop(&mut self) {
            unsafe {
                match &self.0 {
                    Some(v) => env::set_var(ENV_JOTS_PATH, v),
                    None => env::remove_var(ENV_JOTS_PATH),
                }
            }
        }
    }

    #[test]
    #[serial]
    fn jots_path_default_is_machine_global_and_instance_independent() {
        let _g = EnvGuard::snapshot();
        let _s = JotsEnvGuard::snapshot();
        unsafe { env::remove_var(ENV_JOTS_PATH) };
        // Independent of TUG_INSTANCE_ID: same path with the ID set or unset.
        set_instance(None);
        let unset = jots_path();
        set_instance(Some("debug-foo"));
        let set = jots_path();
        assert_eq!(unset, set);
        assert!(set.ends_with("Tug/jots.json"));
    }

    #[test]
    #[serial]
    fn jots_path_env_override_wins() {
        let _s = JotsEnvGuard::snapshot();
        unsafe { env::set_var(ENV_JOTS_PATH, "/tmp/custom-jots.json") };
        assert_eq!(jots_path(), PathBuf::from("/tmp/custom-jots.json"));
    }

    #[test]
    #[serial]
    fn jots_path_ignores_empty_env() {
        let _s = JotsEnvGuard::snapshot();
        unsafe { env::set_var(ENV_JOTS_PATH, "") };
        assert!(jots_path().ends_with("Tug/jots.json"));
    }

    #[test]
    #[serial]
    fn prompt_history_db_path_default_is_machine_global_and_instance_independent() {
        let _g = EnvGuard::snapshot();
        let _s = VarGuard::set(ENV_PROMPT_HISTORY_DB, None);
        // Independent of TUG_INSTANCE_ID: same path with the ID set or unset.
        set_instance(None);
        let unset = prompt_history_db_path();
        set_instance(Some("debug-foo"));
        let set = prompt_history_db_path();
        assert_eq!(unset, set);
        assert!(set.ends_with("Tug/prompt_history.db"));
    }

    #[test]
    #[serial]
    fn prompt_history_db_path_env_override_wins() {
        let _s = VarGuard::set(
            ENV_PROMPT_HISTORY_DB,
            Some(std::path::Path::new("/tmp/custom-prompts.db")),
        );
        assert_eq!(
            prompt_history_db_path(),
            PathBuf::from("/tmp/custom-prompts.db")
        );
    }

    #[test]
    #[serial]
    fn prompt_history_db_path_ignores_empty_env() {
        let _s = VarGuard::set(ENV_PROMPT_HISTORY_DB, Some(std::path::Path::new("")));
        assert!(prompt_history_db_path().ends_with("Tug/prompt_history.db"));
    }

    #[test]
    #[serial]
    fn session_index_db_path_default_is_machine_global_and_instance_independent() {
        let _g = EnvGuard::snapshot();
        let _s = VarGuard::set(ENV_SESSION_INDEX_DB, None);
        set_instance(None);
        let unset = session_index_db_path();
        set_instance(Some("debug-foo"));
        let set = session_index_db_path();
        assert_eq!(unset, set);
        assert!(set.ends_with("Tug/session_index.db"));
    }

    #[test]
    #[serial]
    fn session_index_db_path_env_override_wins() {
        let _s = VarGuard::set(
            ENV_SESSION_INDEX_DB,
            Some(std::path::Path::new("/tmp/custom-session-index.db")),
        );
        assert_eq!(
            session_index_db_path(),
            PathBuf::from("/tmp/custom-session-index.db")
        );
    }

    #[test]
    #[serial]
    fn session_index_db_path_ignores_empty_env() {
        let _s = VarGuard::set(ENV_SESSION_INDEX_DB, Some(std::path::Path::new("")));
        assert!(session_index_db_path().ends_with("Tug/session_index.db"));
    }

    #[test]
    #[serial]
    fn semantic_db_path_is_per_instance_and_the_override_wins() {
        let _g = EnvGuard::snapshot();
        let _s = VarGuard::set(ENV_SEMANTIC_DB, None);
        set_instance(Some("debug-foo"));
        assert!(semantic_db_path().ends_with("instances/debug-foo/semantic.db"));
        set_instance(Some("debug-bar"));
        assert!(semantic_db_path().ends_with("instances/debug-bar/semantic.db"));
        let _s = VarGuard::set(
            ENV_SEMANTIC_DB,
            Some(std::path::Path::new("/tmp/custom-semantic.db")),
        );
        assert_eq!(semantic_db_path(), PathBuf::from("/tmp/custom-semantic.db"));
    }

    #[test]
    #[serial]
    fn report_gaps_db_path_default_is_machine_global_and_instance_independent() {
        let _g = EnvGuard::snapshot();
        let _s = VarGuard::set(ENV_REPORT_GAPS_DB, None);
        set_instance(None);
        let unset = report_gaps_db_path();
        set_instance(Some("debug-foo"));
        let set = report_gaps_db_path();
        assert_eq!(unset, set);
        assert!(set.ends_with("Tug/report_gaps.db"));
    }

    #[test]
    #[serial]
    fn report_gaps_db_path_env_override_wins_and_ignores_empty() {
        let _s = VarGuard::set(
            ENV_REPORT_GAPS_DB,
            Some(std::path::Path::new("/tmp/custom-report-gaps.db")),
        );
        assert_eq!(
            report_gaps_db_path(),
            PathBuf::from("/tmp/custom-report-gaps.db")
        );
        let _s = VarGuard::set(ENV_REPORT_GAPS_DB, Some(std::path::Path::new("")));
        assert!(report_gaps_db_path().ends_with("Tug/report_gaps.db"));
    }

    #[test]
    #[serial]
    fn apptest_results_db_path_default_is_machine_global_and_instance_independent() {
        let _g = EnvGuard::snapshot();
        let _s = VarGuard::set(ENV_APPTEST_RESULTS_DB, None);
        set_instance(None);
        let unset = apptest_results_db_path();
        set_instance(Some("debug-foo"));
        let set = apptest_results_db_path();
        assert_eq!(unset, set);
        assert!(set.ends_with("Tug/apptest_results.db"));
    }

    #[test]
    #[serial]
    fn apptest_results_db_path_env_override_wins() {
        let _s = VarGuard::set(
            ENV_APPTEST_RESULTS_DB,
            Some(std::path::Path::new("/tmp/custom-apptest.db")),
        );
        assert_eq!(
            apptest_results_db_path(),
            PathBuf::from("/tmp/custom-apptest.db")
        );
    }

    #[test]
    #[serial]
    fn apptest_results_db_path_ignores_empty_env() {
        let _s = VarGuard::set(ENV_APPTEST_RESULTS_DB, Some(std::path::Path::new("")));
        assert!(apptest_results_db_path().ends_with("Tug/apptest_results.db"));
    }

    #[test]
    #[serial]
    fn test_results_db_path_default_is_machine_global_and_instance_independent() {
        let _g = EnvGuard::snapshot();
        let _s = VarGuard::set(ENV_TEST_RESULTS_DB, None);
        set_instance(None);
        let unset = test_results_db_path();
        set_instance(Some("debug-foo"));
        let set = test_results_db_path();
        assert_eq!(unset, set);
        assert!(set.ends_with("Tug/test_results.db"));
    }

    #[test]
    #[serial]
    fn test_results_db_path_env_override_wins() {
        let _s = VarGuard::set(
            ENV_TEST_RESULTS_DB,
            Some(std::path::Path::new("/tmp/custom-test-results.db")),
        );
        assert_eq!(
            test_results_db_path(),
            PathBuf::from("/tmp/custom-test-results.db")
        );
    }

    #[test]
    #[serial]
    fn test_results_db_path_ignores_empty_env() {
        let _s = VarGuard::set(ENV_TEST_RESULTS_DB, Some(std::path::Path::new("")));
        assert!(test_results_db_path().ends_with("Tug/test_results.db"));
    }

    #[test]
    #[serial]
    fn notify_socket_path_suffixed_when_id_set() {
        let _g = EnvGuard::snapshot();
        set_instance(Some("debug-qux"));
        let sock = notify_socket_path();
        let name = sock.file_name().unwrap().to_str().unwrap();
        // Keyed on the short token, not the raw ID, so the path stays
        // under sun_path even for long IDs.
        let tok = short_token().unwrap();
        assert_eq!(name, format!("tugbank-notify-{tok}.sock"));
        // The token is fixed-width 8-hex, so the socket name length is
        // bounded regardless of how long the instance ID grows.
        assert_eq!(tok.len(), 8);
    }

    #[test]
    #[serial]
    fn short_token_and_tmux_label_track_instance_id() {
        let _g = EnvGuard::snapshot();
        set_instance(Some("apptest-27b5400c-7d5e-4a9a-99a0-4f787deb6d80"));
        let tok = short_token().expect("token when ID set");
        assert_eq!(tok.len(), 8);
        // Pinned vector. Swift's `InstanceConfig.shortToken` and the
        // app-test harness's `fnv1a.ts` must produce this same string
        // for this same id — three implementations addressing one
        // instance's resources cannot be allowed to drift silently.
        assert_eq!(tok, "a419f8f0");
        assert_eq!(tmux_socket_label().unwrap(), format!("tug-{tok}"));
        set_instance(None);
        assert_eq!(short_token(), None);
        assert_eq!(tmux_socket_label(), None);
    }

    #[test]
    #[serial]
    fn notify_socket_path_legacy_when_id_unset() {
        let _g = EnvGuard::snapshot();
        set_instance(None);
        let sock = notify_socket_path();
        let name = sock.file_name().unwrap().to_str().unwrap();
        assert_eq!(name, "tugbank-notify.sock");
    }

    #[test]
    #[serial]
    fn bundle_path_marker_under_data_dir() {
        let _g = EnvGuard::snapshot();
        set_instance(Some("debug-marker"));
        let marker = bundle_path_marker();
        assert!(marker.ends_with("Tug/instances/debug-marker/bundle-path"));
    }

    #[test]
    #[serial]
    fn bundle_path_from_env_reads_var() {
        let _g = EnvGuard::snapshot();
        set_bundle(Some("/Applications/Tug.app"));
        assert_eq!(
            bundle_path_from_env(),
            Some(PathBuf::from("/Applications/Tug.app"))
        );
    }

    #[test]
    #[serial]
    fn bundle_path_from_env_none_when_unset_or_empty() {
        let _g = EnvGuard::snapshot();
        set_bundle(None);
        assert_eq!(bundle_path_from_env(), None);
        set_bundle(Some(""));
        assert_eq!(bundle_path_from_env(), None);
    }

    #[test]
    #[serial]
    fn write_marker_skipped_when_env_unset() {
        let _e = EnvGuard::snapshot();
        let tmp = tempfile::tempdir().unwrap();
        let _h = VarGuard::set(ENV_DATA_DIR, Some(tmp.path()));
        set_instance(None);
        set_bundle(None);
        assert_eq!(write_bundle_path_marker().unwrap(), MarkerWrite::Skipped);
        set_instance(Some("debug-foo"));
        set_bundle(None);
        assert_eq!(write_bundle_path_marker().unwrap(), MarkerWrite::Skipped);
        set_instance(None);
        set_bundle(Some("/Applications/Tug.app"));
        assert_eq!(write_bundle_path_marker().unwrap(), MarkerWrite::Skipped);
    }

    #[test]
    #[serial]
    fn write_marker_writes_then_no_op_on_repeat() {
        let _e = EnvGuard::snapshot();
        let tmp = tempfile::tempdir().unwrap();
        let _h = VarGuard::set(ENV_DATA_DIR, Some(tmp.path()));
        set_instance(Some("debug-write"));
        set_bundle(Some("/Applications/Tug.app"));

        assert_eq!(write_bundle_path_marker().unwrap(), MarkerWrite::Written);
        let marker = bundle_path_marker();
        assert_eq!(
            std::fs::read_to_string(&marker).unwrap(),
            "/Applications/Tug.app"
        );

        assert_eq!(write_bundle_path_marker().unwrap(), MarkerWrite::Unchanged);
    }

    #[test]
    #[serial]
    fn write_marker_rewrites_when_path_changes() {
        let _e = EnvGuard::snapshot();
        let tmp = tempfile::tempdir().unwrap();
        let _h = VarGuard::set(ENV_DATA_DIR, Some(tmp.path()));
        set_instance(Some("debug-rewrite"));
        set_bundle(Some("/Applications/Tug.app"));
        assert_eq!(write_bundle_path_marker().unwrap(), MarkerWrite::Written);

        set_bundle(Some("/Users/x/build/Tug.app"));
        assert_eq!(write_bundle_path_marker().unwrap(), MarkerWrite::Written);
        let marker = bundle_path_marker();
        assert_eq!(
            std::fs::read_to_string(&marker).unwrap(),
            "/Users/x/build/Tug.app"
        );
    }

    #[test]
    fn own_sessions_db_is_the_file_directly_in_the_data_dir() {
        let dir = PathBuf::from("/data/Tug/instances/release-main");
        assert!(sessions_db_is_own_at(&dir.join("sessions.db"), &dir));
    }

    #[test]
    fn a_foreign_instances_sessions_db_is_not_own() {
        let mine = PathBuf::from("/data/Tug/instances/release-main");
        let theirs = PathBuf::from("/data/Tug/instances/debug-wizard/sessions.db");
        assert!(!sessions_db_is_own_at(&theirs, &mine));
    }

    /// The instance-less process is the case parent-equality exists for: its
    /// data dir is the base, and a `starts_with` test would read every
    /// instance's ledger under it as its own.
    #[test]
    fn a_foreign_instances_sessions_db_is_not_own_to_an_instance_less_process() {
        let base = PathBuf::from("/data/Tug");
        assert!(sessions_db_is_own_at(&base.join("sessions.db"), &base));
        assert!(!sessions_db_is_own_at(
            &PathBuf::from("/data/Tug/instances/debug-wizard/sessions.db"),
            &base
        ));
    }

    #[test]
    fn own_sessions_db_normalizes_dot_segments() {
        let dir = PathBuf::from("/data/Tug/instances/release-main");
        assert!(sessions_db_is_own_at(
            &PathBuf::from("/data/Tug/instances/debug-other/../release-main/./sessions.db"),
            &dir
        ));
    }

    #[test]
    #[serial]
    fn override_naming_another_instance_is_refused() {
        let _e = EnvGuard::snapshot();
        let tmp = tempfile::tempdir().unwrap();
        let _h = VarGuard::set(ENV_DATA_DIR, Some(tmp.path()));
        let _i = VarGuard::set(ENV_TEST_ISOLATION, None);
        set_instance(Some("release-main"));
        let theirs = tmp
            .path()
            .join("Tug/instances/debug-wizard-downloads/sessions.db");
        let _s = VarGuard::set(ENV_SESSIONS_DB, Some(&theirs));

        let (foreign, own) = foreign_sessions_db_override().expect("refusal");
        assert_eq!(foreign, theirs);
        assert_eq!(own, tmp.path().join("Tug/instances/release-main"));
    }

    #[test]
    #[serial]
    fn override_naming_this_instance_is_honoured() {
        let _e = EnvGuard::snapshot();
        let tmp = tempfile::tempdir().unwrap();
        let _h = VarGuard::set(ENV_DATA_DIR, Some(tmp.path()));
        let _i = VarGuard::set(ENV_TEST_ISOLATION, None);
        set_instance(Some("release-main"));
        let mine = tmp.path().join("Tug/instances/release-main/sessions.db");
        let _s = VarGuard::set(ENV_SESSIONS_DB, Some(&mine));

        assert_eq!(foreign_sessions_db_override(), None);
        assert_eq!(resolve_sessions_db_path(), Some(mine));
    }

    /// A harness that asserted isolation built its environment on purpose,
    /// so the override it set is the one the process must use.
    #[test]
    #[serial]
    fn the_isolation_variable_waives_the_refusal() {
        let _e = EnvGuard::snapshot();
        let tmp = tempfile::tempdir().unwrap();
        let _h = VarGuard::set(ENV_DATA_DIR, Some(tmp.path()));
        let _i = VarGuard::set(ENV_TEST_ISOLATION, Some(std::path::Path::new("1")));
        set_instance(Some("release-main"));
        let elsewhere = tmp.path().join("scratch/sessions.db");
        let _s = VarGuard::set(ENV_SESSIONS_DB, Some(&elsewhere));

        assert_eq!(foreign_sessions_db_override(), None);
        assert_eq!(resolve_sessions_db_path(), Some(elsewhere));
    }

    #[test]
    #[serial]
    fn no_override_is_nothing_to_refuse() {
        let _e = EnvGuard::snapshot();
        let tmp = tempfile::tempdir().unwrap();
        let _h = VarGuard::set(ENV_DATA_DIR, Some(tmp.path()));
        let _i = VarGuard::set(ENV_TEST_ISOLATION, None);
        let _s = VarGuard::set(ENV_SESSIONS_DB, None);
        set_instance(Some("release-main"));

        assert_eq!(foreign_sessions_db_override(), None);
    }

    /// Every per-ledger override this module honours, for tests that set or
    /// clear them all at once.
    const LEDGER_OVERRIDES: [&str; 10] = [
        ENV_SESSIONS_DB,
        ENV_SEMANTIC_DB,
        ENV_CHANGES_DB,
        ENV_PROMPT_HISTORY_DB,
        ENV_SESSION_INDEX_DB,
        ENV_EMBLEM_ROTATION_DB,
        ENV_REPORT_GAPS_DB,
        ENV_APPTEST_RESULTS_DB,
        ENV_TEST_RESULTS_DB,
        ENV_JOTS_PATH,
    ];

    /// Assert that a fresh `Paths::from_env()` answers what each free
    /// function answers in the current environment.
    fn assert_from_env_agrees_with_the_free_functions() {
        let p = Paths::from_env();
        assert_eq!(p.instance_id, instance_id());
        assert_eq!(p.base_data_dir, base_data_dir());
        assert_eq!(p.data_dir, data_dir());
        assert_eq!(p.log_dir(), log_dir());
        assert_eq!(p.tugbank_db(), tugbank_db_path());
        assert_eq!(p.instance_sessions_db(), sessions_db_path());
        assert_eq!(Some(p.sessions_db.clone()), resolve_sessions_db_path());
        assert_eq!(p.semantic_db, semantic_db_path());
        assert_eq!(p.changes_db, changes_db_path());
        assert_eq!(p.prompt_history_db, prompt_history_db_path());
        assert_eq!(p.session_index_db, session_index_db_path());
        assert_eq!(p.emblem_rotation_db, emblem_rotation_db_path());
        assert_eq!(p.apptest_results_db, apptest_results_db_path());
        assert_eq!(p.test_results_db, test_results_db_path());
        assert_eq!(p.jots, jots_path());
        assert_eq!(p.bundle_path_marker(), bundle_path_marker());
        assert_eq!(p.short_token(), short_token());
        assert_eq!(p.tmux_socket_label(), tmux_socket_label());
        assert_eq!(p.notify_socket_path(), notify_socket_path());
        assert_eq!(p.tmux_bin, tmux_bin());
    }

    #[test]
    #[serial]
    fn from_env_agrees_with_the_free_functions_with_and_without_overrides() {
        let _e = EnvGuard::snapshot();
        let tmp = tempfile::tempdir().unwrap();
        let _d = VarGuard::set(ENV_DATA_DIR, Some(tmp.path()));
        let cleared: Vec<VarGuard> = LEDGER_OVERRIDES
            .iter()
            .map(|var| VarGuard::set(var, None))
            .collect();

        for id in [Some("debug-paths"), None] {
            set_instance(id);
            assert_from_env_agrees_with_the_free_functions();
        }
        drop(cleared);

        let overridden: Vec<VarGuard> = LEDGER_OVERRIDES
            .iter()
            .map(|var| VarGuard::set(var, Some(&tmp.path().join(format!("{var}.db")))))
            .collect();
        for id in [Some("debug-paths"), None] {
            set_instance(id);
            assert_from_env_agrees_with_the_free_functions();
            let p = Paths::from_env();
            assert_eq!(p.sessions_db, tmp.path().join("TUG_SESSIONS_DB.db"));
            assert_eq!(p.jots, tmp.path().join("TUG_JOTS_PATH.db"));
        }
        drop(overridden);
    }

    #[test]
    fn under_roots_every_path_at_the_given_directory() {
        let dir = Path::new("/scratch/one-test");
        let p = Paths::under(dir);
        let base = dir.join("Tug");
        assert_eq!(p.instance_id, None);
        assert_eq!(p.base_data_dir, base);
        assert_eq!(p.data_dir, base);
        assert_eq!(p.log_dir(), base.join("Logs"));
        assert_eq!(p.tugbank_db(), None);
        assert_eq!(p.instance_sessions_db(), None);
        assert_eq!(p.sessions_db, legacy_data_dir_of(&base).join("sessions.db"));
        assert_eq!(p.changes_db, base.join("changes.db"));
        assert_eq!(p.prompt_history_db, base.join("prompt_history.db"));
        assert_eq!(p.session_index_db, base.join("session_index.db"));
        assert_eq!(p.emblem_rotation_db, base.join("emblem_rotation.db"));
        assert_eq!(p.apptest_results_db, base.join("apptest_results.db"));
        assert_eq!(p.test_results_db, base.join("test_results.db"));
        assert_eq!(p.jots, base.join("jots.json"));
        assert_eq!(p.tmux_bin, "tmux");
        assert!(!p.is_live());
    }

    /// `under(dir)` is the environment `TUG_DATA_DIR=<dir>` with no instance
    /// and no override would produce — the swap a test makes when it stops
    /// setting the variable.
    #[test]
    #[serial]
    fn under_matches_from_env_with_the_data_dir_set_and_nothing_else() {
        let _e = EnvGuard::snapshot();
        let tmp = tempfile::tempdir().unwrap();
        let _d = VarGuard::set(ENV_DATA_DIR, Some(tmp.path()));
        let _cleared: Vec<VarGuard> = LEDGER_OVERRIDES
            .iter()
            .map(|var| VarGuard::set(var, None))
            .collect();
        set_instance(None);
        // A shell inside Tug.app inherits the bundled tmux; `under` never does.
        let _t = VarGuard::set("TUG_TMUX", None);
        assert_eq!(Paths::under(tmp.path()), Paths::from_env());
    }
}
