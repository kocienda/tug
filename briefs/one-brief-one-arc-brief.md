<!-- tug-brief: 9743c976 -->
# One brief, one arc

**Purpose:** A brief was written that held six arcs, and five of them reached their cycle only as each was started. Every arc is to have a brief of its own, and a run of arcs is to be on its cycle when it is written down.

---

## Purpose {#purpose}

The user, on `liven/simple-gold`:

> 5 arcs were defines in one brief. This conttravenes my desired convention that every arc *gets its own brief*.
>
> These 5 arcs were not put on a cycle at the time they were written. Each one is getting added to the cycle at the time I kick it off. This also goes against the design of cycles & arcs.

The repair of that run in liven is not wanted here. What is wanted is that the workflow cannot go this way again.

---

## Evidence {#evidence}

**[F01] The brief skill wrote six arcs into one brief.** In session `3bfdceb0-802d-4a99-ae5e-f4e9a050c36a` (liven, turn 7, "Brief this"), the skill wrote `briefs/instant-frames-brief.md` whose Exit opens "Arcs, more than one, in the order of [B15]" and lists six pieces. Its hand-off said "the first arc should take only the first piece" and printed one `/arc` line. Read from the transcript and the brief. **(verified)**

**[F02] Nothing in the skill or the skeleton covers work larger than one arc.** `tugplug/skills/brief/brief-skeleton.md` gives the Exit as "An arc", with no rule for what to do when the settled work is several. `tugplug/skills/brief/SKILL.md` says nothing of it either. **(verified)**

**[F03] The law allows one brief to carry several arcs.** `tuglaws/cycles.md`, under the chain: "One brief may be carried by more than one entry, each with its own arc. It is rare and allowed, because a brief's work is sometimes split… *Rejected: requiring a second brief before a second arc.*" The user's convention reverses this recorded decision. **(verified)**

**[F04] The mechanism for a split already exists and went unused.** `tugtool brief record --from-brief <path>` records a brief written from another; the skill's own text says a brief "written from one on no cycle, with no arc of its own, was written to be split into the briefs that follow it, and the verb records it on the sketch as their link rather than as an entry." `--wait <n>` states the order. **(verified by reading the skill; the split path was not exercised here)**

**[F05] Only the one stated arc was queued.** The work log of liven has one `arc.queued` and one `arcs.stated` line for the cycle `cfa55083`, both from that turn's single `/arc` line. The other five pieces existed only as a numbered list in the brief's Exit, which nothing reads. When entry 1 joined, the cycle read 1 of 1 landed. **(verified)**

**[F06] The later arcs were placed as each opened.** `tugtool cycle show cfa55083 --json` shows entries 2 (`instant-load`) and 3 (`gpu-painter`) with `listed: false`, each `added` within seconds of its arc's `created`. **(verified)**

**[F07] A fence naming one brief for five arcs passes the check.** `liven/simple-gold` turn 8 ran `tugtool cycle statement` on a fence of five arcs, all with `briefs/instant-frames-brief.md`, and wrote the fence. Neither the check nor `vet` in `tugrust/crates/tugarc-core/src/statement/parse.rs` objects to a brief named twice. **(verified from the transcript; `vet` read for the rules it lists in `tuglaws/cycles.md`, not line by line)**

**[F08] Two further defects made the run worse, and each has its own brief.** The fence of [F07] never reached the cycle (`briefs/stage-session-statement-brief.md`), and `looks-check` landed on a cycle of its own because the brief was recorded a second time from inside a worktree (`briefs/worktree-brief-copy-brief.md`). Neither is this brief's work.

---

## Decisions {#decisions}

**[B01] Every arc has a brief of its own: a brief carries one arc.** This reverses the rejection in [F03], and `tuglaws/cycles.md` says so in the open, as a dated reversal carrying the user's words. One document per arc is what lets a cycle's entries say what each arc is for, and it is what makes a run queueable at writing time, since an entry is one brief.

**[B02] A brief is spent while an entry that holds it has an arc that is live or has joined.** A discarded arc frees its brief, so a brief run again after a discard is still one brief and one arc. An entry queued under an arc's name and not yet opened also holds its brief: a second name for the same brief is a second arc.

**[B03] A second arc on a spent brief is refused, not warned about.** The user: "go with hard. if it proves too odious, we can relax it back later." A warning is what the liven sessions would have written past: the model stated five arcs on one brief and the user typed the commands it printed. This is a deliberate exception to "cycle writes are bookkeeping, and they never stop the work".

**[B04] The refusal lives where it can still be answered, and never at placement.** Four places:

- `tugtool cycle statement` answers `not a valid arc statement` for a list that names one brief for two arcs, or a brief that is spent, so the model writes the briefs before it writes the fence.
- The turn-end reader applies the same rule through `vet`, so the check and the reader cannot disagree.
- `tugtool cycle queue` refuses the same.
- The `/arc` door refuses before any worktree is cut, in the verb that opens the arc and not in the skill's prose, and its answer says to write a brief for the piece.

`tugtool cycle place` never refuses on this rule. By the time an arc is placed its worktree exists, and refusing there leaves an arc on no cycle, which the chain treats as a defect.

**[B05] A refusal by the turn-end reader is drawn on the fence.** No model is watching at turn end, so a rejected statement that shows nowhere is the silent loss this work exists to end. The card's rows for the fence say the run was refused and why.

**[B06] The brief skill splits work that is more than one arc.** It writes one brief per arc, each recorded with the waits the conversation states. Where the pieces share findings and decisions, it writes a direction brief first, with no arc of its own, and records each piece with `--from-brief`; where they share nothing, there is no direction brief. Every brief it writes is committed. The hand-off for more than one brief ends with a checked `tugarcs` fence in place of the single `/arc` line.

**[B07] The skeleton's Exit says one arc.** It says that a numbered list of arcs in an Exit is a list of briefs not yet written, and that a direction brief's Exit names the briefs written from it.

**[B08] Entries already on record stay as they are.** The rule refuses new writes only. There is no migration and no rewriting of a cycle that already has two entries on one brief; the install base is zero and the records are the user's history.

**[B09] The words that ride every session change with the rule.** `tugplug/arc-statements.md`, `tugplug/work-grammar.md` and the git policy line in this checkout's `CLAUDE.md` ("commits the one brief it wrote") each state the convention as it now is.

---

## Open Questions {#open-questions}

- **Which verb the door's refusal belongs in.** The `/arc` skill opens an arc through `tugtool arc` verbs; which one cuts the worktree, and whether it already knows the brief's path at that point, was not read here. Reading `tugplug/skills/arc/SKILL.md` and the verb it calls settles it.
- **Whether the reader drops the whole statement or only the offending arcs.** A list with looped waits is refused whole today. A list naming one brief twice has no meaningful remainder, so whole refusal is the default; the plan confirms it against `state_arcs`.

---

## Non-goals {#non-goals}

- **Repairing the liven run.** The user set it aside. Its two remaining pieces will be refused on `briefs/instant-frames-brief.md` once this lands, and each then needs a brief; that is the rule working.
- **A warning in place of the refusal.** Considered and declined in [B03]. The softer variant worth returning to, if the refusal proves odious, is hard for fences and soft at the door.
- **Listing old doubles in `tugtool cycle check`.** Entries from before the rule are history, not breaks, and a check that lists them forever teaches the reader to skim it.
- **A lint for briefs.** The skeleton stays unlinted; the rule is enforced on the cycle's writes, not on the document.

---

## Exit {#exit}

**An arc.** The rule first, in `tugarc-core`: what makes a brief spent, and `vet` refusing a list that breaks it, with the check, the reader and `cycle queue` reading that one rule. Then the door's refusal before the worktree, and the fence's refused rows in the card. Then the words: the law's reversal in `tuglaws/cycles.md`, the skill and the skeleton, and the prompt files of [B09]. The law and the code land together, since a law that says one thing while the verbs allow another is the state this arc ends.
