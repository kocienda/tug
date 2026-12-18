/**
 * at0387-session-identity-menu-dismiss.test.ts — a session row's menu, raised
 * in the Cards card, closes on a press elsewhere in that card.
 *
 * The Cards card's rows arm a reorder on `pointerdown` and CLAIM the press with
 * `preventDefault`, which suppresses the compatibility `mousedown` — and
 * `mousedown` was the menu's only mouse dismissal. The menu sat over the list
 * while the user clicked around underneath it. So the row's menu is raised by
 * a native right-click on its description, and a native press on a point of
 * the list the menu does not cover has to close it.
 *
 * Split from `at0387-session-identity-menu-copies.test.ts`, which holds the
 * menu's copies and its lead item: three app launches in one file ran at the
 * edge of the 20 s file budget, and this case, last, was the one starved.
 *
 * @covers tugdeck/src/components/tugways/cards/session-identity-menu.tsx
 * @covers tugdeck/src/action-dispatch.ts
 * @covers tugdeck/src/components/tugways/cards/session-identity-row.tsx
 * @covers tugdeck/src/components/tugways/cards/session-masthead.tsx
 * @covers tugdeck/src/components/tugways/cards/session-identity.tsx
 * @covers tugdeck/src/components/chrome/tug-pane.tsx
 * @covers tugdeck/src/components/tugways/tug-editor-context-menu.tsx
 * @family at0387-session-identity-menu
 */

import { describe, expect, test } from "bun:test";

import { launchTugApp, note } from "./_harness";
import { kindBody } from "./_harness/card-reach";

const SHOULD_RUN = process.env.TUGAPP_APP_TEST === "1";
const TEST_TIMEOUT_MS = 120_000;

const SESSION_ID = "b3c4d5e6-1a2b-4c3d-8e4f-5a6b7c8d9e02";
const PROJECT_DIR = "/Users/tester/src/tugtool";
const TAG = "brisk-lantern";

/** Past the pane's width, so the row is eliding it — the ordinary case. */
const PROMPT =
  "Give the session row one right-click menu for the whole row instead of " +
  "three claimants over two dead zones, and take the hover card off where the " +
  "menu can be acted on instead";

const MENU = '[data-slot="tug-editor-context-menu"]';
const LIST = ".cards-list";
const CARDS_DESCRIPTION = `${LIST} .cards-row .tug-session-row-description`;

function deckShape() {
  return {
    cards: [{ id: "S", componentId: "session", title: "Session", closable: true }],
    panes: [
      {
        id: "p1",
        position: { x: 40, y: 40 },
        size: { width: 820, height: 620 },
        cardIds: ["S"],
        activeCardId: "S",
        title: "",
        acceptsFamilies: ["standard"],
      },
    ],
    activePaneId: "p1",
    hasFocus: true,
  };
}

/** The `session_updated` frame the supervisor pushes after a ledger write. */
function publishSession(): string {
  return `window.__tug.publishSessionUpdated(${JSON.stringify(
    JSON.stringify({
      session_id: SESSION_ID,
      fields: {
        session_id: SESSION_ID,
        project_dir: PROJECT_DIR,
        tag: TAG,
        name: null,
        name_user_set: false,
        turn_count: 4,
        file_size: 8_192,
        last_user_prompt: PROMPT,
        last_used_at: 1_754_600_000_000,
      },
    }),
  )})`;
}

describe.skipIf(!SHOULD_RUN)("at0387 — the session row's own menu, dismissed", () => {
  test(
    "a press elsewhere in the Cards card closes the menu",
    async () => {
      const app = await launchTugApp({
        testName: "at0387-session-identity-menu-dismiss",
      });
      try {
        await app.seedDeckState({ state: deckShape(), focusCardId: "S" });
        await app.bindSession("S", {
          tugSessionId: SESSION_ID,
          projectDir: PROJECT_DIR,
        });
        expect(await app.evalJS<boolean>(publishSession())).toBe(true);
        await app.dispatchControlAction("toggle-cards");
        await kindBody(app, "cards").waitForCondition<boolean>(
          `document.querySelector(${JSON.stringify(CARDS_DESCRIPTION)}) !== null`,
          { timeoutMs: 15_000 },
        );

        // The row's menu is raised in the Cards card's body, and read there.
        await kindBody(app, "cards").nativeRightClickAtElement(CARDS_DESCRIPTION);
        await kindBody(app, "cards").waitForCondition<boolean>(
          `document.querySelector(${JSON.stringify(MENU)}) !== null`,
          { timeoutMs: 8_000 },
        );

        // A point in the Cards card the menu is not covering, computed rather than
        // guessed — a press that landed INSIDE the menu would activate an item
        // and close it for the wrong reason, which is a green test for a broken
        // dismissal.
        const point = await kindBody(app, "cards").evalJS<{ x: number; y: number; clear: boolean }>(
          `(function(){
             var list = document.querySelector(${JSON.stringify(LIST)});
             var menu = document.querySelector(${JSON.stringify(MENU)});
             var l = list.getBoundingClientRect();
             var m = menu.getBoundingClientRect();
             var p = { x: Math.round(l.left + 12), y: Math.round(l.top + 12) };
             return {
               x: p.x,
               y: p.y,
               clear: p.x < m.left || p.x > m.right || p.y < m.top || p.y > m.bottom,
             };
           })()`,
        );
        note("at0387 dismiss press", JSON.stringify(point));
        expect(point.clear).toBe(true);

        // The point is in the Cards body's viewport, so the press is too.
        await kindBody(app, "cards").nativeClick({ x: point.x, y: point.y });
        await kindBody(app, "cards").waitForCondition<boolean>(
          `document.querySelector(${JSON.stringify(MENU)}) === null`,
          { timeoutMs: 8_000 },
        );
      } finally {
        await app.close();
      }
    },
    TEST_TIMEOUT_MS,
  );
});
