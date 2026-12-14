/**
 * at0968-library-layered-primitives.test.ts — the two layered surfaces, each
 * mounted from its gallery page in the running app, open from their trigger
 * and close on Escape.
 *
 * | Primitive        | Gallery card            | Opened by                       | Escape leaves                      |
 * |------------------|-------------------------|---------------------------------|------------------------------------|
 * | TugContextMenu   | gallery-context-menu    | a native right-click the region | no menu, the mode unchanged        |
 * | TugModalPanel    | gallery-tug-modal-panel | a native click on Show Panel    | no panel, the answer "cancelled"   |
 *
 * Escape is a native key, so it takes the engine's ladder the way a user's
 * does: the context menu suppresses Radix's own Escape and closes on the
 * engine's, and the panel's focus trap answers it with its cancel.
 *
 * @covers tugdeck/src/components/tugways/tug-context-menu.tsx
 * @covers tugdeck/src/components/tugways/tug-modal-panel.tsx
 */

import { describe, expect, test } from "bun:test";

import { launchTugApp, type App, type BodyApp } from "./_harness";

const SHOULD_RUN = process.env.TUGAPP_APP_TEST === "1";
const TEST_TIMEOUT_MS = 60_000;

function deckShape(cardId: string, componentId: string): Record<string, unknown> {
  return {
    cards: [{ id: cardId, componentId, title: cardId, closable: true }],
    panes: [
      {
        id: "p1",
        position: { x: 40, y: 40 },
        size: { width: 760, height: 560 },
        cardIds: [cardId],
        activeCardId: cardId,
        title: "",
        acceptsFamilies: ["maker"],
      },
    ],
    activePaneId: "p1",
    hasFocus: true,
  };
}

// Kept local: every file's `seed` builds its own deck and waits on its own
// readiness, so the name is shared and the function is not.
async function seed(app: App, cardId: string, componentId: string): Promise<BodyApp> {
  await app.seedDeckState({ state: deckShape(cardId, componentId), cardStates: {}, focusCardId: cardId });
  await app.waitForCondition<boolean>(
    `(typeof window.__tug !== "undefined") && window.__tug.assertHostRootRegistered(${JSON.stringify(cardId)})`,
  );
  const body = app.body(cardId);
  await body.waitForCondition<boolean>(
    `document.querySelector(${JSON.stringify(`[data-testid="${componentId}"]`)}) !== null`,
    { timeoutMs: 5_000 },
  );
  return body;
}

/** Whether `selector` is on screen: in the page, with a box, not hidden. */
function shown(selector: string): string {
  return `(function () {
    var el = document.querySelector(${JSON.stringify(selector)});
    if (el === null) return false;
    var r = el.getBoundingClientRect();
    return r.width > 0 && r.height > 0 && getComputedStyle(el).display !== "none";
  })()`;
}

function gone(selector: string): string {
  return `document.querySelector(${JSON.stringify(selector)}) === null`;
}

function text(selector: string): string {
  return `(function () {
    var el = document.querySelector(${JSON.stringify(selector)});
    return el === null ? null : el.textContent;
  })()`;
}

const MENU = '[data-slot="tug-context-menu"]';
const MENU_REGION = '[data-testid="ctx-region"]';
const MENU_MODE = '[data-testid="gallery-context-menu"] .cg-section > :nth-child(2)';
const PANEL = '[data-slot="tug-modal-panel"]';
const PANEL_SHOW = '[data-testid="gallery-modal-panel-show"]';
const PANEL_ANSWER = '[data-testid="gallery-modal-panel-answer"]';

describe.skipIf(!SHOULD_RUN)("at0968 — the layered primitives open and close on Escape", () => {
  test(
    "the context menu and the modal panel each open from their trigger and close on Escape",
    async () => {
      const app = await launchTugApp({ testName: "at0968-library-layered-primitives" });
      try {
        // TugContextMenu: a right-click opens the viewer's menu; Escape closes it.
        const menu = await seed(app, "menu", "gallery-context-menu");
        await menu.nativeRightClickAtElement(MENU_REGION);
        await menu.waitForCondition<boolean>(shown(MENU), { timeoutMs: 5_000 });
        const menuItems = await menu.evalJS<string[]>(
          `Array.from(document.querySelectorAll(${JSON.stringify(`${MENU} [role="menuitem"] .tug-menu-item-label`)}))
             .map(function (el) { return el.textContent.trim(); })`,
        );
        await app.nativeKey("Escape");
        await menu.waitForCondition<boolean>(gone(MENU), { timeoutMs: 5_000 });
        const modeAfter = await menu.evalJS<string | null>(text(MENU_MODE));

        // TugModalPanel: Show Panel raises it; Escape cancels it through the trap.
        const panel = await seed(app, "panel", "gallery-tug-modal-panel");
        await panel.nativeClickAtElement(PANEL_SHOW);
        await panel.waitForCondition<boolean>(shown(PANEL), { timeoutMs: 5_000 });
        const panelTitle = await panel.evalJS<string | null>(text(`${PANEL} .tug-alert-title`));
        await app.nativeKey("Escape");
        await panel.waitForCondition<boolean>(gone(PANEL), { timeoutMs: 5_000 });
        const answer = await panel.evalJS<string | null>(text(PANEL_ANSWER));

        expect({ menuItems, modeAfter, panelTitle, answer }).toEqual({
          menuItems: ["Continuous Scroll", "Single Page", "Two Pages", "Copy", "Select All", "Paste"],
          modeAfter: "Mode: Continuous Scroll",
          panelTitle: "Replace the open document?",
          answer: "Last answer: cancelled",
        });
      } finally {
        await app.close();
      }
    },
    TEST_TIMEOUT_MS,
  );
});
