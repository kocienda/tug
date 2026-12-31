/**
 * at1054-grouped-turn-finished-and-reopened.test.ts — what a finished turn
 * becomes, and when.
 *
 *   1. **A red made good.** The mark comes with the green that made it, and
 *      not before.
 *   2. **The work is condensed on a press.** A prompt queued while the turn ran is
 *      taken up after it and condenses nothing. The next prompt the user sends
 *      condenses the work of both, and their answers stay.
 *   3. **Reopened.** A relaunched app told the same turns draws the same
 *      figures in their rows of checks. The work of the turns that had a prompt
 *      after them is condensed, and the last turn's stands. The session opens
 *      with its turns, in a figure whose height another turn does not change.
 *   4. **One table.** The runs of several calls in one row of checks stand as
 *      close as the runs of one call, in the same columns, and every other one
 *      keeps a ground, whichever call it is of.
 *
 * @family at1054-grouped-turn
 * @covers tugdeck/src/components/tugways/cards/transcript-worked-head.tsx
 * @covers tugdeck/src/components/tugways/cards/transcript-worked-head.css
 * @covers tugdeck/src/components/tugways/cards/transcript-worked.ts
 * @covers tugdeck/src/components/tugways/cards/session-head-figure.tsx
 * @covers tugdeck/src/components/tugways/cards/session-head-figure.css
 * @covers tugdeck/src/components/tugways/cards/reds-made-good.ts
 * @covers tugdeck/src/components/tugways/blocks/made-good-mark.tsx
 * @covers tugdeck/src/lib/transcript-rows/checks.ts
 * @covers tugdeck/src/lib/transcript-rows/figures.ts
 * @covers tugdeck/src/components/tugways/cards/transcript-row-head.tsx
 * @covers tugdeck/src/lib/session-transcript-data-source.ts
 */

import { describe, expect, test } from "bun:test";
import { copyFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { type App, type BodyApp, launchTugApp, note } from "./_harness";
import { SCROLLER, sessionDeckShape, standUpSession } from "./find-probes";
import {
  answerOf,
  AT,
  blockOf,
  HEAD,
  MADE_GOOD,
  RUNS,
  SESSION_HEAD,
  Teller,
  workTurn,
  WORKED,
} from "./grouped-turn-fixture";

const SHOULD_RUN = process.env.TUGAPP_APP_TEST === "1";
const TEST_TIMEOUT_MS = 120_000;
const SID = "at1054-A";

const count = (selector: string): string => `document.querySelectorAll(${JSON.stringify(selector)}).length`;

/** What each row of checks in the turn `id` draws: its words, less how long it took, and its cells. */
const checksOf = (id: string): string => `(function () {
  const turn = document.querySelector('[data-tool-use-id^="${id}-"]').closest(".session-card-transcript-assistant-turn");
  return Array.from(turn.querySelectorAll(${JSON.stringify(`${HEAD} ${RUNS}`)})).map((runs) => ({
    words: runs.textContent.replace(/\\d+(ms|s)(?=\\D|$)/g, ""),
    cells: Array.from(runs.querySelectorAll(".tug-progress-row-cell")).map((cell) => cell.getAttribute("data-status")),
  }));
})()`;

/** A chart that is drawn. A fresh app shows its source while the engine loads. */
const DRAWN = '.tugx-chart[data-tugx-chart-state="rendered"]';

interface Checks {
  words: string;
  cells: string[];
}

async function stand(app: App): Promise<{ card: BodyApp; tell: Teller; until: (probe: string) => Promise<unknown> }> {
  await standUpSession(app, "A", SID, sessionDeckShape(["A"], { width: 900, height: 900 }));
  const card = app.body("A");
  return {
    card,
    tell: new Teller(app, "A", SID),
    until: (probe) => card.waitForCondition<boolean>(probe, { timeoutMs: 10_000 }),
  };
}

describe.skipIf(!SHOULD_RUN)("AT1054: a grouped turn, finished and reopened", () => {
  test(
    "a red is made good, the next prompt condenses the work, and a relaunch draws the same figures",
    async () => {
      let live: Checks[] = [];
      const app = await launchTugApp({ testName: "at1054-finished", transcriptView: "condensed" });
      try {
        const { card, tell, until } = await stand(app);

        // ── 1. The red, and then the green that makes it good ─────────────
        const one = workTurn("t1");
        const two = workTurn("t2");
        await tell.open(one);
        await tell.steps(one, 0, AT.green);
        await tell.begin(one, AT.green);
        await until(`${count(HEAD)} === 4`);
        const markedEarly = await card.evalJS<number>(count(MADE_GOOD));
        await app.driveSession("A", { op: "send", text: two.prompt });
        await tell.steps(one, AT.green);
        await until(`${count(`${HEAD} ${MADE_GOOD}`)} === 1`);
        const marked = await card.evalJS<string>(`document.querySelector(${JSON.stringify(`${HEAD} ${MADE_GOOD}`)}).textContent`);

        // ── 2. The queued prompt goes out, and then one is pressed ────────
        const [queued] = await card.evalJS<string[]>(`window.__tug.turnFacts("A").queuedTurnKeys`);
        await tell.end(one);
        await until(`document.querySelector('[data-slot="session-z1b-end-state"]') !== null`);
        live = await card.evalJS<Checks[]>(checksOf("t1"));
        note("at1054 live checks", JSON.stringify(live));
        const kept = join(tmpdir(), "at1054-checks.png");
        copyFileSync((await card.screenshot()).path, kept);
        note(`at1054 screenshot: ${kept}`);
        const condensedWaiting = await card.evalJS<number>(count(WORKED));
        await tell.frames([
          { type: "follow_on_started", submissionId: queued, content: [{ type: "text", text: two.prompt }] },
        ]);
        await tell.steps(two);
        await tell.end(two);
        await until(`document.body.textContent.includes(${JSON.stringify(answerOf("t2"))})`);
        await Bun.sleep(300);
        const condensedByQueue = await card.evalJS<number>(count(WORKED));

        await tell.open(workTurn("t3"));
        await until(`${count(WORKED)} === 2`);
        const condensed = await card.evalJS<{ work: number[]; answers: boolean[] }>(`(function () {
          const shown = (id) => document.querySelector(id).getBoundingClientRect().height;
          const said = Array.from(document.querySelectorAll(".session-card-transcript-code-body"));
          const answer = (words) => said.some((el) => el.textContent.includes(words) && el.getBoundingClientRect().height > 0);
          return {
            work: ${JSON.stringify([blockOf("t1-look1"), blockOf("t2-red")])}.map(shown),
            answers: ${JSON.stringify([answerOf("t1"), answerOf("t2")])}.map(answer),
          };
        })()`);

        expect(markedEarly, "nothing has made the red good yet").toBe(0);
        expect(marked).toBe("Made good later: 2 files passed");
        expect([condensedWaiting, condensedByQueue], "a prompt pressed before the turn ended condenses nothing").toEqual([0, 0]);
        expect(condensed, "the next prompt condenses the work of both and leaves their answers").toEqual({
          work: [0, 0],
          answers: [true, true],
        });
      } finally {
        await app.close();
      }

      // ── 3. The same session, in an app that never saw it live ────────────
      const again = await launchTugApp({ testName: "at1054-reopened", transcriptView: "condensed" });
      try {
        const { card, tell, until } = await stand(again);
        await tell.replay([workTurn("t1"), workTurn("t2"), workTurn("t3")]);
        await until(`${count(WORKED)} === 2 && ${count(`${SESSION_HEAD} ${DRAWN}`)} === 1`);
        const lastStands = await card.evalJS<boolean>(
          `document.querySelector('[data-tool-use-id^="t3-"]').closest(".session-card-transcript-assistant-turn").querySelector(${JSON.stringify(WORKED)}) === null`,
        );
        const reopened = await card.evalJS<Checks[]>(checksOf("t1"));
        note("at1054 reopened checks", JSON.stringify(reopened));
        await card.evalJS(`(document.querySelector(${JSON.stringify(SCROLLER)}).scrollTop = 0, true)`);
        await Bun.sleep(200);
        const readHead = `(function () {
          const chart = document.querySelector(${JSON.stringify(`${SESSION_HEAD} > .tugx-chart`)});
          const header = chart.querySelector(".tugx-chart-header") || chart.firstElementChild;
          return {
            height: chart.getBoundingClientRect().height,
            gap: header.getBoundingClientRect().top - chart.getBoundingClientRect().top,
          };
        })()`;
        const head = await card.evalJS<{ height: number; gap: number }>(readHead);
        await tell.live(workTurn("t4"));
        await until(`document.querySelector(${JSON.stringify(SESSION_HEAD)}).textContent.includes("4 turns") && ${count(`${SESSION_HEAD} ${DRAWN}`)} === 1`);
        const later = await card.evalJS<{ height: number; gap: number }>(readHead);
        note("at1054 session head", JSON.stringify({ head, later }));

        // ── 4. Three checks one after another, in one row ─────────────────
        await tell.live({
          id: "t5",
          prompt: "Check everything",
          steps: [
            ...["types", "lint", "parser"].map((label, at) => ({
              id: `t5-${label}`,
              tool: "Bash",
              input: { command: `bun test src/${label}`, description: `Check the ${label}` },
              output: "passed\n",
              reported: {
                label,
                unit: "file",
                units: Array.from({ length: 1 + at * 9 }, (_, n) => ({ name: `${label}-${n}.test.ts`, status: "pass" as const })),
              },
            })),
            { say: answerOf("t5") },
          ],
        });
        // The reader is at the top, and a turn far below is not drawn.
        await until(`(function () {
          const scroller = document.querySelector(${JSON.stringify(SCROLLER)});
          scroller.scrollTop = scroller.scrollHeight;
          return document.body.textContent.includes(${JSON.stringify(answerOf("t5"))});
        })()`);
        const stacked = await card.evalJS<{ top: number; right: number; ground: boolean }[]>(`(function () {
          const turn = document.querySelector('[data-tool-use-id^="t5-"]').closest(".session-card-transcript-assistant-turn");
          return Array.from(turn.querySelectorAll(${JSON.stringify(`${HEAD} ${RUNS} .tug-progress-row[data-slot="report-figure"]`)})).map((row) => ({
            top: row.getBoundingClientRect().top,
            right: row.querySelector(".tug-progress-row-count").getBoundingClientRect().right,
            ground: getComputedStyle(row, "::before").content !== "none",
          }));
        })()`);
        note("at1054 stacked", JSON.stringify(stacked));
        const keptStack = join(tmpdir(), "at1054-stacked.png");
        copyFileSync((await card.screenshot()).path, keptStack);
        note(`at1054 screenshot: ${keptStack}`);

        expect(stacked.map((row) => row.ground), "every other run keeps a ground, across calls").toEqual([false, true, false]);
        expect(stacked.slice(1).map((row, i) => Math.round(row.top - stacked[i]!.top)), "they stand 3 px apart").toEqual([27, 27]);
        expect(new Set(stacked.map((row) => Math.round(row.right))).size, "their counts end in line").toBe(1);
        expect(live.map((row) => row.cells), "a red run, and then a green one under the red it followed").toEqual([
          ["pass", "fail"],
          ["pass", "fail", "pass", "pass"],
        ]);
        expect(lastStands, "the last turn has had no prompt after it, so its work stands").toBe(true);
        expect(reopened, "a reopened turn draws the figures it drew live").toEqual(live);
        expect(head.gap, "the chart's header is at its top").toBeLessThan(2);
        expect(later.height, "another turn does not change the figure's height").toBe(head.height);
      } finally {
        await again.close();
      }
    },
    TEST_TIMEOUT_MS,
  );
});
