/**
 * at0975-flow-swipe-recorded-release.test.ts — the user's own recorded
 * swipes, replayed event for event, carry the strip on to a stop at once,
 * with no wait and no second surge.
 *
 * ## What this proves
 *
 * A slight swipe over a card, as the user makes it, is a few fingers'
 * deltas — 12 to 50 px, much of it inside the 16 px hump — and then several
 * hundred px of macOS momentum. The deck used to read the hand's speed from
 * the fingers alone, which under-read it by half, and launched the release
 * slide at that crawl over its longest length: the strip stood almost still
 * after the lift and then went, the pause the user saw. A flick whose
 * fingers never cleared the hump did nothing at all, its momentum swallowed.
 * Now a swipe that is moving the strip hands over to the slide at the lift,
 * at the hand's own speed, and a slide that must still gather speed does so
 * at once. A lift inside the hump reads the momentum's first frames, and a
 * real flick is thrown one stop at the momentum's speed.
 *
 * A swipe has a threshold (`flowReleaseStop`): the strip lands on the stop
 * nearest where the hand's speed would have carried it, so a move short of
 * that goes back. Recorded #5 is the edge of it: 12 px of fingers and a
 * momentum that would carry a little past halfway. It may land on either
 * stop, and is held to landing on one, and to moving without a pause when
 * it moves.
 *
 * Each train in `flow-swipe-recorded-trains.ts` was recorded from the
 * user's release deck and replays on its own clock (`nativeScroll`'s
 * per-step `atMs`). The host's frame meter samples card A's container on
 * every display tick from before the swipe to after the land, and the
 * reading is the motion the eye gets:
 *
 * - the strip lands on a stop, and for every train but the borderline
 *   one, a stop other than the one it left;
 * - its fastest stretch comes soon after it first moves — a slide that
 *   creeps out and gathers speed peaks a quarter second later;
 * - from the lift to the land it never stands still longer than three
 *   display periods, two still ticks — the most a shell frame at 60 Hz
 *   leaves between moves on a 120 Hz display. A flick whose fingers never
 *   cleared the hump starts from a strip at rest, and may take the 50 ms
 *   the deck allows itself to read the momentum that makes it a flick;
 * - after its peak it only slows, give or take a tick's jitter.
 *
 * The meter's clock starts at arming and the train's at its first event, a
 * few ms later, so the train's own lift time places the lift on the meter's
 * clock near enough: a pause of the hand before it lifts is the hand's, and
 * the strip rightly stands for it.
 *
 * ## The fixture
 *
 * at0454's flow deck (`flow-swipe-fixture.ts`), swiped over the second
 * card, where the user swiped. The events route through WindowServer to the
 * frontmost window: `foreground: true`.
 *
 * @foreground activation
 * @covers tugdeck/src/lib/imposer-motion.ts
 * @covers tugdeck/src/components/chrome/settle-engine.ts
 */

import { describe, expect, test } from "bun:test";

import { launchTugApp, note } from "./_harness";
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
import { RECORDED_TRAINS, recordedSteps, type RecordedTrain } from "./flow-swipe-recorded-trains";

type App = Awaited<ReturnType<typeof launchTugApp>>;

const paneCenterJS = (paneId: string): string => `(function () {
  var r = document.querySelector('.tug-pane[data-pane-id="${paneId}"]').getBoundingClientRect();
  return { x: Math.round(r.left + r.width / 2), y: Math.round(r.top + r.height / 2) };
})()`;

/** Ticks a speed is averaged over, so one late or doubled tick is not read as a surge. */
const SPAN_TICKS = 3;
/** The latest the strip's fastest stretch may come after it first moves, ms. */
const PEAK_WITHIN_MS = 150;
/** The longest the strip may stand still after the lift, in display periods. */
const STILL_PERIODS = 3;
/** The hump (`FLOW_WHEEL_HUMP_PX`): fingers that moved less never moved the
 *  strip, so their lift is a standing start, not a pause in a motion. */
const HUMP_PX = 16;
/** The longest a standing start may wait to read the momentum that makes it
 *  a flick, ms: the deck's own bound on that read (`FLOW_WHEEL_COAST_MAX_MS`)
 *  and the trip to the screen. */
const STANDING_START_MS = 50 + 2 * 8.4;
/** How far, as a share of its peak, the strip may speed up again once slowing. */
const SURGE_SHARE = 0.25;

interface Motion {
  before: number;
  after: number;
  peakPxPerMs: number;
  peakAfterMoveMs: number;
  stillAfterLiftMs: number;
  periodMs: number;
  surgeShare: number;
}

async function replay(app: App, point: { x: number; y: number }, train: RecordedTrain): Promise<Motion> {
  const before = await flowOffset(app);
  const trainMs = train.rows[train.rows.length - 1][0];
  await app.hostFrames({ op: "arm", windowMs: trainMs + 1_000, layer: "A" });
  await app.nativeScroll(point, recordedSteps(train));
  await wait(700);
  const reading = (await app.hostFrames({ op: "read" })) as HostFrameReading;
  const after = await flowOffset(app);
  const s = (reading.samples ?? []).map((x) => ({ t: x.t, x: x.x }));
  if (process.env.TUG_AT0975_DUMP) {
    await Bun.write(`${process.env.TUG_AT0975_DUMP}/${train.name.replace(/\W+/g, "-")}.json`, JSON.stringify(s));
  }
  const finalX = s[s.length - 1].x;
  const travel = Math.abs(finalX - s[0].x);
  let first = 1;
  while (first < s.length && Math.abs(s[first].x - s[first - 1].x) <= 0.5) first++;
  // The last tenth of the travel is the slide braking into the stop, where
  // slow is right.
  let braking = s.length - 1;
  while (braking > first && Math.abs(finalX - s[braking - 1].x) <= travel * 0.1) braking--;
  const speeds: { t: number; v: number }[] = [];
  for (let i = Math.max(0, first - 1); i + SPAN_TICKS < s.length && i < braking; i++) {
    const dt = s[i + SPAN_TICKS].t - s[i].t;
    if (dt > 0) speeds.push({ t: s[i].t, v: Math.abs(s[i + SPAN_TICKS].x - s[i].x) / dt });
  }
  const peak = speeds.reduce((a, b) => (b.v > a.v ? b : a), { t: 0, v: 0 });
  const peakAt = speeds.findIndex((x) => x === peak);
  // The longest the strip stood between the lift and the land: from the lift,
  // or a move after it, to the next move. A tick that moves under half a
  // pixel stands. The land is the last two pixels, where an ease-out's ticks
  // are rightly under a pixel.
  const landed = s.findIndex((p, i) => i >= first && Math.abs(finalX - p.x) <= 2);
  let stillAfterLiftMs = 0;
  let lastMoveAt = train.liftAtMs;
  for (let i = Math.max(1, first); i < s.length && (landed < 0 || i <= landed); i++) {
    if (Math.abs(s[i].x - s[i - 1].x) < 0.5) continue;
    if (s[i].t > train.liftAtMs) stillAfterLiftMs = Math.max(stillAfterLiftMs, s[i].t - lastMoveAt);
    lastMoveAt = Math.max(lastMoveAt, s[i].t);
  }
  let runningMin = Infinity;
  let surge = 0;
  for (const x of speeds.slice(Math.max(0, peakAt))) {
    runningMin = Math.min(runningMin, x.v);
    surge = Math.max(surge, x.v - runningMin);
  }
  return {
    before,
    after,
    peakPxPerMs: peak.v,
    peakAfterMoveMs: first < s.length ? peak.t - s[first - 1].t : Infinity,
    stillAfterLiftMs,
    periodMs: reading.periodMs,
    surgeShare: peak.v > 0 ? surge / peak.v : 0,
  };
}

/** Trains recorded at the swipe threshold, which may land on either stop. */
const BORDERLINE = new Set(["recorded #5"]);

describe.skipIf(!SHOULD_RUN)("at0975 — the user's recorded swipes", () => {
  test(
    "each carries the strip on to a stop at once, never pausing and never surging",
    async () => {
      const app = await launchTugApp({ testName: "at0975-flow-swipe-recorded-release", foreground: true });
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
        // A page the shell has not yet told where its card stands claims no
        // swipe, so the first replay would move nothing: wait until every
        // card the point can come to stand over would claim one.
        for (const id of ["A", "B", "C", "D", "E"]) {
          await app.body(id).waitForCondition<boolean>(`window.__tugSwipeClaimable?.() === true`, { timeoutMs: 8_000 });
        }
        // One point for every replay: where the second card stands at the
        // first stop. The strip moves between replays, and whichever card is
        // under the point then takes the swipe, as one under the user's
        // fingers would. The verb activates the app on its first call; an
        // empty train pays that here so the first replay carries none of it.
        const point = await app.evalJS<{ x: number; y: number }>(paneCenterJS("p2"));
        await app.nativeScroll(point, []);
        // Activation settles a beat after the call; a replay inside it went
        // to no page.
        await wait(300);

        const results: [RecordedTrain, Motion][] = [];
        for (const train of RECORDED_TRAINS) results.push([train, await replay(app, point, train)]);

        for (const [train, m] of results) {
          note(
            `${train.name} (${train.what}; fingers ${train.fingerPx} px, momentum ${train.momentumPx} px): ` +
              `strip ${m.before} -> ${m.after}; peak ${m.peakPxPerMs.toFixed(2)} px/ms ` +
              `${m.peakAfterMoveMs.toFixed(0)} ms after it first moved; stood ${m.stillAfterLiftMs.toFixed(0)} ms at most ` +
              `after the lift (period ${m.periodMs.toFixed(1)} ms); surge ${(m.surgeShare * 100).toFixed(0)}% of peak`,
          );
        }
        for (const [train, m] of results) {
          const slots = m.after / SLOT_PITCH_PX;
          expect(Math.abs(slots - Math.round(slots)) * SLOT_PITCH_PX, `${train.name}: it landed on a stop`).toBeLessThanOrEqual(
            PIXEL_TOL,
          );
          // At the threshold a flick may stay; one that stayed drew no motion
          // to judge.
          if (BORDERLINE.has(train.name) && m.after === m.before) continue;
          expect(m.after, `${train.name}: the swipe moved the strip`).not.toBe(m.before);
          expect(m.peakAfterMoveMs, `${train.name}: the strip was at speed at once, not after a wait`).toBeLessThanOrEqual(
            PEAK_WITHIN_MS,
          );
          expect(m.stillAfterLiftMs, `${train.name}: it never stood still after the lift`).toBeLessThanOrEqual(
            Math.abs(train.fingerPx) < HUMP_PX ? STANDING_START_MS : STILL_PERIODS * m.periodMs + 1,
          );
          expect(m.surgeShare, `${train.name}: once slowing, it never surged again`).toBeLessThanOrEqual(SURGE_SHARE);
        }
      } finally {
        await app.close();
      }
    },
    TEST_TIMEOUT_MS,
  );
});
