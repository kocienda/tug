<!-- tug-brief: 99bc4c1c -->
# Plain-Words Bash Headers

**Purpose:** Much of a session's transcript is Bash blocks whose headers are raw command text, which is slow for a person to read. The header should be able to say what the call is for, in plain words, with the command itself always within reach.

---

## Purpose {#purpose}

The user's report: "Much of the transcript is Bash calls," and each one shows a clipped command such as `top -l 2 -n 8 -o cpu -stats pid,command,cpu,th 2>/dev/null | awk …`. They asked for "a *pleasant human readable description* of what the Bash command is doing", suggested a cheap, quick model to write it, and then set three conditions:

- show the description, "*but also keep the command text available*", and do better at that than today: "Sometimes I can't conveniently see the full command until after it has returned";
- an app-wide setting controls it, and it defaults to off for the time being;
- both the description that already exists and the one a side model writes are in scope.

---

## Evidence {#evidence}

**[F01] Every Claude Code Bash call already carries a description, and the card discards it.** Claude Code's Bash tool input has a `description` argument, written by the model that wrote the command. `tugdeck/src/components/tugways/cards/blocks/bash-tool-block.tsx` narrows it out of the input (line 163) and renders it nowhere: the file's only two mentions of it are the type and the narrowing. **(verified)**

**[F02] The header shows the command alone.** `tugdeck/src/components/tugways/cards/blocks/tool-header-projection.ts` projects a Bash call as `{ name, target: command }`, with the one variation that a call recognised as a commit is named `Git Commit`. **(verified)**

**[F03] A Codex shell call has no description.** `tugcode/src/codex/mapping.ts` turns a `commandExecution` item into `{ id, name: "Bash", input: { command: commandText(item) } }` (line 613). Nothing else is put in the input. **(verified)**

**[F04] The command and the output share one fold.** The collapsed header clamps the command to three lines (`--tugx-toolheader-clamp-lines: 3` in `tugdeck/src/components/tugways/blocks/block-header.css`), and the clamp lifts only when the block's own `data-collapsed` attribute is dropped, which is the same toggle that opens the body. On a running call that toggle opens the output box (`openedRunning` in `tugdeck/src/components/tugways/blocks/block-chrome.tsx`). **(verified, read from the code)**

**[F05] Why the whole command is out of reach until a call returns is not reproduced.** [F04] is the likely cause: reading past line three means opening the live output with it, and a streaming block with no collapse state is not expandable at all (`hasBody` in `block-chrome.tsx`). This is inference. An app-test that opens a running call's command would confirm or correct it.

**[F06] tugcast already runs a pool of warm cheap-model workers.** `SharedAgent` in `tugrust/crates/tugcast/src/shared_agent.rs` is a fixed table of named jobs (`AUX_AGENT_JOBS`), each with a job class and a time ceiling. It takes no arbitrary prompt; a capability is added by adding a `JobSpec`. Workers are persistent `claude` CLI processes, so no API key is involved. The sentence class has a 6 s ceiling that covers a cold spawn; the test seam is a scripted `AgentWorkerSpawner`, and the pool is gated off in app-tests. **(verified)**

**[F07] An app-wide toggle is a tugbank key read on both sides.** `tugdeck/src/settings-api.ts` holds a domain, a key, a parse and a put for each (for example `AUTO_RESUME_DOMAIN` and `parseKeepAwake`, which reads off unless set on), `tugdeck/src/components/tugways/cards/settings-session-card-body.tsx` draws it as a `TugSwitch`, and tugcast reads the same key. **(verified)**

**[F08] The assistant's sentence before a call is already extracted.** `tugrust/crates/tugcast/src/feeds/session_digest.rs` holds `said_head` and `clip`, and keeps a rolling line per session. **(verified that they exist; not read for whether they fit this use unchanged)**

**[F09] Many app-tests read the Bash block.** At least twenty files under `tests/app-test/` name `bash-tool-block`, among them `at1027-nothing-shrinks-by-itself.test.ts` and `at1026-open-output-holds-its-height.test.ts`, which hold the block's height steady. **(verified by search; none of them read)**

**[F10] Claude Code's own tool text already tells the model what a description is.** The Bash tool's schema says to state what the command does in plain words and not to echo its text, flags or paths. **(verified, from this session's own tool definitions)**

---

## Decisions {#decisions}

**[B01] The description shown is the call's own when it has one.** It was written by the command's author with the whole conversation in view, it costs nothing, and it is present from the moment the call streams ([F01]). A side model is never asked about a call that already has one.

**[B02] An app-wide switch controls the plain-words header, and it is off by default.** It is a tugbank bool that reads off unless set on, labelled **Describe shell commands in plain words**, in Settings, Sessions, in the Transcript group under Magnification ([F07]). Off is the user's call "for the time being"; the default is revisited by the user after living with it.

**[B03] The switch changes every Bash block at once through an attribute and CSS.** Both texts are in the block's DOM and an attribute says which the header shows, so flipping the switch re-renders nothing and restyles old and new blocks alike. This is [L06]: an appearance change does not go through React state.

**[B04] With the switch on, the header is the description, whole.** Amended after the work landed, when the user had lived with it and settled the look in a mockup; as first written, the header was always one line. The description is set in the sans face at 14px, in the title's colour, wraps, and is never cut short. The `Bash` name and the count of output lines are not shown; a commit keeps its composed name ([B08]). For a call with no description the header is the command, in mono, clamped to one line of the same height, so a description that arrives late and fits one line changes the words and not the height ([F09]). A longer one makes the header taller, which is the price of showing all of it.

**[B05] The command gets a disclosure of its own, with the switch on or off.** It opens a command well under the header holding the whole command, unclamped, with its own Copy. It opens while the call streams, while it runs, after it returns and when it has become a background job, and it is separate from the output's fold: opening one does not open the other ([F04], [F05]). The command is set out for reading: a statement a line, the bodies of loops and functions indented, coloured as shell and numbered. Only line breaks and indentation are added, a command whose shape is not followed is shown as written, and Copy always writes the command that ran. With the switch on the well is where the command is read; with it off the well replaces "expand the block to read past line three". This is the "do better" the user asked for, and it does not depend on the switch.

**[B06] The permission dialog's preview always shows the command.** A description is a claim about a command and not the command. What the user approves is the command, so the preview ignores the switch.

**[B07] Find and the file links read the text on screen; the block's Copy still copies the command.** Text hidden by the switch is not counted by Find, since a counted match nobody can see is the fault `data-tugx-find-unclamp` already exists to prevent in the header. The command in an open well is findable and its paths are links.

**[B08] A commit keeps its `Git Commit` name and its receipt line.** The description replaces only the command text in the header.

**[B09] A call with no description is described by a new named job on the shared agent.** The job is `describe_command`, in the sentence class ([F06]). It is asked when a Bash tool use arrives with no description, the switch is on and the session is not private. Its input is the clipped command and the assistant's sentence before the call ([F08]); its answer is one line of at most 80 characters. The trigger is the tool-use frame itself, so nothing polls.

**[B10] While the switch is off, tugcast asks the side model nothing.** No turns are spent on a feature nobody is looking at. A call that ran while the switch was off shows its command when the switch is later turned on; it is not described after the fact.

**[B11] The written line reaches the deck as a frame keyed by tool use id.** The reducer holds it per call, as it holds a call's job row, and the header reads it through `useSyncExternalStore` ([L02]).

**[B12] The written line is kept in the instance's session ledger, by session and tool use id.** A reload or a replay reads it back and never asks again. That ledger is per instance, already keys rows by tool use id and already knows which sessions are private. The change is a schema version bump with a registered migration, through `tugcore::ledger_db`.

**[B13] A timeout, a cold lane or a refusal leaves the command in the header.** Nothing waits on the answer and nothing retries.

**[B14] A line the side model wrote is marked as such in the command well.** It is a second model's reading of the command, made with far less context than the author had, and the reader should be able to tell the two apart.

**[B15] One passage about descriptions goes in `tugplug/engines/claude/claude-code-tools.md`.** It says the description is what a person reads in the header: the purpose of the call in plain words, with no flags, no paths and no restated command. It belongs in the Claude directory because the `description` argument is Claude Code's alone, and it is short because the tool's own text says most of it ([F10]).

---

## Open Questions {#open-questions}

- **Whether the well's disclosure is a control on the header or the description line itself.** Either satisfies [B05]. It is a matter of how the header reads at a glance, and the user settles it by seeing it.

---

## Non-goals {#non-goals}

- **Describing every call with a side model.** Rejected: the author's description is better informed and free ([B01]).
- **Describing calls after the fact when the switch is turned on.** Rejected in [B10]: it would spend a burst of model turns on history.
- **Hiding the command.** The command is always one press away and is always what a permission prompt shows ([B05], [B06]).
- **Descriptions for tools other than Bash.** Read, Edit and the rest already head themselves with a file or a name.
- **The masthead's beat.** Whether the digest should say a call's description in place of its command is a separate change.
- **Turning the switch on by default.** The user's call, later.

---

## Exit {#exit}

**An arc**, `plain-words-bash-headers`. A shape for its steps, in the order they are meant to land:

1. The setting: its tugbank key, parse and put, the switch in Settings, and tugcast's read of it ([B02]).
2. The command well and its disclosure, in every run state, with the switch off ([B05]). The first app-test here opens a running call's command and settles [F05].
3. The description as the header's one line with the switch on, through an attribute and CSS; Find, Copy and the file links; the permission preview held to the command; the commit header ([B03], [B04], [B06], [B07], [B08]).
4. The prompt passage ([B15]).
5. The `describe_command` job, its trigger and its gates; the frame; the reducer's per-call store; the kept line and its migration; the mark in the well ([B09] to [B14]).
6. App-tests: the switch flips existing blocks; a late description does not change the header's height; a Codex call gets a line from the scripted agent; the preview shows the command with the switch on. The existing Bash-block tests ([F09]) keep passing with the switch at its default.
