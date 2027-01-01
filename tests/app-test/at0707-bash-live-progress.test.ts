/**
 * at0707-bash-live-progress.test.ts — a running Bash block shows what its
 * command says it is doing, and the engine's own clock, and keeps what it
 * showed when the call ends.
 *
 * Two frames speak for a long command: the engine's `tool_progress`
 * heartbeat, which the header clock reads (so it is right from the first
 * heartbeat, and marked `live`), and `report` frames, which the command
 * posted about itself. Each run a call reports is one row between the header
 * and the body, readable while the block is collapsed, which is how a shell
 * block mounts. A second report that no call
 * claimed lands on the JOBS placard's card-level line.
 *
 * The row is mounted once. When the call returns, its colour and words
 * change where they stand, and nothing it showed is taken away: every block
 * here is read once a frame from its first report until after its result, and
 * at no frame is it shorter than the frame before. Only a press on a fold
 * makes one shorter.
 *
 * Five calls are driven. A count with no unit is a row like any other, and
 * stays when its call ends. A red batch of files, with a build's phases beside
 * it: a cell per file, the files in flight after its name, a row for each red,
 * the first with its failure under it and the next opened by a press, then the
 * verdict and what names the reds, and a press on the run opens every result.
 * The body of that block, opened, is
 * the command's own output. A plan that repeats an item draws a cell per copy,
 * each filled by the end, and a frame that arrives late with a lower `seq`
 * cannot take a landed cell back to running. And a run whose unit is a run of
 * its own keeps it beneath as one row, which a press opens. And lanes run in
 * phases beside a wait: the phase that fails is a row of its own under its lane
 * and above the next, saying `FAIL` with its failure under it, and the wait's
 * fill is cut where it asked.
 *
 * @covers tugdeck/src/components/tugways/cards/blocks/bash-tool-block.tsx
 * @covers tugdeck/src/components/tugways/cards/blocks/report-figures.tsx
 * @covers tugdeck/src/components/tugways/cards/blocks/report-run-row.tsx
 * @covers tugdeck/src/lib/report-model.ts
 * @covers tugdeck/src/lib/report-store.ts
 * @covers tugdeck/src/components/tugways/blocks/block-header.tsx
 * @covers tugdeck/src/components/tugways/blocks/block-chrome.tsx
 * @covers tugdeck/src/components/tugways/cards/session-card-telemetry-popovers.tsx
 * @covers tugdeck/src/components/tugways/cards/session-card-telemetry-renderers.tsx
 */

import { describe, expect, test } from "bun:test";
import { copyFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { launchTugApp, note, type App, type BodyApp } from "./_harness";
import { sessionCardShape } from "./_harness/shapes";

const SHOULD_RUN = process.env.TUGAPP_APP_TEST === "1";
const TEST_TIMEOUT_MS = 180_000;
const FEED_CODE_OUTPUT = 0x40;

const SID = "at0707-A";
const USE_ID = `${SID}-tc1`;
const BLOCK = `[data-slot="bash-tool-block"][data-tool-use-id="${USE_ID}"]`;
const LANES_ID = `${SID}-tc-lanes`;
const LANES_BLOCK = `[data-slot="bash-tool-block"][data-tool-use-id="${LANES_ID}"]`;
const RUN_ID = `${SID}-tc2`;
const RUN_BLOCK = `[data-slot="bash-tool-block"][data-tool-use-id="${RUN_ID}"]`;
const FIGURE = '[data-slot="report-figure"]';
/** What a run says after its name. */
const SAYS = '[data-slot="report-figure"] .tug-progress-row-description .tug-middle-cut-full';
/** What a row that opens is pressed on. */
const PRESS = ".tug-progress-row-line";
const CELL = ".tug-progress-row-cell";
const RED = '[data-slot="report-figure-red"]';
const ROW = '[data-slot="report-figure-row"]';
const ELAPSED = `${BLOCK} [data-slot="tool-call-header-elapsed"]`;
const JOBS_CELL = '[data-slot="status-cell"][data-priority="jobs"]';
const LIVE_RUN = '[data-slot="session-jobs-popover-live-run"]';
const UNATTACHED = '[data-slot="session-jobs-popover-unattached"]';
const REPEAT_ID = `${SID}-tc4`;
const REPEAT_BLOCK = `[data-slot="bash-tool-block"][data-tool-use-id="${REPEAT_ID}"]`;
const REPEAT_RUN = `${SID}-run-repeat`;
const NEST_ID = `${SID}-tc5`;
const NEST_BLOCK = `[data-slot="bash-tool-block"][data-tool-use-id="${NEST_ID}"]`;
const CHILD = `${NEST_BLOCK} [data-slot="report-figure-child"]`;

function frame(app: App, decoded: Record<string, unknown>): Promise<unknown> {
  return app.driveSession("A", {
    op: "ingestFrame",
    feedId: FEED_CODE_OUTPUT,
    decoded: { tug_session_id: SID, ...decoded },
  });
}

function count(card: BodyApp, selector: string): Promise<number> {
  return card.evalJS<number>(`document.querySelectorAll(${JSON.stringify(selector)}).length`);
}

function text(card: BodyApp, selector: string): Promise<string | null> {
  return card.evalJS<string | null>(
    `(function () { const el = document.querySelector(${JSON.stringify(selector)}); return el === null ? null : el.textContent; })()`,
  );
}

function attr(card: BodyApp, selector: string, name: string): Promise<string | null> {
  return card.evalJS<string | null>(
    `(document.querySelector(${JSON.stringify(selector)}) || { getAttribute: () => null }).getAttribute(${JSON.stringify(name)})`,
  );
}

function appears(card: BodyApp, selector: string): Promise<unknown> {
  return card.waitForCondition<boolean>(`!!document.querySelector(${JSON.stringify(selector)})`, { timeoutMs: 10_000 });
}

function says(card: BodyApp, selector: string, words: string): Promise<unknown> {
  return card.waitForCondition<boolean>(
    `(document.querySelector(${JSON.stringify(selector)}) || { textContent: "" }).textContent.includes(${JSON.stringify(words)})`,
    { timeoutMs: 10_000 },
  );
}

/** Keep a picture, for a person to look at. */
function keep(path: string, what: string): void {
  const kept = join(tmpdir(), `at0707-${what}.png`);
  copyFileSync(path, kept);
  note(`at0707 screenshot: ${kept}`);
}

/** Mark a block's figure, and read the block's height every frame from here on. */
function watch(card: BodyApp, block: string): Promise<unknown> {
  return card.evalJS(`(function () {
    const el = document.querySelector(${JSON.stringify(block)});
    el.querySelector(${JSON.stringify(FIGURE)}).__at0707 = true;
    const seen = (window.__at0707 = { reads: 0, lost: 0, last: 0 });
    const tick = () => {
      if (window.__at0707 !== seen) return;
      const h = el.getBoundingClientRect().height;
      seen.reads += 1;
      seen.lost = Math.max(seen.lost, seen.last - h);
      seen.last = h;
      requestAnimationFrame(tick);
    };
    tick();
    return true;
  })()`);
}

/** Two more frames, then stop: the most the block gave back at once, and whether its figure is the one marked. */
async function kept(card: BodyApp, block: string): Promise<void> {
  await card.evalJS("(window.__at0707.from = window.__at0707.reads, true)");
  await card.waitForCondition<boolean>("window.__at0707.reads > window.__at0707.from + 2", { timeoutMs: 5_000 });
  const read = await card.evalJS<{ lost: number; same: boolean }>(`(function () {
    const seen = window.__at0707;
    window.__at0707 = null;
    return { lost: seen.lost, same: document.querySelector(${JSON.stringify(`${block} ${FIGURE}`)}).__at0707 === true };
  })()`);
  expect(read.lost, "the block got shorter with nobody pressing anything").toBeLessThan(0.5);
  expect(read.same, "the figure was mounted once").toBe(true);
}

describe.skipIf(!SHOULD_RUN)("AT0707: live progress on a running Bash block", () => {
  test(
    "every run is a figure from its first report on, and its call's end takes nothing away",
    async () => {
      const app = await launchTugApp({ testName: "at0707-live-progress" });
      try {
        // `awaitEngineReady` reads the deck trace, which records nothing
        // until it is enabled.
        await app.enableDeckTrace(true);
        await app.seedDeckState({ state: sessionCardShape({ width: 900, height: 700 }), focusCardId: "A" });
        await app.waitForCondition<boolean>(
          `(typeof window.__tug !== "undefined") && window.__tug.assertHostRootRegistered("A")`,
        );
        await app.bindSession("A", { tugSessionId: SID });
        await app.awaitEngineReady("A", { timeoutMs: 20_000 });
        // The Session card is a body: its DOM lives in the card's own page,
        // so every read, wait and click below goes there.
        const card = app.body("A");

        await app.driveSession("A", { op: "send", text: "run the tests" });
        await frame(app, { type: "prompt_anchor", promptUuid: `${SID}-u1` });
        await frame(app, {
          type: "tool_use",
          msg_id: `${SID}-m1`,
          tool_use_id: USE_ID,
          tool_name: "Bash",
          input: { command: "just test" },
          seq: 1,
        });
        await frame(app, {
          type: "tool_progress",
          tool_use_id: USE_ID,
          tool_name: "Bash",
          elapsed_time_seconds: 125,
          parent_tool_use_id: null,
        });
        await frame(app, {
          type: "report",
          tool_use_id: USE_ID,
          label: "rust",
          text: "compiling tugcast",
          done: 3,
          total: 10,
        });

        const COUNT_FIGURE = `${BLOCK} ${FIGURE}`;
        await appears(card, COUNT_FIGURE);
        await watch(card, BLOCK);
        expect(
          await attr(card, BLOCK, "data-block-collapsed"),
          "a shell block mounts collapsed, and the figure reads anyway",
        ).toBe("true");
        expect(await text(card, COUNT_FIGURE)).toContain("3/10 items");
        expect(await text(card, `${BLOCK} ${SAYS}`)).toBe("compiling tugcast");

        // The engine's reading, not the local clock since the replayed
        // start: 125 s at the heartbeat, carried forward.
        const elapsed = (await text(card, ELAPSED)) ?? "";
        const m = /(\d+)m (\d+)s/.exec(elapsed);
        expect(m, `elapsed reads ${JSON.stringify(elapsed)}`).not.toBeNull();
        expect(Number(m![1]) * 60 + Number(m![2])).toBeGreaterThanOrEqual(125);
        expect(
          await card.evalJS<string | null>(
            `(document.querySelector(${JSON.stringify(ELAPSED)}) || { getAttribute: () => null }).getAttribute("data-engine")`,
          ),
        ).toBe("live");

        await frame(app, {
          type: "tool_result",
          tool_use_id: USE_ID,
          is_error: false,
          output: "ok",
        });
        await card.waitForCondition<boolean>(
          `(document.querySelector(${JSON.stringify(COUNT_FIGURE)}) || { getAttribute: () => null }).getAttribute("data-state") === "stopped"`,
          { timeoutMs: 10_000 },
        );
        expect(await text(card, `${BLOCK} ${SAYS}`), "it holds its last reading, and says how it ended").toBe(
          "Stopped at compiling tugcast",
        );
        await kept(card, BLOCK);

        // ── A run that names its unit: a row, then the verdict ──────────
        await frame(app, {
          type: "tool_use",
          msg_id: `${SID}-m2`,
          tool_use_id: RUN_ID,
          tool_name: "Bash",
          input: { command: "just app-test at0310 at0339 at0352 at0360" },
          seq: 2,
        });
        await frame(app, {
          type: "report",
          tool_use_id: RUN_ID,
          label: "app-test",
          text: "at0339 FAIL (1/2) 14s",
          done: 2,
          total: 4,
          failures: 1,
          unit: "file",
          jobs: 2,
          units: [
            { name: "at0310-file-view-open", status: "pass", index: 0, passed: 2, total: 2, secs: 5, median: 5 },
            { name: "at0339-composer-order-census", status: "fail", index: 1, passed: 1, total: 2, secs: 14,
              median: 9, title: "composer clears after send", message: "data-empty wait timed out" },
            { name: "at0352-pane-split-restore", status: "running", index: 2, started_at_ms: Date.now() - 5_000, median: 11 },
            { name: "at0360-session-identity-menu", status: "pending", index: 3, median: 7 },
          ],
        });
        const RUN = `${RUN_BLOCK} ${FIGURE}`;
        await appears(card, RUN);
        await watch(card, RUN_BLOCK);
        expect(await count(card, `${RUN} ${CELL}`), "a cell per file").toBe(4);
        expect(await count(card, `${RUN} ${CELL}[data-status="fail"]`)).toBe(1);
        const NOW = `${RUN_BLOCK} ${SAYS}`;
        const now = await text(card, NOW);
        expect(now, "the file in flight, and the time the recorded medians leave").toMatch(
          /^at0352-pane-split-restore · ~\d+s left$/,
        );
        const REDS = `${RUN_BLOCK} ${RED}`;
        const PREVIEW = `${RUN_BLOCK} [data-slot="report-figure-red-preview"]`;
        expect(await text(card, REDS)).toContain("at0339-composer-order-census");
        expect(await text(card, PREVIEW)).toContain("composer clears after send");
        // The build reported its phases under its own label on the same call:
        // they are the files' own run, first among its results, and the phase
        // still marked running has landed now the files run.
        await frame(app, {
          type: "report",
          tool_use_id: RUN_ID,
          label: "build-app",
          text: "sign",
          done: 1,
          total: 2,
          unit: "phase",
          units: [
            { name: "Xcode build", status: "pass", index: 0, secs: 48 },
            { name: "sign", status: "running", index: 1, started_at_ms: Date.now() - 30_000 },
          ],
        });
        // The time is an elapsed reading: with no new report it still moves,
        // because a running row reads the shared 1 Hz tick, and so does what
        // is left.
        const TIME = `${RUN} .tug-progress-row-time`;
        const time = await text(card, TIME);
        await card.waitForCondition<boolean>(
          `document.querySelector(${JSON.stringify(TIME)}).textContent !== ${JSON.stringify(time)} && document.querySelector(${JSON.stringify(NOW)}).textContent !== ${JSON.stringify(now)}`,
          { timeoutMs: 5_000 },
        );
        await frame(app, {
          type: "report",
          tool_use_id: RUN_ID,
          label: "app-test",
          text: "at0352 PASS 9s",
          done: 3,
          total: 4,
          failures: 1,
          unit: "file",
          jobs: 2,
          units: [
            { name: "at0310-file-view-open", status: "pass", index: 0, passed: 2, total: 2, secs: 5, median: 5 },
            { name: "at0339-composer-order-census", status: "fail", index: 1, passed: 1, total: 2, secs: 14,
              median: 9, title: "composer clears after send", message: "data-empty wait timed out" },
            { name: "at0352-pane-split-restore", status: "pass", index: 2, secs: 9, median: 11 },
            { name: "at0360-session-identity-menu", status: "pending", index: 3, median: 7 },
          ],
        });
        await says(card, `${RUN} .tug-progress-row-count`, "3/4 files · 1 failed");
        expect(await count(card, `${RUN_BLOCK} ${FIGURE}`), "the build and its files are one row").toBe(1);
        expect(await count(card, `${RUN} ${CELL}`), "still a cell per file").toBe(4);

        // A file the recipe stopped at its cap lands `stalled`, a red of its
        // own kind. The red that was first stays first with its failure under
        // it, and this one is a row beneath: swapping one for the other could
        // shorten the block.
        await frame(app, {
          type: "report",
          tool_use_id: RUN_ID,
          label: "app-test",
          text: "at0352 STALLED",
          done: 3,
          total: 4,
          failures: 2,
          unit: "file",
          jobs: 2,
          units: [
            { name: "at0310-file-view-open", status: "pass", index: 0, passed: 2, total: 2, secs: 5, median: 5 },
            { name: "at0339-composer-order-census", status: "fail", index: 1, passed: 1, total: 2, secs: 14,
              median: 9, title: "composer clears after send", message: "data-empty wait timed out" },
            { name: "at0352-pane-split-restore", status: "stalled", index: 2, secs: 120, median: 11 },
            { name: "at0360-session-identity-menu", status: "pending", index: 3, median: 7 },
          ],
        });
        const STALLED = `${REDS}[data-state="stalled"]`;
        await appears(card, STALLED);
        expect(await count(card, REDS), "a row for each red").toBe(2);
        expect(await count(card, PREVIEW), "one failure shown").toBe(1);
        expect(await text(card, REDS), "the first red is still the first").toContain("at0339-composer-order-census");
        expect(await count(card, `${RUN} ${CELL}[data-status="stalled"]`)).toBe(1);

        await frame(app, {
          type: "report",
          tool_use_id: RUN_ID,
          label: "app-test",
          text: "2 passed, 1 failed, 1 stalled",
          done: 4,
          total: 4,
          failures: 2,
          unit: "file",
          jobs: 2,
          units: [
            { name: "at0310-file-view-open", status: "pass", index: 0, passed: 2, total: 2, secs: 5, median: 5 },
            { name: "at0339-composer-order-census", status: "fail", index: 1, passed: 1, total: 2, secs: 14,
              median: 9, title: "composer clears after send", message: "data-empty wait timed out",
              history: "red in the last 7 recorded runs" },
            { name: "at0352-pane-split-restore", status: "stalled", index: 2, secs: 120, median: 11,
              message: "stopped at its 120s cap" },
            { name: "at0360-session-identity-menu", status: "pass", index: 3, passed: 3, total: 3, secs: 7, median: 7,
              history: "red in the last 2 recorded runs" },
          ],
        });
        await frame(app, {
          type: "tool_result",
          tool_use_id: RUN_ID,
          is_error: true,
          output: "Exit code 1\nVERDICT: FAIL  (2/4 files green)",
        });
        await card.waitForCondition<boolean>(
          `document.querySelector(${JSON.stringify(RUN)}).getAttribute("data-state") === "failed"`,
          { timeoutMs: 10_000 },
        );
        await kept(card, RUN_BLOCK);
        expect(await count(card, `${RUN} ${CELL}`), "the track the run ended on").toBe(4);
        expect(await count(card, `${RUN_BLOCK} [data-slot="tool-block-notice"]`), "the report, not the error band").toBe(0);
        // A red verdict names where the reds are, so nobody re-runs to see them.
        expect(await text(card, NOW)).toBe("1 recovered · → see the Failures section");
        expect(await text(card, PREVIEW)).toContain("composer clears after send");
        expect(await text(card, REDS)).toContain("red in the last 7 recorded runs");

        // A press on the run opens every result, the build's phases first. A green
        // file the record had red says it recovered, with its history.
        const height = `document.querySelector(${JSON.stringify(RUN_BLOCK)}).getBoundingClientRect().height`;
        const closed = await card.evalJS<number>(height);
        await card.click(`${RUN} ${PRESS}`);
        await appears(card, `${RUN_BLOCK} ${ROW}`);
        const names = await card.evalJS<string[]>(
          `Array.from(document.querySelectorAll(${JSON.stringify(`${RUN_BLOCK} ${ROW} .tug-progress-row-label .tug-middle-cut-full`)})).map((el) => el.textContent)`,
        );
        expect(names).toEqual([
          "Xcode build",
          "sign",
          "at0310-file-view-open",
          "at0339-composer-order-census",
          "at0352-pane-split-restore",
          "at0360-session-identity-menu",
        ]);
        expect(
          await count(card, `${RUN_BLOCK} ${ROW}[data-state="pass"]`),
          "the phase left running landed when the files began",
        ).toBe(4);
        // The list scrolls, so it clips at its left edge. That edge stands out
        // past a running dot's pulse, which reaches 1.75 times the dot's box,
        // and the dots stand one indent in from the run's own.
        const room = await card.evalJS<{ clip: number; dot: number; width: number; line: number }>(`(function () {
          const run = document.querySelector(${JSON.stringify(RUN)});
          const rows = document.querySelector(${JSON.stringify(`${RUN_BLOCK} [data-slot="report-figure-rows"]`)});
          const dot = rows.querySelector('.tug-progress-pulsing-dot').getBoundingClientRect();
          return {
            clip: rows.getBoundingClientRect().left,
            dot: dot.left,
            width: dot.width,
            line: run.querySelector('.tug-progress-pulsing-dot').getBoundingClientRect().left,
          };
        })()`);
        // Every word the report draws, folds open, is 13px or more, but the
        // counts and times, at 11px, and a literal, a file's name or what a
        // failure printed, at 12px, since the mono face reads larger.
        const small = await card.evalJS<string[]>(`(function () {
          const run = document.querySelector(${JSON.stringify(`${RUN_BLOCK} [data-slot="report-figures"]`)});
          return Array.from(run.querySelectorAll("*"))
            .filter((el) => Array.from(el.childNodes).some((n) => n.nodeType === 3 && n.textContent.trim() !== ""))
            .filter((el) => parseFloat(getComputedStyle(el).fontSize) < (el.closest('.tug-progress-row-count, .tug-progress-row-time') ? 11 : el.closest('[data-type-role="literal"]') ? 12 : 13))
            .map((el) => el.className + ": " + el.textContent);
        })()`);
        expect(small, "no small text in a report").toEqual([]);
        expect(room.dot - room.clip, "the pulse is not clipped").toBeGreaterThanOrEqual(room.width * 0.375);
        expect(room.dot - room.line, "the dots keep their column").toBeCloseTo(20, 0);
        const RECOVERED = `${RUN_BLOCK} ${ROW}[data-recovered]`;
        expect(await text(card, RECOVERED)).toContain("at0360-session-identity-menu");
        expect(await text(card, RECOVERED)).toContain("recovered");
        expect(await text(card, RECOVERED)).toContain("red in the last 2 recorded runs");
        await card.waitForCondition<boolean>(`${height} > ${closed} + 80`, { timeoutMs: 5_000 });
        // A press closes it again, which is what makes a block shorter.
        await card.click(`${RUN} ${PRESS}`);
        await card.waitForCondition<boolean>(`Math.abs(${height} - ${closed}) < 1`, { timeoutMs: 5_000 });

        expect(await text(card, STALLED), "a stalled file is a red with its own word").toContain("STALLED");
        const WHOLE = `${RUN_BLOCK} [data-slot="report-figure-red-full"]`;
        await card.click(`${STALLED} ${PRESS}`);
        await appears(card, WHOLE);
        expect(await text(card, WHOLE)).toContain("stopped at its 120s cap");

        // The block's own fold is the output, and the report stands over it.
        await card.click(`${RUN_BLOCK} [data-slot="tool-call-header-disclosure"]`);
        await says(card, `${RUN_BLOCK} [data-slot="tool-block-body"]`, "VERDICT: FAIL  (2/4 files green)");
        expect(await count(card, RUN)).toBe(1);

        // A plan that repeats an item: a cell per copy, every one filled by
        // the end, and a late frame cannot take a landed cell back.
        await frame(app, {
          type: "tool_use",
          msg_id: `${SID}-m4`,
          tool_use_id: REPEAT_ID,
          tool_name: "Bash",
          input: { command: "scripts/run-suites a a b" },
          seq: 4,
        });
        const NAMES = ["a", "a #2", "b"];
        const repeat = (seq: number, statuses: string[], extra: Record<string, unknown> = {}) =>
          frame(app, {
            type: "report",
            tool_use_id: REPEAT_ID,
            run_id: REPEAT_RUN,
            seq,
            label: "suites",
            text: `${statuses.filter((s) => s === "pass").length} landed`,
            done: statuses.filter((s) => s === "pass").length,
            total: 3,
            unit: "file",
            units: NAMES.map((name, index) => ({ name, status: statuses[index], index })),
            ...extra,
          });
        await repeat(1, ["pending", "pending", "pending"]);
        await repeat(2, ["running", "pending", "pending"]);
        await repeat(3, ["pass", "pending", "pending"]);
        const REPEAT = `${REPEAT_BLOCK} ${FIGURE}`;
        const FIRST_CELL = `${REPEAT} ${CELL}`;
        await card.waitForCondition<boolean>(
          `(document.querySelector(${JSON.stringify(FIRST_CELL)}) || { getAttribute: () => null }).getAttribute("data-status") === "pass"`,
          { timeoutMs: 10_000 },
        );
        await watch(card, REPEAT_BLOCK);
        // The stale frame, then a fresh one behind it so the page has
        // certainly applied (or dropped) the stale one before the read.
        await repeat(2, ["running", "pending", "pending"]);
        await repeat(4, ["pass", "running", "pending"]);
        await says(card, `${REPEAT_BLOCK} ${SAYS}`, "a #2");
        expect(
          await card.evalJS<string | null>(
            `document.querySelector(${JSON.stringify(FIRST_CELL)}).getAttribute("data-status")`,
          ),
          "a frame older than the one held cannot un-land a cell",
        ).toBe("pass");
        await repeat(5, ["pass", "pass", "pending"]);
        await repeat(6, ["pass", "pass", "running"]);
        await repeat(7, ["pass", "pass", "pass"], { finished: true });
        await frame(app, { type: "tool_result", tool_use_id: REPEAT_ID, is_error: false, output: "3 passed" });
        await card.waitForCondition<boolean>(
          `document.querySelector(${JSON.stringify(REPEAT)}).getAttribute("data-state") === "passed"`,
          { timeoutMs: 10_000 },
        );
        await kept(card, REPEAT_BLOCK);
        expect(await count(card, FIRST_CELL), "a cell per copy, the repeat included").toBe(3);
        expect(await count(card, `${FIRST_CELL}[data-status="pass"]`), "every cell filled").toBe(3);
        expect(await text(card, `${REPEAT} .tug-progress-row-count`)).toBe("3 files");

        // ── A run under another's unit: one row, which opens ─────────────
        await frame(app, {
          type: "tool_use",
          msg_id: `${SID}-m5`,
          tool_use_id: NEST_ID,
          tool_name: "Bash",
          input: { command: "scripts/verify" },
          seq: 5,
        });
        const verify = (seq: number, deck: string, extra: Record<string, unknown> = {}) =>
          frame(app, {
            type: "report",
            tool_use_id: NEST_ID,
            run_id: `${SID}-verify`,
            seq,
            label: "verify",
            text: "checking",
            done: deck === "running" ? 0 : 1,
            total: 1,
            unit: "surface",
            nests: true,
            units: [{ name: "deck", status: deck, index: 0 }],
            ...extra,
          });
        const inner = (done: number, statuses: string[], extra: Record<string, unknown> = {}) =>
          frame(app, {
            type: "report",
            tool_use_id: NEST_ID,
            run_id: `${SID}-inner`,
            seq: done + 1,
            label: "types",
            text: "checking",
            done,
            total: 2,
            unit: "check",
            units: ["tsc", "lint"].map((name, index) => ({ name, status: statuses[index], index })),
            under: { run_id: `${SID}-verify`, slot: 0 },
            ...extra,
          });
        await verify(1, "running");
        await inner(0, ["running", "pending"]);
        await appears(card, CHILD);
        await watch(card, NEST_BLOCK);
        await inner(1, ["pass", "running"]);
        await inner(2, ["pass", "pass"], { finished: true });
        await verify(2, "pass", { finished: true });
        await frame(app, { type: "tool_result", tool_use_id: NEST_ID, is_error: false, output: "ok" });
        await card.waitForCondition<boolean>(
          `(document.querySelector(${JSON.stringify(CHILD)}) || { getAttribute: () => null }).getAttribute("data-state") === "passed"`,
          { timeoutMs: 10_000 },
        );
        await kept(card, NEST_BLOCK);
        expect(await text(card, CHILD), "its row stays under its parent once it has landed").toMatch(
          /^deck · types2 checks\d+s$/,
        );
        await card.click(`${CHILD} ${PRESS}`);
        await appears(card, `${NEST_BLOCK} ${ROW}`);
        expect(await count(card, `${NEST_BLOCK} ${ROW}`)).toBe(2);

        keep((await card.screenshot()).path, "reports");

        // ── Lanes in phases, one of which fails, beside a wait ───────────
        await frame(app, {
          type: "tool_use",
          msg_id: `${SID}-m6`,
          tool_use_id: LANES_ID,
          tool_name: "Bash",
          input: { command: "just lanes" },
          seq: 6,
        });
        const lane = (label: string, seq: number, statuses: string[]) =>
          frame(app, {
            type: "report",
            tool_use_id: LANES_ID,
            run_id: `${SID}-lane-${label}`,
            seq,
            shape: "stages",
            label,
            text: "",
            done: statuses.filter((s) => s === "pass" || s === "fail").length,
            total: 3,
            unit: "phase",
            units: ["fetch", "clippy", "build"].map((name, index) => ({
              name,
              index,
              status: statuses[index],
              ...(statuses[index] === "fail" ? { title: "unused variable: `held`" } : {}),
            })),
          });
        const LANE = `${LANES_BLOCK} ${FIGURE}`;
        const LANE_RED = `${LANES_BLOCK} ${RED}`;
        await lane("rust", 1, ["pass", "running", "pending"]);
        await lane("swift", 1, ["running", "pending", "pending"]);
        await frame(app, {
          type: "report",
          tool_use_id: LANES_ID,
          run_id: `${SID}-lane-wait`,
          seq: 1,
          shape: "wait",
          label: "server",
          text: "not yet",
          done: 4,
          unit: "probe",
          limit_ms: 60_000,
          wait: { elapsed_ms: 30_000, said: "not yet · exit 7" },
        });
        await card.waitForCondition<boolean>(`document.querySelectorAll(${JSON.stringify(LANE)}).length === 3`, { timeoutMs: 10_000 });
        await watch(card, LANES_BLOCK);
        expect(await text(card, `${LANES_BLOCK} ${SAYS}`), "a lane says its phase in hand after its name").toBe("clippy");
        await lane("rust", 2, ["pass", "fail", "running"]);
        await appears(card, LANE_RED);
        const drawn = await card.evalJS<Record<string, unknown>>(`(function () {
          const block = document.querySelector(${JSON.stringify(LANES_BLOCK)});
          const red = block.querySelector(${JSON.stringify(RED)});
          const left = (el) => el.getBoundingClientRect().left;
          const names = Array.from(block.querySelectorAll(".tug-progress-row-label .tug-middle-cut-full"));
          const wait = block.querySelector('[data-kind="wait"]');
          const lines = block.querySelector('[data-slot="report-figure-red-preview"]');
          return {
            order: names.map((el) => el.textContent),
            indent: Math.round(left(names[1]) - left(names[0])),
            under: Math.round(left(lines.firstElementChild) - left(names[1])),
            says: red.querySelector(".tug-progress-row-count").textContent,
            bar: red.querySelector(".tug-progress-row-track, .tug-progress-row-wall") !== null,
            mono: getComputedStyle(names[1]).fontFamily.includes("Mono"),
            tries: Array.from(wait.querySelectorAll(".tug-progress-row-try")).map((el) => Math.round((left(el) - left(wait)) / wait.getBoundingClientRect().width * 100)),
          };
        })()`);
        keep((await card.screenshot()).path, "lanes");
        expect(drawn).toEqual({
          order: ["rust", "clippy", "swift", "server"],
          indent: 20,
          under: 0,
          says: "FAIL",
          bar: false,
          mono: true,
          tries: [0, 17, 33, 50],
        });
        await lane("rust", 3, ["pass", "fail", "pass"]);
        await lane("swift", 2, ["pass", "pass", "pass"]);
        await frame(app, { type: "tool_result", tool_use_id: LANES_ID, is_error: true, output: "Exit code 1" });
        await card.waitForCondition<boolean>(
          `document.querySelector(${JSON.stringify(LANE)}).getAttribute("data-state") === "failed"`,
          { timeoutMs: 10_000 },
        );
        await kept(card, LANES_BLOCK);

        // A report no call claimed: the card's line figure, on the JOBS placard.
        await frame(app, {
          type: "report",
          tool_use_id: null,
          label: "app-test",
          text: "at0603 PASS",
          done: 7,
          total: 20,
          unattached: "no open run",
        });
        await card.evalJS<boolean>(
          `(function () { const c = document.querySelector(${JSON.stringify(JOBS_CELL)}); if (c === null) return false; c.click(); return true; })()`,
        );
        await card.waitForCondition<boolean>(
          `!!document.querySelector(${JSON.stringify(LIVE_RUN)})`,
          { timeoutMs: 10_000 },
        );
        expect(await text(card, `${LIVE_RUN} [data-slot="session-jobs-popover-live-run-line"]`)).toBe(
          "app-test7/20 items",
        );
        expect(await text(card, UNATTACHED), "a card-level report says it missed its block").toBe("unattached");
        expect(
          await card.evalJS<boolean>(
            `getComputedStyle(document.querySelector(${JSON.stringify(`${LIVE_RUN} .tug-progress-row-label`)})).fontFamily === getComputedStyle(document.querySelector(${JSON.stringify(`${LANE} .tug-progress-row-label`)})).fontFamily`,
          ),
          "in the transcript's face",
        ).toBe(true);
        expect(
          await card.evalJS<string | null>(`document.querySelector(${JSON.stringify(UNATTACHED)}).getAttribute("title")`),
          "on a test build the tag says why",
        ).toBe("no open run");
        // The placard draws over the card, so only the window's own picture has it.
        await Bun.sleep(400);
        keep((await app.captureWindow()).path, "placard");
      } finally {
        await app.close();
      }
    },
    TEST_TIMEOUT_MS,
  );
});

