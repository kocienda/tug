<!-- tug-brief: 935cc4d6 -->
# Library behaviour repairs

**Purpose:** The component library refinement run changed how the app behaves in places nobody named, and left three waits that may never end and three presses that fail silently. This arc undoes or records each change and closes each hole, with a real test for every one.

---

## Purpose {#purpose}

The run's rule was that behaviour changes only where named. The audit found changes that were not named, in `briefs/component-library-audit-brief.md` [F03] to [F06]. Findings and shared rulings are in that brief; this one holds what is this arc's own.

---

## Evidence {#evidence}

The audit brief's [F03], [F04], [F05], [F06] and [F10] are this arc's evidence. Two points of detail beyond them, with paths under `tugdeck/src/`:

**[F01] The Text card's old listeners.** Before `2a5d142c8`, `components/tugways/cards/text-card.tsx` added a window `focus` listener that called `store.recheckOnActivation()`, beside `visibilitychange` and `pagehide`. The replacement calls it from `cardDidActivate` and from `applicationDidBecomeActive`. `recheckOnActivation` runs `_mergeOrConflict` for an `editing` buffer (`lib/text-card-store.ts:1855`, reported). **(verified for the listeners)**

**[F02] The dismissal hook's dispatch rule.** `observeTransientDismissal` in `lib/card-environment.ts:163-192` closes its surface on every chain dispatch that `ignoreDispatch` does not claim. For menus and popovers that rule is older than the run. The completion list is the one surface that had no such rule before: it closed only on a pane gesture. **(verified)**

---

## Decisions {#decisions}

**[B01] The completion list stops closing on unrelated chain dispatches.** It keeps the four A2 events (card deactivating, moving, folding, app resigning) and nothing else from the chain. A2 named those four; "any dispatch" was never ruled in, and it breaks typing: an editing chord or a paste is a dispatch. The dismissal hook gains a way for a surface to opt out of the dispatch rule, and the other five surfaces keep it.

**[B02] A Text card rechecks the disk when the app comes forward only if it is its page's active card, as before.** A background card with unsaved edits must not merge or raise a conflict unprompted. It still rechecks when it next becomes active, which `cardDidActivate` already does.

**[B03] `TugTabs` gets the overflow behaviour its three converted sites had.** The icon-only collapse and the "+N" menu the old bar gave them come back, by sharing `useTabOverflow` with the pane tab bar. Clipped tabs with no pointer route to them is a loss of function, not a look.

**[B04] `inset="none"` zeroes what the replaced overrides zeroed, and no more.** The end scroll padding stays.

**[B05] The picker's project band returns to 3.25rem.** It was a deliberate second value, not a drifted copy, so N1 does not cover it.

**[B06] Control-click not firing a `TugPressable` or `TugFoldHeader` is kept, and recorded.** On macOS a Control-click is a secondary click; firing the press as well as raising a context menu was the defect. It is named in this arc's commit message as a change the run made.

**[B07] The visible moves of audit [F04] are each ruled on by eye, once.** For each, the arc restores the old value where the old value was deliberate (the changes "clean" line's mono is one, by its own comment) and keeps the library's value where the old one was drift. The outcome, kept or restored, is written per item in `tuglaws/component-authoring.md` or the arc's commit message, so the N1 record the run promised exists.

**[B08] Every confirmation promise settles.** The sheet container resolves as a cancel when its host unmounts, matching the popover. An abort that arrives before the alert sheet's content renders still cancels it. Asking by anchor with no placement rejects at once, as the alert path does.

**[B09] The three silent refusals speak or cannot happen.** `TugFoldHeader` does not accept `action` (its type omits it). A caller's `aria-disabled` on the base button is omitted from the props type. `TugContextMenu` clears its blink guard in a `finally`.

**[B10] Each of [B01] to [B09] lands with a test that fails without it** (audit [B02]). The dismissal test mounts the real surfaces. A5 (invariants after the spread) and A4 (find-wrap motion) get the tests the run did not write.

---

## Open Questions {#open-questions}

- Which of the [F04] moves were deliberate before the run. The deleted CSS comments settle some; the rest need the user's eye on the running app, and the arc shows them side by side before ruling under [B07].
- Whether paste and undo reach the dispatch observers while the completion list is open. Reading `responder-chain.ts` at the dispatch walk settles it, and it only changes how many cases the [B01] test covers.

---

## Non-goals {#non-goals}

- **Changing what the other five popup surfaces close on.** Menus and popovers closed on an unrelated dispatch before the run.
- **The checker, the allowlist, unused code and the guide.** Those are the next two arcs.
- **`TugInput`'s chain contract.** It has no adopter; the cleanup arc rules on it.

---

## Exit {#exit}

**An arc**, `library-behaviour-repairs`. A likely shape: confirm each reported finding at its site (audit [B03]); the completion list and the dismissal opt-out with a mounted test for all six surfaces; the Text card recheck; tab overflow; the two list values; the settle and refusal holes; then the [F04] review with the user and the written record. The slow layer runs once, on the arc's own files.
