<!-- tug-brief: 8bcfbc1c -->
# Codex bringup hardening

**Purpose:** The post-landing audit of the second session engine (`97d9a42b9`) found holes, limitations and debt in the Codex bringup, and the user added four changes of their own. All of it is retired here, with nothing carried.

---

## Purpose {#purpose}

The second-session-engine arc put OpenAI Codex beside Claude Code. A holistic audit of the landed code found the architecture sound and a list of things wrong with it. The user's ruling on that list:

- Every fixup is done now, the two smaller ones included.
- No limitation is accepted. On command output: "We simply can't allow... a response to wait until... completion. We need to give incremental Deltas." On the patch approval that shows one file: "we have to fix this. Otherwise, our support is broken." On the fixed 200k handover window: "No assumptions if possible." The unclosed journal turn is "obvious hardening work that must be done", and the empty `/compact` record is "must fix".
- "No carried debt. Retire it now."
- The three areas the audit did not read are read.
- Four additions: more space under the engine choice in Settings; a custom segmented badge control for the engine choice, because "I really liked the way the former badge for Claude code *communicated information* about the engine"; the engine choice in the Session menu; and the Keychain resolved, with the stated preference "that we *don't* use the keychain. The nag dialogs suck."

---

## Evidence {#evidence}

### Holes

**[F01] A changed hook hash is never noticed.** `ensureCodexHome` in `tugcode/src/codex/home.ts` sets `hookTrusted` from its cache (`tug-hook-trust.json`) and skips `hooks/list` when the cached command matches. A Codex upgrade that hashes the hook differently leaves `tugtool hook pre-tool-use` untrusted, so the gate and change attribution are off with nothing said. **(verified, by reading)**

**[F02] One Codex home serves every instance, and its contents name one bundle.** `hooks.json`, `config.toml` and the one-entry trust cache live in `<data>/codex/home` and name one `tugtool` path. A dev and a release instance rewrite each other's, the writes are not atomic, and alternating instances each redo `hooks/list` and a second Codex spawn. A race ends in the state of [F01]. **(verified, by reading)**

**[F03] A Codex request waits forever.** `CodexClient.request` in `tugcode/src/codex/client.ts` has no deadline. tugcast bounds only the 5 s protocol ack (`agent_bridge.rs`), so a Codex that hangs in `initialize`, `model/list`, `thread/start` or `turn/start` leaves a card spawning or a turn open with no horizon. `CodexEngine` has no result watchdog and no interrupt escalation, both of which `SessionManager` has. `interruptPending` is cleared on `turn/started` and on `turn/completed`, not where `turn/start` is refused. **(verified, by reading)**

**[F04] Sign-in can strand its row.** `tugrust/crates/tugopenai/src/login.rs` waits up to 300 s (`CALLBACK_WAIT`) by polling a non-blocking `accept` on a 100 ms sleep. The Settings row is busy with its button disabled and no cancel; a second press is dropped with a log line; `signingIn` in `tugdeck/src/lib/openai-auth-store.ts` never clears if the result frame is missed; and `getConnection()?.sendControlFrame(...)` swallows a null connection after the busy state is set. **(verified, by reading)**

**[F05] A line that switched engines replays by its runs alone.** `replay_lineage` in `tugrust/crates/tugcast/src/feeds/agent_supervisor/recorder.rs` returns the runs lineage whenever `line_runs` is non-empty and never reaches the fork-edge walk. `record_switch` in `session_ledger.rs` is the only writer of runs. The replay runner treats the lineage's last entry as the tip. So a segment that took the line any other way, an arc stage rotation above all, is in no run and is missing from replay. This is inference from the three functions read together; no test reproduces it. A rewind fork probably survives because the fork's file carries its history.

**[F06] The mid-turn rules live only in the deck.** `prepare_switch` in `agent_supervisor/spawn.rs` does not check for a turn in flight; only the deck's `canSubmit` gate stops a switch. `CodexEngine.submitUserMessage` overwrites `this.turn`, journals a user record and sends `turn/start` if a message arrives mid-turn. **(verified, by reading)**

**[F07] A lost handover is never re-sent.** `pending_handover` is held on the in-memory ledger entry and in tugcode, while "already handed" is derived from the runs. A crash between writing the run and delivering the handover drops the context for good. `handover::sized`, a summary job, also runs before the spawn is acknowledged. **(verified, by reading)**

### Limitations

**[F08] Command output is dropped until completion; text is not.** `tugcode/src/codex/mapping.ts` maps nine notifications: `turn/started`, `item/agentMessage/delta`, the two reasoning deltas, `item/started`, `item/completed`, `thread/tokenUsage/updated`, `error` and `turn/completed`. Assistant text and reasoning do stream. The schema at `capabilities-codex/0.179.0/protocol.v2.schema.json` also declares `item/commandExecution/outputDelta`, `item/fileChange/outputDelta`, `item/fileChange/patchUpdated`, `item/mcpToolCall/progress`, `item/plan/delta`, `item/commandExecution/terminalInteraction` and `item/reasoning/summaryPartAdded`, and every one is ignored. `tugproto` has no frame for streamed tool output: `tool_progress` is a heartbeat. The recorded traffic holds no `outputDelta`, so no probe ran a command long enough to emit one. **(verified)**

**[F09] A multi-file patch approval names no file correctly.** The mapper gives a `fileChange` item with several changes one tool use per change, with ids `<itemId>:<n>`. `onServerRequest` in `tugcode/src/codex/engine.ts` looks the approval up by the bare `itemId`, which matches only a one-change item, so a multi-file patch is asked about as one file or as a blank `Edit`. The `Edit` block also receives a unified diff in `new_string` with `old_string` empty. **(verified, by reading)**

**[F10] Codex reports the context window itself.** Every `thread/tokenUsage/updated` in the capture carries `modelContextWindow` (258,400 in all 50), and the mapper already reads it for the deck's context meter. The handover in tugcast is what sizes against a fixed 200k. The `Model` entries of `model/list` carry no window. **(verified)**

**[F11] No static table of windows would stay true.** Public reporting has the Codex default at 272,000 tokens of input (258,400 usable) after a July 2026 cut from 372,000, GPT-6.1 Sol raised to 500,000 in October 2026, a 1,050,000 window on the API model pages, and older Codex models at 400,000 and 200,000. The numbers ship in the model list inside each Codex release and move between releases. These are third-party and community sources, not read from OpenAI's own catalog. ([community thread on 258,400](https://community.openai.com/t/why-does-codex-report-a-258-400-token-context-window-for-gpt-5-6-sol/1394346), [InfoWorld](https://www.infoworld.com/article/4198811/openais-codex-context-reduction-for-gpt-5-6-sparks-dissatisfaction-among-developers.html), [FourWeekMBA on the 500K default](https://fourweekmba.com/ai-openai-lifts-gpt-6-1-sol-default-context-to-500k-in-codex/), [GPT-5.2-Codex model page](https://developers.openai.com/api/docs/models/gpt-5.2-codex))

**[F12] A crash mid-turn leaves the journal turn open.** `tugcode/src/codex/journal-writer.ts` writes the user record at the turn's start and holds the assistant record until the turn ends. A crash between them leaves a turn with no close and loses what was held. **(verified, by reading)**

**[F13] `/compact` journals an empty assistant record.** The compaction arrives as a turn like any other, and its closing record is written with empty text beside the `compact_boundary`. **(verified, by reading)**

### Debt

**[F14] Seams that still lean on Claude.** `ReplayHost` carries `claudeProcess`, `stderrClassification` and a stubbed `resetSubagentTailersForReplay`. `jsonlPathFor(engine, claudeHome, …)` is handed Claude's home for a Codex journal. `ai-chip.tsx` tests `snapshot.engine === "codex"` for the plan caption and `settings-session-card-body.tsx` tests `defaultEngine === "codex"` to pick its defaults adapter. A resumed Codex session seeds mode and effort from Claude's settings keys. **(verified, by reading)**

**[F15] Untyped and duplicated code.** `Json = any` runs through `tugcode/src/codex/`. `inflightTurn()` builds an `ActiveTurn` with `Object.defineProperty` and `as unknown as ActiveTurn`. The Codex path is resolved twice, `resolveCodexPath` in TypeScript and `codex_path` in Rust. `HANDOVER_MARKER` is written in three places. `main.tsx` sends `openai_check` and `check_codex_version` twice. The `SessionEngineControl` docstring cites [L43] for "one focus stop", which [L43] does not say, and its tooltip expression has a redundant condition. `chatgpt-plan.css` and `codex-setup-rows.css` hardcode `13px` and `12px` and mute text with `opacity: 0.8`. **(verified, by reading)**

### The areas the audit had not read

**[F16] The session finders are sound.** `tugcore/src/session_finder.rs`, `tugcore/src/transcript_source.rs` and `tugcast/src/external_sessions.rs` walk each engine's tree through `HistoryRoots` and `SCANNED_ENGINES`, tag each scanned row with its engine, and have a test apiece over a real Codex journal fixture. Two spots still call `history_roots.claude()` directly, both for Claude's own trash and project directory, which is correct. Nothing to fix. **(verified, by reading the diff)**

**[F17] `tugopenai` is sound apart from [F04] and the Keychain.** The store takes an exclusive `flock` across read, renew and write. `revoke` in `client.rs` pauses with `thread::sleep` between retries; whether that pause is bounded was not confirmed. **(read in outline)**

**[F18] The engine control lost what the badge said.** `session-route-indicator-badge.tsx` was a two-line `TugPushButton` (`layout="label-top"`): the `CLAUDE CODE` caption over the running version, with `· N events` and a `TriangleAlert` on drift, a left click to the changelog and a right click to the version report. The arc reduced the file to the report and its version facts, and `SessionEngineControl` draws a plain `TugSegmentedControl` of two names. The version and drift are now behind a right click nobody is shown. `TugSegmentedControl` items have no second line. **(verified)**

### The additions

**[F19] Claude Code keeps its own credential; Tug keeps OpenAI's.** `claude` signs in by itself and stores its credential in its own Keychain item, which Tug never reads (`tugcast/src/feeds/claude_auth.rs` says so in its header). For Codex, Tug runs the ChatGPT sign-in and holds the refresh token, so Tug is the one storing a secret. `tugopenai/src/store.rs` keeps it in the login Keychain as `dev.tugapp.openai`, read by two programs, `tugcast` and `tugtool`, with an access list built from each program's code identity. A rebuilt or updated binary has a new identity, and macOS then asks. The store already has a second backing: a `0600` file named by `TUG_OPENAI_CREDENTIAL_FILE`, used by every test harness. Codex CLI's own default is a plain `auth.json`. **(verified)**

**[F20] The Session menu has no engine row.** `tugapp/Sources/MenuBarBuilder.swift` builds `AI Settings…` (titled live by the registry as `AI: <model> · <effort> · <mode>…`), `Cycle Permission Mode`, `Permission Rules…` and `Add Project Directory…`. `tugdeck/src/components/tugways/command-registry.ts` has no engine command; the switch is reachable only from the card's control. `tugapp/TugTests/MenuBarBuilderTests.swift` pins the menu's rows. **(verified)**

**[F21] The Default Engine row sits tight on what follows.** In Settings' AI Model group the model summary line begins directly under the engine control (the user's screenshot). The row is a `TugSettingsRow` in `settings-session-card-body.tsx`. **(verified, from the screenshot and the file)**

---

## Decisions {#decisions}

### The engine

**[B01] A hook that is not trusted stops the session, and trust is checked against Codex, not a cache.** The cache may save a `hooks/list` only when both the hook command and the Codex version match what it recorded; any mismatch re-reads. A Codex session whose hook is not trusted does not start, and the card says why. A session without the gate is worse than no session, because it writes files nothing attributes.

**[B02] What names a bundle is per instance; journals stay shared.** `hooks.json`, `config.toml` and the trust record move to a Codex home of the instance's own, written by temp file and rename. Journals stay machine-wide under the transcript contract, as Claude's transcripts are, so a session is still found from any instance.

**[B03] Every Codex request has a deadline, and a Codex turn has the watchdogs a Claude turn has.** A handshake request that passes its deadline fails the spawn with a stated reason. `turn/start`, an unanswered turn and an unanswered interrupt get the same result watchdog and interrupt escalation `SessionManager` has, ending in a visible failure. `interruptPending` is cleared wherever `turnRequested` is. [L33]

**[B04] Sign-in can be cancelled, never polls, and never strands its row.** The loopback wait blocks on the socket with a wake for cancel instead of a sleep loop. The row offers Cancel while it waits. A second press says a sign-in is already open and brings its page forward. The deck's busy state has its own deadline and clears on a lost connection, and a missing connection is a stated error. [L31], [L33]

**[B05] Every segment that held a line is in its replay.** Once a line has runs, tugcast, the one writer, records a run for each segment that takes the line by any route: a switch, a stage rotation, a fork. The lineage is then complete by construction and `replay_lineage` needs no second walk. A test replays a line that switched engines and then rotated through arc stages. If the walk shows the hole of [F05] does not exist, the test still lands as the guard.

**[B06] The writer refuses what the deck only discourages.** tugcast refuses a switch while a turn is in flight, with a reason the card shows. `CodexEngine` handles a message that arrives mid-turn exactly as `SessionManager` does and never overwrites a live turn. [L40]

**[B07] A handover is owed until the engine has taken it.** The debt is written to the ledger with the run and cleared on the engine's acknowledgement, so a crash or restart delivers it. The summary is sized after the spawn is acknowledged.

**[B08] Everything Codex streams is drawn as it arrives, and nothing Codex sends is dropped in silence.** A new `tugproto` frame carries streamed tool output; the Bash block draws it as it grows and the completed output replaces it. `item/commandExecution/outputDelta`, `item/fileChange/outputDelta`, `item/fileChange/patchUpdated`, `item/mcpToolCall/progress` and `item/plan/delta` are mapped. Every notification in the schema is then either mapped or named in `tuglaws/engine-divergences.md` with why it is not, and a test fails on one that is neither. New probes that emit these notifications are recorded into `capabilities-codex`. Claude Code offers no output stream to map, so streamed output is an engine claim.

**[B09] A patch approval shows every file, each with its diff.** The approval carries all of the item's changes. The deck's approval and the `Edit` block get the diff as a diff, in a field of its own, not smuggled through `new_string`.

**[B10] The context window is the one Codex reports, remembered per model.** tugcast records each model's `modelContextWindow` as sessions report it, and a handover is sized against the target model's recorded window. No table of windows is built in, because [F11] shows one would be wrong within a release. Until a model has reported, see the open question.

**[B11] The journal is always closed.** What a turn has produced is written as it is produced, not held to the end. A journal whose last turn has no close is closed as interrupted when it is next opened, and replays as an interrupted turn.

**[B12] A compaction journals its boundary and no empty reply.**

### The debt

**[B13] The seams are engine-neutral.** `ReplayHost` names no engine. `jsonlPathFor` takes `HistoryRoots`. The deck picks a caption, an adapter or a seed by a claim or by a per-engine table keyed on the engine id, never by `=== "codex"`. A resumed session seeds from its own engine's keys.

**[B14] The Codex protocol is typed.** The methods and notifications the engine uses get types drawn from `protocol.v2.schema.json`; `Json = any` leaves `tugcode/src/codex/`. `inflightTurn()` returns an honest value with no cast.

**[B15] Each fact has one home.** tugcast resolves the Codex path and hands it to tugcode. The handover marker is declared once in `tugproto`, and the Rust side is pinned to it by a test. The duplicate sends in `main.tsx`, the mis-cited law, the redundant tooltip condition and the hardcoded sizes and opacity in the two style files are fixed.

**[B16] `revoke`'s retry pause is confirmed bounded, or made so.** [F17]

### The additions

**[B17] The ChatGPT credential leaves the Keychain.** It is kept in a `0600` file in Tug's own data directory, the backing the store already has. The Keychain backing, its access-list code and the `security-framework` dependency are deleted. `TUG_OPENAI_CREDENTIAL_FILE` stays as the override tests use. The existing Keychain item is neither read nor deleted, since touching it is what prompts; the user signs in once more, and the release note names the item for anyone who wants it gone. The asymmetry with Claude was never a choice between two designs: Claude Code stores its own credential and Tug stores none ([F19]). The file gives up nothing real, since the token already reaches Codex through an environment variable, and it is what Codex CLI does itself.

**[B18] The engine choice is a segmented badge, a library component, used on the card and in Settings.** Each segment is two lines, as the old badge was: the engine's name over what is known of it. On the card the second line is the running version, with the drift count and warning mark when there is drift; for an engine that cannot be chosen it is the reason, such as "Not installed" or "Sign in". In Settings it is the installed version. Choosing a segment switches (with the confirmation the card already asks) or sets the default; a right click opens the version report. The component enters `tugways` by graduation with a gallery page, and `TugSegmentedControl` is not restyled from outside. [L43], [L20]

**[B19] Settings gets space under the Default Engine row.** The gap between the engine control and the model summary beneath it grows to the group's ordinary row spacing.

**[B20] The Session menu gets an AI Engine submenu.** It sits above the `AI: …` row and holds one item per engine, the running one checked. Each is a registry command through the two funnels; an item that cannot be chosen is disabled and the registry gate supplies the reason; choosing one asks the same confirmation as the card. `MenuBarBuilderTests` pins the rows. [L30]

**[B21] The divergence list ends true.** `tuglaws/engine-divergences.md` loses the rows this work closes and gains a row for anything that remains different by design.

---

## Open Questions {#open-questions}

- **What sizes a handover into a model that has never reported a window?** A window arrives only with a turn's first token usage, and a first switch hands over before any turn. Settle by probe: if the app-server can answer before a turn (`config/read`, or a field of `thread/start`'s result), use that. If it cannot, the default is the smallest window any Codex model has reported on this machine, and with none at all, the 258,400 the capture recorded, named in the code as a recorded value and not a constant of the engine.

---

## Non-goals {#non-goals}

- **A built-in table of model context windows.** Rejected by [F11]: the numbers move between Codex releases.
- **Letting Codex keep its own sign-in in its home.** The earlier arc decided Tug runs the sign-in, and this work does not reopen that; it only moves where the credential rests.
- **Deleting or migrating the old Keychain item.** Reading it is the prompt this work removes.
- **Streaming command output on Claude Code.** Claude Code does not offer it. The frame is engine-neutral so it can be used the day it does.
- **Arcs on Codex.** Not built here. [B05] removes the one hole it would have met first.
- **Changes to the session finders.** [F16] found nothing wrong.

---

## Exit {#exit}

**An arc**, one, named `codex-bringup-hardening`. A sketch of its steps, in an order that puts the safety holes first and the protocol typing ahead of the mapping work that leans on it:

1. Per-instance Codex home, atomic writes, trust checked against Codex, and a session refused without its hook. [B01], [B02]
2. Deadlines on every request, the turn watchdogs, interrupt escalation. [B03]
3. tugcast's mid-turn switch refusal and the engine's mid-turn message handling. [B06]
4. Runs for every segment, with the switched-then-rotated replay test. [B05]
5. The durable handover, sized after the acknowledgement and against the recorded window; the probe that answers the open question. [B07], [B10]
6. Typed protocol and the honest `inflightTurn()`. [B14]
7. The streamed-output frame, the five mapped notifications, the Bash block's live output, the no-silent-drop test, and the new probes. [B08]
8. The whole-patch approval and the diff field. [B09]
9. Journal closure and the compaction record. [B11], [B12]
10. Engine-neutral seams and the single-home facts. [B13], [B15], [B16]
11. The credential file, with the Keychain code and dependency removed. [B17]
12. Sign-in: blocking wait, Cancel, the second press, the deck's deadline. [B04]
13. The segmented badge in the library, on the card and in Settings, with the Settings spacing. [B18], [B19]
14. The engine registry commands and the Session menu's submenu. [B20]
15. The divergence list and the release note. [B21]

The real-Codex suite (`codex_real_session.rs`) is the verdict for steps 1 to 9, run once at the end of that stretch. Steps 13 and 14 change what the user sees and are worth a look in the running app before the join.
