use super::*;
use serde_json::{Value, json};
use tugarc_core::cycle::{NewEntry, PlaceArc};
use tugarc_core::excerpt::{keep_pick, made_from, stamp_nothing};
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
    let sent = serde_json::to_string(&w.sent(&subject)).unwrap();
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

// ── The excerpt made by rule ─────────────────────────────────────────────────

/// A half as the sessions and turn numbers it shows, each with how many were
/// left out before it, and how many after the last.
fn shows(half: &ShownHalf) -> (Vec<(&str, usize, usize)>, usize) {
    let turns = half
        .turns
        .iter()
        .map(|t| (t.session.as_str(), t.turn, t.left_out_before))
        .collect();
    (turns, half.left_out_after)
}

impl World {
    fn excerpt(&self, subject: &Subject) -> Checked {
        let records = records_of(&self.paths, subject).expect("the record is there");
        choose(&mut Histories::new(&self.ledger), &records).checked
    }

    fn sent(&self, subject: &Subject) -> Excerpt {
        read_excerpt(&self.paths, &self.ledger, subject).expect("the record is there")
    }

    /// Keep `turns` for `subject`, chosen from its conversation as it is now.
    fn keep(&self, subject: &Subject, turns: &[(Half, &str, usize)]) {
        let (on, made) = self.pick_of(subject);
        let chosen: Vec<TurnAddress> = turns
            .iter()
            .map(|(half, session, turn)| TurnAddress {
                half: *half,
                session: (*session).into(),
                turn: *turn,
            })
            .collect();
        let choice = Choice {
            heard: &heard(&self.read(subject)),
            always: &[],
            chosen: &chosen,
            reasons: &[],
            stands: &[],
        };
        let kept = keep_pick(&self.paths, &self.repo, &self.cycle, &on, made, choice).unwrap();
        assert_eq!(kept.dropped, []);
    }

    fn pick_of(&self, subject: &Subject) -> (PickSubject, tugarc_core::excerpt::MadeFrom) {
        let on = match subject {
            Subject::Entry { n, .. } => PickSubject::Entry { n: *n },
            Subject::Sketch { id } => PickSubject::Sketch { id: id.clone() },
        };
        let (_, record) = tugarc_core::cycle::find_cycle(&self.paths, &self.cycle).remove(0);
        let made = made_from(&self.paths, self.log.as_str(), &record, &on);
        (on, made)
    }

    fn left_out(
        &self,
        subject: &Subject,
        (session, first, last): (&str, usize, usize),
        mark: Option<usize>,
    ) -> LeftOut {
        let span = span(session, first, last);
        read_left_out(&self.paths, &self.ledger, subject, &span, mark).expect("the record is there")
    }

    fn sweep(&self, session: &str) {
        std::fs::remove_file(self.ledger.segment_history(session, "/proj").unwrap()).unwrap();
    }
}

fn span(session: &str, first: usize, last: usize) -> Span {
    Span {
        session_id: session.into(),
        first,
        last,
    }
}

/// A part as what it shows in order: `#n` a turn, `#n*` one from its copy, and
/// a gap as its count, less those that are gone.
fn laid(part: &ExcerptPart) -> String {
    let gap = |gap: &Option<Gap>| {
        gap.as_ref().map(|gap| match gap.gone {
            0 => format!("…{}", gap.turns),
            gone => format!("…{}-{gone}", gap.turns),
        })
    };
    part.turns
        .iter()
        .flat_map(|turn| {
            let copy = if turn.gone { "*" } else { "" };
            [
                gap(&turn.left_out_before),
                Some(format!("{}#{}{copy}", turn.session_id, turn.number)),
            ]
        })
        .chain([gap(&part.left_out_after)])
        .flatten()
        .collect::<Vec<_>>()
        .join(" ")
}

/// Turns `from` to `to`, one a minute, each a question and its answer.
fn talk(from: u32, to: u32) -> Vec<[Value; 2]> {
    (from..=to)
        .map(|n| turn(n, &format!("ask {n}"), text(&format!("answer {n}"))))
        .collect()
}

#[test]
fn an_arc_nobody_chose_for_shows_what_its_records_name_and_the_last_answer() {
    let (w, subject) = landed();
    let excerpt = w.excerpt(&subject);
    assert_eq!(
        shows(&excerpt.came_about),
        (vec![("door", 2, 0), ("door", 3, 0), ("door", 4, 0)], 0)
    );
    // The first turn of `impl` holds a stage, a call and a picture and no
    // words, so there is nothing of that session to show.
    assert_eq!(
        shows(&excerpt.work),
        (vec![("audit", 1, 1), ("audit", 2, 0)], 0)
    );
}

#[test]
fn a_long_talk_keeps_its_first_words_and_the_turn_that_laid_the_arc_out() {
    let mut w = World::new();
    w.session("door", "talk", 0, &talk(1, 12));
    w.log(12, "sorted", "arc-start", "brief.md");
    let subject = w.entry("session door, turns 1–10", Some("sorted"));
    assert_eq!(
        shows(&w.excerpt(&subject).came_about),
        (
            vec![
                ("door", 1, 0),
                ("door", 2, 0),
                ("door", 3, 0),
                ("door", 4, 0),
                ("door", 5, 0),
                ("door", 12, 6),
            ],
            0
        )
    );
}

#[test]
fn a_long_work_shows_where_each_session_began_and_how_it_ended() {
    let mut w = World::new();
    w.log(1, "sorted", "arc-start", "brief.md");
    for (i, session) in ["a", "b", "c", "d", "e"].into_iter().enumerate() {
        let minute = 2 + 3 * i as u32;
        w.session(session, "work", minute, &talk(minute, minute + 2));
        w.log(
            minute,
            "sorted",
            "arc-stage",
            &format!("implement {session} opus"),
        );
    }
    let subject = w.entry("brief briefs/a.md", Some("sorted"));
    assert_eq!(
        shows(&w.excerpt(&subject).work),
        (vec![("a", 1, 0), ("b", 1, 2), ("c", 1, 2), ("e", 3, 7)], 0),
        "the last answer takes its place before the sessions do"
    );
}

#[test]
fn a_running_arc_shows_its_newest_answer_once_that_turn_has_ended() {
    let mut w = World::new();
    let stage = stage_prompt("page", 1);
    let mut first = turn(6, &stage, text("Step 1 closed."));
    first[1]["message"]["stop_reason"] = "end_turn".into();
    let taking = turn(9, "And the footer?", text("Looking."));
    w.session("s", "work", 0, &[first, taking]);
    w.log(5, "page", "arc-start", "brief.md");
    w.log(5, "page", "arc-stage", "implement s opus");
    let subject = w.entry("brief briefs/a.md", Some("page"));

    w.ledger.set_turn_latch("s", latch(true));
    let work = w.excerpt(&subject).work;
    assert_eq!(shows(&work), (vec![("s", 1, 0)], 0));

    w.ledger.set_turn_latch("s", latch(false));
    let work = w.excerpt(&subject).work;
    assert_eq!(shows(&work), (vec![("s", 1, 0), ("s", 2, 0)], 0));
    assert_eq!(
        work.turns[1].items,
        [
            ShownItem::Said {
                text: "And the footer?".into()
            },
            ShownItem::Prose {
                text: "Looking.".into()
            },
        ]
    );
}

#[test]
fn a_turn_a_rewind_took_back_is_neither_shown_nor_counted() {
    let w = World::new();
    w.seat("s", "line", 0);
    let mut kept = turn(3, "by date", text("ok"));
    kept[0]["parentUuid"] = json!("a-1");
    let mut undone = turn(2, "by name", text("ok"));
    undone[0]["parentUuid"] = json!("a-1");
    let lines: String = [turn(1, "a sort", text("ok")), undone, kept]
        .iter()
        .flatten()
        .map(|r| format!("{r}\n"))
        .collect();
    w.write("s", &lines);
    let id = w.sketch("session s, turns 1–3");
    let excerpt = w.excerpt(&Subject::Sketch { id });
    assert_eq!(
        shows(&excerpt.came_about),
        (vec![("s", 1, 0), ("s", 3, 0)], 0)
    );
    assert_eq!(shows(&excerpt.work), (vec![], 0));
}

#[test]
fn a_private_talk_shows_nothing_and_the_work_still_stands() {
    let (w, subject) = landed();
    w.ledger.set_session_private("door", true).unwrap();
    let excerpt = w.excerpt(&subject);
    assert_eq!(shows(&excerpt.came_about), (vec![], 0));
    assert_eq!(excerpt.work.turns.len(), 2);
}

/// The conversations and the turns the recap quotes from each, which the
/// page's own test of its recap reads too.
const RECAP_TURNS: &str =
    include_str!("../../../../tugdeck/src/components/arcs/__tests__/fixtures/recap-turns.json");

fn parts_in(half: &Value) -> Vec<Part> {
    let part = |part: &Value| Part {
        turns: part["turns"]
            .as_array()
            .unwrap()
            .iter()
            .map(|turn| PartTurn {
                session_id: turn["session_id"].as_str().unwrap().into(),
                turn: serde_json::from_value(turn.clone()).unwrap(),
            })
            .collect(),
        kept: part["kept"]
            .as_array()
            .into_iter()
            .flatten()
            .map(|kept| KeptWords {
                turn: kept["turn"].as_u64().unwrap() as u32,
                words: kept["words"].as_str().unwrap().into(),
            })
            .collect(),
        unreadable: part["unreadable"].as_str().map(|why| match why {
            "private" => Unreadable::Private,
            "missing" => Unreadable::Missing,
            other => panic!("the fixture does not use {other}"),
        }),
        ..Part::default()
    };
    half.as_array().unwrap().iter().map(part).collect()
}

#[test]
fn every_turn_the_recap_quotes_is_always_shown() {
    let fixture: Value = serde_json::from_str(RECAP_TURNS).unwrap();
    let addresses = |value: &Value| -> Vec<TurnAddress> {
        serde_json::from_value(value.clone()).expect("a list of turns")
    };
    for case in fixture["cases"].as_array().unwrap() {
        let name = &case["name"];
        let told = WorkConversation {
            came_about: parts_in(&case["conversation"]["came_about"]),
            work: parts_in(&case["conversation"]["work"]),
        };
        let always = always_shown(&told);
        assert_eq!(always, addresses(&case["always"]), "{name}");
        for quoted in addresses(&case["quoted"]) {
            assert!(always.contains(&quoted), "{name}: {quoted:?}");
        }
    }
}

// ── What is sent ─────────────────────────────────────────────────────────────

#[test]
fn what_was_chosen_is_sent_with_a_gap_for_every_turn_that_was_not() {
    let w = World::new();
    w.session("s", "talk", 0, &talk(1, 12));
    let subject = w.entry("session s, turns 1–12", None);
    w.keep(
        &subject,
        &[(Half::CameAbout, "s", 9), (Half::CameAbout, "s", 4)],
    );
    let sent = w.sent(&subject);
    let [came] = &sent.came_about[..] else {
        panic!("one part: {sent:#?}");
    };
    // The first words are shown whoever chooses, since the recap quotes them.
    assert_eq!(laid(came), "s#1 …2 s#4 …4 s#9 …3");
    let gap = came.turns[2].left_out_before.as_ref().unwrap();
    assert_eq!(gap.spans, [span("s", 5, 8)]);

    let LeftOut::Turns { turns } = w.left_out(&subject, ("s", 5, 8), None) else {
        panic!("the turns are there");
    };
    let numbers: Vec<_> = turns.iter().map(|t| t.number).collect();
    assert_eq!(numbers, [5, 6, 7, 8]);
    let words = |text: &str| text.to_string();
    assert_eq!(
        turns[0].items,
        [
            ShownItem::Said {
                text: words("ask 5")
            },
            ShownItem::Prose {
                text: words("answer 5")
            },
        ]
    );
}

#[test]
fn what_was_chosen_for_a_sketch_is_found_on_the_cycle_that_holds_it() {
    let w = World::new();
    w.session("s", "talk", 0, &talk(1, 9));
    w.entry("session s, turns 1–9", None);
    let (_, record) = tugarc_core::cycle::find_cycle(&w.paths, &w.cycle).remove(0);
    let subject = Subject::Sketch {
        id: record.sketches[0].id.clone(),
    };
    assert_eq!(
        laid(&w.sent(&subject).came_about[0]),
        "s#1 s#2 s#3 s#4 s#5 s#6 …3"
    );
    assert_eq!(w.sent(&subject).came_about_picked, None, "a rule chose");
    w.keep(&subject, &[(Half::CameAbout, "s", 8)]);
    assert_eq!(laid(&w.sent(&subject).came_about[0]), "s#1 …6 s#8 …1");
    assert!(w.sent(&subject).came_about_picked.is_some());
}

#[test]
fn a_mark_inside_a_turn_is_answered_with_what_was_left_out_there() {
    let w = World::new();
    w.seat("s", "talk", 0);
    let [ask, answer] = turn(1, "a sort", text("Looking."));
    let mut lines = format!("{ask}\n{answer}\n");
    let mut parent = "a-1".to_string();
    for (i, reply) in [
        json!({ "type": "tool_use", "id": "t", "name": "Bash", "input": {} }),
        text("Sorted."),
    ]
    .into_iter()
    .enumerate()
    {
        let uuid = format!("b-{i}");
        let record = json!({
            "type": "assistant", "uuid": uuid, "parentUuid": parent, "timestamp": at(2),
            "message": { "content": [reply] },
        });
        lines.push_str(&format!("{record}\n"));
        parent = uuid;
    }
    w.write("s", &lines);
    let id = w.sketch("session s, turn 1");
    let subject = Subject::Sketch { id };
    let shown = &w.sent(&subject).came_about[0].turns[0].items;
    assert_eq!(
        shown[1],
        ShownItem::LeftOut {
            passages: 1,
            calls: 1
        }
    );
    assert_eq!(
        w.left_out(&subject, ("s", 1, 1), Some(0)),
        LeftOut::Items {
            items: vec![
                ConversationItem::Prose {
                    text: "Looking.".into()
                },
                ConversationItem::Tools { count: 1 },
            ]
        }
    );
    assert_eq!(
        w.left_out(&subject, ("s", 1, 1), Some(1)),
        LeftOut::Gone,
        "the turn has one mark"
    );
}

#[test]
fn a_swept_history_leaves_the_kept_turns_and_says_how_many_are_gone() {
    let w = World::new();
    w.session("one", "talk", 0, &talk(1, 5));
    w.session("two", "talk", 6, &talk(7, 10));
    let subject = w.entry("session one, turns 1–5", None);
    let records = |w: &World| {
        let mut records = records_of(&w.paths, &subject).unwrap();
        records.stated = Some(("two".into(), Some(4)));
        records
    };
    let parts = |w: &World| {
        let sent = choose(&mut Histories::new(&w.ledger), &records(w)).lay_out();
        sent.came_about
    };
    // Kept while both could be read.
    let told = tell(&mut Histories::new(&w.ledger), &records(&w));
    let (on, made) = w.pick_of(&subject);
    let chosen = [("one", 1), ("one", 4), ("two", 3)].map(|(session, turn)| TurnAddress {
        half: Half::CameAbout,
        session: session.into(),
        turn,
    });
    let choice = Choice {
        heard: &heard(&told),
        always: &[],
        chosen: &chosen,
        reasons: &[],
        stands: &[],
    };
    keep_pick(&w.paths, &w.repo, &w.cycle, &on, made, choice).unwrap();
    let whole = parts(&w);
    assert_eq!(whole.len(), 1);
    assert_eq!(laid(&whole[0]), "one#1 …2 one#4 …3 two#3 …1");

    w.sweep("one");
    let swept = parts(&w);
    assert_eq!(swept.len(), 1);
    assert_eq!(swept[0].unreadable, Some(Unreadable::Missing));
    assert_eq!(laid(&swept[0]), "one#1* …2-2 one#4* …3-1 two#3 …1");
    assert_eq!(swept[0].turns[1].items, whole[0].turns[1].items);
    let gap = swept[0].turns[2].left_out_before.as_ref().unwrap();
    assert_eq!(gap.spans, [span("two", 1, 2)], "what can still be read");
    assert_eq!(w.left_out(&subject, ("one", 2, 3), None), LeftOut::Gone);
}

#[test]
fn a_kept_turn_of_a_session_now_private_is_never_sent() {
    for sweep in [false, true] {
        let (w, subject) = landed();
        w.keep(
            &subject,
            &[(Half::CameAbout, "door", 3), (Half::Work, "audit", 1)],
        );
        if sweep {
            w.sweep("door");
            assert!(
                w.sent(&subject).came_about[0].turns.iter().any(|t| t.gone),
                "its copy stands until then"
            );
        }
        w.ledger.set_session_private("door", true).unwrap();
        let sent = w.sent(&subject);
        assert_eq!(
            sent.came_about,
            [ExcerptPart {
                unreadable: Some(Unreadable::Private),
                ..ExcerptPart::default()
            }]
        );
        let json = serde_json::to_string(&sent).unwrap();
        assert!(
            !json.contains("door") && !json.contains("by name"),
            "{json}"
        );
        assert_eq!(w.left_out(&subject, ("door", 2, 4), None), LeftOut::Gone);
        assert_eq!(laid(&sent.work[0]), "…1 audit#1 audit#2");
    }
}

#[test]
fn a_mark_is_answered_only_out_of_the_conversation_it_is_in() {
    let (w, subject) = landed();
    assert_eq!(
        w.left_out(&subject, ("door", 5, 5), None),
        LeftOut::Gone,
        "a turn after the arc was opened"
    );
    let LeftOut::Turns { turns } = w.left_out(&subject, ("door", 1, 99), None) else {
        panic!("some of them are its own");
    };
    assert_eq!(
        turns.iter().map(|t| t.number).collect::<Vec<_>>(),
        [2, 3, 4]
    );
    let id = w.sketch("session door, turn 2");
    assert_eq!(
        w.left_out(&Subject::Sketch { id }, ("impl", 1, 1), None),
        LeftOut::Gone
    );
}

#[test]
fn a_running_arc_keeps_what_was_chosen_and_shows_its_newest_answer_last() {
    let mut w = World::new();
    w.session("door", "talk", 0, &talk(1, 4));
    w.log(5, "page", "arc-start", "brief.md");
    let subject = w.entry("session door, turns 1–4", Some("page"));
    w.keep(&subject, &[(Half::CameAbout, "door", 3)]);
    w.log(5, "page", "arc-stage", "implement s opus");
    let mut turns = vec![turn(6, &stage_prompt("page", 1), text("Step 1 closed."))];
    let mut shows = |more: [Value; 2]| {
        turns.push(more);
        w.session("s", "work", 0, &turns);
        let sent = w.sent(&subject);
        (laid(&sent.came_about[0]), laid(&sent.work[0]))
    };
    let came = "door#1 …1 door#3 …1".to_string();
    assert_eq!(
        shows(turn(7, "And the footer?", text("Added."))),
        (came.clone(), "s#1 s#2".into())
    );
    assert_eq!(
        shows(turn(8, "Bigger.", text("Done."))),
        (came, "s#1 …1 s#3".into())
    );
}

#[test]
fn work_chosen_before_the_arc_ended_again_is_shown_by_rule() {
    let (mut w, subject) = landed();
    w.keep(&subject, &[(Half::Work, "audit", 2)]);
    assert_eq!(laid(&w.sent(&subject).work[0]), "…2 audit#2");
    w.log(16, "sorted", "undone", "reversed join (operation 1)");
    w.log(18, "sorted", "9ac1e0f2aa", "joined via card");
    assert_eq!(laid(&w.sent(&subject).work[0]), "…1 audit#1 audit#2");
}

#[test]
fn a_stamp_that_there_was_nothing_to_choose_leaves_the_rule_to_choose() {
    let (w, subject) = landed();
    let by_rule = w.sent(&subject);
    let (on, made) = w.pick_of(&subject);
    stamp_nothing(&w.paths, &w.repo, &w.cycle, &on, made).unwrap();
    assert_eq!(w.sent(&subject), by_rule);
}

#[test]
fn every_picture_is_named_whether_or_not_its_turn_is_shown() {
    let (w, subject) = landed();
    let sent = w.sent(&subject);
    assert!(sent.work[0].turns.iter().all(|t| t.session_id != "impl"));
    let [picture] = &sent.pictures[..] else {
        panic!("one picture: {sent:#?}");
    };
    assert_eq!(
        (picture.half, picture.session_id.as_str(), picture.number),
        (Half::Work, "impl", 1)
    );
    assert_eq!(picture.callsign.as_deref(), Some("work-callsign"));
}

/// An answer with every shape in it, which the page's own test of its reader
/// reads too.
const WIRE: &str =
    include_str!("../../../../tugdeck/src/lib/__tests__/fixtures/work-conversation.json");

#[test]
fn an_answer_is_written_as_the_page_reads_it() {
    let said = |text: &str| ShownItem::Said { text: text.into() };
    let prose = |text: &str| ShownItem::Prose { text: text.into() };
    let turn = |number, items| ExcerptTurn {
        session_id: "s1".into(),
        number,
        record: None,
        opened_at: None,
        last_at: None,
        model: None,
        left_out_before: None,
        gone: false,
        items,
    };
    let shot = ConversationItem::Picture {
        picture: PictureRef("u:0".into()),
        media_type: "image/png".into(),
        pasted: false,
    };
    let excerpt = Excerpt {
        came_about: vec![
            ExcerptPart {
                session: Some(PartSession {
                    session_id: "s1".into(),
                    callsign: Some("calm-kiln".into()),
                    project_dir: "/work".into(),
                }),
                turns: vec![
                    ExcerptTurn {
                        record: Some("r".into()),
                        opened_at: Some(at(1)),
                        last_at: Some(at(2)),
                        model: Some("claude-opus-4-8".into()),
                        ..turn(
                            2,
                            vec![
                                ShownItem::Landing {
                                    text: "committed".into(),
                                },
                                said("Show me."),
                                ShownItem::LeftOut {
                                    passages: 2,
                                    calls: 4,
                                },
                                ShownItem::Picture {
                                    picture: PictureRef("u:0".into()),
                                    media_type: "image/png".into(),
                                    pasted: false,
                                },
                                prose("Yes."),
                            ],
                        )
                    },
                    ExcerptTurn {
                        left_out_before: Some(Gap {
                            turns: 5,
                            gone: 1,
                            spans: vec![span("s1", 3, 5), span("s2", 1, 1)],
                        }),
                        gone: true,
                        ..turn(
                            7,
                            vec![ShownItem::Stage {
                                stage: "implement".into(),
                                arc: "a".into(),
                                step: Some(1),
                            }],
                        )
                    },
                ],
                left_out_after: Some(Gap {
                    turns: 1,
                    gone: 0,
                    spans: vec![span("s1", 8, 8)],
                }),
                working: true,
                ..ExcerptPart::default()
            },
            ExcerptPart {
                unreadable: Some(Unreadable::Missing),
                kept: vec![KeptWords {
                    turn: 1,
                    words: "Kept.".into(),
                }],
                ..ExcerptPart::default()
            },
        ],
        came_about_picked: Some("2026-12-20T10:03:00.000Z".into()),
        work: vec![ExcerptPart {
            unreadable: Some(Unreadable::Private),
            ..ExcerptPart::default()
        }],
        pictures: vec![ExcerptPicture {
            half: Half::CameAbout,
            session_id: "s1".into(),
            callsign: Some("calm-kiln".into()),
            number: 2,
            record: Some("r".into()),
            opened_at: Some(at(1)),
            picture: shot,
        }],
    };
    let left_out = [
        LeftOut::Turns {
            turns: vec![turn(3, vec![said("And?")])],
        },
        LeftOut::Items {
            items: vec![
                ConversationItem::Prose {
                    text: "Looking.".into(),
                },
                ConversationItem::Tools { count: 4 },
            ],
        },
        LeftOut::Gone,
    ];
    let wire: Value = serde_json::from_str(WIRE).unwrap();
    assert_eq!(json!(excerpt), wire["excerpt"]);
    assert_eq!(json!(left_out), wire["left_out"]);
}
