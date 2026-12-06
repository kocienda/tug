/**
 * at0902-cycle-shade-sized-by-content.test.ts — the cycle shade is as tall as
 * what it holds when it rises and holds no blank space, on either page; a
 * press on the line moves nothing for a beat, and then the shade shows what
 * it opened.
 *
 * The cycle is a cycle of one, made through `tugtool cycle` in a scratch
 * project by the card's own session: one sketch, A, and one ready entry from
 * it. Nothing is running and the session is bound to no arc, so the shade
 * shows the cycle the session wrote. What is read:
 *
 *   1. The shade's body is the cycle body, on its Arc page: one line, the
 *      ready entry, closed. The sketch has no row (the sketch row this file
 *      counted is removed from the shade).
 *   2. The shade is shorter than the four fifths it may take: it is sized by
 *      what it holds.
 *   3. Nothing stands under the line: the scroller's bottom edge is the
 *      line's, past the scroller's own padding, and it has nothing to scroll
 *      to.
 *   4. A press on the line opens it in place. For the frames inside 150 ms
 *      of the press, the shade's height and the head's place on the screen
 *      are what they were before it. Once the shade has moved, the entry
 *      stands at the list's top, wholly inside it, with nothing hidden below
 *      it. (This file pressed the entry's tile for this, when the map stood
 *      over the line; the map is a page of its own now, and the line's own
 *      press is the one that opens in place.)
 *   5. The Cycle page is sized the same way: the map alone, with the shade
 *      shorter than its cap and nothing to scroll.
 *
 * @covers tugdeck/src/components/tugways/cards/session-cycle-shade.tsx
 * @covers tugdeck/src/components/tugways/cards/session-cycle-shade.css
 * @covers tugdeck/src/components/tugways/cards/session-arc-shade.tsx
 * @covers tugdeck/src/components/tugways/cards/session-arc-shade.css
 * @covers tugdeck/src/components/tugways/cards/session-cycle-shade-model.ts
 * @covers tugdeck/src/components/tugways/cycle-surface/cycle-adjust.ts
 */

import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { realpathSync } from "node:fs";
import { resolve } from "node:path";

import { launchTugApp, note, type App } from "./_harness";
import { sessionCardShape } from "./_harness/shapes";
import {
  armAdjustRecorder,
  awaitAdjusted,
  collectAdjustSamples,
  expectFrames,
  expectHeldForBeat,
  pageBeatMs,
} from "./cycle-adjust-probe";
import { restoreSettled } from "./overlay-fixture";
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
import { shadePageDrawn, shadePageSegment } from "./cycle-shade-page-fixture";

const SHOULD_RUN = process.env.TUGAPP_APP_TEST === "1";
const TEST_TIMEOUT_MS = 180_000;

const SID = "a7c0d1ea-0000-4000-8000-000000000902";
const CYCLE_NAME = "at0902 cycle";

const CARD = '[data-card-id="A"]';
const SHADE = `${CARD} [data-slot="session-arc-shade"]`;
const BODY = `${SHADE} [data-slot="session-cycle-shade"]`;
const MAP = `${BODY} [data-slot="tug-cycle-map"]`;
const LIST = `${BODY} [data-slot="cycle-surface-list"]`;
const CELL = `${CARD} [data-slot="tug-status-cell"][data-priority="arc"]`;
const HEAD = `${BODY} [data-slot="cycle-surface-pin"]`;
const LINE = `${LIST} [data-slot="cycle-arc-line"]`;

/** This checkout — the build under test. */
const CHECKOUT = realpathSync(resolve(import.meta.dir, "..", ".."));

let scratch: ArcScratchRepo | null = null;
let fixtureDir = "";
const projectDir = (): string => scratch?.repo ?? "";

/**
 * Run one `tugtool cycle` verb in the scratch project, as the card's session:
 * the cycle is filed under the session that wrote it, which is how a session
 * bound to no arc finds its cycle.
 */
const cycle = (...args: string[]): string =>
  tugtool(["cycle", ...args], {
    cwd: projectDir(),
    binaryRoot: scratch?.cli.binaryRoot,
    env: { ...scratch?.cli.env, TUG_SESSION_ID: SID },
  }).trim();

beforeAll(() => {
  if (!SHOULD_RUN) return;
  scratch = makeArcScratchRepo({
    prefix: "at0902",
    checkout: CHECKOUT,
    files: {
      "briefs/only.md": "# The only brief\n\nThe one entry of a cycle of one.\n",
    },
  });
  fixtureDir = seedScratchSession(projectDir(), SID);
  const id = cycle("create", "--name", CYCLE_NAME);
  // `sketch record` prints "sketch <id> v1 (minted)"; the id is its second word.
  const recorded = tugtool(["sketch", "record"], {
    cwd: projectDir(),
    binaryRoot: scratch.cli.binaryRoot,
    env: scratch.cli.env,
    stdin: "# Sketch\n\nShow a cycle of one with nothing running.\n",
  }).trim();
  cycle("add-sketch", id, recorded.split(/\s+/)[1] ?? "");
  cycle("add-entry", id, "--brief", "briefs/only.md", "--from", "A");
});

afterAll(() => {
  if (!SHOULD_RUN) return;
  rmArcScratchRepo(scratch);
  rmScratchSession(fixtureDir);
});

interface SizeReading {
  form: string | null;
  assets: string[];
  opened: string[];
  /** The shade's height, and the height of the box its four-fifths cap is taken of. */
  shadeHeight: number;
  hostHeight: number;
  /** The pinned head's top edge, in the viewport. */
  mapTop: number;
  /** The list's scrollable overflow: scroll height less client height. */
  overflow: number;
  /** From the last asset's bottom edge to the list's, less the list's own padding. */
  tail: number;
  /** Whether the entry's asset is wholly inside the list's visible box. */
  entryInView: boolean;
  /** From the list's top, past its padding, to the entry's top. */
  lead: number;
  /** What of the list lies below its visible box. */
  hiddenBelow: number;
}

const read = (app: App): Promise<SizeReading> =>
  app.body("A").evalJS<SizeReading>(
    `(() => {
       const shade = document.querySelector(${JSON.stringify(SHADE)});
       const list = document.querySelector(${JSON.stringify(LIST)});
       const assets = Array.from(list.querySelectorAll('[data-slot="cycle-surface-asset"]'));
       const last = assets[assets.length - 1];
       const box = list.getBoundingClientRect();
       const entry = list.querySelector('[data-asset="e1"]')?.getBoundingClientRect();
       const round = (n) => Math.round(n * 10) / 10;
       return {
         form: shade.getAttribute("data-form"),
         assets: assets.map((el) => el.getAttribute("data-asset")),
         opened: assets.filter((el) => el.hasAttribute("data-open")).map((el) => el.getAttribute("data-asset")),
         shadeHeight: round(shade.getBoundingClientRect().height),
         hostHeight: round(shade.offsetParent.getBoundingClientRect().height),
         mapTop: round(document.querySelector(${JSON.stringify(HEAD)}).getBoundingClientRect().top),
         overflow: list.scrollHeight - list.clientHeight,
         tail: round(box.bottom - last.getBoundingClientRect().bottom - parseFloat(getComputedStyle(list).paddingBottom)),
         entryInView: entry !== undefined && entry.top >= box.top - 1 && entry.bottom <= box.bottom + 1,
         lead: entry === undefined ? -1 : round(entry.top - box.top - parseFloat(getComputedStyle(list).paddingTop)),
         hiddenBelow: list.scrollHeight - list.clientHeight - list.scrollTop,
       };
     })()`,
  );

/** The shade raised and its rise over: a reading taken mid-rise measures a moving box. */
const atRest = (app: App): Promise<boolean> =>
  app.body("A").waitForCondition<boolean>(
    `(() => {
       const shade = document.querySelector(${JSON.stringify(SHADE)});
       if (shade?.getAttribute("data-raised") !== "true") return false;
       if (document.querySelector(${JSON.stringify(LIST)}) === null) return false;
       return shade.getAnimations().length === 0 && getComputedStyle(shade).transform === "none";
     })()`,
    { timeoutMs: 10_000 },
  );

describe.skipIf(!SHOULD_RUN)("AT0902: the cycle shade is sized by its content", () => {
  test(
    "a cycle of one with nothing running stands no taller than its rows, with nothing to scroll",
    async () => {
      const tugbankPath = mkTempTugbank();
      seedTugbankForLaunch(tugbankPath, { sourceTreePath: CHECKOUT });
      const app = await launchTugApp({
        testName: "at0902-cycle-shade-sized-by-content",
        env: { TUGBANK_PATH: tugbankPath, TUG_DATA_DIR: scratch?.dataRoot ?? "" },
      });
      try {
        // A tall card, so a cycle of one is well inside the shade's cap and a
        // shade that held blank space would show it as height.
        await app.seedDeckState({ state: sessionCardShape({ width: 900, height: 900 }), focusCardId: "A" });
        await app.waitForCondition<boolean>(
          `(typeof window.__tug !== "undefined") && window.__tug.assertHostRootRegistered("A")`,
          { timeoutMs: 30_000 },
        );
        await app.spawnSessionResume("A", { tugSessionId: SID, projectDir: projectDir() });
        await app.awaitEngineReady("A", { timeoutMs: 30_000 });
        await restoreSettled(app, "A");

        // The cell reads the session's cycle once the frame carries it.
        await app.body("A").waitForCondition<boolean>(
          `(document.querySelector(${JSON.stringify(CELL)})?.querySelector('[data-slot="session-telemetry-cycle-fraction"]')?.textContent ?? "").trim() === "0/1"`,
          { timeoutMs: 30_000 },
        );
        await app.body("A").click(CELL);
        await atRest(app);

        const rest = await read(app);
        note("at0902 at rest", JSON.stringify(rest));
        expect(rest.form, "the shade draws the cycle body").toBe("several");
        expect(rest.assets, "one line stands on the Arc page: the ready entry").toEqual(["e1"]);
        expect(rest.opened, "closed").toEqual([]);
        expect(rest.shadeHeight, "the shade is shorter than its four-fifths cap").toBeLessThan(rest.hostHeight * 0.8 - 1);
        expect(rest.overflow, "the list has nothing to scroll to").toBeLessThanOrEqual(1);
        expect(rest.tail, "nothing stands under the last row").toBeLessThanOrEqual(1);

        // The press is read frame by frame: the shade holds still for the
        // beat, then moves once to show what the press opened.
        await armAdjustRecorder(app.body("A"), { host: SHADE, map: HEAD, scroller: LIST });
        await app.body("A").click(LINE);
        await awaitAdjusted(app.body("A"), SHADE, await pageBeatMs(app.body("A")));
        const samples = await collectAdjustSamples(app.body("A"));
        note("at0902 press frames", JSON.stringify(samples.filter((s) => s.t < 400)));
        // The smooth scroll that brings the opened row to the top is over.
        await app.body("A").waitForCondition<boolean>(
          `(() => {
             const list = document.querySelector(${JSON.stringify(LIST)});
             const entry = list?.querySelector('[data-asset="e1"]');
             if (!list || !entry) return false;
             const pad = parseFloat(getComputedStyle(list).paddingTop);
             return Math.abs(entry.getBoundingClientRect().top - list.getBoundingClientRect().top - pad) <= 1.5;
           })()`,
          { timeoutMs: 5_000 },
        );
        const pressed = await read(app);
        note("at0902 line pressed", JSON.stringify(pressed));
        expectFrames(samples);
        expectHeldForBeat(samples, 150, "the shade under the press");
        expect(pressed.opened, "the pressed entry opens in place").toEqual(["e1"]);
        expect(pressed.entryInView, "and once the shade has moved it stands wholly in view").toBe(true);
        expect(Math.abs(pressed.lead), "at the list's top").toBeLessThanOrEqual(1.5);
        expect(pressed.hiddenBelow, "with nothing hidden below it").toBeLessThanOrEqual(1);
        expect(pressed.tail, "still with nothing under the last row").toBeLessThanOrEqual(1);

        // 5. The Cycle page: the map alone, sized by what it holds.
        await app.body("A").click(shadePageSegment(BODY, "cycle"));
        await app.body("A").waitForCondition<boolean>(
          `(() => {
             const shade = document.querySelector(${JSON.stringify(SHADE)});
             if (document.querySelector(${JSON.stringify(shadePageDrawn(BODY, "cycle"))}) === null) return false;
             if (document.querySelector(${JSON.stringify(MAP)}) === null) return false;
             return shade.querySelector("[data-cycle-adjust-pending]") === null && shade.getAnimations({ subtree: true }).length === 0;
           })()`,
          { timeoutMs: 8_000 },
        );
        const onCycle = await app.body("A").evalJS<{ shade: number; host: number; overflow: number; lines: number; mapBottomGap: number }>(
          `(() => {
             const shade = document.querySelector(${JSON.stringify(SHADE)});
             const list = document.querySelector(${JSON.stringify(LIST)});
             const map = document.querySelector(${JSON.stringify(MAP)});
             return {
               shade: shade.getBoundingClientRect().height,
               host: shade.offsetParent.getBoundingClientRect().height,
               overflow: list.scrollHeight - list.clientHeight,
               lines: list.querySelectorAll('[data-slot="cycle-surface-asset"]').length,
               mapBottomGap: list.getBoundingClientRect().bottom - map.getBoundingClientRect().bottom - parseFloat(getComputedStyle(list).paddingBottom),
             };
           })()`,
        );
        note("at0902 the Cycle page", JSON.stringify(onCycle));
        expect(onCycle.lines, "the Cycle page holds the map alone").toBe(0);
        expect(onCycle.shade, "shorter than the four-fifths cap").toBeLessThan(onCycle.host * 0.8 - 1);
        expect(onCycle.overflow, "with nothing to scroll to").toBeLessThanOrEqual(1);
        expect(onCycle.mapBottomGap, "and nothing under the map").toBeLessThanOrEqual(1);
      } finally {
        await app.close();
        rmTempTugbank(tugbankPath);
      }
    },
    TEST_TIMEOUT_MS,
  );
});
