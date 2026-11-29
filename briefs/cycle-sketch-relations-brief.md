<!-- tug-brief: 195ba745 -->
# One way to show how a cycle's sketches relate

**Purpose:** A cycle's surfaces show the same sketches in different relationships to each other. One record says sketch C follows sketch B, and the map draws C standing apart, while the rows and the strip draw it attached. A reader cannot tell which to believe.

---

## Purpose {#purpose}

Tito Ciuro read three screenshots of the cycle shade for liven's *Built-in cast styles* cycle on 2026-11-29 and asked:

> My question: why is C depicted below as a dependency of B … when C is detached from A and B? … What confused me is that C looks detached, but it isn't. At the end of the last image, we can clearly see "SKETCH C FOLLOWS B". What I think is wrong is that C is rendered as detached. I've expected C to be placed between B and Arc 1 below, with a dotted blue line connecting B and C.

Ken's reply: "There are a couple different mechanisms working, and they don't agree." And to this session: "The handling of sketches is all over the place now. We show the same sketches with different relationships to each other and it's confusing as hell."

The record is not confused. The drawings of it are: each place that shows two sketches together works out their relation for itself, in its own mark and its own word, and one of them drops the relation when the map wraps.

---

## Evidence {#evidence}

**[F01] The record holds one relation between sketches, and for this cycle it is unambiguous.** `tugtool cycle show 191d3dd4` in `/u/src/liven`: sketch A follows nothing; B has `follows: "A"`; C has `follows: "B"` and a `proposal` by the keeper, waiting, that C is a want of its own. Entries 1, 2 and 3 have `from: ["A"]`, entry 4 `from: ["B"]`, entry 5 `from: ["C"]`. A sketch has at most one `follows` and one of three standings: it follows, it follows with a proposal waiting, or it is a want of its own (`tuglaws/cycles.md`, *Numbers and letters*). **(verified)**

**[F02] The map dropped C's link because it wrapped, and a wrapped row cannot see a sketch on another row.** `CycleMap` cuts a wrapped map into planes (`wrapCycleMap` in `tugdeck/src/components/tugways/cycle-map-layout.ts`), gives each plane only the sketches its own entries came from (`rowSketches`), and each `CycleMapPlane` builds its own follows map and calls `sealCycleMap`, which draws the link only when the followed sketch's seal is on the same plane (`sealOf.get(parent)`). Entry 5 fell on the second plane, so C was sealed there, B was on the first, and the dotted wire from B to C was never drawn. Nothing was drawn in its place. **(verified by reading the code; the screenshot shows the result)**

**[F03] The map wrapped although the whole graph would have fitted.** `wrapCycleMap` cuts by a count of entries per row (`cycleMapPerRow`: columns that fit, less one), and here it held four, so the fifth entry started a row. The unwrapped graph is four columns wide: A; then B and 1; then C, 4 and 2; then 5 and 3. That is the width the first row already took. A count of entries is not the graph's width, because entries that do not wait on each other share a column. **(inferred from the layout rule and the screenshot's proportions; a fixture at that width would confirm it)**

**[F04] A sketch drawn apart is also how a want of its own is drawn, so the wrapped map said something false.** A sketch that follows nothing is a seal with no wire into it. The only other tell is the ring's hue (`hues` in `readCycle`), and C wore A's blue because it still follows. The keeper's proposal on C's row, "Own line proposed", then reads as if it had already been taken. **(verified)**

**[F05] One relation is drawn with four marks and named with four words.**

| Where | Mark or word | Code |
|---|---|---|
| The map | a dotted wire with an arrowhead | `data-lineage` in `cycle-map.tsx` |
| A sketch's row | the eyebrow `Follows` and a seal | `SketchRow` in `cycle-surface.tsx` |
| An open sketch | a block headed `Lineage`, with `Follows` and `Followed by` | same |
| An entry's `From`, and the one-line map of Pending and Active | seals joined by a chevron, `A > B > C` | `chains`, `cycleSealLines` |
| The proposal | `Own line proposed`, `Give it its own line`, `Proposed as a want of its own`, `A want of its own because` | `SketchFlags`, `SketchRow` |

"Line", "lineage", "want" and "follows" are four nouns for one idea, and the chevron is a mark the map does not use at all. **(verified)**

**[F06] An entry's `From` names sketches the entry did not come from.** Entry 5's record says `from: ["C"]`. Its row reads `From A > B > C`, with all three seals drawn alike, because the row expands each letter to its chain. Read cold, that is an arc from three sketches. **(verified)**

**[F07] The two ends of "came from" disagree.** An entry's row says `From A`. Sketch A's row says `Heads 1`, though entries 1, 2 and 3 all came from A: `headsOf` leaves out an entry that waits on another entry from the same sketch, which is the right rule for the map's wires and the wrong one for a list of what a sketch led to. **(verified)**

**[F08] The relation is worked out in three places.** `readCycle` builds `chains` and `hues` from `follows`; the surface passes each sketch's raw `follows` to the map; each map plane rebuilds the relation from that, for its own subset of sketches. `tuglaws/cycles.md` says a cycle is drawn "by one component from one read", and for the map's lineage it is not. This is the mechanism behind [F02]. **(verified)**

---

## Decisions {#decisions}

**[B01] The relation between two sketches has one name, "follows", and its opposite has one name, "a want of its own".** The surface stops saying "line" and "lineage" to the user. The flag reads `Own want proposed`; the buttons read `Make it a want of its own` and `Keep following B`; the open sketch's block is headed `Follows` or `Followed by` with no `Lineage` eyebrow. These are the law's own words (`want_of`, "a want of its own"), so the surface and the doctrine agree. "Line" survives in code names only.

**[B02] The relation has one mark, the map's dotted link in the want's hue, wherever two sketches stand side by side.** The chevron between seals in an entry's `From` and in the one-line map becomes a short dotted link with a head, the same mark at text size. A reader who learns the mark on the map then reads it in a row, and the reverse. The chevron is left to the things it already means elsewhere.

**[B03] The map never draws a sketch apart from the sketch it follows.** A seal with no link into it means a want of its own, and nothing else. Two rules make that hold:

- The map wraps by the laid-out graph's columns, not by a count of entries, so a graph that fits the width is drawn whole. For Tito's cycle that is the picture he expected: A, a dotted link to B, a dotted link to C, and C's wire to 5.
- When a graph really is too wide and a row seals a sketch whose followed sketch stands on an earlier row, the row opens with that sketch's seal drawn again and the dotted link from it, as a row already opens with a carried tile for a wait from an earlier row.

**[B04] A sketch's standing is read once and every mark takes it from the read.** `readCycle` gives each sketch one of `follows`, `proposed` or `own`, beside its chain and hue. The map takes its links from the read's chains for the whole cycle and no plane rebuilds them from a subset. A sketch with a proposal waiting is drawn as following everywhere, since that is what the record says, and wears the proposal's mark in every place it is drawn: the row's flag as now, and the corner dot on its seal on the map and the strip.

**[B05] An entry's `From` keeps the chain and sets the sketch it came from apart.** The chain stays, because where the entry's sketch came from is worth one glance. The seals the entry did not come from are drawn quiet and its own sketch full, joined by the mark of [B02], so `From A ⇢ B ⇢ C` reads as "from C, which follows B, which follows A". This keeps the `A > B` lines asked for on 2026-11-28 and changes only how they read.

**[B06] A sketch's row lists every entry that came from it, under the word `Arcs`.** `Heads` goes from the surface. The map keeps wiring a seal only to the entries it heads, by the rule that a wait another wait implies is not drawn; the list is not the map and says the whole of it. Then `From A` on three rows and `Arcs 1 2 3` on A's row are two ends of one statement.

**[B07] Tito's cycle is the fixture.** A read with A, B following A, C following B with a proposal waiting, entries 1 to 3 from A with their waits, 4 from B and 5 from C, drawn at the shade's width in the screenshots, is the case the work is checked against: a link runs into C on the map, in All and in the one-line map alike.

---

## Open Questions {#open-questions}

- **Does the user want `Arcs 1 2 3` on a sketch's row ([B06]), or is the short `Heads` list deliberate?** It reads as an inconsistency of the same kind as the rest, and it is the one decision here that nobody complained about. Strike it and the rest stands.

---

## Non-goals {#non-goals}

- **No change to the record.** `follows`, `proposal` and `confirmed` are right and stay as they are; so do the writer's rule for what a new sketch follows and the keeper's `propose`.
- **No second relation between sketches.** A sketch still follows at most one other. Tito's "dependency" was a reading of the chain, not a request for one.
- **No brief node on the map**, which `tuglaws/cycles.md` already rejects.
- **Placing a wrapped follower back on its parent's row at any cost.** A row that grows to hold every follower defeats the wrap; the carried seal of [B03] says the same thing in the width there is.
- **Starting work from these surfaces.** The email says it plainly: this is still about showing what Tug already does.

---

## Exit {#exit}

An arc. Its raw material, in the order the parts depend on each other:

- The read gains each sketch's standing, and the map takes the cycle's chains from it ([B04]), with the fixture of [B07] written first and red.
- The map wraps by columns and carries a followed seal across rows ([B03]).
- The dotted link at text size replaces the chevron in `From` and the one-line map, with the quiet ancestors ([B02], [B05]).
- The words change ([B01], [B06]), and `tuglaws/cycles.md` is brought to match: *The map*, *One representation per asset* and the shade's list of small-caps words, each reversal dated.
- The app-tests that read these marks (`at0898`, `at0902`, `at0914`, `at0915` and the map's own) are updated where a word or a mark they assert moved.
