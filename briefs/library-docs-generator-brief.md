<!-- tug-brief: c250b45f -->
# Library docs generator: page sources, and the API table from the census

**Purpose:** A showcase page has a part a person writes and a part that can be computed from the library. Fix where the written part lives, and give the computed part one generator, so regenerating after the library changes is one command.

The shared findings and decisions are in `library-showcase-brief.md`, cited here as "direction".

---

## Purpose {#purpose}

The user: "We need a *simple* way to audit and then regenerate the folios and content as the underlying component library changes." This brief is the regenerate half; the audit half is `library-docs-gate-brief.md`.

This brief first included capturing screenshots and rendering folio sheets. The rework to live plates (direction [B02]) removed both: a plate holds the real component, so there is no picture to take and no sheet to render.

---

## Evidence {#evidence}

**[F01] The census has what an API table needs** (direction [F05]): tier, component, slots, and each prop's type. It is Markdown written for people; the generator needs the same data in a form it can read, from `tugdeck/scripts/component-census.ts`. **(the snapshot was read; the script was not)**

**[F02] A live plate takes its content as data** (`live-plate-brief.md` [B03]): paper, title, caption, statement, which gallery piece the window holds, callouts by `data-slot`, column items, colophon. **(settled there, being built)**

**[F03] The census lists every primitive's slots**, so a callout's part can be checked by name without a browser. **(verified, read)**

---

## Decisions {#decisions}

**[B01] Each documented primitive has one page source in this checkout.** It holds what a person writes: the description, one sentence per prop where there is one to say, and the plate description ([F02]). `tugdeck/library-docs/<name>/` was proposed as its home.

**[B02] The API table is generated from the census** (direction [B06]). The census script gains a machine-readable output if it has none; the snapshot `component-surface.md` stays what it is. A prop's sentence from the page source is joined to its row by the prop's name.

**[B03] The generator writes one page document per primitive**: the description, the plate description, and the API table, in the form the export carries. It is deterministic: the same inputs give the same bytes.

**[B04] The generator validates a plate description as it reads it**: every callout names a slot the census lists for that primitive, the gallery piece it names exists, and the required words are present. An error names the page and the field.

**[B05] Every generated file records what it was made from**, as a hash of its inputs, so the gate can tell a current file from a stale one without regenerating it.

**[B06] One `just` recipe regenerates everything, and one argument narrows it to a primitive.**

---

## Open Questions {#open-questions}

- **How a page source names a piece of a gallery page.** A gallery page shows a primitive in several states; the window wants one. A test id on the gallery page is the likely answer, settled with the first real page.
- **The page source's file format.** Markdown with a data block, or a data file beside Markdown. The arc picks with one primitive as the worked example.

---

## Non-goals {#non-goals}

- **Screenshots, and rendering folio sheets.** Removed by the rework; see Purpose.
- **The gate.** `library-docs-gate-brief.md`.
- **Writing any primitive's prose.** `library-docs-pilot-brief.md`.
- **Exporting to the site.** `library-docs-export-brief.md`.

---

## Exit {#exit}

**An arc, `library-docs-generator`**, which waits on `gallery-standalone`. A first shape:

1. Fix the page source's layout, with one primitive as the worked example.
2. Give the census a machine-readable output and generate the API table from it.
3. Read and validate the plate description.
4. Write the page document with its input hash, and add the `just` recipe.
