<!-- tug-brief: 90617535 -->
# Showcase pages on the site: contents, plate, API and live demo

**Purpose:** Give the exported showcase its pages on the Tug web site: a table of contents, and a page per primitive where a reader can read about a component, see its plate and try it.

The shared findings and decisions are in `library-showcase-brief.md` in the tug checkout, cited here as "direction".

---

## Purpose {#purpose}

The user: "There should be a table of contents, some wonderful descriptions and API documentation and excellent visuals that people can see and try."

---

## Evidence {#evidence}

**[F01] The site can already mount React and show a folio.** It depends on `@astrojs/react` and React 19, and `src/components/Folio.astro` places a rendered sheet with a caption and a lightbox; one journal post uses it. **(verified, read at `02e09cd`)**

**[F02] The site has `remark-toc`, `rehype-slug` and `rehype-autolink-headings`**, which give a page its own contents and linkable headings. **(verified, from `package.json`)**

**[F03] The site keeps its own theme table** in `src/theme/themes.ts`, and its `tug-ui/` components recolour "with the theme menu". **(verified, read)**

**[F04] The export delivers, per primitive, prose, an API table and a plate in two shapes, and one demo bundle** (`library-docs-export-brief.md`). **(not yet built)**

---

## Decisions {#decisions}

**[B01] The showcase is a section of the site with a contents page and one page per primitive.** The contents page lists every exported primitive, grouped as the library groups them, each with one line saying what it is.

**[B02] A primitive's page has, in order: the description, the plate, the live demo, the API table.** The reader meets what the component is, sees its anatomy, tries it, then looks up a prop.

**[B03] The page shows the landscape plate on a wide screen and the portrait plate on a narrow one** (direction [B09]), chosen by the page, with the lightbox `Folio.astro` already has.

**[B04] The live demo is the real component from the exported bundle, mounted as an island** (direction [B03]). Nothing on a showcase page is a hand port.

**[B05] A primitive with no web version shows a plain line where the demo would be**, saying there is no interactive version for the web (direction [B07]).

**[B06] The live demo has a theme menu that sets the library's real themes** (direction [B08]). The plate does not change with it.

**[B07] The page's words are text on the page.** A folio's words are outlined shapes, invisible to search, so the description and the API table are ordinary HTML.

**[B08] The pages read only what the export wrote.** Nothing in the showcase section is edited by hand in the site; a change is made in the tug checkout and exported again.

---

## Open Questions {#open-questions}

- **Where the arc runs.** The work is commits to `tug-site`; this brief is written in the tug checkout with the rest of its cycle. The arc is opened from a `tug-site` checkout and placed on this cycle from there.
- **The section's address and its place in the site's navigation.** The user's choice.
- **Whether the demo's theme menu and the site's are one control.** [F03] says the site has its own. One menu driving both is tidier and may not be possible until the hand ports are retired.

---

## Non-goals {#non-goals}

- **Retiring `tug-ui/`.** `tug-ui-retire-brief.md`, after this.
- **Pages for more than the export holds.** The section shows what was exported: five at first.
- **A code playground.** The reader tries the component; they do not edit code. Direction [B01].

---

## Exit {#exit}

**An arc, `showcase-site-pages`**, in the `tug-site` checkout, which waits on `library-docs-export`. A first shape:

1. Add the section, its contents page and the primitive page's layout.
2. Place the plate, choosing the shape by width.
3. Mount the live demo from the bundle, with its theme menu.
4. Render the API table and the no-web-version line.
5. Check the five pilot pages on a desktop and a phone-width viewport.
