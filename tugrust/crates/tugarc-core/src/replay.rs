//! Base-motion replay — moving an arc's rounds onto a base that has advanced.
//!
//! The merge engine is the same one the join's resolution ladder uses for its
//! first rung: replay each round in memory with
//! `merge-tree --write-tree --merge-base=<round^>` + `commit-tree`. What lives
//! here is the *lifecycle* around it — the preconditions that say when acting is
//! safe, the compare-and-swap that moves a branch checked out in a live
//! worktree, and the bookkeeping that records where the rounds went.
//!
//! Nothing here resolves file content. A round that conflicts against the moved
//! base is reported, never merged by hand: that is a question for whoever is
//! working the arc, and the landing-time ladder remains the fallback. The one
//! thing the engine's replay consults before standing down is the recorded
//! resolution — a hunk the crossing settle already taught to `rr-cache` is
//! replayed through rerere rather than handed back as a conflict, because the
//! machine already knows the answer and a turn spent on it is a turn wasted.

use std::path::Path;
use tugcore::instance::Paths;

use serde::Serialize;

use crate::error::ArcError;
use crate::log::append_arc_log;
use crate::ops::{
    arc_base, branch_exists, branch_name, git_output, git_stdout, join_in_flight, ledger_file,
    main_repo_root, worktree_path, write_atomic,
};
use crate::resolve::{commit_tree, git_supports_merge_base_flag};

/// A clean replay: the head every round was rebuilt onto, and which commit each
/// original round became.
pub struct ReplayedRounds {
    /// The replayed head — the last round's rebuilt commit.
    pub head: String,
    /// `(original round, rebuilt commit)`, oldest first, one pair per round.
    pub mapping: Vec<(String, String)>,
    /// Paths a round conflicted on that rerere's recorded resolution settled,
    /// in walk order; empty for a walk that met no conflict.
    pub recalled: Vec<String>,
}

/// What replaying the rounds one at a time found, before anything is moved.
pub(crate) enum ReplayWalk {
    /// Every round rebuilt cleanly.
    Clean(ReplayedRounds),
    /// A round conflicts against the running base; the walk stopped there.
    Conflicted {
        round: String,
        round_subject: String,
        paths: Vec<String>,
    },
    /// No replay is possible: git is too old, or the branch has no rounds.
    Unavailable,
}

/// One commit a replay brought into the arc: on the base, not on the arc
/// before the move.
#[derive(Debug, Clone, Serialize, PartialEq, Eq)]
pub struct BroughtIn {
    pub sha: String,
    pub subject: String,
}

/// The commits on the base's own line from the arc's tip to `base_head`,
/// oldest first: the joins and commits a replay onto `base_head` brings in.
/// First-parent, so a merge on the base reads as the one commit that landed
/// it. Empty when git cannot say, which costs the report and nothing else.
pub fn brought_in(repo: &Path, arc_tip: &str, base_head: &str) -> Vec<BroughtIn> {
    let Ok(out) = git_stdout(
        repo,
        &[
            "log",
            "--first-parent",
            "--reverse",
            "--format=%H%x1f%s",
            &format!("{arc_tip}..{base_head}"),
        ],
    ) else {
        return Vec::new();
    };
    out.lines()
        .filter_map(|line| {
            let (sha, subject) = line.split_once('\u{1f}')?;
            Some(BroughtIn {
                sha: sha.to_string(),
                subject: subject.to_string(),
            })
        })
        .collect()
}

/// What `replay_onto` did — or declined to do, having touched nothing.
#[derive(Debug, Clone, Serialize, PartialEq, Eq)]
#[serde(tag = "outcome", rename_all = "snake_case")]
pub enum ReplayOutcome {
    /// The branch moved. `mapping` pairs each old round with its replayed
    /// commit, oldest first. `brought_in` is what the base gained that the
    /// arc did not have: every check run on the arc before the move ran on a
    /// tree without it.
    Replayed {
        base_head: String,
        mapping: Vec<(String, String)>,
        brought_in: Vec<BroughtIn>,
        /// Paths a round conflicted on that the shared rerere cache's recorded
        /// resolution settled, in the order it settled them. Each is a
        /// resolution nobody looked at on this tree: something to check.
        recalled: Vec<String>,
    },
    /// The branch already descends from the base tip and the record needed
    /// repair — after a rebase made by hand or by an agent.
    Recorded {
        base_head: String,
        remapped: Vec<String>,
        unmapped: Vec<String>,
    },
    /// A round conflicts against the moved base. Nothing was touched.
    Conflicted {
        base_head: String,
        round: String,
        round_subject: String,
        paths: Vec<String>,
    },
    /// The verb's own replay stopped on a conflict and left the rebase in the
    /// worktree for the session to resolve: `paths` are still unresolved,
    /// `recalled` were settled by the shared cache and are staged, to be
    /// checked. `tugtool arc replay --continue` finishes it.
    Stopped {
        base_head: String,
        round: String,
        round_subject: String,
        paths: Vec<String>,
        recalled: Vec<String>,
    },
    /// The base has not moved past the arc's merge-base. Nothing to do.
    Current,
    /// A precondition failed; nothing was touched.
    Deferred { reason: String, detail: String },
}

impl ReplayOutcome {
    fn deferred(reason: &str, detail: impl Into<String>) -> Self {
        ReplayOutcome::Deferred {
            reason: reason.to_string(),
            detail: detail.into(),
        }
    }
}

/// A replay's op-log record, open from the moment before the first write.
///
/// Replay has two mutating arms and four that touch nothing, so the record is
/// opened per arm rather than at the verb's entry — and it is opened *before*
/// the write, so a crash between the write and the record cannot lose the
/// rounds. An arm that turns out to refuse abandons the record, which removes
/// it: a replay that declined did not happen, and the log must not claim it
/// did.
pub(crate) struct OpenOp {
    pub(crate) seq: u64,
}

impl OpenOp {
    pub(crate) fn begin(paths: &Paths, repo: &Path, name: &str) -> Result<Self, ArcError> {
        let before = crate::oplog::capture_before(repo, name)?;
        let tips = crate::oplog::tips_of(&before);
        let seq = crate::oplog::record_begin(
            paths,
            repo,
            crate::oplog::OpVerb::Replay,
            name,
            before,
            &tips,
        )?;
        Ok(OpenOp { seq })
    }

    /// The branch moved: read the tip back rather than trusting what was
    /// computed.
    pub(crate) fn complete(
        &self,
        paths: &Paths,
        repo: &Path,
        branch: &str,
        mapping: Vec<(String, String)>,
    ) {
        let after = crate::oplog::OpAfter {
            arc_tip: git_stdout(repo, &["rev-parse", branch]).ok(),
            mapping,
            ..Default::default()
        };
        let _ = crate::oplog::record_complete(paths, repo, self.seq, after);
    }

    pub(crate) fn abandon(&self, paths: &Paths, repo: &Path) {
        crate::oplog::abandon(paths, repo, self.seq);
    }
}

/// Replay arc `name`'s rounds onto its base branch's current tip.
///
/// Every refusal path leaves the repository exactly as it found it. The move
/// itself is a compare-and-swap: the worktree must still be clean and its HEAD
/// must still be the tip the replay was computed from, or nothing happens and
/// the outcome says why. `git reset --keep` from inside the worktree is what
/// moves the branch — `branch -f` is refused by git on a checked-out branch, and
/// a bare `update-ref` would leave HEAD, the index, and the working tree
/// disagreeing.
pub fn replay_onto(paths: &Paths, repo_root: &Path, name: &str) -> Result<ReplayOutcome, ArcError> {
    replay_watched(paths, repo_root, name, &mut |_| {})
}

/// The phases a replay walks, in order: the checks that may defer it, the
/// walk that replays each round onto the base tip, and the landing that moves
/// the branch and records the move. A replay that finds nothing to walk goes
/// from the first to the last.
pub const REPLAY_PHASES: [&str; 3] = ["check", "replay", "land"];

/// [`replay_onto`], telling `phase` the index into [`REPLAY_PHASES`] of each
/// phase as it begins, so a caller can show the replay while it runs.
pub fn replay_watched(
    paths: &Paths,
    repo_root: &Path,
    name: &str,
    phase: &mut dyn FnMut(usize),
) -> Result<ReplayOutcome, ArcError> {
    phase(0);
    let repo = main_repo_root(repo_root);
    let repo = repo.as_path();
    let branch = branch_name(name);
    if !branch_exists(repo, &branch) {
        return Err(ArcError::NotFound {
            name: name.to_string(),
        });
    }
    if !git_supports_merge_base_flag() {
        return Ok(ReplayOutcome::deferred(
            "git-too-old",
            "replay needs git 2.40 or newer for `merge-tree --merge-base`",
        ));
    }
    if join_in_flight(paths, repo, name) {
        return Ok(ReplayOutcome::deferred(
            "join-journal",
            format!("a join of arc '{}' is in flight", name),
        ));
    }

    let worktree = worktree_path(repo, name);
    if !worktree.exists() {
        return Ok(ReplayOutcome::deferred(
            "no-worktree",
            format!("arc '{}' has no worktree to move under", name),
        ));
    }
    if crate::ops::has_uncommitted(&worktree)? {
        return Ok(ReplayOutcome::deferred(
            "dirty-worktree",
            format!("arc '{}' has uncommitted changes", name),
        ));
    }

    let base_branch = arc_base(repo, name)?;
    let base_head = git_stdout(repo, &["rev-parse", &base_branch])?;

    // The branch already contains the base tip: nothing to move. Whether that
    // is `Current` or a `Recorded` repair is a bookkeeping question — a rebase
    // made by hand leaves the record pointing at commits that are no longer
    // there, and this is where that gets repaired.
    if is_ancestor(repo, &base_head, &branch) {
        // The bookkeeping arm records like any other mutation. It is a separate
        // site because this arm returns before the branch move below ever runs;
        // a record placed only there would miss every repair of a hand-rebased
        // arc.
        let op = OpenOp::begin(paths, repo, name)?;
        phase(2);
        let reconciled = reconcile_ledger_cells(repo, name, &branch, &base_branch, None)?;
        if !reconciled.touched_anything() {
            // Nothing moved, so nothing is recorded: `Current` is the outcome
            // that leaves the repository exactly as it found it, and an op
            // record for a no-op is a row the undo list would have to explain.
            op.abandon(paths, repo);
            return Ok(ReplayOutcome::Current);
        }
        log_replay(
            paths,
            repo,
            name,
            &recorded_note(repo, &base_head, &reconciled),
        )?;
        op.complete(paths, repo, &branch, Vec::new());
        return Ok(ReplayOutcome::Recorded {
            base_head,
            remapped: reconciled.remapped,
            unmapped: reconciled.unmapped,
        });
    }

    let tip_at_probe = git_stdout(repo, &["rev-parse", &branch])?;
    phase(1);
    match walk_rounds(repo, &base_head, &base_branch, &branch)? {
        ReplayWalk::Unavailable => Ok(ReplayOutcome::deferred(
            "no-rounds",
            format!("arc '{}' has no rounds to replay", name),
        )),
        ReplayWalk::Conflicted {
            round,
            round_subject,
            paths,
        } => Ok(ReplayOutcome::Conflicted {
            base_head,
            round,
            round_subject,
            paths,
        }),
        ReplayWalk::Clean(replayed) => {
            phase(2);
            // Read before the move, while the arc's old tip still says what
            // the arc had.
            let brought_in = brought_in(repo, &tip_at_probe, &base_head);
            // Before the compare-and-swap, because that is the moment the
            // pre-replay rounds stop being reachable from any branch.
            let op = OpenOp::begin(paths, repo, name)?;
            if let Some(refusal) = cas_reset(&worktree, &tip_at_probe, &replayed.head)? {
                op.abandon(paths, repo);
                return Ok(refusal);
            }
            log_replay(
                paths,
                repo,
                name,
                &replayed_note(repo, &base_head, &replayed),
            )?;
            reconcile_ledger_cells(repo, name, &branch, &base_branch, Some(&replayed.mapping))?;
            op.complete(paths, repo, &branch, replayed.mapping.clone());
            Ok(ReplayOutcome::Replayed {
                base_head,
                mapping: replayed.mapping,
                brought_in,
                recalled: replayed.recalled,
            })
        }
    }
}

/// Move the arc worktree — and with it the branch checked out there — to
/// `head`, but only if the worktree is still clean and still sits on
/// `expected_tip`. Returns the refusal outcome when it declined, having touched
/// nothing; `None` when the move happened.
///
/// This is the compare-and-swap. Without it, a round committed between the
/// replay and the move would be silently dropped: the replayed head knows
/// nothing about it, and `reset --keep` would happily discard it.
pub(crate) fn cas_reset(
    worktree: &Path,
    expected_tip: &str,
    head: &str,
) -> Result<Option<ReplayOutcome>, ArcError> {
    if crate::ops::has_uncommitted(worktree)? {
        return Ok(Some(ReplayOutcome::deferred(
            "dirty-worktree",
            "the arc worktree became dirty while the replay ran",
        )));
    }
    let tip_now = git_stdout(worktree, &["rev-parse", "HEAD"])?;
    if tip_now != expected_tip {
        return Ok(Some(ReplayOutcome::deferred(
            "tip-moved",
            "a round landed on the arc while the replay ran",
        )));
    }
    let reset = git_output(worktree, &["reset", "--keep", head])?;
    if !reset.status.success() {
        return Ok(Some(ReplayOutcome::deferred(
            "tip-moved",
            format!(
                "git refused to move the arc worktree: {}",
                String::from_utf8_lossy(&reset.stderr).trim()
            ),
        )));
    }
    Ok(None)
}

/// Replay each round of `branch` onto `base_head`, in memory, stopping at the
/// first round that conflicts. Touches nothing in the repository beyond writing
/// loose objects.
///
/// A round that conflicts is first offered to the recorded-resolution cache:
/// the round is cherry-picked onto the running head in a scratch worktree with
/// rerere on, and when every conflicted path comes out marker-free and rerere
/// lists nothing remaining, that tree is the round's rebuilt tree and the walk
/// goes on.
///
/// **When the round alone is not in the cache, the rest of the arc may be.**
/// A crossing settle teaches the merge of two arc *tips*, so its preimage is
/// every hunk the pair conflicts on at once. A walk meets those hunks one
/// round at a time — a second hunk a later round added, an edit reverted and
/// redone — and each round's conflict is a preimage the cache never saw,
/// though the whole of it is. So a round the cache cannot settle is offered
/// again as the remainder: every round from it to the tip, squashed onto its
/// parent and picked onto the running head as one change. When that recalls,
/// the remaining rounds are rebuilt as one commit carrying the recalled tree,
/// and every one of them maps to it. When it does not, and earlier rounds
/// recalled on their own, the whole arc is offered onto the base the same
/// way: a later round's hunk may only ever have been taught beside theirs. The rounds lose their separate identity
/// on the arc; a join squashes them anyway, and the arc log and the ledger's
/// commit cells follow the mapping.
pub(crate) fn walk_rounds(
    repo: &Path,
    base_head: &str,
    base_branch: &str,
    branch: &str,
) -> Result<ReplayWalk, ArcError> {
    if !git_supports_merge_base_flag() {
        return Ok(ReplayWalk::Unavailable);
    }
    let rounds_out = git_stdout(
        repo,
        &[
            "rev-list",
            "--reverse",
            &format!("{}..{}", base_branch, branch),
        ],
    )?;
    let rounds: Vec<&str> = rounds_out
        .lines()
        .filter(|l| !l.trim().is_empty())
        .collect();
    if rounds.is_empty() {
        return Ok(ReplayWalk::Unavailable);
    }

    let mut acc = base_head.to_string();
    let mut mapping: Vec<(String, String)> = Vec::new();
    let mut recalled: Vec<String> = Vec::new();
    let cache_present = crate::resolve::has_rr_cache(repo);
    for (at, round) in rounds.iter().copied().enumerate() {
        let parent = format!("{}^", round);
        let out = git_output(
            repo,
            &[
                "merge-tree",
                "--write-tree",
                "-z",
                &format!("--merge-base={}", parent),
                &acc,
                round,
            ],
        )?;
        let tree = if out.status.success() {
            String::from_utf8_lossy(&out.stdout)
                .split('\0')
                .next()
                .unwrap_or_default()
                .trim()
                .to_string()
        } else {
            let paths = conflicted_paths(&out.stdout);
            let remembered = if cache_present {
                recall_round(repo, &acc, round, &paths)
            } else {
                None
            };
            match remembered {
                Some(tree) => {
                    recalled.extend(paths);
                    tree
                }
                None => {
                    // The rest of the arc from this round, onto the running
                    // head; then, when earlier rounds recalled on their own
                    // but this one's hunk was only ever taught beside theirs,
                    // the whole arc onto the base.
                    let from_here = if cache_present {
                        recall_remainder(repo, &acc, round, branch)?
                    } else {
                        None
                    };
                    let whole = match &from_here {
                        None if cache_present && at > 0 => {
                            recall_remainder(repo, base_head, rounds[0], branch)?
                        }
                        _ => None,
                    };
                    let collapsed = match (from_here, whole) {
                        (Some(found), _) => Some((at, found)),
                        (None, Some(found)) => Some((0, found)),
                        (None, None) => None,
                    };
                    if let Some((from, (tree, settled))) = collapsed {
                        if from == 0 {
                            acc = base_head.to_string();
                            mapping.clear();
                            recalled.clear();
                        }
                        recalled.extend(settled);
                        let rest = &rounds[from..];
                        acc = commit_tree(repo, &tree, &acc, &collapsed_message(repo, rest)?)?;
                        mapping.extend(rest.iter().map(|r| (r.to_string(), acc.clone())));
                        return Ok(ReplayWalk::Clean(ReplayedRounds {
                            head: acc,
                            mapping,
                            recalled,
                        }));
                    }
                    return Ok(ReplayWalk::Conflicted {
                        round: round.to_string(),
                        round_subject: git_stdout(repo, &["log", "-1", "--format=%s", round])
                            .unwrap_or_default(),
                        paths,
                    });
                }
            }
        };
        let msg = git_stdout(repo, &["log", "-1", "--format=%B", round])?;
        acc = commit_tree(repo, &tree, &acc, &msg)?;
        mapping.push((round.to_string(), acc.clone()));
    }
    Ok(ReplayWalk::Clean(ReplayedRounds {
        head: acc,
        mapping,
        recalled,
    }))
}

/// Rebuild every round from `first` to the arc's tip onto `onto` as one
/// change, through the cache: the remainder squashed onto `first`'s parent,
/// then recalled exactly as one round is. Answers the rebuilt tree and the
/// paths the cache settled, or `None` when the remainder conflicts in a way
/// the cache does not hold.
fn recall_remainder(
    repo: &Path,
    onto: &str,
    first: &str,
    branch: &str,
) -> Result<Option<(String, Vec<String>)>, ArcError> {
    let parent = git_stdout(repo, &["rev-parse", &format!("{first}^")])?;
    let tip_tree = git_stdout(repo, &["rev-parse", &format!("{branch}^{{tree}}")])?;
    let squashed = commit_tree(repo, &tip_tree, &parent, "remainder")?;
    let out = git_output(
        repo,
        &[
            "merge-tree",
            "--write-tree",
            "-z",
            &format!("--merge-base={parent}"),
            onto,
            &squashed,
        ],
    )?;
    if out.status.success() {
        let tree = String::from_utf8_lossy(&out.stdout)
            .split('\0')
            .next()
            .unwrap_or_default()
            .trim()
            .to_string();
        return Ok(Some((tree, Vec::new())));
    }
    let paths = conflicted_paths(&out.stdout);
    Ok(recall_round(repo, onto, &squashed, &paths).map(|tree| (tree, paths)))
}

/// The message a collapsed remainder carries: the last round's subject, and
/// every round it stands for, so the arc's own history still says what was
/// done.
fn collapsed_message(repo: &Path, rounds: &[&str]) -> Result<String, ArcError> {
    let subjects: Vec<String> = rounds
        .iter()
        .map(|round| git_stdout(repo, &["log", "-1", "--format=%s", round]))
        .collect::<Result<_, _>>()?;
    let last = subjects.last().cloned().unwrap_or_default();
    if subjects.len() == 1 {
        return git_stdout(repo, &["log", "-1", "--format=%B", rounds[0]]);
    }
    let listed: String = subjects.iter().map(|s| format!("- {s}\n")).collect();
    Ok(format!(
        "{last}\n\nReplayed as one change: these rounds conflicted one at a time, and the cache recalled them together.\n\n{listed}"
    ))
}

/// Rebuild one conflicting `round` onto `onto` through rerere's recorded
/// resolutions: a cherry-pick in a scratch worktree with the cache on, which
/// applies and stages every resolution it holds. The tree is answered only
/// when every path the merge conflicted on is a content conflict that came
/// out marker-free and rerere itself lists nothing remaining — anything less
/// is the conflict it was, and the caller reports it. Best-effort: a scratch
/// that cannot be opened answers nothing rather than failing the walk.
fn recall_round(repo: &Path, onto: &str, round: &str, paths: &[String]) -> Option<String> {
    if paths.is_empty() {
        return None;
    }
    let scratch = crate::resolve::ScratchWorktree::open(repo, onto).ok()?;
    let dir = scratch.path();
    // The conflict is expected; rerere (autoUpdate) resolves and stages what
    // it knows. The exit status says nothing useful, the tree does.
    let _ = git_output(
        dir,
        &[
            "-c",
            "rerere.enabled=true",
            "-c",
            "rerere.autoUpdate=true",
            "cherry-pick",
            "--no-commit",
            round,
        ],
    );
    let remaining = git_stdout(dir, &["rerere", "remaining"]).unwrap_or_default();
    // The conflicted paths, read through tugchanges-core's `-z` door rather
    // than as raw `--name-only` text: only its emptiness matters here.
    let unmerged =
        tugchanges_core::git::read_paths(dir, &["diff", "--diff-filter=U"]).unwrap_or_default();
    let settled = remaining.trim().is_empty()
        && unmerged.is_empty()
        && paths.iter().all(|path| {
            std::fs::read(dir.join(path))
                .map(|bytes| !bytes.is_empty() && crate::resolve::is_clean_merge(&bytes))
                .unwrap_or(false)
        });
    let tree = if settled {
        git_stdout(dir, &["write-tree"]).ok()
    } else {
        None
    };
    let _ = git_output(dir, &["cherry-pick", "--abort"]);
    tree
}

/// The conflicted paths named by `merge-tree --write-tree -z`: the first NUL
/// field is the tree OID, then `<mode> <oid> <stage>\t<path>` entries until an
/// empty field ends the section.
fn conflicted_paths(stdout: &[u8]) -> Vec<String> {
    let mut paths: Vec<String> = Vec::new();
    for field in stdout.split(|&b| b == 0).skip(1) {
        if field.is_empty() {
            break;
        }
        let s = String::from_utf8_lossy(field);
        if let Some((_, path)) = s.split_once('\t') {
            let path = path.to_string();
            if !paths.contains(&path) {
                paths.push(path);
            }
        }
    }
    paths
}

// ---------------------------------------------------------------------------
// Bookkeeping — where the rounds went
// ---------------------------------------------------------------------------

/// What the plan ledger's commit cells needed, and what came of it.
#[derive(Default)]
pub(crate) struct Reconciled {
    /// Anchors whose commit cell now names a commit on the branch.
    pub remapped: Vec<String>,
    /// Anchors whose recorded commit is off the branch and could not be matched
    /// to exactly one round — left exactly as they were.
    pub unmapped: Vec<String>,
}

impl Reconciled {
    fn touched_anything(&self) -> bool {
        !self.remapped.is_empty() || !self.unmapped.is_empty()
    }
}

/// Repair the plan ledger's commit cells after the arc's history moved.
///
/// With `mapping` — the engine's own replay — every cell is matched by prefix
/// against the round it recorded, so the answer is exact. Without one — a rebase
/// made by hand or by an agent — a cell is repaired only when the commit it
/// names has exactly one same-subject round on the branch; anything ambiguous is
/// reported unmapped and left alone, because a wrong sha in the record is worse
/// than a stale one (the old object still exists until gc).
pub(crate) fn reconcile_ledger_cells(
    repo: &Path,
    name: &str,
    branch: &str,
    base_branch: &str,
    mapping: Option<&[(String, String)]>,
) -> Result<Reconciled, ArcError> {
    let mut out = Reconciled::default();
    // Whichever document carries the ledger — a replayed task-list arc owns
    // its commit cells exactly as a plan does.
    let Some(plan) = ledger_file(repo, name) else {
        return Ok(out);
    };
    let Ok(source) = std::fs::read_to_string(&plan) else {
        return Ok(out);
    };
    let Ok(doc) = tugtool_core::plan::parse(&source) else {
        return Ok(out);
    };

    let rounds = branch_rounds(repo, base_branch, branch)?;
    let mut edited = source.clone();
    for row in &doc.ledger_rows {
        let Some(cell) = row.commit.clone() else {
            continue;
        };
        if cell.trim().is_empty() || is_ancestor(repo, &cell, branch) {
            continue; // still on the branch — nothing to repair
        }
        let replacement = match mapping {
            Some(pairs) => pairs
                .iter()
                .find(|(old, _)| old.starts_with(&cell))
                .map(|(_, new)| new.clone()),
            None => unique_subject_match(repo, &cell, &rounds),
        };
        match replacement {
            Some(new) => {
                let short = abbreviate(repo, &new, cell.len());
                match tugtool_core::plan::rewrite_ledger_commit_cell(&edited, &row.anchor, &short) {
                    Ok(next) => {
                        edited = next;
                        out.remapped.push(row.anchor.clone());
                    }
                    Err(_) => out.unmapped.push(row.anchor.clone()),
                }
            }
            None => out.unmapped.push(row.anchor.clone()),
        }
    }

    if !out.remapped.is_empty() {
        write_atomic(&plan, &edited)?;
    }
    Ok(out)
}

/// Move an arc's ledger commit cells along `mapping`, in whichever direction
/// the pairs are given.
///
/// The undo and redo of a replay both need this, because the plan lives outside
/// every tree git watches: moving the branch no longer moves its ledger cells
/// with it. The mapping the replay recorded is the exact answer in both
/// directions — reversed for an undo, forward for a redo — so neither falls back
/// on subject matching. Best-effort: bookkeeping that cannot be done must not
/// turn a completed branch move into a failure.
pub(crate) fn remap_ledger_cells(repo: &Path, name: &str, mapping: &[(String, String)]) {
    if mapping.is_empty() {
        return;
    }
    let branch = branch_name(name);
    let Ok(base) = arc_base(repo, name) else {
        return;
    };
    let _ = reconcile_ledger_cells(repo, name, &branch, &base, Some(mapping));
}

/// `(commit, subject)` for every round of `branch` above `base_branch`.
fn branch_rounds(
    repo: &Path,
    base_branch: &str,
    branch: &str,
) -> Result<Vec<(String, String)>, ArcError> {
    let out = git_stdout(
        repo,
        &[
            "log",
            "--format=%H%x1f%s",
            &format!("{}..{}", base_branch, branch),
        ],
    )?;
    Ok(out
        .lines()
        .filter_map(|l| l.split_once('\x1f'))
        .map(|(h, s)| (h.to_string(), s.to_string()))
        .collect())
}

/// The one round carrying the same subject as `old`, when there is exactly one.
fn unique_subject_match(repo: &Path, old: &str, rounds: &[(String, String)]) -> Option<String> {
    let subject = git_stdout(repo, &["log", "-1", "--format=%s", old]).ok()?;
    let subject = subject.trim();
    if subject.is_empty() {
        return None;
    }
    let mut hits = rounds.iter().filter(|(_, s)| s == subject);
    let first = hits.next()?;
    if hits.next().is_some() {
        return None; // duplicated subject — refuse to guess
    }
    Some(first.0.clone())
}

/// `commit` abbreviated to the width the ledger cell already wore.
fn abbreviate(repo: &Path, commit: &str, width: usize) -> String {
    let width = width.clamp(7, 40);
    git_stdout(repo, &["rev-parse", &format!("--short={width}"), commit])
        .unwrap_or_else(|_| commit.chars().take(width).collect())
}

/// The arc log's record of a replay (Spec S02) — the one thing git cannot say
/// for itself, since the rounds it names no longer exist under that branch.
pub(crate) fn log_replay(
    paths: &Paths,
    repo: &Path,
    name: &str,
    note: &str,
) -> Result<(), ArcError> {
    append_arc_log(paths, repo, name, "replayed", note)
        .map_err(|e| ArcError::arc_log(paths, repo, e))
}

/// `onto <base>: <old>-><new>[, …][; recalled <path> …]` — an engine replay's
/// note, naming the paths rerere's recorded resolution settled on the way.
pub(crate) fn replayed_note(repo: &Path, base_head: &str, replayed: &ReplayedRounds) -> String {
    let pairs: Vec<String> = replayed
        .mapping
        .iter()
        .map(|(old, new)| format!("{}->{}", abbreviate(repo, old, 9), abbreviate(repo, new, 9)))
        .collect();
    let mut note = format!(
        "onto {}: {}",
        abbreviate(repo, base_head, 9),
        pairs.join(", ")
    );
    if !replayed.recalled.is_empty() {
        note.push_str(&format!("; recalled {}", replayed.recalled.join(" ")));
    }
    note
}

/// `onto <base>: by rebase[, remapped …][, unmapped …]` — a reconciliation's.
fn recorded_note(repo: &Path, base_head: &str, r: &Reconciled) -> String {
    let mut note = format!("onto {}: by rebase", abbreviate(repo, base_head, 9));
    if !r.remapped.is_empty() {
        note.push_str(&format!(", remapped {}", r.remapped.join(" ")));
    }
    if !r.unmapped.is_empty() {
        note.push_str(&format!(", unmapped {}", r.unmapped.join(" ")));
    }
    note
}

/// Whether `maybe_ancestor` is contained in `descendant`.
fn is_ancestor(repo: &Path, maybe_ancestor: &str, descendant: &str) -> bool {
    git_output(
        repo,
        &["merge-base", "--is-ancestor", maybe_ancestor, descendant],
    )
    .map(|o| o.status.success())
    .unwrap_or(false)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::log::read_declarations;
    use tugcore::test_fixtures::git::{GitFixture, git};

    fn set(dir: &Path, rel: &str, content: &str) {
        if let Some(parent) = dir.join(rel).parent() {
            std::fs::create_dir_all(parent).unwrap();
        }
        std::fs::write(dir.join(rel), content).unwrap();
    }

    /// A repo on `main` with base commit `A`, a `tugarc/demo` arc carrying
    /// `rounds`, and a **real linked worktree** at `.tug/worktrees/demo` — the
    /// branch must be checked out somewhere for the move to be the move this
    /// module actually performs.
    ///
    /// `paths` roots the engine at `home`, so the arc log a replay writes
    /// lands in the fixture rather than in the developer's real state dir.
    struct Fixture {
        repo: tempfile::TempDir,
        _home: tempfile::TempDir,
        paths: Paths,
    }

    impl Fixture {
        fn path(&self) -> &Path {
            self.repo.path()
        }
        fn worktree(&self) -> std::path::PathBuf {
            worktree_path(self.path(), "demo")
        }
        fn tip(&self, rev: &str) -> String {
            git_stdout(self.path(), &["rev-parse", rev]).unwrap()
        }
        /// Advance `main` by committing `content` to `rel` in the base checkout.
        fn advance_base(&self, rel: &str, content: &str, msg: &str) {
            set(self.path(), rel, content);
            git(self.path(), &["add", rel]);
            git(self.path(), &["commit", "-m", msg]);
        }
        /// Commit a round on the arc worktree, returning its sha.
        fn round(&self, rel: &str, content: &str, msg: &str) -> String {
            let wt = self.worktree();
            set(&wt, rel, content);
            git(&wt, &["add", "-A"]);
            git(&wt, &["commit", "-m", msg]);
            git_stdout(&wt, &["rev-parse", "HEAD"]).unwrap()
        }
        /// The arc log as the library resolves it — through the same root
        /// normalization `replay_onto` applies, so the test cannot read a
        /// different slug than the code wrote.
        fn arc_log(&self) -> String {
            let root = main_repo_root(self.path());
            let path = tugtool_core::paths::project_state_dir_at(&self.paths, &root)
                .join(tugtool_core::paths::ARC_LOG);
            std::fs::read_to_string(path).unwrap_or_default()
        }
    }

    fn init(rounds: &[(&str, &str, &str)]) -> Fixture {
        let home = tempfile::tempdir().unwrap();
        let paths = Paths::under(home.path());
        let temp = tempfile::tempdir().unwrap();
        let repo = temp.path();
        GitFixture::init(repo);
        set(repo, "f.txt", "A\n");
        git(repo, &["add", "-A"]);
        git(repo, &["commit", "-m", "base"]);
        git(repo, &["branch", "tugarc/demo"]);
        git(repo, &["config", "branch.tugarc/demo.tugbase", "main"]);
        let wt = worktree_path(repo, "demo");
        git(
            repo,
            &["worktree", "add", wt.to_str().unwrap(), "tugarc/demo"],
        );
        let fixture = Fixture {
            repo: temp,
            _home: home,
            paths,
        };
        for (rel, content, msg) in rounds {
            fixture.round(rel, content, msg);
        }
        fixture
    }

    /// A plan whose ledger rows point at `cells`, committed as a round, with the
    /// arc configured to be driving it.
    fn plan_with_cells(f: &Fixture, cells: &[(&str, &str, &str)]) -> String {
        let mut doc = String::from(
            "## Fixture Plan {#fixture-plan}\n\n### Execution Steps {#execution-steps}\n\n#### Step Status Ledger {#step-status-ledger}\n\n| Step | Title | Status | Commit |\n|---|---|---|---|\n",
        );
        for (anchor, title, sha) in cells {
            doc.push_str(&format!("| #{anchor} | {title} | done | `{sha}` |\n"));
        }
        let plan = crate::ops::plan_file(f.path(), "demo");
        std::fs::create_dir_all(plan.parent().unwrap()).unwrap();
        std::fs::write(&plan, &doc).unwrap();
        plan.display().to_string()
    }

    /// Every commit cell in the arc's plan, in ledger order.
    fn cells(f: &Fixture) -> Vec<String> {
        let source = std::fs::read_to_string(crate::ops::plan_file(f.path(), "demo")).unwrap();
        tugtool_core::plan::parse(&source)
            .unwrap()
            .ledger_rows
            .iter()
            .filter_map(|r| r.commit.clone())
            .collect()
    }

    /// Teach rerere the resolution of `f.txt` between `main` and the arc, the
    /// way a crossing settle does: reproduce the conflict in a scratch
    /// checkout with the cache on, write the answer, record it, abort.
    fn teach_rerere(f: &Fixture, resolution: &str) {
        let scratch = tempfile::tempdir().unwrap();
        let at = scratch.path().join("wt");
        git(
            f.path(),
            &["worktree", "add", "--detach", at.to_str().unwrap(), "main"],
        );
        git(f.path(), &["config", "rerere.enabled", "true"]);
        git(f.path(), &["config", "rerere.autoUpdate", "true"]);
        let _ = git_output(&at, &["merge", "--no-edit", "tugarc/demo"]);
        set(&at, "f.txt", resolution);
        git(&at, &["add", "f.txt"]);
        git(&at, &["rerere"]);
        let _ = git_output(&at, &["merge", "--abort"]);
        git(
            f.path(),
            &["worktree", "remove", "--force", at.to_str().unwrap()],
        );
    }

    /// **A replay names what it brought in.** The base gained two joins while
    /// the arc worked; the replay lists both, oldest first, by sha and
    /// subject, and nothing the arc already had. The JSON form carries the
    /// same list.
    #[test]
    fn a_replay_names_each_join_it_brought_in() {
        let f = init(&[("g.txt", "arc\n", "arc adds g")]);
        f.advance_base("h.txt", "series\n", "Join series-measures");
        let first = f.tip("main");
        f.advance_base("i.txt", "forecast\n", "Join forecast-calibration");
        let second = f.tip("main");

        let outcome = replay_onto(&f.paths, f.path(), "demo").unwrap();
        let ReplayOutcome::Replayed { brought_in, .. } = &outcome else {
            panic!("expected a replay, got {outcome:?}");
        };
        assert_eq!(
            brought_in,
            &vec![
                BroughtIn {
                    sha: first,
                    subject: "Join series-measures".to_string()
                },
                BroughtIn {
                    sha: second.clone(),
                    subject: "Join forecast-calibration".to_string()
                },
            ]
        );
        let json = serde_json::to_value(&outcome).unwrap();
        assert_eq!(json["brought_in"][1]["sha"], second.as_str());
        assert_eq!(
            json["brought_in"][1]["subject"],
            "Join forecast-calibration"
        );

        // Replayed again after one more join, it names that join alone.
        f.advance_base("j.txt", "later\n", "Join later");
        f.round("g.txt", "arc again\n", "arc edits g");
        let outcome = replay_onto(&f.paths, f.path(), "demo").unwrap();
        let ReplayOutcome::Replayed { brought_in, .. } = &outcome else {
            panic!("expected a replay, got {outcome:?}");
        };
        let subjects: Vec<&str> = brought_in.iter().map(|c| c.subject.as_str()).collect();
        assert_eq!(subjects, ["Join later"], "only what the arc did not have");
    }

    /// A round that conflicts on a hunk the cache already holds is replayed
    /// through rerere rather than handed back: the branch moves, carries the
    /// recorded resolution, and the arc log names the path recalled.
    #[test]
    fn a_round_the_cache_remembers_is_recalled_rather_than_reported() {
        let f = init(&[("f.txt", "C\n", "arc rewrites f")]);
        f.advance_base("f.txt", "B\n", "base rewrites f");
        assert!(
            matches!(
                replay_onto(&f.paths, f.path(), "demo").unwrap(),
                ReplayOutcome::Conflicted { .. }
            ),
            "with nothing recorded the conflict is reported"
        );

        teach_rerere(&f, "B\nC\n");
        let outcome = replay_onto(&f.paths, f.path(), "demo").unwrap();
        let ReplayOutcome::Replayed { mapping, .. } = &outcome else {
            panic!("expected a replay through the cache, got {outcome:?}");
        };
        assert_eq!(mapping.len(), 1);
        assert_eq!(
            git_stdout(f.path(), &["show", "tugarc/demo:f.txt"]).unwrap(),
            "B\nC",
            "the branch carries the recorded resolution"
        );
        assert_eq!(f.tip("tugarc/demo"), mapping[0].1, "the worktree moved");
        assert!(
            f.arc_log().contains("recalled f.txt"),
            "the log says what the cache settled: {}",
            f.arc_log()
        );
    }

    /// An arc whose conflict with the base grew over two rounds meets it one
    /// hunk per round, and neither one-hunk conflict is the two-hunk merge a
    /// crossing settle taught the cache. The walk offers the remainder as one
    /// change instead, the cache recalls it, and both rounds map to the one
    /// commit that carries the recalled tree.
    #[test]
    fn a_conflict_that_grew_over_rounds_is_recalled_as_one_change() {
        let ten = |two: &str, nine: &str| -> String {
            (1..=10)
                .map(|n| match n {
                    2 => format!("{two}\n"),
                    9 => format!("{nine}\n"),
                    _ => format!("line {n}\n"),
                })
                .collect()
        };
        let f = init(&[]);
        f.advance_base("f.txt", &ten("line 2", "line 9"), "spread f");
        git(&f.worktree(), &["reset", "-q", "--hard", "main"]);
        f.round("f.txt", &ten("arc two", "line 9"), "arc two");
        f.round("f.txt", &ten("arc two", "arc nine"), "arc nine");
        f.advance_base("f.txt", &ten("base two", "base nine"), "base edits both");

        let resolved = ten("base two\narc two", "base nine\narc nine");
        teach_rerere(&f, &resolved);
        let outcome = replay_onto(&f.paths, f.path(), "demo").unwrap();
        let ReplayOutcome::Replayed { mapping, .. } = &outcome else {
            panic!("expected the remainder recalled through the cache, got {outcome:?}");
        };
        assert_eq!(mapping.len(), 2, "both rounds are mapped");
        assert_eq!(mapping[0].1, mapping[1].1, "to the one commit");
        assert_eq!(
            git_stdout(f.path(), &["show", "tugarc/demo:f.txt"]).unwrap() + "\n",
            resolved
        );
        let message = git_stdout(f.path(), &["log", "-1", "--format=%B", "tugarc/demo"]).unwrap();
        assert!(
            message.starts_with("arc nine") && message.contains("- arc two"),
            "the commit says which rounds it stands for: {message}"
        );
        assert!(f.arc_log().contains("recalled f.txt"), "{}", f.arc_log());
    }

    #[test]
    fn a_replay_records_the_tip_it_actually_left() {
        // Reconciliation rewrites the ledger's cell in place, outside every
        // tree git watches, so the tip a replay leaves is the mapping's tail
        // and an undo compares against exactly that.
        let f = init(&[("g.txt", "arc\n", "add g")]);
        let round = f.tip("tugarc/demo");
        plan_with_cells(&f, &[("step-1", "One", &round[..9])]);
        let pre_replay = f.tip("tugarc/demo");
        f.advance_base("f.txt", "B\n", "base moves");

        let outcome = replay_onto(&f.paths, f.path(), "demo").unwrap();
        let ReplayOutcome::Replayed { mapping, .. } = &outcome else {
            panic!("expected a replay, got {outcome:?}");
        };

        let op = crate::oplog::list_ops(&f.paths, f.path())
            .into_iter()
            .find(|o| o.verb == crate::oplog::OpVerb::Replay)
            .expect("the replay recorded an operation");
        let after = op.after.expect("a completed replay has an after");
        let recorded_tip = after.arc_tip.expect("the tip is recorded");

        assert_eq!(
            recorded_tip,
            f.tip("tugarc/demo"),
            "the record names the branch tip as it actually stands"
        );
        assert_eq!(
            recorded_tip,
            mapping.last().unwrap().1,
            "which is the mapping's tail, since rewriting the ledger commits nothing"
        );
        assert_eq!(
            op.before.arc_tip, pre_replay,
            "the before-tip is the branch as it stood before the replay"
        );
    }

    #[test]
    fn a_watched_replay_walks_its_phases_in_order() {
        let f = init(&[("g.txt", "arc\n", "add g")]);
        f.advance_base("f.txt", "B\n", "base moves");
        let mut seen = Vec::new();
        let outcome = replay_watched(&f.paths, f.path(), "demo", &mut |n| seen.push(n)).unwrap();
        assert!(
            matches!(outcome, ReplayOutcome::Replayed { .. }),
            "{outcome:?}"
        );
        assert_eq!(seen, vec![0, 1, 2], "check, replay, land");

        // Nothing left to walk: the check lands without a replay phase.
        let mut seen = Vec::new();
        let outcome = replay_watched(&f.paths, f.path(), "demo", &mut |n| seen.push(n)).unwrap();
        assert!(matches!(outcome, ReplayOutcome::Current), "{outcome:?}");
        assert_eq!(seen, vec![0, 2]);
        assert_eq!(REPLAY_PHASES.len(), 3);
    }

    #[test]
    fn undo_of_a_remapped_replay_puts_the_branch_back() {
        // The end-to-end version of the tip question: with a ledger cell to
        // rewrite, the replay leaves a bookkeeping round on top, and the undo's
        // compare-and-swap has to expect *that* commit. Built on the mapping's
        // tail it would refuse here with `tip-moved`.
        let f = init(&[("g.txt", "arc\n", "add g")]);
        let round = f.tip("tugarc/demo");
        plan_with_cells(&f, &[("step-1", "One", &round[..9])]);
        let pre_replay = f.tip("tugarc/demo");
        f.advance_base("f.txt", "B\n", "base moves");
        replay_onto(&f.paths, f.path(), "demo").unwrap();
        assert_ne!(f.tip("tugarc/demo"), pre_replay);

        let out = crate::oplog::undo_in(&f.paths, f.path(), Some("demo")).unwrap();

        assert_eq!(out.verb, crate::oplog::OpVerb::Replay);
        assert_eq!(
            f.tip("tugarc/demo"),
            pre_replay,
            "the branch is back where the replay found it"
        );
        assert_eq!(
            git_stdout(&f.worktree(), &["rev-parse", "HEAD"]).unwrap(),
            pre_replay,
            "and the worktree came with it, rather than being left behind"
        );
        // The ledger cell is back to naming the original round, because the
        // remap round is no longer reachable from the branch.
        assert_eq!(cells(&f), vec![round[..9].to_string()]);
    }

    /// A replay moves every round and keeps the arc's work id; a new round
    /// moves the id.
    ///
    /// The id is what the Changes room remembers having shown, so a
    /// neighbour's join — which replays every other ready arc onto the new
    /// base — must not read here as new work, while a round must.
    #[test]
    fn a_replay_keeps_the_work_id_and_a_new_round_moves_it() {
        let f = init(&[("g.txt", "arc\n", "add g"), ("h.txt", "arc\n", "add h")]);
        let work_id = || {
            crate::ops::arc_detail_entry_in(&f.paths, f.path(), "demo")
                .unwrap()
                .work_id
        };
        let before = work_id();
        let pre_replay = f.tip("tugarc/demo");

        f.advance_base("f.txt", "B\n", "base moves");
        replay_onto(&f.paths, f.path(), "demo").unwrap();
        assert_ne!(
            f.tip("tugarc/demo"),
            pre_replay,
            "the replay rewrote the rounds"
        );
        assert_eq!(
            work_id(),
            before,
            "and the work they carry is the same work"
        );

        f.round("i.txt", "arc\n", "add i");
        assert_ne!(work_id(), before, "a new round is new work");
    }

    /// Redo of a replay lands the recorded tip **exactly**, and the next undo
    /// still works.
    ///
    /// Both halves matter. `reconcile_ledger_cells` can land a bookkeeping
    /// commit, so a redo that re-ran it forward would leave the branch one
    /// commit past `after.arc_tip` — and the next undo's compare-and-swap
    /// would refuse `tip-moved` against a world its own redo created. The cells
    /// need no re-running anyway: they are committed content on the branch, so
    /// they move when it does.
    #[test]
    fn redo_of_a_replay_lands_the_recorded_tip_exactly() {
        let f = init(&[("g.txt", "arc\n", "add g")]);
        let round = f.tip("tugarc/demo");
        plan_with_cells(&f, &[("step-1", "One", &round[..9])]);
        let pre_replay = f.tip("tugarc/demo");
        f.advance_base("f.txt", "B\n", "base moves");
        replay_onto(&f.paths, f.path(), "demo").unwrap();
        let replayed = f.tip("tugarc/demo");
        let replayed_cells = cells(&f);

        crate::oplog::undo_in(&f.paths, f.path(), Some("demo")).unwrap();
        assert_eq!(f.tip("tugarc/demo"), pre_replay);

        let out = crate::oplog::redo_in(&f.paths, f.path(), Some("demo")).unwrap();

        assert_eq!(out.verb, crate::oplog::OpVerb::Replay);
        assert_eq!(
            f.tip("tugarc/demo"),
            replayed,
            "exactly the recorded tip — no bookkeeping commit past it"
        );
        assert_eq!(
            cells(&f),
            replayed_cells,
            "and the ledger cells rode the branch back"
        );

        // The undo that follows must still find a world it recognises.
        crate::oplog::undo_in(&f.paths, f.path(), Some("demo")).unwrap();
        assert_eq!(
            f.tip("tugarc/demo"),
            pre_replay,
            "a following undo still succeeds rather than refusing tip-moved"
        );
    }

    #[test]
    fn undo_of_a_replay_refuses_when_a_round_landed_since() {
        let f = init(&[("g.txt", "arc\n", "add g")]);
        f.advance_base("f.txt", "B\n", "base moves");
        replay_onto(&f.paths, f.path(), "demo").unwrap();
        // A round committed after the replay would be silently dropped by a
        // reset that did not check.
        let later = f.round("h.txt", "typed later\n", "later round");

        let err = crate::oplog::undo_in(&f.paths, f.path(), Some("demo"))
            .unwrap_err()
            .to_string();
        assert!(err.starts_with("tip-moved:"), "{err}");
        assert_eq!(f.tip("tugarc/demo"), later, "the later round is untouched");
    }

    #[test]
    fn a_replay_with_nothing_to_do_records_no_operation() {
        // `Current` leaves the repository exactly as it found it, so there is
        // nothing to undo and the log must not grow a row that says otherwise.
        let f = init(&[("g.txt", "arc\n", "add g")]);
        let outcome = replay_onto(&f.paths, f.path(), "demo").unwrap();
        assert!(
            matches!(outcome, ReplayOutcome::Current),
            "the base has not moved, got {outcome:?}"
        );
        assert!(
            crate::oplog::list_ops(&f.paths, f.path()).is_empty(),
            "a no-op replay records nothing"
        );
    }

    #[test]
    fn clean_replay_moves_the_branch_under_its_live_worktree() {
        // The arc edits g.txt; the base separately edits f.txt — disjoint, so
        // every round replays clean.
        let f = init(&[("g.txt", "arc\n", "add g")]);
        f.advance_base("f.txt", "B\n", "base moves");
        let wt = f.worktree();
        let before = f.tip("tugarc/demo");

        let outcome = replay_onto(&f.paths, f.path(), "demo").unwrap();
        let ReplayOutcome::Replayed { mapping, .. } = &outcome else {
            panic!("expected a replay, got {outcome:?}");
        };
        assert_eq!(mapping.len(), 1, "one pair per round");
        assert_eq!(mapping[0].0, before, "the pair names the original round");

        // The branch, the worktree HEAD, and the working tree all moved together.
        assert_eq!(f.tip("tugarc/demo"), mapping[0].1);
        assert_eq!(
            git_stdout(&wt, &["rev-parse", "HEAD"]).unwrap(),
            mapping[0].1
        );
        assert_eq!(
            git_stdout(&wt, &["status", "--porcelain"]).unwrap(),
            "",
            "the worktree is clean after the move"
        );
        // The base's own commit is now under the arc's round, and the arc's
        // work survived.
        assert!(is_ancestor(f.path(), &f.tip("main"), "tugarc/demo"));
        assert_eq!(std::fs::read_to_string(wt.join("f.txt")).unwrap(), "B\n");
        assert_eq!(std::fs::read_to_string(wt.join("g.txt")).unwrap(), "arc\n");
    }

    #[test]
    fn a_dirty_worktree_defers_and_touches_nothing() {
        let f = init(&[("g.txt", "arc\n", "add g")]);
        f.advance_base("f.txt", "B\n", "base moves");
        let wt = f.worktree();
        set(&wt, "g.txt", "half-written\n");
        let before = f.tip("tugarc/demo");

        let outcome = replay_onto(&f.paths, f.path(), "demo").unwrap();
        assert_eq!(
            outcome,
            ReplayOutcome::Deferred {
                reason: "dirty-worktree".into(),
                detail: "arc 'demo' has uncommitted changes".into(),
            }
        );
        assert_eq!(f.tip("tugarc/demo"), before, "the tip did not move");
        assert_eq!(
            std::fs::read_to_string(wt.join("g.txt")).unwrap(),
            "half-written\n",
            "the dirt is intact"
        );
    }

    #[test]
    fn a_conflicting_round_names_itself_and_moves_nothing() {
        // Both sides rewrite the same line of f.txt.
        let f = init(&[("f.txt", "arc\n", "arc rewrites f")]);
        f.advance_base("f.txt", "base\n", "base rewrites f");
        let before = f.tip("tugarc/demo");

        let outcome = replay_onto(&f.paths, f.path(), "demo").unwrap();
        let ReplayOutcome::Conflicted {
            round,
            round_subject,
            paths,
            ..
        } = &outcome
        else {
            panic!("expected a conflict, got {outcome:?}");
        };
        assert_eq!(round, &before);
        assert_eq!(round_subject, "arc rewrites f");
        assert_eq!(paths, &vec!["f.txt".to_string()]);
        assert_eq!(f.tip("tugarc/demo"), before, "nothing moved");
    }

    #[test]
    fn a_tip_that_moves_between_probe_and_reset_defers() {
        let f = init(&[("g.txt", "arc\n", "add g")]);
        f.advance_base("f.txt", "B\n", "base moves");
        let wt = f.worktree();
        let stale = f.tip("tugarc/demo");

        // A round lands after the replay was computed against `stale`.
        f.round("h.txt", "later\n", "a later round");
        let now = f.tip("tugarc/demo");

        let refusal = cas_reset(&wt, &stale, &f.tip("main"))
            .unwrap()
            .expect("the compare-and-swap refuses");
        assert!(matches!(
            &refusal,
            ReplayOutcome::Deferred { reason, .. } if reason == "tip-moved"
        ));
        assert_eq!(f.tip("tugarc/demo"), now, "the later round survived");
    }

    #[test]
    fn an_unmoved_base_is_current() {
        let f = init(&[("g.txt", "arc\n", "add g")]);
        assert_eq!(
            replay_onto(&f.paths, f.path(), "demo").unwrap(),
            ReplayOutcome::Current
        );

        // Still current after the arc is rebased onto a moved base by hand and
        // there is no record to repair: the branch already descends from the
        // tip, so there is nothing to move and nothing to say.
        f.advance_base("f.txt", "B\n", "base moves");
        git(&f.worktree(), &["rebase", "main"]);
        assert_eq!(
            replay_onto(&f.paths, f.path(), "demo").unwrap(),
            ReplayOutcome::Current
        );
    }

    #[test]
    fn a_branch_without_a_worktree_defers() {
        let f = init(&[("g.txt", "arc\n", "add g")]);
        f.advance_base("f.txt", "B\n", "base moves");
        let wt = f.worktree();
        git(
            f.path(),
            &["worktree", "remove", "--force", wt.to_str().unwrap()],
        );
        let before = f.tip("tugarc/demo");

        let outcome = replay_onto(&f.paths, f.path(), "demo").unwrap();
        assert!(matches!(
            &outcome,
            ReplayOutcome::Deferred { reason, .. } if reason == "no-worktree"
        ));
        assert_eq!(f.tip("tugarc/demo"), before);
    }

    #[test]
    fn a_arc_with_no_rounds_defers() {
        let f = init(&[]);
        f.advance_base("f.txt", "B\n", "base moves");
        let outcome = replay_onto(&f.paths, f.path(), "demo").unwrap();
        assert!(matches!(
            &outcome,
            ReplayOutcome::Deferred { reason, .. } if reason == "no-rounds"
        ));
    }

    #[test]
    fn an_unknown_arc_is_an_error() {
        let f = init(&[]);
        assert!(replay_onto(&f.paths, f.path(), "nope").is_err());
    }

    // ---- bookkeeping ----

    #[test]
    fn a_replay_remaps_the_ledger_without_committing() {
        let f = init(&[]);
        let round = f.round("g.txt", "arc\n", "add g");
        plan_with_cells(&f, &[("step-1", "Add g", &round[..9])]);
        f.advance_base("f.txt", "B\n", "base moves");
        let tip_before = f.tip("tugarc/demo");

        let outcome = replay_onto(&f.paths, f.path(), "demo").unwrap();
        let ReplayOutcome::Replayed { mapping, .. } = &outcome else {
            panic!("expected a replay, got {outcome:?}");
        };
        // The plan lives outside every tree git watches, so rewriting it is not
        // a round: the branch tip is the mapping's tail and the worktree clean.
        assert_eq!(f.tip("tugarc/demo"), mapping.last().unwrap().1);
        assert_ne!(f.tip("tugarc/demo"), tip_before);
        assert_eq!(
            git_stdout(&f.worktree(), &["status", "--porcelain"]).unwrap(),
            ""
        );

        // Every cell now names a commit that is actually on the branch, and the
        // recorded abbreviation keeps its width.
        for cell in cells(&f) {
            assert_eq!(cell.len(), 9, "the cell keeps its width: {cell}");
            assert!(
                is_ancestor(f.path(), &cell, "tugarc/demo"),
                "cell {cell} resolves on the branch"
            );
            assert!(
                !round.starts_with(&cell),
                "the cell no longer names the pre-replay round"
            );
        }

        let log = f.arc_log();
        assert!(log.contains("replayed"), "the arc log records it: {log}");
        assert!(
            log.contains(&format!("{}->", &round[..9])),
            "the log names the old round: {log}"
        );
    }

    #[test]
    fn a_hand_rebase_is_reconciled_by_subject_and_refuses_a_duplicate() {
        let f = init(&[]);
        let unique = f.round("g.txt", "one\n", "a unique subject");
        let dup_a = f.round("h.txt", "two\n", "a repeated subject");
        f.round("i.txt", "three\n", "a repeated subject");
        plan_with_cells(
            &f,
            &[
                ("step-1", "Unique", &unique[..9]),
                ("step-2", "Duplicated", &dup_a[..9]),
            ],
        );
        f.advance_base("f.txt", "B\n", "base moves");

        // The rebase the agent would have done by hand.
        git(&f.worktree(), &["rebase", "main"]);

        let outcome = replay_onto(&f.paths, f.path(), "demo").unwrap();
        let ReplayOutcome::Recorded {
            remapped, unmapped, ..
        } = &outcome
        else {
            panic!("expected a recorded reconciliation, got {outcome:?}");
        };
        assert_eq!(remapped, &vec!["step-1".to_string()]);
        assert_eq!(
            unmapped,
            &vec!["step-2".to_string()],
            "a duplicated subject is left alone rather than guessed at"
        );

        let cells = cells(&f);
        assert!(
            is_ancestor(f.path(), &cells[0], "tugarc/demo"),
            "the unique row was repaired"
        );
        assert_eq!(
            cells[1],
            dup_a[..9],
            "the ambiguous row keeps the sha it had"
        );

        let log = f.arc_log();
        assert!(log.contains("by rebase"), "{log}");
        assert!(log.contains("remapped step-1"), "{log}");
        assert!(log.contains("unmapped step-2"), "{log}");
    }

    #[test]
    fn a_arc_with_no_plan_still_records_the_replay() {
        let f = init(&[("g.txt", "arc\n", "add g")]);
        f.advance_base("f.txt", "B\n", "base moves");

        let outcome = replay_onto(&f.paths, f.path(), "demo").unwrap();
        assert!(matches!(outcome, ReplayOutcome::Replayed { .. }));
        assert!(f.arc_log().contains("replayed"));
    }

    #[test]
    fn the_replayed_marker_is_invisible_to_stage_derivation() {
        let f = init(&[("g.txt", "arc\n", "add g")]);
        let before = read_declarations(&f.paths, f.path(), "demo");
        f.advance_base("f.txt", "B\n", "base moves");
        replay_onto(&f.paths, f.path(), "demo").unwrap();
        let after = read_declarations(&f.paths, f.path(), "demo");

        assert!(f.arc_log().contains("replayed"), "the line was written");
        assert_eq!(
            (before.latest, before.step),
            (after.latest, after.step),
            "a replayed line declares no stage and no step progress"
        );
        assert!(
            after.last_replay.is_some(),
            "it is readable as the settled mark's text"
        );
    }
}
