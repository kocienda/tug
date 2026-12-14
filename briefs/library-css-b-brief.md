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

*Settled in the arc:* the scale's `strong` is bold, where the picker's rule set semibold, so the New session title steps from 600 to 700. That one weight is the cost of the prop; adding a semibold volume to the label for one row was the alternative and was not taken. The folded band's name, which is `children` rather than `title`, becomes the row's `TugListRowTitle` with the label's own `volume`, so it reads muted by the same rule.

**[B05] The heading band is `variant="heading"` on `TugListRow`.** Its height floor, surface and cell sizing are the variant's rules. Stage 4 made `variant` the treatment of a component's frame, which a heading row is.

**[B06] The New row's title column is the row's reserved leading column.** The row already reserves the glyph column (`TugListRowGlyphState` is `shown | reserved | none`); the New row reserves it instead of computing a nudge.

*Settled in the arc:* the row reserved that column only beside a selection glyph, which a selected New row would then draw. So `selectedGlyph` gains `blank`, the column reserved and never drawn, and both New rows (the grouped picker's and the flat list's) take it. The title now starts on the mark column rather than the nudge's 0.2rem plus `space-xs` past the padding: that is the alignment the decision asks for, and it moves the New titles right by the column's width.

**[B07] Spacing a host may set becomes declared knobs, and the rest becomes props.** Each token of [F02] is ruled one or the other: a value a host tunes for its own density (row padding, trailing gap, gutter, name gap, leading inset, popup row height) is declared an `@knob`; a value that encodes a treatment (zeroed gutter and padding on a flush list, nested-row indent, header striping) is a prop or a variant of the list. The jots list's hidden key cursor while an editor has focus is a list rule, since every list whose row holds an editor wants it.

*Settled in the arc:* the knobs are the row's trailing padding (`--tugx-list-row-padding-inline-end`), its indicator gutter, its leading cell width, its trailing gap and its selection glyph's margins, the session row's name gap and the popup list's row height. The treatments are `TugListRow`'s `indent` (a length, forwarded by `TugSessionRow`), its `inset="none"` (no inline padding and no gutter at any density, for the arc join's path rows), and a `minHeight="field"` floor for the Cards workspace header, which held its rename field's height on its content column. Header striping became two stripe parities a striped list's delegate answers, `heading` and `section-heading`, ruled bands whose washes, rule and ground are the list's knobs. Cards sets a knob on the zeroed gutter rather than taking `inset="none"`, because its rows keep their inline padding.

**[B08] The list view's end scroll padding is its own prop.** `inset="none"` keeps it on purpose, so the two path and search lists say they want none with a prop of its own rather than a token set from outside.

**[B09] A popup list item takes `state`.** `TugPopupList`'s item takes the table's row state, `struck | dimmed`, and the two done-item rules of [F03] become the prop.

**[B10] The badge's untinted look is an existing emphasis or a new one.** The arc confirms whether a badge emphasis already draws an untinted provenance mark; if not, the badge gains it, and the rule goes.

*Settled in the arc:* one exists. `emphasis="outlined" role="inherit"` draws a transparent badge in the row's own ink, and the `terminal` mark takes it. The picker's rule inherited the border at full ink; the emphasis draws it at 30%, which is the quiet mark the rule's comment asked for.

**[B11] Nothing a user sees moves.** Baseline [B10]. Each new prop lands with its gallery case, and the picker's, the Cards card's and the sheets' app-tests are the verdict.

*Settled in the arc:* two app-tests are red at the arc's base, proven by a probe with the whole arc reversed: `at0801` reads the Arcs card's empty `.arcs-section` at 0px where its recording has 12px, and `at0756`'s join blocker draws no Resolve button. Neither is this arc's doing, and the arc fixes both in its verdict step rather than carrying them.

*The causes, as found:* `at0756`'s red was a product defect. `TugInlineDialog` renamed its header cluster from `actions` to `trailing`, and the join blocker passed `actions` through an object spread, which the type checker does not hold to the dialog's props, so the Resolve button vanished from every base-dirt blocker. The blocker now passes `trailing` as a named prop, so a later rename is a type error. `at0801`'s red was its own: it read each rail card as soon as the card's body existed, and for half a second after it mounts a card stands 0px wide, so the recording held the Arcs and Layout cards' sizes at a frame nobody sees and every run raced the pane's arrival. The test now waits for each card to stand in its pane, and reads the Arcs and Layout shells without their box size, which follows the rail's width as the deck settles; every other property it recorded is still read.

---

## Non-goals {#non-goals}

- **The session transcript's list.** Its row gap, padding and the pending-dialog dimming are CSS stage C.
- **The rest of the popup list's reach** (lead column width, item padding). CSS stage D; only [B09]'s row state lands here, because `library-adopt-1` sent it here.
- **The masthead's row.** CSS stage A.

---

## Exit {#exit}

**An arc**, `library-css-b`, filling entry 10 of *Component library baseline*. A likely shape: the held reveal and the button's open look; the title volume, the heading variant and the reserved column, with the picker moved onto them; the knob and prop rulings of [B07] with the Cards card, the sheets, the arc fold and the jots list moved; the end scroll padding; the popup item's state; then the census before and after as the report.
