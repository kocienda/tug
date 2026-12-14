<!-- tug-brief: bb533c37 -->
# Library CSS, stage D: the text editor's hosts, the buttons and the popup list

**Purpose:** Feature code reaches into `TugTextEditor` to flatten its frame, redraw its focus and drop rings and lift its height cap. It reaches into the buttons to change their fill while focus cycles, their label case, their type size and their tooltip anchor. It reaches into `TugPopupList` to size its leading column and its items. This stage gives each of those wants a prop or a declared knob, so the hosts stop restyling the inside of a primitive.

---

## Purpose {#purpose}

CSS stage D of the roadmap in `briefs/component-library-baseline-brief.md`, the unbriefed piece "text editor hosts, buttons, popup list". The findings and shared rulings are in that brief; labels below prefixed *baseline* are its own, and *stage C* refers to `briefs/library-css-c-brief.md`. The user was not asked about this stage's rulings: every decision below was made in writing the brief, by the vocabulary the rename stages settled, and is the user's to overturn before the arc opens.

---

## Evidence {#evidence}

Paths are under `tugdeck/src/components/`. From `bun run census:reach` and `bun run census:tokens` after `library-css-b` joined, and a reading of each rule.

**[F01] Text editor hosts.** **(verified)**

| Host | What it does from outside | Selectors |
|---|---|---|
| `jots/jots-card.css` | Takes the frame away with `!important` (border transparent, radius 0 on the host and on `.cm-editor`), drops the key-view outline, lifts the `.cm-scroller` cap to `none`, and sets a four-row floor on `.tug-message-editor` | 5 |
| `tugways/cards/prompt-entry.css` | Drops the editor's drop ring, because CodeMirror paints over its sides inside a flush host, and redraws it as an `::after` over the input area | 3 |
| `tugways/chrome/session-question-dialog.css` | Paints the full focus ring (border and outline) on a focused freetext or decline field, however the focus arrived | 2 |
| `tugways/cards/session-card.css` | Caps `.cm-scroller` at a fraction of the card, and at a line count while landing | 2 |

The editor already has `showBorder`, `focusStyle` (`background | ring`, where `ring` changes only the border colour) and `maxRows`. Its cap is `--tug-text-editor-max-rows` rows on `.cm-scroller`.

**[F02] Button reach, by want.** **(verified)**
- **Fill while focus cycles.** `prompt-entry.css` restyles a filled action or danger submit button to the outlined tokens under `[data-cycling="true"]`, and again under `[data-shade-open="history"]` with the keyboard engaged, unless the button holds the cursor: eight selectors.
- **Plain-case labels.** `devtools/log-inspector.css` and `tugways/cards/text-card.css` set `text-transform: none` on a push button, against its uppercase default.
- **Small type at the ordinary size.** `tugways/cards/session-load-control-bar.css` sets two push buttons' `font-size` from `--tug-button-xs-font-size`; `library-adopt-1` sent these here because `size="xs"` also changes height and padding. `overview/overview-card.css` sets an `sm` icon button's SVG to 16px.
- **Hide a neighbour while a button is engaged.** `session-card-z1b.css` (two) and `overview-card.css` (one) hide a separator while the copy cluster's button is hovered, focused or confirming.
- **Position a tooltip-bearing icon button.** `tugways/body-kinds/json-tree-block.css`, `side-question-overlay.css` and `session-placard.css` position `.tug-icon-button-tooltip-anchor` absolutely, because a caller's class lands on the button inside the anchor and not on the box that sits in the layout.
- **Singles.** `arcs/arc-verb-row.css` zeroes the icon-text gap while a label is hidden; `card-slot-badge.css` pads a text button square; `blocks/block-header.css` sets a margin through a `:not([class*=…])` selector, which is placement in substance but not in shape; `session-card-telemetry-renderers.css` trims an occupant action's block padding; `session-question-dialog.css` draws a disabled button at full ink while it stands for the chosen option.

**[F03] The places mark inverts an icon button.** `layout/layout-places.css` fills the icon button on hover and on the key cursor, sets the slot badge's fill, accent and stroke for that state, and overrides `--tugx-focus-ring` with the accent: three selectors and four library-token overrides (`--tugx-focus-ring`, `--tugx-slot-badge-fill`, `-accent`, `-stroke`). `cards/cards-slot-badge.css` overrides `--tugx-slot-badge-fg` and `-lit-fill`. **(verified)**

**[F04] Popup list reach.** **(verified)**
- The leading column: `arcs/arc-step-list.css` and `tugways/cards/session-card-telemetry-popovers.css` centre it and set its width from a token of their own.
- Item spacing and type: `arcs/arcs-card.css` sets item padding; the arc popover sets the items' font size and the sans family on everything but the title.
- The arc popover sets the row-height knob and its min and max width in one rule, so the placement half is counted with the knob; and it makes the footer actions fill the footer.
- The struck and dimmed rows went to stage B and are not counted here.

---

## Decisions {#decisions}

**[B01] The editor's frame is a `variant`.** `TugTextEditor` takes `variant`: `field`, the default and today's look, `borderless`, which takes over `showBorder={false}`, and `flush`, which draws no border and no radius and sits in a host whose frame is the field. `showBorder` goes, completely and with no alias (baseline [B07]). Stage 4 made `variant` the frame treatment, which this is.

**[B02] A flush editor draws its own rings where CodeMirror cannot cover them.** The focus and drop rings of a `flush` editor are drawn over the substrate, as the prompt entry's `::after` draws the drop ring today, so the prompt entry's three rules go. The jots card's dropped key-view outline and the entry shell's inset ring are read side by side. If they are one want, `flush` draws it. If they are two, the arc names which one `flush` takes and leaves the other as a prop.

*Settled in the arc:* they are two wants. The entry shell rings a parked editor inset; the Jots well never rings its editor, because the list's ring and the caret are that card's only keyboard carriers. `flush` takes the entry shell's: it withdraws every mark the focus language puts on its host and draws the parked key-view ring and the drop ring on its own `::after` overlay, inset and four-sided. The Jots well's want is `showFocusRing={false}` (part visibility, default shown), which withholds the key-view ring on any variant. The entry shell's own frame and ring rules went with the prompt entry's, since every editor a shell hosts (the composer, the find bar's query, the Overview composer) is now `flush`.

**[B03] `focusStyle="ring"` draws the full ring.** A ring-style editor paints the border and the outline when it is focused, whether by mouse or by keyboard, which is what the question dialog's rule does. The dialog's two selectors go. Any other `ring` caller gains the outline: the arc lists them, and this brief names the change as baseline [B10] requires.

*Settled in the arc:* the ring is drawn in `--tugx-focus-ring`, the dialog's colour, and a ring-style editor keeps the focus wash the background style draws, because the dialog's fields wore that wash and a focused field puts the accent in the ring and the wash on the key axis. The only other `ring` caller is the text editor's gallery page, whose ring changes from a cool-accent border alone to the full accent ring over the wash. The question dialog's fields now pass `variant="field"` and `focusStyle="ring"`.

**[B04] The editor's cap and floor are a prop and a knob.** `maxRows` takes `"none"` for an editor that grows without limit, which is the jots well. The cap is declared as a knob, `--tugx-text-editor-max-height`, defaulting to `maxRows` rows; the session card sets it on its own class (stage C [B05]), with its fraction and its landing line count. `TugMessageEditor` takes `minRows`, and the jots well passes 4.

*Settled in the arc:* the session card's landing cap multiplies the editor's measured line box, and a custom property's `var()`s resolve where it is declared, so the editor now publishes `--tugx-editor-line-box` on its host wrapper beside `--tug-text-editor-row-height` rather than on `.cm-editor`. The card sets the knob on the composer's own class, `tug-prompt-entry-editor`, which the prompt entry gives its editor. `minRows` counts measured rows, as the Jots well's floor did; absent, the message editor keeps its old floor.

**[B05] A filled button's fill follows focus while its group cycles.** The button gains `fillFollowsFocus`. While an ancestor publishes that keyboard focus is cycling, a filled button that does not hold the cursor draws its outlined look. The library defines the ancestor attribute. The prompt entry sets it while cycling and while the history shade holds the keyboard, which are one want with two triggers. The eight selectors go.

*Settled in the arc:* the attribute is `data-focus-cycling`, exported as `FOCUS_CYCLING_ATTRIBUTE`. The two triggers relate to the entry shell's lit default differently. While cycling, a caret in the composer is the focused stop, so the lit submit must still win. Under the History shade, Done owns Return, so the submit must stand down even with the caret in the composer. The stand-down therefore sits one specificity below the shell's lit rule. The session card, which owns the cycle, sets the attribute on its root while cycling. The prompt entry sets it on its own root while `defaultButtonOwnsReturn` is true, and in that state the submit also drops its `data-tug-entry-default` mark, so the shell neither lights it nor rings it. `defaultButtonOwnsReturn` also covers the claim offer, so the composer now stands down beneath that too: one default on screen, as the focus manager's Return-promise invariant expects.

**[B06] Label case and label size are part props.** `TugPushButton` takes `labelCase`, `caps` (the default) or `plain`, and the buttons take `labelSize` from the size scale, which sets the label's type without the size's height and padding. Their names are part-first, as stage 5 ruled. An icon size that departs from the button's size is `iconSize` on the same terms.

**[B07] A neighbour reads the cluster, not the button.** The three hide-the-separator rules become one, keyed on the copy cluster's own hover, focus and confirming state, which it has because it holds only the button. It names no library class. They are three copies of one want, so they become one rule that both cards use.

*Settled in the arc:* the rule lives in `z1b-copy-cluster.css`, which both cards import. Each card marks its `•` with `z1b-separator` and its cluster's wrapper with `z1b-copy-cluster`. The cluster's focus and confirming state are read off its descendants, never off a named button class.

**[B08] An icon button's `className` names the box that sits in the layout.** When `TugIconButton` wraps itself in a tooltip anchor, the caller's `className` goes on the anchor, which is its root. The three positioning rules then name the caller's own class. This is a fix to the icon button, not a new prop.

*Settled in the arc:* the fix reaches every icon button that carries both a tooltip and a class, thirteen call sites. Their rules now name the box in the layout: a `:focus-visible` read off the button became `:focus-within` on the anchor; the bullseye's lit rule in `tug-pane.css` reads the button under its class; the recent-project remove keys its reveal on the group's own `data-status="missing"`. `side-question-dismiss` lost its 16px box, which had sized the button from outside, so the ✕ now draws at its `2xs` size (20px). Three app-tests that read the button through the class (`at0266`, `at0310`, `at0312`) now read the button inside it.

**[B09] The singles are ruled one by one, by the same tests.** The label-hidden gap becomes the button's own rule under the part-visibility rule (`showLabel`, with a value for "only while engaged" if the verb row needs it). The square text button and the occupant action's padding become a size or a declared knob, whichever the size scale already has. The block header's margin is rewritten into the placement shape. A disabled button drawn at full ink for the chosen option becomes a button condition (`state`), if the dialog's meaning is one other callers share; otherwise the dialog stops disabling it and makes it inert by other means.

*Settled in the arc:* `showLabel` takes `true`, `false` or `"engaged"`, and the verb row passes `"engaged"` to every verb that rests as its icon. The square inset and the occupant action's padding became two declared knobs, `--tugx-button-padding-inline` and `--tugx-button-padding-block`, which the size rules read: the scale has no size for either. The header-actions margin served only the receipt's Push, which sits inside the actions slot where the old selector never reached it. So the margin now sits on the Push's own class, which is no reach at all. The dialog's full-ink disabled button meant "this toggle is on", a meaning the library already has, so it is `pressed` (the lit toggle, accent wash), has no press while on, and leaves the focus walk the way the disabled button did.

**[B10] The slot badge's colours are declared knobs.** The badge is a glyph meant to be inked by its host, so `--tugx-slot-badge-fill`, `-accent`, `-stroke`, `-fg` and `-lit-fill` are declared `@knob`s, and the places mark and the Cards badge set them on their own classes. The places mark's hover fill is set on its own class too.

*Settled in the arc:* the five colours are declared knobs, and the Cards badge's settings are knobs rather than overrides. The places mark's glyph sits inside a ghost button whose look changes under the hand and the keyboard cursor, and a knob set on the mark's own wrapper resolves at the wrapper, before the button's state can reach it. So the button carries the state. A ghost action button now has declared knobs for its rest ink (`--tugx-button-ink`), its ink and ground under the hand and the keyboard cursor (`--tugx-button-engaged-ink`, `--tugx-button-engaged-fill`), and its ring colour (`--tugx-button-focus-ring`). While the engaged ground is set, the button hands it to its icon as `--tugx-button-ground`. Under the keyboard cursor the button takes the engaged look only when a host sets the knobs, weighted as the rest rule, so no other ghost button changes. The glyphs take a `className`, and the mark sets the badge's knobs on that class: fill and lit fill follow the button's ink, and the seams stand in the button's ground. The accent ring is a declared knob, which settles the open question by the baseline. One thing a user sees does change: the mark's old hover rule lost to the ghost hover rule on specificity, so under the hand it showed the ghost wash, not the opaque text-ink chip its comment describes and the keyboard cursor already drew. The knobs give the hand the chip the comment describes.

**[B11] The popup list's leading column and items are knobs and props.** The leading width is a declared knob, `--tugx-popup-list-leading-width`, and a glyph in the leading cell is centred by the list itself. Item padding is a declared knob. The arc popover's item size is a `size` on the list if the scale fits, else a knob; its font family is the list's own if every popup list wants it, else a prop. The popover's min and max width move to a rule of their own on its class, which is placement. The footer actions fill the footer by a footer prop, or by default if every footer wants it.

*Settled in the arc:* the leading width (`--tugx-popup-list-leading-width`) and item padding (`--tugx-popup-list-item-padding-inline`, `-block`) are declared knobs, and the leading cell centres its glyph. The list has no size scale, so the item's type size is a knob too, `--tugx-popup-list-item-font-size`, set on the row so the leading column's `1lh` box grows with it. A size on the popover's body would also have enlarged its head. The face is a part-first prop, `bodyFont: "mono" | "sans"`, because every other popup list holds tabular data. The row-height knob was declared by the frame itself and retuned by each variant at higher specificity, so no host class could set it. The variants now carry a private default the knob falls back to. The popover's min and max width stay in the placement shape on its class. Every footer's actions fill the footer by default, their content still at the trailing edge, so the footer prop is not needed.

---

## Open Questions {#open-questions}

- **The places mark's accent focus ring.** It overrides `--tugx-focus-ring`, which no other host sets. Either the ring colour is a declared knob, or the mark takes the standard ring, which a user would see. The arc reads the mark and puts the choice to the user; baseline [B10] rules out the standard ring unless the user takes it. *Settled in the arc by the baseline:* the ring colour is a declared knob, `--tugx-button-focus-ring`, which the mark sets on its own class, so the ring the user sees is unchanged.

---

## Non-goals {#non-goals}

- **The segmented control, the tabs and the other single-selector primitives.** CSS stage E.
- **The CodeMirror kit inside `tug-text-editor`.** Floor stage G lifts it out; this stage changes only the editor's frame, rings and cap.
- **The raw `<button>`s in feature code.** Floor stage I.

---

## Exit {#exit}

**An arc**, `library-css-d`, filling entry 12 of *Component library baseline*. A likely shape: the editor's `variant`, rings, cap and floor, with the jots card, the prompt entry, the question dialog and the session card moved onto them; the buttons' `fillFollowsFocus`, label and icon props, the icon button's root fix and the singles, with each host moved; the slot badge's knobs; the popup list's knobs and props; then the census before and after as the report. Each new prop lands with its gallery case. The composer, the jots card, the question dialog, the Layout card and the arc popover's app-tests are the verdict.
