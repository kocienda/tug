//! Aggregate changeset feed — the account-global view of every open
//! project's dirty state (CHANGESET_ALL, 0x24).
//!
//! One process-level feed (delivered like USAGE/DIGEST, registered once in
//! `main.rs`, fanned out to every deck), replacing the per-workspace
//! `ChangesetFeed`. On each recompute it enumerates the current
//! `WorkspaceRegistry` entries (the open session cards + bootstrap) and composes
//! one [`ProjectChangeset`] per project: a git working tree goes through the
//! shared [`compose_snapshot`] building block; a non-repo dir yields a
//! `no_repo: true` element the card renders with an "Initialize git"
//! affordance. The result is one [`WorkspacesChangesetSnapshot`] frame.
//!
//! Recompute triggers: a scoped mark ([`ScopedBump`]) that a workspace's git
//! watch and the attribution intercept (via `ChangesetBumper`, after each
//! file-event write) fire with the project root they are about, and a
//! process-global `Notify` ("global bump") that
//! `WorkspaceRegistry::get_or_create`/`release` fire when a
//! project's first/last session card opens/closes — plus a poll fallback that
//! catches hand edits. Emission is diff-suppressed.
//!
//! One deliberate exception to "every recompute is driven by a real event"
//! ([P12], Risk R01): out-of-process draft writes (`tugtool draft set`, a
//! skill authoring a landing draft) are invisible to this process's bump. A
//! 2 s drafts-version probe (`MAX(updated_at)` over
//! `changes.changeset_drafts`) fires the existing bump only when the value
//! moves — the event is real (a draft write), only its *observation* is
//! polled, the same relationship `git_watch` has to git state.
//!
//! The same probe stats each open project's `arc-log.md` ([P06]). That file
//! lives under the data dir rather than the workspace, so a log-only write
//! reaches no watcher at all — and since the join now derives its
//! readiness from what the log records, an unobserved append would leave a
//! ready arc dark until something unrelated moved.

use std::sync::Arc;

use async_trait::async_trait;
use tokio::sync::Notify;
use tokio::sync::watch;
use tokio_util::sync::CancellationToken;
use tracing::{debug, info};

use tugcast_core::types::{ChangesetSnapshot, ProjectChangeset, WorkspacesChangesetSnapshot};
use tugcast_core::{FeedId, Frame, SnapshotFeed};

use super::agent_supervisor::BusyProbe;
use super::changeset::{apply_session_rows, compose_snapshot};
use super::git::is_within_git_worktree;
use super::workspace_registry::WorkspaceRegistry;
use crate::session_ledger::SessionLedger;

/// How long a bump waits before recomposing, so a burst of them costs one
/// recompute. Imperceptible against the Changes card's human timescale, and
/// the same scale as the debounce the file watchers already apply.
const BUMP_FLOOR: std::time::Duration = std::time::Duration::from_millis(150);

/// How many times its own cost a recompute is followed by before the next
/// may start: a recompute spawns `git` per project and per arc, so a steady
/// trickle of writes — a fetch job filling a repo, a build — kept a core
/// busy recomputing back to back. Resting three times the cost caps the feed
/// at a quarter of a core however busy the disk is.
const BUMP_COST_FACTOR: u32 = 3;

/// The least a recompute is followed by before the next may start, however
/// cheap it was. A recompute of one small project costs a fraction of a
/// second, nearly all of it in the `git` processes it spawns, so resting by
/// its cost alone let a fetch job drive more than one a second, each
/// spawning a dozen `git`s. Once a second is as live as a list of changed
/// files needs to be while the disk is busy.
///
/// Only a bump that names its project rests ([`ScopedBump`]): a write under
/// a project's root, and an attributed write, which together are what bumps
/// without end. A plain bump names no project and is an act of the app or the
/// user (a session spawned, a deck seated, a draft set, a commit landed) and
/// its frame is awaited. A resumed session's row goes live a few
/// milliseconds after the recompute its project's opening asked for, and the
/// composer seeds the commit message once, from the frame it holds when
/// Changes opens: resting that bump behind the recompute it just missed
/// delivered the draft after the user was already there, and it never
/// showed.
const BUMP_REST_FLOOR: std::time::Duration = std::time::Duration::from_secs(1);

/// The wait after a bump, given what the last recompute cost, how long ago
/// it ended, and whether a plain bump (`whole`) is among what is waiting.
///
/// The rest is counted from the last recompute's end, not from the bump, so
/// it is only ever paid by a bump that follows another closely: a write
/// after a quiet spell waits [`BUMP_FLOOR`] alone, and the frame follows it
/// as fast as it ever did. A plain bump never rests: it waits
/// [`BUMP_FLOOR`], whatever the last recompute cost and however lately it
/// ended.
fn bump_wait(
    last_cost: std::time::Duration,
    since_end: std::time::Duration,
    whole: bool,
) -> std::time::Duration {
    if whole {
        return BUMP_FLOOR;
    }
    let rest = BUMP_REST_FLOOR.max(last_cost * BUMP_COST_FACTOR);
    BUMP_FLOOR.max(rest.saturating_sub(since_end))
}

/// How often the feed logs, at `debug`, which sources bumped it and what the
/// recomputes cost since the last such line.
const BUMP_READING_EVERY: std::time::Duration = std::time::Duration::from_secs(60);

/// Bumps since the last reading, by source.
static BUMP_COUNTS: parking_lot::Mutex<std::collections::BTreeMap<String, u64>> =
    parking_lot::Mutex::new(std::collections::BTreeMap::new());

/// Fire the aggregate's recompute signal on behalf of `source`, and count it.
///
/// Every bump goes through here so the feed can say, at `debug`, what keeps
/// it recomposing: `source` names the site (`git_watch <root>`, `probe
/// drafts`, `cycle_watch`, …). The count is read and reset by the feed's
/// minute reading; nothing else reads it.
pub(crate) fn bump(signal: &Notify, source: &str) {
    debug!(target: "tugcast::bump", source, "aggregate changeset bumped");
    *BUMP_COUNTS.lock().entry(source.to_owned()).or_default() += 1;
    signal.notify_one();
}

/// Take the bump counts since the last reading.
fn take_bump_counts() -> std::collections::BTreeMap<String, u64> {
    std::mem::take(&mut *BUMP_COUNTS.lock())
}

/// The aggregate's second recompute signal: a bump that names the project
/// root it is about, fired by that workspace's git watch and by the
/// attribution intercept after a file-event write in that project.
///
/// The plain signal ([`bump`], or a bare `notify_one` on the shared
/// `Notify`) composes every open project. A write under one project's root
/// can only change that project's repository on the frame, so it is marked
/// here instead, and the feed composes that repository alone
/// ([`Scope::Dirs`]). The two never mix: a plain bump pending beside a
/// marked one composes everything.
#[derive(Default)]
pub(crate) struct ScopedBump {
    dirs: parking_lot::Mutex<std::collections::BTreeSet<std::path::PathBuf>>,
    notify: Notify,
}

impl ScopedBump {
    /// Mark `dir` for recompute on behalf of `source`, and count it.
    pub(crate) fn mark(&self, dir: &std::path::Path, source: &str) {
        debug!(target: "tugcast::bump", source, "aggregate changeset bumped");
        *BUMP_COUNTS.lock().entry(source.to_owned()).or_default() += 1;
        self.dirs.lock().insert(dir.to_path_buf());
        self.notify.notify_one();
    }

    /// Wait for a mark.
    pub(crate) async fn notified(&self) {
        self.notify.notified().await;
    }

    /// Take the roots marked since the last take.
    fn take(&self) -> std::collections::BTreeSet<std::path::PathBuf> {
        std::mem::take(&mut *self.dirs.lock())
    }
}

/// The account-global CHANGESET_ALL feed.
pub struct ChangesetAllFeed {
    /// The set of open projects to enumerate each recompute.
    registry: Arc<WorkspaceRegistry>,
    /// Shared ledger for the per-project `file_events` / owner joins.
    /// `None` in harnesses without a ledger — every dirty file then lands
    /// unattributed.
    ledger: Option<Arc<SessionLedger>>,
    /// Which sessions are still working, read from the supervisor's in-memory
    /// ledger so an arc is not offered for joining while the session that
    /// built it is mid-turn. The default probe reads every session as quiet.
    busy: BusyProbe,
    /// Process-global recompute signal — shared with `ChangesetBumper`, the
    /// registry's open/close hooks, and every workspace's event-driven git
    /// watch (`feeds/git_watch.rs`). Permit semantics: bursts coalesce. This is
    /// the *only* recompute trigger — there is no poll.
    bump: Arc<Notify>,
}

impl ChangesetAllFeed {
    pub fn new(
        registry: Arc<WorkspaceRegistry>,
        ledger: Option<Arc<SessionLedger>>,
        busy: BusyProbe,
        bump: Arc<Notify>,
    ) -> Self {
        Self {
            registry,
            ledger,
            busy,
            bump,
        }
    }
}

#[async_trait]
impl SnapshotFeed for ChangesetAllFeed {
    fn feed_id(&self) -> FeedId {
        FeedId::CHANGESET_ALL
    }

    fn name(&self) -> &str {
        "changeset_all"
    }

    async fn run(self: Box<Self>, tx: watch::Sender<Frame>, cancel: CancellationToken) {
        info!("aggregate changeset feed started");

        let mut previous: Option<WorkspacesChangesetSnapshot> = None;

        // The drafts-version probe ([P12]): observe out-of-process draft
        // writes by polling `MAX(updated_at)`; fire the bump only on change.
        let mut probe = tokio::time::interval(std::time::Duration::from_secs(2));
        probe.set_missed_tick_behavior(tokio::time::MissedTickBehavior::Skip);
        let mut seen = ProbeSeen::default();
        let mut reading_since = std::time::Instant::now();
        let (mut composes, mut compose_millis) = (0u64, 0u64);
        let scoped = self.registry.changeset_scoped();
        let mut cache = AggregateCache::default();
        let mut scope = Scope::All;

        // Compose the initial snapshot immediately, then recompute only when the
        // bump fires — every recompute is driven by a real event (an attributed
        // write, an open/close, a workspace's event-driven git watch, or a
        // probed draft write). The probe tick itself never recomputes.
        loop {
            // Read before the compose, so a write that lands during it still
            // moves the probe ([`ProbeSeen::composing`]). Only a compose of
            // every project reads every project's drafts and arc log, so a
            // scoped one takes no reading.
            seen.composing(matches!(scope, Scope::All).then(|| {
                crate::tier::off_worker(|| {
                    ProbeReading::take(self.ledger.as_deref(), &self.registry)
                })
            }));
            let started = std::time::Instant::now();
            let snapshot = compose_scoped(
                &mut cache,
                &self.registry,
                self.ledger.as_deref(),
                &self.busy,
                &scope,
            )
            .await;
            let last_cost = started.elapsed();
            let ended = std::time::Instant::now();
            let millis = last_cost.as_millis() as u64;
            composes += 1;
            compose_millis += millis;
            debug!(
                projects = snapshot.projects.len(),
                millis, "aggregate changeset recomputed"
            );
            if reading_since.elapsed() >= BUMP_READING_EVERY {
                debug!(
                    target: "tugcast::bump",
                    secs = reading_since.elapsed().as_secs(),
                    composes,
                    compose_millis,
                    bumps = ?take_bump_counts(),
                    costs = ?std::mem::take(&mut cache.costs),
                    "aggregate changeset bump reading"
                );
                reading_since = std::time::Instant::now();
                (composes, compose_millis) = (0, 0);
            }

            if previous.as_ref() != Some(&snapshot) {
                let json = serde_json::to_vec(&snapshot).unwrap_or_default();
                let _ = tx.send(Frame::new(FeedId::CHANGESET_ALL, json));
                debug!(
                    projects = snapshot.projects.len(),
                    "aggregate changeset snapshot updated"
                );
                previous = Some(snapshot);
            }

            // Whether a plain bump is among what woke the feed: it composes
            // every project, where marks alone compose what they name.
            let mut whole = false;
            'wait: loop {
                tokio::select! {
                    _ = cancel.cancelled() => {
                        info!("aggregate changeset feed shutting down");
                        return;
                    }
                    _ = self.bump.notified() => {
                        whole = true;
                        break 'wait;
                    }
                    _ = scoped.notified() => break 'wait,
                    // Deliberately ungated: the arc-log half must run in a
                    // harness with no ledger too, and gating the whole tick on
                    // `ledger.is_some()` (as the drafts probe alone once did)
                    // would take the mark path down with it ([P06]).
                    _ = probe.tick() => {
                        // A SQL read and a stat per project, off the
                        // runtime's worker ([`crate::tier::off_worker`]).
                        let now = crate::tier::off_worker(|| {
                            ProbeReading::take(self.ledger.as_deref(), &self.registry)
                        });
                        let (drafts, arc_logs) = seen.tick(now);
                        if self.ledger.is_some() && drafts {
                            bump(&self.bump, "probe drafts");
                        }
                        if arc_logs {
                            bump(&self.bump, "probe arc-log");
                        }
                    }
                }
            }
            // Coalescing wait. `git_watch` marks on every filesystem batch
            // under a workspace root, so sustained activity (a build, a save
            // burst) would otherwise drive recomputes back to back,
            // rate-limited only by how long a recompute takes. A plain bump
            // that lands while marks are resting cuts the rest to its own,
            // so an act of the app never waits out a busy disk's second.
            loop {
                tokio::select! {
                    _ = cancel.cancelled() => {
                        info!("aggregate changeset feed shutting down");
                        return;
                    }
                    _ = tokio::time::sleep(bump_wait(last_cost, ended.elapsed(), whole)) => break,
                    _ = self.bump.notified(), if !whole => whole = true,
                }
            }
            // Nothing awaited either signal during the sleep, so a bump that
            // landed there left a stored permit. Consume both — their work
            // is folded into the recompute about to run, and leaving one
            // would spend a second compose on an identical snapshot.
            let zero = std::time::Duration::ZERO;
            if tokio::time::timeout(zero, self.bump.notified())
                .await
                .is_ok()
            {
                whole = true;
            }
            let _ = tokio::time::timeout(zero, scoped.notified()).await;
            let marked = scoped.take();
            scope = if whole {
                Scope::All
            } else {
                Scope::Dirs(marked)
            };
        }
    }
}

/// What the 2 s probe reads: the drafts version and each open project's
/// arc-log stamp.
#[derive(Clone, Default, PartialEq, Debug)]
struct ProbeReading {
    drafts: Option<i64>,
    arc_logs: Vec<Option<std::time::SystemTime>>,
}

impl ProbeReading {
    fn take(ledger: Option<&SessionLedger>, registry: &WorkspaceRegistry) -> Self {
        Self {
            drafts: drafts_version(ledger),
            arc_logs: arc_log_stamps(registry),
        }
    }
}

/// What the probe compares a tick against: the reading the last compose of
/// every project was about to read, or the last tick's, whichever came later.
///
/// Taken at each whole compose as well as at each tick, so a write another
/// signal already carried to a compose (the cycle watch's arc-log event, the
/// draft endpoint's bump, both plain bumps) does not bump a second time when
/// the probe next ticks. An arc-log write bumps once, by whichever saw it
/// first. A scoped compose takes no reading: it recomposes only the marked
/// repositories, so a draft or arc-log write in any other project is still
/// the probe's to carry.
#[derive(Default)]
struct ProbeSeen(ProbeReading);

impl ProbeSeen {
    /// A compose is about to run, reading `now` when it composes every
    /// project and `None` when it is scoped.
    fn composing(&mut self, now: Option<ProbeReading>) {
        if let Some(now) = now {
            self.0 = now;
        }
    }

    /// Whether the drafts and the arc logs moved since what was last seen.
    fn tick(&mut self, now: ProbeReading) -> (bool, bool) {
        let moved = (now.drafts != self.0.drafts, now.arc_logs != self.0.arc_logs);
        self.0 = now;
        moved
    }
}

/// The current drafts version: `MAX(updated_at)` over
/// `changes.changeset_drafts`, `None` when no ledger or no rows.
fn drafts_version(ledger: Option<&SessionLedger>) -> Option<i64> {
    ledger.and_then(|l| l.changeset_drafts_version().ok().flatten())
}

/// Each open project's `arc-log.md` mtime, in registry order ([P06]).
///
/// The log lives under the data dir, outside every watched workspace root, so
/// a write that touches nothing else — `arc mark`, a lone `run-through` line
/// — reaches no watcher. The same relationship the drafts probe has to a
/// draft write: the event is real, only its observation is polled. A missing
/// log is `None`, which means creating the first one moves the vector and
/// fires the bump exactly like a later append does.
fn arc_log_stamps(registry: &WorkspaceRegistry) -> Vec<Option<std::time::SystemTime>> {
    registry
        .project_dirs()
        .iter()
        .map(|(root, _key)| {
            std::fs::metadata(tugtool_core::paths::arc_log_path(root))
                .and_then(|meta| meta.modified())
                .ok()
        })
        .collect()
}

/// Compose one aggregate snapshot over the registry's current entries.
///
/// Projects are emitted in the registry's enumeration order (sorted by
/// `project_dir`, so diff-suppression is stable). Each project is gated by
/// the subprocess-free [`is_within_git_worktree`] before any `git` runs: a
/// non-repo dir becomes a `no_repo: true` element; a repo dir goes through
/// [`compose_snapshot`]. A repo dir whose `git status` fails transiently
/// (compose returns `None` despite being within a worktree) degrades to an
/// empty repo element rather than flipping to `no_repo` — it self-heals on
/// the next recompute, and the card never offers "Initialize git" for a real
/// repository.
///
/// Every project (repo or not) then joins its workspace's ledger session
/// rows via [`apply_session_rows`]: live sessions gain (possibly fileless)
/// entries and session titles follow the chooser's name → prompt → id rule,
/// so the card can render one row per open session.
pub(crate) async fn compose_aggregate(
    registry: &WorkspaceRegistry,
    ledger: Option<&SessionLedger>,
    busy: &BusyProbe,
) -> WorkspacesChangesetSnapshot {
    compose_scoped(
        &mut AggregateCache::default(),
        registry,
        ledger,
        busy,
        &Scope::All,
    )
    .await
}

/// What one recompute has to compose again.
pub(crate) enum Scope {
    /// Every open project: any bump that does not name a directory.
    All,
    /// The projects whose roots these are, and the projects that share a
    /// repository with one of them: writes under those roots and nothing else.
    Dirs(std::collections::BTreeSet<std::path::PathBuf>),
}

/// The `(device, inode)` of a project's git common dir and whether the project
/// is the base checkout; `None` for a non-repo or a failed probe.
type RepoIdentity = Option<((u64, u64), bool)>;

/// One open project as the last recompute left it.
struct Composed {
    /// The project's element, its repo's arc lists attached when it carries
    /// them.
    project: ProjectChangeset,
    no_repo: bool,
    /// Whether `compose_snapshot` succeeded: a transient `git status` failure
    /// degrades to an empty repo element, which must not be elected to carry
    /// the repo's arc list while a sibling that composed could.
    composed: bool,
    identity: RepoIdentity,
}

/// Every open project's last composition, kept by the feed between
/// recomputes so a write under one project's root composes that project's
/// repository alone.
///
/// A project's element is read from its own working tree, its repository,
/// the ledger, the arc log and the record stores. Only the first two are
/// scoped to a directory, and only a workspace's git watch and the
/// attribution intercept report them ([`ScopedBump`]); an attributed write
/// moves only the ledger rows of the repository it names, which a compose of
/// that repository reads. Every other source bumps the whole aggregate, which
/// composes every project as it always did. So an element kept here is
/// stale only in what a write under *another* open project's root could
/// have changed in it, which is nothing its own composition reads.
#[derive(Default)]
pub(crate) struct AggregateCache {
    by_dir: std::collections::BTreeMap<std::path::PathBuf, Composed>,
    /// Per project since the last reading: how many times it was composed,
    /// then the milliseconds spent on its files, its arcs, its document arcs
    /// and its cycle lists.
    costs: std::collections::BTreeMap<String, [u64; 5]>,
}

/// One project in a recompute: kept from the cache, or composed afresh.
struct Entry {
    dir: std::path::PathBuf,
    composed: Composed,
    fresh: bool,
}

/// Compose the aggregate, composing afresh only what `scope` names and
/// keeping every other project's element from `cache`.
///
/// Anything that changes which projects there are, or how they group into
/// repositories, composes everything: a first compose, a project opened,
/// closed or gone from disk, a scoped root that is not an open project, and a
/// scoped project whose repository came or went.
pub(crate) async fn compose_scoped(
    cache: &mut AggregateCache,
    registry: &WorkspaceRegistry,
    ledger: Option<&SessionLedger>,
    busy: &BusyProbe,
    scope: &Scope,
) -> WorkspacesChangesetSnapshot {
    use std::collections::{BTreeMap, BTreeSet};
    // Entries whose directory is gone from disk: they compose nothing this
    // cycle and are swept from the registry below — a deleted project's open
    // card holds its refcount forever, so nothing else can ever reap them.
    let mut gone: Vec<String> = Vec::new();
    let mut live = Vec::new();
    for (project_dir, workspace_key) in registry.project_dirs() {
        if project_dir.is_dir() {
            live.push((project_dir, workspace_key));
        } else {
            tracing::warn!(
                project = %project_dir.display(),
                "workspace directory no longer exists; sweeping its registry entry"
            );
            gone.push(workspace_key);
        }
    }

    let mut kept = std::mem::take(&mut cache.by_dir);
    let mut fresh: BTreeMap<std::path::PathBuf, Composed> = BTreeMap::new();
    let mut all = !gone.is_empty()
        || live.len() != kept.len()
        || live.iter().any(|(dir, key)| {
            kept.get(dir)
                .is_none_or(|c| c.project.snapshot.workspace_key != *key)
        });
    match scope {
        Scope::All => all = true,
        Scope::Dirs(_) if all => {}
        Scope::Dirs(dirs) if dirs.iter().any(|dir| !kept.contains_key(dir)) => all = true,
        Scope::Dirs(dirs) => {
            let repos: BTreeSet<(u64, u64)> = dirs
                .iter()
                .filter_map(|dir| kept[dir].identity.map(|(repo, _)| repo))
                .collect();
            for (dir, key) in &live {
                let was = &kept[dir];
                let named = dirs.contains(dir)
                    || was.identity.is_some_and(|(repo, _)| repos.contains(&repo));
                if !named {
                    continue;
                }
                let now = compose_files(dir, key.clone(), ledger, &mut cache.costs).await;
                if (now.no_repo, now.identity) != (was.no_repo, was.identity) {
                    all = true;
                }
                fresh.insert(dir.clone(), now);
            }
        }
    }

    let mut entries: Vec<Entry> = Vec::with_capacity(live.len());
    for (dir, key) in live {
        let (composed, is_fresh) = match (fresh.remove(&dir), all) {
            (Some(composed), _) => (composed, true),
            (None, true) => (
                compose_files(&dir, key, ledger, &mut cache.costs).await,
                true,
            ),
            (None, false) => match kept.remove(&dir) {
                Some(composed) => (composed, false),
                None => (
                    compose_files(&dir, key, ledger, &mut cache.costs).await,
                    true,
                ),
            },
        };
        entries.push(Entry {
            dir,
            composed,
            fresh: is_fresh,
        });
    }

    attach_arcs_per_repo(&mut entries, ledger, busy, &mut cache.costs).await;

    if !gone.is_empty() {
        registry.sweep_missing(&gone);
    }

    let projects = entries.iter().map(|e| e.composed.project.clone()).collect();
    cache.by_dir = entries.into_iter().map(|e| (e.dir, e.composed)).collect();
    WorkspacesChangesetSnapshot {
        projects,
        ledger_degraded: crate::ledger_integrity::health::is_degraded(),
    }
}

/// Add `since`'s elapsed milliseconds to slot `slot` of `project`'s costs.
fn add_cost(
    costs: &mut std::collections::BTreeMap<String, [u64; 5]>,
    project: &std::path::Path,
    slot: usize,
    since: std::time::Instant,
) {
    let cost = costs.entry(project.display().to_string()).or_default();
    cost[slot] += since.elapsed().as_millis() as u64;
    if slot == 1 {
        cost[0] += 1;
    }
}

/// One project's element from its own working tree and the ledger, with no
/// arc lists yet: a git working tree goes through [`compose_snapshot`], a
/// non-repo dir is a `no_repo` element.
async fn compose_files(
    project_dir: &std::path::Path,
    workspace_key: String,
    ledger: Option<&SessionLedger>,
    costs: &mut std::collections::BTreeMap<String, [u64; 5]>,
) -> Composed {
    let started = std::time::Instant::now();
    let display_name = project_dir
        .file_name()
        .map(|n| n.to_string_lossy().into_owned())
        .unwrap_or_else(|| project_dir.to_string_lossy().into_owned());
    let dir_str = project_dir.to_string_lossy().into_owned();

    let (no_repo, composed, mut snapshot) = if is_within_git_worktree(project_dir).await {
        match compose_snapshot(project_dir, ledger).await {
            Some(mut snapshot) => {
                snapshot.workspace_key = workspace_key;
                (false, true, snapshot)
            }
            // Within a worktree but `git status` failed this cycle —
            // keep the project as a repo, empty until it recovers.
            None => (false, false, empty_snapshot(workspace_key)),
        }
    } else {
        (true, false, empty_snapshot(workspace_key))
    };

    // The ledger half of the compose is SQL, so it runs off the runtime's
    // worker ([`crate::tier::off_worker`]).
    let unattributed_draft = crate::tier::off_worker(|| {
        if let Some(ledger) = ledger {
            match ledger.list_for_workspace(&snapshot.workspace_key) {
                Ok(rows) => {
                    apply_session_rows(&mut snapshot, &rows);
                    super::changeset::attach_live_session_drafts(&mut snapshot, ledger);
                }
                Err(err) => {
                    crate::ledger_integrity::health::note_error("sessions", &err);
                    tracing::warn!(error = %err, "session-row join failed; session titles unavailable this cycle");
                }
            }
        }

        // The unattributed bucket's maintained draft (Spec S10), attached only
        // when the bucket has files. Keyed by `workspace_key` — the spelling
        // every draft row is written under — so there is one lookup and no
        // spelling to reconcile.
        if snapshot.unattributed.is_empty() {
            None
        } else {
            ledger
                .and_then(|l| {
                    l.changeset_draft("unattributed", "", snapshot.workspace_key.as_ref())
                        .ok()
                        .flatten()
                })
                .as_ref()
                .map(super::changeset::draft_from_row)
        }
    });

    // Per-project compose trace: what this cycle produced for each open
    // project. The load-bearing diagnostic for a stale/empty Changes view —
    // `unattributed=N` here is ground truth against the deck's "No changes".
    debug!(
        project = %dir_str,
        no_repo,
        changesets = snapshot.changesets.len(),
        unattributed = snapshot.unattributed.len(),
        orphaned = snapshot.orphaned.len(),
        "changeset compose"
    );

    let identity = if no_repo {
        None
    } else {
        repo_group_identity(project_dir).await
    };
    add_cost(costs, project_dir, 1, started);
    Composed {
        project: ProjectChangeset {
            project_dir: dir_str,
            display_name,
            no_repo,
            snapshot,
            unattributed_draft,
            document_arcs: Vec::new(),
            cycles: Vec::new(),
            closed_cycles: Vec::new(),
            landed_arcs: Vec::new(),
            closed_more: 0,
            spikes: Vec::new(),
            checklists: Vec::new(),
        },
        no_repo,
        composed,
        identity,
    }
}

/// Attach each repo's arc composition to exactly one of its open projects.
///
/// An arc list is a property of the repo — `git worktree list` answers
/// repo-wide from any worktree — so composing it per project duplicated every
/// arc row whenever two open projects shared one repo: a linked worktree
/// beside its base, or one checkout open under two spellings. Projects group
/// by the `(device, inode)` of `git rev-parse --git-common-dir`, which is
/// what actually identifies one directory across spellings; a resolved path
/// *string* does not, because `/Users` is a firmlink and no path-string
/// resolution crosses it.
///
/// The owner is elected **after** file composition, from the group's
/// successfully-composed projects — the base checkout (dir identity equal to
/// the common dir's parent) when it is among them, else the first by
/// `project_dir` order — so a transient `git status` failure on one project
/// never takes the whole repo's arc list off the frame while a sibling could
/// carry it. A project whose probe fails composes its own list, exactly as
/// every project did before grouping existed. `join_board::sweep_residue_once`
/// rides inside `arc_entries`, so under this grouping it runs once per repo,
/// on the owner.
///
/// Only a project composed afresh this recompute is attached to: a kept one
/// still carries what its last composition gave it, and a repository's
/// projects are always composed afresh together.
async fn attach_arcs_per_repo(
    entries: &mut [Entry],
    ledger: Option<&SessionLedger>,
    busy: &BusyProbe,
    costs: &mut std::collections::BTreeMap<String, [u64; 5]>,
) {
    use std::collections::HashMap;

    let mut groups: HashMap<(u64, u64), Vec<usize>> = HashMap::new();
    for (index, entry) in entries.iter().enumerate() {
        if let Some((key, _)) = entry.composed.identity {
            groups.entry(key).or_default().push(index);
        }
    }

    for index in 0..entries.len() {
        if entries[index].composed.no_repo || !entries[index].fresh {
            continue;
        }
        let owns_arcs = match entries[index].composed.identity {
            // Probe failed — the project composes its own list, as it always
            // did before grouping existed.
            None => true,
            Some((key, _)) => {
                let members = &groups[&key];
                let composed = |i: usize| entries[i].composed.composed;
                let owner = members
                    .iter()
                    .copied()
                    .filter(|&i| composed(i))
                    .find(|&i| {
                        entries[i]
                            .composed
                            .identity
                            .is_some_and(|(_, is_base)| is_base)
                    })
                    .or_else(|| members.iter().copied().find(|&i| composed(i)));
                owner == Some(index)
            }
        };
        if !owns_arcs {
            continue;
        }
        let Entry { dir, composed, .. } = &mut entries[index];
        if composed.composed {
            let started = std::time::Instant::now();
            super::changeset::attach_arc_composition(
                dir,
                ledger,
                busy,
                &mut composed.project.snapshot,
            )
            .await;
            add_cost(costs, dir, 2, started);
        }
        let started = std::time::Instant::now();
        composed.project.document_arcs = super::changeset::document_arc_entries(dir, ledger).await;
        add_cost(costs, dir, 3, started);
        let started = std::time::Instant::now();
        let lists = super::changeset::cycle_entries(dir, ledger).await;
        add_cost(costs, dir, 4, started);
        composed.project.cycles = lists.open;
        composed.project.closed_cycles = lists.closed;
        composed.project.closed_more = lists.closed_more;
        composed.project.landed_arcs = lists.landed;
        composed.project.spikes = lists.spikes;
        composed.project.checklists = lists.checklists;
    }
}

/// The `(device, inode)` of a project's git common dir, plus whether the
/// project *is* the base checkout (its own directory identity equals the
/// common dir's parent's). `None` when any probe step fails, which the
/// caller treats as "compose alone" rather than "compose nothing".
async fn repo_group_identity(project_dir: &std::path::Path) -> Option<((u64, u64), bool)> {
    use std::os::unix::fs::MetadataExt;
    let common = super::changeset::git_stdout(
        project_dir,
        &["rev-parse", "--path-format=absolute", "--git-common-dir"],
    )
    .await?;
    if common.is_empty() {
        return None;
    }
    let common_path = std::path::Path::new(&common);
    let common_meta = std::fs::metadata(common_path).ok()?;
    let key = (common_meta.dev(), common_meta.ino());
    let is_base = match (
        std::fs::metadata(common_path.parent()?),
        std::fs::metadata(project_dir),
    ) {
        (Ok(parent), Ok(own)) => (parent.dev(), parent.ino()) == (own.dev(), own.ino()),
        _ => false,
    };
    Some((key, is_base))
}

/// The empty per-project payload for a non-repo (or transiently-degraded)
/// project — no branch header, no changesets, nothing unattributed.
fn empty_snapshot(workspace_key: String) -> ChangesetSnapshot {
    ChangesetSnapshot {
        workspace_key,
        branch: String::new(),
        ahead: 0,
        behind: 0,
        head_sha: String::new(),
        head_message: String::new(),
        changesets: Vec::new(),
        unattributed: Vec::new(),
        orphaned: Vec::new(),
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::session_ledger::FileEventRow;
    use std::path::Path;
    use std::time::Duration;
    use tugcast_core::spawn_snapshot_feed;

    /// Marks alone rest a second at least and three times the last cost at
    /// most, so recomputing can never take more than a quarter of the time.
    #[test]
    fn the_bump_wait_scales_with_what_the_last_recompute_cost() {
        let just_ended = Duration::ZERO;
        // A cheap recompute still rests a second before the next.
        assert_eq!(
            bump_wait(Duration::ZERO, just_ended, false),
            BUMP_REST_FLOOR
        );
        assert_eq!(
            bump_wait(Duration::from_millis(20), just_ended, false),
            BUMP_REST_FLOOR
        );
        assert_eq!(
            bump_wait(Duration::from_millis(20), Duration::from_millis(400), false),
            Duration::from_millis(600)
        );
        assert_eq!(
            bump_wait(Duration::from_millis(20), Duration::from_secs(2), false),
            BUMP_FLOOR
        );
        assert_eq!(
            bump_wait(Duration::from_millis(550), just_ended, false),
            Duration::from_millis(1650)
        );
        // The rest runs from the recompute's end: a bump part-way through it
        // waits out the remainder, and one after it waits the floor alone.
        assert_eq!(
            bump_wait(
                Duration::from_millis(550),
                Duration::from_millis(1000),
                false
            ),
            Duration::from_millis(650)
        );
        assert_eq!(
            bump_wait(Duration::from_millis(550), Duration::from_secs(60), false),
            BUMP_FLOOR
        );
    }

    /// A plain bump is an act of the app, and its frame is awaited. A
    /// resumed session's row goes live just after the recompute its
    /// project's opening asked for has read the ledger, so the bump that
    /// says so always follows a recompute closely; resting it by that
    /// recompute's cost delivered the row, and the commit draft that rides
    /// it, after Changes had opened and seeded an empty message (at0024's
    /// relaunch: a 171 ms recompute ended 7 ms before the spawn was
    /// recorded).
    #[test]
    fn a_plain_bump_never_rests_behind_the_last_recompute() {
        assert_eq!(
            bump_wait(Duration::from_millis(171), Duration::from_millis(7), true),
            BUMP_FLOOR
        );
        // The same bump as a mark would rest out the second.
        assert_eq!(
            bump_wait(Duration::from_millis(171), Duration::from_millis(7), false),
            Duration::from_millis(993)
        );
        for cost in [0, 20, 200, 550, 2000] {
            for since in [0, 100, 400, 1000, 5000] {
                let (cost, since) = (Duration::from_millis(cost), Duration::from_millis(since));
                assert_eq!(bump_wait(cost, since, true), BUMP_FLOOR);
            }
        }
    }

    /// An arc-log write bumps once. The cycle watch carries it to a compose
    /// first, and the compose takes the probe's reading, so the probe's next
    /// tick sees nothing new; a write no watch carried moves the probe once
    /// and not again.
    #[test]
    fn an_arc_log_write_bumps_once() {
        let at = |secs| Some(std::time::UNIX_EPOCH + Duration::from_secs(secs));
        let reading = |secs| ProbeReading {
            drafts: Some(7),
            arc_logs: vec![at(secs), None],
        };
        let mut seen = ProbeSeen::default();
        seen.composing(Some(reading(1)));
        assert_eq!(seen.tick(reading(1)), (false, false), "a quiet tick");

        // Written at 2 and carried by the watch's bump to a compose.
        seen.composing(Some(reading(2)));
        assert_eq!(
            seen.tick(reading(2)),
            (false, false),
            "the probe does not bump what the compose already read"
        );

        // Written at 3 with no compose between: the probe bumps, once.
        assert_eq!(seen.tick(reading(3)), (false, true));
        assert_eq!(seen.tick(reading(3)), (false, false));

        // A draft write the endpoint bumped is not bumped again either.
        let drafted = ProbeReading {
            drafts: Some(8),
            ..reading(3)
        };
        seen.composing(Some(drafted.clone()));
        assert_eq!(seen.tick(drafted), (false, false));

        // A scoped compose reads no other project's drafts or arc log, so a
        // write it passed over is still the probe's to bump.
        seen.composing(None);
        let passed_over = ProbeReading {
            drafts: Some(8),
            ..reading(4)
        };
        assert_eq!(seen.tick(passed_over), (false, true));
    }

    /// An attributed write names its repository: it marks the open
    /// project's root, in the registry's own spelling, on the scoped signal,
    /// so it composes that repository alone and rests as a mark does. The
    /// plain signal, which composes everything, is left alone.
    #[tokio::test]
    async fn an_attributed_write_marks_the_repo_it_wrote_to() {
        let dir = tempfile::tempdir().unwrap();
        init_repo(dir.path());
        let cancel = CancellationToken::new();
        let registry = Arc::new(WorkspaceRegistry::new_for_test());
        let _entry = registry.get_or_create(dir.path(), cancel.clone()).unwrap();
        let root = registry.project_dirs()[0].0.clone();
        let plain = registry.changeset_all_bump();
        let zero = Duration::ZERO;
        // The open's own plain bump.
        let _ = tokio::time::timeout(zero, plain.notified()).await;
        let _ = registry.changeset_scoped().take();

        // Another spelling of the same directory still names it.
        let spelled = dir.path().join(".").join("committed.txt");
        let spelled = spelled.parent().unwrap();
        crate::feeds::changeset::ChangesetBumper::new(Arc::clone(&registry)).bump(spelled);

        assert!(registry.changeset_scoped().take().contains(&root));
        assert!(
            tokio::time::timeout(zero, plain.notified()).await.is_err(),
            "an attributed write does not compose every project"
        );
        cancel.cancel();
    }

    /// A bump that names no open project's repository composes the whole
    /// aggregate: an attributed write from a session whose project is not
    /// open marks nothing, and fires the plain signal.
    #[tokio::test]
    async fn a_write_naming_no_open_repo_composes_everything() {
        let dir = tempfile::tempdir().unwrap();
        init_repo(dir.path());
        let elsewhere = tempfile::tempdir().unwrap();
        let cancel = CancellationToken::new();
        let registry = Arc::new(WorkspaceRegistry::new_for_test());
        let _entry = registry.get_or_create(dir.path(), cancel.clone()).unwrap();
        let plain = registry.changeset_all_bump();
        let zero = Duration::ZERO;
        let _ = tokio::time::timeout(zero, plain.notified()).await;

        crate::feeds::changeset::ChangesetBumper::new(Arc::clone(&registry)).bump(elsewhere.path());

        assert!(
            tokio::time::timeout(zero, plain.notified()).await.is_ok(),
            "the plain signal fired"
        );
        assert!(
            !registry
                .changeset_scoped()
                .take()
                .iter()
                .any(|d| d.starts_with(elsewhere.path())),
            "nothing is marked for a project that is not open"
        );
        cancel.cancel();
    }

    use tugcore::test_fixtures::git::{GitFixture, git};

    fn init_repo(dir: &Path) {
        GitFixture::init(dir);
        std::fs::write(dir.join("committed.txt"), "base\n").unwrap();
        git(dir, &["add", "."]);
        git(dir, &["commit", "-q", "-m", "base commit"]);
    }

    /// Mint an arc on the repo — a `tugarc/<name>` branch with its base
    /// config, the shape `arc_detail_entries_in` composes from.
    fn add_arc(dir: &Path, name: &str) {
        let branch = format!("tugarc/{name}");
        git(dir, &["branch", &branch]);
        git(
            dir,
            &["config", &format!("branch.{branch}.tugbase"), "main"],
        );
    }

    fn arc_count(project: &ProjectChangeset) -> usize {
        project
            .snapshot
            .changesets
            .iter()
            .filter(|e| matches!(e, tugcast_core::types::ChangesetEntry::Arc { .. }))
            .count()
    }

    fn bare_project(dir: &Path) -> ProjectChangeset {
        ProjectChangeset {
            project_dir: dir.to_string_lossy().into_owned(),
            display_name: "p".to_owned(),
            no_repo: false,
            snapshot: empty_snapshot("wk".to_owned()),
            unattributed_draft: None,
            document_arcs: Vec::new(),
            cycles: Vec::new(),
            closed_cycles: Vec::new(),
            landed_arcs: Vec::new(),
            closed_more: 0,
            spikes: Vec::new(),
            checklists: Vec::new(),
        }
    }

    /// The aggregate carries a repo's arc list exactly once when the base
    /// checkout and one of its linked worktrees are open together — on the
    /// base's project, never duplicated onto the worktree's.
    #[tokio::test]
    async fn one_repo_open_twice_composes_its_arcs_once() {
        let base_dir = tempfile::tempdir().unwrap();
        let base = base_dir.path().canonicalize().unwrap();
        init_repo(&base);
        add_arc(&base, "demo");
        let wt_parent = tempfile::tempdir().unwrap();
        let wt = wt_parent.path().canonicalize().unwrap().join("wt");
        git(
            &base,
            &["worktree", "add", "-q", wt.to_str().unwrap(), "tugarc/demo"],
        );

        let cancel = CancellationToken::new();
        let registry = Arc::new(WorkspaceRegistry::new_for_test());
        let _base_entry = registry.get_or_create(&base, cancel.clone()).unwrap();
        let _wt_entry = registry.get_or_create(&wt, cancel.clone()).unwrap();

        let snapshot = compose_aggregate(&registry, None, &BusyProbe::default()).await;
        assert_eq!(snapshot.projects.len(), 2);
        let base_project = snapshot
            .projects
            .iter()
            .find(|p| Path::new(&p.project_dir) == base)
            .expect("base project");
        let wt_project = snapshot
            .projects
            .iter()
            .find(|p| Path::new(&p.project_dir) == wt)
            .expect("worktree project");
        assert_eq!(arc_count(base_project), 1, "the base carries the list");
        assert_eq!(arc_count(wt_project), 0, "the worktree does not repeat it");
        assert!(
            wt_project.document_arcs.is_empty(),
            "document arcs stay with the owner too"
        );
    }

    /// A repository's cycles ride the project that owns its arcs: the base
    /// checkout lists them, and its open worktree does not list them again.
    #[tokio::test]
    async fn cycles_ride_the_project_that_owns_the_arcs() {
        let data = tempfile::tempdir().unwrap();
        // SAFETY: nextest runs one process per test, so this cannot reach
        // another test.
        unsafe {
            std::env::set_var("TUG_DATA_DIR", data.path());
        }
        let base_dir = tempfile::tempdir().unwrap();
        let base = base_dir.path().canonicalize().unwrap();
        init_repo(&base);
        add_arc(&base, "demo");
        let wt_parent = tempfile::tempdir().unwrap();
        let wt = wt_parent.path().canonicalize().unwrap().join("wt");
        git(
            &base,
            &["worktree", "add", "-q", wt.to_str().unwrap(), "tugarc/demo"],
        );
        let cycle = tugarc_core::cycle::create_cycle(
            &tugcore::instance::Paths::from_env(),
            &base,
            "Together",
            None,
        )
        .unwrap();

        let cancel = CancellationToken::new();
        let registry = Arc::new(WorkspaceRegistry::new_for_test());
        let _base_entry = registry.get_or_create(&base, cancel.clone()).unwrap();
        let _wt_entry = registry.get_or_create(&wt, cancel.clone()).unwrap();

        let snapshot = compose_aggregate(&registry, None, &BusyProbe::default()).await;
        let project = |dir: &Path| {
            snapshot
                .projects
                .iter()
                .find(|p| Path::new(&p.project_dir) == dir)
                .expect("an open project")
        };
        let listed: Vec<&str> = project(&base)
            .cycles
            .iter()
            .map(|c| c.id.as_str())
            .collect();
        assert_eq!(listed, [cycle.id.as_str()], "the base lists the cycle");
        assert!(
            project(&wt).cycles.is_empty(),
            "the worktree does not repeat it"
        );
    }

    /// A linked worktree open without its base still carries the repo's arc
    /// list — the owner fallback when the base checkout is not among the open
    /// projects.
    #[tokio::test]
    async fn a_worktree_open_alone_carries_the_repo_arcs() {
        let base_dir = tempfile::tempdir().unwrap();
        let base = base_dir.path().canonicalize().unwrap();
        init_repo(&base);
        add_arc(&base, "demo");
        let wt_parent = tempfile::tempdir().unwrap();
        let wt = wt_parent.path().canonicalize().unwrap().join("wt");
        git(
            &base,
            &["worktree", "add", "-q", wt.to_str().unwrap(), "tugarc/demo"],
        );

        let cancel = CancellationToken::new();
        let registry = Arc::new(WorkspaceRegistry::new_for_test());
        let _wt_entry = registry.get_or_create(&wt, cancel.clone()).unwrap();

        let snapshot = compose_aggregate(&registry, None, &BusyProbe::default()).await;
        assert_eq!(snapshot.projects.len(), 1);
        assert_eq!(
            arc_count(&snapshot.projects[0]),
            1,
            "with no base open, the worktree is the owner"
        );
    }

    /// Two unrelated repos keep their own lists — grouping only collapses
    /// projects that share a git common dir.
    #[tokio::test]
    async fn unrelated_repos_each_keep_their_arcs() {
        let a_dir = tempfile::tempdir().unwrap();
        let a = a_dir.path().canonicalize().unwrap();
        init_repo(&a);
        add_arc(&a, "one");
        let b_dir = tempfile::tempdir().unwrap();
        let b = b_dir.path().canonicalize().unwrap();
        init_repo(&b);
        add_arc(&b, "two");

        let cancel = CancellationToken::new();
        let registry = Arc::new(WorkspaceRegistry::new_for_test());
        let _a_entry = registry.get_or_create(&a, cancel.clone()).unwrap();
        let _b_entry = registry.get_or_create(&b, cancel.clone()).unwrap();

        let snapshot = compose_aggregate(&registry, None, &BusyProbe::default()).await;
        assert_eq!(snapshot.projects.len(), 2);
        for project in &snapshot.projects {
            assert_eq!(
                arc_count(project),
                1,
                "{} carries exactly its own arc",
                project.project_dir
            );
        }
    }

    /// [`attach_arcs_per_repo`] over bare projects and their compose facts
    /// (dir, no repo, composed), every one composed afresh.
    async fn attach(projects: &mut [ProjectChangeset], facts: &[(std::path::PathBuf, bool, bool)]) {
        let mut entries = Vec::new();
        for (project, (dir, no_repo, composed)) in projects.iter().zip(facts) {
            let identity = if *no_repo {
                None
            } else {
                repo_group_identity(dir).await
            };
            entries.push(Entry {
                dir: dir.clone(),
                composed: Composed {
                    project: project.clone(),
                    no_repo: *no_repo,
                    composed: *composed,
                    identity,
                },
                fresh: true,
            });
        }
        let mut costs = Default::default();
        attach_arcs_per_repo(&mut entries, None, &BusyProbe::default(), &mut costs).await;
        for (project, entry) in projects.iter_mut().zip(entries) {
            *project = entry.composed.project;
        }
    }

    /// How many unattributed files the project at `dir` shows.
    fn unattributed_in(snapshot: &WorkspacesChangesetSnapshot, dir: &Path) -> usize {
        snapshot
            .projects
            .iter()
            .find(|p| Path::new(&p.project_dir) == dir)
            .expect("the project is on the frame")
            .snapshot
            .unattributed
            .len()
    }

    /// A recompute scoped to one project's root composes that project afresh
    /// and keeps every other project as its last composition left it; a
    /// whole recompute composes them all, and so does a scope naming a root
    /// that is not an open project.
    #[tokio::test]
    async fn a_scoped_recompute_composes_only_the_named_project() {
        let a_dir = tempfile::tempdir().unwrap();
        let a = a_dir.path().canonicalize().unwrap();
        init_repo(&a);
        let b_dir = tempfile::tempdir().unwrap();
        let b = b_dir.path().canonicalize().unwrap();
        init_repo(&b);

        let cancel = CancellationToken::new();
        let registry = Arc::new(WorkspaceRegistry::new_for_test());
        let _a_entry = registry.get_or_create(&a, cancel.clone()).unwrap();
        let _b_entry = registry.get_or_create(&b, cancel.clone()).unwrap();
        let busy = BusyProbe::default();
        let only = |dir: &Path| Scope::Dirs([dir.to_path_buf()].into());

        let mut cache = AggregateCache::default();
        let first = compose_scoped(&mut cache, &registry, None, &busy, &Scope::All).await;
        assert_eq!(first, compose_aggregate(&registry, None, &busy).await);
        assert_eq!(unattributed_in(&first, &a), 0);
        assert_eq!(unattributed_in(&first, &b), 0);

        std::fs::write(a.join("new-a.txt"), "a\n").unwrap();
        std::fs::write(b.join("new-b.txt"), "b\n").unwrap();

        let scoped = compose_scoped(&mut cache, &registry, None, &busy, &only(&a)).await;
        assert_eq!(
            unattributed_in(&scoped, &a),
            1,
            "the named project is fresh"
        );
        assert_eq!(unattributed_in(&scoped, &b), 0, "the other is kept");

        // A root that is no open project cannot be scoped to: compose all.
        let elsewhere = tempfile::tempdir().unwrap();
        let stray =
            compose_scoped(&mut cache, &registry, None, &busy, &only(elsewhere.path())).await;
        assert_eq!(unattributed_in(&stray, &b), 1);
        assert_eq!(stray, compose_aggregate(&registry, None, &busy).await);

        // An empty scope composes nothing and repeats the frame.
        std::fs::write(b.join("newer-b.txt"), "b\n").unwrap();
        let none = Scope::Dirs(Default::default());
        let kept = compose_scoped(&mut cache, &registry, None, &busy, &none).await;
        assert_eq!(kept, stray);
        let whole = compose_scoped(&mut cache, &registry, None, &busy, &Scope::All).await;
        assert_eq!(unattributed_in(&whole, &b), 2);
    }

    /// A repository's open projects are composed together: a recompute
    /// scoped to a linked worktree composes the base beside it, so the arc
    /// list the base carries for the repository is fresh too.
    #[tokio::test]
    async fn a_scoped_recompute_composes_the_whole_repository() {
        let base_dir = tempfile::tempdir().unwrap();
        let base = base_dir.path().canonicalize().unwrap();
        init_repo(&base);
        add_arc(&base, "demo");
        let wt_parent = tempfile::tempdir().unwrap();
        let wt = wt_parent.path().canonicalize().unwrap().join("wt");
        git(
            &base,
            &["worktree", "add", "-q", wt.to_str().unwrap(), "tugarc/demo"],
        );

        let cancel = CancellationToken::new();
        let registry = Arc::new(WorkspaceRegistry::new_for_test());
        let _base_entry = registry.get_or_create(&base, cancel.clone()).unwrap();
        let _wt_entry = registry.get_or_create(&wt, cancel.clone()).unwrap();
        let busy = BusyProbe::default();

        let mut cache = AggregateCache::default();
        let first = compose_scoped(&mut cache, &registry, None, &busy, &Scope::All).await;
        let arcs =
            |s: &WorkspacesChangesetSnapshot| -> usize { s.projects.iter().map(arc_count).sum() };
        assert_eq!(arcs(&first), 1);

        add_arc(&base, "second");
        std::fs::write(base.join("new-base.txt"), "base\n").unwrap();
        let scope = Scope::Dirs([wt.clone()].into());
        let scoped = compose_scoped(&mut cache, &registry, None, &busy, &scope).await;
        assert_eq!(arcs(&scoped), 2, "the repository's arc list is fresh");
        assert_eq!(unattributed_in(&scoped, &base), 1, "and so is the base");
        assert_eq!(scoped, compose_aggregate(&registry, None, &busy).await);
    }

    /// Two spellings of one checkout — same `(device, inode)`, different path
    /// strings — group as one repo and compose one copy. A symlinked spelling
    /// gives the shape under test without depending on the machine's firmlink
    /// layout; the registry cannot hold this pair (its resolver collapses
    /// symlinks), so the attachment is driven directly.
    #[tokio::test]
    async fn two_spellings_of_one_checkout_compose_one_copy() {
        let base_dir = tempfile::tempdir().unwrap();
        let base = base_dir.path().canonicalize().unwrap();
        init_repo(&base);
        add_arc(&base, "demo");
        let link_parent = tempfile::tempdir().unwrap();
        let link = link_parent.path().join("spelled-differently");
        std::os::unix::fs::symlink(&base, &link).unwrap();

        let mut projects = vec![bare_project(&base), bare_project(&link)];
        let facts = vec![(base.clone(), false, true), (link.clone(), false, true)];
        attach(&mut projects, &facts).await;

        assert_eq!(
            arc_count(&projects[0]) + arc_count(&projects[1]),
            1,
            "one directory, however spelled, is one repo"
        );
    }

    /// Owner election reads which projects actually composed: when the base
    /// checkout's compose failed this cycle, a sibling carries the repo's
    /// list rather than nobody.
    #[tokio::test]
    async fn a_failed_base_compose_hands_the_arcs_to_a_sibling() {
        let base_dir = tempfile::tempdir().unwrap();
        let base = base_dir.path().canonicalize().unwrap();
        init_repo(&base);
        add_arc(&base, "demo");
        let wt_parent = tempfile::tempdir().unwrap();
        let wt = wt_parent.path().canonicalize().unwrap().join("wt");
        git(
            &base,
            &["worktree", "add", "-q", wt.to_str().unwrap(), "tugarc/demo"],
        );

        let mut projects = vec![bare_project(&base), bare_project(&wt)];
        // The base is open but its `compose_snapshot` failed this cycle.
        let facts = vec![(base.clone(), false, false), (wt.clone(), false, true)];
        attach(&mut projects, &facts).await;

        assert_eq!(arc_count(&projects[0]), 0, "a failed compose cannot own");
        assert_eq!(arc_count(&projects[1]), 1, "the sibling carries the list");
    }

    /// An entry whose directory has been deleted contributes nothing to the
    /// aggregate and one compose sweeps it out of the registry — cancel token
    /// fired, entry removed — while a live sibling is untouched. The refcount
    /// is deliberately not consulted: a deleted project's open card holds its
    /// count forever, so the refcounted path can never reap the ghost.
    #[tokio::test]
    async fn a_deleted_directory_is_swept_and_a_live_one_is_not() {
        let doomed_parent = tempfile::tempdir().unwrap();
        let doomed = doomed_parent.path().canonicalize().unwrap().join("doomed");
        std::fs::create_dir(&doomed).unwrap();
        let live_dir = tempfile::tempdir().unwrap();
        let live = live_dir.path().canonicalize().unwrap();
        init_repo(&live);

        let cancel = CancellationToken::new();
        let registry = Arc::new(WorkspaceRegistry::new_for_test());
        let doomed_entry = registry.get_or_create(&doomed, cancel.clone()).unwrap();
        let live_entry = registry.get_or_create(&live, cancel.clone()).unwrap();

        std::fs::remove_dir_all(&doomed).unwrap();

        let snapshot = compose_aggregate(&registry, None, &BusyProbe::default()).await;
        assert_eq!(snapshot.projects.len(), 1, "the ghost composes nothing");
        assert_eq!(Path::new(&snapshot.projects[0].project_dir), live);

        assert!(doomed_entry.cancel.is_cancelled(), "sweep fires the cancel");
        assert!(
            !live_entry.cancel.is_cancelled(),
            "the live entry is untouched"
        );
        assert_eq!(registry.inner_for_test().len(), 1, "the ghost is removed");
    }

    fn event(session: &str, tool_use: &str, path: &Path, project: &Path) -> FileEventRow {
        FileEventRow {
            tug_session_id: session.to_owned(),
            tool_use_id: tool_use.to_owned(),
            file_path: path.to_string_lossy().into_owned(),
            tool_name: "Write".to_owned(),
            op: "write".to_owned(),
            origin: "exact".to_owned(),
            ambiguous: false,
            parent_tool_use_id: None,
            project_dir: project.to_string_lossy().into_owned(),
            at: 1_700_000_000_000,
        }
    }

    /// The aggregate composes one repo project (with attributed dirt) and one
    /// non-repo project into a single frame, and a global bump recomputes
    /// long before the poll fires.
    #[tokio::test]
    async fn aggregate_composes_repo_and_non_repo_and_bumps() {
        // Two open projects: a git repo and a bare directory.
        let repo_dir = tempfile::tempdir().unwrap();
        let repo = repo_dir.path().canonicalize().unwrap();
        init_repo(&repo);

        let plain_dir = tempfile::tempdir().unwrap();
        let plain = plain_dir.path().canonicalize().unwrap();

        let cancel = CancellationToken::new();
        let registry = Arc::new(WorkspaceRegistry::new_for_test());
        let _repo_entry = registry.get_or_create(&repo, cancel.clone()).unwrap();
        let _plain_entry = registry.get_or_create(&plain, cancel.clone()).unwrap();

        // Sessions recorded under the registry's canonical keys, one per
        // project — the aggregate's ledger join must give each a (fileless)
        // entry even before any file event lands.
        let ledger = Arc::new(SessionLedger::open_in_memory().unwrap());
        ledger
            .record_spawn(
                tugcore::engine::Engine::default(),
                "sess-a",
                _repo_entry.workspace_key.as_ref(),
                &repo.to_string_lossy(),
                "card-1",
                0,
                "sess-a",
                None,
            )
            .unwrap();
        ledger
            .record_spawn(
                tugcore::engine::Engine::default(),
                "sess-b",
                _plain_entry.workspace_key.as_ref(),
                &plain.to_string_lossy(),
                "card-2",
                0,
                "sess-b",
                None,
            )
            .unwrap();

        let bump = Arc::new(Notify::new());
        // There is no poll: the initial snapshot emits at once, and every later
        // emission must come from the bump.
        let feed = ChangesetAllFeed::new(
            Arc::clone(&registry),
            Some(Arc::clone(&ledger)),
            BusyProbe::default(),
            Arc::clone(&bump),
        );

        let (tx, mut rx) = watch::channel(Frame::new(FeedId::CHANGESET_ALL, vec![]));
        let feed_cancel = CancellationToken::new();
        let task = spawn_snapshot_feed(Box::new(feed), tx, feed_cancel.clone());

        // First emission: the immediate initial tick. Both projects present;
        // each carries a fileless entry for its live session (the ledger
        // join), the repo otherwise clean, plain flagged no_repo.
        tokio::time::timeout(Duration::from_secs(5), rx.changed())
            .await
            .expect("initial snapshot within timeout")
            .expect("sender alive");
        let initial: WorkspacesChangesetSnapshot =
            serde_json::from_slice(&rx.borrow_and_update().payload).unwrap();
        assert_eq!(initial.projects.len(), 2);
        let repo_proj = initial
            .projects
            .iter()
            .find(|p| p.project_dir == repo.to_string_lossy())
            .expect("repo project present");
        assert!(!repo_proj.no_repo);
        assert_eq!(repo_proj.snapshot.branch, "main");
        assert_eq!(repo_proj.snapshot.changesets.len(), 1);
        let tugcast_core::types::ChangesetEntry::Session {
            owner_id,
            live,
            files,
            ..
        } = &repo_proj.snapshot.changesets[0]
        else {
            panic!("expected session entry");
        };
        assert_eq!(owner_id, "sess-a");
        assert!(live);
        assert!(files.is_empty(), "no file events yet — a fileless entry");
        let plain_proj = initial
            .projects
            .iter()
            .find(|p| p.project_dir == plain.to_string_lossy())
            .expect("plain project present");
        assert!(plain_proj.no_repo);
        assert_eq!(plain_proj.snapshot.branch, "");
        assert_eq!(
            plain_proj.snapshot.changesets.len(),
            1,
            "non-repo projects list their live sessions too"
        );

        // A new attributed file in the repo + a global bump → recompute long
        // before the 60s poll.
        std::fs::write(repo.join("bumped.txt"), "x").unwrap();
        ledger
            .record_file_event(&event("sess-a", "tu-1", &repo.join("bumped.txt"), &repo))
            .unwrap();
        bump.notify_one();

        tokio::time::timeout(Duration::from_secs(5), rx.changed())
            .await
            .expect("bumped snapshot within timeout")
            .expect("sender alive");
        let bumped: WorkspacesChangesetSnapshot =
            serde_json::from_slice(&rx.borrow_and_update().payload).unwrap();
        let repo_proj = bumped
            .projects
            .iter()
            .find(|p| p.project_dir == repo.to_string_lossy())
            .expect("repo project present");
        assert_eq!(repo_proj.snapshot.changesets.len(), 1);
        let tugcast_core::types::ChangesetEntry::Session { files, .. } =
            &repo_proj.snapshot.changesets[0]
        else {
            panic!("expected session entry");
        };
        assert_eq!(files.len(), 1, "the attributed write now shows");

        feed_cancel.cancel();
        let _ = task.await;
        cancel.cancel();
        drop(_repo_entry);
        drop(_plain_entry);
    }

    /// Two bumps inside the floor publish one frame, not two. Frames are the
    /// observable contract — a redundant recompute would compose an identical
    /// snapshot and be swallowed by diff-suppression, so the thing worth
    /// pinning is that the second bump's work rides the first bump's compose.
    #[tokio::test]
    async fn bumps_inside_the_floor_publish_one_frame() {
        let repo_dir = tempfile::tempdir().unwrap();
        let repo = repo_dir.path().canonicalize().unwrap();
        init_repo(&repo);

        let cancel = CancellationToken::new();
        let registry = Arc::new(WorkspaceRegistry::new_for_test());
        let _entry = registry.get_or_create(&repo, cancel.clone()).unwrap();

        let bump = Arc::new(Notify::new());
        let feed = ChangesetAllFeed::new(
            Arc::clone(&registry),
            None,
            BusyProbe::default(),
            Arc::clone(&bump),
        );
        let (tx, mut rx) = watch::channel(Frame::new(FeedId::CHANGESET_ALL, vec![]));
        let feed_cancel = CancellationToken::new();
        let task = spawn_snapshot_feed(Box::new(feed), tx, feed_cancel.clone());

        tokio::time::timeout(Duration::from_secs(5), rx.changed())
            .await
            .expect("initial snapshot within timeout")
            .expect("sender alive");
        rx.borrow_and_update();

        // Two changes, two bumps, 50 ms apart — both land inside the floor.
        std::fs::write(repo.join("one.txt"), "x").unwrap();
        bump.notify_one();
        tokio::time::sleep(Duration::from_millis(50)).await;
        std::fs::write(repo.join("two.txt"), "x").unwrap();
        bump.notify_one();

        tokio::time::timeout(Duration::from_secs(5), rx.changed())
            .await
            .expect("coalesced snapshot within timeout")
            .expect("sender alive");
        let snapshot: WorkspacesChangesetSnapshot =
            serde_json::from_slice(&rx.borrow_and_update().payload).unwrap();
        assert_eq!(
            snapshot.projects[0].snapshot.unattributed.len(),
            2,
            "one frame carries both writes"
        );

        // The stored permit was consumed, so no second frame follows.
        assert!(
            tokio::time::timeout(Duration::from_millis(750), rx.changed())
                .await
                .is_err(),
            "the coalesced bump must not spend a second compose"
        );

        feed_cancel.cancel();
        let _ = task.await;
        cancel.cancel();
        drop(_entry);
    }

    /// End-to-end firmlink split through the real record → store → compose path:
    /// a session opened under a symlink spelling records a symlink-spelled tool
    /// `file_path`; `into_row` projects it to repo-relative in canonical space,
    /// and `compose_aggregate` shows the file owned, not unattributed.
    #[cfg(unix)]
    #[tokio::test]
    async fn end_to_end_firmlink_split_attributes() {
        use crate::feeds::attribution::{PendingCall, repo_root_for};
        use crate::path_resolver::CanonicalPath;
        use tokio_util::sync::CancellationToken;
        use tugcast_core::types::ChangesetEntry;

        let repo_dir = tempfile::tempdir().unwrap();
        let root = repo_dir.path().canonicalize().unwrap();
        init_repo(&root);
        // Track arc/x.md, then modify it — git then reports the individual
        // file (a wholly-untracked dir would collapse to `arc/`).
        std::fs::create_dir(root.join("arc")).unwrap();
        std::fs::write(root.join("arc/x.md"), "base\n").unwrap();
        git(&root, &["add", "."]);
        git(&root, &["commit", "-q", "-m", "add arc"]);
        std::fs::write(root.join("arc/x.md"), "edited\n").unwrap();

        // A symlink to the repo — the "other spelling" the session opens under.
        let link_home = tempfile::tempdir().unwrap();
        let link = link_home.path().join("link");
        std::os::unix::fs::symlink(&root, &link).unwrap();

        let cancel = CancellationToken::new();
        let registry = Arc::new(WorkspaceRegistry::new_for_test());
        let entry = registry.get_or_create(&link, cancel.clone()).unwrap();

        let ledger = Arc::new(SessionLedger::open_in_memory().unwrap());
        ledger
            .record_spawn(
                tugcore::engine::Engine::default(),
                "sess",
                entry.workspace_key.as_ref(),
                &link.to_string_lossy(),
                "card-1",
                0,
                "sess",
                None,
            )
            .unwrap();

        // The relay's capture: canonical project_dir + canonical repo root, and a
        // symlink-spelled tool file_path that `into_row` projects repo-relative.
        let canonical_project_dir = CanonicalPath::from_raw(&link);
        let repo_root = CanonicalPath::from_raw(
            &repo_root_for(canonical_project_dir.as_path())
                .await
                .expect("repo root"),
        );
        let pending = PendingCall {
            tool_name: "Write".to_owned(),
            file_path: link.join("arc/x.md").to_string_lossy().into_owned(),
            op: "write",
            parent_tool_use_id: None,
            timestamp: None,
            spans: Vec::new(),
        };
        // The edit postdates the fixture's commit, so the row is live.
        let row = pending
            .into_row(
                "sess",
                "tu-1",
                &canonical_project_dir,
                Some(&repo_root),
                "exact",
                crate::session_ledger::now_millis() + 2_000,
            )
            .expect("the symlink-spelled path canonicalizes into the repo");
        assert_eq!(
            row.file_path, "arc/x.md",
            "recorded repo-relative despite the split"
        );
        ledger.record_file_event(&row).unwrap();

        let snapshot = compose_aggregate(&registry, Some(&ledger), &BusyProbe::default()).await;
        let project = snapshot
            .projects
            .iter()
            .find(|p| !p.no_repo)
            .expect("repo project present");
        let owned: Vec<&str> = project
            .snapshot
            .changesets
            .iter()
            .flat_map(|e| match e {
                ChangesetEntry::Session { files, .. } => {
                    files.iter().map(|f| f.path.as_str()).collect::<Vec<_>>()
                }
                _ => Vec::new(),
            })
            .collect();
        assert_eq!(
            owned,
            ["arc/x.md"],
            "the split edit is owned, not unattributed"
        );
        assert!(
            project.snapshot.unattributed.is_empty(),
            "nothing falls to unattributed: {:?}",
            project.snapshot.unattributed
        );

        drop(entry);
        cancel.cancel();
    }

    /// The drafts-version probe's change detection ([P12]): the version moves
    /// exactly once per external write — one bump per write, none while quiet.
    #[test]
    fn drafts_version_moves_once_per_write() {
        let ledger = SessionLedger::open_in_memory().unwrap();
        assert_eq!(drafts_version(Some(&ledger)), None, "empty table");

        let mut row = crate::session_ledger::ChangesetDraftRow {
            owner_kind: "session".to_string(),
            owner_id: "s1".to_string(),
            project_dir: "/proj".to_string(),
            fingerprint: "fp".to_string(),
            message: "Draft".to_string(),
            updated_at: 100,
            edited: true,
            selection: None,
        };
        ledger.upsert_changeset_draft(&row).unwrap();
        let after_first = drafts_version(Some(&ledger));
        assert_eq!(after_first, Some(100), "one write moves the version once");
        // Quiet reads stay put — a probe tick with no write never bumps.
        assert_eq!(drafts_version(Some(&ledger)), after_first);

        row.updated_at = 200;
        ledger.upsert_changeset_draft(&row).unwrap();
        assert_eq!(drafts_version(Some(&ledger)), Some(200));
    }
}
