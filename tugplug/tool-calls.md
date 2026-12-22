# What a tool call reports

Every tool call is rendered as a block the user reads, and for a shell command the **exit status is the only thing the block has to go on**. Non-zero paints it red. The card cannot know what you meant by the command, so the meaning has to be in the command itself.

**Never write a call whose expected answer is a non-zero exit.** The usual shape is a probe chained onto a real query with `&&`:

```bash
tugtool brief dir --json && ls briefs/some-name.md   # red when the name is free — which was the good news
```

The `ls` failing *is* the answer being sought. Because it is last in the chain its status becomes the whole call's, so the block goes red over a call that did exactly what it set out to do.

Write the probe so its verdict cannot become the call's:

```bash
test -e briefs/some-name.md && echo TAKEN || echo FREE
ls briefs/some-name.md 2>/dev/null || true
tugtool brief dir --json; ls briefs/some-name.md     # `;` sequences; `&&` declares a dependency
```

Better still, do not ask twice. When a command already carries the answer — `tugtool brief dir --json` reports `exists` — read it from the result you already have rather than bolting a second check onto it.

Reserve `&&` for a genuine dependency, where the second command is pointless if the first failed. That is the case where red is true.

The reason is not tidiness. A red block that turns out to mean nothing teaches the reader to skim past red, and the next one will be real.

## A test run is a call of its own

A {{tool:run-commands}} block that runs a test suite draws the run as it goes — a count, a progress bar, a row per unit, the reds as they land — and the block can only do that for a call it can read. Before the call runs, the line is read to find the test runner in it (a known or declared runner, which `tugtool report runners` lists — see the four rungs below) and arrange for the run to report to its block. A line holding a here-document, a `$(…)` or a backtick cannot be read with certainty, so nothing in it is touched, and a run inside it would sit silent for its whole length, however long that is — so a known or declared runner on such a line is refused outright, with the split that fixes it, and a line of that shape with no runner in it is left as typed.

So **give a test run its own {{tool:run-commands}} call**:

```bash
tugtool file edit <<'EOF'      # one call: the edit
…
EOF
```

```bash
cd web && bun test src/lib 2>&1 | tail -20      # the next call: the run
```

Not this, which runs the same tests and shows none of it:

```bash
tugtool file edit <<'EOF'
…
EOF
cd web && bun test src/lib 2>&1 | tail -20
```

What may share the run's call is what cannot hide it: a `cd` in front, environment assignments, a redirection, a pipe into a filter, a type check chained ahead of it. What may not is a here-document, a `$(…)` or a backtick anywhere in the line — an edit program, a captured variable, a `for f in $(…)` loop. Do the edit, take the reading, build the list in one call, and run the tests in the next.

## Tail the screen, never the record

**A build or a test run runs in the foreground.** Never send one to the background to read its result later: a backgrounded run reports to no block, its verdict arrives as a notification with nothing to attach to, and the record it should have written is the one thing left to go looking for. The time a long run needs is given as the call's `timeout`, not bought by backgrounding it — and a known or declared runner needs none supplied, because the hook reads the suite's recorded median and sets the timeout itself, only ever raising what the call asked for. A known or declared runner written with `run_in_background` is refused, and the refusal names the foreground `timeout` to pass instead. The one exception is a process that is **meant** to outlive the call — a dev server, a file watcher, a sampler that reads a running program — which has no verdict to wait for and belongs in the background by its nature.

**A call that runs past the harness's ceiling is moved, not killed, and the move makes it a job.** When a foreground {{tool:run-commands}} call outlives its `timeout`, Claude Code moves it to the background instead of ending it: the call returns at once with the output so far and a sentence naming the task it became and the file its output is written to, and the command keeps running. Tug reads that sentence on both sides of the wire, so a moved call is a job from that moment: it is listed in JOBS under the task's id, its block keeps the live reading a running call has — the in-flight dot, the latest report on its band — until the job ends, and the gaps record measures the run's true length, from the call's open to the job's end, rather than the minutes the harness waited before moving it. So the move never explains a dark card: a call that drew nothing for ten minutes before it was moved draws nothing after it either, and the fix is the one the ladder below gives — a call that could run past the ceiling is written to report before it is launched. The move changes nothing about that obligation; what it adds is the notification that arrives when the command ends, which is where the verdict of a moved call is read.

**A background command that downloads is its own progress surface.** While a background job runs, Tug follows the file its output is written to, and any file the command redirects to, reading only the tail as it grows; a tqdm bar (what `huggingface_hub`, `transformers` and most Python downloaders print) or curl's progress meter there is drawn on the job's block as a bar and a line: the file, how much of how much, the rate and the time left. So start a download without silencing its progress. A redirect to a log is fine, because the log is followed too; `-q`, `--quiet`, curl's `-s`, `HF_HUB_DISABLE_PROGRESS_BARS=1` and anything else that turns the bar off are not, because they leave the block dark for the whole download. Never set up a health check, a polling loop or a `report wait` on a server's port to stand in for the download's progress: it says nothing about how far the download has got, and the bar already does. A wait for readiness *after* the download, such as a server that must come up once the model is on disk, is still the right wait. When a download prints no progress of its own at all, `tugtool report wait --label <label> --watch <path> --expect <size>` is the fallback: it samples the size of the file or directory the download fills, such as a model cache, and draws bytes, the rate, a bar and the time left; without `--until`, reaching `--expect` ends it.

**A wrapped run ends with its verdict line, and that is the contract a tail relies on.** Every run the hook wraps ends on a `[test]` line carrying its verdict — the count when green, the reds and a pointer at the record when red — and a build wrapped the same way ends on the same shape. So `2>&1 | tail -3` is always enough to read a run's answer, for a build as for a test suite, and anything the tail hid is in the record: `tugtool test last --failures` names the reds of each suite's latest run, and `tugtool test last --call <id> --failures` names every red recorded under one call when several runs went under it, as a verify's do. Tail the screen, never the record.

**A runner is never piped into `grep` or `head`.** A filter in front of a run's output guesses in advance which lines will matter, and a build or a suite is the one kind of command whose interesting lines cannot be guessed: a `grep` for `error` misses the panic, a `head` stops before the verdict, and either one takes the pipeline's exit status with it. The hook refuses a known or declared runner piped into `grep`, `egrep`, `fgrep` or `head` and shows the `tail -3` form; a `tail` is fine, and a `grep` after a `tail` is fine, because the verdict has already been kept.

**The sentence the rest rests on: never need to recover data after a long call.** Every rung of the ladder below, the foreground rule above, and the record behind `tugtool test last` exist so that a long call is written, before it runs, to put its result where a cheap read finds it — on the block as it runs, in its last three lines when it ends, and in the record when the tail was not enough. A call that leaves you searching its output for what happened was written wrong, and the fix is in how the next one is written, never in a second run to read what the first one lost.

## Every long call reports

Before a {{tool:run-commands}} call, apply one test: **could this run twenty seconds?** If it could, decide which rung below it is on before writing it. Twenty seconds is the line past which a silent call is recorded as a gap, so the rule and the record agree.

A {{tool:run-commands}} block that knows how far its command has got draws a report panel: a count, a bar, a row per unit, the reds as they land. There are four ways for a command to report, from no work at all to a single line — the report ladder. Take the first one that fits.

**1. A known or declared runner needs nothing.** The hook reads the command before it runs and wraps a known or declared runner, so its block reports by itself; `tugtool report runners` lists what is known from where you stand. A project declares its own runner in `.tugtool/config.toml`, keyed on the command's leading words:

```toml
[[tugtool.report.runner]]
match = "make check"
kind = "lines"
item = '^(?P<status>PASS|FAIL): (?P<name>\S+)'

[[tugtool.report.runner]]
match = "scripts/run-suites"
unit = "file"
```

A row with a `kind` is wrapped in `tugtool test run` (rung 3 below); a row with only a `unit` names a command that reports for itself (rung 2), and the hook records the call's id, changing nothing in the command, so its reports reach the right block.

**2. A loop over items reports each one.** A script that walks files, targets or suites says so with `tugtool report unit`, one line per move, and builds no JSON:

```bash
tugtool report unit plan checks --unit file --of a.sh b.sh c.sh
for f in a.sh b.sh c.sh; do
  tugtool report unit start checks "$f"
  if sh "$f"; then tugtool report unit done checks "$f" pass; else tugtool report unit done checks "$f" fail; fi
done
tugtool report unit finish checks
```

`plan` draws every item as pending, `start` and `done` move one, and `finish` closes the run — a run that never calls `finish` is not drawn green, whatever its cells show. `done` takes `--passed`/`--total` for the tests inside an item, and `--title`/`--message` for a red item's first failure. Every planned item is a cell of its own, repeats included: a name listed twice is two cells, the second drawn as `<name> #2`, and a loop that runs items in parallel names each one's cell with `--slot <n>`, its 0-based place in the plan.

**3. An unknown runner is wrapped.** `tugtool test run --suite <name> --kind tap|junit|lines -- <command>` runs the command, passes its output through unchanged, follows its progress, and records the result so `tugtool test last --failures` can name the reds later. `tap` reads TAP on stdout; `junit` needs `--junit <path>`, the document the command writes, and records it at exit; `lines` reads one item per line with `--item <regex>`, whose `name` and `status` named groups say which item and how it went, `--total <regex>` with a `total` group for the count up front, and `--stream stdout|stderr` for where the lines are:

```bash
tugtool test run --suite checks --kind lines --item '^(?P<status>ok|FAIL) (?P<name>\S+)' -- ./run-checks
```

The status words a `lines` item may carry are listed by `tugtool test run --help`: `pass`, `ok` and `✓` read as a pass, `fail`, `not ok` and `✗` as a fail, `error` as an error, `skip`, `pending` and `todo` as skipped, among others. A line whose status is none of them is not an item.

**4. A command that only knows a count reports the count.** `tugtool report count --label <label> --done <n> --total <t> "<text>"` sets the bar and the line, `--failures <n>` keeps the reds counted, and `--finished` on the last report says the run is over — a run that never says so is not drawn green, whatever its count shows. A wait has no count at all: `tugtool report wait --label <label> --until '<probe>' [--every <secs>] [--for <secs>]` runs the probe until it exits 0, shows how long it has waited and the probe's last line (or `not yet · exit <n>` when the probe printed nothing), and exits 1 at the deadline. A wait is drawn as a wait, never as a tally of passes. `--watch <path>` adds the size of a file or directory to each round, such as a model cache filling while a download prints nothing of its own: the block shows the bytes and the rate, and with `--expect <size>` (`8G`, `512MiB`) a bar and the time left. With `--until` the probe still ends the wait; without one, reaching `--expect` does.

Every row the panel draws carries a `status`, one of `pending running pass fail error stalled skipped`, and beside it the item's `name`, its 0-based `index`, and as known its `passed` and `total` tests, its `secs`, a `median` it is expected to take, a `title` and `message` for its first failure, and a `history` line. `stalled` is an item stopped because it ran far past its time, which is a machine state rather than a test result.

**What to adopt next is on record.** `tugtool report gaps` ranks the command heads that ran twenty seconds or more and reported nothing, by count and by total time. The head at the top is where the next declared runner or the next `report unit` loop pays for itself. A quick command that once hung is listed apart, under stalled calls, since it wants a look rather than a report; and a head marked *declared, still silent* is a runner the hook knows that ran dark all the same — behind a heredoc, or by a row that does not report.