<!-- tug-brief: 175b2cc2 -->
# The folio spec: one paper, one grid, three voices

**Purpose:** Tug has no way to draw a finished illustrated plate. Charts and diagrams draw in the user's theme, for reading in a transcript. A folio sheet is a different thing: one flat paper, drawn in fixed inks, meant to be published. This brief settles what a folio sheet is, and writes it down as a document and one token file, before anything draws one.

---

## Purpose {#purpose}

The user wants to "add folio sheets to Tug: a new way to draw finished illustrated plates as web content, modeled on Liven's folio design". A folio sheet is "one flat paper, cream or brown (each with its own ink colors), with a title, windows in putty holding a picture, a tugdiagram spec or a tugchart spec, text in three voices (names as engraved navy capitals in IBM Plex Sans Medium with wide tracking, statements in dark gray, dated notes in sepia serif italic), callouts (a name in the margin joined to a dot on the part by a bright cyan leader with no outline, laid on both sides so no two leaders cross), and a colophon line. Figures inside a window draw in the folio's inks, not the user's theme."

The user is equally firm about what must stay as it is: "This is purely an addition: the existing tugchart and tugdiagram looks, tuggraphics' diagram pen, the color roles and the themes must not change at all."

This is the first of three briefs on the cycle. This one writes the spec. `folio-render-brief.md` draws a sheet from it, and `folio-site-brief.md` places a drawn sheet on the web site.

---

## Evidence {#evidence}

**[F01] Liven already has the design, written as rules and a specimen.** `liven/docs/folios.md` gives the layout rules (one folio says one thing and its title says it; one paper; one grid; a window holds one drawing with a name and one sentence under it; at most seven windows a row; colour only on meaning; marks in red; callouts). It also gives the three voices, the colophon, and the two papers. `liven/notebooks/folio.liven` is the specimen: every size, tracking value, face and grid helper as numbers. **(verified, read)**

**[F02] The grid's numbers.** The sheet is 3600 × 2100. The leaf, where the windows stand, is at (80, 170) and measures 2700 × 1760. The text column starts at x 2880, with its first line at y 200. The title is centred at (1430, 84). Each window's cell keeps 130 px under the window for its caption and statement. A window is its cell less 40 px across and less 130 + 30 px down, with corners of radius 28. Column lines are 32 px apart for legends and 36 px apart for notes. The colophon's baseline is at (80, 2044). **(verified, `folio.liven`)**

**[F03] The voices' type.** Every name voice is IBM Plex Sans Medium, in capitals, in the names ink:

- title: 34 px, tracking 240
- caption: 26 px, tracking 160
- column heading: 28 px, in the heads ink
- key: 20 px, tracking 60, in the heads ink
- callout: 30 px, tracking 120
- callout note: 21 px, tracking 80, in the statements ink

Statements are the same face, in capitals and the statements ink: 20 px with tracking 100 under a window, and 22 px with tracking 80 in the column. A param is IBM Plex Mono at 20 px in the footer ink. A note head is IBM Plex Serif SemiBold Italic at 26 px, and a note is IBM Plex Serif Italic at 24 px, both in the notes ink and in sentence case. The colophon is Plex Sans Medium capitals at 18 px with tracking 140, in the footer ink. A leader is 5 px wide, its dot is 24 px across, and both draw in front of the drawing. Liven gives tracking without a unit. Reading it as thousandths of an em fits the skull folios (`notebooks/skull/out/01-schematic.png`), but that is an inference: the reference render settles it. **(verified for the numbers; the unit is inferred)**

**[F04] The two papers' inks**, as the user gave them, which agree with `folios.md`'s table:

|  | Cream | Brown |
| --- | --- | --- |
| Paper | #f7ecd7 | #9b7350 |
| Windows and column panel | #d9d2bd | #c9ad87 |
| Names (titles, captions, callouts) | #283846 | #1f2a36 |
| Statements | #46525e | #2e2a26 |
| Heads and keys | #e2262c | #8a1a1e |
| Notes | #7a4e2d | #3a1f0e |
| Footer line, params | #8d8e88 | #3e2f22 |
| Callout line and dot | #00b8d9 | #00b8d9 |

On cream, the column panel takes the paper's own colour and shows nothing. On brown, it takes the windows' tan and is drawn 32 px outside the column's words, so the words never stand on the brown. **(verified, `folios.md` *The two papers*)**

**[F05] Tug's faces cover all but the serif.** `tugdeck/public/fonts/` holds IBM Plex Sans Medium and IBM Plex Mono Regular, but no IBM Plex Serif face at all (a `grep -i serif` finds nothing). The serif italic and serif semibold italic must be added. IBM Plex is under the SIL Open Font License, which is permissive. **(verified)**

**[F06] A chart or diagram can already be drawn in inks of our choosing without touching the themes.** `tugtool chart render` (`tugrust/crates/tugtool/src/chart.rs`) resolves a standalone SVG's colour classes through a `tuggraphics::Palette`, a map from role to hex, built from the theme palette in `tuggraphics/src/palette.json`. A folio can supply its own `Palette` of the same shape. The roles (`ink`, `ink-muted`, `grid`, `surface`, `accent`, `good`, `bad`, `caution`, `outside`, `series-1`…`series-8`) and every theme stay exactly as they are. **(verified, read)**

---

## Decisions {#decisions}

**[B01] The spec is a document at `tuglaws/folio.md`.** It is written for Tug and carries Liven's rules where they hold here: one folio says one thing and its title says it, one paper, one grid, a window holds one drawing with its name and one sentence, at most seven windows a row, colour only on meaning, marks in the heads red, callouts, the three voices, and the colophon. It is a law-shaped document because a folio is a look that has to stay fixed, the way the chart look is. The notebook-workflow rules in `folios.md` (rounds, settled versus open, the index folio) belong to Liven's practice and are not carried over.

**[B02] One token file holds everything a folio draws by: `tugdeck/crates/tuggraphics/src/folio.json`.** It has three parts:

- `papers`: `cream` and `brown`, each with the eight inks of [F04] and its full chart-role map ([B04]);
- `grid`: the numbers of [F02];
- `voices`: each voice's face, size, tracking, case and ink of [F03].

It sits beside `palette.json` so that the renderer can include it in the same way, but it is a separate file, and `palette.json` is never edited. It is JSON because the Rust renderer reads it, and `tug-site` can read it too if it ever needs to.

**[B03] A sheet is written as JSON with a `"tugfolio": 1` field**, the same shape as the `tugchart` and `tugdiagram` specs, with no coordinates. It carries:

- `paper`: `cream` or `brown`;
- `title`;
- `windows`, laid out as `across` × `down` on the leaf, each window holding one of a `picture` (a path), a `tugchart` spec or a `tugdiagram` spec, with a `caption`, a `statement` and its `callouts`;
- `column`: a list of headings, legends, keys, params and dated notes;
- `colophon`.

The grid places everything, so a sheet changes paper by its `paper` field and nothing else. Within the cycle, the spec document gives the full field list. The user left this to the spec, and JSON is chosen because both sibling specs are JSON already and the renderer reads them with the same machinery.

**[B04] Each paper carries a complete chart-role map, so a figure in a window draws in the folio's inks.** The roles that map straight from [F04] are:

- `ink` → names
- `ink-muted` → statements
- `surface` → the window's putty
- `accent` → heads and keys
- `grid` → the footer ink at low alpha

The remaining roles (`good`, `bad`, `caution`, `outside`, `series-1`…`8`) get values chosen in this arc to read on putty, and are shown on the specimen ([B06]). The map is the folio's own, and no theme gains or loses a value.

**[B05] The sheet is 3600 × 2100, and there is one size.** Liven fixes every folio at that size, and the grid's numbers are written for it. A second size would need a second grid, and nothing in this conversation asks for one.

**[B06] The notes' serif is IBM Plex Serif**, Italic for a note and SemiBold Italic for a note head, as in `folio.liven`. This arc adds the two woff2 faces to `tugdeck/public/fonts/`. They are OFL-licensed, so they are permitted under Tug's permissive-only rule.

**[B07] The spec document carries a specimen sheet for each paper**: `folio-specimen-cream.json` and `folio-specimen-brown.json`, beside the token file. They are the inputs the renderer arc draws first, and they exercise every voice, a window of each kind, callouts on both sides, and the colophon. This arc writes them, and the next one draws them.

**[B08] Nothing existing changes.** This arc adds files and edits none: no change to `palette.json`, the theme CSS, the colour roles, the chart or diagram code, or the pen.

---

## Open Questions {#open-questions}

- **The tracking unit.** Thousandths of an em is the reading that fits ([F03]). The spec should state the unit once it has been checked against `notebooks/skull/out/01-schematic.png` by drawing the specimen. The renderer arc is where that drawing first happens, so the spec states the unit and the renderer arc confirms it.
- **The outcome and series roles' values on each paper** ([B04]). These are colour choices that prose cannot settle. Choose them so each reads on both putties, and record them in the token file.

---

## Non-goals {#non-goals}

- **No change to how charts and diagrams look in the Session card**, to the theme palette, or to the colour roles. A folio uses those roles through a map of its own, and that is all.
- **No notebook workflow.** Liven's rounds, open and settled folios, and the index folio are not part of this cycle.
- **No second sheet size and no gradient paper.** A folio has one paper, and it is flat.
- **Not a `tugfolio` transcript fence.** Folios are web content for now. A fence that draws one in the Session card is not on this cycle.

---

## Exit {#exit}

**An arc, `folio-spec`.** It writes `tuglaws/folio.md`, `tugdeck/crates/tuggraphics/src/folio.json`, the two specimen sheets, and the two IBM Plex Serif faces, and touches no existing file. A first sensible order:

1. Write the token file from [F02]–[F04].
2. Write the document around it.
3. Write the specimen sheets.
4. Add the faces last.

`folio-render` waits on this arc.
