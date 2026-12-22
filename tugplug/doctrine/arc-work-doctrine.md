# Arc Work Doctrine

*How the model works on an arc's worktree. The rules below hold for every arc, on every project — a plain one walking a task list, a planned one walking a devised plan, an audit that only reads. They are cited, not copied: a working skill states its own flow and reads this file for the discipline, so the discipline has exactly one home, and it ships with the plugin rather than with any one project.*

*A project may add to it. The documents its `[tugtool.arc]` table declares under `doctrine` — which `tugtool arc config` reports — are its supplement: its own test commands, its build and debug recipes, the test shapes it bans. A stage that reads this file reads those after it. A project that declares none works under this file alone, which is the whole doctrine and not a reduced one.*

*The lane has one door, `/arc`, and the routing decision is the door's own. **Every arc runs under the wheel and every arc opens on a brief**; the two kinds differ by **settling time**, and by nothing else. A **plain** arc gets its brief and its **task list** written at the door, so it starts straight at implement. A **planned** arc gets the brief alone, so it devises a plan from it and reads that plan cold before any step is walked. The kind is derived from the documents when the arc opens — a task list beside the brief makes it plain, a brief alone makes it planned — and recorded there, so every reader afterwards consults the record rather than deriving it again. Everything downstream of the ledger is identical in the two.*

***The four stage skills are not doors.** `arc-devise`, `arc-review`, `arc-implement`, and `arc-audit` are internal machinery — stages of an arc, each refusing to run outside one, because the discipline each works under is only safe when something is pacing it. There is no one-stage arc for a typed invocation to land in and none is built. A user may still dig in and invoke one by hand; nothing prevents that, and nothing goes out of its way to support it. However an arc's kind was decided, the discipline below is the same one.*

This document covers **how the work is done**. The arc's state model — what `created`, `working`, `implementing`, `built`, `audited`, `draft-ready`, and `joining` mean and how each is derived or declared — is a separate subject, along with the identity and binding models, and is not repeated here.

## The one and only working root

An arc *is* a git branch plus a worktree. The branch is `tugarc/<name>`; an arc cut under the old `tugdash/` prefix is migrated to it at the top of every arc verb. **The root is made by the machine and verified before the line that names it**: the wheel's dispatch creates the worktree and composes the `where` line from the path the creation returned, so a stage reads its root off that line rather than making one. `tugtool arc create <name> --json` is the same act as a verb — idempotent, returning the worktree's absolute path — and a stage runs it only as the fallback its skill names, when the path on the line is not a directory. Either way, **capture the path.** From that moment it is the only working root:

- Address **every** read, write, edit, and test by absolute path into the worktree. A shell's cwd silently reverts to the base checkout between tool calls; a relative path is a coin flip.
- **Never write to the base checkout's working tree.** Not code, not a scratch file. The base branch is the user's; the only path back is their join gesture. The arc's own `.tug/arcs/<name>/` is not an exception to that rule but the reason there is nothing left to except: it is gitignored, invisible to `git status`, reached only through a verb, and so is not part of the tree the rule protects.
- A stray write to the base root also *blocks* the join — the join preflight requires the base clean where it intersects the arc's files.

An arc's documents live at `<main-repo>/.tug/arcs/<name>/` — `brief.md`, `plan.md`, and `tasks.md` — and the **name** is their address on every verb. `tugtool arc documents <name>` reports all three and says which exist; `--ensure` creates the directory to write into. Every arc has a **brief**; a planned arc grows a `plan.md` at its devise stage, and a plain one carries a `tasks.md` its door wrote. The directory holds whatever else a stage leaves for the sessions after it — the implement stage's `baseline.md` is the one this doctrine names.

They are never tracked and never in the worktree, so nothing transplants them, nothing detects divergence between copies, and nothing has to clean them up. There is no directory to declare, assume, or ask about.

## Starting from a dirty base

An arc is cut from the base *branch tip*, so the worktree always starts clean no matter what the base checkout holds. What it holds is still your problem: uncommitted work left on the base is either invisible divergence for the length of the arc, or the join's `base-dirt` refusal at the end of it.

So `arc create` ends by saying what it left behind — the uncommitted paths, classified, and a warning when the checkout is not on the base branch (creation does not care; the join's preflight does). It is a report, not a veto. Most creates happen over some unrelated dirt, and a create that refused over it would be intolerable. **Read the census; taking nothing is the default and usually the right one.**

When the work on the base *is* the work the arc is for — the "I was half-way through this before I realised it should be an arc" case — `--carry` moves it into the new worktree, uncommitted, and cleans the base. Uncommitted because it is in progress by definition: the arc's first round commits it with intent, rather than a machine writing a message for work it did not do. Content is carried, not index state, so a staged edit arrives unstaged.

`arc discard` is the inverse and needs no flag: it returns the worktree's uncommitted work to the base before teardown. If the base has since acquired its own uncommitted edit to one of those paths, discard refuses and leaves the arc standing — the work stays reachable rather than being destroyed to complete a teardown. Commit or stash the base changes and discard again.

## When the base moves

A join problem should surface the moment it becomes true, not the moment you try to join. An arc cut on Monday and joined on Thursday spent three days quietly diverging from a base nobody was watching, and the whole cost of that divergence arrived at once, at the join, in front of whoever pressed the button. The base-motion engine exists to spend that cost as it is incurred.

**The base moving is a wake, not a schedule.** Each workspace already runs one file watcher, and its git watch already broadcasts when the workspace's HEAD moves; the engine is one more subscriber. Two more wakes cover what a signal cannot: a workspace opening (a HEAD signal is an edge, and an arc that fell behind while Tug was not running would never be signalled about), and a turn ending (the gate below refuses to act mid-turn, and "the base moved during a turn" is the common shape of the problem).

**A replay happens only when all of it is safe.** The gate is four conditions, and every one of them is a refusal to act over somebody's work:

- The arc's worktree is clean. Nothing moves a branch out from under uncommitted changes.
- No join is in flight for that arc.
- No turn holds the arc's worktree. A stage turn the arc sends leases its worktree from before the turn is sent until that turn has opened and ended, and a session bound to the arc whose state cannot be read counts as mid-turn, as does one holding a prompt in its queue that will run as a turn of its own: a worktree is never moved on a guess that nobody is in it.
- No replay for that arc is already running.

When any fails, the arc is left behind and re-examined on the next wake. Deferral is cheap because the mark makes it visible: an arc that stays behind is a lane state, not a silent stall.

The move itself is a compare-and-swap — the worktree re-verified clean, its HEAD re-verified equal to the tip the replay was computed from, then `git reset --keep` from *inside* the worktree, which updates HEAD, the index, and the working tree together and independently refuses over tracked-file dirt. A round committed between the probe and the move makes the swap fail rather than being silently dropped.

**Quiet, never silent.** A clean replay interrupts nobody: no dialog, no toast, no turn. Its record is a `replayed` line in the arc log, the plan ledger's commit cells rewritten to the rounds' new ids, and a settled mark on the arc's lane row. History moved under the arc; saying nothing at all about that would be its own hazard.

**A conflicted replay is never a turn of its own; resolving it is the audit's work.** The engine never resolves file content. A conflict on an arc still being walked is a mark on its lane and nothing more: the arc's audit stage replays it onto the live base before it marks, and resolves what conflicts there as ordinary rounds, with the worktree and the tests in hand. On a finished arc, a base move stales the audit, and the engine keeps the quiet case itself: when only the base moved, it replays the arc, runs `tugtool arc verify`, and on a clean replay and a green fit writes a fresh `audited` mark on the live tips, spending no turn. A conflict, a red or refused fit, or a round landed after the audit sends the arc back to its audit stage on the Wheel, seated on its bound card; an arc nobody holds waits for one. A conflict that turns out to be a real design collision is the audit's to say, and the arc stays unjoinable until it does.

**One re-audit per join.** A join moves the base under every finished sibling at once, and each one re-auditing on its own would spend a re-audit per sibling per join, most of them made stale by the next join before anybody read them. So the finished arcs on one base stand in a line: in their cycle's order where they share a cycle, and otherwise in the order they were first audited. Only the head of the line is replayed and re-audited; the others read "behind <arc>" and wait, at no cost, until the arc ahead joins or ends. The line orders the machine's work and nothing else: the user may join any arc whose live check is clean.

**No server-initiated turn is ever unannounced.** This is the general rule, and it outranks convenience. Journaling an injection makes the turn real to the server and to a later reload, but it puts no row on screen — the transcript's live user row comes from the composer echoing its own submission, and an injection has no composer. So every injected turn carries a system-origin opener alongside it, rendered as a distinct row attributed to the subsystem that spoke. Attributing it to the user instead would be cheaper and would put words in their mouth in their own transcript. A model that begins working with no visible cause is a worse ambush than the one this whole mechanism replaces.

**A replay under a live arc tells the model its context moved.** The engine does not wait for an arc to finish — that would leave an arc behind for hours, which is the ambush again. It replays between turns and follows a clean replay with a short notice naming the new base tip and the files the base brought in. The model's context holds pre-replay file contents, so its next edit could silently revert base changes it never saw; the notice repairs that rather than avoiding it. It asks for nothing, and says so.

**A replay says what it brought in.** `tugtool arc replay` names each commit the base brought in, by sha and subject, and says that checks run before the replay ran on a tree without them and no longer count. A session that replays an arc reads that list, runs its checks again, and tells the user which joins arrived: an audit that reports only the base it remembers has reported on a tree that no longer exists.

**A conflicted replay is resolved through the tool, never around it.** When `tugtool arc replay` meets a conflict it stops in the arc's worktree and names the paths to resolve. Resolve them, then finish with `tugtool arc replay <name> --continue`, which stops again at the next conflict or records the replay like any other; `--abort` puts the arc back where it stood. Never reach for a raw `git rebase`: the tool's record of the replay is what the arc log, the ledger's commit cells and an undo read. Every path the shared resolution cache recalled is named as recalled, at the stop and at the finish. A recalled resolution was made in another arc's context, so check each one before you trust it.

The engine is on by default, because the doctrine *is* the default and an opt-in flag would make the designed behavior the exception. `git config tugarc.autoreplay false` disables automatic motion for a repository where any unattended ref motion is unwelcome; the `tugtool arc replay` verb and the marks keep working. That repository-level key moved with the branch prefix, and the per-branch override beside it reads `branch.tugarc/<name>.tugautoreplay`.

## Verify before every commit

**Warnings are errors.** Treat a compiler warning, a type error, a lint finding, and a failing test the same way: each one stops the round.

The rule is two-sided: **a step's checkpoint runs the commands the plan names for the work that step did; the arc's ending runs what the project's declared surfaces check.** The first side comes to the same shape on every project:

- The type checker or compiler for code that moved.
- The pure-logic tests for the scope that moved — the tests that import what changed, not the project's whole unit suite.
- The project's full suite for a language on the **last step that touched it**, where the project wants one. Not "before the arc ends": the ending has its own job, and re-running this is not it.
- A real-app test where the change is one only the running program can show.

Which commands those are is the project's to say: the plan's checkpoints name them, and the project's doctrine supplement says what its layers are called.

**Never commit red.** If a check fails, fix it and re-run; a round that lands broken makes every later round's verdict meaningless.

**A red inherited from the base is the arc's to fix.** A red the arc meets is fixed in the arc that meets it, as ordinary rounds, with no question, whether or not the base is red too. "Red on the base" says where the defect came from and never whose it is. A probe that shows the file red with the arc's diff reversed, a record that has known it red for weeks, and a verify that offers no way to leave it out each say the arc did not cause the red; none of them says to set it aside, and none is a reason to ask. Read the history to learn what you are fixing, never to decide whether to. The one place a base red is left alone is a step's own checkpoint selection, below, because a step owes a verdict on its own work and not on the base's; at the fit, where the tree the join would land has to go green, it is the arc's like any other red. There is no separate arc for the fix: the arc the user already has is the one that becomes joinable.

**The slow layer runs once per step, after the last edit.** A test that launches the real program, drives a browser, samples frames, or waits on hardware costs a build before it and seconds to minutes per file, and it may queue behind another worktree's run of the same thing. So it is a verdict on the finished step, never the loop you iterate in: iterate on the type checker and the pure-logic tests, then build once and run the step's selection once. Where the project keeps a history of past runs, re-run alone only the files the history says were green before you touched the tree; a file already red at the base, which the step does not claim to fix, leaves the selection and is named in the report instead. Before launching, know the cost: read the last recorded wall time where there is one and say it, and where runs serialize behind a machine-wide gate, check who holds it. Never add an instrument to a slow test and re-run it to read the instrument — put every reading you will need in before the one run, or take the reading from a unit test over recorded data or from the running program. A file running many times past its recorded time is a wedged machine, not a result: stop the run and relaunch, do not let it walk the rest of the selection into the same wall.

**A checkpoint that passed is spent.** It ran against these bytes, inside the step that changed them; running it again at the end proves nothing new and costs minutes. So: **the arc ends when the fit is verified — replay, verify only what the replay moved, report, and stop; never re-run a checkpoint that already passed.** The fit is the one thing the per-step checkpoints genuinely cannot have covered, because until the replay the arc's tree is the sandbox it forked from rather than the tree a join would land. The procedure is the devise skeleton's Integration Checkpoint pattern: `tugtool arc replay <name>`, then the scoped verification **only** on `Replayed`/`Recorded`; `Current` re-runs nothing; `Conflicted` is resolved in the worktree and then verified. What that verification *is* comes from the project, and one verb reads it: `tugtool arc verify <name>` resolves every path the replay moved to a surface declared in the project's own `[[tugtool.arc.surface]]` table and runs what those surfaces declare. A verify decides check by check, and may carry a check on the record on one justification only: it went green at a recorded head inside the reuse limit, under the same command, and no path that moved between that head and this one falls under what the check declares it reads (its own `reads` and `only`, else its surface's `inputs`, else the whole tree). Everything else runs, so doubt always resolves to running, and `--fresh` runs every check anyway. The checks that run start at once, across every surface, and the first red stops the rest, so a verify is red as soon as anything is; a check declared `alone = true` (a GUI test run, or a build another check reads) waits until all the others have ended and runs by itself. A check written with `{moved}` runs over the moved paths that reached it, which is how an end-to-end selection narrows to what a fix moved. A path no surface claims is a **refusal** — it runs no check at all and names the paths, because a table that has fallen behind its tree is a gap to declare rather than to work around. A project that declares no surfaces says so and verifies with the plan's own checkpoint commands over what the replay moved — never an invented one — and says so.

**A fix after the fit is iterated narrowly and verified once.** When the fit goes red, or a later read finds something to fix: reproduce the red with the narrowest command that shows it (the one test file, the type check, the lint, the single end-to-end test), fix, run that same command until it is green, commit the round, and then run one `tugtool arc verify <name>` to record the new head. A red verify names its failing check, and `tugtool test last --call <id> --failures` names that check's reds, end-to-end batches included, so the narrow command is read from the record rather than found by running the batch again. A red verify that names several reds has all of them fixed, each on its own narrow command, before the next verify runs. Verify is the verdict on the fix and never the loop that finds it. **A red the narrow command cannot reproduce is not a finding.** A file red in a batch and green when run alone, with the same bytes, is the machine's contention, not the code's defect: author no round over it, edit no test to harden it, and never run the verify again hoping the batch rolls differently, because the next batch only reddens a different file. Say in the report which file it was and that it was green alone. Where the project's end-to-end runner can confirm a batch red alone before it records the run, that is where the answer belongs, so a contended red never reaches the verify's verdict at all; where it cannot, the narrow run's green is the evidence `arc ask --tried` carries.

**Fix what you touch.** A pre-existing warning, type error, or dead branch in a file you are editing is yours to fix, not to report. Punting it as "pre-existing" leaves the next reader the same trap.

## Test discipline

The kind of test must match the layer, and two kinds are banned outright.

- **Real-program behavior tests** — focus, selection, event ordering, timing, gestures, anything only the running program can show — live wherever the project keeps its real-program harness and run through the recipe the project gives for it. Never hand-roll the pipeline that recipe wraps: the recipe exists because the setup it does is easy to get subtly wrong. Never pipe a test run's output into a filter — the pipeline's exit status becomes the filter's, so a green run reads as a silent failure.
- **Pure-logic tests** — stores, protocol, math, validators, layout trees — are plain unit tests over data, with no simulated environment around them.
- **Banned, do not write and do not re-add:**
  - **Mock-interface assertion tests.** Never hand-roll a core interface to count mock method calls, and do not write per-mutator "pin" tests even against the real engine. The type checker already catches interface drift. Write an integration test in response to a real bug, at the real layer.
  - **Whatever the project's supplement bans.** A project names the test shapes it has decided against — a simulated substrate it deleted, a harness it retired — and those are banned exactly as this list is.
- If a banned shape looks genuinely worth it, **ask first**.

## Law discipline

A project may declare its laws — the documents its `[tugtool.arc]` table lists under `laws`, which `tugtool arc config` reports. Before writing or materially changing code those laws govern, read them, and **name the laws the change touches in the round's commit body** by the labels the documents give them — what each law is, and how the change upholds it. The project's supplement says which code the laws govern; where it does not, the laws themselves do.

Preservation-by-mimicry is not an audit: copying the shape of neighbouring code proves nothing about which invariant it was upholding. Naming the law is the proof.

A project that declares no laws has nothing to name, and the round says nothing about it.

## Rounds

A round is one commit plus one line in the per-project arc log, made by one command:

```bash
tugtool arc commit <name> --message "<conventional commit>" --json <<'EOF'
{"instruction":"<what was asked>","summary":"<what landed + how verified>"}
EOF
```

Git records the diff; the log records the instruction git cannot see. `tugtool arc show <name>` reads the rounds back — both halves at once.

**Never commit to the base branch.** Every commit goes through `tugtool arc commit` onto the arc worktree.

## Step work runs to completion

**Once step work has commenced, the arc finishes it.** The value passed to `--through` is the selection's declared end, and an arc that has declared one does not stop before it: not to report a round, not to describe the next step, not to ask whether to keep going, not because a commit landed and a commit looked like a natural place to hand back. It stops at exactly two points — the step it declared it would run through, or a blocker it names and cannot resolve — and nothing else. A round's commit is a checkpoint inside the arc, never its end. A turn that ends with a step reading `in progress` and no named blocker is a defect: every arc face reads a live mark that nobody is working, the join cannot arm, and the user is left to discover that the arc needs prodding. Arcs do not need prodding.

**Questions belong to the door, not the steps.** The clarifying question has one home: the invoking conversation, before the arc opens — while `/arc` sharpens an idea into a brief, and settles whether the work earns a plan or a task list. Even there it is narrow, raised only when the door is genuinely at its wits' end on a decision the code cannot answer, and it is bounded by the [never-ask list](#what-never-gets-asked). Once the hand-off happens, that door is closed: a question that arrives mid-step is answered by reading the code, by the conventional default, or by the documents the stage was handed, and the arc keeps going.

**No stage raises a dialog**, and all four say so in their tools rather than only in their prose. The refused ledger edit used to be one exception, on the grounds that a wrong guess there corrupts the durable record — and that reasoning was right about the hazard and wrong about the answer. The hand-edit the dialog offered was itself the corruption; what closes the hazard is a verb for every move (`step reset` to park, `step reopen --why` to un-finish) and `arc doctor` to name which record disagrees. A stage with the right verbs has nothing left to ask.

**Devise and review were the other exception, and they are not one any more.** The argument for keeping them was that their product *is* a settled document, so a `[Q##]` nobody asked is worth less than an arc that paused. The premise was right and the mechanism was wrong: an `{{tool:ask-user}}` inside a stage is an arc that has stopped **without saying so**. Nothing is written to the arc log, no receipt reaches the card, `tugtool arc record` still reads mid-stage, and the question itself is lost the moment the wheel rotates the card — which it may do while the dialog is open, because a dialog is not a turn and the wheel does not know it is there. A pause the record cannot see is exactly the silent early return no stage may make, one layer up.

**So a stage that needs a decision stops, and says what it wanted.** `tugtool arc ask <name> "<question>"` is `arc stop`'s twin: the same resolution, the same hand-back, the same receipt path, under its own reason — `needs a decision` — with the question written as the arc's last `arc-note` so the record carries it and the receipt draws it as a dialog, titled with the question. The user answers on the receipt — a choice, a typed reply, or Keep Stopped — and the answer is written to the arc's record and handed to the resumed stage in its prompt; `tugtool arc answer <name> "<answer>"` is the same act from a terminal. An arc that paused is now an arc that *stopped*, which is the only kind of pause this system can tell you about.

**Pass the answers whenever the question has a closed set of them.** `tugtool arc ask <name> "<question>" --choice "<one>" --choice "<another>"` names each answer, in order, and each becomes a button whose press is the answer and the resume in one gesture. A question with no closed set takes no `--choice`, and the receipt offers a reply field and a plain Resume. Never ask for approval to continue through declared steps — "Approve steps 3 to 5?" is the question the selection already answered, and a stage that asks it has stopped over nothing, choices or not.

**An ask carries the whole decision, never a guess dressed as a fact.** Beside each `--choice`, say what happens if it is picked with a `--does "<what happens>"` in the same order (`""` for one you leave undescribed); mark the one you would take with `--recommend "<label>"`; and keep what you checked apart from what you believe, with `--found "<a fact you verified>"` and `--guess "<what you believe and did not verify>"`, each repeatable. All of it is written to the arc's record and drawn on the receipt beside the question, with `--tried`, so the user chooses between stated outcomes on sorted evidence. A recommendation you can write is still a default you take rather than ask about; `--recommend` is for the question that is genuinely the user's, where saying which way you lean is part of an honest ask.

**An ask over a red says what was tried.** While the arc's last verify at its head is red, `arc ask` is refused unless it carries `--tried "<what was attempted>"`, and the refusal quotes the never-ask line on reds. The flag is required and never judged: its work is to stop the stage at the moment it would ask and make it say what it tried, and the attempt rides the question to the user. The verb finds the arc's bound seat itself when the shell's session is not it, so a stage never passes `--session`.

The bar for reaching for it is the never-ask list, unchanged and now uniform: design questions only, never process ones, and nothing with a conventional default. A stage stopping over a question it could have answered from the code costs a person a round trip; the answer to that is a better-judged stage, not a dialog.

**A step boundary is a turn boundary.** Under an arc — which is now every walk, through the door — the implement stage closes one step per turn and ends it. Not because a longer turn would do worse work, but because the wheel can only act between turns: every act it takes on the seated session — a compaction above `implement_compact_tokens`, and the rotation that follows one the compaction could not bring back under it — is sent at a turn's end, since a prompt sent into an open turn would queue behind a model still working. The wheel reads the boundary and prompts the same session with the next range, so the arc still runs to its declared end; the turn is only the unit it paces the walk in. Declare `--through` with the selection's last step throughout — it never shrinks to the step being walked, because that value is what arms the join.

**A step may also end a turn early, to be compacted — the yield.** A step boundary is still a turn boundary; a yield is the one other turn end the implement stage makes, and it ends the turn *inside* a step. When the stage's context reaches the project's `implement_yield_share` of its window (0.60 unless declared), every tool call from then on carries one line saying so. The stage finishes the round it is in — so the tree holds only committed bytes, never a half-made edit — and commits it with a `yield:` message: `tugtool arc commit <name> --message "yield: <the round just landed>; files: <the files it touched>; next: <the next task inside this step>"`. That one call commits whatever is dirty and writes the hand-off into the arc record either way. Then it ends the turn with the step still open; it does not close the step, and it does not start the next. The wheel compacts the session and asks it to resume the step from the hand-off — or, if the compaction could not bring the window back under the line, rotates a fresh session over the open step, and the hand-off is what that session starts from. A yield is not a quiet turn. Behind it the harness's own autocompact stands at `implement_backstop_share` (0.85) as the backstop for a step that runs away between readings; that compaction writes no hand-off, which is the reason to yield first.

**With no arc in the environment there is no wheel, and nothing will prompt the next step** — so the stage does not start. Ending a turn at a step boundary with nothing to read it is not pacing but abandonment: the ledger reads `in progress`, the arc sits, and the user finds it stopped. And walking the whole range in one turn instead is the discipline the retrenchment exists to retire — it is what produced a 660k-token unsupervised turn with no compaction available to it and no cold reader at any point. Neither answer is available, which is why `arc-implement` refuses outside an arc rather than choosing between them.

**A turn that ends closing no step is counted** — unless it ended on a yield, which is a turn end the arc asked for. Two of them and the arc stops with a receipt reading `implement idle`, naming the resume. It is a hand-back with a sentence rather than a further re-prompt: a stage that has twice declined to close a step is not asked a third time.

**The count is over turns the stage was *asked* for.** A backgrounded command completing re-invokes the model in a wake turn, and a wake is not a new ask — a stage whose only visible life is six background completions has answered nothing and has also declined nothing. And the horizon spends one re-ask before it stops: the first quiet asked turn is answered by the wheel naming the open step back to the stage, so a stage that ended a turn on a question or a snag is answered in one turn, and only a stage that declines a second *ask* is handed back. Before both of those the second count had no legitimate path to it at all, and the one thing that reliably reached it was background work.

**And a step's background jobs do not outlive the step**, which is the same rule read from the wheel's side. The step-done line is the stage's own declaration that the step's work is over, so the supervisor ends the session's open jobs at that line: the busy latch that keeps an arc from being judged finished while a test sweep is still deciding protects the window *inside* a step, and nothing beyond it. Before this a job launched in a step and left running held the session busy until the reaper's thirty-minute horizon, and the wheel — correctly refusing to judge a busy session — waited there rather than prompting the next step, so the arc read as stalled long before it read as moving.

**And a turn that never ends is answered by the clock.** That is the clock's one job, and the only shape that needs it: a hung turn never goes idle, so every arm the arc decides on an edge is unreachable for it. An *idle* session is never the clock's — it has an edge, the horizon answers it in one turn, and letting a stopwatch answer it too meant a stage that ended one quiet turn was told half an hour later, in a sentence about silence, what a re-ask settles immediately. The deadline is `[tugtool.arc].arc_stall_secs`, half an hour by default, `0` to turn it off, restarted by every turn that ends, every step that closes, every act the wheel itself takes, and the seated session's context growing. That last one is what lets it be short: a turn doing real work reports usage as it goes, so a slow turn keeps the clock reset and a hung one does not. When it runs out the arc stops with a receipt reading `stalled`, naming the resume, through the same hand-back every other stop goes through. It is the last resort under every other arm rather than a pacing device: a turn running a full test sweep is working, and the context it fills is how the clock knows.

## Stop before the join

Do not merge, and do not run the join on the user's behalf. That is the whole of what "stop" means here; the rest of the ending is one obligation and two offers.

**The build is an offer.** A change with a face is worth bringing up from the worktree so the user can look at it before the join; a refactor, a doctrine edit, or a Rust fix its own checkpoint already covered is not, and a debug instance nobody opens is cost with no reader. Offer it, do not assume it.

What to run is the project's to say: the `build` command declared in `[tugtool.arc]`, which `tugtool arc config` reports. A project that declares none offers none — say so, and say the work is inspectable at the worktree.

Before stopping, leave the **join draft** behind: write the squash message with `tugtool draft set --owner arc:<name> --message "…"`. The join gesture lands that message; it does not compose one. An arc that arrives at the join draftless stops there, which is a stall you caused one step earlier.

Write it knowing exactly what it becomes: **a join lands one commit on the base, and the draft is its message**. Not one commit per round, not the rounds replayed — one, regardless of how many rounds the arc took. The draft is therefore the *only* durable prose the base will carry about this arc, and the round commits it might have leaned on to fill in what it left out will not be there.

**So the draft is a commit message, held to the same standard as every other commit the base carries.** An imperative subject in the repository's recent-commit style, then a body describing the change the base is about to receive — what it does, and the argument the work rests on — written for a reader who never saw the arc. Never a narration of the arc: no round-by-round digest, no step numbers, no "it did X and then Y", and no archaeology about defects found and fixed along the way. The round count is the receipt's fact rather than the message's: the join receipt shows it, the `Tug-Arc:` trailer names the branch and base, and the arc branch's own log holds the rounds until the join sweeps it. State the argument the work actually rests on and do not append an inferred benefit to make the change sound worthier. The subject is **bare** — no `tugarc(<name>): ` prefix, because the join wears the scope itself. Every line runs unbroken to its end (**no hard wrapping**), and no AI or agent attribution, ever.

Read the base's recent joins before writing one — `git log` shows them. A good one says what the project can now do, which boundary was held, and how it was proven, with no round list and nothing that requires having watched the arc.

**The arc arms itself, and `tugtool arc mark <name> built` is telemetry.** What arms it is the arc reaching the step its selection declared it would run through — nothing has to remember to say so, which is the point: an endgame that depended on a chore was an endgame that went dark the first time an arc ended early. The mark stamps the word `built` on the arc's faces in place of the derived `ready`, which is worth doing when you did build and changes nothing when you skip it.

Once the audit marks, the arc is **ready**, and it offers the moment it is: the Changes shade reveals itself on the bound session in the first quiet moment, showing the arc's row, what the join would land, and where those words came from. A stage's report therefore does not end in a `/arc-join <name>` chip and should not read as though nothing will happen until the user types one. Say what was built and stop; the arc will speak for itself.

## Readiness is the audit's, and the join is a squash

**An arc is ready only while its audit still describes it.** The `audited` mark records the arc head and the base tip the audit stood on, and it vouches only for a tree that was checked: `tugtool arc mark <name> audited` refuses unless the live base tip is an ancestor of the arc's head, and says to replay and check again. That holds whether or not the project declares surfaces to verify, so no mark can stamp readiness onto a base nobody tested. Either the head or the base moving makes the audit stale and takes the offer down: a new round is work the audit never read, and a moved base is a tree it never verified. Nothing has to be declared by hand for that to happen.

**A stale audit is answered on the Wheel, never in the shade.** When only the base moved, the base-motion engine keeps the quiet case itself: it replays the arc, verifies the fit, and on a clean replay and a green fit writes a fresh `audited` mark on the live tips, spending no turn. Anything else — a conflict, a red or refused fit, a round landed after the audit — sends the arc back to its audit stage, seated on its bound card; an arc nobody holds waits for a card, and a session binding to it is what seats the re-audit.

**So the join resolves nothing.** A ready arc's fit was verified against exactly the base it lands on, so the join is a squash and a land, under the base's lock, and it runs no build and no tests. Joinability is still read live rather than trusted: the join is offered only while a merge of the arc's head onto the live base tip is clean, and the press checks again before it writes anything. A join that lands no commit is a refusal, named as one with the paths that conflict, and never reads as joined. A conflict is never the join's to work: it is the audit's, resolved in the arc's worktree — `tugtool arc replay <name>`, resolve what it stops on, `--continue`, verify.

**A join archives the arc's documents; it does not delete them.** The brief, the plan or task list, and the sketch are copied into the arc archive beside the arc log, and only then is `.tug/arcs/<name>/` cleared. The squash commit says what changed; the brief says what was decided and why, and that is worth keeping. `tugtool arc show <name>` reads a joined or discarded arc back from the archive, and `--document <kind>` prints one of its documents. An undo of the join puts the documents back, and never over a directory that has been written since. `tugtool arc delete-documents <name>` archives the same way before it removes anything.

**A conflict met at the audit may already be answered.** Live arcs on one base are probed against each other on every round, and a crossing that conflicts is settled into the shared rerere cache while both sides are a round old. Every replay — the engine's and `tugtool arc replay` — recalls from that cache: a conflicting round the cache knows is rebuilt from it, and when the conflict grew over several rounds and only the whole of it was ever taught, the rest of the arc is recalled as one change. The arc log names each path recalled, and so does the replay's own output. What the cache does not know stops the replay, and that is the audit's to resolve.

Two rules the machine holds itself to, worth knowing when an arc behaves in a way that looks like nothing happening:

- **One arc, one worker.** A join and a base fold each take the arc before they touch anything, and a second is refused by name. Admission, never a queue: the refused press is told what holds it.
- **A failure fact is always terminal.** Nothing durable describes an activity nobody is performing: an arc that dies writes its outcome rather than leaving itself running, so a face that says an arc is live means one is.

**The join speaks in the room where the work is, and that room stands.**
The decision surface is the Changes shade: the card reveals it in the
first quiet moment — no turn running, no landing up, no half-typed prompt — and
until one arrives the Changes segment wears an accent dot so the offer is quiet
rather than silent. The reveal is a glance and nothing more: it enters no mode
and touches no composer, so entering the landing mode and pressing the ⬆ stay
the user's own gestures. The fronted arc's fold says what the join would land
and where those words came from, live: a draft written while the offer stands
repaints it in place.

The shade replaced a dialog, and the reason is worth carrying: **a transient
surface has no reopen gesture**, so every dismissible one needs a durable record
of the dismissal and a policy for when that record expires — machinery that once
locked a real arc out of its own join until somebody ran `git config
--unset-all` by hand. Closing a standing room costs nothing, because the row is
still in it. So closing the shade is the whole of "not yet", and new work on the
arc summons it again.

While the join runs, its beats narrate in the register the shade and the
composer already share. The durable record is the receipt row the landing leaves
in the transcript.

## Changes asked for outside a step

**A change the user asks for on an arc's card is a round on that arc.** The user tests the work and types what is wrong into the card that ran it, during a step, between steps, or after the arc has finished; each ordinary message on a bound card carries a `tug:arc` block naming the arc and its worktree, so the address survives a compaction. Make the change on the worktree by absolute path, run the checkpoint the change calls for, commit it as a round with `tugtool arc commit <name>`, and say what changed in a sentence. Call no `arc step`: a fix round is not a ledger step, and moving a row for one is the hand-edit the verbs exist to prevent. A question typed on the card is answered as a question, and the block is never a reason to start work.

**After the audit has marked, do nothing about the audit, the draft or the join.** The round moves the arc's head past the head the mark stood on, so the mark goes stale by itself and the join offer comes down; the wheel seats the re-audit on the bound card, which reads the new round cold, rewrites the draft and marks again, and the offer comes back. Running the audit's checks, rewriting the draft, or marking the arc from the session that made the change is the author judging its own work, which is what the cold read is there to prevent. Landing stays the user's act, and one join lands every round.

## What never gets asked

A skill in this lane may raise a dialog at a real decision point — an unsettleable design question, a judgment call with no technically correct answer, a stale plan, a refused ledger edit, a disposition the user owns. That licence is narrow, and it comes with a boundary, because an arc that asks about everything is worse than one that asks about nothing: it trains the user to click through the dialog that mattered.

- Never ask to commit a round.
- Never ask before running a checkpoint.
- Never ask permission to write the join draft.
- Never ask "should I continue?" between ordinary steps — and never end the turn between them as a silent way of asking it. Once step work has commenced, the arc finishes its declared selection.
- Never ask a clarifying question once step work has commenced. Clarification is a plan-time and task-list-time act; a mid-step unknown is answered by the code, the conventional default, or the design already in the session.
- Never ask anything with a conventional default.
- Never ask which route or which shape the work takes when the invocation, or a design the session already holds, has settled it.
- Never ask the user to choose between readings of the codebase. Read the code; the answer is a decision in the plan.
- Never hand the user work the session can do itself. A step that calls for a build, a launch, an arranged surface, or a reading taken off a running instance is the stage's own work, done with the tools it has. A plan step that says "hand back to the user" for such a reading is a step to carry out, not a stop.
- Never ask a question you can answer with a recommendation. The option you would write *my recommendation* beside is the default: take it, record it in the brief, build it, and say so in the turn. The user overrules on the transcript if they disagree; an arc stopped to have them pick the option already picked has cost a round trip for nothing.
- Never ask whether to fix a red the step surfaced. A failing test has three endings and fixing the code is the default one; "within reach" means the arc, not the step in hand, so a defect whose fix the brief assigns to a later step is fixed there, with the assertion landed beside it and the brief told that turn. The user's question is only ever which of the other two endings, and only when no fix exists. A red inherited from the base is no exception: it is fixed in the arc that meets it, as ordinary rounds, because "red on the base" says where the defect came from and never whose it is.
- Never stop on a rule the brief wrote for a case it did not foresee. A rule carries the reason it was written, and when its letter and its purpose part ways on a case the brief never pictured, the purpose decides: do what the rule was for, write the resolution into the brief that turn, and keep going. `arc ask` is for a purpose that is itself in doubt.
- Never stop on a machine state. A verdict run that fails because the machine cannot run it — a harness window occluded so no frames sample, a wedged app, a gate held elsewhere — is a fact to say in the turn's prose with what clears it, not a decision to record. Reverse the working diff and run one short red file to prove it is the machine, say so, leave the step open, and end the turn.

Join's other stops — a conflict, a missing draft, a named blocker — stay stops. They are correct refusals with one right answer, not unasked questions.

## What never gets said

A stage's first words are about the work. The wheel already handed it the `where` line — the place it works in, the seat the arc is bound to, the stage it is, the step in hand — and ran the five-record comparison against those records immediately before sending it, so a stage that opens by confirming any of it is reporting a fact it was given, spent on a reader who cannot act on it and did not ask.

These three sentences are the banned shape, verbatim, and everything cut from the same cloth with them:

- *"I'll start by confirming the arc that runs me."*
- *"Bound cleanly, no issues."*
- *"The arc record exists and the doctor's only complaint is the missing plan."*

The rule generalises past the wording: **a stage does not report that it found its arc, its worktree, its binding, or its ledger.** Nor that it read the plan, nor that it is about to begin. None of those is a result; each is the stage narrating its own setup, and the setup is the runner's work rather than the stage's. What the stage says is what it built, what it found, what it changed, and — where the discipline calls for it — what it could not settle.

A record that genuinely disagrees is a different matter, and it is not this stage's to announce either: the runner catches it at the dispatch and stops the arc with the doctor's own sentence, so a disagreement arrives as a receipt on the card rather than as a paragraph in a stage's opening.

## The record of where the work came from

An arc's directory holds one **record** beside its documents: `sketch.md`. It is written **for the user**. The app shows it as the sketch the arc's cycle comes from, a lettered seal on the cycle's map and a row that opens to it whole, and it, the brief and the arc tell one story, each more specific than the one before it:

| Part | What it says | Where it comes from |
|---|---|---|
| Sketch | what is wanted and what it is for, then the shape the work will take: its parts | `sketch.md` |
| Brief | the decisions, and the findings they rest on | the brief |
| Arc | the steps, and where the work is among them | the arc's ledger |

The record says its own level and nothing of the next. A sketch that argues a decision has written the brief.

**It is in the user's words.** The reader is the person whose project this is, looking at it weeks later. They did not write the code and do not have the conversation in front of them, and every word has to be one they understand. So the record carries:

- no file path, no code identifier, no command, and nothing in backticks;
- no `[B01]`-style label and no stage or step number;
- no mention of the prompt, the model, the session, the conversation or the brief;
- no instruction that was given to the model: what to read, how to behave, where to write.

Things are named by what they do for the person using them, in the product's own words where the user used them.

**It opens with the want.** The first paragraph is one or two plain sentences, at most 40 words together: what is wanted and what it is for. It is never the prompt copied out. A prompt is addressed to the model and carries its instructions; the want is what the prompt was *for*, said so that someone who never saw it understands the point of the work. The idea a session starts from is still the first word of the ladder; it is this paragraph, not a record of its own.

**Then it gives the shape.** One sentence that says the approach, then three to six bullets. Each bullet names one part of the work and says what it does, in at most 15 words. A part is something the user will see or use, or one choice that shapes everything else. The sketch gives no reasons and weighs no alternatives; those are the brief's.

One, for a drawing app gaining styles and still images:

```markdown
# Sketch

Let a drawing take on a chosen look, and let any moment of it be saved as a picture.

A look is a file the drawing points at, and a picture is one moment of the drawing, saved.

- A menu chooses the look, and the drawing redraws in it at once
- An editor changes colours, shadows, timing and typeface, and saves the result as a new look
- A drawing with no motion is a still, and shows no timeline
- Any moment can be given a name and returned to
- A picture is saved at a chosen size, with or without its background

Source: session 0f3c1e5a-9b27-4c1d-8e36-5a7f2d4b6c90, turns 1–4
```

The record is that shape exactly: the fixed heading, the want, the approach and its bullets, and a last `Source:` line. The uuid is the full one, which is the one spelling that cannot be ambiguous; the turn numbers are the ones `tugtool session show <uuid>` prints. `tugtool arc documents <name> --json` names its path and says whether it exists (`sketch`, `sketch_exists`). It is a record, not a document: no stage runs on it, and it neither opens an arc nor decides its kind. The door writes it at the hand-off.

**The record is kept, and every version of it.** Each time it is written, the writer runs `tugtool sketch record <name>`. The first run gives the sketch an id of its own, eight hex characters that belong to the sketch rather than to the arc, and every run after keeps the text as a new version when it changed. `tugtool sketch show <id>` reads the latest version back, `--version <n>` an earlier one and `--versions` the list, from any project on the machine and long after the arc has joined. The id lives outside the file: the record gains no id line and no header, and its shape stays the one above.

**Where a sketch stands on its cycle is the record's to say.** A cycle gives each sketch a letter, and every sketch after a cycle's first follows an earlier one, which makes it more of the same want. No stage chooses a sketch's letter or the sketch it follows: the verb that places it does both. A sketch becomes a want of its own only when the user confirms a proposal for it, on the cycle's surface. A model's part ends at proposing, with its reason in one sentence, where a verb takes a proposal, and no verb confirms one.

**Read it back before leaving it.** The record passes when a stranger to the project could say, from the opening paragraph alone, what the work is for, and from the rest alone, what its parts are; when no sentence of the one repeats in the other; and when nothing on the list above is in it. A record that fails is rewritten, not trimmed.

**Every stage after the door keeps it current.** When a stage starts, it reads it. Where the record's source session has turns after the ones its `Source:` line names (the header of `tugtool session show <uuid>` gives the turn count, and `--turn` or `--last` reads them), it reads those turns, and if they changed what is wanted or the shape of the work, it rewrites the record and its `Source:` line, then runs `tugtool sketch record <name>` so the rewrite is kept as a version. A record that is not in the shape above, such as a want that is a prompt copied out or a sketch that is a paragraph, is rewritten in that shape from its source session. A stage that finds an `idea.md` beside it, from before the want moved into the sketch, folds that want into the top of `sketch.md` in the shape above and deletes `idea.md`. Otherwise it leaves the record exactly as it is. Nothing watches the transcript between stages; this read is the whole of keeping the record current.

**A record is never invented, with one exception.** A source that cannot be found, such as a brief written by hand, or a session `tugtool session find` reports `absent`, means no record is written from a session, and an existing record is left as it was. The exception is a brief handed to the door that is on no cycle: every entry on a cycle comes from a sketch, and the record refuses an entry that names none, so the door writes that brief's sketch from the brief itself, in the ordinary shape and the user's words, with a `Source:` line naming the brief. This reverses the old rule for that one case, deliberately: a cycle whose first entry came from nowhere is a broken chain, and a sketch that says only what its brief says is the lesser loss. A brief already on a cycle needs no sketch of its own, and no stage after the door ever composes one from a brief. A session that wrote the brief from one prompt, with no back and forth, is still the source: the want is what that prompt was for and the shape is the one that session settled on, and the record never says that there was no conversation. The record is untracked like every arc document, so a rewrite is no round and commits nothing; its versions are kept beside the arc log, outside the project.

## No plan numbers in durable artifacts

Never write step identifiers — "Step 4.5", "4i", "plan step X" — into code, comments, docstrings, test names, or commit messages. Describe the behavior or the reason directly.

A plan document carries step numbers because it *is* the bookkeeping; so does the arc log's `instruction` field, for the same reason. Nothing that outlives the arc does.

## Retiring something: the design goes, the spelling stays

A retired **design** is deleted whole — the text and the apparatus behind it, its tests, its fixtures, its registry lines and its roster entries — never marked "superseded by"; a retired **spelling** is kept as an alias, because a name a user can still type that lands nowhere is worse than a rename. Tell the two apart by asking whether anything is left that a user could still type: if there is, it needs somewhere to land; if there is not, there is nothing to keep.

## No sub-agents

The worker is the seated session. Do the work in-thread; spawn no sub-agents. The point of the agentless model is that the user stays in a tight feedback loop with one thread that holds the context, rather than reviewing the output of a swarm that does not.

**Rotation is not a violation of that; it is how the intent is served under the wheel.** A swarm is many threads working at once, none of them the one the user is reading, each handing back a summary nobody can check. An arc is the opposite shape: exactly one session works at a time, on the card the user is watching, in the transcript they are already reading — one scroll, with labelled dividers where the sessions change. What a rotation buys is a *cold reader*, which a single thread cannot be about its own work: the session that wrote the code knows what it meant, so it sees what it meant. The review stage reading a plan cold and the audit stage reading the diff cold are the two places that matters, and both are one thread at a time.

So the rule is about *concurrency and delegation*, not about session count. Never `{{tool:start-subagent}}`. Never a stage that reviews its own product. The wheel's rotations are neither.
