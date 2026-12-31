/**
 * at1028-a-turn-never-shrinks.test.ts — through one whole turn, no block gets
 * shorter unless somebody presses something ([L44]), its strip of pictures included.
 *
 * One turn makes seven calls. Five are each of a kind that shows something while it
 * runs: a command that streams its output, folded, and another whose box is
 * opened while it prints; a command that reports files and has a red among
 * them; one that reports a count with no unit; and one whose item is a run of
 * its own. A recorder reads the height of every block of the card at each
 * change to the page and each frame, from before the first call until after
 * the turn is over, so a block that dipped and came back is caught as well as
 * one that ended short.
 *
 * The other two name pictures, the first before the five and the second after
 * them, which draws the first's file again beside a new one. The strip they
 * fill is watched as the blocks are, and must stay one element, and a thumbnail
 * that has shown its picture must never be without one.
 *
 * Then the presses, which are what may make a block shorter: the open output
 * is folded, and a report's results are opened and folded. The same recorder
 * sees both, which is what says it would have seen a loss before them.
 *
 * @covers tugdeck/src/components/tugways/blocks/block-chrome.tsx
 * @covers tugdeck/src/components/tugways/cards/blocks/bash-tool-block.tsx
 * @covers tugdeck/src/components/tugways/cards/blocks/report-figures.tsx
 * @covers tugdeck/src/components/tugways/cards/blocks/report-run-row.tsx
 * @covers tugdeck/src/components/tugways/tug-progress-table.tsx
 * @covers tugdeck/src/components/tugways/cards/transcript-turn-strip.tsx
 * @covers tugdeck/src/components/tugways/cards/transcript-turn-strip.css
 */

import { describe, expect, test } from "bun:test";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";

import { launchTugApp, note, type App } from "./_harness";
import { sessionCardShape } from "./_harness/shapes";

const SHOULD_RUN = process.env.TUGAPP_APP_TEST === "1";
const TEST_TIMEOUT_MS = 120_000;
const FEED_CODE_OUTPUT = 0x40;
const SID = "at1028-A";
const PNG_FIXTURE = path.join(import.meta.dir, "..", "..", "resources", "AppIcon-1024b.png");
const STRIP = '[data-slot="transcript-turn-strip"]';

const blockOf = (id: string): string => `[data-tool-use-id="${id}"].tool-block-chrome`;
/** A run's row, which is the press that opens its results. */
const RESULTS = '[data-slot="report-figure"] .tug-progress-row-line';

const lines = (from: number, to: number): string =>
  Array.from({ length: to - from }, (_, i) => `GET /docs/page/${from + i} 200\n`).join("");

/** What the recorder kept of one block. */
interface Track {
  first: number;
  last: number;
  reads: number;
  /** Every time it was shorter than the reading before. */
  shrank: string[];
}

describe.skipIf(!SHOULD_RUN)("AT1028: a turn never makes a block shorter", () => {
  test(
    "streamed output, reports with and without a unit, and a nested run, to the end of the turn",
    async () => {
      const dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "at1028-")));
      const pictures = ["first.png", "second.png"].map((name) => path.join(dir, name));
      for (const picture of pictures) fs.copyFileSync(PNG_FIXTURE, picture);
      const app: App = await launchTugApp({ testName: "at1028-a-turn-never-shrinks" });
      try {
        await app.enableDeckTrace(true);
        await app.seedDeckState({ state: sessionCardShape({ width: 760, height: 900 }), focusCardId: "A" });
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
        const says = (id: string, words: string): Promise<unknown> =>
          until(
            `(document.querySelector(${JSON.stringify(blockOf(id))}) || { textContent: "" }).textContent.includes(${JSON.stringify(words)})`,
          );
        const height = (id: string): Promise<number> =>
          card.evalJS<number>(`document.querySelector(${JSON.stringify(blockOf(id))}).getBoundingClientRect().height`);

        let seq = 0;
        const start = async (id: string, command: string): Promise<void> => {
          seq += 1;
          await frame({ type: "tool_use", msg_id: "m1", tool_use_id: id, tool_name: "Bash", input: { command }, seq });
          await until(`document.querySelector(${JSON.stringify(blockOf(id))}) !== null`);
        };
        const print = (id: string, delta: string): Promise<unknown> =>
          frame({ type: "tool_output_delta", tool_use_id: id, delta, ipc_version: 2 });
        const report = (id: string, rest: Record<string, unknown>): Promise<unknown> =>
          frame({ type: "report", tool_use_id: id, ...rest });
        const end = (id: string, output: string, failed = false): Promise<unknown> =>
          frame({ type: "tool_result", tool_use_id: id, is_error: failed, output });

        await app.driveSession("A", { op: "send", text: "check everything" });
        await frame({ type: "prompt_anchor", promptUuid: `${SID}-u1` });
        await card.evalJS(`(function () {
          const tracks = {};
          let strip = null;
          const drawn = new Set();
          const read = () => {
            const pictures = document.querySelector(${JSON.stringify(STRIP)});
            if (pictures !== null || strip !== null) {
              const h = pictures === null ? 0 : pictures.getBoundingClientRect().height;
              const t = (tracks.strip ||= { first: h, last: h, reads: 0, shrank: [] });
              t.reads += 1;
              if (h < t.last - 0.5) t.shrank.push(t.last + " → " + h);
              if (strip !== null && pictures !== strip) t.shrank.push("another element");
              for (const tile of pictures === null ? [] : pictures.querySelectorAll('[data-slot="file-preview-thumbnail"]')) {
                if (tile.querySelector("img") !== null) drawn.add(tile);
                else if (drawn.has(tile)) t.shrank.push("a picture gone");
              }
              t.last = h;
              strip = pictures;
            }
            for (const el of document.querySelectorAll(".tool-block-chrome[data-tool-use-id]")) {
              const id = el.getAttribute("data-tool-use-id");
              const h = Math.round(el.getBoundingClientRect().height * 100) / 100;
              const t = (tracks[id] ||= { first: h, last: h, reads: 0, shrank: [] });
              t.reads += 1;
              if (h < t.last - 0.5) t.shrank.push(t.last + " → " + h);
              t.last = h;
            }
          };
          const seen = new MutationObserver(read);
          seen.observe(document.body, { subtree: true, childList: true, attributes: true, characterData: true });
          let on = true;
          const tick = () => { if (on) { read(); requestAnimationFrame(tick); } };
          tick();
          window.__at1028 = { tracks, stop: () => { on = false; seen.disconnect(); } };
          return true;
        })()`);

        // ── Pictures: the strip opens under the first call ─────────────────
        const thumbs = (count: number): Promise<unknown> =>
          until(`document.querySelectorAll(${JSON.stringify(`${STRIP} [data-slot="file-preview-thumbnail"]`)}).length === ${count}`);
        await start("drew", "./draw first");
        await end("drew", `wrote ${pictures[0]}\n`);
        await thumbs(1);
        await until(`document.querySelector(${JSON.stringify(`${STRIP} img`)}) !== null`);

        // ── Output that streams: folded, then in a box opened mid-run ──────
        await start("folded", "bun crawl.ts docs");
        await print("folded", lines(0, 30));
        await says("folded", "30 lines");
        await end("folded", lines(0, 31));
        await says("folded", "31 lines");

        await start("opened", "bun crawl.ts blog");
        await print("opened", lines(0, 30));
        await says("opened", "30 lines");
        await card.click(`${blockOf("opened")} [data-slot="tool-call-header-disclosure"]`);
        await says("opened", "/docs/page/29 ");
        await print("opened", lines(30, 45));
        await says("opened", "45 lines");
        await end("opened", "done\n");
        await says("opened", "1 line");

        // ── A report that names its unit, with a red ───────────────────────
        await start("files", "scripts/check-all");
        const files = (statuses: string[], rest: Record<string, unknown> = {}): Promise<unknown> =>
          report("files", {
            label: "checks",
            text: "checking",
            done: statuses.filter((s) => s === "pass" || s === "fail").length,
            total: statuses.length,
            failures: statuses.filter((s) => s === "fail").length,
            unit: "file",
            units: statuses.map((status, index) => ({
              name: `check-${index}`,
              index,
              status,
              ...(status === "fail" ? { title: "it settles", message: "timed out" } : {}),
            })),
            ...rest,
          });
        await files(["running", "running", "pending"]);
        await says("files", "0 of 3 files");
        await files(["pass", "fail", "running"]);
        await says("files", "it settles");
        await files(["pass", "fail", "pass"], { finished: true });
        await end("files", "Exit code 1\n1 failed", true);
        await says("files", "1 of 3 files failed");

        // ── One that names none ────────────────────────────────────────────
        await start("bare", "scripts/crawl");
        await report("bare", { label: "crawl", text: "page 3", done: 3, total: 9 });
        await says("bare", "3 of 9");
        await report("bare", { label: "crawl", text: "page 8", done: 8, total: 9 });
        await says("bare", "8 of 9");
        await end("bare", "ok");
        await says("bare", "Stopped at page 8");

        // ── A run under another's item ─────────────────────────────────────
        await start("nested", "scripts/verify");
        const outer = (status: string, rest: Record<string, unknown> = {}): Promise<unknown> =>
          report("nested", {
            run_id: "verify",
            label: "verify",
            text: "checking",
            done: status === "running" ? 0 : 1,
            total: 1,
            unit: "surface",
            nests: true,
            units: [{ name: "deck", status, index: 0 }],
            ...rest,
          });
        const inner = (done: number, rest: Record<string, unknown> = {}): Promise<unknown> =>
          report("nested", {
            run_id: "types",
            label: "types",
            text: "checking",
            done,
            total: 2,
            unit: "check",
            units: ["tsc", "lint"].map((name, index) => ({ name, index, status: index < done ? "pass" : "running" })),
            under: { run_id: "verify", slot: 0 },
            ...rest,
          });
        await outer("running");
        await inner(0);
        await says("nested", "types");
        await inner(2, { finished: true });
        await outer("pass", { finished: true });
        await end("nested", "ok");
        await until(
          `(document.querySelector(${JSON.stringify(`${blockOf("nested")} [data-slot="report-figure-child"]`)}) || { getAttribute: () => null }).getAttribute("data-state") === "passed"`,
        );

        // ── The first picture drawn again, and a second beside it ──────────
        await start("redrew", "./draw both");
        await end("redrew", pictures.map((picture) => `wrote ${picture}\n`).join(""));
        await thumbs(2);

        // ── The turn ends ──────────────────────────────────────────────────
        await frame({ type: "turn_complete", seq: 0, msg_id: "m1", result: "success" });
        await until(`document.querySelector('[data-slot="session-z1b-end-state"]') !== null`);
        await card.evalJS("(window.__at1028.settled = performance.now(), true)");
        await until("performance.now() > window.__at1028.settled + 300");
        const recorded = (): Promise<Record<string, Track>> =>
          card.evalJS<Record<string, Track>>("window.__at1028.tracks");
        const tracks = await recorded();
        note("at1028 heights", JSON.stringify(tracks));
        expect(Object.keys(tracks).sort()).toEqual(["bare", "drew", "files", "folded", "nested", "opened", "redrew", "strip"]);
        expect(
          Object.entries(tracks).flatMap(([id, t]) => t.shrank.map((by) => `${id}: ${by}`)),
          "a block got shorter with nobody pressing anything",
        ).toEqual([]);
        for (const [id, t] of Object.entries(tracks)) expect(t.reads, `${id} was watched`).toBeGreaterThan(5);

        // ── A press still shortens one ─────────────────────────────────────
        const open = await height("opened");
        await card.click(`${blockOf("opened")} [data-slot="tool-call-header-disclosure"]`);
        await until(
          `document.querySelector(${JSON.stringify(blockOf("opened"))}).getBoundingClientRect().height < ${open} - 50`,
        );
        const closed = await height("files");
        const results = `${blockOf("files")} ${RESULTS}`;
        const filesHeight = `document.querySelector(${JSON.stringify(blockOf("files"))}).getBoundingClientRect().height`;
        await card.click(results);
        await until(`${filesHeight} > ${closed} + 20`);
        await card.click(results);
        await until(`Math.abs(${filesHeight} - ${closed}) < 1`);
        const pressed = await recorded();
        await card.evalJS("(window.__at1028.stop(), true)");
        expect(pressed.opened!.shrank.length, "the recorder saw the output fold").toBeGreaterThan(0);
        expect(pressed.files!.shrank.length, "and the results").toBeGreaterThan(0);
      } finally {
        await app.close();
        fs.rmSync(dir, { recursive: true, force: true });
      }
    },
    TEST_TIMEOUT_MS,
  );
});
