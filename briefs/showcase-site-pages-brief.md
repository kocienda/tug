<!-- tug-brief: 90617535 -->
# Showcase pages on the site: contents, live plate and API

**Purpose:** Give the exported showcase its pages on the Tug web site: a table of contents, and a page per primitive where a reader can read about a component, see its parts named and try it.

The shared findings and decisions are in `library-showcase-brief.md` in the tug checkout, cited here as "direction".

---

## Purpose {#purpose}

The user: "There should be a table of contents, some wonderful descriptions and API documentation and excellent visuals that people can see and try."

---

## Evidence {#evidence}

**[F01] The site can already mount React.** It depends on `@astrojs/react` and React 19. **(verified, from `package.json` at `02e09cd`)**

**[F02] The site has `remark-toc`, `rehype-slug` and `rehype-autolink-headings`**, which give a page its own contents and linkable headings. **(verified, from `package.json`)**

**[F03] The site keeps its own theme table** in `src/theme/themes.ts`, and its `tug-ui/` components recolour "with the theme menu". **(verified, read)**

**[F04] The export delivers, per primitive, one page document, and once, the showcase bundle that holds the live plate** (`library-docs-export-brief.md`). **(not yet built)**

---

## Decisions {#decisions}

**[B01] The showcase is a section of the site with a contents page and one page per primitive.** The contents page lists every exported primitive, grouped as the library groups them, each with one line saying what it is.

**[B02] A primitive's page has, in order: the description, the live plate, the API table.** The reader meets what the component is, sees its parts named on the thing itself and tries it, then looks up a prop.

**[B03] The live plate comes from the exported bundle and is mounted as an island** (direction [B02]). The site writes none of it and restyles none of it: the plate's paper, inks and voices are the folio's, and the page around it is the site's.

**[B04] The plate's own layout handles the narrow screen** (direction [B10]); the page gives it the full content width and nothing more.

**[B05] A primitive with no web version shows what its plate shows**: the still picture, or the live but inert component, with the plate's own line saying so (direction [B08]).

**[B06] The description and the API table are ordinary HTML in the site's type**, so they are searchable and match the rest of the site.

**[B07] The pages read only what the export wrote.** Nothing in the showcase section is edited by hand in the site; a change is made in the tug checkout and exported again.

---

## Open Questions {#open-questions}

- **Where the arc runs.** The work is commits to `tug-site`; this brief is written in the tug checkout with the rest of its cycle. The arc is opened from a `tug-site` checkout and placed on this cycle from there.
- **The section's address and its place in the site's navigation.** The user's choice.
- **How the site's own look sits beside the folio's.** A page in the site's type holding a plate on cream or brown paper is two looks on one page. The first page is shown to the user; the section may want a quieter page frame than the rest of the site.

---

## Non-goals {#non-goals}

- **Retiring `tug-ui/`.** `tug-ui-retire-brief.md`, after this.
- **Pages for more than the export holds.** The section shows what was exported: five at first.
- **A code playground.** The reader tries the component; they do not edit code. Direction [B01].
- **Rendered folio sheets of components.** Direction [B02].

---

## Exit {#exit}

**An arc, `showcase-site-pages`**, in the `tug-site` checkout, which waits on `library-docs-export`. A first shape:

1. Add the section, its contents page and the primitive page's layout.
2. Mount the live plate from the bundle.
3. Render the description and the API table.
4. Check the five pilot pages on a desktop and a phone-width viewport.
