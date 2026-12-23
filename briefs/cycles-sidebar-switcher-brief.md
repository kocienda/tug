<!-- tug-brief: 22d7beca -->
# The Cycles & Arcs sidebar card as a session switcher

**Purpose:** Someone running many sessions wants to drive them from the cycle map in the sidebar: open an arc where it stands, have its session come to them, and see at a glance which arcs need an answer. Today the sidebar opens arcs under the map, moves nothing in the workspace, hides a waiting session behind a "working" dot, and gains nothing when it is made wider.

---

## Purpose {#purpose}

A user, Tito, on the in-place opening of the full-size Cycles & Arcs card:

> I much, much prefer this new version. The current one, when I click I get the expanded version at the bottom of the diagram. Too much travel for the eye. Expanding in situ is way better and relevant.

On what he wants from it, across two mails:

> With many sessions going on at once, my preferred way to work would probably be to activate bullseye mode (less noise) and refresh it by selecting the arc.

> Not in Bullseye: I think that as I expand an arc, the related session should be navigated to and focused. It just keeps the two worlds in sync.

> Show which arcs need you: yes, a yellow badge perhaps, or a yellow "!".

> My only ER there would be to allow the user to be able to widen the sidebar. Some cycles are *busy*, which can make some expanded arcs look like a "spaghetti silo."

He asked for the same behavior in the Cycles & Arcs card with Bullseye on or off. Ken replied to the last point that the sidebar already widens by its edge, but that the card "just does a re-layout to expand everything and *doesn't seem to add any columns*. It should." Ken confirmed that he means the map's columns.

---

## Evidence {#evidence}

Findings marked **(verified)** were read out of the code or computed with it on 2026-12-23. Nothing was measured in the running app.

**[F01] The sidebar card does not open arcs in place.** A press on a tile opens that arc's line under the map (`CycleRail` in `tugdeck/src/components/tugways/cycle-surface/cycle-rail.tsx`). Opening in the map belongs to the full-size card alone (`tugdeck/src/components/arcs/cycles-card.tsx`). `tuglaws/cycles.md` says so: "The sidebar card and the shade open nothing in the map". Tito's mails assume the sidebar does it. **(verified)**

**[F02] A map's columns are the depth of its waits, so width adds nothing to a shallow map.** The map does cut itself again at each new width (`fitCycleMap`, driven by a `ResizeObserver` in `cycle-map.tsx`), but entries that do not wait on each other stand in one column however wide the card is. Running `cycleMapBands` and `layoutCycleMap` over real cycles, with the map given the card's width less an assumed 24 px of gutter:

| Cycle | Card at 452 px | At 560 px | At 675 px |
|---|---|---|---|
| OpenAI Codex engine, 7 entries | 152 px, 6 rows | 152 px, 6 rows | 152 px, 6 rows |
| Native drawing layer, 14 briefed | 376 px, 6 rows | 488 px, 6 rows | 488 px, 6 rows |
| Component library baseline, 17 entries | 3 bands | 2 bands | 2 bands |

In the first, six of the seven entries wait on nothing. **(verified)**

**[F03] Only a fan of five or more takes spare columns.** Entries with exactly the same drawn waits and dependents become a block, which widens into its band's spare room (`CYCLE_MAP_FAN_MIN`, `cycleMapFans`). A sketch counts as a wait here, so entries from different sketches never share a block. **(verified)**

**[F04] The sidebar runs from 320 to 675 px wide, and opens at 452.** The ceiling is `CONTENT_WIDTH_SLIM_PX`, applied by `railWidthLimits` in `tugdeck/src/deck-manager.ts`; the other two are in `tugdeck/src/components/arcs/arcs-card-registration.tsx`. **(verified)**

**[F05] The full-size card's way of opening costs too much width for the sidebar.** That card cuts every band with room for a 300 px mark beside narrowed neighbors (`cycleMapFits`). Under the same rule at 452 px, Native drawing layer goes from 1 band to 4, and Component library baseline from 3 to 14. **(verified)**

**[F06] The way to a session exists, as a chip in the opened arc.** `openCitedSession` in `tugdeck/src/lib/session-open.ts` raises the card holding a session through `focus-session-card`, which crosses to a parked workspace when it has to. When no card holds the session it resumes it, if it can. **(verified)**

**[F07] Bullseye ends whenever focus leaves its pane, for a sidebar card too.** `bullseyePaneIdOf` honors the stored pane only while it is the active one, and `_clearBullseyeOnFocusFlip` in `tugdeck/src/deck-manager.ts` drops it when any other card becomes first responder. So a press on a map tile ends Bullseye before the tile's own action runs. Raising another session's card ends it as well. **(verified)**

**[F08] There is a precedent for a press that leaves focus to the click.** `briefs/bullseye-workspace-leave-brief.md` marks Workspaces rows that front a card, so the pointer-down claims no focus and the click makes the one claim. It exists because the two claims made two motions. `tests/app-test/at0926-bullseye-workspace-leave.test.ts` pins it. **(verified in the brief and the test's presence)**

**[F09] A running tile's dot is fixed at "working".** `TileBadge` in `tugdeck/src/components/tugways/cycle-surface/cycle-map.tsx` passes the literal phase `streaming`, so a session waiting for an answer looks busy. The arc's line already draws the live one, `TugSessionPhaseDot`, through `LaneSessionDot` in `cycle-arc-line.tsx`, and a session awaiting an answer pulses there in the caution tone. The tile carries the session's callsign and not its id. **(verified)**

---

## Decisions {#decisions}

### The map

**[B01] Spare width spreads a tall column into side-by-side columns within its depth.** Where a band has room left and a depth column stacks more than one row, its entries stand in two or more columns, tallest stack first, until the room is used or nothing is stacked. This generalizes what a block does ([F03]) to entries that do not share the same waits. Depth keeps its meaning: everything at one depth stands left of everything at the next, and the first depth is still what can start now. Entries keep reading order across the spread. A map with no spare room is drawn as it is today.

**[B02] Spreading never costs a band.** Bands are cut first, at their narrowest, as blocks are measured now. So widening the card only ever makes a map shorter or leaves it alone.

**[B03] The rule is the map's, so the shade and the full-size card get it too.** The map is one component laid out one way for every host, and a second rule for one host would break that. On the full-size card, the spread takes only what is left after the room kept for an opened mark.

**[B04] The sidebar's 675 px ceiling stays.** The complaint is that the width there is goes unused.

### Opening an arc

**[B05] In the sidebar, an arc opens in place, across the card's full width, directly under its tile's row.** The rows below it slide down, and so do the later bands and shelves. The tile keeps its seat and its chosen ring, and the opening is visibly joined to it. No band is cut again and no neighbor narrows, which is what [F05] rules out. It holds at any sidebar width.

**[B06] The opening holds what an opened arc's line holds now.** Its title and how it stands, its steps, its notes, its named rows and its verbs, from the same parts. It is a new place, not new content.

**[B07] Running arcs keep a line under the map, and no other arc has one.** The line shows progress at a glance. Pressing it does what pressing the tile does: the arc opens in place, in the map. With nothing running, there are no lines, except the quiet sentences the card already has for a cycle with nothing in hand.

**[B08] With the map hidden, an arc opens under its line.** Hide Map leaves no tile to open under. In that view the card keeps the lines it shows today, arcs in hand included, so a cycle is never left with nothing to press.

**[B09] The rest of the card's rules stand.** A press toggles its own arc and no other, any number can be open, the card fits its height to what it shows in one motion, and what is open persists. A sketch still raises its reading beside the card.

### The workspace follows

**[B10] Opening an arc brings its session to the user.** This applies when a card holds the arc's session. It is automatic, by Tito's answer; the session chip stays as the way back to a session whose arc is already open.

- With Bullseye off, the session's card is raised.
- With Bullseye on, that card takes the center and the one that was there returns to its place, in one motion.

**[B11] Only the user's own opening does this.** Closing an arc moves nothing. Neither does Option-press, which opens many at once, nor the restoring of open arcs at launch, nor any change in the data.

**[B12] Opening never resumes a session.** When no card holds it, or the arc has none, the arc opens and the workspace stays as it was, Bullseye included. Resuming starts a process, and a look at an arc should not. The chip still offers it.

**[B13] A click moves keyboard focus to the session, and a keyboard opening does not.** After a click the user can type to the session at once. After Return or Space the session is brought into view, or to the center, and focus stays in the card so the user can go on walking the arcs.

**[B14] The rule covers the sidebar card alone.** The full-size card is a content card that Bullseye slides away, and its marks are opened to be read against each other. Its chip still goes to the session.

### Bullseye

**[B15] Focus in a sidebar card does not end Bullseye.** Sidebar cards stay standing during Bullseye, so using one is not leaving the card in the center. The rule covers every sidebar card, not this one by name. Focus on any other content card still ends it, unless [B10] is what moved it. This reverses part of D131, and of [B05] in `briefs/bullseye-workspace-leave-brief.md`, and both records must say so.

**[B16] The Bullseye chord and menu item leave Bullseye when focus is in a sidebar card.** The card in the center is the one they mean. Without this, [B15] would leave a user with no plain way out from the sidebar.

**[B17] When the session is in another workspace, the user goes there and it arrives in Bullseye.** The workspace left behind drops Bullseye, as it does now: Bullseye is still left and never parked.

**[B18] One press is one motion.** A tile whose opening will front a session claims no focus on the press, as Workspaces rows do ([F08]). The click makes the one change.

### The waiting mark

**[B19] A running tile wears its session's real dot.** It is the same live dot as the arc's line and every session row, on every host of the map. With no session known, the tile keeps today's dot.

**[B20] A tile whose session is waiting for an answer shows a "!" in the caution tone in place of the dot.** Shape and color both say it, so it does not rest on yellow alone, and it reads at the badge's size. The arc's line wears it too. The tile's accessible name and its tooltip say that the session is waiting for an answer. It covers every case the session dot calls Awaiting, and nothing else: an arc ready to join is not asking a question.

---

## Open Questions {#open-questions}

- **How the opened row and the spread columns look.** Two things need the user's eye on real cycles: how wires that run to lower rows pass an opening that spans the card, and whether a spread column still reads as one depth. The mockup in the Exit settles both. If a full-width opening does not work with the wires, [B05] is what changes.

---

## Non-goals {#non-goals}

- **Titled tiles in the sidebar when it is wide.** Words could also use the room, but Ken asked for columns.
- **The full-size card's opening in the sidebar.** See [F05].
- **A button for going to the session.** Proposed first, and turned down by Tito in favor of the automatic move.
- **Making the full-size card stay on screen in Bullseye.** Tito pictures the switcher in the sidebar.
- **A list or count of the arcs that need an answer.** The mark on the tile is what was asked for.
- **Opened arcs standing side by side.** Ken confirmed that "columns" means the map's.

---

## Exit {#exit}

**A mockup first, then one arc.** The mockup is a spike and not an arc. It draws [B01] and [B05] with the real layout code over real cycles, at 320, 452 and 675 px, closed and with an arc open. The arc opens once Ken has approved it, and this brief is amended with whatever the mockup changes. The arc also starts after `bullseye-figure-room` lands, since that arc is changing Bullseye now.

The arc's steps, in order:

1. **The waiting mark**, by [B19] and [B20]. It depends on nothing else.
2. **The spread columns**, by [B01] to [B03], in the pure layout with unit tests: a wider room never gives a taller map, and depth order holds.
3. **Opening in place**, by [B05] to [B09], with the card's one-motion fit.
4. **Bullseye and sidebar focus**, by [B15] and [B16].
5. **The workspace follows**, by [B10] to [B14], [B17] and [B18].
6. **The record.** Amend D131, the map, card and selection sections of `tuglaws/cycles.md`, and the Bullseye entry in `docs/features.md`.

The app-test verdict should show five things: a click on a tile raises and focuses its session; a keyboard opening leaves focus in the card; in Bullseye a click swaps the center card in one motion and Bullseye holds; opening an arc with no open session moves nothing; and a tile shows the "!" while its session waits and loses it once answered.
