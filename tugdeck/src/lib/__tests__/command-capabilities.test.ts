/**
 * `computeCommandCapabilities` — the registry's projection into the host's
 * per-item menu gates.
 *
 * The projection's whole job is to ask each command the question its own
 * routing implies: a first-responder command is validated from the first
 * responder, a key-card command from the key card's content responder, and a
 * command carrying its own predicate is validated by that predicate and
 * nothing else. Getting the walk wrong is invisible in a type checker and
 * shows up as a menu item lit by a responder that will never receive the
 * dispatch.
 *
 * Real `ResponderChainManager`, real registrations; the entries are local so
 * a table edit can't quietly rewrite what these assert.
 */

import { describe, expect, test } from "bun:test";

import { ResponderChainManager } from "../../components/tugways/responder-chain";
import { TUG_ACTIONS } from "@/lib/action-vocabulary";
import type {
  CommandEntry,
  CommandMenuFacts,
  CommandValidationSource,
} from "../../components/tugways/command-registry";
import { COMMANDS, EMPTY_MENU_FACTS } from "../../components/tugways/command-registry";
import { computeCommandCapabilities } from "../host-menu-state";

/**
 * The two halves a predicate reads, joined the way the publisher joins them
 * at flush time: the live chain, and the published menu facts.
 */
function source(
  chain: ResponderChainManager,
  facts: Partial<CommandMenuFacts> = {},
): CommandValidationSource {
  return {
    validateAction: (action) => chain.validateAction(action),
    validateActionInKeyCard: (action) => chain.validateActionInKeyCard(action),
    queryActionState: (action) => chain.queryActionState(action),
    queryActionStateInKeyCard: (action) => chain.queryActionStateInKeyCard(action),
    menu: { ...EMPTY_MENU_FACTS, ...facts },
  };
}

describe("computeCommandCapabilities", () => {
  test("a first-responder entry reflects the chain's validateAction", () => {
    const entries: CommandEntry[] = [
      {
        id: TUG_ACTIONS.SAVE,
        title: "Save",
        routing: "first-responder",
        menuItemId: "file.save",
        mirrored: true,
      },
    ];
    const chain = new ResponderChainManager();
    let canSave = false;
    chain.register({
      id: "editor",
      parentId: null,
      actions: { [TUG_ACTIONS.SAVE]: () => {} },
      validateAction: () => canSave,
    });
    chain.makeFirstResponder("editor");

    expect(computeCommandCapabilities(source(chain), entries)["file.save"].enabled).toBe(false);
    canSave = true;
    expect(computeCommandCapabilities(source(chain), entries)["file.save"].enabled).toBe(true);
  });

  test("an unhandled action leaves its item disabled", () => {
    const entries: CommandEntry[] = [
      {
        id: TUG_ACTIONS.SAVE,
        title: "Save",
        routing: "first-responder",
        menuItemId: "file.save",
        mirrored: true,
      },
    ];
    const chain = new ResponderChainManager();
    chain.register({ id: "canvas", parentId: null, actions: {} });
    chain.makeFirstResponder("canvas");

    expect(computeCommandCapabilities(source(chain), entries)["file.save"].enabled).toBe(false);
  });

  test("a key-card entry asks the key-card walk, not the first responder", () => {
    // The first responder would happily answer yes. A key-card-routed
    // command must not borrow that answer: with no key card there is no
    // content responder to ask, so the item is disabled.
    const entries: CommandEntry[] = [
      {
        id: TUG_ACTIONS.INTERRUPT_SESSION,
        title: "Stop",
        routing: "key-card",
        menuItemId: "session.stop",
        mirrored: true,
      },
    ];
    const chain = new ResponderChainManager();
    chain.register({
      id: "focused",
      parentId: null,
      actions: { [TUG_ACTIONS.INTERRUPT_SESSION]: () => {} },
      validateAction: () => true,
    });
    chain.makeFirstResponder("focused");

    expect(chain.validateAction(TUG_ACTIONS.INTERRUPT_SESSION)).toBe(true);
    expect(computeCommandCapabilities(source(chain), entries)["session.stop"].enabled).toBe(false);
  });

  test("an explicit predicate wins over the chain walk", () => {
    const entries: CommandEntry[] = [
      {
        id: "next-theme",
        title: "Next Theme",
        routing: "registry",
        menuItemId: "view.nextTheme",
        mirrored: true,
        validate: () => false,
      },
    ];
    const chain = new ResponderChainManager();
    expect(computeCommandCapabilities(source(chain), entries)["view.nextTheme"].enabled).toBe(false);
  });

  test("Apply To All Workspaces is enabled only while some workspace's theme differs", () => {
    // The shipped entry, so the predicate under test is the one the menu gets.
    const chain = new ResponderChainManager();
    const gate = (facts: Partial<CommandMenuFacts>) =>
      computeCommandCapabilities(source(chain, facts), COMMANDS)[
        "view.applyThemeToAllWorkspaces"
      ];
    expect(gate({ spaceThemesDiffer: false }).enabled).toBe(false);
    expect(gate({ spaceThemesDiffer: true }).enabled).toBe(true);
  });

  test("a registry-routed entry with no predicate is enabled", () => {
    // There is no responder to ask and no predicate to consult; an entry
    // that publishes a gate at all has to answer something, and "available"
    // is the answer that matches an unconditional command.
    const entries: CommandEntry[] = [
      {
        id: "open-quickly",
        title: "Open Quickly",
        routing: "registry",
        menuItemId: "file.openQuickly",
        mirrored: true,
      },
    ];
    const chain = new ResponderChainManager();
    expect(computeCommandCapabilities(source(chain), entries)["file.openQuickly"].enabled).toBe(true);
  });

  test("state narrows to a boolean; a value string does not ride the wire", () => {
    const currentWidth = "comfy";
    const entries: CommandEntry[] = [
      {
        id: `${TUG_ACTIONS.SET_PANE_WIDTH}:comfy`,
        title: "Comfy",
        routing: "key-card",
        action: TUG_ACTIONS.SET_PANE_WIDTH,
        payload: "comfy",
        menuItemId: "window.paneWidth.comfy",
        mirrored: true,
        state: () => currentWidth === "comfy",
      },
      {
        id: `${TUG_ACTIONS.SET_PANE_WIDTH}:wide`,
        title: "Wide",
        routing: "key-card",
        action: TUG_ACTIONS.SET_PANE_WIDTH,
        payload: "wide",
        menuItemId: "window.paneWidth.wide",
        mirrored: true,
        // The wider return type the hook keeps for off-menu readers: a
        // value, not a check state. The mirror drops it rather than
        // coercing it into a checkmark.
        state: () => currentWidth,
      },
    ];
    const chain = new ResponderChainManager();
    const gates = computeCommandCapabilities(source(chain), entries);

    expect(gates["window.paneWidth.comfy"].state).toBe(true);
    expect(gates["window.paneWidth.wide"].state).toBeUndefined();
  });

  test("a dynamic title rides the gate, and its absence leaves the item's own", () => {
    const entries: CommandEntry[] = [
      {
        id: TUG_ACTIONS.TOGGLE_CHANGES_VIEW,
        title: "Show Changes",
        routing: "key-card",
        menuItemId: "session.toggleChanges",
        mirrored: true,
        dynamicTitle: () => "Hide Changes",
      },
      {
        id: TUG_ACTIONS.TOGGLE_HISTORY_VIEW,
        title: "Show History",
        routing: "key-card",
        menuItemId: "session.toggleHistory",
        mirrored: true,
      },
    ];
    const chain = new ResponderChainManager();
    const gates = computeCommandCapabilities(source(chain), entries);

    expect(gates["session.toggleChanges"].title).toBe("Hide Changes");
    expect(gates["session.toggleHistory"].title).toBeUndefined();
  });

  test("only mirrored, non-parameterized entries with a menu item are published", () => {
    const entries: CommandEntry[] = [
      // Not mirrored: its enablement still belongs to a hand-rolled tier.
      { id: "a", title: "A", routing: "registry", menuItemId: "menu.a" },
      // Mirrored but parameterized: rebuilt at menu-open time, outside the
      // static mirror by construction.
      {
        id: "set-theme",
        title: "Theme",
        routing: "registry",
        menuItemId: "view.theme",
        parameterized: true,
        mirrored: true,
      },
      // Mirrored with no menu item: nothing to key a gate by.
      { id: "c", title: "C", routing: "registry", mirrored: true, internal: true },
      { id: "d", title: "D", routing: "registry", menuItemId: "menu.d", mirrored: true },
    ];
    const chain = new ResponderChainManager();

    expect(Object.keys(computeCommandCapabilities(source(chain), entries))).toEqual(["menu.d"]);
  });

  test("the shipped table's session gates follow the frontmost card's state", () => {
    const chain = new ResponderChainManager();
    const idle = {
      sessionBound: true,
      canInterrupt: false,
      canChangeSettings: true,
      permissionMode: "plan",
      aiSummary: "Opus 5 · High · Plan",
      hasAssistantMessage: false,
      hasTurns: false,
      changesVisible: false,
      historyVisible: false,
      commitReady: false,
      hasCustomName: false,
      hasArc: false, engine: "claude", engineUnavailable: {},
    };

    // No session card frontmost: the whole Session surface is dark.
    const none = computeCommandCapabilities(source(chain));
    expect(none["session.stop"].enabled).toBe(false);
    expect(none["session.focusPrompt"].enabled).toBe(false);
    expect(none["session.rewind"].enabled).toBe(false);

    // A bound, idle session: the composer and the AI item are live, Stop is
    // not (nothing to interrupt), and Rewind has nowhere to go.
    const bound = computeCommandCapabilities(
      source(chain, { sessionCardFrontmost: true, session: idle }),
    );
    expect(bound["session.focusPrompt"].enabled).toBe(true);
    expect(bound["session.stop"].enabled).toBe(false);
    expect(bound["session.rewind"].enabled).toBe(false);
    expect(bound["session.ai"].enabled).toBe(true);
    // The menu item is a state display, not just a door: the gate carries the
    // same summary the chip shows.
    expect(bound["session.ai"].title).toBe("AI: Opus 5 · High · Plan…");

    // Mid-turn: Stop lights, and the AI item goes dark so a settings change
    // cannot race the running turn — the honest gate, where the AI Model… item
    // it replaces stayed enabled and bounced after the fact.
    const running = computeCommandCapabilities(
      source(chain, {
        sessionCardFrontmost: true,
        session: { ...idle, canInterrupt: true, canChangeSettings: false, hasTurns: true },
      }),
    );
    expect(running["session.stop"].enabled).toBe(true);
    expect(running["session.ai"].enabled).toBe(false);
    expect(running["session.rewind"].enabled).toBe(true);

    // With no summary published yet, the gate carries NO title, so the Swift
    // item's static "AI Settings…" stands rather than being overwritten with
    // a stub.
    const unpublished = computeCommandCapabilities(
      source(chain, {
        sessionCardFrontmost: true,
        session: { ...idle, aiSummary: "" },
      }),
    );
    expect(unpublished["session.ai"].title).toBeUndefined();
  });

  test("the Show/Hide verbs follow the Shade's live visibility", () => {
    const chain = new ResponderChainManager();
    const session = {
      sessionBound: true,
      canInterrupt: false,
      canChangeSettings: true,
      permissionMode: "default",
      aiSummary: "Opus 5 · High · Default",
      hasAssistantMessage: false,
      hasTurns: false,
      changesVisible: false,
      historyVisible: true,
      commitReady: false,
      hasCustomName: false,
      hasArc: false, engine: "claude", engineUnavailable: {},
    };
    const gates = computeCommandCapabilities(
      source(chain, { sessionCardFrontmost: true, session }),
    );

    expect(gates["session.toggleChanges"].title).toBe("Show Session Changes");
    expect(gates["session.toggleHistory"].title).toBe("Hide Commit History");
  });


  test("AI Engine checks the running engine and darkens one that cannot be chosen, saying why", () => {
    const chain = new ResponderChainManager();
    const session = {
      sessionBound: true,
      canInterrupt: false,
      canChangeSettings: true,
      permissionMode: "default",
      aiSummary: "",
      hasAssistantMessage: false,
      hasTurns: false,
      changesVisible: false,
      historyVisible: false,
      commitReady: false,
      hasCustomName: false,
      hasArc: false,
      engine: "claude",
      engineUnavailable: {} as Record<string, string>,
    };
    const gatesFor = (over: Partial<typeof session>) =>
      computeCommandCapabilities(
        source(chain, { sessionCardFrontmost: true, session: { ...session, ...over } }),
      );

    // Both engines ready: the running one checked, the other offered.
    const ready = gatesFor({});
    expect(ready["session.engine.claude"]).toMatchObject({ enabled: true, state: true, title: "Claude Code" });
    expect(ready["session.engine.codex"]).toMatchObject({ enabled: true, state: false, title: "OpenAI Codex" });

    // Codex not ready: its row is dark and its title carries the reason.
    const signedOut = gatesFor({ engineUnavailable: { codex: "Log in" } });
    expect(signedOut["session.engine.codex"]).toMatchObject({
      enabled: false,
      state: false,
      title: "OpenAI Codex (Log in)",
    });
    expect(signedOut["session.engine.claude"].enabled).toBe(true);

    // A session already on Codex keeps its row whatever the gate says: it
    // is the check mark, and Claude Code is the way back.
    const onCodex = gatesFor({ engine: "codex", engineUnavailable: { codex: "Log in" } });
    expect(onCodex["session.engine.codex"]).toMatchObject({ enabled: true, state: true, title: "OpenAI Codex" });
    expect(onCodex["session.engine.claude"]).toMatchObject({ enabled: true, state: false });

    // A turn in flight darkens both, as it does every session setting.
    const midTurn = gatesFor({ canChangeSettings: false });
    expect(midTurn["session.engine.claude"].enabled).toBe(false);
    expect(midTurn["session.engine.codex"].enabled).toBe(false);
  });

  test("Fold Card says what the gesture will do, and follows the pane's fact", () => {
    // The fold is the pane's ([B05]), so the item is gated and titled by the
    // pane-level `cardFold` fact rather than by any card's block: live over
    // a Text card exactly as over a bound Session card, and dark where the
    // fact is null — nothing selected, a rail, or an unbound Session card,
    // which the publisher narrows to null because the picker is the whole
    // of it.
    const chain = new ResponderChainManager();

    const open = computeCommandCapabilities(
      source(chain, { cardFold: { folded: false } }),
    );
    expect(open["view.foldCard"].enabled).toBe(true);
    expect(open["view.foldCard"].title).toBe("Fold Card");

    const folded = computeCommandCapabilities(
      source(chain, { cardFold: { folded: true } }),
    );
    expect(folded["view.foldCard"].enabled).toBe(true);
    expect(folded["view.foldCard"].title).toBe("Unfold Card");

    const dark = computeCommandCapabilities(source(chain, { cardFold: null }));
    expect(dark["view.foldCard"].enabled).toBe(false);
  });

  test("Unname is enabled only when there is a name to clear", () => {
    // A menu item that does nothing is its own small lie, so the gate is the
    // fact rather than the surface's presence.
    const chain = new ResponderChainManager();
    const session = {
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
      hasArc: false, engine: "claude", engineUnavailable: {},
    };

    const unnamed = computeCommandCapabilities(
      source(chain, { sessionCardFrontmost: true, session }),
    );
    expect(unnamed["session.unname"].enabled).toBe(false);

    const named = computeCommandCapabilities(
      source(chain, {
        sessionCardFrontmost: true,
        session: { ...session, hasCustomName: true },
      }),
    );
    expect(named["session.unname"].enabled).toBe(true);

    // No session card frontmost at all: nothing to unname.
    const dark = computeCommandCapabilities(
      source(chain, { sessionCardFrontmost: false, session: null }),
    );
    expect(dark["session.unname"].enabled).toBe(false);
  });

  test("the deck gates follow pane shape, including the deselected-deck hatch", () => {
    const chain = new ResponderChainManager();

    // One pane, one card, selected: nowhere to navigate, nothing to close all
    // of, and no stack to rotate.
    const single = computeCommandCapabilities(
      source(chain, {
        paneCount: 1,
        focusedPaneCardCount: 1,
        visibleCardCount: 1,
        focusedPaneActiveCardClosable: true,
        selectionActive: true,
        stackDepth: 1,
      }),
    );
    expect(single["file.closeCard"].enabled).toBe(true);
    expect(single["file.closeAllCardTabs"].enabled).toBe(false);
    expect(single["go.nextCard"].enabled).toBe(false);
    expect(single["go.nextCardInStack"].enabled).toBe(false);
    expect(single["go.revealStack"].enabled).toBe(false);

    // Same deck, deselected by a canvas click: navigation stays live so the
    // user can re-enter a card without the mouse.
    const deselected = computeCommandCapabilities(
      source(chain, {
        paneCount: 1,
        focusedPaneCardCount: 0,
        visibleCardCount: 1,
        selectionActive: false,
        stackDepth: 0,
      }),
    );
    expect(deselected["go.nextCard"].enabled).toBe(true);
    // The stack items take no such hatch: they act on a specific pane's
    // stack, and there is no such pane.
    expect(deselected["go.nextCardInStack"].enabled).toBe(false);
    expect(deselected["go.previousCardInStack"].enabled).toBe(false);
    expect(deselected["go.revealStack"].enabled).toBe(false);
  });

  test("the split row names the verb the next press performs", () => {
    const chain = new ResponderChainManager();

    // No slot resolves — a free deck, or nothing selected. The row is dark,
    // and it keeps the neutral pair rather than naming a verb it would not
    // perform. A dark row promising "Split Slot" is a lie the user can read.
    const none = computeCommandCapabilities(source(chain, { slot: null }));
    expect(none["view.slotSplit"].enabled).toBe(false);
    expect(none["view.slotSplit"].title).toBe("Split or Stack Slot");

    // A stacked place, one card deep. It is ENABLED: splitting a slot that
    // holds one card is a legal act that arms the place for the card arriving
    // next, and the pane badge has always offered it. The row was gated on a
    // second member and went dark exactly where the badge said "press to
    // split it" — the two surfaces contradicting each other over one slot.
    const stacked = computeCommandCapabilities(
      source(chain, {
        slot: {
          mode: "stack",
          canMoveUp: false,
          canMoveDown: false,
          canEqualize: false,
        },
      }),
    );
    expect(stacked["view.slotSplit"].enabled).toBe(true);
    expect(stacked["view.slotSplit"].title).toBe("Split Slot");
    // The travel rows are NOT loosened with it: a lone member really has
    // nowhere to go, and that refusal is what `disabledChord: "keep"` beeps.
    expect(stacked["view.slotMoveUp"].enabled).toBe(false);
    expect(stacked["view.slotMoveDown"].enabled).toBe(false);
    // A stack has no division, so Equalize Heights is dark over it.
    expect(stacked["view.equalizeHeights"].enabled).toBe(false);

    // The same row over a split place, saying the way back.
    const split = computeCommandCapabilities(
      source(chain, {
        slot: {
          mode: "split",
          canMoveUp: true,
          canMoveDown: false,
          canEqualize: true,
        },
      }),
    );
    expect(split["view.slotSplit"].enabled).toBe(true);
    expect(split["view.slotSplit"].title).toBe("Stack Slot");
    expect(split["view.slotMoveUp"].enabled).toBe(true);
    expect(split["view.slotMoveDown"].enabled).toBe(false);
    expect(split["view.equalizeHeights"].enabled).toBe(true);
  });

  test("Equalize All Heights is gated on the deck's count, not the selection", () => {
    const chain = new ResponderChainManager();
    const none = computeCommandCapabilities(source(chain));
    expect(none["view.equalizeAllHeights"].enabled).toBe(false);
    // No selection resolves (`slot: null`) and the row is still live: the
    // verb is about every slot on the deck.
    const some = computeCommandCapabilities(
      source(chain, { slot: null, equalizableSlots: 2 }),
    );
    expect(some["view.equalizeAllHeights"].enabled).toBe(true);
    expect(some["view.equalizeHeights"].enabled).toBe(false);
  });

  test("the card-width radio checks the stamped preset, and none at a dragged width", () => {
    const chain = new ResponderChainManager();

    // A rail, or nothing selected: no pane has a preset to set.
    const unsettable = computeCommandCapabilities(source(chain, { cardWidth: null }));
    expect(unsettable["view.cardWidth.slim"].enabled).toBe(false);
    expect(unsettable["view.cardWidth.comfy"].enabled).toBe(false);
    expect(unsettable["view.cardWidth.wide"].enabled).toBe(false);

    const comfy = computeCommandCapabilities(
      source(chain, { cardWidth: { preset: "comfy" } }),
    );
    expect(comfy["view.cardWidth.slim"].enabled).toBe(true);
    expect(comfy["view.cardWidth.slim"].state).toBe(false);
    expect(comfy["view.cardWidth.comfy"].state).toBe(true);
    expect(comfy["view.cardWidth.wide"].state).toBe(false);

    // Dragged to a width of its own: still settable, but no row claims the
    // check — the settled control shows what the geometry holds.
    const custom = computeCommandCapabilities(
      source(chain, { cardWidth: { preset: null } }),
    );
    expect(custom["view.cardWidth.comfy"].enabled).toBe(true);
    expect(custom["view.cardWidth.slim"].state).toBe(false);
    expect(custom["view.cardWidth.comfy"].state).toBe(false);
    expect(custom["view.cardWidth.wide"].state).toBe(false);
  });

  test("a sidebar row's mark is the toggle's three-rung ladder, read back", () => {
    const chain = new ResponderChainManager();
    const jots = (facts: Parameters<typeof source>[1]) =>
      computeCommandCapabilities(source(chain, facts));

    // Hidden: the empty mark, the row still live (it has a card to show),
    // and the side pair dark, because there is nothing standing to move.
    const hidden = jots({
      sidebars: {
        jots: { showing: false, side: "right", pinned: true, focused: false },
      },
    });
    expect(hidden["view.sidebar.jots.show"].enabled).toBe(true);
    expect(hidden["view.sidebar.jots.show"].state).toBe(false);
    expect(hidden["view.sidebar.jots.show"].title).toBe("Show Jots");
    expect(hidden["view.sidebar.jots.left"].enabled).toBe(false);
    expect(hidden["view.sidebar.jots.right"].enabled).toBe(false);

    // Showing without the keyboard: the plain check, and the next click
    // brings the keyboard rather than taking the card away.
    const showing = jots({
      sidebars: {
        jots: { showing: true, side: "right", pinned: true, focused: false },
      },
    });
    expect(showing["view.sidebar.jots.show"].state).toBe(true);
    expect(showing["view.sidebar.jots.show"].title).toBe("Activate Jots");
    expect(showing["view.sidebar.jots.left"].enabled).toBe(true);
    expect(showing["view.sidebar.jots.left"].state).toBe(false);
    expect(showing["view.sidebar.jots.right"].state).toBe(true);

    // Showing and holding it: the mixed mark — the reading a two-state check
    // could not tell from the one above, and the rung where a click hides.
    const focused = jots({
      sidebars: {
        jots: { showing: true, side: "left", pinned: true, focused: true },
      },
    });
    expect(focused["view.sidebar.jots.show"].state).toBe("mixed");
    expect(focused["view.sidebar.jots.show"].title).toBe("Hide Jots");
    expect(focused["view.sidebar.jots.left"].state).toBe(true);
    expect(focused["view.sidebar.jots.right"].state).toBe(false);

    // A fact that names no sidebar card at all reads as hidden rather than
    // throwing, so a row is never left with no answer.
    const unknown = computeCommandCapabilities(source(chain));
    expect(unknown["view.sidebar.overview.show"].state).toBe(false);
    expect(unknown["view.sidebar.overview.left"].enabled).toBe(false);
  });

  test("the sidebars row names the verb the next press performs", () => {
    const chain = new ResponderChainManager();
    const rows = (facts: Parameters<typeof source>[1]) =>
      computeCommandCapabilities(source(chain, facts));

    // Nothing standing on either side: the next press brings the rails back,
    // and the row says so. It is live either way — a deck with no rail
    // standing still has the last hide to undo.
    const none = rows({ sidebars: {} });
    expect(none["view.toggleSidebars"].enabled).toBe(true);
    expect(none["view.toggleSidebars"].title).toBe("Show Sidebars");

    // One card standing on a rail is enough: the verb is about the edges as a
    // whole, so any member on either side makes the next press a hide.
    const standing = rows({
      sidebars: {
        jots: { showing: true, side: "right", pinned: true, focused: false },
        overview: {
          showing: false,
          side: "left",
          pinned: true,
          focused: false,
        },
      },
    });
    expect(standing["view.toggleSidebars"].title).toBe("Hide Sidebars");

    // A sidebar card dragged loose is showing without standing on a rail.
    // Hide Sidebars would take nothing away from it, so the row must not
    // promise a hide — this is what `pinned` is read for.
    const loose = rows({
      sidebars: {
        jots: { showing: true, side: "right", pinned: false, focused: false },
      },
    });
    expect(loose["view.toggleSidebars"].title).toBe("Show Sidebars");
  });

  test("the Go to Slot row lights for the arrangement, not for the selection", () => {
    const chain = new ResponderChainManager();

    // Under fit — and on a deck with no imposition at all — nothing travels:
    // every anchor is inside the band already, so the whole row is dark.
    const still = computeCommandCapabilities(
      source(chain, { reachableSlots: 0 }),
    );
    for (let n = 1; n <= 6; n += 1) {
      expect(still[`go.goToSlot.${n}`].enabled).toBe(false);
    }

    // A three-up flow deck lights exactly its own three. Slot 4 is not a place
    // this arrangement has, and a row for a place that does not exist would be
    // a row that lies.
    const threeUp = computeCommandCapabilities(
      source(chain, { reachableSlots: 3 }),
    );
    expect(threeUp["go.goToSlot.1"].enabled).toBe(true);
    expect(threeUp["go.goToSlot.3"].enabled).toBe(true);
    expect(threeUp["go.goToSlot.4"].enabled).toBe(false);
    expect(threeUp["go.goToSlot.6"].enabled).toBe(false);

    // And it takes NONE of the selection gates the rows it used to stand
    // among take: centering moves the band, so a deselected deck can still be sent
    // to slot 3. This is the assertion that would catch someone "fixing" the
    // row by pairing it with `cardWidth`.
    const deselected = computeCommandCapabilities(
      source(chain, { reachableSlots: 3, selectionActive: false, cardWidth: null }),
    );
    expect(deselected["go.goToSlot.3"].enabled).toBe(true);
  });

  test("the save family follows the frontmost Text card's gates", () => {
    const chain = new ResponderChainManager();

    const noCard = computeCommandCapabilities(source(chain));
    expect(noCard["file.save"].enabled).toBe(false);
    expect(noCard["file.saveAs"].enabled).toBe(false);
    expect(noCard["file.revertToSaved"].enabled).toBe(false);

    const dirty = computeCommandCapabilities(
      source(chain, {
        fileGates: { save: true, saveAs: true, saveACopy: true, revert: true, reload: true },
      }),
    );
    expect(dirty["file.save"].enabled).toBe(true);
    expect(dirty["file.revertToSaved"].enabled).toBe(true);
  });

  describe("the chord half", () => {
    const gated: CommandEntry = {
      id: TUG_ACTIONS.NEXT_TURN,
      title: "Next Turn",
      routing: "first-responder",
      menuItemId: "go.nextTurn",
      mirrored: true,
      validate: (chain) => chain.menu.session?.hasTurns ?? false,
      disabledChord: "detach",
    };
    const kept: CommandEntry = { ...gated, disabledChord: "keep" };
    const spec = { keyEquivalent: "\u{F701}", command: true, option: true };
    const chords = { "go.nextTurn": spec };

    test("an item the keymap has not claimed keeps the host's literal", () => {
      const gates = computeCommandCapabilities(
        source(new ResponderChainManager()),
        [gated],
        {},
      );
      // Absent, not null: null would clear a key equivalent the host chose.
      expect("chord" in gates["go.nextTurn"]).toBe(false);
    });

    test("a claimed item carries the chord while its command is applicable", () => {
      const facts = {
        sessionCardFrontmost: true,
        session: {
          sessionBound: true,
          canInterrupt: false,
          canChangeSettings: true,
          permissionMode: "default",
          aiSummary: "Opus 5 · High · Default",
          hasAssistantMessage: true,
          hasTurns: true,
          changesVisible: false,
          historyVisible: false,
          commitReady: false,
          hasCustomName: false,
          hasArc: false, engine: "claude", engineUnavailable: {},
        },
      };
      const gates = computeCommandCapabilities(
        source(new ResponderChainManager(), facts),
        [gated],
        chords,
      );
      expect(gates["go.nextTurn"].chord).toEqual(spec);
    });

    test("a detaching command releases the chord when it dims", () => {
      // A chord on a dimmed item is eaten at the menu bar with a beep, so
      // detaching is the difference between "inapplicable here" and "dead".
      const gates = computeCommandCapabilities(
        source(new ResponderChainManager()),
        [gated],
        chords,
      );
      expect(gates["go.nextTurn"].enabled).toBe(false);
      expect(gates["go.nextTurn"].chord).toBeNull();
    });

    test("a keeping command holds the chord even when it dims", () => {
      const gates = computeCommandCapabilities(
        source(new ResponderChainManager()),
        [kept],
        chords,
      );
      expect(gates["go.nextTurn"].enabled).toBe(false);
      expect(gates["go.nextTurn"].chord).toEqual(spec);
    });

    test("chordActive releases the chord without dimming the item", () => {
      // Save As… is the shipped case: enabled and chordless are not the same
      // state, so the question the chord asks is its own.
      const entry: CommandEntry = {
        id: TUG_ACTIONS.SAVE_AS,
        title: "Save As…",
        routing: "first-responder",
        menuItemId: "file.saveAs",
        mirrored: true,
        validate: () => true,
        chordActive: (chain) => chain.menu.fileGates !== null,
      };
      const saveAsChord = { keyEquivalent: "s", command: true, shift: true };
      const gates = computeCommandCapabilities(
        source(new ResponderChainManager()),
        [entry],
        { "file.saveAs": saveAsChord },
      );
      expect(gates["file.saveAs"].enabled).toBe(true);
      expect(gates["file.saveAs"].chord).toBeNull();
    });
  });

  test("the shipped table publishes a gate for every item it has moved", () => {
    // Every mirrored entry in the real table must be keyed and answerable —
    // a mirrored entry that produced no gate would leave its item on a tier
    // that the same change deleted.
    const chain = new ResponderChainManager();
    const gates = computeCommandCapabilities(source(chain));
    const mirrored = COMMANDS.filter(
      (entry) =>
        entry.mirrored === true &&
        entry.menuItemId !== undefined &&
        entry.parameterized !== true,
    );

    for (const entry of mirrored) {
      expect(gates[entry.menuItemId as string], `${entry.id} publishes a gate`).toBeDefined();
      expect(gates[entry.menuItemId as string].enabled, `${entry.id} answers`).toBeBoolean();
    }

    // The rest of the block is chord-only: entries whose key equivalent the
    // keymap states while their enablement stays the host's. Each must say
    // nothing about enablement, or it would light an item its own tier gates.
    const chordOnly = Object.entries(gates).filter(
      ([id]) => !mirrored.some((entry) => entry.menuItemId === id),
    );
    for (const [id, gate] of chordOnly) {
      expect(gate.enabled, `${id} carries a chord and no verdict`).toBeUndefined();
      expect("chord" in gate, `${id} carries a chord`).toBe(true);
    }
  });

  describe("changesCardCount under an app modal", () => {
    // The wizards trap the web view and not the menu bar, so the commands
    // that would put a card on the deck have to read the fact themselves
    // ([B01], [B02]).
    const mirroredEntry: CommandEntry = {
      id: TUG_ACTIONS.CLOSE,
      title: "Close",
      routing: "first-responder",
      menuItemId: "file.closeCard",
      mirrored: true,
      changesCardCount: true,
      validate: (c) => c.menu.focusedPaneActiveCardClosable,
    };
    const bareEntry: CommandEntry = {
      id: TUG_ACTIONS.OPEN_FILE,
      title: "Open File…",
      routing: "first-responder",
      menuItemId: "file.openFile",
      changesCardCount: true,
    };

    test("a mirrored entry goes dark however its own predicate answers", () => {
      const chain = new ResponderChainManager();
      const open = source(chain, {
        focusedPaneActiveCardClosable: true,
        appModalOpen: false,
      });
      expect(computeCommandCapabilities(open, [mirroredEntry])["file.closeCard"].enabled).toBe(
        true,
      );

      const modal = source(chain, {
        focusedPaneActiveCardClosable: true,
        appModalOpen: true,
      });
      expect(computeCommandCapabilities(modal, [mirroredEntry])["file.closeCard"].enabled).toBe(
        false,
      );
    });

    test("an unmirrored entry gains a gate under the modal and none outside it", () => {
      // The whole safety argument for putting the flag on an entry with no
      // predicate: outside a modal it must publish NOTHING, or the host's own
      // tier is overridden by a default-true gate the entry never earned.
      const chain = new ResponderChainManager();
      const outside = computeCommandCapabilities(
        source(chain, { appModalOpen: false }),
        [bareEntry],
      );
      expect(outside["file.openFile"]).toBeUndefined();

      const inside = computeCommandCapabilities(
        source(chain, { appModalOpen: true }),
        [bareEntry],
      );
      expect(inside["file.openFile"].enabled).toBe(false);
    });

    test("the shipped table dims exactly the seven card-count items", () => {
      const chain = new ResponderChainManager();
      const gates = computeCommandCapabilities(source(chain, { appModalOpen: true }));
      const dark = Object.entries(gates)
        .filter(([, gate]) => gate.enabled === false)
        .map(([id]) => id);

      for (const id of [
        "file.newTextCard",
        "file.newCyclesCard",
        "file.openFile",
        "file.openQuickly",
        "file.openRecent.clear",
        "file.closeCard",
        "file.closeAllCardTabs",
      ]) {
        expect(dark, `${id} is dark under a modal`).toContain(id);
      }

      // And the ones the host still owns are not answered here — a gate
      // published for About or New Session would override the tier that
      // gates them on `frontendReady`.
      for (const id of ["app.about", "app.settings", "app.keyboardShortcuts", "file.newJot"]) {
        expect(gates[id]?.enabled, `${id} is the host's to answer`).toBeUndefined();
      }
    });
  });

  describe("the two wizards gate each other's doors", () => {
    // [B04]. Configure Tug… is not a card-count item — it opens a wizard, not
    // a card — so it carries its own predicate rather than the flag, and the
    // fact it reads is narrower than `appModalOpen`.
    test("Configure Tug… and Log Out… are dark only while UpdateTug holds the app", () => {
      const chain = new ResponderChainManager();

      const idle = computeCommandCapabilities(source(chain));
      expect(idle["app.configureTug"].enabled).toBe(true);
      expect(idle["app.logout"].enabled).toBe(true);

      const underUpdate = computeCommandCapabilities(
        source(chain, { appModalOpen: true, updateTugOpen: true }),
      );
      expect(underUpdate["app.configureTug"].enabled).toBe(false);
      expect(underUpdate["app.logout"].enabled).toBe(false);

      // Under some OTHER app modal — the setup wizard itself, or the version
      // gate — the item is not this rule's business. A predicate written
      // against `appModalOpen` would dim it here, which is the near miss this
      // pins against.
      const underSibling = computeCommandCapabilities(
        source(chain, { appModalOpen: true, updateTugOpen: false }),
      );
      expect(underSibling["app.configureTug"].enabled).toBe(true);
      expect(underSibling["app.logout"].enabled).toBe(true);
    });

    test("Check for Updates… publishes no gate at all", () => {
      // The reverse direction is a dropped request rather than a dark item,
      // and the proof is that the frontend says nothing about this item's
      // enablement in any state — the host's own tier keeps it, and keeps it
      // enabled ([B04]).
      const chain = new ResponderChainManager();
      for (const facts of [
        {},
        { appModalOpen: true, updateTugOpen: true },
        { appModalOpen: true, updateTugOpen: false },
      ]) {
        const gates = computeCommandCapabilities(source(chain, facts));
        expect(gates["app.checkForUpdates"]?.enabled).toBeUndefined();
      }
    });
  });
});
