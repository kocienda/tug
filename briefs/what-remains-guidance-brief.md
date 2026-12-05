<!-- tug-brief: 675aff73 -->
# Where the answer to "what remains?" comes from

**Purpose:** A session asked what work is still open answers from cycle state with confidence, and nothing in its instructions says that a closed cycle is not proof that a brief is finished.

---

## Purpose {#purpose}

In the Liven project the user asked a session for "everything open that has not been completed, in order". It answered from `tugtool cycle list` and missed work three times; the user found each straggler by hand, and a full audit meant reading the Exit section of 132 briefs against the git log. The records will gain what they lack in other work. Until then, and after, a session needs to be told where this answer comes from and what it must say it did not check.

---

## Evidence {#evidence}

**[F01] No prompt file addresses the question.** A search of the plugin's prompt files for "what remains", "what is open" and "closed cycle" finds one hit, in `tugplug/arc-statements.md`, about restating a stated run. `tugplug/work-grammar.md` lists the cycle verbs and says nothing about what a cycle's state proves. **(verified)**

**[F02] A cycle closes when the entries it holds are settled, whatever its briefs promise.** `cycle_closed` in `tugrust/crates/tugarc-core/src/cycle.rs` reads entries and pending sketches only. Liven's cycle cfa55083 reads "3/3 landed, closed" while `briefs/instant-frames-brief.md` names six pieces, two of them on no cycle. **(verified)**

**[F03] `cycle list` hides what a full answer needs.** It omits closed and shelved cycles; Liven's shelved cycle b74bface holds sixteen unstarted entries. `arc list` shows running arcs only. `brief list` shows recorded briefs only: 76 of Liven's 132. **(verified)**

**[F04] An entry's state can be wrong or incomplete in known ways.** An entry reads "ready" while its note names a gate its waits do not carry (cycle 96ffc357, entry 6, as first recorded). An entry whose brief exits as a spike reads "ready" and can never be opened with `/arc` (cycle 9c4c8ecf, entry 2). **(verified)**

---

## Decisions {#decisions}

**[B01] The guidance is one section of `tugplug/work-grammar.md`, under Work records.** It is true on every project, so it ships in the prompt, and it belongs beside the table of record verbs it qualifies. This checkout's `CLAUDE.md` gains nothing.

**[B02] It states what each record proves and no more.** A closed cycle proves that every arc queued on it landed or was dropped. It does not prove that a brief's Exit was delivered, that every brief is recorded, or that a "ready" entry can start. An entry's note is read beside its state, since a gate may be written only there.

**[B03] It names the reading that answers the question today.** Every cycle, open, shelved and closed (`cycle list --all`, then `cycle show` on any that is not closed and on any whose brief names more than one piece); the briefs directory against `brief list`, for files with no record; each open brief's Exit against the arcs that joined on it; `arc list` for what is running. A brief whose Exit is a spike or a wontfix is read from its own text and the project's history, because no record holds its outcome.

**[B04] It requires the answer to say what was not checked.** A session that read only cycle state says so in the answer, in a sentence, and never presents a partial reading as the whole. This is the rule that would have turned three confident misses into one honest caveat.

**[B05] It is written so that a single command can replace [B03] without the rest moving.** When the records gain a verb that answers the question whole, [B03] becomes one line naming it; [B02] and [B04] stand as written.

---

## Non-goals {#non-goals}

- **Any change to the records or the verbs.** This is prose in a prompt file. The record changes are in `briefs/open-work-accounting-brief.md`.
- **A skill for the question.** A skill is reached by a gesture; this question arrives in prose in the middle of other work, so the rule has to be in the prompt every session carries.

---

## Exit {#exit}

**An arc.** One new section in `tugplug/work-grammar.md`, and the line for that file in `tugplug/CLAUDE.md` extended to name it. The plugin lint and the standalone suite are the check.
