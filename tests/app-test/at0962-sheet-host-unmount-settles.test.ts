/**
 * at0962-sheet-host-unmount-settles.test.ts — a sheet's pending question
 * settles as a cancel when the host that raised it unmounts.
 *
 * The gallery's sheet page has a demo for exactly this: "Ask, then remove the
 * host" raises a sheet from a host of its own, and the sheet's one button
 * removes that host without closing the sheet. The page's reading line says
 * what the awaiting caller heard: "Waiting" while the question is pending,
 * "Settled: cancelled" once the host's unmount answers it.
 *
 * Both presses are native clicks, so the sheet is raised and the host removed
 * by the app's own gestures.
 *
 * What would break without it: a caller awaiting `showSheet` — a card close
 * guard, a confirmation — hanging forever when its card or host goes away
 * mid-question, as the popover never did.
 *
 * @covers tugdeck/src/components/tugways/tug-sheet/sheet-presenter.tsx
 * @covers tugdeck/src/components/tugways/cards/gallery-sheet.tsx
 */

import { describe, expect, test } from "bun:test";

import { launchTugApp, note } from "./_harness";

const SHOULD_RUN = process.env.TUGAPP_APP_TEST === "1";
const TEST_TIMEOUT_MS = 90_000;

const CARD_ID = "sheet";
const ASK = '[data-testid="gallery-sheet-vanishing-ask"]';
const REMOVE = '[data-testid="gallery-sheet-vanishing-remove"]';
const RESULT = '[data-testid="gallery-sheet-vanishing-result"]';
const READ_RESULT = `(document.querySelector(${JSON.stringify(RESULT)}) || {}).textContent || ""`;

describe.skipIf(!SHOULD_RUN)("at0962 sheet host unmount settles", () => {
  test(
    "removing a sheet's host answers its pending question as a cancel",
    async () => {
      const app = await launchTugApp({ testName: "at0962-sheet-host-unmount-settles" });
      try {
        await app.seedDeckState({
          state: {
            cards: [{ id: CARD_ID, componentId: "gallery-sheet", title: "Sheet", closable: true }],
            panes: [
              {
                id: "p1",
                position: { x: 40, y: 40 },
                size: { width: 760, height: 620 },
                cardIds: [CARD_ID],
                activeCardId: CARD_ID,
                title: "",
                acceptsFamilies: ["maker"],
              },
            ],
            activePaneId: "p1",
            hasFocus: true,
          },
          cardStates: {},
          focusCardId: CARD_ID,
        });
        await app.waitForCondition<boolean>(
          `(typeof window.__tug !== "undefined") && window.__tug.assertHostRootRegistered(${JSON.stringify(CARD_ID)})`,
        );
        const body = app.body(CARD_ID);
        await body.waitForCondition<boolean>(`document.querySelector(${JSON.stringify(ASK)}) !== null`, {
          timeoutMs: 5_000,
        });

        await body.nativeClickAtElement(ASK);
        await body.waitForCondition<boolean>(`document.querySelector(${JSON.stringify(REMOVE)}) !== null`, {
          timeoutMs: 5_000,
        });
        expect(await body.evalJS<string>(READ_RESULT)).toBe("Waiting");

        await body.nativeClickAtElement(REMOVE);
        await body.waitForCondition<boolean>(
          `document.querySelector(${JSON.stringify(ASK)}) === null`,
          { timeoutMs: 3_000 },
        );
        // Give a settled promise its turn before reading.
        await body.waitForCondition<boolean>(`${READ_RESULT} !== "Waiting"`, { timeoutMs: 2_000 }).catch(
          () => undefined,
        );
        const reading = await body.evalJS<string>(READ_RESULT);
        note(`at0962 after the host went: ${JSON.stringify(reading)}`);
        expect(reading).toBe("Settled: cancelled");
      } finally {
        await app.close();
      }
    },
    TEST_TIMEOUT_MS,
  );
});
