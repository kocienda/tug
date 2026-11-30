/**
 * at0899-cycles-arcs-card-section.test.ts — a cycle on the Cycles & Arcs
 * card: its surface mounts in the Active view, its header names its project,
 * All shows the map and a row per asset, the header and map hold the top of
 * the card, a press on the map
 * reveals that entry's row below them, folding leaves the strip, and the card
 * still has one vertical scroller.
 *
 * The fixture is a real cycle, written through the verbs that write one in
 * life: `tugtool sketch record` keeps a sketch, `tugtool cycle create` opens
 * the cycle, and `add-sketch` and `add-entry` give it one sketch and three
 * entries. No arc is opened, so the first entry reads ready and the two that
 * wait on it read waiting. The card draws the cycle with `CycleSurface`, the
 * component the Session card's cycle shade mounts.
 *
 * What only the rendered card can say, and so what is asserted here:
 *
 *   - the surface mounts in the Active view, and All shows the map: three
 *     tiles and one seal, and a row for the sketch and for each entry;
 *   - a cycle is no row of the card's list of loose arcs;
 *   - a press on a tile opens that entry's row and reveals it: on a card too
 *     short to show it, the card scrolls, the header and map stay at the top
 *     of the card, opaque, and the row ends below them and in view;
 *   - the card has one vertical scroller: the card root is the only element
 *     inside it that can scroll up and down;
 *   - folding leaves the strip: the map and every asset row go, and the
 *     surface holds one segment per entry.
 *
 * The surface's own parts on the card are read into the `cycles-arcs-card`
 * style census before anything but the view is pressed.
 *
 * @covers tugdeck/src/components/arcs/arcs-card.tsx
 * @covers tugdeck/src/components/arcs/arcs-card.css
 * @covers tugdeck/src/components/arcs/arcs-projection.ts
 * @covers tugdeck/src/components/tugways/cycle-surface/cycle-surface.tsx
 * @covers tugdeck/src/components/tugways/cycle-surface/cycle-surface.css
 * @covers tugdeck/src/components/tugways/cycle-map.tsx
 * @covers tugdeck/src/components/tugways/cycle-map.css
 * @covers tugdeck/src/components/tugways/cycle-waits.tsx
 * @covers tugdeck/src/components/tugways/cycle-seal.tsx
 * @covers tugdeck/src/components/tugways/cycle-entry-mark.tsx
 */

import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { mkdirSync, realpathSync, writeFileSync } from "node:fs";
import { basename, join, resolve } from "node:path";

import { launchTugApp, note } from "./_harness";
import { kindBody } from "./_harness/card-reach";
import { sessionCardShape } from "./_harness/shapes";
import { censusRead, expectCensus } from "./_harness/style-census";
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

const SID = "a7c0d1ea-0000-4000-8000-000000000899";
const CYCLE_NAME = "at0899-cycle";

const CARD = ".arcs-section";
const SURFACE = `${CARD} [data-slot="cycle-surface"]`;
const PIN = `${SURFACE} [data-slot="cycle-surface-pin"]`;
const VIEW = `${SURFACE} [data-slot="tug-choice-group"]`;
const VIEW_ALL = `${VIEW} [data-choice-value="all"]`;
const MAP = `${PIN} .tug-cycle-map`;
const TILES = `${MAP} .tug-cycle-map-tile`;
const SEALS = `${MAP} .tug-cycle-map-seal`;
const STRIP = `${PIN} [data-slot="cycle-surface-strip"]`;
const FOLD = `${PIN} button[aria-label="Hide the map"]`;
const ASSETS = `${SURFACE} [data-slot="cycle-surface-asset"]`;
const ENTRIES = `${ASSETS}[data-kind="entry"]`;
const SKETCHES = `${ASSETS}[data-kind="sketch"]`;
const entryRow = (n: number): string => `${ENTRIES}[data-asset="e${n}"]`;
/** A tile by its entry's number: the map names a tile "<n>, <its brief's title> · <where it stands>". */
const tile = (n: number): string => `${TILES}[aria-label^="${n}, "]`;

/** This checkout — the build under test, and never the tree a cycle is cut in. */
const CHECKOUT = realpathSync(resolve(import.meta.dir, "..", ".."));
let scratch: ArcScratchRepo | null = null;
let fixtureDir = "";
const projectDir = (): string => scratch?.repo ?? "";

beforeAll(() => {
  if (!SHOULD_RUN) return;
  scratch = makeArcScratchRepo({ prefix: "at0899", checkout: CHECKOUT });
  const cli = scratch.cli;
  const run = (args: string[], stdin?: string): string =>
    tugtool(args, {
      cwd: projectDir(),
      binaryRoot: cli.binaryRoot,
      env: cli.env,
      stdin,
    }).trim();

  // Three briefs on disk, so each entry's row has a brief to name.
  mkdirSync(join(projectDir(), "briefs"), { recursive: true });
  for (const name of ["one", "two", "three"]) {
    writeFileSync(
      join(projectDir(), "briefs", `at0899-${name}.md`),
      `# at0899 brief ${name}\n\nA brief the cycle carries.\n`,
    );
  }

  // `sketch record` prints "sketch <id> v1 (minted)"; the id is its second word.
  const recorded = run(
    ["sketch", "record"],
    "Draw the cycle on the card.\n\nA pin over one row per asset.\n",
  );
  const sketchId = recorded.split(/\s+/)[1] ?? "";
  const cycleId = run(["cycle", "create", "--name", CYCLE_NAME]);
  run(["cycle", "add-sketch", cycleId, sketchId]);
  run(["cycle", "add-entry", cycleId, "--brief", "briefs/at0899-one.md", "--from", "A"]);
  run(["cycle", "add-entry", cycleId, "--brief", "briefs/at0899-two.md", "--wait", "1", "--from", "A"]);
  run(["cycle", "add-entry", cycleId, "--brief", "briefs/at0899-three.md", "--wait", "1", "--from", "A"]);

  // A second cycle, shelved: it is drawn nowhere but in the Shelved
  // disclosure at the card's foot, whose head the census reads.
  const shelvedId = run(["cycle", "create", "--name", "at0899-shelved"]);
  const second = run(["sketch", "record"], "A cycle that is shelved.\n");
  run(["cycle", "add-sketch", shelvedId, second.split(/\s+/)[1] ?? ""]);
  run(["cycle", "add-entry", shelvedId, "--brief", "briefs/at0899-one.md", "--from", "A"]);
  run(["cycle", "shelve", shelvedId]);

  fixtureDir = seedScratchSession(projectDir(), SID);
});

afterAll(() => {
  if (!SHOULD_RUN) return;
  rmArcScratchRepo(scratch);
  rmScratchSession(fixtureDir);
});

describe.skipIf(!SHOULD_RUN)("AT0899: a cycle is a surface on the Cycles & Arcs card", () => {
  test(
    "the surface mounts in Active, All shows the map, a tile press reveals its row under the pinned map, and folding leaves the strip",
    async () => {
      const tugbankPath = mkTempTugbank();
      seedTugbankForLaunch(tugbankPath, { sourceTreePath: CHECKOUT });
      const app = await launchTugApp({
        testName: "at0899-cycles-arcs-card-section",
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

        // ── The surface mounts in the Active view ──────────────────────────
        await card.waitForCondition<boolean>(
          `document.querySelector(${JSON.stringify(SURFACE)}) !== null`,
          { timeoutMs: 30000 },
        );
        const rising = await card.evalJS<{ view: string | null; host: string | null; maps: number }>(
          `(() => ({
             view: document.querySelector(${JSON.stringify(`${VIEW} [data-state="active"]`)})?.getAttribute("data-choice-value") ?? null,
             host: document.querySelector(${JSON.stringify(SURFACE)})?.getAttribute("data-host") ?? null,
             maps: document.querySelectorAll(${JSON.stringify(MAP)}).length,
           }))()`,
        );
        note(`rising: ${JSON.stringify(rising)}`);
        expect(rising.host, "the card is the rail host").toBe("rail");
        expect(rising.view, "the card's cycles rise in the Active view").toBe("active");
        expect(rising.maps, "the Active view draws its one line, not the map").toBe(0);

        // ── All shows the map and a row per asset ──────────────────────────
        await card.click(VIEW_ALL);
        await card.waitForCondition<boolean>(
          `document.querySelectorAll(${JSON.stringify(TILES)}).length === 3`,
          { timeoutMs: 10000 },
        );
        const mounted = await card.evalJS<{
          surfaces: number;
          name: string;
          project: string;
          seals: number;
          entries: string[];
          states: string[];
          sketches: number;
          strip: number;
          cells: number;
          titles: string[];
        }>(
          `(() => {
             const all = (sel) => Array.from(document.querySelectorAll(sel));
             return {
               surfaces: all(${JSON.stringify(SURFACE)}).length,
               name: (document.querySelector(${JSON.stringify(`${PIN} [data-slot="cycle-surface-name"]`)})?.textContent ?? "").trim(),
               project: (document.querySelector(${JSON.stringify(`${PIN} [data-slot="cycle-surface-project"]`)})?.textContent ?? "").trim(),
               seals: all(${JSON.stringify(SEALS)}).length,
               entries: all(${JSON.stringify(ENTRIES)}).map((el) => el.getAttribute("data-asset") ?? ""),
               states: all(${JSON.stringify(ENTRIES)}).map((el) => el.getAttribute("data-state") ?? ""),
               sketches: all(${JSON.stringify(SKETCHES)}).length,
               strip: all(${JSON.stringify(STRIP)}).length,
               cells: all(${JSON.stringify(`${CARD} .tug-list-view-cell`)}).length,
               titles: all(${JSON.stringify(`${ENTRIES} [data-slot="cycle-surface-headline"]`)}).map((el) => (el.textContent ?? "").trim()),
             };
           })()`,
        );
        note(`mounted: ${JSON.stringify(mounted)}`);
        expect(mounted.surfaces, "one cycle, one surface").toBe(1);
        expect(mounted.name, "the header names the cycle").toBe(CYCLE_NAME);
        expect(mounted.project, "the header names the cycle's project").toBe(basename(projectDir()));
        expect(mounted.seals, "the map seals the cycle's one sketch").toBe(1);
        expect(mounted.entries, "one row per entry, in entry order").toEqual(["e1", "e2", "e3"]);
        expect(mounted.states, "the first entry is ready and the others wait on it").toEqual([
          "ready",
          "waiting",
          "waiting",
        ]);
        expect(mounted.sketches, "the sketch has a row").toBe(1);
        expect(mounted.titles, "each entry's row is headed by its brief's title").toEqual([
          "at0899 brief one",
          "at0899 brief two",
          "at0899 brief three",
        ]);
        expect(mounted.strip, "an open cycle draws its map, not its strip").toBe(0);
        expect(mounted.cells, "a cycle is no row of the list of loose arcs").toBe(0);

        // ── The surface's parts on the card, in the style census ───────────
        expectCensus(
          "cycles-arcs-card",
          await censusRead(card, [
            { selector: SURFACE },
            { selector: PIN },
            { selector: `${PIN} [data-slot="cycle-surface-header"]` },
            { selector: `${PIN} [data-slot="cycle-surface-name"]` },
            // The header's two controls on a cycle with no arc running.
            { selector: `${PIN} [data-slot="cycle-surface-shelve"]` },
            { selector: `${PIN} [data-slot="cycle-surface-drop-all"]` },
            { selector: `${PIN} .tug-cycle-surface-well` },
            { selector: entryRow(1) },
            { selector: `${entryRow(1)} .tug-cycle-surface-number` },
            { selector: `${entryRow(1)} .tug-cycle-surface-content` },
            { selector: SKETCHES },
            { selector: `${SURFACE} [data-slot="cycle-surface-footer"]` },
            // The Shelved disclosure's head, folded, at the card's foot.
            { selector: `${CARD} [data-slot="arcs-shelved"]` },
            { selector: `${CARD} [data-slot="arcs-shelved-head"]` },
          ]),
        );

        // ── A press on a tile reveals that row, under the pinned map ───────
        // The card is far shorter than its rail here, so it is held to the
        // height of a short sidebar: the pressed row starts out of view.
        await card.evalJS<boolean>(
          `(() => {
             const root = document.querySelector(${JSON.stringify(CARD)});
             const pin = document.querySelector(${JSON.stringify(PIN)});
             if (!root || !pin) return false;
             root.style.blockSize = (pin.offsetHeight + 150) + "px";
             root.style.flex = "none";
             return true;
           })()`,
        );
        await card.click(tile(3));
        const under = `(() => {
          const pin = document.querySelector(${JSON.stringify(PIN)});
          const row = document.querySelector(${JSON.stringify(entryRow(3))});
          const root = document.querySelector(${JSON.stringify(CARD)});
          if (!pin || !row || !root) return null;
          const rootBox = root.getBoundingClientRect();
          const rowBox = row.getBoundingClientRect();
          const pinBox = pin.getBoundingClientRect();
          return {
            open: row.getAttribute("data-open") === "true",
            chosen: document.querySelector(${JSON.stringify(tile(3))})?.hasAttribute("data-chosen") === true,
            // The row's top against the pin's foot, and its foot against the card's.
            gap: Math.round(rowBox.top - pinBox.bottom),
            over: Math.round(rowBox.bottom - rootBox.bottom),
            pinTop: Math.round(pinBox.top - rootBox.top),
            scrollTop: Math.round(root.scrollTop),
            // What the scroll had to work with, for a failure to read.
            rootClient: root.clientHeight,
            rootScroll: root.scrollHeight,
            rowHeight: Math.round(rowBox.height),
            pinPosition: getComputedStyle(pin).position,
            // The pin's ground: rows pass under it, so it must be opaque.
            pinAlpha: (() => {
              const m = getComputedStyle(pin).backgroundColor.match(/\\/\\s*([\\d.]+)\\s*\\)$|rgba\\([^)]*,\\s*([\\d.]+)\\)$/);
              return m === null ? 1 : Number(m[1] ?? m[2]);
            })(),
          };
        })()`;
        // A wait that runs out is reported by the reading below, which says
        // which part of the press did not land.
        await card
          .waitForCondition<boolean>(
            `(() => { const r = ${under}; return r !== null && r.open && r.scrollTop > 0 && r.gap >= -1 && (r.over <= 1 || Math.abs(r.gap) <= 1); })()`,
            { timeoutMs: 5000 },
          )
          .catch(() => undefined);
        const pressed = await card.evalJS<{
          open: boolean;
          chosen: boolean;
          gap: number;
          over: number;
          pinTop: number;
          scrollTop: number;
          pinPosition: string;
          pinAlpha: number;
        }>(under);
        note(`pressed: ${JSON.stringify(pressed)}`);
        expect(pressed.open, "the pressed entry's row is open").toBe(true);
        expect(pressed.chosen, "the pressed tile is the chosen one").toBe(true);
        expect(pressed.scrollTop, "the card scrolled to bring the row into view").toBeGreaterThan(0);
        expect(pressed.pinPosition, "the header and map are pinned").toBe("sticky");
        expect(Math.abs(pressed.pinTop), "the pin holds the top of the card").toBeLessThanOrEqual(1);
        expect(pressed.gap, "the row's top is not under the pin").toBeGreaterThanOrEqual(-1);
        expect(
          pressed.over <= 1 || Math.abs(pressed.gap) <= 1,
          "the row ends in view, or starts at the pin's foot when it is taller than the room",
        ).toBe(true);
        expect(pressed.pinAlpha, "the pin is opaque, so the rows under it never show through").toBe(1);
        const openRows = await card.evalJS<string[]>(
          `Array.from(document.querySelectorAll(${JSON.stringify(`${ENTRIES}[data-open="true"]`)})).map((el) => el.getAttribute("data-asset") ?? "")`,
        );
        expect(openRows, "only the pressed row is open").toEqual(["e3"]);

        // ── One vertical scroller ──────────────────────────────────────────
        // Read while the card has something to scroll, so the root counts.
        const scrollers = await card.evalJS<string[]>(
          `(() => {
             const root = document.querySelector(${JSON.stringify(CARD)});
             const inside = [root, ...Array.from(root.querySelectorAll("*"))];
             return inside
               .filter((el) => {
                 const y = getComputedStyle(el).overflowY;
                 return (y === "auto" || y === "scroll") && el.scrollHeight > el.clientHeight + 1;
               })
               .map((el) => el === root ? "root" : (el.getAttribute("data-slot") ?? el.className));
           })()`,
        );
        note(`vertical scrollers: ${JSON.stringify(scrollers)}`);
        expect(scrollers, "the card root is the only vertical scroller").toEqual(["root"]);

        // ── Folding leaves the strip ───────────────────────────────────────
        await card.click(FOLD);
        await card.waitForCondition<boolean>(
          `document.querySelector(${JSON.stringify(STRIP)}) !== null`,
          { timeoutMs: 10000 },
        );
        const folded = await card.evalJS<{
          maps: number;
          segments: string[];
          assets: number;
          surfaceFolded: string | null;
          project: string;
        }>(
          `(() => ({
             maps: document.querySelectorAll(${JSON.stringify(MAP)}).length,
             segments: Array.from(document.querySelectorAll(${JSON.stringify(`${STRIP} > span`)})).map((el) => el.getAttribute("data-state") ?? ""),
             assets: document.querySelectorAll(${JSON.stringify(ASSETS)}).length,
             surfaceFolded: document.querySelector(${JSON.stringify(SURFACE)})?.getAttribute("data-folded") ?? null,
             project: (document.querySelector(${JSON.stringify(`${PIN} [data-slot="cycle-surface-project"]`)})?.textContent ?? "").trim(),
           }))()`,
        );
        note(`folded: ${JSON.stringify(folded)}`);
        expect(folded.surfaceFolded, "the surface says it is folded").toBe("true");
        expect(folded.project, "a folded cycle still names its project").toBe(basename(projectDir()));
        expect(folded.maps, "a folded cycle draws no map").toBe(0);
        expect(folded.segments, "the strip holds one segment per entry, in its state").toEqual([
          "ready",
          "waiting",
          "waiting",
        ]);
        expect(folded.assets, "a folded cycle lists no asset rows").toBe(0);
      } finally {
        await app.close();
        rmTempTugbank(tugbankPath);
      }
    },
    TEST_TIMEOUT_MS,
  );
});
