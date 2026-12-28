//! `tugcast keeper-replay` — a recorded day of work, replayed through the
//! cycle keeper on real model turns.
//!
//! A script names a project whose briefs and transcripts are on this machine
//! and the moments of its day: a brief written, a run of arcs stated, an arc
//! opened or joined, a request to keep a cycle. The replay builds a scratch
//! store, acts each moment out through the core functions the door, the brief
//! skill and the statement follower call, and after each one tends the
//! subjects its work-log lines name through the same `tend` the feed calls.
//! At the end of the day it chooses the turns shown for each arc an
//! expectation speaks of, and for no other, since each is a model turn. Then
//! it prints the cycle the day produced and scores it against the script's
//! expectations.
//!
//! Nothing outside `--scratch` is written. The briefs are copied in, the
//! transcripts are read where they lie, and the machine's session index is
//! opened read-only, as every reader of it does. Every session a moment
//! names is looked up in the ledger of the instance that recorded it, read-only,
//! before anything is acted out: a private session, or one no ledger here
//! answers for, refuses the run, since nothing of a private session is replayed.
//!
//! A day recorded before every arc had a brief of its own names one brief for
//! several arcs, which the records now refuse. The replay gives each arc after
//! the first a copy of the brief under the arc's name ([`OwnBriefs`]), so the
//! day is the one that would be recorded now.

use std::collections::BTreeMap;
use std::fs;
use std::io::Write;
use std::path::{Path, PathBuf};
use std::sync::Arc;

use parking_lot::Mutex;

use serde::Deserialize;
use tugarc_core::cycle::{CycleView, PlaceArc, PlaceBrief, cycles, place_arc, place_brief};
use tugarc_core::excerpt::{PickSubject, entry_pick};
use tugarc_core::keeper::Subject;
use tugarc_core::sketch::{Written, find_sketch, record_arc_sketch, record_free_sketch};
use tugarc_core::statement::{read_answer, state_arcs};
use tugarc_core::work_log::{self, By, Privacy, WorkKind, WorkObject};
use tugcore::claude_home::ClaudeHome;
use tugcore::instance::Paths;
use tugcore::transcript_source::{SCANNED_ENGINES, history_path};

use super::keeper::excerpt::PickFor;
use super::keeper::{KeeperPipeline, Tended, subjects_for, wakes_keeper};
use super::{keeper_agent, operator};
use crate::cli::KeeperReplayArgs;
use crate::session_ledger::SessionLedger;
use crate::shared_agent::SharedAgentPool;

/// A recorded day: the project it happened in, what happened, and what the
/// keeper should have made of it.
#[derive(Debug, Clone, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Script {
    pub project: PathBuf,
    pub moments: Vec<Moment>,
    #[serde(default)]
    pub expect: Expect,
}

/// One thing that happened, in the order it happened.
#[derive(Debug, Clone, Deserialize)]
#[serde(tag = "do", rename_all = "kebab-case", deny_unknown_fields)]
pub enum Moment {
    /// A brief written up and placed, as the brief skill does.
    Brief {
        path: String,
        session: Option<String>,
        sketch: Option<String>,
        name: Option<String>,
    },
    /// A session's turn read for the run of arcs it states.
    State { session: String, turn: u32 },
    /// An arc opened at the door on a brief.
    Open {
        arc: String,
        brief: String,
        session: Option<String>,
        sketch: Option<String>,
        name: Option<String>,
    },
    /// An arc joined.
    Join { arc: String },
    /// A request that the keeper look at a cycle again.
    Keep { cycle: String, note: Option<String> },
}

impl Script {
    /// Every session a moment names, each once, in the order first named.
    fn sessions(&self) -> Vec<&str> {
        let mut out: Vec<&str> = Vec::new();
        for moment in &self.moments {
            let session = match moment {
                Moment::Brief { session, .. } | Moment::Open { session, .. } => session.as_deref(),
                Moment::State { session, .. } => Some(session.as_str()),
                Moment::Join { .. } | Moment::Keep { .. } => None,
            };
            if let Some(s) = session.filter(|s| !out.contains(s)) {
                out.push(s);
            }
        }
        out
    }
}

impl Moment {
    fn verb(&self) -> &'static str {
        match self {
            Moment::Brief { .. } => "brief",
            Moment::State { .. } => "state",
            Moment::Open { .. } => "open",
            Moment::Join { .. } => "join",
            Moment::Keep { .. } => "keep",
        }
    }
}

/// What must hold at the end, and what is read without failing the run.
#[derive(Debug, Clone, Default, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Expect {
    #[serde(default)]
    pub must: Vec<Expectation>,
    #[serde(default)]
    pub reading: Vec<Expectation>,
}

/// One claim about the run's cycle. Each field present is part of the claim.
#[derive(Debug, Clone, Default, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Expectation {
    pub name: Option<String>,
    /// The sketch letter the sketch fields speak of.
    pub sketch: Option<String>,
    pub written: Option<String>,
    pub source_session: Option<String>,
    pub source_turns_include: Option<Vec<u32>>,
    /// Arcs that are unlisted entries of the run.
    pub unlisted_on_run: Option<Vec<String>>,
    /// The run's unopened arcs, in entry order: the list, less any of its arcs
    /// queued on another cycle.
    pub queue: Option<Vec<String>>,
    /// Arcs the run's stale note names.
    pub stale_names: Option<Vec<String>>,
    /// The arc the excerpt fields speak of, on whichever cycle holds it: turns
    /// were chosen for how it came about.
    pub excerpt: Option<String>,
    /// The fewest and the most turns chosen, inclusive.
    pub excerpt_turns: Option<[usize; 2]>,
    pub excerpt_turns_include: Option<Vec<usize>>,
}

impl Expectation {
    fn label(&self) -> String {
        if let Some(name) = &self.name {
            return name.clone();
        }
        if let Some(letter) = &self.sketch {
            return if self.source_turns_include.is_some() {
                format!("sketch-{letter}-turns")
            } else {
                format!("sketch-{letter}-grounded")
            };
        }
        if let Some(arc) = &self.excerpt {
            return if self.excerpt_turns_include.is_some() {
                format!("excerpt-{arc}-turns")
            } else {
                format!("excerpt-{arc}")
            };
        }
        if self.unlisted_on_run.is_some() {
            "unlisted-on-run".into()
        } else if self.queue.is_some() {
            "queue".into()
        } else if self.stale_names.is_some() {
            "stale-names".into()
        } else {
            "empty".into()
        }
    }
}

/// The line the replay prints when the day's project is not here.
pub const NOT_HERE: &str = "liven's records are not on this machine";

pub async fn run(args: &KeeperReplayArgs) -> i32 {
    let script: Script = match fs::read_to_string(&args.script)
        .map_err(|e| e.to_string())
        .and_then(|text| serde_json::from_str(&text).map_err(|e| e.to_string()))
    {
        Ok(script) => script,
        Err(e) => {
            eprintln!("keeper-replay: cannot read {}: {e}", args.script.display());
            return 1;
        }
    };
    let model = args
        .model
        .clone()
        .unwrap_or_else(|| keeper_agent::DEFAULT_MODEL.to_string());
    let pool = keeper_agent::build_pool(Arc::new(move || model.clone()));
    let mut out = std::io::stdout();
    replay(
        &script,
        &args.scratch,
        pool,
        ClaudeHome::from_env(),
        ReplaySessions {
            index: tugcore::instance::session_index_db_path(),
            private: &|session: &str| {
                tugcore::session_finder::session_private(
                    session,
                    &tugcore::instance::session_index_db_path(),
                    &tugcore::instance::base_data_dir(),
                )
            },
        },
        args.show_rounds,
        &mut out,
    )
    .await
}

/// Where the replay reads about sessions: the machine's session index, and
/// whether a session is private, which the real ledger that recorded it says.
pub struct ReplaySessions<'a> {
    pub index: PathBuf,
    /// `Some(true)` private, `Some(false)` public, `None` unanswered.
    pub private: &'a (dyn Fn(&str) -> Option<bool> + Sync),
}

/// Act the script out under `scratch` and print the run and its verdict to
/// `out`. Returns the exit code.
pub async fn replay(
    script: &Script,
    scratch: &Path,
    pool: Arc<SharedAgentPool>,
    claude_home: ClaudeHome,
    sessions: ReplaySessions<'_>,
    show_rounds: bool,
    out: &mut dyn Write,
) -> i32 {
    let ReplaySessions {
        index: session_index,
        private,
    } = sessions;
    let mut say = |line: &str| {
        let _ = writeln!(out, "{line}");
    };
    if !script.project.is_dir() {
        say(NOT_HERE);
        return 0;
    }
    let project = scratch.join("project");
    let paths = Paths::under(&scratch.join("state"));
    for session in script.sessions() {
        match private(session) {
            Some(false) => {}
            Some(true) => {
                say(&format!(
                    "error setup: session {session} is private, and a private session is never replayed"
                ));
                return 1;
            }
            None => {
                say(&format!(
                    "error setup: no ledger on this machine says whether session {session} is private, so it is not replayed"
                ));
                return 1;
            }
        }
    }
    if let Err(e) = copy_briefs(&script.project, &project) {
        say(&format!("error setup: the briefs could not be copied: {e}"));
        return 1;
    }
    let ledger =
        match SessionLedger::open_with_claude_home(scratch.join("sessions.db"), claude_home) {
            Ok(ledger) => Arc::new(ledger),
            Err(e) => {
                say(&format!(
                    "error setup: the scratch ledger would not open: {e}"
                ));
                return 1;
            }
        };
    let rounds: Arc<Mutex<Vec<String>>> = Arc::default();
    let sink = Arc::clone(&rounds);
    let pipeline = KeeperPipeline {
        ctx: Arc::new(operator::OperatorContext {
            ledger: Arc::clone(&ledger),
            shell_ledger: None,
            bootstrap_project_dir: project.clone(),
            attachments_dir: scratch.join("attachments"),
            query_expansion: None,
            prompt_ledger: None,
            session_index_path: session_index,
            docs_dir: None,
            semantic: None,
        }),
        pool,
        ledger: Arc::clone(&ledger),
        enabled: Arc::new(|| true),
        paths: Arc::new(paths.clone()),
        rounds: show_rounds
            .then(|| Arc::new(move |line: &str| sink.lock().push(line.to_owned())) as _),
        failed_picks: Arc::default(),
    };
    // Turns are chosen only from sessions the ledger has on record, so the
    // scratch one is given the day's.
    for session in script.sessions() {
        let project = script.project.to_string_lossy();
        // The script names a session and no engine: it is the one that holds
        // the session's history. With none on disk either will do, since
        // there is nothing to read.
        let engine = SCANNED_ENGINES
            .iter()
            .copied()
            .find(|&engine| {
                history_path(engine, ledger.history_roots(), &project, session).is_file()
            })
            .unwrap_or_default();
        if let Err(e) = ledger.record_spawn(
            engine, session, "replay", &project, session, 0, session, None,
        ) {
            say(&format!(
                "error setup: session {session} was not put on record: {e}"
            ));
            return 1;
        }
    }

    let mut all_ran = true;
    let mut read = 0;
    let mut briefs = OwnBriefs::default();
    for (i, moment) in script.moments.iter().enumerate() {
        let label = format!("{}-{}", i + 1, moment.verb());
        match act(
            &paths,
            &project,
            &script.project,
            &ledger,
            &mut briefs,
            moment,
        ) {
            Ok(note) => say(&format!("ok {label}{note}")),
            Err(e) => {
                all_ran = false;
                say(&format!("error {label}: {e}"));
                continue;
            }
        }
        let text =
            fs::read_to_string(work_log::work_log_path(&paths, &project)).unwrap_or_default();
        let lines = work_log::read_lines(&text);
        for line in lines.iter().skip(read) {
            if !wakes_keeper(line.kind) {
                continue;
            }
            for (subject, asked) in subjects_for(&paths, &project, line) {
                let tended = pipeline.tend(&project, &subject, asked.as_ref()).await;
                say(&format!(
                    "  tended {}: {}",
                    subject_name(&subject),
                    tended_name(&tended)
                ));
                for line in rounds.lock().drain(..) {
                    say(&format!("    {line}"));
                }
            }
        }
        read = lines.len();
    }

    let named = script.expect.must.iter().chain(&script.expect.reading);
    let mut arcs: Vec<&String> = Vec::new();
    for arc in named.filter_map(|e| e.excerpt.as_ref()) {
        if !arcs.contains(&arc) {
            arcs.push(arc);
        }
    }
    for arc in arcs {
        let Some(pick) = pick_of(&paths, &project, arc) else {
            say(&format!("  no entry of arc {arc} to choose turns for"));
            continue;
        };
        let picked = pipeline.pick(&project, &pick).await;
        say(&format!("  chose for arc {arc}: {picked:?}"));
        for line in rounds.lock().drain(..) {
            say(&format!("    {line}"));
        }
    }

    let records = cycles(&paths, &project);
    let reader = tugarc_core::waits::CycleViews::for_checkout(&paths, &project);
    let views: Vec<CycleView> = records.iter().map(|r| reader.view(r)).collect();
    let run = views
        .iter()
        .max_by_key(|v| v.entries.iter().filter(|e| e.entry.listed).count());
    if let Some(run) = run {
        for line in render(&paths, run) {
            say(&line);
        }
    } else {
        say("  no cycle");
    }

    let (mut held, mut read_held) = (0, 0);
    for expectation in &script.expect.must {
        let holds = run.is_some_and(|run| check(&paths, run, &views, expectation));
        held += usize::from(holds);
        let word = if holds { "ok" } else { "fail" };
        say(&format!("{word} must:{}", expectation.label()));
    }
    for expectation in &script.expect.reading {
        let holds = run.is_some_and(|run| check(&paths, run, &views, expectation));
        read_held += usize::from(holds);
        let word = if holds { "ok" } else { "skip" };
        say(&format!("{word} reading:{}", expectation.label()));
    }
    let must = script.expect.must.len();
    say(&format!(
        "VERDICT: {held}/{must} must, {read_held}/{} reading",
        script.expect.reading.len()
    ));
    i32::from(!(all_ran && held == must))
}

/// The entry of arc `arc`, on whichever cycle has it.
fn pick_of(paths: &Paths, project: &Path, arc: &str) -> Option<PickFor> {
    cycles(paths, project).iter().find_map(|record| {
        let entry = record.entries.iter().find(|e| {
            e.arc.as_ref().is_some_and(|a| a.name == arc) || e.arc_name.as_deref() == Some(arc)
        })?;
        Some(PickFor {
            cycle: record.id.clone(),
            on: PickSubject::Entry { n: entry.n },
        })
    })
}

/// The session a moment is acted by.
fn by(session: Option<&str>, turn: Option<u32>) -> By {
    By {
        session: session.map(str::to_owned),
        turn,
        privacy: Privacy::Public,
        segments: Vec::new(),
    }
}

/// The brief each arc of the day runs on, by the arc's name: the one it was
/// recorded with, or a copy of it when an earlier arc has that one.
#[derive(Default)]
struct OwnBriefs(BTreeMap<String, String>);

impl OwnBriefs {
    /// The brief `arc` runs on, recorded as `brief`. A copy is written into
    /// the scratch project the first time it is asked for, without the id
    /// line that would make it the same brief.
    fn of(&mut self, project: &Path, arc: &str, brief: &str) -> Result<String, String> {
        if let Some(own) = self.0.get(arc) {
            return Ok(own.clone());
        }
        let own = if self.0.values().any(|taken| taken == brief) {
            let own = format!("briefs/{arc}-own-brief.md");
            let text = fs::read_to_string(project.join(brief))
                .map_err(|e| format!("could not read {brief}: {e}"))?;
            let text: String = text
                .split_inclusive('\n')
                .filter(|line| !line.starts_with("<!-- tug-brief:"))
                .collect();
            fs::write(project.join(&own), text)
                .map_err(|e| format!("could not write {own}: {e}"))?;
            own
        } else {
            brief.to_owned()
        };
        self.0.insert(arc.to_owned(), own.clone());
        Ok(own)
    }

    /// `text` with each `/arc <name> @<brief>` line naming the arc's own
    /// brief.
    fn restate(&mut self, project: &Path, text: &str) -> Result<String, String> {
        let mut out = String::new();
        for line in text.split_inclusive('\n') {
            let mut words = line
                .split_whitespace()
                .map(|w| w.trim_matches('`'))
                .skip_while(|w| *w != "/arc")
                .skip(1);
            let named = words
                .next()
                .zip(words.next().and_then(|b| b.strip_prefix('@')));
            match named {
                Some((arc, brief)) => {
                    let own = self.of(project, arc, brief)?;
                    out.push_str(&line.replace(&format!("@{brief}"), &format!("@{own}")));
                }
                None => out.push_str(line),
            }
        }
        Ok(out)
    }
}

/// Act one moment out. `Ok` carries a note for the moment's line.
fn act(
    paths: &Paths,
    project: &Path,
    source: &Path,
    ledger: &SessionLedger,
    briefs: &mut OwnBriefs,
    moment: &Moment,
) -> Result<String, String> {
    match moment {
        Moment::Brief {
            path,
            session,
            sketch,
            name,
        } => {
            let by = by(session.as_deref(), None);
            let sketch = match sketch.as_deref() {
                Some("from-brief") => Some(
                    record_free_sketch(
                        paths,
                        project,
                        &brief_sketch(project, path),
                        None,
                        &by,
                        Written::AtTheTime,
                    )
                    .map_err(|e| e.to_string())?
                    .id,
                ),
                Some(other) => return Err(format!("unknown sketch {other:?}")),
                None => None,
            };
            let placed = place_brief(
                paths,
                project,
                PlaceBrief {
                    brief: path,
                    sketch: sketch.as_deref(),
                    from_brief: None,
                    propose: None,
                    cycle: None,
                    name: name.as_deref(),
                    waits: Vec::new(),
                    waits_on: Vec::new(),
                    note: None,
                    entry: None,
                    by: &by,
                },
            )
            .map_err(|e| e.to_string())?;
            Ok(format!(" (cycle {})", placed.cycle))
        }
        Moment::State { session, turn } => {
            let source_dir = source.to_string_lossy();
            let path = ledger
                .segment_history(session, &source_dir)
                .ok_or_else(|| format!("session {session} runs on an engine this build lacks"))?;
            let transcript = tugcore::session_transcript::read(&path);
            let text = transcript
                .turns
                .iter()
                .find(|t| t.number == *turn as usize)
                .map(|t| t.assistant.join("\n\n"))
                .ok_or_else(|| format!("session {session} has no turn {turn}"))?;
            let text = briefs.restate(project, &text)?;
            let Some((statement, _)) = read_answer(&text) else {
                return Ok(" (no statement)".into());
            };
            let stated = state_arcs(paths, project, &statement, &by(Some(session), Some(*turn)))
                .map_err(|e| e.to_string())?;
            Ok(format!(" ({stated:?})").chars().take(160).collect())
        }
        Moment::Open {
            arc,
            brief,
            session,
            sketch,
            name,
        } => {
            let by = by(session.as_deref(), None);
            let brief = &briefs.of(project, arc, brief)?;
            tugarc_core::append_arc_start(
                paths,
                project,
                arc,
                &format!(".tug/arcs/{arc}/brief.md"),
            )
            .map_err(|e| e.to_string())?;
            if let Some(session) = session {
                tugarc_core::append_arc_stage(
                    paths,
                    project,
                    arc,
                    tugarc_core::ArcStage::Implement,
                    session,
                    None,
                )
                .map_err(|e| e.to_string())?;
            }
            let sketch = match sketch.as_deref() {
                Some("from-brief") => {
                    let dir = tugarc_core::ops::documents_dir(project, arc);
                    fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
                    fs::write(dir.join("sketch.md"), brief_sketch(project, brief))
                        .map_err(|e| e.to_string())?;
                    Some(
                        record_arc_sketch(paths, project, arc, &by, Written::AtTheTime)
                            .map_err(|e| e.to_string())?
                            .id,
                    )
                }
                Some(other) => return Err(format!("unknown sketch {other:?}")),
                None => None,
            };
            let placed = place_arc(
                paths,
                project,
                PlaceArc {
                    arc,
                    brief,
                    sketch: sketch.as_deref(),
                    name: name.as_deref(),
                    by: &by,
                },
            )
            .map_err(|e| e.to_string())?;
            Ok(format!(" (cycle {})", placed.cycle))
        }
        Moment::Join { arc } => {
            tugarc_core::append_arc_log(paths, project, arc, "0000000", "joined")
                .map_err(|e| e.to_string())?;
            Ok(String::new())
        }
        Moment::Keep { cycle, note } => {
            let id = if cycle == "run" {
                cycles(paths, project)
                    .iter()
                    .max_by_key(|r| r.entries.iter().filter(|e| e.listed).count())
                    .map(|r| r.id.clone())
                    .ok_or("there is no cycle to keep")?
            } else {
                cycle.clone()
            };
            let detail = match note {
                Some(note) => serde_json::json!({ "note": note }),
                None => serde_json::json!({}),
            };
            work_log::append(
                paths,
                project,
                WorkKind::CycleKeep,
                WorkObject::Cycle {
                    cycle: id.clone(),
                    n: 0,
                },
                detail,
                &By::none(),
            )
            .map_err(|e| e.to_string())?;
            Ok(format!(" (cycle {id})"))
        }
    }
}

/// A sketch written from a brief rather than from a conversation, which is
/// what the door and the brief skill wrote before the keeper filled one in.
fn brief_sketch(project: &Path, brief: &str) -> String {
    let title = fs::read_to_string(project.join(brief))
        .ok()
        .and_then(|text| tugarc_core::ops::first_heading(&text))
        .unwrap_or_else(|| brief.to_owned());
    format!("# Sketch\n\n{title}.\n\nSource: brief {brief}\n")
}

/// Copy the project's `briefs/` into the scratch project.
fn copy_briefs(from: &Path, to: &Path) -> std::io::Result<()> {
    let target = to.join("briefs");
    fs::create_dir_all(&target)?;
    let Ok(read) = fs::read_dir(from.join("briefs")) else {
        return Ok(());
    };
    for entry in read.flatten() {
        let path = entry.path();
        if path.is_file() {
            fs::copy(&path, target.join(entry.file_name()))?;
        }
    }
    Ok(())
}

fn subject_name(subject: &Subject) -> String {
    match subject {
        Subject::Cycle(id) => format!("cycle {id}"),
        Subject::Held(session) => format!("held list {session}"),
    }
}

fn tended_name(tended: &Tended) -> String {
    match tended {
        Tended::Absent => "absent".into(),
        Tended::Closed => "closed".into(),
        Tended::Shelved => "shelved".into(),
        Tended::Settled => "settled".into(),
        Tended::Off => "off".into(),
        Tended::Failed(e) => format!("failed: {e}"),
        Tended::Ran {
            returned,
            applied,
            dropped,
        } => format!("ran: {returned} named, {applied} applied, {dropped} dropped"),
    }
}

/// The run's cycle, its sketches' sources and its log, one line apiece.
fn render(paths: &Paths, view: &CycleView) -> Vec<String> {
    let mut lines = vec![format!(
        "  {}  {}  {}{}",
        view.id,
        view.name,
        view.count_text(),
        if view.closed { "  closed" } else { "" }
    )];
    for sketch in &view.sketches {
        lines.push(format!("  {}  sketch {}", sketch.letter, sketch.id));
        if let Some((_, record)) = find_sketch(paths, &sketch.id).into_iter().next() {
            let written = match record.written {
                Written::AtTheTime => "at-the-time",
                Written::Afterwards => "afterwards",
            };
            lines.push(format!("       written {written}"));
            for source in record.sources.unwrap_or_default() {
                lines.push(format!(
                    "       source {} turn {}",
                    source.session, source.turn
                ));
            }
        }
    }
    for entry in &view.entries {
        let arc = entry
            .entry
            .arc
            .as_ref()
            .map(|a| a.name.clone())
            .or_else(|| entry.entry.arc_name.clone())
            .unwrap_or_default();
        lines.push(format!(
            "  {}  {}  {}  arc {}{}",
            entry.entry.n,
            entry.state.as_str(),
            entry.entry.brief,
            arc,
            if entry.entry.listed { "" } else { "  unlisted" }
        ));
    }
    if let Some(stale) = &view.stale {
        lines.push(format!("  stale: landed {:?}", stale.landed));
    }
    for act in &view.acts {
        lines.push(format!("  act {} {}: {}", act.at, act.kind, act.what));
    }
    lines
}

/// Whether `expectation` holds of the run's cycle.
fn check(paths: &Paths, run: &CycleView, all: &[CycleView], expectation: &Expectation) -> bool {
    let mut holds = true;
    if let Some(letter) = &expectation.sketch {
        let record = run
            .sketches
            .iter()
            .find(|s| &s.letter == letter)
            .and_then(|s| find_sketch(paths, &s.id).into_iter().next())
            .map(|(_, r)| r);
        let Some(record) = record else {
            return false;
        };
        let sources = record.sources.clone().unwrap_or_default();
        if let Some(written) = &expectation.written {
            let is = match record.written {
                Written::AtTheTime => "at-the-time",
                Written::Afterwards => "afterwards",
            };
            holds &= is == written;
        }
        if let Some(session) = &expectation.source_session {
            holds &= sources.iter().any(|s| &s.session == session);
        }
        if let Some(turns) = &expectation.source_turns_include {
            holds &= turns.iter().all(|t| sources.iter().any(|s| s.turn == *t));
        }
    }
    let arc_of = |entry: &tugarc_core::cycle::EntryView| {
        entry
            .entry
            .arc
            .as_ref()
            .map(|a| a.name.clone())
            .or_else(|| entry.entry.arc_name.clone())
    };
    if let Some(arcs) = &expectation.unlisted_on_run {
        holds &= arcs.iter().all(|name| {
            run.entries
                .iter()
                .any(|e| !e.entry.listed && arc_of(e).as_deref() == Some(name.as_str()))
        });
    }
    if let Some(queue) = &expectation.queue {
        let queued = |view: &CycleView| -> Vec<String> {
            view.entries
                .iter()
                .filter(|e| e.entry.arc.is_none() && e.state.as_str() != "dropped")
                .filter_map(|e| e.entry.arc_name.clone())
                .collect()
        };
        // An arc of the list the statement rules queued on another cycle is
        // that cycle's to hold; the run holds the rest, in the list's order.
        let elsewhere: Vec<String> = all
            .iter()
            .filter(|v| v.id != run.id)
            .flat_map(queued)
            .collect();
        let expected: Vec<String> = queue
            .iter()
            .filter(|name| !elsewhere.contains(name))
            .cloned()
            .collect();
        holds &= queued(run) == expected;
    }
    if let Some(names) = &expectation.stale_names {
        let landed: Vec<String> = run
            .stale
            .as_ref()
            .map(|s| {
                run.entries
                    .iter()
                    .filter(|e| s.landed.contains(&e.entry.n))
                    .filter_map(arc_of)
                    .collect()
            })
            .unwrap_or_default();
        holds &= names.iter().all(|n| landed.contains(n));
    }
    if let Some(arc) = &expectation.excerpt {
        let held = all.iter().find_map(|view| {
            let mut entries = view.entries.iter();
            let entry = entries.find(|e| arc_of(e).as_deref() == Some(arc.as_str()))?;
            Some((view, entry.entry.n))
        });
        let state = tugtool_core::paths::project_state_dir_at(paths, Path::new(&run.project_dir));
        let Some(pick) = held.and_then(|(view, n)| entry_pick(&state, &view.id, n)) else {
            return false;
        };
        let turns: Vec<usize> = pick.came_about.turns.iter().map(|t| t.turn).collect();
        if let Some([least, most]) = expectation.excerpt_turns {
            holds &= (least..=most).contains(&turns.len());
        }
        if let Some(wanted) = &expectation.excerpt_turns_include {
            holds &= wanted.iter().all(|t| turns.contains(t));
        }
    }
    holds
}

#[cfg(test)]
mod tests;
