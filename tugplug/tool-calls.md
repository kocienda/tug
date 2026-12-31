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

A {{tool:run-commands}} block that runs a test suite draws the run as it goes — a count, a bar with a cell per unit, the reds as they land — and the block can only do that for a call it can read. Before the call runs, the line is read to find the test runner in it (a known or declared runner, which `tugtool report runners` lists — see *Every long call reports* below) and arrange for the run to report to its block. A line holding a here-document or a backtick cannot be read with certainty, and neither can a run typed inside a `$(…)`, so nothing there is touched and the run would sit silent for its whole length, however long that is — so a known or declared runner in such a place is refused outright, with the split that fixes it, and a line of that shape with no runner in it is left as typed. A `$(…)` anywhere else on the line is read past: `swift build $(cat build-flags)` reports like any other build.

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

What may share the run's call is what cannot hide it: a `cd` in front, environment assignments, a `$(…)` among its arguments, a redirection, a pipe into `tail`, a type check chained ahead of it. What may not is a here-document or a backtick anywhere in the line, a `$(…)` around the run itself, as in `out=$(cargo test)`, or a loop around it, which leaves it as typed and silent. Do the edit in one call, and run the tests in the next.

## Tail the screen, never the record

**A build or a test run runs in the foreground.** The one exception is a process that is **meant** to outlive the call — a dev server, a file watcher, a sampler that reads a running program — which has no verdict to wait for and belongs in the background by its nature.

**A wrapped run ends with its verdict line, and that is the contract a tail relies on.** Every run the hook wraps ends on a `[test]` line carrying its verdict — the count when green, the reds and a pointer at the record when red — and a build wrapped the same way ends on the same shape. So `2>&1 | tail -3` is always enough to read a run's answer, for a build as for a test suite, and anything the tail hid is in the record: `tugtool test last --failures` names the reds of each suite's latest run, and `tugtool test last --call <id> --failures` names every red recorded under one call when several runs went under it, as a verify's do. Tail the screen, never the record.

**A runner is never piped into `grep` or `head`.** A filter in front of a run's output guesses in advance which lines will matter, and a build or a suite is the one kind of command whose interesting lines cannot be guessed: a `grep` for `error` misses the panic, a `head` stops before the verdict, and either one takes the pipeline's exit status with it. The hook refuses a known or declared runner piped into `grep`, `egrep`, `fgrep` or `head` and shows the `tail -3` form; a `tail` is fine, and a `grep` after a `tail` is fine, because the verdict has already been kept. `make` is the one exception, because it runs servers and scripts as often as builds: it is never refused, and in front of a filter, in the background or behind a here-document it runs as typed and reports nothing. So a `make` that builds follows the same rules as any other build, though nothing will stop you.

**The sentence the rest rests on: never need to recover data after a long call.** Every way of reporting below, the foreground rule above, and the record behind `tugtool test last` exist so that a long call is written, before it runs, to put its result where a cheap read finds it — on the block as it runs, in its last three lines when it ends, and in the record when the tail was not enough. A call that leaves you searching its output for what happened was written wrong, and the fix is in how the next one is written, never in a second run to read what the first one lost.

## Every long call reports

Before a {{tool:run-commands}} call, apply one test: **could this run twenty seconds?** If it could, decide how it reports before writing it. Twenty seconds is the line past which a silent call is recorded as a gap, so the rule and the record agree.

A {{tool:run-commands}} block draws what its command reports as **rows**, one to each run: a dot, a name, a count in words and the time, with a bar that fills behind them until the run ends. After its name a row says what is in hand while it runs, and once it is over whatever its count and colour leave unsaid, such as why it stopped or where its failures are named. A press on a run that listed its items opens them beneath it, a row each, and every failure is a row of its own. The rows stay when the call ends, at the same height. The row is the same for every kind of work, in one of six shapes, and the verb you report with decides the shape.

**A known or declared runner needs nothing.** The hook reads the command before it runs and wraps a known or declared runner, so its block reports by itself; `tugtool report runners` lists what is known from where you stand. That covers the common test runners and the common builds: `cargo`, `swift build`, `xcodebuild`, `make`, `ninja`, `cmake --build`, `tsc` and `vite build`. A build draws the tool's own count of its steps where it prints one, and otherwise how much it has compiled so far. Its reds say what broke: a compiler error by its file and line, or the crate `cargo` could not build. `time`, `env`, `nice`, `caffeinate` and `tugtool file probe … --` in front of a runner are looked through to it. For anything else, ask what the reader will want to know, and take the first row that fits:

| The reader asks | Shape | Report with |
|---|---|---|
| Which of these named things passed? | items | `tugtool report unit`, or `tugtool test run` around a test runner |
| Which step is it on, of a few unlike ones? | stages | `tugtool report phase` |
| Where is it, in a loop inside a loop? | levels | `tugtool report level` |
| How much of how much is done? | amount | `tugtool report count` with `--total` |
| Has the thing it waits on happened yet? | wait | `tugtool report wait` |
| Is it moving, when nobody knows how much there is? | open | `tugtool report count` with no `--total` |

Two rules hold for all six:

- **Name what is counted.** Pass `--unit` with a singular noun, `file` or `page`, to every verb that takes one, and the block says `12/28 files`. A count with no unit can say only "items", and is still recorded as a gap.
- **A counter is data, never text.** Never write `12/28`, `run 3/3` or a percentage into a report's text. Give each number to the option that takes it, so the block can draw it. The text says what is in hand: a name, a path.

A run that says it is over can be drawn green, and one that never says so cannot, whatever its bar shows. One that says so takes its verdict at once, though the call goes on to other work. So end each run with the closing call its shape below gives, as soon as it is over. A wait is the exception: it ends itself.

### Items: named things, each with a result

A script that walks files, targets or suites reports each one with `tugtool report unit`, one line per move, and builds no JSON:

```bash
tugtool report unit plan checks --unit file --of a.sh b.sh c.sh
for f in a.sh b.sh c.sh; do
  tugtool report unit start checks "$f"
  if sh "$f"; then tugtool report unit done checks "$f" pass; else tugtool report unit done checks "$f" fail; fi
done
tugtool report unit finish checks
```

`plan` draws a cell for every item, `start` and `done` move one, and `finish` closes the run. `done` takes `pass`, `fail`, `error`, `skipped` or `stalled`, where `stalled` is an item stopped because it ran far past its time, which is a machine state rather than a test result. It also takes `--passed` and `--total` for the tests inside an item, and `--title` and `--message` for a red item's first failure. Every planned item is a cell of its own, repeats included: a name listed twice is two cells, the second drawn as `<name> #2`, and a loop that runs items in parallel names each one's cell with `--slot <n>`, its 0-based place in the plan.

A test runner the hook does not know is wrapped instead. `tugtool test run --suite <name> --unit <noun> --kind tap|junit|lines -- <command>` runs the command, passes its output through unchanged, follows its progress, and records the result so `tugtool test last --failures` can name the reds later. `tap` reads TAP on stdout; `junit` needs `--junit <path>`, the document the command writes, and records it at exit; `lines` reads one item per line with `--item <regex>`, whose `name` and `status` named groups say which item and how it went, `--total <regex>` with a `total` group for the count up front, and `--stream stdout|stderr` for where the lines are:

```bash
tugtool test run --suite checks --unit check --kind lines --item '^(?P<status>ok|FAIL) (?P<name>\S+)' -- ./run-checks
```

The status words a `lines` item may carry are listed by `tugtool test run --help`: `pass`, `ok` and `✓` read as a pass, `fail`, `not ok` and `✗` as a fail, `error` as an error, `skip`, `pending` and `todo` as skipped, among others. A line whose status is none of them is not an item.

### Stages: a fixed order of unlike steps

A build that fetches, compiles and links has three steps with nothing in common, so it names them once and says which one begins, counting from 0:

```bash
tugtool report phase build 0 fetch --of fetch compile link
./fetch-deps &&
  tugtool report phase build 1 compile && make &&
  tugtool report phase build 2 link && make link &&
  tugtool report phase build 3
```

The number of names, with no name after it, is the finish. The unit here is always the phase, so there is none to pass. Steps that are alike, such as nine files to convert, are items.

### Levels: a loop inside a loop

Each loop posts its own counter at the top of its body, the outer one first, and the block draws a row for each:

```bash
m=0
for movie in a.mov b.mov c.mov; do
  m=$((m+1))
  tugtool report level bench movie $m 3 "$movie"
  for r in 1 2 3 4 5; do
    tugtool report level bench run $r 5
    ./measure "$movie" || tugtool report level bench run $r 5 --failed
  done
done
tugtool report level bench --finished
```

The words after `level` are the run's label, what this counter counts, the one that begins now counting from 1, how many there are, and its name when it has one. The counter's own noun, `movie` or `run`, is its unit. `--failed` marks the one in hand as a red, and `--title` says why. A small grid whose every pairing has a result worth naming, such as three hosts by four protocols, says more as items, `mail/v6` one of them.

### Amount: how much of how much

Work that knows how many but has no result to give for each one reports the count:

```bash
tugtool report count --label import --unit row --done 1200 --total 8000 "customers.csv"
tugtool report count --label import --unit row --done 8000 --total 8000 --finished "customers.csv"
```

If some of them can fail, pass `--failures <n>` from the first report, at 0, so the bar shows results from the start. A file that grows in silence is a wait on its size, below.

### Wait: a condition nothing announces

`tugtool report wait --label <label> --until '<probe>' [--every <secs>] [--for <secs>]` runs the probe until it exits 0, and exits 1 at the deadline. The bar is the time spent of the time allowed, so give `--for` the longest you would really wait, and the line is the probe's last output (or `not yet · exit <n>` when it printed nothing):

```bash
tugtool report wait --label server --until 'curl -sf localhost:8080/health' --for 120
```

`--watch <path>` samples the size of a file or directory each round, such as a cache filling while a download prints nothing of its own: the block shows the bytes and the rate, and with `--expect <size>` (`8G`, `512MiB`) an amount and the time left. With `--until` the probe still ends the wait; without one, reaching `--expect` does.

### Open: work of unknown size

A crawl or a search that finds its work as it goes has no total, so leave `--total` out rather than guess at one. The block shows movement and how many so far:

```bash
n=0
while read -r page; do
  tugtool report count --label crawl --unit page --done $n "$page"
  ./fetch "$page"
  n=$((n+1))
done < queue.txt
tugtool report count --label crawl --unit page --done $n --finished "queue empty"
```

### Declaring a project's own runner

A project declares a runner in `.tugtool/config.toml`, keyed on the command's leading words, and from then on the command reports with nothing added to it:

```toml
[[tugtool.report.runner]]
match = "make check"
kind = "lines"
unit = "check"
item = '^(?P<status>PASS|FAIL): (?P<name>\S+)'

[[tugtool.report.runner]]
match = "scripts/run-suites"
unit = "file"
```

A row with a `kind` is wrapped in `tugtool test run`. A row with only a `unit` names a command that reports for itself, with any of the verbs above, and the hook records the call's id, changing nothing in the command, so its reports reach the right block.

A row with a `kind` may also say `cores = <n>`, the number of cores the command uses at its widest. `tugtool test run` is the one place that asks how much of the machine a run may use: when `burse` is on the `PATH` it asks before it starts a known runner or a row with `cores`, and tells the command what it was told, as its jobs or as `BURSE_CORES`. With no `burse` the command runs exactly as written. A row with no `cores` is asked nothing, and a row with only a `unit` never takes one, because a command that reports for itself asks for itself. `tugtool test run --cores <n>` says the same for a command wrapped by hand, and `tugtool report runners` shows how each runner is asked. Never write `burse run` in front of a runner yourself: the wrapper would ask a second time.

A command that runs another command after a `--`, such as a job queue or a lock, is declared as a wrapper, and the runner behind it then reports as it would on its own:

```toml
[[tugtool.report.wrapper]]
match = "scripts/with-lock"
```

`scripts/with-lock --wait -- swift build` is now read as `swift build`. The `match` is the words before the wrapper's own options, without the `--`.

**What to adopt next is on record.** `tugtool report gaps` ranks the command heads that ran twenty seconds or more and reported nothing, by count and by total time. The head at the top is where the next declared runner or the next report pays for itself. A quick command that once hung is listed apart, under stalled calls, since it wants a look rather than a report; and a head marked *declared, still silent* is a runner the hook knows that ran dark all the same — behind a heredoc, in a loop, as a `make` left as typed, or by a row that does not report.
