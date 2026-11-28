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

**[F06] A rail card's height is the imposer's, and part of it is the user's.** `lib/layout-imposer.ts` divides a rail among its cards: each has a floor, the division between them is stored shares the user sets by dragging a sash ("the division is the hand's"), and a push past one neighbour's floor carries on to the next (`cascadedHeights`). A rail whose cards cannot all stand at their floors is a strip and trades nothing. The card root, `.rail-card`, is the card's one scroller at 100% of the height it is given (`components/tugways/cards/rail-card-shell.css`). **(verified)** from the module's own documentation and the stylesheet; I did not read the allocator's code path from a drag to the DOM, and the spike's rail is three fixed heights that stand in for none of it.

**[F07] The sidebar card holds more than one cycle.** `arcs-card.tsx` draws one `CycleSurface` per cycle above the loose arcs, all inside the card's one scroller. The spike's rail drew one. **(verified)**

**[F08] The map's own press already scrolls the list at once, and that moves nothing under the pointer.** `pressOnMap` and `pressOnStrip` in `components/tugways/cycle-surface/cycle-surface.tsx` open the row and reveal it in the list in the same commit (`cycleRevealTop`, `revealUnderPin`). The map is pinned, so the pressed mark stays put. A press on a row scrolls nothing. The spike kept this as it is. **(verified)**

**[F09] One control in the surface still changes the view by itself.** The footer's keeper line has a Show button; `showChanged` opens the rows the keeper changed, and when the view is not All it calls the host's `onAll`, which switches the view to All. The map and strip no longer change the view. **(verified)**

**[F10] An open row's height can change with no press.** An arc that is not running asks for its record when its row opens (`useArcRead` in `lib/arc-read-store.ts`), and its steps are drawn when the answer arrives; a running arc's steps change as it is walked. The spike seeds its records, so its steps are always on the page when the beat ends, and a late answer was never seen there. **(verified)** by reading; the late case is unobserved.

**[F11] The timings tried were a 300 ms beat and a 350 ms move.** The spike offers beats of 150, 300, 450 and 700 ms and moves of 200, 350 and 500 ms, and starts at 300 and 350. The user tried it at the defaults and stated no preference among the others. The shade's own rise is `calc(240ms * var(--tug-timing, 1))`. **(verified)**

**[F12] The law still describes what `97bf5d8dc` removed, and what this brief reverses.** `tuglaws/cycles.md`, under "Three views", says that in Pending and Active the map shows "what has landed as one count" and "what the view leaves out as one count", and that "the list folds the rest into a line that shows everything when pressed". None of that is drawn any more. The same section and the shade's header comments say the shade holds its height so a press never moves the map. **(verified)**

**[F13] Eight app-tests cover the cycle surfaces.** `at0859`, `at0860`, `at0898`–`at0902` and `at0913` passed on the build that carried `97bf5d8dc`. Whether any of them asserts that the shade's height is unchanged by a press was not checked.

---

## Decisions {#decisions}

### The rule

**[B01] A press never moves its host at once. The host holds still for one beat, then makes one movement to its new height.** This holds for every change that alters the height the host wants: opening a row, closing one, and changing the view; and in both directions, larger and smaller. The beat is what keeps the pressed control under the pointer long enough for the press to register as answered. A second press during the beat starts the beat again, so a run of presses ends in one movement.

**[B02] The row opens at once; only the host waits.** The pressed row opens and the list reveals it in the same commit as today ([F08]). What the beat delays is the host's height. The user sees the press answered immediately, inside the height the host has, and then sees the host make room.

**[B03] The height a host moves to is the spike's rule ([F02]).** Everything, when everything fits in the room. Otherwise the open rows whole, under the pinned header and map. With nothing open, the height at rest, raised when needed so that the rows keep 150 px. The rule is one pure function over numbers, shared by both hosts, with a unit test of its own.

**[B04] When the room runs out, the map gives height to the open rows ([F03]).** It keeps at least one line of marks with the chosen mark in view, and takes its height back when the rows no longer need it. Showing an arc's steps whole outranks showing the whole map, because the steps are what the press asked for. To be revisited if, in the app, a squeezed map reads as the map breaking.

**[B05] A press in the surface never changes the view.** All, Pending and Active are changed by their choice group and by nothing else. The map and strip already comply; this decision is recorded so the rule has a home and a test.

**[B06] A change of view the user makes waits the same beat and lands with the height.** The view's new rows and the host's new height reach the screen in one frame ([F04]). The choice group shows the pressed choice at once, as any control shows its own press; what waits is the content.

### The hosts

**[B07] The shade's rest is the height it holds today, and an adjustment never changes what is kept.** The rest is the height the shade rose to or the fraction the user set with the grip ([F05]). An adjustment grows from the rest and returns to it; it is never written to the kept fraction. It may pass the grip's 0.8 cap, up to leaving the transcript a floor, because the cap bounds what the user sets as a standing height and an adjustment is not one. A drag of the grip while the shade is adjusted sets a new rest, as a drag always has.

**[B08] This reverses "a press in the shade never moves the map", and says so.** That sentence was the reason the shade holds a height ([F05]). It becomes: a press never moves the map for a beat. The shade's comments and `tuglaws/cycles.md` are changed to say the new rule ([B13]), and a test that asserts the old one is changed to assert the new one, with the reversal named in the commit.

**[B09] The sidebar card takes height through the rail's own allocator, as a passing ask.** It asks for the height [B03] gives; the allocator grants it by the rule a sash drag already follows, neighbours giving down to their floors ([F06]), with the card below asked first because growing downward leaves the pressed control where it is. The ask is not a stored share: the user's division of the rail is untouched and is what the card returns to. A rail standing as a strip has nothing to give, so there only [B04] applies.

**[B10] In a card with several cycles, the adjustment serves the cycle that was pressed.** The height wanted is that cycle's open rows under its own header and map, and the card scrolls so that cycle's header is at the top ([F07]). Rows open in other cycles stay open and are reached by scrolling. This was not tried in the spike and is my default; it follows from [B03] with the pressed cycle taken as the subject.

### Late content and timing

**[B11] The movement waits for the pressed row's steps, within a bound, and later changes follow directly.** When the beat ends and the opened row is still waiting on its record ([F10]), the host waits for the answer, for at most as long again as the beat, and then makes its one movement. After that, a change in an open row's height that no press caused, such as a running arc gaining a step, moves the host with no beat, since no control is under a pointer waiting to be read. The host observes the rows' size for this; it does not poll. This is my design for a case the spike never showed, and the arc should confirm it against a slow answer.

**[B12] The beat is 300 ms and the move is 350 ms, as two named durations scaled by `--tug-timing`.** These are the values the user tried ([F11]). They are tokens, not numbers at the call sites, so the feel is tuned in one place. The spike keeps its choosers, so other values can still be tried side by side.

### Mechanism and record

**[B13] One implementation serves both hosts, and it keeps the laws the spike kept.** The measuring and the beat live in one module beside the surface. Each host supplies only what it alone knows: its rest, its room, and how a height is granted. Heights are written to the DOM and never held in React state [L06]. The spike's click listener on the host is a spike's shortcut; whether the shipped surface instead tells its host that its open rows changed is the arc's to settle, provided the surface stays one component with no host-specific drawing.

**[B14] `tuglaws/cycles.md` is brought true in this arc.** The "Three views" paragraph loses the counts and the fold line ([F12]) and gains [B05]. The host paragraph gains the rule of [B01], what each host gives height from, and [B04]. The law is edited in the step that makes it true, not at the end.

**[B15] Each host gets an app-test of the rule.** For the shade and for the sidebar card: after a press that opens a tall row, the host's height is unchanged before the beat ends; after the move, the opened row's last step is inside the host with no scroll; after the row closes, the host is back at its rest; and after a press on the map, the view is the one it was. The tests are sampled, since a height read once after a wait cannot tell a beat from an instant change.

**[B16] The arc opens after `sketch-lineage` joins.** Both change `cycle-surface.tsx` and the laws' cycle sections. The user set the order: this follows that.

---

## Open Questions {#open-questions}

- **Does the footer's Show stay in the view?** It is the one control left that switches the view to All ([F09]). The user's rule was stated about the diagram, with the reason that "the user is in control of which of those choice group items is the selected one", and that reason covers Show as well. I asked and the question was not answered. My recommendation: Show opens the changed rows the current view holds and never changes the view; a change on a row the view leaves out is found in All. The arc should take this default unless the user says otherwise before it opens.
- **How does a passing ask reach the rail's allocator?** [B09] says what it must do and not how. Settling it means reading `lib/layout-imposer.ts` from a sash drag through to the heights on the page, which this brief did not do ([F06]). In particular: where a height that is neither a stored share nor a drag in progress can live, and how it is dropped when the card's cycle changes or the rail is rearranged.
- **What does the transcript do while the shade is over more of it?** In the spike the transcript is a grey stand-in that shrinks. In the Session card the shade covers the transcript from below; whether the transcript's scroll position needs holding while the shade grows and shrinks was not looked at.

---

## Non-goals {#non-goals}

- **Retiring the spike.** The Cycle Surfaces spike and its click-then-adjust hosts stay until the user has confirmed the shipped surfaces.
- **Bringing back counts or folds in any view.** Removed at the user's word: "Pending does not show things that aren't pending!" A mark is one sketch or one arc.
- **A press that changes the view to show more.** Rejected by [B05]. The first spike round did this and the user called the result disorienting.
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
3. The shade: rest from the held height, the passing height above it, the grip's behaviour while adjusted, the view held for the beat ([B06], [B07], [B08]), with its app-test.
4. The sidebar card: the passing ask through the allocator, several cycles in one card ([B09], [B10]), with its app-test. This is the step with the most unread code under it.
5. Late content ([B11]).
6. The footer's Show, by the open question's answer, and the law ([B05], [B14]).

Steps 3 and 4 do not depend on each other; both depend on 2.
