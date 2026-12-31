//! Changeset composition — the workspace-scoped, owner-grouped view of a
//! checkout's dirty state.
//!
//! `compose_snapshot` is the pure building block: each call joins `git
//! status` against the attribution ledger (`file_events` grouped by owning
//! session), derives arc entries from `refs/heads/tugarc/`, and partitions
//! dirty files into owned / shared / unattributed buckets. The account-global
//! `ChangesetAllFeed` (`feeds::changeset_all`) calls it once per open project
//! and delivers the aggregate; `ChangesetBumper` pings that feed's global
//! recompute signal after each file-event write.

use parking_lot::Mutex;
use std::collections::{BTreeMap, BTreeSet, HashMap, HashSet};
use std::path::{Path, PathBuf};
use std::sync::{Arc, OnceLock};
use tugcore::emblems::EmblemHolder;
use tugcore::instance::Paths;

use tugarc_core::work_state::WorkRecord;
use tugcast_core::types::{
    ArcStep, ChangesetDraft, ChangesetEntry, ChangesetFile, ChangesetSnapshot, ChecklistWire,
    CycleWire, CycleWorkedByWire, DocumentArcEntry, LandedArcWire, OrphanReason, OrphanedFile,
    SharedOwner, SpikeWire, UnattributedFile,
};
use tugchanges_core::{OwnerPlace, owner_place};

use super::agent_supervisor::BusyProbe;
use super::attribution::{parse_worktree_states, repo_root_for};
use super::git::{fetch_git_status, fetch_head_message, git_status_wire};
use super::workspace_registry::WorkspaceRegistry;
use crate::path_resolver::{CanonicalPath, same_file};
use crate::session_ledger::{
    FileEventKey, FileEventRewrite, ProjectFileEvent, SessionLedger, SessionRow, SessionState,
    stored_project_dir,
};

/// Fires the account-global changeset recompute after a file-event write.
///
/// Held by the relay loop (one per session); `bump` pings the process-global
/// `ChangesetAllFeed` recompute signal via the registry. Cheap to clone. A
/// disconnected bumper (test harnesses without a registry) makes every `bump`
/// a no-op.
#[derive(Clone, Default)]
pub struct ChangesetBumper {
    registry: Option<Arc<WorkspaceRegistry>>,
}

impl ChangesetBumper {
    pub fn new(registry: Arc<WorkspaceRegistry>) -> Self {
        Self {
            registry: Some(registry),
        }
    }

    /// A bumper with no registry — every `bump` is a no-op. Test
    /// harnesses drive relays without a workspace registry.
    #[cfg(test)]
    pub fn disconnected() -> Self {
        Self::default()
    }

    /// Ping the account-global `ChangesetAllFeed` after a write in
    /// `project_dir`, the session's project.
    ///
    /// An attributed write can only change the repository it was written
    /// to, so it marks that project's root on the scoped signal, in the
    /// registry's own spelling, and the feed composes that repository alone
    /// (with every open project sharing it, a linked worktree included),
    /// resting as a write under the root does. A write into an unrelated
    /// repository is carried by that repository's own git watch. A session
    /// whose project is not an open project names no repo the frame holds,
    /// so it bumps the whole aggregate. Notifications coalesce (a permit,
    /// not a queue), so bursts cost one recompute.
    pub fn bump(&self, project_dir: &Path) {
        if let Some(registry) = &self.registry {
            let source = format!("attribution {}", project_dir.display());
            match registry.open_project_root(project_dir) {
                Some(root) => registry.changeset_scoped().mark(&root, &source),
                None => super::changeset_all::bump(&registry.changeset_all_bump(), &source),
            }
        }
    }
}

/// Whether a porcelain-v2 XY status is a structural op — a delete, rename, or
/// new-untracked file. These are the ops the sole-holder bracket promotion
/// claims: you don't hand-save a deletion, so a lone bracket sweep over one is
/// the session's own shell work. A plain content modify (`.M`/`M.`) is not
/// structural — that's the ambiguous case attribution stays conservative on.
/// How many contended-path diffs the contention pass runs at once.
///
/// Each is a `git diff` subprocess. Contention is normally zero paths, so
/// this only matters in the workspace R09 warns about — many dirty paths that
/// genuinely contend — where running them one after another would put the
/// whole file's worth of subprocess latency on every recompute.
const CONTENTION_DIFF_CONCURRENCY: usize = 8;

fn status_is_structural(status: &str) -> bool {
    status == "??" || status.chars().any(|c| matches!(c, 'A' | 'D' | 'R'))
}

/// Per-owner aggregation while folding event rows into the snapshot.
struct OwnerAgg {
    display_name: String,
    live: bool,
    /// The line of work this owner is ([P01]), when the ledger knows one.
    line_id: Option<String>,
    /// repo-relative path → file row; `BTreeMap` for deterministic output
    /// order (diff-suppression compares whole snapshots).
    files: BTreeMap<String, ChangesetFile>,
}

/// Where each owner stands relative to the repo being composed — the shared
/// rule of [`owner_place`], applied to every owner with the project its seat
/// segment is rooted on. An owner keyed by an id with no `sessions` row has
/// no project to read and is judged by liveness alone.
///
/// The rule resolves each distinct project's repo root through git, so it
/// runs off the async workers, once per distinct project per compose.
async fn owner_places(
    owners: &BTreeMap<String, OwnerAgg>,
    ledger: Option<&SessionLedger>,
    repo_root: &Path,
) -> HashMap<String, OwnerPlace> {
    let asks: Vec<(String, bool, Option<String>)> = owners
        .iter()
        .map(|(id, agg)| {
            let project = ledger
                .and_then(|l| l.get(id).ok().flatten())
                .map(|row| row.project_dir);
            (id.clone(), agg.live, project)
        })
        .collect();
    let root = repo_root.to_path_buf();
    // A failed task answers with the rule as it stood before an owner's
    // project was read — liveness alone — never with an empty map, which
    // would read as "nobody surfaces anything" and lift every file.
    let by_liveness: HashMap<String, OwnerPlace> = owners
        .iter()
        .map(|(id, agg)| {
            let place = if agg.live {
                OwnerPlace::SameRepo
            } else {
                OwnerPlace::Dead
            };
            (id.clone(), place)
        })
        .collect();
    tokio::task::spawn_blocking(move || {
        let mut by_project: HashMap<(bool, Option<String>), OwnerPlace> = HashMap::new();
        asks.into_iter()
            .map(|(id, live, project)| {
                let place = by_project
                    .entry((live, project.clone()))
                    .or_insert_with(|| owner_place(live, project.as_deref().map(Path::new), &root))
                    .clone();
                (id, place)
            })
            .collect()
    })
    .await
    .unwrap_or(by_liveness)
}

/// Compose one `ChangesetSnapshot` for the checkout containing
/// `project_dir` (`workspace_key` left empty for the caller to fill).
/// `None` when the dir is not inside a git working tree or `git status`
/// fails — the feed skips the cycle, like GitFeed.
pub(crate) async fn compose_snapshot(
    project_dir: &Path,
    ledger: Option<&SessionLedger>,
) -> Option<ChangesetSnapshot> {
    let repo_root = repo_root_for(project_dir).await?;
    // Loop-invariant across every row this compose resolves, and resolving it
    // takes the resolver's global memo lock — so it is resolved once, here.
    let canonical_root = CanonicalPath::from_raw(&repo_root);
    let status = fetch_git_status(&repo_root).await?;

    let header = git_status_wire(&status);
    let head_message = fetch_head_message(&repo_root).await;
    // One `rev-parse` replaces up to one `git log` per dirty path on every
    // recompute — see `live_cut_cache`.
    let head_oid = git_stdout(&repo_root, &["rev-parse", "HEAD"])
        .await
        .map(|out| out.trim().to_owned())
        .filter(|oid| !oid.is_empty());

    // Dirty working-tree files: repo-relative path → porcelain-v2 XY
    // status ("??" for untracked, matching the familiar v1 rendering).
    let dirty: BTreeMap<String, String> = parse_worktree_states(&status)
        .into_iter()
        .map(|(path, status)| {
            let status = if status == "?" {
                "??".to_owned()
            } else {
                status
            };
            (path, status)
        })
        .collect();

    // Fold attribution events into per-owner buckets. Events are
    // oldest-first, so the latest event for a path wins op/origin (same rule
    // as `tugtool changes`). Events whose file is no longer dirty
    // (committed / reverted) drop out, and so do **spent** events (the
    // row-liveness rule, [D112]): a commit spends the rows whose content it
    // absorbed, so a fossil row can never re-claim a file someone re-dirties
    // later. A row at or before the last commit that touched its path is
    // spent unless its content survived that commit — a partial commit leaves
    // the rest of the file dirty, and the rows that wrote it live.
    // The `file_events` bucket key is canonical (the relay writes it through the
    // gateway), so query the canonical spelling of `project_dir`. Legacy rows
    // written before canonicalization carry the raw spelling; union them in
    // (when it differs) so pre-upgrade attribution still scopes in until the
    // backfill converts them.
    // A read error must never masquerade as "no events" — that renders as
    // "no session claims these" while the truth is "the ledger is
    // damaged". Note the error (latches the degraded guard on
    // corruption) and log it at warn.
    //
    // Only rows for paths dirty right now are read: every later pass skips a
    // row whose path is clean, so the rest of the project's history is never
    // needed, and reading it made every recompute — and so every claim —
    // slower with each edit ever recorded.
    let dirty_paths: Vec<String> = dirty.keys().cloned().collect();
    let read_events = |ledger: &crate::session_ledger::SessionLedger, project: &str| {
        ledger.file_events_for_project_paths(project, &dirty_paths).unwrap_or_else(|err| {
            crate::ledger_integrity::health::note_error("changes", &err);
            tracing::warn!(project, error = %err, "file_events read failed; claims unavailable this cycle");
            Vec::new()
        })
    };
    // SQL, so off the runtime's worker ([`crate::tier::off_worker`]).
    let mut events = crate::tier::off_worker(|| match ledger {
        Some(ledger) => {
            let raw = project_dir.to_string_lossy();
            let canonical = CanonicalPath::from_raw(project_dir);
            let mut events = read_events(ledger, canonical.as_str());
            if canonical.as_str() != raw {
                events.extend(read_events(ledger, &raw));
            }
            events
        }
        None => Vec::new(),
    });

    // Opportunistic lazy sweep of this project's absolute rows, once per project
    // per process: those that resolve into the repo are collapsed to canonical
    // project_dir + repo-relative file_path; those that resolve outside it are
    // deleted. An out-of-repo row can never match the fold below (which is keyed
    // on git's repo-relative dirty paths), so it is not a row this project has
    // any use for — it only costs a full resolution attempt every recompute.
    // Correctness never depends on the rewrite half — the bridge already
    // reconciles legacy rows at read time. The sweep runs only for open projects
    // (never a boot walk), preserving the no-TCC-prompt-on-boot property.
    if let Some(ledger) = ledger {
        let canonical = CanonicalPath::from_raw(project_dir);
        let swept = backfill_marker().lock().contains(canonical.as_str());
        if !swept {
            let mut rewrites: Vec<FileEventRewrite> = Vec::new();
            let mut purges: Vec<FileEventKey> = Vec::new();
            for pfe in &events {
                if !pfe.event.file_path.starts_with('/') {
                    continue;
                }
                let rel = repo_relative(&canonical_root, &repo_root, &pfe.event.file_path);
                // Still absolute means both of `repo_relative`'s tests came back
                // negative: the canonicalized path is not under the canonical
                // root by prefix, AND no ancestor of it is the same live
                // directory as the root. A path that merely fails to
                // canonicalize (an in-repo file already deleted from disk) still
                // strips, so "unresolvable" is never read as "outside".
                if rel.starts_with('/') {
                    purges.push(FileEventKey {
                        tug_session_id: pfe.event.tug_session_id.clone(),
                        tool_use_id: pfe.event.tool_use_id.clone(),
                        file_path: pfe.event.file_path.clone(),
                    });
                } else {
                    rewrites.push(FileEventRewrite {
                        tug_session_id: pfe.event.tug_session_id.clone(),
                        tool_use_id: pfe.event.tool_use_id.clone(),
                        old_file_path: pfe.event.file_path.clone(),
                        new_file_path: rel,
                    });
                }
            }
            // Mark the project swept only once the writes land: a forwarded
            // write held for retry must not cost this process its one attempt.
            let mut settled = true;
            if !rewrites.is_empty() {
                settled &= ledger
                    .backfill_file_events_repo_relative(canonical.as_str(), &rewrites)
                    .is_ok();
            }
            if !purges.is_empty() {
                match ledger.purge_file_events_out_of_repo(canonical.as_str(), &purges) {
                    Ok(deleted) => tracing::debug!(
                        project = canonical.as_str(),
                        deleted,
                        "purged file_events rows naming files outside the repo"
                    ),
                    Err(err) => {
                        tracing::warn!(project = canonical.as_str(), error = %err, "out-of-repo purge failed; retrying next compose");
                        settled = false;
                    }
                }
                // Purged rows are gone from the ledger; drop them from this
                // compose too, so they don't cost one last resolution each.
                let dropped: HashSet<(&str, &str, &str)> = purges
                    .iter()
                    .map(|k| {
                        (
                            k.tug_session_id.as_str(),
                            k.tool_use_id.as_str(),
                            k.file_path.as_str(),
                        )
                    })
                    .collect();
                events.retain(|pfe| {
                    !dropped.contains(&(
                        pfe.event.tug_session_id.as_str(),
                        pfe.event.tool_use_id.as_str(),
                        pfe.event.file_path.as_str(),
                    ))
                });
            }
            if settled {
                backfill_marker()
                    .lock()
                    .insert(canonical.as_str().to_owned());
            }
        }
    }
    let mut owners: BTreeMap<String, OwnerAgg> = BTreeMap::new();
    // Deck-reported seatings, folded into owner liveness: a session seated
    // on an open card is not abandoned no matter what `sessions.state` says
    // between a startup demote and the card's next spawn, so its files must
    // not orphan-lift ([D120]). Read once per compose; empty with no deck
    // connected, which is the truth in that case.
    let seated = super::deck_seatings::seated_session_ids();
    // Line canonicalization ([P01]): a session id is one *segment* of a
    // line of work, and a card that has rotated its id (relaunch-resume,
    // rewind-fork, crash respawn) has written rows under several. Owners
    // are therefore keyed by the line's current seat segment, so every
    // segment's rows fold into one entry; the raw id stands in for a row
    // whose line this ledger has never seen. `canon` maps every segment id
    // the resolved lines have worn to their seat; `line_live` is the
    // line-level answer — any segment live, or seated on an open card.
    let mut canon: HashMap<String, String> = HashMap::new();
    let mut line_seat: HashMap<String, String> = HashMap::new();
    let mut line_live: HashMap<String, bool> = HashMap::new();
    if let Some(ledger) = ledger {
        let owned = ledger
            .line_ownerships(events.iter().filter_map(|pfe| pfe.line_id.as_deref()))
            .unwrap_or_default();
        for pfe in &events {
            let Some(line_id) = &pfe.line_id else {
                continue;
            };
            if line_seat.contains_key(line_id) {
                continue;
            }
            match owned.get(line_id).cloned() {
                Some(own) => {
                    let live = own.any_live || own.segment_ids.iter().any(|id| seated.contains(id));
                    for id in &own.segment_ids {
                        canon.insert(id.clone(), own.seat_id.clone());
                    }
                    line_seat.insert(line_id.clone(), own.seat_id);
                    line_live.insert(line_id.clone(), live);
                }
                None => {
                    // Every segment evicted: the stamped line survives its
                    // sessions rows, and the row's own id keys the owner.
                    line_seat.insert(line_id.clone(), pfe.event.tug_session_id.clone());
                    line_live.insert(line_id.clone(), false);
                }
            }
        }
    }
    let owner_key = |pfe: &ProjectFileEvent| -> String {
        pfe.line_id
            .as_ref()
            .and_then(|line| line_seat.get(line))
            .or_else(|| canon.get(&pfe.event.tug_session_id))
            .cloned()
            .unwrap_or_else(|| pfe.event.tug_session_id.clone())
    };
    // Each event's repo-relative path, resolved once: both passes below need
    // it, and a legacy absolute row costs a full resolution to answer.
    let rels: Vec<String> = events
        .iter()
        .map(|pfe| repo_relative(&canonical_root, &repo_root, &pfe.event.file_path))
        .collect();
    // Per-path liveness cut, computed once per dirty path with events — and
    // beside it the paths holding a proof row behind their cut, whose
    // survival has to be read before the fold can say who owns them.
    let mut live_cuts: HashMap<String, i64> = HashMap::new();
    let mut behind_cut: BTreeSet<String> = BTreeSet::new();
    for (pfe, rel) in events.iter().zip(&rels) {
        if !dirty.contains_key(rel) {
            continue;
        }
        let min_live = match live_cuts.get(rel) {
            Some(cut) => *cut,
            None => {
                let cut =
                    cached_min_live_at_ms(&canonical_root, &repo_root, rel, head_oid.as_deref())
                        .await;
                live_cuts.insert(rel.clone(), cut);
                cut
            }
        };
        if pfe.event.at < min_live && super::attribution::origin_is_proof(&pfe.event.origin) {
            behind_cut.insert(rel.clone());
        }
    }
    let survivors = match ledger {
        Some(ledger) => {
            surviving_rows(
                SurvivalScope {
                    project_dir,
                    canonical_root: &canonical_root,
                    repo_root: &repo_root,
                    head_oid: head_oid.as_deref(),
                },
                ledger,
                &behind_cut,
                &live_cuts,
            )
            .await
        }
        None => HashMap::new(),
    };
    // Per repo-relative path, the owners with a live **proof** row
    // (`exact`/`replay` — the tool input named the file), the genuine authors
    // ([D112]). A `bash`/`turn` row is a whole-tree-delta *claim*
    // (contaminated by concurrent saves, build churn, and the user's own
    // hand-saves), so it never makes a session an owner.
    let mut proof_owners: HashMap<String, HashSet<String>> = HashMap::new();
    for (pfe, rel) in events.iter().zip(&rels) {
        let Some(git_status) = dirty.get(rel) else {
            continue;
        };
        let min_live = live_cuts.get(rel).copied().unwrap_or(0);
        if pfe.event.at < min_live
            && !survivors.get(rel).is_some_and(|rows| {
                rows.contains_key(&(
                    pfe.event.tug_session_id.clone(),
                    pfe.event.tool_use_id.clone(),
                ))
            })
        {
            continue;
        }
        let owner_id = owner_key(pfe);
        if super::attribution::origin_is_proof(&pfe.event.origin) {
            proof_owners
                .entry(rel.clone())
                .or_default()
                .insert(owner_id.clone());
        }
        // Liveness ORs across the line's segments and every event seen for
        // the owner: the segment that wrote this row may be demoted while
        // another segment of the same line is live or seated.
        let event_live = pfe.owner_live
            || seated.contains(&pfe.event.tug_session_id)
            || pfe
                .line_id
                .as_ref()
                .and_then(|line| line_live.get(line))
                .copied()
                .unwrap_or(false);
        let owner = owners.entry(owner_id).or_insert_with(|| OwnerAgg {
            display_name: session_display_name(pfe),
            live: false,
            line_id: pfe.line_id.clone(),
            files: BTreeMap::new(),
        });
        owner.live |= event_live;
        if owner.line_id.is_none() {
            owner.line_id = pfe.line_id.clone();
        }
        let file = owner
            .files
            .entry(rel.clone())
            .or_insert_with(|| ChangesetFile {
                path: rel.clone(),
                git_status: git_status.clone(),
                op: pfe.event.op.clone(),
                origin: pfe.event.origin.clone(),
                shared: false,
                last_touched: pfe.event.at,
                own_hunks: Vec::new(),
                contested_hunks: Vec::new(),
                shared_with: Vec::new(),
                added: None,
                deleted: None,
            });
        // Provenance display follows proof rows: a later bracket sweep never
        // overwrites the op/origin a proof row established.
        if super::attribution::origin_is_proof(&pfe.event.origin)
            || !super::attribution::origin_is_proof(&file.origin)
        {
            file.op = pfe.event.op.clone();
            file.origin = pfe.event.origin.clone();
        }
        file.last_touched = file.last_touched.max(pfe.event.at);
    }

    // Resolve ownership per path with **proof** rows the leading evidence
    // ([D112]) — correlation never decides on its own, with one promotion:
    //
    // - Some session proof-owns the path → strip it from every owner that
    //   only bracket-grabbed it (their contamination); mark `shared` iff more
    //   than one session proof-owns it (genuine same-file contention).
    // - No proof owner, one bracket holder, structural op → promote it. A
    //   delete / rename / new-untracked file is the session's own shell work
    //   (`git rm`, `mv`, a heredoc `>`), never an incidental editor hand-save
    //   caught in the window — you don't hand-save a deletion. The sole
    //   holder claims it.
    // - No proof owner, otherwise → strip the path from every bracket holder:
    //   the same delta that sweeps up another session's save sweeps up the
    //   user's own hand-save during the command, and the user's editor has no
    //   session to claim it back. A plain content modify is exactly that
    //   ambiguous case; the path falls to `unattributed` below.
    let all_paths: HashSet<String> = owners
        .values()
        .flat_map(|agg| agg.files.keys().cloned())
        .collect();
    // Bracket hints ([P13]): the correlation-only holders stripped below are
    // recorded per path instead of dropped silently — they surface on the
    // unattributed rows as `hinted_by` provenance (a hint for the
    // disposition decision, never an attribution).
    let mut bracket_hints: HashMap<String, Vec<String>> = HashMap::new();
    // Paths with two or more proof owners, resolved after this loop — the
    // verdict needs a `git diff`, and this loop must stay string-only.
    let mut contended_paths: Vec<(String, HashSet<String>)> = Vec::new();
    for path in &all_paths {
        let proof_ids = proof_owners.get(path);
        let holders: Vec<String> = owners
            .iter()
            .filter(|(_, agg)| agg.files.contains_key(path))
            .map(|(id, _)| id.clone())
            .collect();
        // Sole-holder structural promotion: keep the file on its one bracket
        // holder rather than stripping it to unattributed.
        let promoted_holder: Option<&String> = (proof_ids.is_none()
            && holders.len() == 1
            && owners
                .get(&holders[0])
                .and_then(|agg| agg.files.get(path))
                .is_some_and(|f| status_is_structural(&f.git_status)))
        .then(|| &holders[0]);
        for id in &holders {
            if promoted_holder == Some(id) {
                continue;
            }
            if !proof_ids.is_some_and(|ids| ids.contains(id)) {
                if let Some(agg) = owners.get_mut(id) {
                    if agg.files.remove(path).is_some() {
                        bracket_hints
                            .entry(path.clone())
                            .or_default()
                            .push(id.clone());
                    }
                }
            }
        }
        if let Some(proof_ids) = proof_ids {
            if proof_ids.len() > 1 {
                contended_paths.push((path.clone(), proof_ids.clone()));
            }
        }
    }
    // Hunk-aware contention ([P12], [P14]) for the paths that actually have
    // two or more proof owners — normally none, and bounded by the dirty set
    // when not (Risk R09). Everything before this point is string work; this
    // is the only place the composition spends a `git diff`, and it spends it
    // only where a file-level SHARED would otherwise have been asserted.
    //
    // The diffs run concurrently, bounded by `CONTENTION_DIFF_CONCURRENCY`:
    // each one is a subprocess, and a workspace where many paths genuinely
    // contend would otherwise pay for them end to end.
    //
    // A closed session's evidence that no longer places is a ghost, and this
    // is where it stops warning ([P03]). The set is the ids the owner
    // aggregation positively resolved as not-live; a proof id missing from
    // `owners` entirely would read as live, which over-warns rather than
    // retiring something real.
    let dead_ids: HashSet<String> = owners
        .iter()
        .filter(|(_, agg)| !agg.live)
        .map(|(id, _)| id.clone())
        .collect();
    let mut verdicts = Vec::with_capacity(contended_paths.len());
    for batch in contended_paths.chunks(CONTENTION_DIFF_CONCURRENCY) {
        verdicts.extend(
            futures::future::join_all(batch.iter().map(|(path, proof_ids)| {
                // Present in `live_cuts` by construction: a path only becomes
                // contended through rows that already passed its cut.
                let min_live = live_cuts.get(path).copied().unwrap_or(i64::MIN);
                debug_assert!(
                    proof_ids.iter().all(|id| owners.contains_key(id)),
                    "a contended path's proof owners come from the owner aggregation itself; \
                     an id missing from it would silently take the live default"
                );
                contention_verdict(
                    &repo_root,
                    path,
                    proof_ids,
                    &dead_ids,
                    RowLiveness {
                        min_live,
                        survivors: survivors.get(path).map(Arc::as_ref),
                    },
                    ledger,
                    &canon,
                )
            }))
            .await,
        );
    }
    for ((path, proof_ids), verdict) in contended_paths.iter().zip(verdicts) {
        // Who each owner is sharing with: the *other* proof owners whose
        // claim survived retirement, named so the badge carries its own
        // evidence ([P06]). Built once per path, from the owner aggregation
        // the ids came from.
        // With no verdict to be had, nobody retired: every proof owner is
        // still claiming the file, which is exactly what the file-level
        // SHARED is saying.
        let mut survivors: Vec<SharedOwner> = proof_ids
            .iter()
            .filter(|id| {
                verdict.as_ref().is_none_or(|(verdict, _)| {
                    !verdict.claims.get(*id).is_some_and(|c| c.claims_nothing())
                })
            })
            .filter_map(|id| {
                owners.get(id).map(|agg| SharedOwner {
                    id: id.clone(),
                    name: agg.display_name.clone(),
                    live: agg.live,
                })
            })
            .collect();
        survivors.sort_by(|a, b| a.name.cmp(&b.name).then_with(|| a.id.cmp(&b.id)));
        for id in proof_ids {
            let Some(file) = owners.get_mut(id).and_then(|agg| agg.files.get_mut(path)) else {
                continue;
            };
            match &verdict {
                Some((verdict, hunks)) => {
                    file.shared = verdict.shared;
                    file.own_hunks = verdict.hunks_of(id, hunks);
                    file.contested_hunks = verdict
                        .contested
                        .iter()
                        .filter(|hid| file.own_hunks.contains(hid))
                        .cloned()
                        .collect();
                }
                // No verdict to be had (no spans, no readable diff): the
                // file-level answer stands, which is what it always was.
                None => file.shared = true,
            }
            if file.shared {
                file.shared_with = survivors
                    .iter()
                    .filter(|owner| &owner.id != id)
                    .cloned()
                    .collect();
            }
        }
    }
    // Orphan lift ([D120]): a file no card surfaces is invisible, and a card
    // surfaces exactly one session entry — its own — from the changeset of
    // the repo it is rooted on. So an owner surfaces a file here only when it
    // is live *and* rooted on this repo: a closed session keeps its proof
    // rows but has no card, and a session rooted on another repo composes
    // that repo's changeset, never this one, however live it is. Lift the
    // files only such owners hold into the `orphaned` bucket, with the reason,
    // so a session here can reclaim them. A file any surfacing owner
    // proof-owns stays in that entry, so a file qualifies only when EVERY
    // owner holding it surfaces nothing here.
    let places = owner_places(&owners, ledger, &repo_root).await;
    let surfaces = |id: &str| matches!(places.get(id), Some(OwnerPlace::SameRepo));
    let live_paths: HashSet<String> = owners
        .iter()
        .filter(|(id, _)| surfaces(id))
        .flat_map(|(_, agg)| agg.files.keys().cloned())
        .collect();
    // Keyed by path so two non-surfacing co-owners of one file yield a single orphan
    // (the most-recently-touched owner wins the provenance).
    let mut orphaned_by_path: BTreeMap<String, OrphanedFile> = BTreeMap::new();
    for (owner_id, agg) in owners.iter_mut() {
        if surfaces(owner_id) {
            continue;
        }
        let (reason, prior_owner_project) = match places.get(owner_id) {
            Some(OwnerPlace::Elsewhere(root)) => (
                OrphanReason::Elsewhere,
                Some(root.to_string_lossy().into_owned()),
            ),
            _ => (OrphanReason::Closed, None),
        };
        let orphan_paths: Vec<String> = agg
            .files
            .keys()
            .filter(|path| !live_paths.contains(*path))
            .cloned()
            .collect();
        for path in orphan_paths {
            let Some(file) = agg.files.remove(&path) else {
                continue;
            };
            let candidate = OrphanedFile {
                path: file.path,
                git_status: file.git_status,
                op: file.op,
                origin: file.origin,
                prior_owner_name: agg.display_name.clone(),
                prior_owner_id: owner_id.clone(),
                last_touched: file.last_touched,
                reason,
                prior_owner_project: prior_owner_project.clone(),
                prior_owner_live: agg.live,
            };
            orphaned_by_path
                .entry(path)
                .and_modify(|existing| {
                    if candidate.last_touched > existing.last_touched {
                        *existing = candidate.clone();
                    }
                })
                .or_insert(candidate);
        }
    }
    let orphaned: Vec<OrphanedFile> = orphaned_by_path.into_values().collect();

    // An owner left with no files (its only claims were stripped bracket
    // grabs, or all its files were lifted to `orphaned`) drops out here;
    // fileless live sessions are re-injected by `apply_session_rows`, so the
    // card still lists every open session.
    owners.retain(|_, agg| !agg.files.is_empty());

    // Orphaned paths are owned (by a dead session), just lifted out of their
    // owner's entry above — so they must NOT also fall into `unattributed`.
    let orphaned_paths: HashSet<&str> = orphaned.iter().map(|f| f.path.as_str()).collect();

    // Unattributed: dirty files no owner claims (and not an orphan), each
    // carrying the bracket holders that saw it change ([P13]).
    let unattributed: Vec<UnattributedFile> = dirty
        .iter()
        .filter(|(path, _)| {
            !owners.values().any(|agg| agg.files.contains_key(*path))
                && !orphaned_paths.contains(path.as_str())
        })
        .map(|(path, git_status)| {
            let mut hinted_by = bracket_hints.get(path).cloned().unwrap_or_default();
            hinted_by.sort();
            hinted_by.dedup();
            UnattributedFile {
                path: path.clone(),
                git_status: git_status.clone(),
                hinted_by,
            }
        })
        .collect();

    let mut changesets: Vec<ChangesetEntry> = owners
        .into_iter()
        .map(|(owner_id, agg)| ChangesetEntry::Session {
            owner_id,
            line_id: agg.line_id,
            display_name: agg.display_name,
            live: agg.live,
            files: agg.files.into_values().collect(),
            draft: None,
        })
        .collect();

    // Attach maintained drafts (Spec S10) to eligible entries: a session
    // entry with files. Fileless live sessions are injected later by
    // `apply_session_rows` and pick up their drafts in
    // `attach_live_session_drafts`; arc entries — attached per repo by
    // `attach_arc_composition`, not here — take theirs there too.
    if let Some(ledger) = ledger {
        // Spec S05 spelling contract: writers store `project_dir` canonical;
        // query the canonical spelling and union the raw one when it differs
        // (the same legacy-tolerant pattern as the file_events read above),
        // so a draft written under either spelling still attaches.
        let drafts = {
            let raw = project_dir.to_string_lossy();
            let canonical = CanonicalPath::from_raw(project_dir);
            let mut drafts = ledger
                .changeset_drafts_for_project(canonical.as_str())
                .unwrap_or_default();
            if canonical.as_str() != raw {
                drafts.extend(
                    ledger
                        .changeset_drafts_for_project(&raw)
                        .unwrap_or_default(),
                );
            }
            drafts
        };
        // First writer wins in the map, so a canonical-spelling row
        // shadows any raw-spelling duplicate on the same owner key.
        let mut by_owner: HashMap<(&str, &str), &crate::session_ledger::ChangesetDraftRow> =
            HashMap::new();
        for d in &drafts {
            by_owner
                .entry((d.owner_kind.as_str(), d.owner_id.as_str()))
                .or_insert(d);
        }
        for entry in &mut changesets {
            match entry {
                ChangesetEntry::Session {
                    owner_id,
                    files,
                    draft,
                    ..
                } if !files.is_empty() => {
                    *draft = by_owner
                        .get(&("session", owner_id.as_str()))
                        .map(|row| draft_from_row(row));
                }
                _ => {}
            }
        }
    }

    Some(ChangesetSnapshot {
        workspace_key: String::new(),
        branch: header.branch,
        ahead: header.ahead,
        behind: header.behind,
        head_sha: header.head_sha,
        head_message,
        changesets,
        unattributed,
        orphaned,
    })
}

/// Attach a repo's arc composition — the live arc entries and their
/// maintained drafts — to one already-composed snapshot.
///
/// Split out of [`compose_snapshot`] because an arc list is a property of the
/// *repo*, not of an open project: `arc_detail_entries_in` derives from
/// `git worktree list`, which answers identically from a linked worktree and
/// from the base checkout, so composing it per project duplicated every arc
/// row whenever two open projects shared one repo. The aggregate elects one
/// owner project per repo and calls this for the owner alone.
pub(crate) async fn attach_arc_composition(
    project_dir: &Path,
    ledger: Option<&SessionLedger>,
    busy: &BusyProbe,
    snapshot: &mut ChangesetSnapshot,
) {
    let Some(repo_root) = repo_root_for(project_dir).await else {
        return;
    };
    // Base paths a live session is working, with whose they are — derived
    // from the composed session entries, and handed to the arc composition
    // for the same reason the occupancy registry is: the join's blockers have
    // to tell the user's own uncommitted edit — which a resolve may fold into
    // an arc — from another session's, which nothing may touch.
    let live_dirt = live_holders(snapshot);

    let mut arcs = arc_entries(&repo_root, ledger, busy, &live_dirt).await;

    // Attach maintained drafts (Spec S10) to arcs with rounds or worktree
    // dirt — the gate keeps a stale draft off an entry that has since gone
    // clean. Same spelling contract as the session pass in
    // [`compose_snapshot`]: canonical first, raw unioned when it differs.
    if let Some(ledger) = ledger {
        let drafts = {
            let raw = project_dir.to_string_lossy();
            let canonical = CanonicalPath::from_raw(project_dir);
            let mut drafts = ledger
                .changeset_drafts_for_project(canonical.as_str())
                .unwrap_or_default();
            if canonical.as_str() != raw {
                drafts.extend(
                    ledger
                        .changeset_drafts_for_project(&raw)
                        .unwrap_or_default(),
                );
            }
            drafts
        };
        let mut by_owner: HashMap<&str, &crate::session_ledger::ChangesetDraftRow> = HashMap::new();
        for d in drafts.iter().filter(|d| d.owner_kind == "arc") {
            by_owner.entry(d.owner_id.as_str()).or_insert(d);
        }
        // An arc's rows migrate onto a second axis too — from the bare branch
        // ref to `tugarc/<name>#<tugid>` ([P03]) — and writers reach the new
        // key before every reader does. So index arc rows by their legacy
        // form as well, preferring an id-qualified row when both exist, and
        // probe it when the exact key misses. Without this the maintained
        // draft would vanish from the Changes card for the whole window
        // between the writers moving and the entries following.
        let mut arc_by_legacy: HashMap<&str, &crate::session_ledger::ChangesetDraftRow> =
            HashMap::new();
        for d in drafts.iter().filter(|d| d.owner_kind == "arc") {
            let legacy = tugarc_core::ops::legacy_owner_key(&d.owner_id);
            match arc_by_legacy.entry(legacy) {
                std::collections::hash_map::Entry::Vacant(slot) => {
                    slot.insert(d);
                }
                std::collections::hash_map::Entry::Occupied(mut slot) => {
                    if slot.get().owner_id == legacy && d.owner_id != legacy {
                        slot.insert(d);
                    }
                }
            }
        }
        for entry in &mut arcs {
            if let ChangesetEntry::Arc {
                owner_id,
                rounds,
                worktree_dirty,
                draft,
                stage,
                ..
            } = entry
                && (*rounds > 0 || *worktree_dirty)
            {
                *draft = by_owner
                    .get(owner_id.as_str())
                    .or_else(|| arc_by_legacy.get(tugarc_core::ops::legacy_owner_key(owner_id)))
                    .map(|row| draft_from_row(row));
                // `arc_detail_entries_in` derives its stage without draft
                // visibility; this overlay is the caller that can see one,
                // so it discharges the recompute `derive_stage`'s
                // precedence assigns it — a draft outranks mere activity,
                // and nothing else ([P03]).
                if draft.is_some() && matches!(stage.as_deref(), Some("working") | Some("created"))
                {
                    *stage = Some("draft-ready".to_owned());
                }
            }
        }
    }

    snapshot.changesets.extend(arcs);
}

/// Join a workspace's ledger session rows into a composed snapshot.
///
/// Two effects, both keyed by `session_id`:
///
/// - every **live** session gains an entry — fileless when it owns no dirty
///   files — so the card can list every open session, clean or not;
/// - every session entry with a matching ledger row takes its
///   `display_name` from [`session_row_title`] (the identity grammar:
///   `<name> : <project>:<callsign>`, with the legacy tagless fallbacks
///   name → prompt snippet → id prefix) and its `live` flag from the row's
///   state OR the deck seating board — an open card outranks a demoted row.
///
/// Entries re-sort to (sessions by id, arcs by ref) so injection order
/// never perturbs diff-suppression.
pub(crate) fn apply_session_rows(snapshot: &mut ChangesetSnapshot, rows: &[SessionRow]) {
    let by_id: HashMap<&str, &SessionRow> = rows
        .iter()
        .map(|row| (row.session_id.as_str(), row))
        .collect();

    // Deck seatings fold into liveness here exactly as they do in the owner
    // aggregation: a session seated on an open card reads live to the deck
    // even while its `sessions.state` waits out the startup-demote window.
    let seated = super::deck_seatings::seated_session_ids();
    // Rows group by line ([P01]) the way owners did in the compose: the
    // line's liveness is any segment live-or-seated, and a line already
    // present as an entry must not inject a second entry under another of
    // its segment ids. The line's *face* — the row an entry with no exact
    // id match reads its title from — prefers a live segment.
    let mut line_live: HashMap<&str, bool> = HashMap::new();
    let mut row_of_line: HashMap<&str, &SessionRow> = HashMap::new();
    for row in rows {
        if row.line_id.is_empty() {
            continue;
        }
        let live = row.state == SessionState::Live || seated.contains(&row.session_id);
        *line_live.entry(row.line_id.as_str()).or_insert(false) |= live;
        row_of_line
            .entry(row.line_id.as_str())
            .and_modify(|existing| {
                if live && existing.state != SessionState::Live {
                    *existing = row;
                }
            })
            .or_insert(row);
    }
    let mut present: HashSet<String> = HashSet::new();
    let mut present_lines: HashSet<String> = HashSet::new();
    for entry in &mut snapshot.changesets {
        if let ChangesetEntry::Session {
            owner_id,
            line_id,
            display_name,
            live,
            ..
        } = entry
        {
            present.insert(owner_id.clone());
            if let Some(line) = line_id.as_deref().filter(|l| !l.is_empty()) {
                present_lines.insert(line.to_owned());
            }
            let row = by_id.get(owner_id.as_str()).copied().or_else(|| {
                line_id
                    .as_deref()
                    .and_then(|line| row_of_line.get(line).copied())
            });
            if let Some(row) = row {
                let row_line_live = (!row.line_id.is_empty())
                    .then(|| line_live.get(row.line_id.as_str()).copied())
                    .flatten()
                    .unwrap_or(false);
                *display_name = session_row_title(row);
                *live = row.state == SessionState::Live
                    || seated.contains(row.session_id.as_str())
                    || row_line_live;
                if line_id.is_none() && !row.line_id.is_empty() {
                    *line_id = Some(row.line_id.clone());
                    present_lines.insert(row.line_id.clone());
                }
            }
        }
    }

    for row in rows {
        let live = row.state == SessionState::Live || seated.contains(&row.session_id);
        if !live
            || present.contains(&row.session_id)
            || (!row.line_id.is_empty() && present_lines.contains(&row.line_id))
        {
            continue;
        }
        if !row.line_id.is_empty() {
            present_lines.insert(row.line_id.clone());
        }
        snapshot.changesets.push(ChangesetEntry::Session {
            owner_id: row.session_id.clone(),
            line_id: (!row.line_id.is_empty()).then(|| row.line_id.clone()),
            display_name: session_row_title(row),
            live: true,
            files: Vec::new(),
            draft: None,
        });
    }

    snapshot
        .changesets
        .sort_by(|a, b| entry_sort_key(a).cmp(&entry_sort_key(b)));
}

/// Attach persisted session drafts to live entries still carrying none.
///
/// [`compose_snapshot`] attaches drafts only to entries that own files, and
/// [`apply_session_rows`] injects fileless live sessions after that pass —
/// so a live session whose changes are attributed elsewhere (an arc
/// worktree run) or that has gone clean would read `draft: None` despite a
/// persisted row. A live entry always reads its row back; rows are keyed by
/// the workspace key, the same single-spelling lookup the unattributed
/// bucket uses (Spec S05).
pub(crate) fn attach_live_session_drafts(
    snapshot: &mut ChangesetSnapshot,
    ledger: &crate::session_ledger::SessionLedger,
) {
    let workspace_key = snapshot.workspace_key.clone();
    for entry in &mut snapshot.changesets {
        if let ChangesetEntry::Session {
            owner_id,
            live,
            draft,
            ..
        } = entry
            && *live
            && draft.is_none()
        {
            *draft = ledger
                .changeset_draft("session", owner_id, &workspace_key)
                .ok()
                .flatten()
                .as_ref()
                .map(draft_from_row);
        }
    }
}

/// The hunk-aware read of one contended path ([P12], [P14]), or `None` when
/// there is nothing to refine with — no live spans among the owners, or no
/// readable hunks. The caller falls back to file-level SHARED there, which is
/// the answer this whole pass exists to narrow and must never widen past.
///
/// The hunks come from the **async** diff spelling ([P16] flags), not from
/// `tugchanges_core::file_hunks`: that is `std::process::Command`, and this
/// runs on a tokio runtime thread. Both spellings carry `HUNK_DIFF_FLAGS`, so
/// the ids agree by Spec S06's contract — which is what lets the deck's
/// checkboxes and this verdict speak about the same hunks.
async fn contention_verdict(
    repo_root: &Path,
    path: &str,
    proof_ids: &HashSet<String>,
    dead_ids: &HashSet<String>,
    liveness: RowLiveness<'_>,
    ledger: Option<&SessionLedger>,
    canon: &HashMap<String, String>,
) -> Option<(
    tugchanges_core::ContentionVerdict,
    Vec<tugchanges_core::Hunk>,
)> {
    let ledger = ledger?;
    let canonical_root = CanonicalPath::from_raw(repo_root);
    let spans = ledger
        .file_event_spans_for_paths(canonical_root.as_str(), &[path.to_owned()])
        .unwrap_or_else(|err| {
            crate::ledger_integrity::health::note_error("changes", &err);
            tracing::warn!(path, error = %err, "span read failed; contention stays file-level");
            Vec::new()
        });
    let mut by_session: HashMap<String, Vec<tugchanges_core::Anchor>> = HashMap::new();
    for row in &spans {
        // A span written under an older segment of a line speaks for the
        // line's seat, same as its parent row did in the owner fold ([P01]).
        let owner_id = canon
            .get(&row.tug_session_id)
            .unwrap_or(&row.tug_session_id);
        if !proof_ids.contains(owner_id) {
            continue;
        }
        // The same row-liveness rule the owner buckets applied. A row behind
        // the cut speaks only through the anchors that survived the commit,
        // added below: its other spans are evidence about committed content,
        // and would widen a live owner's claim to the whole file.
        if row.at < liveness.min_live {
            continue;
        }
        by_session
            .entry(owner_id.clone())
            .or_default()
            .push(tugchanges_core::Anchor::from_span(
                &row.span.kind,
                &row.span.anchor,
            ));
    }
    for ((session, _), anchors) in liveness.survivors.into_iter().flatten() {
        let owner_id = canon.get(session).unwrap_or(session);
        if proof_ids.contains(owner_id) {
            by_session
                .entry(owner_id.clone())
                .or_default()
                .extend(anchors.iter().cloned());
        }
    }
    if by_session.is_empty() {
        return None;
    }
    let diff = super::git::fetch_git_diff(repo_root, &[path.to_owned()]).await?;
    let hunks = tugchanges_core::parse_hunks(&diff);
    if hunks.is_empty() {
        return None;
    }
    let owners: Vec<tugchanges_core::OwnerAnchors> = proof_ids
        .iter()
        .map(|id| tugchanges_core::OwnerAnchors {
            session: id.clone(),
            anchors: by_session.get(id.as_str()).cloned().unwrap_or_default(),
            // Dead is the retirement-eligible state, so only an id the owner
            // aggregation positively resolved as not-live reads dead ([P03]).
            live: !dead_ids.contains(id),
        })
        .collect();
    // The strong test a `WholeFile` anchor answers: are the file's bytes still
    // exactly the ones that write produced. Unreadable answers nothing, which
    // widens.
    let current_file_hash = std::fs::read(repo_root.join(path))
        .ok()
        .and_then(|bytes| String::from_utf8(bytes).ok())
        .map(|text| tugchanges_core::content_hash(&text));
    let verdict =
        tugchanges_core::classify_contention(&hunks, &owners, current_file_hash.as_deref());
    Some((verdict, hunks))
}

/// The rows of one path behind its liveness cut whose content survived the
/// commits since, by `(tug_session_id, tool_use_id)`, each with the anchors it
/// kept ([`tugchanges_core::surviving_anchors`]).
type PathSurvivors = HashMap<(String, String), Vec<tugchanges_core::Anchor>>;

/// Which rows of one path are live: those at or after `min_live`, and those
/// behind it that `survivors` holds.
struct RowLiveness<'a> {
    min_live: i64,
    survivors: Option<&'a PathSurvivors>,
}

/// The checkout one compose reads survival in.
#[derive(Clone, Copy)]
struct SurvivalScope<'a> {
    project_dir: &'a Path,
    canonical_root: &'a CanonicalPath,
    repo_root: &'a Path,
    head_oid: Option<&'a str>,
}

/// One proof row behind its path's cut: when it was written and what it
/// recorded having written.
struct RowBehindCut {
    at: i64,
    anchors: Vec<tugchanges_core::Anchor>,
}

/// One path's rows behind its cut, by `(tug_session_id, tool_use_id)`.
type RowsBehindCut = BTreeMap<(String, String), RowBehindCut>;

/// The surviving rows of every path in `behind_cut`, by repo-relative path —
/// the feed's half of the survival rule the sync engine reads through
/// `tugchanges_core`'s `path_survivors`. A path none of whose rows survived
/// is absent.
///
/// One span query covers every path, and each path that has spans behind its
/// cut then costs one `git diff`, run concurrently under the same bound the
/// contention pass uses. Both are remembered between composes
/// ([`survivor_cache`]), so an editing session pays for a path again only when
/// that file or HEAD has moved.
async fn surviving_rows(
    scope: SurvivalScope<'_>,
    ledger: &SessionLedger,
    behind_cut: &BTreeSet<String>,
    live_cuts: &HashMap<String, i64>,
) -> HashMap<String, Arc<PathSurvivors>> {
    if behind_cut.is_empty() {
        return HashMap::new();
    }
    let paths: Vec<String> = behind_cut.iter().cloned().collect();
    let read = |project: &str| {
        ledger
            .file_event_spans_for_paths(project, &paths)
            .unwrap_or_else(|err| {
                crate::ledger_integrity::health::note_error("changes", &err);
                tracing::warn!(project, error = %err, "span read failed; rows behind the cut stay spent");
                Vec::new()
            })
    };
    // The same two buckets the events came from: the session's own project
    // directory, and the repo root when the project is a subdirectory of it.
    let canonical_project = CanonicalPath::from_raw(scope.project_dir);
    let mut spans = read(canonical_project.as_str());
    if scope.canonical_root.as_str() != canonical_project.as_str() {
        spans.extend(read(scope.canonical_root.as_str()));
    }

    let mut by_path: BTreeMap<String, RowsBehindCut> = BTreeMap::new();
    for row in spans {
        let rel = repo_relative(scope.canonical_root, scope.repo_root, &row.file_path);
        let Some(cut) = live_cuts.get(&rel) else {
            continue;
        };
        if row.at >= *cut {
            continue;
        }
        by_path
            .entry(rel)
            .or_default()
            .entry((row.tug_session_id, row.tool_use_id))
            .or_insert_with(|| RowBehindCut {
                at: row.at,
                anchors: Vec::new(),
            })
            .anchors
            .push(tugchanges_core::Anchor::from_span(
                &row.span.kind,
                &row.span.anchor,
            ));
    }

    let work: Vec<(String, RowsBehindCut)> = by_path.into_iter().collect();
    let mut out = HashMap::new();
    for batch in work.chunks(CONTENTION_DIFF_CONCURRENCY) {
        let read = futures::future::join_all(
            batch
                .iter()
                .map(|(rel, rows)| cached_path_survivors(scope, rel, rows)),
        )
        .await;
        for ((rel, _), survivors) in batch.iter().zip(read) {
            if !survivors.is_empty() {
                out.insert(rel.clone(), survivors);
            }
        }
    }
    out
}

/// What a path's survival read was taken against. The answer is a function of
/// HEAD (the diff's base and the history), the working file's bytes (the
/// diff's other side), and the rows judged — so it holds until one of them
/// moves. The file is stood for by its length and modification time, the way
/// git's own index stands for it.
#[derive(Clone, PartialEq, Eq)]
struct SurvivorStamp {
    head_oid: String,
    modified: std::time::SystemTime,
    len: u64,
    rows: usize,
}

/// Survival reads that outlast a compose, keyed `(canonical_project, rel)`.
/// The project, not the repo root, because the rows judged are read from the
/// project's own buckets: a subdirectory project and the repo root above it
/// see different rows of one path, and neither may be handed the other's
/// answer.
/// Growth is one entry per path ever read, as for [`live_cut_cache`].
type SurvivorCache = Mutex<HashMap<(String, String), (SurvivorStamp, Arc<PathSurvivors>)>>;

fn survivor_cache() -> &'static SurvivorCache {
    static CACHE: OnceLock<SurvivorCache> = OnceLock::new();
    CACHE.get_or_init(|| Mutex::new(HashMap::new()))
}

/// [`path_survivors`] through [`survivor_cache`]. An unborn HEAD or a file
/// that cannot be stat'ed has no stamp, and is read every time.
async fn cached_path_survivors(
    scope: SurvivalScope<'_>,
    rel: &str,
    rows: &RowsBehindCut,
) -> Arc<PathSurvivors> {
    let stamp = scope.head_oid.and_then(|head_oid| {
        let meta = std::fs::metadata(scope.repo_root.join(rel)).ok()?;
        Some(SurvivorStamp {
            head_oid: head_oid.to_owned(),
            modified: meta.modified().ok()?,
            len: meta.len(),
            rows: rows.len(),
        })
    });
    let key = (
        CanonicalPath::from_raw(scope.project_dir)
            .as_str()
            .to_owned(),
        rel.to_owned(),
    );
    if let Some(stamp) = &stamp
        && let Some((cached, survivors)) = survivor_cache().lock().get(&key)
        && cached == stamp
    {
        return survivors.clone();
    }
    let survivors = Arc::new(path_survivors(scope, rel, rows).await);
    if let Some(stamp) = stamp {
        survivor_cache()
            .lock()
            .insert(key, (stamp, survivors.clone()));
    }
    survivors
}

/// Judge one path's rows behind its cut against its current hunks.
///
/// The hunks come from the async diff spelling, as [`contention_verdict`]'s
/// do. The path's history is read only when some row places at all: a file's
/// long tail of spent rows describes content already in HEAD, places nowhere,
/// and stops at the diff. A diff or a history that cannot be read proves no
/// row survived.
async fn path_survivors(
    scope: SurvivalScope<'_>,
    rel: &str,
    rows: &RowsBehindCut,
) -> PathSurvivors {
    let Some(diff) = super::git::fetch_git_diff(scope.repo_root, &[rel.to_owned()]).await else {
        return PathSurvivors::new();
    };
    let hunks = tugchanges_core::parse_hunks(&diff);
    if hunks.is_empty() {
        return PathSurvivors::new();
    }
    let file_hash = std::fs::read(scope.repo_root.join(rel))
        .ok()
        .and_then(|bytes| String::from_utf8(bytes).ok())
        .map(|text| tugchanges_core::content_hash(&text));

    let nothing = tugchanges_core::CommittedAdded::default();
    let placing: Vec<(&(String, String), &RowBehindCut)> = rows
        .iter()
        .filter(|(_, row)| {
            !tugchanges_core::surviving_anchors(
                &row.anchors,
                &hunks,
                file_hash.as_deref(),
                &nothing,
            )
            .is_empty()
        })
        .collect();
    let Some(oldest) = placing.iter().map(|(_, row)| row.at).min() else {
        return PathSurvivors::new();
    };
    let Some(history) = cached_path_history(scope, rel, oldest).await else {
        return PathSurvivors::new();
    };

    let mut survivors = PathSurvivors::new();
    for (key, row) in placing {
        let anchors = tugchanges_core::surviving_anchors(
            &row.anchors,
            &hunks,
            file_hash.as_deref(),
            &history.added_since(row.at),
        );
        if !anchors.is_empty() {
            survivors.insert(key.clone(), anchors);
        }
    }
    survivors
}

/// What the commits to a path added, kept between composes: keyed
/// `(canonical_root, rel)` → `(head_oid, since_ms, history)`. A history can
/// only change when HEAD moves, and one read from an earlier time answers for
/// every row after it, so a hit needs the same oid and a window at least as
/// wide.
type PathHistoryCache =
    Mutex<HashMap<(String, String), (String, i64, Arc<tugchanges_core::PathHistory>)>>;

fn path_history_cache() -> &'static PathHistoryCache {
    static CACHE: OnceLock<PathHistoryCache> = OnceLock::new();
    CACHE.get_or_init(|| Mutex::new(HashMap::new()))
}

/// The history of `rel` since `since_ms`, through [`path_history_cache`] when
/// HEAD is known. `None` when git could not read it.
async fn cached_path_history(
    scope: SurvivalScope<'_>,
    rel: &str,
    since_ms: i64,
) -> Option<Arc<tugchanges_core::PathHistory>> {
    let key = (scope.canonical_root.as_str().to_owned(), rel.to_owned());
    if let Some(head_oid) = scope.head_oid
        && let Some((oid, since, history)) = path_history_cache().lock().get(&key)
        && oid == head_oid
        && *since <= since_ms
    {
        return Some(history.clone());
    }
    // The async spelling of `tugchanges_core::path_history`: the same
    // arguments, the same parse, and `git_stdout`'s `GIT_DIFF_OPTS` scrub.
    let args = tugchanges_core::path_history_args(rel, since_ms);
    let refs: Vec<&str> = args.iter().map(String::as_str).collect();
    let history = Arc::new(tugchanges_core::PathHistory::parse(
        &git_stdout(scope.repo_root, &refs).await?,
    ));
    if let Some(head_oid) = scope.head_oid {
        path_history_cache()
            .lock()
            .insert(key, (head_oid.to_owned(), since_ms, history.clone()));
    }
    Some(history)
}

/// Deterministic entry order: sessions (by id) before arcs (by ref).
fn entry_sort_key(entry: &ChangesetEntry) -> (u8, &str) {
    match entry {
        ChangesetEntry::Session { owner_id, .. } => (0, owner_id.as_str()),
        ChangesetEntry::Arc { owner_id, .. } => (1, owner_id.as_str()),
    }
}

/// Session row title: the user's `/rename` name when set, else the
/// session's callsign `tag`, else a one-line snippet of the last user
/// prompt, else the first 8 chars of the session id.
///
/// Only a **user-set** name outranks the callsign — an auto `aiTitle`
/// (`name_user_set = false`) does not front, so a tagged session reads as
/// its callsign rather than as a machine-written title.
fn session_row_title(row: &SessionRow) -> String {
    // The identity grammar (Spec S05, amended): a tagged row is
    // `<project>:<callsign>`, led by ` : ` and the user's name when one
    // exists. The project leaf is how a reader places a session among
    // sessions from many projects; a row with no project degrades to the
    // bare callsign.
    if let Some(tag) = &row.tag {
        let tag = tag.trim();
        if !tag.is_empty() {
            let leaf = project_leaf_name(&row.project_dir);
            let line = tugcore::session_finder::join_session_pair(&leaf, tag);
            if row.name_user_set {
                if let Some(name) = &row.name {
                    let name = name.trim();
                    if !name.is_empty() {
                        return format!("{name} : {line}");
                    }
                }
            }
            return line;
        }
    }
    if row.name_user_set {
        if let Some(name) = &row.name {
            let trimmed = name.trim();
            if !trimmed.is_empty() {
                return trimmed.to_owned();
            }
        }
    }
    if let Some(prompt) = &row.last_user_prompt {
        let snippet = snippet_for_display(prompt, 64);
        if !snippet.is_empty() {
            return snippet;
        }
    }
    row.session_id.chars().take(8).collect()
}

/// The trailing path component of a project dir — the project's leaf-name
/// identity, mirroring the deck's `projectLeafName`. Trailing slashes are
/// ignored; an empty or slash-only dir yields the trimmed input.
fn project_leaf_name(dir: &str) -> String {
    let trimmed = dir.trim_end_matches('/');
    let leaf = trimmed.rsplit('/').next().unwrap_or("");
    if leaf.is_empty() {
        trimmed.to_owned()
    } else {
        leaf.to_owned()
    }
}

/// Collapse whitespace runs to single spaces and truncate to `max` chars
/// with an ellipsis — mirrors the picker's `truncateForDisplay`.
fn snippet_for_display(s: &str, max: usize) -> String {
    let flat = s.split_whitespace().collect::<Vec<_>>().join(" ");
    let mut chars = flat.chars();
    let head: String = chars.by_ref().take(max).collect();
    if chars.next().is_some() {
        format!("{head}…")
    } else {
        head
    }
}

/// Owner display name, on the same identity grammar as [`session_row_title`]:
/// `<name> : <project>:<callsign>` for a named tagged row,
/// `<project>:<callsign>` for a bare one, else the user-set `name`, else the
/// first 8 chars of the session id.
///
/// The id hash stays the exact `id[..8]` form for a tagless legacy row —
/// the client's hash-equality sniff still recognizes it.
fn session_display_name(pfe: &ProjectFileEvent) -> String {
    if let Some(tag) = &pfe.owner_tag {
        if !tag.is_empty() {
            let leaf = project_leaf_name(&pfe.event.project_dir);
            let line = tugcore::session_finder::join_session_pair(&leaf, tag);
            if pfe.owner_name_user_set {
                if let Some(name) = &pfe.owner_name {
                    if !name.is_empty() {
                        return format!("{name} : {line}");
                    }
                }
            }
            return line;
        }
    }
    if pfe.owner_name_user_set {
        if let Some(name) = &pfe.owner_name {
            if !name.is_empty() {
                return name.clone();
            }
        }
    }
    let id = &pfe.event.tug_session_id;
    id.chars().take(8).collect()
}

/// Project a persisted draft row onto its wire shape (Spec S10).
pub(crate) fn draft_from_row(row: &crate::session_ledger::ChangesetDraftRow) -> ChangesetDraft {
    ChangesetDraft {
        fingerprint: row.fingerprint.clone(),
        message: row.message.clone(),
        updated_at: row.updated_at,
        edited: row.edited,
        // The selection projects opaquely — every key the client wrote comes
        // back, including ones no Rust type names. A selection that fails to
        // parse (hand-mangled row) reads as no overrides rather than
        // poisoning the snapshot.
        selection: row
            .selection
            .as_deref()
            .and_then(|s| serde_json::from_str::<serde_json::Value>(s).ok()),
    }
}

/// Canonical project dirs whose legacy `file_events` rows have already been
/// backfilled this process — the once-per-project guard for the opportunistic
/// lazy backfill in [`compose_snapshot`].
fn backfill_marker() -> &'static Mutex<HashSet<String>> {
    static MARKER: OnceLock<Mutex<HashSet<String>>> = OnceLock::new();
    MARKER.get_or_init(|| Mutex::new(HashSet::new()))
}

/// Project a recorded `file_path` to the repo-relative key `git status`
/// speaks, reconciling every storage form ([#l01-bridge-cases]):
///
/// - **Already relative** (new capture-time rows) — returned unchanged.
/// - **Absolute** (legacy rows) — both `repo_root` and `file_path` are routed
///   through the canonical gateway and stripped, so a firmlink/synthetic
///   spelling of the repo root collapses to the file's space before the strip.
/// - **Residual mismatch** — walk `file_path`'s ancestors for one that is the
///   same live directory as `repo_root` (`same_file`) and strip that; failing
///   all of it, return the input (falls to unattributed, never a wrong match).
///
/// The canonical root is passed in rather than derived: it is the same for
/// every row of a compose, and resolving it takes a global memo lock.
fn repo_relative(canonical_root: &CanonicalPath, repo_root: &Path, file_path: &str) -> String {
    // New capture-time rows are already repo-relative.
    if !file_path.starts_with('/') {
        return file_path.to_owned();
    }

    // Legacy absolute row: canonicalize both sides, then strip. The firmlink
    // split (repo_root and file_path spelled differently) collapses here.
    let canonical_file = CanonicalPath::from_raw(Path::new(file_path));
    if let Ok(rel) = canonical_file
        .as_path()
        .strip_prefix(canonical_root.as_path())
    {
        return rel.to_string_lossy().into_owned();
    }

    // Residual mismatch: find the ancestor of `file_path` that is the same live
    // directory as `repo_root` by `(dev, ino)`, then strip lexically.
    let file = Path::new(file_path);
    for ancestor in file.ancestors() {
        if same_file(ancestor, repo_root) {
            if let Ok(rel) = file.strip_prefix(ancestor) {
                return rel.to_string_lossy().into_owned();
            }
        }
    }
    file_path.to_owned()
}

/// Liveness cuts that survive between composes, keyed `(canonical_root, rel)`
/// → `(head_oid, cut_ms)`. The cut is derived from the last commit that touched
/// the path, so it can only change when a commit lands — which moves HEAD.
/// Holding the oid alongside the value makes that the invalidation: any commit,
/// merge, or reset mismatches and re-derives. Between commits an editing
/// session recomputes far more often than it commits, and every one of those
/// recomputes was re-running `git log` per dirty path.
///
/// Growth is one entry per path *ever* dirtied in this process's lifetime —
/// bounded in practice by the repo's file count.
type LiveCutCache = Mutex<HashMap<(String, String), (String, i64)>>;

fn live_cut_cache() -> &'static LiveCutCache {
    static CACHE: OnceLock<LiveCutCache> = OnceLock::new();
    CACHE.get_or_init(|| Mutex::new(HashMap::new()))
}

/// The liveness cut for `rel`, through [`live_cut_cache`] when `head_oid` is
/// known. `None` (an unborn or unreadable HEAD) bypasses the cache entirely —
/// never wrong, just uncached.
async fn cached_min_live_at_ms(
    canonical_root: &CanonicalPath,
    repo_root: &Path,
    rel: &str,
    head_oid: Option<&str>,
) -> i64 {
    let Some(head_oid) = head_oid else {
        return min_live_at_ms(repo_root, rel).await;
    };
    let key = (canonical_root.as_str().to_owned(), rel.to_owned());
    if let Some((oid, cut)) = live_cut_cache().lock().get(&key)
        && oid == head_oid
    {
        return *cut;
    }
    let cut = min_live_at_ms(repo_root, rel).await;
    live_cut_cache()
        .lock()
        .insert(key, (head_oid.to_owned(), cut));
    cut
}

/// The row-liveness cut for `rel` (epoch ms): a ledger row with
/// `at >= min_live_at_ms` is live outright, and a proof row behind it is live
/// only if its content survived the commits since ([`surviving_rows`]) — a
/// commit spends what it absorbed, not every row on the path. Derived from
/// the last commit that touched the path (`git log -1 --format=%ct --
/// <rel>`), the whole commit second placed behind the cut, so a row written
/// in a commit's own second has to show it survived; one that cannot leaves
/// the file unattributed — visible, never falsely claimed. A path with no
/// commit history (a new/untracked file) returns 0: nothing was ever
/// absorbed, every row is live. Mirrors tugchanges-core's rule of the same
/// name ([D112]).
async fn min_live_at_ms(repo_root: &Path, rel: &str) -> i64 {
    match git_stdout(repo_root, &["log", "-1", "--format=%ct", "--", rel]).await {
        Some(out) => match out.trim().parse::<i64>() {
            Ok(commit_secs) => (commit_secs + 1) * 1000,
            Err(_) => 0,
        },
        None => 0,
    }
}

/// One `base...branch` name-status row as a changeset file row.
///
/// The letter is the whole status for every case but a rename or copy, where
/// git appends a similarity score (`R100`); the entry carries the letter.
fn arc_file_row(file: tugarc_core::ArcDetailFile) -> ChangesetFile {
    let letter = file.status.chars().next().unwrap_or('M');
    let op = match letter {
        'A' => "created",
        'D' => "deleted",
        'R' => "renamed",
        _ => "modified",
    };
    ChangesetFile {
        path: file.path,
        git_status: letter.to_string(),
        op: op.to_owned(),
        origin: "arc".to_owned(),
        shared: false,
        last_touched: 0,
        own_hunks: Vec::new(),
        contested_hunks: Vec::new(),
        shared_with: Vec::new(),
        added: file.added,
        deleted: file.deleted,
    }
}

/// What an arc's recorded plan says about itself: its review state and its
/// ledger, from **one** parse.
///
/// Both readings come from the same document and the same read, so they are
/// taken together rather than by two functions that could be given two
/// different paths, or run against two different bytes on either side of a
/// write. An arc whose fraction says `2/5` and whose step list holds six rows
/// is the failure this shape removes.
///
/// `worktree_abs` is the arc worktree's absolute path as
/// `arc_detail_entries_in` resolved it, and `plan_path` is relative to that
/// worktree. **Nothing else joins in** — composing from the caller's repo root
/// would be the bug the absolute path exists to remove, and because every
/// failure here is silent, that bug would not raise: it would show up as a mark
/// that never appears.
///
/// Every failure path is `(None, empty)` deliberately ([P03]): a plan that
/// cannot be read has not been shown to be stale and has not been shown to have
/// no steps, and an unreadable plan is a normal state rather than an incident.
fn arc_plan_reading(abs: &Path) -> (Option<String>, Vec<ArcStep>, bool) {
    let Ok(source) = std::fs::read_to_string(abs)
        .inspect_err(|e| tracing::debug!(path = %abs.display(), error = %e, "arc plan unreadable"))
    else {
        return (None, Vec::new(), false);
    };
    let Ok(doc) = tugtool_core::plan::parse(&source) else {
        return (None, Vec::new(), false);
    };
    // The ledger, not the step headings: the ledger is what the step verbs
    // rewrite, so it is the only half of the document that moves as a run
    // walks — and `step_current` is counted against it too.
    let steps = doc
        .ledger_rows
        .iter()
        .map(|row| ArcStep {
            title: row.title.clone(),
            status: row.status.clone(),
        })
        .collect();
    let review = tugtool_core::plan::review_state(&doc, &source)
        .as_str()
        .to_string();
    (Some(review), steps, tugtool_core::plan::is_task_list(&doc))
}

/// The document whose ledger an arc's steps live in: its plan when it has one,
/// the `/arc` door's task list otherwise.
///
/// The same precedence `tugarc_core::ledger_file` applies on disk, read here
/// off the documents the walk already stat'd rather than by touching the
/// filesystem a second time.
fn ledger_document(documents: &tugarc_core::ArcDocuments) -> Option<&str> {
    documents.plan.as_deref().or(documents.tasks.as_deref())
}

/// Derive one arc entry per `refs/heads/tugarc/` branch.
///
/// The composition lives in `tugarc_core::arc_detail_entries_in` — the same
/// code `tugtool arc list|status` reads — so the CLI and the Changes card can
/// no longer disagree about an arc's base, worktree, or round count. This maps
/// that shared detail onto the wire type and adds the one thing only tugcast
/// knows: which live session is mated to each arc ([P08]).
///
/// tugarc-core is synchronous (git subprocesses), so the whole walk runs on
/// the blocking pool in one hop — the same discipline `do_changeset_join`
/// uses. `bound_session` comes from **one** ledger query for the repo, fanned
/// out across entries; never a query per arc.
/// Whether this compose must hide `repo_root`'s arcs: an app-test instance
/// composing the checkout under test.
///
/// The `--source-tree` bootstrap makes the checkout a workspace in every
/// instance, so without this an app-test's aggregate would list whatever arcs
/// the *developer* has out — and any assertion about the arc population (a
/// picker's rows, the Unbound section's presence) would be an assertion about
/// whoever runs the suite. An arc is for doing the work, not for running a
/// test: every fixture arc lives in a scratch repository, so the checkout's
/// arc entries are noise here by construction. Session entries are untouched
/// — the changes-attribution tests really do compose the checkout's dirt.
fn arcs_hidden_for(repo_root: &Path) -> bool {
    let is_apptest =
        tugcore::instance::instance_id().is_some_and(|id| tugcore::ports::is_apptest_id(&id));
    if !is_apptest {
        return false;
    }
    // The app-test recipe always pins the universe to the checkout it runs
    // from, so "is this the checkout?" has one spelling.
    let Ok(universe) = std::env::var(tugtool_core::REPO_UNIVERSE_ENV) else {
        return false;
    };
    if universe.trim().is_empty() {
        return false;
    }
    // `watch_path`, not `canonicalize`: the two must converge across macOS
    // firmlinks (`/u/...` vs `/System/Volumes/Data/...`), which canonicalize
    // alone does not resolve — the same reason the workspace registry keys
    // entries through PathResolver.
    let universe = crate::path_resolver::PathResolver::new(PathBuf::from(universe.trim()))
        .watch_path()
        .to_path_buf();
    let root = crate::path_resolver::PathResolver::new(repo_root.to_path_buf())
        .watch_path()
        .to_path_buf();
    root == universe
}

/// The engine's quiet re-stamp fact as the wire's, or `None` when it has
/// nothing to say.
fn wire_restamp(
    fact: crate::feeds::base_motion::QuietFact,
) -> Option<tugcast_core::types::ArcRestamp> {
    let stamp = |at: std::time::SystemTime| chrono::DateTime::<chrono::Utc>::from(at).to_rfc3339();
    let run = fact.running.as_ref();
    // A wait speaks only while nothing runs; a run that starts takes it over.
    let wait = fact.waiting.as_ref().filter(|_| run.is_none());
    let trigger = run
        .map(|run| &run.trigger)
        .or(wait.map(|wait| &wait.trigger));
    let restamp = tugcast_core::types::ArcRestamp {
        running_since: run.map(|run| stamp(run.since)),
        deadline: run.map(|run| stamp(run.deadline)),
        seated_why: fact.seated_why,
        run_id: run
            .map(|run| run.run_id.clone())
            .or(wait.map(|wait| wait.run_id.clone())),
        phase: run
            .map(|run| run.phase.as_str().to_string())
            .or(wait.map(|_| "waiting".to_string())),
        waiting: wait.map(|wait| wait.why.clone()),
        waiting_since: wait.map(|wait| stamp(wait.since)),
        trigger: trigger.map(|trigger| tugcast_core::types::ArcRestampTrigger {
            sha: trigger.sha.clone(),
            subject: trigger.subject.clone(),
            arc: trigger.arc.clone(),
        }),
        surfaces: run
            .map(|run| {
                run.surfaces
                    .iter()
                    .map(|row| tugcast_core::types::ArcRestampSurface {
                        name: row.name.clone(),
                        status: row.status.to_string(),
                        passed: row.passed,
                        total: row.total,
                        unit: row.unit.map(str::to_string),
                        reused: row.reused,
                        ms: row.ms,
                        started_at: row.started.map(stamp),
                        title: row.title.clone(),
                        message: row.message.clone(),
                    })
                    .collect()
            })
            .unwrap_or_default(),
        last_run_id: fact.last.as_ref().map(|last| last.run_id.clone()),
    };
    (restamp != tugcast_core::types::ArcRestamp::default()).then_some(restamp)
}

/// The engine's timeline as the wire's, with the project's typical audit and
/// its learned history riding beside it — the same for every arc, carried on
/// each so a face that holds one arc needs nothing else.
fn wire_timeline(
    timeline: tugarc_core::timeline::ArcTimeline,
    typical_audit_ms: Option<u64>,
    history: &tugarc_core::timeline::ArcHistory,
) -> tugcast_core::types::ArcTimeline {
    use tugarc_core::timeline::{MarkKind, StepEnd};
    use tugcast_core::types as wire;
    wire::ArcTimeline {
        stages: timeline
            .stages
            .into_iter()
            .map(|s| wire::ArcTimelineStage {
                stage: s.stage,
                at_ms: s.at_ms,
                model: s.model,
            })
            .collect(),
        steps: timeline
            .steps
            .into_iter()
            .map(|s| wire::ArcTimelineStep {
                n: s.n,
                total: s.total,
                title: s.title,
                spans: s
                    .spans
                    .into_iter()
                    .map(|span| wire::ArcTimelineSpan {
                        start_ms: span.start_ms,
                        end_ms: span.end_ms,
                    })
                    .collect(),
                end: s.end.map(|end| {
                    match end {
                        StepEnd::Done => "done",
                        StepEnd::Withdrawn => "withdrawn",
                        StepEnd::Reset => "reset",
                    }
                    .to_owned()
                }),
                commit: s.commit,
            })
            .collect(),
        marks: timeline
            .marks
            .into_iter()
            .map(|m| wire::ArcTimelineMark {
                kind: match m.kind {
                    MarkKind::Compact => "compact",
                    MarkKind::Stop => "stop",
                    MarkKind::Resume => "resume",
                }
                .to_owned(),
                at_ms: m.at_ms,
                note: m.note,
            })
            .collect(),
        run_through: timeline.run_through,
        done_at_ms: timeline.done_at_ms,
        typical_audit_ms,
        history: wire_history(history),
    }
}

/// The engine's history as the wire's, or `None` when it has learned nothing.
fn wire_history(
    history: &tugarc_core::timeline::ArcHistory,
) -> Option<tugcast_core::types::ArcTimelineHistory> {
    use tugcast_core::types as wire;
    let wired = wire::ArcTimelineHistory {
        mean_step_ms: history.mean_step_ms,
        left_curve: history
            .left_curve
            .iter()
            .map(|p| wire::ArcTimelineCurvePoint {
                at: p.at,
                left: p.left,
            })
            .collect(),
        spread: history
            .spread
            .iter()
            .map(|b| wire::ArcTimelineSpreadBand {
                done: b.done,
                lo: b.lo,
                hi: b.hi,
            })
            .collect(),
        audit_fit: history.audit_fit.map(|f| wire::ArcTimelineAuditFit {
            a: f.a,
            b: f.b,
            n: f.n,
        }),
    };
    (wired != wire::ArcTimelineHistory::default()).then_some(wired)
}

/// The engine's `ArcDocuments` as the wire's — the same seven fields, one
/// crate boundary apart.
fn arc_documents(documents: tugarc_core::ArcDocuments) -> tugcast_core::types::ArcDocuments {
    tugcast_core::types::ArcDocuments {
        brief: documents.brief,
        brief_title: documents.brief_title,
        plan: documents.plan,
        plan_title: documents.plan_title,
        tasks: documents.tasks,
        tasks_title: documents.tasks_title,
        sketch_text: documents.sketch_text,
    }
}

/// The arcs that exist only as documents — a `.tug/arcs/<name>/` with no
/// `tugarc/<name>` branch ([P04]).
///
/// This is what makes the planning phase visible as in-flight rather than the
/// arc appearing only once a branch is cut. A name with a branch is left to
/// `arc_entries`, so an arc is one row before and after `create` rather than
/// two.
pub(crate) async fn document_arc_entries(
    project_dir: &Path,
    ledger: Option<&crate::session_ledger::SessionLedger>,
) -> Vec<DocumentArcEntry> {
    let Some(root) = repo_root_for(project_dir).await else {
        return Vec::new();
    };
    // The same argument `arc_entries` makes: an app-test's aggregate must not
    // list the arcs the developer happens to be carrying in the checkout
    // under test.
    if arcs_hidden_for(&root) {
        return Vec::new();
    }
    let bound_by_arc = ledger
        .and_then(|l| l.bound_session_by_arc().ok())
        .unwrap_or_default();

    tokio::task::spawn_blocking(move || document_arc_entries_in(&root, &bound_by_arc))
        .await
        .unwrap_or_default()
}

/// The synchronous body of [`document_arc_entries`], split out so the scan is
/// testable without a runtime hop.
fn document_arc_entries_in(
    root: &Path,
    bound_by_arc: &std::collections::HashMap<String, String>,
) -> Vec<DocumentArcEntry> {
    // Every arc-named directory, not only the ones holding a document: the
    // door's first act binds the session to a directory it has just made and
    // not yet written into, and a session bound to an arc the aggregate does
    // not list is a session whose card reads TASKS over a door in progress.
    // An empty directory nobody is bound to is still nothing — litter from an
    // abandoned door — and is dropped below exactly as before.
    tugarc_core::ops::document_arc_dirs(root)
        .into_iter()
        .filter(|name| !tugarc_core::ops::branch_exists(root, &format!("tugarc/{name}")))
        // And the arc's own end, which the branch check cannot see: a discard
        // tears the branch and worktree down but keeps the documents, so a
        // discarded arc passes the check above and draws a row reading
        // "Briefed" — the reading a brand-new arc gets. The arc log says
        // outright that the generation ended, and `arc_has_ended` is the read
        // that reports it; `read_arc` below deliberately cannot, since its
        // generation reset empties the record at the same terminal line. The
        // documents are untouched, so `arc run <name>` still reopens on them.
        .filter(|name| !tugarc_core::arc_has_ended(&Paths::from_env(), root, name))
        .filter_map(|name| {
            let documents = tugarc_core::ArcDocuments::read(root, &name);
            let owner_id = tugarc_core::ops::arc_owner_key(root, &name);
            let bound_session = bound_by_arc.get(&owner_id).cloned();
            if documents.is_empty() && bound_session.is_none() {
                return None;
            }
            let (review, steps, task_list) = ledger_document(&documents)
                .map(|plan| arc_plan_reading(Path::new(plan)))
                .unwrap_or((None, Vec::new(), false));
            // The arc record, read once: the run state below and the recorded
            // kind are two facts off the same read, exactly as the live arc's
            // composition takes them. The kind is what the branchless row was
            // missing, and it is the row every plain arc starts on.
            let record = tugarc_core::read_arc(&Paths::from_env(), root, &name);
            // Read before the literal moves `bound_session` into its own
            // field. The board's key is that seat ([P02]) — nothing is threaded
            // in — and an unbound arc composes `None`, which is right: nobody
            // can be waiting on a seat that does not exist.
            let waiting = bound_session
                .as_deref()
                .and_then(crate::feeds::arc_runner::waiting_for)
                .map(|fact| fact.sentence());
            Some(DocumentArcEntry {
                bound_session,
                owner_id,
                task_list,
                step_total: steps.len() as u32,
                // The *closed* count: a withdrawn step is over, and the
                // fraction and the ticks on screen have to agree about how
                // many of a plan's steps are behind it.
                steps_done: steps
                    .iter()
                    .filter(|s| s.status == "done" || s.status == "withdrawn")
                    .count() as u32,
                steps_begun: steps.iter().filter(|s| s.status != "pending").count() as u32,
                review,
                arc_kind: record
                    .as_ref()
                    .and_then(|r| r.kind)
                    .map(|k| k.as_str().to_owned()),
                arc: record.map(|record| tugcast_core::types::ArcRunState {
                    stage: record.current_stage().map(|s| s.as_str().to_owned()),
                    stopped: record.stopped.as_ref().map(|(_, why)| why.clone()),
                    stopped_stage: record
                        .stopped
                        .as_ref()
                        .map(|(stage, _)| stage.as_str().to_owned()),
                    stopped_why: record.stopped.as_ref().and_then(|(_, why)| {
                        tugarc_core::arc::ArcStopReason::parse(why).map(|r| r.sentence().to_owned())
                    }),
                    done: record.done,
                    note: record.notes.last().cloned(),
                    question: record.pending_question().map(str::to_owned),
                    waiting,
                }),
                documents: arc_documents(documents),
                display_name: name,
            })
        })
        .collect()
}

/// The bound card's callsign per arc owner key, for every arc `bound_by_arc`
/// binds: the one read both the arc rows and the cycle entries name a card by,
/// so the two cannot disagree about which card an arc is on.
fn callsigns_by_arc(
    ledger: Option<&crate::session_ledger::SessionLedger>,
    bound_by_arc: &HashMap<String, String>,
) -> HashMap<String, String> {
    bound_by_arc
        .iter()
        .filter_map(|(arc_id, session)| {
            let row = ledger?.get(session).ok().flatten()?;
            Some((arc_id.clone(), row.tag?))
        })
        .collect()
}

/// The repository's cycles as the aggregate sends them: the open ones, and
/// apart from them the most recent closed ones.
#[derive(Debug, Default)]
pub(crate) struct CycleLists {
    /// Every open cycle, most recently changed first.
    pub open: Vec<CycleWire>,
    /// The closed cycles holding at least one entry, newest closed first,
    /// the first [`MAX_WIRE_CLOSED_CYCLES`] of them.
    pub closed: Vec<CycleWire>,
    /// How many closed cycles the cap left out of `closed`.
    pub closed_more: u32,
    /// The newest arc each open line landed here, one per line.
    pub landed: Vec<LandedArcWire>,
    /// The checkout's own open spikes and checklists, on no cycle.
    pub spikes: Vec<SpikeWire>,
    pub checklists: Vec<ChecklistWire>,
}

/// How many closed cycles a project sends whole. The surface that lists
/// them ends its list in a line naming how many more there are.
const MAX_WIRE_CLOSED_CYCLES: usize = 20;

/// The repository's open cycles, most recently changed first, each entry's
/// state derived from the arc log the arc rows beside them read, and beside
/// them its most recent closed cycles.
///
/// A closed cycle — every entry landed or dropped, no sketch pending — is
/// left out of the open list here, at the one place every surface gets its
/// cycles from, so none of them filters and a cycle leaves them all in the
/// frame its last entry settles. Closed is derived in the same read, so an
/// undone join or an entry added to the cycle brings it back with no
/// gesture. The closed list is apart, so only a surface that asks for it
/// meets a closed cycle; a closed record holding no entry, which the keeper
/// emptied by moving its work, is in neither.
///
/// A shelved cycle is open, so it is here, carrying when it was shelved:
/// the surfaces leave it out of their trays and list it apart.
///
/// Composed by the project that composes the repository's arcs, and hidden
/// exactly when they are: an app-test's aggregate lists no cycle the
/// developer is carrying in the checkout under test.
pub(crate) async fn cycle_entries(
    project_dir: &Path,
    ledger: Option<&crate::session_ledger::SessionLedger>,
) -> CycleLists {
    let Some(root) = repo_root_for(project_dir).await else {
        return CycleLists::default();
    };
    if arcs_hidden_for(&root) {
        return CycleLists::default();
    }
    let bound_by_arc = ledger
        .and_then(|l| l.bound_session_by_arc().ok())
        .unwrap_or_default();
    let callsign_by_arc = callsigns_by_arc(ledger, &bound_by_arc);
    // What the open lines wear, and the record of what the open cycles wear,
    // which this projection reads and replaces for its own checkout.
    let line_emblems = ledger
        .and_then(|l| l.open_line_emblems().ok())
        .unwrap_or_default();
    let book = ledger.map(|l| l.cycle_emblems());
    let open_lines = ledger
        .and_then(|l| l.open_public_lines().ok())
        .unwrap_or_default();
    let mut lists = tokio::task::spawn_blocking(move || {
        let paths = Paths::from_env();
        let mut lists = cycle_lists_in(&paths, &root, &bound_by_arc, &callsign_by_arc);
        if let Some(book) = book {
            give_cycle_emblems(
                &paths,
                &root,
                &mut lists.open,
                &line_emblems,
                &mut book.lock(),
            );
        }
        lists.landed = landed_arcs_in(&paths, &root, &open_lines);
        lists
    })
    .await
    .unwrap_or_default();
    mark_briefing(ledger, &mut lists.open);
    let on_cycles = (lists.open.iter_mut().chain(&mut lists.closed))
        .flat_map(|c| c.entries.iter_mut())
        .filter_map(|e| e.spike.as_mut());
    mark_running(ledger, on_cycles.chain(&mut lists.spikes));
    name_public_sessions(ledger, &mut lists.open);
    name_public_sessions(ledger, &mut lists.closed);
    lists
}

/// Keep each stub's taken-up session only while its line is
/// live, as its live segment and wearing its callsign; drop it otherwise, so
/// a session closed mid-brief leaves the entry offered to be briefed again.
/// With no ledger nothing can be judged live, and every mark goes.
fn mark_briefing(ledger: Option<&crate::session_ledger::SessionLedger>, cycles: &mut [CycleWire]) {
    for stub in cycles
        .iter_mut()
        .flat_map(|c| c.entries.iter_mut())
        .filter_map(|e| e.stub.as_mut())
    {
        let Some(session) = stub.taken_by.take() else {
            continue;
        };
        let Some(ledger) = ledger else { continue };
        let Some(live) = ledger.live_segment_of(&session).ok().flatten() else {
            continue;
        };
        stub.taken_callsign = ledger.get(&live).ok().flatten().and_then(|row| row.tag);
        stub.taken_by = Some(live);
    }
}

/// Name the session that took each spike up, and say whether it is live. One
/// that is private, or that the ledger holds no row for, is named nowhere, by
/// the rule of [`name_public_sessions`].
fn mark_running<'a>(
    ledger: Option<&crate::session_ledger::SessionLedger>,
    spikes: impl Iterator<Item = &'a mut SpikeWire>,
) {
    for spike in spikes {
        let at = spike.taken_at.take();
        let Some(session) = spike.taken_by.take() else {
            continue;
        };
        let Some((ledger, line)) = ledger.and_then(|l| Some((l, l.public_line_of(&session)?)))
        else {
            continue;
        };
        let live = ledger.live_segment_of(&session).ok().flatten();
        spike.taken_live = live.is_some();
        spike.taken_callsign = line.tag;
        spike.taken_line = Some(line.line_id);
        spike.taken_at = at;
        spike.taken_by = Some(live.unwrap_or(session));
    }
}

/// Leave on each entry only the sessions it may name: those that worked a
/// landed arc, one per line of work, and the one that queued it.
///
/// A session's privacy is asked now, not when the record was written, so one
/// made private since is named no more. One this ledger holds no row for is
/// left out too: its privacy is unknown, and unknown counts as private, which
/// is the work log's rule. With no ledger nothing is known, so nothing is
/// named.
fn name_public_sessions(
    ledger: Option<&crate::session_ledger::SessionLedger>,
    cycles: &mut [CycleWire],
) {
    // One session states a whole run and works many arcs of it, so each is
    // asked of the ledger once.
    let mut asked: HashMap<String, Option<crate::session_ledger::PublicLine>> = HashMap::new();
    let mut line_of = |session: &str| {
        asked
            .entry(session.to_owned())
            .or_insert_with(|| ledger.and_then(|l| l.public_line_of(session)))
            .clone()
    };
    for entry in cycles.iter_mut().flat_map(|c| c.entries.iter_mut()) {
        let mut worked: Vec<(String, CycleWorkedByWire)> = Vec::new();
        for stage in std::mem::take(&mut entry.worked_by) {
            let Some(line) = line_of(&stage.session_id) else {
                continue;
            };
            match worked.iter_mut().find(|(id, _)| *id == line.line_id) {
                // A later stage of a line already named: the line is listed
                // once, by where it got to.
                Some((_, by)) => by.session_id = stage.session_id,
                None => worked.push((
                    line.line_id,
                    CycleWorkedByWire {
                        callsign: line.tag,
                        ..stage
                    },
                )),
            }
        }
        entry.worked_by = worked.into_iter().map(|(_, by)| by).collect();
        entry.stated_by = entry
            .stated_by
            .take()
            .filter(|by| line_of(&by.session).is_some());
    }
}

/// The newest arc each of `open_lines` landed in this checkout, by the arc
/// log: what a session's title goes on saying once its arc has joined.
/// `open_lines` maps the ids of the open public lines' segments to their
/// lines, so a line that is private or that no card is on is never here.
fn landed_arcs_in(
    paths: &Paths,
    root: &Path,
    open_lines: &HashMap<String, String>,
) -> Vec<LandedArcWire> {
    if open_lines.is_empty() {
        return Vec::new();
    }
    let log = std::fs::read_to_string(tugtool_core::paths::arc_log_path_at(paths, root))
        .unwrap_or_default();
    let mut landed: Vec<LandedArcWire> = Vec::new();
    for arc in tugarc_core::cycle::landed_arcs(&log, |s| open_lines.contains_key(s)) {
        for session in arc.sessions.iter().rev() {
            let Some(line) = open_lines.get(session) else {
                continue;
            };
            // Newest landing first, so a line already here has its answer.
            if landed.iter().any(|l| l.line_id == *line) {
                continue;
            }
            landed.push(LandedArcWire {
                name: arc.name.clone(),
                line_id: line.clone(),
                session_id: session.clone(),
                landed_at: arc.landed_at.clone(),
            });
        }
    }
    landed
}

/// Give each of `root`'s open cycles that has no emblem its emblem ([B11]),
/// writing it back to the cycle's record, and record what `root`'s open
/// cycles wear in `book`.
///
/// Each is chosen against `lines`, what the open lines wear, the other
/// checkouts' open cycles in `book`, and this checkout's open cycles,
/// counting each one given in this pass. A write that fails leaves the
/// cycle without an emblem — every surface draws one as its bare lane number
/// — and the next projection tries again.
fn give_cycle_emblems(
    paths: &Paths,
    root: &Path,
    open: &mut [CycleWire],
    lines: &[EmblemHolder],
    book: &mut crate::cycle_emblems::CycleEmblems,
) {
    let mut holders: Vec<EmblemHolder> = lines.to_vec();
    holders.extend(book.except(root));
    let mut ours: Vec<EmblemHolder> = Vec::new();
    let workspace = |wire: &CycleWire| stored_project_dir(&wire.project_dir);
    // The rotation is opened only when a cycle needs an emblem, which is
    // rare beside the projections that need none. Without it the cycle is
    // given the least-held emblem.
    let mut rotation: Option<Option<tugcore::emblem_rotation::EmblemRotation>> = None;
    for wire in open.iter() {
        if let Some(emblem) = wire
            .emblem
            .as_deref()
            .filter(|e| tugcore::emblems::is_emblem(e))
        {
            ours.push(EmblemHolder::new(emblem, workspace(wire)));
        }
    }
    for wire in open.iter_mut() {
        // A cycle wearing a retired id is given a fresh emblem, as one with none is.
        if wire
            .emblem
            .as_deref()
            .is_some_and(tugcore::emblems::is_emblem)
        {
            continue;
        }
        let space = workspace(wire);
        let everything: Vec<EmblemHolder> = holders.iter().chain(&ours).cloned().collect();
        let rotation = rotation.get_or_insert_with(|| {
            tugcore::emblem_rotation::EmblemRotation::open(&paths.emblem_rotation_db)
                .map_err(|error| {
                    tracing::warn!(%error, "cannot open the emblem rotation; cycles are given the least-held emblem");
                })
                .ok()
        });
        let marks = rotation.as_ref().and_then(|r| {
            r.marks()
                .map_err(|error| tracing::warn!(%error, "cannot read the emblem rotation"))
                .ok()
        });
        let chosen = tugcore::emblem_rotation::choose_emblem_by_rotation(
            &everything,
            &space,
            marks.as_ref(),
        );
        match tugarc_core::cycle::give_emblem(paths, root, &wire.id, chosen) {
            Ok(worn) => {
                // A cycle that gained an emblem in a racing projection keeps
                // it, and that giving was marked where it was made.
                let given_here = worn == chosen;
                if let Some(error) = rotation
                    .as_ref()
                    .filter(|_| given_here)
                    .and_then(|r| r.mark(&worn).err())
                {
                    tracing::warn!(%error, emblem = %worn, "cannot mark the emblem rotation");
                }
                ours.push(EmblemHolder::new(worn.as_str(), space));
                wire.emblem = Some(worn);
            }
            Err(error) => {
                tracing::warn!(cycle = %wire.id, %error, "could not give the cycle its emblem");
            }
        }
    }
    book.set(root, ours);
}

/// The open list of [`cycle_lists_in`], which is what most tests read.
#[cfg(test)]
fn cycle_entries_in(
    paths: &Paths,
    root: &Path,
    bound_by_arc: &HashMap<String, String>,
    callsign_by_arc: &HashMap<String, String>,
) -> Vec<CycleWire> {
    cycle_lists_in(paths, root, bound_by_arc, callsign_by_arc).open
}

/// The synchronous body of [`cycle_entries`]: every cycle of `root`, read
/// against one read of its arc log, and the spikes and checklists on none.
fn cycle_lists_in(
    paths: &Paths,
    root: &Path,
    bound_by_arc: &HashMap<String, String>,
    callsign_by_arc: &HashMap<String, String>,
) -> CycleLists {
    let records = tugarc_core::cycle::cycles(paths, root);
    let stores = RecordStores::list(paths);
    let (mut spikes, mut checklists) = (Vec::new(), Vec::new());
    for work in tugarc_core::work_state::loose_work(paths, root, &records) {
        match work {
            WorkRecord::Spike(s) => spikes.push(spike_wire(&stores, *s)),
            WorkRecord::Checklist(l) => checklists.push(checklist_wire(*l)),
        }
    }
    if records.is_empty() {
        return CycleLists {
            spikes,
            checklists,
            ..CycleLists::default()
        };
    }
    // Split once by arc name, so each entry's readers walk only its arc's
    // lines rather than the whole log several times over.
    let views = tugarc_core::waits::CycleViews::for_checkout(paths, root);
    let (closed, open): (Vec<_>, Vec<_>) = records
        .iter()
        .map(|record| views.view(record))
        .partition(|view| view.closed);
    let closed = newest_closed_first(closed);
    let closed_more = closed.len().saturating_sub(MAX_WIRE_CLOSED_CYCLES) as u32;
    let wire = |view| cycle_wire(paths, root, &stores, view, bound_by_arc, callsign_by_arc);
    CycleLists {
        open: open.into_iter().map(wire).collect(),
        closed: closed
            .into_iter()
            .take(MAX_WIRE_CLOSED_CYCLES)
            .map(wire)
            .collect(),
        closed_more,
        landed: Vec::new(),
        spikes,
        checklists,
    }
}

/// The closed cycles holding at least one entry, newest closed first. The
/// sort is stable, so cycles that closed at the same moment keep the record
/// order; the frame's list and every page past it read this one order.
fn newest_closed_first(
    closed: Vec<tugarc_core::cycle::CycleView>,
) -> Vec<tugarc_core::cycle::CycleView> {
    let mut closed: Vec<_> = closed
        .into_iter()
        .filter(|view| !view.entries.is_empty())
        .collect();
    closed.sort_by(|a, b| b.closed_at.cmp(&a.closed_at));
    closed
}

/// One page of a checkout's closed cycles: up to `limit` of them from
/// `offset` in the frame's order, newest closed first, and how many follow
/// the page. It is the read behind the card's "Show more", so a project with
/// hundreds of closed cycles never sends them all in every frame. A closed
/// cycle names no live session, only those that worked it, by the rule the
/// frame names them by ([`name_public_sessions`]).
pub(crate) fn closed_cycles_page(
    paths: &Paths,
    root: &Path,
    ledger: Option<&crate::session_ledger::SessionLedger>,
    offset: usize,
    limit: usize,
) -> (Vec<CycleWire>, u32) {
    if arcs_hidden_for(root) {
        return (Vec::new(), 0);
    }
    let records = tugarc_core::cycle::cycles(paths, root);
    let views = tugarc_core::waits::CycleViews::for_checkout(paths, root);
    let closed = newest_closed_first(
        records
            .iter()
            .map(|record| views.view(record))
            .filter(|view| view.closed)
            .collect(),
    );
    let total = closed.len();
    let none = HashMap::new();
    let stores = RecordStores::list(paths);
    let mut page: Vec<CycleWire> = closed
        .into_iter()
        .skip(offset)
        .take(limit)
        .map(|view| cycle_wire(paths, root, &stores, view, &none, &none))
        .collect();
    name_public_sessions(ledger, &mut page);
    let after = total.saturating_sub(offset.saturating_add(page.len())) as u32;
    (page, after)
}

/// `file`, relative to the checkout at `project` or absolute, as an absolute
/// path when a file is there: the deck has no filesystem to look with.
fn on_disk(project: &Path, file: &str) -> Option<String> {
    let path = project.join(file);
    path.is_file().then(|| path.to_string_lossy().into_owned())
}

/// One spike on the wire, its files looked for in its own checkout.
fn spike_wire(stores: &RecordStores, spike: tugarc_core::spike_record::SpikeRecord) -> SpikeWire {
    use tugarc_core::spike_record::{TriedAt, TriedBy};
    use tugcast_core::types::{SpikeOptionWire, SpikeTriedWire};
    let project = Path::new(&spike.project_dir);
    // The record answers for the brief's path, as it does for an entry's.
    let brief = spike
        .brief_id
        .as_deref()
        .and_then(|id| brief_of(stores, &spike.project_dir, id))
        .or_else(|| spike.brief.clone());
    let lean = spike.lean.as_ref().filter(|_| spike.open());
    SpikeWire {
        lean: lean.map(|l| l.option),
        lean_why: lean.map(|l| l.why.clone()),
        // Whether it is live is the ledger's to say ([`mark_running`]).
        taken_by: spike.taken.as_ref().map(|t| t.session.clone()),
        taken_callsign: None,
        taken_line: None,
        taken_at: spike.taken.as_ref().map(|t| t.at.clone()),
        taken_live: false,
        title: spike.title().to_owned(),
        state: spike.standing().to_owned(),
        effect: spike.effect.as_str().to_owned(),
        settled_at: spike.settled_at().map(str::to_owned),
        answer: spike.answer.as_ref().map(|a| a.option),
        tried: spike.tried.map(|t| {
            let (mut file, mut commit, mut session) = (None, None, None);
            match t.at {
                Some(TriedAt::File(at)) => file = Some(at),
                Some(TriedAt::Commit(at)) => commit = Some(at),
                Some(TriedAt::Session(at)) => session = Some(at),
                None => {}
            }
            SpikeTriedWire {
                by: match t.by {
                    TriedBy::Mockup => "mockup",
                    TriedBy::Code => "code",
                }
                .to_owned(),
                name: t.name,
                file_path: file.as_deref().and_then(|f| on_disk(project, f)),
                file,
                commit,
                session,
            }
        }),
        options: spike
            .options
            .into_iter()
            .map(|o| SpikeOptionWire {
                n: o.n,
                label: o.label,
                found: o.found,
                drops: o.drops,
            })
            .collect(),
        id: spike.id,
        question: spike.question,
        kept: spike.kept,
        brief_path: brief.as_deref().and_then(|b| on_disk(project, b)),
        brief,
        created: spike.created,
        updated: spike.updated,
        created_by: spike.created_by,
    }
}

/// One checklist on the wire. Which item can be checked is the record's rule,
/// so it is answered here rather than worked out again on the deck.
fn checklist_wire(list: tugarc_core::checklist::ChecklistRecord) -> ChecklistWire {
    use tugarc_core::checklist::ItemState;
    use tugcast_core::types::ChecklistItemWire;
    ChecklistWire {
        state: list.stands().to_owned(),
        settled_at: list.settled_at().map(str::to_owned),
        items: list
            .items
            .iter()
            .map(|item| ChecklistItemWire {
                n: item.n,
                text: item.text.clone(),
                state: match item.state {
                    ItemState::Open => "open",
                    ItemState::Done => "done",
                    ItemState::Dropped => "dropped",
                    ItemState::Sketched => "sketched",
                }
                .to_owned(),
                can_check: list.can_check(item.n),
                sketch: item.sketch.clone(),
            })
            .collect(),
        id: list.id,
        name: list.name,
        ordered: list.ordered,
        created: list.created,
        updated: list.updated,
        created_by: list.created_by,
    }
}

/// One cycle view on the wire. The live session — the owner key, the bound
/// session and its callsign — is filled only for an entry whose arc is
/// running, which is to say whose linked generation is the arc's open one; an
/// entry whose arc joined names no live card, and carries no stages, since its
/// generation is no longer the one the arc record holds. What it carries is
/// `worked_by`, here one per stage and unfiltered: a caller that sends the
/// wire passes it through [`name_public_sessions`] first.
///
/// A sketch carries its words, read from the sketch store's newest version
/// here because the deck has no filesystem ([D138]) and composes nothing; a
/// sketch the store cannot answer for travels as its letter and id alone.
fn cycle_wire(
    paths: &Paths,
    root: &Path,
    stores: &RecordStores,
    view: tugarc_core::cycle::CycleView,
    bound_by_arc: &HashMap<String, String>,
    callsign_by_arc: &HashMap<String, String>,
) -> CycleWire {
    use tugarc_core::cycle::EntryState;
    use tugarc_core::keeper::ActSubject;
    use tugcast_core::types::{
        CycleActWire, CycleArcWire, CycleConfirmationWire, CycleCorrectionWire, CycleEntryWire,
        CycleEvidenceWire, CycleProposalWire, CycleSketchVersionWire, CycleSketchWire,
        CycleSourceWire, CycleStageWire, CycleStaleWire, CycleStatedByWire, CycleStubWire,
        CycleSubjectWire,
    };
    let subject_wire = |subject: ActSubject| match subject {
        ActSubject::Sketch { letter } => CycleSubjectWire::Sketch { letter },
        ActSubject::Entry { n } => CycleSubjectWire::Entry { n },
        ActSubject::Cycle => CycleSubjectWire::Cycle,
    };
    let project = PathBuf::from(&view.project_dir);
    let entries = view
        .entries
        .into_iter()
        .map(|entry| {
            // The arc's own start stands for its first stage, which the line
            // that opened the arc ran.
            let began = entry.entry.arc.as_ref().and_then(|a| a.created.clone());
            let worked_by = entry
                .worked
                .into_iter()
                .enumerate()
                .map(|(i, line)| CycleWorkedByWire {
                    session_id: line.session_id,
                    callsign: None,
                    at: began.clone().filter(|_| i == 0).unwrap_or(line.at),
                })
                .collect();
            let owner_id = entry
                .entry
                .arc
                .as_ref()
                .filter(|_| entry.state == EntryState::Running)
                // An arc opened in another project on this cycle's brief is
                // keyed in that project's repository, where its branch is.
                .map(|link| {
                    let repo = link.project.as_deref().map_or(root, Path::new);
                    tugarc_core::ops::arc_owner_key(repo, &link.name)
                });
            let bound_session = owner_id.as_ref().and_then(|k| bound_by_arc.get(k)).cloned();
            // Absent exactly when the binding is, as on the arc row.
            let bound_callsign = owner_id
                .as_ref()
                .filter(|_| bound_session.is_some())
                .and_then(|k| callsign_by_arc.get(k))
                .cloned();
            // The record answers for the brief's path, so a renamed brief
            // travels under its new one; the entry's cached path stands in
            // when no record answers.
            let brief_project = entry.entry.project.as_ref().unwrap_or(&view.project_dir);
            let brief = brief_of(stores, brief_project, &entry.entry.brief_id)
                .unwrap_or_else(|| entry.entry.brief.clone());
            let brief_file = Path::new(brief_project).join(&brief);
            let (brief_path, brief_title) = if brief_file.is_file() {
                let title = std::fs::read_to_string(&brief_file)
                    .ok()
                    .and_then(|text| tugarc_core::ops::first_heading(&text));
                (Some(brief_file.to_string_lossy().into_owned()), title)
            } else {
                (None, None)
            };
            // The promising brief is read the same way, so the deck can name
            // and open it.
            let is_stub = entry.state == EntryState::Stub;
            let kind = entry.entry.kind().as_str().to_owned();
            let stub = entry.entry.stub.map(|p| {
                let brief = brief_of(stores, &view.project_dir, &p.brief_id).unwrap_or(p.brief);
                let file = project.join(&brief);
                let (brief_path, brief_title) = if file.is_file() {
                    let title = std::fs::read_to_string(&file)
                        .ok()
                        .and_then(|text| tugarc_core::ops::first_heading(&text));
                    (Some(file.to_string_lossy().into_owned()), title)
                } else {
                    (None, None)
                };
                CycleStubWire {
                    text: p.text,
                    brief,
                    brief_path,
                    brief_title,
                    // The record's session, as it was written, on an entry
                    // still a stub; the projection keeps it only while
                    // its line is live ([`mark_briefing`]).
                    taken_by: p.taken.filter(|_| is_stub).map(|t| t.session),
                    taken_callsign: None,
                }
            });
            let (spike, checklist) = match entry.record {
                Some(WorkRecord::Spike(s)) => (Some(spike_wire(stores, *s)), None),
                Some(WorkRecord::Checklist(l)) => (None, Some(checklist_wire(*l))),
                None => (None, None),
            };
            CycleEntryWire {
                n: entry.entry.n,
                kind,
                work_id: entry.entry.work.as_ref().map(|w| w.id().to_owned()),
                spike,
                checklist,
                suggested: entry.suggested,
                open_waits: entry.open_waits,
                brief,
                project: entry.entry.project,
                brief_path,
                brief_title,
                brief_id: Some(entry.entry.brief_id).filter(|id| !id.is_empty()),
                name: entry.entry.arc_name,
                label: entry.entry.label,
                stated_by: entry.entry.stated_by.map(|by| CycleStatedByWire {
                    session: by.session,
                    turn: by.turn,
                }),
                listed: entry.entry.listed,
                arc: entry.entry.arc.map(|link| CycleArcWire {
                    name: link.name,
                    created: link.created,
                    project: link.project,
                }),
                waits: entry.entry.waits,
                from: entry.entry.from,
                note: entry.entry.note,
                stub,
                group: entry.entry.group,
                added: entry.entry.added,
                state: entry.state.as_str().to_owned(),
                joined_as: entry.joined_as,
                stages: entry
                    .stages
                    .into_iter()
                    .map(|line| CycleStageWire {
                        stage: line.stage.as_str().to_owned(),
                        session_id: line.session_id,
                        model: line.model,
                        at: line.at,
                    })
                    .collect(),
                owner_id,
                bound_session,
                bound_callsign,
                worked_by,
                listed_as: entry.entry.listed_as,
                adopted_from: entry.entry.adopted_from,
            }
        })
        .collect();
    // The log is kept oldest first; the wire shows the newest fifty.
    let acts = view
        .acts
        .into_iter()
        .rev()
        .take(MAX_WIRE_ACTS)
        .map(|act| CycleActWire {
            id: act.id,
            at: act.at,
            kind: act.kind,
            subject: act.subject.map(subject_wire),
            what: act.what,
            why: act.why,
            evidence: act
                .evidence
                .into_iter()
                .map(|e| CycleEvidenceWire {
                    session: e.session,
                    turn: e.turn,
                })
                .collect(),
        })
        .collect();
    // A brief id no record answers for any more is left out of the note.
    let stale = view.stale.map(|note| CycleStaleWire {
        at: note.at,
        landed: note.landed,
        briefs: note
            .briefs
            .iter()
            .filter_map(|id| brief_of(stores, &view.project_dir, id))
            .collect(),
    });
    let corrections = view
        .corrections
        .into_iter()
        .map(|c| CycleCorrectionWire {
            kind: c.kind,
            subject: subject_wire(c.subject),
            holds: c.holds,
            at: c.at,
            session: c.session,
            turn: c.turn,
            words: c.words,
        })
        .collect();
    let project_dir = view.project_dir.clone();
    CycleWire {
        id: view.id,
        name: view.name,
        created: view.created,
        updated: view.updated,
        project_dir: view.project_dir,
        created_by: view.created_by,
        emblem: view.emblem,
        tint: view.tint,
        finished: view.finished && !view.closed,
        shelved: view.shelved,
        closed_at: view.closed_at,
        entries,
        sketches: view
            .sketches
            .into_iter()
            .map(|s| {
                let stored =
                    tugarc_core::sketch::latest_text_in(paths, root, &stores.sketches, &s.id);
                let record = sketch_of(stores, &project_dir, &s.id);
                // Every version but the newest, which `text` already is.
                let versions = record
                    .iter()
                    .flat_map(|r| {
                        let latest = r.latest();
                        r.versions
                            .iter()
                            .rev()
                            .filter(move |v| v.n != latest)
                            .map(move |v| {
                                let text = tugarc_core::sketch::read_version(r, Some(v.n)).ok()?;
                                Some(CycleSketchVersionWire {
                                    n: v.n,
                                    at: v.at.clone(),
                                    text: tugarc_core::ops::record_text(&text)?,
                                })
                            })
                    })
                    .flatten()
                    .collect();
                CycleSketchWire {
                    want: stored.as_deref().and_then(tugarc_core::sketch::want_of),
                    text: stored.as_deref().and_then(tugarc_core::ops::record_text),
                    written: record.as_ref().map(|r| written_name(r.written).to_owned()),
                    sources: record
                        .and_then(|r| r.sources)
                        .unwrap_or_default()
                        .into_iter()
                        .map(|src| CycleSourceWire {
                            session: src.session,
                            turn: src.turn,
                            words: src.words,
                        })
                        .collect(),
                    letter: s.letter,
                    id: s.id,
                    added: s.added,
                    brief_id: s.brief_id,
                    dropped: s.dropped,
                    follows: s.follows,
                    proposal: s
                        .proposal
                        .filter(|p| p.declined.is_none() && s.confirmed.is_none())
                        .map(|p| CycleProposalWire {
                            reason: p.reason,
                            by: p.by,
                            at: p.at,
                        }),
                    confirmed: s.confirmed.map(|c| CycleConfirmationWire {
                        reason: c.reason,
                        at: c.at,
                    }),
                    versions,
                }
            })
            .collect(),
        landed: view.landed as u32,
        run_landed: view.run_landed as u32,
        run_total: view.run_total as u32,
        stubs: view.stubs as u32,
        questions: view.questions as u32,
        checked: view.checked as u32,
        items: view.items as u32,
        acts,
        stale,
        corrections,
        last_run: view.last_run.map(|run| tugcast_core::types::CycleRunWire {
            at: run.at,
            outcome: run.outcome,
            error: run.error,
            returned: run.returned as u32,
            applied: run.applied as u32,
            rejected: run
                .rejected
                .into_iter()
                .map(|r| tugcast_core::types::CycleRejectedWire {
                    change: r.change,
                    how: r.how,
                    reason: r.reason,
                })
                .collect(),
        }),
    }
}

/// The most of a cycle's log the wire carries.
const MAX_WIRE_ACTS: usize = 50;

/// The brief and sketch ids every project's store holds, listed once per
/// compose. A cycle's wire looks up each entry's brief and each sketch, and
/// a lookup that probed every project on the machine for its one id was most
/// of a compose's time.
struct RecordStores {
    briefs: tugarc_core::StoreIds,
    sketches: tugarc_core::StoreIds,
}

impl RecordStores {
    fn list(paths: &Paths) -> Self {
        RecordStores {
            briefs: tugarc_core::brief::brief_ids(paths),
            sketches: tugarc_core::sketch::sketch_ids(paths),
        }
    }
}

/// Sketch record `id`: the one in `project_dir` when there is one, else the
/// first that answers.
fn sketch_of(
    stores: &RecordStores,
    project_dir: &str,
    id: &str,
) -> Option<tugarc_core::sketch::SketchRecord> {
    let mut found = tugarc_core::sketch::find_sketch_in(&stores.sketches, id);
    let at = found
        .iter()
        .position(|(_, r)| r.project_dir == project_dir)
        .unwrap_or(0);
    (!found.is_empty()).then(|| found.swap_remove(at).1)
}

/// The wire's name for how a sketch was written.
fn written_name(written: tugarc_core::sketch::Written) -> &'static str {
    match written {
        tugarc_core::sketch::Written::AtTheTime => "at-the-time",
        tugarc_core::sketch::Written::Afterwards => "afterwards",
    }
}

/// The current path of brief record `id` as the checkout at `project_dir`
/// names it: relative when that checkout's store holds the record, else
/// absolute, in the first that answers.
fn brief_of(stores: &RecordStores, project_dir: &str, id: &str) -> Option<String> {
    if id.is_empty() {
        return None;
    }
    let mut found = tugarc_core::brief::find_brief_in(&stores.briefs, id);
    let at = found
        .iter()
        .position(|(_, r)| r.project_dir == project_dir)
        .unwrap_or(0);
    let record = (!found.is_empty()).then(|| found.swap_remove(at).1)?;
    if record.project_dir == project_dir {
        return Some(record.path);
    }
    let file = Path::new(&record.project_dir).join(&record.path);
    Some(file.to_string_lossy().into_owned())
}

/// Base paths a live session **other than this arc's own** is working, mapped
/// to that session's `(owner_id, display_name)` — the id is what a notice to
/// the holder is addressed by, the name is what a sentence about them says.
///
/// The same fact [`compose_snapshot`] hands the arc composition, read fresh
/// for a verb that is about to move somebody's files. It recomposes rather
/// than reusing the feed's last snapshot on purpose: the card's copy is as old
/// as its last recompute, and a session that has since put its hand on the path
/// must still be named in the fold's attribution and told about it. One
/// composition on a user's press is a cost worth paying for that.
pub(crate) async fn live_base_dirt_for(
    project_dir: &Path,
    arc: &str,
    ledger: Option<&SessionLedger>,
    busy: &BusyProbe,
) -> BTreeMap<String, (String, String)> {
    let Some(mut snapshot) = compose_snapshot(project_dir, ledger).await else {
        return BTreeMap::new();
    };
    // The arc rows this verb reads its owner key from ride the per-repo
    // attachment now, not the base compose.
    attach_arc_composition(project_dir, ledger, busy, &mut snapshot).await;
    let owner_key = snapshot
        .changesets
        .iter()
        .find_map(|e| match e {
            ChangesetEntry::Arc {
                owner_id,
                display_name,
                ..
            } if display_name == arc => Some(owner_id.clone()),
            _ => None,
        })
        .unwrap_or_default();
    let bound: Option<String> = ledger
        .and_then(|l| l.bound_session_by_arc().ok())
        .and_then(|m| m.get(&owner_key).cloned());
    let mut live = live_holders(&snapshot);
    live.retain(|_, (id, _)| bound.as_ref() != Some(id));
    live
}

/// Base paths a live session is working, mapped to that session's
/// `(owner_id, display_name)` — the one derivation both the join's blockers
/// and the resolve-base fold read holders from.
///
/// A live session's files are in its own entry, except when it is rooted on
/// another repo: the orphan lift moves those into `orphaned` as `elsewhere`,
/// because no card here surfaces them. The lift is about what a card shows,
/// not about whose work it is, so a live elsewhere owner is a holder exactly
/// as a live entry is, and its work is never read as the user's own.
fn live_holders(snapshot: &ChangesetSnapshot) -> BTreeMap<String, (String, String)> {
    let entries = snapshot
        .changesets
        .iter()
        .filter_map(|e| match e {
            ChangesetEntry::Session {
                owner_id,
                display_name,
                live: true,
                files,
                ..
            } => Some((owner_id, display_name, files)),
            _ => None,
        })
        .flat_map(|(id, name, files)| {
            files
                .iter()
                .map(move |f| (f.path.clone(), (id.clone(), name.clone())))
        });
    let elsewhere = snapshot
        .orphaned
        .iter()
        .filter(|f| f.reason == OrphanReason::Elsewhere && f.prior_owner_live)
        .map(|f| {
            (
                f.path.clone(),
                (f.prior_owner_id.clone(), f.prior_owner_name.clone()),
            )
        });
    entries.chain(elsewhere).collect()
}

/// Whether any session holding this arc is still working.
///
/// An unbound arc — nobody holding it — is never busy: there is no turn that
/// could still be running, and an arc whose card was closed must stay
/// joinable. That is why this takes the bound holder rather than the arc's own
/// facts; absence is the answer, not a missing input.
///
/// **The holder is a line, not a segment ([B06]).** `busy` is keyed by the id
/// each card's bridge was spawned under, while the binding rides whichever
/// segment the wheel last rotated onto — so comparing one against the other
/// is false by construction for a rotated arc, which is how the incident's
/// arc was refused a join it was owed and offered one it was not. The caller
/// hands the holder's whole line, and any segment of it working is the arc
/// working. An empty set is an unbound arc, and never busy.
fn holders_busy(busy: &std::collections::HashSet<String>, holder_line: &[String]) -> bool {
    holder_line.iter().any(|session| busy.contains(session))
}

/// The holder line of one arc, or the empty slice for an arc nobody holds —
/// the shape [`holders_busy`] reads absence from.
fn holder_line_of<'a>(
    lines: &'a std::collections::HashMap<String, Vec<String>>,
    owner_key: &str,
) -> &'a [String] {
    lines.get(owner_key).map_or(&[], Vec::as_slice)
}

async fn arc_entries(
    repo_root: &Path,
    ledger: Option<&crate::session_ledger::SessionLedger>,
    busy: &BusyProbe,
    live_dirt: &BTreeMap<String, (String, String)>,
) -> Vec<ChangesetEntry> {
    if arcs_hidden_for(repo_root) {
        return Vec::new();
    }
    let bound_by_arc = ledger
        .and_then(|l| l.bound_session_by_arc().ok())
        .unwrap_or_default();
    // Each bound holder expanded to its line ([B06]). Read once for the whole
    // recompute, beside the map it expands, so the two cannot disagree about
    // who is holding what — and so the holder gate never pays a query per arc
    // per frame.
    let holder_lines: std::collections::HashMap<String, Vec<String>> = bound_by_arc
        .iter()
        .map(|(arc_id, session)| {
            let line = ledger
                .map(|l| l.line_segments_of(session))
                .unwrap_or_else(|| vec![session.clone()]);
            (arc_id.clone(), line)
        })
        .collect();
    // The bound card's callsign, read in the same pass as its line so a
    // sentence naming the card costs no query per arc per frame.
    let callsign_by_arc = callsigns_by_arc(ledger, &bound_by_arc);
    // Who is still working. Read once for the whole recompute, from the
    // supervisor's in-memory ledger — the only place a session's turn and its
    // open background jobs are known ([P08]).
    let busy_sessions = busy.busy_session_ids().await;

    let root = repo_root.to_path_buf();
    let dirt = live_dirt.clone();
    let bound_for_scoping = bound_by_arc.clone();
    // One blocking hop for everything synchronous: the git walk *and* the plan
    // read each arc's review state needs. A second `spawn_blocking` would be a
    // second scheduling round trip for a file read that costs less than one of
    // the git subprocesses already in here ([P04]).
    let Ok(details) = tokio::task::spawn_blocking(move || {
        let details = tugarc_core::arc_detail_entries_in(&Paths::from_env(), &root);
        // Which branch the base checkout has out is a property of the
        // repository, not of an arc, so it is read once for the whole recompute
        // and handed to each arc's composition rather than re-read per arc.
        let current_branch = tugarc_core::ops::current_branch(&root).unwrap_or_default();
        // And the standing fold receipts, for the same reason and with more
        // force: reading them is one eager walk of the whole op log, so per-arc
        // it would be that walk once per arc in the loop below.
        let resolve_receipts = crate::feeds::join_board::standing_resolve_receipts(&root);
        // Every arc's time from one read of the log, for the same reason: per
        // arc it would be one whole-log read per arc in the loop below.
        let mut timelines = tugarc_core::timeline::read_timelines(&Paths::from_env(), &root);
        // What the retired join pipeline left in this repository is collected
        // once per process ([P07]).
        crate::feeds::join_board::sweep_residue_once(&root);
        details
            .into_iter()
            .map(|detail| {
                let (review, steps, task_list) = ledger_document(&detail.documents)
                    .map(|plan| arc_plan_reading(Path::new(plan)))
                    .unwrap_or((None, Vec::new(), false));
                // Whose dirt a path is, scoped to *this* arc: a session mated
                // to it is no stranger to its files, so its edits read as the
                // user's own and stay resolvable ([D147]).
                let bound = bound_for_scoping.get(&detail.owner_key).cloned();
                let held_by_others: BTreeMap<String, String> = dirt
                    .iter()
                    .filter(|(_, (id, _))| bound.as_ref() != Some(id))
                    .map(|(path, (_, name))| (path.clone(), name.clone()))
                    .collect();
                let join = crate::feeds::join_board::join_state_for(
                    &root,
                    &detail,
                    &current_branch,
                    &held_by_others,
                    &resolve_receipts,
                );
                let timeline = timelines
                    .arcs
                    .remove(&detail.name)
                    .map(|t| wire_timeline(t, timelines.typical_audit_ms, &timelines.history));
                let red_checks = asked_red_checks(&detail);
                (detail, review, steps, task_list, join, timeline, red_checks)
            })
            .collect::<Vec<_>>()
    })
    .await
    else {
        return Vec::new();
    };

    details
        .into_iter()
        .map(
            |(detail, review, steps, task_list, join, timeline, red_checks)| {
                // Read before the literal, because the literal moves
                // `detail.owner_key` into `owner_id` above the `arc` field. Same
                // `bound_by_arc` lookup the `bound_session` field makes ([P02]).
                let waiting = bound_by_arc
                    .get(&detail.owner_key)
                    .map(String::as_str)
                    .and_then(crate::feeds::arc_runner::waiting_for)
                    .map(|fact| fact.sentence());
                ChangesetEntry::Arc {
                    join: Some(join),
                    task_list,
                    holders_busy: holders_busy(
                        &busy_sessions,
                        holder_line_of(&holder_lines, &detail.owner_key),
                    ),
                    bound_session: bound_by_arc.get(&detail.owner_key).cloned(),
                    bound_callsign: callsign_by_arc.get(&detail.owner_key).cloned(),
                    // Whether an *attempt* to replay conflicted is knowledge only the
                    // engine that attempted it has; the library composes everything
                    // else. Empty when no engine is running, which is the truth then.
                    replay_conflict_paths: crate::feeds::base_motion::conflict_paths_for(
                        &detail.owner_key,
                    ),
                    restamp: crate::feeds::base_motion::quiet_fact_for(&detail.owner_key)
                        .and_then(wire_restamp),
                    audit_staleness: detail.audit_staleness.map(|kind| kind.as_str().to_string()),
                    owner_id: detail.owner_key,
                    display_name: detail.name,
                    branch: Some(detail.branch),
                    // The recorded kind, spelled as the log spells it. `None`
                    // stays `None`: the wire never invents a kind ([B01]).
                    arc_kind: detail.kind.map(|k| k.as_str().to_owned()),
                    stage: Some(detail.stage),
                    step_current: detail.step_current,
                    step_total: detail.step_total,
                    run_position: detail.run_position,
                    run_length: detail.run_length,
                    run_complete: detail.run_complete,
                    step_title: detail.step_title,
                    last_activity: detail.last_activity,
                    arc: detail.arc.map(|arc| tugcast_core::types::ArcRunState {
                        stage: arc.stage,
                        stopped: arc.stopped,
                        stopped_stage: arc.stopped_stage,
                        stopped_why: arc.stopped_why,
                        done: arc.done,
                        note: arc.note,
                        question: arc.question,
                        waiting,
                    }),
                    documents: arc_documents(detail.documents),
                    review,
                    steps,
                    timeline,
                    base: detail.base,
                    rounds: detail.rounds,
                    worktree: detail.worktree_abs,
                    worktree_dirty: detail.worktree_dirty,
                    files: detail.files.into_iter().map(arc_file_row).collect(),
                    round_subjects: detail.round_subjects,
                    draft: None,
                    base_ahead: detail.base_ahead,
                    // The wire carries the paths; the relations behind them are
                    // the blockers' business and ride `join.blockers[].overlap`.
                    base_overlap: detail.base_overlap.into_iter().map(|o| o.path).collect(),
                    last_replay: detail.last_replay,
                    fit: detail.fit.map(|f| tugcast_core::types::ArcFit {
                        head: f.head,
                        base: f.base,
                        current: f.current,
                        head_moved: f.head_moved,
                        base_moved: f.base_moved,
                    }),
                    red_checks,
                }
            },
        )
        .collect()
}

/// The checks the last verify left red at an asked arc's head, for the line
/// the asking card shows toward the join; empty for every arc that is not
/// stopped on its question. Read only then, because it costs a `rev-parse`
/// and a ledger read per arc and no other face counts them. Advisory: no
/// ledger, no head, or a read that fails is no red.
fn asked_red_checks(detail: &tugarc_core::ops::ArcDetail) -> Vec<String> {
    let asked = detail.arc.as_ref().is_some_and(|arc| {
        !arc.done
            && arc.stopped.as_deref()
                == Some(tugarc_core::arc::ArcStopReason::NeedsDecision.as_str())
    });
    if !asked {
        return Vec::new();
    }
    let ledger = Paths::from_env().test_results_db;
    if !ledger.is_file() {
        return Vec::new();
    }
    let Some(head) = tugcore::git_command()
        .arg("-C")
        .arg(&detail.worktree_abs)
        .args(["rev-parse", &detail.branch])
        .output()
        .ok()
        .filter(|out| out.status.success())
        .map(|out| String::from_utf8_lossy(&out.stdout).trim().to_string())
    else {
        return Vec::new();
    };
    tugtool_core::test_ledger::open_ledger(&ledger)
        .and_then(|conn| {
            tugtool_core::test_ledger::red_checks_at(&conn, Path::new(&detail.worktree_abs), &head)
        })
        .unwrap_or_default()
}

/// Commit exactly `files` (repo-relative) in `repo_dir` with `message`
/// ([P15]), routed through `tugchanges_core::commit` ([P06]).
///
/// The staging-by-construction contract is unchanged — `tugchanges_core::commit`
/// with an explicit `--paths` set runs `git add -- <files…>` then
/// `git commit -m <message> -- <files…>`, committing **only** those paths and
/// refusing an empty list / blank message with the same error strings. The
/// sync library is driven off the async feed via `spawn_blocking`, the same
/// pattern tugcast uses for `tugarc-core` ([P02]).
///
/// Returns the structured [`tugchanges_core::CommitReceipt`]; the card path takes
/// `.sha` and the raw `.numstat` for the wire frame it already scrapes ([Q01]).
///
/// `unstage` is the answer to a [`CommitFailure`] that carried `staged`: the
/// same commit again, with the paths the index held put back to unstaged first.
pub(crate) async fn run_changeset_commit(
    repo_dir: &Path,
    files: &[String],
    message: &str,
    hunks: Option<std::collections::BTreeMap<String, Vec<String>>>,
    unstage: bool,
) -> Result<tugchanges_core::CommitReceipt, CommitFailure> {
    let project = repo_dir.to_path_buf();
    let files = files.to_vec();
    let message = message.to_string();
    tokio::task::spawn_blocking(move || {
        // Explicit `--paths` bypasses bucketing, so this can never hit the
        // [P03] refusal. Every other `CommitError` becomes the card's sentence,
        // and the one refusal the card can act on keeps its paths as data.
        tugchanges_core::commit(tugchanges_core::CommitOptions {
            session: None,
            project: Some(project),
            message,
            paths: Some(files),
            hunks,
            unstage,
            ..Default::default()
        })
        .map_err(|e| CommitFailure {
            staged: e.staged_paths().map(<[_]>::to_vec).unwrap_or_default(),
            detail: e.to_string(),
        })
    })
    .await
    .map_err(|e| CommitFailure::from(format!("commit task panicked: {e}")))?
}

/// Why a card commit did not land: the sentence, and — for the one refusal the
/// card can clear with a press — the staged paths the engine named.
///
/// The paths ride as data because the card renders them as rows and offers to
/// unstage them; reading them back out of `detail` is how the old refusal came
/// to be a centred block of monospace.
#[derive(Debug, Clone, PartialEq, Eq)]
pub(crate) struct CommitFailure {
    pub(crate) detail: String,
    /// Empty for every failure but `CommitError::IndexDirty`.
    pub(crate) staged: Vec<tugchanges_core::StagedPath>,
}

impl From<String> for CommitFailure {
    fn from(detail: String) -> Self {
        CommitFailure {
            detail,
            staged: Vec::new(),
        }
    }
}

impl std::fmt::Display for CommitFailure {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.write_str(&self.detail)
    }
}

/// What one proof owner claimed of one path a hunk election is about to land
/// part of — the read a partial landing takes before it commits, so it can
/// say afterwards what each owner still holds.
#[derive(Debug, Clone, PartialEq, Eq)]
pub(crate) struct LandingClaim {
    /// Repo-relative path, as the election names it.
    pub(crate) path: String,
    /// The owner the composition keys the file under.
    pub(crate) owner_id: String,
    /// The provenance verb the owner's row displays, kept across the carry.
    pub(crate) op: String,
    /// The hunks the owner's evidence placed it in, or `None` when it claims
    /// the file whole (a sole owner, or evidence that names no region).
    pub(crate) hunks: Option<Vec<String>>,
}

/// Each proof owner's claim on every path in `elected`, read from the same
/// composition the Changes card shows — so the claim a landing carries
/// forward is the one the user was looking at when they elected.
pub(crate) async fn landing_claims(
    project_dir: &Path,
    ledger: Option<&SessionLedger>,
    elected: &BTreeMap<String, Vec<String>>,
) -> Vec<LandingClaim> {
    let Some(snapshot) = compose_snapshot(project_dir, ledger).await else {
        return Vec::new();
    };
    let mut claims = Vec::new();
    for entry in &snapshot.changesets {
        let ChangesetEntry::Session {
            owner_id, files, ..
        } = entry
        else {
            continue;
        };
        for file in files {
            if !elected.contains_key(&file.path)
                || !super::attribution::origin_is_proof(&file.origin)
            {
                continue;
            }
            claims.push(LandingClaim {
                path: file.path.clone(),
                owner_id: owner_id.clone(),
                op: file.op.clone(),
                hunks: (!file.own_hunks.is_empty()).then(|| file.own_hunks.clone()),
            });
        }
    }
    // A file only closed owners hold has no session entry: it is surfaced
    // under the most recent of them, who is the one the remainder stays with.
    for file in &snapshot.orphaned {
        if elected.contains_key(&file.path) && super::attribution::origin_is_proof(&file.origin) {
            claims.push(LandingClaim {
                path: file.path.clone(),
                owner_id: file.prior_owner_id.clone(),
                op: file.op.clone(),
                hunks: None,
            });
        }
    }
    claims
}

/// The rows a partial landing writes for what it left dirty: one `carry`
/// proof row per owner in `claims` that still holds a hunk of its path, with
/// the spans that say which.
///
/// A commit spends every row at or before it, and a row whose only evidence is
/// a bare whole-file assertion cannot be shown to have survived — so the
/// landing, which knows what each owner claimed and what it took, restates the
/// remainder as fresh evidence. Each row names the owner's remaining hunks by
/// the ids the post-commit diff gives them. An id the landing did not take and
/// the diff no longer has means the hunk's identity moved under it, and that
/// owner's row carries the bare whole span instead: wider than what it held,
/// never narrower.
///
/// Rows are stamped at or after the path's new liveness cut, so the tie rule
/// that spends a row in a commit's own second cannot spend these.
pub(crate) async fn carry_rows(
    project_dir: &Path,
    claims: &[LandingClaim],
    elected: &BTreeMap<String, Vec<String>>,
    sha: &str,
) -> (
    Vec<crate::session_ledger::FileEventRow>,
    Vec<Vec<crate::session_ledger::FileEventSpan>>,
) {
    let mut rows = Vec::new();
    let mut spans = Vec::new();
    let Some(repo_root) = repo_root_for(project_dir).await else {
        return (rows, spans);
    };
    let canonical_dir = CanonicalPath::from_raw(project_dir);
    let paths: BTreeSet<&str> = claims.iter().map(|c| c.path.as_str()).collect();
    for path in paths {
        let Some(diff) = super::git::fetch_git_diff(&repo_root, &[path.to_owned()]).await else {
            continue;
        };
        let left: Vec<String> = tugchanges_core::parse_hunks(&diff)
            .into_iter()
            .map(|h| h.id)
            .collect();
        if left.is_empty() {
            continue;
        }
        let landed: &[String] = elected.get(path).map(Vec::as_slice).unwrap_or(&[]);
        let at = crate::session_ledger::now_millis().max(min_live_at_ms(&repo_root, path).await);
        for claim in claims.iter().filter(|c| c.path == path) {
            let row_spans = match &claim.hunks {
                None => super::attribution::hunk_spans(&left),
                Some(claimed) => {
                    let kept: Vec<String> = claimed
                        .iter()
                        .filter(|id| !landed.contains(id))
                        .cloned()
                        .collect();
                    if kept.is_empty() {
                        continue;
                    }
                    if kept.iter().all(|id| left.contains(id)) {
                        super::attribution::hunk_spans(&kept)
                    } else {
                        vec![super::attribution::whole_span()]
                    }
                }
            };
            rows.push(crate::session_ledger::FileEventRow {
                tug_session_id: claim.owner_id.clone(),
                tool_use_id: format!("carry:{sha}"),
                file_path: path.to_owned(),
                tool_name: "Carry".to_string(),
                op: claim.op.clone(),
                origin: "carry".to_string(),
                ambiguous: false,
                parent_tool_use_id: None,
                project_dir: canonical_dir.as_str().to_string(),
                at,
            });
            spans.push(row_spans);
        }
    }
    (rows, spans)
}

/// The `files:` line both landing receipts carry — the per-file stats as
/// compact JSON, which the deck's receipt blocks parse back into their
/// expandable row list.
///
/// A local Serialize struct fixes the key order (declaration order) so the
/// durable string is stable and readable; `serde_json::json!` would sort the
/// keys alphabetically. One writer for the one line format, so the commit and
/// join receipts cannot drift apart in their bytes.
pub(crate) fn receipt_files_line(files: &[tugchanges_core::FileStat]) -> String {
    #[derive(serde::Serialize)]
    struct ReceiptFile<'a> {
        path: &'a str,
        status: &'a str,
        added: u32,
        removed: u32,
    }
    let entries: Vec<ReceiptFile> = files
        .iter()
        .map(|f| ReceiptFile {
            path: &f.path,
            status: &f.status,
            added: f.added.unwrap_or(0),
            removed: f.deleted.unwrap_or(0),
        })
        .collect();
    let files_json = serde_json::to_string(&entries).unwrap_or_else(|_| "[]".to_string());
    format!("files: {files_json}")
}

/// The standard post-commit summary (Spec S02), formatted server-side so the
/// live ink row and the row restored from the shell ledger are byte-identical.
///
/// ```text
/// committed <sha[0..10]> · <N> file(s) · +<added> −<removed>
/// files: [{"path":"…","status":"modified","added":16,"removed":1}, …]
/// <full message>
/// ```
///
/// Line 0 is the fixed machine header; line 1 is a `files:` line carrying the
/// committed files' per-file stats as compact JSON (the receipt's expandable
/// freeze-dried file list); the whole commit message follows verbatim, so the
/// receipt can show up to three of its lines. `<N>` / `added` / `removed` are
/// derived from the same file set (a binary file's absent count is 0).
pub(crate) fn format_commit_summary(
    sha: &str,
    message: &str,
    files: &[tugchanges_core::FileStat],
) -> String {
    let short = &sha[..sha.len().min(10)];
    let message = message.trim();
    let count = files.len();
    let added: u64 = files.iter().map(|f| f.added.unwrap_or(0) as u64).sum();
    let removed: u64 = files.iter().map(|f| f.deleted.unwrap_or(0) as u64).sum();
    let files_line = receipt_files_line(files);
    format!("committed {short} · {count} file(s) · +{added} −{removed}\n{files_line}\n{message}")
}

/// The `/arc-join` receipt's durable summary (Spec S01).
///
/// Built like [`format_commit_summary`] and for the same reason: the header is
/// fixed so the deck's parser can claim it, `·` is U+00B7, and the message is
/// the one the join actually landed with — trimmed, never truncated, so the
/// receipt is the squash message rather than a description of it.
///
/// ```text
/// joined <sha[0..10]> · <arc> → <base> · <N> round(s)
/// fit: verified <head[0..10]> onto <base[0..10]>
/// arc: opened on <document>
/// arc: <stage> · <model> · <claude session id>
/// arc: plan <path>
/// files: [{"path":"…","status":"modified","added":16,"removed":1}, …]
/// <full message>
/// ```
///
/// The `files:` line is **omitted entirely** when `files` is empty, which is
/// also the shape every receipt written before the line existed carries. One
/// degradation, not two: the deck decides by the `files: ` prefix, so a legacy
/// row and a join with no readable file list take the same path.
///
/// The `fit:` line takes exactly that path, for exactly that reason: it sits
/// between the header and `files:`, is omitted when the arc carried no fit
/// fact, and is claimed by its own prefix rather than by its position.
///
/// The **`arc: ` lines carry the arc's own record** — the document it opened
/// on, one line per stage it rotated through, and the plan that came out —
/// and take the same path again, each claimed by its own prefix and each
/// omitted when the record has nothing to say ([B03], [B08]).
///
/// One prefix for all three, rather than a bare `opened on `/`plan `/stage
/// spelling: a bare `plan ` prefix would eat a squash message whose first
/// word is *plan*, which is a message a human writes. `arc: ` is one token no
/// commit subject reaches by accident, and it makes the record read as one
/// run rather than three unrelated spellings.
///
/// The stage line's third field is the stage's **claude session id**, exactly
/// as [`crate::feeds::arc_runner`]'s own `format_arc_receipt` writes it. The
/// deck prints what the stage cost rather than the id, but the cost is a
/// lookup the client makes *through* the id and not a figure the server holds
/// at join time — so the id is what the durable string carries, and a receipt
/// restored weeks later resolves the same way the live one did.
pub(crate) struct JoinSummary<'a> {
    pub sha: &'a str,
    pub arc: &'a str,
    pub base: &'a str,
    pub rounds: u32,
    pub message: &'a str,
    pub files: &'a [tugchanges_core::FileStat],
    pub fit: Option<&'a tugarc_core::log::FitFact>,
    /// The arc's record as the log had it **before** the join ran. A join
    /// appends its own terminal line and deletes the branch, so a read taken
    /// afterwards resets the generation and returns nothing — the same reason
    /// the round count and the owner key are read ahead of the join.
    pub record: Option<&'a tugarc_core::ArcRecord>,
}

/// Format the join receipt's durable summary — the shape and the reasoning
/// for every line of it are on [`JoinSummary`].
pub(crate) fn format_join_summary(summary: &JoinSummary<'_>) -> String {
    let &JoinSummary {
        sha,
        arc,
        base,
        rounds,
        message,
        files,
        fit,
        record,
    } = summary;
    let short = &sha[..sha.len().min(10)];
    let message = message.trim();
    let header = format!("joined {short} · {arc} → {base} · {rounds} round(s)");
    let mut lines = vec![header];
    if let Some(fit) = fit {
        let word = if fit.current { "verified" } else { "stale" };
        let head = &fit.head[..fit.head.len().min(10)];
        let onto = &fit.base[..fit.base.len().min(10)];
        lines.push(format!("fit: {word} {head} onto {onto}"));
    }
    if let Some(record) = record {
        if let Some(document) = record.document.as_ref() {
            lines.push(format!("arc: opened on {document}"));
        }
        for line in &record.stages {
            lines.push(format!(
                "arc: {} · {} · {}",
                line.stage.as_str(),
                line.model.as_deref().unwrap_or("account default"),
                line.session_id,
            ));
        }
        if let Some(plan) = record.plan.as_ref() {
            lines.push(format!("arc: plan {plan}"));
        }
    }
    if !files.is_empty() {
        lines.push(receipt_files_line(files));
    }
    lines.push(message.to_string());
    lines.join("\n")
}

/// How many conflicting paths a refused join's receipt header names before it
/// counts the rest.
const REFUSED_PATHS_SHOWN: usize = 6;

/// The conflicting paths, named up to [`REFUSED_PATHS_SHOWN`] and counted
/// after: `a, b (+3 more)`.
fn refused_paths(conflicts: &[String]) -> String {
    let shown: Vec<&str> = conflicts
        .iter()
        .take(REFUSED_PATHS_SHOWN)
        .map(String::as_str)
        .collect();
    let mut out = shown.join(", ");
    if conflicts.len() > REFUSED_PATHS_SHOWN {
        out.push_str(&format!(
            " (+{} more)",
            conflicts.len() - REFUSED_PATHS_SHOWN
        ));
    }
    out
}

/// The durable receipt of a join that landed nothing.
///
/// The header names the conflicting paths itself, because the header is what
/// the model's `tug:landings` line carries for it: a refused join is the one
/// `/arc-join` row whose header does not start `joined`, so it reads as that
/// line whole. The body says what did not happen and the one act that clears
/// it.
pub(crate) fn format_join_refused_summary(arc: &str, base: &str, conflicts: &[String]) -> String {
    let header = if conflicts.is_empty() {
        format!("join refused · {arc} → {base} · it made no commit")
    } else {
        let noun = if conflicts.len() == 1 {
            "path"
        } else {
            "paths"
        };
        format!(
            "join refused · {arc} → {base} · conflicts in {} {noun}: {}",
            conflicts.len(),
            refused_paths(conflicts)
        )
    };
    format!(
        "{header}\nNothing landed on {base}; the arc's worktree and branch are unchanged. Replay it with `tugtool arc replay {arc}`, resolve the paths it stops on, finish with `tugtool arc replay {arc} --continue`, and join again."
    )
}

/// The sentence the shade shows for a join that landed nothing.
pub(crate) fn join_refused_detail(arc: &str, base: &str, conflicts: &[String]) -> String {
    if conflicts.is_empty() {
        return format!(
            "Cannot join: the join of arc '{arc}' onto '{base}' made no commit, and nothing landed."
        );
    }
    let noun = if conflicts.len() == 1 {
        "path"
    } else {
        "paths"
    };
    format!(
        "Cannot join: arc '{arc}' conflicts with '{base}' in {} {noun} ({}), and nothing landed. Replay it with `tugtool arc replay {arc}`, resolve the paths it stops on, and finish with `--continue`.",
        conflicts.len(),
        refused_paths(conflicts)
    )
}

/// The per-file stats for a landing commit — the receipt's file list.
///
/// Read with the **same flags the row expansion fetches with** — the
/// `diff-tree --no-commit-id --root -M` of [`super::git::build_commit_diff_snapshot`],
/// which `git-diff-store.ts` documents as its `commit` flavor: "one commit
/// against its first parent". Every flag is load-bearing for that parity:
/// `-M` makes a rename one row here and one row there rather than two here and
/// one there, `--root` covers a root commit by diffing it against the empty
/// tree. Matching them makes the summary's list and the rows it expands into
/// the same object by construction.
///
/// The spelling parity the two reads need used to be bought with
/// `core.quotepath=false`; it is the `-z` door's now, and total rather than
/// partial — the reasoning is on the door itself ([B01]).
///
/// `-r` is explicit because `diff-tree` does not recurse by default: `-p` and
/// `--numstat` imply it, but `--name-status` does not, so without it the
/// status read reports top-level directories (`M  tugrust`) and every file
/// falls through to the "modified" default — a created or deleted file in a
/// join would be labelled wrong.
///
/// Either read failing yields an empty vec, which omits the `files:` line
/// rather than asserting a commit changed nothing.
pub(crate) async fn landing_file_stats(dir: &Path, sha: &str) -> Vec<tugchanges_core::FileStat> {
    const SHAPE: [&str; 5] = ["diff-tree", "--no-commit-id", "--root", "-r", "-M"];
    let mut numstat: Vec<&str> = SHAPE.to_vec();
    numstat.extend_from_slice(&["--numstat", sha]);
    let mut name_status: Vec<&str> = SHAPE.to_vec();
    name_status.extend_from_slice(&["--name-status", sha]);
    super::git::git_file_stats(dir, &numstat, &name_status)
        .await
        .unwrap_or_default()
}

/// The `/arc-discard` receipt's durable summary (Spec S02).
///
/// A discard has no commit to name, so its identity is the arc and the size
/// of what it destroyed; the body is the round subjects the discard preflight
/// showed, which makes the receipt a record of exactly what the confirm took.
/// A clean arc renders the header line alone.
///
/// `files` is the arc's **range** diff (`base...branch`), which is what
/// `ArcDetail.files` holds — the files the arc touched, committed or not.
/// The word is plain `file(s)` for that reason: calling them dirty would name
/// a worktree state most of them are not in.
pub(crate) fn format_discard_summary(
    arc: &str,
    rounds: u32,
    files: u32,
    round_subjects: &[String],
    documents_kept: Option<&str>,
) -> String {
    // The verb leads and the count follows it bare. The header used to read
    // `released … · discarded N round(s)`, which said the act twice once the
    // verb itself became `discarded`.
    let mut header = format!("discarded {arc} · {rounds} round(s)");
    if files > 0 {
        header.push_str(&format!(", {files} file(s)"));
    }
    let mut lines: Vec<String> = round_subjects.to_vec();
    // The documents are not the work, and they outlive the arc: a discarded
    // arc's brief and plan are the only trace of decisions the user may want
    // back, so the receipt says they are still there ([P11]).
    if documents_kept.is_some() {
        lines.push(format!("Its documents stay at .tug/arcs/{arc}/."));
    }
    if lines.is_empty() {
        return header;
    }
    format!("{header}\n{}", lines.join("\n"))
}

/// The documents-delete receipt: what was removed, and where it was kept.
///
/// The discard's summary says the documents *stay*; this one is the other
/// half of that sentence. `.tug/` is excluded from git, so the copy the
/// engine archived before the delete is the only one, and the receipt names
/// the verb that reads it back rather than leaving the user to believe the
/// documents are gone. The files are named rather than counted for the same
/// reason a discard names its round subjects: a count cannot be checked
/// against afterwards.
pub(crate) fn format_delete_documents_summary(arc: &str, files: &[String]) -> String {
    let header = format!("deleted the documents for {arc}");
    let mut lines = Vec::new();
    if !files.is_empty() {
        lines.push(format!("Removed .tug/arcs/{arc}/: {}", files.join(", ")));
    }
    lines.push(format!(
        "Kept in the arc archive; `tugtool arc show {arc} --document <kind>` reads them back."
    ));
    format!("{header}\n{}", lines.join("\n"))
}

/// What a `/push` landed: the branch, where it went, and the commits that
/// moved with it.
///
/// `before` is the upstream's sha as it stood before the push, or the literal
/// `(new)` when the branch had no upstream and this push set one — there is
/// no "before" in that case, and a zero sha would read as one. `subjects` is
/// newest-first and empty for a `(new)` push, where every commit on the
/// branch is arriving and listing them all would say nothing about the push.
#[derive(Debug, Clone)]
pub(crate) struct PushReceipt {
    pub(crate) branch: String,
    pub(crate) upstream: String,
    pub(crate) before: String,
    pub(crate) after: String,
    pub(crate) commits: u32,
    pub(crate) subjects: Vec<String>,
}

/// The literal `before` for a branch whose upstream this push is creating.
pub(crate) const PUSH_BEFORE_NEW: &str = "(new)";

/// How long a push may take before it is killed. A push that has not finished
/// in two minutes is waiting on something no card can show — a credential
/// prompt git was told not to raise, a stalled TLS handshake — and the honest
/// answer is to say the wait ended rather than to leave the verb pending for
/// as long as the network cares to take.
const PUSH_TIMEOUT: std::time::Duration = std::time::Duration::from_secs(120);

/// Push the checkout's current branch to `origin`, and report what moved.
///
/// Refusals before any network work, because each is a thing the user should
/// read rather than a push that fails slowly: a detached HEAD has no branch
/// to push, and a branch already level with its upstream has nothing to send.
/// A branch with no upstream is not a refusal — it is a `--set-upstream`
/// push, which is what the first push of a branch means.
///
/// `GIT_TERMINAL_PROMPT=0` is the load-bearing env: the card's shell has no
/// TTY ([D111]), so a git that decided to ask for a credential would block
/// until the timeout with nothing on screen. With the prompt refused it fails
/// immediately and its stderr is the error the card shows. `PATH` is the login
/// PATH for the opposite reason — a credential helper git needs is on the
/// user's PATH and not on a GUI-launched process's ([Q01]).
pub(crate) async fn run_changeset_push(dir: &Path) -> Result<PushReceipt, String> {
    let branch = git_stdout(dir, &["rev-parse", "--abbrev-ref", "HEAD"])
        .await
        .ok_or_else(|| "cannot read the current branch".to_string())?;
    if branch == "HEAD" || branch.is_empty() {
        return Err("HEAD is detached — there is no branch to push".to_string());
    }

    let upstream = git_stdout(
        dir,
        &["rev-parse", "--abbrev-ref", "--symbolic-full-name", "@{u}"],
    )
    .await
    .filter(|s| !s.is_empty());
    let set_upstream = upstream.is_none();

    // With an upstream, ask how far ahead the branch is and refuse a push
    // that would send nothing. `--left-right --count` prints "<ahead>\t<behind>".
    let before = if let Some(upstream) = upstream.as_deref() {
        let counts = git_stdout(dir, &["rev-list", "--left-right", "--count", "HEAD...@{u}"])
            .await
            .unwrap_or_default();
        let ahead: u32 = counts
            .split_whitespace()
            .next()
            .and_then(|n| n.parse().ok())
            .unwrap_or(0);
        if ahead == 0 {
            return Err(format!("Nothing to push — {branch} is at {upstream}"));
        }
        git_stdout(dir, &["rev-parse", "@{u}"])
            .await
            .unwrap_or_else(|| PUSH_BEFORE_NEW.to_string())
    } else {
        PUSH_BEFORE_NEW.to_string()
    };

    let mut command = tokio::process::Command::from(tugcore::git_command());
    command
        .env("PATH", tuggram::probe_login_path())
        .env("GIT_TERMINAL_PROMPT", "0")
        .current_dir(dir)
        // The timeout below abandons the future, and abandoning it has to kill
        // the process rather than orphan a git that is still talking to a
        // remote nobody is listening to any more.
        .kill_on_drop(true)
        .arg("push")
        .arg("--porcelain");
    if set_upstream {
        command.arg("--set-upstream");
    }
    command.arg("origin").arg(&branch);

    let child = command
        .stdout(std::process::Stdio::piped())
        .stderr(std::process::Stdio::piped())
        .spawn()
        .map_err(|e| format!("cannot run git push: {e}"))?;
    let output = match tokio::time::timeout(PUSH_TIMEOUT, child.wait_with_output()).await {
        Ok(result) => result.map_err(|e| format!("git push failed: {e}"))?,
        Err(_) => {
            return Err("push timed out after 120 s".to_string());
        }
    };
    if !output.status.success() {
        let stderr = String::from_utf8_lossy(&output.stderr);
        let detail = stderr
            .lines()
            .rfind(|l| !l.trim().is_empty())
            .unwrap_or("git push failed")
            .trim()
            .to_string();
        return Err(detail);
    }

    // The upstream's name is read again after the push, because a
    // `--set-upstream` push is what created it.
    let upstream = match upstream {
        Some(upstream) => upstream,
        None => git_stdout(
            dir,
            &["rev-parse", "--abbrev-ref", "--symbolic-full-name", "@{u}"],
        )
        .await
        .unwrap_or_else(|| format!("origin/{branch}")),
    };
    let after = git_stdout(dir, &["rev-parse", "HEAD"])
        .await
        .ok_or_else(|| "cannot read HEAD after the push".to_string())?;
    let subjects = if before == PUSH_BEFORE_NEW {
        Vec::new()
    } else {
        git_stdout(dir, &["log", "--format=%s", &format!("{before}..{after}")])
            .await
            .map(|s| s.lines().map(str::to_string).collect())
            .unwrap_or_default()
    };
    let commits = if before == PUSH_BEFORE_NEW {
        git_stdout(dir, &["rev-list", "--count", "HEAD"])
            .await
            .and_then(|s| s.parse().ok())
            .unwrap_or(0)
    } else {
        subjects.len() as u32
    };

    Ok(PushReceipt {
        branch,
        upstream,
        before,
        after,
        commits,
        subjects,
    })
}

/// The `/push` receipt's durable summary (Spec S01).
///
/// Built like [`format_commit_summary`] and for the same reason: the header is
/// fixed so the deck's parser can claim it, `·` is U+00B7, `→` is U+2192, and
/// the live row and the row restored from the shell ledger are byte-identical.
///
/// ```text
/// pushed <branch> → <upstream> · <N> commit(s) · <before[0..10]>..<after[0..10]>
/// <subject of each pushed commit, newest first, one per line>
/// ```
///
/// A `(new)` push carries no subjects, so the summary is the header alone.
pub(crate) fn format_push_summary(receipt: &PushReceipt) -> String {
    let short = |sha: &str| -> String {
        if sha == PUSH_BEFORE_NEW {
            sha.to_string()
        } else {
            sha[..sha.len().min(10)].to_string()
        }
    };
    let header = format!(
        "pushed {} → {} · {} commit(s) · {}..{}",
        receipt.branch,
        receipt.upstream,
        receipt.commits,
        short(&receipt.before),
        short(&receipt.after),
    );
    if receipt.subjects.is_empty() {
        return header;
    }
    format!("{header}\n{}", receipt.subjects.join("\n"))
}

/// How many characters of a landing's subject the model is shown.
const LANDING_SUBJECT_LEN: usize = 72;
/// How many of a landing's paths the model is shown.
const LANDING_PATHS_SHOWN: usize = 6;
/// How many landings one block lists; older ones are counted, not listed.
const LANDING_LINES_SHOWN: usize = 12;

/// One landing, as the model reads it in the `tug:landings` block — derived
/// from the `(command, output)` pair the shell ledger holds, by parsing the
/// durable summaries the receipt writers above already persist.
///
/// The line is the receipt's header, the subject and a capped path list where
/// the receipt has them, and the one consequence the model must update on,
/// after a final ` — `. Every consequence starts with one of
/// [`tugcore::session_transcript::LANDING_CONSEQUENCE_PREFIXES`], which is how
/// `tugtool session show` tells a consequence from an em dash the user wrote.
///
/// `None` for a command that is not told, for an empty output, and for an
/// arc picked back up, which is not an ending. A told command whose header is
/// not the one its writer prints falls back to that first line, so a landing
/// is never silently left out.
pub(crate) fn landing_model_line(command: &str, output: &str) -> Option<String> {
    let [committed, upstream, gone, finished] =
        tugcore::session_transcript::LANDING_CONSEQUENCE_PREFIXES;
    let mut lines = output.lines();
    let header = lines.next().filter(|h| !h.trim().is_empty())?;
    let rest: Vec<&str> = lines.collect();
    let expected = match command {
        "/commit" => "committed ",
        "/push" => "pushed ",
        "/arc-join" => "joined ",
        "/arc-discard" => "discarded ",
        "/arc-run" => "arc ",
        _ => return None,
    };
    if !header.starts_with(expected) {
        return Some(format!("- {header}"));
    }
    let line = match command {
        "/commit" => {
            let files = rest.first().and_then(|l| l.strip_prefix("files: "));
            let message = if files.is_some() {
                rest.get(1)
            } else {
                rest.first()
            };
            format!(
                "- {header}{}{} — {committed} and no longer uncommitted in the working tree",
                landing_subject(message.copied()),
                landing_paths(files),
            )
        }
        "/push" => format!("- {header} — {upstream} these commits"),
        "/arc-join" => {
            let files = rest.iter().find_map(|l| l.strip_prefix("files: "));
            let message = rest.iter().copied().find(|l| {
                !(l.starts_with("fit: ") || l.starts_with("arc: ") || l.starts_with("files: "))
            });
            let base = header
                .split_once("→ ")
                .and_then(|(_, after)| after.split_once(" · "))
                .map(|(base, _)| base);
            let consequence = match base {
                Some(base) => format!("{gone}; its work is on {base}"),
                None => gone.to_string(),
            };
            format!(
                "- {header}{}{} — {consequence}",
                landing_subject(message),
                landing_paths(files),
            )
        }
        "/arc-discard" => format!("- {header} — {gone} and its work was not landed"),
        _ => {
            if header.starts_with("arc picked back up") {
                return None;
            }
            if header.starts_with("arc complete") {
                format!(
                    "- {header} — {finished}; the worktree and branch stay until the user joins or discards it"
                )
            } else if rest.contains(&"there is nothing to resume") {
                format!("- {header} — there is nothing to resume")
            } else {
                format!("- {header}")
            }
        }
    };
    Some(line)
}

/// ` · "<subject>"`, cut to [`LANDING_SUBJECT_LEN`] characters, or nothing
/// when the receipt carries no message line.
fn landing_subject(message: Option<&str>) -> String {
    let Some(subject) = message.map(str::trim).filter(|s| !s.is_empty()) else {
        return String::new();
    };
    let subject = if subject.chars().count() > LANDING_SUBJECT_LEN {
        let kept: String = subject.chars().take(LANDING_SUBJECT_LEN).collect();
        format!("{kept}…")
    } else {
        subject.to_string()
    };
    format!(" · \"{subject}\"")
}

/// ` — paths: a, b (+K more)` from a receipt's `files: ` JSON, or nothing
/// when there is no such line or it does not parse.
fn landing_paths(files_json: Option<&str>) -> String {
    #[derive(serde::Deserialize)]
    struct ReceiptPath {
        path: String,
    }
    let Some(files) = files_json
        .and_then(|json| serde_json::from_str::<Vec<ReceiptPath>>(json).ok())
        .filter(|files| !files.is_empty())
    else {
        return String::new();
    };
    let shown: Vec<&str> = files
        .iter()
        .take(LANDING_PATHS_SHOWN)
        .map(|f| f.path.as_str())
        .collect();
    let mut out = format!(" — paths: {}", shown.join(", "));
    if files.len() > LANDING_PATHS_SHOWN {
        out.push_str(&format!(" (+{} more)", files.len() - LANDING_PATHS_SHOWN));
    }
    out
}

/// The `tug:landings` block for a line's untold rows, oldest first: the
/// marker, the heading, then one line per landing — the newest
/// [`LANDING_LINES_SHOWN`], after a count of any older ones. `None` when no
/// row yields a line, so a message with nothing to tell carries no block.
pub(crate) fn build_landings_block(
    rows: &[crate::shell_ledger::ShellExchangeRow],
) -> Option<String> {
    use tugcore::session_transcript::{LANDINGS_HEADING, LANDINGS_MARKER};
    let lines: Vec<String> = rows
        .iter()
        .filter_map(|row| landing_model_line(&row.command, &row.output))
        .collect();
    if lines.is_empty() {
        return None;
    }
    let mut block = vec![LANDINGS_MARKER.to_string(), LANDINGS_HEADING.to_string()];
    let hidden = lines.len().saturating_sub(LANDING_LINES_SHOWN);
    if hidden > 0 {
        block.push(format!("- … and {hidden} earlier landing(s) not listed"));
    }
    block.extend(lines.into_iter().skip(hidden));
    Some(block.join("\n"))
}

/// Run a git command at `dir`, returning trimmed stdout on success, `None`
/// on any failure.
pub(crate) async fn git_stdout(dir: &Path, args: &[&str]) -> Option<String> {
    let output = tokio::process::Command::from(tugcore::git_command())
        // Same scrub as the engine's `git_output` — a per-process context
        // override must never skew a diff this side reads ([P06]).
        .env_remove("GIT_DIFF_OPTS")
        .arg("-C")
        .arg(dir)
        .args(args)
        .output()
        .await
        .ok()?;
    if output.status.success() {
        Some(String::from_utf8_lossy(&output.stdout).trim().to_string())
    } else {
        None
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::session_ledger::FileEventRow;
    use std::path::PathBuf;

    /// **The re-audit's fact on the wire.** Every field the board holds is
    /// carried — the run, its phase and trigger, each surface with its clock,
    /// and the run that last ended — and a board with nothing to say puts
    /// nothing on the entry.
    #[test]
    fn wire_restamp_carries_the_whole_run() {
        use crate::feeds::base_motion::{
            EndedRun, QuietFact, ReauditPhase, ReauditTrigger, RestampRun, SurfaceRow,
        };
        let since = std::time::UNIX_EPOCH + std::time::Duration::from_secs(1_800_000_000);
        let trigger = ReauditTrigger {
            sha: "9ac1e0f2aa".to_string(),
            subject: "Draw the lid".to_string(),
            arc: Some("lid".to_string()),
        };
        let row = SurfaceRow {
            name: "rust".to_string(),
            status: "pass",
            passed: Some(3),
            total: Some(4),
            unit: Some("test"),
            reused: true,
            ms: Some(1500),
            started: Some(since),
            title: Some("t".to_string()),
            message: Some("m".to_string()),
        };
        let fact = QuietFact {
            running: Some(RestampRun::for_test(
                since,
                "run-2",
                ReauditPhase::Verifying,
                trigger.clone(),
                vec![row.clone()],
            )),
            waiting: None,
            seated_why: None,
            last: Some(EndedRun {
                run_id: "run-1".to_string(),
                trigger,
                surfaces: vec![row],
                since,
                ended: since,
                state: "verified",
                why: None,
            }),
            ink: None,
        };
        let wire = wire_restamp(fact).expect("a running fact is said");
        assert_eq!(wire.run_id.as_deref(), Some("run-2"));
        assert_eq!(wire.phase.as_deref(), Some("verifying"));
        assert!(wire.running_since.is_some() && wire.deadline.is_some());
        let trigger = wire.trigger.expect("the trigger");
        assert_eq!(
            (
                trigger.sha.as_str(),
                trigger.subject.as_str(),
                trigger.arc.as_deref()
            ),
            ("9ac1e0f2aa", "Draw the lid", Some("lid"))
        );
        assert_eq!(wire.surfaces.len(), 1);
        let surface = &wire.surfaces[0];
        assert_eq!(surface.name, "rust");
        assert_eq!(surface.status, "pass");
        assert_eq!(
            (surface.passed, surface.total, surface.ms),
            (Some(3), Some(4), Some(1500))
        );
        assert_eq!(
            (surface.unit.as_deref(), surface.reused),
            (Some("test"), true)
        );
        assert!(
            surface
                .started_at
                .as_deref()
                .is_some_and(|at| at.starts_with("2027-"))
        );
        assert_eq!(surface.title.as_deref(), Some("t"));
        assert_eq!(surface.message.as_deref(), Some("m"));
        assert_eq!(wire.last_run_id.as_deref(), Some("run-1"));

        assert_eq!(wire_restamp(QuietFact::default()), None);

        // A wait, with nothing running, says what it waits on under the run
        // id the run will take.
        let waiting = QuietFact {
            waiting: Some(crate::feeds::base_motion::QuietWait {
                run_id: "run-3".to_string(),
                since,
                why: "waiting for the arc's worktree to be clean".to_string(),
                trigger: ReauditTrigger {
                    sha: "abc".to_string(),
                    ..ReauditTrigger::default()
                },
            }),
            ..QuietFact::default()
        };
        let wire = wire_restamp(waiting).expect("a wait is said");
        assert_eq!(wire.phase.as_deref(), Some("waiting"));
        assert_eq!(wire.run_id.as_deref(), Some("run-3"));
        assert_eq!(
            wire.waiting.as_deref(),
            Some("waiting for the arc's worktree to be clean")
        );
        assert!(wire.waiting_since.is_some());
        assert!(wire.running_since.is_none());
        assert_eq!(wire.trigger.map(|t| t.sha).as_deref(), Some("abc"));
    }

    use tugcore::test_fixtures::git::{GitFixture, git};

    /// A real repo with one commit; canonicalized so event project_dir
    /// strings match what `repo_root_for` resolves.
    fn init_repo() -> (tempfile::TempDir, PathBuf) {
        let dir = tempfile::tempdir().expect("tempdir");
        let root = tugcore::pathform::resolve_to_claude_form(dir.path());
        GitFixture::init(&root);
        std::fs::write(root.join("committed.txt"), "base\n").unwrap();
        git(&root, &["add", "."]);
        git(&root, &["commit", "-q", "-m", "base commit"]);
        (dir, root)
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

    /// Spans as the relay actually writes them: from an `Edit`'s own
    /// `old_string`/`new_string`, context lines and all. A fixture that mints
    /// an anchor from the *added* text instead tests a shape production never
    /// produces — which is how hunk-aware SHARED shipped green and placed
    /// nothing in the field.
    fn edit_spans_for(
        path: &Path,
        old_string: &str,
        new_string: &str,
    ) -> Vec<crate::session_ledger::FileEventSpan> {
        super::super::attribution::spans_for_tool_input(
            "Edit",
            &serde_json::json!({
                "file_path": path.to_string_lossy(),
                "old_string": old_string,
                "new_string": new_string,
            }),
        )
    }

    /// The feed's half of M03: two sessions in one file, each with anchors
    /// placing it in a different hunk, compose as co-owners without SHARED —
    /// and each carries its own hunks on the wire for the picker's default
    /// election. The verdict and its ids come from the async diff spelling,
    /// so this also exercises Spec S06's agreement from the feed side.
    ///
    /// The spans come through `spans_for_tool_input`, so an `own_hunks` that
    /// is a strict subset here is the same shape the badge renders from.
    #[tokio::test]
    async fn compose_reads_disjoint_regions_of_one_file_as_uncontended() {
        let (_dir, root) = init_repo();
        let original: String = (1..=60).map(|n| format!("line{n:03}\n")).collect();
        std::fs::write(root.join("both.txt"), &original).unwrap();
        git(&root, &["add", "both.txt"]);
        git(&root, &["commit", "-q", "-m", "long file"]);
        let edited = original
            .replace("line005\n", "TOP-EDIT\n")
            .replace("line050\n", "BOTTOM-EDIT\n");
        std::fs::write(root.join("both.txt"), &edited).unwrap();

        let ledger = SessionLedger::open_in_memory().unwrap();
        for (i, (session, old, new)) in [
            (
                "sess-alpha",
                "line004\nline005\nline006",
                "line004\nTOP-EDIT\nline006",
            ),
            (
                "sess-beta",
                "line049\nline050\nline051",
                "line049\nBOTTOM-EDIT\nline051",
            ),
        ]
        .into_iter()
        .enumerate()
        {
            ledger
                .record_spawn(
                    tugcore::engine::Engine::default(),
                    session,
                    "ws",
                    &root.to_string_lossy(),
                    "card",
                    0,
                    session,
                    None,
                )
                .unwrap();
            let mut row = event(session, &format!("tu-{i}"), &root.join("both.txt"), &root);
            // The file is tracked, so the row must post-date its commit.
            row.at = 9_000_000_000_000;
            let spans = edit_spans_for(&root.join("both.txt"), old, new);
            ledger.record_file_event_with_spans(&row, &spans).unwrap();
        }

        let snapshot = compose_snapshot(&root, Some(&ledger)).await.expect("repo");
        let files: Vec<&ChangesetFile> = snapshot
            .changesets
            .iter()
            .filter_map(|entry| match entry {
                ChangesetEntry::Session { files, .. } => files.first(),
                _ => None,
            })
            .collect();
        assert_eq!(files.len(), 2, "both sessions own the file");
        for file in &files {
            assert_eq!(file.path, "both.txt");
            assert!(!file.shared, "disjoint regions do not contend");
            assert_eq!(file.own_hunks.len(), 1, "one region each");
            assert!(file.contested_hunks.is_empty());
        }
        assert_ne!(
            files[0].own_hunks, files[1].own_hunks,
            "and the regions are different ones"
        );
    }

    /// A 60-line tracked file dirtied in three regions, with `sess-lander`
    /// having written the top one and `sess-keeper` the other two. Every row
    /// is stamped now, so each is behind the cut of any commit made after it.
    fn seed_three_regions_two_owners(root: &Path) -> SessionLedger {
        let original: String = (1..=60).map(|n| format!("line{n:03}\n")).collect();
        std::fs::write(root.join("three.txt"), &original).unwrap();
        git(root, &["add", "three.txt"]);
        git(root, &["commit", "-q", "-m", "long file"]);
        let edited = original
            .replace("line005\n", "TOP-EDIT\n")
            .replace("line030\n", "MIDDLE-EDIT\n")
            .replace("line050\n", "BOTTOM-EDIT\n");
        std::fs::write(root.join("three.txt"), &edited).unwrap();

        let ledger = SessionLedger::open_in_memory().unwrap();
        for session in ["sess-lander", "sess-keeper"] {
            ledger
                .record_spawn(
                    tugcore::engine::Engine::default(),
                    session,
                    "ws",
                    &root.to_string_lossy(),
                    "card",
                    0,
                    session,
                    None,
                )
                .unwrap();
        }
        for (i, (session, old, new)) in [
            (
                "sess-lander",
                "line004\nline005\nline006",
                "line004\nTOP-EDIT\nline006",
            ),
            (
                "sess-keeper",
                "line029\nline030\nline031",
                "line029\nMIDDLE-EDIT\nline031",
            ),
            (
                "sess-keeper",
                "line049\nline050\nline051",
                "line049\nBOTTOM-EDIT\nline051",
            ),
        ]
        .into_iter()
        .enumerate()
        {
            let mut row = event(session, &format!("tu-{i}"), &root.join("three.txt"), root);
            row.at = crate::session_ledger::now_millis() + i as i64;
            let spans = edit_spans_for(&root.join("three.txt"), old, new);
            ledger.record_file_event_with_spans(&row, &spans).unwrap();
        }
        ledger
    }

    /// Land the given hunks of `three.txt` and nothing else, through the
    /// engine's hunk election.
    fn land_hunks_of_three(root: &Path, ids: &[String]) {
        let mut hunks = std::collections::BTreeMap::new();
        hunks.insert("three.txt".to_string(), ids.to_vec());
        tugchanges_core::commit(tugchanges_core::CommitOptions {
            project: Some(root.to_path_buf()),
            message: "land part of the file".to_string(),
            paths: Some(vec!["three.txt".to_string()]),
            hunks: Some(hunks),
            ..Default::default()
        })
        .expect("the partial landing succeeds");
    }

    /// Every session entry's row for `three.txt`, with the session that owns it.
    fn three_rows(snapshot: &ChangesetSnapshot) -> Vec<(String, ChangesetFile)> {
        snapshot
            .changesets
            .iter()
            .filter_map(|entry| match entry {
                ChangesetEntry::Session {
                    owner_id, files, ..
                } => files
                    .iter()
                    .find(|f| f.path == "three.txt")
                    .map(|f| (owner_id.clone(), f.clone())),
                _ => None,
            })
            .collect()
    }

    /// The report, at the feed: two sessions share a file, one lands its one
    /// hunk, and the other's two hunks stay its own — attributed, naming no
    /// co-owner, and not SHARED.
    #[tokio::test]
    async fn compose_keeps_a_co_owners_hunks_attributed_after_a_partial_landing() {
        let (_dir, root) = init_repo();
        let ledger = seed_three_regions_two_owners(&root);
        let ids: Vec<String> = tugchanges_core::file_hunks(&root, "three.txt")
            .unwrap()
            .into_iter()
            .map(|h| h.id)
            .collect();
        assert_eq!(ids.len(), 3);

        let before = compose_snapshot(&root, Some(&ledger)).await.expect("repo");
        let rows = three_rows(&before);
        assert_eq!(rows.len(), 2, "both sessions own the file: {rows:?}");
        for (owner, file) in &rows {
            assert!(!file.shared, "disjoint regions do not contend");
            let expected = if owner == "sess-lander" { 1 } else { 2 };
            assert_eq!(file.own_hunks.len(), expected, "{owner}");
        }

        land_hunks_of_three(&root, &ids[..1]);

        let after = compose_snapshot(&root, Some(&ledger)).await.expect("repo");
        assert!(
            after.unattributed.iter().all(|f| f.path != "three.txt"),
            "the remainder must not be orphaned: {:?}",
            after.unattributed
        );
        let rows = three_rows(&after);
        assert_eq!(rows.len(), 1, "the lander's work is committed: {rows:?}");
        let (owner, file) = &rows[0];
        assert_eq!(owner, "sess-keeper");
        assert!(!file.shared);
        assert!(file.shared_with.is_empty(), "{:?}", file.shared_with);
        assert!(file.contested_hunks.is_empty());
    }

    /// The 60-line `three.txt` committed and then dirtied in three regions,
    /// with one proof row per entry of `rows`, each carrying the spans of
    /// every `(replaced, written)` edit it names.
    fn three_regions_with_rows(root: &Path, rows: &[(&str, &[(&str, &str)])]) -> SessionLedger {
        let original: String = (1..=60).map(|n| format!("line{n:03}\n")).collect();
        std::fs::write(root.join("three.txt"), &original).unwrap();
        git(root, &["add", "three.txt"]);
        git(root, &["commit", "-q", "-m", "long file"]);
        let edited = original
            .replace("line005\n", "TOP-EDIT\n")
            .replace("line030\n", "MIDDLE-EDIT\n")
            .replace("line050\n", "BOTTOM-EDIT\n");
        std::fs::write(root.join("three.txt"), &edited).unwrap();

        let ledger = SessionLedger::open_in_memory().unwrap();
        for (i, (session, edits)) in rows.iter().enumerate() {
            if rows[..i].iter().all(|(seen, _)| seen != session) {
                ledger
                    .record_spawn(
                        tugcore::engine::Engine::default(),
                        session,
                        "ws",
                        &root.to_string_lossy(),
                        "card",
                        0,
                        session,
                        None,
                    )
                    .unwrap();
            }
            let mut row = event(session, &format!("tu-{i}"), &root.join("three.txt"), root);
            row.at = crate::session_ledger::now_millis() + i as i64;
            let mut spans: Vec<crate::session_ledger::FileEventSpan> = edits
                .iter()
                .flat_map(|(old, new)| edit_spans_for(&root.join("three.txt"), old, new))
                .collect();
            for (seq, span) in spans.iter_mut().enumerate() {
                span.seq = seq as i64;
            }
            ledger.record_file_event_with_spans(&row, &spans).unwrap();
        }
        ledger
    }

    /// A line a commit absorbed stays spent when the same text turns up in a
    /// later change: the anchor places in the new hunk, and the history says
    /// the row's own writing of that line already landed.
    #[tokio::test]
    async fn compose_does_not_revive_a_spent_row_for_a_readded_identical_line() {
        let (_dir, root) = init_repo();
        let ledger = three_regions_with_rows(
            &root,
            &[(
                "sess-keeper",
                &[("line004\nline005\nline006", "line004\nTOP-EDIT\nline006")],
            )],
        );
        git(&root, &["commit", "-q", "-am", "land it all"]);
        let committed = std::fs::read_to_string(root.join("three.txt")).unwrap();
        std::fs::write(
            root.join("three.txt"),
            committed.replace("line040\n", "TOP-EDIT\n"),
        )
        .unwrap();

        let snapshot = compose_snapshot(&root, Some(&ledger)).await.expect("repo");
        assert!(
            three_rows(&snapshot).is_empty(),
            "the row wrote a line that has since landed"
        );
        assert!(
            snapshot.unattributed.iter().any(|f| f.path == "three.txt"),
            "{:?}",
            snapshot.unattributed
        );
    }

    /// One row wrote two hunks and only one of them landed: the row claims the
    /// hunk still dirty, not the file, so its owner and the owner of the third
    /// hunk do not contend.
    #[tokio::test]
    async fn compose_narrows_a_row_spanning_a_landed_and_an_unlanded_hunk() {
        let (_dir, root) = init_repo();
        let ledger = three_regions_with_rows(
            &root,
            &[
                (
                    "sess-wide",
                    &[
                        ("line004\nline005\nline006", "line004\nTOP-EDIT\nline006"),
                        ("line029\nline030\nline031", "line029\nMIDDLE-EDIT\nline031"),
                    ],
                ),
                (
                    "sess-other",
                    &[("line049\nline050\nline051", "line049\nBOTTOM-EDIT\nline051")],
                ),
            ],
        );
        let ids: Vec<String> = tugchanges_core::file_hunks(&root, "three.txt")
            .unwrap()
            .into_iter()
            .map(|h| h.id)
            .collect();
        assert_eq!(ids.len(), 3);

        land_hunks_of_three(&root, &ids[..1]);

        let after = compose_snapshot(&root, Some(&ledger)).await.expect("repo");
        let rows = three_rows(&after);
        assert_eq!(rows.len(), 2, "both still hold a hunk: {rows:?}");
        for (owner, file) in &rows {
            assert!(!file.shared, "{owner}: the owners hold different hunks");
            assert!(file.contested_hunks.is_empty(), "{owner}");
            let expected = if owner == "sess-wide" {
                &ids[1]
            } else {
                &ids[2]
            };
            assert_eq!(&file.own_hunks, std::slice::from_ref(expected), "{owner}");
        }
    }

    /// One session lands two of the three hunks it wrote: the one it left is
    /// still its own, at the feed as in the sync engine.
    #[tokio::test]
    async fn compose_keeps_my_own_leftover_hunk_attributed_after_a_partial_landing() {
        let (_dir, root) = init_repo();
        let ledger = three_regions_with_rows(
            &root,
            &[
                (
                    "sess-mine",
                    &[("line004\nline005\nline006", "line004\nTOP-EDIT\nline006")],
                ),
                (
                    "sess-mine",
                    &[("line029\nline030\nline031", "line029\nMIDDLE-EDIT\nline031")],
                ),
                (
                    "sess-mine",
                    &[("line049\nline050\nline051", "line049\nBOTTOM-EDIT\nline051")],
                ),
            ],
        );
        let ids: Vec<String> = tugchanges_core::file_hunks(&root, "three.txt")
            .unwrap()
            .into_iter()
            .map(|h| h.id)
            .collect();
        assert_eq!(ids.len(), 3);

        land_hunks_of_three(&root, &[ids[0].clone(), ids[2].clone()]);

        let after = compose_snapshot(&root, Some(&ledger)).await.expect("repo");
        assert!(
            after.unattributed.iter().all(|f| f.path != "three.txt"),
            "the leftover must not be orphaned: {:?}",
            after.unattributed
        );
        let rows = three_rows(&after);
        assert_eq!(rows.len(), 1, "{rows:?}");
        assert_eq!(rows[0].0, "sess-mine");
        assert!(!rows[0].1.shared);
    }

    /// A partial commit Tug did not make — one hunk staged with `git apply
    /// --cached` and committed with plain `git commit` — leaves the remainder
    /// with the row that wrote it.
    #[tokio::test]
    async fn compose_keeps_the_remainder_attributed_after_a_partial_commit_by_plain_git() {
        let (_dir, root) = init_repo();
        let ledger = three_regions_with_rows(
            &root,
            &[(
                "sess-mine",
                &[
                    ("line004\nline005\nline006", "line004\nTOP-EDIT\nline006"),
                    ("line029\nline030\nline031", "line029\nMIDDLE-EDIT\nline031"),
                    ("line049\nline050\nline051", "line049\nBOTTOM-EDIT\nline051"),
                ],
            )],
        );
        let (diff, parsed) = tugchanges_core::file_diff_hunks(&root, "three.txt").unwrap();
        assert_eq!(parsed.len(), 3);
        let patch = tugchanges_core::filtered_patch(
            &tugchanges_core::file_header(&diff),
            &parsed,
            &[parsed[1].id.clone()].into_iter().collect(),
        )
        .unwrap();
        let scratch = tempfile::tempdir().expect("tempdir");
        let patch_path = scratch.path().join("one-hunk.diff");
        std::fs::write(&patch_path, patch).unwrap();
        git(&root, &["apply", "--cached", &patch_path.to_string_lossy()]);
        git(&root, &["commit", "-q", "-m", "land the middle by hand"]);
        assert_eq!(
            tugchanges_core::file_hunks(&root, "three.txt")
                .unwrap()
                .len(),
            2
        );

        let after = compose_snapshot(&root, Some(&ledger)).await.expect("repo");
        assert!(
            after.unattributed.iter().all(|f| f.path != "three.txt"),
            "the remainder must not be orphaned: {:?}",
            after.unattributed
        );
        let rows = three_rows(&after);
        assert_eq!(rows.len(), 1, "{rows:?}");
        assert_eq!(rows[0].0, "sess-mine");
    }

    /// The same file, the same region: still SHARED, and the wire says which
    /// hunk the contention is in.
    #[tokio::test]
    async fn compose_still_shares_a_file_two_sessions_edited_in_one_region() {
        let (_dir, root) = init_repo();
        let original: String = (1..=60).map(|n| format!("line{n:03}\n")).collect();
        std::fs::write(root.join("both.txt"), &original).unwrap();
        git(&root, &["add", "both.txt"]);
        git(&root, &["commit", "-q", "-m", "long file"]);
        std::fs::write(
            root.join("both.txt"),
            original.replace("line005\n", "TOP-EDIT\n"),
        )
        .unwrap();

        let ledger = SessionLedger::open_in_memory().unwrap();
        for (i, session) in ["sess-alpha", "sess-beta"].into_iter().enumerate() {
            ledger
                .record_spawn(
                    tugcore::engine::Engine::default(),
                    session,
                    "ws",
                    &root.to_string_lossy(),
                    "card",
                    0,
                    session,
                    None,
                )
                .unwrap();
            let mut row = event(session, &format!("tu-{i}"), &root.join("both.txt"), &root);
            row.at = 9_000_000_000_000;
            let spans = edit_spans_for(
                &root.join("both.txt"),
                "line004\nline005\nline006",
                "line004\nTOP-EDIT\nline006",
            );
            ledger.record_file_event_with_spans(&row, &spans).unwrap();
        }

        let snapshot = compose_snapshot(&root, Some(&ledger)).await.expect("repo");
        for entry in &snapshot.changesets {
            let ChangesetEntry::Session { files, .. } = entry else {
                continue;
            };
            assert!(files[0].shared, "one region, two owners");
            assert_eq!(files[0].contested_hunks, files[0].own_hunks);
        }
    }

    /// One session's evidence half places and half does not — the common
    /// field case. The badge widens (SHARED for both owners) while the
    /// election stays narrow: the half-placed owner carries only the hunk it
    /// can prove, so landing it cannot sweep up the co-owner's region.
    #[tokio::test]
    async fn compose_widens_shared_without_widening_the_election() {
        let (_dir, root) = init_repo();
        let original: String = (1..=60).map(|n| format!("line{n:03}\n")).collect();
        std::fs::write(root.join("both.txt"), &original).unwrap();
        git(&root, &["add", "both.txt"]);
        git(&root, &["commit", "-q", "-m", "long file"]);
        let edited = original
            .replace("line005\n", "TOP-EDIT\n")
            .replace("line050\n", "BOTTOM-EDIT\n");
        std::fs::write(root.join("both.txt"), &edited).unwrap();

        let ledger = SessionLedger::open_in_memory().unwrap();
        for (i, (session, old, new)) in [
            (
                "sess-alpha",
                "line004\nline005\nline006",
                "line004\nTOP-EDIT\nline006",
            ),
            (
                "sess-beta",
                "line049\nline050\nline051",
                "line049\nBOTTOM-EDIT\nline051",
            ),
        ]
        .into_iter()
        .enumerate()
        {
            ledger
                .record_spawn(
                    tugcore::engine::Engine::default(),
                    session,
                    "ws",
                    &root.to_string_lossy(),
                    "card",
                    0,
                    session,
                    None,
                )
                .unwrap();
            let mut row = event(session, &format!("tu-{i}"), &root.join("both.txt"), &root);
            row.at = 9_000_000_000_000;
            let mut spans = edit_spans_for(&root.join("both.txt"), old, new);
            if session == "sess-alpha" {
                // A second edit whose text a later write overwrote — nothing
                // in the current diff carries it, so it places nowhere.
                let mut gone = edit_spans_for(
                    &root.join("both.txt"),
                    "line029\nline030\nline031",
                    "line029\nSINCE-OVERWRITTEN\nline031",
                );
                gone[0].seq = 1;
                spans.append(&mut gone);
            }
            ledger.record_file_event_with_spans(&row, &spans).unwrap();
        }

        let snapshot = compose_snapshot(&root, Some(&ledger)).await.expect("repo");
        let mut seen = 0;
        for entry in &snapshot.changesets {
            let ChangesetEntry::Session {
                owner_id, files, ..
            } = entry
            else {
                continue;
            };
            let file = &files[0];
            assert!(file.shared, "{owner_id}: unplaceable evidence still warns");
            assert_eq!(
                file.own_hunks.len(),
                1,
                "{owner_id}: elects only what its evidence reached"
            );
            seen += 1;
        }
        assert_eq!(seen, 2, "both sessions own the file");
    }

    /// Seed one long tracked file edited in two places, and give each session
    /// an `Edit`'s worth of spans for the region named. Returns the repo.
    async fn compose_two_owners(
        placements: [(&str, &str, &str); 2],
    ) -> (tempfile::TempDir, PathBuf, SessionLedger) {
        let (dir, root) = init_repo();
        let original: String = (1..=60).map(|n| format!("line{n:03}\n")).collect();
        std::fs::write(root.join("both.txt"), &original).unwrap();
        git(&root, &["add", "both.txt"]);
        git(&root, &["commit", "-q", "-m", "long file"]);
        let edited = original
            .replace("line005\n", "TOP-EDIT\n")
            .replace("line050\n", "BOTTOM-EDIT\n");
        std::fs::write(root.join("both.txt"), &edited).unwrap();

        let ledger = SessionLedger::open_in_memory().unwrap();
        for (i, (session, old, new)) in placements.into_iter().enumerate() {
            ledger
                .record_spawn(
                    tugcore::engine::Engine::default(),
                    session,
                    "ws",
                    &root.to_string_lossy(),
                    "card",
                    0,
                    session,
                    None,
                )
                .unwrap();
            let mut row = event(session, &format!("tu-{i}"), &root.join("both.txt"), &root);
            row.at = 9_000_000_000_000;
            let spans = edit_spans_for(&root.join("both.txt"), old, new);
            ledger.record_file_event_with_spans(&row, &spans).unwrap();
        }
        (dir, root, ledger)
    }

    /// The file's row as each session sees it, by owner id.
    fn files_by_owner(snapshot: &ChangesetSnapshot) -> BTreeMap<String, ChangesetFile> {
        snapshot
            .changesets
            .iter()
            .filter_map(|entry| match entry {
                ChangesetEntry::Session {
                    owner_id, files, ..
                } => files.first().map(|f| (owner_id.clone(), f.clone())),
                _ => None,
            })
            .collect()
    }

    /// Placements for the retirement cases: alpha's edit is right there in the
    /// current diff, beta's names text nothing in the file carries.
    const ALPHA_PLACES_BETA_DOES_NOT: [(&str, &str, &str); 2] = [
        (
            "sess-alpha",
            "line004\nline005\nline006",
            "line004\nTOP-EDIT\nline006",
        ),
        (
            "sess-beta",
            "line029\nline030\nline031",
            "line029\nSINCE-OVERWRITTEN\nline031",
        ),
    ];

    /// The plan's headline, end to end through compose: a closed session whose
    /// content is gone stops making a live session's file SHARED.
    #[tokio::test]
    async fn compose_retires_a_dead_owner_whose_evidence_places_nowhere() {
        let (_dir, root, ledger) = compose_two_owners(ALPHA_PLACES_BETA_DOES_NOT).await;
        ledger.mark_closed("sess-beta").unwrap();

        let snapshot = compose_snapshot(&root, Some(&ledger)).await.expect("repo");
        let files = files_by_owner(&snapshot);
        let alpha = &files["sess-alpha"];
        assert!(!alpha.shared, "the ghost co-owner stopped warning");
        assert!(alpha.shared_with.is_empty());
        assert!(alpha.contested_hunks.is_empty());
    }

    /// The live floor, same fixture: while beta is running its unplaceable
    /// evidence still widens, exactly as before this plan.
    #[tokio::test]
    async fn compose_keeps_sharing_while_the_same_owner_is_live() {
        let (_dir, root, ledger) = compose_two_owners(ALPHA_PLACES_BETA_DOES_NOT).await;

        let snapshot = compose_snapshot(&root, Some(&ledger)).await.expect("repo");
        let files = files_by_owner(&snapshot);
        let alpha = &files["sess-alpha"];
        assert!(alpha.shared, "a live session may be mid-work");
        assert_eq!(
            alpha
                .shared_with
                .iter()
                .map(|o| (o.id.as_str(), o.live))
                .collect::<Vec<_>>(),
            vec![("sess-beta", true)],
            "and the badge says who with"
        );
    }

    /// Death alone retires nothing: a closed session whose content is still in
    /// the tree keeps contending, and the badge names it as closed — which is
    /// what makes the row recognizable, and releasable by hand.
    #[tokio::test]
    async fn compose_names_a_dead_owner_that_still_places() {
        let (_dir, root, ledger) = compose_two_owners([
            (
                "sess-alpha",
                "line004\nline005\nline006",
                "line004\nTOP-EDIT\nline006",
            ),
            (
                "sess-beta",
                "line004\nline005\nline006",
                "line004\nTOP-EDIT\nline006",
            ),
        ])
        .await;
        ledger.mark_closed("sess-beta").unwrap();

        let snapshot = compose_snapshot(&root, Some(&ledger)).await.expect("repo");
        let files = files_by_owner(&snapshot);
        let alpha = &files["sess-alpha"];
        assert!(alpha.shared, "the content is right there");
        assert_eq!(
            alpha
                .shared_with
                .iter()
                .map(|o| (o.id.as_str(), o.live))
                .collect::<Vec<_>>(),
            vec![("sess-beta", false)]
        );
    }

    /// Absence of an answer is not death. An owner the liveness resolution
    /// never reached is missing from `dead_ids`, and the verdict must read it
    /// as live — the over-warning direction. Asserted at the verdict rather
    /// than through compose, where the owner aggregation the ids come from
    /// makes the gap unconstructible (and `debug_assert`ed for that reason).
    #[tokio::test]
    async fn an_unresolved_owner_reads_as_live() {
        let (_dir, root, ledger) = compose_two_owners(ALPHA_PLACES_BETA_DOES_NOT).await;
        let proof_ids: HashSet<String> = ["sess-alpha", "sess-beta"]
            .into_iter()
            .map(str::to_owned)
            .collect();

        let (unresolved, _) = contention_verdict(
            &root,
            "both.txt",
            &proof_ids,
            &HashSet::new(),
            RowLiveness {
                min_live: i64::MIN,
                survivors: None,
            },
            Some(&ledger),
            &HashMap::new(),
        )
        .await
        .expect("a verdict");
        assert!(unresolved.shared, "an unresolved owner widens");

        let (resolved_dead, _) = contention_verdict(
            &root,
            "both.txt",
            &proof_ids,
            &["sess-beta".to_owned()].into_iter().collect(),
            RowLiveness {
                min_live: i64::MIN,
                survivors: None,
            },
            Some(&ledger),
            &HashMap::new(),
        )
        .await
        .expect("a verdict");
        assert!(
            !resolved_dead.shared,
            "only a positively-resolved death retires"
        );
    }

    /// Risk R09's bound, structurally: a dirty set nobody contends spends no
    /// diffs at all. Asserted through the wire rather than a clock — every
    /// file coming back with no hunk ids is only possible if the contention
    /// pass never ran for any of them.
    #[tokio::test]
    async fn compose_runs_no_contention_pass_when_nothing_contends() {
        let (_dir, root) = init_repo();
        for i in 0..25 {
            std::fs::write(root.join(format!("f{i:02}.txt")), "x").unwrap();
        }
        let ledger = SessionLedger::open_in_memory().unwrap();
        ledger
            .record_spawn(
                tugcore::engine::Engine::default(),
                "sess-alpha",
                "ws",
                &root.to_string_lossy(),
                "card",
                0,
                "sess-alpha",
                None,
            )
            .unwrap();
        for i in 0..25 {
            ledger
                .record_file_event(&event(
                    "sess-alpha",
                    &format!("tu-{i}"),
                    &root.join(format!("f{i:02}.txt")),
                    &root,
                ))
                .unwrap();
        }
        let snapshot = compose_snapshot(&root, Some(&ledger)).await.expect("repo");
        let ChangesetEntry::Session { files, .. } = &snapshot.changesets[0] else {
            panic!("expected session entry");
        };
        assert_eq!(files.len(), 25);
        assert!(
            files
                .iter()
                .all(|f| !f.shared && f.own_hunks.is_empty() && f.contested_hunks.is_empty()),
            "a sole owner is never contended, and never costs a diff"
        );
    }

    #[tokio::test]
    async fn compose_partitions_owned_shared_and_unattributed() {
        let (_dir, root) = init_repo();
        std::fs::write(root.join("owned.txt"), "x").unwrap();
        std::fs::write(root.join("both.txt"), "x").unwrap();
        std::fs::write(root.join("hand-edit.txt"), "x").unwrap();
        // tainted.txt is tracked and then content-modified: a plain modify is
        // the ambiguous op the sole-holder promotion must NOT claim (the same
        // delta could be the user's hand-save of a tracked file). Structural
        // ops are covered by `compose_promotes_sole_holder_structural_op`.
        std::fs::write(root.join("tainted.txt"), "base\n").unwrap();
        git(&root, &["add", "tainted.txt"]);
        git(&root, &["commit", "-q", "--amend", "--no-edit"]);
        std::fs::write(root.join("tainted.txt"), "modified\n").unwrap();

        let ledger = SessionLedger::open_in_memory().unwrap();
        ledger
            .record_spawn(
                tugcore::engine::Engine::default(),
                "sess-alpha",
                "ws",
                &root.to_string_lossy(),
                "card-1",
                0,
                "sess-alpha",
                Some("alpha-badge"),
            )
            .unwrap();
        ledger.rename("sess-alpha", Some("alpha work")).unwrap();

        ledger
            .record_file_event(&event("sess-alpha", "tu-1", &root.join("owned.txt"), &root))
            .unwrap();
        ledger
            .record_file_event(&event("sess-alpha", "tu-2", &root.join("both.txt"), &root))
            .unwrap();
        ledger
            .record_file_event(&event("sess-beta", "tu-3", &root.join("both.txt"), &root))
            .unwrap();
        // A bracket-only claim (also poisoned with the legacy ambiguous=1
        // column, which is ignored outright): correlation never decides, so
        // the file falls to `unattributed` — never auto-claimed by the
        // bracket's own session.
        let mut tainted = event("sess-alpha", "tu-4", &root.join("tainted.txt"), &root);
        tainted.origin = "bash".to_owned();
        tainted.ambiguous = true;
        // tainted.txt is tracked, so its event must post-date the base commit
        // to stay live (the row-liveness cut is the last commit time).
        tainted.at = 9_000_000_000_000;
        ledger.record_file_event(&tainted).unwrap();
        // An event whose file was since committed/reverted must drop out.
        ledger
            .record_file_event(&event(
                "sess-alpha",
                "tu-5",
                &root.join("committed.txt"),
                &root,
            ))
            .unwrap();

        let snapshot = compose_snapshot(&root, Some(&ledger)).await.expect("repo");

        assert_eq!(snapshot.branch, "main");
        assert_eq!(snapshot.head_message, "base commit");
        assert_eq!(snapshot.changesets.len(), 2);

        let ChangesetEntry::Session {
            owner_id,
            display_name,
            live,
            files,
            ..
        } = &snapshot.changesets[0]
        else {
            panic!("expected session entry");
        };
        assert_eq!(owner_id, "sess-alpha");
        // Every line wears a callsign ([P01]), so the title is the full
        // identity grammar rather than the name alone.
        let leaf = root.file_name().unwrap().to_string_lossy().to_string();
        assert_eq!(*display_name, format!("alpha work : {leaf}:alpha-badge"));
        assert!(live);
        let paths: Vec<&str> = files.iter().map(|f| f.path.as_str()).collect();
        assert_eq!(
            paths,
            ["both.txt", "owned.txt"],
            "a bracket-only claim never attributes — tainted.txt is not alpha's"
        );
        assert!(files[0].shared, "both.txt has two owners");
        assert!(!files[1].shared);
        assert_eq!(files[0].git_status, "??");

        let ChangesetEntry::Session {
            owner_id,
            display_name,
            live,
            files,
            ..
        } = &snapshot.changesets[1]
        else {
            panic!("expected session entry");
        };
        assert_eq!(owner_id, "sess-beta");
        // No sessions row for sess-beta: display falls back to the id
        // prefix and the entry reads not-live.
        assert_eq!(display_name, "sess-bet");
        assert!(!live);
        assert!(files[0].shared);

        let unattributed: Vec<&str> = snapshot
            .unattributed
            .iter()
            .map(|f| f.path.as_str())
            .collect();
        assert_eq!(unattributed, ["hand-edit.txt", "tainted.txt"]);

        // Bracket hints ([P13]): the stripped correlation-only holder is
        // recorded as `hinted_by` on the bracket-swept path; a plain hand
        // edit no bracket saw carries none.
        let hand_edit = &snapshot.unattributed[0];
        assert!(
            hand_edit.hinted_by.is_empty(),
            "no bracket saw hand-edit.txt"
        );
        let tainted = &snapshot.unattributed[1];
        assert_eq!(
            tainted.hinted_by,
            vec!["sess-alpha".to_string()],
            "the bracket holder surfaces as a hint, never an attribution"
        );
    }

    #[tokio::test]
    async fn compose_lifts_dead_only_owned_files_into_orphaned() {
        // A file proof-owned solely by a closed session is an orphan ([D120]):
        // the closed session keeps its rows, but no live card surfaces another
        // session's entry, so it must lift into the `orphaned` bucket. A file a
        // live session co-owns is NOT orphaned — it stays in the live entry.
        let (_dir, root) = init_repo();
        std::fs::write(root.join("orphan.txt"), "x").unwrap();
        std::fs::write(root.join("shared.txt"), "x").unwrap();

        let ledger = SessionLedger::open_in_memory().unwrap();
        for s in ["sess-dead", "sess-live"] {
            ledger
                .record_spawn(
                    tugcore::engine::Engine::default(),
                    s,
                    "ws",
                    &root.to_string_lossy(),
                    "card",
                    0,
                    s,
                    Some(if s == "sess-dead" {
                        "ghost-badge"
                    } else {
                        "live-badge"
                    }),
                )
                .unwrap();
        }
        ledger.rename("sess-dead", Some("ghost work")).unwrap();
        // sess-dead proof-owns both files; sess-live proof-owns only shared.txt.
        ledger
            .record_file_event(&event("sess-dead", "tu-1", &root.join("orphan.txt"), &root))
            .unwrap();
        ledger
            .record_file_event(&event("sess-dead", "tu-2", &root.join("shared.txt"), &root))
            .unwrap();
        ledger
            .record_file_event(&event("sess-live", "tu-3", &root.join("shared.txt"), &root))
            .unwrap();
        // Close sess-dead → non-live. sess-live stays live.
        ledger.mark_closed("sess-dead").unwrap();

        let snapshot = compose_snapshot(&root, Some(&ledger)).await.expect("repo");

        // orphan.txt lifts out (dead's only exclusive file); shared.txt stays
        // owned (a live session holds it), so it is NOT orphaned.
        let orphaned: Vec<&str> = snapshot.orphaned.iter().map(|f| f.path.as_str()).collect();
        assert_eq!(orphaned, ["orphan.txt"], "dead-only file is an orphan");
        assert_eq!(snapshot.orphaned[0].prior_owner_id, "sess-dead");
        let leaf = root.file_name().unwrap().to_string_lossy().to_string();
        assert_eq!(
            snapshot.orphaned[0].prior_owner_name,
            format!("ghost work : {leaf}:ghost-badge")
        );
        assert_eq!(snapshot.orphaned[0].origin, "exact");
        assert_eq!(snapshot.orphaned[0].reason, OrphanReason::Closed);
        assert_eq!(snapshot.orphaned[0].prior_owner_project, None);

        // sess-dead has no surviving entry (its only exclusive file was lifted;
        // shared.txt stays but under the live owner too — dead keeps its shared
        // copy). The live session keeps shared.txt.
        let live_entry = snapshot.changesets.iter().find_map(|e| match e {
            ChangesetEntry::Session {
                owner_id, files, ..
            } if owner_id == "sess-live" => Some(files),
            _ => None,
        });
        let live_files: Vec<&str> = live_entry
            .expect("live session entry")
            .iter()
            .map(|f| f.path.as_str())
            .collect();
        assert!(live_files.contains(&"shared.txt"));
        // orphan.txt is not in the unattributed bucket — it is owned, just dead.
        assert!(
            !snapshot.unattributed.iter().any(|f| f.path == "orphan.txt"),
            "an orphan is owned (by a dead session), never unattributed"
        );
    }

    #[tokio::test]
    async fn compose_lifts_a_live_line_rooted_elsewhere_as_elsewhere() {
        // The case that prompted the rule: a closed segment wrote the rows
        // into this repo, and a live segment of the same line is rooted on
        // another repo. That line's card composes the other repo's changeset,
        // so nothing would surface the files; they lift here as `elsewhere`,
        // naming the seat and its repo, however live the line is.
        let (_dir, root) = init_repo();
        let (_other_dir, other) = init_repo();
        std::fs::write(root.join("clip.ts"), "x").unwrap();
        let other_project = other.to_string_lossy().into_owned();

        let ledger = SessionLedger::open_in_memory().unwrap();
        ledger
            .record_spawn(
                tugcore::engine::Engine::default(),
                "seg-old",
                "ws",
                &other_project,
                "card",
                0,
                "line-v",
                Some("lordly-thyme"),
            )
            .unwrap();
        ledger
            .record_file_event(&event("seg-old", "tu-1", &root.join("clip.ts"), &root))
            .unwrap();
        ledger.mark_closed("seg-old").unwrap();
        ledger
            .record_spawn(
                tugcore::engine::Engine::default(),
                "seg-new",
                "ws",
                &other_project,
                "card",
                1,
                "line-v",
                None,
            )
            .unwrap();

        let snapshot = compose_snapshot(&root, Some(&ledger)).await.expect("repo");

        let orphaned: Vec<&str> = snapshot.orphaned.iter().map(|f| f.path.as_str()).collect();
        assert_eq!(orphaned, ["clip.ts"], "a live elsewhere line's file lifts");
        let file = &snapshot.orphaned[0];
        assert_eq!(file.reason, OrphanReason::Elsewhere);
        assert_eq!(file.prior_owner_id, "seg-new", "the line's seat names it");
        assert_eq!(
            file.prior_owner_project.as_deref(),
            Some(other_project.as_str())
        );
        assert!(
            !snapshot.changesets.iter().any(|e| matches!(e,
                ChangesetEntry::Session { owner_id, .. } if owner_id == "seg-new")),
            "the elsewhere owner keeps no entry here"
        );
        // Lifted is not abandoned: the line is still working the file, so the
        // join's holders name it rather than reading it as the user's own.
        assert!(file.prior_owner_live);
        assert_eq!(
            live_holders(&snapshot)
                .get("clip.ts")
                .map(|(id, _)| id.as_str()),
            Some("seg-new")
        );
    }

    #[tokio::test]
    async fn compose_keeps_a_live_owner_rooted_on_a_subdirectory() {
        // Same repo is decided by repo root, not raw project dir: a live
        // session rooted on a subdirectory of this checkout surfaces its own
        // files here, exactly as one rooted on the checkout does.
        let (_dir, root) = init_repo();
        let sub = root.join("tests/app-test");
        std::fs::create_dir_all(&sub).unwrap();
        std::fs::write(sub.join("rails.ts"), "x\n").unwrap();
        git(&root, &["add", "."]);
        git(&root, &["commit", "-q", "-m", "rails"]);
        std::fs::write(sub.join("rails.ts"), "y\n").unwrap();

        let ledger = SessionLedger::open_in_memory().unwrap();
        ledger
            .record_spawn(
                tugcore::engine::Engine::default(),
                "sess-sub",
                "ws",
                &sub.to_string_lossy(),
                "card",
                0,
                "sess-sub",
                None,
            )
            .unwrap();
        // Stamped after the commit above, or the row-liveness cut spends it.
        let mut row = event("sess-sub", "tu-1", &sub.join("rails.ts"), &root);
        row.at = i64::MAX / 2;
        ledger.record_file_event(&row).unwrap();

        let snapshot = compose_snapshot(&root, Some(&ledger)).await.expect("repo");

        assert!(
            snapshot.orphaned.is_empty(),
            "a same-repo live owner lifts nothing"
        );
        let files = snapshot.changesets.iter().find_map(|e| match e {
            ChangesetEntry::Session {
                owner_id, files, ..
            } if owner_id == "sess-sub" => Some(files),
            _ => None,
        });
        let paths: Vec<&str> = files
            .expect("the subdirectory session's entry")
            .iter()
            .map(|f| f.path.as_str())
            .collect();
        assert_eq!(paths, ["tests/app-test/rails.ts"]);
    }

    #[tokio::test]
    async fn compose_never_orphans_a_seated_session() {
        // The ivory-gumbo incident: a startup demote closes every row while
        // the user's card sits open on the work, and the lift — reading
        // `closed` as abandoned — offers the user their own files back. A
        // session the deck reports seated must read live to the compose no
        // matter what `sessions.state` says.
        let (_dir, root) = init_repo();
        std::fs::write(root.join("mine.txt"), "x").unwrap();

        let ledger = SessionLedger::open_in_memory().unwrap();
        ledger
            .record_spawn(
                tugcore::engine::Engine::default(),
                "sess-seated",
                "ws",
                &root.to_string_lossy(),
                "card",
                0,
                "sess-seated",
                Some("seated-badge"),
            )
            .unwrap();
        ledger
            .record_file_event(&event("sess-seated", "tu-1", &root.join("mine.txt"), &root))
            .unwrap();
        // The demote window: the row reads closed, but the deck holds the
        // card open and says so.
        ledger.mark_closed("sess-seated").unwrap();
        super::super::deck_seatings::set_deck_seatings(
            7,
            std::iter::once((None, "sess-seated".to_string())).collect(),
        );

        let snapshot = compose_snapshot(&root, Some(&ledger)).await.expect("repo");
        super::super::deck_seatings::drop_deck_seatings(7);

        assert!(
            snapshot.orphaned.is_empty(),
            "a seated session's files never orphan, demoted row or not"
        );
        let entry = snapshot.changesets.iter().find_map(|e| match e {
            ChangesetEntry::Session {
                owner_id,
                live,
                files,
                ..
            } if owner_id == "sess-seated" => Some((*live, files)),
            _ => None,
        });
        let (live, files) = entry.expect("seated session owns its entry");
        assert!(live, "seated folds into liveness");
        assert_eq!(files[0].path, "mine.txt");
    }

    #[tokio::test]
    async fn compose_folds_a_rotated_lines_segments_into_one_owner() {
        // The rotation case ([P01]): one card, one line, two segment ids —
        // the old id closed by a relaunch, the new one live. Rows written
        // under both ids must fold into ONE entry keyed by the line's seat,
        // reading live, with nothing lifted to `orphaned` — never two
        // owners, one of them dead, offering the user their own files back.
        let (_dir, root) = init_repo();
        std::fs::write(root.join("early.txt"), "x").unwrap();
        std::fs::write(root.join("later.txt"), "x").unwrap();

        let ledger = SessionLedger::open_in_memory().unwrap();
        ledger
            .record_spawn(
                tugcore::engine::Engine::default(),
                "seg-old",
                "ws",
                &root.to_string_lossy(),
                "card",
                0,
                "line-1",
                Some("rotated-badge"),
            )
            .unwrap();
        ledger
            .record_file_event(&event("seg-old", "tu-1", &root.join("early.txt"), &root))
            .unwrap();
        // The id rotates: the old segment closes, a new one spawns on the
        // same line and writes on.
        ledger.mark_closed("seg-old").unwrap();
        ledger
            .record_spawn(
                tugcore::engine::Engine::default(),
                "seg-new",
                "ws",
                &root.to_string_lossy(),
                "card",
                1,
                "line-1",
                None,
            )
            .unwrap();
        ledger
            .record_file_event(&event("seg-new", "tu-2", &root.join("later.txt"), &root))
            .unwrap();

        let snapshot = compose_snapshot(&root, Some(&ledger)).await.expect("repo");

        assert!(
            snapshot.orphaned.is_empty(),
            "a rotated segment's files never orphan while the line lives"
        );
        let sessions: Vec<_> = snapshot
            .changesets
            .iter()
            .filter_map(|e| match e {
                ChangesetEntry::Session {
                    owner_id,
                    line_id,
                    live,
                    files,
                    ..
                } => Some((owner_id, line_id, live, files)),
                _ => None,
            })
            .collect();
        assert_eq!(sessions.len(), 1, "one line is one owner: {sessions:?}");
        let (owner_id, line_id, live, files) = &sessions[0];
        assert_eq!(*owner_id, "seg-new", "the seat segment fronts the line");
        assert_eq!(line_id.as_deref(), Some("line-1"));
        assert!(**live);
        let paths: Vec<&str> = files.iter().map(|f| f.path.as_str()).collect();
        assert_eq!(paths, ["early.txt", "later.txt"], "both segments' rows");
    }

    #[tokio::test]
    async fn compose_promotes_sole_holder_structural_op() {
        // The screenshot case: the session's shell deleted a tracked file
        // (`git rm` / `rm`), so only a bracket saw it — no Edit/Write proof
        // row. A delete has no editor hand-save story, so a sole bracket
        // holder claims it. A structural op with two bracket holders stays
        // ambiguous.
        let (_dir, root) = init_repo();
        // committed.txt exists in base; delete it → worktree delete (`.D`).
        std::fs::remove_file(root.join("committed.txt")).unwrap();
        // contested.txt: a new untracked file two sessions' brackets both saw
        // — the sole-holder guard keeps it unattributed.
        std::fs::write(root.join("contested.txt"), "x").unwrap();

        let ledger = SessionLedger::open_in_memory().unwrap();
        for s in ["sess-alpha", "sess-beta"] {
            ledger
                .record_spawn(
                    tugcore::engine::Engine::default(),
                    s,
                    "ws",
                    &root.to_string_lossy(),
                    "card",
                    0,
                    s,
                    None,
                )
                .unwrap();
        }
        ledger.rename("sess-alpha", Some("alpha work")).unwrap();

        let mut del = event("sess-alpha", "tu-del", &root.join("committed.txt"), &root);
        del.origin = "bash".to_owned();
        del.op = "deleted".to_owned();
        // committed.txt is tracked; its event must post-date the base commit
        // to stay live (the row-liveness cut is the last commit time).
        del.at = 9_000_000_000_000;
        ledger.record_file_event(&del).unwrap();
        for (s, tu) in [("sess-alpha", "tu-c1"), ("sess-beta", "tu-c2")] {
            let mut grab = event(s, tu, &root.join("contested.txt"), &root);
            grab.origin = "bash".to_owned();
            ledger.record_file_event(&grab).unwrap();
        }

        let snapshot = compose_snapshot(&root, Some(&ledger)).await.expect("repo");

        // committed.txt is claimed by its sole bracket holder.
        let alpha = snapshot
            .changesets
            .iter()
            .find_map(|e| match e {
                ChangesetEntry::Session {
                    owner_id, files, ..
                } if owner_id == "sess-alpha" => Some(files),
                _ => None,
            })
            .expect("sess-alpha entry");
        let alpha_paths: Vec<&str> = alpha.iter().map(|f| f.path.as_str()).collect();
        assert_eq!(
            alpha_paths,
            ["committed.txt"],
            "a sole-holder delete is promoted to attribution"
        );
        assert!(alpha[0].git_status.contains('D'));

        // contested.txt has two bracket holders — still ambiguous.
        let unattributed: Vec<&str> = snapshot
            .unattributed
            .iter()
            .map(|f| f.path.as_str())
            .collect();
        assert_eq!(
            unattributed,
            ["contested.txt"],
            "a structural op with two holders stays unattributed"
        );
    }

    #[tokio::test]
    async fn compose_bracket_grab_does_not_steal_or_share_an_exact_owners_file() {
        // The pinned regression (meek-sheep), in the card's compose: sess-a
        // exact-edited a.txt; sess-b's Bash/turn bracket swept it up (a
        // contaminated whole-tree delta). The file must appear under sess-a
        // alone, NOT shared, and must not appear under sess-b at all.
        let (_dir, root) = init_repo();
        std::fs::write(root.join("a.txt"), "x").unwrap();

        let ledger = SessionLedger::open_in_memory().unwrap();
        for s in ["sess-a", "sess-b"] {
            ledger
                .record_spawn(
                    tugcore::engine::Engine::default(),
                    s,
                    "ws",
                    &root.to_string_lossy(),
                    "card",
                    0,
                    s,
                    None,
                )
                .unwrap();
        }
        // sess-a: the real exact edit. sess-b: a bracket grab of the same file.
        ledger
            .record_file_event(&event("sess-a", "tu-a", &root.join("a.txt"), &root))
            .unwrap();
        let mut grab = event("sess-b", "tu-b", &root.join("a.txt"), &root);
        grab.origin = "bash".to_owned();
        ledger.record_file_event(&grab).unwrap();

        let snapshot = compose_snapshot(&root, Some(&ledger)).await.expect("repo");
        let sessions: Vec<(&str, Vec<&str>, bool)> = snapshot
            .changesets
            .iter()
            .filter_map(|e| match e {
                ChangesetEntry::Session {
                    owner_id, files, ..
                } => Some((
                    owner_id.as_str(),
                    files.iter().map(|f| f.path.as_str()).collect(),
                    files.iter().any(|f| f.shared),
                )),
                _ => None,
            })
            .collect();
        // Exactly one session owns a.txt — sess-a — and it is not shared.
        let a = sessions
            .iter()
            .find(|(id, _, _)| *id == "sess-a")
            .expect("sess-a present");
        assert_eq!(a.1, ["a.txt"]);
        assert!(
            !a.2,
            "sess-a's file is not shared by a foreign bracket grab"
        );
        assert!(
            !sessions
                .iter()
                .any(|(id, files, _)| *id == "sess-b" && !files.is_empty()),
            "sess-b's bracket grab does not claim a.txt: {sessions:?}"
        );
        assert!(
            snapshot.unattributed.is_empty(),
            "a.txt is owned, not unattributed: {:?}",
            snapshot.unattributed
        );
    }

    #[tokio::test]
    async fn compose_spent_rows_never_reclaim_a_redirtied_file() {
        // Row liveness ([D112]): a session's row for committed.txt predates the
        // repo's commit (at = 1, epoch ~0), the commit absorbed that work, and
        // now someone re-dirties the file. The fossil row must not resurrect a
        // session entry — the file surfaces as unattributed, visible.
        let (_dir, root) = init_repo();
        std::fs::write(root.join("committed.txt"), "re-dirtied\n").unwrap();

        let ledger = SessionLedger::open_in_memory().unwrap();
        ledger
            .record_spawn(
                tugcore::engine::Engine::default(),
                "sess",
                "ws",
                &root.to_string_lossy(),
                "card-1",
                0,
                "sess",
                None,
            )
            .unwrap();
        let mut ev = event("sess", "tu-1", &root.join("committed.txt"), &root);
        ev.at = 1;
        ledger.record_file_event(&ev).unwrap();

        let snapshot = compose_snapshot(&root, Some(&ledger)).await.expect("repo");
        assert!(
            snapshot
                .changesets
                .iter()
                .all(|e| !matches!(e, ChangesetEntry::Session { files, .. } if !files.is_empty())),
            "no session entry claims the re-dirtied file"
        );
        let unattributed: Vec<&str> = snapshot
            .unattributed
            .iter()
            .map(|f| f.path.as_str())
            .collect();
        assert_eq!(unattributed, ["committed.txt"]);
    }

    /// The liveness cut survives between composes keyed by HEAD, so a commit
    /// landing between them must re-derive it: the row that was live before
    /// the commit is spent after it, and the file falls to unattributed. A
    /// cache that outlived the commit would keep claiming the file.
    #[tokio::test]
    async fn a_commit_between_composes_invalidates_the_cached_liveness_cut() {
        let (_dir, root) = init_repo();
        std::fs::write(root.join("committed.txt"), "edited\n").unwrap();

        let ledger = SessionLedger::open_in_memory().unwrap();
        ledger
            .record_spawn(
                tugcore::engine::Engine::default(),
                "sess",
                "ws",
                &root.to_string_lossy(),
                "card-1",
                0,
                "sess",
                None,
            )
            .unwrap();
        let mut ev = event("sess", "tu-1", &root.join("committed.txt"), &root);
        // Past the fixture commit's cut, which rounds up to the next second.
        ev.at = crate::session_ledger::now_millis() + 2_000;
        ledger.record_file_event(&ev).unwrap();

        let owned = |snapshot: &ChangesetSnapshot| {
            snapshot
                .changesets
                .iter()
                .any(|e| matches!(e, ChangesetEntry::Session { files, .. } if !files.is_empty()))
        };

        let first = compose_snapshot(&root, Some(&ledger)).await.expect("repo");
        assert!(owned(&first), "the row postdates the fixture's commit");

        // The commit absorbs that work; re-dirtying the file must not let the
        // now-fossil row reclaim it. The cut rounds up to the next whole
        // second, so the commit has to land past the row's stamp.
        tokio::time::sleep(std::time::Duration::from_millis(2_100)).await;
        git(&root, &["add", "."]);
        git(&root, &["commit", "-q", "-m", "absorb the edit"]);
        std::fs::write(root.join("committed.txt"), "re-dirtied\n").unwrap();

        let second = compose_snapshot(&root, Some(&ledger)).await.expect("repo");
        assert!(!owned(&second), "the commit spent the row");
        assert_eq!(
            second
                .unattributed
                .iter()
                .map(|f| f.path.as_str())
                .collect::<Vec<_>>(),
            ["committed.txt"]
        );
    }

    /// A document carrying everything `plan::parse` requires and one round with
    /// no stamp yet — the state a review is in just before it stamps.
    const UNSTAMPED_PLAN: &str = r#"## A Minimal Plan {#minimal-plan}

### Plan Metadata {#plan-metadata}

| Field | Value |
|---|---|
| Owner | Someone |

### Review Record {#review-record}

**Round 1 — 2026-08-14, opus.** Lint: 0 errors, 0 warnings.

### Phase Overview {#phase-overview}

Some context.

### Execution Steps {#execution-steps}

#### Step Status Ledger {#step-status-ledger}

| Step | Title | Status | Commit |
|---|---|---|---|
| #step-1 | The only step | pending | — |

#### Step 1: The only step {#step-1}

**Commit:** `thing(scope): do it`

**References:** [P01] the decision, (#phase-overview)

**Tasks:**
- [ ] Do the thing.

**Tests:**
- [ ] Unit: the thing works.

**Checkpoint:**
- [ ] `cargo nextest run`

### Deliverables and Checkpoints {#deliverables}

**Deliverable:** the thing.
"#;

    /// Write `UNSTAMPED_PLAN` into `dir/plan.md`, stamped or not.
    fn write_plan(dir: &Path, stamped: bool) {
        let source = if stamped {
            tugtool_core::plan::set_review_stamp(UNSTAMPED_PLAN).expect("stampable")
        } else {
            UNSTAMPED_PLAN.to_string()
        };
        std::fs::write(dir.join("plan.md"), source).unwrap();
    }

    /// Write a plan into an arc's own documents home, with one ledger row per
    /// entry of `statuses` so the scan's progress counting has something to
    /// count.
    fn write_arc_plan(root: &Path, name: &str, statuses: &[&str], stamped: bool) {
        let mut ledger = String::new();
        let mut steps = String::new();
        for (i, status) in statuses.iter().enumerate() {
            let n = i + 1;
            ledger.push_str(&format!("| #step-{n} | Step {n} | {status} | — |\n"));
            steps.push_str(&format!(
                "#### Step {n}: Step {n} {{#step-{n}}}\n\n\
                 **Commit:** `thing(scope): do it`\n\n\
                 **References:** (#phase-overview)\n\n\
                 **Tasks:**\n- [ ] Do the thing.\n\n\
                 **Tests:**\n- [ ] Unit: the thing works.\n\n\
                 **Checkpoint:**\n- [ ] `cargo nextest run`\n\n"
            ));
        }
        let source = UNSTAMPED_PLAN
            .replace("| #step-1 | The only step | pending | — |\n", &ledger)
            .replace(
                "#### Step 1: The only step {#step-1}\n\n\
                 **Commit:** `thing(scope): do it`\n\n\
                 **References:** [P01] the decision, (#phase-overview)\n\n\
                 **Tasks:**\n- [ ] Do the thing.\n\n\
                 **Tests:**\n- [ ] Unit: the thing works.\n\n\
                 **Checkpoint:**\n- [ ] `cargo nextest run`\n\n",
                &steps,
            );
        let source = if stamped {
            tugtool_core::plan::set_review_stamp(&source).expect("stampable")
        } else {
            source
        };
        let dir = root.join(".tug").join("arcs").join(name);
        std::fs::create_dir_all(&dir).unwrap();
        std::fs::write(dir.join("plan.md"), source).unwrap();
    }

    fn write_arc_brief(root: &Path, name: &str, title: &str) {
        let dir = root.join(".tug").join("arcs").join(name);
        std::fs::create_dir_all(&dir).unwrap();
        std::fs::write(dir.join("brief.md"), format!("# {title}\n\nProse.\n")).unwrap();
    }

    fn document_entries(root: &Path) -> Vec<DocumentArcEntry> {
        document_arc_entries_in(root, &std::collections::HashMap::new())
    }

    /// Write a `/arc` door's task list: the steps and the ledger and nothing
    /// else — no metadata, no phase overview, no deliverables.
    fn write_arc_task_list(root: &Path, name: &str, statuses: &[&str]) {
        let dir = root.join(".tug").join("arcs").join(name);
        std::fs::create_dir_all(&dir).unwrap();
        let mut ledger = String::new();
        let mut steps = String::new();
        for (i, status) in statuses.iter().enumerate() {
            let n = i + 1;
            ledger.push_str(&format!("| #step-{n} | Step {n} | {status} | — |\n"));
            steps.push_str(&format!(
                "#### Step {n}: Step {n} {{#step-{n}}}\n\nDo it.\n\n"
            ));
        }
        std::fs::write(
            dir.join("tasks.md"),
            format!(
                "# The task list {{#tasks}}\n\n\
                 ### Execution Steps {{#execution-steps}}\n\n\
                 #### Step Status Ledger {{#step-status-ledger}}\n\n\
                 | Step | Title | Status | Commit |\n|---|---|---|---|\n{ledger}\n{steps}"
            ),
        )
        .unwrap();
    }

    /// An arc's ledger lives in `tasks.md`, and the shade reads it
    /// exactly as it reads a plan's — same rows, same counts, and the
    /// `task_list` flag set so no surface asks it about a review it cannot have.
    #[test]
    fn a_arc_whose_ledger_is_a_task_list_reports_its_steps() {
        let (_dir, root) = init_repo();
        write_arc_brief(&root, "direct", "The direct brief");
        write_arc_task_list(&root, "direct", &["done", "pending", "pending"]);

        let entry = document_entries(&root)
            .into_iter()
            .find(|e| e.display_name == "direct")
            .expect("the task-list arc is listed");
        assert_eq!(entry.step_total, 3);
        assert_eq!(entry.steps_done, 1);
        assert!(entry.task_list, "a tasks.md is a task list");
        assert_eq!(
            entry.documents.tasks.as_deref(),
            Some(&*root.join(".tug/arcs/direct/tasks.md").to_string_lossy())
        );
    }

    /// A plan outranks a task list wherever the ledger is read — the shade
    /// included, so an arc that grew a plan shows the plan's rows.
    #[test]
    fn a_plan_beside_a_task_list_is_what_the_shade_reads() {
        let (_dir, root) = init_repo();
        write_arc_brief(&root, "both-docs", "The brief");
        write_arc_task_list(&root, "both-docs", &["pending", "pending", "pending"]);
        write_arc_plan(&root, "both-docs", &["done", "pending"], true);

        let entry = document_entries(&root)
            .into_iter()
            .find(|e| e.display_name == "both-docs")
            .expect("the arc is listed");
        assert_eq!(entry.step_total, 2, "the plan's rows, not the task list's");
        assert!(!entry.task_list);
    }

    /// The planning phase in flight: an arc exists the moment it has a
    /// document, and stops being a *document-only* arc the moment it has a
    /// branch — one row throughout, never two ([P04]).
    #[test]
    fn a_document_only_arc_is_listed_until_its_branch_exists() {
        let (_dir, root) = init_repo();
        write_arc_brief(&root, "foo", "The foo brief");

        let entries = document_entries(&root);
        assert_eq!(entries.len(), 1);
        assert_eq!(entries[0].display_name, "foo");
        assert_eq!(
            entries[0].documents.brief.as_deref(),
            Some(&*root.join(".tug/arcs/foo/brief.md").to_string_lossy())
        );
        assert_eq!(
            entries[0].documents.brief_title.as_deref(),
            Some("The foo brief")
        );
        assert!(entries[0].documents.plan.is_none());
        assert_eq!(entries[0].review, None);
        assert_eq!(entries[0].step_total, 0);

        // Cutting the branch moves the arc to the live list rather than
        // adding a second row.
        git(&root, &["branch", "tugarc/foo"]);
        assert!(document_entries(&root).is_empty());
    }

    /// The recorded kind rides the branchless row too, and that row is where
    /// every plain arc begins: its door writes the documents, records the
    /// kind, and creates no worktree. Read off the arc record this
    /// composition already reads and never sniffed from the documents — a
    /// plain arc's brief and task list are exactly the shape the old sniff
    /// read as planned.
    #[test]
    fn a_document_only_arc_carries_its_recorded_kind() {
        // The arc log lives under the data dir; nextest runs one process per
        // test, so redirecting it here cannot reach another test.
        let data = tempfile::tempdir().unwrap();
        // SAFETY: single-threaded setup, and this process runs one test.
        unsafe {
            std::env::set_var("TUG_DATA_DIR", data.path());
        }
        let (_dir, root) = init_repo();
        write_arc_brief(&root, "plain-arc", "The plain brief");
        write_arc_task_list(&root, "plain-arc", &["pending", "pending"]);
        tugarc_core::append_arc_start(
            &Paths::from_env(),
            &root,
            "plain-arc",
            ".tug/arcs/plain-arc/tasks.md",
        )
        .unwrap();
        tugarc_core::append_arc_kind(
            &Paths::from_env(),
            &root,
            "plain-arc",
            tugarc_core::ArcKind::Plain,
        )
        .unwrap();
        // And one whose log never said, beside it.
        write_arc_brief(&root, "pre-kind", "The pre-kind brief");

        let entries = document_entries(&root);
        let by_name: std::collections::HashMap<&str, &DocumentArcEntry> = entries
            .iter()
            .map(|e| (e.display_name.as_str(), e))
            .collect();
        assert_eq!(by_name["plain-arc"].arc_kind.as_deref(), Some("plain"));
        // The record spoke, so the run state is there beside it — the two are
        // one read, and this is what says the hoist kept both.
        assert!(by_name["plain-arc"].arc.is_some());
        assert_eq!(by_name["pre-kind"].arc_kind, None);
    }

    /// **A discarded arc draws no row, and its documents stay.** The discard
    /// keeps the brief on purpose — `arc run <name>` reopens on it — so the
    /// directory outlives the branch, passes the branch check, and used to be
    /// drawn as a brand-new arc reading "Briefed". The arc log's terminal line
    /// is what the scan reads instead.
    #[test]
    fn a_discarded_arc_draws_no_row() {
        // The arc log lives under the data dir; nextest runs one process per
        // test, so redirecting it here cannot reach another test.
        let data = tempfile::tempdir().unwrap();
        // SAFETY: single-threaded setup, and this process runs one test.
        unsafe {
            std::env::set_var("TUG_DATA_DIR", data.path());
        }
        let (_dir, root) = init_repo();
        write_arc_brief(&root, "ghost", "The ghost brief");
        write_arc_task_list(&root, "ghost", &["pending"]);
        tugarc_core::append_arc_start(
            &Paths::from_env(),
            &root,
            "ghost",
            ".tug/arcs/ghost/tasks.md",
        )
        .unwrap();
        // A live arc beside it, so this is the filter rather than an empty scan.
        write_arc_brief(&root, "live", "The live brief");
        tugarc_core::append_arc_start(&Paths::from_env(), &root, "live", ".tug/arcs/live/brief.md")
            .unwrap();

        assert_eq!(
            document_entries(&root)
                .iter()
                .map(|e| e.display_name.clone())
                .collect::<Vec<_>>(),
            vec!["ghost".to_string(), "live".to_string()],
            "both are listed while both are live"
        );

        tugarc_core::append_arc_log(&Paths::from_env(), &root, "ghost", "discarded", "via cli")
            .unwrap();

        assert_eq!(
            document_entries(&root)
                .iter()
                .map(|e| e.display_name.clone())
                .collect::<Vec<_>>(),
            vec!["live".to_string()],
            "the discarded arc's row is gone"
        );
        assert!(
            root.join(".tug/arcs/ghost/brief.md").is_file(),
            "and its brief is not: the row disappears, the documents do not"
        );
    }

    /// A name reopened after a discard is live again. `arc run <name>` writes
    /// a fresh `arc-start` on the documents the discard kept, and the row has
    /// to come back with it — the filter reads the *newest* generation, not
    /// whether the name was ever ended.
    #[test]
    fn a_discarded_name_draws_its_row_again_once_restarted() {
        let data = tempfile::tempdir().unwrap();
        // SAFETY: single-threaded setup, and this process runs one test.
        unsafe {
            std::env::set_var("TUG_DATA_DIR", data.path());
        }
        let (_dir, root) = init_repo();
        write_arc_brief(&root, "revived", "The revived brief");
        tugarc_core::append_arc_start(
            &Paths::from_env(),
            &root,
            "revived",
            ".tug/arcs/revived/brief.md",
        )
        .unwrap();
        tugarc_core::append_arc_log(&Paths::from_env(), &root, "revived", "discarded", "via cli")
            .unwrap();
        assert!(document_entries(&root).is_empty());

        tugarc_core::append_arc_start(
            &Paths::from_env(),
            &root,
            "revived",
            ".tug/arcs/revived/brief.md",
        )
        .unwrap();

        let entries = document_entries(&root);
        assert_eq!(
            entries
                .iter()
                .map(|e| e.display_name.clone())
                .collect::<Vec<_>>(),
            vec!["revived".to_string()]
        );
    }

    /// A document-only arc reads its plan's review state and ledger the same
    /// way a live arc does — the facts a next-gesture is chosen from.
    #[test]
    fn document_arc_entries_read_review_and_steps() {
        let (_dir, root) = init_repo();
        write_arc_plan(
            &root,
            "reviewed-arc",
            &["done", "in progress", "pending"],
            true,
        );
        write_arc_plan(&root, "fresh-arc", &["pending"], false);

        let entries = document_entries(&root);
        let by_name: std::collections::HashMap<&str, &DocumentArcEntry> = entries
            .iter()
            .map(|e| (e.display_name.as_str(), e))
            .collect();

        let reviewed = by_name["reviewed-arc"];
        assert_eq!(reviewed.review.as_deref(), Some("reviewed"));
        assert_eq!(reviewed.step_total, 3);
        // Two facts, two fields: one row finished, two opened.
        assert_eq!((reviewed.steps_done, reviewed.steps_begun), (1, 2));

        let fresh = by_name["fresh-arc"];
        assert_eq!(fresh.review.as_deref(), Some("never-reviewed"));
        assert_eq!((fresh.steps_done, fresh.steps_begun), (0, 0));

        // Sorted by name, so the list is stable across recomputes.
        assert_eq!(
            entries
                .iter()
                .map(|e| e.display_name.as_str())
                .collect::<Vec<_>>(),
            vec!["fresh-arc", "reviewed-arc"]
        );
    }

    /// **An empty directory lists when a session is bound to it, and only
    /// then.** The door's first act makes the directory and binds in one verb,
    /// before the brief exists; the card reads `ARC` off the binding, so the
    /// aggregate has to carry the arc in that gap. An empty directory nobody
    /// is bound to is an abandoned door and stays off the wire.
    #[test]
    fn an_empty_directory_lists_only_while_a_session_is_bound_to_it() {
        let (_dir, root) = init_repo();
        for name in ["opening", "abandoned"] {
            std::fs::create_dir_all(root.join(".tug").join("arcs").join(name)).unwrap();
        }
        let mut bound = std::collections::HashMap::new();
        bound.insert(
            tugarc_core::ops::arc_owner_key(&root, "opening"),
            "sess-1".to_string(),
        );

        let entries = document_arc_entries_in(&root, &bound);
        assert_eq!(
            entries
                .iter()
                .map(|e| e.display_name.as_str())
                .collect::<Vec<_>>(),
            vec!["opening"]
        );
        let opening = &entries[0];
        assert_eq!(opening.bound_session.as_deref(), Some("sess-1"));
        assert!(opening.documents.brief.is_none());
        assert!(opening.documents.plan.is_none());
        assert!(opening.documents.tasks.is_none());
        assert_eq!(opening.step_total, 0);

        // Unbound, the same directory is nothing — exactly as before.
        assert!(document_entries(&root).is_empty());
    }

    /// A withdrawn step is closed and begun, so the fraction the feed reports
    /// never reads short of the ticks drawn beside it.
    #[test]
    fn a_withdrawn_step_counts_as_closed() {
        let (_dir, root) = init_repo();
        write_arc_plan(
            &root,
            "skipped-arc",
            &["done", "withdrawn", "pending"],
            true,
        );

        let entries = document_entries(&root);
        let skipped = &entries[0];
        assert_eq!(skipped.display_name, "skipped-arc");
        assert_eq!(skipped.step_total, 3);
        assert_eq!((skipped.steps_done, skipped.steps_begun), (2, 2));
    }

    /// A live arc carries the same documents on its own entry, absolute.
    #[test]
    fn arc_entries_carry_absolute_document_paths() {
        let (_dir, root) = init_repo();
        write_arc_brief(&root, "live", "The live brief");
        write_arc_plan(&root, "live", &["done", "pending"], true);

        let documents = tugarc_core::ArcDocuments::read(&root, "live");
        let wire = arc_documents(documents);
        assert_eq!(
            wire.plan.as_deref(),
            Some(&*root.join(".tug/arcs/live/plan.md").to_string_lossy())
        );
        assert!(wire.plan.as_deref().unwrap().starts_with('/'));
        assert_eq!(wire.brief_title.as_deref(), Some("The live brief"));
        assert_eq!(wire.sketch_text, None);

        // The arc's record rides as its text, for the Sketch panel.
        let dir = root.join(".tug").join("arcs").join("live");
        std::fs::write(
            dir.join("sketch.md"),
            "# Sketch\n\nThe want.\n\nThe sketch.\n\nSource: session s, turns 1–4\n",
        )
        .unwrap();
        let recorded = arc_documents(tugarc_core::ArcDocuments::read(&root, "live"));
        assert_eq!(
            recorded.sketch_text.as_deref(),
            Some("The want.\n\nThe sketch.")
        );

        let (review, steps, task_list) = arc_plan_reading(Path::new(wire.plan.as_deref().unwrap()));
        assert_eq!(review.as_deref(), Some("reviewed"));
        assert_eq!(steps.len(), 2);
        // The fixture is written against the skeleton, so it is a plan.
        assert!(!task_list);
    }

    #[test]
    fn arc_plan_reading_reads_reviewed_for_a_stamped_plan() {
        let dir = tempfile::tempdir().unwrap();
        write_plan(dir.path(), true);
        assert_eq!(
            arc_plan_reading(&dir.path().join("plan.md")).0.as_deref(),
            Some("reviewed")
        );
    }

    #[test]
    fn arc_plan_reading_reads_stale_after_the_document_moves() {
        let dir = tempfile::tempdir().unwrap();
        write_plan(dir.path(), true);
        let path = dir.path().join("plan.md");
        let moved = format!(
            "{}\nOne more line.\n",
            std::fs::read_to_string(&path).unwrap()
        );
        std::fs::write(&path, moved).unwrap();
        assert_eq!(
            arc_plan_reading(&dir.path().join("plan.md")).0.as_deref(),
            Some("stale")
        );
    }

    #[test]
    fn arc_plan_reading_reads_never_reviewed_without_a_stamp() {
        let dir = tempfile::tempdir().unwrap();
        write_plan(dir.path(), false);
        assert_eq!(
            arc_plan_reading(&dir.path().join("plan.md")).0.as_deref(),
            Some("never-reviewed")
        );
    }

    /// The other half of the reading: the ledger, which is the only source a
    /// surface has for what an arc's walk *is*. Counted off `ledger_rows`
    /// rather than the step headings, for the reason the plan-doc scan counts
    /// off them — the ledger is what the step verbs rewrite.
    #[test]
    fn arc_plan_reading_carries_the_ledger_rows() {
        let dir = tempfile::tempdir().unwrap();
        write_plan(dir.path(), true);
        let (_, steps, _) = arc_plan_reading(&dir.path().join("plan.md"));
        assert_eq!(
            steps,
            vec![ArcStep {
                title: "The only step".to_string(),
                status: "pending".to_string(),
            }]
        );
    }

    /// Both failures read as *nothing to say*, not as an accusation: a plan
    /// nobody can read has not been shown to be unreviewed, and has not been
    /// shown to have no steps.
    #[test]
    fn arc_plan_reading_is_absent_for_a_missing_file() {
        let dir = tempfile::tempdir().unwrap();
        let (review, steps, task_list) = arc_plan_reading(&dir.path().join("plan.md"));
        assert!(review.is_none());
        assert!(steps.is_empty());
        // Unreadable is not a task list either: absence says nothing at all.
        assert!(!task_list);
    }

    #[test]
    fn arc_plan_reading_is_absent_for_a_document_that_is_not_a_plan() {
        let dir = tempfile::tempdir().unwrap();
        std::fs::write(dir.path().join("plan.md"), "# Notes\n\nJust prose.\n").unwrap();
        assert!(arc_plan_reading(&dir.path().join("plan.md")).0.is_none());
    }

    /// The composition asked from a *linked worktree* — the shape a card whose
    /// project directory is itself a worktree produces, which is every arc's
    /// own debug build. The plan lives in the arc's worktree, and the only
    /// path that finds it is the absolute one the detail carries; composing
    /// from the caller's root here would return `None`, which is indisting-
    /// uishable from an arc with no plan.
    #[tokio::test]
    async fn arc_entries_read_review_state_from_a_linked_worktree() {
        let (_dir, root) = init_repo();
        git(&root, &["branch", "tugarc/demo"]);
        git(&root, &["config", "branch.tugarc/demo.tugbase", "main"]);
        git(
            &root,
            &[
                "worktree",
                "add",
                "-q",
                ".tug/worktrees/demo",
                "tugarc/demo",
            ],
        );
        let documents = root.join(".tug/arcs/demo");
        std::fs::create_dir_all(&documents).unwrap();
        write_plan(&documents, true);

        // A second, unrelated worktree stands in for the card's project dir.
        git(&root, &["branch", "sidecar"]);
        git(
            &root,
            &["worktree", "add", "-q", ".tug/worktrees/sidecar", "sidecar"],
        );
        let asked_from = root.join(".tug/worktrees/sidecar");

        let entries = arc_entries(&asked_from, None, &BusyProbe::default(), &BTreeMap::new()).await;
        let ChangesetEntry::Arc { review, .. } = entries
            .iter()
            .find(
                |e| matches!(e, ChangesetEntry::Arc { display_name, .. } if display_name == "demo"),
            )
            .expect("the arc is visible from a sibling worktree")
        else {
            unreachable!()
        };
        assert_eq!(
            review.as_deref(),
            Some("reviewed"),
            "the plan is found from a worktree-hosted caller"
        );
    }

    /// An app-test instance never composes arc entries for the checkout
    /// under test. The `--source-tree` bootstrap makes the checkout a
    /// workspace in every instance, so without the gate an app-test's
    /// aggregate would list the *developer's* arcs — and any test
    /// assertion about the arc population would be an assertion about
    /// whoever runs the suite. Scratch repos outside the universe are
    /// untouched, which is where every fixture arc lives.
    ///
    /// Env-mutating, safe under nextest's process-per-test model — the same
    /// regime `tugarc_core::ops`'s universe tests run under.
    #[tokio::test]
    async fn an_apptest_instance_hides_the_universe_checkouts_arcs() {
        let (_dir, root) = init_repo();
        git(&root, &["branch", "tugarc/demo"]);
        git(&root, &["config", "branch.tugarc/demo.tugbase", "main"]);

        // Visible before the gate applies.
        assert!(
            !arc_entries(&root, None, &BusyProbe::default(), &BTreeMap::new())
                .await
                .is_empty(),
            "the arc composes in an ordinary instance"
        );

        // SAFETY: one process per test under nextest — the same regime
        // `tugarc_core::ops`'s universe tests run under.
        unsafe {
            std::env::set_var("TUG_INSTANCE_ID", "apptest-0000");
            std::env::set_var(tugtool_core::REPO_UNIVERSE_ENV, &root);
        }
        assert!(
            arc_entries(&root, None, &BusyProbe::default(), &BTreeMap::new())
                .await
                .is_empty(),
            "the universe checkout's arcs are hidden from an app-test instance"
        );

        // A scratch repo outside the universe still composes its arcs.
        let (_dir2, scratch) = init_repo();
        git(&scratch, &["branch", "tugarc/fixture"]);
        git(
            &scratch,
            &["config", "branch.tugarc/fixture.tugbase", "main"],
        );
        assert!(
            !arc_entries(&scratch, None, &BusyProbe::default(), &BTreeMap::new())
                .await
                .is_empty(),
            "a fixture repo outside the universe is untouched"
        );
    }

    /// A scratch cycle on `root` under `paths`: entry 1 tied to `aa`, which
    /// joins, entry 2 tied to `bb`, which is open, entry 3 waiting on 2 and
    /// entry 4 waiting on 1 alone, every entry from sketch A. Entry 1's brief
    /// is on disk; the rest are not.
    fn scratch_cycle(paths: &Paths, root: &Path) -> String {
        use tugarc_core::cycle::{NewEntry, add_entry, add_sketch, attach, create_cycle};
        let entry = |brief: &str, waits: &[u32]| NewEntry {
            brief: brief.to_owned(),
            waits: waits.to_vec(),
            from: vec!["A".into()],
            note: None,
            ..NewEntry::default()
        };
        std::fs::create_dir_all(root.join("briefs")).unwrap();
        std::fs::write(root.join("briefs/a.md"), "# The first brief\n\nBody.\n").unwrap();
        let id = create_cycle(paths, root, "Cycle", Some("sess-writer"))
            .unwrap()
            .id;
        let sketch = tugarc_core::sketch::record_free_sketch(
            paths,
            root,
            "# Sketch\n\nShow the cycle.\n\nSource: session s, turns 1–1\n",
            None,
            &tugarc_core::work_log::By::none(),
            tugarc_core::sketch::Written::AtTheTime,
        )
        .unwrap()
        .id;
        add_sketch(paths, root, &id, &sketch, None).unwrap();
        add_entry(paths, root, &id, entry("briefs/a.md", &[])).unwrap();
        add_entry(paths, root, &id, entry("briefs/b.md", &[])).unwrap();
        add_entry(paths, root, &id, entry("briefs/c.md", &[2])).unwrap();
        add_entry(paths, root, &id, entry("briefs/d.md", &[1])).unwrap();
        tugarc_core::append_arc_start(paths, root, "aa", ".tug/arcs/aa/brief.md").unwrap();
        tugarc_core::append_arc_stage(
            paths,
            root,
            "aa",
            tugarc_core::ArcStage::Implement,
            "sess-a",
            None,
        )
        .unwrap();
        tugarc_core::append_arc_start(paths, root, "bb", ".tug/arcs/bb/brief.md").unwrap();
        tugarc_core::append_arc_stage(
            paths,
            root,
            "bb",
            tugarc_core::ArcStage::Implement,
            "sess-b",
            Some("opus"),
        )
        .unwrap();
        attach(paths, root, &id, 1, "aa").unwrap();
        attach(paths, root, &id, 2, "bb").unwrap();
        tugarc_core::append_arc_log(paths, root, "aa", "302d43b5d1", "joined").unwrap();
        id
    }

    /// A cycle's look reaches its wire whole: a tint written to the record is
    /// carried beside the emblem, and a write that changes the tint alone
    /// changes the wire, which is what every surface redraws from.
    #[test]
    fn a_cycle_wire_carries_the_tint_its_record_holds() {
        use tugarc_core::cycle::{add_sketch, create_cycle, set_look};
        let data = tempfile::tempdir().unwrap();
        let paths = Paths::under(data.path());
        let (_dir, root) = init_repo();
        let id = create_cycle(&paths, &root, "tinted", None).unwrap().id;
        let sketch = tugarc_core::sketch::record_free_sketch(
            &paths,
            &root,
            "# Sketch\n\nTint it.\n\nSource: session s, turns 1–1\n",
            None,
            &tugarc_core::work_log::By::none(),
            tugarc_core::sketch::Written::AtTheTime,
        )
        .unwrap()
        .id;
        add_sketch(&paths, &root, &id, &sketch, None).unwrap();
        let none = HashMap::new();
        let look = |paths: &Paths| {
            let open = cycle_entries_in(paths, &root, &none, &none);
            (open[0].emblem.clone(), open[0].tint)
        };

        set_look(&paths, &root, &id, "anchor", None).unwrap();
        assert_eq!(look(&paths), (Some("anchor".to_owned()), None), "the ink");
        set_look(&paths, &root, &id, "anchor", Some(5)).unwrap();
        assert_eq!(
            look(&paths),
            (Some("anchor".to_owned()), Some(5)),
            "the tint alone changed"
        );
    }

    /// An open cycle with no emblem is given one at its projection, unlike
    /// what the open lines and the other checkouts' open cycles wear, and the
    /// emblem is written back to its record, so the next projection reads it
    /// rather than giving another. The record of what the checkout's cycles
    /// wear is replaced with what they wear now.
    #[test]
    fn an_open_cycle_with_no_emblem_is_given_one_unlike_everything_open() {
        use tugarc_core::cycle::{add_sketch, create_cycle, find_cycle};
        let data = tempfile::tempdir().unwrap();
        let paths = Paths::under(data.path());
        let (_dir, root) = init_repo();
        // Two cycles, each open on a sketch it holds.
        for name in ["a", "b"] {
            let id = create_cycle(&paths, &root, name, None).unwrap().id;
            let sketch = tugarc_core::sketch::record_free_sketch(
                &paths,
                &root,
                &format!("# Sketch {name}\n\nShow it.\n\nSource: session s, turns 1–1\n"),
                None,
                &tugarc_core::work_log::By::none(),
                tugarc_core::sketch::Written::AtTheTime,
            )
            .unwrap()
            .id;
            add_sketch(&paths, &root, &id, &sketch, None).unwrap();
        }
        let none = HashMap::new();
        let mut open = cycle_entries_in(&paths, &root, &none, &none);
        assert_eq!(open.len(), 2);
        assert!(open.iter().all(|c| c.emblem.is_none()));

        // An open line wears Sea's first, another checkout's open cycle Sky's
        // first: the two cycles here take Air's and Plants' first.
        let lines = vec![EmblemHolder::new("anchor", "/elsewhere")];
        let mut book = crate::cycle_emblems::CycleEmblems::default();
        book.set(
            Path::new("/other"),
            vec![EmblemHolder::new("sun", "/other")],
        );
        give_cycle_emblems(&paths, &root, &mut open, &lines, &mut book);
        let mut given: Vec<String> = open.iter().map(|c| c.emblem.clone().unwrap()).collect();
        given.sort();
        assert_eq!(given, ["leaf", "snow"]);
        // Each giving marks the rotation once.
        let marks = tugcore::emblem_rotation::EmblemRotation::open(&paths.emblem_rotation_db)
            .unwrap()
            .marks()
            .unwrap();
        assert_eq!(marks.iter().sum::<u64>(), 2);
        for wire in &open {
            let stored = find_cycle(&paths, &wire.id).remove(0).1;
            assert_eq!(stored.emblem, wire.emblem, "the emblem is on the record");
        }
        let mut held: Vec<String> = book.all().into_iter().map(|h| h.emblem).collect();
        held.sort();
        assert_eq!(held, ["leaf", "snow", "sun"]);

        // The next projection reads the emblems back and gives none anew.
        let mut again = cycle_entries_in(&paths, &root, &none, &none);
        let read: Vec<Option<String>> = again.iter().map(|c| c.emblem.clone()).collect();
        assert!(read.iter().all(Option::is_some));
        give_cycle_emblems(&paths, &root, &mut again, &lines, &mut book);
        assert_eq!(
            again.iter().map(|c| c.emblem.clone()).collect::<Vec<_>>(),
            read
        );
    }

    /// Composition derives each entry's state from the arc log, names the
    /// live card only for the running entry — by the owner key its arc row
    /// wears — and names none for the joined entry, even when the ledger
    /// still holds a binding under its arc's key.
    #[test]
    fn cycles_compose_states_and_the_live_session_of_a_running_arc() {
        let data = tempfile::tempdir().unwrap();
        let paths = Paths::under(data.path());
        let (_dir, root) = init_repo();
        let id = scratch_cycle(&paths, &root);
        let running_key = tugarc_core::ops::arc_owner_key(&root, "bb");
        let joined_key = tugarc_core::ops::arc_owner_key(&root, "aa");
        let bound: HashMap<String, String> = [
            (running_key.clone(), "sess-b".to_owned()),
            (joined_key, "sess-a".to_owned()),
        ]
        .into();
        let callsigns: HashMap<String, String> =
            [(running_key.clone(), "odd-kiln".to_owned())].into();

        let cycles = cycle_entries_in(&paths, &root, &bound, &callsigns);
        assert_eq!(cycles.len(), 1);
        let cycle = &cycles[0];
        assert_eq!(cycle.id, id);
        assert_eq!(cycle.created_by.as_deref(), Some("sess-writer"));
        assert_eq!(cycle.landed, 1);
        let states: Vec<&str> = cycle.entries.iter().map(|e| e.state.as_str()).collect();
        assert_eq!(states, ["joined", "running", "waiting", "ready"]);

        let running = &cycle.entries[1];
        assert_eq!(running.owner_id.as_deref(), Some(running_key.as_str()));
        assert_eq!(running.bound_session.as_deref(), Some("sess-b"));
        assert_eq!(running.bound_callsign.as_deref(), Some("odd-kiln"));
        assert_eq!(running.stages.len(), 1);
        assert_eq!(running.stages[0].stage, "implement");
        assert_eq!(running.stages[0].session_id, "sess-b");
        assert_eq!(running.stages[0].model.as_deref(), Some("opus"));

        let joined = &cycle.entries[0];
        assert!(joined.owner_id.is_none());
        assert!(joined.bound_session.is_none() && joined.bound_callsign.is_none());
        assert!(
            joined.stages.is_empty(),
            "an ended generation has no stages"
        );
        let brief = root.join("briefs/a.md");
        assert_eq!(
            joined.brief_path.as_deref(),
            Some(brief.to_string_lossy().as_ref())
        );
        assert_eq!(joined.brief_title.as_deref(), Some("The first brief"));

        // A brief not on disk carries the record's relative path alone, and
        // an entry tied to no arc names no arc and no card.
        let waiting = &cycle.entries[2];
        assert_eq!(waiting.brief, "briefs/c.md");
        assert!(waiting.brief_path.is_none() && waiting.brief_title.is_none());
        assert!(waiting.arc.is_none() && waiting.owner_id.is_none());

        // A binding with no callsign yet names the session and no callsign.
        let cycles = cycle_entries_in(&paths, &root, &bound, &HashMap::new());
        assert_eq!(
            cycles[0].entries[1].bound_session.as_deref(),
            Some("sess-b")
        );
        assert!(cycles[0].entries[1].bound_callsign.is_none());
    }

    /// A queued entry travels with its arc's name, its label, who stated it
    /// and its listed mark; a brief renamed in its record travels under its
    /// new path; and the run counts only listed entries.
    #[test]
    fn a_queued_entry_and_a_renamed_brief_compose_from_their_records() {
        use tugarc_core::work_log::{By, Privacy};
        let data = tempfile::tempdir().unwrap();
        let paths = Paths::under(data.path());
        let (_dir, root) = init_repo();
        let id = scratch_cycle(&paths, &root);

        let by = By {
            session: Some("sess-q".into()),
            turn: Some(3),
            privacy: Privacy::Public,
            segments: Vec::new(),
        };
        tugarc_core::brief::record(&paths, &root, "briefs/a.md", &[], &by).unwrap();
        std::fs::rename(root.join("briefs/a.md"), root.join("briefs/renamed.md")).unwrap();
        tugarc_core::brief::ensure(&paths, &root, "briefs/renamed.md", &by).unwrap();
        let queued = tugarc_core::cycle::queue_arc(
            &paths,
            &root,
            tugarc_core::cycle::QueueArc {
                arc: "cc",
                brief: "briefs/e.md",
                cycle: Some(&id),
                label: Some("the next"),
                waits: Vec::new(),
                after: None,
                from: vec!["A".into()],
                by: &by,
            },
        )
        .unwrap();

        let none = HashMap::new();
        let cycles = cycle_entries_in(&paths, &root, &none, &none);
        let cycle = &cycles[0];
        let renamed = &cycle.entries[0];
        assert_eq!(renamed.brief, "briefs/renamed.md");
        assert_eq!(renamed.brief_title.as_deref(), Some("The first brief"));
        assert!(renamed.brief_id.is_some());
        assert!(renamed.listed);

        let entry = cycle
            .entries
            .iter()
            .find(|e| Some(e.n) == queued.n)
            .expect("the queued entry");
        assert_eq!(entry.name.as_deref(), Some("cc"));
        assert_eq!(entry.label.as_deref(), Some("the next"));
        let stated = entry.stated_by.as_ref().expect("stated by a session");
        assert_eq!((stated.session.as_str(), stated.turn), ("sess-q", Some(3)));
        assert!(entry.listed);
        assert_eq!((cycle.run_landed, cycle.run_total), (1, 5));
    }

    /// Spawn session `id` on line `line` of `ledger`, named `tag`.
    fn seat(ledger: &SessionLedger, id: &str, line: &str, tag: Option<&str>) {
        ledger
            .record_spawn(
                tugcore::engine::Engine::default(),
                id,
                "ws",
                "/proj",
                &format!("card-{line}"),
                1,
                line,
                tag,
            )
            .unwrap();
    }

    /// A project with one cycle: its first entry's arc `aa` landed, worked by
    /// each of `stages` in turn, and its second's runs. Returns the lists as
    /// the aggregate sends them, and what the first entry's session list and
    /// the titles say.
    fn landed_by(ledger: &SessionLedger, stages: &[&str]) -> (CycleLists, Vec<LandedArcWire>) {
        let data = tempfile::tempdir().unwrap();
        let paths = Paths::under(data.path());
        let (_dir, root) = init_repo();
        std::fs::create_dir_all(root.join("briefs")).unwrap();
        let id = tugarc_core::cycle::create_cycle(&paths, &root, "Cycle", None)
            .unwrap()
            .id;
        let sketch = tugarc_core::sketch::record_free_sketch(
            &paths,
            &root,
            "# Sketch\n\nLand it.\n\nSource: session s, turns 1–1\n",
            None,
            &tugarc_core::work_log::By::none(),
            tugarc_core::sketch::Written::AtTheTime,
        )
        .unwrap()
        .id;
        tugarc_core::cycle::add_sketch(&paths, &root, &id, &sketch, None).unwrap();
        for (n, arc) in [(1, "aa"), (2, "bb")] {
            let entry = tugarc_core::cycle::NewEntry {
                brief: format!("briefs/{arc}.md"),
                from: vec!["A".into()],
                ..Default::default()
            };
            tugarc_core::cycle::add_entry(&paths, &root, &id, entry).unwrap();
            tugarc_core::append_arc_start(&paths, &root, arc, "brief.md").unwrap();
            tugarc_core::cycle::attach(&paths, &root, &id, n, arc).unwrap();
        }
        for session in stages {
            let stage = tugarc_core::ArcStage::Implement;
            tugarc_core::append_arc_stage(&paths, &root, "aa", stage, session, None).unwrap();
        }
        let stage = tugarc_core::ArcStage::Implement;
        tugarc_core::append_arc_stage(&paths, &root, "bb", stage, "sess-live", None).unwrap();
        tugarc_core::append_arc_log(&paths, &root, "aa", "302d43b5d1", "joined via card").unwrap();
        let bound: HashMap<String, String> = [(
            tugarc_core::ops::arc_owner_key(&root, "bb"),
            "sess-live".to_owned(),
        )]
        .into();
        let mut lists = cycle_lists_in(&paths, &root, &bound, &HashMap::new());
        name_public_sessions(Some(ledger), &mut lists.open);
        let landed = landed_arcs_in(&paths, &root, &ledger.open_public_lines().unwrap());
        (lists, landed)
    }

    /// A landed arc names the session that worked it in a field of its own,
    /// from the arc's start, and binds nothing; the arc still running names
    /// its session as bound and is no landing.
    #[test]
    fn a_landed_arc_names_its_session_and_a_running_one_is_bound() {
        let ledger = SessionLedger::open_in_memory().unwrap();
        seat(&ledger, "sess-a", "line-a", Some("summer-spout"));
        seat(&ledger, "sess-live", "line-live", None);
        let (lists, landed) = landed_by(&ledger, &["sess-a"]);

        let [joined, running] = &lists.open[0].entries[..] else {
            panic!("two entries");
        };
        assert_eq!(joined.state, "joined");
        assert!(joined.bound_session.is_none() && joined.stages.is_empty());
        assert_eq!(joined.worked_by.len(), 1);
        assert_eq!(joined.worked_by[0].session_id, "sess-a");
        assert_eq!(
            joined.worked_by[0].callsign.as_deref(),
            Some("summer-spout")
        );
        assert_eq!(
            Some(&joined.worked_by[0].at),
            joined.arc.as_ref().unwrap().created.as_ref(),
            "the line that opened the arc is taken to the arc's start"
        );

        assert_eq!(running.state, "running");
        assert_eq!(running.bound_session.as_deref(), Some("sess-live"));
        assert!(running.worked_by.is_empty(), "nothing has landed there");

        assert_eq!(landed.len(), 1, "the running arc is no landing");
        assert_eq!(
            (landed[0].name.as_str(), landed[0].line_id.as_str()),
            ("aa", "line-a")
        );
    }

    /// Each stage of an arc can be a session of its own on one line of work.
    /// The line is named once, by its last segment; a second line is named
    /// after it.
    #[test]
    fn a_landed_arcs_stage_sessions_are_one_per_line() {
        let ledger = SessionLedger::open_in_memory().unwrap();
        for id in ["sess-1", "sess-2", "sess-3"] {
            seat(&ledger, id, "line-a", Some("summer-spout"));
        }
        seat(&ledger, "sess-other", "line-b", Some("odd-kiln"));
        let (lists, landed) = landed_by(&ledger, &["sess-1", "sess-2", "sess-other", "sess-3"]);
        let worked: Vec<_> = lists.open[0].entries[0]
            .worked_by
            .iter()
            .map(|by| (by.session_id.as_str(), by.callsign.as_deref()))
            .collect();
        assert_eq!(
            worked,
            [
                ("sess-3", Some("summer-spout")),
                ("sess-other", Some("odd-kiln"))
            ]
        );
        let mut lines: Vec<_> = landed.iter().map(|l| l.line_id.as_str()).collect();
        lines.sort_unstable();
        assert_eq!(lines, ["line-a", "line-b"]);
    }

    /// A private session is named nowhere, and one private segment hides its
    /// whole line, since the line is what a chip names. A session with no
    /// row here is one whose privacy is unknown, which counts as private.
    #[test]
    fn a_private_or_unknown_session_is_never_named_on_a_landed_arc() {
        let ledger = SessionLedger::open_in_memory().unwrap();
        seat(&ledger, "sess-1", "line-a", Some("summer-spout"));
        seat(&ledger, "sess-2", "line-a", Some("summer-spout"));
        seat(&ledger, "sess-b", "line-b", Some("odd-kiln"));
        ledger.set_session_private("sess-2", true).unwrap();
        let (lists, landed) = landed_by(&ledger, &["sess-1", "sess-unknown", "sess-b"]);
        let worked = &lists.open[0].entries[0].worked_by;
        assert_eq!(worked.len(), 1);
        assert_eq!(worked[0].session_id, "sess-b");
        assert_ne!(
            Some(&worked[0].at),
            lists.open[0].entries[0]
                .arc
                .as_ref()
                .unwrap()
                .created
                .as_ref(),
            "the arc's start was the private line's, and is not given to another"
        );
        let lines: Vec<_> = landed.iter().map(|l| l.line_id.as_str()).collect();
        assert_eq!(lines, ["line-b"]);

        // With no ledger, nothing's privacy is known.
        let mut lists = lists;
        name_public_sessions(None, &mut lists.open);
        assert!(lists.open[0].entries[0].worked_by.is_empty());
    }

    /// An arc from before stages named a session lands with none, and its
    /// entry sends no field at all.
    #[test]
    fn a_landed_arc_with_no_recorded_session_names_none() {
        let ledger = SessionLedger::open_in_memory().unwrap();
        seat(&ledger, "sess-a", "line-a", None);
        let (lists, landed) = landed_by(&ledger, &[]);
        let joined = &lists.open[0].entries[0];
        assert_eq!(joined.state, "joined");
        assert!(joined.worked_by.is_empty());
        assert!(
            serde_json::to_value(joined)
                .unwrap()
                .get("worked_by")
                .is_none()
        );
        assert!(landed.is_empty());
    }

    /// The session that queued an entry is named only while it is public, by
    /// the same rule, though the record itself keeps it.
    #[test]
    fn the_session_that_queued_an_entry_is_named_only_while_it_is_public() {
        use tugarc_core::work_log::{By, Privacy};
        let data = tempfile::tempdir().unwrap();
        let paths = Paths::under(data.path());
        let (_dir, root) = init_repo();
        let id = scratch_cycle(&paths, &root);
        let by = By {
            session: Some("sess-q".into()),
            turn: Some(3),
            privacy: Privacy::Public,
            segments: Vec::new(),
        };
        let queued = tugarc_core::cycle::queue_arc(
            &paths,
            &root,
            tugarc_core::cycle::QueueArc {
                arc: "cc",
                brief: "briefs/e.md",
                cycle: Some(&id),
                label: None,
                waits: Vec::new(),
                after: None,
                from: vec!["A".into()],
                by: &by,
            },
        )
        .unwrap();
        let ledger = SessionLedger::open_in_memory().unwrap();
        let stated = |ledger: &SessionLedger| {
            let mut open = cycle_entries_in(&paths, &root, &HashMap::new(), &HashMap::new());
            name_public_sessions(Some(ledger), &mut open);
            let entry = open[0].entries.iter().find(|e| Some(e.n) == queued.n);
            entry
                .and_then(|e| e.stated_by.clone())
                .map(|by| (by.session, by.turn))
        };
        assert_eq!(stated(&ledger), None, "unknown counts as private");
        seat(&ledger, "sess-q", "line-q", None);
        assert_eq!(stated(&ledger), Some(("sess-q".to_owned(), Some(3))));
        ledger.set_session_private("sess-q", true).unwrap();
        assert_eq!(stated(&ledger), None);
    }

    /// A stub travels with its state, its group and what it holds,
    /// whose promising brief is read on the server for its path and title;
    /// it is counted beside the run rather than in it.
    #[test]
    fn a_stub_composes_with_its_brief_and_is_counted_beside_the_run() {
        use tugarc_core::work_log::{By, Privacy};
        let data = tempfile::tempdir().unwrap();
        let paths = Paths::under(data.path());
        let (_dir, root) = init_repo();
        let id = scratch_cycle(&paths, &root);
        let by = By {
            session: Some("sess-q".into()),
            turn: None,
            privacy: Privacy::Public,
            segments: Vec::new(),
        };
        tugarc_core::brief::record(&paths, &root, "briefs/a.md", &[], &by).unwrap();
        let none = HashMap::new();
        let before = cycle_entries_in(&paths, &root, &none, &none)[0].run_total;
        tugarc_core::cycle::add_stubs(
            &paths,
            &root,
            "briefs/a.md",
            &["the motion pass".to_owned()],
            Some(&id),
            Some("later stages"),
        )
        .unwrap();

        let cycles = cycle_entries_in(&paths, &root, &none, &none);
        let cycle = &cycles[0];
        let entry = cycle
            .entries
            .iter()
            .find(|e| e.state == "stub")
            .expect("the stub");
        assert_eq!(entry.group.as_deref(), Some("later stages"));
        let stub = entry.stub.as_ref().expect("its stub");
        assert_eq!(stub.text, "the motion pass");
        assert_eq!(stub.brief, "briefs/a.md");
        assert_eq!(stub.brief_title.as_deref(), Some("The first brief"));
        let path = root.join("briefs/a.md");
        assert_eq!(
            stub.brief_path.as_deref(),
            Some(path.to_string_lossy().as_ref())
        );
        assert!(entry.brief_path.is_none() && entry.name.is_none());
        assert_eq!((cycle.run_total, cycle.stubs), (before, 1));
        // Every other entry carries neither.
        assert!(
            cycle
                .entries
                .iter()
                .filter(|e| e.state != "stub")
                .all(|e| e.stub.is_none() && e.group.is_none())
        );
    }

    /// A taken-up stub carries the session writing its brief
    /// only while that session is live: closed, or with no ledger to ask,
    /// the entry is offered to be briefed again.
    #[test]
    fn a_taken_up_entry_names_its_session_only_while_it_is_live() {
        use tugarc_core::work_log::{By, Privacy};
        let data = tempfile::tempdir().unwrap();
        let paths = Paths::under(data.path());
        let (_dir, root) = init_repo();
        let id = scratch_cycle(&paths, &root);
        let by = By {
            session: Some("sess-q".into()),
            turn: None,
            privacy: Privacy::Public,
            segments: Vec::new(),
        };
        tugarc_core::brief::record(&paths, &root, "briefs/a.md", &[], &by).unwrap();
        let placed = tugarc_core::cycle::add_stubs(
            &paths,
            &root,
            "briefs/a.md",
            &["the motion pass".to_owned()],
            Some(&id),
            None,
        )
        .unwrap();
        let n = placed[0].n.expect("its number");
        tugarc_core::cycle::take_stub(&paths, &root, &id, n, "sess-b").unwrap();

        let ledger = SessionLedger::open_in_memory().unwrap();
        ledger
            .record_spawn(
                tugcore::engine::Engine::default(),
                "sess-b",
                "ws",
                &root.to_string_lossy(),
                "card",
                0,
                "sess-b",
                None,
            )
            .unwrap();
        let none = HashMap::new();
        let taken = |ledger: Option<&SessionLedger>| {
            let mut cycles = cycle_entries_in(&paths, &root, &none, &none);
            mark_briefing(ledger, &mut cycles);
            let entry = cycles[0]
                .entries
                .iter()
                .find(|e| e.n == n)
                .cloned()
                .unwrap();
            entry.stub.expect("its stub").taken_by
        };
        assert_eq!(
            taken(Some(&ledger)).as_deref(),
            Some("sess-b"),
            "live: named"
        );
        assert_eq!(taken(None), None, "no ledger: nothing judged live");
        ledger.mark_closed("sess-b").unwrap();
        assert_eq!(taken(Some(&ledger)), None, "closed: offered again");
    }

    /// A question says a session is running it only while that session is
    /// live, names it only when it is known, and carries where it leans.
    #[test]
    fn a_question_names_the_session_running_it_and_where_it_leans() {
        use tugarc_core::spike_record::{NewOption, NewSpike, change_spike, create_spike};
        let data = tempfile::tempdir().unwrap();
        let paths = Paths::under(data.path());
        let (_dir, root) = init_repo();
        let new = NewSpike {
            question: "Which font?".into(),
            options: vec![NewOption {
                label: "The plain one".into(),
                ..NewOption::default()
            }],
            ..NewSpike::default()
        };
        let id = create_spike(&paths, &root, &new, &tugarc_core::work_log::By::none())
            .unwrap()
            .id;
        change_spike(&paths, &id, |s, at| s.take("sess-q", at)).unwrap();
        change_spike(&paths, &id, |s, at| s.lean_to(1, "It reads.", at)).unwrap();

        let ledger = SessionLedger::open_in_memory().unwrap();
        let none = HashMap::new();
        let sent = |ledger: Option<&SessionLedger>| {
            let mut spikes = cycle_lists_in(&paths, &root, &none, &none).spikes;
            mark_running(ledger, spikes.iter_mut());
            let spike = spikes.remove(0);
            assert_eq!(
                (spike.lean, spike.lean_why.as_deref()),
                (Some(1), Some("It reads."))
            );
            assert_eq!(
                (spike.taken_line.is_some(), spike.taken_at.is_some()),
                (spike.taken_by.is_some(), spike.taken_by.is_some()),
                "its line and when it began go with its name"
            );
            (spike.taken_by, spike.taken_live)
        };
        assert_eq!(sent(None), (None, false), "no ledger: nothing is known");
        assert_eq!(sent(Some(&ledger)), (None, false), "no row: unknown");
        ledger
            .record_spawn(
                tugcore::engine::Engine::default(),
                "sess-q",
                "ws",
                &root.to_string_lossy(),
                "card",
                0,
                "sess-q",
                None,
            )
            .unwrap();
        let named = || Some("sess-q".to_owned());
        assert_eq!(sent(Some(&ledger)), (named(), true));
        ledger.mark_closed("sess-q").unwrap();
        assert_eq!(sent(Some(&ledger)), (named(), false), "closed: not running");
    }

    /// Closed cycles travel apart from the open ones: newest closed first,
    /// the first twenty whole, each carrying when it closed, with a count of
    /// the rest. The open list is what it always was.
    #[test]
    fn closed_cycles_travel_apart_newest_closed_first_and_capped() {
        use std::io::Write;
        use tugarc_core::cycle::{NewEntry, add_entry, add_sketch, attach, create_cycle};
        let data = tempfile::tempdir().unwrap();
        let paths = Paths::under(data.path());
        let (_dir, root) = init_repo();
        let none = HashMap::new();
        let entry = NewEntry {
            brief: "briefs/a.md".to_owned(),
            from: vec!["A".into()],
            ..NewEntry::default()
        };

        // Nothing closed: no closed list and nothing past it.
        scratch_cycle(&paths, &root);
        let lists = cycle_lists_in(&paths, &root, &none, &none);
        assert_eq!(lists.open.len(), 1);
        assert!(lists.closed.is_empty() && lists.closed_more == 0);
        assert!(lists.open[0].closed_at.is_none());

        // Twenty-two cycles of one entry each, every arc joined and every
        // cycle then moved to Completed, the joins written out of order so
        // the order comes from the close time: when the cycle finished, not
        // when it was moved.
        for i in 0..22u32 {
            let id = create_cycle(&paths, &root, &format!("Closed {i}"), None)
                .unwrap()
                .id;
            let sketch = tugarc_core::sketch::record_free_sketch(
                &paths,
                &root,
                &format!("# Sketch\n\nClose cycle {i}.\n\nSource: session s, turns 1–1\n"),
                None,
                &tugarc_core::work_log::By::none(),
                tugarc_core::sketch::Written::AtTheTime,
            )
            .unwrap()
            .id;
            add_sketch(&paths, &root, &id, &sketch, None).unwrap();
            add_entry(&paths, &root, &id, entry.clone()).unwrap();
            let arc = format!("z{i}");
            tugarc_core::append_arc_start(&paths, &root, &arc, ".tug/arcs/z/brief.md").unwrap();
            attach(&paths, &root, &id, 1, &arc).unwrap();
        }
        let log_path = tugtool_core::paths::arc_log_path_at(&paths, &root);
        let mut log = std::fs::OpenOptions::new()
            .append(true)
            .open(&log_path)
            .unwrap();
        for i in [
            5u32, 0, 21, 13, 2, 8, 17, 1, 19, 3, 11, 20, 4, 6, 15, 7, 9, 18, 10, 12, 14, 16,
        ] {
            writeln!(log, "2026-01-01T00:00:{i:02}Z  z{i}  302d43b5d1  joined").unwrap();
        }
        drop(log);
        for record in tugarc_core::cycle::cycles(&paths, &root)
            .into_iter()
            .filter(|r| r.name.starts_with("Closed "))
        {
            tugarc_core::cycle::close_cycle(&paths, &root, &record.id).unwrap();
        }

        let lists = cycle_lists_in(&paths, &root, &none, &none);
        assert_eq!(lists.open.len(), 1, "the open list is unchanged");
        assert_eq!(lists.closed.len(), 20, "the first twenty go whole");
        assert_eq!(lists.closed_more, 2, "and the rest are counted");

        // A page past the frame's twenty reads on in the same order.
        let (page, more) = closed_cycles_page(&paths, &root, None, 20, 20);
        assert_eq!(page.len(), 2, "the page holds the two the frame left out");
        assert_eq!(more, 0, "and nothing follows it");
        let last = lists.closed.last().unwrap().closed_at.clone();
        assert!(
            page.iter().all(|c| c.closed_at <= last),
            "older than every cycle the frame sent"
        );
        let (page, more) = closed_cycles_page(&paths, &root, None, 0, 5);
        assert_eq!(
            page.iter().map(|c| c.id.clone()).collect::<Vec<_>>(),
            lists
                .closed
                .iter()
                .take(5)
                .map(|c| c.id.clone())
                .collect::<Vec<_>>(),
            "the first page is the frame's first five",
        );
        assert_eq!(more, 17);
        let order: Vec<&str> = lists.closed.iter().map(|c| c.name.as_str()).collect();
        let want: Vec<String> = (2..22).rev().map(|i| format!("Closed {i}")).collect();
        assert_eq!(order, want, "newest closed first");
        assert_eq!(
            lists.closed[0].closed_at.as_deref(),
            Some("2026-01-01T00:00:21Z")
        );
        assert_eq!(lists.closed[0].entries[0].state, "joined");
        assert_eq!(lists.closed[0].landed, 1);
    }

    /// An arc opened in another project on this cycle's brief travels in
    /// this project's frame: running under the owner key its own repository
    /// gives it, so its bound card is found, then joined, naming its commit
    /// and its project, from that project's arc log.
    #[test]
    fn an_entry_carried_by_an_arc_in_another_project_reads_that_projects_log() {
        use tugarc_core::cycle::{
            NewEntry, PlaceArc, add_entry, add_sketch, create_cycle, place_arc,
        };
        let data = tempfile::tempdir().unwrap();
        let paths = Paths::under(data.path());
        let (_home_dir, home) = init_repo();
        let (_site_dir, site) = init_repo();
        let id = create_cycle(&paths, &home, "Folio", None).unwrap().id;
        let sketch = tugarc_core::sketch::record_free_sketch(
            &paths,
            &home,
            "# Sketch\n\nPut a sheet on the site.\n\nSource: session s, turns 1–1\n",
            None,
            &tugarc_core::work_log::By::none(),
            tugarc_core::sketch::Written::AtTheTime,
        )
        .unwrap()
        .id;
        add_sketch(&paths, &home, &id, &sketch, None).unwrap();
        std::fs::create_dir_all(home.join("briefs")).unwrap();
        std::fs::write(home.join("briefs/site.md"), "# Site\n").unwrap();
        add_entry(
            &paths,
            &home,
            &id,
            NewEntry {
                brief: "briefs/site.md".into(),
                from: vec!["A".into()],
                ..NewEntry::default()
            },
        )
        .unwrap();

        // The arc is the site's: its branch identity is in the site's repo.
        tugarc_core::append_arc_start(&paths, &site, "ss", ".tug/arcs/ss/brief.md").unwrap();
        git(
            &site,
            &["config", "branch.tugarc/ss.tugid", "1723500000000-a1b2c3"],
        );
        let brief = home.join("briefs/site.md").to_string_lossy().into_owned();
        let by = tugarc_core::work_log::By::none();
        let placed = place_arc(
            &paths,
            &site,
            PlaceArc {
                arc: "ss",
                brief: &brief,
                sketch: None,
                name: None,
                by: &by,
            },
        )
        .unwrap();
        assert_eq!(placed.cycle, id);

        let key = "tugarc/ss#1723500000000-a1b2c3".to_string();
        let bound = HashMap::from([(key.clone(), "sess-1".to_string())]);
        let none = HashMap::new();
        let open = cycle_lists_in(&paths, &home, &bound, &none).open;
        let entry = &open[0].entries[0];
        assert_eq!(entry.state, "running");
        assert_eq!(entry.owner_id.as_deref(), Some(key.as_str()));
        assert_eq!(entry.bound_session.as_deref(), Some("sess-1"));
        assert_eq!(entry.joined_as, None);

        tugarc_core::append_arc_log(&paths, &site, "ss", "02e09cd", "joined via card").unwrap();
        let lists = cycle_lists_in(&paths, &home, &bound, &none);
        assert!(
            lists.closed.is_empty(),
            "its one entry landed: finished, and open until it is moved"
        );
        let entry = &lists.open[0].entries[0];
        assert_eq!(entry.state, "joined");
        assert!(lists.open[0].finished, "finished, and offered the move");
        assert_eq!(entry.joined_as.as_deref(), Some("02e09cd"));
        assert_eq!(
            entry.arc.as_ref().and_then(|a| a.project.as_deref()),
            Some(site.to_string_lossy().as_ref())
        );
        assert_eq!(entry.owner_id, None, "a landed entry names no live card");
    }

    /// An entry whose brief is in another project travels with that project,
    /// and its path and title are read there, though this project has a brief
    /// at the same path. The landing in that project, written to its own arc
    /// log, is what makes the entry waiting on it ready here.
    #[test]
    fn an_entry_of_another_project_reads_its_brief_there_and_clears_a_wait_here() {
        use tugarc_core::cycle::{
            NewEntry, PlaceArc, add_entry, add_sketch, create_cycle, place_arc,
        };
        use tugcast_core::types::CycleEntryWire;
        let data = tempfile::tempdir().unwrap();
        let paths = Paths::under(data.path());
        let (_home_dir, home) = init_repo();
        let (_site_dir, site) = init_repo();
        let by = tugarc_core::work_log::By::none();
        let id = create_cycle(&paths, &home, "Both", None).unwrap().id;
        let sketch = tugarc_core::sketch::record_free_sketch(
            &paths,
            &home,
            "# Sketch\n\nWork in both.\n\nSource: session s, turns 1–1\n",
            None,
            &by,
            tugarc_core::sketch::Written::AtTheTime,
        )
        .unwrap()
        .id;
        add_sketch(&paths, &home, &id, &sketch, None).unwrap();
        for (root, title) in [(&home, "# Here\n"), (&site, "# There\n")] {
            std::fs::create_dir_all(root.join("briefs")).unwrap();
            std::fs::write(root.join("briefs/work.md"), title).unwrap();
        }
        let there = site.join("briefs/work.md").to_string_lossy().into_owned();
        for (brief, waits) in [(there.as_str(), vec![]), ("briefs/work.md", vec![1])] {
            let entry = NewEntry {
                brief: brief.into(),
                from: vec!["A".into()],
                waits,
                ..NewEntry::default()
            };
            add_entry(&paths, &home, &id, entry).unwrap();
        }

        let none = HashMap::new();
        let read = || {
            cycle_lists_in(&paths, &home, &none, &none)
                .open
                .remove(0)
                .entries
        };
        let entries = read();
        let site_dir = site.to_string_lossy();
        assert_eq!(entries[0].brief, "briefs/work.md");
        assert_eq!(entries[0].project.as_deref(), Some(site_dir.as_ref()));
        assert_eq!(entries[0].brief_path.as_deref(), Some(there.as_str()));
        assert_eq!(entries[0].brief_title.as_deref(), Some("There"));
        assert_eq!(entries[1].project, None);
        assert_eq!(entries[1].brief_title.as_deref(), Some("Here"));
        let states = |entries: &[CycleEntryWire]| {
            let of = |e: &CycleEntryWire| e.state.clone();
            entries.iter().map(of).collect::<Vec<_>>()
        };
        assert_eq!(states(&entries), ["ready", "waiting"]);

        tugarc_core::append_arc_start(&paths, &site, "ss", ".tug/arcs/ss/brief.md").unwrap();
        let placed = place_arc(
            &paths,
            &site,
            PlaceArc {
                arc: "ss",
                brief: "briefs/work.md",
                sketch: None,
                name: None,
                by: &by,
            },
        )
        .unwrap();
        assert_eq!((placed.cycle, placed.n), (id, Some(1)));
        assert_eq!(states(&read()), ["running", "waiting"]);
        tugarc_core::append_arc_log(&paths, &site, "ss", "02e09cd", "joined via card").unwrap();
        assert_eq!(states(&read()), ["joined", "ready"]);
    }

    /// A cycle whose work is finished stays in the list until the user files
    /// it, through a landing undone and redone alike; Drop All files it. An
    /// entry whose arc was discarded travels as `dropped` while the cycle is
    /// still open, and settles it.
    #[test]
    fn a_finished_cycle_stays_listed_until_drop_all_files_it() {
        use tugarc_core::cycle::{NewEntry, add_entry, add_sketch, attach, create_cycle};
        let data = tempfile::tempdir().unwrap();
        let paths = Paths::under(data.path());
        let (_dir, root) = init_repo();
        let id = create_cycle(&paths, &root, "One", None).unwrap().id;
        let sketch = tugarc_core::sketch::record_free_sketch(
            &paths,
            &root,
            "# Sketch\n\nClose the cycle.\n\nSource: session s, turns 1–1\n",
            None,
            &tugarc_core::work_log::By::none(),
            tugarc_core::sketch::Written::AtTheTime,
        )
        .unwrap()
        .id;
        add_sketch(&paths, &root, &id, &sketch, None).unwrap();
        let entry = |brief: &str| NewEntry {
            brief: brief.to_owned(),
            waits: Vec::new(),
            from: vec!["A".into()],
            note: None,
            ..NewEntry::default()
        };
        add_entry(&paths, &root, &id, entry("briefs/a.md")).unwrap();
        tugarc_core::append_arc_start(&paths, &root, "aa", ".tug/arcs/aa/brief.md").unwrap();
        attach(&paths, &root, &id, 1, "aa").unwrap();
        let none = HashMap::new();
        let listed = || cycle_entries_in(&paths, &root, &none, &none);

        assert_eq!(listed().len(), 1, "open while its arc runs");
        assert!(!listed()[0].finished, "running is not finished");
        tugarc_core::append_arc_log(&paths, &root, "aa", "302d43b5d1", "joined").unwrap();
        assert_eq!(listed().len(), 1, "its one arc joined: finished, not filed");
        assert!(listed()[0].finished, "the wire offers the move");
        tugarc_core::append_arc_log(&paths, &root, "aa", "undone", "reversed join (operation 4)")
            .unwrap();
        let back = listed();
        assert_eq!(back.len(), 1, "the undo reopens it");
        assert_eq!(back[0].entries[0].state, "running");
        tugarc_core::append_arc_log(
            &paths,
            &root,
            "aa",
            "redone",
            "re-applied join (operation 4)",
        )
        .unwrap();
        assert_eq!(listed().len(), 1, "redone: finished again, still listed");

        // A second entry reopens it; its arc discarded, the entry reads
        // dropped. A third, not started, keeps the cycle listed beside it.
        add_entry(&paths, &root, &id, entry("briefs/b.md")).unwrap();
        add_entry(&paths, &root, &id, entry("briefs/c.md")).unwrap();
        tugarc_core::append_arc_start(&paths, &root, "bb", ".tug/arcs/bb/brief.md").unwrap();
        attach(&paths, &root, &id, 2, "bb").unwrap();
        tugarc_core::append_arc_log(&paths, &root, "bb", "discarded", "").unwrap();
        let open = listed();
        assert_eq!(open.len(), 1);
        let states: Vec<&str> = open[0].entries.iter().map(|e| e.state.as_str()).collect();
        assert_eq!(states, ["joined", "dropped", "ready"]);
        assert_eq!(open[0].landed, 1);
        assert!(!open[0].finished, "entry 3 is still ready");
        assert!(open[0].entries[1].owner_id.is_none(), "no live card");

        // The last one given up by hand, the cycle is finished again and
        // still listed; Drop All, with nothing left to drop, files it. Moved
        // back, it is listed finished again; moved to Completed, it is gone.
        tugarc_core::cycle::drop_item(&paths, &root, &id, "3").unwrap();
        assert_eq!(listed().len(), 1);
        assert!(listed()[0].finished);
        tugarc_core::cycle::close_cycle(&paths, &root, &id).unwrap();
        assert!(listed().is_empty());
        tugarc_core::cycle::uncomplete_cycle(&paths, &root, &id).unwrap();
        let back = listed();
        assert_eq!(back.len(), 1, "moved back among the open cycles");
        assert!(back[0].finished);
        tugarc_core::cycle::complete_cycle(&paths, &root, &id).unwrap();
        assert!(listed().is_empty());
    }

    /// A cycle's sketch carries its want and its whole body from the sketch
    /// store's newest version, with the heading and the `Source:` line off;
    /// a sketch whose text is gone from the store carries neither.
    #[test]
    fn a_cycles_sketch_carries_its_want_and_text_from_the_store() {
        use tugarc_core::cycle::{add_sketch, create_cycle};
        use tugarc_core::sketch::{find_sketch, record_free_sketch};
        let data = tempfile::tempdir().unwrap();
        let paths = Paths::under(data.path());
        let (_dir, root) = init_repo();
        let id = create_cycle(&paths, &root, "Cycle", None).unwrap().id;
        let first = "# Sketch\n\nAn early want.\n\nSource: session s, turns 1–1\n";
        let sketch = record_free_sketch(
            &paths,
            &root,
            first,
            None,
            &tugarc_core::work_log::By::none(),
            tugarc_core::sketch::Written::AtTheTime,
        )
        .unwrap()
        .id;
        let second = "# Sketch\n\nShow related arcs together.\n\nOne group per run.\n\n- A map\n- A row per part\n\nSource: session s, turns 1–2\n";
        record_free_sketch(
            &paths,
            &root,
            second,
            Some(&sketch),
            &tugarc_core::work_log::By::none(),
            tugarc_core::sketch::Written::AtTheTime,
        )
        .unwrap();
        assert_eq!(add_sketch(&paths, &root, &id, &sketch, None).unwrap(), "A");

        let none = HashMap::new();
        let cycles = cycle_entries_in(&paths, &root, &none, &none);
        let wire = &cycles[0].sketches[0];
        assert_eq!(wire.id, sketch);
        assert_eq!(wire.want.as_deref(), Some("Show related arcs together."));
        assert_eq!(
            wire.text.as_deref(),
            Some("Show related arcs together.\n\nOne group per run.\n\n- A map\n- A row per part")
        );

        // The record survives and its version files do not: no words.
        let (_, record) = find_sketch(&paths, &sketch).remove(0);
        for v in &record.versions {
            std::fs::remove_file(record.dir.join(format!("v{}.md", v.n))).unwrap();
        }
        let cycles = cycle_entries_in(&paths, &root, &none, &none);
        let wire = &cycles[0].sketches[0];
        assert_eq!(wire.letter, "A");
        assert!(wire.want.is_none() && wire.text.is_none());

        // Pending until it is dropped by hand, and then it says when: the
        // mark is what tells a row that Drop is spent.
        assert!(wire.dropped.is_none());
        tugarc_core::cycle::drop_item(&paths, &root, &id, "A").unwrap();
        let cycles = cycle_entries_in(&paths, &root, &none, &none);
        assert!(cycles[0].sketches[0].dropped.is_some());
    }

    /// The keeper's log travels newest first and is cut at fifty; the stale
    /// note names its briefs by path and leaves out one no record answers
    /// for; an entry carries the names the keeper gave it; and a sketch filled
    /// in afterwards carries that mark and its sources. A cycle with none of
    /// it carries none of the keys.
    #[test]
    fn a_cycle_carries_the_keepers_log_its_stale_note_and_its_sketch_sources() {
        use tugarc_core::keeper::{Evidence, KeeperAct, StaleNote};
        use tugarc_core::sketch::{SKETCH_JSON, SketchSource, find_sketch};
        let data = tempfile::tempdir().unwrap();
        let paths = Paths::under(data.path());
        let (_dir, root) = init_repo();
        scratch_cycle(&paths, &root);
        let none = HashMap::new();

        // The bare cycle first: no keeper key on it or its entries. (Its
        // sketch names a source turn, so its sources travel already.)
        let bare = serde_json::to_value(&cycle_entries_in(&paths, &root, &none, &none)[0]).unwrap();
        assert!(bare.get("acts").is_none() && bare.get("stale").is_none());
        for entry in bare["entries"].as_array().unwrap() {
            assert!(entry.get("listed_as").is_none() && entry.get("adopted_from").is_none());
        }

        let brief = tugarc_core::brief::record(
            &paths,
            &root,
            "briefs/a.md",
            &[],
            &tugarc_core::work_log::By::none(),
        )
        .unwrap()
        .id;
        let record = tugarc_core::cycle::cycles(&paths, &root).remove(0);
        let sketch_id = record.sketches[0].id.clone();
        let (_, mut sketch) = find_sketch(&paths, &sketch_id).remove(0);
        sketch.written = tugarc_core::sketch::Written::Afterwards;
        sketch.sources = Some(vec![SketchSource {
            session: "sess-s".into(),
            turn: 4,
            words: Some("Show the cycle.".into()),
            read_at: "2026-11-01T00:00:00Z".into(),
        }]);
        std::fs::write(
            sketch.dir.join(SKETCH_JSON),
            serde_json::to_string(&sketch).unwrap(),
        )
        .unwrap();

        let mut view = tugarc_core::cycle::view_cycle(&paths, &record);
        view.acts = (0..60)
            .map(|i| KeeperAct {
                extra: Default::default(),
                id: (i == 59).then(|| "00000000000000aa".to_owned()),
                subject: (i == 59).then_some(tugarc_core::keeper::ActSubject::Entry { n: 2 }),
                at: format!("2026-11-01T00:00:{i:02}Z"),
                kind: "match-entry".into(),
                what: format!("act {i}"),
                why: (i == 59).then(|| "the list named it".to_owned()),
                evidence: vec![Evidence {
                    session: "sess-k".into(),
                    turn: Some(i),
                }],
            })
            .collect();
        view.stale = Some(StaleNote {
            extra: Default::default(),
            at: "2026-11-02T00:00:00Z".into(),
            landed: vec![1],
            briefs: vec![brief, "deadbeef".into()],
        });
        view.entries[1].entry.listed_as = Some("bb-listed".into());
        let correction = |kind: &str, subject, holds: &str| tugarc_core::keeper::Correction {
            kind: kind.into(),
            subject,
            holds: holds.into(),
            at: None,
            session: None,
            turn: None,
            words: None,
        };
        view.corrections = vec![
            tugarc_core::keeper::Correction {
                at: Some("2026-11-02T02:00:00Z".into()),
                session: Some("sess-p".into()),
                turn: Some(7),
                words: Some("Leave sketch A alone.".into()),
                ..correction(
                    "pin",
                    tugarc_core::keeper::ActSubject::Sketch { letter: "A".into() },
                    "The keeper will not write sketch A from its turns again",
                )
            },
            tugarc_core::keeper::Correction {
                session: Some("sess-private".into()),
                ..correction(
                    "taken-off",
                    tugarc_core::keeper::ActSubject::Cycle,
                    "Arc old-arc stays off the queue when its list is stated again",
                )
            },
        ];
        view.entries[2].entry.adopted_from = Some("0123abcd".into());
        view.last_run = Some(tugarc_core::keeper::KeeperRun {
            extra: Default::default(),
            at: "2026-11-02T01:00:00Z".into(),
            outcome: "ran".into(),
            error: None,
            returned: 2,
            applied: 1,
            rejected: vec![tugarc_core::keeper::RejectedChange::new(
                "pin",
                "dropped",
                "cites a turn it was not shown",
            )],
        });

        let wire = cycle_wire(
            &paths,
            &root,
            &RecordStores::list(&paths),
            view,
            &none,
            &none,
        );
        assert_eq!(wire.acts.len(), 50);
        assert_eq!(wire.acts[0].what, "act 59");
        assert_eq!(wire.acts[0].why.as_deref(), Some("the list named it"));
        assert_eq!(wire.acts[0].evidence[0].turn, Some(59));
        // An act carries its id and what it changed; one logged before acts
        // said either carries neither key.
        assert_eq!(wire.acts[0].id.as_deref(), Some("00000000000000aa"));
        assert_eq!(
            wire.acts[0].subject,
            Some(tugcast_core::types::CycleSubjectWire::Entry { n: 2 })
        );
        let old = serde_json::to_value(&wire.acts[1]).unwrap();
        assert!(old.get("id").is_none() && old.get("subject").is_none());
        assert_eq!(
            serde_json::to_value(&wire.acts[0]).unwrap()["subject"],
            serde_json::json!({ "on": "entry", "n": 2 })
        );
        // The corrections travel as they were composed, in their order.
        assert_eq!(wire.corrections.len(), 2);
        let pin = serde_json::to_value(&wire.corrections[0]).unwrap();
        assert_eq!(
            pin,
            serde_json::json!({
                "kind": "pin",
                "subject": { "on": "sketch", "letter": "A" },
                "holds": "The keeper will not write sketch A from its turns again",
                "at": "2026-11-02T02:00:00Z",
                "session": "sess-p",
                "turn": 7,
                "words": "Leave sketch A alone.",
            })
        );
        let taken = serde_json::to_value(&wire.corrections[1]).unwrap();
        assert_eq!(
            taken,
            serde_json::json!({
                "kind": "taken-off",
                "subject": { "on": "cycle" },
                "holds": "Arc old-arc stays off the queue when its list is stated again",
                "session": "sess-private",
            })
        );
        assert_eq!(wire.acts[49].what, "act 10");
        let stale = wire.stale.as_ref().expect("the stale note");
        assert_eq!(stale.landed, [1]);
        assert_eq!(stale.briefs, ["briefs/a.md"]);
        assert_eq!(wire.entries[1].listed_as.as_deref(), Some("bb-listed"));
        assert_eq!(wire.entries[2].adopted_from.as_deref(), Some("0123abcd"));
        let run = wire.last_run.as_ref().expect("the keeper's last run");
        assert_eq!(
            (run.outcome.as_str(), run.returned, run.applied),
            ("ran", 2, 1)
        );
        assert_eq!(run.rejected[0].reason, "cites a turn it was not shown");
        let sketch = &wire.sketches[0];
        assert_eq!(sketch.written.as_deref(), Some("afterwards"));
        assert_eq!(sketch.sources.len(), 1);
        assert_eq!(
            (sketch.sources[0].session.as_str(), sketch.sources[0].turn),
            ("sess-s", 4)
        );
        assert_eq!(sketch.sources[0].words.as_deref(), Some("Show the cycle."));
        assert_eq!(
            serde_json::from_value::<CycleWire>(serde_json::to_value(&wire).unwrap()).unwrap(),
            wire
        );
    }

    /// A spike and a checklist travel whole on their entries, with the waits
    /// still open by the rule for each kind, the drops an answer suggests and
    /// the counts beside the landed one; those on no cycle travel apart from
    /// the cycles, and leave once they are settled.
    #[test]
    fn spikes_and_checklists_travel_on_their_entries_and_apart_from_the_cycles() {
        use tugarc_core::checklist::{NewChecklist, change_checklist, create_checklist};
        use tugarc_core::cycle::{EntryWork, NewEntry, add_entry};
        use tugarc_core::spike_record::{
            Effect, NewOption, NewSpike, Tried, TriedAt, TriedBy, change_spike, create_spike,
        };
        use tugarc_core::work_log::By;
        let data = tempfile::tempdir().unwrap();
        let paths = Paths::under(data.path());
        let (_dir, root) = init_repo();
        let none = HashMap::new();
        let lists = || cycle_lists_in(&paths, &root, &none, &none);
        std::fs::write(root.join("trial.ts"), "// timed\n").unwrap();

        let question = |label: &str| NewSpike {
            question: format!("{label}?"),
            tried: Some(Tried {
                by: TriedBy::Code,
                name: "Open them both ways".into(),
                at: Some(TriedAt::File("trial.ts".into())),
                extra: Default::default(),
            }),
            options: vec![NewOption {
                label: "A file each".into(),
                found: Some("41 ms".into()),
                drops: vec![7],
            }],
            ..NewSpike::default()
        };
        let checklist = |name: &str, ordered, standing| NewChecklist {
            name: name.into(),
            ordered,
            standing,
            items: vec!["One".into(), "Two".into()],
        };
        let spike = |label: &str| {
            create_spike(&paths, &root, &question(label), &By::none())
                .unwrap()
                .id
        };
        let list = |name: &str, ordered, standing| {
            let new = checklist(name, ordered, standing);
            create_checklist(&paths, &root, &new, &By::none())
                .unwrap()
                .id
        };

        // The project's own are sent with no cycle in the checkout at all.
        let loose = spike("Which font");
        let bugs = list("Bugs", false, true);
        let sent = lists();
        assert!(sent.open.is_empty());
        assert_eq!(sent.spikes[0].id, loose);
        assert_eq!(sent.checklists[0].id, bugs);
        assert_eq!(sent.checklists[0].state, "standing");

        // On a cycle, entry 5 is a question, 6 a list in order, and 7 a brief
        // waiting on both.
        let id = scratch_cycle(&paths, &root);
        let (asked, todo) = (spike("One database"), list("Before the beta", true, false));
        let add = |entry: NewEntry| {
            let from = vec!["A".into()];
            add_entry(&paths, &root, &id, NewEntry { from, ..entry }).unwrap()
        };
        let work = |work| NewEntry {
            work: Some(work),
            ..NewEntry::default()
        };
        assert_eq!(add(work(EntryWork::Spike { id: asked.clone() })), 5);
        assert_eq!(add(work(EntryWork::Checklist { id: todo.clone() })), 6);
        add(NewEntry {
            brief: "briefs/e.md".into(),
            waits: vec![5, 6],
            ..NewEntry::default()
        });

        let sent = lists();
        assert_eq!((sent.spikes.len(), sent.checklists.len()), (1, 1));
        let cycle = &sent.open[0];
        assert_eq!((cycle.questions, cycle.checked, cycle.items), (1, 0, 2));
        let [.., asks, does, waits] = &cycle.entries[..] else {
            panic!("the three entries added");
        };
        assert_eq!(
            (asks.kind.as_str(), asks.state.as_str()),
            ("spike", "ready")
        );
        assert_eq!(asks.work_id.as_deref(), Some(asked.as_str()));
        assert!(asks.brief.is_empty() && asks.checklist.is_none());
        let s = asks.spike.as_ref().expect("the spike, whole");
        assert_eq!(
            (s.title.as_str(), s.effect.as_str()),
            ("One database?", "blocks")
        );
        assert_eq!((s.state.as_str(), s.answer), ("open", None));
        assert_eq!(s.options[0].found.as_deref(), Some("41 ms"));
        let tried = s.tried.as_ref().unwrap();
        assert_eq!(
            (tried.by.as_str(), tried.file.as_deref()),
            ("code", Some("trial.ts"))
        );
        assert!(tried.file_path.as_deref().unwrap().starts_with('/'));
        assert_eq!(does.kind, "checklist");
        let l = does.checklist.as_ref().expect("the list, whole");
        let can: Vec<bool> = l.items.iter().map(|i| i.can_check).collect();
        assert_eq!((l.ordered, can), (true, vec![true, false]));
        assert_eq!(
            (waits.kind.as_str(), waits.state.as_str()),
            ("arc", "waiting")
        );
        assert_eq!(waits.open_waits, [5, 6]);

        // The question answered meets its wait and suggests its drop, and an
        // item checked moves the count and meets nothing.
        change_spike(&paths, &asked, |s, at| s.choose(1, at)).unwrap();
        change_checklist(&paths, &todo, |l, at| l.check(1, at)).unwrap();
        let sent = lists();
        let cycle = &sent.open[0];
        let asks = &cycle.entries[4];
        assert_eq!(
            (asks.state.as_str(), &asks.suggested[..]),
            ("done", &[7][..])
        );
        assert_eq!(cycle.entries[6].open_waits, [6]);
        assert_eq!((cycle.questions, cycle.checked, cycle.items), (0, 1, 2));
        assert_eq!(cycle.landed, 1, "an answer is not a landing");

        // Asked again as one that only informs, it holds nothing.
        change_spike(&paths, &asked, |s, _| {
            s.ask_again()?;
            s.set_effect(Effect::Informs)
        })
        .unwrap();
        let sent = lists();
        assert_eq!(sent.open[0].entries[4].state, "ready");
        assert_eq!(sent.open[0].entries[6].open_waits, [6]);
        assert_eq!(
            serde_json::from_value::<CycleWire>(serde_json::to_value(&sent.open[0]).unwrap())
                .unwrap(),
            sent.open[0]
        );

        // A question answered on no cycle leaves; a standing list stays with
        // every item settled.
        change_spike(&paths, &loose, |s, at| s.choose(1, at)).unwrap();
        for n in [1, 2] {
            change_checklist(&paths, &bugs, |l, at| l.check(n, at)).unwrap();
        }
        let sent = lists();
        assert!(sent.spikes.is_empty());
        assert_eq!(sent.checklists[0].id, bugs);

        // An entry whose record is gone still says what it was.
        let dir = tugarc_core::spike_record::spike_here(&paths, &root, &asked)
            .unwrap()
            .dir;
        std::fs::remove_dir_all(dir).unwrap();
        let gone = &lists().open[0].entries[4];
        assert_eq!((gone.kind.as_str(), &gone.spike), ("spike", &None));
        assert_eq!(gone.work_id.as_deref(), Some(asked.as_str()));
    }

    /// A sketch carries the letter it follows, a proposal while it waits on
    /// the user, the confirmation that ended one, and its earlier versions
    /// whole. A declined proposal is not carried, and a sketch with none of
    /// it carries none of the keys.
    #[test]
    fn a_sketch_carries_its_lineage_and_its_earlier_versions() {
        use tugarc_core::cycle::{add_sketch, confirm_want, decline_want, propose_want};
        use tugarc_core::sketch::{Written, record_free_sketch};
        use tugarc_core::work_log::By;
        let data = tempfile::tempdir().unwrap();
        let paths = Paths::under(data.path());
        let (_dir, root) = init_repo();
        let id = scratch_cycle(&paths, &root);
        let none = HashMap::new();
        let wire = |paths: &Paths| cycle_entries_in(paths, &root, &none, &none).remove(0);

        let bare = serde_json::to_value(&wire(&paths).sketches[0]).unwrap();
        for key in ["follows", "proposal", "confirmed", "versions"] {
            assert!(bare.get(key).is_none(), "a first sketch carries no {key}");
        }

        // A second version of sketch A, and two later sketches that follow it.
        let a = wire(&paths).sketches[0].id.clone();
        let text = |want: &str| format!("# Sketch\n\n{want}\n\nSource: session s, turns 1–1\n");
        let free = |want: &str, id: Option<&str>| {
            record_free_sketch(
                &paths,
                &root,
                &text(want),
                id,
                &By::none(),
                Written::AtTheTime,
            )
            .unwrap()
            .id
        };
        free("Show the whole cycle.", Some(&a));
        for want in ["Draw the map.", "Name the arcs."] {
            add_sketch(&paths, &root, &id, &free(want, None), None).unwrap();
        }
        propose_want(
            &paths,
            &root,
            &id,
            "B",
            "It is a map, not a list.",
            &By::none(),
        )
        .unwrap();
        propose_want(
            &paths,
            &root,
            &id,
            "C",
            "Naming is its own work.",
            &By::none(),
        )
        .unwrap();
        decline_want(&paths, &root, &id, "C").unwrap();

        let sent = wire(&paths);
        let (sa, sb, sc) = (&sent.sketches[0], &sent.sketches[1], &sent.sketches[2]);
        assert_eq!(sa.text.as_deref(), Some("Show the whole cycle."));
        assert_eq!(sa.versions.len(), 1);
        assert_eq!(
            (sa.versions[0].n, sa.versions[0].text.as_str()),
            (1, "Show the cycle.")
        );
        assert!(!sa.versions[0].at.is_empty());
        assert_eq!(sb.follows.as_deref(), Some("A"));
        let proposal = sb.proposal.as_ref().expect("a waiting proposal");
        assert_eq!(proposal.reason, "It is a map, not a list.");
        assert_eq!(proposal.by, None, "no session proposed it");
        assert!(sb.confirmed.is_none());
        // Declined: still following, and nothing left to ask.
        assert_eq!(sc.follows.as_deref(), Some("A"));
        assert!(sc.proposal.is_none() && sc.confirmed.is_none());

        confirm_want(&paths, &root, &id, "B").unwrap();
        let sent = wire(&paths);
        let sb = &sent.sketches[1];
        assert!(sb.follows.is_none() && sb.proposal.is_none());
        let confirmed = sb.confirmed.as_ref().expect("the confirmation");
        assert_eq!(confirmed.reason, "It is a map, not a list.");
        assert!(!confirmed.at.is_empty());
        assert_eq!(
            serde_json::from_value::<CycleWire>(serde_json::to_value(&sent).unwrap()).unwrap(),
            sent
        );
    }

    /// An act on the wire says what was done and why, and nothing of what it
    /// cost: no tokens, no model, no duration.
    #[test]
    fn a_cycle_act_on_the_wire_has_no_cost_field() {
        let act = tugcast_core::types::CycleActWire {
            id: Some("00000000000000aa".into()),
            at: "2026-11-01T00:00:00Z".into(),
            kind: "stale".into(),
            subject: Some(tugcast_core::types::CycleSubjectWire::Cycle),
            what: "Work landed ahead of a brief.".into(),
            why: Some("joined".into()),
            evidence: vec![tugcast_core::types::CycleEvidenceWire {
                session: "sess".into(),
                turn: None,
            }],
        };
        let json = serde_json::to_value(&act).unwrap();
        let mut keys: Vec<&str> = json
            .as_object()
            .unwrap()
            .keys()
            .map(String::as_str)
            .collect();
        keys.sort_unstable();
        assert_eq!(
            keys,
            ["at", "evidence", "id", "kind", "subject", "what", "why"]
        );
    }

    /// A checkout with no cycles composes none, and an app-test instance hides
    /// the universe checkout's cycles exactly as it hides its arcs.
    ///
    /// Env-mutating, safe under nextest's process-per-test model.
    #[tokio::test]
    async fn an_apptest_instance_hides_the_universe_checkouts_cycles() {
        let data = tempfile::tempdir().unwrap();
        // SAFETY: single-threaded setup, and this process runs one test.
        unsafe {
            std::env::set_var("TUG_DATA_DIR", data.path());
        }
        let (_dir, root) = init_repo();
        assert!(cycle_entries(&root, None).await.open.is_empty());
        scratch_cycle(&Paths::from_env(), &root);
        assert_eq!(
            cycle_entries(&root, None).await.open.len(),
            1,
            "the cycle composes in an ordinary instance"
        );

        // SAFETY: as above.
        unsafe {
            std::env::set_var("TUG_INSTANCE_ID", "apptest-0000");
            std::env::set_var(tugtool_core::REPO_UNIVERSE_ENV, &root);
        }
        assert!(
            cycle_entries(&root, None).await.open.is_empty(),
            "the universe checkout's cycles are hidden from an app-test instance"
        );
    }

    #[tokio::test]
    async fn compose_derives_arc_entries_from_tugarc_refs() {
        let (_dir, root) = init_repo();
        git(&root, &["branch", "tugarc/demo"]);
        git(&root, &["config", "branch.tugarc/demo.tugbase", "main"]);
        git(&root, &["switch", "-q", "tugarc/demo"]);
        std::fs::write(root.join("arc-work.txt"), "round\n").unwrap();
        git(&root, &["add", "."]);
        git(&root, &["commit", "-q", "-m", "arc round"]);
        git(&root, &["switch", "-q", "main"]);

        // A creation id, and a live session mated to the arc under it.
        let owner_key = tugarc_core::ops::ensure_arc_id(&root, "demo").unwrap();
        let ledger = SessionLedger::open_in_memory().unwrap();
        ledger
            .record_spawn(
                tugcore::engine::Engine::default(),
                "sess-1",
                &root.to_string_lossy(),
                &root.to_string_lossy(),
                "card-1",
                crate::session_ledger::now_millis(),
                "sess-1",
                None,
            )
            .unwrap();
        ledger
            .set_arc_binding("sess-1", Some((&owner_key, "demo")))
            .unwrap();

        let mut snapshot = compose_snapshot(&root, Some(&ledger)).await.expect("repo");
        // Arc rows ride the per-repo attachment, the aggregate's owner call.
        attach_arc_composition(&root, Some(&ledger), &BusyProbe::default(), &mut snapshot).await;
        let arc = snapshot
            .changesets
            .iter()
            .find(|e| matches!(e, ChangesetEntry::Arc { .. }))
            .expect("an arc entry");
        let ChangesetEntry::Arc {
            owner_id,
            display_name,
            branch,
            stage,
            bound_session,
            base,
            rounds,
            worktree,
            worktree_dirty,
            files,
            ..
        } = arc
        else {
            panic!("expected arc entry");
        };
        // The identity is the owner key; the ref is its own field ([P09]).
        assert_eq!(owner_id, &owner_key);
        assert!(owner_id.starts_with("tugarc/demo#"));
        assert_eq!(branch.as_deref(), Some("tugarc/demo"));
        // A plan-less arc with a landed round and nothing uncommitted is
        // offerable, and says so ([P02]).
        assert_eq!(stage.as_deref(), Some("ready"));
        assert_eq!(bound_session.as_deref(), Some("sess-1"));
        assert_eq!(display_name, "demo");
        assert_eq!(base, "main");
        assert_eq!(*rounds, 1);
        // Absolute — the receiver composes nothing. (This fixture's arc has no
        // checked-out worktree, so the path names where it would be.)
        assert!(
            worktree.starts_with('/') && worktree.ends_with(".tug/worktrees/demo"),
            "the worktree rides the wire absolute: {worktree}"
        );
        assert!(!worktree_dirty);
        assert_eq!(files.len(), 1);
        assert_eq!(files[0].path, "arc-work.txt");
        assert_eq!(files[0].git_status, "A");
        assert_eq!(files[0].op, "created");
        assert_eq!(files[0].origin, "arc");
    }

    /// An arc created by an older build has no `tugid`, so it composes under
    /// its legacy branch-ref identity — and its legacy-keyed draft still
    /// attaches ([P02], [P03], Risk R01).
    #[tokio::test]
    async fn compose_carries_an_id_less_arc_under_its_legacy_identity() {
        let (_dir, root) = init_repo();
        git(&root, &["branch", "tugarc/old"]);
        git(&root, &["config", "branch.tugarc/old.tugbase", "main"]);
        git(&root, &["switch", "-q", "tugarc/old"]);
        std::fs::write(root.join("old-work.txt"), "round\n").unwrap();
        git(&root, &["add", "."]);
        git(&root, &["commit", "-q", "-m", "old round"]);
        git(&root, &["switch", "-q", "main"]);

        let ledger = SessionLedger::open_in_memory().unwrap();
        ledger
            .upsert_changeset_draft(&crate::session_ledger::ChangesetDraftRow {
                owner_kind: "arc".to_string(),
                owner_id: "tugarc/old".to_string(),
                project_dir: CanonicalPath::from_raw(&root).as_str().to_string(),
                fingerprint: "fp".to_string(),
                message: "Land the old work".to_string(),
                updated_at: 1,
                edited: true,
                selection: None,
            })
            .unwrap();

        let mut snapshot = compose_snapshot(&root, Some(&ledger)).await.expect("repo");
        // Arc rows ride the per-repo attachment, the aggregate's owner call.
        attach_arc_composition(&root, Some(&ledger), &BusyProbe::default(), &mut snapshot).await;
        let ChangesetEntry::Arc {
            owner_id, draft, ..
        } = snapshot
            .changesets
            .iter()
            .find(|e| matches!(e, ChangesetEntry::Arc { .. }))
            .expect("an arc entry")
        else {
            panic!("expected arc entry");
        };
        assert_eq!(owner_id, "tugarc/old", "no id on file, so no id in the key");
        assert_eq!(
            draft.as_ref().map(|d| d.message.as_str()),
            Some("Land the old work"),
            "the legacy-keyed draft still attaches"
        );
        // Composing is a read path and must not have minted one ([P02]).
        assert_eq!(
            tugarc_core::ops::arc_owner_key(&root, "old"),
            "tugarc/old",
            "compose stayed read-only on git config"
        );
    }

    /// **[B06], at the comparison the incident turned on.** The busy set is
    /// keyed by the id each card's bridge was spawned under; the arc binding
    /// rides whichever segment the wheel last rotated onto. Comparing one
    /// against the other is false by construction while a rotated stage is
    /// genuinely working, and true only by the accident of a reload giving
    /// that segment a bridge of its own — the two directions the incident
    /// showed, in that order. Asking the *line* is right in both.
    #[test]
    fn the_holder_gate_answers_for_the_line_and_not_for_a_segment() {
        let busy: std::collections::HashSet<String> =
            ["card-seat".to_owned()].into_iter().collect();

        // The rotated stage is working under the card's original id, and the
        // binding has moved onto the audit segment. The segment alone reads
        // free; its line does not.
        let holder_line = vec!["card-seat".to_owned(), "audit-segment".to_owned()];
        assert!(
            !busy.contains("audit-segment"),
            "the bound segment is not what the busy set is keyed by",
        );
        assert!(
            holders_busy(&busy, &holder_line),
            "a line with a working segment is a holder still working",
        );

        // Nobody working anywhere on the line: the arc is joinable, which is
        // the state the incident's arc was in for seven hours.
        assert!(!holders_busy(
            &std::collections::HashSet::new(),
            &holder_line
        ));

        // An arc nobody holds is never busy — absence is the answer, and the
        // caller spells it as the empty line.
        assert!(!holders_busy(&busy, &[]));
    }

    /// `holder_line_of` is the lookup that turns a missing arc into that
    /// empty line rather than into a panic or a false positive.
    #[test]
    fn a_held_arc_resolves_to_its_line_and_an_unheld_one_to_nothing() {
        let lines: std::collections::HashMap<String, Vec<String>> = [(
            "tugarc/a".to_owned(),
            vec!["seat".to_owned(), "tip".to_owned()],
        )]
        .into_iter()
        .collect();
        assert_eq!(holder_line_of(&lines, "tugarc/a").len(), 2);
        assert!(holder_line_of(&lines, "tugarc/unheld").is_empty());
    }

    /// Arc entries sort by `owner_id`, and `#` (0x23) sorts below every
    /// character valid in an arc name — so `demo` still precedes `demo2` once
    /// both carry ids ([P09]). Asserted rather than assumed.
    #[test]
    fn entry_sort_key_orders_id_keyed_arcs_by_name() {
        let arc = |owner_id: &str, name: &str| ChangesetEntry::Arc {
            owner_id: owner_id.to_owned(),
            display_name: name.to_owned(),
            branch: Some(format!("tugarc/{name}")),
            arc_kind: None,
            stage: None,
            task_list: false,
            bound_session: None,
            bound_callsign: None,
            holders_busy: false,
            step_current: None,
            step_total: None,
            run_position: None,
            run_length: None,
            run_complete: false,
            step_title: None,
            last_activity: None,
            documents: Default::default(),
            review: None,
            steps: Vec::new(),
            timeline: None,
            base: "main".to_owned(),
            rounds: 0,
            worktree: String::new(),
            worktree_dirty: false,
            files: Vec::new(),
            round_subjects: Vec::new(),
            draft: None,
            base_ahead: 0,
            base_overlap: Vec::new(),
            last_replay: None,
            fit: None,
            red_checks: Vec::new(),
            replay_conflict_paths: Vec::new(),
            restamp: None,
            audit_staleness: None,
            join: None,
            arc: None,
        };
        let demo = arc("tugarc/demo#1723500000000-a1b2c3", "demo");
        let demo2 = arc("tugarc/demo2#1723500000001-d4e5f6", "demo2");
        assert!(
            entry_sort_key(&demo) < entry_sort_key(&demo2),
            "`#` sorts below the `2` that distinguishes the names"
        );
    }

    #[tokio::test]
    async fn compose_skips_non_repo_dirs() {
        let dir = tempfile::tempdir().unwrap();
        // Guard against the tempdir living under a real repo.
        if repo_root_for(dir.path()).await.is_none() {
            assert!(compose_snapshot(dir.path(), None).await.is_none());
        }
    }

    /// A tagless row; a `name` given here is a user-set `/rename`. Tests
    /// wanting a callsign or an auto `aiTitle` override `tag` /
    /// `name_user_set` with struct-update syntax.
    fn session_row(
        id: &str,
        name: Option<&str>,
        prompt: Option<&str>,
        state: SessionState,
    ) -> SessionRow {
        SessionRow {
            session_id: id.to_owned(),
            workspace_key: "ws".to_owned(),
            project_dir: "/proj".to_owned(),
            created_at: 0,
            last_used_at: 0,
            turn_count: 0,
            last_user_prompt: prompt.map(str::to_owned),
            state,
            card_id: Some("card-1".to_owned()),
            name: name.map(str::to_owned),
            name_user_set: name.is_some(),
            tag: None,
            emblem: None,
            tint: None,
            synopsis: None,
            private: false,
            arc_id: None,
            arc_name: None,
            line_id: String::new(),
            background: false,
            last_turn_end_at: 0,
            last_attended_at: 0,
            engine: "claude".into(),
        }
    }

    #[test]
    fn apply_session_rows_injects_fileless_live_sessions_and_retitles() {
        let mut snapshot = ChangesetSnapshot {
            workspace_key: "ws".to_owned(),
            branch: "main".to_owned(),
            ahead: 0,
            behind: 0,
            head_sha: String::new(),
            head_message: String::new(),
            changesets: vec![
                ChangesetEntry::Arc {
                    owner_id: "tugarc/demo".to_owned(),
                    display_name: "demo".to_owned(),
                    branch: Some("tugarc/demo".to_owned()),
                    arc_kind: None,
                    stage: Some("working".to_owned()),
                    task_list: false,
                    bound_session: None,
                    bound_callsign: None,
                    holders_busy: false,
                    step_current: None,
                    step_total: None,
                    run_position: None,
                    run_length: None,
                    run_complete: false,
                    step_title: None,
                    last_activity: None,
                    documents: Default::default(),
                    review: None,
                    steps: Vec::new(),
                    timeline: None,
                    base: "main".to_owned(),
                    rounds: 1,
                    worktree: "/repo/.tug/worktrees/demo".to_owned(),
                    worktree_dirty: false,
                    files: Vec::new(),
                    round_subjects: Vec::new(),
                    draft: None,
                    base_ahead: 0,
                    base_overlap: Vec::new(),
                    last_replay: None,
                    fit: None,
                    red_checks: Vec::new(),
                    replay_conflict_paths: Vec::new(),
                    restamp: None,
                    audit_staleness: None,
                    join: None,
                    arc: None,
                },
                ChangesetEntry::Session {
                    owner_id: "sess-writer".to_owned(),
                    line_id: None,
                    display_name: "sess-wri".to_owned(),
                    live: false,
                    files: Vec::new(),
                    draft: None,
                },
            ],
            unattributed: Vec::new(),
            orphaned: Vec::new(),
        };

        let long_prompt = "word ".repeat(20); // 100 chars flat → truncates
        let rows = vec![
            session_row(
                "sess-writer",
                None,
                Some("fix   the\nparser bug"),
                SessionState::Live,
            ),
            session_row("sess-clean", Some("polish pass"), None, SessionState::Live),
            session_row("sess-long", None, Some(&long_prompt), SessionState::Live),
            session_row("sess-closed", None, None, SessionState::Closed),
        ];
        apply_session_rows(&mut snapshot, &rows);

        // Live rows all have entries (fileless when injected); the closed row
        // without files does not. Sessions sort by id ahead of the arc.
        let owners: Vec<&str> = snapshot
            .changesets
            .iter()
            .map(|e| match e {
                ChangesetEntry::Session { owner_id, .. } => owner_id.as_str(),
                ChangesetEntry::Arc { owner_id, .. } => owner_id.as_str(),
            })
            .collect();
        assert_eq!(
            owners,
            ["sess-clean", "sess-long", "sess-writer", "tugarc/demo"]
        );

        let ChangesetEntry::Session {
            display_name,
            live,
            files,
            ..
        } = &snapshot.changesets[0]
        else {
            panic!("expected session entry");
        };
        assert_eq!(display_name, "polish pass");
        assert!(live);
        assert!(files.is_empty());

        let ChangesetEntry::Session { display_name, .. } = &snapshot.changesets[1] else {
            panic!("expected session entry");
        };
        assert_eq!(display_name.chars().count(), 65, "64 chars + ellipsis");
        assert!(display_name.ends_with('…'));

        let ChangesetEntry::Session {
            display_name, live, ..
        } = &snapshot.changesets[2]
        else {
            panic!("expected session entry");
        };
        assert_eq!(display_name, "fix the parser bug");
        assert!(*live, "row state overrides the event-derived flag");
    }

    #[test]
    fn apply_session_rows_injects_and_enlivens_seated_closed_rows() {
        // The demote window: a closed row whose session the deck reports
        // seated must gain an entry and read live, exactly as a Live row
        // does — an open card outranks a demoted state.
        let mut snapshot = ChangesetSnapshot {
            workspace_key: "ws".to_owned(),
            branch: "main".to_owned(),
            ahead: 0,
            behind: 0,
            head_sha: String::new(),
            head_message: String::new(),
            changesets: Vec::new(),
            unattributed: Vec::new(),
            orphaned: Vec::new(),
        };
        let rows = vec![session_row(
            "sess-seated-closed",
            Some("open card"),
            None,
            SessionState::Closed,
        )];
        super::super::deck_seatings::set_deck_seatings(
            11,
            std::iter::once((None, "sess-seated-closed".to_string())).collect(),
        );
        apply_session_rows(&mut snapshot, &rows);
        super::super::deck_seatings::drop_deck_seatings(11);

        let ChangesetEntry::Session { owner_id, live, .. } = &snapshot.changesets[0] else {
            panic!("expected session entry");
        };
        assert_eq!(owner_id, "sess-seated-closed");
        assert!(*live, "seated folds into liveness");
    }

    #[test]
    fn apply_session_rows_matches_and_dedups_by_line() {
        // An entry keyed by one segment of a line, rows carrying a LIVE
        // sibling segment of the same line: the entry takes the sibling's
        // title and liveness through the line match, and the sibling must
        // NOT inject a second entry — one line is one row on the card.
        let mut snapshot = ChangesetSnapshot {
            workspace_key: "ws".to_owned(),
            branch: "main".to_owned(),
            ahead: 0,
            behind: 0,
            head_sha: String::new(),
            head_message: String::new(),
            changesets: vec![ChangesetEntry::Session {
                owner_id: "seg-old".to_owned(),
                line_id: Some("line-1".to_owned()),
                display_name: "stale".to_owned(),
                live: false,
                files: Vec::new(),
                draft: None,
            }],
            unattributed: Vec::new(),
            orphaned: Vec::new(),
        };
        let mut sibling = session_row("seg-new", Some("fresh title"), None, SessionState::Live);
        sibling.line_id = "line-1".to_owned();
        apply_session_rows(&mut snapshot, &[sibling]);

        assert_eq!(
            snapshot.changesets.len(),
            1,
            "the live sibling joins the line's entry rather than doubling it"
        );
        let ChangesetEntry::Session {
            display_name, live, ..
        } = &snapshot.changesets[0]
        else {
            panic!("expected session entry");
        };
        assert_eq!(display_name, "fresh title");
        assert!(*live, "a live segment enlivens its whole line");
    }

    /// The relaunch case: a live session with a persisted draft but zero
    /// attributed files (its changes ride an arc worktree, or it has gone
    /// clean) still reads its draft back on the aggregate.
    #[test]
    fn attach_live_session_drafts_reaches_fileless_live_entries() {
        let ledger = SessionLedger::open_in_memory().unwrap();
        for (owner_id, message) in [
            ("sess-live", "the typed commit message"),
            ("sess-dead", "a dead session's leftovers"),
        ] {
            ledger
                .upsert_changeset_draft(&crate::session_ledger::ChangesetDraftRow {
                    owner_kind: "session".to_owned(),
                    owner_id: owner_id.to_owned(),
                    project_dir: "ws".to_owned(),
                    fingerprint: String::new(),
                    message: message.to_owned(),
                    updated_at: 42,
                    edited: true,
                    selection: None,
                })
                .unwrap();
        }

        let mut snapshot = ChangesetSnapshot {
            workspace_key: "ws".to_owned(),
            branch: "main".to_owned(),
            ahead: 0,
            behind: 0,
            head_sha: String::new(),
            head_message: String::new(),
            changesets: vec![
                ChangesetEntry::Session {
                    owner_id: "sess-live".to_owned(),
                    line_id: None,
                    display_name: "live".to_owned(),
                    live: true,
                    files: Vec::new(),
                    draft: None,
                },
                ChangesetEntry::Session {
                    owner_id: "sess-dead".to_owned(),
                    line_id: None,
                    display_name: "dead".to_owned(),
                    live: false,
                    files: Vec::new(),
                    draft: None,
                },
            ],
            unattributed: Vec::new(),
            orphaned: Vec::new(),
        };
        attach_live_session_drafts(&mut snapshot, &ledger);

        let ChangesetEntry::Session { draft, .. } = &snapshot.changesets[0] else {
            panic!("expected session entry");
        };
        let draft = draft.as_ref().expect("live entry reads its row back");
        assert_eq!(draft.message, "the typed commit message");
        assert!(draft.edited);

        let ChangesetEntry::Session { draft, .. } = &snapshot.changesets[1] else {
            panic!("expected session entry");
        };
        assert!(draft.is_none(), "a dead fileless entry attaches nothing");
    }

    #[test]
    fn session_row_title_prefers_a_user_name_then_the_callsign() {
        let base = session_row(
            "sess-aaaaaaaa",
            None,
            Some("fix the parser"),
            SessionState::Live,
        );

        // A tagged row speaks the identity line — `<project>:<callsign>` —
        // not the prompt snippet.
        let tagged = SessionRow {
            tag: Some("stocky-pixie".to_owned()),
            ..base.clone()
        };
        assert_eq!(session_row_title(&tagged), "proj:stocky-pixie");

        // A user-set name leads, and the identity line stays beside it.
        let renamed = SessionRow {
            name: Some("the parser work".to_owned()),
            name_user_set: true,
            ..tagged.clone()
        };
        assert_eq!(
            session_row_title(&renamed),
            "the parser work : proj:stocky-pixie"
        );

        // An auto `aiTitle` does not front — the identity line wins.
        let auto_titled = SessionRow {
            name: Some("Parser bug investigation".to_owned()),
            name_user_set: false,
            ..tagged.clone()
        };
        assert_eq!(session_row_title(&auto_titled), "proj:stocky-pixie");

        // No project dir → the bare callsign, never a stray separator.
        let projectless = SessionRow {
            project_dir: String::new(),
            ..tagged
        };
        assert_eq!(session_row_title(&projectless), "stocky-pixie");
    }

    #[test]
    fn session_row_title_keeps_the_legacy_tagless_fallbacks() {
        let with_prompt = session_row(
            "sess-aaaaaaaa",
            None,
            Some("fix  the\nparser"),
            SessionState::Live,
        );
        assert_eq!(session_row_title(&with_prompt), "fix the parser");

        let bare = session_row("sess-aaaaaaaa", None, None, SessionState::Live);
        assert_eq!(session_row_title(&bare), "sess-aaa", "exactly id[..8]");

        // An auto title on a tagless row falls through to the prompt.
        let auto_titled = SessionRow {
            name: Some("Parser bug investigation".to_owned()),
            name_user_set: false,
            ..with_prompt
        };
        assert_eq!(session_row_title(&auto_titled), "fix the parser");
    }

    fn project_file_event(
        session_id: &str,
        owner_name: Option<&str>,
        owner_name_user_set: bool,
        owner_tag: Option<&str>,
    ) -> ProjectFileEvent {
        ProjectFileEvent {
            event: FileEventRow {
                tug_session_id: session_id.to_owned(),
                tool_use_id: "tu-1".to_owned(),
                file_path: "a.txt".to_owned(),
                tool_name: "Edit".to_owned(),
                op: "modified".to_owned(),
                origin: "proof".to_owned(),
                ambiguous: false,
                parent_tool_use_id: None,
                project_dir: "/proj".to_owned(),
                at: 0,
            },
            owner_name: owner_name.map(str::to_owned),
            owner_name_user_set,
            line_id: None,
            owner_tag: owner_tag.map(str::to_owned),
            owner_live: true,
        }
    }

    #[test]
    fn session_display_name_speaks_the_callsign_before_the_hash() {
        let tagged = project_file_event("sess-aaaaaaaa", None, false, Some("stocky-pixie"));
        assert_eq!(session_display_name(&tagged), "proj:stocky-pixie");

        let renamed = project_file_event(
            "sess-aaaaaaaa",
            Some("the parser work"),
            true,
            Some("stocky-pixie"),
        );
        assert_eq!(
            session_display_name(&renamed),
            "the parser work : proj:stocky-pixie"
        );

        let auto_titled = project_file_event(
            "sess-aaaaaaaa",
            Some("Parser bug investigation"),
            false,
            Some("stocky-pixie"),
        );
        assert_eq!(session_display_name(&auto_titled), "proj:stocky-pixie");

        // A legacy tagless row still degrades to exactly id[..8] — the
        // client's hash-equality sniff depends on that form.
        let legacy = project_file_event("sess-aaaaaaaa", None, false, None);
        assert_eq!(session_display_name(&legacy), "sess-aaa");
    }

    #[tokio::test]
    async fn run_changeset_commit_commits_exactly_the_listed_files() {
        let (_temp, repo) = init_repo();
        // Three dirty paths — one listed, one pre-staged into the index,
        // one untracked. The commit must take only the listed file and
        // leave everything else exactly as it was.
        std::fs::write(repo.join("a.txt"), "changed-a\n").unwrap();
        std::fs::write(repo.join("b.txt"), "b\n").unwrap();
        git(&repo, &["add", "b.txt"]);
        std::fs::write(repo.join("c.txt"), "c\n").unwrap();

        let receipt = run_changeset_commit(&repo, &["a.txt".to_string()], "commit a", None, false)
            .await
            .expect("commit succeeds");

        assert_eq!(receipt.sha.len(), 40, "full HEAD sha");
        let receipt_paths: Vec<&str> = receipt
            .numstat
            .lines()
            .filter_map(|l| l.split('\t').nth(2))
            .collect();
        assert_eq!(
            receipt_paths,
            ["a.txt"],
            "numstat lists only the listed file"
        );

        // b.txt stays staged-but-uncommitted; c.txt stays untracked.
        let status = git_stdout(&repo, &["status", "--porcelain"])
            .await
            .expect("status");
        assert!(
            status.contains("A  b.txt"),
            "pre-staged file untouched: {status}"
        );
        assert!(
            status.contains("?? c.txt"),
            "untracked file untouched: {status}"
        );
    }

    #[tokio::test]
    async fn run_changeset_commit_stages_untracked_selections() {
        let (_temp, repo) = init_repo();
        std::fs::write(repo.join("fresh.txt"), "fresh\n").unwrap();
        let receipt =
            run_changeset_commit(&repo, &["fresh.txt".to_string()], "add fresh", None, false)
                .await
                .expect("untracked selection commits");
        assert!(receipt.numstat.contains("fresh.txt"));
    }

    #[tokio::test]
    async fn run_changeset_commit_lands_the_session_trailer_pair() {
        let (_temp, repo) = init_repo();
        std::fs::write(repo.join("a.txt"), "changed\n").unwrap();
        // The deck path enriches the message with the citation + machine-id
        // pair before committing (do_changeset_commit → append_trailers).
        // Mirror that here.
        const FULL_ID: &str = "f6e43925-1a2b-4c3d-8e9f-0a1b2c3d4e5f";
        let pair: [(&str, &str); 2] = [
            ("Tug-Session", "stocky-pixie (f6e43925)"),
            ("Tug-Session-Id", FULL_ID),
        ];
        let message = tugchanges_core::append_trailers("commit a", &pair);
        run_changeset_commit(&repo, &["a.txt".to_string()], &message, None, false)
            .await
            .expect("commit succeeds");
        let read = |key: &'static str| {
            let repo = repo.clone();
            async move {
                git_stdout(
                    &repo,
                    &[
                        "log",
                        "-1",
                        &format!("--format=%(trailers:key={key},valueonly)"),
                    ],
                )
                .await
                .expect("git log reads the trailer")
                .trim()
                .to_owned()
            }
        };
        assert_eq!(read("Tug-Session").await, "stocky-pixie (f6e43925)");
        assert_eq!(read("Tug-Session-Id").await, FULL_ID);
        // A second append over the already-trailered message is a no-op —
        // both keys, so a re-draft never doubles either line.
        assert_eq!(tugchanges_core::append_trailers(&message, &pair), message);
    }

    #[tokio::test]
    async fn run_changeset_commit_refuses_empty_list_and_blank_message() {
        let (_temp, repo) = init_repo();
        assert!(
            run_changeset_commit(&repo, &[], "msg", None, false)
                .await
                .is_err()
        );
        std::fs::write(repo.join("a.txt"), "changed\n").unwrap();
        assert!(
            run_changeset_commit(&repo, &["a.txt".to_string()], "   ", None, false)
                .await
                .is_err()
        );
    }

    #[tokio::test]
    async fn run_changeset_commit_forwards_a_hunk_election() {
        let (_temp, repo) = init_repo();
        let original: String = (1..=60).map(|n| format!("line{n}\n")).collect();
        std::fs::write(repo.join("f.txt"), &original).unwrap();
        git(&repo, &["add", "f.txt"]);
        git(&repo, &["commit", "-q", "-m", "seed"]);
        let edited = original
            .replace("line2\n", "line2\nINSERTED-A\n")
            .replace("line30\n", "CHANGED-B\n");
        std::fs::write(repo.join("f.txt"), &edited).unwrap();

        let diff = git_stdout(
            &repo,
            &["diff", "--no-color", "--no-ext-diff", "--", "f.txt"],
        )
        .await
        .expect("diff");
        let ids: Vec<String> = tugchanges_core::parse_hunks(&diff)
            .into_iter()
            .map(|h| h.id)
            .collect();
        assert_eq!(ids.len(), 2, "diff was: {diff}");

        let mut election = std::collections::BTreeMap::new();
        election.insert("f.txt".to_string(), vec![ids[1].clone()]);
        run_changeset_commit(
            &repo,
            &["f.txt".to_string()],
            "land the second hunk",
            Some(election),
            false,
        )
        .await
        .expect("partial commit succeeds");

        let shown = git_stdout(&repo, &["show", "--no-color", "HEAD"])
            .await
            .expect("show");
        assert!(shown.contains("+CHANGED-B"), "commit was: {shown}");
        assert!(!shown.contains("INSERTED-A"), "commit was: {shown}");
    }

    #[tokio::test]
    async fn run_changeset_commit_error_carries_git_stderr() {
        let (_temp, repo) = init_repo();
        let err =
            run_changeset_commit(&repo, &["no-such-file.txt".to_string()], "msg", None, false)
                .await
                .expect_err("missing pathspec fails");
        assert!(
            err.detail.contains("no-such-file.txt"),
            "stderr detail names the bad path: {err}"
        );
    }

    /// A bare repo beside `repo`, wired up as its `origin`. A file-path remote
    /// is a real remote to git — it negotiates, updates refs and reports
    /// through the same porcelain — so the push path under test is the push
    /// path that ships, with nothing about the network mocked.
    fn add_bare_origin(temp: &tempfile::TempDir, repo: &Path) -> PathBuf {
        let origin = temp.path().join("origin.git");
        std::fs::create_dir_all(&origin).unwrap();
        let out = tugcore::test_fixtures::git::command()
            .arg("init")
            .arg("-q")
            .arg("--bare")
            .arg("-b")
            .arg("main")
            .arg(&origin)
            .output()
            .expect("run git init --bare");
        assert!(out.status.success(), "bare init: {:?}", out);
        git(repo, &["remote", "add", "origin", origin.to_str().unwrap()]);
        origin
    }

    #[tokio::test]
    async fn run_changeset_push_moves_a_file_remote() {
        let (temp, repo) = init_repo();
        let origin = add_bare_origin(&temp, &repo);
        git(&repo, &["push", "-q", "-u", "origin", "main"]);

        std::fs::write(repo.join("ahead.txt"), "ahead\n").unwrap();
        git(&repo, &["add", "."]);
        git(&repo, &["commit", "-q", "-m", "one ahead"]);

        let receipt = run_changeset_push(&repo).await.expect("push succeeds");

        assert_eq!(receipt.branch, "main");
        assert_eq!(receipt.upstream, "origin/main");
        assert_eq!(receipt.commits, 1, "exactly the one commit that was ahead");
        assert_eq!(receipt.subjects, ["one ahead"]);
        assert_eq!(receipt.after.len(), 40, "full HEAD sha");

        let head = git_stdout(&repo, &["rev-parse", "HEAD"])
            .await
            .expect("head");
        let remote = git_stdout(&origin, &["rev-parse", "main"])
            .await
            .expect("remote head");
        assert_eq!(remote, head, "the remote really moved to HEAD");
    }

    #[tokio::test]
    async fn run_changeset_push_refuses_nothing_to_push() {
        let (temp, repo) = init_repo();
        add_bare_origin(&temp, &repo);
        git(&repo, &["push", "-q", "-u", "origin", "main"]);

        let err = run_changeset_push(&repo)
            .await
            .expect_err("a branch level with its upstream refuses");
        assert_eq!(err, "Nothing to push — main is at origin/main");
    }

    #[tokio::test]
    async fn run_changeset_push_sets_upstream_when_none() {
        let (temp, repo) = init_repo();
        let origin = add_bare_origin(&temp, &repo);
        // No `-u` push has ever run here, so `@{u}` does not resolve.
        assert!(
            git_stdout(&repo, &["rev-parse", "--abbrev-ref", "@{u}"])
                .await
                .is_none(),
            "fixture starts with no upstream"
        );

        let receipt = run_changeset_push(&repo).await.expect("push succeeds");

        assert_eq!(
            receipt.before, PUSH_BEFORE_NEW,
            "a branch with no upstream has no before"
        );
        assert_eq!(receipt.upstream, "origin/main", "the push set the upstream");
        assert!(
            receipt.subjects.is_empty(),
            "a (new) push lists no subjects: {:?}",
            receipt.subjects
        );
        assert_eq!(receipt.commits, 1, "every commit on the branch arrived");

        let head = git_stdout(&repo, &["rev-parse", "HEAD"])
            .await
            .expect("head");
        assert_eq!(
            git_stdout(&origin, &["rev-parse", "main"]).await.as_deref(),
            Some(head.as_str()),
        );
    }

    #[tokio::test]
    async fn run_changeset_push_refuses_a_detached_head() {
        let (temp, repo) = init_repo();
        add_bare_origin(&temp, &repo);
        let head = git_stdout(&repo, &["rev-parse", "HEAD"])
            .await
            .expect("head");
        git(&repo, &["checkout", "-q", &head]);

        let err = run_changeset_push(&repo)
            .await
            .expect_err("a detached HEAD refuses");
        assert!(err.contains("detached"), "names the reason: {err}");
    }

    /// The header the deck's regex claims, byte for byte — `·` is U+00B7 and
    /// `→` is U+2192, and a parser written against either's lookalike would
    /// pass a test that built the string from the same constant.
    #[test]
    fn format_push_summary_shape() {
        let receipt = PushReceipt {
            branch: "main".to_string(),
            upstream: "origin/main".to_string(),
            before: "1111111111aaaaaaaaaa".to_string(),
            after: "2222222222bbbbbbbbbb".to_string(),
            commits: 2,
            subjects: vec!["newest".to_string(), "older".to_string()],
        };
        let summary = format_push_summary(&receipt);
        let mut lines = summary.lines();
        assert_eq!(
            lines.next(),
            Some(
                "pushed main \u{2192} origin/main \u{b7} 2 commit(s) \u{b7} 1111111111..2222222222"
            )
        );
        assert_eq!(lines.next(), Some("newest"));
        assert_eq!(lines.next(), Some("older"));
        assert_eq!(lines.next(), None);
    }

    /// A `(new)` push's summary is the header alone, and its `before` stays the
    /// literal rather than being truncated to ten characters of it.
    #[test]
    fn format_push_summary_keeps_the_new_literal() {
        let receipt = PushReceipt {
            branch: "feature".to_string(),
            upstream: "origin/feature".to_string(),
            before: PUSH_BEFORE_NEW.to_string(),
            after: "3333333333cccccccccc".to_string(),
            commits: 4,
            subjects: Vec::new(),
        };
        assert_eq!(
            format_push_summary(&receipt),
            "pushed feature \u{2192} origin/feature \u{b7} 4 commit(s) \u{b7} (new)..3333333333"
        );
    }

    fn file_stat(
        path: &str,
        status: &str,
        added: Option<u32>,
        deleted: Option<u32>,
    ) -> tugchanges_core::FileStat {
        tugchanges_core::FileStat {
            path: path.to_string(),
            status: status.to_string(),
            added,
            deleted,
        }
    }

    // ── the model-facing landing line ────────────────────────────────────────

    fn modified(path: &str) -> tugchanges_core::FileStat {
        file_stat(path, "modified", Some(1), Some(0))
    }

    /// A refused join's receipt reads as what it is, to the user and to the
    /// model: its header names the paths and never starts `joined`, so the
    /// `tug:landings` line carries it whole with no consequence that says
    /// the arc's worktree is gone.
    #[test]
    fn a_refused_join_receipt_names_its_paths_and_never_reads_as_joined() {
        let conflicts: Vec<String> = (1..=8).map(|n| format!("src/f{n}.rs")).collect();
        let summary = format_join_refused_summary("series", "main", &conflicts);
        let header = summary.lines().next().unwrap();
        assert_eq!(
            header,
            "join refused · series → main · conflicts in 8 paths: src/f1.rs, src/f2.rs, src/f3.rs, src/f4.rs, src/f5.rs, src/f6.rs (+2 more)"
        );
        assert!(summary.contains("Nothing landed on main"), "{summary}");
        let line = landing_model_line("/arc-join", &summary).expect("a told landing");
        assert_eq!(line, format!("- {header}"));
        assert!(!line.contains("gone"), "{line}");
    }

    #[test]
    fn landing_model_line_commit_caps_the_paths_at_six() {
        let files: Vec<_> = (1..=8).map(|i| modified(&format!("f{i}.rs"))).collect();
        let summary = format_commit_summary("302d43b5d1ffff", "Add the mic\n\nBody text.", &files);
        assert_eq!(
            landing_model_line("/commit", &summary).unwrap(),
            "- committed 302d43b5d1 · 8 file(s) · +8 −0 · \"Add the mic\" — paths: f1.rs, f2.rs, f3.rs, f4.rs, f5.rs, f6.rs (+2 more) — these changes are committed and no longer uncommitted in the working tree"
        );
    }

    #[test]
    fn landing_model_line_commit_cuts_a_long_subject_at_72_characters() {
        let subject = "x".repeat(80);
        let summary = format_commit_summary("0123456789ab", &subject, &[modified("a.rs")]);
        let line = landing_model_line("/commit", &summary).unwrap();
        assert!(
            line.contains(&format!(" · \"{}…\" — paths: a.rs", "x".repeat(72))),
            "{line}"
        );
    }

    #[test]
    fn landing_model_line_commit_keeps_a_subject_carrying_an_em_dash_whole() {
        let summary = format_commit_summary("0123456789ab", "Fold the rail — at last", &[]);
        assert_eq!(
            landing_model_line("/commit", &summary).unwrap(),
            "- committed 0123456789 · 0 file(s) · +0 −0 · \"Fold the rail — at last\" — these changes are committed and no longer uncommitted in the working tree"
        );
    }

    #[test]
    fn landing_model_line_commit_with_an_unrecognized_header_falls_back_to_it() {
        assert_eq!(
            landing_model_line("/commit", "something else\nfiles: not json").unwrap(),
            "- something else"
        );
        assert_eq!(landing_model_line("/commit", ""), None);
    }

    #[test]
    fn landing_model_line_join_reads_past_the_fit_and_record_lines() {
        let fit = tugarc_core::log::FitFact {
            head: "3f0a1c9e2b7d4f6a".to_string(),
            base: "91c4de70f2a3b5c7".to_string(),
            current: true,
            head_moved: false,
            base_moved: false,
        };
        let record = arc_record();
        let summary = format_join_summary(&JoinSummary {
            sha: "9ac1e0f2aa1234",
            arc: "dictation",
            base: "main",
            rounds: 3,
            message: "Dictation stop and send\n\nThe body.",
            files: &[modified("a.ts"), modified("b.ts")],
            fit: Some(&fit),
            record: Some(&record),
        });
        assert_eq!(
            landing_model_line("/arc-join", &summary).unwrap(),
            "- joined 9ac1e0f2aa · dictation → main · 3 round(s) · \"Dictation stop and send\" — paths: a.ts, b.ts — the arc's worktree and branch are gone; its work is on main"
        );
    }

    #[test]
    fn landing_model_line_join_with_no_files_line_omits_the_paths() {
        let summary = join_summary("9ac1e0f2aa1234", "lane", "trunk", 1, "Land it", &[], None);
        assert_eq!(
            landing_model_line("/arc-join", &summary).unwrap(),
            "- joined 9ac1e0f2aa · lane → trunk · 1 round(s) · \"Land it\" — the arc's worktree and branch are gone; its work is on trunk"
        );
    }

    #[test]
    fn landing_model_line_push_of_a_new_upstream() {
        let summary = format_push_summary(&PushReceipt {
            branch: "feature".to_string(),
            upstream: "origin/feature".to_string(),
            before: PUSH_BEFORE_NEW.to_string(),
            after: "3333333333cccccccccc".to_string(),
            commits: 4,
            subjects: Vec::new(),
        });
        assert_eq!(
            landing_model_line("/push", &summary).unwrap(),
            "- pushed feature → origin/feature · 4 commit(s) · (new)..3333333333 — the upstream now has these commits"
        );
    }

    #[test]
    fn landing_model_line_discard_with_only_a_header() {
        let summary = format_discard_summary("lane", 0, 0, &[], None);
        assert_eq!(
            landing_model_line("/arc-discard", &summary).unwrap(),
            "- discarded lane · 0 round(s) — the arc's worktree and branch are gone and its work was not landed"
        );
    }

    #[test]
    fn landing_model_line_arc_run_tells_endings_and_not_pickups() {
        assert_eq!(
            landing_model_line("/arc-run", "arc complete · x\nopened on brief.md").unwrap(),
            "- arc complete · x — its stages are finished; the worktree and branch stay until the user joins or discards it"
        );
        assert_eq!(
            landing_model_line(
                "/arc-run",
                "arc picked back up · x · in implement · a step closed"
            ),
            None
        );
        assert_eq!(
            landing_model_line(
                "/arc-run",
                "arc stopped · x · in review — the arc was discarded\nthere is nothing to resume"
            )
            .unwrap(),
            "- arc stopped · x · in review — the arc was discarded — there is nothing to resume"
        );
        assert_eq!(
            landing_model_line(
                "/arc-run",
                "arc stopped · x · in devise — the plan does not lint"
            )
            .unwrap(),
            "- arc stopped · x · in devise — the plan does not lint"
        );
    }

    #[test]
    fn landing_model_line_of_an_untold_command_is_none() {
        assert_eq!(landing_model_line("ls", "a\nb"), None);
        assert_eq!(
            landing_model_line("/arc-delete-documents", "deleted the documents for x"),
            None
        );
    }

    /// `session show` drops a line's tail only when it starts with one of the
    /// writer's own prefixes. So every consequence must start with one, and no
    /// `arc stopped` line's tail may — or a reason would be cut as a
    /// consequence.
    #[test]
    fn landing_model_line_consequences_start_with_a_published_prefix() {
        use tugcore::session_transcript::LANDING_CONSEQUENCE_PREFIXES as PREFIXES;
        let tail = |line: &str| line.rsplit_once(" — ").map(|(_, t)| t.to_string()).unwrap();
        let told = [
            (
                "/commit",
                format_commit_summary("0123456789ab", "Subject", &[modified("a.rs")]),
            ),
            (
                "/push",
                format_push_summary(&PushReceipt {
                    branch: "main".to_string(),
                    upstream: "origin/main".to_string(),
                    before: "1111111111aaaa".to_string(),
                    after: "2222222222bbbb".to_string(),
                    commits: 1,
                    subjects: vec!["one".to_string()],
                }),
            ),
            (
                "/arc-join",
                join_summary("0123456789ab", "a", "main", 1, "Msg", &[], None),
            ),
            (
                "/arc-join",
                "joined 0123456789 · unparsable header\nMsg".to_string(),
            ),
            (
                "/arc-discard",
                format_discard_summary("a", 2, 3, &["r1".to_string()], Some("x")),
            ),
            ("/arc-run", "arc complete · a".to_string()),
        ];
        for (command, output) in told {
            let line = landing_model_line(command, &output).unwrap();
            let tail = tail(&line);
            assert!(
                PREFIXES.iter().any(|p| tail.starts_with(p)),
                "{command}: consequence {tail:?} starts with no published prefix"
            );
        }
        for output in [
            "arc stopped · a · in review — the arc was discarded\nthere is nothing to resume",
            "arc stopped · a · in devise — the plan does not lint",
        ] {
            let line = landing_model_line("/arc-run", output).unwrap();
            let tail = tail(&line);
            assert!(
                !PREFIXES.iter().any(|p| tail.starts_with(p)),
                "a stopped line's tail {tail:?} would be cut as a consequence"
            );
        }
    }

    fn landing_row(id: i64, command: &str, output: &str) -> crate::shell_ledger::ShellExchangeRow {
        crate::shell_ledger::ShellExchangeRow {
            id,
            tug_session_id: "s".to_string(),
            line_id: "s".to_string(),
            seq: id,
            command: command.to_string(),
            output: output.to_string(),
            exit_code: Some(0),
            cwd: "/proj".to_string(),
            cwd_after: None,
            started_at_ms: 0,
            settled_at_ms: 0,
            anchor_msg_id: None,
            offer_key: None,
        }
    }

    #[test]
    fn build_landings_block_is_none_with_nothing_to_tell() {
        assert_eq!(build_landings_block(&[]), None);
        assert_eq!(
            build_landings_block(&[landing_row(
                1,
                "/arc-run",
                "arc picked back up · x · in a · b"
            )]),
            None
        );
    }

    #[test]
    fn build_landings_block_opens_with_the_marker_and_heading() {
        let block = build_landings_block(&[
            landing_row(1, "/push", "pushed main → origin/main · 1 commit(s) · a..b"),
            landing_row(2, "/arc-run", "arc complete · x"),
        ])
        .unwrap();
        let lines: Vec<&str> = block.lines().collect();
        assert_eq!(lines.len(), 4);
        assert_eq!(lines[0], tugcore::session_transcript::LANDINGS_MARKER);
        assert_eq!(lines[1], tugcore::session_transcript::LANDINGS_HEADING);
        assert!(lines[2].starts_with("- pushed main"));
        assert!(lines[3].starts_with("- arc complete · x"));
        assert!(!block.ends_with('\n'));
    }

    #[test]
    fn build_landings_block_keeps_the_newest_twelve() {
        let rows: Vec<_> = (1..=14)
            .map(|i| landing_row(i, "/arc-run", &format!("arc complete · a{i}")))
            .collect();
        let block = build_landings_block(&rows).unwrap();
        let lines: Vec<&str> = block.lines().collect();
        assert_eq!(lines.len(), 2 + 1 + 12);
        assert_eq!(lines[2], "- … and 2 earlier landing(s) not listed");
        assert!(lines[3].starts_with("- arc complete · a3 "));
        assert!(lines[14].starts_with("- arc complete · a14 "));
    }

    /// A join summary with no arc record — the shape every case written
    /// before the record existed pins, and the shape a legacy row still
    /// carries. Keeps those assertions reading as the seven facts they are
    /// about rather than as a struct literal with a `record: None` on it.
    fn join_summary(
        sha: &str,
        arc: &str,
        base: &str,
        rounds: u32,
        message: &str,
        files: &[tugchanges_core::FileStat],
        fit: Option<&tugarc_core::log::FitFact>,
    ) -> String {
        format_join_summary(&JoinSummary {
            sha,
            arc,
            base,
            rounds,
            message,
            files,
            fit,
            record: None,
        })
    }

    /// A record with every optional part present, so a case can drop the ones
    /// it is not about.
    fn arc_record() -> tugarc_core::ArcRecord {
        tugarc_core::ArcRecord {
            arc: "join-lane".to_string(),
            document: Some(".tug/arcs/join-lane/plan.md".to_string()),
            kind: None,
            engine: None,
            plan: Some(".tug/arcs/join-lane/plan.md".to_string()),
            stages: vec![
                tugarc_core::ArcStageLine {
                    stage: tugarc_core::ArcStage::Devise,
                    session_id: "sess-devise".to_string(),
                    model: Some("opus".to_string()),
                    at: "2026-09-06T00:00:00Z".to_string(),
                },
                tugarc_core::ArcStageLine {
                    stage: tugarc_core::ArcStage::Implement,
                    session_id: "sess-implement".to_string(),
                    model: None,
                    at: "2026-09-06T01:00:00Z".to_string(),
                },
            ],
            notes: Vec::new(),
            limit: None,
            asked_choices: Vec::new(),
            question: None,
            asked: Default::default(),
            answer: None,
            stopped: None,
            last_stop: None,
            stopping: None,
            resume: None,
            dispatched: None,
            owner: None,
            done: false,
            last_activity: None,
        }
    }

    #[test]
    fn format_commit_summary_single_file() {
        let s = format_commit_summary(
            "0123456789abcdef",
            "Fix the thing",
            &[file_stat("src/a.rs", "modified", Some(3), Some(1))],
        );
        assert_eq!(
            s,
            "committed 0123456789 · 1 file(s) · +3 −1\n\
             files: [{\"path\":\"src/a.rs\",\"status\":\"modified\",\"added\":3,\"removed\":1}]\n\
             Fix the thing"
        );
    }

    #[test]
    fn format_commit_summary_keeps_the_full_multi_line_message() {
        let s = format_commit_summary(
            "abcdef0123456789",
            "Subject line\n\nA longer body paragraph.",
            &[
                file_stat("src/a.rs", "modified", Some(10), Some(2)),
                file_stat("src/b.rs", "created", Some(4), Some(0)),
            ],
        );
        assert_eq!(
            s,
            "committed abcdef0123 · 2 file(s) · +14 −2\n\
             files: [{\"path\":\"src/a.rs\",\"status\":\"modified\",\"added\":10,\"removed\":2},\
             {\"path\":\"src/b.rs\",\"status\":\"created\",\"added\":4,\"removed\":0}]\n\
             Subject line\n\nA longer body paragraph."
        );
    }

    #[test]
    fn format_commit_summary_counts_binary_absent_columns_as_zero() {
        // A binary file reports no ± counts (`None`); it counts toward the file
        // total but adds 0 to the ± sums and serializes as 0.
        let s = format_commit_summary(
            "ffffffffffffffff",
            "Add an image",
            &[
                file_stat("assets/logo.png", "created", None, None),
                file_stat("src/a.rs", "modified", Some(5), Some(3)),
            ],
        );
        assert_eq!(
            s,
            "committed ffffffffff · 2 file(s) · +5 −3\n\
             files: [{\"path\":\"assets/logo.png\",\"status\":\"created\",\"added\":0,\"removed\":0},\
             {\"path\":\"src/a.rs\",\"status\":\"modified\",\"added\":5,\"removed\":3}]\n\
             Add an image"
        );
    }

    #[test]
    fn format_join_summary_names_the_arc_the_base_and_the_rounds() {
        let s = join_summary(
            "0123456789abcdef",
            "join-lane",
            "main",
            5,
            "tugarc(join-lane): land the join surface",
            &[],
            None,
        );
        assert_eq!(
            s,
            "joined 0123456789 · join-lane → main · 5 round(s)\n\
             tugarc(join-lane): land the join surface"
        );
    }

    /// Over a real repository, because the bug this pins is one only git can
    /// show: `diff-tree` does not recurse by default. `--numstat` implies it
    /// and `--name-status` does not, so without an explicit `-r` the status
    /// read returns `M<TAB>src` for a whole directory, no path in it matches,
    /// and every file silently takes the "modified" default — a created file
    /// in a nested directory would be labelled modified in a durable receipt.
    #[tokio::test]
    async fn landing_file_stats_reads_nested_paths_and_their_real_statuses() {
        let (_temp, repo) = init_repo();
        std::fs::create_dir_all(repo.join("src/deep")).unwrap();
        std::fs::write(repo.join("src/deep/created.txt"), "new\n").unwrap();
        std::fs::write(repo.join("committed.txt"), "base\nmore\n").unwrap();
        git(&repo, &["add", "-A"]);
        git(&repo, &["commit", "-q", "-m", "second"]);
        let sha = git_stdout(&repo, &["rev-parse", "HEAD"])
            .await
            .expect("HEAD resolves");
        let stats = landing_file_stats(&repo, &sha).await;
        let by_path: std::collections::HashMap<&str, &tugchanges_core::FileStat> =
            stats.iter().map(|f| (f.path.as_str(), f)).collect();
        // The nested path arrives whole, not as its top directory.
        let created = by_path
            .get("src/deep/created.txt")
            .expect("the nested file is listed by its full path");
        assert_eq!(created.status, "created");
        assert_eq!(created.added, Some(1));
        let modified = by_path
            .get("committed.txt")
            .expect("the touched file is listed");
        assert_eq!(modified.status, "modified");
    }

    /// The v2 shape, and the literal the deck's tests copy verbatim — the same
    /// pinning discipline the commit receipt already runs on.
    #[test]
    fn format_join_summary_carries_the_files_line() {
        let s = join_summary(
            "0123456789abcdef",
            "join-lane",
            "main",
            5,
            "tugarc(join-lane): land the join surface",
            &[
                file_stat("src/a.rs", "modified", Some(16), Some(1)),
                file_stat("src/b.rs", "created", Some(4), Some(0)),
            ],
            None,
        );
        assert_eq!(
            s,
            "joined 0123456789 · join-lane → main · 5 round(s)\n\
             files: [{\"path\":\"src/a.rs\",\"status\":\"modified\",\"added\":16,\"removed\":1},\
             {\"path\":\"src/b.rs\",\"status\":\"created\",\"added\":4,\"removed\":0}]\n\
             tugarc(join-lane): land the join surface"
        );
    }

    /// An empty file list omits the line entirely rather than writing an empty
    /// array — which is byte-for-byte the shape every receipt written before
    /// the line existed carries, so legacy and no-list are one code path.
    #[test]
    fn format_join_summary_omits_the_files_line_when_there_are_none() {
        let s = join_summary("abc1234567def", "d", "trunk", 1, "Subject line", &[], None);
        assert_eq!(
            s,
            "joined abc1234567 · d → trunk · 1 round(s)\nSubject line"
        );
        assert!(!s.contains("files:"));
    }

    /// The fit line's position is the contract: between the header and
    /// `files:`, claimed by its prefix rather than by an index.
    #[test]
    fn format_join_summary_carries_the_fit_between_the_header_and_the_files() {
        let fit = tugarc_core::log::FitFact {
            head: "3f0a1c9e2b7d4f6a".to_string(),
            base: "91c4de70f2a3b5c7".to_string(),
            current: true,
            head_moved: false,
            base_moved: false,
        };
        let s = join_summary(
            "0123456789abcdef",
            "join-lane",
            "main",
            5,
            "tugarc(join-lane): land the join surface",
            &[file_stat("src/a.rs", "modified", Some(16), Some(1))],
            Some(&fit),
        );
        assert_eq!(
            s,
            "joined 0123456789 · join-lane → main · 5 round(s)\n\
             fit: verified 3f0a1c9e2b onto 91c4de70f2\n\
             files: [{\"path\":\"src/a.rs\",\"status\":\"modified\",\"added\":16,\"removed\":1}]\n\
             tugarc(join-lane): land the join surface"
        );
    }

    /// A stale fit says `stale` and still names the pair — a receipt that
    /// showed a head without the base it was verified onto would name no tree.
    #[test]
    fn format_join_summary_says_stale_and_still_names_the_pair() {
        let fit = tugarc_core::log::FitFact {
            head: "3f0a1c9e2b7d4f6a".to_string(),
            base: "91c4de70f2a3b5c7".to_string(),
            current: false,
            head_moved: false,
            base_moved: true,
        };
        let s = join_summary("abc1234567def", "d", "trunk", 1, "Subject", &[], Some(&fit));
        assert_eq!(
            s,
            "joined abc1234567 · d → trunk · 1 round(s)\n\
             fit: stale 3f0a1c9e2b onto 91c4de70f2\n\
             Subject"
        );
    }

    /// Both optional lines, in every combination — the four shapes the deck's
    /// cursor has to survive, pinned on the server that writes them.
    #[test]
    fn format_join_summary_is_parse_stable_across_every_optional_line() {
        let fit = tugarc_core::log::FitFact {
            head: "3f0a1c9e2b7d4f6a".to_string(),
            base: "91c4de70f2a3b5c7".to_string(),
            current: true,
            head_moved: false,
            base_moved: false,
        };
        let files = [file_stat("src/a.rs", "modified", Some(1), Some(0))];

        // Fit, no files.
        let fit_only = join_summary("abc1234567def", "d", "trunk", 1, "Subject", &[], Some(&fit));
        assert_eq!(
            fit_only.lines().nth(1),
            Some("fit: verified 3f0a1c9e2b onto 91c4de70f2")
        );
        assert_eq!(fit_only.lines().nth(2), Some("Subject"));
        assert!(!fit_only.contains("files:"));

        // Files, no fit — the pre-fit shape, with `files:` still at index 1.
        let files_only = join_summary("abc1234567def", "d", "trunk", 1, "Subject", &files, None);
        assert!(
            files_only
                .lines()
                .nth(1)
                .is_some_and(|l| l.starts_with("files: "))
        );
        assert!(!files_only.contains("fit:"));

        // Both.
        let both = join_summary(
            "abc1234567def",
            "d",
            "trunk",
            1,
            "Subject",
            &files,
            Some(&fit),
        );
        assert!(both.lines().nth(1).is_some_and(|l| l.starts_with("fit: ")));
        assert!(
            both.lines()
                .nth(2)
                .is_some_and(|l| l.starts_with("files: "))
        );
        assert_eq!(both.lines().nth(3), Some("Subject"));

        // Neither.
        let neither = join_summary("abc1234567def", "d", "trunk", 1, "Subject", &[], None);
        assert_eq!(neither.lines().nth(1), Some("Subject"));
    }

    /// The record's lines in full, byte for byte: the document, one line per
    /// stage, then the plan — every one wearing `arc: ` — seated between
    /// `fit:` and `files:` ([B03], [B08]). The second stage's `None` model is
    /// the literal `account default`, written by the server so the absence is
    /// already a word by the time the deck reads it.
    #[test]
    fn format_join_summary_carries_the_arc_record_between_the_fit_and_the_files() {
        let fit = tugarc_core::log::FitFact {
            head: "3f0a1c9e2b7d4f6a".to_string(),
            base: "91c4de70f2a3b5c7".to_string(),
            current: true,
            head_moved: false,
            base_moved: false,
        };
        let record = arc_record();
        let s = format_join_summary(&JoinSummary {
            sha: "0123456789abcdef",
            arc: "join-lane",
            base: "main",
            rounds: 5,
            message: "tugarc(join-lane): land the join surface",
            files: &[file_stat("src/a.rs", "modified", Some(16), Some(1))],
            fit: Some(&fit),
            record: Some(&record),
        });
        assert_eq!(
            s,
            "joined 0123456789 · join-lane → main · 5 round(s)\n\
             fit: verified 3f0a1c9e2b onto 91c4de70f2\n\
             arc: opened on .tug/arcs/join-lane/plan.md\n\
             arc: devise · opus · sess-devise\n\
             arc: implement · account default · sess-implement\n\
             arc: plan .tug/arcs/join-lane/plan.md\n\
             files: [{\"path\":\"src/a.rs\",\"status\":\"modified\",\"added\":16,\"removed\":1}]\n\
             tugarc(join-lane): land the join surface"
        );
    }

    /// With neither neighbour present the record still sits where its prefixes
    /// put it — the cursor rule is what seats these lines, not an index.
    #[test]
    fn format_join_summary_carries_the_arc_record_with_no_fit_and_no_files() {
        let record = arc_record();
        let s = format_join_summary(&JoinSummary {
            sha: "abc1234567def",
            arc: "d",
            base: "trunk",
            rounds: 1,
            message: "Subject",
            files: &[],
            fit: None,
            record: Some(&record),
        });
        assert_eq!(
            s,
            "joined abc1234567 · d → trunk · 1 round(s)\n\
             arc: opened on .tug/arcs/join-lane/plan.md\n\
             arc: devise · opus · sess-devise\n\
             arc: implement · account default · sess-implement\n\
             arc: plan .tug/arcs/join-lane/plan.md\n\
             Subject"
        );
    }

    /// Each part of the record is omitted on its own. An arc that opened on
    /// nothing and produced no plan writes its stages and nothing else — the
    /// same one-degradation-not-two discipline `fit:` and `files:` keep.
    #[test]
    fn format_join_summary_omits_the_record_parts_the_arc_has_none_of() {
        let mut record = arc_record();
        record.document = None;
        record.plan = None;
        let s = format_join_summary(&JoinSummary {
            sha: "abc1234567def",
            arc: "d",
            base: "trunk",
            rounds: 1,
            message: "Subject",
            files: &[],
            fit: None,
            record: Some(&record),
        });
        assert_eq!(
            s,
            "joined abc1234567 · d → trunk · 1 round(s)\n\
             arc: devise · opus · sess-devise\n\
             arc: implement · account default · sess-implement\n\
             Subject"
        );
    }

    /// A record with nothing in it at all writes no `arc: ` line, so the
    /// summary is byte-identical to the legacy shape. `Some(record)` is not
    /// itself a claim that there is a record to show.
    #[test]
    fn format_join_summary_writes_no_record_lines_for_an_empty_record() {
        let mut record = arc_record();
        record.document = None;
        record.plan = None;
        record.stages.clear();
        let with_empty = format_join_summary(&JoinSummary {
            sha: "abc1234567def",
            arc: "d",
            base: "trunk",
            rounds: 1,
            message: "Subject",
            files: &[],
            fit: None,
            record: Some(&record),
        });
        assert_eq!(
            with_empty,
            join_summary("abc1234567def", "d", "trunk", 1, "Subject", &[], None)
        );
        assert!(!with_empty.contains("arc: "));
    }

    /// The message still begins where the prefixes stop, whatever the record
    /// carries — a squash message whose own first word is *plan* is a message
    /// a human writes, and `arc: ` is the token that keeps it out of the
    /// record ([B08]).
    #[test]
    fn format_join_summary_keeps_a_message_that_starts_with_plan_out_of_the_record() {
        let record = arc_record();
        let s = format_join_summary(&JoinSummary {
            sha: "abc1234567def",
            arc: "d",
            base: "trunk",
            rounds: 1,
            message: "plan the next lane\n\nopened on nothing in particular.",
            files: &[],
            fit: None,
            record: Some(&record),
        });
        assert!(s.ends_with("plan the next lane\n\nopened on nothing in particular."));
        assert_eq!(
            s.lines().filter(|l| l.starts_with("arc: ")).count(),
            4,
            "the record's four lines and nothing the message contributed"
        );
    }
    #[test]
    fn format_join_summary_keeps_the_full_multi_line_message() {
        let s = join_summary(
            "abcdef0123456789",
            "d",
            "trunk",
            1,
            "  Subject line\n\nA longer body paragraph.\n",
            &[],
            None,
        );
        assert_eq!(
            s,
            "joined abcdef0123 · d → trunk · 1 round(s)\n\
             Subject line\n\nA longer body paragraph."
        );
    }

    #[test]
    fn format_delete_documents_summary_names_the_files_and_where_they_were_kept() {
        let s = format_delete_documents_summary(
            "ghost",
            &["brief.md".to_string(), "tasks.md".to_string()],
        );
        assert_eq!(
            s,
            "deleted the documents for ghost\n\
             Removed .tug/arcs/ghost/: brief.md, tasks.md\n\
             Kept in the arc archive; `tugtool arc show ghost --document <kind>` reads them back."
        );
    }

    /// A directory that was already empty still says what the delete means —
    /// the sentence about the archive is the point of the receipt, not the
    /// file list.
    #[test]
    fn format_delete_documents_summary_keeps_its_archive_line_without_files() {
        assert_eq!(
            format_delete_documents_summary("ghost", &[]),
            "deleted the documents for ghost\n\
             Kept in the arc archive; `tugtool arc show ghost --document <kind>` reads them back."
        );
    }

    #[test]
    fn format_discard_summary_lists_the_round_subjects() {
        let s = format_discard_summary(
            "spike",
            2,
            3,
            &["first round".to_string(), "second round".to_string()],
            None,
        );
        assert_eq!(
            s,
            "discarded spike · 2 round(s), 3 file(s)\n\
             first round\nsecond round"
        );
    }

    #[test]
    fn format_discard_summary_of_a_clean_arc_is_one_line() {
        assert_eq!(
            format_discard_summary("spike", 0, 0, &[], None),
            "discarded spike · 0 round(s)"
        );
    }

    /// A discarded arc's documents outlive it, and the receipt says so — the
    /// one thing a discard keeps rather than destroys.
    #[test]
    fn format_discard_summary_says_the_documents_stay() {
        assert_eq!(
            format_discard_summary("spike", 0, 0, &[], Some("/repo/.tug/arcs/spike")),
            "discarded spike · 0 round(s)\n\
             Its documents stay at .tug/arcs/spike/."
        );
    }

    #[test]
    fn arc_file_rows_map_letters_and_renames() {
        // The parse now lives in tugarc-core (shared with the CLI); what this
        // layer owns is the letter → op mapping and the score-stripped status.
        let files: Vec<ChangesetFile> = [
            ("added.txt", "A"),
            ("changed.txt", "M"),
            ("gone.txt", "D"),
            ("new.txt", "R100"),
        ]
        .into_iter()
        .map(|(path, status)| {
            arc_file_row(tugarc_core::ArcDetailFile {
                path: path.to_owned(),
                status: status.to_owned(),
                added: None,
                deleted: None,
            })
        })
        .collect();
        let got: Vec<(&str, &str, &str)> = files
            .iter()
            .map(|f| (f.path.as_str(), f.git_status.as_str(), f.op.as_str()))
            .collect();
        assert_eq!(
            got,
            [
                ("added.txt", "A", "created"),
                ("changed.txt", "M", "modified"),
                ("gone.txt", "D", "deleted"),
                ("new.txt", "R", "renamed"),
            ]
        );
    }

    /// Two sessions open one project via two different spellings (real path and
    /// a symlink to it). The relay canonicalizes `project_dir` at write, so both
    /// land in one canonical `file_events` bucket and compose attributes both —
    /// closing the multi-spelling dedup gap.
    #[cfg(unix)]
    #[tokio::test]
    async fn two_spellings_one_project_attribute_to_one_bucket() {
        let (_dir, root) = init_repo();
        let link_home = tempfile::tempdir().unwrap();
        let link = link_home.path().join("link");
        std::os::unix::fs::symlink(&root, &link).unwrap();

        std::fs::write(root.join("a.txt"), "x").unwrap();
        std::fs::write(root.join("b.txt"), "x").unwrap();

        let ledger = SessionLedger::open_in_memory().unwrap();
        ledger
            .record_spawn(
                tugcore::engine::Engine::default(),
                "sess-a",
                "ws",
                &root.to_string_lossy(),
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
                "ws",
                &link.to_string_lossy(),
                "card-2",
                0,
                "sess-b",
                None,
            )
            .unwrap();

        // Each session's write canonicalizes its own spelling; both resolve to
        // the same canonical bucket.
        let pd_a = CanonicalPath::from_raw(&root);
        let pd_b = CanonicalPath::from_raw(&link);
        assert_eq!(
            pd_a.as_str(),
            pd_b.as_str(),
            "both spellings canonicalize alike"
        );
        ledger
            .record_file_event(&event(
                "sess-a",
                "tu-1",
                &root.join("a.txt"),
                pd_a.as_path(),
            ))
            .unwrap();
        ledger
            .record_file_event(&event(
                "sess-b",
                "tu-2",
                &root.join("b.txt"),
                pd_b.as_path(),
            ))
            .unwrap();

        let snapshot = compose_snapshot(&root, Some(&ledger)).await.expect("repo");
        let owners: Vec<&str> = snapshot
            .changesets
            .iter()
            .filter_map(|e| match e {
                ChangesetEntry::Session { owner_id, .. } => Some(owner_id.as_str()),
                _ => None,
            })
            .collect();
        assert!(
            owners.contains(&"sess-a"),
            "session A attributed: {owners:?}"
        );
        assert!(
            owners.contains(&"sess-b"),
            "session B (other spelling) attributed: {owners:?}"
        );
        assert!(
            snapshot.unattributed.is_empty(),
            "no file falls to unattributed: {:?}",
            snapshot.unattributed
        );
    }

    /// `sessions.project_dir` is a persisted key, so it holds the gateway's
    /// Claude-form spelling, not the path the spawn was typed under ([L29]),
    /// and `list_for_project_dir` finds the row under either spelling.
    ///
    /// This REVERSES the earlier rule ([P05]) that kept the column raw so a
    /// raw-string lookup would match it: that left one directory under two
    /// keys, and the Choose Session sheet showed a project twice, split
    /// between its symlink and its target.
    #[cfg(unix)]
    #[tokio::test]
    async fn sessions_project_dir_is_canonical() {
        let (_dir, root) = init_repo();
        let link_home = tempfile::tempdir().unwrap();
        let link = link_home.path().join("link");
        std::os::unix::fs::symlink(&root, &link).unwrap();
        let raw = link.to_string_lossy().to_string();

        let ledger = SessionLedger::open_in_memory().unwrap();
        ledger
            .record_spawn(
                tugcore::engine::Engine::default(),
                "sess-a",
                "ws",
                &raw,
                "card-1",
                0,
                "sess-a",
                None,
            )
            .unwrap();

        let rows = ledger.list_for_project_dir(&raw).unwrap();
        assert_eq!(
            rows.len(),
            1,
            "picker finds the session by its raw typed path"
        );
        let canonical = crate::path_resolver::resolve_to_claude_form(&link)
            .to_string_lossy()
            .into_owned();
        assert_ne!(canonical, raw, "the link resolves to its target");
        assert_eq!(
            rows[0].project_dir, canonical,
            "sessions.project_dir holds the gateway's spelling"
        );
        assert_eq!(
            ledger.list_for_project_dir(&canonical).unwrap().len(),
            1,
            "the canonical spelling finds the same session"
        );
    }

    /// The `ee31685b` shape: a legacy absolute `file_path` under one spelling of
    /// a directory, `project_dir` under another (a symlink standing in for the
    /// `/u` firmlink). The reconciler bridge collapses both to the same
    /// repo-relative key, so the file is attributed — not Unattributed.
    #[cfg(unix)]
    #[tokio::test]
    async fn firmlink_split_row_is_attributed() {
        let (_dir, root) = init_repo();
        std::fs::write(root.join("rail-frame.md"), "edit").unwrap();
        let link_home = tempfile::tempdir().unwrap();
        let link = link_home.path().join("link");
        std::os::unix::fs::symlink(&root, &link).unwrap();

        let ledger = SessionLedger::open_in_memory().unwrap();
        ledger
            .record_spawn(
                tugcore::engine::Engine::default(),
                "sess",
                "ws",
                &link.to_string_lossy(),
                "card-1",
                0,
                "sess",
                None,
            )
            .unwrap();
        // Legacy row: absolute file_path under the real path, project_dir the
        // symlink spelling — the two disagree, exactly the live bug.
        ledger
            .record_file_event(&event("sess", "tu-1", &root.join("rail-frame.md"), &link))
            .unwrap();

        // Compose against the symlink spelling (repo_root_for returns it verbatim).
        let snapshot = compose_snapshot(&link, Some(&ledger)).await.expect("repo");
        let owners: Vec<&str> = snapshot
            .changesets
            .iter()
            .filter_map(|e| match e {
                ChangesetEntry::Session {
                    owner_id, files, ..
                } if !files.is_empty() => Some(owner_id.as_str()),
                _ => None,
            })
            .collect();
        assert_eq!(
            owners,
            ["sess"],
            "the split row is attributed to its session"
        );
        assert!(
            snapshot.unattributed.is_empty(),
            "nothing falls to unattributed: {:?}",
            snapshot.unattributed
        );
    }

    /// A deleted file has no inode, but both sides speak git's repo-relative
    /// language, so a new capture-time (repo-relative) row reconciles against
    /// git's `D` entry.
    #[cfg(unix)]
    #[tokio::test]
    async fn deleted_file_reconciles_repo_relative() {
        let (_dir, root) = init_repo();
        std::fs::remove_file(root.join("committed.txt")).unwrap();

        let ledger = SessionLedger::open_in_memory().unwrap();
        let pd = CanonicalPath::from_raw(&root);
        ledger
            .record_spawn(
                tugcore::engine::Engine::default(),
                "sess",
                "ws",
                pd.as_str(),
                "card-1",
                0,
                "sess",
                None,
            )
            .unwrap();
        // New capture-time form: repo-relative file_path, op deleted. The
        // deletion postdates the repo's init commit, so the row is live.
        let mut ev = event("sess", "tu-1", Path::new("committed.txt"), pd.as_path());
        ev.op = "deleted".to_owned();
        ev.at = crate::session_ledger::now_millis() + 2_000;
        ledger.record_file_event(&ev).unwrap();

        let snapshot = compose_snapshot(&root, Some(&ledger)).await.expect("repo");
        let owned: Vec<&str> = snapshot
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
            ["committed.txt"],
            "the deleted file reconciles via its repo-relative key"
        );
        assert!(snapshot.unattributed.is_empty());
    }

    /// Unit coverage of the bridge decision table: relative passes through,
    /// absolute strips, and a firmlink-split (repo_root via a symlink) collapses
    /// through the gateway before the strip.
    #[cfg(unix)]
    #[test]
    fn bridge_passes_through_relative_and_strips_absolute() {
        let any = Path::new("/any/repo");
        assert_eq!(
            repo_relative(&CanonicalPath::from_raw(any), any, "arc/x.md"),
            "arc/x.md"
        );

        let tmp = tempfile::tempdir().unwrap();
        let root = tugcore::pathform::resolve_to_claude_form(tmp.path());
        std::fs::write(root.join("a.txt"), "x").unwrap();
        assert_eq!(
            repo_relative(
                &CanonicalPath::from_raw(&root),
                &root,
                root.join("a.txt").to_str().unwrap()
            ),
            "a.txt"
        );

        let link_home = tempfile::tempdir().unwrap();
        let link = link_home.path().join("link");
        std::os::unix::fs::symlink(&root, &link).unwrap();
        assert_eq!(
            repo_relative(
                &CanonicalPath::from_raw(&link),
                &link,
                root.join("a.txt").to_str().unwrap()
            ),
            "a.txt",
            "firmlink-split repo_root collapses through the gateway"
        );
    }

    /// A first compose converts a project's legacy absolute rows to canonical
    /// project_dir + repo-relative file_path; a second compose (marker set)
    /// does no further writes.
    #[cfg(unix)]
    #[tokio::test]
    async fn backfill_converts_absolute_rows_only_once() {
        let (_dir, root) = init_repo();
        std::fs::write(root.join("a.txt"), "x").unwrap();
        let ledger = SessionLedger::open_in_memory().unwrap();
        ledger
            .record_spawn(
                tugcore::engine::Engine::default(),
                "sess",
                "ws",
                &root.to_string_lossy(),
                "card",
                0,
                "sess",
                None,
            )
            .unwrap();
        // Legacy-shaped row: absolute file_path.
        ledger
            .record_file_event(&event("sess", "tu-1", &root.join("a.txt"), &root))
            .unwrap();

        compose_snapshot(&root, Some(&ledger)).await.expect("repo");
        let rows = ledger.file_events_for_session("sess").unwrap();
        assert_eq!(rows.len(), 1);
        assert_eq!(rows[0].file_path, "a.txt", "row converted to repo-relative");
        let canonical = CanonicalPath::from_raw(&root);
        assert_eq!(
            rows[0].project_dir,
            canonical.as_str(),
            "row project_dir canonicalized"
        );

        let before = ledger.file_events_for_session("sess").unwrap();
        compose_snapshot(&root, Some(&ledger)).await.expect("repo");
        let after = ledger.file_events_for_session("sess").unwrap();
        assert_eq!(before, after, "second compose does no extra writes");
    }

    /// A first compose deletes the rows naming files outside the repo and
    /// converts the ones naming files inside it, leaving `file_events` holding
    /// only paths a changeset can show.
    #[cfg(unix)]
    #[tokio::test]
    async fn sweep_purges_out_of_repo_rows_and_keeps_in_repo_ones() {
        let (_dir, root) = init_repo();
        std::fs::write(root.join("a.txt"), "x").unwrap();
        let away = tempfile::tempdir().unwrap();
        let away_file = tugcore::pathform::resolve_to_claude_form(away.path()).join("note.md");
        std::fs::write(&away_file, "x").unwrap();

        let ledger = SessionLedger::open_in_memory().unwrap();
        ledger
            .record_spawn(
                tugcore::engine::Engine::default(),
                "sess",
                "ws",
                &root.to_string_lossy(),
                "card",
                0,
                "sess",
                None,
            )
            .unwrap();
        ledger
            .record_file_event(&event("sess", "tu-1", &root.join("a.txt"), &root))
            .unwrap();
        ledger
            .record_file_event(&event("sess", "tu-2", &away_file, &root))
            .unwrap();

        compose_snapshot(&root, Some(&ledger)).await.expect("repo");

        let rows = ledger.file_events_for_session("sess").unwrap();
        assert_eq!(rows.len(), 1, "the out-of-repo row is gone: {rows:?}");
        assert_eq!(rows[0].file_path, "a.txt");
    }

    /// An in-repo file already deleted from disk cannot canonicalize, but it is
    /// still in the repo — the sweep must rewrite it, never purge it.
    /// "Unresolvable" is not "outside".
    #[cfg(unix)]
    #[tokio::test]
    async fn sweep_keeps_a_row_for_a_deleted_in_repo_file() {
        let (_dir, root) = init_repo();
        let gone = root.join("src/gone.txt");
        let ledger = SessionLedger::open_in_memory().unwrap();
        ledger
            .record_spawn(
                tugcore::engine::Engine::default(),
                "sess",
                "ws",
                &root.to_string_lossy(),
                "card",
                0,
                "sess",
                None,
            )
            .unwrap();
        ledger
            .record_file_event(&event("sess", "tu-1", &gone, &root))
            .unwrap();

        compose_snapshot(&root, Some(&ledger)).await.expect("repo");

        let rows = ledger.file_events_for_session("sess").unwrap();
        assert_eq!(rows.len(), 1, "the row survives: {rows:?}");
        assert_eq!(rows[0].file_path, "src/gone.txt", "rewritten, not purged");
    }

    /// The backfill runs only for the project compose actually touches; a
    /// project never composed keeps its legacy rows (proving no boot walk).
    #[cfg(unix)]
    #[tokio::test]
    async fn backfill_never_touches_unopened_projects() {
        let (_dir_x, root_x) = init_repo();
        let (_dir_y, root_y) = init_repo();
        std::fs::write(root_y.join("y.txt"), "y").unwrap();
        let ledger = SessionLedger::open_in_memory().unwrap();
        // X has a legacy absolute row but is never composed.
        ledger
            .record_spawn(
                tugcore::engine::Engine::default(),
                "sess-x",
                "ws",
                &root_x.to_string_lossy(),
                "card-x",
                0,
                "sess-x",
                None,
            )
            .unwrap();
        ledger
            .record_file_event(&event("sess-x", "tu-x", &root_x.join("x.txt"), &root_x))
            .unwrap();
        let x_before = ledger.file_events_for_session("sess-x").unwrap();

        // Compose only Y.
        compose_snapshot(&root_y, Some(&ledger))
            .await
            .expect("repo");

        let x_after = ledger.file_events_for_session("sess-x").unwrap();
        assert_eq!(x_before, x_after, "unopened project X's rows are untouched");
        assert!(
            x_after[0].file_path.starts_with('/'),
            "X's row stays absolute — no boot walk"
        );
    }

    fn draft_row(selection: Option<&str>) -> crate::session_ledger::ChangesetDraftRow {
        crate::session_ledger::ChangesetDraftRow {
            owner_kind: "session".to_string(),
            owner_id: "sess-1".to_string(),
            project_dir: "/tmp/p".to_string(),
            fingerprint: "fp".to_string(),
            message: "Do the thing".to_string(),
            updated_at: 7,
            edited: false,
            selection: selection.map(str::to_string),
        }
    }

    /// The outbound projection is opaque: whatever the client stored in the
    /// selection column reaches it again unchanged. Narrowing this to a
    /// struct is how the hunk elections were dropped between the ledger and
    /// the deck — serde discards the fields the struct does not name.
    #[test]
    fn draft_projection_preserves_unnamed_selection_keys() {
        let stored = r#"{"include":["a.rs"],"exclude":[],"hunks":{"f.txt":["abc123","def456"]}}"#;
        let draft = draft_from_row(&draft_row(Some(stored)));
        let selection = draft.selection.expect("selection projects");

        assert_eq!(selection["include"], serde_json::json!(["a.rs"]));
        assert_eq!(
            selection["hunks"],
            serde_json::json!({"f.txt": ["abc123", "def456"]}),
            "a key no Rust type names must survive the projection"
        );
    }

    /// A hand-mangled selection reads as no overrides rather than poisoning
    /// the snapshot.
    #[test]
    fn draft_projection_drops_a_malformed_selection() {
        assert!(
            draft_from_row(&draft_row(Some("{not json")))
                .selection
                .is_none()
        );
        assert!(draft_from_row(&draft_row(None)).selection.is_none());
    }
}

/// The M02A checklist, walked against the real machinery rather than by hand.
///
/// Every step here runs the product path: a real git repo, a real
/// `SessionLedger` holding a live session and a proof row, the real
/// [`compose_snapshot`], the real draft round trip through the ledger, and the
/// real landing engine. What it does **not** drive is the rendering — the
/// checkbox, the badge text, and the disabled control are React, and are
/// covered by the `reconcileHunkElection` unit table and by at0333.
///
/// The point of walking it here is that every M02A defect lived on this side
/// of the boundary: the projection that dropped the election, the two diff
/// spellings that could disagree about an id, the landing that had to refuse
/// drift. A checklist item a machine can hold is not a hand-verification item.
#[cfg(test)]
mod m02a_verification {
    use super::*;
    use crate::session_ledger::{ChangesetDraftRow, FileEventRow};
    use std::path::Path;

    const SESSION: &str = "hv-session";
    const FILE: &str = "wide.txt";

    use tugcore::test_fixtures::git::{GitFixture, git};

    /// 120 committed lines, then edits at 20 and 90 — far enough apart that
    /// git emits two hunks rather than merging them.
    fn dirty_two_hunks(root: &Path) {
        let dirty: String = (1..=120)
            .map(|n| match n {
                20 | 90 => format!("line {n} CHANGED\n"),
                _ => format!("line {n}\n"),
            })
            .collect();
        std::fs::write(root.join(FILE), dirty).unwrap();
    }

    fn seed_repo() -> (tempfile::TempDir, std::path::PathBuf) {
        let dir = tempfile::tempdir().unwrap();
        let root = tugcore::pathform::resolve_to_claude_form(dir.path());
        GitFixture::init(&root);
        let base: String = (1..=120).map(|n| format!("line {n}\n")).collect();
        std::fs::write(root.join(FILE), base).unwrap();
        git(&root, &["add", "-A"]);
        git(&root, &["commit", "-q", "-m", "init"]);
        dirty_two_hunks(&root);
        (dir, root)
    }

    /// A live session that proof-owns the dirty file — the shape a real
    /// session-entry row is composed from.
    fn seed_ledger(root: &Path) -> SessionLedger {
        let ledger = SessionLedger::open_in_memory().unwrap();
        ledger
            .record_spawn(
                tugcore::engine::Engine::default(),
                SESSION,
                "ws",
                &root.to_string_lossy(),
                "card-1",
                0,
                SESSION,
                None,
            )
            .unwrap();
        ledger
            .record_file_event(&FileEventRow {
                tug_session_id: SESSION.to_owned(),
                tool_use_id: "tu-1".to_owned(),
                file_path: root.join(FILE).to_string_lossy().into_owned(),
                tool_name: "Edit".to_owned(),
                op: "write".to_owned(),
                origin: "exact".to_owned(),
                ambiguous: false,
                parent_tool_use_id: None,
                project_dir: root.to_string_lossy().into_owned(),
                // Past the row-liveness cut (the file's last commit).
                at: 9_000_000_000_000,
            })
            .unwrap();
        ledger
    }

    /// The hunk ids the deck's checkboxes are keyed by — read the way the deck
    /// reads them, off the wire.
    async fn wire_hunk_ids(root: &Path) -> Vec<String> {
        let (diff, listed) = super::super::git::fetch_git_diff_with_untracked(root, &[])
            .await
            .expect("wire diff");
        super::super::git::parse_git_diff(&diff, &listed)
            .into_iter()
            .find(|f| f.path == FILE)
            .expect("the dirty file is on the wire")
            .hunks
    }

    fn write_election(ledger: &SessionLedger, root: &Path, ids: &[&str]) {
        let selection = serde_json::json!({
            "include": [],
            "exclude": [],
            "hunks": { FILE: ids },
        });
        ledger
            .upsert_changeset_draft(&ChangesetDraftRow {
                owner_kind: "session".to_owned(),
                owner_id: SESSION.to_owned(),
                project_dir: root.to_string_lossy().into_owned(),
                fingerprint: "fp".to_owned(),
                message: "Land part of the file".to_owned(),
                updated_at: 1,
                edited: false,
                selection: Some(selection.to_string()),
            })
            .unwrap();
    }

    /// The composed session entry for our seeded session.
    async fn session_entry(root: &Path, ledger: &SessionLedger) -> ChangesetEntry {
        compose_snapshot(root, Some(ledger))
            .await
            .expect("repo composes")
            .changesets
            .into_iter()
            .find(|e| matches!(e, ChangesetEntry::Session { owner_id, .. } if owner_id == SESSION))
            .expect("the live session owns a dirty file, so it has an entry")
    }

    fn head_patch(root: &Path) -> String {
        let out = tugcore::test_fixtures::git::command()
            .arg("-C")
            .arg(root)
            .args(["show", "--no-color", "HEAD"])
            .output()
            .expect("git show");
        String::from_utf8_lossy(&out.stdout).into_owned()
    }

    /// **HV1 + HV2** — the election settles, survives the round trip through
    /// the ledger, and the row can count it.
    ///
    /// This is the F1 defect's exact path. Before the projection was made
    /// opaque, the `hunks` key was written to the ledger and then dropped by
    /// the typed struct on the way back out, so the checkbox snapped back and
    /// the badge never appeared. `elected`/`total` here are the two numbers
    /// the `N of M hunks` badge renders.
    #[tokio::test]
    async fn hv1_hv2_the_election_settles_and_the_row_can_count_it() {
        let (_dir, root) = seed_repo();
        let ledger = seed_ledger(&root);
        let ids = wire_hunk_ids(&root).await;
        assert_eq!(ids.len(), 2, "two well-separated edits, two hunks");

        write_election(&ledger, &root, &[&ids[0]]);

        let ChangesetEntry::Session { files, draft, .. } = session_entry(&root, &ledger).await
        else {
            panic!("session entry");
        };
        assert!(
            files.iter().any(|f| f.path == FILE),
            "the session owns the dirty file"
        );

        let selection = draft
            .expect("an entry with files carries its draft")
            .selection
            .expect("the draft carries the selection");
        assert_eq!(
            selection["hunks"][FILE],
            serde_json::json!([ids[0]]),
            "the election survives the projection — the F1 defect verbatim"
        );

        // What the badge renders: elected ∩ current = 1, total = 2.
        let elected = selection["hunks"][FILE]
            .as_array()
            .unwrap()
            .iter()
            .filter(|id| ids.iter().any(|cur| cur == id.as_str().unwrap()))
            .count();
        assert_eq!((elected, ids.len()), (1, 2), "the row reads `1 of 2 hunks`");
    }

    /// **HV4 + HV6** — a partial landing takes only the elected hunk and
    /// leaves the rest dirty; an unelected file still lands whole.
    #[tokio::test]
    async fn hv4_hv6_partial_lands_alone_and_whole_file_still_lands_whole() {
        let (_dir, root) = seed_repo();
        let _ledger = seed_ledger(&root);
        let ids = wire_hunk_ids(&root).await;

        // HV4: land the first hunk only.
        let mut hunks = std::collections::BTreeMap::new();
        hunks.insert(FILE.to_string(), vec![ids[0].clone()]);
        tugchanges_core::commit(tugchanges_core::CommitOptions {
            project: Some(root.clone()),
            message: "land the first hunk".to_string(),
            paths: Some(vec![FILE.to_string()]),
            hunks: Some(hunks),
            ..Default::default()
        })
        .expect("the partial landing succeeds");

        let shown = head_patch(&root);
        assert!(
            shown.contains("line 20 CHANGED"),
            "the elected hunk landed: {shown}"
        );
        assert!(
            !shown.contains("line 90 CHANGED"),
            "the unelected hunk did NOT land: {shown}"
        );
        let status = tugcore::test_fixtures::git::command()
            .arg("-C")
            .arg(&root)
            .args(["status", "--porcelain"])
            .output()
            .unwrap();
        assert!(
            String::from_utf8_lossy(&status.stdout).contains(FILE),
            "the remainder is still dirty"
        );

        // HV6: no election now — the remainder lands whole.
        tugchanges_core::commit(tugchanges_core::CommitOptions {
            project: Some(root.clone()),
            message: "land the rest".to_string(),
            paths: Some(vec![FILE.to_string()]),
            ..Default::default()
        })
        .expect("the whole-file landing succeeds");
        assert!(
            head_patch(&root).contains("line 90 CHANGED"),
            "the remainder landed whole"
        );
        let status = tugcore::test_fixtures::git::command()
            .arg("-C")
            .arg(&root)
            .args(["status", "--porcelain"])
            .output()
            .unwrap();
        assert!(
            String::from_utf8_lossy(&status.stdout).trim().is_empty(),
            "the tree is clean"
        );
    }

    /// **HV5 + HV8** — an election whose content has moved is refused by name,
    /// and the refusal stages nothing.
    ///
    /// HV8's display half (the row reading `stale election` rather than a
    /// silent whole-file landing) is the `reconcileHunkElection` table's job;
    /// what matters here is that the condition it warns about is real — the
    /// landing genuinely refuses rather than quietly taking the whole file.
    #[tokio::test]
    async fn hv5_hv8_drift_refuses_by_name_and_stages_nothing() {
        let (_dir, root) = seed_repo();
        let _ledger = seed_ledger(&root);
        let ids = wire_hunk_ids(&root).await;

        // Elect the first hunk, then edit that hunk's own content out from
        // under the election.
        let drifted: String = (1..=120)
            .map(|n| match n {
                20 => "line 20 CHANGED AGAIN\n".to_string(),
                90 => "line 90 CHANGED\n".to_string(),
                _ => format!("line {n}\n"),
            })
            .collect();
        std::fs::write(root.join(FILE), drifted).unwrap();

        let mut hunks = std::collections::BTreeMap::new();
        hunks.insert(FILE.to_string(), vec![ids[0].clone()]);
        let err = tugchanges_core::commit(tugchanges_core::CommitOptions {
            project: Some(root.clone()),
            message: "land a hunk that moved".to_string(),
            paths: Some(vec![FILE.to_string()]),
            hunks: Some(hunks),
            ..Default::default()
        })
        .expect_err("the elected hunk is no longer in the file");

        match &err {
            tugchanges_core::CommitError::HunkDrift { path, ids: named } => {
                assert_eq!(path, FILE, "the refusal names the path");
                assert_eq!(named, &vec![ids[0].clone()], "and the drifted id");
            }
            other => panic!("expected a typed drift refusal, got {other:?}"),
        }
        assert!(
            err.to_string().starts_with("hunk drift:"),
            "the refusal reads as drift: {err}"
        );

        let staged = tugcore::test_fixtures::git::command()
            .arg("-C")
            .arg(&root)
            .args(["diff", "--cached", "--name-only"])
            .output()
            .unwrap();
        assert!(
            String::from_utf8_lossy(&staged.stdout).trim().is_empty(),
            "a refused landing leaves nothing staged"
        );
    }

    /// **HV3's premise** — an election that selects nothing is refused, which
    /// is what makes the disabled last checkbox correct rather than arbitrary.
    ///
    /// The control refuses to let the user uncheck the sole remaining hunk.
    /// That guard is only honest if the state it prevents is genuinely
    /// unreachable-by-design, so this pins the engine end of it: a file in the
    /// landing set with an empty election is an error, not a whole-file
    /// disposition.
    #[tokio::test]
    async fn hv3_an_election_that_selects_nothing_is_refused() {
        let (_dir, root) = seed_repo();
        let mut hunks = std::collections::BTreeMap::new();
        hunks.insert(FILE.to_string(), Vec::new());

        let err = tugchanges_core::commit(tugchanges_core::CommitOptions {
            project: Some(root.clone()),
            message: "land nothing".to_string(),
            paths: Some(vec![FILE.to_string()]),
            hunks: Some(hunks),
            ..Default::default()
        })
        .expect_err("an empty election is not a disposition");
        assert!(
            err.to_string().contains("selects no hunks"),
            "the refusal says why: {err}"
        );
    }

    /// **HV7's mechanism** — the id a collapsed band is keyed by survives a
    /// hunk appearing above it.
    ///
    /// at0333 drives the DOM half on a real row (the band stays folded and the
    /// diff body is the same node). This pins the half that makes that
    /// meaningful: the id is content-derived, so inserting a hunk above does
    /// not move it — if ids shifted with position, surviving the mount would
    /// still land the fold on the wrong band.
    #[tokio::test]
    async fn hv7_a_hunk_appearing_above_does_not_move_the_ids_below_it() {
        let (_dir, root) = seed_repo();
        let before = wire_hunk_ids(&root).await;
        assert_eq!(before.len(), 2);

        // A third edit between the two, far enough from both to be its own
        // hunk — the "a hunk appears above the collapsed one" transition.
        let three: String = (1..=120)
            .map(|n| match n {
                20 | 55 | 90 => format!("line {n} CHANGED\n"),
                _ => format!("line {n}\n"),
            })
            .collect();
        std::fs::write(root.join(FILE), three).unwrap();

        let after = wire_hunk_ids(&root).await;
        assert_eq!(after.len(), 3, "the new edit is its own hunk");
        assert_eq!(
            (after[0].clone(), after[2].clone()),
            (before[0].clone(), before[1].clone()),
            "the original hunks keep their ids — the `@@` header is not hashed, \
             so a hunk appearing between them cannot move either one"
        );
    }
}
