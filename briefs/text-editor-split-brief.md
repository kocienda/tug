<!-- tug-brief: d5747f98 -->
<!-- brief-skeleton v1 -->

# Split `tug-text-editor.tsx` into parts a person can read, and call its handle a handle

**Purpose:** `TugTextEditor` is one file of 3,951 lines beside a directory of helpers it already has, and the object it exposes through `ref` is called a delegate, the library's word for the opposite thing. It should be readable in parts and named by the law, with nothing about how the editor behaves changed.

Shared findings and the behaviour rule are in `briefs/component-library-refinement-brief.md` (the direction brief).

---

## Purpose {#purpose}

Part of the user's request to refine and refactor the library, and of the request to bring delegation into line: the editor is where the word is used backwards.

---

## Evidence {#evidence}

Paths under `tugdeck/src/components/tugways/`.

**[F01] The file is 3,951 lines; the Text card's editor beside it is 2,136.** **(verified, by count)** A reader reports 8 exports and about 45 props on `TugTextEditor`; it read the props and exports only.

**[F02] A `tug-text-editor/` directory of helper modules already exists**, as does `tug-text-card-editor/`. **(verified, by listing)**

**[F03] Three components call their ref handle a delegate.** `TugTextEditorDelegate` (`tug-text-editor.tsx:442`, `forwardRef` at `:1449`), `TugTextCardEditorDelegate` (`tug-text-card-editor.tsx:399`), `TugCodeViewDelegate` (`tug-code-view.tsx:301`). Eight other components call theirs `…Handle`. *(reported)*

**[F04] It has its own spelling for state preservation.** `preserveState: boolean` (`tug-text-editor.tsx:845`); the card wires its `captureState` and `restoreState` by hand (`cards/prompt-entry.tsx:4063`). *(reported)*

**[F05] It listens to the window directly.** `blur`, `focus` and `pointerdown` at `:1733-1735`, to save and restore the selection. `environment-kit` decides whether those move to the app hook. *(reported)*

**[F06] It reaches into the deck store for engine hooks.** `tug-text-editor.tsx:1607` and `tug-text-card-editor.tsx:775`, which the tier rule says a primitive does not do. *(reported)*

**[F07] The editor depends on a patched `@codemirror/view` and on a single CodeMirror instance.** **(from the project's memory of that work)** Neither is touched by a split, and both are reasons to move code and change nothing.

---

## Decisions {#decisions}

**[B01] The file is split by concern into the existing `tug-text-editor/` directory, and `tug-text-editor.tsx` stays the one public entry.** Importers do not change ([F02]).

**[B02] Code moves verbatim.** Effect order, hook order and the order in which CodeMirror extensions are assembled are unchanged.

**[B03] The three ref types are renamed `…Handle`.** With every importer in the same step ([F03]). This arc owns all three so the word changes once.

**[B04] `preserveState` takes the law's spelling for a state-preservation key if the law names one that fits a boolean opt-in; otherwise it stays and the law records the exception.** [F04]. How the card wires capture and restore is unchanged.

**[B05] The store reach of [F06] is recorded on the tier rule's allowlist with its reason, not removed.** Removing it is a redesign of how the editor meets the deck's engine hooks.

**[B06] No behaviour changes.** Typing, selection, completion, find, the caret, drafts and scroll are as today. The window listeners of [F05] are left exactly as they are by this arc. No row of the direction brief's allowed changes belongs here.

**[B07] `tug-text-card-editor.tsx` is not split.** At 2,136 lines with one consumer it is renamed per [B03] and otherwise left.

---

## Non-goals {#non-goals}

- **Converting the editor's callbacks to chain actions.** The consolidation left the editors out as a redesign, and that stands.
- **Reducing the prop count.**
- **Touching the CodeMirror patch or the package set.**

---

## Exit {#exit}

An arc. Roughly: map the file into its concerns; move one at a time into the directory, type-checking after each; the handle renames; the preservation prop; the editor's unit suites and the composer and Text card app-tests as the verdict.
