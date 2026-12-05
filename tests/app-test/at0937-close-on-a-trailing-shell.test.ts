/**
 * at0937-close-on-a-trailing-shell.test.ts — a card's × closes the card
 * while the shell still counts the card's workspace as parked.
 *
 * ## What this gates
 *
 * The host is the authority on the shown workspace ([D230]): it cuts on the
 * gesture and tells the shell, which catches up. In that window a card the
 * user can see and press is one the shell counts as parked, and the shell
 * once dropped a chrome press from a card it counted as parked, with no
 * close and nothing said. A close press now goes to the card's workspace
 * first and closes there, and the card's page asks the shell for its answer.
 *
 * ## The claim
 *
 * Two workspaces, Settings on the first and a Hello card on the second.
 * Switch to the second, then hold the shell's follow and switch back from
 * the host's Window menu: the host shows Settings, and the shell still
 * counts the second workspace as active. Press Settings' × natively. The
 * Settings card leaves the deck, and the shell has gone to its workspace to
 * close it, without the held follow being let go.
 *
 * @covers tugdeck/src/lib/body-shell.ts
 * @covers tugdeck/src/lib/close-pane-press.ts
 * @covers tugdeck/src/body/body-chrome.ts
 * @covers tugdeck/src/body/close-pane-ask.ts
 * @covers tugdeck/src/components/chrome/card-title-bar.tsx
 * @covers tugdeck/src/lib/space-follow-hold.ts
 */

import { describe, expect, test } from "bun:test";

import { launchTugApp, note } from "./_harness";
import type { App } from "./_harness";
import { mkTempTugbank, rmTempTugbank, seedTugbankForLaunch, tugbankWrite } from "./_harness/tugbank-helpers";

const SHOULD_RUN = process.env.TUGAPP_APP_TEST === "1";
const TEST_TIMEOUT_MS = 60_000;

const ONE = "at0937-one";
const TWO = "at0937-two";
const SETTINGS = "at0937-settings";
const HELLO = "at0937-hello";

const ACTIVE_SPACE = "window.tugdeck.diag.getSpaces().activeSpaceId";
const SETTINGS_IN_DECK = `window.tugdeck.diag.getDeckState().cards.some(function (c) { return c.id === ${JSON.stringify(SETTINGS)}; })`;
/** The pane's close box, in the card's own page, where the card draws its pane's chrome. */
const PANE_CLOSE = '.body-chrome-frame [data-testid="tug-pane-close-button"]';

function twoSpaces() {
  const deck = (card: { id: string; componentId: string; title: string }) => ({
    cards: [{ ...card, closable: true }],
    panes: [
      {
        id: `${card.id}-pane`,
        position: { x: 60, y: 60 },
        size: { width: 700, height: 500 },
        cardIds: [card.id],
        activeCardId: card.id,
        title: "",
        acceptsFamilies: ["standard"],
      },
    ],
    activePaneId: `${card.id}-pane`,
    imposition: { kind: "one-up", sidebars: {} },
    hasFocus: true,
  });
  return {
    version: 5,
    activeSpaceId: ONE,
    spaces: [
      { id: ONE, name: "One", deck: deck({ id: SETTINGS, componentId: "settings", title: "Settings" }) },
      { id: TWO, name: "Two", deck: deck({ id: HELLO, componentId: "hello", title: "Hello" }) },
    ],
  };
}

const wait = (ms: number): Promise<void> => new Promise<void>((r) => setTimeout(r, ms));

/** Wait until `cardId`'s view is shown, painted and opaque: a native click made earlier may not reach its page. */
async function untilShown(app: App, cardId: string): Promise<void> {
  const deadline = Date.now() + 8_000;
  while (!(await app.bodies()).some((b) => b.cardId === cardId && b.visible && b.painted && b.opacity >= 0.99)) {
    if (Date.now() >= deadline) throw new Error(`${cardId}'s view was not shown within 8 s`);
    await wait(50);
  }
}

describe.skipIf(!SHOULD_RUN)("at0937 — a close press is answered while the shell trails the screen", () => {
  test(
    "Settings' × closes it while the shell still counts its workspace as parked",
    async () => {
      const tugbankPath = mkTempTugbank();
      seedTugbankForLaunch(tugbankPath);
      tugbankWrite(tugbankPath, "dev.tugapp.deck.layout", "layout", "json", JSON.stringify(twoSpaces()));
      const app = await launchTugApp({
        testName: "at0937-close-on-a-trailing-shell",
        env: { TUGBANK_PATH: tugbankPath },
        skipAccessibilityPreflight: true,
        persistInTestMode: true,
        restoreInTestMode: true,
      });
      try {
        await untilShown(app, SETTINGS);

        // To the second workspace, followed as usual.
        // The Window menu's workspace rows count from 0.
        await app.performMenuItem("window.space.1");
        await app.waitForCondition<boolean>(`${ACTIVE_SPACE} === ${JSON.stringify(TWO)}`, { timeoutMs: 8_000 });
        await untilShown(app, HELLO);

        // Back to the first from the host, with the shell's follow held.
        await app.evalJS<null>("(window.__tug.holdSpaceFollow(true), null)");
        await app.performMenuItem("window.space.0");
        await untilShown(app, SETTINGS);
        const trailing = await app.evalJS<string>(ACTIVE_SPACE);
        note("shell", `counts ${trailing} as shown while the host shows Settings`);
        expect(trailing, "the shell still counts the second workspace as shown when the × is pressed").toBe(TWO);

        await app.body(SETTINGS).nativeClickAtElement(PANE_CLOSE);

        await app.waitForCondition<boolean>(`!(${SETTINGS_IN_DECK})`, { timeoutMs: 6_000 });
        expect(await app.evalJS<string>(ACTIVE_SPACE), "the shell went to Settings' workspace to close it").toBe(ONE);

        await app.evalJS<null>("(window.__tug.holdSpaceFollow(false), null)");
      } finally {
        await app.close();
        rmTempTugbank(tugbankPath);
      }
    },
    TEST_TIMEOUT_MS,
  );
});
