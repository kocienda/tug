<!-- tug-brief: 04362361 -->
# A report's row is two lines: its words, and its bar under them

**Purpose:** A report's 24 px row puts a name, a bar, a count and a time on one line, and in use it cannot give each of them room: bars come out short, names and counts are cut, and the right side moves when its words change. The row becomes two lines, as drawn in option B of the Report Fit mockup.

---

## Purpose {#purpose}

`briefs/report-rows-brief.md` made every part of a report one 24 px row, and it landed as `bab862b74`. Two rounds of changes to its right side followed in the same day, the fixed-width columns of `6a71f76f4` and the right-packed sections of `100287a5c`, and neither held up. The user, over screenshots of real calls:

> These short bars look silly.

> We can't truncate these titles and counts either.

> The thing is, the margin can't change. I just think that we're not doing a good job of allocating in fitting space here.

> Not really working as it is now. Maybe we need to go back to the mockup and rethink a little? Maybe these report bars need to go back to begin two lines? A text line on top and a bar below? Just not working in practice as it is.

A mockup, `tugdeck/src/mockups/mockup-report-fit.tsx`, drew the calls in those screenshots three ways: one line with the count as bare numbers (A), two lines (B), and the product as it stands. The user: "Option B, 2 lines is clearly the best", and after one pass on its spacing and one on its type, "Great. Brief B."

---

## Evidence {#evidence}

**[F01] On one line the name, the bar and the count compete for one width, and every way of keeping the bar still costs one of the three.** Each was built and seen in the app. A count as wide as its words (`bab862b74`) pulled every bar in when a first failure added "· 1 failed". Columns of one width (`6a71f76f4`) held the bar and cut any count longer than their 28 characters. Sections packed right over room kept for the widest words (`100287a5c`) held the bar and left it ending far short of the count, with the rule before the count moving as its words changed. **(verified, in the user's screenshots of each build)**

**[F02] Today's row cuts every name to "…" in a narrow card.** At a card width of 460 px the product's table, drawn in the mockup's "Today" plate from the same data, shows no name at all and cuts `12,351 of 16,019 tests` and `16,019 tests · 1 failed`. The name column gives up its width before the bar gives up its last 48 px. **(verified, screenshot of the mockup in the app at 460 px)**

**[F03] In option A, the best one line could do, bars in two blocks are different lengths.** With the count as `done/total` in a column sized from its total, nothing moves and nothing is cut, but the bar starts after the longest name in its own table, so `bunx tsc` and `cargo nextest run` in two blocks one over the other have bars of two lengths, and at 460 px the bars are stubs. **(verified, same screenshots)**

**[F04] In option B nothing is beside the bar, so nothing moves it.** The bar runs from the name's left edge to the block's right edge, the same in every block, at 760 px and at 460 px, and no name or count is cut at either width. **(verified, same screenshots)**

**[F05] Equal spacing made a bar read with the wrong name.** B's first drawing had a 34 px row with the bar about as far from the name over it as from the name under it, and the foot line directly under the last bar. The user: "It's a little difficult to see what goes with what, particularly the description beneath the 2nd option here." **(verified, the user's screenshot)**

**[F06] B is taller.** Two calls of two runs each, with their foot lines, measure 240 px in B as settled against 174 px today. A run is 28 px with 10 px between runs, against 24 px with none. **(verified, the heights the mockup writes beside each plate)**

**[F07] The mockup draws runs, and runs under a run, only.** It has no result row, no failure row with its first lines, no counter of a loop, and no narrow placard. What those look like on two lines has not been drawn. **(verified, by reading `mockup-report-fit.tsx`)**

---

## Decisions {#decisions}

**[B01] A run's row is two lines.** The top line is the dot, the name, and at the right the count and the time. The bar is under it, alone. This reverses [B01] of `briefs/report-rows-brief.md`, "everything in a report is one 24 px row", for the reason in [F01]; its other decisions stand unless one below says otherwise. The mockup's `TwoLines` and the `.mrf-b` rules in `mockup-report-fit.css` are the drawing to build from.

*Changed after it landed:* a row is one line of 24 px again, and its bar fills behind the words instead of standing under them. Three finished runs took about 120 px of a transcript. The user: "The content still comes out too tall. Three reports like this should be more compact." [F01] does not reach that row, because a bar behind the words takes no width from them. The decision is [B01] of `briefs/report-filled-rows-brief.md`.

**[B02] The bar runs the full width, from the name's left edge to the right edge of the time.** It starts 18 px in, under the name and not under the dot, and 16 px further for each row it stands under. It is 6 px tall and draws the same marks as today. Every bar of a block, and of every block of the same width, is the same length whatever any row says ([F04]).

*Changed after it landed:* the bar runs to the block's right edge, under the chevron. It ended at the time's right edge, short of a 22 px column every row kept for a chevron, and a report with nothing to open showed only a gap there. The user: "Let's close up the gap on the right side here. I don't know why we have it." The chevron's place on the top line is now kept only in a report where some row opens, so that its times line up.

*Changed again:* the bar is the row's own height, behind the words. It starts 27 px in, clear of the dot's pulse, and 20 px further for each row it stands under, runs under the count, the time and the chevron, and fades when the run ends ([B02] to [B04] of `briefs/report-filled-rows-brief.md`). Bars at one depth are still one length whatever any row says.

**[B03] Nothing is cut.** The name has the whole top line less what the count and the time take, and is not middle-cut at any width the mockup was drawn at. The count is whole.

**[B04] The count is in words, with `done/total` while it runs.** `12,351/16,019 tests` running, `16,019 tests` ended, `16,019 tests · 1 failed` with the failures in red. The slash replaces " of " and is the user's: "To narrow down the counts, just do N/M." The noun stays, since a line of its own has the room; option A's bare numbers were not taken. A count with no total keeps its words, as `no errors`.

**[B05] The count and the time pack to the right, each behind a rule, as a block header's sections do.** The time has one width, room for `00m 00s`, so its rule and the count's right edge never move. The rule before the count moves with the count's words. That was raised with the user after the first spacing pass and left as drawn.

*Changed after it landed:* the rule before the count is gone, and one stands between the count and the time. The time no longer keeps room for `00m 00s`: the count, the time and the chevron are columns, each as wide as the widest in the call. The user, of the time's room: "you seem to want to give too much margin for the time for no reason I understand." The figures are of one width, which [B06] here did not take, since the time's column would otherwise move with its digits ([B08] and [B09] of `briefs/report-filled-rows-brief.md`).

**[B06] The count and the time are in the proportional face with lining figures.** The user: "Let's go back to proportional text for the right-side content. Use lining figures, but proportional again." The figures are not tabular. The size is 11 px, a point over the block header's 10 px, which the user found too small here a second time: “you made the right-side text too small again. Bump it up a point.” The weight and colour stay the header's own. This changes the first "*Changed after it landed*" paragraph under [B03] of `briefs/report-rows-brief.md` and the words of [D247] that say the rows wear the header's badge in the code face: the weight and colour still match the header, and the face and the size no longer do. `at1058` compares all four today and has to stop comparing the family and the size, saying so in its own text; it keeps comparing weight and colour, and checks the size is 11 px. The block header itself is not changed.

**[B07] A run holds together and stands apart from the next.** The top line is 20 px, the bar is 2 px under it, and runs are 10 px apart, so the space between two runs is several times the space inside one ([F05]). The table has 8 px above its first run.

*Changed after it landed:* the bar is 4 px under the top line, so a run is 30 px. The user: "The bar is still a little too tight to the report text that it corresponds to. We need a little bit more vertical margin here." Runs are still 10 px apart.

*Changed again:* a run is 24 px and stands 3 px from the next, with 6 px over the first. No bar stands between two names, so nothing has to say which it belongs to; every other row keeps a faint ground to read across by ([B05] and [B06] of `briefs/report-filled-rows-brief.md`).

**[B08] The foot is the call's, and a rule says so.** A hairline in the rule colour runs the table's width above the foot line, with 4 px between it and the foot's text. The foot's text stays indented to the names.

*Changed after it landed:* there is no foot and no rule. A call of one run was its two lines and the foot's third, set off by the rule. The user: "We've gone back to three lines here. I don't want that. Not only that, we added a rule in between." Each run now says its own words after its name, muted: what is in hand and the time left while it runs, then what its count and colour leave unsaid, such as what recovered, why it stopped or the next act. A pass with nothing to add says nothing. The words give way before the name and the count do. A call of several runs has no summary of them ("3 of 10 runs done"), since each says how it stands.

**[B09] A row is still one height in every state.** [L44] holds as it did: a run is the same two lines running and ended, and ending changes its colour and its words.

---

## Open Questions {#open-questions}

Both were settled by drawing them in the mockup and reading it at 760 px and 460 px.

- **What a result row and a failure row look like on two lines.** *Settled:* a result takes the two lines, its wall-time bar under its name, and keeps the second line when it has no bar yet. A green the record had red says `recovered`, then its history, on that second line and not in the count, where the word took its name's room. A failure is one line of 20 px, its first lines under it or its first line after its name, and failures stand 4 px apart. A row that opens has its chevron on the top line, in a 12 px column every row keeps, and the bar ends at the time's right edge ([B02]), short of that column. At 460 px a long file or test name in a result or a failure is still longer than its line beside a whole count, so it gives up its middle; [B03] holds for the names of runs. The question as it stood: a result today has its wall time as a bar beside its name, and a failure has words where a bar would be, then its first lines under it ([F07]). The nearest reading of [B01] is that a result takes the same two lines with its wall-time bar under its name, and a failure, having no bar, stays one line with its words under it as now. Neither has been drawn, and a list of sixty results at two lines each is twice as tall. Drawing both in the mockup before building them would settle it.
- **Whether the Jobs placard takes two lines.** *Settled:* it does, with no time and no chevron column, so its bar runs to the edge. The question as it stood: it draws one run in a narrow place with no time. Nothing in the conversation said.

---

## Non-goals {#non-goals}

- **One line with bare numbers (option A).** Rejected for [F03]: it cannot make bars in two blocks one length, and it leaves stubs in a narrow card.
- **A bar that takes nine tenths of the middle.** The user's first thought, drawn as part of A. On two lines there is no middle to share.
- **Fixed-width columns for the count and the time, and room kept under the bar for them.** Both were built and both failed in use ([F01]).
- **Changing the block header's own text.** Its counts and times stay in the code face.
- **Tabular figures.** Offered against the small movement of a running clock's digits, and not taken.

---

## Exit {#exit}

**An arc.** Its steps, roughly in this order:

1. Draw a result row, a failure row, a counter and the placard on two lines in `mockup-report-fit.tsx`, to settle the open questions before the product changes.
2. Rebuild `TugProgressRow` and `tug-progress-table.css` as [B01]–[B09] say: the top line, the bar under it, the spacing, the foot's rule. The grid of shared columns, the room kept under the bar and the name column's narrowing all go.
3. Word the count with a slash while a run is in hand, in `tugdeck/src/lib/report-model.ts`, and move its tests.
4. Set the count and the time in the proportional face with lining figures, at 11 px.
5. Restate `at1058`, `at0707` and `at0966` for the new row: the heights, that every bar of a table is one length and moves for no change of words, that no name or count is cut at a narrow width, and the type check as [B06] says.
6. Amend [D247] and add a "*Changed after it landed*" note to [B01], [B02] and [B03] of `briefs/report-rows-brief.md`.
