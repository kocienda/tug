<!-- tug-brief: 0ce3c2c2 -->
# Library names, stage 5: part props, and the attributes that echo old names

**Purpose:** A prop that addresses one part of a component (its label, its accessible name, its class, its test hook) mostly follows one pattern, and a few do not. Behind the props, the data attributes and part classes still carry names the props gave up. This stage makes the pattern a rule and brings the attributes in line.

---

## Purpose {#purpose}

Rename stage 5 of the roadmap in `briefs/component-library-baseline-brief.md`, the owed piece "button text, test hooks, part class names". The findings and shared rulings are in that brief; labels below prefixed *baseline* are its own. [B03] was put to the user and confirmed as proposed. [B01] and [B02] read a rule out of what the code already does, and were made in writing this brief.

---

## Evidence {#evidence}

Paths are under `tugdeck/src/components/tugways/`. Read from the census and the declarations after `library-adopt-1` joined; call sites were not counted.

**[F01] Most part props already prefix the part.** **(verified, from the census)**

| Kind | Props |
|---|---|
| Visible text | `confirmLabel`, `cancelLabel` (`TugAlert`, `TugConfirmPopover`), `removeLabel`, `openLabel`, `dismissLabel`, `copyLabel`, `grabberLabel`, `collapsedLabel`, `expandedLabel`, `slotLabel`, `tickLabel`, `topLabel` |
| Accessible name | `itemsAriaLabel` (`TugInlineDialog`, `optionsAriaLabel` until rename stage 3) |
| Class | `anchorClassName`, `bodyClassName`, `chevronClassName`, `inputAreaClassName`, `inputClassName`, `labelClassName`, `middleClassName`, `overlayClassName`, `stepsClassName`, `toolbarClassName`, `trailingClassName`, `valueClassName` |
| Test hook | `inputTestId`, `replacementTestId`, `openTestId`, `dismissTestId` |
| Element id | `titleId`, `descriptionId`, `captionId`, `subcaptionId`, `identifierId` |

**[F02] Two props put the part last.** `TugBlockFoldCue`'s `ariaLabelCollapse` ("ARIA label when the click would collapse the block", that is, while it is expanded) and `ariaLabelExpand` (while it is collapsed), beside its own `collapsedLabel` and `expandedLabel`. **(verified)**

**[F03] `TugPaneBanner` takes `icon` and `iconSlot`.** `iconSlot` is a node for an indicator "that a static Lucide glyph can't express", sized to the 16px icon slot. The table makes `icon` a node already. **(verified at the declaration; the banner's `icon` type was not read)**

**[F04] Attributes and classes echo old prop names.** `library-adopt-1` left `data-has-controls` and the accordion's `fill="controls"` (a prop value) from the `controls` → `trailing` rename; stage 2 leaves `[data-lead="none"]` on `TugMetaRun` and `.tug-popup-list-item-lead`; and the cleanup arc left `data-row-layout` under `TugListView`'s `rowVariant`. They are read in `tug-accordion`, `tug-popup-list`, `tug-meta-run`, the arcs card and verb row, `cycle-rail.tsx`, the telemetry popovers' stylesheet and two tests. **(verified by a grep)**

---

## Decisions {#decisions}

**[B01] A prop that addresses one part of a component is the part's name followed by what it sets: `<part>Label`, `<part>AriaLabel`, `<part>ClassName`, `<part>TestId`, `<part>Id`.** [F01] shows this is already the library's habit; this stage writes it down as a table row and the checker holds it. The root takes the plain spelling: `"aria-label"`, `className`, `data-testid`, `id`.

**[B02] The fold cue's accessible names follow the rule.** `ariaLabelCollapse` becomes `expandedAriaLabel` and `ariaLabelExpand` becomes `collapsedAriaLabel`, so each pairs with the visible label shown in the same state. The swap of words is deliberate: the old names said what a click would do, and the new ones say which state they label, as `collapsedLabel` and `expandedLabel` already do.

**[B03] A component's data attributes and part classes follow its prop names.** An attribute or class takes the prop's current name, as `role` writes `data-role` and `tone` writes `data-tone`. The echoes of [F04] are renamed: `data-has-controls` to `data-has-trailing`, the accordion's `fill="controls"` to `fill="trailing"`, `data-lead` to the attribute `showRule` writes, `.tug-popup-list-item-lead` to `-leading`, and `data-row-layout` to `data-row-variant`. Every echo stages 2 to 4 leave behind is renamed here too. Stylesheets and tests that select on them move in the same change; nothing drawn changes. Rejected: treating attributes as internal, which leaves the CSS speaking the old vocabulary.

**[B04] `TugPaneBanner`'s `iconSlot` folds into `icon`.** If the banner's `icon` is a node, as the table rules, a node that is not a Lucide glyph is still an `icon`, and two props for one place is the inconsistency. If `icon` turns out not to be a node, it becomes one first.

**[B05] Every rename is complete in one change with no alias, and nothing a user sees moves.** Baseline [B07] and [B10]. The table gains a "Part props" row; the checker refuses a part prop with the part last, and an attribute whose name does not match the prop that writes it where the checker can read both; the census snapshot is regenerated.

---

## Open Questions {#open-questions}

- **How far the checker can verify [B03].** Matching an attribute to the prop that writes it is easy where the prop is written straight to `data-<name>`, and hard where a component computes an attribute. The arc says which it checks and leaves the rest to review.

---

## Non-goals {#non-goals}

- **Removing part test hooks.** They follow the rule and stay; whether a test should reach a part that way is not a naming question.
- **The usage models.** Rename stage 6.

---

## Exit {#exit}

**An arc**, `library-names-5`, filling entry 7 of *Component library baseline*, after `library-names-4` has joined and been lived with. A likely shape: the table row and the checker's part-prop rule; the fold cue and the banner; then the attribute and class renames, one component at a time with their stylesheets and tests, ending with a sweep for echoes the earlier stages left.
