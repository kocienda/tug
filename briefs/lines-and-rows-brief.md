<!-- tug-brief: d91fae47 -->
<!-- brief-skeleton v1 -->

# Build the missing lines and rows, and delete their hand-made copies

**Purpose:** The app's commonest one-offs are single lines and rows: a "loading" or "nothing here" line, a captioned setting, a small-caps label, a key and its value. Each is written by hand in many places with its own class and its own CSS, beside a library component that almost fits.

Shared findings and the behaviour rule are in `briefs/component-library-refinement-brief.md` (the direction brief).

---

## Purpose {#purpose}

The user asked to "dig into the app and identify the places where we did ad-hoc one-offs instead of building with proper components" and to "suggest new components that can replace these out-of-library hacks".

---

## Evidence {#evidence}

Reported by read-only passes unless marked. Paths are as surveyed, under `tugdeck/src/components/tugways/` unless they start `components/`; `library-boundary` will have moved some.

**[F01] State lines are written by hand at about 45 sites under about 20 classes.** Four classes have identical CSS (flex-centred, `padding: 2rem 1rem`, `0.875rem`, `opacity: 0.7`): `cards/commit-card.css:25`, `cards/diff-card.css:20`, `cards/help-card.css:36`, `cards/sheet-header.css:54`. Two more are identical to each other: `cards/session-card.css:173` and `cards/session-history/session-history-view.css:27`. `cards/session-changes/session-changes-view.css:63-70` carries a private spinner keyframe. `TugEmptyLine` is mounted in two files in the session family; it has no tone, no busy state and no fill layout.

**[F02] Four notices are rebuilt beside `TugInlineAlert`.** `cards/repo-notice.tsx:142-157`, `chrome/session-error-block.tsx:90-125`, `cards/blocks/ask-user-question-tool-block.tsx:705-711`, `cards/text-card.tsx:1596-1604`. The component lacks only a secondary line under the message.

**[F03] A captioned setting row is built by hand about 20 times.** `components/layout/layout-card.tsx:1774-1902` (6), `cards/ai-config-editor.tsx:407,452,481` (3), `cards/settings-general-body.tsx:325-414` (4), `cards/settings-session-card-body.tsx:339-504` (4), `cards/text-card-controls.tsx:125`. Six stylesheets repeat the same stack, row and switch-run rules around `TugSettingsGroup`, which draws only the box. `cards/text-card-controls.css:47` reaches into `.tug-box-body` to lay a group out inline.

**[F04] Font, size and switch controls for an editor are written twice.** `cards/text-card-controls.tsx:80-180` and `cards/settings-session-card-body.tsx:357-420`, with the same popup widths in both stylesheets.

**[F05] The small-caps eyebrow is restated in 25 selectors across 21 stylesheets.** Each sets `font-size` 2xs, semibold, uppercase and a muted colour, with letter-spacing between .05em and .1em. `TugSectionLabel` is that type plus a trailing rule and a top margin, so it cannot stand inline.

**[F06] `TugListRow` and `TugListView` are restyled from outside for want of props.** Row alignment forced to the top in three stylesheets; hover surface swapped in three; minimum height set in two. The list's frame, zero padding and maximum height set in four (`cards/sheet-option-list.css:28`, `cards/session-card.css:1330`, `chrome/session-question-dialog.css:406`, `cards/resume-sheet.css:15`).

**[F07] Two components draw a key and its value.** `TugKeyValueRow` (3 files) and `blocks/block-bits/block-field-row.tsx` (15 files). Four more sites do it by hand.

**[F08] Existing primitives are bypassed.** Meta separators typed by hand at six sites while `TugMetaRun` exists; badges drawn by hand at about ten beside `TugBadge`; title-and-count headers at five, where `TugSectionLabel` takes no count; bars drawn by hand at about seven beside `TugLinearGauge`.

**[F09] A ringed seal is written three times and an edge pill twice.** Seals: `cycle-seal.css`, `arc-lane-seal.css`, `cycle-map.css:443`, each with its own eight-hue palette. Pills: `components/chrome/connection-pill.tsx` and `components/chrome/update-pill.tsx`, about 120 lines each of TSX and CSS, whose comments cite each other.

**[F10] Lists share a saved scroll position.** `tug-list-view.tsx:8440` writes `data-tug-scroll-key={scrollKey ?? "tug-list-view"}`; 12 of 19 app call sites pass no key, three of them blocks that can sit in one transcript (`body-kinds/search-result-block.tsx:928`, `path-list-block.tsx:670`, `todo-list-block.tsx:501`). **(the default is verified; the runtime effect was not reproduced)**

---

## Decisions {#decisions}

**[B01] `TugEmptyLine` widens into `TugStateLine`.** One line for empty, busy and error, in a line layout and a centred fill layout; it sets `role="status"` or `role="alert"` from its kind and mounts the library's spinner when busy. The sites of [F01] adopt it and their classes are deleted. The `SheetNotice` in `cards/sheet-header.tsx` becomes it.

**[B02] `TugInlineAlert` gains a detail line, and the four notices of [F02] adopt it.**

**[B03] `TugSettingsGroup` gains its rows.** A captioned row that wires the control's label, an optional hint and an inline or stacked layout; a stack for groups; a wrapping run for switches; an inline layout on the group itself. The sites of [F03] adopt them. The two copies of [F04] become one component, on these rows.

**[B04] The eyebrow becomes a way of setting `TugLabel`, and `TugSectionLabel` composes it.** The word for it is the law arc's. `TugSectionLabel` gains a count.

**[B05] The row and the list gain the props their overrides ask for, and the overriding selectors are deleted in the same change.** Row alignment, hover surface and minimum height; list frame, inset and maximum height ([F06]). A prop that lands without removing the selectors it replaces has only added code, as the consolidation put it.

**[B06] One key-and-value row survives.** `TugKeyValueRow` and `BlockFieldRow` merge behind the more-used API or the cleaner one, decided on reading both; the hand-made sites adopt it ([F07]).

**[B07] The bypassed primitives are adopted.** [F08], site by site.

**[B08] A seal and an edge pill become components.** `TugSeal` with a hue and a ring or tile shape; `TugEdgePill` with a tone, a label, an action and a dismiss ([F09]). The pill's three raw buttons become library presses.

**[B09] Every list view has a scroll key of its own within its card.** Direction A3. Each call site of [F10] passes a key; where several instances of one block can share a card, the key carries the block's identity. The default key stays for a card with one list. A saved position under the old shared key is not migrated: it was ambiguous.

**[B10] Where copies differ, the brief's record lists the value that wins.** Direction N1. For the eyebrow that is one letter-spacing; for the state line one padding. The arc writes the before-and-after values into its record before deleting a copy. Roles change only as N2 allows.

---

## Non-goals {#non-goals}

- **Card-level notices and scaffolds.** `card-scaffolds`.
- **Sheet footers and headers.** `modals-and-sheets`.
- **Splitting `tug-list-view.tsx`.** `list-view-split`. This arc adds three props and passes keys.
- **A `TugListRow` redesign.** Its twenty props are principled.

---

## Exit {#exit}

An arc. Roughly, one component at a time, each with its adoptions and deletions in one step: the state line; the inline alert's detail; the setting rows and the editor controls; the eyebrow and section-label count; the row and list props; the key-and-value merge; the adoptions of [F08]; the seal; the pill; the scroll keys with a test for two lists in one card.
