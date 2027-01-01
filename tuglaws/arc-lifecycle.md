# The arc lifecycle

*What an arc **is**, what its states mean, and what a binding is. The companion file [arc-work-doctrine.md](../tugplug/doctrine/arc-work-doctrine.md), which ships in the plugin, covers the other half — how **the model** behaves once it is working on one. Two audiences, two files: a person asking "why does this arc read as unbound" and a model asking "may I write here" are not asking the same question.*

## What an arc is

An arc is four things and no more:

1. **A git branch**, `tugarc/<name>`.
2. **A worktree**, conventionally `.tug/worktrees/<name>` under the main repository root.
3. **Branch config** — `branch.tugarc/<name>.{tugbase,description,laidby,tugid}`. Each key is spelled in exactly one place (`base_config_key`, `description_config_key`, `laid_by_config_key`, `tugid_config_key` in `tugarc-core/src/ops/identity.rs`); they hang off the **raw** arc name, not the sanitized spelling worktree directories use.
4. **An arc log**, the append-only record of rounds and declarations.

The first three spellings — the branch prefix, its four config keys, and the log's file name — are **durable state rather than prose**, so they moved under the arc rename as *migrations* rather than as edits. The prefix and its keys go `tugdash/` → `tugarc/` at the top of every arc verb, one-shot and idempotent, leaving an orphaned `tugdash/<name>` alone by name when `tugarc/<name>` already exists; `dash-log.md` is renamed to `arc-log.md` on first read by the one path resolver every reader and the log watcher call. Both old spellings are read for life.

There is no arc database. Every fact any surface renders about an arc is read from one of those four on demand, which is why `tugtool arc list` and the Changes card cannot disagree: both call `arc_detail_entries_in` (`tugarc-core/src/ops/show.rs`), which is the one composition.

**An arc's front half has none of those four, and a surface that lists arcs must list it anyway.** Between the `/arc` door and the worktree the implement stage takes, an arc is a directory of documents under `.tug/arcs/<name>/` and nothing more — no branch, so no config and no log — which is where every plain arc begins and where a brief awaiting a plan sits. The Arcs card has always drawn those as rows; `tugtool arc list` reported only the branched half, and a name on screen with no answer from the CLI reads as two surfaces out of sync when it is one surface reporting a subset nothing declared. So `list` enumerates **both populations** in one call, told apart by `status`: `active` for a branch, `paperwork` for documents only, the latter carrying its `documents` and no base, worktree, or rounds. Membership is one rule on both sides — an arc-named directory holding at least one document, with no `tugarc/<name>` branch — and the branch clause is load-bearing: adoption leaves the base copy of the documents exactly where it was, so an arc mid-implement has a directory for its whole life and would otherwise be listed twice.

**Every arc op resolves the main repository root first.** `main_repo_root` normalizes whatever root it was asked from, because an arc's branch and worktree live in the *main* repository whichever checkout the question came from — and a card's project directory may itself be a linked worktree (`just app-debug` produces exactly that). A path handed outward is therefore **absolute**, resolved where the main root is known ([D138]); nothing downstream composes one, because nothing downstream can.

## Identity

The owner key is `tugarc/<name>#<tugid>` (`dash_owner_key`). It is **opaque** — never a git ref, never displayed. Draft rows, session-binding rows, and the deck's `(workspace_key, owner_kind, owner_id)` draft-overlay key are all this same string, so entry, row, and overlay agree by construction.

What the key buys is that two incarnations of a reused name are distinct: discard `fix-join` and create it again and the second one is a different arc, so the first one's draft cannot surface under it.

- Anything that needs a **ref** reads the `branch` field. Never the owner key.
- Anything that needs a **name** for a human reads `display_name`.
- An arc created before ids existed keys under its bare branch ref. `legacy_owner_key` strips a key to that form, and `tugtool draft` reads through it and supersedes — the first resolution through the legacy key rewrites the row under the current key, so the population it serves shrinks to zero on its own.
- **Read paths never mint.** `arc_owner_key` returns the bare ref when there is no `tugid`; only write-path verbs (`create`, `commit`, the `/api/arc` bind handler) call `ensure_arc_id`. A read that wrote git config would be a side-effecting read and a multi-process race on every feed recompute.

**The sigil is `^` (U+005E), and a caret is the arc's own shape.** Everywhere an arc is named to a person it wears one, with no opt-out, rendered by the single `TugArcSigil` component every surface composes — `tugtool/juicy-roach^arc-steps`. It was `#` until the collision became untenable: the transcript already numbers messages `#0001` and marks turns `#u12`, and markdown headings are hashes. `◊` replaced it and lasted a day; the lozenge measured well and read badly, which is the whole argument against picking a glyph on metrics. The caret is ASCII, present in every bundled face, unclaimed by any other Tug grammar — and it draws the departure and return the word names, which is why it reads as the arc's mark rather than as a glyph somebody settled for. The `#` inside the **owner key** is a different `#` and does not move: that grammar is opaque and never displayed.

## The stages, and derive vs declare

`derive_stage(rounds, worktree_dirty, has_draft, joining, declared, join_ready, audit_stale)` returns one of nine words, in this precedence:

| Stage | When | Kind |
|---|---|---|
| `joining` | an incomplete join op — an interrupted teardown | derived |
| `built` | `arc mark built` is the latest declaration | declared |
| `audit-stale` | `arc mark audited` is the latest, and the head or the base it was made against has moved | declared, read against git |
| `audited` | `arc mark audited` is the latest, and its pair still stands | declared |
| `ready` | `join_ready` derives the arc joinable without a standing mark — a finished run, or a plan-less arc with a round | derived |
| `implementing` | an `arc step` declaration is the latest | declared |
| `draft-ready` | a maintained join draft exists | derived |
| `working` | rounds past base, or a dirty worktree | derived |
| `created` | none of the above | derived |

`joining` outranks everything, including a declaration, because an interrupted teardown is the one state that actively needs a person. The word is the wire's and a display's; code that decides on the stage matches `ArcStageWord`, the same answer as a value, so a renamed word cannot turn a comparison silently false.

**`audit-stale` waits in one of three states, and each names its card and its door.** The re-audit is running (`re-auditing on <callsign>`); a card holds the arc and the re-audit is about to be seated on it (`the re-audit starts on <callsign>, or press Re-audit`); or nobody holds it, and it waits for a card (`waiting for a card: bind one, or tugtool arc run <name>`). The callsign rides the arc's feed entry as `bound_callsign`. A stale audit whose base alone moved under a finished arc is answered by the engine without a turn — a replay, a verify, and a fresh mark noted `by: engine` — and while that re-audit runs the arc reads `re-auditing it on <base> <sha>`, naming the arc whose join moved the base when the tip carries one and the time its horizon falls, instead of a wait on a card; while the engine waits to start it (a busy session, a turn that holds the worktree, a dirty worktree, a join in flight) it reads `the re-audit is <what it waits on>`. A turn the arc runner sent leases the arc's worktree until it has opened and ended, and a bound card whose session the supervisor cannot read counts as busy, so no re-audit moves a worktree under a live turn. After a join, the finished arcs on the base stand in a **join line**, in their cycle's entry order where they share a cycle and by when they were first audited otherwise; only the head re-audits, and each arc behind it waits reading `behind <arc>, which re-audits first` until the arc ahead joins or ends, so a run of joins costs one re-audit each rather than one per sibling. The bound card's transcript shows the engine's re-audit as one live block from the base move to its verdict — what moved the base, the phase, a row per surface, the clock and the horizon — rewritten in place at each transition and spending no turn. Its verify runs under a horizon, `restamp_horizon_secs` under `[tugtool.arc]` (thirty minutes unless declared); at the horizon the check is killed and the audit is seated with the reason. One whose head moved, or whose replay was not clean, goes back to its audit stage, and the wheel's opening prompt for that stage carries a `re-audit:` clause naming which side moved, which is the sentence the transcript shows before the stage sizes its triage.

**The rule: anything git can see is derived on every read and never stored; anything it cannot is declared once, in the arc log, by a verb** ([D138]). Rounds and dirt are visible to git, so they are recomputed every time and cannot go stale; an interrupted teardown is not, and is declared on the operation record the same verb already writes. "This build succeeded" and "I am on step 4 of 9" are not visible to git at all, so a verb writes them down. **A stage is never written to a config key** — that would make the derived half stale-able and the declared half duplicated.

### The card's quiet lines are the same rule, one layer up

Every manipulation of the step list draws one line on the card bound to the arc — created, run declared, step started, closed, withdrawn, parked, reopened, `mark`, each round. **That line is a derived view of the arc log, not an act any caller performs.** `tugcast` watches each project's log and paints what it reads (`feeds/arc_notes.rs`), through the same server-authored channel the arc's own receipt uses. Watches, not polls: the log lives under the data dir where no workspace watcher reaches it, so the observer arms one of its own, and a watch that cannot be armed logs loudly rather than falling back to a timer.

The alternative — each verb posting its own announcement — was tried and is wrong twice. A post is a **second fallible write**, which is exactly the shape of Part II's "verbs succeed while achieving nothing": a row that moved and an announcement that did not is a gesture nothing anywhere knows was missed. And a post is an **act a caller performs**, so a caller can omit it — every new call site and every hand-run verb another chance to forget, which is the shape of the incident these lines exist because of.

Deriving inverts both. The announcement is skippable only by not writing the record, at which point the mutation did not happen; and a verb run by hand in a bare terminal draws the line identically, because nothing about the caller is an input. The generalization worth carrying: **a fact that must be seen is derived from the record that must be written, never announced beside it.**

## Stages

The **wheel** drives every arc through a schedule of rotations, carrying it from a plan through review, implement, and audit without anybody clicking between them — and from a brief through a devising stage first, when a brief is all it was handed. A *stage* is a rotation of the card's session — a fresh session seated under the same card, on a chosen model, opening on a composed prompt — and it is **not** one of the nine derived words above. The two senses share a spelling and nothing else: an arc is `implementing` because an `arc step` declaration says so, and it is in its `review` stage because that is the session currently seated.

What a rotation is, what it cannot change, and when it is allowed to happen live in [wheel.md](wheel.md).

**The dispatch makes the seat before it names it.** An implement or audit stage is handed its worktree on the `where` line as a fact, so the dispatch makes the worktree first — through `tugarc_core::ops::create_in`, idempotent on a present branch and worktree — and composes the line from what that call returned, never from a path it only computed. A creation that fails stops the arc as `seat unavailable`, with `create_in`'s own sentence as the note — and so does a creation that would *succeed destructively*: `create_in`'s repair for a branch whose worktree has gone is to delete the branch and cut a fresh one from the base, so a branch carrying rounds with no worktree is refused before the call and the note says how to re-attach the tree by hand. The doctor reads the seat as a record: `arc doctor` raises `seat-missing` when an arc past devise has no branch or worktree, or a worktree on the wrong branch, and `--repair` makes the seat where doing so cannot lose a round. A stage repairs it only as a fallback it says out loud — the idempotent `tugtool arc create <name> --json`, run once when the path on the line is not a directory, and named in the transcript when it was. Devise and review make nothing: they write documents at `.tug/arcs/<name>/`, which is not in the worktree, and the arc has no branch or worktree until its implement stage is seated. So their line names the base checkout, as `where: checkout <abs project path> · …`, where implement and audit read `where: worktree <abs path> · …`.

**The words, once**, and [work-grammar.md](work-grammar.md) is their authority. An **arc** is work that leaves the base on a worktree and comes back through a **join**. It comes in two **kinds**, which differ only in settling time: a **plain** arc runs implement → audit, a **planned** one devise → review → implement → audit. The **wheel** drives every arc through its stages; `tugtool arc run` opens or resumes it, `arc stop` stops it, `arc record` reads its record. "Arc" never names the join: the join has its own word, and it arms, offers, and lands under it.

## Interruptions

**Every interruption to a running arc leaves the arc in a state that is both sayable and resumable, and the user is told which one.** Sayable means the record says what happened in a word the receipt can explain; resumable means there is a gesture that picks the work back up. An arc that quietly stopped advancing is the silent early return [L31] exists to forbid.

Two things hold across every row, so they are said once rather than per row. **The user's resume is the Resume button on the stop's own receipt**, and `tugtool arc run <name>` — the verb the fourth column names, because it is the verb each row's test drives — is the same act for the machine: the record is read, the stop is cleared by naming the stage to pick up in, and the calling card is bound. Either way it lands at the end of the turn that asks for it, because the resume runs from inside the asking session's own turn and rotating on receipt would kill the claude that asked. And **a stop hands the card back on the deck's own model** — the last selector the user picked, never the one the last stage ran on — through the one path every stopper shares.

**And the wheel judges a stage only at a *settled* idle edge.** Idleness is a claim about an instant, and every row below spends one on something irreversible — a rotation, a prompt, a stop. A turn ending and the wake that answers it are milliseconds apart and the session is genuinely idle in between, so an idle reading is worth nothing until it is *still* idle `[tugtool.arc].idle_settle_secs` later, with no turn, no wake, and no job opening in the window. **And a turn the harness opened is never a turn the stage was asked**: a backgrounded command completing re-invokes the model in a wake turn, and a wake is not an answer. An arc was stopped as `implement idle` six wakes into work that was going fine, because one count served both questions and one idle instant was spent as though it were a state. **A step boundary held open by a background job is the one exception**, and it is bounded: a boundary is a place the wheel may prompt, so a boundary it cannot read idle is prompted past once `[tugtool.arc].boundary_horizon_secs` has run rather than waited on forever. Mid-turn is untouched — there the wheel may only wait or stop.

| Interruption | What the arc does | What the user sees | How the work resumes |
|---|---|---|---|
| Cancel during **devise** | stops as `card taken`; the half-written plan is never judged on `lint` | `arc stopped · <arc> · in devise — you took the card back` | `tugtool arc run <name>` re-rotates devise — `a_cancelled_devise_or_review_turn_stops_the_arc_as_card_taken` |
| Cancel during **review** | stops as `card taken`; the cancelled round does not burn against the review cap | `arc stopped · <arc> · in review — you took the card back` | `tugtool arc run <name>` re-rotates review — `a_cancelled_devise_or_review_turn_stops_the_arc_as_card_taken` |
| Cancel during **audit** | stops as `card taken`; the mark is the stage's product and a cancelled turn leaves none | `arc stopped · <arc> · in audit — you took the card back` | `tugtool arc run <name>` re-rotates audit |
| Cancel during **implement** | nothing — the stage sits and the next turn decides | nothing; the card is yours to redirect and the stage is still on it | type the redirect into the same stage — `a_cancelled_implement_turn_sits` |
| A machine **wedge recovery** mid-stage | nothing — tugcode marks its own cancel `is_recovery`, and the stage it recovered is alive and working | nothing | the stage carries on — `only_an_unmarked_cancel_reads_as_the_user_taking_the_card_back` |
| A **fresh session** on the card (`/new`, a reset, a rewind fork) | stops as `card taken` **at the card's next spawn**, not at the gesture: a reset parks the entry `Idle`, and a card parked `Idle` is indistinguishable from one whose tugcast just restarted | `arc stopped · <arc> · in <stage> — you took the card back`, at the next prompt | `tugtool arc run <name>` — `a_session_no_rotation_seated_is_a_card_taken_back` |
| A **model switch** mid-stage | records `model → <selector> in <stage>` and carries on; the transcript's stage divider is not rewritten | the note in `tugtool arc record` and on the Arcs card row | nothing to resume — `a_model_switch_on_an_on_arc_card_lands_in_the_arc_log` |
| A second **`/arc`** naming another arc | nothing — the bind is refused, and the running arc is untouched | `card runs <arc> — stop it before binding <other>` | stop the first arc, then bind — `a_card_running_a_score_refuses_a_bind_to_another_arc` |
| **`arc discard`** | the seated stage is retired at its turn's end; **no arc-log line is written**, because the discard's own terminal line already closed the arc's generation | `arc discarded · <arc> · the stage's turn will end and the card returns to <model>` | nothing to resume: the arc is gone — `an_ending_writes_no_arc_line_after_the_terminal_one` |
| **`arc join`** | the same retirement, worded as the join it was | `arc joined · <arc> · the stage's turn will end and the card returns to <model>` | nothing to resume: the work landed — `a_joined_arc_says_joined_and_a_discarded_one_says_discarded` |
| **`tugtool arc stop <name>`** | stops as `stopped by user` and hands the card back. It interrupts a running turn, unless the stage itself runs it inside that turn (the user asked it to pause): then the wheel stands down at once and the stop lands when the turn ends, so the turn closes as an ordinary one — `a_stop_from_inside_the_turn_waits_for_the_turn_to_end` | `arc stopped · <arc> · in <stage> — you stopped it` | `tugtool arc run <name>` — `a_user_stop_writes_the_record_the_receipt_and_the_hand_back` |
| **Closing the card** | records `card closed` before the row goes closed, while the binding still names the arc | nothing on the card, because there is no card; the record, `tugtool arc record`, and the Arcs card all say it | `tugtool arc run <name>` from any card — `closing_a_card_seated_by_a_stage_stops_its_arc` |
| **`arc unbind`** on a card on an arc | the same act with the same reason: `card closed` | as above | `tugtool arc run <name>` — `unbinding_an_on_arc_card_stops_the_arc_as_card_closed` |
| A **tugcast relaunch** mid-stage | waits; the startup rebind seeds the recorded claude id, so the stage reads as current and nothing stops | nothing | the arc picks up on the card's first idle after it spawns — `a_card_that_has_not_spawned_since_startup_is_a_wait_not_a_stop` |
| A **pending rotation** lost to a relaunch | the promise is dropped on purpose; a restart ended the turn it was a promise about | nothing | the next tick decides afresh; the rule is in [wheel.md](wheel.md) — `a_card_that_has_not_spawned_since_startup_is_a_wait_not_a_stop` |
| A **side question** inside a stage (a `/btw`) | nothing at all: the documents are untouched, so the predicate sees no edge | nothing beyond the question itself | the stage carries on — no test of its own; every "no document changed" predicate test asserts it |
| A stage meeting a **decision that is the user's** | stops as `needs a decision`, and the question it stopped over is written as the arc's last `arc-note`, with each answer the stage named (`--choice`) as an `arc-choice` line after it | `arc stopped · <arc> · in <stage> — it met a decision that is yours to make, so it stopped rather than asking`, with the question on the line beneath and a `choice · <label>` line per answer; the card draws it as a dialog headed `Asked · <stage>` | answer it on the receipt — a choice, a reply, or Keep Stopped — or with `tugtool arc answer <name> "<answer>"`; the answer is written to the record as `arc-answer` and the resumed stage's prompt says what you answered |
| A **seat that cannot be made** — `create_in` fails at an implement or audit dispatch, or the seat could only be made by rebuilding a branch that carries rounds | stops as `seat unavailable`, with the sentence written as the arc's last `arc-note`; no stage is seated and no `where` line is composed | `arc stopped · <arc> · in <stage> — its worktree could not be made`, with the sentence on the line beneath | fix what the note names, then `tugtool arc run <name>` — `a_seat_that_cannot_be_made_stops_the_arc_as_seat_unavailable`, `a_branch_carrying_rounds_with_no_worktree_stops_instead_of_being_rebuilt`, `the_implement_dispatch_makes_the_seat_and_the_where_line_names_it` |
| An **engine switch** on the card | while the arc runs, the switch is refused and the arc is untouched. Once it has stopped or finished the card may move, and a finished arc whose audit comes due there stops as `engine moved`, because an arc runs on one engine throughout | on the control, `Arc running`; for the stop, `arc stopped · <arc> · in <stage> — its card is on another AI engine now, and an arc finishes on the engine it opened on` | switch the card back, then `tugtool arc run <name>` — `a_switch_is_refused_while_an_arc_runs_on_the_card`, `an_arc_resumes_only_on_a_card_on_its_own_engine`, `an_arc_due_on_a_card_on_another_engine_stops_and_says_so` |
| A **`/compact` the arc sent** ending in an API error | stops as `compact failed`; the arc never walks on with a context the compaction did not reduce | `arc stopped · <arc> · in implement — its /compact turn ended in an API error, so the context was never reduced` | `tugtool arc run <name>` — `a_compact_turn_that_ended_in_an_api_error_stops_as_compact_failed` |
| An **implement stage ending an asked turn closing no step** | is re-asked once, naming the open step; the second asked turn ending with no close stops as `implement idle`. The horizon counts *asks*, and before the re-ask nothing prompted the stage after its first quiet turn, so the second count had no legitimate path to it at all | `arc stopped · <arc> · in implement — the implement stage was asked twice and closed no step` | `tugtool arc run <name>` — `an_asked_turn_that_closes_nothing_is_re_asked_once_and_then_stopped` |
| A **step closing with background jobs still running** | ends them at the close, on both paths of the step-done edge, and the receipt names them; the step-done line is the stage's declaration that the step's work is over, so a job still running at it has nothing to report to | the `Ended N background job(s) that were still running: …` line in the step verb's own output | nothing to resume — the next step is prompted as usual — `a_step_close_ends_the_sessions_open_jobs_and_names_them` |
| A **step boundary the wheel cannot read idle** — the turn ended, the step closed, and a job is still open past the close's own reaping | prompts the next step after `[tugtool.arc].boundary_horizon_secs` (two minutes by default) and writes an `arc-note` naming the jobs it walked past; never a stop | the `Waiting:` sentence on the Arcs card and in `tugtool arc status` until then, and the note in `tugtool arc record` after | nothing to resume — the next step is prompted as usual — `a_held_boundary_is_prompted_past_at_the_horizon` |
| A **turn that runs long**, however long, and an arc whose card hands back no snapshot | nothing at all. **No arc is ever stopped on elapsed time.** One command can run for hours while its turn ends nothing, closes no step and grows no context, and that is a stage working; not seeing a session says nothing about it either. What ends an arc is a fact: its child process died and did not come back, it was asked twice and closed no step, or a person stopped it | nothing; the card shows the turn working, and for how long | the user may stop it — `a_turn_is_never_stopped_for_running_long`, `an_arc_with_no_snapshot_is_never_stopped` |
| A **stopped stage that wakes** — a wake, a prompt-less turn, or a step closing on the stopped stage's own session after a silence-judged stop | reverses the stop: `arc-resume`, `arc-continue`, and the stage's model back on the card. A stop for silence is a claim, and the session it was made about is the one thing entitled to contradict it; a stop recording a *person's* act is never reversed | `arc picked back up · <arc> · in <stage> · <what moved>` | nothing to resume — it already did — `a_step_closing_on_a_stopped_arc_picks_it_back_up` |

The side-question row is the **only** one whose middle cell is not a receipt, and that is what the row is for: nothing happens, and the table says so rather than leaving a reader to wonder whether it was forgotten. It used to name an `AskUserQuestion` beside the `/btw`, and that was the row hiding the defect: a dialog inside a stage is not "nothing happens", it is an arc paused where no record can see it. The row after it is where that case went.

### What a stop can say

The vocabulary is closed, and the compiler enforces it: `ArcStopReason` in `tugarc-core/src/arc.rs` carries every reason an arc can stop for, `append_arc_stop` takes it, and the receipt formatter matches it exhaustively with no fallback arm. A reason the receipt cannot explain is a reason the arc must not write.

`lint` · `api error` · `compact failed` · `implement idle` · `needs a decision` · `records disagree` · `seat unavailable` · `seat lost` · `engine moved` · `review did not stamp` · `audit did not mark` · `audit went stale` · `document missing` · `plan missing` · `session gone` · `card taken` · `card closed` · `stopped by user` · `discarded` · `joined` · `prompt unavailable` · `session idle` · `session errored` · `session closed` · `spawn queue full` · `no stdin` · `stdin closed` · `arc running`

The last seven are the wheel's own refusals, mapped through `Refusal::stop_reason`. `discarded` and `joined` exist for their sentence alone — nothing writes them to the arc log, because the ending's own terminal line has already closed the arc's generation.

`stalled` is read and never written: a log from before 2027 may carry it, from when an arc was stopped after a turn had run for half an hour. It reads as judged silence, so a stage still working undoes it.

Four are **judged silence** — `implement idle`, `lint`, `review did not stamp`, `audit did not mark` — and only those reverse when the stopped stage turns out to be working. `implement idle` in particular means exactly what its sentence says: the stage was **asked twice** and closed no step either time, the first ask being the wheel's own and the second the re-ask that answers a quiet turn. Every other reason records a person's act or a refusal to guess, and reversing one would be guessing.

`audit went stale` is the audit's other ending: it marked, and the head or the base moved before the wheel could seat it again, with no card idle to seat it on. It is not judged silence — the audit did its work — but it and `audit did not mark` are the two stops at the audit that the re-audit door reopens when the audit is stale; every other stop at the audit is resumed by hand.

## Binding

A **bind** mates a live session to an arc. It is a UI concept: git has no idea it happened.

- It lives in the per-instance `sessions.db` and is read back **live-sessions-only** (`bound_session_for`). That is exactly why an arc whose card has closed reads as *unbound* — unbound is not a stage, it is the absence of a worker.
- It is **per-card**. A session has at most one arc, which is why `unbind_arc`'s whole payload is the session id.
- It **follows the seat**. The binding is written against the tug session id — the segment a card is seated on — and a rotation never moves that id while the process lives, so the stage segments a rotation mints carry no binding of their own. A relaunch seats the card on its line's tip ([P06]), so tugcast moves each seated line's binding onto the resumed segment at startup, right after the demote and before any client asks (`seat_line_bindings`): moved, never copied, so exactly one row reports bound — `at0485-arc-binding-relaunch`.
- It **mints**: `bind_arc` naming an arc that does not exist succeeds anyway. Every sender therefore builds its frame from a snapshot row rather than from user text; the one place that accepts a typed name (`/arc-bind <name>`) matches the snapshot first and routes an unknown name to `arc create` through the shell, where the receipt says what was made.
- **An arc is bound to at most one live card**, and the server refuses a second: a bind naming an arc another live session holds is refused by name — `<holder> is running <arc>` — before anything is written, on the bind and on the resume alike. `bound_session` is a scalar because the machine drives one card: the wheel rotates one, the stop hands back one, the receipt lands on one. A bind displaces only *this* card's previous binding — unless that binding is a live arc, in which case it is refused by name. See [Interruptions](#interruptions).
- A bind is **never a join authority**. It says who is working; it does not say who may join.
- The store moves on the **broadcast**, never on the gesture: `bind_arc_ok` / `unbind_arc_ok` are the only movers of `cardSessionBindingStore`, which is what leaves a card correctly bound to what it was when a bind is refused.

## The arc's documents

An arc's brief and its plan live at `<main-repo>/.tug/arcs/<name>/` — `brief.md` and `plan.md` — and the **name** is their address on every verb ([D139]). `.tug/` is gitignored, so the documents are never tracked, never on a diff, and never in a worktree.

- **One copy because one home.** There is no residence to choose and therefore nothing to record: "this arc has a plan" is `plan.md` existing, read fresh on every composition ([D138]). Nothing transplants a document, restores one, archives one, or detects divergence between copies, because there is only ever one.
- **The name is the address.** `tugtool arc run|step|documents <name>` take names only; `tugtool plan lint|status|stamp` take a name *or* a path, and the argument's shape decides — a separator, a leading `.`, or a trailing `.md` is a path, anything else is an arc. `tugtool arc documents <name>` reports the directory and both files, and `--ensure` creates the directory so a skill can write into it after one call.
- **The main root, from any checkout.** Every document path normalizes through the main repository root, so a verb run from inside an arc worktree resolves the same file the base checkout would. Without that a run would write a second ledger nothing reads.
- **The ledger is written in place.** `arc step start|done|withdraw` and the replay's reconciliation rewrite `plan.md` where it lies; none of it is a commit, so a run's whole walk leaves the arc worktree byte-for-byte clean. A replay's undo and redo move the ledger's commit cells along the recorded mapping, because moving the branch no longer moves them.
- **The join removes them; the discard keeps them.** A joined arc's record is its squash commit, and the documents have nothing to add to it, so `finish_join_teardown` removes the directory and names the removal in the receipt. A discarded arc's documents are the only trace of decisions the user may return to, so discard leaves them and says where — `tugtool arc run <name>` reopens on them, and a later `arc create` of the same name starts from what it finds ([L23]).
- **`.tug/` stays out of git without anyone declaring it.** `ensure_tug_excluded` writes an anchored `/.tug/` into the repository's shared `info/exclude`, inside its own marked block, the first time a verb needs it — so a project with no `.gitignore` at all still has a clean `git status` after an arc writes a document.

## The operation log, and undoing

An arc verb that lands, moves, or deletes a branch used to be a one-way door. `tugtool arc undo` is the way back, and it rests on a log every mutating verb writes **before** it acts.

An operation has two halves, which store different facts and never the same one:

- **A keepalive ref**, `refs/tug/oplog/<seq>`, on a synthetic commit whose parents are every tip the verb is about to move or delete — the arc head and the base tip. This is what makes recovery possible at all: once it exists, `branch -D` and `reset` cannot strand the arc's rounds, so they are reachable from a ref rather than from a reflog on a clock. The conflict chain is in that list because a teardown deletes its ref along with the candidate's, and the chain holds the resolver's checkpoints — the most expensive commits in the system, and the ones nothing else would keep. It is read **without** the validity gate: validity answers *may this chain be opened*, the keepalive answers *may this work be collected*, and the second question has the broader yes.
- **A payload**, `oplog-<seq>.json` in the project state dir, holding the verb, the arc, and the before/after values. It is a file rather than the keepalive's commit message because it is written twice — once before the verb acts and once when it completes — and a commit message is immutable.

Three verbs record: `join`, `replay`, and `discard`. `create` does not, because a half-made create already rolls itself back. Retention is 50 operations per repository, pruned oldest-first by the writer — no daemon and no lock file. Pruning drops both halves, and dropping the keepalive is what finally lets `git gc` collect the commits, which is the honest meaning of *no longer undoable*.

**A join's forward state lives on the same record as its reverse state.** The payload carries the teardown's phase from the moment the integrate lands, which is what `join --continue` resumes from and what every reader consults to answer *is a join in flight*; the operation it hangs on is the one an undo would reverse. There is no second file for the two to disagree about, and no second retention regime that could drop one and keep the other. The rule that keeps the meaning honest is that **a join which lands nothing records nothing**: a conflict, a stale candidate, or a failed integrate leaves the base as it found it, so the record opened for it is dropped — jj's rule that a transaction which is not committed writes no operation, which undo and replay already kept and the join now does too. An operation left incomplete therefore *means* a teardown to resume, and `undo` refuses it by name until `--continue` finishes it.

Three rules govern the undo itself:

- **It is a compare-and-swap, never a force.** It verifies the world still matches what the operation left — the base tip unmoved, the branch not since rebuilt, the worktree clean where it must be — and refuses by name otherwise: `tip-moved`, `base-dirty`, `branch-exists`, `already-undone`, `incomplete-op`, `nothing-to-undo`. `reset --keep` rather than `--hard` is the mover, so git itself refuses over changes that would be lost. An operation that later work has made un-undoable stays that way, and the refusal names the newer tip so a person can decide by hand.
- **It restores git state only.** Bindings live in a per-instance ledger and are live-sessions-only by design, so a restored arc reads as **unbound** and rebinding is the user's gesture. The report says so rather than letting it be discovered.
- **An undo is recorded but never undoable.** It belongs in the log — it moved refs — but offering to reverse it would make the verb a redo on alternate presses. So undo records are skipped when selecting what to reverse, which is what makes a second press report `already-undone` about the real operation rather than complaining about the undo.

A discard's handed-back files are the one half no undo reverses: they were *copied* into the base checkout, and pulling files back out of a user's checkout is what this engine never does. The undo names them and leaves them. When the teardown also cleared a conflict chain, `undo` puts that ref back — unless a ref already stands there, in which case it says so and leaves it: restoring older work over newer is the one thing worse than not restoring at all, and the recorded chain stays reachable through the keepalive regardless.

`tugtool arc redo` is undo's partner and reverses an undo, under the same compare-and-swap discipline and with its own refusals: `nothing-to-redo`, `already-redone`, `superseded`, plus the shared `tip-moved` and `worktree-dirty`. Two things about it are load-bearing.

**Redoing an undo — never undoing one — is what keeps the stack flat.** A redo re-applies the original operation and *clears the original's `undone_by`*, making it undoable again, so `undo, redo, undo` toggles one operation and repeated `undo` walks progressively deeper. No linked list of undo-of-undo ever forms, because the original's candidacy flag is the single source of truth for what the next press means.

**A redo is always materially possible while the undo's record stands.** An undo records itself before it acts, so its own keepalive parents the operation's *after*-tips: the landed join commit survives its own undo because the undo recorded it. Every refusal is therefore about consent rather than capability. That is why `worktree-dirty` refuses rather than sweeping: a redo of a join or discard deletes the worktree the undo gave back, and work started there in the meantime is the user's. `discard` hands such work to the base instead of refusing, but that is a teardown the user asked for while looking at it; a redo is bookkeeping, and moving somebody's files as its side effect is what this engine does not do.

Undo and redo of a replay are each a compare-and-swap on the branch **plus** a walk of the plan ledger's commit cells along the replay's own recorded mapping — reversed for the undo, forward for the redo. The mapping is exact, so neither falls back on subject matching. The ledger needs the second half because it lives outside every tree git watches: moving the branch does not move its cells with it, and a cell naming a commit the undo just made unreachable would be a wrong sha in the record rather than a stale one.

## Occupancy

An arc has one worker at a time. Inside tugcast that is exact: a process-global registry takes the arc before a join or a base fold touches it, and a second is refused by name. The registry is in memory on purpose, because a tugcast restart is both the only event that orphans a run and the event that releases every hold.

Nothing crosses processes for occupancy to guard. The join resolves nothing ([D226]), so a CLI join or discard tears down only the arc's own worktree, which is what it was asked to do. `--break-lease` is a retired spelling, accepted and ignored.

## Ownership — whose arc is this to judge?

Occupancy above is about one actor at a time on an arc. This is the same shape one level up: **an arc is driven by the instance that seated its stage, and by nobody else.**

The arc log is a per-project file that every instance over one checkout reads. A second `Tug.app` therefore sees a first one's arcs — but it cannot get a session snapshot for a seat that lives in the other tugcast's process, and before ownership existed that blindness had exactly one reading: *the stage went silent*. On 2026-09-02 a debug instance launched by an unrelated acceptance test spent thirty minutes on that reading and then wrote a healthy arc a durable `Stalled` stop receipt, twenty-seven minutes into an audit that was working.

So the seat is named. `arc-owner <instance-id>` goes into the arc log immediately before each act it describes — before the dispatch, and before the `arc-stage` line the bridge writes — and `ArcRecord::owner` reads it back, last one winning within the generation. The identity is the raw `TUG_INSTANCE_ID`, opaque to every reader; a launch with no instance id writes no line at all rather than a placeholder.

**Liveness is probed, not leased.** `instance_tmux_live` asks the owner's own `tug-<token>` tmux server whether its session exists — the same question already trusted to decide whether it is safe to touch a worktree an instance's app might hold. A lease here would need a heartbeat, because an arc mid-stage legitimately writes nothing for minutes, and a heartbeat in an append-only per-project file grows that file forever. There is no write an arc already makes that such a heartbeat could ride, so the question is asked of the process instead of inferred from the file.

The verdict has four values and only one of them gates:

| verdict | what the runner does |
|---|---|
| `mine` | proceeds — it is this runner's work |
| `unowned` | proceeds — no owner line in this generation |
| `foreign-live` | **stands down**: no prompt, no stop, no receipt |
| `foreign-dead` | proceeds — the owner is gone, and somebody must be able to drive it |

`unowned` meaning *proceed* is load-bearing. Every arc opened by a build predating the marker, every standalone launch, and every `cargo`-driven test reads as unowned, and turning those into un-judgeable arcs would be a far worse regression than the false stop this closes. `foreign-dead` proceeding is the other half: a crashed tugcast must not orphan an arc forever, and the only other instance that could drive it is the one that died.

The stand-down happens **before** the state map is touched, so this runner counts no turns against an arc that is not its own. An arc whose session it cannot see at all is left alone whoever owns it.

**Display is untouched: a foreign arc is visible, never judged.** `DashArcState` is composed from `read_arc` alone — stage, stopped, stopped stage, done, and the last note all come off the record, and no session snapshot is consulted — so a foreign-owned arc keeps its stage in the Changes shade and on the Arcs card. Hiding it would make a shared checkout look like it has fewer arcs than it does, which is a worse lie than showing one nobody local is driving.

The gate sits in the runner's own tick and **not** inside `stop_arc_for_session`. That function is shared with the explicit gestures — `tugtool arc stop`, a closing card, an unbind, a user taking the card — and a user pressing Stop on a card bound to a foreign-owned arc is making a decision, not a judgment. Gating it would refuse the one actor whose authority is not in question.

## Joining — by reference

An arc joins by `/arc-join <name>` into its base: a preview runs on entry, the squash message is edited in the composer, and the join is the human’s act. Skills draft; humans join.

**A stopped arc never arms the join until its audit has marked.** A stop in any stage of a wheel-driven arc is the same fact — the audit has not marked — whoever stopped it and for whatever reason, so `join_ready` stays shut over it on the server and the offer waits for the audit whichever stage the stop names. A stop mid-walk is simply an unfinished arc and the register stays silent; a stop with the walk over — in the audit, or at the seam after the last step closed — reads `unaudited` rather than ready, and what the shade offers is to resume (which opens the audit) or to land it unaudited. The escape from a broken wheel is that unaudited join: it is the user's act, it is always possible, and it is never called ready.

**The audit is the author of record for the join message.** The implement stage writes a provisional draft before its final step closes — the message an arc carries if it stops short of its audit — and the audit rewrites it unconditionally after reading the whole diff cold, whether or not it changed a byte, because it is the last stage to touch the tree. The join lands whatever draft stands when the user presses; the audit's is the one that describes what lands.

The doctrine — the two beats, the one-slot `LandingMode`, and the five outcomes a join can reach — is held in [tracking-changes.md](tracking-changes.md#the-landing-workflow), where the capture and commit layer beneath it already lives. It is law where it stands and is deliberately not restated here.

**A stale audit is not a ready arc, and the join refuses it.** The board withholds the offer and the join's own gate refuses a wheel-driven arc whose audit no longer stands on the live tips, naming which side moved. The way back is the re-audit, seated on the arc's card. **Re-audit** is the explicit door to it: the button on the Arcs row, the popover and the shade's arc lane, and `tugtool arc run <name>` on a done arc, which both reach the server's one resume door. It refuses while the engine's re-audit holds the arc inside its horizon (`the re-audit is already running — it ends by <time>`), naming when the horizon falls, because the machine is already answering the stale audit; a press past the horizon releases the job and proceeds, and the released re-audit says it ran past its horizon. The explicit hand door is `tugtool arc join --unaudited`, which is the user's act and never called ready. A stopped wheel whose audit is not stale is not refused by the readiness gate, from the card or the bare verb: that is the unaudited escape the paragraph above keeps, and what the gate refuses is a wheel still running or an audit gone stale. An `audited` mark is refused over a tree the last verify did not see, so the audit's pair and the verify's are one pair, and it is refused whenever the live base tip is not an ancestor of the arc's head, verify or no verify: a project that declares no surfaces writes no `verified` line, and the mark still never vouches for a base the head does not sit on. The offer and the press both read joinability live, from a merge of the arc's head onto the live base tip, and a press that lands no commit is a refusal receipt naming the conflicting paths, never a join.

## Naming

An operation is spelled the same everywhere, and that spelling is its `tugtool` verb path, hyphenated: the card verbs are **`/arc-bind`** and **`/arc-join`**.

There are no alias spellings. `join` is not registered at all: the registry carries the names an operation has, and only those. A typed `/join` is submitted to Claude as a prompt, which spends a turn — the one-time cost of the rename, paid by whoever's fingers remember.

## The faces

An arc wears one grammar in two registers. Where the arc is the **subject** — the Arcs card, the Changes shade's arc lane, the ARC placard — it draws as the constant-width lifecycle track inside `ArcLifecycleLine` / `ArcLifecycleBlock`; where it is one **fact about a session** — the card's masthead title run and the Cards card's session rows, both `SessionIdentityRow` — it draws as `ArcLifecycleMark`: one pill, the phase glyph, and the count of the declared run. The Z2 ARC cell is neither: it is an instrument wearing STATE's construction, two dots around a reading that gives numbers whenever there are numbers and the lifecycle phase in a word otherwise, and it takes STATE's width while JOBS gives exactly that back, so the row never moves.

**The block's eyebrow says WHO, its line says WHAT.** Line one is the arc atom, the hairline, and the workers — identities, nothing else, no verbs and no state. Line two carries the whole reading, in one order: `[track] [glyph] <Doing> [i/N] · <what is in the way>`. The step's **title** is not a run anywhere: it rode the note during implement, where it was a sentence in a slot sized for a word, and it is the fraction's hover sentence now — the placard's step list is where a reader reads titles. The phase every face keys on is the **lifecycle** phase, never the git stage above — an arc has no stage until `arc create`, which is most of the life this document describes, and the same rule now governs the Z2 dots: an arc under way pulses whether or not a branch has been cut. [D168] holds the rules.

**The line is a sentence, and one derivation writes it.** `arcReading(model)` in `tug-arc-track.tsx` returns the word and the fraction, and every face reads it rather than spelling its own — the mark, the Z2 cell and the strip cannot disagree about an arc because there is nothing left for them to disagree with. The word is a **verb in the reader's tense**: what is happening, or what is being waited for. The fraction follows the verb, where it reads as the verb's object, and only while a step is actually in hand — so a walked ledger under audit reads `Auditing`, never `Auditing 6/6`.

| Phase | While somebody is working it | At rest |
|---|---|---|
| `brief` | Briefed | Briefed |
| `devise` | Devising | Devising |
| `review` | Reviewing | Awaiting review |
| `implement` | Executing | Executing |
| `audit` | Auditing | Awaiting audit |
| `join` | Finished | Finished |

The two phases that read differently at rest are the two done *to* an arc rather than *by* it: a plan nobody is reading is awaiting a review, not being reviewed. What tells the columns apart is one bit — `live`, true when a stage is in flight or a holder is mid-turn — and it is derived once, beside the phase, from facts the feed already carries.

**A stop outranks every phase word, and it is one of three states.** The user stopped it, it failed, or it is asking them something, and `arcStopReading` (`tugdeck/src/lib/arc-stop-reading.ts`) is the one place a log word becomes one of the three. Each has a word, a why and a glyph; only the glyph and the cell the arc stopped in take the tone, and the words are ink.

| State | Log word | Line reads | Tone |
|---|---|---|---|
| yours | `stopped by user`, `card taken` | `You stopped it` · in implement; `You took the card back` · in implement | ordinary ink: nothing went wrong |
| failed | every other | the log's word, capitalised: `Implement idle` · in implement, `<sentence>` | danger |
| asked | `needs a decision` | `Asked` · waiting on your answer | caution |

The **sentence** rides the wire as `stopped_why`, composed server-side from `ArcStopReason::sentence`, so no face keeps a second table of a vocabulary the compiler already owns. An open cycle entry draws its stop as a band over its verbs, with Resume at the band's end, and the Wheel's row says a stop it is past under the label `Resuming`.

**One clause of trouble, never a run of them.** The divergence facts are ranked and only the loudest is painted; every applicable sentence stacks into that clause's hover. Four survive — conflicts with the base, files also edited on the base, a stale fit, a current one — and a face that showed all of them showed a reader four things to rank for themselves.

**The cells hover in three forms**, so a reader learns the pattern once and reads every cell with it: `Not yet <past participle>` · `<present participle>` · `<past participle>`.

| Cell | Reading |
|---|---|
| pending | `Not yet executed` |
| active | `Executing · 3 of 6 steps closed` |
| done | `Executed · 6 steps` |
| stopped | `Reviewing — stopped: the plan does not lint` |
| paused | `Executing · 3 of 6 steps closed — you stopped it` |

**The other registers say the same words in the room they have.** The compact mark's one tooltip reads `<arc> · Executing step 3 of 6`, and a stop there names the phase the glyph gave up when it became the stop's own: `<arc> · Stalled · in review`. The Z2 cell has no room for a clause, so it says the word alone — `Briefed`, `Stopped`, or `Cut` for an arc with a branch and no ledger — and leaves the reason to the placard one press away. The two resting forms that are clauses take a cell-only short form there: `Review` for `Awaiting review` and `Audit` for `Awaiting audit`, with the line keeping the clause and the cell's accessible label reading it back in full. The arc receipt's row reads the same three states from the record's own text, `Stopped` · in review, `<sentence>` for a failure, since a receipt carries the sentence and not the log word. An `Asked` receipt is a question waiting on its answer rather than an error, and its answer (`you answered · <answer>`, or `left stopped`) is the later row that folds it. The join receipt's strip is the one face with an override, `Finished · 3 stages`, because it is a frozen record with no live model to ask.

**The implement phase reads `Executing`, and every Z2 cell is sized to its widest reading.** `Implementing` was too long for the cell and widened it, moving the row under the reader's eye. `Executing` is nine letters — the same as `Reviewing` — carries the sense of running a plan that already exists, and inflects on every face: `Executing the plan` on the line, `Executed` and `Not yet executed` in the hovers. The phase key stays `implement`; only the words in the tables change. And the rule the cell lost is restated as one: **no live value may ever change a Z2 cell's rendered box.** Each word-bearing cell declares its widest reading beside the table that produces it — `SESSION_PHASE_WIDEST_LABEL`, `ARC_CELL_WIDEST_WORD` with its fraction shape, `WORK_CELL_WIDEST_WORD` — the widest word the face renders rather than the longest, since `Reviewing` and `Executing` tie on letters and differ by 2.69px — and renders it as a hidden sizing face under the live text, so the box is the widest reading's from the first paint and the reading swaps inside it. A unit test closes every reading against its declaration, and `at0484-arc-z2-instrument` walks a bound session through the cell's readings asserting the five rendered boxes never move. [D168] holds the rule.

## See also

- [wheel.md](wheel.md) — what a rotation is, when it may happen, and the other meaning of *stage*. The [Interruptions](#interruptions) table above is what happens when something gets in one's way.
- [arc-work-doctrine.md](../tugplug/doctrine/arc-work-doctrine.md) — how an agent behaves on an arc worktree; ships in the plugin. This checkout's supplement to it is [arc-supplement.md](arc-supplement.md).
- [tracking-changes.md](tracking-changes.md) — the capture and commit layer beneath an arc, and the landing doctrine.
- [D112] (scope axiom), [D113], [D116] (the landing workflow), [D138] (derive vs declare), [D139] (one plan home), [D168] (one grammar, two registers).
