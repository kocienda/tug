<!-- tug-brief: c1fd17ff -->
# Library names, stage 2: showing a part, and the leading slot

**Purpose:** The library spells "draw this part or not" three ways (`hide…`, `show…`, a bare noun) and the slot at a component's start six ways, while its end slot already has one name. This stage gives each one spelling.

---

## Purpose {#purpose}

Rename stage 2 of the roadmap in `briefs/component-library-baseline-brief.md`, the owed piece "show/hide booleans and the leading slot". The user's goal for the run: "are our names consistent throughout". The findings and shared rulings are in that brief; labels below prefixed *baseline* are its own. The five rulings below were put to the user and confirmed as proposed.

---

## Evidence {#evidence}

Paths are under `tugdeck/src/components/tugways/`. Read from the source at `541f47027`, after `library-adopt-1` joined. Call sites were not counted.

**[F01] Part visibility is spelled three ways, with defaults both ways.** **(verified, read at each declaration)**

| Prop | On | Default |
|---|---|---|
| `hideHeader`, `hideHeaderRule` | `TugSheetFace` (`tug-sheet/sheet-panel.tsx`), and as keys of the options `showSheet` and `TugAlertSheet` pass | part shown |
| `hideRule` | `TugSheetHeader` | part shown |
| `hideExternalIcon` | `TugLink` | part shown |
| `showValue` | `TugProgressIndicator` | part hidden |
| `showValue` | `TugSlider` | part shown |
| `showTicks` | `TugSlider` | part hidden |
| `showBrowse` | `TugFileChooser` | part shown |
| `showLevel` | `TugSlotBadge` | part shown |
| `arrow` | `TugTooltip` | part shown |
| `arrow` | `TugPopoverContent`, `TugConfirmPopover`, and the options of `useTugConfirm` | part hidden |

**[F02] `TugMetaRun`'s `lead` is a part-visibility switch spelled as a union.** `lead?: "rule" | "none"`, default `"rule"`, says whether a dividing rule is drawn before the run, with `@selector [data-lead="none"]`. **(verified)**

**[F03] The start slot has six spellings; the end slot has one.** `trailing` is the table's winner and is already the mirror on `TugListView`, `TugComboBox` and `TugInlineDialog`. **(verified)**

| Prop | On | What it holds |
|---|---|---|
| `leading` | `TugListRow`, `TugSheetActions`, `TugSheetScaffold` | already the winner |
| `leadingAccessory` | `TugComboBox` | a control before the field; its mirror is `trailing` |
| `leadingActions` | `TugInlineDialog` | controls on the title row; its mirror is `trailing` |
| `leadingContent` | `TugListView` | an un-indexed node above row 0; its mirror is `trailing` |
| `leadingIcon`, `trailingIcon` | `TugSlider` | nodes at each end of the track |
| `trailingIcon` | the base button, `internal/tug-button.tsx` | a node after the label |
| `lead` | `TugWizard` | a node above the checklist |

**[F04] Two regioned slots already follow a pattern.** `TugEntryShell`'s `toolbarLeading`, `toolbarCenter` and `toolbarTrailing`, and `TugTranscriptEntry`'s `headerTrailing`, name a region and then the end. **(verified)**

**[F05] `borderless` has opposite defaults.** False on `TugInput`, true on `TugMessageEditor`; `TugTextEditor` also takes it. **(verified at the first two)**

---

## Decisions {#decisions}

**[B01] Part visibility is `show<Part>`, with the default stated per component.** The same part then has the same name on every component, as `showValue` already does across two defaults. `hideHeader` becomes `showHeader`, `hideHeaderRule` `showHeaderRule`, `hideRule` `showRule`, `hideExternalIcon` `showExternalIcon`; the `show…` props keep their names. The sense inverts at every caller, as `TugBlockFoldCue`'s `collapsed` did to `open` in stage 1, and every default keeps what is drawn today. Rejected: "a boolean defaults to false", which keeps call sites bare but gives one part two names depending on a component's default.

**[B02] `arrow` becomes `showArrow`, keeping its two defaults.** It is a part drawn or not, so the rule has no exception. The options key on `useTugConfirm` moves with it.

**[B03] `TugMetaRun`'s `lead` becomes `showRule`, a boolean defaulting to true.** `"rule"` is `true`, `"none"` is `false`, and the drawing is unchanged.

**[B04] `leading` and `trailing` are the two ends of a component's main axis, whichever way it runs.** Every start-slot node of [F03] becomes `leading`, and the slider's and base button's `trailingIcon` become `trailing`. That covers `TugListView` and `TugWizard`, whose start sits above a vertical list. One pair of words is the whole rule; a separate word for block-start content was considered and rejected. The base button's public wrappers re-export the renamed prop.

**[B05] A component with more than one region keeps the region as a prefix.** [F04]'s spellings are the pattern and do not change. No component in this stage needs a new one.

**[B06] Options objects rename with their props.** The `showSheet` options and `TugAlertSheet`'s internal calls take `showHeader` and `showHeaderRule`; `useTugConfirm` takes `showArrow`. An options key is part of the surface a caller writes.

**[B07] Data attributes and class names stay as they are.** `[data-lead="none"]` stays the selector `TugMetaRun` writes from `showRule={false}`, and class names such as `.tug-popup-list-item-lead` stay. `library-adopt-1` left the attributes and classes that echo old prop names to rename stage 5, and this stage follows that precedent, so nothing a stylesheet or a test selects on moves.

**[B08] Every rename is complete in one change with no alias.** Baseline [B07]. Every caller, test and gallery page moves; the vocabulary table gains a "Part visibility" row and its "Trailing content" row becomes "Leading and trailing content", each naming the spellings removed; the census snapshot is regenerated; and the conformance checker refuses the removed spellings, as stage 1 made it refuse `onToggle` on the fold cue.

**[B09] Nothing a user sees moves.** Baseline [B10]. A default that would change what is drawn is a defect in the rename, not a choice.

---

## Non-goals {#non-goals}

- **`borderless`.** [F05]. It is a look, and goes to rename stage 4 with `rounded` and `mono`; its two defaults are left alone and recorded there.
- **`suppressOpen`, `neverDefaultButton`, `truncate`, `truncated`.** Negative or stateful booleans not about a part; rename stage 4.
- **`TugPaneBanner`'s `iconSlot` beside `icon`.** Part names; rename stage 5.
- **Data attributes and class names.** [B07]; rename stage 5.

---

## Exit {#exit}

**An arc**, `library-names-2`, filling entry 4 of *Component library baseline*. A likely shape: the visibility renames of [B01] to [B03], with options keys; the leading and trailing renames of [B04]; then the table rows, the checker's refusals and the regenerated snapshot, with the census's prop count before and after as the arc's report.
