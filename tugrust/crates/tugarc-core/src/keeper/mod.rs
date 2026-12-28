//! The cycle keeper's records: what it did to a cycle, and what it has
//! already looked at.
//!
//! The keeper is a model pass that tends one cycle at a time. It never writes
//! a record itself: it names changes, and this module's functions apply them.
//! What it did is kept on the cycle record, in the same write as the change
//! ([`KeeperAct`], [`StaleNote`], [`KeeperPin`], [`TakenOff`]), so a change can
//! never land unlogged. What it has already looked at is kept beside the
//! records, one file per subject:
//!
//! ```text
//! <project_state_dir>/keeper/<stem>.json        the settled concern keys
//! <project_state_dir>/keeper/keeper.lock        held while that file is written
//! <project_state_dir>/keeper/<stem>.tend.lock   held for the whole of one run
//! ```
//!
//! The settled list lives outside the cycle record because a run that
//! changes nothing must not rewrite `cycle.json`: a save moves `updated`,
//! which orders every listing, and the file watch redraws every surface.
//!
//! Nothing here stores what a run cost: no tokens, no model, no duration.
//!
//! It is four parts: [`record`] holds what the keeper keeps, [`change`] the
//! changes it may name and their apply, [`concerns`] what it may have to
//! judge, and [`stale`] the note set with no model turn.

pub mod change;
pub mod concerns;
pub mod record;
pub mod stale;

pub use change::*;
pub use concerns::*;
pub use record::*;
pub use stale::*;

#[cfg(test)]
mod tests {
    use super::*;
    use std::fs;
    use std::path::{Path, PathBuf};
    use tugcore::instance::Paths;

    use crate::cycle::{
        CycleArc, CycleEntry, CycleRecord, add_sketch, arc_log_text, create_cycle, cycles,
        entry_states, hold_cycle, is_carried, load, save,
    };
    use crate::statement::read_statement;
    use crate::work_log::By;
    use tempfile::TempDir;
    fn scratch() -> (TempDir, PathBuf, Paths) {
        let temp = TempDir::new().unwrap();
        let repo = temp.path().join("repo");
        fs::create_dir_all(&repo).unwrap();
        let paths = Paths::under(&temp.path().join("state"));
        (temp, repo, paths)
    }

    #[test]
    fn a_subject_names_its_files() {
        assert_eq!(
            Subject::Cycle("bb8f39b5".into()).file_stem(),
            "cycle-bb8f39b5"
        );
        assert_eq!(Subject::Held("abc".into()).file_stem(), "held-abc");
    }

    #[test]
    fn settled_keys_are_kept_once() {
        let (_t, repo, paths) = scratch();
        let subject = Subject::Cycle("00000001".into());
        assert!(
            read_settled(&paths, &repo, &subject).is_empty(),
            "no file reads empty"
        );
        let keys = |ks: &[&str]| ks.iter().map(|k| k.to_string()).collect::<Vec<_>>();
        add_settled(&paths, &repo, &subject, &keys(&["a", "b"])).unwrap();
        add_settled(&paths, &repo, &subject, &keys(&["b", "c"])).unwrap();
        assert_eq!(read_settled(&paths, &repo, &subject), ["a", "b", "c"]);
        assert!(
            read_settled(&paths, &repo, &Subject::Held("s".into())).is_empty(),
            "another subject's list is its own"
        );
    }

    #[test]
    fn an_unreadable_settled_list_reads_empty() {
        let (_t, repo, paths) = scratch();
        let subject = Subject::Held("s".into());
        let path = settled_path(&paths, &repo, &subject);
        fs::create_dir_all(path.parent().unwrap()).unwrap();
        fs::write(&path, "not json").unwrap();
        assert!(read_settled(&paths, &repo, &subject).is_empty());
    }

    #[test]
    fn writers_at_once_lose_no_settled_key() {
        let (_t, repo, paths) = scratch();
        let subject = Subject::Cycle("00000002".into());
        std::thread::scope(|scope| {
            for i in 0..8 {
                let (paths, repo, subject) = (&paths, &repo, &subject);
                scope.spawn(move || {
                    add_settled(paths, repo, subject, &[format!("key-{i}")]).unwrap();
                });
            }
        });
        let mut settled = read_settled(&paths, &repo, &subject);
        settled.sort();
        let want: Vec<String> = (0..8).map(|i| format!("key-{i}")).collect();
        assert_eq!(settled, want);
    }

    use crate::cycle::{
        CYCLE_JSON, NewEntry, PlaceArc, add_entry, check_cycles, cycle_closed, find_by_brief,
        find_by_sketch, place_arc, unattached_arcs,
    };
    use crate::sketch::{Written, find_sketch, read_version, record_free_sketch};
    use crate::statement::{Source, StatedArc, Statement, state_arcs};
    use crate::work_log::Privacy;

    const S1: &str = "11111111-1111-4111-8111-111111111111";
    const S2: &str = "22222222-2222-4222-8222-222222222222";

    /// A sketch body in the doctrine's shape.
    const BODY: &str = "# Sketch\n\n\
        Let a drawing take on a chosen look.\n\n\
        A look is a file the drawing points at.\n\n\
        - A menu chooses the look\n\
        - An editor changes the colours\n\
        - A picture is saved at a chosen size\n";

    fn no_words(_: &str, _: u32) -> Option<String> {
        None
    }

    /// A scratch project with briefs `x`, `y` and `z` on disk, and one cycle
    /// whose sketch A came from brief `x` and whose entry 1 holds brief `x`.
    fn project() -> (TempDir, PathBuf, Paths, String) {
        let (t, repo, paths) = scratch();
        fs::create_dir_all(repo.join("briefs")).unwrap();
        for stem in ["x", "y", "z"] {
            fs::write(
                repo.join(format!("briefs/{stem}-brief.md")),
                format!("# {stem}\n"),
            )
            .unwrap();
        }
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
        let id = create_cycle(&paths, &repo, "Run", None).unwrap().id;
        assert_eq!(add_sketch(&paths, &repo, &id, &sketch, None).unwrap(), "A");
        add_entry(
            &paths,
            &repo,
            &id,
            NewEntry {
                brief: "briefs/x-brief.md".into(),
                from: vec!["A".into()],
                ..NewEntry::default()
            },
        )
        .unwrap();
        (t, repo, paths, id)
    }

    fn by(session: &str, turn: u32) -> By {
        By {
            session: Some(session.into()),
            turn: Some(turn),
            privacy: Privacy::Public,
            segments: Vec::new(),
        }
    }

    fn fence(arcs: &[(&str, &str, Option<&[&str]>)]) -> Statement {
        Statement {
            arcs: arcs
                .iter()
                .map(|(name, stem, after)| StatedArc {
                    name: (*name).into(),
                    brief: format!("briefs/{stem}-brief.md"),
                    label: None,
                    after: after.map(|a| a.iter().map(|s| s.to_string()).collect()),
                })
                .collect(),
            source: Source::Fence,
        }
    }

    fn log_append(paths: &Paths, repo: &Path, line: &str) {
        let log = tugtool_core::paths::arc_log_path_at(paths, repo);
        fs::create_dir_all(log.parent().unwrap()).unwrap();
        let mut text = fs::read_to_string(&log).unwrap_or_default();
        text.push_str(line);
        text.push('\n');
        fs::write(log, text).unwrap();
    }

    fn open(paths: &Paths, repo: &Path, arc: &str, stem: &str, at: &str) {
        let brief = format!("briefs/{stem}-brief.md");
        log_append(paths, repo, &format!("{at}  {arc}  arc-start  {brief}"));
        let none = By::none();
        place_arc(
            paths,
            repo,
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

    fn join(paths: &Paths, repo: &Path, arc: &str, at: &str) {
        log_append(paths, repo, &format!("{at}  {arc}  302d43b5d1  joined"));
    }

    fn record(paths: &Paths, repo: &Path, id: &str) -> CycleRecord {
        cycles(paths, repo)
            .into_iter()
            .find(|r| r.id == id)
            .unwrap()
    }

    fn bytes(paths: &Paths, repo: &Path, id: &str) -> Vec<u8> {
        fs::read(record(paths, repo, id).dir.join(CYCLE_JSON)).unwrap()
    }

    fn ev(session: &str, turn: Option<u32>) -> Vec<Evidence> {
        vec![Evidence {
            session: session.into(),
            turn,
        }]
    }

    fn entry_named(record: &CycleRecord, name: &str) -> CycleEntry {
        record
            .entries
            .iter()
            .find(|e| arc_name_of(e).as_deref() == Some(name))
            .unwrap_or_else(|| panic!("no entry for {name}: {:?}", record.entries))
            .clone()
    }

    /// Every carried entry's link, by number.
    fn carried_links(
        paths: &Paths,
        repo: &Path,
        record: &CycleRecord,
    ) -> Vec<(u32, Option<CycleArc>)> {
        let log = arc_log_text(paths, repo);
        record
            .entries
            .iter()
            .filter(|e| is_carried(&log, e))
            .map(|e| (e.n, e.arc.clone()))
            .collect()
    }

    fn apply_cycle(paths: &Paths, repo: &Path, id: &str, changes: Vec<Change>) -> Vec<Applied> {
        apply(paths, repo, &Subject::Cycle(id.into()), changes, &no_words)
    }

    /// The project with q-x on entry 1 and q-y on entry 2 stated by S1, and
    /// real-y opened on brief y under a name no list used, as entry 3.
    fn matched_project() -> (TempDir, PathBuf, Paths, String) {
        let (t, repo, paths, id) = project();
        state_arcs(
            &paths,
            &repo,
            &fence(&[("q-x", "x", None), ("q-y", "y", None)]),
            &by(S1, 2),
        )
        .unwrap();
        open(&paths, &repo, "real-y", "y", "2026-11-01T00:00:00Z");
        let r = record(&paths, &repo, &id);
        assert_eq!(entry_named(&r, "q-y").n, 2);
        let real = entry_named(&r, "real-y");
        assert_eq!(real.n, 3);
        assert!(!real.listed, "an arc opened under a new name is unlisted");
        (t, repo, paths, id)
    }

    #[test]
    fn ground_sketch_fills_in_a_brief_sourced_sketch() {
        let (_t, repo, paths, id) = matched_project();
        let links = carried_links(&paths, &repo, &record(&paths, &repo, &id));
        let words = |session: &str, turn: u32| Some(format!("{session} said {turn}"));
        let evidence = vec![
            Evidence {
                session: S1.into(),
                turn: Some(3),
            },
            Evidence {
                session: S1.into(),
                turn: Some(1),
            },
            Evidence {
                session: S2.into(),
                turn: None,
            },
        ];
        let out = apply(
            &paths,
            &repo,
            &Subject::Cycle(id.clone()),
            vec![Change::GroundSketch {
                letter: "A".into(),
                text: BODY.into(),
                evidence: evidence.clone(),
                why: Some(format!("  {}  ", "w".repeat(200))),
            }],
            &words,
        );
        let act = out[0].outcome.clone().unwrap();
        assert_eq!(act.what, "Wrote sketch A from the turns that settled it");
        assert_eq!(act.evidence, evidence);
        // The reason is trimmed and kept whole, never cut.
        assert_eq!(act.why.as_deref().map(str::len), Some(200));
        assert_eq!(act.subject, Some(ActSubject::Sketch { letter: "A".into() }));

        let r = record(&paths, &repo, &id);
        assert_eq!(r.acts, vec![act]);
        assert_eq!(carried_links(&paths, &repo, &r), links);
        let sketch = find_sketch(&paths, &r.sketches[0].id).remove(0).1;
        assert_eq!(sketch.written, Written::Afterwards);
        let sources = sketch.sources.clone().unwrap();
        assert_eq!(
            sources.iter().map(|s| s.turn).collect::<Vec<_>>(),
            [3, 1],
            "turns only"
        );
        assert_eq!(sources[0].words.as_deref(), Some(&*format!("{S1} said 3")));
        assert!(
            read_version(&sketch, None)
                .unwrap()
                .ends_with(&format!("Source: session {S1}, turns 1–3\n"))
        );
    }

    #[test]
    fn match_entry_puts_the_opened_arc_in_the_queued_ones_place() {
        let (_t, repo, paths, id) = matched_project();
        // An entry waiting on the queued one moves its wait across.
        state_arcs(
            &paths,
            &repo,
            &fence(&[("q-x", "x", None), ("q-y", "y", None), ("q-z", "z", None)]),
            &by(S1, 3),
        )
        .unwrap();
        let before = record(&paths, &repo, &id);
        let links = carried_links(&paths, &repo, &before);
        let q = entry_named(&before, "q-y");
        assert_eq!(entry_named(&before, "q-z").waits, [q.n]);

        let out = apply_cycle(
            &paths,
            &repo,
            &id,
            vec![Change::MatchEntry {
                queued: 2,
                carried: 3,
                evidence: ev(S1, Some(4)),
                why: None,
            }],
        );
        let act = out[0].outcome.clone().unwrap();
        assert_eq!(act.what, "Matched arc real-y to the queued q-y");
        assert_eq!(act.evidence, ev(S1, Some(4)));

        let r = record(&paths, &repo, &id);
        assert!(r.entry(2).is_none(), "the queued twin is gone");
        let m = r.entry(3).unwrap();
        assert!(m.listed);
        assert_eq!(m.listed_as.as_deref(), Some("q-y"));
        assert_eq!(m.stated_by, q.stated_by);
        assert_eq!(m.waits, q.waits);
        assert_eq!(
            entry_named(&r, "q-z").waits,
            [3],
            "the wait moved to the matched entry"
        );
        assert_eq!(carried_links(&paths, &repo, &r), links);
        assert!(r.next_n > 3);

        // The stating session's next list, word for word, adds and removes
        // nothing; one whose next arc waits on the list's old name waits on
        // the matched entry.
        let ns = |r: &CycleRecord| r.entries.iter().map(|e| e.n).collect::<Vec<_>>();
        let same = fence(&[("q-x", "x", None), ("q-y", "y", None), ("q-z", "z", None)]);
        state_arcs(&paths, &repo, &same, &by(S1, 5)).unwrap();
        assert_eq!(ns(&record(&paths, &repo, &id)), ns(&r));
        let after: &[&str] = &["q-y"];
        let next = fence(&[
            ("q-x", "x", None),
            ("q-y", "y", None),
            ("q-w", "z", Some(after)),
        ]);
        state_arcs(&paths, &repo, &next, &by(S1, 6)).unwrap();
        let r = record(&paths, &repo, &id);
        assert_eq!(entry_named(&r, "q-w").waits, [3]);
        assert!(
            r.entry(3).unwrap().listed,
            "the matched entry is not taken off"
        );
    }

    #[test]
    fn remove_queued_keeps_an_identical_list_from_bringing_the_arc_back() {
        let (_t, repo, paths, id) = project();
        let list = fence(&[("q-x", "x", None), ("q-y", "y", None)]);
        state_arcs(&paths, &repo, &list, &by(S1, 2)).unwrap();
        second_list(&paths, &repo, &id);
        let out = apply_cycle(
            &paths,
            &repo,
            &id,
            vec![Change::RemoveQueued {
                n: 2,
                evidence: ev(S1, Some(3)),
                why: None,
            }],
        );
        assert_eq!(
            out[0].outcome.clone().unwrap().what,
            "Took q-y off the queue"
        );
        let r = record(&paths, &repo, &id);
        assert!(r.entry(2).is_none());
        assert_eq!(r.taken_off.len(), 1);
        assert_eq!(r.taken_off[0].arc_name, "q-y");
        assert_eq!(r.taken_off[0].session, S1);
        assert!(r.taken_off[0].brief_id.is_some());

        let stated = state_arcs(&paths, &repo, &list, &by(S1, 4)).unwrap();
        let r = record(&paths, &repo, &id);
        assert!(
            r.entries
                .iter()
                .all(|e| e.arc_name.as_deref() != Some("q-y")),
            "{:?}",
            r.entries
        );
        assert!(stated.arcs.iter().any(|a| a.name == "q-y"
            && a.outcome
                == crate::statement::ArcOutcome::Skipped {
                    reason: "taken off by the keeper".into()
                }));
        assert!(
            crate::statement::read_statement(&paths, &repo, S1)
                .unwrap()
                .held()
                .next()
                .is_none(),
            "not held"
        );
        state_arcs(&paths, &repo, &list, &by(S1, 5)).unwrap();
        assert!(
            record(&paths, &repo, &id)
                .entries
                .iter()
                .all(|e| e.arc_name.as_deref() != Some("q-y"))
        );

        // Another list is a fresh decision.
        let other = fence(&[("q-x", "x", None), ("q-y", "y", None), ("q-z", "z", None)]);
        state_arcs(&paths, &repo, &other, &by(S1, 6)).unwrap();
        let r = record(&paths, &repo, &id);
        assert!(
            r.entries
                .iter()
                .any(|e| e.arc_name.as_deref() == Some("q-y"))
        );
        assert!(r.taken_off.is_empty());
    }

    #[test]
    fn each_change_refuses_its_preconditions_and_writes_nothing() {
        let (_t, repo, paths, id) = matched_project();
        // An entry nobody stated, and a sketch that names its turns.
        add_entry(
            &paths,
            &repo,
            &id,
            NewEntry {
                brief: "briefs/z-brief.md".into(),
                from: vec!["A".into()],
                arc_name: Some("by-hand".into()),
                ..NewEntry::default()
            },
        )
        .unwrap();
        let sourced = record_free_sketch(
            &paths,
            &repo,
            &format!("# Sketch\n\nSeed.\n\nSource: session {S1}, turn 1\n"),
            None,
            &By::none(),
            Written::AtTheTime,
        )
        .unwrap()
        .id;
        assert_eq!(add_sketch(&paths, &repo, &id, &sourced, None).unwrap(), "B");
        let before = bytes(&paths, &repo, &id);
        let hand = entry_named(&record(&paths, &repo, &id), "by-hand").n;

        let ground = |letter: &str, text: &str, evidence: Vec<Evidence>| Change::GroundSketch {
            letter: letter.into(),
            text: text.into(),
            evidence,
            why: None,
        };
        let matched = |queued: u32, carried: u32| Change::MatchEntry {
            queued,
            carried,
            evidence: ev(S1, Some(1)),
            why: None,
        };
        let removed = |n: u32| Change::RemoveQueued {
            n,
            evidence: ev(S1, Some(1)),
            why: None,
        };
        let pinned = |p: &str, key: &str, evidence: Vec<Evidence>| Change::Pin {
            pinned: p.into(),
            key: key.into(),
            evidence,
            why: None,
        };
        let changes = vec![
            ground("Z", BODY, ev(S1, Some(1))),
            ground("B", BODY, ev(S1, Some(1))),
            ground("A", "# Sketch\n\nToo thin.\n", ev(S1, Some(1))),
            ground("A", BODY, ev(S1, None)),
            matched(9, 3),
            matched(3, 3),
            matched(2, 1),
            matched(1, 3),
            removed(3),
            removed(hand),
            removed(9),
            pinned("explode", "k", ev(S1, Some(1))),
            pinned("adopt", "  ", ev(S1, Some(1))),
            pinned("adopt", "k", Vec::new()),
            Change::Adopt {
                cycle: "00000009".into(),
                evidence: ev(S1, None),
                why: None,
            },
        ];
        let n = changes.len();
        let out = apply_cycle(&paths, &repo, &id, changes);
        assert_eq!(out.len(), n);
        for applied in &out {
            assert!(applied.outcome.is_err(), "{:?} applied", applied.change);
        }
        assert_eq!(bytes(&paths, &repo, &id), before, "nothing was written");
    }

    #[test]
    fn a_pin_refuses_its_change_on_its_key_alone() {
        let (_t, repo, paths, id) = project();
        state_arcs(
            &paths,
            &repo,
            &fence(&[("q-x", "x", None), ("q-y", "y", None), ("q-z", "z", None)]),
            &by(S1, 2),
        )
        .unwrap();
        second_list(&paths, &repo, &id);
        let out = apply_cycle(
            &paths,
            &repo,
            &id,
            vec![
                Change::Pin {
                    pinned: "remove-queued".into(),
                    key: "q-y".into(),
                    evidence: ev(S1, Some(3)),
                    why: None,
                },
                Change::RemoveQueued {
                    n: 2,
                    evidence: ev(S1, Some(3)),
                    why: None,
                },
                Change::RemoveQueued {
                    n: 3,
                    evidence: ev(S1, Some(3)),
                    why: None,
                },
            ],
        );
        assert_eq!(
            out[0].outcome.clone().unwrap().what,
            "Will not remove-queued q-y again"
        );
        assert_eq!(out[1].outcome, Err("pinned".into()));
        assert!(out[2].outcome.is_ok(), "another key is not pinned");
        let r = record(&paths, &repo, &id);
        assert!(r.entry(2).is_some() && r.entry(3).is_none());
        assert_eq!(r.acts.len(), 2);
    }

    #[test]
    fn writers_at_once_lose_no_pin() {
        let (_t, repo, paths, id) = project();
        std::thread::scope(|scope| {
            for i in 0..8 {
                let (paths, repo, id) = (&paths, &repo, &id);
                scope.spawn(move || {
                    let out = apply_cycle(
                        paths,
                        repo,
                        id,
                        vec![Change::Pin {
                            pinned: "adopt".into(),
                            key: format!("arc-{i}"),
                            evidence: ev(S1, Some(1)),
                            why: None,
                        }],
                    );
                    assert!(out[0].outcome.is_ok());
                });
            }
        });
        let r = record(&paths, &repo, &id);
        assert_eq!(r.pins.len(), 8);
        assert_eq!(r.acts.len(), 8);
    }

    /// An act says what it changed and has an id the record keeps. Its
    /// reason is kept whole, and a reason past one sentence refuses its
    /// change. An act logged before acts said either reads as it was.
    #[test]
    fn an_act_names_what_it_changed_and_its_id_and_keeps_its_reason_whole() {
        let (_t, repo, paths, id) = project();
        let list = fence(&[("q-x", "x", None), ("q-y", "y", None)]);
        state_arcs(&paths, &repo, &list, &by(S1, 2)).unwrap();
        second_list(&paths, &repo, &id);
        let whole = "w".repeat(crate::cycle::REASON_LIMIT);
        let take_off = |why: Option<String>| Change::RemoveQueued {
            n: 2,
            evidence: ev(S1, Some(3)),
            why,
        };
        let out = apply_cycle(
            &paths,
            &repo,
            &id,
            vec![
                Change::Pin {
                    pinned: "ground-sketch".into(),
                    key: "A".into(),
                    evidence: ev(S1, Some(2)),
                    why: Some(whole.clone()),
                },
                take_off(Some(format!("{whole}w"))),
                take_off(Some("two\nlines".into())),
                take_off(Some("   ".into())),
            ],
        );
        let pin = out[0].outcome.clone().unwrap();
        assert_eq!(pin.subject, Some(ActSubject::Sketch { letter: "A".into() }));
        assert_eq!(pin.why, Some(whole));
        assert!(out[1].outcome.clone().unwrap_err().contains("at most"));
        assert!(out[2].outcome.clone().unwrap_err().contains("one line"));
        let took = out[3].outcome.clone().unwrap();
        assert_eq!(took.subject, Some(ActSubject::Entry { n: 2 }));
        assert_eq!(took.why, None, "an empty reason is no reason");
        assert!(pin.id.is_some() && took.id.is_some() && pin.id != took.id);
        // A refused change left no act, and the record holds the ids as made.
        assert_eq!(record(&paths, &repo, &id).acts, vec![pin, took]);

        let old: KeeperAct = serde_json::from_value(serde_json::json!({
            "at": "2026-11-01T00:00:00Z", "kind": "adopt", "what": "Put x where it landed",
        }))
        .unwrap();
        assert_eq!((old.id.clone(), old.subject.clone()), (None, None));
        let kept = serde_json::to_value(&old).unwrap();
        assert!(kept.get("id").is_none() && kept.get("subject").is_none());
    }

    /// A pin and an arc taken off are each composed on what they concern,
    /// with the turn they rest on, the words said there when the reader
    /// gives them, and a sentence saying what will not be done again.
    #[test]
    fn the_users_corrections_are_composed_on_what_they_concern() {
        let (_t, repo, paths, id) = project();
        let list = fence(&[("q-x", "x", None), ("q-y", "y", None)]);
        state_arcs(&paths, &repo, &list, &by(S1, 2)).unwrap();
        second_list(&paths, &repo, &id);
        let words = |session: &str, turn: u32| Some(format!("{session} said {turn}"));
        let out = apply(
            &paths,
            &repo,
            &Subject::Cycle(id.clone()),
            vec![
                Change::Pin {
                    pinned: "ground-sketch".into(),
                    key: "A".into(),
                    evidence: ev(S1, Some(2)),
                    why: None,
                },
                Change::Pin {
                    pinned: "remove-queued".into(),
                    key: "q-x".into(),
                    evidence: vec![Evidence {
                        session: KEEP_EVIDENCE.into(),
                        turn: Some(1),
                    }],
                    why: None,
                },
                Change::RemoveQueued {
                    n: 2,
                    evidence: ev(S1, Some(3)),
                    why: None,
                },
            ],
            &words,
        );
        assert!(out.iter().all(|a| a.outcome.is_ok()));
        assert_eq!(
            out[1].outcome.clone().unwrap().subject,
            Some(ActSubject::Entry { n: 1 })
        );

        let r = record(&paths, &repo, &id);
        let all = corrections(&r);
        assert_eq!(all.len(), 3);
        assert_eq!(all[0].kind, CORRECTION_PIN);
        assert_eq!(all[0].subject, ActSubject::Sketch { letter: "A".into() });
        assert_eq!(
            all[0].holds,
            "The keeper will not write sketch A from its turns again"
        );
        assert_eq!(
            (all[0].session.as_deref(), all[0].turn),
            (Some(S1), Some(2))
        );
        assert_eq!(all[0].words, Some(format!("{S1} said 2")));
        assert!(all[0].at.is_some());

        // A pin made on a note with no session names none and keeps no words.
        assert_eq!(all[1].subject, ActSubject::Entry { n: 1 });
        assert_eq!(
            all[1].holds,
            "The keeper will not take arc q-x off the queue again"
        );
        assert_eq!(
            (&all[1].session, all[1].turn, &all[1].words),
            (&None, None, &None)
        );

        // The entry taken off is gone, so the mark is on the cycle's list.
        assert_eq!(all[2].kind, CORRECTION_TAKEN_OFF);
        assert_eq!(all[2].subject, ActSubject::Cycle);
        assert_eq!(
            all[2].holds,
            "Arc q-y stays off the queue when its list is stated again"
        );
        assert_eq!(all[2].session.as_deref(), Some(S1));
        assert_eq!(all[2].words, None);

        assert_eq!(crate::cycle::view_cycle(&paths, &r).corrections, all);
    }

    /// Make entry 1 of cycle `id` S2's, so two lists contend and a queued arc
    /// of S1's may be taken off.
    fn second_list(paths: &Paths, repo: &Path, id: &str) {
        rewrite(paths, repo, id, |r| {
            let e = r.entries.iter_mut().find(|e| e.n == 1).unwrap();
            e.stated_by = Some(crate::cycle::StatedBy {
                extra: crate::record_version::Extra::new(),
                session: S2.into(),
                turn: Some(1),
                added: false,
            });
        });
    }

    #[test]
    fn remove_queued_is_refused_on_a_cycle_one_list_stated() {
        let (_t, repo, paths, id) = project();
        let list = fence(&[("q-x", "x", None), ("q-y", "y", None)]);
        state_arcs(&paths, &repo, &list, &by(S1, 2)).unwrap();
        let out = apply_cycle(
            &paths,
            &repo,
            &id,
            vec![Change::RemoveQueued {
                n: 2,
                evidence: ev(S1, Some(3)),
                why: None,
            }],
        );
        assert!(
            out[0]
                .outcome
                .clone()
                .unwrap_err()
                .contains("only one session's list"),
            "{:?}",
            out[0].outcome
        );
        assert!(record(&paths, &repo, &id).entry(2).is_some());
    }

    #[test]
    fn a_pin_needs_a_bounded_key_on_the_record_and_a_turn_and_can_be_taken_back() {
        let (_t, repo, paths, id) = project();
        let pin = |pinned: &str, key: &str, turn: Option<u32>| Change::Pin {
            pinned: pinned.into(),
            key: key.into(),
            evidence: ev(S1, turn),
            why: None,
        };
        let out = apply_cycle(
            &paths,
            &repo,
            &id,
            vec![
                pin("found-cycle", "A", Some(2)),
                pin("ground-sketch", "Q", Some(2)),
                pin("ground-sketch", "A", None),
                pin("adopt", &"a".repeat(PIN_KEY_LIMIT + 1), Some(2)),
                pin("ground-sketch", "A", Some(2)),
            ],
        );
        let reasons: Vec<Result<KeeperAct, String>> =
            out.iter().map(|a| a.outcome.clone()).collect();
        assert!(
            reasons[0]
                .clone()
                .unwrap_err()
                .contains("not a change that can be pinned")
        );
        assert!(reasons[1].clone().unwrap_err().contains("names no arc"));
        assert!(reasons[2].clone().unwrap_err().contains("turn"));
        assert!(reasons[3].clone().unwrap_err().contains("at most"));
        assert!(reasons[4].is_ok());
        assert!(pinned(&record(&paths, &repo, &id), "ground-sketch", "A"));

        let unpin = Change::Unpin {
            pinned: "ground-sketch".into(),
            key: "A".into(),
            evidence: vec![Evidence {
                session: KEEP_EVIDENCE.into(),
                turn: Some(1),
            }],
            why: None,
        };
        let out = apply_cycle(&paths, &repo, &id, vec![unpin.clone()]);
        assert_eq!(
            out[0].outcome.clone().unwrap().what,
            "May ground-sketch A again"
        );
        assert!(!pinned(&record(&paths, &repo, &id), "ground-sketch", "A"));
        let again = apply_cycle(&paths, &repo, &id, vec![unpin]);
        assert!(again[0].outcome.clone().unwrap_err().contains("not pinned"));
    }

    #[test]
    fn a_concern_is_settled_only_by_an_answer() {
        let concern = |kind: &'static str, about: Option<&str>| Concern {
            kind,
            key: format!("{kind}:{}", about.unwrap_or("-")),
            detail: String::new(),
            about: about.map(str::to_string),
        };
        let ground = |letter: &str| Change::GroundSketch {
            letter: letter.into(),
            text: String::new(),
            evidence: Vec::new(),
            why: None,
        };
        let shown = vec![
            concern("ungrounded-sketch", Some("A")),
            concern("ungrounded-sketch", Some("B")),
            concern("ungrounded-sketch", Some("C")),
            concern("two-lists", None),
        ];
        let answer = vec![(ground("A"), true), (ground("B"), false)];
        assert_eq!(
            answered_keys(&shown, &answer),
            ["ungrounded-sketch:A", "ungrounded-sketch:C", "two-lists:-"],
            "A applied and C and two-lists were answered with no change; B was refused"
        );
    }

    #[test]
    fn requests_to_keep_are_read_from_the_work_log_until_a_run_answers_them() {
        let (_t, repo, paths, id) = project();
        let subject = Subject::Cycle(id.clone());
        let keep = |note: &str| {
            crate::work_log::append(
                &paths,
                &repo,
                crate::work_log::WorkKind::CycleKeep,
                crate::work_log::WorkObject::Cycle {
                    cycle: id.clone(),
                    n: 0,
                },
                serde_json::json!({ "note": note }),
                &By::none(),
            )
            .unwrap();
        };
        keep("the first note");
        keep("the second note");
        let open = unanswered_keeps(&paths, &repo, &subject);
        let notes: Vec<_> = open.iter().filter_map(|k| k.note.clone()).collect();
        assert_eq!(
            notes,
            ["the first note", "the second note"],
            "notes accumulate"
        );
        mark_answered(&paths, &repo, &subject, &open[0].id).unwrap();
        assert_eq!(unanswered_keeps(&paths, &repo, &subject), open[1..]);
        mark_answered(&paths, &repo, &subject, &open[1].id).unwrap();
        assert!(unanswered_keeps(&paths, &repo, &subject).is_empty());
        keep("a third note");
        assert_eq!(unanswered_keeps(&paths, &repo, &subject).len(), 1);
    }

    /// Open arc `arc` on brief `stem` from a sketch of its own, so the door
    /// starts it a cycle of one; the cycle's id.
    fn open_alone(paths: &Paths, repo: &Path, arc: &str, stem: &str, at: &str) -> String {
        let brief = format!("briefs/{stem}-brief.md");
        let sketch = record_free_sketch(
            paths,
            repo,
            &format!("# Sketch\n\nAlone.\n\nSource: brief {brief}\n"),
            None,
            &By::none(),
            Written::AtTheTime,
        )
        .unwrap()
        .id;
        log_append(paths, repo, &format!("{at}  {arc}  arc-start  {brief}"));
        let none = By::none();
        place_arc(
            paths,
            repo,
            PlaceArc {
                arc,
                brief: &brief,
                sketch: Some(&sketch),
                name: Some("Alone"),
                by: &none,
            },
        )
        .unwrap()
        .cycle
    }

    fn adopt_from(cycle: &str) -> Change {
        Change::Adopt {
            cycle: cycle.into(),
            evidence: ev(S1, Some(4)),
            why: None,
        }
    }

    fn closed(paths: &Paths, repo: &Path, id: &str) -> bool {
        let r = record(paths, repo, id);
        let log = arc_log_text(paths, repo);
        cycle_closed(&log, &r, &entry_states(&log, &r), &Default::default())
    }

    #[test]
    fn adopt_takes_the_kept_turns_along() {
        use crate::excerpt::{
            Choice, Half, Heard, HeardTurn, MadeFrom, PickSubject, TurnAddress, keep_pick,
            read_excerpts,
        };
        let (_t, repo, paths, id, side) = elsewhere_project(LATER);
        let was = record(&paths, &repo, &side);
        let sketch = PickSubject::Sketch {
            id: was.sketches[0].id.clone(),
        };
        let old = PickSubject::Entry {
            n: was.entries[0].n,
        };
        let turn = serde_json::from_value(serde_json::json!({
            "number": 1, "items": [{"kind": "said", "text": "By a file."}],
        }));
        let heard = Heard {
            came_about: vec![HeardTurn {
                session: S1.into(),
                turn: turn.unwrap(),
                read: true,
            }],
            ..Heard::default()
        };
        let chosen = [TurnAddress {
            half: Half::CameAbout,
            session: S1.into(),
            turn: 1,
        }];
        for on in [&old, &sketch] {
            let choice = Choice {
                heard: &heard,
                always: &[],
                chosen: &chosen,
                reasons: &[],
                stands: &[],
            };
            keep_pick(&paths, &repo, &side, on, MadeFrom::default(), choice).unwrap();
        }
        let before = read_excerpts(&paths, &repo, &side);

        let out = apply_cycle(&paths, &repo, &id, vec![adopt_from(&side)]);
        assert!(out[0].outcome.is_ok());
        let new = PickSubject::Entry {
            n: entry_named(&record(&paths, &repo, &id), "side").n,
        };
        assert_ne!(new, old, "it has a number of its own there");
        let after = read_excerpts(&paths, &repo, &id);
        for (was, now) in [(&old, &new), (&sketch, &sketch)] {
            let (was, now) = (before.of(was).unwrap(), after.of(now).unwrap());
            assert_eq!(now.came_about, was.came_about);
            assert_eq!(now.made_from, was.made_from);
        }
    }

    #[test]
    fn adopt_puts_a_running_or_joined_arc_where_it_landed() {
        for joined in [false, true] {
            let (_t, repo, paths, id, side) = elsewhere_project(LATER);
            if joined {
                join(&paths, &repo, "side", "2099-01-01T01:00:00Z");
            }
            let before = record(&paths, &repo, &side);
            let link = before.entries[0].arc.clone();
            let sketch = before.sketches[0].id.clone();

            let out = apply_cycle(&paths, &repo, &id, vec![adopt_from(&side)]);
            let act = out[0].outcome.clone().unwrap();
            assert_eq!(act.what, "Put z where it landed, on no list");
            assert_eq!(out[0].cycle, None);

            let r = record(&paths, &repo, &id);
            let e = entry_named(&r, "side");
            assert_eq!(e.n, 3);
            assert!(!e.listed);
            assert!(e.waits.is_empty());
            assert_eq!(e.arc, link, "the arc link moves as it was");
            assert_eq!(e.adopted_from.as_deref(), Some(side.as_str()));
            assert_eq!(e.from, ["B"]);
            assert_eq!(r.sketches[1].id, sketch);
            assert_eq!(r.next_n, 4);
            assert_eq!(r.acts, vec![act]);

            let s = record(&paths, &repo, &side);
            assert!(s.entries.is_empty() && s.sketches.is_empty());
            assert_eq!(s.moved_to.as_deref(), Some(id.as_str()));
            assert!(closed(&paths, &repo, &side));
            assert_eq!(
                find_by_brief(&paths, &repo, "briefs/z-brief.md").map(|f| f.id),
                Some(id.clone())
            );
            assert_eq!(
                find_by_sketch(&paths, &repo, &sketch).map(|f| f.id),
                Some(id.clone())
            );
            assert!(
                check_cycles(&paths).is_empty(),
                "{:?}",
                check_cycles(&paths)
            );
            assert!(unattached_arcs(&paths).is_empty());
        }
    }

    #[test]
    fn a_change_that_adds_work_to_a_shelved_cycle_unshelves_it_and_says_both() {
        let (_t, repo, paths, id, side) = elsewhere_project(LATER);
        let mut shelved = record(&paths, &repo, &id);
        shelved.shelved = Some("2026-11-30T00:00:00Z".into());
        save(&mut shelved).unwrap();

        let out = apply_cycle(&paths, &repo, &id, vec![adopt_from(&side)]);
        let act = out[0].outcome.clone().unwrap();
        assert_eq!(
            act.what,
            "Put z where it landed, on no list, and took the cycle off the shelf"
        );
        let r = record(&paths, &repo, &id);
        assert_eq!(r.shelved, None, "the sketch and entry it gained are work");
        assert_eq!(r.acts, vec![act]);

        // A change that adds no work leaves the mark and says only itself.
        let (_t, repo, paths, id, _side) = elsewhere_project(LATER);
        let mut shelved = record(&paths, &repo, &id);
        shelved.shelved = Some("2026-11-30T00:00:00Z".into());
        save(&mut shelved).unwrap();
        let pin = Change::Pin {
            pinned: "adopt".into(),
            key: "side".into(),
            evidence: Vec::new(),
            why: None,
        };
        let out = apply_cycle(&paths, &repo, &id, vec![pin]);
        if let Ok(act) = &out[0].outcome {
            assert!(!act.what.contains("off the shelf"), "{}", act.what);
        }
        assert!(record(&paths, &repo, &id).shelved.is_some());
    }

    #[test]
    fn adopt_refuses_what_is_not_a_cycle_of_one_carried_entry() {
        let (_t, repo, paths, id) = project();
        state_arcs(
            &paths,
            &repo,
            &fence(&[("q-x", "x", None), ("q-y", "y", None)]),
            &by(S1, 2),
        )
        .unwrap();
        // A cycle of two.
        let two = open_alone(&paths, &repo, "two", "z", "2026-11-02T00:00:00Z");
        add_entry(
            &paths,
            &repo,
            &two,
            NewEntry {
                brief: "briefs/y-brief.md".into(),
                from: vec!["A".into()],
                ..NewEntry::default()
            },
        )
        .unwrap();
        // A cycle of one entry no arc carries.
        let idle = create_cycle(&paths, &repo, "Idle", None).unwrap().id;
        let seed = record_free_sketch(
            &paths,
            &repo,
            "# Sketch\n\nIdle.\n",
            None,
            &By::none(),
            Written::AtTheTime,
        )
        .unwrap()
        .id;
        add_sketch(&paths, &repo, &idle, &seed, None).unwrap();
        add_entry(
            &paths,
            &repo,
            &idle,
            NewEntry {
                brief: "briefs/y-brief.md".into(),
                from: vec!["A".into()],
                ..NewEntry::default()
            },
        )
        .unwrap();
        // A cycle in another checkout.
        let elsewhere = repo.parent().unwrap().join("other");
        fs::create_dir_all(&elsewhere).unwrap();
        let far = create_cycle(&paths, &elsewhere, "Far", None).unwrap().id;
        // A pinned arc.
        fs::write(repo.join("briefs/w-brief.md"), "# w\n").unwrap();
        let pinned_one = open_alone(&paths, &repo, "pinned-one", "w", LATER);
        let pin_it = Change::Pin {
            pinned: "adopt".into(),
            key: "pinned-one".into(),
            evidence: ev(S1, Some(9)),
            why: None,
        };
        assert!(
            apply_cycle(&paths, &repo, &id, vec![pin_it])[0]
                .outcome
                .is_ok()
        );

        let watched = [&id, &two, &idle, &pinned_one];
        let before: Vec<Vec<u8>> = watched.iter().map(|c| bytes(&paths, &repo, c)).collect();
        let out = apply_cycle(
            &paths,
            &repo,
            &id,
            vec![
                adopt_from(&two),
                adopt_from(&far),
                adopt_from(&idle),
                adopt_from(&pinned_one),
                adopt_from(&id),
            ],
        );
        let reasons: Vec<String> = out.iter().map(|a| a.outcome.clone().unwrap_err()).collect();
        assert!(reasons[0].contains("has 2 entries"), "{}", reasons[0]);
        assert!(reasons[1].contains("no cycle"), "{}", reasons[1]);
        assert!(reasons[2].contains("not carried"), "{}", reasons[2]);
        assert_eq!(reasons[3], "pinned");
        assert!(reasons[4].contains("its own"), "{}", reasons[4]);
        let after: Vec<Vec<u8>> = watched.iter().map(|c| bytes(&paths, &repo, c)).collect();
        assert_eq!(before, after, "a refused adopt writes nothing");
    }

    #[test]
    // Reversed, 2026-11-28: an adopt could be undone by adopting the entry
    // back, which the instructions offered as the undo. The writer now runs
    // the whole candidate test, which a cycle whose work moved away never
    // passes, so an adopt is undone by a correction, never by the model.
    fn an_adopt_is_not_undone_by_adopting_back() {
        let (_t, repo, paths, id, side) = elsewhere_project(LATER);
        assert!(
            apply_cycle(&paths, &repo, &id, vec![adopt_from(&side)])[0]
                .outcome
                .is_ok()
        );
        let before = bytes(&paths, &repo, &id);
        let back = apply_cycle(&paths, &repo, &side, vec![adopt_from(&id)]);
        assert!(back[0].outcome.is_err(), "{:?}", back[0].outcome);
        assert_eq!(bytes(&paths, &repo, &id), before);
        assert_eq!(
            record(&paths, &repo, &side).moved_to.as_deref(),
            Some(id.as_str())
        );
    }

    #[test]
    fn adopt_refuses_a_stated_entry_an_early_arc_and_an_orphaned_sketch() {
        // Started before the run began.
        let (_t, repo, paths, id, side) = elsewhere_project("2000-01-01T00:00:00Z");
        let out = apply_cycle(&paths, &repo, &id, vec![adopt_from(&side)]);
        assert!(
            out[0]
                .outcome
                .clone()
                .unwrap_err()
                .contains("did not start")
        );

        // Stated by a list.
        let (_t, repo, paths, id, side) = elsewhere_project(LATER);
        rewrite(&paths, &repo, &side, |r| {
            r.entries[0].stated_by = Some(crate::cycle::StatedBy {
                extra: crate::record_version::Extra::new(),
                session: S2.into(),
                turn: Some(1),
                added: false,
            });
        });
        let out = apply_cycle(&paths, &repo, &id, vec![adopt_from(&side)]);
        assert!(out[0].outcome.clone().unwrap_err().contains("stated list"));

        // A sketch its entry does not come from.
        let (_t, repo, paths, id, side) = elsewhere_project(LATER);
        let extra = record_free_sketch(
            &paths,
            &repo,
            "# Sketch\n\nExtra.\n",
            None,
            &By::none(),
            Written::AtTheTime,
        )
        .unwrap()
        .id;
        add_sketch(&paths, &repo, &side, &extra, None).unwrap();
        let out = apply_cycle(&paths, &repo, &id, vec![adopt_from(&side)]);
        assert!(out[0].outcome.clone().unwrap_err().contains("on no cycle"));
        assert_eq!(record(&paths, &repo, &side).entries.len(), 1);
    }

    #[test]
    fn adopts_in_opposite_directions_at_once_both_return() {
        let (_t, repo, paths) = scratch();
        fs::create_dir_all(repo.join("briefs")).unwrap();
        for stem in ["y", "z"] {
            fs::write(
                repo.join(format!("briefs/{stem}-brief.md")),
                format!("# {stem}\n"),
            )
            .unwrap();
        }
        let a = open_alone(&paths, &repo, "arc-a", "y", "2026-11-02T00:00:00Z");
        let b = open_alone(&paths, &repo, "arc-b", "z", "2026-11-02T00:00:01Z");
        let threads: Vec<_> = [(a.clone(), b.clone()), (b.clone(), a.clone())]
            .into_iter()
            .map(|(tend, from)| {
                let (paths, repo) = (paths.clone(), repo.clone());
                std::thread::spawn(move || {
                    apply(
                        &paths,
                        &repo,
                        &Subject::Cycle(tend),
                        vec![adopt_from(&from)],
                        &no_words,
                    )
                })
            })
            .collect();
        let applied: Vec<bool> = threads
            .into_iter()
            .map(|t| t.join().unwrap()[0].outcome.is_ok())
            .collect();
        assert!(applied.iter().filter(|ok| **ok).count() <= 1, "{applied:?}");
        assert!(check_cycles(&paths).is_empty());
        let carried: usize = [&a, &b]
            .iter()
            .map(|c| record(&paths, &repo, c).entries.len())
            .sum();
        assert_eq!(carried, 2, "each arc is on exactly one entry");
    }

    /// A scratch project whose session S1 stated a list of three arcs over
    /// briefs on no cycle, so the list is held.
    fn held_project() -> (TempDir, PathBuf, Paths) {
        let (t, repo, paths) = scratch();
        fs::create_dir_all(repo.join("briefs")).unwrap();
        for stem in ["p", "q", "r"] {
            fs::write(
                repo.join(format!("briefs/{stem}-brief.md")),
                format!("# {stem}\n"),
            )
            .unwrap();
        }
        let list = fence(&[("a-p", "p", None), ("a-q", "q", None), ("a-r", "r", None)]);
        state_arcs(&paths, &repo, &list, &by(S1, 5)).unwrap();
        assert_eq!(read_statement(&paths, &repo, S1).unwrap().held().count(), 3);
        assert!(cycles(&paths, &repo).is_empty());
        (t, repo, paths)
    }

    fn found(name: &str, text: &str) -> Change {
        Change::FoundCycle {
            session: S1.into(),
            name: name.into(),
            text: text.into(),
            evidence: vec![
                Evidence {
                    session: S1.into(),
                    turn: Some(2),
                },
                Evidence {
                    session: S1.into(),
                    turn: Some(4),
                },
            ],
            why: None,
        }
    }

    #[test]
    fn found_cycle_gives_a_held_list_a_sketch_and_a_cycle() {
        let (_t, repo, paths) = held_project();
        let out = apply(
            &paths,
            &repo,
            &Subject::Held(S1.into()),
            vec![found("Picture looks", BODY)],
            &no_words,
        );
        let act = out[0].outcome.clone().unwrap();
        let id = out[0].cycle.clone().unwrap();

        let all = cycles(&paths, &repo);
        assert_eq!(all.len(), 1);
        let r = &all[0];
        assert_eq!(r.id, id);
        assert_eq!(r.name, "Picture looks");
        assert_eq!(r.acts, vec![act]);
        assert_eq!(r.sketches.len(), 1);
        assert_eq!(r.sketches[0].letter, "A");
        let sketch = find_sketch(&paths, &r.sketches[0].id).remove(0).1;
        assert_eq!(sketch.written, Written::Afterwards);
        let turns: Vec<u32> = sketch.sources.unwrap().iter().map(|s| s.turn).collect();
        assert_eq!(turns, [2, 4]);

        let names: Vec<String> = r.entries.iter().map(|e| arc_name_of(e).unwrap()).collect();
        assert_eq!(names, ["a-p", "a-q", "a-r"]);
        assert!(r.entries.iter().all(|e| e.listed));
        assert!(r.entries[0].waits.is_empty());
        assert_eq!(r.entries[1].waits, [r.entries[0].n]);
        assert_eq!(r.entries[2].waits, [r.entries[1].n]);
        assert_eq!(r.entries[0].from, ["A"]);

        let stored = read_statement(&paths, &repo, S1).unwrap();
        assert!(
            stored
                .arcs
                .iter()
                .all(|a| a.cycle.as_deref() == Some(id.as_str()))
        );
        // The list holds nothing now, so a second found-cycle is refused.
        let again = apply(
            &paths,
            &repo,
            &Subject::Held(S1.into()),
            vec![found("Again", BODY)],
            &no_words,
        );
        assert!(
            again[0]
                .outcome
                .as_ref()
                .unwrap_err()
                .contains("holds no arc")
        );
        assert_eq!(cycles(&paths, &repo).len(), 1);
    }

    #[test]
    fn found_cycle_refused_leaves_no_cycle() {
        let (_t, repo, paths) = held_project();
        let out = apply(
            &paths,
            &repo,
            &Subject::Held(S1.into()),
            vec![
                found("Picture looks", "# Sketch\n\nToo short.\n"),
                found("  ", BODY),
                Change::FoundCycle {
                    session: S2.into(),
                    name: "Theirs".into(),
                    text: BODY.into(),
                    evidence: ev(S2, Some(1)),
                    why: None,
                },
                adopt_from("0000beef"),
            ],
            &no_words,
        );
        assert!(
            out.iter().all(|a| a.outcome.is_err() && a.cycle.is_none()),
            "{out:?}"
        );
        assert!(out[0].outcome.as_ref().unwrap_err().contains("shape"));
        assert!(cycles(&paths, &repo).is_empty());
        assert_eq!(read_statement(&paths, &repo, S1).unwrap().held().count(), 3);
    }

    fn same(session: &str) -> String {
        session.to_string()
    }

    fn keys(paths: &Paths, repo: &Path, subject: &Subject) -> Vec<String> {
        concerns(paths, repo, subject, &same)
            .into_iter()
            .map(|c| c.key)
            .collect()
    }

    fn cycle_keys(paths: &Paths, repo: &Path, id: &str) -> Vec<String> {
        keys(paths, repo, &Subject::Cycle(id.into()))
    }

    /// Give cycle `id` a second sketch, B, which follows A. Returns its id.
    fn follower(paths: &Paths, repo: &Path, id: &str) -> String {
        let sketch = record_free_sketch(
            paths,
            repo,
            "# Sketch\n\nA later round.\n\nSource: session s, turns 1–1\n",
            None,
            &By::none(),
            Written::AtTheTime,
        )
        .unwrap()
        .id;
        assert_eq!(add_sketch(paths, repo, id, &sketch, None).unwrap(), "B");
        sketch
    }

    fn propose(letter: &str, reason: &str) -> Change {
        Change::Propose {
            letter: letter.into(),
            reason: reason.into(),
            evidence: ev(S1, Some(3)),
            why: None,
        }
    }

    /// The work-log lines saying a sketch was proposed as a want of its own.
    fn proposed_lines(paths: &Paths, repo: &Path) -> Vec<crate::work_log::WorkLine> {
        let path = crate::work_log::work_log_path(paths, repo);
        crate::work_log::read_lines(&fs::read_to_string(path).unwrap_or_default())
            .into_iter()
            .filter(|l| l.kind == crate::work_log::WorkKind::SketchProposed)
            .collect()
    }

    fn pin_of(change: &str, key: &str) -> Change {
        Change::Pin {
            pinned: change.into(),
            key: key.into(),
            evidence: ev(S1, Some(9)),
            why: None,
        }
    }

    /// Change cycle `id`'s record in place, as a test's way of reaching a
    /// state no verb writes.
    fn rewrite(paths: &Paths, repo: &Path, id: &str, change: impl FnOnce(&mut CycleRecord)) {
        let _held = hold_cycle(paths, repo, id).unwrap();
        let mut record = load(paths, repo, id).unwrap();
        change(&mut record);
        save(&mut record).unwrap();
    }

    #[test]
    fn a_following_sketch_is_a_concern_until_proposed_and_is_never_offered_after_a_decline() {
        let (_t, repo, paths, id) = project();
        let b = follower(&paths, &repo, &id);
        let key = format!("following-sketch:{b}");
        assert!(cycle_keys(&paths, &repo, &id).contains(&key));

        let out = apply_cycle(
            &paths,
            &repo,
            &id,
            vec![propose(" b ", "It is a separate want.")],
        );
        let act = out[0].outcome.as_ref().unwrap();
        assert_eq!(act.kind, "propose");
        assert_eq!(act.what, "Proposed sketch B as a want of its own");
        assert_eq!(act.why.as_deref(), Some("It is a separate want."));
        assert_eq!(act.evidence, ev(S1, Some(3)));
        let after = record(&paths, &repo, &id);
        let sketch = &after.sketches[1];
        assert_eq!(
            sketch.follows.as_deref(),
            Some("A"),
            "a proposal moves nothing"
        );
        assert_eq!(sketch.confirmed, None, "the keeper cannot confirm");
        let proposal = sketch.proposal.as_ref().unwrap();
        assert_eq!(proposal.reason, "It is a separate want.");
        assert_eq!(proposal.by.as_deref(), Some("keeper"));
        let lines = proposed_lines(&paths, &repo);
        assert_eq!(lines.len(), 1, "one line for the one proposal");
        assert_eq!(lines[0].session, None);
        assert_eq!(lines[0].detail["letter"], "B");

        // A proposal waiting on the user settles the concern, and a second
        // one is refused whatever its reason.
        assert!(!cycle_keys(&paths, &repo, &id).contains(&key));
        for reason in ["It is a separate want.", "Another reason."] {
            let out = apply_cycle(&paths, &repo, &id, vec![propose("B", reason)]);
            let why = out[0].outcome.as_ref().unwrap_err();
            assert!(why.contains("waiting on the user"), "{why}");
        }

        // Declined, it is never offered to the model or taken from it again.
        crate::cycle::decline_want(&paths, &repo, &id, "B").unwrap();
        assert!(!cycle_keys(&paths, &repo, &id).contains(&key));
        let out = apply_cycle(&paths, &repo, &id, vec![propose("B", "A new reason.")]);
        let why = out[0].outcome.as_ref().unwrap_err();
        assert!(why.contains("the user declined"), "{why}");
        assert_eq!(proposed_lines(&paths, &repo).len(), 1);
    }

    #[test]
    fn a_proposal_the_writer_refuses_writes_nothing_and_leaves_its_concern_open() {
        let (_t, repo, paths, id) = project();
        let b = follower(&paths, &repo, &id);
        let before = bytes(&paths, &repo, &id);
        let long = "x".repeat(crate::cycle::REASON_LIMIT + 1);
        let cases = [
            ("A", "It is a separate want.", "the cycle's first"),
            ("Z", "It is a separate want.", "has no sketch Z"),
            ("B", "  ", "reason"),
            ("B", "Two\nlines.", "reason"),
            ("B", long.as_str(), "at most 240"),
        ];
        let changes: Vec<Change> = cases.iter().map(|(l, r, _)| propose(l, r)).collect();
        let out = apply_cycle(&paths, &repo, &id, changes);
        for (applied, (letter, _, expect)) in out.iter().zip(cases) {
            let why = applied.outcome.as_ref().unwrap_err();
            assert!(why.contains(expect), "{letter}: {why}");
        }
        assert_eq!(bytes(&paths, &repo, &id), before);
        assert!(proposed_lines(&paths, &repo).is_empty());

        // A refusal is the record's word, so the next wake asks again.
        let shown: Vec<Concern> = concerns(&paths, &repo, &Subject::Cycle(id.clone()), &same)
            .into_iter()
            .filter(|c| c.kind == "following-sketch")
            .collect();
        assert_eq!(shown[0].key, format!("following-sketch:{b}"));
        let refused = [(propose("B", "  "), false)];
        assert!(answered_keys(&shown, &refused).is_empty());
        let applied = [(propose("b", "It is a separate want."), true)];
        assert_eq!(answered_keys(&shown, &applied), [shown[0].key.clone()]);

        // No change of the keeper's confirms or declines.
        for kind in ["confirm", "decline", "keep-following"] {
            let envelope = format!(r#"{{"change": "{kind}", "letter": "B"}}"#);
            assert!(serde_json::from_str::<Change>(&envelope).is_err());
        }
        assert!(!CHANGE_KINDS.iter().any(|k| k.contains("confirm")));
    }

    #[test]
    fn an_ungrounded_sketch_is_a_concern_until_grounded_or_pinned() {
        let (_t, repo, paths, id) = project();
        let sketch = record(&paths, &repo, &id).sketches[0].id.clone();
        let key = format!("ungrounded-sketch:{sketch}");
        assert_eq!(cycle_keys(&paths, &repo, &id), [key]);
        let grounded = Change::GroundSketch {
            letter: "A".into(),
            text: BODY.into(),
            evidence: ev(S1, Some(3)),
            why: None,
        };
        assert!(
            apply_cycle(&paths, &repo, &id, vec![grounded])[0]
                .outcome
                .is_ok()
        );
        assert!(cycle_keys(&paths, &repo, &id).is_empty());

        let (_t, repo, paths, id) = project();
        assert!(
            apply_cycle(&paths, &repo, &id, vec![pin_of("ground-sketch", "A")])[0]
                .outcome
                .is_ok()
        );
        assert!(cycle_keys(&paths, &repo, &id).is_empty());
    }

    #[test]
    fn a_held_list_is_a_concern_until_it_has_a_cycle() {
        let (_t, repo, paths) = held_project();
        let held = Subject::Held(S1.into());
        assert_eq!(keys(&paths, &repo, &held), [format!("held-list:{S1}:5")]);
        assert!(
            apply(
                &paths,
                &repo,
                &held,
                vec![found("Picture looks", BODY)],
                &no_words
            )[0]
            .outcome
            .is_ok()
        );
        assert!(keys(&paths, &repo, &held).is_empty());
        assert!(keys(&paths, &repo, &Subject::Held(S2.into())).is_empty());
    }

    /// The project with S1's list naming q-x and S2's naming r-x and r-y.
    fn two_list_project() -> (TempDir, PathBuf, Paths, String) {
        let (t, repo, paths, id) = project();
        // The second session's run starts on a brief of its own the cycle
        // holds, since every arc has a brief of its own.
        add_entry(
            &paths,
            &repo,
            &id,
            NewEntry {
                brief: "briefs/y-brief.md".into(),
                from: vec!["A".into()],
                ..NewEntry::default()
            },
        )
        .unwrap();
        state_arcs(&paths, &repo, &fence(&[("q-x", "x", None)]), &by(S1, 2)).unwrap();
        state_arcs(
            &paths,
            &repo,
            &fence(&[("r-x", "y", None), ("r-y", "z", None)]),
            &by(S2, 3),
        )
        .unwrap();
        (t, repo, paths, id)
    }

    #[test]
    fn two_lists_are_a_concern_until_one_session_is_left() {
        let two = |paths: &Paths, repo: &Path, id: &str| -> Vec<String> {
            cycle_keys(paths, repo, id)
                .into_iter()
                .filter(|k| k.starts_with("two-lists"))
                .collect()
        };
        let (_t, repo, paths, id) = two_list_project();
        let key = format!("two-lists:{S1}@2,{S2}@3");
        assert_eq!(two(&paths, &repo, &id), [key]);
        // Pinning S2's entries keeps them, and takes them out of contention.
        let pins = vec![
            pin_of("remove-queued", "r-x"),
            pin_of("remove-queued", "r-y"),
        ];
        assert!(
            apply_cycle(&paths, &repo, &id, pins)
                .iter()
                .all(|a| a.outcome.is_ok())
        );
        assert!(two(&paths, &repo, &id).is_empty());

        let (_t, repo, paths, id) = two_list_project();
        let r = record(&paths, &repo, &id);
        let off: Vec<Change> = ["r-x", "r-y"]
            .iter()
            .map(|name| Change::RemoveQueued {
                n: entry_named(&r, name).n,
                evidence: ev(S1, Some(4)),
                why: None,
            })
            .collect();
        assert!(
            apply_cycle(&paths, &repo, &id, off)
                .iter()
                .all(|a| a.outcome.is_ok())
        );
        assert!(two(&paths, &repo, &id).is_empty());
    }

    #[test]
    fn two_segments_of_one_session_are_one_list() {
        let (_t, repo, paths, id) = two_list_project();
        let canon = |s: &str| {
            if s == S2 {
                S1.to_string()
            } else {
                s.to_string()
            }
        };
        let all = concerns(&paths, &repo, &Subject::Cycle(id), &canon);
        assert!(!all.iter().any(|c| c.kind == "two-lists"), "{all:?}");
    }

    #[test]
    fn a_name_mismatch_is_a_concern_until_matched_or_pinned() {
        let (_t, repo, paths, id) = matched_project();
        assert!(cycle_keys(&paths, &repo, &id).contains(&"name-mismatch:real-y".to_string()));
        let r = record(&paths, &repo, &id);
        let matched = Change::MatchEntry {
            queued: entry_named(&r, "q-y").n,
            carried: entry_named(&r, "real-y").n,
            evidence: ev(S1, Some(4)),
            why: None,
        };
        assert!(
            apply_cycle(&paths, &repo, &id, vec![matched])[0]
                .outcome
                .is_ok()
        );
        assert!(
            !cycle_keys(&paths, &repo, &id)
                .iter()
                .any(|k| k.starts_with("name-mismatch"))
        );

        let (_t, repo, paths, id) = matched_project();
        assert!(
            apply_cycle(&paths, &repo, &id, vec![pin_of("match-entry", "real-y")])[0]
                .outcome
                .is_ok()
        );
        assert!(
            !cycle_keys(&paths, &repo, &id)
                .iter()
                .any(|k| k.starts_with("name-mismatch"))
        );
    }

    /// The project with two listed entries, q-x and q-y, and arc `side`
    /// alone on a cycle of its own, started at `at`.
    fn elsewhere_project(at: &str) -> (TempDir, PathBuf, Paths, String, String) {
        let (t, repo, paths, id) = project();
        state_arcs(
            &paths,
            &repo,
            &fence(&[("q-x", "x", None), ("q-y", "y", None)]),
            &by(S1, 2),
        )
        .unwrap();
        let side = open_alone(&paths, &repo, "side", "z", at);
        (t, repo, paths, id, side)
    }

    const LATER: &str = "2099-01-01T00:00:00Z";

    #[test]
    fn unlisted_work_elsewhere_is_a_concern_until_adopted_or_pinned() {
        let (_t, repo, paths, id, side) = elsewhere_project(LATER);
        let key = format!("unlisted-elsewhere:side@{LATER}");
        assert!(
            cycle_keys(&paths, &repo, &id).contains(&key),
            "{:?}",
            cycle_keys(&paths, &repo, &id)
        );
        assert!(
            !cycle_keys(&paths, &repo, &side)
                .iter()
                .any(|k| k.starts_with("unlisted")),
            "a cycle of one asks nothing"
        );
        assert!(
            apply_cycle(&paths, &repo, &id, vec![adopt_from(&side)])[0]
                .outcome
                .is_ok()
        );
        assert!(!cycle_keys(&paths, &repo, &id).contains(&key));

        let (_t, repo, paths, id, _side) = elsewhere_project(LATER);
        assert!(
            apply_cycle(&paths, &repo, &id, vec![pin_of("adopt", "side")])[0]
                .outcome
                .is_ok()
        );
        assert!(!cycle_keys(&paths, &repo, &id).contains(&key));
    }

    #[test]
    fn unlisted_elsewhere_leaves_out_earlier_moved_and_stated_work() {
        let unlisted = |paths: &Paths, repo: &Path, id: &str| {
            cycle_keys(paths, repo, id)
                .iter()
                .any(|k| k.starts_with("unlisted-elsewhere"))
        };
        // Started before the run's first listed entry was added.
        let (_t, repo, paths, id, _side) = elsewhere_project("2000-01-01T00:00:00Z");
        assert!(!unlisted(&paths, &repo, &id));

        // Its work already moved to another cycle.
        let (_t, repo, paths, id, side) = elsewhere_project(LATER);
        rewrite(&paths, &repo, &side, |r| {
            r.moved_to = Some("0000beef".into())
        });
        assert!(!unlisted(&paths, &repo, &id));

        // A session stated its entry.
        let (_t, repo, paths, id, side) = elsewhere_project(LATER);
        rewrite(&paths, &repo, &side, |r| {
            r.entries[0].stated_by = Some(crate::cycle::StatedBy {
                extra: crate::record_version::Extra::new(),
                session: S2.into(),
                turn: Some(1),
                added: true,
            });
        });
        assert!(!unlisted(&paths, &repo, &id));
    }

    #[test]
    fn the_keeper_passes_over_spikes_and_checklists() {
        // One listed arc beside a question and a list is no run to adopt into,
        // and neither is on a list or under a name.
        let (_t, repo, paths, id) = project();
        let (spike, list) = crate::work_state::add_question_and_list(&paths, &repo, &id, &[]);
        let side = open_alone(&paths, &repo, "side", "z", LATER);
        let found = cycle_keys(&paths, &repo, &id);
        assert!(
            found.iter().all(|k| k.starts_with("ungrounded-sketch")),
            "{found:?}"
        );
        let r = record(&paths, &repo, &id);
        let open: Vec<u32> = concerns::unopened_listed("", &r)
            .iter()
            .map(|e| e.n)
            .collect();
        assert_eq!(open, [1]);

        // No change of the keeper's lands on either.
        let before = bytes(&paths, &repo, &id);
        let mut changes = vec![adopt_from(&side)];
        for n in [spike, list] {
            changes.push(Change::RemoveQueued {
                n,
                evidence: ev(S1, Some(1)),
                why: None,
            });
            for (queued, carried) in [(n, 1), (1, n)] {
                changes.push(Change::MatchEntry {
                    queued,
                    carried,
                    evidence: ev(S1, Some(1)),
                    why: None,
                });
            }
        }
        for applied in apply_cycle(&paths, &repo, &id, changes) {
            assert!(applied.outcome.is_err(), "{:?} applied", applied.change);
        }
        assert_eq!(bytes(&paths, &repo, &id), before);
    }

    #[test]
    fn a_match_keeps_the_waits_on_spikes_and_checklists() {
        let (_t, repo, paths, id) = matched_project();
        let (spike, list) = crate::work_state::add_question_and_list(&paths, &repo, &id, &[]);
        let wait = |n: u32, on: String| {
            crate::waits::add_waits(&paths, &repo, &id, n, &[on]).unwrap();
        };
        wait(2, spike.to_string());
        wait(3, list.to_string());
        let matched = Change::MatchEntry {
            queued: 2,
            carried: 3,
            evidence: ev(S1, Some(4)),
            why: None,
        };
        let out = apply_cycle(&paths, &repo, &id, vec![matched]);
        assert!(out[0].outcome.is_ok(), "{out:?}");
        let r = record(&paths, &repo, &id);
        assert_eq!(r.entry(3).unwrap().waits, [1, spike, list]);
    }

    #[test]
    fn a_finished_checklist_does_not_mark_a_brief_ahead_stale() {
        let (_t, repo, paths, id) = project();
        version(&paths, &repo, "x", "2026-11-03T00:00:00Z");
        let (_, list) = crate::work_state::add_question_and_list(&paths, &repo, &id, &[]);
        let r = record(&paths, &repo, &id);
        let work = r.entry(list).unwrap().work.clone().unwrap();
        crate::checklist::change_checklist(&paths, work.id(), |l, at| l.check(1, at)).unwrap();
        rewrite(&paths, &repo, &id, |r| {
            for e in r.entries.iter_mut().filter(|e| e.work.is_some()) {
                e.listed = false;
            }
        });
        assert!(!tend_stale(&paths, &repo, &id).unwrap());
        assert_eq!(record(&paths, &repo, &id).stale, None);
    }

    /// Give brief `stem` one version, at `at`.
    fn version(paths: &Paths, repo: &Path, stem: &str, at: &str) {
        let id = crate::brief::resolve(paths, repo, &format!("briefs/{stem}-brief.md"))
            .unwrap()
            .id;
        let (_, mut brief) = crate::brief::find_brief(paths, &id).remove(0);
        brief.versions.push(crate::brief::BriefVersion {
            sha: format!("{:040}", brief.versions.len() + 1),
            at: at.into(),
        });
        let json = serde_json::to_string_pretty(&brief).unwrap();
        fs::write(brief.dir.join(crate::brief::BRIEF_JSON), json + "\n").unwrap();
    }

    /// The project with q-x joined as listed, q-y ahead on brief y, and an
    /// unlisted arc on brief y that joins at `joined`.
    fn stale_project(brief_at: &str, joined: &str) -> (TempDir, PathBuf, Paths, String) {
        let (t, repo, paths, id) = project();
        state_arcs(
            &paths,
            &repo,
            &fence(&[("q-x", "x", None), ("q-y", "y", None)]),
            &by(S1, 2),
        )
        .unwrap();
        open(&paths, &repo, "q-x", "x", "2026-11-01T00:00:00Z");
        join(&paths, &repo, "q-x", "2026-11-02T00:00:00Z");
        assert!(
            !tend_stale(&paths, &repo, &id).unwrap(),
            "listed work landing is not stale"
        );
        assert_eq!(record(&paths, &repo, &id).stale, None);
        version(&paths, &repo, "y", brief_at);
        open(&paths, &repo, "side-y", "y", "2026-11-04T00:00:00Z");
        join(&paths, &repo, "side-y", joined);
        (t, repo, paths, id)
    }

    #[test]
    fn unlisted_work_landing_after_a_brief_ahead_marks_it_stale() {
        let (_t, repo, paths, id) = stale_project("2026-11-03T00:00:00Z", "2026-11-05T00:00:00Z");
        assert!(tend_stale(&paths, &repo, &id).unwrap());
        let r = record(&paths, &repo, &id);
        let side = entry_named(&r, "side-y");
        let y = crate::brief::resolve(&paths, &repo, "briefs/y-brief.md")
            .unwrap()
            .id;
        let note = r.stale.clone().unwrap();
        assert_eq!((note.landed, note.briefs), (vec![side.n], vec![y]));
        assert_eq!(r.acts.len(), 1);
        assert_eq!(r.acts[0].kind, STALE);
        assert!(r.acts[0].what.contains("side-y"), "{}", r.acts[0].what);

        let before = bytes(&paths, &repo, &id);
        assert!(!tend_stale(&paths, &repo, &id).unwrap(), "nothing new");
        assert_eq!(bytes(&paths, &repo, &id), before);

        version(&paths, &repo, "y", "2026-11-06T00:00:00Z");
        assert!(tend_stale(&paths, &repo, &id).unwrap());
        let r = record(&paths, &repo, &id);
        assert_eq!(r.stale, None, "a revised brief clears the note");
        assert_eq!(r.acts.len(), 1, "a clearing logs no act");
    }

    #[test]
    fn a_stale_pin_leaves_the_arc_out() {
        let (_t, repo, paths, id) = stale_project("2026-11-03T00:00:00Z", "2026-11-05T00:00:00Z");
        assert!(tend_stale(&paths, &repo, &id).unwrap());
        let out = apply_cycle(
            &paths,
            &repo,
            &id,
            vec![Change::Pin {
                pinned: STALE.into(),
                key: "side-y".into(),
                evidence: ev(S1, Some(9)),
                why: None,
            }],
        );
        assert!(out[0].outcome.is_ok());
        assert!(tend_stale(&paths, &repo, &id).unwrap());
        assert_eq!(record(&paths, &repo, &id).stale, None);
    }

    #[test]
    fn a_join_in_the_same_second_as_a_brief_version_is_compared_as_an_instant() {
        // As strings the join reads earlier: `.` sorts before `Z`.
        let (_t, repo, paths, id) =
            stale_project("2026-11-05T00:00:00Z", "2026-11-05T00:00:00.500Z");
        assert!(tend_stale(&paths, &repo, &id).unwrap());
        assert!(record(&paths, &repo, &id).stale.is_some());
    }

    #[test]
    fn a_join_before_the_brief_last_changed_is_not_stale() {
        let (_t, repo, paths, id) = stale_project("2026-11-06T00:00:00Z", "2026-11-05T00:00:00Z");
        assert!(!tend_stale(&paths, &repo, &id).unwrap());
        assert_eq!(record(&paths, &repo, &id).stale, None);
    }

    #[test]
    fn a_change_envelope_reads_by_its_change_name() {
        let change: Change = serde_json::from_str(
            r#"{"change": "match-entry", "queued": 7, "carried": 12, "evidence": [{"session": "s", "turn": 15}], "extra": 1}"#,
        )
        .unwrap();
        assert_eq!(change.kind(), "match-entry");
        assert_eq!(change.evidence(), ev("s", Some(15)).as_slice());
        assert!(serde_json::from_str::<Change>(r#"{"change": "rewrite-brief"}"#).is_err());
    }
}
