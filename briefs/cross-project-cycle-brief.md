<!-- tug-brief: 884fc533 -->
# A cycle that spans two projects

**Purpose:** A user who asks for one cycle whose work lies in two projects gets two loose `/arc` commands instead, and the menu on each command offers a project where the arc would land in the wrong repository.

---

## Purpose {#purpose}

Tito Ciuro reported this on 2026-12-26, from an arthur session whose work began in webbo-ci (the Meerkat suites) and finished in arthur:

> I asked for a "Cycle this", and I saw two arc commands. I was expecting a cycle with A > 1 > 2: 1: Meerkat work; 2: Arthur work dependent on 1. Instead, I saw two arcs commands. Expected?

Then, on the context menu of the Meerkat `/arc` line, which offered **Open in New Session in webbo-ci** and **Open in New Session in arthur**:

> if I ran it on an Arthur session it'd fail. So the real and only option for the Meerkat /arc to succeed is to run in a webbo-ci session. Shouldn't the option "Session in arthur" not be shown?

---

## Evidence {#evidence}

Findings marked *reproduced* were run with the installed `tugtool` against two scratch repositories, `arthur` and `webbo`, with the data directory redirected. The transcript Tito attached did not come through with the mail, so [F05] is inference.

**[F01] A cycle entry cannot hold a brief from another checkout.** `brief record` and `cycle queue`, run in arthur on webbo's brief by its absolute path, both exit 3 with "the brief is named relative to the project root". The guard is `relative_brief` in `tugrust/crates/tugarc-core/src/cycle.rs`. `CycleEntry` has no field for a project; only the arc link, `CycleArc`, has one. Reproduced. **(verified)**

**[F02] A stated run cannot name a brief from another checkout.** `tugtool cycle statement -` answers `ok: 1 arc` for a two-arc list and warns that the other arc is "outside the checkout, left out". The rule is `outside_checkout` in `tugrust/crates/tugarc-core/src/statement/parse.rs`, with a twin, `outsideCheckout`, in `tugdeck/src/lib/arc-statement.ts`. Reproduced. **(verified)**

**[F03] The brief skill sends the two briefs to two cycles.** *A brief for another project* in `tugplug/skills/brief/SKILL.md` has the sketch and the brief recorded from the other project's root, so each project starts a cycle of its own. The cycle skill names "a different checkout" as a reason to divide work and says nothing about where the records then go. **(verified, by reading)**

**[F04] The skill's stated refusal does not happen.** The same section says `--sketch` naming a sketch recorded in another checkout is refused. It was accepted: `brief record` in webbo with arthur's sketch started a cycle there. Reproduced. **(verified)**

**[F05] The two `/arc` lines are what F01 to F03 leave the model to print.** With no cycle that can hold both and no list that can name both, a command line per project is the only hand-off left. This is inference; the transcript of Tito's session would confirm it.

**[F06] Placement already crosses projects, one way.** `place_arc` in `tugrust/crates/tugarc-core/src/cycle.rs` puts an arc opened in one project on a cycle in the brief's project, and links it with the arc's own `project`; state is then read from that project's arc log. It looks in the arc's project and the brief's project and nowhere else. An arc opened in webbo on webbo's brief would therefore not find an entry on arthur's cycle. **(verified, by reading)**

**[F07] The menu always offers the origin project.** `slashCommandMenuEntries` in `tugdeck/src/lib/annotator/registry.ts` adds a second Open in New Session row for the card's own project whenever the command names another one. This was deliberate, in the commit that opens a new card on the project a command names, `b062ef61d`, and `tests/app-test/at0560-run-brief-other-project.test.ts` asserts both rows. **(verified)**

**[F08] The wrong row does not fail at placement; it puts the arc in the wrong repository.** An arc created in arthur and placed on webbo's brief got a worktree in arthur and was added to webbo's cycle as an extra entry, with exit 0. Run in This Session leads to the same place, since it sends the command to the arthur session. The placement was reproduced; the `/arc` door itself was not run. **(verified, for the placement)**

**[F09] A refused `brief record` rewrites the other project's brief.** Run in arthur on webbo's recorded and committed brief, it exits 3, and the file's id line has changed from `89169c0c` to `23b19bba`. `record` in `tugrust/crates/tugarc-core/src/brief.rs` mints a record and writes the id line before the cycle code reaches the guard in F01. Reproduced. **(verified)**

**[F10] A wait on another project's brief never clears.** With two entries in arthur waiting on the same webbo work, one by `brief:<id>` and one by `<cycle>/<n>`, landing the webbo arc turned the second `ready` and left the first `waiting`. `Wait::Brief` in `tugrust/crates/tugarc-core/src/waits.rs` asks `standing` with the waiting checkout's cycles, and `standing` keeps only cycles of the brief's project, so nothing matches. Reproduced. **(verified)**

**[F11] A wait cannot name another project's brief by path.** `--wait brief:<absolute path>` is refused with "no brief is recorded as", though the brief is recorded in its own project. Reproduced. **(verified)**

**[F12] Start always opens the cycle's project.** `useCycleHosting` in `tugdeck/src/components/arcs/cycle-hosting.tsx` passes `read.projectDir`, the cycle's, for every entry. **(verified, by reading)**

---

## Decisions {#decisions}

**[B01] One cycle holds work in several projects, and it lives in the project where the user asked for it.** The cycle is the record of one conversation's work, and that conversation happened in one place. Mirroring it into each project would make two records that can disagree.

**[B02] Each entry knows its project.** An entry whose brief is in another checkout records that checkout beside the brief's id. An entry with none belongs to the cycle's project, so existing records read unchanged. Every reader that turns an entry's brief into a file, a title or a command resolves it against the entry's project.

**[B03] A brief is recorded and committed in its own project's store, always.** The entry points at that record; it never mints a second one. This keeps the settled rule that an id line is answered only by the checkout the file is in, and it is what F09 breaks today.

**[B04] `brief record`, `cycle queue` and a stated run accept a brief in another checkout by its absolute path.** The verb finds the brief's checkout and applies B02 and B03. A path in no checkout is still refused, and so is a file that is not there. The Rust reader and the deck's parser change together, since they are meant to accept the same lists.

**[B05] A refused call changes nothing.** `brief record` settles every refusal before it mints a record or writes an id line, in this project or another.

**[B06] An arc opened in a project finds its entry on any project's cycle.** Placement matches the brief by record id, looking first in the arc's project, then the brief's, then the other projects on the machine. The rules that pick an entry on a cycle do not change, and neither does the placement F06 describes.

**[B07] A wait is met by the work, wherever its cycle is.** A brief in another project counts as landed when the entry that carries it has joined, on whichever cycle holds it. `brief:<absolute path>` is accepted and stored by id.

**[B08] Start opens the entry's project.** The command it leaves in the composer names the brief so that it resolves there.

**[B09] An `/arc` whose brief is in another project offers one run: Open in New Session in that project.** The origin project's row and Run in This Session are both left out, because each would open the arc in the wrong repository (F08). The rest of the menu stays. This reverses part of the decision in `b062ef61d` for `/arc` alone; every other command keeps all its rows, since a command like a review can sensibly run in either place. The reversal is stated in the commit, in the comment in `registry.ts` that says no argument affects a run row, and in the tests that assert the two rows.

**[B10] The skills state one rule.** The brief and cycle skills record the sketch once, in the session's project, record each brief onto that one cycle, commit each brief in its own repository, and end on one checked `tugarcs` fence. The claim in F04 goes. One commit per repository replaces "one commit" where the briefs lie in more than one.

---

## Open Questions {#open-questions}

- Whether the cycle keeper needs a change of its own. It moves work that landed on a cycle of its own onto the run it belongs to, and that rule was written for one project's cycles. Reading `tugrust/crates/tugarc-core/src/keeper/` against B06 settles it; if its instructions, concerns or changes move, `just keeper-eval` runs.

---

## Non-goals {#non-goals}

- **Hiding the origin row for every command.** Only `/arc` is tied to the repository its brief is in.
- **Refusing an arc opened in one project on another's brief.** `tug-site` does this on purpose with briefs from `tug`, and typing or inserting the command still does it. Only the menu stops offering it.
- **Linked twin cycles, one per project.** The user would read half the run in each, and the count on either would be wrong.
- **An arc that spans two repositories.** Each arc keeps one worktree and one join.
- **Repairing cycles already split across two projects.**

---

## Exit {#exit}

One arc in this checkout, `cross-project-cycle`. Its steps, roughly in order:

1. Make a refused `brief record` leave every file and record as it was (B05), with a test that repeats F09.
2. Make a wait on another project's brief clear, and accept one by path (B07), with a test that repeats F10.
3. Give an entry its project, and have `brief record` and `cycle queue` accept a brief elsewhere (B02 to B04).
4. Accept one in a stated run, in the Rust reader and the deck's parser together (B04).
5. Find an entry on another project's cycle when an arc opens, and settle the keeper question (B06).
6. Carry the entry's project through the feed to the card: its brief link, its title and Start (B02, B08).
7. Leave only the right run row on an `/arc` line (B09), updating `tests/app-test/at0560-run-brief-other-project.test.ts` and the registry test.
8. Rewrite the two skills' rules and `tuglaws/cycles.md` (B10).

It is done when Tito's case works from end to end: "Cycle this" in one project, with work in two, gives one cycle with entry 2 waiting on entry 1; Start on entry 1 opens a session in the other project; and landing that arc makes entry 2 ready.
