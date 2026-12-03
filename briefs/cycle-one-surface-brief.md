<!-- tug-brief: 9e05d4e5 -->
# One Cycle Surface for the Shade and the Cycles & Arcs Card

**Purpose:** The Session card's cycle shade and the Cycles & Arcs sidebar card draw the same cycle two different ways, and neither can be read at a glance. This brief moves the one design settled in the Cycle Progression spike into the product as one shipped component that both surfaces mount.

---

## Purpose {#purpose}

Three complaints from the user, in order.

On the two surfaces drifting apart:

> We have a mishmash now where some of these feature are implemented in the shade and some in the sidebar card. BRING THESE INTO LINE. We need consistency here, not differences.

On what they show:

> these diagrams *are not glanceable*… look at the sidebar card now. It's mostly noise. The active content is hidden away in this mess of chips and lines.

On how designs have reached the product before:

> this has been a gapingly large weakness in our workflow: moving from spike to running code based on the design decisions in the spike—this has been very poor and wildly divergent.

The design is settled. It is drawn in `tugdeck/src/spikes/spike-cycle-surfaces.tsx`, mounted by `tugdeck/src/spikes/spike-cycle-progression.tsx`, as of `b8aa48f29`, which is the commit the user confirmed ("Let's go with the spike as it is now"). What this brief decides is how that drawing becomes the product without being written a second time.

This brief covers everything the spike **draws**. The record, the writer and the wire behind sketch lineage are `briefs/sketch-lineage-brief.md`, which lands after this one.

---

## Evidence {#evidence}

Line numbers in the product's files are as of `b867ae02c`. The names are the reference: `work-records-fixups` lands before this arc opens ([F13]) and moves lines in the wire types, so a number here is a hint and a name is the address.

**[F01] The two surfaces read a cycle through two projections.** The shade uses `cycleShadeEntries` in `tugdeck/src/components/tugways/cards/session-cycle-shade-model.ts` (:273). The card uses `projectArcsCard` in `tugdeck/src/components/arcs/arcs-projection.ts` (:464), whose cycle half is `entryRow` (:329), `tileOf` (:366), `sketchRows` (:384) and `assetsOf` (:407). **(verified)**

**[F02] The shade cannot find a running arc that is still a brief or a plan.** `arcRowsByOwner` (shade model :211) collects only changesets of kind `arc`, which are arcs with a branch. So a devising arc has no track on its tile and its row reads "Running". The card's `ArcLookup` (`arcs-projection.ts` :324) holds arcs and plans, and `entryRow` (:341–362) falls back to `documentArcTrackModel`. **(verified)**

**[F03] The shade draws its rows with private components.** `session-cycle-shade.tsx` has its own `EntryMark` (:115), `Waits` (:150), `SketchAsset` (:170), `EntryAsset` (:235) and `Footer` (:339). It does not use the shared `CycleSeal`, `CycleWaits`, `CycleOnlyBar` or `CycleEntryMark`, which the card does. Both use `CycleMap`, the shade at `full` and the card at `compact`. (Read by a survey of the file; I read the file whole earlier in this conversation and the survey matches.)

**[F04] An arc's own name is on the wire and nothing draws it.** `CycleEntryWire` in `tugdeck/src/lib/changeset-types.ts` (:1250) carries `label` ("short label a person gave the queued arc") and `name`. Both surfaces take their headline from `cycleEntryHeadline` (shade model :244), which returns the brief's title or its file name and never the label. On a run where many arcs come from one brief, every row reads the same. **(verified)** by a search for `.label` in the three files, which finds nothing.

**[F05] The surfaces disagree in four behaviours.** (Survey.)

| Behaviour | Shade | Card |
|---|---|---|
| What "running here" means | bound owner, segment or line (`sameSession`, shade model :190) | `bound_session === followedSession`, exactly |
| Second press on an open row | closes it (`pressCycleRow`, shade model :389) | does nothing (`pressCycleRow`, `arcs-card.tsx` :565) |
| A letter an entry names that the record lacks | not listed (`cycleAssetKeys`, :326) | listed (`sketchRows`, :384) |
| A wait on a number the cycle does not hold | counted as open | ignored (`arcs-projection.ts` :340) |

**[F06] No cycle surface has a Start control, and the doc records why.** `tuglaws/cycles.md`, under "Drawn and deferred", lists Start on a ready entry, Start in a new session, New Cycle and Bind as drawn and not built, and records one finding that holds if they are built: "a Start press fills the prompt and never sends." **(verified)**

**[F07] A path already places a command in a card's prompt, unsent.** `seedCommand` in `tugdeck/src/lib/annotator/registry.ts` (:233) raises the target card and calls its `insertCommand(name, args)`. It is what a clicked slash command in a transcript uses. **(verified)**

**[F08] Neither surface keeps its view across a reload.** The card's fold and selection are `CycleViewState` in a `useState` in `ArcsBody` (`arcs-card.tsx` :1530). The shade's selection is a `useState` (:437). A per-card preference that does persist is the diff view mode: `useDiffViewMode(cardId)` and `writeDiffViewMode(cardId, mode)` in `tugdeck/src/lib/diff/diff-view-pref.ts`, a tugbank default keyed by card id. (Survey.)

**[F09] `CycleMap` does not wrap.** It lays every entry out on one plane and scrolls sideways (`tugdeck/src/components/tugways/cycle-map.tsx`, `.tug-cycle-map { overflow-x: auto }`). The spike wraps it: `LineageMap` splits the tiles into rows sized to the host's measured width, and opens each later row with the tile its run continues from, drawn again. **(verified)**

**[F10] A row's small-cap label is cut when it sits in `TugListRow`'s `title` slot.** The slot clamps its content, so "SKETCH" drew as "SKET…". The spike's rows put their content in the row's children instead, in a column of their own, and only the brief's title gives way. **(verified)** by the user's screenshot and the fix in the spike.

**[F11] The tests that read these files.** Four unit test files: `components/arcs/__tests__/arcs-card.test.ts`, `components/arcs/__tests__/arcs-projection.test.ts`, `components/tugways/__tests__/cycle-map-layout.test.ts`, `components/tugways/cards/__tests__/session-cycle-shade-model.test.ts`, all under `tugdeck/src/`. Thirty-two app-tests declare one of these files in `@covers`. Five are about the cycle surfaces themselves: `at0898-cycle-shade`, `at0899-cycles-arcs-card-section`, `at0900-cycle-tile-steps-stay-inside`, `at0901-cycle-closes-when-its-arc-lands`, `at0902-cycle-shade-sized-by-content`. (Survey.)

**[F12] (Withdrawn.)** It recorded that the settled design drew nothing of the keeper. [F15] replaces it.

**[F13] Another arc is changing files this one reads.** `work-records-fixups` (`briefs/work-records-fixups-brief.md`) had seven of eight steps done when this brief was reviewed. On the deck side it changes `tugdeck/src/lib/changeset-types.ts`, `tugdeck/src/lib/changeset-all-store.ts`, `tugdeck/src/lib/arc-statement.ts` and `tugdeck/src/components/tugways/cards/use-arc-statements.ts`. It adds the keeper's last run to the cycle on the wire and draws nothing. **(verified)** from the arc's task list and its worktree's diff against `main`.

**[F14] The arc command already has one writer on the deck.** `arc-statement.ts` exports the function that writes `/arc <name> @<brief>` for a stated arc, "as the brief skill writes it", and the `tugarcs` fence's rows use it for their Copy. On the wire an entry's `name` is the arc name it was queued under and its `label` is the short label a person gave it. **(verified)**

**[F15] The keeper was cut from the design once, for want of context, and then drawn.** An earlier section of the spike drew the keeper as a log row at the foot of the shade, and the user had that section deleted (`tug/doting-barb`, turns 26 and 27). The second sketch on *Sketch, brief and arc records* then showed what that cost: a cycle changed with nothing on screen saying why. The user: "We need to plug this gap. The spike really didn't have the context it needed to properly address the keeper." The keeper was drawn again, on the things it changes, and confirmed at `b8aa48f29`. (`tug/tidal-hare`, the turns after the audit.) **(verified)**

**[F16] What the wire can and cannot give the keeper's drawing today.** It carries an entry's `listed` and `listed_as`, a sketch's `written` ("afterwards" for one filled in later), the cycle's `stale` note with the numbers that landed and the briefs ahead by path, the keeper's `acts`, and, once `work-records-fixups` lands, its last run. An act carries a kind, a sentence, a reason and evidence. It does not say which sketch or entry it changed, it has no id, and its reason is cut at 120 characters. The user's corrections, kept on the record as pins and take-offs, are not on the wire at all. **(verified)** in `changeset-types.ts` and in `tugarc-core`'s keeper types.

**[F17] The shipped marks are too small to read on a row.** The first drawing of the keeper used `TugBadge` at `xs`, which is 9px text, and the row's state used `CycleEntryMark`, which draws `ArcLifecycleMark` at its `rail` size, 11px, and badges at `xs`. The user: "Keeper badge is too small to read and is scrunched into other content. The arc state rendering is too small as well. Not legible as is." The confirmed spike draws both at the row's 13px text. To do it, the spike sets `ArcLifecycleMark`'s size variable from outside, which a shipped component may not do. **(verified)** by the user's screenshot and the fix in the spike.

---

## Decisions {#decisions}

### How the spike reaches the product

**[B01] The spike's component is promoted, not re-implemented.** `CycleSurface` and the parts under it (`SketchRow`, `EntryRow`, `FocusStrip`, `FoldRow`, `Footer`, `VersionRow`, `SketchLink`, `Seal`) move from `tugdeck/src/spikes/spike-cycle-surfaces.tsx` into a new `tugdeck/src/components/tugways/cycle-surface/`. The product mounts that component. The spike then imports it and feeds it fixtures. From that point the spike and the app are drawn by the same code, which is the only arrangement under which they cannot diverge. Writing the product "from" the spike is ruled out: that is what was done before, and it is what the third complaint is about.

**[B02] The surface takes one input type, `CycleRead`, and both the product and the spike build it.** `CycleRead` is the spike's type of that name, moved with the component. The product builds it from a `CycleWire`; the spike builds it from its two fixture cycles. A surface that takes a wire type could not be fed a fixture, and a surface fed a fixture-only type could not be mounted, so the read is the seam.

**[B03] The spike stays in the tree after the rollout.** It becomes fixtures, the two controls and the two frames. It is the reference the shipped surfaces are checked against, and it is not retired until the user has confirmed them on real cycles.

### The one projection

**[B04] One function turns a `CycleWire` into a `CycleRead`, and it replaces both projections of a cycle.** It replaces `cycleShadeEntries`, `cycleMapTiles`, `cycleMapSketches`, `cycleAssetKeys` and `cycleShadeSummary` in the shade model, and `entryRow`, `tileOf`, `sketchRows` and `assetsOf` in `arcs-projection.ts`. `projectArcsCard` keeps everything that is not a cycle and calls the one function for each cycle section.

**[B05] The projection finds a running entry's arc among arcs and plans.** This is the card's lookup ([F02]), and it is the fix for the blank tile and the "Running" word on the shade. A running entry always has its track and its phase word on both surfaces.

**[B06] The four disagreements each get one answer.**

| Behaviour | The one answer |
|---|---|
| What "running here" means | the shade's `sameSession` rule; the card passes its followed session as the session |
| Second press on an open row | closes it |
| A letter an entry names that the record lacks | listed |
| A wait on a number the cycle does not hold | ignored |

The first keeps the more careful rule. The second is what the spike does. The third and fourth never hide something an entry says.

### What the surface draws

Each of these is in the spike as drawn. The spike is the specification; this list is its index.

**[B07] The header is two rows.** Row one: the ghost chevron, `CYCLE`, the cycle's name. Row two: "n of m landed", then the view's choice group at the trailing edge. The chevron lowers the shade and folds the card; that verb is the only thing the header takes from its host.

**[B08] Three views: All, Pending, Active.** A `TugChoiceGroup` at size `2xs`.

- **All** is every sketch and entry.
- **Pending** is every entry still to land: running, ready and waiting.
- **Active** is what is moving now: running, ready, and next up. An entry is **next up** when it is waiting and every wait it still has open is on an arc that is running now.

Active is the default. The choice is kept per surface and survives a reload: one for the sidebar card, one for each Session card, as a tugbank default keyed by card id in the manner of [F08]. Changing the view closes whatever rows were open.

**[B09] In All, the map is `CycleMap`, wrapped to its host's width.** `CycleMap` itself gains the wrap ([F09]): rows sized by measuring the element it is in, a later row opening with the tile its run continues from. The spike's `LineageMap` and `LineageMapRow` are deleted once `CycleMap` does what they do.

**[B10] In Pending and Active, the map is one line.** In order: the seals of the sketches the shown entries came from; a "✓ n" count of what has landed; one tile per shown entry; a "+n" count of the waiting entries the view leaves out. A running tile holds its arc's whole line (track, phase word, step count, as `ArcLifecycleLine`). A ready tile says Ready. A next-up tile says NEXT UP and is dashed. Any other waiting tile shows what it waits on. Either count, pressed, switches the view to All.

**[B11] In Pending and Active, the list folds what the view leaves out.** "n landed" above and "n more waiting" below, each one line with "Show all". The sketches the shown entries came from stay listed, so the work in hand is read against what it was for.

**[B12] Every row is label first.** A sketch row is `SKETCH`, then its seal. An arc row is `ARC`, then its number, then its own name, then its brief's title. The small-cap label is centred on what it labels. The row's content is the row's children, never the `title` slot ([F10]).

**[B13] An arc's headline is its own name, then its brief's title.** The name is the entry's `label` ([F04]). It is never cut. The brief's title follows it, quiet, and is the part that gives way. An entry with no label shows its brief's title alone, in the name's place and weight.

**[B14] A closed arc row's second line is the arc atom and the session chip,** once an arc carries the entry. A waiting entry's closed row shows what it waits on. The state at the trailing edge is `CycleEntryMark` on both surfaces, at the reading size ([B37]).

**[B15] An open arc row shows, in this order:** its steps, or one sentence saying where it stands when it has none; what it is from; its brief's file; its note; its verbs. The verbs are the ones the card shows today (`LiveCycleEntry` for an arc, `PlanVerbRow` for a plan), now on both surfaces. This brief adds no verb to that row. The spike's `Verbs` is a stand-in for it and is not promoted.

**[B16] Several open rows narrow the list, with `CycleOnlyBar` on both surfaces.** The shade's own Back bar goes.

**[B17] Both surfaces have the footer: Now and Next.** Now is what the surface's session runs on this cycle. For the card, that session is the one it follows. Next is the first ready entry, by its own name.

**[B18] Next has a Start button, and it is the only new control.** Start places the arc command for the ready entry in a Session card's prompt and stops; the user sends it ([F06]). It uses the existing path ([F07]), and the command is written by the function the `tugarcs` fence's rows already use ([F14]), from the entry's `name` and its brief's path. An entry queued under no name takes the name `/arc` would derive from the brief's path. On the shade the card is its own. On the sidebar card it is the followed Session card, and when no card is followed there is no Start. This reverses one of the four deferrals recorded in `tuglaws/cycles.md`, and the other three stay deferred.

**[B19] Folding stays each host's own.** A shade lowers through `ArcShadeController`. The card folds its map to the strip of states.

### Lineage on the surface

**[B20] The surface is promoted whole, including what it draws of sketch lineage.** That is: a want's colour on its seals, on the wires out of them and as a bar on each arc's tile; the dotted link from a sketch to the one that follows it; `FOLLOWS` and the version count on a sketch row; the proposal and its two buttons; "Written from", "Lineage" and "Earlier versions" on an open sketch row; `FROM` and the line of seals on an arc row. `CycleMap` gains the colour and the link as part of [B09].

**[B21] Until the lineage brief lands, those parts draw from what the wire has, and that is truthful.** The wire today has no link between sketches, no proposal and no versions. So every sketch is a want of its own and has a colour of its own, no row says `FOLLOWS`, no proposal shows, and no version count shows. "Written from" does draw, because sources are on the wire. `CycleRead` carries the lineage fields as optional, and nothing in this brief invents a value for one. One real cycle shows the cost: *Sketch, brief and arc records* has a sketch B that should follow A, and until the lineage brief lands it draws as a second want in a second colour. That is what the record says today, and the lineage brief's repair is what changes it.

**[B22] `FROM` on a closed arc row shows only when the line has more than one sketch.** An open arc row always shows it. An arc straight from its want does not earn a line on every closed row.

**[B23] A sketch row's count is its versions, counting the current text.** A sketch that follows another is not counted on the one it follows; it has a letter and a row of its own.

### Keeping it honest

**[B24] The shipped component obeys the component laws the spike was allowed to skip.** Its classes leave the `sp-cyc-*` namespace for the shipped scheme. Its colour pairings are declared, including the chart series tokens the want's colour uses on the map's well and on a row's ground, and the theme contrast audit is run. Hover and selection stay `data-*` attributes written to the DOM, never React state.

**[B25] A test moved to the one projection asserts the same guarantee it asserted before.** The unit tests of the two old projections move with the rules they test. Where [B06] changes a behaviour, the test for it is changed in the open, and the change names [B06]. No test is re-pointed to pass.

**[B26] `tuglaws/cycles.md` is brought up to date in the same arc.** The sections on the cycle shade, the Cycles & Arcs card and the map describe the one surface. Start leaves "Drawn and deferred". The stale header in `arcs-card.tsx` (:5–7), which says a cycle of one entry is that entry's row, is corrected.

### Standing on the code as it will be

**[B27] The arc opens after `work-records-fixups` has joined.** That arc changes the wire types and the cycle store this one reads ([F13]), and it is one step from done. Opening on its result costs a short wait and saves a merge through `changeset-types.ts`. The arc reads the tree as it finds it and treats this brief's line numbers as hints.

**[B28] `CycleRead` carries the keeper facts.** The read holds, per row, the keeper's changes to it and the user's corrections about it, and for the cycle the stale note and the last run. This replaces an earlier form of this decision, which left them out while the design did not draw them ([F15]).

### The keeper on the surface

Each of these is in the spike as drawn, in `KeeperMark`, `KeeperBlocks`, `Flag`, `SketchFlags`, `StateMark`, the corner dot and the footer's Keeper lines. They are promoted with the rest ([B01]).

**[B29] The keeper has no row of its own.** What it did is drawn on the thing it changed. It tells on the object, asks in the open, and fails in the footer. A log at the foot of the surface was drawn, cut, and is ruled out ([F15]): it competes with the work for attention and says nothing about which row moved.

**[B30] A row's flags are an icon and a few words at the row's own text size, on a line of their own.** There are four:

| Flag | Says | Tone |
|---|---|---|
| The keeper's mark | what it did to this row: "Filled in by the keeper", "Placed by the keeper", "Matched by the keeper" | "New" in the agent tone until the row has been opened, then muted |
| A stale brief | "Brief predates arc 4", naming the unlisted arcs that landed since the brief was last changed | caution |
| An unlisted arc | "On no list" | muted |
| A proposal | "Own line proposed", on a sketch | caution |

The flags' line sits under an arc row's chips and under a sketch row's want, with room above it. No flag is a badge, and none sits in a row's title line ([F17]).

**[B31] In Pending and Active the keeper is silent unless it needs the user.** A mark for a change already seen draws only in All. A change not yet opened, a stale brief, an unlisted arc and a proposal draw in every view that shows their row.

**[B32] An open row gives the keeper's account.** For each change: `KEEPER`, the sentence saying what it did and when, its reason, and the turns it rests on, each drawn as a sketch's sources are, a session chip, the turn and the words said. For each correction: `YOU TOLD THE KEEPER`, the turn and the words, and one sentence saying what the keeper will no longer do. A stale brief's open row says which arcs landed after it and that the brief may need another look. An unlisted arc's says it is not part of the cycle's planned work and was added when the arc opened. On an arc row these follow the note and precede the verbs; on a sketch row they follow "Written from" and precede "Lineage".

**[B33] The map marks the same two things with a corner dot.** A tile or a seal the keeper changed, not yet opened, wears a dot in the agent tone. A tile whose brief is stale wears one in the caution tone. Both forms of the map draw them, the wrapped map and the one line of Pending and Active. `CycleMap` gains the dot as part of [B09].

**[B34] The footer gains Keeper lines, and they are absent when there is nothing to say.** One line, in the caution tone, when the last run failed or returned a change that was dropped or refused, with the first reason. One line when there are changes nobody has opened: the first one's sentence, "and n more", and Show. A cycle tended cleanly and wholly seen has no Keeper line. It is never a status line.

**[B35] Show switches to All and opens only the changed rows.** The list narrows to them under `CycleOnlyBar`, as several open rows already do ([B16]).

**[B36] A keeper change is new until its row has been opened, and that is remembered for the cycle.** Opening the row, from the list, the map or Show, makes its changes seen on every surface that draws the cycle, and it survives a reload. The store is a tugbank default keyed by the cycle's id, holding the ids of the changes seen, in the manner of [F08]. It is the cycle's and never a card's: a change opened on the shade is not new on the sidebar card. The user was asked whether a mark should be new until opened and said yes.

**[B37] An entry's state is drawn at the row's text size, and the components grow a size for it.** `ArcLifecycleMark` gains a row size, with the larger pill and its word and step count at the row's text size, and `CycleEntryMark` draws at it: the lifecycle mark while the arc runs, and Joined, Ready and Dropped as words with their icon. The footer's Now line uses the same size. The surface sets no variable of either component from outside ([F17], [B24]). Where [B14] and [B17] name these marks, this is the size they mean.

**[B38] Until the lineage brief lands, the keeper's parts draw from what the wire has.** That is the stale flag and its dot, read from the stale note; "On no list", from `listed`; "Filled in by the keeper" on a sketch, from `written`; and the footer's failure line, from the last run. What needs a field the wire lacks draws nothing: a mark or an account for any other change, since an act does not yet say what it changed; newness and the footer's Show line, since an act has no id; and corrections ([F16]). `briefs/sketch-lineage-brief.md` supplies those fields, and nothing in this brief invents one. This is [B21]'s rule, applied to the keeper.

---

## Non-goals {#non-goals}

- **The record, the writer, the wire and the acts behind lineage.** They are `briefs/sketch-lineage-brief.md`. This brief draws; that one supplies what is drawn.
- **Start in a new session, New Cycle, Bind.** Still deferred, as `tuglaws/cycles.md` records.
- **The pace in the header** ("About 1 h an arc · 3 ahead"). Drawn in an earlier section of the spike, dropped when the spike was cut down.
- **A row or a log for the keeper.** Rejected by [B29].
- **A control that corrects the keeper.** A correction is something the user says in a session. A button that fills the prompt would be the same kind of control as "Ask to review", which the user called premature. The corrections are drawn ([B32]) and no button is added.
- **A mark that the keeper is running now.** A run takes seconds to a few minutes and ends in a change or a failure, both of which show.
- **A change the keeper makes to the cycle itself,** such as starting a cycle from a held list. It has no row to hang on, and the confirmed spike does not draw it. It is the one keeper act still unseen, and it is the next thing to draw in the spike.
- **The `tugarcs` fence's rows.** They read an entry's state for themselves and say "Running" for any running arc. Bringing them onto the one projection is separate work; this brief shares only the command's writer with them ([F14]).
- **A landed fold that lists every arc's name.** Replaced by [B11].
- **A sketch from another cycle.** A cycle's surface shows that cycle.
- **Re-implementing the surface from the spike's picture.** Rejected by [B01].

---

## Exit {#exit}

**An arc**, opened after `work-records-fixups` has joined ([B27]). The order the work has to land in:

1. The read and the one projection ([B02], [B04]–[B06]), with the unit tests moved to it ([B25]). Nothing on screen changes yet.
2. `CycleMap` gains the wrap, the want's colour, the lineage link and the corner dot ([B09], [B20], [B33]), and `ArcLifecycleMark` and `CycleEntryMark` gain the row size ([B37]).
3. The surface moves into the shipped tree and the spike imports it ([B01], [B03], [B24]), the keeper's parts with it ([B29]–[B35]). The spike must look as it does at `b8aa48f29`.
4. The shade mounts it and loses its private rows ([F03]).
5. The card mounts it and loses its cycle rows.
6. The view preference ([B08]), the seen changes ([B36]) and Start ([B18]).
7. `tuglaws/cycles.md` ([B26]), with the keeper's place on the surface.

On a real cycle after this arc, the keeper shows as [B38] lists and no further. The rest arrives with the lineage arc.

The five cycle app-tests in [F11] are the verdict on steps 4 and 5. Which of their assertions the new rows change is the arc's to read before it runs them.
