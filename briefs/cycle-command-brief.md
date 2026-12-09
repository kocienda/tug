<!-- tug-brief: 67ef9f5d -->
# A `/cycle` command

**Purpose:** Work that is larger than one arc can already be written as several briefs on one cycle, but only by a user who knows how to ask for it in prose. Give it a command of its own.

---

## Purpose {#purpose}

A user planning a partial rewrite of his project asked how to turn one large piece of work into a cycle. Told that he could "tell Tug to brief out all of those arcs", he answered:

> when I'm happy with a Sketch, I ask Tug to "Brief this", to /tugplug:brief. Simple enough, since it's a 1:1 (i.e. 1 brief, one arc). However, for the Cycle feature, don't you think it could benefit from some sort of "Cycle this"? […] Otherwise, I'd have to know how to ask it properly (e.g. "Make it a cycle"? "Generate a cycle"?) The part you mentioned "then you can tell Tug to brief out all of those arcs" it's easier said than done.

He also said that in his earlier attempt he "had to manually enforce the guardrails to keep it on track": deciding how the work divides was his to hold by hand.

So two things are wanted: a command whose name says what it does, and a moment where the division of the work into briefs is shown to the user and agreed before anything is written.

---

## Evidence {#evidence}

**[F01] The writing of several briefs onto one cycle already exists.** `tugplug/skills/brief/SKILL.md`, under *Work that is more than one arc*, writes a direction brief when the briefs share findings, one brief per arc, records each on the one sketch's cycle with `tugtool brief record`, commits them all in one commit, and ends on a checked `tugarcs` fence that queues the run when the answer ends. **(verified, by reading the skill)**

**[F02] Nothing decides how the work divides.** The brief skill "sharpens nothing" and asks nothing but where the briefs directory is. When a conversation has not already named its briefs, the model either picks a division silently as it writes, or writes one brief. No step shows the division to the user first. **(verified, by reading the skill)**

**[F03] No command names this path.** The plugin's skills are `arc`, `arc-devise`, `arc-review`, `arc-implement`, `arc-audit`, `brief`, `draft`, `explain` and `viz`. The multi-brief path is reached only by prose that the brief skill's description happens to match. **(verified, `tugplug/skills/`)**

**[F04] A bare slash name reaches a plugin skill.** `tugdeck/src/lib/slash-supported.ts` resolves a typed leaf to its `tugplug:`-qualified skill, which is how `/arc` reaches `tugplug:arc`. A skill at `tugplug/skills/cycle/` is typed as `/cycle`. **(verified, by reading the resolver's comments; not exercised)**

**[F05] A queued run is already drawn and startable.** A stated run puts each arc on the cycle as a queued entry, the Cycles & Arcs card draws the cycle's map, and an opened ready arc has Start, which fills a Session card's prompt with the arc command, unsent (`tuglaws/cycles.md`, *Start*). **(verified, by reading the doctrine; not exercised here)**

**[F06] Three skills are model-invocable, on stated grounds.** `tugplug/CLAUDE.md` exempts `brief`, `viz` and `explain` from `disable-model-invocation` because each is asked for in prose and starts no work. **(verified)**

---

## Decisions {#decisions}

**[B01] The command is `/cycle`, singular, a new skill at `tugplug/skills/cycle/SKILL.md`.** It matches `/arc` and the phrase "cycle this". The user chose singular over `/cycles`.

**[B02] It works in two turns, with one stop between them.** The first turn proposes the briefs the work will be written as and ends. The second, after the user answers, writes them. The stop is kept even though the brief skill asks nothing, because the division is the decision the reporting user was enforcing by hand, and a wrong one costs several committed briefs to undo.

**[B03] The proposal is a list of briefs, and it is called that.** Each row is one brief and the one arc it carries: the arc's name, one line on what it delivers, and what it waits on. A direction brief is listed when the briefs share findings and decisions. Where the order has shape, the list is drawn as a diagram beside the table. The user edits the list in prose or says to go ahead; an edited list is shown again whole before anything is written.

**[B04] No new term is introduced for a part of a cycle.** Briefs and arcs are how work is divided in a cycle, and the skill, its description, the help text and the doctrine use those words and no others. In particular the word "slice" appears nowhere the user or the model reads. The user: "I'm really wary about the slippery slope of introducing it into the terminology for fear that it'll just wind up leaking out."

**[B05] The skill states how to divide the work.** Each brief's arc lands on its own and leaves the base working; each is small enough for one arc; a brief waits on another only where the conversation states that order; what several briefs share goes in a direction brief. These rules are the skill's own content, since nothing else holds them.

**[B06] The writing follows the brief skill's rules, read and not copied.** The second turn reads `${CLAUDE_PLUGIN_ROOT}/skills/brief/SKILL.md` and its skeleton and does what *Work that is more than one arc*, *Put it on a cycle*, *Land it* and *Hand off* say: the sketch recorded once, each brief recorded in run order, one commit of the briefs alone, and a checked `tugarcs` fence last. The mechanics keep one home, so the two skills cannot drift.

**[B07] Work that is one arc is said to be one arc.** When the conversation's work does not divide, the first turn says so and proposes the single brief; on the user's go it is written as the brief skill writes one, ending on the ordinary `/arc` line. A cycle of one is still a cycle, so nothing is refused.

**[B08] A bare `/cycle` with nothing settled says so and lists the cycles.** With no converged work in the conversation and no instruction in the invocation, the skill says there is nothing to write yet and prints `tugtool cycle list`, the way `/viz` with no arguments shows what it can draw. Text after the command is the instruction it works from, alongside the conversation.

**[B09] The skill is model-invocable.** It joins `brief`, `viz` and `explain` as the fourth exception in `tugplug/CLAUDE.md`. "Cycle this" and "make this a cycle" in prose reach it, which is the reporting user's complaint answered from both hands. It qualifies on the same grounds as `brief`: it writes documents where the user asked for them and opens nothing.

**[B10] It opens no arc and runs none.** The hand-off names what comes next, the fence queues the run, and starting each arc stays the user's act: Start on the card, or the arc command typed.

---

## Non-goals {#non-goals}

- **A coordinator that runs a cycle's arcs in turn by itself.** The reporting user called this an "über-coordinator". It is a separate and larger piece of work, and `tuglaws/cycles.md` holds that a surface prepares a turn and only the user sends one.
- **A change to the brief skill's behaviour.** Prose that asks for several briefs still reaches it and still writes them without a stop. `/cycle` is the named path with the agreed list in front; it does not replace the other.
- **Any Rust or deck change.** The verbs, the fence reader, the card and the slash resolver are all in place ([F01], [F04], [F05]). If the arc finds the resolver or the help listing needs a line to show the new command, that line is in scope; new machinery is not.
- **A dialog for the stop.** The list is answered in prose, since the commonest answer is an edit to it, which options cannot carry.

---

## Exit {#exit}

**An arc.** Its work, roughly in order:

- Write `tugplug/skills/cycle/SKILL.md`: the description and trigger phrases, the bare-invocation behaviour, the first turn's list and its rules, the second turn's hand to the brief skill's sections, and what the skill does not do.
- Add it to `tugplug/CLAUDE.md` as the fourth model-invocable skill, and to the one-door sentence in `tugplug/work-grammar.md` where a brief's door is named, so a session knows to reach for it when the user says the work is more than one arc.
- Record the command in `tuglaws/cycles.md` and `tuglaws/work-grammar.md`, and in the app's help content where the other commands are listed.
- Run `just tugplug-lint` and `just test-standalone`, and confirm in a scratch conversation that `/cycle` typed bare reaches the skill and that the two turns behave as [B02] and [B08] say.
