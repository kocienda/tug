/**
 * at1058-report-rows-measured.test.ts — a call's report is a table of two-line
 * rows, words over a bar the width of the table, measured in the real app.
 *
 * One call runs ten lanes. While it runs: every closed row is 28 px; a lane
 * that has said it finished is settled, its time stopped and its marks still,
 * though the call goes on; a lane in hand says what it is on after its name;
 * and the whole report is ten rows, the space under each and the padding over
 * the first, with nothing under the last. A lane is then opened whose results say more
 * than any run's own count does: its counts end and its times are ruled in line
 * with the runs', and no run's bar moves, nor when it is closed. At the call's
 * end every row is still 28 px, and the red among them has cost its own line
 * and its one line of failure, and has moved no bar. Throughout, every bar at
 * one depth is one length, and in a narrow table too, where no run's name and
 * no count is cut.
 *
 * The counts and times pack to the right as the block header's sections do, a
 * count no wider than its words and its rule and every time one width, in the
 * header's weight and colour. Their face and size are not the header's: the
 * header's code face at 10px read too small beside a row's name, so a row sets
 * them in the proportional face, with lining figures, at 11px.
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

/** A line of words, 2px, and the bar. */
const ROW_PX = 28;
/** The space under a row. */
const GAP_PX = 10;
/** A red is its line of words alone. */
const RED_PX = 20;
/** The table's own padding, over its first row. */
const PADDING_PX = 8;

const LANES = ["rust", "deck", "code", "proto", "lint", "bunx tsc --noEmit", "types", "plug", "swift", "bun test tugcode"];
/** Finished while the call goes on, and the one opened. */
const SETTLED = 0;
/** Goes red at the end. */
const RED = 9;
/** A narrow card's table. */
const NARROW_PX = 400;

interface Box {
  top: number;
  height: number;
  barLeft: number | null;
  barRight: number | null;
  /** Where the count ends, and where the rule before the time stands. */
  edges: [number, number];
  /** The room in the count that neither its words nor what leads them take. */
  slack: number;
  timeWidth: number;
}

interface Reading {
  table: number;
  /** The table's right edge, inside its margin. */
  right: number;
  runs: Box[];
  results: Box[];
}

const READ = `(function () {
  const box = (el) => {
    const r = el.getBoundingClientRect();
    const bar = el.querySelector(".tug-progress-row-track, .tug-progress-row-wall");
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
      timeWidth: time.getBoundingClientRect().width,
    };
  };
  const all = (selector) => Array.from(document.querySelectorAll(selector)).map(box);
  const table = document.querySelector(${JSON.stringify(`${BLOCK} [data-slot="report-figures"]`)});
  return {
    table: table.getBoundingClientRect().height,
    right: table.getBoundingClientRect().right - parseFloat(getComputedStyle(table).paddingRight),
    runs: all(${JSON.stringify(RUN)}),
    results: all(${JSON.stringify(RESULT)}),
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
        const said = await card.evalJS<string[]>(
          `Array.from(document.querySelectorAll(${JSON.stringify(`${RUN} .tug-progress-row-description`)})).map((el) => el.textContent)`,
        );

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
              set.add([s.fontFamily, s.fontSize, s.fontWeight, s.color, s.fontVariantNumeric].join(" | "));
            });
            return Array.from(set);
          })()`);
        const headerType = await typeOf(`${BLOCK} [data-slot="tool-call-header-duration"] .tug-badge`);
        const rowType = await typeOf(`${RUN} :is(.tug-progress-row-count, .tug-progress-row-time)`);
        note("at1058 type", JSON.stringify({ headerType, rowType }));
        note("at1058 readings", JSON.stringify({ running, opened, ended, live, times, settledTime, said, red }));

        // ── The same report in a narrow card ───────────────────────────────
        // The red's file name is too long for the line there, and says when the
        // names have been fitted to it.
        await card.evalJS(`(function () {
          document.querySelector(${JSON.stringify(`${BLOCK} [data-slot="report-figures"]`)}).style.width = "${NARROW_PX}px";
          return true;
        })()`);
        await until(
          `document.querySelector(${JSON.stringify(`${BLOCK} [data-slot="report-figure-red"] .tug-progress-row-label [data-truncated]`)}) !== null`,
        );
        const narrow = await read();
        const lost = await card.evalJS<string[]>(`(function () {
          const runs = Array.from(document.querySelectorAll(${JSON.stringify(RUN)}));
          const names = runs.map((run) => run.querySelector(".tug-progress-row-label .tug-middle-cut-run"));
          const counts = runs.flatMap((run) => Array.from(run.querySelectorAll(".tug-progress-row-words")));
          return [
            ...names.filter((el) => el.hasAttribute("data-truncated") || el.scrollWidth > el.clientWidth),
            ...counts.filter((el) => el.scrollWidth > el.clientWidth),
          ].map((el) => el.textContent);
        })()`);
        await shoot("narrow");
        note("at1058 narrow", JSON.stringify({ narrow, lost }));

        expect(headerType, "the header times the call").toHaveLength(1);
        expect(rowType, "the counts and times are set alike").toHaveLength(1);
        const [, , headerWeight, headerColor] = headerType[0]!.split(" | ");
        const [rowFace, rowSize, rowWeight, rowColor, rowFigures] = rowType[0]!.split(" | ");
        expect([rowWeight, rowColor], "in the header's weight and colour").toEqual([headerWeight, headerColor]);
        const [nameFace] = (await typeOf(`${RUN} .tug-progress-row-label`))[0]!.split(" | ");
        expect([rowFace, rowSize, rowFigures], "in the name's face, at a size of their own").toEqual([
          nameFace,
          "11px",
          "lining-nums",
        ]);
        const [, nameSize] = (await typeOf(`${BLOCK} [data-slot="report-figure-red"] .tug-progress-row-label`))[0]!.split(" | ");
        const [, failureSize] = (await typeOf(`${BLOCK} [data-slot="report-figure-red-preview"]`))[0]!.split(" | ");
        note("at1058 failure type", JSON.stringify({ nameSize, failureSize }));
        expect(parseFloat(failureSize!), "a failure's text is smaller than the row it explains").toBeLessThan(parseFloat(nameSize!));

        const tenRows = LANES.length * (ROW_PX + GAP_PX) + PADDING_PX;
        for (const [when, reading] of Object.entries({ running, opened, closed, ended, narrow })) {
          expect(reading.runs.map((run) => run.height), `every run is one row, ${when}`).toEqual(LANES.map(() => ROW_PX));
          expect(edges(reading.runs), `the counts end in line, ${when}`).toHaveLength(1);
          for (const run of reading.runs) expect(run.slack, `a count hugs its rule, ${when}`).toBeCloseTo(0, 0);
          expect(new Set(reading.runs.map((run) => run.timeWidth)).size, `every time is one width, ${when}`).toBe(1);
          expect(lengths(reading.runs), `every run's bar is one length, ${when}`).toHaveLength(1);
          for (const row of [...reading.runs, ...reading.results]) {
            if (row.barRight !== null) expect(row.barRight, `a bar runs to the table's edge, ${when}`).toBeCloseTo(reading.right, 0);
          }
        }
        expect(running.table, "ten rows, the space under each and the padding").toBeCloseTo(tenRows, 0);
        expect(live, "a lane in hand still pulses when a finished one is still").toBeGreaterThan(0);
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
        expect(lost, "no run's name and no count is cut in a narrow card").toEqual([]);

        // Its line, its one line of failure, and the space under both.
        expect(red, "a red is a line and its first lines").toBeGreaterThan(RED_PX + GAP_PX);
        expect(red).toBeLessThan(2 * ROW_PX);
        expect(ended.table, "ten rows, the red and the padding").toBeCloseTo(tenRows + red, 0);
      } finally {
        await app.close();
      }
    },
    TEST_TIMEOUT_MS,
  );
});
