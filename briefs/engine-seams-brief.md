<!-- tug-brief: 1f3792a7 -->
# Engine seams: make room for a second engine without adding one

**Purpose:** Tug's code assumes in many places that a session is a Claude Code session. Before a second engine is added, the places that would block one are given a seam, with Claude Code still the only engine and nothing the user sees changed.

---

## Purpose {#purpose}

`briefs/second-session-engine-brief.md` settles a session that runs on OpenAI Codex. Re-checking its facts against the code showed how much of Tug reads Claude facts directly, and the user's response on 2026-12-21 was: "Really actually feels like we should have a preliminary arc to untease these names from Claude and set the stage for a multi-engine architecture." On the evidence: "We can't rely on a November sweep here. We need to do our own sweep afresh." And on a first version of this brief, which had found its readers by search: "I'm concerned with so much still open here and that code that could possibly be impacted—both now and down the road—has not been read."

This brief is that sweep and that arc. It is the first arc of the two; the Codex arc follows it and is smaller for it.

The sweep's main result is that the names are not the problem. Claude's tool names are on 37 lines. What blocks a second engine is four assumptions: that a session's one thread is Claude's, that its history is a file Claude wrote in Claude's directory, that tugcode's engine is `SessionManager`, and that being ready to run means `claude` is installed and signed in.

---

## Evidence {#evidence}

How these were established: every finding is from the tree at `e1cebfade`, on 2026-12-21. Counts are of production code lines: comment lines are left out, and so is everything from a file's `mod tests` onward and every file under a test directory. Each finding says whether its code was **read** (the function bodies, line by line), **read in part**, or **counted**. `tugrust/crates/tugopenai-core` and `tugtool/src/openai.rs` are new spike code and are not counted.

### What does not block a second engine

**[F01] Claude's tool names are on 37 lines in 7 Rust files.** `tugcast/src/feeds/session_digest.rs` has 13 and `feeds/attribution.rs` 11; `tugtool/src/commands/hook.rs` 5; `feeds/agent_supervisor/mod.rs` and `feeds/agent_bridge.rs` 3 each; `semantic/transcript.rs` and `feeds/facts_library.rs` 1 each. An earlier count of 23 files was wrong: it included the test modules inside source files. **(counted)**

**[F02] `tugproto` has two fields named for Claude.** `claudeSessionId` and `claude_code_version` in `tugproto/src/outbound.ts`. The other occurrences of the word in `outbound.ts` and `inbound.ts` are comments. **(counted)**

**[F03] The deck's tool blocks are keyed by tool name through one registry.** `resolveToolBlock` in `tugdeck/src/components/tugways/cards/session-assistant-renderer-dispatch.ts` looks a lowercased name up in `TOOL_BLOCK_REGISTRY` and falls back to `DefaultToolBlock`. A second engine that emits its calls under the same names gets the same blocks. **(read in part)**

### The session and its thread

**[F04] A session is already a line made of segments, and a segment's id is Claude's session id.** `tugcore/src/session_schema.rs` defines `lines` (the callsign, name and card) and `sessions`, one row per segment, keyed by `session_id` and joined to its line by `line_id`. A segment changes when a rewind forks, a stage rotates or a respawn re-identifies; `PendingSegment` (`tugcast/src/feeds/agent_supervisor/ledger_entry.rs`) carries the new id, the one being left and a `kind`. The spawn seam's own doc says the id tugdeck generates is the one "claude adopts as its own session id". Nothing on either table names an engine. **(read)**

**[F05] `sessions.db` is not versioned; `session_index.db` is.** The DDL's own header says `sessions.db` "upgrades itself by idempotent column adds in tugcast", and `session_ledger.rs` holds ten `ALTER TABLE sessions ADD COLUMN` sites that do it. `tugcore/src/session_index.rs` gates on `PRAGMA user_version` with `SESSION_INDEX_SCHEMA_VERSION = 1` and an empty `SESSION_INDEX_MIGRATIONS` list. Its table has a `session_id` documented as the "full claude session uuid", and no engine. **(read)**

**[F06] `claude_session_id` is on 112 lines in 10 tugcast files.** `feeds/agent_supervisor/mod.rs` 31, `feeds/agent_bridge.rs` 29, `external_sessions.rs` 17, `agent_supervisor/spawn.rs` 8, `control/session.rs` 8, `feeds/arc_runner.rs` 7, `control/telemetry.rs` 7, `recorder.rs` 2, `ledger_entry.rs` 2, `control/changeset.rs` 1. The parameter `resume_claude_session_id` is on 21 more lines in `agent_bridge.rs` and `agent_supervisor/mod.rs`. **(counted)**

**[F07] The spawn seam takes nine positional arguments and builds one thing.** `ChildSpawner::spawn_child` (`feeds/agent_bridge.rs`) takes `project_dir`, `session_id`, `session_mode`, `resume_claude_session_id`, `permission_mode`, `relocate_from`, `granted_dirs`, `effort` and `crash_respawn`, under `#[allow(clippy::too_many_arguments)]`. `default_spawner_factory` (`feeds/agent_supervisor/mod.rs`) returns a `TugcodeSpawner` every time, and tugcode's argv is built in `agent_bridge.rs` from those same arguments. **(read)**

### The history

**[F08] The transcript's path is built in many places, not three.** There are three path functions: `transcript_path` in `tugcast/src/session_ledger.rs`, a private `transcript_path` in `tugcore/src/session_finder.rs`, and `session_file` in `tugcast/src/semantic/transcript.rs`. But other code joins the path itself: `latest_assistant_msg_id` and `assistant_msg_id_at` in `session_ledger.rs` each write `dir.join(format!("{session_id}.jsonl"))`, and a search for that shape finds 13 production joins in 7 files: `session_ledger.rs` 5, `external_sessions.rs` 3, and one each in `feeds/draft_engine.rs`, `agent_supervisor/spawn.rs`, `semantic/transcript.rs`, `tugcore/src/session_finder.rs` and `tugtool/src/commands/restore_names.rs`. The first version of this brief said three functions; that was the search's answer, and reading the callers showed it was short. **(the two ledger functions read; the other eleven joins counted by search and not each read, and a join spelled another way would escape the search, which is why [B07] ends in a guard test and not a list)**

**[F09] Sessions are discovered by listing Claude's directory.** `list_session_file_candidates` (`external_sessions.rs`) lists a project's directory under Claude's home and keeps every regular `*.jsonl` file whose stem is a lowercase uuid; the picker's scan parses each. `find_in_projects_tree` (`session_finder.rs`) and `find_transcript` (`tugtool/src/commands/restore_names.rs`) walk the whole `projects/` tree for one id. So a session whose history lives anywhere else is not merely unreadable: the picker never lists it. **(`list_session_file_candidates` and `scan_external_sessions` read; the two walkers read at their signature and doc)**

**[F10] The Rust readers share one kernel, and one reader stands apart.** The first version of this brief said six modules parse the file independently. Reading them shows otherwise:

| Module | What it takes | What it parses with |
|---|---|---|
| `tugcast/src/dead_branch.rs` | which records are on the live branch | its own `RawRecord`: `type`, `subtype`, `uuid`, `parentUuid`, `isSidechain`, `isCompactSummary`, `message.content` |
| `tugcast/src/turn_engine.rs` | the turn count, the one authority for it | its own `EngineRecord`: `type`, `isMeta`, `isCompactSummary`, `permissionMode` (presence only), `message.content`, `message.id`, `message.stop_reason`; and `dead_branch` for the effective sequence |
| `tugcast/src/external_sessions.rs` | the picker's row, the last prompt, the title | its own `ScanRecord`: `type`, `sessionId`, `cwd`, `timestamp`, `aiTitle`, `isMeta`, `isCompactSummary`, `permissionMode`, `message.content`; and both modules above |
| `tugcast/src/semantic/transcript.rs` | passages for the index, from a cursor | `dead_branch`, `turn_engine` and `external_sessions`' classifier, plus `isSidechain`, `timestamp`, `uuid`, and the content blocks `text`, `tool_use` (`id`, `name`, `input`) and `tool_result` (`tool_use_id`, `content`) |
| `tugcore/src/session_transcript.rs` | numbered turns of prose for `tugtool session show`, the Operator, `feeds/work_statement.rs`, `feeds/keeper_replay.rs`, `tugarc-core/src/sketch.rs` | nothing shared: its own loop over `isSidechain`, `timestamp`, `type`, `isMeta`, `isCompactSummary`, `message.content`, and the blocks `text` and `tool_use` |

The kernel's classifier is `user_submission_opens_turn` in `external_sessions.rs`, with the recognisers beside it for Claude's own text: the `<command-name>` envelope, `<task-notification>`, and `[Request interrupted by user`. `session_transcript.rs` decides what opens a turn by a simpler rule of its own (a user record with a `text` block), so its turn numbers can differ from the kernel's count on a session with wakes or slash commands. That difference is in the code today and this arc does not change it. **(`turn_engine.rs`, `dead_branch.rs` and `session_transcript.rs` read whole; `external_sessions.rs` read from its classifier through its scan, lines 285–1340; `semantic/transcript.rs` read from `read_blocks` through `user_blocks`)**

**[F11] `replay.ts` is a translator from typed records to frames, and its types are the record shape.** `tugcode/src/replay.ts` declares the shape it reads: an envelope (`uuid`, `parentUuid`, `timestamp`, `isSidechain`, `promptId`, `agentId`), a `message` (`id`, `role`, `model`, `stop_reason`, `usage` with four token fields, `content`), content blocks (`text`, `thinking`, `tool_use`, `tool_result`, `image`), and entries of type `user`, `assistant`, `system` and `attachment` plus six bookkeeping types it skips. `translateJsonlEntry` dispatches on the type; a user record's `tool_result` blocks become `tool_result` frames and its `toolUseResult` becomes a `tool_use_structured` frame; an assistant record's blocks become `assistant_text`, `thinking_text` and `tool_use` frames and its `usage` the turn's cost. The Rust kernel's docs say it mirrors this file "decision-for-decision". It also carries the live-branch walk and the turn computation the Rust kernel copies, the window resolver, and the splicing of background-agent transcripts, which reads `toolUseResult.isAsync`, `.status` and `.resumedAgentId` and an `origin.kind` of `coordinator`. One reader matches raw text: `jsonlHoldsMsgId` looks for `"id":"<msg id>"` exactly as compact JSON writes it. **(read whole from line 2250 to the end; before that, the types, `translateJsonlEntry` and the tool-result half of `handleUserEntry` read, and `handleAssistantEntry` read for the fields it takes)**

**[F12] tugcode reads, rewrites and resolves the same file.** `journal.ts` (610 lines) resolves the path with `jsonlPathFor`, called from `journal.ts`, `replay-runner.ts`, `rewind.ts` and `session.ts`, and holds the truncation a conversation rewind applies. `rewind.ts` (734 lines) is one class, `Rewind`, behind a `RewindHost` interface typed to Claude (`claudeProcess`, `claudeHome`): it previews and performs a rewind by truncating the file at a user record's `uuid`, writing a fork file for a forked rewind, and sending Claude a `rewind_files` control request. It is reached only through `SessionManager`. **(callers counted; `journal.ts` read at its function list; `rewind.ts` read for its structure, its host interface and every use of the transcript, not line by line)**

**[F13] The file's lifecycle is managed too.** `move_jsonl_to_trash` and `sweep_trash` in `session_ledger.rs` move a deleted session's transcript into a `.tug-trash/` directory inside Claude's project directory and reap it later. **(read at signature and doc)**

**[F20] A transcript holding only the contract's fields replays and reads correctly.** Run on 2026-12-21 with a scratch transcript written by hand, not by Claude: six records, two turns, with a `thinking`, a `text` and a `Bash` `tool_use` block, a `tool_result` with a `toolUseResult`, message ids of the form `resp_a1`, and the model name `gpt-6.2-sol`. `translateJsonlSession` produced the full frame sequence (`add_user_message`, `system_metadata` carrying the model, `thinking_text`, `assistant_text`, `tool_use`, `tool_result`, `tool_use_structured`, two `turn_complete` with `result: success`) and `replay_complete` with `count: 2` and `totalTurns: 2`, reporting no unknown shape and no malformed line. `segmentJsonlOrigins` answered two user turns. `tugtool session show`, pointed at a scratch Claude home, found the file by its id, took the project from the records' `cwd`, and printed both turns with the tool call as `→ Bash(ls)`. Not run: the Rust kernel's count, the picker's scan and the semantic reader, whose code was read ([F10]) and which the arc's fixture tests cover. **(verified by run)**

**[F21] The run and the reading fix five things about how such a file must be written.** Each line is compact JSON, because of the raw-text match in [F11]. Every record carries `cwd`, which the scan compares with the project and the finder reads the project from, and a `sessionId` equal to the file's stem, or the scan takes the file for another session's. The file's stem is a lowercase uuid, or the listing of [F09] skips it. A user record's `uuid` is the submission id the deck minted, because replay hands it back as the turn's `submissionId`. And an assistant record carries a `message.id` and a terminal `stop_reason` (`end_turn`, `stop_sequence`, `max_tokens` or `refusal`) on the record that ends a turn, or the turn never closes. Codex's own thread ids in the capture are lowercase uuids, so a Codex segment's id can be the thread id. **(the first four read and exercised by the run of [F20]; the Codex ids read from `capabilities-codex/0.179.0/traffic.jsonl`)**

### tugcode's engine

**[F14] The inbound dispatch is typed to one class.** `InboundDispatchCtx.sessionManager` (`tugcode/src/inbound-dispatch.ts`) is `SessionManager | null`, and the verb registry `INBOUND_HANDLERS` calls 20 `handle…` methods on it, plus `runReplay`, `cancelReplay` and `requestInflight`. `SessionManager` (`session.ts`) is 5,358 lines. **(`inbound-dispatch.ts` read; `session.ts` read at its constructor and method list)**

**[F15] The second producer is wired by hand.** `main.ts` holds `sessionManager` and `stubReplay` as two variables and branches on which is set at five points: the handshake (`synthesizeHandshake`), a user message (`dispatchTurn`), interrupt, `requestInflight`, and a replay request (`answerReplay`). `StubReplayEngine` (`stub-replay.ts`) has exactly those five methods. It is chosen by the `--stub-transcript` argument, which only a test harness passes. **(read)**

### Readiness

**[F16] The respawn gate asks one question, of `claude`.** `AuthProbe` in `feeds/agent_bridge.rs` has a production arm, `Claude`, which runs `claude auth status --json`, and a test arm, `Fixed`. On a respawn the bridge resolves it to `feeds::claude_auth::AuthState` and publishes `claude_missing` or `auth_required` as the session's error detail. **(read)**

**[F17] The deck refuses a turn at four places when Claude Code is below Tug's floor.** `claudeTooOldTurnRefusal` (`components/chrome/configure-tug-copy.ts`) is called before a turn is sent in `prompt-entry.tsx` and at three points in `session-card.tsx`: the compact, one further command, and the review. The first version of this brief said two readers; the count is four call sites. **(the `prompt-entry.tsx` call read; the three in `session-card.tsx` found by search)**

**[F18] The engine's identity reaches the deck as a version string and nothing else.** `SystemMetadata` (`tugproto/src/outbound.ts`) carries `version`, `model`, `permissionMode`, `tools` and the rest of Claude's `system/init`, all optional and merged field by field in `tugcast/src/session_metadata_merge.rs`. `SessionCapabilities` carries the model list. Neither says which engine is speaking. **(the types read)**

### The deck

**[F19] The deck's Claude code is concentrated in setup, and thin on the session path.** Of the deck's non-test sources, 58 files mention Claude on a code line, 375 lines in all. Setup and update hold 173 of them (`configure-tug.tsx` 63, `configure-tug-copy.ts` 52, `update-tug-rows.tsx` 39, `update-tug.tsx` 19). On the session path the reducer's 19 are function names (`waitsOnClaude`, `unsendWhatClaudeDoesNotHold`) and a `source: "claude"` tag on jobs; `session-engine.ts` reads `claude_session_id` off the init frame; `model-label.ts` strips a `claude-` prefix from model ids; `slash-supported.ts` lists Claude's commands; `action-dispatch.ts` registers eight `claude_…` host actions for install, update and sign-in. **(counted, and the matching lines read for the eleven session-path files; no file read whole)**

---

## Decisions {#decisions}

**[B01] Nothing the user can see changes, and Claude Code stays the only engine.** Every step is a refactor under the existing suites. The arc is done when `just ci` and `just ci-full`'s Rust and TypeScript integration suites are green with the seams in place, and the new tests named below pass. No step adds a Codex code path, a setting, or a control.

**[B02] The engine is a property of a segment.** This makes the engine brief's [B04] concrete, from [F04]: a line already lives through many session ids, so a session that moves between engines is a line with segments on each. `sessions` gains `engine TEXT NOT NULL DEFAULT 'claude'`, in `CREATE_SESSIONS_SQL` and by a self-healing column add beside the ten that exist ([F05]). `session_index` gains the same column by a registered migration that takes `SESSION_INDEX_SCHEMA_VERSION` to 2, because the finder locates a session's history on the machine and must know whose it is. `LedgerEntry` and `PendingSegment` carry it. The segment's `session_id` is then the thread id on that segment's engine, so "one thread id per engine" needs no second column.

**[B03] One type names the engines, in `tugcore`.** `tugcore::engine::Engine`, an enum with `Claude` as its one variant today, with `as_str` and a parse that refuses an unknown name. A row whose engine this build does not know is a session from a newer build: it is listed, and a spawn of it is refused with an error that says so, never defaulted to Claude. tugcast, tugtool and tugarc-core all read the type from tugcore, as they read `session_schema`.

**[B04] Inside tugcast the thread id is named for what it is.** `claude_session_id` becomes `engine_session_id` across the 112 lines of [F06], and `resume_claude_session_id` becomes `resume_engine_session_id`. This is the one rename the arc makes, and it is made because the field's meaning is about to widen. Wire names are untouched: tugcode's `--resume-session` argument, `tugproto`'s `claudeSessionId`, and the `claude_session_id` the deck reads off the init frame ([F19]) keep their spelling ([B11]).

**[B05] A spawn is described by one value that names its engine.** `spawn_child`'s nine arguments ([F07]) become one `SpawnRequest` struct with an `engine` field, which also retires the `too_many_arguments` allowance. tugcast passes tugcode `--engine claude`; `main.ts` parses it, defaults to `claude` when absent so an older harness still runs, and exits with an error frame on a name it does not know. The `spawn_session` control payload gains an optional `engine`, absent meaning Claude; the deck does not send it yet.

**[B06] tugcode has an engine interface, and both producers implement it.** A new `tugcode/src/engine.ts` declares `SessionEngine`: the handshake, a user message, interrupt, the in-flight request, a replay request and its cancel, shutdown, and the remaining verbs of `INBOUND_HANDLERS`. The first seven are required. The rest are optional, because they are things only some engines can do (rewind, a side question, adding a directory, stopping a task), and the dispatch treats an absent one as it treats a null manager today. `SessionManager` implements the interface unchanged in behaviour. `StubReplayEngine` implements the required part, mapping its five methods ([F15]), so `main.ts` holds one `engine` variable and its five branches go. `InboundDispatchCtx.sessionManager` becomes `engine: SessionEngine | null`. A test asserts both classes satisfy the interface and that every verb in `INBOUND_VERBS` is either on it or handled without an engine.

**[B07] A session's history is found and listed through one door, and a test keeps it the only one.** `tugcore` gains a `transcript_source` module with two functions, each told the engine: where one segment's history is, and which histories a project holds. The first replaces the three path functions and every inline join of [F08]; the second replaces the directory listing of [F09], with Claude's arm listing Claude's directory exactly as now. The tree walkers stay as the Claude arm's way of finding a session Tug never started, and the trash functions of [F13] take their paths from the door. In tugcode, `jsonlPathFor` is already the one door for its four callers ([F12]) and takes the engine the same way. Because [F08] could not list every join by reading, the door is enforced, not trusted: a test in the style of `no_ad_hoc_ledger_opens` fails the build if production code outside the door builds a path ending in `.jsonl` under a session id, so a join this brief missed is found by the arc, and one added later is refused.

**[B08] The readers are not merged, and the record shape they read is made law.** [F10] shows the count, the picker and the semantic ingest already share one kernel, so there is no six-way merge to do; `session_transcript.rs` stands apart with its own turn rule, and bringing it onto the kernel would change the turn numbers `tugtool session show` prints, which is a product change and not this arc's. What the arc adds is the shape written down: `tuglaws/transcript-contract.md` states the fields [F10] and [F11] list, by reader, and the writing rules of [F21], and marks which are needed for a turn to count, to render, to index and to resume. A hand-written fixture holding only those fields is added, with a test per reader: the kernel counts its turns, the scan produces its row, the semantic reader its passages, `session_transcript` its numbered turns, the ledger its anchor, and `replay.ts` its frames.

**[B09] A second engine writes its history in that shape.** This amends the engine brief's [B07]. [F11] is the ground: `replay.ts` is a translator from typed records to frames and reads nothing that only Claude could have written, and the Rust kernel mirrors it. So a Codex journal written to the contract, at the path the door names, is served by the readers that exist. [F20] is the proof: a transcript written by hand to the contract replayed to the right frames and read back as the right turns. The contract did not need to grow; it needed the five rules of [F21] about how the file is written, which are now part of it. Two limits remain. The recognisers in the kernel are for text Claude itself writes ([F10]), so a journal never contains it and they never fire. And rewind, retraction and background-agent splicing read fields only Claude writes ([F11], [F12]); a second engine that wants them needs more than the contract, and the engine brief lists rewind as a divergence.

**[B10] Readiness is asked of the session's engine.** `AuthProbe::Claude` becomes a probe chosen from the segment's engine, with Claude's arm doing exactly what it does now ([F16]). The detail strings `claude_missing` and `auth_required` are read by the deck and stay as they are.

**[B11] The deck is told the engine as data, and the turn refusal reads it.** `SystemMetadata` gains an optional `engine`, set by tugcode from its `--engine` argument and merged by `session_metadata_merge.rs` like its neighbours ([F18]); the deck's session metadata store keeps it, defaulting to Claude when a frame omits it. The four call sites of [F17] become one function that takes the session's engine and applies the Claude floor only to a Claude session, and `SessionRouteIndicatorBadge` takes its label from the engine instead of a literal. With one engine, neither changes what is drawn. The rest of [F19] is left: setup and update are Claude's own surfaces, and the session-path names are the Codex arc's to gate or rename as it gives a Codex session something to show.

**[B12] Names that a second engine does not trip over are left alone.** The tool names ([F01]), `tugproto`'s tags and its two Claude-named fields ([F02]), the `CODE_*` feed ids, `ClaudeHome`, the reducer's function names, and files named for what they are (`claude_auth.rs`, `claude_download.rs`, `claude_usage.rs`, `claude-process.ts`, `claude-wire.ts`). The engine brief has a second engine emit Claude's tool names and shapes, so those lines keep working, and renaming them would touch the deck's blocks and every fixture for nothing.

---

## Open Questions {#open-questions}

- **None that changes what is built.** The question this section held, whether a contract-only transcript renders, was settled by the run of [F20]. What stays untested until the arc's fixture tests exist is the Rust kernel's count, the picker's scan and the semantic reader on such a file; their code was read and nothing in it reads a field the contract lacks.

---

## Non-goals {#non-goals}

- **Any Codex code.** No adapter, no sign-in in tugcast, no control, no setting. That is `briefs/second-session-engine-brief.md`.
- **Renaming tool names, protocol tags or Claude-named files.** Ruled out by [B12].
- **Moving `session_transcript.rs` onto the kernel's turn rule.** It would renumber the turns `tugtool session show` prints ([B08]).
- **A Tug-owned transcript store that replaces Claude's file.** Claude's file stays the truth for a Claude session.
- **Making setup, update, the Claude-only sheets and the slash commands engine-aware.** The Codex arc gates them, with the capabilities the engine claims.
- **Changing what `--stub-transcript` replays or how app-tests use it.** The stub gains an interface, not behaviour.

---

## Exit {#exit}

**One arc.** Its steps, in the order they depend on each other. Each leaves the suites green.

1. **The transcript contract.** Write `tuglaws/transcript-contract.md` from [F10], [F11] and [F21]; add the fixture, which is the transcript of [F20], and its six tests ([B08], [B09]). First, because it is a document and tests only, and it turns a scratch run into a standing guard.
2. **The engine type and the columns.** `tugcore::engine`; `sessions.engine` and the `session_index` migration; `LedgerEntry` and `PendingSegment` carrying it; the unknown-engine refusal ([B02], [B03]). Tests: a ledger made before the column opens and reads `claude`; an index at version 1 migrates to 2; a row with an unknown engine is listed and not spawned.
3. **The thread id rename.** `engine_session_id` across tugcast ([B04]). No test changes meaning; the compiler finds every site.
4. **The spawn request.** `SpawnRequest`, `--engine` to tugcode, the optional `engine` in `spawn_session` ([B05]). Tests: the argv carries the engine; tugcode refuses an unknown one with an error frame.
5. **The engine interface in tugcode.** `engine.ts`, both producers on it, one variable in `main.ts`, the dispatch context retyped ([B06]). Tests: the interface coverage test; the stub's existing suite unchanged.
6. **The history door.** `tugcore::transcript_source` with its two functions, every path function and inline join routed through it, the listing and the walkers behind it, `jsonlPathFor` told the engine, and the guard test ([B07]). Tests: the door answers what the old functions answered for a fresh session, a forked one and a relocated one; the listing returns the same candidates; the guard fails on a planted join.
7. **Readiness by engine.** The probe chosen from the segment ([B10]). Tests: the existing respawn tests, with the probe now selected by engine.
8. **The engine in the deck's data.** `SystemMetadata.engine`, the merge, the store, the one refusal function and the badge's label ([B11]). Tests: a frame without the field reads as Claude; the decoder catalog test covers the new field; the refusal is not applied to a session whose engine is not Claude.

The Codex arc, on `briefs/second-session-engine-brief.md`, waits on this one.
