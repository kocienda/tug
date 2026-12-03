/**
 * at0932-time-session-paging.test.ts — a plain session's TIME reading opens
 * on its five newest turns and pages back five at a time.
 *
 * ## Why this exists
 *
 * The reading used to draw a row for every loaded turn, however long the
 * session. It now opens on the five newest turn rows; the earlier ones fold
 * into one row naming how many there are and their working time, with a
 * control that reveals five more per press. A stretch shown in part says so
 * in its heading and keeps its whole subtotal, and the summary stays whole
 * whatever the list shows. This drives a real card through the store with
 * eight turns, a `/commit` after the second, and reads:
 *
 *   1. The list opens on five turn rows under a fold row reading
 *      `3 earlier turns`; `STRETCH 2` reads `5 of 6 turns`; the summary
 *      counts all eight.
 *   2. One press, from a list scrolled to its top, reveals the rest: the fold
 *      row is gone, both stretches are drawn whole, the summary is unchanged,
 *      and the turn row that was first shown has not moved in the list's
 *      viewport.
 *
 * The vehicle is `driveSession`, which commits deterministic turns straight
 * into the store, so no live claude is involved.
 *
 * @covers tugdeck/src/components/tugways/cards/session-card-telemetry-popovers.tsx
 * @covers tugdeck/src/lib/session-time.ts
 */

import { describe, expect, test } from "bun:test";
import { launchTugApp, note, type App } from "./_harness";
import { sessionCardShape } from "./_harness/shapes";

const SHOULD_RUN = process.env.TUGAPP_APP_TEST === "1";
const TEST_TIMEOUT_MS = 120_000;

const SID = "at0932-session";
const FEED_CODE_OUTPUT = 0x40;
// Short enough that eight turns overflow the reading well past the scroller's
// 8 px stick threshold, so a reader at its top is not following its bottom.
const CARD_SIZE = { width: 900, height: 420 };

const CARD = '[data-card-id="A"]';
const READING_SHADE = `${CARD} [data-slot="session-reading-shade"]`;
const SHADE_BODY = `${READING_SHADE} [data-slot="session-reading-shade-body"]`;
const TIME_CELL = `${CARD} [data-slot="tug-status-cell"][data-priority="time"]`;
const FOLD = `${SHADE_BODY} [data-slot="session-time-fold"]`;

/** Commit one turn: a prompt, a text reply and its `turn_complete`. */
async function buildTurn(app: App, i: number): Promise<void> {
  const msgId = `m-${i}`;
  await app.driveSession("A", { op: "send", text: `prompt ${i}` });
  const frame = (decoded: Record<string, unknown>) =>
    app.driveSession("A", { op: "ingestFrame", feedId: FEED_CODE_OUTPUT, decoded: { tug_session_id: SID, ...decoded } });
  await frame({ type: "content_block_start", msg_id: msgId, block_index: 0, kind: "text" });
  await frame({
    type: "assistant_text",
    seq: 0,
    rev: 0,
    status: "complete",
    msg_id: msgId,
    block_index: 0,
    text: `reply ${i}`,
    is_partial: false,
  });
  await frame({ type: "turn_complete", seq: 0, msg_id: msgId, result: "success" });
}

interface Reading {
  text: string;
  fold: string | null;
  turnRows: number;
  headings: string[];
  turnsValue: string;
  /** Where the row of `prompt 4` (the first turn shown on open) sits, from
   *  the top of the list's scroller; immune to the shade's own motion. */
  watchedTop: number | null;
}

/** The reading's text, its fold row, its turn rows and its stretch headings,
 *  the summary's turn count, and where the watched turn row sits. */
const readReading = (app: App): Promise<Reading> =>
  app.body("A").evalJS<Reading>(
    `(function () {
      var b = document.querySelector(${JSON.stringify(SHADE_BODY)});
      var fold = b.querySelector(${JSON.stringify(FOLD)});
      var rows = Array.from(b.querySelectorAll('.tug-popup-list-grid-scroller > [data-slot="tug-popup-list-row"]'));
      var turnRows = rows.filter(function (r) { return /#u\\d+\\/#a\\d+/.test(r.textContent); }).length;
      var headings = Array.from(b.querySelectorAll(".session-time-stretch-heading")).map(function (h) { return h.textContent; });
      var summary = Array.from(b.querySelectorAll('.tug-popup-list-grid-summary [data-slot="tug-popup-list-row"]'));
      var turns = summary.filter(function (r) { return r.querySelector(".tug-popup-list-row-label").textContent === "turns"; })[0];
      var scroller = b.querySelector(".tug-popup-list-grid-scroller");
      var watched = rows.filter(function (r) { return r.textContent.indexOf("prompt 4") >= 0; })[0];
      return {
        text: b.textContent,
        fold: fold !== null ? fold.textContent : null,
        turnRows: turnRows,
        headings: headings,
        turnsValue: turns.querySelector(".tug-popup-list-row-value").textContent,
        watchedTop: watched !== undefined ? watched.getBoundingClientRect().top - scroller.getBoundingClientRect().top : null,
      };
    })()`,
  );

describe.skipIf(!SHOULD_RUN)("at0932: the TIME reading pages a long session", () => {
  test(
    "opens on five turns under a fold row, and one press reveals the rest in place",
    async () => {
      const app = await launchTugApp({ testName: "at0932-time-session-paging" });
      try {
        await app.seedDeckState({ state: sessionCardShape(CARD_SIZE), focusCardId: "A" });
        await app.waitForCondition<boolean>(
          `(typeof window.__tug !== "undefined") && window.__tug.assertHostRootRegistered("A")`,
        );
        await app.bindSession("A", { tugSessionId: SID });
        await app.awaitEngineReady("A");

        await buildTurn(app, 1);
        await buildTurn(app, 2);
        await app.driveSession("A", {
          op: "shellExchange",
          exchangeId: "at0932-commit",
          command: "/commit",
          output: "[main 1a2b3c4d5e] Land the thing\n 1 file changed",
          cwd: "/tmp",
          exitCode: 0,
        });
        for (let i = 3; i <= 8; i++) await buildTurn(app, i);

        await app.body("A").waitForCondition<boolean>(
          `document.querySelector(${JSON.stringify(TIME_CELL)}) !== null`,
          { timeoutMs: 15_000 },
        );
        await app.body("A").evalJS<null>(`document.querySelector(${JSON.stringify(TIME_CELL)}).click(), null`);
        await app.body("A").waitForCondition<boolean>(
          `document.querySelector(${JSON.stringify(FOLD)}) !== null`,
          { timeoutMs: 8_000 },
        );

        // Scroll the list to its top, where the fold row is, as a reader
        // does before pressing it; the list no longer follows its bottom.
        const scrolled = await app.body("A").evalJS<number>(
          `(function () {
            var el = document.querySelector(${JSON.stringify(`${SHADE_BODY} .tug-popup-list-grid-scroller`)});
            el.scrollTop = 0;
            el.dispatchEvent(new Event("scroll", { bubbles: true }));
            return el.scrollHeight - (el.scrollTop + el.clientHeight);
          })()`,
        );
        note("at0932 distance from bottom at the top", scrolled);
        expect(scrolled, "at its top the list is well away from its bottom, so it does not follow it").toBeGreaterThan(8);
        const before = await readReading(app);
        note("at0932 before", before);
        expect(before.fold, "the earlier turns fold into one row").toContain("3 earlier turns");
        expect(before.fold, "with a control for the next of them").toContain("Show 3 more");
        expect(before.turnRows, "the list opens on five turn rows").toBe(5);
        expect(before.headings, "the first stretch is folded whole").toEqual([
          expect.stringContaining("STRETCH 2 · 5 of 6 turns · open"),
        ]);
        expect(before.turnsValue, "the summary counts every turn").toBe("8");

        expect(before.watchedTop, "the first turn shown is in view").not.toBeNull();

        await app.body("A").evalJS<null>(
          `document.querySelector(${JSON.stringify(`${FOLD} button`)}).click(), null`,
        );
        await app.body("A").waitForCondition<boolean>(
          `document.querySelector(${JSON.stringify(FOLD)}) === null`,
          { timeoutMs: 4_000 },
        );

        const after = await readReading(app);
        note("at0932 after", after);
        expect(after.turnRows, "every turn row is drawn").toBe(8);
        expect(after.headings, "both stretches, whole").toEqual([
          expect.stringContaining("STRETCH 1 · 2 turns · ended by a commit"),
          expect.stringContaining("STRETCH 2 · 6 turns · open"),
        ]);
        expect(after.turnsValue, "the summary is unchanged").toBe("8");
        expect(
          Math.abs((after.watchedTop ?? Number.NaN) - (before.watchedTop ?? Number.NaN)),
          "the turn row that was first shown keeps its place in the list's viewport",
        ).toBeLessThanOrEqual(1);
      } finally {
        await app.quitGracefully();
      }
    },
    TEST_TIMEOUT_MS,
  );
});
