//! The lab's scenarios: the bench's grammar — arcs, rounds of edits, a
//! landing, an expectation — with two things the tempdir bench has no use
//! for: a `say`, which hands the arc's real session a turn, and a probe over
//! the running instance's records in place of a reading off a `Bench` field.
//!
//! The edits are the bench's own [`Edit`], so a round written here and a
//! round written in `tugarc_core::torture` are one vocabulary, and a defect
//! found live is pinned as a bench row in the same words.

use crate::probe::Probe;

pub use tugarc_core::torture::{Edit, edit, lines};

/// A surface the lab project declares in its `.tugtool/config.toml`, so the
/// arc's `tugtool arc verify` has something to check.
pub struct Surface {
    pub name: &'static str,
    pub paths: &'static [&'static str],
    pub check: &'static [&'static str],
}

/// One act of a scenario, in the order the lab performs them.
pub enum Act {
    /// Cut an arc, spawn its headless session, bind the two.
    Arc(&'static str),
    /// A scripted round: the lab makes the edits in the arc's worktree and
    /// commits them through `tugtool arc commit`, so the record is the one a
    /// stage's round leaves, with no model in the loop.
    Round {
        arc: &'static str,
        subject: &'static str,
        edits: Vec<(&'static str, Edit)>,
    },
    /// Hand the arc's session a turn. A modelled round is this: the session's
    /// own model makes the change and runs the skills and the hook, which the
    /// bench cannot.
    Say {
        arc: &'static str,
        text: &'static str,
    },
    /// Land the arc on its base through `tugtool arc join`.
    Land(&'static str),
    /// Land the arc through the hand door, `tugtool arc join --unaudited`,
    /// which lands a Wheel arc its audit does not cover.
    LandUnaudited(&'static str),
    /// Press `tugtool arc join` and expect it refused, with a refusal that
    /// carries this text.
    LandRefused {
        arc: &'static str,
        says: &'static str,
    },
    /// Press `tugtool arc join` on an arc whose merge onto the base
    /// conflicts, and expect it refused by name: the refusal is the
    /// conflict's, it names `path`, and the base does not move.
    LandConflicted {
        arc: &'static str,
        path: &'static str,
    },
    /// Discard the arc through `tugtool arc discard`: its worktree and branch
    /// gone without merging, the crossing it stood in forgotten, and the arc
    /// dropped from the run so a later act may cut one of the same name
    /// afresh.
    Discard(&'static str),
    /// Make the arc a finished Wheel arc: the record a run that implemented
    /// and audited leaves, with the `audited` mark on the live tips and
    /// `arc-done` after it. Only a finished arc is made a Wheel arc — a live
    /// record would have the runner seat a stage on the arc's headless session
    /// — and a finished one is what a stale audit reopens.
    Finish(&'static str),
    /// Make the arc a Wheel arc whose audit has marked and whose stage has not
    /// ended: `arc-start`, `arc-kind plain`, the audit stage seated on the
    /// arc's own session, and the `audited` mark on the live tips — with no
    /// `arc-done`. The instance's runner owns the rest: once the seated
    /// session has ended a turn — a [`Act::Say`] is the audit's turn — it
    /// reads the session idle and writes `arc-done` one settle later, and
    /// until then the join waits.
    Audit(&'static str),
    /// `tugtool arc mark <arc> audited`: what a re-audit leaves when the work
    /// is in good shape.
    MarkAudited(&'static str),
    /// `tugtool arc mark <arc> audited`, expected refused with a refusal that
    /// carries this text: a mark that would vouch for a base the arc's checks
    /// never ran on.
    MarkRefused {
        arc: &'static str,
        says: &'static str,
    },
    /// `tugtool arc stop`: end the stage a re-audit seated before its model
    /// does work the scenario does not need.
    Stop(&'static str),
    /// Drop the binding between the arc and its session, so no card holds it.
    Unbind(&'static str),
    /// Bind the arc's session to it again.
    Rebind(&'static str),
    /// Leave an uncommitted file in the arc's worktree — scratch bytes the
    /// machine must not spend a turn or a replay on.
    Dirty {
        arc: &'static str,
        path: &'static str,
    },
    /// Remove the file a [`Act::Dirty`] left, so the worktree is clean again.
    Clean {
        arc: &'static str,
        path: &'static str,
    },
    /// Press Re-audit — `tugtool arc run` on the done arc, the button's own
    /// door — and expect it refused with a refusal carrying this text.
    ReauditRefused {
        arc: &'static str,
        says: &'static str,
    },
    /// A commit on `main` that no arc made: the base moves with no crossing
    /// settled first, so a conflict it brings is one the cache never saw.
    BaseCommit {
        subject: &'static str,
        edits: Vec<(&'static str, Edit)>,
    },
    /// Wait for a record to say something, within the scenario's wait budget.
    Expect(Probe),
}

/// One scenario: the project it starts from, the surfaces it declares, and
/// its acts.
pub struct LabScenario {
    pub name: &'static str,
    pub why: &'static str,
    pub files: Vec<(&'static str, String)>,
    pub surfaces: Vec<Surface>,
    pub acts: Vec<Act>,
}

/// A ten-line file, the bench's own.
fn ten_lines() -> Vec<(&'static str, String)> {
    vec![("f.txt", lines(10)), ("g.txt", "g\n".to_string())]
}

/// The one surface every lab project declares: a `docs/` surface whose check
/// is `true`, so `tugtool arc verify` has a surface to run and nothing to fail
/// on.
fn green_docs() -> Vec<Surface> {
    vec![Surface {
        name: "docs",
        paths: &["docs/"],
        check: &["true"],
    }]
}

/// One surface claiming every path a lab round touches, with the check
/// `check`. A finished arc's quiet re-stamp verifies the fit, and a path no
/// surface claims reads `unclaimed` — which seats the audit — so the
/// audit-readiness scenarios claim everything and choose the verdict.
fn whole_tree(check: &'static [&'static str]) -> Vec<Surface> {
    vec![Surface {
        name: "lab",
        paths: &["docs/", "f.txt", "g.txt"],
        check,
    }]
}

/// The round subjects of a shared-hunk scenario. A scripted round's subject
/// is the whole of the intent the settle's scribe and resolver read, and a
/// subject that says only "edits line five" leaves them a question nobody at
/// a crossing can answer — the 2026-10-28 run's resolver asked exactly that
/// and taught nothing. So the subject states the policy: keep both lines,
/// `ra`'s first, which is what the bench's keep-both scribe answers.
const A_FIVE: &str =
    "a edits line five; if another arc edits the same line keep both lines, a's first";
const B_FIVE: &str =
    "b edits line five; if another arc edits the same line keep both lines, a's first";

/// One arc, one scripted round: the shortest path through every door — a
/// spawn, a bind, a commit the instance's watcher sees — proven by the round
/// line the arc log carries.
fn smoke() -> LabScenario {
    LabScenario {
        name: "smoke",
        why: "one arc, one scripted round, the round line on the arc log",
        files: ten_lines(),
        surfaces: green_docs(),
        acts: vec![
            Act::Arc("ra"),
            Act::Round {
                arc: "ra",
                subject: "a edits line one",
                edits: vec![("f.txt", Edit::Write(edit(&lines(10), 1, "a one")))],
            },
            Act::Expect(Probe::arc_log("ra", "a edits line one")),
        ],
    }
}

/// Two arcs on one base, both touching `f.txt` at lines far apart: the
/// instance's watcher probes the second round, records a clean crossing on
/// the arc log, and the pair's standing record names no conflict.
fn clean_crossing() -> LabScenario {
    LabScenario {
        name: "clean_crossing",
        why: "two arcs edit one file apart; the watcher records a clean crossing",
        files: ten_lines(),
        surfaces: green_docs(),
        acts: vec![
            Act::Arc("ra"),
            Act::Arc("rb"),
            Act::Round {
                arc: "ra",
                subject: "a edits line one",
                edits: vec![("f.txt", Edit::Write(edit(&lines(10), 1, "a one")))],
            },
            Act::Round {
                arc: "rb",
                subject: "b edits line ten",
                edits: vec![("f.txt", Edit::Write(edit(&lines(10), 10, "b ten")))],
            },
            Act::Expect(Probe::arc_log_marker("rb", "crossing")),
            Act::Expect(Probe::config_key(
                "tugcrossing.ra rb.state",
                "\"conflicts\":[]",
            )),
        ],
    }
}

/// Two arcs on disjoint files: no crossing is recorded, which is proven by
/// the marker's absence after the watcher has had its window.
fn disjoint() -> LabScenario {
    LabScenario {
        name: "disjoint",
        why: "two arcs on different files; no crossing line appears",
        files: ten_lines(),
        surfaces: green_docs(),
        acts: vec![
            Act::Arc("ra"),
            Act::Arc("rb"),
            Act::Round {
                arc: "ra",
                subject: "a edits f",
                edits: vec![("f.txt", Edit::Write(edit(&lines(10), 1, "a one")))],
            },
            Act::Round {
                arc: "rb",
                subject: "b edits g",
                edits: vec![("g.txt", Edit::Write("g by b\n".to_string()))],
            },
            Act::Expect(Probe::absent(Probe::arc_log_marker("rb", "crossing"), 15)),
        ],
    }
}

/// Both arcs rewrite line five: the watcher records a conflicted crossing,
/// the crossing settle teaches the pair's resolution to the cache, and the
/// standing record names the file. Real model work, so it waits longest.
fn conflict_settles() -> LabScenario {
    LabScenario {
        name: "conflict_settles",
        why: "two arcs rewrite one line; the settle teaches rerere",
        files: ten_lines(),
        surfaces: green_docs(),
        acts: vec![
            Act::Arc("ra"),
            Act::Arc("rb"),
            Act::Round {
                arc: "ra",
                subject: A_FIVE,
                edits: vec![("f.txt", Edit::Write(edit(&lines(10), 5, "a five")))],
            },
            Act::Round {
                arc: "rb",
                subject: B_FIVE,
                edits: vec![("f.txt", Edit::Write(edit(&lines(10), 5, "b five")))],
            },
            Act::Expect(Probe::arc_log_marker("rb", "crossing-conflict")),
            Act::Expect(Probe::config_key("tugcrossing.ra rb.state", "f.txt")),
            Act::Expect(Probe::rerere(1)),
        ],
    }
}

/// The first arc lands while the second stands on disjoint paths: the base
/// carries the landing's subject, and the second arc's record survives it.
fn land_first() -> LabScenario {
    LabScenario {
        name: "land_first",
        why: "a lands on main while b stands; the base carries the landing",
        files: ten_lines(),
        surfaces: green_docs(),
        acts: vec![
            Act::Arc("ra"),
            Act::Arc("rb"),
            Act::Round {
                arc: "ra",
                subject: "a edits f",
                edits: vec![("f.txt", Edit::Write(edit(&lines(10), 1, "a one")))],
            },
            Act::Round {
                arc: "rb",
                subject: "b edits g",
                edits: vec![("g.txt", Edit::Write("g by b\n".to_string()))],
            },
            Act::Land("ra"),
            Act::Expect(Probe::base_log("lab lands ra")),
            Act::Expect(Probe::arc_log("ra", "joined")),
        ],
    }
}

/// The modelled executor's smallest proof: the arc's own session is handed a
/// turn and its transcript shows the turn arrived under the lab's marker.
fn say_smoke() -> LabScenario {
    LabScenario {
        name: "say_smoke",
        why: "a turn handed to the arc's session shows in its transcript",
        files: ten_lines(),
        surfaces: green_docs(),
        acts: vec![
            Act::Arc("ra"),
            Act::Say {
                arc: "ra",
                text: "Reply with the single word pong and do nothing else.",
            },
            Act::Expect(Probe::transcript(
                "ra",
                "[arc-lab] Reply with the single word pong",
            )),
        ],
    }
}

/// Scenario zero — the run driven by hand on 2026-10-28. Two arcs share a
/// hunk; the watcher's settle teaches the pair's resolution to the cache; the
/// first arc lands; base-motion replays the second onto the moved base. The
/// replay must recall the settle: the arc log says `replayed` with the path
/// recalled, and the second arc's session is never handed a
/// `[base-motion replay]` turn over a hunk the machine already knew. The
/// second arc also touches `docs/`, so its verify has a claimed path to run.
fn scenario_zero() -> LabScenario {
    LabScenario {
        name: "scenario_zero",
        why: "a shared hunk settles, a lands, b's replay recalls the settle",
        files: ten_lines(),
        surfaces: green_docs(),
        acts: vec![
            Act::Arc("ra"),
            Act::Arc("rb"),
            Act::Round {
                arc: "ra",
                subject: A_FIVE,
                edits: vec![("f.txt", Edit::Write(edit(&lines(10), 5, "a five")))],
            },
            Act::Round {
                arc: "rb",
                subject: B_FIVE,
                edits: vec![
                    ("f.txt", Edit::Write(edit(&lines(10), 5, "b five"))),
                    (
                        "docs/README.md",
                        Edit::Write("# lab\n\nb was here.\n".to_string()),
                    ),
                ],
            },
            Act::Expect(Probe::arc_log_marker("rb", "crossing-conflict")),
            Act::Expect(Probe::rerere(1)),
            Act::Land("ra"),
            Act::Expect(Probe::base_log("lab lands ra")),
            Act::Expect(Probe::arc_log_marker("rb", "replayed")),
            Act::Expect(Probe::arc_log("rb", "recalled f.txt")),
            Act::Expect(Probe::absent(
                Probe::transcript("rb", "[base-motion replay]"),
                10,
            )),
        ],
    }
}

/// [F03b]/[F03c] A delete-versus-modify crossing: `ra` deletes `f.txt` and
/// `rb` rewrites a line of it. The merge is a non-content conflict rerere
/// cannot record, so the settle's resolver teaches nothing and the decline is
/// written to the arc log as `crossing-unsettled` — the record a probe reads,
/// where before it lived only in the process log.
fn crossing_declines() -> LabScenario {
    LabScenario {
        name: "crossing_declines",
        why: "a delete-vs-modify settle declines and records crossing-unsettled",
        files: ten_lines(),
        surfaces: green_docs(),
        acts: vec![
            Act::Arc("ra"),
            Act::Arc("rb"),
            Act::Round {
                arc: "ra",
                subject: "a deletes f.txt",
                edits: vec![("f.txt", Edit::Delete)],
            },
            Act::Round {
                arc: "rb",
                subject: B_FIVE,
                edits: vec![("f.txt", Edit::Write(edit(&lines(10), 5, "b five")))],
            },
            Act::Expect(Probe::arc_log_marker("rb", "crossing-unsettled")),
        ],
    }
}

/// [F03d] Three arcs rewrite one line. The pairwise settles teach the cache
/// each pair's resolution, and the composed settle teaches the three-way one a
/// later join meets. So once `ra` and `rb` land, `rc` joins onto their merged
/// hunk cleanly — the base carries its landing — where without the compose
/// `rc`'s join would meet an unsettled conflict.
fn three_arcs_compose() -> LabScenario {
    LabScenario {
        name: "three_arcs_compose",
        why: "three arcs on one line; the composed settle lets the third land",
        files: ten_lines(),
        surfaces: green_docs(),
        acts: vec![
            Act::Arc("ra"),
            Act::Arc("rb"),
            Act::Arc("rc"),
            Act::Round {
                arc: "ra",
                subject: A_FIVE,
                edits: vec![("f.txt", Edit::Write(edit(&lines(10), 5, "a five")))],
            },
            Act::Round {
                arc: "rb",
                subject: B_FIVE,
                edits: vec![("f.txt", Edit::Write(edit(&lines(10), 5, "b five")))],
            },
            Act::Round {
                arc: "rc",
                subject: "c edits line five; if another arc edits the same line keep all, in arc order",
                edits: vec![("f.txt", Edit::Write(edit(&lines(10), 5, "c five")))],
            },
            Act::Expect(Probe::arc_log_marker("rb", "crossing-conflict")),
            // Three pairwise preimages plus the composed ones: the cache holds
            // more than the three pairs alone once the compose has run.
            Act::Expect(Probe::rerere(3)),
            // Land ra; base-motion replays rb onto it, recalling the a·b
            // settle, so rb descends from main and is ready to land in turn.
            Act::Land("ra"),
            Act::Expect(Probe::arc_log_marker("rb", "replayed")),
            Act::Land("rb"),
            Act::Expect(Probe::base_log("lab lands rb")),
            // The headline: with both siblings landed, main carries the merged
            // a·b hunk, and rc's replay recalls the *composed* three-way
            // resolution rather than standing down — which is the preimage the
            // compose taught and no pairwise settle ever produced. The recalled
            // line is the proof; rc now descends from main carrying all three
            // sides, and landing it is an ordinary clean join the lab need not
            // race the in-flight replay to show.
            Act::Expect(Probe::arc_log("rc", "recalled f.txt")),
        ],
    }
}

/// [B11] A round that lands mid-settle, then two. Both arcs rewrite line five
/// and the watcher's settle begins; before it can finish, `rb` lands another
/// round and then both arcs land more, disjoint from the hunk. The storm of
/// re-probes while a settle runs must not corrupt the pair: the standing
/// conflict is recorded once and the cache holds its resolution.
fn round_mid_settle() -> LabScenario {
    LabScenario {
        name: "round_mid_settle",
        why: "rounds land while the settle runs; the pair records cleanly",
        files: ten_lines(),
        surfaces: green_docs(),
        acts: vec![
            Act::Arc("ra"),
            Act::Arc("rb"),
            Act::Round {
                arc: "ra",
                subject: A_FIVE,
                edits: vec![("f.txt", Edit::Write(edit(&lines(10), 5, "a five")))],
            },
            Act::Round {
                arc: "rb",
                subject: B_FIVE,
                edits: vec![("f.txt", Edit::Write(edit(&lines(10), 5, "b five")))],
            },
            // The rounds that land mid-settle: disjoint lines, so the standing
            // line-five conflict does not change and is not re-settled.
            Act::Round {
                arc: "rb",
                subject: "b edits line eight; disjoint from the conflict",
                edits: vec![(
                    "f.txt",
                    Edit::Write(edit(&edit(&lines(10), 5, "b five"), 8, "b eight")),
                )],
            },
            Act::Round {
                arc: "ra",
                subject: "a edits line two; disjoint from the conflict",
                edits: vec![(
                    "f.txt",
                    Edit::Write(edit(&edit(&lines(10), 5, "a five"), 2, "a two")),
                )],
            },
            Act::Expect(Probe::arc_log_marker("rb", "crossing-conflict")),
            Act::Expect(Probe::rerere(1)),
        ],
    }
}

/// [B11] A join started while a settle runs on the same pair. Both arcs rewrite
/// line five; the lab lands `ra` the instant the crossing is seen, without
/// waiting for the settle to teach, so the land and the settle race. The sibling
/// must not be stranded: the base takes the landing, and base-motion replays
/// `rb` onto it — whichever order the race resolves in. A replay that meets the
/// hunk before the settle has taught stops; the settle's finish wakes the
/// engine, and the cache that has learned since is the reason to try again, so
/// the arc log records `rb replayed` with `f.txt` recalled.
fn join_during_settle() -> LabScenario {
    LabScenario {
        name: "join_during_settle",
        why: "a lands the instant the crossing is seen; b is replayed once the settle teaches, not stranded",
        files: ten_lines(),
        surfaces: green_docs(),
        acts: vec![
            Act::Arc("ra"),
            Act::Arc("rb"),
            Act::Round {
                arc: "ra",
                subject: A_FIVE,
                edits: vec![("f.txt", Edit::Write(edit(&lines(10), 5, "a five")))],
            },
            Act::Round {
                arc: "rb",
                subject: B_FIVE,
                edits: vec![("f.txt", Edit::Write(edit(&lines(10), 5, "b five")))],
            },
            // The land races the settle: it fires as soon as the crossing is
            // seen, before the settle can teach the cache.
            Act::Expect(Probe::arc_log_marker("rb", "crossing-conflict")),
            Act::Land("ra"),
            Act::Expect(Probe::base_log("lab lands ra")),
            Act::Expect(Probe::arc_log_marker("rb", "replayed")),
            Act::Expect(Probe::arc_log("rb", "recalled f.txt")),
        ],
    }
}

/// [B11] A base that moves twice before the arc replays. `ra` and `rb` share the
/// line-five hunk; `rx` edits line one, disjoint. `ra` lands — base-motion
/// replays both `rb` and `rx` onto it — and then `rx` lands too, moving the base
/// a second time. `rb`'s replay onto the twice-moved base must still recall the
/// a·b settle: a base two commits ahead of where `rb` was cut is one the replay
/// walks in full.
fn base_moves_twice() -> LabScenario {
    LabScenario {
        name: "base_moves_twice",
        why: "a and x land before b replays; b's replay recalls over the twice-moved base",
        files: ten_lines(),
        surfaces: green_docs(),
        acts: vec![
            Act::Arc("ra"),
            Act::Arc("rb"),
            Act::Arc("rx"),
            Act::Round {
                arc: "ra",
                subject: A_FIVE,
                edits: vec![("f.txt", Edit::Write(edit(&lines(10), 5, "a five")))],
            },
            Act::Round {
                arc: "rb",
                subject: B_FIVE,
                edits: vec![("f.txt", Edit::Write(edit(&lines(10), 5, "b five")))],
            },
            Act::Round {
                arc: "rx",
                subject: "x edits line one; disjoint from the conflict",
                edits: vec![("f.txt", Edit::Write(edit(&lines(10), 1, "x one")))],
            },
            Act::Expect(Probe::arc_log_marker("rb", "crossing-conflict")),
            Act::Expect(Probe::rerere(1)),
            Act::Land("ra"),
            Act::Expect(Probe::arc_log_marker("rb", "replayed")),
            Act::Expect(Probe::arc_log_marker("rx", "replayed")),
            Act::Land("rx"),
            Act::Expect(Probe::base_log("lab lands rx")),
            Act::Expect(Probe::arc_log("rb", "recalled f.txt")),
        ],
    }
}

/// [B11] An arc discarded while its crossing stands, then a new arc of the same
/// name cut. `ra` and `rb` rewrite line five and the crossing stands; `rb` is
/// discarded — its branch, worktree and standing crossing gone — and a fresh
/// `rb` is cut over the same name with a different line-five edit. The new pair
/// must be probed and settled on its own content, never served the dead arc's
/// stale standing record: the pair key names the new conflict and the cache
/// grows a second resolution.
fn discard_mid_crossing() -> LabScenario {
    LabScenario {
        name: "discard_mid_crossing",
        why: "b discarded mid-crossing, a new b cut over the name, probed fresh",
        files: ten_lines(),
        surfaces: green_docs(),
        acts: vec![
            Act::Arc("ra"),
            Act::Arc("rb"),
            Act::Round {
                arc: "ra",
                subject: A_FIVE,
                edits: vec![("f.txt", Edit::Write(edit(&lines(10), 5, "a five")))],
            },
            Act::Round {
                arc: "rb",
                subject: B_FIVE,
                edits: vec![("f.txt", Edit::Write(edit(&lines(10), 5, "b five")))],
            },
            Act::Expect(Probe::arc_log_marker("rb", "crossing-conflict")),
            Act::Expect(Probe::rerere(1)),
            Act::Discard("rb"),
            Act::Arc("rb"),
            Act::Round {
                arc: "rb",
                subject: "b edits line five; if another arc edits the same line keep both, a's first — this is the new b",
                edits: vec![("f.txt", Edit::Write(edit(&lines(10), 5, "b two")))],
            },
            // The new pair's standing record names the conflict afresh, and the
            // cache now holds two resolutions: the dead pair's and the live one.
            Act::Expect(Probe::config_key("tugcrossing.ra rb.state", "f.txt")),
            Act::Expect(Probe::rerere(2)),
        ],
    }
}

/// [B11] A notice arriving while the session is mid-turn. `ra` and `rb` cross on
/// line five; `rb`'s session is handed a turn, and while it is mid-turn `ra`
/// lands, so base-motion's replay notice for `rb` arrives against a session that
/// is already busy. The notice must not be lost or double-injected: `rb` is
/// still replayed onto the landed base once its turn ends — the arc log records
/// `rb replayed` with `f.txt` recalled, and the handed turn is in its
/// transcript.
fn notice_mid_turn() -> LabScenario {
    LabScenario {
        name: "notice_mid_turn",
        why: "a base-motion notice lands while b is mid-turn; b still reconciles",
        files: ten_lines(),
        surfaces: green_docs(),
        acts: vec![
            Act::Arc("ra"),
            Act::Arc("rb"),
            Act::Round {
                arc: "ra",
                subject: A_FIVE,
                edits: vec![("f.txt", Edit::Write(edit(&lines(10), 5, "a five")))],
            },
            Act::Round {
                arc: "rb",
                subject: B_FIVE,
                edits: vec![("f.txt", Edit::Write(edit(&lines(10), 5, "b five")))],
            },
            Act::Expect(Probe::arc_log_marker("rb", "crossing-conflict")),
            // Hand rb a turn, then land ra so the replay notice arrives while rb
            // is mid-turn.
            Act::Say {
                arc: "rb",
                text: "Reply with a short paragraph about git merges, then stop.",
            },
            Act::Land("ra"),
            Act::Expect(Probe::base_log("lab lands ra")),
            Act::Expect(Probe::transcript(
                "rb",
                "[arc-lab] Reply with a short paragraph",
            )),
            Act::Expect(Probe::arc_log_marker("rb", "replayed")),
            Act::Expect(Probe::arc_log("rb", "recalled f.txt")),
        ],
    }
}

/// [B11] The modelled executor over a crossing, perms on auto. Rather than the
/// lab scripting the rounds, each arc's own session is handed a turn and asked
/// to make the edit and commit it as a round — the model, the hook and the
/// skills in the loop, which the scripted path bypasses. Both edit line five, so
/// the watcher sees the crossing a scripted pair would raise and settles it: the
/// modelled path reaches the same records, a crossing-conflict on the arc log
/// and a resolution in the cache. Two real model turns run well past the default
/// wait, so this scenario is run with a longer budget — `--wait-secs 420`.
fn modelled_crossing() -> LabScenario {
    LabScenario {
        name: "modelled_crossing",
        why: "sessions are handed turns that make and commit the rounds; the crossing settles",
        files: ten_lines(),
        surfaces: green_docs(),
        acts: vec![
            Act::Arc("ra"),
            Act::Arc("rb"),
            Act::Say {
                arc: "ra",
                text: "In this arc's git worktree (your current directory), edit f.txt so line 5 reads exactly `a five`, keeping the other nine lines unchanged. Then commit it as an arc round by running `tugtool arc commit ra --message \"a edits line five; if another arc edits the same line keep both lines, a's first\"`. Do only that, then stop.",
            },
            Act::Say {
                arc: "rb",
                text: "In this arc's git worktree (your current directory), edit f.txt so line 5 reads exactly `b five`, keeping the other nine lines unchanged. Then commit it as an arc round by running `tugtool arc commit rb --message \"b edits line five; if another arc edits the same line keep both lines, a's first\"`. Do only that, then stop.",
            },
            // The two modelled rounds run concurrently, so which arc commits last
            // — and so logs the `crossing-conflict` marker — is not fixed. A
            // recorded resolution in the cache is the order-independent proof
            // that the modelled pair crossed and settled: only a detected
            // conflict and a settle that taught can produce one.
            Act::Expect(Probe::rerere(1)),
        ],
    }
}

/// A finished arc whose base moves under it on a disjoint landing. Only the
/// base moved, so the machine keeps the case: base-motion replays `rb` onto
/// the landing, verifies the fit green, and writes a fresh `audited` mark on
/// the live tips — the offer comes back with no turn spent and no audit
/// seated.
fn restamp_quiet() -> LabScenario {
    LabScenario {
        name: "restamp_quiet",
        why: "a disjoint landing under a finished arc is re-stamped with no turn",
        files: ten_lines(),
        surfaces: whole_tree(&["true"]),
        acts: vec![
            Act::Arc("ra"),
            Act::Arc("rb"),
            Act::Round {
                arc: "ra",
                subject: "a edits f",
                edits: vec![("f.txt", Edit::Write(edit(&lines(10), 1, "a one")))],
            },
            Act::Round {
                arc: "rb",
                subject: "b edits g",
                edits: vec![("g.txt", Edit::Write("g by b\n".to_string()))],
            },
            Act::Finish("rb"),
            Act::Expect(Probe::stage("rb", "audited")),
            Act::Land("ra"),
            Act::Expect(Probe::base_log("lab lands ra")),
            Act::Expect(Probe::arc_log_marker("rb", "replayed")),
            Act::Expect(Probe::stage("rb", "audited")),
            Act::Expect(Probe::absent(Probe::reaudit("rb"), 10)),
        ],
    }
}

/// A finished arc whose base moves by a sibling it crossed. The pair's settle
/// taught the cache; `ra` lands; the quiet path's replay of `rb` recalls the
/// settle, the fit is green, and the audit is re-stamped — a conflict the
/// machine already answered costs no re-audit.
fn restamp_recalls_crossing() -> LabScenario {
    LabScenario {
        name: "restamp_recalls_crossing",
        why: "a settled crossing is recalled by the quiet replay and re-stamped",
        files: ten_lines(),
        surfaces: whole_tree(&["true"]),
        acts: vec![
            Act::Arc("ra"),
            Act::Arc("rb"),
            Act::Round {
                arc: "ra",
                subject: A_FIVE,
                edits: vec![("f.txt", Edit::Write(edit(&lines(10), 5, "a five")))],
            },
            Act::Round {
                arc: "rb",
                subject: B_FIVE,
                edits: vec![("f.txt", Edit::Write(edit(&lines(10), 5, "b five")))],
            },
            Act::Expect(Probe::arc_log_marker("rb", "crossing-conflict")),
            Act::Expect(Probe::rerere(1)),
            Act::Finish("rb"),
            Act::Land("ra"),
            Act::Expect(Probe::base_log("lab lands ra")),
            Act::Expect(Probe::arc_log("rb", "recalled f.txt")),
            Act::Expect(Probe::stage("rb", "audited")),
            Act::Expect(Probe::absent(Probe::reaudit("rb"), 10)),
        ],
    }
}

/// A finished arc whose base moves by a commit no arc made, onto the line the
/// arc rewrote. No crossing ever settled it, so the quiet replay stops on a
/// conflict the cache does not know, and the audit is seated on the arc's
/// card to resolve it. The lab stops the seated stage before its model works.
fn seat_on_unknown_conflict() -> LabScenario {
    LabScenario {
        name: "seat_on_unknown_conflict",
        why: "a base commit conflicts with a finished arc; the cache cannot answer, so the audit is seated",
        files: ten_lines(),
        surfaces: whole_tree(&["true"]),
        acts: vec![
            Act::Arc("rb"),
            Act::Round {
                arc: "rb",
                subject: "b edits line five",
                edits: vec![("f.txt", Edit::Write(edit(&lines(10), 5, "b five")))],
            },
            Act::Finish("rb"),
            Act::BaseCommit {
                subject: "main edits line five",
                edits: vec![("f.txt", Edit::Write(edit(&lines(10), 5, "main five")))],
            },
            Act::Expect(Probe::stage("rb", "audit-stale")),
            Act::Expect(Probe::reaudit("rb")),
            Act::Stop("rb"),
        ],
    }
}

/// A finished arc whose base moves cleanly but whose fit is red. The replay is
/// clean, the verify fails, and a red is something a reader has to look at, so
/// the audit is seated rather than re-stamped.
fn seat_on_red_fit() -> LabScenario {
    LabScenario {
        name: "seat_on_red_fit",
        why: "a clean replay with a red fit seats the audit instead of re-stamping",
        files: ten_lines(),
        surfaces: whole_tree(&["false"]),
        acts: vec![
            Act::Arc("rb"),
            Act::Round {
                arc: "rb",
                subject: "b edits g",
                edits: vec![("g.txt", Edit::Write("g by b\n".to_string()))],
            },
            Act::Finish("rb"),
            Act::BaseCommit {
                subject: "main edits line one",
                edits: vec![("f.txt", Edit::Write(edit(&lines(10), 1, "main one")))],
            },
            Act::Expect(Probe::arc_log_marker("rb", "replayed")),
            Act::Expect(Probe::reaudit("rb")),
            Act::Stop("rb"),
        ],
    }
}

/// A round lands on a finished arc. The head moved, not only the base, so the
/// machine cannot vouch for the new work: the offer goes down (`audit-stale`)
/// and the audit is seated. When the re-audit marks, the offer comes back up.
fn round_after_audit() -> LabScenario {
    LabScenario {
        name: "round_after_audit",
        why: "a round on a finished arc takes the offer down and seats the audit; the re-audit's mark brings it up",
        files: ten_lines(),
        surfaces: whole_tree(&["true"]),
        acts: vec![
            Act::Arc("rb"),
            Act::Round {
                arc: "rb",
                subject: "b edits g",
                edits: vec![("g.txt", Edit::Write("g by b\n".to_string()))],
            },
            Act::Finish("rb"),
            Act::Expect(Probe::stage("rb", "audited")),
            Act::Round {
                arc: "rb",
                subject: "b edits g again",
                edits: vec![("g.txt", Edit::Write("g by b, twice\n".to_string()))],
            },
            Act::Expect(Probe::stage("rb", "audit-stale")),
            Act::Expect(Probe::reaudit("rb")),
            Act::Stop("rb"),
            Act::MarkAudited("rb"),
            Act::Expect(Probe::stage("rb", "audited")),
        ],
    }
}

/// A stale audit with no card to seat it on waits, and the bind that brings a
/// card is the wake that seats it. The round comes while the arc is unbound,
/// so nothing reopens it; binding the session again does.
fn stale_waits_for_a_card() -> LabScenario {
    LabScenario {
        name: "stale_waits_for_a_card",
        why: "a stale audit with no card waits; the bind seats it",
        files: ten_lines(),
        surfaces: whole_tree(&["true"]),
        acts: vec![
            Act::Arc("rb"),
            Act::Round {
                arc: "rb",
                subject: "b edits g",
                edits: vec![("g.txt", Edit::Write("g by b\n".to_string()))],
            },
            Act::Finish("rb"),
            Act::Unbind("rb"),
            Act::Round {
                arc: "rb",
                subject: "b edits g again",
                edits: vec![("g.txt", Edit::Write("g by b, twice\n".to_string()))],
            },
            Act::Expect(Probe::stage("rb", "audit-stale")),
            Act::Expect(Probe::absent(Probe::reaudit("rb"), 10)),
            Act::Rebind("rb"),
            Act::Expect(Probe::reaudit("rb")),
            Act::Stop("rb"),
        ],
    }
}

/// The join follows readiness, and the hand door is explicit. A finished arc
/// goes stale on a round while no card holds it, so nothing re-audits it:
/// the bare `tugtool arc join` refuses it and names why and the door, and
/// `--unaudited` lands it.
fn hand_joins_a_stale_arc() -> LabScenario {
    LabScenario {
        name: "hand_joins_a_stale_arc",
        why: "tugtool arc join refuses an audit-stale arc; --unaudited lands it",
        files: ten_lines(),
        surfaces: whole_tree(&["true"]),
        acts: vec![
            Act::Arc("rb"),
            Act::Round {
                arc: "rb",
                subject: "b edits g",
                edits: vec![("g.txt", Edit::Write("g by b\n".to_string()))],
            },
            Act::Finish("rb"),
            Act::Unbind("rb"),
            Act::Round {
                arc: "rb",
                subject: "b edits g again",
                edits: vec![("g.txt", Edit::Write("g by b, twice\n".to_string()))],
            },
            Act::Expect(Probe::stage("rb", "audit-stale")),
            Act::LandRefused {
                arc: "rb",
                says: "a round landed on arc 'rb' after its audit",
            },
            Act::Expect(Probe::stage("rb", "audit-stale")),
            Act::LandUnaudited("rb"),
            Act::Expect(Probe::base_log("lab lands rb")),
            Act::Expect(Probe::arc_log("rb", "joined")),
        ],
    }
}

/// The quiet re-stamp's verify, wedged: a check that sleeps far past the lab
/// project's horizon, with a duration no other process carries so the probe
/// that waits for it finds this one.
const HUNG_CHECK: &str = "sleep 917";

/// A Re-audit press while the quiet re-stamp holds the arc refuses, naming
/// the job; at the job's horizon the wedged verify is killed and the audit
/// is seated on its card instead.
fn press_during_restamp_refuses() -> LabScenario {
    LabScenario {
        name: "press_during_restamp_refuses",
        why: "Re-audit is refused while the quiet re-stamp runs; its horizon seats the audit",
        files: ten_lines(),
        surfaces: whole_tree(&[HUNG_CHECK]),
        acts: vec![
            Act::Arc("rb"),
            Act::Round {
                arc: "rb",
                subject: "b edits g",
                edits: vec![("g.txt", Edit::Write("g by b\n".to_string()))],
            },
            Act::Finish("rb"),
            Act::BaseCommit {
                subject: "main edits line one",
                edits: vec![("f.txt", Edit::Write(edit(&lines(10), 1, "main one")))],
            },
            Act::Expect(Probe::process(HUNG_CHECK)),
            Act::ReauditRefused {
                arc: "rb",
                says: "already re-auditing",
            },
            Act::Expect(Probe::reaudit("rb")),
            Act::Stop("rb"),
        ],
    }
}

/// A stale audit on an arc whose worktree holds scratch bytes waits: no
/// replay, no seat. Once the tree is clean, the next base move re-stamps it.
fn dirty_worktree_waits() -> LabScenario {
    LabScenario {
        name: "dirty_worktree_waits",
        why: "a base move under a finished arc with a dirty worktree waits; clean, the next move re-stamps",
        files: ten_lines(),
        surfaces: whole_tree(&["true"]),
        acts: vec![
            Act::Arc("rb"),
            Act::Round {
                arc: "rb",
                subject: "b edits g",
                edits: vec![("g.txt", Edit::Write("g by b\n".to_string()))],
            },
            Act::Finish("rb"),
            Act::Dirty {
                arc: "rb",
                path: "scratch.txt",
            },
            Act::BaseCommit {
                subject: "main edits line one",
                edits: vec![("f.txt", Edit::Write(edit(&lines(10), 1, "main one")))],
            },
            Act::Expect(Probe::absent(Probe::arc_log_marker("rb", "replayed"), 10)),
            Act::Expect(Probe::absent(Probe::reaudit("rb"), 1)),
            Act::Clean {
                arc: "rb",
                path: "scratch.txt",
            },
            Act::BaseCommit {
                subject: "main edits line two",
                edits: vec![(
                    "f.txt",
                    Edit::Write(edit(&edit(&lines(10), 1, "main one"), 2, "main two")),
                )],
            },
            Act::Expect(Probe::arc_log_marker("rb", "replayed")),
            Act::Expect(Probe::stage("rb", "audited")),
        ],
    }
}

/// A quiet re-stamp whose verify hangs ends at its horizon: the check is
/// killed and the audit is seated with the reason, so the arc never waits on
/// a job that will not end.
fn hung_verify_ends_at_deadline() -> LabScenario {
    LabScenario {
        name: "hung_verify_ends_at_deadline",
        why: "a wedged quiet verify is killed at its horizon and the audit is seated",
        files: ten_lines(),
        surfaces: whole_tree(&[HUNG_CHECK]),
        acts: vec![
            Act::Arc("rb"),
            Act::Round {
                arc: "rb",
                subject: "b edits g",
                edits: vec![("g.txt", Edit::Write("g by b\n".to_string()))],
            },
            Act::Finish("rb"),
            Act::BaseCommit {
                subject: "main edits line one",
                edits: vec![("f.txt", Edit::Write(edit(&lines(10), 1, "main one")))],
            },
            Act::Expect(Probe::process(HUNG_CHECK)),
            Act::Expect(Probe::reaudit("rb")),
            Act::Expect(Probe::absent(Probe::process(HUNG_CHECK), 2)),
            Act::Stop("rb"),
        ],
    }
}

/// The sentence a join pressed under a live wheel is refused with.
const FINISHING: &str = "is finishing its audit; the join opens when the arc is done";

/// A join pressed between the audit's mark and `arc-done` is refused
/// with the sentence that says the arc is finishing, and the same press is
/// admitted once the runner has written `arc-done`. The mark is current the
/// whole time, so nothing but the live wheel holds the join.
fn join_waits_for_done() -> LabScenario {
    LabScenario {
        name: "join_waits_for_done",
        why: "a join pressed between the audited mark and arc-done is refused; after arc-done it lands",
        files: ten_lines(),
        surfaces: whole_tree(&["true"]),
        acts: vec![
            Act::Arc("rb"),
            Act::Round {
                arc: "rb",
                subject: "b edits g",
                edits: vec![("g.txt", Edit::Write("g by b\n".to_string()))],
            },
            Act::Audit("rb"),
            Act::LandRefused {
                arc: "rb",
                says: FINISHING,
            },
            Act::Say {
                arc: "rb",
                text: "Reply with the single word pong and do nothing else.",
            },
            Act::Expect(Probe::arc_log_marker("rb", "arc-done")),
            Act::Land("rb"),
            Act::Expect(Probe::base_log("lab lands rb")),
            Act::Expect(Probe::arc_log("rb", "joined")),
            Act::Expect(Probe::absent(Probe::after("rb", "joined", "created"), 10)),
        ],
    }
}

/// A runner tick during a join dispatches nothing. The arc's
/// card is handed a turn and the join is pressed while it runs, so the
/// turn's end wakes the runner over an arc being torn down; a second turn
/// after the join is the card's next wake. Neither writes a line past
/// `joined`, so the record is never restarted.
fn tick_during_join() -> LabScenario {
    LabScenario {
        name: "tick_during_join",
        why: "a turn ends while the arc joins; the runner writes nothing past joined",
        files: ten_lines(),
        surfaces: whole_tree(&["true"]),
        acts: vec![
            Act::Arc("rb"),
            Act::Round {
                arc: "rb",
                subject: "b edits g",
                edits: vec![("g.txt", Edit::Write("g by b\n".to_string()))],
            },
            Act::Audit("rb"),
            Act::Say {
                arc: "rb",
                text: "Reply with the single word ping and do nothing else.",
            },
            Act::Expect(Probe::arc_log_marker("rb", "arc-done")),
            Act::Say {
                arc: "rb",
                text: "Reply with a short paragraph about git merges, then stop.",
            },
            Act::Land("rb"),
            Act::Expect(Probe::arc_log("rb", "joined")),
            Act::Expect(Probe::transcript(
                "rb",
                "[arc-lab] Reply with a short paragraph",
            )),
            Act::Say {
                arc: "rb",
                text: "Reply with the single word pong and do nothing else.",
            },
            Act::Expect(Probe::transcript(
                "rb",
                "[arc-lab] Reply with the single word pong",
            )),
            Act::Expect(Probe::absent(Probe::after("rb", "joined", "created"), 15)),
            Act::Expect(Probe::absent(Probe::after("rb", "joined", "arc-"), 1)),
        ],
    }
}

/// A stale-audit wake during a join reopens nothing. The join's own
/// squash moves the base under two finished arcs: the sibling `ra`, which
/// base motion replays and re-stamps — the proof the wake ran — and `rb`,
/// the arc being joined, whose audit the moved base also stales. Under the
/// join that wake leaves `rb` alone: no re-audit is seated and no line is
/// written past `joined`.
fn stale_wake_during_join() -> LabScenario {
    LabScenario {
        name: "stale_wake_during_join",
        why: "the join's base move wakes base motion; the joining arc is not reopened",
        files: ten_lines(),
        surfaces: whole_tree(&["true"]),
        acts: vec![
            Act::Arc("ra"),
            Act::Arc("rb"),
            Act::Round {
                arc: "ra",
                subject: "a edits f",
                edits: vec![("f.txt", Edit::Write(edit(&lines(10), 1, "a one")))],
            },
            Act::Round {
                arc: "rb",
                subject: "b edits g",
                edits: vec![("g.txt", Edit::Write("g by b\n".to_string()))],
            },
            Act::Finish("ra"),
            Act::Finish("rb"),
            Act::Land("rb"),
            Act::Expect(Probe::base_log("lab lands rb")),
            Act::Expect(Probe::arc_log_marker("ra", "replayed")),
            Act::Expect(Probe::stage("ra", "audited")),
            Act::Expect(Probe::absent(Probe::reaudit("rb"), 10)),
            Act::Expect(Probe::absent(Probe::after("rb", "joined", "arc-"), 1)),
            Act::Expect(Probe::absent(Probe::after("rb", "joined", "created"), 1)),
        ],
    }
}

/// The rows of the shared table the buckaroo-shaped scenario's arcs edit.
fn table() -> String {
    lines(12)
}

/// One arc's round on the shared table: row `row` rewritten.
fn table_row(row: usize, text: &str) -> Vec<(&'static str, Edit)> {
    vec![("table.txt", Edit::Write(edit(&table(), row, text)))]
}

/// buckaroo's day, on a lab project: four arcs edit one shared table, three
/// of them finish, and they are joined in turn. It pins what that day broke.
///
/// - **No mark vouches for an unchecked base.** The base rewrites the
///   fourth arc's row; that arc cannot replay, and its `audited` mark is
///   refused, because its head does not contain the base it would vouch
///   for. Each finished sibling reads `audit-stale` the moment a join
///   moves the base under it.
/// - **No worktree moves under a live turn.** The second arc's session is
///   mid-turn when the first lands, and its worktree is not replayed until
///   the turn ends.
/// - **Only the head of the line re-audits.** After the first join the
///   second arc is the head and re-audits; the third waits behind it, and
///   re-audits only once the second has joined.
/// - **A conflicting join is refused by name.** The fourth arc's join is
///   refused as a conflict naming the table, and the base does not move.
fn four_joined_in_turn() -> LabScenario {
    let finished_then =
        |arc: &'static str, marker: &'static str| Probe::after(arc, "arc-done", marker);
    LabScenario {
        name: "four_joined_in_turn",
        why: "four arcs on one table joined in turn: one re-audit per join, none under a turn, a conflict refused",
        files: vec![("table.txt", table())],
        surfaces: vec![Surface {
            name: "lab",
            paths: &["docs/", "table.txt"],
            check: &["true"],
        }],
        acts: vec![
            Act::Arc("r1"),
            Act::Arc("r2"),
            Act::Arc("r3"),
            Act::Arc("r4"),
            Act::Round {
                arc: "r1",
                subject: "r1 fills row two of the table",
                edits: table_row(2, "row two by r1"),
            },
            Act::Round {
                arc: "r2",
                subject: "r2 fills row five of the table",
                edits: table_row(5, "row five by r2"),
            },
            Act::Round {
                arc: "r3",
                subject: "r3 fills row eight of the table",
                edits: table_row(8, "row eight by r3"),
            },
            Act::Round {
                arc: "r4",
                subject: "r4 fills row eleven of the table",
                edits: table_row(11, "row eleven by r4"),
            },
            // The base rewrites r4's row, with no crossing settled first. The
            // other three replay onto it cleanly; r4 cannot, and a mark on it
            // would vouch for a base its checks never saw.
            Act::BaseCommit {
                subject: "the base rewrites row eleven",
                edits: table_row(11, "row eleven by the base"),
            },
            Act::Expect(Probe::arc_log_marker("r1", "replayed")),
            Act::Expect(Probe::arc_log_marker("r2", "replayed")),
            Act::Expect(Probe::arc_log_marker("r3", "replayed")),
            Act::MarkRefused {
                arc: "r4",
                says: "does not contain the base tip",
            },
            Act::Finish("r1"),
            Act::Finish("r2"),
            Act::Finish("r3"),
            Act::Expect(Probe::stage("r3", "audited")),
            // r2 is handed a turn and r1 lands under it: the base moves while
            // r2's session is working, and nothing replays r2 until it ends.
            Act::Say {
                arc: "r2",
                text: "Write three paragraphs about how git records a merge, then stop.",
            },
            Act::Land("r1"),
            Act::Expect(Probe::base_log("lab lands r1")),
            Act::Expect(Probe::stage("r3", "audit-stale")),
            Act::Expect(Probe::absent(finished_then("r2", "replayed"), 5)),
            Act::Expect(Probe::transcript("r2", "[arc-lab] Write three paragraphs")),
            // r2 heads the line: once its turn ends it re-audits with no
            // turn spent, and r3 waits behind it, untouched.
            Act::Expect(finished_then("r2", "replayed")),
            Act::Expect(Probe::stage("r2", "audited")),
            Act::Expect(Probe::absent(finished_then("r3", "replayed"), 10)),
            Act::Land("r2"),
            Act::Expect(Probe::base_log("lab lands r2")),
            Act::Expect(finished_then("r3", "replayed")),
            Act::Expect(Probe::stage("r3", "audited")),
            Act::Land("r3"),
            Act::Expect(Probe::base_log("lab lands r3")),
            Act::LandConflicted {
                arc: "r4",
                path: "table.txt",
            },
            Act::Expect(Probe::absent(Probe::base_log("lab lands r4"), 1)),
        ],
    }
}

/// Every scenario, in the order `--list` prints them.
pub fn scenarios() -> Vec<LabScenario> {
    vec![
        smoke(),
        clean_crossing(),
        disjoint(),
        conflict_settles(),
        land_first(),
        say_smoke(),
        scenario_zero(),
        crossing_declines(),
        three_arcs_compose(),
        round_mid_settle(),
        join_during_settle(),
        base_moves_twice(),
        discard_mid_crossing(),
        notice_mid_turn(),
        modelled_crossing(),
        restamp_quiet(),
        restamp_recalls_crossing(),
        seat_on_unknown_conflict(),
        seat_on_red_fit(),
        round_after_audit(),
        stale_waits_for_a_card(),
        hand_joins_a_stale_arc(),
        press_during_restamp_refuses(),
        dirty_worktree_waits(),
        hung_verify_ends_at_deadline(),
        join_waits_for_done(),
        tick_during_join(),
        stale_wake_during_join(),
        four_joined_in_turn(),
    ]
}

/// The scenario named `name`, if there is one.
pub fn find(name: &str) -> Option<LabScenario> {
    scenarios().into_iter().find(|s| s.name == name)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn scenario_names_are_unique_and_each_has_an_expectation() {
        let all = scenarios();
        let mut names: Vec<&str> = all.iter().map(|s| s.name).collect();
        names.sort_unstable();
        names.dedup();
        assert_eq!(names.len(), all.len(), "a name repeats");
        for scenario in &all {
            assert!(
                scenario.acts.iter().any(|a| matches!(a, Act::Expect(_))),
                "{} expects nothing",
                scenario.name
            );
            assert!(!scenario.why.is_empty(), "{} says no why", scenario.name);
        }
    }

    #[test]
    fn find_answers_by_name_and_shrugs_at_a_stranger() {
        assert_eq!(find("smoke").map(|s| s.name), Some("smoke"));
        assert!(find("no-such-scenario").is_none());
    }

    /// Every arc an act names was cut by an earlier act, so a scenario cannot
    /// speak to or round on an arc it never made.
    #[test]
    fn every_arc_an_act_names_was_cut_first() {
        for scenario in scenarios() {
            let mut cut: Vec<&str> = Vec::new();
            for act in &scenario.acts {
                match act {
                    Act::Arc(name) => cut.push(name),
                    Act::Round { arc, .. }
                    | Act::Say { arc, .. }
                    | Act::LandRefused { arc, .. }
                    | Act::LandConflicted { arc, .. }
                    | Act::MarkRefused { arc, .. }
                    | Act::Dirty { arc, .. }
                    | Act::Clean { arc, .. }
                    | Act::ReauditRefused { arc, .. } => {
                        assert!(cut.contains(arc), "{}: {arc} not cut", scenario.name)
                    }
                    Act::Land(arc)
                    | Act::LandUnaudited(arc)
                    | Act::Finish(arc)
                    | Act::Audit(arc)
                    | Act::MarkAudited(arc)
                    | Act::Stop(arc)
                    | Act::Unbind(arc)
                    | Act::Rebind(arc) => {
                        assert!(cut.contains(arc), "{}: {arc} not cut", scenario.name)
                    }
                    Act::Discard(arc) => {
                        assert!(cut.contains(arc), "{}: {arc} not cut", scenario.name);
                        // A discarded arc is gone: a later act must cut one of
                        // the same name afresh before it can be named again.
                        cut.retain(|a| a != arc);
                    }
                    Act::BaseCommit { .. } | Act::Expect(_) => {}
                }
            }
        }
    }
}
