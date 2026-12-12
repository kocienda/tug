<!-- tug-brief: fb127f52 -->
# Click, Then Adjust: a Cycle's Host Resizes a Beat After the Press

**Purpose:** A press on a cycle's map or rows often opens more than its host has room for, so the user scrolls to read an arc's steps. The host should hold still for a beat after the press and then change its height, larger or smaller, to show what the press opened whole. This brief rolls that behaviour out of the spike into the Session card's cycle shade and the Cycles & Arcs sidebar card.

---

## Purpose {#purpose}

The user asked for a new interaction, tried it in the Cycle Surfaces spike over four rounds, and asked for it to be rolled out:

> there needs to be a solid beat after the user clicks before the control can move… whenever I click on one of the chips in the diagram… there is this click, then adjust beat, and then the view readjusts to give me a complete view where I don't have to scroll.

> The same will have to go for the sidebar card… resize itself with respect to any other sidebar cards that it's in its rail with.

Three corrections made during the trial are part of what is wanted:

> There is no beat, and there needs to be a beat always before any movement or change happens when we are resizing the card from either smaller to larger or larger to smaller.

> clicking in the diagram should never switch the all pending active view… The user is in control of which of those choice group items is the selected one.

> when I click on 10 here, the card resizes but doesn't resize properly to show me all of the steps in arc number 10, which is wrong.

Two things the same conversation settled have already landed in `97bf5d8dc` and are this brief's ground, not its work: every arc row opens to its steps, read through `read_arc`, and the count chips and fold lines are gone from the Pending and Active views.

---

## Evidence {#evidence}

Paths are under `tugdeck/src/` unless they say otherwise. Line numbers are as of `97bf5d8dc`; `sketch-lineage` is at work in `cycle-surface.tsx` and will move them, so a name is the address.

**[F01] The behaviour exists only in the spike, and works from outside the surface.** `spikes/spike-click-then-adjust.tsx` holds two mock hosts, `ShadeHost` and `RailHost`, around the shipped `CycleSurface`. A click listener on the host waits the beat, then one animation frame, then measures the surface's DOM and writes one height to the host's style, which a CSS transition moves. Nothing in the shipped hosts does any of this. **(verified)**, by reading; the user tried it at each round.

**[F02] The spike's rule for the height a host wants is one function, `wantOf`.** With no row open: the height at rest, or more when what is pinned above the rows would leave them under 150 px. With a row open: everything the scroller holds, when that fits in the room there is; otherwise the open rows alone under the pinned part, up to the room. The room is the host's rest height plus what its surroundings can give: the transcript down to a 72 px floor for the shade, each neighbouring card down to a 60 px floor for the rail. **(verified)**

**[F03] When the room runs out, the spike takes height from the map.** `squeezeMap` lowers the wrapped map's `max-block-size`, to no less than 96 px, scrolls the chosen mark into the middle of what is left, and lifts the limit again when nothing is short. This was added after the user reported that arc 10's steps did not all show, and the user raised nothing against it afterwards. **(verified)** that it is in the spike; that it is wanted is my reading of the trial, not a statement of the user's.

**[F04] The spike holds a change of view for the same beat.** `afterBeat` in `spikes/spike-cycle-surfaces.tsx` delays the view's setter by the beat and applies it with `flushSync`, so the rows of the new view are on the page when the height is measured and both reach the screen in one frame. This answered the report that pressing a mark emptied the shade at once. The shipped hosts write the view the moment the choice group is pressed (`writeCycleView` in `components/tugways/cards/session-cycle-shade.tsx` and `components/arcs/arcs-card.tsx`). **(verified)**

**[F05] The shipped shade already holds a height, and the user can set it.** `components/tugways/cards/session-arc-shade.tsx` gives a cycle's shade the height it rose to, or the fraction of the card the user set with the grip on its top edge, and writes it to the DOM as `style.height`. The fraction is clamped to 0.25–0.8 by `clampCycleShadeFrac` (`session-cycle-shade-model.ts`) and kept per card under `cycleShadeHeightKey`. Its comment gives the reason: "held from the rise to the lowering so that a press in the shade never moves the map". The shade is anchored at its bottom, so a taller shade moves its header and map upward. **(verified)**

**[F06] A rail's division runs from stored shares to custom properties, and only two things write it.** The shares are in the deck's imposition (`withRailShares` in `lib/layout-imposer.ts`). `sharedHeightsOf` turns them into heights over each card's floor, and the heights reach the page as one custom property per seam, `--tug-rail-<side>-seam-<k>`, a fraction of the run, written on the canvas and on every shown layer (`components/chrome/deck-canvas.tsx`). A sash drag pins each frame's `top` and `height` inline while the pointer is down, computing them with `cascadedHeights`, which trades with the nearest neighbour first and carries on past a neighbour at its floor. On release it writes every seam property and commits the heights as shares through `setRailShares` (`deck-manager.ts`), which reimposes. The other writer is the verb Resize Sidebars to Fit (`lib/rail-fit.ts`). A rail whose cards cannot all stand at their floors overflows and trades nothing. **(verified)**, by reading the drag path from the pointer to the commit.

**[F07] The sidebar card holds more than one cycle.** `arcs-card.tsx` draws one `CycleSurface` per cycle above the loose arcs, all inside the card's one scroller. The spike's rail drew one. **(verified)**

**[F08] The map's own press already scrolls the list at once, and that moves nothing under the pointer.** `pressOnMap` and `pressOnStrip` in `components/tugways/cycle-surface/cycle-surface.tsx` open the row and reveal it in the list in the same commit (`cycleRevealTop`, `revealUnderPin`). The map is pinned, so the pressed mark stays put. A press on a row scrolls nothing. The spike kept this as it is. **(verified)**

**[F09] One control in the surface still changes the view by itself.** The footer's keeper line has a Show button; `showChanged` opens the rows the keeper changed, and when the view is not All it calls the host's `onAll`, which switches the view to All. The map and strip no longer change the view. **(verified)**

**[F10] An open row's height can change with no press.** An arc that is not running asks for its record when its row opens (`useArcRead` in `lib/arc-read-store.ts`), and its steps are drawn when the answer arrives; a running arc's steps change as it is walked. The spike seeds its records, so its steps are always on the page when the beat ends, and a late answer was never seen there. **(verified)** by reading; the late case is unobserved.

**[F11] The timings tried were a 300 ms beat and a 350 ms move.** The spike offers beats of 150, 300, 450 and 700 ms and moves of 200, 350 and 500 ms, and starts at 300 and 350. The user tried it at the defaults and stated no preference among the others. The shade's own rise is `calc(240ms * var(--tug-timing, 1))`. **(verified)**

**[F12] The law still describes what `97bf5d8dc` removed, and what this brief reverses.** `tuglaws/cycles.md`, under "Three views", says that in Pending and Active the map shows "what has landed as one count" and "what the view leaves out as one count", and that "the list folds the rest into a line that shows everything when pressed". None of that is drawn any more. The same section and the shade's header comments say the shade holds its height so a press never moves the map. **(verified)**

**[F13] Eight app-tests cover the cycle surfaces.** `at0859`, `at0860`, `at0898`–`at0902` and `at0913` passed on the build that carried `97bf5d8dc`. Whether any of them asserts that the shade's height is unchanged by a press was not checked.

**[F14] The Cycles & Arcs card is drawn in a page of its own.** It is registered with `layoutRole: "sidebar"` and `bodyFollows: true` (`components/arcs/arcs-card-registration.tsx`), so its content is in a body page and the shell holds a placeholder for it (`data-body-placeholder` in `components/chrome/card-host.tsx`). The rail's seams, floors and shares are in the shell. The two already speak over the page bus: the card publishes `card.content`, its content height and what its scroller shows, declared in `bus/declarations/card.ts` and read by the shell's `railNaturalOf` for Resize Sidebars to Fit. So the press and the measurement happen in one page and the rail is divided in another. **(verified)**

**[F15] A settled decision forbids the deck from moving a rail's sashes on its own.** [D183] in `tuglaws/design-decisions.md`: "A rail is always divided, its sashes are the hand's, and one verb resizes it on request." It removed a pipeline that recomputed a rail's division from the cards' content heights, because "the deck moved the user's own sashes for reasons the user never asked for", and it records that four attempts to make that behaviour right had failed. `lib/rail-fit.ts` restates it: nothing re-runs the fit, "not a resize, not a content change, not a membership change". **(verified)**

**[F16] The shade lies over the transcript and moves nothing in it.** `.session-arc-shade` is `position: absolute` at the bottom of the transcript's slot, with `max-height: 80%` (`components/tugways/cards/session-arc-shade.css`), and while it is raised the transcript's pane is `inert` (`session-arc-shade.tsx`). A taller shade covers more of the transcript; the transcript's box, its layout and its scroll position do not change. **(verified)**

**[F17] Frames are moved by the settle engine, and a body's page follows its frame.** `components/chrome/settle-engine.ts` tweens a frame's position and height when the arrangement changes, and a sash drag moves frames by writing them directly. I did not trace how a body's page keeps up with a frame whose height is tweened, as opposed to dragged. **(not verified)**

---

## Decisions {#decisions}

### The rule

**[B01] A press never moves its host at once. The host holds still for one beat, then makes one movement to its new height.** This holds for every change that alters the height the host wants: opening a row, closing one, and changing the view; and in both directions, larger and smaller. The beat is what keeps the pressed control under the pointer long enough for the press to register as answered. A second press during the beat starts the beat again, so a run of presses ends in one movement.

**[B02] The row opens at once; only the host waits.** The pressed row opens and the list reveals it in the same commit as today ([F08]). What the beat delays is the host's height. The user sees the press answered immediately, inside the height the host has, and then sees the host make room.

**[B03] The height a host moves to is the spike's rule ([F02]).** Everything, when everything fits in the room. Otherwise the open rows whole, under the pinned header and map. With nothing open, the height at rest, raised when needed so that the rows keep 150 px. The rule is one pure function over numbers, shared by both hosts, with a unit test of its own.

**[B04] When the room runs out, the map gives height to the open rows ([F03]).** It keeps at least one line of marks with the chosen mark in view, and takes its height back when the rows no longer need it. Showing an arc's steps whole outranks showing the whole map, because the steps are what the press asked for. To be revisited if, in the app, a squeezed map reads as the map breaking.

**[B05] A press on the map, the strip or a row never changes the view.** All, Pending and Active are changed by their choice group, and by one other control: the footer's Show, which may switch to All to show what the keeper changed ([F09]). The user ruled on this directly: the diagram must never change the view, and Show changing it is fine. Show says what it is about to show, so the change is one the user asked for. The map and strip already comply; this decision gives the rule a home and a test.

**[B06] A change of view waits the same beat and lands with the height.** This covers the choice group and the footer's Show alike. The view's new rows and the host's new height reach the screen in one frame ([F04]). The pressed control shows its own press at once, as any control does; what waits is the content.

### The hosts

**[B07] The shade's rest is the height it holds today, and an adjustment never changes what is kept.** The rest is the height the shade rose to or the fraction the user set with the grip ([F05]). An adjustment grows from the rest and returns to it; it is never written to the kept fraction. It may pass the four-fifths cap, up to leaving the transcript a floor, because the cap bounds a standing height and an adjustment is not one; the stylesheet's `max-height: 80%` is lifted for an adjusted shade and for nothing else. A drag of the grip while the shade is adjusted sets a new rest, as a drag always has. Nothing has to be done for the transcript: the shade lies over it, and its scroll position is untouched however tall the shade stands ([F16]).

**[B08] This reverses "a press in the shade never moves the map", and says so.** That sentence was the reason the shade holds a height ([F05]). It becomes: a press never moves the map for a beat. The shade's comments and `tuglaws/cycles.md` are changed to say the new rule ([B13]), and a test that asserts the old one is changed to assert the new one, with the reversal named in the commit.

**[B09] The sidebar card's height is a passing ask, granted by the shell and never stored.** The shell turns the ask into heights with `cascadedHeights`, the function a sash drag uses ([F06]), so neighbours give down to their floors, nearest first. The card below is asked first, because growing downward leaves the pressed control where it is, and the card above only for what the one below cannot give. The result reaches the page as the same seam properties a drag's release writes. `setRailShares` is not called: the stored shares are the user's division and are what the rail returns to. An overflowing rail has nothing to give, so there only [B04] applies.

**[B17] The ask crosses the page bus, and the shell says how much room there is.** The card is in a page of its own ([F14]), so two shared stores carry the exchange, declared beside `card.content`. The shell publishes each rail card's room: the most it could stand at with every neighbour at its floor. The card's page runs the beat, measures, applies [B03] and [B04] against that room, and publishes the one height it asks for, or nothing when it is at rest. Because the card knows its room before it asks, the map's give and the card's own scroll start in the same frame as the ask, and nothing is settled in a second pass after the rail has moved.

**[B18] The ask is held in the shell beside the imposition, and the allocation reads it.** It is never part of the imposition, which is stored. It is applied where shares become heights, so every reader of the rail's division sees one answer and a render in the middle of an adjustment cannot put the seams back. It is dropped, and the record's division stands, when the card closes its rows; when the user drags a sash on that rail, which commits the heights as they stand as the new shares; when Resize Sidebars to Fit runs; and when the rail's members change.

*Reversed in part 2026-12-12 by `briefs/cycles-card-accordion-brief.md` [B16]: the ask is now saved beside the stored shares, never written into them, and restored at relaunch together with the card's open sections. It was kept out of the record because a restored ask would hold a neighbour short for rows nobody had open; those rows are restored too now. The rest stands: it is applied where shares become heights, and a sash drag, Resize Sidebars to Fit and a change of members drop it.*

**[B19] This is an exception to [D183], drawn as narrowly as the user's request.** [D183] forbids the deck from moving a rail's sashes for reasons the user never asked for ([F15]). Here the user asked, in so many words, for the card to "resize itself with respect to any other sidebar cards that it's in its rail with". The exception is bounded by three conditions, and each is a test: the seams move only as the answer to a press in the card, one movement per press; the division the hand made is never rewritten; and it returns when the rows close. A change in the card's content that no press caused moves no seam ([B11]). `tuglaws/design-decisions.md` records the exception under [D183] in the same step that builds it.

**[B20] The seams move by the settle engine, and that is proved before it is built on.** The movement is one tween of the frames from the division at rest to the division asked for, over the move's duration, by the path that already moves frames when an arrangement changes ([F17]); the arc adds no second mover. Whether a body's page keeps up with a frame whose height is tweened is the one thing here not read from the code, so the rail's first step is a sampled reading of exactly that, taken before anything else is built on it.

**[B10] In a card with several cycles, the adjustment serves the cycle that was pressed.** The height wanted is that cycle's open rows under its own header and map, and the card scrolls so that cycle's header is at the top ([F07]). Rows open in other cycles stay open and are reached by scrolling. This was not tried in the spike and is my default; it follows from [B03] with the pressed cycle taken as the subject.

### Late content and timing

**[B11] The movement waits for the pressed row's steps, within a bound, and nothing moves without a press.** When the beat ends and the opened row is still waiting on its record ([F10]), the host waits for the answer, for at most one second, and then makes its one movement. After that the host holds until the next press: a change in an open row's height that no press caused, such as an answer that came after the bound or a running arc gaining a step, is reached by scrolling. This keeps the rule whole on both hosts, one press and one movement, and it is what [D183] requires of the rail ([B19]). The host learns that the record has arrived from the store that holds it; it does not poll. The spike never showed a late answer, so the arc confirms this against a slow one.

**[B12] The beat is 300 ms and the move is 350 ms, as two named durations scaled by `--tug-timing`.** These are the values the user tried ([F11]). They are tokens, not numbers at the call sites, so the feel is tuned in one place. The spike keeps its choosers, so other values can still be tried side by side.

### Mechanism and record

**[B13] One implementation serves both hosts, and it keeps the laws the spike kept.** The measuring and the beat live in one module beside the surface. Each host supplies only what it alone knows: its rest, its room, and how a height is granted. Heights are written to the DOM and never held in React state [L06]. The spike's click listener on the host is a spike's shortcut; whether the shipped surface instead tells its host that its open rows changed is the arc's to settle, provided the surface stays one component with no host-specific drawing.

**[B14] The laws are brought true in this arc.** In `tuglaws/cycles.md`, the "Three views" paragraph loses the counts and the fold line ([F12]) and gains [B05], and the host paragraph gains the rule of [B01], what each host gives height from, and [B04]. In `tuglaws/design-decisions.md`, [D183] gains the exception of [B19]. Each is edited in the step that makes it true, not at the end.

**[B15] Each host gets an app-test of the rule.** For the shade and for the sidebar card: after a press that opens a tall row, the host's height is unchanged before the beat ends; after the move, the opened row's last step is inside the host with no scroll; after the row closes, the host is back at its rest; and after a press on the map, the view is the one it was. The tests are sampled, since a height read once after a wait cannot tell a beat from an instant change.

**[B16] The arc opens after `sketch-lineage` joins.** Both change `cycle-surface.tsx` and the laws' cycle sections. The user set the order: this follows that.

---

## Non-goals {#non-goals}

- **Retiring the spike.** The Cycle Surfaces spike and its click-then-adjust hosts stay until the user has confirmed the shipped surfaces.
- **Bringing back counts or folds in any view.** Removed at the user's word: "Pending does not show things that aren't pending!" A mark is one sketch or one arc.
- **A press on the map, the strip or a row that changes the view to show more.** Rejected by [B05]. The first spike round did this and the user called the result disorienting. The footer's Show is the one control that may.
- **A rail that follows its cards' content.** Rejected by [D183] and kept rejected by [B19]: a seam moves in answer to a press and for no other reason.
- **A hard stop with the open row scrolling, in place of the map giving height.** Considered when arc 10 did not fit; the map gives height instead ([B04]).
- **Changing what the grip or a sash keeps.** An adjustment is never saved ([B07], [B09]).
- **Reads for sketches and briefs to match `read_arc`.** Proposed in the same conversation and not asked for here.
- **Replacing the one-line strip of Pending and Active with the wrapped map.** Proposed in the same conversation and not decided.
- **Applying click, then adjust to any other card or shade.** The rule may generalise; this arc is the cycle's two hosts.

---

## Exit {#exit}

**An arc**, opened after `sketch-lineage` joins.

A shape for its first steps:

1. The height rule as a pure function with its unit test ([B03]), and the two durations as tokens ([B12]).
2. The shared module: the beat, the measurement, the map's give ([B01], [B02], [B04], [B13]), proved first against the spike's mock hosts by pointing them at it.
3. The shade: rest from the held height, the passing height above it and above the four-fifths cap, the grip's behaviour while adjusted, the view held for the beat ([B06], [B07], [B08]), with its app-test.
4. The sidebar card, in this order: the sampled reading of a body's page under a tweened frame ([B20]); the two shared stores and the shell's room ([B17]); the ask held beside the imposition and read by the allocation, with what drops it ([B09], [B18]); several cycles in one card ([B10]); the exception written under [D183] ([B19]); its app-test.
5. The wait for a late record ([B11]).
6. The footer's Show held for the beat like any change of view, and the cycle law ([B05], [B06], [B14]).

Steps 3 and 4 do not depend on each other; both depend on 2.
