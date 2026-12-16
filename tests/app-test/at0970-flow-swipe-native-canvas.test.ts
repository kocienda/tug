/**
 * at0970-flow-swipe-native-canvas.test.ts — a real trackpad swipe over bare
 * canvas moves the flow strip and settles it on a stop.
 *
 * ## What this proves
 *
 * The `nativeScroll` harness verb: a train of real continuous scroll events,
 * each with its scroll phase and momentum phase, posted through the session
 * event tap. That is the one door through which a test's scroll gets a
 * window: an event handed to `NSApp.sendEvent`, or posted to the process,
 * reaches the window's local monitor with no window, so the host ignores it
 * and no page sees it. Through the session tap AppKit routes it as it routes
 * a trackpad's — the host's scroll monitor sends the phase edges over
 * `__tugBridge.onScrollPhase`, and WebKit hands the page a `wheel` at the
 * pointer.
 *
 * Over bare canvas the strip already answers a swipe, so this file asserts
 * today's behaviour and proves the verb rather than any new feature: the
 * strip leaves its first stop and lands on another, the first card moved on
 * screen by what the store holds, and the place it lands is a slot's aligned
 * offset. The files
 * that swipe over a card build on it.
 *
 * ## The point
 *
 * The swipe lands in the band of canvas above or below the first card,
 * whichever is taller, and the shell confirms no card stands there: a point
 * a card claimed would be delivered to that card's body, which is the case
 * this file is not about.
 *
 * ## The fixture
 *
 * at0454's flow deck (`flow-swipe-fixture.ts`): five 420px cards in a six-up
 * beside a 420px Layout rail. The strip's overflow is asserted rather than
 * assumed, since a band with no room to swipe into would move nothing.
 *
 * The verb's events route through WindowServer to the frontmost window at
 * the point, so the app must be the active one: `foreground: true`.
 *
 * @foreground activation
 * @covers tugapp/Sources/TestHarness/NativeEventHandlers.swift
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
    band: Math.round(Math.max(above, below)),
    onCard: hit !== null && hit.closest(".tug-pane") !== null,
  };
})()`;

describe.skipIf(!SHOULD_RUN)("at0970 — a real swipe over bare canvas", () => {
  test(
    "moves the strip and settles it on a stop",
    async () => {
      const app = await launchTugApp({
        testName: "at0970-flow-swipe-native-canvas",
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

        expect(await stripOverflow(app)).toBeGreaterThan(SLOT_PITCH_PX);
        const point = await app.evalJS<{ x: number; y: number; band: number; onCard: boolean }>(
          CANVAS_POINT_JS,
        );
        note(`swipe point ${JSON.stringify(point)}`);
        expect(point.band).toBeGreaterThan(8);
        expect(point.onCard).toBe(false);

        const before = await flowOffset(app);
        expect(before).toBe(0);
        const leftBefore = await paneLeft(app);

        await app.nativeScroll({ x: point.x, y: point.y }, trackpadSwipe(20));
        await app.waitForCondition<boolean>(
          `(window.tugdeck.diag.getDeckState().flowOffset || 0) > 0`,
          { timeoutMs: 3_000 },
        );
        await wait(AFTER_LAND_MS);

        const store = await flowOffset(app);
        const moved = leftBefore - (await paneLeft(app));
        note(`strip ${before} -> store ${store}; first card moved ${moved}px`);
        expect(store).toBeGreaterThan(0);
        expect(Math.abs(Math.abs(moved) - store)).toBeLessThanOrEqual(PIXEL_TOL);
        const slots = store / SLOT_PITCH_PX;
        expect(Math.abs(slots - Math.round(slots)) * SLOT_PITCH_PX).toBeLessThanOrEqual(PIXEL_TOL);
      } finally {
        await app.close();
      }
    },
    TEST_TIMEOUT_MS,
  );
});
