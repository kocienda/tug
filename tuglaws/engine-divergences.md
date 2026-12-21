# Feature Divergences

*Where a Session card behaves differently on Claude Code and on OpenAI Codex. Tug runs a session on either engine, and a feature one engine has is not ported to the other by default: it is hidden, or changed, on the engine that lacks it, and it gets a row here in the same change that hides or changes it. The list is how the differences are tracked, and it is where a later port starts. A feature whose row says a port is wanted is a candidate for a brief of its own; one that says no is a difference Tug means to keep.*

*The chrome hides a feature by what the session's engine claims, never by the engine's name ([B08] of the second-session-engine brief), so a port flips a claim and removes a row, and nothing else. A row hidden by a claim names it in backticks (`rewind`, `side_question`, `claude_sheets`, `claude_slash_commands`, `plan_approval`, `plan_usage`, the values of `EngineFeature` in `tugproto/src/outbound.ts`), and a test in `tugdeck/src/lib/__tests__/engine-claims.test.ts` fails when a claim has no row.*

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
| Plan usage and rate limits (`plan_usage`) | yes, and the `/usage` sheet | no: Codex reports neither on Tug's token | "Using ChatGPT plan" with a Manage usage link, and per-turn tokens; `/usage` is not offered | undecided |
| The user's own Codex configuration | not applicable | not read: Tug runs Codex in its own home, never `~/.codex` | Tug's own provider, sandbox and hook settings | undecided |
| Bespoke tool blocks for Codex's other tools | yes, for Claude's tools | shell and patch only, drawn as Bash, Edit and Write | the generic tool block, named by the Codex item type | undecided |
| Sessions made in Codex outside Tug | not applicable | not listed: the picker lists only sessions Tug journaled | nothing | undecided |
| Prompt file: work grammar | given | held: it names arcs, briefs and Claude's skills | nothing | with arcs on Codex |
| Prompt file: file editing | given | held: it names Claude's `Edit` and `Write` tools | nothing | undecided |
| Prompt file: tool calls and reports | given | held: it names Claude's `Bash` tool and its hook | nothing | undecided |
| Prompt file: AskUserQuestion | given | held: it names Claude's `AskUserQuestion` tool | nothing | undecided |
| Prompt file: the arc a card is bound to | given | held: it names arcs | nothing | with arcs on Codex |
| Prompt file: working rules | given | held: it names arcs, briefs and Claude's tools | nothing | undecided |
| Prompt file: arcs a session lays out | given | held: it names arcs | nothing | with arcs on Codex |

## Adding a row

A change that hides or changes a feature on one engine adds its row here in the same commit: the feature by what the user sees, which engine has it, what the other shows instead, and whether a port is wanted (`yes`, `no`, `undecided`, or the work a port waits on). A port that lands removes the row in the same commit.
