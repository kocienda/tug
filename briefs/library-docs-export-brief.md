<!-- tug-brief: 9c711598 -->
# Library docs export: one recipe carries the showcase to `tug-site`

**Purpose:** The showcase is generated in this checkout and published from another repository. Make carrying it across one command.

The shared findings and decisions are in `library-showcase-brief.md`, cited here as "direction".

---

## Purpose {#purpose}

The user: "We generate the content here, and then export it to tug-site. We can add a `just` command to do so."

---

## Evidence {#evidence}

**[F01] `tug-site` is its own git repository** at `/Users/kocienda/Mounts/u/src/tug-site`, beside this checkout. Rendered folios reach it today by hand: `folio-site-brief.md` [B05] has them "copied in by hand" and committed to its `public/`. **(verified)**

**[F02] The site is Astro with MDX and React.** `package.json` names `astro`, `@astrojs/mdx`, `@astrojs/react` and React 19, and the package manager is pnpm. **(verified, read)**

**[F03] What there is to export**: per primitive, the prose, the API table, the plate in two shapes as SVG and PNG; and once for all, the demo bundle built from the standalone gallery, with the theme stylesheets and fonts it needs. **(settled by the earlier briefs, not yet built)**

---

## Decisions {#decisions}

**[B01] One `just` recipe exports everything**, from this checkout into a `tug-site` checkout. The site's location is the sibling directory by default and an argument otherwise.

**[B02] The export refuses to run while the gate is red.** What reaches the site has passed the audit (direction [B06]).

**[B03] The export writes into directories it owns, and replaces them whole.** A page removed here is removed there, and nothing written by hand in the site lives in those directories. It writes files and stops: committing and publishing `tug-site` stay the user's acts.

**[B04] The export records what it carried**: this checkout's commit and the time, in one file in the site, so a reader of the site's repository can tell which library the showcase shows.

**[B05] The demo bundle is built for embedding.** It is the standalone gallery's build, arranged so one primitive's demo can be mounted alone on its page without loading every other demo. The format the site's pages take the content in (MDX with data files beside it is the likely one) is settled with `showcase-site-pages`, which reads it.

---

## Open Questions {#open-questions}

- **Isolation of the demo's styles from the site's.** The library's stylesheets and the site's Tailwind styles will share a page. Whether the demo mounts in the page, in a shadow root or in a frame decides what the bundle looks like. The arc tries the simplest first and says what it found.
- **The bundle's weight.** The text editor and the chart engine are large. Per-primitive loading [B05] is meant to keep one page from paying for all; the arc measures it.

---

## Non-goals {#non-goals}

- **The site's pages.** `showcase-site-pages-brief.md`.
- **Committing or deploying `tug-site`.** See [B03].
- **Running the generator from the site's build.** Direction [B04].

---

## Exit {#exit}

**An arc, `library-docs-export`**, which waits on `library-docs-pilot`. A first shape:

1. Arrange the standalone gallery's build so a primitive's demo mounts alone.
2. Write the export recipe: gate first, then the owned directories, then the record.
3. Run it against the site with the five pilot pages and read what landed.
