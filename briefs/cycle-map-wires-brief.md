<!-- tug-brief: b6909813 -->
# The cycle map's wires drawn by the diagram pen

**Purpose:** The cycle map's wires are hand-drawn curves with crude, misaligned arrowheads, and an arc can sit far from the arc it waits on. Give the map the diagram language's connectors, and place every arc so its chain back to its sketch reads at a glance.

---

## Purpose {#purpose}

The user, looking at the cycle "Emoji cast" (sixteen arcs from one sketch) on the Cycles & Arcs sidebar card:

> "We need to do *much* better on a complex diagram like this in the Cycles & Arcs sidebar.
> - Every arc needs to be connected with an arrow to a sketch, eh?
> - The arrowheads themselves are *lousy*. We can't have curved lines & rotated arrowhead like this.
> - What are we even using to draw these cycle/arc maps? We should be using our diagramming language, are we?"

In the screenshot, sketch A sends two steep curves down a narrow gap, one into the block of fourteen arcs and one to arc 11. Arc 14 sits at the top right, past the block. A faint dotted wire leaves 11, runs under the block, and climbs up the far side to reach 14.

---

## Evidence {#evidence}

**[F01] The map does not use the diagram language.**
- `CycleMap` (`tugdeck/src/components/tugways/cycle-map.tsx`) draws its own SVG.
- Its wire geometry comes from `wirePath` and `wireHead` in `cycle-map-layout.ts`.
- It does not call the `tuggraphics` engine (`loadTuggraphics`).

**(verified, read from the code)**

**[F02] Each wire is a Bézier curve across each column gap, with a fixed head that always points right.**
- `wirePath` writes `C mid y mid toY toX toY` for each gap.
- `wireHead` writes a 6 × 7 px triangle pointing right, whatever direction the curve arrives from.
- At the card's compact size the gap is 24 px (`colW` 68 − `tileW` 44). A wire that drops several rows across 24 px therefore arrives nearly vertical, and the flat head sits askew on its end.

**(verified, read from the code)**

**[F03] The diagram pen already draws the connector the user wants.** `Pen::connector` in `tugdeck/crates/tuggraphics/src/diagram/pen.rs` draws:
- runs whose points differ on one axis only;
- rounded elbows of at most 8 px;
- a filled head (11 px long, 5.5 px half-width) laid along the last segment, with the stroke shortened under it so no seam shows;
- dashed strokes at 6 / 4.

`flow.rs` routes edges in lanes per gap (`take`, `take_outer`). **(verified, read from the code)**

**[F04] The `tuggraphics-wasm` bindings take whole specs and nothing finer.** Its exports are:
- `render_program`
- `compile_round`
- `validate`
- `find_text`

None of them takes a set of polylines and returns connector paths. **(verified)**

**[F05] Arc 14 is connected to A, through 11.** `tugtool cycle show b74bface`: every entry is `from A`, and 14 `waits 11`.
- `headsOf` (`cycle-map-layout.ts`) drops an entry that waits on another entry from the same sketch, so A → 14 is not drawn: A → 11 → 14 already implies it.
- 14 is seated in the depth column after the block. The block spans four map columns, so 14 stands at the far right on row 0, and its wire from 11 (row 4) runs the whole way round.

**(verified)**

**[F06] The map has the shade and the card as hosts.** `CycleMap` is mounted by `cycle-mapped.tsx` (the shade) and by `cycle-map-well.tsx` (the card's rail, from `78ccb7e61`), plus two spikes. Whatever changes in the map's wires changes in both. **(verified)**

**[F07] A wire still waited on is drawn dashed and quiet.** In `cycle-map.css`, `.tug-cycle-map-wire-line` is dashed `4 4`, in muted ink, at 0.7 opacity. **(verified)**

---

## Decisions {#decisions}

**[B01] Every wire is a right-angled run.**
- A wire leaves its mark's right edge and turns into a lane of the gap.
- It runs along that lane, turns again, and runs straight into its target's left edge.
- The last straight run is never shorter than the head plus a small lead, so the head always lies along the line.
- Curves are removed from the map entirely.

This is the user's "we can't have curved lines & rotated arrowhead", and the diagram language's connector shape ([F03]).

**[B02] The diagram pen draws the map's wires.** The geometry of how a connector looks is not copied into TypeScript.
- `tuggraphics` gains one entry point, exported through `tuggraphics-wasm`, for example `map_wires`. It takes the routed polylines with their strokes (solid or dashed, and their tone) and returns SVG path data for each line and its head.
- The engine produces that data with `Pen::connector`'s own elbow and head rules, at a scale suited to the compact map.
- The map's layout decides the routes; the pen decides the look.

One implementation means the map and the diagrams cannot drift, which is what the user asked for in "we should be using our diagramming language". This is revisited only if the lazy engine's load proves unacceptable on the card ([B07]).

**[B03] Tiles and seals stay React marks.** Only the wires come from the pen. Each tile carries:
- a live arc track;
- presses with Shift;
- selection rings;
- hover.

The diagram engine emits finished drawings, so moving the tiles into it would mean rebuilding all of these inside it for no gain. The map is not rewritten as a `tugdiagram` form.

**[B04] A sketch's wires share one trunk.** All the wires out of one seal leave it on a single shared vertical run in the gap after the seal, and each target takes its own branch off that run. Two curves from A become one trunk with a branch to the block and a branch to 11.

**[B05] Every arc reads as connected to its sketch through a chain of arrows, not a direct wire to each.** The user chose the chain.
- The rule that a wire another chain already implies is not drawn (`reducedWaits`, `headsOf`) stays.
- What changes is placement ([B06]), so that the chain is short and plainly visible.
- A direct wire from the sketch to every arc is ruled out: it would add wires that say nothing new and crowd a large cycle.

**[B06] An entry with exactly one drawn wait is seated on that wait's row when the row is free there.** Arc 14 stands on 11's row, in the next depth column, just past the block. Its wire is one short straight arrow along that row, with no detour. Where the row is taken, the layout's ordering sweep places the entry as it does today, and the wire is routed by [B01].

**[B07] Gaps get as many lanes as their wires need, and grow to hold them.**
- At the compact size a 24 px gap holds about three lanes.
- A gap whose wires need more lanes is widened by the lane pitch for each lane beyond what it holds. The user accepts that this takes room from the tiles.
- The card's column count (`cycleMapCols`) must account for the widened gaps, so a widened map never overflows its host sideways.

**[B08] A wire still waited on stays dashed, using the pen's dash and ink.** The dash is the pen's 6 / 4 pattern, at the compact scale, in full wire ink without the 0.7 fade, so a waiting wire reads as a wire ([F07]). The tones the map gives wires today for chosen and lit states carry over as the stroke's tone.

**[B09] The shade changes with the card.** Both hosts mount the one `CycleMap` ([F06]), so both get the new wires. Nothing about the shade's press rules or pinning changes.

**[B10] The wires may appear a moment after the tiles on the engine's first load.** `tuggraphics-wasm` is lazy by law (`tuglaws/wasm-crates.md`). Until it loads, the map draws its tiles with no wires and draws them in when it arrives. No interim TypeScript wire drawing is kept as a fallback, since that would be the second implementation [B02] rules out.

---

## Open Questions {#open-questions}

- **The pen's head at compact size.** The pen's head is 11 px long, which is close to half the compact gap. The engine entry point takes a scale, and the right one (about 7 px long) is judged on the card by eye. The first drawn map settles it.
- **Whether the origin dot reads at compact size.** The pen starts each edge with a 3.5 px dot. On a 28 px tile it may be noise. Judge it on the card, and keep the dot only if it helps the eye find where a wire leaves.

---

## Non-goals {#non-goals}

- **Drawing the whole map as a `tugdiagram` form.** Ruled out by [B03]. The tiles are live controls.
- **A direct wire from each sketch to every arc it produced.** The user chose the chain ([B05]).
- **Porting `Pen::connector` to TypeScript.** It would be a second implementation of the connector's look, which [B02] rules out.
- **Changing what a wait means, or which waits the cycle records.** This is drawing only. The cycle's records are untouched.
- **Changing tile sizes or the block's grid.** Only the gaps widen ([B07]).

---

## Exit {#exit}

An arc. A first shape for its steps:

1. Add the wire entry point to `tuggraphics` and `tuggraphics-wasm`: polylines with strokes in, path data for lines and heads out, using `Pen::connector`'s rules at a given scale. Unit-test it in Rust ([B02]).
2. Make the map's routes right-angled in `cycle-map-layout.ts`:
   - lanes per gap, with gaps widened as needed and `cycleMapCols` aware of it;
   - one trunk per seal;
   - entries seated on their one wait's row.

   Unit-test these as pure rules, including the Emoji cast shape: 14 beside 11 with a straight arrow ([B01], [B04], [B06], [B07]).
3. Have `CycleMap` draw the routed wires through the engine, with the dashed and toned strokes and no wires until the engine loads. Remove the old `wirePath`, `wireHead` and the curve CSS ([B08], [B10]).
4. Check on the card and the shade: the head scale, the origin dot, a forty-eight-entry cycle with no sideways overflow, and the app-tests and style census that cover the map ([B09]).

Step 1 lands first, because the map's rendering depends on it.
