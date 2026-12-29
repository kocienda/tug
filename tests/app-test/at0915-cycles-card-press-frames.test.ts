/**
 * at0915-cycles-card-press-frames.test.ts — a frame recording of three
 * kinds of press on the Cycles & Arcs card: one that grows the card into the
 * card below it, one that shrinks it back, and one with no room left to grow,
 * each made both by a map tile (which opens or closes its arc across the map
 * under the tile's row) and by
 * the cycle's header (its name line folds the cycle and its end chevron, a
 * ghost button, unfolds it, through the accordion's own animation).
 *
 * A press on the card can move three things, each in its own page and on its
 * own clock: the section the press opened or closed, which the card's page
 * animates; the card's page itself, which the host resizes; and the card's
 * frame on the rail, which the shell's settle carries. Whether a press reads
 * as one motion is whether those three start together, run together and stop
 * together, and no single reading can say that. So every reading is a frame
 * recording, taken passively by a `requestAnimationFrame` loop in each page,
 * armed before the press and timed from the press as the card's page saw it:
 *
 *   - in the card's page: the page's `innerHeight` (the host's resize), the
 *     height of the pressed cycle's whole section (its own motion, whether a
 *     line appears in one frame or the accordion animates it), the cycle's
 *     name line's top, and the scroller's `scrollTop`;
 *   - in the shell: the rect of each pane on the rail (the frame's motion).
 *
 * Each press's recording is reduced to when each motion starts and settles,
 * how many runs the frame moves in, the longest stall inside the frame's
 * motion, and the frame's last step before it lands, and noted beside the
 * raw frames. The fixture is at0915's: two cycles in a scratch project, the
 * card over Jots on the left rail at a third of the run, so a tall arc opened
 * does not fit at the card's rest and Jots has slack to give, until enough
 * arcs are open that it has none.
 *
 * Asserted for each press: it was recorded, with enough frames in both pages
 * to judge, and it did what it was for (the line or the cycle opened or
 * closed, or the frame had no room and did not move). And, for every press
 * that moves the frame, that it is one motion: the frame moves in one run,
 * with no stall inside it over a frame and a half and no snap at the land,
 * and the section in the card's page takes its end in one frame rather than
 * animating, since it is drawn under the host's picture of the card and the
 * frame's move is what shows it. The timings are noted beside the raw frames.
 *
 * Until 2026-12-23 the arc opened on a line under the map. It opens in the map
 * now ([B05] of `briefs/cycles-sidebar-switcher-brief.md`), and one motion is
 * asserted of it alone on its row and of a second opened on the same row,
 * which stands under the first in tile order.
 *
 * @family at0915-cycles-card
 * @motion
 * @covers tugdeck/src/components/arcs/arcs-card.tsx
 * @covers tugdeck/src/components/arcs/use-rail-fit.ts
 * @covers tugdeck/src/lib/rail-flux.ts
 * @covers tugdeck/src/components/tugways/cycle-surface/cycle-map-opening.tsx
 * @covers tugdeck/src/components/tugways/cycle-surface/cycle-rail.tsx
 * @covers tugdeck/src/components/tugways/tug-accordion.tsx
 * @covers tugdeck/src/components/tugways/tug-accordion.css
 */

import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { realpathSync } from "node:fs";
import { resolve } from "node:path";

import { launchTugApp, note, type App, type BodyApp } from "./_harness";
import { kindBody } from "./_harness/card-reach";
import { mkSeededTugbank, rmTempTugbank } from "./_harness/tugbank-helpers";
import {
  makeArcScratchRepo,
  rmArcScratchRepo,
  rmScratchSession,
  seedScratchSession,
  tugtool,
  type ArcScratchRepo,
} from "./arc-fixture";
import { restoreSettled } from "./overlay-fixture";

const SHOULD_RUN = process.env.TUGAPP_APP_TEST === "1";
const TEST_TIMEOUT_MS = 180_000;

const SID = "a7c0d1ea-0000-4000-8000-000000000953";
const SIDE = "left";
const MEMBERS = ["dashes", "jots"] as const;
const RAIL_WIDTH = 420;
/** How long a recording runs: past any press's settle, ended by the loop itself. */
const RECORD_MS = 900;
/** How long the rail must stand unchanged, after the settle clears, to count as still. */
const STILL_MS = 150;
/** A move of this much or less, in px, is rounding, never a motion. */
const STEP_PX = 0.5;

/** The longest stall a frame's move may have inside it: a frame and a half at 60 Hz. */
const STALL_MS = 25;

/** The largest last step a frame may take into its land, which a snap would exceed. */
const LAND_STEP_PX = 4;

/** One frame at 60 Hz. */
const FRAME_PERIOD_MS = 1000 / 60;

/** The longest interval between two frames inside a move: one dropped frame, never two. */
const LONGEST_FRAME_MS = 42;

/**
 * How many samples after the press stand between where `values` started and
 * where they ended: none, when the change was taken in one step rather than
 * animated. Read from values, not times, because the recorder's frame reads
 * before a hold set in the same frame does.
 */
function betweenCount(values: readonly number[], times: readonly number[]): number {
  const first = times.findIndex((t) => t >= 0);
  if (first < 0) return 0;
  const from = values[Math.max(0, first - 1)]!;
  const to = values[values.length - 1]!;
  const lo = Math.min(from, to) + STEP_PX;
  const hi = Math.max(from, to) - STEP_PX;
  return values.slice(first).filter((v) => v > lo && v < hi).length;
}

/** A press that moves the frame is one motion: one run, no stall, no snap, and the section never animates in its page. */
function expectOneMotion(reading: PressReading, label: string): void {
  expect(reading.frame.start, `${label}: the frame moved`).not.toBeNull();
  expect(reading.frame.runs, `${label}: the frame moves in one run`).toBe(1);
  expect(reading.frame.longestStallMs, `${label}: no stall inside the frame's move`).toBeLessThanOrEqual(STALL_MS);
  expect(reading.frame.longestFrameMs, `${label}: no gap over one frame inside the frame's move`).toBeLessThanOrEqual(LONGEST_FRAME_MS);
  expect(reading.frame.lastStepPerFramePx, `${label}: no snap at the land`).toBeLessThanOrEqual(LAND_STEP_PX);
  expect(reading.section.between, `${label}: the section takes its end in one step, under the frame's move, never animating`).toBe(0);
}

const CARD = ".arcs-section";
const surfaceOf = (cycleId: string): string => `${CARD} [data-slot="cycle-surface"][data-cycle="${cycleId}"]`;
const pinOf = (cycleId: string): string => `${surfaceOf(cycleId)} > .tug-accordion-header`;
const tileOf = (cycleId: string, n: number): string =>
  `${surfaceOf(cycleId)} [data-slot="cycle-map"] .cycle-map-tile[data-key="e${n}"]`;
const entryOf = (cycleId: string, n: number): string =>
  `${surfaceOf(cycleId)} [data-slot="cycle-surface-asset"][data-asset="e${n}"]`;

const CHECKOUT = realpathSync(resolve(import.meta.dir, "..", ".."));

let scratch: ArcScratchRepo | null = null;
let fixtureDir = "";
let cycleA = "";

const projectDir = (): string => scratch?.repo ?? "";

const run = (args: string[], stdin?: string): string =>
  tugtool(args, {
    cwd: projectDir(),
    binaryRoot: scratch?.cli.binaryRoot,
    env: { ...scratch?.cli.env, TUG_SESSION_ID: SID },
    stdin,
  }).trim();

const BRIEF = (n: number): string =>
  `# Brief ${n}\n\nEntry ${n} of a cycle tall enough that an opened entry does not fit at the card's rest.\n`;
const NOTE =
  "Wait for the review of the earlier entry, then read its findings again, and only then start on this one, which leans on every one of them.";

function makeCycle(name: string, briefs: readonly string[]): string {
  const id = run(["cycle", "create", "--name", name]);
  const recorded = run(["sketch", "record"], `# Sketch\n\n${name}: record a press frame by frame.\n`);
  run(["cycle", "add-sketch", id, recorded.split(/\s+/)[1] ?? ""]);
  briefs.forEach((brief, i) => {
    run(["cycle", "add-entry", id, "--brief", brief, "--from", "A", ...(i > 0 ? ["--wait", String(i), "--note", NOTE] : [])]);
  });
  return id;
}

beforeAll(() => {
  if (!SHOULD_RUN) return;
  scratch = makeArcScratchRepo({
    prefix: "at0915-frames",
    checkout: CHECKOUT,
    files: Object.fromEntries([1, 2, 3, 4, 5, 6, 7, 8, 9, 10].map((n) => [`briefs/b${n}.md`, BRIEF(n)])),
  });
  fixtureDir = seedScratchSession(projectDir(), SID);
  cycleA = makeCycle("at0915-frames first", [1, 2, 3, 4, 5, 6, 7, 8].map((n) => `briefs/b${n}.md`));
  makeCycle("at0915-frames second", ["briefs/b9.md", "briefs/b10.md"]);
});

afterAll(() => {
  if (!SHOULD_RUN) return;
  rmArcScratchRepo(scratch);
  rmScratchSession(fixtureDir);
});

/** A Session card on the deck and two cards on the left rail, the Arcs card over Jots at a third of the run. */
function deckShape() {
  const pane = (id: string, cardId: string, title: string) => ({
    id,
    position: { x: 0, y: 0 },
    size: { width: RAIL_WIDTH, height: 900 },
    cardIds: [cardId],
    activeCardId: cardId,
    title,
    acceptsFamilies: [],
  });
  return {
    cards: [
      { id: "A", componentId: "session", title: "Session", closable: true },
      { id: "D", componentId: "dashes", title: "Arcs", closable: true },
      { id: "J", componentId: "jots", title: "Jots", closable: true },
    ],
    panes: [
      {
        id: "p1",
        position: { x: 40, y: 40 },
        size: { width: 900, height: 680 },
        cardIds: ["A"],
        activeCardId: "A",
        title: "",
        acceptsFamilies: ["maker"],
      },
      pane("pArcs", "D", "Arcs"),
      pane("pJots", "J", "Jots"),
    ],
    activePaneId: "p1",
    imposition: {
      kind: "three-up",
      sidebars: { dashes: { side: SIDE }, jots: { side: SIDE } },
      rails: { [SIDE]: { order: [...MEMBERS], shares: { dashes: 1, jots: 2 } } },
    },
    hasFocus: true,
  };
}

interface Rect {
  top: number;
  height: number;
}
type Rail = Record<string, Rect>;

const RAIL_READ = `(function () {
  var out = {};
  document.querySelectorAll('.tug-pane[data-rail-side="${SIDE}"]').forEach(function (el) {
    var r = el.getBoundingClientRect();
    out[el.getAttribute("data-rail-member")] = { top: Math.round(r.top * 10) / 10, height: Math.round(r.height * 10) / 10 };
  });
  return out;
})()`;

/** One frame in the card's page. */
interface CardFrame {
  t: number;
  /** The page's height: what the host's resize moves. */
  page: number;
  /** The pressed cycle's section's height, or -1 while it is not in the page: the section's own motion. */
  section: number;
  /** The pressed cycle's name line's top in the page. */
  pin: number;
  scrollTop: number;
}

/** One frame in the shell. */
interface RailFrame {
  t: number;
  members: Rail;
}

/** Arm both recorders before the press: the card's page, timed from its first pointerdown or click, and the shell, on epoch time. */
async function arm(app: App, card: BodyApp, section: string, pin: string): Promise<void> {
  await card.evalJS<boolean>(`(function () {
  const rec = { t0: null, samples: [], stop: false };
  window.__pressRec = rec;
  const mark = () => { if (rec.t0 === null) rec.t0 = performance.now(); };
  document.addEventListener("pointerdown", mark, { capture: true, once: true });
  document.addEventListener("click", mark, { capture: true, once: true });
  const start = performance.now();
  const round = (n) => Math.round(n * 10) / 10;
  const frame = () => {
    if (rec.stop) return;
    const now = performance.now();
    const section = document.querySelector(${JSON.stringify(section)});
    const pin = document.querySelector(${JSON.stringify(pin)});
    const root = document.querySelector(${JSON.stringify(CARD)});
    rec.samples.push({
      at: now,
      page: window.innerHeight,
      section: section ? round(section.getBoundingClientRect().height) : -1,
      pin: pin ? round(pin.getBoundingClientRect().top) : -1,
      scrollTop: root ? round(root.scrollTop) : -1,
    });
    if (now - start < ${RECORD_MS + 1000}) requestAnimationFrame(frame);
  };
  requestAnimationFrame(frame);
  return true;
})()`);
  await app.evalJS<boolean>(`(function () {
  const rec = { samples: [], stop: false };
  window.__railPressRec = rec;
  const start = performance.now();
  const frame = () => {
    if (rec.stop) return;
    const now = performance.now();
    rec.samples.push({ at: performance.timeOrigin + now, members: ${RAIL_READ} });
    if (now - start < ${RECORD_MS + 1000}) requestAnimationFrame(frame);
  };
  requestAnimationFrame(frame);
  return true;
})()`);
}

/** Stop both recorders and return their frames, each timed from the press. */
async function collect(app: App, card: BodyApp): Promise<{ card: CardFrame[]; rail: RailFrame[] }> {
  const raw = await card.evalJS<{ t0: number | null; origin: number; samples: Array<Omit<CardFrame, "t"> & { at: number }> }>(
    `(function () { const rec = window.__pressRec; rec.stop = true; return { t0: rec.t0, origin: performance.timeOrigin, samples: rec.samples }; })()`,
  );
  expect(raw.t0, "the card's page saw the press").not.toBeNull();
  const t0 = raw.t0 as number;
  const pressAt = raw.origin + t0;
  const cardFrames = raw.samples.map(({ at, ...s }) => ({ t: Math.round((at - t0) * 10) / 10, ...s }));
  const railRaw = await app.evalJS<Array<{ at: number; members: Rail }>>(
    `(function () { const rec = window.__railPressRec; rec.stop = true; return rec.samples; })()`,
  );
  const rail = railRaw.map((s) => ({ t: Math.round((s.at - pressAt) * 10) / 10, members: s.members }));
  return { card: cardFrames, rail };
}

/** The shell's settle over, and the rail standing still for {@link STILL_MS}. */
async function railSettled(app: App): Promise<void> {
  await app.waitForCondition<boolean>(`document.querySelector("[data-imposer-settling]") === null`, { timeoutMs: 8_000 });
  await app.evalJS<boolean>(`(window.__railStill = null, true)`);
  await app.waitForCondition<boolean>(
    `(() => {
       const now = JSON.stringify(${RAIL_READ});
       const at = performance.now();
       const s = window.__railStill;
       if (!s || s.last !== now) { window.__railStill = { last: now, since: at }; return false; }
       return at - s.since >= ${STILL_MS};
     })()`,
    { timeoutMs: 8_000 },
  );
}

/** When a series of values first moves after the press, and when it last moved: ms since the press, or null. */
function span(times: readonly number[], values: readonly number[]): { start: number | null; settle: number | null } {
  let start: number | null = null;
  let settle: number | null = null;
  for (let i = 1; i < values.length; i++) {
    if (times[i]! < 0) continue;
    if (Math.abs(values[i]! - values[i - 1]!) > STEP_PX) {
      if (start === null) start = times[i]!;
      settle = times[i]!;
    }
  }
  return { start, settle };
}

/** What one press's recording says, reduced. */
interface PressReading {
  frames: { card: number; rail: number };
  /** The section's own motion in the card's page. */
  section: { start: number | null; settle: number | null; between: number };
  /** The host's resize of the card's page. */
  page: { start: number | null; settle: number | null; from: number; to: number };
  /** The card's frame on the rail. */
  frame: {
    start: number | null;
    settle: number | null;
    from: number;
    to: number;
    runs: number;
    longestStallMs: number;
    /** The longest interval between two samples inside the move: a dropped frame shows here. */
    longestFrameMs: number;
    lastStepPx: number;
    /** The last step over the frames it spanned, so a dropped frame is not read as a snap. */
    lastStepPerFramePx: number;
  };
  /** The pressed name line's motion in the page, which a scroll or a page move shows. */
  pin: { start: number | null; settle: number | null };
  scroll: { start: number | null; settle: number | null };
  /** The card below. */
  jots: { start: number | null; settle: number | null };
}

function reduce(rec: { card: CardFrame[]; rail: RailFrame[] }): PressReading {
  const ct = rec.card.map((s) => s.t);
  const rt = rec.rail.map((s) => s.t);
  const heights = rec.rail.map((s) => s.members.dashes?.height ?? NaN);
  const frame = span(rt, heights);
  // Runs and stalls inside the frame's motion: a run is a stretch moving one
  // way, and a stall is time between two moving frames with none between.
  let runs = 0;
  let direction = 0;
  let longestStallMs = 0;
  let lastMoveAt: number | null = null;
  let lastStepPx = 0;
  let lastStepPerFramePx = 0;
  let longestFrameMs = 0;
  for (let i = 1; i < heights.length; i++) {
    if (rt[i]! >= 0 && frame.start !== null && frame.settle !== null && rt[i]! > frame.start && rt[i]! <= frame.settle) {
      longestFrameMs = Math.max(longestFrameMs, rt[i]! - rt[i - 1]!);
    }
    if (rt[i]! < 0) continue;
    const d = heights[i]! - heights[i - 1]!;
    if (Math.abs(d) <= STEP_PX) continue;
    const sign = Math.sign(d);
    if (sign !== direction) runs += 1;
    direction = sign;
    if (lastMoveAt !== null) longestStallMs = Math.max(longestStallMs, rt[i]! - lastMoveAt - (rt[i]! - rt[i - 1]!));
    lastMoveAt = rt[i]!;
    lastStepPx = Math.round(Math.abs(d) * 10) / 10;
    lastStepPerFramePx = Math.round((Math.abs(d) / Math.max(1, Math.round((rt[i]! - rt[i - 1]!) / FRAME_PERIOD_MS))) * 10) / 10;
  }
  const before = (xs: readonly number[], ts: readonly number[]): number => {
    const i = ts.findIndex((t) => t >= 0);
    return xs[Math.max(0, i - 1)] ?? NaN;
  };
  return {
    frames: { card: rec.card.length, rail: rec.rail.length },
    section: { ...span(ct, rec.card.map((s) => s.section)), between: betweenCount(rec.card.map((s) => s.section), ct) },
    page: {
      ...span(ct, rec.card.map((s) => s.page)),
      from: before(rec.card.map((s) => s.page), ct),
      to: rec.card[rec.card.length - 1]?.page ?? NaN,
    },
    frame: {
      ...frame,
      from: before(heights, rt),
      to: heights[heights.length - 1] ?? NaN,
      runs,
      longestStallMs: Math.round(longestStallMs * 10) / 10,
      lastStepPx,
      lastStepPerFramePx,
      longestFrameMs: Math.round(longestFrameMs),
    },
    pin: span(ct, rec.card.map((s) => s.pin)),
    scroll: span(ct, rec.card.map((s) => s.scrollTop)),
    jots: span(rt, rec.rail.map((s) => s.members.jots?.height ?? NaN)),
  };
}

/** Press `selector` with both recorders running, wait out the motion, and hand back the recording and its reading. */
async function record(
  app: App,
  card: BodyApp,
  selector: string,
  section: string,
  pin: string,
  label: string,
): Promise<PressReading> {
  await arm(app, card, section, pin);
  await card.click(selector);
  await new Promise<void>((r) => setTimeout(r, RECORD_MS));
  await railSettled(app);
  const rec = await collect(app, card);
  const reading = reduce(rec);
  note(`at0915-frames ${label} reading`, JSON.stringify(reading));
  note(`at0915-frames ${label} card frames`, JSON.stringify(rec.card.filter((s) => s.t >= -40 && s.t < 900)));
  note(`at0915-frames ${label} rail frames`, JSON.stringify(rec.rail.filter((s) => s.t >= -40 && s.t < 900)));
  expect(reading.frames.card, `${label}: only ${reading.frames.card} card frames; a covered harness window stalls requestAnimationFrame`).toBeGreaterThanOrEqual(20);
  expect(reading.frames.rail, `${label}: only ${reading.frames.rail} rail frames; a covered harness window stalls requestAnimationFrame`).toBeGreaterThanOrEqual(20);
  return reading;
}

describe.skipIf(!SHOULD_RUN)("AT0915: a press on the Cycles & Arcs card, recorded frame by frame", () => {
  test(
    "a press that grows the card, one that shrinks it, and one with no room are each recorded in both pages",
    async () => {
      const tugbankPath = mkSeededTugbank([]);
      const app = await launchTugApp({
        testName: "at0915-cycles-card-press-frames",
        env: { TUGBANK_PATH: tugbankPath, TUG_DATA_DIR: scratch?.dataRoot ?? "" },
      });
      try {
        await app.seedDeckState({ state: deckShape(), focusCardId: "A" });
        await app.waitForCondition<boolean>(
          `(typeof window.__tug !== "undefined") && window.__tug.assertHostRootRegistered("A")`,
          { timeoutMs: 30_000 },
        );
        await app.waitForCondition<boolean>(
          `document.querySelectorAll('.tug-pane[data-rail-side="${SIDE}"]').length === 2`,
          { timeoutMs: 15_000 },
        );
        await app.spawnSessionResume("A", { tugSessionId: SID, projectDir: projectDir() });
        await app.awaitEngineReady("A", { timeoutMs: 30_000 });
        await restoreSettled(app, "A");
        const card = kindBody(app, "dashes");
        await card.waitForCondition<boolean>(
          `document.querySelectorAll(${JSON.stringify(`${CARD} [data-slot="cycle-surface"]`)}).length === 2 &&
           document.querySelectorAll(${JSON.stringify(tileOf(cycleA, 1))}).length === 1`,
          { timeoutMs: 30_000 },
        );
        await railSettled(app);
        note("at0915-frames at rest", await app.evalJS<string>(`JSON.stringify(${RAIL_READ})`));
        const timing = await card.evalJS<string>(
          `getComputedStyle(document.documentElement).getPropertyValue("--tug-timing")`,
        );
        note("at0915-frames --tug-timing", timing);

        const openArcs = (): Promise<number> =>
          card.evalJS<number>(`document.querySelectorAll(${JSON.stringify(`${surfaceOf(cycleA)} [data-slot="cycle-map-under"]`)}).length`);
        /** Where an arc stands open: its tile, what it opened to, and the row of tiles below, in the page. */
        interface Placed {
          tileTop: number;
          tileFoot: number;
          top: number;
          foot: number;
          right: number;
          joined: boolean;
          below: number | null;
        }
        const placed = (n: number): Promise<Placed> =>
          card.evalJS<Placed>(`(() => {
            const map = document.querySelector(${JSON.stringify(`${surfaceOf(cycleA)} [data-slot="cycle-map"]`)});
            const tile = map.querySelector('.cycle-map-tile[data-key="e${n}"]').getBoundingClientRect();
            const frame = map.querySelector('[data-slot="cycle-map-under"][data-key="e${n}"] [data-slot="cycle-map-under-frame"]').getBoundingClientRect();
            const join = map.querySelector('.cycle-map-under-join[data-join="${n}"]').getBoundingClientRect();
            const next = Array.from(map.querySelectorAll(".cycle-map-tile:not([data-standalone])")).map((el) => el.getBoundingClientRect().top).filter((top) => top > tile.bottom);
            return {
              tileTop: Math.round(tile.top), tileFoot: Math.round(tile.bottom), top: Math.round(frame.top), foot: Math.round(frame.bottom),
              right: Math.round(map.getBoundingClientRect().right - frame.right),
              joined: Math.abs(join.top - tile.bottom) <= 1 && Math.abs(join.bottom - frame.top) <= 1 && join.left > tile.left && join.right < tile.right,
              below: next.length > 0 ? Math.round(Math.min(...next)) : null,
            };
          })()`);

        // 1. Grow: a tile press opens a tall arc that does not fit at rest.
        const section = surfaceOf(cycleA);
        const pin = pinOf(cycleA);
        const grow = await record(app, card, tileOf(cycleA, 3), section, pin, "grow");
        expect(await openArcs(), "grow: the arc opened in the map").toBe(1);
        const alone = await placed(3);
        note("at0915-frames one arc open", JSON.stringify(alone));
        expect(alone.top - alone.tileFoot, "grow: directly under its tile").toBeLessThanOrEqual(10);
        expect(alone.joined, "grow: and joined to it").toBe(true);
        expect(alone.right, "grow: across the card's full width").toBeLessThanOrEqual(1);
        expect(alone.below ?? 0, "grow: the next row of tiles stands below it").toBeGreaterThan(alone.foot);
        expect(grow.frame.to, "grow: the frame grew").toBeGreaterThan(grow.frame.from + STEP_PX);
        expectOneMotion(grow, "grow");

        // 2. Shrink: the same tile again closes it.
        const shrink = await record(app, card, tileOf(cycleA, 3), section, pin, "shrink");
        expect(await openArcs(), "shrink: the arc closed").toBe(0);
        expect(shrink.frame.to, "shrink: the frame shrank").toBeLessThan(shrink.frame.from - STEP_PX);
        expectOneMotion(shrink, "shrink");

        // 3. The same two through the accordion's own animation: a press on
        // the name line folds the cycle to that line, and a press on the
        // header's end chevron, a ghost button of its own, unfolds it: the
        // chevron's press is the same one motion as the line's.
        const nameLine = `${pin} [data-slot="cycle-surface-project"]`;
        const endChevron = `${pin} > [data-slot="tug-accordion-end-chevron"]`;
        const folded = (): Promise<number> =>
          card.evalJS<number>(`document.querySelectorAll(${JSON.stringify(`${section} [data-slot="cycle-map"]`)}).length`);
        const fold = await record(app, card, nameLine, section, pin, "fold");
        await card.waitForCondition<boolean>(`document.querySelectorAll(${JSON.stringify(`${section} [data-slot="cycle-map"]`)}).length === 0`, { timeoutMs: 5_000 });
        expect(fold.section.start, "fold: the section moved in the card's page").not.toBeNull();
        expectOneMotion(fold, "fold");
        const unfold = await record(app, card, endChevron, section, pin, "unfold");
        expect(await folded(), "unfold: the cycle's map is back").toBe(1);
        expect(unfold.section.start, "unfold: the section moved in the card's page").not.toBeNull();
        expectOneMotion(unfold, "unfold");

        // 4. No room: open arcs until a press leaves the frame where it
        // stood, because the card below is at its least.
        let noRoom: PressReading | null = null;
        let noRoomEntry = 0;
        for (const n of [3, 4, 5, 6, 7, 8]) {
          const reading = await record(app, card, tileOf(cycleA, n), section, pin, `open e${n}`);
          if (n === 4) {
            // Two on one row: the second stands under the first, whole.
            const [first, second] = [await placed(3), await placed(4)];
            note("at0915-frames two arcs open on one row", JSON.stringify({ first, second }));
            expect(second.tileTop, "two on a row: the tiles share it").toBe(first.tileTop);
            expect(second.top, "two on a row: the second stands under the first").toBeGreaterThan(first.foot);
            expect(second.joined, "two on a row: its join runs to its own tile").toBe(true);
            expect(second.below ?? 0, "two on a row: the next row stands below both").toBeGreaterThan(second.foot);
            expectOneMotion(reading, "two on a row");
          }
          if (Math.abs(reading.frame.to - reading.frame.from) <= STEP_PX && reading.frame.start === null) {
            noRoom = reading;
            noRoomEntry = n;
            note("at0915-frames no room is the press on", `e${n}`);
            break;
          }
        }
        expect(noRoom, "no room: some press opened an arc with the frame left where it stood").not.toBeNull();
        expect(
          await card.evalJS<number>(`document.querySelectorAll(${JSON.stringify(entryOf(cycleA, noRoomEntry))}).length`),
          "no room: the press opened its arc",
        ).toBe(1);
      } finally {
        await app.close();
        rmTempTugbank(tugbankPath);
      }
    },
    TEST_TIMEOUT_MS,
  );
});
