/**
 * at0920-cycle-strip-folds-many.test.ts — a cycle of many entries on the
 * Cycles & Arcs card: its map holds the forty-eight as one block inside the
 * card's width, no line stands under it, and its sketch's run of arcs is one
 * range.
 *
 * This file asserted the Pending view's strip, and then a ledger with a line
 * per arc behind the count's chevron. The map is back on the card, the same
 * map the shade draws, so the guarantee that many entries never widen the
 * card is asserted on the card's map, and a sketch's arcs are still written
 * as one range in the head of the sketch's reading, raised from its seal on
 * the map.
 *
 * The fixture is a real cycle written through `tugtool`: one sketch and
 * forty-eight entries from it, none waiting on another and none started, so
 * every entry is ready.
 *
 * What only the rendered card can say, and so what is asserted here:
 *
 *   1. The cycle is its name line and its map; its count reads `0/48`.
 *      Reversed 2026-12-23: the first ready entry had a line under the map.
 *      Only a running arc has one now, and a ready one opens from its tile.
 *   2. The card's map draws the forty-eight as one block, every tile inside
 *      the card's width, with no sideways overflow in the map or the cycle.
 *   3. The reading of the sketch writes its arcs as the one range `1–48`,
 *      and the run ends inside the reading as the overlay draws it.
 *   4. On the Session card's shade, whose Cycle page is the cycle's one drawing,
 *      the forty-eight are one block: tiles side by side on a frame with one
 *      wire in from the sketch, drawn far shorter than the one column they
 *      would otherwise stand in, with no sideways overflow. The cycle is
 *      written under the card's session, so its shade shows it.
 *
 * @covers tugdeck/src/components/tugways/cycle-surface/cycle-surface.tsx
 * @covers tugdeck/src/components/tugways/cycle-surface/cycle-surface.css
 * @covers tugdeck/src/components/tugways/cycle-surface/cycle-rail.tsx
 * @covers tugdeck/src/components/tugways/cycle-surface/cycle-rail.css
 * @covers tugdeck/src/components/tugways/cycle-surface/cycle-map-well.tsx
 * @covers tugdeck/src/components/tugways/cycle-surface/cycle-mapped.tsx
 * @covers tugdeck/src/components/tugways/cycle-surface/cycle-map.tsx
 * @covers tugdeck/src/components/tugways/cycle-surface/cycle-map-layout.ts
 * @covers tugdeck/src/components/tugways/cycle-surface/cycle-sketch.tsx
 * @covers tugdeck/src/components/tugways/cycle-surface/cycle-lines.ts
 * @covers tugdeck/src/components/tugways/cycle-surface/cycle-waits.tsx
 * @covers tugdeck/src/components/tugways/cycle-surface/cycle-waits.css
 * @covers tugdeck/src/components/tugways/cycle-surface/cycle-waits-runs.ts
 * @covers tugdeck/src/lib/lazy/load-tuggraphics.ts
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
import { seedShadePage } from "./cycle-shade-page-fixture";
import { overlayReady } from "./overlay-fixture";

const SHOULD_RUN = process.env.TUGAPP_APP_TEST === "1";
const TEST_TIMEOUT_MS = 180_000;

const SID = "a7c0d1ea-0000-4000-8000-000000000920";
const CYCLE_NAME = "at0920-cycle";
const COUNT = 48;

const CARD = ".arcs-section";
const SURFACE = `${CARD} [data-slot="cycle-surface"]`;
const LINES = `${SURFACE} [data-slot="cycle-surface-asset"][data-kind="entry"]`;
/** The card's map, and the sketch's seal on it. */
const CARD_MAP = `${SURFACE} [data-slot="cycle-map"]`;
const SEAL = `${CARD_MAP} .cycle-map-seal[aria-label="Sketch A"]`;
/** The reading as the overlay draws it, beside the sidebar. */
const PANEL = `[data-slot="overlay-side-panel"]`;
/** The Session card's shade, and the map it draws. */
const SHADE_BODY = '[data-card-id="A"] [data-slot="session-cycle-shade"]';
const SHADE_MAP = `${SHADE_BODY} [data-slot="cycle-map"]`;
/** The full-size height of the one column the forty-eight would stand in without a block: pad, rows, less the last row's gap. */
const COLUMN_HEIGHT = 2 * 10 + COUNT * 58 - (58 - 42);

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
    // As the card's session: a cycle is filed under the session that wrote it,
    // which is how a session bound to no arc finds its cycle on its shade.
    tugtool(args, { cwd: projectDir(), binaryRoot: cli.binaryRoot, env: { ...cli.env, TUG_SESSION_ID: SID }, stdin }).trim();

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


describe.skipIf(!SHOULD_RUN)("AT0920: a cycle of many entries is one block on the card's map, inside the card's width", () => {
  test(
    "the card's map holds the forty-eight as one block inside the card, no line stands under it, and the sketch's arcs are one range in its reading",
    async () => {
      const tugbankPath = mkTempTugbank();
      seedTugbankForLaunch(tugbankPath, { sourceTreePath: CHECKOUT });
      // The Cycle page is the one that draws the shade's map.
      seedShadePage(tugbankPath, "cycle");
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

        await card.waitForCondition<boolean>(
          `document.querySelectorAll(${JSON.stringify(`${CARD_MAP} .cycle-map-tile`)}).length === ${COUNT}`,
          { timeoutMs: 10000 },
        );
        const glance = await card.evalJS<{
          lines: string[];
          count: string;
          tiles: number;
          lefts: number;
          blocks: number;
          inside: boolean;
          mapSideways: number;
          sideways: number;
        }>(
          `(() => {
             const surface = document.querySelector(${JSON.stringify(SURFACE)});
             const map = document.querySelector(${JSON.stringify(CARD_MAP)});
             const lines = Array.from(document.querySelectorAll(${JSON.stringify(LINES)}));
             const tiles = Array.from(map.querySelectorAll(".cycle-map-tile"));
             const box = surface.getBoundingClientRect();
             return {
               lines: lines.map((el) => el.getAttribute("data-asset") ?? ""),
               count: (surface.querySelector('[data-slot="cycle-surface-landed"]')?.textContent ?? "").trim(),
               tiles: tiles.length,
               lefts: new Set(tiles.map((t) => Math.round(t.getBoundingClientRect().left))).size,
               blocks: map.querySelectorAll('[data-slot="cycle-map-block"]').length,
               inside: tiles.every((t) => t.getBoundingClientRect().left >= box.left - 0.5 && t.getBoundingClientRect().right <= box.right + 0.5),
               mapSideways: map.scrollWidth - map.clientWidth,
               sideways: surface.scrollWidth - surface.clientWidth,
             };
           })()`,
        );
        note(`card: ${JSON.stringify(glance)}`);

        // ── 1. The name line and the map, and no line ──────────────────────
        expect(glance.lines, "none of the forty-eight is running, so none has a line").toEqual([]);
        expect(glance.count, "the count says how many there are").toBe(`0/${COUNT}`);

        // ── 2. The card's map holds the forty-eight inside the card ────────
        expect(glance.tiles, "every entry has a tile on the card's map").toBe(COUNT);
        expect(glance.lefts, "the tiles stand side by side").toBeGreaterThan(1);
        expect(glance.blocks, "as one block").toBe(1);
        expect(glance.inside, "every tile stands inside the card's width").toBe(true);
        expect(glance.mapSideways, "the map has no sideways overflow").toBeLessThanOrEqual(1);
        expect(glance.sideways, "and neither has the cycle").toBeLessThanOrEqual(1);

        // ── 3. The sketch's arcs are one range, inside its reading ─────────
        const ui = await overlayReady(app);
        await card.click(SEAL);
        await ui.waitForCondition<boolean>(
          `document.querySelector(${JSON.stringify(`${PANEL} .cycle-waits-chip`)}) !== null`,
          { timeoutMs: 10000 },
        );
        const run = await ui.evalJS<{ chips: string[]; inside: boolean }>(
          `(() => {
             const panel = document.querySelector(${JSON.stringify(PANEL)});
             const chips = Array.from(panel?.querySelectorAll(".cycle-waits-chip") ?? []);
             const box = panel?.getBoundingClientRect();
             return {
               chips: chips.map((c) => (c.textContent ?? "").trim()),
               inside: box !== undefined && chips.every((c) => c.getBoundingClientRect().right <= box.right + 0.5 && c.getBoundingClientRect().left >= box.left - 0.5),
             };
           })()`,
        );
        note(`run: ${JSON.stringify(run)}`);
        expect(run.chips, "the sketch's arcs are written as one range").toEqual([`1–${COUNT}`]);
        expect(run.inside, "and the run ends inside the reading").toBe(true);

        // ── 4. On the shade the forty-eight are one block ──────────────────
        const shade = app.body("A");
        await shade.waitForCondition<boolean>(
          `(document.querySelector(${JSON.stringify(`${SHADE_BODY} [data-slot="cycle-surface-name"]`)})?.textContent ?? "").includes(${JSON.stringify(CYCLE_NAME)})`,
          { timeoutMs: 30000 },
        );
        await app.dispatchControlAction("toggle-arc-shade");
        await shade.waitForCondition<boolean>(
          `document.querySelectorAll(${JSON.stringify(`${SHADE_MAP} .cycle-map-tile`)}).length === ${COUNT}
             && document.querySelector(${JSON.stringify(`${SHADE_MAP} [data-slot="cycle-map-block"]`)}) !== null
             && document.querySelector(${JSON.stringify(`${SHADE_MAP} .cycle-map-wire`)}) !== null`,
          { timeoutMs: 10000 },
        );
        const map = await shade.evalJS<{
          tiles: number;
          lefts: number;
          blocks: number;
          wires: number;
          scrollHeight: number;
          scrollWidth: number;
          clientWidth: number;
        }>(
          `(() => {
             const map = document.querySelector(${JSON.stringify(SHADE_MAP)});
             const tiles = Array.from(map.querySelectorAll(".cycle-map-tile"));
             return {
               tiles: tiles.length,
               lefts: new Set(tiles.map((t) => Math.round(t.getBoundingClientRect().left))).size,
               blocks: map.querySelectorAll('[data-slot="cycle-map-block"]').length,
               wires: map.querySelectorAll(".cycle-map-wire").length,
               // The drawn height, not the box's: the host caps the box and scrolls inside it.
               scrollHeight: map.scrollHeight,
               scrollWidth: map.scrollWidth,
               clientWidth: map.clientWidth,
             };
           })()`,
        );
        note(`shade map: ${JSON.stringify(map)}`);
        expect(map.tiles, "every entry has a tile on the shade's map").toBe(COUNT);
        expect(map.lefts, "the tiles stand side by side").toBeGreaterThan(1);
        expect(map.blocks, "as one block").toBe(1);
        expect(map.wires, "with one wire, from the sketch into the block").toBe(1);
        expect(map.scrollHeight, "drawn shorter than the column it replaces").toBeLessThan(COLUMN_HEIGHT);
        expect(map.scrollWidth, "and no wider than the shade").toBeLessThanOrEqual(map.clientWidth + 0.5);
      } finally {
        await app.close();
        rmTempTugbank(tugbankPath);
      }
    },
    TEST_TIMEOUT_MS,
  );
});
