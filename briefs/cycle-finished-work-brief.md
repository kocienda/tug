<!-- tug-brief: 1ef62ec7 -->
# Finished cycles on the Cycles & Arcs card

**Purpose:** A cycle whose work is finished disappears from every surface, so it cannot be reviewed, reported on, or built on without typing its id. Give closed cycles a place on the Cycles & Arcs card, and make a cycle something a prompt can name.

---

## Purpose {#purpose}

The user, looking at the card with only its Shelved fold showing:

> We also need a way to show completed arcs, eh? I might want to go back, review past work, generate reports, tack on new work to just-finished work and more. The sidebar card must accommodate this. I think the SHELVED divider shows how we can do this. We need a COMPLETED section. I suppose we also need a DROPPED section maybe as well, eh?

And, asked whether a cycle should be an atom that can be dropped into a prompt: "A cycle atom... YES!"

---

## Evidence {#evidence}

**[F01] A closed cycle is on no surface, by one filter.** `cycle_entries_in` in `tugrust/crates/tugcast/src/feeds/changeset.rs` maps every record through `view_cycle_in` and drops each view whose `closed` is true. `tuglaws/cycles.md` states it as a rule ("A closed cycle is on no surface") and says no surface filters for itself. **(verified)**

**[F02] Closed is derived, never stored, and carries no time.** `cycle_closed` in `tugrust/crates/tugarc-core/src/cycle.rs` reads the record and the arc log on every read: at least one entry, every entry joined or dropped, no pending sketch. Nothing records when a cycle closed. **(verified)** That a close time can be derived as the latest settle among the entries is inference: a join is in the arc log with its time, and whether a dropped entry's drop carries a time on the record was not read.

**[F03] This checkout has 22 closed cycles and nothing shows them.** `tugtool cycle list --all` lists 22, all closed. All have at least one landed entry; one, "Share Turns", is 1 of 2 with the other entry dropped. None is closed with nothing landed. **(verified)**

**[F04] A closed cycle already reopens when work is added.** `tuglaws/cycles.md`: a brief written from a closed cycle's sketch or brief is added to it by the chain's finding rule, which makes the closed rule false; nothing reopens a cycle by hand, and nothing undrops. **(verified, read from the law; not exercised)**

**[F05] Shelved is the pattern to follow.** The card's projection (`tugdeck/src/components/arcs/arcs-projection.ts`) lists shelved cycles apart as `ShelvedCycle` rows (id, name, project, dir, landed text), and `ArcsShelved` in `tugdeck/src/components/arcs/arcs-card.tsx` draws them as a disclosure at the card's foot: folded by default, a count beside its title, absent when empty, one row per cycle. A shelved cycle is open, so it is already in the feed; a closed one is not. **(verified)**

**[F06] The card's cycle ledger already has a whole-cycle reading.** `CycleLedger` (`tugdeck/src/components/tugways/cycle-surface/cycle-ledger.tsx`) takes a `view`, and `cycleViewLines` in `cycle-lines.ts` returns every entry for the All view. An opened arc draws its steps, then Arc, Session and Brief rows, then its verbs (`cycle-arc-line.tsx`). **(verified)**

**[F07] Arc and sketch references are the model for a cycle atom.** A sketch atom reaches the model as `` `@sketch:<id>` `` with a trailing `<!-- tug:sketch-refs -->` block built by `tugdeck/src/lib/sketch-ref-block.ts`, assembled in `build-wire-payload.ts` and `synthesize-user-message.ts`, read back by `tugrust/crates/tugcore/src/session_transcript.rs`, and explained to the model by `tugplug/arc-references.md`. Each line carries a verdict (`here`, `elsewhere`, `absent`, `unverified`) and the command that reads it. `tugtool cycle show <id>` already prints a cycle with every entry's state. **(verified by reading the file list and the sketch block; the arc block was not read line by line)**

**[F08] The deck has no filesystem and no per-cycle request path.** `cycle_wire` reads sketch text into the frame because the deck composes nothing ([D138]); the card gets its cycles only from the aggregate frame. **(verified from the comment on `cycle_wire`; that no request path exists is inference from it)**

---

## Decisions {#decisions}

**[B01] The card's foot is three folds, in this order: Shelved, Completed, Dropped.** Each is built as Shelved is [F05]: folded by default, its count beside its title, absent when it has nothing. Shelved stays first because it is open work set aside; the other two are finished.

**[B02] Completed holds closed cycles where at least one entry landed; Dropped holds closed cycles where none did.** The split is by the cycle, not the entry, so a partly dropped cycle such as "Share Turns" is Completed [F03]. Both lists are newest closed first.

**[B03] A row is the cycle's name, its project, how much landed, and when it closed.** The close time is derived, as the latest time any of its entries settled, and is never stored, in keeping with [F02].

**[B04] A pressed row opens the cycle's whole ledger, read-only.** It is the All reading of `CycleLedger` [F06] with no Start, Stop, Resume or Drop, and with every arc, session, brief, commit and sketch atom live. Reviewing past work is reading those links.

**[B05] Dropped is a record, not a bin.** Nothing undrops [F04], so its rows carry no restore control.

**[B06] Building on finished work gets no control of its own.** A brief written from a closed cycle reopens it [F04], and because closed is derived the cycle leaves Completed for the open list by itself. This keeps the standing rule that an arc is started by typing `/arc`, with no creation control on any surface.

**[B07] The feed sends the most recent closed cycles of each project whole.** About 20 per project, in the same wire shape an open cycle has, in a list apart from the open cycles so no existing surface starts drawing them. Sending them whole means opening one needs no new request path [F08]. When a project has more, the fold ends in one line saying how many more and naming `tugtool cycle list --all`. The law's "a closed cycle is on no surface" is reversed for the card's two folds, and `tuglaws/cycles.md` says so with the date.

**[B08] A cycle is an atom that can be placed in a prompt.** It reaches the model as `` `@cycle:<id>` `` with a trailing `<!-- tug:cycle-refs -->` block, on the pattern of the sketch reference [F07]: one line per cycle, with its name, project, landed count, whether it is open, closed or shelved, a verdict, and `tugtool cycle show <id>` as the command that reads it. The cycle's name on the card, in a fold row and on the shade's header is where the atom is picked up. The plugin's reference doc gains the cycle's section, so the model knows the marker on any project.

**[B09] An arc dropped or discarded inside an open cycle stays where it is.** It shows in that cycle's All view, as today. The Dropped fold is for whole cycles only.

---

## Open Questions {#open-questions}

- Whether a dropped entry's drop carries a time on the record [F02]. If it does not, the close time of a cycle whose last settle was a drop needs either that time added to the record or the record's own last-changed time. Reading `CycleRecord` settles it.
- Whether the cycle atom needs a `--project` form for a cycle in another checkout, as an arc reference has, or whether `cycle show` can look across checkouts as `sketch show` does. Reading how `cycle show` resolves an id settles it.

---

## Non-goals {#non-goals}

- **A report or review control on a row.** Reports come from placing the cycle atom in a prompt [B08]; a button that composes a prompt was not asked for.
- **An undrop or a hand reopen.** The law has neither [F04], and this work adds neither.
- **Completed or Dropped on the Session card's shade.** The shade is one session's view of its own cycle; the user named the sidebar card.
- **Search, filtering or paging in the folds.** The cap and the "more" line [B07] are the whole answer for now.
- **Storing closed.** It stays derived [F02].

---

## Exit {#exit}

An arc. Its raw material, in the order the parts depend on each other:

- The feed: a second list of recent closed cycles per project, capped, with a count of the rest, and the derived close time [B03], [B07].
- The card: the projection's Completed and Dropped lists, the two folds beside Shelved, and a row that opens to the read-only ledger [B01], [B02], [B04], [B05].
- The atom: the `@cycle:` marker, its reference block on the way out and its strip on the way back in, the places it is picked up, and the plugin's section for it [B08].
- The law: `tuglaws/cycles.md` gains the folds and the atom, with the dated reversal of "on no surface" [B07].
