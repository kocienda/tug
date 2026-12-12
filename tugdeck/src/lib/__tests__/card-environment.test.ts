/**
 * card-environment.test.ts — the subscriptions under the library's
 * environment hooks, driven through the real lifecycle classes over a fake
 * store, a fake page and a fake deck.
 *
 * What is held: a card's moments reach its delegate synchronously and only
 * for its own card; going away is delivered once, for a close or a page
 * unload; the delegate is read at the moment, so a swapped delegate is heard
 * without re-subscribing; the active reading follows activation; a fold is
 * passed on only when it changes; the app's eight moments reach theirs; and
 * the page's three visibilities read off the store's snapshot.
 */

import { describe, expect, test } from "bun:test";

import { AppLifecycle, type TugAppDelegate } from "@/lib/app-lifecycle";
import { BodyVisibilityStore, type DormantClock } from "@/lib/body-visibility-store";
import {
  cardActiveOf,
  observeAppEnvironment,
  observeCardActive,
  observeCardEnvironment,
  observeCardFold,
  observeTransientDismissal,
  pageVisibilityOf,
  type DismissalDispatch,
  type PageUnloadSource,
} from "@/lib/card-environment";
import { CardLifecycle, type CardLifecycleStore, type TugCardDelegate } from "@/lib/card-lifecycle";

function makeStore(): CardLifecycleStore & { firstResponder: string | null } {
  const state = { focused: null as string | null, firstResponder: null as string | null };
  return {
    get firstResponder() {
      return state.firstResponder;
    },
    set firstResponder(id: string | null) {
      state.firstResponder = id;
    },
    focusCard(id: string) {
      state.focused = id;
      state.firstResponder = id;
    },
    getFocusedCardId: () => state.focused,
    getFirstResponderCardId: () => state.firstResponder,
  };
}

function makePage(): PageUnloadSource & { unload(): void; listeners: number } {
  const listeners = new Set<() => void>();
  return {
    addEventListener: (_type, l) => void listeners.add(l),
    removeEventListener: (_type, l) => void listeners.delete(l),
    unload() {
      for (const l of [...listeners]) l();
    },
    get listeners() {
      return listeners.size;
    },
  };
}

function recorder(log: string[]): TugCardDelegate {
  return {
    cardDidActivate: (id) => log.push(`activate ${id}`),
    cardDidDeactivate: (id) => log.push(`deactivate ${id}`),
    cardDidMove: (id) => log.push(`move ${id}`),
    cardDidResize: (id) => log.push(`resize ${id}`),
    cardWillBeginDestruction: (id) => log.push(`gone ${id}`),
  };
}

describe("observeCardEnvironment", () => {
  test("delivers the did-phase moments a body receives, synchronously, for its own card", () => {
    const lifecycle = new CardLifecycle(makeStore());
    const log: string[] = [];
    observeCardEnvironment(lifecycle, "a", () => recorder(log), null);
    lifecycle.notifyCardDidActivate("a");
    lifecycle.notifyCardDidResize("a");
    lifecycle.notifyCardDidMove("a");
    lifecycle.notifyCardDidMove("b");
    lifecycle.notifyCardDidDeactivate("a");
    expect(log).toEqual(["activate a", "resize a", "move a", "deactivate a"]);
  });

  test("going away is delivered once, whether the card closes or the page unloads first", () => {
    const lifecycle = new CardLifecycle(makeStore());
    const page = makePage();
    const log: string[] = [];
    observeCardEnvironment(lifecycle, "a", () => recorder(log), page);
    page.unload();
    lifecycle.notifyCardWillBeginDestruction("a");
    page.unload();
    expect(log).toEqual(["gone a"]);
  });

  test("a card closing in the shell is going away too", () => {
    const lifecycle = new CardLifecycle(makeStore());
    const log: string[] = [];
    observeCardEnvironment(lifecycle, "a", () => recorder(log), makePage());
    lifecycle.notifyCardWillBeginDestruction("a");
    expect(log).toEqual(["gone a"]);
  });

  test("the delegate is read at the moment, and the unsubscribe removes the page listener", () => {
    const lifecycle = new CardLifecycle(makeStore());
    const page = makePage();
    const first: string[] = [];
    const second: string[] = [];
    let current = recorder(first);
    const unsubscribe = observeCardEnvironment(lifecycle, "a", () => current, page);
    lifecycle.notifyCardDidMove("a");
    current = recorder(second);
    lifecycle.notifyCardDidMove("a");
    unsubscribe();
    lifecycle.notifyCardDidMove("a");
    expect(first).toEqual(["move a"]);
    expect(second).toEqual(["move a"]);
    expect(page.listeners).toBe(0);
  });

  test("a delegate that throws does not stop the moment", () => {
    const lifecycle = new CardLifecycle(makeStore());
    const log: string[] = [];
    observeCardEnvironment(lifecycle, "a", () => ({ cardDidMove: () => { throw new Error("boom"); } }), null);
    observeCardEnvironment(lifecycle, "a", () => recorder(log), null);
    const error = console.error;
    console.error = () => {};
    try {
      lifecycle.notifyCardDidMove("a");
    } finally {
      console.error = error;
    }
    expect(log).toEqual(["move a"]);
  });
});

describe("observeCardActive", () => {
  test("follows the deck's first responder through activation and deactivation", () => {
    const store = makeStore();
    const lifecycle = new CardLifecycle(store);
    let changes = 0;
    observeCardActive(lifecycle, "a", () => changes++);
    expect(cardActiveOf(lifecycle, "a")).toBe(false);
    store.firstResponder = "a";
    lifecycle.notifyCardDidActivate("a");
    expect(cardActiveOf(lifecycle, "a")).toBe(true);
    store.firstResponder = "b";
    lifecycle.notifyCardDidDeactivate("a");
    expect(cardActiveOf(lifecycle, "a")).toBe(false);
    expect(changes).toBe(2);
  });
});

describe("observeCardFold", () => {
  test("passes on a fold and an unfold, and nothing else the deck announces", () => {
    const listeners = new Set<() => void>();
    const deck = { subscribe: (l: () => void) => (listeners.add(l), () => void listeners.delete(l)) };
    const announce = (): void => {
      for (const l of [...listeners]) l();
    };
    let folded = false;
    const seen: boolean[] = [];
    const unsubscribe = observeCardFold(deck, () => folded, (f) => seen.push(f));
    announce();
    folded = true;
    announce();
    announce();
    folded = false;
    announce();
    unsubscribe();
    folded = true;
    announce();
    expect(seen).toEqual([true, false]);
  });

  test("the fold at subscribe time is the baseline, not news", () => {
    const listeners = new Set<() => void>();
    const deck = { subscribe: (l: () => void) => (listeners.add(l), () => void listeners.delete(l)) };
    const seen: boolean[] = [];
    observeCardFold(deck, () => true, (f) => seen.push(f));
    for (const l of [...listeners]) l();
    expect(seen).toEqual([]);
  });
});

describe("observeAppEnvironment", () => {
  test("delivers all eight app moments to their methods, synchronously", () => {
    const lifecycle = new AppLifecycle();
    const log: string[] = [];
    const delegate: TugAppDelegate = {
      applicationWillBecomeActive: () => log.push("willBecomeActive"),
      applicationDidBecomeActive: () => log.push("didBecomeActive"),
      applicationWillResignActive: () => log.push("willResignActive"),
      applicationDidResignActive: () => log.push("didResignActive"),
      applicationWillHide: () => log.push("willHide"),
      applicationDidHide: () => log.push("didHide"),
      applicationWillUnhide: () => log.push("willUnhide"),
      applicationDidUnhide: () => log.push("didUnhide"),
    };
    const unsubscribe = observeAppEnvironment(lifecycle, () => delegate);
    lifecycle.notifyApplicationWillResignActive();
    lifecycle.notifyApplicationDidResignActive();
    lifecycle.notifyApplicationWillHide();
    lifecycle.notifyApplicationDidHide();
    lifecycle.notifyApplicationWillUnhide();
    lifecycle.notifyApplicationDidUnhide();
    lifecycle.notifyApplicationWillBecomeActive();
    lifecycle.notifyApplicationDidBecomeActive();
    unsubscribe();
    lifecycle.notifyApplicationDidResignActive();
    expect(log).toEqual([
      "willResignActive",
      "didResignActive",
      "willHide",
      "didHide",
      "willUnhide",
      "didUnhide",
      "willBecomeActive",
      "didBecomeActive",
    ]);
  });
});

describe("pageVisibilityOf", () => {
  test("reads shown, hidden and dormant off the body visibility store", () => {
    let now = 1_000;
    const timers: Array<() => void> = [];
    const clock: DormantClock = {
      now: () => now,
      setTimeout: (fire) => (timers.push(fire), timers.length),
      clearTimeout: () => {},
    };
    const store = new BodyVisibilityStore(clock, 100);
    expect(pageVisibilityOf(store.getSnapshot())).toBe("shown");
    store.apply({ shown: false, since: now });
    expect(pageVisibilityOf(store.getSnapshot())).toBe("hidden");
    now += 100;
    timers[timers.length - 1]?.();
    expect(pageVisibilityOf(store.getSnapshot())).toBe("dormant");
    store.apply({ shown: true, since: now });
    expect(pageVisibilityOf(store.getSnapshot())).toBe("dormant");
    store.wake();
    expect(pageVisibilityOf(store.getSnapshot())).toBe("shown");
  });
});

describe("observeTransientDismissal", () => {
  /**
   * The six surfaces that close on the shared contract, each with the
   * dispatch filter it passes: the dispatches it claims as its own. Every one
   * closes on the moments it did not hear before — a body's did-phase
   * deactivation, its card moving or folding, the app resigning — and on
   * foreign chain traffic, and none closes on its own dispatch.
   */
  const OWN = { sender: "own" };
  type Dispatch = DismissalDispatch & { readonly action?: string };
  const surfaces: Array<{ name: string; own: Dispatch | null; ignore?: (e: Dispatch) => boolean }> = [
    { name: "TugPopover", own: OWN, ignore: (e) => e.sender === "own" },
    { name: "popup menu (item blinking)", own: OWN, ignore: (e) => e.sender === "own" },
    { name: "TugEditorContextMenu (item blinking)", own: OWN, ignore: (e) => e.sender === "own" },
    { name: "TugTooltip", own: null },
    { name: "TugComboBox list", own: OWN, ignore: (e) => e.sender === "own" },
    { name: "editor completion list (Escape is its keymap's)", own: { action: "cancel-dialog" }, ignore: (e) => e.action === "cancel-dialog" },
  ];

  function rig(cardId: string | null) {
    const cardLifecycle = new CardLifecycle(makeStore());
    const appLifecycle = new AppLifecycle();
    const deckListeners = new Set<() => void>();
    let folded = false;
    const chainObservers = new Set<(e: Dispatch) => void>();
    return {
      cardLifecycle,
      appLifecycle,
      fold(next: boolean) {
        folded = next;
        for (const l of [...deckListeners]) l();
      },
      dispatch(e: Dispatch) {
        for (const o of [...chainObservers]) o(e);
      },
      pipes: {
        cardLifecycle,
        appLifecycle,
        cardId,
        fold: {
          source: { subscribe: (l: () => void) => (deckListeners.add(l), () => void deckListeners.delete(l)) },
          isFolded: () => folded,
        },
        chain: {
          observeDispatch: (o: (e: Dispatch) => void) => (chainObservers.add(o), () => void chainObservers.delete(o)),
        },
      },
    };
  }

  for (const surface of surfaces) {
    test(`${surface.name} closes on every moment of the contract and not on its own dispatch`, () => {
      const moments: Array<[string, (r: ReturnType<typeof rig>) => void]> = [
        ["card deactivates", (r) => r.cardLifecycle.notifyCardDidDeactivate("a")],
        ["card moves", (r) => r.cardLifecycle.notifyCardDidMove("a")],
        ["card folds", (r) => r.fold(true)],
        ["app resigns", (r) => r.appLifecycle.notifyApplicationDidResignActive()],
        ["foreign dispatch", (r) => r.dispatch({ sender: "elsewhere" })],
      ];
      for (const [label, fire] of moments) {
        const r = rig("a");
        let closes = 0;
        observeTransientDismissal(r.pipes, () => closes++, surface.ignore);
        fire(r);
        expect(`${label}: ${closes}`).toBe(`${label}: 1`);
      }
      if (surface.own !== null) {
        const r = rig("a");
        let closes = 0;
        observeTransientDismissal(r.pipes, () => closes++, surface.ignore);
        r.dispatch(surface.own);
        expect(closes).toBe(0);
      }
    });
  }

  test("another card's moments, an unfold and the unsubscribe leave the surface alone", () => {
    const r = rig("a");
    let closes = 0;
    r.fold(true);
    const unsubscribe = observeTransientDismissal(r.pipes, () => closes++);
    r.cardLifecycle.notifyCardDidDeactivate("b");
    r.cardLifecycle.notifyCardDidMove("b");
    r.fold(false);
    expect(closes).toBe(0);
    unsubscribe();
    r.dispatch({ sender: "elsewhere" });
    r.appLifecycle.notifyApplicationDidResignActive();
    expect(closes).toBe(0);
  });

  test("a surface in no card closes when any card deactivates, and hears no move or fold", () => {
    const r = rig(null);
    let closes = 0;
    observeTransientDismissal(r.pipes, () => closes++);
    r.cardLifecycle.notifyCardDidMove("b");
    r.fold(true);
    expect(closes).toBe(0);
    r.cardLifecycle.notifyCardDidDeactivate("b");
    expect(closes).toBe(1);
  });

  test("with no chain, dispatches are not heard and the other moments still close", () => {
    const r = rig("a");
    let closes = 0;
    observeTransientDismissal({ ...r.pipes, chain: null }, () => closes++);
    r.dispatch({ sender: "elsewhere" });
    expect(closes).toBe(0);
    r.appLifecycle.notifyApplicationDidResignActive();
    expect(closes).toBe(1);
  });
});
