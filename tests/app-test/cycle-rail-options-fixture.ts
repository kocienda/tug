/**
 * The `…` options menu on a cycle's name line in the Cycles & Arcs card.
 *
 * The menu is a `TugPopupMenu`: its trigger opens on a real pointer press,
 * so it is pressed natively, and its items carry `data-item-id`. The ids
 * are the card's own: `map` (Hide Map / Show Map), `close-arcs` (Close All
 * Arcs), `open-in-card`, `move-up` and `move-down`, `shelve` and `drop-all`.
 *
 * @module tests/app-test/cycle-rail-options-fixture
 */

import type { BodyApp } from "./_harness";

/** The one open popup menu, wherever the portal put it. */
export const CYCLE_OPTIONS_MENU = '[data-slot="tug-popup-menu"]';

/** The `…` button on the cycle `surface` names. */
export const cycleOptionsButton = (surface: string): string =>
  `${surface} [data-slot="cycle-rail-options"] button`;

/** One item of the open menu, by its id. */
export const cycleOptionItem = (id: string): string => `${CYCLE_OPTIONS_MENU} [data-item-id="${id}"]`;

/**
 * Open the cycle's `…` menu and wait for it to stand, pressing again on a
 * miss: a first native press can be spent activating the card's page, and a
 * missed press opens nothing, so a retry is never a double-open.
 */
export async function openCycleOptions(page: BodyApp, surface: string, attempts = 3): Promise<void> {
  const open = `document.querySelector(${JSON.stringify(CYCLE_OPTIONS_MENU)}) !== null`;
  for (let i = 1; ; i += 1) {
    await page.nativeClickAtElement(cycleOptionsButton(surface));
    try {
      await page.waitForCondition<boolean>(open, { timeoutMs: 2000 });
      return;
    } catch (err) {
      if (i >= attempts) {
        const state = await page.evalJS<unknown>(
          `(() => { const b = document.querySelector(${JSON.stringify(cycleOptionsButton(surface))}); if (!b) return "no button"; const r = b.getBoundingClientRect(); return { state: b.getAttribute("data-state"), expanded: b.getAttribute("aria-expanded"), rect: [r.x, r.y, r.width, r.height], top: document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2)?.outerHTML.slice(0, 160) ?? null }; })()`,
        );
        throw new Error(`the cycle's options menu never opened: ${JSON.stringify(state)}; ${String(err)}`);
      }
    }
  }
}

/** The ids and labels of the items the open menu offers, in order. */
export function cycleOptions(page: BodyApp): Promise<{ id: string; label: string }[]> {
  return page.evalJS<{ id: string; label: string }[]>(
    `Array.from(document.querySelectorAll(${JSON.stringify(`${CYCLE_OPTIONS_MENU} [data-item-id]`)})).map((el) => ({
       id: el.getAttribute("data-item-id") ?? "",
       label: el.querySelector(".tug-menu-item-label")?.textContent ?? "",
     }))`,
  );
}

/** Open the cycle's `…` menu and choose the item `id`; the choice closes the menu. */
export async function chooseCycleOption(page: BodyApp, surface: string, id: string): Promise<void> {
  await openCycleOptions(page, surface);
  await page.nativeClickAtElement(cycleOptionItem(id));
  await page.waitForCondition<boolean>(`document.querySelector(${JSON.stringify(CYCLE_OPTIONS_MENU)}) === null`, {
    timeoutMs: 5000,
  });
}
