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
 * And the reading fills the shade it stands in, rather than keeping the size
 * it had as a popup:
 *
 *   5. **On a wide card each reading is as wide as the shade's body**, and
 *      CONTEXT's gauge has grown past its popup size.
 *   6. **A STATE log longer than ten rows shows more than ten** when the
 *      transcript has room, with its Copy button in view.
 *   7. **On the narrowest card no reading runs off the side**, and CONTEXT
 *      puts its gauge above its legend in a shade narrower than 30rem. That
 *      one launches its own card, asked for narrower than the deck allows;
 *      the deck holds a card at about 675 px, wider than CONTEXT's stacking
 *      point, so the stacked form is read in a shade body narrowed in place.
 *
 * The vehicle is `driveSession`, which commits deterministic turns straight
 * into the store, so no live claude is involved.
 *
 * @covers tugdeck/src/components/tugways/cards/session-reading-shade.tsx
 * @covers tugdeck/src/components/tugways/cards/shade-displace.ts
 * @covers tugdeck/src/lib/arc-shade-controller.ts
 * @covers tugdeck/src/components/tugways/cards/session-telemetry-cell.tsx
 * @covers tugdeck/src/components/tugways/cards/session-arc-shade.css
 * @covers tugdeck/src/components/tugways/tug-popup-list.tsx
 * @covers tugdeck/src/components/tugways/tug-popup-list.css
 * @covers tugdeck/src/components/tugways/cards/session-card-telemetry-popovers.tsx
 * @covers tugdeck/src/components/tugways/cards/session-card-telemetry-popovers.css
 */

import { describe, expect, test } from "bun:test";
import { launchTugApp, note, type App } from "./_harness";
import { sessionCardShape } from "./_harness/shapes";

const SHOULD_RUN = process.env.TUGAPP_APP_TEST === "1";
const TEST_TIMEOUT_MS = 120_000;

const SID = "at0923-session";
const FEED_CODE_OUTPUT = 0x40;
/** Enough turns that STATE's log runs past the ten rows a popup showed. */
const TURNS = 8;
/** A card wide enough that a reading at its popup size would stand centred in air. */
const WIDE_CARD = { width: 1100, height: 760 };
/** A card asked for narrower than the deck lays one out, so it stands at the narrowest. */
const NARROW_CARD = { width: 440, height: 620 };
const PANE_ID = "p1";

const CARD = '[data-card-id="A"]';
const PROMPT_INPUT = `${CARD} [data-slot="tug-text-editor"] .cm-content`;
const READING_SHADE = `${CARD} [data-slot="session-reading-shade"]`;
const ANY_SHADE = `${CARD} .session-arc-shade`;
const SHADE_BODY = `${READING_SHADE} [data-slot="session-reading-shade-body"]`;
const READING_FRAME = `${SHADE_BODY} > .tug-popup-list`;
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

/**
 * Give CONTEXT a breakdown to draw. The frame says it came from the
 * supervisor's attach, so nothing is persisted from it.
 */
async function seedContextBreakdown(app: App): Promise<void> {
  await app.driveSession("A", {
    op: "ingestFrame",
    feedId: FEED_CODE_OUTPUT,
    decoded: {
      tug_session_id: SID,
      type: "context_breakdown",
      from_supervisor_attach: true,
      context_max: 200_000,
      categories: [
        { id: "system_prompt", label: "System prompt", tokens: 3_000 },
        { id: "system_tools", label: "System tools", tokens: 12_000 },
        { id: "memory_files", label: "Memory files", tokens: 2_000 },
        { id: "skills", label: "Skills", tokens: 1_000 },
      ],
    },
  });
}

interface FillReading {
  /** The reading frame's layout. */
  layout: string | null;
  /** The frame's width and the shade body's content width, in px. */
  frameW: number;
  bodyW: number;
  /** How far the body's content runs past its width, in px. */
  overflowX: number;
}

const readFill = `(function () {
  var body = document.querySelector(${JSON.stringify(SHADE_BODY)});
  var frame = document.querySelector(${JSON.stringify(READING_FRAME)});
  return {
    layout: frame === null ? null : frame.getAttribute("data-layout"),
    frameW: frame === null ? 0 : frame.getBoundingClientRect().width,
    bodyW: body.clientWidth,
    overflowX: body.scrollWidth - body.clientWidth,
  };
})()`;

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
        await app.seedDeckState({ state: sessionCardShape(WIDE_CARD), focusCardId: "A" });
        await app.waitForCondition<boolean>(
          `(typeof window.__tug !== "undefined") && window.__tug.assertHostRootRegistered("A")`,
        );
        await app.bindSession("A", { tugSessionId: SID });
        await app.awaitEngineReady("A");
        for (let i = 1; i <= TURNS; i += 1) await buildTurn(app, i);
        await seedContextBreakdown(app);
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
          // The reading fills the shade's width rather than standing centred
          // at its popup size.
          const fill = await app.body("A").evalJS<FillReading>(readFill);
          note(`at0923 ${kind} fill`, JSON.stringify(fill));
          expect(fill.layout, `the ${kind} reading is laid out to fill its shade`).toBe("fill");
          expect(Math.abs(fill.frameW - fill.bodyW), `the ${kind} reading is as wide as the shade body`).toBeLessThan(2);
          expect(fill.overflowX, `the ${kind} reading runs nothing off the side`).toBeLessThan(1);
          if (kind === "context") {
            const gaugeW = await app.body("A").evalJS<number>(
              `document.querySelector(${JSON.stringify(`${SHADE_BODY} .session-context-popover-gauge`)}).getBoundingClientRect().width`,
            );
            note("at0923 context gauge width", String(gaugeW));
            expect(gaugeW, "CONTEXT's gauge grows past its popup size on a wide card").toBeGreaterThan(200);
          }
          if (kind === "state") {
            // Rows land as the turns' transitions publish; wait for the log.
            await app.body("A").waitForCondition<boolean>(
              `document.querySelectorAll(${JSON.stringify(`${SHADE_BODY} .session-state-log-time`)}).length > 10`,
              { timeoutMs: 6_000 },
            );
            const log = await app.body("A").evalJS<{ rows: number; shown: number; copyInView: boolean }>(
              `(function () {
                var scroller = document.querySelector(${JSON.stringify(`${SHADE_BODY} [data-slot="session-state-log-scroller"]`)});
                var body = document.querySelector(${JSON.stringify(SHADE_BODY)}).getBoundingClientRect();
                var box = scroller.getBoundingClientRect();
                var cells = Array.from(scroller.querySelectorAll(".session-state-log-time"));
                var shown = cells.filter(function (c) {
                  var r = c.getBoundingClientRect();
                  return r.top >= box.top - 0.5 && r.bottom <= box.bottom + 0.5;
                }).length;
                var copy = document.querySelector(${JSON.stringify(`${SHADE_BODY} [aria-label="Copy the state-change log"]`)}).getBoundingClientRect();
                return { rows: cells.length, shown: shown, copyInView: copy.top >= body.top && copy.bottom <= body.bottom + 0.5 };
              })()`,
            );
            note("at0923 state log", JSON.stringify(log));
            expect(log.rows, "the premise: the STATE log is longer than ten rows").toBeGreaterThan(10);
            expect(log.shown, "the STATE reading shows more than the ten rows a popup did").toBeGreaterThan(10);
            expect(log.copyInView, "and its Copy button stays in view").toBe(true);
          }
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

  test(
    "on the narrowest card no reading runs off the side, and a narrow shade stacks CONTEXT's gauge above its legend",
    async () => {
      const app = await launchTugApp({ testName: "at0923-z2-reading-shades-narrow" });
      try {
        await app.seedDeckState({ state: sessionCardShape(NARROW_CARD), focusCardId: "A" });
        await app.waitForCondition<boolean>(
          `(typeof window.__tug !== "undefined") && window.__tug.assertHostRootRegistered("A")`,
        );
        await app.bindSession("A", { tugSessionId: SID });
        await app.awaitEngineReady("A");
        await buildTurn(app, 1);
        await seedContextBreakdown(app);
        await app.body("A").waitForCondition<boolean>(
          `document.querySelector(${JSON.stringify(READING_SHADE)}) !== null`,
          { timeoutMs: 15_000 },
        );
        for (const kind of READINGS) {
          await press(app, kind);
          await settledOn(app, [kind]);
          const fill = await app.body("A").evalJS<FillReading>(readFill);
          note(`at0923 narrow ${kind} fill`, JSON.stringify(fill));
          expect(fill.overflowX, `the ${kind} reading runs nothing off the side`).toBeLessThan(1);
          if (kind === "context") {
            // No card is laid out narrower than CONTEXT's stacking point, so
            // the shade body is narrowed in place: the container query reads
            // the body's width, whatever sets it.
            const stack = await app.body("A").evalJS<{ gaugeBottom: number; legendTop: number }>(
              `(function () {
                document.querySelector(${JSON.stringify(SHADE_BODY)}).style.maxWidth = "420px";
                var g = document.querySelector(${JSON.stringify(`${SHADE_BODY} .session-context-popover-gauge`)}).getBoundingClientRect();
                var l = document.querySelector(${JSON.stringify(`${SHADE_BODY} .session-context-popover-grid`)}).getBoundingClientRect();
                return { gaugeBottom: g.bottom, legendTop: l.top };
              })()`,
            );
            note("at0923 narrow context", JSON.stringify(stack));
            expect(stack.gaugeBottom, "CONTEXT's gauge stands above its legend").toBeLessThanOrEqual(stack.legendTop + 0.5);
            const narrowed = await app.body("A").evalJS<FillReading>(readFill);
            expect(narrowed.bodyW, "the premise: the shade body is narrower than 30rem").toBeLessThan(480);
            expect(narrowed.overflowX, "the stacked CONTEXT runs nothing off the side").toBeLessThan(1);
            await app.body("A").evalJS<null>(
              `(document.querySelector(${JSON.stringify(SHADE_BODY)}).style.maxWidth = "", null)`,
            );
          }
        }
      } finally {
        await app.quitGracefully();
      }
    },
    TEST_TIMEOUT_MS,
  );
});
