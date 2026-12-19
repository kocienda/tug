/**
 * at0996-deck-floor-height.test.ts — the deck's floor height: the window
 * height at which a Session card, at 100 %, stands at its own declared floor
 * with its composer and its Z2 status row whole.
 *
 * ## Why this exists
 *
 * A window smaller than the deck's floor (`MainWindow.deckFloor`) draws the
 * deck scaled down by a fit factor so nothing clips. The floor's height is the
 * one number that decides when that fit engages, so it is measured rather than
 * guessed: one Session card alone in a one-up deck, the window's content set
 * to a run of heights, and at each the composer's and the status row's bottom
 * edges read against what the window shows.
 *
 *   1. **At the floor the card stands at its own floor, whole.** The pane is
 *      at least the Session card's declared 600 px minimum and inside the
 *      window, and inside the card the composer and every status cell end
 *      above its bottom edge.
 *   2. **The readings say what happens below it.** A one-up deck does not
 *      hold the card's floor: below the deck floor the pane is squeezed under
 *      600 px and the transcript gives up the room, which is what the fit
 *      spares the card. Each height's reading is a note, so the floor can be
 *      re-read when the card's chrome changes.
 *
 * The fit is off under the harness, so every height here is drawn at 100 %:
 * this measures the layout the fit protects, not the fit.
 *
 * @covers tugdeck/src/components/tugways/cards/session-card-registration.tsx
 */

import { describe, expect, test } from "bun:test";
import { launchTugApp, note, type App } from "./_harness";

const SHOULD_RUN = process.env.TUGAPP_APP_TEST === "1";

/** `MainWindow.deckFloor` — keep in lockstep. */
const FLOOR = { width: 1200, height: 640 } as const;
/**
 * The heights read, tallest first; the floor among them, and two below it,
 * where the pane is squeezed under the Session card's 600 px floor (the card's
 * floor plus the canvas's 30 px of margin is 630).
 */
const HEIGHTS = [1000, 900, 800, 700, FLOOR.height, 620, 600] as const;
/** Rounding between a rect and the edge it is read against. */
const PX = 1;
/** A Session card's height floor (`session-card-registration.tsx`). */
const SESSION_FLOOR_PX = 600;

const CARD = '[data-card-id="A"]';
const PANE = ".tug-pane";
const COMPOSER = `${CARD} [data-slot="tug-text-editor"]`;
const STATUS_CELL = `${CARD} [data-slot="status-cell"]`;

const wait = (ms: number): Promise<void> => new Promise<void>((r) => setTimeout(r, ms));

function deckShape(): Record<string, unknown> {
  return {
    cards: [{ id: "A", componentId: "session", title: "Session A", closable: true }],
    panes: [
      {
        id: "p1",
        position: { x: 40, y: 40 },
        size: { width: 900, height: 700 },
        cardIds: ["A"],
        activeCardId: "A",
        title: "",
        acceptsFamilies: ["maker"],
        slot: 0,
      },
    ],
    activePaneId: "p1",
    imposition: { kind: "one-up", layout: "fit", sidebars: {} },
    hasFocus: true,
  };
}

interface Shell {
  innerHeight: number;
  paneTop: number;
  paneBottom: number;
  paneHeight: number;
}

const readShell = `(function () {
  var pane = document.querySelector(${JSON.stringify(PANE)});
  var r = pane.getBoundingClientRect();
  return { innerHeight: window.innerHeight, paneTop: r.top, paneBottom: r.bottom, paneHeight: pane.offsetHeight };
})()`;

interface Body {
  innerHeight: number;
  composerBottom: number | null;
  statusBottom: number | null;
}

const readBody = `(function () {
  var c = document.querySelector(${JSON.stringify(COMPOSER)});
  var cells = document.querySelectorAll(${JSON.stringify(STATUS_CELL)});
  var statusBottom = null;
  for (var i = 0; i < cells.length; i += 1) {
    var b = cells[i].getBoundingClientRect().bottom;
    if (statusBottom === null || b > statusBottom) statusBottom = b;
  }
  return {
    innerHeight: window.innerHeight,
    composerBottom: c === null ? null : c.getBoundingClientRect().bottom,
    statusBottom: statusBottom,
  };
})()`;

/** Let the deck land after a resize: no settle in flight, and a beat. */
async function landed(app: App): Promise<void> {
  for (let i = 0; i < 2; i += 1) {
    await app.waitForCondition<boolean>(
      `document.querySelector("[data-imposer-settling]") === null`,
      { timeoutMs: 8_000 },
    );
    await wait(200);
  }
}

describe.skipIf(!SHOULD_RUN)("at0996: the deck's floor height", () => {
  test("at the floor a Session card's composer and status row are whole; the readings below it are noted", async () => {
    const app = await launchTugApp({ testName: "at0996-deck-floor-height" });
    try {
      await app.seedDeckState({ state: deckShape(), focusCardId: "A" });
      await app.waitForCondition<boolean>(
        `(typeof window.__tug !== "undefined") && window.__tug.assertHostRootRegistered("A")`,
        { timeoutMs: 30_000 },
      );
      await app.bindSession("A", { tugSessionId: "at0996-session" });
      await app.awaitEngineReady("A", { timeoutMs: 30_000 });
      await app.body("A").waitForCondition<boolean>(
        `document.querySelector(${JSON.stringify(COMPOSER)}) !== null && document.querySelector(${JSON.stringify(STATUS_CELL)}) !== null`,
        { timeoutMs: 15_000 },
      );

      const readings: Record<number, unknown> = {};
      let atFloor: { shell: Shell; body: Body; height: number } | null = null;
      for (const height of HEIGHTS) {
        const took = await app.setWindowContentSize({ width: FLOOR.width, height });
        await landed(app);
        const shell = await app.evalJS<Shell>(readShell);
        const body = await app.body("A").evalJS<Body>(readBody);
        readings[height] = { took, shell, body };
        if (height === FLOOR.height) atFloor = { shell, body, height: took.height };
      }
      note("at0996 readings by window content height", JSON.stringify(readings));

      expect(atFloor, "the floor height was read").not.toBeNull();
      const { shell, body, height } = atFloor!;
      expect(height, "the premise: the screen holds a window at the floor").toBe(FLOOR.height);
      expect(shell.paneHeight, "at the floor the card stands at its own floor").toBeGreaterThanOrEqual(SESSION_FLOOR_PX);
      expect(shell.paneBottom, "at the floor the pane ends inside the window").toBeLessThanOrEqual(shell.innerHeight + PX);
      expect(body.composerBottom, "the composer is there").not.toBeNull();
      expect(body.statusBottom, "the status row is there").not.toBeNull();
      expect(body.composerBottom!, "at the floor the composer ends inside the card").toBeLessThanOrEqual(body.innerHeight + PX);
      expect(body.statusBottom!, "at the floor the status row ends inside the card").toBeLessThanOrEqual(body.innerHeight + PX);
    } finally {
      await app.quitGracefully();
    }
  });
});
