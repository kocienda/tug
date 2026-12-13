# Component library audit: what the refinement run left to fix

**Purpose:** The thirteen arcs of the component library refinement run landed and were audited. The work is sound, but it changed behaviour in places nobody named, its checker verifies less than it claims, and it left unused code and a self-contradicting guide. This brief holds the audit's findings and the rulings the three fixup briefs share.

---

## Purpose {#purpose}

The user asked for an audit of the implemented run (cycle *Component library*, `a6b0909b`): code quality, coherence, adherence to `tuglaws/tuglaws.md`, and whether fixups are needed. The verdict was that the app is not broken but a fixup pass is needed before building on the library. The user's answer: "Go. Write the briefs."

The rule the run worked under is [B01] of `briefs/component-library-refinement-brief.md`: behaviour changes only where named. Several findings below are breaches of that rule.

---

## Evidence {#evidence}

How it was established: `just lint`, `bun run audit:components` and `just test-ts` ran green at `2149b96ec`. Five read-only readers audited the arcs against their briefs. Findings marked **(verified)** were confirmed at the cited line by the auditing session; **(reported)** means a reader read the code and the auditing session did not re-read it. No app-test was run, so nothing here was reproduced in a running app. Paths are under `tugdeck/src/` unless they begin elsewhere.

**[F01] The three splits are verbatim and order-preserving.** Hook order, effect kinds and dependency arrays are identical before and after (list view 180 hook calls, editor 110, sheet 75). The CodeMirror extension array is one contiguous verbatim block. **(reported, by line-aligned comparison)**

**[F02] The named fixes A1 to A5 landed.** All six popup surfaces call `useTransientDismissal`; every app `TugListView` site passes `componentStatePreservationKey`; `chrome/find-wrap-overlay.tsx` reads `isTugMotionEnabled()`; the base button writes `data-tug-focus`, `role`, `disabled` and `aria-disabled` after `{...rest}`. **(verified for scroll keys; reported for the rest)**

**[F03] Unnamed behaviour changes.** Each breaks [B01] of the refinement brief.
- The completion list closes on any chain dispatch except `CANCEL_DIALOG` and `OPEN_COMMAND_PICKER` (`components/tugways/tug-text-editor/completion-overlay.tsx:162-168`). Ctrl-W and Alt-B are chain actions (`components/tugways/text-editing-keybindings.ts:106-110`). A2 named four closing events; this is a fifth. **(verified in code; not reproduced)**
- Every Text card rechecks the disk on `applicationDidBecomeActive` (`components/tugways/cards/text-card.tsx:1100-1112`). Before `2a5d142c8` the recheck rode the page's own window `focus`, so only the focused page ran it. **(verified)**
- `TugTabs` has no overflow handling: `tug-tabs.css:57-58,83` is `nowrap` with `overflow-x: hidden`, and `useTabOverflow` is used only by `components/chrome/pane-tab-bar.tsx`. The permission rules sheet's five tabs used the old bar. **(verified in code; clipping not reproduced)**
- `[data-inset="none"]` in `components/tugways/tug-list-view.css` also zeroes `--tugx-list-view-scroll-padding-end`, which the picker and resume overrides it replaced did not. **(reported)**
- The picker's project band floor went from 3.25rem to 3.5rem (`minHeight="two-line"` in `components/tugways/cards/session-picker-cells.tsx`). **(reported)**
- The roughly 30 presses moved to `TugPressable` and `TugFoldHeader` now ignore Control-click, through the base button's guard at `components/tugways/internal/tug-button.tsx:1094`. The guard is older than the run; its reach is new. **(verified)**

**[F04] Visible changes with no record.** The `lines-and-rows` commit says every N1 value is recorded in the arc's brief; `briefs/lines-and-rows-brief.md` has no such record. Moves found: usage sheet notices 13px to 12px and 18px to 28px tall; changes-list per-file notices left-aligned 13px to centred 12px; `.session-changes-clean` mono to sans, against a deleted comment that said mono was deliberate; picker empty line italic 14px to upright 12px; history and changes empty views 13px to 14px; agents-sheet empty line left to centred. **(reported, from the re-recorded style census)**

**[F05] Waits that may not end ([L33]).** `useTugConfirm`'s sheet container has no unmount cleanup that resolves its promise (`components/tugways/tug-sheet/sheet-presenter.tsx:379-451`); the popover container has one (`tug-confirm-popover.tsx:392-399`). An abort before the alert sheet's content renders is consumed and lost (`tug-alert-sheet.tsx:346-358`). `useTugConfirm()` asked by anchor with no placement parks the question until unmount (`use-tug-confirm.tsx:149-175`). **(reported)**

**[F06] Silent refusals ([L31]).** `TugFoldHeader` given `action` never toggles, because the base skips `onClick` in chain mode (`tug-fold-header.tsx:46`). A caller's `aria-disabled` on the base button is dropped without a warning (`internal/tug-button.tsx:1357`). `TugContextMenu` leaves `blinkingRef` true when a handler throws, so every later pick returns silently (`tug-context-menu.tsx:268-289`); the popup menu guards this with try/finally. **(reported)**

**[F07] Root order is broken in 45 of 107 primitives.** The guide puts roles, ARIA and state-reporting `data-*` after `{...rest}`. `tug-state-line.tsx:71-75` writes `data-kind`, `data-layout` and `role` before it **(verified)**; `tug-seal.tsx`, `tug-edge-pill.tsx`, `tug-sheet-actions.tsx` and `tug-pressable.tsx` do the same **(reported)**. Checker rules R01 and R02 see only `data-slot` and `on…`.

**[F08] The tier rule is a name list.** `tugdeck/scripts/component-conformance.ts:302-377` hard-codes 65 infrastructure names, and any `use-*` or `tug-*` name passes. `chart-ref-report.tsx`, `chart-report-row-registry.ts`, `session-citation-portals.tsx` and `entity-tips.tsx` sit at the library's top level and import from `cards/` or `blocks/`. Rule T02 reads only top-level `tug-*.tsx` and only store modules, so `tug-find-bar.tsx` importing `chrome/find-wrap-overlay` and `tug-pane-banner.tsx` importing `components/chrome/tug-pane` go unseen. No rule guards a split directory's entry: `overview/overview-card.tsx:132` and `overview/use-overview-window.ts` import list-view parts directly. **(reported)**

**[F09] The allowlist grew from 32 entries to 76.** Seven primitives promoted as they stood hold 44 of them with no owning arc: `tug-dictation-button`, `tug-session-phase-dot`, `tug-block-fold-cue`, `tug-arc-sigil`, `tug-composer-find-bar`, `tug-commit-sha-text`, `tug-block-drop-caret`. Three entries cite arcs that have landed. The ratchet is per file-rule pair, so an allowlisted file can add violations of the same rule. Structure rules C03 to C07 pass when a token appears anywhere in the file. **(reported; counts verified from `tugdeck/scripts/component-conformance-allowlist.json`)**

**[F10] Thin tests.** `lib/__tests__/card-environment.test.ts:258-321` runs the dismissal function six times under surface names and mounts no component. `components/tugways/__tests__/tug-button-action-event.test.ts` asserts an object literal equals itself. Nothing tests A4, A5, `TugPressable`, `TugFoldHeader`, `TugStateLine`'s roles, `TugInput`'s phases or `TugTabs`. Thirteen split hooks carry a file-wide `react-hooks/exhaustive-deps` disable where the old files had three line-scoped ones. `tests/app-test/at0335-scroll-reader-held-wheel.test.ts:63-64,104-114` had its settle loosened in the list-view split commit without mention. **(reported)**

**[F11] Unused code.** `useCardActive`, `useCardFolded` and `usePageVisibility` (`components/tugways/use-environment.ts`) have no caller. `TugSelectedGlyph` and `TugPlacement` in `tug-vocabulary.ts` are unused and redeclared elsewhere. `internal/use-is-multiline.ts` and `hooks/index.ts` have no importer. 107 of 949 library tokens are never read. `TugInput`'s chain contract (`senderId`) has no product adopter, has no `isComposing` guard, and commits on Enter and again on blur (`tug-input.tsx:271-288`). **(reported)**

**[F12] New APIs contradict the vocabulary table.** `detail` has three meanings (`TugInlineAlert`, `TugKeyValueRow`, `TugEdgePill`), and the table lists it as a removed spelling. `TugEdgePill.action` is a `{label, onPress}` object where the table reserves `action` for chain dispatch. `TugFoldHeader` uses `expanded`/`onToggle` where the presence axis says `open`/`onOpenChange`. `TugSettingsRow` takes `subcaption`. `cards/prompt-entry.tsx:1391` is `forwardRef<PromptEntryDelegate>`, a handle named delegate. In the sheet, `componentStatePreservationKey` names a tugbank shade-height fraction in `sheet-content.tsx` and a `bag.components` entry in `sheet-root.tsx`. **(reported)**

**[F13] The guide contradicts itself.** `tuglaws/component-authoring.md:603` calls `useControlDispatch()` as a function while `:276` and the code return an object; the "After" example near `:781` dispatches through `useResponderChain()` against the rule near `:625`; `:55` says a gallery card imports the primitive while rule G01 reads `@shows`; "exactly two files" and "no barrel exports" are false of the code. `tuglaws/commands.md:75` forbids a menu item dispatching on the chain directly and `tuglaws/menus.md:310` permits it; `tug-popup-menu.tsx:523-535` does it. **(reported)**

**[F14] Reach into library classes barely moved.** Selectors in feature CSS naming a library class went from 250 to 223; `cards/session-card.css` holds 54. `lines-and-rows` added two token overrides from outside (`--tugx-meta-run-size` in `.arc-fold-facts` and `usage-sheet.css`). **(reported, by script)**

---

## Decisions {#decisions}

**[B01] The refinement brief's behaviour rule still governs.** A fixup arc may change behaviour only to undo an unnamed change, or where its own brief names the change. Each fixup brief says which of [F03]'s items it reverts and which it keeps and records.

**[B02] Every repair lands with a test that would fail without it.** The run's weakest part was its tests ([F10]). A test that mounts nothing, or asserts a literal against itself, does not count.

**[B03] Every finding marked (reported) is confirmed at its cited site before a step acts on it.** A finding that does not hold is struck from the arc's record with the reason, not worked around.

**[B04] Three arcs, in order: behaviour repairs, enforcement, cleanup.** Repairs come first because they are what a user can meet. Enforcement comes before cleanup so the cleanup is held by rules when it lands.

**[B05] The selector reach of [F14] is not in this run.** Removing 223 selectors means new props on many primitives, which is new design work, not a fixup. The two overrides the run itself added are the exception and go to cleanup.

**[B06] The list view's 2,682-line entry is left as it is.** A deeper decomposition is a redesign of its shared state, and the split brief ruled out behaviour risk. The file-wide lint disables are in scope, for the cleanup arc.

---

## Non-goals {#non-goals}

- **Re-litigating the run's decisions.** The vocabulary, the tiers and the primitives built stand.
- **Converting `onClick` buttons to chain actions wholesale.** The amended law allows a private press; only a button that duplicates a registered command is a finding.
- **Running the app-test corpus as an audit.** Each arc runs its own selection.

---

## Exit {#exit}

The briefs written from it, in the order their arcs run:

1. `briefs/library-behaviour-repairs-brief.md`
2. `briefs/library-enforcement-brief.md`
3. `briefs/library-cleanup-brief.md`
