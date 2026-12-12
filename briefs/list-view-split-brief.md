<!-- tug-brief: c8e2503a -->
<!-- brief-skeleton v1 -->

# Split `tug-list-view.tsx` into parts a person can read

**Purpose:** `TugListView` is the most-used large component in the app and lives in one file of 8,664 lines. It reports to its host through three channels with three naming styles. It should be readable in parts and speak the library's vocabulary, with nothing about how it behaves changed.

Shared findings and the behaviour rule are in `briefs/component-library-refinement-brief.md` (the direction brief).

---

## Purpose {#purpose}

Part of the user's request to refine and refactor the library. The survey graded this component C for its size and its surface, not its behaviour.

---

## Evidence {#evidence}

Paths under `tugdeck/src/components/tugways/`.

**[F01] The file is 8,664 lines with 28 app importers.** **(verified, by count)** A reader reports 16 exports and about 50 props; it read the props and exports only, not the body.

**[F02] Ten of its helpers are already separate modules.** `internal/list-view-height-index.ts`, `-height-persist.ts`, `-keyed-ledger.ts`, `-page-navigation.ts`, `-prepend.ts`, `-reveal-drift.ts`, `-separator.ts`, `-striping.ts`, `-window.ts`. **(verified, by listing)**

**[F03] It reports through three channels.** A `dataSource` object (`tug-list-view.tsx:300`); a `delegate` object (`:488-546`) whose six methods use three naming styles (`estimatedHeightForKind`, `willDisplay`, `onSelect`); and seven `on…` props beside it (`onFirstSettle`, `onFollowBottomChange`, `onAtTopChange`, `onRenderedRangeChange`, `onSelectionChange`, `onCursorChange`, `onKeyViewKey`). *(reported)*

**[F04] Its props carry their own spellings of shared ideas.** `rowDensity`, `rowLayout`, `rowTextSize`, `scrollKey`, `heightLedgerKey`, `commitOnEnter="act"`. *(reported)*

**[F05] It owns several observers and claims resize episodes.** `ResizeObserver`s through `heldResizeObserver` at `:3781,4168,4248,4882,4967`; it reads `pageZoomStore` at `:4051`. *(reported)*

**[F06] It is the component the motion work measured most.** Forced layouts in the list view were the subject of several earlier arcs, and frame-judged app-tests sample it. **(from the project's memory of that work, not re-measured)**

---

## Decisions {#decisions}

**[B01] The file is split by concern into modules under a `tug-list-view/` directory, and `tug-list-view.tsx` stays the one public entry.** Importers do not change. The existing `internal/list-view-*` modules move into the directory beside the new ones ([F02]).

**[B02] Code moves verbatim.** A function's body, the order of effects inside the component, and the order in which hooks are called are unchanged. A split that would reorder effects or hooks is not made. This is what keeps [F06] safe.

**[B03] The delegate takes the law's method names, and the `on…` props that report a moment of the same conversation join it.** Which of the seven join is decided by the law arc's rule for when a delegate is the right shape; a prop that is a plain state mirror stays a prop. Every call site is updated in the same step, so no host loses a report ([F03]).

**[B04] The props of [F04] take the law's spellings where the law names one.** Renames only, with every call site in the same step.

**[B05] No behaviour, timing or measurement changes.** No observer is replaced, no layout read is moved, no effect is merged ([F05]). No row of the direction brief's allowed changes belongs to this arc; scroll keys are `lines-and-rows`.

**[B06] This arc and `lines-and-rows` both edit this file.** That arc adds three props; this one moves the code they live in. Neither waits on the other by the user's stated order, so whichever lands second rebases. Running `lines-and-rows` first makes that rebase small.

---

## Non-goals {#non-goals}

- **Reducing the prop count.** A redesign.
- **Changing how the list measures, windows or scrolls.**
- **State preservation for selection.** A new feature.

---

## Exit {#exit}

An arc. Roughly: map the file into its concerns and write the map into the arc's record; move one concern at a time, type-checking after each; the delegate and prop renames with their call sites; the frame-judged list app-tests, run alone, as the verdict.
