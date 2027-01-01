/**
 * at1058-report-rows-measured.test.ts — a call's report is a table of one-line
 * rows, each with its bar behind its words, measured in the real app.
 *
 * One call runs ten lanes. While it runs: every closed row is 24 px; a lane
 * that has said it finished is settled, its time stopped, its marks still and
 * its bar gone, though the call goes on; a lane in hand has its bar, and says
 * what it is on after its name;
 * and the whole report is ten rows, the space under each and the padding over
 * the first, with nothing under the last. A lane that counts to 1,229 does not
 * widen the counts' column as it goes. In a narrow table what a lane is on is
 * cut in its middle and ends short of the counts, and its name is whole. A lane
 * is then opened whose results say more than any run's own count does: its
 * counts end and its times are ruled in line with the runs', and no run's bar
 * moves, nor when it is closed. At the call's
 * end every row is still 24 px and no run has a bar to see, and the red among
 * them has cost its own line and its two lines of failure, and has moved no bar.
 * A result's wall time stays. Throughout, every bar at
 * one depth is one length, and in a narrow table too, where no run's name and
 * no count is cut.
 *
 * The counts and the times are each a column of the whole call, as wide as the
 * widest in it and no wider, and are the header's own measures, in the name's
 * face at 11px, with lining figures of one width. A row's words, count and time
 * stand on one baseline, whatever their sizes. A failure's own words are the
 * row's size, and what was printed is as small as the literal that names the red.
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
import { rowBaselinesJS, type RowBaselines } from "./baseline-probes";
import { sessionCardShape } from "./_harness/shapes";

const SHOULD_RUN = process.env.TUGAPP_APP_TEST === "1";
const TEST_TIMEOUT_MS = 120_000;
const FEED_CODE_OUTPUT = 0x40;
const SID = "at1058-A";
const CALL = `${SID}-ci`;
const BLOCK = `[data-slot="bash-tool-block"][data-tool-use-id="${CALL}"]`;
const RUN = `${BLOCK} [data-slot="report-figure"]`;
const RESULT = `${BLOCK} [data-slot="report-figure-row"]`;

/** A line of words, with its bar behind them. */
const ROW_PX = 24;
/** The space under a row. */
const GAP_PX = 3;
/** The table's own padding, over its first row and under the last one's space. */
const PADDING_PX = 9;
/** A line of a failure's text, and the space under the last of them. */
const FAILURE_LINE_PX = 18;
const FAILURE_GAP_PX = 6;
/** What the results' list keeps of its right for its scroll bar. */
const LANE_PX = 6;

const LANES = ["rust", "deck", "code", "proto", "lint", "bunx tsc --noEmit", "types", "plug", "swift", "bun test tugcode"];
/** Finished while the call goes on, and the one opened. */
const SETTLED = 0;
/** Goes red at the end. */
const RED = 9;
/** Counts tests to {@link MANY}, and names none of them. */
const COUNTER = 4;
const MANY = 1_229;
/** The rule before a time, and the room after it. */
const RULE_PX = 9;
/** A narrow card's table. */
const NARROW_PX = 400;

interface Box {
  top: number;
  height: number;
  barLeft: number | null;
  barRight: number | null;
  /** How much of its bar is seen, 0…1. */
  seen: number | null;
  /** Where the count ends, and where the time's column starts and ends. */
  edges: [number, number, number];
  /** How wide the count's column and the time's are, as this row has them. */
  columns: [number, number];
  /** How wide this row's count and time are in them. */
  takes: [number, number];
}

interface Reading {
  table: number;
  /** The table's right edge, inside its margin. */
  right: number;
  runs: Box[];
  results: Box[];
  /** Every row of the table, whatever it is of. */
  rows: Box[];
}

const READ = `(function () {
  const box = (el) => {
    const r = el.getBoundingClientRect();
    const bar = el.querySelector(".tug-progress-row-track, .tug-progress-row-wall");
    const b = bar === null ? null : bar.getBoundingClientRect();
    const count = el.querySelector(".tug-progress-row-count");
    const time = el.querySelector(".tug-progress-row-time");
    const c = count.getBoundingClientRect();
    const t = time.getBoundingClientRect();
    const said = document.createRange();
    said.selectNodeContents(time);
    return {
      top: r.top,
      height: r.height,
      barLeft: b === null ? null : b.left,
      barRight: b === null ? null : b.right,
      seen: bar === null ? null : parseFloat(getComputedStyle(bar).opacity),
      edges: [c.right, t.left, t.right],
      columns: [c.width, t.width],
      takes: [
        Array.from(count.children).reduce((sum, part) => sum + part.getBoundingClientRect().width, 0),
        said.getBoundingClientRect().width,
      ],
    };
  };
  const all = (selector) => Array.from(document.querySelectorAll(selector)).map(box);
  const table = document.querySelector(${JSON.stringify(`${BLOCK} [data-slot="report-figures"]`)});
  return {
    table: table.getBoundingClientRect().height,
    right: table.getBoundingClientRect().right - parseFloat(getComputedStyle(table).paddingRight),
    runs: all(${JSON.stringify(RUN)}),
    results: all(${JSON.stringify(RESULT)}),
    rows: all(${JSON.stringify(`${BLOCK} [data-slot="report-figures"] .tug-progress-row`)}),
  };
})()`;

const bars = (reading: Reading): (number | null)[][] => reading.runs.map((run) => [run.barLeft, run.barRight]);
/** The different bars among some rows, each as its two ends. */
const lengths = (boxes: readonly Box[]): string[] => [...new Set(boxes.map((b) => `${b.barLeft} ${b.barRight}`))];
const edges = (boxes: readonly Box[]): string[] => [...new Set(boxes.map((b) => b.edges.map(Math.round).join(" ")))];

describe.skipIf(!SHOULD_RUN)("AT1058: a report's rows, measured", () => {
  test(
    "ten lanes are ten rows of one height, with bars of one length that nothing moves",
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
              ...(failed && index === 2 ? { title: "it settles at a.test.ts:12:4", message: "timed out", passed: 1_203 } : {}),
            })),
            ...(landed === 3 ? { finished: true } : {}),
            ...(i === COUNTER ? { done: landed === 3 ? MANY : landed, total: MANY, unit: "test", units: undefined } : {}),
          });
        const TABLE = `${BLOCK} [data-slot="report-figures"]`;
        const widen = (width: string): Promise<unknown> =>
          card.evalJS(`(document.querySelector(${JSON.stringify(TABLE)}).style.width = ${JSON.stringify(width)}, true)`);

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
        const lineOf = async (selector: string): Promise<RowBaselines> =>
          JSON.parse(await card.evalJS<string>(rowBaselinesJS(selector))) as RowBaselines;
        const lines: Record<string, RowBaselines> = { "a lane in hand": await lineOf(`${RUN}[data-state="running"]`) };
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
        const besideSettled = (await read()).runs.map((run) => run.seen);
        const live = await card.evalJS<number>(moving(1));
        /** The marks of a lane's bar that breathe, by their status. */
        const breathing = (i: number): string =>
          `Array.from(document.querySelectorAll(${JSON.stringify(RUN)})[${i}].querySelectorAll(".tug-progress-row-cell")).filter((cell) => cell.getAnimations().some((a) => a.animationName === "tug-progress-table-breath" && a.playState === "running")).map((cell) => cell.getAttribute("data-status"))`;
        const breaths = await card.evalJS<(string | null)[][]>(`[${breathing(SETTLED)}, ${breathing(1)}]`);
        const said = await card.evalJS<string[]>(
          `Array.from(document.querySelectorAll(${JSON.stringify(`${RUN} .tug-progress-row-description`)})).map((el) => el.textContent)`,
        );

        // ── A count goes from one figure to three, and its column stays ────
        const counterSays = `document.querySelectorAll(${JSON.stringify(`${RUN} .tug-progress-row-count`)})[${COUNTER}].textContent`;
        const counts = [{ said: await card.evalJS<string>(counterSays), width: (await read()).runs[COUNTER]!.columns[0] }];
        await frame({
          type: "report",
          tool_use_id: CALL,
          run_id: `${SID}-lane-${COUNTER}`,
          seq: (seq += 1),
          shape: "items",
          label: LANES[COUNTER],
          text: "987 landed",
          done: 987,
          total: MANY,
          failures: 0,
          unit: "test",
        });
        await until(`${counterSays} !== ${JSON.stringify(counts[0]!.said)}`);
        counts.push({ said: await card.evalJS<string>(counterSays), width: (await read()).runs[COUNTER]!.columns[0] });

        // ── While it runs, in a narrow table ───────────────────────────────
        await widen(`${NARROW_PX}px`);
        const says = `${RUN} .tug-progress-row-description .tug-middle-cut-run[data-truncated]`;
        await until(`document.querySelectorAll(${JSON.stringify(says)}).length === ${LANES.length - 2}`);
        const runningNarrow = await read();
        const words = await card.evalJS<{ full: string; cut: string; short: number; nameCut: boolean }[]>(`Array.from(
          document.querySelectorAll(${JSON.stringify(says)}),
        ).map((run) => {
          const row = run.closest(".tug-progress-row");
          return {
            full: run.querySelector(".tug-middle-cut-full").textContent,
            cut: run.querySelector(".tug-middle-cut-cut").textContent,
            short: row.querySelector(".tug-progress-row-count").getBoundingClientRect().left - run.getBoundingClientRect().right,
            nameCut: row.querySelector(".tug-progress-row-label [data-truncated]") !== null,
          };
        })`);
        await shoot("running-narrow");
        await widen("");
        note("at1058 words", JSON.stringify({ counts, words }));

        // ── A press opens the settled lane ─────────────────────────────────
        const before = await read();
        const press = `${RUN} .tug-progress-row-line`;
        const settled = (height: number): Promise<unknown> =>
          until(
            `Math.abs(document.querySelector(${JSON.stringify(`${BLOCK} [data-slot="report-figures"]`)}).getBoundingClientRect().height - ${height}) < 0.5`,
          );
        await card.click(press);
        await settled(before.table + 3 * (ROW_PX + GAP_PX));
        const opened = await read();
        lines["a lane that finished"] = await lineOf(RUN);
        lines["a result"] = await lineOf(RESULT);
        await shoot("opened");
        await card.click(press);
        await settled(before.table);
        const closed = await read();

        // ── The call ends, one lane red ────────────────────────────────────
        for (let i = 1; i < LANES.length; i += 1) await lane(i, 3, i === RED);
        await frame({ type: "tool_result", tool_use_id: CALL, is_error: true, output: "Exit code 1" });
        await until(`document.querySelectorAll(${JSON.stringify(`${RUN}[data-state="running"]`)}).length === 0`);
        await until(`document.querySelector(${JSON.stringify(`${BLOCK} [data-slot="report-figure-red-preview"]`)}) !== null`);
        await until(
          `Array.from(document.querySelectorAll(${JSON.stringify(`${RUN} .tug-progress-row-track`)})).every((el) => getComputedStyle(el).opacity === "0")`,
        );
        const ended = await read();
        const red = await card.evalJS<number>(
          `document.querySelector(${JSON.stringify(`${BLOCK} [data-slot="report-figure-reds"]`)}).getBoundingClientRect().height`,
        );
        const cut = await card.evalJS<boolean>(`(function () {
          const reds = document.querySelector(${JSON.stringify(`${RUN} .tug-progress-row-failed`)});
          return reds.getBoundingClientRect().right > reds.closest(".tug-progress-row-count").getBoundingClientRect().right;
        })()`);
        await shoot("ended");
        lines["a red"] = await lineOf(`${BLOCK} [data-slot="report-figure-red"]`);

        const typeOf = (selector: string): Promise<string[]> =>
          card.evalJS<string[]>(`(function () {
            const set = new Set();
            document.querySelectorAll(${JSON.stringify(selector)}).forEach((el) => {
              const s = getComputedStyle(el);
              set.add([s.fontFamily, s.fontSize, s.fontWeight, s.color, s.fontVariantNumeric].join(" | "));
            });
            return Array.from(set);
          })()`);
        const headerType = await typeOf(`${BLOCK} [data-slot="tool-call-header-duration"] [data-type-role="measure"]`);
        const rowType = await typeOf(`${RUN} :is(.tug-progress-row-count, .tug-progress-row-time) [data-type-role="measure"]:not([data-type-tone])`);
        note("at1058 type", JSON.stringify({ headerType, rowType }));
        note("at1058 readings", JSON.stringify({ opened: opened.results, live, times, settledTime, said, red }));

        // ── The same report in a narrow card ───────────────────────────────
        // The red's file name is too long for the line there, and says when the
        // names have been fitted to it.
        await widen(`${NARROW_PX}px`);
        await until(
          `document.querySelector(${JSON.stringify(`${BLOCK} [data-slot="report-figure-red"] .tug-progress-row-label [data-truncated]`)}) !== null`,
        );
        const narrow = await read();
        const lost = await card.evalJS<string[]>(`(function () {
          const runs = Array.from(document.querySelectorAll(${JSON.stringify(RUN)}));
          const names = runs.map((run) => run.querySelector(".tug-progress-row-label .tug-middle-cut-run"));
          return names.filter((el) => el.hasAttribute("data-truncated") || el.scrollWidth > el.clientWidth).map((el) => el.textContent);
        })()`);
        await shoot("narrow");
        note("at1058 narrow", JSON.stringify({ narrow, lost }));

        expect(headerType, "the header times the call").toHaveLength(1);
        expect(rowType, "the counts and times are set alike").toHaveLength(1);
        const [, , headerWeight, headerColor] = headerType[0]!.split(" | ");
        const [rowFace, rowSize, rowWeight, rowColor, rowFigures] = rowType[0]!.split(" | ");
        expect([rowWeight, rowColor], "in the header's weight and color").toEqual([headerWeight, headerColor]);
        const [nameFace] = (await typeOf(`${RUN} .tug-progress-row-label`))[0]!.split(" | ");
        expect([rowFace, rowSize, rowFigures], "in the name's face, at a size of their own").toEqual([
          nameFace,
          "11px",
          "lining-nums tabular-nums",
        ]);
        const [, nameSize] = (await typeOf(`${BLOCK} [data-slot="report-figure-red"] .tug-progress-row-label`))[0]!.split(" | ");
        const [, runSize] = (await typeOf(`${RUN} .tug-progress-row-label`))[0]!.split(" | ");
        const PREVIEW = `${BLOCK} [data-slot="report-figure-red-preview"]`;
        const sizeOf = async (role: string): Promise<string> => (await typeOf(`${PREVIEW} ${role}`))[0]!.split(" | ")[1]!;
        const failure = {
          words: await sizeOf('[data-type-role="line"]'),
          location: await sizeOf('[data-type-role="line"] [data-type-role="literal"]'),
          printed: await sizeOf('> [data-type-role="literal"]'),
        };
        note("at1058 failure type", JSON.stringify({ runSize, nameSize, failure }));
        expect({ runSize, nameSize, failure }, "words at the row's size, and every literal a pixel under them").toEqual({
          runSize: "13px",
          nameSize: "12px",
          failure: { words: "13px", location: "12px", printed: "12px" },
        });
        for (const [what, baselines] of Object.entries(lines)) {
          note(`at1058 baselines ${what}`, JSON.stringify(baselines));
          expect(baselines.runs?.length ?? 0, `${what} has words, a count and a time`).toBeGreaterThanOrEqual(3);
          expect(baselines.spread, `${what} stands on one baseline`).toBeLessThanOrEqual(0.5);
        }

        const tenRows = LANES.length * (ROW_PX + GAP_PX) + PADDING_PX;
        for (const [when, reading] of Object.entries({ running, runningNarrow, opened, closed, ended, narrow })) {
          expect(reading.runs.map((run) => run.height), `every run is one row, ${when}`).toEqual(LANES.map(() => ROW_PX));
          expect(edges(reading.runs), `the counts end in line, ${when}`).toHaveLength(1);
          for (const [i, rule] of [0, RULE_PX].entries()) {
            const widest = Math.max(...reading.rows.map((row) => row.takes[i]!));
            for (const row of reading.rows) {
              expect(row.columns[i]! - rule, `a column is as wide as its widest, so no count is cut, ${when}`).toBeCloseTo(widest, 0);
            }
          }
          expect(edges(reading.rows), `every row has the same columns, ${when}`).toHaveLength(1);
          expect(lengths(reading.runs), `every run's bar is one length, ${when}`).toHaveLength(1);
          for (const row of reading.runs) expect(row.barRight, `a bar runs to the table's edge, ${when}`).toBeCloseTo(reading.right, 0);
          for (const row of reading.results) {
            if (row.barRight !== null) expect(row.barRight, `a wall's box ends at its scroll bar's lane, ${when}`).toBeCloseTo(reading.right - LANE_PX, 0);
          }
        }
        expect(running.table, "ten rows, the space under each and the padding").toBeCloseTo(tenRows, 0);
        expect(live, "a lane in hand still pulses when a finished one is still").toBeGreaterThan(0);
        expect(breaths, "the file in hand breathes, and nothing else of any bar").toEqual([[], ["running"]]);
        expect(besideSettled, "a lane in hand has its bar and a finished one none").toEqual(
          LANES.map((_, i) => (i === SETTLED ? 0 : 1)),
        );
        expect(ended.runs.map((run) => run.seen), "no run that has ended has a bar").toEqual(LANES.map(() => 0));
        expect(opened.results.map((row) => row.seen), "a result keeps its wall time").toEqual([1, 1, 1]);
        expect(settledTime, "a finished lane's clock has stopped").toBe(times[SETTLED]!);
        expect(said[SETTLED], "a lane that passed has nothing to add").toBe("");
        expect(said[1], "one in hand says what it is on").toStartWith("deck/a-file-with-quite-a-long-name-1.test.ts");

        expect(opened.results.map((row) => row.height), "a result is the same row").toEqual([ROW_PX, ROW_PX, ROW_PX]);
        expect(edges([...opened.runs, ...opened.results]), "in line from a run down through its results").toHaveLength(1);
        expect(new Set(opened.results.map((row) => row.barLeft)).size, "the results' bars start together").toBe(1);
        expect(bars(opened), "opening a run moves no bar").toEqual(bars(before));
        expect(bars(closed), "nor does closing it").toEqual(bars(before));
        // The words at the right went from `1/3 files` to `3 files · 1 failed`.
        expect(bars(ended), "nor does a count that ends, or gains a failure").toEqual(bars(running));

        expect(cut, "the failures are whole").toBe(false);
        expect(lost, "no run's name is cut in a narrow card").toEqual([]);
        expect(counts.map((c) => c.said), "a lane counted on").toEqual(["1/1,229 tests", "987/1,229 tests"]);
        expect(counts[1]!.width, "and its column did not move").toBe(counts[0]!.width);
        for (const { full, cut: shown, short, nameCut } of words) {
          const [head, tail] = shown.split("…");
          expect(head!.length > 0 && tail!.length > 0 && full.startsWith(head!) && full.endsWith(tail!), `"${shown}" keeps both ends`).toBe(true);
          expect(short, "the words end short of the count").toBeGreaterThanOrEqual(12);
          expect(nameCut, "and gave way before the name").toBe(false);
        }

        // Its line, the failure's own words, what it printed, and the space
        // under both.
        expect(red, "a red is a line and its first lines").toBeCloseTo(ROW_PX + GAP_PX + 2 * FAILURE_LINE_PX + FAILURE_GAP_PX, 1);
        expect(ended.table, "ten rows, the red and the padding").toBeCloseTo(tenRows + red, 0);
      } finally {
        await app.close();
      }
    },
    TEST_TIMEOUT_MS,
  );
});
