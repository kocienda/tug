<!-- tug-brief: 1e92af44 -->
# Arc transport presses wear the busy pose

**Purpose:** A pressed Stop, Resume or Start on an arc dims to look like a refused button while its answer is out, so the user cannot tell that the click was heard.

---

## Purpose {#purpose}

The user's report: "Arc stop/resume buttons must be *much* more responsive to the user. When [I] click these buttons, there is a noticeable delay (which is understandable) before the app reacts to the change. We need to provide feedback to the user that we got their click and we're working on the requested change."

The delay is real and partly unavoidable (a stop waits for the session to go quiet). What is missing is the acknowledgement: the moment between the click and the answer looks like nothing happened.

---

## Evidence {#evidence}

**[F01] The press is already raised in the click's own frame.** `arcPressStore.send` (`tugdeck/src/lib/arc-press-store.ts`) records the press before the CONTROL frame goes out; in a body the shell's replica shows it at once. `useArcTransportPress` in `tugdeck/src/components/arcs/arc-verb-row.tsx` reads `isPending` through `useSyncExternalStore`. The plumbing for immediate feedback exists. **(verified, read from the code)**

**[F02] Pending is drawn as refused.** `VerbButton` passes `refused={refused || pending}` and stamps `data-pending`; `tugdeck/src/components/arcs/arc-verb-row.css:81` draws `.arc-verb[data-pending="true"]` at `opacity: 0.4; cursor: progress`, while a refused verb is `opacity: 0.55`. A press in flight therefore reads as a slightly dimmer refused button, and the `aria-disabled` it wears tells assistive technology the same wrong thing. **(verified)**

**[F03] The deck already has the pose this needs.** `TugButton` takes `activity="busy"` (`tugdeck/src/components/tugways/internal/tug-button.tsx`, `TugButtonActivity`): the button stays pressable, keeps its content and its ink, sets `aria-busy`, and swaps `activityIcon` in for its rest glyph by CSS off `data-tug-activity`. Its doc names this exact shape, "a control that has already been pressed, whose work has not come back yet, and which must say so without pretending to be disabled." The composer's landing draft wears it with a `TugProgressIndicator` `wave` glyph (`prompt-entry.tsx`), and `gallery-push-button.tsx` already shows busy and loading rows. No new button state, and no new gallery page, is needed. **(verified)**

**[F04] A second press is already refused by the store.** `useArcTransportPress` returns early while pending, and `arcPressStore.send` refuses a key already pending, so a busy button that stays pressable cannot send a second frame. **(verified)**

**[F05] The transport verbs reach every arc surface through one component.** Start, Stop and Resume lead `ArcVerbRow` through `TransportVerb`, which the Arcs card, the Changes shade, the ARC popup and the cycle surfaces all draw. A stop receipt's Resume is drawn in `session-arc-receipt-block.tsx`, which reads the same store. **(verified for the row; the receipt's button was seen to read `arcPressStore` but its drawing was not read line by line)**

---

## Decisions {#decisions}

**[B01] A pending transport press wears `activity="busy"`, never `refused`.** The verb button passes `activity="busy"` with the deck's `wave` `activityIcon` while pending, and stops folding `pending` into `refused`. The `opacity` rule for `[data-pending]` goes. This is the pose the deck already uses for "pressed, not back yet" ([F03]), so the arc verbs read like every other in-flight button rather than growing a look of their own.

**[B02] The word changes to the verb in progress.** While pending, Stop reads "Stopping", Resume "Resuming" and Start "Starting", in the row's own label case, and the `aria-label` and tooltip say the same. The glyph alone was judged too small a tell at the row's `2xs` size; the word is what a reader scanning the row sees. The word is the label's text, swapped by the component; it is not an ellipsis appended by CSS.

**[B03] Every surface that draws a transport press takes the same pose.** The verb row and the stop receipt's Resume both change; a surface left showing the dimmed look would make the two disagree about one press ([F05]).

**[B04] The busy press stays pressable and does nothing.** The store's guard already makes a second press a no-op ([F04]); the button keeps its pointer and focus so hover and keyboard still reach it, and the tooltip names what is under way.

> **Reversed 2026-12-21** by `briefs/stable-verb-buttons-brief.md` [B04] and [D241]: [B02] and [B04] no longer hold. The word in progress moves out of the button into its pinned bubble, so the button keeps its width, and the pending button reads as unavailable and takes no press. [B01] and [B03] stand: a pending press still never reads as refused, and every surface that draws a transport press takes the same pose.

---

## Open Questions {#open-questions}

- **Should Resume stay busy past `arc_resume_ok` until the stage is running?** The press settles on the `_ok`, which follows a ledger write and a bind; the stage starts at the card's next idle, and a rotation's claude handshake took about two seconds in the 2026-12-15 log. Whether that gap is visible was not measured, and the press store deliberately holds no reading of the arc's live state. Left out of this arc on purpose; settle it by watching a real resume.

---

## Non-goals {#non-goals}

- **A new button state or a design spike.** Proposed in conversation before [F03] was found; the busy activity is that state, with its gallery row.
- **The card-level stopping cover.** That is `arc-stop-cover`, written beside this brief, which waits on this arc.
- **Changing the press horizon or the refusal bulletin.** Both already behave; only the pending look is wrong.

---

## Exit {#exit}

An arc, `push-button-busy`. First steps: change `VerbButton` and `TransportVerb` in `arc-verb-row.tsx` to wear `activity="busy"` with the wave glyph and the in-progress word, drop the `[data-pending]` opacity rule, then bring the stop receipt's Resume into line. The app-tests that read `data-pending` or the dimmed look on these verbs move with it, asserting the busy pose instead.
