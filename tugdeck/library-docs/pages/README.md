# Page sources

Each primitive the component showcase documents has one page source here: a directory named by the primitive's census id (the `## ` heading of its block in `tugdeck/scripts/component-surface.md`), holding two files.

```
pages/
  tug-badge/
    page.md      the description and the prop sentences
    plate.json   what the live plate shows
```

Only top-level primitives get a page; a directory whose name is not one is an error. Everything else on a page is computed from the census: the API table lists every surface type of the primitive, with the props a parent interface the census holds contributes expanded beneath it, and each prop sentence you write is joined to its row by name. `just library-docs` turns every page source into `tugdeck/library-docs/generated/<id>.json`; `just library-docs <id>` does one. The generated documents are checked in and never edited by hand.

Six pages are finished, and any of them is a worked example: `tug-push-button` (a control whose props are mostly inherited), `tug-switch` (a control with states), `tug-box` (a container), `tug-tabs` (a primitive with parts), `tug-file-chooser` (one that cannot act outside Tug.app) and `tug-badge`.

## The voice

A description says what the primitive is for in plain present-tense sentences, beginning with its name: what it does, when to reach for it, and how it tells its owner what happened. A prop sentence says what the prop is for, not its type, which the table already shows; where the values are a short list, it names them and says what each means. Words a person sees in the app (Return, Tab, Browse) are written as they see them; the names of code (props, actions, slots) go in backticks.

## `page.md`

```markdown
<!-- census: sha256:… -->
<!-- optional comment lines, each a whole line -->
TugBadge is a small pill that labels a thing with a short word or number.

It may run to several paragraphs of Markdown.

## Props

- `emphasis`: How loudly the badge reads against its surface.
- `size`: The badge's text size.
```

- Leading lines that are a whole one-line HTML comment are skipped. One of them is the **census stamp**, which `just library-docs-stamp <id>` writes; never write it by hand (see *The gate* below).
- The **description** is everything up to the `## Props` heading, or the end of the file. It must not be empty. `#` and `###` headings inside it are prose.
- `## Props` is optional. Under it, every non-blank line is `` - `<name>`: <sentence> ``, and a name is given once. The name is a member of one of the primitive's surface types, or of a parent the table expands; a sentence for a prop no row carries is an error. A hyphenated name, such as `aria-label`, is written bare.
- Inherited props are rows like any other, and each wants its sentence on this page: TugPushButton's table holds two props of its own and thirty-eight from TugButton. A sentence is not shared between pages yet, so the next button page writes those again.
- A prop whose type is a list of items (TugTabs' `items`) shows only that type in the table; the item's own fields are not expanded. Name them in the prop's sentence or the description.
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

`plate.html?page=<id>` in the standalone gallery build draws a page's plate from its generated document, so a plate can be looked at before it is committed: build with `bunx vite build --config vite.gallery.config.ts`, serve `dist-gallery/`, and open that address.

- The top-level keys are exactly `tugplate` (the number `1`), `paper`, `title`, `window`, `column` and `colophon`. A key not named here is an error at every level.
- `paper` is `cream` or `brown`.
- `title`, `window.caption`, `window.statement`, `colophon` and every callout's `name` are words that must not be empty.
- The window holds exactly one of:
  - `piece`, a live gallery page: `page` is the page's `componentId` (`gallery.html?page=<componentId>`), registered in `tugdeck/src/components/tugways/cards/gallery-registrations.tsx`, either in a `registerCard({ … })` block or as an entry of the table of cards a loop registers. Read the id there rather than guessing it: TugPushButton's page is `gallery-buttons`, not `gallery-push-button`. Every gallery page is one component's page, and the window holds it whole; there is no field for one part of it.
  - `picture`, a still image's path relative to this directory, for a primitive that cannot draw on the web. The file must exist.
- `callouts` is optional. A live window's callout names a `slot`: the primitive's own `data-slot` or one of its other slots, as the census lists them, and optionally `nth`, which of the parts wearing that slot it points at, counting from 1 in the page's order (the first when absent). A still window's callout gives `at: [x, y]`, each from 0 to 1, in place of a slot. `side` is `left` or `right`; `note` is optional.
- Each `column` item has exactly one of `heading`, `legend`, `key`, `param` (each a non-empty string) or `notes` (`{ "head": "…", "lines": ["…"] }`, at least one line).

What reading checks, and what it cannot. A callout's slot is checked against the census, which lists every slot the primitive's file and its parts can write; whether the chosen piece actually draws that slot is only known in a browser. The `tug-badge` plate calls out `tug-badge` and not `tug-badge-copy` for that reason: the census lists the copy slot, but no badge on the gallery page has copy text, so the live plate would find nothing to point at. The same holds for a part the gallery hides outside Tug.app (TugFileChooser's Browse button) or draws only when room runs out (TugTabs' overflow menu). The gallery page is checked by reading the gallery's registrations.

A callout's dot sits on the left or right edge of the part it names, so a part that draws nothing of its own, such as a `plain` TugBox, puts the dot on whatever sits at its edge. Call out such a part once, and let the note say what it spans.

## The gate

`just lint` runs the `library-docs-gate` check (`bun run docs:gate` in `tugdeck`), which refuses a page that has fallen behind the library. It launches no browser and regenerates nothing: it reads the generated documents, the page sources, the coverage list and the census. Every failure is one line, `<file>: <field>: <message> — repair: <what to run>`. It fails on:

- **a stale output**: a generated document whose recorded `inputs` hash is not the hash its page source, its census entries and the generator give now, a page source with no generated document, or a generated document with no page source. Repair: `just library-docs <id>`, or `just library-docs` to remove an orphan.
- **unreviewed prose**: a `page.md` whose census stamp is missing or is not its primitive's census entry hash now. The stamp covers the primitive's census entry alone (its props, parts and types), so a change inside a component that leaves those alone does not touch it. Repair: read the prose against the change, then `just library-docs-stamp <id>`.
- **a missing or orphaned page**: a primitive on the coverage list with no page source, a page source whose primitive is gone from the census, or a page source the coverage list does not name.
- **a dead callout**: a live callout naming a slot the census no longer lists for its primitive.

A page source missing `page.md` or `plate.json`, a `plate.json` that does not parse, and a malformed coverage list fail too. Whether the gallery piece really draws a listed slot is not the gate's to check, since only a browser knows.

### Re-stamping is the review

`just library-docs-stamp <id>` (`bun run docs:stamp <id>` in `tugdeck`) is the recorded act of reading a page's prose against its primitive. It prints what changed in the census entry since the last stamp, read from the census snapshot at the newest commit whose `page.md` carries the old stamp, or says it cannot show the change when no commit does. Then it writes the current stamp and regenerates the page, so a re-stamp never leaves the page stale. Read the prose against what it printed, edit the prose if it no longer holds, and commit the stamp with the edit.

### The coverage list

`tugdeck/library-docs/coverage.txt` names the primitives the showcase covers, one census id per line, with `#` comments. It only grows: a page is added to it in the change that writes the page, and once a primitive is on it, its page may not be removed while the primitive lives. A public primitive that is not listed yet is not a failure. When the list reaches every public primitive, the gate is to read the census's tier in its place.

## Export

`just library-docs-export [<site-dir>]` carries the finished pages to the web site: it refuses while the gate is red, builds the showcase bundle (each page's live plate loads alone, in a frame), and replaces the two directories it owns in a `tug-site` checkout, the base checkout's sibling unless a path is given. Committing and publishing the site stay by hand. What it writes there, and the contract the site reads, is `library-docs/export/README.md`, which the export copies into both directories.
