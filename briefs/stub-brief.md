<!-- tug-brief: 030f0f4d -->
# Stubs: a name for work that has no brief yet

**Purpose:** A cycle holds pieces of work that are past a sketch and not yet a brief, and Tug has no noun for one. It calls them "unbriefed entries" and counts them as "2 to brief", which is confusing to read and awkward to say. They become **stubs**, everywhere.

---

## Purpose {#purpose}

The user, looking at a shelf on the Standalone slim framework cycle headed `After the move · 2 to brief · any order`: "We need a better name for *unbriefed briefs* on cycles. The *to brief* label is too confusing. We need a good name so we have a good way to talk about these work items which are beyond sketches, but not briefs yet."

*Stub* was proposed, and the user settled it: "yes! good name. we go with *stub*."

---

## Evidence {#evidence}

**[F01] The present words say only what the item lacks.** "Unbriefed" is an adjective and "to brief" an infinitive. Neither can be counted or numbered in a sentence, and "2 to brief" can be misread as "in order to brief". The product itself switches between them and "entries need a brief", "Needs a brief", "No brief yet" and "left to brief". **(verified)**

**[F02] The missing noun was an earlier decision.** `briefs/unbriefed-entry-record-brief.md` [B01] made `unbriefed` a state and coined no noun, because the user had declined "a new term for a piece of a cycle". **(verified)**

**[F03] The words the user reads come from a few places.**

| Where | Now |
|---|---|
| Shelf heading, `cycle-lines.ts` | `<group> · 2 to brief · any order` |
| Count beside a cycle's name, `cycleCountWords` in `cycle-lines.ts` | `3/3 · 14 to brief` |
| Count in words, `session-cycle-shade-model.ts` | `3 of 3 landed, 14 to brief` |
| An entry's line, `cycle-lines.ts` | `Needs a brief` |
| An opened entry, `cycleArcStandsWords` | nothing: `ca31c0d27` removed `No brief yet. Brief it to make it ready.`, because the line above it already said the entry needed a brief |
| A cycle with nothing in hand, `cycleNoArcWords` | `Nothing is ready. 14 entries need a brief; pick any.` |
| A finished cycle's band, `cycleFinishedWords` in `cycle-read.ts` | `… Nothing is running, waiting or left to brief.` |
| `tugtool cycle show` and `cycle list`, `to_brief` in `tugrust/crates/tugtool/src/cycle.rs` | `3/3 landed, 14 to brief` |
| The cycle reference line sent to a model, `cycle-ref-block.ts` | `14 to brief` |

In the deck, `cycle-lines.ts` and `cycle-read.ts` are under `tugdeck/src/components/tugways/cycle-surface/`, the shade model is in `tugdeck/src/components/tugways/cards/`, and `cycle-ref-block.ts` is in `tugdeck/src/lib/`. **(verified)**

**[F04] The same item has a second name in the code: promise.** The record stores it as `promise` on the entry (`Promise` in `tugrust/crates/tugarc-core/src/cycle.rs`: the promising brief's path and id, the text, and who has taken it up). The verb is `tugtool brief promise`, and the wire has `CyclePromiseWire` beside an `unbriefed` state and an `unbriefed` count (`tugrust/crates/tugcast-core/src/types.rs`). **(verified)**

**[F05] The state is derived and the promise is stored.** `EntryState::Unbriefed` is worked out from the record on each read, so its spelling is in no file. The `promise` field is on disk, in records that hold live work: the Native drawing layer cycle alone has four such entries today. **(verified)**

**[F06] The stored field has been renamed once already, and the way to do it is settled.** It was `owed`, with `piece` inside it. Both are read through a serde alias and written back under the new names, with a test for it (`a_record_written_with_owed_is_read_as_a_promise_and_written_back_under_its_own_name`). `brief owe` was retired with no alias. **(verified)**

**[F07] "Stub" is free as a work term.** In `tuglaws/`, `tugplug/` and the cycle code it appears only in the ordinary programming senses (a stub transcript, a stub script) and for a short length of line in the tree diagram. **(verified)**

**[F08] The model is taught the old words.** They are in `tugplug/work-grammar.md`, `tugplug/arc-references.md`, and the brief and cycle skills. The doctrine is in `tuglaws/cycles.md`, `tuglaws/work-grammar.md` and `tuglaws/INDEX.md`. **(verified)**

---

## Decisions {#decisions}

**[B01] A cycle entry that has no brief yet is a *stub*.** It is a named, numbered place for a piece of work, with a line or two in it, waiting to be written up, as an unwritten Wikipedia article is a stub. This reverses the earlier refusal to coin a noun ([F02]): the user has since lived with the adjective and asked for the noun. `tuglaws/cycles.md` says so where it records the earlier choice.

**[B02] It has a place on the ladder: idea → sketch → stub → brief → plan.** A sketch is the shape of a conversation, a stub is one piece of work named and set aside from it, and a brief is that piece written up. Like the sketch, it can be skipped. It is not a sixth kind of record: it is an entry on a cycle, and it keeps its number when it is briefed.

**[B03] You *brief a stub*, and then it is an ordinary entry.** The Brief button, `Briefing…`, `/brief <cycle>/<n>`, `brief take` and `brief record --entry` keep their names, because the act has not changed.

**[B04] The words the user reads become these.**

| Now | Becomes |
|---|---|
| `After the move · 2 to brief · any order` | `After the move · 2 stubs · any order` |
| `3/3 · 14 to brief` | `3/3 · 14 stubs` |
| `3 of 3 landed, 14 to brief` | `3 of 3 landed, 14 stubs` |
| `Needs a brief` | `Stub` |
| `Nothing is ready. 14 entries need a brief; pick any.` | `Nothing is ready. 14 stubs need a brief; pick any.` |
| `Nothing is running, waiting or left to brief.` | `Nothing is running or waiting, and no stubs are left.` |

An opened stub adds no sentence of its own. Its line says `Stub`, and the command and the Brief button under it say how to make it ready. The table first gave it `This is a stub. Brief it to make it ready.`, on the reading that the old sentence was still drawn; it had been removed so the line would not say one thing twice, and this rename keeps that.

One is `1 stub`. Tooltips and accessibility labels follow the same words, and so do `tugtool cycle show`, `cycle list`, `work open` and the cycle reference line.

**[B05] The verb is `tugtool brief stub <brief> "<piece>" … [--group "<group>"]`.** `brief promise` retires with no alias, as `brief owe` did ([F06]). What it does is unchanged.

**[B06] The rename goes all the way down.** Leaving `unbriefed` and `promise` in the code under a product that says "stub" would give one thing three names. The entry state, the wire's state, count and type, the deck's types, selectors and CSS, the spikes that draw it, and the test names all say stub. The deck and tugcast ship together, so the wire changes in one step with no second spelling.

**[B07] The stored field becomes `stub`, and `promise` and `owed` are read for life.** Existing records are read through aliases and written back under the new name, as last time ([F06]). No stub already on a cycle may be lost or change its number, text, group, waits or taken-up mark. A test covers each old spelling.

**[B08] "Promised by" stays, for one thing only.** It labels the row naming the brief a stub came from, and `promised_by` stays in the JSON of `brief take`. A brief promises work, and a stub is the record of it. "Promise" is never the name of the item.

**[B09] The documents change in the same arc.** The files in [F08] take the new word. The ladder in both work grammars gains the rung, and the retired names in `tuglaws/work-grammar.md` gain *unbriefed*, *to brief* and `brief promise`, with the `owed` item there pointing at stub. Release notes for versions already released, landed briefs, and recorded fixtures are history and stay as written.

---

## Non-goals {#non-goals}

- **Any change to how a stub behaves or looks.** The dotted tile, the shelves, the count kept beside the scoped work, and the rule that a stub holds its cycle open all stay.
- **"Promise" as the name.** It was the runner-up. It describes the commitment the first brief made, not the item, and "2 promises" sounds like a debt.
- **A new way to make a stub.** A stub still comes only from a brief that names it. Adding one by hand from a cycle's surface is not part of this.
- **Renaming "stub" in its programming sense.** Test stubs keep their name.

---

## Exit {#exit}

**One arc.** A shape for its steps:

1. The core and the CLI: the entry state, the stored field with its aliases and tests, `brief stub`, and what `cycle show`, `cycle list` and `work open` print.
2. The wire and the deck together: types, state, count, the words in [B04], selectors and CSS, the reference line, spikes and unit tests.
3. The app-test that covers these entries, `tests/app-test/at0965-cycle-unbriefed-entry.test.ts`, renamed and run, with any other app-test that reads the old words.
4. The plugin's prompt files and skills, the laws, and a release note for the next version.

It ends with a search for `unbriefed`, `to brief` and `brief promise` across the tree that finds only the retired-names list, recorded reversals and history.
