use super::*;
use serde_json::{Value, json};
use tugarc_core::cycle::{NewEntry, PlaceArc};
use tugarc_core::work_log::By;
use tugcore::claude_home::ClaudeHome;
use tugcore::engine::Engine;
use tugcore::test_fixtures::git::GitFixture;

/// A data root, a project with one cycle, and a ledger whose histories are
/// under the same scratch directory.
struct World {
    _dir: tempfile::TempDir,
    paths: Paths,
    repo: PathBuf,
    ledger: SessionLedger,
    cycle: String,
    log: String,
}

/// A time on the day everything here happens, as minutes past ten.
fn at(minute: u32) -> String {
    format!("2026-12-20T10:{minute:02}:00.000Z")
}

fn ms(minute: u32) -> i64 {
    parse_timestamp_millis(&at(minute)).unwrap()
}

/// One turn of a history: its opening minute, the words, and the reply, which
/// comes half a minute later.
fn turn(minute: u32, words: &str, reply: Value) -> [Value; 2] {
    let uuid = format!("u-{minute}");
    [
        json!({
            "type": "user", "uuid": uuid, "timestamp": at(minute), "permissionMode": "default",
            "message": { "content": [{ "type": "text", "text": words }] },
        }),
        json!({
            "type": "assistant", "uuid": format!("a-{minute}"), "parentUuid": uuid,
            "timestamp": at(minute).replace(":00.000Z", ":30.000Z"),
            "message": { "content": [reply] },
        }),
    ]
}

fn text(words: &str) -> Value {
    json!({ "type": "text", "text": words })
}

fn stage_prompt(arc: &str, step: u32) -> String {
    format!(
        "/tugplug:arc-implement {arc} implement Step {step} and end the turn; it is the arc's last step\n\nwhere: worktree /w · session s bound · stage implement · Step {step} in hand, through {step}"
    )
}

impl World {
    fn new() -> Self {
        let dir = tempfile::tempdir().unwrap();
        let paths = Paths::under(&dir.path().join("data"));
        let repo = dir.path().canonicalize().unwrap().join("repo");
        std::fs::create_dir_all(repo.join("briefs")).unwrap();
        GitFixture::init(&repo);
        let cycle = tugarc_core::cycle::create_cycle(&paths, &repo, "Cycle", None)
            .unwrap()
            .id;
        let home = ClaudeHome::at(dir.path().join("claude"));
        let ledger = SessionLedger::open_in_memory_with_home(home).unwrap();
        World {
            paths,
            repo,
            ledger,
            cycle,
            log: String::new(),
            _dir: dir,
        }
    }

    /// Seat `session` on `line` at `minute`, with a history of `turns`.
    fn session(&self, session: &str, line: &str, minute: u32, turns: &[[Value; 2]]) {
        self.seat(session, line, minute);
        let mut parent = Value::Null;
        let mut lines = String::new();
        for record in turns.iter().flatten() {
            let mut record = record.clone();
            if record["type"] == "user" {
                record["parentUuid"] = parent.clone();
            }
            parent = record["uuid"].clone();
            lines.push_str(&format!("{record}\n"));
        }
        self.write(session, &lines);
    }

    fn seat(&self, session: &str, line: &str, minute: u32) {
        self.ledger
            .record_spawn(
                Engine::default(),
                session,
                "ws",
                "/proj",
                &format!("card-{line}"),
                ms(minute),
                line,
                Some(&format!("{line}-callsign")),
            )
            .unwrap();
    }

    fn write(&self, session: &str, lines: &str) {
        let path = self.ledger.segment_history(session, "/proj").unwrap();
        std::fs::create_dir_all(path.parent().unwrap()).unwrap();
        std::fs::write(path, lines).unwrap();
    }

    fn sketch(&self, source: &str) -> String {
        tugarc_core::sketch::record_free_sketch(
            &self.paths,
            &self.repo,
            &format!("# Sketch\n\nLand it.\n\nSource: {source}\n"),
            None,
            &By::none(),
            tugarc_core::sketch::Written::AtTheTime,
        )
        .unwrap()
        .id
    }

    /// Write one line of the project's arc log.
    fn log(&mut self, minute: u32, arc: &str, marker: &str, note: &str) {
        self.log
            .push_str(&format!("{}  {arc}  {marker}  {note}\n", at(minute)));
        self.write_log(&self.repo.clone(), &self.log.clone());
    }

    fn write_log(&self, repo: &Path, text: &str) {
        let path = tugtool_core::paths::arc_log_path_at(&self.paths, repo);
        std::fs::create_dir_all(path.parent().unwrap()).unwrap();
        std::fs::write(path, text).unwrap();
    }

    /// The cycle's one entry, from a sketch of `source`, carrying `arc`.
    fn entry(&self, source: &str, arc: Option<&str>) -> Subject {
        let sketch = self.sketch(source);
        let (paths, repo, id) = (&self.paths, &self.repo, &self.cycle);
        tugarc_core::cycle::add_sketch(paths, repo, id, &sketch, None).unwrap();
        let entry = NewEntry {
            brief: "briefs/a.md".into(),
            from: vec!["A".into()],
            ..NewEntry::default()
        };
        let n = tugarc_core::cycle::add_entry(paths, repo, id, entry).unwrap();
        if let Some(arc) = arc {
            tugarc_core::cycle::attach(paths, repo, id, n, arc).unwrap();
        }
        Subject::Entry {
            cycle: id.clone(),
            n,
        }
    }

    fn read(&self, subject: &Subject) -> WorkConversation {
        read_work(&self.paths, &self.ledger, subject).expect("the record is there")
    }
}

/// A part as the sessions and turn numbers it holds.
fn held(part: &Part) -> Vec<(&str, usize)> {
    part.turns
        .iter()
        .map(|t| (t.session_id.as_str(), t.turn.number))
        .collect()
}

fn callsign(part: &Part) -> Option<&str> {
    part.session.as_ref()?.callsign.as_deref()
}

/// The talk in one session, then an arc worked in two segments of another
/// line and landed.
fn landed() -> (World, Subject) {
    let mut w = World::new();
    w.session(
        "door",
        "talk",
        0,
        &[
            turn(1, "something else", text("ok")),
            turn(2, "the list needs a sort", text("by what?")),
            turn(3, "by name", text("I will write it up")),
            turn(4, "open it", text("opened")),
            turn(20, "a later matter", text("ok")),
        ],
    );
    let picture = json!({ "type": "tool_use", "id": "t", "name": "Bash", "input": {} });
    w.session(
        "impl",
        "work",
        5,
        &[turn(6, &stage_prompt("sorted", 1), picture)],
    );
    let shot = json!({
        "type": "user", "uuid": "shot", "parentUuid": "a-6", "timestamp": at(7),
        "message": { "content": [{ "type": "tool_result", "tool_use_id": "t", "content": [
            { "type": "image", "source": { "type": "base64", "media_type": "image/png", "data": "iVBORw0KGgo=" } },
        ] }] },
    });
    let path = w.ledger.segment_history("impl", "/proj").unwrap();
    let mut lines = std::fs::read_to_string(path).unwrap();
    lines.push_str(&format!("{shot}\n"));
    w.write("impl", &lines);
    w.session(
        "audit",
        "work",
        10,
        &[
            turn(
                11,
                "/tugplug:arc-audit sorted\n\nwhere: worktree /w · session s bound · stage audit",
                text("clean"),
            ),
            turn(12, "make it stable", text("done")),
            turn(30, "now another thing", text("sure")),
        ],
    );
    w.log(4, "sorted", "arc-start", "brief.md");
    w.log(5, "sorted", "arc-stage", "implement impl opus");
    w.log(10, "sorted", "arc-stage", "audit audit opus");
    w.log(15, "sorted", "302d43b5d1", "joined via card");
    let subject = w.entry("session door, turns 2–3", Some("sorted"));
    (w, subject)
}

#[test]
fn a_landed_arc_tells_how_it_came_about_and_every_stage_to_the_landing() {
    let (w, subject) = landed();
    let read = w.read(&subject);
    let [came] = &read.came_about[..] else {
        panic!("one session: {read:#?}");
    };
    assert_eq!(callsign(came), Some("talk-callsign"));
    assert_eq!(
        held(came),
        [("door", 2), ("door", 3), ("door", 4)],
        "the source's turns, on through the one that opened the arc"
    );
    let [work] = &read.work[..] else {
        panic!("one line: {read:#?}");
    };
    assert_eq!(work.session.as_ref().unwrap().session_id, "audit");
    assert_eq!(
        held(work),
        [("impl", 1), ("audit", 1), ("audit", 2)],
        "every segment, and nothing after the landing"
    );
    assert!(work.unreadable.is_none() && came.unreadable.is_none());
}

#[test]
fn a_session_that_holds_both_halves_shows_no_turn_twice() {
    let mut w = World::new();
    w.session(
        "one",
        "line",
        0,
        &[
            turn(1, "a sort, please", text("ok")),
            turn(3, "open it", text("opened")),
            turn(5, &stage_prompt("sorted", 1), text("built")),
            turn(8, "bigger", text("done")),
        ],
    );
    w.log(3, "sorted", "arc-start", "brief.md");
    // The stage is recorded once its prompt has been sent.
    w.log(5, "sorted", "arc-stage", "implement one opus");
    let subject = w.entry("session one, turn 1", Some("sorted"));
    let read = w.read(&subject);
    assert_eq!(held(&read.came_about[0]), [("one", 1), ("one", 2)]);
    assert_eq!(held(&read.work[0]), [("one", 3), ("one", 4)]);
}

#[test]
fn two_lines_that_worked_an_arc_are_two_parts_in_the_order_they_began() {
    let mut w = World::new();
    w.session(
        "b1",
        "beta",
        4,
        &[turn(5, &stage_prompt("sorted", 1), text("one"))],
    );
    w.session(
        "a1",
        "alpha",
        6,
        &[
            turn(6, "before it took the arc", text("ok")),
            turn(8, &stage_prompt("sorted", 2), text("two")),
        ],
    );
    w.session(
        "b2",
        "beta",
        9,
        &[turn(10, &stage_prompt("sorted", 3), text("three"))],
    );
    w.log(4, "sorted", "arc-start", "brief.md");
    w.log(5, "sorted", "arc-stage", "implement b1 opus");
    w.log(8, "sorted", "arc-stage", "implement a1 opus");
    w.log(10, "sorted", "arc-stage", "implement b2 opus");
    let subject = w.entry("brief briefs/a.md", Some("sorted"));
    let read = w.read(&subject);
    let work: Vec<_> = read.work.iter().map(|p| (callsign(p), held(p))).collect();
    assert_eq!(
        work,
        [
            (Some("beta-callsign"), vec![("b1", 1), ("b2", 1)]),
            (Some("alpha-callsign"), vec![("a1", 2)]),
        ]
    );
    assert_eq!(
        read.came_about,
        [Part::unreadable(Unreadable::Unrecorded)],
        "no record names a session it came from"
    );
}

#[test]
fn an_arc_that_ran_in_another_project_is_read_from_that_projects_log() {
    let w = World::new();
    let site = w.repo.with_file_name("site");
    std::fs::create_dir_all(&site).unwrap();
    GitFixture::init(&site);
    w.session(
        "s",
        "line",
        5,
        &[turn(6, &stage_prompt("page", 1), text("built"))],
    );
    w.write_log(
        &site,
        &format!(
            "{}  page  arc-start  brief.md\n{}  page  arc-stage  implement s opus\n",
            at(4),
            at(5)
        ),
    );
    std::fs::write(w.repo.join("briefs/a.md"), "# Page\n").unwrap();
    let subject = w.entry("brief briefs/a.md", None);
    let brief = w.repo.join("briefs/a.md").display().to_string();
    let by = By::none();
    let place = PlaceArc {
        arc: "page",
        brief: &brief,
        sketch: None,
        name: None,
        by: &by,
    };
    tugarc_core::cycle::place_arc(&w.paths, &site, place).unwrap();
    assert_eq!(held(&w.read(&subject).work[0]), [("s", 1)]);
}

#[test]
fn an_arc_that_has_not_started_tells_only_how_it_came_about() {
    let w = World::new();
    w.session("door", "talk", 0, &[turn(1, "a sort", text("ok"))]);
    let subject = w.entry("session door, turn 1", None);
    let read = w.read(&subject);
    assert_eq!(held(&read.came_about[0]), [("door", 1)]);
    assert!(read.work.is_empty());
}

/// A turn latch as the supervisor leaves it.
fn latch(active: bool) -> crate::session_ledger::TurnLatch {
    crate::session_ledger::TurnLatch {
        active,
        turn_id: None,
    }
}

#[test]
fn a_running_arc_tells_the_turns_that_have_ended_and_that_it_is_working() {
    let mut w = World::new();
    let stage = stage_prompt("page", 1);
    let mut first = turn(6, &stage, text("Step 1 closed."));
    first[1]["message"]["stop_reason"] = "end_turn".into();
    let taking = turn(9, "And the footer?", text("Looking."));
    w.session("s", "work", 0, &[first, taking]);
    w.log(5, "page", "arc-start", "brief.md");
    w.log(5, "page", "arc-stage", "implement s opus");
    let subject = w.entry("session s, turn 9", Some("page"));

    w.ledger.set_turn_latch("s", latch(true));
    let work = &w.read(&subject).work[0];
    assert_eq!((held(work), work.working), (vec![("s", 1)], true));

    // Nobody is taking it now, so what it holds is all there will be.
    w.ledger.set_turn_latch("s", latch(false));
    let work = &w.read(&subject).work[0];
    assert_eq!(
        (held(work), work.working),
        (vec![("s", 1), ("s", 2)], false)
    );
}

#[test]
fn a_running_arc_is_followed_onto_each_segment_and_an_ended_one_is_not() {
    let mut w = World::new();
    let stage = stage_prompt("page", 1);
    w.session("one", "work", 0, &[turn(6, &stage, text("ok"))]);
    w.log(5, "page", "arc-start", "brief.md");
    w.log(5, "page", "arc-stage", "implement one opus");
    let subject = w.entry("session one, turn 1", Some("page"));
    let [one, two] = ["one", "two"].map(|id| w.ledger.segment_history(id, "/proj").unwrap());
    let watched =
        |w: &World| followed(&w.paths, &w.ledger, &subject).map(|f| (f.log.is_file(), f.histories));
    assert_eq!(watched(&w), Some((true, vec![one.clone()])));

    // Seated, with nothing written yet.
    w.seat("two", "work", 8);
    assert_eq!(watched(&w), Some((true, vec![one, two])));

    w.ledger.set_session_private("one", true).unwrap();
    assert_eq!(
        watched(&w),
        Some((true, vec![])),
        "a private line is not watched"
    );
    w.ledger.set_session_private("one", false).unwrap();

    w.log(12, "page", "302d43b5d1", "joined via card");
    assert_eq!(watched(&w), None);
    let sketch = Subject::Sketch { id: "ab".into() };
    assert_eq!(followed(&w.paths, &w.ledger, &sketch), None);
}

#[test]
fn a_sketch_tells_the_turns_it_names_and_no_more() {
    let (w, _) = landed();
    let id = w.sketch("session door, turns 1–2");
    let read = w.read(&Subject::Sketch { id });
    assert_eq!(held(&read.came_about[0]), [("door", 1), ("door", 2)]);
    assert!(read.work.is_empty());
}

#[test]
fn a_private_line_gives_its_reason_and_nothing_else_and_the_other_half_stands() {
    let (w, subject) = landed();
    // One private segment hides the line, the public one with it.
    w.ledger.set_session_private("audit", true).unwrap();
    let read = w.read(&subject);
    assert_eq!(read.work, [Part::unreadable(Unreadable::Private)]);
    assert_eq!(held(&read.came_about[0]).len(), 3);

    w.ledger.set_session_private("door", true).unwrap();
    let read = w.read(&subject);
    assert_eq!(read.came_about, [Part::unreadable(Unreadable::Private)]);
    let sent = serde_json::to_string(&read).unwrap();
    assert!(
        !sent.contains("door") && !sent.contains("talk-callsign"),
        "{sent}"
    );
}

#[test]
fn a_swept_history_and_an_unknown_session_each_say_so() {
    let (w, subject) = landed();
    std::fs::remove_file(w.ledger.segment_history("impl", "/proj").unwrap()).unwrap();
    let work = &w.read(&subject).work[0];
    assert_eq!(work.unreadable, Some(Unreadable::Missing));
    assert_eq!(held(work), [("audit", 1), ("audit", 2)], "the rest stands");

    let id = w.sketch("session nobody, turn 1");
    assert_eq!(
        w.read(&Subject::Sketch { id }).came_about,
        [Part::unreadable(Unreadable::Unrecorded)]
    );
}

#[test]
fn the_words_a_sketch_kept_stand_in_for_a_source_unless_it_is_private() {
    let w = World::new();
    w.seat("swept", "talk", 0);
    let kept = |session: &str| {
        let records = Records {
            sources: vec![Source {
                session: session.into(),
                turns: vec![(3, Some("a sort".into()))],
            }],
            ..Records::default()
        };
        came_about(&mut Histories::new(&w.ledger), &records).remove(0)
    };
    let words = [KeptWords {
        turn: 3,
        words: "a sort".into(),
    }];
    let swept = kept("swept");
    assert_eq!(
        (swept.unreadable, &swept.kept[..]),
        (Some(Unreadable::Missing), &words[..])
    );
    let unknown = kept("nobody");
    assert_eq!(
        (unknown.unreadable, &unknown.kept[..]),
        (Some(Unreadable::Unrecorded), &words[..])
    );
    w.ledger.set_session_private("swept", true).unwrap();
    assert_eq!(kept("swept"), Part::unreadable(Unreadable::Private));
}

#[test]
fn the_turn_that_stated_the_arc_carries_its_source_across_segments_of_a_line() {
    let w = World::new();
    w.session(
        "s1",
        "talk",
        0,
        &[
            turn(1, "a sort", text("ok")),
            turn(2, "by name", text("ok")),
        ],
    );
    w.session("s2", "talk", 3, &[turn(4, "or date", text("ok"))]);
    w.session(
        "s3",
        "talk",
        5,
        &[
            turn(6, "lay it out", text("ok")),
            turn(7, "later", text("ok")),
        ],
    );
    w.session(
        "far",
        "other",
        5,
        &[turn(6, "a", text("b")), turn(7, "queue it", text("ok"))],
    );
    let told = |stated: (&str, Option<u32>)| {
        let records = Records {
            sources: vec![Source {
                session: "s1".into(),
                turns: vec![(1, None)],
            }],
            stated: Some((stated.0.into(), stated.1)),
            ..Records::default()
        };
        let parts = came_about(&mut Histories::new(&w.ledger), &records);
        let held = |p: &Part| {
            held(p)
                .iter()
                .map(|(s, n)| format!("{s}#{n}"))
                .collect::<Vec<_>>()
        };
        parts.iter().map(held).collect::<Vec<_>>()
    };
    assert_eq!(told(("s3", Some(1))), [["s1#1", "s1#2", "s2#1", "s3#1"]]);
    assert_eq!(told(("far", Some(2))), [["s1#1"], ["far#2"]]);
    assert_eq!(told(("s1", Some(2))), [["s1#1", "s1#2"]]);
}

#[test]
fn a_source_carried_onto_a_fork_tells_no_turn_twice_and_none_it_left_behind() {
    let w = World::new();
    let shared = [
        turn(1, "a sort", text("by what?")),
        turn(2, "you choose", text("ok")),
    ];
    let mut parent = shared.to_vec();
    parent.push(turn(3, "by name", text("ok")));
    w.session("parent", "talk", 0, &parent);
    let mut fork = shared.to_vec();
    fork.push(turn(5, "by date", text("ok")));
    fork.push(turn(6, "lay it out", text("ok")));
    w.session("fork", "talk", 4, &fork);
    let records = Records {
        sources: vec![Source {
            session: "parent".into(),
            turns: vec![(1, None)],
        }],
        stated: Some(("fork".into(), Some(4))),
        ..Records::default()
    };
    let parts = came_about(&mut Histories::new(&w.ledger), &records);
    assert_eq!(parts.len(), 1);
    assert_eq!(
        held(&parts[0]),
        [("parent", 1), ("fork", 2), ("fork", 3), ("fork", 4)]
    );
}

#[test]
fn a_fork_tells_its_parents_turns_once_without_the_ones_it_left_behind() {
    let mut w = World::new();
    let opening = turn(5, &stage_prompt("sorted", 1), text("built"));
    w.session(
        "parent",
        "line",
        4,
        &[opening.clone(), turn(6, "no, wrong", text("ok"))],
    );
    w.session(
        "fork",
        "line",
        7,
        &[opening, turn(8, "like this", text("ok"))],
    );
    w.log(4, "sorted", "arc-start", "brief.md");
    w.log(5, "sorted", "arc-stage", "implement parent opus");
    let subject = w.entry("brief briefs/a.md", Some("sorted"));
    assert_eq!(held(&w.read(&subject).work[0]), [("fork", 1), ("fork", 2)]);
}

#[test]
fn what_a_rewind_took_back_and_what_the_wheel_sent_are_not_told() {
    let w = World::new();
    w.seat("s", "line", 0);
    let mut kept = turn(3, "by date", text("ok"));
    kept[0]["parentUuid"] = json!("a-1");
    let mut undone = turn(2, "by name", text("ok"));
    undone[0]["parentUuid"] = json!("a-1");
    let mut sent = turn(4, "Continue where you stopped.", text("on"));
    sent[0]["parentUuid"] = json!("a-3");
    let lines: String = [turn(1, "a sort", text("ok")), undone, kept, sent]
        .iter()
        .flatten()
        .map(|r| format!("{r}\n"))
        .collect();
    w.write("s", &lines);
    w.ledger
        .record_wheel_prompt("s", "p", "Continue where you stopped.", ms(4))
        .unwrap();
    let id = w.sketch("session s, turns 1–4");
    let read = w.read(&Subject::Sketch { id });
    assert_eq!(held(&read.came_about[0]), [("s", 1), ("s", 3), ("s", 4)]);
    let last = &read.came_about[0].turns[2].turn.items;
    assert_eq!(*last, [ConversationItem::Prose { text: "on".into() }]);
}

#[test]
fn a_picture_is_served_only_out_of_the_conversation_it_is_in() {
    let (w, subject) = landed();
    let shot = PictureRef("shot:0.0".into());
    let get = |subject: &Subject, session: &str| {
        read_work_picture(&w.paths, &w.ledger, subject, session, &shot)
    };
    assert_eq!(get(&subject, "impl").unwrap().media_type, "image/png");
    assert!(get(&subject, "audit").is_none(), "another session's");
    let id = w.sketch("session door, turn 2");
    assert!(
        get(&Subject::Sketch { id }, "impl").is_none(),
        "a session this sketch does not name"
    );
    w.ledger.set_session_private("impl", true).unwrap();
    assert!(get(&subject, "impl").is_none(), "refused with its session");
}

#[test]
fn a_record_that_is_not_there_is_no_conversation() {
    let (w, _) = landed();
    for subject in [
        Subject::Sketch {
            id: "00ff00ff".into(),
        },
        Subject::Entry {
            cycle: "00ff00ff".into(),
            n: 1,
        },
        Subject::Entry {
            cycle: w.cycle.clone(),
            n: 9,
        },
    ] {
        assert_eq!(
            read_work(&w.paths, &w.ledger, &subject),
            None,
            "{subject:?}"
        );
    }
}

#[test]
fn a_request_names_one_entry_or_one_sketch() {
    let ask = |query: &str| {
        let uri: axum::http::Uri = format!("/api/conversation?{query}").parse().unwrap();
        Query::<SubjectQuery>::try_from_uri(&uri)
            .ok()
            .and_then(|q| q.0.subject())
    };
    let sketch = Subject::Sketch { id: "ab".into() };
    assert_eq!(ask("sketch=ab"), Some(sketch));
    let entry = Subject::Entry {
        cycle: "cd".into(),
        n: 2,
    };
    assert_eq!(ask("cycle=cd&entry=2"), Some(entry));
    for wrong in [
        "",
        "cycle=cd",
        "entry=2",
        "cycle=cd&entry=2&sketch=ab",
        "session=s",
    ] {
        assert_eq!(ask(wrong), None, "{wrong}");
    }
}
