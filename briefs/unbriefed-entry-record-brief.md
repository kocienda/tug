<!-- tug-brief: 363c3c00 -->
# The unbriefed entry: its state, its verbs and its door

**Purpose:** A cycle entry that has no brief yet reads as "waiting" everywhere, its one line of text never leaves the server, and no skill tells a model that such entries exist or how to take one. This brief gives that entry a state and a name of its own, carries what the record holds to the wire, and makes the brief skill the door from the entry to its brief.

---

## Purpose {#purpose}

The cycle "Component library baseline" (`bbf92d4d`) has three entries that ran and joined and fourteen that were recorded with `tugtool brief owe`: later stages of a roadmap, each one line of text and no brief. After the third arc joined, the user was left at entry 4 "with no idea what to do next". The row showed a number and the word "Waiting", the only control was Drop, and nothing a session had said named the fourteen or how to begin one.

The user asked for a vocabulary, a depiction, an on-ramp and the model side. This brief is the half that is true without the card: the state, the words, the verbs, the wire, the skills and the doctrine. Its sibling, `briefs/unbriefed-entry-card-brief.md`, is what the user looks at, and waits on this one.

---

## Evidence {#evidence}

**[F01] An owed entry is an ordinary entry with an empty brief and an `owed` field.** `CycleEntry` in `tugrust/crates/tugarc-core/src/cycle.rs` holds `owed: Option<Owed>`, and `Owed` holds the promising brief's path and id and `piece`, the text. `owe` writes the entry listed, waiting on nothing, from the promising brief's sketch letters, and writes it again as the same entry when the same piece is named twice. `tugtool cycle show bbf92d4d --json` shows entries 4 to 17 with `"brief": ""` and no `brief_id`. **(verified)**

**[F02] Its state is derived as `waiting`, and it is never settled.** `entry_states_with` has the arm `LinkStatus::NotStarted if e.owed.is_some() => EntryState::Waiting`, and `cycle_closed` holds the cycle open for it. Nothing is stored for the state. **(verified)**

**[F03] Filling it is one call that the writer already checks.** `place_brief`, reached by `tugtool brief record <path> --owed <n>`, refuses an entry that is owed nothing and a brief that is the promising brief itself, moves `piece` into `label`, clears `owed`, and brings the new brief's sketch into the entry (test `a_brief_filling_an_owed_piece_brings_the_sketch_it_names_into_the_entry`). **(verified)**

**[F04] The wire carries none of it.** `CycleEntryWire` in `tugrust/crates/tugcast-core/src/types.rs` has no field for the promise or the piece. The composer in `tugrust/crates/tugcast/src/feeds/changeset.rs` sends `brief: ""`, no title, no label and `state: "waiting"`. The piece's text, the one fact the record holds about the entry, does not reach the deck. **(verified)**

**[F05] The CLI already tells the two apart, in a word the surfaces do not have.** `tugtool cycle show` prints the state as `owed` with `owed by <brief>: <piece>` (`tugrust/crates/tugtool/src/cycle.rs`, near line 1030), and `tugtool work open` prints `waiting` with "no brief is written for it yet" (`tugrust/crates/tugarc-core/src/open_work.rs`, `ItemKind::Owed`). So one entry is `owed` in one verb, `waiting` in another and `waiting` on the wire. **(verified)**

**[F06] The count treats a placeholder as scoped work.** `cycle show` heads the cycle `3/17 landed`. The wire has `landed`, `run_landed` and `run_total`, and the listed run counts owed entries because `owe` writes them listed. **(verified)**

**[F07] The record holds no group and no order.** The roadmap in `briefs/component-library-baseline-brief.md` sorts the fourteen into rename stages, CSS stages and floor stages, and says "The order among the owed stages is not fixed here". On the record the groups exist only as the first words of each `piece` string, and none of the fourteen waits on anything. **(verified)**

**[F08] No skill knows the verbs.** `tugplug/skills/brief/SKILL.md` and `tugplug/skills/cycle/SKILL.md` never name `brief owe` or `--owed`. The plugin's only mention is the *What remains* paragraph of `tugplug/work-grammar.md`. A model writing a direction brief has no instruction to record the work it promises, to list it at the hand-off, or to say how one is taken. **(verified by grep over `tugplug/`)**

**[F09] The doctrine does not mention the owed entry and contradicts it.** `tuglaws/cycles.md` says "An entry has exactly one brief", that `add_entry` refuses an entry with no brief, and that "A missing link is a defect in Tug, never a state a surface draws around". It also records, of a brief that led to more briefs: "It is not an entry, because an entry with no arc would read as ready forever." The owed entry landed with `tugtool work open` in `ee282a3fe`, and `cycles.md` was not changed. `tugtool cycle check` exempts it in code ("An owed piece has no brief yet, by design"). **(verified)**

**[F10] The brief skill sharpens nothing, by its own charter.** Its description ends "Sharpens nothing and opens nothing", and it writes "the conversation you are already in". An unbriefed entry has no conversation behind it yet, only one line. **(verified)**

---

## Decisions {#decisions}

**[B01] The state is `unbriefed`, and it is a state of an entry, not a new kind of thing.** An entry that has no brief yet is an unbriefed entry. `cycles.md` records that the user declined "a new term for a piece of a cycle", so nothing here coins a noun: briefs, arcs and entries stay the only parts. The word sits one rung under brief on the ladder, and what the entry holds is an idea, one line.

**[B02] The act is to brief it.** "Brief this" is already how a brief is asked for, and briefing an entry is the same act aimed at a record, so it takes no second name. The brief that the entry came from is said to have **promised** it, the word `brief owe --help` already uses.

**[B03] `owed` retires everywhere, with no alias.** It names the promising brief's debt and not what the entry needs, and beside `unbriefed` it would be a second name for one thing, which `tuglaws/work-grammar.md` forbids. `tugtool brief owe` becomes `tugtool brief promise`, `brief record --owed <n>` becomes `--entry <n>`, the record's field becomes `promise` holding the brief and `text`, and `ItemKind::Owed` and every printed "owed" follow. Records already written are brought forward on read, as `cycles.md` already provides for a field that did not exist; the install base is zero, so no old spelling is kept on the command line.

**[B04] `waiting` narrows, and the state stays derived.** `EntryState` gains `Unbriefed`: an entry that is not dropped, has no arc, and holds a promise in place of a brief. It is never ready and never settled, exactly as today. `waiting` then means only an entry that has a brief and waits on a named entry or record. An unbriefed entry that also names waits is unbriefed; its waits are shown beside it and apply once it has a brief. Nothing new is stored for the state. `ready`, `running`, `joined`, `dropped` and `queued` are unchanged.

**[B05] An entry carries an optional stored `group`.** It is a short label, free text, written by the cycle's one writer: `tugtool brief promise --group "<label>"` sets it on the entries that call adds, and a verb of `tugtool cycle` sets or clears it on entries already on record, which is how the live fourteen get theirs. The writer bounds it and refuses an empty one. It is stored because it is a statement nobody can derive, and the writer never reads a piece's text to guess one. A filled entry keeps its group as history. Open order needs no field: it is the absence of waits.

**[B06] The count is scoped work, with the unbriefed counted beside it.** `total` and `run_total` leave unbriefed entries out, and the wire and `cycle show` carry how many are unbriefed as a number of its own, so the live cycle reads `3/3` with 14 to brief. `cycle show` heads it `3/3 landed, 14 to brief`, and the cycle reference line in `tugdeck/src/lib/cycle-ref-block.ts` and its account in `tugplug/arc-references.md` say the same. Closed is untouched: an unbriefed entry still holds its cycle open.

**[B07] Nothing is recorded while an entry is being briefed.** The entry reads unbriefed until a brief is recorded for it. A mark for "taken up by this session" was considered and declined by the user: it would go stale when a session is abandoned. This also keeps [L41] simple, since no session is named.

**[B08] The wire carries what the record holds.** `CycleEntryWire` gains the promise (its text, the promising brief's path and that brief's title) and the group, and `state` may read `unbriefed`. Sketch text is already composed on the server because the deck has no filesystem; the promising brief's title is read the same way.

**[B09] The deck reads the new state in this arc, and draws it as it draws waiting.** The deck's entry type, `projectCycles` in `tugdeck/src/lib/cycle-store.ts`, `readCycle`, `cycleMayDrop` and the map's tile state take `unbriefed` so that nothing on the card is worse between this arc's join and the card arc's. The one visible gain allowed here is the row's title, which is the promise's text where there is no label. Every other change to what is drawn is the card brief's.

**[B10] The brief skill is the door, and it takes an entry's address.** `/brief <cycle>/<n>`, the address form `brief record --wait` already reads, names an unbriefed entry. The user: "we're still just writing a brief. I don't think we want [a] separate skill". With an address the skill works in two turns, as `/cycle` does. The first reads the entry with `tugtool cycle show`, reads the promising brief, says what that brief already settles for this entry and what is still open, and ends the turn having written nothing. The conversation that follows is the sharpening. On the user's go it writes the brief by its ordinary rules and records it with `--entry <n> --cycle <id> --from-brief <promising brief>`, commits, and ends on the `/arc` line. The skill's charter line changes to say that it sharpens only in this mode. An address naming an entry that is not unbriefed is answered in one sentence with the entry's state, and nothing is written.

**[B11] A model that promises work says so, and says how to take it.** The brief and cycle skills gain three rules. When a direction brief promises work that is not written now, record each with `tugtool brief promise`, with its group where the brief groups them. End the hand-off by listing the unbriefed entries by group, saying where the order is open, and printing the command that takes one. And never present a cycle's count without them.

**[B12] The prompt files carry the state to every project.** `tugplug/work-grammar.md` gains the unbriefed entry in *Work records* (the verb row, and one paragraph on the state and the door) and in *What remains*. It also gains this rule: when a join leaves a cycle with nothing ready and entries unbriefed, say so in the next answer and name the command. `tugtool work open` prints `unbriefed` for such an item and, under it, the command that briefs it. Nothing about this is written only in this checkout's `CLAUDE.md`.

**[B13] `cycles.md` is made true.** *The chain* gains the unbriefed entry as the one entry with no brief, with the reason the earlier rule gave way: a promise nobody recorded was invisible to every record. *State is derived* gains the state and the narrowed `waiting`. *Work records* gains the verbs. The line "an entry with no arc would read as ready forever" stays true of a direction brief and is cross-referenced. `tuglaws/work-grammar.md` gains `owed` under *Retired names*.

**[B14] Every rule here is the writer's.** By [L40], the promise, the group, the fill and each refusal live in `tugrust/crates/tugarc-core/src/cycle.rs`, and the skills only state them. By [L41], the door names its entry by cycle id and number, so the same write lands from any session. By [L42], the sketch a filled entry gains follows by the writer's own rule.

---

## Non-goals {#non-goals}

- **Anything the card draws beyond [B09].** The mark, the shelves, the opened row, the count's place in the header and the two Brief controls are `briefs/unbriefed-entry-card-brief.md`.
- **A separate skill for the first turn.** Declined by the user; see [B10].
- **A stored mark for a conversation in progress.** Declined by the user; see [B07].
- **Reading a brief's roadmap to find its promises or their groups.** `owe` already refuses to guess pieces from an Exit, and the same holds for groups.
- **An order among unbriefed entries.** The roadmap says the order is open. Waits can be added by the existing verb when the user states one.
- **Keeping `owe` or `--owed` as read spellings.** No receipt or ledger row was ever written under them, so the rule in `tuglaws/work-grammar.md` about durable spellings does not apply.

---

## Exit {#exit}

One arc, `unbriefed-entry-record`.

A shape for it, in the order the parts depend on each other:

1. The core: the `promise` field with bring-forward of `owed`, `EntryState::Unbriefed`, the stored group and its verb, the counts, and `cycle check`.
2. The verbs and their words: `brief promise`, `--entry`, `cycle show`, `work open`, with the CLI tests that pin them.
3. The wire and the reference line, and the deck's reading of the new state per [B09].
4. The plugin: the brief skill's address mode, the hand-off rules in the brief and cycle skills, `work-grammar.md` and `arc-references.md`.
5. The doctrine: `tuglaws/cycles.md` and `tuglaws/work-grammar.md`.
6. The live cycle: give entries 4 to 17 of `bbf92d4d` their three groups with the new verb, as the first use of it.

When it lands, the whole path works typed: `/brief bbf92d4d/4` begins the conversation and ends in a brief recorded on entry 4.
