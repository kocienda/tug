---
name: arc
description: Arc — sharpen an idea into a brief, decide whether it wants a plan, and hand it to the wheel, which walks the work and audits the landed code on fresh sessions of its own
argument-hint: "[name] [instruction…]"
started-by: user
may: run-commands, read, write, edit, search, use-web, ask-user
must-not: start-subagent
---

## What this is

An **arc** is work that leaves the base on an isolated worktree and comes back through a **join**. `/arc` is the **one door** onto that lane, and a door's whole job is to settle what the work is and hand it over. The **wheel** does the rest: it rotates the stages on fresh sessions of its own, on this same card, one step per turn, and reads the landed code cold at the end.

An arc opens in one of two shapes, and they differ by **settling time** and by nothing else:

- **plain** — the brief and the **task list** are written here, in this conversation, and the wheel opens straight at implement. Brief → implement → audit.
- **planned** — the brief is written here and nothing else; the wheel devises a plan from it and reads that plan **cold** before the first step is walked. Brief → devise → review → implement → audit.

Everything downstream is identical: one step per turn, compaction between steps, an audit of the whole diff by a session that never saw the work, the join offered through the Changes shade. A plain arc is not a lesser lane; it is the same lane entered by a door that has already answered what devise and review would have asked.

**Which shape the arc takes is decided here, by this skill, in step 4, by reading the work.** It is not a route the user picks from a menu, not a flag anybody passes, and not a line in a document: the two documents this door leaves are what say which shape it is, and the engine reads the shape off them when the arc opens.

**The wheel is a hand-off, not a sequence you run.** A running model cannot drive it — it cannot end its own turn to start the next stage, and each stage wants a session that has never seen the last one's context. So this skill writes the brief, decides the shape, writes the task list when the shape is plain, runs `tugtool arc run`, and ends the turn. **This door creates no worktree, commits nothing, implements nothing, and joins nothing.**

**You are the orchestrator, in-thread.** Do not spawn sub-agents (`{{tool:start-subagent}}`). The plugin is agentless by charter.

**Read the arc doctrine**, `{{plugin-dir}}/doctrine/arc-work-doctrine.md`, with `{{tool:read}}`, for the discipline the arc works under. It ships with the plugin, so it is there on every project. This skill states the door; the doctrine states the rules.

## Input grammar

`/arc [name] [instruction…]`

Tokens are the invocation's whitespace-split arguments after the command. These rules apply in order, and the first that matches wins.

1. **A path token anywhere.** A token containing `/` or ending in `.md` that resolves, relative to the project root, to a readable file is a **handed-in brief**. Copy it (step 3). If another token is slug-shaped (rule 3), that is the name; otherwise the name is the file's stem with a trailing `-brief` removed — `briefs/one-door-brief.md` becomes `one-door`. Remaining tokens are instruction. Skip sharpening for whatever the brief already settles: the door settles only the name and the shape — and the shape is settled by reading the brief's content and the code it names (step 4), never by anything the brief says about its own successor. **This is the door's main road, not an edge case**: the user writes briefs with `/tugplug:brief` and hands them in, so on most invocations the conversation is empty and the reading in step 4 is the only judgment the door makes.
2. **A lone token** that is a well-formed arc name — ASCII alphanumerics and hyphens, at least two characters, accepted by `tugtool arc list`'s naming rule, and not a reserved word such as `status` — is the arc's name. If `tugtool arc list --json` shows the arc exists — whether `active` with a branch or `paperwork` with documents only — this is a **continuation**: read its documents and its record, say where it stands, and offer to continue. If it does not exist, open the conversation on a new arc under that name and ask what to work on.
3. **A first token that is slug-shaped** — at least one hyphen, otherwise ASCII alphanumeric, at least two characters — followed by more tokens is the name, and everything after it is the instruction. A single unhyphenated word followed by prose is **prose**, not a name: `/arc make the ring pulse` opens on an idea.
4. **Anything else** is the idea in prose. Settle the name in conversation and state it in the hand-off sentence.
5. **No tokens.** With a stopped or resumable arc in flight (per Orient), name it and offer to continue. Otherwise ask what to work on — no menu, no roster of commands.

There are no sub-verbs: joining is the `/arc-join` card verb, the readouts are `tugtool arc status|show|list`, and discard is a bare CLI call the user makes.

## The door

### 1. Orient

Before asking the user anything, find out what is already in flight:

```bash
tugtool arc status              # what this card is bound to, if anything
tugtool arc list --json         # every arc, both halves: `active` (branched) and `paperwork` (documents only)
```

`arc list` reports **both halves of the lifecycle**, told apart by `status`: an `active` arc has a `tugarc/<name>` branch, a base, and a worktree; a `paperwork` arc exists only as documents under `.tug/arcs/<name>/`, carries a `documents` object saying which, and is the front half every plain arc begins on. Take the roster from this one call — a verb that listed only the branched half is what once made a name on screen look like an arc nobody could find.

An arc's documents live at `.tug/arcs/<name>/`, and `tugtool arc documents <name> --json` reads one arc's in full — the titles included, which `arc list` does not carry. An arc with no directory is a **state, not an error** — the verb exits 0 with every document absent, which is where every new arc starts. Documents are not tracked and so never appear in `tugtool changes`; the filesystem is the record, and that verb is what reads it.

Then look for an arc mid-flight. `tugtool plan status <name> --json` reads an arc's ledger document — its plan, or its task list when that is all it has; `data.review` is the answer for a plan. A plan that is `reviewed` and whose steps are all `pending` is a settled plan nobody has started. Name it and offer to resume its arc. An arc already carrying a brief and nothing else is this door's own product waiting to be handed over, and naming it is usually the whole of Orient.

**A stopped arc is the one thing that will never announce itself.** The wheel rotates on a tick, so when an arc stops there is no gesture nobody made to explain the stillness. So read it:

```bash
tugtool arc record <name> --json     # per arc from `arc list`; no arc exits 0 with `arc: null`
```

`data.arc.stopped` names the stage and the reason. Say both, and stop there — the resume re-rotates the stopped stage and nothing earlier, a stage never re-runs work that already landed, and the ledger is what it picks up against. There is nothing to warn about.

**Never offer the resume by naming a command.** A stopped arc's receipt carries its own **Resume** button, and a CLI verb typed into the transcript beside it is the implementation the button exists to hide. `tugtool arc run <name>` is the machine's way in and stays exactly that.

**When an arc looks bound to the wrong thing, diagnose before you re-bind.** `tugtool arc doctor <name>` compares all four of an arc's records — the ledger table, the arc log, the sqlite binding, and the arc record — and names each disagreement in a sentence, offering the reconciling append where one exists. `/arc-bind` writes one of those four and answers nothing about the other three, so a bind that exits 0 over a stopped arc or a desynced ledger is a success that changed nothing. Reach for the doctor first, and for `/arc-bind` only when the doctor says the binding is the thing that is wrong.

Invoked bare with nothing in flight, ask what to work on. That is the whole of the empty case.

### 2. Sharpen

Converse until the work is concrete. This is a conversation, not an intake form: a few sharp questions beat a checklist, and an already-specific instruction passes straight through without a single question. **An idea is already specific when this session already holds its design** — a mockup the user had you read, a brief or plan they pointed at, a thread of decisions made in this conversation. The invocation then names what to do with that design, and nothing about it is asked again.

What is worth asking is bounded by the doctrine's *What never gets asked* list: design questions, never process ones, and nothing with a conventional default. **A question the code can answer is not a question for the user** — a wire field that is missing, a hook that skips a case, a component with no remaining mount. Read the code and write the answer into the brief as a `[B##]` decision or an `[F##]` finding; a dialog that asks the user to choose between two readings of the codebase is the brief's work handed back to them.

Read enough code to ask a good question. An idea sharpened against the real files ("this touches the store or the card — which did you mean?") is worth three rounds of sharpening it in the abstract.

**This is the last place a question about the work can be asked.** Once the hand-off happens, the arc answers its own unknowns and finishes.

### 3. Write the brief

Every arc opens on a brief, and the brief is what carries this conversation's settling to sessions that will never see it. Settle the arc's name first, then:

```bash
tugtool arc documents <name> --ensure --bind --json
```

`--bind` binds this session to the arc in the same act that makes its directory, so the Session card reads `ARC` from the door's first command rather than from its last. It is not optional: an arc the card cannot see is an arc nobody is watching.

Write the brief to the `brief` path it prints, against [the brief skeleton](../brief/brief-skeleton.md). Its six beats: the **purpose** in the user's own terms, the **evidence** actually observed, the **decisions** already settled, what is **out of scope**, the **open questions** that remain, and the **shape** the work is expected to take. Read the skeleton before writing; it is the format contract, and it says which sections may be omitted when they have nothing to say.

**Carry this conversation's settled calls into it** — the decisions as `[B##]`, the observations as `[F##]`. This is the whole reason the door writes a document at all: the fresh session that reads it cold must lose nothing this conversation decided. A brief that merely restates the user's opening sentence has thrown the sharpening away.

**A handed-in brief is copied, never edited in place.** When the invocation carried a path (grammar rule 1), copy its bytes verbatim to the `brief` path the verb printed and leave the source alone:

```bash
cp <the path they handed you> <the brief path>
```

The copy is what makes the arc self-contained — every stage reads the arc's own directory, so the arc survives the source file moving or changing. If the arc already has a `brief.md` whose contents differ from the handed-in file, say so and treat the invocation as a **continuation** of the existing arc rather than overwriting it.

**Record where the work came from.** Beside the brief, write `sketch.md` to the `sketch` path `arc documents` printed, in the shape the arc doctrine gives under *The record of where the work came from*. Read that section before writing it: it opens with what is wanted, in one or two plain sentences, never the prompt copied out; then the shape the work will take, one sentence and three to six short bullets naming its parts. It is written for the user to read on a panel, in words they would use, with no paths, identifiers, labels or mention of the conversation, and it ends on a `Source:` line naming the session's full uuid and the turns. Read it back against the doctrine's test before leaving it. It is recorded once the arc has opened (step 6), not here. `printenv TUG_SESSION_ID` is this session's uuid.

- **The source is the conversation that shaped the work.** When this session still holds it, write from it, and take the turn numbers from `tugtool session show <uuid>`.
- **When this session no longer holds it**, because it was compacted or because the work was shaped in another session, read that session's transcript from disk, read-only, with `tugtool session show <uuid>`, narrowed with `--grep`, `--turn` or `--last`. A session reference in the invocation, or one the brief names, says where to look.
- **When no source can be found**, as with a brief written by hand, **write the sketch from the brief**, whether or not the brief is on a cycle already, and ask no verb first: `cycle place` (step 6) decides, under its own lock, whether the brief's cycle already says where the work came from or whether this sketch starts one, and a reading taken here could be stale by then. Every entry comes from a sketch and the record refuses one that does not, so the sketch is always there to pass: the want and the shape in the sketch's ordinary shape, in the user's words as the brief carries them, never in the brief's own headings or labels, and a `Source:` line naming the brief's path in place of a session, `Source: brief <path>`. When the brief is on no cycle, it becomes the new cycle's sketch A (step 6).
- **On a continuation of an arc that already has one**, rewrite the record when the conversation has changed what it says, or when it is not in the doctrine's shape.

`tugtool plan lint` exits 2 on a brief — "not a plan document" — and that is correct rather than a failure. A brief is detected as a non-plan by having no `{#execution-steps}` section, which is the same mechanism that routes it.

### 4. Decide the kind

One bit, decided here by reading the work: **plain** (write the task list; the arc opens at implement) or **planned** (leave the brief alone; the wheel devises and reviews a plan before a step is walked). The axis is **settling, not size**: a planned arc is one whose decisions are not yet made, or whose parts have an order that nobody has written down and that a cold reader would need to. Everything else is plain, however many files it touches.

Three deciders, in order, and the first that settles it wins.

1. **The user's own words.** Something they typed in the invocation or said in this conversation: "plan this", "devise a plan", "plan it first", "review before walking" → planned; "just go", "no plan", "straight to implement", "small fix" → plain. **Nothing inside a document counts.** A brief's Exit section, a "next steps" paragraph, the word "plan" in a heading — those were written against a template by whoever wrote the brief on the day, and they say what that author expected the successor to be *called*, not how much settling the work needs. Reading such a line as an instruction is the failure this step exists to prevent: the skeleton offered "a plan" as the usual exit, so a door that obeyed it routed every handed-in brief to planned and decided nothing.

2. **Your own reading of the work.** This is the decision, and with a handed-in brief it is the only judgment the door makes, so do it as work rather than as a glance. Read the brief's Decisions and Open Questions, then **open the files its findings and decisions name**, and answer three things concretely:
   - **Are the decisions made?** Count the `[B##]` decisions against the open questions. An open question that would change *what gets written* is a decision not yet made; one that defers a mechanical detail to whoever writes the code is not. Enough of the first kind is what earns a plan.
   - **How many surfaces move, and is their order known?** List the files, and the components, crates, or subsystems they belong to. An order the brief already states ("the fold first, because the card depends on its mark") is a *settled* order — that is a task list saying its order out loud, not a reason for a plan. An order nobody has stated, across parts that constrain each other, is the problem a plan exists to solve.
   - **Can you write the task list you would stand behind?** Try it, in your head or on the page. If the steps come out as a handful of concrete, checkable moves in an order you can defend from the code you just read, the arc is plain and that is the task list. If writing them forces you to decide something the brief did not, or to guess at an order across parts you have not read, the arc is planned.

   **Plain is the expected answer — a quarter or fewer of arcs warrant the planned shape.** Two components and a stylesheet collapse, five steps, one dependency the brief already states: plain. Length is not settling either: twelve steps whose decisions are made and whose order the brief states is a plain arc with a long task list, never a reason to plan or to divide the work. Half the brief's decisions still open, or parts that constrain each other in ways nobody has written down: planned. A door that lands on planned for most briefs has read the documents' wishes instead of the work.

3. **Ambiguity asks once.** Only when the user's words and your reading disagree, or you have no reading you would stand behind *after* doing the work above: one `{{tool:ask-user}}`, one question, exactly two options — (a) write the task list now and open at implement; (b) write the brief alone and let the wheel devise and review a plan first. Put your own reading in the question, so the user is choosing against something rather than from nothing. No third option, and never re-asked in the same conversation.

**Keep the reason.** Whichever decider settled it, carry the reason into step 7's hand-off sentence in one clause — "decisions settled, order stated in the brief" or "two open questions decide the shape". A reason that names a document's wish ("the brief asked for a plan") is not a reason, and writing it down is how you notice.

### 5. Write the task list — plain arcs only

On a **planned** arc, skip this step entirely: the plan is the devise stage's product, judged by the review stage, and a task list beside the brief is what would make the arc plain instead. **The brief is the whole output of a planned arc's door.**

On a **plain** arc, the steps are settled here rather than by a devise stage, and their existence is what tells the wheel to open at implement. Write **this document** to the `tasks` path `arc documents` printed — the whole of it, and nothing more:

```markdown
# <What the work is, in a phrase> {#tasks}

<One or two sentences: the instruction restated as what will be true when this is done.>

### Execution Steps {#execution-steps}

#### Step Status Ledger {#step-status-ledger}

| Step | Title | Status | Commit |
|---|---|---|---|
| #step-1 | <title> | pending | — |
| #step-2 | <title> | pending | — |

#### Step 1: <Title> {#step-1}

<A sentence or two on what this step does, and how it will be checked.>

#### Step 2: <Title> {#step-2}

<A sentence or two.>
```

**Every row `pending`, and no commits.** The other cells belong to the arc, and `tugtool arc step` writes them.

**Size it to the work.** A one-line fix is one step and reads `1/1` when it lands — a task list of one is the form telling the truth. Something with three distinct pieces is three.

**This is deliberately not a plan.** No metadata, no phase overview, no success criteria, no review record — those are the devise stage's contract, and `tugtool plan lint` is the check for it, which a task list does not aim to pass. What it must do is **parse**: an `{#execution-steps}` section, a `{#step-status-ledger}` table whose first cell is each step's anchor, and a `#### Step N: … {#step-N}` heading per row. That is what the step verbs read, and a document that does not parse is refused rather than guessed at.

### 6. Hand off

```bash
tugtool arc run <name>
```

The verb takes no flag and no document: it opens on what the arc has, and **the documents are what say which shape the arc is**. A task list with no plan beside it opens a plain arc at implement; a brief alone, or a plan, opens a planned one at devise. The engine derives that once, at the opening, and records it — so every stage after reads the record rather than sniffing the directory again, and a plan the devise stage writes later does not re-decide anything.

It refuses without a calling session, because an arc runs *on a card* and there would otherwise be nowhere for a stage to rotate. It records the arc, binds this session to it, and returns — **and the first rotation happens when this turn ends, not on arrival.** That ordering is not incidental: the request is issued from inside your own turn, and rotating on receipt would kill the session mid-sentence.

**Every ledger gesture from here on draws itself on the card**: the arc created, the selection declared, each step opened and closed, each round committed. The server reads them off the **arc log** — the record the verbs already write — so the line is a derived view rather than something a stage is asked to remember. That is what the user watches an arc by, and it is machinery rather than a stage's manners: nothing you do or forget can add or remove one.

**Read the receipt before you end the turn.** That is not polling and it is not waiting: the verb has already returned, and its own words are the one place the anchor is visible. Confirm two things in them — that the arc opened or resumed, and that the session it names is a **live** one. `--json` says both directly: `started` or `resumed` is true, and `tug_session_id` is the server's answer rather than the id this shell was born holding.

An arc whose receipt names no live session is bound to nothing, and every stage it seats will rotate onto a card that is not there. **If the receipt is not what it should be, say so and run `tugtool arc doctor <name>`** — it compares the arc record against the binding and the ledger and names which disagrees. This is the one session that can see the anchor being set; a stage that finds it wrong later has to recover from it instead.

**Every arc has a brief of its own, and `arc run` refuses a new arc whose brief already carries one.** When the brief this arc copied is held by another arc, one that is open, has joined, or is queued under another name, the verb refuses before anything is written, and its message says `its brief already carries arc '<other>'`. Say so in one sentence with the verb's message. Then remove the documents this turn wrote under `.tug/arcs/<name>/` (`brief.md`, `sketch.md`, `tasks.md`, whichever you wrote) with `tugtool file rm`, record no sketch, place nothing, and end the turn naming the next link: `/tugplug:brief` to write a brief for this piece, or, when the message ends `or open the queued arc as /arc <other>`, that arc. A copy left behind would make a paperwork arc whose brief differs from the next one handed in, and the door would read that as a continuation, blocking the very fix the refusal asks for. A continuation never meets this refusal: an arc with a record is resumed, whatever its brief.

With the receipt confirmed, run `tugtool sketch record <name> --json`, which gives the sketch its id (`data.id`) and keeps the text you wrote as its first version. It comes after the opening and never before it: only the opening starts a new generation of a name that was used before, and a record made earlier would file this arc's sketch under the previous arc's id. When step 3 wrote no record, there is nothing to run.

**Then put the arc on its cycle, with one call.** A cycle is the record of a run of related work: lettered sketches, which say where it came from, and numbered entries, one brief each, each carried by the arc opened on it. Every arc is on one. `arc run` has already written the arc's opening into the arc log, which is what the placing reads, so it follows the receipt directly.

A continuation changes nothing: when the receipt says `resumed`, the arc was put on its cycle when it first opened, so run no cycle verb. Otherwise run:

```bash
tugtool cycle place <name> --brief <path> [--sketch <data.id from sketch record>] --name "<name by the rule>" --json
```

`<path>` is the path you were handed (grammar rule 1), never the copy under the arc's directory, since that is the path `/tugplug:brief` recorded. A brief that lives in another project is passed by its absolute path there. The verb finds the entry waiting for this arc on any project's cycle, looking in this project first, then the brief's, then the others on this machine, so an arc started here from a run laid out in another project lands on that run; when nothing was handed in, it is the arc's own brief, `.tug/arcs/<name>/brief.md`. Pass `--sketch` whenever `sketch record` gave you an id: the conversation's, or for a handed-in brief with no source, the one written from the brief (step 3). `--name` is used only when no cycle holds the work and the verb starts one, so give it every time. The verb also gives a new sketch its letter and sets the sketch it follows; the door chooses neither, and it never records a sketch in order to start a new letter.

The verb decides which entry the arc fills, and `data.outcome` says what it did:

- `already`: an entry already carries this arc, and nothing was written.
- `filled`: the arc took the entry that was waiting for it, one queued under its name or a free one holding its brief.
- `added`: the brief or the sketch was on a cycle with no entry free for this arc, so a new entry was added for it there.
- `started`: nothing held the work, so a cycle of one was started, with the sketch as A and the arc on entry 1.

`data.cycle` and `data.n` name the cycle and the entry. Never follow the call with another cycle write to adjust what it chose: an entry queued under another arc's name is never taken, and a refusal says why in words to relay, not a state to repair.

**The naming rule.** A cycle is named once, when it is created, from the opening sentence of its sketch A: the want that opens the sketch you just recorded. The name is the thing the work changes, as a noun phrase of two to four words in sentence case. It has no verb, uses the source's own plain words, and keeps proper nouns. It never carries an arc name, kebab-case, an id, a date, the project's name, or the words "cycle" or "work".

| Sketch A opens… | Name | What it shows |
|---|---|---|
| "Set the words Liven draws in its pictures and movies in IBM Plex instead of Apple's system typeface…" | IBM Plex typeface | The subject is kept and the verb dropped |
| "Make dockets carry a whole run of work, from one conversation to many briefs landed in order…" | Dockets of many briefs | A later sketch B leaves the name alone |
| "Stop the end-of-arc check from re-running test suites over code that has not changed…" | Remembered test runs | The name comes from the sketch, not from the arc's name `verify-memo` |

A cycle is never renamed on the door's own judgment, and a later sketch never renames one. When the user asks for a rename, run `tugtool cycle rename <cycle> --name "<the name they gave>"`.

**Cycle writes are bookkeeping, and they never stop the hand-off.** If `sketch record` or any `tugtool cycle` verb refuses, say so in one sentence with its output and carry on: the arc is open and the wheel still has it. An arc missing from its cycle can be put right by hand; a door that stopped on one would strand the arc the user asked for. The one refusal that does stop the door is `arc run`'s on a brief that already carries an arc, above: it is not a cycle write, and it comes before the arc opens, so there is no arc to strand.

That was the last thing you do. Say what happens next, and end the turn. **Ending the turn is the hand-off.** Do not wait for a rotation, do not poll `arc record`, and do not print a command for the user to click.

### 7. Say what happens next

Nothing else will speak until the arc is over, so tell the user what they are about to watch.

**Name the shape and the reason, in one sentence, every time.** One of these two forms, with the reason clause filled from step 4 — the work's own facts, never a document's wish:

> Opened `<name>` as a plain arc — <N> steps, task list written, opens at implement; <reason: decisions settled, order stated in the brief>.

> Opened `<name>` as a planned arc — brief alone, the wheel devises and reviews a plan first; <reason: two open questions decide what gets written / the parts constrain each other and no order is stated>.

The reason is what makes a wrong call correctable in one reply. A sentence that names the shape without saying why hides exactly the mistake the user would have caught.

Then, in a few sentences:

- **One card, one scroll.** Every stage runs on *this* card, on a fresh claude session, and the transcript is not cleared between them. A labelled divider marks each boundary, naming the stage, its model, and the document it opened on.
- **The stages, then a stop.** A plain arc: implement walks the task list — one step per turn, a commit per step — and audit reads the whole landed diff cold against the task list and the brief. A planned arc puts devise and review in front of those two: devise writes the plan from the brief, review reads it cold and stamps it. Either way a stage that fails writes why and stops rather than retrying, and `tugtool arc run <name>` resumes exactly there.
- **The ending is the join offer.** When the audit marks the arc, the Changes shade reveals itself on this card carrying the message the join would land, plus one receipt row saying which stages ran and on which sessions. Until then the arc's own strip says which cell it is in, so an arc still checking its work does not read as one waiting to be joined.
- **Nothing needs typing in between.** That is the claim the whole arc rests on, and it is worth stating plainly.

**Do not print a `/arc-join <name>` chip.** The shade summons itself; a chip beside it teaches the user that nothing happens until they type, which is the belief the wheel exists to retire.

## Guardrails

- **This door writes documents and ends its turn.** No worktree, no commits, no implementation, no audit, no join. Every one of those belongs to a stage of the arc.
- **No sub-agents.** Orchestrate, delegate, and work in-thread.
- **An arc's documents live at its own address.** `.tug/arcs/<name>/`, never in the working tree, and `tugtool arc documents <name>` is what reports them. Nothing is declared and nothing is asked.
- **An arc opens on a document, never on an idea.** Write the brief in this conversation first, on the user's model. `tugtool arc run <name>` needs a document to exist, and inventing one to satisfy it is inventing the decisions it was supposed to carry.
- **The documents are the shape.** A plain arc leaves a brief and a task list; a planned arc leaves the brief alone. Writing a task list beside a brief you meant as planned opens the wrong arc, and so does leaving one out of a plain one.
- **Never write a plan here.** That is the devise stage's product, judged by a stage that reads it cold, and coldness is the whole of what a planned arc buys.
- **Never lint the task list, and never grow it into a plan.** A task list that wants a plan's frame wanted the other shape, and that is step 4's decision, not a document's.
- **Ask about the design, never the process.** Bounded by the doctrine's never-ask list — nothing with a conventional default, nothing the code can answer, never "should I continue?".
- **A document never decides the kind.** A brief's Exit section, or any sentence in it about what should come next, is the brief author's expectation — not the user's instruction and not a reading of the work. Only the user's own words, or your reading of the brief's content and the code it names, decide.
- **The kind is asked about at most once**, with exactly two options, and only when step 4's first two deciders both come up empty.
- **Say which shape, and why.** The hand-off sentence carries the reason from step 4; a reason that cites a document's wish is the trip-up, not a reason.
- **Read the receipt, then end the turn.** The first rotation happens at *this* turn's end, so `arc run` is the last thing you do — but its receipt is a returned value, not a thing to wait for, and confirming it names a live session is this session's one chance to see the anchor set. Never wait on the rotation, never poll `arc record`.
- **Diagnose before re-binding.** `tugtool arc doctor <name>` reads all four of an arc's records and says which disagrees; `/arc-bind` writes one and answers nothing about the rest.
- **There is no review gate.** On a planned arc the review is a stage on its own fresh session — there is nothing here to hold and no chip to print.
- **Landing is the user's act.** The arc stops before the join, every time.
- **Never discard on your own initiative.** `tugtool arc discard` destroys work; it is named here only so that rule has somewhere to live.

## When to reach for something else

Something the user mostly wants to *look at* — a layout, a treatment, a shape whose answer is visual — belongs at the project's own `/mockup-card`, where the project has one.

**The stage skills are not among the alternatives.** `arc-devise`, `arc-review`, `arc-implement`, and `arc-audit` are stages of an arc, and each refuses to run outside one — they are internal machinery rather than doors, and there is no one-stage arc for a typed invocation to land in. A plan that exists and wants reviewing, or a ledger that exists and wants walking, is an arc that is resumed with `tugtool arc run <name>`.
