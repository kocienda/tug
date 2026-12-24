/**
 * at0901-cycle-waits-for-the-move.test.ts — a cycle whose last entry lands is
 * finished and stays where it is, until the user moves it to Completed.
 *
 * Reversed, 2026-12-20: this file asserted that a cycle whose last entry lands
 * leaves every surface at once, the cell going from `0/1` to `None` and the
 * card dropping the cycle. The user found that pulled finished work out from
 * under them, and moving a finished cycle to Completed is now the user's own
 * step (`tuglaws/cycles.md`, *The move to Completed*). The file is restated to
 * the new rule rather than deleted, because the join is still the moment it
 * reads.
 *
 * The fixture is a real cycle of one entry in a scratch project, carried by
 * the arc the session is bound to, with one round committed on it. The arc is
 * landed through `tugtool arc join`, the verb the join press runs. What is
 * read:
 *
 *   1. Before the join, the CYCLE:ARC cell reads `0/1` beside the arc's own
 *      reading, and the Cycles & Arcs card holds the cycle's pin, with no band.
 *   2. After the join, the card still holds the cycle's pin, and under its map
 *      stands the band: "Finished: 1 landed, 0 dropped. …" and a Move To
 *      Completed button. There is no Completed fold yet.
 *   3. A press on Move To Completed takes the cycle off the open cycles and
 *      files it under Completed, the cell reads `None`, and the shade raised
 *      from it says `None` and draws no cycle.
 *   4. Move Back, the first row of the Completed row's `…` menu, returns the
 *      cycle to the open cycles, band and all, and Completed is gone.
 *
 * @covers tugrust/crates/tugarc-core/src/cycle.rs
 * @covers tugrust/crates/tugcast/src/feeds/changeset.rs
 * @covers tugrust/crates/tugcast/src/feeds/agent_supervisor/control/records.rs
 * @covers tugdeck/src/lib/cycle-store.ts
 * @covers tugdeck/src/lib/cycle-drop.ts
 * @covers tugdeck/src/components/tugways/cards/use-session-cycle.ts
 * @covers tugdeck/src/components/tugways/cards/session-card-telemetry-renderers.tsx
 * @covers tugdeck/src/components/tugways/cards/session-arc-shade-content.tsx
 * @covers tugdeck/src/components/tugways/cycle-surface/cycle-rail.tsx
 * @covers tugdeck/src/components/tugways/cycle-surface/cycle-read.ts
 * @covers tugdeck/src/components/arcs/arcs-projection.ts
 */

import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { realpathSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";

import { launchTugApp, note } from "./_harness";
import { kindBody } from "./_harness/card-reach";
import { sessionCardShape } from "./_harness/shapes";
import { restoreSettled } from "./overlay-fixture";
import {
  mkTempTugbank,
  rmTempTugbank,
  seedTugbankForLaunch,
} from "./_harness/tugbank-helpers";
import {
  bindArc,
  commitRound,
  createArc,
  makeArcScratchRepo,
  rmArcScratchRepo,
  rmScratchSession,
  seedScratchSession,
  tugtool,
  type ArcScratchRepo,
} from "./arc-fixture";
import { chooseCycleOption } from "./cycle-rail-options-fixture";

const SHOULD_RUN = process.env.TUGAPP_APP_TEST === "1";
const TEST_TIMEOUT_MS = 180_000;

const SID = "a7c0d1ea-0000-4000-8000-000000000901";
const ARC_NAME = "at0901-only";
const CYCLE_NAME = "at0901-cycle";

const CARD = '[data-card-id="A"]';
const SHADE = `${CARD} [data-slot="session-arc-shade"]`;
const CELL = `${CARD} [data-slot="status-cell"][data-priority="arc"]`;
const RAIL = ".arcs-section";
// The name line is the cycle section's sticky header.
const PIN = `${RAIL} [data-slot="cycle-surface"] > .tug-accordion-header`;
const BAND = `${RAIL} [data-slot="cycle-rail-band"]`;
const MOVE = `${BAND} [data-slot="cycle-rail-complete"]`;

/** This checkout — the build under test. */
const CHECKOUT = realpathSync(resolve(import.meta.dir, "..", ".."));

let scratch: ArcScratchRepo | null = null;
let fixtureDir = "";
let cycleId = "";
const projectDir = (): string => scratch?.repo ?? "";

/** Run one `tugtool` verb in the scratch project. */
const run = (args: string[], stdin?: string): string =>
  tugtool(args, {
    cwd: projectDir(),
    binaryRoot: scratch?.cli.binaryRoot,
    env: scratch?.cli.env,
    stdin,
  }).trim();

beforeAll(() => {
  if (!SHOULD_RUN) return;
  scratch = makeArcScratchRepo({
    prefix: "at0901",
    checkout: CHECKOUT,
    files: { "briefs/only.md": "# Only brief\n\nThe cycle's one entry.\n" },
  });
  fixtureDir = seedScratchSession(projectDir(), SID);
  const arc = createArc(projectDir(), ARC_NAME, "at0901 fixture", scratch.cli);
  // One round, so the join has something to land.
  writeFileSync(join(arc.worktree, "at0901.txt"), "the arc's one change\n");
  commitRound(projectDir(), ARC_NAME, "at0901(round): add a file", scratch.cli);
  cycleId = run(["cycle", "create", "--name", CYCLE_NAME]);
  // `sketch record` prints "sketch <id> v1 (minted)"; the id is its second word.
  const recorded = run(["sketch", "record"], "# Sketch\n\nA cycle of one.\n");
  run(["cycle", "add-sketch", cycleId, recorded.split(/\s+/)[1] ?? ""]);
  run(["cycle", "add-entry", cycleId, "--brief", "briefs/only.md", "--from", "A"]);
  run(["cycle", "attach", cycleId, "1", ARC_NAME]);
});

afterAll(() => {
  if (!SHOULD_RUN) return;
  rmArcScratchRepo(scratch);
  rmScratchSession(fixtureDir);
});

interface CellReading {
  label: string;
  fraction: string | null;
  none: string | null;
}

const readCell = `(() => {
  const cell = document.querySelector(${JSON.stringify(CELL)});
  const text = (el) => (el ? (el.textContent ?? "").replace(/\\s+/g, " ").trim() : null);
  return {
    label: text(cell?.querySelector(".session-telemetry-endcap-label")) ?? "",
    fraction: text(cell?.querySelector('[data-slot="session-telemetry-cycle-fraction"]')),
    none: text(cell?.querySelector('[data-slot="session-telemetry-arc-none"]')),
  };
})()`;

interface RailReading {
  pins: number;
  names: string[];
  entries: number;
  /** The states of the open cycles' map tiles. */
  tiles: string[];
  /** The band's words, or null when no band stands. */
  band: string | null;
  /** The band's button's words, or null. */
  move: string | null;
  /** The Completed fold's count, or null when the fold is absent. */
  completed: string | null;
}

const readRail = `(() => {
  const text = (el) => (el ? (el.textContent ?? "").replace(/\\s+/g, " ").trim() : null);
  const completed = document.querySelector(${JSON.stringify(`${RAIL} [data-slot="arcs-completed"]`)});
  return {
    pins: document.querySelectorAll(${JSON.stringify(PIN)}).length,
    names: Array.from(document.querySelectorAll(${JSON.stringify(`${PIN} [data-slot="cycle-surface-name"]`)})).map((el) => (el.textContent ?? "").trim()),
    entries: document.querySelectorAll(${JSON.stringify(`${RAIL} .cycle-rail-section [data-slot="cycle-surface-asset"][data-kind="entry"]`)}).length,
    tiles: Array.from(document.querySelectorAll(${JSON.stringify(`${RAIL} .cycle-rail-section .cycle-map-tile`)})).map((el) => el.getAttribute("data-state") ?? ""),
    band: text(document.querySelector(${JSON.stringify(`${BAND} [data-slot="cycle-rail-band-words"]`)})),
    move: text(document.querySelector(${JSON.stringify(MOVE)})),
    completed: completed ? text(completed.querySelector('[data-slot="arcs-completed-count"]')) : null,
  };
})()`;

const FINISHED = "Finished: 1 landed, 0 dropped. Nothing is running or waiting, and no stubs are left.";

describe.skipIf(!SHOULD_RUN)("AT0901: a finished cycle waits for the user to move it", () => {
  test(
    "the join leaves the cycle in place with its band; Move To Completed files it, and Move Back returns it",
    async () => {
      const tugbankPath = mkTempTugbank();
      seedTugbankForLaunch(tugbankPath, { sourceTreePath: CHECKOUT });
      const app = await launchTugApp({
        testName: "at0901-cycle-waits-for-the-move",
        env: { TUGBANK_PATH: tugbankPath, TUG_DATA_DIR: scratch?.dataRoot ?? "" },
      });
      try {
        await app.seedDeckState({ state: sessionCardShape(), focusCardId: "A" });
        await app.waitForCondition<boolean>(
          `(typeof window.__tug !== "undefined") && window.__tug.assertHostRootRegistered("A")`,
          { timeoutMs: 30_000 },
        );
        await app.spawnSessionResume("A", { tugSessionId: SID, projectDir: projectDir() });
        await app.awaitEngineReady("A", { timeoutMs: 30_000 });
        await restoreSettled(app, "A");
        bindArc(projectDir(), ARC_NAME, SID, {
          binaryRoot: CHECKOUT,
          env: scratch?.cli.env,
        });
        await app.dispatchControlAction("toggle-arcs");
        const rail = kindBody(app, "dashes");
        const railUntil = (condition: string): Promise<unknown> =>
          rail
            .waitForCondition<boolean>(`(() => { const r = ${readRail}; return ${condition}; })()`, { timeoutMs: 30_000 })
            .catch(() => undefined);

        // ── Open: the cell reads 0/1 and the card holds the pin ───────────
        await app
          .body("A")
          .waitForCondition<boolean>(`(${readCell}).fraction === "0/1"`, { timeoutMs: 30_000 })
          .catch(() => undefined);
        await railUntil(`r.pins === 1`);
        const openCell = await app.body("A").evalJS<CellReading>(readCell);
        const openRail = await rail.evalJS<RailReading>(readRail);
        note("at0901 open cell", JSON.stringify(openCell));
        note("at0901 open rail", JSON.stringify(openRail));
        expect(openCell.label, "the cell is labelled CYCLE:ARC").toBe("CYCLE:ARC");
        expect(openCell.fraction, "an open cycle of one reads 0/1").toBe("0/1");
        expect(openRail.names, "the card holds the cycle's pin").toEqual([CYCLE_NAME]);
        expect(openRail.entries, "and its one entry").toBe(1);
        expect(openRail.band, "an unfinished cycle has no band").toBeNull();

        // ── The arc lands ─────────────────────────────────────────────────
        const joined = run(["arc", "join", ARC_NAME, "--json"]);
        note("at0901 join", joined.slice(0, 400));

        // ── Finished: the cycle stays, and the band offers the move ───────
        await railUntil(`r.band !== null`);
        const finished = await rail.evalJS<RailReading>(readRail);
        note("at0901 finished rail", JSON.stringify(finished));
        note("at0901 finished cell", JSON.stringify(await app.body("A").evalJS<CellReading>(readCell)));
        expect(finished.names, "the finished cycle keeps its pin").toEqual([CYCLE_NAME]);
        expect(finished.tiles, "its map draws the landed entry").toEqual(["joined"]);
        expect(finished.entries, "and, with no arc in hand, no arc line stands").toBe(0);
        expect(finished.band, "the band says what the cycle holds").toBe(FINISHED);
        expect(finished.move, "and offers the move").toBe("Move To Completed");
        expect(finished.completed, "nothing is filed under Completed yet").toBeNull();

        // ── Move To Completed files it ────────────────────────────────────
        await rail.click(MOVE);
        await railUntil(`r.pins === 0 && r.completed !== null`);
        await app
          .body("A")
          .waitForCondition<boolean>(
            `(() => { const r = ${readCell}; return r.fraction === null && r.none === "None"; })()`,
            { timeoutMs: 30_000 },
          )
          .catch(() => undefined);
        const moved = await rail.evalJS<RailReading>(readRail);
        const movedCell = await app.body("A").evalJS<CellReading>(readCell);
        note("at0901 moved rail", JSON.stringify(moved));
        note("at0901 moved cell", JSON.stringify(movedCell));
        expect(moved.pins, "the cycle has left the open cycles").toBe(0);
        expect(moved.band, "and its band with it").toBeNull();
        expect(moved.completed, "it is filed under Completed").toBe("1");
        expect(movedCell.fraction, "a closed cycle draws no fraction").toBeNull();
        expect(movedCell.none, "the cell reads None").toBe("None");

        // ── The shade holds the centered None ─────────────────────────────
        await app.body("A").click(CELL);
        await app.body("A").waitForCondition<boolean>(
          `document.querySelector(${JSON.stringify(SHADE)})?.getAttribute("data-raised") === "true"`,
          { timeoutMs: 10_000 },
        );
        const shade = await app.body("A").evalJS<{
          none: string | null;
          justify: string | null;
          cycleBody: boolean;
        }>(
          `(() => {
             const shade = document.querySelector(${JSON.stringify(SHADE)});
             const none = shade.querySelector('[data-slot="session-arc-shade-none"]');
             return {
               none: none ? (none.textContent ?? "").replace(/\\s+/g, " ").trim() : null,
               justify: none ? getComputedStyle(none).justifyContent : null,
               cycleBody: shade.querySelector('[data-slot="session-cycle-shade"]') !== null,
             };
           })()`,
        );
        note("at0901 shade", JSON.stringify(shade));
        expect(shade.cycleBody, "the shade draws no cycle").toBe(false);
        expect(shade.none, "it says None").toBe("None");
        expect(shade.justify, "centered").toBe("center");

        // ── Move Back returns it ──────────────────────────────────────────
        await rail.click(`${RAIL} [data-slot="arcs-completed-head"]`);
        await railUntil(`document.querySelector(${JSON.stringify(`${RAIL} [data-slot="arcs-completed"] [data-cycle="${cycleId}"] [data-slot="cycle-rail-options"] button`)}) !== null`);
        await chooseCycleOption(rail, `${RAIL} [data-slot="arcs-completed"] [data-cycle="${cycleId}"]`, "move-back");
        await railUntil(`r.pins === 1 && r.band !== null && r.completed === null`);
        const back = await rail.evalJS<RailReading>(readRail);
        note("at0901 back rail", JSON.stringify(back));
        expect(back.names, "the cycle is back among the open cycles").toEqual([CYCLE_NAME]);
        expect(back.band, "with its band offering the move again").toBe(FINISHED);
        expect(back.completed, "and Completed is gone").toBeNull();
      } finally {
        await app.close();
        rmTempTugbank(tugbankPath);
      }
    },
    TEST_TIMEOUT_MS,
  );
});
