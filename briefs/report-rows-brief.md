<!-- tug-brief: dece4459 -->
# A report is a table of 24 px rows

**Purpose:** A report in the transcript takes too much vertical space, and the ways it draws its parts have drifted into eight row layouts, two fold mechanisms and two models. This brief rolls the Report Audit mockup, which the user judged a successful spike, into the product.

---

## Purpose {#purpose}

The user, over a screenshot of two Bash calls whose reports filled the card: "We need to improve the report interface. It takes too much vertical space in too many cases." And: "I also think that the different report interface types has drifted. I want to get better control here."

A complete audit of the report tool followed, drawn as the mockup card **Report Audit** (`tugdeck/src/mockups/mockup-report-audit.tsx`, with `mockup-report-audit.css` and `mockup-report-audit-fixtures.ts`). It shows every kind of run as the product draws it today beside one consolidated design, with each plate's measured height. The user steered the design through four rounds and closed with: "this is a really successful spike. Make a brief to roll this out to the main code base."

The mockup is the visual specification. Where this brief and the mockup disagree about a look, the mockup is right; where they disagree about what is decided, this brief is.

---

## Evidence {#evidence}

**[F01] One run costs 80 to 112 px before it shows anything, and a call of ten runs costs 783 px.** Each run is a `TugProgressFigure` in its `track` layout: a head line, an 8 px track and an always-drawn description line, stacked in `ReportFigures` with `gap: var(--tug-space-lg)` and 10 px padding. Measured in headless WebKit at 660 and 820 px wide, today against the mockup's rows:

| Specimen | Today | Rows |
|---|---|---|
| smoke, one file passed | 112 | 58 |
| ci, ten lanes | 783 | 300 |
| items, cells | 112 | 58 |
| items, tally | 80 | 58 |
| items, ended red | 376 | 202 |
| stages | 112 | 58 |
| phased | 139 | 84 |
| nested | 166 | 106 |
| errors | 153 | 126 |
| amount, bytes, wait, open | 80 | 58 |
| levels | 133 | 130 |

The row heights were taken before the last two rounds of column changes, which did not change a closed row's height. In the user's own app the same plates read 89 against 46 and 64 against 46. **(verified in headless WebKit; never measured inside Tug.app by this session)**

**[F02] One report draws its parts in eight row layouts.** The figure head, the figure's line layout, a level row, `ResultRow`, a phase's `TugStepRow`, a wall-time row, a red's head, and a nested run's words, in `tugdeck/src/components/tugways/tug-progress-figure.tsx` and `tugdeck/src/components/tugways/cards/blocks/report-figures.tsx`. Each has its own columns, type size and spacing, so nothing in a report lines up with anything else in it. **(verified, read from the code)**

**[F03] Two fold mechanisms carry five kinds of fold.** "All results" and a nested run fold with `TugFoldHeader` and a `BlockHeightCrossing`; "Wall time", "More failures" and "Full output" fold with `TugAccordion`. The two draw different chevrons. **(verified)**

**[F04] The shape of a run is guessed from its words.** The wire (`Run` in `tugdeck/src/lib/report-store.ts`) carries no shape. Which of the six shapes a run is, and how it is drawn, is inferred by comparing its `unit` against `phase`, `error`, `probe`, `byte`, `percent`, `test` and `file`, its label against `app-test`, and its `job` flag: about thirty comparisons across `report-figure-model.ts`, `report-panel-model.ts`, `report-figures.tsx` and `job-progress-model.ts`. A wait's count and deadline are parsed back out of its sentence by a regular expression (`waitLine`). **(verified)**

**[F05] Two models are stacked.** `reportFigures` in `report-figure-model.ts` is built on `reportPanelModel` in `report-panel-model.ts` (690 lines), which still computes `track`, `band` and `projectionText` that nothing in the product reads; their only reader is the old mockup `mockup-progress-reports-today.tsx`. The 64-cell limit is defined twice, as `CELLS_UP_TO` and `PROGRESS_CELLS_UP_TO`. **(verified)**

**[F06] A finished run in a live call is drawn as running.** The verdict is `state === "running" ? "running" : …`, with `state` the call's, so a lane that said it finished two minutes ago keeps a blue breathing dot, a climbing clock and an empty held line until the whole call ends. In the ten-lane ci call that is nine rows that look busy and are not. **(verified)**

**[F07] A run's head and its fold count different things.** A paired phase run reads "23 checks" in its head and "7 phases" in its fold, and the red the head counts is a phase. **(verified in the `audit` and `lint-audit` pairing)**

**[F08] Four mount sites draw four subsets.** `BashProgress` in `bash-tool-block.tsx` draws the full `ReportFigures`; `CallRuns` and `EarlierRuns` in `transcript-row-head.tsx` draw line figures; `ReportLine`, `JobReportLine` and `LiveRunLine` in `session-card-telemetry-popovers.tsx` draw their own lines; `gallery-tug-progress-figure.tsx` draws the primitive. **(verified)**

**[F09] The same colours have two token sets, and the status-to-dot table is written twice.** `--tugx-progress-figure-*` and `--tugx-report-*`. **(verified)**

**[F10] Ten running dots read as ten different glyphs.** Each run's dot breathes at its own phase. The cause was not established: it is inferred that each dot's animation starts when its row mounts. Reading the dot's CSS and mounting two rows a second apart would confirm it. **(inference)**

**[F11] A unit row that shares the run row's name column pushes the bar away from the run's name.** Found in the mockup's "Items · ended red" plate, where `at0314-card.test.ts` set the width of the column `app-test` sat in. The user: "weird column business going on that we shouldn't have." **(verified, and fixed in the mockup as [B05])**

**[F12] Levels barely improve.** A run of nested counters is 133 px today and 130 px as rows, because each counter is still a row of its own. **(verified)**

---

## Decisions {#decisions}

**[B01] Everything in a report is one 24 px row: dot, name, bar, count, time.** A run, a nested run, a level, a result, a phase and a failure are all that row, with parts left empty where a kind has none. This replaces the eight layouts of [F02]. The bar is 6 px and draws the same marks as today, from `progressTrackMarks` over `overallProgressTrack`: cells up to 64, a band past it, stage segments, a fill for an amount.

*Changed after it landed:* the row is two lines, 28 px, with its words on the top one and its bar alone under them, as `briefs/report-two-line-rows-brief.md` [B01] decides. On one line the name, the bar and the count competed for one width, and each way of keeping the bar still cost one of the three. The user: "Maybe these report bars need to go back to begin two lines? A text line on top and a bar below?" It is still one row for every kind, and the bar still draws the marks named here. A failure, which has no bar, is one line of 20 px.

**[B02] The name and count columns hug their content, and the bar takes the rest.** A report is one grid, `fit-content` for the name, a flexible bar with a floor of 48 px, `fit-content` for the count, `max-content` for the time, and a chevron column; each row is a subgrid of it, so the run rows of one call share their column edges. The user rejected fixed-width columns ("leave too much space unused") and then bare hugging ("*too tight*"); the settled spacing is extra margin between the name and the bar and between the bar and the first pipe, as the mockup's `.mra-lead` and `.mra-words` have it.

*Changed after it landed:* the count and the time no longer hug. Each is one width in every report, room for 28 and 8 characters, because the words change while the work runs and a first failure pulled every bar in. The user: "We can't resize down the bars to accommodate the files/failed message", and "these right-side elements are jumping around too and changing their margins. No good." The name still hugs. This also ends the held width under [B05], and `TugProgressRowRoom` with it. A count too long for its column is cut, and the number that failed never is. `at1058` compares the bars and rules before and after a failure.

*Changed again after it landed:* a fixed width left the count standing far from the time. The count and the time now pack to the right, each hugging its own rule, as a block header's sections do; the times share the width of the widest. The bar keeps the end the fixed widths gave it, so words that grow still move no bar, though the rule before a count moves with its words. The user: "MAKE THE NUMBER OF FILES BE RIGHT-ALIGNED like it is in the block components." And a failure's own text is 12 px, below the 13 px of its row: "Shouldn't be bigger than its header's text."

*Changed a third time after it landed:* there are no shared columns, as `briefs/report-two-line-rows-brief.md` [B02], [B03] and [B05] decide. The bar has a line of its own, from the name's left edge to the time's right, so no words can move it and no room is kept for them. The name has the whole top line less what the count and the time take, and neither a run's name nor its count is cut. The count and the time still pack to the right, each behind its rule, and the time has one width. The name width a list shares and the shared count and time columns of [B05] go with the grid; what [B05] was for, that a long file name or a press moves no run's bar, holds because nothing stands beside a bar.

**[B03] Count and time are the block header's trailing sections.** Monospace, ghost `TugBadge` at `size="md"` (12 px), each led by a pipe in `--tug7-element-global-border-normal-muted-rest`, the form `block-header.tsx` already uses. The user asked for this by name, and then for the text to be bigger than the header's 10 px `sm`: "These rightside elements *are too small*. Make the text bigger. Monospace too." A failure count is red. The words "Finished", "All results" and "so far" are not written: the dot and the count say them.

*Changed after it landed:* the size is the header's own `sm` (10 px), not `md`, and the count, the time, a verdict and a failure count all take the header's weight, the count and the time its colour too. In use, 12 px in a report under 10 px in the block above it read as two styles for one thing. The user: "These right-size text elements need to be the same size and style between blocks and the reporting interface." `at1058` compares the two.

*Changed again after it landed:* the count and the time are in the proportional face with lining figures, at 11 px, as `briefs/report-two-line-rows-brief.md` [B06] decides. The weight and the colour are still the header's; the face and the size no longer are. The user: "Let's go back to proportional text for the right-side content", and of 10 px, "you made the right-side text too small again. Bump it up a point." `at1058` compares the weight and the colour with the header's and checks the face and the size for themselves. While a run is in hand its count is `12/28 files`, with a slash for "of" ([B04] there).

**[B04] The row is the fold, and it is an accordion.** A run with results opens beneath itself on a press of its row. The chevron points down when closed and up when open, as `TugAccordion`'s does; the user: "This should be a regular accordion with a downward facing chevron to expand." There is one fold mechanism in a report, which ends [F03]. Opened results scroll past twelve rows. No pipe is drawn before the chevron.

**[B05] A result or failure row spans the name and bar columns, with a name width its own list shares.** Its count and time stay in the report's shared columns, so the pipes align from a run down through its results. A long file name therefore never widens a run's name column ([F11]), and opening a run never moves the bars above it.

*As built:* the count and time columns are as wide as a closed run's results will need, from the moment the run lists them, so the bars give up that width before a press and not at it. Measured in the app without this, opening a run whose results said `PASS · 1204 of 1204 tests` pulled every bar in by 94 px. The width is held by `TugProgressRowRoom`, which has no height and no text.

**[B06] Wall time is a bar in each result row, and every red is a row.** A result's bar is its wall time against the longest in the list, with a tick at its median, which replaces the "Wall time" accordion. The first red also shows the first four lines of its failure under it; later reds are rows that open to theirs, which replaces "More failures". "Full output" stays reachable from a red's row.

*As built:* a press on a red's row opens its whole text in place of the first lines, in a box that scrolls past 24 lines, and there is no "Full output" label. A first red already whole under its row has no press. The four lines are counted from the text, with at most 320 characters. The reds of a run under a run are rows too, in the order they failed. A green result the record had red says `recovered` in its count, and what the record said stands where its bar would. A unit still running shows the time it has run.

**[B07] One foot line per call replaces the held line under every run.** While the call runs it says how many runs are done, what is in hand and the time left; when it ends it says the verdict, the usual time when green, and the next act when there is one. It is always drawn, at one height, running and ended.

**[B08] A call of many runs is rows, not a rollup.** The mockup also shows a rollup, one row per call that opens to its runs (84 px against 300 for ten lanes). The user was shown both and chose neither; rows is this session's recommendation and the mockup's main form, taken here as the default because a rollup hides which lane is in hand behind a press. The rollup is not built.

**[B09] A run that said it finished settles while its call runs.** Its dot takes its verdict, its clock stops and its count is final, whatever the call's state. Only a run that has not said so is drawn running. This ends [F06].

**[B10] The wire says the shape.** A run carries `shape`, one of `items`, `stages`, `levels`, `amount`, `wait`, `open`, set by the verb that posts it: `tugtool report unit` and `tugtool test run` post `items`, `phase` posts `stages`, `level` posts `levels`, `count` posts `amount` with a total and `open` without, `wait` posts `wait`. A wait posts its elapsed time, its limit and its probe's last output as fields, so nothing is parsed out of a sentence. A background job's download is an `amount` with a byte unit, said by tugcast where it reads the bar. A run with no `shape`, from a recorded turn or an older `tugtool`, is read by one function that holds today's inference, in one place, and that function is the only code that compares a unit against a word. This ends [F04].

*As built:* the shape a verb posts is the shape its run is drawn as today, which settles the cases above that a verb's name does not. A `count` that sends failures or rows posts `items`. A wrapped run with no total yet posts `open` and becomes `items` when its runner says one; a run of errors stays `open`. A run of phases posts `stages` under any verb. `wait --watch` with an `--expect` posts `amount`, since it is how much of how much, and still sends its wait fields. A wrapped run whose unit happens to be `probe` posts `items` or `open` like any other, and is no longer read as a wait. The word is chosen once, in `counted_shape` in `report.rs`. The fold never takes a count back from `items` to `amount` or `open`, as it never takes back a total. A wait's fields are `wait: {elapsed_ms, left_ms, said}` beside `limit_ms`, and a job's download carries its shape in its reading.

**[B11] One model, read by every mount site.** `report-figure-model.ts` and `report-panel-model.ts` become one module that turns a `Report` into rows and a foot; `track`, `band`, `projectionText` and the second 64-cell constant go ([F05]). The row head, the telemetry popovers and the Bash block all draw from it with the same row component, a mount site choosing only how much it shows: one row, or the table ([F08]). A paired phase run counts in its head what its fold lists ([F07]).

*As built:* the module is `tugdeck/src/lib/report-model.ts`, and its `reportTable` is what every mount site reads. A row shared by a run of phases and a counting run counts the units when the run lists them, because the press lists them too, and otherwise counts and draws the phases, which are all the press can list. The counting run is not lost: once the phases are done the foot says how far it is, `40 of 90 tests`. Such a row is over only when its phases are, so a check run that finishes early does not settle a row whose phases still go. The words a unit is compared against are in one function, `readRun`: a run that sends its shape has it read, and one that does not has it worked out there. The retired panel's own model went whole to `tugdeck/src/mockups/mockup-progress-reports-panel.ts`, beside the one mockup that draws it.

*As built, the mount sites:* each draws `ReportRunRow`, in `tugdeck/src/components/tugways/cards/blocks/report-run-row.tsx`. A check's earlier runs stand inside the latest call's own table, above its rows, so all of them share its columns. The Jobs placard shows one row and leaves the time out, because at its width the time cut the failures off the count.

**[B12] One token set and one status-to-dot table.** `--tugx-report-*` and `--tugx-progress-figure-*` become one family, owned by the row primitive ([F09]).

**[B13] `TugProgressFigure`'s `track` layout is retired, and the gallery card shows the row.** The primitive becomes the row; nothing in the product keeps the three-line figure.

*As built:* the row is a primitive of its own, `TugProgressTable` with `TugProgressRow` and `TugProgressRowGroup`, in `tugdeck/src/components/tugways/tug-progress-table.tsx`, since a row needs its table's columns and a figure stands alone. It holds the one status-to-dot table and the one token family, `--tugx-progress-table-*`, and `TugProgressFigure` goes when its last reader has moved. The count's column takes up to 38 characters where the mockup's took 28, which cut the failures off a long count. The mockup's chevron never turned, because the press wraps what it holds; the row's does, as [B04] asks.

**[B14] This reverses two decisions of `briefs/unified-progress-figure-brief.md` and narrows one; its rule stands.** Reversed: its [B07], "the full-width track is the transcript's form and the one-line form is for everything smaller", because the transcript now uses the one-line form too; and the part of its [B06] and [B08] that gives every figure a line of its own for work in hand, which becomes one foot line per call ([B07] here). Narrowed: its [B08]'s "detail behind the existing folds" becomes one fold. Unchanged: its [B01] and [B02], law L44 in `tuglaws/tuglaws.md`. A row is 24 px running and ended, the foot is always drawn, a red arriving adds rows at the foot, and a fold moves only on a press. `tugdeck/src/__tests__/nothing-shown-is-taken-away.test.tsx` and `tests/app-test/at1028-a-turn-never-shrinks.test.ts` keep asserting that guarantee over the new markup; where they name the old figure's parts they are moved to the row's, and the commit that moves them says this brief is why.

**[B15] The mockup stays.** `mockup-report-audit.*` and its line in `mockup-registry.tsx` are not removed by this arc. They go when the user has seen the real surfaces and said they are right. On 2026-12-31 the user had the mockup's plates replaced by the filled row played live (`mockup-report-audit-live.tsx`); `mockup-report-audit-fixtures.ts` stays because `report-table.test.ts` reads it.

---

## Open Questions {#open-questions}

- **Whether levels want a denser form.** Three nested counters are three rows, so levels save 3 px ([F12]). One row with a segment per counter was not drawn or shown. The arc builds levels as rows; a denser form waits on the user seeing them in use.
- **Why the dots breathe out of phase** ([F10]). *Settled:* the cause is the one inferred, and a second beside it. The dot gives its loops a start time of the moment it began to run, in `tug-progress-pulsing-dot.tsx`, and the engine makes the loops afresh with a start of their own whenever a page takes them away and gives them back. `TugProgressIndicator` takes `clock="page"`, which counts both from the document timeline's start, and every running mark of a report's rows is on it.

---

## Non-goals {#non-goals}

- **The rollup.** Shown and not chosen ([B08]). It can be reopened from the mockup, which still draws it.
- **A new shape.** The six stay six. This is about how they are said on the wire and drawn, not what they are.
- **Changing what a reporter types.** No verb gains or loses an argument a caller writes; `shape` and a wait's fields are set by the verb itself.
- **The raw-output fold of a Bash block.** That is the earlier brief's [B03] and is untouched.
- **Fixed-width columns, and bare hugging columns with no pipes.** Both were built in the mockup and rejected by the user ([B02]).
- **A fake-DOM test of the row.** The model is tested as a pure function and the look in an app-test.

---

## Exit {#exit}

**An arc**, `report-rows`. A sketch of its steps, in the order they depend on each other:

1. **The wire.** `shape` and a wait's fields on a run, set by each verb in `tugrust/crates/tugtool/src/report.rs`, `report_unit.rs` and `test_run.rs`, carried through tugcast, and read into `Run` in `report-store.ts` ([B10]).
2. **The model.** One module from `report-figure-model.ts` and `report-panel-model.ts`, producing rows and a foot, with the shape-less fallback in one function and a finished run settling ([B09], [B10], [B11]). Its tests are pure functions over recorded reports, the mockup's fixtures among them.
3. **The row.** The primitive, its CSS grid and subgrid, the piped badges, the chevron and the one token set, lifted from the mockup's `Row`, `Track` and `.mra-*` rules, with the gallery card ([B01] to [B05], [B12], [B13]).
4. **The table.** `ReportFigures` as a grid of rows with the one fold, results with wall-time bars, reds as rows, and the foot ([B04], [B06], [B07], [B08]).
5. **The other mount sites.** The row head and the telemetry popovers on the same row and model ([B11]).
6. **The law's tests and the words.** `nothing-shown-is-taken-away.test.tsx`, `at1028`, `at0707`, `at0984` and `at0966` over the new markup, with a new app-test, carrying `@covers`, that measures a row at 24 px and a ten-run call's height; `tuglaws/design-decisions.md` and the description of the figure in `tugplug/tool-calls.md`, which today says "a dot, a name, a count in words, the time, one track, and one line for what is in hand" ([B14]). Read `tugplug/AGENTS.md` before touching `tugplug/`.

The dot's phase ([F10]) is settled in step 3. The mockup is left in place ([B15]).
