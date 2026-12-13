<!-- tug-brief: afd53a9a -->
# Library names, stage 4: look and condition

**Purpose:** Nine words name how a component is drawn and three name what condition it is in, and the same word means different things on different components. This stage gives the look two words and the condition one.

---

## Purpose {#purpose}

Rename stage 4 of the roadmap in `briefs/component-library-baseline-brief.md`, the owed piece "look and condition axes". The baseline brief marked this the stage with the most judgement, to be made after the earlier stages were lived with. The findings and shared rulings are in that brief; labels below prefixed *baseline* are its own. [B01] and [B02] were put to the user and confirmed as proposed. The rest are applications of them, or of the vocabulary table, made in writing this brief; [B06] and [B07] settle pieces earlier stages left here.

---

## Evidence {#evidence}

Paths are under `tugdeck/src/components/tugways/`. Read from the source after `library-adopt-1` joined; call sites were not counted.

**[F01] The look words and what each holds.** **(verified, from the declarations and their unions)**

| Word | On | Values | What it is |
|---|---|---|---|
| `layout` | `TugBadge`, the base button, `TugKeyValueRow`, `TugPopupList`, `TugSettingsGroup` and its parts, `TugSlider`, `TugStateLine` | `single`/`label-top`, `inline`/`stacked`/`grid`, `popup`/`inline`/`flush`/`fill`, `line`/`fill` | how the parts are arranged |
| `variant` | `TugAccordion`, `TugBox`, `TugListRow`, `TugRadioGroup`, `TugTooltip`, `TugInlineDialog`, `TugProgressIndicator` | `separator`/`outline`/`inset`/`plain`, `plain`/`bordered`/`filled`/…, `flush`/`pill`, `bar`/`notice`, `ring`/`bar`/`pie`/… | the treatment of the frame, or which drawing |
| `kind` | `TugPopupList` | `log`/`state`/`item`/`wide` | width and rhythm, by its own docblock |
| `kind` | `TugStateLine`, `TugSlotBadge`, `TugFileChooser` | `empty`/`busy`/`error`, `stack`/`split`, directory/file | what the content is |
| `shape` | `TugSeal` | `ring`/`tile` | the frame |
| `shape` | `TugProgressIndicator`, the pulsing dot | `dot`/`diamond` | the mark's geometry, beside a `variant` |
| `look` | `TugPressable` | `bare`/`link` | the frame |
| `face` | `TugLinearGauge` | `bar`/`rail` | the frame |
| `chrome` | `TugModalPanel` | `alert`/`plain` | the frame |
| `presentation` | `TugListView`, `TugSheetFace` | `default`/`rail`, … | already a table row |
| `subtype` | the base button, `TugBlockFoldCue` | `text`/`icon`/`icon-text` | what the button holds |

**[F02] The condition words.** **(verified)**

| Word | On | Values |
|---|---|---|
| `state` | `TugProgressIndicator` and its glyphs | `running`/`paused`/`stopped`/`completed`/`aborted` |
| `state` | `TugListRow`, `TugSessionRow` | `struck`/`dimmed`, a table row |
| `state` | `TugSlot`, and `states` on `TugSlotLayout` | `rest`/`outlined`/`filled`, "per-slot resting look" by its own docblock |
| `status` | `TugStepRow` | `pending`/`active`/`busy`/`paused`/`error`/`done` |
| `status` | `TugStatusMark` | a string |
| `status` | `TugSheetActions` | a node: a slot, not a condition |
| `activity` | `TugSessionRow`, the activity line | a node: a slot, not a condition |
| `phase` | `TugProgressIndicator` | a caller's string, written as `data-phase` and looked up in the caller's `phaseVisual` and `phaseLabels` |

**[F03] `TugQuietLine` was left here by stage 1.** It takes `label` (the bold verb), `subject` ("the muted detail after the label") and `meta` ("optional second line — exit code, elapsed time, token count"). The table removes `subject` and `meta` as secondary text, and the allowlist still holds both. **(verified)**

**[F04] `borderless` has opposite defaults.** False on `TugInput`, true on `TugMessageEditor`, and `TugTextEditor` takes it too. Stage 2 left it here as a look. **(verified at the first two)**

---

## Decisions {#decisions}

**[B01] The look has two words: `layout` is how a component's parts are arranged, and `variant` is the treatment of its frame or which of its drawings it shows.** `TugPressable`'s `look`, `TugLinearGauge`'s `face`, `TugModalPanel`'s `chrome` and `TugSeal`'s `shape` become `variant`. `TugPopupList`'s `kind`, which its own docblock calls a width and rhythm variant, becomes `variant`; the popup list already has a `layout`, so the two then mean what they say. `kind` stays only where it names what the content is (`TugStateLine`, `TugSlotBadge`, `TugFileChooser`), and `presentation` stays as the table rules it. The table's sentence "`variant` stays where it names a layout" is replaced by this rule. Rejected: `variant` for every visual choice, which leaves no word for a component with both an arrangement and a treatment.

**[B02] The condition has one word: `state` is the condition of the thing a component shows.** `TugStepRow`'s and `TugStatusMark`'s `status` become `state`. A prop named `status` or `activity` that takes a node is a slot, not a condition, and keeps its name (`TugSheetActions`, `TugSessionRow`, the activity line). Rejected: `status` for the lifecycle of work beside `state` for a control's own condition, which is a finer split than any caller has needed.

**[B03] `TugSlot`'s `state` becomes `variant`, and `TugSlotLayout`'s `states` becomes `variants`.** Its own docblock calls it a resting look, so [B01] owns it, not [B02].

**[B04] `TugProgressIndicator`'s `shape` stays.** The indicator's `variant` already says which glyph it draws, and `shape` is the geometry of that glyph's mark, a second axis the component genuinely has. [B01]'s rule leaves it because the frame word is taken.

**[B05] `subtype` stays.** It names what a button holds (text, an icon, or both), which is neither an arrangement nor a frame. It is on the base button and the fold cue only, and the public buttons choose it for their callers.

**[B06] `TugQuietLine`'s `subject` becomes `description`.** Its docblock calls it the muted detail after the label, which is the table's definition of `description` word for word. `meta` is [the open question](#open-questions).

**[B07] `borderless` becomes `showBorder`, each default kept.** Stage 2's rule ([B01] of `briefs/library-names-2-brief.md`) applies: a border is a part drawn or not. `TugInput` defaults to `true`, `TugMessageEditor` to `false`, and `TugTextEditor` keeps whatever it draws today. The opposite defaults then read as what they are, a per-component default, and nothing drawn moves.

**[B08] Data attributes and part classes follow the props they echo.** The user's ruling for rename stage 5, applied here: `data-kind` on the popup list becomes `data-variant`, `data-state` on the slot becomes `data-variant`, and so on for each rename in this stage, with every stylesheet and test that selects on them moving in the same change.

**[B09] Every rename is complete in one change with no alias, and nothing a user sees moves.** Baseline [B07] and [B10]. The vocabulary table gains "Layout", "Variant" and "State" rows naming the removed spellings, the census snapshot is regenerated, and the checker refuses the removed spellings.

---

## Open Questions {#open-questions}

- **What `TugQuietLine`'s `meta` becomes.** It is a second line of facts under the row, not the muted text after the name, so `description` is the wrong word, and the table has no row for it. The arc proposes one name and the user's eye is wanted before it lands.
- **`TugProgressIndicator`'s `phase` beside its `state`.** By [B02] a caller's condition is `state`, and `phase` is exactly that: a session's phase, looked up in the caller's tables. But the indicator's `state` is already taken by its playback (`running`, `paused`, …). One of the two has to move, and which is a ruling for the user: renaming playback frees `state` for the caller's condition, while keeping it leaves `phase` as the rule's one named exception.

---

## Non-goals {#non-goals}

- **`rounded` and `mono`.** Each has one meaning everywhere it appears.
- **`suppressOpen`, `neverDefaultButton`, `truncate`, `truncated`.** Singletons with one meaning each; baseline [B07] leaves true singletons alone.
- **The usage models.** Rename stage 6.

---

## Exit {#exit}

**An arc**, `library-names-4`, filling entry 6 of *Component library baseline*, after `library-names-3` has joined and been lived with. A likely shape: settle the two open questions with the user first; the look renames of [B01] and [B03]; the condition renames of [B02]; the quiet line and `showBorder`; the attributes that echo them; then the table rows, the checker's refusals and the regenerated snapshot.
