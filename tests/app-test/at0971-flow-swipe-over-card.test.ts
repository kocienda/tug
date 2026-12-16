/**
 * at0971-flow-swipe-over-card.test.ts — a real trackpad swipe over a card in
 * the flow strip moves the strip, and settles it on a stop, as a swipe over
 * bare canvas does.
 *
 * ## What this proves
 *
 * Every card is a page of its own, stacked over the shell's, so a scroll over
 * a card reaches the card's page and never the strip's canvas. The card's
 * page reads the gesture's first moving event, takes a sideways swipe for the
 * strip and posts it to the host as `claimSwipe`; the host latches the rest
 * of the gesture to the shell — the touch, the travel the page took, every
 * event after it and the lift — and the shell runs the same gesture a swipe
 * over bare canvas runs. So the strip leaves its first stop and lands on
 * another, the first card moved on screen by what the store holds.
 *
 * ## The claim's latency
 *
 * The page holds the first deltas until the host latches, so the strip's
 * first frame over a card can only come later than over bare canvas. The
 * file reads both: a recorder in the shell notes when the first card first
 * moves, timed from just before each swipe is sent, and both readings are
 * noted. The card's is bounded loosely — a claim that took longer than the
 * whole finger train would be no claim at all — and the numbers are the
 * answer to how much the hop costs.
 *
 * ## The fixture
 *
 * at0454's flow deck (`flow-swipe-fixture.ts`): five 420px cards in a six-up
 * beside a 420px Layout rail. The canvas swipe goes first, beside the first
 * card, carrying the strip off its first stop; the card swipe then brings it
 * back over the middle of the second card, so neither can meet the strip's
 * end and stand still. The events route through
 * WindowServer to the frontmost window, so the app must be the active one:
 * `foreground: true`.
 *
 * @foreground activation
 * @covers tugapp/Sources/MainWindow.swift
 * @covers tugdeck/src/body/body-swipe-claim.ts
 * @covers tugdeck/src/lib/scroll-phase-bridge.ts
 */

import { describe, expect, test } from "bun:test";

import { launchTugApp, note, trackpadSwipe } from "./_harness";
import { PIXEL_TOL } from "./_harness/tolerances";
import {
  AFTER_LAND_MS,
  KIND_TILES,
  RAIL_WIDTH,
  SHOULD_RUN,
  SLOT_PITCH_PX,
  TEST_TIMEOUT_MS,
  deckShape,
  flowOffset,
  paneLeft,
  stripOverflow,
  wait,
} from "./flow-swipe-fixture";

/** The middle of a pane, viewport px. */
const paneCenterJS = (paneId: string): string => `(function () {
  var r = document.querySelector('.tug-pane[data-pane-id="${paneId}"]').getBoundingClientRect();
  return { x: Math.round(r.left + r.width / 2), y: Math.round(r.top + r.height / 2) };
})()`;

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

/** Arm a frame recorder: the time from now to the first frame the first card
 *  stands somewhere else. */
const ARM_FIRST_MOVE_JS = `(function () {
  var pane = document.querySelector('.tug-pane[data-pane-id="p1"]');
  var start = pane.getBoundingClientRect().left;
  var t0 = performance.now();
  window.__firstMove = null;
  var frame = function () {
    if (pane.getBoundingClientRect().left !== start) {
      window.__firstMove = performance.now() - t0;
      return;
    }
    if (performance.now() - t0 < 3000) requestAnimationFrame(frame);
  };
  requestAnimationFrame(frame);
  return null;
})()`;

async function firstMoveMs(app: Awaited<ReturnType<typeof launchTugApp>>): Promise<number> {
  return app.waitForCondition<number>(`window.__firstMove`, { timeoutMs: 3_000 });
}

describe.skipIf(!SHOULD_RUN)("at0971 — a real swipe over a card in the flow", () => {
  test(
    "moves the strip and settles it on a stop",
    async () => {
      const app = await launchTugApp({
        testName: "at0971-flow-swipe-over-card",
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
        expect(await stripOverflow(app)).toBeGreaterThan(SLOT_PITCH_PX * 2);

        // Over bare canvas: the reading to compare against, and the travel
        // the card swipe brings back.
        const canvas = await app.evalJS<{ x: number; y: number; onCard: boolean }>(CANVAS_POINT_JS);
        expect(canvas.onCard).toBe(false);
        expect(await flowOffset(app)).toBe(0);
        // The verb activates the app before it posts; an empty train pays
        // that once here, so neither timed swipe carries it.
        await app.nativeScroll({ x: canvas.x, y: canvas.y }, []);
        await app.evalJS<null>(ARM_FIRST_MOVE_JS);
        await app.nativeScroll({ x: canvas.x, y: canvas.y }, trackpadSwipe(20));
        const canvasMs = await firstMoveMs(app);
        await wait(AFTER_LAND_MS);
        const away = await flowOffset(app);
        expect(away).toBeGreaterThan(0);

        // Over the card now standing first in the band, back the other way.
        // The canvas swipe is 224 px at about 1.1 px/ms, whose projection
        // falls on the line between one stop and two, so which card that is
        // is read from where the strip came to rest.
        const firstShown = `p${Math.round(away / SLOT_PITCH_PX) + 1}`;
        const onCard = await app.evalJS<{ x: number; y: number }>(paneCenterJS(firstShown));
        const leftBefore = await paneLeft(app);
        await app.evalJS<null>(ARM_FIRST_MOVE_JS);
        await app.nativeScroll(onCard, trackpadSwipe(-20));
        const cardMs = await firstMoveMs(app);
        await app.waitForCondition<boolean>(
          `(window.tugdeck.diag.getDeckState().flowOffset || 0) < ${away}`,
          { timeoutMs: 3_000 },
        );
        await wait(AFTER_LAND_MS);

        const store = await flowOffset(app);
        const moved = (await paneLeft(app)) - leftBefore;
        note(`over a card: store ${away} -> ${store}; first card moved ${moved}px`);
        expect(store).toBeLessThan(away);
        expect(Math.abs(moved - (away - store))).toBeLessThanOrEqual(PIXEL_TOL);
        const slots = store / SLOT_PITCH_PX;
        expect(Math.abs(slots - Math.round(slots)) * SLOT_PITCH_PX).toBeLessThanOrEqual(PIXEL_TOL);

        note(
          `first frame: over a card ${cardMs.toFixed(1)}ms, over canvas ${canvasMs.toFixed(1)}ms ` +
            `(claim costs ${(cardMs - canvasMs).toFixed(1)}ms)`,
        );
        // The twelve finger deltas take about 200ms to send; a claim slower
        // than the whole train would leave the hand with nothing to move.
        expect(cardMs).toBeLessThan(canvasMs + 200);
      } finally {
        await app.close();
      }
    },
    TEST_TIMEOUT_MS,
  );
});
