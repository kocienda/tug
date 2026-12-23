/**
 * deck-store-selectors.test.ts — unit tests for the pure predicates
 * in `deck-store-selectors.ts` ([A1]).
 *
 * These tests operate on hand-built `DeckState` fixtures rather than
 * spinning up a DeckManager, because the selector is pure by design.
 * Hook-level / subscription-level coverage lives next door in
 * `use-focus-destination.test.tsx`.
 */

import { afterEach, beforeEach, describe, test, expect } from "bun:test";
import type { CardState, DeckState, TugPaneState } from "../layout-tree";
import {
  bullseyeCommandPaneIdOf,
  bullseyePaneIdOf,
  bullseyeWidthsOf,
  slotBadgeFactsOf,
  deckSlotsOf,
  deckFlowStrip,
  equalizableSlotsOf,
  isFocusDestination,
  isUnboundMember,
  paneFoldedOf,
  cardArrivingOf,
  cardFoldedOf,
  placeMembers,
  railAllocationOf,
  railAskWith,
  railAsksWithout,
  railRoomFor,
  slotStackOf,
  sweptRailAsks,
} from "../deck-store-selectors";
import {
  allocatePlaceHeights,
  impositionGapPx,
  type PlaceMember,
} from "@/lib/layout-imposer";
import { registerCard, _resetForTest } from "../card-registry";
import { sheetReservationsWith } from "../deck-manager";


function makeCard(id: string, componentId = "probe"): CardState {
  return { id, componentId, title: id, closable: true };
}

function makePane(
  id: string,
  cardIds: string[],
  activeCardId: string,
): TugPaneState {
  return {
    id,
    position: { x: 0, y: 0 },
    size: { width: 400, height: 300 },
    cardIds,
    activeCardId,
    title: "",
    acceptsFamilies: ["standard"],
  };
}

function baseState(): DeckState {
  return {
    cards: [makeCard("card-a"), makeCard("card-b"), makeCard("card-c")],
    panes: [
      makePane("pane-1", ["card-a", "card-b"], "card-a"),
      makePane("pane-2", ["card-c"], "card-c"),
    ],
    activePaneId: "pane-1",
    imposition: { sidebars: { dashes: { side: "right" } } },
    hasFocus: true,
  };
}

describe("isFocusDestination", () => {
  test("returns true when all three conditions hold (active pane, active card, foreground)", () => {
    expect(isFocusDestination("card-a", baseState())).toBe(true);
  });

  test("returns false when the app is not foreground (hasFocus === false)", () => {
    const state: DeckState = { ...baseState(), hasFocus: false };
    expect(isFocusDestination("card-a", state)).toBe(false);
  });

  test("returns false when the card's pane is not the active pane", () => {
    // card-c lives in pane-2, but activePaneId === "pane-1".
    expect(isFocusDestination("card-c", baseState())).toBe(false);
  });

  test("returns false when the pane is active but the card is not the pane's active card", () => {
    // card-b lives in pane-1 (active) but pane-1.activeCardId === "card-a".
    expect(isFocusDestination("card-b", baseState())).toBe(false);
  });

  test("returns false for an unknown cardId", () => {
    expect(isFocusDestination("not-a-card", baseState())).toBe(false);
  });

  test("returns false when activePaneId is undefined", () => {
    const state: DeckState = { ...baseState(), activePaneId: undefined };
    expect(isFocusDestination("card-a", state)).toBe(false);
  });

  test("is pure — the same inputs produce the same output", () => {
    const s = baseState();
    const a = isFocusDestination("card-a", s);
    const b = isFocusDestination("card-a", s);
    expect(a).toBe(b);
    expect(a).toBe(true);
  });

  test("flipping the active pane shifts the focus destination", () => {
    const s1 = baseState();
    expect(isFocusDestination("card-a", s1)).toBe(true);
    expect(isFocusDestination("card-c", s1)).toBe(false);

    const s2: DeckState = { ...s1, activePaneId: "pane-2" };
    expect(isFocusDestination("card-a", s2)).toBe(false);
    expect(isFocusDestination("card-c", s2)).toBe(true);
  });

  test("flipping pane.activeCardId within the active pane shifts the destination", () => {
    const s1 = baseState();
    expect(isFocusDestination("card-a", s1)).toBe(true);
    expect(isFocusDestination("card-b", s1)).toBe(false);

    const s2: DeckState = {
      ...s1,
      panes: s1.panes.map((p) =>
        p.id === "pane-1" ? { ...p, activeCardId: "card-b" } : p,
      ),
    };
    expect(isFocusDestination("card-a", s2)).toBe(false);
    expect(isFocusDestination("card-b", s2)).toBe(true);
  });
});

describe("slotStackOf", () => {
  function slottedState(): DeckState {
    const s = baseState();
    return {
      ...s,
      cards: [...s.cards, makeCard("card-d")],
      panes: [
        { ...makePane("pane-1", ["card-a", "card-b"], "card-a"), slot: 0 },
        { ...makePane("pane-2", ["card-c"], "card-c"), slot: 2 },
        { ...makePane("pane-3", ["card-d"], "card-d"), slot: 0 },
        makePane("pane-free", ["card-a"], "card-a"),
      ],
    };
  }

  test("returns the panes of a slot in array order (last topmost)", () => {
    const stack = slotStackOf(slottedState(), 0);
    expect(stack.map((p) => p.id)).toEqual(["pane-1", "pane-3"]);
  });

  test("returns a single-element stack for a slot one pane holds alone", () => {
    expect(slotStackOf(slottedState(), 2).map((p) => p.id)).toEqual(["pane-2"]);
  });

  test("returns [] for an unoccupied slot", () => {
    expect(slotStackOf(slottedState(), 1)).toEqual([]);
  });

  test("returns [] for an undefined slot — a free pane stands in no stack", () => {
    expect(slotStackOf(slottedState(), undefined)).toEqual([]);
  });

  test("excludes panes holding other slots and panes holding none", () => {
    const stack = slotStackOf(slottedState(), 0);
    expect(stack.some((p) => p.id === "pane-2")).toBe(false);
    expect(stack.some((p) => p.id === "pane-free")).toBe(false);
  });
});

describe("cardArrivingOf", () => {
  test("no mark reads false for every card", () => {
    expect(cardArrivingOf(baseState(), "card-a")).toBe(false);
    expect(cardArrivingOf(baseState(), "card-c")).toBe(false);
  });

  test("a pane carrying the mark reads true for every tab it hosts, and its sibling reads false", () => {
    const s: DeckState = { ...baseState(), arriving: { "pane-1": true } };
    expect(cardArrivingOf(s, "card-a")).toBe(true);
    expect(cardArrivingOf(s, "card-b")).toBe(true);
    expect(cardArrivingOf(s, "card-c")).toBe(false);
  });

  test("a card in no pane reads false even under a mark", () => {
    const s: DeckState = { ...baseState(), arriving: { "pane-1": true } };
    expect(cardArrivingOf(s, "card-gone")).toBe(false);
  });
});

describe("paneFoldedOf / cardFoldedOf", () => {
  function foldedState(): DeckState {
    const s = baseState();
    return {
      ...s,
      panes: [
        { ...s.panes[0], folded: true },
        s.panes[1],
      ],
    };
  }

  test("an absent flag reads false", () => {
    expect(paneFoldedOf(baseState(), "pane-1")).toBe(false);
    expect(cardFoldedOf(baseState(), "card-a")).toBe(false);
  });

  test("a pane carrying the flag reads true", () => {
    expect(paneFoldedOf(foldedState(), "pane-1")).toBe(true);
  });

  test("a sibling pane without the flag still reads false", () => {
    expect(paneFoldedOf(foldedState(), "pane-2")).toBe(false);
  });

  test("a pane id naming no live pane reads false", () => {
    expect(paneFoldedOf(foldedState(), "pane-gone")).toBe(false);
  });

  test("every tab of a folded pane reads true — the flag is the box's", () => {
    expect(cardFoldedOf(foldedState(), "card-a")).toBe(true);
    expect(cardFoldedOf(foldedState(), "card-b")).toBe(true);
  });

  test("a card in an unfolded pane reads false", () => {
    expect(cardFoldedOf(foldedState(), "card-c")).toBe(false);
  });

  test("a card in no pane reads false", () => {
    expect(cardFoldedOf(foldedState(), "card-orphan")).toBe(false);
  });
});

describe("bullseyePaneIdOf", () => {
  function bullseyed(paneId: string): DeckState {
    return { ...baseState(), bullseyePaneId: paneId };
  }

  test("returns the id when the pane exists and hosts the first responder", () => {
    expect(bullseyePaneIdOf(bullseyed("pane-1"))).toBe("pane-1");
  });

  test("returns null when nothing is bullseyed", () => {
    expect(bullseyePaneIdOf(baseState())).toBeNull();
  });

  test("returns null when the pane was removed from the deck", () => {
    const state: DeckState = {
      ...bullseyed("pane-1"),
      cards: [makeCard("card-c")],
      panes: [makePane("pane-2", ["card-c"], "card-c")],
      activePaneId: "pane-2",
    };
    expect(bullseyePaneIdOf(state)).toBeNull();
  });

  test("returns null when activePaneId is undefined — the canvas-background deselect", () => {
    const state: DeckState = { ...bullseyed("pane-1"), activePaneId: undefined };
    expect(bullseyePaneIdOf(state)).toBeNull();
  });

  test("returns null when focus moved to another pane, leaving the raw id stale", () => {
    const state: DeckState = { ...bullseyed("pane-1"), activePaneId: "pane-2" };
    expect(bullseyePaneIdOf(state)).toBeNull();
    // The raw field is untouched — it is unreadable, not cleared.
    expect(state.bullseyePaneId).toBe("pane-1");
  });

  test("holds across a tab switch inside the bullseyed pane — the pane hosts the responder, not one card", () => {
    const state = bullseyed("pane-1");
    const switched: DeckState = {
      ...state,
      panes: state.panes.map((p) =>
        p.id === "pane-1" ? { ...p, activeCardId: "card-b" } : p,
      ),
    };
    expect(bullseyePaneIdOf(switched)).toBe("pane-1");
  });

  test("is pure — the same snapshot answers the same way twice", () => {
    const s = bullseyed("pane-1");
    expect(bullseyePaneIdOf(s)).toBe(bullseyePaneIdOf(s));
    expect(s.bullseyePaneId).toBe("pane-1");
  });

  describe("with a sidebar card on the deck", () => {
    beforeEach(() => {
      registerCard({
        componentId: "bullseye-rail",
        contentFactory: () => null,
        defaultMeta: { title: "Rail", closable: true },
        layoutRole: "sidebar",
      });
    });
    afterEach(() => _resetForTest());

    /** `pane-1` in the center, and a rail beside it, with `active` focused. */
    function withRail(active: string | undefined): DeckState {
      const base = bullseyed("pane-1");
      return {
        ...base,
        cards: [...base.cards, makeCard("card-r", "bullseye-rail")],
        panes: [...base.panes, makePane("pane-r", ["card-r"], "card-r")],
        activePaneId: active,
      };
    }

    test("focus in the sidebar card leaves the posture standing", () => {
      expect(bullseyePaneIdOf(withRail("pane-r"))).toBe("pane-1");
    });

    test("focus in another content card, or nowhere, still ends it", () => {
      expect(bullseyePaneIdOf(withRail("pane-2"))).toBeNull();
      expect(bullseyePaneIdOf(withRail(undefined))).toBeNull();
    });

    test("the command is about the card in the center from the sidebar, and the focused pane elsewhere", () => {
      expect(bullseyeCommandPaneIdOf(withRail("pane-r"))).toBe("pane-1");
      expect(bullseyeCommandPaneIdOf(withRail("pane-1"))).toBe("pane-1");
      expect(bullseyeCommandPaneIdOf(withRail("pane-2"))).toBe("pane-2");
      expect(bullseyeCommandPaneIdOf(withRail(undefined))).toBeNull();
      expect(
        bullseyeCommandPaneIdOf({ ...withRail("pane-r"), bullseyePaneId: undefined }),
      ).toBeNull();
    });
  });
});

/** The run these fixtures' slots divide. Any positive number does: the
 *  assertions below are about membership, order and where the seams fall, and
 *  a seam fraction is the same fraction of any run. */
const SLOT_RUN = 1000;

/** `deckSlotsOf` at that run — the one measurement these fixtures make. */
const slotsOf = (state: DeckState): ReturnType<typeof deckSlotsOf> =>
  deckSlotsOf(state, SLOT_RUN);

describe("deckSlotsOf", () => {
  /** A three-up deck whose slots hold the panes named, at the widths named. */
  function slottedState(
    slots: Record<string, { slot: number; width: number }>,
    imposition: Partial<DeckState["imposition"]> = {},
  ): DeckState {
    const ids = Object.keys(slots);
    return {
      cards: ids.map((id) => makeCard(`card-${id}`)),
      panes: ids.map((id) => ({
        ...makePane(id, [`card-${id}`], `card-${id}`),
        slot: slots[id].slot,
        size: { width: slots[id].width, height: 300 },
      })),
      imposition: {
        kind: "three-up",
        sidebars: { dashes: { side: "right" } },
        ...imposition,
      },
      hasFocus: true,
    };
  }

  test("a free deck has no slots", () => {
    // A slot is a place in an arrangement, and a deck with no imposition has
    // none — not even for the panes carrying a stale slot from a previous one.
    const state = slottedState({ "pane-a": { slot: 0, width: 800 } });
    expect(slotsOf({ ...state, imposition: { sidebars: {} } })).toEqual([]);
  });

  test("one slot per OCCUPIED slot, in slot order", () => {
    const deckSlots = slotsOf(
      slottedState({
        "pane-c": { slot: 2, width: 800 },
        "pane-a": { slot: 0, width: 800 },
      }),
    );
    expect(deckSlots.map((c) => c.slot)).toEqual([0, 2]);
    // Slot 1 is empty, and an empty place has nothing to arrange.
    expect(deckSlots.every((c) => c.members.length === 1)).toBe(true);
  });

  test("a stacked slot has no seams", () => {
    // A stack has no gaps to place: every member draws the same rect and
    // z-order decides which you see.
    const deckSlots = slotsOf(
      slottedState({
        "pane-a": { slot: 0, width: 800 },
        "pane-b": { slot: 0, width: 800 },
      }),
    );
    expect(deckSlots[0].mode).toBe("stack");
    expect(deckSlots[0].seams).toEqual([]);
    expect(deckSlots[0].members.length).toBe(2);
  });

  test("a split slot's seam sits where the ladder put its members", () => {
    const deckSlots = slotsOf(
      slottedState(
        {
          "pane-a": { slot: 0, width: 800 },
          "pane-b": { slot: 0, width: 800 },
        },
        {
          slots: {
            0: {
              mode: "split",
              order: ["pane-a", "pane-b"],
              shares: { "pane-a": 3, "pane-b": 1 },
            },
          },
        },
      ),
    );
    expect(deckSlots[0].members).toEqual(["pane-a", "pane-b"]);
    // A share divides the RUN less its gaps ([P04]): the 1000px run less one
    // gap, of which the upper member takes three quarters — well clear of
    // the 180 floor. The gap's centre is half a gap past its bottom edge, and
    // the fraction the seam property carries is that centre over the run.
    const upper = (1000 - impositionGapPx()) * 0.75;
    expect(deckSlots[0].seams).toHaveLength(1);
    expect(deckSlots[0].seams[0]).toBeCloseTo((upper + impositionGapPx() / 2) / 1000, 9);
  });

  test("the fallback order is NOT the panes array's order", () => {
    // The panes array is z-order and `activateCard` rewrites it. Taking it
    // here would make two unarranged members of a split slot trade places
    // when the user clicked the lower one. The same state with the array
    // reversed must read the same slot.
    const state = slottedState(
      {
        "pane-b": { slot: 0, width: 800 },
        "pane-a": { slot: 0, width: 800 },
      },
      { slots: { 0: { mode: "split" } } },
    );
    const raised: DeckState = { ...state, panes: [...state.panes].reverse() };
    expect(slotsOf(state)[0].members).toEqual(
      slotsOf(raised)[0].members,
    );
  });

  test("a stored order governs, and residue leaves no hole", () => {
    const deckSlots = slotsOf(
      slottedState(
        {
          "pane-a": { slot: 0, width: 800 },
          "pane-b": { slot: 0, width: 800 },
        },
        {
          slots: {
            0: { mode: "split", order: ["closed-long-ago", "pane-b", "pane-a"] },
          },
        },
      ),
    );
    expect(deckSlots[0].members).toEqual(["pane-b", "pane-a"]);
    // Two members, one seam — the gone pane contributes no gap.
    expect(deckSlots[0].seams.length).toBe(1);
  });

  test("a slot past the kind's last one pulls in, and shares the slot there", () => {
    // `clampSlot` is what places the pane, so the slot has to be keyed by
    // the same clamped number or a pulled-in pane would arrange under a slot
    // it does not stand in.
    const deckSlots = slotsOf(
      slottedState({
        "pane-a": { slot: 2, width: 800 },
        "pane-b": { slot: 9, width: 800 },
      }),
    );
    expect(deckSlots.map((c) => c.slot)).toEqual([2]);
    expect(deckSlots[0].members.length).toBe(2);
  });
});

describe("equalizableSlotsOf", () => {
  function deck(
    slots: Record<string, number>,
    arrangements: DeckState["imposition"]["slots"],
  ): DeckState {
    const ids = Object.keys(slots);
    return {
      cards: ids.map((id) => makeCard(`card-${id}`)),
      panes: ids.map((id) => ({
        ...makePane(id, [`card-${id}`], `card-${id}`),
        slot: slots[id],
      })),
      imposition: {
        kind: "three-up",
        sidebars: { dashes: { side: "right" } },
        slots: arrangements,
      },
      hasFocus: true,
    };
  }

  test("only split slots with two or more members have a division to write", () => {
    const state = deck(
      // Slot 0: split, two deep. Slot 1: split, one deep. Slot 2: stacked,
      // two deep.
      { a: 0, b: 0, c: 1, d: 2, e: 2 },
      { 0: { mode: "split" }, 1: { mode: "split" } },
    );
    expect(equalizableSlotsOf(state)).toEqual([0]);
  });

  test("every qualifying slot, ascending", () => {
    const state = deck(
      { a: 2, b: 2, c: 0, d: 0 },
      { 0: { mode: "split" }, 2: { mode: "split" } },
    );
    expect(equalizableSlotsOf(state)).toEqual([0, 2]);
  });

  test("a free deck has none", () => {
    const state = deck({ a: 0, b: 0 }, { 0: { mode: "split" } });
    expect(
      equalizableSlotsOf({ ...state, imposition: { sidebars: {} } }),
    ).toEqual([]);
  });
});

describe("a split slot in flow", () => {
  test("contributes ONE extent to the strip: its widest member", () => {
    // [P11]: panes sharing a slot share its place in the strip. A split slot
    // is still one slot, so it takes the width of the widest frame in it —
    // summing the members would open a gap the deck has nothing to put in.
    const state: DeckState = {
      cards: [makeCard("card-a"), makeCard("card-b"), makeCard("card-c")],
      panes: [
        { ...makePane("pane-a", ["card-a"], "card-a"), slot: 0, size: { width: 500, height: 300 } },
        { ...makePane("pane-b", ["card-b"], "card-b"), slot: 0, size: { width: 900, height: 300 } },
        { ...makePane("pane-c", ["card-c"], "card-c"), slot: 1, size: { width: 400, height: 300 } },
      ],
      imposition: {
        kind: "three-up",
        layout: "flow",
        sidebars: { dashes: { side: "right" } },
        slots: { 0: { mode: "split", order: ["pane-a", "pane-b"] } },
      },
      hasFocus: true,
    };
    const strip = deckFlowStrip(state);
    expect(strip?.positions.get(0)).toBe(0);
    // 900 (the widest member) + one gap, not 500 + 900 + gaps.
    expect(strip?.positions.get(1)).toBe(900 + impositionGapPx());
    // And slot 2, which nothing stands in, holds a card's width open behind
    // them: slot 1's place + 400 + a gap. The strip is the arrangement, not
    // the run.
    const slot2 = 900 + impositionGapPx() + 400 + impositionGapPx();
    expect(strip?.positions.get(2)).toBe(slot2);
    // The reserved extent is the widest card standing in the chain — 900, the
    // split slot's wider member — not the deck's content preset: a place among
    // cards should look like the cards it is among.
    expect(strip?.extents.get(2)).toBe(900);
    expect(strip?.width).toBe(slot2 + 900);
  });

  test("a card assigned past an empty slot stands where its number says", () => {
    // The whole of what the hold-open rule is for. Slot 1 is empty; the card
    // in slot 2 must stand at slot 2's place, not slide up into slot 1's.
    // Before this, the strip drew `1|3` and a chord naming slot 3 moved the
    // card nowhere the eye could follow, because its place was already the
    // second position in the run.
    const state: DeckState = {
      cards: [makeCard("card-a"), makeCard("card-b")],
      panes: [
        { ...makePane("pane-a", ["card-a"], "card-a"), slot: 0, size: { width: 600, height: 300 } },
        { ...makePane("pane-b", ["card-b"], "card-b"), slot: 2, size: { width: 600, height: 300 } },
      ],
      imposition: {
        kind: "three-up",
        layout: "flow",
        sidebars: { dashes: { side: "right" } },
      },
      hasFocus: true,
    };
    const strip = deckFlowStrip(state);
    // Both cards are 600 wide, so the held-open slot 1 reserves 600 too.
    expect([...(strip?.positions.keys() ?? [])].sort()).toEqual([0, 1, 2]);
    expect(strip?.positions.get(1)).toBe(600 + impositionGapPx());
    expect(strip?.positions.get(2)).toBe(2 * (600 + impositionGapPx()));
  });
});

describe("slotBadgeFactsOf", () => {
  /** A three-up deck: `slots` maps pane id → slot, one card per pane, with the
   *  slot arrangement handed in whole. */
  function state(
    slots: Record<string, number>,
    arrangements: DeckState["imposition"]["slots"] = undefined,
  ): DeckState {
    const ids = Object.keys(slots);
    return {
      cards: ids.map((id) => makeCard(`card-${id}`)),
      panes: ids.map((id) => ({
        ...makePane(id, [`card-${id}`], `card-${id}`),
        slot: slots[id],
      })),
      imposition: {
        kind: "three-up",
        sidebars: { dashes: { side: "right" } },
        ...(arrangements === undefined ? {} : { slots: arrangements }),
      },
      hasFocus: true,
    };
  }

  test("a place one card deep is still a place, and it reads 1", () => {
    // The pane's own cluster has said so since its badge became
    // unconditional; a rail row that answered null for the same card said the
    // opposite about it.
    expect(
      slotBadgeFactsOf(state({ "pane-a": 0, "pane-b": 1 }), "card-pane-a"),
    ).toEqual({ kind: "stack", count: 1, index: 0 });
  });

  test("a stacked slot says how many cards share it", () => {
    expect(
      slotBadgeFactsOf(
        state({ "pane-a": 0, "pane-b": 0, "pane-c": 0 }),
        "card-pane-b",
      ),
    ).toEqual({ kind: "stack", count: 3, index: 1 });
  });

  test("each member of a stack says its own depth, front first", () => {
    // Later in the panes array is higher in the stack, so the LAST pane
    // holding the slot is the one you can see. Every member answered 0 once,
    // which meant a list of them drew the same badge three times and would
    // not say the one thing a reader of a list wants: which is in front.
    const deck = state({ "pane-a": 0, "pane-b": 0, "pane-c": 0 });
    expect(
      ["a", "b", "c"].map((id) => slotBadgeFactsOf(deck, `card-pane-${id}`)?.index),
    ).toEqual([2, 1, 0]);
  });

  test("a split standing one card deep is a split, and reads A", () => {
    // The badge names the arrangement the slot is SET to, not what the
    // geometry is drawing. Splitting a slot that holds one card is a legal
    // act that commits `mode: "split"`, and the lone member goes on taking
    // the undivided run — so a badge gated on a second member reported the
    // user's Split as having done nothing, and only produced the letter when
    // a neighbour arrived. Membership churn reaches the same state from the
    // other side: a split slot that LOST a member is still split, waiting for
    // one to come back, and says so.
    const deck = state({ "pane-a": 0, "pane-b": 1 }, { 0: { mode: "split" } });
    expect(slotBadgeFactsOf(deck, "card-pane-a")).toEqual({
      kind: "split",
      count: 1,
      index: 0,
    });
    // And the slot next to it, set to nothing, is the control: one card deep
    // in a stacked place still reads `1`.
    expect(slotBadgeFactsOf(deck, "card-pane-b")).toEqual({
      kind: "stack",
      count: 1,
      index: 0,
    });
  });

  test("a split slot says which band, top to bottom", () => {
    const deck = state({ "pane-a": 0, "pane-b": 0 }, { 0: { mode: "split" } });
    // The fallback member order is the panes sorted by id, so pane-a is the
    // topmost band and pane-b the one below it.
    expect(slotBadgeFactsOf(deck, "card-pane-a")).toEqual({
      kind: "split",
      count: 2,
      index: 0,
    });
    expect(slotBadgeFactsOf(deck, "card-pane-b")).toEqual({
      kind: "split",
      count: 2,
      index: 1,
    });
  });

  test("a split of three reads its stored order, not the pane array", () => {
    const deck = state(
      { "pane-a": 0, "pane-b": 0, "pane-c": 0 },
      { 0: { mode: "split", order: ["pane-c", "pane-a", "pane-b"] } },
    );
    expect(slotBadgeFactsOf(deck, "card-pane-c")?.index).toBe(0);
    expect(slotBadgeFactsOf(deck, "card-pane-a")?.index).toBe(1);
    expect(slotBadgeFactsOf(deck, "card-pane-b")?.index).toBe(2);
  });

  test("no imposition, no place", () => {
    const deck = state({ "pane-a": 0, "pane-b": 0 });
    expect(
      slotBadgeFactsOf(
        { ...deck, imposition: { sidebars: {} } },
        "card-pane-a",
      ),
    ).toBeNull();
  });

  test("a card with no host pane answers nothing", () => {
    expect(
      slotBadgeFactsOf(state({ "pane-a": 0, "pane-b": 0 }), "card-nowhere"),
    ).toBeNull();
  });
});

// ---------------------------------------------------------------------------
// placeMembers and the wall ([P05])
// ---------------------------------------------------------------------------

describe("placeMembers reads the folded flag", () => {
  const TIER = 173;
  const OPEN = 600;

  /** A card type shaped like the Session card: a tall open floor, a pinned
   *  folded tier. */
  function registerFoldable(): void {
    _resetForTest();
    registerCard({
      componentId: "foldable",
      contentFactory: () => null,
      defaultMeta: { title: "Foldable", closable: true },
      sizePolicy: {
        min: { width: 400, height: OPEN },
        preferred: { width: 600, height: 900 },
      },
      foldedSizePolicy: {
        min: { width: 400, height: TIER },
        max: { width: Number.POSITIVE_INFINITY, height: TIER },
        preferred: { width: 600, height: TIER },
      },
    });
  }

  /** Two panes in one slot, the first optionally folded. */
  function wallState(foldFirst: boolean): DeckState {
    const pane = (id: string, cardId: string, folded: boolean) => ({
      ...makePane(id, [cardId], cardId),
      slot: 0,
      ...(folded ? { folded: true as const } : {}),
    });
    return {
      cards: [makeCard("card-a", "foldable"), makeCard("card-b", "foldable")],
      panes: [
        pane("pane-a", "card-a", foldFirst),
        pane("pane-b", "card-b", false),
      ],
      activePaneId: "pane-a",
      imposition: { sidebars: {} },
      hasFocus: true,
    };
  }

  test("a folded slot member is a share of zero, pinned at its tier", () => {
    registerFoldable();
    const members = placeMembers(
      wallState(true),
      "slot",
      ["pane-a", "pane-b"],
      { "pane-a": 3, "pane-b": 1 },
    );
    expect(members[0].floor).toBe(TIER);
    expect(members[0].ceiling).toBe(TIER);
    // Zero WHATEVER the stored shares say — a folded card asks for no share.
    expect(members[0].weight).toBe(0);
  });

  test("an open member beside it keeps its own floor and its stored share", () => {
    registerFoldable();
    const members = placeMembers(
      wallState(true),
      "slot",
      ["pane-a", "pane-b"],
      { "pane-a": 3, "pane-b": 1 },
    );
    expect(members[1].floor).toBe(OPEN);
    expect(members[1].ceiling).toBeUndefined();
    expect(members[1].weight).toBe(1);
  });

  test("the stored share comes back the moment the card is open again", () => {
    // The share is DERIVED from the flag on every allocation ([P05]), never
    // rewritten, so a fold and a show is not a gesture that costs the user
    // the division they made with the seams.
    registerFoldable();
    const members = placeMembers(
      wallState(false),
      "slot",
      ["pane-a", "pane-b"],
      { "pane-a": 3, "pane-b": 1 },
    );
    expect(members[0].floor).toBe(OPEN);
    expect(members[0].ceiling).toBeUndefined();
    expect(members[0].weight).toBe(3);
  });
});

// ---------------------------------------------------------------------------
// placeMembers and a sheet's reservation ([B01], [B07], [B08])
// ---------------------------------------------------------------------------

describe("placeMembers reads a reservation as the member's want", () => {
  const FLOOR = 200;
  const RESERVED = 420;

  function registerPlain(): void {
    _resetForTest();
    registerCard({
      componentId: "plain",
      contentFactory: () => null,
      defaultMeta: { title: "Plain", closable: true },
      sizePolicy: {
        min: { width: 400, height: FLOOR },
        preferred: { width: 600, height: 900 },
      },
    });
  }

  /** Two panes in one slot, with whatever reservations are standing. */
  function splitState(
    sheetReservations?: Readonly<Record<string, number>>,
    folded = false,
  ): DeckState {
    const pane = (id: string, cardId: string, fold: boolean) => ({
      ...makePane(id, [cardId], cardId),
      slot: 0,
      ...(fold ? { folded: true as const } : {}),
    });
    return {
      cards: [makeCard("card-a", "plain"), makeCard("card-b", "plain")],
      panes: [
        pane("pane-a", "card-a", folded),
        pane("pane-b", "card-b", false),
      ],
      activePaneId: "pane-a",
      imposition: { sidebars: {} },
      hasFocus: true,
      ...(sheetReservations !== undefined ? { sheetReservations } : {}),
    };
  }

  function slotMembers(
    state: DeckState,
    shares?: Record<string, number>,
  ): PlaceMember[] {
    return placeMembers(state, "slot", ["pane-a", "pane-b"], shares);
  }

  test("a reserving member wants the reservation, over its stack policy's floor", () => {
    // The claim is a SOFT floor ([B07], [B08]): the height the card asks for
    // when the run has room. Its hard floor stays its stack policy's, so a
    // slot too short to pay the claim gives it less rather than overflowing.
    registerPlain();
    const members = slotMembers(splitState({ "pane-b": RESERVED }));
    expect(members[1].want).toBe(RESERVED);
    expect(members[1].floor).toBe(FLOOR);
    // Only the member that claimed. Its neighbour is untouched.
    expect(members[0].floor).toBe(FLOOR);
    expect(members[0].want).toBeUndefined();
  });

  test("a claim under the floor asks for nothing the floor does not hold", () => {
    registerPlain();
    const members = slotMembers(splitState({ "pane-b": FLOOR - 50 }));
    expect(members[1].floor).toBe(FLOOR);
    expect(members[1].want).toBeUndefined();
  });

  test("a FOLDED member reads no reservation — it pins at its tier", () => {
    // A folded card asks for no share of the run, so a claim on one would be a
    // contradiction rather than a case, and the branch is left alone.
    _resetForTest();
    registerCard({
      componentId: "plain",
      contentFactory: () => null,
      defaultMeta: { title: "Plain", closable: true },
      sizePolicy: {
        min: { width: 400, height: FLOOR },
        preferred: { width: 600, height: 900 },
      },
      foldedSizePolicy: {
        min: { width: 400, height: 173 },
        max: { width: Number.POSITIVE_INFINITY, height: 173 },
        preferred: { width: 600, height: 173 },
      },
    });
    const members = slotMembers(splitState({ "pane-a": RESERVED }, true));
    expect(members[0].floor).toBe(173);
    expect(members[0].ceiling).toBe(173);
  });

  test("a rail member is named by componentId, and claims under that name", () => {
    // The one thing the two places differ by: a sidebar card is a singleton,
    // so the reservation the sheet publishes is keyed the way `placeMembers`
    // looks it up, and nothing translates in between.
    _resetForTest();
    registerCard({
      componentId: "railcard",
      contentFactory: () => null,
      defaultMeta: { title: "Rail", closable: true },
      sizePolicy: {
        min: { width: 300, height: FLOOR },
        preferred: { width: 400, height: 900 },
      },
    });
    const state: DeckState = {
      cards: [makeCard("card-r", "railcard")],
      panes: [makePane("pane-r", ["card-r"], "card-r")],
      imposition: { sidebars: { railcard: { side: "right" } } },
      hasFocus: true,
      sheetReservations: { railcard: RESERVED },
    };
    const members = placeMembers(state, "rail", ["railcard"], undefined);
    expect(members[0].want).toBe(RESERVED);
  });
});

// ---------------------------------------------------------------------------
// placeMembers and an unbound card's declared height ([B01])
// ---------------------------------------------------------------------------

describe("placeMembers reads an unbound card's declared height as one more floor", () => {
  const FLOOR = 600;
  const TIER = 144;
  /** Above the stack floor, so it is the term that binds. */
  const DECLARED = 700;
  /** Below it, so the floor is. This is the number the constant started at,
   *  and the case that made a ceiling out of it indefensible. */
  const DECLARED_UNDER_FLOOR = 430;

  /** A card type shaped like the Session card: a tall open floor, a pinned
   *  folded tier. The declaration is deck state rather than policy, so nothing
   *  about the registration declares it here. */
  function registerPinnable(): void {
    _resetForTest();
    registerCard({
      componentId: "pinnable",
      contentFactory: () => null,
      defaultMeta: { title: "Pinnable", closable: true },
      sizePolicy: {
        min: { width: 400, height: FLOOR },
        preferred: { width: 600, height: 1200 },
      },
      foldedSizePolicy: {
        min: { width: 400, height: TIER },
        max: { width: Number.POSITIVE_INFINITY, height: TIER },
        preferred: { width: 600, height: TIER },
      },
    });
  }

  /** Two panes in one slot, with whatever pins are standing and whatever
   *  cards `pane-a` is holding. */
  function splitState(
    openingBids?: Readonly<Record<string, number>>,
    opts: { folded?: boolean; twoCardsInA?: boolean } = {},
  ): DeckState {
    const aCards = opts.twoCardsInA ? ["card-a", "card-c"] : ["card-a"];
    return {
      cards: [
        makeCard("card-a", "pinnable"),
        makeCard("card-b", "pinnable"),
        makeCard("card-c", "pinnable"),
      ],
      panes: [
        {
          ...makePane("pane-a", aCards, "card-a"),
          slot: 0,
          ...(opts.folded === true ? { folded: true as const } : {}),
        },
        { ...makePane("pane-b", ["card-b"], "card-b"), slot: 0 },
      ],
      activePaneId: "pane-a",
      imposition: { sidebars: {} },
      hasFocus: true,
      ...(openingBids !== undefined ? { openingBids } : {}),
    };
  }

  const slotMembers = (state: DeckState): PlaceMember[] =>
    placeMembers(state, "slot", ["pane-a", "pane-b"], {
      "pane-a": 3,
      "pane-b": 1,
    });

  test("the declared height is the member's want, with NO ceiling and its weight kept", () => {
    registerPinnable();
    const members = slotMembers(splitState({ "pane-a": DECLARED }));
    expect(members[0].want).toBe(DECLARED);
    expect(members[0].floor).toBe(FLOOR);
    // The whole of what changed: no ceiling, so a slot with room to spare
    // can give it to this member instead of leaving a band beneath.
    expect(members[0].ceiling).toBeUndefined();
    // And the weight the stored shares say, rather than the zero a band takes.
    expect(members[0].weight).toBe(3);
    // Only the member that declared. Its neighbour is untouched.
    expect(members[1].floor).toBe(FLOOR);
    expect(members[1].ceiling).toBeUndefined();
    expect(members[1].weight).toBe(1);
  });

  test("a declaration BELOW the card's own stack floor loses to the floor", () => {
    // The declaration is one contributor to a `Math.max`, so the largest thing
    // standing on the member wins and a small declaration says nothing. It was
    // 444 when it was written and the Session floor was 600, so this was the
    // case all along — read as a ceiling it made the card SMALLER than its own
    // floor, which is the one thing no member's height may do.
    registerPinnable();
    const members = slotMembers(
      splitState({ "pane-a": DECLARED_UNDER_FLOOR }),
    );
    expect(DECLARED_UNDER_FLOOR).toBeLessThan(FLOOR);
    expect(members[0].floor).toBe(FLOOR);
    expect(members[0].ceiling).toBeUndefined();
    expect(members[0].weight).toBe(3);
  });

  test("a declaration and a sheet reservation are both wants, and the larger wins", () => {
    // [B01] in one assertion: both contributors go into the same `max`, so
    // neither is read ahead of the other.
    registerPinnable();
    const under = slotMembers({
      ...splitState({ "pane-a": DECLARED }),
      sheetReservations: { "pane-a": DECLARED - 50 },
    });
    expect(under[0].want).toBe(DECLARED);
    const over = slotMembers({
      ...splitState({ "pane-a": DECLARED }),
      sheetReservations: { "pane-a": DECLARED + 50 },
    });
    expect(over[0].want).toBe(DECLARED + 50);
    expect(over[0].ceiling).toBeUndefined();
  });

  test("a FOLDED member with a declaration still reads as folded", () => {
    // Folding is the stronger statement: the card is not showing the sheet the
    // declaration was written for, so its tier wins and the branch order says
    // so. This is the ONE member that still reads floor = ceiling ([P05]).
    registerPinnable();
    const members = slotMembers(
      splitState({ "pane-a": DECLARED }, { folded: true }),
    );
    expect(members[0].floor).toBe(TIER);
    expect(members[0].ceiling).toBe(TIER);
    expect(members[0].weight).toBe(0);
  });

  test("a pane holding TWO cards ignores the declaration", () => {
    // The guard: the height is declared for a card standing alone, and a pane
    // that has gained a second card is a box that has to fit them both.
    registerPinnable();
    const members = slotMembers(
      splitState({ "pane-a": DECLARED }, { twoCardsInA: true }),
    );
    expect(members[0].floor).toBe(FLOOR);
    expect(members[0].ceiling).toBeUndefined();
    expect(members[0].weight).toBe(3);
  });

  test("a RAIL member ignores a declaration standing under its name", () => {
    // Slot-only, like the folded branch above it: the declaration is written
    // by `addCard`, which opens panes into slots rather than onto rails.
    _resetForTest();
    registerCard({
      componentId: "railcard",
      contentFactory: () => null,
      defaultMeta: { title: "Rail", closable: true },
      sizePolicy: {
        min: { width: 300, height: FLOOR },
        preferred: { width: 400, height: 900 },
      },
    });
    const state: DeckState = {
      cards: [makeCard("card-r", "railcard")],
      panes: [makePane("pane-r", ["card-r"], "card-r")],
      imposition: { sidebars: { railcard: { side: "right" } } },
      hasFocus: true,
      openingBids: { railcard: DECLARED },
    };
    const members = placeMembers(state, "rail", ["railcard"], undefined);
    expect(members[0].floor).toBe(FLOOR);
    expect(members[0].ceiling).toBeUndefined();
  });

  test("no declaration at all is the term not contributed", () => {
    registerPinnable();
    const members = slotMembers(splitState(undefined));
    expect(members[0].floor).toBe(FLOOR);
    expect(members[0].ceiling).toBeUndefined();
    expect(members[0].weight).toBe(3);
  });
});

describe("a reserving member's place divides around the claim", () => {
  // The composition this step exists for: `placeMembers` derives the floor and
  // `allocatePlaceHeights` honours it before it divides anything ([F07]), so
  // the claimant takes exactly what it asked for and the neighbour keeps the
  // rest. That is the whole of what separates this from the shape recorded
  // under the brief's non-goals, where the host took the entire run.
  const FLOOR = 200;
  const RESERVED = 420;
  const RUN = 1000;
  const SEAM = 8;

  function registerPlain(): void {
    _resetForTest();
    registerCard({
      componentId: "plain",
      contentFactory: () => null,
      defaultMeta: { title: "Plain", closable: true },
      sizePolicy: {
        min: { width: 400, height: FLOOR },
        preferred: { width: 600, height: 900 },
      },
    });
  }

  function splitState(
    sheetReservations?: Readonly<Record<string, number>>,
  ): DeckState {
    const pane = (id: string, cardId: string) => ({
      ...makePane(id, [cardId], cardId),
      slot: 0,
    });
    return {
      cards: [makeCard("card-a", "plain"), makeCard("card-b", "plain")],
      panes: [pane("pane-a", "card-a"), pane("pane-b", "card-b")],
      activePaneId: "pane-a",
      imposition: { sidebars: {} },
      hasFocus: true,
      ...(sheetReservations !== undefined ? { sheetReservations } : {}),
    };
  }

  function heightsOf(
    state: DeckState,
    shares?: Record<string, number>,
  ): readonly number[] {
    return allocatePlaceHeights(
      placeMembers(state, "slot", ["pane-a", "pane-b"], shares),
      RUN,
      SEAM,
    ).heights;
  }

  test("the claimant stands at its reservation and the neighbour keeps the REST", () => {
    registerPlain();
    // The reported picture: the lower member's share of the run leaves it a
    // band too short for the picker, which is what the claim is for.
    const heights = heightsOf(splitState({ "pane-b": RESERVED }), {
      "pane-a": 3,
      "pane-b": 1,
    });
    expect(heights[1]).toBe(RESERVED);
    // Not its floor: everything the picker did not need is still the
    // neighbour's, which is the "only as much room as the sheet needs"
    // reading expressed in arithmetic that already existed.
    expect(heights[0]).toBe(RUN - SEAM - RESERVED);
    expect(heights[0]).toBeGreaterThan(FLOOR);
  });

  test("a member whose stored share already exceeds the claim does not move", () => {
    // [B07]: the reservation is a floor, not a target. A card that was already
    // big enough stays exactly where the hand's own division put it.
    registerPlain();
    const shares = { "pane-a": 1, "pane-b": 3 };
    const before = heightsOf(splitState(), shares);
    expect(before[1]).toBeGreaterThan(RESERVED);
    expect(heightsOf(splitState({ "pane-b": RESERVED }), shares)).toEqual(
      before,
    );
  });

  test("two claims that do not fit the run share what is left, and the place stays divided", () => {
    // A claim is a want, not a floor ([B07], [B08]): the run pays every hard
    // floor and the seam first, and the claims share what is left in
    // proportion to what each is short. This reverses the earlier reading, in
    // which a claim reached the strip by the floor door: a slot too short
    // for the picker it holds overflowed with the card's bottom off the
    // canvas, where the picker can lay itself out for less.
    registerPlain();
    const allocation = allocatePlaceHeights(
      placeMembers(
        splitState({ "pane-a": 700, "pane-b": 700 }),
        "slot",
        ["pane-a", "pane-b"],
        { "pane-a": 1, "pane-b": 1 },
      ),
      RUN,
      SEAM,
    );
    expect(allocation.standing).toBe("shared");
    // Equal shortfalls, equal shares of the room: the run less the seam,
    // halved.
    expect(allocation.heights[0]).toBeCloseTo((RUN - SEAM) / 2, 6);
    expect(allocation.heights[1]).toBeCloseTo((RUN - SEAM) / 2, 6);
  });

  test("one claim the run cannot pay stands at everything the neighbour's floor leaves", () => {
    // The short split row: the neighbour holds its hard floor, and the
    // claimant takes the rest of the run rather than pushing the slot into
    // a strip.
    registerPlain();
    const allocation = allocatePlaceHeights(
      placeMembers(
        splitState({ "pane-b": RUN }),
        "slot",
        ["pane-a", "pane-b"],
        { "pane-a": 3, "pane-b": 1 },
      ),
      RUN,
      SEAM,
    );
    expect(allocation.standing).toBe("shared");
    expect(allocation.heights[0]).toBeCloseTo(FLOOR, 6);
    expect(allocation.heights[1]).toBeCloseTo(RUN - SEAM - FLOOR, 6);
  });

  test("hard floors that overflow still make a strip, and the claim adds nothing to it", () => {
    registerPlain();
    const allocation = allocatePlaceHeights(
      placeMembers(
        splitState({ "pane-b": RESERVED }),
        "slot",
        ["pane-a", "pane-b"],
        { "pane-a": 1, "pane-b": 1 },
      ),
      FLOOR * 2,
      SEAM,
    );
    expect(allocation.standing).toBe("overflow");
    expect(allocation.heights).toEqual([FLOOR, FLOOR]);
  });
});

describe("a raised shade's claim is its member's want", () => {
  // A shade on a card in a split slot asks for the member height that holds
  // it whole. The slot pays that from the neighbours down to their floors and
  // no further, the larger of a sheet's claim and a shade's binds, and the
  // claim dropping gives the neighbour back exactly the stored division.
  const FLOOR = 300;
  const RUN = 1000;
  const SEAM = 8;
  const SHARES = { "pane-a": 1, "pane-b": 3 };

  function registerPlain(): void {
    _resetForTest();
    registerCard({
      componentId: "plain",
      contentFactory: () => null,
      defaultMeta: { title: "Plain", closable: true },
      sizePolicy: {
        min: { width: 400, height: FLOOR },
        preferred: { width: 600, height: 900 },
      },
    });
  }

  function splitState(
    claims: Pick<DeckState, "sheetReservations" | "shadeReservations"> = {},
  ): DeckState {
    const pane = (id: string, cardId: string) => ({
      ...makePane(id, [cardId], cardId),
      slot: 0,
    });
    return {
      cards: [makeCard("card-a", "plain"), makeCard("card-b", "plain")],
      panes: [pane("pane-a", "card-a"), pane("pane-b", "card-b")],
      activePaneId: "pane-a",
      imposition: { sidebars: {} },
      hasFocus: true,
      ...claims,
    };
  }

  function heightsOf(state: DeckState): readonly number[] {
    return allocatePlaceHeights(
      placeMembers(state, "slot", ["pane-a", "pane-b"], SHARES),
      RUN,
      SEAM,
    ).heights;
  }

  test("the shaded member stands at its claim and the neighbour keeps the rest", () => {
    registerPlain();
    const before = heightsOf(splitState());
    expect(before[0]).toBeLessThan(500);
    const heights = heightsOf(splitState({ shadeReservations: { "pane-a": 500 } }));
    expect(heights[0]).toBe(500);
    expect(heights[1]).toBe(RUN - SEAM - 500);
  });

  test("a claim past the room takes the neighbour to its floor and no further", () => {
    registerPlain();
    const allocation = allocatePlaceHeights(
      placeMembers(
        splitState({ shadeReservations: { "pane-a": RUN } }),
        "slot",
        ["pane-a", "pane-b"],
        SHARES,
      ),
      RUN,
      SEAM,
    );
    // The slot does not overflow and the neighbour is not folded: it gives
    // way down to its floor, and the shade scrolls in what the card got.
    expect(allocation.standing).toBe("shared");
    expect(allocation.heights[1]).toBeCloseTo(FLOOR, 6);
    expect(allocation.heights[0]).toBeCloseTo(RUN - SEAM - FLOOR, 6);
  });

  test("the larger of a sheet's claim and a shade's is the one want", () => {
    registerPlain();
    const shadeLarger = placeMembers(
      splitState({ sheetReservations: { "pane-a": 400 }, shadeReservations: { "pane-a": 550 } }),
      "slot",
      ["pane-a", "pane-b"],
      SHARES,
    );
    expect(shadeLarger[0].want).toBe(550);
    const sheetLarger = placeMembers(
      splitState({ sheetReservations: { "pane-a": 650 }, shadeReservations: { "pane-a": 550 } }),
      "slot",
      ["pane-a", "pane-b"],
      SHARES,
    );
    expect(sheetLarger[0].want).toBe(650);
  });

  test("dropping the claim gives back exactly the stored division", () => {
    registerPlain();
    const resting = heightsOf(splitState());
    const raised = { "pane-a": 500 };
    expect(heightsOf(splitState({ shadeReservations: raised }))).not.toEqual(resting);
    // The drop the manager commits: the record goes away with its last entry.
    const dropped = sheetReservationsWith(raised, "pane-a", null);
    expect(dropped).toBeUndefined();
    expect(heightsOf(splitState({ shadeReservations: dropped }))).toEqual(resting);
  });

  test("a member already taller than the claim does not move", () => {
    registerPlain();
    const resting = heightsOf(splitState());
    expect(heightsOf(splitState({ shadeReservations: { "pane-b": resting[1] - 50 } }))).toEqual(resting);
  });

  test("a shade's claim marks no member unbound — that reading is the sheet's alone", () => {
    registerPlain();
    expect(isUnboundMember(splitState({ shadeReservations: { "pane-a": 500 } }), "pane-a")).toBe(false);
  });
});

// ---------------------------------------------------------------------------
// isUnboundMember — the unbound form, derived from deck state ([B03])
// ---------------------------------------------------------------------------

describe("isUnboundMember derives the unbound form from deck state", () => {
  const RESERVED = 524;

  /** A card type shaped like the Session card: it declares an opening form,
   *  so a standing reservation on its member means its opening sheet is up. */
  function registerOpener(): void {
    _resetForTest();
    registerCard({
      componentId: "opener",
      contentFactory: () => null,
      defaultMeta: { title: "Opener", closable: true },
      sizePolicy: {
        min: { width: 400, height: 600 },
        preferred: { width: 600, height: 1200 },
      },
      openingForm: () => null,
    });
    registerCard({
      componentId: "plain",
      contentFactory: () => null,
      defaultMeta: { title: "Plain", closable: true },
      sizePolicy: {
        min: { width: 400, height: 600 },
        preferred: { width: 600, height: 1200 },
      },
    });
  }

  function openerState(
    opts: {
      reserved?: boolean;
      componentId?: string;
      secondCard?: boolean;
    } = {},
  ): DeckState {
    const cardIds = opts.secondCard === true ? ["card-a", "card-b"] : ["card-a"];
    return {
      cards: [
        makeCard("card-a", opts.componentId ?? "opener"),
        makeCard("card-b", "plain"),
      ],
      panes: [makePane("pane-a", cardIds, "card-a")],
      imposition: { sidebars: {} },
      hasFocus: true,
      ...(opts.reserved === false
        ? {}
        : { sheetReservations: { "pane-a": RESERVED } }),
    };
  }

  test("true with a standing reservation on a lone card that declares an opening form", () => {
    registerOpener();
    expect(isUnboundMember(openerState(), "pane-a")).toBe(true);
  });

  test("false once the reservation is cleared", () => {
    // The span [B02] asks for ends where the reservation does: at binding or
    // teardown, `reserveSheetHeightForCard(cardId, null)` drops it and the
    // member goes back to its ordinary floor.
    registerOpener();
    expect(isUnboundMember(openerState({ reserved: false }), "pane-a")).toBe(
      false,
    );
  });

  test("false when a second card stands in the pane", () => {
    // The unbound height is the one card's own sheet; a pane holding two cards
    // is a box that has to fit them both, the same reading the opening bid's
    // guard already takes.
    registerOpener();
    expect(isUnboundMember(openerState({ secondCard: true }), "pane-a")).toBe(
      false,
    );
  });

  test("false for a card type that declares no opening form", () => {
    // A card type with no unbound form reads as its ordinary self, whatever a
    // sheet standing on it happens to have reserved.
    registerOpener();
    expect(
      isUnboundMember(openerState({ componentId: "plain" }), "pane-a"),
    ).toBe(false);
  });

  test("false for a member that is no pane — a pinned sidebar member", () => {
    registerOpener();
    const state: DeckState = {
      ...openerState(),
      sheetReservations: { railcard: RESERVED },
    };
    expect(isUnboundMember(state, "railcard")).toBe(false);
  });
});

// ---------------------------------------------------------------------------
// bullseyeWidthsOf — the card's width and its text column's
// ---------------------------------------------------------------------------

describe("bullseyeWidthsOf: a session's card fits its figures, every other stands Comfy", () => {
  const BAND = 1800;

  function held(
    componentIds: readonly string[],
    width: number,
    extra: Partial<DeckState> = {},
    paneExtra: Partial<TugPaneState> = {},
  ): DeckState {
    _resetForTest();
    for (const componentId of ["session", "plain"]) {
      registerCard({
        componentId,
        contentFactory: () => null,
        defaultMeta: { title: componentId, closable: true },
        sizePolicy: {
          min: { width: 400, height: 600 },
          preferred: { width: 600, height: 1200 },
        },
        ...(componentId === "session" ? { openingForm: () => null } : {}),
      });
    }
    const cardIds = componentIds.map((_, i) => `card-${i}`);
    return {
      cards: componentIds.map((componentId, i) => makeCard(`card-${i}`, componentId)),
      panes: [
        {
          ...makePane("pane-a", cardIds, "card-0"),
          size: { width, height: 700 },
          ...paneExtra,
        },
      ],
      activePaneId: "pane-a",
      bullseyePaneId: "pane-a",
      imposition: { sidebars: {} },
      hasFocus: true,
      ...extra,
    };
  }

  /** `state` with its card at `index` asking for a card `figureWidth` wide. */
  const asking = (state: DeckState, figureWidth: number, index = 0): DeckState => ({
    ...state,
    cards: state.cards.map((card, i) => (i === index ? { ...card, figureWidth } : card)),
  });

  test("with no figure the card is its text's column: its own width, never under Comfy", () => {
    const widths = (width: number) => bullseyeWidthsOf(held(["session"], width), BAND);
    expect(widths(675)).toEqual({ card: 800, column: 800 });
    expect(widths(800)).toEqual({ card: 800, column: 800 });
    expect(widths(1000)).toEqual({ card: 1000, column: 1000 });
    expect(widths(1500)).toEqual({ card: 1500, column: 1500 });
  });

  test("a figure makes the card as wide as it needs, up to Wide or the card's own width", () => {
    const widths = (width: number, figure: number) =>
      bullseyeWidthsOf(asking(held(["session"], width), figure), BAND);
    expect(widths(800, 700)).toEqual({ card: 800, column: 800 });
    expect(widths(800, 1040)).toEqual({ card: 1040, column: 800 });
    expect(widths(1000, 1040)).toEqual({ card: 1040, column: 1000 });
    expect(widths(800, 3000)).toEqual({ card: 1230, column: 800 });
    expect(widths(1230, 1040)).toEqual({ card: 1230, column: 1230 });
    expect(widths(1500, 3000)).toEqual({ card: 1500, column: 1500 });
  });

  test("the band bounds both, down to Comfy and no further", () => {
    const at = (width: number, band: number | null) =>
      bullseyeWidthsOf(asking(held(["session"], width), 1200), band);
    expect(at(800, 1000.6)).toEqual({ card: 1000, column: 800 });
    expect(at(1500, 1000)).toEqual({ card: 1000, column: 1000 });
    expect(at(1230, 700)).toEqual({ card: 800, column: 800 });
    expect(at(1230, null)).toEqual({ card: 800, column: 800 });
  });

  test("a folded card, one at its picker, and any other card stay at Comfy", () => {
    const comfy = { card: 800, column: 800 };
    const widths = (state: DeckState) => bullseyeWidthsOf(asking(state, 1200), BAND);
    expect(widths(held(["plain"], 1230))).toEqual(comfy);
    expect(widths(held(["session"], 1230, {}, { folded: true }))).toEqual(comfy);
    expect(widths(held(["session"], 1230, { sheetReservations: { "pane-a": 524 } }))).toEqual(comfy);
  });

  test("a mixed stack answers the same whichever tab is in front", () => {
    const front = asking(held(["plain", "session"], 800), 1040, 1);
    const switched: DeckState = {
      ...front,
      panes: [{ ...front.panes[0], activeCardId: "card-1" }],
    };
    expect(bullseyeWidthsOf(front, BAND)).toEqual({ card: 1040, column: 800 });
    expect(bullseyeWidthsOf(switched, BAND)).toEqual({ card: 1040, column: 800 });
    // The stack's one session is at its picker: nothing in it has a transcript.
    const picking = { ...front, sheetReservations: { "pane-a": 524 } };
    expect(bullseyeWidthsOf(picking, BAND)).toEqual({ card: 800, column: 800 });
  });

  test("null when no pane stands in bullseye", () => {
    expect(bullseyeWidthsOf(held(["session"], 800, { bullseyePaneId: undefined }), BAND)).toBeNull();
  });
});

// ---------------------------------------------------------------------------
// placeMembers reads the unbound policy for an unbound member ([B01], [D195])
// ---------------------------------------------------------------------------

describe("placeMembers floors an unbound member at its own sheet's height", () => {
  /** The Session card's ordinary floor: the transcript's, which an unbound
   *  card has none of. */
  const FLOOR = 600;
  /** The picker's own measured height, from the arrival log this arc reads. */
  const RESERVED = 524;

  /** A card type shaped like the Session card: a tall ordinary floor, an
   *  opening form, and an unbound WIDTH declaration — which is what
   *  `getUnboundSizePolicy` composes a zero height floor from. */
  function registerOpener(): void {
    _resetForTest();
    registerCard({
      componentId: "opener",
      contentFactory: () => null,
      defaultMeta: { title: "Opener", closable: true },
      sizePolicy: {
        min: { width: 400, height: FLOOR },
        preferred: { width: 600, height: 1200 },
      },
      unboundWidthPolicy: { min: 400, preferred: 600 },
      openingForm: () => null,
    });
  }

  function state(opts: { reserved?: boolean; bid?: number } = {}): DeckState {
    return {
      cards: [makeCard("card-a", "opener")],
      panes: [makePane("pane-a", ["card-a"], "card-a")],
      imposition: { sidebars: {} },
      hasFocus: true,
      ...(opts.reserved === false
        ? {}
        : { sheetReservations: { "pane-a": RESERVED } }),
      ...(opts.bid === undefined ? {} : { openingBids: { "pane-a": opts.bid } }),
    };
  }

  test("a 524 reservation is the want while the card is unbound, over no floor at all", () => {
    // The defect this arc is about: the picker measured 524 and the slot
    // floored it at 600, so the panel carried 76 px of dead air and the slot
    // overflowed further than it needed to ([F03]).
    registerOpener();
    const members = placeMembers(state(), "slot", ["pane-a"], undefined);
    expect(members[0].want).toBe(RESERVED);
    expect(members[0].floor).toBe(0);
  });

  test("the member is back at its ordinary floor when the reservation clears", () => {
    // Binding or teardown drops the reservation, the derivation stops
    // answering, and the card reads as its ordinary self again.
    registerOpener();
    const members = placeMembers(
      state({ reserved: false }),
      "slot",
      ["pane-a"],
      undefined,
    );
    expect(members[0].floor).toBe(FLOOR);
  });

  test("an opening bid above the reservation still wins the ladder", () => {
    // The unbound policy removes the ordinary floor from the Math.max; it does
    // not make the other two terms read differently.
    registerOpener();
    const members = placeMembers(
      state({ bid: 560 }),
      "slot",
      ["pane-a"],
      undefined,
    );
    expect(members[0].want).toBe(560);
  });

  test("the member keeps its weight — an unbound floor is not a band", () => {
    registerOpener();
    const members = placeMembers(state(), "slot", ["pane-a"], {
      "pane-a": 0.4,
    });
    expect(members[0].weight).toBe(0.4);
    expect(members[0].ceiling).toBeUndefined();
  });
});

describe("a rail member's passing ask", () => {
  // Three sidebar cards on the left rail, equally divided over a 900 px run,
  // each with a 100 px floor: the shape `applyRailAsk`'s own tests use, seen
  // through the deck's state rather than through a members list.
  const RUN = 900;
  const RAIL = ["ra", "rb", "rc"] as const;

  function registerRail(): void {
    _resetForTest();
    for (const componentId of RAIL) {
      registerCard({
        componentId,
        contentFactory: () => null,
        defaultMeta: { title: componentId, closable: true },
        layoutRole: "sidebar",
        sizePolicy: {
          min: { width: 300, height: 100 },
          preferred: { width: 400, height: 600 },
        },
      });
    }
  }

  function railState(extra: Partial<DeckState> = {}): DeckState {
    return {
      cards: RAIL.map((id) => makeCard(`card-${id}`, id)),
      panes: RAIL.map((id) => makePane(`pane-${id}`, [`card-${id}`], `card-${id}`)),
      activePaneId: "pane-ra",
      imposition: {
        sidebars: { ra: { side: "left" }, rb: { side: "left" }, rc: { side: "left" } },
        rails: { left: { order: [...RAIL] } },
      },
      hasFocus: true,
      ...extra,
    };
  }

  test("railAllocationOf applies a matching ask over the division at rest", () => {
    registerRail();
    const asked = railState({ railAsks: { rb: { height: 450, members: [...RAIL] } } });
    expect(railAllocationOf(asked, "left", RUN)?.heights).toEqual([300, 450, 150]);
    // The division at rest is the stored one, whatever is asked.
    expect(railAllocationOf(asked, "left", RUN, { asks: false })?.heights).toEqual([300, 300, 300]);
  });

  test("railAllocationOf ignores an ask made of another rail", () => {
    registerRail();
    const stale = railState({ railAsks: { rb: { height: 450, members: ["rb", "rc"] } } });
    expect(railAllocationOf(stale, "left", RUN)?.heights).toEqual([300, 300, 300]);
  });

  test("sweptRailAsks drops an ask whose rail changed, so the same members returning cannot revive it", () => {
    registerRail();
    const ask = { rb: { height: 450, members: [...RAIL] } };
    const standing = railState({ railAsks: ask });
    // A rail as it was asked of keeps the ask, by identity.
    expect(sweptRailAsks(standing)).toBe(standing);
    // One member leaves the rail: the ask goes, and the field with it.
    const left = railState({
      railAsks: ask,
      cards: RAIL.filter((id) => id !== "rc").map((id) => makeCard(`card-${id}`, id)),
      panes: RAIL.filter((id) => id !== "rc").map((id) => makePane(`pane-${id}`, [`card-${id}`], `card-${id}`)),
      imposition: {
        sidebars: { ra: { side: "left" }, rb: { side: "left" } },
        rails: { left: { order: ["ra", "rb"] } },
      },
    });
    const swept = sweptRailAsks(left);
    expect(swept.railAsks).toBeUndefined();
    expect("railAsks" in swept).toBe(false);
    // The member coming back in the same order finds no ask to apply.
    const back = railState({ railAsks: swept.railAsks });
    expect(railAllocationOf(back, "left", RUN)?.heights).toEqual([300, 300, 300]);
    // An ask of a reordered rail goes too; another standing ask stays.
    const reordered = railState({
      railAsks: { ...ask, ra: { height: 400, members: ["rc", "rb", "ra"] } },
    });
    expect(sweptRailAsks(reordered).railAsks).toEqual(ask);
  });

  test("railAskWith records the rail's members, and returns the same record for a repeat ask", () => {
    registerRail();
    const first = railAskWith(railState(), "rb", 450, RUN);
    expect(first).toEqual({ rb: { height: 450, members: [...RAIL] } });
    const again = railAskWith(railState({ railAsks: first }), "rb", 450, RUN);
    expect(again).toBe(first);
    // A drop of the last ask is the field's absence, never an empty record.
    expect(railAskWith(railState({ railAsks: first }), "rb", null, RUN)).toBeUndefined();
    // And a drop of nothing is nothing, by identity.
    expect(railAskWith(railState(), "rb", null, RUN)).toBeUndefined();
  });

  test("railAskWith drops rather than sets for a bad height or a member on no shared rail", () => {
    registerRail();
    const standing = { rb: { height: 450, members: [...RAIL] } };
    expect(railAskWith(railState({ railAsks: standing }), "rb", Number.NaN, RUN)).toBeUndefined();
    expect(railAskWith(railState({ railAsks: standing }), "rb", 0, RUN)).toBeUndefined();
    // A card that is not a rail member asks nothing.
    expect(railAskWith(railState(), "card-ra", 450, RUN)).toBeUndefined();
    // An overflowing rail has nothing to give: 100 px floors do not fit 200 px.
    expect(railAskWith(railState(), "rb", 450, 200)).toBeUndefined();
    expect(railAskWith(railState(), "rb", 450, null)).toBeUndefined();
  });

  test("railAsksWithout drops every ask of the named members, by identity when none held one", () => {
    const asks = { rb: { height: 450, members: [...RAIL] }, zz: { height: 300, members: ["zz", "yy"] } };
    expect(railAsksWithout(asks, [...RAIL])).toEqual({ zz: asks.zz });
    expect(railAsksWithout(asks, ["nobody"])).toBe(asks);
    expect(railAsksWithout(undefined, [...RAIL])).toBeUndefined();
    expect(railAsksWithout({ rb: asks.rb }, [...RAIL])).toBeUndefined();
  });

  test("railRoomFor gives the rest, the room with every neighbour at its floor, and the height now", () => {
    registerRail();
    expect(railRoomFor(railState(), "rb", RUN)).toEqual({ rest: 300, room: 700, now: 300, asked: false });
    const asked = railState({ railAsks: { rb: { height: 450, members: [...RAIL] } } });
    expect(railRoomFor(asked, "rb", RUN)).toEqual({ rest: 300, room: 700, now: 450, asked: true });
    // The neighbours read the ask in their own `now`, and have no ask of their own.
    expect(railRoomFor(asked, "rc", RUN)).toEqual({ rest: 300, room: 700, now: 150, asked: false });
    // A card on no rail has no room to speak of.
    expect(railRoomFor(railState(), "card-ra", RUN)).toBeNull();
  });

  test("railRoomFor on an overflow standing gives a room equal to the rest", () => {
    registerRail();
    const room = railRoomFor(railState(), "rb", 200);
    expect(room?.rest).toBe(100);
    expect(room?.room).toBe(100);
  });
});
