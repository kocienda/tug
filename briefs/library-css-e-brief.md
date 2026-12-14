<!-- tug-brief: 9cdb7eb5 -->
# Library CSS, stage E: the progress indicator, the accordion, the gauge, markdown adjacency and the singles

**Purpose:** The rest of the true reach is three small families (the progress indicator, the accordion, the arc gauge), one rule written six times (a markdown block's top margin after a neighbour), and a long tail of primitives each reached by one or two rules. This stage rules each want as a prop, a declared knob, a library fix, or placement written in its shape. It also amends the placement rule for the one shape the law should allow and does not, so the count left after it is the reach the roadmap meant to remove.

---

## Purpose {#purpose}

CSS stage E of the roadmap in `briefs/component-library-baseline-brief.md`, the unbriefed piece "progress indicator, accordion, gauge, markdown adjacency, singles". The findings and shared rulings are in that brief; labels below prefixed *baseline* are its own, and *stage C* and *stage D* refer to `briefs/library-css-c-brief.md` and `briefs/library-css-d-brief.md`. The user was not asked about this stage's rulings: every decision below was made in writing the brief, by the vocabulary the rename stages settled, and is the user's to overturn before the arc opens. [B04] changes the law's text, and the user may want to see it first.

---

## Evidence {#evidence}

Paths are under `tugdeck/src/components/`. From `bun run census:reach` and `bun run census:tokens` after `library-css-b` joined, and a reading of each rule. Counts will have moved by the time stages C and D land; the arc re-reads them.

**[F01] The progress indicator.** `tugways/cards/session-telemetry-cell.css` sets the indicator's margins by `[data-priority]`. For the jobs priority it spreads the indicator to full width with the glyph and the label at either end, and sets the active label at 0.75rem, bold, tabular. `tugways/cards/session-load-control-bar.css` sets the glyph's width from the bar's track width, and the active label's size and an optical nudge. Seven selectors. **(verified)**

**[F02] The accordion.** `arcs/arcs-card.css` sets header padding, gap, a top rule and muted ink, and the trigger's top padding, on three kinds of item. It also draws a dragged item at 0.6 opacity above its neighbours. `tugways/cycle-surface/cycle-rail.css` sets a section header's padding and gap. `tugways/cards/blocks/report-panel.css` hides a preview while an accordion item inside it is open. Eight selectors. **(verified)**

**[F03] The arc gauge.** `tugways/cards/session-card-telemetry-renderers.css` lays the gauge out inline (a row, the arc 28px wide and after the readout, the readout's top margin zeroed, the track stroked with the border ink) and overrides `--tugx-gauge-arc-stroke-width-compact`. `session-card-telemetry-popovers.css` overrides `--tugx-gauge-value-text-color` by the context threshold. Four selectors and two overrides. **(verified)**

**[F04] Markdown adjacency is placement in the wrong shape.** `blocks/block-chrome.css`, `cards/session-boundary.css`, `chrome/session-thinking-block.css` and two rules in `cards/session-card.css` set only `margin-top` on `.<own> + .tug-markdown-block`. The reach sort admits a library root joined to the consumer's class or under it (`>`), and not after it (`+`), so all six count as reach while doing only what placement allows. **(verified, `tugdeck/scripts/component-reach.ts`)** *Re-read when the arc opened:* the census found five `+` rules (one in `block-chrome.css`, `session-boundary.css` and `session-thinking-block.css`, two in `session-card.css`); the sixth `tug-markdown-block` reach is the overview's descendant rule, which [B05] rules as a knob. The amendment moved those five to placement (true reach 76 → 71).

**[F05] The quiet line holds a markdown subject.** The wake-trigger and notice rows in `session-card.css` make `.tug-quiet-line-description` a block, and the notice's `.tug-quiet-line-head` a two-column flex, so a rendered markdown subject sits beside or under the label. Three selectors. The overview sets `--tugx-md-block-padding-x: 0` on a markdown block by naming its root. **(verified)**

**[F06] The singles.** One to three selectors each. **(verified, read at each rule)**

| Primitive | Where | What |
|---|---|---|
| `tug-atom-ref` | `blocks/block-header.css`, `cycle-surface/cycle-arc-line.css` | truncates with an ellipsis; lays out inline-flex |
| `tug-label` | `cycle-arc-line.css`, `cards/settings-keymap-body.css` | wraps or truncates |
| `tug-badge` | `body-kinds/commit-block.css`, `session-card-z1b.css`, `session-cycle-shade.css` | mono face; muted ink; an icon's size |
| `tug-edge-pill` | `chrome/connection-pill.css`, `chrome/update-pill.css` | fades out; zooms in |
| `tug-path` | `path-list-block.css`, `search-result-block.css`, `session-wheel-turn.css` | flex sizing of the path and its tail |
| `tug-slot` | `chrome/slot-vacancy.css` | hidden while vacant; ringed and flashed |
| `tug-box` | `gallery-prompt-entry.css`, `session-card.css` | flex column, full width |
| `tug-inline-dialog` | `session-changes-arc-fold.css`, `session-permission-dialog.css` | margin; actions gap |
| `tug-input` | `chrome/modal-input-dialog.css`, `session-name-editor.css` | placeholder ink; flex sizing |
| `tug-sheet`, `tug-sheet-actions` | `body/body-page.css`, `compaction-progress-sheet.css`, `permission-rules-editor.css` | the clip's top in a body page; actions' top margin zeroed |
| `tug-step-row`, `tug-file-chooser` | `chrome/configure-tug.css` | the body's and the chooser's flex sizing |
| `tug-popover` | `configure-tug.css` | z-index 99992 |
| `tug-pane-content` | `body/body-page.css` | a cover drawn until the content paints |
| `tug-tooltip` | `body-kinds/chart-block.css` | the arrow's colour and side |
| `tug-tabs`, `tug-tab-view` | `chrome/pane-tab-bar.css`, `cards/settings-card.css` | inactive-pane look by three token overrides; the list's width |
| `tug-segmented-control` | `devtools/log-inspector.css` | item min width, centred |
| `tug-separator`, `tug-section-label`, `tug-group-item-label`, `tug-stable-overlay`, `tug-progress-bar`, `tug-arc-track`, `tug-combo-box`, `tug-list-view` | one rule each | margin; reset; visually hidden; justify; fill transition; a track knob; a picker match's selected ink; the first cell's border |

Overrides beside them: `--tugx-box-legend-bg` (`text-card.css`), `--tugx-chart-grid` (`chart-block.css`), `--tugx-filter-field-width` (`cards/cards-card.css`) and `--tugx-shade-alpha` (`session-card.css`, the share view).

**[F07] The emblems spike reaches the seal.** `spikes/spike-session-emblems.css` has five selectors on `tug-seal`. The spike is held out (baseline [B09]). **(verified)**

---

## Decisions {#decisions}

**[B01] The progress indicator takes a `layout` and its label's type.** `layout="spread"` puts the glyph and the label at either end of the full width, which the jobs cell wants. The active label takes `labelSize` and `labelWeight`, part-first as stage 5 ruled, and tabular figures become the indicator's own rule for a label that counts. The glyph's width is a declared knob, which the control bar sets on its own class (stage C [B05]). The optical nudge is folded into the indicator's own alignment if the control bar's is the indicator's general case, and is a knob otherwise. The margins by priority are written as placement on the cell's own class.

*Settled in the arc:* the control bar's label is tuned one pixel above the size scale, in step with its own strip labels, so it sets a declared knob, `--tugx-progress-indicator-label-font-size`, which `labelSize` also sets from the scale. The indicator's label now takes that size under any `labelVolume`, rather than scaling it again. The control bar's optical nudge is two parts. The line box of 1, centred, is folded into the indicator for a `proposal` (small-caps) label, which is the general case of that volume. The pixel offset is a knob, `--tugx-progress-indicator-label-nudge`. The glyph width is `--tugx-progress-indicator-track-width`, the bar variant's track. The three telemetry margins become one placement rule, `.session-telemetry-status-value-wrap > .tug-progress-indicator`. JOBS's 2px glyph inset moves onto the spread indicator's own margin, which puts the glyphs in the same place.

**[B02] The accordion's header spacing is knobs, and its muted, ruled header is a variant.** Header padding, gap and trigger top padding are declared knobs that the Arcs card and the cycle rail set on their own classes. The ruled, muted section header is `variant="section"` on the accordion item, as stage 4 made `variant` the frame treatment. A dragged item's look is the accordion's own state if the accordion owns the reorder (`block-reorder.ts`); otherwise the Arcs card draws it on its own class. The report panel reads the open state from an attribute on its own element, not from the accordion item's.

*Settled in the arc:* `block-reorder.ts` is the library's reorder hook, not the accordion's, and its contract leaves the carried look to the host, so the Arcs card draws it on its own accordion's children (`.arcs-accordion > [data-dragging="true"]`), which covers its sections and the cycle rail's alike. The header knobs are padding block and inline, gap, and one the brief did not name, `--tugx-accordion-header-align`, through which the cycle rail states its header's alignment (its chevron and badge stand beside the first of its name line's two lines). Each accordion resets the knobs to their fallbacks, so a value set on an outer section never reaches a nested accordion's headers. The report panel's fold is the accordion's own root, carrying the panel's class, and the accordion writes `data-open` on its root while any section is open.

**[B03] The arc gauge takes `layout="inline"`, and its threshold ink is its own.** `inline` puts the readout beside a smaller arc, with the readout first, as the telemetry window draws it. The compact stroke width becomes a declared knob. The value's ink by threshold comes from the gauge's own threshold or `tone`, whichever the gauge base already has, and the popover stops overriding the token.

*Settled in the arc:* the popover's gauge is segmented, where `thresholds` were documented as ignored, so the gauge base's own `thresholds` now apply in segmented mode to the segments' used total (which leaves out the reserved autocompact buffer, as the CONTEXT cell's total does) and set the root's `data-tone`; the readout takes that tone's ink, since the segments keep their category colours. Value mode is unchanged, so no other gauge's readout changes colour. The popover passes `CONTEXT_THRESHOLDS`, the one constant the CONTEXT cell now reads too. The inline layout folds in the two other wants of the telemetry window: the readout in the surrounding face, and the track in border ink so it holds on a tinted strip. The compact stroke is `--tugx-arc-gauge-stroke-width`, and the inline arc's 28px is `--tugx-arc-gauge-inline-size`.

**[B04] The placement rule admits a following sibling.** A selector whose last compound is a library root, joined to the consumer's own class by `+` or `~`, is placement on the same terms as `>`, provided it sets only placement properties. Who sits next to whom is the consumer's layout, and a follower's top margin is the gap the consumer chose. The change is made in `component-reach.ts` and in L43's text in `tuglaws/library-use.md`, as the law requires of any change to the rule. The six rules of [F04] then count as placement with no code moved.

**[B05] The quiet line takes a block subject.** `TugQuietLine` takes a prop for a subject that is a block (a rendered markdown run), laid out under or beside the label as the wake and notice rows draw it, so those three selectors go. The overview's markdown padding is a knob set on its own class.

*Settled in the arc:* the prop is `layout`, `inline` (the default) or `block`, the arrangement axis the vocabulary already names. The block layout makes the description a block, and beside a label turns the head into two columns, the label at the left; that is what both rows drew, so the rule is the library's and keys on the label's presence rather than on the caller. The gap the notice row had between its label and its block (the head's gap plus the description's own margin) is kept as it was. The overview's markdown block takes its own class, `overview-post-body-md`, and sets the padding knob there.

**[B06] Each single is ruled by four tests, in this order.** First, rewrite it into the placement shape where it is placement in substance: flex sizing, min width, margin. Second, make it an existing prop or a new one where callers share the want: the badge's mono face, the label's truncation, the edge pill's fade and entrance, the slot's vacant and flashing conditions as `state`, the visually hidden group label as `showLabel={false}`, the sheet actions' flush top. Third, declare it as a knob where it is density or ink a host tunes: the box legend's ground, the filter field's width, the tab view list's width, the chart grid, the arc track's out ink. Fourth, fix it in the library where the reach works around a library fault: the popover's stacking above a sheet, the sheet clip in a body page, the tabs' inactive look, which the tabs read from their own pane's focus. A rule that is the feature's own and only names a library class by accident is rewritten onto the feature's classes.

*Settled in the arc (tests 1 and 2):* the sheet actions' flush top is a margin, so the first test rules it as placement on each sheet's own class rather than a prop. The slot's vacancy cannot be `state`: the conformance check refuses that spelling on `TugSlot`, where an earlier stage made it `variant`, so it is `vacant`, which hides the slot at rest, rings and fades it under the flash class the deck sets on it, and is shown while a card is carried through a declared knob, `--tugx-slot-vacant-opacity`. The flash now rings the slot itself, so at0466 reads the flash class and its keyframes on the badge, the same guarantee in its new place. The edge pill takes `fading`, and owns the zoom entrance under the `data-zoom` mark a host sets before first paint (the same mark `TugModalPanel` reads), so the two pill stylesheets are gone. The atom ref takes `ellipsis` (`end` clips its name; `label` shrinks it and frees its label to cut itself). The badge takes `mono` and `iconSize`; the shelved mark's muted ink is the badge's own `role="inherit"`, from a span the shade owns. The path takes `holdTail` and `layout="inline"`, and the stable overlay `align="start"`, threaded through `widthStabilize` and the copy button's `labelAlign`. The label's truncation is `TugLabel`'s own `maxLines={1}`. The picker's match rules named a class nothing renders, so they are deleted. The box's flex column needed no prop: it laid out the fieldset, which the box forbids (its legend layout is pass-dependent in WebKit) and which, with the body the box's one child, arranged nothing, so the two rules are simply deleted. The diff header's group labels stay counted: they hide under a container query that no prop can carry without measuring.

*Settled in the arc (tests 3 and 4):* the five named grounds and widths are declared knobs on their owners (`--tugx-box-legend-bg`, `--tugx-filter-field-width`, `--tugx-tab-view-list-width`, `--tugx-chart-grid`, `--tugx-arc-track-out`), and so is the share shade's opacity, `--tugx-shade-alpha`, the one override the brief did not name. A knob a host sets on a library element's descendant is set on the host's own class instead, and the library element inherits it. The singles the brief did not list took the same tests: the tab list's trailing inset, the step row body's gap and room above, the inline dialog's action gap, the segmented item's least width, the section label's room above and inset, the progress bar's glide and the input's weight and placeholder ink are declared knobs, the input takes `layout="inline"` for a field standing in a line of text, and the chart tip's arrow and the body page's content lid are the features' own elements rather than the library's classes. The popover's stacking is fixed for every app-modal panel rather than for the wizard: `TugModalPanel` provides `TugModalStackingContext`, and the popover, popup menu and context menu inside one take the in-modal tiers, as sheets already gave theirs. The sheet clip needed no library change: every body page now mounts its pane's chrome frame, so the clip's library default is already right there, and the two body-page rules, which restated it, are deleted. The tabs read their own pane's focus by moving the dim into `tug-tabs.css`. At the end the census reads six selectors of true reach, the seal's five and the diff header's, and no library token overridden.

**[B07] Nothing a user sees moves.** Baseline [B10]. Each new prop lands with its gallery case. The telemetry cells, the control bar, the Arcs card, the cycle rail, the session transcript and the configure wizard's app-tests are the verdict.

---

## Non-goals {#non-goals}

- **The seal and the emblems spike.** Held out (baseline [B09]); its five selectors stay counted until the emblems work.
- **The `tug-` prefix on feature classes.** CSS stage F, whose own count is the 637 "not reach" selectors.
- **Anything stages C and D ruled.** If one of their rules is still standing when this arc opens, it belongs to them.

---

## Exit {#exit}

**An arc**, `library-css-e`, filling entry 13 of *Component library baseline*. A likely shape: the placement amendment first, so the count is honest before anything moves; then the progress indicator, the accordion and the gauge; the quiet line's block subject; the singles in the order of [B06]'s tests; then the census before and after as the report, naming each selector left counted and why.
