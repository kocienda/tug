//! Choosing the turns shown for an entry or a sketch.

#![cfg(test)]

use super::super::excerpt::{Picked, picks_for};
use super::*;
use tugarc_core::excerpt::{Pick, ShownHalf, ShownItem, read_excerpts};

/// A time on the day everything here happens, as minutes past ten.
fn at(minute: u32) -> String {
    format!("2026-12-20T10:{minute:02}:00.000Z")
}

/// Give `session` a history of one turn a minute from `from`, each a question
/// and its answer.
fn history(f: &Fixture, session: &str, from: u32, turns: &[(&str, &str)]) {
    let mut lines = String::new();
    let mut parent = Value::Null;
    for (i, (said, answer)) in turns.iter().enumerate() {
        let minute = from + i as u32;
        let (user, reply) = (
            format!("{session}-u{minute}"),
            format!("{session}-a{minute}"),
        );
        let opened = json!({
            "type": "user", "uuid": user, "parentUuid": parent, "timestamp": at(minute),
            "permissionMode": "default",
            "message": { "content": [{ "type": "text", "text": said }] },
        });
        let answered = json!({
            "type": "assistant", "uuid": reply, "parentUuid": user,
            "timestamp": at(minute).replace(":00.000Z", ":30.000Z"),
            "message": { "content": [{ "type": "text", "text": answer }] },
        });
        parent = json!(reply);
        lines.push_str(&format!("{opened}\n{answered}\n"));
    }
    fs::write(history_path(f, session), lines).unwrap();
}

fn history_path(f: &Fixture, session: &str) -> PathBuf {
    let row = f.ledger.get(session).unwrap().unwrap();
    f.ledger.segment_history(session, &row.project_dir).unwrap()
}

/// Put `session` on record, on a line of its own.
fn seat(f: &Fixture, session: &str, minute: u32) {
    let seated = crate::external_sessions::parse_timestamp_millis(&at(minute)).unwrap();
    let project = f.repo.to_string_lossy();
    f.ledger
        .record_spawn(
            tugcore::engine::Engine::Claude,
            session,
            "ws",
            &project,
            &format!("card-{session}"),
            seated,
            session,
            None,
        )
        .unwrap();
}

/// The fixture, with sketch A recorded from turns 1 to `to` of S1.
fn talked(turns: &[(&str, &str)], to: usize) -> Fixture {
    let f = fixture();
    history(&f, S1, 0, turns);
    source(&f, to);
    f
}

fn source(f: &Fixture, to: usize) {
    let id = record(f, &f.cycle).sketches[0].id.clone();
    let text = format!("# Sketch\n\nA look.\n\nSource: session {S1}, turns 1-{to}\n");
    let (none, again) = (By::none(), Some(id.as_str()));
    record_free_sketch(&f.paths, &f.repo, &text, again, &none, Written::AtTheTime).unwrap();
}

const TALK: [(&str, &str); 4] = [
    (
        "Let a drawing take on a chosen look",
        "By a file, or by a menu?",
    ),
    ("go on", "Reading."),
    ("By a file, since we share them", "Then a look is a file."),
    ("write it up", "Written."),
];

fn entry(f: &Fixture) -> PickFor {
    PickFor {
        cycle: f.cycle.clone(),
        on: PickSubject::Entry { n: 1 },
    }
}

fn kept(f: &Fixture) -> Option<Pick> {
    read_excerpts(&f.paths, &f.repo, &f.cycle)
        .of(&entry(f).on)
        .cloned()
}

fn numbers(half: &ShownHalf) -> Vec<usize> {
    half.turns.iter().map(|t| t.turn).collect()
}

/// An answer naming turns of S1 for how the work came about, and of S2 for
/// the work.
fn chose(came_about: &[usize], work: &[usize]) -> Result<String, String> {
    let named = |session: &str, turns: &[usize]| -> Vec<Value> {
        let turns = turns.iter();
        turns
            .map(|t| json!({"session": session, "turn": t, "reason": format!("because of {t}")}))
            .collect()
    };
    ok(json!({"came_about": named(S1, came_about), "work": named(S2, work)}))
}

#[tokio::test]
async fn a_chosen_turn_is_kept_word_for_word_with_its_reason_and_asked_for_once() {
    let f = talked(&TALK, 4);
    let fake = FakeSpawner::new(vec![chose(&[3, 1, 9], &[])]);
    let p = pipeline(&f, &fake, true);
    let picked = p.pick(&f.repo, &entry(&f)).await;
    assert_eq!(
        picked,
        Picked::Kept {
            came_about: 2,
            work: 0,
            dropped: 1
        },
        "turn 1 is shown whoever chooses, and there is no turn 9"
    );
    let pick = kept(&f).unwrap();
    assert_eq!(numbers(&pick.came_about), [1, 3]);
    let words = |text: &str| text.to_string();
    assert_eq!(
        pick.came_about.turns[1].items,
        [
            ShownItem::Said {
                text: words(TALK[2].0)
            },
            ShownItem::Prose {
                text: words(TALK[2].1)
            },
        ]
    );
    let reasons: Vec<&str> = pick.reasons.iter().map(|r| r.why.as_str()).collect();
    assert_eq!(reasons, ["because of 3"]);
    assert_eq!(pick.dropped.len(), 1);

    assert_eq!(p.pick(&f.repo, &entry(&f)).await, Picked::Current);
    let seen = fake.turns_seen();
    assert_eq!(seen.len(), 1);
    assert!(seen[0].contains("turn 1 (always shown)"), "{}", seen[0]);
    assert!(seen[0].contains("at most 5 turns"), "{}", seen[0]);
    assert!(seen[0].contains("| By a file, since we share them"));
    // A pick is no change to the cycle's record, and settles nothing for the
    // keeper's other jobs.
    assert!(record(&f, &f.cycle).acts.is_empty());
    assert_eq!(read_settled(&f.paths, &f.repo, &subject(&f)), [""; 0]);
}

#[tokio::test]
async fn a_cycle_whose_concerns_are_settled_is_still_chosen_for() {
    let f = talked(&TALK, 4);
    add_settled(&f.paths, &f.repo, &subject(&f), &concern_keys(&f)).unwrap();
    let fake = FakeSpawner::new(vec![chose(&[3], &[])]);
    let p = pipeline(&f, &fake, true);
    assert_eq!(p.tend(&f.repo, &subject(&f), None).await, Tended::Settled);
    assert!(matches!(
        p.pick(&f.repo, &entry(&f)).await,
        Picked::Kept { .. }
    ));
    // And the choosing settled nothing of the concerns.
    let before = read_settled(&f.paths, &f.repo, &subject(&f));
    assert_eq!(before, concern_keys(&f));
}

#[tokio::test]
async fn nothing_to_read_is_written_down_and_the_switch_off_spends_nothing() {
    let f = fixture();
    let fake = FakeSpawner::failing();
    let off = pipeline(&f, &fake, false);
    assert_eq!(off.pick(&f.repo, &entry(&f)).await, Picked::Off);
    assert!(kept(&f).is_none());

    // The sketch came from a brief alone, so no session is named.
    let p = pipeline(&f, &fake, true);
    assert_eq!(p.pick(&f.repo, &entry(&f)).await, Picked::Nothing);
    assert!(kept(&f).unwrap().nothing);
    assert_eq!(p.pick(&f.repo, &entry(&f)).await, Picked::Current);

    // It is due once its sketch does name turns.
    source(&f, 2);
    assert!(matches!(
        p.pick(&f.repo, &entry(&f)).await,
        Picked::Failed(_)
    ));
    assert_eq!(fake.spawn_count(), 1);
}

#[tokio::test]
async fn a_failed_ask_is_not_made_again_until_what_it_rests_on_changes() {
    let f = talked(&TALK, 4);
    let fake = FakeSpawner::new(vec![Ok("I would show turn 3.".into()), chose(&[3], &[])]);
    let p = pipeline(&f, &fake, true);
    assert!(matches!(
        p.pick(&f.repo, &entry(&f)).await,
        Picked::Failed(_)
    ));
    assert_eq!(p.pick(&f.repo, &entry(&f)).await, Picked::Current);
    assert_eq!(fake.turns_seen().len(), 1);

    let object = WorkObject::Cycle {
        cycle: f.cycle.clone(),
        n: 0,
    };
    let note = json!({"note": "show where I chose a file"});
    let none = By::none();
    let kind = WorkKind::CycleKeep;
    tugarc_core::work_log::append(&f.paths, &f.repo, kind, object, note, &none).unwrap();
    assert!(matches!(
        p.pick(&f.repo, &entry(&f)).await,
        Picked::Kept { .. }
    ));
    let asked = &fake.turns_seen()[1];
    assert!(
        asked.contains("ASKED:\n- show where I chose a file\n"),
        "{asked}"
    );
}

#[tokio::test]
async fn a_conversation_too_long_is_shown_in_part_and_an_unshown_turn_cannot_be_chosen() {
    let long = "long words ".repeat(150);
    let turns: Vec<(&str, &str)> = (0..58).map(|_| (long.as_str(), long.as_str())).collect();
    let f = fixture();
    history(&f, S1, 0, &turns);
    // The sketch names two turns, and the arc was laid out at the last.
    source(&f, 2);
    rewrite(&f, &f.cycle, |r| {
        r.entries[0].stated_by = Some(StatedBy {
            session: S1.into(),
            turn: Some(58),
            ..serde_json::from_value(json!({"session": S1})).unwrap()
        });
    });
    let fake = FakeSpawner::new(vec![chose(&[30, 57], &[])]);
    let p = pipeline(&f, &fake, true);
    let picked = p.pick(&f.repo, &entry(&f)).await;
    assert!(
        matches!(picked, Picked::Kept { dropped: 1, .. }),
        "{picked:?}"
    );
    assert_eq!(numbers(&kept(&f).unwrap().came_about), [1, 57]);
    let ask = &fake.turns_seen()[0];
    assert!(ask.chars().count() < 65_000, "{}", ask.chars().count());
    for shown in ["\nturn 2\n", "\nturn 58\n", "\nturn 57\n"] {
        assert!(ask.contains(shown), "{shown}");
    }
    assert!(!ask.contains("\nturn 30\n"));
    assert!(ask.contains("turns stood here and are not shown to you"));
    assert!(ask.contains("more characters, not shown here]"));
}

#[tokio::test]
async fn a_running_arcs_work_is_not_offered_and_a_landed_ones_is() {
    let f = talked(&TALK, 4);
    seat(&f, S2, 10);
    history(
        &f,
        S2,
        10,
        &[
            ("make it bigger", "Bigger."),
            ("no, the menu first", "The menu is first."),
            ("good", "Landed."),
        ],
    );
    open_arc(&f, "look", "x", &at(9));
    log_append(
        &f,
        &format!("{}  look  arc-stage  implement {S2} opus", at(9)),
    );
    let fake = FakeSpawner::new(vec![chose(&[3], &[2]), chose(&[3], &[2])]);
    let p = pipeline(&f, &fake, true);
    let picked = p.pick(&f.repo, &entry(&f)).await;
    assert!(
        matches!(
            picked,
            Picked::Kept {
                work: 0,
                dropped: 1,
                ..
            }
        ),
        "{picked:?}"
    );
    assert!(fake.turns_seen()[0].contains("THE WORK (work): nothing to choose from."));

    join_arc(&f, "look", &at(20));
    let picked = p.pick(&f.repo, &entry(&f)).await;
    assert!(
        matches!(picked, Picked::Kept { dropped: 0, .. }),
        "{picked:?}"
    );
    assert_eq!(
        numbers(&kept(&f).unwrap().work),
        [2, 3],
        "the chosen turn, and the last answer"
    );
}

/// The words kept of a history that has since been swept are all there will
/// be of it, so choosing the work leaves them as they are.
#[tokio::test]
async fn a_swept_history_costs_no_kept_words_when_the_work_is_chosen() {
    let f = talked(&TALK, 4);
    let fake = FakeSpawner::new(vec![chose(&[3], &[]), chose(&[], &[1])]);
    let p = pipeline(&f, &fake, true);
    p.pick(&f.repo, &entry(&f)).await;
    let before = kept(&f).unwrap().came_about;

    seat(&f, S2, 10);
    history(&f, S2, 10, &[("bigger", "Bigger."), ("good", "Landed.")]);
    open_arc(&f, "look", "x", &at(9));
    log_append(
        &f,
        &format!("{}  look  arc-stage  implement {S2} opus", at(9)),
    );
    join_arc(&f, "look", &at(20));
    fs::remove_file(history_path(&f, S1)).unwrap();
    let picked = p.pick(&f.repo, &entry(&f)).await;
    assert!(matches!(picked, Picked::Kept { .. }), "{picked:?}");
    let after = kept(&f).unwrap();
    assert_eq!(after.came_about, before);
    assert_eq!(numbers(&after.work), [1, 2]);
}

#[tokio::test]
async fn a_session_made_private_while_the_model_chose_keeps_nothing() {
    let f = talked(&TALK, 4);
    // The session went on as another segment of its line, and hiding that one
    // hides the whole line.
    let project = f.repo.to_string_lossy();
    let engine = tugcore::engine::Engine::Claude;
    f.ledger
        .record_spawn(engine, S2, "ws", &project, "card-1", 2_000, S1, None)
        .unwrap();
    let wait = std::time::Duration::from_millis(300);
    let fake = FakeSpawner::slow(chose(&[3], &[]), "CHOOSING FOR", wait);
    let p = pipeline(&f, &fake, true);
    let on = entry(&f);
    let hide = async {
        while fake.spawn_count() == 0 {
            tokio::task::yield_now().await;
        }
        f.ledger.set_session_private(S2, true).unwrap();
    };
    let (picked, ()) = tokio::join!(p.pick(&f.repo, &on), hide);
    assert!(matches!(picked, Picked::Failed(_)), "{picked:?}");
    assert!(kept(&f).is_none());
}

#[test]
fn a_line_names_what_it_may_have_left_to_choose_for() {
    let f = fixture();
    let c = f.cycle.clone();
    let r = record(&f, &c);
    let (sketch, brief) = (r.sketches[0].id.clone(), r.entries[0].brief_id.clone());
    let text = "# Sketch\n\nAnother want.\n";
    let none = By::none();
    let other = record_free_sketch(&f.paths, &f.repo, text, None, &none, Written::AtTheTime);
    let other = other.unwrap().id;
    add_sketch(&f.paths, &f.repo, &c, &other, None).unwrap();
    add_entry(
        &f.paths,
        &f.repo,
        &c,
        NewEntry {
            brief: "briefs/y-brief.md".into(),
            from: vec!["B".into()],
            ..NewEntry::default()
        },
    )
    .unwrap();
    let on_sketch = PickSubject::Sketch { id: sketch.clone() };
    let first = PickSubject::Entry { n: 1 };
    let second = PickSubject::Entry { n: 2 };
    let named = |kind, object, detail| -> Vec<PickSubject> {
        let line = work_line(kind, object, detail);
        let picks = picks_for(&f.paths, &f.repo, &line).into_iter();
        picks.map(|p| p.on).collect()
    };
    let recorded = || {
        let sketch = sketch.clone();
        let line = WorkObject::Sketch { sketch };
        named(WorkKind::SketchRecorded, line, json!({"version": 2}))
    };
    assert_eq!(recorded(), [on_sketch.clone(), first.clone()]);
    let line = work_line(
        WorkKind::SketchRecorded,
        WorkObject::Sketch {
            sketch: sketch.clone(),
        },
        json!({}),
    );
    assert!(
        !wakes_keeper(line.kind) && subjects_for(&f.paths, &f.repo, &line).is_empty(),
        "a recorded sketch has the keeper choose, and tend nothing"
    );
    let committed = WorkObject::Brief { brief };
    assert_eq!(
        named(WorkKind::BriefCommitted, committed, json!({})),
        [on_sketch.clone(), first.clone()]
    );
    let other = PickSubject::Sketch { id: other };
    let everything = [on_sketch, other, first.clone(), second.clone()];
    let stated = || WorkObject::Stated { stated: S1.into() };
    assert_eq!(
        named(WorkKind::ArcsStated, stated(), json!({"cycles": [c]})),
        everything
    );
    let whole = WorkObject::Cycle {
        cycle: c.clone(),
        n: 0,
    };
    assert_eq!(named(WorkKind::CycleKeep, whole, json!({})), everything);

    open_arc(&f, "look", "x", &at(9));
    let arc = |arc: &str| WorkObject::Arc {
        arc: arc.into(),
        created: None,
    };
    assert_eq!(named(WorkKind::ArcJoined, arc("look"), json!({})), [first]);
    assert_eq!(named(WorkKind::ArcJoined, arc("other"), json!({})), []);
    assert_eq!(named(WorkKind::ArcOpened, arc("look"), json!({})), []);

    rewrite(&f, &c, |r| r.entries[1].dropped = Some(at(9)));
    let left = named(WorkKind::ArcsStated, stated(), json!({"cycles": [c]}));
    assert!(!left.contains(&second), "a dropped entry is not chosen for");
    join_arc(&f, "look", &at(20));
    tugarc_core::cycle::shelve_cycle(&f.paths, &f.repo, &c).unwrap();
    assert_eq!(recorded(), [], "nor is anything on a shelved cycle");
}

/// Everything a queue holds, in the order it is taken.
fn drained(queue: &KeeperQueue) -> Vec<PickFor> {
    let works = std::iter::from_fn(|| queue.take());
    works
        .map(|work| match work {
            Work::Pick(_, pick) => pick,
            Work::Tend(..) => panic!("an opening tends nothing: {work:?}"),
        })
        .collect()
}

fn opened(f: &Fixture) -> Vec<PickFor> {
    let queue = KeeperQueue::default();
    queue.backfill(&f.paths, std::slice::from_ref(&f.repo));
    drained(&queue)
}

fn sketch_of(f: &Fixture, cycle: &str) -> PickFor {
    PickFor {
        cycle: cycle.into(),
        on: PickSubject::Sketch {
            id: record(f, cycle).sketches[0].id.clone(),
        },
    }
}

/// A cycle holding one sketch that names turn 1 of S1, last changed `updated`.
fn another_cycle(f: &Fixture, updated: &str) -> String {
    let text = format!("# Sketch\n\nMore.\n\nSource: session {S1}, turns 1-1\n");
    let none = By::none();
    let sketch =
        record_free_sketch(&f.paths, &f.repo, &text, None, &none, Written::AtTheTime).unwrap();
    let cycle = create_cycle(&f.paths, &f.repo, "Other", None).unwrap().id;
    add_sketch(&f.paths, &f.repo, &cycle, &sketch.id, None).unwrap();
    rewrite(f, &cycle, |r| r.updated = updated.into());
    cycle
}

#[test]
fn an_opened_projects_cycles_are_filled_in_latest_changed_first() {
    let f = talked(&TALK, 4);
    rewrite(&f, &f.cycle, |r| r.updated = at(10));
    let later = another_cycle(&f, &at(20));
    let earlier = another_cycle(&f, &at(5));
    let shelved = another_cycle(&f, &at(30));
    tugarc_core::cycle::shelve_cycle(&f.paths, &f.repo, &shelved).unwrap();
    let moved = another_cycle(&f, &at(40));
    rewrite(&f, &moved, |r| r.moved_to = Some(later.clone()));
    let all = [
        sketch_of(&f, &later),
        sketch_of(&f, &f.cycle),
        entry(&f),
        sketch_of(&f, &earlier),
    ];
    assert_eq!(opened(&f), all);

    // A line in the log goes ahead of all of it, and is not done twice.
    let queue = KeeperQueue::default();
    let roots = std::slice::from_ref(&f.repo);
    queue.backfill(&f.paths, roots);
    let sketch = record(&f, &earlier).sketches[0].id.clone();
    let line = work_line(
        WorkKind::SketchRecorded,
        WorkObject::Sketch { sketch },
        json!({}),
    );
    let root = f.repo.clone();
    queue.wake(&f.paths, &KeeperWake { root, line });
    queue.backfill(&f.paths, roots);
    let [a, b, c, d] = all;
    assert_eq!(drained(&queue), [d, a, b, c]);
}

#[tokio::test]
async fn an_opening_asks_for_each_once_and_again_under_newer_rules() {
    let f = talked(&TALK, 4);
    // The arc is running, and what was said on it so far is not offered.
    seat(&f, S2, 10);
    history(&f, S2, 10, &[("make it bigger", "Bigger.")]);
    open_arc(&f, "look", "x", &at(9));
    log_append(
        &f,
        &format!("{}  look  arc-stage  implement {S2} opus", at(9)),
    );
    let fake = FakeSpawner::new(vec![chose(&[3], &[]), chose(&[3], &[])]);
    let queue = Arc::new(KeeperQueue::default());
    queue.backfill(&f.paths, std::slice::from_ref(&f.repo));
    queue.close();
    run_keeper(keeper(&f, &fake, true), queue).await;
    let asked = fake.turns_seen();
    assert_eq!(asked.len(), 2, "the sketch and the entry");
    assert!(asked.iter().all(|ask| !ask.contains("make it bigger")));
    assert_eq!(opened(&f), [], "a second opening finds them picked");

    let path = record(&f, &f.cycle)
        .dir
        .join(tugarc_core::excerpt::EXCERPTS_JSON);
    let mut file = read_excerpts(&f.paths, &f.repo, &f.cycle);
    let of_entry = file.picks.iter_mut().find(|p| p.subject == entry(&f).on);
    of_entry.unwrap().rules = 0;
    fs::write(path, serde_json::to_string(&file).unwrap()).unwrap();
    assert_eq!(opened(&f), [entry(&f)], "only the one older rules made");
}

#[tokio::test]
async fn a_session_this_ledger_does_not_hold_leaves_the_pick_to_another_tug() {
    let f = fixture();
    let text = format!("# Sketch\n\nA look.\n\nSource: session {S3}, turns 1-1\n");
    let id = record(&f, &f.cycle).sketches[0].id.clone();
    let (none, again) = (By::none(), Some(id.as_str()));
    record_free_sketch(&f.paths, &f.repo, &text, again, &none, Written::AtTheTime).unwrap();
    let fake = FakeSpawner::failing();
    let p = pipeline(&f, &fake, true);
    assert_eq!(p.pick(&f.repo, &entry(&f)).await, Picked::Unknown);
    assert!(kept(&f).is_none());

    // Once it is known here and its history is gone, there is nothing.
    seat(&f, S3, 0);
    assert_eq!(p.pick(&f.repo, &entry(&f)).await, Picked::Nothing);
    assert_eq!(fake.spawn_count(), 0);
}
