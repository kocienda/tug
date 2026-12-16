/**
 * at0977-flow-swipe-deck-replay.test.ts — five swipes the user made on their
 * own deck, replayed on a deck shaped like theirs and read tick by tick: a
 * swipe that goes on never stands still between the lift and the stop.
 *
 * ## Why this file exists
 *
 * The earlier swipe tests replay on 420 px cards at zoom 1.0, where the
 * distance a release has to cover is two thirds of what it is on the user's
 * deck, and they judged the interval after the lift alone. They passed while
 * the user watched the strip stall. This file matches the deck the swipes
 * were made on (675 px cards, zoom 0.8) and reads the whole motion: how far
 * the first card's body moved on every display tick, from the first finger
 * delta to rest.
 *
 * What it caught: at a zoom other than 1 a card's view at a fractional origin
 * is a point wider than at a whole one, the planner read that as a resize,
 * and the host held every body still for about 180 ms while the pages laid
 * out, then played the slide late.
 *
 * `TUG_AT0977_DUMP=<dir>` writes each train's per-tick series there.
 *
 * @foreground activation
 * @covers tugdeck/src/lib/card-plan.ts
 * @covers tugdeck/src/components/chrome/settle-engine.ts
 * @covers tugdeck/src/components/chrome/deck-canvas.tsx
 * @covers tugdeck/src/lib/layout-imposer.ts
 */

import { describe, expect, test } from "bun:test";

import { launchTugApp, note } from "./_harness";
import type { HostFrameReading } from "./_harness/client";
import { IMPOSITION_GAP_PX } from "../../tugdeck/src/lib/layout-imposer";
import { KIND_TILES, RAIL_WIDTH, SHOULD_RUN, TEST_TIMEOUT_MS, deckShape, flowOffset, wait } from "./flow-swipe-fixture";
import { DECK_TRAINS } from "./flow-swipe-deck-trains";
import { recordedSteps, type RecordedTrain } from "./flow-swipe-recorded-trains";

type App = Awaited<ReturnType<typeof launchTugApp>>;

/** The user's deck: card width in layout px, and View › Zoom. */
const DECK_PANE_WIDTH = 675;
const DECK_ZOOM = Number(process.env.TUG_AT0977_ZOOM ?? 0.8);
const DECK_PITCH = DECK_PANE_WIDTH + IMPOSITION_GAP_PX;

const paneCenterJS = (paneId: string): string => `(function () {
  var r = document.querySelector('.tug-pane[data-pane-id="${paneId}"]').getBoundingClientRect();
  return { x: Math.round(r.left + r.width / 2), y: Math.round(r.top + r.height / 2) };
})()`;

/** One train's reading: the body's step on each display tick, timed from the lift. */
interface Reading {
  before: number;
  after: number;
  periodMs: number;
  steps: [number, number][];
  /** The miniature window's left edge on each of the Layout card's frames. */
  mini: number[];
}

async function replay(app: App, point: { x: number; y: number }, train: RecordedTrain): Promise<Reading> {
  const before = await flowOffset(app);
  // Where the Layout card's miniature draws the strip's window, each page frame.
  await app.body("L").evalJS<null>(`(function () {
    var el = document.querySelector('.layout-mini[data-committed="true"] .layout-mini-window');
    var rec = (window.__miniRec = []);
    window.__miniOn = true;
    if (el) (function loop() { rec.push(+el.getBoundingClientRect().left.toFixed(2)); if (window.__miniOn) requestAnimationFrame(loop); })();
    return null;
  })()`);
  const trainMs = train.rows[train.rows.length - 1][0];
  await app.hostFrames({ op: "arm", windowMs: trainMs + 1_200, layer: "B" });
  await app.nativeScroll(point, recordedSteps(train));
  await wait(900);
  const reading = (await app.hostFrames({ op: "read" })) as HostFrameReading;
  const after = await flowOffset(app);
  const mini = await app.body("L").evalJS<number[]>(`(window.__miniOn = false, window.__miniRec)`);
  const s = (reading.samples ?? []).map((x) => ({ t: x.t, x: x.x }));
  // The meter's clock starts at arming and the train's a few ms later; the
  // train's own lift time places the lift near enough.
  const steps: [number, number][] = [];
  for (let i = 1; i < s.length; i++) steps.push([Math.round(s[i].t - train.liftAtMs), +Math.abs(s[i].x - s[i - 1].x).toFixed(1)]);
  return { before, after, periodMs: reading.periodMs, steps, mini };
}

/** The steps from 70 ms before the lift to 110 ms after, as one line. */
const aroundLift = (r: Reading): string =>
  r.steps.filter(([t]) => t >= -70 && t <= 110).map(([t, d]) => `${t}:${d}`).join(" ");

describe.skipIf(!SHOULD_RUN)("at0977 — the user's deck swipes, replayed", () => {
  test(
    "a swipe that goes on moves on every tick from the lift into its slide",
    async () => {
      const app = await launchTugApp({ testName: "at0977-flow-swipe-deck-replay", foreground: true });
      try {
        await app.evalJS<null>(
          `(window.__tug.setTugbankValue("dev.tugapp.layout", "widthPx", { kind: "i64", value: ${RAIL_WIDTH} }), null)`,
        );
        await app.setPageZoom(DECK_ZOOM);
        await app.seedDeckState({ state: deckShape(DECK_PANE_WIDTH), focusCardId: "A" });
        await app.body("L").waitForCondition<boolean>(
          `document.querySelectorAll(${JSON.stringify(KIND_TILES)}).length > 0`,
          { timeoutMs: 8_000 },
        );
        for (const id of ["A", "B", "C"]) {
          await app.body(id).waitForCondition<boolean>(`window.__tugSwipeClaimable?.() === true`, { timeoutMs: 8_000 });
        }
        expect(await flowOffset(app)).toBe(0);
        const point = await app.evalJS<{ x: number; y: number }>(paneCenterJS("p1"));
        await app.nativeScroll(point, []);
        await wait(300);
        const clock = await app.evalJS<number>(`performance.timeOrigin + performance.now() - Date.now()`);
        note(`page clock minus wall clock: ${clock.toFixed(1)} ms; zoom ${DECK_ZOOM}`);

        // Forward trains start from the first stop and backward ones from the
        // second, so they run in an order that leaves each where it starts.
        const byName = new Map(DECK_TRAINS.map((t) => [t.name, t]));
        const order = ["deck #10", "deck #2", "deck #20", "deck #24", "deck #10", "deck #30"];
        const seen = new Set<string>();
        let wentOn = 0;
        for (const name of order) {
          const train = byName.get(name)!;
          const r = await replay(app, point, train);
          const first = !seen.has(name);
          seen.add(name);
          if (first) note(`${name} (fingers ${train.fingerPx} px): strip ${r.before} -> ${r.after}, period ${r.periodMs.toFixed(1)} ms; steps by ms from lift: ${aroundLift(r)}`);
          if (first && process.env.TUG_AT0977_DUMP) {
            await Bun.write(`${process.env.TUG_AT0977_DUMP}/${name.replace(/\W+/g, "-")}.json`, JSON.stringify(r));
          }
          // A swipe that went on a stop is sliding for its first 300 ms: two
          // ticks past the lift, to cover where the meter's clock places it,
          // no tick may leave the body where it stood.
          // Every one of these swipes turned a card on the user's deck.
          expect({ name, travel: Math.abs(r.after - r.before) }).toEqual({ name, travel: DECK_PITCH });
          wentOn += 1;
          const still = r.steps.filter(([t, d]) => t > 20 && t < 300 && d < 0.05).map(([t]) => t);
          expect({ name, still }).toEqual({ name, still: [] });
          // The miniature's window goes one way, once: it never turns back,
          // and it does not travel in two parts with a stand between them.
          const moves = r.mini.slice(1).map((x, i) => x - r.mini[i]).filter((d) => Math.abs(d) > 0.05);
          expect(moves.length, `${name}: the miniature moved`).toBeGreaterThan(3);
          const dir = Math.sign(r.mini[r.mini.length - 1] - r.mini[0]);
          expect({ name, against: moves.filter((d) => Math.sign(d) !== dir).length }).toEqual({ name, against: 0 });
          const firstMove = r.mini.findIndex((x, i) => i > 0 && Math.abs(x - r.mini[i - 1]) > 0.05);
          let lastMove = -1;
          for (let i = r.mini.length - 1; i > 0; i--) {
            if (Math.abs(r.mini[i] - r.mini[i - 1]) > 0.05) {
              lastMove = i;
              break;
            }
          }
          const stands = r.mini.slice(firstMove, lastMove + 1).filter((x, i, a) => i > 0 && Math.abs(x - a[i - 1]) <= 0.05).length;
          expect({ name, stands: stands > 4 }).toEqual({ name, stands: false });
        }
        expect(wentOn).toBe(order.length);
      } finally {
        await app.close();
      }
    },
    TEST_TIMEOUT_MS,
  );
});
