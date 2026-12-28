use super::*;
use crate::cycle::{
    CYCLE_JSON, NewEntry, PlaceArc, add_entry, add_sketch, arc_log_text, create_cycle, place_arc,
};
use crate::sketch::{Written, record_free_sketch};
use crate::work_log::By;
use tempfile::TempDir;

const S1: &str = "11111111-1111-4111-8111-111111111111";
const S2: &str = "22222222-2222-4222-8222-222222222222";

fn said(text: &str) -> ConversationItem {
    ConversationItem::Said { text: text.into() }
}

fn prose(text: &str) -> ConversationItem {
    ConversationItem::Prose { text: text.into() }
}

fn tools(count: usize) -> ConversationItem {
    ConversationItem::Tools { count }
}

fn picture(name: &str, pasted: bool) -> ConversationItem {
    ConversationItem::Picture {
        picture: PictureRef(name.into()),
        media_type: "image/png".into(),
        pasted,
    }
}

fn turn(number: usize, items: Vec<ConversationItem>) -> ConversationTurn {
    ConversationTurn {
        number,
        record: Some(format!("record-{number}")),
        opened_at: Some(format!("2026-12-01T00:{number:02}:00.000Z")),
        last_at: None,
        model: None,
        items,
    }
}

/// A turn of `session` that was read: a question and its answer.
fn heard(session: &str, number: usize) -> HeardTurn {
    HeardTurn {
        session: session.into(),
        turn: turn(
            number,
            vec![
                said(&format!("asked {number}")),
                prose(&format!("answered {number}")),
            ],
        ),
        read: true,
    }
}

fn heard_all(came_about: usize, work: usize) -> Heard {
    Heard {
        came_about: (1..=came_about).map(|n| heard(S1, n)).collect(),
        work: (1..=work).map(|n| heard(S2, n)).collect(),
        private: Vec::new(),
    }
}

fn came(turn: usize) -> TurnAddress {
    TurnAddress {
        half: Half::CameAbout,
        session: S1.into(),
        turn,
    }
}

fn work(turn: usize) -> TurnAddress {
    TurnAddress {
        half: Half::Work,
        session: S2.into(),
        turn,
    }
}

fn numbers(half: &ShownHalf) -> Vec<usize> {
    half.turns.iter().map(|t| t.turn).collect()
}

fn left_out(passages: usize, calls: usize) -> ShownItem {
    ShownItem::LeftOut { passages, calls }
}

fn shows_prose(text: &str) -> ShownItem {
    ShownItem::Prose { text: text.into() }
}

fn shows_said(text: &str) -> ShownItem {
    ShownItem::Said { text: text.into() }
}

// ── What a turn shows ────────────────────────────────────────────────────────

#[test]
fn a_turn_shows_the_words_and_the_answer_and_marks_the_rest() {
    let words = "Why?\n\n  - it *indents*\t\u{2026}";
    let shown = shown_items(&turn(
        1,
        vec![
            said(words),
            prose("Let me look."),
            tools(3),
            prose("Found it."),
            tools(1),
            prose("First passage."),
            prose("Second passage."),
        ],
    ));
    assert_eq!(
        shown,
        [
            shows_said(words),
            left_out(2, 4),
            shows_prose("First passage."),
            shows_prose("Second passage."),
        ]
    );
}

#[test]
fn a_turn_with_nothing_left_out_has_no_mark() {
    let shown = shown_items(&turn(1, vec![said("Hi"), prose("Hello")]));
    assert_eq!(shown, [shows_said("Hi"), shows_prose("Hello")]);
}

#[test]
fn a_turn_that_stops_at_a_call_shows_the_last_thing_said_before_it() {
    let shown = shown_items(&turn(
        1,
        vec![said("Go"), prose("One."), tools(1), prose("Two."), tools(2)],
    ));
    assert_eq!(
        shown,
        [
            shows_said("Go"),
            left_out(1, 1),
            shows_prose("Two."),
            left_out(0, 2),
        ]
    );
}

#[test]
fn a_mark_is_broken_by_the_user_and_not_by_a_tools_picture() {
    let shown = shown_items(&turn(
        1,
        vec![
            tools(1),
            picture("a:0.0", false),
            prose("Working."),
            tools(1),
            said("One more thing"),
            tools(2),
            prose("Done."),
        ],
    ));
    assert_eq!(
        shown,
        [
            left_out(1, 2),
            ShownItem::Picture {
                picture: PictureRef("a:0.0".into()),
                media_type: "image/png".into(),
                pasted: false,
            },
            shows_said("One more thing"),
            left_out(0, 2),
            shows_prose("Done."),
        ]
    );
}

// ── What a choice comes to ───────────────────────────────────────────────────

#[test]
fn each_half_is_held_to_its_budget_in_the_order_chosen() {
    let heard = heard_all(10, 10);
    // Chosen from the end backward, so the order kept in is not the order
    // chosen in.
    let chosen: Vec<TurnAddress> = (1..=10).rev().flat_map(|n| [came(n), work(n)]).collect();
    let checked = Choice {
        heard: &heard,
        reasons: &[],
        stands: &[],
        always: &[],
        chosen: &chosen,
    }
    .check();
    assert_eq!(numbers(&checked.came_about), [5, 6, 7, 8, 9, 10]);
    assert_eq!(numbers(&checked.work), [7, 8, 9, 10]);
    assert_eq!(checked.dropped.len(), 4 + 6);
    assert!(
        checked
            .dropped
            .iter()
            .all(|(_, why)| *why == NotKept::OverBudget)
    );
}

#[test]
fn what_is_always_shown_comes_out_of_the_budget_first() {
    let mut heard = heard_all(10, 0);
    // Nobody read it, and it is shown all the same.
    heard.came_about[8].read = false;
    let chosen: Vec<TurnAddress> = (1..=9).map(came).collect();
    let checked = Choice {
        heard: &heard,
        reasons: &[],
        stands: &[],
        always: &[came(9)],
        chosen: &chosen,
    }
    .check();
    assert_eq!(numbers(&checked.came_about), [1, 2, 3, 4, 5, 9]);
    assert_eq!(checked.dropped.last(), Some(&(came(9), NotKept::Repeated)));
}

#[test]
fn a_turn_that_may_not_be_kept_is_dropped_with_its_reason() {
    let mut heard = heard_all(4, 2);
    heard.came_about[1].read = false;
    heard.came_about[2].turn = turn(3, vec![tools(4)]);
    heard.private = vec!["hidden".into()];
    let of = |session: &str, turn| TurnAddress {
        half: Half::CameAbout,
        session: session.into(),
        turn,
    };
    let checked = Choice {
        heard: &heard,
        reasons: &[],
        stands: &[],
        always: &[],
        chosen: &[
            of("hidden", 1),
            came(99),
            of(S2, 1),
            came(2),
            came(3),
            came(4),
            came(4),
        ],
    }
    .check();
    let why: Vec<NotKept> = checked.dropped.iter().map(|(_, why)| *why).collect();
    assert_eq!(
        why,
        [
            NotKept::Private,
            NotKept::NotThere,
            // A turn of the other half is not in this one.
            NotKept::NotThere,
            NotKept::NotRead,
            NotKept::NoWords,
            NotKept::Repeated,
        ]
    );
    assert_eq!(numbers(&checked.came_about), [4]);
}

#[test]
fn every_turn_left_out_is_counted_where_it_was() {
    let heard = heard_all(9, 3);
    let checked = Choice {
        heard: &heard,
        reasons: &[],
        stands: &[],
        always: &[],
        chosen: &[came(7), came(3), came(4)],
    }
    .check();
    let before: Vec<(usize, usize)> = checked
        .came_about
        .turns
        .iter()
        .map(|t| (t.turn, t.left_out_before))
        .collect();
    assert_eq!(before, [(3, 2), (4, 0), (7, 2)]);
    assert_eq!(checked.came_about.left_out_after, 2);
    // A half with nothing shown is all left out.
    assert!(checked.work.turns.is_empty());
    assert_eq!(checked.work.left_out_after, 3);
}

// ── The file ─────────────────────────────────────────────────────────────────

struct Project {
    _temp: TempDir,
    repo: PathBuf,
    paths: Paths,
    cycle: String,
    sketch: String,
}

/// A project with one cycle, whose sketch A is a brief's and whose entry 1
/// holds that brief.
fn project() -> Project {
    let temp = TempDir::new().unwrap();
    let repo = temp.path().join("repo");
    fs::create_dir_all(repo.join("briefs")).unwrap();
    fs::write(repo.join("briefs/x-brief.md"), "# x\n").unwrap();
    let paths = Paths::under(&temp.path().join("state"));
    let sketch = record_free_sketch(
        &paths,
        &repo,
        "# Sketch\n\nSeed.\n",
        None,
        &By::none(),
        Written::AtTheTime,
    )
    .unwrap()
    .id;
    let cycle = create_cycle(&paths, &repo, "Run", None).unwrap().id;
    add_sketch(&paths, &repo, &cycle, &sketch, None).unwrap();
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
    Project {
        _temp: temp,
        repo,
        paths,
        cycle,
        sketch,
    }
}

const ENTRY: PickSubject = PickSubject::Entry { n: 1 };

impl Project {
    fn file(&self) -> PathBuf {
        cycle_root(&self.paths, &self.repo)
            .join(&self.cycle)
            .join(EXCERPTS_JSON)
    }

    fn read(&self) -> Excerpts {
        read_excerpts(&self.paths, &self.repo, &self.cycle)
    }

    fn keep(&self, subject: &PickSubject, chosen: &[TurnAddress]) -> Result<Kept, ArcError> {
        let heard = heard_all(8, 0);
        keep_pick(
            &self.paths,
            &self.repo,
            &self.cycle,
            subject,
            MadeFrom::default(),
            Choice {
                heard: &heard,
                reasons: &[],
                stands: &[],
                always: &[],
                chosen,
            },
        )
    }

    fn stamp(&self, subject: &PickSubject) -> Pick {
        stamp_nothing(
            &self.paths,
            &self.repo,
            &self.cycle,
            subject,
            MadeFrom::default(),
        )
        .unwrap()
    }

    fn log(&self, line: &str) {
        let log = tugtool_core::paths::arc_log_path_at(&self.paths, &self.repo);
        fs::create_dir_all(log.parent().unwrap()).unwrap();
        let text = fs::read_to_string(&log).unwrap_or_default();
        fs::write(log, format!("{text}{line}\n")).unwrap();
    }

    fn made_from(&self, subject: &PickSubject) -> MadeFrom {
        let dir = cycle_root(&self.paths, &self.repo).join(&self.cycle);
        let record = read_at(&self.paths, &dir).unwrap();
        let log = arc_log_text(&self.paths, &self.repo);
        made_from(&self.paths, log.as_str(), &record, subject)
    }
}

#[test]
fn a_pick_is_kept_for_each_subject_and_the_record_is_untouched() {
    let p = project();
    let record = p.file().with_file_name(CYCLE_JSON);
    let before = fs::read(&record).unwrap();
    let sketch = PickSubject::Sketch {
        id: p.sketch.clone(),
    };
    let kept = p.keep(&ENTRY, &[came(2)]).unwrap().pick.unwrap();
    p.keep(&sketch, &[came(5)]).unwrap();
    assert_eq!(p.read().of(&ENTRY), Some(&kept));
    assert_eq!(numbers(&p.read().of(&sketch).unwrap().came_about), [5]);
    // A second pick takes the first one's place.
    p.keep(&ENTRY, &[came(3)]).unwrap();
    assert_eq!(numbers(&p.read().of(&ENTRY).unwrap().came_about), [3]);
    assert_eq!(p.read().picks.len(), 2);
    assert_eq!(fs::read(&record).unwrap(), before);
}

#[test]
fn a_choice_with_nothing_to_keep_writes_nothing() {
    let p = project();
    let kept = p.keep(&ENTRY, &[came(99)]).unwrap();
    assert_eq!(kept.pick, None);
    assert_eq!(kept.dropped, [(came(99), NotKept::NotThere)]);
    assert!(!p.file().exists());
    assert!(p.read().is_due(&ENTRY, &MadeFrom::default()));
}

#[test]
fn a_subject_the_cycle_does_not_hold_is_refused() {
    let p = project();
    let err = p
        .keep(&PickSubject::Entry { n: 7 }, &[came(1)])
        .unwrap_err();
    assert!(err.to_string().contains("no entry 7"), "{err}");
    assert!(!p.file().exists());
}

#[test]
fn a_stamp_is_a_pick_and_takes_no_kept_words_away() {
    let p = project();
    assert!(p.stamp(&ENTRY).nothing);
    assert!(!p.read().is_due(&ENTRY, &MadeFrom::default()));

    p.keep(&ENTRY, &[came(2)]).unwrap();
    let stamped = p.stamp(&ENTRY);
    assert!(!stamped.nothing);
    assert_eq!(numbers(&stamped.came_about), [2]);
    assert_eq!(p.read().of(&ENTRY), Some(&stamped));
}

#[test]
fn a_pick_by_older_rules_is_due_and_one_by_newer_rules_is_not() {
    let p = project();
    p.keep(&ENTRY, &[came(2)]).unwrap();
    let mut file = p.read();
    assert!(!file.is_due(&ENTRY, &MadeFrom::default()));
    file.picks[0].rules = PICK_RULES - 1;
    assert!(file.is_due(&ENTRY, &MadeFrom::default()));
    file.picks[0].rules = PICK_RULES + 1;
    assert!(!file.is_due(&ENTRY, &MadeFrom::default()));
}

#[test]
fn a_pick_made_before_the_join_is_due_after_it_and_not_while_the_arc_runs() {
    let p = project();
    p.keep(&ENTRY, &[came(2)]).unwrap();
    p.log("2026-11-01T00:00:00Z  look  arc-start  briefs/x-brief.md");
    place_arc(
        &p.paths,
        &p.repo,
        PlaceArc {
            arc: "look",
            brief: "briefs/x-brief.md",
            sketch: None,
            name: None,
            by: &By::none(),
        },
    )
    .unwrap();
    let running = p.made_from(&ENTRY);
    assert_eq!(running, MadeFrom::default());
    assert!(!p.read().is_due(&ENTRY, &running));

    p.log("2026-11-02T00:00:00Z  look  302d43b5d1  joined");
    let joined = p.made_from(&ENTRY);
    assert_eq!(
        joined.ended,
        Some(EndedArc {
            name: "look".into(),
            created: Some("2026-11-01T00:00:00Z".into()),
            commit: Some("302d43b5d1".into()),
        })
    );
    assert!(p.read().is_due(&ENTRY, &joined));

    let heard = heard_all(2, 2);
    keep_pick(
        &p.paths,
        &p.repo,
        &p.cycle,
        &ENTRY,
        joined.clone(),
        Choice {
            heard: &heard,
            reasons: &[],
            stands: &[],
            always: &[work(2)],
            chosen: &[],
        },
    )
    .unwrap();
    assert!(!p.read().is_due(&ENTRY, &joined));
    let sketch = PickSubject::Sketch {
        id: p.sketch.clone(),
    };
    assert_eq!(p.made_from(&sketch), MadeFrom::default());
}

#[test]
fn a_field_this_binary_does_not_know_survives_a_rewrite() {
    let p = project();
    let sketch = PickSubject::Sketch {
        id: p.sketch.clone(),
    };
    p.keep(&ENTRY, &[came(2)]).unwrap();
    let mut json: serde_json::Value =
        serde_json::from_str(&fs::read_to_string(p.file()).unwrap()).unwrap();
    json["later"] = "file".into();
    json["picks"][0]["later"] = "pick".into();
    json["picks"][0]["came_about"]["later"] = "half".into();
    json["picks"][0]["came_about"]["turns"][0]["later"] = "turn".into();
    fs::write(p.file(), json.to_string()).unwrap();

    p.keep(&sketch, &[came(1)]).unwrap();
    let after: serde_json::Value =
        serde_json::from_str(&fs::read_to_string(p.file()).unwrap()).unwrap();
    assert_eq!(after["later"], "file");
    assert_eq!(after["picks"][0], json["picks"][0]);
    assert_eq!(after["picks"].as_array().unwrap().len(), 2);

    // A new pick for the same subject keeps what was said of the pick.
    p.keep(&ENTRY, &[came(3)]).unwrap();
    assert_eq!(p.read().of(&ENTRY).unwrap().extra["later"], "pick");
}

#[test]
fn a_newer_file_is_neither_due_nor_written_over() {
    let p = project();
    // A shape this binary cannot read at all.
    let newer = r#"{"version": 2, "picks": {"entry-1": []}}"#;
    fs::write(p.file(), newer).unwrap();
    assert!(!p.read().is_due(&ENTRY, &MadeFrom::default()));
    let err = p.keep(&ENTRY, &[came(1)]).unwrap_err();
    assert!(err.to_string().contains("too old"), "{err}");
    assert_eq!(fs::read_to_string(p.file()).unwrap(), newer);
}

#[test]
fn an_unreadable_file_is_no_picks_and_is_made_again() {
    let p = project();
    fs::write(p.file(), "not json").unwrap();
    assert!(p.read().is_due(&ENTRY, &MadeFrom::default()));
    p.keep(&ENTRY, &[came(1)]).unwrap();
    assert_eq!(numbers(&p.read().of(&ENTRY).unwrap().came_about), [1]);
}

#[test]
fn writers_at_once_lose_no_pick() {
    let p = project();
    let sketch = PickSubject::Sketch {
        id: p.sketch.clone(),
    };
    std::thread::scope(|scope| {
        for subject in [&ENTRY, &sketch] {
            for n in 1..=4 {
                let p = &p;
                scope.spawn(move || p.keep(subject, &[came(n)]).unwrap());
            }
        }
    });
    let file = p.read();
    assert_eq!(file.picks.len(), 2);
    assert!(file.of(&ENTRY).is_some() && file.of(&sketch).is_some());
}

#[test]
fn each_mark_stands_for_the_passages_and_calls_left_out_at_it() {
    let one = turn(
        1,
        vec![
            said("Go."),
            prose("Looking."),
            tools(2),
            picture("shot", false),
            prose("Found it."),
            tools(1),
            said("And?"),
            tools(3),
            prose("Done."),
        ],
    );
    let marks = shown_items(&one)
        .iter()
        .filter(|i| matches!(i, ShownItem::LeftOut { .. }))
        .count();
    assert_eq!(marks, 2);
    // The picture is shown, so the mark it stands beside does not hold it.
    assert_eq!(
        left_out_items(&one, 0),
        Some(vec![
            prose("Looking."),
            tools(2),
            prose("Found it."),
            tools(1)
        ])
    );
    assert_eq!(left_out_items(&one, 1), Some(vec![tools(3)]));
    assert_eq!(left_out_items(&one, 2), None);
}

#[test]
fn a_pick_is_due_after_its_sketch_names_other_turns_and_after_a_request_to_keep() {
    let p = project();
    let sketch = PickSubject::Sketch {
        id: p.sketch.clone(),
    };
    let first = p.made_from(&ENTRY);
    assert_eq!(first, MadeFrom::default(), "nothing is named yet");
    p.keep(&ENTRY, &[came(2)]).unwrap();
    let text = "# Sketch\n\nSeed.\n\nSource: session one, turns 2-3\n";
    let none = By::none();
    let again = Some(p.sketch.as_str());
    record_free_sketch(&p.paths, &p.repo, text, again, &none, Written::AtTheTime).unwrap();
    let named = p.made_from(&ENTRY);
    let turns: Vec<Option<u32>> = named.named.iter().map(|t| t.turn).collect();
    assert_eq!(turns, [Some(2), Some(3)]);
    assert_eq!(
        p.made_from(&sketch),
        named,
        "both rest on the sketch's turns"
    );
    assert!(p.read().is_due(&ENTRY, &named));

    let choice = |made: &MadeFrom| {
        let choice = Choice {
            heard: &heard_all(8, 0),
            reasons: &[],
            stands: &[],
            always: &[],
            chosen: &[came(3)],
        };
        keep_pick(&p.paths, &p.repo, &p.cycle, &ENTRY, made.clone(), choice).unwrap();
    };
    choice(&named);
    assert!(!p.read().is_due(&ENTRY, &named));

    let object = crate::work_log::WorkObject::Cycle {
        cycle: p.cycle.clone(),
        n: 0,
    };
    let kind = crate::work_log::WorkKind::CycleKeep;
    let detail = serde_json::json!({"note": "show the turn about the seed"});
    crate::work_log::append(&p.paths, &p.repo, kind, object, detail, &none).unwrap();
    let asked = p.made_from(&ENTRY);
    assert!(asked.keep.is_some());
    assert!(p.read().is_due(&ENTRY, &asked));
    choice(&asked);
    assert!(!p.read().is_due(&ENTRY, &asked), "once for each request");
}

#[test]
fn a_reason_is_logged_for_a_kept_turn_and_left_out_when_it_is_too_long() {
    let p = project();
    let why = |turn: TurnAddress, why: &str| Reason {
        turn,
        why: why.into(),
    };
    let chosen = [came(1), came(2), came(99)];
    let choice = Choice {
        heard: &heard_all(4, 0),
        reasons: &[
            why(came(1), " says\nwhat is wanted "),
            why(came(2), &"w".repeat(REASON_LIMIT + 1)),
            why(came(99), "it is not there"),
        ],
        stands: &[],
        always: &[],
        chosen: &chosen,
    };
    let made = MadeFrom::default();
    let kept = keep_pick(&p.paths, &p.repo, &p.cycle, &ENTRY, made, choice).unwrap();
    let pick = kept.pick.unwrap();
    assert_eq!(numbers(&pick.came_about), [1, 2]);
    assert_eq!(pick.reasons, [why(came(1), "says what is wanted")]);
    let [dropped] = &pick.dropped[..] else {
        panic!("one was not kept: {:?}", pick.dropped);
    };
    assert_eq!(dropped.turn, came(99));
    assert_eq!(dropped.reason, NotKept::NotThere.as_str());
    assert_eq!(p.read().of(&ENTRY), Some(&pick), "and it is read back");
}

#[test]
fn a_half_that_stands_keeps_its_words_when_the_other_is_chosen() {
    let p = project();
    p.keep(&ENTRY, &[came(2), came(4)]).unwrap();
    let choice = Choice {
        heard: &heard_all(0, 3),
        reasons: &[],
        stands: &[Half::CameAbout],
        always: &[],
        chosen: &[work(3)],
    };
    let made = MadeFrom::default();
    let kept = keep_pick(&p.paths, &p.repo, &p.cycle, &ENTRY, made, choice).unwrap();
    let pick = kept.pick.unwrap();
    assert_eq!(numbers(&pick.came_about), [2, 4]);
    assert_eq!(numbers(&pick.work), [3]);
}
