<!-- tug-brief: d106bd5d -->
# A sideways swipe over a card moves the flow strip

**Purpose:** A two-finger sideways swipe moves the deck's flow strip only when it starts on bare canvas; over a card it does nothing. It should work over the cards, the way a gallery swipes through images.

---

## Purpose {#purpose}

Tito Ciuro, by email on 2026-12-16 ("Tricky panel/session swiping"):

> Currently, we can only swipe cards horizontally if the trackpad gesture initiates from the red areas (background canvas.) I would expect the swipe to work over the cards, as if swiping images through a gallery.

His screenshot marks the thin bands of canvas above and below a Session card in the flow as the only places a swipe starts. Most of the window is card, so most swipes land on nothing.

---

## Evidence {#evidence}

**[F01] The strip's wheel gesture lives on the shell's canvas alone.** `tugdeck/src/components/chrome/deck-canvas.tsx:4902–5124` registers a non-passive bubble-phase `wheel` listener on the canvas container. It takes the dominant axis, declines when an ancestor of the target can scroll sideways, holds a hump of `FLOW_WHEEL_HUMP_PX`, tracks 1:1 through `previewFlowOffset`, and on release settles to the next stop with the hand's velocity. **(verified, read)**

**[F02] A wheel over a card never reaches the shell.** Every card is a body: its own `WKWebView` in a `BodyContainerView` stacked over the shell's web view. `BodyViewController.swift:59` hit-tests a point to the card that claims it, so AppKit delivers the scroll event to that body's page. Only a point no card claims (the gaps, a bare apron) falls through to the shell. This matches the red areas in Tito's screenshot exactly. **(verified, read; not reproduced on a running app)**

**[F03] The host already knows which view a scroll belongs to, and routes the phase edges to it.** `MainWindow.swift:936` installs a local `.scrollWheel` monitor, and `bridgeScrollPhase` (`MainWindow.swift:2159`) sends `touched` / `lifted` / `momentum` to the body under the pointer, else to the shell (`tugdeck/src/lib/scroll-phase-bridge.ts` receives). So over a card the edges go to a page that has no strip gesture. **(verified, read)**

**[F04] A body already has a route to move the strip, over the bus.** `tugdeck/src/body/body-card-deck.ts:655` dispatches `deckPreviewFlowOffset`, which the shell handles in `tugdeck/src/lib/body-shell.ts:1383`; the Layout card's scrub uses it. That route crosses tugcast's `DECK_BUS` per frame. **(verified, read)**

**[F05] A scroll event the host forwards to the shell's web view drives the strip, momentum included.** The spike, run 2026-12-16 before the arc opened, gave the host's scroll monitor a switch that hands every scroll over a body to the shell's web view with `scrollWheel(with:)` and returns `nil`, and sends every phase edge to the shell. An app-test sent the same real trackpad train over the middle of card B on at0454's flow deck (5 cards in a six-up beside a Layout rail): a began edge, 12 finger deltas of 20 px, an ended edge, then 12 momentum deltas decaying from 18 px. **(verified, measured)**

| | Card B's page | Shell page | Strip offset |
|---|---|---|---|
| As built | 24 wheels, 343 px | none | 0 → 0 |
| Forwarded | none | 24 wheels, 343 px, every one taken by the canvas handler | 0 → 435, the next stop (one 420 px card plus its gap) |

Every forwarded wheel reached the shell's DOM at the pointer's own point, and every momentum delta arrived. The "as built" row also reproduces Tito's report with real events: the card took the whole swipe and the strip did not move.

**[F06] The card under the pointer changes during a gesture.** In the forwarded run, 2 of the 27 events found no body under the pointer: the strip had already moved, and the pointer stood over the gap between two cards. A routing decision made per event would split one swipe between pages. **(verified, measured)**

**[F07] A test can make real scroll events only through the window server.** An `NSEvent` made from a `CGEvent` and handed to `NSApp.sendEvent`, or a `CGEvent` posted with `postToPid`, reaches the window's local monitor with no window (`windowNumber` 0), so the host ignores it and no page sees it. Posting to the session event tap, with the app launched in the harness's foreground mode (`launchTugApp({ foreground: true })`, which sets `TUGAPP_NATIVE_EVENT_MODE=session`), gives the event its window, and the pages see it as they would see a trackpad. **(verified, measured)**

The spike's code, a `nativeScroll` harness verb and the host's forwarding switch, is kept as a patch in `briefs/card-swipe-moves-strip-spike.diff`. It is not in the tree.

---

## Decisions {#decisions}

**[B01] The body decides, once per gesture, whether a swipe belongs to the strip.** Only the body's DOM knows whether something under the pointer scrolls sideways: a wide code block, a table, an editor. A root-level bubble-phase wheel listener in the body page applies the canvas's own test from [F01]: dominant horizontal axis (or Shift with a vertical-only wheel), no horizontally scrollable ancestor of the target, no ⌘/⌃ held (the `use-outer-scroll-on-modifier-wheel.ts` conventions). A sideways swipe inside a code block still scrolls the code block, as it does on the canvas today.

**[B02] The body's claim goes straight to the host, carrying what it already took.** On a claim the body takes the event (`preventDefault`) and posts one `claimSwipe` host message over the WebKit message handler (a new `ToHost` declaration in `tugdeck/src/host/declarations/`), with the sum of the deltas it consumed. No tugcast hop is involved in deciding.

*Resolved in the build:* the page decides on the gesture's first moving event, so the "sum" at the claim is that one event's delta, and events already on their way to the page before the host's latch is in place would otherwise be lost. So the page posts `claimSwipe { delta }` for each event it takes while the gesture is claimed: the first of a gesture is the claim, and the host adds any later ones to the held travel. A claimed gesture also takes its vertical drift (posting nothing for it), so the card never scrolls under a strip swipe ([B04]).

**[B03] The host latches the gesture to the shell, and the shell runs its existing gesture.** On a claim, `MainWindow` sends the shell a `touched` edge and the held deltas, then for the rest of the gesture its `.scrollWheel` monitor hands each event to the shell's web view and returns `nil`, so the body never sees it. The phase edges for the latched gesture (`lifted`, `momentum`) go to the shell too. The shell's `onWheel` from [F01] is reused as is: the forwarded event's DOM target is the card's placeholder, which does not scroll, so its checks pass. The held deltas count toward the hump, so the strip loses no travel. There is one gesture state machine, in the shell.

**[B04] The latch locks the axis for the whole gesture, like a gallery.** It is decided once and held, never read again from the card under the pointer, which moves under it ([F06]). Once claimed, the gesture belongs to the strip until the next `touched` (or, for a mouse wheel with no phases, the same idle quiet the shell already uses). A swipe that drifts vertically partway through never starts scrolling the transcript, and the reverse holds: a gesture the body did not claim stays the card's to the end.

**[B05] A touch during a release slide goes to the shell, wherever the hand is.** Over bare canvas, a touch catches a sliding strip today (`catchSlide` in `deck-canvas.tsx`). Over a card the `touched` edge would go to the body and the strip would slide on under the hand. So the shell tells the host when a settle's slide starts and ends, and while one runs the host sends `touched` to the shell and latches that gesture to it from its first event. A touch over a sidebar is the one exception ([B06]): it never catches the strip. Confirmed by the user, 2026-12-16.

**[B06] The sidebars are excluded from the strip's gestures completely.** A rail member (a pinned sidebar, like Cycles & Arcs in Tito's screenshot) never claims a swipe, never has one latched to the shell, and never catches a sliding strip ([B05]). Its own scrolling is untouched. The rail does not move with the strip, and every red area in Tito's screenshot surrounds the flow card, so this fits the report. The body knows whether its card is a rail member from the arrangement it already holds, and the host knows from the `RailView` the container stands in. The user ruled this, 2026-12-16.

*Resolved in the build:* an ordinary card's page does not hold the arrangement (only an arrangement card does). It holds its `card.context`, which already carried `railSide`. The shell now also writes `inFlow` there, true when the deck is in flow and the card's pane holds a slot (`inFlowStripOf` in `lib/body-shell.ts`). The page claims only when `inFlow` is true and `railSide` is absent. `inFlow` is not drawn, so it never marks a page stale.

**[B07] A focused editor or text field gets no special case.** One that scrolls sideways is covered by [B01]'s scroller test. One that does not lets the swipe through to the strip, which is the gallery behaviour asked for. Confirmed by the user, 2026-12-16.

---

## Open Questions {#open-questions}

- ~~Does `shellWebView.scrollWheel(with:)` work for a forwarded event?~~ Settled by the spike: it does ([F05]). The bus fallback in [F04] is not needed.
- ~~**Is the claim fast enough that the first frames do not stutter?**~~ Answered in the build: on at0454's flow deck, the strip's first frame came 40 ms after a real swipe began over a card and 45 ms after one over bare canvas (at0971, timed from just before each train with the app already active). The hop through the host costs nothing a frame can see, so nothing is tuned for it.

---

## Non-goals {#non-goals}

- **Running the strip's gesture inside the body.** The body could compute offsets and drive the strip through `deckPreviewFlowOffset`, as the Layout card's scrub does. That means a second copy of the hump, tracking and release logic, a tugcast round trip every frame, and the phase edges still landing on the wrong page. Rejected in favour of [B03]. It survives only as the transport fallback in the open question above.
- **Host-only classification.** The host cannot see the DOM, so it cannot tell a code block that scrolls sideways from one that does not. Rejected for [B01].
- **Vertical swipes, pinch, or any new gesture.** This is the existing horizontal strip gesture, reaching over cards. Nothing else changes.
- **Changing how the strip settles or where its stops are.** The release behaviour is the shell's and stays as it is.

---

## Exit {#exit}

One arc. Its first steps, in order:

1. **The `nativeScroll` harness verb ([F07]).** A train of real scroll events with phases and momentum, posted through the session tap, so every later step has an app-test that swipes the way a trackpad does. The spike's version in `briefs/card-swipe-moves-strip-spike.diff` is the starting point; it needs the typed client wrapper the spike skipped.
2. **The claim in the body ([B01], [B02], [B06], [B07]).** The root wheel listener, the in-strip check, and the `claimSwipe` host declaration with its held sum.
3. **The latch in the host ([B03], [B04]).** Routing events and phase edges to the shell for a claimed gesture, ending on the next touch or the quiet.
4. **Catching a slide over a card ([B05]).** The shell reports slide start and end to the host; a touch during one goes to the shell.

App-tests that drive a real swipe over a Session card in the flow, in the harness's foreground mode ([F07]), prove it end to end: the strip moves, it settles to a stop, a sideways scroll in a code block does not move it, and a swipe over a rail card does not move it.
