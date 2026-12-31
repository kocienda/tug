/**
 * at1056-closed-row-timed.test.ts — a closed row at work times its call once
 * the call has run five seconds, and the turn is as tall after as before.
 *
 * The line at the turn's foot is `at1056-now-line.test.ts`'s.
 *
 * @covers tugdeck/src/components/tugways/cards/transcript-row-head.tsx
 * @covers tugdeck/src/components/tugways/blocks/block-header.tsx
 */

import { describe, expect, test } from "bun:test";

import { launchTugApp } from "./_harness";
import { sessionDeckShape, standUpSession } from "./find-probes";
import { GROUPING, HEAD, setSwitches, Teller, type Turn } from "./grouped-turn-fixture";

const SHOULD_RUN = process.env.TUGAPP_APP_TEST === "1";
const TEST_TIMEOUT_MS = 120_000;
const SID = "at1056-B";

const HEAD_CLOCK = `${HEAD} [data-slot="tool-call-header-elapsed"]`;
const WORDS = "Test the parser";

const TURN: Turn = {
  id: "timed",
  prompt: "Check the parser",
  steps: [{ id: "timed-check", tool: "Bash", input: { command: "bun test src/parser", description: WORDS }, output: "2 passed\n" }],
};

describe.skipIf(!SHOULD_RUN)("AT1056: a closed row times its call", () => {
  test(
    "once it has run five seconds, and grows no taller for it",
    async () => {
      const app = await launchTugApp({ testName: "at1056-closed-row-timed" });
      try {
        await standUpSession(app, "A", SID, sessionDeckShape(["A"], { width: 900, height: 900 }));
        const card = app.body("A");
        const until = (probe: string): Promise<unknown> => card.waitForCondition<boolean>(probe, { timeoutMs: 12_000 });
        const tall = (): Promise<number> =>
          card.evalJS<number>(
            `document.querySelector('${HEAD}').closest('[data-slot="tug-transcript-entry"]').getBoundingClientRect().height`,
          );
        const tell = new Teller(app, "A", SID);
        await setSwitches(card, GROUPING, true);
        await tell.open(TURN);
        await tell.announce(TURN, 0);
        await tell.run(TURN, 0);
        await until(`(document.querySelector('${HEAD}')?.textContent ?? "").includes(${JSON.stringify(WORDS)})`);
        const clocksAtStart = await card.evalJS<number>(`document.querySelectorAll('${HEAD_CLOCK}').length`);
        const before = await tall();
        await until(`document.querySelector('${HEAD_CLOCK}') !== null`);
        const clock = await card.evalJS<string>(`document.querySelector('${HEAD_CLOCK}').textContent`);
        const after = await tall();
        await tell.finish(TURN, 0);
        await tell.end(TURN);

        expect(clocksAtStart, "a call that has only begun is not timed").toBe(0);
        expect(clock).toMatch(/^0m 0[5-9]s$/);
        expect(Math.abs(after - before), `the clock changed the turn's height, ${before} → ${after}`).toBeLessThan(0.5);
      } finally {
        await app.close();
      }
    },
    TEST_TIMEOUT_MS,
  );
});
