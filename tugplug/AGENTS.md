# Tugplug plugin instructions

These are the rules for changing the plugin Tug ships, for every coding engine. This file and `CLAUDE.md` beside it are guidance for this repository: neither ships, and no session on a user's machine loads them. The root [AGENTS.md](../AGENTS.md) applies here too, and the two share one size limit, stated there. What each skill and each prompt file does is described in [tuglaws/plugin.md](../tuglaws/plugin.md).

## Skills

The plugin ships **agentless, main-loop-driven** skills. There are no sub-agents, no per-step database and no contracts between agents; that orchestration is retired whole.

- **A skill is `started-by: user` unless it has earned the exception.** They are gestures the user makes, and a model that reached for `/arc` on its own would be starting work nobody asked for. `brief`, `cycle`, `viz` and `explain` are the four a model may start, because the user asks for each in plain words and none of them starts work ([why each qualifies](../tuglaws/plugin.md#who-may-start-a-skill)).
- **An arc has one door, `/arc`.** It always opens on a brief. The shape, plain or planned, is decided at the door and read from the documents it leaves; `tugtool arc run <name>` takes no flag.
- **The four stage skills, `arc-devise`, `arc-review`, `arc-implement` and `arc-audit`, are not doors.** Each refuses to run outside an arc, raises no dialog, and leaves a stamp or a mark as its whole product. There is no one-stage arc.
- **A stage is handed its coordinates and never derives them.** Its prompt carries a `where` line composed by the runner, so no stage skill probes for its arc or reports having found one.
- **The shared working discipline is in the [arc doctrine](doctrine/arc-work-doctrine.md)**, not in the skills. Every arc skill reads it at `{{plugin-dir}}/doctrine/arc-work-doctrine.md` and states only its own flow.
- **An arc's documents live at `<repo>/.tug/arcs/<name>/`** and are addressed by the arc's **name** on every verb. No skill chooses, declares or asks for a directory. They are gitignored. Once a worktree exists it is the **only** working root for code: every operation uses an absolute path into it, and nothing is written to the base checkout until the landing.
- **`draft` never commits**, and only `brief` commits what it wrote: the briefs and nothing else.
- A skill about this repository alone does not belong here. `mockup-card` is about `tugdeck/src/mockups/`, so it lives at `.claude/skills/mockup-card/` and never ships.

## The source and the plugin made from it

**This directory is the source of the plugin, not the plugin.** Skills, the doctrine, the skeletons, the rubric and the prompt files are written here once, in Tug's own words. `scripts/tugplug-render.ts` produces from them what each coding engine loads: Claude Code's plugin and Codex's skill folder. Neither engine can load this directory as it stands.

**A skill is defined in `skills/<name>/SKILL.md`.** Its settings come first, between two `---` lines, one to a line, and its text follows. `name`, `description` and `started-by` are required, and a setting not listed here is refused with its file and line.

| Setting | Says | In Claude Code's `SKILL.md` | For Codex |
|---|---|---|---|
| `name` | The skill's name, the same as its directory | `name` | `name` |
| `description` | What the skill does, and when to reach for it | `description` | `description` |
| `argument-hint` | What may be typed after the command | `argument-hint` | `skills.json` |
| `started-by` | `user`, or `user-or-model` when the model may start it from plain words | `user` becomes `disable-model-invocation: true` | `agents/openai.yaml`, where `user` becomes `allow_implicit_invocation: false` |
| `stage` | `true` on a stage of an arc | nothing | `skills.json` |
| `may` | The abilities granted while the skill runs | `allowed-tools` | `skills.json` |
| `must-not` | The abilities refused while it runs | `disallowed-tools` | `skills.json` |

`skills.json`, at the root of Codex's folder, holds every skill's settings in Tug's words, for what Codex has no setting for and Tug applies itself.

An **ability** is Tug's word for something an engine's tools do, such as `run-commands`, `edit` or `ask-user`. The list is `ABILITIES` in the renderer, and each engine has a table from it to its own words.

**Two placeholders stand where engines differ.** `{{plugin-dir}}` is the plugin's own directory, and `{{tool:<ability>}}` is the engine's name for the tool with that ability. They work in every markdown file that ships. One the renderer or the engine's table does not know stops the build. There are no conditionals. Claude Code fills in its plugin's directory when it loads a skill; Codex fills in nothing, so there the value is `$TUG_CODEX_PLUGIN_DIR`, which the Codex session has to be started with.

**What belongs to one engine sits in `engines/<engine>/`**: the ability table and placeholder values in `engine.json`, the manifest (`.claude-plugin/`, or `.codex-plugin/`, whose name is what makes Codex call the skills `tugplug:<name>`), Claude Code's `hooks/`, and the prompt files about one engine's own tools, which spell those tools by name because nothing in `engines/` is filled in. Everything there but `engine.json` lands at the root of what is produced, so the hook runs at `hooks/pre-tool-use.sh` and is edited at `engines/claude/hooks/pre-tool-use.sh`.

**Everything else that ships goes to both engines.** So a passage true of one engine alone belongs in that engine's directory, and each prompt file there is named in [the divergence list](../tuglaws/engine-divergences.md).

**Both are produced when Tug is built and neither is committed.** The Xcode build and `tugrust/scripts/build-app.sh` render them into the app, at `Contents/Resources/tugplug/` and `Contents/Resources/tugplug-codex/`, so an edit here reaches a session only after the app is rebuilt. Nothing is rendered on a user's machine. Tests that need a loadable plugin render their own.

```bash
bun scripts/tugplug-render.ts --check                    # render both in memory, naming every fault
bun scripts/tugplug-render.ts --out <dir>/tugplug        # write Claude Code's to a directory
bun scripts/tugplug-render.ts --out <dir>/tugplug-codex  # write Codex's
bun scripts/tugplug-render.ts --compare <rev>            # Claude Code's, against a revision whose tugplug/ was itself the plugin
```

**A skill's command is `tugplug:<name>` on every engine** ([slash commands](../tuglaws/slash-commands.md#command-names)).

**Two checks keep the source honest**, both part of `just lint`. `just tugplug-lint` refuses a `CLAUDE_*` variable, an engine's tool name or Claude's own name outside `engines/`; text that has to name Claude Code is on the short `EXCEPTIONS` list in `scripts/tugplug-lint.ts`, each with its reason. `scripts/tugplug-stages.ts` fails when the deck's unlisted commands or the wheel's prompts disagree with the skills marked `stage: true`.

## The standalone contract

Tug ships as `Tug.app`, and the only files a user's session can count on are the ones inside that bundle: the binaries in `Contents/MacOS/` (`tugtool`, `tugcode`, `tugcast`, …) and the plugin at `Contents/Resources/tugplug/`, with Codex's beside it at `tugplug-codex/`. A user's project has no `tuglaws/`, no `justfile`, no instruction files of ours and no source checkout, and the machine may have no `jq`, no `bun`, and no `~/.local/bin` symlinks. So the plugin depends on nothing outside itself and the bundle:

- **Hooks are answered by `tugtool`.** `engines/claude/hooks/pre-tool-use.sh` finds the binary (PATH, which the app seeds with the bundle's `Contents/MacOS/`; then beside the plugin; then `TUG_BUNDLE_PATH`) and pipes the payload to `tugtool hook pre-tool-use`. No `jq`, no other tool. When no binary can be found the hook says so through a `systemMessage` rather than going quiet.
- **Skills never name `tuglaws/`.** The doctrine, the devise skeleton and the plan review rubric ship in the plugin and are read at `{{plugin-dir}}` paths. What a project adds, its doctrine supplement and its law documents, it declares in `[tugtool.arc]` `doctrine` and `laws`, and a skill reads only what `tugtool arc config` reports.
- **Skills never name this repository's build or tests.** Those are the project's to declare in `.tugtool/config.toml` (`[tugtool.arc]` `build`, `post_create`, and the surfaces `tugtool arc verify` runs); the skill relays what `tugtool arc config` says.
- **No `just`, no commit hashes, no `tugdeck/` or `tugrust/` paths, no `/Users/`.** `just tugplug-lint` refuses each of these in the source and in both renderings, and `just test-standalone` renders the plugin and drives its real hook script and the real `tugtool arc` verbs from a scratch project with an empty PATH and a fresh HOME.

**This file and `CLAUDE.md` are the two the lint exempts, deliberately.** They are *about* the contract, so they have to be able to name the guards, the recipes and the paths a reader needs, every one of them a string the lint refuses. The renderer leaves both out of what ships, so the exemption costs nothing.

## The prompt files

The markdown files at this directory's root, other than this one and `CLAUDE.md`, are not documentation: they are **prompt**. `tugcode` reads them as rendered in the bundle and gives them to every session: Claude Code's as an addition to the system prompt at every spawn, in the order of `PLUGIN_PROMPT_FILES`, and Codex's as the thread's developer instructions, in the order of `CODEX_PROMPT_FILES` (`tugcode/src/spawn-config.ts`). Codex keeps the instructions a thread started with, so an edit reaches only threads begun after it. An absent file is a logged state rather than an error.

Given to both engines: `work-grammar.md`, `file-editing.md`, `transcript-prose.md`, `tool-calls.md`, `session-references.md`, `arc-references.md`, `landings.md`, `arc-binding.md`, `working-rules.md`, `graphics.md`, `diagrams.md`, `answer-figures.md`, `run-offers.md`, `prompt-offers.md`, `arc-statements.md`. Claude Code's alone, in `engines/claude/`: `claude-code-tools.md` and `ask-user-question.md`. Codex's alone, in `engines/codex/`: `asking-questions.md`. What each one covers, and which tests hold it: [the prompt files](../tuglaws/plugin.md#the-prompt-files).

**The rule they exist to serve: anything the model must know to drive Tug correctly ships in the bundle, and reaches the session through the system prompt or a skill.** A rule that lives only in this checkout's `AGENTS.md` holds only here, which for a rule about driving Tug is the same as not holding. The test for a new paragraph in the root file is one question: *would this be true in a project that is not Tug?* A yes means it belongs in a prompt file, and the checkout keeps only its residue plus a pointer. The doctrine is [where knowledge lives](../tuglaws/work-grammar.md#where-knowledge-lives).
