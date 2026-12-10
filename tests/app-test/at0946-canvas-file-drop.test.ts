/**
 * at0946-canvas-file-drop.test.ts — a file dropped on open canvas opens a card
 * in the place under the hand.
 *
 * ## What this pins
 *
 * One app, a three-up deck with one card in slot 2 and slots 0 and 1 held
 * open, and three drops in an order each one's answer depends on:
 *
 *   **A mixed drop opens nothing.** The host has judged one dragged path
 *   openable and one (a folder) not. The `dragover` over slot 0's held-open
 *   tile is not accepted, so the OS reads the drag as refused and slides it
 *   back, and a `drop` that arrives anyway opens no card. All or nothing.
 *
 *   **A file dropped on an empty slot opens there.** One openable image over
 *   slot 0's tile: the `dragover` is accepted and wears the card drag's cue
 *   (the canvas says a card is in the air), and the drop opens a viewer card
 *   whose pane stands in slot 0 and is first responder. The cue is gone after.
 *
 *   **A path already open comes to the drop.** The same file dropped over
 *   slot 1's tile opens no second card: the card already holding it moves to
 *   slot 1.
 *
 * The drags are synthesized `DragEvent`s on the element under the tile's
 * centre, and the host's judgment arrives the way the host sends it, through
 * `window.__tugBridge.onDragFiles`. A synthesized drag never reaches the host,
 * so the verdicts are the test's to state; the host's own judging is pinned by
 * the Swift suite. What is pinned here is what the canvas does with them.
 *
 * The reuse case uses an image because a viewer binds its path from its seed
 * and shows the decoded image once it has, which is a signal the test can
 * wait on; the path-keyed reuse is the same for both card families.
 *
 * Gating: `describe.skipIf(!SHOULD_RUN)`.
 *
 * @covers tugdeck/src/lib/open-file-in-card.ts
 * @covers tugdeck/src/lib/open-dropped-files.ts
 * @covers tugdeck/src/lib/dropped-file-paths.ts
 * @covers tugdeck/src/lib/drop-zones.ts
 */

import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, test } from "bun:test";
import { launchTugApp, note, type App } from "./_harness";
import { waitForBodyReady } from "./_harness/card-reach";

/** A real 1×1 PNG, so the viewer has bytes to decode. */
const PNG_1X1 = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==",
  "base64",
);
const CARD_IMG = '[data-slot="file-view-card"] img.tugx-image-img';

const SHOULD_RUN = process.env.TUGAPP_APP_TEST === "1";
const TEST_TIMEOUT_MS = 120_000;

/** The settle window, with room for an arrival to land. */
const AFTER_LAND_MS = 900;

function deck() {
  return {
    cards: [{ id: "A", componentId: "hello", title: "Card A", closable: true }],
    panes: [
      {
        id: "p1",
        position: { x: 40, y: 40 },
        size: { width: 420, height: 400 },
        cardIds: ["A"],
        activeCardId: "A",
        title: "",
        acceptsFamilies: ["maker"],
        slot: 2,
      },
    ],
    activePaneId: "p1",
    imposition: { kind: "three-up" },
    hasFocus: true,
  };
}

const wait = (ms: number): Promise<void> =>
  new Promise<void>((r) => setTimeout(r, ms));

interface DropReading {
  found: boolean;
  accepted: boolean;
  carrying: string | null;
}

/**
 * Tell the page what the host would have about the drag, then fire a
 * `dragover` and a `drop` on whatever stands under the centre of slot
 * `slot`'s held-open tile. Reports whether the `dragover` was accepted and
 * what the canvas said was in the air while it was.
 */
async function dropOnVacancy(
  app: App,
  slot: number,
  paths: readonly string[],
  openable: readonly boolean[],
): Promise<DropReading> {
  await app.evalJS<null>(
    `(window.__tugBridge.onDragFiles(${JSON.stringify({ paths, openable })}), null)`,
  );
  return app.evalJS<DropReading>(
    `(function () {
      var tile = document.querySelector('.tug-slot-vacancy[data-vacant-slot="${slot}"]');
      if (tile === null) return { found: false, accepted: false, carrying: null };
      var r = tile.getBoundingClientRect();
      var x = r.left + r.width / 2;
      var y = r.top + r.height / 2;
      var el = document.elementFromPoint(x, y);
      if (el === null) return { found: false, accepted: false, carrying: null };
      var dt = new DataTransfer();
      dt.items.add(new File(["x"], "dropped", { type: "text/plain" }));
      function fire(kind) {
        var ev = new DragEvent(kind, {
          bubbles: true, cancelable: true, clientX: x, clientY: y,
        });
        Object.defineProperty(ev, "dataTransfer", { value: dt });
        el.dispatchEvent(ev);
        return ev.defaultPrevented;
      }
      var accepted = fire("dragover");
      var canvas = document.querySelector("[data-carrying]");
      var carrying = canvas === null ? null : canvas.getAttribute("data-carrying");
      fire("drop");
      return { found: true, accepted: accepted, carrying: carrying };
    })()`,
  );
}

interface OpenedCards {
  /** Each viewer card, with the slot its pane stands in. */
  cards: { id: string; slot: number | null }[];
  firstResponderId: string | null;
  carrying: boolean;
}

async function readViewerCards(app: App): Promise<OpenedCards> {
  return app.evalJS<OpenedCards>(
    `(function () {
      var state = window.tugdeck.diag.getDeckState();
      var cards = state.cards
        .filter(function (c) { return c.componentId === "file-view"; })
        .map(function (c) {
          var pane = state.panes.filter(function (p) {
            return p.cardIds.indexOf(c.id) >= 0;
          })[0];
          return {
            id: c.id,
            slot: pane === undefined || pane.slot === undefined ? null : pane.slot,
          };
        });
      return {
        cards: cards,
        firstResponderId: window.__tug.getFirstResponderId(),
        carrying: document.querySelector("[data-carrying]") !== null,
      };
    })()`,
  );
}

describe.skipIf(!SHOULD_RUN)("at0946 — files dropped on open canvas", () => {
  test(
    "a drop opens in the place under the hand, all or nothing, reusing an open card",
    async () => {
      const dir = mkdtempSync(join(tmpdir(), "at0946-"));
      const imagePath = join(dir, "dropped-image.png");
      writeFileSync(imagePath, PNG_1X1);
      const folderPath = join(dir, "a-folder");
      mkdirSync(folderPath);

      const app = await launchTugApp({ testName: "at0946-canvas-file-drop" });
      try {
        await app.seedDeckState({ state: deck(), focusCardId: "A" });
        await app.waitForCondition<boolean>(
          `document.querySelector('.tug-slot-vacancy[data-vacant-slot="0"]') !== null &&
           document.querySelector('.tug-slot-vacancy[data-vacant-slot="1"]') !== null`,
          { timeoutMs: 8_000 },
        );
        await wait(AFTER_LAND_MS);

        // ── 1. A mixed drop is refused whole and opens nothing. ──
        {
          const drop = await dropOnVacancy(app, 0, [imagePath, folderPath], [true, false]);
          note(`mixed drop ${JSON.stringify(drop)}`);
          expect(drop.found, "slot 0's tile stands on the canvas").toBe(true);
          expect(
            drop.accepted,
            "a drag holding a file Tug cannot open is not accepted",
          ).toBe(false);
          await wait(AFTER_LAND_MS);
          const after = await readViewerCards(app);
          expect(after.cards, "and its drop opens no card at all").toEqual([]);
        }

        // ── 2. One openable image on an empty slot opens there. ──
        let opened: string;
        {
          const drop = await dropOnVacancy(app, 0, [imagePath], [true]);
          note(`slot 0 drop ${JSON.stringify(drop)}`);
          expect(drop.accepted, "an openable file over open canvas is accepted").toBe(true);
          expect(
            drop.carrying,
            "and wears the card drag's cue while it is over the canvas",
          ).toBe("card");
          await app.waitForCondition<boolean>(
            `window.tugdeck.diag.getDeckState().cards.some(function (c) { return c.componentId === "file-view"; })`,
            { timeoutMs: 5_000 },
          );
          await wait(AFTER_LAND_MS);
          const after = await readViewerCards(app);
          note(`after slot 0 drop ${JSON.stringify(after)}`);
          expect(after.cards.length, "the drop opened one viewer card").toBe(1);
          opened = after.cards[0].id;
          expect(after.cards[0].slot, "standing in the slot it was dropped on").toBe(0);
          expect(after.firstResponderId, "and it is the active card").toBe(opened);
          expect(after.carrying, "the cue is gone once the drop lands").toBe(false);
        }

        // ── 3. The same path dropped on another slot moves its card there. ──
        {
          // The card publishes its path once it has bound the file, and the
          // reuse reads that; a decoded image is the sign it has.
          const viewer = await waitForBodyReady(app, opened, 15_000);
          await viewer.waitForCondition<boolean>(
            `(function () {
              var el = document.querySelector('${CARD_IMG}');
              return el !== null && el.naturalWidth > 0;
            })()`,
            { timeoutMs: 15_000 },
          );
          const drop = await dropOnVacancy(app, 1, [imagePath], [true]);
          note(`slot 1 drop ${JSON.stringify(drop)}`);
          expect(drop.accepted, "the second drop is accepted too").toBe(true);
          await wait(AFTER_LAND_MS);
          const after = await readViewerCards(app);
          note(`after slot 1 drop ${JSON.stringify(after)}`);
          expect(
            after.cards.map((c) => c.id),
            "no second card opens for a path already open in the workspace",
          ).toEqual([opened]);
          expect(after.cards[0].slot, "the open card came to the slot it was dropped on").toBe(1);
          expect(after.firstResponderId, "and is the active card").toBe(opened);
        }
      } finally {
        await app.quitGracefully();
      }
    },
    TEST_TIMEOUT_MS,
  );
});
