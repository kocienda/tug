<!-- tug-brief: be67bde4 -->
# Open work, answered by the records

**Purpose:** Tug's records of briefs, arcs and cycles cannot answer "what is open in this project, in what order, and what is blocked on what"; the answer today takes six commands, the git log and the briefs' own text, and is still wrong.

---

## Purpose {#purpose}

In the Liven project the user asked a session for "everything open that has not been completed, in order". It answered from `tugtool cycle list` and missed work three times. A full audit then took reading the Exit section of all 132 briefs and matching them against the git log. The user's words: "Tug's records should have answered the question by themselves."

This brief carries the whole of that work as one arc. Three smaller repairs found in the same audit have briefs of their own and are not repeated here: `briefs/join-outranks-discard-brief.md`, `briefs/what-remains-guidance-brief.md` and `briefs/brief-record-merge-brief.md`.

---

## Evidence {#evidence}

All paths under `briefs/` and all cycle ids in this section are Liven's (`/u/src/liven`), read on 2026-12-05.

**[F01] A cycle closes on the entries it holds, never on what its briefs promise.** `cycle_closed` in `tugrust/crates/tugarc-core/src/cycle.rs` is true when every entry is joined or dropped and no sketch is pending. `briefs/instant-frames-brief.md` has an Exit of six pieces; cycle cfa55083 reads "3/3 landed, closed" and a fourth piece landed on another cycle, so pieces 5 and 6 are on no surface. `briefs/liven-diagrams-charts-brief.md` has five pieces; cycle 5140219a reads "2/2 closed" with pieces 2 to 5 unbuilt. **(verified)**

**[F02] The one-arc rule exists and nothing enforces it at the record.** "A brief carries one arc" entered `tugplug/work-grammar.md` on 2026-12-01. Both briefs of [F01] were added on 2026-12-04. `brief record` never reads a brief's Exit. **(verified)**

**[F03] A brief has no outcome.** `BriefRecord` in `tugrust/crates/tugarc-core/src/brief.rs` holds an id, paths, a title, sketches, the writing session and versions. Nothing says a brief is finished, abandoned or replaced. **(verified)**

**[F04] A part can be delivered and then retired by later work, and only the git log says so.** `briefs/tug-diagram-reference-brief.md` lists four parts. Its arc's join 8837421c delivered all four, including Insert ▸ Diagram from Tug…; `b4910762` (`liven-import`) then removed that command on purpose, "which Import replaces". The cycle's "1/1 closed" is right, and reaching that verdict took reading two commits. **(verified)**

**[F05] Briefs on disk have no record and no listing shows them.** Liven has 132 files in `briefs/`; `tugtool brief list` shows 76. `brief record <path>` adopts one file. Nothing lists the 56 without a record. **(verified)**

**[F06] The skeleton offers a spike as an Exit, and a cycle cannot hold one.** `tugplug/skills/brief/brief-skeleton.md` names "A design spike" among a brief's four exits. `entry_states` derives every entry's state from the arc log, so an entry whose work is a spike reads "ready" or "waiting" for ever, and a session reading the cycle offers `/arc` for it. `briefs/liven-lighting-plan-brief.md` read "ready" after its spike closed and could be cleared only by `cycle drop`, which means "will never run". `briefs/liven-individual-up-close-brief.md` (cycle 9c4c8ecf) and `briefs/liven-face-swoop-brief.md` (cycle 96ffc357) are in the same state now. **(verified)**

**[F07] A project can already say whether a spike is open.** Liven keeps `spikes/<name>/spike.toml` with `state = "open"` or `"closed"`, and `liven spike --list` reads them. Tug has no notion of a spike and reads none of it. **(verified)**

**[F08] A wait can name only an entry of the same cycle.** `CycleEntry.waits` is a list of entry numbers; `note` is "free text, for a gate that is not an entry", and no state reads it. Two shapes follow. On 96ffc357, entry 6's note named three briefs that are entries 1 to 3 of that cycle while its waits were empty, so it read "ready" with one of them running: the wait could have been recorded and nothing compared the two. On the shelved cycle b74bface, sixteen entries carry notes such as "after the groundwork of sketch fce767f1 lands", which a wait cannot say at all. **(verified)**

**[F09] No one reading answers the question.** `cycle list` omits closed and shelved cycles; `arc list` shows running arcs only; `brief list` shows recorded briefs only; open spikes are in none. **(verified)**

---

## Decisions {#decisions}

**[B01] A brief's record carries its outcome, set by a verb.** The outcome is one of open, done, wontfix, or replaced by a named arc or brief. `tugtool brief settle <id>` sets it, and it is a stored fact, as an entry's hand drop is, because only the user knows it. A brief with a joined arc and nothing owed reads done without being told. This is what lets the 56 older briefs of [F05] be adopted and closed, and what records the retirement of [F04].

**[B02] Unrecorded briefs are listed, and adopted one at a time.** `brief list --unrecorded` names every file in the briefs directory that has no record. Adoption stays `brief record`, followed by `brief settle` where the brief is finished. There is no bulk adopt: each file's outcome is a judgment, and a pass that marked 56 briefs done would be the confident wrong answer this work exists to remove.

**[B03] A piece a brief promises and no entry carries is an owed entry.** It is an ordinary entry whose brief is not written yet, and `chain_breaks` stops reporting it as broken. An owed entry names the brief that promised it and the piece in a few words, has no brief of its own, and holds its cycle open exactly as a pending sketch does. It becomes an ordinary entry when a brief is written for the piece, and is dropped like any other. This keeps "a brief carries one arc" true while giving the briefs of [F01] a place to put pieces 5 and 6.

**[B04] `brief record` reads the Exit's kind from its opening bold phrase, and refuses nothing.** The four kinds are the skeleton's: an arc, a spike, a wontfix, the briefs written from it. Every brief written from the skeleton opens its Exit that way, so no brief needs a new mark; an Exit that cannot be read has kind unknown, which [B08] reports. `tugtool brief owe <id> "<piece>"…` records the unbuilt pieces of a brief that promised several as owed entries. It is the user's or a session's statement: nothing counts list items to guess at pieces.

**[B05] An entry may be carried by a spike, and the project says how a spike is read.** An entry's kind is arc or spike, taken from its brief's Exit. `.tugtool/config.toml` declares where spikes live and which key holds their state, so the plugin and the binaries name no project's layout ([F07] is Liven's declaration, not Tug's). A spike entry reads open or closed, never ready, a closed spike counts as landed, and `/arc` and a stated run refuse it. A project that declares nothing settles a spike entry by hand with `brief settle`.

**[B06] A wait can name a record outside the cycle.** Beside an entry number, a wait may name a brief, an entry of another cycle, or a sketch, and it is met when that record's work has landed. The `tugarcs` fence's `after` takes the same names. `note` stays, for a gate that is truly not a record ("after you approve the sheet"), and an entry with a note is never shown as plainly ready: it reads ready with its note beside it.

**[B07] One command answers the question: `tugtool work open`.** It lists, for the checkout, every open item in the order the waits give, each with what it is blocked on: entries on open cycles, entries on shelved cycles marked as shelved, owed entries, recorded briefs whose outcome is open and that no entry holds, unrecorded briefs, running arcs, and open spikes. Entries of a shelved cycle sort after everything unshelved. `--json` carries the same. The name is a working title; the user's word wins.

**[B08] The command reports its own doubts, in the same output.** A note that names a brief or an entry its waits do not carry, a brief whose Exit kind is unknown or disagrees with its entry, and a brief recorded twice are each one line under the list. A project that declares no spike reader has its spike entries listed as not checked, never left out.

**[B09] State stays derived wherever a log already says it.** An entry's joined, running and dropped-by-discard states come from the arc log on every read, as now. The stored facts this work adds are the ones only the user knows: a brief's outcome, an owed piece, and a wait on another record.

**[B10] The prompt names the command.** The *What remains* section of `tugplug/work-grammar.md` replaces its hand reading with `tugtool work open`, in the same arc, and keeps its rules on what a closed cycle proves and on saying what was not checked.

---

## Open Questions {#open-questions}

- The spelling of the spike declaration in `.tugtool/config.toml` ([B05]): a glob and a key, or a command that lists. Liven's `spikes/*/spike.toml` and its `state` key are the case to fit; the arc settles it there.

---

## Non-goals {#non-goals}

- **Parsing a brief's parts.** Whether an arc delivered every bullet of its brief's Exit is the audit stage's question, read cold against the diff. The records hold pieces that are arcs or spikes, not the parts inside one.
- **A spike runner in Tug.** Tug reads a project's spike state; opening, drawing and closing a spike stay the project's.
- **Replacing `cycle show` and `cycle list`.** They answer for one cycle and for the open ones. `work open` reads across them.
- **Reading git to decide a brief is done.** The git log is how the audit was done by hand; the point is that the records say it.

---

## Exit {#exit}

**An arc.** Its parts, in the order they stand on each other:

- The stored facts in `tugarc-core`: a brief's outcome and `brief settle`, the Exit's kind read at `brief record`, `brief list --unrecorded` ([B01], [B02], [B04]).
- The entry's new shapes: owed entries with `brief owe`, spike entries with the project's declared reader, waits that name another record, and `entry_states` and `cycle_closed` reading all three ([B03], [B05], [B06]).
- `tugtool work open` over those records, with its doubts ([B07], [B08]), and the `tugarcs` fence's `after` taking the new names.
- The prompt's line ([B10]).

It is checked last against Liven's own records: `work open` there lists pieces 5 and 6 of the Instant frames brief once owed, the two spike entries as spikes, and the 56 unrecorded briefs.
