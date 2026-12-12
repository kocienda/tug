<!-- tug-brief: b15b3871 -->
<!-- brief-skeleton v1 -->

# State one vocabulary for the component library and have the checker hold it

**Purpose:** The authoring guide's vocabulary table does not reach the places where the library's prop names have drifted, and its chain rule forbids what nine in ten button call sites do. The guide should state one vocabulary and the amended chain law, and `audit:components` should check them, before any other arc of this run touches a component.

Shared findings and the behaviour rule are in `briefs/component-library-refinement-brief.md` (cited below as the direction brief).

---

## Purpose {#purpose}

The user asked to "survey the whole and develop new APIs and conventions that can serve the code and its usages better", and ruled that the law goes first so every later arc has one vocabulary to conform to.

---

## Evidence {#evidence}

All of these were reported by a read-only pass that cited lines and were not re-checked; paths are under `tugdeck/src/components/tugways/`.

**[F01] `emphasis` has four unrelated value sets.** Fill style on the button and badge (`internal/tug-button.tsx:76`, `tug-badge.tsx:39`); `"default" | "ghost"` on the choice and option groups (`tug-choice-group.tsx:70`); `"default" | "tile"`, a layout, on the radio group (`tug-radio-group.tsx:82`); type weight on the label (`tug-label.tsx:64`).

**[F02] Size is not one scale everywhere.** Pixel numbers at `tug-disclosure.tsx:36` and `tug-progress-indicator.tsx:321`; `displayWidth` at `tug-sheet.tsx:852`; CSS strings and raw numbers on the separator, slider, sparkline and badge. `TugLabelSize`'s `8xs` to `8xl` scale was a choice the consolidation made and is not drift.

**[F03] Types named `…Role` type props named `…tone`.** `TugProgressIndicatorRole` (`tug-progress-indicator.tsx:251`), `TugInlineDialogIconRole` (`tug-inline-dialog.tsx:101`), `TugSheetIconRole` (`tug-sheet.tsx:762`), `GaugeFillRole`. The button writes `data-tug-role` where every other control writes `data-role` (`internal/tug-button.tsx:1281`).

**[F04] Six smaller axes each have two or more spellings.** Commit timing: `commitOnEnter` boolean, `commit="live"|"deferred"`, `commitOnEnter="act"`. Columns: a number on radio, `"equal"|"proportional"` on choice. Item tooltip: `tooltip` + `tooltipShortcut` on choice, `title` on option and icon button. Selection mark: `selectionStyle` on the dialog button, `selectedGlyph` on the list row. Secondary text: `description`, `message`, `detail`, `subject`, `meta`, `preview`, `hint`, `qualifier`. Trailing content: `trailing`, `actions`, `accessory`, `controls`, `trailingContent`. Toast position: `position` on the bulletin, `placement` on the pane bulletin.

**[F05] "Delegate" names two opposite things.** A consumer's object the component calls: `TugCardDelegate`, `TugAppDelegate`, `TugSheetDelegate`, `TugBannerDelegate`, `TugFilterFieldDelegate`, `TugListViewDelegate`. A ref handle the component exposes: `TugTextEditorDelegate`, `TugTextCardEditorDelegate`, `TugCodeViewDelegate`. Eight other components call that handle `…Handle`. Delegate methods are named three ways inside one interface (`willDisplay`, `onSelect`, `estimatedHeightForKind` in `tug-list-view.tsx:488-546`).

**[F06] The state-preservation key has five spellings.** `componentStatePreservationKey` (two mechanisms under one name), `persistKey` (`tug-sheet.tsx:960`), `preserveState` (`tug-text-editor.tsx:845`), `scrollKey` and `heightLedgerKey` on the list view.

**[F07] The guide's chain rule does not match the code.** `tuglaws/component-authoring.md` near line 596 prohibits callback props for user interactions; 223 of 255 `TugPushButton` call sites pass `onClick` (direction [F07]).

**[F08] Plan tags and history remain in source.** `Spec S02` at `tug-filter-field.tsx:123,468`; `[P##]`, which the guide defines as a palette reference, used as a focus-plan tag in about seven controls; history in the docstrings of `tug-status-mark.tsx`, `tug-section-label.tsx` and `tug-popup-button.tsx`. Seven stylesheets lack the `@tug-pairings` header the guide requires.

**[F09] The component checklist has no item for the environment.** `tuglaws/component-authoring.md:1446-1481` says nothing of card or app lifecycle, state preservation, zoom or reduced motion.

---

## Decisions {#decisions}

**[B01] The guide gains the amended chain law, in the user's words.** Chain dispatch for commands, meaning anything a menu item or a chord could also trigger; `onClick` for a press private to its view (direction [B03]). The checker's callback rule and its allowlist are rewritten to match, so a private-press `onClick` on a button is no longer an allowlisted exception.

**[B02] Each drifted axis gets one winner, chosen as the consolidation chose: the most-used spelling wins unless it is ambiguous.** The winners go into the guide's vocabulary table and the shared types module. Where the consolidation already made a choice ([F02] on `TugLabelSize`, `role` and `tone`), that choice stands.

**[B03] `…Handle` names what a component exposes through `ref`; "delegate" names an object the consumer supplies.** Eight handles against three settle the first half ([F05]). A delegate's methods are named for the component and the moment, `<noun>Will<Verb>` and `<noun>Did<Verb>`, as `TugCardDelegate` and `TugFilterFieldDelegate` already are. The guide says when a delegate is the right shape: several related moments of one conversation, where callback props would number four or more.

**[B04] This arc writes the law, the checker rules and the ratchet; it renames nothing that a later arc owns.** Each new rule enters `audit:components` with an allowlist of today's violators that may only shrink. The arc owning a component clears that component's entries: buttons in `button-action-contract`, groups and text entry in `control-contracts`, the three large files in their split arcs, and so on. This arc itself fixes only what no later arc owns: the `…Role` type names and `data-tug-role` of [F03], and the source hygiene of [F08].

**[B05] The checklist gains the environment items.** One line each for card and app lifecycle, dismissal of a transient surface, state preservation, zoom and reduced motion ([F09]), pointing at the hooks `environment-kit` will supply. Until that arc lands the lines name the law and not a hook.

**[B06] No behaviour changes in this arc.** It is text, types, attribute names and a checker. Renaming `data-tug-role` touches the selectors and tests that read it and nothing a user sees.

---

## Open Questions {#open-questions}

- **What word replaces `emphasis` on `TugLabel` and on the radio group's `tile`?** `emphasis` keeps its most-used meaning, fill style. The label's weight scale is the library's most-used prop outside buttons (33 app files), so its new word is worth the user's eye; the arc proposes one from the guide's own language and the rename itself is done here, since no later arc owns the label.

---

## Non-goals {#non-goals}

- **Converting buttons to chain dispatch.** Rejected by direction [B03].
- **A single name for semantic colour.** Rejected by the consolidation and not reopened.
- **Renaming props on components a later arc owns.** [B04]; doing it here would have two arcs editing the same call sites.

---

## Exit {#exit}

An arc. First steps, roughly: read the guide's current vocabulary table and the checker's rules; count each axis of [F04] to pick winners; write the table, the chain law and the delegate and handle rules into `tuglaws/component-authoring.md`; add the checker rules with their allowlists; do the renames of [F03] and the hygiene of [F08]; add the checklist lines. `just lint` green is the verdict.
