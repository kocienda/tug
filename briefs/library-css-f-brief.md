<!-- tug-brief: 8613a14f -->
# Library CSS, stage F: the `tug-` prefix leaves feature classes

**Purpose:** The `tug-` prefix is meant to say "the library drew this", yet 364 class names written by feature code wear it. After stages A to E there is almost no reach left to count, so the prefix is now the largest thing the census reports. This stage takes the prefix off every feature class, so a `tug-` class in the tree always names a library component, and lays a ratchet that holds the count at zero.

---

## Purpose {#purpose}

This is CSS stage F of the roadmap in `briefs/component-library-baseline-brief.md`, the unbriefed piece "CSS stage F: tug- prefix on feature classes". The findings and shared rulings are in that brief, and labels below prefixed *baseline* are its own. The user was not asked about this stage's rulings: each was made in writing it, and each is the user's to overturn before the arc opens.

The law already says it for files. `tuglaws/component-authoring.md` holds that features "do not take the `tug-` prefix", and rule T03 refuses a feature *file* that wears it. Nothing holds the same promise for the class names feature code writes, and stage F is that half.

---

## Evidence {#evidence}

These counts come from `bun run census:reach` at `838cfb5ac`, after `library-css-e` joined, and from a read-only script over the census's own sort (`reachSites`, `libraryClasses`). Paths are under `tugdeck/src/`.

**[F01] Reach is nearly gone, and the prefix is what the census now counts.** The census reads 710 feature selectors naming a `tug-` class. Of those, 640 are "not reach (a tug- class no library stylesheet defines)", 34 are "not reach (the feature's own class)", 30 are placement, and 6 are true reach: 5 in the held-out emblems spike and 1 in `components/tugways/cards/diff-document.css`. **(verified)**

**[F02] The roadmap undercounted this stage.** The baseline's "the 35 of [F05] that are not reach" counted only selectors that named a *library* class. A feature class wearing the prefix with no library class beside it was outside that census. Counted the census's own way, the two not-reach buckets hold 674 selectors naming 364 distinct feature classes in 60 stylesheets. **(verified, by script)** By directory:

| Stylesheets | Where |
|---|---|
| 18 | `components/tugways/cards/` |
| 14 | `components/chrome/` |
| 9 | `components/tugways/cycle-surface/` |
| 8 | `components/arcs/` |
| 11 | `overlay/`, `components/devtools/`, `session-changes/`, `body/`, `body-kinds/`, `cards/blocks/`, `session-history/`, `lib/` |

The largest are `cards/blocks/report-panel.css` (92 selectors), `cycle-surface/cycle-map.css` (63), `cycle-surface/cycle-arc-line.css` (56), `cards/session-identity.css` (25), `cards/attachment-preview.css` (25) and `cards/diff-document.css` (25).

**[F03] The rename reaches far into the tests.** 150 non-test source files write one of the 364 classes. Test files name 128 of them: 355 app-test files under `tests/app-test/` and about 20 unit tests. Most app-test hits are selectors such as `.tug-session-identity` or `.tug-cycle-map` in queries the harness runs. **(by script; a token match, so a class named in a comment counts)**

**[F04] Feature classes elsewhere drop the prefix and take the feature's file stem.** `session-card-picker-*`, `arcs-*` and `jot-row-*` follow the stylesheet's own name. The prefixed classes already follow the same stem with `tug-` in front: `tug-session-identity` lives in `session-identity.css`, and `tug-cycle-map` in `cycle-map.css`. **(verified, by reading)**

**[F05] The unprefixed spelling of 76 classes already appears as a word in the tree.** Almost all of these are the file stem the class is named after (`cycle-map`, `arc-verb-row`), as an import path or a module name, not as a class. Whether any is a class in use is not yet checked. **(by script, token match; not read at each site)**

**[F06] Feature code also writes the prefix in `data-slot` values.** `cards/attachment-preview.tsx` writes `data-slot="tug-attachment-preview__tile"`. `body-kinds/cue.tsx` writes `data-slot="tug-cue"` and `className="tug-cue"`. In the authoring guide, `data-slot="tug-<name>"` marks a primitive's root. **(verified, at the two sites; not counted across the tree)**

**[F07] `pane-tab-bar.tsx` writes both kinds of class on one element.** It writes `tug-tab` beside `tug-tabs-tab`. The census sorts each by whether a library stylesheet defines it, so only the feature's own half is in this stage's count. **(verified)**

---

## Decisions {#decisions}

**[B01] A feature class drops `tug-` and keeps the rest.** For example, `tug-session-identity` becomes `session-identity` and `tug-cycle-map__block` becomes `cycle-map__block`. The rest of each name already follows the feature's stem, as [F04] shows, so this one rule gives the name every other feature uses. Where the shorter name is already a class in use ([F05]), the arc picks one with the feature's stem in front and records each such pick in its report.

**[B02] What is renamed:** every class a feature stylesheet styles, or feature code writes, that no library stylesheet defines, plus every feature-written `data-slot` value that wears the prefix ([F06]). A class the library defines stays as it is, even where a feature writes it, as with `tug-tabs-tab` in [F07]. `data-testid` strings are test hooks rather than the library's prefix, so they are not renamed. The feature-owned `--tugx-*` custom properties are not renamed either ([Non-goals](#non-goals)).

**[B03] Each class is renamed everywhere in one change, and nothing keeps the old spelling** (baseline [B07]). One rename covers the stylesheet, the code that writes the class, every test that queries it, and any tuglaw that names it. The renames are built as a table from the census's own sort, never typed by hand, and applied as whole-word substitutions. The arc's report includes the table.

**[B04] A ratchet holds the prefix to the library.** A new conformance rule, **U04 feature-prefix**, counts every class in a feature stylesheet, and every `data-slot` value in feature code, that wears `tug-` and that no library stylesheet defines. It reads the census's sort, so the rule and the census cannot drift apart. U04 takes no allowlist and stands at zero when this stage lands. `tuglaws/library-use.md` gains a sentence for it beside U01 to U03, and `component-authoring.md`'s "do not take the `tug-` prefix" extends from files to class names.

**[B05] The census's two not-reach buckets merge.** Once no feature class wears the prefix, "a tug- class no library stylesheet defines" and "the feature's own class" both mean a prefix the law forbids. The census reports what remains as U04's count, and both buckets read zero.

**[B06] The verdict is the full app-test corpus, run once at the end.** The rename touches 355 app-test files, more than half the corpus, so a derived selection would be the corpus anyway and would only hide that. Every earlier step runs the fast layer only: the type check, the unit suites and `bun run audit:components`. This is the one ruling here that spends real time (the corpus is about 630 files), and the user may choose a narrower verdict instead.

**[B07] Nothing a user sees moves.** This stage renames and changes no declaration. A rendered difference is a defect in the rename.

---

## Open Questions {#open-questions}

- **One arc or two.** Read as one want, this is one arc (baseline [B01]). Its size, about 60 stylesheets, 150 source files and 375 test files, is that of a mechanical change rather than a judgement. If the user would rather digest it in halves, the natural cut is `components/tugways/cycle-surface/` with `components/arcs/` as one half and everything else as the other.

---

## Non-goals {#non-goals}

- **Feature-owned `--tugx-*` tokens.** The census counts 532 assignments of the features' own tokens. Whether a feature token should wear the library's `tugx` prefix is a separate question that nothing in this cycle has ruled.
- **The six true-reach selectors.** Five are the emblems spike's, held out (baseline [B09]). One is `diff-document.css`'s container query, which stays counted for the reason its allowlist entry gives.
- **Converting the raw controls in `pane-tab-bar.tsx`, `cue.tsx` and `attachment-preview.tsx`.** That is floor stage I. This stage only renames their classes.
- **Renaming `data-testid` values.** [B02].

---

## Exit {#exit}

**An arc**, `library-css-f`, filling entry 14 of *Component library baseline*. A likely shape:

1. Build the rename table from the census's sort and check every name for a collision ([F05]).
2. Lay U04 with its current count, so the work is read against it.
3. Rename by directory group, each step complete for its classes, with the count falling at each step.
4. Merge the census buckets.
5. Update the law's text.
6. Run the full corpus as the verdict.
