<!-- tug-brief: e667716e -->
# Compact callsign and emblem picker

**Purpose:** Bring the callsign, cycle map and emblem model settled in the Session Emblems spike into the product. That model covers the compact stadium with state badges, the hover copy, emblem tints, a picker behind Change Emblem…, and a rotation that hands out every emblem before any repeats.

---

## Purpose {#purpose}

The cycle map draws each arc as a boxed tile, while everywhere else draws a session as its callsign. The spike (`tugdeck/src/spikes/spike-session-emblems.tsx`, sections 0 and 1) drew the map's tiles as the callsign itself, a compact stadium. It moved a tile's state into a badge on the stadium's end. On hover it showed the tile's session and arc as a copy in exact registration over the map. It also let a right-click on any emblem change its picture and tint. The user: "I like this new callsign/atom/emblem model… roll this out to the codebase so I can try it."

The user also wants emblems handed out by rotation. They put it as "keep track of the usage of each emblem and… only reuse once every other emblem has been used."

---

## Evidence {#evidence}

**[F01] The spike's geometry, measured in WebKit.** At the card's 450px width:
- Full maps fit five columns of 55×26 ships, with the gap between columns cut to 38px out of the arrows.
- Compact maps use 36×20 ships with a 21px gap, or 44×20 once a lane number reaches 10.
- The badge sits on the stadium's end: an opaque disc on the chrome background, 16px at full size with a 12px mark, and 14px compact.
- The hover copy registers at 0.00px for the ship, its mark and its badge, and its pulse matches the tile's phase.

These are read from the spike's `shipWidth`, `SHIP_H`/`SHIP_GAP` and Playwright probes. **(verified)**

**[F02] The hover copy, as the spike built it, takes no React state.**
- The copy is placed by DOM writes from the tile's ship rect.
- It is hidden with `visibility` rather than `display: none`, because a dot coming back from `display: none` restarts its pulse clock. The copy's animations take the tile's `startTime`.
- A `::before` on the tile, widened to the copy's width, makes the whole copy the tile's hit area. A synthesized `pointerover` whose `relatedTarget` is a React element is ignored by React, so a copy that takes pointer events would darken the wires.
- While a copy shows, the tooltip is hidden. **(verified in the spike)**

**[F03] Only `CycleMap` draws a cycle-map tile today, and its tooltip carries the brief's title.** `CycleMap` is in `tugdeck/src/components/tugways/cycle-surface/cycle-map.tsx` and is mounted by `cycle-map-well.tsx`. The tooltip text is the tile's `label`, the brief's title. **(verified)**

**[F04] An emblem is stored in two places, and neither has a tint.**
- A cycle's emblem is on its record (`tugrust/crates/tugarc-core/src/cycle.rs`, `emblem: Option<String>`). It is written by `give_emblem`, which `give_cycle_emblems` in `tugcast/src/feeds/changeset.rs` calls on first projection.
- A session line's emblem is the `lines.emblem` column in `sessions.db` (`tugcast/src/session_ledger.rs`), given at birth.
- A bound session draws its cycle's emblem and its line's own emblem otherwise (`tugdeck/src/lib/callsign.ts`). **(verified)**

**[F05] Emblems are given by "least held", not by rotation.**
- `choose_emblem` (`tugrust/crates/tugcore/src/emblems.rs`) picks an emblem no open owner holds if one exists. Otherwise it picks the least held, preferring the least-held family, then fewest in the newcomer's own workspace.
- It keeps no history. A cycle that closes frees its emblem at once, so `anchor` can be given again and again while ninety others have never been seen.
- What the open cycles hold is kept in memory per projected checkout (`tugcast/src/cycle_emblems.rs`). **(verified)**

**[F06] Six emblems the app already drew elsewhere were retired in `b5d7abcfdf`, and a test now guards the rule.**
- Shell, star, bolt, rocket, hammer and hourglass became Snail, Satellite, Wind, Drone, Shovel and Lamp.
- A retired id is re-given on next open or projection.
- `emblems.test.ts` fails if any product file imports an emblem's icon. **(verified)**

**[F07] Emblems are drawn by these components:**
- the `TugCallsign` forms `capsule` and `atom` (`tug-callsign.tsx`);
- `ArcCallsign`, `CycleNameAtom`, the rail, the arc line and `arcs-card.tsx`;
- session identity and its row;
- atom images in text (`tugdeck/src/lib/tug-atom-img.ts`).

Session identity already has a context menu (`session-identity-menu.tsx`), and so does `CycleNameAtom` (`useTextSurfaceContextMenu`). Map tiles have none, and a right-click nothing handles falls through to the app's "No Actions". **(verified)**

---

## Decisions {#decisions}

**[B01] `TugCallsign` gains `form="compact"`: the stadium with emblem and number, no dot inside, and a badge slot on its end.**
- The badges: a running arc shows its pulsing phase dot, a joined arc ✓, a ready arc ▷. Each is an opaque disc on the chrome background at the sizes in [F01].
- Waiting, dropped and unbriefed arcs have no badge.
- The form replaces the spike's wrapper. Its reach-ins into the callsign's classes leave the component-conformance allowlist with it.

**[B02] The cycle map draws every arc tile as a compact callsign at both scales, at the [F01] geometry, and the boxed tile goes with no fallback.** This is a clean break: there is no install base to keep. The sketch seal dot goes too. The user could not say what it meant, and that settled it.

**[B03] Hovering a tile shows the [F02] copy inside `CycleMap` itself, and the brief's title stays as the copy's tooltip after the usual delay.**
- The copy shows `session^arc`, so the title is not lost.
- Nothing under the copy is laid out again, and the hover is DOM writes alone ([L06]).

**[B04] An emblem carries an optional tint: a series hue 1 to 8, or none for the ink.**
- The tint colours the emblem alone; the stadium keeps its lane's hue.
- It is stored beside the emblem: a field on the cycle record, and a `lines.tint` column with a registered migration.
- It rides the same feeds as the emblem.
- Every surface in [F07] draws it, atom images included, which redraw when it changes. `CycleNameAtom` takes a tint input.

**[B05] Every component that draws an emblem adds one item, Change Emblem…, to its context menu, and the Cycles & Arcs card's cycle row menu carries it too.**
- The surfaces are those in [F07]; map tiles gain a context menu for it.
- The row menu is the door that is not a right-click on a glyph.
- The item opens one picker: a row of tints with the ink first, then the hundred emblems ten across.

**[B06] The owner of the look is the resolver's.**
- Change Emblem… on a ship, a cycle head or a bound session changes the cycle's emblem, and every arc on the cycle wears the change.
- On a loose session it changes the line's own emblem.
- No special wording marks the difference. It is an advanced feature, and the user gets what they asked for.

**[B07] Emblems are handed out by rotation: every emblem bears a mark once used, and none is given again until all hundred bear one.**
- A machine-wide record keeps one mark count per emblem. Giving, whether automatic or picked, adds a mark.
- Only emblems with the fewest marks are eligible to be given. When every emblem carries the same count, a new round begins and all hundred are eligible again.
- Within the eligible set, `choose_emblem`'s existing preferences still order the choice: family spread, then fewest beside the newcomer in its workspace.
- The record lives in `tugcore` so tugtool can reach it ([B08]). It is opened through `tugcore::ledger_db`, with a `user_version`-gated schema and a test-isolation env var, like `session_index.db`.
- A missing or unreadable record falls back to today's least-held choice and never fails a birth or a projection.

**[B08] A CLI verb sets a cycle's look: `tugtool cycle emblem <cycle> <emblem> [--tint <1-8|none>]`.** It writes the record and marks the rotation the same way the picker's write does, so the model and scripts can set an emblem. It refuses an id that is not one of the hundred.

**[B09] One tugcast write sets `{emblem, tint}` for a cycle or a line.** The picker calls it. It validates the id with `is_emblem`, marks the rotation ([B07]), and lets the existing feeds carry the change to every surface.

**[B10] The picker allows any of the hundred, including one another open owner is wearing.**
- The rotation decides what is *handed out*; the picker is a person choosing, and they get what they ask for. So two open owners may share an emblem by choice.
- The picker disables nothing. It marks what the user should know before choosing: an emblem used this round, and an emblem an open owner wears now. A worn one names its owner in its tooltip.
- A pick still adds a mark to the rotation ([B07]).
- This reverses the spike, which disabled worn emblems; the picker component drops that.

---

## Non-goals {#non-goals}

- **Keeping the boxed tile as an option.** Replaced outright ([B02]); a toggle would keep two maps alive for no user.
- **Strict uniqueness by refusal.** Earlier the idea was to disable every emblem any open owner holds. The rotation ([B07]) replaced that for giving, because it spreads use over time rather than only across what is open now, and the picker refuses nothing ([B10]).
- **Naming the owner in the menu item** ("Change Sheet split's Emblem…"). Rejected in [B06].
- **Tinting the stadium.** The lane hue is the stadium's; the tint is the emblem's alone ([B04]).
- **Changing which emblems exist.** The hundred, including the six swapped in `b5d7abcfdf`, are settled.

---

## Exit {#exit}

One arc. The steps that suggest themselves, in order:

1. Add `form="compact"`, the badge slot and the tint to `TugCallsign`, with gallery entries, and a tint input to `CycleNameAtom`.
2. Draw the cycle map's tiles as compact callsigns at both scales, and remove the sketch seal dot.
3. Add the hover copy inside `CycleMap`, with the title as the copy's delayed tooltip.
4. Store the tint on the cycle record and the line (with migration), carry it on the wire, and draw it on every surface in [F07], atom images included.
5. Add the rotation record and route `choose_emblem`'s callers through it.
6. Add the tugcast write and `tugtool cycle emblem`.
7. Build the picker as a component, and add Change Emblem… to every emblem surface and to the Cycles & Arcs row menu.
8. Add app-tests for the menu, the picker and the hover copy, and retire the spike's sections 0 and 1 once the user confirms.
