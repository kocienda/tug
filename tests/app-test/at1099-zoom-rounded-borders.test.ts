/**
 * at1099-zoom-rounded-borders.test.ts — a 1px border on a rounded box keeps
 * all four of its sides at every zoom.
 *
 * WebKit snaps a rounded box's right and bottom edges to device pixels from
 * the fraction of its position alone. That is only right when a layout px is a
 * whole number of device pixels: at 80 % on a 2× display (1.6) a third of the
 * bottom borders were not drawn at all and others were drawn double, by where
 * the box happened to stand. So under 2 the host rasterizes at a whole scale
 * (`ScreenFit.rasterScale`).
 *
 * Nothing in layout can see this, and neither can a page's own `screenshot`,
 * so the test reads the window as the window server composited it. A panel of
 * boxes stands in a card, each at its own fraction of a px, and every side's
 * light is summed across the few pixels it can fall on. A lost side sums to
 * nothing, and a doubled one to twice its neighbours, so up to 100 % no side
 * may reach twice the faintest.
 *
 * Gating: `describe.skipIf(!SHOULD_RUN)`.
 *
 * @covers tugapp/Sources/ScreenFit.swift
 * @covers tugdeck/src/lib/page-zoom-store.ts
 */

import { describe, expect, test } from "bun:test";

import { launchTugApp, note, type App } from "./_harness";
import { decodePngFile } from "./_harness/png";
import { sessionCardShape } from "./_harness/shapes";

const SHOULD_RUN = process.env.TUGAPP_APP_TEST === "1";
const TEST_TIMEOUT_MS = 180_000;

const COLUMNS = 10;
const ROWS = 10;
/** The light one fully lit device pixel adds to a side's sum. */
const LIT = 255;

/** White-bordered boxes on black, each at its own fraction of a px. */
const PANEL_JS = `(function () {
  var panel = document.createElement("div");
  panel.id = "at1099-panel";
  panel.style.cssText = "position:absolute;left:20px;top:80px;width:620px;height:400px;z-index:2147483647;" +
    "pointer-events:none;will-change:transform;background:#000;";
  for (var n = 0; n < ${COLUMNS * ROWS}; n++) {
    var box = document.createElement("i");
    box.style.cssText = "position:absolute;box-sizing:border-box;width:46px;height:24px;" +
      "border:1px solid #fff;border-radius:6px;" +
      "left:" + (10 + (n % ${COLUMNS}) * 60 + (n * 0.265625) % 1) + "px;" +
      "top:" + (10 + Math.floor(n / ${COLUMNS}) * 38 + (n * 0.171875) % 1) + "px;";
    panel.append(box);
  }
  document.querySelector(".tug-pane").append(panel);
  return true;
})()`;

type Rect = [left: number, top: number, width: number, height: number];

const BOXES_JS = `[].map.call(document.querySelectorAll("#at1099-panel i"), function (box) {
  var r = box.getBoundingClientRect();
  return [r.left, r.top, r.width, r.height];
})`;

type Sides = Record<"top" | "right" | "bottom" | "left", number[]>;

/** The light along the middle of every side of every box, as drawn. */
async function readSides(app: App, zoom: number): Promise<Sides> {
  expect(await app.setPageZoom(zoom)).toBeCloseTo(zoom, 5);
  // The card's page takes the factor after the shell has, and its layers are
  // drawn again after that.
  await new Promise((resolve) => setTimeout(resolve, 1_000));
  const boxes = await app.body("A").evalJS<Rect[]>(BOXES_JS);
  const view = (await app.bodies()).find((b) => b.cardId === "A")?.frame;
  if (view === undefined || view === null) throw new Error("at1099: the card has no body view");
  const shot = await app.captureWindow();
  const png = decodePngFile(shot.path);
  const scale = shot.width / shot.contentWidth;
  // The capture is the whole window; its content is anchored at the bottom.
  const contentTop = shot.height / scale - shot.contentHeight;
  const px = (x: number): number => Math.round((x + view.x) * scale);
  const py = (y: number): number => Math.round((y + view.y + contentTop) * scale);
  const green = (x: number, y: number): number => png.rgba[(y * png.width + x) * 4 + 1]!;
  const across = (read: (n: number) => number): number => {
    let sum = 0;
    for (let n = -4; n <= 4; n++) sum += read(n);
    return sum;
  };
  const sides: Sides = { top: [], right: [], bottom: [], left: [] };
  for (const [x, y, w, h] of boxes) {
    sides.top.push(across((n) => green(px(x + w / 2), py(y) + n)));
    sides.bottom.push(across((n) => green(px(x + w / 2), py(y + h) + n)));
    sides.left.push(across((n) => green(px(x) + n, py(y + h / 2))));
    sides.right.push(across((n) => green(px(x + w) + n, py(y + h / 2))));
  }
  return sides;
}

describe.skipIf(!SHOULD_RUN)("AT1099: rounded 1px borders under View › Zoom", () => {
  test(
    "every side of every box is drawn, and alike below 100 %",
    async () => {
      const app = await launchTugApp({ testName: "at1099-zoom-rounded-borders" });
      try {
        await app.seedDeckState({ state: sessionCardShape({ width: 700, height: 600 }), focusCardId: "A" });
        await app.body("A").waitForCondition<boolean>(`document.querySelector('.tug-pane') !== null`, {
          timeoutMs: 20_000,
        });
        await app.body("A").evalJS<boolean>(PANEL_JS);
        for (const zoom of [1, 0.7, 0.8, 0.9, 0.73, 1.25]) {
          const sides = await readSides(app, zoom);
          note(
            `at ${zoom}`,
            Object.entries(sides).map(([side, sums]) => `${side} ${Math.min(...sums)}..${Math.max(...sums)}`).join(", "),
          );
          for (const [side, sums] of Object.entries(sides)) {
            expect(sums.length).toBe(COLUMNS * ROWS);
            expect(Math.min(...sums), `the faintest ${side} at ${zoom}`).toBeGreaterThan(LIT / 2);
            if (zoom <= 1) {
              expect(Math.max(...sums) / Math.min(...sums), `${side}s alike at ${zoom}`).toBeLessThan(2);
            }
          }
        }
        await app.setPageZoom(1);
      } finally {
        await app.close();
      }
    },
    TEST_TIMEOUT_MS,
  );
});
