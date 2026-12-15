<!-- tug-brief: 2958df9a -->
# Library docs gate: lint refuses a showcase page that has fallen behind

**Purpose:** A showcase that depends on someone noticing it is out of date will be out of date. Make the audit a check that fails.

The shared findings and decisions are in `library-showcase-brief.md`, cited here as "direction".

---

## Purpose {#purpose}

The user asked for "a *simple* way to audit" the folios and content "as the underlying component library changes". Offered an audit with a mechanical half and a reviewed half, the answer was: "We need a mechanical audit gate."

---

## Evidence {#evidence}

**[F01] The library already has gates of this kind.** `bun run audit:components` refuses a census snapshot that has fallen behind the tree, and holds per-file counts that may only fall (`tuglaws/library-use.md`). `tug-site` has `themes:check`, which exits 1 when a generated stylesheet is stale. **(verified, read)**

**[F02] The generator records each output's input hash**, and a plate's callouts name parts by `data-slot` (`library-docs-generator-brief.md` [B04], [B05]). **(settled there, not yet built)**

**[F03] The census marks each primitive's tier and lists its slots**, so "every public primitive" and "this part exists" are both things a script can read (direction [F05]). **(verified, read)**

**[F04] A live plate holds the real component** (direction [B02]), so there is no screenshot to fall behind: a restyled component is restyled on its page at the next export. What can go stale is what was generated or written: the API table, the prose, the callouts.

---

## Decisions {#decisions}

**[B01] The gate is one check in `just lint`, and it fails on any of four things:**

- **a stale output**: a generated file whose recorded input hash is not the current hash of its inputs;
- **unreviewed prose**: a page whose prose carries a census hash that is not its primitive's current one;
- **a missing or orphaned page**: a primitive the showcase covers with no page source, or a page source whose primitive is gone;
- **a dead callout**: a callout naming a part the census no longer lists for that primitive.

**[B02] Prose is reviewed by stamping it.** A page's prose carries the hash of its primitive's census entry as it stood when the prose was last read against it. When the API changes, the hash changes and the page fails. A command re-stamps the page, and running it is the recorded act of review. That is how hand-written words come under a mechanical gate: the gate cannot judge the prose, but it can refuse a page nobody has looked at since its subject changed.

**[B03] The prose stamp is the census entry alone**, not the primitive's source. A change inside a component that leaves its props and parts alone does not demand that its description be re-read.

**[B04] The gate launches no browser.** It reads hashes, the census and the page sources, so it is fast enough for `just lint`. A callout whose part the census lists but the chosen gallery piece does not draw is caught where a browser runs: the live plate does not draw it, and the standing browser check, when it exists, reports it.

**[B05] Coverage is a list that only grows.** The gate reads which primitives the showcase covers from one list. Until the remaining pages are written, a public primitive outside that list is not a failure; once a primitive is on it, its page may not be removed while the primitive lives. When the list reaches every public primitive, the gate reads the census's tier in its place.

**[B06] The gate's failure says what to run**: the regenerate recipe for a stale output, the re-stamp command for unreviewed prose.

---

## Open Questions {#open-questions}

- **Whether re-stamping should show the change.** A re-stamp that prints what changed in the census entry since the last stamp makes the review easier to do honestly. It is a small addition and the arc may take it.

---

## Non-goals {#non-goals}

- **Judging the prose.** No checker can. See [B02].
- **Regenerating inside the gate.** The gate reports; the recipe repairs.
- **Checking the site.** What `tug-site` holds is the export's concern.

---

## Exit {#exit}

**An arc, `library-docs-gate`**, which waits on `library-docs-generator`. A first shape:

1. Write the check over recorded hashes, the census and the page sources.
2. Add the prose stamp and the re-stamp command.
3. Add the coverage list.
4. Put the check in `just lint`, with a test that each of the four failures fails.
