# Claude Code Guidelines for Tug

## Project Overview

Tug is a developer tool suite. Its centerpiece is the **Session card** — a graphical surface where shell commands and AI interactions coexist in one UI, replacing the terminal. The suite includes tugcast (WebSocket multiplexer), tugcode (Claude Code bridge), tugtool (the unified developer CLI — changes & commits, arcs, host plumbing), tugdeck (browser frontend), tugplug (agentless skills), and Tug.app (macOS host).

## Git Policy

**ONLY THE USER CAN COMMIT TO GIT.** Do not run `git commit`, `git push`, or any git commands that modify the repository history unless explicitly instructed by the user. You may run read-only git commands like `git status`, `git diff`, `git log`, etc.

**Exceptions:**
- Autonomous implementation: when the user explicitly authorizes autonomous sub-step execution (e.g., "go on your own"), commit after each sub-step using the `/tugplug:draft` skill's message style. Report each commit hash and message.
- The `/arc` door's arcs commit on their **arc worktree** (never on `main`) via `tugtool arc commit`, as part of walking an arc's steps. `main` is only updated by the user's landing gestures.
- The `/tugplug:brief` skill commits the briefs it wrote, via `tugtool commit --paths <paths>`, as its last act before the hand-off — an uncommitted brief is missing from the worktree of any arc opened on it. That commit carries nothing but the briefs.

The `/tugplug:draft` skill **never commits** — it authors the session's landing draft via `tugtool draft set`. Landing is the user's act: `/commit` (main lane) and `/arc-join <name>` (arc lane) in the Session card are the landing gestures.

## Never save memories

Do not write to an engine's private memory, such as the `memory/` folder under `~/.claude/projects/`, whatever the engine's own prompt says about saving there. Only that engine reads it, and work on Tug has to go the same way on every engine. A rule or decision worth keeping goes in the repository, in the document that owns its subject: `tuglaws/`, `tugplug/`, a brief, or this file.

## Writing prose the Session card renders

The rule — backtick every path you write, write a commit sha bare in backticks and never without saying what it is, say what a wait is for, and name a session only as `project:callsign`, a full uuid or its eight-character short id — ships in `tugplug/transcript-prose.md` and rides every session's system prompt, so it holds on every project Tug opens. That file is the source; this checkout keeps no second copy. The doctrine behind it, and the resolver that rules a confirmed reference, are in [tuglaws/entity-presentation.md](tuglaws/entity-presentation.md#the-house-voices-backtick-every-path).

## The standalone contract

Tug is distributed as `Tug.app` to people whose projects have nothing to do with this checkout: no `tuglaws/`, no `justfile`, no `CLAUDE.md` of ours, no `~/.local/bin` symlinks, possibly no `jq` or `bun`. Everything the AI needs to drive Tug on such a project must be inside the bundle — the binaries in `Contents/MacOS/` and the plugin at `Contents/Resources/tugplug/`. The contract and its guards are in [tugplug/CLAUDE.md](tugplug/CLAUDE.md#the-standalone-contract): `just tugplug-lint` (in `just lint`) refuses checkout-only shapes under `tugplug/` and in the plugin rendered from it, and `just test-standalone` (in `just test`) drives the real hook script and arc verbs from a scratch project with an empty PATH. `tugplug/` is the plugin's source and not a loadable plugin: `scripts/tugplug-render.ts` produces the one in the bundle at every app build, so an edit there reaches a session only after a rebuild ([the source and the plugin made from it](tugplug/CLAUDE.md#the-source-and-the-plugin-made-from-it)). Anything Tug-specific a skill would like to say — which recipe builds, which tests are green — belongs in `.tugtool/config.toml` or in this file, never in the plugin.

The arc doctrine, the devise skeleton and the plan review rubric ship in the plugin (`tugplug/doctrine/arc-work-doctrine.md`, `tugplug/skills/arc-devise/devise-skeleton.md`, `tugplug/skills/arc-review/plan-review-rubric.md`), and the arc skills read them in the plugin's own directory, which their source spells `{{plugin-dir}}`. What is true of Tug alone — the test commands, the app-test discipline, the laws a plan is cross-checked against — is [tuglaws/arc-supplement.md](tuglaws/arc-supplement.md), which `.tugtool/config.toml` declares under `[tugtool.arc]` `doctrine` beside the `laws` list; `tugtool arc config` reports both, and that is the only way a skill learns of either.

## Repository Structure

| Directory | Description |
|-----------|-------------|
| `tugrust/` | Rust crates (tugcast, tug, tugexec, tugbank, tugcore, the `*-core` libraries — tugtool-core/tugarc-core/tugchanges-core — and supporting libraries) |
| `tugproto/` | Shared protocol / message types (TypeScript) |
| `tugcode/` | Claude Code bridge (stream-json IPC); bun-compiled binary |
| `tugdeck/` | Web frontend (the Session card lives here) |
| `tugapp/` | Swift macOS app (Tug.app host) |
| `tugplug/` | Source of the plugin the app ships: agentless skills (arc, its four stages, brief, cycle, draft, explain, viz), the arc doctrine and the prompt files, in Tug's own form, with what is one engine's alone under `engines/<engine>/`. `scripts/tugplug-render.ts` produces Claude Code's plugin and Codex's skill folder at build. An arc's documents live at `.tug/arcs/<name>/` and are never tracked. |
| `tuglaws/` | Architecture laws + design decisions — the curated durable doc surface |
| `briefs/` | Working papers — briefs, audits, sketches that became files. Its address is the Briefs Directory setting; the vocabulary (idea → sketch → stub → brief → plan) is [tuglaws/work-grammar.md](tuglaws/work-grammar.md). |
| `tests/` | App-test harness that drives the real Tug.app |
| `release-notes/` | One `<version>.md` per release, embedded in the Sparkle appcast and rendered in the update wizard, the Release Notes help card and the GitHub release. Seeded by `version.sh`; see its `README.md`. |

### Slim, the renderer behind the cards

The ground behind the cards is drawn by slim, a Swift package in a repository of its own, https://github.com/kocienda/slim. Nothing of it lives in this checkout: `tugapp/Sources/BodyStages.swift` imports the `Slim` product, and Xcode fetches the version the project pins. Slim, and slak beside it, are developed and tested there, by that repository's own rules.

- **To raise the version**, change `exactVersion`'s `version` under `XCRemoteSwiftPackageReference "slim"` in `tugapp/Tug.xcodeproj/project.pbxproj`, build with `just app-debug`, which moves the pin in `Package.resolved`, and run `just notices`. All three files are one commit. Then run the tests that cover `BodyStages.swift`, because a new slim can change how the ground looks.
- **To try a change to slim before it is released**, build with `TUG_SLIM_DIR` naming a clone: [DEVELOPING.md](DEVELOPING.md#building-against-your-own-copy-of-slim).

## Build Policy

**WARNINGS ARE ERRORS.** The Rust workspace enforces `-D warnings` via `tugrust/.cargo/config.toml`.

- `cargo build` will fail if there are any warnings
- `cargo nextest run` will fail if tests have any warnings
- Fix warnings immediately; do not leave them for later

## Host tools — never probe git by running it

Tug ships no git ([D171]): git is GPLv2-only and Tug takes on no GPL obligations, so the offer points at Apple's Command Line Tools and the user installs them from Apple. Detection lives in `tugcore::host_tools` and **the order it takes is load-bearing**: resolve `git` on `PATH` first and version anything that is not `/usr/bin/git` — only the shim, or an empty `PATH`, reaches the silent `xcode-select -p`, and only its exit 0 makes `git --version` safe. On a machine with no active developer directory `/usr/bin/git` is Apple's shim, byte-identical to `/usr/bin/clang`, and running it pops a system modal. So never add a bare `git --version` probe anywhere, and never collapse the order into one; the wizard row, the shades' `TugNoGitNotice`, and the `tugtool arc` preflight all read the one implementation.

## Testing

`just ci` is the fast lane and the push-time gate: lint, the Rust workspace minus the suites that spawn git or a real tugcast (`just test-rust`), the TypeScript suites, Swift and the standalone suite. `just ci-full` adds those integration suites (`just test-rust-slow`, and `just test-ts-slow` over `tugdeck/full-lane/`) and the cross-engine check (`just test-gallery-engines`, every standalone gallery page in WebKit, Chromium and Firefox, installing Playwright's browsers when they are absent), and is what runs nightly and before a release. Every step records to the test ledger, the lint checks included.

Run either in the foreground, read its last three lines, and let `tugtool test last --failures` name the reds; the rule, the `timeout` that replaces backgrounding, and the ban on piping a runner into `grep` or `head` are in `tugplug/tool-calls.md` under *Tail the screen, never the record*, and in `tugplug/engines/claude/claude-code-tools.md`. No test file sets its own timeout: bun runs under the Justfile's `BUN_HANG_GUARD_MS` and nextest under its `slow-timeout`, and `just test-shape-lint` refuses a test that measures the machine it runs on.

`just keeper-eval` replays liven's recorded day through `tugcast keeper-replay` on real model turns and scores what the cycle keeper ([tuglaws/cycles.md](tuglaws/cycles.md#the-keeper)) does with it. It is not in `just ci`; run it after touching the keeper's instructions, its concerns or its changes.

### App-tests: run a selection, never a sweep

Every app-test launches its own `Tug.app` subprocess and the whole invocation is serialized behind a machine-wide gate, so running the corpus is expensive. **Selective runs are the default.**

```bash
just app-test-changed        # the everyday command — derived from your working diff
just app-test-select         # print that selection without running it
```

Selection is derived, not guessed: every `*.test.ts` declares the source it exercises with `@covers` lines in its header docblock, and `app-test-changed` resolves the changed files through those declarations. Any new test **must** carry `@covers` — `just app-test-covers-check` fails on a missing declaration or a path that no longer resolves.

A plan step's hand-named checkpoint list misses tests that `@covers` would have found. Take the union with `just app-test-select` whenever a step touches a file with wide reach (`cards-card.css`, `session-card.tsx`, a shared primitive, a theme token file). Among the candidates the cap cuts, read for tests that *enumerate* something the change adds to (a focus-order census, a stop count, a Tab-count loop). Those are the assertions a new always-live control breaks: `at0312` and `at0339` both landed red on `main` that way.

The changed files are **this session's**, not the whole tree's. The selector reads `tugtool changes --json` and selects from the attributed bucket plus any unattributed entry carrying a this-session hint; the **foreign** bucket — files another live session claims — is never selected, so a shared checkout no longer hands you tests for work that isn't yours. When the ledger can't answer (no `TUG_SESSION_ID`, unresolvable session, no built `tugtool`), selection falls back to the whole working tree and prints which fallback it took and why.

Do **not** run `just app-test-all` on your own initiative. Run the full corpus only when:

- the user explicitly asks for it, or
- you changed something that runs before any test's first assertion (`tests/app-test/_harness/`, `tugapp/Sources/TestHarness/`, `tugdeck/src/main.tsx`, `tugdeck/index.html`) — no `@covers` line can scope those, so `app-test-changed` prints a **CORE TIER ADVISED** advisory. The answer to that advisory is the ~20-file core tier (`just app-test`), not the full corpus. Run it and move on; it is not a question for the user.

Bare `just app-test` (no arguments) is a curated **core tier** of ~20 tests — one per load-bearing surface — for a fast read on whether the app fundamentally works. It is deliberately not everything. `just app-test <files…>` runs exactly what you name.

### One run per step, and know its cost

The general rule rides the implement skill (`tugplug/skills/arc-implement/SKILL.md`): a checkpoint is a verdict, not a probe, so the slow layer runs once, after the step's last edit, and never as the loop you iterate in. What is true of this checkout alone:

- **Costs.** `just app-test-build` is a full `build-app` (~2 min). A per-gesture settle file (`at0696`–`at0706`) is one resume-and-settle, tens of seconds; a 20-file derived selection is 4–6 min. `tugtool apptest history <file>` carries the last recorded time, so say the number before you launch.
- **The gate.** App-test invocations serialize machine-wide behind `tugtool host gate --name apptest`. Two arcs implementing at once each wait on the other's run, and the "batch contention" that sends a session back to re-run files alone is usually the neighbour's `build-app` and cargo build. A waiting invocation prints who holds the gate; read that line before deciding anything is flaky.
- **Known reds leave the batch.** If the history shows a file red at the base and the step does not claim to fix it, run the rest and name it in the report. Carrying a known-red file into a 20-file batch spends its whole wall time on a verdict you already have.
- **Core tier once per arc.** The CORE TIER ADVISED advisory fires on any touch under `_harness/`. Answer it on the first step that changes a harness file's existing behaviour; a step that only adds a matcher nobody imports yet does not re-run it.
- **A file past its budget is stopped by the recipe.** Each file runs under a per-file budget, `TUG_APPTEST_FILE_BUDGET_SECS` (20 s unless set), enforced by `tests/app-test/scripts/run-capped.sh`; a file still running at it is stopped and recorded as `OVERTIME`, a red whose failure says where it was, and a green file that ran past the budget is `OVERTIME` too. The median of a file's recent recorded wall times (`tests/app-test/scripts/wedge-cap.ts`) is still read, for the report panel's time-left projection. The ledger skips a `STALLED` row (the old `WEDGED`) as neither a red nor a duration; the recipe writes one for each file that did not pass in a run it stopped because its GPU canary failed. Before the batch and after each file `tests/app-test/scripts/gpu-health.ts` reads the evidence, an instance's page-load stall reading in `TUG_APPTEST_STALL_DIR` or any WebKit GPU process declared unresponsive in the unified log, and evidence only makes the machine suspect: the run holds launches, lets the running files finish, and runs the canary (`tug-gpu-canary`, a page that must load, draw and snapshot inside 10 s). A pass resumes the run. A failure first repairs in place, running the canary again after each rung: it kills the GPU processes app-test instances are charged to, then, when the hung GPU process's log places the stall in CoreAudio, asks once for the administrator password to restart `coreaudiod`. Only a canary still failing after that ends the run `VERDICT: STOPPED`, naming the stage the stall was stuck in, with the reason in the ledger; a declined prompt names `sudo killall coreaudiod` to run by hand, and otherwise restart the Mac before running again. A run whose files all go `OVERTIME` far past their medians is a wedged machine, not a set of results: relaunch rather than debug the files. The 2026-10-05 core-tier run that took 91 minutes had three 5–7 s files at 17–19 min each, and this is what ends that shape.

### The output is the report

The recipe prints one progress line per file as each finishes (`n/N`, elapsed, status, counts, and a red file's first failure), then a finished report: a per-file result table, a `Diagnostics:` section carrying every `note()` the tests asked to be seen, a `Failures:` section giving each failure's message and its location in the test file, and a closing `VERDICT:` line. Per-file `bun` streams are suppressed by default (`TUG_APPTEST_STREAM=1` restores them verbatim), so a green one-file run is about twenty lines. While it runs, the running Bash block shows the latest progress line; after it, a red run's failures are named by `tugtool test last --failures` (unit suites) or the report's `Failures:` section (app-tests) — never by running it again. There is nothing a filter can extract that the summary has not already extracted.

If you do filter it, know what the filter costs: the pipeline's exit status becomes the filter's, so `just app-test X | grep -A 8 "Failures:"` on a **passing** run prints nothing and exits 1 — a green run that reads as a silent failure. A fixed `-A N` window also truncates the second failure and drops `Diagnostics:` entirely. Reading the report bare is simpler than working around either.

Want a result to compute over rather than read? `TUG_APPTEST_JSON=<path>` writes a document — verdict, totals, per-file status, failures, notes — serialized from the same arrays the text summary renders, so the two cannot drift. It never touches stdout.

The doctrine is in [tuglaws/app-test-harness.md](tuglaws/app-test-harness.md#selection-is-derived-not-remembered); the how-to is in [tests/app-test/README.md](tests/app-test/README.md#choosing-what-to-run).

## Ledger databases — never open live files with sqlite3

Never point the `sqlite3` CLI (or any non-Tug SQLite build) at the live databases under `~/Library/Application Support/Tug/` — a foreign SQLite participating in WAL recovery/checkpointing on a live ledger is a corruption vector (the 2026-07-27 incident). Use `just db-inspect <name|path> ["SQL"]`, which copies the db + WAL/shm to a temp dir and inspects the copy. In Rust, every writable ledger open goes through `tugcore::ledger_db` (enforced by the `no_ad_hoc_ledger_opens` test); shared `changes.db` schema changes require bumping `CHANGES_SCHEMA_VERSION` with a registered migration — never edit the DDL alone.

`apptest_results.db` is the machine-global record of every app-test run — one row per run, one per file in it — keyed by the **resolved base checkout**, so an arc worktree and the checkout it forked from share one history. It exists to answer one question cheaply: every red file in a `Failures:` section arrives with a `history:` line saying whether it was green before you touched it, when it last was, or that it has been red for the last N recorded runs — and, in every case, how big a batch each of those runs was, which is what tells a defect from contention (green alone and red only in batches means re-run it alone before concluding anything). The same object rides `TUG_APPTEST_JSON`. Write and read it only through `tugtool apptest record|history` (`just db-inspect apptest_results "SELECT …"` to look); recording is telemetry that never gates a run, and retention is the most recent 500 runs per checkout, pruned at record time. `TUG_APPTEST_RESULTS_DB` redirects it for test isolation.

`prompt_history.db` is the machine-global, append-only record of every prompt the user has submitted — shared top-level like `changes.db`, deliberately not per-instance, because the corpus belongs to the user rather than to an instance. Inspect it the same way (`just db-inspect prompt_history "SELECT …"`). It is the one ledger with no retention policy at all: nothing trims it, and any change that would drop, cap, or expire a row is a bug in the feature, not a tuning knob. Its schema is gated on `PRAGMA user_version` with a registered migration list in `prompt_ledger.rs` — the same regime as the other shared ledgers.

`report_gaps.db` is the machine-global record of **long Bash calls that reported nothing** — one row per foreground Bash call that ran 20 s or more and ended with no report carrying a `unit` attached to its block, holding the command's head (its first two words, read past a leading `cd … &&` or `cd …;` and environment assignments), the project, the session and the wall time. It is the feedback loop for report adoption: `tugtool report gaps` ranks the heads by count and total time, which says where the next `report unit` loop or `tugtool test run` wrap is due instead of guessing. Beside the gaps it keeps every foreground call's head and wall time in `call_times` (the most recent 20000), which is what a head's median is read from: a head whose median is under 20 s and one of whose calls ran a minute or more is listed apart as a **stalled call** — a hang, not a report due — and a gap whose latest command the runner table matches is marked **declared, still silent**. `scripts/recipe-lint.ts` adds to its hand list every `just` recipe the gaps show with a median past the threshold. The adapters it points at are `[[tugtool.report.runner]]` rows in `.tugtool/config.toml` beside tugtool's built-ins, and `tugtool report runners` lists them; the rule the model follows is in `tugplug/tool-calls.md`. It lives in `tugcore` (`tugrust/crates/tugcore/src/report_gaps.rs`) because tugtool reads it; **tugcast is the only writer**, at the `tool_result` that closes the call, and the write is telemetry — a failure is logged and never touches the call. Retention is the most recent 5000 rows, pruned at record time. The Session card does not show it: the JOBS placard once listed a session's gaps as "dark calls", and that list was removed as unactionable. Inspect it like the others (`just db-inspect report_gaps "SELECT …"`); its schema is gated on `PRAGMA user_version` with a registered migration list. `TUG_REPORT_GAPS_DB` redirects it for test isolation — set it in any harness that spawns tugcast, beside `TUG_SESSION_INDEX_DB`. The janitor removes the record under its earlier name rather than migrating it, since it was telemetry whose rows were days old at the cutover.

`semantic.db` is the **per-instance** semantic index, beside `sessions.db`: one row per passage of a source, with its text, an FTS5 shadow, and a vector from Apple's on-device NaturalLanguage models tagged with the model that made it. `tugsem-core` (`tugrust/crates/tugsem-core/`) holds what needs no IO, the chunker, the schema, cosine, fusion and reassembly, and `tugrust/crates/tugcast/src/semantic/` holds the ledger, the supervised `tugembed` client behind its spawner seam, and the ingest. **tugcast is the only writer**, and the index is an aid and never a dependency: an unopenable file leaves tugcast without it, and a missing helper leaves it lexical, with the first such failure logged once. It can always be rebuilt from its sources, so a corrupt file is quarantined and started over. A question scans its vectors in an in-memory arena, stored at eight bits, and the migration, the arena's load and the integrity check all run on the worker's pass after the launch has settled and the user is away from the keyboard and trackpad, never on the startup path; until that pass ends no search answers by meaning ([D228](tuglaws/design-decisions.md)). A source re-embeds only when its content or the live model changes, and a source's chunks never mix models. Text is scrubbed by `scrub_text` in `feeds/secret_filter.rs` before it is chunked, and a private session's text never enters: ingest refuses it, and marking a session private removes its chunks. Beside the help documents it holds three streams, all under the one `run_index` worker: each session's transcripts, whose tool output is kept for its words alone, the facts and posts of the Observer's ledger, and each open project's documents. Live work goes ahead of a catch-up, which walks the history on disk a batch at a time with a rest three times as long as the work and starts no batch while the keyboard or trackpad was touched in the last 3 s (`InputIdle`), and an `apptest-` instance runs no catch-up, because what it read would die with it. `[tugtool.semantic]` `documents` in `.tugtool/config.toml` names what a project's document stream reads; absent, that is the Briefs Directory and the paths of the `prose` surface. On a long-used machine the file may grow past a gigabyte, which its being rebuildable is what pays for. `search.semantic` is the Operator's verb across every kind; `help.search`, `facts.search` and `session.transcript`'s grep fuse BM25 and cosine by rank over their own scope and fall back to their plain search whenever the index cannot answer; and a user's question carries a `RELATED HISTORY` section of its nearest passages, which an Observer wake never does. `just operator-eval` scores the Operator against the help documents and, apart, against a fixture of recorded history, through `tugcast operator-ask`, on real model turns, so it is not in `just ci`; run it after touching what the Operator retrieves from. Inspect the ledger with `just db-inspect <path>`. `TUG_SEMANTIC_DB` redirects it for test isolation — set it in any harness that spawns tugcast, beside `TUG_SESSION_INDEX_DB`.

`session_index.db` is the machine-global index of **where sessions live** — one row per session segment, carrying only the facts needed to *find* it (uuid, line, callsign, project dir, recording instance, title). It exists because `sessions.db` is per-instance and a callsign is unique only within one of those, so a reference to a session another instance recorded, or one in a project this instance has never opened, is otherwise unanswerable; the index is what lets such a reference resolve to "elsewhere on this machine" rather than to nothing. Instance isolation of `sessions.db` is untouched — the index holds the finding facts and never the session's truth. It lives in `tugcore` (`tugrust/crates/tugcore/src/session_index.rs`), not tugcast, because tugtool reads it and cannot link tugcast. **tugcast is the only writer**, at spawn, rename, auto-title and trash, and its writes are telemetry-grade: a failed index write is logged and never fails the ledger operation it rides. Every other reader opens read-only, where a missing file or table is an empty answer rather than an error. Inspect it like the others (`just db-inspect session_index "SELECT …"`); its schema is gated on `PRAGMA user_version` with a registered migration list, the same regime as `prompt_history.db`. `TUG_SESSION_INDEX_DB` redirects it for test isolation — set it in any harness that spawns tugcast or tugtool, or the run writes rows the user's real instances will resolve as real sessions.

## Instance data dirs are user state — nothing deletes them

`~/Library/Application Support/Tug/instances/<id>/` holds that instance's workspaces (tugbank), session ledger, refs and drafts. On 2026-10-21 an app-test run's `tugtool host sweep --yes` deleted the live `release-main` dir because its Release bundle was momentarily absent, and nothing could bring the workspaces back ([D218](tuglaws/design-decisions.md)). So: `host sweep`, `instance prune` and the janitor reclaim only ephemeral `apptest-*` dirs, and a dev/release dir is never an orphan whatever its bundle-path marker says. The one explicit door is `tugtool host instance remove <id>`, which confirms and then retires the dir by rename under `Tug/retired/` instead of deleting it. Never add a `remove_dir_all`, `rm -rf` or `trashItem` over an instance dir to a script, a recipe or a startup path; a test that needs one gone names its own `apptest-*` id. The callsign half is guarded too: the machine-wide `session_index.db` outlives any one ledger, so a scan that meets a transcript revives the line it remembers, and `SessionLedger::open` runs `repair_lines_from_index` so a rebuilt ledger wears the user's callsigns, not fresh ones.

## Editing repo files from the shell

The contract — the order of preference, the edit program, and the `edit`/`probe`/`run` verbs — ships in `tugplug/file-editing.md` and rides every session's system prompt. That file is the source, and it is written for any project. What is true of this checkout alone:

- The grammar that decides whether a shell command can be attributed is `tugchanges-core::shell_ops` (`tugrust/crates/tugchanges-core/src/shell_ops.rs`), and the gate that denies the shapes it proves unreadable is `tugtool hook pre-tool-use`. The edit-program language is specified in [tuglaws/tugedit.md](tuglaws/tugedit.md).
- The probe shape this repository reaches for is an app-test behind a patch: `tugtool file probe --patch p.diff -- just app-test at0287-….test.ts`.
- **`file probe` advances the mtime, and the corollary is yours to keep.** A source reading older than the artifact built from it is the one staleness direction cargo cannot see, so a build inside a hand-rolled revert leaves stale artifacts behind a clean-looking tree. If you put bytes back by hand, `touch` the files, or the next `cargo build` prints `Finished` having compiled nothing.

## Tugdeck — Theme Token Files

Theme tokens live in `tugdeck/styles/themes/*.css` — `ironclad`/`caravel`/`barque`/`galleon`/`collier`/`trireme`/`argosy`/`frigate`/`clipper`/`cog` (dark ships) and `sloop`/`ketch`/`skiff`/`kayak`/`pinnace`/`punt`/`dory`/`canoe`/`yawl`/`launch` (light boats). These are hand-authored CSS files — there is no generation script. Edit them directly when adding or tuning tokens. Each theme is one tint hue over a shared tone skeleton; see `tuglaws/theme-engine.md` for the authoring doctrine. Validate contrast with `bun run audit:theme-contrast` (no theme may exceed the `ironclad` accessibility budget). Register new themes in `SHIPPED_THEME_NAMES` (`tugdeck/src/action-dispatch.ts`).

## AskUserQuestion — shape and affordances

The shape — 1–4 questions per call, 2–4 options per question, fixed upstream by Claude Code's own schema — ships in `tugplug/engines/claude/ask-user-question.md` and rides every Claude Code session's system prompt. What is true of this checkout alone is the Tug-side handling: the Session card's question dialog (`tugdeck/src/components/tugways/chrome/session-question-dialog.tsx`) renders any number of options with no cap of its own, and `AskUserQuestionToolBlock` (`tugdeck/src/components/tugways/cards/blocks/ask-user-question-tool-block.tsx`) detects the upstream `InputValidationError` and mounts a salvage path so an overflowing call can still be answered.

## Tugdeck — Tuglaws

Before implementing any tugways/tugdeck code, verify against the [Tuglaws](tuglaws/tuglaws.md) and [Design Decisions](tuglaws/design-decisions.md). Critical laws:

1. **One `root.render()`, at mount, ever.** [L01]
2. **External state enters React through `useSyncExternalStore` only.** [L02]
3. **Use `useLayoutEffect` for registrations that events depend on.** [L03]
4. **Appearance changes go through CSS and DOM, never React state.** [L06]
