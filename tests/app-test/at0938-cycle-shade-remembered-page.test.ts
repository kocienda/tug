/**
 * at0938-cycle-shade-remembered-page.test.ts — the Session card's cycle shade
 * rises on the page the card kept, and a tile press on the Cycle page takes
 * that arc to the Arc page, which the card then keeps.
 *
 * The fixture is a real cycle of two entries, each carried by a real arc with
 * a stamped plan whose first step is open; the card's session works entry 1's
 * arc. The card kept the Cycle page, written into the tugbank it launches
 * with. What is read:
 *
 *   1. The shade rises on the Cycle page: the map alone, at the map's size, with
 *      no line, and the arc in hand's verbs in the shade's foot. Nothing at
 *      rise rewrote the page the card kept.
 *   2. A press on entry 2's tile turns to the Arc page, with that arc on the
 *      line, open to its steps and its links, in the one press. The foot
 *      keeps an arc's verbs.
 *   3. The card keeps the Arc page now.
 *
 * This file asserted the Map page of four: an arc opened under the full-scale
 * map by a tile press, with no page change, and closed by a second. The shade
 * has two pages now and the map stands alone on its own, so that decision is
 * reversed: the press is asserted as the turn to the Arc page.
 *
 * @covers tugdeck/src/components/tugways/cycle-surface/cycle-mapped.tsx
 * @covers tugdeck/src/components/tugways/cycle-surface/cycle-shade-pages.ts
 * @covers tugdeck/src/components/tugways/cycle-surface/cycle-map-well.tsx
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
import { SHADE_PAGE_DOMAIN, seedShadePage, shadePageKey } from "./cycle-shade-page-fixture";

const SHOULD_RUN = process.env.TUGAPP_APP_TEST === "1";
const TEST_TIMEOUT_MS = 180_000;

const SID = "a7c0d1ea-0000-4000-8000-000000000938";
const CYCLE_NAME = "at0938-cycle";
const FIRST = "at0938-first";
const SECOND = "at0938-second";

const SHADE = '[data-card-id="A"] [data-slot="session-arc-shade"]';
const BODY = `${SHADE} [data-slot="session-cycle-shade"]`;
const SURFACE = `${BODY} [data-slot="cycle-surface"]`;
const MAP = `${SURFACE} [data-slot="cycle-map"]`;
const LIST = `${SURFACE} [data-slot="cycle-surface-list"]`;
const FOOT = `${SURFACE} [data-slot="cycle-shade-foot"]`;
/** A tile by its entry's number: the map names a tile "<n>, <where it stands>". */
const tile = (n: number): string => `${MAP} .cycle-map-tile[aria-label^="${n}, "]`;

const CHECKOUT = realpathSync(resolve(import.meta.dir, "..", ".."));
let scratch: ArcScratchRepo | null = null;
let fixtureDir = "";
const projectDir = (): string => scratch?.repo ?? "";

beforeAll(() => {
  if (!SHOULD_RUN) return;
  scratch = makeArcScratchRepo({
    prefix: "at0938",
    checkout: CHECKOUT,
    files: {
      "briefs/first.md": "# First brief\n\nThe session's own arc.\n",
      "briefs/second.md": "# Second brief\n\nAnother running arc.\n",
    },
  });
  const cli = scratch.cli;
  const run = (args: string[], stdin?: string): string =>
    tugtool(args, { cwd: projectDir(), binaryRoot: cli.binaryRoot, env: cli.env, stdin }).trim();

  const first = createArc(projectDir(), FIRST, "at0938 first", cli);
  recordStampedPlan(projectDir(), FIRST, first.worktree, { ...cli, rows: 4 });
  const second = createArc(projectDir(), SECOND, "at0938 second", cli);
  recordStampedPlan(projectDir(), SECOND, second.worktree, { ...cli, rows: 3 });

  // `sketch record` prints "sketch <id> v1 (minted)"; the id is its second word.
  const recorded = run(["sketch", "record"], "# Sketch\n\nRise on the page the card kept.\n");
  const cycleId = run(["cycle", "create", "--name", CYCLE_NAME]);
  run(["cycle", "add-sketch", cycleId, recorded.split(/\s+/)[1] ?? ""]);
  run(["cycle", "add-entry", cycleId, "--brief", "briefs/first.md", "--from", "A"]);
  run(["cycle", "add-entry", cycleId, "--brief", "briefs/second.md", "--from", "A"]);
  run(["cycle", "attach", cycleId, "1", FIRST]);
  run(["cycle", "attach", cycleId, "2", SECOND]);
  fixtureDir = seedScratchSession(projectDir(), SID);
});

afterAll(() => {
  if (!SHOULD_RUN) return;
  rmArcScratchRepo(scratch);
  rmScratchSession(fixtureDir);
});

interface PageReading {
  page: string | null;
  /** The width of the map's first tile, in layout px, or null where no map is drawn. */
  mapTile: number | null;
  assets: string[];
  opened: string[];
  steps: number;
  links: number;
  footVerbs: number;
}

const readPage = `(() => {
  const surface = document.querySelector(${JSON.stringify(SURFACE)});
  const list = document.querySelector(${JSON.stringify(LIST)});
  const assets = Array.from(list?.querySelectorAll('[data-slot="cycle-surface-asset"]') ?? []);
  return {
    page: surface?.getAttribute("data-page") ?? null,
    mapTile: document.querySelector(${JSON.stringify(`${MAP} .cycle-map-tile`)})?.offsetWidth ?? null,
    assets: assets.map((el) => el.getAttribute("data-asset")),
    opened: assets.filter((el) => el.hasAttribute("data-open")).map((el) => el.getAttribute("data-asset")),
    steps: list?.querySelectorAll('[data-slot="cycle-surface-steps"], [data-slot="cycle-surface-body"]').length ?? 0,
    links: surface?.querySelectorAll('[data-slot="cycle-arc-brief"]').length ?? 0,
    footVerbs: document.querySelectorAll(${JSON.stringify(`${FOOT} [data-slot="cycle-arc-verbs"]`)}).length,
  };
})()`;

/** The shade raised, its rise over, and no adjustment pending. */
const settledCondition = `(() => {
  const shade = document.querySelector(${JSON.stringify(SHADE)});
  if (shade?.getAttribute("data-raised") !== "true") return false;
  const surface = document.querySelector(${JSON.stringify(SURFACE)});
  if (surface === null || surface.dataset.cycleAdjustPending !== undefined) return false;
  return shade.getAnimations().length === 0 && getComputedStyle(shade).transform === "none";
})()`;

describe.skipIf(!SHOULD_RUN)("AT0938: the shade rises on the page the card kept", () => {
  test(
    "the Cycle page it kept: the map alone, and a tile press that takes its arc to the Arc page",
    async () => {
      const tugbankPath = mkTempTugbank();
      seedTugbankForLaunch(tugbankPath, { sourceTreePath: CHECKOUT });
      seedShadePage(tugbankPath, "cycle");
      const app = await launchTugApp({
        testName: "at0938-cycle-shade-remembered-page",
        env: { TUGBANK_PATH: tugbankPath, TUG_DATA_DIR: scratch?.dataRoot ?? "" },
      });
      try {
        await app.seedDeckState({ state: sessionCardShape(), focusCardId: "A" });
        await app.waitForCondition<boolean>(
          `(typeof window.__tug !== "undefined") && window.__tug.assertHostRootRegistered("A")`,
        );
        await app.spawnSessionResume("A", { tugSessionId: SID, projectDir: projectDir() });
        await app.awaitEngineReady("A", { timeoutMs: 15000 });

        // The session works entry 1's arc, so its shade shows this cycle.
        bindArc(projectDir(), FIRST, SID, { binaryRoot: CHECKOUT, env: scratch?.cli.env });
        const card = app.body("A");
        await card.waitForCondition<boolean>(
          `(document.querySelector(${JSON.stringify(`${BODY} [data-slot="cycle-surface-name"]`)})?.textContent ?? "").includes(${JSON.stringify(CYCLE_NAME)})`,
          { timeoutMs: 30000 },
        );
        await app.dispatchControlAction("toggle-arc-shade");
        await card.waitForCondition<boolean>(settledCondition, { timeoutMs: 10000 });

        const keptPage = (): Promise<string | null> =>
          card.evalJS<string | null>(
            `(() => { const v = window.__tug.getTugbankValue(${JSON.stringify(SHADE_PAGE_DOMAIN)}, ${JSON.stringify(shadePageKey("A"))}); return v === null ? null : v.value; })()`,
          );

        // 1. Risen on the Cycle page: the map alone, at the map's size.
        const risen = await card.evalJS<PageReading>(readPage);
        note("at0938 risen", JSON.stringify(risen));
        expect(risen.page, "the shade rises on the page the card kept").toBe("cycle");
        expect(risen.mapTile, "the Cycle page draws the map at its one size, a tile 46 px wide").toBe(46);
        expect(risen.assets, "and no line: the map stands alone").toEqual([]);
        expect(risen.footVerbs, "the arc in hand's verbs stand in the shade's foot").toBe(1);
        expect(await keptPage(), "nothing at rise rewrote the page the card kept").toBe("cycle");

        // 2. A press on entry 2's tile takes that arc to the Arc page.
        await card.click(tile(2));
        await card.waitForCondition<boolean>(
          `document.querySelector(${JSON.stringify(`${LIST} [data-slot="cycle-surface-asset"][data-asset="e2"][data-open]`)}) !== null`,
          { timeoutMs: 8000 },
        );
        await card.waitForCondition<boolean>(settledCondition, { timeoutMs: 10000 });
        const second = await card.evalJS<PageReading>(readPage);
        note("at0938 second opened", JSON.stringify(second));
        expect(second.page, "the press turns to the Arc page").toBe("arc");
        expect(second.mapTile, "which draws no map").toBeNull();
        expect(second.opened, "with entry 2 on the line, open").toEqual(["e2"]);
        expect(second.steps, "to its steps").toBe(1);
        expect(second.links, "and its brief").toBe(1);
        expect(second.footVerbs, "the foot keeps an arc's verbs").toBe(1);

        // 3. The card keeps the page it turned to.
        expect(await keptPage(), "the card keeps the Arc page").toBe("arc");
      } finally {
        await app.close();
        rmTempTugbank(tugbankPath);
      }
    },
    TEST_TIMEOUT_MS,
  );
});
