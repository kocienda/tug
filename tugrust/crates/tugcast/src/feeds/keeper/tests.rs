//! The keeper's tests, split out of `keeper.rs`.

#![cfg(test)]

use super::*;
use crate::shared_agent::test_support::FakeSpawner;
use crate::shared_agent::{AgentSpec, AgentWorkerSpawner};
use serde_json::json;
use std::fs;
use std::path::PathBuf;
use tempfile::TempDir;
use tugarc_core::cycle::{
    CYCLE_JSON, NewEntry, PlaceArc, StatedBy, add_entry, add_sketch, attach, create_cycle,
    place_arc,
};
use tugarc_core::excerpt::PickSubject;
use tugarc_core::sketch::{Written, record_free_sketch};
use tugarc_core::statement::{Source, StatedArc, Statement, state_arcs};
use tugarc_core::work_log::{By, Privacy};
use tugcore::claude_home::ClaudeHome;

use super::super::keeper_agent::KEEPER_AGENT_JOBS;

mod excerpt;

const S1: &str = "11111111-1111-4111-8111-111111111111";
const S2: &str = "22222222-2222-4222-8222-222222222222";
const S3: &str = "33333333-3333-4333-8333-333333333333";

/// A sketch body in the doctrine's shape.
const BODY: &str = "# Sketch\n\n\
    Let a drawing take on a chosen look.\n\n\
    A look is a file the drawing points at.\n\n\
    - A menu chooses the look\n\
    - An editor changes the colours\n\
    - A picture is saved at a chosen size\n";

/// A scratch project: briefs `x` and `y`, one cycle whose sketch A came from
/// brief `x` alone and whose entry 1 holds brief `x`, and a ledger that holds
/// public session S1 with a two-turn transcript on disk.
struct Fixture {
    t: TempDir,
    repo: PathBuf,
    paths: Arc<Paths>,
    ledger: Arc<SessionLedger>,
    cycle: String,
}

fn transcript_record(role: &str, text: &str) -> String {
    json!({
        "type": role,
        "timestamp": "2026-11-20T10:00:00.000Z",
        "message": { "role": role, "content": [{ "type": "text", "text": text }] },
    })
    .to_string()
}

fn fixture() -> Fixture {
    let t = TempDir::new().unwrap();
    let repo = t.path().join("repo");
    fs::create_dir_all(repo.join("briefs")).unwrap();
    for stem in ["x", "y"] {
        fs::write(
            repo.join(format!("briefs/{stem}-brief.md")),
            format!("# {stem}\n"),
        )
        .unwrap();
    }
    let paths = Paths::under(&t.path().join("state"));
    let sketch = record_free_sketch(
        &paths,
        &repo,
        "# Sketch\n\nSeed.\n\nSource: brief briefs/x-brief.md\n",
        None,
        &By::none(),
        Written::AtTheTime,
    )
    .unwrap()
    .id;
    let cycle = create_cycle(&paths, &repo, "Run", None).unwrap().id;
    assert_eq!(
        add_sketch(&paths, &repo, &cycle, &sketch, None).unwrap(),
        "A"
    );
    add_entry(
        &paths,
        &repo,
        &cycle,
        NewEntry {
            brief: "briefs/x-brief.md".into(),
            from: vec!["A".into()],
            ..NewEntry::default()
        },
    )
    .unwrap();

    let home = ClaudeHome::at(t.path().join("claude"));
    let ledger = Arc::new(
        SessionLedger::open_with_claude_home(t.path().join("sessions.db"), home.clone()).unwrap(),
    );
    let project = repo.to_string_lossy().to_string();
    ledger
        .record_spawn(
            tugcore::engine::Engine::default(),
            S1,
            "ws",
            &project,
            "card-1",
            1_000,
            S1,
            None,
        )
        .unwrap();
    let row = ledger.get(S1).unwrap().unwrap();
    let path = tugcore::transcript_source::history_path(
        tugcore::engine::Engine::Claude,
        ledger.history_roots(),
        &row.project_dir,
        S1,
    );
    fs::create_dir_all(path.parent().unwrap()).unwrap();
    let jsonl = [
        transcript_record("user", "Let a drawing take on a chosen look"),
        transcript_record("assistant", "A look is a file the drawing points at."),
        transcript_record("user", "And save a picture at a chosen size"),
        transcript_record("assistant", "Noted."),
    ]
    .join("\n");
    fs::write(path, jsonl).unwrap();
    Fixture {
        t,
        repo,
        paths: Arc::new(paths),
        ledger,
        cycle,
    }
}

fn pool(fake: &Arc<FakeSpawner>) -> Arc<SharedAgentPool> {
    SharedAgentPool::new(
        AgentSpec {
            name: "keeper",
            model: Arc::new(|| "sonnet".to_string()),
            jobs: KEEPER_AGENT_JOBS,
            max_workers: 1,
        },
        Arc::clone(fake) as Arc<dyn AgentWorkerSpawner>,
    )
}

fn pipeline(f: &Fixture, fake: &Arc<FakeSpawner>, enabled: bool) -> KeeperPipeline {
    KeeperPipeline {
        ctx: Arc::new(OperatorContext {
            ledger: Arc::clone(&f.ledger),
            shell_ledger: None,
            bootstrap_project_dir: f.repo.clone(),
            attachments_dir: f.t.path().join("attachments"),
            query_expansion: None,
            prompt_ledger: None,
            session_index_path: f.t.path().join("session_index.db"),
            docs_dir: None,
            semantic: None,
        }),
        pool: pool(fake),
        ledger: Arc::clone(&f.ledger),
        enabled: Arc::new(move || enabled),
        paths: Arc::clone(&f.paths),
        rounds: None,
        failed_picks: Arc::default(),
    }
}

fn subject(f: &Fixture) -> Subject {
    Subject::Cycle(f.cycle.clone())
}

fn record(f: &Fixture, id: &str) -> CycleRecord {
    cycles(&f.paths, &f.repo)
        .into_iter()
        .find(|r| r.id == id)
        .unwrap()
}

/// The cycle's record as stored, less the keeper's note of its own last run:
/// what a change would have to touch. The run is kept on the record on
/// purpose, so a run that changed nothing still writes that note, and the
/// guarantee that a dropped change writes nothing is held on the rest.
fn bytes(f: &Fixture) -> Vec<u8> {
    let text = fs::read(record(f, &f.cycle).dir.join(CYCLE_JSON)).unwrap();
    let mut value: serde_json::Value = serde_json::from_slice(&text).unwrap();
    if let Some(object) = value.as_object_mut() {
        object.remove("last_run");
    }
    serde_json::to_vec(&value).unwrap()
}

/// Rewrite a cycle's record on disk.
fn rewrite(f: &Fixture, id: &str, change: impl FnOnce(&mut CycleRecord)) {
    let mut r = record(f, id);
    change(&mut r);
    let json = serde_json::to_string_pretty(&r).unwrap();
    fs::write(r.dir.join(CYCLE_JSON), json + "\n").unwrap();
}

fn identity(session: &str) -> String {
    session.to_string()
}

fn ok(value: Value) -> Result<String, String> {
    Ok(value.to_string())
}

fn read_turn(session: &str, turn: u32) -> Result<String, String> {
    ok(
        json!({"verbs": [{"verb": "session.transcript", "args": {"session_id": session, "turn": turn}}]}),
    )
}

fn no_verbs() -> Result<String, String> {
    ok(json!({"verbs": []}))
}

fn no_changes() -> Result<String, String> {
    ok(json!({"changes": []}))
}

fn ground(session: &str, turn: u32) -> Result<String, String> {
    ok(json!({"changes": [{
        "change": "ground-sketch",
        "letter": "A",
        "text": BODY,
        "evidence": [{"session": session, "turn": turn}],
    }]}))
}

fn concern_keys(f: &Fixture) -> Vec<String> {
    concerns(&f.paths, &f.repo, &subject(f), &identity)
        .into_iter()
        .map(|c| c.key)
        .collect()
}

#[tokio::test]
async fn a_gate_ends_the_run_before_any_turn() {
    let f = fixture();
    let fake = FakeSpawner::failing();
    let p = pipeline(&f, &fake, true);

    let empty = create_cycle(&f.paths, &f.repo, "Empty", None).unwrap().id;
    assert_eq!(
        p.tend(&f.repo, &Subject::Cycle(empty), None).await,
        Tended::Settled,
        "no concern"
    );

    let closed = create_cycle(&f.paths, &f.repo, "Moved", None).unwrap().id;
    rewrite(&f, &closed, |r| r.moved_to = Some(f.cycle.clone()));
    assert_eq!(
        p.tend(&f.repo, &Subject::Cycle(closed), None).await,
        Tended::Closed
    );

    // A shelved cycle is left alone whatever its concerns, and is tended
    // again once it is unshelved.
    tugarc_core::cycle::shelve_cycle(&f.paths, &f.repo, &f.cycle).unwrap();
    assert_eq!(p.tend(&f.repo, &subject(&f), None).await, Tended::Shelved);
    tugarc_core::cycle::unshelve_cycle(&f.paths, &f.repo, &f.cycle).unwrap();

    assert_eq!(
        p.tend(&f.repo, &Subject::Cycle("0badc0de".into()), None)
            .await,
        Tended::Absent
    );

    let off = pipeline(&f, &fake, false);
    assert_eq!(off.tend(&f.repo, &subject(&f), None).await, Tended::Off);

    add_settled(&f.paths, &f.repo, &subject(&f), &concern_keys(&f)).unwrap();
    assert_eq!(
        p.tend(&f.repo, &subject(&f), None).await,
        Tended::Settled,
        "all settled"
    );
    assert_eq!(fake.spawn_count(), 0, "no gate reached the model");
}

fn log_append(f: &Fixture, line: &str) {
    let log = tugtool_core::paths::arc_log_path_at(&f.paths, &f.repo);
    fs::create_dir_all(log.parent().unwrap()).unwrap();
    let mut text = fs::read_to_string(&log).unwrap_or_default();
    text.push_str(line);
    text.push('\n');
    fs::write(log, text).unwrap();
}

fn open_arc(f: &Fixture, arc: &str, stem: &str, at: &str) {
    let brief = format!("briefs/{stem}-brief.md");
    log_append(f, &format!("{at}  {arc}  arc-start  {brief}"));
    let none = By::none();
    place_arc(
        &f.paths,
        &f.repo,
        PlaceArc {
            arc,
            brief: &brief,
            sketch: None,
            name: None,
            by: &none,
        },
    )
    .unwrap();
}

fn join_arc(f: &Fixture, arc: &str, at: &str) {
    log_append(f, &format!("{at}  {arc}  302d43b5d1  joined"));
}

/// An arc that landed alone on a cycle of its own is offered under ELSEWHERE
/// with the sessions that worked it, read from the arc log once its
/// generation has ended, so an adopt has a session to rest on; and the
/// adopt, once applied, is in the run's stale note before the run ends.
#[tokio::test]
async fn a_joined_arc_elsewhere_is_shown_with_the_sessions_that_worked_it() {
    let f = fixture();
    let fence = Statement {
        arcs: ["x", "y"]
            .iter()
            .map(|stem| StatedArc {
                name: format!("q-{stem}"),
                brief: format!("briefs/{stem}-brief.md"),
                label: None,
                after: None,
            })
            .collect(),
        source: Source::Fence,
    };
    let by = By {
        session: Some(S1.into()),
        turn: Some(2),
        privacy: Privacy::Public,
        segments: Vec::new(),
    };
    state_arcs(&f.paths, &f.repo, &fence, &by).unwrap();
    let side = create_cycle(&f.paths, &f.repo, "Side", None).unwrap().id;
    let sketch = record_free_sketch(
        &f.paths,
        &f.repo,
        "# Sketch\n\nSide work.\n\nSource: brief briefs/y-brief.md\n",
        None,
        &By::none(),
        Written::AtTheTime,
    )
    .unwrap()
    .id;
    add_sketch(&f.paths, &f.repo, &side, &sketch, None).unwrap();
    add_entry(
        &f.paths,
        &f.repo,
        &side,
        NewEntry {
            brief: "briefs/y-brief.md".into(),
            from: vec!["A".into()],
            ..NewEntry::default()
        },
    )
    .unwrap();
    log_append(
        &f,
        "2099-01-01T00:00:00Z  side-y  arc-start  briefs/y-brief.md",
    );
    log_append(
        &f,
        &format!("2099-01-01T00:00:01Z  side-y  arc-stage  implement {S2} opus"),
    );
    attach(&f.paths, &f.repo, &side, 1, "side-y").unwrap();
    join_arc(&f, "side-y", "2099-01-02T00:00:00Z");

    let adopt = ok(json!({"changes": [
        {"change": "adopt", "cycle": side, "evidence": [{"session": S2}]}
    ]}));
    let fake = FakeSpawner::new(vec![no_verbs(), adopt]);
    let p = pipeline(&f, &fake, true);
    let tended = p.tend(&f.repo, &subject(&f), None).await;
    assert!(
        matches!(tended, Tended::Ran { applied: 1, .. }),
        "{tended:?}"
    );
    let input = fake
        .turns_seen()
        .into_iter()
        .next()
        .expect("a retrieve turn");
    let elsewhere = input
        .lines()
        .find(|l| l.starts_with("- cycle ") && l.contains("arc side-y"))
        .unwrap_or_else(|| panic!("side-y is under ELSEWHERE: {input}"));
    assert!(
        elsewhere.contains(&format!("stage sessions {S2}")),
        "{elsewhere}"
    );
    let run = record(&f, &f.cycle);
    let moved = run
        .entries
        .iter()
        .find(|e| e.arc.as_ref().is_some_and(|a| a.name == "side-y"))
        .expect("the adopted entry");
    let stale = run.stale.as_ref().expect("the stale note");
    assert!(stale.landed.contains(&moved.n), "{stale:?}");
}

#[tokio::test]
async fn the_stale_note_is_written_with_the_switch_off() {
    let f = fixture();
    let fence = Statement {
        arcs: ["x", "y"]
            .iter()
            .map(|stem| StatedArc {
                name: format!("q-{stem}"),
                brief: format!("briefs/{stem}-brief.md"),
                label: None,
                after: None,
            })
            .collect(),
        source: Source::Fence,
    };
    let by = By {
        session: Some(S1.into()),
        turn: Some(2),
        privacy: Privacy::Public,
        segments: Vec::new(),
    };
    state_arcs(&f.paths, &f.repo, &fence, &by).unwrap();
    open_arc(&f, "q-x", "x", "2026-11-01T00:00:00Z");
    join_arc(&f, "q-x", "2026-11-02T00:00:00Z");
    // Later than the brief record's creation, which is its last change.
    open_arc(&f, "side-y", "y", "2099-01-01T00:00:00Z");
    log_append(
        &f,
        &format!("2099-01-01T00:00:01Z  side-y  arc-stage  implement {S2} opus"),
    );
    join_arc(&f, "side-y", "2099-01-02T00:00:00Z");
    assert_eq!(record(&f, &f.cycle).stale, None);

    let fake = FakeSpawner::failing();
    let off = pipeline(&f, &fake, false);
    assert_eq!(off.tend(&f.repo, &subject(&f), None).await, Tended::Off);
    assert!(record(&f, &f.cycle).stale.is_some(), "the stale pass ran");
    // The act rests on the sessions that worked the joined arc.
    let act = record(&f, &f.cycle).acts.pop().expect("a stale act");
    assert_eq!(act.kind, "stale");
    assert!(act.evidence.iter().any(|e| e.session == S2), "{act:?}");
    assert_eq!(fake.spawn_count(), 0);
}

#[tokio::test]
async fn a_sketch_grounded_on_a_read_turn_is_written_and_settled() {
    let f = fixture();
    let fake = FakeSpawner::new(vec![read_turn(S1, 1), ground(S1, 1)]);
    let p = pipeline(&f, &fake, true);
    let tended = p.tend(&f.repo, &subject(&f), None).await;
    assert_eq!(
        tended,
        Tended::Ran {
            returned: 1,
            applied: 1,
            dropped: 0
        }
    );
    let r = record(&f, &f.cycle);
    assert_eq!(r.acts.len(), 1);
    assert_eq!(r.acts[0].kind, "ground-sketch");
    let sketch = find_sketch(&f.paths, &r.sketches[0].id).remove(0).1;
    assert_eq!(sketch.written, Written::Afterwards);
    let sources = sketch.sources.unwrap();
    assert_eq!((sources[0].session.as_str(), sources[0].turn), (S1, 1));
    assert_eq!(
        sources[0].words.as_deref(),
        Some("Let a drawing take on a chosen look"),
        "a public session with a ledger row keeps its words"
    );
    let settled = read_settled(&f.paths, &f.repo, &subject(&f));
    assert!(
        settled.iter().any(|k| k.starts_with("ungrounded-sketch:")),
        "{settled:?}"
    );

    let decided = &fake.turns_seen()[1];
    assert!(
        decided.contains("VERB RESULTS:"),
        "the decide turn sees the results"
    );
    assert!(decided.contains("Let a drawing take on a chosen look"));
}

#[tokio::test]
async fn a_change_on_a_turn_never_shown_or_never_read_writes_nothing() {
    let f = fixture();
    let before = bytes(&f);
    let fake = FakeSpawner::new(vec![read_turn(S1, 1), ground(S1, 2)]);
    let p = pipeline(&f, &fake, true);
    assert_eq!(
        p.tend(&f.repo, &subject(&f), None).await,
        Tended::Ran {
            returned: 1,
            applied: 0,
            dropped: 1
        },
        "turn 2 was never shown"
    );
    assert_eq!(bytes(&f), before);

    // Named in the input, by the request to keep, but never read.
    let fake = FakeSpawner::new(vec![read_turn(S1, 1), ground(S1, 2)]);
    let p = pipeline(&f, &fake, true);
    let asked = Asked {
        note: Some("look again".into()),
        session: Some(S1.into()),
        turn: Some(2),
    };
    let tended = p.tend(&f.repo, &subject(&f), Some(&asked)).await;
    assert_eq!(
        tended,
        Tended::Ran {
            returned: 1,
            applied: 0,
            dropped: 1
        }
    );
    assert!(fake.turns_seen()[0].contains(&format!("session {S1} turn 2")));
    assert_eq!(bytes(&f), before);
}

#[tokio::test]
async fn a_private_session_is_never_shown_and_its_evidence_is_dropped() {
    let f = fixture();
    let project = f.repo.to_string_lossy().to_string();
    f.ledger
        .record_spawn(
            tugcore::engine::Engine::default(),
            S2,
            "ws",
            &project,
            "card-2",
            2_000,
            S2,
            None,
        )
        .unwrap();
    f.ledger.set_session_private(S2, true).unwrap();
    rewrite(&f, &f.cycle, |r| {
        r.entries[0].stated_by = Some(StatedBy {
            extra: Default::default(),
            session: S2.into(),
            turn: Some(4),
            added: false,
        });
    });
    let before = bytes(&f);
    let fake = FakeSpawner::new(vec![no_verbs(), ground(S2, 4)]);
    let p = pipeline(&f, &fake, true);
    let asked = Asked {
        note: None,
        session: Some(S2.into()),
        turn: Some(1),
    };
    let tended = p.tend(&f.repo, &subject(&f), Some(&asked)).await;
    assert_eq!(
        tended,
        Tended::Ran {
            returned: 1,
            applied: 0,
            dropped: 1
        }
    );
    for turn in fake.turns_seen() {
        assert!(!turn.contains(S2), "a private session is in no section");
    }
    assert_eq!(bytes(&f), before);
}

#[tokio::test]
async fn a_verb_the_keeper_does_not_have_is_refused_unrun() {
    let f = fixture();
    let fake = FakeSpawner::new(vec![
        ok(json!({"verbs": [{"verb": "repo.grep", "args": {"pattern": "look"}}]})),
        no_changes(),
    ]);
    let p = pipeline(&f, &fake, true);
    p.tend(&f.repo, &subject(&f), None).await;
    let decided = &fake.turns_seen()[1];
    assert!(
        decided.contains("ERROR: repo.grep is not one of the keeper's verbs"),
        "{decided}"
    );
}

#[tokio::test]
async fn no_changes_settles_and_only_a_request_runs_again() {
    let f = fixture();
    let fake = FakeSpawner::new(vec![no_verbs(), no_changes(), no_verbs(), no_changes()]);
    let p = pipeline(&f, &fake, true);
    assert_eq!(
        p.tend(&f.repo, &subject(&f), None).await,
        Tended::Ran {
            returned: 0,
            applied: 0,
            dropped: 0
        }
    );
    assert_eq!(p.tend(&f.repo, &subject(&f), None).await, Tended::Settled);
    assert_eq!(fake.turns_seen().len(), 2);

    let asked = Asked::default();
    assert!(matches!(
        p.tend(&f.repo, &subject(&f), Some(&asked)).await,
        Tended::Ran { .. }
    ));
    let turns = fake.turns_seen();
    assert_eq!(turns.len(), 4);
    assert!(
        turns[2].contains("(looked at before)"),
        "asked, the settled are shown"
    );
}

#[tokio::test]
async fn a_dropped_change_leaves_its_concern_open() {
    let f = fixture();
    // A ground-sketch resting on a turn the run never showed is dropped.
    let fake = FakeSpawner::new(vec![no_verbs(), ground(S1, 2), no_verbs(), no_changes()]);
    let p = pipeline(&f, &fake, true);
    assert_eq!(
        p.tend(&f.repo, &subject(&f), None).await,
        Tended::Ran {
            returned: 1,
            applied: 0,
            dropped: 1
        }
    );
    assert!(
        read_settled(&f.paths, &f.repo, &subject(&f)).is_empty(),
        "a refusal is not an answer"
    );
    // The run and the change it dropped are on the cycle's record.
    let run = record(&f, &f.cycle).last_run.expect("the run is kept");
    assert_eq!(
        (run.outcome.as_str(), run.returned, run.applied),
        ("ran", 1, 0)
    );
    assert_eq!(run.rejected.len(), 1, "{run:?}");
    assert_eq!(
        (
            run.rejected[0].change.as_str(),
            run.rejected[0].how.as_str()
        ),
        ("ground-sketch", "dropped")
    );
    assert!(!run.rejected[0].reason.is_empty());
    assert!(
        matches!(
            p.tend(&f.repo, &subject(&f), None).await,
            Tended::Ran { .. }
        ),
        "the next wake asks again"
    );
    assert_eq!(
        read_settled(&f.paths, &f.repo, &subject(&f)),
        concern_keys(&f),
        "no change for it is an answer"
    );
    let run = record(&f, &f.cycle).last_run.expect("the run is kept");
    assert!(run.rejected.is_empty(), "only the most recent run is kept");
}

#[tokio::test]
async fn a_failed_run_is_kept_on_the_cycle_and_a_gate_keeps_nothing() {
    let f = fixture();
    let p = pipeline(&f, &FakeSpawner::failing(), true);
    let updated = record(&f, &f.cycle).updated;
    assert!(matches!(
        p.tend(&f.repo, &subject(&f), None).await,
        Tended::Failed(_)
    ));
    let run = record(&f, &f.cycle).last_run.expect("a failed run is kept");
    assert_eq!(run.outcome, "failed");
    assert!(run.error.as_deref().is_some_and(|e| !e.is_empty()));
    assert_eq!(
        record(&f, &f.cycle).updated,
        updated,
        "keeping a run is not a change to the cycle's work"
    );

    // A cycle every concern of which is settled needs no run, and its record
    // keeps the one before.
    add_settled(&f.paths, &f.repo, &subject(&f), &concern_keys(&f)).unwrap();
    assert_eq!(p.tend(&f.repo, &subject(&f), None).await, Tended::Settled);
    assert_eq!(record(&f, &f.cycle).last_run, Some(run));
}

#[tokio::test]
async fn a_terminal_note_survives_a_failed_run_and_can_become_a_pin() {
    let f = fixture();
    tugarc_core::work_log::append(
        &f.paths,
        &f.repo,
        WorkKind::CycleKeep,
        WorkObject::Cycle {
            cycle: f.cycle.clone(),
            n: 0,
        },
        json!({ "note": "do not ground sketch A" }),
        &By::none(),
    )
    .unwrap();
    let failing = FakeSpawner::new(vec![Err("boom".into())]);
    let p = pipeline(&f, &failing, true);
    assert!(matches!(
        p.tend(&f.repo, &subject(&f), None).await,
        Tended::Failed(_)
    ));
    assert_eq!(
        tugarc_core::keeper::unanswered_keeps(&f.paths, &f.repo, &subject(&f)).len(),
        1,
        "a failed run answers nothing"
    );

    let pin = ok(json!({"changes": [{
        "change": "pin",
        "pinned": "ground-sketch",
        "key": "A",
        "evidence": [{"session": KEEP_EVIDENCE, "turn": 1}],
    }]}));
    let fake = FakeSpawner::new(vec![no_verbs(), pin]);
    let p = pipeline(&f, &fake, true);
    assert_eq!(
        p.tend(&f.repo, &subject(&f), None).await,
        Tended::Ran {
            returned: 1,
            applied: 1,
            dropped: 0
        }
    );
    let input = &fake.turns_seen()[0];
    assert!(
        input.contains("- do not ground sketch A (cite as session cycle-keep turn 1)"),
        "{input}"
    );
    assert!(tugarc_core::keeper::pinned(
        &record(&f, &f.cycle),
        "ground-sketch",
        "A"
    ));
    assert!(
        tugarc_core::keeper::unanswered_keeps(&f.paths, &f.repo, &subject(&f)).is_empty(),
        "a completed run answers it"
    );
}

#[tokio::test]
async fn a_pool_error_settles_nothing() {
    let f = fixture();
    let fake = FakeSpawner::new(vec![Err("boom".into())]);
    let p = pipeline(&f, &fake, true);
    assert!(matches!(
        p.tend(&f.repo, &subject(&f), None).await,
        Tended::Failed(_)
    ));
    assert!(read_settled(&f.paths, &f.repo, &subject(&f)).is_empty());
    // A failed turn holds the pool's respawn debounce, so the next wake is
    // given a pool past it.
    let fake = FakeSpawner::new(vec![no_verbs(), no_changes()]);
    let p = pipeline(&f, &fake, true);
    let next = p.tend(&f.repo, &subject(&f), None).await;
    assert!(
        matches!(next, Tended::Ran { .. }),
        "the next wake tries again: {next:?}"
    );
    assert_eq!(fake.turns_seen().len(), 2, "and spends a turn");
}

#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
async fn two_pipelines_tend_one_subject_one_after_the_other() {
    let f = fixture();
    let first = FakeSpawner::new(vec![no_verbs(), no_changes()]);
    let second = FakeSpawner::new(vec![no_verbs(), no_changes()]);
    let a = pipeline(&f, &first, true);
    let b = pipeline(&f, &second, true);
    let s = subject(&f);
    let (one, two) = tokio::join!(a.tend(&f.repo, &s, None), b.tend(&f.repo, &s, None));
    let ran = [&one, &two]
        .iter()
        .filter(|t| matches!(t, Tended::Ran { .. }))
        .count();
    assert_eq!(ran, 1, "{one:?} {two:?}");
    assert!(one == Tended::Settled || two == Tended::Settled);
    assert_eq!(first.turns_seen().len() + second.turns_seen().len(), 2);
}

#[tokio::test]
async fn a_source_with_no_ledger_row_keeps_no_words() {
    let f = fixture();
    // S3 has a transcript on disk but no row in this instance's ledger.
    let row = f.ledger.get(S1).unwrap().unwrap();
    let path = tugcore::transcript_source::history_path(
        tugcore::engine::Engine::Claude,
        f.ledger.history_roots(),
        &row.project_dir,
        S3,
    );
    fs::write(&path, transcript_record("user", "Words from elsewhere")).unwrap();
    let fake = FakeSpawner::new(vec![read_turn(S3, 1), ground(S3, 1)]);
    let p = pipeline(&f, &fake, true);
    let tended = p.tend(&f.repo, &subject(&f), None).await;
    assert!(
        matches!(tended, Tended::Ran { applied: 1, .. }),
        "{tended:?} {:?}",
        fake.turns_seen()
    );
    let r = record(&f, &f.cycle);
    let sketch = find_sketch(&f.paths, &r.sketches[0].id).remove(0).1;
    let sources = sketch.sources.unwrap();
    assert_eq!(sources[0].session, S3);
    assert_eq!(sources[0].words, None);
}

#[test]
fn shown_admits_another_segment_of_a_line_and_a_session_named_with_no_turn() {
    let line = |s: &str| {
        if s == "seg-2" {
            "seg-1".to_string()
        } else {
            s.to_string()
        }
    };
    let mut shown = Shown::default();
    shown.mark_read(&line, "seg-1", 3);
    shown.name(&line, "stage", None);
    let ev = |s: &str, t: Option<u32>| Evidence {
        session: s.into(),
        turn: t,
    };
    assert!(shown.admits(&line, &ev("seg-2", Some(3))));
    assert!(shown.was_read(&line, &ev("seg-2", Some(3))));
    assert!(shown.admits(&line, &ev("stage", None)));
    assert!(!shown.admits(&line, &ev("stage", Some(1))));
    assert!(!shown.was_read(&line, &ev("stage", None)));
}

/// The session that wrote an entry's brief is named in the input, and so is
/// shown: a change may rest on it with no turn, as on a stage session.
#[test]
fn the_session_that_wrote_a_brief_is_shown() {
    let f = fixture();
    let by = By {
        session: Some(S1.into()),
        turn: None,
        privacy: Privacy::Public,
        segments: Vec::new(),
    };
    tugarc_core::brief::record(&f.paths, &f.repo, "briefs/y-brief.md", &[], &by).unwrap();
    add_entry(
        &f.paths,
        &f.repo,
        &f.cycle,
        NewEntry {
            brief: "briefs/y-brief.md".into(),
            from: vec!["A".into()],
            ..NewEntry::default()
        },
    )
    .unwrap();
    let mut shown = Shown::default();
    let input = compose_input(
        &Material {
            paths: &f.paths,
            repo: &f.repo,
            subject: &subject(&f),
            asked: &[],
            concerns: &[],
            private: &|_| false,
            canon: &identity,
        },
        &mut shown,
    );
    assert!(
        input.contains(&format!("written by session {S1}")),
        "{input}"
    );
    let ev = Evidence {
        session: S1.into(),
        turn: None,
    };
    assert!(shown.admits(&identity, &ev));
    assert!(!shown.was_read(&identity, &ev));
}

/// A question on the cycle is named to the model as one, with no brief.
#[test]
fn a_spike_is_shown_as_a_spike() {
    let f = fixture();
    let new = tugarc_core::spike_record::NewSpike {
        question: "One database, or a file each?".into(),
        ..Default::default()
    };
    let spike =
        tugarc_core::spike_record::create_spike(&f.paths, &f.repo, &new, &By::none()).unwrap();
    add_entry(
        &f.paths,
        &f.repo,
        &f.cycle,
        NewEntry {
            work: Some(tugarc_core::cycle::EntryWork::Spike { id: spike.id }),
            from: vec!["A".into()],
            ..NewEntry::default()
        },
    )
    .unwrap();
    let input = compose_input(
        &Material {
            paths: &f.paths,
            repo: &f.repo,
            subject: &subject(&f),
            asked: &[],
            concerns: &[],
            private: &|_| false,
            canon: &identity,
        },
        &mut Shown::default(),
    );
    assert!(
        input.contains("- 2 ready, listed, spike \"One database, or a file each?\", from A\n"),
        "{input}"
    );
}

#[test]
fn a_proposal_rests_only_on_a_turn_the_run_read() {
    let propose = |turn: Option<u32>| Change::Propose {
        letter: "B".into(),
        reason: "It is a separate want.".into(),
        evidence: vec![Evidence {
            session: S1.into(),
            turn,
        }],
        why: None,
    };
    let reason = |shown: &Shown, turn| drop_reason(&propose(turn), shown, &identity, &|_| false);
    let mut shown = Shown::default();
    shown.name(&identity, S1, Some(6));
    let why = reason(&shown, Some(6)).unwrap();
    assert!(why.contains("was not read from its transcript"), "{why}");
    shown.mark_read(&identity, S1, 6);
    assert_eq!(reason(&shown, Some(6)), None);
    assert!(reason(&shown, Some(7)).unwrap().contains("never shown"));
    let no_evidence = Change::Propose {
        letter: "B".into(),
        reason: "It is a separate want.".into(),
        evidence: Vec::new(),
        why: None,
    };
    assert_eq!(
        drop_reason(&no_evidence, &shown, &identity, &|_| false).as_deref(),
        Some("it names no evidence")
    );
}

fn work_line(kind: WorkKind, object: WorkObject, detail: Value) -> WorkLine {
    WorkLine {
        v: tugarc_core::work_log::WORK_LOG_VERSION,
        id: "00000000000000a1".into(),
        at: "2026-11-27T10:00:00.000Z".into(),
        kind,
        session: Some(S1.into()),
        turn: Some(5),
        object,
        detail,
    }
}

#[test]
fn a_line_names_the_subjects_of_its_kind_and_no_closed_cycle() {
    let f = fixture();
    let c = f.cycle.clone();
    let closed = create_cycle(&f.paths, &f.repo, "Moved", None).unwrap().id;
    rewrite(&f, &closed, |r| r.moved_to = Some(c.clone()));
    let subjects = |line: WorkLine| subjects_for(&f.paths, &f.repo, &line);

    let stated = work_line(
        WorkKind::ArcsStated,
        WorkObject::Stated { stated: S1.into() },
        json!({"cycles": [c, closed], "held": ["q-z"]}),
    );
    assert_eq!(
        subjects(stated),
        vec![
            (Subject::Cycle(c.clone()), None),
            (Subject::Held(S1.into()), None)
        ]
    );

    let brief = record(&f, &c).entries[0].brief_id.clone();
    assert!(!brief.is_empty());
    let committed = work_line(
        WorkKind::BriefCommitted,
        WorkObject::Brief { brief },
        json!({}),
    );
    assert_eq!(subjects(committed), vec![(Subject::Cycle(c.clone()), None)]);
    let other = work_line(
        WorkKind::BriefCommitted,
        WorkObject::Brief {
            brief: "ffffffff".into(),
        },
        json!({}),
    );
    assert!(subjects(other).is_empty(), "a brief no cycle holds");

    for kind in [WorkKind::ArcJoined, WorkKind::ArcDiscarded] {
        let line = work_line(
            kind,
            WorkObject::Arc {
                arc: "a".into(),
                created: None,
            },
            json!({}),
        );
        assert_eq!(subjects(line), vec![(Subject::Cycle(c.clone()), None)]);
    }

    let keep = |cycle: &str| {
        work_line(
            WorkKind::CycleKeep,
            WorkObject::Cycle {
                cycle: cycle.into(),
                n: 0,
            },
            json!({"note": "that arc is not part of this run"}),
        )
    };
    let asked = Asked {
        note: Some("that arc is not part of this run".into()),
        session: Some(S1.into()),
        turn: Some(5),
    };
    assert_eq!(
        subjects(keep(&c)),
        vec![(Subject::Cycle(c.clone()), Some(asked))]
    );
    assert!(subjects(keep(&closed)).is_empty());
}

fn keep_wake(f: &Fixture) -> KeeperWake {
    KeeperWake {
        root: f.repo.clone(),
        line: work_line(
            WorkKind::CycleKeep,
            WorkObject::Cycle {
                cycle: f.cycle.clone(),
                n: 0,
            },
            json!({}),
        ),
    }
}

fn keeper(f: &Fixture, fake: &Arc<FakeSpawner>, open: bool) -> KeeperContext {
    let root = f.repo.clone();
    KeeperContext {
        pipeline: Arc::new(pipeline(f, fake, true)),
        open_roots: Arc::new(move || if open { vec![root.clone()] } else { Vec::new() }),
        cancel: CancellationToken::new(),
    }
}

#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
async fn wakes_that_arrive_during_a_run_are_one_run_after_it() {
    let f = fixture();
    let fake = FakeSpawner::slow(
        no_changes(),
        "KEEPING:",
        std::time::Duration::from_millis(300),
    );
    let queue = Arc::new(KeeperQueue::default());
    queue.wake(&f.paths, &keep_wake(&f));
    let worker = tokio::spawn(run_keeper(keeper(&f, &fake, true), Arc::clone(&queue)));
    // The first run is in flight once its worker is spawned.
    while fake.spawn_count() == 0 {
        tokio::task::yield_now().await;
    }
    queue.wake(&f.paths, &keep_wake(&f));
    queue.wake(&f.paths, &keep_wake(&f));
    queue.close();
    worker.await.unwrap();
    assert_eq!(fake.turns_seen().len(), 4, "two runs of two turns each");
}

/// A queue holds one slot per subject however many wakes name it, so a
/// burst never fills it and no wake is turned away.
#[test]
fn wakes_coalesce_by_subject_on_the_sending_side() {
    let f = fixture();
    let queue = KeeperQueue::default();
    for _ in 0..200 {
        queue.wake(&f.paths, &keep_wake(&f));
    }
    let work: Vec<Work> = std::iter::from_fn(|| queue.take()).collect();
    let sketch = record(&f, &f.cycle).sketches[0].id.clone();
    let pick = |on| {
        let cycle = f.cycle.clone();
        Work::Pick(f.repo.clone(), PickFor { cycle, on })
    };
    let [Work::Tend(root, tended, _), picks @ ..] = &work[..] else {
        panic!("the subject goes first, and once: {work:?}");
    };
    assert_eq!((root, tended), (&f.repo, &subject(&f)));
    assert_eq!(
        picks,
        [
            pick(PickSubject::Sketch { id: sketch }),
            pick(PickSubject::Entry { n: 1 })
        ],
        "then each thing on the cycle, once"
    );
}

#[tokio::test]
async fn a_request_to_keep_runs_a_turn_on_a_settled_cycle() {
    let f = fixture();
    add_settled(&f.paths, &f.repo, &subject(&f), &concern_keys(&f)).unwrap();
    let fake = FakeSpawner::new(vec![no_verbs(), no_changes()]);
    let queue = Arc::new(KeeperQueue::default());
    queue.wake(&f.paths, &keep_wake(&f));
    queue.close();
    run_keeper(keeper(&f, &fake, true), queue).await;
    assert_eq!(fake.turns_seen().len(), 2);
}

#[tokio::test]
async fn a_wake_for_a_project_not_open_tends_nothing() {
    let f = fixture();
    let fake = FakeSpawner::failing();
    let queue = Arc::new(KeeperQueue::default());
    queue.wake(&f.paths, &keep_wake(&f));
    queue.close();
    run_keeper(keeper(&f, &fake, false), queue).await;
    assert_eq!(fake.spawn_count(), 0);
}
