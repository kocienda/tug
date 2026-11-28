//! The cycle keeper's pipeline: one run over one subject, from the gates to
//! the changes applied.
//!
//! A run holds the subject's tend lock for its whole length, so two Tug
//! instances that both woke for one work-log line tend it one after the
//! other. Inside it, the cheap, mechanical things happen first and need no
//! model: a closed cycle is left alone, the stale note is brought up to date,
//! and the subject's concerns are computed. Only a concern the keeper has not
//! settled before, or a request to keep, spends a model turn, and only while
//! the keeper's switch is on.
//!
//! The model never writes a record. It is shown what Rust composed (Spec
//! S05's sections), asks for verbs to read the sessions behind the work, and
//! names changes from a closed set. Every change is then checked against what
//! this run actually showed the model ([`Shown`]): a turn it was never shown,
//! a private session, or (for a change whose product is the user's words) a
//! turn it never read is dropped before anything is applied. The survivors
//! go to `tugarc_core::keeper::apply`, which checks each against the records
//! under their locks.

use std::collections::BTreeSet;
use std::fmt::Write as _;
use std::path::{Path, PathBuf};
use std::sync::Arc;

use serde_json::Value;
use tokio::sync::mpsc;
use tokio_util::sync::CancellationToken;
use tracing::{debug, info, warn};
use tugarc_core::cycle::{CycleRecord, cycles, view_cycle};
use tugarc_core::keeper::{
    self, Change, Concern, Evidence, Subject, add_settled, concerns, hold_tend, read_settled,
    tend_stale,
};
use tugarc_core::sketch::{find_sketch, latest_text, read_version, sketch_root, want_of};
use tugarc_core::statement::{StatementRecord, statements};
use tugarc_core::work_log::{WorkKind, WorkLine, WorkObject};
use tugcore::instance::Paths;

use super::keeper_agent::{Decision, KEEPER_VERBS, parse_decision};
use super::operator::{
    MAX_RETRIEVAL_ROUNDS, MAX_VERBS_PER_ROUND, OperatorContext, VerbRequest, log_verb, parse_verbs,
    render_results, run_verb,
};
use crate::session_ledger::SessionLedger;
use crate::shared_agent::SharedAgentPool;

/// What the keeper needs to tend: the Operator's verb context, its own pool,
/// this instance's ledger, its switch, and where the records live.
pub struct KeeperPipeline {
    pub ctx: Arc<OperatorContext>,
    pub pool: Arc<SharedAgentPool>,
    pub ledger: Arc<SessionLedger>,
    /// Read at every run: off means no model turn, never no stale pass.
    pub enabled: Arc<dyn Fn() -> bool + Send + Sync>,
    pub paths: Arc<Paths>,
    /// Told each job's raw answer and each verb's outcome, one line apiece,
    /// for an instrument that prints the rounds; the feed passes `None`.
    pub rounds: Option<Arc<RoundSink>>,
}

/// A request to keep a cycle: the note given with `tugtool cycle keep`, and
/// the session and turn that asked.
#[derive(Debug, Clone, Default, PartialEq, Eq)]
pub struct Asked {
    pub note: Option<String>,
    pub session: Option<String>,
    pub turn: Option<u32>,
}

/// How a run ended: the gate that stopped it, or what the model's changes
/// came to.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum Tended {
    /// The cycle is not in this checkout.
    Absent,
    /// The cycle's work is finished; the keeper leaves it alone.
    Closed,
    /// Every concern was settled before and nobody asked.
    Settled,
    /// The keeper's switch is off.
    Off,
    /// The model could not be asked, or its answer could not be read. Nothing
    /// is settled, so the next wake tries again.
    Failed(String),
    /// The model answered: how many changes it named, how many applied, and
    /// how many were dropped before or refused at apply.
    Ran {
        returned: usize,
        applied: usize,
        dropped: usize,
    },
}

/// Maps a session id to one id for its whole line.
type Canon = dyn Fn(&str) -> String + Send + Sync;

/// Takes one line about a run's rounds.
pub type RoundSink = dyn Fn(&str) + Send + Sync;

/// Says whether a session is private. A ledger that cannot answer reads as
/// private, which is the safe failure.
type Private = dyn Fn(&str) -> bool + Send + Sync;

/// Every `(session, turn)` this run showed the model, with sessions put
/// through the line's canonical id so another segment of one line counts as
/// that line.
#[derive(Debug, Clone, Default, PartialEq, Eq)]
pub struct Shown {
    /// Sessions named in any way, a turn or none.
    sessions: BTreeSet<String>,
    /// Pairs named with a turn.
    pairs: BTreeSet<(String, u32)>,
    /// Pairs a `session.transcript` result of this run returned.
    read: BTreeSet<(String, u32)>,
}

impl Shown {
    /// A session and, when known, its turn, as named in the input or a result.
    pub fn name(&mut self, canon: &Canon, session: &str, turn: Option<u32>) {
        let session = canon(session);
        if let Some(turn) = turn {
            self.pairs.insert((session.clone(), turn));
        }
        self.sessions.insert(session);
    }

    /// A turn whose text a transcript result returned.
    pub fn mark_read(&mut self, canon: &Canon, session: &str, turn: u32) {
        self.name(canon, session, Some(turn));
        self.read.insert((canon(session), turn));
    }

    /// Whether `evidence` names something shown: its pair, or, with no turn,
    /// its session.
    pub fn admits(&self, canon: &Canon, evidence: &Evidence) -> bool {
        let session = canon(&evidence.session);
        match evidence.turn {
            Some(turn) => self.pairs.contains(&(session, turn)),
            None => self.sessions.contains(&session),
        }
    }

    /// Whether `evidence` names a turn this run read.
    pub fn was_read(&self, canon: &Canon, evidence: &Evidence) -> bool {
        evidence
            .turn
            .is_some_and(|turn| self.read.contains(&(canon(&evidence.session), turn)))
    }

    /// Add what one verb's result showed: a transcript's turns, read, and a
    /// semantic hit's session and turn.
    fn absorb(&mut self, canon: &Canon, verb: &str, value: &Value) {
        match verb {
            "session.transcript" => {
                let Some(session) = value.get("session_id").and_then(Value::as_str) else {
                    return;
                };
                for turn in value
                    .get("turns")
                    .and_then(Value::as_array)
                    .into_iter()
                    .flatten()
                    .filter_map(Value::as_u64)
                {
                    self.mark_read(canon, session, turn as u32);
                }
            }
            "search.semantic" => {
                for hit in value
                    .get("hits")
                    .and_then(Value::as_array)
                    .into_iter()
                    .flatten()
                {
                    let session = hit.get("session_id").and_then(Value::as_str);
                    let turn = hit.get("turn").and_then(Value::as_u64);
                    if let (Some(session), Some(turn)) = (session, turn) {
                        self.name(canon, session, Some(turn as u32));
                    }
                }
            }
            _ => {}
        }
    }
}

/// What the input is composed from.
pub struct Material<'a> {
    pub paths: &'a Paths,
    pub repo: &'a Path,
    pub subject: &'a Subject,
    pub asked: Option<&'a Asked>,
    /// The concerns to show: the unsettled ones, or all of them when asked.
    pub concerns: &'a [(Concern, bool)],
    pub private: &'a Private,
    pub canon: &'a Canon,
}

/// The input both jobs read (Spec S05), every section under its fixed header,
/// with every pair it names put into `shown`. A private session appears in
/// no section. `concerns` pairs each concern with whether it was settled
/// before.
pub fn compose_input(m: &Material<'_>, shown: &mut Shown) -> String {
    let mut out = String::new();
    let public = |session: &str| !(m.private)(session);
    let record = match m.subject {
        Subject::Cycle(id) => cycles(m.paths, m.repo).into_iter().find(|r| &r.id == id),
        Subject::Held(_) => None,
    };

    out.push_str("KEEPING:\n");
    match (m.subject, &record) {
        (Subject::Cycle(id), Some(r)) => {
            let _ = writeln!(out, "cycle {id} \"{}\" in {}", r.name, r.project_dir);
        }
        (Subject::Cycle(id), None) => {
            let _ = writeln!(out, "cycle {id}");
        }
        (Subject::Held(session), _) => {
            let _ = writeln!(
                out,
                "the held list of session {session} in {}",
                m.repo.display()
            );
        }
    }

    if let Some(asked) = m.asked {
        out.push_str("\nASKED:\n");
        let note = asked.note.as_deref().unwrap_or("(no note)");
        let _ = write!(out, "{note}");
        if let Some(session) = asked.session.as_deref().filter(|s| public(s)) {
            let _ = write!(out, " (session {session}");
            if let Some(turn) = asked.turn {
                let _ = write!(out, " turn {turn}");
            }
            out.push(')');
            shown.name(m.canon, session, asked.turn);
        }
        out.push('\n');
    }

    out.push_str("\nCONCERNS:\n");
    if m.concerns.is_empty() {
        out.push_str("(none)\n");
    }
    for (concern, settled) in m.concerns {
        let _ = write!(out, "- {}: {}", concern.kind, concern.detail);
        if *settled {
            out.push_str(" (looked at before)");
        }
        out.push('\n');
    }

    out.push_str("\nENTRIES:\n");
    match &record {
        Some(r) => compose_entries(m, r, shown, &mut out),
        None => out.push_str("(none)\n"),
    }

    out.push_str("\nSKETCHES:\n");
    match &record {
        Some(r) => compose_sketches(m, r, shown, &mut out),
        None => out.push_str("(none)\n"),
    }

    out.push_str("\nLISTS:\n");
    let lists: Vec<StatementRecord> = statements(m.paths, m.repo)
        .into_iter()
        .filter(|s| public(&s.session))
        .filter(|s| match m.subject {
            Subject::Held(session) => &s.session == session,
            Subject::Cycle(id) => s.arcs.iter().any(|a| a.cycle.as_deref() == Some(id)),
        })
        .collect();
    if lists.is_empty() {
        out.push_str("(none)\n");
    }
    for list in &lists {
        let _ = write!(out, "- session {}", list.session);
        if let Some(turn) = list.turn {
            let _ = write!(out, " turn {turn}");
        }
        let arcs: Vec<String> = list
            .arcs
            .iter()
            .map(|a| {
                let mut arc = format!("{} on {}", a.name, a.brief);
                if a.is_held() {
                    arc.push_str(" (held)");
                }
                arc
            })
            .collect();
        let _ = writeln!(out, ": {}", arcs.join(", "));
        shown.name(m.canon, &list.session, list.turn);
    }

    out.push_str("\nELSEWHERE:\n");
    let elsewhere = compose_elsewhere(m, shown);
    if elsewhere.is_empty() {
        out.push_str("(none)\n");
    }
    out.push_str(&elsewhere);

    out.push_str("\nPINS:\n");
    let pins = record
        .as_ref()
        .map(|r| r.pins.as_slice())
        .unwrap_or_default();
    if pins.is_empty() {
        out.push_str("(none)\n");
    }
    for pin in pins {
        let _ = write!(out, "- {} on {}", pin.change, pin.key);
        if public(&pin.evidence.session) {
            let _ = write!(out, " (session {}", pin.evidence.session);
            if let Some(turn) = pin.evidence.turn {
                let _ = write!(out, " turn {turn}");
            }
            out.push(')');
        }
        out.push('\n');
    }
    out
}

/// A brief's title, from the first heading of the file on disk.
fn brief_title(repo: &Path, brief: &str) -> Option<String> {
    std::fs::read_to_string(repo.join(brief))
        .ok()
        .and_then(|text| tugarc_core::ops::first_heading(&text))
}

/// The public sessions of an entry's arc's stages, each named once.
fn stage_sessions(stages: &[tugarc_core::arc::ArcStageLine], private: &Private) -> Vec<String> {
    let mut out: Vec<String> = Vec::new();
    for stage in stages {
        if !private(&stage.session_id) && !out.contains(&stage.session_id) {
            out.push(stage.session_id.clone());
        }
    }
    out
}

fn compose_entries(m: &Material<'_>, record: &CycleRecord, shown: &mut Shown, out: &mut String) {
    let view = view_cycle(m.paths, record);
    if view.entries.is_empty() {
        out.push_str("(none)\n");
    }
    for entry in &view.entries {
        let e = &entry.entry;
        let _ = write!(
            out,
            "- {} {}, {}",
            e.n,
            entry.state.as_str(),
            if e.listed { "listed" } else { "unlisted" }
        );
        if let Some(name) = e.arc.as_ref().map(|a| &a.name).or(e.arc_name.as_ref()) {
            let _ = write!(out, ", arc {name}");
        }
        if let Some(listed_as) = &e.listed_as {
            let _ = write!(out, " (listed as {listed_as})");
        }
        if let Some(label) = &e.label {
            let _ = write!(out, ", label \"{label}\"");
        }
        let _ = write!(out, ", brief {}", e.brief);
        if let Some(title) = brief_title(m.repo, &e.brief) {
            let _ = write!(out, " \"{title}\"");
        }
        if let Some(by) = tugarc_core::brief::find_brief(m.paths, &e.brief_id)
            .into_iter()
            .next()
            .and_then(|(_, b)| b.written_by)
            .filter(|s| !(m.private)(s))
        {
            let _ = write!(out, " written by session {by}");
            shown.name(m.canon, &by, None);
        }
        if !e.waits.is_empty() {
            let waits: Vec<String> = e.waits.iter().map(u32::to_string).collect();
            let _ = write!(out, ", waits on {}", waits.join(" "));
        }
        if !e.from.is_empty() {
            let _ = write!(out, ", from {}", e.from.join(" "));
        }
        if let Some(stated) = e.stated_by.as_ref().filter(|s| !(m.private)(&s.session)) {
            let _ = write!(out, ", stated by session {}", stated.session);
            if let Some(turn) = stated.turn {
                let _ = write!(out, " turn {turn}");
            }
            shown.name(m.canon, &stated.session, stated.turn);
        }
        let stages = stage_sessions(&entry.stages, m.private);
        if !stages.is_empty() {
            let _ = write!(out, ", stage sessions {}", stages.join(" "));
            for session in &stages {
                shown.name(m.canon, session, None);
            }
        }
        out.push('\n');
    }
}

fn compose_sketches(m: &Material<'_>, record: &CycleRecord, shown: &mut Shown, out: &mut String) {
    let live: Vec<_> = record
        .sketches
        .iter()
        .filter(|s| s.dropped.is_none())
        .collect();
    if live.is_empty() {
        out.push_str("(none)\n");
    }
    let here = sketch_root(m.paths, m.repo);
    for sketch in live {
        let found = find_sketch(m.paths, &sketch.id)
            .into_iter()
            .map(|(_, r)| r)
            .find(|r| r.dir == here.join(&sketch.id));
        let _ = write!(out, "--- sketch {} (id {})", sketch.letter, sketch.id);
        if let Some(found) = &found {
            let written = match found.written {
                tugarc_core::sketch::Written::AtTheTime => "at the time",
                tugarc_core::sketch::Written::Afterwards => "afterwards",
            };
            let _ = write!(out, ", written {written}");
            if let Some(brief) = found.from_brief.as_deref().and_then(|id| {
                tugarc_core::brief::find_brief(m.paths, id)
                    .into_iter()
                    .next()
            }) {
                let _ = write!(out, ", written from brief {}", brief.1.path);
            }
            let sources: Vec<_> = found
                .sources
                .iter()
                .flatten()
                .filter(|s| !(m.private)(&s.session))
                .collect();
            if !sources.is_empty() {
                let named: Vec<String> = sources
                    .iter()
                    .map(|s| format!("session {} turn {}", s.session, s.turn))
                    .collect();
                let _ = write!(out, ", sources {}", named.join("; "));
                for source in sources {
                    shown.name(m.canon, &source.session, Some(source.turn));
                }
            }
        }
        out.push('\n');
        let text = found
            .as_ref()
            .and_then(|r| read_version(r, None).ok())
            .or_else(|| latest_text(m.paths, m.repo, &sketch.id))
            .unwrap_or_default();
        out.push_str(text.trim_end());
        out.push('\n');
    }
}

/// The `unlisted-elsewhere` candidates the concerns name, each with what the
/// model needs to judge it.
fn compose_elsewhere(m: &Material<'_>, shown: &mut Shown) -> String {
    let mut out = String::new();
    let all = cycles(m.paths, m.repo);
    for (concern, _) in m
        .concerns
        .iter()
        .filter(|(c, _)| c.kind == "unlisted-elsewhere")
    {
        let Some((arc, start)) = concern
            .key
            .strip_prefix("unlisted-elsewhere:")
            .and_then(|k| k.rsplit_once('@'))
        else {
            continue;
        };
        let Some(other) = all.iter().find(|r| {
            r.entries.len() == 1
                && r.entries[0]
                    .arc
                    .as_ref()
                    .is_some_and(|a| a.name == arc && a.created.as_deref() == Some(start))
        }) else {
            continue;
        };
        let view = view_cycle(m.paths, other);
        let Some(entry) = view.entries.first() else {
            continue;
        };
        let e = &entry.entry;
        let _ = write!(
            out,
            "- cycle {} \"{}\": arc {arc}, brief {}",
            other.id, other.name, e.brief
        );
        if let Some(title) = brief_title(m.repo, &e.brief) {
            let _ = write!(out, " \"{title}\"");
        }
        let want = e
            .from
            .first()
            .and_then(|letter| other.sketches.iter().find(|s| &s.letter == letter))
            .and_then(|s| latest_text(m.paths, m.repo, &s.id))
            .and_then(|text| want_of(&text));
        if let Some(want) = want {
            let _ = write!(out, ", sketch: {want}");
        }
        // A joined arc's generation has ended, so the view carries no stages
        // for it; the arc log still names the sessions that worked it, and
        // the model needs one to rest an adopt on.
        let stages = if entry.stages.is_empty() {
            let log =
                std::fs::read_to_string(tugtool_core::paths::arc_log_path_at(m.paths, m.repo))
                    .unwrap_or_default();
            stage_sessions(
                &tugarc_core::arc::generation_stages(&log, arc, Some(start)),
                m.private,
            )
        } else {
            stage_sessions(&entry.stages, m.private)
        };
        if !stages.is_empty() {
            let _ = write!(out, ", stage sessions {}", stages.join(" "));
            for session in &stages {
                shown.name(m.canon, session, None);
            }
        }
        out.push('\n');
    }
    out
}

/// Why a change is dropped before apply, or `None` when it may be applied.
fn drop_reason(change: &Change, shown: &Shown, canon: &Canon, private: &Private) -> Option<String> {
    let evidence = change.evidence();
    if evidence.is_empty() {
        return Some("it names no evidence".into());
    }
    if let Some(e) = evidence
        .iter()
        .find(|e| private(&e.session) || private(&canon(&e.session)))
    {
        return Some(format!("it names private session {}", e.session));
    }
    if let Some(e) = evidence.iter().find(|e| !shown.admits(canon, e)) {
        return Some(format!(
            "session {} turn {:?} was never shown",
            e.session, e.turn
        ));
    }
    let words = matches!(
        change,
        Change::GroundSketch { .. } | Change::FoundCycle { .. }
    );
    if words {
        if let Some(e) = evidence.iter().find(|e| !shown.was_read(canon, e)) {
            return Some(format!(
                "session {} turn {:?} was not read from its transcript",
                e.session, e.turn
            ));
        }
    }
    None
}

/// What the gates found: the concerns with whether each was settled, or the
/// gate that ended the run.
type Gates = Result<Vec<(Concern, bool)>, Tended>;

impl KeeperPipeline {
    /// Hand one line to the rounds sink, when there is one.
    fn round(&self, line: &str) {
        if let Some(sink) = &self.rounds {
            sink(line);
        }
    }

    fn canon(&self) -> Arc<Canon> {
        let ledger = Arc::clone(&self.ledger);
        Arc::new(move |session: &str| {
            ledger
                .line_segments_of(session)
                .into_iter()
                .next()
                .unwrap_or_else(|| session.to_string())
        })
    }

    fn private(&self) -> Arc<Private> {
        let ledger = Arc::clone(&self.ledger);
        Arc::new(move |session: &str| ledger.is_session_private(session).unwrap_or(true))
    }

    /// The verb context of one run: the Operator's, with the cycle's project
    /// as the one a verb means when it names no session, and no query
    /// expansion, which would spend a turn of another pool.
    fn verb_context(&self, root: &Path) -> OperatorContext {
        let ctx = &self.ctx;
        OperatorContext {
            ledger: Arc::clone(&ctx.ledger),
            shell_ledger: ctx.shell_ledger.clone(),
            bootstrap_project_dir: root.to_path_buf(),
            attachments_dir: ctx.attachments_dir.clone(),
            query_expansion: None,
            prompt_ledger: ctx.prompt_ledger.clone(),
            session_index_path: ctx.session_index_path.clone(),
            docs_dir: ctx.docs_dir.clone(),
            semantic: ctx.semantic.clone(),
        }
    }

    /// Tend `subject` of the project at `root` once. `asked` is a request to
    /// keep, which spends a turn even when every concern is settled.
    pub async fn tend(&self, root: &Path, subject: &Subject, asked: Option<&Asked>) -> Tended {
        let stem = subject.file_stem();
        let (paths, repo, held_subject) =
            (Arc::clone(&self.paths), root.to_path_buf(), subject.clone());
        // Held until this function returns, across every await below.
        let _tend = match tokio::task::spawn_blocking(move || {
            hold_tend(&paths, &repo, &held_subject)
        })
        .await
        {
            Ok(Ok(held)) => held,
            Ok(Err(e)) => return Tended::Failed(format!("could not hold {stem}: {e}")),
            Err(e) => return Tended::Failed(format!("the tend lock task failed: {e}")),
        };
        let canon = self.canon();
        let private = self.private();

        let gates = {
            let (paths, repo, subject, canon) = (
                Arc::clone(&self.paths),
                root.to_path_buf(),
                subject.clone(),
                Arc::clone(&canon),
            );
            let asked = asked.is_some();
            let enabled = Arc::clone(&self.enabled);
            tokio::task::spawn_blocking(move || -> Gates {
                if let Subject::Cycle(id) = &subject {
                    let Some(record) = cycles(&paths, &repo).into_iter().find(|r| &r.id == id)
                    else {
                        return Err(Tended::Absent);
                    };
                    if view_cycle(&paths, &record).closed {
                        return Err(Tended::Closed);
                    }
                    if let Err(e) = tend_stale(&paths, &repo, id) {
                        warn!(cycle = %id, error = %e, "cycle keeper: the stale pass failed");
                    }
                }
                let found = concerns(&paths, &repo, &subject, &*canon);
                let settled = read_settled(&paths, &repo, &subject);
                let with: Vec<(Concern, bool)> = found
                    .into_iter()
                    .map(|c| {
                        let was = settled.contains(&c.key);
                        (c, was)
                    })
                    .collect();
                if !asked && with.iter().all(|(_, was)| *was) {
                    return Err(Tended::Settled);
                }
                if !enabled() {
                    return Err(Tended::Off);
                }
                Ok(with)
            })
            .await
        };
        let all = match gates {
            Ok(Ok(all)) => all,
            Ok(Err(gate)) => return gate,
            Err(e) => return Tended::Failed(format!("the gates task failed: {e}")),
        };
        // Unasked, only what is new is shown; asked, everything is, the
        // settled marked as such.
        let shown_concerns: Vec<(Concern, bool)> = all
            .into_iter()
            .filter(|(_, was)| asked.is_some() || !was)
            .collect();
        let keys: Vec<String> = shown_concerns.iter().map(|(c, _)| c.key.clone()).collect();

        let composed = {
            let (paths, repo, subject) =
                (Arc::clone(&self.paths), root.to_path_buf(), subject.clone());
            let (canon, private) = (Arc::clone(&canon), Arc::clone(&private));
            let asked = asked.cloned();
            let concerns = shown_concerns.clone();
            tokio::task::spawn_blocking(move || {
                let mut shown = Shown::default();
                let input = compose_input(
                    &Material {
                        paths: &paths,
                        repo: &repo,
                        subject: &subject,
                        asked: asked.as_ref(),
                        concerns: &concerns,
                        private: &*private,
                        canon: &*canon,
                    },
                    &mut shown,
                );
                (input, shown)
            })
            .await
        };
        let (input, mut shown) = match composed {
            Ok(composed) => composed,
            Err(e) => return Tended::Failed(format!("the compose task failed: {e}")),
        };

        let ctx = self.verb_context(root);
        let raw = match self.pool.run("keeper-retrieve", input.clone()).await {
            Ok(raw) => raw,
            Err(e) => return self.failed(subject, e),
        };
        self.round(&format!("keeper-retrieve: {raw}"));
        let mut requests = parse_verbs(&raw).unwrap_or_else(|| {
            warn!(subject = %stem, "cycle keeper: retrieval named no verbs; deciding from the records alone");
            Vec::new()
        });
        let mut results: Vec<(VerbRequest, Result<Value, String>)> = Vec::new();
        let mut changes = Vec::new();
        let mut unknown = 0;
        for round in 1..=MAX_RETRIEVAL_ROUNDS {
            requests.truncate(MAX_VERBS_PER_ROUND);
            for request in requests {
                let started = std::time::Instant::now();
                let outcome = if KEEPER_VERBS.contains(&request.verb.as_str()) {
                    run_verb(&ctx, &request.verb, &request.args).await
                } else {
                    Err(format!("{} is not one of the keeper's verbs", request.verb))
                };
                log_verb(round, &request, &outcome, started.elapsed());
                self.round(&match &outcome {
                    Ok(value) => format!("verb {} {}: {value}", request.verb, request.args),
                    Err(e) => format!("verb {} {}: error: {e}", request.verb, request.args),
                });
                if let Ok(value) = &outcome {
                    shown.absorb(&*canon, &request.verb, value);
                }
                results.push((request, outcome));
            }
            let decide_input = format!("{input}\nVERB RESULTS:\n{}", render_results(&results));
            let raw = match self.pool.run("keeper-decide", decide_input).await {
                Ok(raw) => raw,
                Err(e) => return self.failed(subject, e),
            };
            self.round(&format!("keeper-decide: {raw}"));
            match parse_decision(&raw) {
                Some(Decision::Changes {
                    changes: named,
                    dropped,
                }) => {
                    changes = named;
                    unknown = dropped;
                    break;
                }
                Some(Decision::More(more)) if round < MAX_RETRIEVAL_ROUNDS => requests = more,
                Some(Decision::More(_)) => {
                    warn!(subject = %stem, "cycle keeper: asked for more after its last round; changing nothing");
                    break;
                }
                None => {
                    warn!(
                        subject = %stem,
                        raw = %raw.chars().take(400).collect::<String>(),
                        "cycle keeper: unreadable decision",
                    );
                    return Tended::Failed("the deciding job's answer could not be read".into());
                }
            }
        }

        let returned = changes.len() + unknown;
        let mut survivors = Vec::new();
        let mut dropped = unknown;
        for change in changes {
            match drop_reason(&change, &shown, &*canon, &*private) {
                Some(reason) => {
                    warn!(subject = %stem, change = change.kind(), reason = %reason, "cycle keeper: change dropped");
                    self.round(&format!("dropped {}: {reason}", change.kind()));
                    dropped += 1;
                }
                None => survivors.push(change),
            }
        }

        let applied = if survivors.is_empty() {
            Vec::new()
        } else {
            let (paths, repo, subject) =
                (Arc::clone(&self.paths), root.to_path_buf(), subject.clone());
            let (ledger, private) = (Arc::clone(&self.ledger), Arc::clone(&private));
            let index = self.ctx.session_index_path.clone();
            match tokio::task::spawn_blocking(move || {
                let env = tugcore::session_finder::FinderEnv {
                    sessions_db: None,
                    index_db: index,
                    claude_home: ledger.claude_home().clone(),
                    instance: tugcore::instance::instance_id().unwrap_or_default(),
                };
                let words = move |session: &str, turn: u32| -> Option<String> {
                    let has_row = ledger.get(session).ok().flatten().is_some();
                    if !has_row || private(session) {
                        return None;
                    }
                    tugarc_core::sketch::turn_words(session, turn, &env)
                };
                keeper::apply(&paths, &repo, &subject, survivors, &words)
            })
            .await
            {
                Ok(applied) => applied,
                Err(e) => return Tended::Failed(format!("the apply task failed: {e}")),
            }
        };
        let mut count = 0;
        let mut founded: Vec<String> = Vec::new();
        for a in &applied {
            match &a.outcome {
                Ok(_) => {
                    count += 1;
                    founded.extend(a.cycle.clone());
                }
                Err(reason) => {
                    warn!(subject = %stem, change = a.change.kind(), reason = %reason, "cycle keeper: change refused");
                    self.round(&format!("refused {}: {reason}", a.change.kind()));
                    dropped += 1;
                }
            }
        }

        let (paths, repo, subject_owned) =
            (Arc::clone(&self.paths), root.to_path_buf(), subject.clone());
        let settle_canon = Arc::clone(&canon);
        let restale = count > 0;
        let settled = tokio::task::spawn_blocking(move || {
            // A change that landed can change what the stale note says, an
            // adopt above all, and the next wake may be a long way off.
            if restale
                && let Subject::Cycle(id) = &subject_owned
                && let Err(e) = tend_stale(&paths, &repo, id)
            {
                warn!(cycle = %id, error = %e, "cycle keeper: the stale pass failed");
            }
            add_settled(&paths, &repo, &subject_owned, &keys)?;
            for id in founded {
                let cycle = Subject::Cycle(id);
                let keys: Vec<String> = concerns(&paths, &repo, &cycle, &*settle_canon)
                    .into_iter()
                    .map(|c| c.key)
                    .collect();
                add_settled(&paths, &repo, &cycle, &keys)?;
            }
            Ok::<(), tugarc_core::error::ArcError>(())
        })
        .await;
        match settled {
            Ok(Ok(())) => {}
            Ok(Err(e)) => {
                warn!(subject = %stem, error = %e, "cycle keeper: could not settle the concerns")
            }
            Err(e) => warn!(subject = %stem, error = %e, "cycle keeper: the settle task failed"),
        }
        info!(
            subject = %stem,
            concerns = shown_concerns.len(),
            returned,
            applied = count,
            dropped,
            "cycle keeper run",
        );
        Tended::Ran {
            returned,
            applied: count,
            dropped,
        }
    }

    fn failed(&self, subject: &Subject, error: String) -> Tended {
        warn!(subject = %subject.file_stem(), error = %error, "cycle keeper: the model could not be asked");
        Tended::Failed(error)
    }
}

/// One work-log line the follower recorded as a new fact, of a kind that
/// wakes the keeper, and the project whose log it is in.
#[derive(Debug, Clone)]
pub struct KeeperWake {
    pub root: PathBuf,
    pub line: WorkLine,
}

/// Whether a line of `kind` wakes the keeper: a stated list, a committed
/// brief, a joined or discarded arc, or a request to keep.
pub fn wakes_keeper(kind: WorkKind) -> bool {
    matches!(
        kind,
        WorkKind::ArcsStated
            | WorkKind::BriefCommitted
            | WorkKind::ArcJoined
            | WorkKind::ArcDiscarded
            | WorkKind::CycleKeep
    )
}

/// The subjects a line names, each with the request to keep it carries. A
/// closed cycle is left out: the keeper leaves finished work alone.
///
/// A stated list names the cycles it touched, and its session's held list
/// when it held any arc; a committed brief, every cycle of the project with
/// an entry or a sketch holding it; a joined or discarded arc, every cycle
/// of the project; a request to keep, the cycle it names.
pub fn subjects_for(paths: &Paths, root: &Path, line: &WorkLine) -> Vec<(Subject, Option<Asked>)> {
    let all = cycles(paths, root);
    let detail_strings = |key: &str| -> Vec<String> {
        line.detail
            .get(key)
            .and_then(Value::as_array)
            .into_iter()
            .flatten()
            .filter_map(|v| v.as_str().map(str::to_string))
            .collect()
    };
    let mut asked = None;
    let ids: Vec<String> = match (line.kind, &line.object) {
        (WorkKind::ArcsStated, _) => detail_strings("cycles"),
        (WorkKind::BriefCommitted, WorkObject::Brief { brief }) => all
            .iter()
            .filter(|r| {
                r.entries.iter().any(|e| &e.brief_id == brief)
                    || r.sketches
                        .iter()
                        .any(|s| s.brief_id.as_ref() == Some(brief))
            })
            .map(|r| r.id.clone())
            .collect(),
        (WorkKind::ArcJoined | WorkKind::ArcDiscarded, _) => {
            all.iter().map(|r| r.id.clone()).collect()
        }
        (WorkKind::CycleKeep, WorkObject::Cycle { cycle, .. }) => {
            asked = Some(Asked {
                note: line
                    .detail
                    .get("note")
                    .and_then(Value::as_str)
                    .map(str::to_string),
                session: line.session.clone(),
                turn: line.turn,
            });
            vec![cycle.clone()]
        }
        _ => Vec::new(),
    };
    let mut out = Vec::new();
    for id in ids {
        let Some(record) = all.iter().find(|r| r.id == id) else {
            continue;
        };
        let subject = Subject::Cycle(id);
        if view_cycle(paths, record).closed || out.iter().any(|(s, _)| *s == subject) {
            continue;
        }
        out.push((subject, asked.clone()));
    }
    if let (WorkKind::ArcsStated, WorkObject::Stated { stated }) = (line.kind, &line.object) {
        if !detail_strings("held").is_empty() {
            out.push((Subject::Held(stated.clone()), None));
        }
    }
    out
}

/// The subjects waiting to be tended, oldest first, each once.
#[derive(Debug, Default)]
struct Pending {
    order: Vec<((PathBuf, Subject), Option<Asked>)>,
}

impl Pending {
    /// Add a subject, or mark one already waiting with the newer request.
    fn add(&mut self, key: (PathBuf, Subject), asked: Option<Asked>) {
        match self.order.iter_mut().find(|(k, _)| *k == key) {
            Some(slot) => {
                if asked.is_some() {
                    slot.1 = asked;
                }
            }
            None => self.order.push((key, asked)),
        }
    }

    fn take(&mut self) -> Option<((PathBuf, Subject), Option<Asked>)> {
        (!self.order.is_empty()).then(|| self.order.remove(0))
    }

    fn is_empty(&self) -> bool {
        self.order.is_empty()
    }
}

/// What the keeper's one worker needs: the pipeline, the projects this
/// instance holds open, and the shutdown signal.
pub struct KeeperContext {
    pub pipeline: Arc<KeeperPipeline>,
    pub open_roots: Arc<dyn Fn() -> Vec<PathBuf> + Send + Sync>,
    pub cancel: CancellationToken,
}

impl KeeperContext {
    /// Map a wake to its subjects and add each to `pending`, dropping a wake
    /// for a project this instance does not hold open.
    async fn admit(&self, pending: &mut Pending, wake: KeeperWake) {
        let roots = (self.open_roots)();
        if !super::work_log::is_open(&self.pipeline.paths, &roots, &wake.root) {
            debug!(root = %wake.root.display(), "cycle keeper: a wake for a project not open here");
            return;
        }
        let paths = Arc::clone(&self.pipeline.paths);
        let root = wake.root.clone();
        let subjects = match tokio::task::spawn_blocking(move || {
            subjects_for(&paths, &root, &wake.line)
        })
        .await
        {
            Ok(subjects) => subjects,
            Err(e) => {
                warn!(error = %e, "cycle keeper: the subjects task failed");
                return;
            }
        };
        for (subject, asked) in subjects {
            pending.add((wake.root.clone(), subject), asked);
        }
    }
}

/// The keeper's one worker: take every wake that is ready, tend the oldest
/// subject waiting, and repeat; with nothing waiting, wait for the next wake.
/// A wake for a subject already waiting adds nothing, so a burst of wakes
/// while one run is in flight is one run after it. It never sleeps and holds
/// no interval.
pub async fn run_keeper(ctx: KeeperContext, mut wakes: mpsc::Receiver<KeeperWake>) {
    let mut pending = Pending::default();
    loop {
        if pending.is_empty() {
            tokio::select! {
                _ = ctx.cancel.cancelled() => return,
                wake = wakes.recv() => match wake {
                    Some(wake) => ctx.admit(&mut pending, wake).await,
                    None => return,
                },
            }
        }
        while let Ok(wake) = wakes.try_recv() {
            ctx.admit(&mut pending, wake).await;
        }
        let Some(((root, subject), asked)) = pending.take() else {
            continue;
        };
        tokio::select! {
            _ = ctx.cancel.cancelled() => return,
            tended = ctx.pipeline.tend(&root, &subject, asked.as_ref()) => {
                debug!(subject = %subject.file_stem(), tended = ?tended, "cycle keeper tended");
            }
        }
    }
}

#[cfg(test)]
mod tests;
