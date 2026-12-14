<!-- tug-brief: 47ffc370 -->
# Folio sheets on the web site: `Folio.astro`

**Purpose:** Put a rendered folio sheet on a page of the Tug web site, with a caption under it and a lightbox to see it at full size.

---

## Purpose {#purpose}

The user asked for "a Folio.astro component in /Users/kocienda/Mounts/u/src/tug-site that places a rendered sheet on a page with a caption and a lightbox". Folio sheets are "finished illustrated plates as web content", and this is the step that makes them web content.

The sheet itself is defined in `folio-spec-brief.md` and drawn by `tugtool folio render`, which is settled in `folio-render-brief.md`. This component only places a sheet that has already been drawn.

---

## Evidence {#evidence}

**[F01] `tug-site` already has a lightbox.** `src/components/LightboxImage.astro` takes `src` and `alt` and throws without `alt`. It prefixes the path through `path()` from `src/lib/site`, because MDX components are not visited by the base-path plugin. It draws a thumbnail button with a "Click to enlarge" hint, and opens a dialog overlay keyed by a generated id. **(verified, read)**

**[F02] `tug-site` is its own git repository**, separate from this checkout, at `/Users/kocienda/Mounts/u/src/tug-site`. Its latest commit is `5bbb869`. Its components live in `src/components/`, with a `tug-ui/` subfolder of components that mirror the app. **(verified)**

**[F03] A rendered sheet is a self-contained SVG and a PNG of the same drawing at 3600 × 2100.** By `folio-render`'s [B06], the SVG draws the same as an `<img>` on a page without Tug's fonts. **(settled by `folio-render`, not yet built)**

---

## Decisions {#decisions}

**[B01] `Folio.astro` lives at `src/components/Folio.astro` and takes `src`, `alt` and `caption`.** `src` is the rendered SVG's site-root path, and `alt` is required, as it is for `LightboxImage`. The caption is the page's own words about the sheet, set in the site's type under the figure. It is not repeated from the sheet's title, which is already on the sheet.

**[B02] It reuses `LightboxImage`'s overlay rather than adding a second lightbox.** The site gets one lightbox behaviour, including keyboard handling, close and focus return. If `LightboxImage` cannot take a caption or a wider frame as it stands, the arc extends it in a way that leaves every existing use unchanged.

**[B03] The page shows the SVG, and the PNG is the fallback.** The SVG stays sharp at the page's width and at full size in the lightbox. The PNG is used where an SVG cannot be, as an Open Graph image for example. The component takes an optional `png` for that.

**[B04] The figure keeps the sheet's 12:7 shape and its paper to the edge.** There is no frame or shadow the sheet does not draw, because a folio is one flat paper. The sheet scales to the content column's width.

**[B05] The rendered files are committed to `tug-site`'s `public/`.** They are drawn in the tug checkout by `tugtool folio render` and copied in by hand, so the site never runs `tugtool` at build time.

---

## Open Questions {#open-questions}

- **Where this arc runs.** Arcs open worktrees of this checkout, but `Folio.astro` is a commit to `tug-site` ([F02]). Either the arc is opened from a `tug-site` checkout, or the arc's work is committed to `tug-site` by hand when it lands. The user should choose before the arc is opened.
- **Which page shows the first sheet.** The brief adds the component and one use of it. Where that use goes (a journal post, a features page, or a page of its own) is the user's choice.

---

## Non-goals {#non-goals}

- **Rendering at site build time.** See [B05].
- **A folio viewer with pan and zoom.** The lightbox shows the sheet at full size, and that is all.
- **Restyling the sheet on the page.** The sheet's inks and voices are the sheet's own. The page styles only the caption.

---

## Exit {#exit}

**An arc, `folio-site`, which waits on `folio-render`.** A first shape:

1. Write `Folio.astro` over `LightboxImage`.
2. Render the cream specimen with `tugtool folio render` and copy it into `public/`.
3. Place it on one page with a caption.
4. Check the thumbnail, the lightbox and the caption in a desktop and a narrow viewport.
