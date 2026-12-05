//! The kinds of fact the session ledger records — the one list every crate
//! that names a kind reads.
//!
//! The recorder in `tugcast` writes these strings into `facts.kind`, and every
//! projection that dispatches on a kind reads them back. Both sit on this enum
//! so a kind cannot be recorded under one spelling and read under another, and
//! so the set of kinds a reader can name is exactly the set the ledger writes
//! — never wider, never a guess. A new kind is added here first, and the
//! recorder and its readers learn it together.

/// Every kind of fact the ledger records. The `as_str` spelling is what lands
/// in `facts.kind` and what the Operator's `kind=` filter matches, so it is
/// wire-stable — rename a variant freely, never its string.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum FactKind {
    Prompt,
    SessionSpawned,
    SessionResumed,
    SessionClosed,
    SessionErrored,
    SessionReset,
    SessionRenamed,
    SessionCompacted,
    Commit,
    Shell,
    TestRun,
    EditFailed,
    /// A sketch's record gained a version.
    SketchRecorded,
    /// A brief was given its record, or found at a new path.
    BriefRecorded,
    /// A commit changed a brief.
    BriefCommitted,
    /// The user said what became of a brief.
    BriefSettled,
    /// An arc was named for a brief on a cycle.
    ArcQueued,
    /// An arc was opened.
    ArcOpened,
    /// An arc joined its base.
    ArcJoined,
    /// An arc was discarded.
    ArcDiscarded,
    /// A cycle entry was given up by hand.
    EntryDropped,
    /// A session stated the run of arcs it means to open.
    ArcsStated,
    /// Somebody asked the cycle keeper to tend a cycle.
    CycleKeep,
    /// A model proposed that a sketch is a want of its own.
    SketchProposed,
    /// The user confirmed a proposed sketch as a want of its own.
    SketchConfirmed,
    /// The user declined a proposal, and the sketch keeps following.
    SketchDeclined,
}

impl FactKind {
    /// Every kind, in the order a reader sees them listed. This is the whole
    /// vocabulary and nothing is held back.
    pub const ALL: [FactKind; 26] = [
        FactKind::Prompt,
        FactKind::Shell,
        FactKind::TestRun,
        FactKind::EditFailed,
        FactKind::Commit,
        FactKind::SessionSpawned,
        FactKind::SessionResumed,
        FactKind::SessionClosed,
        FactKind::SessionErrored,
        FactKind::SessionReset,
        FactKind::SessionRenamed,
        FactKind::SessionCompacted,
        FactKind::SketchRecorded,
        FactKind::BriefRecorded,
        FactKind::BriefCommitted,
        FactKind::BriefSettled,
        FactKind::ArcQueued,
        FactKind::ArcOpened,
        FactKind::ArcJoined,
        FactKind::ArcDiscarded,
        FactKind::EntryDropped,
        FactKind::ArcsStated,
        FactKind::CycleKeep,
        FactKind::SketchProposed,
        FactKind::SketchConfirmed,
        FactKind::SketchDeclined,
    ];

    /// The exact inverse of [`FactKind::as_str`] — what turns a stored `kind`
    /// string back into the variant a projection dispatches on. An
    /// unrecognized string is `None`: a row written by a newer build is a row
    /// this one renders without depth, never an error.
    pub fn parse(s: &str) -> Option<FactKind> {
        FactKind::ALL.into_iter().find(|kind| kind.as_str() == s)
    }

    pub const fn as_str(self) -> &'static str {
        match self {
            FactKind::Prompt => "prompt",
            FactKind::SessionSpawned => "session.spawned",
            FactKind::SessionResumed => "session.resumed",
            FactKind::SessionClosed => "session.closed",
            FactKind::SessionErrored => "session.errored",
            FactKind::SessionReset => "session.reset",
            FactKind::SessionRenamed => "session.renamed",
            FactKind::SessionCompacted => "session.compacted",
            FactKind::Commit => "commit",
            FactKind::Shell => "shell",
            FactKind::TestRun => "test_run",
            FactKind::EditFailed => "edit_failed",
            FactKind::SketchRecorded => "sketch.recorded",
            FactKind::BriefRecorded => "brief.recorded",
            FactKind::BriefCommitted => "brief.committed",
            FactKind::BriefSettled => "brief.settled",
            FactKind::ArcQueued => "arc.queued",
            FactKind::ArcOpened => "arc.opened",
            FactKind::ArcJoined => "arc.joined",
            FactKind::ArcDiscarded => "arc.discarded",
            FactKind::EntryDropped => "entry.dropped",
            FactKind::ArcsStated => "arcs.stated",
            FactKind::CycleKeep => "cycle.keep",
            FactKind::SketchProposed => "sketch.proposed",
            FactKind::SketchConfirmed => "sketch.confirmed",
            FactKind::SketchDeclined => "sketch.declined",
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn every_kind_round_trips_through_its_string() {
        for kind in FactKind::ALL {
            assert_eq!(FactKind::parse(kind.as_str()), Some(kind));
        }
        assert_eq!(FactKind::parse("not_a_kind"), None);
    }

    #[test]
    fn all_lists_each_kind_exactly_once() {
        let mut seen = std::collections::BTreeSet::new();
        for kind in FactKind::ALL {
            assert!(seen.insert(kind.as_str()), "{} listed twice", kind.as_str());
        }
        assert_eq!(seen.len(), FactKind::ALL.len());
    }
}
