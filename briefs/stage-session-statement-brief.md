<!-- tug-brief: d8e1ea10 -->
# A run stated in an arc's stage session reaches its cycle

**Purpose:** A session laid out a run of five arcs in a checked `tugarcs` fence and told the user it was queued. Nothing was queued, and nothing said so.

---

## Purpose {#purpose}

`liven/simple-gold` is the audit stage session of the arc `instant-frames`; the user kept talking in it after the audit. Its turn 8 wrote a fence of five arcs and the sentence "This is the run, queued when this answer ends". The cycle never changed. The user then opened the arcs by hand, and each was added to the cycle only as it opened.

---

## Evidence {#evidence}

**[F01] The fence was valid.** Turn 8 ran `tugtool cycle statement` on it before writing it, and the fence is top-level prose in the answer, not in a blockquote or a code block. Read from `tugtool session show 4d51c9c7-5643-4913-8354-72243ef3f5ef`. **(verified)**

**[F02] No statement was applied.** Liven's work log has no `arcs.stated` and no `arc.queued` line for session `4d51c9c7` at or after the turn's end (2026-12-05T03:02:41Z), and `tugtool cycle stated` lists no record for it. The newest statement record in the project's `statements/` directory was written forty minutes earlier. **(verified)**

**[F03] The session is not private and its project was open.** Its ledger row in `release-main` reads `live`, stage `audit`, and other liven sessions stated runs through the same instance that day. So the `Private` and `NotOpen` answers of `state_session` in `tugrust/crates/tugcast/src/feeds/work_statement.rs` do not explain it. **(verified for the row; the follower's own verdict was not logged)**

**[F04] The turn's end was journalled under another session id.** The `turn_complete` journal row deleted at 03:02:41.259Z, the second the turn ended, carries `session_id` `1b9ca1c5-9ecb-4339-b8b2-c92fb4b37b9c`. That is the session that opened the arc (`arc.opened` in the work log), and it has a transcript of its own, last written at 01:43Z, when the door's turn ended. **(verified)**

**[F05] The follower reads the transcript of the id it is handed.** The supervisor sends `TurnEnded { session: id }` (`tugrust/crates/tugcast/src/feeds/agent_supervisor/mod.rs`, beside the other turn-end ticks), and `state_session` reads `transcript_path(…, session)` for exactly that id. **(verified)**

**[F06] So the follower most likely read the door's transcript, not the audit's.** If the id on the tick is the card's session and the turn ran in a later stage's Claude session, the transcript read is the wrong one, its last turn holds no fence, and the answer is `NoStatement`, logged at debug. This is inference from [F04] and [F05]: the id was not traced from the merger to the tick. A test that ends a turn in a stage session and reads what the follower was handed confirms or refutes it.

**[F07] The follower's verdict is invisible at the default log level.** Every answer but `Failed` is a `debug!` line, and the instance's log for that day holds none of them, so the log could not say which answer this turn got. **(verified)**

---

## Decisions {#decisions}

**[B01] A turn's statement is read from the transcript the turn was written to.** Whichever id the supervisor keys a card by, the follower resolves it to the Claude session whose turn ended before it reads. The ledger already answers this for other callers (`live_segment_of` in `tugrust/crates/tugcast/src/session_ledger.rs`).

**[B02] A stage session states like any other.** An arc's stage session that the user goes on talking in is a conversation, and a run laid out there is a run. Nothing exempts it, and the statement record belongs to its line as it does for a rotation or a fork.

**[B03] The case is held by a test that drives it.** A turn ended in a later segment of a card's line, carrying a fence, applies the statement. The existing tests in `work_statement.rs` drive one session with one transcript, which is why this passed.

**[B04] A read that finds a fence and applies nothing is logged where it can be seen.** A turn whose text held a `tugarcs` fence and whose read ended in anything but `Stated` is a line at info, naming the session and the answer. The common case, an answer with no fence, stays at debug.

---

## Open Questions {#open-questions}

- **Whether [F06] is the cause. Settled: it is.** The supervisor's ledger is keyed by the card's spawn id (`TugSessionId`), which after a rotation is no longer the live segment, and the merger sends that key on the tick. The test of [B03], `a_turn_ended_in_a_later_segment_states_from_that_segments_transcript` in `work_statement.rs`, drives that tick against a line that rotated from the door to a stage segment and reads `NoStatement`: the door's transcript was read, not the stage's. **(verified)**

---

## Non-goals {#non-goals}

- **Queuing the liven run after the fact.** The user set that repair aside.
- **Having the model run a verb to queue its own list.** The law is that the statement is read at the turn-end edge, never by the model, so it cannot be forgotten. This brief repairs the reader; it does not move the duty.
- **The rule that a brief carries one arc.** That is `briefs/one-brief-one-arc-brief.md`. Under it this fence would have been refused, which is a different outcome from being lost.

---

## Exit {#exit}

**An arc.** First the test of [B03], written to fail, which also settles the open question. Then the resolution of [B01] in the follower, and the log line of [B04].
