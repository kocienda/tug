# Folio

*A folio sheet is a finished illustrated plate: one flat paper, drawn in fixed inks, meant to be published. It is not a chart and not a diagram. Charts and diagrams draw in the user's theme, for reading in a transcript; a folio draws in its paper's own inks, and looks the same wherever it is shown.*

*The design is Liven's (`../liven/docs/folios.md` in the Liven checkout beside this one, with `../liven/notebooks/folio.liven` as its specimen), carried here where it holds for Tug. Every number a folio draws by lives in one token file, [`tugdeck/crates/tuggraphics/src/folio.json`](../tugdeck/crates/tuggraphics/src/folio.json), and this document names those numbers by their keys and never restates them.*

---

## What a folio is

A folio is one sheet of one fixed size, on one paper, laid out by one grid, in three voices of type. It holds:

- a **title**, over the leaf;
- **windows** on the leaf, each holding one drawing: a picture, a `tugchart` spec or a `tugdiagram` spec, with a caption and a statement under it and callouts in its margins;
- a **column** at the right, holding headings, legends, keys, params and dated notes;
- a **colophon**, one line along the foot.

A sheet is written as JSON with `"tugfolio": 1`, the same shape as the `tugchart` and `tugdiagram` specs, and like them it gives **no coordinates on the sheet**. The grid places every part, so the same sheet changes paper by its `paper` field and nothing else.

A folio adds to Tug and changes nothing in it. The chart and diagram looks, the diagram pen, the colour roles, `palette.json` and every theme stay exactly as they are; a folio reaches the roles only through a role map of its own.

## The rules

1. **One folio says one thing, and its title says it**, as a claim or a sentence: "a request is checked before it reaches the store", never a bare subject ("the server").
2. **One paper a folio.** Every sheet is one flat paper, cream or brown, never a gradient. Its windows stand on putty.
3. **One grid, one size.** The title stands over the leaf, the leaf holds the windows, the column holds the text at the right, and the colophon runs along the foot. The sheet has one size (`grid.size`), and the grid's numbers are written for it; there is no second size.
4. **A window holds one drawing**, with its name (the caption) under it and one sentence (the statement) saying what to see. The drawing stays inside its window.
5. **At most seven windows a row** (`grid.window.max_across`). A survey that needs more is several folios.
6. **A comparison holds everything equal but the thing compared**: the same view, size and scale across a row, and the thing at rest beside the things changed.
7. **Colour is spent only on meaning**, and the column names each colour a drawing uses, in a legend.
8. **Marks are in the heads ink**: landmarks, rules read off a reference, their letters and numbers, and the heading of their key. Where a drawing is itself in that red, its marks take another role of the paper's map instead.
9. **A part is named by a callout** where the reader must find it on the drawing: its name in the names ink, what it does under it, in the window's margin beside the drawing, and a leader from the words to a dot on the part. The leader and its dot are one bright magenta (the `leader` ink), dark enough to read on the putty and the paper and bright enough to read on a dark drawing, with no casing or outline, and they draw in front of the drawing so it never covers them. A callout points at content and never blocks it: its dot touches the part at the edge that faces its words, never on top of words or a mark the reader must read, and its leader never runs across another part's words. Callouts are laid on both sides so that no two leaders cross. Letters and a key in the column are for marks too many or too close for callouts.
10. **A statement says what to see, in the present tense.** A number belongs in a figure, where it is drawn from data, or in a dated note, which says what was so that day.
11. **A picture is placed only where its license lets it be copied.** Otherwise the folio carries what was measured off it, never the picture.
12. **Every folio has a colophon**: one line saying what the sheet is and when it was drawn. It carries no commit.

Liven's notebook practice — rounds, open and settled folios, the index folio — belongs to Liven and is not part of a Tug folio.

## The two papers

`folio.json` `papers` holds `cream` and `brown`. Each paper has eight inks, under `inks`:

| Ink | What draws in it |
| --- | --- |
| `paper` | the sheet |
| `putty` | the windows, and the column's panel on brown |
| `names` | the title, captions, callouts |
| `statements` | statements, legends, callout notes |
| `heads` | column headings, keys, marks |
| `notes` | note heads and notes |
| `footer` | the colophon and params |
| `leader` | callout leaders and their dots |

**The column's words never stand on the brown.** Each paper's `column_panel` says what the column stands on: on cream the panel takes the paper's own ink and shows nothing; on brown it takes the putty and is drawn `outset` px outside the column's words. The title, the captions and the colophon stand on the paper on either.

### The role map

A figure in a window draws in the folio's inks, not the user's theme. Each paper carries `roles`, a complete map from every chart role (`ink`, `ink-muted`, `grid`, `surface`, `accent`, `good`, `bad`, `caution`, `outside`, `series-1`…`series-8`) to a colour, the same shape as one theme's entry in `palette.json`, so a renderer resolves a figure through it exactly as `tugtool chart render` resolves one through a theme. Five roles come straight from the inks:

| Role | Ink |
| --- | --- |
| `ink` | `names` |
| `ink-muted` | `statements` |
| `surface` | `putty` |
| `accent` | `heads` |
| `grid` | `footer`, at a quarter alpha |

The outcome and series roles are chosen for the folio: each stands at least 3:1 against its own paper's putty, and the specimens draw every one of them. The map belongs to the folio; no theme gains or loses a value.

## The grid

`folio.json` `grid` gives every position, in px on the sheet:

- `size`: the sheet.
- `leaf`: where the windows stand (`x`, `y`, `w`, `h`).
- `column`: the text's left edge and first line (`x`, `y`), and the pitch between lines: `legend_pitch` for headings, legends, keys and params, `note_pitch` for notes.
- `title_at`: the title's centre.
- `window`: how a window sits in its cell. The leaf is cut into `down` rows, and each row into as many equal cells as it has windows. A window is its cell less `inset_x` across and less `caption_room` + `inset_y` down, sits `caption_room` / 2 above its cell's centre, and has corners of `radius`. Its drawing stands `pad` inside it on every side. A chart or diagram is laid out at that width over `figure_scale` and drawn at most `figure_scale` times its own size, so its type stands in proportion to the sheet's. Its caption's baseline is `caption_dy` below the top of the caption room, and its statement's `statement_dy` below the caption.
- `leader`: the leader's stroke `width`, the dot's diameter (`dot`), its ink, and that it draws `in_front` of the drawing.
- `callout`: how callouts stand in a window's margins. A margin is as wide as its widest callout, and the drawing is fitted in what is left, `gap` from each margin that holds words. A note's baseline is `note_dy` below its name's, two callouts on a side are `spacing` apart, and a leader starts `standoff` from its words, level with the middle of the name's capitals.
- `colophon_at`: the colophon's baseline start.

In the column, each item takes one line at its pitch, and a heading or a run of notes after anything else is preceded by one blank legend line.

## The three voices

`folio.json` `voices` gives each voice its `face`, `size`, `tracking`, `case`, `ink` and `align`. **Tracking is in thousandths of an em** (`tracking_unit`, `em/1000`): Liven gives tracking without a unit, and thousandths of an em is the reading that fits its renders, confirmed by drawing the cream specimen beside Liven's skull schematic, whose title and headings it matches.

**Names** are engraved capitals, widely spaced, in IBM Plex Sans Medium:

| Voice | Where | Ink |
| --- | --- | --- |
| `title` | over the leaf | `names` |
| `caption` | under a window | `names` |
| `heading` | a heading of the column | `heads` |
| `key` | a mark's letter and its meaning | `heads` |
| `callout` | a part's name, in a window's margin | `names` |

**Statements** say what something is, in the present tense, in the same face, in capitals:

| Voice | Where | Ink |
| --- | --- | --- |
| `statement` | the sentence under a caption | `statements` |
| `legend` | a line of the column | `statements` |
| `callout-note` | what a called-out part does, under its name | `statements` |
| `param` | an identifier as the code spells it, in IBM Plex Mono, as written | `footer` |

**Notes** are the working hand: IBM Plex Serif italic, in sentence case, in the notes ink. A run of notes is headed by its date and what it was (`note-head`, SemiBold Italic), and each `note` says what was tried, what was seen, what is still wrong, or what comes next.

The **colophon** is its own voice, small capitals in the footer ink.

The faces are the woff2 files in `tugdeck/public/fonts/` whose names the voices give: `IBMPlexSans-Medium`, `IBMPlexMono-Regular`, `IBMPlexSerif-Italic` and `IBMPlexSerif-SemiBoldItalic`, all under the SIL Open Font License.

## A sheet

A sheet is one JSON object. Its fields, all required unless marked:

- `tugfolio`: the number `1`.
- `paper`: `"cream"` or `"brown"`.
- `title`: a string, the folio's claim, in the title voice.
- `rows`: the windows, a list of rows from top to bottom; each row is a list of 1 to 7 windows from left to right. The number of rows is the grid's `down`, and a row's length is its `across`, so rows may hold different numbers of windows.
- `column`: a list of column items, top to bottom.
- `colophon`: a string, the one line along the foot.

**A window** is an object with exactly one drawing and its words:

- `picture`: a path to an image, relative to the sheet's file; or
- `tugchart`: a `tugchart` spec, exactly as it would stand in a fence; or
- `tugdiagram`: a `tugdiagram` spec, exactly as it would stand in a fence.
- `caption`: a string, the window's name.
- `statement`: a string, the one sentence saying what to see.
- `callouts` (optional): a list of callouts.

A chart or diagram in a window draws through its paper's role map. Its own `title` stays required by its spec, and is kept as the figure's text alternative, but it is not drawn: in a folio the caption names the drawing and the statement says what to see. A diagram's keyed table is not drawn either; a part the reader must find is named by a callout.

**A callout** is an object:

- `name`: a string, the part's name, in the callout voice.
- `note` (optional): a string, what the part does, in the callout-note voice.
- `side`: `"left"` or `"right"`, the window margin the words stand in.
- `at`: `[x, y]`, the part's place in the window's drawing, each a fraction from 0 to 1 of the drawing's width and height from its top left. It is a place in the drawing, not on the sheet, so the grid still places everything the sheet holds.

The renderer orders each side's callouts by their `at` so that no two leaders cross. When a margin cannot hold its callouts, the one whose dot lies furthest from it moves to the other margin; a callout neither margin can hold, or whose leader would still cross another, is not drawn, and the renderer warns of it.

**A column item** is an object with exactly one of these fields:

- `heading`: a string, in the heading voice.
- `legend`: a string, in the legend voice.
- `key`: a string, a mark's letter and its meaning, in the key voice.
- `param`: a string, an identifier as the code spells it, in the param voice, under the legend that says it in plain words.
- `notes`: an object, a dated run of notes: `head`, a string (the date and what the run was), and `lines`, a list of strings, each one line of a note.

Lines are set by hand, about forty characters to a line of the column, since nothing in the column wraps.

The two specimens, `folio-specimen-cream.json` and `folio-specimen-brown.json` beside the token file, are one sheet on each paper, and between them use every field above.
