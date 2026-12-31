# The Transcript Contract — What a Session's History Must Hold

*A session's history is a JSONL file, one record per line. Claude Code writes it today, and Tug reads it in six places: to count turns, to list a session in the picker, to index it for search, to print it as numbered turns, to anchor a note to a reply, and to replay it into the Session card. This document is the record shape those readers take, field by field, and the rules about how the file is written that they depend on. A history written to it is served by the readers that exist, whoever wrote it.*

*The proof is a fixture written by hand rather than by Claude Code, holding only the fields below, with message ids and a model name no Claude transcript carries: `tugcode/src/__tests__/fixtures/transcript-contract/`. Each reader has a test that reads it, named in [The guard](#the-guard).*

---

## The readers

There are six, and four of them share one kernel.

| Reader | Where | What it makes |
|---|---|---|
| The live-branch walk | `tugcast/src/dead_branch.rs` | which records are on the live branch, and which re-appended copies are dropped |
| The turn engine | `tugcast/src/turn_engine.rs` | the turn count, the one authority for it ([turn-metric.md](turn-metric.md)) |
| The scan | `tugcast/src/external_sessions.rs` | the picker's row: the session, its count, its last prompt, its title and its times |
| The semantic reader | `tugcast/src/semantic/transcript.rs` | passages for the index, each in the turn that holds it |
| The numbered transcript | `tugcore/src/session_transcript.rs` | numbered turns of prose for `tugtool session show`, the Operator, the keeper and the sketch; and, in `session_transcript/conversation.rs`, the same turns as a conversation, with pictures named and tool calls counted |
| The anchor | `tugcast/src/session_ledger.rs` | the assistant `message.id` a note is seated against |
| Replay | `tugcode/src/replay.ts` | the frames the Session card paints |

The walk, the engine, the scan and the semantic reader are one kernel: the engine and the scan count over the walk's effective sequence, the scan and the semantic reader decide what opens a turn with the scan's classifier, `user_submission_opens_turn`, and the kernel mirrors replay decision for decision. The numbered transcript stands apart with a simpler turn rule of its own (a user record holding a `text` block opens a turn), so on a session with wakes or slash commands its numbers can differ from the kernel's count. The anchor reads assistant records and nothing else. Replay is the translator the kernel mirrors.

---

## The record

Every field below is one some reader takes. A field no reader takes is ignored, and a record type no reader knows is skipped.

### The envelope, on every record

| Field | Read by | For |
|---|---|---|
| `type` | all | `user`, `assistant`, `system` and `attachment` are read; `ai-title` gives the scan its title; six bookkeeping types are skipped by replay |
| `uuid` | walk, semantic, numbered, replay | the record's identity on the chain; a user record's `uuid` is the turn's submission id |
| `parentUuid` | walk, replay | the chain, so a rewound or abandoned branch is dropped |
| `timestamp` | scan, semantic, numbered, anchor, replay | when it was said; the scan's first timestamp is the session's start, and the anchor seats a past moment by it |
| `sessionId` | scan | which session the record belongs to |
| `cwd` | scan, `session_finder` | which project the session ran in |
| `isSidechain` | walk, semantic, numbered, anchor, replay | a subagent's record, which no reader counts or shows |
| `isMeta` | engine, scan, numbered, anchor, replay | a record Claude wrote for itself, never a turn |
| `isCompactSummary` | walk, engine, scan, numbered | a compaction's summary, never a turn |
| `permissionMode` | engine, scan, numbered | present on a submission the user typed; its presence alone tells a typed `[Request interrupted by user]` from Claude's marker |
| `promptId`, `agentId` | replay | which prompt and which background agent a record belongs to |
| `aiTitle` | scan | the session's title, on an `ai-title` record |

### The message

| Field | Read by | For |
|---|---|---|
| `message.role` | replay | the speaker |
| `message.content` | all but the anchor | a string, or a list of blocks (below) |
| `message.id` | engine, anchor, replay | the reply's id: the turn's `msg_id` in replay, the anchor a note is seated against |
| `message.model` | numbered, replay | the model, carried to the card as `system_metadata`; `<synthetic>` marks text Claude Code wrote in a reply's place |
| `message.stop_reason` | engine, replay | whether the reply ended its turn |
| `message.usage` | replay | `input_tokens`, `output_tokens`, `cache_creation_input_tokens` and `cache_read_input_tokens`: the turn's cost |

### The content blocks

| Block | Fields | Read by |
|---|---|---|
| `text` | `text` | all |
| `thinking` | `thinking` | replay |
| `tool_use` | `id`, `name`, `input` | semantic (its label), numbered (as `→ Name(arg)`, or counted by `id`), replay |
| `tool_result` | `tool_use_id`, `content` (a string, or `text` and `image` parts), `is_error` | semantic, numbered (its images), replay |
| `image` | its source | scan (a submission with an image is never an interrupt marker), numbered, replay |

A user record's `toolUseResult`, beside its `tool_result` block, becomes replay's `tool_use_structured` frame. The Codex engine writes one for a question alone: the questions, and the `answers` or the `response` the user gave. One closed with nobody answering it has empty `answers` and `interrupted: true`. A question its turn did not wait on may be answered after that turn is closed, so its result can stand between turns or inside a later one; a reader pairs it with its call by id.

A user record's `blocked`, which the Codex engine writes beside the `tool_result` of a call Auto refused, is read by no reader of the history. The judge reads it when the session is resumed (`tugcode/src/codex/record.ts`).

A record's `answered`, which the Codex engine writes when a message answers several questions after their turn has ended, is the user's answers without the questions, whose words are the model's. The judge alone reads it, in place of the message.

---

## What each use needs

| To… | The file must hold |
|---|---|
| **be listed** in the picker, and so be resumed | the rules of [How the file is written](#how-the-file-is-written); `type`, `timestamp`, `cwd` and `sessionId` on its records |
| **count** a turn | a `user` record with `type`, `uuid`, `parentUuid` and `message.content` that is a text block or a string; `permissionMode` on what the user typed |
| **render** a turn | the above, and an `assistant` record with `message.id`, `message.content` and, on the record that ends the turn, a terminal `message.stop_reason`; `message.model` and `message.usage` for the metadata and the cost |
| **index** a turn | the above, with `timestamp`; a `tool_result` takes its label from the `tool_use` it answers |
| **resume** at a reply | `message.id` on the assistant records, with `timestamp` for a moment in the past |

---

## How the file is written

Five rules the readers depend on, beyond the fields:

1. **Each line is compact JSON.** Replay's `jsonlHoldsMsgId` matches `"id":"<msg id>"` as raw text, exactly as compact JSON writes it.
2. **Every record carries `cwd` and `sessionId`.** The scan compares `cwd` with the project and excludes a file whose records claim another session, and the finder reads the project from `cwd`. `sessionId` equals the file's stem.
3. **The file's stem is a lowercase uuid.** The scan's listing skips any other name.
4. **A user record's `uuid` is the submission id the deck minted.** Replay hands it back as the turn's `submissionId`, which is how the card ties a replayed turn to the one it sent.
5. **The reply that ends a turn carries a `message.id` and a terminal `stop_reason`**: `end_turn`, `stop_sequence`, `max_tokens` or `refusal`. Without one the turn never closes.

---

## A turn's pictures

A turn that made, looked at or named an image, a PDF or a video shows it as a thumbnail in the Session card, in one strip at the foot of the turn's work and above its answer. The strip is no part of the "Worked" fold: it stands whether the work is folded or open, is there while the turn runs, and only ever gains files ([L44](tuglaws.md)). Pressing a thumbnail opens the preview at that file, on the walk through every picture in the conversation. Eight are shown, and a count opens the rest.

The strip is read from the same replayed frames as the rest of the turn, so a history needs nothing beyond the fields above to have one:

| Record | What supplies the picture |
|---|---|
| `Read` | `input.file_path` |
| `Write`, `Edit` | `input.file_path`, so the file as it stands after the change |
| `NotebookEdit` | `input.notebook_path`, the same way |
| `Bash` | the paths in `input.command` and in the `tool_result`'s text, each once the file is confirmed to exist |
| Assistant text | the paths in it, each once the file is confirmed to exist |

Four rules hold:

- **A call supplies nothing until its `tool_result` is on file, and nothing at all when `is_error` is true.**
- **A relative path in a Bash call is tried in the directory the command opened by moving to** (a leading `cd` to an absolute path), and then in the session's. A file in neither is not shown, even when the project has another of the same name.
- **One file is one thumbnail**, in the place it was first named, showing the turn's latest look at it.
- **The picture is the file on disk, not a copy.** A history holds the path alone, so a file deleted since is drawn as a broken picture that opens nothing.

A picture the user attached is not in the strip, because the user's message shows it, and a turn that made no calls has no strip. The list is `tugdeck/src/components/tugways/cards/transcript-previews.ts`, the strip is `transcript-turn-strip.tsx` beside it, and `tests/app-test/at1060-turn-picture-strip.test.ts` holds both to this.

---

## What the contract does not cover

The kernel's recognisers are for text Claude Code itself writes into a user record: the `<command-name>` envelope of a slash command, a `<task-notification>` wake, and `[Request interrupted by user`. A history that never writes them never trips them.

Rewind, retraction and the splicing of background-agent transcripts read fields only Claude Code writes: a rewind truncates the file at a user record's `uuid` and asks Claude to restore files, and splicing reads `toolUseResult.isAsync`, `.status` and `.resumedAgentId` and an `origin.kind` of `coordinator`. A history that wants them needs more than this contract.

---

## The guard

The fixture is read by one test per reader. Each fails if its reader stops serving a history written to this contract.

| Reader | Test |
|---|---|
| The turn engine | `turn_engine::tests::the_contract_fixture_counts_its_two_user_turns` |
| The scan | `external_sessions::tests::the_contract_fixture_scans_to_its_row` |
| The semantic reader | `semantic::transcript::tests::the_contract_fixture_reads_to_its_passages` |
| The numbered transcript | `session_transcript::tests::the_contract_fixture_reads_as_two_numbered_turns` |
| The anchor | `session_ledger::tests::the_contract_fixture_anchors_to_its_message_ids` |
| Replay | `tugcode/src/__tests__/transcript-contract.test.ts` |

A second fixture is a history no hand wrote: the Codex journal, which Tug's Codex engine writes to this contract (`tugcode/src/codex/journal-writer.ts`). `tugcode/src/__tests__/codex-journal.test.ts` writes it from two recorded Codex turns, checks it against the copy checked in at `tugcode/src/__tests__/fixtures/codex-journal/`, and replays it to the frames the live turns emitted. Each reader has a test that reads that copy.

The Codex journal writes each record as the turn produces it, so the record that ends a turn is one of its own: an `assistant` record with the turn's `message.id`, a terminal `stop_reason`, the turn's `usage` and an empty `message.content`. Three more shapes follow from writing as it goes. A tool use told again with new input, as a patch that changed while it ran is, is on file once per telling under one id, and replay reads the later record as the same call. A turn the process died inside has no closing record; the writer closes it the next time it opens the file, with the `[Request interrupted by user]` user record Claude Code writes, which carries no `permissionMode`. And `/compact` is on file as its `<command-name>` envelope and its `compact_boundary`, with no reply.

| Reader | Codex journal test |
|---|---|
| The turn engine | `turn_engine::tests::a_codex_journal_counts_its_two_user_turns` |
| The scan | `external_sessions::tests::a_codex_journal_scans_to_its_row` |
| The semantic reader | `semantic::transcript::tests::a_codex_journal_reads_to_its_passages` |
| The numbered transcript | `session_transcript::tests::a_codex_journal_reads_as_two_numbered_turns` |
| The anchor | `session_ledger::tests::a_codex_journal_anchors_to_its_turn_ids` |
| Replay | `tugcode/src/__tests__/codex-journal.test.ts` |
| The finder | `session_finder::tests::a_codex_journal_is_found_under_the_codex_root` |

A reader that comes to take a new field adds it here, and the fixture gains it only if the reader cannot serve a history without it.
