/**
 * at0931-time-plain-session.test.ts — the TIME reading of a plain session
 * says where the time went, by the session's own structure.
 *
 * ## Why this exists
 *
 * A card no arc is bound to used to read as a flat log of turns with a
 * total and an average. It now reads by stretches and turn rows: a strip
 * splits the turns' wall clock into the model's time and its tools' time
 * (with waiting on you and offline), the time away between turns stands on
 * a line of its own, a `/commit` closes a stretch with a mark, and a turn
 * row opens to the calls that took its time. This drives a real card
 * through the store and reads the reading the TIME cell raises:
 *
 *   1. The strip names `model` and `tools`, and the session has an
 *      `away, between turns` line.
 *   2. The `/commit` run between the two turns closes `STRETCH 1` with a
 *      `committed` mark.
 *   3. Opening the first turn's row shows its `Bash` call.
 *   4. The reading keeps one left and one right edge: the strip starts
 *      where the summary labels start, the away time ends where every
 *      other time ends, and the stretch heading is one unclipped run.
 *   5. A turn in flight with a pending top-level Bash call reads
 *      `running Bash · cargo nextest` on its live row.
 *
 * The vehicle is `driveSession`, which commits deterministic turns straight
 * into the store, so no live claude is involved.
 *
 * @covers tugdeck/src/components/tugways/cards/session-card-telemetry-popovers.tsx
 * @covers tugdeck/src/lib/session-time.ts
 * @covers tugdeck/src/lib/call-median-store.ts
 */

import { describe, expect, test } from "bun:test";
import { launchTugApp, note, type App } from "./_harness";
import { sessionCardShape } from "./_harness/shapes";

const SHOULD_RUN = process.env.TUGAPP_APP_TEST === "1";
const TEST_TIMEOUT_MS = 120_000;

const SID = "at0931-session";
const FEED_CODE_OUTPUT = 0x40;
const CARD_SIZE = { width: 900, height: 760 };

const CARD = '[data-card-id="A"]';
const READING_SHADE = `${CARD} [data-slot="session-reading-shade"]`;
const SHADE_BODY = `${READING_SHADE} [data-slot="session-reading-shade-body"]`;
const TIME_CELL = `${CARD} [data-slot="tug-status-cell"][data-priority="time"]`;
const OPEN_ROW = `${SHADE_BODY} [aria-label="Show where this turn's time went"]`;

const frame = (app: App, decoded: Record<string, unknown>): Promise<unknown> =>
  app.driveSession("A", {
    op: "ingestFrame",
    feedId: FEED_CODE_OUTPUT,
    decoded: { tug_session_id: SID, ...decoded },
  });

/** Commit one turn: a prompt, optionally a top-level Bash call with its
 *  result, a text reply, and its `turn_complete`. */
async function buildTurn(app: App, i: number, withCall: boolean): Promise<void> {
  const msgId = `m-${i}`;
  await app.driveSession("A", { op: "send", text: `prompt ${i}` });
  let block = 0;
  if (withCall) {
    const toolUseId = `tu-${i}`;
    const startedAt = Date.now();
    await frame(app, {
      type: "content_block_start",
      msg_id: msgId,
      block_index: block,
      kind: "tool_use",
      tool_use_id: toolUseId,
      tool_name: "Bash",
      timestamp: startedAt,
    });
    await frame(app, {
      type: "tool_use",
      msg_id: msgId,
      tool_use_id: toolUseId,
      tool_name: "Bash",
      input: { command: "cargo build --release" },
      seq: 0,
      timestamp: startedAt,
    });
    await frame(app, {
      type: "tool_result",
      is_error: false,
      tool_use_id: toolUseId,
      output: "Finished",
      timestamp: startedAt + 50,
    });
    block += 1;
  }
  await frame(app, { type: "content_block_start", msg_id: msgId, block_index: block, kind: "text" });
  await frame(app, {
    type: "assistant_text",
    seq: 0,
    rev: 0,
    status: "complete",
    msg_id: msgId,
    block_index: block,
    text: `reply ${i}`,
    is_partial: false,
  });
  await frame(app, { type: "turn_complete", seq: 0, msg_id: msgId, result: "success" });
}

describe.skipIf(!SHOULD_RUN)("at0931: the TIME reading of a plain session", () => {
  test(
    "the strip splits model and tools, a /commit closes a stretch, and a turn opens to its calls",
    async () => {
      const app = await launchTugApp({ testName: "at0931-time-plain-session" });
      try {
        await app.seedDeckState({ state: sessionCardShape(CARD_SIZE), focusCardId: "A" });
        await app.waitForCondition<boolean>(
          `(typeof window.__tug !== "undefined") && window.__tug.assertHostRootRegistered("A")`,
        );
        await app.bindSession("A", { tugSessionId: SID });
        await app.awaitEngineReady("A");

        await buildTurn(app, 1, true);
        await app.driveSession("A", {
          op: "shellExchange",
          exchangeId: "at0931-commit",
          command: "/commit",
          output: "[main 1a2b3c4d5e] Land the thing\n 1 file changed",
          cwd: "/tmp",
          exitCode: 0,
        });
        await buildTurn(app, 2, false);

        await app.body("A").waitForCondition<boolean>(
          `document.querySelector(${JSON.stringify(TIME_CELL)}) !== null`,
          { timeoutMs: 15_000 },
        );
        await app.body("A").evalJS<null>(`document.querySelector(${JSON.stringify(TIME_CELL)}).click(), null`);
        await app.body("A").waitForCondition<boolean>(
          `(function () {
            var b = document.querySelector(${JSON.stringify(SHADE_BODY)});
            return b !== null && b.textContent.indexOf("STRETCH 1") >= 0;
          })()`,
          { timeoutMs: 8_000 },
        );
        const reading = await app.body("A").evalJS<string>(
          `document.querySelector(${JSON.stringify(SHADE_BODY)}).textContent`,
        );
        note("at0931 reading", reading);
        expect(reading, "the strip names the model's time").toContain("model");
        expect(reading, "and its tools' time").toContain("tools");
        expect(reading, "the time away between turns has its own line").toContain("away, between turns");
        expect(reading, "the /commit closed the first stretch").toContain("STRETCH 1");
        expect(reading, "with a committed mark").toContain("committed");

        // One left edge and one right edge, top to bottom.
        const edges = await app.body("A").evalJS<{
          stripLeft: number;
          labelLeft: number;
          legendRights: number[];
          summaryRights: number[];
          headingText: string;
          headingClipped: boolean;
        }>(
          `(function () {
            var b = document.querySelector(${JSON.stringify(SHADE_BODY)});
            var r = function (el) { return el.getBoundingClientRect(); };
            var strip = b.querySelector(".session-time-popover-strip");
            var label = b.querySelector(".tug-popup-list-grid-summary .tug-popup-list-row-label");
            var legend = Array.from(b.querySelectorAll(".session-time-popover-legend-value"));
            var summary = Array.from(b.querySelectorAll(".tug-popup-list-grid-summary .tug-popup-list-row-value"));
            var heading = b.querySelector(".session-time-stretch-heading");
            return {
              stripLeft: Math.round(r(strip).left),
              labelLeft: Math.round(r(label).left),
              legendRights: legend.map(function (e) { return Math.round(r(e).right); }),
              summaryRights: summary.map(function (e) { return Math.round(r(e).right); }),
              headingText: heading.textContent,
              headingClipped: heading.scrollWidth > heading.clientWidth,
            };
          })()`,
        );
        note("at0931 edges", edges);
        expect(Math.abs(edges.stripLeft - edges.labelLeft), "the strip starts where the summary labels start").toBeLessThanOrEqual(1);
        const right = edges.summaryRights[0];
        for (const x of [...edges.legendRights, ...edges.summaryRights]) {
          expect(Math.abs(x - right), "every time ends on the value column's edge, the away time included").toBeLessThanOrEqual(1);
        }
        expect(edges.headingText, "the stretch heading is one run").toContain("STRETCH 1 · 1 turn · ended by a commit");
        expect(edges.headingClipped, "and it is not cut short").toBe(false);

        // Open the first turn's row: its Bash call is listed.
        expect(
          await app.body("A").evalJS<boolean>(
            `(function () { var b = document.querySelector(${JSON.stringify(OPEN_ROW)}); if (b === null) return false; b.click(); return true; })()`,
          ),
          "the first turn's row can open",
        ).toBe(true);
        await app.body("A").waitForCondition<boolean>(
          `document.querySelector(${JSON.stringify(SHADE_BODY)}).textContent.indexOf("Bash") >= 0`,
          { timeoutMs: 4_000 },
        );
        const opened = await app.body("A").evalJS<string>(
          `document.querySelector(${JSON.stringify(SHADE_BODY)}).textContent`,
        );
        note("at0931 opened", opened);
        expect(opened, "the opened row lists the turn's Bash call").toContain("Bash · cargo build");

        // A turn in flight, its top-level Bash call still running: the live
        // row names the call by its head.
        await app.driveSession("A", { op: "send", text: "prompt 3" });
        await frame(app, {
          type: "content_block_start",
          msg_id: "m-3",
          block_index: 0,
          kind: "tool_use",
          tool_use_id: "tu-3",
          tool_name: "Bash",
          timestamp: Date.now(),
        });
        await frame(app, {
          type: "tool_use",
          msg_id: "m-3",
          tool_use_id: "tu-3",
          tool_name: "Bash",
          input: { command: "cd x && cargo nextest run" },
          seq: 0,
          timestamp: Date.now(),
        });
        await app.body("A").waitForCondition<boolean>(
          `(function () {
            var b = document.querySelector(${JSON.stringify(SHADE_BODY)});
            return b !== null && b.textContent.indexOf("running Bash · cargo nextest") >= 0;
          })()`,
          { timeoutMs: 8_000 },
        );
        const live = await app.body("A").evalJS<string>(
          `document.querySelector(${JSON.stringify(SHADE_BODY)}).textContent`,
        );
        note("at0931 in flight", live);
        expect(live, "the live row names its running call").toContain("running Bash · cargo nextest");
      } finally {
        await app.quitGracefully();
      }
    },
    TEST_TIMEOUT_MS,
  );
});
