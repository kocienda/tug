/**
 * at1054-grouped-turn-condensed-unseen.test.ts — turns condensed while they are
 * not mounted are scrolled back to without a jump.
 *
 * A long session is drawn verbose and read from its foot, so the list holds a
 * height for turns it no longer mounts. Changing the view to Condensed then condenses
 * those turns, which are much shorter now. Walking back up, what is on
 * screen moves by each step and by nothing else, in every frame while the
 * rows above it mount at their new heights. Changing the view while reading
 * in the middle changes every turn around the reader, and leaves the prompt
 * under the top edge where it was.
 *
 * @family at1054-grouped-turn
 * @covers tugdeck/src/components/tugways/tug-list-view/use-measurement.ts
 * @covers tugdeck/src/lib/markdown/pending-enhancements.ts
 * @covers tugdeck/src/components/tugways/cards/transcript-worked-head.tsx
 * @covers tugdeck/src/components/tugways/cards/transcript-worked-head.css
 * @covers tugdeck/src/components/tugways/cards/transcript-worked.ts
 * @covers tugdeck/src/components/tugways/tug-progress-table.css
 * @covers tugdeck/src/components/tugways/cards/session-head-figure.tsx
 */

import { describe, expect, test } from "bun:test";

import { launchTugApp, note } from "./_harness";
import { SCROLLER, sessionDeckShape, standUpSession } from "./find-probes";
import { setTranscriptView } from "./_harness/transcript-view";
import { answerOf, blockOf, Teller, type Turn, workTurn, WORKED } from "./grouped-turn-fixture";

const SHOULD_RUN = process.env.TUGAPP_APP_TEST === "1";
const TEST_TIMEOUT_MS = 120_000;
const SID = "at1054-B";
const TURNS = 10;
const STEP_PX = 320;
const FIRST_CALL = `document.querySelector(${JSON.stringify(blockOf("s0-look1"))})`;

/** A turn with enough read and said in it to be much shorter condensed, though its checks stay in view. */
function longTurn(id: string): Turn {
  const turn = workTurn(id);
  const more = ["lexer", "printer", "scanner", "tokens"].flatMap((name) => [
    { id: `${id}-${name}`, tool: "Read", input: { file_path: `/proj/src/${name}.ts` }, output: "1\tconst a = 1;\n" },
    { say: `The ${name} keeps the comma, so it is not dropped there.` },
  ]);
  return { ...turn, steps: [...turn.steps.slice(0, 3), ...more, ...turn.steps.slice(3)] };
}

interface Step {
  /** How far the list scrolled. */
  by: number;
  /** The most the marked row was ever out of place. */
  off: number;
  frames: number;
  marked: boolean;
}

describe.skipIf(!SHOULD_RUN)("AT1054: turns condensed off screen", () => {
  test(
    "scrolling back to them does not move what is on screen",
    async () => {
      const app = await launchTugApp({ testName: "at1054-condensed-unseen" });
      try {
        await standUpSession(app, "A", SID, sessionDeckShape(["A"], { width: 900, height: 900 }));
        const card = app.body("A");
        const until = (probe: string): Promise<unknown> => card.waitForCondition<boolean>(probe, { timeoutMs: 10_000 });
        const list = `document.querySelector(${JSON.stringify(SCROLLER)})`;
        await new Teller(app, "A", SID).replay(Array.from({ length: TURNS }, (_, at) => longTurn(`s${at}`)));
        await until(`${list}.scrollHeight > ${list}.clientHeight * 3`);

        // Every turn is mounted once at its full height, then left behind.
        await card.evalJS(`(${list}.scrollTop = 0, true)`);
        await until(`${FIRST_CALL} !== null`);
        await card.evalJS(`(${list}.scrollTop = 1e6, true)`);
        await until(`document.body.textContent.includes(${JSON.stringify(answerOf(`s${TURNS - 1}`))}) && ${FIRST_CALL} === null`);
        const tall = await card.evalJS<number>(`${list}.scrollHeight`);
        await setTranscriptView(card, "condensed");
        await until(`document.querySelector(${JSON.stringify(WORKED)}) !== null`);
        // The list measures every row again, a few at a time.
        await until(`!${list}.hasAttribute("data-evict-stale")`);
        await Bun.sleep(500);
        const drained = await card.evalJS<number>(`${list}.scrollHeight`);
        const unseen = await card.evalJS<boolean>(`${FIRST_CALL} === null`);
        await card.evalJS(`(${list}.scrollTop = 1e6, true)`);
        await Bun.sleep(200);

        const steps: Step[] = [];
        for (let at = 0; at < 40; at += 1) {
          await card.evalJS(`(function () {
            const list = ${list};
            const box = list.getBoundingClientRect();
            const mark = Array.from(list.querySelectorAll("[data-tug-list-cell-index]")).find((cell) => {
              const top = cell.getBoundingClientRect().top - box.top;
              return top >= 0 && top < box.height * 0.6;
            });
            const from = list.scrollTop;
            const top = mark === undefined ? 0 : mark.getBoundingClientRect().top;
            list.scrollTop = from - ${STEP_PX};
            const by = from - list.scrollTop;
            const read = (window.__at1054 = { by, off: 0, frames: 0, marked: mark !== undefined });
            const tick = () => {
              if (mark !== undefined) read.off = Math.max(read.off, Math.abs(mark.getBoundingClientRect().top - top - by));
              read.frames += 1;
              if (read.frames < 8) requestAnimationFrame(tick);
            };
            requestAnimationFrame(tick);
            return true;
          })()`);
          await until("window.__at1054.frames >= 8");
          const step = await card.evalJS<Step>("window.__at1054");
          if (step.by === 0) break;
          steps.push(step);
        }
        const short = await card.evalJS<number>(`${list}.scrollHeight`);
        const reached = await card.evalJS<boolean>(`${FIRST_CALL} !== null`);
        note("at1054 scroll steps", JSON.stringify({ tall, drained, short, steps: steps.map(({ by, off, marked }) => [by, off, marked]) }));

        // Verbose and condensed again, with the fourth prompt under the top edge.
        const prompt = `Array.from(${list}.querySelectorAll("[data-tug-list-cell-index]")).find((cell) => cell.textContent.includes(${JSON.stringify(workTurn("s3").prompt)}))`;
        const place = `(${prompt}.getBoundingClientRect().top - ${list}.getBoundingClientRect().top)`;
        for (let at = 0; at < 20 && !(await card.evalJS<boolean>(`${prompt} !== undefined`)); at += 1) {
          await card.evalJS(`(${list}.scrollTop += ${STEP_PX}, true)`);
          await Bun.sleep(100);
        }
        await card.evalJS(`(${list}.scrollTop += ${place} + 10, true)`);
        await Bun.sleep(500);
        const places = [await card.evalJS<number>(place)];
        for (const on of [false, true]) {
          await setTranscriptView(card, on ? "condensed" : "verbose");
          await until(`(document.querySelector(${JSON.stringify(WORKED)}) !== null) === ${on}`);
          await until(`!${list}.hasAttribute("data-evict-stale")`);
          await Bun.sleep(500);
          places.push(await card.evalJS<number>(place));
        }
        note("at1054 the prompt's place", JSON.stringify(places));

        expect(unseen, "the first turn was not mounted when it was condensed").toBe(true);
        expect(reached, "the walk reached it").toBe(true);
        expect(tall - short, "condensing made the session shorter by several steps").toBeGreaterThan(STEP_PX * 3);
        expect(steps.filter((step) => step.marked).length, "most steps had a row to watch").toBeGreaterThan(3);
        expect(steps.filter((step) => step.marked && step.off > 1.5), "what was on screen jumped").toEqual([]);
        // A scroll offset is whole pixels and a row's place is not, so it is put
        // there to within one.
        expect(Math.abs(places[0]! + 10), "the prompt was under the top edge").toBeLessThan(1);
        expect(places.filter((at) => Math.abs(at - places[0]!) > 1.5), "changing the view moved the prompt being read").toEqual([]);
      } finally {
        await app.close();
      }
    },
    TEST_TIMEOUT_MS,
  );
});
