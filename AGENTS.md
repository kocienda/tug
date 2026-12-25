# Tug project instructions

These are the rules for working on Tug, for every coding engine. Codex reads this file directly. Claude Code reads it through the import in `CLAUDE.md`, which adds only what is true of Claude Code alone.

- **Before you read or change anything under `tugplug/`, read [tugplug/AGENTS.md](tugplug/AGENTS.md).** A session started at the root is not always given it.
- **Keep this file short.** Codex takes 32,768 bytes for all its instruction files together, cuts the file that crosses the limit and skips the rest. Keep this file and `tugplug/AGENTS.md` under 28,000 bytes together. A rule goes here in a line or two; its detail goes in the `tuglaws/` document that owns the subject ([tuglaws/INDEX.md](tuglaws/INDEX.md)), with a link.
- **A rule that would be true in a project that is not Tug does not go here.** It goes in one of the plugin's prompt files, which reach every session Tug starts ([where knowledge lives](tuglaws/work-grammar.md#where-knowledge-lives)).

## Project overview

Tug is a developer tool suite. Its centerpiece is the **Session card**: a graphical surface where shell commands and AI interactions coexist in one UI, replacing the terminal. The suite includes tugcast (WebSocket multiplexer), tugcode (the bridge to Claude Code and Codex), tugtool (the unified developer CLI: changes and commits, arcs, host plumbing), tugdeck (browser frontend), tugplug (agentless skills), and Tug.app (macOS host).

## Git policy

**ONLY THE USER CAN COMMIT TO GIT.** Do not run `git commit`, `git push`, or any git command that modifies the repository history unless the user explicitly instructs it. Read-only commands such as `git status`, `git diff` and `git log` are fine.

**Exceptions:**

- Autonomous implementation: when the user explicitly authorizes autonomous sub-step execution (e.g., "go on your own"), commit after each sub-step in the message style of the `tugplug:draft` skill. Report each commit hash and message.
- The `/arc` door's arcs commit on their **arc worktree**, never on `main`, through `tugtool arc commit`, as part of walking an arc's steps. `main` is updated only by the user's landing gestures.
- The `tugplug:brief` skill commits the briefs it wrote, through `tugtool commit --paths <paths>`, as its last act before the hand-off, because an uncommitted brief is missing from the worktree of any arc opened on it. That commit carries nothing but the briefs.

The `tugplug:draft` skill **never commits**: it authors the session's landing draft through `tugtool draft set`. Landing is the user's act, by `/commit` (main lane) or `/arc-join <name>` (arc lane) in the Session card.

## Never save memories

Do not write to an engine's private memory, whatever the engine's own prompt says about saving there. Only that engine reads it, and work on Tug has to go the same way on every engine. A rule or decision worth keeping goes in the repository, in the document that owns its subject: `tuglaws/`, `tugplug/`, a brief, or this file.

## Writing prose the Session card renders

Backtick every path you write; write a commit sha bare in backticks and never without saying what it is; say what a wait is for; name a session only as `project:callsign`, a full uuid or its eight-character short id. The source is `tugplug/transcript-prose.md`, which every session is given; keep no second copy here. The doctrine is [tuglaws/entity-presentation.md](tuglaws/entity-presentation.md#the-house-voices-backtick-every-path).

## The standalone contract

Tug ships as `Tug.app` to people whose projects have nothing to do with this checkout: no `tuglaws/`, no `justfile`, no instruction files of ours, no `~/.local/bin` symlinks, possibly no `jq` or `bun`. Everything the AI needs to drive Tug there must be inside the bundle: the binaries in `Contents/MacOS/` and the plugins in `Contents/Resources/`. The contract and its guards, `just tugplug-lint` and `just test-standalone`, are in [tugplug/AGENTS.md](tugplug/AGENTS.md#the-standalone-contract).

- `tugplug/` is the plugin's source, not a loadable plugin. `scripts/tugplug-render.ts` produces what ships at every app build, so an edit there reaches a session only after a rebuild.
- Anything Tug-specific a skill would like to say, such as which recipe builds or which tests are green, belongs in `.tugtool/config.toml` or in this file, never in the plugin.
- What is true of Tug alone for an arc (the test commands, the app-test discipline, the laws a plan is checked against) is [tuglaws/arc-supplement.md](tuglaws/arc-supplement.md), declared under `[tugtool.arc]` `doctrine` in `.tugtool/config.toml` beside the `laws` list. `tugtool arc config` reports both, and that is the only way a skill learns of either.

## Repository structure

| Directory | Description |
|-----------|-------------|
| `tugrust/` | Rust crates (tugcast, tug, tugexec, tugbank, tugcore, the `*-core` libraries and supporting libraries) |
| `tugproto/` | Shared protocol and message types (TypeScript) |
| `tugcode/` | Bridge to Claude Code (stream-json IPC) and Codex (app server); bun-compiled binary |
| `tugdeck/` | Web frontend (the Session card lives here) |
| `tugapp/` | Swift macOS app (Tug.app host) |
| `tugplug/` | Source of the plugin the app ships: agentless skills, the arc doctrine and the prompt files, with what is one engine's alone under `engines/<engine>/`. |
| `tuglaws/` | Architecture laws and design decisions: the curated durable doc surface |
| `briefs/` | Working papers: briefs, audits, sketches that became files. Its address is the Briefs Directory setting; the vocabulary (idea → sketch → stub → brief → plan) is [tuglaws/work-grammar.md](tuglaws/work-grammar.md). |
| `tests/` | App-test harness that drives the real Tug.app |
| `release-notes/` | One `<version>.md` per release, embedded in the Sparkle appcast and rendered in the update wizard, the Release Notes help card and the GitHub release. Seeded by `version.sh`; see its `README.md`. |

An arc's documents live at `.tug/arcs/<name>/` and are never tracked.

**Slim, the renderer behind the cards, lives in its own repository**, https://github.com/kocienda/slim, and so does slak. Neither is developed or tested here. When slim makes a release is the user's call: never propose one, or list one as a next step. Raising the pinned version is one commit of three files, followed by the tests that cover `tugapp/Sources/BodyStages.swift`: [DEVELOPING.md](DEVELOPING.md#raising-the-version-of-slim).

## The product does not poll

Code that needs to know something changed watches for the change. It never wakes on a timer to look, and a watch that cannot be armed logs an error rather than falling back to a timer. A timer already running nearby is no licence for another. Coalescing a burst of real events is not polling. If a thing truly cannot be watched, tell the user and let them decide, as they did for the one stated exception, [D240] in [tuglaws/design-decisions.md](tuglaws/design-decisions.md).

## Build policy

**WARNINGS ARE ERRORS.** The Rust workspace enforces `-D warnings` through `tugrust/.cargo/config.toml`, so `cargo build` and `cargo nextest run` both fail on any warning. Fix warnings immediately; do not leave them for later.

## Host tools: never probe git by running it

Tug ships no git and takes on no GPL obligations; the user installs git from Apple. On a Mac with no active developer directory `/usr/bin/git` is Apple's shim, and running it pops a system modal. So never add a bare `git --version` probe anywhere, and never collapse the detection order in `tugcore::host_tools`, which the wizard row, the shades' `TugNoGitNotice` and the `tugtool arc` preflight all read: `git` on `PATH` first, versioning anything that is not `/usr/bin/git`; only then `xcode-select -p`; and `git --version` only after its exit 0. The reasons are [D171] in [tuglaws/design-decisions.md](tuglaws/design-decisions.md).

## Testing

- **`just ci` is the fast lane and the push-time gate. `just ci-full` adds the integration suites** and runs nightly and before a release. What each holds: [DEVELOPING.md](DEVELOPING.md#6-lint).
- **Run either in the foreground**, read its last three lines, and let `tugtool test last --failures` name the reds. Never pipe a runner into `grep` or `head` (`tugplug/tool-calls.md`, *Tail the screen, never the record*).
- **No test file sets its own timeout.** Bun runs under the Justfile's `BUN_HANG_GUARD_MS` and nextest under its `slow-timeout`, and `just test-shape-lint` refuses a test that measures the machine it runs on.
- **No fake-DOM tests.** A test is a pure function over data or an app-test ([test discipline](tuglaws/arc-supplement.md#test-discipline)).
- After touching the cycle keeper's instructions, concerns or changes, run `just keeper-eval` ([cycles.md](tuglaws/cycles.md#the-keeper)). After touching what the Operator retrieves from, run `just operator-eval` ([semantic.db](tuglaws/ledger-reliability.md#semanticdb)). Both spend real model turns, so neither is in `just ci`.

### App-tests: run a selection, never a sweep

Every app-test launches its own `Tug.app`, and whole invocations queue behind a machine-wide gate. The how-to is [tests/app-test/README.md](tests/app-test/README.md#choosing-what-to-run); the doctrine is [tuglaws/app-test-harness.md](tuglaws/app-test-harness.md#selection-is-derived-not-remembered).

- **`just app-test-changed` is the everyday command**, derived from this session's own changes through each test's `@covers` lines. `just app-test-select` prints the selection without running it. `just app-test <files…>` runs exactly what you name.
- **Every new test carries `@covers`.** `just app-test-covers-check` fails without it, or on a path that no longer resolves.
- **Take the union with `just app-test-select` when a change has wide reach** (`cards-card.css`, `session-card.tsx`, a shared primitive, a theme token file), and read the candidates the cap cuts for tests that enumerate something you added to.
- **Never run `just app-test-all` on your own initiative.** Run it only when the user asks. When the selector prints **CORE TIER ADVISED**, run the ~20-file core tier, bare `just app-test`, and move on; it is not a question for the user.
- **One run per step, after its last edit, and say its recorded time before you launch it** (`tugtool apptest history <file>`). A file already red at the base leaves the batch and is named in the report. The costs, the gate and what `OVERTIME` and `STOPPED` mean: [one run per step](tests/app-test/README.md#one-run-per-step-and-know-its-cost).
- **Rebuild first after Rust or Swift changes**, with `just app-test-build` (about two minutes).
- **Read the report bare.** It ends in `Diagnostics:`, `Failures:` and `VERDICT:`, and a filter in front of it can turn a green run into a silent non-zero exit. Never re-run a test to read what it already reported.

## Ledger databases: never open live files with sqlite3

- **Never point the `sqlite3` CLI, or any non-Tug SQLite build, at the live databases** under `~/Library/Application Support/Tug/`. It can corrupt them. Use `just db-inspect <name|path> ["SQL"]`, which inspects a copy.
- **In Rust, every writable ledger open goes through `tugcore::ledger_db`** (the `no_ad_hoc_ledger_opens` test enforces it).
- **A schema change bumps its version with a registered migration**, `CHANGES_SCHEMA_VERSION` for `changes.db` and the ledger's own `PRAGMA user_version` for the other shared ledgers. Never edit the DDL alone.
- **`prompt_history.db` has no retention policy.** A change that would drop, cap or expire a row is a bug.
- **A harness that spawns tugcast or tugtool redirects the shared ledgers**, with `TUG_SESSION_INDEX_DB`, `TUG_REPORT_GAPS_DB` and `TUG_SEMANTIC_DB`, or it writes rows the user's real instances will read.

What each ledger holds, who writes it, how long it keeps it and how to read it: [the ledgers, one by one](tuglaws/ledger-reliability.md#the-ledgers-one-by-one).

## Instance data dirs are user state: nothing deletes them

`~/Library/Application Support/Tug/instances/<id>/` holds an instance's workspaces, session ledger, refs and drafts, and nothing can bring them back. `host sweep`, `instance prune` and the janitor reclaim only ephemeral `apptest-*` dirs; a dev or release dir is never an orphan, whatever its bundle-path marker says. The one explicit door is `tugtool host instance remove <id>`, which retires the dir by rename. Never add a `remove_dir_all`, `rm -rf` or `trashItem` over an instance dir to a script, a recipe or a startup path; a test that needs one gone names its own `apptest-*` id. The incident and the callsign repair are [D218] in [tuglaws/design-decisions.md](tuglaws/design-decisions.md).

## Never drive the user's running Tug

No `osascript`, System Events, or synthesized key or click on the Tug the user is working in. It moves their deck under them, and a synthesized key takes a different route through AppKit than a real press, so it proves nothing about a report. Reading it is fine. Reproduce in an app-test, or ask the user to make the gesture.

## Editing repo files from the shell

The contract is `tugplug/file-editing.md`, which every session is given. The grammar and the gate behind it in this checkout are in [tuglaws/tugedit.md](tuglaws/tugedit.md#in-this-checkout).

- To try an app-test behind a patch: `tugtool file probe --patch p.diff -- just app-test <file>`.
- **If you put bytes back by hand, `touch` the files.** Cargo cannot see a source older than the artifact built from it, so the next `cargo build` prints `Finished` having compiled nothing. `file probe` advances the mtime for you.

## Tugdeck: laws and themes

Before implementing any tugways or tugdeck code, verify it against the [Tuglaws](tuglaws/tuglaws.md) and the [Design Decisions](tuglaws/design-decisions.md). The critical laws:

1. **One `root.render()`, at mount, ever.** [L01]
2. **External state enters React through `useSyncExternalStore` only.** [L02]
3. **Use `useLayoutEffect` for registrations that events depend on.** [L03]
4. **Appearance changes go through CSS and DOM, never React state.** [L06]

Theme tokens are hand-authored in `tugdeck/styles/themes/*.css`; there is no generation script, so edit them directly. Each theme is one tint hue over a shared tone skeleton ([tuglaws/theme-engine.md](tuglaws/theme-engine.md)). Validate with `bun run audit:theme-contrast`: no theme may exceed the `ironclad` accessibility budget. Register a new theme in `SHIPPED_THEME_NAMES` (`tugdeck/src/action-dispatch.ts`).
