/**
 * at1026-open-output-holds-its-height.test.ts — a block opened while its call
 * runs is as tall when the call has ended as it was before.
 *
 * What a running call prints is behind its block's fold on every engine. The
 * header counts the lines as they come, and pressing the chevron opens a box
 * of one height. When the call ends its result takes the stream's place
 * inside that box: the box is the same element, open, at the same height, and
 * a reader at its end is still at the end. An engine that streams nothing
 * opens the same box, which says so until the result comes.
 *
 * The drive: a Bash call that streams and one that does not, and an unknown
 * tool drawn by the default block. Each block's height is read once a frame
 * from before the result lands until after it has been drawn, so a block that
 * dipped and came back would be caught as well as one that ended short.
 * Folding the ended block and opening it again shows its output whole.
 *
 * A command that reports its progress keeps the same two things apart: its
 * figure over the box, its output in it, before and after the end. And Find
 * reaches into the box, whose match the transcript's own scroll cannot bring
 * into view.
 *
 * @covers tugdeck/src/components/tugways/blocks/block-chrome.tsx
 * @covers tugdeck/src/components/tugways/blocks/block-header.tsx
 * @covers tugdeck/src/components/tugways/blocks/collapse-context.tsx
 * @covers tugdeck/src/components/tugways/blocks/output-box.ts
 * @covers tugdeck/src/components/tugways/transcript-find-highlighter.ts
 * @covers tugdeck/src/components/tugways/blocks/tool-live-output.tsx
 * @covers tugdeck/src/components/tugways/blocks/tool-live-output.css
 * @covers tugdeck/src/components/tugways/cards/blocks/bash-tool-block.tsx
 * @covers tugdeck/src/components/tugways/cards/blocks/default-tool-block.tsx
 */

import { describe, expect, test } from "bun:test";

import { launchTugApp, type App, type BodyApp } from "./_harness";
import { sessionCardShape } from "./_harness/shapes";
import { awaitGestureReveal, markTrace, openFindBar, readReveal } from "./find-probes";

const SHOULD_RUN = process.env.TUGAPP_APP_TEST === "1";
const TEST_TIMEOUT_MS = 120_000;
const FEED_CODE_OUTPUT = 0x40;
const SID = "at1026-A";

const lines = (from: number, to: number): string =>
  Array.from({ length: to - from }, (_, i) => `GET /docs/page/${from + i} 200\n`).join("");

interface Reading {
  /** The block's own height, and its box's. */
  block: number;
  box: number | null;
  /** The box is the element it was when it was marked. */
  same: boolean;
  atEnd: boolean;
  summary: string;
  text: string;
}

function frame(app: App, decoded: Record<string, unknown>): Promise<unknown> {
  return app.driveSession("A", {
    op: "ingestFrame",
    feedId: FEED_CODE_OUTPUT,
    decoded: { tug_session_id: SID, ...decoded },
  });
}

const blockOf = (id: string): string => `[data-tool-use-id="${id}"].tool-block-chrome`;

function read(card: BodyApp, id: string): Promise<Reading> {
  return card.evalJS<Reading>(`(function () {
    const block = document.querySelector(${JSON.stringify(blockOf(id))});
    const box = block.querySelector('[data-slot="tool-block-body"]');
    const summary = block.querySelector('[data-slot="tool-call-header-summary"]');
    return {
      block: block.getBoundingClientRect().height,
      box: box === null ? null : box.getBoundingClientRect().height,
      same: box !== null && box.__at1026 === true,
      atEnd: box !== null && box.scrollHeight - box.scrollTop - box.clientHeight <= 4,
      summary: summary === null ? "" : summary.textContent,
      text: box === null ? "" : box.textContent,
    };
  })()`);
}

function headerSays(card: BodyApp, id: string, words: string): Promise<unknown> {
  const summary = `${blockOf(id)} [data-slot="tool-call-header-summary"]`;
  return card.waitForCondition<boolean>(
    `(function () { const s = document.querySelector(${JSON.stringify(summary)}); return s !== null && s.textContent === ${JSON.stringify(words)}; })()`,
    { timeoutMs: 10_000 },
  );
}

async function press(card: BodyApp, id: string, open: boolean): Promise<void> {
  await card.click(`${blockOf(id)} [data-slot="tool-call-header-disclosure"]`);
  await card.waitForCondition<boolean>(
    `(document.querySelector(${JSON.stringify(blockOf(id))}).getAttribute("data-block-collapsed") !== "true") === ${open}`,
    { timeoutMs: 10_000 },
  );
}

/** Mark the open box, and read the block's height every frame from here on. */
function watch(card: BodyApp, id: string): Promise<unknown> {
  return card.evalJS(`(function () {
    const block = document.querySelector(${JSON.stringify(blockOf(id))});
    block.querySelector('[data-slot="tool-block-body"]').__at1026 = true;
    const heights = (window.__at1026 = []);
    const tick = () => {
      if (window.__at1026 !== heights) return;
      heights.push(block.isConnected ? block.getBoundingClientRect().height : 0);
      requestAnimationFrame(tick);
    };
    tick();
    return true;
  })()`);
}

/** Stop the watch, and say the shortest the block was and how often it was read. */
function watched(card: BodyApp): Promise<{ least: number; reads: number }> {
  return card.evalJS(
    `(function () { const h = window.__at1026; window.__at1026 = null; return { least: Math.min(...h), reads: h.length }; })()`,
  );
}

describe.skipIf(!SHOULD_RUN)("AT1026: open output holds its height when its call ends", () => {
  test(
    "the result takes the stream's place in a box that neither closes nor shrinks",
    async () => {
      const app = await launchTugApp({ testName: "at1026-open-output" });
      try {
        await app.enableDeckTrace(true);
        await app.seedDeckState({ state: sessionCardShape({ width: 900, height: 900 }), focusCardId: "A" });
        await app.waitForCondition<boolean>(
          `(typeof window.__tug !== "undefined") && window.__tug.assertHostRootRegistered("A")`,
        );
        await app.bindSession("A", { tugSessionId: SID });
        await app.awaitEngineReady("A", { timeoutMs: 20_000 });
        const card = app.body("A");
        await app.driveSession("A", { op: "send", text: "crawl the docs" });
        await frame(app, { type: "prompt_anchor", promptUuid: `${SID}-u1` });

        let seq = 0;
        const start = async (tool: string): Promise<string> => {
          seq += 1;
          const id = `${SID}-tc${seq}`;
          await frame(app, {
            type: "tool_use",
            msg_id: `${SID}-m${seq}`,
            tool_use_id: id,
            tool_name: tool,
            input: { command: "bun crawl.ts docs" },
            seq,
          });
          await card.waitForCondition<boolean>(`!!document.querySelector(${JSON.stringify(blockOf(id))})`, {
            timeoutMs: 10_000,
          });
          return id;
        };
        const print = (id: string, delta: string) =>
          frame(app, { type: "tool_output_delta", tool_use_id: id, delta, ipc_version: 2 });
        const end = (id: string, output: string) =>
          frame(app, { type: "tool_result", tool_use_id: id, is_error: false, output });

        let boxHeight = 0;
        for (const tool of ["Bash", "Frobnicate"]) {
          // ── Folded: output changes a word in the header and no height ──
          const id = await start(tool);
          const quiet = await read(card, id);
          await print(id, lines(0, 5));
          await headerSays(card, id, "5 lines");
          await print(id, lines(5, 40));
          await headerSays(card, id, "40 lines");
          const folded = await read(card, id);
          expect(folded.box, `${tool}: a running call's output is behind the fold`).toBeNull();
          expect(folded.block, `${tool}: printing moved nothing`).toBe(quiet.block);

          // ── Open: one height, following the end ────────────────────────
          await press(card, id, true);
          const open = await read(card, id);
          expect(open.text).toContain("/docs/page/39 ");
          expect(open.atEnd, `${tool}: it opens at the newest line`).toBe(true);
          boxHeight = open.box!;
          await watch(card, id);
          await print(id, lines(40, 60));
          await headerSays(card, id, "60 lines");
          const running = await read(card, id);
          expect(running.box, `${tool}: more output does not grow the box`).toBe(boxHeight);
          expect(running.atEnd).toBe(true);

          // ── Ended: the same box ────────────────────────────────────────
          await end(id, lines(0, 61));
          await headerSays(card, id, "61 lines");
          const ended = await read(card, id);
          expect(ended.same, `${tool}: the open body was not unmounted`).toBe(true);
          expect(ended.box, `${tool}: the box kept its height`).toBe(boxHeight);
          expect(ended.text).toContain("/docs/page/60 ");
          expect(ended.atEnd, `${tool}: a reader at the end is still there`).toBe(true);
          const { least, reads } = await watched(card);
          expect(reads).toBeGreaterThan(2);
          expect(least, `${tool}: at no frame was the block shorter`).toBeGreaterThanOrEqual(open.block);
        }

        // ── Folded and opened again, the output of an ended call is whole ─
        const bash = `${SID}-tc1`;
        await press(card, bash, false);
        await press(card, bash, true);
        expect((await read(card, bash)).box!).toBeGreaterThan(boxHeight);
        await press(card, bash, false);

        // ── An engine that streams nothing opens the same box ────────────
        const silent = await start("Bash");
        await press(card, silent, true);
        const waiting = await read(card, silent);
        expect(waiting.text).toBe("No output yet");
        expect(waiting.box).toBe(boxHeight);
        expect(waiting.summary).toBe("");
        await watch(card, silent);
        await end(silent, "one line\n");
        await headerSays(card, silent, "1 line");
        const answered = await read(card, silent);
        expect(answered.same).toBe(true);
        expect(answered.box).toBe(boxHeight);
        expect(answered.text).toContain("one line");
        expect((await watched(card)).least).toBeGreaterThanOrEqual(waiting.block);

        // ── A command that reports: its figure, over the same box ────────
        const reporting = await start("Bash");
        const report = (text: string, done: number, extra: Record<string, unknown> = {}) =>
          frame(app, { type: "report", tool_use_id: reporting, label: "crawl", text, done, total: 60, unit: "page", ...extra });
        await report("page 1", 1);
        await print(reporting, `${lines(0, 4)}GET /docs/quartzmarker 200\n${lines(5, 60)}`);
        await press(card, reporting, true);
        const crawling = await read(card, reporting);
        expect(crawling.box).toBe(boxHeight);
        await watch(card, reporting);
        await report("page 60", 60, { finished: true });
        await end(reporting, `${lines(0, 4)}GET /docs/quartzmarker 200\n${lines(5, 61)}`);
        await headerSays(card, reporting, "61 lines");
        const crawled = await read(card, reporting);
        expect(crawled.same).toBe(true);
        expect(crawled.box).toBe(boxHeight);
        expect(crawled.atEnd).toBe(true);
        expect(crawled.text, "the box still holds the output").toContain("/docs/page/60 ");
        expect((await watched(card)).least).toBeGreaterThanOrEqual(crawling.block);

        // ── Find brings a line the box has scrolled away back into it ────
        await openFindBar(app);
        const mark = await markTrace(card);
        await app.nativeType("quartzmarker");
        const reveal = await awaitGestureReveal(card, mark, "quartzmarker");
        const match = await readReveal(app);
        expect(reveal?.outcome).toBe("landed");
        const box = await card.evalJS<{ top: number; bottom: number }>(`(function () {
          const r = document.querySelector(${JSON.stringify(blockOf(reporting))}).querySelector('[data-slot="tool-block-body"]').getBoundingClientRect();
          return { top: r.top, bottom: r.bottom };
        })()`);
        expect(match?.rectTop).toBeGreaterThanOrEqual(box.top);
        expect(match?.rectBottom).toBeLessThanOrEqual(box.bottom);
      } finally {
        await app.close();
      }
    },
    TEST_TIMEOUT_MS,
  );
});
