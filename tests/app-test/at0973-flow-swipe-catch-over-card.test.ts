/**
 * at0973-flow-swipe-catch-over-card.test.ts — fingers landing on a card
 * while the flow strip slides catch the strip where the slide has it.
 *
 * ## What this proves
 *
 * A real swipe over bare canvas lifts, and the strip slides on toward its
 * next stop. Partway through the slide the fingers come down again — over a
 * card, whose page would ordinarily take the touch. The shell tells the host
 * when a slide starts and ends; while one runs, the host sends the touch to
 * the shell and latches the gesture to it, so the shell's `catchSlide` holds
 * the strip at the pose on screen, exactly as a touch over bare canvas does
 * (at0685-flow-swipe-catch). So with the fingers still resting, the strip
 * stands short of the stop, the store holds that caught offset, and the
 * frames are where the store says, for longer than the slide had left to
 * run.
 *
 * ## The fixture
 *
 * at0454's flow deck (`flow-swipe-fixture.ts`): five 420px cards in a six-up
 * beside a 420px Layout rail. The swipe's twelve 20px deltas carry the hand
 * 224px past the hump, and the lift slides the strip on to the 435px stop.
 * The touch is a single resting-fingers event (`mayBegin`), sent 80ms after
 * the shell's canvas carries the slide's move beat, so the strip has left
 * the hand's place and not yet reached the stop. The events route through
 * WindowServer to the frontmost window, so the app must be the active one:
 * `foreground: true`.
 *
 * @foreground activation
 * @covers tugapp/Sources/MainWindow.swift
 * @covers tugdeck/src/components/chrome/settle-engine.ts
 */

import { describe, expect, test } from "bun:test";

import { launchTugApp, note, trackpadSwipe } from "./_harness";
import { PIXEL_TOL } from "./_harness/tolerances";
import {
  AFTER_LAND_MS,
  CATCH_AFTER_MS,
  KIND_TILES,
  RAIL_WIDTH,
  SHOULD_RUN,
  SLOT_PITCH_PX,
  TEST_TIMEOUT_MS,
  TRAVEL_PX,
  deckShape,
  flowOffset,
  paneLeft,
  stripOverflow,
  wait,
} from "./flow-swipe-fixture";

/** `kCGScrollWheelEventScrollPhase` values: fingers resting, and lifted
 *  without moving. */
const PHASE_MAY_BEGIN = 128;
const PHASE_CANCELLED = 8;

/** A point on the canvas beside the first card, and whether a card is there. */
const CANVAS_POINT_JS = `(function () {
  var canvas = document.querySelector("[data-deck-canvas-background]").getBoundingClientRect();
  var card = document.querySelector('.tug-pane[data-pane-id="p1"]').getBoundingClientRect();
  var above = card.top - canvas.top;
  var below = canvas.bottom - card.bottom;
  var y = above > below ? canvas.top + above / 2 : card.bottom + below / 2;
  var x = card.left + card.width / 2;
  var hit = document.elementFromPoint(x, y);
  return {
    x: Math.round(x),
    y: Math.round(y),
    onCard: hit !== null && hit.closest(".tug-pane") !== null,
  };
})()`;

/** The middle of the second card's pane, viewport px. */
const CARD_POINT_JS = `(function () {
  var r = document.querySelector('.tug-pane[data-pane-id="p2"]').getBoundingClientRect();
  return { x: Math.round(r.left + r.width / 2), y: Math.round(r.top + r.height / 2) };
})()`;

const SLIDING_JS = `document.querySelector('[data-imposer-beat="move"]') !== null`;

describe.skipIf(!SHOULD_RUN)("at0973 — a touch over a card catches the sliding strip", () => {
  test(
    "holds the strip where the slide had it",
    async () => {
      const app = await launchTugApp({
        testName: "at0973-flow-swipe-catch-over-card",
        foreground: true,
      });
      try {
        await app.evalJS<null>(
          `(window.__tug.setTugbankValue("dev.tugapp.layout", "widthPx", { kind: "i64", value: ${RAIL_WIDTH} }), null)`,
        );
        await app.seedDeckState({ state: deckShape(), focusCardId: "A" });
        await app.body("L").waitForCondition<boolean>(
          `document.querySelectorAll(${JSON.stringify(KIND_TILES)}).length > 0`,
          { timeoutMs: 8_000 },
        );
        await app.body("B").waitForCondition<boolean>(`document.readyState === "complete"`, {
          timeoutMs: 8_000,
        });
        expect(await stripOverflow(app)).toBeGreaterThan(SLOT_PITCH_PX);
        expect(await flowOffset(app)).toBe(0);

        const canvas = await app.evalJS<{ x: number; y: number; onCard: boolean }>(CANVAS_POINT_JS);
        expect(canvas.onCard).toBe(false);
        const card = await app.evalJS<{ x: number; y: number }>(CARD_POINT_JS);
        const leftAtRest = await paneLeft(app);

        // Swipe and lift with no momentum: the strip slides on to its stop.
        await app.nativeScroll({ x: canvas.x, y: canvas.y }, trackpadSwipe(20, { momentumSteps: 0 }));
        await app.waitForCondition<boolean>(SLIDING_JS, { timeoutMs: 2_000 });
        await wait(CATCH_AFTER_MS);

        // Fingers come down on a card, mid-slide, and rest there.
        await app.nativeScroll(card, [{ phase: PHASE_MAY_BEGIN }], { gapMs: 0 });
        await app.waitForCondition<boolean>(`!(${SLIDING_JS})`, { timeoutMs: 2_000 });
        const caught = await flowOffset(app);
        const caughtLeft = await paneLeft(app);
        // Longer than the slide had left to run: a strip that was not caught
        // would be standing on its stop by now.
        await wait(AFTER_LAND_MS);
        const held = await flowOffset(app);
        const heldLeft = await paneLeft(app);
        note(
          `caught at ${caught} (first card ${leftAtRest - caughtLeft}px along); ` +
            `${AFTER_LAND_MS}ms later ${held} (${leftAtRest - heldLeft}px along); stop ${SLOT_PITCH_PX}`,
        );

        expect(caught).toBeGreaterThan(TRAVEL_PX + PIXEL_TOL);
        expect(caught).toBeLessThan(SLOT_PITCH_PX - PIXEL_TOL);
        expect(held).toBe(caught);
        expect(Math.abs(leftAtRest - heldLeft - held)).toBeLessThanOrEqual(PIXEL_TOL);

        // The fingers lift without moving; the strip goes on to a stop.
        await app.nativeScroll(card, [{ phase: PHASE_CANCELLED }], { gapMs: 0 });
        await wait(AFTER_LAND_MS);
        const landed = await flowOffset(app);
        note(`after the lift: ${landed}`);
        const slots = landed / SLOT_PITCH_PX;
        expect(Math.abs(slots - Math.round(slots)) * SLOT_PITCH_PX).toBeLessThanOrEqual(PIXEL_TOL);
      } finally {
        await app.close();
      }
    },
    TEST_TIMEOUT_MS,
  );
});
