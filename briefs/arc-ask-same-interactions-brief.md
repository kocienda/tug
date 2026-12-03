<!-- tug-brief: 315689d5 -->
# An arc's question holds the card as a turn's question does

**Purpose:** The question dialog an arc raises when it stops to ask does not take keys and clicks the way the same dialog does for a turn's `AskUserQuestion`. The two are one component and should be one set of interactions.

---

## Purpose {#purpose}

> "AskUserQuestion that comes up during an arc *does not* properly handle keyboard and click events as does an AskUserQuestion during the regular transcript interactions. These should be the same interactions in both places."

Both questions are drawn by `QuestionWizard`. The arc's host mounts it with the keyboard machinery switched off, and switched off in a way that strands its controls rather than returning them to the card. The work is to remove the difference, not to tune the non-modal variant.

Nothing below was observed in the running app. Every finding is from reading the code, and is marked for what it is.

---

## Evidence {#evidence}

**[F01] The arc's host opts out of card-modality.** `ArcAskQuestion` in `tugdeck/src/components/tugways/cards/session-arc-receipt-block.tsx` mounts `QuestionWizard` with `cardModal={false}`. In `tugdeck/src/components/tugways/chrome/session-question-dialog.tsx` that prop gates five things: `useFocusTrap`'s `active`, `useInlineDialogScope`'s `active`, and `persistentDefaultRing` / `neverDefaultButton` on Submit, Reply and Dismiss. `AskUserQuestionToolBlock` passes nothing, so a turn's question takes the default `true`. **(verified)**

**[F02] With the trap off, the wizard's controls register into a focus mode that is never pushed.** The wizard wraps its content in `FocusModeScope` unconditionally, and that scope always provides the trap's scope id through `FocusModeContext`. `useFocusable` registers each control into that id. `useFocusTrap` pushes the mode only while `active`, and `walkModeSet()` in `focus-manager.ts` services the top mode alone, or the base mode when nothing is pushed. So the buttons, the options list and the free-text field are members of no serviced mode: Tab cannot reach them, and Tab from a clicked one leaves and cannot return. The prop's own doc says the controls "stay in the card's own order"; they do not. **(verified by reading; not driven)**

**[F03] The arrow grid is registered under the same unpushed id.** `useSpatialOrder(scopeId, isPending ? spatialOrder : null)` is not gated on `cardModal`, and `spatialOrderInScope()` looks orders up only for entries on the mode stack, falling back to the base order. The wizard's row grid is never consulted for an arc's question. **(verified by reading)**

**[F04] Everything `useInlineDialogScope` does is absent for an arc's question.** The seed of the key view onto the options, the re-seed when the card regains key status, the release of follow-bottom and the scroll of the whole dialog into view all sit behind `active`. Its `CANCEL_DIALOG` responder is registered regardless of `active`. **(verified by reading)**

**[F05] Return and Escape have no home.** `neverDefaultButton` keeps Submit and Reply out of the default-button Return, so Return sends only when one of them is already the key view. No `onEscapeDismiss` is pushed, so the engine's Escape ladder never runs Keep Stopped. **(verified by reading)**

**[F06] A click on an option half-works.** `TugListView`'s pointerdown commits the selection through `delegate.onSelect` and then places the list as the keyboard key view. The selection changes; the list it placed is not a member of the current mode ([F02]), so what the next key does depends on engine paths written for members (`currentModeMember` gates in `tug-list-view.tsx` and `responder-chain-provider.tsx`). The exact symptom was not reproduced. **(the click path verified by reading; the resulting key behaviour is inference)**

**[F07] The composer stays live under an arc's question.** `inlineDialogPending` in `tugdeck/src/components/tugways/cards/session-card.tsx` reads `pendingApproval`, `pendingQuestion` and `pendingAsk` from the session store and nothing about arcs. It drives the entry's `deactivated`, the card root's `data-inline-dialog-pending` (the scrim in `session-card.css`, which already excepts any cell holding `.session-question-dialog`), the drop surface's `accepting`, and the refocus of the entry when it clears. **(verified)**

**[F08] The composer is a second reply door today.** `prompt-entry.tsx` reads `arcAwaitingReply(useArcForSession(…))` and, at submit, sends a non-slash draft as the arc's answer through `arcPressStore.send(arc, "resume", actor, words)`. This is [B07] of `briefs/arc-ask-fix-first-brief.md`. **(verified)**

**[F09] The arc's pending is derived twice, from the live arc model, and neither derivation knows whether a dialog is offered.** `ArcAskQuestion` computes `arcAskIsLive(fact, arc) && !resuming && !keeping`; the composer computes `arcAwaitingReply(fact)`. Both read `useArcForSession`. Neither asks whether this transcript holds a receipt that offers the dialog. **(verified)**

**[F10] An arc can be live on its question with no dialog in the transcript.** `arcStopOffer` returns `{ kind: "resume" }`, a bare Resume button, when the ask's question text did not land (`stop.said === null`), and `null` for a terminal or superseded stop. The live model outlives a restart and a rotated session, so the receipt row may also be absent from the card's transcript altogether. A stand-down read off the arc model alone would leave such a card with a dead composer and nothing to answer. **(the three offer cases verified; the absent-row case is inference from the receipt block's own doc)**

**[F11] The transcript already knows which stop receipt is the live one.** `markSupersededArcStops` and `supersedeByOpenTurn` in `tugdeck/src/lib/session-transcript-data-source.ts` walk the loaded rows and mark every stop receipt a later row answered; the last stop for an arc is never superseded. The walk parses each receipt with `parseArcReceipt` and already carries the result to the row as `arcStopSuperseded`. **(verified)**

**[F12] A turn's question is one fact with two readers.** The session store holds `pendingQuestion` with its `tool_use_id`. The card reads its presence to stand the composer down; `AskUserQuestionToolBlock` reads `pendingQuestion.tool_use_id === toolUseId` to decide whether it is the row that mounts the wizard. The two cannot disagree because they read one value. **(verified)**

**[F13] The transcript evicts offscreen rows.** The transcript's `TugListView` runs with `evictOffscreen`, and pins only rows holding the DOM selection or `document.activeElement`. A row holding a pending wizard can therefore unmount when the user scrolls away, which pops its trap; scrolling back remounts it and re-seeds. A turn's question has this exposure today, and its composer stays down throughout because the stand-down is read from data, not from the mount. Whether the trapped key view keeps `activeElement` inside the row, which would pin it, was not checked. **(eviction and the pin verified; the pin's effect on a trapped dialog not verified)**

**[F14] No test drives keys or an option click on either host's dialog through the arc path.** The three `at0910-arc-ask-dialog-*` files press Submit and Cancel through `clickDialogButton` and nothing else. **(verified)**

---

## Decisions {#decisions}

**[B01] An arc's question is card-modal, exactly as a turn's question is.** The user's statement is that the interactions are the same in both places. The trap, the seed onto the options, the arrow grid, Return's default button, Escape, the scroll into view, the scrim and the stood-down composer all apply. This rules out repairing the non-modal variant.

**[B02] The `cardModal` prop is deleted, not defaulted.** With one behaviour there is nothing for a host to choose, and a prop left in place is the door [F02] came through. `QuestionWizardProps` loses it and its five uses become unconditional.

**[B03] Cancel and Escape on an arc's question are Keep Stopped.** They run the host's `onCancel`, which is already the keep press. Cancel keeps its confirm popover and Escape cancels without one, as in a turn's question.

**[B04] The composer is no longer a reply door while an arc's question is up.** This reverses [B07] of `briefs/arc-ask-fix-first-brief.md`, and is said here so the reversal is in the open. The composer stands down, so the submit branch in `prompt-entry.tsx` ([F08]) is unreachable and is removed with `arcAwaitingReply`. Typed replies keep two doors inside the dialog: the free-text field and "Chat about this instead".

**[B05] A question that stays up holds the card until it is answered or kept stopped.** Confirmed by the user: "this is ok. It is what it is."

**[B06] The arc's pending question is one card-level fact that names its receipt row, and both readers read it.** This is the mechanism for the stand-down, and it mirrors [F12]. The fact is `{ arc, exchangeId } | null` for a card, and it is non-null only when all of these hold:

- the card's transcript holds a stop receipt for `arc` that is not superseded ([F11]) and offers the dialog, meaning it is an ask whose question landed and is not terminal, which is `arcStopOffer(...).kind === "ask"`;
- the live arc model says that arc is still stopped on its question, `arcAskIsLive(fact, arc)`;
- no resume or keep press for that arc is in flight.

`exchangeId` is that receipt's. The card ORs `fact !== null` into `inlineDialogPending`; `ArcAskQuestion` mounts the wizard pending when the fact's `exchangeId` is its own. Because the row is part of the fact, the composer can stand down only when a dialog is offered in this transcript, which closes every case in [F10], and the two readers cannot disagree, which closes [F09].

**[B07] The fact is derived from data, never from the wizard being mounted.** A mount-claimed hold would release whenever the row is evicted ([F13]), handing the composer back in the middle of a pending question. Reading it from the transcript's rows and the arc model gives an arc's question the same behaviour under scrolling that a turn's has.

**[B08] The offer predicate moves to `lib`.** The fact is computed beside the supersession walk, and `lib` may not import from `components`. The pure parts of `arcStopOffer` and `shouldOfferResume` move out of `session-arc-receipt-block.tsx` into `lib` so the walk and the block share one predicate; the block keeps the rendering.

**[B09] A receipt whose question is pending cannot be folded.** A turn's block passes `forceExpanded` while its question is live. The arc receipt's `ToolBlockHistoryCollapse` takes the same treatment for the row the fact names, so a held card always shows what holds it.

**[B10] One keyboard walk is asserted against both hosts.** The key view opens on the options; arrows move within them; Space selects; Return commits and lands on Submit; Return sends; Escape cancels; a click on an option leaves the keyboard in the dialog; Tab cycles the dialog's own stops. The same assertions run for a turn's question and for an arc's, so a future divergence is a red.

---

## Open Questions {#open-questions}

- **Does a trapped dialog's row stay mounted when scrolled away?** [F13] leaves it unchecked. It does not change the mechanism in [B06], which holds either way, but it decides whether the walk in [B10] needs a case for scroll-away-and-back. One run of the app with a pending question settles it. **Answered: no, it unmounts.** With a pending question in a tall transcript scrolled to the top, the dialog was gone from the DOM while eviction was active; the trap does not pin its row. The card stayed held throughout, since the hold is read from data ([B07]), and scrolling back remounted the dialog with the key view on its options and the composer still stood down. So the walk carries the scroll-away-and-back case, on a turn's question.

---

## Non-goals {#non-goals}

- **Repairing the non-modal dialog.** Registering the controls in the card's base mode would make Tab and clicks work while leaving the seed, Return and Escape different between the two hosts. Rejected: it is not the same interactions.
- **Standing the composer down off the focus engine's mode stack.** Sheets and popovers push trapped modes too, and the stand-down would follow the mount, which [B07] rules out.
- **Using `cardModalHoldStore`.** That store is for a run that refuses the card's close, fold and supersede doors. A question refuses none of them.
- **Changing how a turn's question pins or evicts.** Whatever [F13] turns out to be, it is today's behaviour for both hosts and is not this work's to change.
- **Rewriting recorded receipts.** The receipt's text stays the frozen record; the fact is read beside it.

---

## Exit {#exit}

**An arc.** The work in the order it depends on itself:

- Move the offer predicate to `lib` ([B08]) and extend the supersession walk to name, per arc, the receipt that offers the dialog.
- Add the card-level fact ([B06]) with pure tests over: an offered ask, a superseded one, an ask with no question text, a terminal stop, a live arc with no receipt row, and a press in flight.
- Read it in `session-card.tsx`'s `inlineDialogPending` and in `ArcAskQuestion`; remove the composer's reply branch and `arcAwaitingReply` ([B04]).
- Delete `cardModal` ([B02]) and force the pending receipt expanded ([B09]).
- Write the shared keyboard walk ([B10]) as the app-test verdict, settling the open question in the same run.
- Record the reversal of the earlier [B07] where `briefs/arc-ask-fix-first-brief.md` states it.
