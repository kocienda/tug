/**
 * at0900-cycle-tile-running-dot.test.ts — a running tile on the Session
 * card's cycle shade is the map's own narrow width and holds the pulsing dot
 * of a working session beside its number, on its one line.
 *
 * This file asserted that a running tile drew its arc's track, shrunk into a
 * 64 px tile, with a tick a step, no cell past the tile's edge, and the step
 * in hand breathing. Reversed 2026-12-15: the tile is 46 px wide at the full
 * size, too narrow for a track to say anything, and the arc's complete track
 * is drawn once, on its line under the map. The guarantee that replaces it is
 * the one asserted here: a running tile keeps the map's width whatever its
 * plan holds, draws no track, and wears the pulsing dot inside its edge, on
 * the line its number is on.
 *
 * The fixture is a real cycle of two entries, each carried by a real arc with
 * a stamped plan whose first step is open: entry 1's arc has thirteen steps,
 * entry 2's has seven, so a long plan and a short one are both read. What is
 * asserted, for each tile:
 *
 *   - it is running, and drawn at the map's own measure, never widened;
 *   - it draws no track;
 *   - its mark is one pulsing dot, which is animating;
 *   - the dot stands inside the tile's inner edges, and on the number's line.
 *
 * @covers tugdeck/src/components/tugways/cycle-surface/cycle-map.tsx
 * @covers tugdeck/src/components/tugways/cycle-surface/cycle-map.css
 * @covers tugdeck/src/components/tugways/cycle-surface/cycle-map-layout.ts
 * @covers tugdeck/src/components/tugways/cycle-surface/cycle-mapped.tsx
 * @covers tugdeck/src/components/tugways/cycle-surface/cycle-read.ts
 */

import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { realpathSync } from "node:fs";
import { resolve } from "node:path";

import { launchTugApp, note } from "./_harness";
import { sessionCardShape } from "./_harness/shapes";
import { mkTempTugbank, rmTempTugbank, seedTugbankForLaunch } from "./_harness/tugbank-helpers";
import {
  bindArc,
  createArc,
  makeArcScratchRepo,
  recordStampedPlan,
  rmArcScratchRepo,
  rmScratchSession,
  seedScratchSession,
  tugtool,
  type ArcScratchRepo,
} from "./arc-fixture";
import { seedShadePage } from "./cycle-shade-page-fixture";

const SHOULD_RUN = process.env.TUGAPP_APP_TEST === "1";
const TEST_TIMEOUT_MS = 180_000;

/** A tile's width, on the map and on an arc's line alike (`CYCLE_MAP_MEASURES.tileW`). */
const TILE_WIDTH_PX = 46;

const SID = "a7c0d1ea-0000-4000-8000-000000000900";
const CYCLE_NAME = "at0900-cycle";
const LONG = "at0900-long";
const SHORT = "at0900-short";

const BODY = '[data-card-id="A"] [data-slot="session-cycle-shade"]';
const MAP = `${BODY} [data-slot="cycle-surface"] .cycle-map`;
const TILES = `${MAP} .cycle-map-tile`;
/** A tile by its entry's number: the map names a tile "<n>, <where it stands>". */
const tile = (n: number): string => `${TILES}[aria-label^="${n}, "]`;
const DOT = '.cycle-map-tile-mark [data-slot="tug-progress-indicator"][data-variant="pulsing-dot"]';

/** This checkout — the build under test, and never the tree a cycle is cut in. */
const CHECKOUT = realpathSync(resolve(import.meta.dir, "..", ".."));
let scratch: ArcScratchRepo | null = null;
let fixtureDir = "";
const projectDir = (): string => scratch?.repo ?? "";

beforeAll(() => {
  if (!SHOULD_RUN) return;
  scratch = makeArcScratchRepo({
    prefix: "at0900",
    checkout: CHECKOUT,
    files: {
      "briefs/long.md": "# Long brief\n\nThirteen steps.\n",
      "briefs/short.md": "# Short brief\n\nSeven steps.\n",
    },
  });
  const cli = scratch.cli;
  const run = (args: string[], stdin?: string): string =>
    tugtool(args, { cwd: projectDir(), binaryRoot: cli.binaryRoot, env: cli.env, stdin }).trim();

  const long = createArc(projectDir(), LONG, "at0900 thirteen steps", cli);
  recordStampedPlan(projectDir(), LONG, long.worktree, { ...cli, rows: 13 });
  const short = createArc(projectDir(), SHORT, "at0900 seven steps", cli);
  recordStampedPlan(projectDir(), SHORT, short.worktree, { ...cli, rows: 7 });

  // `sketch record` prints "sketch <id> v1 (minted)"; the id is its second word.
  const recorded = run(["sketch", "record"], "# Sketch\n\nMark a running tile.\n");
  const cycleId = run(["cycle", "create", "--name", CYCLE_NAME]);
  run(["cycle", "add-sketch", cycleId, recorded.split(/\s+/)[1] ?? ""]);
  run(["cycle", "add-entry", cycleId, "--brief", "briefs/long.md", "--from", "A"]);
  run(["cycle", "add-entry", cycleId, "--brief", "briefs/short.md", "--from", "A"]);
  run(["cycle", "attach", cycleId, "1", LONG]);
  run(["cycle", "attach", cycleId, "2", SHORT]);
  fixtureDir = seedScratchSession(projectDir(), SID);
});

afterAll(() => {
  if (!SHOULD_RUN) return;
  rmArcScratchRepo(scratch);
  rmScratchSession(fixtureDir);
});

interface TileReading {
  state: string;
  width: number;
  tracks: number;
  dots: number;
  animations: number;
  /** The dot's box against the tile's inner box, and the number's. */
  inside: boolean;
  oneLine: boolean;
  dot: { left: number; right: number; top: number; bottom: number };
  number: { top: number; bottom: number };
}

const readTile = (n: number): string => `(() => {
  const el = document.querySelector(${JSON.stringify(tile(n))});
  if (!el) return null;
  const box = el.getBoundingClientRect();
  const cs = getComputedStyle(el);
  const bl = parseFloat(cs.borderLeftWidth) || 0;
  const br = parseFloat(cs.borderRightWidth) || 0;
  const bt = parseFloat(cs.borderTopWidth) || 0;
  const bb = parseFloat(cs.borderBottomWidth) || 0;
  const dots = Array.from(el.querySelectorAll(${JSON.stringify(DOT)}));
  const d = dots[0]?.getBoundingClientRect() ?? { left: 0, right: 0, top: 0, bottom: 0 };
  const num = el.querySelector(".cycle-map-tile-number").getBoundingClientRect();
  const round = (v) => Math.round(v * 10) / 10;
  return {
    state: el.getAttribute("data-state") ?? "",
    width: round(box.width),
    tracks: el.querySelectorAll('[data-slot="tug-arc-track"], .tug-arc-track').length,
    dots: dots.length,
    animations: dots[0]?.getAnimations({ subtree: true }).length ?? 0,
    inside: d.left >= box.left + bl - 0.5 && d.right <= box.right - br + 0.5 && d.top >= box.top + bt - 0.5 && d.bottom <= box.bottom - bb + 0.5,
    // On the number's line: each box's vertical middle lies within the other's.
    oneLine: (d.top + d.bottom) / 2 >= num.top && (d.top + d.bottom) / 2 <= num.bottom && (num.top + num.bottom) / 2 >= d.top - 2 && (num.top + num.bottom) / 2 <= d.bottom + 2,
    dot: { left: round(d.left), right: round(d.right), top: round(d.top), bottom: round(d.bottom) },
    number: { top: round(num.top), bottom: round(num.bottom) },
  };
})()`;

describe.skipIf(!SHOULD_RUN)("AT0900: a running tile holds the pulsing dot on its one line", () => {
  test(
    "thirteen and seven steps alike: the tile keeps the map's width, draws no track, and pulses beside its number",
    async () => {
      const tugbankPath = mkTempTugbank();
      seedTugbankForLaunch(tugbankPath, { sourceTreePath: CHECKOUT });
      // The Cycle page is the one that draws the map.
      seedShadePage(tugbankPath, "cycle");
      const app = await launchTugApp({
        testName: "at0900-cycle-tile-running-dot",
        env: { TUGBANK_PATH: tugbankPath, TUG_DATA_DIR: scratch?.dataRoot ?? "" },
      });
      try {
        await app.seedDeckState({ state: sessionCardShape(), focusCardId: "A" });
        await app.waitForCondition<boolean>(
          `(typeof window.__tug !== "undefined") && window.__tug.assertHostRootRegistered("A")`,
        );
        // Spawning registers the scratch repo as a workspace, so its cycles
        // reach the aggregate.
        await app.spawnSessionResume("A", { tugSessionId: SID, projectDir: projectDir() });
        await app.awaitEngineReady("A", { timeoutMs: 15000 });

        // The session works entry 1's arc, so its shade shows this cycle.
        bindArc(projectDir(), LONG, SID, { binaryRoot: CHECKOUT, env: scratch?.cli.env });
        const card = app.body("A");
        await card.waitForCondition<boolean>(
          `(document.querySelector(${JSON.stringify(`${BODY} [data-slot="cycle-surface-name"]`)})?.textContent ?? "").includes(${JSON.stringify(CYCLE_NAME)})`,
          { timeoutMs: 30000 },
        );
        await app.dispatchControlAction("toggle-arc-shade");

        // Both tiles running, each wearing its dot.
        await card
          .waitForCondition<boolean>(
            `[1, 2].every((n) => document.querySelector(${JSON.stringify(TILES)} + '[aria-label^="' + n + ', "][data-state="running"] ' + ${JSON.stringify(DOT)}) !== null)`,
            { timeoutMs: 30000 },
          )
          .catch(() => undefined);
        const long = await card.evalJS<TileReading | null>(readTile(1));
        const short = await card.evalJS<TileReading | null>(readTile(2));
        note(`thirteen steps: ${JSON.stringify(long)}`);
        note(`seven steps: ${JSON.stringify(short)}`);

        expect(long, "entry 1's tile is on the map").not.toBeNull();
        expect(short, "entry 2's tile is on the map").not.toBeNull();

        for (const [reading, steps] of [
          [long!, 13],
          [short!, 7],
        ] as const) {
          expect(reading.state, `${steps} steps: the entry is running`).toBe("running");
          expect(reading.width, `${steps} steps: the tile keeps the map's width`).toBeLessThanOrEqual(TILE_WIDTH_PX + 0.5);
          expect(reading.tracks, `${steps} steps: the tile draws no track`).toBe(0);
          expect(reading.dots, `${steps} steps: its mark is one pulsing dot`).toBe(1);
          expect(reading.animations, `${steps} steps: and the dot pulses`).toBeGreaterThan(0);
          expect(reading.inside, `${steps} steps: the dot stands inside the tile`).toBe(true);
          expect(reading.oneLine, `${steps} steps: on the number's line`).toBe(true);
        }
      } finally {
        await app.close();
        rmTempTugbank(tugbankPath);
      }
    },
    TEST_TIMEOUT_MS,
  );
});
