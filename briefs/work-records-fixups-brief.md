<!-- tug-brief: 403ed62e -->
# Work records fixups: the defects an audit found in the records, the statement and the keeper

**Purpose:** An audit of the three arcs that gave Tug its work records, its arc statement and its cycle keeper found the design sound and about a dozen defects in the code, several of which can lose a user's queue or erase a record. This brief settles how each is fixed, so more can be built on the records with confidence.

---

## Purpose {#purpose}

After `work-records` (`004bb7728`), `work-statement` (`9186e1c54`) and `cycle-keeper` (`3ef665cca`) landed, the user asked for an audit:

> Determine if the changes are actually good, not just the plan in the abstract. … Do we need to make fixups? Or, can we move on from here with confidence that the codebase is in good shape?

The answer was that the architecture is right and works on real data, and that one fixup arc is needed first. The user's reply:

> brief this! let's fix up 1–12... all these issues!

This brief is written from `briefs/work-records-brief.md`, `briefs/work-statement-brief.md` and `briefs/cycle-keeper-brief.md`. It reverses none of their decisions except where it says so.

---

## Evidence {#evidence}

The audit was three independent reviews, one per arc, each a read of the code at `3ef665cca`. A finding marked **(verified)** was also read in the code by the session that wrote this brief. One marked **(reviewer)** is a reviewer's reading of the code path: it was not reproduced, and the arc confirms it with a failing test before fixing it.

**[F01] The design works on the case it was built for.** At 2026-11-28T04:12:00Z an arc opened in liven. Twenty-one seconds later the keeper had written version 2 of sketch `2d031925` from turns 1, 9 and 10 of `liven/rotund-plaid`, marked it as written afterwards, and logged the act on cycle `bb8f39b5` with its evidence. Read from the sketch record and the cycle record. `tugarc-core`'s 658 tests pass. **(verified)**

**[F02] Two prose lines can delete a session's queue.** In `tugrust/crates/tugarc-core/src/statement.rs` (the `replaces` test near line 844), a prose statement of two or more `/arc` lines replaces the session's standing entries on a cycle whenever any one line names an arc that session already queued there. A recap such as "next up are these two" removes every other arc the session queued. **(verified)**

**[F03] Quoted and indented code is read as commands.** `command_line` in the same file trims all leading whitespace and strips `>` markers, while `fence_line` refuses a fence indented more than three spaces. So `/arc` lines in a code block nested under a list item, in an indented code block, in a blockquoted fence, or after an unclosed fence are read as a statement. With [F02], quoting an old list rewrites the queue. **(verified)**

**[F04] A copied brief takes the original's record.** `moved_if_new` in `tugrust/crates/tugarc-core/src/brief.rs` records a move whenever the id line's record has a different path, without checking that the old path is gone. After `cp` of a brief, the record follows whichever copy was resolved last, both files share one brief id, and an arc placed for the copy can fill the original's entry. **(verified)**

**[F05] A brief carrying another checkout's id line breaks `brief record`.** The id-line lookup falls back to every project's store, so a brief copied from another project resolves to the foreign record and its foreign path. **(reviewer)**

**[F06] Git runs without the shim gate.** `git_text` in `brief.rs` calls `tugcore::git_command()`, which is a plain `git` with two environment settings and no `host_tools` check. It is reached from `tugtool brief` and `tugtool cycle` verbs and from tugcast's cycle composer. Only `tugtool arc` preflights. On a Mac with no active developer directory this can raise the system modal that `CLAUDE.md` forbids. **(verified that the helper is ungated; the tugcast call path is the reviewer's)**

**[F07] The record files carry no version.** `cycle.json`, `brief.json` and `sketch.json` have no version field and none sets `deny_unknown_fields`, so a binary that does not know a field drops it on its next save. The `tugtool` on `PATH` is the app's, so a debug build and a release build of different ages already share one store. A save by the older one erases `acts`, `pins`, `taken_off` and `listed: false`, which then reads as listed. The work log writes `v` and never checks it, and a line with an unknown kind is skipped with no log line. **(verified for the missing field; the erasure is the consequence)**

**[F08] A correction can be lost.** `run_keeper` in `tugrust/crates/tugcast/src/feeds/keeper.rs` takes the pending subject and its note before it tends. When the run fails, the switch is off, or tugcast is shutting down, the note is dropped. `tugtool cycle keep --note` has already reported success and its fact is recorded, so nothing wakes the keeper for it again. **(verified)**

**[F09] A note from a terminal or a private session can never become a pin.** A pin requires evidence the model was shown, and a note with no public session behind it gives the model none to cite. **(reviewer)**

**[F10] A statement's record is keyed by session segment.** `statements/<session>.json` is read by the segment's id. After a rotation or a `/cd` fork the new segment finds no earlier statement: the old held list is orphaned and later queued as ghosts, and the keeper's take-off marks are cleared. A fence of held arcs also fails to replace an earlier held list that shares no name with it. **(reviewer)**

**[F11] "Restated word for word" rarely holds.** The stored statement has normalized brief paths and omits skipped arcs, so a list that differs only in `./` or that names one missing brief never equals itself, and a keeper take-off does not stick. An entry the user dropped by hand is added again on the next restatement. **(reviewer)**

**[F12] A reused arc name is refused for good.** `place_arc` in `tugrust/crates/tugarc-core/src/cycle.rs` (near line 915) treats any uncarried entry whose `arc_name` matches as queued for that arc, and `attach` stamps `arc_name`. An entry left by a discarded generation therefore blocks the name on any other brief, and dropping the entry does not clear it. **(verified that the match excludes neither dropped nor discarded entries)**

**[F13] One refusal settles a concern.** The keeper marks every concern's key settled after any run that completed, including a run whose sketch was refused on shape, whose change was dropped for evidence, or that asked for more after its last round. "There is always a sketch" then waits on a manual `cycle keep`. **(reviewer)**

**[F14] Some of the keeper's rules are kept only by the prompt.** `adopt` in `tugrust/crates/tugarc-core/src/keeper.rs` checks four things and leaves the rest, that the entry was stated by nobody and started after the run, to the concern that offered it and to the instructions. It clears the source cycle's sketches without checking for one the entry does not cite. `remove_queued` needs no two-lists condition. `pin` accepts any kind and any free text of any length, and there is no unpin. Transcript text is untrusted input to the model, so these are where an injection would land. The instructions and `tuglaws/cycles.md` also say the model may undo a change in the same answer, and no inverse change exists for adopt, match, remove or ground. **(reviewer)**

**[F15] Privacy fails open in two places.** A session whose privacy no instance answered for is `Privacy::Unknown`, and Unknown is written into `written_by`, `stated_by`, `created_by` and sketch sources as if public. Arc log lines are appended with no session, and tugcast's follower records an unbound line as an app-scoped fact, so a private session's arc can produce public `arc.opened`, `arc.joined` and `arc.discarded` facts. The keeper's replay tool opens an empty scratch ledger, so no session is private to it. **(reviewer)**

**[F16] The check and the reader disagree, and so do the two parsers.** `tugtool cycle statement` passes a wait loop inside one statement, which the reader then refuses whole. It also passes a path outside the checkout that the reader skips, and `../x.md` passes both and mints a brief record outside the root. The Rust and TypeScript parsers differ on `"tugarcs": 1.0`, on a lone surrogate escape, and on fences inside lists and blockquotes; with two fences in one answer the card draws both and only the last is recorded. The shared fixture covers fence bodies only. **(reviewer)**

**[F17] Wakes and ticks are dropped when a channel fills.** The keeper's wake channel and the turn-end tick channel each hold 64 and are fed with `try_send`. A dropped wake is not retried, since its fact is already recorded. The statement follower also reads the transcript's last turn rather than the turn that ended. **(reviewer)**

**[F18] Keeper failures reach only the log.** Dropped changes, refusals and failed runs are `warn!` or `eprintln!`. `cycle show` prints successes only. **(reviewer)**

**[F19] A refused placement can leave an empty cycle.** `place_arc` and `place_brief` create the cycle, add the sketch and add the entry as three writes, and a sketch not in the store or a bad wait refuses after the first. **(reviewer)**

**[F20] Decisions are made on unlocked reads in four places.** `queue_arc`'s already-queued check, `place_arc`'s read of every cycle, `attach`'s cross-cycle check and the arc sketch's id mint each run before the lock they later take. Keeper apply writes the sketch version before the cycle save. **(reviewer)**

**[F21] Paths skip the gateway in one comparison.** `is_arcs_brief` in `cycle.rs` strips the repo root from an arc-log note as raw strings, which misreads this machine's `/u/src/tug` spelling. **(reviewer)**

**[F22] Two files hold three modules each, and three files repeat one set of helpers.** `statement.rs` is the parser, the statement store and the apply pass; `keeper.rs` in `tugarc-core` is 2,693 lines. `canonical_dir`, `project_dir_of`, `mint_id`, the find functions and `records_in` are written once each in `cycle.rs`, `brief.rs` and `sketch.rs`. **(verified by size; the duplication is the reviewer's)**

**[F23] Smaller items a reviewer named.** A brief renamed before the migration never relinks. `brief record` refuses when the Briefs Directory is outside the checkout. A project opened after boot is not swept until a work log changes. Statement records are never pruned. `use-arc-statements.ts` skips its cycle subscription for good if the store is null at mount. `hold_tend` blocks with no deadline. The arc skill still branches on `cycle find --brief` being null. **(reviewer)**

---

## Decisions {#decisions}

**[B01] Prose only ever adds; only the fence replaces.** This reverses the last clause of `work-statement` [B02] and the sentence in `tugplug/arc-statements.md` that two or more command lines are read as a list that can replace. A prose line queues its arc or names it as next, and removes nothing, however many lines there are. The fence is the one form that states the whole of what remains. A recap is the commonest thing a model writes, and a rule that lets it delete work is wrong at any threshold ([F02]). `tuglaws/cycles.md` and the plugin contract say so in the same change.

**[B02] A command line counts only as top-level prose.** The reader tracks fences with their container indent and blockquote prefix, and reads no command from inside any code block, any blockquote, or text after an unclosed fence ([F03]). A line the user would not read as the model speaking is not a statement.

**[B03] Every fence in an answer is one statement, in order.** Two `tugarcs` fences in one answer are read as one list, the second continuing the first, so what the card draws is what is recorded ([F16]).

**[B04] A statement belongs to a session's line, never to a segment.** The record is keyed by the line, and `stated_by` carries the segments. A fence replaces that line's held list whether or not a name overlaps ([F10]).

**[B05] "The same list" is compared on what a list means.** Two statements are the same when their live arcs agree on name, brief and waits after normalizing. An entry the user dropped by hand is remembered as taken off for that arc and brief, as a keeper take-off is, so restating the list does not bring it back ([F11]).

**[B06] The id line moves a record only when the old path is gone.** A file carrying an id whose recorded path still exists is a copy: it gets a record of its own and a new id line. An id line is honoured only from this checkout's store ([F04], [F05]). This narrows `work-records` [B15] and leaves its two-way rename intact.

**[B07] Every git call the records make goes through the host-tools gate.** `git_text` asks `tugcore::host_tools` first and answers `None` when git is not safe to run, which is the answer its callers already handle. No new probe is written ([F06]).

**[B08] Every record file carries a version, and a binary never writes a record newer than it knows.** `cycle.json`, `brief.json` and `sketch.json` gain a version field. A record with no field is version 1. A binary that reads a higher version may read it and refuses to save it, saying which binary is too old. Fields a binary does not know are also kept across a save, so a same-version addition survives. The work log's `v` is checked, and a line that cannot be read is logged once ([F07]).

**[B09] A reused arc name is matched by generation.** `place_arc` skips an entry that is dropped or whose arc link is a discarded generation ([F12]).

**[B10] A request to keep a cycle is answered or kept.** An unanswered `cycle.keep` is derived from the work log, not held in memory, and is cleared only by a run that completed. Notes for one subject accumulate. Rust attaches the `cycle.keep` line as the evidence a pin may cite, so a note from a terminal can become a pin ([F08], [F09]).

**[B11] A concern is settled only by an answer.** A key is settled when its change was applied or when the model, having been shown the concern, returned no change for it. A refused sketch, a dropped change, an errored verb and a run that ran out of rounds leave the key open for the next wake ([F13]). The changed-evidence test of `cycle-keeper` [B04] still bounds the cost: an open key wakes a run only when a new event arrives.

**[B12] Every rule about a keeper change is kept by the writer.** `adopt`, `remove_queued` and `pin` in `tugarc-core` check their own preconditions: the full candidate test and no orphaned sketch for adopt, the two-lists condition for remove, and for a pin a known kind, a key that names an arc or a letter on the record, a length bound and a turn the model read. A pin can be removed, by the same route a note arrives. A sketch's text and a founded cycle's name are bounded. The claim that a change can be undone in the same answer is removed from the instructions and from `tuglaws/cycles.md`, since the log and a correction are the undo ([F14], L40).

**[B13] Unknown privacy is private.** Wherever a session would be written into a record or the work log, Unknown is treated as Private. Arc log lines carry the acting session, and tugcast's follower skips an arc line it cannot tie to a public session. The replay tool reads privacy from the real ledger, read-only, and refuses a private session ([F15]).

**[B14] The check accepts exactly what the reader accepts.** Wait loops, path normalization and the refusal of a path outside the checkout live in one function that the check, the reader and the TypeScript twin's fixture all run. The shared fixture gains whole-answer cases, so fence detection is held to one behaviour as well as fence bodies ([F16]).

**[B15] No wake is dropped.** A wake is coalesced by subject on the sending side, so the channel cannot fill with distinct work, and a turn-end tick names the turn that ended ([F17]).

**[B16] The keeper's last run is on the record.** The cycle keeps the outcome of its most recent run: when, whether it ran, and each change that was dropped or refused with the reason. `cycle show` prints it and the wire carries it ([F18], L31).

**[B17] A placement is checked before anything is written.** The sketch and the waits are validated before a cycle is created, and every decision in [F20] is made again under the lock that guards its write. Keeper apply writes the cycle before the sketch ([F19], [F20]).

**[B18] The two large files are split and the shared helpers are written once.** `statement.rs` becomes a parser beside its fixture, a statement store and an apply pass; `tugarc-core`'s `keeper.rs` is split along the same seams it already has. The helpers in [F22] move to one module the three stores use. This is done last, after the fixes and their tests are green, so no fix is reviewed inside a move.

**[B19] The smaller items in [F21] and [F23] are fixed in this arc.** Each is small and each is in a file the arc already opens. The one exception is statement-record pruning, which is a retention choice and is listed under Non-goals.

**[B20] Every fix lands with a test that was red before it.** For a finding marked (reviewer), that test is also the confirmation. A finding whose test cannot be made red is not a defect: it is struck from this brief with a sentence saying what the code does instead, and nothing is changed for it.

---

## Non-goals {#non-goals}

- **Reading lists stated before the feature landed.** Liven's entries 8 to 12 read as on no list because the steward's lists predate the reader. A backfill is new behaviour and its own decision.
- **New surface work.** The shade's evolution waits on the Cycle Progression spike. [B16] puts the last run on the wire and draws nothing.
- **Pruning statement records.** How long a held list is kept is a retention choice the user has not made.
- **Changing the keeper's model, prompt strategy or wake set.** Only the instructions' false claims and mismatched section names are corrected.
- **A compatibility reader for unversioned records beyond treating them as version 1.** The install base is the user's own machines.

---

## Exit {#exit}

**An arc.** The order that keeps each fix reviewable:

- The record version and field preservation first ([B08]), since every later fix writes records.
- The statement reader: prose adds only, top-level lines only, every fence, the line key, the same-list test, and the one check function with its fixture ([B01]–[B05], [B14]).
- The brief record: copies, foreign id lines, the git gate, the path gateway, the rename before migration ([B06], [B07], [B19]).
- Placement: the reused name, validate before create, decisions under the lock ([B09], [B17]).
- The keeper: kept requests, settling, writer-kept rules and unpin, privacy, wakes, the last run on the record ([B10]–[B13], [B15], [B16]).
- The split and the shared helpers last ([B18]).

`just keeper-eval` runs once at the end, since the keeper's changes and instructions are touched.
