# Page sources

Each primitive the component showcase documents has one page source here: a directory named by the primitive's census id (the `## ` heading of its block in `tugdeck/scripts/component-surface.md`), holding two files.

```
pages/
  tug-badge/
    page.md      the description and the prop sentences
    plate.json   what the live plate shows
```

Only top-level primitives get a page; a directory whose name is not one is an error. Everything else on a page is computed from the census: the API table lists every surface type of the primitive, with the props a parent interface the census holds contributes expanded beneath it, and each prop sentence you write is joined to its row by name. `just library-docs` turns every page source into `tugdeck/library-docs/generated/<id>.json`; `just library-docs <id>` does one. The generated documents are checked in and never edited by hand.

The `tug-badge` page source is a worked example of the layout. Its words are placeholders that the showcase pilot (`briefs/library-docs-pilot-brief.md`) replaces.

## `page.md`

```markdown
<!-- optional comment lines, each a whole line -->
TugBadge is a small pill that labels a thing with a short word or number.

It may run to several paragraphs of Markdown.

## Props

- `emphasis`: How loudly the badge reads against its surface.
- `size`: The badge's text size.
```

- Leading lines that are a whole one-line HTML comment are skipped.
- The **description** is everything up to the `## Props` heading, or the end of the file. It must not be empty. `#` and `###` headings inside it are prose.
- `## Props` is optional. Under it, every non-blank line is `` - `<name>`: <sentence> ``, and a name is given once. The name is a member of one of the primitive's surface types, or of a parent the table expands; a sentence for a prop no row carries is an error.
- No other `## ` heading is allowed.

## `plate.json`

The plate description: what the live plate's window holds, and the column beside it. It follows the folio sheet (`tuglaws/folio.md`, *A sheet*).

```json
{
  "tugplate": 1,
  "paper": "cream",
  "title": "A badge says one short thing, and says it quietly",
  "window": {
    "piece": { "page": "gallery-badge" },
    "caption": "Badges",
    "statement": "Each emphasis reads at its own volume, and each role in its own colour.",
    "callouts": [
      { "slot": "tug-badge", "name": "Badge", "note": "the whole mark", "side": "left" }
    ]
  },
  "column": [{ "heading": "Emphasis" }, { "legend": "filled reads loudest, ghost quietest" }, { "param": "emphasis" }],
  "colophon": "Tug component library"
}
```

- The top-level keys are exactly `tugplate` (the number `1`), `paper`, `title`, `window`, `column` and `colophon`. A key not named here is an error at every level.
- `paper` is `cream` or `brown`.
- `title`, `window.caption`, `window.statement`, `colophon` and every callout's `name` are words that must not be empty.
- The window holds exactly one of:
  - `piece`, a live gallery page: `page` is the page's `componentId` (`gallery.html?page=<componentId>`), registered in `tugdeck/src/components/tugways/cards/gallery-registrations.tsx`. Every gallery page is one component's page, and the window holds it whole; there is no field for one part of it.
  - `picture`, a still image's path relative to this directory, for a primitive that cannot draw on the web. The file must exist.
- `callouts` is optional. A live window's callout names a `slot`: the primitive's own `data-slot` or one of its other slots, as the census lists them. A still window's callout gives `at: [x, y]`, each from 0 to 1, in place of a slot. `side` is `left` or `right`; `note` is optional.
- Each `column` item has exactly one of `heading`, `legend`, `key`, `param` (each a non-empty string) or `notes` (`{ "head": "…", "lines": ["…"] }`, at least one line).

What reading checks, and what it cannot. A callout's slot is checked against the census, which lists every slot the primitive's file and its parts can write; whether the chosen piece actually draws that slot is only known in a browser. The `tug-badge` plate calls out `tug-badge` and not `tug-badge-copy` for that reason: the census lists the copy slot, but no badge on the gallery page has copy text, so the live plate would find nothing to point at. The gallery page is checked by reading the gallery's registrations.
