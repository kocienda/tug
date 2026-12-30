# `tests/app-test/`

Procedural reference for test authors working in `tests/app-test/`.

For the harness **architecture** — what it is, the trusted-event problem, lifecycle model, fidelity envelope, native-gesture rationale, accessibility-grant relationship, smoke vs. scenario classification — see [`tuglaws/app-test-harness.md`](../../tuglaws/app-test-harness.md). This README covers the procedural test-author workflow only.

**Related docs:**

- [`tuglaws/app-test-harness.md`](../../tuglaws/app-test-harness.md) —
  harness architecture reference. Read first if anything in this README
  feels under-explained.
- [`tuglaws/code-signing-mac.md`](../../tuglaws/code-signing-mac.md) —
  the Apple Developer ID signing pipeline that keeps the macOS
  Accessibility grant stable across rebuilds. Read this when AX is
  broken.
- The in-app bridge design record, decisions [D01]–[D14] — design
  rationale, and transport / boot choreography.
- The harness-extensions design record — Phase A native-event family
  (CGEvent-backed gestures, keyboard, app-lifecycle), tugcode
  subprocess control.
- The app-test cleanup design record — the 2026-04-27 cleanup that
  produced the current naming.

## Running

```bash
# 1. One-time per machine: verify the Developer ID Application cert
#    is installed (via Xcode → Settings → Accounts → Manage Certificates).
just setup-dev-signing

# 2. Build (and re-sign) Tug.app + Rust binaries + tugdeck dist.
#    Re-run only when Swift / Rust sources change.
just build-app

# 3. Run the tests that cover what you changed. This is the everyday command.
just app-test-changed

# The ~20-test core tier — one test per load-bearing surface:
just app-test

# Run a single file:
just app-test at0001-tab-switch-fc.test.ts
just app-test harness-smoke/smoke.test.ts

# Run a list of specific files in order:
just app-test harness-smoke/smoke.test.ts at0003-pane-activation.test.ts

# Every test file. Slow — one Tug.app launch per file.
just app-test-all
```

### Choosing what to run

Running everything is almost never the right move: each file launches its own `Tug.app` subprocess, and the whole suite is serialized behind a machine-wide gate. Selection is derived, not guessed — every test declares the source it exercises in its header docblock:

```ts
/**
 * at0241-jots-editor.test.ts — ...prose...
 *
 * @covers tugdeck/src/components/jots/
 * @covers tugdeck/src/components/cards/cards-store/
 */
```

A `@covers` value is a repo-relative path (a trailing `/` means the whole subtree) or a glob. `just app-test-changed` reads the changed files out of `git status`, resolves them through those declarations, prints which changed file pulled in each test, and runs that set — up to twenty. Prefer **generous** globs — a directory over a single file — so a rename inside the subsystem doesn't silently drop coverage.

A file split to fit the 20 s file budget keeps every `@covers` line on every piece that exercises it, and the pieces declare one family — `* @family at0330-eviction` — which the twenty-place cut and the fan-out lint count once. Every piece's name starts with `<family>-`, and a family has at least two members; `just app-test-covers-check` enforces both.

When the declarations name more than twenty tests, `just app-test-changed` runs the **top twenty** by relevance and prints the rest below the line. The ranking resolves each changed hunk to the function it falls inside and puts first the tests that reach those functions, then the ones declaring more of the changed files, then the ones already red, then the cheapest. Every candidate prints on stderr with its rank and why, in and out alike; `just app-test-select` shows the whole ranking. Twenty is a hard limit — there is no flag to raise it.

#### Reading the reach map

"Reaches" is best answered by what a test actually executed. `just app-test-reach` runs every test on a deck built with `TUG_APPTEST_REACH=1`, where every named function marks itself when it runs, and records each passing file's map — per module, the named functions it ran out of how many there are — in the results ledger. The instrumented deck costs frames, so ordinary runs never record and the frame-sensitive tests may go red under it; it is a sweep you start on purpose, not part of the everyday loop. Once a test has a map, the ranking reads it first: a changed function the map hit is `measured`, one the map's tree had and the test never ran is `negative` and sorts below every test without evidence, and one the map predates falls back to the test's text. `just app-test-reach-report [files…]` (`bun scripts/select-tests.ts --reach`) prints, per test, `hit/n` for each module its `@covers` names, a subtree aggregating its modules, and closes with the tests that execute at least 80 percent of what they cover. A low share is a test declaring far more than it drives — a reason to read it, never to delete a declaration unread.

| Command | What it runs |
|---|---|
| `just app-test-changed [paths…]` | The tests whose `@covers` match your working diff (or the given paths) |
| `just app-test-select [paths…]` | Same selection, printed but not run |
| `just app-test` | The ~20-test core tier (defined in the `app-test` recipe) |
| `just app-test <files…>` | Exactly the named files |
| `just app-test-all` | Every test file |
| `just app-test-reach` | Every test file, on a deck instrumented to record what each test executes |
| `just app-test-reach-report [files…]` | Each test's executed share of what it covers, from the recorded maps |
| `just app-test-covers-check` | Lint: every test declares `@covers`, and every path resolves |
| `just app-test-foreground-check` | Lint: `@foreground` matches which tests actually take the screen |

A few paths `@covers` cannot scope, because they run before any test's first assertion: `tests/app-test/_harness/`, `tugapp/Sources/TestHarness/`, `tugdeck/src/main.tsx`, `tugdeck/index.html`. The selector prints a **CORE TIER ADVISED** advisory when it sees one changed, and the answer is `just app-test` — the ~20-file core tier, which is what "did I break everything?" actually asks. The list is deliberately tiny: ordinary components, however widely used, are covered by name and do not trip it.

A plan step's hand-named checkpoint list misses tests that `@covers` would have found. Take the union with `just app-test-select` whenever a step touches a file with wide reach (`cards-card.css`, `session-card.tsx`, a shared primitive, a theme token file). Among the candidates the cap cuts, read for tests that *enumerate* something the change adds to (a focus-order census, a stop count, a Tab-count loop). Those are the assertions a new always-live control breaks: `at0312` and `at0339` both landed red on `main` that way.

Do **not** run `just app-test-all` on your own initiative. Run the full corpus only when:

- the user explicitly asks for it, or
- you changed something that runs before any test's first assertion (`tests/app-test/_harness/`, `tugapp/Sources/TestHarness/`, `tugdeck/src/main.tsx`, `tugdeck/index.html`) — no `@covers` line can scope those, so `app-test-changed` prints a **CORE TIER ADVISED** advisory. The answer to that advisory is the ~20-file core tier (`just app-test`), not the full corpus. Run it and move on; it is not a question for the user.

### One run per step, and know its cost

The general rule rides the implement skill (`tugplug/skills/arc-implement/SKILL.md`): a checkpoint is a verdict, not a probe, so the slow layer runs once, after the step's last edit, and never as the loop you iterate in. What is true of this checkout alone:

- **Costs.** `just app-test-build` is a full `build-app` (~2 min). A per-gesture settle file (`at0696`–`at0706`) is one resume-and-settle, tens of seconds; a 20-file derived selection is 4–6 min. `tugtool apptest history <file>` carries the last recorded time, so say the number before you launch.
- **The gate.** App-test invocations serialize machine-wide behind `tugtool host gate --name apptest`. Two arcs implementing at once each wait on the other's run, and the "batch contention" that sends a session back to re-run files alone is usually the neighbour's `build-app` and cargo build. A waiting invocation prints who holds the gate; read that line before deciding anything is flaky.
- **Known reds leave the batch.** If the history shows a file red at the base and the step does not claim to fix it, run the rest and name it in the report. Carrying a known-red file into a 20-file batch spends its whole wall time on a verdict you already have.
- **Core tier once per arc.** The CORE TIER ADVISED advisory fires on any touch under `_harness/`. Answer it on the first step that changes a harness file's existing behaviour; a step that only adds a matcher nobody imports yet does not re-run it.
- **A file past its budget is stopped by the recipe.** Each file runs under a per-file budget, `TUG_APPTEST_FILE_BUDGET_SECS` (20 s unless set), enforced by `tests/app-test/scripts/run-capped.sh`; a file still running at it is stopped and recorded as `OVERTIME`, a red whose failure says where it was, and a green file that ran past the budget is `OVERTIME` too. The median of a file's recent recorded wall times (`tests/app-test/scripts/wedge-cap.ts`) is still read, for the report panel's time-left projection. The ledger skips a `STALLED` row (the old `WEDGED`) as neither a red nor a duration; the recipe writes one for each file that did not pass in a run it stopped because its GPU canary failed. When the GPU evidence makes the machine suspect, the run holds, tests it with a canary, repairs what it can and stops only if the canary still fails: [a suspected GPU stall](#a-suspected-gpu-stall-is-tested-and-only-a-failed-canary-stops-the-run). A run whose files all go `OVERTIME` far past their medians is a wedged machine, not a set of results: relaunch rather than debug the files. The 2026-10-05 core-tier run that took 91 minutes had three 5–7 s files at 17–19 min each, and this is what ends that shape.

### What earns a file its place

Every app-test that does not guard something Tug is for is a tax on every later change. So:

- **Generic input-control behaviour is not Tug's subject.** Focus rings on buttons, list cursors, cut and paste in a textarea: no app-test for these.
- **Two files doing the same work become one**, and a file whose premise the app no longer has is deleted, not repaired.
- **A motion reading needs a card, not a conversation.** Never seed dozens of transcript turns so that a settle has something to carry.
- **A run of many minutes is never a way to take a measurement.** If a reading can only be had that way, say so to the user instead of launching it.

### Three tiers: background, `@visible`, `@foreground`

App-tests run in the **background**. The app launches as an accessory, keyboard events go to its process and mouse events through `NSApp.sendEvent` into its window, and you keep working while a run happens around you. The app believes itself active and its harness window is really key — `TugApplication` in `tugapp/Sources/main.swift`, under `AppDelegate.harnessPidMode`, answers `isActive` true and returns the window from `keyWindow` once `makeKey()` has made it so — and from there AppKit's own path runs: `-[NSApplication sendEvent:]` offers every ⌘ chord to the key window's views before the main menu, a nil-target Edit action resolves through `targetForAction`'s chain walk, and WebKit reports `document.hasFocus()` and paints the caret. Nothing is activated, so your keyboard and your frontmost app stay yours; `harness-smoke/smoke-native-key-window.test.ts` pins both every run, and `harness-smoke/smoke-native-session-tap.test.ts` posts a Shift to the session tap to prove the app never hears it. A test of a chord, a menu command, the pasteboard, responder promotion or focus runs here and asserts the effect in the page that should have received it. The one hop a background run does not simulate is WindowServer choosing the destination process — `postToPid` chooses it instead of frontmost — and a posted event enters `sendEvent` as the same `NSEvent` either way, which no in-process code can distinguish.

A reading of frames, paint or motion needs a window WebKit will render, and WebKit suspends `requestAnimationFrame` in a window it considers occluded. A background launch turns the web views' occlusion detection off, so the window renders where it sits. Those that declare `@visible` launch `visible: true`, which changes the launch only on a WebKit without that switch: the window is ordered front at normal level without activating. You keep keyboard, cursor and key window; nothing is taken.

A minority cannot work either way: a test whose keys must reach a second process that only WindowServer delivers to (the host's open panel, `body-grounding/row-12-composer-session-panel.test.ts`), and a real drag, which moves the user's cursor (`body-grounding/row-27-drop-into-body.test.ts`). Those launch with `foreground: true`, which puts the app back in the activating event mode — and they really do take the screen out from under you. Each one declares itself with `@foreground` and a reason on its own docblock line, beside `@covers`:

```ts
/**
 * row-12-composer-session-panel.test.ts — …
 *
 * @foreground activation
 * @covers tugdeck/src/components/tugways/cards/insert-picked-file.ts
 */
```

The reason is one word, `activation`: the test's events reach nothing but the really active app. A bare tag or a reason outside the list fails the check below, and a file is never both `@visible` and `@foreground`. The app's own lifecycle is not a reason: in a background launch `simulateAppResign` / `BecomeActive` / `Hide` / `Unhide` move the app's believed activation in-process — the window really resigns and retakes key, AppKit's notifications post in AppKit's order, and a click with `activateFirst: false` is the activating one, asked about in `acceptsFirstMouse` — and nothing on your screen moves.

When a run contains any of them, `just app-test` raises the question in the Session card straight away — and then **gets on with the background tests while you decide.** The screen-takers are ordered last, so by the time the answer matters it is usually already in. Nothing that needed no permission ever waits on something that did. Declining skips them; the background run happened either way, and every skipped file shows as a `SKIP` row in the summary.

**The question counts down and then runs them.** It is a chance to intervene, not a request for permission: the dialog shows thirty seconds ticking (`TUG_APPTEST_COUNTDOWN` overrides the duration), commits whatever option is selected when it reaches zero, and re-arms the count each time you move the selection so you are never timed out mid-decision. Escape says no immediately. Nobody at the keyboard means nobody to disturb — the run should proceed, not sit parked in a dialog until you come back to it.

`TUG_APPTEST_ASSUME=all|background|cancel` answers ahead of time; scripted and non-interactive runs should set it. With no Tug instance to ask, a run proceeds after naming the tests that will take the screen — blocking a terminal-only run that could never have shown a dialog is worse than an unannounced one you started by hand.

`just app-test-foreground-check` holds the declaration honest in both directions, and for the reason. A foreground launch with no tag would seize the screen unannounced, which is the real harm; a tag with no such launch would prompt about a test that was never disruptive. It is part of `just lint`, so a new screen-taker cannot land unannounced.

The check reads the launch option statically, so anything that is not literally `foreground: false` counts as a screen-taker. A computed flag (`foreground: SOAK_SECS === 0`) cannot be resolved by reading the file, and the safe reading of "it might take the screen" is to declare it.

`just app-test` ends every run with a structured summary block whose
last stdout line is exactly `VERDICT: PASS  (...)` or `VERDICT: FAIL
(...)`. Recipe exit code matches the verdict — 0 iff PASS. To check
pass/fail programmatically:

```bash
just app-test 2>/dev/null | tail -n 1   # → VERDICT: PASS  (47/47 ...)
```

The summary also lists every file with `pass` / `fail` / `error` /
`stalled` / `skipped` — the report panel's own words — and per-file
`(passed/total)` counts, plus a
`Failures:` block when any file fails. The app-test cleanup design
record's summary-format spec [S01] states the contract.

An OVERTIME file is one that ran past the per-file budget,
`TUG_APPTEST_FILE_BUDGET_SECS` (20 s unless set). One still running at the
budget is stopped by `scripts/run-capped.sh`, and its failure is where it
was when it stopped; one that finished green but late is OVERTIME too.
Either way it is a red: it prints as `fail`, and its line gives the reason
(`stopped at 20s`, `over the 20s budget`). The results ledger also reads a `[STALLED]` row —
the old `[WEDGED]` — as a machine state, neither a red nor a duration,
and the recipe writes one for each file that did not pass in a run it
stopped because its GPU canary failed.

### A suspected GPU stall is tested, and only a failed canary stops the run

When macOS's shared WebKit GPU service wedges, every app that shows web
content stalls with it. But a stalled load or a hung GPU process does not
prove it: WebKit kills and relaunches a GPU process that hangs for its own
reasons, and the machine is fine afterwards. So the recipe asks
`scripts/gpu-health.ts` before the batch and after each file, and what it
finds only makes the machine **suspect**: an instance's page-load stall
reading (an app-test instance writes it into `TUG_APPTEST_STALL_DIR`, a
directory under `~/Library/Application Support/Tug/apptest-stalls/` that
outlives the run and is removed when empty), or any WebKit GPU process
declared unresponsive in the unified log since the last judgement.

A suspect prints `==> GPU suspect: …`, holds launches, lets the files
already running finish, and runs the **canary**: `tug-gpu-canary`
(`tugapp/tuggpucanary/`, built on demand by
`tugrust/scripts/compile-gpu-canary.sh`), a tiny page in a fresh process
that must load, fill a canvas and read a pixel back, and snapshot, inside
10 s. A healthy machine passes in about a third of a second. The app runs
the same canary (`tugapp/Sources/GpuCanary.swift`) before it ever tells a
user to restart.

- **Pass** — `==> GPU canary passed in <ms> ms; resuming.` The run goes on,
  and the evidence the canary answered is not judged again.
- **Could not run** (helper missing or crashed) — printed, and the run
  resumes: a check that cannot run never stops a run.
- **Fail** — not yet a stop. The recipe reads the stage the stall was stuck
  in from the hung GPU process's own log (`coreaudio`, `metal`, `ipc` or
  `unknown`; the 2026-12-13 stalls sat in CoreAudio HAL plug-in
  registration) and repairs in place, running the canary again after each
  rung; a pass at any rung resumes the run:
  1. **Kill leftover app-test GPU processes** — only those an app-test
     instance is charged to, read through `tug-gpu-canary --list-gpu`;
     never a Liven shoot's (`apptest-shoot-*`) and never another app's.
  2. **Restart `coreaudiod`**, only when the stall sat in CoreAudio and at
     most once per run: macOS asks for an administrator password (the
     prompt says why, and that audio drops out for a moment) and launchd
     relaunches `coreaudiod`. No privilege is stored. A declined prompt, or
     one nobody answers within 120 s, stops the run naming
     `sudo killall coreaudiod` to run by hand.

  A canary that still fails when no rung is left stops the run: it
  launches nothing more, prints `VERDICT: STOPPED` naming the stage the
  stall was stuck in, and records the run `STOPPED` with the reason (which
  names the canary's stage and the rungs tried); its files that did not
  pass are recorded `[STALLED]`, and the ones never launched are not
  recorded.

`TUG_APPTEST_GPU_CHECK=0` turns the check off. Four seams test the cycle
without a real stall: `TUG_APPTEST_GPU_FORCE_SUSPECT=1` makes the first
check after the first retired file read suspect,
`TUG_GPU_CANARY_FORCE=fail:<stage>` makes the helper report that failure
without drawing, `TUG_APPTEST_GPU_FORCE_STAGE=<stage>` replaces the stall
stage read from the log, and `TUG_APPTEST_OSASCRIPT=<path>` replaces
`osascript` so the prompt can be declined by a stub.

Every suspect cycle leaves a reading of its own in the stall directory,
`suspect-<UTC>/reading.json` (`gpu-health.ts reading`, printed as
`==> GPU reading: <path>`): the hung GPU processes with the stage each one's
log places it in and its last 20 lines, the cycle's canary and the rungs it
tried, `coreaudiod`'s log over the window (`coreaudiod.txt`), whether Audio
Hijack and SoundSource were running, the HAL plug-ins installed and their
versions, and the load. Samples ride beside it. While the batch runs,
`scripts/gpu-watch.ts` streams the GPU processes' log and samples one it sees
stalled in CoreAudio setup (silent a full second after a CoreAudio line, where
a healthy process spends 25–70 ms), at most three a run, into the stall
directory's `gpu-samples/`, and the reading copies the ones taken in its
window; `TUG_APPTEST_GPU_WATCH=0` turns it off. `coreaudiod` and
`WindowServer` can only be sampled as root, so the `coreaudiod` rung's root
script samples both into the reading before it restarts the daemon; without
the prompt the reading records them as null, "needs root".

#### What the stress script found

`scripts/gpu-stress.ts` starts `--n` canaries at the same instant,
`--rounds` times, optionally with one `/usr/bin/yes` per core (`--load`),
under the app-test gate, and records each round, with the machine's
condition, to `~/Library/Application Support/Tug/apptest-stalls/stress/`;
`--summary` prints a row per condition. On 2026-12-13, with Audio Hijack and
SoundSource running and the ARK and Parrot HAL plug-ins installed:

| Condition | Canaries | Timed out | GPU processes declared unresponsive | Set up CoreAudio | Slowest pass | Load |
|---|---|---|---|---|---|---|
| 8 at once, idle, 3 rounds | 24 | 0 | 0 | 24 of 24 | 737 ms | 6 |
| 30 at once, every core busy, 6 rounds | 180 | 0 | 0 | 180 of 180 | 2.1 s | 25 on 16 cores (the first run's three rounds read 6, taken before the load had climbed) |

- **Every canary's GPU process set up CoreAudio**, though the page plays no
  sound: a web view's GPU process registers the HAL plug-ins as it starts,
  whatever it shows. So every app-test launch passes through the stage the
  2026-12-13 stalls sat in, and so does every Safari tab's GPU process.
- **Neither condition reproduced a stall.** Thirty simultaneous starts at a
  load of 25 slowed the canary about threefold (median 0.6 s idle, 1.7 s
  loaded) and stayed far inside its 10 s deadline. The 2026-12-13 stalls came
  at a load near 40 beside `rustc`, so load and simultaneous starts alone, at
  these levels, are not the trigger; a run with Audio Hijack and SoundSource
  quit fills the rows that would say whether they are part of it.
- **Simultaneous starts did not raise timeouts at equal load**: there were
  none to raise. So the load hold adds no gap between launches.

### An overloaded machine holds launches

Before each launch the recipe asks `scripts/load-hold.ts` whether the
machine is too busy for another instance: it holds while a build (`rustc`,
`cargo`, `swift-frontend`, `clang`, `ld`, `xcodebuild`) is running and the
one-minute load is at least twice the core count, or while the load alone is
at least two and a half times it. It prints
`==> holding launches: load 41.0 on 16 cores beside rustc; waiting for it to
ease (up to 600s).` once, re-asks every 5 s, and prints
`==> load eased after <s>s; launching.` when it goes. Files already running
are left alone. A hold that lasts `TUG_APPTEST_LOAD_HOLD_MAX_SECS` (600)
launches one file and asks again, so a machine that never eases slows a run
and never stops it. The factors were measured on 16 cores: a core-tier run
beside an ordinary working day peaked at a load of 28, well under the
threshold of 40, while the 2026-12-13 stalls came at 40 beside `rustc`.
`TUG_APPTEST_LOAD_HOLD=0` turns the hold off.

### Concurrency: one invocation at a time

Whole `just app-test` invocations are serialized machine-wide by a
port gate (`tugtool host gate run --name apptest`): native CGEvent input
and app activation are login-session singletons, so only one run may
drive them at a time. Invoking `just app-test` while another worktree
(or another terminal) holds the gate prints

```
gate 'apptest' held by <worktree-slug> (pid <pid>, since <iso8601>) — waiting…
```

and queues until the holder finishes — nothing is killed, both runs
complete. The wait is event-driven (the gate releases the moment the
holder exits, even on SIGKILL). Inside the gate the run asks burse, when the
Mac has one, whether there is room for it (`burse run --quiet --wait=60`,
through `tugrust/scripts/burse-run.sh`): it waits up to a minute for other
projects' builds to ease and then runs whatever it was told, so a run is
never refused and never held up for long. `TUG_APPTEST_JOBS` is still what
sets how many files run at once. For scripted callers that prefer fail-fast
over queueing at the gate:

```bash
tugrust/target/debug/tugtool gate run --name apptest --no-wait -- true
# exit 2 + holder info when held (JSON shape with --json)
```

Each worktree's run is otherwise fully isolated: its own
`Tug-apptest.app` bundle (per-worktree DerivedData, same bundle id —
the one AX grant covers all of them), and `apptest-<wtslug>-<uuid>`
instance ids whose cleanup sweeps match only that worktree's prefix.

### Running from a worktree

The corpus runs from whatever checkout you invoke it in — an arc
worktree included. Nothing to set: the recipe exports
`TUG_REPO_UNIVERSE="$(pwd -P)"`, which is the boundary
`tugtool_core::find_repo_root_from` resolves arc verbs inside, so a
fixture arc is born, listed, joined and torn down in the checkout under
test rather than in the one that owns the shared `.git`. The doctrine is
in [tuglaws/app-test-harness.md](../../tuglaws/app-test-harness.md#the-repo-universe-fixtures-stay-in-the-checkout-under-test).

### A fixture arc lives in a scratch repository, never in your checkout

**An arc is for doing the work, not for running a test.** A fixture
never cuts one in the checkout you are working in — `createArc`,
`commitRound`, and `discardArc` all refuse the attempt with a message
naming this rule. Every arc fixture builds a repository of its own:

```ts
scratch = makeArcScratchRepo({ prefix: "at0999", checkout: CHECKOUT });
createArc(scratch.repo, ARC, "at0999 fixture", scratch.cli);
fixtureDir = seedScratchSession(scratch.repo, SID);   // uuid-shaped SID
// afterAll:
rmArcScratchRepo(scratch);
rmScratchSession(fixtureDir);
```

Four things to know:

- **Spread `scratch.cli` into every fixture call.** It carries
  `binaryRoot` (the CLI comes from the checkout under test, which is the
  only tree with a build) and the `TUG_DATA_DIR` redirect (arc state,
  journals and drafts land beside the scratch repo, not in your live data
  root).
- **A scratch repo is invisible until a session is spawned on it.**
  tugcast registers exactly one workspace at startup — the
  `--source-tree` bootstrap, which is your checkout, because that is also
  where `tugdeck/dist` is served from. Every other workspace comes from
  `spawn_session`. So `app.bindSession(...)` is not enough: seed a
  transcript with `seedScratchSession` and open the card with
  `app.spawnSessionResume("A", { tugSessionId: SID, projectDir: scratch.repo })`.
  Pass the launch `TUG_DATA_DIR: scratch.dataRoot`, and leave
  `sourceTreePath` on the checkout.
- **The session id must be a UUID.** `claude --resume` refuses anything
  else, and the failure surfaces far from its cause (the composer's
  selector matches no element, because the card fell back to the
  picker). `seedScratchSession` refuses a non-UUID up front.
- **An app-test instance never sees the checkout's arcs.** The feed
  hides them (`arcs_hidden_for` in `feeds/changeset.rs`), so a test can
  assert on a lane's exact contents instead of on whatever you happen to
  have open. Session entries are untouched — the changes-attribution
  tests really do compose the checkout's dirt.

`--base` still comes from the project the arc is cut in, not from
`main`: `createArc` derives it from the branch that project has out.

Everything a scratch fixture makes carries the `tug-scratch-` prefix — the
repo, its data root, its stub scripts, and the transcript directory under
`~/.claude/projects` — and the recipe sweeps that namespace at the start
of every run, so a test killed before its teardown leaves nothing behind.
`at0436` is the worked example for a join; `at0421` for a plain
arc-UI one.

## Environment variables

| Variable                  | Purpose                                                      |
|---------------------------|--------------------------------------------------------------|
| `TUGAPP_APP_TEST=1`    | Enables the `describe.skipIf(!SHOULD_RUN)` gate. Set by the just-recipe; tests should never set it themselves. |
| `TUGAPP_DEBUG_PATH`       | Absolute path to the debug `Tug.app` binary. Set by the just-recipe via xcodebuild's settings query. |
| `TUGAPP_TUGCODE_BINARY`   | Absolute path to the bun-compiled `tugcode` binary. Used by EM-card / live-mode tests. |
| `TUGAPP_TUGBANK_BINARY`   | Absolute path to the `tugbank` CLI. Used by cold-boot disk-side reads in `_harness/tugbank-helpers.ts`. |
| `TUGAPP_TEST_SOCKET`      | Reserved; set by the harness when spawning the subprocess.   |
| `TUGCODE_LIVE=1`          | Opt-in for live-mode tugcode smoke (`harness-smoke/smoke-em-live.test.ts`); requires Anthropic credentials. Skipped by default. |
| `APP_TEST_SKIP_RESIGN=1`  | Bypass the defensive re-sign in `just app-test`. Tests that need `CGEvent.post` will fail; tests that don't will pass. Diagnostic-only — see `tuglaws/code-signing-mac.md`. |
| `TUG_APPTEST_STREAM=1`    | Print each file's raw `bun test` body as it runs. Off by default — see "Reading the output" below. |
| `TUG_APPTEST_JSON=<path>` | Also write the run's results as a JSON document to `<path>`. Stdout is byte-identical either way. |
| `TUG_APPTEST_SELECTION`   | How the run was selected (`changed` \| `all` \| `core` \| `explicit`), recorded in the results ledger. Exported by the delegating recipes; absent, the runner records what the invocation looks like. |
| `TUG_APPTEST_RESULTS_DB`  | Point the results ledger at another file. Test-isolation only — the real record is machine-global under `~/Library/Application Support/Tug/`. |
| `TUG_REPO_UNIVERSE`       | The checkout arc verbs resolve inside. Exported by the recipe as the invoking checkout; a test should read it through `universeRoot()` rather than setting it. |
| `TUG_APPTEST_GPU_CHECK=0` | Turn off the GPU suspect check and its canary — see "A suspected GPU stall is tested" above. |
| `TUG_APPTEST_GPU_WATCH=0` | Turn off the in-run sampler of GPU processes stalled in CoreAudio setup. |
| `TUG_APPTEST_LOAD_HOLD=0` | Never hold launches for load — see "An overloaded machine holds launches" above. |
| `TUG_APPTEST_LOAD_HOLD_MAX_SECS` | The longest one load hold lasts before a file launches anyway (600 unless set). |

### Reading the output

**`just app-test` reports each file as it finishes, then summarizes.** Every file gets one line the moment it lands — `n/N`, elapsed run time, `pass`/`fail`/`error`/`skipped`, test counts, seconds — and a red file adds its first failing test's title and the first line of its message. That happens whether stdout is a terminal or a captured file, and the running Bash block in a Session card shows the latest of those lines while the run is still going, so a long run is never blind. The per-file `bun test` stream stays off. The closing `APP-TEST SUMMARY` block is meant to be complete enough that piping it through `grep` or truncating it with `head` has nothing left to find:

- **`Per-file results:`** — every file's status and test counts.
- **`Diagnostics:`** — whatever the tests reported with `note()`, printed for **passing** files as well as failing ones. This is where a probe value belongs; a green run is usually where you want to read one.
- **`Failures:`** — per failing test, the title, the first assertion or error block (the `Expected:`/`Received:`/`TimeoutError:` text), and a `file:line` locator. Repeated identical errors are not reprinted.

Set `TUG_APPTEST_STREAM=1` to get the full raw output back — it is an environment variable rather than a flag because the recipe re-execs itself under the host gate and its arguments are files-only.

If you do filter it, know what the filter costs: the pipeline's exit status becomes the filter's, so `just app-test X | grep -A 8 "Failures:"` on a **passing** run prints nothing and exits 1 — a green run that reads as a silent failure. A fixed `-A N` window also truncates the second failure and drops `Diagnostics:` entirely. Reading the report bare is simpler than working around either.

A red run's failures are named by the report's `Failures:` section, never by running it again.

To report a value from inside a test, import `note` from the harness:

```ts
import { note } from "../_harness";

note("ROWHEIGHT", await app.evalJS<number>("…"));
```

It prints one `TUG-NOTE:` sentinel line the recipe collects into the `Diagnostics:` section and the JSON document's per-file `notes` array. Prefer it to `console.log`, which is only visible under `TUG_APPTEST_STREAM=1`.

For a machine-readable result, set `TUG_APPTEST_JSON=/tmp/run.json`:

```json
{ "sweep": "core", "wallSeconds": 118, "verdict": "FAIL",
  "totals": { "filesRun": 20, "filesPassed": 19, "filesFailed": 1, "testsPassed": 38, "testsTotal": 39 },
  "files": [ { "file": "at0145-….test.ts", "status": "FAIL", "passed": 0, "total": 1,
               "failures": [ { "title": "…", "message": "…", "location": "at0145-….test.ts:118" } ],
               "notes": [ { "label": "SURFACE", "value": "1.8.0" } ] } ] }
```

Both renderings are serialized from the same arrays in one pass, so the document and the printed summary cannot disagree.

Per-run log files are written under `tests/app-test/logs/` when a
test passes `testName` to `launchTugApp`; the directory is gitignored.

### Results history

Every run leaves a record: one row for the run — its bounds, the checkout it ran in, the `HEAD` it ran against and whether that tree was dirty, how it was selected, its wall time and verdict — and one row per file, with that file's status, counts, seconds, and whether it took the screen. It lands in `apptest_results.db`, machine-global beside `changes.db`, and it is written and read only through `tugtool apptest record|history`; the recipe never opens SQLite itself.

The record is keyed by the **resolved base checkout**, not by the directory the run executed in. An arc worktree and the checkout it forked from are one project, so a run on an arc answers a question asked from `main` and the reverse — which is the whole point, since a red file on an arc is exactly when you want to know what `main` last saw.

**Where you meet it:** every red file in a `Failures:` section arrives with one line under its name, in one of four shapes:

```
    history: last green 0519182 (2026-08-18, 7 recorded runs ago, alone)
    history: last green 0519182 (2026-08-18, 7 recorded runs ago, in a batch of 16, dirty tree)
    history: red in the last 4 recorded runs in batches of 7-16, back to dac7cfc (2026-08-19); last green 0519182 (2026-08-18, alone)
    history: no recorded runs for this file
```

The same object lands as `history` on that file's entry in the `TUG_APPTEST_JSON` document, formatted from the same lookup, so the two cannot disagree. A green file gets no line and a `null`.

What each one licenses you to conclude:

- **last green** — the file passed the last time it was recorded. A failure now is new, and most likely yours.
- **red-streak** — it was already failing before you got here, back to the named commit. The `lastGreen` clause, when present, is where to start looking for what broke it.
- **no recorded runs** — the ledger has never seen this file on this checkout. Says nothing either way; a new test, or a first run since the ledger arrived.

Two words in those lines are load-bearing. **"recorded"** is literal: an interrupted run leaves no row at all, so the count is of runs that finished, not runs you attempted. And **"dirty tree"** appears when the green it names was recorded against uncommitted changes — the sha names bytes that are not quite what ran, which is materially weaker evidence than a clean green.

**Every outcome also names the batch it ran in**, because a run's size is what tells a defect from contention. App-tests are serialized behind a machine-wide gate and each launches its own `Tug.app`, so a file can pass alone in six seconds and time out at eighty in a sixteen-file batch — and a `history:` line that recorded the run without recording the run's size made those two read identically. A file **green alone and red only in batches** is contention: re-run it by itself before concluding anything. One **red alone too** is a defect. `alone` is a run of one; a streak whose reds ran at different sizes shows the range. The count is of files that actually ran — a skipped file never contended — and it is derived from the run's own result rows rather than stored beside them, so the number and the rows it counts cannot disagree.

The lookup happens *before* the run records itself, so a red file's history is what came before it rather than a reflection of the failure being asked about.

**When it can't answer** it says so in place — `history: unavailable (<reason>)` — rather than printing nothing. Recording is telemetry and never gates a run: a missing `tugtool` or `jq`, or a verb that exits non-zero, produces one `[app-test] results not recorded: …` line on stderr and leaves the verdict and exit code exactly where they were.

Retention is the most recent 500 runs per checkout, pruned at record time, with result rows following by cascade. There is no janitor to run.

To look at it directly, copy first — never point the `sqlite3` CLI at a live ledger:

```bash
just db-inspect apptest_results "SELECT head_sha, selection, verdict FROM runs ORDER BY id DESC LIMIT 10"
```

## Live-mode tugcode smoke

`tests/app-test/harness-smoke/smoke-em-live.test.ts` exercises a real
tugcode → Claude Code → Anthropic API round-trip. Because it consumes
API credits and requires live credentials, it is double-gated behind
`TUGCODE_LIVE=1` and stays out of the default `just app-test` sweep.

```bash
# Anthropic credentials must already be set (ANTHROPIC_API_KEY or
# `claude login`'s persisted creds).
TUGCODE_LIVE=1 just app-test harness-smoke/smoke-em-live.test.ts
```

The test sends a single deterministic prompt ("Reply with the single
word: ack.") so token cost stays in single digits per run. First-token
latency is allowed up to 20s for cold-start claude; full-turn up to
60s. Failure surfaces the last 50 lines of tugcode's stdout/stderr to
stderr.

## The join fixtures, and why none of them runs a model

A join is squash and land: the arc's audit verified the fit against the base
it stands on, and a conflicted arc is not offered at all — its audit resolves
the conflict, on the Wheel. So no join fixture spawns a model, and `at0436`
(a join pressed for real) is the worked example.

**The resolver is still scripted.** The crossing settle still spawns one, so
`git config tugarc.joinresolver <script>` in the fixture's repo makes tugcast
run that command instead of `claude`. **Without a stub the seam does not fall
back to a model — it refuses**, which is what keeps a stray fixture from
quietly spending a minute of API time.

**Nothing is built or tested at join time.** By the time a join is offered the
bytes have been checked once, warm, where a failure could still be fixed. A
fixture join therefore runs at git speed and needs no toolchain — and cannot
deadlock on the machine-wide `apptest` gate its own run is holding, which a
join-time test tier could.

**The repository is the fixture's own.** `makeJoinScratchRepo` in
`arc-fixture.ts` builds one — on top of `makeArcScratchRepo`, the same
constructor every arc fixture uses, so there is one implementation of "a repo
Tug can open" — adding one genuine conflict and the stub scripts to the base
repo's `git init`, `.tugtool/` marker and redirected
`TUG_DATA_DIR`. Owning the repository is what lets these arcs run all the way
through a join — a successful join squashes onto the base branch **in that
branch's live working tree**, which for the checkout would be the developer's
own `main`. `rmJoinScratchRepo` deletes the lot.

Owning it is also what makes a fixture *safe*: a press lands for real, so any
test that enters join mode belongs on a scratch repo, which is why `at0435`
and `at0436` moved onto one. **`cleanMerge: true`** puts the base's rewrite in
a file of its own, so the squash has nothing to reconcile and the arc is
offered.

## Selectors that mirror the product

Product strings and ids a test queries — an `aria-label`, a dialog island class,
a focus-engine mark — live in [`_harness/selectors.ts`](_harness/selectors.ts),
not inline in each test. A rename in the product otherwise goes undetected:
`querySelector` keeps parsing and keeps returning `null`, so the failure reads
as a behavior regression in whatever the test was actually checking. Renaming
one `aria-label` broke seven files that way.

`keyboardIsInCard(app, cardId)` in [`_harness/card-reach.ts`](_harness/card-reach.ts)
is the engine-fact form of "the keyboard is here." Under the focus engine, `document.activeElement` parks
on the key sink **outside** every card whenever the route is `engine-routed`, so
card containment of the active element is not a test for keyboard location — it
is a test for a `dom-granted` text surface specifically. Assert engine facts
(`getFocusedCardId()`, `[data-key-view]`, `[data-first-responder]`); reach for
`document.activeElement` only where a grant is the thing under test, and say so
in a comment.

## Reaching a card

A card that is a body is its own web view, and its DOM is in its own page,
not in the shell's document: an expression the shell evaluates finds nothing
of it. **`App.body(cardId)` is the only way a test reaches a card's DOM.** It
returns a `BodyApp` that runs `evalJS`, `waitForCondition`,
`getElementScreenBounds`, `screenshot` and the native input verbs in that
card's page. Selectors like `cardHost(cardId)` are evaluated there.

Every launch makes bodies: the host makes one for every card, and there is
no switch. Helpers that answer for a card wherever it is — in its body
when it has one, in the shell's document otherwise — are in
[`_harness/card-reach.ts`](_harness/card-reach.ts): `cardPage(app, cardId)`,
`keyboardIsInCard(app, cardId)` and `waitForKeyboardInCard`. The kinds the
body grounding rows run against, and the panes they seed, are
[`body-grounding/_kinds.ts`](body-grounding/_kinds.ts).

The guard is a census. `bun scripts/card-dom-census.ts` lists every call that
still evaluates a card selector in the shell's page, by file and by the kind of
card it reaches, and `just app-test-body-scope-check` fails on one whose
`{file, kind}` pair [`scripts/card-dom-allow.json`](scripts/card-dom-allow.json)
does not allow. The list holds the pairs not yet migrated, and a pair leaves it
in the change that makes its kind a body. `bun scripts/card-dom-codemod.ts
--kind <id>` rewrites the reaches whose shape proves the rewrite right onto
`app.body(<id>)` and reports the rest `manual`, for a hand to split into a
shell half and a body half. A call that reads the shell's page on purpose — to
show the shell's document did not take what a body did — carries a
`// card-dom: shell` comment on its line or the line above.

**After a resume, wait for the restore gate before any native click or key.** While a resumed card's replay reveals, the gate in the overlay page claims the whole window, so a press meant for the card is swallowed and typed keys only beep. `await restoreSettled(app, cardId)` from [`overlay-fixture.ts`](overlay-fixture.ts) waits for the card's own restore and then for the gate; the gate alone can be read before it has risen.

**Seed a sidebar card on the window's rail or in the active workspace.** Loading a layout keeps only the active workspace's sidebar cards (`migrateToWindowRail` in `tugdeck/src/lib/window-rail.ts`), so one seeded in a parked workspace is gone, and a wait on it runs to the budget.

## Adding a new test

**Every launch starts at a 1659×1051 window content.** `launchTugApp` pins it (`LAUNCH_CONTENT_SIZE` in `_harness/index.ts`), clamped to the screen, so a fixture's geometry is written against one canvas on every machine. A test that needs another size asks for it with `app.setWindowContentSize` and states its fixture against the size it reports back; the next launch is pinned again, so the ask never reaches another test. Before the pin, AppKit's frame autosave carried one test's window into every launch after it.

Canonical test shape:

```ts
import { describe, expect, test } from "bun:test";
import { launchTugApp } from "@/_harness";

const SHOULD_RUN = process.env.TUGAPP_APP_TEST === "1";

describe.skipIf(!SHOULD_RUN)("my scenario", () => {
  test("does the thing", async () => {
    const app = await launchTugApp({ testName: "my-scenario" });
    try {
      await app.seedDeckState({ /* ... */ });
      await app.click({ selector: "[data-card-id='a']" });
      const focused = await app.getFocused();
      expect(focused?.cardId).toBe("a");
    } finally {
      await app.close();
    }
  });
});
```

Step-by-step:

1. **Decide: smoke or scenario?** See
   [`tuglaws/app-test-harness.md`](../../tuglaws/app-test-harness.md)
   for the classification rule. For a scenario, take the next free
   `AT{NNNN}` straight from the directory — `ls at* | tail -1` — and
   name the file. There is no registry to update first; the number is
   a stable id, and what the test is for goes in its header docblock.

2. **Name the file.**
   - Scenario: `tests/app-test/at{NNNN}-<slug>.test.ts`.
   - Smoke: `tests/app-test/harness-smoke/<descriptive>.test.ts`.
   - Body grounding bar row: `tests/app-test/body-grounding/row-NN-<slug>.test.ts`,
     one file per row of the bar in that directory's `README.md`, on the
     app's own event path in pid mode: a row is green on AppKit's own
     routing with a real key window, which that `README.md` states.

3. **Declare `@covers` in the header docblock.** One line per source path
   or glob the test exercises, at the end of the docblock. Without it the
   test can never be selected by `just app-test-changed` — it silently
   stops guarding its surface, which is exactly the drift that produced a
   stale hand-maintained run list. `just app-test-covers-check` fails on a
   missing declaration and on a path that no longer resolves.

4. **Gate on `TUGAPP_APP_TEST=1`.** Use
   `describe.skipIf(!SHOULD_RUN)` at the top of every `describe`
   block. Without it, `bun x tsc --noEmit` runs are forced to skip
   too, which keeps CI honest.

5. **Import from `@/_harness`.** The path alias resolves to
   `tests/app-test/_harness/index.ts` regardless of subdirectory
   depth. Key exports:

   - `launchTugApp(opts)` — spawn + connect + version handshake.
   - `App` class — `evalJS`, `waitForCondition`, `close`, plus typed
     wrappers (`click`, `type`, `focusElement`, `reset`,
     `seedDeckState`, `getActiveCardId`, `getFocusedCardId`,
     `getCaretState`, `getFormControlValue`, `getDeckTrace`,
     `markDeckTrace`, `expectFocusedCard`, `expectCaret`, the full
     native-gesture family, `simulateApp*` lifecycle verbs,
     `appReload`, `quitGracefully`, `startTugcode` / `stopTugcode`,
     ...).
   - `toContainOrderedSubset` / `registerSubsetMatcher()` — partial
     ordered-subset matcher for deck-trace assertions.
   - `EXPECTED_SURFACE_VERSION` — pinned `window.__tug` surface
     version; must match tugdeck and the Swift bridge.

6. **Drive, assert, close.** Seed state, drive gestures through the
   typed wrappers, assert against both `__tug` state reads and the
   deck-trace ring:

   ```ts
   const mark = await app.markDeckTrace();
   await app.click({ selector: "[data-tab='b']" });
   const trace = await app.getDeckTrace({ since: mark });
   expect(trace).toContainOrderedSubset([
     { kind: "fr-flip" },
     { kind: "destination-flip", cardId: "b", to: true },
     { kind: "focus-call", cardId: "b" },
   ]);
   ```

   Call `registerSubsetMatcher()` once at module load to enable the
   `expect(...).toContainOrderedSubset(...)` fluent form.

7. **Always close in `finally`.** Orphaned subprocesses accumulate
   across runs and exhaust socket paths.

8. **Within a single file, prefer `app.reset()`** over re-spawning
   when scenarios share the app — it is orders of magnitude faster
   than a subprocess boot. No state is shared across files.

9. **Prefer production code paths over synthetic events.** For focus,
   call `app.focusElement(selector)` — this uses the same `.focus()`
   path that production code takes, keeping the test inside the
   fidelity envelope. For trusted clicks/drags/keys, use
   `nativeClick` / `nativeDrag` / `nativeKey` — these post real
   `CGEvent`s and exercise WebKit's `isTrusted: true` paths that
   synthesized DOM events cannot reach.

10. **`holdModifier` for modifier-bracketed sequences.** Hold modifiers
   atomically Swift-side rather than driving them as separate events:

   ```ts
   // Hold Cmd while executing multiple keystrokes as one sequence.
   await app.holdModifier(["cmd"], async (inner) => {
     await inner.rpcCall("nativeKey", { key: "a" });     // Cmd+A
     await inner.rpcCall("nativeKey", { key: "c" });     // Cmd+C
   });

   // Simpler shape for a single inner keystroke: just pass the
   // modifier directly to nativeKey.
   await app.nativeKey("a", ["cmd"]);
   ```

   Inner verbs inside a `holdModifier` thunk must be native gestures
   only — `evalJS` / `waitForCondition` / nested `holdModifier` all
   reject. Flatten modifier sets (`["cmd", "shift"]`) instead of
   nesting scopes.

   **To look at the app while a modifier is down, use
   `withModifiersHeld` instead.** `holdModifier` ships its whole thunk
   as one RPC, which is why nothing inside it can introspect;
   `withModifiersHeld` issues the press and the release as separate
   round trips, so the body gets the ordinary caller and `evalJS` /
   `waitForCondition` / `screenshot` all work:

   ```ts
   await app.withModifiersHeld(["shift"], async () => {
     // The chord ring resolves dashed → solid while Shift is down.
     expect(await ringStyle(app)).toBe("solid");
   });
   ```

   The release runs in a `finally`, and Swift releases anything still
   held at connection close — a modifier left down outlives the test
   process and turns the next keystroke on the machine into a system
   chord.

11. **Keybinding chords: dispatch a synthetic `KeyboardEvent`, not
    `nativeKey`.** This is the one place item 8 inverts. A keybinding is
    defined purely by `event.code` + modifier flags — the keymap
    registry reads nothing else and does not check `isTrusted` — so a synthetic
    keydown exercises the exact Stage-1 capture-listener → keybinding →
    chain-dispatch path a real keystroke would. Dispatch it on the
    focused element so it reaches the document-level capture listeners:

    ```ts
    // ⌃⌥⌘P — a key-card-scoped keybinding chord.
    await app.evalJS(`(function(){
      var t = document.activeElement || document;
      return t.dispatchEvent(new KeyboardEvent("keydown", {
        code: "KeyP", key: "p", metaKey: true, ctrlKey: true, altKey: true,
        bubbles: true, cancelable: true, composed: true,
      }));
    })()`);
    ```

    **Why not `nativeKey` for a chord.** A native `CGEvent` for a
    `⌘`-modified chord (especially multi-modifier, e.g. `⌃⌥⌘P`) is routed
    through windowserver, where the OS can intercept it as a menu
    key-equivalent or drop a modifier flag on the timing seam before it
    reaches the WKWebView. Single-modifier chords like `⌘A` usually
    survive; two-modifier ones are unreliable. Reserve `nativeKey` for
    what genuinely needs the trusted input stack — typing into a field,
    `Escape`/arrows during a drag, focus-moving Tab — and drive
    accelerator chords synthetically. (The focus-walk stage that owns
    `Tab` / `Shift-Tab` also reads only `event.key` + modifiers, so the
    same synthetic dispatch drives it.) See `at0340` (route `⌃⌘C`) and
    `at0177` (permission `⌃⌥⌘P`); the binding's static contract is
    additionally pinned by `keybinding-map.test.ts` (pure-logic).

## The menu and keymap family

Six files carry the native menu bar and the keyboard, and they divide by what
they can only be asked of the real app:

| File | What it pins |
|---|---|
| `at0167`–`at0174` | Menu structure, and the validated enablement of the deck, maker-gate, session, and edit tiers |
| `at0177`, `at0179` | The key pipeline end to end — a chord reaching a command through the responder chain |
| `at0180` | The registry gate: an item's enablement, check mark, and dynamic title come from the pushed `commands` block, and every `menuItemId` in the table resolves to a real item |
| `at0181` | Native key equivalents derived from the keymap — applied, detached, left alone, and surviving a menu rebuild |
| `at0182` | A user keymap override round trip: written remotely and driven through the Settings ▸ Keyboard pane, with the native chord following both, and a locked command refusing |

The keymap's *resolution* — which layer takes a chord, what shadows what — is
unit-tested against a constructed multi-layer world, because that question is
about data and needs no app. What lives here is the half that crosses the
WKScriptMessage boundary, which is the half nothing else can answer.

## Directory layout

```
tests/app-test/
  _harness/                   # Bun-side harness library. Imported via @/_harness.
    selectors.ts              # Product strings + engine marks the tests mirror.
  harness-smoke/              # Primitive gates: smoke + protocol tests.
    smoke.test.ts             # Minimal launchTugApp → evalJS → close.
    smoke-native-*.test.ts    # CGEvent click / type / Cmd+A / drag / double-click; pid-mode key window and session tap. One test per file.
    smoke-em.test.ts          # EM-card observation surface (engine-ready, getEmCardState).
    smoke-em-live.test.ts     # Opt-in (TUGCODE_LIVE=1) Anthropic round-trip.
    smoke-app-reload.test.ts  # appReload primitive.
    smoke-cold-boot.test.ts   # quitGracefully + tugbankRead two-process round-trip.
    double-connect.test.ts    # Single-client transport guarantee.
    log-capture.test.ts       # Per-test log file capture.
    version-handshake.test.ts # EXPECTED_SURFACE_VERSION mismatch error.
    wait-for-condition.test.ts # evalJS error translation, timeout, immediate-truthy.
  body-grounding/             # The body view grounding bar: one file per row, on the app's own event path.
  readings/                   # Readings and benches: instruments that print a number for a brief. Never swept or selected; run by name.
  at{NNNN}-<slug>.test.ts     # AT-numbered scenario tests; prefix must match inventory.
  bunfig.toml                 # [test] root = "." — no test preload.
  tsconfig.json               # Path alias @/_harness. tsc --noEmit must be clean.
  logs/                       # Per-spawn stdout/stderr dumps. Gitignored.
```

## TUGAPP_APP_TEST naming note

The Swift-side gate env var is still named `TUGAPP_APP_TEST=1`
even though the directory is now `tests/app-test/`. Renaming the env
var requires a coordinated Swift change with code-signing
implications — deferred. See the app-test cleanup design record,
[D06].
