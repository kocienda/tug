/**
 * at1054-grouped-turn-finished-and-reopened.test.ts — what a finished turn
 * becomes, and when.
 *
 *   1. **A red made good.** The mark comes with the green that made it, and
 *      not before.
 *   2. **The work folds on a press.** A prompt queued while the turn ran is
 *      taken up after it and folds nothing. The next prompt the user sends
 *      folds the work of both, and their answers stay.
 *   3. **Reopened.** A relaunched app told the same two turns draws the same
 *      figures in their rows of checks, with the work folded. Each turn ends
 *      with where its time went, and the session opens with its turns, in a
 *      figure whose height another turn does not change.
 *
 * @family at1054-grouped-turn
 * @covers tugdeck/src/components/tugways/cards/transcript-worked-head.tsx
 * @covers tugdeck/src/components/tugways/cards/transcript-worked-head.css
 * @covers tugdeck/src/components/tugways/cards/transcript-worked.ts
 * @covers tugdeck/src/components/tugways/cards/transcript-turn-time.tsx
 * @covers tugdeck/src/components/tugways/cards/session-head-figure.tsx
 * @covers tugdeck/src/components/tugways/cards/session-head-figure.css
 * @covers tugdeck/src/components/tugways/cards/reds-made-good.ts
 * @covers tugdeck/src/components/tugways/blocks/made-good-mark.tsx
 * @covers tugdeck/src/lib/transcript-rows/checks.ts
 * @covers tugdeck/src/lib/transcript-rows/figures.ts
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
  EVERY_SWITCH,
  HEAD,
  MADE_GOOD,
  RUNS,
  SESSION_HEAD,
  setSwitches,
  Teller,
  TURN_TIME,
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
    "a red is made good, the next prompt folds the work, and a relaunch draws the same figures",
    async () => {
      let live: Checks[] = [];
      const app = await launchTugApp({ testName: "at1054-finished" });
      try {
        const { card, tell, until } = await stand(app);
        await setSwitches(card, EVERY_SWITCH, true);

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
        const foldedWaiting = await card.evalJS<number>(count(WORKED));
        await tell.frames([
          { type: "follow_on_started", submissionId: queued, content: [{ type: "text", text: two.prompt }] },
        ]);
        await tell.steps(two);
        await tell.end(two);
        await until(`document.body.textContent.includes(${JSON.stringify(answerOf("t2"))})`);
        await Bun.sleep(300);
        const foldedByQueue = await card.evalJS<number>(count(WORKED));

        await tell.open(workTurn("t3"));
        await until(`${count(WORKED)} === 2`);
        const folded = await card.evalJS<{ work: number[]; answers: boolean[] }>(`(function () {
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
        expect([foldedWaiting, foldedByQueue], "a prompt pressed before the turn ended folds nothing").toEqual([0, 0]);
        expect(folded, "the next prompt folds the work of both and leaves their answers").toEqual({
          work: [0, 0],
          answers: [true, true],
        });
      } finally {
        await app.close();
      }

      // ── 3. The same session, in an app that never saw it live ────────────
      const again = await launchTugApp({ testName: "at1054-reopened" });
      try {
        const { card, tell, until } = await stand(again);
        await setSwitches(card, EVERY_SWITCH, true);
        await tell.replay([workTurn("t1"), workTurn("t2")]);
        await until(`${count(WORKED)} === 2 && ${count(`${TURN_TIME} ${DRAWN}`)} === 2 && ${count(`${SESSION_HEAD} ${DRAWN}`)} === 1`);
        const reopened = await card.evalJS<Checks[]>(checksOf("t1"));
        note("at1054 reopened checks", JSON.stringify(reopened));
        const titles = await card.evalJS<string[]>(
          `Array.from(document.querySelectorAll(${JSON.stringify(TURN_TIME)})).map((el) => el.textContent)`,
        );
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
        const three = workTurn("t3");
        await tell.live(three);
        await until(`document.querySelector(${JSON.stringify(SESSION_HEAD)}).textContent.includes("3 turns") && ${count(`${SESSION_HEAD} ${DRAWN}`)} === 1`);
        const later = await card.evalJS<{ height: number; gap: number }>(readHead);
        note("at1054 session head", JSON.stringify({ head, later, titles }));

        expect(live.map((row) => row.cells), "a red run, and then a green one under the red it followed").toEqual([
          ["pass", "fail"],
          ["pass", "fail", "pass", "pass"],
        ]);
        expect(reopened, "a reopened turn draws the figures it drew live").toEqual(live);
        for (const title of titles) expect(title).toContain("Reading took 30% of the turn's 2m 00s");
        expect(head.gap, "the chart's header is at its top").toBeLessThan(2);
        expect(later.height, "another turn does not change the figure's height").toBe(head.height);
      } finally {
        await again.close();
      }
    },
    TEST_TIMEOUT_MS,
  );
});
