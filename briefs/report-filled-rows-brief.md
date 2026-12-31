<!-- tug-brief: e0f29b72 -->
# A report's row is one line, and its bar fills behind its words

**Purpose:** A report's two-line row holds its bar still and cuts nothing, but it is tall: three finished runs take about 120 px of a transcript. The row becomes one 24 px line whose bar is the row itself, filling behind the words while the run goes and gone when it ends, as played in the Report Audit mockup.

---

## Purpose {#purpose}

`briefs/report-two-line-rows-brief.md` made a run two lines, its words and a bar under them, and it landed as [D247]. The user, over a screenshot of a call with three finished runs:

> I want to dig in again on the report interface. We've gone over this a few times, but I don't think we've nailed it yet. The content still comes out too tall. Three reports like this should be more compact.

and asked for new ideas, naming two: "a Safari-like bar that *fills over the top of the detail content* for a row", and a bar that seems "like an *underline* under the content, rather than a completely separate bar". Five one-line designs were drawn in the Report Audit mockup. The user chose the filled row, steered it through five rounds, and closed with: "Okay, this is great. Make me a brief to roll this out to the code base."

The drawing to build from is `tugdeck/src/mockups/mockup-report-audit-live.tsx` and `mockup-report-audit-live.css`, which play three calls on a clock: three runs one after another, ten lanes at once with a phase that fails, and a call whose words are long.

---

## Evidence {#evidence}

**[F01] The two-line row is 30 px with 10 px under it.** `tug-progress-table.css` sets `--tugx-progress-table-row-height: 30px`, `--tugx-progress-table-row-gap: 10px` and 8 px over the first row. Three runs come to about 118 px and, by [D247]'s own count, ten lanes that passed take 408 px. **(verified, read from the stylesheet and [D247]; the 118 px is worked out, not measured)**

**[F02] The filled row is 24 px with 3 px between rows.** Three runs come to 90 px and ten lanes to 279 px, with the report's 6 px of padding over and under. **(worked out from `mockup-report-audit-live.css`; the mockup prints no measured height)**

**[F03] A finished run's bar says nothing its dot and its count do not.** A finished green bar is a full green line under a green dot, and a finished red one repeats "· 1 failed". The user: "We should drop the colors when the run finishes, since *the dot* and the right-side text carries whether the report succeeded or failed." **(the user's judgment, on the mockup)**

**[F04] With the fills gone, ten plain rows are hard to read across.** The user, of the ten lanes at their end: "The lanes report needs to have either *leader lines* or *alternating row background colors* left over after the bars go away, so it's easier to read across from title to right-side content." Both were drawn and played side by side, and the user took alternating rows. **(verified, the user's choice between the two drawings)**

**[F05] A wash alone was too quiet, and a line on both edges was too much.** The fill was first a faint wash of its colour. The user asked for "a way to bring brighter colors back here", took a bright line on the fill's upper and lower edge, and then: "Drop the top bright border. Keep the bottom." **(verified, three rounds on the mockup)**

**[F06] The dot's pulse reaches 24 px from the row's edge.** At 16 px and under, `tug-progress-pulsing-dot.css` lets the pulse reach 1.75 times the dot's box. A 13 px dot is the largest whose pulse fits a 24 px row, and its pulse then reaches 24 px in from the row's left edge. A fill that started at 20 px ran under the pulse; the user: "Pulsing dot needs more space. Start the bar further to the right." **(verified, read from the stylesheet and seen in the user's screenshot)**

**[F07] The product's row already middle-cuts a name and end-cuts the words after it.** `TugProgressRow` sets its `label` in `TugMiddleCut` and its `description` in a plain span that the stylesheet cuts at its end. Some runs say long things after their name: a test's path, a file and a test title, a next act with a call id. **(verified, read from `tug-progress-table.tsx`)**

**[F08] The mockup sets the count and the time in tabular figures, which nobody asked for.** `.mrl-said` says `font-variant-numeric: lining-nums tabular-nums`. `briefs/report-two-line-rows-brief.md` records tabular figures as offered and not taken, at a time when the time's column had a fixed width. The user approved the mockup as drawn and was not told of this. **(verified, read from `mockup-report-audit-live.css`)**

**[F09] The mockup draws runs, runs with phases, and a failed phase as a row under its lane.** It draws no opened run with its results and their wall-time bars, no first lines of a failure, no counter of a loop, no wait, no run of unknown size, and no Jobs placard. Its fill moves in steps ten times a second, on a clock of its own. **(verified, read from `mockup-report-audit-live.tsx`)**

**[F10] The product's work in hand breathes.** `tug-progress-table.css` plays `tug-progress-table-breath` on a running mark. The mockup's fill does not breathe. **(verified, read from the stylesheet)**

---

## Decisions {#decisions}

**[B01] A run's row is one line of 24 px, and its bar is the row.** The bar fills behind the row's words from the left. This reverses [B01], [B02] and [B07] of `briefs/report-two-line-rows-brief.md` and the sentence of [D247] they became, "A row is two lines: its words, and its bar under them", for the height in [F01] and [F02]. That brief's reason for two lines was that on one line the name, the bar and the count compete for one width. That reason does not reach this row, because the bar is behind the words and takes no width from them.

**[B02] The fill is a wash of its colour with the colour itself along its lower edge.** A part that passed is the pass fill at about a fifth strength, a part in hand the running fill at about a third, and a part that failed the fail fill at about half, so a red is found. Each has a 1 px line of the full colour on its lower edge and none on its upper ([F05]). The two lightnesses of [D220] hold, since the fills are the same tokens. Items and phases are parted by a 2 px seam; a band of many items has none. What is not yet done is the row's own ground.

*Changed in the build:* a failed part's wash is 38% and not about half. A wash stands behind words, and at 55% the muted words over it measured 2.3:1 in the light themes, under the 3:1 the theme audit asks for. At 38% every word over every wash clears it in all 20 themes, and a red is still found: it is twice the strength of a pass, over the full red of its lower edge. A stalled part is 34%, for the same measure in the dark themes. The audit now measures these washes, and composites them as a browser does.

**[B03] The fill starts at the name, and the dot stands outside it.** The fill begins 27 px from the row's left edge, 3 px clear of the dot's pulse ([F06]), and the name begins 6 px inside it. It runs to the row's right edge, under the count, the time and the chevron.

**[B04] A run that has ended has no fill.** The fill fades out over 0.4 s when the run ends, green or red ([F03]). The dot, and the count with its failures in red, say how it went. This holds for a run that said it finished while its call goes on, as its verdict and its clock already do under [D247].

**[B05] Every other row keeps a faint ground, in the box the fill had.** It is there while the run goes and after, about a twentieth of the text colour, starting where the fill starts ([F04]). Leader lines were drawn and not taken.

**[B06] Rows stand 3 px apart.** They were 1 px apart; the user: "Need a little more gap between rows."

**[B07] The dot is 13 px.** It was 10 px. The user: "increase the size of the dot to the limit we can to fit its pulse into the row." 13 px is that limit in a 24 px row ([F06]).

**[B08] One rule stands on the right side, between the count and the time.** The rule before the count is dropped; the user: "Let's drop the leftmost pipe from all variations." The words end at least 12 px short of the count, and that space is what parts them.

**[B09] The count, the time and the chevron are each a column as wide as the widest in the call, and no wider.** The time no longer keeps room for `00m 00s`. The user, of that room: "you seem to want to give too much margin for the time for no reason I understand." The count's column is sized from each run's total written twice, `1,229/1,229 tests`, known from its first report, so it does not move as the numbers change; a first failure may still widen it. The chevron's column is there only when some row of the call opens, as now. This reverses the fixed time width of [B05] in `briefs/report-two-line-rows-brief.md`. The count's words, its slash while a run is in hand, and its face, size, weight and colour stand as that brief's [B04] and [B06] left them, but for the figures in the open question below.

**[B10] The words after a name are cut in their middle, and the name gives way last.** What a run says after its name is set in `TugMiddleCut`, so a long path keeps its start and its end ([F07]). The words after the name give up their room before the name gives up any; a name that is still too long is cut in its middle too. This changes the sentence of [D247] that a run's name is not cut in a narrow card: it is cut only when it alone does not fit. The count is never cut.

**[B11] A phase that failed is a row of its own under its lane.** It is indented, its name is in the code face, and it says `FAIL` where a count would be, as a failure row does now. The lane says which phase is in hand after its name, as each run already speaks for itself under [D247].

**[B12] A row is still one height in every state.** [L44] holds as it did: a run is 24 px running and ended, ending changes its colour and its words, a red adds rows, and only a press closes what is open.

**[B13] The mockup stays.** `mockup-report-audit.tsx` and `mockup-report-audit-live.*` are not removed by this work. They go when the user has seen the real surfaces and said they are right.

---

## Open Questions {#open-questions}

All five were settled in the building, by drawing them in `tugdeck/src/mockups/mockup-report-audit-live.tsx` and reading it in a dark theme and a light one, at full width and at 400 px.

- **Whether the count and the time are in tabular figures.** *Settled:* they are, these two columns only, as recommended. The question as it stood: the mockup draws them so ([F08]), against the earlier call. It matters more now than it did: under [B09] the time's column is as wide as its words, so with proportional figures the rule before it moves by a pixel or two each time a digit changes. The recommendation is tabular figures in these two columns only. The user decides; nothing else in this brief depends on it.
- **What an opened run's results look like.** *Settled:* the wall time is the row's fill, against the longest in the list, in a neutral wash that stays after the run ends. The tick is 6 px on the lower edge, since one the row's height read as a cursor in the name. A result still waiting has a muted dot, and `recovered` with its history stands after the name. The question as it stood: a result's bar is its wall time, with a tick at what it usually takes ([D247]). The nearest reading of [B01] is that the wall time is the row's fill, measured against the slowest result, with the tick drawn in the row. Whether that fill stays after the run ends, since it is a measure and not progress, has not been drawn ([F09]). Drawing an opened run in the mockup would settle it.
- **What a failure's first lines, a counter of a loop, a wait and a run of unknown size look like.** *Settled:* a failure is the 24 px row with no fill, its first lines ruled under its dot, and a later one says its first line after its name. A counter has no dot, its fill is its count, and what it is on stands after its name, where in the count's column it would widen that column for every row. A wait is the time spent of the time allowed, cut by 1 px at each try; no reporter says when a try was made, so the cuts are placed evenly from their number and the time waited. Work of unknown size moves along the row's lower edge, 3 px tall with no wash, since stripes in the whole row were louder than any fill. The question as it stood: none is drawn ([F09]). A failure has no bar and is likely unchanged but for its height and dot. A counter is a row with no dot whose fill is its count. A wait's tries and a run of unknown size, which shows movement and no amount, need a drawing each.
- **Whether work in hand still breathes.** *Settled in the build:* it does not. The dot's pulse says the work is alive. *Changed after it landed:* it does. The user: "The in-progress items/phases/tests here don't pulse anymore... they must!" The mark in hand breathes with the dot, and what has landed is still. The question as it stood: the product's running mark breathes and the mockup's fill does not ([F10]). A whole row breathing may be too much, and a still fill may read as stalled between reports.
- **Whether the Jobs placard and a check's earlier runs take the same row.** *Settled:* they do. The placard leaves out the time and the words after the name, so its count ends at the edge. The question as it stood: [D247] has every place that shows a run draw the same row from the same model. Nothing in the conversation said otherwise, and neither has been drawn.

---

**Also settled in the build:**

- **Columns, [B08] and [B09].** The words end 20 px short of the count, as the mockup has it. A size's room is its total beside `99.9 MB`, the longest it says on the way, or beside `99.9` of its own unit when it is under a megabyte. A wait, a count of errors and work of unknown size have no total, so their columns are as wide as their words. The room is drawn by the stylesheet and is no text, so Find and a copy do not see it. WebKit does not take a scroll bar's lane out of a subgrid's last column, so the rows of a scrolling list keep 6 px clear of it themselves.
- **The words after a name, [B10].** They have only what the name leaves. The first drawing shared the shortfall between them and cut names early.
- **Reds, [B11].** A phase that failed stands under its lane. A red among the things a run counted, a file or a test, keeps its place in the list at the foot, in the order they failed. The first red of the call shows its first lines wherever it stands.
- **Rows under rows.** A row under another starts its dot, its fill and its ground 20 px further in, and a list a row opens alternates by itself.
- **A row of checks is one table.** The first build gave each of its calls a table of its own, so a call with one run was always the first row and never had the ground, and the calls stood further apart than rows do. The rows of all its calls now alternate and share their columns as one list.

**Found and left alone.** The theme audit blends the themes' own translucent surfaces in linear light, which no browser does. Read as drawn, the text of a tinted accent control is 2.8:1 on hover and 2.3:1 pressed in `sloop`, `skiff` and `punt`, under its 3:1. Mending that recolours controls all over the app and is no part of this work.

---

## Non-goals {#non-goals}

- **An underline.** The bar as a 2 px rule on the row's lower edge, full width or under the name alone, was drawn and not taken. The bright lower edge of [B02] is what is left of it.
- **A ring.** The dot as a ring that fills, with no bar, was drawn and not taken. It cannot show which phase or file is in hand.
- **One strip.** A call's runs as chips on one line was drawn and not taken. It gives up the count.
- **Leader lines.** Drawn beside alternating rows and not taken ([F04]).
- **A fill that stays after the run ends.** The first drawing kept a faint green wash on a finished row. Rejected for [F03].
- **A bright line on the fill's upper edge.** Drawn and dropped ([F05]).
- **A rollup.** One row for a call that opens to its runs is still not taken, as [D247] records.
- **Changing what a report says.** The shapes, the verbs, the count's words and when a run is green are untouched. This is the row's drawing only.

---

## Exit {#exit}

**An arc.** Its steps, roughly in this order:

1. Draw an opened run with its results, a failure with its first lines, a counter, a wait, a run of unknown size and the placard in `mockup-report-audit-live.tsx`, to settle the open questions before the product changes.
2. Rebuild `TugProgressRow` and `tug-progress-table.css` as [B01]–[B12] say: one line, the fill behind the words and its fade, the alternating ground, the 13 px dot, the shared columns and the one rule. The second line, its `stacked` and `inline` layouts and the room kept for the time go. `report-figures.css` and `report-run-row.tsx` follow where they set a row's height or its columns.
3. Set a run's words after its name in `TugMiddleCut`, with the name giving way last.
4. Bring the list that scrolls past twelve results, and anything else that reckons by a row's height, to the new row and gap.
5. Restate `at1058`, `at0707` and `at0966` for the new row: the heights, that a run in hand has a fill and an ended one has none, that the count's column does not move while a run counts, that a long run of words is cut in its middle and ends short of the count, and that no count is cut at a narrow width. `at1028` and `nothing-shown-is-taken-away.test.tsx` hold [B12] and have to stay green.
6. Amend [D247] for one line, add a "*Changed after it landed*" note to [B01], [B02], [B05] and [B07] of `briefs/report-two-line-rows-brief.md`, and bring the gallery page for the table to the new row.
