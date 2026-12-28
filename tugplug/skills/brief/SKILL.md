---
name: brief
description: Write the conversation's settled findings and decisions as a brief — the document that says what was found and what was decided before an implementable one exists. Triggered by "write a brief", "brief this", "make a brief of this", or `/brief <cycle>/<n>` to brief a stub, an entry with no brief yet. Sharpens only when briefing a stub, and opens nothing.
argument-hint: "[path | <cycle>/<n>]"
started-by: user-or-model
may: run-commands, read, write, search, ask-user
must-not: start-subagent, edit
---

## What this is

A **brief** is the first document of a piece of work: a formal statement of what was found and what was decided, written *before* an implementable document exists. It carries findings and decisions and no execution steps — the test of a brief is whether somebody could plan from it, not whether somebody could build from it.

This skill does **one** thing: it writes the conversation you are already in as a brief, against the skeleton beside it, to one path, and ends. The sharpening — the back and forth that settled what the work is — already happened in this conversation, and it is not this skill's to do again. What is yours is the writing down. The one exception is an invocation that names a stub, an entry with no brief yet, by its address, where the conversation that settles the work has not happened yet: [Briefing a stub](#briefing-a-stub) is the only mode in which this skill sharpens.

**Read the skeleton before writing.** It is `{{plugin-dir}}/skills/brief/brief-skeleton.md`, read with `{{tool:read}}`. It is the format contract, it says which sections may be omitted when they have nothing to say, and it is deliberately unlinted — nothing will catch a brief that ignores it, which is exactly why it gets read rather than remembered.

Carry this conversation's settled calls into the document: the decisions as `[B01]…`, the observations as `[F01]…`. A brief that restates the user's opening sentence has thrown away the thing it exists to preserve.

## Where it goes

Three addresses, in order. Take the first that applies.

1. **An explicit path** — in the invocation (`/tugplug:brief docs/the-thing-brief.md`) or named in the user's prose. It wins outright, and no setting is consulted. Somebody who names a path has already answered the question.
2. **An arc's own brief**, when the user says the brief is for a named arc: `tugtool arc documents <name> --ensure` prints a `brief` address, and that is the path.
3. **Otherwise the briefs directory**, which is a setting rather than a convention:

   ```bash
   tugtool brief dir --json
   ```

   Read `dir` and `exists`. When `exists` is true, write there — no dialog.

   When `exists` is **false**, ask once, with one `{{tool:ask-user}}`: two options, **Create it** (naming the directory) and **Use a different directory** (the user types the path in the free-text row). On *Create it*, `tugtool brief dir --ensure`; on a path, write there. This is the only question this skill ever asks, and it is gated on the directory being absent, so it happens at most once per project.

**The filename** is a short kebab-case slug of the subject plus `.md` — `atom-copy-paste-fidelity-brief.md`, not `brief.md`. If that file already exists, say so and write `<slug>-2.md`; never overwrite a brief somebody already has.

### A brief for another project

The work a brief settles can belong in **another project's checkout**: a path the user named lies there, or the conversation settled work in more than one project. A checkout's root is the nearest directory at or above a path that holds a `.git` entry. One rule covers every such brief, one alone or one of several: **the cycle is this session's, and the brief is its own project's.** One conversation makes one cycle, in the project where the user asked for the work, and that cycle holds every brief it settled, wherever each one lies.

- **Write it there.** An explicit path is the address, as above. With none, it is that project's own briefs directory: run `(cd <root> && tugtool brief dir --json)` and read the answer as address 3 says.
- **Record it from here.** Record the one sketch in this session's project, and run `tugtool brief record <absolute path> --sketch <sketch> …` from this project too, never from the other root. The verb keeps the brief's record in the brief's own project and puts its entry on this conversation's cycle, marked with the project its arc runs in. Never record a second sketch there: it would start a second cycle, and the run would be split across two.
- **Commit it there**, with `tugtool commit --project <root> --paths <path relative to root>`. Briefs in several projects are one commit per repository.
- **Name it by its absolute path**, in the fence and on an `/arc` line alike. The path is how Tug knows where the arc belongs: Start on its entry, and Open in New Session on the line, each open a session in that project.

## What it does not do

No sharpening of its own, save in the address mode below. No plan, no task list, no arc, no worktree, and no file beside the brief: the sketch and the cycle it writes live in the app's own store, outside the project. No second dialog, and no question about the format, the filename, or whether to go ahead. A brief is a document, and writing one is not a decision that needs confirming — and neither is landing it, which is why the commit below asks nothing either.

`tugtool plan lint` exits 2 on a brief — "not a plan document" — and that is correct rather than a failure: a brief is detected as a non-plan by having no execution-steps section.

## Work that is more than one arc

**One arc is the default, and its steps carry the size.** Work is one arc unless a gate the user holds, separate work, or a different checkout divides it; size, phases, separate surfaces and an order between parts are steps of one arc, never reasons for a second. The `cycle` skill's *How to divide the work* is the test, and a prose request for several briefs is held to it too: when the pieces asked for fail it, write one brief and say in the hand-off which pieces it joined. **Every arc has a brief of its own.** When the settled work does divide, write one brief per arc, never one brief listing several: a brief carries one arc, and `/arc`, `tugtool cycle queue` and a stated run all refuse a second arc on a brief that already carries one. A numbered list of arcs in an Exit is a list of briefs not yet written, so write them.

- **When the pieces share findings and decisions**, write a **direction brief** first: the findings and decisions they share, with no arc of its own. Do not record it on its own. Record each piece with `--sketch <sketch> --from-brief <direction brief>`, which records the direction brief on the sketch as the pieces' link rather than as an entry, so no entry reads as ready forever. Each piece's brief carries what is its own and points at the direction brief for the rest; its Exit is its one arc.
- **When the pieces share nothing**, there is no direction brief: each is a brief of its own, recorded with the one sketch.

Give a piece `--wait <n>` only for an order the conversation states, with `n` the entry the earlier piece became, read from its `data.placed.n`. Record the pieces in the order they are meant to run, so each wait names an entry already on record.

**When a piece belongs in another project, nothing about the run changes but where its brief lies.** It is an entry on the same cycle, recorded with the same sketch, and it waits and is waited on by entry number like any other ([A brief for another project](#a-brief-for-another-project)). A direction brief lies in this session's project.

Every brief written is committed, in one commit per repository carrying the briefs and nothing else ([Land it](#land-it)), and the hand-off names them all and ends with one checked `tugarcs` fence in place of the single `/arc` line ([Hand off](#hand-off)).

### Work a brief promises and does not write now

A direction brief often promises more work than this conversation writes briefs for: a roadmap whose later stages are named and not yet settled. **Record each such piece as a stub**, an entry on the cycle with no brief yet, so the promise is on a record rather than only in the brief's prose, where nothing would ever find it:

```bash
tugtool brief stub <direction brief> "<piece, in a few words>" … [--group "<group>"] --json
```

Name each piece as its own argument, in the brief's words. Give `--group` the label the brief itself sorts the pieces under, a stage or a part of a roadmap, and record each group with its own call; give no group where the brief gives none. Never read a brief's roadmap to guess its pieces or its groups: record only what the brief names. A stub holds its cycle open, never reads ready, and is counted beside the cycle's scoped work rather than in it.

**The hand-off of a brief that promised work lists it.** After the briefs written now, list the stubs by group, each by its number on the cycle and its words; say where the brief leaves their order open, since nothing records an order it did not state; and print the command that takes one up, `/brief <cycle>/<n>`, as inline code on its own line. **Never present a cycle's count without them**: `3/3 landed` with fourteen stubs left reads as finished work, so say `3/3 landed, 14 stubs`, as `tugtool cycle show` heads it.

## Put it on a cycle

A **cycle** is the record of a run of related work: lettered **sketches**, which say where it came from, and numbered **entries**, one brief each, which an arc carries once it opens. Every brief this skill writes is an entry on a cycle, save a direction brief, which is the sketch's link. The records live in the app's own store, outside the project, so the one mark this leaves in the working tree is the id line at the top of the brief, and the commit below still carries the briefs alone.

Do it after the brief is written and before it is committed, in two moves: record the sketch, then record the brief, which puts it on its cycle in the same call.

### 1. Record the conversation's sketch

The sketch is the conversation's converged shape, in the user's words. Read *The record of where the work came from* in `{{plugin-dir}}/doctrine/arc-work-doctrine.md` before writing one: it gives the shape exactly — the `# Sketch` heading, the want in one or two plain sentences, the approach and its three to six bullets, and a last `Source:` line naming this session's full uuid (`printenv TUG_SESSION_ID`) and the turns it came from, as `tugtool session show <uuid>` numbers them — and the list of things a sketch never carries.

Pipe it to the store on stdin. It is never written to a file in the project:

```bash
tugtool sketch record --json <<'SKETCH'
# Sketch

<the want>

<the approach>

- <a part, and what it does>

Source: session <uuid>, turns <a>–<b>
SKETCH
```

`data.id` is the sketch's id. On a later brief in the same conversation, record nothing new while the direction holds: the brief comes from the sketch already on the cycle. Where the shape of that same direction has grown, keep the rewrite as a new version under the same id with `tugtool sketch record --id <sketch> --json`.

A later conversation records a sketch of its own, with no `--id`, and step 2 places it. **Where a sketch stands on its cycle is not this skill's to decide.** The verb gives it the cycle's next letter and sets it following the sketch it continues, so a second sketch is more of the same want until the user says otherwise. Never record a fresh sketch in order to start a new letter, and never pick which sketch one follows.

### 2. Record the brief and put it on its cycle

```bash
tugtool brief record <path> --sketch <sketch> [--from-brief <path>] [--cycle <id>] --name "<name by the rule>" [--propose "<reason>"] [--wait <n>]… [--note "<gate>"] --json
```

`<path>` is the brief you wrote, relative to the project root, or absolute for a brief in another project. The verb gives the brief its record and writes the brief's id line, `<!-- tug-brief: <id> -->`, as the file's first line. Leave that line where it is: it is how the brief is found again after a rename, it renders as nothing, and it is part of what the commit below lands.

Give it what the conversation states and nothing more, and the verb chooses the cycle:

- `--sketch` is the sketch from step 1, by `data.id`.
- `--from-brief` is the brief this one was written from, when the conversation started from another brief, the user handing it in or citing it.
- `--cycle` is a cycle the user named, by its id, in this conversation.
- `--name` is used only when no cycle holds the work and the verb starts one, so give it every time.

A cycle is found through the records the brief comes from, never through the session writing it: the named cycle, else the one holding the sketch, else the one holding the brief it was written from, else a new one. A brief written from one on no cycle, with no arc of its own, was written to be split into the briefs that follow it, and the verb records it on the sketch as their link rather than as an entry.

Add a `--wait` for each earlier entry whose work must land before this one's, and a `--note` for a gate that is neither an entry nor a question ("after the release"), **only when the conversation or the brief states it**. Never infer a wait from the files two briefs touch: a wait changes whether an entry reads as ready, and the order of the work is the user's statement to make.

**A gate that is a question is recorded as a spike, and the brief waits on it.** When the conversation says this work waits on something the user must see, feel or measure, the question goes on the cycle as an entry of its own. Record it once the brief is placed, on the cycle and under the letter `data.placed` gave, then make the brief's entry wait on it:

```bash
tugtool spike record "<the question>" --cycle <cycle> --from <letter> [--mockup <name> | --code <name>] [--option "<answer>"]… --json
tugtool cycle wait <cycle> <the brief's entry> <the spike's entry>
```

It blocks what waits on it until the user answers it. Record what was tried and what was found when the conversation holds it, and never choose an answer the user has not given.

**A brief whose Exit is a spike becomes that spike.** `brief record` makes it, with the brief's title for its question and the brief kept as its paper, in place of an entry an arc could run on; `data.spike` is its id. Add each answer the brief names with `tugtool spike option <id> "<answer>"`.

**A sketch you judge to be a want of its own is proposed, never declared.** When the conversation that produced this sketch set out to get something different from what the cycle's earlier sketches wanted, and not more of it, say so with `--propose "<reason>"`: one sentence on one line, at most 240 characters, in the user's words, saying what makes it a separate want. The proposal changes nothing about what the sketch follows. The user confirms it or keeps the sketch following, on the cycle's surface, and no verb of yours does either. Leave `--propose` off when you are unsure, since a sketch that follows is the ordinary case and costs the user nothing.

The verb refuses a proposal it cannot take, and refuses the whole call with it: on a cycle's first sketch, which is a want of its own already, and on a sketch whose proposal is waiting or was declined. Run the same call again without `--propose`, and say nothing of the proposal in the hand-off.

`data.brief.id` is the brief's record id, and `data.placed` says where it went: `cycle` and `name` name the cycle, `n` the entry, and `outcome` what the verb did, `added` for a new entry, `started` for a new cycle whose entry 1 it is, `already` when an entry already held it, and `linked` when the brief it was written from became the sketch's link and no entry was added. `letter` is the letter the sketch has on the cycle. Never follow the call with a cycle write of your own to adjust what it chose.

**The naming rule.** A cycle is named once, when it is created, from the opening sentence of its sketch A. The name is the thing the work changes, as a noun phrase of two to four words in sentence case. It has no verb, uses the sketch's own plain words, and keeps proper nouns. It never carries an arc name, kebab-case, an id, a date, the project's name, or the words "cycle" or "work". It is what a header and a sidebar row show, so it has to read at a glance as the subject.

| Sketch A opens… | Name | What it shows |
|---|---|---|
| "Set the words Liven draws in its pictures and movies in IBM Plex instead of Apple's system typeface…" | IBM Plex typeface | The subject is kept and the verb dropped |
| "Make dockets carry a whole run of work, from one conversation to many briefs landed in order…" | Dockets of many briefs | A later sketch B leaves the name alone |
| "Stop the end-of-arc check from re-running test suites over code that has not changed…" | Remembered test runs | The name comes from the sketch, not from an arc's name such as `verify-memo` |

**A later sketch never renames a cycle**: a name that moves while the cycle is on screen stops being the thing the user recognises. A cycle is renamed only by hand, when the user asks, with the name the user gave — `tugtool cycle rename <cycle> --name "<name>"` — and never on this skill's own judgment.

**Cycle writes are bookkeeping, and they never stop the work.** If `tugtool sketch record` or `tugtool brief record` refuses, say so in one sentence with its output and carry on: the brief is still committed and handed off. A brief without its cycle line can be put right by hand; a skill that stopped on one would lose the document the user asked for.

## Briefing a stub

`/brief <cycle>/<n>` names a stub by its cycle's id and its number, the address `brief record --wait` reads. It is the one mode in which this skill sharpens, because the conversation the brief needs has not happened yet, and it takes **two turns** with one stop between them.

The address may stand alone or inside a sentence: a Brief button leaves `/brief Write the brief for “Lists that change”, entry 18 of the Native drawing layer cycle (d26e2d9d/18).` for the user to read before sending. Either way the entry is the one `<cycle>/<n>` token in the arguments, eight hex characters, a slash and a number; the words around it are for the person, and the entry's own record, not the sentence, says what the work is.

**The first turn writes no brief.** Its first act is to take the stub up, `tugtool brief take <cycle>/<n> --json`, which marks it as being briefed by this session and answers with the work it holds (`data.text`), its group, and the brief that promised it (`data.promised_by`). Every surface showing the cycle then says `Briefing…` for the entry and offers no second Brief, for as long as this session is live or until the user presses Stop there, which interrupts this session and lets the entry go. When the verb refuses, the entry is not a stub: read it with `tugtool cycle show <cycle>`, say in one sentence what state it is in, and stop, writing nothing. Otherwise read the brief that promised it. Then say what that brief already settles for this piece, in its findings and decisions, and what it leaves open, as the questions this piece's brief has to answer; and end the turn. The conversation that follows is the sharpening, and it is the user's to lead.

**The second turn writes the brief, on the user's go.** Write it by this skill's ordinary rules, against the skeleton, with its Exit naming its one arc, and record it with the entry it fills:

```bash
tugtool brief record <path> --entry <n> --cycle <cycle> --from-brief <promising brief> --name "<name by the rule>" --json
```

The entry takes the brief and becomes an ordinary one, the stub's words becoming its label, and the sketch the promising brief came from follows by the writer's own rule, so record no sketch of your own for it. Then land it and hand off exactly as below, ending on the `/arc` line. The verb refuses an entry that is not a stub, and nothing else is to be done about that refusal than to say so.

## Land it

**Commit the brief before you present it.** This is the last act before the hand-off, and it is not optional: a brief left uncommitted straggles in the working tree, and an arc opened on it forks from the base's last commit — so the worktree the arc walks on does not have the document the arc was opened on. The user forgets this step far more often than they mean to, which is why the skill does it rather than reminding them.

The commit is one command, scoped to exactly the files you wrote and nothing else. Work that is more than one arc lands every brief it wrote, the direction brief included, in this one commit, with every path after `--paths` and a subject naming the run rather than one piece. Briefs in more than one repository are one such commit in each, `--project <root>` naming the one that is not this session's:

```bash
tugtool commit --paths <path> --message "briefs(<slug>): Add brief for <what it decides, imperative, under 50 chars>"
```

where `<slug>` is the filename's stem with a trailing `-brief` removed — the same slug the hand-off command below prints. The subject is the whole message; `tugtool commit` adds the session trailers itself, and there is no body, no `Co-Authored-By`, and no mention of AI or agents. `--paths` is what keeps this honest: the user's own inflight edits in the tree are never swept into a brief's commit, and nothing here runs raw `git`.

This works in **any** project, not only one that has arranged for it. The command is the bundle's own verb, the plugin's hook approves it, and an explicit `--paths` commit consults no session ledger — so a project with no `AGENTS.md` or `CLAUDE.md`, no settings, and no live session lands the brief exactly the same way. Nothing in a project's instructions is needed to permit it, and a project instruction saying the model never commits is about the project's code; the brief the user just asked for is the one file this skill is trusted to land.

**Two cases skip the commit, and you say which in the report.** An arc's own brief (address 2) lives under `.tug/arcs/<name>/`, which is never tracked, so there is nothing to commit. And an explicit path that lies in no checkout at all has no repository to commit to. In every other case — the briefs directory, an explicit path inside the checkout, or one inside another project's checkout, which is committed in that repository — the commit runs.

If `tugtool commit` fails, say so with its output and still hand off; a written brief with a failed commit is a brief the user can land by hand, and a swallowed failure is the straggler this section exists to prevent.

## Hand off

Name the path you wrote, the sha it landed as — the bare sha in backticks, `` `63de5762a` ``, never `commit 63de5762a` — with its project when it is another one's, and the entry it became, by number and cycle name from `data.placed` ("entry 3 of *Dockets of many briefs*"), then name the next link of the chain, an arc opened on the brief, by printing the command below, and stop. When a cycle write refused, say that instead of the entry. When the call carried a proposal and was not refused, state it on a line of its own before the command, with the letter from `data.placed` and the reason as you gave it: "Proposed: sketch B is a want of its own. <reason>" It is a question waiting on the user, and saying it there is how they learn it was asked. What happens to the brief next — an arc opened on it by `/arc`, a spike, or nothing at all — is the user's call, and the document is what makes it theirs to make. Whether that arc walks a task list or devises a plan first is the door's decision, made from the brief's content when it is handed over; this skill does not pre-empt it, and the brief's Exit section names an arc rather than a plan for that reason.

**The command goes last, on its own line, written as inline code:**

> `/arc <slug> @<path>`

where `<path>` is the file you just wrote, absolute when it lies in another project, and `<slug>` is that filename's stem with a trailing `-brief` removed — `briefs/one-door-brief.md` gives `one-door`. That is exactly the name `/arc` would derive from the path on its own, so printing it changes nothing about what the command does; what it buys is that the proposed name is **visible and editable before anything runs**, rather than something the door picks after the user has committed to the gesture.

**The backticks are load-bearing.** A command line inside them is one object — a thing to do, which a surface reading your reply can offer to run, copy, or hand somewhere else. The same characters in a fenced block are a sample of text being quoted, and the same characters bare are prose. Write one inline-code span holding the whole line and nothing else: no fence, no leading prompt character, no trailing punctuation inside the span.

Printing a line is not running one. The command is text in your reply until somebody sends it, which is the same promise the rest of this skill makes: the brief is written and landed, and what becomes of it is still the user's call.

**A brief that made a spike ends with no command line.** No arc runs on it. Name the spike by its question and its id, say whether it blocks and what waits on it, and say that the answer is the user's to give.

**More than one brief ends with a fence in place of the line.** When the work was written as several briefs, name each brief and the entry it became, and end with one `tugarcs` fence listing every piece's arc in the order it is meant to run: the arc's name (its brief's slug, as above), its brief's path, absolute for a brief in another project, and an `after` only where the conversation stated an order that differs from the list's. The fence is how the run reaches its cycle when your answer ends. There is one fence however many projects the briefs lie in, and never an `/arc` line per project beside it. Check it before you write it, with `tugtool cycle statement -` fed the fence's JSON on stdin, and write it only on `ok`: a fence naming one brief for two arcs, or a brief that already carries another arc, answers `not a valid arc statement`, and the fix is a brief of its own for the piece, never a second arc on one brief. A direction brief is never in the fence, since it has no arc of its own.
