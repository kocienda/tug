<!-- tug-brief: 00de1cb4 -->
# Cycle Controls: Name the Project, Drop What Will Not Run, Shelve What Can Wait

**Purpose:** A cycle on the Cycles & Arcs card does not say which project it belongs to, and a cycle that is really finished cannot be settled from any surface. The cycle surfaces have no controls for either, and that absence has become a hole.

---

## Purpose {#purpose}

The user, looking at the sidebar card with two cycles on it:

> I can't look at a cycle in the sidebar card and know what project it's working on.

> We far too easily wind up with orphaned cycles that are actually done.

> More generally, there's no way to dismiss a cycle from the sidebar card, or declare it closed, or anything. We currently have no control surfaces in the sidebar card at all. Now part of that was intentional, but we're getting to the point where this is becoming a gaping hole. Let's start filling it in.

And, once the orphan on screen was traced to a bookkeeping bug:

> We need to plug holes like this. Unless we do, this feature will be a confusing nightmare to users, and they'll give up on it because they don't understand how it works. It can't be this mysterious and roundabout.

The bug that made that orphan is fixed and landed. This brief is the rest: what a user sees and can do when a cycle is on a surface and should not be, whatever put it there.

**Amended 2026-11-30.** The first arc on this brief landed in `8715512bf` and built Drop, Close and the project name. Using it, the user asked how a closed cycle is opened again, and the answer was that it is not ([F09]). So:

> Maybe *CLOSE* is indeed an operation that can't be undone. In this case, we should probably call it *DROP*, or something more definitive that it's a destructive operation. In addition, maybe we need to add another operation like *HIDE* or *DEFER* that just moves this cycle out of view in the sidebar. This also implies we would need a way to *UNHIDE* or *UNDEFER*.

The amendment is [F09], [F10] and [B10] to [B20]. It renames Close to Drop All, adds Shelve and Unshelve, and reverses [B06]. Each decision it changes carries a dated note.

---

## Evidence {#evidence}

**[F01] The card lists every open project's cycles and names none of their projects** — the Cycles & Arcs card draws one tray per cycle across all open projects (`tugdeck/src/components/arcs/arcs-card.tsx`). A cycle's header is its `Cycle` label, its name, its chevron, how much has landed and the view control. The card's projection already holds each cycle's project directory (`projection.dirs`, used at `arcs-card.tsx:702` to address a proposal answer), and each project's changeset carries a `display_name`; neither is drawn. In the screenshot the first cycle is Liven's and the second is Tug's, and nothing says so. **(verified, by reading the card and the screenshot)**

**[F02] The Share Turns orphan was a duplicate entry, and its cause is fixed** — cycle `55d1cc95` read `1 of 2 landed` with entry 2 Ready after its only arc had joined. Entry 2 held the same brief as entry 1. `place_brief` reused only an entry with no arc name, so a brief recorded again after its entry was queued gained a second entry no arc would fill. Fixed in `41210a06ec`: a brief recorded again is the entry it already has until that entry's arc has joined, with the rule written into `tuglaws/cycles.md`. **(verified, from the cycle record and the work log; fix tested)**

**[F03] No other cycle on this machine has that shape** — every `cycle.json` under the Tug and Liven project stores was scanned for two entries holding one brief. Four cycles have that; three have a real arc on every such entry (several arcs opened on one brief, which is allowed), and Share Turns was the fourth. **(verified, by the scan; it covers this machine only)**

**[F04] Dropping the duplicate closed the cycle by the existing rule** — `tugtool cycle drop 55d1cc95 2` marked entry 2 dropped, `cycle show` then read `closed`, and `cycle list` left it out. Nothing else was needed, because closed is derived: every entry joined or dropped and no sketch pending (`cycle_closed` in `tugrust/crates/tugarc-core/src/cycle.rs`). **(verified)**

**[F05] The write a user needs exists, and no surface can reach it** — `drop_item` in `cycle.rs` drops an entry or a sketch. It refuses an entry whose arc is open ("discard the arc instead") or joined, and a sketch an entry came from; it remembers a dropped entry a session's list put there (`TakenOff`), so stating the list again does not bring it back. Its only caller outside tests is `tugtool cycle drop`. The deck sends nothing that reaches it. **(verified, by grep over `tugdeck/src` and `tugrust/crates`)**

**[F06] A surface already writes a cycle's record from a press** — a sketch's proposal is answered on its row: `sendCycleProposal` (`tugdeck/src/lib/cycle-proposal.ts`) sends a control frame carrying `project_dir`, `cycle` and `letter`, from both the card and the shade (`session-cycle-shade.tsx:182`), and tugcast applies it (`tugrust/crates/tugcast/src/feeds/changeset.rs`). So a press that changes a cycle has a route with a precedent, and the file watch on the record carries the result back to every surface. **(verified, by reading both ends' call sites; the tugcast handler was located, not read in full)**

**[F07] The law forbids a hand on the whole cycle, and nothing drops an entry back** — `tuglaws/cycles.md`, "What a cycle is": "Nothing closes a cycle by hand and nothing reopens one", with "*Rejected: a closing or landing gesture for the whole cycle*" and "*Rejected: a surface that lists closed cycles*". A dropped mark is cleared only when an arc attaches to the entry; there is no verb that undoes a drop, and a closed cycle is on no surface, so a drop that closes a cycle cannot be seen or undone from one. `tugtool cycle list --all` shows it. **(verified)**

**[F08] There are other ways a cycle stays open with nothing to do** — `tugtool cycle check` lists four cycles whose sketch B "follows no sketch and was never confirmed as a want of its own", and an arc on no cycle. Work finished without the arc an entry was waiting for (done in the session, or under another name) leaves a Ready entry the same way the bug did. How often these happen was not measured. **(the check's output is verified; the frequency is not known)**

**[F09] A closed cycle cannot be brought back whole** — nothing clears a dropped mark except an arc attaching to that entry (`attach` in `tugrust/crates/tugarc-core/src/cycle.rs`). Queueing an arc or opening one on a brief the cycle holds adds a new entry and leaves the dropped one as history (`place`'s rules: "An entry dropped, or whose arc was a generation since discarded, is history"). So a cycle reopens one arc at a time, by hand. The user's Emoji cast cycle reads `0 of 16 landed` with nothing running: Close there drops sixteen entries, and getting them back is sixteen queue commands. **(verified, by reading `cycle.rs` and the verbs' help; the count is from the user's screenshot)**

**[F10] The header's control reads Close, and the word does not say what it does** — on the Cycles & Arcs card the control sits at the end of the count line, beside the All, Pending and Active view control. Close reads as putting something away, and what it does is mark every unstarted entry as one that will never run. **(verified, from the screenshot and [B03])**

---

## Decisions {#decisions}

**[B01] On the Cycles & Arcs card, a cycle's header names its project, and keeps the name when the cycle is folded.** The name is the project's display name, drawn as the surface draws its other small-caps kinds, in the header and not on the count line, because a folded cycle shows no count line and is exactly when the user is scanning. The cycle shade does not draw it: a session's cycle is always its own project's, and the Session card already says which project that is. Cycles are not grouped by project; the card's order is by recency, and grouping would bury the cycle that just changed, the same reason the arc rows are not grouped.

**[B02] An entry that has not started, and a sketch still pending, has Drop on its open row, on both surfaces.** It is the write `drop_item` already makes ([F05]), reached by a new control frame beside the proposal's ([F06]), carrying the project directory, the cycle and the item. It hangs on the open row because the surface is one surface in two hosts, so the card and the shade get it together. The row offers Drop only where the core would accept it: never on an entry whose arc is open or joined, never on a sketch an entry came from. A refusal from the core is shown on the row in its own words.

**[B03] A cycle with no arc running has Close in its header, and Close is two presses.** The first press replaces the control, in place, with a line naming what will be dropped ("Drop entry 2 and sketch B") and Close and Cancel; the second drops all of it in one write under one hold of the cycle's lock. With an arc running there is no Close: that arc ends by its own join or discard, and a cycle cannot be closed over running work. With nothing left to drop there is no Close either, since such a cycle is already closed and gone. Close is in the header so that it is there on a folded cycle, on the card and on the shade alike. *Amended 2026-11-30: the control is named Drop All ([B10]). What it does is unchanged.*

**[B04] Closed stays derived.** Close stores no flag. It drops what is left, and the rule that already closes a cycle ([F04]) closes this one; the cycle leaves every surface by the feed's one filter and reopens when work is added, as any closed cycle does. This keeps one definition of closed and one place it is computed, and it is why Share Turns could be settled with the verb that already existed.

**[B05] `tugtool cycle close <id>` is the same act for a session.** One core function does the dropping for both the frame and the verb, prints what it dropped, and refuses, naming the arc, when one is running. So when the user tells a session "that cycle is done", the session has one verb that says what it means, in keeping with one verb per intent. The verb goes into `tugplug/work-grammar.md`'s table beside `cycle drop`'s place. *Amended 2026-11-30: the verb is `tugtool cycle drop <id> --all` ([B11]).*

**[B06] There is no dismiss.** Nothing hides a cycle from a surface while its record stays open. A hidden-but-open cycle would be a second meaning of gone, kept per card, that the cell, the shade, `cycle list` and the keeper would each disagree with. A cycle the user does not want to see is one whose remaining work will not run, and saying that is Close. *Reversed 2026-11-30 by [B12] to [B16]: a cycle can be shelved. The objection here is answered by where the mark is kept, on the cycle's record and not on a card, so every reader agrees.*

**[B07] The law is reversed in the open.** `tuglaws/cycles.md` changes in the same arc: "Nothing closes a cycle by hand" becomes "the hand drops what is left, and the rule closes it", the rejected closing gesture gets a dated reversal note quoting the user's reason, "No surface has a prompt" stays as it is (Drop and Close send no turn), and "Drawn and deferred" gains nothing: these two controls are built, not drawn. The tests that assert the surfaces have no such control move with the law and say so; none is re-pointed quietly.

**[B08] The keeper does not go looking for duplicates.** The bug that made them is fixed ([F02]) and the scan found no other on record ([F03]), so a new keeper concern would spend model turns on a shape that should no longer arise. If one does arise, Drop on its row settles it in one press, and that is the general answer for every cause in [F08] as well.

---

**[B09] The two-press confirm is the whole safeguard, and nothing undrops.** The user's call, 2026-11-29: "two-press confirm is enough". A Close made by mistake leaves a cycle on no surface with entries nothing can undrop ([F07]), and that is accepted: what Close drops is by definition work that never started, its brief and sketch are untouched on disk, and recording the brief again or queueing its arc puts the work back on the cycle and reopens it. No undrop verb is built, and no surface lists closed cycles. Drop on a single row is one press, since it settles one item the row has just shown whole. *Amended 2026-11-30: this stands for Drop All ([B17]), and one surface now lists shelved cycles ([B15]).*

**[B10] The header's destructive control is Drop All, and the word Close leaves the controls.** The user's call, 2026-11-30. A row already has Drop for one item, so the header's control is the same verb at the cycle's scope, and the name says the work will not run. The two-press confirm of [B03] is unchanged: the first press names what will be dropped, with Drop All and Cancel. "Closed" stays the name of the state, which a cycle also reaches by itself when its last arc joins.

**[B11] `tugtool cycle drop <id> --all` replaces `tugtool cycle close`.** One verb, drop, at two scopes, the same as the surface. There is no alias for the old spelling: nothing depends on it yet. `tugplug/work-grammar.md`'s table changes with it.

**[B12] A cycle can be shelved, and shelved is a mark stored on the cycle's record.** The user's call, 2026-11-30. Shelving says "not now": nothing is dropped, every entry and sketch stays as it was, and the cycle comes back whole. The mark is stored, with when it was made, because it is the user's statement and cannot be derived from the entries. It lives on the record so that the card, the shade, `cycle list` and the keeper read one fact, which is what [B06] found missing in a dismiss kept per card. Closed stays derived ([B04]); a shelved cycle is open, and is simply not shown.

**[B13] Shelve is in the cycle's header beside Drop All, and it is one press.** Nothing is lost, so there is nothing to confirm. It is offered where Drop All is: on a cycle with no arc running, on both hosts, folded or open. A cycle with an arc running cannot be shelved, since running work belongs in view.

**[B14] A shelved cycle is out of view everywhere, and the keeper leaves it alone.** The card's list of cycles leaves it out, and so does `tugtool cycle list`; `cycle list --all` shows it with a `shelved` mark, and `cycle show` says so on its first line. The keeper does not tend a shelved cycle.

**[B15] The Cycles & Arcs card lists shelved cycles in a Shelved disclosure at its foot.** The user accepted this on 2026-11-30. The disclosure is folded by default and shows its count; it is absent when nothing is shelved. Open, it has one row per shelved cycle: its name, its project, how much has landed, and Unshelve. This reverses "a surface that lists closed cycles" for shelved cycles only. A closed cycle is still on no surface.

**[B16] A cycle is unshelved by hand or by work.** By hand: Unshelve on its row in the disclosure, or `tugtool cycle unshelve <id>`; `tugtool cycle shelve <id>` is the other half, and both are one core function each, shared by the frame and the verb as [B05] did for close. By work: queueing an arc on the cycle, adding an entry to it, or opening an arc on one of its entries clears the mark in the same write, because work that is starting should be seen.

**[B17] Drop All stays final.** [B09] stands: nothing undrops, and no undrop verb is built. Shelve is the way back, and having it is what lets Drop All mean what its name says.

**[B18] The law and the grammar change in the same arc.** `tuglaws/cycles.md` gains shelved as a stored mark beside the derived closed, a dated note on the rejected list of closed cycles saying what [B15] reverses and what it keeps, and Drop All in place of Close. The tests that assert Close's label, the absence of a shelve control, or that the card lists no cycle outside its trays move with the law and say so.

**[B19] A session's shade draws its shelved cycle as a header alone.** The user's call, 2026-11-30. The shade is one session's view of its one cycle, so leaving it empty would hide the cycle from the session that works on it. The shade draws the cycle's header, marked Shelved, with Unshelve, and no rows; the Cycle:Arc cell reads the cycle's name dimmed. This is the one place besides the card's disclosure ([B15]) where a shelved cycle is drawn, and it is drawn as shelved.

**[B20] A sketch the keeper files on a shelved cycle unshelves it.** The user's call, 2026-11-30. A new sketch about the same work is the user talking about it again, so it counts as work under [B16]: the sketch is filed, the mark is cleared in the same write, and the keeper's log says both. [B14] still holds for everything else: the keeper does not tend a shelved cycle.

---

## Open Questions {#open-questions}

None. The question this brief first carried, whether a drop needs a way back, was settled by the user on 2026-11-29 as [B09], and answered again on 2026-11-30 by Shelve ([B17]). The amendment's two questions, what a session's shade shows for a shelved cycle and whether a keeper's sketch unshelves one, were settled by the user on 2026-11-30 as [B19] and [B20].

---

## Non-goals {#non-goals}

- **Starting work from these surfaces.** Start in a new session, New Cycle and Bind stay drawn and deferred, as the law records.
- **A stored closed flag, or closing by age.** Rejected in the law already; [B04] keeps closed derived, and a cycle with unfinished paperwork stays open until that paperwork is run or dropped.
- **A dismiss kept per card.** [B06]'s objection stands for that shape. Shelve ([B12]) is the one way a cycle leaves view, and it is on the record.
- **Shelving for a time, or unshelving by a clock.** A shelved cycle comes back by hand or by work ([B16]), never by age.
- **Undropping.** [B17].
- **A list of closed cycles on a surface.** Still rejected; `tugtool cycle list --all` is where they are read. Shelved cycles are listed ([B15]).
- **Fixing the other causes in [F08] at their source.** An unanswered proposal and work done without its arc are each their own finding; this brief gives the user a way to settle the result, not a cure for each cause.
- **Grouping the card by project.** [B01].
- **Discarding a running arc from the cycle's header.** An arc's own row has its verbs.

---

## Exit {#exit}

**An arc.** The work has a natural order, core first:

1. The core's close: one function in `tugarc-core` that drops every droppable entry and pending sketch of a cycle under one lock, refuses while an arc is open, and logs each drop; `tugtool cycle close` over it.
2. The wire: control frames for drop and close beside the proposal's, applied in tugcast, with the project's display name carried to the cycle's read if the card's projection does not already reach it.
3. The surface: the project name in the rail host's header; Drop on the open rows of both hosts; Close and its in-place confirm in the header of both.
4. The law and the grammar: `tuglaws/cycles.md` per [B07], `tugplug/work-grammar.md` per [B05].

The app-tests that census the card's and the shade's keyboard stops will see new always-live controls, and belong in the arc's selection.

That arc landed in `8715512bf`.

**A second arc, for the 2026-11-30 amendment.** Core first again:

1. The core: a `shelved` mark on the cycle's record, with shelve and unshelve functions that refuse while an arc is open; the mark cleared by the writes [B16] and [B20] name; `tugtool cycle shelve`, `tugtool cycle unshelve`, `cycle drop --all` in place of `cycle close`, and the mark in `cycle list` and `cycle show`.
2. The wire and the keeper: control frames for shelve and unshelve beside drop's; the mark carried on the cycle's read so the card can draw the disclosure; the keeper skipping a shelved cycle, except to file a sketch on it ([B20]).
3. The surface: Drop All in place of Close on both hosts; Shelve beside it; the Shelved disclosure at the card's foot with Unshelve on each row; the shade's shelved header per [B19].
4. The law and the grammar, per [B18].

The keyboard-stop census tests see a new header control and a new disclosure, and belong in this arc's selection too.
