<!-- tug-brief: 75de7bca -->
# A fan of entries on the cycle map is one block

**Purpose:** A cycle with many entries that do not wait on each other draws its map as one column as tall as the entry count, which fills the Cycles & Arcs card's pinned header. The map should fill the host's width before it adds height.

---

## Purpose {#purpose}

The report, about the Emoji cast cycle on the Cycles & Arcs sidebar card: "the large number of briefs that have been added to this cycle overwhelmed the UI. We need to find a better way to use the available space, to show a large number of briefs like this."

Emoji cast has one sketch and sixteen entries, none waiting on another. Three places overflowed. Two are fixed on `main`: the Pending and Active strip, and the run of numbered chips on a sketch's row. This brief is the third, the map the All view draws, which the user asked to have briefed on its own.

---

## Evidence {#evidence}

**[F01] A column's height has no bound.** `layoutCycleMap` in `tugdeck/src/components/tugways/cycle-map-layout.ts` seats an entry in the column of its depth: how many entries deep its longest chain of waits runs. Every entry of one depth is a row of that column, so sixteen entries that wait only on their sketch's seal are one column of sixteen rows. **(verified, read from the code)**

**[F02] The map wraps by columns only.** `wrapCycleMap` and `cycleMapRows` cut a long map into rows when its laid-out graph is wider than the host's `cols` (`cycleMapCols`). The doc comment says so: "The cut is by the laid-out graph and never by a count of entries, since entries that do not wait on each other share a column". Nothing cuts a tall column. **(verified, read from the code)**

**[F03] The height at stake.** `CYCLE_MAP_MEASURES` gives a row pitch of 38 px at the sidebar's `compact` size and 58 px at the shade's `full` size. Sixteen rows are about 600 px compact and 920 px full, by `cycleMapGeometry`'s height formula. The width used is two columns: the seal and one tile. **(computed from the measures, not measured on screen)**

**[F04] On the sidebar the map is pinned.** `.tug-cycle-surface[data-host="rail"] .tug-cycle-surface-pin` is `position: sticky`, and the map is inside the pin. A map taller than the card holds the whole card while the cycle's rows scroll under it out of sight. **(verified, read from `cycle-surface.css`)**

**[F05] One seat holds one tile.** `CycleMapLayout` is `nodes` with a `col` and `row` each, and `cycleMapGeometry` turns every node into one box of `tileW` by `tileH` at its seat. Wires are chains of seats (`CycleMapWire.seats`), and a wire that passes a column holds a seat in it. No node spans more than one seat. **(verified)**

**[F06] In the layout's input, the Emoji cast entries are indistinguishable.** `sealCycleMap` makes each sketch a seal that its head entries wait on. Each of the sixteen entries waits on the one seal and nothing waits on any of them, so all sixteen have the same set of waits and the same set of dependents. **(verified by reading `sealCycleMap` and `headsOf`; the cycle itself is in another project and was read only from the user's screenshot)**

**[F07] The strip already solves the same problem for Pending and Active.** On `main`, uncommitted at the time of writing: the strip wraps number tiles to the host's width and folds past three lines behind a count (`foldStrip` in `cycle-surface.tsx`), and `CycleWaits` writes consecutive numbers as a range (`cycleWaitsRuns`). App-test `at0920` covers both with a cycle of forty-eight entries. **(verified, 6/6 app-tests green)**

**[F08] The layout is pinned by unit tests.** `tugdeck/src/components/tugways/__tests__/cycle-map-layout.test.ts` holds 49 tests in eleven groups, among them seats and wires, geometry, rows, and rows cut by columns. A change to seating will move some of them, and each that moves has to assert the same guarantee for a map with no block. **(verified by count; the assertions were not read one by one)**

---

## Decisions {#decisions}

**[B01] Entries that are interchangeable in the graph are a fan.** Two entries belong to one fan when, in the layout's input after `sealCycleMap`, they wait on exactly the same things and exactly the same things wait on them. This is the one definition under which drawing them together loses nothing: every wire into one goes into all, and every wire out of one comes out of all. It is read from the drawn waits (`reducedWaits`), so a wait another wait implies does not split a fan.

**[B02] A fan of more than four is drawn as one block.** The block is a grid of the fan's tiles in number order, each tile the tile it is today: its number, its state's outline, its corner dot, its tooltip, its press. Only the seating changes. Four is the threshold because a column of four is about 150 px at the compact size and reads well as a column; it is a number to tune on screen, not a principle.

**[B03] A fan of four or fewer is drawn as it is now.** Small cycles, and every cycle whose entries form chains, keep the map they have. No existing map of that shape changes.

**[B04] A block is as wide as the host allows, then as tall as it must be.** Its grid takes the columns the host has left on that row of the map, and the tiles wrap into as many grid rows as that needs. This is the rule the strip follows (F07): fill the width before adding height.

**[B05] A block has one wire in from each thing its fan waits on, and one wire out to each thing that waits on its fan.** Since every member shares those, one wire says what sixteen said. A wire ends at the block's edge, not at a tile.

**[B06] The map never folds.** All is "the whole map and every row" (`tuglaws/cycles.md`, *Three views*), so a block shows every tile however many there are. The three-line fold belongs to the strip alone.

**[B07] `tuglaws/cycles.md` is updated in the same work.** The map's rules are stated there, and a block is a new one.

---

## Open Questions {#open-questions}

- **How a block's grid sits in the layout's columns.** A block spans several seats (F05), so the columns after it start further right, and other entries of the same depth stand below it. Whether the layout treats the block as one wide node, or the geometry step widens a column, is a design choice in `layoutCycleMap` and `cycleMapGeometry` that reading the code does not settle. It decides how `cycleMapRows` measures a row's width.
- **How a wrapped map cuts around a block.** `wrapCycleMap` takes entries one at a time and redraws a carried wait at the head of a later row. A block wider than the host's `cols` has to narrow, and a fan may or may not be allowed to split across two rows of the map.

---

## Non-goals {#non-goals}

- **The Pending and Active strip, and the numbered runs.** Done on `main` (F07).
- **Which entries Active shows.** Settled in `497f45ecdf`: Active is what is running.
- **Folding the map behind a count.** Rejected in B06.
- **A scroller inside the map.** The sidebar card has one vertical scroller, and `at0899` asserts it.
- **Grouping by state or by sketch.** A fan is defined by the graph alone (B01). Sixteen ready entries that wait on different things are not a fan, and drawing them as one would hide their wires.
- **Changing a tile's look or size.** Only where tiles sit changes.

---

## Exit {#exit}

An arc. Its first steps, in the order they depend on each other:

1. Find the fans: a pure function over the layout's input, with unit tests for a fan of sixteen, a fan of four, entries that share waits but not dependents, and a wait that is implied by another.
2. Seat a block and route its wires in `layoutCycleMap` and `cycleMapGeometry`, settling the first open question, with unit tests on the seats and the map's extent.
3. Teach `cycleMapRows` a block's width, settling the second open question.
4. Draw the block in `CycleMap`, and extend `at0920` to read the All view: the sixteen-or-more tiles stand in a grid more than one tile wide, and the map is shorter than the column it replaced.
5. State the rule in `tuglaws/cycles.md`.
