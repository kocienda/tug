<!-- tug-brief: c250b45f -->
# Library docs generator: one recipe regenerates a primitive's page

**Purpose:** A showcase page has parts that can be computed from the library: the API table, the plate's screenshot, where each callout points, and the rendered folio. Give them one generator, so regenerating after the library changes is one command.

The shared findings and decisions are in `library-showcase-brief.md`, cited here as "direction".

---

## Purpose {#purpose}

The user: "We need a *simple* way to audit and then regenerate the folios and content as the underlying component library changes." This brief is the regenerate half; the audit half is `library-docs-gate-brief.md`.

---

## Evidence {#evidence}

**[F01] The census has what an API table needs** (direction [F05]): tier, component, slots, and each prop's type. It is Markdown written for people; the generator needs the same data in a form it can read, from `tugdeck/scripts/component-census.ts`. **(the snapshot was read; the script was not)**

**[F02] A folio window takes a picture and callouts placed by fractions.** A window's `picture` is a path to an image, and a callout's `at` is `[x, y]` as fractions of the drawing (`tuglaws/folio.md`). Set by hand, those fractions go wrong whenever the component is restyled. **(verified, read)**

**[F03] Every part of a primitive carries a `data-slot`.** The census lists each primitive's `data-slot` and its other slots, and the library-use law requires `data-slot="tug-<name>"`. A part can therefore be found in a live page by name. **(verified, read)**

**[F04] The standalone gallery and the portrait shape are other briefs' work** (`gallery-standalone-brief.md`, `folio-portrait-brief.md`). This generator reads from the first and renders through the second.

---

## Decisions {#decisions}

**[B01] Each documented primitive has one page source in this checkout.** It holds what a person writes: the prose, and a folio sheet for the plate. `tugdeck/library-docs/<name>/` was proposed as its home. Everything else on the page is generated beside it.

**[B02] The API table is generated from the census** (direction [B05]). The census script gains a machine-readable output if it has none; the snapshot `component-surface.md` stays what it is.

**[B03] A plate's picture is captured from the standalone gallery** (direction [B03]) by a headless browser, in WebKit, the engine the app uses, wearing the fixed theme for the sheet's paper (direction [B08]).

**[B04] A callout names a part, and the generator finds it.** In the page source's sheet a callout gives the part's `data-slot` in place of `at`. The capture step reads that part's box in the live page and writes the fractions. The sheet the renderer receives is an ordinary folio sheet, so the folio law and the renderer do not change. A callout naming a part the page does not draw is an error the generator reports.

**[B05] Each plate is rendered in both shapes** by `tugtool folio render`.

**[B06] A primitive in the "does not run on the web" pile is generated the same way**, and its page is marked as having no interactive version (direction [B07]). If such a primitive cannot be drawn in the standalone gallery at all, its picture is captured from the app instead; `gallery-standalone`'s report says which primitives those are.

**[B07] One `just` recipe regenerates everything, and one argument narrows it to a primitive.** It is deterministic for everything but pixels: the same inputs give the same API table, the same sheet and the same callout fractions to a stated rounding.

**[B08] Every generated file records what it was made from**, as a hash of its inputs, so the gate can tell a current file from a stale one without regenerating it.

---

## Open Questions {#open-questions}

- **What a screenshot frames.** A gallery page shows a primitive in several states. The page source has to say which element of the gallery page the plate pictures; the arc settles how (a test id on the gallery page is the likely answer) with the first real page.
- **Whether screenshots are byte-stable across machines.** If they are not, the gate checks them by their recorded input hash and not by their bytes, which [B08] already allows for.

---

## Non-goals {#non-goals}

- **The gate.** `library-docs-gate-brief.md`.
- **Writing any primitive's prose.** `library-docs-pilot-brief.md`.
- **Exporting to the site.** `library-docs-export-brief.md`.
- **A new folio window kind.** See [B04]: the generator resolves parts before the renderer sees the sheet.

---

## Exit {#exit}

**An arc, `library-docs-generator`**, which waits on `gallery-standalone` and `folio-portrait`. A first shape:

1. Fix the page source's layout, with one primitive as the worked example.
2. Generate the API table from the census.
3. Capture the plate's picture and resolve its callouts from the standalone gallery.
4. Render the plate in both shapes.
5. Record each output's input hash, and add the `just` recipe.
