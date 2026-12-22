<!-- tug-brief: 27219cb4 -->
# A full-size Cycles & Arcs card

**Purpose:** The Cycles & Arcs sidebar card has room for a cycle's numbers and little else. A full-size content card, beside the sidebar card rather than in place of it, can show what each brief is, open one where it stands, and hold just the cycles the user wants to look at.

---

## Purpose {#purpose}

The request, in the user's words: "adding a larger Cycles & Arcs card *as a full-sized content card* in addition to keeping the sidebar card", where "we could show far more detail about the briefs in a map, rather than just their number", and which could hold "*just a single cycle or subset of cycles* in the card, so a user could focus on just the work they want in a more focused fashion".

A design spike, Cycles Deck Card, worked the look out over several rounds. The user has now chosen among its options and asked for the result to be built into the product:

| Control in the spike | Kept | Dropped |
|---|---|---|
| Tile | **Titled** (the default) and **Discs** | Detailed |
| Detail | **In place** | Pane |
| Selection | **Own** | Shared |

---

## Evidence {#evidence}

### The product today

**[F01] The sidebar card is a rail card, and nothing about its registration suits the deck.** `tugdeck/src/components/arcs/arcs-card-registration.tsx` registers it with `layoutRole: "sidebar"`, `hidden: true`, `cardsGroup: "none"` and `family: "arcs"`, which no free pane accepts. Its content also asks the rail for a height on every press. The full-size card needs a registration and a content component of its own. **(verified)**

**[F02] The data and the verbs are already shared.** Cycles come from `useCycles` (`tugdeck/src/lib/cycle-store.ts`) and are read once by `readCycle` (`tugdeck/src/components/tugways/cycle-surface/cycle-read.ts`). A host supplies its verbs, live steps, session opening, Drop, proposal answers and Start through `CycleHostPartsContext` (`cycle-parts.tsx`), and `CycleArcVerbs` draws the row. The sidebar card builds those parts inside `tugdeck/src/components/arcs/arcs-card.tsx`, so a second host would have to copy them unless they are lifted out. **(verified)**

**[F03] A card's page is shown other cards' sessions only when its kind is listed.** `LISTS_SESSIONS` in `tugdeck/src/body/body-main.ts` names the Cards, Overview and Arcs cards. A new kind that shows sessions and arcs from other cards has to join it. **(verified)**

**[F04] The map's layout takes any tile size.** The spike's Titled map runs the product's own `sealCycleMap`, `layoutCycleMap`, `cycleMapGeometry`, `cycleMapFollows` and `drawCycleMapWires` with a wide tile's measures: tile 196 × 44, column 236, row 58, and a seal as wide as the tile so its wires leave the sketch card's right edge. Only the tile drawing is the spike's. The Discs map is `CycleMap` itself. **(verified)**

**[F05] The doctrine says things this card changes.** `tuglaws/cycles.md` says no sketch text is drawn inline, that on the card nothing is selected, and that a detail panel beside the list was rejected. The first two are true of the sidebar and will not be true here; the third agrees with the choice of In place. It also says a brief's contents are not listed on a cycle's surfaces. **(verified)**

### What the spike settled

**[F06] Opening in place works in the Titled map.** A pressed tile grows to 340 px wide and as tall as its detail; columns to its right and rows below move by what it gained, and the wires stretch with them. Sampled in the running app, closing took a tile from 340 × 532 to 196 × 44 in about 230 ms with a new size on every frame, and the number disc kept the same offset in its tile throughout. **(verified)**

**[F07] Discs never opened in place in the spike.** With Tile set to Discs the spike fell back to the side pane. The user has kept Discs and dropped Pane, so this combination has been chosen and never seen. **(verified)**

**[F08] The shelf of promised work does not animate.** Unbriefed entries stand under the graph in a flowing CSS grid, where an opened one spans two columns and jumps. They have no computed positions to move between. **(verified)**

**[F09] A Titled map is often wider than its card.** *Native drawing layer*, 20 entries, came to 1,164 × 358 px, and three of its five columns are sketches. It pans sideways. The user has seen this and asked for no change to it. **(verified)**

**[F10] Several things in the spike are stand-ins.** Its three cycles are typed in by hand, its verbs do nothing, its session chip opens nothing, and its Brief section is placeholder text. Two cycles in scope, Discs, and the promise shelf were never looked at in a screenshot, so nothing here is evidence for how they look. **(verified)**

**[F11] Hover, press and the lane stripe have already landed.** The `pressable` states on `TugCallsign`, `TugSeal` and `CycleMapTileFace`, and the lane stripe on the sidebar's arc line, are in the product. The card takes them as they are. **(verified)**

---

## Decisions {#decisions}

### The card

**[B01] It is a content card of its own, and the sidebar card stays as it is.** It has its own registration and its own content, stands anywhere on the deck a content card can, and appears in the Cards list. The only change to the sidebar card is a way to send something to this one ([B06]). A rail card and a deck card differ in size, in how they fit, and in what a press does, so one component serving both would branch everywhere.

**[B02] A card holds the cycles the user chose: one, several, or all open.** The choice belongs to the card, is saved with it, and comes back at relaunch. Two cards can hold different cycles. With one cycle the card is that cycle; with more, each has a headed band. "All open" is a choice in itself, so a cycle that starts later joins a card set to it and never joins a card set to named cycles.

**[B03] A cycle that finishes or closes while a card holds it stays there.** It is drawn read-only once closed, as the sidebar draws one under Completed. The user put it there, so only the user takes it out.

### The tile

**[B04] The tile is Titled or Discs, and a new card starts Titled.** Titled gives each entry its number and its brief's title, each sketch a card saying what it wants, and each promise its words. Discs is the sidebar's map at full size. The choice is saved per card and applies to every cycle in it. The control is a captioned segmented control reading *Tile*, never a bare glyph.

**[B05] Both tiles open in place, by one mechanism.** Discs has to be built for it ([F07]). The movement, one-at-a-time rule, margins and detail are the same for both, so the mechanism belongs under the map and the two tiles are two sets of measures and two drawings over it. The product's layout is extended for this, never copied: a second layout engine would drift from the first.

### Selection and opening

**[B06] Each card keeps its own open mark.** Pressing something in the sidebar changes nothing here, and pressing here changes nothing there. The one crossing is **Show in Card** in the sidebar, on an opened arc and on a sketch's reading. It raises the card last used, adds the cycle to it if it is missing, opens the mark and scrolls to it. With no such card it opens one holding that cycle alone.

**[B07] A press opens a mark where it stands, one at a time in a card.** Pressing another closes the open one and then opens the next. Pressing the open mark's number disc closes it, as does Escape. The disc does not move at any point.

**[B08] Opening and closing both animate, at 220 ms, eased.** What moves is the mark, everything it pushes, and the wires, together. Every size the motion needs is measured before the first frame, so nothing is laid out for the first time while it runs. The shelf of promised work moves the same way ([F08]), which means giving it computed positions. Reduced motion goes straight to the end state.

**[B09] After a mark opens, the card scrolls so the whole of it can be seen, animated, with a 20 px margin.** Show in Card uses the same margin. A mark taller than the card is scrolled to its top.

### What an opened mark holds

**[B10] An opened entry says everything the product knows about it.** In order: the number and full title; how it stands; the verbs; then rows for Cycle, Arc, Brief (or Promised by), From, Group, Gate, Waits on and Needed by, each present only when it has something to say; then its steps. The steps are the shared `ArcStepItems` in the shared list frame, with the pulsing dot on the running one, exactly as elsewhere.

**[B11] An opened sketch holds its full text.** It has rows for Cycle, Follows, Entries and Source, then the text with a Copy button. It also keeps what the sidebar's reading of a sketch offers and the spike left out: earlier versions, a waiting proposal with its two answers, the keeper's account, and Drop. Leaving those out would make the larger card the lesser one.

**[B12] Anything that has an atom is drawn as that atom, and it works.** The cycle's name atom, the arc atom, the brief's file atom, which opens the brief in a card, and the session chip, which goes to the session. A sketch is its **circled letter**, the form it already has everywhere. No new atom is invented. Entries named under Waits on, Needed by and Entries are links reading `18 · Title`, and a press opens that mark.

**[B13] The brief's own text is not shown in the detail.** Its file atom opens the document. This keeps the standing rule that a brief's contents are not listed on a cycle's surfaces, and drops the spike's placeholder section. A brief runs to hundreds of lines, and an opened mark is 340 px wide.

**[B14] The verbs are the sidebar's, in the sidebar's places.** Drop is at the far left; Start, Stop, Resume or Brief is at the far right. They do what they do there, including refusals and confirms, from one shared set of host parts rather than a copy ([F02]). Start and Brief leave a prompt in a composer and send nothing.

**[B15] All detail text can be selected by dragging and copied.**

**[B16] The finish is the spike's final round.** Rows are at least 26 px tall and evenly spaced, with each label on the baseline of its content's first line. The lane bar is 4 px in the lane's colour and stands only beside the head that holds the number. An open mark's own border is bolder, with no second ring. Every mark that can be pressed has a hover and a pressed look.

### Finishing

**[B17] The spike goes when the card lands.** The user has confirmed the design, so the spike's three files and its two registry lines are deleted in the same arc. Nothing in the product may import from it.

**[B18] `tuglaws/cycles.md` gains this card, and its rules are scoped rather than quietly broken.** "No sketch text is drawn inline" and "nothing is selected" become statements about the sidebar card, with the reason this card differs. The card also goes into the documents that list the app's cards.

---

## Open Questions {#open-questions}

- **How Discs looks when a mark opens in it.** A small disc growing to 340 px moves far more of the map than a 196 px tile does, and the Discs map folds into bands at the card's width, so opening one may push a column past the edge. The recommendation is that the map keeps its bands while a mark is open and pans, since refolding would move marks the user did not press. The user needs to see this before it is called done.
- **Where the Tile and cycle choices sit.** The recommendation is one quiet row at the top of the card, always visible, holding both. The alternative is the card's `⋯` menu, which leaves more room for the map and hides the two things that make this card different from the sidebar.
- **How the card is opened from nothing.** Show in Card is settled. The recommendation is to add **Open in Card** to a cycle's `…` menu in the sidebar, opening a card on that cycle, and a File menu row beside New Text File that opens one on all open cycles. Neither gets a chord to begin with.

---

## Non-goals {#non-goals}

- **The Detailed tile.** It added state, arc name and gate note to each tile, made maps wider still, and left much of each tile empty. Opening in place says all of it.
- **A detail pane beside the map.** It put the detail away from what was pressed and took width the map needs.
- **One selection shared by the sidebar and the card.** A glance in the sidebar would move the card the user is reading.
- **Replacing or restyling the sidebar card.** It keeps its map, its lines and its press rules.
- **An atom for an entry, or a new one for a sketch.** A `sketch:<id>` chip was tried in the spike and rejected outright; the circled letter is the sketch's form.
- **Loose arcs, and the lists of Shelved, Completed and Dropped cycles.** Those stay in the sidebar. This card is for looking closely at chosen cycles.
- **New ways to create an arc or a cycle.** Nothing beyond the Start and Brief the sidebar already has.
- **Shrinking a wide map to fit, or moving sketches out of the graph.** A wide map pans ([F09]).

---

## Exit {#exit}

**One arc.** Nothing here waits on seeing an earlier part landed, and it is all one surface in one checkout. Its steps, in order:

1. **Lift the host parts out of the sidebar card**, so its verbs, live steps, session opening, Drop, proposals and Start can serve two cards. The sidebar behaves exactly as before.
2. **Register the card and draw live cycles in it**, with its choice of cycles saved and restored, and its kind added to `LISTS_SESSIONS`. The map is Discs, nothing opens yet.
3. **Add the Titled tile** over the product's own layout, with sketch cards and promises in words, and the Tile choice.
4. **Teach the map to open a mark in place**: the geometry of an opened mark as pure, unit-tested functions, for both tiles and for the promise shelf.
5. **Animate it and scroll to it**, with one mark open at a time, closing by the disc and Escape, reduced motion, and keyboard stops on every mark.
6. **Fill in the opened entry**: rows, atoms, steps, verbs, selectable text.
7. **Fill in the opened sketch**: text, Copy, versions, proposal, keeper's account, Drop.
8. **Connect the two cards and the ways in**: Show in Card, Open in Card, the menu row.
9. **Delete the spike, and update `tuglaws/cycles.md`** and the documents that list the cards.

The app-tests to write, each with `@covers`: a card's cycles and tile survive a relaunch; pressing a mark opens it, shows the whole of it, and leaves its disc where it was, in both tiles; Show in Card reaches a card that lacks the cycle; a press in one card leaves the other alone. `at0898`, `at0899` and `at0915` cover the sidebar and the map and should stay green without edits.
