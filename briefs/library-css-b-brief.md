<!-- tug-brief: e907c673 -->
# Library CSS, stage B: the picker's rows and the list token knobs

**Purpose:** The session picker restyles the list row from outside to get things every list wants (a trailing button that stays while its menu is open, a quieter or a stronger title, a heading band), and several lists reach into the row's and the list's tokens to set spacing the components never offered. This stage gives the list row those wants as props and turns the spacing into knobs the components offer on purpose.

---

## Purpose {#purpose}

CSS stage B of the roadmap in `briefs/component-library-baseline-brief.md`, the owed piece "picker rows and list token knobs". The findings and shared rulings are in that brief; labels below prefixed *baseline* are its own. [B01] was put to the user and confirmed as proposed; the rest apply it and were made in writing this brief.

---

## Evidence {#evidence}

Paths are under `tugdeck/src/components/`. From `bun run census:reach` and `bun run census:tokens` after `library-names-5` joined, and a reading of each rule.

**[F01] The picker's row wants.** In `tugways/cards/session-card.css`. **(verified, read at each rule)**

| Want | Rules |
|---|---|
| The trailing trash stays shown while its confirm popover is open, the pointer having left the row | two, one of them a duplicate outside the picker's scope |
| The trash paints its active look while its popover is open | two |
| A folded band's name and the Show more row's title read muted | two |
| The New session title reads at title weight | one |
| The project band is a heading: a lower height floor than the rows (3.25rem against 3.5rem), the surface background, and its leading and trailing cells sized to the name line | three, one setting `--tugx-list-row-min-height` |
| The New row's title, which has no dot, starts nearer the dot column | one, computed from two of the row's tokens |
| The trailing cells are spaced wider | one, setting `--tugx-list-row-trailing-gap` |
| The provenance badge drops its tint | one |

**[F02] Other lists reach the row and the list for spacing.** **(verified, from the reports)**
- `cards/cards-card.css` sets the row's padding, indicator gutter and leading width, the session row's name gap, leading inset and trailing pad, the content indent of nested rows, and the striping wash of its group and space headers: eight selectors and four token assignments.
- `tugways/cards/sheet-option-list.css` sets the row's block padding and the checkmark column.
- `tugways/cards/session-changes/session-changes-arc-fold.css` zeroes the row's inline padding and gutter.
- `jots/jots-card.css` zeroes the gutter and sets padding, and hides the list's key cursor while an editor in it has focus.
- `tugways/body-kinds/path-list-block.css` and `search-result-block.css` zero the list's end scroll padding, which `inset="none"` deliberately keeps; `library-adopt-1` left them here for that reason.

**[F03] Struck popup rows.** `arcs/arc-step-list.css` and `tugways/cards/session-card-telemetry-popovers.css` strike through and dim a done item's primary text. `TugPopupList` has no row state; `library-adopt-1` left them here. **(verified)**

**[F04] The law already gives the mechanism for spacing a host may set.** A knob is a token the library offers on purpose, declared by an `@knob` line in the library stylesheet that reads it, and `census:tokens` reports setting a knob apart from overriding a token (`tuglaws/library-use.md`, "Knobs and overrides"). **(verified)**

---

## Decisions {#decisions}

**[B01] `TugListRow` gains a prop for each want, and the band becomes a row variant.** Each want of [F01] recurs on other lists, so it belongs to the row. Rejected: ruling them picker-specific and leaving them counted.

**[B02] A held trailing reveal.** `trailingReveal` gains a way to hold the trailing cell shown while a menu or popover it opened is up. The row learns this from the open state of what it holds where it can, so a caller does not mirror it; where it cannot, the caller says so by prop. Both picker rules go, including the duplicate outside the picker's scope.

**[B03] A button draws its active look while its popover is open.** The trash's paint is the button's own state, not the picker's: a button that opened a popover shows it as pressed until the popover closes. This is a change to the base button and is drawn in its gallery page.

**[B04] The row title takes a volume.** `TugListRow` takes `titleVolume`, from the label's volume scale (`TugLabelVolume`), so a muted folded band, a muted Show more row and a strong New session row are each one prop. The part-first rule of stage 5 gives the name.

**[B05] The heading band is `variant="heading"` on `TugListRow`.** Its height floor, surface and cell sizing are the variant's rules. Stage 4 made `variant` the treatment of a component's frame, which a heading row is.

**[B06] The New row's title column is the row's reserved leading column.** The row already reserves the glyph column (`TugListRowGlyphState` is `shown | reserved | none`); the New row reserves it instead of computing a nudge.

**[B07] Spacing a host may set becomes declared knobs, and the rest becomes props.** Each token of [F02] is ruled one or the other: a value a host tunes for its own density (row padding, trailing gap, gutter, name gap, leading inset, popup row height) is declared an `@knob`; a value that encodes a treatment (zeroed gutter and padding on a flush list, nested-row indent, header striping) is a prop or a variant of the list. The jots list's hidden key cursor while an editor has focus is a list rule, since every list whose row holds an editor wants it.

**[B08] The list view's end scroll padding is its own prop.** `inset="none"` keeps it on purpose, so the two path and search lists say they want none with a prop of its own rather than a token set from outside.

**[B09] A popup list item takes `state`.** `TugPopupList`'s item takes the table's row state, `struck | dimmed`, and the two done-item rules of [F03] become the prop.

**[B10] The badge's untinted look is an existing emphasis or a new one.** The arc confirms whether a badge emphasis already draws an untinted provenance mark; if not, the badge gains it, and the rule goes.

**[B11] Nothing a user sees moves.** Baseline [B10]. Each new prop lands with its gallery case, and the picker's, the Cards card's and the sheets' app-tests are the verdict.

---

## Non-goals {#non-goals}

- **The session transcript's list.** Its row gap, padding and the pending-dialog dimming are CSS stage C.
- **The rest of the popup list's reach** (lead column width, item padding). CSS stage D; only [B09]'s row state lands here, because `library-adopt-1` sent it here.
- **The masthead's row.** CSS stage A.

---

## Exit {#exit}

**An arc**, `library-css-b`, filling entry 10 of *Component library baseline*. A likely shape: the held reveal and the button's open look; the title volume, the heading variant and the reserved column, with the picker moved onto them; the knob and prop rulings of [B07] with the Cards card, the sheets, the arc fold and the jots list moved; the end scroll padding; the popup item's state; then the census before and after as the report.
