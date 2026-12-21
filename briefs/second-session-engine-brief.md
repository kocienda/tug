# A second session engine: Codex CLI beside Claude Code

**Purpose:** Tug's sessions run only on Claude Code. This brief maps what ties Tug to it and settles the shape of adding Codex CLI as a second engine that a session or an arc can choose.

---

## Purpose {#purpose}

The question as asked: "Let's say I wanted to wire a different AI backend into Tug, so that it wasn't tied to Claude Code exclusively. What would I need to do?" It named three areas to cover (the tugcast multiplexer, how the frontend reducer parses and formats messages, the UI touch points) and asked for whatever else was being skipped.

The central finding is that Tug depends on Claude Code as a *harness*, not as a model. Claude Code supplies the tool loop, permissions, hooks, plugins and skills, transcript storage, resume, fork, rewind, compaction and subscription login. Very little of the work is the wire; most of it is replacing, borrowing or gating those services.

---

## Evidence {#evidence}

How these were established: [F01]–[F12] come from three read-only exploration sweeps run in this session on 2026-11-11, which read the cited code or its module headers. The author of this brief read the sweeps' reports, not each file, so line-level claims should be re-read before they are built on. [F13]–[F16] come from a web search the same day whose results were mostly third-party write-ups; none is confirmed against OpenAI's own documentation or a Codex binary.

**[F01] No backend abstraction exists, and no document contemplates one.** A search of `tuglaws/`, `briefs/`, `docs/` and all sources for provider, backend, codex, gemini, openai, ACP and similar terms found nothing about a second agent backend. The seams that exist (`ChildSpawner`, `ScribeSpawner`, `AgentWorkerSpawner`, `CrossingResolverSpawner`) are documented as test seams. **(verified by sweep)**

**[F02] The wire and feed framework are backend-neutral.** Frames are `[FeedId][flags][len][payload]` (`tugrust/crates/tugcast-core/src/protocol.rs`); the conversation rides `CODE_OUTPUT 0x40` and `CODE_INPUT 0x41`, each frame stamped with `tug_session_id`. `StreamFeed` and `SnapshotFeed` carry nothing agent-specific. The deck's Worker, frame peeler and per-session routing (`tugdeck/src/lib/ingest/`) are equally generic. **(verified by sweep)**

**[F03] tugcast's supervisor has a process seam, but the relay above it reads Claude facts.** `default_spawner_factory` always builds `TugcodeSpawner` (`tugcast/src/agent_supervisor/mod.rs`). The relay in `feeds/agent_bridge.rs` recomputes turn counts from Claude's JSONL at `replay_complete`, gates respawn on `claude auth status --json`, and carries `claude_session_id` on the ledger entry. `feeds/attribution.rs` matches `Write`, `Edit`, `MultiEdit` and `NotebookEdit` by name; Claude tool-name literals recur in about ten other tugcast files (digest, Observer, arc runner, semantic transcript). **(verified by sweep)**

**[F04] tugcode is entirely Claude-shaped, and already hosts a second engine for tests.** `spawn-config.ts` builds the `claude` argv; `session.ts` (`SessionManager`) drives Claude's stdin control requests (`initialize`, `interrupt`, `set_permission_mode`, `set_model`, `rewind_files`, `side_question`); `event-mapping.ts` normalizes stream-json into Tug's outbound messages. `--stub-transcript` routes the same IPC loop through `StubReplayEngine` (`stub-replay.ts`) instead, which shows tugcast accepts a non-Claude producer for the subset of frames it emits. **(verified by sweep; the last clause is inference)**

**[F05] The IPC vocabulary has Tug's names and Claude's semantics.** `tugproto/src/outbound.ts` defines 56 outbound tags and `inbound.ts` 20 inbound verbs. Content is keyed `(msg_id, block_index)` after the Anthropic streaming API, tool results pair by `tool_use_id`, usage is Anthropic's four token fields, `PermissionMode` is exactly Claude's set, and `ToolApproval` answers `can_use_tool`. **(verified by sweep)**

**[F06] The frontend never sees raw stream-json, and restore uses the live path.** `session-engine.ts` decodes frames against `OUTBOUND_DECODERS` and feeds `reduce()` (`tugdeck/src/lib/code-session-store/reducer.ts`). History is replayed by tugcode as the same frames inside `replay_started` / `replay_complete` brackets. The reducer's skeleton (turns of ordered messages, a phase machine, replay brackets) is generic; its inputs are Claude's. It also parses Claude's English in places, such as "Command running in background with ID:" for the jobs ledger and the `<command-name>` echo envelope. **(verified by sweep)**

**[F07] Tool rendering is keyed on Claude Code's tool names and result shapes, with a generic fallback.** The registry in `session-assistant-renderer-dispatch.ts` resolves about 25 bespoke blocks under `cards/blocks/`, each reading Claude's input keys and `tool_use_result` shapes. An unknown tool resolves to `DefaultToolBlock`, which shows input and result as JSON trees and raises a drift caution. **(verified by sweep)**

**[F08] Markdown, the annotator and charts take text in.** The only Claude assumptions are the slash-command catalog (`payloads.ts`) and the `WRITING_TOOLS` list (`lib/annotator/written-paths.ts`). **(verified by sweep)**

**[F09] The Session card chrome mirrors Claude Code's terminal.** The model list is data from Claude's `initialize` response, parsed for selectors like `opus[1m]`; the permission-mode cycle is Claude's; about 40 local slash commands re-create Claude's terminal commands, and the skills, agents, hooks, memory and permissions sheets read and write `~/.claude/`. `/usage` parses the text of `claude -p "/usage"`; rate limits use Claude's subscription enum. The setup wizard (`configure-tug.tsx`, `feeds/claude_auth.rs`, `feeds/claude_download.rs`) installs, versions and logs in `claude`. **(verified by sweep)**

**[F10] Much of Tug's tool-call behaviour rides Claude's PreToolUse hook.** `tugplug/hooks/hooks.json` routes Bash, Skill and the Edit family through `tugtool hook pre-tool-use`, which uses `updatedInput` to prefix each Bash call with `# tug-call: <id>`. That prefix is how output links to its block, how test runs are wrapped, how the report panel is fed, and how the arc turn boundary and the unreadable-edit gate are enforced. Bash attribution by snapshot, `TUG-FILE-RECEIPT`, `TUG_SESSION_ID` inheritance, and the landings and session-refs blocks do not depend on the hook. **(verified by sweep)**

**[F11] Arcs are the deepest dependency.** Stage prompts are skill invocations (`/tugplug:arc-implement …`, `tugcast/src/wheel/prompt.rs`); the wheel rotates sessions with a per-stage `--model`, compacts with `/compact`, and `feeds/arc_runner.rs` tracks `claude_session_id`. Skills read doctrine at `${CLAUDE_PLUGIN_ROOT}` and carry Claude-only frontmatter. Nine `tugplug/*.md` prompt files ride `--append-system-prompt` and name Claude's tools. **(verified by sweep)**

**[F12] Claude's on-disk transcript is read directly in many places, and all background model work shells out to `claude`.** JSONL readers: `external_sessions.rs` (picker), `turn_engine.rs`, `dead_branch.rs`, `semantic/transcript.rs`, `tugcore/src/session_transcript.rs` (`tugtool session show`), and tugcode's `replay.ts` and `rewind.ts`. Background work: `scribe.rs` (commit drafts), `shared_agent.rs` (classifier, Observer, Operator), `crossing_resolver.rs`, `claude_usage.rs`; session auto-titles are Claude Code's own `aiTitle`. The capability captures, golden catalog and drift tests pin a Claude Code version. **(verified by sweep)**

**[F13] Codex has a long-lived control protocol.** `codex app-server` reportedly speaks newline-delimited JSON-RPC over stdio: `initialize`, `thread/start`, `turn/start`, then `item/started` and `item/completed` notifications until `turn/completed`. Its schema can be dumped with `codex app-server generate-ts` or `generate-json-schema`. **(not verified; third-party sources and one OpenAI engineering post)**

**[F14] Codex approvals are server-initiated requests that pause the turn.** `item/commandExecution/requestApproval` and a file-change equivalent, answered by the client. **(not verified)**

**[F15] Codex reportedly has a PreToolUse hook with Claude's output shape.** It returns `permissionDecision` and `updatedInput`; the rewrite is said to be honoured for shell calls and rejected for other tools, and `apply_patch` is said to emit hook events from v0.123. **(not verified; confirm by running a hook against a Codex binary)**

**[F16] Codex reads `SKILL.md` but invokes skills differently.** Invocation is reportedly `$skill-name`; skills live under `.agents/skills/`; `AGENTS.override.md` overrides instructions. **(not verified)**

[F17]–[F21] come from the first spike, run on 2026-12-20 with `tugtool openai` against a ChatGPT Plus account. The raw model list and one request's event stream were kept as capture material.

**[F17] Dynamic registration admits an open-source client today.** A first sign-in with `client_id=dynamic_agent_client` returned an issued `oaiapp_…` client id and a grant carrying all six scopes, `chatgpt.tokens.use.direct` among them. No interest form or review was needed. **(verified by run)**

**[F18] A refresh replaces the refresh token, and may be made early.** `earliest_refresh_at` is unix seconds, 55 minutes after issue, which is five minutes before the access token expires. A refresh made one minute after sign-in succeeded all the same, so the field is advice and not a gate. **(verified by run)**

**[F19] The model list is rich enough to drive the chip without Codex.** `GET /v1/models` answered 13 models, 9 of them listed, Astra, Sol, Terra and Luna among them. Each entry carries `display_name`, `description`, `visibility`, `priority`, `context_window`, `max_context_window`, `supported_reasoning_levels` with a default, `service_tiers`, `input_modalities`, and Codex's own settings for the model: `base_instructions`, `shell_type`, `apply_patch_tool_type`, `minimal_client_version`. **(verified by run)**

**[F20] A request reports its tokens and nothing about the plan.** `response.completed` carries `usage` with `input_tokens`, `output_tokens`, `total_tokens`, cached and cache-write counts, and `reasoning_tokens`. The response headers carried a request id and no limit, quota or reset value. **(verified by run)**

**[F21] The stream carries more events than the documentation names.** Beside `response.output_text.delta` and `response.completed`: `response.created`, `response.in_progress`, `response.output_item.added` and `.done`, `response.content_part.added` and `.done`, `response.output_text.done`, and a `response.metadata` event holding moderation results. **(verified by run)**

[F22]–[F33] come from the second spike, run on 2026-12-20 against `codex-cli 0.179.0` (installed by Homebrew) with `just capture-codex-capabilities`. The capture is `capabilities-codex/0.179.0/`: Codex's own schema bundle, its method list, every line of traffic from sixteen probes, and a summary. They settle [F13]–[F16] and the open questions below.

**[F22] [F13] holds, and the protocol is far larger than reported.** `codex app-server generate-json-schema` and `generate-ts` write the whole protocol. Version 0.179.0 has 110 client requests, 10 requests the server makes of the client, and 88 notifications. Messages are newline-delimited JSON with `id` and `method` and no `jsonrpc` field. **(verified by run)**

**[F23] OpenAI's documented launch works with Tug's token and no Codex login.** With the `openai_chatgpt_plan` provider given by `-c` flags, the token in `ACCESS_TOKEN` and a scratch `CODEX_HOME`, turns ran on the plan. Codex calls `-c` deprecated in its help; it still works. **(verified by run)**

**[F24] [F14] holds.** A shell command and a patch each arrive as a request that pauses the turn, `item/commandExecution/requestApproval` and `item/fileChange/requestApproval`, answered `accept`, `acceptForSession`, `decline` or `cancel`. The finished items are `commandExecution` (command, exit code, output, duration) and `fileChange` (path, kind, diff). **(verified by run)**

**[F25] Interrupt, compaction, and model and effort per turn are all requests.** `turn/interrupt` ended a streaming turn as `interrupted`. `thread/compact/start` compacted in six seconds and the thread kept its content. `turn/start` takes `model` and `effort`, and a turn moved from `gpt-6.3-astra` to `gpt-6.2-astra` inside one thread. `thread/start` takes `developerInstructions`. **(verified by run)**

**[F26] A question to the user arrives as an agent message, not a request.** The model's question came as an `agentMessage` item with `delivery: "async"` and a `questions` list of titles and options; the turn stayed open and `turn/steer` carried the answer in. The blocking `item/tool/requestUserInput` request exists in the schema and was not used by this model. **(verified by run)**

**[F27] Earlier turns can be given to a thread as real history.** `thread/inject_items` appends raw Responses items to what the model sees, and the model answered from an injected exchange. This is the handover [B18] needs. **(verified by run)**

**[F28] A restarted process resumes a thread.** After the process was stopped, a new one answered `thread/resume` with the thread's seven turns and the model still held the earlier content. **(verified by run)**

**[F29] A refused token fails the turn with a status Tug can read.** Codex retried five times, reporting `Reconnecting... n/5`, and ended the turn `failed` with `codexErrorInfo.httpConnectionFailed.httpStatusCode: 401`. What a token expiring in the middle of a long turn does was not run. **(verified by run, for a token refused from the start)**

**[F30] [F15] holds, and the hook's input is Claude's shape.** A `hooks.json` in `CODEX_HOME` with a `PreToolUse` command hook was read. Its input carried `tool_name: "Bash"`, `tool_input.command`, `tool_use_id`, `session_id`, `cwd` and `transcript_path`, and its `updatedInput` rewrote the command that ran. **(verified by run)**

**[F31] Codex runs a hook only once its hash is trusted.** A new hook lists as `untrusted` and is skipped. Writing `[hooks.state."<key>"] trusted_hash = "<hash>"` into that home's `config.toml` made it `trusted`, with both values read from `hooks/list`. **(verified by run)**

**[F32] Codex reports tokens per turn and nothing about the plan under Tug's token.** `thread/tokenUsage/updated` carries input, cached, output and reasoning tokens and the model's context window. `account/rateLimits/updated` arrives with every field null, and `account/rateLimits/read` and `account/usage/read` are refused without Codex's own login. A turn of two words cost about 9,100 input tokens, most of them Codex's instructions, cached. **(verified by run)**

**[F33] [F16] holds for a skill in the Codex home.** A `SKILL.md` under `CODEX_HOME/skills/<name>/` was found by `skills/list` and ran when invoked as `$name` in the prompt's text, and again when sent as a `skill` input item. **(verified by run, 2026-12-21)**

**[F34] Codex CLI is Apache-2.0, and is installed four ways.** The repository's LICENSE is the Apache License 2.0. Its README lists a standalone installer (`curl -fsSL https://chatgpt.com/codex/install.sh | sh`), `npm install -g @openai/codex`, `brew install --cask codex`, and archives on GitHub Releases. The Homebrew install is 452 MB. **(verified by reading the repository, 2026-12-21)**

**[F35] Renewing the sign-in does not end the previous access token.** A token kept answering `GET /v1/models` after a refresh had replaced it. A running Codex is therefore not cut off when another process renews. **(verified by run, 2026-12-21)**

---

## Decisions {#decisions}

**[B01] The target is another agent CLI, and Codex CLI is first.** A borrowed harness keeps someone else's tool loop, sandbox, session storage and login, so the work is one adapter plus deciding what degrades. A raw model API would have Tug build all of that; a generic agent protocol would cap features at what the protocol exposes. Revisit if the spike in Exit shows the app-server cannot carry approvals or interrupts.

**[B02] Plain sessions come first; arcs on Codex are the second phase.** Reversed on 2026-12-20. The first cut is a session the user can run on an OpenAI model; arcs follow as a fast second phase, because they pull in skill invocation, compaction, per-stage model choice and turn-boundary enforcement all at once.

**[B03] Claude Code stays a required install and keeps all background model work.** Commit drafts, the classifier, the Observer and Operator, the merge resolver and auto-titles stay on `claude -p`. Codex is a second engine beside Claude, so the setup wizard gains a row and none of the background jobs needs a Codex path.

**[B04] Engine is a property of each stretch of a session, not of the whole session.** Amended on 2026-12-20; see [B18]. The engine is carried from the ledger row to the spawner, and `claude_session_id` generalises to one engine thread id per engine the session has used. A deck can hold Claude and Codex sessions side by side, and one session can move between them.

**[B05] The existing `tugproto` IPC stays the contract, and the Codex engine imitates it.** The engine sits beside `SessionManager` in tugcode and synthesises the `(msg_id, block_index)` keys, `tool_use_id` pairing and usage fields the reducer expects. Names are neutralised only after a second producer shows which ones hurt. This keeps the reducer and transport untouched in the first cut.

**[B06] Codex's shell and patch items are emitted in the `Bash` and `Edit`/`Write` shapes.** They then get the real blocks, and `feeds/attribution.rs` attributes them unchanged because it matches by name. Everything else lands in `DefaultToolBlock`.

**[B07] The adapter journals the outbound frames it emits, and replay reads the journal.** Codex's own thread id is still used for model context on resume. This gives the picker, turn counts, semantic ingest and `tugtool session show` a Tug-owned source and avoids tracking a second on-disk transcript format across versions.

**[B08] The chrome gates on a capabilities frame from the engine.** Rewind, `/compact`, `/btw`, effort and the permission-mode cycle appear only when the engine claims them. Claude-only sheets stay Claude-only.

**[B09] The adapter targets `codex app-server`, not `codex exec --json`.** The exec stream is one process per turn with no approval round-trip, which would cost the permission dialog and mid-turn interrupt. Rests on [F13] and [F14].

**[B10] Tug never writes into the user's Codex configuration or project to inject hooks or instructions.** Whatever Codex is given is supplied per launch. If no per-launch route exists, that is a finding to bring back, not a licence to write `AGENTS.md` or `~/.codex/hooks.json`.

---

Decisions [B11]–[B17] were settled on 2026-12-20, after reading OpenAI's Sign in with ChatGPT documentation (`https://developers.openai.com/siwc/llms.txt`). The facts above have not yet been re-read against today's code, and [F13]–[F16] are still unverified against a Codex binary; the two spikes in Exit do both, and this brief is rewritten when they report.

**[B11] Tug owns the OpenAI sign-in, and hands Codex the token.** tugcast runs the documented OAuth flow (dynamic client registration, PKCE, a loopback callback), refreshes and revokes, and reads the model list from `GET /v1/models`. `codex app-server` is launched with the access token in its environment and runs no login of its own, which OpenAI's documentation describes. Sign-in and the model list are therefore Tug surfaces: a row in Configure Tug and Settings, and models in the AI chip and shade beside Claude's.

**[B12] The credential lives in the Keychain, machine-wide, behind one lock.** The refresh token is replaced on every refresh and a reused one ends the sign-in, so two instances must never refresh at once.

**[B13] No Claude model sits between the user and an OpenAI model.** No orchestrator and no negotiator: the Codex engine is plain machinery.

**[B14] `codex` is installed by the user and never bundled.** Configure Tug gains an optional row for it, as it has one for `claude`. A user who wants only Claude's models installs nothing more.

**[B15] A capture of Codex's surface exists from the start.** The app-server schema, its `initialize` and `model/list` answers and a recorded turn are captured per Codex version beside the Claude captures, by the same recipe family as `just capture-claude-capabilities`, and is run as `just capture-codex-capabilities`. The adapter is written against the capture, and the capture is the drift guard.

**[B16] A direct Responses API client exists in tugcast, and stays small.** It is what sign-in, refresh and the model list need, and one streamed request through it is the first end-to-end proof. It runs no tool loop.

**[B17] An API key or interest-form path is a second phase.** The first cut is the subscription sign-in alone.

**[B18] A session can be moved from one engine to the other and keeps its conversation.** Amended on 2026-12-21: the move is made with the engine control of [B20], never by picking a model. The session keeps one thread per engine, created the first time that engine is used. A switch hands the incoming engine the turns it has not seen: user and assistant prose and one line per tool call, as `tugtool session show` renders them. Switching back resumes the old thread and hands it only the turns made while it was away. A switch is refused mid-turn. What it costs is accepted: the incoming model reads earlier turns rather than having produced them, reasoning never transfers, tool output arrives summarised, the first turn after a switch pays for the handed-over history uncached, and a history larger than the incoming model's window is handed over as a summary. This is first-phase work, after the chip and Settings.

**[B19] Tug starts Codex with a `CODEX_HOME` of its own.** Agreed on 2026-12-21, from [F23], [F30] and [F31]. The home lives under Tug's data directory and holds the hook, its trust and Tug's settings, so Tug never reads or writes `~/.codex` and [B10] holds without a per-launch flag for each thing. The cost is that a user's own Codex configuration, such as their MCP servers, does not apply to a Tug session until Tug offers a way to bring it in.

**[B20] The engine is chosen with its own control, and the model control follows it.** Decided by the user on 2026-12-21, reversing the earlier idea that picking an OpenAI model would move a session to Codex. The chip in the Session card's Z4B that shows "Claude Code" and its version today becomes the engine control: a `TugChoiceGroup` whose items are Claude Code and OpenAI Codex. Changing it asks for confirmation in a popover and then re-seats the session on the other engine, as a session reload does, with the handover of [B18]. AI Model Settings shows only the models of the session's engine, and each engine keeps its own last model and effort. The control is named AI Engine, the user's pick on 2026-12-21.

## Open Questions {#open-questions}

All four were facts about Codex that reading Tug's code could not settle. The second spike answered them on 2026-12-20: compaction is `thread/compact/start` ([F25]); a question is an agent message answered by `turn/steer` ([F26]); the model is chosen per turn ([F25]); and a hook and instructions are per launch when Tug owns the `CODEX_HOME` Codex is started with ([F30], [F31]).

- **Does the app-server expose compaction as a request?** The wheel compacts between stages; `/compact` is confirmed only as a terminal command.
- **Is there a counterpart to `AskUserQuestion`?** Any arc skill that asks the user a question needs a route on Codex.
- **Can the model be chosen per thread or per turn?** The wheel sets a model per stage.
- **Can a hook and instructions be registered per launch?** [B10] depends on it, and so does porting `tugtool hook pre-tool-use` ([F10], [F15]).

---

## Non-goals {#non-goals}

- **A raw model API engine.** Rejected for now: Tug would own the tool loop, permissions and transcript itself.
- **A generic agent-protocol adapter.** Rejected as the first target; Codex's own protocol is richer than a common denominator.
- **Running Tug without Claude Code installed.** Ruled out by [B03].
- **Moving background model work off Claude.** Ruled out by [B03].
- **Renaming the protocol.** `CODE_*`, `claude_session_id` in wire types and the outbound tags keep their names until [B05]'s condition is met.
- **Bespoke tool blocks for Codex-only tools.** They render through `DefaultToolBlock` at first.
- **Importing Codex sessions made outside Tug.** The picker lists Codex sessions Tug created, from the journal.

---

## Exit {#exit}

**Two spikes, then the work.** Both are gates: nothing after them is decided in detail until both have reported.

The first spike: a `tugtool openai login | models | request | logout` verb set running the documented sign-in against a real ChatGPT account. It settles whether the preview admits an open-source client by dynamic registration.

The second spike: install Codex and build the capture of [B15]. Lay the captured schema against `tugproto`'s outbound tags and inbound verbs in one table, and run one hook against the binary to confirm [F15]. The table is the true size of the adapter. It answers the open questions above, and three more: whether a thread can be started with earlier turns supplied, what happens to a turn that outlives the access token's one hour, and what Codex's license and install route are.

The work that follows, in the order the pieces depend on each other (item 6, the wheel, is the second phase per [B02]):

1. Engine kind carried from ledger row to spawner, proven end to end with a trivial echo engine.
2. The Codex engine in tugcode: text, thinking, shell and patch items, mapped per [B06].
3. Approvals into the existing permission dialog; interrupt.
4. The frame journal, and replay, resume and turn counts read from it.
5. `tugtool hook pre-tool-use` taught Codex's tool names and call-id field, registered per launch.
6. The wheel: per-engine stage invocation, compaction and model choice; `arc_runner.rs` tracking a thread id; Codex variants of the prompt files and skill paths.
7. The capabilities frame and chrome gating; the wizard's Codex row.
8. The Codex schema dump and a recorded fixture corpus as the drift guard.
