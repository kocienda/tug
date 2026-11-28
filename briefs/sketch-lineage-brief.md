<!-- tug-brief: a61c8798 -->
# Sketch Lineage: a Sketch Follows Unless the User Confirms Otherwise

**Purpose:** A cycle gains a new lettered sketch whenever a model judges that a conversation "turned in a new direction", with no rule in the record and nothing shown to the user. This brief puts the rule in the record's writer: a later sketch follows an earlier one, and stands as a want of its own only when the user confirms a proposal.

---

## Purpose {#purpose}

The user opened a session on one arc and found its cycle showing two sketches, the second with nothing joining it to the first:

> I don't understand why `tug/heroic-craft` is showing *two* sketches… Confusing as hell, really.

And, once the cause was explained:

> I'm far more concerned on the policies and procedures that made this happen, and what will happen in the future. This feels out of control.

The second sketch had been recorded by a model writing a follow-up brief, on its own reading of one sentence in the brief skill. The same will happen on every long cycle.

What the user wants instead was settled in the Cycle Progression spike, in answer to seven questions:

- Every sketch keeps a full letter.
- A sketch written in a later conversation on the same work **follows** an earlier one.
- The model may **propose** that a sketch is a want of its own, and the user **confirms**. "This is supposed to be an AI-assisted process."
- The map shows the lineage, with colour from the sketches "to tame the forest of lines".
- An old sketch standing on its own with no reason "goes": it becomes a follower.
- Nothing from another cycle is drawn.

How all of that is **drawn** is `briefs/cycle-one-surface-brief.md`, which lands first. This brief supplies what it draws: the record, the writer, the acts and the wire.

---

## Evidence {#evidence}

Line numbers are as of `b867ae02c`. Paths under `tugrust/crates/` unless they say otherwise.

**[F01] A sketch on a cycle has no link to another sketch.** `CycleSketch` in `tugarc-core/src/cycle.rs` (:145) is `letter`, `id`, `brief`, `brief_id`, `added`, `dropped`. **(verified)**

**[F02] The writer mints a letter for any sketch id it has not seen, and decides nothing else.** `add_sketch` (`cycle.rs` :626) returns the existing letter when the sketch id is already on the cycle, and otherwise takes `letter_for(record.sketches.len())` (:1752). Whether a brief gets a new sketch id at all is the caller's choice, made by passing `--id` to `tugtool sketch record` or leaving it off. **(verified)** for `add_sketch`; the callers are from a survey: `place_brief` (:1018), `place_arc_held` (:993), `tugtool cycle add-sketch` (`tugtool/src/cycle.rs` :467), and the keeper's `found_cycle` and `adopt` (`tugarc-core/src/keeper.rs` ~:783, :560).

**[F03] The rule is one sentence of skill prose, and its key word is undefined.** `tugplug/skills/brief/SKILL.md` (:69): "Where the conversation has turned in a new direction since that sketch, record a fresh one with no `--id`; it becomes the cycle's next letter." Nothing defines "direction". **(verified)**

**[F04] This is the failure L40 names.** `tuglaws/tuglaws.md` (:289): "L40. A record's rule is refused by the record's one writer." The rule here is kept by a skill and by no writer. **(verified)**

**[F05] The keeper can add letters by two routes and cannot propose anything.** Its change kinds are `CHANGE_KINDS` in `tugarc-core/src/keeper.rs` (:203): `ground-sketch`, `found-cycle`, `adopt`, `match-entry`, `remove-queued`, `pin`. `found-cycle` gives a held list a new cycle with sketch A. `adopt` maps an adopted entry's sketches onto the target cycle as new letters. `ground-sketch` writes a new version under an existing letter. **(verified)** for the list; what each does is from the survey. A test in `tugcast/src/feeds/keeper_agent.rs` asserts the keeper's prompt lists every change kind.

**[F06] `tugtool cycle check` checks the chain and nothing about sketches' standing.** `chain_breaks` (`cycle.rs` :1605) finds an entry with no brief, an entry that names no sketch, and a letter not on the cycle. `check_cycles` (:1632) adds a sketch id missing from the store and an arc carried by two entries. There is a repair precedent: the CLI test `an_old_entry_is_repaired_and_the_check_reads_the_whole_machine` (`tugtool/tests/cycle_cli.rs` :443). (Survey.)

**[F07] The store is JSON files with serde defaults.** A cycle is `<project state dir>/cycles/<id>/cycle.json`; a sketch is `sketches/<id>/sketch.json` beside one `vN.md` per version. There is no schema version and no migration list. A new optional field needs `#[serde(default)]` and nothing else. (Survey.)

**[F08] A sketch's versions are in the store and not on the wire.** `SketchRecord` (`tugarc-core/src/sketch.rs` :103) holds `versions: Vec<SketchVersion { n, at }>` (:56) and the text of each as `vN.md`. `CycleSketchWire` (`tugcast-core/src/types.rs` :1522) carries `letter`, `id`, `added`, `want`, `text`, `brief_id`, `written`, `sources` and no versions. Its TypeScript twin is `CycleSketchWire` in `tugdeck/src/lib/changeset-types.ts` (:1304). The wire is composed by `cycle_wire` in `tugcast/src/feeds/changeset.rs` (:2149) and pinned by `tugdeck/src/__tests__/fixtures/workspaces-changeset-snapshot.golden.json`. **(verified)** for `SketchVersion`; the rest is from the survey.

**[F09] No surface writes to a cycle record today.** The card's `CycleActions` (`tugdeck/src/components/arcs/arcs-card.tsx` :251) are fold and select. Its arc acts go to tugcast as control frames, `bind_arc` and `unbind_arc`. The control actions are one list in `tugcast-core/src/control.rs` (:55 on), guarded by a drift test; none of them writes a cycle. **(verified)**

**[F10] Another arc is at work in the same files.** `briefs/work-records-fixups-brief.md` (`4b293d5f9`) is being walked now and changes the record's writers in `tugarc-core`. **(verified)** from the log; what it has changed by the time this brief's arc opens is not known here.

---

## Decisions {#decisions}

### The rule

**[B01] Every sketch on a cycle has a letter, and every sketch after the first either follows an earlier one or is a want of its own.** A sketch's **want** is the sketch at the head of the line it follows: itself, when it follows nothing. Letters stay the plain run A, B, C; there are no sub-letters and no unlettered sketches. This is the user's answer "full letters", confirmed when I read it back.

**[B02] Following is the default, and the writer chooses what is followed.** When a sketch is added to a cycle that already has one, the writer records it as following: the sketch of the brief it was written from, when it was written from a brief whose sketch is on this cycle; otherwise the cycle's most recent sketch that is a want of its own and has not been dropped. No caller passes the choice and no skill makes it.

**[B03] A sketch becomes a want of its own only when the user confirms a proposal.** A proposal is a model's statement that a sketch is a want of its own, with its reason in one sentence. Confirming it removes the sketch's "follows" and keeps the reason and the time of confirming on the record. Declining it leaves the sketch following and keeps the declined proposal on the record, so the same proposal is not raised again. A cycle's first sketch is a want of its own and needs neither.

**[B04] Proposing is a model's act and confirming is the user's, and the code keeps them apart.** A model proposes through `tugtool` (the brief skill, when it records a brief) or as a keeper change. Confirming and declining exist only as acts from the two cycle surfaces. There is no `tugtool` verb for either: a verb a model can run would make "the user confirms" a sentence in a skill, which is the defect this brief is about ([F04]).

### The record and its writer

**[B05] `CycleSketch` gains three optional fields:** the letter it follows; a proposal (the reason, who proposed it, when, and whether it was declined); and, on a sketch confirmed as its own want, the reason and when it was confirmed. All three default to absent ([F07]), so every cycle on disk reads as it did.

**[B06] `add_sketch` applies [B02] and refuses the rest.** It is the one place a letter is minted ([F02]), so it is the one place the rule lives. A caller cannot ask for a sketch to be added as a want of its own. `found-cycle` and `place_arc_held` create a cycle with its first sketch and are unaffected. The keeper's `adopt` adds the adopted entry's sketches as followers, by the same rule.

**[B07] One new `tugtool` verb proposes; nothing in `tugtool` confirms.** `tugtool brief record` gains a way to carry a proposal for the sketch it places, so the brief skill states its judgment in the same call that places the brief. A standalone propose verb on `tugtool cycle` covers a proposal made later. Both refuse a proposal with no reason, one for a cycle's first sketch, and one for a sketch that is already its own want.

**[B08] `tugtool cycle check` turns an unconfirmed want into a follower.** A sketch after the first that follows nothing and carries no confirmation is the old record's shape: every second letter written before this brief. The check reports it, and the repair that already mends old records ([F06]) makes it a follower by [B02]. It keeps its letter. This is the user's "it goes", confirmed when I read it back, and it is why the surface has no drawing of a flagged sketch.

### The acts from the surfaces

**[B09] Confirm and keep-following are two new control actions.** A press on "Give it its own line" or "Keep following A" sends a control frame naming the cycle and the letter; tugcast applies it through the writer in `tugarc-core` under the cycle's lock, and the changed cycle returns on the feed like any other change. They are added to the control action list and its drift test ([F09]). They are the first acts a cycle surface writes, and they fill no prompt and send no turn.

### The keeper and the skill

**[B10] The keeper gains one change kind, propose, and is otherwise bound by the writer.** It may propose that a sketch is a want of its own, with its evidence, under the gates its other changes already pass. It cannot confirm. Its prompt lists the new kind, and `just keeper-eval` is run, since the keeper's instructions and changes are what that eval scores.

**[B11] The brief skill stops deciding.** The "new direction" sentence ([F03]) is replaced: a later brief on the same conversation's direction still records nothing new, and a rewrite still goes under the same id; a sketch for a later conversation is recorded and the writer places it. When the model judges the sketch to be a want of its own, it says so as a proposal ([B07]), and the skill's hand-off states the proposal on a line of its own, with its reason. The matching text in `tugplug/doctrine/arc-work-doctrine.md` changes with it.

### The wire

**[B12] `CycleSketchWire` carries what the surface draws:** the letter followed; the proposal, when one is pending; the reason and time of a confirmation; and the sketch's earlier versions, each with its number, its time and its whole text. The user chose to send the text: the surface opens a version whole, in place, and sketches are small. The TypeScript type and the golden fixture change with the Rust type ([F08]).

**[B13] The projection reads those fields into the read the surface already takes.** `briefs/cycle-one-surface-brief.md` promotes the surface with its lineage parts drawing nothing while the fields are absent. Here they stop being absent: each sketch's line back to its want and each want's colour come from the wire, and the two proposal buttons send the two control actions ([B09]). No drawing is added by this brief.

### The doctrine

**[B14] The rule is written into the laws.** `tuglaws/cycles.md`, under "Numbers and letters" and "The keeper", says what a letter is, what following is, who proposes and who confirms. `tuglaws/tuglaws.md` gains a law beside L40 and L41: a sketch follows unless the user confirms it as a want of its own.

---

## Open Questions {#open-questions}

- **What `work-records-fixups` leaves in `tugarc-core`** ([F10]). It is changing the same writers. The arc opened on this brief reads the tree as it finds it; if that arc has already moved a rule about sketches into a writer, [B06] builds on it and does not repeat it. This cannot be settled until that arc lands.

---

## Non-goals {#non-goals}

- **Sub-letters such as A.1, or a following sketch with no letter.** Both were drawn or proposed and the user chose full letters.
- **A reason the user types.** An earlier proposal had the writer refuse a new letter without the user's own words. The user chose the model's proposal and the user's confirmation instead.
- **A flag on an old sketch with no reason.** The user chose that it becomes a follower ([B08]), so nothing is drawn.
- **A link to a sketch on another cycle.** The user: "not in this view at all". The record gains no cross-cycle field.
- **A `tugtool` verb that confirms or declines.** Rejected by [B04].
- **Any drawing.** The seals' colour, the link on the map and the rows are `briefs/cycle-one-surface-brief.md`.
- **Merging a following sketch into the one it follows.** A sketch keeps its own text, sources and id.

---

## Exit {#exit}

**An arc**, opened after the arc on `briefs/cycle-one-surface-brief.md` has landed. The order the work has to land in:

1. The record's fields and the writer's rule ([B05], [B06]), with the check and its repair ([B08]).
2. The propose verb and the proposal on `brief record` ([B07]).
3. The two control actions ([B09]).
4. The keeper's change kind ([B10]) and the skill and doctrine text ([B11]).
5. The wire and its fixture ([B12]), then the projection and the buttons ([B13]).
6. The laws ([B14]).

Steps 1 to 4 change nothing on screen. Step 5 is where a real cycle first shows a sketch following another.
