<!-- tug-brief: f1e5340f -->
# Arcs on Codex

**Purpose:** A Codex session can hold a conversation and edit files, but it cannot run an arc or any of Tug's skills. This brief settles giving Codex the skills, and letting an arc run from door to audit on it.

---

## Purpose {#purpose}

`briefs/second-session-engine-brief.md` promised this as the second phase of the Codex engine ([B02] there). It was sharpened with the user on 2026-12-22. Their answers were:

- One arc does not mix engines.
- "If we are on Codex, then I think we need a similar model choice like we have for Claude and Anthropic models."
- On how much access a Codex stage gets: "Why would this be any different than what we do for Claude Code now?"
- On a plan limit reached mid-arc: "It really is the same as for Claude Code."
- The skills are Tug's. That became `briefs/tug-skills-brief.md`, which has landed: skills are now defined in Tug's terms in `tugplug/`, and the Claude plugin is produced from them.

---

## Evidence {#evidence}

Read from the tree at `95391aaec` on 2026-12-22. The runs used `codex-cli 0.179.0` in a scratch project and a scratch Codex home, with no sign-in and no model turn.

### Codex

**[F01] The sandbox Tug asks for blocks what an arc does.** Under `workspace-write`, run through `codex sandbox`, a command could write files in the project and in a worktree inside it. It could not commit in either place, add a worktree, write outside the project, or reach `localhost`. Adding the git directory and the outside directory as writable roots allowed the first three, and turning network access on allowed the last. Every mode but Bypass and Plan uses this sandbox (`tugcode/src/codex/modes.ts`). **(verified by run)**

**[F02] Codex has standing rules for commands.** A rules file with `prefix_rule(pattern=["tugtool"], decision="allow")` matched `tugtool arc commit x` in `codex execpolicy check`. It did not match `git commit`, and it did not match `tugtool` spelled by its full path. Whether an allowed command then runs outside the sandbox in a real turn was not tested. **(match verified by run; the effect is not)**

**[F03] Codex takes skill folders from anywhere.** `skills/extraRoots/set` pointed at a scratch folder, and `skills/list` then reported both skills in it with no errors. An earlier capture ran a skill sent as a `skill` input item with its path. **(verified by run)**

**[F04] Codex has a setting for who may start a skill.** `allow_implicit_invocation` is in the binary, described there as keeping a skill from being injected when false. A skill carrying it in `agents/openai.yaml` loaded without error, but `skills/list` does not report the setting, so its effect is unproved. No setting that limits a skill's tools was found. **(existence verified; effect not)**

### Tug

**[F05] The Codex engine cannot start a new session in place.** The wheel seats each stage with a `session_command`, which carries the stage, its arc and its auto-compaction line. `SessionManager` ends its Claude process and starts a fresh one with `TUG_SESSION_ID` and `TUG_ARC` set for the new session. `tugcode/src/codex/engine.ts` has no handler for the message. **(verified)**

**[F06] The step boundary and the yield line need `TUG_ARC`.** `tugtool hook pre-tool-use` asks tugcast about the turn only when that variable is set, and nothing sets it for Codex. The gate itself already reads a Codex patch as `Edit` and `Write` calls. **(verified)**

**[F07] The wheel's compaction line is out of Codex's reach.** An implement stage is compacted at a step boundary above 300,000 tokens by default. The window the Codex capture reported is 258,400. The mid-step yield, at 60% of the window, needs the window from a `context_breakdown` frame, and only the Claude engine sends one. The auto-compaction backstop is set through a variable only Claude reads; Codex's config has `model_auto_compact_token_limit`. **(verified)**

**[F08] Stage models have no engine.** `devise_model`, `review_model`, `implement_model` and `audit_model` under `[tugtool.arc]` are sent whatever the card runs on. This project sets two of them to `opus`. An arc's end hands the card back with the model name `default` when the user never chose one, which Claude's engine understands; `CodexEngine.handleModelChange` stores the word as a model's name. **(verified)**

**[F09] A Codex session reports no commands.** The engine sends an empty command list, and the deck's popup shows `/compact` alone. The deck, the wheel and the saved prompts all name Tug's commands `tugplug:<name>`, which `tuglaws/slash-commands.md` declares to be Tug's own spelling on every engine. **(verified)**

**[F10] The renderer produces one engine's plugin.** `scripts/tugplug-render.ts` reads the engine's words from `tugplug/engines/<engine>/engine.json` and copies in that directory's other files. Its writer, its comparison and its settings output are for Claude. On Claude a skill's `may` becomes `allowed-tools`, what it may do without asking, and `must-not` becomes `disallowed-tools`. **(verified)**

**[F11] A Codex limit already stops an arc the way Claude's does.** The refused turn is marked as a usage limit, and the wheel stops on that mark. Codex reports no reset time, and automatic resume arms only when there is one. **(verified by reading; not run on an arc)**

---

## Decisions {#decisions}

### Skills on Codex

**[B01] The build produces a Codex skill folder beside the Claude plugin, from the same definitions.** It gets a directory of its own under `tugplug/engines/`, and the bundle carries both results. At launch the engine points Codex at the bundle's folder with `skills/extraRoots/set` ([F03]). Nothing is written to the project or `~/.codex`.

**[B02] All ten skills come.** They hand off to one another, and leaving one out would break a chain.

**[B03] Tug's command names stay as they are, and the Codex engine translates them.** A message opening with `/tugplug:<name>` is sent to Codex as that skill plus its arguments. The journal keeps the text as it was sent, so replay still recognises the wheel's prompts ([F09]). The engine reports the ten skills as its commands, and the popup and typed commands then work as on Claude. The stage skills stay out of the popup.

**[B04] Who may start a skill holds on Codex.** The six skills only a user may start are marked so ([F04]). If a probe shows Codex ignores the mark, those six are kept out of the list the model sees and are sent only when named.

**[B05] `may` and `must-not` are applied by Tug where Codex has nothing of its own.** The user asked for the same access as Claude Code, and on Claude these settings are part of that access.

- During a turn opened by a Tug command, an approval request for something the skill's `may` covers is accepted without asking. Without this, an arc in Default mode would stop at every command, which it does not do on Claude. The next message ends the grant.
- What `must-not` names is refused. A refused edit is denied by the hook, and a question from a skill that may not ask is answered with that fact rather than put in a dialog nobody is there to see.
- When the model starts a skill by itself, Tug is not told, so neither setting applies and the card's mode decides alone. That is a divergence and gets a row.

### Access

**[B06] The card's mode decides, with `tugtool` allowed as it is on Claude.** Tug's hook already approves `tugtool` on Claude. On Codex a standing rule in Tug's own Codex home does the same, for the bare name and the bundle's full path ([F02]). Arcs commit, and write their records, through `tugtool`, so this covers most of what [F01] blocks. Anything else the sandbox stops goes through Codex's request to leave it, which [B05] or the card's mode answers. The sandbox is not widened for stages.

**[B07] If a rule does not lift a command out of the sandbox, the sandbox is widened for every Codex session, not only for stages.** The writable modes then gain the git directory and Tug's data directory, and `localhost` if Codex can grant it without the whole network. If it cannot, that is a choice about the user's safety and goes back to them.

### The wheel

**[B08] An arc runs on one engine: the card's when the arc opens.** The arc's record names it. The card's engine cannot be switched while the arc is running on it, and the control says why. An arc stopped on one engine resumes only on that engine, and says so if the card has since moved.

**[B09] A new stage is a new Codex process on a new thread.** `TUG_SESSION_ID` and `TUG_ARC` belong to the process, and the hook and every command read them ([F05], [F06]). The engine announces the change with the frames Claude's does, so the divider, the lineage and the replay need nothing new. A plain `/new` on a Codex session works by the same path.

**[B10] Codex has stage models of its own.** `[tugtool.arc]` gains a table for Codex with the same four stages, and the existing keys go on meaning Claude's. An unset stage runs on the default for the card's engine. A Claude model name is never sent to Codex, or the reverse. `tugtool arc config` prints both.

**[B11] An arc hands the card back on its own model.** `default` means the engine's default on either engine and is never sent as a model's name ([F08]).

**[B12] Compaction follows the window the model has.** The step-boundary line is the project's token count or the yield share of the model's window, whichever is smaller. The Codex engine reports its window in the frame the wheel already reads, which gives the mid-step yield too. The backstop is set through Codex's own limit at launch ([F07]). This could move the line for a Claude model whose window is under 500,000 tokens, so there the token count stays as it is.

**[B13] A limit stops the arc exactly as on Claude Code.** The receipt gives the reason and the user resumes. Nothing resumes by itself, since there is no reset time to wait for, and the arc never moves to another account or engine ([F11]).

### What the model is told

**[B14] A Codex session is given every prompt file that is true on Codex.** The work grammar, the arc files and the working rules are no longer held back. In `tugplug/tool-calls.md` and `tugplug/file-editing.md`, the passages true only of Claude Code move to a file in Claude's own directory. `tugplug/ask-user-question.md` describes Claude's tool alone and stays held. Claude is still given all the same text, though its order may change.

**[B15] The divergence list ends true.** `tuglaws/engine-divergences.md` loses the row for arcs and skills and the rows for prompt files now given. It gains the one from [B05], automatic resume, and anything the probes turn up.

---

## Open Questions {#open-questions}

Each is settled by a probe with a real Codex turn, in the arc's first step, and each has its answer ready either way.

- **Does an allowed command run outside the sandbox?** Yes keeps [B06]; no takes [B07].
- **Does the hook run outside it?** The hook asks tugcast on `localhost`, and it lets the call through when it gets no answer, so a blocked hook would lose the step boundary silently. If it is blocked, tugcode asks and hands the hook the answer.
- **Is `allow_implicit_invocation` honoured?** [B04] has both answers.
- **Can Codex be kept from starting sub-agents?** Its schema has them, and every arc skill refuses them. If there is no switch, the skill's own text is the only guard, and that is a divergence.

---

## Non-goals {#non-goals}

- **Stages on different engines in one arc.** The user ruled it out.
- **More access for a stage than for the session it runs in**, beyond what the skill's settings grant on Claude too.
- **Moving background work to Codex.** Drafts, titles and the merge resolver stay on Claude, by the earlier brief.
- **A settings screen for stage models.** They are declared in the project's config today, for Claude too.
- **Porting other Claude-only features**, such as rewind, `/btw` and the skills sheet.
- **Rewording the skills for Codex.** A skill that reads badly there is found by using it.

---

## Exit {#exit}

**One arc.** Its steps, in the order the pieces depend on each other:

1. The probes of the open questions, added to `just capture-codex-capabilities` so later versions are checked too.
2. The Codex directory in `tugplug/engines/`, the renderer producing both, and the build shipping both ([B01], [B02]).
3. Skills on an ordinary Codex session: loading, commands, the popup, and who may start what ([B03], [B04]).
4. The skill's limits and the rule for `tugtool` ([B05], [B06] or [B07]).
5. A new session in place, with the stage's facts and environment ([B09]).
6. The wheel: the arc's engine, stage models, handing the card back, and compaction ([B08], [B10], [B11], [B12]).
7. The prompt files and the divergence list ([B14], [B15]).
8. A real arc of each kind, plain and planned, run on Codex in a scratch project from door to audit, with a compaction and a limit stop checked by test ([B13]).

Done means both arcs of step 8 reach *ready to join* without a hand on them, a Claude arc runs as before, and `just ci` is green. Step 8 spends the user's ChatGPT plan, as the capture does.
