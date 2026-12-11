<!-- tug-brief: 799856f8 -->
# Arc lane stripe

**Purpose:** When several arcs of a cycle run side by side, nothing on a panel says which arc it belongs to, so the lanes of work cannot be told apart at a glance. Give every panel bound to an arc its arc's lane colour, as a stripe down its title bar's leading edge, and the arc's number, as a seal beside its `^name`.

---

## Purpose {#purpose}

Tito's report, in his words:

> As I work across different phases in parallel, I realized there is no clear way to connect an arc to its corresponding panel or session. For example, if a panel was spawned from arc #5, nothing indicates that relationship. As cycles become first-class citizens and parallel work becomes the norm, we will need a visual indicator to show which arc a panel belongs to. Otherwise, it will be difficult for developers to distinguish between different lanes of work.

The Arc Lanes spike (`tugdeck/src/spikes/spike-arc-lanes.tsx`) set four panel treatments side by side: today's plain `^name`, a numbered seal, the seal plus a stripe down the title bar's leading edge, and the seal plus a tint over the whole title bar. The user picked **Stripe**.

---

## Evidence {#evidence}

**[F01] A card's arc binding carries the arc's id and name, and nothing about its cycle.** `CardArcBinding` in `tugdeck/src/lib/card-session-binding-store.ts` is `{ id, name }`. The Session card reads it through `cardSessionBindingStore.getBinding(cardId)?.arc` (`tugdeck/src/components/tugways/cards/session-card.tsx`, the `arcBindingId` and `boundArcId` reads). Nothing on the binding says which cycle holds the arc or which entry it is. **(verified)**

**[F02] A cycle entry has a stable number and names the arc that carries it.** `CycleReadEntry` in `tugdeck/src/components/tugways/cycle-surface/cycle-read.ts` carries `n` (the entry's number on its cycle) and `arc` (the name of the arc that carries it, once one does). So the arc's lane number is its entry's `n`, looked up from the arc. **(verified)**

**[F03] The cycle map already colours by series hue, but per sketch want, not per arc.** `cycle-read.ts` (around line 658) gives each want (the root of a sketch's follows-chain) the next of eight series hues, `(wants % 8) + 1`, and `cycle-map.css` maps `data-hue="1…8"` to `--tug7-element-chart-fill-normal-series1-rest` … `series8-rest`. Two arcs from one sketch share a hue there. **(verified)**

**[F04] The pane title bar is one rule in one stylesheet.** `.tug-pane-title-bar` in `tugdeck/src/components/tugways/tug-pane.css` (around line 579) paints the bar's background from `--tugx-pane-title-bar-bg-inactive` / `-active`, with no leading-edge border today. A stripe is a border or inset shadow on that element, driven by an attribute on the pane. **(verified)**

**[F05] The arc's name is drawn in one place.** `ArcSigil` (`tugdeck/src/components/tugways/arc-sigil.tsx`) is the single spelling of `^name`, composed by `SessionArcMarker` in `tugdeck/src/components/tugways/cards/session-identity.tsx` and by the cycle and Arcs surfaces. A seal composed beside it reaches every place an arc is named. **(verified)**

**[F06] The spike's stripe is 4 px of the lane hue as `border-inline-start` on the title bar**, with the seal as an 18 px ring of the hue around the number (`tugdeck/src/spikes/spike-arc-lanes.css`). It was judged on the deck by eye in one theme. Whether the series hues hold contrast against every theme's title bar has not been checked. **(not measured)**

---

## Decisions {#decisions}

**[B01] A lane is an arc's entry on its cycle: its number is the entry's `n`, and its colour is series hue `((n − 1) % 8) + 1`.** The entry number is already what the cycle surfaces call the arc ("entry 3"), it never changes once given, and it is the number Tito reached for ("arc #5"). Keying the hue on the same number means the number and the colour always agree, and two running arcs differ unless they are eight entries apart.

**[B02] A panel wears its lane when the card at its front is bound to an arc that is an entry on a cycle.** The binding in `cardSessionBindingStore` is the one fact of belonging this arc uses ([F01]). The lane is resolved from the arc's name and the cycle reads the deck already has ([F02]), not added to the binding, so the binding store keeps meaning what it means today. A pane holding several cards wears the lane of the card in front, as its title does.

**[B03] The stripe is the lane hue down the title bar's leading edge, in both focused and unfocused panes.** It is a leading-edge mark only: the title bar's background, title ink and controls stay exactly as they are, which is what made Stripe the pick over Tint. The pane carries the lane as a `data-` attribute and `tug-pane.css` draws it from series tokens ([L06], [L15]); no React state holds a colour.

**[B04] The seal — the lane number ringed in the lane hue — sits immediately before `^name` wherever `ArcSigil` draws an arc that has a lane.** That covers the session identity run on the card and the arc's rows on the cycle surfaces, so the panel and the cycle say the same number in the same colour. The seal is a small tugways component beside `ArcSigil`, not a second spelling of the name.

**[B05] An arc on no cycle, or a card bound to no arc, wears nothing new.** No stripe, no seal; `^name` reads as it does today. A neutral stripe for "bound but on no cycle" would be a colour that means nothing.

**[B06] The hues and sizes are the spike's, as the starting point.** 4 px stripe, 18 px seal, the eight chart series tokens. The arc tunes them only against measured contrast ([F06]).

---

## Open Questions {#open-questions}

- **Arc hues and sketch hues use the same eight series colours for different things.** The cycle map colours sketches by want ([F03]); this brief colours arcs by entry ([B01]). On the cycle surface the same arc row could sit beside a sketch wire of a different hue. Either the cycle surface's arc rows take the lane hue and the wires keep theirs (and the two are told apart by shape), or the sketch scheme moves off series colours. The user should see the two together on the cycle shade before this is settled; until then [B01] stands and the cycle map is untouched.
- **Do the series hues hold against every theme's title bar?** Settled by running `bun run audit:theme-contrast` with the stripe and seal registered as pairings; a theme that fails takes a per-theme adjustment, never a different scheme.

---

## Non-goals {#non-goals}

- **Tint.** Washing the whole title bar in the lane hue was tried in the spike and not picked: it fights the focused/unfocused title bar tones and the title ink.
- **Belonging for cards that are not bound sessions.** The spike also drew a text card showing an arc's plan and a shell standing in an arc's worktree as lane members. Neither is bound to anything in the shipped deck, and inventing those bindings is its own decision.
- **The arc naming its panels, pointing to light a lane, and a Cards card grouped by lane.** The spike's other three ideas. Each is worth its own brief once the stripe has been lived with; none is needed for a panel to say which arc it is on.
- **A ninth colour or more.** Past eight entries hues repeat; the number in the seal is what keeps two same-hued arcs apart.

---

## Exit {#exit}

**An arc**, `arc-lane-stripe`. The likely shape of its first steps:

1. A pure lane resolver: arc name + the cycle reads already held by the deck → `{ n, hue } | null`, with unit tests over fixture cycles (no cycle, entry without arc, arc on entry 9 wraps to hue 1).
2. The seal component beside `ArcSigil`, and its use in `SessionArcMarker` and on the cycle surfaces' arc rows ([B04]).
3. The pane attribute and the stripe rule in `tug-pane.css` ([B03]), with the theme-contrast pairings and audit.
4. An app-test that binds a card to an arc on a cycle and reads the stripe's colour and the seal's number off the pane.

When it lands, the Arc Lanes spike's question is answered and the spike is deleted with its two registry lines.
