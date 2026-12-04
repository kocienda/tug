<!-- tug-brief: 8ee9ec22 -->
# Background agents are jobs however they were started

**Purpose:** A background agent that is working must show in the Z2 JOBS cell, hold its session busy, and show its work as it goes. Today an agent restarted with `SendMessage` is invisible to the card, and tugcast misses every agent started without the explicit background flag.

---

## Purpose {#purpose}

The report, about `liven/able-event`: "The work is hidden. The background agents are not being tracked. They must be listed in the Z2 JOBS tab."

In that session the model drew four frames with four background agents, then, for a second round, restarted three of them with `SendMessage` rather than launching new ones. For the whole of the second round the card read `STATE Idle` and `JOBS None`, and none of the agents' tool calls appeared. The user asked "is the work ready? I see no indication that the background work is still happening", and the model had to read file timestamps to answer.

There are two job ledgers, one in tugcast and one in the deck, and a tailer in tugcode that streams an agent's tool calls. All three decide whether a call started background work from how the call was written. Claude Code's wire states the fact directly, and nothing reads it.

---

## Evidence {#evidence}

**[F01] A `SendMessage` restart keeps the agent's task id and names the `SendMessage` call.** A raw probe of `claude` 2.1.335 (launch, finish, `SendMessage`, finish) recorded, on the restart: `background_tasks_changed` listing the task; `task_started` with the same `task_id`, a new `run_id`, `tool_use_id` set to the `SendMessage` call, and `is_backgrounded: true`; `task_progress` ticks naming the `SendMessage` call; then `task_updated` and `task_notification` as for a first run. The tool result is `{"success":true,"message":"Resuming agent …","resumedAgentId":"<id>","pin":{…}}`, with `resumedAgentId` and `revivedAgentId` in `tool_use_result`. The capture is `/tmp/agent-resume-probe/raw.jsonl`. **(verified)**

**[F02] Agents launch in the background with no flag.** The four `Agent` calls in `liven/able-event` carried no `run_in_background`, and each answered "Async agent launched successfully" with `isAsync: true`, `status: "async_launched"`. The probe's flagless launch did the same, and its `task_started` said `is_backgrounded: true`. **(verified)**

**[F03] `task_started` carries `is_backgrounded` on every task, and tugcode drops it.** In the raw wire captures under `tugrust/crates/tugcast/tests/fixtures/stream-json-catalog/` it is present from `v2.1.285` on: `false` for a foreground subagent (`test-22`), `true` for a background agent, a background Bash and a Monitor (`test-42`, `test-41`, `test-44`). A task a subagent started itself also carries `owned_by_subagent: true` and `parent_task_id`. `buildTaskStartedMessage` (`tugcode/src/event-mapping.ts`) forwards only `task_id`, `tool_use_id`, `description`, `task_type` and `subagent_type`. Its comment, and the header of `select-jobs.ts`, still say the frame has no backgrounded discriminant. **(verified)**

**[F04] tugcast opens no job for a flagless agent or a restart.** `parse_background_launch` (`tugrust/crates/tugcast/src/feeds/agent_supervisor/mod.rs`) requires `input.run_in_background == true` or the `Monitor` tool, and `apply_job_edge` opens a job only by re-keying that provisional launch. The release log for the session shows `job_open_rejected … task_started with no observed background launch — foreground work, not a job to track` for the first-round launches at 15:32:23 and for every restart, and `job_closed … was_open=false` at each finish. `open_jobs` is half of `is_quiet`, which the arc runner, the join offer, base-motion notices and the stop's wait all read. **(verified)**

**[F05] The deck tracks a first launch and not a restart.** A replay of the probe's frame order through the real `CodeSessionStore` gave: after the launch echo, one `running` row; after the first finish, `completed`; after the restart turn and a progress tick, still that one `completed` row. Three things hold it there. `parseBackgroundLaunchResult` (`tugdeck/src/lib/code-session-store/select-jobs.ts`) does not read the restart answer. `handleTaskStarted` (`reducer.ts`) refuses the frame because `isJobLaunch` fails for a `SendMessage` call. And `insertJob`, `applyJobProgress` and `applyJobFlip` all leave a terminal row alone. **(verified)**

**[F06] With an empty job list, a restart shows only by accident.** The same replay from an empty list gave no row through the restart turn, then a `running` row at the first `task_progress` tick after the turn ended, keyed by the `SendMessage` call. That is the orphan path in `handleTaskProgress`, written to recover a row after a reload. A tick that lands inside the restart turn is skipped by its scratch guard, so the row appears only when the agent next starts a tool call after the turn. **(verified)**

**[F07] A restarted agent's tool calls never reach the card.** tugcode starts a `SubagentTailer` only on the async-launch echo, which needs `isAsync` or `status: "async_launched"` and an `outputFile` (`extractAsyncLaunch`, `tugcode/src/event-mapping.ts`). The restart answer has neither. `handleInterTurnEvent` (`tugcode/src/session.ts`) forwards task frames between turns and drops everything else, so the child calls on the wire are dropped. The tailer reads from byte 0 of its file. **(verified, by reading)**

**[F08] The wire parents a restarted run's child calls to the original `Agent` call.** In the probe every child message of the second run carried `parent_tool_use_id` of the first `Agent` call, while the run's task frames named the `SendMessage` call. The agent's transcript is one file for all runs (`subagents/agent-<id>.jsonl`, linked from `tasks/<id>.output`), and its `.meta.json` names only the original call. Each run begins in that file with a `user` entry of string content under a new `promptId`. **(verified)**

**[F09] Claude Code states the whole background roster, and it is only logged.** `background_tasks_changed` fired at each launch, each restart and each finish, listing every running task with its `task_id`, `run_id`, `task_type` and description. tugcode forwards it verbatim; tugcast logs its length under `dev::ledger`; the deck ignores it. **(verified)**

**[F10] No capture covers a restart or a flagless launch.** `test-45-bg-agent-resume.jsonl` is zero bytes and marked skipped in every catalog version. `test-42-bg-agent-progress` passes `run_in_background: true` explicitly. The tugcast test `a_foreground_launch_opens_no_job` pins an `Agent` call with no flag as foreground work, which [F02] makes false. **(verified)**

**[F11] The live card showed the fault while it happened.** A read-only eval of the session's card at 09:49:58 returned `STATE Idle … JOBS None` one minute after the restarted Pythia agent last wrote its transcript. **(verified)**

---

## Decisions {#decisions}

**[B01] Whether a task is background work is read from `task_started.is_backgrounded`.** tugcode forwards `is_backgrounded`, `run_id`, `owned_by_subagent` and `parent_task_id` on the frame. tugcast and the deck both open a job when the frame says backgrounded and the task is not a subagent's own. This is the wire's statement of the fact both ledgers have been inferring, and it is already right for the two cases that fail today ([F01], [F02]). The flag, the tool name and the echo's wording stop being the gate for agents. Bash keeps its present reading until [B08] is settled.

**[B02] A job row is one run, keyed by the call that started it.** The `Agent` call starts the first run and each `SendMessage` restart starts another. A restart adds a new `running` row; the earlier run's row stays finished and is never reopened. The task id groups an agent's runs. `task_updated` names only the task, so it ends that task's one running row. Reopening the old row was rejected: the row's launching call is what the Agent block, the TIME cell's ownership and the reveal gesture all key on, so moving it to the `SendMessage` call would take the first run's calls away from the block that shows them.

**[B03] tugcode reads a `resumedAgentId` answer as the start of a run.** On it, tugcode starts a tailer on that agent's transcript from the file's size at that moment, and stamps the run's frames with the `SendMessage` call. The path is the one the first launch gave; after a tugcode restart it is derived as the replay path derives it. Starting at the file's end is required by [F07], or the first run's calls are sent again. The gate is the answer's field, never the tool's name, because `SendMessage` also carries messages that restart nothing.

**[B04] The `SendMessage` block shows a restarted run as the `Agent` block shows a launched one.** Its calls as they happen, then its final report. A `SendMessage` that restarts nothing stays the plain block it is. The run's work belongs under the call that asked for it, in the turn the user is reading, and not in a block a hundred entries up.

**[B05] On replay, an agent's transcript is split into runs at each new prompt.** The boundary is the string-content `user` entry with a new `promptId` ([F08]). Each run's calls land under the call that started it, matched in order to the session's `Agent` call and its later `resumedAgentId` answers for that agent.

**[B06] Both ledgers check themselves against the roster.** When `background_tasks_changed` lists a task no job holds, the ledger opens one from the list and logs a warning naming the task. A job the roster omits is left to its closing edge. This bug class has now arrived three times from a change in wire shape, and the roster is the one frame that states the answer whole; open-only keeps the backstop from ending work on a frame nobody has studied for closes.

*Resolved in the work, from the probe's frame order:* the roster arrives a beat **before** the `task_started` it announces, at every launch and restart, so a task no job holds is the ordinary case rather than a missed one. A roster open is therefore marked as unconfirmed, the task's own `task_started` confirms it, and the warning naming the task is logged when a job closes still unconfirmed, which is the case the backstop exists to catch. The roster also lists Bash and `Monitor` tasks, both as `local_bash`; those are left to their launch and move rules ([B08]), since a foreground Bash call opened from the list would have no closing edge. The same holds for a `task_started` that says `is_backgrounded` for a Bash task with no launch behind it.

*Also resolved in the work, from the restart capture:* a background agent's own long Bash call reaches the parent's stream as a `task_notification` carrying `owned_by_subagent: true`, and tugcode opened a wake for it. The agent takes that notification; the parent takes no turn, so the bracket stayed open and the parent's real wake, when the agent itself finished, was dropped as nested. A subagent's own task is the agent's, so its notification wakes nothing, by the same purpose that keeps it out of both ledgers.

**[B07] The captures and the pinned test follow the wire.** The catalog gains a real restart capture in place of the empty `test-45`: flagless launch, finish, `SendMessage`, progress, finish. `a_foreground_launch_opens_no_job` keeps its guarantee, that a foreground subagent opens no job, and asserts it from `is_backgrounded: false` rather than from a missing flag.

**[B08] The moved Bash call keeps its present rule in this work.** A foreground Bash call moved to the background is still read from the sentence on its `tool_result`. See the first open question.

---

## Open Questions {#open-questions}

- **When does a moved Bash call's `task_started` say `is_backgrounded`?** The `test-48-bash-timeout-move` wire capture shows `true`, but not whether the frame is sent at the call's start or at the move, nor what a long foreground call that is never moved says. Today's rule exists because a `task_started` arrives for every foreground call that runs a few seconds. A capture with timestamps of both shapes settles whether [B01] can cover Bash too.

  *Answered by a timestamped capture against `claude` 2.1.335 (2026-12-04, one session, two calls).* A foreground call with `timeout: 3000` running for 14 s gets its `task_started` **at the move**, 3.1 s after the `tool_use`, with `is_backgrounded: true`; `background_tasks_changed` lists it as `local_bash` on the same tick, and the `tool_result` carrying the move sentence follows 10 ms later. It ends on `task_updated{completed}`, a `task_notification`, and an empty roster, between turns. A foreground call with no timeout running for 9 s gets its `task_started` about 3 s in, with `is_backgrounded: false`; the roster never lists it, no `task_updated` is sent, and its `task_notification` arrives inside the turn, just before its `tool_result`. So `is_backgrounded` does tell the two apart, and is sent at the moment the call becomes background work: [B01] can cover Bash, which is the next work rather than this work's ([B08]).
- **Why was the card's job list empty during the second round?** It held no rows at all at 09:49, not even the first round's finished ones. A cleared list, or a card body rebuilt at the catch-up tugcast logged at 17:37:53Z, would each explain it. Neither was confirmed. If a body rebuild empties the list, running jobs are lost to it today and [B06] is what brings them back.

---

## Non-goals {#non-goals}

- **Reopening a finished row on a restart.** Rejected in [B02].
- **Closing jobs from the roster.** [B06] opens only. Closing from an omission would end a job on evidence no capture has pinned.
- **Routing the wire's own child messages instead of tailing.** The wire parents a restarted run's calls to the original `Agent` call ([F08]), and tugcode's inter-turn drain is deliberately narrow. The tailer is the mechanism that already renders a background agent's work, so the restart uses it.
- **Changing how the model starts or restarts agents.** `SendMessage` to a finished agent is a supported way to continue it. The fault is in what Tug reads, not in the gesture.
- **Jobs for teammate or cross-session messages.** A `SendMessage` with no `resumedAgentId` starts nothing here.

---

## Exit {#exit}

An arc. A shape for it, in the order the parts depend on each other:

1. tugproto and tugcode: carry the new `task_started` fields ([B01]); read the restart answer and start the tailer at the file's end ([B03]).
2. tugcast: open a job on `is_backgrounded`, with the corrected test ([B01], [B07]); roster check ([B06]).
3. Deck ledger: rows per run, the `is_backgrounded` gate, the roster check ([B01], [B02], [B06]).
4. Deck blocks: the `SendMessage` block's run view ([B04]).
5. Replay: split an agent's transcript into runs ([B05]).
6. The restart capture ([B07]), and the moved-call capture that answers the first open question.
