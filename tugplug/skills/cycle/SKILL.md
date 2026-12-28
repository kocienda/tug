---
name: cycle
description: Lay out work as a cycle — propose the briefs it will be written as, one by default and more only where a gate, separate work or another checkout divides it, wait for the user's go, then write, record, commit and queue them all. Triggered by "cycle this", "make this a cycle", "make this a cycle of briefs". Opens no arc and runs none.
argument-hint: "[instruction]"
started-by: user-or-model
may: run-commands, read, write, search, ask-user
must-not: start-subagent, edit
---

## What this is

A **cycle** is the record of a run of related work: the sketch it came from, and the briefs written from that sketch, each carrying one arc. Most work is one arc, however large: its steps carry the size. Work that a reason below divides is written as several briefs on one cycle, never as one brief listing arcs.

This skill is the named path to that. It does **two** things, in two turns, with one stop between them:

1. **Propose.** Read the conversation you are already in, and show the user the list of briefs its work will be written as. Then end the turn.
2. **Write.** When the user says to go ahead, write every brief on the list, record each on the cycle, commit them in one commit per repository, and hand off with the run stated.

The stop is the point. Whether and how the work divides is the one decision that writing several briefs turns on, and a wrong division costs several committed briefs to undo. So the division is shown and agreed before anything is written, and nothing in the first turn writes a file, records a sketch, or commits.

The sharpening, the back and forth that settled what the work is, already happened in this conversation, and it is not this skill's to do again. What is yours is dividing it and writing it down.

**Text after the command is the instruction you work from**, alongside the conversation: `/cycle the import rewrite, without the settings page` narrows what the list covers and what it leaves out.

## Nothing settled yet

When the conversation holds no converged work and the invocation carries no instruction, there is nothing to divide. Say so in one sentence, then run:

```bash
tugtool cycle list
```

Show what it printed, and stop. Those are the cycles already open in this project, which is the useful thing a bare `/cycle` can show. Ask nothing, and propose nothing.

## The first turn: the list of briefs

Call it what it is: **the list of briefs**. Briefs and arcs are the only words for the parts of a cycle, here and in everything you say about it. Coin no other term for a piece of the work, not in the list's heading, not in a row, not in prose.

**One table, one row per brief.** Each row is one brief and the one arc it carries:

| # | Arc | Delivers | Why its own arc | Waits on |
|---|---|---|---|---|
| 1 | `import-reader` | The new reader parses every file, reports a bad line and stops, and the settings page imports through it: eight steps | — | — |
| 2 | `import-formats` | Imports from the two formats the user will choose between once they have used the new reader | a gate the user holds: which formats waits on using row 1 | 1 |

- **Arc** is the arc's name, a short kebab-case slug. It becomes the brief's filename stem, so `import-reader` is written as `import-reader-brief.md`, and it is the name `/arc` would take.
- **Delivers** is one line on what the project can do once that arc lands, in the user's words, and about how many steps it takes.
- **Why its own arc** is `—` on row 1, and on every other row one of the three reasons under *How to divide the work*, named and made concrete. A row that cannot fill it is not a row.
- **Waits on** names the rows whose arcs must land first, by number, or `—`.

**List a direction brief above the table when the briefs share findings and decisions.** Name it, say in one line what it holds, and say it carries no arc of its own: it is the briefs' common ground, not a piece of the work. When the briefs share nothing, there is none, and you say nothing about one.

**Draw the order when it has shape.** When the waits make more than a straight line, two arcs that can run side by side or one that several wait on, put one `tugdiagram` `flow` beside the table, one box per arc, an edge for each wait. A straight run of arcs is a table and nothing more.

End the turn with one sentence asking the user to change the list or say go. Raise no dialog: the commonest answer is an edit to the list, and options cannot carry one.

### How to divide the work

These rules are this skill's own, and nothing else holds them. Apply them before you show the list, and do not show a list that breaks one.

**Start from one brief, and make every further row earn its place.** An arc has a fixed cost, paid once: the door, a worktree, the wheel's stage rotations, an audit of the whole diff, a verify and a join. A step inside it is one turn with compaction behind it, so ten or twelve steps in one arc is ordinary, and size is never a reason to divide. A row past the first stands only on one of three reasons:

1. **A gate the user holds.** The row's decisions cannot be made until the arc before it has landed and been seen, felt or measured: a spike, a feel check, a number to read. A gate the conversation already answered is not a gate. When the gate is a question, name it in a line under the table: it is recorded as a spike on the cycle, and the row waits on it as well.
2. **Separate work.** The rows share no findings and no files, and the user wants them landed apart.
3. **A different checkout.** Its arc runs in another repository, since an arc has one worktree and one join. It is still a row of this list and an entry on this one cycle: a different checkout divides the arcs, never the cycle. Name the project in the row's reason, as "a different checkout: `webbo`".

These are **not** reasons, and a row resting on one is joined to the row before it as more steps:

- that the piece could land on its own and leave the base working;
- that it touches a different surface, layer or subsystem;
- that it comes after another piece in an order;
- that the work is large, or falls into phases or stages;
- that a smaller arc would be easier to audit or review.

Then the rules that hold for any list:

- **Each arc leaves the base working when it lands.** A brief whose arc would leave the project broken until the next one lands is half of one arc, so join it to the other half.
- **A brief waits on another only where the conversation states that order.** Never infer a wait from two briefs touching the same files: a wait decides whether an arc reads as ready, and the order is the user's to state.
- **What several briefs share goes in the direction brief**, written once, and each brief points at it for the rest. A finding repeated across three briefs is a direction brief not yet written.
- **Nothing the conversation did not settle goes on the list.** A piece the user mentioned and left open is named after the table as left out, in one line, never written as a brief.

When the conversation itself laid out several arcs before this skill was invoked, that list is a proposal like any other: hold each of its rows to the three reasons, and join the ones that fail, saying in a line which rows you joined and why.

### Work that is one arc, the usual case

Most work does not divide. Say so in a sentence and propose the single brief: a table of one row, its Delivers naming the steps it takes, and no direction brief. A cycle of one is still a cycle, so nothing is refused. On the user's go it is written exactly as one brief is written, and it ends on the ordinary `/arc` line rather than on a fence.

## Between the turns

The user answers in prose. Read the answer:

- **An edit to the list** (a row split, two joined, a wait added or removed, an arc renamed, a piece left out) is applied, and the **whole edited list is shown again**, table and all, before anything is written. End the turn there. An edited list is a new proposal, and only a go writes it.
- **A go** ("go", "go ahead", "write them", "looks right") writes the list as it was last shown.
- **A question** is answered, and the list stands until there is a go.

## The second turn: write them

The writing has one home, the brief skill, and this skill follows it rather than restating it. **Read it now**, with `{{tool:read}}`, before writing a word:

- `{{plugin-dir}}/skills/brief/SKILL.md`, the rules for writing, recording, landing and handing off briefs;
- `{{plugin-dir}}/skills/brief/brief-skeleton.md`, the format every brief is written against.

Then do what its sections say, for the list the user agreed to:

- **Where it goes** gives the directory. Each brief's filename is its row's arc name plus `-brief.md`; the direction brief's is the cycle's subject as a slug plus `-brief.md`. A row whose arc runs in another checkout has its brief in that project, and *A brief for another project* there is the whole rule for it.
- **Work that is more than one arc** gives the direction brief, one brief per row with its Exit naming its one arc, and the order the briefs are recorded in.
- **Put it on a cycle** gives the sketch, recorded once for the whole list in this session's project, and each brief recorded onto that one cycle in the list's order, one in another project by its absolute path, with `--wait` for each wait the list shows, named by the entry the earlier brief became, and each question the list names as a gate, recorded as a spike its row's entry waits on.
- **Land it** gives the commit, one per repository, carrying every brief written there and nothing else.
- **Hand off** gives the ending: each brief and the entry it became, then one `tugarcs` fence listing every arc in the list's order, whatever project each runs in, checked with `tugtool cycle statement -` before it is written.

**Work the direction brief promises and the list does not write now is recorded, not dropped.** When the agreed list leaves pieces of a roadmap for later, the brief skill's *Work a brief promises and does not write now* is the rule, and it holds here in full: record each piece as a stub with `tugtool brief stub`, with its group where the direction brief groups them; end the hand-off by listing the stubs by group, saying where their order is open, and printing `/brief <cycle>/<n>`, the command that takes one up; and never present the cycle's count without them.

**Give every arc in the fence an `after` that is its row's Waits on**, by arc name, and `[]` for a row that waits on nothing. An arc with no `after` waits on the arc listed before it, so leaving one out would add a wait the list does not show: two rows that both wait only on row 1 would run one after the other instead of side by side.

Write what the list says and nothing more. A row the user did not agree to is not written, and a wait the list does not show is not recorded. If, while writing, the conversation turns out not to hold a decision a brief needs, write the brief with what it does hold and say in the hand-off which brief is thin and why; do not stop to ask.

## What it does not do

- **It opens no arc and runs none.** The fence queues the run on its cycle, and starting each arc stays the user's act: Start on the cycle's card, or the arc command typed. Nothing here sends a turn.
- **It writes nothing in the first turn.** No file, no sketch, no record, no commit, until the user says go.
- **It sharpens nothing.** The decisions are the conversation's. A list that needs a decision the conversation never made names the gap in a line beside the table, and the user settles it in their answer.
- **It asks one dialog at most**, and only the brief skill's own: where the briefs directory is, when it does not exist. The list itself is answered in prose.
- **It does not replace the brief skill.** A request to write several briefs in prose still reaches that skill directly and writes them without a stop. This is the path with the agreed list in front.
