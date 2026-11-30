/**
 * at0920-cycle-strip-folds-many.test.ts — a cycle of many entries on the
 * Cycles & Arcs card: its Pending strip wraps to the card's width and folds
 * past three lines, and its sketch's run of arcs is one range.
 *
 * The fixture is a real cycle written through `tugtool`: one sketch and
 * forty-eight entries from it, none waiting on another and none started, so
 * every entry is ready. That is the shape that filled the pinned header: a
 * tile to a line, and a chip per number run off the sketch's row.
 *
 * What only the rendered card can say, and so what is asserted here:
 *
 *   1. In Pending the strip's tiles stand on at most three lines, more than
 *      one to a line, and the tiles past them are folded behind a count that
 *      stands on the last line and says how many it hides.
 *   2. A press on the count shows every tile and the count reads `Fewer`; a
 *      second press folds the same tiles again.
 *   3. The sketch's row writes its arcs as the one range `1–48`, and the run
 *      ends inside the row.
 *   4. In All the map draws the forty-eight as one block: tiles at more than
 *      one left edge, one wire, shorter than their column, and no sideways
 *      overflow.
 *
 * @covers tugdeck/src/components/tugways/cycle-surface/cycle-surface.tsx
 * @covers tugdeck/src/components/tugways/cycle-surface/cycle-surface.css
 * @covers tugdeck/src/components/tugways/cycle-waits.tsx
 * @covers tugdeck/src/components/tugways/cycle-waits.css
 * @covers tugdeck/src/components/tugways/cycle-waits-runs.ts
 * @covers tugdeck/src/components/tugways/cycle-map.tsx
 * @covers tugdeck/src/components/tugways/cycle-map.css
 * @covers tugdeck/src/components/tugways/cycle-map-layout.ts
 */

import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { mkdirSync, realpathSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";

import { launchTugApp, note } from "./_harness";
import { kindBody } from "./_harness/card-reach";
import { sessionCardShape } from "./_harness/shapes";
import {
  mkTempTugbank,
  rmTempTugbank,
  seedTugbankForLaunch,
} from "./_harness/tugbank-helpers";
import {
  makeArcScratchRepo,
  rmArcScratchRepo,
  rmScratchSession,
  seedScratchSession,
  tugtool,
  type ArcScratchRepo,
} from "./arc-fixture";

const SHOULD_RUN = process.env.TUGAPP_APP_TEST === "1";
const TEST_TIMEOUT_MS = 180_000;

const SID = "a7c0d1ea-0000-4000-8000-000000000920";
const CYCLE_NAME = "at0920-cycle";
const COUNT = 48;

const CARD = ".arcs-section";
const SURFACE = `${CARD} [data-slot="cycle-surface"]`;
const VIEW_PENDING = `${SURFACE} [data-slot="tug-choice-group"] [data-choice-value="pending"]`;
const VIEW_ALL = `${SURFACE} [data-slot="tug-choice-group"] [data-choice-value="all"]`;
const TILES = `${SURFACE} .tug-cycle-surface-live-tile`;
const MORE = `${SURFACE} [data-slot="cycle-surface-more"]`;
const SKETCH_ROW = `${SURFACE} [data-slot="cycle-surface-asset"][data-kind="sketch"]`;
const MAP = `${SURFACE} .tug-cycle-map`;
const MAP_TILES = `${SURFACE} .tug-cycle-map-tile`;
/** The compact height of the one column the forty-eight would stand in without a block: pad, rows, less the last row's gap. */
const COLUMN_HEIGHT = 2 * 6 + COUNT * 38 - 10;

/** This checkout — the build under test, and never the tree a cycle is cut in. */
const CHECKOUT = realpathSync(resolve(import.meta.dir, "..", ".."));
let scratch: ArcScratchRepo | null = null;
let fixtureDir = "";
const projectDir = (): string => scratch?.repo ?? "";

beforeAll(() => {
  if (!SHOULD_RUN) return;
  scratch = makeArcScratchRepo({ prefix: "at0920", checkout: CHECKOUT });
  const cli = scratch.cli;
  const run = (args: string[], stdin?: string): string =>
    tugtool(args, { cwd: projectDir(), binaryRoot: cli.binaryRoot, env: cli.env, stdin }).trim();

  mkdirSync(join(projectDir(), "briefs"), { recursive: true });
  // `sketch record` prints "sketch <id> v1 (minted)"; the id is its second word.
  const recorded = run(["sketch", "record"], "Cast every emoji.\n\nOne brief for each.\n");
  const cycleId = run(["cycle", "create", "--name", CYCLE_NAME]);
  run(["cycle", "add-sketch", cycleId, recorded.split(/\s+/)[1] ?? ""]);
  for (let i = 1; i <= COUNT; i += 1) {
    writeFileSync(join(projectDir(), "briefs", `at0920-${i}.md`), `# at0920 brief ${i}\n\nOne of many.\n`);
    run(["cycle", "add-entry", cycleId, "--brief", `briefs/at0920-${i}.md`, "--from", "A"]);
  }
  fixtureDir = seedScratchSession(projectDir(), SID);
});

afterAll(() => {
  if (!SHOULD_RUN) return;
  rmArcScratchRepo(scratch);
  rmScratchSession(fixtureDir);
});

interface Strip {
  /** Every tile in the strip, folded or not. */
  tiles: number;
  /** The tiles that are drawn. */
  shown: number;
  /** The lines the drawn tiles stand on. */
  lines: number;
  /** The count's text; null when it is not drawn. */
  more: string | null;
  /** Whether the count stands on the last line of drawn tiles. */
  moreOnLastLine: boolean;
}

const READ_STRIP = `(() => {
  const tiles = Array.from(document.querySelectorAll(${JSON.stringify(TILES)}));
  const shown = tiles.filter((t) => !t.hasAttribute("data-folded"));
  const tops = [...new Set(shown.map((t) => Math.round(t.getBoundingClientRect().top)))];
  const more = document.querySelector(${JSON.stringify(MORE)});
  const drawn = more !== null && !more.hasAttribute("data-folded");
  const moreMid = drawn ? (more.getBoundingClientRect().top + more.getBoundingClientRect().bottom) / 2 : 0;
  const last = shown[shown.length - 1]?.getBoundingClientRect();
  return {
    tiles: tiles.length,
    shown: shown.length,
    lines: tops.length,
    more: drawn ? (more.textContent ?? "") : null,
    moreOnLastLine: drawn && last !== undefined && moreMid > last.top && moreMid < last.bottom,
  };
})()`;

describe.skipIf(!SHOULD_RUN)("AT0920: a cycle of many entries fills the width before it adds height", () => {
  test(
    "the Pending strip wraps and folds past three lines, its count unfolds it, and the sketch's arcs are one range",
    async () => {
      const tugbankPath = mkTempTugbank();
      seedTugbankForLaunch(tugbankPath, { sourceTreePath: CHECKOUT });
      const app = await launchTugApp({
        testName: "at0920-cycle-strip-folds-many",
        env: { TUGBANK_PATH: tugbankPath, TUG_DATA_DIR: scratch?.dataRoot ?? "" },
      });
      try {
        await app.seedDeckState({ state: sessionCardShape(), focusCardId: "A" });
        await app.waitForCondition<boolean>(
          `(typeof window.__tug !== "undefined") && window.__tug.assertHostRootRegistered("A")`,
        );
        // A spawned session, not a bound one: spawning is what registers the
        // scratch repo as a workspace, so its cycles reach the aggregate.
        await app.spawnSessionResume("A", { tugSessionId: SID, projectDir: projectDir() });
        await app.awaitEngineReady("A", { timeoutMs: 15000 });

        await app.dispatchControlAction("toggle-arcs");
        const card = kindBody(app, "dashes");
        await card.waitForCondition<boolean>(`document.querySelector(${JSON.stringify(SURFACE)}) !== null`, {
          timeoutMs: 30000,
        });

        // ── 1. Pending wraps, and folds past three lines ───────────────────
        await card.click(VIEW_PENDING);
        await card.waitForCondition<boolean>(
          `document.querySelectorAll(${JSON.stringify(TILES)}).length === ${COUNT} && document.querySelector(${JSON.stringify(MORE)})?.hasAttribute("data-folded") === false`,
          { timeoutMs: 10000 },
        );
        const folded = await card.evalJS<Strip>(READ_STRIP);
        note(`folded: ${JSON.stringify(folded)}`);
        expect(folded.tiles, "every pending entry has a tile").toBe(COUNT);
        expect(folded.lines, "the drawn tiles stand on three lines").toBe(3);
        expect(folded.shown, "more than one tile to a line").toBeGreaterThan(3);
        expect(folded.shown, "and some are folded").toBeLessThan(COUNT);
        expect(folded.more, "the count says how many it hides").toBe(`+${COUNT - folded.shown}`);
        expect(folded.moreOnLastLine, "the count stands on the last line shown").toBe(true);

        // ── 2. The count unfolds the strip, and folds it again ─────────────
        await card.click(MORE);
        await card.waitForCondition<boolean>(
          `document.querySelector(${JSON.stringify(MORE)})?.textContent === "Fewer"`,
          { timeoutMs: 5000 },
        );
        const unfolded = await card.evalJS<Strip>(READ_STRIP);
        note(`unfolded: ${JSON.stringify(unfolded)}`);
        expect(unfolded.shown, "a press on the count shows every tile").toBe(COUNT);
        expect(unfolded.lines, "on more than three lines").toBeGreaterThan(3);

        await card.click(MORE);
        await card.waitForCondition<boolean>(
          `(document.querySelector(${JSON.stringify(MORE)})?.textContent ?? "").startsWith("+")`,
          { timeoutMs: 5000 },
        );
        const refolded = await card.evalJS<Strip>(READ_STRIP);
        expect(refolded, "a second press folds the same tiles again").toEqual(folded);

        // ── 3. The sketch's arcs are one range, inside the row ─────────────
        const run = await card.evalJS<{ chips: string[]; inside: boolean }>(
          `(() => {
             const row = document.querySelector(${JSON.stringify(SKETCH_ROW)});
             const chips = Array.from(row?.querySelectorAll(".tug-cycle-waits-chip") ?? []);
             const box = row?.getBoundingClientRect();
             return {
               chips: chips.map((c) => (c.textContent ?? "").trim()),
               inside: box !== undefined && chips.every((c) => c.getBoundingClientRect().right <= box.right + 0.5 && c.getBoundingClientRect().left >= box.left - 0.5),
             };
           })()`,
        );
        note(`run: ${JSON.stringify(run)}`);
        expect(run.chips, "the sketch's arcs are written as one range").toEqual([`1–${COUNT}`]);
        expect(run.inside, "and the run ends inside the row").toBe(true);

        // ── 4. In All the forty-eight are one block ────────────────────────
        await card.click(VIEW_ALL);
        await card.waitForCondition<boolean>(
          `document.querySelectorAll(${JSON.stringify(MAP_TILES)}).length === ${COUNT}`,
          { timeoutMs: 10000 },
        );
        const map = await card.evalJS<{
          tiles: number;
          lefts: number;
          blocks: number;
          wires: number;
          scrollHeight: number;
          scrollWidth: number;
          clientWidth: number;
        }>(
          `(() => {
             const map = document.querySelector(${JSON.stringify(MAP)});
             const tiles = Array.from(document.querySelectorAll(${JSON.stringify(MAP_TILES)}));
             return {
               tiles: tiles.length,
               lefts: new Set(tiles.map((t) => Math.round(t.getBoundingClientRect().left))).size,
               blocks: document.querySelectorAll(${JSON.stringify(`${SURFACE} [data-slot="cycle-map-block"]`)}).length,
               wires: document.querySelectorAll(${JSON.stringify(`${SURFACE} .tug-cycle-map-wire`)}).length,
               // The drawn height, not the box's: the host caps the box and scrolls inside it.
               scrollHeight: map?.scrollHeight ?? 0,
               scrollWidth: map?.scrollWidth ?? 0,
               clientWidth: map?.clientWidth ?? 0,
             };
           })()`,
        );
        note(`map: ${JSON.stringify(map)}`);
        expect(map.tiles, "every entry has a tile on the map").toBe(COUNT);
        expect(map.lefts, "the tiles stand side by side").toBeGreaterThan(1);
        expect(map.blocks, "as one block").toBe(1);
        expect(map.wires, "with one wire, from the sketch into the block").toBe(1);
        expect(map.scrollHeight, "drawn shorter than the column it replaces").toBeLessThan(COLUMN_HEIGHT);
        expect(map.scrollWidth, "and no wider than the card").toBeLessThanOrEqual(map.clientWidth + 0.5);
      } finally {
        await app.close();
        rmTempTugbank(tugbankPath);
      }
    },
    TEST_TIMEOUT_MS,
  );
});
