<!-- tug-brief: c141e6cb -->
<!-- brief-skeleton v1 -->

# Split `tug-sheet.tsx` into parts a person can read

**Purpose:** `TugSheet` is one file of 3,446 lines with 22 exports, and about 45 of its options are declared twice in two interfaces. It should be readable in parts and declare each option once, with nothing about how a sheet behaves changed.

Shared findings and the behaviour rule are in `briefs/component-library-refinement-brief.md` (the direction brief).

---

## Purpose {#purpose}

Part of the user's request to refine and refactor the library.

---

## Evidence {#evidence}

Paths under `tugdeck/src/components/tugways/`.

**[F01] The file is 3,446 lines with 23 app importers.** **(verified, by count)** A reader reports 22 exports and about 45 options duplicated across two interfaces; it read the props and exports only.

**[F02] It has its own spellings.** `displayWidth` for size (`tug-sheet.tsx:284,852`), `persistKey` for the state key (`:960`), `TugSheetIconRole` typing an `iconTone` prop (`:762`), `grabberLabel` for an accessible name (`:1014`), and a closed props interface (`:583`). *(reported)* The `…Role` type name is the law arc's to fix.

**[F03] It carries the most hand-made geometry in the library.** Three `ResizeObserver`s, two window `resize` listeners and a `MutationObserver` (`:1734-1949`); it reads fold through `lib/card-fold` (`:110`) and motion through `isTugMotionEnabled` (`:2387`). *(reported)*

**[F04] It already uses the library's environment pieces.** `SheetLifecycle` and `useSheetDelegate`, chain observation (`:3265`), `usePaneInert`, `useTugPaneScrim` and `useComponentStatePreservation` (`:672`). *(reported)*

**[F05] Its presenter is `useTugSheet()` with a promise-returning show** (`:3183`). *(reported)*

---

## Decisions {#decisions}

**[B01] The file is split by concern into modules under a `tug-sheet/` directory, and `tug-sheet.tsx` stays the one public entry.** Importers do not change.

**[B02] Code moves verbatim.** Effect order and hook order inside each component are unchanged, as in `list-view-split`.

**[B03] Each option is declared once.** The two interfaces of [F01] share one type, as the consolidation's near-twins rule says of sheet content and sheet panel. An option that differs in meaning between the two stays declared in both, and the arc's record says why.

**[B04] The props of [F02] take the law's spellings where the law names one, and the props interface opens to native props as the guide requires.** Renames with their call sites in one step.

**[B05] No behaviour, geometry or motion changes.** The observers and listeners of [F03] stay as they are; moving them to shared hooks is not this arc's work. No row of the direction brief's allowed changes belongs here.

**[B06] This arc and `modals-and-sheets` touch neighbouring files.** That arc works on the scaffold, the footer and the confirmation presenter; this one on the sheet itself. Where both edit `tug-sheet.tsx`, whichever lands second rebases.

---

## Non-goals {#non-goals}

- **Reducing the option count.**
- **Changing how a sheet sizes, stacks, folds or animates.**
- **Merging the sheet with the modal panel.** Different surfaces.

---

## Exit {#exit}

An arc. Roughly: map the file into its concerns; move one at a time, type-checking after each; unify the two interfaces; the renames with their call sites; the sheet app-tests as the verdict.
