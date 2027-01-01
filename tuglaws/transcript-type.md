# Transcript Type

*Every piece of text in a transcript wears one of ten roles, and one file says how a role looks.*

*Cross-references: `[L##]` → [tuglaws.md](tuglaws.md). The baseline of a row that holds two sizes is [type-alignment.md](type-alignment.md)'s.*

---

## Why this law exists

The transcript's type was once set one surface at a time. A time or a count was drawn six ways, mono stood beside sans at the same nominal size and read larger, and one row could hold two sizes that meant nothing. No single choice was wrong; there was nowhere to see that they disagreed. So the description is by meaning, it is set once, and components have nothing local to tune.

## The four axes

Each thing a piece of text can vary says one thing.

| Axis | What it says |
|---|---|
| Face | What kind of text it is: sans for words, mono for bytes as typed, italic for a thought, condensed for a heading |
| Size | How deep it stands, never what kind it is |
| Weight | Whether it names a thing (semibold), says something (regular) or is a measure (medium) |
| Color | Its rank: default for what is said, muted for what stands beside it. A tone is only for an outcome, for code in prose, or for a literal that opens something |

## The scale

| Size | Depth |
|---|---|
| 15 px | Who speaks, and a heading inside an answer |
| 14 px | The transcript's own line: prose, a row's name and line, a thought |
| 13 px | The inside of a block: report rows, output, a table's cells |
| 11 px | A measure and a key |

**The drop.** The mono face is always one pixel under the words beside it: 13 beside 14, 12 beside 13, 10 beside 11. A literal computes its size from the depth it inherits, and never states one.

The sizes are fixed. View › Zoom scales the whole deck by a transform, and the editor's font size reaches composers only.

## The ten roles

| Role | What it is for | Type |
|---|---|---|
| `speaker` | Who is speaking | Sans 15 semibold |
| `heading` | A heading inside an answer | Condensed 15 semibold |
| `prose` | What is said, to be read | Sans regular, leading 1.55 |
| `thought` | What was thought | Sans italic, leading 1.45 |
| `name` | What a thing is called | Sans semibold |
| `line` | What a row did, in plain words | Sans regular |
| `aside` | Words beside the point: a detail, a note, a quiet line | Sans regular, muted |
| `literal` | Bytes as typed: a command, a path, a hash, output | Mono regular, the drop under |
| `measure` | A time, a count, a size, a clock | Sans 11 medium, lining tabular figures, muted |
| `key` | The name of a field, a press or a verdict | Sans 11 semibold, tracked capitals, muted |

`prose`, `thought`, `name`, `line`, `aside` and `literal` take the size of their depth.

**One measure.** Every time, count, size and clock is a `measure`, wherever it stands. It is plain text in the role, never a badge.

**Reports.** A run's label is a `name`; a file's or a test's name is a `literal`; a verdict is a `key` in its outcome's color; a count of failures is a `measure` in the failing color; a failure's own words are a `line`, its location a `literal` that opens, and what was printed a muted `literal`.

## The rules

1. **One file sets type.** `tugdeck/styles/tug-type.css` holds the scale, the drop and the roles. No other transcript stylesheet declares `font-family`, `font-size`, `font-weight`, `font-style`, `letter-spacing`, `text-transform` or the `font` shorthand.
2. **Markup names the role.** `data-type-role` goes on the element that holds the text, and each piece of text wears exactly one. A container names its depth with `data-type-depth` (`read` or `inner`), which its text inherits. `data-type-tone` adds a color: `muted`, `good`, `bad`, `caution`, and on a literal `code` or `link`.
3. **No aliases.** A per-surface token that repeats a role's value is a place to tune one surface alone, which is the cause this law removes.
4. **Markdown is the one exception.** The renderer emits bare elements that cannot carry an attribute, so `tugdeck/styles/tugx-md.css` maps them to the roles, reading the role file's `--tug-type-*` values and nothing else. A heading is one size at every level, and the space above it says which level it is. `em` keeps the slant the author gave it, so slanted prose is still prose. What is built around the elements, such as a fence's header or an offer's footer, carries the attributes like any other markup. A surface outside the transcript that draws Markdown names a depth; the Help card, which is read as a page, sets the scale itself.
5. **Layout stays with the component.** Margins, gaps and a row's line box are not type. Two sizes in one row share a baseline by the mechanism in [type-alignment.md](type-alignment.md), never by a nudge.

A piece of text that fits no role is a question about what the text is. An eleventh role is a change to this page first.

## The guard

**`audit:transcript-type`** (`tugdeck/scripts/audit-transcript-type.ts`, in `just lint-audit`) reads a stated list of stylesheets and refuses rule 1's properties in them, held against `tugdeck/scripts/audit-transcript-type-ratchet.json`, which can only shrink. A new stylesheet that draws inside a transcript joins the list. A file that also draws outside the transcript says where in the list, and may keep an entry for type that must not change there; an entry for a file that says nothing fails.

It reads stylesheets, so it cannot see text with no role, a size inherited from outside, or type set by a shared control a transcript component mounts.

**The drawn-text probe** (`tests/app-test/at1065-every-text-wears-a-role.test.ts`) sees those. It draws one transcript holding every kind of block, shut, open and condensed, reads the face, size, weight, slant, tracking and case the page computed for every piece of text, and fails any that matches no role, or not the role its own element names. The probe states the roles' numbers itself, so a change to the role file is a change to the probe too. A new tool block joins its fixture, which the test checks against the registrations. What it leaves to others is listed in it with a reason: a figure's words, the shared controls, and the weight and slant a theme gives a syntax slot.

## What this law does not govern

Type outside the transcript: sheets, settings, the cycle surfaces, the gallery, and controls the whole app shares. A shared alert that stands in a transcript is transcript text, so it takes roles there (`TugInlineAlert`'s `typeByRole`), and so do the captions under a prompt's pictures (`AttachmentPreview`'s).
