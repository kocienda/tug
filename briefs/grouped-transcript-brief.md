<!-- tug-brief: 8216fe4f -->
# A transcript that groups a turn's work, behind switches

**Purpose:** A turn in the Session card is a long column of tool blocks, most of them reading, checking and bookkeeping, and the answer's numbers are prose. The transcript should group that work into a few rows, draw what can be drawn, and do it behind switches that are off by default so it can be lived on before it is the default.

---

## Purpose {#purpose}

The user asked for "*concrete proposals* about how we could make the transcript look better, be more legible, show less unnecessary detail, and tap into the dynamic graphs, charts, and diagrams Tug can build and render", made from a study of recent sessions. Nine proposals were mocked up and accepted ("These are amazing. I would love to try all of these in an actual session."), with two conditions:

- "make these available as a switch (or set of switches) in the app-wide settings (leaving the default off for now) so I can live on these and vet how it all works", in Settings ▸ Sessions ▸ Transcript, under "Describe shell commands in plain words".
- "The *evolution* of the transcript content must be clear." How a turn's rows form while the turn is still running was designed and accepted in a second mockup.

And one instruction for the build: "use the existing report interface in the places in these mocks where I think it should be used."

---

## Evidence {#evidence}

**[F01] A turn is mostly not its answer.** A study of the 14 most recent sessions (65 turns, 1,464 tool calls): the median turn holds 16 blocks, the 75th percentile 37, the 90th 45, the largest 93. By kind: reading 759 calls, editing 239, tests 144, checks and builds 114, work records 93, everything else 115. **(verified, by scripts over the session transcripts; the scripts were scratch and are gone, the numbers are in `tugdeck/src/mockups/mockup-transcript-proposals-figures.ts`)**

**[F02] Reading comes in runs.** 593 calls sit in look-only runs of three or more; the median run is 6 calls and the longest 27. **(verified, same study)**

**[F03] Checks repeat, and reds are usually made good.** 46 of 65 turns run tests or checks, with a median of 5 runs and a maximum of 22. In a second scan of 50 turns, 55 calls ended red and 37 of them were later made good in the same turn. The match of a red to its later green was rough, by the call's description or the head of its command. **(verified as a count; the matching rule is a heuristic)**

**[F04] Answers describe what could be drawn.** 40 of 65 answers report checks in prose, 20 hold six or more numbers, none holds a chart and 4 hold a diagram. **(verified, same study)**

**[F05] The running-turn rules are written down as a pure function with tests.** `tugdeck/src/mockups/mockup-transcript-evolution-model.ts` exports `rowsAt(events, beat)`, and `tugdeck/src/mockups/__tests__/mockup-transcript-evolution-model.test.ts` asserts, at every beat of two real turns, that no row moves, leaves or loses anything. By these rules the green turn (21 calls) ends as 6 rows and 3 quiet lines; the troubled turn compresses little, 10 calls to 8 rows. **(verified: 5 tests pass)**

**[F06] The mockups are not in any commit.** Both mockups and the model file are untracked in the base checkout, because a mockup is never committed. An arc's worktree forks from the last commit, so it does not hold them. They are readable at their absolute paths under `/Users/kocienda/Mounts/u/src/tug/tugdeck/src/mockups/` (`mockup-transcript-proposals.tsx`, `mockup-transcript-evolution.tsx`, the model, its test, the figures and the two CSS files). **(verified, `git status`)**

**[F07] The setting has a precedent.** "Describe shell commands in plain words" is the tugbank key `describe_commands` in `tugdeck/src/settings-api.ts`, drawn as a `TugSwitch` in `tugdeck/src/components/tugways/cards/settings-session-card-body.tsx`, and watched by `tugdeck/src/lib/describe-commands-store.ts`, which stamps `data-describe-commands` on `<html>` so that CSS, not a re-render, says what shows ([L06]) and answers `getSnapshot` for Find's index ([L02]). `tugcast` reads the same key in `tugrust/crates/tugcast/src/describe_commands.rs` because that setting also changes what the model is told. **(verified, read)**

**[F08] A run's report outlives its call and a reload.** `tugdeck/src/lib/report-store.ts` keeps each call's runs beside the transcript; when a call closes its runs are kept as settled, `tugcast` records them in the session ledger, and replay gives them back through `ReportStore.restoreSettled`, "so a reloaded card draws the figures it drew live". `report-figure-model.ts` turns a run into one of six figure shapes, `report-panel-model.ts` holds the rules of what a finished run may claim (`unreported`, `incomplete`, `stopped`), and `cards/blocks/report-figures.tsx` draws them. A call with no recorded runs has no figure. **(verified, read)**

**[F09] Shrinking is already ruled on.** `tests/app-test/at1027-nothing-shrinks-by-itself.test.ts` and `at1028-a-turn-never-shrinks.test.ts` hold the decision that the transcript never gets shorter on its own. **(verified that the tests exist; their assertions were not re-read for this brief)**

---

## Decisions {#decisions}

**[B01] Nine switches, one per proposal, all off by default.** They sit in Settings ▸ Sessions ▸ Transcript under the existing switch and follow its mechanism ([F07]): a tugbank key each, an attribute on `<html>`, CSS deciding what shows. With every switch off the transcript is byte-for-byte what it is today. One switch each is what lets the user vet the proposals separately; they are folded into fewer, or into the default, only after that.

The nine, by what the user sees:

1. **Group reading** — a run of look-only calls is one "Read" row.
2. **Group checks** — tests, type checks, lints and builds are one "Checks" row.
3. **Group edits** — edits are one "Changed" row with the files and their sizes.
4. **Quiet work records** — calls that only write a work record are one quiet line.
5. **Turn time** — where the turn's time went, as a figure.
6. **Let the answer draw what it describes** — the model is told to chart and diagram.
7. **Fold a finished turn's work** — under one "Worked" row.
8. **Reds made good** — a red a later run turned green is marked as such.
9. **Session head** — the session's turns, at its head.

**[B02] Eight switches redraw; one changes what the model is told.** All but "Let the answer draw what it describes" are a view of what the card already holds, so they apply at once and to old turns. That one takes effect on the next turn, and it is read by `tugcast` as `describe_commands` is ([F07]).

**[B03] The rows follow six rules, and the rules are the mockup's.** A call joins the last row only when that row is a group of its own kind; anything else, including the model saying something, closes the row and starts another. A row never moves and only gains. A row's line is its latest call's own words. A running call is drawn as running in its row until it lands. A Checks row carries every run so far of each check it touched. Nothing folds by itself: the "Worked" fold happens only when the next prompt is sent or the session is reopened. This keeps [F09] true, and the transcript stays an account in the order things happened.

*Amended 2026-12-31 by [B06] of `briefs/condensed-transcripts-brief.md`, which reverses the clause "or the session is reopened".* Only the user's next prompt folds a turn's work. A reopened session draws each turn as it was: folded if the user had sent a prompt after it, and with its work standing if not. The same reversal applies wherever this brief says the fold comes on reopening.

**[B04] The rules graduate as a pure function.** The function in [F05] moves into `tugdeck/src/lib/`, reads a turn's real calls rather than a script, and brings its "no row moves, leaves or loses anything" test with it. Its kinds are read, check, edit, record and other, decided from the tool's name and the head of its command.

**[B05] The report figure is used wherever a row stands for a run.** Three places, each replacing something the mockup built by hand:

- A running check shows the running call's own live figure inside the Checks row.
- A finished Checks row draws each run as its report figure, with its verdict and its fold of reds, in place of the hand-built dots chart.
- A red made good says so in the report's own verdict words, so the row claims no more than the run reported.

Because runs are recorded and replayed ([F08]), a reopened turn draws the same figures. A check with no recorded run is a line and a count, never an invented figure.

**[B06] Charts stay where the thing drawn is not a run.** Turn time and the session head are `tugchart` figures. The Read and Changed rows are path lists.

**[B07] Two things ship as the mockup has them, for use to judge.** A lone call still becomes a row of one, and the troubled turn's small compression ([F05]) is left alone. Changing either before living on it would be a guess.

**[B08] The two mockups stay until the user has confirmed the real surfaces.** Deleting them is the user's call, after the arc.

---

## Open Questions {#open-questions}

- **What a red is matched to.** [F03]'s match was by description or command head. The real rule for "this later run is the same check" has to be chosen from what a call and its report carry, the run's label and suite being the likely key. It is settled by reading `report-store.ts`'s run identity against real turns.
- **What the answer instruction says, and where.** The wording that gets charts and diagrams drawn without drawing them everywhere is not written. It belongs in the plugin's prompt files, and `tugplug/AGENTS.md` is read before anything under `tugplug/` is.
- **What Find and copy read from a grouped row.** Find's index projects the text on screen ([F07]); whether a folded row's calls are found, and what a copied turn holds, was not designed in the mockups.

---

## Non-goals {#non-goals}

- **Making any of this the default.** The switches are how it is judged first.
- **Folding anything on its own.** Rejected in the Evolution mockup and by [F09].
- **Reordering a turn into a summary.** Rows keep the order things happened in.
- **A new figure system.** The report figure and `tugchart` are what there is ([B05], [B06]).
- **The earlier "future of transcripts" mockups.** The user had them deleted; nothing here revives them.

---

## Exit {#exit}

**An arc**, `grouped-transcript`. A shape for its steps:

1. The nine settings keys and their switches, off by default, with their stores.
2. The row model in `tugdeck/src/lib/`, with its test, and the classification of real calls.
3. The Read and Changed rows.
4. The Checks row on the report figure, running and finished.
5. Quiet lines for record-only calls.
6. Reds made good, once the matching rule is chosen.
7. The "Worked" fold on the next prompt and on reopening, and the turn's time.
8. The answer instruction, read by `tugcast`.
9. The session head.
10. App-tests for a running turn, a finished one and a reopened one, each with `@covers`, and Find and copy over a grouped row.

Step 2 comes before 3 to 7; the rest may land in any order.
