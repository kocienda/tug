<!-- tug-brief: 8663407f -->
<!-- brief-skeleton v1 -->

# Redraw the library's boundary: features out, general components in, unused ones gone

**Purpose:** `tugdeck/src/components/tugways/` is meant to hold primitives at its top level and nothing else, but about forty feature modules sit there, several general components live in feature directories, and a few modules have no consumer. The directory should say what the library is, and a check should keep it that way.

Shared findings and the behaviour rule are in `briefs/component-library-refinement-brief.md` (the direction brief).

---

## Purpose {#purpose}

The user asked to "retire any and all components that were built, but never used" and to "pull in the one-off components we've used a lot but never built proper components for". This arc does the part of both that is a move or a deletion. New components are the later arcs' work.

---

## Evidence {#evidence}

Paths are under `tugdeck/src/components/tugways/` unless they start elsewhere.

**[F01] About forty feature component modules sit at the library's top level.** By listing: `arc-join-register`, `arc-lane-seal`, `arc-lifecycle-block`, `arc-lifecycle-line`, `arc-lifecycle-mark`, `arc-phase-mark`, `arc-sigil`, `arc-step-list`, `arc-verb-row`, `card-masthead`, `card-slot-badge`, `chart-ref-report`, `commit-identity-menu`, `commit-masthead`, `commit-presentation`, `commit-sha-text`, `configure-tug`, `cycle-entry-mark`, `cycle-map`, `cycle-name-atom`, `cycle-seal`, `cycle-waits`, `file-identity-menu`, `launch-health-notice`, `question-summary-list`, `reaudit-rows`, `session-identity-menu`, `session-identity-row`, `session-masthead`, `session-name-editor`, `session-phase-dot`, `update-tug`, `update-tug-rows`, and the portal modules beside them. The consolidation's tier rule ([B05] of `briefs/component-library-consolidation-brief.md`) says a feature component lives outside the top level. **(verified)**

**[F02] The tier rule has no check for a file that is not named `tug-*`.** `cycle-map.tsx` was added to the top level on 2026-11-26, two weeks after the consolidation, and the lint lane passed. **(verified, by `git log`; that the checker has no such rule is inferred from that)**

**[F03] Feature hooks sit beside the library's hooks.** `use-card-transport-facts.ts`, `use-cycle-mode.tsx` and `use-rail-fit.ts` have no library consumer. *(reported)*

**[F04] Three modules have no consumer outside the gallery.** `tug-textarea.tsx`, and `useCSSVar`, `useDOMClass`, `useDOMStyle` in `hooks/`. **(verified, by import graph and symbol search)**

**[F05] Several general components live in feature directories.** `cards/settings-tab-view.tsx` is already classed `tug-tab-view` with `data-slot="tug-tab-view"`; `chrome/modal-input-dialog.tsx` is classed `tug-modal-input-dialog` and has a gallery page; `cards/sheet-header.tsx` has five or six consumers; `cards/control-bar.tsx` is classed `tug-control-bar`; `cards/rail-card-shell.tsx` is consumed by the Cards, Jots and Arcs cards and not by the Session card; `cards/dictation-button.tsx` is used by the prompt entry, the Text card's status bar and the Overview; `body-kinds/cue.tsx` and `body-kinds/affordances/block-fold-cue.tsx` are used outside body kinds. *(reported)*

**[F06] The consolidation moved two of the candidates out on purpose.** Its record says `tug-clamp` and `tug-context-menu` left the primitive tier as single-consumer components. A reader now reports the clamp is used outside its feature and that `cards/pdf-context-menu.tsx` is the third renderer of `.tug-menu-item`. *(reported)*

**[F07] App-tests name source files.** Every `tests/app-test/*.test.ts` declares `@covers` paths, and `just app-test-covers-check` fails on one that no longer resolves. **(verified, from `CLAUDE.md`)**

---

## Decisions {#decisions}

**[B01] Every feature module of [F01] and [F03] moves beside its consumers.** Where a module has consumers in several features, it goes to the feature that owns the thing it draws (an arc mark with the arcs code, a session masthead with the session card). The consolidation left this as an open question and answered it per file; the same method is used.

**[B02] A component is promoted to the top level when two or more features consume it, or when a later arc of this run builds a primitive on it.** That is the consolidation's single-consumer rule read the other way. By it `settings-tab-view`, `sheet-header`, `control-bar`, `rail-card-shell` and `dictation-button` are checked and moved if they qualify; `modal-input-dialog` and the clamp likewise. The context menu is left where it is: `control-contracts` owns the public menu and decides its home ([F06]).

**[B03] The four unused modules of [F04] are deleted.** For `tug-textarea` this reverses the consolidation's exception, on the user's instruction (direction [B07]). The gallery card for it goes with it.

**[B04] A promoted component is renamed to the library's convention and changes nothing else.** File `tug-<name>.tsx`, exported `Tug<Name>`, class names kept where they already carry the `tug-` prefix. Bringing it up to the guide's conformance is the owning arc's work, so each promotion enters the checker's allowlists rather than being rewritten here.

**[B05] The checker gains the tier rule.** A file at the top level of `components/tugways/` is a primitive, a library hook, or a named infrastructure module; anything else fails. No allowlist, since this arc empties the list.

**[B06] Moves and deletions only.** No prop, no markup and no style changes. `@covers` lines, test imports, `theme-pairings.ts` entries and docs that name a moved path move with it ([F07]). No row of the direction brief's allowed changes belongs to this arc.

---

## Open Questions {#open-questions}

- **Which feature directory takes the arc and cycle marks?** `components/arcs/` holds the Arcs card and `tugways/cycle-surface/` the cycle surface; the marks are used by both and by the Session card. Settled by reading each file's importers, as [B01] says.

---

## Non-goals {#non-goals}

- **Rewriting anything that moves.** [B04], [B06].
- **Deleting low-use but live primitives.** `TugBanner`, `TugChip`, `TugLinearGauge` and `TugCheckbox` each have a consumer.
- **The spikes.** `spike-retirement`.

---

## Exit {#exit}

An arc. Roughly: delete [F04]; move the features of [F01] and [F03] a family at a time, fixing imports, `@covers` and docs with each; check and promote the candidates of [F05]; add the tier rule. `just lint`, the TypeScript suites and `just app-test-covers-check` are the verdict; the diff should contain renames and import edits and no changed line of markup or CSS.
