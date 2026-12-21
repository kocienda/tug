<!-- tug-brief: 1f3792a7 -->
# Engine seams: make room for a second engine without adding one

**Purpose:** Tug's code assumes in many places that a session is a Claude Code session. Before a second engine is added, the places that would block one are given a seam, with Claude Code still the only engine and nothing the user sees changed.

---

## Purpose {#purpose}

`briefs/second-session-engine-brief.md` settles a session that runs on OpenAI Codex. Re-checking its facts against the code showed how much of Tug reads Claude facts directly, and the user's response on 2026-12-21 was: "Really actually feels like we should have a preliminary arc to untease these names from Claude and set the stage for a multi-engine architecture." And on the evidence: "We can't rely on a November sweep here. We need to do our own sweep afresh."

This brief is that sweep and that arc. It is the first arc of the two; the Codex arc follows it and is smaller for it.

The sweep's main result is that the names are not the problem. Claude's tool names are on 37 lines. What blocks a second engine is four assumptions: that a session's one thread is Claude's, that its history is a file Claude wrote, that tugcode's engine is `SessionManager`, and that being ready to run means `claude` is signed in.

---

## Evidence {#evidence}

How these were established: every finding is from the tree at `006fb1dbf`, on 2026-12-21. Counts are of production code lines: comment lines are left out, and so is everything from a file's `mod tests` onward and every file under a `tests/` directory. Functions were found by search and then read at their signature and doc comment; their bodies were not read in full, and each finding says where that matters. `tugrust/crates/tugopenai-core` and `tugtool/src/openai.rs` are new spike code and are not counted.

### What does not block a second engine

**[F01] Claude's tool names are on 37 lines in 7 Rust files.** `tugcast/src/feeds/session_digest.rs` has 13 and `feeds/attribution.rs` 11; `tugtool/src/commands/hook.rs` 5; `feeds/agent_supervisor/mod.rs` and `feeds/agent_bridge.rs` 3 each; `semantic/transcript.rs` and `feeds/facts_library.rs` 1 each. An earlier count of 23 files was wrong: it included the test modules inside source files. **(verified by count)**

**[F02] `tugproto` has two fields named for Claude.** `claudeSessionId` and `claude_code_version` in `tugproto/src/outbound.ts`. The other 127 occurrences of the word in `outbound.ts` and `inbound.ts` are comments. **(verified by count)**

**[F03] The deck's tool blocks are keyed by tool name through one registry.** `resolveToolBlock` in `tugdeck/src/components/tugways/cards/session-assistant-renderer-dispatch.ts` looks a lowercased name up in `TOOL_BLOCK_REGISTRY` and falls back to `DefaultToolBlock`. A second engine that emits its calls under the same names gets the same blocks. **(verified by reading)**

### The session and its thread

**[F04] A session is already a line made of segments, and a segment's id is Claude's session id.** `tugcore/src/session_schema.rs` defines `lines` (the callsign, name and card) and `sessions`, one row per segment, keyed by `session_id` and joined to its line by `line_id`. A segment changes when a rewind forks, a stage rotates or a respawn re-identifies; `PendingSegment` (`tugcast/src/feeds/agent_supervisor/ledger_entry.rs`) carries the new id, the one being left and a `kind`. Nothing on either table names an engine. **(verified by reading the DDL)**

**[F05] `sessions.db` is not versioned; `session_index.db` is.** The DDL's own header says `sessions.db` "upgrades itself by idempotent column adds in tugcast", and `session_ledger.rs` holds ten `ALTER TABLE sessions ADD COLUMN` sites that do it. `tugcore/src/session_index.rs` gates on `PRAGMA user_version` with `SESSION_INDEX_SCHEMA_VERSION = 1` and an empty `SESSION_INDEX_MIGRATIONS` list. Its `session_index` table has a `session_id` documented as the "full claude session uuid", and no engine. **(verified by reading)**

**[F06] `claude_session_id` is on 112 lines in 10 tugcast files.** `feeds/agent_supervisor/mod.rs` 31, `feeds/agent_bridge.rs` 29, `external_sessions.rs` 17, `agent_supervisor/spawn.rs` 8, `control/session.rs` 8, `feeds/arc_runner.rs` 7, `control/telemetry.rs` 7, `recorder.rs` 2, `ledger_entry.rs` 2, `control/changeset.rs` 1. The parameter `resume_claude_session_id` is on 21 more lines in `agent_bridge.rs` and `agent_supervisor/mod.rs`. **(verified by count)**

**[F07] The spawn seam takes nine positional arguments and builds one thing.** `ChildSpawner::spawn_child` (`feeds/agent_bridge.rs`) takes `project_dir`, `session_id`, `session_mode`, `resume_claude_session_id`, `permission_mode`, `relocate_from`, `granted_dirs`, `effort` and `crash_respawn`, under `#[allow(clippy::too_many_arguments)]`. `default_spawner_factory` (`feeds/agent_supervisor/mod.rs`) returns a `TugcodeSpawner` every time, and tugcode's argv is built in `agent_bridge.rs` from those same arguments. **(verified by reading)**

### The history

**[F08] Claude's transcript file is found by three separate path functions and three walkers.** The path functions are `transcript_path` in `tugcast/src/session_ledger.rs`, a private `transcript_path` in `tugcore/src/session_finder.rs`, and `session_file` in `tugcast/src/semantic/transcript.rs`; `locate_transcript` in `feeds/operator.rs` composes the first two. The walkers, which search Claude's `projects/` tree rather than derive a path, are `find_in_projects_tree` (`session_finder.rs`), `find_transcript` (`tugtool/src/commands/restore_names.rs`) and `scan_external_sessions` (`external_sessions.rs`). Calls to the path functions are in 11 production files, `external_sessions.rs` (17), `session_ledger.rs` (8), `feeds/operator.rs` (6) and `semantic/transcript.rs` (5) chief among them. **(verified by search)**

**[F09] Six Rust modules parse the transcript's records independently.** Each reads raw JSON lines for its own purpose:

| Module | What it takes from the file |
|---|---|
| `tugcore/src/session_transcript.rs` | numbered turns of prose and one line per tool call, for `tugtool session show`, the Operator's transcript verb, `feeds/work_statement.rs`, `feeds/keeper_replay.rs` and `tugarc-core/src/sketch.rs` |
| `tugcast/src/external_sessions.rs` | the picker's row for a session, the user's submissions, and the cached metrics; `scribe.rs` and `feeds/draft_engine.rs` reuse its classifier for a session's prompts |
| `tugcast/src/turn_engine.rs` | the turn count, the single authority for it |
| `tugcast/src/dead_branch.rs` | which records are on the live branch, from the `uuid` and `parentUuid` chain |
| `tugcast/src/semantic/transcript.rs` | passages for the semantic index, read incrementally from a cursor |
| `tugcast/src/session_ledger.rs` | the newest assistant `message.id`, the anchor a durable row is tied to (`latest_assistant_msg_id`, `assistant_msg_id_at`) |

**(modules and their public functions verified by reading signatures and docs; the exact set of record fields each depends on was not extracted, and that is this arc's first step)**

**[F10] tugcode reads and rewrites the same file.** `tugcode/src/replay.ts` (3,649 lines) turns it into the frames a restored card replays, `rewind.ts` (734) truncates it, and `journal.ts` (610) resolves its path with `jsonlPathFor`, which is called from `journal.ts`, `replay-runner.ts`, `rewind.ts` and `session.ts`. **(file sizes and callers verified; `replay.ts` was not read)**

**[F11] The file's lifecycle is managed too.** `move_jsonl_to_trash` and `sweep_trash` in `session_ledger.rs` move a deleted session's transcript into a `.tug-trash/` directory inside Claude's project directory and reap it later. **(verified by reading signatures and docs)**

### tugcode's engine

**[F12] The inbound dispatch is typed to one class.** `InboundDispatchCtx.sessionManager` (`tugcode/src/inbound-dispatch.ts`) is `SessionManager | null`, and the verb registry `INBOUND_HANDLERS` calls 20 `handle…` methods on it, plus `runReplay`, `cancelReplay` and `requestInflight`. `SessionManager` (`session.ts`) is 5,358 lines. **(verified by reading)**

**[F13] The second producer is wired by hand.** `main.ts` holds `sessionManager` and `stubReplay` as two variables and branches on which is set at five points: the handshake (`synthesizeHandshake`), a user message (`dispatchTurn`), interrupt, `requestInflight`, and a replay request (`answerReplay`). `StubReplayEngine` (`stub-replay.ts`) has exactly those five methods. It is chosen by the `--stub-transcript` argument, which only a test harness passes. **(verified by reading)**

### Readiness

**[F14] The respawn gate asks one question, of `claude`.** `AuthProbe` in `feeds/agent_bridge.rs` has a production arm, `Claude`, which runs `claude auth status --json`, and a test arm, `Fixed`. On a respawn the bridge resolves it to `feeds::claude_auth::AuthState` and publishes `claude_missing` or `auth_required` as the session's error detail. **(verified by reading)**

**[F15] The deck refuses a turn when Claude Code is below Tug's floor.** `prompt-entry.tsx` calls `claudeTooOldTurnRefusal` before every turn it sends; `session-card.tsx` and `components/chrome/configure-tug-copy.ts` use it too. **(verified by search; the call in `prompt-entry.tsx` read)**

**[F16] The engine's identity reaches the deck as a version string and nothing else.** `SystemMetadata` (`tugproto/src/outbound.ts`) carries `version`, `model`, `permissionMode`, `tools` and the rest of Claude's `system/init`, all optional and merged field by field in `tugcast/src/session_metadata_merge.rs`. `SessionCapabilities` carries the model list. Neither says which engine is speaking. **(verified by reading the types)**

### What was not swept

The deck was swept by count and by the readings above, not file by file: 184 of its non-test source files mention Claude somewhere, most of them in comments or in the Claude-only sheets. This arc changes two things in the deck ([B10]) and leaves the rest to the Codex arc, which decides what a Codex session shows.

---

## Decisions {#decisions}

**[B01] Nothing the user can see changes, and Claude Code stays the only engine.** Every step is a refactor under the existing suites. The arc is done when `just ci` and `just ci-full`'s Rust and TypeScript integration suites are green with the seams in place, and the new tests named below pass. No step adds a Codex code path, a setting, or a control.

**[B02] The engine is a property of a segment.** This makes the engine brief's [B04] concrete, from [F04]: a line already lives through many session ids, so a session that moves between engines is a line with segments on each. `sessions` gains `engine TEXT NOT NULL DEFAULT 'claude'`, in `CREATE_SESSIONS_SQL` and by a self-healing column add beside the ten that exist ([F05]). `session_index` gains the same column by a registered migration that takes `SESSION_INDEX_SCHEMA_VERSION` to 2, because the finder locates a session's history on the machine and must know whose it is. `LedgerEntry` and `PendingSegment` carry it. The segment's `session_id` is then the thread id on that segment's engine, so "one thread id per engine" needs no second column.

**[B03] One type names the engines, in `tugcore`.** `tugcore::engine::Engine`, an enum with `Claude` as its one variant today, with `as_str` and a parse that refuses an unknown name. A row whose engine this build does not know is a session from a newer build: it is listed, and a spawn of it is refused with an error that says so, never defaulted to Claude. tugcast, tugtool and tugarc-core all read the type from tugcore, as they read `session_schema`.

**[B04] Inside tugcast the thread id is named for what it is.** `claude_session_id` becomes `engine_session_id` across the 112 lines of [F06], and `resume_claude_session_id` becomes `resume_engine_session_id`. This is the one rename the arc makes, and it is made because the field's meaning is about to widen. Wire names are untouched: tugcode's `--resume-session` argument and `tugproto`'s `claudeSessionId` keep their spelling ([B11]).

**[B05] A spawn is described by one value that names its engine.** `spawn_child`'s nine arguments ([F07]) become one `SpawnRequest` struct with an `engine` field, which also retires the `too_many_arguments` allowance. tugcast passes tugcode `--engine claude`; `main.ts` parses it, defaults to `claude` when absent so an older harness still runs, and exits with an error frame on a name it does not know. The `spawn_session` control payload gains an optional `engine`, absent meaning Claude; the deck does not send it yet.

**[B06] tugcode has an engine interface, and both producers implement it.** A new `tugcode/src/engine.ts` declares `SessionEngine`: the handshake, a user message, interrupt, the in-flight request, a replay request and its cancel, shutdown, and the remaining verbs of `INBOUND_HANDLERS`. The first seven are required. The rest are optional, because they are things only some engines can do (rewind, a side question, adding a directory, stopping a task), and the dispatch treats an absent one as it treats a null manager today. `SessionManager` implements the interface unchanged in behaviour. `StubReplayEngine` implements the required part, mapping its five methods ([F13]), so `main.ts` holds one `engine` variable and its five branches go. `InboundDispatchCtx.sessionManager` becomes `engine: SessionEngine | null`. A test asserts both classes satisfy the interface and that every verb in `INBOUND_VERBS` is either on it or handled without an engine.

**[B07] A session's history is found through one door, which is told the engine.** `tugcore` gains a `transcript_source` module with one function that answers where a segment's history is, given its engine, project directory and id. The three path functions of [F08] become calls to it, and so does the path half of `locate_transcript`. In tugcode, `jsonlPathFor` is already the one door for its four callers ([F10]) and takes the engine the same way. The three walkers stay as they are, because walking Claude's `projects/` tree is a fact about Claude; they move behind the door as the Claude engine's way of discovering sessions Tug did not start. The trash functions of [F11] go through the door for their paths.

**[B08] The six parsers are not merged; the record shape they need is written down and tested.** Merging them would rewrite the turn count, the picker and the semantic ingest at once, for no gain a second engine needs. Instead the arc extracts, per parser of [F09] and for `replay.ts`, the record fields it actually reads, and writes the union as `tuglaws/transcript-contract.md`. A hand-written transcript holding only those fields is added as a fixture, with one test per parser showing it reads the fixture correctly: the right turns, the right count, the right live branch, the right passages, the right anchor. That fixture is the specification a second engine's journal is written to. It amends the engine brief's [B07]: the Codex engine journals in this record shape, at a path the door of [B07] here names, so the readers and `replay.ts` serve a Codex session without a second parser each. That last claim is an inference until the fixture's tests exist, which is why they are part of this arc and not the next.

**[B09] Readiness is asked of the session's engine.** `AuthProbe::Claude` becomes a probe chosen from the segment's engine, with Claude's arm doing exactly what it does now ([F14]). The detail strings `claude_missing` and `auth_required` are read by the deck and stay as they are.

**[B10] The deck is told the engine as data, and two places read it.** `SystemMetadata` gains an optional `engine`, set by tugcode from its `--engine` argument and merged by `session_metadata_merge.rs` like its neighbours ([F16]); the deck's session metadata store keeps it, defaulting to Claude when a frame omits it. Two readers use it: the turn refusal of [F15] applies only to a Claude session, and `SessionRouteIndicatorBadge` takes its label from the engine instead of a literal. With one engine, neither changes what is drawn.

**[B11] Names that a second engine does not trip over are left alone.** The tool names ([F01]), `tugproto`'s tags and its two Claude-named fields ([F02]), the `CODE_*` feed ids, `ClaudeHome`, and files named for what they are (`claude_auth.rs`, `claude_download.rs`, `claude_usage.rs`, `claude-process.ts`, `claude-wire.ts`). The engine brief has a second engine emit Claude's tool names and shapes, so those lines keep working, and renaming them would touch the deck's blocks and every fixture for nothing.

---

## Non-goals {#non-goals}

- **Any Codex code.** No adapter, no sign-in in tugcast, no control, no setting. That is `briefs/second-session-engine-brief.md`.
- **Renaming tool names, protocol tags or Claude-named files.** Ruled out by [B11].
- **One shared transcript parser.** Ruled out by [B08]; the contract and its fixture do the job a merge would.
- **A Tug-owned transcript store that replaces Claude's file.** Claude's file stays the truth for a Claude session.
- **Making the Claude-only sheets and slash commands engine-aware.** The Codex arc gates them, with the capabilities the engine claims.
- **Changing what `--stub-transcript` replays or how app-tests use it.** The stub gains an interface, not behaviour.

---

## Exit {#exit}

**One arc.** Its steps, in the order they depend on each other. Each leaves the suites green.

1. **The transcript contract.** Read each parser of [F09] and `replay.ts` for the record fields it uses; write `tuglaws/transcript-contract.md`; add the minimal fixture and one test per parser ([B08]). First, because it is reading and tests only, and it is the one step whose result could change the others.
2. **The engine type and the columns.** `tugcore::engine`; `sessions.engine` and the `session_index` migration; `LedgerEntry` and `PendingSegment` carrying it; the unknown-engine refusal ([B02], [B03]). Tests: a ledger made before the column opens and reads `claude`; an index at version 1 migrates to 2; a row with an unknown engine is listed and not spawned.
3. **The thread id rename.** `engine_session_id` across tugcast ([B04]). No test changes meaning; the compiler finds every site.
4. **The spawn request.** `SpawnRequest`, `--engine` to tugcode, the optional `engine` in `spawn_session` ([B05]). Tests: the argv carries the engine; tugcode refuses an unknown one with an error frame.
5. **The engine interface in tugcode.** `engine.ts`, both producers on it, one variable in `main.ts`, the dispatch context retyped ([B06]). Tests: the interface coverage test; the stub's existing suite unchanged.
6. **The history door.** `tugcore::transcript_source`, the three path functions and `jsonlPathFor` routed through it, the walkers and trash behind it ([B07]). Tests: the door answers what each of the three functions answered before, for a fresh session, a forked one and a relocated one.
7. **Readiness by engine.** The probe chosen from the segment ([B09]). Tests: the existing respawn tests, with the probe now selected by engine.
8. **The engine in the deck's data.** `SystemMetadata.engine`, the merge, the store, and its two readers ([B10]). Tests: a frame without the field reads as Claude; the decoder catalog test covers the new field.

The Codex arc, on `briefs/second-session-engine-brief.md`, waits on this one.
