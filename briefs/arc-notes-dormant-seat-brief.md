<!-- tug-brief: acbd25b7 -->
# An arc note is seated by its own clock, never by the turn a stale card thinks is open

**Purpose:** A Session card that slept through an arc run showed every arc quiet line from Step 1 to the audit piled under Step 1's unfinished `Write`, as if they all belonged to that one turn. This brief settles why the live seat put them there, and how a note comes to sit in the turn it narrated whatever state the card was in when the note arrived.

---

## Purpose {#purpose}

The user's report, with a screenshot of card `981bf9d6` on `tug/filmy-smelt` after the `iterate-on-a-finished-arc` run:

> It seems that the messages we insert to show when arc steps begin and end can get restored out of order when a session or card reopens or is restored for any reason. This is bad and wrong, and we need to figure out what's going on and fix it.

The screenshot shows Step 1's turn ending in a `Write` still drawn in flight (54m 29s), then every note of the run in one block: Round and Step closed for Steps 1–6, the step starts, *Compacted*, the audit's Round, *Marked audited*, and finally *Finished · 2 stages*. Turns 2–8 and the audit turn are nowhere on the card. The card reads *Working* at 59m 02s.

---

## Evidence {#evidence}

Times are UTC. The log is `instances/release-main/Logs/tugcast.log.2026-11-30`; the segments are `3a388eea….jsonl` (implement, 8 turns) and `040e2be1….jsonl` (audit) under `~/.claude/projects/-Users-kocienda-Mounts-u-src-tug/`.

**[F01] The card's body slept from Step 1's baseline `Write` until 19:21:41.** Step 1's turn opened at 18:22:43 (`3a388eea….jsonl` line 4); the `Write` is at 18:27:19 (line 291), and its result and the following `Bash` exist in the file (lines 292–294). The card drew none of what follows the `Write`. The log has `body dormancy declared card=981bf9d6… dormant=false` at 19:21:41.252. 18:22:43 plus 59m 02s is 19:21:45, so the screenshot was taken four seconds after the wake. **(verified)**

**[F02] A dormant body hears nothing of its session, but still hears CONTROL.** `tugdeck/src/body/body-dormancy.ts`: a dormant body "empties its session subscription… It keeps its DOM and its stores." `admits_while_dormant` (`tugrust/crates/tugcast/src/router.rs:1119`) admits any frame on a feed that is not session-scoped. Arc notes travel as an `arc_note` CONTROL frame (`tugrust/crates/tugcast/src/feeds/arc_notes.rs`), which the changeset verb store records (`tugdeck/src/lib/changeset-verb-store.ts:680`) and `useLandingReceipts` hands to `codeSessionStore.ingestArcNote` (`tugdeck/src/components/tugways/cards/use-landing-receipts.ts:186`). So for the whole run the card's turn state stayed frozen at Step 1, while every note of the run kept arriving. **(verified by reading the code; the frames' arrival times were not logged)**

**[F03] `handleArcNote` seats a note in whatever turn is open, appended at the end.** `tugdeck/src/lib/code-session-store/reducer.ts:9796`: with a pending turn and a scratch entry, and the note not older than the turn's `submitAt`, the note goes in as `[...entry.messages, note]`. The note's own clock is used only for the `predatesTurn` test. A card whose open turn is stale therefore puts every later note into that turn, in arrival order, after its last block. This is exactly the screenshot. **(verified by reading the code)**

**[F04] The first catch-up after the wake was refused, and the second replaced the stale turn.** 19:21:41.365: `a body's filter refused frames of its catch-up's answer … card="981bf9d6…" … dropped_scope=7 … opener="dropped:scope"`. 19:21:46.363: `catch-up lapsed`, `before: {phase: tool_work, pendingTurn: true, turns: 3}`, then `turn reconciled … rule: later-turn, action: ended` for turn `58cfd50f…` (Step 1). 19:21:46.570: `catch-up answered … frames: 1099, turnsEnded: 8, before turns 3, after turns 11`. **(verified)**

**[F05] The catch-up's whole copy of a held turn replaces that turn.** A turn the lapse committed is a held tail (`CatchUpAsk.heldTurns`); its replayed copy commits with `replaces: true` (`reducer.ts:4737`, `:4862`), and the engine swaps the entry wholesale (`session-engine.ts:1550`). The replayed copy carries no arc notes, so the notes seated in the stale Step 1 vanished at 19:21:46, and returned only at the card's next restore from the shell ledger. **(verified by a store test over this sequence: before the fix, every note of the run is gone once the answer lands, including one seated live before the card slept)**

**[F06] The restore path already seats a note by its clock.** `absorbArcNotes` (`reducer.ts:9652`) moves an arc-note ink row into the committed Claude turn whose span (first message's `createdAt` to `endedAt`) contains the row's `startedAtMs`, at its clock position among the messages, and leaves a row no turn spans between turns. It runs on `append-transcript`, `ingest-ink-turn` and `flush-prepend` (`session-engine.ts:1571`, `:1581`, `:1592`). The live path does not share this rule. **(verified by reading the code)**

**[F07] The live note and its restored copy share one identity.** The live note's key is `arc-note-${exchangeId}`, and `landingExchangeId(receiptId)` spells `exchangeId` as `restored-<receiptId>`, the same id the shell-ledger restore gives the row. `absorbArcNotes` drops a restored row whose target turn already holds that key, but only when the copy is in that same turn: a copy seated in the wrong turn does not stop a second, correct copy. **(verified by reading the code)**

---

## Decisions {#decisions}

**[B01] A note's place in the transcript comes from its own clock, on every path.** Arrival order and "which turn is open now" never decide it. This is the rule `absorbArcNotes` already applies on restore ([F06]). Using it live as well makes a transcript read the same live as after any reopen, which is the property the user asked for. The live rule's premise, that a note arriving during an open turn narrates that turn, is false whenever the card's turn state lags the CONTROL channel ([F02], [F03]).

**[B02] While the card's stream is not current, a live note is held, not seated.** The stream is not current when the body is dormant, catching up, or replaying. A held note keeps its ledger identity (`restored-<receiptId>`) and its `startedAtMs`, and nothing is drawn for it yet. This also means a note is never seated in a turn the catch-up is about to replace, which removes [F05]'s loss without teaching the replace to carry notes across.

**[B03] Held notes are seated when the catch-up bracket closes, the same way a restore seats them.** Each one goes in as its ink row, then `absorbArcNotes` moves it into the turn whose span holds its clock. A note no turn spans stays between turns, which is its true seat. This reuses the restore path rather than writing a second placer.

**[B04] A live note on a current stream is inserted at its clock position within the open turn.** `handleArcNote` inserts by `createdAt` among the turn's messages instead of appending. That covers a note that arrives a little late on its own channel, and it is the same insertion `absorbArcNotes` does.

**[B05] The live insert and `absorbArcNotes` share one "insert a note by clock" helper.** Two copies of the placement rule are how the live and restored readings drifted apart. A single helper keeps them identical by construction.

**[B06] The fix is proven by reducer tests over recorded data, not an app-test.** Two cases:
- a dormant-shaped run: the open turn freezes, notes for later steps arrive, then the catch-up replays the real turns, including a held-tail replace. Each note must end in its own turn, in clock order, exactly once.
- a live note whose clock is earlier than the open turn's last message lands before that message.

The defect is in pure reducer and engine logic, so it is testable without launching the app.

**[B07] "The stream is current" is read from the reducer's own state, which already carries the page's dormancy.** The body's sleep reaches the store as `went_dormant` (`noteDormant`, from `body-main.ts`'s `sleepSession`), so `catchUp.asleep` is the page's dormancy, and `catchUp.stage`, `phase` and each owed ask's `heldTurns` say the rest. The stream is stale while any of these hold: the body is asleep, a catch-up is asked or its bracket open, a bracket is replaying, or a turn the card holds is a held tail a late answer will replace. The last is needed because a catch-up can lapse before its answer comes ([F04]): the lapse commits the tail and ends the catch-up, and a note seated then would land in the tail and be replaced with it ([F05]). A held tail stops holding the stream when its answer can no longer come: a closed wire lets every owed ask go, a lapsed one included, so a card that reconnects after a lapse seats its notes again. Read inside the reducer, the hold and the seating are pure, and nothing in `useLandingReceipts` has to know about dormancy.

**[B08] Held notes are kept in memory, in the reducer's state, not re-read from the shell ledger.** No targeted re-read of a ledger's arc rows exists, and building one is new plumbing for what the note's own event already carries: its ledger identity and its clock. When the stream goes stale, notes already seated in the open turn are taken back out and held too, because that turn is the one a catch-up's bracket supersedes or its answer replaces. When it is current again, each held note goes back through the live handler in clock order: into the open turn at its clock position when it narrates that turn, and otherwise as its ink row, which `absorbArcNotes` places ([B03]). A lapsed catch-up re-applies the frames it set aside without seating anything, so no note is seated partway through that re-application, before the tail it commits is recorded as held.

---

## Non-goals {#non-goals}

- **Not the router's refusal of the first catch-up answer ([F04]).** `dropped_scope` on a waking body's own catch-up is a separate defect worth its own look. This brief makes note placement correct whatever the catch-up does, and does not fix why the catch-up failed.
- **Not making CONTROL session-scoped, or dropping `arc_note` frames for a dormant body at the router.** Holding the notes in the deck keeps the card's own record of what arrived, and the router has no notion of which turn a note belongs to.
- **Not teaching the held-tail replace to carry arc notes across ([F05]).** Once notes are never seated into a stale turn ([B02]), there is nothing to carry. Carrying them would preserve notes that sit in the wrong turn.
- **Not the multi-segment replay of `briefs/arc-notes-restore-seat-brief.md`.** That work was about a restore loading only one segment of a line. Here every segment loaded (`lineage_prefix sessions=3`), and the fault is on the live path.

---

## Exit {#exit}

An arc. The first steps, in order:

1. The shared clock-insert helper ([B05]), with `absorbArcNotes` moved onto it and its existing tests still green.
2. `handleArcNote` inserts by clock on a current stream ([B04]).
3. The hold: the "stream is current" signal, with notes held while it is false and seated through the restore path when the catch-up closes ([B02], [B03]).
4. The two reducer tests of [B06]. Each lands red first against the code as it is now.
