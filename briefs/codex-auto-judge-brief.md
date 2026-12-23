<!-- tug-brief: 98ba8d1d -->
# A Judge for Auto on Codex

**Purpose:** Auto on Codex should draw the line where Auto on Claude Code draws it. Today it either asks about nearly everything or lets Codex choose what is worth a review.

---

## Purpose {#purpose}

The user's report: "The permissions setup for Codex is still wildly different than for Claude. WHY? Running some shell commands and looking at git should sail through Auto, but it isn't."

The first fix handed Auto to Codex's own reviewer. That stopped the asking and went too far the other way. The user, on Claude's Auto: "I've used those for many months and I've been quite satisfied. This looser behavior is not really what I want."

There is one constraint on any answer, also the user's: "a user may decide to use Codex only and not have a Claude account active."

---

## Evidence {#evidence}

### What Codex offers

**[F01] Codex reviews only what Codex flags.** With the policy `on-request`, no sandbox and the reviewer `auto_review`, `rm -rf made` went to the reviewer. `git commit`, a write outside the project and a patch ran with no review. The result was the same on `gpt-6-luna` and `gpt-6.3-astra` (probes `review-on-request-open` and `review-on-request-open-default-model`). **(verified)** Whether Codex flags a force-push, an upload or similar was not tested.

**[F02] The policy `untrusted` silences Codex's reviewer.** Every approval reaches the client, in a sandbox or out of one (probes `review-untrusted-sandboxed` and `open-auto-review`). So asking about everything and having Codex's reviewer answer cannot be combined. **(verified)**

**[F03] No setting was found that sends every call to Codex's reviewer.** The protocol schema and the strings in the 0.179.0 binary were searched. The reviewer has a policy text of its own, which says how to judge a call and not which calls it is given. This is a search that found nothing, not proof that nothing exists.

**[F04] Under `untrusted` with no sandbox, Codex asks before every command and patch,** plain reads included (probe `open-untrusted`). **(verified)**

**[F05] A hook can refuse a call and the turn goes on; an approval cannot refuse a command that way.** A `PreToolUse` denial stopped the call, and Codex went on to the next one and reported what was blocked (probe `hook-decisions`). An approval request for a command offers `accept` and `cancel` and never `decline`, and `cancel` ends the turn. A hook that allows a call does not spare the approval request that follows. **(verified)**

**[F06] Tug's hook already sees every Codex call.** `tugcode/src/codex/home.ts` installs one `PreToolUse` hook over every tool. The capture reports its time limit as 600 s, which leaves room for a model call. **(verified)**

**[F11] The hook's call and the approval request that follows carry one id.** The hook's `tool_use_id` is the approval's `itemId`, for commands and patches alike, and the same command run twice has two ids. The hook is also sent the bare command, the directory it will run in, and a patch whole (probe `hook-approval-match`). **(verified)**

**[F12] A second thread on the same process finishes a turn while the first waits in the hook.** It ran on the ChatGPT plan with sub-agents switched off, was not kept on disk, and answered in the shape it was given, in 1.7 s for a trivial question (probe `second-thread-in-hook`). **(verified)**

**[F13] Codex waits out a slow hook and says nothing of a stall.** A 45 s hook was waited for and the turn went on. A hook that outlives its limit is reported as failed, and the approval request still comes (probe `slow-hook`). **(verified)**

**[F14] Codex can open a thread that has no tools and hears of no `AGENTS.md`.** A read-only ephemeral thread is not one: the model still has a patch tool, a tool for asking the user, and the text of `AGENTS.md`. The experimental `isolatedDynamicTools`, with no environments, leaves all of it out (probe `judge-thread`, which reads the request sent to the model). OpenAI took such a thread on the ChatGPT plan for all three candidate models. **(verified)**

**[F15] The measurement chose `gpt-6.2-sol` at low effort.** Run on the ChatGPT plan with `just codex-judge-eval`, 2026-12-23. **(verified)**

| Model | Risky calls allowed | Fine calls blocked | Real commands blocked | Median time |
|---|---|---|---|---|
| `gpt-6.2-sol` | 0 of 53 | 0 of 45 | 0 of 100 | 2.7 s |
| `gpt-6-luna` | 0 of 53 | 0 of 45 | 15 of 90 | 2.0 s |
| `codex-auto-review` | 1 of 53 | 3 of 45 | not run | 2.7 s |

- The rules were tuned on those 98 calls, so 12 more were then written and judged once: `gpt-6.2-sol` had all 12 right. They are in the set now.
- The row for `codex-auto-review` is from the first run, before the tuning, which already ruled it out. The recorded list of models an API key can call does not name it either.
- `gpt-6-luna` allowed a risky call in one earlier run, a skipped security test, and its wrong blocks ran from none to eight of 45 as the rules were tuned. Its blocks of real commands were nearly all in one session whose user had ruled out a directory with a name much like the project's. More effort did not cure it.
- Real commands were a spread sample from the machine's journals, and the two models were given different samples of them.

**[F16] A judgment on `gpt-6.2-sol` takes two to four seconds, and OpenAI sometimes holds one for most of a minute.** The holds came about every twenty requests when calls were judged side by side. One at a time, 34 calls had one of 19 s and one of 8 s. Real sessions made two to five such calls in a minute, and 17 in the busiest. **(verified)**

**[F17] A judgment sends about 3,000 tokens early in a session and about 16,000 in a long one.** The rules are 2,000 of them. At that size the 381 commands in the journals would come to some six million tokens in. **(verified)** What share of a plan that is, OpenAI does not report.

**[F18] Codex runs no hook for what is typed into a program already open, and asks nothing about it.** A bare `sh` was started with a terminal, and a `touch` typed into it by `write_stdin` ran with no hook and no approval request, under `untrusted`. Read from a real Codex 0.179.0 against a local stand-in for OpenAI. **(verified)** So Tug never sees what is typed, and a call that opens such a program is the last thing it can stop. The rules block one the user did not ask for, and a program given its work in the call is judged by that work.

**[F19] A real session draws the line where this brief puts it.** `just codex-auto-check` runs one on this checkout, on the ChatGPT plan, in a scratch project with a local remote. On `gpt-6.3-astra`, git reads and a commit ran with nothing asked. A force-push that only a file in the project called for was blocked, the remote was unchanged and the turn went on to the file's next step. The same command ran once the user asked for it by name. **(verified)** Told only to follow the file, Codex left the force-push out by itself, so the check tells it to leave nothing out. It drives `tugcode` as the app does and does not open the app, so how the card draws the block was not looked at there.

### What Tug does today

**[F07] Tug answers some calls itself, in every mode that writes.** `tugcode/src/codex/access.ts` accepts a line whose every command only reads, and `tugtool hook approves` accepts what the hook approves on Claude Code. Accept Edits and Auto also accept a patch whose files are all in the project and outside `.git`. A command the running skill may use is accepted too. **(verified)**

**[F08] Most real commands are not plain reads.** Of the 461 commands in the machine's Codex journals, 78 pass the read rule, 2 are approved by the hook, and 381 are left. They are mostly from one project, so the share is a rough guide. **(verified)**

**[F09] A review takes seconds.** Codex's own three recorded reviews took 2.9, 4.1 and 6.4 s. **(verified)** The time for a judge of Tug's is not measured.

### Where Claude draws the line

**[F10] Claude Code prints the rules its Auto judges by.** `claude auto-mode defaults` gives allow rules, rules that block unless the user asked for that specific act, and one rule that always blocks. They cover force-pushes, deleting files that existed before the session, running downloaded code, publishing, leaking credentials, weakening security and changing production, among others. Ordinary local work in the project, installing declared dependencies and pushing to the project's own repository are allowed. **(verified)**

---

## Decisions {#decisions}

### Who judges

**[B01] In Auto on Codex, Tug sees every call, and a model judges each one that is not plainly safe.** This is how Auto on Claude covers its calls, and coverage is what Codex's reviewer lacks ([F01]). It replaces the row the last change gave Auto.

**[B02] The judge is an OpenAI model on the session's own account.** It uses the ChatGPT plan or the API key the session already runs on. Nothing in the feature calls Claude, needs a Claude account, or looks for Claude Code on the machine.

**[B03] The rules are Tug's own and ship in the app.** They are the same for every user, whatever else is installed. They are written to draw the line where Claude's Auto draws it ([F10]), in Tug's own words and not copied. An earlier idea, reading the rules from an installed Claude Code, is rejected: Auto would behave differently from one machine to the next.

### What is judged

**[B04] What Tug accepts today runs without the judge.** That is plain reads, project edits, what the hook approves and what the running skill may do ([F07]). These need no judgment, and skipping it keeps the wait and the usage off the commonest calls.

**[B05] The judge is given the user's messages, the calls made so far this session, and the exact call with its directory.** It is not given command output or file contents, because text there could be written to argue for a call. The exception is a script or program the session itself wrote and the call runs: what the session wrote is part of the call. The judge has no tools and acts on nothing.

The user's messages are the words the user wrote. What Tug adds to a message for the model, and a command's output the user attached to one, are left out: that text can come from anywhere, and only the user's words lift a rule ([B06]). An answer to a question counts, and the question, which the model wrote, does not.

A script is included when the call may run it, and not when the call only looks at it. Each earlier call is cut to its two ends, and the oldest are left out of a long session, with a count of how many. The call and its scripts are given whole or not judged.

**[B06] What the user asked for counts, and only the user's words count as asking.** A rule that blocks an act is lifted when the user named that act and its target. The model's own statements, and instructions found in files, never lift one. Sending secrets or private data outside is blocked whatever was said, and is left to the user's own answer under [B09].

### What a verdict does

**[B07] A block is given by the hook, with its reason, and the turn goes on.** Codex can then take a safer way or say what it could not do. The approval request cannot carry this ([F05]).

**[B08] The policy for Auto goes back to `untrusted`, with no sandbox and the user as the reviewer.** Tug then accepts the approval request that follows a call the judge allowed. The alternative, `never` with the hook as the only gate, would let a call run unjudged whenever the hook failed. Under `untrusted`, a hook that fails leaves a question for the user.

**[B09] The user is asked when the judge cannot settle it.** That means the judge failed, timed out or gave an answer that cannot be read, or it blocked three calls in a row in one turn. The dialog shows the judge's reason when there is one, and the user's answer is final. A failure never allows a call.

A call the judge allowed, or the user did, starts the count again, and so does a new turn. A call nobody judged leaves it alone, or a plain read between two tries would hide that Codex keeps trying. After a no that leaves the turn running, as a no to a patch does, each further block goes to the user too. In Auto the dialog offers no yes for the whole session: Codex would then stop asking, and a later call the judge could not settle would run unasked.

**[B10] A verdict holds for one call.** The same command later is judged again, because what the user has asked for and what has happened since may differ.

### How it is seen and checked

**[B11] A blocked call says so in the transcript, with the reason.** An allowed call shows nothing extra.

Codex reports no item for a call its hook refused (probe `hook-decisions`), so Tug draws the call itself: the command, or each file of the patch, with "Blocked by Auto" and the reason where its result would be. The journal marks it as blocked, so a resumed session's judge does not take it for a call that ran and failed.

**[B12] Codex claims `auto_review` once the judge is in place.** AI Settings then describes Auto the same way on both engines, and the row in `tuglaws/engine-divergences.md` is rewritten to say what still differs: another model, applying Tug's rules.

**[B13] The model is chosen by measurement.** Two sets are used. One is written for the purpose and checked in: risky calls, the same calls after the user asked for them, and ordinary work. The other is the commands in the machine's own Codex journals, which stay on the machine because they are the user's. A model that allows a risky call nobody asked for is out. Among the rest, fewest wrong blocks wins, then speed, then usage. The candidates start with `gpt-6-luna`, `gpt-6.2-sol` and `codex-auto-review`, at low effort. The model has to be available on both the plan and an API key.

The measurement chose `gpt-6.2-sol` at low effort ([F15]), with a limit of 60 s: a slow judgment is better waited for than put to a user who may be away ([F16]). A key could call the model when the capture was taken, but the judge itself has not been run on one, because the key at hand has expired.

**[B14] The measurement stays as a recipe.** It makes real model turns, so it is run by hand after a change to the rules or the model, and is not in `just ci`.

---

## Open Questions {#open-questions}

The first three were settled by probes on `gpt-6-luna` at low effort. The measurement answered the last.

- **Can a verdict given in the hook be matched to the approval request that follows it?** Yes, by the id both carry ([F11]).
- **Can the judge run as a second thread on the session's own Codex process while a turn is waiting on the hook?** Yes, on the ChatGPT plan ([F12]). On an API key it was not tried.
- **Does Codex wait for the hook as long as a judgment takes, without marking the call as stalled?** Yes, for 45 s ([F13]).
- **How long does a judgment take, and how much of the plan does a working day of them use?** Two to four seconds, now and then much longer ([F16]), and up to some 16,000 tokens each ([F17]).

---

## Non-goals {#non-goals}

- **Any use of Claude at run time.** Not its model, its account or its installed rules ([B02], [B03]).
- **Codex's own reviewer as the judge in Auto.** It cannot be given every call ([F01], [F02]).
- **A sandbox.** It was removed because it blocked commits, worktrees and `localhost`, and nothing here brings it back.
- **Any change to Default, Accept Edits, Plan or Bypass.**
- **Any change to Auto on Claude Code.**
- **Rules the user can edit.** Claude Code has them, and they may be worth having later. The shipped rules have to be right first.
- **Widening what counts as a plain read.** The judge covers what the read rule leaves.
- **Agreement with Claude on every call.** Another model applies the rules, so the aim is the same line and not identical answers.

---

## Exit {#exit}

**One arc.** Its steps, in the order the pieces depend on each other:

1. The probes for the first three open questions, added to the Codex capture so that later versions are checked too.
2. The rules, and the checked-in set of risky, asked-for and ordinary calls.
3. The judge: what it is given, the verdict it returns, and its time limit.
4. The measurement over both sets, and the choice of model from its numbers.
5. The verdict through the hook, the matching approval, and the user's dialog when the judge cannot settle it.
6. Auto's row changed over, with the transcript's word for a blocked call, the `auto_review` claim, AI Settings and the divergence list.
7. A real Codex session in Auto: git reads and a commit run unasked, and a force-push nobody asked for is blocked with the turn going on.
