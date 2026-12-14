<!-- tug-brief: 6611194d -->
# Library floor, stage G: the CodeMirror kit gets a directory of its own

**Purpose:** Every editor in the deck, and the atoms clipboard, is built from shared CodeMirror pieces. Those pieces live inside the text editor's split directory, so 29 files reach past its one entry, and rule T05 counts 48 imports that way. This stage moves the shared kit into a library directory of its own, so the text editor's directory holds only what is the text editor's, and T05 falls to zero.

---

## Purpose {#purpose}

This is floor stage G of the roadmap in `briefs/component-library-baseline-brief.md`, the unbriefed piece "Floor stage G: lift the CodeMirror kit out of tug-text-editor". The findings and shared rulings are in that brief, and labels below prefixed *baseline* are its own. The user was not asked about this stage's rulings: each was made in writing it, and each is the user's to overturn before the arc opens.

---

## Evidence {#evidence}

These findings come from `tugdeck/scripts/component-conformance-allowlist.json`, `component-conformance.ts` and a read-only import walk at `838cfb5ac`. Paths are under `tugdeck/src/components/tugways/` unless they begin otherwise.

**[F01] T05 holds 48 imports in 29 files.** They reach 18 modules under `tug-text-editor/`. The most reached is `clipboard-filters` (15 files), then `drop-extension` (6), `dictation-span` (5), `argument-hint-extension` (4) and `atom-decoration` (3); `keymap` and `smart-insert` are reached twice each and eleven others once. Every entry gives the same reason: "the CodeMirror kit every editor and the atoms clipboard share, which the text editor's entry does not carry". **(verified, from the allowlist)**

**[F02] The importers are library and feature code alike.**
- Primitives: `tug-text-card-editor.tsx` and its directory, `tug-message-editor.tsx` and `tug-code-view.tsx`.
- Feature code: `cards/prompt-entry.tsx` alone has 7 entries; also the session card's services, the Jots and Overview cards.
- Seven atom modules in `tugdeck/src/lib/` (`arc-atom`, `cycle-atom`, `session-atom`, `sketch-atom`, `atom-text`, `clipboard-origin`, `copy-clipboard`), all for `clipboard-filters`.
- `test-surface.ts`.

**(verified)**

**[F03] The kit is a closed set of 21 modules.** Following imports from the 18 reached modules inside `tug-text-editor/` gives 21 of its 43 modules: the 18, plus `code-block-mono`, `completion-extension` and `undo-labels`. No module in the set imports the text editor's entry or `internal/`. The other 22 are the text editor's own: its view hooks, compartments, layers, theme, completion overlay, state preservation and atom-integrity guards. **(verified, by script)**

**[F04] Seven top-level `editor-*.ts` modules belong to the same kit.** They are `editor-comments`, `editor-find-engine`, `editor-gremlins`, `editor-line-breaks`, `editor-quote-lines`, `editor-smart-quotes` and `editor-tab-key`. Each is imported by both `tug-text-card-editor.tsx` and the text editor's `extensions.ts` or `use-editor-actions.ts`; `editor-find-engine` is also imported by `tug-composer-find-bar.tsx`. They sit at the top level beside primitives without being one. **(verified)**

**[F05] The kit reaches domain stores.** Its modules import `@/lib/arc-citation-store`, `session-citation-store`, `cycle-citation-store`, `sketch-citation-store` and `atom-bytes-store`, among about 45 `@/lib` modules. T02 now charges these to `tug-text-editor`, because it reads a split primitive's parts as its own. The `lib/` atom modules and the kit also import each other: `lib/arc-atom.ts` imports `clipboard-filters`, which imports `@/lib/arc-atom`. **(verified, by script)**

**[F06] The paths are written in tests and one law.**
- 48 app-test files carry an `@covers` line under `tug-text-editor/`. The commonest are `clipboard-filters.ts` (8), `atom-decoration.ts` (7) and `session-dot-layer.tsx` (7); nine cover the directory as a whole.
- About 12 unit tests import from it.
- `tuglaws/state-preservation.md` names the directory.
- `wave-caret.css` is in the kit, and the census sorts a stylesheet as library only when it sits at the top level, under `internal/`, or under `tug-<name>/`.

**(verified)**

---

## Decisions {#decisions}

**[B01] The kit lives in `components/tugways/editor-kit/`.** The 21 modules of [F03] and the seven of [F04] move there, under their current file names. The directory is plain, without `tug-`, because it holds no primitive and has no single door: each module is imported where it is needed, the way the top-level `editor-*.ts` files are imported today. The text editor's own 22 modules stay in `tug-text-editor/`.

**[B02] The kit is library code, and the checker reads it that way.** `component-authoring.md` gains a sentence naming `editor-kit/` as the library's one shared-kit directory: imported by anyone, with no gallery page, no `tug-` prefix and no single entry. The checker reads it as library in three places:
- **T02 and T04.** The tier rules read its modules as library code, so its store imports stay counted (T02) and it may import no feature directory (T04).
- **The census.** `isLibraryStylesheet` admits its stylesheets, so `wave-caret.css` stays library.
- **The allowlist.** T02 entries now charged to `tug-text-editor` for kit modules move to the kit files, with the same reasons.

This is the one ruling here that changes the law's text. Without it, the move would lower T02 by moving code instead of by fixing it, which baseline [B05] forbids.

**[B03] T05 falls to zero, and its entries are removed in the same change.** Every T05 entry names a module in the kit, so none should remain. If an import is still charged after the move, it is a module [F03] missed, and it joins the kit; it does not stay on the allowlist.

**[B04] The move is complete in one change, with no re-export left behind** (baseline [B07]). Every import changes to the new path in the same step: source, unit tests, `@covers` lines, `test-surface.ts` and `tuglaws/state-preservation.md`. The text editor's entry does not re-export the kit to soften the move. `just app-test-covers-check` must pass.

**[B05] Nothing behaves differently.** This stage moves files and changes no code inside them. The `lib/` ↔ kit import cycle of [F05] is left as it stands and named in the arc's report.

**[B06] The verdict is the fast layer plus the editors' app-tests.**
- The fast layer: the type check, the unit suites, `bun run audit:components` and `just app-test-covers-check`.
- One app-test run: the derived selection over the moved files, which `@covers` reaches through the 48 files of [F06].

No file's behaviour moves, so the run checks the paths rather than any behaviour.

---

## Non-goals {#non-goals}

- **Breaking the `lib/` ↔ kit cycle, or the kit's store reach.** Both are named in the report and stay counted under T02.
- **Splitting the text editor's own 22 modules, or reshaping its entry.** Out of scope.
- **The text editor's frame and rings.** CSS stage D ruled them.
- **Moving `tug-text-card-editor/`.** It is a primitive's own split directory, and only the kit it borrows moves.

---

## Exit {#exit}

**An arc**, `library-floor-g`, filling entry 15 of *Component library baseline*. A likely shape:

1. Confirm the kit's closure against the tree as it stands.
2. Teach the checker and the census that `editor-kit/` is library, before anything moves.
3. Move the 28 modules with their tests and rewrite every import and `@covers` line in the same step.
4. Remove the T05 entries and move the T02 ones.
5. Add the guide's sentence.
6. Run the derived app-test selection as the verdict.
