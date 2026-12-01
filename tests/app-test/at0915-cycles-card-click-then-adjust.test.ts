/**
 * at0915-cycles-card-click-then-adjust.test.ts — click, then adjust, on the
 * Cycles & Arcs card, which takes its height from the cards it shares a rail
 * with.
 *
 * A press inside the card never moves a member of its rail for a beat; then
 * the card makes one movement to the height of what it then shows, in both
 * directions: growing into the card below it when the press opened more
 * than it shows, and shrinking below the rail's division when the press
 * closed it to less, with no blank room left under its content. The height
 * is a passing ask of the shell and is never written to the stored shares; a
 * sash the hand drags drops it, no beat that no press started moves a seam,
 * and the next press fits the card again. With several cycles on the card, two
 * presses inside one beat end in one movement, sized for the cycle last
 * pressed. Every reading is taken frame by frame: a recorder in the shell
 * page reads every member's pane rect, and one in the card's page reads its
 * scroller (`cycle-adjust-probe.ts`).
 *
 * The card is a ledger now, so the presses that change a height are the
 * chevron, which shows a line for every arc, and a press on an arc's line.
 * The map's tiles, the three views and the strip that stood in the map's
 * place are removed from the card, and the steps that pressed them with
 * them; what each press guaranteed is asserted on the press that took its
 * place.
 *
 * The rail is two cards on the left: the Cycles & Arcs card over Jots, with
 * the Arcs card given a third of the run, so two cycles at two lines each
 * fit at its rest, a cycle opened to all its lines does not, and Jots has
 * slack to give. Two cycles are written through `tugtool cycle` in a scratch
 * project by a spawned session: the first with a sketch and eight entries,
 * the second with a sketch and two. Each entry but the first carries a note,
 * so its opened arc is tall.
 *
 *   1. Open: a press on the first cycle's chevron. For every frame inside
 *      the beat each member's rect is what it was; then the Arcs pane grows
 *      in one run while its top holds, Jots moves no earlier than it, and
 *      the cycle shows a line for every entry. The stored shares are what
 *      they were.
 *   2. An arc leads: in the opened cycle, a press on entry 3's line holds
 *      the rail for the beat, ends in one movement, and leaves the opened
 *      arc inside the card's scroller, just under its cycle's own line, with
 *      the lines above it scrolled out of sight and no blank room under the
 *      card's content.
 *   3. Close: a press on that line and one on the chevron, inside one beat.
 *      Nothing moves at first, then the card shrinks in one movement to the
 *      height of its content, below the rail's division, the cycle is back
 *      to its arc in hand, and the shares are still what they were.
 *   4. Two cycles: a press on a line in the first cycle and, inside the
 *      beat, one in the second end in one movement, after which the second
 *      cycle's opened arc stands inside the scroller. Two more presses close
 *      them.
 *   5. The hand wins until the next press: after an adjustment, a sash drag
 *      on the rail commits shares from where the panes stand and a
 *      press-free beat moves no seam; folding the cycle back is a press, so
 *      it fits the card to its content again, and the hand's shares stand.
 *
 * @family at0915-cycles-card
 * @motion
 * @covers tugdeck/src/components/arcs/arcs-card.tsx
 * @covers tugdeck/src/components/tugways/cycle-surface/cycle-ledger.tsx
 * @covers tugdeck/src/components/tugways/cycle-surface/cycle-arc-line.tsx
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
/**
 * How long the rail's rects must stand unchanged, after the settle attribute
 * clears, to count as still: long past a tween's last eased frame, and ended
 * by the panes rather than by a fixed sleep, so the file's six presses stay
 * inside its budget.
 */
const STILL_MS = 150;
/** How far down the sash travels: well past `EPSILON`, well inside Jots' slack. */
const DRAG_PX = 40;

const CARD = ".arcs-section";
const surfaceOf = (cycleId: string): string => `${CARD} [data-slot="cycle-surface"][data-cycle="${cycleId}"]`;
/** A cycle's own line: what stays put in the card while the cycle's lines move. */
const pinOf = (cycleId: string): string => `${surfaceOf(cycleId)} [data-slot="cycle-surface-pin"]`;
const chevronOf = (cycleId: string): string => `${surfaceOf(cycleId)} [data-slot="cycle-ledger-all"]`;
const entryOf = (cycleId: string, n: number): string =>
  `${surfaceOf(cycleId)} [data-slot="cycle-surface-asset"][data-asset="e${n}"]`;
const lineOf = (cycleId: string, n: number): string => `${entryOf(cycleId, n)} [data-slot="cycle-arc-line"]`;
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
    files: Object.fromEntries([1, 2, 3, 4, 5, 6, 7, 8, 9, 10].map((n) => [`briefs/b${n}.md`, BRIEF(n)])),
  });
  fixtureDir = seedScratchSession(projectDir(), SID);
  cycleA = makeCycle("at0915 first", [1, 2, 3, 4, 5, 6, 7, 8].map((n) => `briefs/b${n}.md`));
  cycleB = makeCycle("at0915 second", ["briefs/b9.md", "briefs/b10.md"]);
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

/** The shell's settle over, and the rail standing still for {@link STILL_MS}. */
async function railSettled(app: App): Promise<void> {
  await app.waitForCondition<boolean>(`document.querySelector("[data-imposer-settling]") === null`, { timeoutMs: 8_000 });
  await app.evalJS<boolean>(`(window.__railStill = null, true)`);
  await app.waitForCondition<boolean>(
    `(() => {
       const now = JSON.stringify(${RAIL_READ});
       const at = performance.now();
       const s = window.__railStill;
       if (!s || s.last !== now) {
         window.__railStill = { last: now, since: at };
         return false;
       }
       return at - s.since >= ${STILL_MS};
     })()`,
    { timeoutMs: 8_000 },
  );
}

/**
 * The card's scroller against its content: its height, where its content
 * ends (without any room a leading row was given), how far it is scrolled,
 * and the room at its end.
 */
interface CardFit {
  client: number;
  content: number;
  scrollTop: number;
  leadRoom: number;
}

const cardFit = (card: BodyApp): Promise<CardFit> =>
  card.evalJS<CardFit>(
    `(() => {
       const root = document.querySelector(${JSON.stringify(CARD)});
       const last = root.lastElementChild;
       const given = root.dataset.cycleLeadBase !== undefined;
       const pad = parseFloat(getComputedStyle(root).paddingBlockEnd) || 0;
       const base = given ? Number(root.dataset.cycleLeadBase) : pad;
       const end = last ? last.getBoundingClientRect().bottom - root.getBoundingClientRect().top + root.scrollTop : 0;
       return { client: root.clientHeight, content: end + base, scrollTop: root.scrollTop, leadRoom: pad - base };
     })()`,
  );

/** The Arcs card's declared least height (`arcs-card-registration.tsx`), which the rail holds every member to. */
const ARCS_MIN_HEIGHT = 240;

/**
 * The card stands at its content: nothing to scroll, and no blank room under
 * it, unless its content is shorter than the card's own least height, where
 * it stands at that least.
 */
async function expectFitted(app: App, card: BodyApp, label: string): Promise<CardFit> {
  const fit = await cardFit(card);
  const pane = (await railRead(app)).dashes!.height;
  note(`at0915 ${label} fit`, JSON.stringify({ ...fit, pane }));
  expect(fit.content - fit.client, `${label}: the card's ${fit.client} px show all ${fit.content} px of its content`).toBeLessThanOrEqual(2);
  if (Math.abs(pane - ARCS_MIN_HEIGHT) > EPSILON) {
    expect(fit.client - fit.content, `${label}: the card's ${fit.client} px leave no blank room under its ${fit.content} px of content`).toBeLessThanOrEqual(2);
  }
  return fit;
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
      const tugbankPath = mkSeededTugbank([]);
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
           document.querySelectorAll(${JSON.stringify(lineOf(cycleA, 1))}).length === 1`,
          { timeoutMs: 30_000 },
        );
        await railSettled(app);
        const beatMs = await pageBeatMs(card);

        const rest = await railRead(app);
        const sharesAtRest = await railShares(app);
        note("at0915 at rest", JSON.stringify({ rest, shares: sharesAtRest }));
        expect(rest.dashes!.top, "the Arcs card stands over Jots").toBeLessThan(rest.jots!.top);
        expect(sharesAtRest, "the seeded shares are the hand's division").toEqual({ dashes: 1, jots: 2 });

        const linesOf = (cycleId: string): Promise<number> =>
          card.evalJS<number>(
            `document.querySelectorAll(${JSON.stringify(`${surfaceOf(cycleId)} [data-slot="cycle-arc-line"]`)}).length`,
          );
        expect(await linesOf(cycleA), "at a glance the first cycle shows its one arc in hand").toBe(1);

        // 1. Open: the chevron shows a line for every arc.
        const opening = await pressAndRecord(app, card, [chevronOf(cycleA)], pinOf(cycleA), beatMs, "open");
        expectCardHeldForBeat(opening.card, beatMs, "open, in the card");
        expectOneMovement(opening.card, "open, in the card");
        const preOpen = expectRailHeld(opening.rail, beatMs, "open");
        expectRailOneMovement(opening.rail, preOpen, "open");
        const opened = await railRead(app);
        note("at0915 opened", JSON.stringify(opened));
        expect(await linesOf(cycleA), "the opened cycle shows a line for every entry").toBe(8);
        expect(opened.dashes!.height, "the Arcs pane grew").toBeGreaterThan(rest.dashes!.height + EPSILON);
        expect(opened.jots!.height, "into the card below it").toBeLessThan(rest.jots!.height - EPSILON);
        expect(await railShares(app), "the stored shares are untouched").toEqual(sharesAtRest);

        // 2. An arc leads: opened in the cycle that shows every line, it
        // stands just under the cycle's own line.
        const leading = await pressAndRecord(app, card, [lineOf(cycleA, 3)], pinOf(cycleA), beatMs, "arc");
        expectCardHeldForBeat(leading.card, beatMs, "arc, in the card");
        expectOneMovement(leading.card, "arc, in the card");
        const preArc = expectRailHeld(leading.rail, beatMs, "arc");
        expectRailOneMovement(leading.rail, preArc, "arc");
        expect(await rowInView(card, entryOf(cycleA, 3)), "the opened arc stands inside the card's scroller").toBe(true);
        await card.waitForCondition<boolean>(
          `(() => {
             const pin = document.querySelector(${JSON.stringify(pinOf(cycleA))});
             const row = document.querySelector(${JSON.stringify(entryOf(cycleA, 3))});
             if (!pin || !row || !row.hasAttribute("data-open")) return false;
             return Math.abs(row.getBoundingClientRect().top - pin.getBoundingClientRect().bottom) <= 1.5;
           })()`,
          { timeoutMs: 5_000 },
        );
        expect(await railShares(app), "the stored shares are untouched by an opened arc").toEqual(sharesAtRest);
        const led = await cardFit(card);
        note("at0915 arc fit", JSON.stringify(led));
        expect(led.leadRoom, "the leading arc is given no blank room to make up the rail's division").toBeLessThanOrEqual(1);
        expect(led.content - led.scrollTop, "the card's content runs to its bottom, with no blank room under it").toBeGreaterThanOrEqual(led.client - 2);

        // 3. Close: the arc and its cycle, two presses inside one beat. The
        // cycle is back to its arc in hand, and the card to the height of
        // what it then shows, below the rail's division.
        const closing = await pressAndRecord(app, card, [lineOf(cycleA, 3), chevronOf(cycleA)], pinOf(cycleA), beatMs, "close");
        expectOneMovement(closing.card, "close, in the card");
        const preClose = expectRailHeld(closing.rail.filter((s) => s.t < beatMs / 2), beatMs / 2, "close");
        expectRailOneMovement(closing.rail, preClose, "close");
        note("at0915 closed", JSON.stringify(await railRead(app)));
        expect(await linesOf(cycleA), "the cycle is back to its one arc in hand").toBe(1);
        await expectFitted(app, card, "closed");
        const closed = await railRead(app);
        expect(closed.dashes!.height, "the closed card shrank below the rail's division").toBeLessThan(rest.dashes!.height - EPSILON);
        expect(closed.jots!.height, "and the card below took what it freed").toBeGreaterThan(rest.jots!.height + EPSILON);
        expect(await railShares(app), "the stored shares are still untouched").toEqual(sharesAtRest);

        // 4. Two cycles: two presses inside the beat, one movement, sized for the second.
        const two = await pressAndRecord(app, card, [lineOf(cycleA, 1), lineOf(cycleB, 1)], pinOf(cycleB), beatMs, "two cycles");
        expectOneMovement(two.card, "two cycles, in the card");
        const preTwo = expectRailHeld(two.rail.filter((s) => s.t < beatMs / 2), beatMs / 2, "two cycles");
        expectRailOneMovement(two.rail, preTwo, "two cycles");
        expect(await rowInView(card, entryOf(cycleB, 1)), "the second cycle's opened arc stands inside the scroller").toBe(true);
        const openRows = await card.evalJS<string[]>(
          `Array.from(document.querySelectorAll(${JSON.stringify(`${CARD} [data-slot="cycle-surface"]`)})).map((el) => el.querySelectorAll('[data-slot="cycle-surface-asset"][data-open]').length + ":" + (el.querySelector('[data-slot="cycle-surface-asset"][data-open]')?.getAttribute("data-asset") ?? ""))`,
        );
        expect(openRows, "one arc is open in each cycle").toEqual(["1:e1", "1:e1"]);
        const twoClosed = await pressAndRecord(app, card, [lineOf(cycleA, 1), lineOf(cycleB, 1)], pinOf(cycleB), beatMs, "two cycles close");
        expectOneMovement(twoClosed.card, "two cycles close, in the card");
        await expectFitted(app, card, "after two cycles closed");

        // 5. The hand wins.
        await pressAndRecord(app, card, [chevronOf(cycleA)], pinOf(cycleA), beatMs, "open for the hand");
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
        // Folding the cycle back is a press, so it fits the card again,
        // whatever height the hand dragged it to; the hand's shares stand.
        await pressAndRecord(app, card, [chevronOf(cycleA)], pinOf(cycleA), beatMs, "close after the hand");
        note("at0915 after the hand", JSON.stringify(await railRead(app)));
        await expectFitted(app, card, "after the hand");
        expect(await railShares(app), "the hand's shares stand").toEqual(sharesDragged);
      } finally {
        await app.close();
        rmTempTugbank(tugbankPath);
      }
    },
    TEST_TIMEOUT_MS,
  );
});
