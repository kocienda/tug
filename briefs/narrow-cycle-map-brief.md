<!-- tug-brief: a99f8269 -->
# Narrow cycle map: one tile per entry

**Purpose:** A cycle's map in the Cycles & Arcs sidebar breaks into two charts when its graph is deeper than the sidebar is wide, and the second chart repeats tiles from the first as if they were heads of their own. The map should read as one chart in which every entry has exactly one tile.

---

## Purpose {#purpose}

The report was made on the Research bench cycle (`a65e30f4`, in the `buckaroo` checkout) as the sidebar drew it on 2026-12-15:

> Tell me why this isn't one integrated chart, specifically why arcs like #10 are listed twice, and why #10 is shown as its own *head*, rather than being integrated into the chain starting with sketch A as it is above. It feels like we should have a rule where an arc can only appear once in the *main* map.

A second complaint came out of looking at the tiles themselves:

> Most of them are just a number within all this space hanging out to the right of them.

And a third, of the wires: the dashed lines "add a lot of visual clutter without really adding any content."

The design that answers all three was settled by eye on a spike, `tugdeck/src/spikes/spike-cycle-map-fold.tsx`, section C. This brief records what was found and what was chosen there, so the shipping map can be changed to match.

---

## Evidence {#evidence}

**[F01] The map is cut because the graph is one column deeper than the sidebar holds.** Research bench is six columns deep with its seal: the seal; entries 1, 4, 9, 10, 11, 12, 13; entries 2, 14; entry 3; entries 5–8; entries 15–18 (from `tugtool cycle show a65e30f4`). At the full size a column is 108 px and a tile 64 px (`CYCLE_MAP_MEASURES.full` in `tugdeck/src/components/tugways/cycle-surface/cycle-map-layout.ts`), so five columns need 516 px and six need 624 px. The sidebar in the report held five. **(verified, by reading the record and the measures; the sidebar's five columns are read off the screenshot)**

**[F02] A later row repeats every earlier entry it waits on, as a tile with no waits and no sketch.** `wrapCycleMap` builds each row after the first from its own entries plus a `carried` copy of each earlier-row entry they wait on, made as `{ ...s, waits: [], from: [] }`. With no wire in, a copy is seated in the row's first column like a root. It carries no flag, so `CycleMapPlane` draws it with the same tile and the same live state mark. On Research bench the second row holds entries 15–18 and six copies (8, 9, 10, 11, 12, 14): 24 tiles for 18 briefed entries, and entries 11 and 12 show as ready twice. **(verified, by reading `wrapCycleMap` and `cycle-map.tsx`)**

**[F03] Each row is laid out as a graph of its own.** `cycleMapRows` measures a candidate row by sealing and laying out that row alone, and `CycleMapPlane` lays each row out again when it draws. Column depth and crossing order are therefore decided per row, and nothing joins the rows but the repeated tiles. **(verified)**

**[F04] The tile's width is set by one state.** A two-digit number and a 14 px check need about 54 px at the tile's 8 px padding. The tile is 64 px because a running entry draws its arc's track (`TugArcTrack`, `fit`) beside the number, and every tile is sized for that. The compact size already draws number and mark side by side in a 44 px tile. **(verified for the measures and marks in `cycle-map.tsx` and `cycle-map.css`; the 54 px is arithmetic, not a measurement)**

**[F05] Six 46 px tiles take the room of five 64 px tiles.** With the tile at 46 px and the 44 px gap between columns unchanged, a column is 90 px and six columns need 516 px, the width five need today. Laid out that way, Research bench draws whole at 600 px with its seal in the grid, 18 tiles and no fold. **(verified on the spike, which draws the shipping layout with each tile's column narrowed, and by the user's screenshot of it)**

**[F06] At 46 px the arc's track does not fit on the tile's line.** The first narrow tile moved the track to the tile's foot, under the number. The user rejected it: the running tile "needs to still lay out on one line", and "those small hash marks that we're adding as the icon do not really carry much content." **(verified, by the user's reading of the spike)**

**[F07] The pulsing dot fits the line and is already the product's mark for work in flight.** `TugProgressIndicator` with `variant="pulsing-dot"`, at 10 px, driven by the working session phase through `sessionSessionPhaseVisual`, is what a session row wears in the Workspaces card (`tugdeck/src/components/cards/cards-session-cell.tsx`). The indicator has a small treatment for sizes under 28 px. The user chose it over a filled play mark and confirmed the result: "This really is great." **(verified on the spike)**

**[F08] The spike's port and exit mark read as the user wanted.** On a folded map the spike draws each wait that crosses the fold as a port: a pill on a dashed edge, in the muted ink, holding a 12 px corner arrow and the entry's number at the small type size, with no state mark, seated in the first column of the lower band where the repeated tile is seated today. The tile it stands for wears a 10 px corner arrow under its lower right corner. The user asked for the port to be made larger once, and then accepted the design whole; the sizes given here are the ones accepted. **(verified on the spike)**

**[F09] Three rules of `tuglaws/cycles.md` say the opposite of what was chosen.** Under the map's rules: "A wire is solid once what it leaves has landed. Until then the wire is dashed."; "A running tile draws its arc's track."; "A tile's steps stay inside the tile."; and under the shade's, "The tile's size depends on its small track, so it stays." The module docstring of `cycle-map.tsx` says a row after the first "opens with the tile its run continues from, drawn again". `tests/app-test/at0900-cycle-tile-steps-stay-inside.test.ts` asserts the track rules at a 64 px tile, and 31 lines of `cycle-surface/__tests__/` name `wrapCycleMap` or `cycleMapRows`. **(verified)**

**[F10] The entry's track has a reader besides the tile.** `cycle-read.ts` computes each running entry's track and `cycle-lines.ts` draws it on the arc's line under the map. Only the copy handed to the map's tile (`CycleMapTile.track`) loses its reader. **(verified)**

---

## Decisions {#decisions}

**[B01] Every briefed entry has exactly one tile on the map.** This is the rule the report asked for, and [F02] is what it forbids. Whatever a map needs in order to show a wait from another band, it is not a second tile.

**[B02] At the full size a tile is 46 px wide in a 90 px column.** The gap between columns stays 44 px, since it is the wires' room and nothing about them changed. This is [F05]: it buys a column at every width, and for a cycle one column too deep it removes the fold outright. The tile's height is unchanged.

**[B03] Every state is one line: the number, then its mark.** Joined is a check, ready a play mark, dropped a cross, each at 10 px; waiting has no mark. The tile's side padding is 5 px and the gap between number and mark 2 px. A two-digit number and a mark fit the tile's 33 px interior.

**[B04] A running tile wears the pulsing dot of a working session, at 10 px, and no longer draws its arc's track.** The dot is `TugProgressIndicator`'s `pulsing-dot` with the working session phase, composed and not redrawn, so a running entry pulses as a working session does elsewhere ([F07]). The arc's complete track stays where it already is, on the arc's line under the map ([F10]). This reverses three rules of record ([F09]) and is said to be a reversal wherever those rules are written: a running tile draws its arc's track; a tile's steps stay inside the tile; the tile's size depends on its track.

**[B05] A wire still waited on is solid, in the wires' muted ink.** No wire between entries is dashed. A met wire is told from it by the success tone, as now. This reverses "until then the wire is dashed" ([F09]). The dot where a wire leaves its tile is kept.

**[B06] A broken edge is kept where it says something.** The dotted tile of an unbriefed entry, the dashed pill of a port, and the dashed edge of a dropped tile all stay. The dotted link between a sketch and the one it follows was not part of this work and stays as it is.

**[B07] A map too deep for its host folds into bands, cut by the columns of one layout.** The whole graph is laid out once, and its columns are broken into bands the host's width holds; a band after the first gives its first column to its ports. This replaces `wrapCycleMap`'s cut, which takes a prefix of the run and lays each row out alone ([F03]). It reverses "a row after the first opens with the tile its run continues from, drawn again".

**[B08] A wait across the fold is a port, and a port is not a tile.** It is the mark of [F08]: a dashed pill in the muted ink with a corner arrow and the entry's number, no state mark and no edge in a state's colour. Whether the entry it names has landed is said by the wire leaving it, green or gray, and nowhere else.

**[B09] A tile that a later band waits on wears an exit mark.** A small corner arrow under its lower right corner, in the muted ink ([F08]), so the upper band says where its work continues.

**[B10] A port acts for its tile and is not a stop of its own.** A press on a port chooses the entry and brings its tile into view. Hovering a port lights its wire as hovering the tile would. A port is no stop in the map's Tab walk, because the entry's one tile already is, and two stops for one entry is the duplication [B01] forbids. Its tooltip names the entry.

**[B11] The seal stays in the column grid.** Moving it to a rail beside the map was tried on the spike as proposal A. It buys one column, which [B02] buys more cheaply, and its bus was the least proven drawing there.

**[B12] The compact size takes the same marks and wires and keeps its measures.** Its tile is already 44 px. It draws the pulsing dot for a running entry and solid wires, so a tile reads the same at either size, and `CycleMapTileFace`, which draws a tile outside a map, draws the same tile. *Reversed, 2026-12-16: this rested on [F01]'s reading that the sidebar draws the full size. It draws the compact one (`CycleMapWell` defaulted to it; only the shade's Cycle page asked for full), so the tile settled on the spike reached the shade alone, and the compact tile's 28 px height kept the old shape on the card and on every arc's line. The compact size is removed: every surface draws the 46 by 42 px tile.*

**[B13] The map's tile no longer takes a track.** `CycleMapTile.track` has no reader once [B04] lands, so it comes out of the map's props and out of whatever fills it for the map alone. The entry's own track, read for the arc's line, is untouched ([F10]).

**[B14] The tests of the reversed rules move with them, in the open.** `at0900-cycle-tile-steps-stay-inside.test.ts` asserts a guarantee [B04] withdraws, so it is rewritten to assert the one that replaces it (a running tile is the map's own width and holds its dot on its one line) or deleted if no such guarantee is worth a launch. The unit tests of the row cut assert the fold: one tile per entry on every band, a port for each wait across a break, and the bands' widths inside the host's. No test is re-pointed quietly at the new behaviour.

**[B15] `tuglaws/cycles.md` is rewritten in the same arc.** Each rule in [F09] is replaced by the rule that reverses it, marked reversed with the date as that file marks its other reversals, and the new rules (one tile per entry, the fold, the port, the exit mark) are added beside them.

**[B16] The spike stays until the user confirms the built map.** `spike-cycle-map-fold.tsx`, its stylesheet and its two registry lines are deleted only on that confirmation, and never as a step of the arc.

---

## Open Questions {#open-questions}

- **Does the pulsing dot's ring stay clear of the tile's edge and the number at 10 px?** Under 28 px the indicator lets its ring travel past its own box. On the spike nobody remarked on it, and it was not looked at for this. It is settled by reading the built map; if the ring crosses, the choice is between holding it inside the tile and letting it pass over the edge as it does on a session row.
- **How does a fan block sit on a folded band?** Today a fan of more than four entries is found on each row's own graph and widens into the columns the row has spare. With one layout for the whole graph, a block's width has to be decided before the cut or again after it. The spike's cycle has no fan, so nothing was seen. Either order can honour [B01] and [B07]; which one keeps a block whole on its band is found by building it.
- **Does a carried seal survive the fold unchanged?** A row that seals a sketch whose followed sketch stands on an earlier row draws that seal again, so the lineage link is real. That rule concerns sketches and is not reversed here, but it is stated in terms of rows, and the spike's cycle has one sketch. Whether it carries over as written or needs restating for bands is read out of the first folded map with two sketches.

---

## Non-goals {#non-goals}

- **The rail.** Rejected as [B11] says. A seal outside the grid is not to be proposed again as a way to save a column.
- **Scrolling the map sideways in place of folding it.** Drawn on the spike for comparison. It is one chart, but the last column is off the edge until scrolled to, and the sidebar is the narrow host: a fold keeps every entry in view.
- **The track at the tile's foot.** Rejected by the user ([F06]). A running tile is one line.
- **A filled play mark for running.** Tried on the spike and replaced by the pulsing dot ([F07]), which is a mark the product already has.
- **Dropping the state marks and reading state from the tile's edge colour alone.** The mark is what says joined from ready to someone who cannot rely on colour.
- **Changing the shelf of unbriefed entries, the seals' lineage links, the wire routing or the gap between columns.** None of them was part of the report.
- **Three-digit entry numbers.** A number over 99 does not fit beside a mark at 46 px. No cycle is near a hundred entries, and the tile is not widened for one that does not exist.
- **Narrowing the sidebar itself.** The four-column look was liked on the spike, and narrow tiles give the tighter map without giving up columns.

---

## Exit {#exit}

**An arc**, `narrow-cycle-map`, that changes the shipping map to the spike's section C.

The work falls in this order, each part resting on the one before it:

1. The measures and the tile: the full size's tile and column widths, the tile's padding, gap and mark sizes, the pulsing dot for a running entry at both sizes, and the track off the map's tile ([B02], [B03], [B04], [B12], [B13]).
2. The wires: no dashed flag reaches the wire pen ([B05]).
3. The fold: one layout for the whole graph, bands cut by its columns, ports in place of repeated tiles, and the exit mark ([B07], [B08], [B09]); then what a port does when pressed, hovered and walked past ([B10]).
4. The tests and the doctrine that the reversals move ([B14], [B15]).

The spike is the reference for every drawing: `tugdeck/src/spikes/spike-cycle-map-fold.tsx` holds a working fold (`foldBands`), a narrow tile (`NarrowTile`) and the port and exit mark with their styles in `spike-cycle-map-fold.css`. It narrows the shipping geometry after the fact and its proposal maps do not press, light or take focus, so it is something to read from, not to move into place.
