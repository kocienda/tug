<!-- tug-brief: eba02fbb -->
# Spikes and Checklists on a Cycle

**Purpose:** A cycle holds one kind of work, an arc written up as a brief first. Two kinds of work have no place on it: a test run to settle a question, and a list of small things to do. Give both a record and a place on the Cycles & Arcs map.

---

## Purpose {#purpose}

The user asked for this in these words: "We need a way to incorporate a collection of work within the cycles & arcs framework that accommodates *spikes* as targeted testing to help make decisions, and *checklists* as a tracked collection of ordered or unordered items which can be addressed outside the more formal and rigorous bounds of briefs and arcs (this could even be turned into a bug tracker of sorts). We need to display these different constructs *in the cycles and arcs* map so a project communicates all these items and relationships in a clear fashion."

The design was explored in the Work Kinds mockup, `tugdeck/src/mockups/mockup-work-kinds.tsx`, whose rules are in `tugdeck/src/mockups/mockup-work-kinds-model.ts`. The user compared its three placements and chose one. This brief says what is built from it.

---

## Evidence {#evidence}

**[F01] Tug has a thin spike already, and it holds nothing.** `tugrust/crates/tugarc-core/src/spike.rs` reads an entry as a spike when its brief's Exit does. It is open, closed, dropped or unchecked, read from a TOML file the project declares under `[tugtool.spikes]`, or from `brief settle`. It keeps no question, no options, no findings and no answer. It reaches `cycle show` and `work open`, and the deck has no drawing of it. **(verified)**

**[F02] One recorded brief on this machine is such a spike, and no project declares a reader.** Of every brief record in the store, one has a spike for its Exit: `briefs/material-patterns-brief.md` in the project liven, carried by entry 2 of its cycle Material patterns, `bd3e52cb`, unsettled. No checkout under the source directory has a live `[tugtool.spikes]` table; Tug's own is a comment. Other users' machines were not and cannot be read. **(verified)**

**[F03] A gate blocks nothing today.** `tuglaws/cycles.md` says "A gate is a note": "after you approve the spike" is free text shown with an entry. It rejected gates as states that hold an entry back mechanically. **(verified)**

**[F04] An entry must have a brief, save a stub.** The writer refuses any other, `cycle check` reports it, and entry state is derived from the arc log and stubs alone (`entry_states_with` in `tugrust/crates/tugarc-core/src/cycle.rs`). **(verified)**

**[F05] Entry states are derived and never stored**, save a drop made by hand. "Nothing undrops" is law, and the user rejected an undrop verb on 2026-11-29. **(verified)**

**[F06] A wait on a dropped entry is not met** by today's law. The mockup's model says a wait is met when what it names is finished *or dropped*. The two disagree. **(verified)**

**[F07] The mockup's Ask Again puts back an arc its answer had dropped.** That is an undrop, which [F05]'s law forbids. **(verified)**

**[F08] Records are shared by binaries of different ages.** A record takes a newer version only when it first holds what that version added, and an older binary then refuses to save it (`tugrust/crates/tugarc-core/src/record_version.rs`). The newest is version 2. **(verified)**

**[F09] The product's own map code draws the new marks.** The mockup lays out and wires its map with `layoutCycleMap`, `cycleMapGeometry` and `drawCycleMapWires`; only the two mark faces are its own. The shelves stubs stand on are already in `tugdeck/src/components/tugways/cycle-surface/cycle-map-layout.ts`. **(verified)**

**[F10] A record write reaches the deck through a file watch.** `tugrust/crates/tugcast/src/feeds/cycle_watch.rs` watches the store and wakes on a cycle record, a brief record or an arc log. A record of a new kind is not among them. **(verified)**

---

## Decisions {#decisions}

### The words

**[B01] A spike is a test made to answer one question, and it means nothing else.** It is tried by a mockup or by a code test. The design cards that used to be called spikes are mockups, renamed on 2026-12-25, so a mockup is one way to run a spike.

**[B02] A checklist is a set of small things to do, none of them worth a brief.** It is ordered or in any order. In an ordered list only the first open item can be checked.

### The records

**[B03] A spike and a checklist are records of their own, each with a fixed id, in the app's store beside sketches and briefs.** An entry on a cycle links one by id, as it links a brief. A record of its own is what lets a question or a list belong to the project and to no cycle, and be put on a cycle later without changing its name. They have the same verbs as the other nouns, `record`, `show`, `find` and `list`, plus the few each needs.

**[B04] A spike record holds a question, what was tried, its options, its effect and its answer.** What was tried is `mockup` or `code`, a name, and optionally the file, commit or session where it is. Each option has a label, what was found about it, and the entries that answer would make pointless. Options can be added as findings come in, so a spike may open with none. It is finished when an option is chosen.

**[B05] A checklist record holds its items, whether they are in order, and whether it is standing.** An item is open, done, dropped or made a sketch, and an item that is not open can be put back. Items are numbered when added and never renumbered. A standing list belongs to a project, takes items for as long as it lives, and never finishes; it cannot be put on a cycle. Any other list is finished when it has items and every one is settled.

**[B06] One number sequence holds every kind.** `7` names one thing on a cycle whatever it is, and a wait is a number whatever it waits on. The entry carries its kind, so no reader guesses it from what is missing.

**[B07] A spike or a checklist entry has no brief.** The rule in [F04] becomes: an entry has exactly one of a brief, a stub's promised work, a spike or a checklist. It still names a sketch on its cycle, so the chain back to where the work came from stays whole. An arc cannot be opened on, queued for or attached to one, and the refusal says what the entry is.

**[B08] A cycle that first holds one of the new entries takes record version 3.** An older binary would read an entry with no brief as a broken one, so it must refuse to save the record, by the rule in [F08]. A cycle with neither is written as before.

### How they hold work

**[B09] A spike blocks or informs, and the user can switch it.** One that blocks is a wait like any other: what waits on it waits until it is answered. One that informs holds nothing: a wait on it gives way to the spike's own waits, so the order behind it still counts. The words on every surface are **Blocks** and **Informs**. This replaces the rejection in [F03]: a gate that is a question can now hold work back, because the record can say when it is met. A free-text note stays, and still blocks nothing.

**[B10] An answer suggests drops and never makes them.** Choosing an option that names entries offers **Drop** or **Keep** for each one still droppable, and Keep is remembered so the offer is not repeated. Drop is the cycle's ordinary drop.

**[B11] Ask Again reopens the question and does not undrop.** The spike is open again and what it blocks waits again. An entry already dropped stays dropped, and the opened spike says so. This departs from the mockup in [F07], because the law it broke is the user's own ruling.

**[B12] A dropped spike or checklist meets the waits on it; a dropped arc still does not.** An arc that was dropped leaves behind work that will not exist, so what waited on it needs the user's eye, as today. A question given up or a list set aside holds nothing back. This settles [F06] and leaves the existing rule for arcs unchanged.

**[B13] An item can be checked while its list is still waiting.** The wait says when the list is expected, and doing one of its items early breaks nothing.

**[B14] An item too big for a list becomes a sketch.** The press opens a new Session card with the item's words in its composer, unsent, as Brief does for a stub. The item is settled when a sketch is recorded for it, and then it names that sketch. This is the way from a list into the chain.

### Counting and finishing

**[B15] Only arcs count as landed; everything else is counted beside them.** A cycle reads `2/5 landed · 1 open question · 3/7 checked · 1 stub`, with each part left out when there is none of it. A count is never shown without what stands beside it, by the rule stubs already have. The narrow forms, the cycle atom and the Session card's status cell, keep the landed fraction and say the rest in their tooltip.

**[B16] An open spike or an unfinished checklist holds its cycle open, whether it blocks or informs.** An unanswered question is work not settled. The user who no longer wants the answer drops it.

**[B17] Standing is derived, as it is for arcs.** Finished, waiting and ready are read from the two records each time and never stored on the cycle. A finished spike says **Answered** and a finished list says **All settled**, where an arc says Landed.

### The map

**[B18] Gates in the graph.** Chosen by the user. A spike or a checklist is in the graph while something waits on it, wired as any entry is. One that nothing waits on stands on a shelf under the graph, apart from the shelves of stubs. So where a mark stands says whether it holds work up, and a cycle with many small lists stays readable. An informing spike is waited on by nothing and is on the shelf. A finished one that was waited on keeps its place in the graph, as a landed arc does, so the map does not move when a question is answered.

**[B19] An arc keeps its disc, a spike is a diamond, and a checklist is a square that fills from the bottom as its items are settled.** All wear the map's own badges and the entry's number. The marks and sizes are the mockup's, at the full and the compact size.

**[B20] A mark opens where an arc opens, and is worked there.** An opened spike shows its question, what was tried, each option with its finding, Choose, Blocks or Informs, and any suggested drops. An opened checklist shows its items with their checkboxes, a field to add one, and its order. They open on the shade, the sidebar card and the full-size card alike, through the one opening arcs already use.

**[B21] A project's own questions and lists stand on the Cycles & Arcs card, under its cycles.** These are open spikes on no cycle, and lists on no cycle, the standing ones among them. That is where a project's bug list lives. They open to the same bodies as on a map.

### Who writes

**[B22] A press and a verb make the same write, in `tugarc-core`.** The deck asks the server, the server changes the record, and the redraw comes from the feed. The file watch in [F10] learns the two new records. Nothing polls.

**[B23] A session records questions, findings and items; the user answers and drops.** A session may check an item whose work it has done and seen working. It chooses an answer, switches Blocks and Informs, or drops something only when the user says so. The prompt files say this, and say that a gate which is a question is recorded as a spike rather than as a note.

**[B24] The keeper and a stated run leave spikes and checklists alone.** A `tugarcs` fence lists arcs and replaces only arcs, so restating a run never removes an entry of another kind, and never clears a wait an arc has on one. The keeper adds, moves and drops neither.

### What it replaces

**[B25] The spike of [F01] goes, and what it held carries over.** An entry whose brief's Exit is a spike becomes a spike entry on the same number, with the same waits, sketches and note. Its question is the brief's title, it was tried by a mockup, it blocks, and the record keeps the brief as the paper it was written on. A brief settled done or replaced, or a spike its reader finds closed, carries over as answered; one settled wontfix as dropped. The conversion happens once and is safe to run twice.

**[B26] A brief may still have a spike for its Exit, and recording it makes the spike.** The Exit's words stay "a design spike" and gain "a code spike". `brief record` on one makes the spike record and its entry instead of a brief entry that can never run.

**[B27] `[tugtool.spikes]` is retired without breaking a project that has it.** Its last use is the conversion. After that the table is read and ignored, and `tugtool arc config` says so. Refusing to load, as two older retired tables do, would stop a project's work over a setting whose job is gone.

**[B28] `tugtool work open` lists open spikes and unfinished checklists, each with its waits.** An open spike says whether it blocks, a list says how many items are left, and an unwaited one is listed too. The doubt about a spike nothing checked goes with the reader.

---

## Open Questions {#open-questions}

None that would change what is built. How the two marks read on a real, crowded cycle can only be judged in the app, and the user's look at the built surface settles it.

---

## Non-goals {#non-goals}

- **A bug tracker.** No priorities, owners, labels, due dates, comments or import. A standing list covers the basics, and using one will show what a tracker needs.
- **All in the graph, and Hung from arcs.** The two placements the user did not choose. The first draws marks nothing waits on into the graph. The second says what an item hangs from and hides that it holds work up.
- **An undrop.** Rejected by the user before, and not reopened by [B11].
- **An answer that drops work by itself.** The user ruled that an answer only suggests.
- **Running a spike.** Tug records what was tried and what was found. It does not start a mockup, a test or a session for one.
- **Checklists inside an arc.** An arc's steps are its own ledger and stay so.
- **Deleting the Work Kinds mockup.** It stays until the user has seen the built surfaces and confirmed them.

---

## Exit {#exit}

**An arc**, `spikes-and-checklists`. The pieces share their findings and records, and none waits on a gate the user holds, so it is one arc. A first shape for its steps, in the order they must land:

1. The two records in the store, with their rules as pure functions: finished, checkable, and what a wait on each means.
2. Entries of the new kinds on a cycle: kind, version 3, derived standing, counts, finishing, and the refusals for arcs.
3. The `tugtool spike` and `tugtool checklist` verbs, and `cycle show`, `cycle check` and `work open` reading them.
4. The old spike converted and removed, `brief record` making a spike from an Exit, and `[tugtool.spikes]` retired.
5. The feed: the new entries and the project's own records on the wire, the watch, and the writes a press asks for.
6. The map: the two marks at both sizes, gates in the graph, and the shelf.
7. The opened spike and the opened checklist on all three surfaces, with their presses.
8. The project's own questions and lists on the Cycles & Arcs card.
9. The counts on every surface that names a cycle.
10. The keeper and the stated run held to arcs, the prompt files and skills, and `tuglaws/cycles.md` with its reversals written in: "A gate is a note", "A stub is the one entry with no brief", and the reader of the old spike.
