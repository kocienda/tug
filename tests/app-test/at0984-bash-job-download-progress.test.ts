/**
 * at0984-bash-job-download-progress.test.ts — a background Bash job that
 * downloads draws its progress on its block, and can be stopped from it.
 *
 * tugcast follows a background job's output, reads the newest progress line
 * there — tqdm's, curl's — and sends it as a `job_progress` frame for the call
 * that started the job. The block draws it as a row, the file's name, the rate
 * and the time left after it, how much of how much and the time, with a bar
 * filled to the fraction behind them. When the job ends the row stays, as tall
 * as it was, at its last reading, and says after its name how it ended. The
 * header carries a Stop button for
 * exactly as long as the job runs, reading or no reading; the harness has no
 * seam onto outbound CODE_INPUT, so the press itself is
 * `bash-stop-job.test.tsx`'s.
 *
 * The drive: a `run_in_background` Bash launch, its `task_started`, the
 * launch's `tool_result` naming the output file, `turn_complete`, two
 * readings, the terminal `task_updated`, and the reading that follows the
 * job's end on the wire. Asserted: the row's words and fill at each, that
 * the element drawn first is the one left at the end, and that the block is no
 * shorter for the job having ended.
 *
 * @covers tugdeck/src/components/tugways/cards/blocks/bash-tool-block.tsx
 * @covers tugdeck/src/components/tugways/cards/blocks/report-figures.tsx
 * @covers tugdeck/src/components/tugways/blocks/report-context.tsx
 * @covers tugdeck/src/lib/report-model.ts
 * @covers tugdeck/src/lib/job-progress-model.ts
 * @covers tugdeck/src/lib/report-store.ts
 * @covers tugdeck/src/lib/code-session-store/session-engine.ts
 */

import { describe, expect, test } from "bun:test";

import { launchTugApp, type App, type BodyApp } from "./_harness";
import { sessionCardShape } from "./_harness/shapes";

const SHOULD_RUN = process.env.TUGAPP_APP_TEST === "1";
const TEST_TIMEOUT_MS = 180_000;
const FEED_CODE_OUTPUT = 0x40;

const SID = "at0984-A";
const USE_ID = `${SID}-tc1`;
const TASK_ID = "bjp4w2k9x";
const BLOCK = `[data-slot="bash-tool-block"][data-tool-use-id="${USE_ID}"]`;
const FIGURE = `${BLOCK} [data-slot="report-figure"]`;
const PART = (name: string): string => `${FIGURE} .tug-progress-row-${name}`;
/** What the row says after its name. */
const SAYS = `${BLOCK} .tug-progress-row-description .tug-middle-cut-full`;
const STOP = `${BLOCK} [data-slot="bash-stop-job"]`;
const FILL = PART("fill");

/** The launch's answer, as the harness words a call started in the background. */
const LAUNCH_RESULT =
  `Command running in background with ID: ${TASK_ID}. Output is being written to:` +
  ` /private/tmp/claude-501/-private-tmp/at0984/tasks/${TASK_ID}.output`;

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
    `(function () { const el = document.querySelector(${JSON.stringify(selector)}); return el === null ? null : el.getAttribute(${JSON.stringify(name)}); })()`,
  );
}

function says(card: BodyApp, selector: string, words: string): Promise<unknown> {
  return card.waitForCondition<boolean>(
    `(document.querySelector(${JSON.stringify(selector)}) || {}).textContent === ${JSON.stringify(words)}`,
    { timeoutMs: 10_000 },
  );
}

/** The width the track's fill is set to, to the whole percent. */
function fill(card: BodyApp): Promise<string> {
  return card.evalJS<string>(
    `Math.round(parseFloat(document.querySelector(${JSON.stringify(FILL)}).style.width)) + "%"`,
  );
}

function height(card: BodyApp): Promise<number> {
  return card.evalJS<number>(`document.querySelector(${JSON.stringify(BLOCK)}).getBoundingClientRect().height`);
}

/** A tqdm reading of the VAE download, `percent` of the way. */
function reading(app: App, percent: number): Promise<unknown> {
  const total = 1.02e9;
  return frame(app, {
    type: "job_progress",
    tool_use_id: USE_ID,
    task_id: TASK_ID,
    reading: {
      format: "tqdm",
      name: "flito_vae.safetensors",
      percent,
      done: (total * percent) / 100,
      total,
      unit: "B",
      rate: 200e6,
      leftSecs: 3,
    },
  });
}

describe.skipIf(!SHOULD_RUN)("AT0984: a background job's download draws on its block", () => {
  test(
    "the figure draws each reading, and stays when the job has ended",
    async () => {
      const app = await launchTugApp({ testName: "at0984-job-download-progress" });
      try {
        await app.enableDeckTrace(true);
        await app.seedDeckState({ state: sessionCardShape({ width: 900, height: 700 }), focusCardId: "A" });
        await app.waitForCondition<boolean>(
          `(typeof window.__tug !== "undefined") && window.__tug.assertHostRootRegistered("A")`,
        );
        await app.bindSession("A", { tugSessionId: SID });
        await app.awaitEngineReady("A", { timeoutMs: 20_000 });
        const card = app.body("A");

        // ── The launch ───────────────────────────────────────────────────
        await app.driveSession("A", { op: "send", text: "start the server" });
        await frame(app, { type: "prompt_anchor", promptUuid: `${SID}-u1` });
        await frame(app, {
          type: "tool_use",
          msg_id: `${SID}-m1`,
          tool_use_id: USE_ID,
          tool_name: "Bash",
          input: {
            command: "python serve.py > /tmp/flito-server.log 2>&1",
            description: "Start the FLiTo server",
            run_in_background: true,
          },
          seq: 1,
        });
        await frame(app, {
          type: "task_started",
          session_id: "claude-sess",
          task_id: TASK_ID,
          tool_use_id: USE_ID,
          description: "Start the FLiTo server",
          task_type: "local_bash",
        });
        await frame(app, { type: "tool_result", tool_use_id: USE_ID, is_error: false, output: LAUNCH_RESULT });
        await frame(app, { type: "turn_complete", msg_id: `${SID}-m1`, result: "success", seq: 2 });
        expect(await count(card, FIGURE), "no figure before a reading").toBe(0);
        await card.waitForCondition<boolean>(`!!document.querySelector(${JSON.stringify(STOP)})`, {
          timeoutMs: 10_000,
        });

        // ── The download, as its output says it is going ─────────────────
        await reading(app, 40);
        await says(card, PART("count"), "408 MB/1.0 GB");
        expect(await text(card, PART("label"))).toBe("flito_vae.safetensors");
        expect(await text(card, SAYS)).toBe("200 MB/s · ~3s left");
        expect(await text(card, PART("time"))).toMatch(/^\d+s$/);
        expect(await fill(card)).toBe("40%");
        await card.evalJS<boolean>(
          `(function () { document.querySelector(${JSON.stringify(FIGURE)}).__first = true; return true; })()`,
        );

        await reading(app, 80);
        await says(card, PART("count"), "816 MB/1.0 GB");
        expect(await fill(card)).toBe("80%");
        const running = await height(card);

        // ── The job ends, and its figure stays ───────────────────────────
        await frame(app, {
          type: "task_updated",
          session_id: "claude-sess",
          task_id: TASK_ID,
          status: "completed",
          end_time: Date.now(),
        });
        await says(card, SAYS, "The job ended at this reading");
        expect(await text(card, PART("count")), "at its last reading").toBe("816 MB/1.0 GB");
        expect(await count(card, STOP), "nothing left to stop").toBe(0);

        // tugcast reads the output once more when the job has gone.
        await reading(app, 100);
        await says(card, PART("count"), "1.0 GB");
        expect(await text(card, SAYS), "whole, it has nothing to add").toBe("");
        expect(await attr(card, FIGURE, "data-state")).toBe("passed");
        expect(
          await card.evalJS<boolean>(`document.querySelector(${JSON.stringify(FIGURE)}).__first === true`),
          "one element from the first reading to the end",
        ).toBe(true);
        expect(await height(card), "the block is no shorter").toBeGreaterThanOrEqual(running);
      } finally {
        await app.close();
      }
    },
    TEST_TIMEOUT_MS,
  );
});
