<!-- tug-brief: 68febe28 -->
# Graphical callsigns for sessions, cycles and arcs

**Purpose:** Every session, cycle and arc on the deck should be told apart at a glance and named out loud. Today a session is a pulsing dot and an `adjective-noun` callsign, and an arc's lane is a small circled number. Neither is something you can point at across a deck and say.

---

## Purpose {#purpose}

The ask was a "graphical callsign" for Tug: a visual handle made from an emblem plus a number, so every session, cycle and arc on the deck can be told apart at a glance and named out loud.

The working concept: a cycle owns an emblem. Each arc in that cycle is the cycle's emblem plus its lane number, so a cycle is "Anchor" and its third arc is "Anchor 3". A session outside any cycle gets an emblem of its own and no number. Emblems are given at creation and are unique across everything open on the deck, in all workspaces.

The Session Emblems spike (`tugdeck/src/spikes/spike-session-emblems.tsx`, landed as `02d5b7050`) ran six rounds of looks for joining the number to the emblem, and the user chose one, **P**. This brief carries that choice into the product.

---

## Evidence {#evidence}

**[F01] The emblem set exists and is chosen.** The spike holds a hundred lucide emblems in twenty families of five, each with a stable lowercase id and one plain name. They were picked to stay distinct at 18px and up, with the pairs most likely to be confused replaced. The set and the reasons behind it are in the spike's module comment and `FAMILIES` table. **(verified)**

**[F02] The settled capsule is the spike's own.** The capsule has the session's real pulsing dot (`TugProgressIndicator`, driven through `sessionSessionPhaseVisual`) in its left end, then the bare emblem, inside one stadium outline. The outline is 1px in the surrounding text colour at 30%, matching the session atom. It comes in 22px and 26px forms (`.sp-lockup` in `spike-session-emblems.css`). The atom form is the dot, a 4px gap, then the emblem 1px from the session name. **(verified)**

**[F03] Look P, as drawn in the spike.** The emblem and the lane number sit in a stadium of the lane's hue.
- The stadium's border is 1.5px and it is as tall as the capsule or the atom.
- It is pulled out by the outer border's width, so its top and bottom lie on the one outer border.
- In the capsule, its trailing cap is the capsule's own right end.
- The emblem and number are centred, with padding `(height − glyph) / 2 − 1.5px` on each side.
- The emblem keeps its full size: 14px in a 22px capsule and in the atom, 16px at 26.
- The number is bold, at 13px, or 15px at 26.
- The rules are the `data-look="band"` selectors in `spike-session-emblems.css`. **(verified)**

**[F04] A lane's hue is already defined.** `laneHue(n)` in `tugdeck/src/lib/arc-lane.ts` maps an entry number to one of eight chart series hues, `((n − 1) % 8) + 1`. `useArcLane` resolves an arc's lane through `useCycles`. The spike keys its stadium colour on the same function. **(verified)**

**[F05] `ArcLaneSeal` is the lane number today.** It is drawn on `TugSeal` in `tugdeck/src/components/arcs/arc-lane-seal.tsx`. It appears in four places:
- the arc line, twice, in `tugdeck/src/components/tugways/cycle-surface/cycle-arc-line.tsx`
- through `ArcLaneSealOf` in `tugdeck/src/components/tugways/cards/session-identity.tsx` (twice)
- through `ArcLaneSealOf` in `tugdeck/src/components/tugways/cards/session-identity-row.tsx` (once) **(verified)**

**[F06] A session atom is drawn by four renderers.**
- the live CSS pill (the chip tier in `session-identity.css`)
- the inline SVG chip (`tugdeck/src/lib/tug-atom-chip.tsx`)
- the Canvas → PNG bake the editor's CM6 widget mounts (`tugdeck/src/lib/tug-atom-img.ts`)
- the read-only ref

All four read one register, `tugdeck/src/lib/atom-register.ts`: a 22px box, 13px type, a 6px dot. A change to the atom's content that reaches only the CSS pill makes a cited session look different from a chip. **(verified)**

**[F07] Callsigns belong to session lines.** A line is born with an `adjective-noun` callsign claimed in `minted_tags`, which arbitrates collisions by rerolling (`roll_fresh_tag`, `birth_line_in` in `tugrust/crates/tugcast/src/session_ledger.rs`). Every segment of a line wears the line's callsign. The ledger grows by self-healing `ALTER TABLE … ADD COLUMN` migrations. **(verified)**

**[F08] Cycles are written in two places.** `tugtool` writes them, and so does tugcast. A cycle is a `CycleRecord` in `tugrust/crates/tugarc-core/src/cycle.rs`. tugcast reads cycles and writes them back through the keeper (`feeds/keeper.rs` and `feeds/changeset.rs` use `tugarc_core::cycle`). The deck sees them as `CycleWire` in `tugdeck/src/lib/changeset-types.ts`. So tugcast sees every open session and every cycle the deck shows, while tugtool sees cycles but not the deck. **(verified)**

**[F09] A cycle's name already has an atom contract.** `CycleNameAtom` in `cycle-name-atom.tsx` wears the annotator's `cycle` contract, so the name offers Copy as Atom and Insert Atom into Prompt. It draws no emblem and no count. **(verified)**

---

## Decisions {#decisions}

**[B01] Look P is the callsign.** The capsule and the atom keep the theme's 1px outline and the dot in the left end. The emblem and number sit centred in a flush 1.5px stadium of the lane hue, as in [F03]. The user chose P over every other look after six rounds. The ones set aside, and why, are under Non-goals.

**[B02] The spike's hundred emblems, in their twenty families, become the product's set.** Each emblem's stable id is what a record stores; its name is what a reader says and what a label reads. The set was chosen against five written tests and a mix-up pass ([F01]). Reopening it needs a new reason, such as an emblem that fails on the deck.

**[B03] A cycle owns an emblem, given when the cycle is made.** Each arc on the cycle is the cycle's emblem plus its lane number, and its hue is `laneHue(n)` ([F04]). The number and the hue stay what they are today; the emblem is added. A family of arcs reads as one emblem with different numbers and colours.

**[B04] A session on no cycle owns an emblem, given when its line is born.** The emblem sits beside the line's callsign and is kept for the line's whole life, as the callsign is ([F07]). Such a session has no lane, so its mark has no stadium and draws as the spike's A: the dot, then the bare emblem.

**[B05] Emblems are unique across everything open on the deck, in all workspaces.** A new cycle or line takes its emblem from the least-used family among those open, so neighbours stay unlike each other. That rule is the reason the families exist ([F01]). Uniqueness is among the open, not across history: an emblem freed by a closed cycle or an ended session can be given again.

**[B06] One component draws the callsign everywhere.** It is a new `TugCallsign`, in a capsule form (22 and 26px) and an atom form, beside one resolver that turns a session into the cycle's emblem and lane number, or into its own emblem. Every surface reads it. The atom form reaches all four atom renderers ([F06]), so a citation, a chip and a baked image of the same session agree.

**[B07] `ArcLaneSeal` is replaced wherever it stands.** The callsign carries the lane number in its lane hue, so the seal beside `^name` on the arc line and in the session identity runs ([F05]) gives way to it. `ArcLaneSeal` and `ArcLaneSealOf` are removed once nothing draws them.

**[B08] The masthead and the Workspaces row lead with the capsule** in place of the bare phase dot. The 26px capsule is for the masthead and the 22px for rows.

**[B09] Cycle-map tiles keep their numbers, and the map's head carries the cycle atom.** Every tile on a map belongs to one cycle, so an emblem on each tile repeats one fact and breaks the map's fixed 36 and 46px tile widths. The spike drew both; this was stated in the sketch and not objected to.

**[B10] A cycle atom names a cycle in running text.** It shows the cycle's emblem, its name, and how many entries have landed out of all of them, as `1/6`, with unbriefed work after it as `+14`. It uses the session atom's skin and wears `CycleNameAtom`'s annotation contract ([F09]). A cycle has no lane, so it has no hue and no stadium.

---

## Open Questions {#open-questions}

- **Who gives out emblems and holds them unique?** Cycles are made by `tugtool`, which cannot see the deck, and lines are born in tugcast, which sees every open session and every projected cycle ([F08]). One answer is that tugcast arbitrates both: it gives a cycle its emblem the first time it projects one without, writing it back through the path the keeper already uses, and it gives a line its emblem at birth. The other is that `tugtool` gives the cycle's emblem itself and accepts a collision tugcast later resolves. This needs the user's call, because it decides whether a cycle made outside a running Tug has an emblem before the deck has seen it.
- **What is given out once more than a hundred are open?** The set is a hundred. Past that, options are that an emblem is shared by the two least-alike holders, that the set grows, or that the newest holder waits with no emblem. Uniqueness is the point of the design, so this is the user's to decide.
- **Does a loose session keep its own emblem after it opens an arc?** The session that runs an arc wears the cycle's emblem and lane while the arc runs. Whether its own emblem comes back when the arc ends, or whether opening an arc gives it up for good, changes what the line record stores.

---

## Non-goals {#non-goals}

- **A badge number on the emblem (B).** The number was too small to read at any working size.
- **A number in a lane-hued ring (C).** It put a circle inside a circle. What it taught survived: a number inside a coloured edge looks iconic, and a bare number does not.
- **The lane hue on the outer outline (D to G).** Too much colour once a sentence holds several atoms.
- **Glyphs cut out of hued shapes, or white glyphs laid on them (H to K).** They blocked the emblems up and made them illegible. The pulsing dot moved onto the mark's corner went with them.
- **An inner outline inset inside the outer one (L to N).** It forced the emblem down to 12px. Making it flush (O and P) let the emblem keep its size.
- **The session name inside the hued stadium (R and S).** P keeps the hue on the emblem and number alone.
- **A 1px stadium (O).** Kept to the end of the spike and set aside for P's 1.5px.
- **Changing the session's `adjective-noun` callsign.** The emblem joins it. It does not replace it, and every reference format (`project:callsign`) stays as it is.
- **Revisiting the emblem set, the capsule's gaps, or the atom's register.** These were settled before this work and nothing here forces them.

---

## Exit {#exit}

**An arc.** Steps sketched in order:

1. **The set:** move the hundred emblems and their families from the spike into a product module, keyed by stable id.
2. **The records:**
   - an `emblem` field on `CycleRecord` and on `CycleWire`
   - an emblem column on session lines, by the ledger's self-healing migration
   - the emblem on the session identity the deck reads
3. **Giving out:** assign emblems by the least-used-family rule, unique among the open, as the open question on arbitration settles.
4. **The resolver:** turn a session into its cycle's emblem and lane, or into its own emblem, beside `useArcLane`.
5. **`TugCallsign`:** capsule and atom forms in look P, with its pairings declared and a gallery entry.
6. **The session atom:** in all four renderers, measured against `atom-register`.
7. **The masthead and the Workspaces row:** the capsule in place of the bare dot.
8. **The arc line and the session identity runs:** the callsign in place of `ArcLaneSeal`. Then remove `ArcLaneSeal` and `ArcLaneSealOf`.
9. **The cycle atom and the cycle map's head.**
10. **Tests:** app-tests for the changed surfaces, selected by `@covers`.
