<!-- tug-brief: 775bf780 -->
# The cycle map draws the order among stubs

**Purpose:** A cycle's stubs can wait on each other, and the record holds those waits, but the map draws every stub on a shelf with no wire. So the map cannot say which stub to brief first.

---

## Purpose {#purpose}

A session in the Liven project laid out five new stubs on the cycle *The moving face*, recorded what each waits on, and printed a table of the order they should be briefed in. The user then opened the cycle map and reported:

> *However*, when I look back at the cycle map, *I can't see which stub should go first*. There is no representation of that table above in the map. Really really seems like a missing piece.

The map shows 17 stubs in five framed groups, each in number order. Entry 18 is the one to brief first, and nothing on the map says so. Entry 22 sits in the group People and waits on entry 19 in the group Muscle and mesh, and nothing on the map says that either.

---

## Evidence {#evidence}

**[F01] The order is on the record already.** `tugtool cycle show cef2fe88`, run in the Liven checkout, prints each stub's waits: 19 waits on 18, 20 on 19, 21 on 20, 22 on 19, 3 on 2 and 20, 5 on 3 and 19, 10 on 9 and 22. The session set them with `tugtool cycle wait`. Nothing is missing on the recording side. **(verified)**

**[F02] The map leaves stubs out of the graph by a written rule.** The header of `tugdeck/src/components/tugways/cycle-surface/cycle-map-layout.ts` says a stub "stands outside the graph, on a shelf under it", "with no wire in or out", because "the graph's first column means 'can start now', which is false of such an entry". `tuglaws/cycles.md` states the same rule under *Stubs stand on shelves under the graph, never in its columns*, and `cycle-map.tsx` repeats it in its *Shelves* note. **(verified)**

**[F03] A shelf's only word about order is `any order`.** `cycleMapShelves` in `cycle-map-layout.ts` makes one shelf per group, members in number order, and sets `anyOrder` when no member waits on another member. `cycleShelfHeading` in `cycle-lines.ts` appends `any order` to the heading. A shelf whose members do wait on each other simply lacks the words; which member is first is not shown. **(verified)**

**[F04] A wait that crosses groups, or reaches a briefed entry, is not shown anywhere on the map.** `anyOrder` looks only at waits inside one shelf. On *The moving face*, 22 (People) waits on 19 (Muscle and mesh), 3 (Expression) waits on 20 (Muscle and mesh), and 5 (Hair and skin) waits on 3 and 19. The law says "the entry's opened line names what it waits on", so the wait is readable only one stub at a time, after a press. **(verified, from the record and the shelf code; I did not open the entries in the running app)**

**[F05] The shelves are built in one place and drawn in one place.** `cycle-read.ts` builds `shelves` from the entries whose state is `stub`, passing each one's `openWaits` and `group`. `cycle-map-well.tsx` hands them to `CycleMap`, which filters shelved tiles out of the graph and draws each shelf with `CycleMapShelfPlane` in `cycle-map.tsx`. The spikes and checklists nothing waits on ride the same list as one shelf keyed `beside`. **(verified)**

**[F06] The graph's engine already does what an ordered set of stubs needs.** The same file lays entries in columns by their waits, drops a wait another wait implies, folds a graph wider than its host into bands joined by ports (`cycleMapBands`), and on a folded map draws more than four entries with the same waits and the same dependents as one block on a quiet frame. A port already stands for an entry in another band, as entries 12 and 1 do in the user's screenshot. **(verified from the file's header and the screenshot; I did not read `cycleMapBands` itself)**

**[F07] The full graph of this cycle's stubs is about twelve columns deep.** The longest chain is 18, 19, 20, 3, 5, 14, 6, 7, 8, 9, 10, 11. In Titled tiles it will fold into several bands. **(counted from the record)**

**[F08] Three stubs on this cycle wait on nothing: 18, 15 and 16.** The session's table put 18 first and left 15 and 16 out because they are a side track. That ranking is the session's judgement; the record holds waits and no priority. **(verified)**

**[F09] Tests hold the shelf rule today.** `tests/app-test/at0965-cycle-stub.test.ts` asserts two shelves headed `Rename stages · 2 stubs · any order` and `1 stub`. `at0969-cycle-map-fold-port.test.ts`, `at1029-cycle-work-marks.test.ts`, `at1004`, `at1006` and `at1009` of the Cycles deck card name `cycle-map-shelf` or the shelf functions, as does `cycle-map-layout.test.ts`. **(verified by search; I did not read each test's assertions)**

---

## Decisions {#decisions}

**[B01] Stubs are drawn as a graph of their own, under the graph of briefed entries, in place of the stub shelves.** The waits are recorded [F01] and the engine that draws waits exists [F06], so the gap is only the rule in [F02]. This reverses that rule, and the reversal is said in the open: `tuglaws/cycles.md` gains a *Reversed* note with the date in its own convention, and the notes in `cycle-map-layout.ts` and `cycle-map.tsx` are rewritten with it.

**[B02] The stubs' graph is a second plane, never the same plane as the briefed entries.** The old rule's reason still holds for the briefed graph: its first column means "can start now". Keeping the planes apart lets each first column mean one thing. In the stubs' plane the first column means "can be briefed now".

**[B03] The stubs' plane is laid by the same engine, with the same rules.** Columns by waits, a wait another wait implies left out, folding into bands with ports, and the block for more than four entries with the same waits and dependents. The block is what keeps a cycle with many unordered stubs as compact as its shelf was. A stub's mark stays what it is now: the tile's shape on a dotted edge, with the same press, opened line, chosen ring and place in the walk.

**[B04] A stub with no open wait is marked as ready to brief.** That mark is the answer to "which stub goes first", and it must read at a glance in both Titled and Discs without a press. It is decided from `openWaits`, the same field the shelves read today. The mark must stay distinct from a briefed entry that is ready to start. Several stubs may wear it at once [F08].

**[B05] A wait between a stub and an entry in the other plane is drawn as a port.** A stub that waits on a briefed entry has a port for that entry in the stubs' plane, in the entry's state, as a band's port is drawn now. A briefed entry that waits on a stub has a port for the stub in the briefed graph. A spike or a checklist that only stubs wait on stands in the stubs' plane; one that a briefed entry waits on stays in the briefed graph, with a port in the stubs' plane when a stub waits on it too.

**[B06] The group is a label on the stub's tile, and the group frames go.** A frame cannot hold members that stand in different columns, and waits cross groups [F04]. In Titled the tile says its group; in Discs the hover's copy does. The opened line keeps its `Group` row. Where the label sits on the tile is the arc's to work out, inside the rule that tiles keep one height. The user accepted losing the frames when asking for this brief.

**[B07] The plane has one heading, which counts the stubs and those ready to brief**, such as `17 stubs · 3 can be briefed`. `any order` is retired with the shelves; the block and the first column say it.

**[B08] The shelf of spikes and checklists nothing waits on is unchanged.** It is a separate rule in `tuglaws/cycles.md` with its own reason, and nobody asked for it to move.

**[B09] The tests that assert stub shelves are changed to assert the plane, and the change is named as a reversal.** This is the case where a test moves because its decision is being reversed, so the commit message and the law say so. Every guarantee in those tests that is not about the shelf itself keeps its assertion: the dotted mark, the press and opened line, Brief, Drop and Stop, the count in the name line, the one left edge, and that nothing scrolls sideways.

---

## Non-goals {#non-goals}

- **A priority among stubs.** The record holds waits, and the map draws waits. Ranking 18 above 15 and 16 is a session's advice [F08], and no field is added for it.
- **Changes to `tugtool`.** `cycle show` already prints each wait and `work open` already lists in the order the waits give.
- **Ordering inside the existing shelves.** Sorting each shelf by waits and tagging stubs "after 19" was considered. It cannot show a wait that crosses groups as a line, and it keeps two ways of drawing order on one map.
- **Stubs in the briefed entries' own columns.** Rejected by [B02].
- **Moving the spikes and checklists shelf.** See [B08].

---

## Exit {#exit}

**An arc.** A sketch of its steps, in the order they should land:

1. In `cycle-map-layout.ts`, replace `cycleMapShelves` and the stub half of `cycleMapShelfGeometry` with a layout of the stubs' plane from the engine the briefed graph uses, with ports for waits that cross planes [B03] [B05], and cover it in `cycle-map-layout.test.ts` with the Liven cycle's waits as one case [F01] [F07].
2. In `cycle-read.ts` and `cycle-lines.ts`, build the plane's input, its ready marks and its heading in place of the stub shelves, leaving the `beside` shelf as it is [B04] [B07] [B08].
3. In `cycle-map.tsx`, `cycle-map-well.tsx` and `cycle-map.css`, draw the plane: dotted tiles, wires, ports, the ready mark, and the group label on the tile [B03] [B04] [B06].
4. Rewrite the rule in `tuglaws/cycles.md` with its *Reversed* note, and the notes in the two source files [B01].
5. Move the app-tests of [F09] to the plane, add `@covers` where a new test is written, and run the selection once [B09].
