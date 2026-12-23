/**
 * at1020-bullseye-fits-figures.test.ts — a card in bullseye is as wide as its
 * figures need, and grows when a wider one arrives.
 *
 * This holds:
 *
 *  - A Comfy card whose transcript is all text stays at 800 in bullseye, with
 *    no width beside its text that nothing uses.
 *  - A chart asking for 1000 px that arrives while bullseye is held widens the
 *    card to fit it, short of Wide, and is drawn at the 1000 it asked for
 *    though the card was too narrow when it came.
 *  - The text already there does not move on the screen as the card grows.
 *  - Leaving puts the card back at 800.
 *
 * @covers tugdeck/src/lib/figure-width.ts
 * @covers tugdeck/src/body/bullseye-column.ts
 * @covers tugdeck/src/lib/chart/chart-at-rest.ts
 * @covers tugdeck/src/deck-store-selectors.ts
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
const SID = "at1020-A";
const ASKED = 1000;

/** How far apart two edges may read and still be one: the view's whole-point rounding. */
const EDGE_PX = 1.5;

const CHART = [
  "```tugchart",
  JSON.stringify({
    tugchart: 1,
    form: "bar",
    title: "The wide one",
    size: { w: ASKED },
    categories: ["one", "two", "three"],
    series: [{ name: "n", values: [3, 7, 5] }],
  }),
  "```",
].join("\n");

interface Reading {
  width: number;
  /** From the card's centre to the first paragraph's leading edge. */
  textFromCentre: number;
  /** The width the chart is drawn at, and from the card's edge to its frame. */
  chart: number | null;
  margin: number | null;
}

/** The page has stood unchanged for 400 ms, in or out of bullseye and with a chart or without, and reads so. */
const restedRead = (bullseye: boolean, chart: boolean): string => `(function () {
  if (document.documentElement.hasAttribute("data-bullseye-column") !== ${bullseye}) return null;
  var text = document.querySelector(".session-card-transcript-code-body > .tugx-md-block p");
  var figure = document.querySelector('.session-card-transcript .tugx-chart[data-tugx-chart-state="rendered"]');
  if (text === null || (figure !== null) !== ${chart}) return null;
  var pane = document.querySelector(".body-chrome-frame").getBoundingClientRect();
  var reading = {
    width: pane.width,
    textFromCentre: text.getBoundingClientRect().left - (pane.left + pane.right) / 2,
    chart: figure === null ? null : Number(figure.querySelector("svg.tugx-chart-svg").getAttribute("width")),
    margin: figure === null ? null : figure.getBoundingClientRect().left - pane.left,
  };
  var key = JSON.stringify([${bullseye}, reading]);
  var now = performance.now();
  var seen = window.__at1020;
  if (seen === undefined || seen.key !== key) { window.__at1020 = { key: key, at: now }; return null; }
  return now - seen.at >= 400 ? reading : null;
})()`;

describe.skipIf(!SHOULD_RUN)("at1020 — a card in bullseye fits its figures", () => {
  test(
    "a card of text stays Comfy, and a wide chart arriving grows it by what it needs",
    async () => {
      const project = realpathSync(mkdtempSync(join(tmpdir(), "at1020-")));
      const app = await launchTugApp({ testName: "at1020-bullseye-fits-figures", skipAccessibilityPreflight: true });
      try {
        await app.seedDeckState({ state: sessionCardShape({ width: 800, height: 700 }), focusCardId: "A" });
        await app.waitForCondition<boolean>(
          `(typeof window.__tug !== "undefined") && window.__tug.assertHostRootRegistered("A")`,
        );
        await app.bindSession("A", { tugSessionId: SID, projectDir: project });
        const frame = (decoded: Record<string, unknown>): Promise<unknown> =>
          app.driveSession("A", { op: "ingestFrame", feedId: FEED_CODE_OUTPUT, decoded: { tug_session_id: SID, ...decoded } });
        const say = (id: string, seq: number, text: string): Promise<unknown> =>
          frame({ type: "assistant_text", status: "complete", msg_id: `${SID}-${id}`, block_index: 0, text, is_partial: false, rev: 0, seq });
        await app.driveSession("A", { op: "send", text: "chart it" });
        await frame({ type: "prompt_anchor", promptUuid: `${SID}-u1` });
        await say("m1", 0, "Some words, and nothing else yet.");

        const page = app.body("A");
        const rested = (bullseye: boolean, chart: boolean): Promise<Reading> =>
          page.waitForCondition<Reading>(restedRead(bullseye, chart), { timeoutMs: 8_000 });

        const before = await rested(false, false);
        await app.nativeKey("b", ["ctrl", "cmd"]);
        const text = await rested(true, false);
        await say("m2", 1, CHART);
        await page.waitForCondition<boolean>(
          `Number((document.querySelector(".session-card-transcript .tugx-chart-body svg.tugx-chart-svg") || document.body).getAttribute("width")) === ${ASKED}`,
          { timeoutMs: 8_000 },
        );
        const grown = await rested(true, true);
        await frame({ type: "turn_complete", seq: 2, msg_id: `${SID}-m2`, result: "success" });
        await app.nativeKey("b", ["ctrl", "cmd"]);
        await page
          .waitForCondition<boolean>(
            `Number(document.querySelector(".session-card-transcript .tugx-chart-body svg.tugx-chart-svg").getAttribute("width")) < 800`,
            { timeoutMs: 3_000 },
          )
          .catch(() => note("at1020", "the chart was never laid out again for the narrow card"));
        const after = await rested(false, true);
        note("at1020 readings", JSON.stringify({ before, text, grown, after }));

        expect(Math.abs(before.width - 800), "the card starts Comfy").toBeLessThanOrEqual(EDGE_PX);
        expect(Math.abs(text.width - 800), "all text, it is no wider in bullseye").toBeLessThanOrEqual(EDGE_PX);
        expect(grown.chart, "the chart is drawn at the width it asked for").toBe(ASKED);
        expect(grown.width, "in a card that holds it").toBeGreaterThan(ASKED);
        expect(grown.margin!, "with a margin").toBeGreaterThan(6);
        expect(grown.margin!, "and no more than one").toBeLessThan(30);
        expect(
          Math.abs(grown.textFromCentre - text.textFromCentre),
          "and the text stands where it stood",
        ).toBeLessThanOrEqual(8);
        expect(Math.abs(after.width - 800), "leaving puts the card back").toBeLessThanOrEqual(EDGE_PX);
        expect(after.chart!, "and lays the chart out for it").toBeLessThan(800);
      } finally {
        await app.close();
        rmSync(project, { recursive: true, force: true });
      }
    },
    TEST_TIMEOUT_MS,
  );
});
