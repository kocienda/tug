<!-- tug-brief: e2c90e63 -->
# Small-screen fit

**Purpose:** On a laptop at a reduced display resolution, Tug's main window can fail to fit the screen and the deck becomes hard to see and nearly unusable. The window should always fit the screen it is on, and the deck should stay whole when that screen is small.

---

## Purpose {#purpose}

In the user's words: "When I use Tug on my laptop and reduce the screen resolution, the app becomes hard to see... basically unusable. The app's main window that holds the deck/canvas sometimes can't fit on the display (or pushes it right to the limit)."

Two wants were named: the window's minimum size should adjust so the window always fits the monitor it is on, and small screens should get an automatic fit — "the zoom feature is *right there* for us in a way that makes it seem like we can use this to make this accommodation."

---

## Evidence {#evidence}

**[F01] The window's minimum is a fixed 1200×1000 points.** `MainWindow.minWindowSize` in `tugapp/Sources/MainWindow.swift`, set as `minSize` in the window's `init`, with the comment that the Session card and canvas need that much room. It landed in `25ba55512`. A stock 13" MacBook Air has about 1470×880 points of visible frame at its default resolution, so the height floor is already over the screen before any reduction. **(verified** for the code; the laptop figure is Apple's published default, not measured here.)

**[F02] A screen fit exists but runs once, against the wrong screen.** `MainWindow.applyScreenFitConstraints(to:restored:)` caps the frame to the visible frame inset by `screenEdgeMargin`, lowers `minSize` to match, and clamps the origin. It is called only from `init` (one call site), and it reads `NSScreen.main ?? NSScreen.screens.first`, not `window.screen`. Nothing in `tugapp/Sources/` listens for `NSApplication.didChangeScreenParametersNotification`, `windowDidChangeScreen` or a resize ending. So a resolution change, a display unplugged, or the window dragged to a smaller screen after launch leaves the window as it was: over the screen, or with a minimum larger than the screen. **(verified** by reading the code and grepping for the notifications.)

**[F03] When the fit does shrink the window, the deck is laid out at 100 % into too little room.** The fit lowers the window below the size the minimum's own comment says the deck needs, and nothing scales the deck to compensate, so its parts are cramped or clipped. **(inferred** from [F01]/[F02] and the user's report; not reproduced in this session.)

**[F04] View › Zoom is already the mechanism a fit needs.** By [D207] the zoom is `transform: scale(f)` on `#deck-container`, which is sized to the window ÷ f, so layout px never move: the deck lays out at its 100 % layout and the picture of it is scaled. The host owns the factor (`zoomFactor`, levels `0.5…2.0`, persisted under `WebViewPageZoom`); `MainWindow.applyPageZoom(_:completion:)` hands any clamped factor to the deck through one awaited bridge call, persists nothing, and also moves the stage grounds' lattice (`stageGrounds.setZoom`). `setPageZoom` is the user's door and is the one that persists. Only the app-test harness sets a factor between levels today. **(verified** by reading `MainWindow.swift` and `tugdeck/src/lib/page-zoom-store.ts`.)

**[F05] A zoom step is awaited and costs frames.** The deck's store goes `zooming`, writes the transform, waits two delivered frames and every hold (the canvas's settled-resize rail re-tune), then resolves. A zoom applied on every tick of a live resize would queue a step per tick. **(verified** from the store's doc and code.)

**[F06] The zoom readout shows the destination factor when a step lands.** `tugdeck/src/components/chrome/zoom-readout.tsx` raises "90%" in the frame that paints a step, inside the scaled root. The Layout card's Zoom row offers `PAGE_ZOOM_ROW_LEVELS` (`0.7, 0.8, 0.9, 1`) and adds an off-grid factor when one is in force. **(verified.)**

---

## Decisions {#decisions}

**[B01] The window always fits the screen it is on, re-fit whenever that screen or its size changes.** The fit runs against `window.screen` (falling back to the main screen only when the window has none yet), at launch and again on a screen-parameters change (resolution, display added or removed, Dock or menu-bar change) and on the window changing screen. It caps the frame and the resize minimum to the screen's visible frame inset by `screenEdgeMargin`, and clamps the origin. This is the existing `applyScreenFitConstraints` made to listen rather than run once; it rules out a window that is larger than its screen, or cannot be resized down to it, at any time after launch.

**[B02] The deck has a floor size in layout px, and a window smaller than the floor is met with zoom, not a cramped layout.** A fit factor is derived: `min(1, contentWidth ÷ floorWidth, contentHeight ÷ floorHeight)`. The factor the deck is drawn at is the user's zoom × the fit factor, clamped to the existing 50–200 % bounds. Because zoom is a root transform ([F04], [D207]), the deck lays out at the floor and the picture is scaled to the window, so nothing is clipped and nothing reflows. A window at or above the floor has a fit factor of 1 and is exactly as today.

**[B03] The fit factor is derived and never persisted; the user's zoom stays theirs.** It is sent through `applyPageZoom`, which persists nothing, while `setPageZoom` and the View menu keep stepping and persisting the user's own level. Moving back to a large screen brings the fit factor back to 1 and the user's chosen zoom returns by itself. The menu's Zoom In / Zoom Out / Actual Size act on the user's level, and the drawn factor is always their product. This rules out the fit overwriting a saved preference, which would leave a large monitor zoomed out after a laptop session.

**[B04] The fit is applied when a resize ends, and on screen events, never on every live-resize tick.** A zoom step is awaited and costs two frames plus the rail re-tune ([F05]). During a live resize below the floor the deck keeps its last factor; on `windowDidEndLiveResize` the factor is recomputed and applied once. Screen events apply at once. Whether the in-between look during a live resize below the floor is acceptable is a feel judgment taken in the feel check ([Open Questions](#open-questions)).

**[B05] The fit says it is in force.** When the fit factor is below 1, the zoom readout and the Layout card's Zoom row show the factor actually drawn and say that the screen chose it (wording settled in the arc), so a user who sees a smaller deck knows why and knows their own zoom is untouched.

**[B06] The floor's width is 1200 layout px; its height is set by a feel check on a real laptop, and `minWindowSize` stops being a hard window minimum.** The window's own minimum becomes whatever the screen allows ([B01]); 1200×1000 (or its successor) becomes the deck floor of [B02]. The 1000 height means a stock 13" laptop would run at about 88 % at its default resolution (880 ÷ 1000), because height binds. The proposal is a height nearer 800, so default resolution stays at 100 % and the fit engages only when the resolution is reduced; that number is taken by looking at the deck on the laptop, not guessed. The decision is recorded beside [D207] in `tuglaws/design-decisions.md` when the arc lands.

---

## Open Questions {#open-questions}

- **The floor height.** What height does the deck actually need at 100 % before the Session card's prompt area and stat row clip? Settled by a feel check on the user's laptop at default and reduced resolutions, as a step of the arc ([B06]).
- **The live-resize look below the floor.** With [B04], dragging a window smaller than the floor shows the deck cramped until the drag ends, then the fit snaps in. Whether that reads as a glitch is a feel judgment in the same check; if it does, the alternative is a throttled apply during the drag, decided then.

---

## Non-goals {#non-goals}

- **`WKWebView.pageZoom` or CSS `zoom` for the fit.** Rejected by [D207]: WebKit floors faces at 9 zoomed px under both, so small type stops shrinking while boxes do. The fit is the same root transform as View › Zoom.
- **A responsive "small-screen layout" that rearranges the deck.** The deck is laid out at one size and scaled; a second layout for small screens is a separate design and is not wanted here.
- **Persisting the fit as the user's zoom.** Ruled out by [B03].
- **Changing the zoom levels or the 50–200 % bounds.** The fit lives inside them; a screen so small that the fit would go below 50 % draws at 50 % and the window is still fit to the screen ([B01]).

---

## Exit {#exit}

**An arc**, one, with these steps:

1. Make the window fit listen: run it against `window.screen`, and re-run it on screen-parameter changes and on the window changing screen ([B01]).
2. Derive the fit factor as a pure function of content size and floor, with unit tests, and send user zoom × fit through `applyPageZoom` at launch, on screen events and at resize end; keep the View menu stepping the user's level ([B02], [B03], [B04]).
3. Show the fit in the zoom readout and the Layout card's Zoom row ([B05]).
4. Feel check on the laptop at default and reduced resolutions to set the floor height and judge the live-resize look; set the constant, and record the decision beside [D207] ([B06]).
