//! `tugarc-core` — the arc engine, extracted from the `tugtool` grab bag.
//!
//! An arc *is* a git branch (`tugarc/<name>`) plus a worktree; its lifecycle
//! and status derive from git, not a database. This crate holds the shared
//! helpers ([`log`]) and the verb orchestration ([`ops`]) — a typed library
//! API that never prints. The `tugarc` CLI and the Changeset card (via
//! tugcast) are its two front ends.

/// Arc helpers — name validation, default-branch detection, the append-only
/// visibility log, and the stdin round-metadata shape.
pub mod log;

/// The per-checkout archive of ended arcs' documents.
pub mod archive;

/// The sketch record: a sketch's own id and every version of its text.
pub mod sketch;

/// The cycle record: a container of related arcs, briefs and sketches.
pub mod cycle;

/// The turns of the conversation kept for each entry and sketch of a cycle.
pub mod excerpt;

/// The cycle keeper's records: its log on a cycle, its pins, and the
/// concerns it has already settled.
pub mod keeper;

/// The brief record: a brief's own id, every path it has had, and the
/// commits that changed it.
pub mod brief;

/// The one lock every work record is written under.
pub mod record_lock;

/// What the record stores share: ids, finding, listing and the one spelling
/// of a checkout a record persists.
pub(crate) mod record_store;
pub use record_store::StoreIds;

/// The version every work record carries, and the fields a binary does not
/// know, kept across a save.
pub mod record_version;

/// The work log: one JSON line per change to a sketch, a brief, a queued arc
/// or an arc, which tugcast reads into facts.
pub mod work_log;

/// A brief whose Exit is a spike: the spike it makes, and the entries
/// written before spikes were records.
pub mod spike_brief;

/// The spike record: one question, what was tried to answer it, its options
/// with what was found about each, and the answer chosen.
pub mod spike_record;
pub mod work_state;

/// The checklist record: small things to do, in order or in any order.
pub mod checklist;

/// Waits that name a record outside the cycle: a brief, another cycle's
/// entry, or a sketch, each met when that record's work has landed.
pub mod waits;

/// Every open item of one checkout, in wait order, with its doubts.
pub mod open_work;

/// The arc statement: a session's declared run of arcs, read from a
/// `tugarcs` fence or from whole command lines of its answer.
pub mod statement;

/// The arc record — the server-driven arc's stages, document, and plan, kept
/// as arc log lines keyed by name so the record exists before a branch does.
pub mod arc;

/// The arc engine's one error type — a variant per cause a caller can act on.
pub mod error;

/// Arc verb orchestration — `create` / `commit` / `join` / `discard` /
/// `list` / `show`, each returning a typed outcome.
pub mod ops;

/// The operation log — every mutating verb recorded before it acts, with the
/// keepalive refs that keep an undone operation's commits reachable.
pub mod oplog;

/// Base-motion replay — keeping a live arc current with a base that moved:
/// the preconditions, the branch move, and the record of where rounds went.
pub mod replay;
/// A replay a session resolves: stopped on a conflict in the arc's worktree,
/// finished or abandoned by the tool, with every recalled resolution named.
pub mod replay_resume;

/// The per-file merge rungs a crossing settle runs over two live arcs' tips —
/// rerere, merge-file, a structured-merge driver, the AI seam — and the
/// checkout a resolver finishes the rest in.
pub mod resolve;

/// `arc doctor` — the five records an arc keeps, compared, with every
/// disagreement named in a sentence and a reconciling append offered where one
/// record can be caught up to another without a judgment.
pub mod doctor;

/// Surface resolution and the fit check — a project's declared surfaces, the
/// touched paths each claims, the expanded commands that check them, and the
/// runner behind `tugtool arc verify`.
pub mod surfaces;

/// The content key of a worktree's input paths — the bytes a check reads, as
/// the working tree holds them — which a verify compares against the record.
pub mod input_key;

/// Crossings: live arcs on one base that touch the same paths, probed against
/// each other on every round.
pub mod crossing;

/// The crossing torture bench's scenario grammar and its tempdir executor,
/// shared by the bench test, the `crossing_torture` example and the live lab.
/// Behind the `torture` feature, so it rides no shipped binary.
#[cfg(feature = "torture")]
pub mod torture;

/// What the retired join pipeline left in repositories — `tugjoin*` keys,
/// join and conflict refs, workshop checkouts — and the sweeps that collect it.
pub mod residue;

/// An arc's time as its log recorded it — stage rotations, step spans, and the
/// marks between them — read for the TIME popup.
pub mod timeline;

pub use arc::{
    ArcKind, ArcLimit, ArcRecord, ArcStage, ArcStageLine, AskDetail, append_arc_answer,
    append_arc_ask, append_arc_done, append_arc_engine, append_arc_kind, append_arc_left_stopped,
    append_arc_limit, append_arc_note, append_arc_plan, append_arc_resume, append_arc_stage,
    append_arc_start, append_arc_stop, read_arc, read_arc_in,
};
pub use doctor::{ArcDiagnosis, ArcFinding, ArcRepair, DoctorOutcome, diagnose, doctor};
pub use error::ArcError;
pub use log::{
    ArcDeclaration, ArcDeclarations, ArcGeneration, ArcRoundMeta, GenerationEnd, MarkStage,
    StepPhase, append_arc_log, arc_generations, arc_has_ended, detect_default_branch,
    generation_sketch_id, generation_start, generation_started_at, is_terminal, read_declarations,
    split_log_line, validate_arc_name,
};
pub use oplog::{
    JoinPhase, JoinProgress, OpAfter, OpBefore, OpConfig, OpPayload, OpVerb, RedoOutcome,
    UndoOutcome, list_ops, redo_in, undo_in, undo_resolve_base_in,
};
pub use ops::{
    ArcDetail, ArcDetailFile, ArcDocuments, ArcDraftKey, ArcListItem, ArcStatus, ArcStatusStop,
    BaseDirtPath, CommitOutcome, CreateOutcome, DeleteDocumentsOutcome, DiscardOutcome,
    DocumentArgument, JoinBlocker, JoinOptions, JoinOutcome, JoinStrategy, MarkOutcome,
    OpenOutcome, RecordDocument, RecordShowOutcome, RecordStep, RoundItem, ShowOutcome,
    StepOutcome, arc_detail_entries_in, arc_draft_key, brief_file, commit_in, create_in,
    delete_documents_in, derive_stage, discard_in, document_arcs, documents_dir,
    ensure_tug_excluded, join_in, join_in_flight, join_in_with_progress, join_preflight_in,
    ledger_file, ledger_steps, list_in, mark_in, open_arc, plan_file, show_in, show_record_in,
    sketch_file, status_in, step_done_in, step_start_in, tasks_file, worktree_path,
};
pub use replay::{
    BroughtIn, REPLAY_PHASES, ReplayOutcome, ReplayedRounds, replay_onto, replay_watched,
};
pub use residue::{forget_join_residue, sweep_join_residue};
pub use resolve::{
    FileMergeRequest, FileMerger, ONE_SHOT_MERGE_CAP_CHARS, ResolvedBy, TOO_LARGE_FOR_ONE_SHOT,
    exceeds_one_shot_cap, resolve_intent, resolver_program,
};
