/**
 * at0713-zoom-raster-crisp.test.ts — View › Zoom draws text at the zoom's own
 * resolution, never upscaled from a 100 % raster.
 *
 * View › Zoom is a `transform: scale(f)` on the deck root. A transform can be
 * composited two ways: by rasterizing the layer at its final scale, or by
 * rasterizing it at 1× and stretching the bitmap. The second is the soft, blurry
 * zoom this design exists to avoid, and nothing in layout can tell the two
 * apart — every rect is the same either way. So this test reads pixels, and it
 * reads them off the window as the window server composited it: a page's own
 * `screenshot` repaints the page at scale and never shows a stretched layer.
 *
 * A run of six `I` stems, light on dark, stands on a composited panel of its
 * own inside a card's frame, where the text people read is. At each factor the
 * glyph box is cropped out of the capture, and every horizontal scan through
 * the middle of the stems counts the device pixels each stem edge spends
 * between dark and light. A raster made at scale keeps that transition at the
 * antialiasing's own pixel or so at every factor; a stretched one widens it.
 *
 * The control is that stretch, made on purpose: at 1.0 the same panel stands
 * under a `scale()` of its own, which the host's device scale does not know of.
 * It has to read soft, or the instrument could not see the defect.
 *
 * Gating: `describe.skipIf(!SHOULD_RUN)`.
 *
 * @covers tugdeck/src/lib/page-zoom-store.ts
 */

import { describe, expect, test } from "bun:test";
import { launchTugApp, note, type App } from "./_harness";
import { decodePngFile } from "./_harness/png";
import { sessionCardShape } from "./_harness/shapes";

const SHOULD_RUN = process.env.TUGAPP_APP_TEST === "1";
const TEST_TIMEOUT_MS = 180_000;

const STEMS = 6;
// A raster reading, not layout geometry, so it is not one of the table's
// tolerances in `_harness/tolerances.ts`.
/** How much softer than 1.0 an edge may read, in device px, before it is a stretch. */
const SOFTNESS_TOLERANCE = 0.5;

/**
 * The probe panel, in the card's frame, under a `scale(stretch)` of its own:
 * 1 for the reading, above 1 for the control.
 */
const probeJs = (stretch: number): string => `(function () {
  var old = document.getElementById('at0713-probe');
  if (old !== null) old.remove();
  var outer = document.createElement('div');
  outer.id = 'at0713-probe';
  outer.style.cssText = 'position:absolute;left:20px;top:120px;z-index:2147483647;' +
    'pointer-events:none;transform-origin:0 0;' +
    (${stretch} === 1 ? '' : 'transform:scale(${stretch});');
  var panel = document.createElement('div');
  panel.style.cssText = 'will-change:transform;background:#000;color:#fff;padding:12px;' +
    'font:600 24px/1 -apple-system, "Helvetica Neue", sans-serif;letter-spacing:8px;';
  outer.appendChild(panel);
  var run = document.createElement('span');
  run.id = 'at0713-run';
  run.textContent = '${"I".repeat(STEMS)}';
  panel.appendChild(run);
  document.querySelector('.tug-pane').appendChild(outer);
  return true;
})()`;

/** Viewport rect of the glyph run in the card's page: left, top, width, height. */
type RunRect = [number, number, number, number];

const RUN_JS = `(function () {
  var range = document.createRange();
  range.selectNodeContents(document.getElementById('at0713-run'));
  var r = range.getBoundingClientRect();
  return [r.left, r.top, r.width, r.height];
})()`;

interface EdgeReading {
  factor: number;
  /** The control's own scale, 1 for a reading. */
  stretch: number;
  /** Mean device px an edge spends between the dark and light levels. */
  meanEdgePx: number;
  /** Stems found on the median scanline — the crop's sanity check. */
  stems: number;
  /** Stem width in device px, mean over the scanlines. */
  stemPx: number;
  scanlines: number;
}

async function readEdges(app: App, factor: number, stretch = 1): Promise<EdgeReading> {
  expect(await app.setPageZoom(factor)).toBeCloseTo(factor, 5);
  await app.body("A").evalJS<boolean>(probeJs(stretch));
  // The card's page takes the factor over the bus after the shell has, and its
  // layers re-raster after that.
  await new Promise((resolve) => setTimeout(resolve, 1_000));
  const rect = await app.body("A").evalJS<RunRect>(RUN_JS);
  const view = (await app.bodies()).find((b) => b.cardId === "A")?.frame;
  if (view === undefined) throw new Error("at0713: the card has no body view");
  const shot = await app.captureWindow();
  const png = decodePngFile(shot.path);
  const scale = shot.width / shot.contentWidth;
  // The capture is the whole window; its content is anchored at the bottom.
  const contentTop = shot.height / scale - shot.contentHeight;
  const l = rect[0] + view.x;
  const t = rect[1] + view.y + contentTop;
  const [, , w, h] = rect;
  const x0 = Math.round(l * scale);
  const x1 = Math.round((l + w) * scale);
  // The middle half of the run's line box: the stems' straight shafts, clear
  // of the serifless caps' ends.
  const y0 = Math.round((t + h * 0.3) * scale);
  const y1 = Math.round((t + h * 0.6) * scale);

  const edges: number[] = [];
  const widths: number[] = [];
  const stemCounts: number[] = [];
  for (let y = y0; y < y1; y++) {
    const row: number[] = [];
    for (let x = x0; x < x1; x++) {
      const i = (y * png.width + x) * 4;
      row.push(0.2126 * png.rgba[i]! + 0.7152 * png.rgba[i + 1]! + 0.0722 * png.rgba[i + 2]!);
    }
    const lo = Math.min(...row);
    const hi = Math.max(...row);
    if (hi - lo < 100) continue;
    const dark = lo + (hi - lo) * 0.15;
    const light = lo + (hi - lo) * 0.85;
    const mid = (lo + hi) / 2;
    // Walk the scanline: each run of pixels strictly between `dark` and
    // `light` that sits on a crossing of the midpoint is one edge.
    let stems = 0;
    let rising = -1;
    let x = 0;
    while (x < row.length) {
      if (row[x]! > dark && row[x]! < light) {
        const start = x;
        while (x < row.length && row[x]! > dark && row[x]! < light) x++;
        const before = start > 0 ? row[start - 1]! : lo;
        const after = x < row.length ? row[x]! : lo;
        if ((before < mid) !== (after < mid)) {
          edges.push(x - start);
          if (after >= mid) {
            rising = start;
          } else if (rising >= 0) {
            stems += 1;
            widths.push(x - rising);
            rising = -1;
          }
        }
        continue;
      }
      const prev = x > 0 ? row[x - 1]! : lo;
      if (prev <= dark && row[x]! >= light) {
        edges.push(0);
        rising = x;
      } else if (prev >= light && row[x]! <= dark) {
        edges.push(0);
        if (rising >= 0) {
          stems += 1;
          widths.push(x - rising);
          rising = -1;
        }
      }
      x++;
    }
    stemCounts.push(stems);
  }
  const mean = (xs: number[]): number =>
    xs.length === 0 ? Number.NaN : xs.reduce((a, b) => a + b, 0) / xs.length;
  stemCounts.sort((a, b) => a - b);
  return {
    factor,
    stretch,
    meanEdgePx: Math.round(mean(edges) * 100) / 100,
    stems: stemCounts[Math.floor(stemCounts.length / 2)] ?? 0,
    stemPx: Math.round(mean(widths) * 100) / 100,
    scanlines: stemCounts.length,
  };
}

describe.skipIf(!SHOULD_RUN)("AT0713: View › Zoom rasterizes at scale", () => {
  test(
    "a card's glyph edges at 0.5, 1.25 and 2.0 are no softer than at 1.0, and a stretched layer's are",
    async () => {
      const app = await launchTugApp({ testName: "at0713-zoom-raster-crisp" });
      try {
        await app.seedDeckState({ state: sessionCardShape({ width: 700, height: 600 }), focusCardId: "A" });
        await app.waitForCondition<boolean>(
          `(typeof window.__tug !== "undefined") && window.__tug.assertHostRootRegistered("A")`,
        );
        await app.body("A").waitForCondition<boolean>(`document.querySelector('.tug-pane') !== null`, {
          timeoutMs: 20_000,
        });
        const at1 = await readEdges(app, 1);
        const stretched = await readEdges(app, 1, 2);
        const stretchedQuarter = await readEdges(app, 1, 1.25);
        const at2 = await readEdges(app, 2);
        const atQuarter = await readEdges(app, 1.25);
        const atHalf = await readEdges(app, 0.5);
        await app.setPageZoom(1);
        note("stem edges by factor (device px)", { at1, at2, atQuarter, atHalf, stretched, stretchedQuarter });

        for (const reading of [at1, at2, atQuarter, atHalf, stretched, stretchedQuarter]) {
          // The crop found the run: every stem, on scanlines with real contrast.
          expect(reading.scanlines).toBeGreaterThan(3);
          expect(reading.stems).toBe(STEMS);
        }
        // The stems themselves scaled — the zoom happened in the pixels.
        expect(at2.stemPx).toBeGreaterThan(at1.stemPx * 1.6);
        // And their edges did not soften with them.
        expect(at2.meanEdgePx).toBeLessThanOrEqual(at1.meanEdgePx + SOFTNESS_TOLERANCE);
        expect(atQuarter.meanEdgePx).toBeLessThanOrEqual(at1.meanEdgePx + SOFTNESS_TOLERANCE);
        expect(atHalf.meanEdgePx).toBeLessThanOrEqual(at1.meanEdgePx + SOFTNESS_TOLERANCE);
        // The instrument sees a stretch: the same panel scaled behind the
        // host's back is softer than the zoom at the same size.
        expect(stretched.meanEdgePx).toBeGreaterThan(at1.meanEdgePx + SOFTNESS_TOLERANCE);
        expect(stretchedQuarter.meanEdgePx).toBeGreaterThan(atQuarter.meanEdgePx);
      } finally {
        await app.close();
      }
    },
    TEST_TIMEOUT_MS,
  );
});
