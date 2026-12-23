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

**[B06] What the user asked for counts, and only the user's words count as asking.** A rule that blocks an act is lifted when the user named that act and its target. The model's own statements, and instructions found in files, never lift one. Sending secrets or private data outside is blocked whatever was said, and is left to the user's own answer under [B09].

### What a verdict does

**[B07] A block is given by the hook, with its reason, and the turn goes on.** Codex can then take a safer way or say what it could not do. The approval request cannot carry this ([F05]).

**[B08] The policy for Auto goes back to `untrusted`, with no sandbox and the user as the reviewer.** Tug then accepts the approval request that follows a call the judge allowed. The alternative, `never` with the hook as the only gate, would let a call run unjudged whenever the hook failed. Under `untrusted`, a hook that fails leaves a question for the user.

**[B09] The user is asked when the judge cannot settle it.** That means the judge failed, timed out or gave an answer that cannot be read, or it blocked three calls in a row in one turn. The dialog shows the judge's reason when there is one, and the user's answer is final. A failure never allows a call.

**[B10] A verdict holds for one call.** The same command later is judged again, because what the user has asked for and what has happened since may differ.

### How it is seen and checked

**[B11] A blocked call says so in the transcript, with the reason.** An allowed call shows nothing extra.

**[B12] Codex claims `auto_review` once the judge is in place.** AI Settings then describes Auto the same way on both engines, and the row in `tuglaws/engine-divergences.md` is rewritten to say what still differs: another model, applying Tug's rules.

**[B13] The model is chosen by measurement.** Two sets are used. One is written for the purpose and checked in: risky calls, the same calls after the user asked for them, and ordinary work. The other is the commands in the machine's own Codex journals, which stay on the machine because they are the user's. A model that allows a risky call nobody asked for is out. Among the rest, fewest wrong blocks wins, then speed, then usage. The candidates start with `gpt-6-luna`, `gpt-6.2-sol` and `codex-auto-review`, at low effort. The model has to be available on both the plan and an API key.

**[B14] The measurement stays as a recipe.** It makes real model turns, so it is run by hand after a change to the rules or the model, and is not in `just ci`.

---

## Open Questions {#open-questions}

The first three are settled by a probe at the start of the arc, on `gpt-6-luna` at low effort.

- **Can a verdict given in the hook be matched to the approval request that follows it?** The two arrive separately, and [B08] needs Tug to know that the call it is asked about is the one the judge allowed. An id both carry would settle it. Failing that, the exact command, directory and turn would have to do.
- **Can the judge run as a second thread on the session's own Codex process while a turn is waiting on the hook?** If not, it needs a process of its own, which costs a start-up time. The plan refuses sub-agent requests, and whether it treats a second thread as one is part of the question.
- **Does Codex wait for the hook as long as a judgment takes, without marking the call as stalled?** The recorded limit is 600 s, and only quick hooks have been run.
- **How long does a judgment take, and how much of the plan does a working day of them use?** The measurement in [B13] answers it.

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
