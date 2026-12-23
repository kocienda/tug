/**
 * bullseye-text-column-fixture.ts — a resumed Session card at one width
 * preset, holding an image wider than any card, taken into bullseye and out
 * again at several transcript zooms, with its text's line breaks and margins
 * read on each side. The image is what makes the card grow, up to Wide; it is
 * two px tall, so the transcript is as tall whatever width it is drawn at.
 *
 * Shared by the `at1017-bullseye-text-column-*` files, one per preset, so
 * each fits the 20 s file budget.
 *
 * @module tests/app-test/bullseye-text-column-fixture
 */

import { readFileSync, writeFileSync } from "node:fs";

import { expect } from "bun:test";

import { launchTugApp, note, type App } from "./_harness";
import { mkTempTugbank, rmTempTugbank, seedTugbankForLaunch, tugbankWrite } from "./_harness/tugbank-helpers";
import { chooseWidth } from "./fixtures/card-width";
import { greyPng } from "./fixtures/png";
import { seedFixtureSession } from "./fixtures/resolve";
import { SCROLLER, openFixtureSession, waitForTranscriptSettled } from "./fixtures/runner";

export const SHOULD_RUN = process.env.TUGAPP_APP_TEST === "1";
export const TEST_TIMEOUT_MS = 120_000;

const WIDE_PX = 1230;
/** How far apart two edges may read and still be one: the view's whole-point rounding. */
const EDGE_TOLERANCE_PX = 1;

export interface ColumnReading {
  /** The pane's drawn width in its page. */
  pane: number;
  /** From the pane's edges to the column's, gutter included. */
  left: number;
  right: number;
  /** From the pane's edges to a top-level markdown block's. */
  blockLeft: number;
  blockRight: number;
  /** Each mounted paragraph and list item, by its text, with the offsets its second and later lines start at. */
  lines: Record<string, string>;
  /** The whole transcript's height, in its own px. */
  height: number;
  /** How far the drawn scrollbar's thumb is off the place the scroll position gives it, as a share of the track. */
  thumbOff: number;
  /** The page's own word for the width over the column, a side. */
  slack: string;
}

const READ = `(function () {
  var frame = document.querySelector(".body-chrome-frame").getBoundingClientRect();
  var entry = Array.from(document.querySelectorAll(".tug-transcript-entry")).find(function (e) {
    return e.querySelector(".session-card-transcript-code-body > .tugx-md-block") !== null;
  });
  var gutter = entry.querySelector(".tug-transcript-entry__gutter").getBoundingClientRect();
  var column = entry.querySelector(".tug-transcript-entry__body-column").getBoundingClientRect();
  var block = entry.querySelector(".session-card-transcript-code-body > .tugx-md-block").getBoundingClientRect();
  var lines = {};
  document.querySelectorAll(".session-card-transcript-code-body > .tugx-md-block").forEach(function (b) {
    b.querySelectorAll("p, li").forEach(function (el) {
      var walker = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
      var starts = [], base = 0, lastLeft = -Infinity, node;
      var range = document.createRange();
      while ((node = walker.nextNode()) !== null) {
        for (var i = 0; i < node.length; i++) {
          if (/\\s/.test(node.data[i])) continue;
          range.setStart(node, i);
          range.setEnd(node, i + 1);
          var r = range.getBoundingClientRect();
          if (r.width === 0) continue;
          if (r.left < lastLeft) starts.push(base + i);
          lastLeft = r.left;
        }
        base += node.length;
      }
      if (el.textContent.trim() !== "") lines[el.textContent] = starts.join(",");
    });
  });
  var scroller = document.querySelector(${JSON.stringify(SCROLLER)});
  var view = scroller.getBoundingClientRect();
  var thumb = document.querySelector(".tug-list-view-scroll-thumb").getBoundingClientRect();
  var thumbAt = (thumb.top - view.top) / (view.height - thumb.height);
  var scrolledTo = scroller.scrollTop / (scroller.scrollHeight - scroller.clientHeight);
  return {
    height: scroller.scrollHeight,
    thumbOff: thumbAt - scrolledTo,
    pane: frame.width,
    left: gutter.left - frame.left,
    right: frame.right - column.right,
    blockLeft: block.left - frame.left,
    blockRight: frame.right - block.right,
    lines: lines,
    slack: document.documentElement.style.getPropertyValue("--tug-bullseye-slack"),
  };
})()`;

/** Wait until the page has stood unchanged for a quarter second, in or out of bullseye as asked. */
async function rested(app: App, bullseye: boolean): Promise<void> {
  await app.body("A").waitForCondition<boolean>(
    `(function () {
      var scroller = document.querySelector(${JSON.stringify(SCROLLER)});
      if (document.documentElement.hasAttribute("data-bullseye-column") !== ${bullseye}) return false;
      var key = window.innerWidth + "/" + scroller.scrollHeight + "/" + scroller.scrollTop;
      var now = performance.now();
      var seen = window.__at1017;
      if (seen === undefined || seen.key !== key || seen.bullseye !== ${bullseye}) {
        window.__at1017 = { key: key, bullseye: ${bullseye}, at: now };
        return false;
      }
      return now - seen.at >= 250;
    })()`,
    { timeoutMs: 10_000 },
  );
}

const read = (app: App): Promise<ColumnReading> => app.body("A").evalJS<ColumnReading>(READ);

const same = (a: number, b: number): boolean => Math.abs(a - b) <= EDGE_TOLERANCE_PX;

/** How many paragraphs wrapped in `a` are mounted in both readings, and every one whose lines moved. */
function compareLines(a: ColumnReading, b: ColumnReading): { shared: number; moved: string[] } {
  const shared = Object.keys(a.lines).filter((text) => text in b.lines);
  return {
    shared: shared.filter((text) => a.lines[text] !== "").length,
    moved: shared.filter((text) => a.lines[text] !== b.lines[text]),
  };
}

/** End the seeded transcript's last answer with an image that wants more than Wide. */
function addWideImage(jsonlPath: string): void {
  type Block = { type?: string; text?: string };
  const lines = readFileSync(jsonlPath, "utf8").split("\n");
  for (let i = lines.length - 1; i >= 0; i -= 1) {
    if (lines[i] === "") continue;
    const record = JSON.parse(lines[i]!) as { type?: string; message?: { content?: Block[] | string } };
    const content = record.message?.content;
    const text = record.type === "assistant" && Array.isArray(content) ? content.find((b) => b.type === "text") : undefined;
    if (text === undefined) continue;
    text.text = `${text.text}\n\n![strip](${greyPng(2000, 2)})\n`;
    lines[i] = JSON.stringify(record);
    writeFileSync(jsonlPath, lines.join("\n"));
    return;
  }
  throw new Error("the seeded transcript has no answer to end with an image");
}

/** Take a card at `preset` through a bullseye at each of `zooms`. */
export async function keepsItsColumn(testName: string, preset: "comfy" | "wide", zooms: readonly number[]): Promise<void> {
  const tugbankPath = mkTempTugbank();
  seedTugbankForLaunch(tugbankPath);
  const seeded = await seedFixtureSession("session-transcript-basic", "at1017");
  addWideImage(seeded.jsonlPath);
  tugbankWrite(tugbankPath, "dev.tugapp.dev", "recent-projects", "json", JSON.stringify({ paths: [seeded.projectDir] }));
  const app = await launchTugApp({ testName, env: { TUGBANK_PATH: tugbankPath }, skipAccessibilityPreflight: true });
  try {
    await openFixtureSession(app, seeded);
    await waitForTranscriptSettled(app);
    await chooseWidth(app, "p1", preset, "A");
    const own = preset === "wide" ? WIDE_PX : 800;

    for (const zoom of zooms) {
      const label = `${preset} at zoom ${zoom}`;
      // The one property the transcript's settings store writes for a zoom.
      await app.body("A").evalJS<null>(
        `(document.querySelector(".session-card-transcript").style.setProperty("--transcript-zoom", "${zoom}"), null)`,
      );
      await rested(app, false);
      const before = await read(app);
      await app.nativeKey("b", ["ctrl", "cmd"]);
      await rested(app, true);
      const held = await read(app);
      await app.nativeKey("b", ["ctrl", "cmd"]);
      await rested(app, false);
      const after = await read(app);

      const across = compareLines(before, held);
      const back = compareLines(before, after);
      note(
        `at1017 ${label}`,
        JSON.stringify({
          pane: [before.pane, held.pane, after.pane],
          margins: [held.left, held.right],
          block: [held.blockLeft, held.blockRight],
          slack: held.slack,
          height: [before.height, held.height, after.height],
          thumbOff: [before.thumbOff, held.thumbOff, after.thumbOff],
          shared: across.shared,
          wrapped: [Object.keys(before.lines).length, Object.keys(held.lines).length],
        }),
      );

      expect(same(before.pane, own), `${label}: the card stands at its preset`).toBe(true);
      expect(same(held.pane, WIDE_PX), `${label}: the card is Wide in bullseye, for its image`).toBe(true);
      expect(across.shared, `${label}: there are wrapped paragraphs to compare`).toBeGreaterThan(2);
      expect(across.moved, `${label}: no line breaks elsewhere in bullseye`).toEqual([]);
      expect(Math.abs(held.height - before.height), `${label}: the transcript is as tall as it was`).toBeLessThanOrEqual(4);
      expect(Math.abs(held.thumbOff), `${label}: the scrollbar says where the reader is`).toBeLessThan(0.02);
      if (preset === "comfy") {
        expect(same(held.left, held.right), `${label}: the column's margins are equal`).toBe(true);
        expect(held.left, `${label}: and the column is narrower than the card`).toBeGreaterThan(200);
      } else {
        expect(same(held.left, before.left) && same(held.right, before.right), `${label}: a Wide card's text stays put`).toBe(true);
      }
      expect(held.blockLeft, `${label}: the markdown block spans the card, over the gutter`).toBeLessThan(20);
      expect(held.blockRight, `${label}: to its trailing edge`).toBeLessThan(40);

      expect(same(after.pane, own), `${label}: leaving restores the width`).toBe(true);
      expect(back.moved, `${label}: and the text`).toEqual([]);
      expect([after.left, after.right], `${label}: at the margins it had`).toEqual([before.left, before.right]);
    }

    if (preset === "comfy") {
      // A width chosen in bullseye ends it, and the card is already Wide, so
      // nothing resizes: the text has the whole card all the same.
      await app.nativeKey("b", ["ctrl", "cmd"]);
      await rested(app, true);
      await app.evalJS<null>(`(window.__tug.dispatchControlAction("set-content-width", { preset: "wide" }), null)`);
      await rested(app, false);
      const chosen = await read(app);
      note("at1017 wide chosen in bullseye", JSON.stringify({ pane: chosen.pane, margins: [chosen.left, chosen.right] }));
      expect(same(chosen.pane, WIDE_PX), "the card stands at the Wide it was given").toBe(true);
      expect(Math.max(chosen.left, chosen.right), "and its text runs the card, not bullseye's column").toBeLessThan(60);
    }
  } finally {
    await app.close();
    seeded.cleanup();
    rmTempTugbank(tugbankPath);
  }
}
