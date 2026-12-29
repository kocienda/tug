/**
 * Stopping the turns that run in cards' own pages: the shell asks each
 * session's page, the page stops the turn its session has in flight and says
 * whether it acknowledged, and the flow that asked is named on the stop. A
 * quit names none.
 *
 * @covers tugdeck/src/lib/body-interrupt.ts
 * @covers tugdeck/src/body/body-verbs.ts
 * @covers tugdeck/src/teardown.ts
 */

import { afterEach, beforeEach, describe, expect, spyOn, test } from "bun:test";

import { createTestBus, type TestBus } from "../../bus/test-bus";
import { bodyCardsStore } from "../../lib/body-cards-store";
import { interruptBodySessions } from "../../lib/body-interrupt";
import { cardServicesStore, type CardServices } from "../../lib/card-services-store";
import { cardSessionBindingStore, type CardSessionBinding } from "../../lib/card-session-binding-store";
import { interruptLiveSessions } from "../../teardown";
import { answerBodyVerbs } from "../body-verbs";

let bus: TestBus;
const releases: Array<() => void> = [];
/** Why each stop the page's session was given said it came. */
let stops: Array<string | undefined>;

/** The session a page holds, with a turn in flight that settles as it is stopped. */
function sessionInFlight(tugSessionId: string): void {
  let phase = "streaming";
  const listeners = new Set<() => void>();
  const codeSessionStore = {
    whenSettledWithin: async () => true,
    getSnapshot: () => ({ phase, canInterrupt: phase === "streaming", tugSessionId }),
    subscribe: (listener: () => void) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    stashUnsentText: () => {},
    interrupt: (reason?: string) => {
      stops.push(reason);
      phase = "idle";
      for (const listener of [...listeners]) listener();
    },
  };
  const spy = spyOn(cardServicesStore, "allServices").mockImplementation(
    () => [{ codeSessionStore }] as unknown as CardServices[],
  );
  releases.push(() => spy.mockRestore());
}

/** Card `cardId`, bound to `session` and handed to a page of its own. */
function bodyCard(cardId: string, session: string): void {
  cardSessionBindingStore.setBinding(cardId, {
    tugSessionId: session,
    lineId: session,
    workspaceKey: "/p",
    projectDir: "/p",
  } as CardSessionBinding);
  bodyCardsStore.mark(cardId);
  releases.push(() => {
    bodyCardsStore.drop(cardId);
    cardSessionBindingStore.clearBinding(cardId);
  });
}

beforeEach(() => {
  stops = [];
  bus = createTestBus();
  bus.install(bus.shell());
});
afterEach(() => {
  for (const release of releases.splice(0)) release();
  bus.dispose();
});

describe("a stop for every turn", () => {
  test("reaches the session in a card's own page, with its reason", async () => {
    bodyCard("S", "sess");
    bodyCardsStore.setState("S", "painted");
    const page = bus.body("S", "session");
    releases.push(
      answerBodyVerbs(page.bus, {
        cardId: "S",
        componentId: "session",
        replayIntent: () => {},
        mounted: Promise.resolve(),
      }),
    );
    await bus.flush();
    sessionInFlight("sess");

    const asked = interruptBodySessions("logout");
    await bus.flush();
    await new Promise((resolve) => setTimeout(resolve, 0));
    await bus.flush();
    expect(await asked).toEqual({ interrupted: ["sess"], unacknowledged: [] });
    expect(stops).toEqual(["logout"]);
  });

  test("waits on no page that has none to answer with", async () => {
    bodyCard("U", "idle");
    expect(await interruptBodySessions("logout")).toEqual({ interrupted: [], unacknowledged: [] });
  });

  test("a quit names no flow", async () => {
    sessionInFlight("sess");
    expect((await interruptLiveSessions()).interrupted).toEqual(["sess"]);
    expect(stops).toEqual([undefined]);
  });
});
