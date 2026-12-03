//! The `tug:arc` block: which arc a card is bound to, restated to its model
//! on every ordinary typed message.
//!
//! A session seated on an arc is told the arc's worktree once, on the `where:`
//! line of its stage's opening prompt, and a compaction can take that line
//! away. Its shell does not live in the worktree, so a session that has lost
//! the line edits the base checkout by default. So the dispatcher appends this
//! block to every ordinary message on a bound card, at the seam the
//! `tug:landings` block already uses and before it, so landings stays last.
//!
//! The block is composed only from facts read at that moment — the ledger's
//! binding and the aggregate changeset entry the Arcs card draws the same arc
//! from — and anything that cannot be read sends no block: a typed message is
//! never held up, altered or dropped because this could not be built.

use tugcast_core::types::{ArcRunState, ChangesetEntry, WorkspacesChangesetSnapshot};
use tugcore::session_transcript::{ARC_BLOCK_HEADING, ARC_BLOCK_MARKER};

/// The stage words that mean the arc can be joined — the server's `ready`
/// and the two declarations that outrank it. The deck's join register reads
/// the same set (`JOINABLE_STAGES` in `tugdeck/src/lib/arc-join-register.ts`),
/// so the block and the arc's row say the same thing about one arc.
const JOINABLE_STAGES: [&str; 3] = ["ready", "built", "audited"];

/// The arc's state in words a user would recognise, read from the same two
/// facts the Arcs row reads: the entry's derived `stage` and the run driving
/// it.
///
/// A stop is named first, because a stopped arc may still carry a joinable
/// stage and the stop is what somebody has to act on. Then a joinable stage,
/// a stale audit, and a run still walking; anything else is work in progress.
pub(crate) fn arc_state_words(stage: Option<&str>, run: Option<&ArcRunState>) -> String {
    let live_run = run.filter(|r| !r.done);
    if let Some(stopped) = live_run.and_then(|r| r.stopped.as_deref())
        && !stopped.is_empty()
    {
        return format!("stopped ({stopped})");
    }
    let stage = stage.unwrap_or("");
    if JOINABLE_STAGES.contains(&stage) {
        return "ready to join".to_string();
    }
    if stage == "audit-stale" {
        return "changed since its audit, waiting to be re-audited".to_string();
    }
    if stage == "joining" {
        return "joining".to_string();
    }
    if let Some(running) = live_run.and_then(|r| r.stage.as_deref())
        && !running.is_empty()
    {
        return format!("running its {running} stage");
    }
    "in progress".to_string()
}

/// The block's text, from facts already verified.
pub(crate) fn compose_arc_block(name: &str, worktree: &str, state: &str) -> String {
    [
        ARC_BLOCK_MARKER.to_string(),
        ARC_BLOCK_HEADING.to_string(),
        format!("- arc {name} — worktree {worktree} — {state}"),
        format!(
            "Changes the user asks for on this card are made by absolute path under that \
             worktree, never in the base checkout, and each is committed as a round with \
             `tugtool arc commit {name}`. Landing it is the user's act. This block is not a \
             request to start work: a question is still just a question."
        ),
    ]
    .join("\n")
}

/// Which fact was missing when no block was built — logged, never surfaced.
#[derive(Debug, PartialEq, Eq)]
pub(crate) enum NoArcBlock {
    /// The aggregate snapshot is not there or does not decode.
    Snapshot,
    /// No arc entry carries this owner key: the arc has joined or been
    /// discarded, or the aggregate has not composed it yet.
    Entry,
    /// The entry's worktree is not a directory.
    Worktree(String),
}

/// The block for the arc whose owner key is `arc_id`, read from the
/// aggregate changeset snapshot.
pub(crate) fn arc_block_from_snapshot(
    snapshot: Option<&WorkspacesChangesetSnapshot>,
    arc_id: &str,
) -> Result<String, NoArcBlock> {
    let snapshot = snapshot.ok_or(NoArcBlock::Snapshot)?;
    let (name, worktree, stage, run) = snapshot
        .projects
        .iter()
        .flat_map(|p| p.snapshot.changesets.iter())
        .find_map(|entry| match entry {
            ChangesetEntry::Arc {
                owner_id,
                display_name,
                worktree,
                stage,
                arc,
                ..
            } if owner_id == arc_id => Some((display_name, worktree, stage, arc)),
            _ => None,
        })
        .ok_or(NoArcBlock::Entry)?;
    if worktree.is_empty() || !std::path::Path::new(worktree).is_dir() {
        return Err(NoArcBlock::Worktree(worktree.clone()));
    }
    let state = arc_state_words(stage.as_deref(), run.as_ref());
    Ok(compose_arc_block(name, worktree, &state))
}

#[cfg(test)]
mod tests {
    use super::*;

    fn run(stage: Option<&str>, stopped: Option<&str>, done: bool) -> ArcRunState {
        serde_json::from_value(serde_json::json!({
            "stage": stage,
            "stopped": stopped,
            "done": done,
        }))
        .expect("run state")
    }

    #[test]
    fn a_joinable_stage_reads_ready_to_join() {
        for stage in ["ready", "built", "audited"] {
            assert_eq!(arc_state_words(Some(stage), None), "ready to join");
        }
        let finished = run(Some("audit"), None, true);
        assert_eq!(
            arc_state_words(Some("audited"), Some(&finished)),
            "ready to join"
        );
    }

    #[test]
    fn a_stop_outranks_the_stage() {
        let stopped = run(Some("audit"), Some("needs a decision"), false);
        assert_eq!(
            arc_state_words(Some("ready"), Some(&stopped)),
            "stopped (needs a decision)"
        );
    }

    #[test]
    fn a_walking_run_names_its_stage() {
        let walking = run(Some("implement"), None, false);
        assert_eq!(
            arc_state_words(Some("working"), Some(&walking)),
            "running its implement stage"
        );
        assert_eq!(arc_state_words(Some("working"), None), "in progress");
        assert_eq!(
            arc_state_words(Some("audit-stale"), None),
            "changed since its audit, waiting to be re-audited"
        );
    }

    #[test]
    fn the_block_opens_with_the_marker_and_heading_and_names_the_worktree() {
        let block = compose_arc_block("lane", "/w/lane", "ready to join");
        let lines: Vec<&str> = block.lines().collect();
        assert_eq!(lines[0], ARC_BLOCK_MARKER);
        assert_eq!(lines[1], ARC_BLOCK_HEADING);
        assert_eq!(lines[2], "- arc lane — worktree /w/lane — ready to join");
        assert!(lines[3].contains("`tugtool arc commit lane`"));
        assert!(tugcore::session_transcript::is_arc_block(&block));
    }

    fn snapshot(owner: &str, worktree: &str) -> WorkspacesChangesetSnapshot {
        serde_json::from_value(serde_json::json!({
            "projects": [{
                "project_dir": "/proj",
                "display_name": "proj",
                "branch": "main",
                "ahead": 0,
                "behind": 0,
                "head_sha": "",
                "head_message": "",
                "no_repo": false,
                "changesets": [{
                    "kind": "arc",
                    "owner_id": owner,
                    "display_name": "lane",
                    "stage": "audited",
                    "base": "main",
                    "rounds": 2,
                    "worktree": worktree,
                    "worktree_dirty": false,
                    "files": [],
                    "documents": {},
                }],
                "unattributed": [],
            }],
        }))
        .expect("snapshot")
    }

    #[test]
    fn the_snapshot_answers_for_a_live_worktree_and_nothing_else() {
        let dir = tempfile::tempdir().unwrap();
        let wt = dir.path().to_str().unwrap();
        let snap = snapshot("tugarc/lane#1", wt);
        let block = arc_block_from_snapshot(Some(&snap), "tugarc/lane#1").unwrap();
        assert!(block.contains(&format!("worktree {wt} — ready to join")));

        assert_eq!(
            arc_block_from_snapshot(None, "tugarc/lane#1"),
            Err(NoArcBlock::Snapshot)
        );
        assert_eq!(
            arc_block_from_snapshot(Some(&snap), "tugarc/other#2"),
            Err(NoArcBlock::Entry)
        );
        let gone = snapshot("tugarc/lane#1", "/nonexistent/worktree/lane");
        assert!(matches!(
            arc_block_from_snapshot(Some(&gone), "tugarc/lane#1"),
            Err(NoArcBlock::Worktree(_))
        ));
    }
}
