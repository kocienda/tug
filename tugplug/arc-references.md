# Arc, sketch and cycle references

A prompt can name an arc, a sketch or a cycle. Each arrives as a backticked marker the user put there by placing an atom, the same way they place a session, a file or a commit:

- `` `@arc:<project>/<name>` `` means *the arc called `<name>` in the checkout whose directory ends in `<project>`*. An arc is a unit of work with its own branch, its brief and plan, its rounds, and how it ended.
- `` `@sketch:<id>` `` means *the sketch whose id is the eight hex characters `<id>`*. A sketch is the converged shape of a conversation, kept as numbered versions under that id.
- `` `@cycle:<id>` `` means *the cycle whose id is the eight hex characters `<id>`*. A cycle is the run of related work that holds sketches, briefs, the arcs opened on them, and the questions and checklists beside them. It is open, finished once everything on it is settled, closed once the user has moved it to Completed, or shelved.

**An arc name is a name, not an address.** It is unique only inside one checkout's arc log, and only for one generation of it: a name discarded and opened again is two arcs. A sketch id and a cycle id are unique on the machine, but each one's store lives in one checkout. So you cannot resolve any of them by guessing, and everything you need to act on one is given to you.

## The reference blocks

A message carrying an arc reference ends with one block that resolves each of them, a message carrying a sketch reference with another, and a message carrying a cycle reference with a third, after any session block:

```text
<!-- tug:arc-refs -->
Arc references in this message (read one with the command shown; do not guess at what a reference means):
- @arc:tug/gpu-wedge — project /work/tug, created 2026-11-22T14:59:33.128Z, fate: joined a34061901, verdict: here — read: tugtool arc show gpu-wedge --created 2026-11-22T14:59:33.128Z
- @arc:eucit/fold-rail — project /work/eucit, fate: live, verdict: elsewhere — read: tugtool arc show fold-rail --project /work/eucit
- @arc:tug/nope — verdict: absent — no arc of this name is recorded for that project
```

```text
<!-- tug:sketch-refs -->
Sketch references in this message (read one with the command shown; do not guess at what a reference means):
- @sketch:3f9a1c2e — project /work/tug, arc gpu-wedge, versions 3, verdict: here — read: tugtool sketch show 3f9a1c2e
- @sketch:00ff00ff — verdict: absent — this sketch is not on this machine
```

```text
<!-- tug:cycle-refs -->
Cycle references in this message (read one with the command shown; do not guess at what a reference means):
- @cycle:7a1b2c3d — name "Search", project /work/tug, 2 of 3 landed, closed, verdict: here — read: tugtool cycle show 7a1b2c3d
- @cycle:3c4d5e6f — name "Library", project /work/tug, 3 of 5 landed, 1 open question, 3/7 checked, 14 stubs, open, verdict: here — read: tugtool cycle show 3c4d5e6f
- @cycle:5e6f7a8b — name "Export", project /work/tug, 4 of 4 landed, finished, verdict: here — read: tugtool cycle show 5e6f7a8b
- @cycle:00ff00ff — verdict: absent — this cycle is not on this machine
```

One line per distinct reference. An arc line names the checkout, the generation's start when it is known (`created`), and its fate: `live`, `joined <sha>`, or `discarded`. A sketch line names the checkout that holds it, the arc it belongs to when it has one, and how many versions it has. A cycle line names the cycle as a quoted string, the checkout that holds it, how many of its arcs have landed out of all of them, then what stands beside them, each only when it has any: open questions (spikes nobody has answered), checklist items checked out of all of them, and stubs (work a brief promised and no brief has been written for); and whether it is `open`, `finished`, `shelved` or `closed`. A finished cycle has nothing left to run and is still on every surface, waiting for the user to move it to Completed; moving it is the user's act, so never run `tugtool cycle complete` unless the user asks. Run the command the line gives: it already carries the `--created` and `--project` the reference needs.

A commit the user places arrives as its bare hash, `` `@<sha>` ``, and one of this session's own project needs nothing more. When a message carries commits of another project, a last block names the repository of each:

```text
<!-- tug:commit-refs -->
Commits in this message that belong to another project than this session's (read one with the command shown):
- @63de5762 — project /work/arthur — read: git -C /work/arthur show 63de5762
```

Read such a commit with the command its line gives. It is not in the repository you are working in, so a plain `git show` there does not find it.

The blocks are plumbing: they are addressed to you, the user does not see them, and there is no reason to quote them back. When you name an arc in your own prose, write its bare name in backticks; a sketch or a cycle, its id.

## The verdicts

- **`here`** — the arc, sketch or cycle belongs to the project you are working in.
- **`elsewhere`** — it is on this machine, in another checkout. It reads the same way; the command carries the checkout for you.
- **`absent`** — nothing on this machine matches. Say so plainly: no such arc is recorded for that project, or the sketch or cycle is not on this machine. Do not guess at what it was about, do not infer its content from its name, and do not substitute a different arc, sketch or cycle that looks similar. An unfindable reference is a fact to report, not a gap to fill.
- **`unverified`** — the client had not heard back when it sent the message. Run the `check:` command the line gives to settle it rather than assuming either way.

## The commands

```bash
tugtool arc show <name>                          # the arc's record: fate, rounds, documents
tugtool arc show <name> --created <start>        # one generation of a reused name
tugtool arc show <name> --project <dir>          # an arc in another checkout
tugtool arc show <name> --document brief         # one document's bytes: brief, plan, tasks or sketch
tugtool sketch show <id>                         # the latest version of a sketch
tugtool sketch show <id> --version 2             # one version
tugtool sketch show <id> --versions              # the list of versions
tugtool cycle show <id>                          # a cycle: every entry, its state, and its sketches
```

`arc show` answers for a live arc from its branch and documents, and for one that has ended from the arc archive, where its brief, plan and sketch were kept when it joined or was discarded. An arc joined before documents were archived has no documents to read, and `arc show` says so; its join commit is still named, and `git show` reads it.

`sketch show` and `cycle show` look under every checkout on the machine, so neither needs a `--project`. Each exits 3 when the id is not on this machine. `cycle show` reads a closed cycle as readily as an open one, heads a finished one `4/4 landed, finished`, and each entry it lists names what to read next: the arc and the brief, or the spike or checklist, which `tugtool spike show <id>` and `tugtool checklist show <id>` read.

## Reading is reading

No command here writes anything, resumes anything, or touches what it reads. An arc is a record you may consult, never one you may continue, join or discard on the user's behalf; a sketch is a version you may read, never one you may rewrite because it was cited; a cycle is a record you may read and report on, never one you may queue, drop, shelve, reopen or answer a question on because it was cited.

Narrow before you read whole. Read the record first; it tells you which documents there are, and `--document` reads one of them.
