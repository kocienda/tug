/**
 * at0978-preview-zoom.test.ts — the app-wide preview zooms open from the
 * thumbnail a card asked it from, and back to the thumbnail of the item on
 * show when it closes.
 *
 * A card's thumbnail asks the shell for the preview (`lib/preview-request.ts`)
 * and the overlay draws it over the whole window, on the shared zoom
 * rectangles (`chrome/zoom-rects.ts`). Driven here from a Text card's own
 * page through the test surface's `requestPreview` — the same ask a
 * thumbnail makes — with two stand-in thumbnails planted in that page.
 * This holds:
 *
 *  - **Open.** The rectangles run from the first thumbnail, converted from
 *    the card's page to window points, to the panel, which stands in a
 *    dialog over the window and paints the image at no more than its
 *    natural width.
 *  - **Paging, then Escape.** Right Arrow pages to the second item, and
 *    Escape closes on it: the rectangles run from the panel back to the
 *    second thumbnail — the one on show, not the one opened from — the card
 *    hears `closed` on item 1, the overlay gives the window back, and the
 *    card has the keyboard again.
 *  - **Space, with nothing to run back to.** Opened again, Space closes it;
 *    the card says the item's thumbnail is not on screen, so no rectangle
 *    runs on the close and the panel leaves by its fade.
 *
 * The timing scale is set to 1 by this file rather than inherited, and the
 * overlay's frames are sampled each frame through each gesture.
 *
 * @covers tugdeck/src/components/chrome/preview-overlay.tsx
 * @covers tugdeck/src/components/chrome/preview-overlay.css
 * @covers tugdeck/src/lib/preview-request.ts
 * @covers tugdeck/src/lib/preview-geometry.ts
 * @covers tugdeck/src/lib/overlay-shell.ts
 * @covers tugdeck/src/bus/declarations/overlay.ts
 * @covers tugdeck/src/overlay/overlay-census.ts
 */

import { describe, expect, test } from "bun:test";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { deflateSync } from "node:zlib";

import { launchTugApp, note, type App, type BodyApp } from "./_harness";
import { mkTempTugbank, rmTempTugbank, seedTugbankForLaunch, tugbankWrite } from "./_harness/tugbank-helpers";
import { overlayReady } from "./overlay-fixture";

const SHOULD_RUN = process.env.TUGAPP_APP_TEST === "1";
const TEST_TIMEOUT_MS = 180_000;

const CARD = "T";
const PANEL = `[data-slot="preview-overlay"]`;
const IMAGE = `${PANEL} [data-slot="preview-lightbox__image"]`;
const LAYER = `[data-slot="zoom-rects"]`;
const THUMB_A = `[data-at0978="a"]`;
const THUMB_B = `[data-at0978="b"]`;

/** How near its figure a frame has to stand: a sample's rounding, and no more. */
const ARRIVAL_PX = 3;

/** The image's own size: smaller than the window, so the panel draws it at this width. */
const IMAGE_W = 480;
const IMAGE_H = 320;

interface Box {
  left: number;
  top: number;
  width: number;
  height: number;
}

interface Sample {
  t: number;
  lit: Box[];
  panel: boolean;
}

// ---------------------------------------------------------------------------
// A PNG of one colour, written to disk for the preview to paint from its path
// ---------------------------------------------------------------------------

const CRC_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let n = 0; n < 256; n += 1) {
    let c = n;
    for (let k = 0; k < 8; k += 1) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    table[n] = c >>> 0;
  }
  return table;
})();

function crc32(bytes: Buffer): number {
  let c = 0xffffffff;
  for (const b of bytes) c = CRC_TABLE[(c ^ b) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

function chunk(type: string, data: Buffer): Buffer {
  const head = Buffer.alloc(4);
  head.writeUInt32BE(data.length);
  const body = Buffer.concat([Buffer.from(type, "ascii"), data]);
  const tail = Buffer.alloc(4);
  tail.writeUInt32BE(crc32(body));
  return Buffer.concat([head, body, tail]);
}

function solidPng(width: number, height: number, rgb: [number, number, number]): Buffer {
  const header = Buffer.alloc(13);
  header.writeUInt32BE(width, 0);
  header.writeUInt32BE(height, 4);
  header[8] = 8; // bit depth
  header[9] = 2; // truecolour
  const row = Buffer.alloc(1 + width * 3);
  for (let x = 0; x < width; x += 1) row.set(rgb, 1 + x * 3);
  const raw = Buffer.concat(Array.from({ length: height }, () => row));
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk("IHDR", header),
    chunk("IDAT", deflateSync(raw)),
    chunk("IEND", Buffer.alloc(0)),
  ]);
}

// ---------------------------------------------------------------------------
// The deck, the thumbnails, and the overlay's frames
// ---------------------------------------------------------------------------

function layoutBlob(): Record<string, unknown> {
  return {
    version: 5,
    activeSpaceId: "home",
    spaces: [
      {
        id: "home",
        name: "Home",
        deck: {
          cards: [{ id: CARD, componentId: "text", title: "File", closable: true }],
          panes: [
            {
              id: "p-t",
              position: { x: 60, y: 60 },
              size: { width: 700, height: 500 },
              cardIds: [CARD],
              activeCardId: CARD,
              title: "",
              acceptsFamilies: ["standard"],
            },
          ],
          activePaneId: "p-t",
          imposition: { kind: "one-up", sidebars: {} },
          hasFocus: true,
        },
      },
    ],
  };
}

/**
 * Plant two stand-in thumbnails in the card's pane, where a thumbnail stands
 * in a transcript: a card measures what it asks from inside its pane.
 */
async function plantThumbnails(card: BodyApp): Promise<void> {
  await card.evalJS<null>(
    `(function () {
       var pane = document.querySelector('.tug-pane');
       if (pane === null) throw new Error('no pane in the card page');
       var plant = function (key, left) {
         var el = document.createElement('div');
         el.setAttribute('data-at0978', key);
         el.style.cssText = 'position:absolute;top:120px;left:' + left + 'px;width:64px;height:48px;background:#888;z-index:10;';
         pane.appendChild(el);
       };
       plant('a', 120);
       plant('b', 260);
       return null;
     })()`,
  );
}

/** `selector`'s box in window points: the card page's box, offset by its pane in the shell. */
async function windowBoxOf(app: App, body: BodyApp, selector: string): Promise<Box> {
  const local = await body.evalJS<Box | null>(
    `(function () {
       var el = document.querySelector(${JSON.stringify(selector)});
       if (el === null) return null;
       var r = el.getBoundingClientRect();
       var root = getComputedStyle(document.documentElement);
       var deck = document.getElementById('deck-container');
       var zoom = deck === null ? 1 : deck.getBoundingClientRect().width / deck.offsetWidth;
       var inset = function (side) { return parseFloat(root.getPropertyValue('--tug-card-inset-' + side)) * zoom; };
       return { left: r.left - inset('left'), top: r.top - inset('top'), width: r.width, height: r.height };
     })()`,
  );
  if (local === null) throw new Error(`${selector} is not in card ${body.cardId}'s page`);
  // card-dom: shell
  const origin = await app.evalJS<{ x: number; y: number }>(
    `(function () {
       var placeholder = document.querySelector('[data-body-placeholder][data-card-id=${JSON.stringify(body.cardId)}]');
       var r = placeholder.closest('.tug-pane').getBoundingClientRect();
       return { x: r.x, y: r.y };
     })()`,
  );
  return { left: local.left + origin.x, top: local.top + origin.y, width: local.width, height: local.height };
}

/** Start sampling the overlay's lit rectangles and the panel's presence each frame, for `ms`. */
async function armCensus(overlay: BodyApp, ms: number): Promise<void> {
  await overlay.evalJS<null>(
    `(function () {
       document.documentElement.style.setProperty("--tug-timing", "1");
       window.__at0978 = { samples: [], done: false };
       var t0 = performance.now();
       var tick = function () {
         var layer = document.querySelector(${JSON.stringify(LAYER)});
         var rects = layer === null ? [] : Array.prototype.slice.call(layer.children);
         var lit = [];
         for (var i = 0; i < rects.length; i += 1) {
           if (!(parseFloat(getComputedStyle(rects[i]).opacity) > 0.01)) continue;
           var r = rects[i].getBoundingClientRect();
           lit.push({ left: r.left, top: r.top, width: r.width, height: r.height });
         }
         window.__at0978.samples.push({
           t: performance.now() - t0,
           lit: lit,
           panel: document.querySelector(${JSON.stringify(PANEL)}) !== null,
         });
         if (performance.now() - t0 >= ${ms}) window.__at0978.done = true;
         else requestAnimationFrame(tick);
       };
       requestAnimationFrame(tick);
       return null;
     })()`,
  );
}

async function readCensus(overlay: BodyApp): Promise<Sample[]> {
  await overlay.waitForCondition<boolean>(`window.__at0978.done === true`, { timeoutMs: 8_000 });
  return overlay.evalJS<Sample[]>(`window.__at0978.samples`);
}

function near(a: Box, b: Box): boolean {
  return (
    Math.abs(a.left - b.left) <= ARRIVAL_PX &&
    Math.abs(a.top - b.top) <= ARRIVAL_PX &&
    Math.abs(a.width - b.width) <= ARRIVAL_PX &&
    Math.abs(a.height - b.height) <= ARRIVAL_PX
  );
}

/** The first and last lit boxes of a census, for the reader of a red run. */
function ends(samples: Sample[]): { first: Box | undefined; last: Box | undefined } {
  const lit = samples.filter((s) => s.lit.length > 0);
  return { first: lit[0]?.lit[0], last: lit[lit.length - 1]?.lit[lit[lit.length - 1].lit.length - 1] };
}

/** Whether some lit frame stood on `box`. */
function litOn(samples: Sample[], box: Box): boolean {
  return samples.some((s) => s.lit.some((b) => near(b, box)));
}

/** The panel's box, once its zoom in has landed and it stands at full opacity. */
async function panelBox(overlay: BodyApp): Promise<Box> {
  await overlay.waitForCondition<boolean>(
    `(function () {
       var d = document.querySelector(${JSON.stringify(PANEL)});
       var img = document.querySelector(${JSON.stringify(IMAGE)});
       var layer = document.querySelector(${JSON.stringify(LAYER)});
       return d !== null && img !== null && img.complete && img.naturalWidth > 0 &&
         (layer === null || layer.children.length === 0) &&
         parseFloat(getComputedStyle(d).opacity) >= 0.99;
     })()`,
    { timeoutMs: 10_000 },
  );
  return overlay.evalJS<Box>(
    `(function () {
       var r = document.querySelector(${JSON.stringify(PANEL)}).getBoundingClientRect();
       return { left: r.left, top: r.top, width: r.width, height: r.height };
     })()`,
  );
}

async function panelGone(overlay: BodyApp): Promise<void> {
  await overlay.waitForCondition<boolean>(
    `document.querySelector(${JSON.stringify(PANEL)}) === null && document.documentElement.getAttribute("data-overlay-claim-state") !== "all"`,
    { timeoutMs: 8_000 },
  );
}

describe.skipIf(!SHOULD_RUN)("at0978 — the app-wide preview zooms from its thumbnail and back", () => {
  test(
    "open zooms from the thumbnail; a close runs back to the item on show's thumbnail, or fades when it is not on screen",
    async () => {
      const dir = fs.mkdtempSync(path.join(os.tmpdir(), "at0978-"));
      const first = path.join(dir, "first.png");
      const second = path.join(dir, "second.png");
      fs.writeFileSync(first, solidPng(IMAGE_W, IMAGE_H, [40, 120, 200]));
      fs.writeFileSync(second, solidPng(IMAGE_W, IMAGE_H, [200, 120, 40]));
      const items = [
        { key: "first", title: "first.png", source: { kind: "image-path", path: first } },
        { key: "second", title: "second.png", source: { kind: "image-path", path: second } },
      ];

      const tugbankPath = mkTempTugbank();
      seedTugbankForLaunch(tugbankPath);
      tugbankWrite(tugbankPath, "dev.tugapp.deck.layout", "layout", "json", JSON.stringify(layoutBlob()));
      const app = await launchTugApp({
        testName: "at0978-preview-zoom",
        env: { TUGBANK_PATH: tugbankPath },
        skipAccessibilityPreflight: true,
        persistInTestMode: true,
        restoreInTestMode: true,
      });
      try {
        const card = app.body(CARD);
        await card.waitForCondition<boolean>(`typeof window.__tug !== "undefined" && typeof window.__tug.requestPreview === "function"`, {
          timeoutMs: 25_000,
        });
        const overlay = await overlayReady(app);
        await plantThumbnails(card);
        const thumbA = await windowBoxOf(app, card, THUMB_A);
        const thumbB = await windowBoxOf(app, card, THUMB_B);
        const ask = (locate: string[]): Promise<string> =>
          card.evalJS<string>(
            `window.__tug.requestPreview(${JSON.stringify(CARD)}, ${JSON.stringify(JSON.stringify(items))}, 0, ${JSON.stringify(THUMB_A)}, ${JSON.stringify(JSON.stringify(locate))})`,
          );

        // ---- Open: thumbnail → panel ------------------------------------------
        await armCensus(overlay, 1500);
        await ask([THUMB_A, THUMB_B]);
        const panel = await panelBox(overlay);
        const opened = await readCensus(overlay);
        const facts = await overlay.evalJS<{ role: string; drawn: number; windowWidth: number }>(
          `(function () {
             var d = document.querySelector(${JSON.stringify(PANEL)});
             return {
               role: d.getAttribute("role") || "",
               drawn: document.querySelector(${JSON.stringify(IMAGE)}).getBoundingClientRect().width,
               windowWidth: window.innerWidth
             };
           })()`,
        );
        note("at0978 open", JSON.stringify({ thumbA, panel, facts, frames: opened.filter((s) => s.lit.length > 0).length, ...ends(opened) }));
        expect(facts.role, "the preview stands in a dialog, which claims the window").toBe("dialog");
        expect(facts.drawn, "an image smaller than the window is drawn at no more than its natural width").toBeLessThanOrEqual(IMAGE_W + 1);
        expect(litOn(opened, thumbA), "the open's first rectangle stands on the thumbnail, in window points").toBe(true);
        expect(litOn(opened, panel), "the open's last rectangle stands on the panel").toBe(true);

        // ---- Page to the second item, then Escape: panel → its thumbnail ------
        await app.nativeKey("ArrowRight");
        await overlay.waitForCondition<boolean>(
          `(function () { var img = document.querySelector(${JSON.stringify(IMAGE)}); return img !== null && img.src.indexOf("second.png") >= 0; })()`,
          { timeoutMs: 5_000 },
        );
        const paged = await panelBox(overlay);
        await armCensus(overlay, 1500);
        await app.nativeKey("Escape");
        await panelGone(overlay);
        const closed = await readCensus(overlay);
        note("at0978 escape", JSON.stringify({ thumbB, paged, frames: closed.filter((s) => s.lit.length > 0).length, ...ends(closed) }));
        expect(litOn(closed, paged), "the close's first rectangle stands on the panel").toBe(true);
        expect(litOn(closed, thumbB), "the close runs back to the thumbnail of the item on show").toBe(true);
        expect(litOn(closed, thumbA), "and not to the one it opened from").toBe(false);
        expect(await card.evalJS<unknown[]>(`window.__tug.previewOutcomes()`)).toEqual([{ kind: "closed", index: 1 }]);
        await card.waitForCondition<boolean>(`document.hasFocus()`, { timeoutMs: 5_000 });

        // ---- Space, with the thumbnail off screen: a fade and no run ----------
        await ask(["", ""]);
        await panelBox(overlay);
        await armCensus(overlay, 1200);
        await app.nativeKey(" ");
        await panelGone(overlay);
        const faded = await readCensus(overlay);
        note("at0978 space", JSON.stringify({ frames: faded.filter((s) => s.lit.length > 0).length }));
        expect(faded.some((s) => s.lit.length > 0), "a close with nothing to run back to runs no rectangle").toBe(false);
        expect(await card.evalJS<unknown[]>(`window.__tug.previewOutcomes()`)).toEqual([
          { kind: "closed", index: 1 },
          { kind: "closed", index: 0 },
        ]);
      } finally {
        await app.close();
        rmTempTugbank(tugbankPath);
        fs.rmSync(dir, { recursive: true, force: true });
      }
    },
    TEST_TIMEOUT_MS,
  );
});
