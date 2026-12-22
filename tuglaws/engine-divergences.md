# Feature Divergences

*Where a Session card behaves differently on Claude Code and on OpenAI Codex. Tug runs a session on either engine, and a feature one engine has is not ported to the other by default: it is hidden, or changed, on the engine that lacks it, and it gets a row here in the same change that hides or changes it. The list is how the differences are tracked, and it is where a later port starts. A feature whose row says a port is wanted is a candidate for a brief of its own; one that says no is a difference Tug means to keep.*

*The chrome hides a feature by what the session's engine claims, never by the engine's name ([B08] of the second-session-engine brief), so a port flips a claim and removes a row, and nothing else. A row hidden by a claim names it in backticks (`rewind`, `side_question`, `claude_sheets`, `claude_slash_commands`, `plan_approval`, `plan_usage`, `tool_output_stream`, the values of `EngineFeature` in `tugproto/src/outbound.ts`), and a test in `tugdeck/src/lib/__tests__/engine-claims.test.ts` fails when a claim has no row.*

## The list

| Feature | Claude Code | OpenAI Codex | What Codex shows instead | Port wanted? |
|---|---|---|---|---|
| Rewind of files and conversation (`rewind`) | yes | no | no rewind entry points: `/rewind` is not offered and a double Escape in an empty composer does nothing | undecided |
| `/btw` side questions (`side_question`) | yes | no | `/btw` is not offered | undecided |
| The skills, agents, hooks, memory and permissions sheets (`claude_sheets`) | yes, read from `~/.claude/` | no | the sheets are not offered: their commands are not in the popup, and AI Settings has no Edit Permission Rules button | undecided |
| Claude's local slash commands (`claude_slash_commands`) | yes | only `/compact`, mapped onto Codex's own compaction | the slash popup lists `/compact` alone | undecided |
| Plan mode's approval step (`plan_approval`) | yes: a plan is proposed and approved before work starts | no: Plan runs in a read-only sandbox, with no plan to approve | the turn's answer; a command or edit that would write asks for approval to leave the sandbox, and runs if it is allowed | undecided |
| Accept Edits asks before a shell command | yes: edits run unasked, commands still ask | no: a command that stays inside the project's workspace sandbox runs unasked | an approval only for a command that needs to leave the sandbox | undecided |
| Denying a shell command | yes: the model is told no and the turn goes on | changed: Codex offers a command `accept` or `cancel`, never `decline`, so a denied command stops the turn; a denied patch is declined and the turn goes on | the turn ends as stopped | undecided |
| "Always allow" scopes | yes: for the session, the project or the user, as rules | session only: Codex's own session allowance for a patch, and for a command the exec-policy amendment Codex proposes | "Allow once" and one session-wide allow | undecided |
| Questions with several answers | yes: single or multiple choice | single choice only; the question is an agent message, so it also reads as prose in the transcript | the question dialog, one choice per question | undecided |
| Arcs, and tugplug's skills | yes | no | a Codex session cannot run an arc stage or a skill | yes: the second phase |
| Plan usage and rate limits (`plan_usage`) | yes, and the `/usage` sheet | no: Codex reports neither on Tug's token | the account the session runs on, "Using ChatGPT plan" with a Manage usage link or "Using API key" with an API usage link, and per-turn tokens; `/usage` is not offered | undecided |
| What a turn cost | yes, in the `/usage` sheet | no: Codex names no price, on the plan or on an API key, and Tug keeps no price table | no dollar figure; the API usage link on an API key goes to OpenAI's own account of it | no |
| A turn refused at a limit | the limit's window and when it resets | changed: the ChatGPT plan's limit, or a spend limit on an API key, its project or its organization, with no reset time. Tug never moves a session to the other account | the same alert, titled "ChatGPT plan limit reached" or "API spend limit reached", with Codex's text and that account's usage link | no |
| The user's own Codex configuration | not applicable | not read: Tug runs Codex in a home of its own, one per Tug instance, never `~/.codex` | Tug's own provider, sandbox and hook settings | undecided |
| Bespoke tool blocks for Codex's other tools | yes, for Claude's tools | shell and patch only, drawn as Bash, Edit and Write | the generic tool block, named by the Codex item type | undecided |
| Sessions made in Codex outside Tug | not applicable | not listed: the picker lists only sessions Tug journaled | nothing | undecided |
| Prompt file: work grammar | given | held: it names arcs, briefs and Claude's skills | nothing | with arcs on Codex |
| Prompt file: file editing | given | held: it names Claude's `Edit` and `Write` tools | nothing | undecided |
| Prompt file: tool calls and reports | given | held: it names Claude's `Bash` tool and its hook | nothing | undecided |
| Prompt file: AskUserQuestion | given | held: it names Claude's `AskUserQuestion` tool | nothing | undecided |
| Prompt file: the arc a card is bound to | given | held: it names arcs | nothing | with arcs on Codex |
| Prompt file: working rules | given | held: it names arcs, briefs and Claude's tools | nothing | undecided |
| Prompt file: arcs a session lays out | given | held: it names arcs | nothing | with arcs on Codex |
| A running command's output as it is printed (`tool_output_stream`) | no: Claude Code sends a command's output whole, when the command ends | yes: Codex streams it | the running Bash block shows the newest lines under its header, following them until the reader scrolls up, and the finished output replaces them | when Claude Code streams it |
| Who signs in, and where the credential is kept | Claude Code signs itself in and keeps its own credential, which Tug never reads | one of two accounts, the ChatGPT plan or an OpenAI API key, chosen for the whole app and changed only by the user. Tug runs the ChatGPT sign-in and keeps both credentials itself, in a file only the user can read under Tug's data directory, never in the Keychain; `OPENAI_API_KEY` in the environment is not used | a ChatGPT row and an API-key row in Configure Tug and in Settings, with Sign In, Cancel and Sign Out on the one, a field to add a key and Remove on the other, and the choice between them | no |
| An image file the model looks at | its `Read` tool | an `imageView` item, drawn as a `Read` of the file | the same Read block, with the thumbnail and its preview | no |
| A session whose change-tracking hook cannot run | not applicable: the hook rides Tug's plugin, which Claude Code needs no trust step for | refused: a Codex session does not start until Codex itself answers that Tug's hook is trusted (an answer kept for that exact hook definition and Codex version, and asked for again when either changes), or when there is no `tugtool` to run it | the card says why the session did not start | no |
| A message sent while a turn runs | queued by Claude Code, which takes it when it can | offered to the running turn with Codex's `turn/steer`; what Codex does not take runs as a turn of its own when that one ends. `/compact` is never offered: it waits for the turn to end, and messages sent after it wait behind it | the same held-message row and follow-on turn a Claude session shows | no |
| The context window a handover is sized against, before the model has reported one | 200,000 tokens until a session reports the model's own | Codex names no window before a turn, so the smallest any Codex model has reported on this Tug instance, else 258,400 | a handover into the session is sized on that figure until a turn reports the model's own | no |

## Codex notifications Tug does not map

Codex's app-server sends notifications as a session runs. The engine acts on the ones listed in `SERVER_NOTIFICATION_METHODS` (`tugcode/src/codex/protocol.ts`); every other one in the schema has a row here saying why not, and a test in `tugcode/src/__tests__/codex-notifications.test.ts` fails on a notification that is in neither place. A Codex release that adds a notification therefore fails that test until the notification is mapped or named.

| Notification | Why Tug does not map it |
|---|---|
| `thread/started` | the engine reads the thread from the answer to its own `thread/start` or `thread/resume` |
| `thread/readState/changed`, `thread/archived`, `thread/unarchived`, `thread/deleted`, `thread/closed`, `thread/reverted`, `thread/name/updated`, `thread/section/changed`, `thread/attachment/updated`, `thread/prediction/updated`, `thread/queue/changed`, `thread/project/updated`, `project/changed`, `thread/settings/updated`, `thread/search/partial`, `thread/sample/textDelta` | Codex's own bookkeeping of its thread list: Tug keeps sessions in its own ledger, names them itself, and asks for none of these features |
| `thread/goal/updated`, `thread/goal/cleared` | Codex's thread goals: Tug sets none on a Codex session |
| `thread/environment/connected`, `thread/environment/disconnected`, `remoteControl/status/changed` | remote environments and remote control, which Tug does not use: the session runs on this machine |
| `skills/changed`, `app/list/updated`, `fs/changed` | watches of Codex's catalogs and of files: Tug reads the hooks and skills when the session starts and watches the project itself |
| `hook/started`, `hook/completed` | the only hooks in Tug's Codex home are Tug's own, and they report to tugcast themselves |
| `turn/diff/updated` | the turn's diff as one text: each changed file is already drawn as its own Edit or Write |
| `turn/plan/updated` | Codex's step list for the turn: there is no surface for it on a Codex session yet (the task list reads Claude's tools) |
| `item/autoApprovalReview/started`, `item/autoApprovalReview/completed`, `autoApprovalReview/strictReviewRequired`, `guardianWarning` | Codex's own review of an approval: the approval it ends in asking for is what the card shows |
| `item/commandExecution/terminalInteraction` | input Codex wrote to a running command: the command's output, which is streamed, shows what came of it |
| `item/reasoning/summaryPartAdded` | a boundary between two parts of a reasoning summary: the summary's text deltas carry all of it |
| `command/exec/outputDelta`, `process/outputDelta`, `process/exited` | answers to `command/exec` and the process calls, which the engine never makes |
| `mcpServer/oauthLogin/completed`, `mcpServer/startupStatus/updated`, `mcpServer/event/stream/notification` | MCP server management: Tug's Codex home configures no MCP server |
| `account/updated`, `account/gatewayOAuth/changed`, `account/login/completed` | the account is Tug's own, a ChatGPT sign-in or an API key, held by `tugopenai`. A key is handed to Codex by environment; a plan's token lasts an hour, so Codex asks `tugtool openai token` for it and asks again as it ages, mid-turn included |
| `account/rateLimits/updated` | Codex reports no limits on Tug's credential, a plan token or an API key: the `plan_usage` row above |
| `externalAgentConfig/import/progress`, `externalAgentConfig/import/completed`, `fuzzyFileSearch/sessionUpdated`, `fuzzyFileSearch/sessionCompleted` | progress of calls the engine never makes |
| `thread/compacted` | superseded by the `contextCompaction` item, which the engine maps to the compaction boundary |
| `model/rerouted`, `model/verification`, `model/safetyBuffering/updated`, `turn/moderationMetadata`, `modelProvider/authRecoveryStarted`, `modelProvider/authRecoveryCompleted` | the provider's account of a request in flight: what a user can act on reaches the card as a retry notice or the turn's error |
| `warning`, `deprecationNotice`, `configWarning` | notices about a configuration Tug writes, not the user: written to tugcode's log and not shown |
| `thread/realtime/started`, `thread/realtime/itemAdded`, `thread/realtime/item/started`, `thread/realtime/item/transcript/delta`, `thread/realtime/item/completed`, `thread/realtime/transcript/delta`, `thread/realtime/transcript/done`, `thread/realtime/outputAudio/delta`, `thread/realtime/sdp`, `thread/realtime/error`, `thread/realtime/closed` | Codex's voice sessions: Tug starts none |
| `windows/worldWritableWarning`, `windowsSandbox/setupCompleted` | Windows only |

## Adding a row

A change that hides or changes a feature on one engine adds its row here in the same commit: the feature by what the user sees, which engine has it, what the other shows instead, and whether a port is wanted (`yes`, `no`, `undecided`, or the work a port waits on). A port that lands removes the row in the same commit.
