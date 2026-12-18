<!-- tug-brief: 6f947e9c -->
# The compositor at rest

**Purpose:** WindowServer spends a large share of a core on a Tug that is doing nothing, and what Tug asks it to composite grows with layers and pages nobody can see. This brief settles the rule those are cut by, the gauge each cut is read against, and the order they are taken in.

---

## Purpose {#purpose}

From the reporter's readings on issue 182: "At rest, WindowServer used ~33% of a core and the GPU ~23%, while the deck reported 0 rendering updates/s and no animations. What is being composited at rest is unexplained." And from 2026-09-27, the user on an earlier form of the same cost: "We should be paying *zero* for this content not on screen."

The shared report and findings are in `briefs/constrained-mac-brief.md`, cited here as direction [F01] to [F10] and [B01] to [B04].

This brief was first written to wait on the finding of `fullscreen-stall-cause`. That arc was discarded on 2026-12-17 with no findings the user kept, so this brief stands on its own: it reads what each cut buys as it goes, instead of inheriting a ranking.

---

## Evidence {#evidence}

**[F01] Pages nobody sees keep painting at the display's rate** — direction [F07]. Each case in `applyVisibility` (`tugapp/Sources/BodyViewController.swift`) has a stated reason: a page loaded into a hidden view runs no frame callback, so a body not yet shown must paint to say it has painted; a parked body paints so the cut back finds its layer current; a tab sibling paints so a tab switch is immediate. Each is held at layer opacity 0 with its view unhidden. **(verified by reading the function)**

**[F02] Loops that can be on screen at rest** — the caret blink in a focused editor (`tugdeck/src/components/tugways/editor-kit/caret-layer.ts`), stepped with linear holds so Core Animation runs it; the arc lifecycle mark's breath (`tugdeck/src/components/arcs/arc-lifecycle-mark.css`) and the arc track's active cell (`tugdeck/src/components/tugways/tug-arc-track.css`) for any arc not stopped, including one waiting on the user. Each is an opacity loop the compositor runs. That each forces a composite of the whole stack at the display's rate is inference. **(the loops were read by sweep)**

**[F03] Standing layers inside each page** — `will-change: transform` on every pane, permanently (`tugdeck/src/components/tugways/tug-pane.css:344`); two full-pane `mix-blend-mode` pseudo-elements per pane (`tug-pane.css:2101`, `:2115`), at opacity 0 when the pane is focused, and a second pair in a body page (`tugdeck/src/body/body-page.css:86`, `:92`). **(verified on 2026-12-17)**

**[F04] Standing layers in the host** — direction [F06]: two full-window transparent web views (the shell, and the overlay above every card) with the cards between them, one empty full-window stage view per workspace with the inactive ones at opacity 0, a ground view that fills and is not marked opaque, and finished animations retained with `isRemovedOnCompletion = false` (`tugapp/Sources/MainWindow.swift:212`, `:2011`, `:2728`). **(verified on 2026-12-17)**

**[F05] The pages are already quiet; the window server was never read** — `14299f56a` and `009a6265e` brought WebContent at rest on a visible Release build from 10.85% to 0.70% of a core, with every body page at 0.03 to 0.05%, and `tests/app-test/at0980-idle-pages-hold-no-motion.test.ts` holds that. Neither arc read WindowServer or the GPU. `briefs/animations-zero-at-rest-brief.md` set its invariant in a page too. A deck can meet every page-side invariant and still have WindowServer compositing every frame, which is direction [F08]. **(read from those commits and that brief)**

**[F06] A covered window hides the cost** — `briefs/idle-page-probe-brief.md` [F05]: a scratch deck read 0.32% of a core while another window covered it and every page reported `visibilityState: "hidden"`, and 3.68% once visible. Any reading taken behind another window is a reading of nothing. **(verified in that arc)**

**[F07] The arc before this one stalled on readings it could not take alone** — `fullscreen-stall-cause` required the charger out, Low Power Mode on, the built-in display at 120 Hz, and a fresh instance past the setup wizard, each the user's hands, and reached step 6 of 8 waiting on them. This Mac usually drives one Studio Display at 60 Hz on AC. **(read from that arc's record)**

**[F08] The gauge of [B01] cannot be taken while the user works** — it needs Tug really frontmost and then really hidden for 60 s each, twice, fullscreen and windowed: eight minutes of a held screen for one reading, owed again after each cut. The arc's first attempt at it was stopped by the user on 2026-12-17: "These long tests where I need to stop using the computer just simply are never gonna fly", and "focus on things that we can test right away with regular app tests". **(the user's ruling)**

---

## Decisions {#decisions}

**[B01] The gauge is the difference Tug makes to WindowServer, read with Tug at rest.** WindowServer's share of a core and the GPU's utilization over 60 s with Tug frontmost, every page `visibilityState: "visible"`, and nothing moving; then the same 60 s with Tug hidden (⌘H), on the same display and window size. The difference is Tug's. Read twice per reading, fullscreen and windowed, with a caret in a composer and an arc waiting on the user, since that is the deck people leave open. The target is a difference near zero. A reading that cannot show the visibility rule ([F06]) is taken again, and none is read in the first three minutes after a launch.

**[B02] The gauge needs no hands but the user's ⌘H, and takes the display it finds.** Because [B01] is a difference on one machine in one state, it holds on the Studio Display at 60 Hz on AC as well as on a laptop at 120 Hz on battery. This arc does not wait on direction [B01]'s Low Power Mode or the built-in panel ([F07]); a reading the user offers under them is welcome and is reported beside the rest, never required. Readings come from the app-test harness's own instance where it can hold the screen, and otherwise from the user's running Release app read-only, with the user asked to bring it forward and leave it. Nothing is synthesized on the user's app.

**[B03] The reading is a script the arc checks in.** Two `ps` snapshots for each process's share of a core, `ioreg` IOAccelerator utilization once a second, and each page's `visibilityState`, in one command whose output says whether the reading counts. The next arc's reading is then the same reading.

**[B09] No step waits on the gauge; each cut is proven by a background app-test. Revises [B01], [B02], [B03] and [B07].** After [F08], every check in this arc is a regular app-test: a background launch, inside the per-file budget, that never takes the screen. A cut is kept when such a test reads the structural fact the cut claims (a page nobody can see reads `hidden`; a view is hidden or absent; a style or a layer is not there at rest) and the gesture tests of [B08] stay green. The gauge script (`tests/app-test/scripts/rest-gauge.ts`, `just rest-gauge`) stays as a command the user may run on their own app when they choose; no step runs it, and no before or after reading is owed. What is given up is knowing what each cut bought the window server, and "moved nothing" is no longer a reason to revert: a cut whose fact cannot be read by an app-test is not made.

**[B10] The at-rest loops are left alone. Revises [B05].** Whether the caret blink and the arc mark's breath force a full composite is inference ([F02]), and only the gauge could settle it. With no reading there is nothing to tell a better drawing from a worse one, so this arc changes neither loop.

**[B04] A page nobody can see does not paint, and each exception is bounded in time.** The three reasons in [F01] are real, so each keeps its page painting for as long as its reason holds and no longer: until a not-yet-shown body has said it painted, for a stated horizon after a workspace parks, and for the tab siblings a reading shows a switch actually needs.

*Resolved in the arc:* a page not shown yet paints until its content has painted, then is hidden with its first frame taken, as a page made ahead already was. A page parked by a cut paints for 30 s (`BodyLifecycle.parkPaintAfter`), then has its last frame taken and is hidden behind it, the frame standing for it at the cut back until it paints as shown; a card the shell keeps awake is bounded the same way, since its dormant clock never runs. `at0981` holds both halves. A tab sibling is left painting: a hidden sibling would need a last frame of its own to stand for it at the switch, and the park-frame queue takes none for siblings, so hiding one would trade a blank tab switch for the saving. That is the brief's first open question, answered without the reading it asked for, since [B09] takes no reading.

**[B05] Nothing loops at rest that makes the window server composite more than its own area.** A caret that blinks and an arc mark that breathes are wanted. How each is drawn so that its cost is its own small region, at its own rate, is the arc's to find and read.

**[B06] A layer exists while it has something to draw.** The overlay page is present while it draws something. Inactive stages are hidden. A surface that fills is marked opaque. `will-change` is on a pane during its motion. A blend layer is on a pane that is receded. Finished animations come off their layers.

*Resolved in the arc, host side.* The ground is marked opaque (`StageGroundView`, read by `at0982`). Inactive stages stay at opacity 0 rather than hidden: a page inside one, made ahead or parked inside its 30 s horizon, paints on purpose ([B04]), and a hidden ancestor would stop it; the compositor skips an opacity-0 subtree as it skips a hidden one, so hiding the stage would buy nothing the page-side cut has not. The overlay page stays present: it draws modals, tooltips and drags whose first frame must be ready when they rise ([B08]), the host has no word from the page for "nothing drawn", and with no background and nothing drawn its layer has no contents to composite. Both were weighed and left, so neither is proposed again without a reading that says otherwise.

*Resolved in the arc, page side.* The pane's standing `will-change: transform` and the two blend pseudo-elements stay as they are, so the page-side cut is not made. Each was made to stand on purpose, and the code says why: a frame that becomes a layer only when a slide begins is rasterised whole, the session card at Retina scale, inside the slide's first frame and again when it ends (`tug-pane.css`, the rule on `.tug-pane`); putting the layer up a frame early only moves that raster in front of the motion, so the gesture's first frame lands later. The blend layers exist on every frame so that a focus change is an opacity step on a layer that already stands, one compositor frame ([D203]); making them exist only on a receded pane turns every focus change into a paint of two full-pane blend layers. Both would make a gesture worse, which [B08] forbids, and a layer whose content does not change gives the window server nothing to redraw at rest, so the cut buys nothing [B06] was written for. Not proposed again without a reading that says otherwise.

**[B07] The cuts are taken one at a time, each read against the gauge.** In the order the code suggests is largest: hidden pages ([B04]), the host's standing layers ([B06], host side), the at-rest loops ([B05]), the page-side layers ([B06], page side), retained animations. Each step reads [B01] after its change. A cut that moves the gauge stays. A cut that moves nothing and adds complexity is reverted and named in the arc's report as tried and dropped, so it is not proposed again.

**[B08] No cut makes a gesture worse.** Every cut that stops something painting or removes a layer must leave the first frame of the gesture that brings it back where it was: a tab switch, a workspace switch, a card unfold. The motion app-tests that cover those gestures are run on the step that touches them, and the per-page invariant `at0980` holds stays green.

---

## Open Questions {#open-questions}

- **Whether a tab sibling needs to paint at all.** Answered under [B04]: it keeps painting in this arc, because nothing stands for it at a switch if it does not.
- **What is left when every cut is in.** If the difference in [B01] is still well above zero, the arc ends by naming what was ruled out and what remains, and that is the next brief's evidence.

---

## Non-goals {#non-goals}

- **Changing the shell-over-bodies architecture.** Shell, bodies and overlay stay three kinds of page (`tuglaws/shell-and-bodies.md`). This work changes when each is present and opaque.
- **Removing the caret blink or the arc mark's breath.** [B05] keeps them.
- **Finding the cause of the fullscreen stalls.** That arc was discarded. A difference in [B01] between fullscreen and windowed is reported, not chased.
- **Lab switches, a stall recorder, or a matrix of window states and rates.** The discarded arc's apparatus is not rebuilt here.
- **tugcast, the composer, and launch.** `briefs/background-work-diet-brief.md`, landed.

---

## Exit {#exit}

An arc, `compositor-at-rest`. A shape for its steps:

After [B09] and [B10]:

1. The reading script ([B03]), kept as a command the user may run; no reading is taken.
2. Hidden pages and their bounded exceptions ([B04]); an app-test reads each page's visibility.
3. The overlay page's presence, hidden stages and the opaque ground ([B06]); an app-test reads the host's views.
4. Withdrawn ([B10]).
5. `will-change` and the blend layers inside pages ([B06]); an app-test reads the styles at rest and in motion.
6. Retained animations ([B06]); an app-test reads the layers after each transition.
7. Withdrawn: each step runs its own gesture tests ([B08]), and there is no after reading.
8. The doctrine: `tuglaws/animation-doctrine.md` gains the rules the cuts landed, and the gauge as the reading to take by hand.
