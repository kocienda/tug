<!-- written by just library-docs-export in the tug checkout; do not edit -->
# The component showcase, exported

This directory was written by `just library-docs-export` in the tug checkout, and the next export replaces it whole. Do not edit anything in it: a change made here is lost, and a page removed in the tug checkout is removed here too. To change a page, change its source under `tugdeck/library-docs/pages/` in the tug checkout and export again.

The first line of this file is the export's marker. An owned directory that does not begin with it is refused rather than replaced, so a hand-made directory at the same path is never deleted.

## What lands in the site

```
<site>/public/tug/showcase/          owned; served at /tug/showcase/
  README.md                          this file
  showcase-plate.html                the plate page (one, for every page)
  embed.js                           the loader the site imports
  plates/<id>-<hash>.js              one chunk per page
  assets/…                           shared chunks, CSS, WASM (hashed)
  assets/themes/<name>.css           one per shipped theme (unhashed)
  fonts.css, fonts/*.woff2           the deck's Latin faces (no CJK)
<site>/src/showcase/                 owned; read by the site's build
  README.md                          this file
  export.json                        the record
  pages/<id>.json                    the page documents, byte for byte
```

## The record

`src/showcase/export.json` says which library the showcase shows:

```json
{
  "tugshowcase": 1,
  "commit": "<40-hex sha of HEAD in the exporting checkout>",
  "dirty": false,
  "exported": "2026-12-15T18:04:11.000Z",
  "base": "/tug/showcase/",
  "pages": [{ "id": "tug-badge", "component": "TugBadge" }]
}
```

`dirty` is true when the exporting checkout had uncommitted changes, so the pages may not match `commit` exactly. `pages` names every page document written, sorted by id.

## The page documents

Each `src/showcase/pages/<id>.json` is one page, with its keys in this order:

- `tugpage`: the number 1.
- `id`: the page's id, which is also the `?page=` its plate takes.
- `component`: the component the primitive exports, or `null`.
- `inputs`: the hash of what the page was generated from.
- `source`: where the page source lives in the tug checkout.
- `description`: the page's prose, as Markdown.
- `plate`: the plate's description: its title, paper, window (a live `piece` or a still `picture`, with its caption, statement and callouts), column and colophon.
- `api`: the component's API table.

## Showing a plate

Every plate stands in a frame of its own. The library's styles are document-wide, so in the site's page they would restyle the site, and the site's would restyle the component; in a frame neither reaches the other, and the site writes no styling for a plate.

```html
<div data-tug-plate="tug-badge"></div>
<script type="module">
  import { mountAll } from "/tug/showcase/embed.js";
  mountAll();
</script>
```

`embed.js` imports nothing. It exports two functions:

- `mountPlate(host, { page, theme? })` appends an `<iframe>` of `showcase-plate.html?page=<id>` (with `&theme=<name>` when given) to `host`, and returns the function that removes it. The frame is lazy, fills the host's width and starts with no height.
- `mountAll(root?)` mounts a plate in every `[data-tug-plate="<id>"]` under `root` (the document by default), starting in the theme `data-tug-theme` names, if any.

The plate page posts `{ tugShowcase: 1, page, height, title }` to its parent once it has drawn and whenever its height changes, and `embed.js` sets the frame's height and title from it. The plate page sizes nothing from the frame, so the frame grows to fit the plate. Its own theme menu changes only the component in its window.

## What a frame cannot do

- **A popup is clipped to its frame.** A menu, tooltip or popover a component opens draws inside the plate's document, so one that would reach past the plate is cut off.
- **There is no app behind the plate.** A component that asks the app's own server for something (the file chooser's completions ask `/api/fs/complete`) gets no answer from a static site, and behaves as it does with no connection: the file chooser's field stays plain text entry.

## Exporting again

From the tug checkout:

```
just library-docs-export [<site-dir>]
```

With no argument the site is the tug checkout's sibling `tug-site`. The export refuses, writing nothing, while any page has fallen behind the library (the library-docs gate is red), when the bundle does not build, when a page's plate would load another page's code, or when an owned directory lacks the marker. It ends by leaving the site's changes uncommitted: committing and publishing the site are done by hand.
