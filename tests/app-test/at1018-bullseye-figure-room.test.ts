/**
 * at1018-bullseye-figure-room.test.ts — a figure takes the card's room in
 * bullseye, and only a figure does.
 *
 * A Comfy card's diagram of about 1000 px shrinks to its floor and scrolls
 * sideways. In bullseye the card is Wide and the diagram is drawn at full
 * size, centred on the card, from a fence and from a command alike. This holds:
 *
 *  - The wide diagram scrolls before bullseye and not in it, where it is
 *    drawn at its natural width; its keyed table stays in the text column,
 *    centred beneath it.
 *  - A diagram narrower than the column stands where and as wide as it did.
 *  - A Bash block widens to hold its diagram, and its header stays in the column.
 *  - An image alone in its paragraph takes its own width; a small one alone,
 *    one among words and one in a list stay in the column.
 *  - At a transcript zoom where the diagram is wider than the card, it spans
 *    the card and no more.
 *  - A window made narrower while bullseye is held narrows the card to the
 *    band and leaves the text column its width; made wide again, it is as it was.
 *  - Leaving puts every one of them back.
 *
 * @covers tugdeck/src/components/tugways/body-kinds/chart-block.css
 * @covers tugdeck/src/components/tugways/body-kinds/chart-block.tsx
 * @covers tugdeck/src/components/tugways/cards/blocks/bash-tool-block.css
 * @covers tugdeck/src/components/tugways/cards/blocks/bash-tool-block.tsx
 * @covers tugdeck/src/components/tugways/cards/session-card.css
 * @covers tugdeck/src/lib/chart/render-chart.ts
 * @covers tugdeck/src/lib/markdown/enhance-img.ts
 * @covers tugdeck/styles/tugx-md.css
 */

import { describe, expect, test } from "bun:test";
import { mkdtempSync, realpathSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { crc32, deflateSync } from "node:zlib";

import { launchTugApp, note, type App } from "./_harness";
import { sessionCardShape } from "./_harness/shapes";

const SHOULD_RUN = process.env.TUGAPP_APP_TEST === "1";
const TEST_TIMEOUT_MS = 120_000;
const FEED_CODE_OUTPUT = 0x40;
const SID = "at1018-A";

/** How far apart two edges may read and still be one: the view's whole-point rounding. */
const EDGE_PX = 1.5;

/** The deck's floor: a window whose band is under Wide, and narrower than which the deck is drawn smaller instead. */
const NARROW_WINDOW_PX = 1200;

const box = (id: string, key: number | null) => ({
  id,
  name: `The part called ${id}`,
  ...(key === null ? {} : { rows: [{ key, name: `keyed ${id}`, what: `What ${id} does.` }] }),
});

/** A flow of `ids` in a row, its second box keyed. */
function flow(title: string, ids: readonly string[]): unknown {
  return {
    tugdiagram: 1,
    form: "flow",
    title,
    columns: ids.map((id, i) => [box(id, i === 1 ? 1 : null)]),
    edges: ids.slice(1).map((id, i) => ({ from: ids[i], to: id })),
  };
}

const WIDE = ["alpha", "bravo", "charlie", "delta", "echo"];
const SMALL = ["alpha", "bravo"];

/** A grey PNG of `width` by `height`, as a data URI. */
function png(width: number, height: number): string {
  const chunk = (type: string, data: Buffer): Buffer => {
    const body = Buffer.concat([Buffer.from(type, "latin1"), data]);
    const size = Buffer.alloc(4);
    size.writeUInt32BE(data.length);
    const sum = Buffer.alloc(4);
    sum.writeUInt32BE(crc32(body));
    return Buffer.concat([size, body, sum]);
  };
  const head = Buffer.alloc(13);
  head.writeUInt32BE(width, 0);
  head.writeUInt32BE(height, 4);
  head[8] = 8;
  const rows = Buffer.alloc((width + 1) * height, 0x80);
  for (let y = 0; y < height; y++) rows[y * (width + 1)] = 0;
  const bytes = Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk("IHDR", head),
    chunk("IDAT", deflateSync(rows)),
    chunk("IEND", Buffer.alloc(0)),
  ]);
  return `data:image/png;base64,${bytes.toString("base64")}`;
}

const fence = (spec: unknown): string => ["```tugdiagram", JSON.stringify(spec), "```"].join("\n");

const MARKDOWN = [
  "The figures below are read in and out of bullseye.",
  fence(flow("The wide one", WIDE)),
  fence(flow("The small one", SMALL)),
  `- An item that holds a figure:\n\n  ![listed](${png(1000, 24)})`,
  `![wide](${png(1000, 24)})`,
  `![small](${png(200, 24)})`,
  `Words before ![inline](${png(1000, 24)}) and after.`,
].join("\n\n");

interface Box {
  left: number;
  right: number;
}
interface Figure extends Box {
  /** The picture's drawn and natural widths, in the transcript's own px. */
  drawn: number;
  natural: number;
  scrolls: boolean;
  table: Box;
}
interface Reading {
  pane: Box;
  column: Box;
  wide: Figure;
  small: Figure;
  bash: Figure;
  bashBlock: Box;
  bashHeader: Box;
  images: Record<"wide" | "small" | "inline" | "listed", Box>;
}

const READ = `(function () {
  var zoom = Number(getComputedStyle(document.querySelector(".session-card-transcript")).zoom) || 1;
  var box = function (el) { var r = el.getBoundingClientRect(); return { left: r.left, right: r.right }; };
  var figure = function (el) {
    var body = el.querySelector(".tugx-chart-body");
    var svg = body.querySelector("svg.tugx-chart-svg");
    var r = box(el);
    return {
      left: r.left, right: r.right,
      drawn: svg.getBoundingClientRect().width / zoom,
      natural: Number(svg.getAttribute("width")),
      scrolls: body.scrollWidth > body.clientWidth + 1,
      table: box(el.querySelector("table.tugx-diagram-table")),
    };
  };
  var titled = function (title) {
    return figure(Array.from(document.querySelectorAll(".tugx-chart")).find(function (c) {
      return (c.querySelector(".tugx-chart-title") || {}).textContent === title;
    }));
  };
  var image = function (alt) { return box(document.querySelector('.tugx-md-block img[alt="' + alt + '"]')); };
  var block = document.querySelector('[data-slot="bash-tool-block"]');
  return {
    pane: box(document.querySelector(".body-chrome-frame")),
    column: box(block.closest(".tug-transcript-entry__body-column")),
    wide: titled("The wide one"),
    small: titled("The small one"),
    bash: titled("The command's one"),
    bashBlock: box(block),
    bashHeader: box(block.querySelector(".tool-call-header")),
    images: { wide: image("wide"), small: image("small"), inline: image("inline"), listed: image("listed") },
  };
})()`;

/** Wait until the page has stood unchanged for a quarter second, in or out of bullseye as asked. */
async function rested(app: App, bullseye: boolean): Promise<void> {
  const page = app.body("A");
  const stood = page.waitForCondition<boolean>(
    `(function () {
      if (document.documentElement.hasAttribute("data-bullseye-column") !== ${bullseye}) return false;
      var figures = Array.from(document.querySelectorAll(".tugx-chart"));
      if (figures.length !== 3 || figures.some(function (c) { return c.getAttribute("data-tugx-chart-state") !== "rendered"; })) return false;
      var key = JSON.stringify([window.innerWidth, ${bullseye}].concat(figures.map(function (c) {
        var r = c.getBoundingClientRect();
        return [r.left, r.top, r.width];
      })));
      var now = performance.now();
      var seen = window.__at1018;
      if (seen === undefined || seen.key !== key) { window.__at1018 = { key: key, at: now }; return false; }
      return now - seen.at >= 250;
    })()`,
    { timeoutMs: 8_000 },
  );
  await stood.catch(async (error: unknown) => {
    const facts = await page.evalJS<string>(
      `JSON.stringify({
        column: document.documentElement.hasAttribute("data-bullseye-column"),
        entries: document.querySelectorAll(".tug-transcript-entry").length,
        figures: Array.from(document.querySelectorAll(".tugx-chart")).map(function (c) {
          return [c.getAttribute("data-tugx-chart-state"), (c.querySelector(".tugx-chart-title") || {}).textContent, c.parentElement.className];
        }),
        text: (document.querySelector(".session-card-transcript") || {}).innerText.slice(0, 1200),
      })`,
    );
    throw new Error(`the page did not come to rest ${bullseye ? "in" : "out of"} bullseye: ${facts}`, { cause: error });
  });
}

const width = (b: Box): number => b.right - b.left;
const near = (a: number, b: number): boolean => Math.abs(a - b) <= EDGE_PX;
/** Whether `b` stands centred on the card. */
const centred = (b: Box, pane: Box): boolean => near(b.left - pane.left, pane.right - b.right);
const within = (b: Box, column: Box): boolean => b.left >= column.left - EDGE_PX && b.right <= column.right + EDGE_PX;

describe.skipIf(!SHOULD_RUN)("at1018 — figures take the card's room in bullseye", () => {
  test(
    "a wide diagram scrolls in a Comfy card and stands at full size in bullseye, and text-shaped things stay put",
    async () => {
      const project = realpathSync(mkdtempSync(join(tmpdir(), "at1018-")));
      const app = await launchTugApp({ testName: "at1018-bullseye-figure-room", skipAccessibilityPreflight: true });
      try {
        await app.seedDeckState({ state: sessionCardShape({ width: 800, height: 700 }), focusCardId: "A" });
        await app.waitForCondition<boolean>(
          `(typeof window.__tug !== "undefined") && window.__tug.assertHostRootRegistered("A")`,
        );
        await app.bindSession("A", { tugSessionId: SID, projectDir: project });
        const frame = (decoded: Record<string, unknown>): Promise<unknown> =>
          app.driveSession("A", { op: "ingestFrame", feedId: FEED_CODE_OUTPUT, decoded: { tug_session_id: SID, ...decoded } });
        await app.driveSession("A", { op: "send", text: "draw the parts" });
        await frame({ type: "prompt_anchor", promptUuid: `${SID}-u1` });
        await frame({
          type: "assistant_text",
          status: "complete",
          msg_id: `${SID}-m1`,
          block_index: 0,
          text: MARKDOWN,
          is_partial: false,
          rev: 0,
          seq: 0,
        });
        await frame({
          type: "tool_use",
          msg_id: `${SID}-m2`,
          tool_use_id: `${SID}-t1`,
          tool_name: "Bash",
          input: { command: "tugtool draw parts" },
          seq: 1,
        });
        await frame({
          type: "tool_result",
          tool_use_id: `${SID}-t1`,
          is_error: false,
          output: `drew the parts\nTUG-CHART: ${JSON.stringify(flow("The command's one", WIDE))}\n`,
        });
        await frame({ type: "turn_complete", seq: 2, msg_id: `${SID}-m2`, result: "success" });

        const page = app.body("A");
        const read = (): Promise<Reading> => page.evalJS<Reading>(READ);
        const setZoom = (zoom: number): Promise<null> =>
          page.evalJS<null>(
            `(document.querySelector(".session-card-transcript").style.setProperty("--transcript-zoom", "${zoom}"), null)`,
          );
        await rested(app, false);
        const before = await read();
        await app.nativeKey("b", ["ctrl", "cmd"]);
        await rested(app, true);
        const held = await read();
        await setZoom(1.25);
        await rested(app, true);
        const zoomed = await read();
        await setZoom(1);
        await rested(app, true);
        const size = await app.evalJS<{ width: number; height: number }>(
          `({ width: window.innerWidth, height: window.innerHeight })`,
        );
        const sizedTo = async (windowWidth: number, card: string): Promise<Reading> => {
          await app.setWindowContentSize({ width: windowWidth, height: size.height });
          await page.waitForCondition<boolean>(
            `(function () { var w = document.querySelector(".body-chrome-frame").getBoundingClientRect().width; return ${card}; })()`,
            { timeoutMs: 8_000 },
          );
          await rested(app, true);
          return read();
        };
        const narrowed = await sizedTo(NARROW_WINDOW_PX, `w <= ${NARROW_WINDOW_PX}`);
        const widened = await sizedTo(size.width, "w > 1228");
        await app.nativeKey("b", ["ctrl", "cmd"]);
        await rested(app, false);
        const after = await read();
        note("at1018 before", JSON.stringify(before));
        note("at1018 held", JSON.stringify(held));
        note("at1018 zoomed", JSON.stringify(zoomed));

        expect(near(width(before.pane), 800), "the card starts Comfy").toBe(true);
        expect(near(width(held.pane), 1230), "and is Wide in bullseye").toBe(true);

        for (const name of ["wide", "bash"] as const) {
          expect(before[name].scrolls, `${name}: scrolls sideways in the Comfy card`).toBe(true);
          expect(held[name].scrolls, `${name}: and not in bullseye`).toBe(false);
          expect(near(held[name].drawn, held[name].natural), `${name}: drawn at full size`).toBe(true);
          expect(centred(held[name], held.pane), `${name}: centred on the card`).toBe(true);
          expect(centred(held[name].table, held.pane), `${name}: its table is centred beneath it`).toBe(true);
          expect(near(width(held[name].table), width(before[name].table)), `${name}: at the column's width`).toBe(true);
        }

        expect(centred(held.bashBlock, held.pane), "the Bash block grows centred").toBe(true);
        expect(width(held.bashBlock), "past the column, to hold its figure").toBeGreaterThan(width(held.bash));
        expect(near(width(held.bashHeader), width(before.bashHeader)), "and its header keeps the column's width").toBe(true);

        expect(near(width(held.small), width(before.small)), "a diagram that fits is as wide as it was").toBe(true);
        expect(near(held.small.left - held.column.left, before.small.left - before.column.left), "and where it was").toBe(true);

        expect(width(before.images.wide), "the image is cut to the Comfy column").toBeLessThan(800);
        expect(near(width(held.images.wide), 1000), "an image alone is drawn at its own width").toBe(true);
        expect(centred(held.images.wide, held.pane), "centred on the card").toBe(true);
        expect(near(held.images.small.left, held.column.left), "a small image alone stays at the column's edge").toBe(true);
        for (const name of ["inline", "listed"] as const) {
          expect(near(width(held.images[name]), width(before.images[name])), `${name} image: as wide as it was`).toBe(true);
          expect(within(held.images[name], held.column), `${name} image: in the column`).toBe(true);
        }

        for (const name of ["wide", "bash"] as const) {
          expect(zoomed[name].scrolls, `${name}: no scroll at the larger zoom`).toBe(false);
          expect(zoomed[name].left, `${name}: inside the card's leading edge`).toBeGreaterThanOrEqual(zoomed.pane.left);
          expect(zoomed[name].right, `${name}: and its trailing one`).toBeLessThanOrEqual(zoomed.pane.right);
          expect(centred(zoomed[name], zoomed.pane), `${name}: still centred`).toBe(true);
          expect(width(zoomed[name].table), `${name}: its table narrower than the figure`).toBeLessThan(width(zoomed[name]) - 100);
        }

        expect(width(narrowed.pane), "a narrower window narrows the held card to its band").toBeGreaterThan(NARROW_WINDOW_PX - 60);
        expect(near(width(narrowed.column), width(held.column)), "and not its text column").toBe(true);
        expect(centred(narrowed.wide, narrowed.pane), "whose figure is still centred").toBe(true);
        expect(narrowed.wide.left, "and inside the card").toBeGreaterThanOrEqual(narrowed.pane.left);
        expect(widened, "a window made wide again puts the held card back").toEqual(held);

        expect(after, "leaving puts everything back").toEqual(before);
      } finally {
        await app.close();
        rmSync(project, { recursive: true, force: true });
      }
    },
    TEST_TIMEOUT_MS,
  );
});
