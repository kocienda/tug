/**
 * at0974-flow-swipe-release-smooth.test.ts — after a partial swipe, the flow
 * strip slides on to its stop no faster than the hand was moving it.
 *
 * ## What this proves
 *
 * A swipe that ends between stops hands the strip to a release slide, which
 * carries it on to the stop. The slide is meant to continue the hand: leave
 * at the speed the fingers were moving the strip and only slow from there.
 * It used to be a spring over a fixed 400 ms, which a hand slower than the
 * spring's own pace (every partial swipe) cannot launch smoothly: the strip
 * stood still at the lift, then lunged to more than twice the hand's speed
 * before braking into the stop. That lunge is what this file pins.
 *
 * The reading is the card's own view, as the host draws it: the host's frame
 * meter samples the first card's container on every display tick from before
 * the swipe to after the land, so the fingers' stretch and the slide are on
 * one clock. The hand's speed is the run of the fingers; the slide's is taken
 * over three ticks at a time after the lift, so one late or doubled tick does
 * not read as a lunge. The slide's fastest stretch must stay within a fifth
 * of the hand's, and the strip must land on the next stop.
 *
 * Read twice: once over bare canvas, once over a card, whose swipe the host
 * hands to the shell (`body/body-swipe-claim.ts`) and whose lift therefore
 * takes a longer road.
 *
 * ## The fixture
 *
 * at0454's flow deck (`flow-swipe-fixture.ts`): five 420px cards in a six-up
 * beside a 420px Layout rail. Six finger deltas of 20px carry the strip about
 * a quarter of a slot, so the slide has most of a slot to cover. The events
 * route through WindowServer to the frontmost window: `foreground: true`.
 *
 * @foreground activation
 * @covers tugdeck/src/lib/imposer-motion.ts
 * @covers tugdeck/src/components/chrome/settle-engine.ts
 */

import { describe, expect, test } from "bun:test";

import { launchTugApp, note, trackpadSwipe } from "./_harness";
import type { HostFrameReading } from "./_harness/client";
import { PIXEL_TOL } from "./_harness/tolerances";
import {
  KIND_TILES,
  RAIL_WIDTH,
  SHOULD_RUN,
  SLOT_PITCH_PX,
  TEST_TIMEOUT_MS,
  deckShape,
  flowOffset,
  wait,
} from "./flow-swipe-fixture";

type App = Awaited<ReturnType<typeof launchTugApp>>;

const paneCenterJS = (paneId: string): string => `(function () {
  var r = document.querySelector('.tug-pane[data-pane-id="${paneId}"]').getBoundingClientRect();
  return { x: Math.round(r.left + r.width / 2), y: Math.round(r.top + r.height / 2) };
})()`;

/** A point on the canvas beside the first card. */
const CANVAS_POINT_JS = `(function () {
  var canvas = document.querySelector("[data-deck-canvas-background]").getBoundingClientRect();
  var card = document.querySelector('.tug-pane[data-pane-id="p1"]').getBoundingClientRect();
  var above = card.top - canvas.top;
  var below = canvas.bottom - card.bottom;
  var y = above > below ? canvas.top + above / 2 : card.bottom + below / 2;
  return { x: Math.round(card.left + card.width / 2), y: Math.round(y) };
})()`;

/** Six finger deltas and a lift: a partial swipe, no momentum. */
const STEP_PX = 20;
const PARTIAL = (sign: 1 | -1) => trackpadSwipe(sign * STEP_PX, { fingerSteps: 6, momentumSteps: 0 });
/** The train's own cadence, ms between events (`nativeScroll`'s default). */
const GAP_MS = 16;
/** How much faster than the hand the slide may run at its fastest. */
const SLIDE_OVER_HAND = 1.2;
/** Ticks a slide speed is averaged over. */
const SPAN_TICKS = 3;

interface Release {
  handPxPerMs: number;
  slidePeakPxPerMs: number;
  stillMs: number;
  before: number;
  after: number;
}

/**
 * Swipe `train` at `point` with the meter on card A's container, and read
 * the hand's speed, the slide's fastest stretch, and how long the card stood
 * still between its last finger move and the slide.
 */
async function release(app: App, point: { x: number; y: number }, sign: 1 | -1): Promise<Release> {
  const before = await flowOffset(app);
  await app.hostFrames({ op: "arm", windowMs: 2_000, layer: "A" });
  await app.nativeScroll(point, PARTIAL(sign));
  await wait(1_800);
  const reading = (await app.hostFrames({ op: "read" })) as HostFrameReading;
  const after = await flowOffset(app);
  const samples = (reading.samples ?? []).map((s) => ({ t: s.t, x: s.x }));
  // The fingers move the card in whole steps of the train's delta, with
  // still ticks between them; the slide begins at the first tick that moves
  // by anything else. Read as a run, never as "every tick of about the
  // delta", since a lunging slide passes through that size too.
  const stepAt = (i: number): number => Math.abs(samples[i].x - samples[i - 1].x);
  const isFinger = (i: number): boolean => stepAt(i) < 0.05 || Math.abs(stepAt(i) - STEP_PX) < 0.5;
  let firstMove = 1;
  while (firstMove < samples.length && Math.abs(stepAt(firstMove) - STEP_PX) >= 0.5) firstMove++;
  let lastMove = firstMove;
  for (let i = firstMove; i < samples.length && isFinger(i); i++) {
    if (stepAt(i) >= 0.05) lastMove = i;
  }
  expect(lastMove - firstMove, "the fingers moved the card in whole steps").toBeGreaterThan(SPAN_TICKS);
  // The train sets the hand's speed: one delta per gap.
  const handPxPerMs = STEP_PX / GAP_MS;
  let slidePeakPxPerMs = 0;
  let firstSlide: number | null = null;
  for (let i = lastMove + 1; i + SPAN_TICKS < samples.length; i++) {
    const dx = Math.abs(samples[i + SPAN_TICKS].x - samples[i].x);
    const dt = samples[i + SPAN_TICKS].t - samples[i].t;
    if (dt > 0) slidePeakPxPerMs = Math.max(slidePeakPxPerMs, dx / dt);
    if (firstSlide === null && Math.abs(samples[i + 1].x - samples[i].x) > 0.5) firstSlide = i + 1;
  }
  const stillMs = firstSlide === null ? Infinity : samples[firstSlide - 1].t - samples[lastMove].t;
  return { handPxPerMs, slidePeakPxPerMs, stillMs, before, after };
}

describe.skipIf(!SHOULD_RUN)("at0974 — the slide after a partial swipe", () => {
  test(
    "continues the hand, never lunging past its speed, and lands on the stop",
    async () => {
      const app = await launchTugApp({ testName: "at0974-flow-swipe-release-smooth", foreground: true });
      try {
        await app.evalJS<null>(
          `(window.__tug.setTugbankValue("dev.tugapp.layout", "widthPx", { kind: "i64", value: ${RAIL_WIDTH} }), null)`,
        );
        await app.seedDeckState({ state: deckShape(), focusCardId: "A" });
        await app.body("L").waitForCondition<boolean>(
          `document.querySelectorAll(${JSON.stringify(KIND_TILES)}).length > 0`,
          { timeoutMs: 8_000 },
        );
        await app.body("B").waitForCondition<boolean>(`document.readyState === "complete"`, { timeoutMs: 8_000 });
        expect(await flowOffset(app)).toBe(0);

        // Over bare canvas, carrying the strip off its first stop; the
        // verb activates the app on its first call, paid here by an empty
        // train so the read swipe carries none of it.
        const canvas = await app.evalJS<{ x: number; y: number }>(CANVAS_POINT_JS);
        await app.nativeScroll(canvas, []);
        const onCanvas = await release(app, canvas, 1);
        // Over the second card, back the other way.
        const onCard = await release(app, await app.evalJS<{ x: number; y: number }>(paneCenterJS("p2")), -1);

        for (const [label, r] of [["canvas", onCanvas], ["card", onCard]] as const) {
          note(
            `${label}: strip ${r.before} -> ${r.after}; hand ${r.handPxPerMs.toFixed(2)} px/ms, ` +
              `slide peak ${r.slidePeakPxPerMs.toFixed(2)} px/ms (${(r.slidePeakPxPerMs / r.handPxPerMs).toFixed(2)}x), ` +
              `still ${r.stillMs.toFixed(0)} ms at the lift`,
          );
        }
        for (const r of [onCanvas, onCard]) {
          expect(r.after, "the release slid the strip on").not.toBe(r.before);
          const slots = r.after / SLOT_PITCH_PX;
          expect(Math.abs(slots - Math.round(slots)) * SLOT_PITCH_PX, "it landed on a stop").toBeLessThanOrEqual(PIXEL_TOL);
          expect(r.slidePeakPxPerMs, "the slide never ran ahead of the hand").toBeLessThanOrEqual(
            r.handPxPerMs * SLIDE_OVER_HAND,
          );
        }
      } finally {
        await app.close();
      }
    },
    TEST_TIMEOUT_MS,
  );
});
