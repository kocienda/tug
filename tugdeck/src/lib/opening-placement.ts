/**
 * opening-placement.ts — which slot a fresh card opens into.
 *
 * One rule for every unaddressed arrival in an arrangement: read the deck's
 * slots once ({@link readOpeningDeck}), then rank them from an anchor
 * ({@link chooseOpeningSlot}). The anchor is the card the gesture was made in
 * when it holds a slot, and the deck itself otherwise.
 *
 * The ranking: an empty slot before a stacked one, always — a card never
 * opens on top of another while there is room beside it. Which empty slot
 * depends on the anchor. From the deck it is the leftmost, so an arrangement
 * fills from the left. From an origin it is the first one to the origin's
 * right, and only when there is none to its right the nearest one to its
 * left. With no empty slot the card stacks: nearest to the anchor, right
 * before left. A split slot is not a landing place, so a split slot — and a
 * wall, worse still — is a candidate only when nothing else is, and then
 * walls rank after every other split.
 *
 * Pure over `DeckState` plus the two measurements the manager owns — the
 * slot run and the flow band — so it answers without a DOM. It composes the
 * deck's existing readings (`deckSlotsOf`, `slotIsWall`, `deckFlowStrip`,
 * `flowVisibleSlots`, `centerVisibleFlowSlot`) and derives none of them again.
 *
 * Outside it, by design: one-up (which cascades), centered dialogs, rail
 * panes, tab adds, and reuse. Rail panes hold no slot and centered dialogs
 * are never slotted, so neither is in any slot this reads.
 *
 * A drop names its place instead of being ranked to one ({@link CardPlace}):
 * a file let go over a slot opens there, read through the same slot classes
 * ({@link placedOpeningSlot}), and one let go over a deck with no multi-slot
 * arrangement opens where the hand is ({@link dropPointPosition}).
 *
 * @module lib/opening-placement
 */

import type { DeckState } from "@/layout-tree";
import { slotIsWall } from "@/fold";
import { deckSlotsOf, deckFlowStrip } from "@/deck-store-selectors";
import type { CascadeInsets } from "@/cascade";
import { TITLE_BAR_HEIGHT_PX } from "./drop-zones";
import {
  centerSlot,
  centerVisibleFlowSlot,
  clampSlot,
  slotModeOf,
  flowVisibleSlots,
  impositionLayout,
  slotCount,
  type ImpositionKind,
  type ImpositionLayout,
} from "./layout-imposer";

/** How a slot stands against an arrival. */
export type OpeningSlotClass = "empty" | "stack" | "split" | "wall";

/** One slot of the arrangement, as an opening card reads it. */
export interface OpeningSlot {
  slot: number;
  class: OpeningSlotClass;
  /** The panes standing in it, top to bottom when split; empty when empty. */
  members: readonly string[];
}

/** What the band shows in flow, as slot numbers. */
export interface OpeningBand {
  whole: readonly number[];
  touched: readonly number[];
}

/** The deck, read once, for choosing where a card opens. */
export interface OpeningDeck {
  kind: ImpositionKind;
  layout: ImpositionLayout;
  /** Every slot the kind defines, in slot order. */
  slots: readonly OpeningSlot[];
  /** In flow, the slots the band holds whole and the ones it only clips;
   *  `null` in fit, where every slot is on screen. */
  band: OpeningBand | null;
  /** Where an open with no origin is ranked from once no slot is empty: the
   *  arrangement's middle in fit, the middle of what the band shows in flow. */
  deckAnchor: number;
}

/** The two measurements the manager owns and the state cannot answer. */
export interface OpeningMeasurements {
  /** The slot run, in px, or `null` when the canvas has none measured. */
  run: number | null;
  /** The flow band's width, in px. */
  band: number;
}

/**
 * The deck as an opening card reads it, or `null` when nothing is imposed —
 * a free deck has no slots to choose among.
 */
export function readOpeningDeck(
  state: DeckState,
  { run, band }: OpeningMeasurements,
): OpeningDeck | null {
  const kind = state.imposition.kind;
  if (kind === undefined) return null;
  const deckSlots = new Map(
    deckSlotsOf(state, run).map((deckSlot) => [deckSlot.slot, deckSlot]),
  );
  // A pane still ARRIVING is not standing — its slot divides the run
  // without it, so `deckSlotsOf` leaves it out — but it holds its slot all
  // the same. A slot whose only card is one waiting to be revealed is not the
  // held-open place an empty slot is, and a second open must not read it so.
  const held = new Set<number>();
  for (const pane of state.panes) {
    if (pane.slot === undefined || state.arriving?.[pane.id] !== true) continue;
    held.add(clampSlot(kind, pane.slot));
  }
  const slots: OpeningSlot[] = [];
  for (let slot = 0; slot < slotCount(kind); slot++) {
    const deckSlot = deckSlots.get(slot);
    if (deckSlot === undefined || deckSlot.members.length === 0) {
      const cls: OpeningSlotClass = !held.has(slot)
        ? "empty"
        : slotModeOf(state.imposition, slot) === "split"
          ? "split"
          : "stack";
      slots.push({ slot, class: cls, members: [] });
      continue;
    }
    // An arriving pane is outside the slot, so no member is the one being
    // opened: any folded member at all makes the slot a wall.
    const cls: OpeningSlotClass =
      deckSlot.mode === "stack"
        ? "stack"
        : slotIsWall(state.panes, "", deckSlot.members)
          ? "wall"
          : "split";
    slots.push({ slot, class: cls, members: deckSlot.members });
  }

  const layout = impositionLayout(state.imposition);
  const strip = deckFlowStrip(state);
  if (strip === null) {
    return { kind, layout, slots, band: null, deckAnchor: centerSlot(kind) };
  }
  const input = { strip, band, offset: state.flowOffset ?? 0 };
  const visible = flowVisibleSlots(input);
  return {
    kind,
    layout,
    slots,
    band: {
      whole: visible?.whole ?? [],
      touched: visible?.touched ?? [],
    },
    deckAnchor: centerVisibleFlowSlot(input) ?? centerSlot(kind),
  };
}

/** Where an open is ranked from. */
export type OpeningAnchor =
  /** The card the gesture was made in, standing in `slot`. Its own slot is
   *  never a candidate: a card never covers the one that opened it. */
  | { kind: "origin"; slot: number }
  /** No card to open beside: the deck's own anchor, a candidate itself. */
  | { kind: "deck" };

/** The slot chosen, and what the arrival owes the slot it lands in. */
export interface OpeningChoice {
  slot: number;
  class: OpeningSlotClass;
  /** The slot's standing members, which a wall arrival folds. */
  members: readonly string[];
  /** The arrival lands in a wall, so the sitters fold in the same commit. */
  wall: boolean;
}

/**
 * The slot a fresh card opens into, ranked from `anchor` over `deck`.
 *
 * Candidates are every slot but a split or a wall. An empty one beats a
 * stacked one however far it lies. Among empty slots a deck-anchored open
 * takes the leftmost, and an origin-anchored open takes the first to the
 * origin's right, or the nearest to its left when none lies right. Among
 * stacked slots the nearest to the anchor wins, right before left. When no
 * candidate qualifies the splits are ranked by distance and then rightward,
 * with walls last, and the arrival takes the bottom of the winner ([D194]).
 *
 * A deck-anchored open in flow looks first among the slots the band shows
 * whole, then among those it touches, then across the whole arrangement: a
 * card from nowhere should open where the user can see it. An
 * origin-anchored open ranks over the whole arrangement, because the arrival
 * reveals itself and the origin is what the user is already looking at.
 *
 * `null` only for an arrangement with no slot but the origin's.
 */
export function chooseOpeningSlot(
  deck: OpeningDeck,
  anchor: OpeningAnchor,
): OpeningChoice | null {
  const from = anchor.kind === "origin" ? anchor.slot : deck.deckAnchor;
  const pool = deck.slots.filter(
    (s) => anchor.kind !== "origin" || s.slot !== anchor.slot,
  );
  const tiers: (readonly OpeningSlot[])[] = [];
  if (anchor.kind === "deck" && deck.band !== null) {
    const whole = new Set(deck.band.whole);
    const shown = new Set([...deck.band.whole, ...deck.band.touched]);
    tiers.push(pool.filter((s) => whole.has(s.slot)));
    tiers.push(pool.filter((s) => shown.has(s.slot)));
  }
  tiers.push(pool);

  // A candidate anywhere beats any split; an ordinary split anywhere beats any
  // wall. Within each, the band's tiers narrow before they widen.
  for (const admits of ADMISSION) {
    for (const tier of tiers) {
      const best = bestOf(tier.filter(admits), anchor, from);
      if (best !== undefined) return choiceOf(best);
    }
  }
  return null;
}

/** The three passes, in order: candidates, then splits, then walls. */
const ADMISSION: readonly ((slot: OpeningSlot) => boolean)[] = [
  (s) => s.class === "empty" || s.class === "stack",
  (s) => s.class === "split",
  (s) => s.class === "wall",
];

/** The best of `slots` ranked from `from`, or `undefined` when there are none. */
function bestOf(
  slots: readonly OpeningSlot[],
  anchor: OpeningAnchor,
  from: number,
): OpeningSlot | undefined {
  let best: OpeningSlot | undefined;
  for (const slot of slots) {
    if (best === undefined || outranks(slot, best, anchor, from)) best = slot;
  }
  return best;
}

/**
 * Whether `a` ranks ahead of `b`. Empty beats occupied. Between two empty
 * slots the deck takes the leftmost, and an origin takes the one to its right
 * before the one to its left, then the nearer. Between two occupied slots the
 * nearer wins, then the rightward.
 */
function outranks(
  a: OpeningSlot,
  b: OpeningSlot,
  anchor: OpeningAnchor,
  from: number,
): boolean {
  const aEmpty = a.class === "empty";
  if (aEmpty !== (b.class === "empty")) return aEmpty;
  const distance = Math.abs(a.slot - from) - Math.abs(b.slot - from);
  if (aEmpty) {
    if (anchor.kind === "deck") return a.slot < b.slot;
    const aRight = a.slot > from;
    if (aRight !== b.slot > from) return aRight;
    return distance < 0;
  }
  if (distance !== 0) return distance < 0;
  return a.slot > b.slot;
}

function choiceOf(slot: OpeningSlot): OpeningChoice {
  return {
    slot: slot.slot,
    class: slot.class,
    members: slot.members,
    wall: slot.class === "wall",
  };
}

// ---- A named place ----

/**
 * Where a gesture puts a new card, when the gesture names a place rather than
 * leaving it to the ranking: a file dropped on the canvas.
 *
 * `slot` is the slot the hand let go over, and `index` the position among the
 * slot's members when the drop asked for one (a gap of a split slot, or a half
 * of a slot holding one card); with no index the card joins the slot as an
 * ordinary arrival does. `point` is where the hand let go, in canvas layout px,
 * for a deck with no multi-slot arrangement, where a new card has no slot to
 * take and stands where it was dropped instead of on the cascade.
 */
export type CardPlace =
  | { kind: "slot"; slot: number; index?: number }
  | { kind: "point"; x: number; y: number };

/**
 * The opening a drop on `slot` makes, read as the ranking would read that
 * slot: what stands there, and whether it is a wall, whose sitters the
 * arrival folds in the same commit ([P06]). A drop names the slot, but what
 * the slot owes an arrival is the slot's, not the drop's.
 */
export function placedOpeningSlot(
  deck: OpeningDeck,
  slot: number,
): OpeningChoice {
  const placed = clampSlot(deck.kind, slot);
  const reading = deck.slots.find((s) => s.slot === placed) ?? {
    slot: placed,
    class: "empty" as const,
    members: [],
  };
  return choiceOf(reading);
}

/**
 * Where a card of `size` stands when it is dropped at `point`: its title bar
 * under the hand, centred on it, kept inside the room the rails leave and
 * inside the canvas. A card larger than that room stands at the room's
 * top-left edge.
 */
export function dropPointPosition(
  point: { x: number; y: number },
  size: { width: number; height: number },
  canvas: { width: number; height: number },
  insets: CascadeInsets,
): { x: number; y: number } {
  const left = insets.left;
  const right = Math.max(left, canvas.width - insets.right - size.width);
  const bottom = Math.max(0, canvas.height - size.height);
  const x = point.x - size.width / 2;
  const y = point.y - TITLE_BAR_HEIGHT_PX.content / 2;
  return {
    x: Math.round(Math.min(Math.max(x, left), right)),
    y: Math.round(Math.min(Math.max(y, 0), bottom)),
  };
}
