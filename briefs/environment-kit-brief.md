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

**[F09] The host delivers app events to every body page.** `AppDelegate.sendLifecycle` (`tugapp/Sources/AppDelegate.swift`) sends each `app-lifecycle` frame with `to: "all"`; tugcast reads that target as every connection (`PageTarget::All` → `Delivery::All`, `tugrust/crates/tugcast/src/pages.rs`); and each body constructs its own `AppLifecycle` and answers the action (`registerAppLifecycleAction`, `body/body-main.ts:862-867`). So [B04]'s listener moves onto the app hook are open to body pages. **(verified, by reading the three sides)**

---

## Decisions {#decisions}

**[B01] The library gains a small set of component hooks, one per thing a component may need to hear.** Its card: active or not, moved, resized, going away. The app: active or resigned, hidden or shown. Its page: shown, hidden or dormant. Its card's fold. Each is a thin reader over the pipe or store that already exists ([F01], [F04], [F05]); none adds a second source of truth. The names follow the law arc's vocabulary. As built: `useCardActive`, `useCardEnvironment` (a `TugCardDelegate`), `useCardFolded`, `useAppEnvironment` (a `TugAppDelegate`) and `usePageVisibility` in `components/tugways/use-environment.ts`, over the subscriptions in `lib/card-environment.ts`. The delegate hooks call back synchronously, unlike `useCardDelegate`'s deferred drain, because a dismissal or a save on unload needs the moment itself. The fold is a reader and a plain subscription (`observeCardFold`) rather than a delegate method: it is a deck fact, not a lifecycle moment, and the delegate vocabulary names a `TugCardDelegate` member for the card's lifecycle alone.

**[B02] A hook delivers what a body page actually receives.** In a body, "my card deactivated" is the did-phase moment. The will-phase is not plumbed across pages by this arc: nothing found needs a pre-mutation read inside a body ([F01]). `tuglaws/lifecycle-delegates.md` is corrected to say which moments a body gets.

**[B03] Transient surfaces share one dismissal contract.** One hook takes the surface's close function and closes it when its card deactivates, moves or folds, when the app resigns, and when the chain dispatches an action, on top of whatever is particular to the surface. The six surfaces of [F03] adopt it. This is direction A1 and A2, the widest allowed fix: a popup that today stays open through one of those events will now close. The completion list's `MutationObserver` on the pane gesture is replaced by the card-move moment. As built: `useTransientDismissal` in `components/tugways/use-environment.ts`, over `observeTransientDismissal` in `lib/card-environment.ts`. It closes on the card's did-phase deactivation (what a body receives, per [B02]), its move and its fold, the app's did-resign, and a chain dispatch the surface does not claim. Each surface names the dispatches it claims: the popover its own sender and any dispatch while focus is inside it, and keeps its opt-out of chain dismissal; the two menus their item activation; the combo box its own value reports, by sender, since it dispatches `set-value` on every keystroke; and the completion list `cancel-dialog`, because the key pipeline sends that for Escape before the editor's keymap sees the key, and cancelling on it left the keymap nothing to consume and AppKit beeping. A surface in no card closes when any card deactivates, which keeps the popover's old any-card behaviour where there is no card to follow.

**[B04] Hand-rolled listeners move to the hooks where the behaviour is the same.** The Text card's three listeners and the editor's window `blur` and `focus` ([F04]) move to the app hook if [F09] reads true for body pages. The arc settles [F09] by reading the host declarations first; if app events do not reach a body, those listeners stay and the brief's record says why. As built: the Text card's `pagehide` flush is its card's `cardWillBeginDestruction`, and its window `focus` recheck is the app's `applicationDidBecomeActive` together with its card's `cardDidActivate`, the two ways a body page's window takes focus. Five listeners stay, each because no hook carries the fact it reads. The Text card's and the sparkline's `visibilitychange` read the engine's own document visibility, which also changes for a minimized or occluded window and is what throttles the sparkline's timers; neither the app's hide nor the host's page visibility says either. The editor's window `blur` and `focus` keep its selection across a first-responder move into and out of its page, which happens on every card switch inside the app as well as on the app's resignation, and its restore relies on running in the same task as CodeMirror's own window `focus` handler, which a host frame cannot. The gutter selection's and the follow accelerator's window `blur` end a press or a held modifier when the page loses keyboard focus, within one gesture and inside a CodeMirror plugin, not a lifecycle moment.

**[B05] The find-wrap flash reads the app's motion setting.** Direction A4 ([F07]).

**[B06] One measure hook replaces a hand-made observer only where timing is provably unchanged.** Overflow and indicator measurement in `tug-tab-bar`, `tug-choice-group`, `tug-label`, `tug-popup-list` and the two `internal/` clamp hooks are the candidates ([F06]). `tug-sheet`, `tug-list-view` and the editors are left to their split arcs. A measurement that feeds motion is frame-sensitive, so each adoption is judged against the app-tests that sample that surface, and one that cannot be shown equal is left alone. As built: `useMeasure` in `components/tugways/use-measure.ts` is the one shape the hand-made observers shared, a layout effect that may measure once and then re-runs the same measure on every `ResizeObserver` delivery for one element, so a site that adopts it keeps its timing by construction. The two `internal/` clamp hooks adopt it, and `tug-popup-list`'s stick-to-bottom observer does with no initial measure and the observer attached only while it sticks. Three stay, because adopting the hook would change when they measure: `tug-tab-bar` runs overflow inside an effect keyed on the tab count, the active card and the titles and defers its write to a frame it cancels on cleanup; `tug-choice-group` observes every segment and keys its observer on the items' values so a rebuilt items array does not attach a fresh observer mid-settle; and `tug-label` defers each recompute to a frame of its own.

**[B07] The law documents are corrected and the dead one removed.** `tuglaws/lifecycle-delegates.md` per [B02] and with the missing channels; `tuglaws/route-lifecycle.md` deleted, with its links ([F08]). `tuglaws/component-authoring.md`'s environment checklist lines now name the hooks.

---

## Open Questions {#open-questions}

- **Do app lifecycle events reach body pages?** Settled yes; see [F09].

---

## Non-goals {#non-goals}

- **Refreshing Diff and Commit on return to the foreground.** A new feature; left as a finding by the direction brief.
- **Adding state-preservation keys.** Likewise.
- **Plumbing will-phase moments into body pages.** [B02].
- **Offline states in library components.** No surface shows one today.

---

## Exit {#exit}

An arc. Roughly: settle [F09]; write the hooks with unit tests over a fake pipe; the dismissal contract and its six adoptions, with a test per surface for the newly closing cases; the listener moves of [B04]; [B05]; the measure hook and its safe adoptions; the documents. The app-tests covering popovers, menus, tooltips and the completion list are the verdict.
