<!-- tug-brief: 0664724a -->
# A joined arc reads as joined on its cycle

**Purpose:** A cycle entry reads "dropped" though its arc's work is on main, because a stage was dispatched after the join and the discard of what that left behind overwrote the join in the cycle's reading of the arc log.

---

## Purpose {#purpose}

In the Liven project, cycle 04225e2f ("Script and shot list") reads "0/1 landed, closed". Its one entry names the arc `liven-script-refinements`, whose join commit 559bc7e7 is on main. The user asked a session what was still open and had to find by hand that this entry's "dropped" was false. A cycle's count of landed work must agree with what landed.

---

## Evidence {#evidence}

**[F01] The arc log holds a join, then a dispatch, then a discard, in one generation.** Liven's arc log (`~/Library/Application Support/Tug/projects/-Users-kocienda-Mounts-u-src-liven/arc-log.md`, lines 5858 to 5864) reads:

```
2026-12-03T17:17:48.503Z  liven-script-refinements  559bc7e7  joined via card
2026-12-03T17:17:48.809Z  liven-script-refinements  created
2026-12-03T17:17:48.907Z  liven-script-refinements  arc-owner  release-main
2026-12-03T17:17:48.907Z  liven-script-refinements  arc-dispatch  audit
2026-12-03T17:17:49.157Z  liven-script-refinements  arc-stage  audit 1ac2c4c9-419a-4779-bddd-c6178be877c5 opus
2026-12-03T17:28:26.697Z  liven-script-refinements  discarded  via card
```

No `arc-start` follows the join, so every line belongs to the generation that started at 2026-12-03T16:05:19.189Z, the one the cycle entry links. **(verified)**

**[F02] The cycle's reader lets the last terminal line win.** `link_ending` in `tugrust/crates/tugarc-core/src/cycle.rs` walks a name's lines and, on every line `is_terminal` accepts, sets the generation's ending to that line's status. The discard at 17:28 therefore replaces the join at 17:17, `link_status` answers `Discarded`, and `entry_states` reads the entry as `Dropped`. **(verified, by reading the code against the log)**

**[F03] Two readers of one log disagree.** `tugtool arc show liven-script-refinements` prints `Status: joined` and the join commit, while `tugtool cycle show 04225e2f` prints `dropped` for the same generation. **(verified)**

**[F04] A stage was dispatched 300 ms after the join.** The `created` and `arc-dispatch audit` lines follow the join with no `arc-start` between. The dispatch is written by `report_append(.., "arc-dispatch", ..)` in `tugrust/crates/tugcast/src/feeds/arc_runner.rs`. That the wheel raced the card's join, seating audit again because the arc had changed since its audit, is an inference from the timing; reading the runner's dispatch path against `arc_has_ended` (`tugrust/crates/tugarc-core/src/log.rs`) would confirm where the guard is missing.

**[F05] The user discarded what the dispatch left.** The `discarded via card` line ten minutes later is the user clearing an arc that reappeared after its join. The discard was the right gesture for what the card showed; the record punished it.

---

## Decisions {#decisions}

**[B01] Within one generation, a join stands against any later terminal line.** Once a generation has joined, only an `undone` line that reverses the join changes how it reads. A later `discarded` or `released` line in the same generation discards a leftover, never the landed work, because the work is on the base. This is a change to `link_ending` alone, and it makes the cycle agree with `arc show`.

**[B02] No stage is dispatched for a generation that has ended.** The runner checks the arc log before it seats a stage, and a name whose newest generation ended is not dispatched, re-created or given an owner. The check reads the log through the one implementation that already answers "has this ended" ([F04]), so there is no second reconstruction of the log's grammar.

**[B03] Both fixes land, since each covers a case the other does not.** [B01] repairs every log already written this way, Liven's included, with no migration. [B02] stops new ones, and stops the user being shown a landed arc as live.

**[B04] The Liven lines are the fixture.** The unit test for [B01] uses the six lines of [F01] verbatim and asserts the entry reads joined and the cycle reads 1/1 landed.

---

## Open Questions {#open-questions}

- What re-created the arc after its join: the wheel's own "changed since its audit" check, or a card event that arrived late. The arc settles it by reading the dispatch path; [B02] holds whichever it is.

---

## Non-goals {#non-goals}

- **Rewriting Liven's arc log.** The reader is fixed, so the log needs no edit, and a log is never edited by hand.
- **A new arc-log line kind for "leftover removed".** The existing lines say enough once the reader stops letting the last one win.

---

## Exit {#exit}

**An arc.** First the reader: `link_ending` keeps a join, with the fixture of [B04] and a test that an undone join followed by a discard still reads dropped. Then the runner's guard of [B02], with a test that a dispatch asked for after a terminal line writes nothing to the log. The Rust fast lane is the check.
