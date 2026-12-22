---
name: arc-review
description: A planned arc's review stage — read a devised plan cold against the real code, fix what it finds, append a Review Record, and stamp it
argument-hint: "[plan-path]"
started-by: user
stage: true
may: run-commands, read, edit, search, use-web
must-not: start-subagent, write, ask-user
---

## What this is

`arc-review` is the **review stage** of a planned arc, and the pre-implementation pass: read the plan the devise stage wrote, judge it against the real code, and **fix what you find**. It is not a report — the old `vet` skill was read-only by construction, so the only thing it could do with a finding was hand it back, and the answer was invariably "do the fixups". This does the fixups.

**It is a stage of an arc, not a standalone command.** The wheel seats it on a fresh session, on the model the project declared for the review, reading the plan cold — and that coldness is the whole of what the stage buys. The devise stage before it ends by asking the wheel to seat this one rather than by handing the user a chip, and the stamp this stage writes is what rotates the arc onward. So [the `where` line](#0-read-the-where-line) is the first thing this skill does.

**You are the reviewer, in-thread.** Do not spawn sub-agents (`{{tool:start-subagent}}`).

**You edit exactly one file: the plan.** Not the code the plan describes. A plan review that starts implementing is not a review.

## Input

`/tugplug:arc-review <name-or-path>` — an **arc name** or an explicit path, and the argument's shape decides which: anything carrying a separator, starting with `.`, or ending in `.md` is a path; anything else is an arc, and resolves to its own `plan.md`. Every `tugtool plan` verb takes the argument verbatim, so pass it through rather than resolving it yourself. There is no default and no search: a name is an exact address, not a guess.

## The pass

### 0. Read the `where` line

The prompt that seated you carries one: `where: checkout <abs path> · session <id> bound · stage review`. That is the checkout the arc's documents live in and the seat the arc is bound to. The arc has no branch and no worktree yet: both are made when its implement stage is seated, and the plan this stage reads is under `.tug/arcs/<name>/` in that checkout. Read it and start reading the plan. The runner composed it from the records it owns and ran `arc doctor`'s five-record comparison against them immediately before sending it, so there is nothing here to probe for, nothing to confirm, and nothing to say about having done either.

**With no `where` line above, stop and say so.** This skill is a stage of a planned arc rather than a standalone command, and `/arc` is the one door into it: it sharpens the idea with the user, writes the brief, and decides there that the arc is planned — the arc then devises the plan and hands it here. A plain arc, whose door settled the steps itself, has no devise stage and no review stage at all. There is no path from here that ends anywhere else — the stamp this stage writes is read by a runner, and with no runner watching it there is nothing behind the gesture.

**Keep the arc's sketch current** as the arc doctrine's *The record of where the work came from* says, once, before reading the plan: rewrite it when its source session has turns since that changed it or when it is not in the shape that section gives, and never invent one. The record is not the plan, so a rewrite touches nothing the stamp reads.

### 1. Read the plan's review state, then lint it

```bash
tugtool plan status <name-or-path> --json
tugtool plan lint <name-or-path>
```

`status` tells you what kind of round this is before you read a line. `rounds: 0` (or `review: "never-reviewed"` with no stamped round) is a first pass — review the whole document. Anything else is a **re-review**, and re-review has its own rules, held in the rubric's *Re-review: what a second round may touch* section: *edits are decisions* and *done rows are frozen*. Read that section before touching a plan that has been reviewed before; do not restate it here.

**Orient on what moved.** On a second or later round, read the git diff since the previous round when the plan is tracked and dirty; otherwise read the Review Record and orient on that. Name which one you used in the round's `Oriented on:` line — it tells the next reader how much of the document this round actually looked at.

Then the linter. Every diagnostic is yours to fix, warnings included.

They are mechanical by design — missing sections, duplicate anchors, `[D##]` where `[P##]` belongs, a step with no checkpoint, a `**Depends on:**` naming a step that does not exist or comes later, a ledger row with no step. Fix them in the plan and re-run until it is clean.

Exit 2 means the document is not a plan (or cannot be read). Say so and stop — do not review a brief as if it were a plan.

Fix the linter's findings *first*, so the reading below is spent on judgment rather than bookkeeping.

### 2. Read the code the plan touches

Read the actual components, data flow, and conventions the plan builds on — not the plan's description of them. Use {{tool:search}}/{{tool:read}} freely; pull external references with {{tool:use-web}} only when the plan leans on them.

This is the step that makes the review worth its cost. A finding you could have written from the plan alone is not a finding.

### 3. Apply the rubric

Read the rubric — `{{plugin-dir}}/skills/arc-review/plan-review-rubric.md`, with `{{tool:read}}`; it ships beside this skill — and work down it: plan quality and coherence, technical choices, strategy and sequencing, holes and pitfalls, test-plan sanity, the project's declared laws (name the specific laws; verify the plan's Project-Law Mapping where the project's supplement requires one), the does-this-leave-the-architecture-better test, and the cold-reader test.

**Then read what the project adds.** `tugtool arc config --json` reports `doctrine` and `laws`, each a list of paths relative to the project root. Read every `doctrine` document — the project's supplement says what its test layers are called, which test shapes it bans, and when its laws require a Project-Law Mapping — and read every `laws` document before the laws axis. A project that declares no laws has that axis skipped, and the Review Record says so in a sentence.

### 4. Apply the fixups

Edit the plan directly. Rewrite the step that was out of order, replace the banned test with the right one at the right layer, add the failure path the plan skipped, correct the decision that contradicts the code you just read.

What to fix versus what to raise:

- **Fix** anything you can settle from the code, the laws, or the plan's own decisions. A trade-off with a recommendation you can defend is settled: write it as a decided item and record it in the Review Record. A step that hands the user work the implement stage could do itself is rewritten as Tasks and a Checkpoint the stage carries out.
- **Stop** on anything that needs the user's judgment — a scope call, or a product fork with no defensible default at all. `tugtool arc ask <name> "<the question>"` stops the arc under the reason `needs a decision`, writes the question as the arc's last `arc-note`, and hands the card back with a receipt that draws the question as a dialog. Pass each answer with `--choice "<label>"` whenever the question has a closed set of them, so each is a button, with a `--does "<what happens>"` per choice in the same order, `--recommend "<label>"` on the one you lean to, and `--found` and `--guess` keeping what you verified apart from what you believe; the user's answer is written to the record and reaches the resumed review in its prompt. Never ask for approval to continue to the next stage. Outside an arc — the user typed `/arc-review` and is sitting here — say it in prose and wait, then write the answer into the plan as a decided item.
- **Leave alone** anything you merely would have done differently. A plan is not wrong for not being yours.

**A judgment call is raised first and an Open Question second.** A call you could have put in front of somebody and instead deferred costs them a round trip they never agreed to. Only a call the user *declines to settle* becomes `[Q##]` — with its rationale and its plan to resolve. That makes the notation mean something precise: **a `[Q##]` in a finished plan was raised and deferred, never never-raised.**

**No dialog, and the tools say so rather than only the prose.** `{{tool:ask-user}}` is refused in this skill: under an arc there is nobody in front of the stage, and a stage parked on a dialog is an arc that has stopped without saying so — nothing in the arc log, no receipt on the card, and the question lost the moment the wheel rotates the card, which it may do because a dialog is not a turn.

Raise the design, never the process. Never raise whether to apply a fixup, whether to keep going, or anything else with a conventional default — the never-ask boundary is the *What never gets asked* section of the arc doctrine, `{{plugin-dir}}/doctrine/arc-work-doctrine.md`. Stopping an arc over something the code could have settled is the same cost, spent by the machine instead of the user.

Keep the plan lint-clean as you go — re-run the linter after substantive edits.

### 5. Append the Review Record

Add one paragraph to `### Review Record {#review-record}` (immediately after Plan Metadata; add the section if the plan predates it). One round per pass, appended — never rewritten, since the point is the history.

```markdown
**Round 2 — 2026-08-13, opus.** Lint: 0 errors, 3 warnings (2 fixed).
Oriented on: the git diff since round 1.
Applied: sequencing — Step 4 depended on a later step, reordered; test plan — Step 2
proposed a mock-interface assertion test, rewritten as an integration test; law [L02] —
the new store read bypassed the subscription the law requires, corrected in Spec S01.
Deferred: the migration-window question — asked, and the user chose to settle it during
implementation; now [Q03].
```

Prose, not a table — a table invites one-word entries, and the value is the specificity. Name what you changed and why, and what you deliberately did not.

**Write no hash.** The round paragraph carries no `plan:<…>` token when you write it — the stamp is step 6, and it is computed, not authored.

### 6. Stamp it — the last edit of the review

```bash
tugtool plan stamp <name-or-path>
```

This computes the plan's content stamp and inserts `Reviewed \`plan:<hash>\`.` into the round you just wrote. From then on `tugtool plan status` can say whether the review still covers the document, which is what `arc-implement`'s setup gate reads.

Two things follow, and both are absolute:

- **Never type a hash yourself.** You cannot compute SHA-256, so any hash you write is fabricated — and a fabricated stamp is worse than none, because it reads as `stale` forever rather than as missing. The verb writes it; you never see one to copy.
- **Stamp last.** Any edit after the stamp invalidates it. That includes bumping `Last updated` in Plan Metadata, which is inside the hashed content. Finish every edit, then stamp.

A second `plan stamp` on the same round exits 1 rather than rewriting — two stamps on one round cannot both be true. If you edited after stamping, append a new round and stamp that.

Progress does **not** invalidate a stamp: ledger status cells, commit cells, and task checkboxes are outside the hashed content, so a plan does not go stale as its own steps land.

### 7. Hand off

**The stamp is the hand-off.** You wrote it in stage 6, and nothing else here does anything: the runner reads `tugtool plan status` and rotates the arc to implement on the strength of it. So report what changed, in a few lines, and end the turn. **Ending the turn is the hand-off.**

**Print no chip and name no next command.** Nobody is going to press it — the arc is already running and the next stage opens by itself at this turn's end. A `/tugplug:arc-implement` chip beside a stage that is about to be seated teaches the user that nothing happens until they type, which is the belief the wheel exists to retire.

**Ask for no rotation either.** The card is already running an arc, and a second request on it is refused by name. Say what you changed and where, and stop.

A review that ends **without a stamp** has answered nothing, exactly as an audit that ends without a mark has. The wheel sees that and stops, saying the review did not stamp; `tugtool arc run <name>` resumes it. So if you cannot stamp — an edit landed after one, the document will not lint — say why in the turn rather than ending quietly, and let the arc's stop carry it.

## Guardrails

- **No sub-agents.** Read, judge, and fix in-thread.
- **Edit only the plan file.** Never the code it describes.
- **Never report "looks good" without having read the code the plan touches.** A review that could have been written from the plan alone has not happened.
- **Ground every claim in the real code or the project's declared laws.** Name the file, the symbol, the law.
- **Fix what you can; ask what you cannot.** A judgment call is a dialog, never a silent decision — and only a deferral becomes an Open Question.
- **Respect what moved.** Edits are decisions; `done` rows are frozen. The rules are in the rubric's re-review section, and they outrank your sense of how the plan should have been shaped.
- **Always append the Review Record**, even on a clean pass — a round that found nothing is a fact worth recording, and a vacuous round is supposed to be visible in the artifact.
- **The stamp is the last thing you do, and you never type it.** `tugtool plan stamp` computes it; an edit after it makes it a lie.
- **Print no chip and name no next command.** The runner reads the stamp and rotates to implement itself; a command line here is a button nobody will press.
- **Run only under an arc.** With no `where` line in the prompt that seated you, say what this is a stage of and that `/arc` is the door that starts one, and stop.
