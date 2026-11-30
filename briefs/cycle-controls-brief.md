<!-- tug-brief: 00de1cb4 -->
# Cycle Controls: Name the Project, Drop What Will Not Run, Close What Is Done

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

---

## Decisions {#decisions}

**[B01] On the Cycles & Arcs card, a cycle's header names its project, and keeps the name when the cycle is folded.** The name is the project's display name, drawn as the surface draws its other small-caps kinds, in the header and not on the count line, because a folded cycle shows no count line and is exactly when the user is scanning. The cycle shade does not draw it: a session's cycle is always its own project's, and the Session card already says which project that is. Cycles are not grouped by project; the card's order is by recency, and grouping would bury the cycle that just changed, the same reason the arc rows are not grouped.

**[B02] An entry that has not started, and a sketch still pending, has Drop on its open row, on both surfaces.** It is the write `drop_item` already makes ([F05]), reached by a new control frame beside the proposal's ([F06]), carrying the project directory, the cycle and the item. It hangs on the open row because the surface is one surface in two hosts, so the card and the shade get it together. The row offers Drop only where the core would accept it: never on an entry whose arc is open or joined, never on a sketch an entry came from. A refusal from the core is shown on the row in its own words.

**[B03] A cycle with no arc running has Close in its header, and Close is two presses.** The first press replaces the control, in place, with a line naming what will be dropped ("Drop entry 2 and sketch B") and Close and Cancel; the second drops all of it in one write under one hold of the cycle's lock. With an arc running there is no Close: that arc ends by its own join or discard, and a cycle cannot be closed over running work. With nothing left to drop there is no Close either, since such a cycle is already closed and gone. Close is in the header so that it is there on a folded cycle, on the card and on the shade alike.

**[B04] Closed stays derived.** Close stores no flag. It drops what is left, and the rule that already closes a cycle ([F04]) closes this one; the cycle leaves every surface by the feed's one filter and reopens when work is added, as any closed cycle does. This keeps one definition of closed and one place it is computed, and it is why Share Turns could be settled with the verb that already existed.

**[B05] `tugtool cycle close <id>` is the same act for a session.** One core function does the dropping for both the frame and the verb, prints what it dropped, and refuses, naming the arc, when one is running. So when the user tells a session "that cycle is done", the session has one verb that says what it means, in keeping with one verb per intent. The verb goes into `tugplug/work-grammar.md`'s table beside `cycle drop`'s place.

**[B06] There is no dismiss.** Nothing hides a cycle from a surface while its record stays open. A hidden-but-open cycle would be a second meaning of gone, kept per card, that the cell, the shade, `cycle list` and the keeper would each disagree with. A cycle the user does not want to see is one whose remaining work will not run, and saying that is Close.

**[B07] The law is reversed in the open.** `tuglaws/cycles.md` changes in the same arc: "Nothing closes a cycle by hand" becomes "the hand drops what is left, and the rule closes it", the rejected closing gesture gets a dated reversal note quoting the user's reason, "No surface has a prompt" stays as it is (Drop and Close send no turn), and "Drawn and deferred" gains nothing: these two controls are built, not drawn. The tests that assert the surfaces have no such control move with the law and say so; none is re-pointed quietly.

**[B08] The keeper does not go looking for duplicates.** The bug that made them is fixed ([F02]) and the scan found no other on record ([F03]), so a new keeper concern would spend model turns on a shape that should no longer arise. If one does arise, Drop on its row settles it in one press, and that is the general answer for every cause in [F08] as well.

---

**[B09] The two-press confirm is the whole safeguard, and nothing undrops.** The user's call, 2026-11-29: "two-press confirm is enough". A Close made by mistake leaves a cycle on no surface with entries nothing can undrop ([F07]), and that is accepted: what Close drops is by definition work that never started, its brief and sketch are untouched on disk, and recording the brief again or queueing its arc puts the work back on the cycle and reopens it. No undrop verb is built, and no surface lists closed cycles. Drop on a single row is one press, since it settles one item the row has just shown whole.

---

## Open Questions {#open-questions}

None. The one question this brief first carried, whether a drop needs a way back, was settled by the user on 2026-11-29 and is [B09].

---

## Non-goals {#non-goals}

- **Starting work from these surfaces.** Start in a new session, New Cycle and Bind stay drawn and deferred, as the law records.
- **A stored closed flag, or closing by age.** Rejected in the law already; [B04] keeps closed derived, and a cycle with unfinished paperwork stays open until that paperwork is run or dropped.
- **Dismiss, hide, or snooze.** [B06].
- **A list of closed cycles on a surface.** Still rejected; `tugtool cycle list --all` is where they are read.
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
