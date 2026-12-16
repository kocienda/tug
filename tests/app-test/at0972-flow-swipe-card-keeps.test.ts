/**
 * at0972-flow-swipe-card-keeps.test.ts — the swipes over a card that are the
 * card's own leave the flow strip where it stands.
 *
 * ## What this proves
 *
 * A card's page claims a sideways swipe for the strip only when the swipe is
 * not the card's own business; the host latches only what a page claimed,
 * and never a rail member's. So three real trackpad swipes leave the strip
 * on its first stop:
 *
 * - **A sideways swipe over a block that scrolls sideways** is the block's.
 * - **A sideways swipe over the rail's card** moves nothing in the strip: a
 *   sidebar is outside it.
 * - **A vertical swipe over a card** is the card's, as it always has been.
 *
 * The scrollers are a full-page block written into the second card's page
 * for the run — one that overflows sideways, then one that overflows down —
 * so the swipe at the card's middle is over it whatever the card draws.
 *
 * "The card's" is asserted as what this code can take from it: the card's
 * page receives every moving event of the gesture, and none of them is
 * taken — not by the page's claim, which would call `preventDefault`, and
 * not by the host's latch, which would keep the rest from the page. The
 * scroller's own offset is noted and not asserted: the harness's scroll
 * train reaches a page's DOM as `wheel` events, untaken, and WebKit still
 * leaves the element where it stood, so its scrolling is not something this
 * train can show.
 *
 * ## The fixture
 *
 * at0454's flow deck (`flow-swipe-fixture.ts`): five 420px cards in a six-up
 * beside a 420px Layout rail, with room in the strip to move. The events
 * route through WindowServer to the frontmost window, so the app must be the
 * active one: `foreground: true`.
 *
 * @foreground activation
 * @covers tugapp/Sources/MainWindow.swift
 * @covers tugdeck/src/body/body-swipe-claim.ts
 */

import { describe, expect, test } from "bun:test";

import { launchTugApp, note, trackpadSwipe } from "./_harness";
import {
  AFTER_LAND_MS,
  KIND_TILES,
  RAIL_WIDTH,
  SHOULD_RUN,
  SLOT_PITCH_PX,
  TEST_TIMEOUT_MS,
  deckShape,
  flowOffset,
  stripOverflow,
  wait,
} from "./flow-swipe-fixture";

/** The middle of a pane, viewport px. */
const paneCenterJS = (paneId: string): string => `(function () {
  var r = document.querySelector('.tug-pane[data-pane-id="${paneId}"]').getBoundingClientRect();
  return { x: Math.round(r.left + r.width / 2), y: Math.round(r.top + r.height / 2) };
})()`;

/** Cover the page with one scroller that overflows along `axis`. */
const scrollerJS = (axis: "x" | "y"): string => `(function () {
  var old = document.getElementById("at0972-scroller");
  if (old) old.remove();
  var outer = document.createElement("div");
  outer.id = "at0972-scroller";
  outer.style.cssText = "position:fixed;inset:0;z-index:2147483647;background:#808080;" +
    "${axis === "x" ? "overflow-x:auto;overflow-y:hidden" : "overflow-y:auto;overflow-x:hidden"}";
  var inner = document.createElement("div");
  inner.style.cssText = "${axis === "x" ? "width:4000px;height:100%" : "width:100%;height:4000px"}";
  outer.appendChild(inner);
  document.body.appendChild(outer);
  var seen = { wheels: 0, taken: 0, target: "" };
  window.__at0972 = seen;
  outer.addEventListener("wheel", function (e) {
    seen.wheels += 1;
    seen.target = e.target === outer ? "outer" : e.target === inner ? "inner" : String(e.target);
    setTimeout(function () { if (e.defaultPrevented) seen.taken += 1; }, 0);
  });
  return null;
})()`;

const SCROLLED_JS = `(function () {
  var el = document.getElementById("at0972-scroller");
  var r = el.getBoundingClientRect();
  return {
    left: el.scrollLeft,
    top: el.scrollTop,
    size: Math.round(r.width) + "x" + Math.round(r.height),
    seen: window.__at0972,
  };
})()`;

interface Scrolled {
  left: number;
  top: number;
  size: string;
  seen: { wheels: number; taken: number; target: string };
}

/** The events of `trackpadSwipe(20)` that carry a delta: twelve under the
 *  fingers and twelve of momentum. */
const MOVING_EVENTS = trackpadSwipe(20).filter((s) => (s.dx ?? 0) !== 0 || (s.dy ?? 0) !== 0).length;

describe.skipIf(!SHOULD_RUN)("at0972 — swipes that are a card's own", () => {
  test(
    "leave the strip on its stop",
    async () => {
      const app = await launchTugApp({
        testName: "at0972-flow-swipe-card-keeps",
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
        const onCard = await app.evalJS<{ x: number; y: number }>(paneCenterJS("p2"));

        // Sideways, over a block that scrolls sideways.
        await app.body("B").evalJS<null>(scrollerJS("x"));
        await app.nativeScroll(onCard, trackpadSwipe(20));
        await wait(AFTER_LAND_MS);
        const sideways = await app.body("B").evalJS<Scrolled>(SCROLLED_JS);
        const afterSideways = await flowOffset(app);
        note(`sideways scroller at ${JSON.stringify(onCard)}: ${JSON.stringify(sideways)}; strip ${afterSideways}`);

        // Sideways, over the rail's card.
        const onRail = await app.evalJS<{ x: number; y: number }>(paneCenterJS("pRail"));
        await app.nativeScroll(onRail, trackpadSwipe(20));
        await wait(AFTER_LAND_MS);
        const afterRail = await flowOffset(app);
        note(`rail card: strip ${afterRail}`);

        // Down, over a card that scrolls down.
        await app.body("B").evalJS<null>(scrollerJS("y"));
        await app.nativeScroll(onCard, trackpadSwipe(20, { axis: "y" }));
        await wait(AFTER_LAND_MS);
        const down = await app.body("B").evalJS<Scrolled>(SCROLLED_JS);
        const afterDown = await flowOffset(app);
        note(`vertical scroller: ${JSON.stringify(down)}; strip ${afterDown}`);

        expect(afterSideways).toBe(0);
        // The swipe reached the card's scroller and the deck took none of it.
        // Not an exact count: WebKit does not promise one wheel event per
        // scroll event posted, and under load a few are merged.
        expect({ taken: sideways.seen.taken, target: sideways.seen.target }).toEqual({ taken: 0, target: "inner" });
        expect(sideways.seen.wheels, "most of the swipe reached the scroller").toBeGreaterThan(MOVING_EVENTS / 2);
        expect(afterRail).toBe(0);
        expect(afterDown).toBe(0);
        expect({ taken: down.seen.taken, target: down.seen.target }).toEqual({ taken: 0, target: "inner" });
        expect(down.seen.wheels, "most of the scroll reached the scroller").toBeGreaterThan(MOVING_EVENTS / 2);
      } finally {
        await app.close();
      }
    },
    TEST_TIMEOUT_MS,
  );
});
