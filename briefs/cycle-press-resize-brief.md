<!-- tug-brief: d3081f16 -->
# The card resizes after every press, and the shade opens on the work in hand

**Purpose:** The Cycles & Arcs card no longer reads as resizing itself after a press, its view control crowds the cycles under it, and the Session card's cycle shade opens to a map alone, drawn too large and too loud. Fix the card's control and its resize, and make the shade open on the session's own arc with a smaller, quieter map.

---

## Purpose {#purpose}

The user, after using the surfaces that landed in `66d276a05`:

> The all|pending|active control simply smashes on into the content below it. It should be aligned to the right.

> We lost much of the very nice auto-resizing of the sidebar card, and we lost the idea of the click beat resize that we had before… when I click on an element, that causes a resize, that there's a beat, there's a delay, and then a pleasant animation that resizes the component accordingly. We need to bring that back. Whenever I click in that card, we need to resize it and the other rail to show the user what they intend to see.

> When I open the cycle:arc session card shade, the map is all I see, and that's not really very effective, we should, by default, open up to the active arc in that session, if there is one.

> I think we should go with a smaller sizing for the cycle map… sized better with respect to the other user interface elements.

> the map is too big. And the arrow between the sketch, and the arc, collide, the accented ringed selection is too prominent. And we need to figure out how to drain out this accent color because it draws the eye too much.

---

## Evidence {#evidence}

Paths are under `tugdeck/src/` unless they say otherwise.

**[F01] The view control has top padding only and is laid out at the leading edge.** `.arcs-cycles-view` in `components/arcs/arcs-card.css` is a flex row with `padding: var(--tug-space-md) var(--tug-space-lg) 0`: nothing below it, and no alignment to the trailing edge. The cycle's header starts directly under the control's border, as the user's screenshot shows. **(verified)**

**[F02] The beat-then-resize mechanism is still wired.** `useCycleAdjust` (`components/tugways/cycle-surface/cycle-adjust.ts`) is mounted in `ArcsCycles` in `components/arcs/arcs-card.tsx` with its rail host (`railRoomOf`, `setRailAsk`). Three presses route through `adjust.hold`: an arc row and the chevron (`pick` in `cycle-ledger.tsx`), and the view control (`holdView` in `arcs-card.tsx`). The selectors a settle reads (`[data-slot="cycle-surface-asset"][data-open]`, `[data-slot="cycle-surface-pin"]`) are still on the elements. **(verified by reading; not measured on a running card)**

**[F03] Why the resize reads as lost is not established.** No reading was taken from a running card. What the code shows: with no room on the rail the host returns `rest` as `room` and nothing moves, by design; a settle with nothing open and a want at or under the rest calls `grant(null)`, which returns the card to its rail share and never fits it smaller than that share. Either could read as "no resize". The opened arc's layout changed in `66d276a05` (the work, about and verbs parts) and no test measured the settle against it. **(inference; a reading of the settle's spans and its grant on the running card confirms or rules out each)**

**[F04] The Shelved fold bypasses the beat.** `ArcsShelved` in `arcs-card.tsx` opens on a plain `useState` setter with no call to `adjust.hold`, so opening it changes the card's content with no beat and no resize. The loose arc rows and plan rows under the cycles were not read for the same. **(verified for Shelved)**

**[F05] The shade rises closed, by a constant.** `CYCLE_SHADE_REST` in `cycle-surface/cycle-lines.ts` is `{ shown: null, open: false }`, documented "the shade as it rises: the arc in hand on the line, closed", and `CycleMapped` (`cycle-mapped.tsx`) starts both its picked and its drawn state from it. **(verified)**

**[F06] The shade draws the map at its larger size.** `CycleMapped` passes `size="full"` to the map. `components/tugways/cycle-map.tsx` has two sizes, `full` and `compact`; `cycle-map.css` gives `compact` its own measures (12 px number, 11 px seal letter, 5 px tile padding, 6 px radius). A tile's and a seal's box and place come from the layout's measures, written inline, so the size is the layout's as well as the stylesheet's. **(verified)**

**[F07] The chosen shape wears a 2 px ring at a 2 px offset, in a loud tone.** `.tug-cycle-map-tile[data-chosen]` is `outline: 2px solid` in the accent border tone, `outline-offset: 2px`; a chosen seal is the same in the data tone or its want's hue. The accent tone is also the ready tile's border and mark, and the wires into the chosen or hovered tile. In the user's screenshot the one tile is the session's own, so it is chosen at rest, and ring, border and wire are all accent or near it. **(verified)**

**[F08] The wire's arrowhead meets the chosen ring.** The ring stands 4 px outside the tile's edge (2 px offset plus 2 px width), and the wire ends at the tile's edge, so the head is drawn inside the ring. **(inference from [F07] and the screenshot; the wire's end point in the layout was not read)**

---

## Decisions {#decisions}

**[B01] The view control stands at the trailing edge, with space under it.** It is the card's one control above the cycles; right-aligned it sits over the counts and chevrons it governs, and the space under it is the card's section measure, so it stops crowding the first cycle's header [F01].

*Resolved by the base, 2026-12-01:* `7af0be73a` removed the card's three views and their control, so this decision has nothing left to place; the chevron is the card's only control over a cycle's lines.

**[B02] Every press on the card that changes what it shows waits the beat, then resizes the card and its rail once.** This is the rule of `briefs/cycle-click-then-adjust-brief.md`, restated as covering the whole card: the arc rows, the chevron, the view control, the Shelved fold [F04], and the Completed and Dropped folds when `briefs/cycle-finished-work-brief.md` lands. A press that changes nothing visible moves nothing.

*Reversed 2026-12-12 for the Cycles & Arcs card by `briefs/cycles-card-accordion-brief.md` [B11]–[B13]: a press on the card changes what it shows at once, in place, by the accordion's own animation, and the card sends its one fitted height in the press's own frame. The beat was there because a press could close a sibling above what was pressed; with every press toggling its own section alone, nothing above a pressed header moves. The shade keeps the beat.*

**[B03] A press fits the card to its content, in both directions.** Larger when a press opens more than the card shows, up to the room the rail can give; smaller when it closes, down to the height of what the card then shows, even when that is less than its rail share. The height a press freed goes to the card's neighbours. With no room to grow the card scrolls and nothing moves, as today. This reverses the settle's floor at the rail share [F03].

*Resolved in the work, 2026-12-01:* the fit stops at the card's own least height, 240 px in its size policy, which the rail holds every member to; below the rail share is what this decision reverses, not the card's declared minimum. The reading [B04] asked for, on the user's release deck, found the cause this decision names: after an arc-row press the card held at its rail share, taller than its content, and filled the difference with blank room at the scroller's end so the opened arc could lead. So a leading arc keeps no rest floor either: the card stands at what holds from the arc to its end.

*Changed by the user, 2026-12-01:* a leading arc cut off what came after its cycle. The fit is now one rule for every press: everything the card holds when the rail has the room for it, and all the room when it has not, with neighbours down to their own least heights. The card stands below its rail share only when all it holds is showing, and when it cannot show everything it scrolls as little as brings what the press opened into view. `tuglaws/cycles.md` carries the rule.

**[B09] Only the user's own acts resize the card.** A change in the data (an arc starting, a step landing, a cycle closing) never moves the card or its rail: the card keeps the height it has, and scrolls or shows blank space until the next press. Between presses the card stays where the last act left it, which is the rail share until a press fits it.

**[B10] The hand wins, until the next press.** A sash drag or Resize Sidebars to Fit sets the card's height and the card holds it; the next press that changes what the card shows fits it again, which may take it below the height the user dragged it to. The user accepted this consequence when it was put to them.

**[B04] The work starts from a reading, not a guess.** [F02] says the mechanism is wired and [F03] says the cause of the loss is unknown. The first act is to read, on a running card, what a settle measures and what it grants after each kind of press, against the opened arc as it is laid out now. The fix follows what that shows; the wiring of [B02] is done either way.

**[B05] The shade rises with the session's own running arc open to its steps.** When the session has an arc of its own that is running, the shade's resting state shows it open; with none, it rises as today, the arc in hand on one line, closed [F05]. Rising open is the shade's rest, not a press: it draws at once, with no beat. A press on the map's ground returns to that same rest.

**[B06] The shade's map is drawn at the smaller size.** The map's `compact` size [F06] is the starting point, tuned so a tile's number and a seal's letter sit at the scale of the shade's own text. The card's map, where it has one, is not changed by this.

**[B07] The chosen shape is marked quietly, and the accent is kept for state.** The ring loses its weight: a thinner mark in a neutral tone, close to the shape. A shape's border keeps saying its state (ready, running, landed), so the accent on the map means "ready" and nothing else, and choosing a shape adds no second accent [F07].

**[B08] A wire ends clear of the shape it points at.** The arrowhead stops outside the chosen mark, so the two never overlap at either map size [F08].

---

## Open Questions {#open-questions}

- What the settle measures and grants on the running card, which is [B04]'s reading. It decides whether the loss is the settle's measure against the new layout, the rail's room, or the fit never going under the rail's share.
- Whether the rail's ask can carry a height below the card's share. `setRailAsk` is read today as a request for more than the share, paid out of neighbours' slack; [B03] needs it to give height back to them as well. Reading the shell's rail division settles it.

---

## Non-goals {#non-goals}

- **A new resize mechanism.** `useCycleAdjust` and the rail's ask stay; this is their rule applied to every press, and a repair of whatever the reading finds.
- **Views on the shade.** The shade has no All, Pending or Active control; its map shows every arc.
- **A third map size.** The smaller size is the existing `compact`, tuned.
- **A card that hugs its content at all times.** Rejected: the rail would move when the data changed, with no press behind it [B09].
- **Changing what the map's state colours mean.** Only the chosen mark and the wire's end change.

---

## Exit {#exit}

An arc. Its raw material:

- The reading of [B04] on the running card, and the repair it points to, with an app-test that asserts a press on an arc row, on the chevron and on a fold each end with the card at the fitted height after the beat.
- The fold presses routed through the beat [B02], and the view control's place and spacing [B01].
- The shade's rest: the session's running arc open on rise [B05].
- The map on the shade: the smaller size, the quiet chosen mark, and the wire's end [B06], [B07], [B08], with the map's style census re-recorded for what was meant to change.
- `tuglaws/cycles.md`: the shade's rest and the card-wide press rule, each with a dated reversal where it reverses what is written.
