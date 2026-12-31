<!-- tug-brief: 26114e80 -->
# Transcript type: ten roles, set once

**Purpose:** The transcript's type was set one surface at a time, so similar things look different and nothing reads as designed together. Describe every piece of transcript text by its meaning, set that description in one place, and guard it so it cannot drift.

---

## Purpose {#purpose}

The user, looking at the transcript as a whole after the condensed transcript, the report rows and the thinking blocks had each landed:

> it strikes me that the typography is really kind of a shambles. We have different font sizes and styles for things that are similar like timings. When we use monospace fonts next to proportional fonts, the monospace fonts look too big.

and, of the progressions of blocks that sit next to each other:

> These kinds of progressions must seem more harmonious and look like they were designed together, rather than how it is now, that they're all smashed together from having been designed at ten different times.

What is wanted is "some kind of overarching semantic description of fonts and styles and sizes and colors of text, so that the transcript has some hope of delivering a cohesive and consistent use of type throughout", and, once it is applied, that "these styles *will not drift over time*".

The design was worked out in the Transcript Type mockup, `tugdeck/src/mockups/mockup-transcript-type.tsx` and `mockup-transcript-type.css`, over three revisions. The user's verdict on it: "This is great progress. I think we're close." This brief is the application of that design to the real components.

---

## Evidence {#evidence}

**[F01] A time or a count is drawn at least five ways.** Read from the stylesheets: a tool header's time and result count are a `TugBadge` of size `sm`, 10 px medium (`blocks/block-header.tsx`, `tug-badge.css`); a report row's count and time are sans 11 px medium (`tug-progress-table.css`, a hard-coded `11px`); a quiet line's detail is `0.9em` of 13 px (`tug-quiet-line.css`); an entry's clock is sans 12 px regular (`tug-transcript-entry.css`); a commit's stamp is mono 11 px (`cards/commit-presentation.css`). **(verified)** A sixth, the turn foot's time and tokens, reads as about 13 px semibold in the user's screenshot; its stylesheet was not read.

**[F02] Mono sits beside sans at the same nominal size, or nearly.** A tool header's name is sans 13 px semibold and its detail is mono 13 px (`blocks/block-header.css`, `--tugx-toolheader-name-size` and `--tugx-toolheader-detail-size` both `--tug-font-size-sm`). Inline code in prose is `0.95em` (`styles/tugx-md.css`, `--tugx-md-inline-code-size`). A report row's mono label is the table's 13 px (`tug-progress-table.css`). **(verified)** That the mono face reads larger at equal size is the user's observation and the reason for [B03].

**[F03] One row mixes two sizes.** In the condensed transcript a row's line is sans 14 px (`cards/transcript-row-head.css`, `cards/blocks/bash-tool-block.css`) while its name stays 13 px semibold. The thinking block's label and shut preview are 13 px and its open body is 14 px (`chrome/session-thinking-block.css`). **(verified)**

**[F04] Every surface owns its own type tokens.** Sizes and weights are set per component through `--tugx-*` aliases declared on `body` or on the component's own element: `--tugx-toolheader-*`, `--tugx-toolnotice-*`, `--tugx-thinking-*`, `--tugx-md-*`, `--tugx-block-strip-*`, `--tugx-transcript-*`, `--tugx-commit-*`. Each can be tuned alone, which is how they came apart. **(verified)**

**[F05] The size of the field.** Across the deck's component and shared stylesheets, leaving out the gallery and the mockups, there are 1,715 `font-family`, `font-size` and `font-weight` declarations, 165 of them a hard-coded `px`, `rem` or `em` size. **(verified, by `grep`)** The transcript's share of these was not counted.

**[F06] What the transcript mostly holds.** In the twelve most recent sessions of this project: 1,099 commands, 519 thoughts and 197 pieces of prose. The commonest progressions are a command then a command (593), a command then a thought (415), a thought then a command (329), prose then a command (142), a thought then prose (124). Inside prose: a paragraph then a paragraph (62), a list then a paragraph (48), a paragraph then a list (45), a bold lead line then a list (13); headings are rare (7 in all). **(verified, counted from the session files)** Rows outnumber prose about five to one.

**[F07] The base scale and the faces.** `--tug-font-size-2xs` 11, `-xs` 12, `-sm` 13, `-md` 14, `-lg` 16; sans is IBM Plex Sans, mono is IBM Plex Mono, condensed is IBM Plex Sans Condensed, each behind Tug Keys (`tugdeck/styles/themes/*.css`). Text ranks `default`, `muted` and `subtle` exist, and in `barque` muted and subtle are nearly the same color. **(verified)**

**[F08] A ratchet audit and a static-plus-probe pairing already exist.** `scripts/audit-tokens.ts lint` holds violations against `audit-tokens-ratchet.json`, a list that can only shrink. `scripts/audit-type-alignment.ts` is the static half of a law whose other half is a probe that reads the rendered DOM. **(verified)**

**[F09] The mockup is the reference.** It draws two transcripts and five failed reports from the ten roles alone, with names, paths and messages taken from recent sessions. Its first rule holds the whole design: four sizes, the mono drop and two inks. The blocks' chrome in it is hand-drawn and approximate; only its type is the design. **(verified)**

---

## Decisions {#decisions}

**[B01] Each of the four things a piece of text can vary says one thing.** The face says what kind of text it is: sans for words, mono for bytes as typed, italic for a thought, condensed for a heading. The size says how deep it stands, never what kind it is. The weight says whether it names a thing (semibold), says something (regular) or is a measure (medium). The color says its rank: default for what is said, muted for what stands beside it; a tone only for an outcome, for code in prose, and for a literal that opens something. This is what makes the description semantic rather than a list of sizes.

**[B02] Four sizes, by depth.** 15 px for who speaks and for a heading inside an answer; 14 px for the transcript's own line, which is prose, a row's name and line, and a thought; 13 px for the inside of a block, which is report rows, output, a table's cells; 11 px for a measure and a key. The user set 15 for heads, down from 16. A row is set at the prose size because rows are most of the transcript ([F06]), and its name and line share that size, ending [F03].

**[B03] The mono face is always one pixel under the words beside it.** At every depth: 13 beside 14, 12 beside 13, 10 beside 11. A literal computes its size from the depth it inherits less the drop, and never states a size. This is the user's policy, and the mockup confirmed it at all three depths.

**[B04] Ten roles, and every piece of transcript text wears exactly one.** `speaker` (sans 15 semibold), `heading` (condensed 15 semibold), `prose` (sans regular, line height 1.55), `thought` (sans italic, 1.45), `name` (sans semibold), `line` (sans regular), `aside` (sans regular, muted), `literal` (mono regular, the drop under), `measure` (sans 11 medium, lining tabular figures, muted), `key` (sans 11 semibold, capitals, tracked, muted). `name`, `line`, `aside` and `literal` take the size of their depth.

**[B05] One measure.** Every time, count, size and clock is the `measure` role, wherever it stands: a row's time and result count, a report run's count and time, an entry's clock and address, the turn foot's time and tokens, a quiet line's detail. This ends [F01]. A header measure is plain text in the role and stops being a `TugBadge`.

**[B06] Reports follow the roles.** A run's label is a `name`. A file's or a test's name is a `literal`. A verdict (`PASS`, `FAIL`) is a `key` in its outcome's color. A count of failures is a `measure` in the failing color. A failure's own words are a `line`; its location is a `literal` that opens; what was printed is a muted `literal`, which at the inner depth is 12 px, the size already settled for failure text.

**[B07] One file sets type; components name a role and a depth.** A role file, `tugdeck/styles/tug-type.css`, holds the scale, the drop and the ten roles, each set once by attribute. A component's markup names the role of each piece of text and a container names its depth; the depth reaches its text as an inherited custom property. Component stylesheets in the transcript declare no face, size, weight, style, tracking or case of their own. Drift stops when there is nothing local to tune ([F04]).

**[B08] Two guards, in `just ci` and in the app-tests.** A stylesheet audit refuses `font-family`, `font-size`, `font-weight`, `font-style`, `letter-spacing` and `text-transform` in any transcript stylesheet but the role file, held against a ratchet seeded from today that can only shrink ([F08]). A drawn-text probe, one app-test over a fixture transcript holding every kind of block, reads the computed type of every text node and fails one that matches no role; it catches an `em` multiplier, an inherited size, or text with no role, which the static audit cannot see.

**[B09] Prose from Markdown is the one named exception.** The renderer emits bare elements that cannot carry an attribute, so `styles/tugx-md.css` maps them to the roles: a paragraph and a list item to `prose`, `strong` to `name`, `code` to `literal`, a heading to `heading`, a table's header to `name` and its cells to `line` at the inner depth, a fenced block to `literal` at the inner depth. The audit allows that file to read the role file's values and nothing else.

**[B10] The roles are written down as a law.** A page in `tuglaws/` states the four axes, the scale, the drop and the ten roles, and is listed in `tuglaws/INDEX.md` and under the arc's `laws`, so later work is checked against it. US spellings throughout: color.

**[B11] The mockup stays until the user has seen the real surfaces and confirmed them.** Per `tugdeck/src/mockups/README.md`, the arc does not retire it.

---

## Open Questions {#open-questions}

- **Which stylesheets are "the transcript's" for the audit.** The role file's reach has to be a stated list or a stated rule. The blocks, the transcript entry, the thinking block, the progress table, the quiet line and the Markdown styles are in; whether atoms, commit presentation and the stage card are in from the first step or join later is to be settled when the ratchet is seeded and its count is read ([F05]).
- **Whether a transcript font-size setting exists.** If the user can scale the transcript's text, the four sizes must scale from it rather than be fixed pixels. This was not read.

---

## Non-goals {#non-goals}

- **Parsing a compiler's message to set its identifiers in mono.** The mockup shows it; the product has the message as one string. It stays one literal.
- **Changing how a time is worded.** A row says `0m 06s` and a report run says `31s`. That is wording, not type.
- **Type outside the transcript.** Sheets, settings, the cycle surfaces and the gallery keep their type. The roles may reach them later; this work does not.
- **Changing a block's chrome, spacing or icons.** The mockup's blocks are approximate, and only its type is the design ([F09]).
- **Keeping per-surface type tokens as aliases of the roles.** An alias is a place to tune one surface alone, which is the cause being removed ([F04], [B07]).
- **Measures in mono.** Tabular figures in the sans keep columns steady without the face that reads larger.

---

## Exit {#exit}

**An arc.** Its steps, in the order they must land:

1. Write the role file, the law page, and the stylesheet audit with its ratchet seeded from today; settle the audit's reach and read its count.
2. Tool headers and rows: the name, the line, the literal detail, the measures out of their badges.
3. Report rows and failures ([B06]).
4. The thinking block: label, shut preview, open body.
5. Record lines and quiet lines.
6. The entry header and the turn foot.
7. Prose, through the Markdown stylesheet ([B09]).
8. The drawn-text probe app-test over a fixture transcript.
9. Delete the per-surface type tokens the conversion left unused, and confirm the ratchet holds nothing from the converted surfaces.

Each converting step shrinks the ratchet and runs the app-tests that cover the surface it touched.
