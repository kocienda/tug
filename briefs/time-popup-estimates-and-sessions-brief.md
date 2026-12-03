<!-- tug-brief: 53bae9d5 -->
# The TIME popup: truer arc estimates, and a plain session read by its own structure

**Purpose:** The TIME popup's arc reading is good and its projection can be made better; and a session with no arc gets a flat turn list where it could have the same richness. This brief settles both.

---

## Purpose {#purpose}

The user's words, of the arc reading: "I think it's really great. Even so, I would like to dig in on time estimates and see if we can make them even better." And of the rest: "figure out how we can bring some of this richness and completeness in the time breakdown to sessions that are not running arcs."

So there are two parts. The first is the arc projection in `tugdeck/src/lib/arc-time.ts`: how good it is against the record, and what would improve it. The second is the plain branch of `TimePopoverContent` in `tugdeck/src/components/tugways/cards/session-card-telemetry-popovers.tsx`, which today draws a three-part strip, one row per turn, and a count, total and average.

---

## Evidence {#evidence}

The first six findings come from a back-test over the two arc logs on this machine (`arc-log.md` for tug and for liven): 590 arc generations with steps, 3,764 steps. A step's duration was taken as the wall time from the previous boundary (the prior `step-done`, the implement `arc-stage`, or an `arc-resume`) to its own `step-done`; arcs holding a step over three hours were left out. The log holds wall time, not the turns' active time the popup uses, so the figures measure the estimator's shape, not the popup's exact numbers.

**[F01] Today's projected total is good once an arc is walking.** At a step boundary with two or more steps done, the projected total (so far, plus median × steps left, plus the typical audit) lands within ±25% of the real total 65% of the time, with a median error of 16%. With four or more steps done it is 75% and 11%. **(verified)**

**[F02] A step past the median is projected to finish at once.** `computeArcTime` sets an open step's `projectedMs` to `max(0, medianStepMs − cost)`. In the record, a step that has run exactly one arc median still has a typical 0.44 medians to go (mean 0.80); at two medians, 0.62 (mean 1.25); at three, 1.00 (mean 1.64). 47% of steps run past their arc's median and 11% past twice it. **(verified)**

**[F03] A turn that covers several steps is charged whole to one of them.** Placement gives a turn to "the step whose spans it overlaps most". In the `join-waits-for-arc-done` arc the popup's step rows summed to 44m 20s against an implement total of 40m 05s: step 5 showed 19m 40s, which matches the log's gap from step 2's `step-done` to step 5's (19m 44s), while steps 3 and 4 showed their logged spans (0m 08s and 4m 10s) through the wall-time fallback in `stepCost`. Their time is counted twice and the median is taken over wrong costs. The match was made from the log's timestamps; the session's turn records were not read. A logged span covers under half of its step's interval for 5% of steps, because `step start` is sometimes run just before the commit. **(inferred from the log; reading that session's turns would confirm it)**

**[F04] Median × steps left runs short.** Step times are right-skewed (mean 571 s against a median of 391 s). The remaining implement time is under-projected by a typical 13%, and by 22% in aggregate (sum of projections over sum of actuals, 0.78). A mean of the arc's finished steps blended with the project's recent mean step, the project counting as two steps, has a typical bias of +6% and cuts the median error on the remaining time from 61% to 48%. **(verified)**

**[F05] A projection is possible before two steps finish.** Today nothing is projected until two steps are done. The blended mean of [F04] gives a total with a median error of 44% before any step is done and 29% after one. **(verified)**

**[F06] The audit's length follows the arc's size.** Today an unstarted audit is the median of the last five finished audits (`AUDIT_HISTORY` in `tugrust/crates/tugarc-core/src/timeline.rs`): median error 45%. A log-linear fit of audit time on implement time over the last hundred arcs: 39%. A plain ratio of audit to implement time is worse than either (60%). **(verified)**

**[F07] The point estimate has a floor, and the spread is known.** All of [F04]–[F06] together move the total at two or more steps done from 65% to 68% within ±25%. What is left is variance between steps. The real total falls between 0.78× and 1.45× of the improved projection (10th to 90th percentile) at two or more steps done, 0.83×–1.37× at four or more, 0.58×–1.62× after one, and 0.45×–1.67× before any. **(verified)**

**[F08] Sizing a step by its plan text does not pay yet.** Over the 65 archived arcs with a `plan.md` or `tasks.md`, a step's written length correlates with its duration within an arc (0.53 on logs), but projecting the remaining time by words left did not beat the flat mean (median error 55% each). **(verified)**

**[F09] A plain session's turns already hold a structure.** `TurnEntry` (`tugdeck/src/lib/code-session-store/types.ts`) carries `wallClockMs`, `activeMs`, `awaitingApprovalMs`, `transportDowntimeMs`, `ttftMs`, `endedAt`, `origin`, `turnEndReason` and a compaction marker (`compactionPostTotal`); the opening `user_message` carries `submitAt`; every `tool_use` message carries `toolName`, `toolWallMs` and `parentToolUseId`. **(verified, read from the types)**

**[F10] A running command's usual time is on record.** `report_gaps.db` keeps every foreground Bash call's head and wall time in `call_times`, from which a head's median is read (`tugrust/crates/tugcore/src/report_gaps.rs`). tugcast is its only writer and the deck does not read it today. **(read from `CLAUDE.md`; the deck's lack of a reader was not searched for)**

---

## Decisions {#decisions}

### The arc projection

**[B01] A turn's time is split across the steps it covers, at the step-done boundaries.** A step's window is from the previous boundary to its own `step-done`, not its logged span, because `step start` is not a reliable opening ([F03]). A turn's active time is shared among the windows it overlaps in proportion to the overlap, and the wall-time fallback stays only for a step no turn reaches. The step rows then sum to the stage total, which becomes a test. This lands first: every other figure is taken over step costs.

**[B02] An open step's time left is read from history, never clamped to zero.** The remaining time is the typical time left among past steps that ran at least this long, in units of the arc's pace ([F02]). The row's "left at this arc's pace" hint follows the same figure. The curve is computed from the arc log's finished steps and sent with the timeline, as `typical_audit_ms` is today.

**[B03] The pace is a mean, blended with the project's.** Steps left are projected at the mean of the arc's finished steps and the project's recent mean step, the project weighted as two steps ([F04]). The median stays what the bars, the slow tone and the summary row are drawn against: it is the right "typical step", and the wrong multiplier for a sum.

**[B04] The projection starts with the walk.** With the blended pace an arc projects from its first implement turn ([F05]). `noProjection: "too-early"` remains only for a project with no step history. The hint beside an early projection says what it rests on ("as steps here run"), as the audit's does.

**[B05] The projected total carries a range.** The point figure stays, and beside it the popup shows the span the record supports, by how many steps are done ([F07]). The spread is computed from the project's own log by the same back-test, so it narrows as the arc walks and is never a constant in the deck. A project with too little history shows the point alone.

**[B06] An unstarted audit is projected from the arc's size.** The fit of [F06] replaces the median of the last five, with that median as the fallback when the log holds too few audits to fit. The hint "as audits here run" stays true.

### The plain session

**[B07] A pure model beside `arc-time.ts` reads the session.** A new `tugdeck/src/lib/session-time.ts` takes the turns and returns a reading; the popup's plain branch draws it with the row, bar and mark parts the arc body already has. No JSX and no clock of its own, so it is a table test. The arc body is not touched by this part.

**[B08] The strip splits working time into model and tools.** Tool time is the union of a turn's top-level tool-call intervals, so parallel calls and an agent's inner calls are not counted twice; model time is active time less that. "Waiting on you" and "offline" stay. Time between turns is "away", drawn as its own line under the legend and outside the whole, so the strip stays a true part-to-whole of the time the session was live.

**[B09] Stretches are the session's stages.** A stretch ends at a compaction, a commit the user landed, or a gap past thirty minutes, and its header names what closed it and carries its subtotal. A session with none of these is one stretch and draws no header, so a short session reads as it does now, with bars.

**[B10] A turn row is a step row.** Prompt preview, a bar against twice the session's median turn, the slow tone past 1.5× it, the end-state badge, the time. A user turn and the wakes that follow it are one row, the wakes beneath it.

**[B11] A turn opens to where it went.** Model time, its three longest tool calls by name and command head, and time waiting on the user.

**[B12] Marks sit between rows, and the summary matches the arc's.** Compacted, committed and away are the italic mark rows the arc body draws. The summary rows are turns (median and slowest), session (working so far) and longest call (with its turn).

**[B13] A plain session estimates only the running call.** It has no plan, so no total and no per-turn forecast is shown. The in-flight row names what the turn is in now and, when the running command's head has a recorded median, sets the elapsed time against it ([F10]); with no record it shows elapsed time alone.

---

## Open Questions {#open-questions}

- **Whether the deck holds the user's commits as timed events.** [B09] cuts a stretch on a landed commit. If the store has no such event, stretches ship cutting on compactions and gaps and the commit cut follows once the landing is carried to the store. Reading the store's landing handling settles it.
- **How the running command's median reaches the deck.** [B13] needs it; [F10] says only tugcast holds the record. Either tugcast sends the median with the tool-use frame or the deck asks for it. Reading tugcast's tool-use path settles which is smaller.
- **The thirty-minute gap of [B09]** is a first guess, to be set against real sessions before it ships.
- **Whether [B02] and [B05] are computed in `tugarc-core` at each recompute or cached.** One read of the log already answers every arc; the curve and the spread are a second pass over the same lines, and the 2.2 MB tug log is the case to time.

---

## Non-goals {#non-goals}

- **Sizing steps from the plan's text.** Measured and not better than the flat mean ([F08]).
- **A plain ratio of audit to implement time.** Worse than today's median ([F06]).
- **A projected total or a per-turn forecast for a plain session.** There is no plan to project from ([B13]).
- **A new ledger.** Both parts read records that exist: the arc log, the turns, `call_times`.
- **Projecting compactions.** 72% of arcs have one and each costs under a minute; it is inside the step pace already.

---

## Exit {#exit}

**An arc.** The arc projection and the plain session are independent and could be walked in either order; within each, the order matters.

For the projection: the turn split of [B01] first, with the rows-sum-to-the-stage test; then the history the server sends (the project's mean step, the time-left curve, the spread, the audit fit) in `tugarc-core` beside `typical_audit_ms`; then `computeArcTime` reading it ([B02]–[B06]); then the popup's range and hints.

For the plain session: `session-time.ts` and its table tests ([B07]–[B10]); then the popup's plain branch drawing strip, stretches, rows, drill-down, marks and summary ([B08]–[B12]); then the in-flight row's usual time ([B13]), once its open question is answered.
