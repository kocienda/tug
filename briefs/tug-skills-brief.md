<!-- tug-brief: e13caec5 -->
# Tug's skills, defined by Tug

**Purpose:** Tug's skills are Tug's own extensions, but they are written as a Claude Code plugin. This brief settles giving them a form of Tug's own, from which the Claude plugin is produced, so that a second engine can be given the same skills.

---

## Purpose {#purpose}

The question came up while preparing arcs on Codex, entry 2 of this cycle. Asked whether Codex should get translated copies of the skills, the user said on 2026-12-22: "It seems to me that these skills should be tied more to tug, since they're custom, and are not available in Claude in any way. These are tug extensions, and that's the way that they should be modeled."

Two models were put forward: Tug defines each skill and each engine loads it in its own form, or Tug puts a skill's text into the prompt and the engine never knows it is a skill. The user chose the first: "The clear winner. Let's brief this skills refactoring first."

This work is done with Claude Code alone, and nothing a Claude session is given changes. Arcs on Codex follows it in a brief of its own.

---

## Evidence {#evidence}

Read from the tree at `cb5d8a3f9` on 2026-12-22. Nothing was run against either engine for this brief.

**[F01] There are ten skills, and their settings are Claude Code's.** `tugplug/skills/` holds `arc`, `arc-devise`, `arc-review`, `arc-implement`, `arc-audit`, `brief`, `cycle`, `draft`, `explain` and `viz`. Each `SKILL.md` opens with some of Claude's keys: `name`, `description`, `argument-hint`, `disable-model-invocation`, `allowed-tools`, `disallowed-tools`. The model may start four of them: `brief`, `cycle`, `explain` and `viz`. `draft` names tools it may not use and none it may. **(verified)**

**[F02] The text itself leans on Claude in few places.** `${CLAUDE_PLUGIN_ROOT}` appears 13 times across the skills and the doctrine. A search for tool names in backticks found one to four in each skill, mostly `Read`, `Task` and `AskUserQuestion`. The count is a floor: a tool named without backticks was not counted. **(verified, by search)**

**[F03] The prompt files share the problem.** `PLUGIN_PROMPT_FILES` in `tugcode/src/spawn-config.ts` names fifteen files at the plugin's root. A Claude session is given all of them. A Codex session is given the eight in `CODEX_PROMPT_FILES`, and the other seven are held back because they name Claude's tools or the arc machinery. Both engines read them from the same plugin directory. **(verified)**

**[F04] The bundle's plugin is a plain copy of the source.** A build phase in `tugapp/Tug.xcodeproj/project.pbxproj` copies `tugplug/` to `Contents/Resources/tugplug`, and `resolvePluginDir` in `tugcode/src/spawn-config.ts` finds it there, beside the binary, or at `TUG_PLUGIN_DIR`. The skills reach the bundle's `tugtool` by a path relative to that place, and so does `resolveTugtool` in `tugcode/src/codex/home.ts`. **(verified)**

**[F05] Several tools take the source directory to be a loadable plugin.** The Rust test harness sets `TUG_PLUGIN_DIR` to `tugplug` (`tugrust/crates/tugcast/tests/common/mod.rs`). `just capture-claude-capabilities` runs over the same directory and refuses to start while it has uncommitted changes. `tugplug/__tests__/standalone.test.ts` copies it into a bundle-shaped directory. `scripts/tugplug-lint.ts` reads every `.md`, `.sh` and `.json` file in it except its `CLAUDE.md`. **(verified)**

**[F06] More code names files under `tugplug/`.** A search found such paths in `tugrust/crates/tugchart-core/src/forms.rs`, `tugrust/crates/tugarc-core/src/statement/parse.rs`, `tugrust/crates/tugtool-core/src/plan.rs`, `tugcode/scripts/benchmark-context-tokenizer.ts`, `tests/app-test/at0750-live-hook-node-test.test.ts` and others. Which of them open the file and which only mention it was not read. **(found by search)**

**[F07] `tugplug:<name>` is the name Tug already uses for its commands.** The deck turns a bare `/arc` into `/tugplug:arc` before sending (`canonicalizeBareCommandLine` in `tugdeck/src/lib/slash-supported.ts`), and the wheel composes `/tugplug:arc-implement …` (`tugrust/crates/tugcast/src/wheel/prompt.rs`). The deck's rule lets a skill of the user's own win when they type its exact name, so a bare `/brief` is not always Tug's and the qualified name always is. **(verified)**

**[F08] Replay depends on that spelling.** tugcast records each prompt the wheel sends in `wheel_prompts`, and `tugcode/src/replay.ts` matches those rows against the text in the transcript to tell the wheel's prompts from the user's. `tugdeck/src/lib/wheel-turn.ts` recognises a stage by the same `/tugplug:arc-…` text. **(verified)**

**[F09] Facts about a skill are repeated in code.** The deck's `UNLISTED_SLASH_COMMANDS` lists the four stage skills so the popup does not offer them, and the wheel spells the same four in its prompts. Nothing found holds either list to the skills themselves. **(lists verified; the absence of a check rests on search)**

**[F10] Codex can load a skill folder, and its schema shows no tool limits for one.** A `SKILL.md` in a Codex home ran in the 0.179.0 capture, invoked as `$name` and as a `skill` input item. The schema also has `skills/extraRoots/set`, which was not exercised. Its `SkillMetadata` carries a name, a description, a scope and dependencies, and nothing that limits tools or says who may start the skill. Codex may read such settings from files the schema does not describe. **(capture and schema verified; the last sentence is not)**

---

## Decisions {#decisions}

**[B01] Tug defines each skill once, and the Claude plugin is produced from the definition.** The definition is the only copy anyone edits. The user chose this over having Tug deliver a skill's text itself, because engines keep doing what they do well: starting a skill from plain words and applying its settings. Two hand-kept copies would drift.

**[B02] A Claude session is given exactly what it is given today.** The produced plugin is compared, file by file and byte for byte, with `tugplug/` as it stood where the arc began. The one permitted difference is `tugplug/CLAUDE.md`, which documents the plugin for this repository and is loaded by no session. This is what makes the refactor safe to land: the skills are prose, and no test could say whether reworded prose still works. A sentence that wants improving is improved in later work.

**[B03] A definition says what a skill is in Tug's terms.** It stays one markdown file per skill, with settings at the top and the text beneath, and the settings are:

| Setting | What it says |
|---|---|
| name, description, argument hint | as today |
| who may start it | the user alone, or the model too |
| whether it is a stage | a stage is started by the wheel and is not offered in the popup |
| what it may do | abilities allowed without asking, such as run commands, read, search, write, edit, use the web, ask the user |
| what it must not do | abilities refused, such as start a sub-agent or ask the user |

The last two stay separate because the skills use them separately today ([F01]). An ability is Tug's word, and each engine has a table from abilities to its own tool names.

**[B04] The text uses a small, fixed set of placeholders where engines differ.** They cover the plugin's own directory and the engine's name for an ability's tool ([F02]). A placeholder the renderer does not know, or one the engine has no value for, stops the build with the file and line. There are no conditionals: a skill whose text would need a branch per engine is a question for the Codex work, not a feature of the format.

**[B05] The doctrine, the skeletons, the rubric and the prompt files go through the same renderer.** They are Tug's words too, and the prompt files are held from Codex largely over names a placeholder can supply ([F03]). Which files Codex is given does not change here. The eight it reads today come out unchanged, so a Codex session is also given what it is given now.

**[B06] What belongs only to Claude Code sits in a place of its own.** The plugin manifest, `hooks/hooks.json` and the table from abilities to Claude's tools move into one directory for that engine within `tugplug/`. Adding Codex is then adding a directory beside it. The hook script and `tugtool hook pre-tool-use` do not change.

**[B07] The plugin is produced when Tug is built, is not committed, and lands where it lands today.** The bundle still has `Contents/Resources/tugplug`, so every path that leads to it or out of it holds ([F04]). Nothing is rendered on the user's machine. A build must never ship a stale rendering: the bundle's copy step renders for itself or refuses an output older than its source. The renderer is a bun script beside `scripts/tugplug-lint.ts`, since the plugin's lint and tests are already bun.

**[B08] Everything that needs a loadable plugin is given the produced one.** That is the Rust harness, the capabilities capture, the standalone test, and whichever sites of [F06] open a file. The capture keeps its refusal to run over uncommitted changes in the source.

**[B09] `tugplug:<name>` is declared to be Tug's name for a command, on every engine.** It matches Claude's plugin namespace, so Claude receives it as it is, and another engine's adapter will turn it into its own form. The wheel, the deck, the recorded prompts and every saved transcript keep their spelling ([F07], [F08]). `tuglaws/slash-commands.md` states the rule.

**[B10] Facts repeated in code are checked against the definitions.** A test fails when the deck's list of stage skills, or the stages the wheel names, disagree with the skills marked as stages ([F09]).

**[B11] The lint keeps engine names out of the source.** `just tugplug-lint` refuses a `CLAUDE_*` variable or a Claude tool name anywhere in `tugplug/` outside the engine's own directory. The standalone rules go on applying, and are run over the produced plugin as well, since that is what ships. A sentence that must name Claude Code itself stays, on a short list in the lint with a reason for each.

---

## Open Questions {#open-questions}

None that hold up this work. One is left for the Codex brief: whether a skill's limits, which Claude Code applies itself, should be applied by Tug's hook on an engine that has none ([F10]).

---

## Non-goals {#non-goals}

- **Running any skill on Codex.** No Codex directory, no skill folders for it, and no change to the prompt files it is given. That is entry 2.
- **Tug delivering skills by putting their text in the prompt.** Rejected by [B01]: Tug would have to rebuild starting a skill from plain words, and Claude Code's per-skill settings.
- **Rewording, merging or retiring a skill.** Ruled out by [B02].
- **Renaming commands or the plugin.** `/arc` is typed as before, and `tugplug:` keeps its name.
- **Enforcing a skill's limits in the hook.** Claude Code still does it here.
- **Skills written by users for both engines.** This is the form of Tug's own skills, not a public format.

---

## Exit {#exit}

**One arc.** Its steps, in the order the pieces depend on each other:

1. The renderer and the format, proved on one skill: its settings, abilities, placeholders and refusals, with unit tests ([B03], [B04]).
2. The other nine skills moved to the new form, with the comparison of [B02] covering all ten.
3. The doctrine, skeletons, rubric and prompt files through the renderer, and Claude's own files in their directory ([B05], [B06]). The comparison now covers the whole plugin.
4. The build ships the produced plugin, and the harness, the capture, the standalone test and the other readers use it ([B07], [B08]).
5. The lint and the check on repeated facts ([B10], [B11]).
6. The documents: `tugplug/CLAUDE.md`, `tuglaws/slash-commands.md` and `tuglaws/work-grammar.md` say where a skill is defined, how the plugin is produced and what a command's name is ([B09]).

The source stops being loadable by Claude Code as soon as a skill changes form, so nothing that reads `tugplug/` as a plugin works properly between steps 1 and 4. The arc lands whole.

Done means the comparison is empty but for `tugplug/CLAUDE.md`, `just ci` and `just test-standalone` are green, and an arc run from a freshly built app goes through its stages as before.

Entry 2 of this cycle, arcs on Codex, waits on this arc. Its brief is written after this one lands.
