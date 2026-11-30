<!-- tug-brief: 6b59a19b -->
# Z2 readings fill their shade

**Purpose:** The four Z2 readings (STATE, TIME, CONTEXT, JOBS) now stand in a pushup shade as wide as the card, but each is still laid out at the size it had as a popup, centred in empty space. Each should fill the shade it stands in.

---

## Purpose {#purpose}

The `z2-pushup-shades` arc moved the four readings out of popups and into a shade that spans the card and pushes the transcript up. The user's report on the result, with two screenshots of a card about 1,100 px wide showing CONTEXT and STATE as a block about 600 px wide in the middle of the shade:

> "Obviously, this content can now be resized to fit the available space, eh?"

A popup had to choose its own size, because nothing around it gave it one. A shade gives its content a width (the card's) and a height limit (four fifths of the transcript), and the readings ignore both.

---

## Evidence {#evidence}

**[F01] The shade centres a reading at the size the reading asks for.** `tugdeck/src/components/tugways/cards/session-arc-shade.css` sets `align-items: center` on `.session-arc-shade[data-form="reading"] .session-arc-shade-body` and `flex: none; max-width: 100%` on its child. The comment above the rule says the reading "stands at the width its list keeps for itself". **(verified, read)**

**[F02] Every reading is a `TugPopupListFrame`, and the frame carries popup width limits per kind.** `tugdeck/src/components/tugways/tug-popup-list.css`: `log` (TIME) is 440–760 px, `state` (STATE) 380–520 px, `item` (JOBS) 340–520 px, `wide` (CONTEXT) 400–500 px. On a card narrower than a kind's minimum, the minimum loses only to the shade's `max-width: 100%`. **(verified, read)**

**[F03] A list is cut at a row count and scrolls inside itself.** `.tug-popup-list-scroller` has `max-height: visible-rows × row-h`: ten rows of 22 px by default, 18 px rows for `state`, twelve rows of 24 px for `item`. So the STATE log shows ten rows and scrolls, however much transcript height the shade could take. **(verified, read; the STATE screenshot shows ten rows and a scrollbar)**

**[F04] The frame's own height guard is a popover's.** `.tug-popup-list` has `max-height: calc(var(--radix-popover-content-available-height, var(--tug-viewport-height, 100vh)) - 2px)`. In a shade the Radix variable is absent, so the guard falls back to the viewport and never engages. **(verified, read)**

**[F05] The frame already has a second layout, and there is room for a third.** `TugPopupListFrame` takes `layout?: "popup" | "inline"`, written to `data-layout`. `inline` lays the list out in full with no scroller, for a surface that scrolls by itself; the cycle shade's content uses it (`session-arc-shade-content.tsx`). Neither value is "take the size you are given and scroll your list within it". **(verified, read)**

**[F06] The shade's height limit and the transcript push need nothing new.** `.session-arc-shade` is `height: auto; max-height: 80%`, and `session-reading-shade.tsx` has a `ResizeObserver` that writes `--tugx-reading-shade-push` from the shade's height. A taller reading pushes the transcript further by the mechanism already there. **(verified, read)**

**[F07] The existing comment records why the list was not made the shrinking child.** `session-arc-shade.css`: "Shrinking it instead would take the whole squeeze out of the list's scroller, which gives up every row before the body scrolls at all." The scroller has `min-height: 0`, so with no floor it collapses to nothing before the body's own scroll begins. **(verified, read)**

**[F08] What each body does with width today.**
- TIME's grid is `max-content minmax(0, 1fr) max-content max-content`: the preview column is elastic and ellipsizes, and the composition strip is a flex row. It will take more width with no change of its own.
- JOBS' item text is `min-width: 0` with ellipsis; the same.
- STATE's grid is five `max-content` columns (`.session-state-log-grid`): it has no elastic column.
- CONTEXT is a flex row of a gauge at a fixed `width: 180px` and a legend grid whose label column is `minmax(0, 1fr)` (`.session-context-popover-body`, `-gauge`, `-grid`). Stretched across the card, the numbers would stand far from their labels. The gauge's SVG is `width: 100%; height: auto` on a 100×100 view box (`tug-arc-gauge.css`), so it scales with its wrapper.

All in `tugdeck/src/components/tugways/cards/session-card-telemetry-popovers.css`. **(verified, read)**

**[F09] The four bodies are used only by the status row.** `TimePopoverContent`, `ContextPopoverContent`, `StateChangeLogPopoverContent` and `JobsPopoverContent` are imported by `session-card-telemetry-renderers.tsx` and one unit test (`__tests__/time-popover-arc.test.tsx`). The `/btw` placard has a body of its own. **(verified, grep)**

---

## Decisions {#decisions}

**[B01] Inside a reading shade, a reading takes the shade's whole width.** The body stretches its child, and the frame's per-kind minimum and maximum widths do not apply there. The content's leading edge lines up under the shade's title. The limits exist so a popup can size itself ([F02]); a shade has already said how wide it is.

**[B02] A list in a reading shade is not cut at a row count; it grows until the shade reaches its limit.** The shade's existing limit of four fifths of the transcript ([F06]) is the only height limit. A log with thirty rows shows thirty when the transcript has the room.

**[B03] Past that limit the list is the one scroller, with its summary and footer held in place.** The frame becomes the shrinking child of the shade body and the list scroller the shrinking child of the frame, so TIME's summary rows and STATE's Copy button stay on screen while the rows scroll. STATE still sticks to its newest row.

**[B04] The list keeps a floor of a few rows, and only below it does the shade body scroll.** This answers [F07]: the scroller gets a minimum height (about four rows) so a short card squeezes the list to that and then scrolls the whole reading, never to nothing.

**[B05] The frame gains a third layout, `fill`, and the four reading bodies use it.** `layout="fill"` on `TugPopupListFrame` means: no width limits, no row cap, no popover height guard, take the height the parent gives, scroll the list within it. It sits beside `popup` and `inline` ([F05]) as a named layout of the component, so the rules live in `tug-popup-list.css` and are not reached into from the shade's stylesheet. The bodies have one user ([F09]), so they pass it unconditionally.

**[B06] STATE keeps its columns at their own widths, at the leading edge, with Copy at the trailing edge.** A log reads from its left edge, and its columns are short fixed-form values ([F08]); spreading them would only add air between them. The room it gains is height ([B02]).

**[B07] TIME and JOBS give the extra width to their text.** TIME's preview column and JOBS' item text are already elastic ([F08]), so less is ellipsized. TIME's composition strip spans the shade.

**[B08] CONTEXT stays a centred figure: the gauge grows with the shade and the legend keeps a readable width.** The gauge's wrapper scales between its present 180 px and a ceiling (about 260 px) by the shade's width, using a container query on the shade body. The legend is capped at about its present width so numbers stay beside their labels ([F08]). The pair is centred. This is the one reading that is not a list, and the one whose alignment differs from the others.

**[B09] On a narrow card nothing runs off the side, and CONTEXT stacks.** With the minimum widths gone ([B01]) the lists ellipsize as they already can. Below the width at which gauge and legend no longer fit side by side, CONTEXT puts the gauge above the legend.

**[B10] It is all CSS, scoped to the reading shade.** Size follows the container through flex, grid and container queries; no script measures anything and no React state holds a size ([L06]). The `/btw` placard and every other `TugPopupListFrame` keep the `popup` layout and are untouched.

---

## Non-goals {#non-goals}

- **A handle to drag the reading shade's height.** The cycle shade has a grip on its top edge that sets a height the card keeps. "Resized" in the report is read as the content fitting the room, and a reading's height is its content's. A grip is a separate want.
- **Stretching CONTEXT's legend across the card.** Rejected in [B08]: it puts each number hundreds of pixels from its label.
- **Spreading STATE's columns across the card, or setting the log in several columns.** Rejected in [B06].
- **Changing what any reading shows.** No new rows, columns or figures; only where the existing ones stand.
- **Changing the `/btw` placard, the cycle shade, or the shade's four-fifths limit.**

---

## Exit {#exit}

**An arc.** Its first steps, in an order that keeps each one visible on its own:

1. Add the `fill` layout to `TugPopupListFrame` and `tug-popup-list.css` ([B05]): no width limits, no row cap, the scroller as the shrinking child with its floor ([B03], [B04]).
2. Change the reading shade's body rules in `session-arc-shade.css` to stretch the reading and let the frame shrink ([B01]), replace the comment [F07] quotes, and pass `layout="fill"` from the four bodies.
3. STATE: Copy at the trailing edge, columns at the leading edge ([B06]). TIME and JOBS should need only a look ([B07]).
4. CONTEXT: container query on the shade body, the gauge's scale, the legend's cap, and the stacked form ([B08], [B09]).
5. Extend `tests/app-test/at0923-z2-reading-shades.test.ts`: on a wide card a reading's frame is as wide as the shade body; a STATE log longer than ten rows shows more than ten when the transcript has room, with Copy in view; on a narrow card no reading has a horizontal overflow and CONTEXT is stacked.
