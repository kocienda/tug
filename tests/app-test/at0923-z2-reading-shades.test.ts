/**
 * at0923-z2-reading-shades.test.ts — a Z2 cell raises a pushup shade, one at
 * a time, and a change of shade is not a fall.
 *
 * ## Why this exists
 *
 * STATE, TIME, CONTEXT and JOBS each raise their reading in the card's
 * readings shade, as ARC raises the cycle shade. The card's shade store holds
 * one kind, so one shade is up at a time and the cell whose shade it is wears
 * the pressed mark. Four things are pinned here, in one launch:
 *
 *   1. **One shade at a time, and its cell is the pressed one.** Each of the
 *      five cells, pressed in turn, leaves exactly one shade raised and
 *      exactly its own cell pressed.
 *   2. **A displaced shade is gone at once and the new one rises whole.**
 *      With TIME up, a press on CONTEXT is sampled frame by frame: no frame
 *      shows the TIME reading on its way down, and the first frame that shows
 *      CONTEXT has the shade near the floor and the transcript holding most
 *      of the slot, both then travelling to rest.
 *   3. **A second press lowers the shade** and leaves no cell pressed.
 *   4. **A press on a folded card opens the fold first**, then raises.
 *
 * The vehicle is `driveSession`, which commits deterministic turns straight
 * into the store, so no live claude is involved.
 *
 * @covers tugdeck/src/components/tugways/cards/session-reading-shade.tsx
 * @covers tugdeck/src/components/tugways/cards/shade-displace.ts
 * @covers tugdeck/src/lib/arc-shade-controller.ts
 * @covers tugdeck/src/components/tugways/cards/session-telemetry-cell.tsx
 */

import { describe, expect, test } from "bun:test";
import { launchTugApp, note, type App } from "./_harness";
import { sessionCardShape } from "./_harness/shapes";

const SHOULD_RUN = process.env.TUGAPP_APP_TEST === "1";
const TEST_TIMEOUT_MS = 120_000;

const SID = "at0923-session";
const FEED_CODE_OUTPUT = 0x40;
const TURNS = 3;
const PANE_ID = "p1";

const CARD = '[data-card-id="A"]';
const PROMPT_INPUT = `${CARD} [data-slot="tug-text-editor"] .cm-content`;
const READING_SHADE = `${CARD} [data-slot="session-reading-shade"]`;
const ANY_SHADE = `${CARD} .session-arc-shade`;
const TRANSCRIPT_PANE = `${CARD} .session-view-pane[data-view="transcript"]`;
const CELLS = `${CARD} [data-slot="tug-status-cell"]`;
const cell = (kind: string): string => `${CELLS}[data-priority="${kind}"]`;

const READINGS = ["state", "time", "context", "jobs"] as const;

/** How long the sampler watches a change of shade: the rise is 240 ms. */
const SAMPLE_MS = 700;
/** Rest, in layout px: a shade this close to its place has arrived. */
const REST_PX = 1;

interface Reading {
  /** The reading shade's kind while it is raised, else null. */
  reading: string | null;
  /** How many shades of either sort are raised. */
  raised: number;
  /** The cells wearing the pressed mark, by priority. */
  pressed: string[];
}

interface Frame {
  t: number;
  kind: string | null;
  raised: string | null;
  /** The shade's translation down from its place. */
  ty: number;
  /** The shade's own height. */
  h: number;
  /** The slot the transcript pane has given up. */
  push: number;
}

const readState = `(function () {
  var shade = document.querySelector(${JSON.stringify(READING_SHADE)});
  return {
    reading: shade !== null && shade.getAttribute("data-raised") === "true" ? shade.getAttribute("data-kind") : null,
    raised: document.querySelectorAll(${JSON.stringify(`${ANY_SHADE}[data-raised="true"]`)}).length,
    pressed: Array.from(document.querySelectorAll(${JSON.stringify(`${CELLS}[data-pressed="true"]`)})).map(function (c) {
      return c.getAttribute("data-priority");
    }),
  };
})()`;

/** Commit one turn: a sent prompt, a text reply, and its `turn_complete`. */
async function buildTurn(app: App, i: number): Promise<void> {
  const msgId = `m-${i}`;
  const frame = (decoded: Record<string, unknown>): Promise<unknown> =>
    app.driveSession("A", {
      op: "ingestFrame",
      feedId: FEED_CODE_OUTPUT,
      decoded: { tug_session_id: SID, ...decoded },
    });
  await app.driveSession("A", { op: "send", text: `prompt ${i}` });
  await frame({ type: "content_block_start", msg_id: msgId, block_index: 0, kind: "text" });
  await frame({
    type: "assistant_text",
    seq: 0,
    rev: 0,
    status: "complete",
    msg_id: msgId,
    block_index: 0,
    text: `reply ${i}`,
    is_partial: false,
  });
  await frame({ type: "turn_complete", seq: 0, msg_id: msgId, result: "success" });
}

/** Press a cell the way its button is pressed. */
async function press(app: App, kind: string): Promise<void> {
  expect(
    await app.body("A").evalJS<boolean>(
      `(function () { var c = document.querySelector(${JSON.stringify(cell(kind))}); if (c === null) return false; c.click(); return true; })()`,
    ),
    `the ${kind} cell is there to press`,
  ).toBe(true);
}

/** Wait for the shade store to settle on `pressed`, and read the card. */
async function settledOn(app: App, pressed: string[]): Promise<Reading> {
  await app.body("A").waitForCondition<boolean>(
    `JSON.stringify(${readState}.pressed) === ${JSON.stringify(JSON.stringify(pressed))}`,
    { timeoutMs: 6_000 },
  );
  return app.body("A").evalJS<Reading>(readState);
}

describe.skipIf(!SHOULD_RUN)("at0923: the Z2 cells' pushup shades", () => {
  test(
    "one shade at a time under its pressed cell; a change snaps out and rises whole; a folded card unfolds",
    async () => {
      const app = await launchTugApp({ testName: "at0923-z2-reading-shades" });
      try {
        await app.enableDeckTrace(true);
        await app.seedDeckState({ state: sessionCardShape(), focusCardId: "A" });
        await app.waitForCondition<boolean>(
          `(typeof window.__tug !== "undefined") && window.__tug.assertHostRootRegistered("A")`,
        );
        await app.bindSession("A", { tugSessionId: SID });
        await app.awaitEngineReady("A");
        for (let i = 1; i <= TURNS; i += 1) await buildTurn(app, i);
        await app.body("A").waitForCondition<boolean>(
          `document.querySelector(${JSON.stringify(READING_SHADE)}) !== null`,
          { timeoutMs: 15_000 },
        );
        expect((await settledOn(app, [])).raised, "the card rests with no shade up").toBe(0);

        // ── One shade at a time, under its own pressed cell ───────────────
        for (const kind of READINGS) {
          await press(app, kind);
          const now = await settledOn(app, [kind]);
          note(`at0923 after ${kind}`, JSON.stringify(now));
          expect(now.reading, `the ${kind} cell raises its own reading`).toBe(kind);
          expect(now.raised, "and it is the only shade up").toBe(1);
        }
        await press(app, "arc");
        const cycle = await settledOn(app, ["arc"]);
        note("at0923 after arc", JSON.stringify(cycle));
        expect(cycle.reading, "the cycle shade takes the reading's place").toBeNull();
        expect(cycle.raised, "and it is the only shade up").toBe(1);

        // ── A change of shade: out at once, in by the whole rise ──────────
        await press(app, "time");
        await settledOn(app, ["time"]);
        // At rest before the change, so the sample starts from a standing shade.
        await app.body("A").waitForCondition<boolean>(
          `(function () {
            var s = document.querySelector(${JSON.stringify(READING_SHADE)});
            return Math.abs(new DOMMatrixReadOnly(getComputedStyle(s).transform).m42) < ${REST_PX};
          })()`,
          { timeoutMs: 6_000 },
        );
        const riseSecs = await app.body("A").evalJS<number>(
          `parseFloat(getComputedStyle(document.querySelector(${JSON.stringify(READING_SHADE)})).transitionDuration)`,
        );
        expect(riseSecs, "the premise: the shade's rise takes time in this build").toBeGreaterThan(0);
        await app.body("A").evalJS<null>(
          `(function () {
            var shade = document.querySelector(${JSON.stringify(READING_SHADE)});
            var pane = document.querySelector(${JSON.stringify(TRANSCRIPT_PANE)});
            var w = (window.__at0923 = { frames: [], done: false });
            var t0 = performance.now();
            var tick = function () {
              w.frames.push({
                t: performance.now() - t0,
                kind: shade.getAttribute("data-kind"),
                raised: shade.getAttribute("data-raised"),
                ty: new DOMMatrixReadOnly(getComputedStyle(shade).transform).m42,
                h: shade.offsetHeight,
                push: parseFloat(getComputedStyle(pane).marginBlockEnd) || 0,
              });
              if (performance.now() - t0 < ${SAMPLE_MS}) requestAnimationFrame(tick);
              else w.done = true;
            };
            requestAnimationFrame(tick);
            document.querySelector(${JSON.stringify(cell("context"))}).click();
            return null;
          })()`,
        );
        await app.body("A").waitForCondition<boolean>(`window.__at0923.done === true`, { timeoutMs: 6_000 });
        const frames = await app.body("A").evalJS<Frame[]>(`window.__at0923.frames`);
        note(
          "at0923 change of shade",
          JSON.stringify(frames.map((f) => [Math.round(f.t), f.kind, Math.round(f.ty), Math.round(f.h), Math.round(f.push)])),
        );
        const outgoing = frames.filter((f) => f.kind === "time");
        const incoming = frames.filter((f) => f.kind === "context");
        expect(incoming.length, "the sample saw the incoming reading").toBeGreaterThan(2);
        for (const f of outgoing) {
          expect(Math.abs(f.ty), "the outgoing reading is never seen falling").toBeLessThan(REST_PX);
        }
        const first = incoming[0];
        expect(first.raised, "the incoming reading's shade is raised").toBe("true");
        expect(first.ty, "the incoming shade starts from the floor").toBeGreaterThan(first.h / 2);
        expect(first.push, "and the transcript has most of the slot back as it starts").toBeLessThan(first.h / 2);
        for (let i = 1; i < incoming.length; i += 1) {
          expect(incoming[i].ty, "the rise only ever goes up").toBeLessThanOrEqual(incoming[i - 1].ty + REST_PX);
        }
        const last = incoming[incoming.length - 1];
        expect(Math.abs(last.ty), "the incoming shade arrives").toBeLessThan(REST_PX);
        expect(Math.abs(last.push - last.h), "and the transcript has given up its height").toBeLessThan(2);
        expect((await settledOn(app, ["context"])).raised).toBe(1);

        // ── And a change made while a rise is under way ───────────────────
        // STATE is pressed, and JOBS 120 ms into STATE's rise. The rise that
        // is running aims where the next one does, so this is the case where
        // the transcript's push could carry on to the end instead of starting
        // again with the incoming shade.
        await app.body("A").evalJS<null>(
          `(function () {
            var shade = document.querySelector(${JSON.stringify(READING_SHADE)});
            var pane = document.querySelector(${JSON.stringify(TRANSCRIPT_PANE)});
            var w = (window.__at0923 = { frames: [], done: false });
            var t0 = performance.now();
            var tick = function () {
              w.frames.push({
                t: performance.now() - t0,
                kind: shade.getAttribute("data-kind"),
                raised: shade.getAttribute("data-raised"),
                ty: new DOMMatrixReadOnly(getComputedStyle(shade).transform).m42,
                h: shade.offsetHeight,
                push: parseFloat(getComputedStyle(pane).marginBlockEnd) || 0,
              });
              if (performance.now() - t0 < ${SAMPLE_MS}) requestAnimationFrame(tick);
              else w.done = true;
            };
            requestAnimationFrame(tick);
            document.querySelector(${JSON.stringify(cell("state"))}).click();
            setTimeout(function () { document.querySelector(${JSON.stringify(cell("jobs"))}).click(); }, 120);
            return null;
          })()`,
        );
        await app.body("A").waitForCondition<boolean>(`window.__at0923.done === true`, { timeoutMs: 6_000 });
        const midRise = await app.body("A").evalJS<Frame[]>(`window.__at0923.frames`);
        note(
          "at0923 change mid-rise",
          JSON.stringify(midRise.map((f) => [Math.round(f.t), f.kind, Math.round(f.ty), Math.round(f.h), Math.round(f.push)])),
        );
        const interrupted = midRise.filter((f) => f.kind === "state");
        const jobs = midRise.filter((f) => f.kind === "jobs");
        expect(interrupted.length, "the sample saw the reading that was interrupted").toBeGreaterThan(0);
        expect(
          interrupted[interrupted.length - 1].ty,
          "the premise: it was still rising when the next cell was pressed",
        ).toBeGreaterThan(REST_PX);
        expect(jobs.length, "the sample saw the incoming reading").toBeGreaterThan(2);
        expect(jobs[0].ty, "the incoming shade starts from the floor").toBeGreaterThan(jobs[0].h / 2);
        expect(jobs[0].push, "and the transcript's push starts again with it").toBeLessThan(jobs[0].h / 2);
        const jobsLast = jobs[jobs.length - 1];
        expect(Math.abs(jobsLast.ty), "the incoming shade arrives").toBeLessThan(REST_PX);
        expect(Math.abs(jobsLast.push - jobsLast.h), "and the transcript has given up its height").toBeLessThan(2);
        await settledOn(app, ["jobs"]);
        await press(app, "context");
        await settledOn(app, ["context"]);

        // ── A second press lowers it ──────────────────────────────────────
        await press(app, "context");
        const lowered = await settledOn(app, []);
        expect(lowered.raised, "a second press on the cell lowers its shade").toBe(0);

        // ── A press on a folded card opens the fold first ─────────────────
        await app.body("A").nativeClickAtElement(PROMPT_INPUT);
        await app.evalJS(`(window.__tug.dispatchControlAction("toggle-card-fold"), null)`);
        await app.waitForCondition<boolean>(
          `window.__tug.getPaneRecord(${JSON.stringify(PANE_ID)}).folded === true`,
          { timeoutMs: 6_000 },
        );
        await app.waitForCondition<boolean>(
          `!document.querySelector(".tug-pane").hasAttribute("data-fold-crossing")`,
          { timeoutMs: 6_000 },
        );
        await app.body("A").nativeClickAtElement(cell("jobs"));
        await app.waitForCondition<boolean>(
          `window.__tug.getPaneRecord(${JSON.stringify(PANE_ID)}).folded === false`,
          { timeoutMs: 6_000 },
        );
        const unfolded = await settledOn(app, ["jobs"]);
        note("at0923 after the folded press", JSON.stringify(unfolded));
        expect(unfolded.reading, "the folded card's cell press raises its reading").toBe("jobs");
        expect(unfolded.raised).toBe(1);
      } finally {
        await app.quitGracefully();
      }
    },
    TEST_TIMEOUT_MS,
  );
});
