import { describe, expect, test } from "bun:test";

import {
  applyShellMenuFacts,
  bodyMenuPayload,
  computeEditCapabilities,
  computeFileMenuGates,
  EMPTY_EDIT_CAPABILITIES,
  HostMenuStatePublisher,
  initBodyHostMenuState,
  projectDeckState,
  registerMenuCapsRefresher,
  requestMenuStateRefresh,
  type MenuStateSessionBlock,
  type MenuStateEditBlock,
  type MenuStateFileBlock,
  type MenuStatePayload,
} from "../host-menu-state";
import { TUG_ACTIONS } from "@/lib/action-vocabulary";
import { INVALID } from "@/bus/codec";
import { menuStateToHost } from "@/host/declarations/services";
import { cardTitleStore } from "../card-title-store";
import { registerCard } from "../../card-registry";
import { registerShellDeck } from "../deck-store-registry";
import { registerStubShellDeck } from "@/__tests__/shell-deck-stub";
import type { IDeckManagerStore } from "../../deck-manager-store";
import type { CardState, DeckState, TugPaneState } from "../../layout-tree";
import type { SpacesSnapshot } from "../../spaces";
import type { CardDeck } from "../../card-deck";

function card(id: string, overrides: Partial<CardState> = {}): CardState {
  return {
    id,
    componentId: "session",
    title: `Card ${id}`,
    closable: true,
    ...overrides,
  };
}

function pane(
  id: string,
  cardIds: string[],
  overrides: Partial<TugPaneState> = {},
): TugPaneState {
  return {
    id,
    position: { x: 0, y: 0 },
    size: { width: 400, height: 300 },
    cardIds,
    activeCardId: cardIds[0],
    title: "",
    acceptsFamilies: ["standard"],
    ...overrides,
  };
}

function deck(cards: CardState[], panes: TugPaneState[]): DeckState {
  return { cards, panes, imposition: { sidebars: { dashes: { side: "right" } } }, hasFocus: true };
}

/**
 * A spaces snapshot for the projection. The mounted fields are the canvas's
 * ([B06]) and the Window menu's projection reads neither, so they are empty
 * here rather than repeated at every call.
 */
function spacesOf(
  spaces: readonly { id: string; name: string; theme?: string }[],
  activeSpaceId: string,
): SpacesSnapshot {
  return { spaces, activeSpaceId, mountedSpaceIds: [], mountedDecks: new Map() };
}

// Pane names resolve through the card registry now, so the projection tests
// need two kinds registered: one whose name is baked in, and one (the Session
// card's shape) whose registry title is empty because its identity is only
// ever a runtime override.
registerCard({
  componentId: "menu-state-titled",
  contentFactory: () => null,
  defaultMeta: { title: "File", closable: true },
});
registerCard({
  componentId: "menu-state-dynamic",
  contentFactory: () => null,
  defaultMeta: { title: "", closable: true },
});
// A card whose name lives in the DURABLE record rather than in an override —
// the Commit card's shape ([B05]). It publishes nothing, so before the
// composer learned to ask the registration its Window-menu row read "Commit".
registerCard({
  componentId: "menu-state-parked",
  contentFactory: () => null,
  defaultMeta: { title: "Commit", closable: true },
  identity: { parked: () => ({ title: "Commit abcdef012" }) },
});
// A rail, for the card-width projection: a sidebar pane has no preset to set.
registerCard({
  componentId: "menu-state-rail",
  contentFactory: () => null,
  defaultMeta: { title: "Rail", closable: true },
  layoutRole: "sidebar",
});

describe("projectDeckState", () => {
  test("empty deck projects no panes and a null activeCard", () => {
    const projection = projectDeckState(deck([], []));
    expect(projection.panes).toEqual([]);
    expect(projection.activeCard).toBeNull();
  });

  test("focused pane is the last in z-order; the list keeps creation order", () => {
    const state = deck(
      [card("a"), card("b")],
      [pane("p1", ["a"]), pane("p2", ["b"])],
    );
    const projection = projectDeckState(state);
    expect(projection.panes.map((p) => p.id)).toEqual(["p1", "p2"]);
    expect(projection.panes[0].focused).toBe(false);
    expect(projection.panes[1].focused).toBe(true);
  });

  test("raising a pane moves the checkmark, never the row", () => {
    const cards = [card("a"), card("b"), card("c")];
    const before = projectDeckState(
      deck(cards, [pane("p1", ["a"]), pane("p2", ["b"]), pane("p3", ["c"])]),
    );
    // p1 raised: it moves to the end of the z-ordered panes array.
    const after = projectDeckState(
      deck(cards, [pane("p2", ["b"]), pane("p3", ["c"]), pane("p1", ["a"])]),
    );
    expect(before.panes.map((p) => p.id)).toEqual(["p1", "p2", "p3"]);
    expect(after.panes.map((p) => p.id)).toEqual(["p1", "p2", "p3"]);
    expect(after.panes.map((p) => p.focused)).toEqual([true, false, false]);
  });

  test("sidebar panes list before deck panes, wherever their cards sit", () => {
    const rail = { id: "r", componentId: "menu-state-rail", title: "Rail", closable: true };
    // Live: the rail card predates the newest deck card.
    const live = projectDeckState(
      deck([card("a"), rail, card("b")], [pane("p1", ["a"]), pane("pr", ["r"]), pane("p2", ["b"])]),
    );
    // After a relaunch: the rail is rejoined behind the deck's cards.
    const restored = projectDeckState(
      deck([card("a"), card("b"), rail], [pane("p1", ["a"]), pane("p2", ["b"]), pane("pr", ["r"])]),
    );
    expect(live.panes.map((p) => p.id)).toEqual(["pr", "p1", "p2"]);
    expect(restored.panes.map((p) => p.id)).toEqual(["pr", "p1", "p2"]);
    // The section the host draws its separators from.
    expect(restored.panes.map((p) => p.section)).toEqual(["sidebar", "session", "session"]);
  });

  test("rows list sidebar cards, then session cards, then the other cards", () => {
    const rail = { id: "r", componentId: "menu-state-rail", title: "Rail", closable: true };
    const session = (id: string) => ({ id, componentId: "session", title: "", closable: true });
    const text = (id: string) => ({ id, componentId: "menu-state-titled", title: "", closable: true });
    // Created text, session, rail, text, session — and the sections regroup them.
    const projection = projectDeckState(
      deck(
        [text("t1"), session("s1"), rail, text("t2"), session("s2")],
        [pane("pt1", ["t1"]), pane("ps1", ["s1"]), pane("pr", ["r"]), pane("pt2", ["t2"]), pane("ps2", ["s2"])],
      ),
    );
    expect(projection.panes.map((p) => p.id)).toEqual(["pr", "ps1", "ps2", "pt1", "pt2"]);
    expect(projection.panes.map((p) => p.section)).toEqual([
      "sidebar",
      "session",
      "session",
      "other",
      "other",
    ]);
  });

  test("a newly opened card takes the last row", () => {
    const rail = { id: "r", componentId: "menu-state-rail", title: "Rail", closable: true };
    const opened = projectDeckState(
      deck(
        [card("a"), rail, card("b"), card("new")],
        [pane("p1", ["a"]), pane("pr", ["r"]), pane("p2", ["b"]), pane("pn", ["new"])],
      ),
    );
    expect(opened.panes.map((p) => p.id)).toEqual(["pr", "p1", "p2", "pn"]);
  });

  test("no spaces snapshot projects an empty workspace list", () => {
    expect(projectDeckState(deck([], [])).spaces).toEqual([]);
  });

  test("every workspace is projected in order, the rendered one marked", () => {
    const projection = projectDeckState(
      deck([], []),
      spacesOf(
        [
          { id: "s1", name: "Main" },
          { id: "s2", name: "Second" },
        ],
        "s2",
      ),
    );
    expect(projection.spaces).toEqual([
      { id: "s1", name: "Main", active: false },
      { id: "s2", name: "Second", active: true },
    ]);
  });

  test("spaceThemesDiffer is true exactly when a workspace wears another theme", () => {
    const differ = (themes: (string | undefined)[], active = "s0") =>
      projectDeckState(
        deck([], []),
        spacesOf(
          themes.map((theme, i) => ({
            id: `s${i}`,
            name: `W${i}`,
            ...(theme !== undefined ? { theme } : {}),
          })),
          active,
        ),
      ).spaceThemesDiffer;
    expect(differ(["sloop", "sloop", "sloop"])).toBe(false);
    expect(differ(["sloop", "caravel"])).toBe(true);
    // The comparison is against the CURRENT workspace, whichever it is.
    expect(differ(["sloop", "caravel"], "s1")).toBe(true);
    expect(differ(["sloop"])).toBe(false);
    // A workspace that names no theme differs from one that names one.
    expect(differ(["sloop", undefined])).toBe(true);
    // No workspaces, as before the first snapshot lands: nothing to apply to.
    expect(projectDeckState(deck([], [])).spaceThemesDiffer).toBe(false);
  });

  test("pane entries carry cardCount and the active card's closable", () => {
    const state = deck(
      [card("a", { closable: false }), card("b")],
      [pane("p1", ["a", "b"], { activeCardId: "a" })],
    );
    const [entry] = projectDeckState(state).panes;
    expect(entry.cardCount).toBe(2);
    expect(entry.closable).toBe(false);
  });

  test("a card that is not standing is named by what it holds", () => {
    // The step's own check: the Window menu is the most visible of the
    // surfaces that compose through `paneTitleBarTextFor`, and a card nothing
    // is holding up publishes no override — so the row read the registry's
    // bare "Commit", which every Commit card would wear identically.
    const cards = [card("a", { componentId: "menu-state-parked" })];
    const state = deck(cards, [pane("p1", ["a"])]);
    registerStubShellDeck({
      spaceOf: () => "space-1",
      getSpaceDeck: (spaceId: string) =>
        spaceId === "space-1" ? state : null,
      getSpacesSnapshot: () => ({ activeSpaceId: "space-1" }),
      getPicture: () => state,
      getCardState: () => undefined,
    } as unknown as IDeckManagerStore);
    try {
      const [entry] = projectDeckState(state).panes;
      expect(entry.title).not.toBe("Commit");
      expect(entry.title).toBe("Commit abcdef012");
    } finally {
      registerShellDeck(null);
    }
  });

  test("a pane is named the way its own title bar names it", () => {
    // The Window menu's pane list, the slot-stack picker, and the title bar
    // all resolve a pane's name through `paneTitleBarTextFor`, so this asserts
    // the projection has adopted that rule rather than a private one. The
    // previous rule here was a `CardState.title` fallback chain, which read
    // `Untitled` for exactly the cards whose title bars are most informative:
    // a Session card's name lives entirely in its live override.
    const cards = [card("a", { componentId: "menu-state-titled" })];
    const named = deck(cards, [pane("p1", ["a"])]);
    expect(projectDeckState(named).panes[0].title).toBe("File");

    // `CardState.title` is NOT the name — the old rule's input is ignored.
    expect(projectDeckState(named).panes[0].title).not.toContain("Card a");

    // A multi-tab pane's group name prefixes it, as on the title bar.
    const grouped = deck(
      [
        card("a", { componentId: "menu-state-titled" }),
        card("b", { componentId: "menu-state-titled" }),
      ],
      [pane("p1", ["a", "b"], { title: "Notes" })],
    );
    expect(projectDeckState(grouped).panes[0].title).toBe("Notes : File");

    // A card whose identity is dynamic is named by its override, and by
    // nothing at all before it publishes one.
    const dynamic = deck(
      [card("a", { componentId: "menu-state-dynamic" })],
      [pane("p1", ["a"])],
    );
    expect(projectDeckState(dynamic).panes[0].title).toBe("Untitled");
    cardTitleStore.set("a", "test-repo/petit-thaw");
    try {
      expect(projectDeckState(dynamic).panes[0].title).toBe(
        "test-repo/petit-thaw",
      );
    } finally {
      cardTitleStore.clear("a");
    }
  });

  test("activeCard reflects the focused pane's active card, its id and component", () => {
    const state = deck(
      [card("a", { componentId: "git" }), card("b", { componentId: "session", closable: false })],
      [pane("p1", ["a"]), pane("p2", ["b"])],
    );
    expect(projectDeckState(state).activeCard).toEqual({
      cardId: "b",
      component: "session",
      closable: false,
    });
  });

  test("selectionActive tracks activePaneId (deselect clears it)", () => {
    const base = deck([card("a")], [pane("p1", ["a"])]);
    // Deselected — no active pane (a click on the empty canvas).
    expect(projectDeckState(base).selectionActive).toBe(false);
    // A card is selected.
    expect(
      projectDeckState({ ...base, activePaneId: "p1" }).selectionActive,
    ).toBe(true);
  });

  test("stackDepth counts the panes sharing the focused pane's slot", () => {
    // p2 is last in the array, so it is the focused (z-order top) pane, and it
    // shares slot 0 with p1.
    const state: DeckState = {
      ...deck(
        [card("a"), card("b")],
        [pane("p1", ["a"], { slot: 0 }), pane("p2", ["b"], { slot: 0 })],
      ),
      activePaneId: "p2",
    };
    expect(projectDeckState(state).stackDepth).toBe(2);
  });

  test("stackDepth is 1 for a focused pane alone in its slot", () => {
    const state: DeckState = {
      ...deck(
        [card("a"), card("b")],
        [pane("p1", ["a"], { slot: 0 }), pane("p2", ["b"], { slot: 1 })],
      ),
      activePaneId: "p2",
    };
    expect(projectDeckState(state).stackDepth).toBe(1);
  });

  test("stackDepth is 0 for a focused free pane — it holds no slot", () => {
    const state: DeckState = {
      ...deck(
        [card("a"), card("b")],
        [pane("p1", ["a"], { slot: 0 }), pane("p2", ["b"])],
      ),
      activePaneId: "p2",
    };
    expect(projectDeckState(state).stackDepth).toBe(0);
  });

  test("stackDepth is 0 when nothing is selected, even with a stack present", () => {
    // The guard for the invariant the formula rests on: `focusedStack` is
    // the array's last element while the chord dispatches to `activePaneId`'s
    // pane. A deselected deck is the one state where those part.
    const state = deck(
      [card("a"), card("b")],
      [pane("p1", ["a"], { slot: 0 }), pane("p2", ["b"], { slot: 0 })],
    );
    expect(state.activePaneId).toBeUndefined();
    expect(projectDeckState(state).stackDepth).toBe(0);
  });

  test("cardWidth carries the focused pane's stamp, and null where the popup would not draw", () => {
    const base = deck([card("a")], [pane("p1", ["a"], { widthPreset: "wide" })]);
    expect(projectDeckState({ ...base, activePaneId: "p1" }).cardWidth).toEqual({
      preset: "wide",
    });

    // Dragged to a width of its own: settable, no preset stamped.
    const unstamped = deck([card("a")], [pane("p1", ["a"])]);
    expect(projectDeckState({ ...unstamped, activePaneId: "p1" }).cardWidth).toEqual({
      preset: null,
    });

    // Deselected: no pane to set a width on.
    expect(projectDeckState(base).cardWidth).toBeNull();

    // A rail takes its width from the allocator, so the commands do not
    // apply — the same condition the title bar hides its width popup behind.
    const rail = deck(
      [card("s", { componentId: "menu-state-rail" })],
      [pane("p1", ["s"])],
    );
    expect(projectDeckState({ ...rail, activePaneId: "p1" }).cardWidth).toBeNull();
  });

  test("bullseye gates on selection, never takes a rail, and reads the derived id", () => {
    const base = deck([card("a")], [pane("p1", ["a"])]);

    // Selected content pane, not bullseyed.
    expect(projectDeckState({ ...base, activePaneId: "p1" }).bullseye).toEqual({
      on: false,
    });

    // Bullseyed and focused.
    expect(
      projectDeckState({
        ...base,
        activePaneId: "p1",
        bullseyePaneId: "p1",
      }).bullseye,
    ).toEqual({ on: true });

    // Deselected: no pane to put in bullseye.
    expect(projectDeckState(base).bullseye).toBeNull();

    // A rail refuses both facts. `cardWidth` has no preset to set; bullseye
    // would take the rail off the edge it is holding a place open on, which
    // the store refuses outright — so the row reads inapplicable rather than
    // offering a press that lands nowhere.
    const rail = deck(
      [card("s", { componentId: "menu-state-rail" })],
      [pane("p1", ["s"])],
    );
    expect(projectDeckState({ ...rail, activePaneId: "p1" }).cardWidth).toBeNull();
    expect(projectDeckState({ ...rail, activePaneId: "p1" }).bullseye).toBeNull();
    // Even with a raw id parked on the rail's pane: the row is not the rail's
    // to check.
    expect(
      projectDeckState({
        ...rail,
        activePaneId: "p1",
        bullseyePaneId: "p1",
      }).bullseye,
    ).toBeNull();
  });

  test("from a sidebar card, bullseye is about the card in the center", () => {
    const state: DeckState = {
      ...deck(
        [card("a"), card("s", { componentId: "menu-state-rail" })],
        [pane("p1", ["a"]), pane("p2", ["s"])],
      ),
      activePaneId: "p2",
    };
    // Nothing in the center: a rail takes no posture, so there is no command.
    expect(projectDeckState(state).bullseye).toBeNull();
    // A card in the center: the item is live and checked, and takes it out.
    expect(projectDeckState({ ...state, bullseyePaneId: "p1" }).bullseye).toEqual({ on: true });
  });

  test("cardFold gates on selection and refuses a rail, and reads the pane's flag", () => {
    const base = deck([card("a")], [pane("p1", ["a"])]);
    expect(projectDeckState({ ...base, activePaneId: "p1" }).cardFold).toEqual({
      folded: false,
    });

    const folded = deck([card("a")], [pane("p1", ["a"], { folded: true })]);
    expect(projectDeckState({ ...folded, activePaneId: "p1" }).cardFold).toEqual({
      folded: true,
    });

    // Deselected: no pane to fold.
    expect(projectDeckState(base).cardFold).toBeNull();

    // A rail never folds — `setPaneFolded` refuses it — so the row does not
    // offer the press.
    const rail = deck(
      [card("s", { componentId: "menu-state-rail" })],
      [pane("p1", ["s"])],
    );
    expect(projectDeckState({ ...rail, activePaneId: "p1" }).cardFold).toBeNull();
  });

  test("bullseye reads off, not on, for a stale id whose pane lost focus", () => {
    // The tell that the fact reads the DERIVED id rather than the raw field:
    // a focus move ends bullseye without clearing anything, and the menu's
    // check mark has to agree with the geometry.
    const state: DeckState = {
      ...deck([card("a"), card("b")], [pane("p1", ["a"]), pane("p2", ["b"])]),
      activePaneId: "p2",
      bullseyePaneId: "p1",
    };
    expect(projectDeckState(state).bullseye).toEqual({ on: false });
  });

  test("sidebars carry the three readings of one card, and its side", () => {
    // Hidden. The side is answered anyway, because `sidebarSide` is total:
    // it is where the card WOULD stand if the row's radios were live.
    expect(projectDeckState(deck([], [])).sidebars["menu-state-rail"]).toEqual({
      showing: false,
      side: "right",
      pinned: true,
      focused: false,
    });

    // Showing without holding the keyboard: the rail's pane is not the
    // focused one, which is the middle rung a plain check could not say.
    const showing: DeckState = {
      ...deck(
        [card("s", { componentId: "menu-state-rail" }), card("a")],
        [pane("p1", ["s"]), pane("p2", ["a"])],
      ),
      activePaneId: "p2",
    };
    expect(projectDeckState(showing).sidebars["menu-state-rail"]).toEqual({
      showing: true,
      side: "right",
      pinned: true,
      focused: false,
    });

    // Showing AND holding it — the same deck with the rail's pane last in
    // z-order, which is the projection's own reading of "focused".
    const focused: DeckState = {
      ...deck(
        [card("a"), card("s", { componentId: "menu-state-rail" })],
        [pane("p2", ["a"]), pane("p1", ["s"])],
      ),
      activePaneId: "p1",
    };
    expect(projectDeckState(focused).sidebars["menu-state-rail"]).toEqual({
      showing: true,
      side: "right",
      pinned: true,
      focused: true,
    });

    // The side is the imposition's, not a constant.
    const left: DeckState = {
      ...focused,
      imposition: { sidebars: { "menu-state-rail": { side: "left" } } },
    };
    expect(projectDeckState(left).sidebars["menu-state-rail"].side).toBe("left");

    // And `pinned` is the imposition's too: a card dragged loose of the edge
    // is on the deck without standing on a rail, which is the difference Hide
    // Sidebars reads — it takes rails away, and a free pane is not one.
    const loose: DeckState = {
      ...focused,
      imposition: {
        sidebars: { "menu-state-rail": { side: "right", pinned: false } },
      },
    };
    expect(projectDeckState(loose).sidebars["menu-state-rail"]).toEqual({
      showing: true,
      side: "right",
      pinned: false,
      focused: true,
    });
  });

  test("a deselected deck holds no sidebar card's keyboard", () => {
    // The one state where the z-frontmost pane and the FIRST RESPONDER part:
    // the array still has a last element, and `activePaneId` is unset, so
    // `getFirstResponderCardId()` — the ladder's own top-rung test — answers
    // null. Read off the z-frontmost instead, the row would draw the mixed
    // mark and say "Hide", over a click that shows and activates.
    const deselected: DeckState = deck(
      [card("s", { componentId: "menu-state-rail" })],
      [pane("p1", ["s"])],
    );
    expect(deselected.activePaneId).toBeUndefined();
    expect(projectDeckState(deselected).sidebars["menu-state-rail"]).toEqual({
      showing: true,
      side: "right",
      pinned: true,
      focused: false,
    });
  });
});

describe("HostMenuStatePublisher", () => {
  /** Drain the microtask queue so a scheduled flush runs. */
  const settle = () => Promise.resolve();

  test("posts the merged payload after a microtask", async () => {
    const posted: MenuStatePayload[] = [];
    const publisher = new HostMenuStatePublisher((p) => posted.push(p));
    publisher.setDeckProjection(
      projectDeckState(deck([card("a")], [pane("p1", ["a"])])),
    );
    expect(posted).toHaveLength(0); // not synchronous
    await settle();
    expect(posted).toHaveLength(1);
    expect(posted[0].panes[0].id).toBe("p1");
    expect(posted[0].session).toBeNull();
  });

  test("coalesces multiple same-tick updates into one post", async () => {
    const posted: MenuStatePayload[] = [];
    const publisher = new HostMenuStatePublisher((p) => posted.push(p));
    publisher.setDeckProjection(projectDeckState(deck([], [])));
    publisher.setDeckProjection(
      projectDeckState(deck([card("a")], [pane("p1", ["a"])])),
    );
    await settle();
    expect(posted).toHaveLength(1);
    expect(posted[0].panes).toHaveLength(1);
  });

  test("a workspace rename re-publishes", async () => {
    const posted: MenuStatePayload[] = [];
    const publisher = new HostMenuStatePublisher((p) => posted.push(p));
    const state = deck([card("a")], [pane("p1", ["a"])]);
    publisher.setDeckProjection(
      projectDeckState(state, spacesOf([{ id: "s1", name: "Main" }], "s1")),
    );
    await settle();
    // Nothing about the deck moved — only the name one level up, which is
    // exactly the change the menu's own subscription exists to carry.
    publisher.setDeckProjection(
      projectDeckState(state, spacesOf([{ id: "s1", name: "Renamed" }], "s1")),
    );
    await settle();
    expect(posted).toHaveLength(2);
    expect(posted[1].spaces).toEqual([
      { id: "s1", name: "Renamed", active: true },
    ]);
  });

  test("suppresses identical consecutive payloads", async () => {
    const posted: MenuStatePayload[] = [];
    const publisher = new HostMenuStatePublisher((p) => posted.push(p));
    const state = deck([card("a")], [pane("p1", ["a"])]);
    publisher.setDeckProjection(projectDeckState(state));
    await settle();
    publisher.setDeckProjection(projectDeckState(state));
    await settle();
    expect(posted).toHaveLength(1);
  });

  const sessionBlock = (
    cardId: string,
    overrides: Partial<MenuStateSessionBlock> = {},
  ): MenuStateSessionBlock => ({
    cardId,
    sessionBound: true,
    canInterrupt: false,
    canChangeSettings: true,
    permissionMode: "default",
    aiSummary: "Opus 5 · High · Default",
    hasAssistantMessage: false,
    hasTurns: false,
    changesVisible: false,
    historyVisible: false,
    commitReady: false,
    hasCustomName: false,
    hasArc: false,
    engine: "claude",
    engineUnavailable: {},
    ...overrides,
  });

  test("cardFold is live over any content card and dark over an unbound Session card", async () => {
    const publisher = new HostMenuStatePublisher(() => {});
    const textDeck = deck([card("t", { componentId: "text" })], [pane("p1", ["t"])]);
    publisher.setDeckProjection(
      projectDeckState({ ...textDeck, activePaneId: "p1" }),
    );
    await settle();
    expect(publisher.currentValidationSource().menu.cardFold).toEqual({
      folded: false,
    });

    const sessionDeck = deck(
      [card("s", { componentId: "session" })],
      [pane("p1", ["s"])],
    );
    publisher.setDeckProjection(
      projectDeckState({ ...sessionDeck, activePaneId: "p1" }),
    );
    // No block yet: the card is its picker or its restore placeholder.
    await settle();
    expect(publisher.currentValidationSource().menu.cardFold).toBeNull();

    publisher.setSessionBlock("s", sessionBlock("s", { sessionBound: false }));
    await settle();
    expect(publisher.currentValidationSource().menu.cardFold).toBeNull();

    publisher.setSessionBlock("s", sessionBlock("s"));
    await settle();
    expect(publisher.currentValidationSource().menu.cardFold).toEqual({
      folded: false,
    });
  });

  test("attaches the session block only for the focused pane's active session card", async () => {
    const posted: MenuStatePayload[] = [];
    const publisher = new HostMenuStatePublisher((p) => posted.push(p));
    publisher.setDeckProjection(
      projectDeckState(deck([card("a", { componentId: "session" })], [pane("p1", ["a"])])),
    );
    publisher.setSessionBlock("a", sessionBlock("a"));
    await settle();
    expect(posted).toHaveLength(1);
    expect(posted[0].session).toEqual(sessionBlock("a"));
  });

  test("what it posts, and a body's share of it, is what the declaration admits", async () => {
    // The writer and the codec are separate opinions about one shape; a flush
    // the codec refuses is a push the channel would drop.
    const posted: MenuStatePayload[] = [];
    const publisher = new HostMenuStatePublisher((p) => posted.push(p));
    publisher.setDeckProjection(
      projectDeckState(deck([card("a", { componentId: "session" })], [pane("p1", ["a"])])),
    );
    publisher.setSessionBlock("a", sessionBlock("a"));
    await settle();
    const whole = menuStateToHost.codec.decode(posted[0]);
    expect(whole).not.toBe(INVALID);
    // Read as the whole payload, not as its blocks alone.
    expect(whole !== INVALID && "panes" in whole).toBe(true);
    expect(menuStateToHost.codec.decode(bodyMenuPayload(posted[0]))).not.toBe(INVALID);
  });

  test("the Shade-visibility booleans (Spec S04) ride the session block", async () => {
    const posted: MenuStatePayload[] = [];
    const publisher = new HostMenuStatePublisher((p) => posted.push(p));
    publisher.setDeckProjection(
      projectDeckState(deck([card("a", { componentId: "session" })], [pane("p1", ["a"])])),
    );
    publisher.setSessionBlock("a", sessionBlock("a", { changesVisible: true }));
    await settle();
    expect(posted[0].session?.changesVisible).toBe(true);
    expect(posted[0].session?.historyVisible).toBe(false);
  });

  test("non-session active card rides with session: null even when a block exists", async () => {
    const posted: MenuStatePayload[] = [];
    const publisher = new HostMenuStatePublisher((p) => posted.push(p));
    publisher.setSessionBlock("b", sessionBlock("b"));
    publisher.setDeckProjection(
      projectDeckState(
        deck(
          [card("a", { componentId: "git" }), card("b", { componentId: "session" })],
          [pane("p2", ["b"]), pane("p1", ["a"])],
        ),
      ),
    );
    await settle();
    expect(posted).toHaveLength(1);
    expect(posted[0].activeCard?.component).toBe("git");
    expect(posted[0].session).toBeNull();
  });

  test("a session block for a non-active card does not ride the payload", async () => {
    const posted: MenuStatePayload[] = [];
    const publisher = new HostMenuStatePublisher((p) => posted.push(p));
    publisher.setSessionBlock("other", sessionBlock("other"));
    publisher.setDeckProjection(
      projectDeckState(deck([card("a", { componentId: "session" })], [pane("p1", ["a"])])),
    );
    await settle();
    expect(posted[0].session).toBeNull();
  });

  test("clearing the session block reverts the payload to session: null", async () => {
    const posted: MenuStatePayload[] = [];
    const publisher = new HostMenuStatePublisher((p) => posted.push(p));
    publisher.setDeckProjection(
      projectDeckState(deck([card("a", { componentId: "session" })], [pane("p1", ["a"])])),
    );
    publisher.setSessionBlock("a", sessionBlock("a"));
    await settle();
    publisher.clearSessionBlock("a");
    await settle();
    expect(posted).toHaveLength(2);
    expect(posted[1].session).toBeNull();
    // Clearing an unknown card is a no-op (no extra post).
    publisher.clearSessionBlock("a");
    await settle();
    expect(posted).toHaveLength(2);
  });

  const fileBlock = (cardId: string): MenuStateFileBlock => ({
    cardId,
    mode: "manual",
    dirty: true,
    untitled: false,
    readOnly: false,
    hasPath: true,
    conflict: false,
  });

  test("attaches the file block only for the focused pane's active text card", async () => {
    const posted: MenuStatePayload[] = [];
    const publisher = new HostMenuStatePublisher((p) => posted.push(p));
    publisher.setDeckProjection(
      projectDeckState(deck([card("a", { componentId: "text" })], [pane("p1", ["a"])])),
    );
    publisher.setFileBlock("a", fileBlock("a"));
    await settle();
    expect(posted[0].file).toEqual(fileBlock("a"));
  });

  test("non-file active card rides with file: null even when a block exists", async () => {
    const posted: MenuStatePayload[] = [];
    const publisher = new HostMenuStatePublisher((p) => posted.push(p));
    publisher.setFileBlock("b", fileBlock("b"));
    publisher.setDeckProjection(
      projectDeckState(deck([card("a", { componentId: "session" })], [pane("p1", ["a"])])),
    );
    await settle();
    expect(posted[0].file).toBeNull();
  });

  test("clearing the file block reverts the payload to file: null", async () => {
    const posted: MenuStatePayload[] = [];
    const publisher = new HostMenuStatePublisher((p) => posted.push(p));
    publisher.setDeckProjection(
      projectDeckState(deck([card("a", { componentId: "text" })], [pane("p1", ["a"])])),
    );
    publisher.setFileBlock("a", fileBlock("a"));
    await settle();
    publisher.clearFileBlock("a");
    await settle();
    expect(posted[1].file).toBeNull();
  });

  test("posts again when the projection actually changes", async () => {
    const posted: MenuStatePayload[] = [];
    const publisher = new HostMenuStatePublisher((p) => posted.push(p));
    publisher.setDeckProjection(
      projectDeckState(deck([card("a")], [pane("p1", ["a"])])),
    );
    await settle();
    publisher.setDeckProjection(
      projectDeckState(deck([card("a"), card("b")], [pane("p1", ["a", "b"])])),
    );
    await settle();
    expect(posted).toHaveLength(2);
    expect(posted[1].panes[0].cardCount).toBe(2);
  });

  test("the payload carries an all-disabled edit block by default", async () => {
    const posted: MenuStatePayload[] = [];
    const publisher = new HostMenuStatePublisher((p) => posted.push(p));
    publisher.setDeckProjection(projectDeckState(deck([card("a")], [pane("p1", ["a"])])));
    await settle();
    expect(posted[0].edit).toEqual(EMPTY_EDIT_CAPABILITIES);
  });

  test("setEditCapabilities rides the payload and flips on change", async () => {
    const posted: MenuStatePayload[] = [];
    const publisher = new HostMenuStatePublisher((p) => posted.push(p));
    publisher.setDeckProjection(projectDeckState(deck([card("a")], [pane("p1", ["a"])])));
    const caps: MenuStateEditBlock = { ...EMPTY_EDIT_CAPABILITIES, copy: true, selectAll: true };
    publisher.setEditCapabilities(caps);
    await settle();
    expect(posted).toHaveLength(1);
    expect(posted[0].edit).toEqual(caps);

    // Same caps again → suppressed; a changed cap → new post.
    publisher.setEditCapabilities({ ...caps });
    await settle();
    expect(posted).toHaveLength(1);
    publisher.setEditCapabilities({ ...caps, paste: true });
    await settle();
    expect(posted).toHaveLength(2);
    expect(posted[1].edit.paste).toBe(true);
  });
});

describe("computeEditCapabilities", () => {
  /** A chain stub that handles exactly the given actions. */
  function chainHandling(...handled: string[]) {
    const set = new Set<string>(handled);
    return { validateAction: (action: string) => set.has(action) };
  }

  test("maps each edit action to the chain's validateAction", () => {
    const caps = computeEditCapabilities(
      chainHandling(TUG_ACTIONS.COPY, TUG_ACTIONS.SELECT_ALL),
    );
    expect(caps.copy).toBe(true);
    expect(caps.selectAll).toBe(true);
    expect(caps.cut).toBe(false);
    expect(caps.paste).toBe(false);
    expect(caps.undo).toBe(false);
    expect(caps.redo).toBe(false);
    expect(caps.find).toBe(false);
  });

  test("undo/redo follow the focused editor's depth-gated validateAction", () => {
    // An editor that handles UNDO/REDO but whose history holds only an
    // undoable step (depth-gated validator: undo yes, redo no).
    const caps = computeEditCapabilities(
      chainHandling(TUG_ACTIONS.UNDO),
    );
    expect(caps.undo).toBe(true);
    expect(caps.redo).toBe(false);
  });

  test("nothing focused → every capability is false", () => {
    expect(computeEditCapabilities(chainHandling())).toEqual(EMPTY_EDIT_CAPABILITIES);
  });

  test("a find-capable surface enables the find items", () => {
    const caps = computeEditCapabilities(
      chainHandling(TUG_ACTIONS.FIND, TUG_ACTIONS.FIND_NEXT, TUG_ACTIONS.FIND_PREVIOUS),
    );
    expect(caps.find).toBe(true);
    expect(caps.findNext).toBe(true);
    expect(caps.findPrevious).toBe(true);
  });
});

describe("edit-caps refresher registry", () => {
  test("requestMenuStateRefresh invokes the registered refresher; clearing stops it", () => {
    let calls = 0;
    registerMenuCapsRefresher(() => {
      calls += 1;
    });
    requestMenuStateRefresh();
    expect(calls).toBe(1);
    registerMenuCapsRefresher(null);
    requestMenuStateRefresh(); // no registered refresher → no-op
    expect(calls).toBe(1);
  });
});

describe("bodyMenuPayload", () => {
  test("posts the key card's own gates and never a deck-count item's, whose modal gate is the shell's", () => {
    const payload = {
      selectionActive: true,
      commands: {
        "edit.copy": { enabled: true },
        "file.openQuickly": { enabled: true },
        "file.newTextCard": { enabled: true },
        "view.slotSplit": { enabled: true },
      },
    } as unknown as MenuStatePayload;
    expect(Object.keys(bodyMenuPayload(payload).commands)).toEqual(["edit.copy", "view.slotSplit"]);
  });

  test("over a deck with nothing selected, posts no gates and an empty edit block, and keeps its blocks", () => {
    const session = { cardId: "c" };
    const payload = {
      selectionActive: false,
      session,
      edit: { ...EMPTY_EDIT_CAPABILITIES, undo: true, copy: true },
      commands: { "edit.copy": { enabled: true }, "view.slotSplit": { enabled: true } },
    } as unknown as MenuStatePayload;
    const posted = bodyMenuPayload(payload);
    expect(posted.commands).toEqual({});
    expect(posted.edit).toEqual(EMPTY_EDIT_CAPABILITIES);
    expect(posted.session as unknown).toBe(session);
  });
});

describe("computeFileMenuGates (Spec S02)", () => {
  const base: MenuStateFileBlock = {
    cardId: "c",
    mode: "manual",
    dirty: false,
    untitled: false,
    readOnly: false,
    hasPath: true,
    conflict: false,
  };

  test("automatic-mode Save stays enabled even when clean (no-beep guard)", () => {
    expect(computeFileMenuGates({ ...base, mode: "automatic" }).save).toBe(true);
  });

  test("a clean titled manual card disables Save", () => {
    expect(computeFileMenuGates(base).save).toBe(false);
  });

  test("a dirty or untitled manual card enables Save", () => {
    expect(computeFileMenuGates({ ...base, dirty: true }).save).toBe(true);
    expect(computeFileMenuGates({ ...base, untitled: true, hasPath: false }).save).toBe(true);
  });

  test("read-only disables Save in either mode", () => {
    expect(computeFileMenuGates({ ...base, mode: "automatic", readOnly: true }).save).toBe(false);
    expect(computeFileMenuGates({ ...base, dirty: true, readOnly: true }).save).toBe(false);
  });

  test("a conflict disables automatic Save but keeps manual Save live", () => {
    // Automatic: flush no-ops on conflict, so an enabled Save would be a
    // live shortcut to a stub. Manual: Save is the re-entry to the conflict
    // sheet after a Cancel — gating it off would strand Save Anyway.
    expect(computeFileMenuGates({ ...base, mode: "automatic", conflict: true }).save).toBe(false);
    expect(computeFileMenuGates({ ...base, dirty: true, conflict: true }).save).toBe(true);
    expect(computeFileMenuGates({ ...base, conflict: true }).save).toBe(true);
    expect(
      computeFileMenuGates({ ...base, conflict: true, readOnly: true }).save,
    ).toBe(false);
  });

  test("Revert needs dirty + a path; Reload needs a path", () => {
    expect(computeFileMenuGates(base).revert).toBe(false);
    expect(computeFileMenuGates({ ...base, dirty: true }).revert).toBe(true);
    expect(computeFileMenuGates({ ...base, dirty: true, hasPath: false }).revert).toBe(false);
    expect(computeFileMenuGates(base).reload).toBe(true);
    expect(computeFileMenuGates({ ...base, hasPath: false }).reload).toBe(false);
  });

  test("Save As… and Save a Copy… are always enabled for a bound card", () => {
    const gates = computeFileMenuGates(base);
    expect(gates.saveAs).toBe(true);
    expect(gates.saveACopy).toBe(true);
  });
});

// Last in the file: it installs the module's body publisher, which the
// module-level publish functions then speak to.
describe("initBodyHostMenuState", () => {
  test("the slot rows a body posts follow the shell's slot fact", () => {
    // A body page's deck is its one card, standing in no slot, so the fact it
    // could compute for itself is always `null`. The slot rows route to the
    // first responder, so the body's gates for them are posted over the
    // shell's while its card is key — and they used to read that `null`,
    // which put Split or Stack Slot and the four Move Card rows dark, under
    // their neutral title, whenever a content card had the keyboard.
    const posted: Record<string, { enabled?: boolean; title?: string }>[] = [];
    const host = globalThis as { webkit?: unknown };
    const before = host.webkit;
    host.webkit = {
      messageHandlers: {
        menuState: {
          postMessage: (raw: string) => posted.push(JSON.parse(raw).commands),
        },
      },
    };
    try {
      const state: DeckState = {
        ...deck([card("a")], [pane("p1", ["a"])]),
        activePaneId: "p1",
      };
      const oneCard = {
        subscribe: () => () => {},
        getSnapshot: () => state,
      } as unknown as CardDeck;
      initBodyHostMenuState(oneCard, null);
      applyShellMenuFacts({
        projection: projectDeckState(state),
        focusTravel: null,
        focusTrail: null,
        slot: { mode: "split", canMoveUp: false, canMoveDown: true, canEqualize: true },
      });
      const gates = posted[posted.length - 1];
      expect(gates["view.slotSplit"]).toMatchObject({ enabled: true, title: "Stack Slot" });
      expect(gates["view.slotMoveDown"]?.enabled).toBe(true);
      expect(gates["view.slotMoveUp"]?.enabled).toBe(false);
      expect(gates["view.equalizeHeights"]?.enabled).toBe(true);
      // With no trail fact from the shell, Back and Forward are dark.
      expect(gates["go.back"]?.enabled).toBe(false);
      expect(gates["go.forward"]?.enabled).toBe(false);
      applyShellMenuFacts({
        projection: projectDeckState(state),
        focusTravel: null,
        focusTrail: { back: true, forward: false },
        slot: null,
      });
      const walked = posted[posted.length - 1];
      expect(walked["go.back"]?.enabled).toBe(true);
      expect(walked["go.forward"]?.enabled).toBe(false);
    } finally {
      host.webkit = before;
    }
  });
});
