<!-- tug-brief: c349530f -->
# Library cleanup

**Purpose:** The refinement run left code nothing uses, new props that break the vocabulary it had just written down, and an authoring guide that contradicts itself and the code. This arc removes the first, renames the second and corrects the third.

---

## Purpose {#purpose}

The user's instruction for the run was to retire anything built and never used, and to settle one vocabulary. The audit found both left unfinished (`briefs/component-library-audit-brief.md` [F10] to [F13], and the two overrides of [F14]). Findings and shared rulings are in that brief.

---

## Evidence {#evidence}

The audit brief's [F11], [F12] and [F13] are this arc's evidence, with the lint disables and the loosened test of [F10] and the two added overrides of [F14]. Beyond them, with paths under `tugdeck/src/components/tugways/`:

**[F01] Smaller leftovers.** `TodoListBlock` has no importer but its own test. `mutation-transaction.ts`, `style-cascade-reader.ts` and `theme-live-snapshot.ts` are imported only by gallery pages. `useTugBulletin`, `useRovingFocusable` and `useComponentStatePreservationScopePrefix` have no user outside their own file. Dead class names are still worn (`*-header-spacer`). Brief tags `[B##]` remain in 21 primitive files and `[P##]` in 8. `data-row-layout` kept its old name under the `rowVariant` prop. **(reported)**

**[F02] Other laws name things that no longer exist.** `tuglaws/design-decisions.md`, `tuglaws/state-preservation.md` and `tuglaws/responder-chain.md` mention `TugPromptEntry`, `TugEdit`, `TugCloseButton`, `tug-session-identity.tsx` and `cards/gallery-arc-lifecycle.tsx`. **(reported)**

**[F03] Hand-made copies the run's primitives should have taken.** `cards/session-changes/session-changes-arc-documents.tsx:186` is a hand `role="button"` with the same Enter and Space handling converted next door. `cycle-surface/cycle-sketch.tsx:120` hand-writes `aria-expanded` on a `TugPressable`. Fold and Bullseye in `components/chrome/card-title-bar.tsx:1813,1924` still wrap `TugTooltip` by hand. Eyebrow styling is restated in `session-wheel-turn.css:64`, `settings-keymap-body.css:63` and `cards/cards-card.css:327`. **(reported)**

---

## Decisions {#decisions}

**[B01] Code with no user is deleted.** That covers the unused exports of audit [F11] and of [F01] here, and the 107 unread tokens. A gallery-only module stays only if its gallery page is one the gallery brief kept as the sole manual exercise of a mechanism the app uses.

**[B02] An environment hook with no caller is deleted with its line in the guide's checklist.** `useCardActive`, `useCardFolded` and `usePageVisibility` come back when something needs them. A checklist that prescribes hooks nothing uses teaches the wrong habit.

**[B03] `TugInput`'s chain contract is removed.** It has no adopter, no composition guard, and commits twice. The control-contracts brief built it ahead of need; `TugComboBox` keeps its own. If the combo box shows the same double commit on Enter then blur, that is fixed there under the refinement brief's rule for a bug found inside a component being edited.

**[B04] The new props take the vocabulary table's spellings.**
- Secondary text is `description`; `detail` goes from `TugInlineAlert`, `TugKeyValueRow` and `TugEdgePill`, whose tooltip string becomes `tooltip`.
- `TugEdgePill`'s `{label, onPress}` object stops being called `action`.
- `TugFoldHeader` takes `open` and `onOpenChange`.
- `TugSettingsRow`'s `subcaption` becomes `description`.
- `PromptEntryDelegate` becomes a `…Handle`.
- `volume="eyebrow"` is added to the table's volume row.
Each rename is complete in one change, with no alias.

**[B05] The sheet's shade-height key gets its own name.** `componentStatePreservationKey` means a `bag.components` entry everywhere else; in `sheet-content.tsx` it names a tugbank fraction. That prop is renamed so one name means one store, and `shade-height.ts` and `session-placard.tsx` take the same spelling.

**[B06] The guide is made true.** Each contradiction of audit [F13] is resolved toward what the code does and the checker holds, and the leftover "Scope Boundary (This Pass)" section goes. The laws of [F02] are corrected to name what exists.

**[B07] Menu items and the funnel: the laws are made to agree, and the code follows.** `tuglaws/commands.md` and `tuglaws/menus.md` disagree on whether a menu item may dispatch a registry command on the chain directly. [L30] is the senior statement: a command goes through `dispatchCommand`. `menus.md` is corrected, and a menu item naming a registry command takes that path; an item whose action is currency, not a command, dispatches as it does now.

**[B08] The file-wide `exhaustive-deps` disables become line-scoped.** Each of the thirteen split hooks keeps a suppression only on the line that needs one, with its reason, as the old files had.

**[B09] The loosened settle in `at0335` is explained or reverted.** If the two-frame settle passes on the split code, it goes back. If it does not, the split changed timing, and that is a defect to fix in the list view, not in the test.

**[B10] The hand-made copies of [F03] adopt the primitives, and the two outside token overrides the run added become props.** Tab order and focus stops are unchanged.

**[B11] No behaviour changes.** Deletions, renames and documents only, apart from [B03]'s combo-box fix if it is found, and [B09] if it finds a defect; each is named in the commit message with a test.

---

## Open Questions {#open-questions}

- The new name for `TugEdgePill`'s action object, and for the sheet's shade-height key. Both are spelling choices the vocabulary table should gain a row for; the arc proposes one each and the user's eye is wanted.
- Whether `TugKeyValueRow`'s middle cell is "secondary text" at all. If it is a third column of data, `description` is the wrong word and the table needs a new one.

---

## Non-goals {#non-goals}

- **The 223 selectors reaching into library classes.** Audit [B05].
- **Deeper decomposition of the list view.** Audit [B06].
- **New tests for behaviour.** The repairs arc owns those; this arc tests only what it changes.
- **Checker rules.** The enforcement arc lands first so these renames and deletions are held when they land.

---

## Exit {#exit}

**An arc**, `library-cleanup`. A likely shape: confirm each reported finding (audit [B03]); deletions first, since they shrink what the renames touch; the vocabulary renames with the table's new rows; the sheet key; the lint suppressions and `at0335`; the adoptions of [B10]; then the guide and the other laws, last, so they describe the code as it ends.
