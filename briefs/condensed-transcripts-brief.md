<!-- tug-brief: f3024b46 -->
# Condensed and verbose transcripts

**Purpose:** Eleven switches decide how the Session card draws a turn's work, the feature has no name of its own, and a relaunch hides work the user was looking at. The user wants one named choice, Condensed or Verbose, that can be changed at will, and a transcript that never condenses a turn a second time.

---

## Purpose {#purpose}

After a relaunch the user found two sessions changed: "A session like `slim:oval-larch` or `liven:bushy-braid` was *filled to the gills* with report interface sections *before* I relaunched the app... now *after a relaunch* they're gone. THAT MUST NOT BE." The reports were not lost. The relaunch had put each turn's work under its "Worked" row ([F02], [F03]).

The user then set five things:

1. A name. "*folding* refers to a card feature that collapses a card to its masthead. I want to call this feature *condensed* transcripts, as opposed to the previous scheme, which we'll call *verbose* transcripts."
2. One control. "simplify all these switches down to master switch, which we should show as a segmented control with two segments: *Condensed|Verbose*. There should be a brief line under each, in the style of AI models, which explains what you get."
3. What it covers. "All these switches are turned on with the new master switch, with the exception of *Show where the turn's time went*, which did not make the cut and should be removed from the code."
4. A description. "a *complete itemized description* for each of the features which are to be subsumed into the master switch for Condensed, which will allow me to, among other things, write good release notes."
5. A rule. "I want all the report sections to *remain in the transcript* across session reloads and app relaunches. The rule here is that *once we condense a turn, it is never further condensed later on*. … We must retain the look and content the user saw once we've done our first-and-only condense of transcript content. *A relaunch folds every turn* IS NOT a thing I want."

And two more after the first sketch:

6. "The user can, at their discretion and their whim, go into settings and turn condense verbose on and off and toggle between them. We must be able to rerender a transcript in each of these 2 modes. Verbose and condensed must be fully interchangeable and fully compatible."
7. "A brand new install of the app from fresh on a new computer should use condensed. However, all existing installs should stay on verbose because that's what we had before."

---

## Evidence {#evidence}

**[F01] There are eleven switches under Settings ▸ Sessions ▸ Transcript, in one tugbank domain.** `tugdeck/src/settings-api.ts` holds `describe_commands` (off unless set on), `summarize_work` (on unless set off) and the nine of `TRANSCRIPT_VIEW_SWITCHES`: `group_reading`, `group_checks`, `group_edits`, `quiet_records`, `turn_time`, `answer_figures`, `fold_finished`, `reds_made_good`, `session_head`, each off unless set on. All are keys of `dev.tugapp.transcript`. `tugdeck/src/lib/transcript-view-store.ts` stamps one `data-transcript-*` attribute on `<html>` per switch that is on, so CSS says what shows ([L06]), and answers one snapshot of the values for the readers that need them as data. **(verified, read)**

**[F02] A relaunch condenses every replayed turn by itself.** `workFolded` in `tugdeck/src/lib/session-transcript-data-source.ts` is true when the user's latest press is after the turn ended, or when `turn.replayed === true` and the turn's id is not in `turnsShownLive`. That set is page memory, so after a relaunch every replayed turn reads as never shown live. Only a prompt whose origin is `"user"` counts as a press; an arc stage's own prompt does not. The rule comes from [B03] of `briefs/grouped-transcript-brief.md`: the "Worked" fold happens "only when the next prompt is sent or the session is reopened". **(verified, read)**

**[F03] The reports that went missing are still recorded and restore cleanly.** The release instance's `sessions.db` holds 15 `settled_runs` rows for `liven:bushy-braid` and 3 for `slim:oval-larch`. All 18 were fed through the real `ReportStore.restoreSettled` (`tugdeck/src/lib/report-store.ts`) and every recorded run came back. `fold_finished` was set on in that instance on 2026-12-30. `liven:bushy-braid` is one turn, opened by an arc stage's prompt, so nothing condensed it while it was live and the relaunch did. The user confirmed `slim:oval-larch` held only a few reports, so its count is not a recording defect. **(verified: a query over a copy of the ledger and a script over the store; the screen itself was not seen)**

**[F04] What is under the "Worked" row, and what stays out.** `tugdeck/src/components/tugways/cards/transcript-worked.ts` puts under it the turn's calls, the heads over them, the thinking and what the model said between calls. It leaves out the answer (the text after the last call), every note, and any call that drew a chart. The turn's pictures stand as a strip between the row and the answer. A row with no answer condenses nothing. **(verified, read)**

**[F05] The grouping is already a view, not a state.** A turn's calls stay in the transcript's flat list, each the block it always was. A row is a head standing before its calls, and a context tells each call which row it is in, so flipping a switch remounts nothing ([L26]) and a stylesheet hides a closed row's calls (`tugdeck/src/components/tugways/blocks/transcript-row-context.ts`). `briefs/grouped-transcript-brief.md` [B02] settled that every switch but `answer_figures` "apply at once and to old turns". **(verified, read)**

**[F06] What a user opened is kept across a reload.** A row's fold and the "Worked" row's fold live in the card's `ToolBlockExpansionState`, keyed by the row's first call, closed by default, and the card captures and seeds that state (`session-card-transcript.tsx`, `captureState` and `state.seed`). **(verified that the capture and the seed exist; that a relaunch restores an opened row was not exercised)**

**[F07] Three of the features are read by tugcast, because they spend a side model's turn or change what the model is told.** `describe_commands` in `tugrust/crates/tugcast/src/describe_commands.rs`, `summarize_work` in `work_summaries.rs`, `answer_figures` in `answer_figures.rs`. Each reads its own key of `dev.tugapp.transcript`. The two side-model jobs are never run for a private session or on a replay, and a line once written is kept in the session ledger and given back on replay. **(verified, read; the gates are as `briefs/work-summaries-brief.md` [B04] states them)**

**[F08] A settings bank knows whether it was just made.** The bank is per instance: `<data dir>/instances/<id>/tugbank.db` (`tugrust/crates/tugcore/src/instance.rs`). Every released build runs as the one instance `release-main` (`RELEASE_INSTANCE`). `migrate_schema` in `tugrust/crates/tugbank-core/src/schema.rs` runs on every open: a bank with no `schema_version` in its `meta` table is new and is bootstrapped straight at `CURRENT_SCHEMA_VERSION`, now 2; a bank at an older version runs `run_migrations` in one transaction and is stamped. One migration exists already, `migrate_domain_prefix_v2`. **(verified, read)**

**[F09] A report surviving a relaunch has a unit test on each end and no app-test.** `a_replayed_tool_result_is_followed_by_its_recorded_runs` in `tugrust/crates/tugcast/src/feeds/agent_bridge.rs` covers tugcast sending a call's recorded runs after its replayed result. `tugdeck/src/__tests__/nothing-shown-is-taken-away.test.tsx` replays live frames through the real store and blocks. No app-test under `tests/app-test/` relaunches a card that held reports. **(verified by search)**

**[F10] Where "Show where a turn's time went" lives.** Its key is `turn_time`; outside the settings and their tests it is read only in `tugdeck/src/components/tugways/cards/session-card-transcript.tsx`, and it is set in `tests/app-test/grouped-turn-fixture.ts`. **(verified by search; the figure's own code was not read)**

---

## Decisions {#decisions}

**[B01] The feature is "condensed transcripts", and the earlier drawing is "verbose".** "Fold" keeps one meaning in the product, a card collapsed to its masthead. In the code, the settings, the laws and the release notes, what was "Fold a finished turn's work" is a turn's work being condensed, and its row is still headed "Worked". Renaming the identifiers (`workFolded`, `fold_finished`, the `data-transcript-fold-finished` attribute, the words in `tuglaws/`) is part of the work, because a second name for the same thing is how the two get confused again.

**[B02] One setting with two values replaces the eleven switches.** It is drawn as a segmented control with two segments and one line under each, in the style of the model list:

- **Condensed** — "Groups a turn's work into a few rows, with the answer under them."
- **Verbose** — "Shows every call as its own block, in the order it ran."

Magnification stays above it. The setting is one string value in `dev.tugapp.transcript`, read by the deck and by tugcast in place of the three keys of [F07]. The eleven old keys are no longer read by anything. One value, not a bool, so a third way of drawing would not need a second setting.

**[B03] Condensed is ten features, and Verbose is none of them.** Each as the user sees it:

1. **Commands in plain words.** A shell command's block is headed by what the call is for ("Run the parser's tests") in place of the command text. The words are the model's own description when it gave one, and one written by a side model when it did not. The command is one press away.
2. **Reading, grouped.** A run of calls that only look (reading files, searching, listing) is one **Read** row. At rest it says what the run came to, such as "Read 4 files, searched 3 times", and names the files. It opens to the calls.
3. **Checks, grouped.** Tests, type checks, lints and builds are one **Checks** row. A running check shows its own live progress in the row. A finished row draws each run as its report, with its verdict and its reds, and says the outcome in words: "Tests green, type check red then green".
4. **Edits, grouped.** Edits are one **Changed** row naming the files, with the file count and the lines added and removed. It opens to each file's change.
5. **Work records, quiet.** Calls that only write Tug's own records (a step opened, a round committed, a draft set) are one quiet line, not blocks.
6. **Finished work, summarized.** When a row comes to rest, a side model writes one line in the past tense saying what the work was for, such as "Traced where the session row's left inset comes from". It replaces the counted title when it arrives, and the counts stay in the open row. A finished turn's whole work gets a line the same way.
7. **Reds made good.** A check that failed and was then turned green by a later run in the same turn keeps its red and gains a line under it saying it was made good.
8. **A finished turn's work, under one row.** Once a turn is over and the user sends the next prompt, its calls, its thinking and what the model said between calls go under one **Worked** row, and the answer stands right under the prompt. Notes, the turn's pictures, any call that drew a chart, and every report ([B07]) stay out. The row opens to the work.
9. **Answers that draw.** The model is told to draw what an answer describes when it has a shape: a chart for a trend, a comparison or a spread, a diagram for how parts fit or an order of events. An answer with no shape is written plainly.
10. **The session's turns at its head.** A figure at the top of the transcript draws each turn by its time, so the long one is found without scrolling. (Corrected 2026-12-31: this said each bar goes to its turn. The bars carry the turns' numbers and no links, and [B03] takes the features as they stand.)

One rule holds for all the grouping while a turn runs: a row is born where its first call stands and never moves, a call joins the row before it only when nothing else was painted between them, and a row only gains. The side-model lines of 1 and 6 are never asked for in a private session or on a replay ([F07]).

This list is the itemized description the user asked for, and it is what the release notes are written from. Verbose has every one of the ten off, the summary lines included, so it is exactly the transcript as it was before any of them existed.

**[B04] "Show where a turn's time went" is removed.** Its switch, its key, its figure, its attribute and its tests go, and the fixture stops setting it. The user: it "did not make the cut and should be removed from the code".

**[B05] The two are views of one record, and the setting is changed at will.** Changing it redraws every open transcript at once, old turns and the running one alike, as the switches already do ([F05]). What that requires of everything else here:

- **Nothing is kept that only one view can read.** A turn that ran under Verbose draws Condensed, and a turn that ran under Condensed draws Verbose as every call in its own block.
- **Changing the setting and changing it back gives the same picture.** Which turns are condensed is read from the record ([B06]), never from which view was showing when something happened. The rows the user opened stay open through the change ([F06]).
- **A turn that ran under Verbose has no side-model lines, and none are asked for afterwards.** Drawn Condensed, its rows carry their counted titles and its commands their own text or the model's own description. Back-filling would spend a side-model turn for every row of every old turn at the flick of a setting, and it is the same rule that already keeps a replay from asking. The user accepted this.
- **"Answers that draw" reaches forward only.** It changes what the model is told, so it applies from the next turn after the change. An answer already written stays as it was written, in either view. The user accepted this.

**[B06] A turn is condensed once, by the user's next prompt, and by nothing else.** The second clause of `workFolded` ([F02]), a replayed turn the page never showed live, is removed. After it, a reload or a relaunch redraws each turn in the state it was in: a turn followed by a prompt of the user's comes back condensed, and the last turn of a session, or one followed only by an arc stage's prompt, comes back with its work standing. This reverses the second half of [B03] of `briefs/grouped-transcript-brief.md`, "or the session is reopened", and that brief is amended with this one. The user's rule in full: "once we condense a turn, it is never further condensed later on", and what was on screen after that one condense is what every later reload and relaunch shows.

*Settled 2026-12-31, while building it.* A turn and the prompts pressed while it ran are one run of work, and end together when the last of them does. claude takes such a prompt in as part of the same exchange; the live card holds the two as one turn and a replay brings back two, so without this a prompt pressed during the second would condense the first only after a reload. The first prompt pressed after the run ends condenses all of it.

**[B07] A report is never under the "Worked" row.** A Checks row, and any call that reported outside one, stays out of it, as a call that drew a chart already does ([F04]). The user's answer to whether report sections stay out altogether was "yes". So a report once shown is in view after every reload, whether or not its turn has been condensed, and item 8 of [B03] says so. Find's index follows, since what is hidden is what is not searched.

*Settled 2026-12-31, while building it.* A subagent's block is drawn open, so a report by one of its calls is in view inside it, and that block stays out as well. A turn whose every call stays out has nothing to condense and gets no "Worked" row, as with one that only drew charts. With the checks always in view, the row no longer says how they were left, and its dot no longer turns red for them.

**[B08] A new bank starts Condensed, and a bank that already exists is told Verbose once.** The value absent reads as Condensed. The tugbank schema goes to version 3 with a migration that writes Verbose into `dev.tugapp.transcript` and deletes the eleven old keys. By [F08] that migration runs exactly on a bank made by an earlier version and never on one made by this version, which is the line the user asked for:

| The install | Its bank at first launch of this version | Reads |
|---|---|---|
| Tug installed for the first time, on any machine | none, so one is made at version 3 | Condensed |
| An existing install, updated in place | version 2 | Verbose |
| An existing install carried to a new machine with its data (a migration or a restored backup) | version 2, carried over | Verbose |
| An existing install whose data dir was renamed by instance adoption | version 2, renamed before anything opens it | Verbose |
| A new instance of a development build, on a machine that has others | none, so one is made at version 3 | Condensed |

It includes an existing install that had the switches turned on: it reads Verbose until the user chooses Condensed once. Putting the write in the bank's own migration means every binary that opens a bank agrees, the write happens before any reader, and it can never run twice. A check made at launch in the app or the deck was rejected: it would need a second marker to know it had run, and the bank's schema version is already that marker.

**[B09] A relaunch is covered by app-tests.** One for each thing this brief says a relaunch leaves alone: a turn with its work standing, a condensed turn, a turn with reports ([F09]), and a row the user opened ([F06]). And one that changes a transcript to Verbose and back and finds the same drawing ([B05]).

*Settled 2026-12-31, while building it.* A row the user opened, and an opened "Worked" row, come back open after a relaunch; [F06] needed no fix. The relaunch did show one defect of Condensed: tugcast recorded each prompt as sent, with the "Answers that draw" block Tug appends for the model, so the line under a card's name went on into that block. It now records what the user typed.

---

## Open Questions {#open-questions}

- **Does a replay know when a prompt was pressed, and when a turn ended?** [B06] rests on comparing the two after a replay. Live, a prompt typed while a turn ran and sent after it does not condense that turn, because its press came before the turn's end. `submitAt` is stamped from the clock in the reducer in at least one path (`reducer.ts`, near line 2544), and it was not read which path a replayed prompt takes or what `endedAt` a replayed turn carries. If a replayed prompt carries only the time it went out, a queued prompt condenses on replay a turn it did not condense live, which breaks the rule. If it carries the time of the replay, every turn would read as followed by a press. It is settled by reading the replay path of the reducer and what the session's record holds for each prompt; if the press time is not recorded, recording it is part of this work.

  *Settled 2026-12-31.* Neither time came back. A replayed prompt carried when claude took it in, and a replayed turn ended at its last transcript record, a little before the card saw it end. tugcast now records each press and returns it, and returns the end the card saw, which it already kept with the turn's timings. A turn that was cut off ends at its own last record, where it had ended at the next prompt's. Prompts sent before this was recorded keep the time claude took them in, so one that had waited in the queue condenses the turn before it when it is reopened.

---

## Non-goals {#non-goals}

- **Keeping any of the eleven switches, or an "advanced" panel of them.** One choice is the point. The switches existed so the features could be judged one at a time, and they have been.
- **A setting per session or per card.** It is app-wide, as the switches were.
- **Back-filling side-model lines when the setting changes.** Rejected in [B05].
- **Condensing by a clock, by scrolling away, or by a reload.** Only the user's next prompt does it ([B06]).
- **Changing what the rows are or how they form.** The ten features are taken as they stand. Only their names, their one setting, the reports' place and the relaunch rule change.
- **A new store for reports.** They are recorded and restore cleanly ([F03]).
- **Moving an existing install to Condensed.** The user: existing installs "should stay on verbose because that's what we had before".

---

## Exit {#exit}

**An arc**, `condensed-transcripts`. A shape for its steps:

1. The one setting: its value and parser, the store and the one `<html>` attribute in place of the nine, tugcast reading it in place of its three keys, and the tugbank migration to version 3 ([B02], [B08]).
2. The segmented control with its two lines in Settings ▸ Sessions ▸ Transcript, in place of the switches ([B02]).
3. Every reader of a per-feature switch reads the one setting, and "fold" becomes "condense" for this feature in the code and in `tuglaws/` ([B01]).
4. "Show where a turn's time went" removed ([B04]).
5. The condense-once rule: the open question settled, the replay clause removed, and `briefs/grouped-transcript-brief.md` amended ([B06]).
6. Reports kept out of the "Worked" row, in the drawing and in Find's index ([B07]).
7. The app-tests of [B09], each with `@covers`, and the fixtures that set the old switches moved to the one setting.
8. The release notes' entry, written from [B03].

Step 1 comes before 2 and 3. Step 5 comes before 7. The rest may land in any order.
