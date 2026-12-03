/**
 * at0915-cycles-card-fold-press.test.ts — a fold at the Cycles & Arcs card's
 * foot is a press like any other on the card: it waits the beat, then fits
 * the card to what it then shows, in one movement, in both directions. It
 * stands beside `at0915-cycles-card-click-then-adjust`, which presses the
 * cycles, apart from it only so each file keeps inside its time budget.
 *
 * The rail is two cards on the left, the Cycles & Arcs card over Jots at a
 * third of the run. The scratch project holds one cycle on the card and three
 * shelved, so the card ends in a folded Shelved disclosure whose rows, open,
 * stand the card well above its least height.
 *
 *   1. Open: a press on the Shelved head. For every frame inside the beat the
 *      card's height is what it was and the shelved row is not drawn; then the
 *      card moves once, to the height that shows the row, with nothing left
 *      to scroll and no blank room under its content.
 *   2. Fold: a second press holds the beat, moves once, and the card stands at
 *      what it then shows, or at its own least height when that is more.
 *
 * Each press carries both rail cards on a crossing under a cover of their last
 * frame, and each cover is split at the card's scroller: its bottom edge rides
 * the moving edge. Unsplit, the old face's bottom border stood mid-card while
 * the card grew, a stray line across its rows.
 *
 * @family at0915-cycles-card
 * @motion
 * @covers tugdeck/src/components/arcs/arcs-card.tsx
 * @covers tugdeck/src/components/arcs/arcs-card.css
 * @covers tugdeck/src/components/tugways/cycle-surface/cycle-adjust.ts
 * @covers tugdeck/src/components/jots/jots-card.tsx
 * @covers tugdeck/src/lib/crossing-band.ts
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
const TEST_TIMEOUT_MS = 120_000;

const SID = "a7c0d1ea-0000-4000-8000-000000009150";
const SIDE = "left";
const RAIL_WIDTH = 420;
/** Geometry tolerance, in px: sub-pixel rounding, never a real disagreement. */
const EPSILON = 1;
/** The Arcs card's declared least height (`arcs-card-registration.tsx`), which the rail holds every member to. */
const ARCS_MIN_HEIGHT = 240;

const CARD = ".arcs-section";
const SHELF = `${CARD} [data-slot="arcs-shelved"]`;
const SHELF_HEAD = `${SHELF} [data-slot="arcs-shelved-head"]`;
const SHELF_ROW = `${SHELF} [data-slot="arcs-shelved-row"]`;

/** This checkout — the build under test. */
const CHECKOUT = realpathSync(resolve(import.meta.dir, "..", ".."));

let scratch: ArcScratchRepo | null = null;
let fixtureDir = "";
const projectDir = (): string => scratch?.repo ?? "";

const run = (args: string[], stdin?: string): string =>
  tugtool(args, {
    cwd: projectDir(),
    binaryRoot: scratch?.cli.binaryRoot,
    env: { ...scratch?.cli.env, TUG_SESSION_ID: SID },
    stdin,
  }).trim();

/** A cycle with one sketch and an entry per brief. */
function makeCycle(name: string, briefs: readonly string[]): string {
  const id = run(["cycle", "create", "--name", name]);
  const recorded = run(["sketch", "record"], `# Sketch\n\n${name}: a cycle on the card.\n`);
  run(["cycle", "add-sketch", id, recorded.split(/\s+/)[1] ?? ""]);
  briefs.forEach((brief, i) => {
    run(["cycle", "add-entry", id, "--brief", brief, "--from", "A", ...(i > 0 ? ["--wait", String(i)] : [])]);
  });
  return id;
}

beforeAll(() => {
  if (!SHOULD_RUN) return;
  scratch = makeArcScratchRepo({
    prefix: "at0915",
    checkout: CHECKOUT,
    files: Object.fromEntries([1, 2, 3, 4, 5].map((n) => [`briefs/b${n}.md`, `# Brief ${n}\n\nEntry ${n}.\n`])),
  });
  fixtureDir = seedScratchSession(projectDir(), SID);
  makeCycle("at0915 on the card", ["briefs/b1.md", "briefs/b2.md"]);
  for (const n of [3, 4, 5]) run(["cycle", "shelve", makeCycle(`at0915 shelved ${n}`, [`briefs/b${n}.md`])]);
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
      rails: { [SIDE]: { order: ["dashes", "jots"], shares: { dashes: 1, jots: 2 } } },
    },
    hasFocus: true,
  };
}

/** The Arcs pane's height, in the shell. */
const arcsPaneHeight = (app: App): Promise<number> =>
  app.evalJS<number>(
    `(document.querySelector('.tug-pane[data-rail-side="${SIDE}"][data-rail-member="dashes"]')?.getBoundingClientRect().height ?? NaN)`,
  );

/** The shell's settle over, and its tail. */
async function railSettled(app: App): Promise<void> {
  await app.waitForCondition<boolean>(`document.querySelector("[data-imposer-settling]") === null`, { timeoutMs: 8_000 });
  await new Promise<void>((r) => setTimeout(r, 600));
}

/** The card's scroller height and where its content ends. */
const cardFit = (card: BodyApp): Promise<{ client: number; content: number }> =>
  card.evalJS<{ client: number; content: number }>(
    `(() => {
       const root = document.querySelector(${JSON.stringify(CARD)});
       const last = root.lastElementChild;
       const pad = parseFloat(getComputedStyle(root).paddingBlockEnd) || 0;
       const end = last ? last.getBoundingClientRect().bottom - root.getBoundingClientRect().top + root.scrollTop : 0;
       return { client: root.clientHeight, content: end + pad };
     })()`,
  );

/** The card shows all its content, with no blank room under it unless it stands at its least height. */
async function expectFitted(app: App, card: BodyApp, label: string): Promise<number> {
  const fit = await cardFit(card);
  const pane = await arcsPaneHeight(app);
  note(`at0915 ${label}`, JSON.stringify({ ...fit, pane }));
  expect(fit.content - fit.client, `${label}: the card shows all its content`).toBeLessThanOrEqual(2);
  if (Math.abs(pane - ARCS_MIN_HEIGHT) > EPSILON) {
    expect(fit.client - fit.content, `${label}: no blank room under the content`).toBeLessThanOrEqual(2);
  }
  return pane;
}

/** The crossing account the host keeps of a body's last crossing (`CrossingAccount.json`). */
interface CrossingAccount {
  planId: number;
  cover: string | null;
  split: { splitY: number; follows: boolean; centerY: number | null } | null;
}

/**
 * Each rail card the press carried under a cover had its cover split at its
 * scroller's bottom, so the old face's bottom edge rode the moving edge.
 */
async function expectSplitCovers(app: App, label: string): Promise<void> {
  const bodies = await app.bodies();
  for (const componentId of ["dashes", "jots"]) {
    const body = bodies.find((b) => b.componentId === componentId);
    const crossing = (body as unknown as { crossing: CrossingAccount | null } | undefined)?.crossing ?? null;
    note(`at0915 ${label} ${componentId} crossing`, JSON.stringify(crossing));
    expect(crossing, `${label}: the press carried the ${componentId} card on a crossing`).not.toBeNull();
    expect(crossing?.cover, `${label}: the ${componentId} card crossed under a cover`).not.toBeNull();
    expect(crossing?.split, `${label}: the ${componentId} card's cover split at its scroller`).not.toBeNull();
    expect(crossing?.split?.follows, `${label}: the ${componentId} card's tail is its bottom chrome`).toBe(false);
  }
}

/** For every frame inside the beat the card's height is its pre-press height. */
function expectHeldForBeat(samples: readonly AdjustSample[], beatMs: number, label: string): void {
  const before = samples.filter((s) => s.t < 0);
  const pre = before[before.length - 1] ?? samples[0];
  expect(pre, `${label}: a frame before the press`).toBeDefined();
  const beat = samples.filter((s) => s.t >= 0 && s.t < beatMs);
  expect(beat.length, `${label}: frames inside the beat`).toBeGreaterThan(0);
  for (const s of beat) {
    expect(Math.abs(s.height - pre!.height), `${label}: height at ${s.t} ms`).toBeLessThanOrEqual(0.5);
  }
}

async function press(app: App, card: BodyApp, beatMs: number, label: string, rowsBefore: number): Promise<AdjustSample[]> {
  await armAdjustRecorder(card, { host: CARD, map: SHELF, scroller: CARD });
  await card.click(SHELF_HEAD);
  // Inside the beat the press shows on the head, and nothing it opens is drawn yet.
  const early = await card.evalJS<{ expanded: string | null; rows: number }>(
    `({ expanded: document.querySelector(${JSON.stringify(SHELF_HEAD)})?.getAttribute("aria-expanded") ?? null, rows: document.querySelectorAll(${JSON.stringify(SHELF_ROW)}).length })`,
  );
  note(`at0915 ${label} early`, JSON.stringify(early));
  expect(early.expanded, `${label}: the head shows the press at once`).toBe(rowsBefore === 0 ? "true" : "false");
  expect(early.rows, `${label}: what the press opens or folds waits for the beat`).toBe(rowsBefore);
  await awaitAdjusted(card, CARD, beatMs);
  await railSettled(app);
  const samples = await collectAdjustSamples(card);
  note(`at0915 ${label} card`, JSON.stringify(samples.filter((s) => s.t < beatMs + 700)));
  expectFrames(samples);
  expectHeldForBeat(samples, beatMs, label);
  expectOneMovement(samples, label);
  await expectSplitCovers(app, label);
  return samples;
}

describe.skipIf(!SHOULD_RUN)("AT0915: a fold on the Cycles & Arcs card waits the beat, then fits the card", () => {
  test(
    "opening and folding the Shelved disclosure each hold for the beat and move the card once, to what it shows",
    async () => {
      const tugbankPath = mkSeededTugbank([]);
      const app = await launchTugApp({
        testName: "at0915-cycles-card-fold-press",
        env: { TUGBANK_PATH: tugbankPath, TUG_DATA_DIR: scratch?.dataRoot ?? "" },
      });
      try {
        await app.seedDeckState({ state: deckShape(), focusCardId: "A" });
        await app.waitForCondition<boolean>(
          `(typeof window.__tug !== "undefined") && window.__tug.assertHostRootRegistered("A")`,
          { timeoutMs: 30_000 },
        );
        // A spawned session is what registers the scratch repo as a
        // workspace, so its cycles reach the card.
        await app.spawnSessionResume("A", { tugSessionId: SID, projectDir: projectDir() });
        await app.awaitEngineReady("A", { timeoutMs: 30_000 });
        await restoreSettled(app, "A");
        const card = kindBody(app, "dashes");
        await card.waitForCondition<boolean>(`document.querySelector(${JSON.stringify(SHELF_HEAD)}) !== null`, {
          timeoutMs: 30_000,
        });
        await railSettled(app);
        const beatMs = await pageBeatMs(card);
        const rest = await arcsPaneHeight(app);

        // 1. Open.
        await press(app, card, beatMs, "open", 0);
        expect(await card.evalJS<number>(`document.querySelectorAll(${JSON.stringify(SHELF_ROW)}).length`), "the fold shows the shelved cycles").toBe(3);
        const opened = await expectFitted(app, card, "opened");

        // 2. Fold.
        await press(app, card, beatMs, "fold", 3);
        expect(await card.evalJS<number>(`document.querySelectorAll(${JSON.stringify(SHELF_ROW)}).length`), "the fold is folded again").toBe(0);
        const folded = await expectFitted(app, card, "folded");
        note("at0915 heights", JSON.stringify({ rest, opened, folded }));
        expect(folded, "folding gave back the shelved row's height").toBeLessThan(opened - EPSILON);
      } finally {
        await app.close();
        rmTempTugbank(tugbankPath);
      }
    },
    TEST_TIMEOUT_MS,
  );
});
