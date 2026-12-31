<!-- tug-brief: dccb489f -->
# A running turn says what it is doing

**Purpose:** A Session card whose transcript is grouped compresses a turn's work, and a compressed turn must still tell the user, at any moment they look, what it is doing. Today the one place in the transcript that marks a running turn is three wave bars that say nothing.

---

## Purpose {#purpose}

The user, after the grouped transcript landed: "It's important, essential really, that we continue to communicate to the user about what's going on. The user cannot be sitting there, looking at a transcript, wondering what the heck is this thing doing." And then: sessions must "stay explainably and understandably lively so that the user can look at any moment they wish and tell what's going on."

The standard this brief holds the transcript to: at any moment, one glance answers five questions.

1. Is it alive?
2. What is it doing right now?
3. For how long?
4. What has it done so far?
5. Does it need me?

Grouped rows answer the fourth well. The rule that settles the rest: **the past of a turn may be compressed; its present never is.**

---

## Evidence {#evidence}

**[F01] The in-flight indicator draws three bars for every state.** `resolveZ1CContent` in `tugdeck/src/components/tugways/cards/session-card-z1c.tsx` maps the session's phase to a label ("Submitting…", "Thinking…", "Streaming…", "Tool work…", "Waking…", and the compacting beat), and the label goes only to `aria-label`. The visible surface is a `TugProgressIndicator` wave, the same in every phase, beside the Stop control. **(verified, read)**

**[F02] With any grouping switch on, a call whose input is still streaming is not drawn.** `session-card-transcript.tsx` skips a top-level call that the row model has not placed (`if (rows !== null && !rows.placed.has(message.toolUseId)) continue;`), and rule 4 of `lib/transcript-rows/rows.ts` places no call whose kind is unknown, nor any call after it. A call's kind needs its input. The store mints the call at `content_block_start` with its tool's name and `input: {}`, and fills the input only when the whole of it has arrived (`handleToolUse` in `lib/code-session-store/reducer.ts`). So while the model writes a long file or a long edit program, a grouped transcript shows nothing new, where the flat one shows a pending block at once. **(verified, read; not timed on a live turn)**

**[F03] A grouped row's head shows no time.** `transcript-row-head.tsx` draws a phase dot, the row's name, its latest call's words (`rowLine`) and a count. A current call at 2 seconds and one at 40 look the same. **(verified, read)**

**[F04] The session's status row already says a state word and a clock, and no subject.** `SessionTelemetryStatusRow` (`session-card-telemetry-renderers.tsx`) has five cells: STATE, TIME, CONTEXT, ARC, JOBS. STATE shows a word from `SESSION_PHASE_LABELS` (`lib/code-session-store/session-phase-visual.ts`): "Sending", "Waiting", "Streaming", "Working", "Awaiting", "Compacting", "Unanswered", "Running" for background jobs between turns, and others. TIME shows the turn's live clock, paused while the user is asked. So questions 1, 3 (for the turn as a whole) and 5 have an answer on the card. Question 2 has only "Working": on what, the row does not say. **(verified, read)**

**[F05] Tug already keeps one account of what a session is doing, and it is not on the transcript.** `tugrust/crates/tugcast/src/feeds/session_digest.rs` turns the session's frames into lines ("Reading foo.ts", "Running make test"), with a one-second throttle in `digest_bridge.rs`. The deck holds them in `lib/digest-store.ts`. The masthead's third line shows the Observer's post during a turn, and the digest's newest line is one click away, in the history that line opens (`session-masthead.tsx`). **(verified, read; which states the digest has no line for was not read)**

**[F06] The bridge already measures a call's input as it arrives, and the deck drops the frame.** tugcode accumulates `input_json_delta` fragments and emits a cumulative `tool_input_progress` frame carrying `tool_use_id`, `tool_name`, `bytes`, `content_lines` and `file_path` (`tugcode/src/active-turn.ts` `recordToolInputDelta`, `tugproto/src/outbound.ts` `ToolInputProgress`). Two limits: it emits only when a `file_path` has streamed in or content lines have grown, so a `Bash` call, a long edit program included, emits nothing; and the deck's reducer drops the type, which is not in `KNOWN_CODE_OUTPUT_TYPES`. The digester is its one reader, and supersedes the frames of one call into one line so a long `Write` does not flood it. **(verified, read)**

**[F07] Whether Codex sends a call's arguments in pieces was not established.** A search of `tugcode/src/codex/` for an argument delta found none. That is weak evidence, from a grep. **(not verified)**

**[F08] A running subagent stands on its own and shows its work.** `TaskToolBlock` (`cards/blocks/task-tool-block.tsx`) heads the call with the subagent's type, the task's description and a count of nested calls, and its body shows the child calls as they stream. `callKind` classes `Agent` as `other`, so no grouping switch hides it. It is lively in the transcript already; what it lacks is the same thing every call lacks, a time. **(verified, read)**

**[F09] Background jobs are told by the status row, between turns too.** STATE reads "Running" while a committed turn's jobs still work, and JOBS counts running rows and opens their list. The in-flight indicator is mounted only on the in-flight row (`!isCommitted && isLastAssistant`), so it is absent between turns. **(verified, read)**

**[F10] A provisional row for a call still being written would have to leave.** When the call's input lands it may join the row before it, and a head drawn for it alone would then vanish. That breaks rule 1 and rule 3 of the row model (a row never moves, a row only gains) and the test `at1053` holds over it: no row's height falls while a turn plays. **(verified, by the rules as written)**

---

## Decisions {#decisions}

**[B01] The transcript gains a now line, where the wave bars are.** One line at the foot of the running turn says the state in words, its subject, and how long that state has lasted: "Writing a Bash call · 14s", "Running the deck's tests · 1m 05s", "Waiting for the model · 6s". It keeps the Stop control the indicator has. It is one line of one fixed height, cut in the middle when long, so nothing it says can change the transcript's layout ([F10]).

**[B02] It is always on.** The user's answer. It is no tenth switch and does not depend on the nine: it replaces bars that say less, in every session, grouped or flat.

*Changed by the user after using it, 2026-12-30:*

- *The Stop control is gone from the line ([B01]); a turn is stopped from the prompt entry.*
- *The time is shown only once a state has lasted 30 seconds, where it was shown from the start.*
- *"Waiting for the model" is "Thinking" ([B06]), whether or not a thought has been sent, and is timed from the last thing that happened before it.*
- *Several calls at once are counted by what their row is called: "Running 4 checks", "Running 3 reads", "Making 2 changes", and "calls" only for a mix. The latest is named, where the longest-running was, because the row above names the latest ([B05]).*
- *Each state stands at least 600 ms, because states that lasted a few milliseconds were seen as flashes. So the line can name a call for up to that long after it ended. The function of [B06] still never does; only the drawing is paced. Waiting on the user and stopping are shown at once.*
- *The line says what kind of work is under way and never which: "Running a command", "Reading a file", "Reading 3 files", "Waiting for your permission". The row or the dialog above says which, and a call's description standing twice, one line over the other, "looks dumb". This reverses the subject of [B01] and the row's words of [B05] on the line; a copied line and the digest keep them. A retry still gives its reason, which nothing above shows.*
- *How much of a call is written is no longer shown ([B04]). The deck still hears each progress frame, as the model heard from, and keeps no count.*
- *A command being written is "Preparing a command", where it was "Writing a command"; an agent, a skill and any other tool are prepared too. "No word from the model" is "Waiting for the model to respond", "Interrupting" is "Stopping", and "Stop not answered" is "Still trying to stop".*

**[B03] The line names a call from the moment it is minted, by its tool's name.** This closes [F02] without touching the row model: the call stays unplaced until its input arrives, and the line, which is no row, says it is being written.

**[B04] While a call's input arrives, the line shows it growing.** The user's answer: "It can grow. Let's try that." The line reads "Writing a Write call · `app.ts` · 2.1 KB", from `tool_input_progress` ([F06]). Two changes follow. tugcode emits the frame for every tool call, on a cadence of bytes as well as of path and lines, so a long `Bash` command grows too. The deck accepts the frame as display state for the now line alone; the call's authoritative input still arrives on `tool_use`, and no transcript message is made from a progress frame. The digester's supersede rule already absorbs more frames per call; the arc confirms its line for a call with no file is still worth saying, and leaves it unsaid if not.

**[B05] The line's state and clock come from the deck's session state, and its subject from the words the rows use.** The phase is what STATE reads, the time in state is counted in the deck, and a running call is named by `callWords` (`lib/transcript-rows/head-text.ts`), the same words its row head shows. The line sits directly under the rows, so it must never name a call differently from the row above it, nor trail it by the digest's one-second throttle. The digest ([F05]) stays the account the masthead and the Observer read. This would be revisited if the two vocabularies are ever made one.

**[B06] Every state a running turn can be in has words, and the words are one pure function.** Waiting for the model, thinking, writing a call, running a call (or several, counted), waiting for the user to allow a call, answering, compacting, stalled or retrying with the reason the store holds, and interrupting. The function takes the session's state and returns the line's parts; time enters as a parameter. It is tested at every beat of the two recorded turns `rows.test.ts` already plays: at no beat is the answer empty, and at no beat does it name a call that has ended. That test is the user's standard made something that can fail.

**[B07] A running row head shows its current call's time once it passes five seconds.** This closes [F03], and serves a subagent's block the same way if the block's header takes it cheaply ([F08]). The clock is the heartbeat the TIME cell already uses while a turn is in flight (`useLifecycleTick`); no new timer is added.

**[B08] A closed row marks the moment a call joins it.** A brief change of its line, through CSS alone ([L06]), so a row whose only motion is a changing line is seen to move.

**[B09] The line stands only while a turn runs.** Between turns, background jobs are told by STATE and JOBS ([F09]), which already say "Running" and how many.

---

## Open Questions {#open-questions}

- **What the line says on Codex while a call is written.** If Codex sends no argument deltas ([F07]), the line there names the tool and counts time, with no size. The arc reads the Codex bridge and settles it; nothing else in this brief depends on the answer.
- **The byte cadence of [B04].** How often a growing input is worth a frame is a number to choose against the wire's cost. One frame per kilobyte or per second, whichever is rarer, is the starting point.

---

## Non-goals {#non-goals}

- **A provisional row or block for a call still being written.** Rejected by [F10]: it would have to leave when the call joins a row.
- **Changing the row model, or what any switch groups or folds.** Rows stay as they landed.
- **Moving the digest's beat into the transcript, or replacing the masthead's line.** The digest is throttled and worded for a reader of many sessions ([B05]).
- **A now line between turns.** STATE and JOBS carry that ([B09]).
- **A separate "stuck" judgment.** The line counts time in state; it does not decide that a call has hung. The stalled state the store already detects is said in its own words.
- **Driving the user's running Tug to watch a live turn.** The proof is the pure test and an app-test over a scripted turn.

---

## Exit {#exit}

**An arc**, one. Steps, in the order they are meant to land:

1. The pure function of [B06] with its test over the recorded turns, drawing nothing.
2. tugcode emits `tool_input_progress` for every call on the byte cadence; the deck's reducer keeps the latest per call as display state ([B04]). Unit tests on both sides, and the digester's test for a call with no file.
3. The now line replaces the wave bars: state, subject, time, Stop ([B01], [B02], [B03]), with the growing size of [B04].
4. Waiting for permission, compacting, stalled, retrying and interrupting on the same line ([B06]).
5. The current call's time on a running row head ([B07]).
6. The beat when a call joins a closed row ([B08]).
7. One app-test over a scripted turn: at each sampled moment the line is not empty, names the call last minted while it is being written, and never changes the transcript's height.
