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

**[F05] Whether a forwarded `NSEvent` drives WebKit correctly is unknown.** The chosen design hands scroll events to the shell's web view with `scrollWheel(with:)`. Nothing read here confirms that WebKit then dispatches a DOM `wheel` at the event's point with its phases and momentum intact. A spike settles it. **(not verified)**

---

## Decisions {#decisions}

**[B01] The body decides, once per gesture, whether a swipe belongs to the strip.** Only the body's DOM knows whether something under the pointer scrolls sideways: a wide code block, a table, an editor. A root-level bubble-phase wheel listener in the body page applies the canvas's own test from [F01]: dominant horizontal axis (or Shift with a vertical-only wheel), no horizontally scrollable ancestor of the target, no ⌘/⌃ held (the `use-outer-scroll-on-modifier-wheel.ts` conventions). A sideways swipe inside a code block still scrolls the code block, as it does on the canvas today.

**[B02] The body's claim goes straight to the host, carrying what it already took.** On a claim the body takes the event (`preventDefault`) and posts one `claimSwipe` host message over the WebKit message handler (a new `ToHost` declaration in `tugdeck/src/host/declarations/`), with the sum of the deltas it consumed. No tugcast hop is involved in deciding.

**[B03] The host latches the gesture to the shell, and the shell runs its existing gesture.** On a claim, `MainWindow` sends the shell a `touched` edge and the held deltas, then for the rest of the gesture its `.scrollWheel` monitor hands each event to the shell's web view and returns `nil`, so the body never sees it. The phase edges for the latched gesture (`lifted`, `momentum`) go to the shell too. The shell's `onWheel` from [F01] is reused as is: the forwarded event's DOM target is the card's placeholder, which does not scroll, so its checks pass. The held deltas count toward the hump, so the strip loses no travel. There is one gesture state machine, in the shell.

**[B04] The latch locks the axis for the whole gesture, like a gallery.** Once claimed, the gesture belongs to the strip until the next `touched` (or, for a mouse wheel with no phases, the same idle quiet the shell already uses). A swipe that drifts vertically partway through never starts scrolling the transcript, and the reverse holds: a gesture the body did not claim stays the card's to the end.

**[B05] A touch during a release slide goes to the shell, wherever the hand is.** Over bare canvas, a touch catches a sliding strip today (`catchSlide` in `deck-canvas.tsx`). Over a card the `touched` edge would go to the body and the strip would slide on under the hand. So the shell tells the host when a settle's slide starts and ends, and while one runs the host sends `touched` to the shell and latches that gesture to it from its first event.

**[B06] Cards outside the flow strip do not move it.** A swipe over a rail member (the pinned sidebar, like Cycles & Arcs in Tito's screenshot) does not claim, because the rail does not move with the strip. Every red area in Tito's screenshot surrounds the flow card, so this fits the report. The body knows whether its card is in the strip from the arrangement it already holds.

**[B07] A focused editor or text field gets no special case.** One that scrolls sideways is covered by [B01]'s scroller test. One that does not lets the swipe through to the strip, which is the gallery behaviour asked for.

---

## Open Questions {#open-questions}

- **Does `shellWebView.scrollWheel(with:)` work for a forwarded event?** ([F05]) It needs to deliver a DOM `wheel` to the shell at the event's location, with momentum events following, while the body is the window's hit target. The arc's first step is this spike. If it fails, the fallback is the bus route in [F04]: the body forwards each delta to the shell's gesture over `DECK_BUS`, with the phase edges still latched to the shell by the host. That changes [B03]'s transport, not its decision that one gesture state machine lives in the shell.
- **Is the claim fast enough that the first frames do not stutter?** The body takes the first deltas before the host latches. The hump should cover the gap, but only the live app shows it. Measure on the real deck before tuning.

---

## Non-goals {#non-goals}

- **Running the strip's gesture inside the body.** The body could compute offsets and drive the strip through `deckPreviewFlowOffset`, as the Layout card's scrub does. That means a second copy of the hump, tracking and release logic, a tugcast round trip every frame, and the phase edges still landing on the wrong page. Rejected in favour of [B03]. It survives only as the transport fallback in the open question above.
- **Host-only classification.** The host cannot see the DOM, so it cannot tell a code block that scrolls sideways from one that does not. Rejected for [B01].
- **Vertical swipes, pinch, or any new gesture.** This is the existing horizontal strip gesture, reaching over cards. Nothing else changes.
- **Changing how the strip settles or where its stops are.** The release behaviour is the shell's and stays as it is.

---

## Exit {#exit}

One arc. Its first steps, in order:

1. **The spike ([F05]).** Forward a scroll event from the monitor to the shell's web view while a body is under the pointer, and confirm the shell's `onWheel` sees deltas, phases and momentum. The answer picks [B03]'s transport.
2. **The claim in the body ([B01], [B02], [B06], [B07]).** The root wheel listener, the in-strip check, and the `claimSwipe` host declaration with its held sum.
3. **The latch in the host ([B03], [B04]).** Routing events and phase edges to the shell for a claimed gesture, ending on the next touch or the quiet.
4. **Catching a slide over a card ([B05]).** The shell reports slide start and end to the host; a touch during one goes to the shell.

App-tests that drive a real swipe over a Session card in the flow prove it end to end: the strip moves, it settles to a stop, a sideways scroll in a code block does not move it, and a swipe over a rail card does not move it.
