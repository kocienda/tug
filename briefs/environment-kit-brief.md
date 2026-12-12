<!-- tug-brief: 26c9f400 -->
<!-- brief-skeleton v1 -->

# Give components one way to hear from the card, the app and the page they live in

**Purpose:** The deck tells cards when they activate, move, resize, hide and close, and the app when it comes forward or steps back, but components cannot hear most of it. They hand-roll window listeners and observers instead, each a little differently, and the one library component that does subscribe listens for a moment its page never receives.

Shared findings and the behaviour rule are in `briefs/component-library-refinement-brief.md` (the direction brief).

---

## Purpose {#purpose}

The user asked to "touch bases with essential patterns like delegation and app lifecycle events and add in the proper support to the components so they work and play well with the app and environment they need to work in".

---

## Evidence {#evidence}

Reported by a read-only pass unless marked; paths under `tugdeck/src/`.

**[F01] A body page receives five card moments.** `cardDidFinishConstruction` (`body/body-main.ts:1071`), `cardDidActivate`, `cardDidDeactivate` (`body/body-card-deck.ts:208,210`), `cardDidResize`, `cardDidMove` (`:217-218`). Every will-phase notification and the destruction notification is raised in `deck-manager.ts`, the shell page. **(verified, by search for `notifyCard` under `body/`)**

**[F02] The one library subscriber listens for a moment bodies never get.** `components/tugways/tug-popover.tsx:408-414` closes on `observeCardWillDeactivate`. **(verified, by reading the lines; the failure was not reproduced in the running app)**

**[F03] Six transient surfaces dismiss on six different sets of events.** `TugPopover`: will-deactivate, chain dispatch, trigger resize, window resize. `internal/tug-popup-menu.tsx`: chain dispatch, the open-menu claim. `TugEditorContextMenu`: chain dispatch, window scroll, window pointer and key events. `TugTooltip`: chain dispatch and `lib/tooltip-dismiss`. `TugComboBox`'s list: window scroll and resize only, with no chain observation and no menu claim. The completion list in `tug-text-editor.tsx:3463-3549`: focus-out, a `ResizeObserver`, and a `MutationObserver` on `.tug-pane[data-gesture]` to hide during a pane move.

**[F04] App lifecycle has a hook and no caller.** `lib/app-lifecycle.ts:360` exports `useAppDelegate`; nothing calls it. Components use raw events instead: `tug-text-editor.tsx:1733-1735` (window `blur` and `focus`), `tug-sparkline.tsx:488` (`visibilitychange`), `components/tugways/cards/text-card.tsx:1095-1123` (`pagehide`, window `focus`, `visibilitychange`), `gutter-line-selection.ts:147`, `tug-text-editor/follow-accelerator.ts:57`.

**[F05] Whether a body is shown, hidden or dormant is known to no component.** `lib/body-visibility-store.ts` has four importers, all under `body/` or the test surface. Fold is known to `tug-sheet.tsx:110` through a direct import of `lib/card-fold`.

**[F06] Eleven library files create their own `ResizeObserver`, and five add a window `resize` listener.** `tug-sheet.tsx` has three observers and two listeners. `cardDidResize` and `cardDidMove` serve only focus reclaim, in `cards/text-card.tsx:769` and `cards/session-card.tsx:3037`.

**[F07] One overlay reads the OS motion preference directly.** `components/tugways/chrome/find-wrap-overlay.tsx:70` calls `matchMedia("(prefers-reduced-motion: reduce)")`; everything else reads `isTugMotionEnabled` in `lib/scale-timing.ts`. **(verified, by reading the lines)**

**[F08] Two law documents do not match the code.** `tuglaws/lifecycle-delegates.md` describes will-phase semantics a body never sees and omits the arrive, travel and land channels in `lib/card-lifecycle.ts:540`. `tuglaws/route-lifecycle.md` documents `lib/route-lifecycle.ts`, which does not exist; `8243cb1d6` is reported as the last commit to touch it.

**[F09] Whether the host delivers app events to every body page was not determined.** `body/body-main.ts:862-866` registers for them.

---

## Decisions {#decisions}

**[B01] The library gains a small set of component hooks, one per thing a component may need to hear.** Its card: active or not, moved, resized, going away. The app: active or resigned, hidden or shown. Its page: shown, hidden or dormant. Its card's fold. Each is a thin reader over the pipe or store that already exists ([F01], [F04], [F05]); none adds a second source of truth. The names follow the law arc's vocabulary.

**[B02] A hook delivers what a body page actually receives.** In a body, "my card deactivated" is the did-phase moment. The will-phase is not plumbed across pages by this arc: nothing found needs a pre-mutation read inside a body ([F01]). `tuglaws/lifecycle-delegates.md` is corrected to say which moments a body gets.

**[B03] Transient surfaces share one dismissal contract.** One hook takes the surface's close function and closes it when its card deactivates, moves or folds, when the app resigns, and when the chain dispatches an action, on top of whatever is particular to the surface. The six surfaces of [F03] adopt it. This is direction A1 and A2, the widest allowed fix: a popup that today stays open through one of those events will now close. The completion list's `MutationObserver` on the pane gesture is replaced by the card-move moment.

**[B04] Hand-rolled listeners move to the hooks where the behaviour is the same.** The Text card's three listeners and the editor's window `blur` and `focus` ([F04]) move to the app hook if [F09] reads true for body pages. The arc settles [F09] by reading the host declarations first; if app events do not reach a body, those listeners stay and the brief's record says why.

**[B05] The find-wrap flash reads the app's motion setting.** Direction A4 ([F07]).

**[B06] One measure hook replaces a hand-made observer only where timing is provably unchanged.** Overflow and indicator measurement in `tug-tab-bar`, `tug-choice-group`, `tug-label`, `tug-popup-list` and the two `internal/` clamp hooks are the candidates ([F06]). `tug-sheet`, `tug-list-view` and the editors are left to their split arcs. A measurement that feeds motion is frame-sensitive, so each adoption is judged against the app-tests that sample that surface, and one that cannot be shown equal is left alone.

**[B07] The law documents are corrected and the dead one removed.** `tuglaws/lifecycle-delegates.md` per [B02] and with the missing channels; `tuglaws/route-lifecycle.md` deleted, with its links ([F08]). `tuglaws/component-authoring.md`'s environment checklist lines now name the hooks.

---

## Open Questions {#open-questions}

- **Do app lifecycle events reach body pages?** [F09]. Read from `host/declarations/lifecycle.ts` and the app's Swift side; it decides how much of [B04] is possible.

---

## Non-goals {#non-goals}

- **Refreshing Diff and Commit on return to the foreground.** A new feature; left as a finding by the direction brief.
- **Adding state-preservation keys.** Likewise.
- **Plumbing will-phase moments into body pages.** [B02].
- **Offline states in library components.** No surface shows one today.

---

## Exit {#exit}

An arc. Roughly: settle [F09]; write the hooks with unit tests over a fake pipe; the dismissal contract and its six adoptions, with a test per surface for the newly closing cases; the listener moves of [B04]; [B05]; the measure hook and its safe adoptions; the documents. The app-tests covering popovers, menus, tooltips and the completion list are the verdict.
