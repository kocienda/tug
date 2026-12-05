<!-- tug-brief: 8d88bdf2 -->
# A close press is answered, or it says why

**Purpose:** A card's × sometimes does nothing: no close, no notice, no log. The press is fire-and-forget across two pages, so every way it can fail looks the same, and nobody can tell which one happened.

---

## Purpose {#purpose}

Tito's report: "... the app is in a state where the Settings view cannot be dismissed by clicking the 'X'. It's a no-op." The user has seen the same thing intermittently, on other cards, and cannot reproduce it.

The glitch was not reproduced for this brief either. What was wanted was an account of what could cause it and a way to stop it happening. The account is a list of places where a close press is dropped silently; the remedy is to make the press a question with an answer, so that a press which does not close the card says so, and the record says why.

---

## Evidence {#evidence}

**[F01] Settings' × is one unacknowledged dispatch.** Settings registers no `confirmClose` (only the Session card does, `tugdeck/src/components/tugways/cards/session-card-registration.tsx`), so its × runs `handleClosePointerUp` in `tugdeck/src/components/chrome/card-title-bar.tsx` straight to `onClose`, which in a card's page is `paneClosePane.dispatch({})` (`tugdeck/src/body/body-chrome.ts`, `bodyChromeVerbs`). `pane.closePane` is a `defineAction` (`tugdeck/src/bus/declarations/pane.ts`): it has no reply, so the page never learns whether the shell acted. **(verified, read from the code)**

**[F02] A post to a shell the page thinks is away is held, and fires later.** `post` in `tugdeck/src/bus/page-bus.ts` holds an envelope for `"shell"` while `shellAttached` is false and drains it on the shell's next hello. A held `pane.closePane` therefore does nothing at the press and closes the card at some later moment, unasked. `shellAttached` goes false on every disconnect of the page's own wire. **(verified, read from the code)**

**[F03] A frame tugcast refuses is dropped, and the page's belief is not corrected.** When no shell page is connected, `route_bus` in `tugrust/crates/tugcast/src/router.rs` answers `bus_undeliverable`. The page's `onUndeliverable` handler in `page-bus.ts` counts it and logs a warning; it does not re-hold the frame, set `shellAttached` false, or say hello again. **(verified, read from the code)**

**[F04] The refusals in [F03] occur on the user's machine, but the traced ones are outside active use.** `release-main`'s tugcast log has 99 `bus_undeliverable` lines on 2026-12-05 and 153 on 2026-12-02, each a body posting to `shell` with `believedAttached: true`. The bursts traced were an overnight window (shell connections closed by heartbeat timeout at 08:02Z, a body connected at 08:04Z, no shell until 09:59Z) and the moments around an app relaunch. No refusal was tied to a press during active use. **(verified from the log; the link to the reported glitch is not established)**

**[F05] The shell drops a chrome verb silently when its sender checks fail.** `pressedPane` in `tugdeck/src/lib/body-shell.ts` returns `null`, with no log, when the sender is not a body card the shell holds (`fromBody`), when `cardContextFor(...).layerShown` is false, or when `paneVerbAddress` finds no pane. Every chrome verb goes through it: close, select tab, close tab, reorder, width, fill height, arrange, bullseye, move to workspace, reveal. **(verified, read from the code)**

**[F06] The shell's idea of the shown workspace is allowed to trail the screen.** [D230] makes the host the authority on the active workspace: "the shell is told and catches up, and its model, theme and arrangement may lag the picture unseen." `layerShown` is computed from the shell's own `activeSpaceId`. So a card the user can see and press can be one the shell still counts as parked, and [F05] then drops the press. **(the design window is read from the decision and the code; that it produced the reported glitch is inference. A press landing in that window, logged with its reason per [B03], would confirm it)**

**[F07] `_closePane` returns silently on an unknown pane.** `tugdeck/src/deck-manager.ts`, `_closePane`: `if (!win) return;`. **(verified, read from the code)**

**[F08] Two title-bar latches clear only on a fulfilled promise.** In `card-title-bar.tsx`, `openCloseConfirm` returns early while `revealPendingRef.current` is true, and it is reset only inside `deck.revealForQuestion(...).then(...)`; `withCloseDecision` returns early while `guardRunningRef.current` is true, reset only inside `decision().then(...)`. Neither has a rejection handler. A promise that rejects or never settles leaves the × swallowing every press until the title bar remounts. These apply to cards that confirm or carry a close guard (Session, text), not to Settings. **(the latches are verified; no path that rejects was found, so this is a hazard, not an observed cause)**

**[F09] The request mechanism this needs already exists.** `defineRequest` in `tugdeck/src/bus/request.ts` gives an `ask` with a `{ms}` or `{person}` horizon and resolves `ok` or one of `timeout`, `detached`, `refused`, `withdrawn`; a requester can `withdraw`. `pane.revealForQuestion` already uses it from the same title bar, with a 2-second horizon (`REVEAL_FOR_QUESTION_HORIZON_MS`, `tugdeck/src/body/body-card-deck.ts`). **(verified, read from the code)**

**[F10] Closing a card on a workspace that is not shown is already a supported act.** `closeCard(cardId, spaceId)` in `tugdeck/src/lib/card-close-commands.ts` closes a card in any workspace, for the lists that offer it. **(verified, read from the code)**

---

## Decisions {#decisions}

**[B01] `pane.closePane` becomes a request with a 2-second horizon.** The shell replies as soon as it has taken the press: `closing`, `asking` when another tab's guard or hold must answer first, or `refused` with a reason. It replies at acceptance and not at completion because the guard walk waits on a person, and a deadline must never be on the person ([L33]). This is the shape `pane.revealForQuestion` already has ([F09]), so no new bus machinery is needed. It rules out any design in which the page infers the outcome from the card still standing.

**[B02] The page owns the silence.** On `timeout`, `detached` or `refused`, the card's page logs an error naming the card and the reason, says hello to the shell again, and asks once more. If the second ask also fails, the card says the close did not go through. An ask past its horizon is withdrawn, so a close can no longer fire minutes after the press ([F02]). One retry, not a loop: a second failure is information for the user, not a condition to wait out.

**[B03] `pressedPane` answers with a reason, and every chrome verb's refusal is logged with it.** The reasons are `unknown-sender`, `not-shown` and `no-pane`. This is the part that makes the next occurrence identify itself, for all ten verbs in [F05] and not only close. A refusal stays a refusal for the other verbs; only close changes behaviour ([B04]).

**[B04] A close does not require the shell to think the card's workspace is shown.** The `layerShown` gate exists to stop a parked card's chrome being "pressed" by something that was not the user. A hidden page cannot receive a pointer press, so for the × the gate protects nothing, and under [F06] it drops real presses. When the shell counts the card as parked, the close runs through `closeCard(cardId, spaceId)` ([F10]), with the same holds and guards. The gate stays for the other verbs, whose effects on a parked layer were not examined here.

**[B05] A refused frame corrects the page's belief.** `bus_undeliverable` for `shell` while `shellAttached` is true sets it false and announces again, so later posts are held for the hello instead of being refused one at a time ([F03]). The frame that was refused is not re-sent by the bus: for a request, [B02]'s horizon and retry cover it, and re-sending an arbitrary action late is [F02]'s hazard.

**[B06] The two title-bar latches clear whether their promise fulfils or rejects, and a rejection is logged.** [F08] found no rejecting path, and that is not a reason to leave a latch that one rejection would make permanent.

**[B07] The "close did not go through" notice uses the surface `refuseCardModalHold` already speaks through.** It is the existing voice for a refused close ([L31]), so a second kind of refusal reads the same way to the user and needs no new chrome. It would be revisited if that surface cannot carry a reason that is about the connection and not about the card.

**[B08] The work is held by unit tests over the test bus and one app-test.** Unit tests in `tugdeck/src/bus/test-bus.ts`'s harness cover each refusal reason, the timeout-then-retry path, the withdrawal of an expired ask, and [B05]. One app-test presses × on Settings while the shell counts the card's workspace as parked and asserts the card closes ([B04]); it carries `@covers` for `body-shell.ts`, `body-chrome.ts` and `card-title-bar.tsx`.

---

## Non-goals {#non-goals}

- **Finding and fixing the one cause of Tito's report.** It was not reproduced, and [F04] and [F06] are candidates, not a diagnosis. This work removes every silent drop found on the path and makes the remainder log itself.
- **Turning the other chrome verbs into requests.** They get [B03]'s logged reasons. A width preset or a tab select that is dropped is a smaller harm than a card that will not close, and converting ten verbs is a larger change than this report earns.
- **A second route to the shell through the host.** A page-to-host-to-shell close would bypass tugcast when the bus is down. It was considered and left out: it doubles the close path, and [B02] already tells the user when the bus could not carry the press.
- **Changing [D230]'s lag.** The shell trailing the host's picture is a settled decision. [B04] makes close correct inside that window; it does not shorten the window.
- **Re-sending refused frames from the bus.** See [B05].

---

## Exit {#exit}

**An arc**, `close-press-answered`. The first steps, in an order that keeps each one testable:

- Give `pressedPane` its reasons and log them ([B03]); no behaviour changes yet.
- Declare `pane.closePane` as a request, answer it in the shell with `closing`, `asking` or `refused`, and route a parked card's close through `closeCard` ([B01], [B04]).
- Ask from the card's page with the horizon, the withdrawal, the one retry and the notice ([B02], [B07]).
- Correct `shellAttached` on a refused frame ([B05]).
- Clear the two latches on rejection ([B06]).
- The unit tests and the app-test ([B08]).
