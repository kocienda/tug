<!-- tug-brief: 01fc0c47 -->
# A finished cycle stays put until it is moved to Completed

**Purpose:** A cycle whose last entry lands is filed under Completed at once, which pulls the work the user just finished out from under them. Keep a finished cycle where it is, and make moving it to Completed the user's own step.

---

## Purpose {#purpose}

The user, on the Cycles & Arcs card:

> When a cycle completes, we automatically move it. This is confusing. When a user finishes a big block of work, the focus of this effort gets pulled out from them right away. We should instead make moving to the *completed* tab be a manual step. When a cycle has no more open work on it of any sort, we should offer a *Move To Completed* button.

The moment a cycle finishes is the moment the user most wants to look at it: the whole map landed, the last arc's line still open. Today that is exactly when the card takes it away, folds it into a row at the card's foot, and leaves the next cycle in its place.

---

## Evidence {#evidence}

**[F01] Closed is derived on every read and never stored.** `cycle_closed` in `tugrust/crates/tugarc-core/src/cycle.rs` is true when the cycle has at least one entry, every entry is settled (joined or dropped), and no sketch is pending. `tuglaws/cycles.md` states the rule and that "a cycle has no landing gesture of its own". Nothing on the record says a person looked at the finished cycle. **(verified)**

**[F02] The card files a cycle the instant the rule turns true.** Tugcast's changeset feed (`tugrust/crates/tugcast/src/feeds/changeset.rs`) sends closed cycles apart from open ones, as `closed_cycles`, newest first and capped at `MAX_WIRE_CLOSED_CYCLES` (20) with `closed_more` counting the rest. `tugdeck/src/components/arcs/arcs-projection.ts` sorts them into Completed (at least one entry landed) and Dropped (none did). So the frame after the last join moves the cycle from its open section to a row in the Completed fold. **(verified)**

**[F03] Every other reader treats closed as gone.** `open_work.rs` skips a closed cycle (`tugtool work open`), the keeper reads `cycle_closed` to leave a closed cycle alone, and the plugin's own text (`tugplug/work-grammar.md`, `tugplug/arc-references.md`) tells sessions a cycle is "open, shelved, or closed once every entry has landed or been dropped". **(verified)**

**[F04] Shelving is the precedent for a mark the user sets.** `CycleRecord.shelved` is an optional timestamp written by `shelve_cycle` and cleared by `unshelve_cycle`, reached from the card through the `cycle_shelve` and `cycle_unshelve` control actions (`tugdeck/src/lib/cycle-drop.ts`, `tugcast-core/src/control.rs`) and from the shell through `tugtool cycle shelve|unshelve`. A refusal is kept for the cycle's header. **(verified)**

**[F05] When a cycle closed is derived too.** `cycle_closed_at` reads the latest time anything on the cycle settled, from the arc log and the record. So "was this mark set after the cycle last finished" can be answered with no extra write. **(verified)**

**[F06] The design was tried in a spike.** `tugdeck/src/spikes/spike-cycle-completion.tsx` draws the card two ways. The user chose option A, the band under the map, with the button moved to the band's lower right. **(verified: the user's words, "Let's do A. But move the Move button to the lower right.")**

---

## Decisions {#decisions}

**[B01] Finished and completed are two facts, and only the second is the user's.** *Finished* is today's derived rule, unchanged: every entry settled and no sketch pending. *Completed* is finished plus the user's move. A finished cycle that has not been moved stays an open cycle on every surface. This reverses the line in `tuglaws/cycles.md` that a cycle has no gesture of its own, and the law is revised in the same arc, with the reversal dated and said.

**[B02] The move is a timestamp on the cycle record, valid only while the cycle is still finished.** A `completed` mark beside `shelved`, written by the move and cleared by the move back. The mark counts only when it is no older than the time the cycle last finished ([F05]): work added to a completed cycle makes it unfinished, and when that work lands the cycle is finished again and waits for the user again, with no write needed to clear a stale mark. This keeps the rule that nothing reopens a cycle by hand except adding work.

**[B03] `cycle_closed` keeps its name and gains the mark.** Closed becomes finished and completed. Every reader that asks whether a cycle is closed ([F03]) then gets the new meaning with no change of its own: `work open`, the keeper, the closed-cycle list and its paging. A separate `cycle_finished` carries the old rule for the few places that need it (the card's band, `cycle show`'s heading, the verb's refusal).

**[B04] A cycle where nothing landed completes itself.** A finished cycle with no landed entry is one the user emptied by dropping, and it goes to Dropped at once, as today. The pull the user objected to is of finished work, and a cycle with none has nothing to linger over.

**[B05] Drop All is itself the closing gesture.** `tugtool cycle drop <id> --all`, and the card's Drop All, set the mark in the same write when the drop leaves the cycle finished. The user said the cycle is done by dropping what was left, so asking them to move it as well would be a second confirmation of one decision. A cycle that finishes by its last arc joining is the case that waits.

**[B06] Two verbs, beside shelve and unshelve.** `tugtool cycle complete <id>` sets the mark and `tugtool cycle uncomplete <id>` clears it, with `cycle_complete` and `cycle_uncomplete` control actions for the card. `complete` is refused, naming why, when the cycle is not finished; `uncomplete` is never refused. Both follow `shelve_cycle`'s shape ([F04]).

**[B07] On the card, a finished cycle keeps its section and gains a band under its map.** The band says "Finished: 8 landed, 1 dropped. Nothing is running, waiting or left to brief." with a green check, and holds a Move To Completed button at its lower right ([F06]). Move To Completed is also the last row of the cycle's `…` menu, so a folded cycle and a cycle with its map hidden can still be moved. The band is the body's, so it stands whether the map is shown or hidden.

**[B08] Move Back is the first row of a Completed row's `…` menu.** It clears the mark and the cycle returns to the open cycles, where its band offers the move again. Dropped rows have no Move Back: nothing landed on them, and [B04] would file them again at once.

**[B09] Every cycle already closed starts out completed.** A cycle finished before this lands, with at least one entry landed, is stamped once with its finish time, so no old cycle reappears among the open ones. Cycles in the Dropped fold need nothing, by [B04].

**[B10] Sessions are told the new vocabulary.** A cycle reads as open, finished, shelved or closed. `tugplug/work-grammar.md` and `tugplug/arc-references.md` say that a finished cycle is still on every surface and that moving it is the user's act: a session never runs `cycle complete` unless the user asks. `tugtool cycle show` heads a finished cycle `8/9 landed, finished`.

---

## Open Questions {#open-questions}

- **Where the one-time stamp of [B09] runs.** Tugcast's start, the janitor, or the first read of a record with no mark and a version below the cutover. The arc picks the one that fits how cycle records are versioned today; the outcome is fixed either way.

---

## Non-goals {#non-goals}

- **Keeping the move as card state.** A per-card list of filed cycles would leave the shade, `tugtool work open` and a second card disagreeing about whether the cycle is done, and every cycle already closed would have to be listed somewhere. The fact belongs on the cycle.
- **A timer or a "dismiss after a while".** The point is that the user decides. A finished cycle waits as long as it is left.
- **The button in the header.** Spike option B put Move To Completed beside the `…`. The user chose the band, which says why the cycle is finished beside the verb.
- **A confirm on Move To Completed.** Move Back undoes it in one press, so nothing is lost by a wrong one.
- **Changing what finishes a cycle.** The derived rule, the pending-sketch hold and the unbriefed-entry hold are as they are.

---

## Exit {#exit}

**An arc**, `cycle-move-to-completed`. Its steps, in the order they depend on each other:

1. The record and the rule in `tugarc-core`: the `completed` mark, `cycle_finished`, `cycle_closed` reading the mark against the finish time ([B02], [B03]), the self-completing drop-only cycle ([B04]), and Drop All setting the mark ([B05]), with their unit tests.
2. `complete_cycle` and `uncomplete_cycle`, the two `tugtool cycle` verbs, and `cycle show`'s heading ([B06], [B10]).
3. The one-time stamp of cycles already closed ([B09]).
4. Tugcast: the two control actions, and the feed's wire carrying `finished` on an open cycle so the card can draw the band. A finished cycle rides with the open cycles as a full read because [B03] already keeps it out of `closed_cycles`.
5. The card: the band and its button, the `…` row, Move Back on a Completed row, and the refusal shown as shelve's is ([B07], [B08]). The spike's option A is the drawing to build from.
6. `tuglaws/cycles.md`, `tugplug/work-grammar.md` and `tugplug/arc-references.md` revised ([B01], [B10]).
7. App-tests: a cycle whose last arc joins stays in its section with the band; Move To Completed files it; Move Back returns it; and the files that today expect a closing cycle to move to Completed at once are restated openly, as a reversed decision.

The spike stays until the user confirms the shipped card.
