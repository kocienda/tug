<!-- tug-brief: c632dd3d -->
# A stop explains itself on the card it stops

**Purpose:** An arc's Stop can take up to thirty seconds, and the Session card it stops shows nothing of it until the stop lands, so the card looks unchanged while it is being torn down.

---

## Purpose {#purpose}

The user's report: "there is a noticeable delay (which is understandable) before the app reacts to the change. We need to provide feedback to the user that we got their click and we're working on the requested change." And on the shape: "maybe we need to make the targeted session go card-modal while processing the request, in which case, we'd need some kind of UI/sheet/shade to cover and explain the delay."

The pressed button's own feedback is `push-button-busy`. This brief is the other half: the card the stop acts on, which is often in another pane or folded, away from the button pressed.

---

## Evidence {#evidence}

**[F01] A stop is a protocol with named phases.** `stop_arc_now` (`tugrust/crates/tugcast/src/feeds/agent_supervisor/control/arc.rs`) marks the arc `stopping`, interrupts a running turn, tells tugcode to end the session's background work and sweep its process group, waits for the session to read quiet, evicts the runner's memory, then hands the card back, sends the receipt and appends `arc-stop`. `arc_stop_ok` is sent only after all of it. **(verified, read from the code)**

**[F02] The wait is bounded at thirty seconds.** `[tugtool.arc] arc_stop_ceiling_secs`, 30 by default; a wait that runs out answers `Err("stop stalled at: quiet")` having written the abandon line, and the deck's press horizon is 45 s to clear it. **(verified)**

**[F03] The deck hears nothing between the press and the answer.** No frame is sent at the `stopping` mark or at any phase, and nothing in `tugdeck/src` reads a `stopping` arc state. **(verified by search)**

**[F04] Nobody knows how long stops take.** The tugcast log carries `arc.*` lifecycle events (`arc.picked_back_up`, `arc.ask_sent`, `arc.prompt`) but no line marks a stop's phases, so where a stop's time goes cannot be read from any record. **(verified against the release-main logs of 2026-12-10 to 12-16)**

**[F05] The card-modal precedent exists.** `compaction-progress-sheet.tsx` covers a card for an opaque run: exclusive, Escape and ⌘. refused, its presence derived from a store and the card's fold rather than held by the sheet, and the folded face carried by a row. **(verified)**

**[F06] The answer frame is addressed to the card, not the segment.** `do_arc_stop` resolves the card through `card_entry_for_segment` before stopping, because after a rotation the live segment is an id no card wears. **(verified)**

---

## Decisions {#decisions}

**[B01] Measure before building the cover.** The arc's first work is the phase frame and a timed `arc.stop_phase` log line per phase. The cover is built only if stops are long enough to need one; if they are nearly always under a second, the arc ends with the frame and the log line, and the busy button of `push-button-busy` is the whole answer. The user agreed to this gate when the list was settled.

**[B02] tugcast sends `arc_stopping { arc, phase }` as the stop enters each phase.** Phases are the ones `stop_arc_now` already performs ([F01]), named in the user's words (interrupting the turn, ending background work, waiting to go quiet, handing back). The frame is addressed to the card by the same walk the answer takes ([F06]), so a rotated arc's card hears it.

**[B03] The cover is card-modal and exclusive, in the compaction sheet's shape.** It covers the stopping card, names the arc and the current phase under an indeterminate indicator, and refuses Escape and other sheets ([F05]). The reason it is modal and not a band: while the stop runs, the composer would accept a prompt for a session that is being torn down. Its presence is derived from a store fed by the phase frames, never held by the sheet.

**[B04] The cover stands down on `arc_stop_ok` or `arc_stop_err`.** On success the stop receipt lands beneath it; on a refusal the existing press bulletin speaks the reason.

**[B05] Stop only.** Resume's `_ok` follows a ledger write and a bind and is fast; the stage starting is its answer. Resume gets no cover.

---

## Open Questions {#open-questions}

- **What the cover offers past the ceiling.** The server already answers an error at 30 s and writes the abandon line ([F02]), so the cover would stand down on that error rather than freeze. Whether it should also offer the composer's `force_stop` path before then, and what that would mean for an arc stop, is not settled; the arc should read the force-stop path before deciding.
- **The folded face.** A folded card has no room for a cover; compaction uses its row. Which surface carries a stop's phase when the card is folded is not settled.
- **The cut-off for "long enough".** [B01]'s gate needs a number; it is the user's to set once the timings are in.

---

## Non-goals {#non-goals}

- **A cover for Resume or Start.** See [B05].
- **Making stops faster.** This brief makes the wait legible; shortening it is other work, which the timings in [B01] may motivate.
- **Changing what `arc_stop_ok` means.** It still follows the stop, not the decision to stop.

---

## Exit {#exit}

An arc, `arc-stop-cover`, after `push-button-busy` lands. First steps: emit `arc_stopping` and the timed `arc.stop_phase` line from `stop_arc_now`, collect real timings, and bring them to the user against the [B01] gate. Only then: a store fed by the phase frames, and the cover built on the compaction sheet's pattern.
