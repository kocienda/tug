//! CLI argument parsing for the unified `tugtool` binary.
//!
//! One command tree over three surfaces: the top-level git verbs
//! (`changes`/`preflight`/`commit`/`log`/`diff`/`draft`, backed by
//! `tugchanges_core`), the `arc` namespace (worktree work units, backed by
//! `tugarc_core`), and the `host` namespace (instance/gate/state-dir/tell/init
//! plumbing).

use std::ffi::OsString;
use std::path::PathBuf;

use clap::{Args, Parser, Subcommand, ValueEnum};

use tugarc_core::{JoinStrategy, MarkStage};

use crate::commands::{GateCommands, InstanceCommands};

/// `tugtool file` — the git-aware file lifecycle verbs. Each mutating verb
/// prints a `TUG-FILE-RECEIPT` line naming exactly the files it touched, which
/// is what makes a glob or variable-driven operation attributable at all.
#[derive(clap::Subcommand, Debug)]
pub enum FileCommands {
    /// Delete files (globs expanded here, `git rm` for tracked paths).
    Rm {
        /// Paths or globs to remove.
        #[arg(required = true)]
        paths: Vec<String>,
    },
    /// Move or rename a file or directory (`git mv` when tracked).
    Mv {
        /// Source path.
        src: String,
        /// Destination path (an existing directory receives the source under its own name).
        dst: String,
    },
    /// Copy a file or directory.
    Cp {
        /// Source path.
        src: String,
        /// Destination path.
        dst: String,
    },
    /// Edit files and report exactly which ones changed, so the edit stays
    /// attributed. Either an edit program — a multi-line, multi-file edit that
    /// resolves every address against original bytes before writing anything —
    /// or a unified diff (`--patch`).
    Edit {
        /// Show the diff the edit would produce and write nothing.
        #[arg(long)]
        preview: bool,
        /// Unified diff to apply (`-` for stdin). Multi-file diffs are fine.
        #[arg(long, conflicts_with = "file")]
        patch: Option<String>,
        /// The edit program to run (default: stdin, or `-`).
        file: Option<String>,
    },
    /// Stage a patch into the index without touching the working tree — the
    /// non-interactive equivalent of `git add -p`, which cannot run in the
    /// block shell (its stdin is /dev/null).
    Stage {
        /// Unified diff to stage (`-` for stdin).
        #[arg(long)]
        patch: String,
    },
    /// Apply a patch, run a command against it, then put the tree back exactly
    /// as it was — bytes and mtime. Records nothing: a probe that restores
    /// changed nothing.
    Probe {
        /// Unified diff to apply for the duration of the command (`-` for stdin).
        #[arg(long)]
        patch: Option<String>,
        /// Extra paths to snapshot and restore beyond the ones the patch names.
        #[arg(long = "path")]
        paths: Vec<String>,
        /// The command to run, after `--`.
        #[arg(last = true, allow_hyphen_values = true)]
        command: Vec<String>,
    },
    /// Run a command that rewrites files in place and receipt exactly what it
    /// moved — the attributable form of `cargo fmt`, `rustfmt`, `prettier
    /// --write`, `eslint --fix`, and any codegen step whose write targets are
    /// not in the command text. The inverse of `probe`, which restores.
    Run {
        /// Limit the watched universe to these paths (default: the whole repo).
        #[arg(long = "scope")]
        scopes: Vec<String>,
        /// The command to run, after `--`.
        #[arg(last = true, allow_hyphen_values = true)]
        command: Vec<String>,
    },
    /// Decide whether a Bash command's file operations are readable — the
    /// PreToolUse hook's allow/deny, printed as JSON. Always exits 0.
    Gate {
        /// The Bash command to judge.
        #[arg(long)]
        command: String,
        /// Directory relative operands resolve against (default: cwd).
        #[arg(long)]
        base_dir: Option<PathBuf>,
    },
}

const VERSION: &str = concat!(env!("CARGO_PKG_VERSION"), " (", env!("TUG_COMMIT"), ")");

/// tugtool — the unified Tug developer CLI.
#[derive(Parser)]
#[command(name = "tugtool")]
#[command(version = VERSION)]
#[command(about = "tugtool — changes & commits, arcs, and host plumbing")]
#[command(
    long_about = "tugtool — the unified Tug developer CLI.\n\nTop-level verbs own this session's git surface: changes (which files this\nsession changed), preflight (the one-shot readout a landing starts from),\ncommit (stage → commit → structured receipt), draft (the maintained landing\ndraft), log, and diff. `tugtool arc …` drives worktree-isolated work units;\n`tugtool host …` is instance/project plumbing (instance, gate, state-dir,\ntell, init)."
)]
pub struct Cli {
    /// Increase output verbosity
    #[arg(short, long, global = true)]
    pub verbose: bool,

    /// Suppress non-error output (no effect on `--json`)
    #[arg(short, long, global = true)]
    pub quiet: bool,

    /// Emit machine-readable JSON
    #[arg(long, global = true)]
    pub json: bool,

    #[command(subcommand)]
    pub command: Option<Commands>,
}

#[derive(Subcommand)]
pub enum Commands {
    /// Which files this session changed (ledger ∩ git status).
    Changes {
        /// Session id (default: $TUG_SESSION_ID).
        #[arg(long)]
        session: Option<String>,
        /// Project dir (default: cwd).
        #[arg(long)]
        project: Option<PathBuf>,
        /// Keep committed/reverted files too.
        #[arg(long)]
        all: bool,
        /// Attach each file's unified diff.
        #[arg(long)]
        diff: bool,
    },
    /// One-shot landing preflight: changed files (with diff), branch/head, recent commits.
    ///
    /// (`context` remains a hidden alias for one release — shipped skill
    /// text still says `tugtool context`.)
    #[command(alias = "context")]
    Preflight {
        /// Session id (default: $TUG_SESSION_ID).
        #[arg(long)]
        session: Option<String>,
        /// Project dir (default: cwd).
        #[arg(long)]
        project: Option<PathBuf>,
        /// Recent-commit depth.
        #[arg(long, default_value_t = 10)]
        log_limit: u32,
    },
    /// Stage the session's changed files, commit, and print a structured receipt.
    Commit {
        /// Git commit message (subject, optional body).
        #[arg(long)]
        message: String,
        /// Session id (default: $TUG_SESSION_ID).
        #[arg(long)]
        session: Option<String>,
        /// Project dir (default: cwd).
        #[arg(long)]
        project: Option<PathBuf>,
        /// Explicit file set (overrides the session's changed files).
        #[arg(long, num_args = 1..)]
        paths: Vec<String>,
        /// Include shared files (paths other sessions also hold live rows for).
        #[arg(long)]
        all: bool,
        /// Commit unattributed dirty files (no ledger rows) too.
        #[arg(long)]
        include_unattributed: bool,
        /// Proceed without unattributed files (they appear in the receipt's left_behind).
        #[arg(long)]
        leave_unattributed: bool,
        /// Commit the whole dirty tree (attributed ∪ unattributed ∪ shared), except foreign-claimed paths.
        #[arg(long)]
        tree: bool,
        /// Land only some hunks: a JSON file (or `-` for stdin) mapping each
        /// repo-relative path to the hunk ids to commit. Every path must also
        /// be in the commit's file set, and the index may hold nothing else.
        #[arg(long, value_name = "FILE")]
        hunks: Option<String>,
        /// With --hunks: unstage whatever the index holds that this commit is
        /// not landing, instead of refusing. The working tree is untouched.
        #[arg(long, requires = "hunks")]
        unstage: bool,
    },
    /// Claim files for a session — promote "likely" hints into the changeset
    /// without re-editing them (proof-grade attribution). Paths are
    /// repo-relative, as the changeset lists them. Needs a running instance.
    Claim {
        /// Repo-relative paths to claim.
        #[arg(required = true, num_args = 1..)]
        paths: Vec<String>,
        /// Session id (default: $TUG_SESSION_ID).
        #[arg(long)]
        session: Option<String>,
        /// Project dir (default: cwd).
        #[arg(long)]
        project: Option<PathBuf>,
    },
    /// Disclaim files for a session — remove them from the session's changeset.
    /// The inverse of `claim`: the file falls to another session that still
    /// holds proof of it, or back to unattributed. Paths are repo-relative.
    /// Needs a running instance.
    Disclaim {
        /// Repo-relative paths to disclaim.
        #[arg(required = true, num_args = 1..)]
        paths: Vec<String>,
        /// Session id (default: $TUG_SESSION_ID).
        #[arg(long)]
        session: Option<String>,
        /// Project dir (default: cwd).
        #[arg(long)]
        project: Option<PathBuf>,
    },
    /// Recent commits, or a range's commits.
    Log {
        /// Number of commits (default 10).
        #[arg(long)]
        limit: Option<u32>,
        /// Two-dot range `a..b`.
        #[arg(long)]
        range: Option<String>,
        /// With neither `--range` nor `--limit`: the commits of the last N
        /// days on HEAD (default 30 under `--chart`).
        #[arg(long)]
        days: Option<u32>,
        /// Only commits touching this path, relative to the repository root.
        #[arg(long)]
        path: Option<String>,
        /// Print a summary line and a `TUG-CHART:` line charting commits per
        /// day, instead of the commit list. Not with `--json`.
        #[arg(long)]
        chart: bool,
    },
    /// Per-file diff stats for the working tree, the index, a range, or the session.
    Diff {
        /// Two-dot range `a..b`.
        #[arg(long)]
        range: Option<String>,
        /// Diff the index instead of the working tree.
        #[arg(long)]
        staged: bool,
        /// Narrow to the session's changed files (default session: $TUG_SESSION_ID).
        #[arg(long)]
        session: bool,
        /// Project dir (default: cwd).
        #[arg(long)]
        project: Option<PathBuf>,
    },

    /// Git-aware file lifecycle verbs that report what they touched.
    ///
    /// `rm`/`mv`/`cp` expand their own operands and print a
    /// `TUG-FILE-RECEIPT` line naming every file affected, so an operation the
    /// shell grammar could never read (a glob, a variable) still lands as
    /// proof-class attribution. `gate` answers the PreToolUse hook.
    #[command(subcommand)]
    File(FileCommands),

    /// The maintained landing draft (set/show/clear) — Spec S02.
    #[command(subcommand)]
    Draft(DraftCommands),

    /// Worktree-isolated units of work — an arc, of either kind.
    #[command(subcommand)]
    Arc(ArcCommands),

    /// Plan documents — mechanical conformance against the devise skeleton.
    #[command(subcommand)]
    Plan(PlanCommands),

    /// Briefs — the working paper a conversation settles into.
    #[command(subcommand)]
    Brief(BriefCommands),

    /// Instance discovery, the build gate, project state, and the tell bridge.
    #[command(subcommand)]
    Host(HostCommands),

    /// The running deck — ask the page about itself.
    #[command(subcommand)]
    Deck(DeckCommands),

    /// The app-test results ledger — what every run leaves behind, and what
    /// a red file's history says about it.
    #[command(subcommand)]
    Apptest(ApptestCommands),

    /// The unit-test results ledger — every recorded suite run, and the
    /// failures the last one named.
    #[command(subcommand)]
    Test(TestCommands),

    /// Draw a well-known chart of this project, or render a chart spec, a
    /// diagram spec or a drawing to a standalone SVG file.
    #[command(
        subcommand,
        after_help = "Any other name is a recipe, a well-known chart of this project: \
                      `tugtool chart <recipe>`. `tugtool chart list` lists them, and \
                      `tugtool chart forms` lists the forms a figure can be asked for in."
    )]
    Chart(ChartCommands),

    /// Draw a folio sheet — a finished illustrated plate on one paper — to
    /// a self-contained SVG and a PNG beside it.
    #[command(subcommand)]
    Folio(FolioCommands),

    /// Tell the block this command runs under how far it has got — the
    /// report that draws the Bash block's rows.
    ///
    /// Silent and always exits 0: a report that cannot be delivered changes
    /// nothing about the command reporting it, and with no calling session
    /// nothing is sent at all. `report gaps` reads the record of long runs
    /// that never reported, and `report runners` lists the commands the hook
    /// makes report by itself.
    #[command(subcommand)]
    Report(ReportCommands),

    /// This card's claude session — ask the wheel to seat a fresh one.
    #[command(subcommand)]
    Session(SessionCommands),

    /// A sketch's record: keep an arc's `sketch.md` as a version, or read one
    /// back by its id.
    #[command(subcommand)]
    Sketch(SketchCommands),

    /// A spike: one question, what was tried to answer it, and the answer.
    /// It stands on a cycle or on none.
    #[command(subcommand)]
    Spike(SpikeCommands),

    /// A checklist: small things to do, none of them worth a brief. It stands
    /// on a cycle, or belongs to the project.
    #[command(subcommand)]
    Checklist(ChecklistCommands),

    /// A cycle: related arcs, briefs and sketches kept as one record, each
    /// entry's state read from the arc log.
    #[command(subcommand)]
    Cycle(CycleCommands),

    /// The checkout's open work: every item still to do, in the order the
    /// waits give, each with what it is blocked on.
    #[command(subcommand)]
    Work(WorkCommands),

    /// Sign in with ChatGPT and call OpenAI's models on the user's plan.
    #[command(subcommand)]
    Openai(OpenaiCommands),

    /// The plugin's Claude Code hooks — payload in on stdin, decision out.
    #[command(subcommand)]
    Hook(crate::commands::HookCommands),
}

#[derive(Subcommand)]
pub enum ReportCommands {
    /// A running command's bare count: the bar and the line, with no rows.
    Count {
        /// The run's short name (`rust`, `app-test`).
        #[arg(long)]
        label: Option<String>,
        /// Units finished so far.
        #[arg(long)]
        done: Option<u64>,
        /// Units the run will finish in all.
        #[arg(long)]
        total: Option<u64>,
        /// Failures so far.
        #[arg(long)]
        failures: Option<u64>,
        /// What the run counts — `file`, `test`, `phase`. A report that
        /// names none is drawn as a count of plain items.
        #[arg(long)]
        unit: Option<String>,
        /// How many units run at once.
        #[arg(long)]
        jobs: Option<u64>,
        /// The run's units as a JSON array, read from this path (`-` reads
        /// stdin). One that cannot be read, or is not an array, is left off
        /// the report rather than failing it.
        #[arg(long = "units-json")]
        units_json: Option<String>,
        /// Text the running command contains, for matching the report to it
        /// when the session has several calls open.
        #[arg(long = "needle")]
        needles: Vec<String>,
        /// The run is over: this is its last report. A run that never says
        /// so is not drawn green, whatever its rows show.
        #[arg(long)]
        finished: bool,
        /// The report's line.
        text: String,
    },
    /// The runners the hook wraps from here: tugtool's built-ins and the
    /// `[[tugtool.report.runner]]` rows this project's `.tugtool/config.toml`
    /// declares, longest head first, one per line — the head, its
    /// `kind=` (wrapped in `tugtool test run`) or `unit=` (reports itself;
    /// the hook exports the call id), the suite, and where the row came
    /// from. After them, the commands the hook looks through to the runner
    /// they run (`time`, `env`, and the `[[tugtool.report.wrapper]]` rows).
    /// A config that does not load is refused here, by name; the hook
    /// itself falls back to the built-ins in silence.
    Runners,
    /// The hook's rewrite of one command read on stdin, for a process that
    /// runs checks itself (the base-motion engine): the same runner table and
    /// the same wrap a Bash call from `--cwd` would get, printed with no
    /// added newline. A command the table does not know is printed as it
    /// came, behind the call mark when `--call` names one. Always exits 0.
    Rewrite {
        /// The directory the command will run in; its project's runner rows
        /// are read from here.
        #[arg(long)]
        cwd: String,
        /// The call id the command's runs record under, written as the
        /// command's `# tug-call:` mark.
        #[arg(long)]
        call: Option<String>,
    },
    /// The long Bash calls that ended with no progress report, by command
    /// head: how many, and how long they ran in all. Where the next report
    /// is due.
    Gaps,
    /// One phase of a run begins: `phase <label> <n> <name>`. The run's
    /// phase state is kept between calls, keyed by the label and the calling
    /// session, and each call posts the whole run as phase rows — the landed
    /// phases with their times, this one running, the rest to come — so a
    /// recipe writes one line per phase and builds no JSON. `n` equal to the
    /// number of names, with no name, is the finish. Silent, and always
    /// exits 0.
    Phase {
        /// The run's short name (`build-app`).
        label: String,
        /// Which phase begins, counting from 0; the number of names finishes.
        n: usize,
        /// The phase's name, and the report's text line. Left off, the call
        /// names no phase: with `n` past the names it is the finish.
        name: Option<String>,
        /// Every phase name in order. Given once, it is kept for the calls
        /// after it; never given, the names accumulate as phases are
        /// reported and nothing is drawn as pending.
        #[arg(long = "of", num_args = 1..)]
        of: Vec<String>,
        /// Text the running command contains, for matching the report to it
        /// when the session has several calls open.
        #[arg(long = "needle")]
        needles: Vec<String>,
    },
    /// One counter of a loop inside loops moves:
    /// `level <label> <level> <n> <total> <name>`. Each loop posts its own
    /// counter at the top of its body, and the block draws a track for each,
    /// outermost first:
    ///
    ///     m=0; for movie in $movies; do m=$((m+1))
    ///       tugtool report level bench movie $m 28 "$movie"
    ///       for r in 1 2 3; do
    ///         tugtool report level bench run $r 3
    ///         ./measure "$movie" || tugtool report level bench run $r 3 --failed
    ///       done
    ///     done
    ///     tugtool report level bench --finished
    ///
    /// The counters are ordered by which reported first. When one moves on,
    /// those inside it start over, which draws as a new pass. Nothing is kept
    /// between calls. Silent, and always exits 0.
    #[command(verbatim_doc_comment)]
    Level {
        /// The run's short name (`bench`).
        label: String,
        /// What this counter counts, singular (`movie`).
        #[arg(requires = "total", required_unless_present = "finished")]
        level: Option<String>,
        /// The one that begins now, counting from 1; 0 declares the counter
        /// before its first.
        n: Option<u64>,
        /// How many there are.
        total: Option<u64>,
        /// What this one is called; `<level> <n>` when left off.
        name: Option<String>,
        /// This one failed: it and every counter around it are marked.
        #[arg(long, requires = "level")]
        failed: bool,
        /// Why it failed, in a line.
        #[arg(long, requires = "failed")]
        title: Option<String>,
        /// The whole run is over: the one each counter is on has landed. A
        /// run that never says so is not drawn green.
        #[arg(long)]
        finished: bool,
        /// Text the running command contains, for matching the report to it
        /// when the session has several calls open.
        #[arg(long = "needle")]
        needles: Vec<String>,
    },
    /// Wait on a condition nothing will announce: run `--until` through
    /// `sh -c` every `--every` seconds until it exits 0, posting each probe
    /// to the block — how long it has waited, and the probe's last line of
    /// output — as a report with no total. Exits 0 when the probe does, and
    /// 1 at the `--for` deadline, naming the last probe's output on stderr.
    /// The one loop the "one wait per thing waited on" rule asks for, so
    /// nobody hand-writes an `until … sleep` that reports nothing.
    ///
    /// `--watch <path>` also samples the size of a file or directory each
    /// round — a download that prints no progress of its own, a model cache
    /// filling — and the block draws bytes, the rate and, with `--expect`,
    /// a bar and the time left. With `--until` the probe still ends the
    /// wait; without one, the size reaching `--expect` does. A wait with no
    /// end — neither `--until` nor `--expect` — is refused with exit 2.
    Wait {
        /// The wait's short name (`deck`, `gate`).
        #[arg(long)]
        label: String,
        /// The probe: a shell command that exits 0 once the condition holds.
        #[arg(long, required_unless_present = "watch")]
        until: Option<String>,
        /// A file or directory whose size to report as it grows. A
        /// directory counts every file under it; a symlink is not followed.
        #[arg(long)]
        watch: Option<std::path::PathBuf>,
        /// The size `--watch` is expected to reach, for a bar and the time
        /// left: bytes, or a number with a suffix (`8G`, `3.36GB`, `512MiB`).
        #[arg(long, requires = "watch", value_parser = crate::report::parse_size)]
        expect: Option<u64>,
        /// Seconds between probes.
        #[arg(long, default_value_t = 2.0)]
        every: f64,
        /// Seconds to wait in all before giving up.
        #[arg(long = "for", default_value_t = 600.0)]
        for_secs: f64,
        /// Text the running command contains, for matching the report to it
        /// when the session has several calls open.
        #[arg(long = "needle")]
        needles: Vec<String>,
    },
    /// One item of a run moves: a loop over files, tests or targets reports
    /// each with one line, which the block draws, and builds no JSON.
    ///
    /// `plan` declares the items, so they draw as pending; `start` and
    /// `done` move one; `amend` adds to one that ran; `finish` closes the
    /// run. Every call posts the whole run as rows. State is kept between
    /// calls under the temp dir, one file per item, keyed by the label and
    /// the calling session, so parallel jobs never share a file. A `start`
    /// or `done` for a name the plan did not list adds it.
    ///
    /// Every planned item is a cell of its own, repeats included: a name
    /// listed twice is two cells, the second drawn as `<name> #2`. Without
    /// `--slot`, `start` takes the first copy of the name nobody has started
    /// and `done` the first one running; a parallel loop that knows each
    /// item's place in the plan names it with `--slot <n>` (0-based). A
    /// landed cell is final: a later `start` or `done` on it changes nothing.
    ///
    /// A row is `name`, `status`, `index` (0-based), and optionally
    /// `passed`, `total`, `secs`, `median`, `started_at_ms`, `title`,
    /// `message` and `history`. The statuses are `pending running pass fail
    /// error stalled skipped`, and nothing else is one. Past 64 items a
    /// report carries only the running and red rows.
    ///
    /// Silent, and always exits 0: with no calling session nothing is kept
    /// and nothing is sent.
    #[command(subcommand)]
    Unit(UnitCommands),
}

#[derive(Subcommand)]
pub enum UnitCommands {
    /// Declare the run's items, which draw as pending until they start. A
    /// rerun under the same label is a new run: it draws beside the last
    /// one, which keeps its rows.
    Plan {
        /// The run's short name (`app-test`).
        label: String,
        /// The report's line; `<n> <unit>s` when left off. It comes before
        /// `--of`, which takes every word after it as a name.
        text: Option<String>,
        /// What the run counts (`file`, `test`); `test` when left off.
        #[arg(long)]
        unit: Option<String>,
        /// How many items run at once.
        #[arg(long)]
        jobs: Option<u64>,
        /// Text the running command contains, for matching the report to it
        /// when the session has several calls open.
        #[arg(long = "needle")]
        needles: Vec<String>,
        /// One median per name, in seconds, `-` for none: the time a pending
        /// row expects to take. A list whose length is not the names' is
        /// ignored whole.
        #[arg(long, num_args = 1..)]
        medians: Vec<String>,
        /// Every item's name, in run order.
        #[arg(long = "of", num_args = 1.., required = true)]
        of: Vec<String>,
    },
    /// An item starts now.
    Start {
        label: String,
        /// The item's name; one the plan lacks is added.
        name: String,
        /// The item's cell: its 0-based place in the plan. The first copy of
        /// the name nobody has started when left off.
        #[arg(long)]
        slot: Option<usize>,
        /// The seconds it is expected to take, over the plan's.
        #[arg(long)]
        median: Option<f64>,
        /// The report's line; `<name> started` when left off.
        text: Option<String>,
    },
    /// An item landed: `pass`, `fail`, `error`, `skipped` or `stalled`.
    Done {
        label: String,
        name: String,
        #[arg(value_enum)]
        status: crate::report_unit::LandedStatus,
        /// The item's cell: its 0-based place in the plan. The first copy of
        /// the name that is running when left off.
        #[arg(long)]
        slot: Option<usize>,
        /// Its wall seconds; the time since its start when left off.
        #[arg(long)]
        secs: Option<f64>,
        /// Tests it passed — kept only beside a `--total` above zero.
        #[arg(long)]
        passed: Option<u64>,
        /// Tests it ran.
        #[arg(long)]
        total: Option<u64>,
        /// A red item's first failure: its title.
        #[arg(long)]
        title: Option<String>,
        /// A red item's first failure: its message.
        #[arg(long)]
        message: Option<String>,
        /// The report's line; `<name> <STATUS> (<passed>/<total>) <secs>s`
        /// when left off.
        text: Option<String>,
    },
    /// Add to an item that ran — its history line, most often — leaving its
    /// status as it is.
    Amend {
        label: String,
        name: String,
        /// The item's cell: its 0-based place in the plan. The latest copy
        /// of the name that ran when left off.
        #[arg(long)]
        slot: Option<usize>,
        /// What the record says of this item before this run.
        #[arg(long)]
        history: Option<String>,
        #[arg(long)]
        message: Option<String>,
        #[arg(long)]
        title: Option<String>,
        /// The report's line; the last one posted when left off.
        text: Option<String>,
    },
    /// The run is over. Its line is `done` when left off.
    Finish { label: String, text: Option<String> },
}

impl UnitCommands {
    pub fn into_call(self) -> crate::report_unit::UnitCall {
        use crate::report_unit::{Amendment, Landing, UnitCall};
        match self {
            UnitCommands::Plan {
                label,
                text,
                unit,
                jobs,
                needles,
                medians,
                of,
            } => UnitCall::Plan {
                label,
                text,
                unit,
                jobs,
                needles,
                medians,
                of,
            },
            UnitCommands::Start {
                label,
                name,
                slot,
                median,
                text,
            } => UnitCall::Start {
                label,
                name,
                slot,
                median,
                text,
            },
            UnitCommands::Done {
                label,
                name,
                status,
                slot,
                secs,
                passed,
                total,
                title,
                message,
                text,
            } => UnitCall::Done {
                label,
                name,
                status,
                slot,
                landing: Landing {
                    secs,
                    passed,
                    total,
                    title,
                    message,
                },
                text,
            },
            UnitCommands::Amend {
                label,
                name,
                slot,
                history,
                message,
                title,
                text,
            } => UnitCall::Amend {
                label,
                name,
                slot,
                amendment: Amendment {
                    history,
                    message,
                    title,
                },
                text,
            },
            UnitCommands::Finish { label, text } => UnitCall::Finish { label, text },
        }
    }
}

#[derive(Subcommand)]
pub enum OpenaiCommands {
    /// Sign in with ChatGPT in the system browser, and keep the tokens in a
    /// file in Tug's data directory that only you can read.
    ///
    /// A first sign-in registers Tug as a client of the account; a later one
    /// reuses that registration. Waits up to five minutes for the browser.
    Login {
        /// The loopback port to listen on (default: 1455, else any free one).
        #[arg(long)]
        port: Option<u16>,
        /// Print the sign-in URL instead of opening the browser.
        #[arg(long)]
        no_browser: bool,
        /// Register a new client rather than reuse the saved one.
        #[arg(long)]
        fresh: bool,
    },
    /// Say whether this Mac is signed in, as whom, and what was granted.
    /// Never prints a token.
    Status,
    /// List the models the signed-in account may use.
    Models {
        /// Include models the account does not list for choosing.
        #[arg(long)]
        all: bool,
        /// Also write the response body, verbatim, to this file.
        #[arg(long)]
        dump: Option<PathBuf>,
    },
    /// Send one prompt and stream the answer to stdout.
    Request {
        /// The model's slug, as `models` prints it.
        #[arg(long)]
        model: String,
        /// The prompt.
        prompt: String,
        /// Instructions for the model, sent as the request's `instructions`.
        #[arg(long)]
        instructions: Option<String>,
        /// Print the response's limit and usage headers, the reported token
        /// usage and the stream's event types to stderr.
        #[arg(long)]
        headers: bool,
        /// Also write the event stream, verbatim, to this file.
        #[arg(long)]
        dump: Option<PathBuf>,
    },
    /// Run a command with the access token in its environment as
    /// `ACCESS_TOKEN`, renewed first if it is nearly spent.
    ///
    /// This is how a child such as `codex app-server` is handed the sign-in:
    /// by environment, never on a command line. The command's exit status is
    /// this verb's.
    Run {
        /// The command and its arguments, after `--`.
        #[arg(last = true, required = true)]
        command: Vec<String>,
    },
    /// Print the access token alone, renewed first if it is nearly spent.
    ///
    /// This is the command a running Codex asks for its token with, so a turn
    /// that outlives one token goes on with the next. It is for a program to
    /// read: it refuses to print to a terminal.
    Token,
    /// Renew the access token now, and say whether the refresh token was
    /// replaced.
    Refresh,
    /// Revoke the session at OpenAI and remove the tokens from this Mac. The
    /// registered client is kept for the next sign-in.
    Logout,
}

#[derive(Subcommand)]
pub enum SketchCommands {
    /// Keep a sketch as its newest version, minting its id the first time,
    /// and print the id.
    ///
    /// With an arc, keeps `.tug/arcs/<arc>/sketch.md` as the arc's sketch;
    /// run it right after writing that file. With no arc, reads the sketch
    /// text on stdin and keeps it as a sketch tied to no arc: a fresh id is
    /// minted, or with `--id` the text becomes a new version of that arc-less
    /// sketch in this checkout. Text byte-identical to the latest version is
    /// not kept twice.
    Record {
        /// Arc name. Omit it to read the sketch on stdin.
        arc: Option<String>,
        /// An arc-less sketch to keep the text as a new version of.
        #[arg(long, conflicts_with = "arc")]
        id: Option<String>,
        /// The sketch was filled in after its conversation, from what was
        /// left of it, rather than written while it went on.
        #[arg(long)]
        afterwards: bool,
        /// The checklist item the sketch is for, as <checklist>/<n>: the item
        /// is settled, and names the sketch.
        #[arg(long, value_name = "CHECKLIST/N")]
        item: Option<String>,
    },
    /// Print a sketch's text, verbatim, by its id.
    ///
    /// Read-only. Scans every checkout's sketches on this machine, so it
    /// needs no repository. Exits 3 when the id is not on this machine.
    Show {
        /// The sketch's id: eight hex characters.
        id: String,
        /// The version to print (default: the latest).
        #[arg(long)]
        version: Option<u32>,
        /// List the versions instead of printing one.
        #[arg(long)]
        versions: bool,
    },
    /// List the sketches in this checkout that match: the ones recorded for
    /// an arc, the ones a session's turns are a source of, or the ones
    /// written from a brief rather than a conversation. The most recently
    /// changed first; nothing when none match.
    Find {
        /// The arc a sketch was recorded for.
        #[arg(long, conflicts_with_all = ["session", "brief_sourced"])]
        arc: Option<String>,
        /// A session whose turns a sketch came from.
        #[arg(long, conflicts_with = "brief_sourced")]
        session: Option<String>,
        /// Sketches whose `Source:` line names a brief.
        #[arg(long)]
        brief_sourced: bool,
    },
    /// List every sketch in this checkout, the most recently changed first.
    List,
}

#[derive(Subcommand)]
pub enum WorkCommands {
    /// Every open item of this checkout, in the order the waits give, each
    /// with what it is blocked on: entries on open cycles (a shelved cycle's
    /// marked, and last), stubs, open briefs no entry holds,
    /// unrecorded briefs, running arcs, open spikes and unfinished
    /// checklists, the ones on no cycle too; and under the list, what the
    /// reading doubts. Read-only.
    Open,
}

/// Where a spike or a checklist goes on a cycle.
#[derive(Args)]
pub struct PlaceArgs {
    /// What it waits on: an entry number, or a record outside the cycle as
    /// brief:<id or path>, <cycle>/<n> or sketch:<id>. Repeatable.
    #[arg(long, requires = "cycle")]
    pub wait: Vec<String>,
    /// The letter of a sketch on the cycle it came from. Required on a
    /// cycle, and repeatable.
    #[arg(long, requires = "cycle")]
    pub from: Vec<String>,
    /// Free text shown with the entry.
    #[arg(long, requires = "cycle")]
    pub note: Option<String>,
}

/// What was tried, and where it is.
#[derive(Args)]
pub struct TriedArgs {
    /// Tried by a mockup, of this name.
    #[arg(long, value_name = "NAME", conflicts_with = "code")]
    pub mockup: Option<String>,
    /// Tried by a code test, of this name.
    #[arg(long, value_name = "NAME")]
    pub code: Option<String>,
    /// The file it is in.
    #[arg(long, conflicts_with_all = ["commit", "session"])]
    pub file: Option<String>,
    /// The commit it is in.
    #[arg(long, conflicts_with = "session")]
    pub commit: Option<String>,
    /// The session it was run in.
    #[arg(long)]
    pub session: Option<String>,
}

#[derive(Subcommand)]
pub enum SpikeCommands {
    /// Record a question for this checkout, and print the spike.
    ///
    /// It blocks what waits on it unless `--informs` is passed. With
    /// `--cycle` it is also put on that cycle, as an entry of its own.
    Record {
        /// The question, in one line.
        question: String,
        /// A few words to call it by, when the question is long.
        #[arg(long)]
        name: Option<String>,
        #[command(flatten)]
        tried: TriedArgs,
        /// An answer the question could have. Repeatable; more can be added
        /// as findings come in.
        #[arg(long, value_name = "LABEL")]
        option: Vec<String>,
        /// It holds nothing back: a wait on it gives way to its own waits.
        #[arg(long)]
        informs: bool,
        /// The cycle to put it on.
        #[arg(long)]
        cycle: Option<String>,
        #[command(flatten)]
        place: PlaceArgs,
    },
    /// Print a spike by its id: its question, what was tried, its options
    /// with what was found, its answer, and where it stands on a cycle.
    ///
    /// Read-only, from any checkout on this machine. Exits 3 when the id is
    /// not on it.
    Show {
        /// The spike's id: eight hex characters.
        id: String,
    },
    /// List this checkout's spikes that match every filter given, the most
    /// recently changed first.
    Find {
        /// Only the ones still to be answered.
        #[arg(long)]
        open: bool,
        /// Only the ones on no cycle.
        #[arg(long, conflicts_with = "cycle")]
        loose: bool,
        /// Only the ones on this cycle.
        #[arg(long)]
        cycle: Option<String>,
        /// Only the ones this session recorded.
        #[arg(long)]
        session: Option<String>,
    },
    /// List every spike in this checkout, the most recently changed first.
    List,
    /// Put a spike that is on no cycle on one, and print its entry.
    Place {
        /// The spike's id.
        id: String,
        /// The cycle's id.
        cycle: String,
        #[command(flatten)]
        place: PlaceArgs,
    },
    /// Say what is being tried, in place of what was said before.
    Tried {
        /// The spike's id.
        id: String,
        #[command(flatten)]
        tried: TriedArgs,
    },
    /// Add an option to an open question.
    Option {
        /// The spike's id.
        id: String,
        /// The option, in one line.
        label: String,
        /// What was found about it.
        #[arg(long)]
        found: Option<String>,
        /// The entries of its cycle this answer would make pointless, as
        /// numbers.
        #[arg(long, value_name = "N", value_delimiter = ',')]
        drops: Vec<u32>,
    },
    /// Say what was found about an option, in place of what was said before.
    Found {
        /// The spike's id.
        id: String,
        /// The option's number.
        option: u32,
        /// What was found, in one line.
        finding: String,
    },
    /// Set the entries an option would make pointless. Name none to clear
    /// them. The answer suggests dropping them and drops nothing itself.
    Drops {
        /// The spike's id.
        id: String,
        /// The option's number.
        option: u32,
        /// Entries of the spike's cycle, by number.
        entries: Vec<u32>,
    },
    /// Take a question up for this session, which is finding out the answer,
    /// and print the spike.
    ///
    /// Every surface then says a session is running it, for as long as this
    /// session is live. Another session that takes it up has the mark instead.
    Take {
        /// The spike's id, or its entry on a cycle, as `<cycle>/<n>`.
        address: String,
        /// The session taking it up. The calling session when absent.
        #[arg(long)]
        session: Option<String>,
    },
    /// Say which option the findings point to, and why, in place of what was
    /// said before. It answers nothing: the answer is the user's.
    Lean {
        /// The spike's id.
        id: String,
        /// The option's number.
        option: u32,
        /// Why, in one sentence.
        why: String,
    },
    /// Answer the question with an option. The answer is the user's: run
    /// this only when they gave it.
    Choose {
        /// The spike's id.
        id: String,
        /// The option's number.
        option: u32,
    },
    /// Keep an entry the answer suggested dropping, so it is not suggested
    /// again. Dropping it is `cycle drop`. Run either only when the user
    /// says so.
    Keep {
        /// The spike's id.
        id: String,
        /// The entry's number.
        entry: u32,
    },
    /// Open an answered question again. What it blocks waits again, and what
    /// was dropped stays dropped. Run it only when the user says so.
    AskAgain {
        /// The spike's id.
        id: String,
    },
    /// Make it block what waits on it. Run it only when the user says so.
    Blocks {
        /// The spike's id.
        id: String,
    },
    /// Make it only inform, holding nothing back. Run it only when the user
    /// says so.
    Informs {
        /// The spike's id.
        id: String,
    },
    /// Give the question up: what waits on it no longer does. Nothing
    /// undrops. Run it only when the user says so.
    Drop {
        /// The spike's id.
        id: String,
    },
}

#[derive(Subcommand)]
pub enum ChecklistCommands {
    /// Record a checklist for this checkout, and print it.
    ///
    /// With `--cycle` it is also put on that cycle, as an entry of its own.
    /// A `--standing` list belongs to the project: it takes items for as
    /// long as it lives, never finishes, and goes on no cycle.
    Record {
        /// What to call it.
        name: String,
        /// Something to do. Repeatable; more can be added later.
        #[arg(long, value_name = "TEXT")]
        item: Vec<String>,
        /// The items are done in order.
        #[arg(long)]
        ordered: bool,
        /// The list belongs to the project and never finishes.
        #[arg(long, conflicts_with = "cycle")]
        standing: bool,
        /// The cycle to put it on.
        #[arg(long)]
        cycle: Option<String>,
        #[command(flatten)]
        place: PlaceArgs,
    },
    /// Print a checklist by its id: its items, and where it stands on a
    /// cycle.
    ///
    /// Read-only, from any checkout on this machine. Exits 3 when the id is
    /// not on it.
    Show {
        /// The checklist's id: eight hex characters.
        id: String,
    },
    /// List this checkout's checklists that match every filter given, the
    /// most recently changed first.
    Find {
        /// Only the ones not finished or dropped.
        #[arg(long)]
        open: bool,
        /// Only the ones that belong to the project and never finish.
        #[arg(long)]
        standing: bool,
        /// Only the ones on no cycle.
        #[arg(long, conflicts_with = "cycle")]
        loose: bool,
        /// Only the ones on this cycle.
        #[arg(long)]
        cycle: Option<String>,
        /// Only the ones this session recorded.
        #[arg(long)]
        session: Option<String>,
    },
    /// List every checklist in this checkout, the most recently changed
    /// first.
    List,
    /// Put a checklist that is on no cycle on one, and print its entry.
    Place {
        /// The checklist's id.
        id: String,
        /// The cycle's id.
        cycle: String,
        #[command(flatten)]
        place: PlaceArgs,
    },
    /// Add items at the end.
    Add {
        /// The checklist's id.
        id: String,
        /// What to do, one line each.
        #[arg(required = true)]
        items: Vec<String>,
    },
    /// Check an item, once its work is done and seen working. In an ordered
    /// list only the first open item can be checked.
    Check {
        /// The checklist's id.
        id: String,
        /// The item's number.
        n: u32,
    },
    /// Drop an item, or with `--all` give the whole list up, which nothing
    /// undoes. Run it only when the user says so.
    Drop {
        /// The checklist's id.
        id: String,
        /// The item's number.
        #[arg(required_unless_present = "all", conflicts_with = "all")]
        n: Option<u32>,
        /// Give the whole list up.
        #[arg(long)]
        all: bool,
    },
    /// Put an item that was checked, dropped or made a sketch back on the
    /// list as open.
    PutBack {
        /// The checklist's id.
        id: String,
        /// The item's number.
        n: u32,
    },
    /// Have the items done in order.
    Ordered {
        /// The checklist's id.
        id: String,
    },
    /// Let the items be done in any order.
    Unordered {
        /// The checklist's id.
        id: String,
    },
}

#[derive(Subcommand)]
pub enum CycleCommands {
    /// Create a cycle in this checkout and print its id.
    ///
    /// The cycle records the session that wrote it: the calling session's
    /// live segment, when there is one.
    Create {
        /// The cycle's name.
        #[arg(long)]
        name: String,
    },
    /// Add an entry — one brief, and the arc that will carry it — and print
    /// its number.
    ///
    /// Entries number 1, 2, 3 in the order added and are never renumbered.
    /// Every entry names at least one sketch on the cycle it came from, so
    /// an entry with no `--from` is refused, as is one with no brief. A wait
    /// on an entry that does not exist, or on the new entry itself, is
    /// refused.
    AddEntry {
        /// The cycle's id.
        id: String,
        /// The brief's path, relative to the project root, or absolute for
        /// one in another project.
        #[arg(long)]
        brief: String,
        /// What this entry waits on: an entry number, or a record outside
        /// the cycle as brief:<id or path>, <cycle>/<n> or sketch:<id>.
        /// Repeatable.
        #[arg(long)]
        wait: Vec<String>,
        /// The letter of a sketch on the cycle this entry came from.
        /// Required, and repeatable.
        #[arg(long)]
        from: Vec<String>,
        /// Free text, for a gate that is not an entry.
        #[arg(long)]
        note: Option<String>,
    },
    /// Add waits to an entry: entry numbers of its cycle, or records outside
    /// it, as brief:<id or path>, <cycle>/<n> or sketch:<id>, each met when
    /// that record's work has landed. Every name is checked before anything
    /// is written; a wait already there is kept as it is. With `--remove`,
    /// take the named waits off instead.
    ///
    /// `--remove` is how an entry stops waiting on work it no longer depends
    /// on, such as an entry that was dropped: a dropped arc never meets a
    /// wait, so what waited on it stays waiting until the wait is taken off.
    /// It is refused, writing nothing, when the entry does not wait on a
    /// name, and its answer lists the waits the entry has.
    Wait {
        /// The cycle's id.
        id: String,
        /// The entry's number.
        n: u32,
        /// What it waits on, or with `--remove` stops waiting on. One or more.
        #[arg(required = true)]
        waits: Vec<String>,
        /// Take the named waits off the entry instead of adding them.
        #[arg(long)]
        remove: bool,
    },
    /// Add sketch letters to an entry already on record, and print the
    /// letters it comes from.
    ///
    /// It only adds: a letter already named stays where it is, and nothing
    /// is removed or renumbered. This is how an entry written before every
    /// entry had to name a sketch is repaired.
    AddFrom {
        /// The cycle's id.
        id: String,
        /// The entry's number.
        n: u32,
        /// The letter of a sketch on the cycle. Required, and repeatable.
        #[arg(long, required = true)]
        from: Vec<String>,
    },
    /// Add a sketch from the sketch store and print its letter.
    ///
    /// Refused when the sketch is not in the store. A sketch already on the
    /// cycle keeps the letter it has.
    ///
    /// `--brief` records the brief that wrote the sketch up, when that brief
    /// led to further briefs and has no arc of its own. A sketch that carries
    /// none takes it; one that carries a different brief refuses.
    AddSketch {
        /// The cycle's id.
        id: String,
        /// The sketch's id: eight hex characters.
        sketch: String,
        /// The brief that wrote the sketch up, relative to the project root
        /// or absolute inside the checkout.
        #[arg(long)]
        brief: Option<String>,
    },
    /// Propose that a sketch is a want of its own, and print the proposal.
    ///
    /// A sketch added to a cycle that already has one follows an earlier
    /// sketch. This states, with a reason in one sentence, that it should
    /// stand as a want of its own instead. It changes nothing about what the
    /// sketch follows: the user confirms or declines the proposal on the
    /// cycle, and no verb does either.
    ///
    /// Refused with no reason or one longer than a sentence, for a cycle's
    /// first sketch, for a sketch that is already a want of its own, and for
    /// one with a proposal waiting or declined.
    Propose {
        /// The cycle's id.
        id: String,
        /// The sketch's letter.
        letter: String,
        /// Why it is a want of its own, in one sentence.
        #[arg(long)]
        reason: String,
    },
    /// Tie entry `n` to the arc's current generation.
    ///
    /// Refused when the arc log has no such arc, or when the entry is already
    /// carried by another arc that is still open.
    Attach {
        /// The cycle's id.
        id: String,
        /// The entry's number.
        n: u32,
        /// The arc's name.
        arc: String,
    },
    /// Rename a cycle, keeping its id, and print its new name.
    ///
    /// A cycle is renamed only by hand, with the name the user gave. An
    /// empty name is refused.
    Rename {
        /// The cycle's id.
        id: String,
        /// The cycle's new name.
        #[arg(long)]
        name: String,
    },
    /// Set a cycle's emblem, and its tint, and print the emblem.
    ///
    /// The emblem is one of the hundred, by id; the tint is a series hue 1 to
    /// 8, or `none` for the ink, which is also what an absent `--tint` means.
    /// The choice marks the emblem rotation as a pick in the app does, and
    /// every surface redraws the cycle in it. An id not among the hundred, or
    /// a tint outside the eight hues, is refused.
    Emblem {
        /// The cycle's id.
        id: String,
        /// The emblem's id, such as `anchor` or `crane`.
        emblem: String,
        /// A series hue 1 to 8, or `none` for the ink.
        #[arg(long)]
        tint: Option<String>,
    },
    /// Print the cycle that holds a brief or a sketch in this checkout: its
    /// id and the entry number that holds the brief, or the letter of the
    /// sketch (the one named, or the one the brief wrote up). Nothing when
    /// no cycle holds it.
    ///
    /// Exits 0 either way. The most recently changed cycle is asked first,
    /// and within a cycle an entry answers before a sketch. The entry that
    /// answers is the earliest one holding the brief that no arc carries;
    /// when an arc, open or joined, carries every one of them, `from` lists
    /// the letters to add a new entry from instead.
    Find {
        /// The brief's path, relative to the project root or absolute
        /// inside the checkout.
        #[arg(
            long,
            required_unless_present_any = ["sketch", "arc"],
            conflicts_with_all = ["sketch", "arc"]
        )]
        brief: Option<String>,
        /// A sketch's id, as `tugtool sketch record` printed it.
        #[arg(long, conflicts_with = "arc")]
        sketch: Option<String>,
        /// An arc's name: the entry queued for it, or the one it carries.
        #[arg(long)]
        arc: Option<String>,
    },
    /// Put an opened arc on the entry that is its work, and print the cycle
    /// and entry: an entry queued under the arc's name, a free entry holding
    /// its brief, a new unlisted entry on the cycle the brief or sketch is
    /// on, or a new cycle. Prints `already` when the arc is already placed.
    ///
    /// Refused when the arc log has no such arc, or when an entry queued
    /// under the arc's name holds a different brief.
    Place {
        /// The arc's name.
        arc: String,
        /// The brief the arc opened on: its path, relative to the project
        /// root, or absolute for one in another project.
        #[arg(long)]
        brief: String,
        /// The sketch the arc came from.
        #[arg(long)]
        sketch: Option<String>,
        /// The name of a cycle to start, when no cycle holds the work.
        #[arg(long)]
        name: Option<String>,
    },
    /// Queue an arc for a brief: name the entry that will carry it, or add
    /// one, and print the cycle and entry.
    ///
    /// One unsettled entry per arc name: queuing a name already queued is
    /// refused. The cycle is the one holding the brief unless `--cycle`
    /// names it.
    Queue {
        /// The arc's name.
        arc: String,
        /// The brief the arc will run: its path, relative to the project
        /// root, or absolute for one in another project.
        #[arg(long)]
        brief: String,
        /// The cycle's id.
        #[arg(long)]
        cycle: Option<String>,
        /// A short label for the queued arc.
        #[arg(long)]
        label: Option<String>,
        /// What the arc waits on: an entry number, or a record outside the
        /// cycle as brief:<id or path>, <cycle>/<n> or sketch:<id>.
        /// Repeatable.
        #[arg(long)]
        wait: Vec<String>,
        /// A queued or carried arc this one waits on, by name.
        #[arg(long)]
        after: Option<String>,
        /// The letter of a sketch the entry comes from. Repeatable.
        #[arg(long)]
        from: Vec<String>,
        /// The turn of the calling session that stated the arc.
        #[arg(long)]
        turn: Option<u32>,
    },
    /// Check an arc statement before it is written, and write nothing.
    ///
    /// Reads the `tugarcs` spec from a file, or from stdin for `-`; a whole
    /// fenced block is read as its body. A clean spec prints `ok: <n> arcs`,
    /// then one `warning: <text>` line per repair or missing brief, and exits
    /// 0. A spec that cannot be read prints `not a valid arc statement:
    /// <path>: <reason>` and exits 2.
    Statement {
        /// The spec's file, or `-` for stdin.
        source: String,
    },
    /// Ask the cycle keeper to tend a cycle of this checkout.
    ///
    /// Appends one `cycle.keep` line to the work log, which wakes the keeper
    /// even when everything it has seen is settled. The note is what the
    /// user said, such as a correction of something the keeper did. A
    /// closed cycle is refused: the keeper leaves finished work alone. It
    /// writes no record and runs no model turn itself.
    Keep {
        /// The cycle's id.
        id: String,
        /// What the user said, for the keeper to read as evidence.
        #[arg(long)]
        note: Option<String>,
    },
    /// List this checkout's statement records: per session, the turn that
    /// stated its latest list and each arc's cycle and entry, or `held`
    /// when the arc is on no cycle yet.
    Stated,
    /// Mark an entry or a sketch as dropped: one that will never run.
    ///
    /// Nothing is removed or renumbered, and the item reads `dropped`. An
    /// entry whose arc is running or has joined is refused: a running arc is
    /// ended by discarding it, and a joined one is already settled. A sketch
    /// an entry came from is refused too; drop the entry. Running the
    /// entry's brief after all clears the mark.
    ///
    /// With `--all`, drop everything left on the cycle: every entry that
    /// has not started and every sketch nothing came from, each printed.
    /// Run it when the user says a cycle is done. It is the closing gesture:
    /// with everything left dropped the cycle is finished, and the same
    /// write moves it to Completed, so it reads closed with nothing more to
    /// do; it reopens when work is added. A
    /// cycle with an arc running is refused, naming the arc, and nothing is
    /// written: that arc ends by its own join or discard. Nothing undoes a
    /// drop; a cycle that should come back whole is shelved instead, with
    /// `cycle shelve`.
    Drop {
        /// The cycle's id.
        id: String,
        /// The entry's number, or the sketch's letter.
        #[arg(required_unless_present = "all", conflicts_with = "all")]
        item: Option<String>,
        /// Drop every entry that has not started and every pending sketch.
        #[arg(long)]
        all: bool,
    },
    /// Shelve a cycle: set it aside whole, because its work can wait.
    ///
    /// Nothing is dropped: every entry and sketch stays as it was, and the
    /// cycle is left out of view until it is unshelved. `cycle unshelve`
    /// brings it back by hand; queueing an arc on it, adding an entry or a
    /// sketch to it, or opening an arc on one of its entries brings it back
    /// in the same write. A cycle with an arc running is refused, naming
    /// the arc: running work belongs in view.
    Shelve {
        /// The cycle's id.
        id: String,
    },
    /// Unshelve a cycle: bring it back into view, exactly as it was.
    Unshelve {
        /// The cycle's id.
        id: String,
    },
    /// Move a finished cycle to Completed: the user's act of filing work
    /// that is done.
    ///
    /// A cycle whose every entry has landed or been dropped is finished, and
    /// stays with the open cycles until it is moved. Run this only when the
    /// user asks for the cycle to be moved: it is the user's gesture, never
    /// a session's tidy-up. Refused, naming why, while anything on the cycle
    /// is still running, waiting, a stub or pending. Work added afterwards
    /// opens the cycle again, and once that work lands it waits to be moved
    /// again.
    Complete {
        /// The cycle's id.
        id: String,
    },
    /// Move a cycle back from Completed: clear the move, so a finished cycle
    /// returns to the open cycles. Never refused.
    Uncomplete {
        /// The cycle's id.
        id: String,
    },
    /// Set a group on entries of a cycle, or clear it: a short label that
    /// sorts entries among their neighbours, such as the stage of a roadmap
    /// each belongs to.
    ///
    /// Prints each entry whose group changed. Refused for an entry the
    /// cycle does not have, and for a group that is empty, runs over a line,
    /// or is longer than 48 characters. Nothing reads an entry to guess its
    /// group.
    Group {
        /// The cycle's id.
        id: String,
        /// The entries, by number.
        #[arg(required = true)]
        entries: Vec<u32>,
        /// The group to set.
        #[arg(long, required_unless_present = "clear", conflicts_with = "clear")]
        label: Option<String>,
        /// Clear the entries' group instead.
        #[arg(long)]
        clear: bool,
    },
    /// List this checkout's open cycles that are not shelved, the most
    /// recently changed first, each with how many of its entries have
    /// landed.
    ///
    /// A cycle is closed when it has an entry, every entry has landed or
    /// been dropped, and every sketch has an entry or was dropped. Closed
    /// and shelved cycles are left out unless `--all` is passed, which
    /// marks each `closed` or `shelved`.
    List {
        /// List closed and shelved cycles too.
        #[arg(long)]
        all: bool,
    },
    /// Print a cycle with every entry's state.
    ///
    /// Read-only. Scans every checkout's cycles on this machine, so it needs
    /// no repository. Exits 3 when the id is not on this machine.
    Show {
        /// The cycle's id: eight hex characters.
        id: String,
    },
    /// List every cycle on this machine that breaks the chain: an entry
    /// with no brief or no sketch, a letter the cycle does not have, a sketch
    /// gone from the store, an arc carried by more than one entry, or a
    /// sketch after a cycle's first that follows no sketch and was never
    /// confirmed as a want of its own. Beside them, every live arc no entry
    /// carries, in each checkout that keeps cycles: an arc the door opened
    /// and never attached. And every brief recorded under an arc worktree's
    /// path, with the path it should have, the record already holding that
    /// path when one does, and the command that repairs it.
    ///
    /// Read-only unless `--repair` is given, and needs no repository. Exits
    /// 0 when every record is whole, every live arc is on a cycle and no
    /// brief is recorded under a worktree, and 1 otherwise.
    Check {
        /// Make each sketch that stands alone unconfirmed a follower of the
        /// most recent want before it, then check. The sketch keeps its
        /// letter.
        #[arg(long)]
        repair: bool,
    },
}

#[derive(Subcommand)]
pub enum SessionCommands {
    /// Rotate this card onto a fresh claude session, at this turn's end.
    ///
    /// The rotation is recorded and this returns; the card rotates when the
    /// turn you are in ends. It cannot happen sooner: a rotation retires the
    /// claude session it runs on, so performing one now would kill the model
    /// that asked for it. Run outside a turn, it lands at the end of the
    /// session's next one.
    ///
    /// The card, its transcript, its durable ink, and its callsign all stay
    /// where they are — a rotation seats a new session under the same card. The
    /// retiring session's context does not carry across; that is `/compact`'s
    /// job, not this one's.
    ///
    /// With `--model` omitted, a `--stage` of `devise`, `review`, or
    /// `implement` resolves the model the project declared for that stage in
    /// `[tugtool.arc]`; any other label means the account default. A rotation
    /// onto a named model hands the card back to your own model one turn later.
    Rotate {
        /// What the fresh session opens on. Required unless `--cancel`.
        #[arg(long)]
        prompt: Option<String>,
        /// The stage label the transcript's divider renders (default: `rotate`).
        #[arg(long)]
        stage: Option<String>,
        /// The model selector to seat the fresh session on.
        #[arg(long)]
        model: Option<String>,
        /// The reasoning effort to seat it at.
        #[arg(long)]
        effort: Option<String>,
        /// Project dir (default: cwd) — where the stage models are declared.
        #[arg(long)]
        project: Option<PathBuf>,
        /// Withdraw this session's pending rotation. Takes no other flags.
        #[arg(long)]
        cancel: bool,
    },

    /// Say where a session reference points, on this machine.
    ///
    /// A reference is a session uuid, its 8-character short id, a callsign
    /// (`curly-apple`), or `<project>:<callsign>` (the older
    /// `<project>/<callsign>` reads the same). The answer is one line:
    /// `here` for a session this app instance holds, `elsewhere` for one
    /// another instance on this machine holds (or one whose transcript is
    /// simply on disk), and `absent` for a reference nothing here answers
    /// to — which most often means it was minted on another machine.
    ///
    /// Exits 0 for here and elsewhere, 3 for absent, 1 for an error.
    Find {
        /// The reference to place.
        reference: String,
    },

    /// Print a session's transcript as markdown — the model's way to read
    /// a session other than the one it is running in.
    ///
    /// Read-only in every sense: it opens nothing for writing, resumes
    /// nothing, and works the same for a session this instance holds and
    /// one it does not. Exits 3 when the reference is absent.
    Show {
        /// The reference to read, in `find`'s grammar.
        reference: String,
        /// Keep only the last N turns.
        #[arg(long)]
        last: Option<usize>,
        /// Keep turn K alone (1-based, numbered over the whole transcript).
        #[arg(long)]
        turn: Option<usize>,
        /// Keep turns containing this text (case-insensitive substring).
        #[arg(long)]
        grep: Option<String>,
    },

    /// Write one machine-wide session-index row. Fixtures only.
    ///
    /// Hidden because it is not a verb anybody should reach for: tugcast
    /// owns the index, and this exists so a test can seed a row that looks
    /// like another instance's. It writes and reads nothing back.
    #[command(hide = true)]
    IndexPut {
        #[arg(long)]
        uuid: String,
        #[arg(long)]
        callsign: Option<String>,
        #[arg(long)]
        project_dir: String,
        #[arg(long)]
        instance: Option<String>,
        #[arg(long)]
        title: Option<String>,
    },
}

#[derive(Subcommand)]
pub enum ApptestCommands {
    /// Record one run, read as JSON on stdin.
    ///
    /// The payload carries the run's bounds, its root, the `HEAD` it ran
    /// against, how it was selected, and one entry per file. The base
    /// checkout every history query keys on is resolved here from the run
    /// root, so that rule lives in exactly one language.
    Record,
    /// Answer each named file's history for the run root's base checkout.
    ///
    /// One of `last-green`, `red-streak`, or `no-history` per file. `SKIP`
    /// and `STALLED` rows (and the old `WEDGED`) are excluded — a file the
    /// runner skipped, or stopped because the app stopped answering, says
    /// nothing about whether it works.
    History {
        /// The root the run executed in (default: cwd). Resolved to its base
        /// checkout, so an arc worktree and its checkout share one history.
        #[arg(long)]
        root: Option<PathBuf>,
        /// Test files to answer for, as the report names them.
        #[arg(required = true, num_args = 1..)]
        files: Vec<String>,
        /// Print a summary line and a `TUG-CHART:` line instead of the
        /// JSON: a `dots` chart with a row per file, its newest runs oldest
        /// left, green for `PASS` and red for a failure. Not with `--json`.
        #[arg(long)]
        chart: bool,
    },
    /// Record or read which functions each test file executed.
    ///
    /// One map per test file per base checkout, written by an instrumented
    /// app-test run and read by the selector to rank candidates.
    Reach {
        #[command(subcommand)]
        command: ReachCommands,
    },
}

#[derive(Subcommand)]
pub enum ReachCommands {
    /// Store each file's map, read as JSON on stdin; a later record for the
    /// same file replaces the earlier one.
    Record,
    /// Print the stored map for each named file that has one.
    Show {
        /// The root the run executed in (default: cwd). Resolved to its base
        /// checkout, so an arc worktree and its checkout share one map.
        #[arg(long)]
        root: Option<PathBuf>,
        /// Test files to answer for, as the report names them.
        #[arg(required = true, num_args = 1..)]
        files: Vec<String>,
    },
}

#[derive(Subcommand)]
pub enum ChartCommands {
    /// Render one source — a `tugchart` spec, a `tugdiagram` spec or a
    /// `tugdraw` program — to an SVG that stands on its own: text is
    /// measured with the faces the deck serves, and one `<style>` resolves
    /// the figure's colour and type classes to the named theme, so the file
    /// reads the same in any viewer.
    Render {
        /// The source file, or `-` for stdin.
        spec: String,
        /// Where to write the SVG.
        #[arg(long)]
        out: PathBuf,
        /// The deck theme whose palette colours the figure.
        #[arg(long, default_value = "ironclad")]
        theme: String,
        /// The width available, in px; the spec's or the form's when omitted.
        #[arg(long)]
        width: Option<f64>,
    },
    /// List the recipes: each one's name, form, question and arguments.
    List,
    /// List the forms a figure can take, charts and diagrams both: what each
    /// one shows, the everyday words that ask for it, and a request that
    /// draws one.
    Forms {
        /// Only the charts, or only the diagrams.
        #[arg(long, value_parser = ["chart", "diagram"])]
        kind: Option<String>,
    },
    /// One recipe and its arguments. The catalog parses them, so a recipe's
    /// flags and its `--help` have one source.
    #[command(external_subcommand)]
    Recipe(Vec<OsString>),
}

#[derive(Subcommand)]
pub enum FolioCommands {
    /// Render a `tugfolio` sheet to `<stem>.svg` and `<stem>.png`. Every
    /// word is outlined and every picture carried in the file, so the SVG
    /// needs no font or file beside it, and the PNG is rasterised from the
    /// same bytes. A picture's path is read relative to the sheet's file.
    Render {
        /// The sheet file.
        sheet: String,
        /// Where to write: the SVG and the PNG take this path's stem.
        #[arg(long)]
        out: PathBuf,
        /// The PNG's size as a multiple of the sheet's px; 1 draws the
        /// sheet's own 3600 × 2100.
        #[arg(long, default_value_t = 1.0)]
        scale: f64,
    },
}

#[derive(Subcommand)]
pub enum TestCommands {
    /// Record one suite run from its junit document.
    ///
    /// The run is keyed under the project root of `--root` (default: cwd) and
    /// that root's base checkout, so a run recorded from a subdirectory or an
    /// arc worktree answers a read made at the checkout's root. A document
    /// that is missing or unreadable still records the run, marked as having
    /// no per-test record.
    Record {
        /// The suite's name, e.g. `tugdeck` or `rust`.
        #[arg(long)]
        suite: String,
        /// The junit document the run wrote.
        #[arg(long)]
        junit: PathBuf,
        /// Where the run happened (default: cwd).
        #[arg(long)]
        root: Option<PathBuf>,
        /// The command's exit status (default: 0).
        #[arg(long, default_value_t = 0)]
        exit_code: i64,
        /// When the run started, in epoch seconds (default: now).
        #[arg(long)]
        started_at: Option<i64>,
        /// The command that ran, as text.
        #[arg(long)]
        command: Option<String>,
    },
    /// Run a test command, copying its output through, and record the run.
    ///
    /// The command's stdout and stderr pass through as they arrive and its
    /// exit status is this verb's. Progress is followed from the runner's
    /// output as it arrives, and at exit the run is recorded — from its junit
    /// document, or from the tally the wrapper counted — so `test last
    /// --failures` names a red run's failures whatever happened to its
    /// output.
    ///
    /// For a runner tugtool has no parser for: `--kind tap` reads TAP on
    /// stdout; `--kind junit --junit <path>` follows nothing live and records
    /// the document the command writes; `--kind lines --item <regex>` reads
    /// one item per line, from the regex's `name` and `status` groups, with
    /// `--total <regex>`'s `total` group (or one on the item line) as the
    /// count up front.
    Run {
        /// The suite's name in the ledger, e.g. `tugdeck` or `rust`.
        #[arg(long)]
        suite: String,
        /// Which runner the command is.
        #[arg(long, value_enum)]
        kind: crate::test_run::RunKind,
        /// The junit document the command writes. Bun and pytest are pointed
        /// at a temporary one when none is named; a run of any other kind
        /// with none is recorded from the tally the wrapper counts off its
        /// output. `--kind junit` requires it.
        #[arg(long)]
        junit: Option<PathBuf>,
        /// The label progress is shown under.
        #[arg(long)]
        label: Option<String>,
        /// Text the running command contains, for matching progress to it.
        #[arg(long = "needle")]
        needles: Vec<String>,
        /// `--kind lines`: the regex an item's line matches, with `name` and
        /// `status` groups. The status words read are:
        /// pass: pass passed ok ✓ ✔ success succeeded xfail;
        /// fail: fail failed failure ✗ ✘ × 'not ok' xpass ***failed
        /// ***timeout ***exception; error: error err errored exception;
        /// skipped: skip skipped pending ignored todo 'not run' ↓. A line
        /// whose status is none of these is not an item.
        #[arg(long)]
        item: Option<String>,
        /// `--kind lines`: the regex whose `total` group says how many items
        /// the run will hold.
        #[arg(long)]
        total: Option<String>,
        /// `--kind lines`: which stream the item lines are on.
        #[arg(long, value_enum, default_value_t = crate::run_parsers::Stream::Both)]
        stream: crate::run_parsers::Stream,
        /// What the run counts (`test`, `file`, `check`); `test` when left off.
        #[arg(long)]
        unit: Option<String>,
        /// How many cores the command uses when nothing holds it back. Burse
        /// is asked for that many before the command starts, and the command
        /// reads what it may use from `BURSE_CORES`. Left off, a runner
        /// tugtool knows asks as `tugtool report runners` says, a declared
        /// row asks for the `cores` it names, and any other command is
        /// started with nothing asked. With no burse on this Mac the command
        /// starts as it would have.
        #[arg(long, value_parser = clap::value_parser!(u32).range(1..))]
        cores: Option<u32>,
        /// The command to run.
        #[arg(last = true, required = true, allow_hyphen_values = true)]
        command: Vec<String>,
    },
    /// The latest recorded run of each suite, and the failures it named.
    ///
    /// With `--call <id>`, every run recorded under that Bash call instead,
    /// in the order they ran: a `tugtool arc verify` records each check it
    /// wraps under its own call id, so one tailed verify is read back whole.
    ///
    /// Always exits 0: it is a reader, and "nothing recorded" is an answer.
    Last {
        /// Print only the failing tests, across suites.
        #[arg(long)]
        failures: bool,
        /// Only this suite.
        #[arg(long)]
        suite: Option<String>,
        /// Every run recorded under this Bash call (its `TUG_TOOL_USE_ID`),
        /// oldest first. A call id is unique on its own, so `--root` does not
        /// narrow it.
        #[arg(long)]
        call: Option<String>,
        /// The checkout to read for (default: cwd), resolved the same way a
        /// run's root is.
        #[arg(long)]
        root: Option<PathBuf>,
        /// Print a summary line and a `TUG-CHART:` line charting each
        /// suite's wall time over its newest runs. Not with `--json`.
        #[arg(long)]
        chart: bool,
    },
}

/// Clap-facing mirror of {@link JoinStrategy}.
#[derive(Copy, Clone, Debug, ValueEnum)]
pub enum CliStrategy {
    Squash,
    Merge,
    Rebase,
}

impl From<CliStrategy> for JoinStrategy {
    fn from(s: CliStrategy) -> Self {
        match s {
            CliStrategy::Squash => JoinStrategy::Squash,
            CliStrategy::Merge => JoinStrategy::Merge,
            CliStrategy::Rebase => JoinStrategy::Rebase,
        }
    }
}

/// What became of a brief, as `brief settle` takes it.
#[derive(Copy, Clone, Debug, ValueEnum)]
pub enum BriefOutcomeArg {
    Open,
    Done,
    Wontfix,
    Replaced,
}

impl From<BriefOutcomeArg> for tugarc_core::brief::Outcome {
    fn from(arg: BriefOutcomeArg) -> Self {
        match arg {
            BriefOutcomeArg::Open => Self::Open,
            BriefOutcomeArg::Done => Self::Done,
            BriefOutcomeArg::Wontfix => Self::Wontfix,
            BriefOutcomeArg::Replaced => Self::Replaced,
        }
    }
}

#[derive(Subcommand)]
pub enum BriefCommands {
    /// Print the directory a brief is written to.
    ///
    /// The project's own `briefs/` unless the Briefs Directory setting names
    /// another; a setting that cannot be read is a default, never a refusal.
    Dir {
        /// Create the directory if it does not exist.
        #[arg(long)]
        ensure: bool,
    },
    /// Record the brief at a path: give it a record id, write the id line at
    /// the top of the file when it has none, and print the id.
    ///
    /// With `--sketch` or `--from-brief` the brief is also put on its cycle
    /// as listed work, starting one when no cycle holds the sketch. Refused
    /// when there is no file at the path.
    ///
    /// A brief in another project is named by its absolute path. It is
    /// recorded in that project, and the entry on this project's cycle names
    /// the project its arc runs in.
    Record {
        /// The brief's path, relative to the project root, or absolute for
        /// one in another project.
        path: String,
        /// A sketch the brief came from, by id. Repeatable.
        #[arg(long)]
        sketch: Vec<String>,
        /// The brief this one followed, when it came from a brief rather
        /// than a sketch.
        #[arg(long)]
        from_brief: Option<String>,
        /// The cycle's id, when the caller knows it.
        #[arg(long)]
        cycle: Option<String>,
        /// The name of a cycle to start, when no cycle holds the work.
        #[arg(long)]
        name: Option<String>,
        /// What the brief's entry waits on: an entry number, or a record
        /// outside the cycle as brief:<id or path>, <cycle>/<n> or
        /// sketch:<id>. Repeatable.
        #[arg(long)]
        wait: Vec<String>,
        /// Free text, for a gate that is not an entry.
        #[arg(long)]
        note: Option<String>,
        /// Propose that the sketch this brief came from is a want of its
        /// own, not a follower of an earlier sketch: the reason, in one
        /// sentence. The user confirms or declines it on the cycle. Refused
        /// for a cycle's first sketch and for a sketch already proposed.
        #[arg(long, value_name = "REASON")]
        propose: Option<String>,
        /// The stub, by entry number, this brief is written for: the
        /// entry takes the brief and becomes an ordinary one. Name the cycle
        /// with `--cycle`, or the brief that promised the work with
        /// `--from-brief`.
        #[arg(long, value_name = "N")]
        entry: Option<u32>,
    },
    /// Print a brief's record — its path, title, the sketches it came from,
    /// and every commit that changed it — and where it sits on cycles.
    ///
    /// Takes the record's id, which is read from any checkout on this
    /// machine, or a path, absolute for a brief in another project. Exits 3
    /// when no record answers.
    Show {
        /// The brief's id (eight hex characters) or its path.
        brief: String,
    },
    /// List the briefs in this checkout that match: the one at a path, the
    /// ones a sketch led to, or the ones a session wrote. Nothing when none
    /// match.
    Find {
        /// The brief's path, followed through a rename.
        #[arg(long, conflicts_with_all = ["sketch", "session"])]
        path: Option<String>,
        /// A sketch the brief came from, by id.
        #[arg(long, conflicts_with = "session")]
        sketch: Option<String>,
        /// The session that wrote the brief.
        #[arg(long)]
        session: Option<String>,
    },
    /// List every brief in this checkout, the most recently changed first,
    /// with how each stands and what its Exit says it spawns.
    ///
    /// With `--unrecorded`, list instead every brief file in the briefs
    /// directory that has no record. Adopt one with `brief record`, then
    /// `brief settle` it when it is finished: there is no bulk adopt, since
    /// what became of each brief is a judgment.
    List {
        /// List the brief files that have no record.
        #[arg(long)]
        unrecorded: bool,
    },
    /// Record work a brief promised and no brief of its own carries yet,
    /// each piece as a stub on the brief's cycle.
    ///
    /// A stub is an entry with no brief yet: it holds its cycle open, never reads
    /// ready, and is counted beside the cycle's scoped work rather than in
    /// it. `/brief <cycle>/<n>` takes one up, and `brief record <path>
    /// --entry <n>` fills it when its brief is written. Drop one with `cycle
    /// drop`. Work already recorded is that stub again. Nothing reads the
    /// brief to guess what it promised, or how to group it: name each piece.
    Stub {
        /// The brief that promised the work: its id or its path.
        brief: String,
        /// Each piece of work, in a few words, as separate arguments.
        #[arg(required = true)]
        pieces: Vec<String>,
        /// The cycle's id, when more than one holds the brief.
        #[arg(long)]
        cycle: Option<String>,
        /// A short label grouping these entries, such as the stage of a
        /// roadmap they belong to: one line, at most 48 characters.
        #[arg(long)]
        group: Option<String>,
    },
    /// Take up a stub: mark it as being briefed by this session,
    /// and print the work it holds and the brief that promised it.
    ///
    /// `/brief <cycle>/<n>` runs this first. A surface showing the cycle says
    /// the entry is being briefed, and offers no second Brief, while the
    /// session that took it up is live. Taking it up from another session
    /// moves the mark there. Refused for an entry that is not a stub; the
    /// mark goes when `brief record --entry` fills the entry.
    Take {
        /// The entry's address: `<cycle>/<n>`.
        address: String,
        /// The session taking it up; defaults to `$TUG_SESSION_ID`.
        #[arg(long)]
        session: Option<String>,
    },
    /// Say what became of a brief: open, done, wontfix, or replaced by an
    /// arc or another brief.
    ///
    /// The outcome is stored, because only the user knows it. A brief with
    /// no outcome reads done once a joined arc carried it and nothing
    /// holding it is still to land, and open otherwise; settling it `open`
    /// takes a settlement back.
    Settle {
        /// The brief's id (eight hex characters) or its path.
        brief: String,
        /// What became of it.
        #[arg(value_enum)]
        outcome: BriefOutcomeArg,
        /// What replaced it, for `replaced`: a brief by id or path, or an
        /// arc by name.
        #[arg(long = "by", value_name = "ARC_OR_BRIEF")]
        replaced_by: Option<String>,
    },
    /// Fold one brief record into another: two records of one brief, one
    /// made under an arc worktree's path before such a path was read in its
    /// own tree.
    ///
    /// Every cycle entry, cycle sketch and taken-off mark linking the stray
    /// is relinked to the kept record on the cycle it is on, and the kept record gains the
    /// stray's sketches, paths and versions it lacks. The stray is retired,
    /// not deleted: its id still answers, with the kept record. Refused
    /// unless both are in one checkout and the stray's path, read in its own
    /// tree, is the kept record's path. Running it again finishes a merge
    /// that was cut short.
    Merge {
        /// The record to fold away, by id.
        stray: String,
        /// The record to keep, by id.
        keep: String,
        /// Merge two records of one checkout whose paths do not match.
        #[arg(long)]
        force: bool,
    },
    /// Give a brief record the path it should have, keeping its id: the
    /// repair for a record made under an arc worktree's path when no other
    /// record holds the path it has in its own tree.
    ///
    /// The record keeps its versions, its sketches and every cycle link;
    /// each entry and cycle sketch linking it shows the new path. Refused
    /// when another record already holds the path (merge them instead), and
    /// when the path is not the record's path read in its own tree.
    Rename {
        /// The record, by id.
        id: String,
        /// The path it should have, relative to the project root.
        path: String,
        /// Rename it to a path other than its own path read in its tree.
        #[arg(long)]
        force: bool,
    },
}

#[derive(Subcommand)]
pub enum PlanCommands {
    /// Check a plan document against the devise skeleton.
    ///
    /// Exit 0 clean or warnings-only, 1 on any error diagnostic, 2 when the
    /// file cannot be read or is not a plan document. The path is explicit —
    /// there is no search cascade.
    Lint {
        /// Path to the plan document.
        path: String,
    },

    /// Report what a plan's Review Record says about the content on disk now.
    ///
    /// A readout, not a gate: exit 0 whatever the verdict, 2 only when the file
    /// cannot be read or is not a plan document. The verdict rides in the
    /// `review` field — `reviewed`, `stale`, or `never-reviewed`.
    Status {
        /// Path to the plan document.
        path: String,
    },

    /// Write the plan's content stamp into its newest Review Record round.
    ///
    /// The stamp is computed, never authored: a model cannot compute SHA-256,
    /// so any hash it types is fabricated. Run this as the *last* edit of a
    /// review — anything written afterwards invalidates it. Exit 1 when there
    /// is no round to stamp or the newest round already carries one.
    Stamp {
        /// Path to the plan document.
        path: String,
    },
}

#[derive(Subcommand)]
pub enum DraftCommands {
    /// Write (or partially update) the maintained draft for an owner.
    ///
    /// A skill-authored draft is an authored draft: rows written here always
    /// carry `edited=1`, so the draft engine never clobbers them.
    ///
    /// The draft lands in the machine-global changes ledger, so any live
    /// instance serves the write identically; `--instance`/`--port` are an
    /// override, never a requirement.
    Set {
        /// Owner: `session` (the calling session, resolved to its
        /// live segment), `session:<id>`, `arc:<name>`, or `unattributed`.
        /// Default: the arc whose worktree holds the project, else the
        /// calling session.
        #[arg(long)]
        owner: Option<String>,
        /// Project dir (default: cwd); canonicalized on write.
        #[arg(long)]
        project: Option<PathBuf>,
        /// The draft commit message (subject, optional body).
        #[arg(long)]
        message: Option<String>,
        /// Paths elected into the landing beyond the default rule.
        #[arg(long, num_args = 1..)]
        include: Vec<String>,
        /// Paths excluded from the landing against the default rule.
        #[arg(long, num_args = 1..)]
        exclude: Vec<String>,
        /// Tugcast server port (overrides --instance and CLI discovery).
        #[arg(long)]
        port: Option<u16>,
        /// Target a specific instance by ID (resolves to its
        /// registered port via $TMPDIR/tug-instances.json).
        #[arg(long)]
        instance: Option<String>,
    },
    /// Print the maintained draft for an owner.
    Show {
        /// Owner: `session` (the calling session, resolved to its
        /// live segment), `session:<id>`, `arc:<name>`, or `unattributed`.
        /// Default: the arc whose worktree holds the project, else the
        /// calling session.
        #[arg(long)]
        owner: Option<String>,
        /// Project dir (default: cwd).
        #[arg(long)]
        project: Option<PathBuf>,
    },
    /// Delete the maintained draft for an owner.
    Clear {
        /// Owner: `session` (the calling session, resolved to its
        /// live segment), `session:<id>`, `arc:<name>`, or `unattributed`.
        /// Default: the arc whose worktree holds the project, else the
        /// calling session.
        #[arg(long)]
        owner: Option<String>,
        /// Project dir (default: cwd).
        #[arg(long)]
        project: Option<PathBuf>,
        /// Tugcast server port (overrides --instance and CLI discovery).
        #[arg(long)]
        port: Option<u16>,
        /// Target a specific instance by ID (resolves to its
        /// registered port via $TMPDIR/tug-instances.json).
        #[arg(long)]
        instance: Option<String>,
    },
}

#[derive(Subcommand)]
pub enum ArcCommands {
    /// Create a new arc (branch + worktree, hydrated via the post_create hook).
    Create {
        /// Arc name (lowercase letters, digits, hyphens; 2+ chars).
        name: String,
        /// Description of the work.
        #[arg(long)]
        description: Option<String>,
        /// Move the base checkout's uncommitted work into the new worktree,
        /// leaving it uncommitted there — for when work already under way on
        /// the base turns out to belong to this arc. Content is carried, not
        /// index state: a staged edit arrives unstaged. Without this flag the
        /// base is reported and left exactly as it is.
        #[arg(long)]
        carry: bool,
        /// Branch the arc forks from and lands back onto. Defaults to the
        /// repository's default branch; name it explicitly when the checkout
        /// is parked somewhere else and the arc belongs to *that* branch.
        /// Ignored when the arc already exists — a base is set at birth.
        #[arg(long)]
        base: Option<String>,
    },
    /// Commit the arc's worktree (if dirty) and append an arc log line.
    ///
    /// Reads round metadata (instruction/summary) from stdin as JSON.
    Commit {
        /// Arc name.
        name: String,
        /// Git commit message (the conventional-commit subject).
        #[arg(long)]
        message: String,
    },
    /// Join an arc into its base branch, then tear down ([P14]).
    Join {
        /// Arc name.
        name: String,
        /// Custom commit message (default: the maintained draft, else the
        /// arc's description).
        #[arg(long)]
        message: Option<String>,
        /// Integration strategy.
        #[arg(long, value_enum, default_value_t = CliStrategy::Squash)]
        strategy: CliStrategy,
        /// Report conflicts in-memory (git merge-tree) without touching anything.
        #[arg(long)]
        preview: bool,
        /// Resume an interrupted join's teardown from the journal.
        #[arg(long = "continue")]
        continue_join: bool,
        /// Land a Wheel arc its audit does not cover — a stale audit, or none
        /// yet. Without it the join refuses such an arc, as the card's press
        /// does; a hand arc needs no flag.
        #[arg(long)]
        unaudited: bool,
        /// Retired. The join no longer resolves conflicts: a conflicted arc is
        /// replayed onto its base and resolved by its audit, on its card. Kept
        /// so the old spelling lands on a sentence rather than on clap's error.
        #[arg(long, hide = true)]
        resolve: bool,
        /// Retired, and accepted as a no-op: there is no resolve lease left to
        /// break.
        #[arg(long = "break-lease", hide = true)]
        break_lease: bool,
    },
    /// Move an arc's rounds onto its base branch's current tip.
    ///
    /// Replays each round in memory and, when every one is clean, moves the
    /// branch under its live worktree — refusing rather than clobbering if the
    /// worktree is dirty, a join is in flight, or a round landed meanwhile. On a
    /// branch that already descends from the base tip it makes no motion and
    /// only repairs the record, which is how an agent finishes a rebase it did
    /// by hand.
    ///
    /// On a conflict it leaves the rebase stopped in the arc's worktree and
    /// names the paths to resolve, with every path the shared resolution cache
    /// recalled listed apart, to be checked. Resolve them, `git add` them,
    /// and run `--continue`; `--abort` puts the arc back where it was.
    Replay {
        /// Arc name.
        name: String,
        /// Finish a stopped replay once its paths are resolved.
        #[arg(long = "continue", conflicts_with = "abort")]
        cont: bool,
        /// Abandon a stopped replay and put the arc back where it was.
        #[arg(long)]
        abort: bool,
    },
    /// Clear the base-side work that is blocking this arc's join.
    ///
    /// Base copies the arc already carries byte for byte are dropped —
    /// nothing is lost, because those bytes are on the arc's branch. The user's
    /// own divergent edits are committed onto the base as one commit of their
    /// own, so a collision with the arc's work becomes an ordinary join
    /// conflict that the arc's replay meets. An edit another live session
    /// holds is refused by name and nothing moves.
    ///
    /// It clears the block and stops; joining stays a separate gesture.
    /// `tugtool arc undo` reverses the commit and leaves the same content
    /// uncommitted.
    ResolveBase {
        /// Arc name.
        name: String,
    },
    /// Verify the fit: check the tree a join would land against the surfaces
    /// this project declares.
    ///
    /// Resolves every path the arc would land to the surface claiming the
    /// longest matching prefix, refuses — naming the paths, before running a
    /// single check — when one resolves to no surface, then runs what the
    /// matched surfaces declare from the worktree root. A green run records
    /// the head it verified and the base it verified onto; it gates nothing.
    ///
    /// A surface every one of whose checks is green in the test record over
    /// the same command and the same bytes of its declared `inputs`, from the
    /// last day, is not run again: the report names the record it relied on.
    Verify {
        /// Arc name.
        name: String,
        /// Verify from this commit instead of `merge-base(<base>, <branch>)`.
        #[arg(long)]
        base: Option<String>,
        /// Verify up to this commit instead of the arc branch's tip.
        #[arg(long)]
        head: Option<String>,
        /// Run every check, relying on nothing recorded. What runs is still
        /// recorded.
        #[arg(long)]
        fresh: bool,
    },
    /// Discard an arc: delete its worktree + branch without merging.
    Discard {
        /// Arc name.
        name: String,
        /// Retired, and accepted as a no-op: there is no resolve lease left to
        /// break.
        #[arg(long = "break-lease", hide = true)]
        break_lease: bool,
    },
    /// Delete an arc's documents — `.tug/arcs/<name>/` — and nothing else.
    ///
    /// Not a discard: this touches no branch, no worktree, and no arc-log
    /// record. It is the verb for the paperwork a discard deliberately keeps
    /// ([P11]) and for a door abandoned before it cut a branch — the cases
    /// `arc discard` refuses, because it is about an arc's git state and those
    /// names have none.
    ///
    /// **The documents are archived before they are deleted.** `.tug/` is
    /// excluded from git, so the archive beside the arc log keeps the only
    /// copy, and `tugtool arc show <name> --document <kind>` reads it back. An
    /// archive that fails deletes nothing. An arc that still has a branch or a
    /// worktree is refused by name.
    DeleteDocuments {
        /// Arc name.
        name: String,
    },
    /// Reverse the most recent join, replay, or discard.
    ///
    /// Every reversal is a compare-and-swap: it verifies the world still
    /// matches what the operation left, and refuses by name rather than forcing
    /// if anything landed since. Restores git state only — a restored arc
    /// reads as unbound until a session binds it again.
    Undo {
        /// Arc name; without one, the newest operation on any arc.
        name: Option<String>,
        /// Print the operation log and exit, changing nothing.
        #[arg(long)]
        list: bool,
    },
    /// Re-apply the operation the most recent undo reversed.
    ///
    /// Undo's partner, with the same compare-and-swap discipline: it verifies
    /// the world still matches what the undo left and refuses by name —
    /// `nothing-to-redo`, `superseded`, `tip-moved`, `worktree-dirty` — rather
    /// than forcing. Redoing an undo makes the original undoable again, so
    /// `undo, redo, undo` toggles one operation instead of descending through
    /// bookkeeping records.
    Redo {
        /// Arc name; without one, the newest undo on any arc.
        name: Option<String>,
        /// Print the operation log and exit, changing nothing.
        #[arg(long)]
        list: bool,
    },
    /// Report the project's `[tugtool.arc]` declarations.
    ///
    /// One reader for the seam a project uses to say how its own tree is
    /// hydrated, checked, and built: `post_create`, `verify`, `build`. Takes no
    /// arc name — the declaration belongs to the project, not to one arc. A
    /// project that declares nothing (or has no config file at all) is not an
    /// error: every key reports as undeclared and the verb exits 0.
    Config,
    /// List every active arc, derived from git.
    List,
    /// Show one arc, live or ended.
    ///
    /// A live arc reports its metadata, rounds and worktree dirt from git.
    /// An arc with no live branch answers from its record: a joined or
    /// discarded arc from the arc archive, paperwork from `.tug/arcs/<name>/`,
    /// and a join from before documents were archived from the arc log alone.
    /// A bare name answers for its newest generation; `--created` names an
    /// older one. Read-only.
    Show {
        /// Arc name.
        name: String,
        /// The generation to read, by its start (ISO time or compact stamp).
        #[arg(long)]
        created: Option<String>,
        /// Print this document's bytes and nothing else.
        #[arg(long, value_parser = ["brief", "plan", "tasks", "sketch"])]
        document: Option<String>,
        /// Resolve the repository from this directory instead of the cwd.
        #[arg(long)]
        project: Option<std::path::PathBuf>,
    },
    /// Report one arc's lifecycle: stage, rounds, worktree dirt, draft,
    /// interrupted landing, and the sessions working on it.
    Status {
        /// Arc name.
        name: String,
    },
    /// Compare the five records an arc keeps and name every disagreement.
    ///
    /// An arc records itself five ways — the plan's Step Status Ledger, the
    /// arc log's declarations, the sqlite session binding, the arc record,
    /// and the seat its branch and worktree make — and no two are written by
    /// the same act. The split that
    /// matters: **status and join-arming derive from the log, while the arc's
    /// resume pointer and the changeset feed's closed count derive from the
    /// table.** So a hand-edited table does not desync a display from the
    /// truth; it desyncs where a run will resume from whether it may be
    /// landed.
    ///
    /// Detection is free and always safe — its read-only core also runs
    /// inside `arc status`. Repair is opt-in. A log repair is always an
    /// *append*, never a rewrite: the log is append-only, and the table is
    /// the authored document, so a reconcilable disagreement is fixed by
    /// catching the log up to the table. The seat's repair is the only other
    /// one, and it makes the branch and worktree where doing so cannot lose
    /// a round. Disagreements that need a judgment are named and left.
    ///
    /// Exit 0 when the records agree, 1 when they do not.
    Doctor {
        /// Arc name.
        name: String,
        /// Append the reconciling arc log lines the findings offer.
        #[arg(long)]
        repair: bool,
    },
    /// Drive a plan's Step Status Ledger and the arc log in one gesture.
    ///
    /// The ledger row and the log line move together, which is what lets
    /// `arc status` and the Changes card report `implementing (i/N)` without
    /// re-parsing markdown. A plan that does not strictly parse is refused,
    /// never guessed at.
    Step {
        /// Arc name.
        name: String,
        #[command(subcommand)]
        action: StepAction,
    },
    /// Declare a lifecycle stage git cannot see.
    ///
    /// One arc log line and nothing else: `built` after a debug instance is
    /// up, `audited` after an audit finds the work in good shape.
    Mark {
        /// Arc name.
        name: String,
        /// The stage to declare.
        #[arg(value_enum)]
        stage: CliMarkStage,
        /// Free-form note recorded alongside the declaration.
        #[arg(long)]
        note: Option<String>,
    },
    /// Hand this arc's documents to the wheel: record that its
    /// work runs as rotating devise / review / implement stages on the calling
    /// card.
    ///
    /// Opens on the arc's brief, or on its plan when only that exists. An arc
    /// that stopped is resumed instead — the documents hold the progress,
    /// so a resume re-runs the stopped stage and never restarts from the top.
    ///
    /// The kind is read off those same documents and recorded once: a task
    /// list beside the brief opens a plain arc at implement, and a brief
    /// alone or a plan opens a planned one at devise. There is no flag,
    /// because the documents already say which shape the door settled on.
    ///
    /// The arc runs *on a card*, so the verb refuses without a calling
    /// session: there would be nowhere for a stage to rotate.
    Run {
        /// Arc name — its key, valid before any branch exists.
        name: String,
        /// Project directory (default: cwd). Travels as your own spelling —
        /// the server canonicalizes it ([L29]).
        #[arg(long)]
        project: Option<std::path::PathBuf>,
        /// Calling session (default: $TUG_SESSION_ID). Resolved to its
        /// line's live segment either way — a typed id goes stale the same
        /// way an inherited one does.
        #[arg(long)]
        session: Option<String>,
    },
    /// Report where an arc's documents live and which of them exist.
    ///
    /// An arc with no documents directory is a state, not an error: the verb
    /// exits 0 and says every one is absent. `--ensure` creates the directory
    /// (and keeps `.tug/` out of git), so a skill can write into it after one
    /// call. The three addresses are the brief, the devised plan, and the
    /// `/arc` door's task list.
    Documents {
        /// Arc name.
        name: String,
        /// Create the documents directory if it does not exist.
        #[arg(long)]
        ensure: bool,
        /// After ensuring the directory, bind the calling session to the arc —
        /// the door's first act, so the arc reads as running from its first
        /// keystroke rather than from its last command. Requires `--ensure`.
        #[arg(long, requires = "ensure")]
        bind: bool,
    },
    /// Report one arc's record — document, plan, kind, owner, stages, stopped
    /// reason, done.
    ///
    /// An arc with no record is a state, not an error: the verb exits 0 and
    /// says so, which is every arc created by hand.
    Record {
        /// Arc name.
        name: String,
        /// Project directory (default: cwd).
        #[arg(long)]
        project: Option<std::path::PathBuf>,
    },
    /// Mate the calling session to an arc, so surfaces can say which session
    /// is working on which arc.
    Bind {
        /// Arc name.
        name: String,
        /// Project directory (default: cwd). Travels as your own spelling —
        /// the server canonicalizes it ([L29]).
        #[arg(long)]
        project: Option<std::path::PathBuf>,
        /// Calling session (default: $TUG_SESSION_ID), resolved to its
        /// line's live segment.
        #[arg(long)]
        session: Option<String>,
        /// Print the segment this bind would land on and its ledger state,
        /// and write nothing.
        ///
        /// The question a session asks before binding is "which session am I,
        /// really" — the id in its environment was frozen at spawn and the
        /// Wheel rotates on purpose. Answering it by binding and reading the
        /// receipt makes a write out of a read.
        #[arg(long)]
        dry_run: bool,
    },
    /// Stop the arc, keep its branch and worktree.
    ///
    /// Deliberately not a `pause`: a stopped arc is already resumable with
    /// `tugtool arc run <name>`, so a second word for the same record would
    /// be a lie about the record. Before this verb existed the only way to
    /// reach a stopped-and-resumable arc was to make something fail.
    ///
    /// Run by the session working the arc, inside its own turn, the stop lands
    /// when that turn ends. From anywhere else it interrupts a running turn.
    Stop {
        /// Arc name.
        name: String,
        /// Project directory (default: cwd). Travels as your own spelling —
        /// the server canonicalizes it ([L29]).
        #[arg(long)]
        project: Option<std::path::PathBuf>,
        /// Calling session (default: $TUG_SESSION_ID), resolved to its
        /// line's live segment.
        #[arg(long)]
        session: Option<String>,
    },
    /// Stop the arc because the stage met a decision that is the user's.
    ///
    /// The gesture that replaced a mid-arc `AskUserQuestion`. A stage
    /// running under the wheel has no user in front of it — the run is meant
    /// to walk unattended, and a stage parked on a dialog is a run that has
    /// stopped without saying so: no record, no receipt, no resume, and the
    /// question lost the moment the card rotates. So the stage stops instead,
    /// and the question it stopped over becomes the arc's last note and the
    /// tail of the receipt on the card.
    ///
    /// When the question has a closed set of answers, name each with
    /// `--choice`: the card draws one button per choice, and a press is the
    /// answer and the resume in one gesture. The card always offers a typed
    /// reply and Keep Stopped beside them.
    ///
    /// `--does` says what happens if a choice is picked, one per `--choice`
    /// and in the same order (`""` for a choice it leaves undescribed), and
    /// `--recommend <label>` marks the one the stage would take. `--found`
    /// states a fact the stage verified and `--guess` one it did not, each
    /// repeatable, so the user never chooses on a guess presented as a fact.
    ///
    /// `tugtool arc run <name>` picks the work back up once it is answered,
    /// exactly as it does after any other stop.
    ///
    /// An ask while the arc's last verify at its head is red is refused
    /// unless it says, with `--tried`, what was attempted: a red is the
    /// arc's to fix, and the user's question is only ever reached when no
    /// fix exists. With no `--session`, an ask from a shell whose session is
    /// not the arc's bound seat speaks for the bound seat.
    Ask {
        /// Arc name.
        name: String,
        /// The decision, in one sentence, in the stage's own words. It is the
        /// whole of what the user has to go on, so it names the choice rather
        /// than the fact that a choice exists.
        question: String,
        /// One answer the user may give, as the button's label (repeatable,
        /// in the order the buttons are drawn).
        #[arg(long = "choice", value_name = "LABEL")]
        choices: Vec<String>,
        /// What happens if the choice in the same place is picked
        /// (repeatable; none at all, or one per `--choice`).
        #[arg(long = "does", value_name = "WHAT HAPPENS")]
        does: Vec<String>,
        /// The label of the one choice the stage recommends.
        #[arg(long, value_name = "LABEL")]
        recommend: Option<String>,
        /// A fact the stage verified (repeatable).
        #[arg(long = "found", value_name = "FACT")]
        found: Vec<String>,
        /// Something the stage believes and did not verify (repeatable).
        #[arg(long = "guess", value_name = "GUESS")]
        guessed: Vec<String>,
        /// What was attempted before asking. Required while the arc's last
        /// verify at its head is red; never judged, only carried.
        #[arg(long, value_name = "WHAT WAS ATTEMPTED")]
        tried: Option<String>,
        /// Project directory (default: cwd). Travels as your own spelling —
        /// the server canonicalizes it ([L29]).
        #[arg(long)]
        project: Option<std::path::PathBuf>,
        /// Calling session (default: $TUG_SESSION_ID), resolved to its
        /// line's live segment.
        #[arg(long)]
        session: Option<String>,
    },
    /// Answer a stopped arc's question, then resume it.
    ///
    /// The answer — a choice's label or anything you would say — is written
    /// on the arc's record before the resume, and the stage the resume seats
    /// is told it: "the user answered: <answer>". It is the same act as
    /// pressing a choice or sending a reply on the stop's receipt, and the
    /// way to answer from a terminal.
    Answer {
        /// Arc name.
        name: String,
        /// The answer, in your own words or as one of the choices offered.
        answer: String,
        /// Project directory (default: cwd). Travels as your own spelling —
        /// the server canonicalizes it ([L29]).
        #[arg(long)]
        project: Option<std::path::PathBuf>,
        /// Calling session (default: $TUG_SESSION_ID), resolved to its
        /// line's live segment.
        #[arg(long)]
        session: Option<String>,
    },
    /// Leave a stopped arc stopped, and say so on its record.
    ///
    /// Nothing about the arc moves: it stays stopped and resumable. The note
    /// it writes is what folds the stop's question away on the card.
    KeepStopped {
        /// Arc name.
        name: String,
        /// Project directory (default: cwd). Travels as your own spelling —
        /// the server canonicalizes it ([L29]).
        #[arg(long)]
        project: Option<std::path::PathBuf>,
        /// Calling session (default: $TUG_SESSION_ID), resolved to its
        /// line's live segment.
        #[arg(long)]
        session: Option<String>,
    },
    /// Drop the calling session's arc binding.
    Unbind {
        /// Project directory (default: cwd).
        #[arg(long)]
        project: Option<std::path::PathBuf>,
        /// Calling session (default: $TUG_SESSION_ID), resolved to its
        /// line's live segment.
        #[arg(long)]
        session: Option<String>,
    },
}

/// Clap-facing mirror of {@link MarkStage} — the closed declaration vocabulary.
#[derive(Copy, Clone, Debug, ValueEnum)]
pub enum CliMarkStage {
    Built,
    Audited,
}

impl From<CliMarkStage> for MarkStage {
    fn from(s: CliMarkStage) -> Self {
        match s {
            CliMarkStage::Built => MarkStage::Built,
            CliMarkStage::Audited => MarkStage::Audited,
        }
    }
}

#[derive(Subcommand)]
pub enum StepAction {
    /// Move the step's ledger row to `in progress`.
    ///
    /// Idempotent on a row already `in progress`, so an interrupted run
    /// re-enters the step it was on.
    Start {
        /// Step number, matching the ledger's `#step-<n>` anchor.
        step: u32,
        /// The final step of this run's selection. Required: the join arms
        /// from it, so a run that does not say where it ends cannot be told
        /// from one that stopped early.
        #[arg(long)]
        through: Option<u32>,
    },
    /// Move the step's ledger row to `done` and record its commit.
    Done {
        /// Step number, matching the ledger's `#step-<n>` anchor.
        step: u32,
        /// Commit to record (default: the arc branch's tip).
        #[arg(long)]
        commit: Option<String>,
    },
    /// Move the step's ledger row to `withdrawn`: a step the run decided not
    /// to walk.
    ///
    /// Records no commit, because none was made. It closes the step and
    /// counts toward the run's completion exactly as a `done` does, so
    /// withdrawing the run's final declared step arms the join. Reversible:
    /// `start` re-opens a withdrawn row.
    Withdraw {
        /// Step number, matching the ledger's `#step-<n>` anchor.
        step: u32,
    },
    /// Park a step: the ledger row goes back to `pending` and its commit cell
    /// is cleared.
    ///
    /// The gesture for "we opened this and are putting it down", which
    /// `withdraw` does not mean — a withdrawal closes the step, advances the
    /// run, and can arm the join. A park claims nothing about the step and
    /// leaves the run where it was. Refused on a `done` row; that is `reopen`.
    Reset {
        /// Step number, matching the ledger's `#step-<n>` anchor.
        step: u32,
        /// Why the step is being parked. Recorded in the arc log line.
        #[arg(long)]
        why: Option<String>,
    },
    /// Reopen a finished step: `done` back to `in progress`, commit kept.
    ///
    /// For work an audit rejected. The arc log line un-arms the join until
    /// the step closes again, so an arc with rejected work in it cannot be
    /// offered for landing while the re-walk is outstanding.
    Reopen {
        /// Step number, matching the ledger's `#step-<n>` anchor.
        step: u32,
        /// Why the step is being reopened — what the re-walk is answering.
        /// Required: a reopen with no reason is the hand-edit this verb
        /// exists to replace, wearing a verb's clothes.
        #[arg(long)]
        why: String,
    },
}

/// The running deck. One family so far: what is moving, and what it costs.
#[derive(Subcommand)]
pub enum DeckCommands {
    /// Read and steer the deck's motion — census, render cost, bisect.
    #[command(subcommand)]
    Motion(DeckMotionCommands),

    /// List the pages on tugcast's WebSockets — each connection's role,
    /// page id, card, and session subscription.
    Pages {
        #[command(flatten)]
        target: DeckTarget,
    },
}

/// `tugtool deck motion …` — every reading rides `POST /api/eval` and the
/// `window.__tugMotion` handle the deck binds in every build.
///
/// The verb exists because the shipping app keeps the Web Inspector off in
/// every build by decision, so the one build a user actually runs is the one
/// nobody can ask what is ticking. The door is the app's own Settings →
/// Diagnostics switch: while it is off every verb is refused, prints the
/// refusal and exits 2. Every verb is loopback-only, and reads a page that is
/// measuring itself with public platform API.
#[derive(Subcommand)]
pub enum DeckMotionCommands {
    /// Every long-running animation: name, target, properties, violations.
    List {
        /// Census only animations inside this CSS selector.
        #[arg(long)]
        within: Option<String>,
        #[command(flatten)]
        target: DeckEvalTarget,
    },
    /// Measure the frame's style-layout-compositing cost, now.
    Cost {
        /// How many frames to sample.
        #[arg(long, default_value_t = 30)]
        frames: u32,
        #[command(flatten)]
        target: DeckEvalTarget,
    },
    /// Count the rendering updates per second that hold the main thread at rest.
    Rest {
        /// How long to watch, in milliseconds.
        #[arg(long)]
        window: Option<u32>,
        /// Record the window with Instruments' Time Profiler at 1 ms and
        /// price it by phase: style, layout and compositing split engine from
        /// forced with the forcing API named, the GC's share of the busy
        /// samples, each stall row the count read, and WebContent's resident
        /// size. An instrument: the sampler stops WebContent every 1 ms, so
        /// take the update count from a run without it.
        #[arg(long)]
        frame_phases: bool,
        #[command(flatten)]
        target: DeckEvalTarget,
    },
    /// The element population the compositing walk pays for.
    Layers {
        #[command(flatten)]
        target: DeckEvalTarget,
    },
    /// Pause every animation whose target matches a selector.
    Pause {
        /// CSS selector. Matched against each animation's target and its ancestors.
        selector: String,
        #[command(flatten)]
        target: DeckEvalTarget,
    },
    /// Resume them.
    Resume {
        /// CSS selector. Matched against each animation's target and its ancestors.
        selector: String,
        #[command(flatten)]
        target: DeckEvalTarget,
    },
    /// Pause each loop group in turn and report whose absence is felt.
    Bisect {
        /// Frames per group.
        #[arg(long)]
        frames: Option<u32>,
        /// Read at most this many groups.
        #[arg(long)]
        cap: Option<u32>,
        #[command(flatten)]
        target: DeckEvalTarget,
    },
    /// Input-to-next-paint, where the engine reports it.
    Input {
        #[command(flatten)]
        target: DeckEvalTarget,
    },
    /// What the render-cost probe is doing right now.
    Probe {
        #[command(flatten)]
        target: DeckEvalTarget,
    },
    /// The late frames every settle has recorded: each frame that arrived
    /// more than one display period after the one before it while the
    /// settling mark was on, with the beat at both ends of the gap and how
    /// long ago. A gap that starts in the set-up is summed under the lead, a
    /// budget; every other gap is a judder, the class the one-period bar is
    /// read over. Always recorded, so it answers on a deck nobody armed.
    Gaps {
        #[command(flatten)]
        target: DeckEvalTarget,
    },
    /// The window's frames as the host's display link saw them: ticks
    /// against expected, frames missed, the worst gap. Read in the UI
    /// process, so it reports what the window showed whatever the deck's own
    /// thread was doing — the reading a card in its own web view is judged
    /// by.
    Frames {
        /// How long to watch, in milliseconds (default 2000).
        #[arg(long)]
        window: Option<u32>,
        #[command(flatten)]
        target: DeckTarget,
    },
    /// Still every long-running loop, or let them run again.
    Demote {
        /// `on` or `off`.
        #[arg(value_parser = ["on", "off"])]
        state: String,
        #[command(flatten)]
        target: DeckEvalTarget,
    },
    /// Switch the deck's motion instruments on or off; bare, report them.
    ///
    /// Off by default, and on only by hand, for this page session: `on` arms
    /// the deck trace and the four recording kinds the settle and the switch
    /// write (`settle-frames`, `settle-land`, `settle-beat`,
    /// `space-switch-frames`), and the commit census where it is in the page.
    /// The lead recorder and the census install only at load, so `on` also
    /// sets the flag that brings them with the next load, and says which wait
    /// on it; `--reload` reloads the deck now so they come in. A relaunch
    /// sheds all of it. `off` puts the trace back as `on` found it; every row
    /// already recorded stays readable.
    ///
    /// With it on, `settle` and `slide` print a verdict line per reading, off
    /// the deck's own rows, against the app-tests' bar.
    Record {
        /// `on` or `off`; omitted, report where the switch stands.
        #[arg(value_parser = ["on", "off"])]
        state: Option<String>,
        /// With `on`, reload the deck when the lead recorder or the commit
        /// census is not yet in the page, and wait for it to come back.
        #[arg(long)]
        reload: bool,
        #[command(flatten)]
        target: DeckEvalTarget,
    },
    /// The read→write→read chains under a gesture, by call site.
    ///
    /// `arm` before the gesture, `read` after it, `disarm` to put the wrapped
    /// descriptors back. An armed probe captures a stack per geometry read, so
    /// it is armed around the gesture under study rather than left on.
    Chains {
        /// `arm`, `read` or `disarm`.
        #[arg(long, value_parser = ["arm", "read", "disarm"])]
        mode: String,
        /// Arm without the per-read stack capture, so the reading's ms do not
        /// carry the probe's own price. Chains still count; their site reads
        /// `<no stack>`. Only `arm` takes it.
        #[arg(long)]
        no_stacks: bool,
        #[command(flatten)]
        target: DeckEvalTarget,
    },
    /// The frames a gesture actually delivered, recorded from outside it.
    ///
    /// `arm` BEFORE the gesture — that is the whole point, and what separates
    /// this from the deck's own `settle-frames` record, which opens when the
    /// canvas arms and so cannot contain the gesture's own preamble. Then
    /// perform the gesture, `read`, and `disarm`. The chain stops itself after
    /// `--window` so a forgotten `read` cannot leave a loop running at rest.
    Gesture {
        /// `arm`, `read` or `disarm`.
        #[arg(long, value_parser = ["arm", "read", "disarm"])]
        mode: String,
        /// How long an armed chain runs before stopping itself, in ms.
        #[arg(long)]
        window: Option<u32>,
        #[command(flatten)]
        target: DeckEvalTarget,
    },
    /// Drive the flow slide and read what it delivered.
    ///
    /// Clicks a session row in the Cards card `--count` times in each
    /// direction between `--from` and `--to`, and reports per click and in
    /// aggregate: frames in the first 200 ms, the first frame's offset, the
    /// early gaps, every long frame with its time, main-thread blocking in the
    /// click's first 260 ms, and the settle mark's on and off times — beside a
    /// census of the deck, without which no two readings compare.
    Slide {
        /// The session row the slide starts from: its title, exact or else a
        /// unique substring, case-insensitive.
        #[arg(long)]
        from: String,
        /// The session row the slide goes to, matched the same way.
        #[arg(long)]
        to: String,
        /// Clicks in each direction.
        #[arg(long, default_value_t = 8)]
        count: u32,
        /// Also run `/usr/bin/sample` at 1 ms on the Tug host and its WebKit
        /// WebContent and GPU processes across the clicks, and report each
        /// busy thread's phases and heaviest frames.
        #[arg(long)]
        sample: bool,
        /// Also record every selector query the deck makes in each click's
        /// window — `querySelector`, `querySelectorAll`, `closest`, `matches` —
        /// and report each selector's calls, time, and caller.
        #[arg(long)]
        queries: bool,
        /// Also attribute the click's lead from inside the page: every timer,
        /// frame callback, microtask, promise reaction, port message and
        /// observer callback that ran, how long, and what queued it — and
        /// every React commit, by the components that asked for it, with its
        /// React time, its span from the previous commit, its passive-effect
        /// time, and the store changes or flushSyncs that caused it; and how
        /// many commits ran in the click's own task. The
        /// recorder has to be in the page before the deck's bundle loads, so
        /// the first run on a page reloads the deck to install it.
        #[arg(long)]
        tasks: bool,
        /// Take the deck line from `__tugMotion.layers()` — a
        /// `getComputedStyle` over every element, seconds of forced style on a
        /// large deck — and print what it cost. Without it the line is built
        /// from counts that force no style.
        #[arg(long)]
        full_census: bool,
        #[command(flatten)]
        target: DeckEvalTarget,
    },
    /// Drive one settle gesture and name every React commit in its window.
    ///
    /// Drives the gesture through the deck's own gesture door,
    /// `window.tugdeck.lab.drive`, and reports every commit between the
    /// settle mark going on and off, 60 ms either side: its React time, the
    /// fibers it performed and mounted, the components that asked for it, the
    /// store changes that caused it, and why each pane-chrome component
    /// rendered — beside a census of the deck and an at-rest check. A deck
    /// that is not at rest is reported and not read.
    ///
    /// `--count` repeats the gesture, undoing it in between: `fold`/`unfold`
    /// alternate, `split` alternates the mode, `switch` and `flip` go back to
    /// where the deck stood, `rails` hides before each show it reads (so start
    /// with the rails showing), and a pane closes once. `slot` sends the card
    /// to `--slot` and back to the slot it stood in; `go` travels to `--slot`
    /// and back to slot 0; `bullseye` toggles the pane each time; `sidebar`
    /// hides `--component`'s sidebar, then shows it; `slide` alternates like
    /// `flip` and is refused when the strip does not travel; `fit` resizes
    /// once, whatever the count; and `appear` brings a session picker card in
    /// and closes it, unread, before the next. A release deck walks React
    /// commits only with `--tasks`.
    ///
    /// Every reading also prints the frame lead (the drive to the first frame
    /// after it), the longest gap the outside recorder saw up to the settle
    /// mark's off, the lead included, and each settle beat's start delay and
    /// declared breaches. And it prints the window's main-thread time: React's
    /// time summed over the window's commits, plus — with `--chains` — the
    /// longest forced-layout chain outside every commit.
    Settle {
        /// The gesture to drive.
        #[arg(long, value_parser = crate::commands::deck_motion_settle::GESTURE_NAMES)]
        gesture: String,
        /// The card `flip`, `fold`, `unfold`, `slot` and `slide` act on.
        #[arg(long)]
        card: Option<String>,
        /// The pane `close` closes and `bullseye` toggles.
        #[arg(long)]
        pane: Option<String>,
        /// The slot `split` sets the column mode of, `slot` sends the card to,
        /// and `go` travels to, 0-based.
        #[arg(long)]
        slot: Option<u32>,
        /// The column mode `split` sets first.
        #[arg(long, value_parser = ["split", "stack"])]
        mode: Option<String>,
        /// The workspace `switch` activates.
        #[arg(long)]
        space: Option<String>,
        /// The sidebar card component `sidebar` hides and shows.
        #[arg(long)]
        component: Option<String>,
        /// Gestures read.
        #[arg(long, default_value_t = 3)]
        count: u32,
        /// Also install the lead recorder and attribute each commit: its React
        /// time from the render's first store read, and the store changes or
        /// flushSyncs that caused it. The first run on a page reloads the deck
        /// to install the recorder.
        #[arg(long)]
        tasks: bool,
        /// Arm the forced-layout chain probe around each read drive, without
        /// stacks so its ms are the gesture's own, and print each reading's
        /// chain count, longest and total ms. One extra drive, ahead of the
        /// readings, carries stacks and is printed as the chain census by call
        /// site; a gesture that drives once (`close`, `fit`) reads its one
        /// drive with stacks instead.
        #[arg(long)]
        chains: bool,
        /// Also run `/usr/bin/sample` on the Tug host and its WebKit
        /// WebContent and GPU processes across the drives, and report each
        /// busy thread's phases — script, style, layout, paint — so a
        /// reading says how much of a judder is script and how much engine.
        #[arg(long)]
        sample: bool,
        /// Read the gesture with sessions streaming: require at least this
        /// many session cards mid-turn before the first drive and before
        /// every one after, and read the deck's busy floor rather than
        /// refusing it. A stream that ends mid-run stops the run, since the
        /// readings after it would be a quieter deck's.
        #[arg(long, value_name = "SESSIONS")]
        streaming: Option<u32>,
        /// Drive with no instrument but the frame pump: no zero-timer
        /// heartbeat, no MutationObserver, and the React commit census
        /// stilled, so the frames are the gesture's alone. The reading of
        /// record is taken this way; attribution comes from a second drive
        /// with the instruments on.
        #[arg(long, conflicts_with_all = ["tasks", "chains", "sample", "frame_phases"])]
        quiet_instruments: bool,
        /// Record the deck's WebContent process with Instruments' Time
        /// Profiler (`xctrace`, 1 ms) across the drives and print, per frame of
        /// each reading, its samples by phase — style, layout and compositing
        /// split into the engine's own and forced from script — with the
        /// forcing API, and with `--chains` the JavaScript caller, named. The
        /// read drives' chain probe carries stacks under it. An instrument:
        /// it perturbs the frames it reads. Needs Xcode's `xctrace`.
        #[arg(long, conflicts_with = "sample")]
        frame_phases: bool,
        /// Take the deck line from `__tugMotion.layers()` — a
        /// `getComputedStyle` over every element, seconds of forced style on a
        /// large deck — and print what it cost. Without it the line is built
        /// from counts that force no style.
        #[arg(long)]
        full_census: bool,
        #[command(flatten)]
        target: DeckTarget,
    },
    /// Price the compositing walk with a named subtree skipped or removed.
    ///
    /// A frame with nothing dirty runs no walk, so this drives one: inside
    /// every sampled frame it toggles the width (or transform) of a hidden
    /// fixed 1px element, and reads the walk as the driven frames' p50 above
    /// the undriven floor's. Each arm is read paired with a baseline taken
    /// just before it, over `--rounds`, with the deck's running loops paused
    /// for each burst; the report is the walk each arm saved, per thousand
    /// elements, stacking contexts and render-layer candidates it removed,
    /// beside a census of the deck.
    ///
    /// The parked arms (`parked-absent`, `parked-content-hidden`,
    /// `rail-parked-content-hidden`) also time a forced layout — a hidden
    /// fixed element's width and an inherited `word-spacing` on `body`, each
    /// read back by `offsetHeight` once a frame — and report what the arm
    /// saved on it, because a parked subtree the engine still lays out is
    /// priced there rather than in the walk.
    ///
    /// Every arm is an inline-style write restored when its reading ends, and
    /// every run ends by checking nothing was left behind. Removing a parked
    /// workspace with `display: none` throws its render state away, so the
    /// re-show after `parked-absent` rebuilds that layer once. Take a reading
    /// with the Tug window in front: a covered window stops the frames.
    Walk {
        /// The arms to read, comma-separated, in the order given.
        #[arg(
            long,
            value_delimiter = ',',
            value_parser = crate::commands::deck_motion_walk::ARM_NAMES,
            default_values = crate::commands::deck_motion_walk::ARM_NAMES
        )]
        arms: Vec<String>,
        /// How many times each arm is read, each paired with its own baseline.
        #[arg(long, default_value_t = 3)]
        rounds: u32,
        /// Frames sampled per burst.
        #[arg(long, default_value_t = 30)]
        frames: u32,
        /// The style change written in every driven frame: `width` toggles a
        /// layout property, `transform` a transform-family one.
        #[arg(long, value_parser = ["width", "transform"], default_value = "width")]
        driver: String,
        /// Read nothing: put back whatever an interrupted reading left on the
        /// deck, and say what that was.
        #[arg(long)]
        restore: bool,
        #[command(flatten)]
        target: DeckEvalTarget,
    },
}

/// Which deck to talk to. Every `deck motion` subcommand takes these.
#[derive(clap::Args, Default)]
pub struct DeckTarget {
    /// tugcast port (skips instance discovery).
    #[arg(long)]
    pub port: Option<u16>,
    /// Instance id to resolve the port from.
    #[arg(long)]
    pub instance: Option<String>,
}

/// Which deck to talk to, and which of its pages evaluates. Every
/// `deck motion` verb that runs an eval takes these; `enable`, `disable` and
/// `settle` (whose own `--card` names the card its gesture acts on) take a
/// plain [`DeckTarget`] and evaluate in the shell.
#[derive(clap::Args, Default)]
pub struct DeckEvalTarget {
    #[command(flatten)]
    pub target: DeckTarget,
    /// Evaluate in this card's body page rather than the shell.
    #[arg(long)]
    pub card: Option<String>,
}

#[derive(Subcommand)]
pub enum HostCommands {
    /// Initialize a tugtool project in current directory
    ///
    /// Creates .tugtool/ directory with skeleton template and config.
    /// Idempotent: safe to run multiple times (creates only missing files).
    #[command(
        long_about = "Initialize a tugtool project in current directory.\n\nCreates:\n  .tugtool/config.toml  Project configuration (arc hydration hook)\n\nIdempotent: if .tugtool/ already exists, creates only missing files without overwriting.\nWith --force, removes and recreates everything.\nWith --check, performs a lightweight verification of initialization status without side effects."
    )]
    Init {
        /// Overwrite existing .tug directory
        #[arg(long, conflicts_with = "check")]
        force: bool,

        /// Check if project is initialized (no side effects)
        #[arg(long, conflicts_with = "force")]
        check: bool,
    },

    /// Ask the human a question in the Session card and print their answer
    ///
    /// Blocks until someone answers. Use before doing something the developer
    /// will feel, so they get a say rather than a surprise.
    #[command(
        long_about = "Ask the human a question in the Session card and print their answer.\n\nRaises an inline dialog in the session named by $TUG_SESSION_ID (or the\nactive session) and blocks until it is answered. The chosen option's value\nis printed to stdout; everything else goes to stderr.\n\nExit codes:\n  0  answered — the choice is on stdout\n  2  declined, timed out, or the deck disconnected\n  3  no route to a dialog — there was nobody to ask\n\nExit 3 is deliberately distinct from a refusal: it means the question could\nnot be put, not that the answer was no. Callers decide what to do about it.\n\n--unattended turns the wait into a chance to intervene rather than a block:\nthe dialog counts --timeout-secs down in view of the developer, commits the\nselected option when it reaches zero, and exits 0 with that choice. Use it\nwhen going ahead unasked is the right thing to do at an empty keyboard.\n\nExamples:\n  tugtool host ask --title 'Run the slow tests?' \\\n      --option run:Run --option cancel:Cancel\n  tugtool host ask --title 'Take the screen?' --description '3 of 12 tests' \\\n      --option run-all:'Run all':'Includes the 3 that take the screen' \\\n      --option cancel:Cancel\n  tugtool host ask --title 'Take the screen?' --timeout-secs 30 \\\n      --unattended run-all \\\n      --option run-all:'Run them' --option skip:'Skip them'"
    )]
    Ask {
        /// The question, shown as the dialog's title
        #[arg(long)]
        title: String,

        /// Optional supporting detail shown below the title
        #[arg(long)]
        description: Option<String>,

        /// A selectable answer, as value:label[:description] (repeatable)
        #[arg(long = "option", value_name = "VALUE:LABEL[:DESC]")]
        option: Vec<String>,

        /// How long to wait for an answer before giving up
        #[arg(long, value_name = "N", default_value_t = 600)]
        timeout_secs: u64,

        /// The option value to answer with if nobody answers in time
        ///
        /// Must match one of --option's values. Turns the timeout from a
        /// refusal into an answer: the dialog counts down in view of the
        /// developer, and an unanswered question exits 0 with this value.
        #[arg(long, value_name = "VALUE")]
        unattended: Option<String>,

        /// Tugcast server port (overrides --instance and CLI discovery).
        #[arg(long)]
        port: Option<u16>,

        /// Target a specific instance by ID.
        #[arg(long, value_name = "ID")]
        instance: Option<String>,
    },

    /// Send an action to tugcast via HTTP POST
    ///
    /// Posts a JSON action to the tugcast /api/tell endpoint.
    #[command(
        long_about = "Send an action to tugcast via HTTP POST.\n\nPosts a JSON body to http://127.0.0.1:<port>/api/tell.\nThe body contains {\"action\": \"<ACTION>\", ...params}.\n\nParameters are specified with -p KEY=VALUE (repeatable).\nValues are auto-coerced: true/false -> bool, null -> null,\nintegers -> number, floats -> number, everything else -> string.\n\nExamples:\n  tugtool host tell restart\n  tugtool host tell show-card -p component=about\n  tugtool host tell toggle-cards"
    )]
    Tell {
        /// Action name (e.g., reload, show-card, toggle-cards)
        action: String,

        /// Tugcast server port (overrides --instance and CLI discovery).
        #[arg(long)]
        port: Option<u16>,

        /// Target a specific instance by ID (resolves to its
        /// registered port via $TMPDIR/tug-instances.json).
        #[arg(long, value_name = "ID")]
        instance: Option<String>,

        /// Parameters as KEY=VALUE pairs (repeatable)
        #[arg(short = 'p', long = "param", value_name = "KEY=VALUE")]
        param: Vec<String>,

        /// Deliver the tell to this card's body page rather than the shell.
        #[arg(long)]
        card: Option<String>,
    },

    /// Per-instance discovery and lifecycle management.
    ///
    /// Backed by $TMPDIR/tug-instances.json and the per-instance
    /// data dirs under ~/Library/Application Support/Tug/instances/.
    /// Subcommands: list, stop, current, remove, prune.
    #[command(subcommand)]
    Instance(InstanceCommands),

    /// Reclaim leaked runtime debris machine-wide.
    ///
    /// Every runtime resource has an owner that releases it on graceful
    /// shutdown, but the routine ending for an app-test instance is
    /// SIGKILL, which skips every owner epilogue — and since each launch
    /// mints a unique name, a leak never collides with a future run, so
    /// nothing ever notices it. One audited machine had accumulated
    /// 9,833 dead control sockets, 726 MB of orphaned data dirs, and a
    /// tmux server idling for 20 hours.
    #[command(
        long_about = "Reclaim leaked runtime debris machine-wide.\n\nSweeps, in order: dead control/notify sockets, orphaned app-test tmux\nservers, aged $TMPDIR test litter, finished app-test data dirs,\ntugcode/claude processes reparented to launchd. A dev or release\ninstance's data dir is never swept, bundle or no bundle: it is the user's\nworkspaces and sessions.\n\nNothing is deleted by name pattern alone. Sockets must fail a connect\nprobe AND not belong to a live registered instance; tmux servers and\ndata dirs must have no live registry entry; and every registry-gated\ndeletion also has a minimum-age floor, because a booting instance is\ninvisible to the registry until after its port bind.\n\nWithout --yes the report is printed and confirmed once. With --json the\nreport is emitted and nothing is removed."
    )]
    Sweep {
        /// Sweep without confirming.
        #[arg(long)]
        yes: bool,

        /// Report what would be swept and stop. Never prompts.
        #[arg(long, conflicts_with = "yes")]
        dry_run: bool,

        /// Print section counts only, not every item.
        #[arg(long)]
        quiet: bool,
    },

    /// Machine-wide mutual exclusion via a localhost port bind.
    ///
    /// Holding a listener on the gate's reserved port is the mutex;
    /// the kernel frees it on any holder death — no lock file.
    /// Used to serialize whole `just app-test` invocations.
    #[command(subcommand)]
    Gate(GateCommands),

    /// Print the per-project runtime-state directory
    ///
    /// Resolves the out-of-repo directory for per-user runtime state.
    #[command(
        long_about = "Print the per-project runtime-state directory.\n\nResolves <data_dir>/Tug/projects/<slug>/ for the current repository — the\nout-of-repo home for per-user runtime state (the arc log, the code-sign\nsentinel, future side-command output). Creates the directory if absent, so\nshell consumers (the Justfile, the host) can write into it without re-deriving\nthe path."
    )]
    StateDir,

    /// Put back the session rows a lost user-set name needs to be reachable.
    ///
    /// A name the user typed lives on the line and outlives every session id
    /// the line wears, but the listings walked sessions — so a deleted last
    /// segment left the name in the database with nothing able to reach it.
    #[command(
        long_about = "Put back the session rows a lost user-set name needs to be reachable.\n\nA name the user typed lives on the `lines` table and outlives every session\nid the line wears. Every listing path walked `sessions`, though, so a line\nwhose last segment was deleted kept its name with nothing left that could\nreach it.\n\nFor each per-instance `sessions.db` this machine holds (or the one named\nby --db), finds every line carrying a user-set name and no\nsurviving session, reads the session that line owned out of `minted_tags`\n(append-only by Spec S08, so the pairing is a record rather than a guess),\ncounts the corroborating rows in `facts`, and checks the transcript is on\ndisk. It prints that plan, then writes.\n\nA line whose transcript is gone keeps its name and stays unrestored — a\nrestored row the picker cannot open is worse than the loss. A ledger with no `lines`\ntable predates the migration and is skipped rather than failed on.\nRe-running writes nothing: a line with a segment is not stranded."
    )]
    RestoreNames {
        /// Repair one ledger by path instead of every instance's.
        #[arg(long, value_name = "PATH")]
        db: Option<std::path::PathBuf>,

        /// Print the plan and stop without writing.
        #[arg(long)]
        dry_run: bool,
    },

    /// Dump the live changeset aggregate (observability).
    ///
    /// GETs http://127.0.0.1:<port>/api/changesets — the same compose the
    /// Changes view reads, freshly recomputed over every open project. Plain
    /// output is one line per project with dirty/unattributed/changeset counts;
    /// --json emits the full snapshot. Ground truth for diagnosing a stale or
    /// empty Changes view against the actual working-tree scan.
    Changesets {
        /// Tugcast server port (overrides --instance and CLI discovery).
        #[arg(long)]
        port: Option<u16>,

        /// Target a specific instance by ID.
        #[arg(long, value_name = "ID")]
        instance: Option<String>,
    },
}

/// Get the command args for use in the application
pub fn parse() -> Cli {
    Cli::parse()
}

#[cfg(test)]
mod tests {
    use super::*;
    use clap::CommandFactory;

    #[test]
    fn verify_cli() {
        // `debug_assert` is clap's own structural validator — catches
        // overlapping flag names, missing subcommand attrs, malformed
        // arg derives.
        Cli::command().debug_assert();
    }

    #[test]
    fn arc_stop_takes_a_name_and_an_optional_project() {
        let cli = Cli::parse_from([
            "tugtool",
            "arc",
            "stop",
            "interruption",
            "--project",
            "/tmp/p",
        ]);
        match cli.command {
            Some(Commands::Arc(ArcCommands::Stop {
                name,
                project,
                session,
            })) => {
                assert_eq!(name, "interruption");
                assert_eq!(project.as_deref(), Some(std::path::Path::new("/tmp/p")));
                assert!(session.is_none(), "--session defaults to the environment");
            }
            _ => panic!("arc stop did not parse"),
        }

        let cli = Cli::parse_from(["tugtool", "arc", "stop", "interruption"]);
        match cli.command {
            Some(Commands::Arc(ArcCommands::Stop { project, .. })) => {
                assert!(project.is_none(), "--project defaults to the cwd")
            }
            _ => panic!("arc stop did not parse"),
        }
    }

    #[test]
    fn arc_ask_takes_its_choices_in_order() {
        let cli = Cli::parse_from([
            "tugtool",
            "arc",
            "ask",
            "demo",
            "per-host or per-request?",
            "--choice",
            "per-host",
            "--choice",
            "per-request",
            "--does",
            "each host keeps its own cache",
            "--does",
            "",
            "--recommend",
            "per-host",
            "--found",
            "the cache is read twice",
            "--guess",
            "the second read is slow",
        ]);
        match cli.command {
            Some(Commands::Arc(ArcCommands::Ask {
                question,
                choices,
                does,
                recommend,
                found,
                guessed,
                ..
            })) => {
                assert_eq!(question, "per-host or per-request?");
                assert_eq!(choices, vec!["per-host", "per-request"]);
                assert_eq!(does, vec!["each host keeps its own cache", ""]);
                assert_eq!(recommend.as_deref(), Some("per-host"));
                assert_eq!(found, vec!["the cache is read twice"]);
                assert_eq!(guessed, vec!["the second read is slow"]);
            }
            _ => panic!("arc ask did not parse"),
        }

        let cli = Cli::parse_from(["tugtool", "arc", "ask", "demo", "what next?"]);
        match cli.command {
            Some(Commands::Arc(ArcCommands::Ask { choices, tried, .. })) => {
                assert!(choices.is_empty(), "a question may be asked with none");
                assert!(tried.is_none(), "--tried is not required to parse");
            }
            _ => panic!("arc ask did not parse"),
        }

        let cli = Cli::parse_from([
            "tugtool",
            "arc",
            "ask",
            "demo",
            "delete the test or wait for main?",
            "--tried",
            "reversed the arc's diff; still red",
        ]);
        match cli.command {
            Some(Commands::Arc(ArcCommands::Ask { tried, .. })) => {
                assert_eq!(tried.as_deref(), Some("reversed the arc's diff; still red"))
            }
            _ => panic!("arc ask --tried did not parse"),
        }
    }

    #[test]
    fn arc_answer_and_keep_stopped_parse() {
        let cli = Cli::parse_from(["tugtool", "arc", "answer", "demo", "per-host"]);
        match cli.command {
            Some(Commands::Arc(ArcCommands::Answer { name, answer, .. })) => {
                assert_eq!(name, "demo");
                assert_eq!(answer, "per-host");
            }
            _ => panic!("arc answer did not parse"),
        }
        let cli = Cli::parse_from(["tugtool", "arc", "keep-stopped", "demo"]);
        assert!(matches!(
            cli.command,
            Some(Commands::Arc(ArcCommands::KeepStopped { .. }))
        ));
    }

    #[test]
    fn report_runners_parses_with_the_global_json_flag() {
        let cli = Cli::parse_from(["tugtool", "report", "runners", "--json"]);
        assert!(cli.json);
        assert!(matches!(
            cli.command,
            Some(Commands::Report(ReportCommands::Runners))
        ));
    }

    /// The bare count is a subverb like the rest, so the verb's shape is one
    /// noun and its verbs with nothing special-cased at the top: a text with
    /// no subverb does not parse, and `report count` carries every flag.
    #[test]
    fn report_count_is_a_subverb_and_the_bare_verb_takes_no_text() {
        let cli = Cli::parse_from([
            "tugtool",
            "report",
            "count",
            "--label",
            "rust",
            "--done",
            "3",
            "--total",
            "9",
            "--unit",
            "test",
            "compiling",
        ]);
        match cli.command {
            Some(Commands::Report(ReportCommands::Count {
                label,
                done,
                total,
                unit,
                text,
                ..
            })) => {
                assert_eq!(label.as_deref(), Some("rust"));
                assert_eq!((done, total), (Some(3), Some(9)));
                assert_eq!(unit.as_deref(), Some("test"));
                assert_eq!(text, "compiling");
            }
            _ => panic!("report count did not parse"),
        }
        assert!(Cli::try_parse_from(["tugtool", "report", "compiling"]).is_err());
        assert!(Cli::try_parse_from(["tugtool", "progress", "compiling"]).is_err());
        assert!(Cli::try_parse_from(["tugtool", "run", "runners"]).is_err());
    }

    /// **`--plan` is gone, and its absence is a refusal rather than a
    /// shrug.** The kind is derived from the arc's documents now, so a flag
    /// naming one would be a second source of truth; clap saying so out loud
    /// is the visible reason [L31] asks for.
    #[test]
    fn arc_run_refuses_the_retired_plan_flag() {
        let err = Cli::try_parse_from(["tugtool", "arc", "run", "demo", "--plan"])
            .err()
            .expect("--plan must not parse");
        assert_eq!(err.kind(), clap::error::ErrorKind::UnknownArgument);

        Cli::try_parse_from(["tugtool", "arc", "run", "demo"]).expect("the bare verb still parses");
    }

    /// **`--frame-phases` is an instrument**, so it refuses the quiet reading
    /// of record, and a second sampler attached to the same process.
    #[test]
    fn settle_frame_phases_refuses_quiet_instruments_and_sample() {
        let base = [
            "tugtool",
            "deck",
            "motion",
            "settle",
            "--gesture",
            "fold",
            "--frame-phases",
        ];
        for other in ["--quiet-instruments", "--sample"] {
            let mut argv = base.to_vec();
            argv.push(other);
            let err = Cli::try_parse_from(argv)
                .err()
                .unwrap_or_else(|| panic!("--frame-phases beside {other} must not parse"));
            assert_eq!(
                err.kind(),
                clap::error::ErrorKind::ArgumentConflict,
                "{other}"
            );
        }
        let mut with_chains = base.to_vec();
        with_chains.extend(["--chains", "--tasks"]);
        Cli::try_parse_from(with_chains).expect("--frame-phases sits beside --chains and --tasks");
    }
}
