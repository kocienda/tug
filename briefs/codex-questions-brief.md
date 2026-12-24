<!-- tug-brief: 2291be44 -->
# Codex Questions in the Real Dialog

**Purpose:** When a Codex agent asks the user something, Tug prints the question and its choices as plain text. There is no dialog and no way to answer.

---

## Purpose {#purpose}

The user, in the session where it happened: "You did not properly use the facility that triggers in the InlineDialog, so I can't answer this question."

What was asked for:

1. A Codex agent can open a real question dialog in an ordinary session, an active arc's included, without switching to Plan mode.
2. A question takes a choice or a typed answer.
3. The answer reaches the agent that asked.
4. An unanswered question survives ordinary navigation and reconnection.
5. The agent knows which tool to use, in every future session.
6. Questions on Claude Code behave as they do now.
7. An arc stage that may not ask still may not.

A Markdown list of choices, or an instruction to ask in ordinary chat, is not an answer to any of these.

---

## Evidence {#evidence}

The live findings are from Codex 0.179.0, on 2026-12-24, in a scratch home on the ChatGPT plan. Those runs came from a throwaway script and were not kept, so [B08] records them again.

### Why no dialog opened

**[F01] The failed question reached Tug's side well formed.** The session's Codex record holds a `request_user_input_async` call with one title and two options, followed by a completed `agentMessage` carrying the same `questions`. No skill opened that turn, so no stage limit applied. **(verified)**

**[F02] The deck draws a session's question only inside a tool block.** `AskUserQuestionToolBlock` is the one place that mounts it, when its own `toolUseId` equals the pending question's `tool_use_id`. An arc's stop receipt mounts the same wizard, for the arc's own questions. **(verified)**

**[F03] The Codex engine sends the question and never the block.** `askQuestions` in `tugcode/src/codex/engine.ts` forwards a question whose `tool_use_id` is the message's id, while `tugcode/src/codex/mapping.ts` maps that message to text alone. So the card has a pending question that nothing draws. **(verified by reading the code; the frames of the failed session were not logged)** The text the user saw is the message's own plain copy of the question and its options.

**[F04] The native tool would have failed the same way, with no text either.** Its request carries an `itemId`, and Codex announced no item with that id in any live run. **(verified for what Codex sends; the empty card is inferred from [F02])** So the Plan-mode restriction the agent reported was not the cause.

**[F05] The tests stop short of the gap.** `tugcode/src/__tests__/codex-questions.test.ts` asserts the forwarded question and the answer. Nothing feeds the engine's output to the deck. **(verified)**

### What Codex offers

**[F06] The native `request_user_input` works in Default mode behind a flag.** With `features.default_mode_request_user_input` on, `gpt-6.3-astra` and `gpt-5.6-luna` both used it and Codex sent `item/tool/requestUserInput`. A typed answer that was none of the options reached the agent. **(verified)** Codex marks the flag "under development" and warns about it, unless `suppress_unstable_features_warning` is set.

**[F07] The turn waits for the native tool's answer.** It sat 25 s until it was answered. The request nonetheless says `isBlocking: false`. **(verified)**

**[F08] A resumed thread gets the native tool.** A thread begun without the flag had it after a resume under a home whose `config.toml` sets it. **(verified)**

**[F09] A stop settles an open native question.** Codex sends `serverRequest/resolved` and ends the turn as interrupted, in that order on 0.179.0 and in the other on 0.166.0, so neither order is to be relied on. **(verified)** Tug's handler for that notice clears approvals and not questions. **(verified in code)**

**[F10] The async tool returns at once and the agent works on.** Its answer arrives as a user message: by `turn/steer` while the turn runs, or as the next turn. Both were seen to work. A question with no choices has `options: null`. **(verified)**

**[F11] Which async tool a model has depends on the model.** Codex's model list names `request_user_input_async` for the 6.2 and 6.3 models, `send_user_message_async` for the 6 and 6.1 ones, and neither for `gpt-5.6-luna`. The list is not the whole truth: `gpt-6-sol`, listed with the second, used the first. **(verified)** Codex's own base instructions point the agent at the async tools. **(verified)**

**[F12] A tool defined by Tug also works, and cannot be added on resume.** `dynamicTools` is a field of `thread/start` and not of `thread/resume`. **(verified)**

**[F18] On 0.179.0 the agent is not told it has the native tool.** The flag adds it to neither the model's own tools nor the description of `exec`. It is a method of the `tools` object inside `exec`, named `message_user__request_user_input`, and is found otherwise only by searching `ALL_TOOLS`. Asked for `request_user_input` with leave to say it has none, `gpt-6.3-astra`, `gpt-6-sol` and `gpt-5.6-luna` all said so; asked more softly, astra used the async tool in one run of three. Told where the tool is, all six runs over four models used it. On 0.166.0, whose default is `gpt-6.1-sol`, it was not in `ALL_TOOLS`, and the agent called it directly. **(verified)**

**[F19] The native tool takes one to three questions of two or three choices each.** Its own description requires the choices, so a question with none comes by the async route. **(verified from the description)**

**[F20] The turn still waits past the 30 s at which `exec` hands an unfinished script back.** Three questions held open for 70 s were answered on the turn that asked. **(verified)**

### Gaps around the dialog

**[F13] A question with no choices is dropped twice.** `questionsOf` in `tugcode/src/codex/mapping.ts` drops it, and so does the parser in `tugdeck/src/components/tugways/chrome/session-question-dialog.tsx`. **(verified)** A real session lost one this way on 2026-12-21, asking for a reference image.

**[F14] The engine holds one question at a time.** A second overwrites the first, whose answer then goes nowhere. The deck, with one already open, drops the second. **(verified)**

**[F15] The deck treats every question as one the turn waits on.** It enters `awaiting_approval`, where `handleToolResult` ignores tool results, and every turn end clears `pendingQuestion`. Both are wrong for a question the agent does not wait on. **(verified)**

**[F16] Tug's skills name a tool the newest models are not listed with.** `tugplug/engines/codex/engine.json` maps `ask-user` to `send_user_message_async`. **(verified)** No Codex prompt file says how to ask: the one on `AskUserQuestion` is Claude Code's alone.

**[F17] Stage limits already hold for both routes.** The engine answers a question from a skill whose `must-not` lists `ask-user` with the reason it may not ask, and opens no dialog. The prompts the wheel sends to run a stage open with the stage's skill, so each such turn carries its limit. **(verified)**

---

## Decisions {#decisions}

**[B01] Every Codex question is an `AskUserQuestion` tool call to the card.** The engine sends the tool use, then the question under the same id, then a result carrying the answers. This is the shape Claude Code's questions already have, so the deck's dialog, its answered state and its reload path serve both engines. Both of Codex's routes take it.

**[B02] The native `request_user_input` is the tool Tug tells the agent to use.** It waits for the answer, as Tug's skills expect of a question, carries a header and a description for each choice, and is one name on every model tried. Tug sets the flag in the `config.toml` it writes for each launch, which reaches resumed threads too ([F08]), and suppresses the warning there.

**[B03] The async tools are fully supported beside it.** Codex's own instructions suggest them ([F11]), so an agent will sometimes use one whatever Tug says. They are also what is left if Codex withdraws the flag.

**[B04] An async question does not hold the card.** The frame says whether the turn is waiting. When it is not, the card keeps its working state, tool results land, and the question stays open and answerable after the turn ends. The answer is steered into a running turn or opens the next one, as the engine does now, and the block that asked shows it even after its turn is committed. Not holding the card means the composer stays usable: the dialog takes no focus when it opens and traps none. Canceling it puts the question away unanswered and stops nothing. A question still open is offered again to a card that reloads or reconnects.

**[B05] Tug never answers for the user.** `isBlocking: false` on a native request is not read as leave to go on without an answer ([F07]). The question stays open until it is answered or the turn ends.

**[B06] A question may have no choices, and several may be open.** One with no choices shows a text field alone. Questions asked while one is open wait their turn in the order asked, except that one the turn waits on goes ahead of those it does not, since the work stands still behind it. Each answer goes to the question it was given for. A stop, or Codex settling the request, closes the questions it ended. Closing is a result with no answers, so the block stays on the card and in the journal as an unanswered question. A question whose choices were given but cannot be read is still dropped, since it would ask the user to choose blind.

**[B07] The plain copy of a question is not shown.** An async question's message text repeats the title and choices, so the block replaces it, live and in the journal. A reload then shows the question once, with its answer. A question a stage may not ask opens no block, so its text stays, as before.

**[B08] The capture holds Codex to this.** Probes are added for the native tool in Default mode, on a resumed thread and across a stop, and for an async question with no choices. A Codex release that changes any of them fails the capture instead of a user's session.

**[B09] The instructions name one tool and say how to use it.** `ask-user` maps to `request_user_input` for Codex, which corrects every skill at once. A prompt file of Codex's own says when to ask, how to shape a question, and never to write the choices out as chat. It says that a stage which may not ask uses the arc's own way to stop for a decision. It also says where the tool is, by the name [F18] gives and as a tool of its own, because without that the agent denies having it or asks by the async tool.

**[B10] Stage limits and Claude Code's path are left alone.** The refusal in [F17] stays as it is for both routes. Claude Code's engine is not edited, and its question tests pass unchanged. A message the user types on an arc's card is not a stage, so the agent may ask there.

**[B11] The regression test crosses the seam.** The engine's real frames for a question are fed to the deck's reducer and block, and the test asserts a dialog that can be answered. That is the assertion whose absence let this ship ([F05]). The work is then confirmed with real Codex in a running Tug: a choice, a typed answer, a workspace switch and a reload with a question open, a stop, and a stage that may not ask.

---

## Open Questions {#open-questions}

- **What Codex below 0.179.0 does with the flag.** Settled: 0.166.0, the floor, takes the flag and the warning's suppression, and there the native question works in Default mode, on a resumed thread and across a stop, as does the async question with no choices. So Tug sets both for every version it accepts, and the floor stays. Versions between the two were not tried.
- **How a thread begun before this work learns the new instructions.** Settled: it does not learn them, and need not. Codex keeps the instructions a thread started with, and Tug sends them again only to a thread with no turns. Such a thread has the native tool and, on 0.179.0, is not told so ([F18]), so it may well ask by the async route, which [B03] supports. It rereads a skill's text when it is run. In the live check on 0.179.0, a thread started without the new instructions asked by the async route both times it was tried, was drawn the same dialog, and told the user the answer they gave. Until it was answered it waited by sleeping a minute at a time, and once, left alone for two minutes, asked again by the native route.

---

## Non-goals {#non-goals}

- **Plan mode for asking.** The tool works without it, and Plan mode would change what the session may do.
- **A question tool of Tug's own.** It works, but it cannot reach a thread that already exists ([F12]) and repeats what Codex has.
- **Turning the async tools off.** No setting for it was looked for, and [B03] makes it unnecessary.
- **A question that outlives Tug.** Quitting ends the Codex process that waits on the answer. Navigation, reload and reconnection are what this covers.
- **Raising the Codex floor.**

---

## Exit {#exit}

One arc, `codex-questions`. Its steps, in order:

1. The capture probes of [B08], with 0.166.0 tried for the first open question.
2. The tool call, its result and its journal record for both routes ([B01], [B07]), with the test that crosses the seam ([B11]).
3. The native tool switched on in Tug's Codex home ([B02], [B05]).
4. Questions with no choices, several at once, and a stop ([B06]).
5. Async questions that do not hold the card ([B04]).
6. The tool's name and the Codex prompt file ([B09]).
7. The check with real Codex in a running Tug ([B11]).
