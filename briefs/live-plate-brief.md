<!-- tug-brief: e5c40ded -->
# The live plate: the folio look, drawn in the page around a real component

**Purpose:** A showcase page should look like a folio and hold a component the reader can press. Build the one component that draws that page.

The shared findings and decisions are in `library-showcase-brief.md`, cited here as "direction".

---

## Purpose {#purpose}

The user, on rendered folios of components: "people will think that they can interact directly with what they see.... but they can't. Maybe the better approach would have been to adapt the folio look and feel". And then: "let's rework this component showcase concept around interactive folio-inspired pages."

---

## Evidence {#evidence}

**[F01] The folio look is a token file** (direction [F09]): papers and inks, voices, and the callout and leader measures, in `tugdeck/crates/tuggraphics/src/folio.json`. The grid's positions are written for a 3600 × 2100 sheet and do not carry to a page that reflows. **(verified, read in `tuglaws/folio.md`)**

**[F02] The folio's rules say how a plate reads.** A title that is a claim; a window with one drawing, a caption and a statement; callouts with a name and a note, a leader and a dot in one bright cyan with no casing, drawn in front, laid on both sides so no two cross; a column of headings, legends, keys, params and notes; a colophon. **(verified, read)**

**[F03] The renderer's callout layout is its own module.** `tugdeck/crates/tuggraphics/src/folio/callout.rs` is about 440 lines: it orders each side's callouts by their dots' heights, moves one across when a margin is full, and leaves out a leader that would still cross. The folio module is built behind the `font` feature, so the deck's WASM build carries none of it. **(from commit `c085c670b`; the module was not read)**

**[F04] Every part of a primitive carries a `data-slot`** (direction [F05]), so a callout can find its part in the live page by name. **(verified, read)**

**[F05] The standalone gallery supplies the live component** and the providers it needs (`gallery-standalone-brief.md`). **(being built)**

---

## Decisions {#decisions}

**[B01] The live plate is one React component in this checkout.** It is the showcase's own, not a tugways primitive: it draws in the folio's fixed inks, where a primitive draws in the theme. It ships in the bundle the export carries, so the site mounts it and writes none of it.

**[B02] Its styles are generated from `folio.json`** (direction [B03]): the inks of both papers, the voices, and the callout and leader measures, as CSS custom properties. A check fails when the generated stylesheet is stale. The sheet grid's positions are not carried over ([F01]); the page has a layout of its own that keeps the folio's order: title over the window, column at the right, colophon at the foot.

**[B03] It takes a plate description as data**: the paper, the title, the window's caption and statement, which piece of a gallery page the window holds, the callouts, the column's items, and the colophon. The shape follows the folio sheet's where the two agree, so someone who has written a sheet can write a plate.

**[B04] A callout names a part by its `data-slot`, and the plate finds it live.** The leader runs from the callout's words to a dot on the part's box, re-measured when the layout changes. Leaders draw in front of the component and take no pointer events, so the component under them stays pressable.

**[B05] Callouts keep the folio's rule that no two leaders cross**, by ordering each side's callouts by their parts' heights. The plate holds a few callouts a window; one that cannot be placed without crossing is not drawn, and the generator's check reports it. The renderer's module ([F03]) is the reference for the rule and is not compiled into the page.

**[B06] The window wears the theme and the paper does not** (direction [B09]). The component stands on its theme's surface inside the window. A theme menu on the plate changes the component's theme.

**[B07] The plate reflows.** On a narrow screen the column drops under the window and callouts move under the component as a keyed list, with the dots still on the parts (direction [B10]).

**[B08] Every word is real text**, in the folio's faces loaded as web fonts: selectable, searchable and read by a screen reader. The leaders and dots are decoration and hidden from one.

**[B09] The plate has a still mode** for a primitive that cannot draw on the web: a picture in the window, callouts placed by fractions as a folio sheet's are, and a plain line saying there is no interactive version (direction [B08]).

---

## Open Questions {#open-questions}

- **How the capitals read as page text.** The folio's names and statements are tracked capitals, set for a large sheet. At page sizes a long statement in capitals may be hard to read. The arc draws one plate and shows it; the voices may want page sizes of their own, recorded beside the sheet's in `folio.json`.
- **Whether the plate can be drawn on the server.** Real text in the page's HTML before any script runs is better for search. That needs the plate, and the component inside it, to import cleanly outside a browser. The arc finds out; if the component cannot, the words around it still can.
- **Where it lives.** `tugdeck/library-docs/` beside the page sources was proposed.

---

## Non-goals {#non-goals}

- **A tugways primitive.** See [B01].
- **Changing the folio law or the renderer.** Direction [B12].
- **Charts and diagrams in a live plate's window.** A window here holds a component or a still picture.
- **Any primitive's content.** `library-docs-pilot-brief.md`.

---

## Exit {#exit}

**An arc, `live-plate`**, which waits on `gallery-standalone`. A first shape:

1. Generate the stylesheet from `folio.json`, with its stale check.
2. Draw the plate's frame: paper, title, window, caption, statement, column, colophon, on both papers.
3. Mount one gallery piece in the window, on its theme's surface, with the theme menu.
4. Draw callouts to live parts, with the no-crossing rule, and show the plate.
5. Add the narrow layout and the still mode.
