<!-- tug-brief: a8e6f695 -->
# One progress figure, and a transcript that never shrinks by itself

**Purpose:** Progress is drawn in several unrelated ways, sometimes as monospace `N/M`, and running blocks show content that is taken away when the call ends. Every kind of progress should be drawn as one figure, the same on Claude Code and Codex, and a block should get shorter only when the user presses something.

---

## Purpose {#purpose}

The user values the report interface: a model showing clear, consistent progress on work that is long or has many parts. Two things spoil it.

The first is inconsistency, now across two engines: "It's a bug if we fall back to using monospace N over M depictions for long-running processes or processes that have a lot of components in them." The goal is one set of shapes, and one description of them that both engines follow.

The second is motion nobody asked for: "We have an unfortunate tendency to put content into the transcript and then remove it, mostly by collapsing a block that was previously open. And then, we do so in an animated fashion, which make the whole transcript look crappy and out of control. I want to resolve this now once and for all."

---

## Evidence {#evidence}

**[F01] A report without a unit falls to a monospace line and is not kept.** `formatReportLine` in `tugdeck/src/lib/report-store.ts` writes `label · 12/240 · text`, and once the call returns `bash-tool-block.tsx` keeps a band only for a run that named a unit. **(verified)**

**[F02] The shared instructions teach that fallback.** Rung 4 of `tugplug/tool-calls.md` gives `tugtool report count` without `--unit`, although the verb has the option and its help says a report naming its unit is drawn as a panel. **(verified)**

**[F03] Counters inside counters have no shape.** A recorded run wrote `default · 13/28 · h1 · serial · base · run 3/3 · 2277/4032 worker triplets` into its text, because no verb expresses a loop inside a loop. Existing nesting is a run under another run's unit, which is a different thing. **(verified)**

**[F04] Codex has the same instructions as Claude, but recently.** Codex sessions have received the shared prompt files since `650539923`, the commit that runs Tug's skills and arcs on Codex (2026-12-22). In a copy of the release instance's ledger, 51 calls from 2 Codex sessions had settled reports, against 19,793 calls from 1,467 Claude sessions. The gap is mostly age and is not evidence that Codex ignores the instructions. **(verified, the counts; the reading of them is inference)**

**[F05] Raw output is the main thing taken away.** `ToolLiveOutput` shows up to 12 lines of a running call's output and unmounts when the result arrives, in `bash-tool-block.tsx` and `default-tool-block.tsx`. Only Codex sends the stream (`tool_output_delta`), so only its blocks do this. **(verified)**

**[F06] Other live-only content goes the same way.** The unit-less report line of [F01], and the download bar of a background job (`BashJobProgress`), are dropped when the call or job ends. **(verified, by reading)**

**[F07] The settled report panel is not the culprit.** `ReportStrips` was built to stand as tall as the running panel. In the spike the test call lost 224 px on ending and a call with raw output alone lost 228 px, so the loss was the output and not the panel. An earlier answer in this conversation said the panel is swapped for a shorter version; that was wrong for this case. **(verified)**

**[F08] The tween softens a removal and is itself the motion objected to.** `BlockHeightCrossing` animates any shrink over 180 ms when its key changes, and `bash-tool-block.tsx` keys it on the call ending. When no run named a unit the box itself unmounts, so that loss is a cut. `report-panel.tsx` also uses it for folds the user presses. **(verified)**

**[F09] The rules hold in the spike.** "Settling" in `tugdeck/src/spikes/spike-progress-reports.tsx` plays one turn of three calls both ways. Measured in headless WebKit, today's drawing gave back 709 px with no press and the ruled one gave back none, including with output opened mid-run and left open through the end. All eight figures kept one height across running, passed, failed and stopped. It has not been measured in Tug.app. **(verified, in headless WebKit)**

**[F10] Three other places change height and have not been measured.** The answered question form becomes a short record, held by a reserved height that `session-card-transcript-foot-reservation` releases when content overtakes it or the turn ends. The user's own quiet command shows a "might be stuck" question that the next output takes down (`shell-live-band.tsx`). A queued message leaves the foot for its seat when it is taken in. Each was read in the code, not reproduced.

**[F11] A Claude block has no lines to count until its result.** Claude sends no output stream, so a header count can climb live only on Codex. **(verified)**

---

## Decisions {#decisions}

**[B01] Only the user's press makes a transcript block shorter.** A call, job, report or turn ending never does. This is the rule the rest serve, and it applies to every block, not only Bash.

**[B02] A running block shows only what it will keep.** Its figure is mounted once, stays through the end, and is the same height running and ended. Content that will not be kept is not drawn. `BlockChrome`'s `liveBand`, a slot for content that exists only while a call runs, is replaced by a slot for the lasting figure, so a new block has nowhere to put temporary content. This removes the cause where a softer animation would only hide it.

**[B03] Raw output starts folded on both engines.** The block opens to it on a press, and a block the user opened stays open, in a box of one height, when the call ends. The user settled this and gave the reason: "Codex and Claude blocks must behave the same." The header carries the line count. It climbs live where the engine sends lines and appears with the result where it does not ([F11]); it is a word in a header row, so neither changes a height.

**[B04] Ending changes colour and words in place.** The dot turns, the track takes its verdict and the last line says how it went. Anything late, such as a failure, is added at the foot.

**[B05] Height animates only to answer a press.** The crossing on a call's end is removed. The folds in `report-panel.tsx` keep theirs, since a press causes them.

**[B06] Every kind of progress is one figure with six shapes.** The parts are the same each time: a dot, a name, a count in words, the time, one track of one height, and one line for what is in hand or how it ended.

| Shape | For | Track |
|---|---|---|
| Items | named things, each with a result | a cell each, a band past the cell limit |
| Stages | a fixed order of unlike steps | segments as wide as their expected time |
| Amount | how much of how much, a count or bytes | a filling bar |
| Levels | loops inside loops | a track per counter, outermost first |
| Wait | a condition nothing announces | time spent of the time allowed |
| Open | work of unknown size | a moving bar, and how many so far |

A count is written in words, "12 of 28 files", and never as monospace `N/M`. Blue is work in hand; green and red are verdicts only. A wait is never drawn as a tally of passes.

**[B07] The full-width track is the transcript's form and the one-line form is for everything smaller.** Sidebars, nested runs and folded lists use the line. The dial is dropped, because it cannot show which item failed. The user was told these would be the choices unless they objected, and asked for the brief.

**[B08] A figure holds one line for work in hand, and the detail is a press away.** With several items in flight the line names one and says how many more. Stages show their names on the track and that line, not as rows. The full list of results, wall times and nested runs stays available behind the existing folds, so nothing the panel records today is lost. This reverses `briefs/report-single-use-brief.md` [B11], which kept the in-flight rows, and narrows its [B08]: a nested run still stays beneath its parent after it lands, as a line figure that opens. The invariants of that brief's [B01], and its rule that only a finished, fully landed run is green, stand unchanged.

**[B09] Every report gets a figure and is kept, whether or not it names a unit.** A report with no unit draws as an amount or an open figure with a plain noun. A download read from a job's output becomes an amount in bytes and stays after the job ends. This makes the monospace line unreachable rather than discouraged.

**[B10] Nested counters get a verb.** `tugtool report level <label> <level> <n> <total> <name>` posts one counter, as the spike sketches it. The exact spelling may change when it is built; what is decided is that a model posts each counter as data and never writes counters into a sentence.

**[B11] One description serves both engines.** The shapes and their verbs are described once, in `tugplug/tool-calls.md`, by which question the reader has, with a unit in every example. What is true of one engine's tools alone stays under `tugplug/engines/<engine>/`.

**[B12] The rule is a law with a test behind it.** [B01] goes into `tuglaws/tuglaws.md`. A fast-layer test replays recorded Claude and Codex turns and fails when a block loses live-only content or its lasting figure changes shape at the end. Real heights need a real layout, so one app-test measures that no block gets shorter through a turn with no press.

---

## Open Questions {#open-questions}

Both are settled, from heights measured in Tug.app in a 620 px card.

- **Where does the "might be stuck" question go?** It holds its row. When the command prints or ends by itself the row says so and its buttons go; only Terminate or Keep Waiting takes it away. The user's own command keeps its reading too, which then says how long it ran and how much it printed: the block used to lose 62 px when output resumed.
- **What is the right rule for the answered question form and the queued message?** The form gives way to its record on the press that answers it, and no height is reserved: 303 px of blank space used to be held until the turn ended. A question that ends with no press keeps its form, unusable, with the record under it. The queued message already takes its seat in the frame it leaves the foot, so nothing about it changed.
- **A commit's header**, found later: it lost 38 px when a command of several lines became a one-line receipt. The header keeps the command, and the receipt line is added at the block's foot.

---

## Non-goals {#non-goals}

- **A gentler or slower collapse.** The motion is the complaint. Rejected in favour of having nothing to collapse.
- **A 12-line output box that stays after every call.** It would never jump, but it makes the transcript much longer. The user took the folded form.
- **Reserving blank space where content used to be.** It hides the fault and leaves holes in the record.
- **Removing the spike.** It stays until the user confirms the product's version.
- **Moving the project's instructions to a file both engines read.** That is separate work with a prompt of its own.

---

## Exit {#exit}

One arc. Its steps, in an order that keeps the transcript whole at each one:

1. Build the figure as a library component: the six shapes, the track and line forms, one height per shape in every outcome.
2. Give `BlockChrome` the lasting slot, move Bash and the default tool block onto it, fold raw output on both engines, and remove the crossing on a call's end.
3. Draw every report through the figure, including unit-less counts, waits, downloads and nested runs, and keep each one across the call's end and a reload.
4. Add the levels verb and its wire shape.
5. Measure the three places in [F10] and settle the open questions.
6. Write the law, the replay test and the app-test.
7. Rewrite the shared instructions, and check that a session of each engine draws the right shapes from them.
