/**
 * at0915-cycles-card-click-then-adjust.test.ts — click, then adjust, on the
 * Cycles & Arcs card, which takes its height from the cards it shares a rail
 * with.
 *
 * A press inside the card never moves a member of its rail for a beat; then
 * the card makes one movement to the height that shows what the press
 * opened, growing into the card below it, and back to the rail's division
 * when that closes. The height is a passing ask of the shell and is never
 * written to the stored shares; a sash the hand drags drops it, and no beat
 * that no press started moves a seam. With several cycles on the card, two
 * presses inside one beat end in one movement, sized for the cycle last
 * pressed. Every reading is taken frame by frame: a recorder in the shell
 * page reads every member's pane rect, and one in the card's page reads its
 * scroller (`cycle-adjust-probe.ts`).
 *
 * The rail is two cards on the left: the Cycles & Arcs card over Jots, with
 * the Arcs card given a third of the run, so an opened entry, led to the top
 * under its cycle's pin, does not fit at its rest and Jots has slack to give:
 * each entry but the first carries a note long enough to make its opened row
 * tall. Two cycles are written through
 * `tugtool cycle` in a scratch project by a spawned session: the first with
 * a sketch and three entries, the second with a sketch and two. The view is
 * seeded at All.
 *
 *   1. Open: a press on entry 3's tile in the first cycle. For every frame
 *      inside the beat each member's rect is what it was; then the Arcs pane
 *      grows in one run while its top holds, Jots moves no earlier than it,
 *      and after the movement the opened row stands inside the card's
 *      scroller, just under its cycle's pin, with the rows above it scrolled
 *      out of sight. The stored shares are what they were.
 *   2. Close: a second press on the same tile. Nothing moves for the beat,
 *      then every member returns to within a pixel of its pre-press rect,
 *      and the shares are still what they were.
 *   3. The view: a tile press in All leaves the view All.
 *   4. Two cycles: a press in the first cycle and, inside the beat, one in
 *      the second end in one movement, after which the second cycle's opened
 *      row stands inside the scroller. Two more presses close them.
 *   5. The hand wins: after an adjustment, a sash drag on the rail commits
 *      shares from where the panes stand, a press-free beat moves no seam,
 *      and closing the row leaves the rail where the hand put it.
 *   6. The strip: in the Pending view, which draws a strip in the map's
 *      place, a press on an entry's tile leads its opened row to just under
 *      its cycle's pin, never beneath it, and the card stands no lower than
 *      the hand's division. The change of view itself fits: a beat after it
 *      the card shows everything it holds, or has grown toward the room its
 *      rail has, and stands no lower than the hand's division.
 *
 * @motion
 * @covers tugdeck/src/components/arcs/arcs-card.tsx
 * @covers tugdeck/src/components/tugways/cycle-surface/cycle-adjust.ts
 * @covers tugdeck/src/components/tugways/cycle-surface/cycle-adjust-model.ts
 * @covers tugdeck/src/body/body-card-deck.ts
 * @covers tugdeck/src/lib/body-shell.ts
 * @covers tugdeck/src/deck-store-selectors.ts
 * @covers tugdeck/src/lib/layout-imposer.ts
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
import {
  armAdjustRecorder,
  awaitAdjusted,
  collectAdjustSamples,
  expectFrames,
  expectOneMovement,
  pageBeatMs,
  type AdjustSample,
} from "./cycle-adjust-probe";
import { restoreSettled } from "./overlay-fixture";

const SHOULD_RUN = process.env.TUGAPP_APP_TEST === "1";
const TEST_TIMEOUT_MS = 180_000;

const SID = "a7c0d1ea-0000-4000-8000-000000000915";
const SIDE = "left";
const MEMBERS = ["dashes", "jots"] as const;
const RAIL_WIDTH = 420;
/** Geometry tolerance, in px: sub-pixel rounding, never a real disagreement. */
const EPSILON = 1;
/** Room past the settle attribute clearing for the tween's own tail. */
const SETTLE_TAIL_MS = 600;
/** How far down the sash travels: well past `EPSILON`, well inside Jots' slack. */
const DRAG_PX = 40;

const CARD = ".arcs-section";
const surfaceOf = (cycleId: string): string => `${CARD} [data-slot="cycle-surface"][data-cycle="${cycleId}"]`;
const wellOf = (cycleId: string): string => `${surfaceOf(cycleId)} .tug-cycle-surface-well`;
const tileOf = (cycleId: string, n: number): string => `${surfaceOf(cycleId)} .tug-cycle-map-tile[aria-label^="${n},"]`;
const entryOf = (cycleId: string, n: number): string =>
  `${surfaceOf(cycleId)} [data-slot="cycle-surface-asset"][data-asset="e${n}"]`;
const liveTileOf = (cycleId: string, n: number): string =>
  `${surfaceOf(cycleId)} .tug-cycle-surface-live-tile[data-entry="${n}"]`;
const VIEW_NOW = `${CARD} [data-slot="cycle-surface"] [role="radio"][data-state="active"]`;
const SEAM = `.tug-place-seam[data-rail-seam="${SIDE}:0"]`;

/** This checkout — the build under test. */
const CHECKOUT = realpathSync(resolve(import.meta.dir, "..", ".."));

let scratch: ArcScratchRepo | null = null;
let fixtureDir = "";
let cycleA = "";
let cycleB = "";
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

/** A note long enough that an opened entry carrying it stands taller than the card's rest. */
const NOTE =
  "Wait for the review of the earlier entry, then read its findings again, and only then start on this one, which leans on every one of them.";

/** A cycle with one sketch and `entries` entries, each after the first waiting on the one before. */
function makeCycle(name: string, briefs: readonly string[]): string {
  const id = run(["cycle", "create", "--name", name]);
  const recorded = run(["sketch", "record"], `# Sketch\n\n${name}: show an opened entry without scrolling.\n`);
  run(["cycle", "add-sketch", id, recorded.split(/\s+/)[1] ?? ""]);
  briefs.forEach((brief, i) => {
    run(["cycle", "add-entry", id, "--brief", brief, "--from", "A", ...(i > 0 ? ["--wait", String(i), "--note", NOTE] : [])]);
  });
  return id;
}

beforeAll(() => {
  if (!SHOULD_RUN) return;
  scratch = makeArcScratchRepo({
    prefix: "at0915",
    checkout: CHECKOUT,
    files: Object.fromEntries([1, 2, 3, 4, 5].map((n) => [`briefs/b${n}.md`, BRIEF(n)])),
  });
  fixtureDir = seedScratchSession(projectDir(), SID);
  cycleA = makeCycle("at0915 first", ["briefs/b1.md", "briefs/b2.md", "briefs/b3.md"]);
  cycleB = makeCycle("at0915 second", ["briefs/b4.md", "briefs/b5.md"]);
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

interface RailSample {
  /** Milliseconds since the press, as the two pages' epoch clocks agree on it. */
  t: number;
  members: Rail;
}

const RAIL_READ = `(function () {
  var out = {};
  document.querySelectorAll('.tug-pane[data-rail-side="${SIDE}"]').forEach(function (el) {
    var r = el.getBoundingClientRect();
    out[el.getAttribute("data-rail-member")] = { top: Math.round(r.top * 10) / 10, height: Math.round(r.height * 10) / 10 };
  });
  return out;
})()`;

/** Every member's pane rect, in the shell. */
const railRead = (app: App): Promise<Rail> => app.evalJS<Rail>(RAIL_READ);

/** The rail's stored shares, as the live store holds them. */
const railShares = (app: App): Promise<Record<string, number>> =>
  app.evalJS<Record<string, number>>(
    `(((window.tugdeck.diag.getDeckState().imposition.rails || {})["${SIDE}"] || {}).shares || {})`,
  );

/**
 * Start recording the rail's pane rects in the shell, before the press. Each
 * frame carries the epoch time, so it can be set against the press as the
 * card's page timed it.
 */
async function armRailRecorder(app: App, ms = 2500): Promise<void> {
  await app.evalJS<boolean>(`(function () {
  const rec = { samples: [], stop: false };
  window.__railRec = rec;
  const start = performance.now();
  const frame = () => {
    if (rec.stop) return;
    const now = performance.now();
    rec.samples.push({ at: performance.timeOrigin + now, members: ${RAIL_READ} });
    if (now - start < ${ms}) requestAnimationFrame(frame);
  };
  requestAnimationFrame(frame);
  return true;
})()`);
}

/** Stop the shell's recorder and hand its frames back, timed from the press the card's page saw. */
async function collectRailSamples(app: App, card: BodyApp): Promise<RailSample[]> {
  const pressAt = await card.evalJS<number | null>(
    `(function () { const rec = window.__cycleAdjustRec; return rec && rec.t0 !== null ? performance.timeOrigin + rec.t0 : null; })()`,
  );
  expect(pressAt, "the card's page saw the press").not.toBeNull();
  const raw = await app.evalJS<Array<{ at: number; members: Rail }>>(
    `(function () { const rec = window.__railRec; if (!rec) return []; rec.stop = true; return rec.samples; })()`,
  );
  return raw.map((s) => ({ t: Math.round((s.at - (pressAt as number)) * 10) / 10, members: s.members }));
}

const sameRect = (a: Rect | undefined, b: Rect | undefined, tol = 0.5): boolean =>
  a !== undefined && b !== undefined && Math.abs(a.top - b.top) <= tol && Math.abs(a.height - b.height) <= tol;

/** The beat held on the rail: every member's rect is its pre-press rect for every frame inside the beat. */
function expectRailHeld(samples: readonly RailSample[], beatMs: number, label: string): Rail {
  const before = samples.filter((s) => s.t < 0);
  const pre = (before[before.length - 1] ?? samples[0])?.members;
  expect(pre, `${label}: a frame before the press`).toBeDefined();
  const beat = samples.filter((s) => s.t >= 0 && s.t < beatMs);
  expect(beat.length, `${label}: frames inside the beat`).toBeGreaterThan(0);
  for (const s of beat) {
    for (const m of MEMBERS) {
      expect(sameRect(s.members[m], pre![m]), `${label}: ${m} at ${s.t} ms stands at ${JSON.stringify(pre![m])}`).toBe(true);
    }
  }
  return pre!;
}

/** The frame index of a member's first move from `pre`, or -1. */
function firstMove(samples: readonly RailSample[], pre: Rail, member: string): number {
  return samples.findIndex((s) => s.t >= 0 && !sameRect(s.members[member], pre[member]));
}

/**
 * One movement on the rail: the Arcs pane's height runs one way after the
 * press, its top holds, and Jots moves no earlier than it.
 */
function expectRailOneMovement(samples: readonly RailSample[], pre: Rail, label: string): void {
  const after = samples.filter((s) => s.t >= 0);
  const heights = after.map((s) => s.members.dashes?.height ?? NaN);
  let direction = 0;
  let runs = 0;
  for (let i = 1; i < heights.length; i++) {
    const d = heights[i]! - heights[i - 1]!;
    if (Math.abs(d) <= 0.5) continue;
    const sign = Math.sign(d);
    if (sign !== direction) runs += 1;
    direction = sign;
  }
  expect(runs, `${label}: the Arcs pane's height moved in ${runs} runs`).toBeLessThanOrEqual(1);
  for (const s of after) {
    expect(Math.abs((s.members.dashes?.top ?? NaN) - pre.dashes!.top), `${label}: the Arcs pane's top at ${s.t} ms`).toBeLessThanOrEqual(0.5);
  }
  const arcsAt = firstMove(samples, pre, "dashes");
  const jotsAt = firstMove(samples, pre, "jots");
  if (jotsAt >= 0) expect(jotsAt, `${label}: Jots moved before the Arcs pane started`).toBeGreaterThanOrEqual(arcsAt);
}

/**
 * The beat held in the card's page: its height is its pre-press height for
 * every frame inside the beat. The map's top is not read here, unlike the
 * shade's: on the card the press reveals the row under the pinned map at
 * once, by scrolling the card, so the map's top moves with that scroll.
 */
function expectCardHeldForBeat(samples: readonly AdjustSample[], beatMs: number, label: string): void {
  const before = samples.filter((s) => s.t < 0);
  const pre = before[before.length - 1] ?? samples[0];
  expect(pre, `${label}: a frame before the press`).toBeDefined();
  const beat = samples.filter((s) => s.t >= 0 && s.t < beatMs);
  expect(beat.length, `${label}: frames inside the beat`).toBeGreaterThan(0);
  for (const s of beat) {
    expect(Math.abs(s.height - pre!.height), `${label}: height at ${s.t} ms`).toBeLessThanOrEqual(0.5);
  }
}

/** The shell's settle over, and its tail. */
async function railSettled(app: App): Promise<void> {
  await app.waitForCondition<boolean>(`document.querySelector("[data-imposer-settling]") === null`, { timeoutMs: 8_000 });
  await new Promise<void>((r) => setTimeout(r, SETTLE_TAIL_MS));
}

/** Whether `selector`'s row stands wholly inside the card's scroller. */
const rowInView = (card: BodyApp, selector: string): Promise<boolean> =>
  card.evalJS<boolean>(
    `(() => {
       const root = document.querySelector(${JSON.stringify(CARD)});
       const row = document.querySelector(${JSON.stringify(selector)});
       if (!root || !row) return false;
       const box = root.getBoundingClientRect();
       const r = row.getBoundingClientRect();
       return r.top >= box.top - 1 && r.bottom <= box.bottom + 1;
     })()`,
  );

/** Press each of `selectors` in the card with both recorders running, and hand back both pages' frames once the movement is over. */
async function pressAndRecord(
  app: App,
  card: BodyApp,
  selectors: readonly string[],
  well: string,
  beatMs: number,
  label: string,
): Promise<{ card: Awaited<ReturnType<typeof collectAdjustSamples>>; rail: RailSample[] }> {
  await armRailRecorder(app);
  await armAdjustRecorder(card, { host: CARD, map: well, scroller: CARD });
  for (const selector of selectors) await card.click(selector);
  await awaitAdjusted(card, CARD, beatMs);
  await railSettled(app);
  const cardSamples = await collectAdjustSamples(card);
  const rail = await collectRailSamples(app, card);
  note(`at0915 ${label} card`, JSON.stringify(cardSamples.filter((s) => s.t < beatMs + 700)));
  note(`at0915 ${label} rail`, JSON.stringify(rail.filter((s) => s.t < beatMs + 700)));
  expectFrames(cardSamples);
  expect(rail.length, `only ${rail.length} rail frames sampled: a covered harness window stalls requestAnimationFrame`).toBeGreaterThanOrEqual(20);
  return { card: cardSamples, rail };
}

describe.skipIf(!SHOULD_RUN)("AT0915: the Cycles & Arcs card adjusts its rail a beat after a press", () => {
  test(
    "it holds the rail still for the beat, makes one movement into the card below, returns on close, and the hand's sash wins",
    async () => {
      const tugbankPath = mkSeededTugbank([{ domain: "dev.tugapp.cycle.view", key: "D", type: "string", value: "all" }]);
      const app = await launchTugApp({
        testName: "at0915-cycles-card-click-then-adjust",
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
        // A spawned session is what registers the scratch repo as a
        // workspace, so its cycles reach the card.
        await app.spawnSessionResume("A", { tugSessionId: SID, projectDir: projectDir() });
        await app.awaitEngineReady("A", { timeoutMs: 30_000 });
        await restoreSettled(app, "A");
        const card = kindBody(app, "dashes");
        await card.waitForCondition<boolean>(
          `document.querySelectorAll(${JSON.stringify(`${CARD} [data-slot="cycle-surface"]`)}).length === 2 &&
           document.querySelectorAll(${JSON.stringify(tileOf(cycleA, 3))}).length === 1`,
          { timeoutMs: 30_000 },
        );
        await railSettled(app);
        const beatMs = await pageBeatMs(card);

        const rest = await railRead(app);
        const sharesAtRest = await railShares(app);
        note("at0915 at rest", JSON.stringify({ rest, shares: sharesAtRest }));
        expect(rest.dashes!.top, "the Arcs card stands over Jots").toBeLessThan(rest.jots!.top);
        expect(sharesAtRest, "the seeded shares are the hand's division").toEqual({ dashes: 1, jots: 2 });

        // 1. Open.
        const opening = await pressAndRecord(app, card, [tileOf(cycleA, 3)], wellOf(cycleA), beatMs, "open");
        expectCardHeldForBeat(opening.card, beatMs, "open, in the card");
        expectOneMovement(opening.card, "open, in the card");
        const preOpen = expectRailHeld(opening.rail, beatMs, "open");
        expectRailOneMovement(opening.rail, preOpen, "open");
        const opened = await railRead(app);
        note("at0915 opened", JSON.stringify(opened));
        expect(opened.dashes!.height, "the Arcs pane grew").toBeGreaterThan(rest.dashes!.height + EPSILON);
        expect(opened.jots!.height, "into the card below it").toBeLessThan(rest.jots!.height - EPSILON);
        expect(await rowInView(card, entryOf(cycleA, 3)), "the opened row stands inside the card's scroller").toBe(true);
        // The opened row leads: it stands just under its cycle's pin, with
        // the sketch and the entries above it scrolled under the pin.
        await card.waitForCondition<boolean>(
          `(() => {
             const pin = document.querySelector(${JSON.stringify(`${surfaceOf(cycleA)} [data-slot="cycle-surface-pin"]`)});
             const row = document.querySelector(${JSON.stringify(entryOf(cycleA, 3))});
             if (!pin || !row) return false;
             return Math.abs(row.getBoundingClientRect().top - pin.getBoundingClientRect().bottom) <= 1.5;
           })()`,
          { timeoutMs: 5_000 },
        );
        expect(await railShares(app), "the stored shares are untouched").toEqual(sharesAtRest);

        // 3. The view: a tile press in All leaves the view All.
        expect(
          await card.evalJS<string | null>(`document.querySelector(${JSON.stringify(VIEW_NOW)})?.getAttribute("data-choice-value") ?? null`),
          "a tile press in All leaves the view All",
        ).toBe("all");

        // 2. Close.
        const closing = await pressAndRecord(app, card, [tileOf(cycleA, 3)], wellOf(cycleA), beatMs, "close");
        expectCardHeldForBeat(closing.card, beatMs, "close, in the card");
        expectOneMovement(closing.card, "close, in the card");
        const preClose = expectRailHeld(closing.rail, beatMs, "close");
        expectRailOneMovement(closing.rail, preClose, "close");
        const closed = await railRead(app);
        note("at0915 closed", JSON.stringify(closed));
        for (const m of MEMBERS) {
          expect(sameRect(closed[m], rest[m], EPSILON), `${m} is back at its rest ${JSON.stringify(rest[m])}, not ${JSON.stringify(closed[m])}`).toBe(true);
        }
        expect(await railShares(app), "the stored shares are still untouched").toEqual(sharesAtRest);

        // 4. Two cycles: two presses inside the beat, one movement, sized for the second.
        const two = await pressAndRecord(app, card, [tileOf(cycleA, 1), tileOf(cycleB, 2)], wellOf(cycleB), beatMs, "two cycles");
        expectOneMovement(two.card, "two cycles, in the card");
        const preTwo = expectRailHeld(two.rail.filter((s) => s.t < beatMs / 2), beatMs / 2, "two cycles");
        expectRailOneMovement(two.rail, preTwo, "two cycles");
        expect(await rowInView(card, entryOf(cycleB, 2)), "the second cycle's opened row stands inside the scroller").toBe(true);
        const openRows = await card.evalJS<string[]>(
          `Array.from(document.querySelectorAll(${JSON.stringify(`${CARD} [data-slot="cycle-surface-asset"][data-open]`)})).map((el) => el.getAttribute("data-asset"))`,
        );
        expect([...openRows].sort(), "a row is open in each cycle").toEqual(["e1", "e2"]);
        const twoClosed = await pressAndRecord(app, card, [tileOf(cycleA, 1), tileOf(cycleB, 2)], wellOf(cycleB), beatMs, "two cycles close");
        expectOneMovement(twoClosed.card, "two cycles close, in the card");
        const afterTwo = await railRead(app);
        for (const m of MEMBERS) {
          expect(sameRect(afterTwo[m], rest[m], EPSILON), `${m} is back at its rest after two cycles closed`).toBe(true);
        }

        // 5. The hand wins.
        await pressAndRecord(app, card, [tileOf(cycleA, 3)], wellOf(cycleA), beatMs, "open for the hand");
        const adjusted = await railRead(app);
        expect(adjusted.dashes!.height, "the Arcs pane is adjusted").toBeGreaterThan(rest.dashes!.height + EPSILON);
        await app.waitForCondition<boolean>(`document.querySelectorAll(${JSON.stringify(SEAM)}).length === 1`, { timeoutMs: 8_000 });
        const box = await app.getElementBounds(SEAM);
        const to = { x: Math.round(box.x + box.width / 2), y: Math.round(box.y + box.height / 2) + DRAG_PX };
        await app.nativeDragElementWithoutRelease(SEAM, to);
        await app.nativeMouseUp(to);
        await railSettled(app);
        const dragged = await railRead(app);
        const sharesDragged = await railShares(app);
        note("at0915 dragged", JSON.stringify({ dragged, shares: sharesDragged }));
        expect(dragged.dashes!.height - adjusted.dashes!.height, "the drag moved the sash it grabbed").toBeGreaterThan(DRAG_PX / 2);
        expect(sharesDragged, "the release wrote the hand's division from where the panes stood").not.toEqual(sharesAtRest);
        // A press-free beat and more: nothing moves.
        await new Promise<void>((r) => setTimeout(r, beatMs + 700));
        const held = await railRead(app);
        for (const m of MEMBERS) {
          expect(sameRect(held[m], dragged[m], EPSILON), `${m} stands where the hand left it with no press`).toBe(true);
        }
        // Closing the row returns nothing: the hand's division is the rest now.
        await pressAndRecord(app, card, [tileOf(cycleA, 3)], wellOf(cycleA), beatMs, "close after the hand");
        const afterHand = await railRead(app);
        note("at0915 after the hand", JSON.stringify(afterHand));
        for (const m of MEMBERS) {
          expect(sameRect(afterHand[m], dragged[m], EPSILON), `${m} stands where the hand left it after the row closed`).toBe(true);
        }
        expect(await railShares(app), "the hand's shares stand").toEqual(sharesDragged);

        // 6. The strip. The Pending view has no map, and the pin is still
        // inside the card's scroller: the row leads to under the pin, and the
        // card keeps its rest as its floor.
        // Nothing runs here, so entry 1 is ready: a Pending tile, not an Active one.
        await card.click(`${surfaceOf(cycleA)} [role="radio"][data-choice-value="pending"]`);
        await card.waitForCondition<boolean>(
          `document.querySelectorAll(${JSON.stringify(liveTileOf(cycleA, 1))}).length === 1`,
          { timeoutMs: 8_000 },
        );
        // The change of view fits: a beat after it, with no row open, the
        // card stands at what shows its whole content, up to its room. The
        // tile above arrives at the beat's end, so the movement is under way:
        // it is over when nothing the card holds is hidden and the shell's
        // settle has ended.
        await card.waitForCondition<boolean>(
          `(() => {
             const s = document.querySelector(${JSON.stringify(CARD)});
             return s !== null && s.querySelector("[data-cycle-adjust-pending]") === null && s.scrollHeight - s.clientHeight <= 1;
           })()`,
          { timeoutMs: 5_000 },
        );
        await app.waitForCondition<boolean>(`document.querySelector("[data-imposer-settling]") === null`, { timeoutMs: 5_000 });
        const viewed = await railRead(app);
        const hidden = await card.evalJS<number>(
          `(() => { const s = document.querySelector(${JSON.stringify(CARD)}); return s.scrollHeight - s.clientHeight; })()`,
        );
        note("at0915 view", JSON.stringify({ viewed, hidden }));
        expect(viewed.dashes!.height, "the Arcs pane stands no lower than the hand's division after the view").toBeGreaterThanOrEqual(
          afterHand.dashes!.height - EPSILON,
        );
        expect(
          hidden <= 1 || viewed.dashes!.height > afterHand.dashes!.height + EPSILON,
          `the view's rows show, or the card grew for them: ${hidden}px hidden at ${viewed.dashes!.height}px`,
        ).toBe(true);
        await pressAndRecord(app, card, [liveTileOf(cycleA, 1)], wellOf(cycleA), beatMs, "strip");
        const stripped = await railRead(app);
        note("at0915 strip", JSON.stringify(stripped));
        expect(stripped.dashes!.height, "the Arcs pane stands no lower than the hand's division").toBeGreaterThanOrEqual(
          afterHand.dashes!.height - EPSILON,
        );
        await card.waitForCondition<boolean>(
          `(() => {
             const pin = document.querySelector(${JSON.stringify(`${surfaceOf(cycleA)} [data-slot="cycle-surface-pin"]`)});
             const row = document.querySelector(${JSON.stringify(entryOf(cycleA, 1))});
             if (!pin || !row || !row.hasAttribute("data-open")) return false;
             return Math.abs(row.getBoundingClientRect().top - pin.getBoundingClientRect().bottom) <= 1.5;
           })()`,
          { timeoutMs: 5_000 },
        );
      } finally {
        await app.close();
        rmTempTugbank(tugbankPath);
      }
    },
    TEST_TIMEOUT_MS,
  );
});
