/**
 * at0710-zoom-same-layout.test.ts — a View › Zoom step changes scale and
 * nothing else: the deck root is scaled by the factor and sized to the window
 * ÷ the factor, so it fills the window, lays out at its 100 % layout, and its
 * type actually shrinks and grows.
 *
 * | Test                   | What would break without it                      |
 * |------------------------|--------------------------------------------------|
 * | root fills the window  | a deck floating in the window, or overrunning it |
 * | Z2 cells at every zoom | a mechanism that reflows the strip (`pageZoom`'s  |
 * |                        | 9px font floor grew the cells below 90 %)        |
 * | type scales            | a zoom that stops shrinking the face at 90 %     |
 * | shell paints no grid   | a second, unscaled lattice over the host's       |
 * | readout names factor   | a chord with no feedback, the wrong number, or a |
 * |                        | readout that never lets go                       |
 *
 * The zoom is set through the harness's `setPageZoom`, which runs the host's
 * own `MainWindow.applyPageZoom` and resolves once the deck's apply has — so
 * nothing here waits on a ratio. `devicePixelRatio` is asserted to be the
 * display's × the factor, or under 2 a whole number no lower: the host sets
 * each page's device scale to at least the size the transform shows it at, so
 * its layers are never stretched (`at1099` holds why it is whole).
 * A canvas sized from that ratio must therefore not multiply the factor in
 * again, which the card's own canvases are read for.
 *
 * @covers tugdeck/src/lib/page-zoom-store.ts
 * @covers tugdeck/src/lib/card-placement.ts
 * @covers tugdeck/src/globals.css
 * @covers tugapp/Sources/MainWindow.swift
 * @covers tugapp/Sources/TestHarness/TestHarnessConnection.swift
 * @covers tugdeck/src/components/chrome/zoom-readout.tsx
 * @covers tugdeck/src/components/chrome/zoom-readout.css
 * @covers tugdeck/src/overlay/overlay-main.ts
 * @covers tugdeck/src/components/tugways/cards/session-telemetry-cell.tsx
 * @covers tugdeck/src/components/tugways/cards/session-telemetry-cell.css
 */

import { describe, expect, test } from "bun:test";

import { launchTugApp, note, type App } from "./_harness";
import { overlayReady } from "./overlay-fixture";
import { sessionCardShape } from "./_harness/shapes";

const SHOULD_RUN = process.env.TUGAPP_APP_TEST === "1";
const TEST_TIMEOUT_MS = 180_000;
const FEED_CODE_OUTPUT = 0x40;
const SID = "at0710-A";

/** Wide enough that all five Z2 cells show at 100 %. */
const CARD_WIDTH = 700;

/** Every step View › Zoom can reach, 50 % to 200 % in 10 % steps, 100 %
 *  excepted as the baseline. */
const ZOOM_FACTORS = Array.from({ length: 16 }, (_, i) => (50 + i * 10) / 100).filter(
  (f) => f !== 1,
);

/** One committed prompt → reply turn, so Z2 has its readings. */
async function seedTurn(app: App): Promise<void> {
  const frame = (decoded: Record<string, unknown>): Promise<unknown> =>
    app.driveSession("A", {
      op: "ingestFrame",
      feedId: FEED_CODE_OUTPUT,
      decoded: { tug_session_id: SID, ...decoded },
    });
  const msgId = `${SID}-m0`;
  await app.driveSession("A", { op: "send", text: "prompt 0" });
  await frame({ type: "prompt_anchor", promptUuid: `${SID}-u0` });
  await frame({ type: "content_block_start", msg_id: msgId, block_index: 0, kind: "text" });
  await frame({
    type: "assistant_text",
    seq: 0,
    rev: 0,
    status: "complete",
    msg_id: msgId,
    block_index: 0,
    text: "reply 0",
    is_partial: false,
  });
  await frame({ type: "turn_complete", seq: 0, msg_id: msgId, result: "success" });
}

// Kept local: every file's `standUp` launches into its own deck and transcript,
// so the name is shared and the function is not.
async function standUp(testName: string): Promise<App> {
  const app = await launchTugApp({ testName });
  // `awaitEngineReady` reads the deck trace, which records only when enabled.
  await app.enableDeckTrace(true);
  await app.seedDeckState({ state: sessionCardShape({ width: CARD_WIDTH, height: 700 }), focusCardId: "A" });
  await app.waitForCondition<boolean>(
    `(typeof window.__tug !== "undefined") && window.__tug.assertHostRootRegistered("A")`,
  );
  await app.bindSession("A", { tugSessionId: SID });
  await app.awaitEngineReady("A", { timeoutMs: 20_000 });
  await seedTurn(app);
  try {
    await app.body("A").waitForCondition<boolean>(
      `document.querySelectorAll('[data-card-id="A"] [data-slot="session-card-status-bar"] [data-slot="status-cell"]').length === 5`,
      { timeoutMs: 20_000 },
    );
  } catch (err) {
    note(
      "Z2 strip at timeout",
      await app.body("A").evalJS<string>(
        `(document.querySelector('[data-card-id="A"] [data-slot="session-card-status-bar"]') || {outerHTML: "no strip"}).outerHTML.slice(0, 1500)`,
      ),
    );
    throw err;
  }
  return app;
}

interface ZoomReading {
  /** The window, viewport px. */
  innerWidth: number;
  innerHeight: number;
  devicePixelRatio: number;
  /** The deck root: its screen rect (viewport px), its layout size, its
   *  computed transform. */
  rootRect: { left: number; top: number; width: number; height: number };
  rootLayout: { width: number; height: number };
  rootTransform: string;
  rootGrid: boolean;
  bodyGrid: boolean;
  /** Z2: the cells shown, by priority, and each one's layout width. */
  shown: string[];
  cells: Record<string, number>;
  /** How far the row's content runs past its box, layout px; 0 when it fits. */
  overflow: number;
  /** A Z2 value's face, layout px, and its text's screen height. */
  fontSize: number;
  textRectHeight: number;
  /** Each canvas in the card: its backing width, and the width it is shown at, viewport px. */
  canvases: { pixels: number; shown: number }[];
}

type DeckReading = Pick<
  ZoomReading,
  "innerWidth" | "innerHeight" | "devicePixelRatio" | "rootRect" | "rootLayout" | "rootTransform" | "rootGrid" | "bodyGrid"
>;
type StripReading = Pick<ZoomReading, "shown" | "cells" | "overflow" | "fontSize" | "textRectHeight" | "canvases">;

/**
 * One reading at `zoom`, each half in its own page. The window, the deck root
 * and its grid are the shell's: the root that fills the window is the shell's
 * `#deck-container`, and a body's root is its pane, which wears no grid
 * (`body-page.css`). Z2 is card A's, in its body — read once the body has
 * taken the factor itself, which it hears from the shell a beat after the
 * shell's own apply has resolved.
 */
async function read(app: App, zoom: number): Promise<ZoomReading> {
  // card-dom: shell — the deck root, its grid and the window are the shell's.
  const deck = await app.evalJS<DeckReading>(`(function () {
  var root = document.getElementById("deck-container");
  var r = root.getBoundingClientRect();
  var round = function (n) { return Math.round(n * 100) / 100; };
  return {
    innerWidth: window.innerWidth,
    innerHeight: window.innerHeight,
    devicePixelRatio: window.devicePixelRatio,
    rootRect: { left: round(r.left), top: round(r.top), width: round(r.width), height: round(r.height) },
    rootLayout: { width: root.offsetWidth, height: root.offsetHeight },
    rootTransform: getComputedStyle(root).transform,
    rootGrid: getComputedStyle(root).backgroundImage !== "none",
    bodyGrid: getComputedStyle(document.body).backgroundImage !== "none",
  };
})()`);
  const bodyTransform = zoom === 1 ? "none" : `matrix(${zoom}, 0, 0, ${zoom}, 0, 0)`;
  await app.body("A").waitForCondition<boolean>(
    `getComputedStyle(document.getElementById("deck-container")).transform === ${JSON.stringify(bodyTransform)}`,
    { timeoutMs: 2_000 },
  );
  // The card's canvases re-render for the new ratio a frame or two after it
  // moves.
  await new Promise<void>((resolve) => setTimeout(resolve, 150));
  const strip = await app.body("A").evalJS<StripReading>(`(function () {
  var bar = document.querySelector('[data-card-id="A"] [data-slot="session-card-status-bar"]');
  var all = [].slice.call(bar.querySelectorAll('[data-slot="status-cell"][data-priority]'))
    .filter(function (c) { return getComputedStyle(c).display !== "none"; });
  var cells = {};
  all.forEach(function (c) { cells[c.getAttribute("data-priority")] = c.offsetWidth; });
  var row = bar.firstElementChild;
  var cell = all[0];
  var range = document.createRange();
  range.selectNodeContents(cell);
  var round = function (n) { return Math.round(n * 100) / 100; };
  return {
    shown: all.map(function (c) { return c.getAttribute("data-priority"); }),
    cells: cells,
    overflow: row === null ? 0 : Math.max(0, row.scrollWidth - row.clientWidth),
    fontSize: parseFloat(getComputedStyle(cell).fontSize),
    textRectHeight: round(range.getBoundingClientRect().height),
    canvases: [].slice.call(document.querySelectorAll('[data-card-id="A"] canvas'))
      .map(function (c) { return { pixels: c.width, shown: round(c.getBoundingClientRect().width) }; })
      .filter(function (c) { return c.shown > 0; }),
  };
})()`);
  return { ...deck, ...strip };
}

describe.skipIf(!SHOULD_RUN)("AT0710: a zoom changes scale and nothing else", () => {
  test(
    "the root fills the window and Z2 keeps its cells at every factor from 50 % to 200 %",
    async () => {
      const app = await standUp("at0710-z2-cells");
      try {
        const baseline = await read(app, 1);
        expect(baseline.shown.length).toBe(5);
        expect(baseline.rootTransform).toBe("none");
        // The grid is the host's ground beneath the shell, scaled by the
        // factor (`body-grounding/floor-host.test.ts` holds its lattice at
        // each zoom); the shell paints none of its own.
        expect(baseline.rootGrid, "the shell's root paints no grid").toBe(false);
        expect(baseline.bodyGrid, "nor does its body").toBe(false);

        const readings: Record<string, ZoomReading> = { "1": baseline };
        for (const zoom of ZOOM_FACTORS) {
          const taken = await app.setPageZoom(zoom);
          expect(taken).toBeCloseTo(zoom, 5);
          readings[String(zoom)] = await read(app, zoom);
        }
        await app.setPageZoom(1);
        const back = await read(app, 1);
        note("readings by zoom", readings);

        for (const zoom of ZOOM_FACTORS) {
          const at = readings[String(zoom)];
          const label = `at ${zoom}`;
          // The ratio is raster px per layout px: the display's × the factor,
          // or under 2 a whole number above it.
          const size = baseline.devicePixelRatio * zoom;
          if (size >= 2 || Number.isInteger(size)) {
            expect(at.devicePixelRatio, label).toBeCloseTo(size, 3);
          } else {
            expect(Number.isInteger(at.devicePixelRatio), `whole ratio ${label}`).toBe(true);
            expect(at.devicePixelRatio, label).toBeGreaterThan(size);
            expect(at.devicePixelRatio, label).toBeLessThanOrEqual(3);
          }
          // And a canvas holds one pixel for each raster px it covers: the
          // factor in once, not twice.
          expect(at.canvases.length, `canvases ${label}`).toBeGreaterThan(0);
          for (const canvas of at.canvases) {
            const layoutWidth = canvas.shown / zoom;
            expect(Math.abs(canvas.pixels - layoutWidth * at.devicePixelRatio), `canvas ${label}`).toBeLessThanOrEqual(2);
          }
          expect(at.rootTransform, label).toBe(`matrix(${zoom}, 0, 0, ${zoom}, 0, 0)`);
          // The scaled root fills the window exactly…
          expect(at.rootRect.left, label).toBe(0);
          expect(at.rootRect.top, label).toBe(0);
          expect(Math.abs(at.rootRect.width - at.innerWidth), label).toBeLessThanOrEqual(1);
          expect(Math.abs(at.rootRect.height - at.innerHeight), label).toBeLessThanOrEqual(1);
          // …because it lays out in the window ÷ the factor.
          expect(Math.abs(at.rootLayout.width - at.innerWidth / zoom), label).toBeLessThanOrEqual(1);
          expect(Math.abs(at.rootLayout.height - at.innerHeight / zoom), label).toBeLessThanOrEqual(1);
          // Z2 is the 100 % strip: the same cells, the same boxes, no overrun.
          expect(at.shown, label).toEqual(baseline.shown);
          for (const [priority, width] of Object.entries(baseline.cells)) {
            expect(Math.abs(at.cells[priority] - width), `${priority} cell ${label}`).toBeLessThanOrEqual(1);
          }
          expect(at.overflow, `row overflow ${label}`).toBe(0);
          // The face is the same in layout px and scales on screen — below
          // 90 % too, where `pageZoom` stopped shrinking it.
          expect(at.fontSize, label).toBe(baseline.fontSize);
          expect(
            Math.abs(at.textRectHeight - baseline.textRectHeight * zoom),
            `text height ${label}`,
          ).toBeLessThanOrEqual(0.5);
        }
        // Back at 100 % the deck carries no transform at all.
        expect(back.rootTransform).toBe("none");
        expect(back.rootRect).toEqual(baseline.rootRect);
      } finally {
        await app.close();
      }
    },
    TEST_TIMEOUT_MS,
  );

  test(
    "the readout names the factor in the task that writes the transform, and lets go once the step settles",
    async () => {
      const app = await standUp("at0710-readout");
      try {
        // The readout is drawn in the overlay page, above every card ([B08]).
        // That page applies the deck's zoom to its own root from the shell's
        // facts, and the readout is raised in the task that writes that
        // transform. A mutation observer delivers once per task, so each
        // batch it records is one task's writes: the batch that carries the
        // new transform has to carry the readout, shown and naming it.
        const ui = await overlayReady(app);
        await ui.evalJS<boolean>(`(function () {
  var log = [];
  var deck = document.getElementById("deck-container");
  var snap = function (kind) {
    var el = document.querySelector('[data-testid="zoom-readout"]');
    log.push({
      kind: kind,
      transform: deck.style.transform,
      readout: el === null ? null : { state: el.getAttribute("data-state"), text: el.textContent },
    });
  };
  snap("before");
  var observer = new MutationObserver(function () { snap("task"); });
  observer.observe(document.documentElement, { subtree: true, attributes: true, childList: true, characterData: true });
  window.__at0710 = { log: log, observer: observer };
  return true;
})()`);
        await app.setPageZoom(0.9);
        // Leaving once the step settled.
        await ui.waitForCondition<boolean>(
          `document.querySelector('[data-testid="zoom-readout"]').getAttribute("data-state") === "leaving"`,
          { timeoutMs: 5_000 },
        );
        const log = await ui.evalJS<
          Array<{
            kind: string;
            transform: string;
            readout: { state: string; text: string } | null;
          }>
        >(`(function () {
  var rec = window.__at0710;
  rec.observer.disconnect();
  delete window.__at0710;
  return rec.log;
})()`);
        note("zoom step", log);

        expect(log[0]).toEqual({
          kind: "before",
          transform: "",
          readout: { state: "hidden", text: "" },
        });
        // Up, naming the target, in the same task as the transform.
        const stepped = log.find((e) => e.transform === "scale(0.9)");
        expect(stepped, "the overlay's root took the step").toBeDefined();
        expect(stepped?.readout).toEqual({ state: "shown", text: "90%" });
        // Gone after its hold and fade.
        await ui.waitForCondition<boolean>(
          `getComputedStyle(document.querySelector('[data-testid="zoom-readout"]')).visibility === "hidden"`,
          { timeoutMs: 5_000 },
        );
        await app.setPageZoom(1);
      } finally {
        await app.close();
      }
    },
    TEST_TIMEOUT_MS,
  );
});
