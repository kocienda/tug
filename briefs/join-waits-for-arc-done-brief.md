<!-- tug-brief: a9c53068 -->
# The join waits for the arc to be done

**Purpose:** An arc's join is offered, and admitted, while the arc's wheel is still live. A join made in that window lands the work and then the still-running arc reopens itself as an empty copy, with a session auditing nothing.

---

## Purpose {#purpose}

The user's report: "I join the arc, and then the session continues to work, and then gets all confused, because the arc has already been joined, and the state is just completely messed up. This cannot be allowed to happen. We cannot present the opportunity for a session to join its arc until all the work in the session is done."

It has happened more than once. The instance investigated is `liven-script-refinements` in the Liven checkout on 2026-12-03, where a join pressed seconds after the audit signed off was followed by a second audit session seated on a recreated, empty arc of the same name.

---

## Evidence {#evidence}

**[F01] The timeline of the failure.** Read from Liven's arc log, the join's oplog entry 218 and the two audit sessions' transcripts. 17:17:34.395 `audited` is written by the audit stage, mid-turn. About 17:17:43 the audit session's turn ends. No `arc-done` line follows. 17:17:47.102 the join starts; 17:17:48.503 `559bc7e7 joined via card`. 17:17:48.809 `created`; 17:17:48.907 `arc-dispatch audit`; 17:17:49.157 `arc-stage audit` on a new session, whose prompt carries "re-audit: the audit's mark is stale — a round landed and the base moved since the audit (staleness: both)". That session found a branch 0 commits ahead of `main`, no documents, and stopped. **(verified)**

**[F02] A current `audited` mark alone arms the join.** `join_ready` in `tugrust/crates/tugarc-core/src/log.rs` returns `audit_current(decls, tips)` as soon as the latest declaration is `Audited`, before it looks at the wheel: "A standing audit is the whole answer, whoever is driving." A `WheelReading::Live` record does not hold it shut. **(verified)**

**[F03] The server's join gate reads the same answer.** `readiness_blocker` in `tugrust/crates/tugarc-core/src/ops/join.rs` returns no blocker when `detail.join_ready` is true, so a join pressed under a live wheel with a current mark is admitted. **(verified)**

**[F04] The deck exempts `audited` from its still-running arm on purpose.** `arcJoinRegister` in `tugdeck/src/lib/arc-join-register.ts` holds the offer for a busy holder and for a live wheel, but its comment says an arc whose stage is already `audited` is not held, because that "would deny an offer the server has already made, for as long as `arc-done` takes to land." Once the turn ends the holder is idle, so neither arm speaks. **(verified)**

**[F05] `arc-done` normally lands 8 to 16 seconds after `audited`.** In Liven's arc log, the last nine audits before this one, across eight arcs, show gaps of 8, 8, 11, 12, 13, 13, 13, 14 and 16 seconds between the two lines, and every one of those arcs was joined after `arc-done`. This one was joined 13 seconds after the mark, with no `arc-done`. **(verified)**

**[F06] The window has been hit before.** A scan of the Tug checkout's own arc log finds at least nine joins whose last wheel line was `audited` with no `arc-done` between. The scan was a one-off script and was not checked join by join, so the count is a floor on an approximate reading, not a measurement of how many went wrong. **(verified as a scan, not individually)**

**[F07] The runner does not know about a join.** `tugrust/crates/tugcast/src/feeds/arc_runner.rs` contains no read of `join_in_flight` or the join journal. Its reading computes `audit_declared` as marked and current, and `audit_staleness` from the live tips; a join that has moved the base and deleted the branch makes a marked arc read as an audit seat with a stale mark, which is the re-audit rotation. **(verified by reading; the rotation itself is inferred from [F01]'s log lines and prompt, not reproduced)**

**[F08] An audit dispatch makes the seat.** The dispatch path in `arc_runner.rs` calls `tugarc_core::ops::create_in`, which is idempotent on a present branch and worktree and creates them when absent. Nothing between the reading and the dispatch re-reads the record, so a reading taken before the `joined` line dispatches after it. This is what wrote `created` 300 ms after `joined`. **(verified by reading; consistent with [F01])**

**[F09] The base-motion engine has the same ordering.** `evaluate_workspace` in `tugrust/crates/tugcast/src/feeds/base_motion.rs` enumerates arc details first and reads `join_in_flight` per arc afterwards, and `reopen_stale_audit` and `restamp_audit` in `tugarc-core/src/ops/documents.rs` do not check for a join in flight. `read_arc` returns nothing after a terminal line, so they are safe once `joined` is written, but not between the branch delete and that line. This path did not fire in [F01]. **(verified by reading; not observed failing)**

**[F10] The card stayed bound after the join.** The re-audit was seated on the same card, so the binding outlived the arc's terminal line. Whether the join is meant to clear it, and where, was not read. **(inferred from [F01])**

Read since: it was an unbind that lost a race, not a missing one. Both join paths clear the binding: the card's join calls `forget_arc` in `tugcast/src/feeds/agent_supervisor/control/changeset.rs`, which runs `clear_arc_bindings_for_arc` with the owner key captured before the teardown, and the bare verb's `run_join` in `tugtool/src/arc.rs` broadcasts `arc_gone` to every live instance, which clears the same rows. Both did it only after the join returned, and the join writes `joined` last, after the worktree is removed and the branch deleted, so the arc read as bound for the whole teardown. The runner's sweep took a reading inside that window and seated the re-audit from it. By the time the incident was read, no session in `release-main`'s ledger was bound to the arc any more, so the late unbind had landed. Both paths now let go of the card at the join's first beat after the integrate (`join_beat_ends_the_arc`), before the teardown and its terminal line, and the runner's re-read before a dispatch stays as the backstop. A discard has the same shape: it opens its op, removes the worktree and deletes the branch, and writes `discarded` last, with its unbind after the verb returns. It has no beats to hang an earlier unbind on, so the runner reads its open op instead (`discard_in_flight`, which matches the op to the branch's `tugid` so a crashed discard on an earlier arc of the name parks nothing) and stands down for it exactly as it does for a join. **(verified by reading)**

---

## Decisions {#decisions}

**[B01] Done is the gate: the join is ready only when no wheel is live over the arc.** `join_ready` returns false for `WheelReading::Live` even under a current `audited` mark. The mark says the audit signed off on a tree; `arc-done` says the stage that could still change that tree has ended. Only the second is "all the work is done", which is the user's rule. A `Stopped` wheel keeps today's behavior, since landing a stopped arc by hand is the documented escape from a broken wheel and its wheel will not move again unprompted.

**[B02] The server refuses an early join in its own sentence.** Because [B01] changes `join_ready`, `readiness_blocker` refuses; it gains a case for a marked, current, live arc that says the arc is finishing its audit and the join opens when it is done. The existing sentences are about a stale or missing audit and would be untrue here.

**[B03] The deck's register drops the `audited` exception.** The still-running arm speaks for an audited stage too, as a wait, not a blocker. The exception existed to match the server's offer ([F04]); with [B01] the server no longer makes that offer, so the reason is gone.

**[B04] A join in flight parks everything else that acts on the arc.** The runner skips an arc whose join journal exists, the base-motion engine reads the journal before the detail, and `reopen_stale_audit` and `restamp_audit` refuse under a journal. [B01] closes the window the user hit; this closes it for any path that reaches a join another way, such as a stopped arc landed by hand while a resume is racing.

As built, the base-motion engine cannot read the journal strictly before the detail, because `arc_detail_entries_in` reads every arc of a repository in one batch. So the journal is read for each arc straight after that batch and before any of the arc's own reads (its tips, its declarations, its replay setting), and an arc under a journal leaves the pass there. The journal is read again at the top of each arc's turn in the loop, so a join that opens after the batch is still caught before the engine speaks, replays, re-stamps or seats anything.

**[B05] A dispatch never resurrects an arc.** Immediately before dispatching, the runner re-reads the record and drops the rotation if the record is gone or terminal. An audit stage never calls `create_in`: an audit with no branch has nothing to audit, and that is a stop with a sentence, never a fresh worktree. Creating a seat stays with the stages that open one.

**[B06] A joined or discarded arc lets go of its card.** The terminal line clears the session's arc binding, so no stage can be seated on a card for an arc that has ended. If the join already does this somewhere, the work is to find why it did not hold in [F10].

**[B07] The hold must be short.** Holding the offer until `arc-done` is only acceptable if `arc-done` follows the turn's end promptly. The runner writes it on the turn-end wake when the audit is declared and the session is quiet with no open jobs, with no wait on an unrelated tick.

Measured, and it holds as it is. The turn's end wakes the runner, whose sweep reads the session idle and the mark current and decides `done`; `settle_gate` holds that reading for `idle_settle` (5 s by default) and arms its own re-sweep, which writes `arc-done`. Across every audit that ended in `release-main`'s tugcast logs for 2026-12-02 and 2026-12-03 (nineteen endings), `arc-done` was written 5.03 to 5.16 s after the first idle reading, and the last busy reading before that one fell 1.2 to 9.2 s earlier, never on the minute clock. So the 8 to 16 s of [F05] is the audit turn's own closing prose after its mark plus the 5 s settle, and nothing in the runner waits on an unrelated tick. The settle stays: it exists so a decision is never made in the gap between a turn ending and its wake.

---

## Open Questions {#open-questions}

- **What the 8 to 16 seconds in [F05] are made of.** Settled under [B07]: the audit turn's closing prose after its mark, then the 5 s settle. The runner waits on no clock.
- **Whether [F10] is a missing unbind or an unbind that lost a race.** Settled under [F10]: an unbind that lost a race.

---

## Non-goals {#non-goals}

- **Making the audit write its mark last.** Asking the audit stage to mark only as its final act narrows the window and does not close it: the turn still ends after the mark, and the gate would still rest on a model's ordering.
- **Hiding the offer in the deck alone.** The bare `tugtool arc join` verb and any other client would still be admitted. The gate is the server's, and the deck repeats it.
- **Changing what a stale audit does.** Re-audits and the quiet re-stamp after a real base move are unchanged; they simply never run over a join.
- **Repairing arcs already recreated this way.** The empty `liven-script-refinements` copy was discarded by hand; no migration is wanted.

---

## Exit {#exit}

**An arc.** The pieces, in the order they depend on each other:

1. `join_ready` under a live wheel ([B01]), with its table tests, and the join gate's new sentence ([B02]).
2. The register's arm and its tests ([B03]).
3. The runner's guard on a join in flight and its re-read before dispatch, and no `create_in` from an audit stage ([B04], [B05]).
4. The base-motion engine's ordering and the two `tugarc-core` verbs' refusal under a journal ([B04]).
5. The binding cleared at the terminal line ([B06]).
6. The turn-end to `arc-done` path timed and tightened if it needs it ([B07]).
7. `tugarclab` scenarios: a join pressed between the mark and `arc-done` is refused; a runner tick during a join dispatches nothing and writes no `created`; a stale-audit wake during a join reopens nothing.
