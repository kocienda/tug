/**
 * at1063-transcript-view-and-back.test.ts — Condensed and Verbose are two
 * views of one record.
 *
 * A session runs under Condensed, and a row of a condensed turn and a row of
 * the last turn are opened. The view is changed to Verbose, which draws every
 * call as its own block and no row, and back, which draws exactly what was
 * there before, opened rows included. Then a turn runs while Verbose is on:
 * back in Condensed, the turn before it has been condensed by its prompt, as
 * it would have been had Condensed been on throughout.
 *
 * @covers tugdeck/src/lib/transcript-view-store.ts
 * @covers tugdeck/src/lib/session-transcript-data-source.ts
 * @covers tugdeck/src/components/tugways/blocks/transcript-row-context.ts
 * @covers tugdeck/src/components/tugways/cards/transcript-worked.ts
 */

import { describe, expect, test } from "bun:test";

import { launchTugApp, note } from "./_harness";
import { setTranscriptView } from "./_harness/transcript-view";
import { sessionDeckShape, standUpSession } from "./find-probes";
import {
  answerOf,
  callsOf,
  DRAWN_TURNS,
  type DrawnTurn,
  HEAD,
  HEAD_FOLD,
  Teller,
  turnOf,
  WORKED,
  WORKED_FOLD,
  workTurn,
} from "./grouped-turn-fixture";

const SHOULD_RUN = process.env.TUGAPP_APP_TEST === "1";
const TEST_TIMEOUT_MS = 120_000;
const SID = "at1063-A";

describe.skipIf(!SHOULD_RUN)("AT1063: a transcript changed to Verbose and back", () => {
  test(
    "Verbose draws every call, and Condensed again draws what it drew",
    async () => {
      const app = await launchTugApp({ testName: "at1063-view-and-back", transcriptView: "condensed" });
      try {
        await standUpSession(app, "A", SID, sessionDeckShape(["A"], { width: 900, height: 900 }));
        const card = app.body("A");
        const tell = new Teller(app, "A", SID);
        const until = (probe: string): Promise<unknown> => card.waitForCondition<boolean>(probe, { timeoutMs: 10_000 });
        const press = (selector: string): Promise<unknown> =>
          card.evalJS(`(document.querySelector(${JSON.stringify(selector)}).click(), true)`);
        const read = async (): Promise<DrawnTurn[]> => {
          await Bun.sleep(700);
          return card.evalJS<DrawnTurn[]>(DRAWN_TURNS);
        };
        const [one, two, three] = [workTurn("t1"), workTurn("t2"), workTurn("t3")];
        const underWorked = `${turnOf("t1")} ${HEAD}[data-worked-part="open"]`;

        await tell.live(one);
        await tell.live(two);
        await until(`document.querySelectorAll(${JSON.stringify(WORKED)}).length === 1`);
        await press(`${turnOf("t1")} ${WORKED} ${WORKED_FOLD}`);
        await until(`document.querySelector(${JSON.stringify(underWorked)}) !== null`);
        await press(`${underWorked} ${HEAD_FOLD}`);
        await press(`${turnOf("t2")} ${HEAD} ${HEAD_FOLD}`);
        const before = await read();

        await setTranscriptView(card, "verbose");
        const verbose = await read();
        await setTranscriptView(card, "condensed");
        const back = await read();

        await setTranscriptView(card, "verbose");
        await tell.live(three);
        await until(`document.body.textContent.includes(${JSON.stringify(answerOf("t3"))})`);
        await setTranscriptView(card, "condensed");
        const later = await read();
        note("at1063", JSON.stringify({ before, verbose, back, later }));

        expect(before.map((turn) => turn.workedOpen), "the first turn's work was opened").toEqual([true, false]);
        expect(before.map((turn) => turn.rows.filter((row) => row.open).length), "and a row in each turn").toEqual([1, 1]);

        // Only the turns near the screen are kept mounted, so each one read is held to its own calls.
        expect(verbose.length).toBeGreaterThan(0);
        for (const turn of verbose) {
          const told = turn.calls[0]?.startsWith("t1-") ? one : two;
          expect(turn.calls, "Verbose draws every call as its own block").toEqual(callsOf(told).map((call) => call.id));
          expect([turn.worked, turn.rows], "and no row").toEqual([null, []]);
        }
        expect(back, "Condensed again draws what it drew").toEqual(before);

        const saying = (id: string): DrawnTurn => {
          const turn = later.find(({ said }) => said.some((words) => words.includes(answerOf(id))));
          expect(turn, `${id} was read`).toBeDefined();
          return turn!;
        };
        expect(saying("t2").worked, "a prompt sent under Verbose condensed the turn before it").not.toBeNull();
        expect(saying("t3").worked, "and the turn it began stands").toBeNull();
      } finally {
        await app.close();
      }
    },
    TEST_TIMEOUT_MS,
  );
});
