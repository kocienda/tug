/**
 * at1019-bullseye-chart-relay.test.ts — a chart cut short by its card is laid
 * out again across a bullseye, and nothing else about it moves.
 *
 * A chart asking for 1000 px gets about 760 in a Comfy card. This holds, for
 * one from a fence and one from a command:
 *
 *  - In bullseye it is drawn at the 1000 it asked for, and leaving draws it
 *    for the narrow card again rather than shrinking the wide picture.
 *  - A chart of the default size is never redrawn: its picture is the same node.
 *  - The redraw plays no entrance, keeps the Table view one chart is in, and
 *    keeps the panel open on the other, with its bar still marked.
 *  - The paragraph being read, below a chart whose height the redraw changes,
 *    stands where it stood.
 *
 * @covers tugdeck/src/lib/chart/chart-at-rest.ts
 * @covers tugdeck/src/lib/chart/render-chart.ts
 * @covers tugdeck/src/lib/chart/chart-ref-set.ts
 * @covers tugdeck/src/lib/bullseye-column-signal.ts
 * @covers tugdeck/src/body/bullseye-column.ts
 */

import { describe, expect, test } from "bun:test";
import { mkdtempSync, realpathSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { launchTugApp, note } from "./_harness";
import { sessionCardShape } from "./_harness/shapes";

const SHOULD_RUN = process.env.TUGAPP_APP_TEST === "1";
const TEST_TIMEOUT_MS = 120_000;
const FEED_CODE_OUTPUT = 0x40;
const SID = "at1019-A";
const ASKED = 1000;

/** How far the line being read may read from where it was: the view's whole-point rounding. */
const HELD_PX = 1.5;

const bars = (title: string, extra: Record<string, unknown>): Record<string, unknown> => ({
  tugchart: 1,
  form: "bar",
  title,
  categories: ["one", "two", "three"],
  series: [{ name: "n", values: [3, 7, 5] }],
  ...extra,
});
const fence = (spec: unknown): string => ["```tugchart", JSON.stringify(spec), "```"].join("\n");

const MARKDOWN = [
  "The charts below are read in and out of bullseye.",
  fence(
    bars("The wide one", {
      size: { w: ASKED, h: 400 },
      refs: [["file:a.ts", "file:b.ts"], ["file:c.ts", "file:d.ts"], null],
    }),
  ),
  fence(bars("The default one", {})),
  ...Array.from({ length: 80 }, (_, i) => `Line ${i} of what is being read.`),
].join("\n\n");

interface Reading {
  wide: { picture: number; view: string; animated: boolean; panel: boolean; marked: number };
  bash: { picture: number; view: string; animated: boolean };
  sameDefault: boolean;
  samePanel: boolean;
}
interface Sample {
  picture: number;
  height: number;
  top: number;
}

/** What every script below finds things by. */
const FIND = `
  var titled = function (title) {
    return Array.from(document.querySelectorAll(".session-card-transcript .tugx-chart")).find(function (c) {
      return (c.querySelector(".tugx-chart-title") || {}).textContent === title;
    });
  };
  var picture = function (el) { return Number(el.querySelector(".tugx-chart-body svg.tugx-chart-svg").getAttribute("width")); };
  var scroller = document.querySelector('[data-tug-scroll-key="session-card-transcript"]');
  var line = Array.from(document.querySelectorAll(".session-card-transcript p")).find(function (p) { return p.textContent.indexOf("Line 6 ") === 0; });
`;

const READ = `(function () {
  ${FIND}
  var wide = titled("The wide one"), bash = titled("The command's one");
  var of = function (el) {
    return { picture: picture(el), view: el.getAttribute("data-tugx-chart-view"), animated: el.hasAttribute("data-tugx-chart-animate") };
  };
  return {
    wide: Object.assign(of(wide), {
      panel: wide.querySelector(".tugx-chart-set-list") !== null,
      marked: wide.querySelectorAll(".tgh[data-tugx-ref-open]").length,
    }),
    bash: of(bash),
    sameDefault: titled("The default one").querySelector("svg.tugx-chart-svg") === window.__at1019.svg,
    samePanel: wide.querySelector(".tugx-chart-set-list") === window.__at1019.panel,
  };
})()`;

/** Open the wide chart's panel, put the command's in its Table view, and keep what must survive. */
const ARRANGE = `(function () {
  ${FIND}
  var wide = titled("The wide one");
  wide.querySelector(".tgh[data-tugx-ref-set]").dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true }));
  titled("The command's one").querySelector(".tugx-chart-view-toggle").click();
  window.__at1019 = {
    svg: titled("The default one").querySelector("svg.tugx-chart-svg"),
    panel: wide.querySelector(".tugx-chart-set-list"),
  };
  return null;
})()`;

/** Bring line 6 to just under the scroller's top edge; answers where things stood before and after the write. */
const SCROLL = `(function () {
  ${FIND}
  var at = function () { return line.getBoundingClientRect().top - scroller.getBoundingClientRect().top; };
  var was = at();
  scroller.scrollTop = Math.round(scroller.scrollTop + was - 2);
  return { was: was, is: at(), scrollTop: scroller.scrollTop, height: scroller.scrollHeight, port: scroller.clientHeight };
})()`;

/** Record the wide chart and the line being read, often, until read. */
const WATCH = `(function () {
  ${FIND}
  var wide = titled("The wide one");
  var samples = [];
  window.__at1019.samples = samples;
  clearInterval(window.__at1019.timer);
  window.__at1019.timer = setInterval(function () {
    samples.push({
      picture: picture(wide),
      height: wide.getBoundingClientRect().height,
      top: line.getBoundingClientRect().top - scroller.getBoundingClientRect().top,
    });
  }, 8);
  return null;
})()`;

/** Both cut charts have stood at the given side of the asked width, and the page still, for 400 ms. */
const restedAt = (bullseye: boolean): string => `(function () {
  ${FIND}
  if (document.documentElement.hasAttribute("data-bullseye-column") !== ${bullseye}) return false;
  var charts = [titled("The wide one"), titled("The command's one"), titled("The default one")];
  if (charts.some(function (c) { return !c || c.getAttribute("data-tugx-chart-state") !== "rendered"; }) || !line) return false;
  var full = function (c) { return picture(c) === ${ASKED}; };
  if (full(charts[0]) !== ${bullseye} || full(charts[1]) !== ${bullseye}) return false;
  var key = JSON.stringify([window.innerWidth, scroller.scrollTop, scroller.scrollHeight]);
  var now = performance.now();
  var seen = window.__at1019rest;
  if (seen === undefined || seen.key !== key) { window.__at1019rest = { key: key, at: now }; return false; }
  return now - seen.at >= 400;
})()`;

describe.skipIf(!SHOULD_RUN)("at1019 — a chart cut short is laid out again across a bullseye", () => {
  test(
    "the wide charts get their width and give it back, and the reader, the view and the panel stay",
    async () => {
      const project = realpathSync(mkdtempSync(join(tmpdir(), "at1019-")));
      const app = await launchTugApp({ testName: "at1019-bullseye-chart-relay", skipAccessibilityPreflight: true });
      try {
        await app.seedDeckState({ state: sessionCardShape({ width: 800, height: 700 }), focusCardId: "A" });
        await app.waitForCondition<boolean>(
          `(typeof window.__tug !== "undefined") && window.__tug.assertHostRootRegistered("A")`,
        );
        await app.bindSession("A", { tugSessionId: SID, projectDir: project });
        const frame = (decoded: Record<string, unknown>): Promise<unknown> =>
          app.driveSession("A", { op: "ingestFrame", feedId: FEED_CODE_OUTPUT, decoded: { tug_session_id: SID, ...decoded } });
        await app.driveSession("A", { op: "send", text: "chart it" });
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
          input: { command: "tugtool chart it" },
          seq: 1,
        });
        await frame({
          type: "tool_result",
          tool_use_id: `${SID}-t1`,
          is_error: false,
          output: `charted\nTUG-CHART: ${JSON.stringify(bars("The command's one", { size: { w: ASKED } }))}\n`,
        });
        await frame({ type: "turn_complete", seq: 2, msg_id: `${SID}-m2`, result: "success" });

        const page = app.body("A");
        const rested = (bullseye: boolean): Promise<boolean> =>
          page.waitForCondition<boolean>(restedAt(bullseye), { timeoutMs: 6_000 });
        const read = (): Promise<Reading> => page.evalJS<Reading>(READ);
        const samples = (): Promise<Sample[]> => page.evalJS<Sample[]>("window.__at1019.samples");

        await rested(false);
        await page.evalJS<null>(ARRANGE);
        // The placement repeats until the line rests where it was put: the
        // first write can land against rows still settling their heights.
        const placed: unknown[] = [];
        for (let pass = 0; pass < 4; pass += 1) {
          const at = await page.evalJS<{ was: number }>(SCROLL);
          placed.push(at);
          if (Math.abs(at.was - 2) <= 1) break;
          await rested(false);
        }
        note("at1019 placed", JSON.stringify(placed));
        const before = await read();
        await page.evalJS<null>(WATCH);
        await app.nativeKey("b", ["ctrl", "cmd"]);
        await rested(true);
        const held = await read();
        const entering = await samples();
        await page.evalJS<null>(WATCH);
        await app.nativeKey("b", ["ctrl", "cmd"]);
        await rested(false);
        const after = await read();
        const leaving = await samples();

        /** The last sample before the redraw and the last of all. */
        const across = (all: Sample[]): { was: Sample; is: Sample } => {
          const is = all[all.length - 1]!;
          const at = all.findIndex((s) => s.picture === is.picture);
          expect(at, "the redraw was seen to happen").toBeGreaterThan(0);
          return { was: all[at - 1]!, is };
        };
        const entered = across(entering);
        const left = across(leaving);
        note("at1019 readings", JSON.stringify({ before, held, after }));
        note("at1019 across the redraws", JSON.stringify({ entered, left }));

        for (const name of ["wide", "bash"] as const) {
          expect(before[name].picture, `${name}: cut short in the Comfy card`).toBeLessThan(800);
          expect(held[name].picture, `${name}: as wide as it asked in bullseye`).toBe(ASKED);
          expect(after[name].picture, `${name}: laid out for the Comfy card again`).toBe(before[name].picture);
          expect(held[name].animated || after[name].animated, `${name}: no entrance`).toBe(false);
        }
        for (const [when, reading] of [["in", held], ["out", after]] as const) {
          expect(reading.sameDefault, `${when}: the default chart was not redrawn`).toBe(true);
          expect(reading.bash.view, `${when}: the Table view is kept`).toBe("table");
          expect(reading.wide.panel && reading.samePanel, `${when}: the open panel is the same one`).toBe(true);
          expect(reading.wide.marked, `${when}: and its bar is still marked`).toBe(before.wide.marked);
        }
        expect(before.wide.marked, "a bar was marked to begin with").toBeGreaterThan(0);

        expect(entering[0]!.top, "the line being read starts at the top edge, far from the bottom").toBeLessThan(10);
        expect(Math.abs(left.is.height - left.was.height), "leaving, the redraw changed the chart's height").toBeGreaterThan(20);
        expect(Math.abs(left.is.top - left.was.top), "and the line being read did not move").toBeLessThanOrEqual(HELD_PX);
        expect(Math.abs(entered.is.top - entered.was.top), "nor did it on entering").toBeLessThanOrEqual(HELD_PX);
      } finally {
        await app.close();
        rmSync(project, { recursive: true, force: true });
      }
    },
    TEST_TIMEOUT_MS,
  );
});
