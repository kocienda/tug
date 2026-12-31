/**
 * at1058-report-rows-measured.test.ts — a call's report is a table of 24 px
 * rows on one set of columns, measured in the real app.
 *
 * One call runs ten lanes. While it runs: every closed row is 24 px; a lane
 * that has said it finished is settled, its time stopped and its marks still,
 * though the call goes on; and the whole report is ten rows, the foot and the
 * padding. A lane is then opened whose results say more than any run's own
 * count does: its counts end and its times are ruled in line with the runs',
 * and no run's bar moves, nor when it is closed. At the call's end every row is
 * still 24 px, and the red among them has cost its own row and its one line of
 * failure, and has moved no bar. The counts and times are set as the block
 * header sets its own, face, size, weight and colour, and as it does they pack
 * to the right, each no wider than its words and its rule.
 *
 * @covers tugdeck/src/components/tugways/tug-progress-table.tsx
 * @covers tugdeck/src/components/tugways/tug-progress-table.css
 * @covers tugdeck/src/components/tugways/cards/blocks/report-figures.tsx
 * @covers tugdeck/src/components/tugways/cards/blocks/report-figures.css
 * @covers tugdeck/src/components/tugways/cards/blocks/report-run-row.tsx
 * @covers tugdeck/src/lib/report-model.ts
 */

import { describe, expect, test } from "bun:test";
import { copyFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { launchTugApp, note } from "./_harness";
import { sessionCardShape } from "./_harness/shapes";

const SHOULD_RUN = process.env.TUGAPP_APP_TEST === "1";
const TEST_TIMEOUT_MS = 120_000;
const FEED_CODE_OUTPUT = 0x40;
const SID = "at1058-A";
const CALL = `${SID}-ci`;
const BLOCK = `[data-slot="bash-tool-block"][data-tool-use-id="${CALL}"]`;
const RUN = `${BLOCK} [data-slot="report-figure"]`;
const RESULT = `${BLOCK} [data-slot="report-figure-row"]`;

const ROW_PX = 24;
/** The foot's line and the space over it, and the table's own padding. */
const FOOT_PX = 22;
const PADDING_PX = 12;

const LANES = ["rust", "deck", "code", "proto", "lint", "audit", "types", "plug", "swift", "docs"];
/** Finished while the call goes on, and the one opened. */
const SETTLED = 0;
/** Goes red at the end. */
const RED = 9;

interface Box {
  top: number;
  height: number;
  barLeft: number | null;
  barRight: number | null;
  /** Where the count ends, and where the rule before the time stands. */
  edges: [number, number];
  /** The room in the count that neither its words nor what leads them take. */
  slack: number;
  /** The same for the time, which shares the width of the widest. */
  timeSlack: number;
}

interface Reading {
  table: number;
  runs: Box[];
  results: Box[];
}

const READ = `(function () {
  const box = (el) => {
    const r = el.getBoundingClientRect();
    const bar = el.querySelector(".tug-progress-row-track");
    const b = bar === null ? null : bar.getBoundingClientRect();
    const count = el.querySelector(".tug-progress-row-count");
    const time = el.querySelector(".tug-progress-row-time");
    // Less the 10px after the rule, and the rule.
    const slack = (cell) =>
      cell.getBoundingClientRect().width - 11 -
      Array.from(cell.children).reduce((sum, part) => sum + part.getBoundingClientRect().width, 0);
    return {
      top: r.top,
      height: r.height,
      barLeft: b === null ? null : b.left,
      barRight: b === null ? null : b.right,
      edges: [count.getBoundingClientRect().right, time.getBoundingClientRect().left],
      slack: slack(count),
      timeSlack: slack(time),
    };
  };
  const all = (selector) => Array.from(document.querySelectorAll(selector)).map(box);
  return {
    table: document.querySelector(${JSON.stringify(`${BLOCK} [data-slot="report-figures"]`)}).getBoundingClientRect().height,
    runs: all(${JSON.stringify(RUN)}),
    results: all(${JSON.stringify(RESULT)}),
  };
})()`;

const bars = (reading: Reading): (number | null)[][] => reading.runs.map((run) => [run.barLeft, run.barRight]);
const edges = (boxes: readonly Box[]): string[] => [...new Set(boxes.map((b) => b.edges.map(Math.round).join(" ")))];

describe.skipIf(!SHOULD_RUN)("AT1058: a report's rows, measured", () => {
  test(
    "ten lanes are ten rows of 24 px, and opening one moves no bar",
    async () => {
      const app = await launchTugApp({ testName: "at1058-report-rows" });
      try {
        await app.enableDeckTrace(true);
        await app.seedDeckState({ state: sessionCardShape({ width: 760, height: 800 }), focusCardId: "A" });
        await app.waitForCondition<boolean>(
          `(typeof window.__tug !== "undefined") && window.__tug.assertHostRootRegistered("A")`,
        );
        await app.bindSession("A", { tugSessionId: SID });
        await app.awaitEngineReady("A", { timeoutMs: 20_000 });
        const card = app.body("A");
        const frame = (decoded: Record<string, unknown>): Promise<unknown> =>
          app.driveSession("A", {
            op: "ingestFrame",
            feedId: FEED_CODE_OUTPUT,
            decoded: { tug_session_id: SID, ...decoded },
          });
        const until = (probe: string): Promise<unknown> => card.waitForCondition<boolean>(probe, { timeoutMs: 10_000 });
        const read = (): Promise<Reading> => card.evalJS<Reading>(READ);
        const shoot = async (what: string): Promise<void> => {
          const kept = join(tmpdir(), `at1058-${what}.png`);
          copyFileSync((await card.screenshot()).path, kept);
          note(`at1058 screenshot: ${kept}`);
        };

        let seq = 0;
        /** One lane's report: three files, `landed` of them in, and a red among them when it failed. */
        const lane = (i: number, landed: number, failed = false): Promise<unknown> =>
          frame({
            type: "report",
            tool_use_id: CALL,
            run_id: `${SID}-lane-${i}`,
            seq: (seq += 1),
            shape: "items",
            label: LANES[i],
            text: `${landed} landed`,
            done: landed,
            total: 3,
            failures: failed ? 1 : 0,
            unit: "file",
            units: [0, 1, 2].map((index) => ({
              name: `${LANES[i]}/a-file-with-quite-a-long-name-${index}.test.ts`,
              index,
              status: index >= landed ? (index === landed ? "running" : "pending") : failed && index === 2 ? "fail" : "pass",
              ...(index < landed ? { secs: 2 + index, passed: 1_204, total: 1_204 } : {}),
              ...(failed && index === 2 ? { title: "it settles", passed: 1_203 } : {}),
            })),
            ...(landed === 3 ? { finished: true } : {}),
          });

        await app.driveSession("A", { op: "send", text: "run ci" });
        await frame({ type: "prompt_anchor", promptUuid: `${SID}-u1` });
        await frame({
          type: "tool_use",
          msg_id: `${SID}-m1`,
          tool_use_id: CALL,
          tool_name: "Bash",
          input: { command: "just ci" },
          seq: 1,
        });
        for (let i = 0; i < LANES.length; i += 1) await lane(i, 1);
        await lane(SETTLED, 3);
        await until(`document.querySelectorAll(${JSON.stringify(RUN)}).length === ${LANES.length}`);
        const first = `document.querySelector(${JSON.stringify(RUN)})`;
        await until(`${first}.getAttribute("data-state") === "passed"`);

        // ── While it runs: ten rows, and one of them settled ───────────────
        const running = await read();
        await shoot("running");
        // A live lane's time moves on; the settled one's does not.
        const time = (i: number): string =>
          `document.querySelectorAll(${JSON.stringify(`${RUN} .tug-progress-row-time`)})[${i}].textContent`;
        const times = await card.evalJS<string[]>(`[${time(SETTLED)}, ${time(1)}]`);
        await until(`${time(1)} !== ${JSON.stringify(times[1])}`);
        const settledTime = await card.evalJS<string>(time(SETTLED));
        // A dot lets the pulse it had begun finish, and then nothing in the row
        // moves, while the lane beside it goes on.
        const moving = (i: number): string =>
          `document.querySelectorAll(${JSON.stringify(RUN)})[${i}].getAnimations({ subtree: true }).filter((a) => a.playState === "running").length`;
        await until(`${moving(SETTLED)} === 0`);
        const live = await card.evalJS<number>(moving(1));
        const foot = await card.evalJS<string>(
          `document.querySelector(${JSON.stringify(`${BLOCK} .tug-progress-table-foot`)}).textContent`,
        );

        // ── A press opens the settled lane ─────────────────────────────────
        const before = await read();
        const press = `${RUN} .tug-progress-row-line`;
        const settled = (height: number): Promise<unknown> =>
          until(
            `Math.abs(document.querySelector(${JSON.stringify(`${BLOCK} [data-slot="report-figures"]`)}).getBoundingClientRect().height - ${height}) < 0.5`,
          );
        await card.click(press);
        await settled(before.table + 3 * ROW_PX);
        const opened = await read();
        await shoot("opened");
        await card.click(press);
        await settled(before.table);
        const closed = await read();

        // ── The call ends, one lane red ────────────────────────────────────
        for (let i = 1; i < LANES.length; i += 1) await lane(i, 3, i === RED);
        await frame({ type: "tool_result", tool_use_id: CALL, is_error: true, output: "Exit code 1" });
        await until(`document.querySelectorAll(${JSON.stringify(`${RUN}[data-state="running"]`)}).length === 0`);
        await until(`document.querySelector(${JSON.stringify(`${BLOCK} [data-slot="report-figure-red-preview"]`)}) !== null`);
        const ended = await read();
        const red = await card.evalJS<number>(
          `document.querySelector(${JSON.stringify(`${BLOCK} [data-slot="report-figure-reds"]`)}).getBoundingClientRect().height`,
        );
        const cut = await card.evalJS<boolean>(`(function () {
          const reds = document.querySelector(${JSON.stringify(`${RUN} .tug-progress-row-failed`)});
          return reds.getBoundingClientRect().right > reds.closest(".tug-progress-row-count").getBoundingClientRect().right;
        })()`);
        await shoot("ended");
        const typeOf = (selector: string): Promise<string[]> =>
          card.evalJS<string[]>(`(function () {
            const set = new Set();
            document.querySelectorAll(${JSON.stringify(selector)}).forEach((el) => {
              const s = getComputedStyle(el);
              set.add([s.fontFamily, s.fontSize, s.fontWeight, s.color, el.getBoundingClientRect().height].join(" | "));
            });
            return Array.from(set);
          })()`);
        const headerType = await typeOf(`${BLOCK} [data-slot="tool-call-header-duration"] .tug-badge`);
        const rowType = await typeOf(`${RUN} .tug-progress-row-section`);
        note("at1058 type", JSON.stringify({ headerType, rowType }));
        note("at1058 readings", JSON.stringify({ running, opened, ended, live, times, settledTime, foot, red }));

        expect(headerType, "the header times the call").toHaveLength(1);
        expect(rowType, "a row's count and time are set as the header's own").toEqual(headerType);
        const [, nameSize] = (await typeOf(`${BLOCK} [data-slot="report-figure-red"] .tug-progress-row-label`))[0]!.split(" | ");
        const [, failureSize] = (await typeOf(`${BLOCK} [data-slot="report-figure-red-preview"]`))[0]!.split(" | ");
        note("at1058 failure type", JSON.stringify({ nameSize, failureSize }));
        expect(parseFloat(failureSize!), "a failure's text is smaller than the row it explains").toBeLessThan(parseFloat(nameSize!));

        const tenRows = LANES.length * ROW_PX + FOOT_PX + PADDING_PX;
        for (const [when, reading] of Object.entries({ running, opened, closed, ended })) {
          expect(reading.runs.map((run) => run.height), `every run is one row, ${when}`).toEqual(LANES.map(() => ROW_PX));
          expect(edges(reading.runs), `the counts end in line, ${when}`).toHaveLength(1);
          for (const run of reading.runs) expect(run.slack, `a count hugs its rule, ${when}`).toBeCloseTo(0, 0);
          expect(Math.min(...reading.runs.map((run) => run.timeSlack)), `so does the widest time, ${when}`).toBeCloseTo(0, 0);
        }
        expect(running.table, "ten rows, a foot and the padding").toBeCloseTo(tenRows, 0);
        expect(live, "a lane in hand still pulses when a finished one is still").toBeGreaterThan(0);
        expect(settledTime, "a finished lane's clock has stopped").toBe(times[SETTLED]!);
        expect(foot).toStartWith("1 of 10 runs done · deck: ");

        expect(opened.results.map((row) => row.height), "a result is the same row").toEqual([ROW_PX, ROW_PX, ROW_PX]);
        expect(edges([...opened.runs, ...opened.results]), "in line from a run down through its results").toHaveLength(1);
        expect(bars(opened), "opening a run moves no bar").toEqual(bars(before));
        expect(bars(closed), "nor does closing it").toEqual(bars(before));
        // The words at the right went from `1 of 3 files` to `3 files · 1 failed`.
        expect(bars(ended), "nor does a count that ends, or gains a failure").toEqual(bars(running));

        expect(cut, "the failures are whole").toBe(false);

        // Its row, the space over it, and its one line of failure.
        expect(red, "a red is a row and its first lines").toBeGreaterThan(ROW_PX);
        expect(red).toBeLessThan(2 * ROW_PX);
        expect(ended.table, "ten rows, the red, a foot and the padding").toBeCloseTo(tenRows + red + 2, 0);
      } finally {
        await app.close();
      }
    },
    TEST_TIMEOUT_MS,
  );
});
