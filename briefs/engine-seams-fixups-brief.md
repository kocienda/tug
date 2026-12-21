<!-- tug-brief: 0add5fa1 -->
# Engine seams fixups: close the four places the seams still assume Claude

**Purpose:** The engine seams landed (`9938eb175`) and work for Claude, but a read of the landed code found four places where adding a second engine would still change callers the seams were meant to protect, or would silently read Claude's files for another engine's session. Close them while Claude alone can prove nothing moved.

---

## Purpose {#purpose}

After the engine seams arc joined, the user asked for a holistic audit of what landed: "I want to *ensure* that we provide a good engine-agnostic interface here." The audit's answer was that the seams are in the right places and correct for Claude, but that four of them are thinner than their own comments claim, and that each is cheaper to close now than inside the arc that adds Codex (`briefs/second-session-engine-brief.md`). The user asked for the fixes to be briefed before deciding how to carry them out.

Nothing here is a defect a user can meet today. Every finding is about what happens on the day `Engine` gains a second variant.

---

## Evidence {#evidence}

All findings were read out of `main` at `9938eb175`.

**[F01] The history door is typed to Claude's home.** Every function in `tugrust/crates/tugcore/src/transcript_source.rs` that names a location (`history_dir`, `history_path`, `project_histories`) takes `home: &ClaudeHome`. The Codex brief puts a Codex segment's journal under Tug's own data directory ([B07] and [B19] there), which a `ClaudeHome` cannot name. So a second engine changes the door's signature and with it every caller, where the module's header says a second engine "changes this module and nothing that reads through it". **(verified)**

**[F02] Sites with a segment in hand pass a literal Claude.** These hold a ledger row, a supervisor entry or a `SessionManager`, each of which knows its engine, and pass `Engine::Claude` or `"claude"` instead: **(verified)**

- `tugcast/src/feeds/agent_supervisor/control/session.rs:912` (the `has_jsonl` reading for a seated segment);
- `tugcast/src/feeds/agent_supervisor/spawn.rs:235` (the relocated segment's own history);
- `tugcast/src/session_ledger.rs:1751` and `:1776` (the two note anchors), and the wrappers `claude_project_dir` and `transcript_path` at `:10603` and `:10611`, which hide the literal from their own callers;
- tugcode's `jsonlPathFor("claude", …)` calls: `session.ts:1138`, `rewind.ts:174`, `:398`, `:475`, and `replay-runner.ts:412`, `:541`, `:591`. `SessionManager` already holds its `engine`.

**[F03] The compiler finds the door and not these callers.** Adding a variant to `Engine` breaks the `match` arms inside `transcript_source.rs`, `journal.ts` and `AuthProbe::resolve`. Every site in [F02] keeps compiling and reads Claude's directory for the new engine's session. The guard `no_history_paths_outside_the_door` looks for a hand-built `.jsonl` name, so it does not see a call that goes through the door with the wrong engine. **(verified)**

**[F04] Some literal-Claude sites are correct as they stand.** The picker's scan (`external_sessions.rs:1234` and the three `history_in` calls beneath it, which act on what that scan found), the finder's walker (`tugcore/src/session_finder.rs:551`, `:610`), `tugtool/src/commands/restore_names.rs:81`, the semantic catch-up (`semantic/transcript.rs:595`), `trash_external_jsonl` (`session_ledger.rs:6872`) and the scan row's engine (`agent_supervisor/mod.rs:857`) each read Claude's own directory with no segment in hand. They are Claude's by construction. A second engine needs each to ask every engine, which is the Codex arc's work. **(verified)**

**[F05] A fresh segment's engine is written in two steps.** `SessionLedger::record_spawn` (`session_ledger.rs:5238`) takes no engine and writes the column default. A block added to `agent_bridge.rs` during the audit stage calls `set_engine` afterwards when the entry's engine is not the default. No test reaches that block, because no second variant exists, and between the two writes the row names the wrong engine. **(verified)**

**[F06] The list of engines is written three times and checked nowhere.** `Engine::ALL` in `tugcore/src/engine.rs`, `ENGINE_NAMES` in `tugcode/src/spawn-config.ts` (its comment says "Mirror of"), and `CLAUDE_ENGINE` with `engineDisplayName` in `tugdeck/src/lib/session-metadata-store.ts`. The repository's pattern for a mirrored constant is a Rust test that reads the other file (`quiesce_constants_are_mirrored`); none was written for these. **(verified)**

**[F07] tugcode picks its engine by elimination.** `main.ts` builds `SessionManager` whenever no stub engine exists, whatever `engineName` holds, and passes `engineName ?? DEFAULT_ENGINE` after the `null` case has already exited. A second name added to `ENGINE_NAMES` would pass `parseEngineArg` and run on `SessionManager`. **(verified)**

**[F08] A verb an engine cannot answer is dropped with no trace.** `inbound-dispatch.ts` calls optional methods as `engine?.handleX?.()`, which is the same silence for "no engine yet" and "this engine has no such method". `SessionManager` implements every optional method, so no production path reaches the second case today; `StubReplayEngine` reaches it in tests and always has. **(verified)**

---

## Decisions {#decisions}

**[B01] Nothing a user can see or do changes, and Claude stays the only engine.** Same rule as the seams arc. It is what lets the existing suites prove each fix: a test that moves is a regression, not an expected change.

**[B02] The door takes a value that names every engine's home, not Claude's.** `transcript_source` gains `HistoryRoots`, which today holds the `ClaudeHome` and nothing else, and every location function takes `&HistoryRoots` in place of `&ClaudeHome`. Claude's arm reads its home out of it. The Codex arc then adds a field and an arm and touches no caller. A caller that needs `ClaudeHome` for something that is not a history (settings, plugins) keeps holding one; the ledger holds a `HistoryRoots` beside it or builds one from it. The module header is corrected to claim only what is then true. Rejected: the door resolving homes from the environment itself, because every test that builds a `ClaudeHome::at(tmp)` would lose its isolation.

**[B03] Every site that has a segment in hand passes that segment's engine.** The sites of [F02] read the engine from the row, the entry or the `SessionManager`. The two ledger wrappers take an engine and lose "claude" from their names, or are removed in favour of the door where a caller has one line to change. A row whose engine this build does not know keeps the behaviour each site has now for a missing history (no anchor, no file), and never falls back to Claude's path.

**[B04] The sites that scan Claude's own directory stay as they are, and say so in one place.** The sites of [F04] are left on a literal Claude. Each is marked so the Codex arc can find them with one search: a named constant or function in `transcript_source` (for example `Engine::Claude` reached through `transcript_source::SCANNED_ENGINES`, a one-element list they iterate), rather than a bare literal that reads the same as an oversight. Iterating a list of one is the shape that needs no change when the list grows.

**[B05] A literal engine at a door call is refused outside the named scan sites.** The guard in `transcript_source.rs` gains a second check: no production source passes `Engine::Claude` to a door function except the sites [B04] names, and tugcode gets the twin for `jsonlPathFor`. This is the check [F03] shows is missing, and it is what keeps [B03] true after this work.

**[B06] `record_spawn` takes the engine and writes it in its one insert.** The follow-up `set_engine` block in `agent_bridge.rs` is deleted. `set_engine` itself stays for the fork path, which changes an existing row. A `record_spawn` test asserts the column holds what it was given. This puts the rule where [L40] wants it, in the record's writer.

**[B07] One Rust test holds the three engine lists together.** Beside `Engine::ALL`, in the shape of `quiesce_constants_are_mirrored`: it reads `ENGINE_NAMES` from `spawn-config.ts` and the deck's engine names from `session-metadata-store.ts` and fails when either differs from `Engine::ALL`. For that to be readable, the deck names its engines as one list with a display name each, in place of the single `CLAUDE_ENGINE` comparison inside `engineDisplayName`.

**[B08] tugcode makes its engine in one function that switches on the name.** `main.ts` calls it at the handshake when no stub engine exists. The `switch` is exhaustive over `EngineName`, so a name added to `ENGINE_NAMES` without an arm fails `tsc`. The dead `?? DEFAULT_ENGINE` goes.

**[B09] A verb dropped for a missing method is logged, by verb name, once per verb per process.** The dispatch tells "no engine yet" from "this engine has no such method" and logs the second to stderr. It sends no error frame: a frame would show in every stub-driven app-test that sends such a verb today, and what the user is shown for an unsupported control is the Codex brief's [B08] (the chrome gates on what the engine claims), which this work does not pre-empt.

---

## Non-goals {#non-goals}

- **Adding Codex, or any second variant.** That is `briefs/second-session-engine-brief.md`.
- **A capabilities declaration on `SessionEngine`.** The Codex brief's [B08] owns it, and designing it with one engine would be guessing at the second.
- **Making the picker, the finder, the semantic catch-up or `restore_names` ask every engine.** [B04] marks them; they cannot be tested with one engine.
- **Reshaping `SessionEngine`'s method signatures.** `runReplay`'s positional relocation and lineage, and `handshake` bundling the ack with the spawn, are Claude-shaped by the Codex brief's [B05], which chose imitation.
- **The badge's version label and changelog link.** The Codex brief's [B20] replaces that chip.
- **Renaming `claude_id` locals, wire names or Claude-named files.** Left alone by the seams brief's [B12], and still.

---

## Exit {#exit}

**An arc**, or the same steps walked directly on `main`; the user decides which. Either way it is one piece of work, in this order:

1. `HistoryRoots` on the door, every caller moved to it, the header corrected ([B02]).
2. The segment's engine threaded to the Rust sites, and the ledger wrappers given an engine ([B03]).
3. The same for tugcode's `jsonlPathFor` callers ([B03]).
4. The scan sites marked, and the literal-engine guard in Rust and in tugcode ([B04], [B05]).
5. `record_spawn` takes the engine; the bridge's follow-up write removed ([B06]).
6. The deck's engine list, and the mirror test ([B07]).
7. The engine factory in `main.ts` ([B08]).
8. The dropped-verb log ([B09]).

Steps 1 and 2 are the bulk: about twenty Rust call sites, mostly in `session_ledger.rs` and its tests. The rest are small. The checks are the ones the seams arc used: workspace clippy, `just test-rust`, tugcode's `tsc` and unit tests, the deck's `tsc` and unit tests. No app-test should change; a derived selection is run once at the end as the verdict.
