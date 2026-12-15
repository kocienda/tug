<!-- tug-brief: b243264c -->
# Library docs pilot: five primitives, end to end

**Purpose:** Before pages are written for the whole library, write five completely, so the page's shape is settled on real components and not in the abstract.

The shared findings and decisions are in `library-showcase-brief.md`, cited here as "direction".

---

## Purpose {#purpose}

The user wants "some wonderful descriptions and API documentation and excellent visuals that people can see and try". The library has about 95 primitives. Writing five first is how the page's shape, the plate's composition and the prose's voice are found once, and not corrected ninety times.

---

## Evidence {#evidence}

**[F01] The live plate, the generator and the gate exist by the time this arc runs** (`live-plate-brief.md`, `library-docs-generator-brief.md`, `library-docs-gate-brief.md`). This arc is their first real use. **(not yet built)**

**[F02] `gallery-standalone`'s report sorts each primitive** into runs on the web or does not. **(being written)**

**[F03] The census gives a prop's type and no words about it** (direction [F05]). What a prop is for is new writing. **(verified, read)**

---

## Decisions {#decisions}

**[B01] Five primitives get finished pages: four that run on the web and one that does not.** The user did not name them, so the arc chooses from `gallery-standalone`'s report, for spread: a simple control, a control with states, a container, a primitive with many parts, and one that cannot act on the web. The arc states its five before writing, and the user may swap any.

**[B02] A page has four parts**: the description, the live plate, the API table, and its place in the contents.

**[B03] A plate follows the folio's rules for words**: its title is a claim about the component, its statement says what to see in the present tense, and callouts name the parts a reader must find. The column says what the folio's column says: what each part is, in legends and params.

**[B04] Each prop gets one sentence saying what it is for**, kept in the page source and joined to the generated table by the prop's name. A prop with no sentence is listed with its type alone; the gate does not demand the sentence.

**[B05] What the pilot learns goes back into the live plate, the generator and the gate in this arc.** A page source layout that proves awkward, a callout that lands badly, a gate clause that fires wrongly: these are fixed here, so the remaining pages start from tools that have been used.

**[B06] The pilot ends with all five on the coverage list and the gate green.**

---

## Open Questions {#open-questions}

- **The prose's voice.** The site has a voice and the laws have another. The first page is shown to the user before the other four are written.
- **Which piece of a gallery page a plate holds.** One instance with callouts may be enough; a row of its states may be better. The first plate is shown before the rest are composed.

---

## Non-goals {#non-goals}

- **The remaining pages.** Promised on the cycle, and briefed once this pilot has settled the shape.
- **The site's page layout.** `showcase-site-pages-brief.md`.
- **Waiting on the cross-engine fixes.** The four live primitives are chosen from those that already run.

---

## Exit {#exit}

**An arc, `library-docs-pilot`**, which waits on `library-docs-gate` and `live-plate`. A first shape:

1. Name the five, from the report.
2. Write the first page completely and show it.
3. Write the other four.
4. Fold what was learned into the live plate, the generator and the gate.
5. Add the five to the coverage list and run the gate.
