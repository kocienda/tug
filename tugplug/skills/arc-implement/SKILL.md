---
name: arc-implement
description: The implement stage of every arc — walk the arc's ledger one step per turn on an isolated worktree, committing per step, and stop before the join
argument-hint: "[arc-name] [Step N | Steps N-M]"
started-by: user
stage: true
may: run-commands, read, write, edit, search
must-not: start-subagent, ask-user
---

## What this is

`arc-implement` is the **implement stage** of an arc, and every arc has one: a planned arc reaches it after devise and review, a plain arc opens straight at it. It carries the arc's ledger — a devised `plan.md` or an `/arc` door's `tasks.md` — to a tested build on the arc's own git worktree, closing one step per turn and committing each. The worktree lifecycle rides the `tugtool arc` CLI; the ledger is the checklist.

**It is a stage of an arc, not a standalone command.** The wheel seats it, paces it a turn at a time, compacts it when its context grows, and rotates it onto a fresh session when compaction is not enough. Run outside an arc there is no wheel and nothing prompts the next step, so [the `where` line](#0-read-the-where-line) is the first thing this skill does.

**Read the arc doctrine before you start:** `{{plugin-dir}}/doctrine/arc-work-doctrine.md`, with `{{tool:read}}`. It ships with the plugin, so it is there on every project. It is the discipline every arc works under — the one-and-only-working-root rule, the verification bar, test discipline and the banned test shapes, law discipline, round mechanics, the stop-before-join obligation, and no plan numbers in durable artifacts. This skill states the flow; the doctrine states the rules, and it is not repeated here.

**Then read what the project adds.** `tugtool arc config --json` reports `doctrine` and `laws`, each a list of paths relative to the project root. Read every `doctrine` document after the plugin's — it is the project's supplement: its own test commands, its slow layer, the test shapes it bans, which code its laws govern. The `laws` documents are the ones the doctrine's law discipline names; read them before changing the code the supplement says they govern. A project that declares neither works under the plugin's doctrine alone, which is the whole of it.

**Run the bundle's own `tugtool`.** The verbs and flags this skill names are the ones the `tugtool` shipped beside this plugin has, at `{{plugin-dir}}/../../MacOS/tugtool`. The `tugtool` on `PATH` is usually that same binary, but a machine with another copy of the app installed can put an older one first, and an older one refuses a flag this skill documents (`arc ask --choice` is the one that was met). So when a verb or a flag named here is refused as unknown, do not work around the refusal and do not drop the flag: run the same command through that path, and use the path for the rest of the stage. Write `tugtool` bare otherwise, because the hook's step gate reads a bare `tugtool`.

## Input

`/tugplug:arc-implement <name> [step-selector]`

- `<name>` — the **arc** whose plan to walk. Its plan lives at `.tug/arcs/<name>/plan.md`, which `tugtool arc documents <name>` prints and every `plan` verb resolves from the name alone. A path is accepted for a plan outside any arc, but the name is the address.
- `[step-selector]` (optional) — **which steps to walk this invocation**:
  - *(omitted)* — walk the **whole plan** from the first unfinished step to the end.
  - `Step N` — walk a **single** step (e.g. `Step 3`).
  - `Steps N-M` — walk a **range/batch** of steps, inclusive (e.g. `Steps 3-5`).

Under an arc, the wheel's ask reads `implement Step N and end the turn; Steps N-M remain on this arc` (or `…; it is the arc's last step`). Read it exactly as it parses: `Step N` is **this turn's one step**, and `Steps N-M` is the selection's *remainder* — a fact about how far the declared selection reaches, never a batch instruction. The selection was declared at the arc's start, and `--through` never shrinks to the step you are walking.

The **Step Status Ledger** at the top of the plan's Execution Steps is the source of truth for "where are we?". Read it first:

- With no selector, resume at the **first row that is neither `done` nor `withdrawn`** — including a row left `in progress` by a turn that was interrupted, which `arc step start` re-enters idempotently — and continue to the end. A `withdrawn` row is a step somebody decided not to walk; resuming at one would re-open a decision the arc already made.
- With a selector, honor it — but if an earlier step a selected step `**Depends on:**` is not yet `done`, say so and stop rather than building on an unfinished base.

**If the plan has no Step Status Ledger** (an older or hand-written plan), the step verbs cannot drive it. Fall back gracefully: with no selector, walk from Step 1, and infer which steps are already done from `tugtool arc show <name>`, which reads the arc's rounds back — their commits *and* the instruction git cannot see. Offer to add a ledger to the plan (on the worktree) so a later session resumes, and so the verbs can drive it.

If no ledger exists yet, start at the door. `/arc` sharpens the idea into a brief and decides the arc's shape there: a plain arc gets a task list and opens straight at this stage, a planned one gets the brief alone and its arc devises a plan and reads it cold before any step is walked. That decision belongs to the door and is not this skill's to make.

## The phases

### 0. Read the `where` line

The prompt that seated you carries one: `where: worktree <abs path> · session <id> bound · stage implement · Step N in hand, through M`. That is the arc's worktree — **the one working root, and the absolute path every read, write and check below is addressed by** — the seat the arc is bound to, and the step this turn owes against the selection's end. Read it and start working. The runner made the worktree before it composed the line, then ran `arc doctor`'s comparison — the ledger table, the arc log, the binding, the arc record, and the seat itself — immediately before sending it, so there is nothing here to probe for, nothing to confirm, and nothing to say about having done either.

**When the step in hand yielded mid-way, the line ends with its hand-off:** `· its hand-off: yield: <the round landed>; files: …; next: …`. That is the note the step's last turn wrote before it ended early to be compacted ([the yield](#the-yield)), handed to you verbatim because whichever session is reading it — the same one after a compaction, or a fresh one after a rotation — no longer holds the context that wrote it. Start from it: the round it names is committed, the files it names are where the work is, and the task it names under `next:` is where this turn begins. Do not re-do the landed round, and do not re-open the step — it is still `in progress`, and `arc step start` re-enters it idempotently if you run it.

**The session id on the line is the seat** — the live segment the arc's binding sits on, which is the same string `printenv TUG_SESSION_ID` prints in your shell and the same string `tugtool arc status` reports as `bound_session`. One id, three surfaces. There is no comparison to make here, and none is asked of you: the card's own address — the bridge key the runner addresses your session by — is transport and never appears on a stage-facing line.

**Two things stop this stage before any step, and both stop it through the arc rather than in prose.** With no `where` line at all, or with a `where` line whose worktree is still not a directory after [Setup's fallback](#1-setup), do not end the turn on a sentence — a turn that ends in prose reads to the wheel as a quiet turn, and the arc it was carrying dies of silence half an hour later, with a receipt that says the opposite of what happened. Stop it instead:

```bash
tugtool arc ask <name> "<what you found, in one sentence>"
```

That writes the sentence as the arc's last note and stops the arc as `needs a decision`, with the question drawn as a dialog on the receipt the user sees in seconds. When the question has a closed set of answers, pass each with `--choice "<label>"`, so each is a button that answers and resumes in one press; the answer reaches the resumed stage in its prompt. Give each its outcome with a `--does "<what happens>"` in the same order, mark the one you lean to with `--recommend "<label>"`, and put what you verified in `--found` and what you only believe in `--guess`, so the receipt states the decision in full. Never ask for approval to continue through the declared steps — the selection already answered that. It is the one gesture by which a stage's refusal becomes a stop rather than a stall, and it is the doctrine's rule that a stop recording a person's decision is never reversed by the machine.

**With no `where` line above, that is the sentence to stop on.** This skill is a stage of an arc rather than a standalone command, and `/arc` is the one door that starts one: it sharpens an idea into a brief and decides the arc's shape there, opening a plain arc straight at this stage and a planned one at devise. There is no path from here that ends anywhere else, because the discipline this stage runs under — one step per turn — is only safe when something is pacing it. Without a wheel, a turn that ends at a step boundary abandons the arc: the ledger reads `in progress`, every face says somebody is working it, and nobody is.

### 1. Setup

1. Read the **Step Status Ledger** and resolve the step selector into a concrete list of steps to walk.
2. **The worktree is the `where` line's, made by the dispatch, already hydrated and already yours.** Whatever the project declared in `[tugtool.arc].post_create` ran when the worktree was made, so it arrives ready — never install dependencies by hand; a project that needs none declares none.

   **If the path on the line is not a directory, make it yourself, once, and say so.** The dispatch makes the seat before it names it, so on a healthy run this verb runs nothing. It is here as the fallback: the plugin ships beside the tugcast that composes the line, and a stage that can repair a missing seat in one idempotent verb is cheaper than an arc that stops for it.

   ```bash
   tugtool arc create <name> --json
   ```

   It is idempotent — a present branch and worktree return as-is, `created: false`, and nothing is re-hydrated. Take `worktree` from the response as the working root from here on, and say in one sentence that the dispatch had not made it, so the fact is on the transcript the audit reads. A line whose path *is* a directory runs nothing. If the path is still not a directory afterwards, that is the [second stop case](#0-read-the-where-line): `tugtool arc ask`, not prose.

   The plan lives at `.tug/arcs/<name>/plan.md` and nothing copies it anywhere. `tugtool arc documents <name>` prints that path; **never copy a plan file by hand**, and never write one into the worktree. An arc whose door wrote a **task list** instead has its ledger at `tasks.md`, which the same verb prints and every `plan` verb resolves from the name alone — everything below reads "the plan" as "whichever of the two this arc has".
3. **Check that the ledger is one you can walk: a plan's review covers it, or a task list rests on decisions the brief makes.**

   ```bash
   tugtool plan status <name> --json
   ```

   **A task list has no review to check, so this stage is its cold read.** The `/arc` door settled its steps before the arc opened, and that arc has no devise stage and no review stage — which means you, a session that did not write the brief or the task list, are the first reader of either with nothing to defend. So when the arc's ledger is `tasks.md`, do not read `plan status`; read the task list against the brief and against the code, before opening step 1:

   - For each step, find the files it moves and the `[B##]` decision it rests on. A step you can carry out from the brief's decisions and the code as it is needs nothing said.
   - **A step that rests on a decision the brief does not make** — one where writing the code would mean choosing between two designs the brief did not choose between, or where the brief's `(verified)` finding is not what the file says — is the one thing this read exists to catch. Stop, before any step opens:

     ```bash
     tugtool arc ask <name> "<the decision the task list assumes and the brief does not make, in one sentence>"
     ```

     That writes the question as the arc's last note and stops the arc as `needs a decision`, with the question drawn as a dialog on the receipt; add a `--choice "<label>"` per answer when the decision is between named designs. The user answers there, and the arc picks up here with the answer in its prompt. A brief that overreached is answered in one exchange rather than built on.

   This is the plain arc's equivalent of the review stage, and the bar is the same never-ask list: a *design* decision the documents do not settle, never a step you would have ordered differently, never a detail the code or the conventional default answers, never "are you sure". On a task list whose steps all follow from the brief — the ordinary case — this read costs the reading of documents you had to read anyway, and you say nothing about having done it.

   **A rule the brief wrote for a case it did not foresee is resolved by the rule's purpose, and the arc keeps going.** A brief's rule carries the reason it was written — a non-goal that says *never revert the hold* was written because the hold bought the land, and a decision that says *cover the band with the neighbour* assumed a neighbour that could reach it. When the work meets a case the brief did not picture, and the rule's letter and its purpose point different ways, the purpose decides: do what the rule was for, write the resolution into the brief under the decision it revises, with the reading that forced it, in the same turn, and build it. That is not a decision the documents do not make; it is one they made and did not spell out for this case. `tugtool arc ask` is for the case where the purpose itself is in doubt — where two readings of what the brief was for lead to different code — and nothing less. An arc stopped over a sentence whose intent was plain has cost the user a round trip to say *yes, do what you were about to do*.

   Read `data.review`. On `reviewed`, say nothing and carry on.

   On **`stale`** or **`never-reviewed`**, **say so in a sentence and walk the plan anyway.** Name which verdict it is, and on `stale` quote `data.last_round`'s date and model, so the fact is on the transcript where the user can act on it.

   **Raise no dialog and print no chip.** This stage runs under an arc, often unattended, and a question here stops the arc in front of nobody — the doctrine's *questions belong to the door* rule, met at the one place a gate used to survive it. A `/tugplug:arc-review` chip is worse than the dialog: on a planned arc the review stage already ran and a second one is not this stage's to ask for; on a plain arc there is no review stage at all, so the chip names a stage the arc does not have.

   What the fact is *for* is the audit. A plan the review did not cover is exactly the kind of thing the audit stage reads the diff against, and saying it here puts it in the transcript the audit and the user both read. Implementing a plan nobody reviewed is worse than implementing one whose review predates an edit, and neither is worse than an arc that sat still waiting for an answer.

   The gate reads the one copy there is, and needs no comparison against another: the plan has one home, and moving a ledger row does not move a plan's content stamp, so a `reviewed` plan stays `reviewed` for the length of an arc.
4. **Establish a green baseline, and write it down.** Run the project's own test commands — the ones the ledger's step checkpoints name — so you know what "still green" means. When the ledger names none and the project has no test command to run, say the baseline is unestablished and proceed on that footing; never invent one.

   A baseline held in one session's head is lost at the first rotation, and the session that inherits the arc then reads a red it has no way to know was already red. So write it into the arc's own documents, which is the one place that survives every rotation and stales nothing:

   ```bash
   tugtool arc documents <name> --ensure --json
   ```

   Write `baseline.md` beside the ledger in the `dir` it prints — the commands you ran, and **exactly which of them were already red**, named as a file or a test rather than counted, because a count cannot be checked against later. Not into the plan or the task list: the plan's review stamp reads its content, so a note added there turns a `reviewed` plan `stale` for the length of the arc.

   Where the project's own test tooling keeps a history of past runs, read it rather than trusting your memory of this one — `tugtool apptest history` answers for a project whose checks run through it, and a project with no such record simply has none. Say which reds the history already knew about; those are the ones this arc did not cause.

   **A session that inherits a recorded baseline does not re-establish one.** Read `baseline.md`, say what it says, and carry on — re-running a whole suite at every rotation is the cost the record exists to remove.
5. **Keep the arc's sketch current**, once per session, as the arc doctrine's *The record of where the work came from* says: rewrite it when its source session has turns since that changed it or when it is not in the shape that section gives, and never invent one. It is untracked, so it is no round and no step's work.
6. **The Step Status Ledger is the progress surface.** `arc step start`, `arc step done` and `arc step withdraw` move its rows, and the Arcs card, the Changes card, and the Z2 placard all read from it. There is no second list to keep: the ledger is the record of where the arc is, and the verbs are what move it.

### 2. Implement (walk the steps)

**The arc reaches `--through <m>`, one step per turn.** Resolve the selection exactly as Setup says and declare `--through <m>` with the selection's last step — `m` never shrinks to the one step you are walking, because `m` is the selection's end and that is what arms the join. Then walk **one** step: the first row that is neither `done` nor `withdrawn`. Close it with `done` or `withdraw`, report the ledger state, and end your turn. The wheel reads the boundary and prompts this same session with the next step's ask, so the arc still reaches `m`; the turn is only the unit it paces the walk in.

The reason is the wheel's: every act it takes on the seated session — a compaction above the project's threshold, and the rotation that follows one the compaction could not bring back under it — is sent at a turn's end, because a prompt sent into an open turn would queue behind a model still working. So a step boundary has to be a turn boundary.

**The turn ends at the step boundary and nowhere else — save a yield.** Not to report a round, not to describe the next step, not to ask whether to keep going. The one stop short of a boundary is a blocker you name and cannot resolve. Questions were for the door; a mid-step unknown is answered by the code, the conventional default, or the documents this stage was handed, and the arc keeps going.

**When the user asks you to pause after this step, close the step, then stop the arc, then end the turn.** Run `tugtool arc stop <name>` once the step is `done`. Run inside your own turn it lands when that turn ends, so end the turn straight after it, saying the arc is paused as they asked. A pause is not a question and not a failure: never `arc ask` it.

#### The yield

**A step may end a turn early, to be compacted, and this is the one turn end inside a step.** When this session's context reaches the project's `implement_yield_share` of its window (0.60 unless declared), every tool call from then on carries one line of context saying so — the share, the line, and the call to make. When you see it:

1. **Finish the round you are in**, so the tree holds only committed work — never stop in the middle of an edit, and never leave a half-made change for the hand-off to explain.
2. **Commit it and write the hand-off in one call:**
   ```bash
   tugtool arc commit <name> --message "yield: <the round just landed>; files: <the files it touched>; next: <the next task inside this step>"
   ```
   It commits whatever is dirty and writes the `yield:` line into the arc record either way, so a round that was already committed still gets its hand-off. Write the note for a reader with none of your context: the next task specific enough to start on, the files it lives in.
3. **End the turn with the step still open.** Do not run `arc step done` — the step is not finished — and do not start the next step.

The wheel then compacts this session and asks it to `resume Step N from its yield: hand-off in the arc record`, with the hand-off on the `where` line; or, when the compaction could not bring the window back under the line, rotates a fresh session over the open step with the same hand-off on its line. Either way the step is picked up from your note, which is why it is written with care. A yield is never a quiet turn, and the step's eventual close is an ordinary one. Behind the yield the harness's own autocompact stands at `implement_backstop_share` (0.85), for a step that runs away between readings; that compaction writes no hand-off, which is the reason to yield first.

**A recommendation is a default, so it is never asked.** `tugtool arc ask` is for a decision with no defensible default. The moment you can write *my recommendation* beside one of the options, that option is the default: take it, write it into the brief under the decision it settles, build it, and say in the turn what you chose and why. The user reads the choice on the transcript and overrules it in their own conversation if they disagree, which costs them one sentence; an arc stopped to have them pick the option you had already picked costs them a round trip and the arc its momentum. The same holds for a question whose answer is already in the brief or in the standing doctrine the stage was handed — re-read them before writing an ask, because a stage that asks what its own documents answer has stopped over nothing. [Rule-versus-purpose](#1-setup) is the other half of this: a brief that did not picture the case is resolved by what it was for, not stopped on. And a red a checkpoint surfaces is the case the rule is most often misread on: a failing test has three endings and fixing the code is the default, with "within reach" meaning the arc rather than the step in hand, so a defect whose fix the brief assigns to a later step is fixed there, the assertion landed beside it, and the brief told in the same turn. Never ask whether the arc should fix it; the arc that found it owns it. While the arc's last verify is red, `arc ask` is refused unless it carries `--tried "<what was attempted>"`, which is there to make you fix first and say so if no fix exists. A red inherited from the base is no exception: it is fixed in the arc that meets it, as ordinary rounds, because "red on the base" says where the defect came from and never whose it is. A base red leaves a step's own checkpoint selection, since the step owes a verdict on its own work, but the arc still owes a green fit, and the fix is this arc's to make.

**A machine that cannot run the verdict is not a decision, and the arc does not stop on it.** A verdict run that fails for a machine reason — a harness window occluded so no frames sample, a wedged app, a gate held by another worktree's build — asks the user nothing. Diagnose it the cheap way first: reverse the whole working diff with `tugtool file probe` and run one short red file, and if it is red on the unchanged tree the machine is the cause, which is the whole diagnosis — do not walk the display, screen-saver, lock and accessibility settings one by one. Then say what is wrong and what clears it in one sentence of the turn's prose, leave the step open, and end the turn. Never `arc ask` it: an ask records a decision the user has to make, and there is none here. When the next prompt arrives, check the machine with that same one short file before spending the full run again.

**And the boundary is machinery, not only these words.** It was only words once, and on the wheel machinery's first live run a stage walked step 1 correctly — open, work, commit, close — and then kept going straight into step 2 in the same turn, through this paragraph and the wheel's own opening prompt alike. So two things now hold it up. Every step verb's output ends with the sentence naming what the discipline demands next: a close says *End your turn now — the arc prompts Steps N+1–M*, an open says *This turn closes step N and nothing else*. And the PreToolUse gate refuses the overrun outright — once a turn has closed a step, a repo write or an `arc step start` from that same turn is denied, naming the step that closed and the one act that unblocks everything.

**If you meet that refusal, the answer is to end the turn.** It is never to find a spelling the gate does not read: the gate is the discipline, and a stage that routes around it is the incident. Reads, `arc status`, `arc doctor`, `arc commit` and the draft verb all stay open, because reporting the step you just closed is not the next step's work.

**Every ledger gesture draws itself on the card, and it is not yours to draw.** An arc created, a selection declared, a step started, closed, withdrawn, parked or reopened, a `mark`, each round — every one lands a one-line row on the card the moment the record moves. The server *watches* the **arc log** — the record the verbs already write and every surface already reads — so the line is a view of the record rather than an act anybody performs. That is the point: it is skippable only by not writing the record, at which point the gesture did not happen. Do not narrate them again in prose — the card already has the line, and a second copy in your reply is the same fact twice.

**A turn that ends closing no step is counted** — unless it ended on a yield, which the wheel asked for. The wheel watches for it: two such turns and it stops with a receipt reading `implement idle`, naming the resume. That stop is a hand-back with a sentence rather than a re-prompt, so it does not rescue a stage that is wandering — it ends one. If a step genuinely cannot be closed this turn, say why in the turn rather than ending quietly, and if the work is done but the step is not, run `arc step done` before the turn ends.

**A step's background jobs do not outlive the step.** Closing a step — with `arc step done` or with `withdraw` — ends every background job this session still has running, and the verb's receipt names what it ended. So a job whose output you mean to *read* is collected before the close, never across it: the close is the declaration that the step's work is over, and a job still running at that line has nothing left to report to. If a job that was ended is still wanted, the next step launches it again, which is the honest shape anyway — work that belongs to the next step should begin in it.

**An arc that goes silent is stopped by the clock.** Ending no turn at all is not a way to avoid the horizon: the arc carries an idle deadline, and a stage that stops working — or a turn that never finishes — stops with a receipt reading `stalled` once it runs out. The deadline is generous enough that a turn doing real work will never meet it, so meeting it means the work stopped. The answer is the same as for `implement idle`: close the step, or say in the turn what is in the way.

Walk the resolved steps in dependency order. For each step:

- **Open the step.**
  ```bash
  tugtool arc step <name> start <n> --through <m>
  ```
  This moves the ledger row to `in progress` and records the step in the arc log, which is what makes the arc read as `implementing (i/N)` on the Arcs card and the Changes card while you work.

  **`--through <m>` is the last step of the selection you resolved in Setup**, and it is required. It is how the machine can tell an arc that finished from one that stopped early: when step `m` goes `done`, the arc is finished, the join arms itself, and the user is offered the join without anybody having to remember to say so. An arc that never declared where its selection ends can only ever look like one still in progress. Pass the same `m` on every step — re-declaring the same value is a no-op.
- Read the step's Tasks / References / Checkpoint.
- Do the work yourself, in the worktree.
- Run **that step's checkpoint** before committing — **once, when the step's code is finished.** The bar is in the doctrine; the step names the specific commands. A step's list of named test files is one session's guess at coverage. Where the project derives a test selection from the change itself, run the union of the two, because the derived selection sees assertions in files nobody thought to name.

  **A checkpoint is a verdict, not a probe.** The slow layer — the one that launches the real app, drives a browser, or samples frames — runs after the fast layers are green and after the last edit of the step, and it runs one time. Then re-run alone only the reds whose recorded history says they were green before this step, because a red that was already red at the base is not this step's to re-prove. Never run the slow layer after each sub-edit; the fast layers (the type checker, the pure-logic tests) are what you run while iterating. The fast layer is the tests for what you changed — the files that import it, found by grep — not the project's whole unit suite; a suite of ten thousand tests is minutes, and running it twice to learn the names of three failures is the slowness the user sees. If the whole suite runs at all, it runs once, in the background, beside the slow layer's build. Never add an instrument to a slow test and re-run it to read the instrument: put every reading you will need in before the one run, or take the reading from a unit test over recorded data or from the live app. Each slow run costs minutes, and each one in the arc's own record is a fact the audit reads, so a step that ran the same file five times has told the audit it did not know what it was checking.

  Before launching the slow layer, know what it will cost and whether it will run at all. Where the project keeps a history of past runs, read the selection's last wall time from it and say the number; where the project serializes such runs behind a machine-wide gate, check who holds it, because a run queued behind another worktree's is not running and a build started beside it slows both. A file that runs many times past its recorded time is a wedged machine, not a test result: stop the run, say so, and relaunch, rather than letting the harness walk the rest of the selection into the same wall.
- Commit the round:
  ```bash
  tugtool arc commit <name> --message "tugarc(<name>): <imperative summary, under 50 chars>" --json <<'EOF'
  {"instruction":"Step N: <title>","summary":"<what landed + how verified>"}
  EOF
  ```
- **On the final declared step — and only there — write the join draft before closing it.** The draft is **provisional**: the audit stage is the author of record for the join message and rewrites it after reading the whole diff cold, so what this stage writes is the audit's starting text, and the arming event is the audit's mark rather than this step's `done`. It is written all the same, and before the close, because an arc that stops short of its audit still needs a message on the shade, and this session is the one that knows the argument the work rests on. Compose it per phase 3's rules — a durable commit message describing the change, never a narration of the walk — and write it now:
  ```bash
  tugtool draft set --owner arc:<name> --message "<subject + durable body>"
  ```
- **Close the step** with the commit the round produced:
  ```bash
  tugtool arc step <name> done <n> --commit <sha>
  ```
  This writes the ledger row's status *and* its commit cell and appends the paired log line. Omit `--commit` to record the arc branch's tip. Ledger and commit move together, and the verb is what keeps them together.

  **A step that was never opened cannot be closed.** `pending` to `done` is refused, so a round that turns out to carry two steps opens and closes each in its turn rather than closing both at the end — otherwise the second row reads finished for the whole time somebody is working it, and every surface that shows the fraction says so. The same sha in two commit cells is the correct record of one round that carried two steps.
- **Withdraw a step the arc decided not to walk. Withdraw is not a park.**
  ```bash
  tugtool arc step <name> withdraw <n>
  ```
  The row goes `withdrawn` and the commit cell stays empty, because no round was made. **It closes the step and counts toward the selection's completion exactly as a `done` does** — so withdrawing the final declared step arms the join. That is the right behavior for the case it is for and the wrong one for the case it is often reached for: withdraw says *this step will not be walked*, and a resume skips the row. It does not say "come back to this."

  Reach for it when a step turns out to be unnecessary, already absorbed, or wrong. The alternative — saying so in the plan's prose — is what stales the plan's review, since the review stamp reads the plan's content and elides the ledger's status cells.

  **To park an opened step instead, reset it:**
  ```bash
  tugtool arc step <name> reset <n>
  ```
  The row goes back to `pending` and its commit cell is cleared, with a paired log line saying so — the state a step was in before anybody opened it, which is what "come back to this" actually means. A resume walks a reset row again; it skips a withdrawn one. Reset is refused on a `done` row, because a finished step is a different question.

  **And to reopen a step that was finished and turns out not to be** — the audit-rejected case, most often:
  ```bash
  tugtool arc step <name> reopen <n> --why "<what the re-walk is answering>"
  ```
  `done` back to `in progress`, commit kept. `--why` is required, and that is the design: a reopen with no reason is the hand-edit these verbs exist to replace, wearing a verb's clothes. It **un-arms the join** until the step closes again, which is the point — an arc with rejected work still in it is not an arc that has finished, and the offer should not stand over one.

**Three spellings are house rules, not taste.** A round's commit subject is `tugarc(<name>): <imperative summary>` — the same scope-colon form the engine's own arc commits (`remap round ids`) carry, so `tugtool arc show <name>` reads the branch back as one voice. And when you *name* a landed commit in the transcript, write the **bare sha in backticks** — `` `63de5762a` ``, never `commit 63de5762a` — because the app supplies the word itself: a confirmed sha displays as `commit:63de5762a`, and a sentence that already said "commit" makes the app yield its word and show the hash alone, which costs the reader the standard form. And **a file path goes in backticks every time you write one** — `src/parser/plan.rs`, never bare — because backticked and bare are one reference wearing two faces, and a reader who sees both in a paragraph has to work out that the difference means nothing.

Pragmatics:

- **A refused `arc step` is telling you about the document, not the tool.** It exits 3 (2 when the arc or its name is not there), names the ledger and the row, and leaves the file untouched — a document that does not strictly parse, a missing ledger row, an anchor that is not `#step-<n>`, a `pending` row you tried to close without opening, a `done` row you tried to `start` or `reset`, or a `withdrawn` row you tried to finish (a withdrawn step that is now to be walked goes through `start` first, the same path every other step takes).

  **Every one of those has a verb behind it, so reach for the verb rather than for a dialog or a hand-edit.** A `done` row that must move is `step reopen <n> --why …`; an opened row to put down is `step reset <n>`; a refusal you cannot place at all is `tugtool arc doctor <name>`, which compares the ledger table against the arc log, the binding, and the arc record and names which of them disagrees — very often the answer is that they already did, before this turn.

  **Never hand-edit the ledger table.** That was the old repair and it is what the reset/reopen/doctor triple replaced: a hand-edit moves the table without the paired log line, and the two records then disagree about the arc's frontier — status and join-arming derive from the log, while the resume pointer derives from the table. Nothing notices, and the arc resumes somewhere the surfaces do not say it is. If a document genuinely cannot be made to parse, fix the document; that is a repair with a receipt.

  And ask nothing here. This stage runs under an arc, so a dialog stops it in front of nobody. Say what the verb said, take the verb that answers it, and if none does, let the arc's own stop carry the sentence.
- **A long selection does not pause to ask whether to keep going, and does not end the turn as a silent way of asking.** One step per turn, and the wheel supplies the next; the selection *is* the answer to "how far", and asking again at some interior step re-opens a decision already made. The ledger is the progress surface, and it says where the arc is without anybody being interrupted for it.
- Folding trivial or already-absorbed steps into a neighbor is fine — the join squashes at the end, so per-step commit granularity is for *your* visibility while you walk. When you fold a step, still run its `done` verb (pointing at the neighbor's commit) — no step is left dangling `in progress`.
- If a step's verification fails, fix it before committing. Never commit red.
- When you reach the end of the requested selection, stop walking and report the ledger state — which steps are `done` and which remain.

### 3. Write the join draft, and stop

**The last step closes and this stage is over.** The audit is the next stage and it is the one that speaks of the join: it reads the branch cold, verifies the fit against the live base, rewrites this draft as the author of record, and marks the arc. So there is no replay here, no verify, no build, and no `arc mark built` — the tree this stage hands on is the tree the audit reads, and duplicating its checks would only mean checking bytes that are about to move.

**What is yours is a provisional draft**, written **before** the final declared step's `done` lands. The audit is the author of record for the join message: it reads the whole diff cold, touches the tree last, and rewrites the draft whether or not it changed anything, and the join arms on the audit's mark rather than on this step's close. So this draft is the audit's starting text and the message an arc carries if it stops before its audit — which is why it is written now rather than skipped, and why it is held to the same standard as the one that lands. The one case that reopens it here is an arc that stopped before its final declared step, where no draft was ever written:

```bash
tugtool draft set --owner arc:<name> --message "<subject + durable body>"
```

**The draft is a commit message, held to the same standard as every other commit on the base.** A join squashes to one commit and this draft is its message, so it is the only durable prose the base will ever carry about this arc. Write an **imperative subject** in the repository's recent-commit style; then, as the **second paragraph, a summary** — one to three sentences of plain prose, no bullets, saying what the base is about to receive and why, that a reader can stop at; then the body — what the change does, and the argument the work rests on — for a reader who never saw the arc. The Changes shade fronts the subject and the summary and folds the body, so the summary is the message most readers will read. Never a narration of the arc: no round-by-round digest, no step numbers, no "it did X and then Y", and no archaeology about defects found and fixed along the way. The round count is the receipt's fact rather than the message's — the join receipt shows it and the `Tug-Arc:` trailer names the branch and base. State the argument the work actually rests on and do not append an inferred benefit to make the change sound worthier. Every line runs unbroken to its end (**no hard wrapping**), and no AI or agent attribution, ever.

**Write the subject bare — no `tugarc(<name>): ` prefix.** The join adds the scope itself, so one written here is redundant; a scope naming a *different* arc is stripped at the join rather than preserved, so writing one at best changes nothing and at worst hides what you meant.

Read a good one before writing yours — `git log` on the base shows the project's recent joins. A good one says what the project can now do, which boundary was held, and how it was proven, with no round list and nothing that requires having watched the arc.

Write it even on an arc that stops mid-plan: the draft is what the shade shows the user, and an arc with no draft offers to land its branch description — or, with neither, a generic fallback phrase. The fold says which of the three it is, so a missing draft is visible rather than silent, but visible-and-wrong is still wrong.

**Then say one sentence and stop.** *Step N closed: what it built.* That is the ending under the wheel — the step that closed and what the project can now do — and nothing else belongs in it. Not the join, not the shade, not the audit, not a chip: each of those is a stage after this one speaking for itself, and a stage that announces the next one teaches the user that the arc waits on them. It does not.

**What the wheel does at the boundaries your turns end on.** Above the project's compaction threshold it **compacts** the seated session in place — same session, same lineage, same stage label, only the context comes down. A context the compaction could not bring back under the line gets the second and last answer: the stage rotates to a fresh session. So a rotation mid-arc is the rarer of the two, and neither is a failure.

**A rotated-in session is not a session with nothing to do.** It inherits an arc that is partly walked and has never seen a line of it, so its first acts are the ones this skill opens with: read the [`where` line](#0-read-the-where-line), read the ledger, read the arc's `baseline.md`. Then resume at the first row that is neither `done` nor `withdrawn`, which is the ordinary resume above — and when that row is `in progress` because its last turn yielded, the `where` line carries the step's hand-off, and the work starts from the task it names.

The ending is unchanged by a rotation, and that is the finding rather than an oversight: the turn that closes the arc's final declared step is still the one that writes the draft before closing it — whichever session that turn happens to be running on.

### 4. Iterate (interactive)

A change the user asks for outside a step is a round on the worktree with no `arc step` call, and after the audit has marked it is nothing more: the doctrine's *Changes asked for outside a step* is the rule.

**Know your build surface.** The general rule is one line: re-run the declared build when the surface you changed needs it to be seen. Which surfaces hot-reload and which need the rebuild is knowledge that belongs to the project's own docs (its `AGENTS.md` or `CLAUDE.md`, typically), not to this skill. On a project whose docs say nothing, re-run the declared build when in doubt, and say that is why.

A follow-up "now do Steps 6-8" is just another `arc-implement` invocation against the same plan and arc.

### 4b. The audit

**This is not yours.** The arc's last step ending rotates it to its audit stage — a fresh session that reads the whole branch cold against the ledger and the brief, verifies the fit, rewrites the draft, and marks the arc. Every arc ends that way. Do nothing about it: end the turn as usual and the wheel seats it.

**Print no `/tugplug:arc-audit` chip.** The audit is the next stage of an arc that is already running, and a chip beside it teaches the user that nothing happens until they type — the belief the wheel exists to retire.

## Guardrails

Everything in the arc doctrine and the project's declared supplement, plus:

- **Honor the selector and the ledger.** Walk exactly the requested steps; resume from the first row that is neither `done` nor `withdrawn`; never rebuild a `done` step or build on an unfinished dependency.
- **The verbs own the bookkeeping, and there is one for every move.** `start`, `done`, `withdraw`, `reset` to park, `reopen --why` to un-finish — never a hand-edited table. The log line each verb writes is what the arc surfaces derive `implementing (i/N)` from and what arms the join, and a hand-edit leaves the two records disagreeing with nothing to notice. A step you decided not to walk has its own verb; recording that decision in the plan's prose instead is what stales the plan's review.
- **When a step verb refuses and no verb answers it, `tugtool arc doctor <name>` is the gesture.** It is the only one that reads all five records — and the base checkout beside them — and says which disagrees. `/arc-bind` writes one of them and answers nothing about the rest.
- **Ask nothing, and say nothing about yourself.** This stage runs under an arc, often unattended, so a dialog stops the arc in front of nobody — the doctrine's *What never gets asked* and *What never gets said* lists at their strictest. The stale plan is said in a sentence; a refused verb is answered by the verb that fits; a long selection is not a fork; and a stage's first words are about the work rather than about having found its arc.
- **Work you can do is yours, whatever the step's wording.** A step that calls for a build, a launch, an arranged surface, or a reading taken off a running instance is carried out by this stage with the tools it has — even when the plan says "hand back to the user". `tugtool arc ask` is for a decision the documents do not settle and no recommendation of yours would, never for labour the session could perform, never for a rule whose purpose answers the case, and never for a machine that cannot run the verdict. Where the project keeps instructions for driving its own app, follow them; where it keeps none, find the way from the code.
- **Speak of no stage after this one.** The join and the audit belong to the audit stage, which is where the shade and its escapes are written down. The ending here is one sentence about the step that closed.
- **Run only under an arc, in a seat that exists.** With no `where` line in the prompt that seated you, or with a worktree that is still not a directory after the one idempotent `tugtool arc create`, say what you found through `tugtool arc ask <name>` and stop — never on a sentence alone.

## When to reach for something else

This skill is a stage, so what to reach for instead is the **door**. `/arc` sharpens the work into a brief and settles its shape: a change whose shape is already clear gets a task list and opens straight at this stage, and work whose decisions want settling first gets the brief alone and a plan devised and read cold before any step is walked. Either way the door hands off by ending its turn, and the wheel paces the walk from there.

A ledger with a great many steps is not a reason to invoke this skill in batches by hand — the wheel already walks it one step per turn, compacting between them and rotating when compaction is not enough, which is exactly what batching was for. A ledger that is genuinely too large is a sign the *work* wanted splitting at the door.
