/**
 * at0914-cycle-shade-click-then-adjust.test.ts — click, then adjust, in the
 * Session card's cycle shade.
 *
 * A press inside the shade moves nothing for a beat, so the press is
 * answered under the pointer; then the shade makes one movement to the
 * height that shows what the press opened, and back to its rest when that
 * closes. A press on a tile of the Cycle page selects the tile at once and
 * turns to the Arc page, with that arc on the line, only at the beat's end.
 * The frame readings are taken from a recorder armed in the card's page
 * before the press (`cycle-adjust-probe.ts`); the edge it holds still is the
 * shade's pinned head.
 *
 * The cycle is made through `tugtool cycle` in a scratch project by the
 * card's own session: one sketch and two entries, the second waiting on the
 * first. The shade's grip height is seeded at 0.6 of the pane: an opened
 * entry does not fit in that rest, while the whole cycle, opened, fits in the
 * room above it. The rest's list is taller than the 150 px a shade with
 * nothing open always keeps for its rows, so closing returns it to the rest
 * rather than to that floor.
 *
 *   1. Open: a press on the line, entry 1. For every frame inside the beat
 *      the shade's height and the head's top are what they were; then the
 *      height moves in one direction only, and after it the opened row
 *      stands at the list's top, wholly inside it, with nothing hidden below
 *      it.
 *   2. Close: a second press on the line. The height holds for the beat,
 *      then returns to what it was before the open.
 *   3. Another arc: on the Cycle page, a press on entry 2's tile selects
 *      that tile in the frame of the press, while the page is still Cycle;
 *      once the beat is over the page is Arc and the line is entry 2, open.
 *   4. The ground: back on the Cycle page, a press on the map's ground, off
 *      every mark, returns the arc in hand to entry 1, closed; the Arc page
 *      shows it so, with the shade at its rest.
 *
 * This file asserted the three views: that a press left the view as it was,
 * that a change of view waited out the beat, and the Pending strip's press
 * and ground. The views and their strip are removed from the shade, and
 * those assertions with them; the ground's press is asserted on the map.
 * It then asserted a tile press opening its arc in place under the map; the
 * map and the line now stand on pages of their own, so the open and close
 * are asserted on the line, and the tile press as the turn to the Arc page.
 *
 * @covers tugdeck/src/components/tugways/cards/session-arc-shade.tsx
 * @covers tugdeck/src/components/tugways/cards/session-arc-shade.css
 * @covers tugdeck/src/components/tugways/cards/session-cycle-shade.tsx
 * @covers tugdeck/src/components/tugways/cards/session-cycle-shade.css
 * @covers tugdeck/src/components/tugways/cards/session-cycle-shade-model.ts
 * @covers tugdeck/src/components/tugways/cycle-surface/cycle-surface.tsx
 * @covers tugdeck/src/components/tugways/cycle-surface/cycle-mapped.tsx
 * @covers tugdeck/src/components/tugways/cycle-surface/cycle-lines.ts
 * @covers tugdeck/src/components/tugways/cycle-surface/cycle-adjust.ts
 * @covers tugdeck/src/components/tugways/cycle-surface/cycle-adjust-model.ts
 */

import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { realpathSync } from "node:fs";
import { resolve } from "node:path";

import { launchTugApp, note, type App } from "./_harness";
import { sessionCardShape } from "./_harness/shapes";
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
  expectHeldForBeat,
  expectOneMovement,
  pageBeatMs,
  type AdjustSample,
} from "./cycle-adjust-probe";
import { shadePageDrawn, shadePageSegment } from "./cycle-shade-page-fixture";
import { restoreSettled } from "./overlay-fixture";

const SHOULD_RUN = process.env.TUGAPP_APP_TEST === "1";
const TEST_TIMEOUT_MS = 180_000;

const SID = "a7c0d1ea-0000-4000-8000-000000000914";
const CYCLE_NAME = "at0914 cycle";

const CARD = '[data-card-id="A"]';
const SHADE = `${CARD} [data-slot="session-arc-shade"]`;
const BODY = `${SHADE} [data-slot="session-cycle-shade"]`;
const MAP = `${BODY} [data-slot="tug-cycle-map"]`;
const LIST = `${BODY} [data-slot="cycle-surface-list"]`;
const CELL = `${CARD} [data-slot="tug-status-cell"][data-priority="arc"]`;
const HEAD = `${BODY} [data-slot="cycle-surface-pin"]`;
const LINE = `${LIST} [data-slot="cycle-arc-line"]`;
const TILE_2 = `${BODY} .tug-cycle-map-tile[aria-label^="2,"]`;

/** This checkout — the build under test. */
const CHECKOUT = realpathSync(resolve(import.meta.dir, "..", ".."));

let scratch: ArcScratchRepo | null = null;
let fixtureDir = "";
const projectDir = (): string => scratch?.repo ?? "";

const cycle = (...args: string[]): string =>
  tugtool(["cycle", ...args], {
    cwd: projectDir(),
    binaryRoot: scratch?.cli.binaryRoot,
    env: { ...scratch?.cli.env, TUG_SESSION_ID: SID },
  }).trim();

const BRIEF = (n: number): string =>
  `# Brief ${n}\n\nEntry ${n} of a cycle tall enough that an opened entry does not fit at the shade's rest.\n`;

beforeAll(() => {
  if (!SHOULD_RUN) return;
  scratch = makeArcScratchRepo({
    prefix: "at0914",
    checkout: CHECKOUT,
    files: Object.fromEntries([1, 2].map((n) => [`briefs/b${n}.md`, BRIEF(n)])),
  });
  fixtureDir = seedScratchSession(projectDir(), SID);
  const id = cycle("create", "--name", CYCLE_NAME);
  const recorded = tugtool(["sketch", "record"], {
    cwd: projectDir(),
    binaryRoot: scratch.cli.binaryRoot,
    env: scratch.cli.env,
    stdin: "# Sketch\n\nShow a cycle's opened entry without scrolling.\n",
  }).trim();
  cycle("add-sketch", id, recorded.split(/\s+/)[1] ?? "");
  cycle("add-entry", id, "--brief", "briefs/b1.md", "--from", "A");
  cycle("add-entry", id, "--brief", "briefs/b2.md", "--wait", "1", "--from", "A");
});

afterAll(() => {
  if (!SHOULD_RUN) return;
  rmArcScratchRepo(scratch);
  rmScratchSession(fixtureDir);
});

interface Reading {
  /** The arc on the line, by key. */
  line: string | null;
  opened: string[];
  height: number;
  overflow: number;
  /** Whether entry 1's row is wholly inside the list's visible box. */
  entryInView: boolean;
  /** From the list's top, past its padding, to entry 1's top. */
  lead: number;
  /** What of the list lies below its visible box. */
  hiddenBelow: number;
}

const read = (app: App): Promise<Reading> =>
  app.body("A").evalJS<Reading>(
    `(() => {
       const shade = document.querySelector(${JSON.stringify(SHADE)});
       const list = document.querySelector(${JSON.stringify(LIST)});
       const box = list.getBoundingClientRect();
       const entry = list.querySelector('[data-asset="e1"]')?.getBoundingClientRect();
       return {
         line: list.querySelector('[data-slot="cycle-surface-asset"]')?.getAttribute("data-asset") ?? null,
         opened: Array.from(list.querySelectorAll('[data-slot="cycle-surface-asset"][data-open]')).map((el) => el.getAttribute("data-asset")),
         height: Math.round(shade.getBoundingClientRect().height * 10) / 10,
         overflow: list.scrollHeight - list.clientHeight,
         entryInView: entry !== undefined && entry.top >= box.top - 1 && entry.bottom <= box.bottom + 1,
         lead: entry === undefined ? -1 : Math.round((entry.top - box.top - parseFloat(getComputedStyle(list).paddingTop)) * 10) / 10,
         hiddenBelow: list.scrollHeight - list.clientHeight - list.scrollTop,
       };
     })()`,
  );

/** The smooth scroll that brings an opened row to the top is over. */
const leadSettled = (app: App): Promise<boolean> =>
  app.body("A").waitForCondition<boolean>(
    `(() => {
       const list = document.querySelector(${JSON.stringify(LIST)});
       const entry = list?.querySelector('[data-asset="e1"]');
       if (!list || !entry) return false;
       const pad = parseFloat(getComputedStyle(list).paddingTop);
       return Math.abs(entry.getBoundingClientRect().top - list.getBoundingClientRect().top - pad) <= 1.5;
     })()`,
    { timeoutMs: 5_000 },
  );

/** The shade raised and its rise over. */
const raisedAtRest = (app: App): Promise<boolean> =>
  app.body("A").waitForCondition<boolean>(
    `(() => {
       const shade = document.querySelector(${JSON.stringify(SHADE)});
       if (shade?.getAttribute("data-raised") !== "true") return false;
       if (document.querySelector(${JSON.stringify(LIST)}) === null) return false;
       return shade.getAnimations({ subtree: true }).length === 0 && getComputedStyle(shade).transform === "none";
     })()`,
    { timeoutMs: 10_000 },
  );

/** Press `selector` with the recorder running, and hand back the frames once the movement is over. */
async function pressAndRecord(app: App, selector: string, beatMs: number, label: string): Promise<AdjustSample[]> {
  const page = app.body("A");
  await armAdjustRecorder(page, { host: SHADE, map: HEAD, scroller: LIST });
  await page.click(selector);
  await awaitAdjusted(page, SHADE, beatMs);
  const samples = await collectAdjustSamples(page);
  note(`at0914 ${label}`, JSON.stringify(samples.filter((s) => s.t < beatMs + 450)));
  expectFrames(samples);
  return samples;
}

describe.skipIf(!SHOULD_RUN)("AT0914: the cycle shade adjusts a beat after a press", () => {
  test(
    "it holds still for the beat, then makes one movement, and the line changes only at the beat's end",
    async () => {
      const tugbankPath = mkSeededTugbank([
        { domain: "dev.tugapp.dev.shade-height", key: "cycle-shade:A", type: "json", value: "0.6" },
      ]);
      const app = await launchTugApp({
        testName: "at0914-cycle-shade-click-then-adjust",
        env: { TUGBANK_PATH: tugbankPath, TUG_DATA_DIR: scratch?.dataRoot ?? "" },
      });
      try {
        await app.seedDeckState({ state: sessionCardShape({ width: 900, height: 1000 }), focusCardId: "A" });
        await app.waitForCondition<boolean>(
          `(typeof window.__tug !== "undefined") && window.__tug.assertHostRootRegistered("A")`,
          { timeoutMs: 30_000 },
        );
        await app.spawnSessionResume("A", { tugSessionId: SID, projectDir: projectDir() });
        await app.awaitEngineReady("A", { timeoutMs: 30_000 });
        await restoreSettled(app, "A");
        await app.body("A").waitForCondition<boolean>(
          `(document.querySelector(${JSON.stringify(CELL)})?.querySelector('[data-slot="session-telemetry-cycle-fraction"]')?.textContent ?? "").trim() === "0/2"`,
          { timeoutMs: 30_000 },
        );
        await app.body("A").click(CELL);
        await raisedAtRest(app);
        const beatMs = await pageBeatMs(app.body("A"));

        const rest = await read(app);
        note("at0914 at rest", JSON.stringify(rest));
        expect(rest.line, "the line starts as the arc in hand, the ready entry").toBe("e1");
        expect(rest.opened, "closed").toEqual([]);

        // 1. Open.
        const opening = await pressAndRecord(app, LINE, beatMs, "open frames");
        expectHeldForBeat(opening, beatMs, "open");
        expectOneMovement(opening, "open");
        await leadSettled(app);
        const opened = await read(app);
        note("at0914 opened", JSON.stringify(opened));
        expect(opened.opened, "the pressed entry opens").toEqual(["e1"]);
        expect(Math.abs(opened.lead), "the opened row stands at the list's top").toBeLessThanOrEqual(1.5);
        expect(opened.hiddenBelow, "nothing under it is hidden").toBeLessThanOrEqual(1);
        expect(opened.entryInView, "the opened row stands wholly in the list").toBe(true);

        // 2. Close.
        const closing = await pressAndRecord(app, LINE, beatMs, "close frames");
        expectHeldForBeat(closing, beatMs, "close");
        expectOneMovement(closing, "close");
        const closed = await read(app);
        note("at0914 closed", JSON.stringify(closed));
        expect(closed.opened, "the entry closes").toEqual([]);
        expect(Math.abs(closed.height - rest.height), "the shade is back at its rest").toBeLessThanOrEqual(1);

        // 3. Another arc: on the Cycle page its tile is selected in the frame
        // of the press, and the Arc page follows at the beat's end, with that
        // arc on the line.
        await app.body("A").click(shadePageSegment(BODY, "cycle"));
        await app.body("A").waitForCondition<boolean>(
          `document.querySelector(${JSON.stringify(shadePageDrawn(BODY, "cycle"))}) !== null && document.querySelector(${JSON.stringify(TILE_2)}) !== null`,
          { timeoutMs: 5_000 },
        );
        // Read in the call after the press: the round trip is a few
        // milliseconds, well inside the beat.
        await app.body("A").evalJS<boolean>(
          `(() => { document.querySelector(${JSON.stringify(TILE_2)}).click(); return true; })()`,
        );
        const atPress = await app.body("A").evalJS<{ chosen: boolean; page: string | null }>(
          `(() => {
             return {
               chosen: document.querySelector(${JSON.stringify(TILE_2)}).hasAttribute("data-chosen"),
               page: document.querySelector(${JSON.stringify(`${BODY} [data-slot="cycle-surface"]`)})?.getAttribute("data-page") ?? null,
             };
           })()`,
        );
        note("at0914 at the press on tile 2", JSON.stringify(atPress));
        expect(atPress.chosen, "the pressed tile is selected at once").toBe(true);
        expect(atPress.page, "and the page is still the one pressed on").toBe("cycle");
        await app.body("A").waitForCondition<boolean>(
          `document.querySelector(${JSON.stringify(`${LIST} [data-slot="cycle-surface-asset"][data-asset="e2"][data-open]`)}) !== null`,
          { timeoutMs: 5_000 },
        );
        const moved = await read(app);
        note("at0914 the line moved", JSON.stringify(moved));
        expect(moved.line, "after the beat the Arc page's line is the pressed arc").toBe("e2");
        expect(moved.opened, "open").toEqual(["e2"]);

        // 4. Back on the Cycle page, a press on the map's ground, off every
        // mark, returns the arc in hand to entry 1, closed; the Arc page
        // shows it so, with the shade at its rest.
        await app.body("A").click(shadePageSegment(BODY, "cycle"));
        await app.body("A").waitForCondition<boolean>(
          `document.querySelector(${JSON.stringify(shadePageDrawn(BODY, "cycle"))}) !== null && document.querySelector(${JSON.stringify(MAP)}) !== null`,
          { timeoutMs: 5_000 },
        );
        await app.body("A").evalJS<boolean>(
          `(() => { document.querySelector(${JSON.stringify(MAP)}).click(); return true; })()`,
        );
        await app.body("A").waitForCondition<boolean>(
          `document.querySelector(${JSON.stringify(`${MAP} [data-chosen]`)}) === null`,
          { timeoutMs: 5_000 },
        );
        await app.body("A").click(shadePageSegment(BODY, "arc"));
        await app.body("A").waitForCondition<boolean>(
          `document.querySelector(${JSON.stringify(`${LIST} [data-slot="cycle-surface-asset"][data-asset="e1"]:not([data-open])`)}) !== null`,
          { timeoutMs: 5_000 },
        );
        // The shade's one movement back to its rest is over.
        await app.body("A").waitForCondition<boolean>(
          `(() => {
             const shade = document.querySelector(${JSON.stringify(SHADE)});
             if (!shade || shade.querySelector("[data-cycle-adjust-pending]") !== null) return false;
             return Math.abs(shade.getBoundingClientRect().height - ${rest.height}) <= 1;
           })()`,
          { timeoutMs: 8_000 },
        );
        const ground = await read(app);
        note("at0914 after the ground press", JSON.stringify(ground));
        expect(ground.opened, "nothing is open").toEqual([]);
        expect(Math.abs(ground.height - rest.height), "and the shade is back at its rest").toBeLessThanOrEqual(1);
      } finally {
        await app.close();
        rmTempTugbank(tugbankPath);
      }
    },
    TEST_TIMEOUT_MS,
  );
});
