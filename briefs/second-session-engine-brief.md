<!-- tug-brief: 08e556ba -->
# A second session engine: OpenAI Codex beside Claude Code

**Purpose:** Tug's sessions run only on Claude Code. This brief settles the first phase of a second engine: a session that runs on OpenAI's models through Codex CLI, signed in with the user's ChatGPT plan, chosen and switched with a control of its own.

---

## Purpose {#purpose}

The work began on 2026-11-11 with a question: "Let's say I wanted to wire a different AI backend into Tug, so that it wasn't tied to Claude Code exclusively. What would I need to do?" It became a project on 2026-12-20, in the user's words: "My goal is to add alternative model support to Tug that can be chosen from the AI Settings session card chip and shade, as well as from the app-wide settings. We'll eventually need to add usage and log in token support as well, just like we have with our current Anthropic models." And, stressed: "I should be able to sign in to these separate services (Anthropic/Claude and OpenAI/Codex) and switch the model a session uses between the services."

The central finding has not changed since November. Tug depends on Claude Code as a *harness*, not as a model: the tool loop, permissions, hooks, skills, transcript storage, resume, compaction and subscription login all come from it. So the second engine is a second harness, Codex CLI, driven over its app-server protocol, with Tug owning the sign-in.

This brief was rewritten whole on 2026-12-21. Labels from the earlier versions keep their numbers, so a commit or a note that cites `[B18]` still finds it. [F13]–[F16] were unverified reports about Codex; the capture replaced them and they are retired.

This arc is the second of two. `briefs/engine-seams-brief.md` lands first: it gives a session's segment an engine, tugcode an engine interface, the history one door, and the transcript readers a written record shape, with Claude Code still the only engine. The decisions below build on those seams.

---

## Evidence {#evidence}

### Tug today

[F01]–[F12] were first established by exploration sweeps on 2026-11-11. On 2026-12-21 the paths, symbols and counts below were checked again by search against the tree at `322ea7b15`. That check confirms each named file and symbol exists and reads as described at the cited place; it did not re-read whole files, so a behaviour described in a sentence without a symbol beside it still rests on the November sweep.

**[F01] No engine abstraction exists.** The seams are test seams: `ChildSpawner` and `TugcodeSpawner` (`tugrust/crates/tugcast/src/feeds/agent_bridge.rs`), `ScribeSpawner` (`tugcast/src/scribe.rs`), `AgentWorkerSpawner` (`tugcast/src/shared_agent.rs`), `CrossingResolverSpawner` (`tugcast/src/feeds/crossing_resolver.rs`). `LedgerEntry` (`tugcast/src/feeds/agent_supervisor/ledger_entry.rs`) carries `tug_session_id`, `claude_session_id`, `project_dir`, `permission_mode` and `effort`, and no field naming an engine. **(verified 2026-12-21)**

**[F02] The wire and feed framework are engine-neutral.** `FeedId::CODE_OUTPUT` is `0x40` and `CODE_INPUT` is `0x41` (`tugrust/crates/tugcast-core/src/protocol.rs`); each conversation frame is stamped with `tug_session_id`. The deck's ingest and per-session routing carry nothing agent-specific. **(constants verified 2026-12-21; the rest by the November sweep)**

**[F03] tugcast's supervisor has a process seam, and the code above it reads Claude facts.** `default_spawner_factory` (`tugcast/src/feeds/agent_supervisor/mod.rs`) builds the spawner. `agent_bridge.rs` gates respawn on `claude auth status --json`. `claude_session_id` is read or written in 14 non-test files under `tugcast/src`, the supervisor's `control/`, `spawn.rs` and `recorder.rs`, `arc_runner.rs`, `draft_engine.rs` and `external_sessions.rs` among them, and in `tugcore/src/claude_home.rs`. `feeds/attribution.rs` matches `Write`, `Edit`, `MultiEdit` and `NotebookEdit` by name, and Claude tool names appear as literals on 37 lines of production code in 7 files, `feeds/session_digest.rs` and `feeds/attribution.rs` holding 24 of them. A first count of 23 files was wrong: it counted the test modules inside source files. **(verified 2026-12-21)**

**[F04] tugcode is Claude-shaped, and already hosts a second producer.** `spawn-config.ts` builds the `claude` argv. `session.ts` (`SessionManager`) sends Claude's control requests: `initialize`, `interrupt`, `set_permission_mode`, `set_model`, `side_question`, `stop_task`, `cancel_async_message` and `apply_flag_settings`. `event-mapping.ts` turns stream-json into Tug's outbound messages. `main.ts` builds either a `SessionManager` or, under `--stub-transcript`, a `StubReplayEngine` (`stub-replay.ts`), so the IPC loop already runs with a producer that is not Claude. The two are separate variables in `main.ts`, not implementations of one interface. **(verified 2026-12-21)**

**[F05] The IPC vocabulary has Tug's names and Claude's semantics.** `tugproto/src/outbound.ts` declares 63 message types and `inbound.ts` 26, counted by their `type:` literals; November's counts were 56 and 20. Content is keyed `(msg_id, block_index)`, tool results pair by `tool_use_id`, and `PermissionMode` (`inbound.ts`) is Claude's set: `default`, `acceptEdits`, `bypassPermissions`, `plan`, `auto`, `dontAsk`, `delegate`. The model list and the engine's version already travel as data: `SessionCapabilities` with `CapabilityModel` and `CapabilityCommand`, and `SystemMetadata`. **(verified 2026-12-21)**

**[F06] The deck never sees raw stream-json, and restore uses the live path.** `tugdeck/src/lib/code-session-store/session-engine.ts` decodes frames against `OUTBOUND_DECODERS` and feeds `reducer.ts`. History arrives as the same frames inside replay brackets. The deck reads Claude's English in places: `select-jobs.ts` matches "Command running in background with ID". **(verified 2026-12-21)**

**[F07] Tool rendering is keyed on Claude Code's tool names, with a generic fallback.** `tugdeck/src/components/tugways/cards/session-assistant-renderer-dispatch.ts` resolves bespoke blocks; `cards/blocks/` holds 26 files named `*tool-block.tsx`. An unknown tool resolves to `DefaultToolBlock`. **(verified 2026-12-21)**

**[F08] Markdown, the annotator and charts take text in.** The Claude assumptions are the slash-command catalog (`tugdeck/src/lib/annotator/payloads.ts`) and `WRITING_TOOLS` in `lib/annotator/written-paths.ts`, which is `Write`, `Edit`, `MultiEdit`, `NotebookEdit`. **(verified 2026-12-21)**

**[F09] The Session card chrome mirrors Claude Code's terminal.** The model list is data from Claude's `initialize`; the permission-mode cycle is Claude's; local slash commands re-create Claude's terminal commands; the skills, agents, hooks, memory and permissions sheets read and write `~/.claude/`. Sign-in, install and usage for Claude live in `tugcast/src/feeds/claude_auth.rs`, `claude_download.rs` and `claude_usage.rs`, and the setup wizard is Configure Tug. **(files verified 2026-12-21; the count of about 40 slash commands and the `/usage` text parsing rest on the November sweep)**

**[F10] Much of Tug's tool-call behaviour rides Claude's PreToolUse hook.** `tugplug/hooks/hooks.json` routes `Skill`, `Bash` and `Edit|Write|MultiEdit|NotebookEdit` through `hooks/pre-tool-use.sh`, which runs `tugtool hook pre-tool-use` (`tugrust/crates/tugtool/src/commands/hook.rs`). The hook records every Bash call under its id, wraps known test runners, and refuses the shapes the change ledger cannot read. **(verified 2026-12-21)**

**[F11] Arcs are the deepest dependency.** Stage prompts are skill invocations built in `tugcast/src/wheel/prompt.rs`; the wheel rotates sessions with a per-stage model and compacts between stages; `feeds/arc_runner.rs` tracks `claude_session_id`. Fifteen `tugplug/*.md` prompt files, listed in `tugcode/src/spawn-config.ts`, ride `--append-system-prompt`; in November there were nine. Several name Claude's tools. **(verified 2026-12-21)**

**[F12] Claude's on-disk transcript is read directly in many places, and all background model work shells out to `claude`.** Readers: `tugcast/src/external_sessions.rs`, `turn_engine.rs`, `dead_branch.rs`, `semantic/transcript.rs`, `tugcore/src/session_transcript.rs`, and tugcode's `replay.ts` and `rewind.ts`. Background work: `scribe.rs`, `shared_agent.rs`, `feeds/crossing_resolver.rs`, `feeds/claude_usage.rs`. tugcode already has a `journal.ts`. **(each file's existence verified 2026-12-21; whether later code added a reader this list misses was not searched)**

**[F36] The control the user named is two components, and one name differs.** On the Code route the Session card's Z4B strip renders `SessionRouteIndicatorBadge` (`tugdeck/src/components/tugways/chrome/session-route-indicator-badge.tsx`), the chip that reads "Claude Code" and its version, and then `AiChip` (`cards/ai-chip.tsx`), in `session-card.tsx` under the comment "Static Code chip set". Pressing the badge opens a report of running and validated versions; the last-known version comes from `tugdeck/src/lib/claude-code-versions.ts`. No component is called `TugChoiceGroup`: the choice group the Settings card uses is `TugSegmentedControl` (`tugways/tug-segmented-control.tsx`), and `TugRadioGroup` sits beside it. The confirm popover is `TugConfirmPopover` (`tugways/tug-confirm-popover.tsx`). **(verified 2026-12-21)**

**[F37] Model and mode settings are stored per card with an app-wide default.** The model is `dev.model/<cardId>` with the default at `dev.tugapp.model/default` and the catalog at `dev.tugapp.models/catalog`. The mode is under `dev.permission-mode` with the default under `dev.tugapp.permission-mode`, and the default mode is `auto`. `tugdeck/src/lib/permission-mode.ts` offers five modes in the sheet: Default, Accept Edits, Plan, Auto and Bypass; the Shift+Tab cycle steps through the first four. The app-wide defaults are edited in `settings-session-card-body.tsx` through `AiConfigEditor`. **(verified 2026-12-21)**

### Sign in with ChatGPT

[F17]–[F21] and [F35] come from runs of `tugtool openai` on 2026-12-20 and 2026-12-21 against a ChatGPT Plus account. The protocol itself is OpenAI's documentation at `https://developers.openai.com/siwc/llms.txt`.

**[F17] Dynamic registration admits an open-source client today.** A first sign-in with `client_id=dynamic_agent_client` returned an issued `oaiapp_…` client id and a grant carrying all six scopes, `chatgpt.tokens.use.direct` among them. No interest form or review was needed. **(verified by run)**

**[F18] A refresh replaces the refresh token, and may be made early.** The access token lasts one hour and the refresh token thirty days. `earliest_refresh_at` is unix seconds, 55 minutes after issue. A refresh made one minute after sign-in succeeded all the same, so the field is advice and not a gate. A reused refresh token ends the sign-in, by the documentation. **(verified by run, except the last sentence)**

**[F19] The model list is rich enough to drive the model settings without Codex.** `GET /v1/models` answered 13 models, 9 of them listed, Astra, Sol, Terra and Luna among them. Each entry carries `display_name`, `description`, `visibility`, `priority`, `context_window`, `supported_reasoning_levels` with a default, `service_tiers`, `input_modalities`, and Codex's own settings for the model, `minimal_client_version` among them. Astra and Sol name `0.166.0`. **(verified by run)**

**[F20] A request reports its tokens and nothing about the plan.** `response.completed` carries `usage` with input, output, cached and reasoning token counts. The response headers carried a request id and no limit, quota or reset value. **(verified by run)**

**[F21] The stream carries more events than the documentation names.** Beside `response.output_text.delta` and `response.completed`: `response.created`, `response.in_progress`, the `output_item` and `content_part` pairs, `response.output_text.done`, and a `response.metadata` event holding moderation results. **(verified by run)**

**[F35] Renewing the sign-in does not end the previous access token.** A token kept answering `GET /v1/models` after a refresh had replaced it, at once and fifteen seconds later. A running Codex is therefore not cut off when another process renews. **(verified by run)**

**[F38] The sign-in already exists as code, outside tugcast.** `tugrust/crates/tugopenai-core` holds the authorize URL, the callback reader, the token forms, ID-token verification, the model-list reader and a server-sent-event parser, with 24 unit tests. `tugtool openai login | status | models | request | run | refresh | logout` drives it, keeping the credential in the Keychain (service `dev.tugapp.openai`) behind a file lock. `logout` and a second sign-in with the saved client have not been run. **(verified by run, except as said)**

### Codex

[F22]–[F34] come from `just capture-codex-capabilities` against `codex-cli 0.179.0`, installed by Homebrew. The capture is `capabilities-codex/0.179.0/`: Codex's own schema, its method list, every line of traffic from seventeen probes, and a summary. No other version has been captured.

**[F22] `codex app-server` is a long-lived control protocol, and a large one.** Messages are newline-delimited JSON over stdio with `id` and `method` and no `jsonrpc` field. Version 0.179.0 has 110 client requests, 10 requests the server makes of the client, and 88 notifications. `codex app-server generate-json-schema` writes the whole of it. **(verified by run)**

**[F23] OpenAI's documented launch works with Tug's token and no Codex login.** With the `openai_chatgpt_plan` provider given by `-c` flags, the token in the environment variable `ACCESS_TOKEN` and a scratch `CODEX_HOME`, turns ran on the plan. Codex's help calls `-c` deprecated; it still works. **(verified by run)**

**[F24] Approvals are requests that pause the turn.** A shell command and a patch arrive as `item/commandExecution/requestApproval` and `item/fileChange/requestApproval`, answered `accept`, `acceptForSession`, `decline` or `cancel`. The finished items are `commandExecution` (command, exit code, output, duration) and `fileChange` (path, kind, diff). **(verified by run)**

**[F25] Interrupt, compaction, and model and effort per turn are all requests.** `turn/interrupt` ended a streaming turn as `interrupted`. `thread/compact/start` compacted in six seconds and the thread kept its content. `turn/start` takes `model` and `effort`, and a turn moved from one model to another inside one thread. `thread/start` takes `developerInstructions`. **(verified by run)**

**[F26] A question to the user arrives as an agent message, not a request.** It came as an `agentMessage` item with `delivery: "async"` and a `questions` list of titles and options; the turn stayed open and `turn/steer` carried the answer in. The blocking `item/tool/requestUserInput` request is in the schema and this model did not use it. **(verified by run)**

**[F27] Earlier turns can be given to a thread as real history.** `thread/inject_items` appends raw Responses items to what the model sees, and the model answered from an injected exchange. **(verified by run)**

**[F28] A restarted process resumes a thread.** After the process was stopped, a new one answered `thread/resume` with the thread's seven turns and the model still held the earlier content. **(verified by run)**

**[F29] A refused token fails the turn with a status Tug can read.** Codex retried five times, reporting `Reconnecting... n/5`, and ended the turn `failed` with `codexErrorInfo.httpConnectionFailed.httpStatusCode: 401`. The schema also holds a request the server makes of its client, `account/chatgptAuthTokens/refresh`; it belongs to a way of signing Codex in that Tug's launch does not use, and was not exercised. A token that runs out is reported differently, and worse. A probe on 2026-12-21 started Codex with 38 seconds left on its token: a turn inside that time completed; a turn whose command slept past the expiry failed; and so did the next turn. Both failed with HTTP 400 `Bad Request`, `codexErrorInfo: "other"` and no retry, which says nothing about the token. A new process given a fresh token then answered `thread/resume` and recalled a word from the first turn. **(verified by run, for a token refused from the start and for one that expired during a turn)**

**[F30] Codex has a PreToolUse hook whose input is Claude's shape.** A `hooks.json` in `CODEX_HOME` with a `PreToolUse` command hook was read. Its input carried `tool_name: "Bash"`, `tool_input.command`, `tool_use_id`, `session_id`, `cwd`, `transcript_path`, `model` and `permission_mode`, and its `updatedInput` rewrote the command that ran. Only a shell call was tested; what the hook sees for a patch was not. **(verified by run)**

**[F31] Codex runs a hook only once its hash is trusted.** A new hook lists as `untrusted` and is skipped. Writing `[hooks.state."<key>"] trusted_hash = "<hash>"` into that home's `config.toml` made it `trusted`, with both values read from `hooks/list`. **(verified by run)**

**[F32] Codex reports tokens per turn and nothing about the plan under Tug's token.** `thread/tokenUsage/updated` carries input, cached, output and reasoning tokens and the model's context window. `account/rateLimits/updated` arrives with every field null, and `account/rateLimits/read` and `account/usage/read` are refused without Codex's own login. A turn of two words cost about 9,100 input tokens, most of them Codex's instructions, cached. **(verified by run)**

**[F33] A skill in the Codex home runs.** A `SKILL.md` under `CODEX_HOME/skills/<name>/` was found by `skills/list` and ran when invoked as `$name` in the prompt's text, and again when sent as a `skill` input item. **(verified by run)**

**[F34] Codex CLI is Apache-2.0, and is installed four ways.** Its README lists a standalone installer, `npm install -g @openai/codex`, `brew install --cask codex`, and archives on GitHub Releases. The Homebrew install is 452 MB. **(verified by reading the repository)**

**[F39] Codex's permission vocabulary is three settings, not one mode.** From the captured schema: an approval policy of `untrusted`, `on-request` or `never`; a sandbox of `read-only`, `workspace-write` or `danger-full-access`; and a reviewer for approvals of `user` or `auto_review`, the second being a model that decides in the user's place. How each combination behaves was read from the schema's descriptions and not run. **(enums verified from the capture; behaviour not run)**

---

## Decisions {#decisions}

### The shape

**[B01] The target is another agent CLI, and Codex CLI is first.** A borrowed harness keeps someone else's tool loop, sandbox, session storage and model instructions, so the work is one adapter plus deciding what differs. A raw model API would have Tug build all of that. The capture bears it out: approvals, interrupt, compaction, resume and per-turn model choice are all there ([F24], [F25], [F28]).

**[B13] No Claude model sits between the user and an OpenAI model.** No orchestrator and no negotiator: the Codex engine is plain machinery.

**[B09] The adapter targets `codex app-server`.** `codex exec --json` is one process per turn with no approval round trip, which would cost the permission dialog and the mid-turn interrupt.

**[B02] Plain sessions come first; arcs on Codex are the second phase.** The first phase is a session the user can run on an OpenAI model. Arcs follow, because they pull in skill invocation, compaction between stages, a model per stage and turn-boundary enforcement all at once ([F11]).

**[B03] Claude Code stays a required install and keeps all background model work.** Commit drafts, the classifier, the Observer and Operator, the merge resolver and auto-titles stay on `claude -p`, and a Codex session's title comes from that same pool. Revisit only if someone wants an OpenAI-only setup.

**[B14] `codex` is installed by the user and never bundled.** Tug does not bundle `claude` either. Configure Tug gains an optional row for it, and a user who wants only Claude's models installs nothing more.

**[B21] The oldest Codex Tug runs against is `0.166.0`.** The user's call on 2026-12-21, so that Astra and Sol are usable ([F19]). It is kept in `capabilities-codex/FLOOR` beside a `LATEST`, as `capabilities/` keeps Claude's. Only `0.179.0` has been captured, so the floor is a claim until an older version is captured or a user reports one; a Codex below the floor is refused with the upgrade named, and one between the floor and the capture runs.

### Sign-in and the credential

**[B11] Tug owns the OpenAI sign-in, and hands Codex the token.** tugcast runs the documented flow (dynamic registration, PKCE, a loopback callback), refreshes and revokes, and reads the model list from `GET /v1/models`. Codex is launched with the access token in its environment and runs no login of its own ([F23]). Sign-in and the model list are therefore Tug surfaces: a row in Configure Tug and in Settings beside Claude's, following `feeds/claude_auth.rs`.

**[B16] The direct OpenAI client in tugcast stays small.** It is `tugopenai-core` ([F38]): sign-in, refresh, revoke and the model list. It runs no tool loop. `tugtool openai` keeps its verbs and shares the store and the lock.

**[B12] The credential lives in the Keychain, machine-wide, behind one lock.** The refresh token is replaced on every refresh and a reused one ends the sign-in ([F18]), so two instances, or tugcast and `tugtool`, must never refresh at once. No surface prints a token, and a token reaches a child process only through its environment.

**[B22] A Codex process never outlives its token.** The token in a running process's environment cannot be replaced, and it stays good for its own hour whoever renews ([F35]). So tugcast renews before a launch when the token is near its end, and a session's Codex process is restarted between turns, with `thread/resume` ([F28]), once its token is within the renewal margin. A failed turn is judged by Tug's own clock, not by Codex's error, because an expired token fails as a bare 400 and not a 401 ([F29]): when a turn fails and the process's token has passed its expiry, or the failure is a 401, tugcast renews, restarts the process, resumes the thread and offers the turn again. A turn is also never started on a process whose token has less than the renewal margin left, which leaves only a single turn longer than the token's remaining life to be caught this way.

**[B23] OpenAI's required surfaces are built as its guidelines give them.** The sign-in button reads "Continue with ChatGPT"; a session on the plan is labelled "Using ChatGPT plan" with a "Manage usage" link to `https://chatgpt.com/settings/usage`; a first sign-in shows the one-time notice. A plan-limit error pauses the session and shows that link. Tug shows per-turn tokens and context use from [F32], and no plan meter, because the plan's limits are not readable under Tug's token.

**[B17] An API key or interest-form path is the second phase.** The first phase is the subscription sign-in alone.

### The engine

**[B04] Engine is a property of each stretch of a session, not of the whole session.** A stretch is a segment of the session's line, and the engine seams arc puts the engine on the segment and carries it to the spawner, so each segment's id is its thread on its own engine. A deck can hold Claude and Codex sessions side by side, and one session can move between them ([B18]).

**[B05] The existing `tugproto` IPC stays the contract, and the Codex engine imitates it.** The engine sits beside `SessionManager` and `StubReplayEngine` in tugcode ([F04]) and synthesises the `(msg_id, block_index)` keys, `tool_use_id` pairing and usage fields the reducer expects. Names are neutralised only after a second producer shows which ones hurt. This keeps the reducer and transport untouched.

**[B06] Codex's shell and patch items are emitted in the `Bash` and `Edit`/`Write` shapes.** They then get the real blocks, and `feeds/attribution.rs` and the 37 lines of [F03] read them unchanged because they match by name. Everything else lands in `DefaultToolBlock`.

**[B07] The adapter journals each turn in the record shape Tug's transcript readers already parse, and replay reads the journal.** Amended on 2026-12-21: the shape is `tuglaws/transcript-contract.md`, written and tested by the engine seams arc, and the journal lives at the path that arc's history door names for a Codex segment. Codex's own thread is still what gives the model its context on resume. The journal gives the picker, turn counts, semantic ingest and `tugtool session show` a Tug-owned source, and avoids tracking a second on-disk transcript format across versions ([F12]).

**[B24] Approvals, questions and interrupt use the surfaces Tug has.** An approval request ([F24]) opens the existing permission dialog; "always allow" answers `acceptForSession`. A question ([F26]) opens the existing question dialog and its answer goes in by `turn/steer`. Stop sends `turn/interrupt`. `/compact` sends `thread/compact/start` ([F25]).

**[B19] Tug starts Codex with a `CODEX_HOME` of its own.** The home lives under Tug's data directory and holds the hook, its trust ([F31]) and Tug's settings. The cost is that a user's own Codex configuration, such as their MCP servers, does not apply to a Tug session until Tug offers a way to bring it in.

**[B10] Tug never reads or writes the user's `~/.codex`, and never writes into a project to inject hooks or instructions.** [B19] is how that holds: everything Codex is given comes from Tug's home or the launch.

**[B25] The same hook serves both engines.** `tugtool hook pre-tool-use` is registered in Tug's Codex home and trusted there ([F30], [F31]). Its input is already Claude's shape, so the Bash call id, the test-runner wrap and the unreadable-edit gate apply to a Codex shell call as they do to Claude's. What it does for a patch waits on reading what the hook is sent for one.

**[B15] The capture is the drift guard.** `just capture-codex-capabilities` records Codex's surface per version beside Claude's, the adapter is written against the capture, and its recorded traffic is the fixture corpus for the adapter's tests.

### What the user sees

**[B20] The engine is chosen with its own control, named AI Engine.** The user's design of 2026-12-21, replacing the earlier idea that picking an OpenAI model would move a session. The Z4B chip that shows "Claude Code" and its version ([F36]) becomes the engine control: a choice group whose items are Claude Code and OpenAI Codex, built on `TugSegmentedControl`, the component the user called a choice group. Changing it asks for confirmation in a `TugConfirmPopover` and then re-seats the session on the other engine, as a session reload does. The engine's version and the report the chip opens today stay reachable from it. OpenAI Codex is offered only when `codex` is installed at or above the floor and the user is signed in; otherwise the item says what is missing.

**[B26] AI Model Settings shows the models of the session's engine, and each engine remembers its own.** The Codex list is [F19]'s listed models with their reasoning levels as effort. The stored model, effort and mode ([F37]) become per engine, for a card and for the app-wide default, so moving a session back finds the model it had. Settings gains a default engine for new sessions beside the per-engine defaults.

**[B27] The mode setting reads the same on both engines.** The user's call on 2026-12-21: Tug's existing mode names for now. Each maps to Codex's three settings ([F39]):

| Tug's mode | Approval policy | Sandbox | Reviewer |
|---|---|---|---|
| Default | `untrusted` | `workspace-write` | `user` |
| Accept Edits | `on-request` | `workspace-write` | `user` |
| Plan | `on-request` | `read-only` | `user` |
| Auto | `on-request` | `workspace-write` | `auto_review` |
| Bypass | `never` | `danger-full-access` | `user` |

The pairs are this brief's reading of the schema, and each is confirmed by a capture probe before it ships. Plan on Codex is a read-only session, without Claude's plan-approval step, and that is a recorded divergence. If `auto_review` is not available under Tug's token, Auto falls back to Accept Edits' row and says so.

**[B18] A switch carries the conversation.** Confirmed by the user on 2026-12-21. The session keeps one thread per engine, created the first time that engine is used. A switch hands the incoming engine the turns it has not seen: user and assistant prose and one line per tool call, as `tugtool session show` renders them, given to Codex by `thread/inject_items` ([F27]). Switching back resumes the old thread and hands it only the turns made while it was away. A switch is refused mid-turn. What it costs is accepted: the incoming model reads earlier turns rather than having produced them, reasoning never transfers, tool output arrives summarised, the first turn after a switch pays for the handed-over history uncached, and a history larger than the incoming model's window is handed over as a summary.

**[B08] The chrome gates on what the engine claims.** The engine sends its capabilities ([F05]), and rewind, `/btw`, the Claude-only sheets and Claude's slash commands appear only on an engine that claims them.

**[B28] No Claude-only feature is ported in the first phase, and the differences are kept as a list.** The user's call on 2026-12-21: "we should maintain a list of such *Feature Divergences* so we can track them, and perhaps make some ports later." The list is `tuglaws/engine-divergences.md`, one row per feature saying which engine has it, what the other shows instead, and whether a port is wanted. Any step that hides or changes a feature on one engine adds its row in the same change. It starts with:

- rewind of files and conversation;
- `/btw` side questions;
- the skills, agents, hooks, memory and permissions sheets, which read `~/.claude/`;
- Claude's local slash commands, other than those [B24] maps;
- Plan mode's approval step ([B27]);
- arcs, and tugplug's skills ([B02]);
- plan usage and rate limits, which Codex cannot report ([F32]);
- the user's own Codex configuration ([B19]);
- bespoke tool blocks for Codex's other tools ([B06]);
- sessions made in Codex outside Tug, which the picker does not list.

---

## Open Questions {#open-questions}

- **Which of Tug's prompt files a Codex session is given.** Fifteen files ride Claude's system prompt ([F11]), and `thread/start` takes `developerInstructions` ([F25]). Some describe what the card renders (prose rules, charts, diagrams, run and prompt offers, references, landings) and suit any engine; others name Claude's tools or arcs. The arc's default, unless the user says otherwise: give Codex the files about what the card renders, hold back the ones that name Claude's tools or arcs, and record the held ones as divergences.
- **What the hook is sent for a patch.** [B25] and attribution by receipt depend on it; one capture probe settles it.
- **Whether `auto_review` runs under Tug's token.** [B27]'s Auto row depends on it; one capture probe settles it.

---

## Non-goals {#non-goals}

- **A Claude orchestrator or negotiator.** Rejected by [B13].
- **A raw model API engine with Tug's own tool loop.** Rejected: Tug would own the tool loop, permissions and transcript itself. The direct client of [B16] is for sign-in and the model list alone.
- **A generic agent-protocol adapter.** Rejected as the first target; Codex's own protocol is richer than a common denominator.
- **Switching engines by picking a model.** Replaced by [B20]: an engine change is explicit, confirmed and visible.
- **Bundling `codex`.** Ruled out by [B14].
- **Running Tug without Claude Code, or moving background work off it.** Ruled out by [B03].
- **Arcs on Codex, and an API-key path, in this arc.** Both are the second phase ([B02], [B17]).
- **Porting Claude-only features.** Ruled out for the first phase by [B28]; the list is where a later port starts.
- **Renaming the protocol.** `CODE_*`, `claude_session_id` in wire types and the outbound tags keep their names until [B05]'s condition is met.
- **Using ChatGPT's own backend endpoints, or Codex's login.** OpenAI's documentation forbids the first, and [B11] makes the second unnecessary.

---

## Exit {#exit}

**One arc: the first phase.** Its steps, in the order the pieces depend on each other:

1. The floor and divergence files ([B21], [B28]), and capture probes for the three open questions and the mode pairs of [B27].
2. The credential in tugcast: sign-in, refresh, revoke and the model list on `tugopenai-core`, sharing the Keychain store and lock with `tugtool openai` ([B11], [B12], [B16]).
3. `Codex` added to the engine type the seams arc made, with its spawn, its readiness check and its place behind the history door ([B04]).
4. The Codex engine in tugcode: launch in Tug's `CODEX_HOME`, text and reasoning, shell and patch items in Claude's shapes, token usage, capabilities ([B05], [B06], [B19]).
5. Approvals, questions, interrupt and compaction through the existing dialogs ([B24]); the mode mapping ([B27]).
6. The journal, written to the transcript contract, with replay, resume, the picker and `tugtool session show` checked against a Codex session ([B07]).
7. Token life: renewal before launch, restart and resume between turns, and recovery from a 401 ([B22]).
8. The hook registered and trusted in Tug's Codex home ([B25]).
9. The AI Engine control, AI Model Settings per engine, and the Settings defaults ([B20], [B26]); chrome gating ([B08]).
10. The switch: confirm, re-seat and handover in both directions ([B18]).
11. Sign-in and install rows in Configure Tug and Settings, with OpenAI's required labels and the plan-limit pause ([B14], [B23]).

The second phase is promised and not briefed here: arcs on Codex ([B02]), and the API-key and interest-form path ([B17]). Each gets a brief of its own once this arc has landed and been used.
