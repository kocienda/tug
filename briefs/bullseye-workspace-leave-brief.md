<!-- tug-brief: 9451ab5c -->
# Leaving a bullseyed card through the Workspaces sidebar

**Purpose:** Clicking a row in the Workspaces sidebar that goes to a card in another workspace, while the current card stands in bullseye, plays the start of the un-bullseye animation and then cuts to the other workspace over it. The switch should be one clean cut with no motion.

---

## Purpose {#purpose}

In the user's words: "When I'm looking at a bullseye card and then click in the workspaces sidebar to change to a card in a different workspace, the *un-bullseye animation* gets in the way, the app glitches before switching."

The un-bullseye has no reason to play at all. The workspace being left is about to be hidden, and its record never keeps the bullseye posture anyway, so any motion here is motion nobody gets to finish watching.

---

## Evidence {#evidence}

**[F01] The press, not the click, ends bullseye.** The gesture interpreter classifies a primary-button press inside any pane as an `activate` and runs it synchronously in capture phase (`tugdeck/src/gesture-interpreter.ts`, the `---- Activation ----` block). A Workspaces row carries no opt-out (no `data-no-activate`, nothing `draggable="true"`), so pointer-down makes the Workspaces rail card the first responder. Every responder change goes through `_flipFirstResponder`, which calls `_clearBullseyeOnFocusFlip` (`tugdeck/src/deck-manager.ts`). Bullseye is cleared and notified, and the canvas arms an ordinary settle that starts moving the pane back to its arranged place while the button is still down. **(verified by reading the code; not yet traced live)**

**[F02] The click then cuts the workspace mid-motion.** The row's `onSelect` dispatches `focus-session-card` (`tugdeck/src/components/cards/cards-card.tsx`). The handler (`focusSessionCard` in `tugdeck/src/action-dispatch.ts`) finds no pane for the card in the shown deck, calls `deckManager.activateSpace(spaceId)`, then `raiseCard`. `activateSpace` notifies `"cut"`, and the settle engine's `arm` treats a cut as ending whatever motion it lands in (`tugdeck/src/components/chrome/settle-engine.ts`, the `landing === "cut"` branch). The un-bullseye settle started by [F01] is cut off partway. **(verified by reading the code)**

**[F03] The leaving workspace never keeps bullseye anyway.** `activateSpace` writes the outgoing record through `parkedDeck`, which strips the bullseye posture because "a bullseye posture and an arrival mark are facts about what is on screen, and a record is not on screen". The motion [F01] starts is therefore pure waste: the posture would have ended under the cut with no help. **(verified by reading the code)**

**[F04] A row in the same workspace has the same double motion, milder.** The press starts the un-bullseye ([F01]), and the click's `raiseCard` then re-targets the settle while it is moving. **(inferred from the same code path; not observed)**

**[F05] The interpreter already has the opt-out this needs.** A press whose target is inside `[data-no-activate]` is classified `activation: "none"` with reason `no-activate`. Workspaces card rows render their pointer-down in `tugdeck/src/components/cards/cards-session-cell.tsx`, and workspace headers in `tugdeck/src/components/cards/cards-space-header.tsx`. **(verified by reading the code)**

---

## Decisions {#decisions}

**[B01] A press on a Workspaces row whose click moves focus elsewhere claims no focus; the click is the one claim.** Rows that bring a card to the front, and workspace header rows that go to a workspace, are marked so the interpreter leaves activation alone on the press. Bullseye then stays on through pointer-down, and the click's own path (`activateSpace` then `raiseCard`, or `raiseCard` alone) is the only focus change. This removes the cause in [F01] instead of hiding its motion afterwards.

**[B02] The cut is the only thing that ends bullseye on a cross-workspace jump, and it ends it without motion.** With [B01], `activateSpace` swaps out a deck still in bullseye. `parkedDeck` drops the posture from the record and the leaving layer hides as it stood. No settle is armed for the leaving pane between the press and the cut.

**[B03] Leaving still ends bullseye.** The rule "Bullseye is meant to be left, not parked" stands. Coming back to the workspace shows the card in its arranged place, not in bullseye.

**[B04] The same marker covers same-workspace card rows.** [F04]'s double motion goes away for the same reason, and one rule ("a row that fronts something claims focus at its click") is simpler than one split by workspace.

**[B05] Group headers, the empty "None" row, and drag-to-reorder keep today's behaviour.** Their presses switch nothing, so moving focus into the rail and ending bullseye on the press is still the honest answer there. Keyboard activation (Enter on a row) is unaffected: focus is already in the rail by then, and that earlier departure legitimately ended bullseye.

*Reversed in part, 2026-12-23, by [B15] of `briefs/cycles-sidebar-switcher-brief.md`:* moving focus into the rail no longer ends bullseye, by a press or by the keyboard. Group headers, the empty "None" row and drag-to-reorder still switch nothing and still take focus into the rail, and the card in the center now stays there while they do. Enter on a row ends bullseye when it brings another card forward, not when focus reached the rail. [B01] to [B04] stand: a row that fronts a card still claims no focus on the press, and leaving for another card or workspace still ends bullseye.

**[B06] The regression is pinned by an app-test.** Bullseye a card, click a Workspaces row for a card in another workspace, and assert that no `settle-arm` record with `landing: "cross"` and a positive pane count appears in `deckTrace` between the pointer-down and the `"cut"` arm. A second case does the same for a row in the same workspace and asserts a single settle.

---

## Open Questions {#open-questions}

- **Does chain promotion still flip the responder on a `no-activate` press?** The interpreter's promotion step runs separately from activation, and a `target` promotion may move the responder to the rail card on pointer-down all the same, which would clear bullseye by another door. Reading `gesture-interpreter.ts`'s promotion consumer settles it; if it does flip, the rows also need to be focus-preserving on the press (the `FR_PRESERVE_SELECTOR` family), while keeping the list's own keyboard cursor working.
- **Does the hidden leaving layer take its de-bullseyed geometry without animating on return?** The switch epoch (`SPACE_SWITCHING_ATTRIBUTE`) is meant to keep geometry the hidden layer could not take from animating. Confirm it on the switch back, in the app-test of [B06].

---

## Non-goals {#non-goals}

- **Keeping bullseye across a workspace leave.** Parking the posture in the record would reverse a settled decision ([F03], [B03]) and is not asked for.
- **Suppressing or shortening the un-bullseye animation in general.** The animation is correct when the user really leaves bullseye and stays in the workspace. The defect is that it starts on a press whose click goes somewhere else.
- **Changing how `activateSpace` cuts.** The cut is already motion-free. This work only stops a motion from being started before it.

---

## Exit {#exit}

An arc. The first move answers the first open question by reading the promotion path. Then mark the Workspaces card rows and workspace headers per [B01]/[B04], with focus preservation added if promotion turns out to flip the responder. Last, land the app-test of [B06], which also answers the second open question.
