<!-- tug-brief: dd910be8 -->
# A cycle map that fits its card

**Purpose:** The full-size Cycles & Arcs card scrolls its map sideways, and opening a mark pushes the map past the card's edge and spreads apart columns the user did not touch. The map should always fit the card's width, and opening a mark should disturb as little of it as possible.

---

## Purpose {#purpose}

The full-size card landed in `de0b694b5`. The user's notes on it, with three screenshots of the *Native drawing layer* cycle:

- "We can't scroll horizontally so eagerly... or really... at all. The card should lay itself out so that it *never* scrolls horizontally, and instead uses the continuation links we use in the sidebar card."
- "In a circumstance like this where we need to expand an item at the right edge, we need a way to expand this card toward the left, rather than scrolling rightwards."
- "An opened standalone cycles & arcs card needs a close confirmation confirm-popover."
- "Not sure why the columns to the left of the expanded item grow as they do. It seems like they can stay where they were so as not to deform the map so much."

And in sum: "we need *much better* map diagram building here."

---

## Evidence {#evidence}

The measurements below ran the product's own layout functions, or a throwaway prototype built on them, over the graph of cycle `d26e2d9d` (*Native drawing layer*): seven sketches, six of which follow another, and eleven briefed entries. Its nine unbriefed entries stand on shelves and are not in the graph.

**[F01] A Titled map never folds.** It is one plane that pans, by a rule written in `tuglaws/cycles.md` under *The full-size card*: "its marks are too wide for a fold to help". Its tiles are a fixed 196 px on a 236 px pitch (`CYCLE_MAP_MEASURES.titled` in `tugdeck/src/components/tugways/cycle-surface/cycle-map-layout.ts`). This cycle's map is five columns and 1,164 px wide. The user's card is about 674 px wide, read off the screenshot, and three columns need 692 px, so even three missed by 18 px. **(verified, the card's width by estimate)**

**[F02] Folding as it stands would still overflow.** A band that seals a sketch whose followed sketch is on an earlier band draws that sketch again, and the one it follows, back to the head of the line (the `carried` seals of `cycleMapBands`). Each takes a column. Folded for three columns at Titled measures, this cycle's bands are three, four and five columns wide, and the last is 1,134 px in a 674 px card. **(verified)**

**[F03] The same overflow reaches the sidebar card.** At the compact size and a 260 px host, `cycleMapCols` gives four columns and this cycle's second band is drawn 264 px wide. At 180 px it gives three, and the bands are 152, 208 and 264 px. The shade mounts the same map, so it has the same fault. **(verified by the layout functions, not seen in the running app)**

**[F04] Opening a mark moves every column down.** `partingOf` moves everything below the closed mark's bottom edge down by the whole gain, in every column, and everything past its right edge right by the whole gain. That is the spreading in the third screenshot, and the push past the card's edge in the second. **(verified)**

**[F05] One link in place of the chain makes the map fit.** The prototype drew one reference per followed sketch, put references in columns 28 px wide, cut bands by width in px, and kept room in each band for an open mark. Every band fits at every width from 540 px up. **(verified by the prototype)**

| Card width | Bands | Titled tile | Widest an open mark can be (340 px at most) |
|---|---|---|---|
| 540 px | 4 | 204 px | 312 px in the tightest band |
| 674 px | 2 | 167 px | 310 px in the tightest band |
| 900 px | 2 | 189 px | 340 px |
| 1,200 px | 1 | 203 px | 340 px |

**[F06] The card's present minimum width is too narrow for this.** At 420 px, a band holding a reference and two columns of tiles leaves an open mark 192 px beside neighbours of 96 px, and no room for a 300 px mark even beside bare discs. A 300 px mark, two bare 28 px discs, two 40 px gaps and the map's 24 px of padding come to 460 px. **(verified by arithmetic and the prototype)**

**[F07] The close confirmation exists and is opted into by kind.** `confirmClose: true` in a card's registration raises the popover from the X and from ⌘W, worded `Close <kind>?`, and Option-click on the X skips it (`tugdeck/src/components/chrome/card-title-bar.tsx`). The Session card is the one kind that sets it. `tugdeck/src/components/arcs/cycles-card-registration.tsx` does not. **(verified)**

---

## Decisions {#decisions}

**[B01] The full-size card never scrolls sideways.** No map, shelf or opened mark on it is ever wider than the card, at either tile and at any width the card can take. The card has one scroller, up and down, and showing an opened mark scrolls only that way. This reverses the rules that a Titled map is one panning plane and that a folded Discs map pans while a mark is open.

**[B02] A Titled map folds into bands, joined by continuation links.** The exit marks and ports the sidebar uses are the links. Bands are cut by their width in px as laid out, never by a count of columns, because columns are no longer all one width ([B04]).

**[B03] What an earlier band holds is drawn as one link, never a chain, on every surface.** A band that seals a sketch whose followed sketch is on an earlier band draws one reference to that sketch and stops there. The full mark, and what it follows in turn, are on the band above. The mark on the earlier band wears an exit mark, as an entry's tile does. The user chose this for the sidebar card and the shade as well as the full-size card, which reverses the rule in `tuglaws/cycles.md` that a carried seal has its own link in, back to the want at its head. The rule's guarantee that a following sketch always shows what it follows stands.

**[B04] A reference is a small disc, and a column of nothing but references is a thin one.** A reference holds a letter or a number and no words, at the Titled size too, because the mark with the words is in the band above. A column holding only references is as wide as the disc. A press on a reference goes to its mark, as a press on a port does now.

**[B05] Titled tiles share the width they have.** A tile is between 160 and 240 px, one width across the whole map, chosen so that the fullest band fills the card. A few missing pixels then narrow the tiles and do not cost a column.

**[B06] Every band is cut with room for a mark to open in it.** A band takes another column only if the closed tiles fit at their least width and an open mark fits beside narrowed neighbours. Opening a mark therefore never folds the map again and never needs more width than there is. Discs follow the same rule by drawing in their gaps to 24 px, which gives about seven columns at 674 px where today there are ten; this cycle still takes one band there. The reserve is for maps whose marks open in place, so the sidebar card and the shade do not keep it.

**[B07] An opened mark takes its width from its band's other columns.** It is 300 to 340 px wide, and the other tiled columns narrow, evenly, to no less than 96 px while the card is wide enough, and down to a bare disc when it is not. At 96 px a Titled tile shows its disc and little more. The band's own edges stay put, so a mark at the right edge grows to the left, one at the left edge grows to the right, and one between grows both ways. The user accepted neighbours shrinking to little more than a disc, since every mark keeps its place in the map.

**[B08] Only the opened mark's own column moves down.** Marks below it in that column move by what it gained in height. Every mark in every other column keeps its row. A band is as tall as its tallest column, and the bands and shelves below move down whole. A mark opened inside a block or on a shelf follows the same two rules, across and down.

**[B09] Closed and open are two layouts, and the motion goes from one to the other.** Both have the same marks, rows, columns and wires, and every edge and every wire's turns are interpolated between them. Wires are routed for the open layout and not stretched from the closed one, because a wire that ran straight needs a turn once one of its ends has moved. The present motion's rules hold: heights are read before the first frame, each frame is written to the page and not through React, and a mark turned back part way goes back from where it is. Words in a narrowing tile do not wrap again on each frame.

**[B10] A press's disc stays under the pointer as far as [B07] allows.** The present rule is that an opened mark's disc never moves, which a mark growing to the left cannot keep. The disc stays at its mark's top-left corner and rides with it, so it still closes the mark, and its row does not change.

**[B11] The full-size card's minimum width rises from 420 to 480 px.** Below that an open mark does not fit beside its neighbours ([F06]).

**[B12] Closing a full-size card asks first, always.** The kind sets `confirmClose`, so it gets the Session card's popover, wording and Option-click escape. The card is a choice of cycles somebody made, and closing it loses that choice.

---

## Open Questions {#open-questions}

- Whether 96 px is the right floor for a Titled neighbour, or whether a tile that narrow should drop its words and show only its disc. Only seeing it settles this, and it changes one measure and one style. Start with the words fading out below about 120 px.

---

## Non-goals {#non-goals}

- **Turning on the sidebar's folding and changing nothing else.** It still overflows ([F02]).
- **Fewer, wider columns, so neighbours never shrink much.** Offered and declined: it gives more bands and more links even when nothing is open.
- **Folding the map again when a mark opens.** It would move marks the user did not press.
- **An opened mark lying over its neighbours.** It would hide the marks its own wires come from.
- **Shrinking the whole map to fit.** Rejected for the first version of the card, and still rejected.
- **Changes to what an opened mark holds, to the sidebar card's lines, or to the shade's paging.** Those surfaces change only in how a followed sketch on an earlier band is drawn ([B03]).

---

## Exit {#exit}

**One arc.** Its steps, in the order they build on each other:

1. One link in place of the carried chain, with its exit mark, in the shared layout, for every size. Pin that no band is wider than its host, over graphs with long chains of sketches, the *Native drawing layer* graph among them.
2. Bands cut by width in px, thin reference columns, and Titled tiles that share the width, with the room for an open mark kept.
3. The open layout: width from the neighbours, height in one column, wires routed for it, and blocks and shelves by the same rules. All of it pure and unit-tested, with no overlap and nothing outside the band at any point of the growth.
4. The motion between the two layouts, and the reveal that scrolls up and down only.
5. The card itself: no sideways scroller, the 480 px minimum, and the close confirmation.
6. `tuglaws/cycles.md`, with each reversed rule marked as reversed, and the app-tests that pin panning, the disc standing still, or a close without a question moved to what now holds.
