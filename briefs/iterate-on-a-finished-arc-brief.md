<!-- tug-brief: 39d41d2b -->
# Iterate on a Finished Arc from Its Card

**Purpose:** A user who wants more changes after an arc finishes should type them into the card that ran it and have every change land on that arc's branch and worktree. Today that works only when the session on the card happens to remember where the arc lives.

---

## Purpose {#purpose}

A user asked:

> Once I ask for a brief, if I decide to arc, it cuts it from main. No problem. But say I need to continue iterating (until the implementation looks good to me.) I'd like to continue on the same arc, otherwise a new arc (i.e. arc #2) would again cut from main… which does not have the changes from arc #1. Question: what does a typical sketch > brief > arc and then N iterations flow look like?

The answer we want to give is: type the request into the card that ran the arc, and it goes onto the same branch and worktree; repeat until satisfied; join once. The machinery under that answer mostly exists, but three things make it unreliable: the session on the card is told where the arc lives exactly once, the instruction to iterate is written in a skill that session never read, and the flow is in no document a user can find.

The constraint on the work is stated by the user: this must not upset the arc machinery that exists. Robust, and small.

---

## Evidence {#evidence}

**[F01] The session left on the card after an arc finishes is the audit stage's.** The wheel seats a fresh session per stage and hands the card back after the last one (`arm_hand_back`, `tugrust/crates/tugcast/src/wheel/mod.rs`); the last stage of every arc is the audit. A prompt typed after the join offer appears is answered by that session. **(verified)**

**[F02] That session is told the worktree once, in its opening prompt.** The wheel composes a `where: worktree <path> · session <id> bound · stage <stage>` line (`where_clause`, `tugrust/crates/tugcast/src/wheel/prompt.rs`). Nothing repeats it. The plugin's hooks are all `PreToolUse` (`tugplug/hooks/hooks.json`); none speaks on a typed prompt. **(verified)**

**[F03] The session's shell does not live in the worktree.** The doctrine says so itself: "A shell's cwd silently reverts to the base checkout between tool calls; a relative path is a coin flip" (`tugplug/doctrine/arc-work-doctrine.md`, *The one and only working root*). A session that has lost the `where:` line through compaction therefore edits the base checkout by default, which is the user's branch and also blocks the join. **(verified)**

**[F04] A round committed after the audit already reopens the arc correctly.** A round after the mark makes the audit stale (`AuditStaleness::Head`), takes the join offer down, and seats a re-audit on the bound card; the offer returns when it marks again. The doctrine states it under *Readiness is the audit's, and the join is a squash*, the re-audit prompt carries "a round landed after the audit" (`reaudit_clause`, `wheel/prompt.rs`), and `a_finished_run_with_a_stale_audit_rotates_the_audit` in `tugrust/crates/tugcast/src/feeds/arc.rs` tests it. **(verified by reading; not run live)**

**[F05] The instruction to iterate is in the implement skill only.** `tugplug/skills/arc-implement/SKILL.md` section 4, *Iterate (interactive)*: "The user tests and reports issues. Fix them on the worktree, run the relevant checkpoint, and commit each fix as its own round… Fix rounds are not plan steps — they get no `arc step` call." `tugplug/skills/arc-audit/SKILL.md` has no equivalent, and the doctrine, which every stage reads, has none either. The session of [F01] never loaded the implement skill. **(verified)**

**[F06] There is already a seam that appends a server-composed block to a typed message.** tugcast's dispatcher intercepts every inbound `user_message` frame and, when the line holds untold landings, appends one trailing `tug:landings` text block before the journal write (`tugrust/crates/tugcast/src/feeds/agent_supervisor/mod.rs`, the *user_message intercept*). The comment there records the rules it holds: the frame is otherwise forwarded unchanged, and "a slash command carries no block — an extra block could change how claude parses it". The guard is `!user_text.trim_start().starts_with('/') && inspected.content.is_some()`. **(verified)**

**[F07] The wheel's own prompts pass through that same dispatcher and all begin with a slash.** `frames_for` in `wheel/mod.rs` sends the stage prompt "through the dispatcher so it opens a journal row and marks the turn active exactly as a typed prompt would", and every prompt `wheel/prompt.rs` composes begins `/tugplug:arc-devise`, `/tugplug:arc-review`, `/tugplug:arc-implement` or `/tugplug:arc-audit`. So the guard of [F06] already separates a typed message from a stage's opening. **(verified)**

**[F08] A block of this kind has four readers besides the model, and each keeps its own copy of the marker.** The deck strips blocks on replay (`tugdeck/src/lib/synthesize-user-message.ts`, with `landings-block.ts` as the marker's copy); tugcode splits a block back out of a journal row (`tugcode/src/journal.ts`); `tugtool session show` swallows or renders them (`SWALLOWED_MARKERS` and `LANDINGS_MARKER` in `tugrust/crates/tugcore/src/session_transcript.rs`, which is the source of the strings); and tugcast strips them when reading other sessions (`tugrust/crates/tugcast/src/external_sessions.rs`). The landings readers key on the marker, a newline and a fixed heading together, "so a user who types the bare marker in a sentence is never cut". **(verified that each exists; each reader's exact cut was not traced)**

**[F09] The dispatcher can reach the binding.** The intercept already holds the card's `tug_session_id` and a session-ledger handle, and resolves the session's line with `line_of`. The ledger row carries `arc_name` and `project_dir` (`bound_arcs`, `tugrust/crates/tugcast/src/feeds/arc_runner.rs`), and a rotation carries the binding onto the segment it seats (`a_rotation_carries_the_arc_onto_the_segment_it_seats`, `session_ledger.rs`). **(verified that the facts are there; the exact read was not written)**

**[F10] What each block means is told to every session in the plugin's prose, by a fixed list.** `tugcode/src/spawn-config.ts` names `session-references.md`, `arc-references.md` and `landings.md` among the files it loads, and `tugplug/CLAUDE.md` lists each with a line. A block with no such file is a block the model has to guess at. **(verified)**

**[F11] No recipe covers the flow.** `docs/recipes.md` has *Resume a stopped arc*, *Join an arc* and *Work on an existing arc from this card*; none says how to ask for changes to an arc that has finished. Each recipe carries an HTML `source:` comment naming the files it was written from. **(verified)**

---

## Decisions {#decisions}

**[B01] Iteration is more rounds on the same arc, typed into its bound card. No new arc, no new state, no new verb.** [F04] shows the engine already does the right thing with a round that lands after the audit. This work makes the session reliably produce that round in the right place; it changes nothing about how an arc runs, stales, re-audits or joins.

**[B02] The binding is restated to the model on every ordinary typed message, by one trailing block tugcast composes at the seam landings already uses.** The block is new, with a marker of its own, `<!-- tug:arc -->`, and a fixed heading line. It is composed in tugcast because tugcast owns the binding, the arc's worktree and its state ([F09]), which is the same reason landings is composed there. Every message, not only the first after a compaction: nothing tells the server when the model forgot, and the block is one or two lines.

**[B03] The block is sent under exactly the guard landings holds, plus a live binding.** A message that begins with a slash, or carries no content, gets no block, so every slash command and every prompt the wheel sends is byte-for-byte what it is today ([F06], [F07]). A session with no arc bound gets no block and its frame is unchanged. This is the decision that keeps the change off the wheel's path entirely.

**[B04] The block states facts and one consequence, and asks for nothing.** It names the arc, the worktree's absolute path, and the arc's state in one word a user would recognise (running a stage, stopped, or ready to join). It then says where work belongs: changes asked for on this card are made by absolute path under that worktree, never in the base checkout, each committed as a round with `tugtool arc commit <name>`; landing is the user's. It is not an instruction to start work: a question typed on a bound card is still just a question.

**[B05] The block is composed only from facts verified at that moment, and any failure sends no block.** The worktree path is included only when it is a directory. An arc that has joined or been discarded, a binding that cannot be read, or a ledger error each produce no block and a logged warning, and the message is forwarded as typed. A typed message is never delayed, altered or dropped because this block could not be built.

**[B06] `tug:landings` stays the last block of a message.** When both are sent, the arc block goes before it. Every existing landings reader was written for a landings block at the tail ([F08]); keeping it there means none of them changes behaviour, and the arc block's readers are additions beside them.

**[B07] Every reader of [F08] learns the new marker in the same change that starts sending it.** The strings have one source, in `session_transcript.rs` beside `LANDINGS_MARKER`, with the copies in the deck and tugcode marked as copies, as landings does. Each reader keys on marker, newline and heading together. The user's row in the transcript, on replay and in `tugtool session show`, reads exactly as they typed it. A sender that ships before its readers puts the block's text in the user's mouth, which is the one way this change could be seen.

**[B08] The block is explained to every session in plugin prose.** A short file beside `landings.md`, added to the list in `tugcode/src/spawn-config.ts` and to `tugplug/CLAUDE.md` ([F10]): what the block is, that it is plumbing the user does not see, that the worktree it names is the only working root for changes to that arc, and that it is never a reason to start work, commit, or join.

**[B09] The iterate rule moves into the arc doctrine, and the two stage skills cite it.** A new doctrine section says what a seated session does when the user asks for a change outside a step: fix it on the worktree, run the checkpoint the change calls for, commit it as a round, call no `arc step`, and say what changed in a sentence. It adds what the implement skill's version leaves out: after the audit has marked, that round stales the mark and the wheel seats the re-audit by itself, so the session does nothing about the audit, the draft or the join. `arc-implement` section 4 is cut down to a citation of that section plus its own build-surface note; `arc-audit` gains a short section citing it ([F05]). The discipline has one home, as the doctrine's own preamble requires.

**[B10] A recipe, *Ask for changes before you join*, goes into `docs/recipes.md` next to *Join an arc*.** It says: type the change into the card that ran the arc; it lands on the arc as a new round; the join offer goes away while the arc checks itself again and comes back when it has; repeat; join once. It carries a `source:` comment in the file's convention ([F11]) and says plainly that a second arc is not needed and would start from main without the first arc's changes.

**[B11] The tests are the guard's four corners and the readers' round trip.** A bound session's ordinary message carries the block; a slash command, a wheel stage prompt, and an unbound session's message are byte-identical to today; a message with both blocks ends in landings; and a row replayed in the deck, split from the journal in tugcode, and printed by `tugtool session show` each shows the user's text alone. A user who types the bare marker in a sentence is not cut.

---

## Open Questions {#open-questions}

- **What becomes of the binding when the user starts a new session on a card whose arc has finished?** For a running arc that is a `card taken` stop. For a finished one it was not traced. [B03] is correct either way, since the block follows whatever the ledger says, but the answer decides what the recipe tells the user about `/clear`. Reading the ledger's handling of a new session on a bound line settles it.
- **Which state word the block uses for each condition of an arc.** The record already distinguishes running, stopped and audited; the choice is which existing reading to borrow so the block and the arc's strip never disagree. Reading how the Arcs row derives its word settles it.

---

## Non-goals {#non-goals}

- **Stacked arcs.** Cutting a second arc from the first arc's branch is a separate, larger feature, and the user ruled it out for now. The answer for someone who wants a separate second arc is to join the first.
- **A `UserPromptSubmit` hook in the plugin.** Rejected: it would spawn a process per prompt to ask the server what the server already knows at the moment it forwards the message, and it would put a second mechanism beside the one landings uses.
- **Moving the session's working directory into the worktree.** Rejected: the session, its ledger rows and its replay are keyed on the project directory, and changing that for bound cards is exactly the wide change the user asked us not to make.
- **Any change to the wheel, the audit, staleness, replay or the join.** [F04] is relied on as it stands. If a live run shows it does not hold, that is a defect to fix in its own right, not something to design around here.
- **A lighter or faster re-audit for a small follow-up change.** The re-audit a round triggers is the existing one.
- **Re-binding a card automatically.** Whatever the first open question finds, this work does not add a new way for a session to become bound.

---

## Exit {#exit}

**An arc.** The order matters only at one point: the readers of [B07] land with, or before, the sender of [B02].

- Add the marker and heading constants at their one source, and teach the four readers to strip the block, with the round-trip tests of [B11]. Nothing sends it yet, so this is invisible.
- Compose the block in tugcast from the session's binding and append it at the landings seam under the guard of [B03], before the landings block ([B06]), with the four-corner tests.
- Add the plugin prose file and wire it into the spawn list ([B08]).
- Add the doctrine section, cut the implement skill's section to a citation, and add the audit skill's ([B09]).
- Add the recipe ([B10]), with the `/clear` sentence written from what the first open question found.
- One live run on a scratch arc as the verdict: finish an arc, type a change into its card, and confirm the round lands on the arc's branch, the offer goes down, the re-audit seats, and the offer returns.
