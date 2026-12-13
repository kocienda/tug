<!-- tug-brief: 4869f488 -->
# Library names, stage 3: collections and item identity

**Purpose:** A component that takes a list of choices names the list and identifies its entries in different ways from one component to the next: an item is known by `value`, `id` or `key`, and the same word `value` means an identity, a payload or a magnitude. This stage gives a collection one name and an item one way to be identified.

---

## Purpose {#purpose}

Rename stage 3 of the roadmap in `briefs/component-library-baseline-brief.md`, the owed piece "collections and item identity". The user's goal for the run: "are our names consistent throughout". The findings and shared rulings are in that brief; labels below prefixed *baseline* are its own. [B01] was put to the user and confirmed as proposed; [B02] and [B03] are applications of the vocabulary table and of [B01], made in writing this brief.

---

## Evidence {#evidence}

Paths are under `tugdeck/src/components/tugways/`. Read from the source after `library-adopt-1` joined; call sites were not counted.

**[F01] The item types and their fields.** **(verified, read from each interface)**

| Item type | Identity | Other fields that matter |
|---|---|---|
| `TugSegmentedControlItem` | `value` | becomes the control's `value` when chosen |
| `TugTabsItem` | `value` | becomes the tabs' `value` when chosen |
| `TugInlineDialogOption` | `value` | becomes the dialog's `selectedOption` when chosen |
| `TugComboBoxItem` | `value` | becomes the field's value when chosen |
| `TugPopupMenuItem` | `id` | `value` is the payload its `action` carries; `hint` is its muted text |
| `TugArcGaugeSegment` | `id` | `value` is the segment's magnitude |
| `TugWizardStep` | `key` | — |
| `TugContextMenuItem`, `TugEditorContextMenuItem`, `TugPopupButtonItem` | none | `value` is the payload their `action` carries |

**[F02] The collection prop is `items` on six components and something else on the rest.** `items` on `TugContextMenu`, `TugEditorContextMenu`, `TugPopupButton`, `TugPopupMenu`, `TugSegmentedControl` and `TugTabs`. `TugInlineDialog` takes `options` with `selectedOption`. Arrays that are not choices take nouns of their own: `steps` (`TugWizard`), `segments` (`TugArcGauge`), `parts` (`TugMetaRun`), `rows` (`TugPopupListGrid`, an array of elements), `spans` and `states` (`TugSlotLayout`). **(by the census and the declarations)**

**[F03] `hint` survives on a menu item.** The vocabulary table removed `hint` as secondary text in favour of `description`, and `library-adopt-1` renamed it on `TugPopupListRow`; `TugPopupMenuItem` still has it. **(verified)**

---

## Decisions {#decisions}

**[B01] An item whose choice becomes the control's value is identified by `value`; every other item is identified by `id`.** Segmented control, tabs, inline dialog options and combo box items keep `value`, because choosing one sets the control's own `value` and the two then read as the same thing. `TugPopupMenuItem` and `TugArcGaugeSegment` keep `id`. `TugWizardStep`'s `key` becomes `id`; `key` is also React's reserved prop, which is a second reason. A menu item's `value` stays the payload its action carries, and a gauge segment's `value` stays its magnitude: neither is an identity, so neither moves. Rejected: `id` everywhere, which would make every selection control translate between an item's `id` and its own `value` at every caller.

**[B02] A list of things the user chooses or acts on is `items`, and its entry type is `Tug<Name>Item`.** `TugInlineDialog`'s `options` becomes `items`, `TugInlineDialogOption` becomes `TugInlineDialogItem`, and `selectedOption` becomes `value`, the controlled value [B01] makes the chosen item's identity. Arrays that are not choices keep their nouns, which say what they hold better than `items` would: `steps`, `segments`, `parts`, `rows`, `spans`. `TugSlotLayout`'s `states` is left to rename stage 4, which rules on the condition axis.

**[B03] `TugPopupMenuItem`'s `hint` becomes `description`.** The table already ruled this; it was missed.

**[B04] Data attributes and part classes follow the props they echo.** The user's ruling for rename stage 5, applied here to what this stage renames, so stage 5 has less to chase: an attribute or class carrying `option` or `hint` for a renamed prop takes the new word in the same change, and the stylesheets and tests that select on it move with it.

**[B05] Every rename is complete in one change with no alias.** Baseline [B07]. Callers, tests and gallery pages move; the vocabulary table gains an "Item identity" row and a "Collection" row naming the removed spellings; the census snapshot is regenerated; and the checker refuses `options`, `selectedOption` and `hint` on the components that dropped them.

**[B06] Nothing a user sees moves.** Baseline [B10].

---

## Non-goals {#non-goals}

- **Whether a collection is passed as data or as children.** `TugRadioGroup`, `TugTabView` and `TugAccordion` take children; the components above take arrays. That is a usage model, and rename stage 6 rules on it.
- **`TugSlotLayout`'s `states`.** Rename stage 4.

---

## Exit {#exit}

**An arc**, `library-names-3`, filling entry 5 of *Component library baseline*, after `library-names-2` has joined and been lived with. A likely shape: the inline dialog's `items` and `value`; the wizard's `id`; the menu item's `description`; the attributes that echo them; then the table rows, the checker's refusals and the regenerated snapshot.
