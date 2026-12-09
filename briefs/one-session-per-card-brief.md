<!-- tug-brief: 124f2d1f -->
# One session per card, enforced by tugcast

**Purpose:** A Session card that moves to a different session can leave the old one's processes running until the card closes. tugcast should close what a card leaves behind on every such move, so no door has to remember to ask.

---

## Purpose {#purpose}

Issue #179 reported that `/clear` broke the card: the next prompt answered "Session unknown". PR #180 (`0a5913c55`) fixed it by having tugcast close the replaced session itself, the way `/cd` already did. Its "Next steps" named three things it left alone:

- In the Resume sheet, "New session" on a card that already has a session, and resuming a different conversation, both leave the old session's subprocess running.
- An open design question: instead of a field on the spawn, tugcast could retire whatever other session a card holds on every successful spawn.
- A card at the concurrent-session cap cannot `/clear` or `/cd`, because the new session is spawned before the old one closes.

The user asked for a follow-up that covers and closes the problems in this area, `/cd` and session resuming in particular.

---

## Evidence {#evidence}

**[F01] Two Resume paths leave the old bridge running.** The Resume sheet's "New session" row sends a plain `mode=new` spawn (`tugdeck/src/components/tugways/cards/resume-sheet.tsx:243`). Resuming a different conversation, from the sheet (`:235`) or by `/resume <tag>` (`:164`), sends a `mode=resume` spawn through `fireRestore`. Neither names the session the card is leaving, and nothing in `do_spawn_session` closes it for these shapes. Read from the code; not reproduced in the running app. **(verified by reading)**

**[F02] Three paths already close the old session in tugcast.** `/clear`, `/new` and `/reset` send `replaces`; `/cd` sends `relocate_from`; both go through `close_the_session_a_card_left` at the tail of `do_spawn_session` (`tugrust/crates/tugcast/src/feeds/agent_supervisor/spawn.rs`), after the ack, sparing the new session. A resume of another segment of the card's own line takes the `HeldBridge::Superseded` branch, which closes the held bridge before the spawn. **(verified)**

**[F03] The supervisor already states the rule.** The doc comment on `close_card_session` (`tugrust/crates/tugcast/src/feeds/agent_supervisor/mod.rs`) says "With [B03] there should be exactly one bridge per card… a bridge cannot survive its card because there is no bridge that is not the card's." The rule is enforced on close and on the three paths of [F02], and on no other spawn. **(verified)**

**[F04] A `close_session` from the deck takes every session the card holds.** `close_card_session_keeping` closes the named session and then every entry whose `card_id` is the asking card, skipping only `keep`. This is the mechanism behind #179, confirmed by `at0942-clear-keeps-its-new-session` going red on the pre-fix tree and green on the fix. So a deck-side close is never the second half of a swap. **(verified)**

**[F05] Background sessions share one card id by design.** `spawn_headless_session` stamps `background:<owner>` as the card id and does not pass through `do_spawn_session`. An owner may hold several at once. **(verified)**

**[F06] A refused swap is silent on a bound card.** The `spawn_session_error` action (`tugdeck/src/lib/session-control-actions.ts:658`) raises a notice on the card only for a pending `/cd`, through `settleDirectoryChangeError`. Every other refusal is written to `sessionSpawnErrorStore`, which only the unbound card's picker reads. A refused `/clear` or Resume-sheet pick on a bound card therefore shows nothing, and the stored error stays until the card unmounts. **(verified by reading)**

**[F07] The cap counts the session a swap is about to leave.** `cap_check_reason` runs in phase 1 of `do_spawn_session` for every fresh insert, before any close. The default `max_concurrent_sessions` is 64. A card at the cap cannot `/clear`, `/cd` or pick from the Resume sheet, though each would leave the count unchanged. **(verified)**

**[F08] Body views follow the binding.** A card's own web view re-scopes its connection whenever the binding changes (`rescope` in `tugdeck/src/body/body-main.ts`), and the body's spawns reach the same `do_spawn_session`. A rule at the tail of that function applies whichever page sent the spawn. **(verified by reading)**

**[F09] No test reads what a card holds after a resume.** `at0099-resume-command` and `at0380-resume-by-tag` exercise resume; neither asserts the old bridge is gone. `at0655` and `at0659` cover `/cd`; `at0942` covers `/clear`. **(verified by reading the headers)**

---

## Decisions {#decisions}

**[B01] After every successful `do_spawn_session`, tugcast closes every other session the card holds.** The close runs at the tail, after the ack, through `close_card_session_keeping` with the new session as `keep`. This answers #180's open design question with "yes": the rule is the one the supervisor already states ([F03]), it closes both leaks of [F01] with no deck change, and a door added later cannot forget to ask. The ownership rule is unchanged: only an entry whose `card_id` is the asking card goes, and one another card took over is left alone. It would be revisited only if a card were ever meant to hold two bridges, and no such case exists today.

**[B02] The rule lives only in `do_spawn_session`.** Background sessions ([F05]) never pass through it and are untouched. Nothing is added to `spawn_headless_session`.

**[B03] The `replaces` field is removed.** [B01] closes what it closed, so it comes out of the deck (`sendClearSession`, `sendSpawnSession`, `encodeSpawnSession`), the protocol and tugcast's payload parsing. `sendClearSession` stays as the one call a clear makes. The install base is zero, so this is a clean removal with nothing to bridge.

**[B04] `relocate_from` stays, for the fork alone.** `/cd` still needs it to carry the conversation into the new session. It stops being a close trigger: the close after a move is [B01]'s.

**[B05] The same-line resume keeps closing before the spawn.** The `Superseded` branch retires the held bridge first so nothing newer is left on the line to seat over the segment asked for. That order is its own guarantee and is not folded into [B01].

**[B06] A swap is not counted against the session cap.** When the asking card already holds a session that [B01] will close, admission counts that slot as free. `/clear`, `/cd` and the Resume paths then work at the cap, since each leaves the count where it was. The spawn-rate bucket is unchanged.

**[B07] A refused swap says why on the card.** A `spawn_session_error` for a card that is still bound raises a notice on that card and leaves it on its session, the way a refused `/cd` does today, and writes nothing to `sessionSpawnErrorStore`. The picker's inline alert stays for the unbound card.

**[B08] Each door gets a test that reads what the card holds.** In Rust, one test per door (`/clear`, `/cd`, Resume-sheet new, resume of another line, resume of the same line) asserting the card holds exactly one session after the ack; one asserting a refused spawn closes nothing; one asserting a `background:` owner's sessions survive a card's spawn; one for [B06] at the cap. #180's tests that pin `replaces` move to assert the same guarantees under [B01]: a clear closes the old session and keeps the new, a refused clear closes nothing, another card's session is left open, a repeat closes nothing more. `a_close_sent_beside_a_spawn_takes_the_new_session_too` stays as it is. One app-test drives Resume sheet → "New session" on a bound card and reads that the old bridge is gone and a prompt reaches the new one.

---

## Open Questions {#open-questions}

- **Do the leaks of [F01] reproduce as read?** They were read from the code, not observed. The arc's first test for the Resume-sheet door should go red on the base before [B01] lands; if it is green, something already closes the session and [F01] needs correcting before the rest is trusted.

---

## Non-goals {#non-goals}

- **Routing the Resume sheet through `sendClearSession`.** #180 proposed it. It fixes one door at a time in the deck and leaves the next door to forget; [B01] fixes them where the rule is stated.
- **Keeping `replaces` beside the general rule.** Two mechanisms for one close is how they drift apart.
- **Closing the old session before the spawn to free its slot.** A refused spawn would then leave the card with no session. [B06] gets the same result without that risk.
- **Changing what a deck `close_session` does.** It still closes the whole card ([F04]); that is the guarantee `9c401af14` bought.
- **Why `/clear` worked once for the user on the unfixed build.** Unexplained, and not pursued here: the test reproduces the fault and the fix holds.

---

## Exit {#exit}

**An arc.** Its work, in the order it should land:

1. The Rust test for the Resume-sheet "New session" door, red on the base (the open question above).
2. [B01] and [B02] in `do_spawn_session`, with `close_the_session_a_card_left` giving way to the one rule; [B05] left as it stands.
3. [B03] and [B04]: `replaces` out of tugcast, the protocol and the deck; #180's tests moved per [B08].
4. [B06] in the cap check.
5. [B07] in the deck's `spawn_session_error` action.
6. The rest of [B08], the app-test last.
