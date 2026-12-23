/**
 * at1022-bullseye-holds-in-sidebar.test.ts — using a sidebar card does not
 * end bullseye.
 *
 * The rails stay standing while a card is in the center, so a press in one is
 * not leaving that card. On one launch, with A in bullseye beside B and the
 * Workspaces card on the right rail:
 *
 *   1. **A click in the sidebar card** makes it the first responder, and A
 *      stays in the center: same frame, and no settle carried a pane. A wears
 *      the ordinary inactive dim and not the deep recede.
 *   2. **⌃⌘B from the sidebar card** takes A out, and View ▸ Bullseye is
 *      then disabled, because a rail never takes the posture itself.
 *   3. **View ▸ Bullseye from the sidebar card** is enabled and checked with a
 *      card in the center, and takes it out.
 *   4. **A sidebar card opened and hidden** during bullseye leaves it on.
 *   5. **Another content card** still ends it, from the sidebar card too, and
 *      going back to the sidebar card does not revive it.
 *   6. **Closing the card in the center** from the sidebar card ends it.
 *
 * Whether bullseye stands is read off the frame the deck draws, not the raw
 * id, which may outlive the posture.
 *
 * @covers tugdeck/src/deck-store-selectors.ts
 * @covers tugdeck/src/components/tugways/tug-pane.css
 * @covers tugdeck/src/lib/host-menu-state.ts
 */

import { describe, expect, test } from "bun:test";

import { launchTugApp, note, type App } from "./_harness";
import { kindBody } from "./_harness/card-reach";
import {
  mkTempTugbank,
  rmTempTugbank,
  seedTugbankForLaunch,
  tugbankWrite,
} from "./_harness/tugbank-helpers";

const SHOULD_RUN = process.env.TUGAPP_APP_TEST === "1";
const TEST_TIMEOUT_MS = 120_000;

/** Long enough for a settle to finish. */
const AFTER_LAND_MS = 600;

const wait = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms));

function slotted(id: string, cardId: string, slot: number): Record<string, unknown> {
  return {
    id,
    position: { x: 40 + slot * 420, y: 40 },
    size: { width: 400, height: 400 },
    cardIds: [cardId],
    activeCardId: cardId,
    title: "",
    acceptsFamilies: ["maker"],
    slot,
  };
}

function hello(id: string): Record<string, unknown> {
  return { id, componentId: "hello", title: `Card ${id}`, closable: true };
}

const LAYOUT = {
  version: 5,
  activeSpaceId: "at1022-home",
  rail: {
    cards: [{ id: "CH", componentId: "cards", title: "Workspaces", closable: true }],
    panes: [
      {
        id: "pch",
        position: { x: 0, y: 0 },
        size: { width: 420, height: 900 },
        cardIds: ["CH"],
        activeCardId: "CH",
        title: "",
        acceptsFamilies: [],
      },
    ],
    imposition: { sidebars: { cards: { side: "right" } } },
  },
  spaces: [
    {
      id: "at1022-home",
      name: "Home",
      deck: {
        cards: [hello("A"), hello("B")],
        panes: [slotted("p1", "A", 0), slotted("p2", "B", 1)],
        activePaneId: "p1",
        imposition: { kind: "three-up", sidebars: {} },
        hasFocus: true,
      },
    },
  ],
};

const STANDING = `(function () {
  var el = document.querySelector(".tug-pane[data-bullseye]");
  return el === null ? null : el.getAttribute("data-pane-id");
})()`;

/** The pane the deck draws in bullseye, or null. */
const standing = (app: App): Promise<string | null> => app.evalJS<string | null>(STANDING);

const firstResponder = (app: App): Promise<string | null> =>
  app.evalJS<string | null>(`window.__tug.getActiveCardId()`);

/** `p1`'s frame, and the strength of the wash over it. */
const readA = (app: App): Promise<{ left: number; width: number; wash: number }> =>
  app.evalJS(
    `(function () {
      var el = document.querySelector('[data-pane-id="p1"]');
      var r = el.getBoundingClientRect();
      var chrome = el.querySelector(".tug-pane-chrome");
      return { left: r.left, width: r.width, wash: Number(getComputedStyle(chrome, "::after").opacity) };
    })()`,
  );

const receding = (app: App): Promise<number> =>
  app.evalJS<number>(
    `Number(getComputedStyle(document.querySelector('[data-pane-id="p2"] .tug-pane-chrome'), "::after").opacity)`,
  );

/** Put A in bullseye with A first responder, and wait for it to land. */
async function bullseyeA(app: App): Promise<void> {
  await app.evalJS<null>(`(window.__tug.activateCard("A"), null)`);
  await app.evalJS<null>(
    `(window.__tug.dispatchControlAction("set-bullseye", { paneId: "p1" }), null)`,
  );
  await wait(AFTER_LAND_MS);
  expect(await standing(app), "A stands in bullseye").toBe("p1");
}

/** A trusted click on the Workspaces card, below its rows, which focuses it. */
async function clickSidebar(app: App): Promise<void> {
  const page = kindBody(app, "cards");
  const point = await page.evalJS<{ x: number; y: number }>(
    `({ x: window.innerWidth / 2, y: window.innerHeight - 60 })`,
  );
  await page.nativeClick(point);
  await app.waitForCondition<boolean>(`window.__tug.getActiveCardId() === "CH"`, { timeoutMs: 4_000 });
}

describe.skipIf(!SHOULD_RUN)("at1022 — bullseye holds while a sidebar card has the focus", () => {
  test(
    "a sidebar card keeps it, the command leaves it from there, and a content card still ends it",
    async () => {
      const tugbankPath = mkTempTugbank();
      seedTugbankForLaunch(tugbankPath);
      tugbankWrite(tugbankPath, "dev.tugapp.deck.layout", "layout", "json", JSON.stringify(LAYOUT));
      const app = await launchTugApp({
        testName: "at1022-bullseye-holds-in-sidebar",
        env: { TUGBANK_PATH: tugbankPath },
        skipAccessibilityPreflight: true,
        persistInTestMode: true,
        restoreInTestMode: true,
      });
      try {
        await app.waitForCondition<boolean>(
          `typeof window.tugdeck !== "undefined" && document.querySelector('[data-pane-id="p2"]') !== null`,
          { timeoutMs: 15_000 },
        );
        await kindBody(app, "cards").waitForCondition<boolean>(
          `document.querySelector(".cards-list .cards-row") !== null`,
          { timeoutMs: 15_000 },
        );
        await app.evalJS<null>(`(window.__deckTrace.enable(true), null)`);

        // ---- 1. A click in the sidebar card. ----
        await bullseyeA(app);
        const centered = await readA(app);
        const mark = await app.markDeckTrace();
        await clickSidebar(app);
        await wait(AFTER_LAND_MS);
        const held = await readA(app);
        const deep = await receding(app);
        const carried = (
          (await app.getDeckTrace({ since: mark })) as unknown as readonly {
            kind: string;
            outcome?: string;
            panes?: number;
          }[]
        ).filter((e) => e.kind === "settle-arm" && e.outcome === "carried" && (e.panes ?? 0) > 0);
        note(`at1022 held: ${JSON.stringify({ centered, held, deep })}`);
        expect(await standing(app), "bullseye holds").toBe("p1");
        expect(held.left, "A does not move").toBe(centered.left);
        expect(held.width).toBe(centered.width);
        expect(carried, "no settle carried a pane").toEqual([]);
        expect(held.wash, "A wears less than the deep recede").toBeLessThan(deep);

        // ---- 2. The chord, from the sidebar card. ----
        await app.nativeKey("b", ["ctrl", "cmd"]);
        await app.waitForCondition<boolean>(`(${STANDING}) === null`, { timeoutMs: 4_000 });
        expect(await firstResponder(app), "the keyboard stays in the sidebar card").toBe("CH");
        await wait(AFTER_LAND_MS);
        const idle = await app.menuItemState("view.bullseye");
        expect(idle.found && idle.enabled, "nothing for the item to be about").toBe(false);

        // ---- 3. The menu item, from the sidebar card. ----
        await bullseyeA(app);
        await clickSidebar(app);
        await wait(AFTER_LAND_MS);
        const live = await app.menuItemState("view.bullseye");
        expect(live, "enabled and checked").toMatchObject({ found: true, enabled: true, state: 1 });
        const performed = await app.performMenuItem("view.bullseye");
        expect(performed.found && performed.performed).toBe(true);
        await app.waitForCondition<boolean>(`(${STANDING}) === null`, { timeoutMs: 4_000 });

        // ---- 4. A sidebar card opened, then hidden. ----
        await bullseyeA(app);
        await app.evalJS<null>(`(window.__tug.dispatchControlAction("toggle-layout"), null)`);
        await app.waitForCondition<boolean>(
          `["A", "B", "CH", null].indexOf(window.__tug.getActiveCardId()) === -1`,
          { timeoutMs: 4_000 },
        );
        await wait(AFTER_LAND_MS);
        expect(await standing(app), "opening a sidebar card leaves it on").toBe("p1");
        await app.evalJS<null>(`(window.__tug.dispatchControlAction("toggle-layout"), null)`);
        await app.waitForCondition<boolean>(`window.__tug.getActiveCardId() === "A"`, { timeoutMs: 4_000 });
        expect(await standing(app), "and hiding it does too").toBe("p1");

        // ---- 5. Another content card, and back. ----
        await clickSidebar(app);
        expect(await standing(app)).toBe("p1");
        await app.evalJS<null>(`(window.__tug.activateCard("B"), null)`);
        await app.waitForCondition<boolean>(`(${STANDING}) === null`, { timeoutMs: 4_000 });
        await wait(AFTER_LAND_MS);
        await clickSidebar(app);
        expect(await standing(app), "a sidebar card revives nothing").toBeNull();

        // ---- 6. The card in the center closes. ----
        await bullseyeA(app);
        await clickSidebar(app);
        await app.evalJS<null>(`(window.__tug.closePane("p1"), null)`);
        await wait(AFTER_LAND_MS);
        expect(await standing(app)).toBeNull();
        expect(
          await app.evalJS<string | null>(`window.tugdeck.diag.getDeckState().bullseyePaneId || null`),
          "no id is left naming a closed pane",
        ).toBeNull();
        expect(await firstResponder(app), "the sidebar card keeps the focus").toBe("CH");
      } finally {
        await app.close();
        rmTempTugbank(tugbankPath);
      }
    },
    TEST_TIMEOUT_MS,
  );
});
