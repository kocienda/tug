/**
 * at1055-grouped-rows-find-and-copy.test.ts — Find and Copy over grouped rows
 * and a condensed turn.
 *
 *   1. **Find counts what is on screen.** With rows closed, open, under a
 *      closed "Worked" and under an open one, the count equals the marks
 *      painted and the index agrees with the page. Each row that opens adds
 *      what it shows.
 *   2. **A copied turn is a record.** Copy on a condensed turn holds every call.
 *   3. **A copied selection is what was selected.** Drawn across a condensed
 *      turn's work, it holds the answer and nothing of the work.
 *
 * @covers tugdeck/src/components/tugways/cards/transcript-search-index.ts
 * @covers tugdeck/src/components/tugways/cards/transcript-worked.ts
 * @covers tugdeck/src/components/tugways/blocks/transcript-row-context.ts
 * @covers tugdeck/src/lib/transcript-rows/head-text.ts
 * @covers tugdeck/src/lib/transcript-rows/lookups.ts
 * @covers tugdeck/src/lib/markdown/serialize-selection.ts
 *
 * @alone — it reads the system pasteboard, which every app-test instance on
 * the machine writes.
 */

import { describe, expect, test } from "bun:test";

import { launchTugApp, note } from "./_harness";
import { markTrace, openFindBar, readChip, sessionDeckShape, standUpSession, traceSince } from "./find-probes";
import {
  answerOf,
  CHECK_COMMAND,
  HEAD,
  HEAD_FOLD,
  Teller,
  workTurn,
  WORKED,
  WORKED_FOLD,
} from "./grouped-turn-fixture";
import { readPasteboard, setPasteboard } from "./share-probes";

const SHOULD_RUN = process.env.TUGAPP_APP_TEST === "1";
const TEST_TIMEOUT_MS = 120_000;
const SID = "at1055-A";
/** In heads' lines, in the calls, in the files behind a row, in the prose and in the prompts. */
const QUERY = "parser";
const TURN = ".session-card-transcript-assistant-turn";

interface Found {
  count: number;
  painted: number;
  divergences: number;
}

describe.skipIf(!SHOULD_RUN)("AT1055: Find and Copy over grouped rows", () => {
  test(
    "Find counts what is shown, a copied turn holds every call, and a selection only what was on screen",
    async () => {
      const app = await launchTugApp({ testName: "at1055-grouped-rows-find-and-copy", transcriptView: "condensed" });
      const pasteboardBefore = readPasteboard();
      try {
        await standUpSession(app, "A", SID, sessionDeckShape(["A"], { width: 900, height: 900 }));
        const card = app.body("A");
        const until = (probe: string): Promise<unknown> => card.waitForCondition<boolean>(probe, { timeoutMs: 10_000 });
        const tell = new Teller(app, "A", SID);
        // The second prompt condenses the first turn; nothing has condensed the second.
        await tell.live(workTurn("t1"));
        await tell.live(workTurn("t2"));
        await until(`document.querySelectorAll(${JSON.stringify(WORKED)}).length === 1`);

        const titles = await card.evalJS<string[]>(
          `Array.from(document.querySelectorAll(${JSON.stringify(
            `${TURN}:has([data-tool-use-id^="t2-"]) ${HEAD} [data-slot="transcript-row-line"]`,
          )}), (line) => line.textContent)`,
        );
        expect(titles, "each row at rest says what all its calls came to").toEqual([
          "Read parser.ts, searched for trailingComma",
          "Tests red",
          "parser.ts and lexer.ts",
          "Tests green",
        ]);

        // ── 1. Find, as each row opens ───────────────────────────────────
        await openFindBar(app);
        const mark = await markTrace(card);
        await app.nativeType(QUERY);
        const painted = `(function () {
          let n = 0;
          for (const name of ["transcript-find-match", "transcript-find-active"]) {
            const marks = CSS.highlights.get(name);
            if (marks) n += marks.size;
          }
          return n;
        })()`;
        const press = (selector: string): Promise<unknown> =>
          card.evalJS(`(document.querySelectorAll(${JSON.stringify(selector)}).forEach((button) => button.click()), true)`);
        const read = async (): Promise<Found> => {
          await Bun.sleep(700);
          const chip = await readChip(app);
          return {
            count: Number(/of (\d+)/.exec(chip)?.[1] ?? Number.NaN),
            painted: await card.evalJS<number>(painted),
            divergences: (await traceSince(card, mark)).filter((event) => event.kind === "divergence").length,
          };
        };
        const turnOf = (id: string): string => `${TURN}:has([data-tool-use-id^="${id}-"])`;
        const closed = await read();
        await press(`${turnOf("t2")} ${HEAD} ${HEAD_FOLD}`);
        const rowsOpen = await read();
        await press(`${WORKED} ${WORKED_FOLD}`);
        const workOpen = await read();
        // The rows under "Worked" alone: its checks stand outside it, and would stay open.
        await press(`${turnOf("t1")} ${HEAD}[data-worked-part="open"] ${HEAD_FOLD}`);
        const allOpen = await read();
        await press(`${WORKED} ${WORKED_FOLD}`);
        const closedAgain = await read();
        const found = { closed, rowsOpen, workOpen, allOpen, closedAgain };
        note("at1055 find", JSON.stringify(found));
        await app.nativeKey("Escape");

        // ── 2. Copy, on the condensed turn ───────────────────────────────────
        setPasteboard("at1055 nothing copied");
        await press(`${turnOf("t1")} [data-slot="session-z1b-copy"]`);
        await Bun.sleep(400);
        const turnCopy = readPasteboard();
        note("at1055 turn copy", turnCopy);

        // ── 3. A selection across the condensed work ─────────────────────────
        setPasteboard("at1055 nothing copied");
        const selected = await card.evalJS<string>(`(function () {
          const turn = document.querySelector(${JSON.stringify(turnOf("t1"))});
          turn.scrollIntoView({ block: "center" });
          const line = turn.querySelector(${JSON.stringify(`${WORKED} [data-slot="transcript-row-line"]`)});
          const answer = Array.from(turn.querySelectorAll(".session-card-transcript-code-body p")).at(-1);
          const range = document.createRange();
          range.setStart(line, 0);
          range.setEnd(answer, answer.childNodes.length);
          const selection = window.getSelection();
          selection.removeAllRanges();
          selection.addRange(range);
          return range.toString();
        })()`);
        await app.nativeKey("c", ["cmd"]);
        await Bun.sleep(400);
        const partial = readPasteboard();
        note("at1055 partial copy", partial);

        for (const [state, { count, painted: marks, divergences }] of Object.entries(found)) {
          expect(count, `${state}: the query is found`).toBeGreaterThan(0);
          expect(marks, `${state}: every match counted is painted`).toBe(count);
          expect(divergences, `${state}: the index and the page agree`).toBe(0);
        }
        expect(rowsOpen.count, "open rows add their calls").toBeGreaterThan(closed.count);
        expect(workOpen.count, "the open row adds the work").toBeGreaterThan(rowsOpen.count);
        expect(allOpen.count, "and its open rows add their calls").toBeGreaterThan(workOpen.count);
        expect(closedAgain.count, "closing the row takes the work out again").toBe(rowsOpen.count);

        expect(turnCopy.split(CHECK_COMMAND).length - 1, "both checks").toBe(2);
        for (const words of ["trailingComma", "parser.ts", "lexer.ts", "tugtool arc commit", answerOf("t1")]) {
          expect(turnCopy).toContain(words);
        }

        expect(selected, "the range itself crossed the hidden work").toContain("The comma is dropped in one place.");
        expect(partial).toContain(answerOf("t1"));
        for (const hidden of ["The comma is dropped", CHECK_COMMAND, "trailingComma"]) {
          expect(partial, "the copy holds nothing that was not on screen").not.toContain(hidden);
        }
      } finally {
        setPasteboard(pasteboardBefore);
        await app.close();
      }
    },
    TEST_TIMEOUT_MS,
  );
});
