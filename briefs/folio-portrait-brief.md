<!-- tug-brief: 12cb9a2b -->
# Portrait folios: a second shape for phones

**Purpose:** A folio is one fixed landscape sheet, which is poor on a phone. Let the same sheet render in a portrait shape.

---

## Purpose {#purpose}

The user: "We should modify the code so that we can generate phone friendly vertical folios." And on the folio law's rule against it: "I never set this rule. So this is something that the AI decided, and I'm telling you, we can change it. We need a vertical layout."

---

## Evidence {#evidence}

**[F01] The law forbids a second size.** Rule 3 of `tuglaws/folio.md`: "The sheet has one size (`grid.size`), and the grid's numbers are written for it; there is no second size." **(verified, read)**

**[F02] A sheet gives no coordinates.** It is JSON with a paper, a title, rows of windows, a column and a colophon; "the grid places every part, so the same sheet changes paper by its `paper` field and nothing else." A callout's `at` is a fraction of its window's drawing, not a place on the sheet. **(verified, read)**

**[F03] The grid is one block of tokens.** `tugdeck/crates/tuggraphics/src/folio.json` `grid` holds `size`, `leaf`, `column`, `title_at`, `window`, `leader`, `callout` and `colophon_at`, and the renderer in `tugdeck/crates/tuggraphics/src/folio/` reads them. A row holds up to seven windows (`grid.window.max_across`), and the column stands at the leaf's right. **(verified in the law; the renderer's use of each token was not read)**

**[F04] Both specimens are byte-for-byte goldens** in `tugdeck/crates/tuggraphics/tests/folio-golden/`, and a `tugtool` test reads the rendered PNG back. **(verified, from the commit `c085c670b`)**

---

## Decisions {#decisions}

**[B01] One sheet, two grids.** The same sheet JSON renders landscape or portrait; the author writes nothing extra. This follows from [F02], and it means every existing sheet gains a portrait rendering at once.

**[B02] The law's rule 3 is rewritten to say two shapes.** The change is made in the open in `tuglaws/folio.md`: one grid for each shape, both in `folio.json`, and no third. The landscape grid's numbers do not change.

**[B03] In portrait the column stands under the leaf, and a row of windows wraps.** A portrait sheet is too narrow for seven windows across or a column at the right. The portrait grid has its own `max_across`, and a row longer than that continues on the next line with its windows in order. The title stays over the leaf and the colophon along the foot.

**[B04] `tugtool folio render` takes the shape as an option**, with landscape the default, so every existing invocation renders what it did. The verb reports as it does now.

**[B05] The landscape goldens do not change by a byte, and each specimen gains a portrait golden.**

---

## Open Questions {#open-questions}

- **The portrait sheet's size and its `max_across`.** They are design numbers the arc proposes by drawing the two specimens; a phone screen's proportions and legible type at phone width are the tests. The user sees the specimens before the numbers are fixed.
- **How a comparison row reads when it wraps.** Rule 6 holds a row's windows equal for comparison. Wrapped windows keep their size and scale, but they no longer stand side by side; the arc says in the law what a comparison is in portrait.

---

## Non-goals {#non-goals}

- **A sheet that picks its own shape, or a responsive SVG.** The site chooses which rendering to show; each rendering is one flat sheet.
- **A separate portrait sheet written by hand.** See [B01].
- **Any change to papers, inks or voices.**

---

## Exit {#exit}

**An arc, `folio-portrait`.** A first shape:

1. Add the portrait grid to `folio.json` and rewrite rule 3 and the grid section of `tuglaws/folio.md`.
2. Teach the renderer the second grid: the wrapped rows and the column under the leaf.
3. Add the shape option to `tugtool folio render`.
4. Render both specimens in portrait, show them, and fix the numbers.
5. Add the portrait goldens and confirm the landscape goldens are unchanged.
