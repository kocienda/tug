<!-- tug-brief: 6418e5b1 -->
# Bullseye gives figures room

**Purpose:** A Session card in Bullseye is always 800 px wide, however large the window, so a wide diagram shrinks and then scrolls sideways with empty space on both sides of the card. Figures should get the room, and text should stay at a comfortable reading width.

---

## Purpose {#purpose}

A user, Tito, reported it:

> Minor issue: when I click bullseye, it forces a predefined width. If there is plenty of real estate, it does not take advantage of that. A particular issue: I have a diagram. With bullseye, it shrinks the width so that it forces me to scroll the diagram horizontally.
>
> ER: try to "size to fit" the content so that there's no need to scroll the content horizontally (or if it can't fit exactly, use the available space.)

Ken agreed, with a condition: textual and block-oriented transcript content holds to the Comfy width, for legibility, with equal left and right margins, and the additional space is for graphics, charts and diagrams. He then settled the one exception: if the user set the card to Wide, its transcript content must not render narrower just for Bullseye.

---

## Evidence {#evidence}

Findings marked **(verified)** were read out of the code at `db6e95585`. Nothing was measured in the running app; pixel figures are arithmetic from the constants named.

**[F01] Bullseye's width is a constant.** `tugdeck/src/components/chrome/tug-pane.tsx` computes `bullseyeWidth` as `resolveContentWidthPx(DEFAULT_CONTENT_WIDTH, …)`, which is Comfy, 800 px, held between the stack's size bounds. Neither the band nor the card's own width is consulted, so a card wider than Comfy is made narrower by Bullseye today. The presets are Slim 675, Comfy 800 and Wide 1230 (`tugdeck/src/lib/layout-imposer.ts`). **(verified)**

**[F02] A diagram scrolls below three quarters of its natural width.** `tugdeck/src/components/tugways/body-kinds/chart-block.css` gives the figure `max-width: 100%` and a `min-width` of 0.75 of the natural width, and the body `overflow-x: auto`. In an 800 px card the figure has about 714 px: 800 less 28 of list padding and scrollbar lane, 40 of icon gutter, and 18 of figure padding and border. So a diagram wider than about 950 px scrolls. In a 1230 px card whose figure spans the gutter too, about 1184 px fit at full size, and scrolling starts near 1580. **(verified in code; widths by arithmetic, at transcript zoom 1)**

**[F03] Diagrams are advised to stay within 1040 px, and a wider one is still drawn at its own width.** So Wide holds every diagram that is inside its limit, at full size. **(verified against the diagram guide)**

**[F04] Each markdown block clips paint outside itself.** `.tugx-md-block` in `tugdeck/src/components/tugways/tug-markdown-block.css` carries `contain: content`, which includes paint containment. A figure cannot overhang a narrowed block, by negative margin or otherwise. **(verified)**

**[F05] An entry is a two-column grid.** `tugdeck/src/components/tugways/tug-transcript-entry.css` lays a 36 px icon gutter and a 4 px gap beside the body column, in both the sticky speaker line and the content. The entry carries `contain: layout style`, not paint. **(verified)**

**[F06] A chart has a width of its own and is narrowed only when it must be.** `frame()` in `tugdeck/crates/tuggraphics/src/chart/mod.rs` takes the spec's `size.w`, or the form's default, and lowers it to the width available. The default is 560 px for every form but the sparkline, at 120; a spec may ask for up to 1600. So most charts already fit at Comfy, and only one that asks for more than about 714 px is cut short. **(verified)**

**[F07] A chart is compiled once, at the width its host has at that moment.** `renderChartInto` in `tugdeck/src/lib/chart/render-chart.ts` reads `clientWidth` once, and its docblock states there is no recompile on resize. A chart cut short in an 800 px card therefore stays short when the card grows. A diagram needs no recompile: it is always laid out at its natural width and scaled by CSS. **(verified)**

**[F08] A chart from a command sits inside the Bash block's frame.** `tugdeck/src/components/tugways/cards/blocks/bash-tool-block.tsx` mounts one `ChartBlock` per `TUG-CHART:` line in `.bash-tool-block-charts`, inside the tool block, beneath the terminal text. This door also accepts drawings. **(verified)**

**[F09] A markdown image is capped at its container.** `.tugx-md-block img` in `tugdeck/styles/tugx-md.css` is `max-width: 100%`. Markdown puts an image inside a paragraph, so an image shares its container with prose. **(verified; the paragraph wrapping is standard markdown output, not checked in this renderer)**

**[F10] The transcript draws in the card's own page, not the shell's.** The frame and its `data-bullseye` attribute are in the shell. The card's page receives `bullseye` in its chrome model (`tugdeck/src/body/body-chrome.ts`), but `tugdeck/src/body/body-page.css` notes that its styles are not told of it, and the chrome model carries the width preset, not a hand-dragged pixel width. **(verified)**

**[F11] The transcript has its own zoom.** `.session-card-transcript` applies CSS `zoom` per card (`tugdeck/src/components/tugways/cards/session-card.css`). A column written as a fixed layout width inside it would be drawn wider or narrower than Comfy at any zoom but 1. **(verified)**

**[F12] The deck already has what the new width and its motion need.** `getBandWidth()` in `tugdeck/src/deck-manager.ts` answers the available width between the rails. The transcript's list listens for the resize-episode events that hold the reading position across a width change (`tugdeck/src/lib/resize-episode.ts`, `tugdeck/src/components/tugways/tug-list-view/use-scroll-engine.ts`). `railTravelOf` stamps the Bullseye width as a number, and `card-placement.ts` parses it back, so the width has to stay a resolved pixel value. **(verified)**

**[F13] D131 states the Comfy width as part of the decision.** So do `tuglaws/pane-model.md` and `tuglaws/chord-tiers.md`; `docs/features.md`, `docs/glossary.md` and `docs/recipes.md` say "a reading width". **(verified)**

**[F14] A diagram already has a way out.** The target in a diagram's own header draws it alone over the deck, scaled to the window and never scrolled sideways (`tugdeck/src/components/chrome/figure-bullseye-overlay.tsx`). It is separate from the card's Bullseye. **(verified)**

---

## Decisions {#decisions}

**[B01] Bullseye never makes a card's text narrower than the card already had it.** This is the rule the others serve. In Bullseye the text column is as wide as the text would be in a card of Comfy width or of the card's own width, whichever is wider. Slim grows to Comfy, as today; Comfy stays; Wide stays Wide; a card dragged to 1000 px keeps 1000. Only the available space may narrow it further.

**[B02] (Amended after it landed: see [B13].) A Session card in Bullseye is Wide, or its own width if that is wider, and never wider than the band.** Where the band is narrower than Comfy, the width is what it is today. Wide is enough for every diagram within its limit ([F02], [F03]). The cap is deliberate: taking the whole band would make a mostly empty card on a large display. The width depends on nothing in the transcript, so the card does not change size as figures arrive or scroll into view.

**[B03] Only a pane holding a Session card, open and bound, takes the new width.** Other card types, a folded card and a card still showing its picker stay at Comfy, because none has a transcript whose figures need the room. The question is asked of the pane's stack rather than its front card, so switching tabs inside Bullseye does not move the frame.

**[B04] Everything textual or block-shaped is in the column, centered on the card with equal margins.** That is the speaker line with its icon, prose, lists, tables, code, diffs, tool blocks, thinking, notices, and question and permission dialogs. A wide table or code line scrolls inside the column as it does now. The column includes the icon gutter, so a Comfy card entering Bullseye does not re-wrap a single line, at any transcript zoom ([F11]).

**[B05] The transcript's containers span the card, and the column is applied to what is inside them.** Paint containment on the markdown block forces this ([F04]), and the containment stays because it keeps streaming cheap.

**[B06] A figure takes its natural width, up to the card's, centered on the card.** It may cross the icon gutter, which [F02]'s 1184 px assumes. A figure narrower than the column keeps the column's width and looks as it does today. The keyed table under a diagram is text, so it holds to the column, centered beneath the figure. Past the card's width, the present rule stands: shrink to three quarters, then scroll.

**[B07] An image is a figure when it stands alone.** A paragraph holding only images gets the figure's room. An image among words stays in the column with them ([F09]).

**[B08] A figure nested in a list, a quote or any other block keeps its parent's width.** Breaking out of an indented container would lose the relation the indent states.

**[B09] A Bash block carrying a figure that needs more than the column widens to hold it.** The figure is inside the block's frame ([F08]), so the frame grows, centered, while the block's header text and terminal output stay within the column. This keeps one rule for figures whether they come from a fence or a command.

**[B10] A chart that was cut short is laid out again once the card is at rest, on entering and on leaving Bullseye.** This narrows the "no recompile on resize" rule ([F07]) rather than dropping it: charts that already have the width they asked for are left alone, and nothing is laid out during the motion. The redraw plays no entrance, keeps the chart-or-table view and any open report, and holds the reading position. Leaving Bullseye redraws too, because a chart laid out wide and scaled into a Comfy card would have smaller text than it has today.

**[B11] The composer, masthead, status row and sheets span the card as they do now.** The request was about transcript content, and these are the card's chrome.

**[B12] Bullseye still writes no geometry.** The width is derived at render, and leaving restores nothing because nothing was changed. D131's width clause is amended openly, to say what [B01] and [B02] say, and the documents in [F13] follow. The rest of D131 stands.

**[B13] The card fits its figures; it is not always Wide.** Decided 2026-12-23, once the arc had landed and Ken had used it: "the widening seems to be adding *far more margin* than is needed. I'd much prefer a *size-to-fit* approach." This reverses [B02]'s fixed width and the non-goal beneath about sizing to the widest figure. The card is its text column, or as much wider as its widest figure needs, and [B02]'s Wide is now the ceiling. The cost [B02] avoided is accepted in part: while Bullseye is held the card grows when a wider figure arrives or is scrolled to, and it does not shrink when one is scrolled away. The text column is centered, so no line breaks anew when it grows.

---

## Non-goals {#non-goals}

- **A text limit outside Bullseye.** Slim, Comfy, Wide and dragged cards render exactly as they do now. Proposed as a rule for every Session card and rejected: a user who chose Wide chose it for their text too.
- **Sizing the card to its widest figure.** (Reversed by [B13].) It would change the card's width as figures stream in or are scrolled into view.
- **Filling the band.** See [B02].
- **Changing the diagram's own full-size view** ([F14]).
- **Stretching charts to fill the room.** A chart that asks for 560 px gets 560 px.
- **Redrawing charts during any other resize.** Dragging an edge or choosing a preset behaves as it does today.

---

## Exit {#exit}

**One arc.** The steps, in the order they depend on each other:

1. **The card's width.** Derive it by [B02] and [B03], keep it a resolved pixel value ([F12]), and have it follow a change in the band while Bullseye is held. Unit tests cover Slim, Comfy, Wide, dragged, narrow-band, folded and non-Session cases.
2. **The text column.** Tell the card's page that it is in Bullseye and how wide its text was ([F10]), and apply the column by [B04] and [B05]. Until step 3, figures sit in the column too.
3. **Diagrams and images**, by [B06], [B07] and [B08], in fences and under Bash blocks ([B09]).
4. **Charts**, by [B10].
5. **The record.** Amend D131 and the documents in [F13].

The app-test verdict should show four things: a diagram of about 1000 px in a Comfy card scrolls before Bullseye and not in it; a paragraph's line breaks are the same before and after for Comfy and Wide cards; the reading position holds across a chart's redraw; and leaving Bullseye restores the card.
