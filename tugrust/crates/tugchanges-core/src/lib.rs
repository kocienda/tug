//! `tugchanges-core` — the print-free library that owns "git changes & commits".
//!
//! A synchronous library over `std::process::Command` git, mirroring
//! `tugarc-core`'s shape: the `tugtool` CLI is a thin `--json` shell over it,
//! and tugcast links it directly in-process (via `spawn_blocking`) to retire
//! its duplicate commit/parse code. All real logic lives here; the binary only
//! parses args, calls the library, and formats output.

pub mod anchors;
pub mod changes;
pub mod commit;
pub mod contention;
pub mod git;
pub mod hunks;
mod ledger;
pub mod line_kinds;
pub mod place;
pub mod preflight;
pub mod shell_ops;
pub mod survival;
pub mod trailer;

pub use anchors::{
    ANCHOR_LINE_HASH_CAP, ANCHOR_MIN_LINE_BYTES, SPAN_HEAD_CAP, containment_probes,
    edit_added_lines, edit_anchor, head_excerpt, head_was_truncated, line_is_distinctive,
};
pub use changes::{Change, ChangesError, ChangesOptions, ChangesReport, ForeignChange, changes};
pub use commit::{
    Aggregate, CommitError, CommitOptions, CommitReceipt, LeftBehind, StagedPath, commit,
};
pub use contention::{Anchor, Claim, ContentionVerdict, OwnerAnchors, classify_contention};
pub use git::{
    DiffFile, DiffFileStatus, FileStat, ListingError, NumstatEntry, StatusEntry, StatusReport,
    git_output, git_stdout, listing, listing_with_status, normalize_xy, nul_records,
    parse_name_status_records, parse_numstat_records, parse_show_file_stats, parse_status_records,
    parse_unified_diff, parse_unified_diff_with, read_commit_show, read_file_stats,
    read_name_status, read_numstat, read_paths, read_rename_pairs, read_status, read_status_from,
    repo_root_for,
};
pub use hunks::{
    HUNK_DIFF_FLAGS, Hunk, HunkDrift, content_hash, file_diff_hunks, file_header, file_hunks,
    filtered_patch, hunk_id, parse_hunks,
};
pub use ledger::edited_project_dirs;
pub use line_kinds::{KindSet, LineKind, LineKinds};
pub use place::{OwnerPlace, owner_place};
pub use preflight::{
    CommitFiles, CommitLines, DayStat, DiffOptions, DiffReport, FileLines, LogEntry, LogOptions,
    LogReport, PathStat, PreflightOptions, PreflightReport, Window, commit_lines, day_stats, diff,
    group_paths, left_out, log, numstat_files_in, path_prefix, preflight,
};
pub use shell_ops::{DeclaredKind, DeclaredOp, ParseOutcome, parse_shell_ops};
pub use survival::{
    COMMIT_RECORD_MARK, CommittedAdded, PathHistory, path_history, path_history_args,
    surviving_anchors,
};
pub use trailer::{SHORT_SESSION_ID_LEN, append_trailers, session_citation};
