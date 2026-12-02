<!-- tug-brief: 45e2f6f5 -->
# The cycle shade's open arc, side by side

**Purpose:** An open arc on the Session card's cycle shade stacks its steps, its links and its verbs in one column at the leading edge, leaving the right half of the shade empty while the shade grows tall. Stand the links and verbs beside the steps, and let the user move the line between them.

---

## Purpose {#purpose}

The user, looking at the shade's Cycle:Arc display: "I think there's still room for improvement... by making better use of the room we have." An open arc holds three kinds of content (steps, status and links, controls and buttons), and the shade showed "the large amount of unused space to the right". The user also asked for "a few more options to the user to tailor this view to their preference".

A spike (`tugdeck/src/spikes/spike-cycle-arc-room.tsx`, Cycle Arc Room) drew the open arc three ways: Stacked (as shipped), Beside and Columns. After one revision the user chose Beside: "Let's go with Beside and let's make that column divider *moveable*. Save the pref per session card."

---

## Evidence {#evidence}

**[F01] Both cycle surfaces draw an open arc with one shared component.** `CycleArcOpen` in `tugdeck/src/components/tugways/cycle-surface/cycle-arc-line.tsx` lays out the work (title where the line has none, then steps), notes, the keeper's account, and a foot holding a `dl` of Arc / Session / Brief rows and a verb row. The shade (`CycleMapped`, `host="shade"`) and the Cycles & Arcs sidebar card (`CycleRail`, `host="rail"`) both mount it, and its styles in `cycle-arc-line.css` are one column at every width. **(verified)**

**[F02] Beside works at every Card Width preset.** The presets' content widths are Slim 675, Comfy 800 and Wide 1230 px (`CONTENT_WIDTH_*_PX` in `tugdeck/src/lib/layout-imposer.ts`). The spike's Beside goes two-column with a container query at 560 px, so it is two columns at all three presets and stacks only below them. The shade itself sits inside the card's padding, so its width is somewhat under each preset; that difference was not measured. **(verified for the constants and the query; the shade's exact width at each preset is not measured)**

**[F03] Without names the links still read.** In the spike's revised Beside, the arc atom (`^liven-script-view`) and the session chip identify themselves without an eyebrow. The brief keeps its file glyph. Its name is set at `TugLabel size="xs"` with `maxLines={1} ellipsis="middle"` as the `TugAtomRef` label, so both ends of `liven-movie-words-brief.md` stay in view. The first draft's labelled grid ran the brief's name past the frame edge. The user reviewed this revision and chose it. **(verified in the spike, and in the user's screenshot)**

**[F04] The middle cut needs the name free to wrap.** `TugLabel`'s measured ellipsis detects overflow by height (`scrollHeight` against `maxLines` lines), but `.tug-atom-ref` sets `white-space: nowrap`, which the label inherits. The spike overrides it under `.sp-car-brief .tug-label` and makes the atom and its label shrinkable flex items (`min-width: 0`). **(verified by reading `tug-label.tsx` and `tug-atom-ref.css`. The user's screenshot showed the name whole, so the cut was not seen to fire at that width.)**

**[F05] The shade already keeps one dragged measure per card, and that is the pattern to copy.** The grip on the shade's top edge sets its height through `setPointerCapture` and DOM writes during the drag. On release it writes the fraction once with `writePersistedShadeFrac(cycleShadeHeightKey(cardId), frac)`, in tugbank domain `dev.tugapp.dev.shade-height` under key `cycle-shade:<cardId>` (`session-arc-shade.tsx`, `session-cycle-shade-model.ts`, `shade-height.ts`). Nothing is written at mount. **(verified)**

**[F06] Beside puts the verbs on the last step's line.** In the spike the panel's verbs sit at its foot with `justify-content: space-between`, so Stop and the icon verbs line up with the last step whatever the step count. The user's screenshot with 13 steps showed this. **(verified)**

---

## Decisions {#decisions}

**[B01] Beside becomes the shade's open-arc layout.** At widths where both columns fit, the steps stand in one list at the leading edge. A panel at the trailing edge holds the links, behind a vertical divider, and the verbs stand in a row under both columns ([B07]). Narrower than that, it falls back to today's single column. Stacked and Columns are not shipped. This is the user's choice after seeing all three in the spike.

**[B02] Beside is the shade's alone; the sidebar card keeps its open arc as it is.** The user asked about the Session card's shade. The sidebar card is narrower than the two-column threshold anyway. So the layout is chosen by the host (`data-host="shade"`), not by width alone, and `CycleArcOpen` stays the one component both hosts mount ([F01]).

**[B03] The panel's links carry no names.** The arc atom and the session chip stand alone, one a line. The brief keeps its file glyph, and its name is a size smaller and cut in the middle, never clipped ([F03], [F04]). The `nowrap` override that the cut needs belongs in the shipped component's stylesheet, scoped to the brief's label, and not as a change to `TugAtomRef` for every host. In the single-column fallback the links keep their Arc / Session / Brief names, since there is no panel to group them.

**[B04] The divider moves.** It can be dragged left and right with the pointer, the way the shade's grip is dragged ([F05]): pointer capture, DOM writes during the drag, and no React state per move ([L06]). It is a focusable `role="separator"` with `aria-orientation="vertical"` and its value. Left and Right Arrow move it a step, and a double press returns it to the default. Each column keeps a minimum width, so neither can be dragged away, and at the threshold the layout stacks instead.

**[B05] The divider's position is kept per Session card, on release, as a fraction.** It is the panel's share of the open arc's width. It is written once when the drag ends (or per key press), in tugbank beside the shade height, under a key of its own per card (`cycle-arc-split:<cardId>` or similar). Nothing is written at mount, the same rule as the shade height and the Text card's settings. A card that was never dragged has no entry and uses the default. One fraction serves every arc that card's shade opens. It is a preference about the card, not about any one arc. A fraction rather than pixels keeps the line in proportion when the card changes width.

**[B06] Until the user moves it, the panel is as wide as its contents, up to 45% of the width.** That is the spike's default, which the user approved. A fraction stored by a drag replaces it.

**[B07] The verbs stand in a row under both columns**, the opening's whole width, with the next step (Stop, Resume, Start) at the leading edge and the other verbs at the trailing edge, as in one column. This reverses [F06]'s placement at the panel's foot: the user, after seeing it shipped, asked for the row beneath the two columns.

---

## Open Questions {#open-questions}

- **Do the spike's show and hide choices ship?** The spike's `…` menu shows or hides the map, finished steps, the links and the controls. The user's first ask included tailoring options, but the decision to go with Beside said nothing about them. Settled by asking the user before the arc opens. If they ship, they are per-card preferences kept the same way as [B05], and the shade's header already has room for a `…` menu like the sidebar card's.
- **Does the stored fraction belong to the shade only, or should a stand-in cycle of one (a bound arc with no cycle) share it?** Both draw in the same shade on the same card, so sharing one key is the likely answer. Reading how `SessionCycleShade` and the stand-in path reach `CycleMapped` settles it.

---

## Non-goals {#non-goals}

- **Columns.** Flowing the steps into columns breaks the reading order of a plan's ledger and spreads the verbs away from the step in hand. The user chose Beside.
- **A global preference.** The user asked for the divider "per session card". A Settings default for every card is not part of this.
- **Changing the sidebar card's open arc** ([B02]).
- **Changing `TugAtomRef` or `TugLabel`.** The middle cut is composed from what they already do ([F03], [F04]).

---

## Exit {#exit}

An arc. A likely shape: first, `CycleArcOpen` gets the shade's Beside layout and the bare, middle-cut links ([B01]–[B03], [B06], [B07]), with the single-column fallback under the threshold. Then the divider and its per-card fraction ([B04], [B05]), carried to `CycleMapped` from `SessionCycleShade` the way the shade-height key is. Then the spike file and its two registry lines are deleted. The app-tests that read the open arc's foot (the shade's `cycle-arc-foot` and `cycle-arc-about` slots) are found through `@covers` on `cycle-arc-line.tsx`.
