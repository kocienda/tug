/**
 * at0924-cycles-closed-folds.test.ts — closed cycles on the Cycles & Arcs
 * card: a Completed fold and a Dropped fold after Shelved, each folded with
 * its count, and a row that opens the cycle's map with no control.
 *
 * The fixture is two closed cycles in a scratch project. One is a cycle of
 * one entry whose arc landed through `tugtool arc join`, so something on it
 * landed, and it is moved to Completed through `tugtool cycle complete`, the
 * verb the band's Move To Completed press runs. The other is a cycle of one entry nobody
 * started, closed with `cycle drop --all`, so nothing on it landed and it is
 * Dropped. No cycle is open, so the folds are all the card has of cycles.
 *
 * Reversed, 2026-12-20: the landed cycle was filed under Completed by its
 * join alone. A finished cycle now stays among the open cycles until the user
 * moves it (`tuglaws/cycles.md`, *The move to Completed*), so the fixture
 * makes the move; at0901 reads the band and the move themselves.
 *
 * What only the rendered card can say, and so what is asserted here:
 *
 *   1. Both folds stand at the card's foot, Completed before Dropped, each
 *      folded, each with a count of one, and no open cycle is drawn.
 *   2. Opened, each fold has one row for its cycle: its name, its project,
 *      how much landed, and when it closed. A row carries no control.
 *   3. A press on a row opens the cycle beneath it, its map drawing the
 *      cycle's one entry as a tile: landed in Completed, dropped in Dropped.
 *   4. The opened cycle draws no Start, Stop, Resume, Drop, Drop All or
 *      Shelve, and its name line has no chevron, even with its tile pressed
 *      open.
 *
 * @covers tugdeck/src/components/arcs/arcs-card.tsx
 * @covers tugdeck/src/components/arcs/arcs-card.css
 * @covers tugdeck/src/components/arcs/arcs-projection.ts
 * @covers tugdeck/src/components/tugways/cycle-surface/cycle-rail.tsx
 * @covers tugrust/crates/tugcast/src/feeds/changeset.rs
 * @covers tugrust/crates/tugarc-core/src/cycle.rs
 */

import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { realpathSync, writeFileSync } from "node:fs";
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
  commitRound,
  createArc,
  makeArcScratchRepo,
  rmArcScratchRepo,
  rmScratchSession,
  seedScratchSession,
  tugtool,
  type ArcScratchRepo,
} from "./arc-fixture";

const SHOULD_RUN = process.env.TUGAPP_APP_TEST === "1";
const TEST_TIMEOUT_MS = 180_000;

const SID = "a7c0d1ea-0000-4000-8000-000000000924";
const ARC_NAME = "at0924-landed";
const LANDED_NAME = "at0924-completed";
const DROPPED_NAME = "at0924-dropped";

const RAIL = ".arcs-section";

/** This checkout — the build under test. */
const CHECKOUT = realpathSync(resolve(import.meta.dir, "..", ".."));

let scratch: ArcScratchRepo | null = null;
let fixtureDir = "";
let landedId = "";
let droppedId = "";
const projectDir = (): string => scratch?.repo ?? "";

/** Run one `tugtool` verb in the scratch project. */
const run = (args: string[], stdin?: string): string =>
  tugtool(args, {
    cwd: projectDir(),
    binaryRoot: scratch?.cli.binaryRoot,
    env: scratch?.cli.env,
    stdin,
  }).trim();

/** A cycle of one entry from its own sketch; prints nothing, returns its id. */
const cycleOfOne = (name: string, brief: string): string => {
  const id = run(["cycle", "create", "--name", name]);
  // `sketch record` prints "sketch <id> v1 (minted)"; the id is its second word.
  const recorded = run(["sketch", "record"], `# Sketch\n\n${name}.\n`);
  run(["cycle", "add-sketch", id, recorded.split(/\s+/)[1] ?? ""]);
  run(["cycle", "add-entry", id, "--brief", brief, "--from", "A"]);
  return id;
};

beforeAll(() => {
  if (!SHOULD_RUN) return;
  scratch = makeArcScratchRepo({
    prefix: "at0924",
    checkout: CHECKOUT,
    files: {
      "briefs/landed.md": "# Landed brief\n\nThe entry that lands.\n",
      "briefs/dropped.md": "# Dropped brief\n\nThe entry nobody started.\n",
    },
  });
  fixtureDir = seedScratchSession(projectDir(), SID);
  const arc = createArc(projectDir(), ARC_NAME, "at0924 fixture", scratch.cli);
  writeFileSync(join(arc.worktree, "at0924.txt"), "the arc's one change\n");
  commitRound(projectDir(), ARC_NAME, "at0924(round): add a file", scratch.cli);
  landedId = cycleOfOne(LANDED_NAME, "briefs/landed.md");
  run(["cycle", "attach", landedId, "1", ARC_NAME]);
  run(["arc", "join", ARC_NAME, "--json"]);
  // Finished is not closed: the move to Completed is the user's.
  run(["cycle", "complete", landedId]);
  droppedId = cycleOfOne(DROPPED_NAME, "briefs/dropped.md");
  run(["cycle", "drop", droppedId, "--all"]);
});

afterAll(() => {
  if (!SHOULD_RUN) return;
  rmArcScratchRepo(scratch);
  rmScratchSession(fixtureDir);
});

interface FoldReading {
  open: boolean;
  count: string;
  rows: { id: string; name: string; project: string; landed: string; when: string; buttons: number; open: boolean }[];
  /** The opened row's cycle: its tiles' states, every other button's words, its chevron, its open lines, and any sentence under its map. */
  ledger: { states: string[]; buttons: string[]; options: number; lines: number; rest: string | null } | null;
}

interface CardReading {
  /** The open cycles the card draws, outside the folds. */
  cycles: string[];
  /** The card's foot, in order: which folds stand there. */
  folds: string[];
  completed: FoldReading | null;
  dropped: FoldReading | null;
}

const readCard = `(() => {
  const rail = document.querySelector(${JSON.stringify(RAIL)});
  const text = (el) => (el ? (el.textContent ?? "").replace(/\\s+/g, " ").trim() : "");
  const fold = (slot) => {
    const el = rail?.querySelector('[data-slot="arcs-' + slot + '"]');
    if (!el) return null;
    const ledger = el.querySelector('[data-slot="arcs-closed-ledger"]');
    return {
      // Each section and each closed cycle is an accordion section: its openness is the item's.
      open: el.getAttribute("data-open") === "true",
      count: text(el.querySelector('[data-slot="arcs-' + slot + '-count"]')),
      rows: Array.from(el.querySelectorAll('[data-slot="arcs-closed-item"]')).map((item) => ({
        id: item.getAttribute("data-cycle") ?? "",
        name: text(item.querySelector('[data-slot="arcs-closed-name"]')),
        project: text(item.querySelector('[data-slot="arcs-closed-project"]')),
        landed: text(item.querySelector('[data-slot="arcs-closed-landed"]')),
        when: text(item.querySelector('[data-slot="arcs-closed-when"]')),
        buttons: item.querySelector('[data-slot="arcs-closed-row"]')?.querySelectorAll("button").length ?? 0,
        open: item.getAttribute("data-open") === "true",
      })),
      ledger: ledger
        ? {
            states: Array.from(ledger.querySelectorAll(".cycle-map-tile")).map((a) => a.getAttribute("data-state") ?? ""),
            buttons: Array.from(ledger.querySelectorAll("button:not(.cycle-map-tile):not(.cycle-map-seal)")).map((b) => text(b)),
            // The options menu stands on the closed cycle's row, its section's header.
            options: el.querySelectorAll('[data-slot="arcs-closed-item"][data-open] [data-slot="cycle-rail-options"]').length,
            lines: ledger.querySelectorAll('[data-slot="cycle-surface-asset"][data-kind="entry"]').length,
            rest: ledger.querySelector('[data-slot="cycle-rail-rest"]')?.textContent ?? null,
          }
        : null,
    };
  };
  return {
    cycles: Array.from(rail?.querySelectorAll('.cycle-rail-section[data-slot="cycle-surface"]') ?? []).map((el) => el.getAttribute("data-cycle") ?? ""),
    folds: Array.from(rail?.querySelectorAll('[data-slot="arcs-shelved"], [data-slot="arcs-completed"], [data-slot="arcs-dropped"]') ?? []).map((el) => el.getAttribute("data-slot") ?? ""),
    completed: fold("completed"),
    dropped: fold("dropped"),
  };
})()`;

/** The words of a control no closed cycle's ledger may draw. */
const CONTROLS = ["Start", "Stop", "Resume", "Drop", "Drop All", "Shelve"];

describe.skipIf(!SHOULD_RUN)("AT0924: closed cycles stand in Completed and Dropped folds", () => {
  test(
    "both folds are folded with their counts, a row names its cycle, and a pressed row opens its whole ledger with no control",
    async () => {
      const tugbankPath = mkTempTugbank();
      seedTugbankForLaunch(tugbankPath, { sourceTreePath: CHECKOUT });
      const app = await launchTugApp({
        testName: "at0924-cycles-closed-folds",
        env: { TUGBANK_PATH: tugbankPath, TUG_DATA_DIR: scratch?.dataRoot ?? "" },
      });
      try {
        await app.seedDeckState({ state: sessionCardShape(), focusCardId: "A" });
        await app.waitForCondition<boolean>(
          `(typeof window.__tug !== "undefined") && window.__tug.assertHostRootRegistered("A")`,
          { timeoutMs: 30_000 },
        );
        // Spawning registers the scratch repo as a workspace, so its cycles
        // reach the aggregate.
        await app.spawnSessionResume("A", { tugSessionId: SID, projectDir: projectDir() });
        await app.awaitEngineReady("A", { timeoutMs: 30_000 });
        await app.dispatchControlAction("toggle-arcs");
        const rail = kindBody(app, "dashes");
        const card = (): Promise<CardReading> => rail.evalJS<CardReading>(readCard);
        const until = (condition: string): Promise<unknown> =>
          rail
            .waitForCondition<boolean>(`(() => { const r = ${readCard}; return ${condition}; })()`, { timeoutMs: 15_000 })
            .catch(() => undefined);

        // ── Both folds, folded, with their counts ─────────────────────────
        await rail
          .waitForCondition<boolean>(`(() => { const r = ${readCard}; return r.completed !== null && r.dropped !== null; })()`, {
            timeoutMs: 30_000,
          })
          .catch(() => undefined);
        const folded = await card();
        note("at0924 folded", JSON.stringify(folded));
        expect(folded.cycles, "a closed cycle is drawn in no tray").toEqual([]);
        expect(folded.folds, "Completed, then Dropped, at the card's foot").toEqual(["arcs-completed", "arcs-dropped"]);
        expect(folded.completed, "Completed is folded with its count").toEqual({ open: false, count: "1", rows: [], ledger: null });
        expect(folded.dropped, "Dropped is folded with its count").toEqual({ open: false, count: "1", rows: [], ledger: null });

        // ── Opened, each has its cycle's row ──────────────────────────────
        await rail.click(`${RAIL} [data-slot="arcs-completed-head"]`);
        await rail.click(`${RAIL} [data-slot="arcs-dropped-head"]`);
        // The heads show the press at once; the rows follow at the beat's end.
        await until(`r.completed?.open && r.dropped?.open && r.completed.rows.length > 0 && r.dropped.rows.length > 0`);
        const listed = await card();
        note("at0924 listed", JSON.stringify(listed));
        const landed = listed.completed?.rows[0];
        expect(listed.completed?.rows.length, "Completed has one row").toBe(1);
        expect(landed?.id, "for the cycle whose arc landed").toBe(landedId);
        expect(landed?.name, "with its name").toBe(LANDED_NAME);
        expect(landed?.project.length ?? 0, "its project").toBeGreaterThan(0);
        expect(landed?.landed, "how much landed").toBe("1 of 1 landed");
        expect(landed?.when, "and when it closed").toMatch(/^closed \S/);
        expect(landed?.buttons, "and no control of its own but its `…` menu, for the map").toBe(1);
        const dropped = listed.dropped?.rows[0];
        expect(listed.dropped?.rows.length, "Dropped has one row").toBe(1);
        expect(dropped?.id, "for the cycle where nothing landed").toBe(droppedId);
        expect(dropped?.landed).toBe("0 of 1 landed");

        // ── A pressed row opens the whole ledger, read-only ───────────────
        await rail.click(`${RAIL} [data-slot="arcs-completed"] [data-cycle="${landedId}"] [data-slot="arcs-closed-row"]`);
        await rail.click(`${RAIL} [data-slot="arcs-dropped"] [data-cycle="${droppedId}"] [data-slot="arcs-closed-row"]`);
        await until(`(r.completed?.ledger?.states.length ?? 0) > 0 && (r.dropped?.ledger?.states.length ?? 0) > 0`);
        const opened = await card();
        note("at0924 opened", JSON.stringify(opened));
        expect(opened.completed?.rows[0]?.open, "the row reads opened").toBe(true);
        expect(opened.completed?.ledger?.states, "the ledger has the landed entry").toEqual(["joined"]);
        expect(opened.dropped?.ledger?.states, "and the dropped one").toEqual(["dropped"]);
        expect(opened.completed?.ledger?.lines, "a closed cycle has no arc in hand, so no line stands").toBe(0);
        for (const fold of [opened.completed, opened.dropped]) {
          expect(fold?.ledger?.rest ?? null, "a closed cycle opens to its map alone, with no sentence under it").toBeNull();
        }

        // ── A pressed tile opens its arc's line, still with no control ────
        await rail.click(`${RAIL} [data-slot="arcs-completed"] [data-slot="arcs-closed-ledger"] .cycle-map-tile[data-key="e1"]`);
        await until(`(r.completed?.ledger?.lines ?? 0) === 1`);
        const pressed = await card();
        note("at0924 pressed", JSON.stringify(pressed));
        expect(pressed.completed?.ledger?.lines, "the tile opened its arc's line").toBe(1);
        for (const fold of [pressed.completed, pressed.dropped]) {
          const controls = (fold?.ledger?.buttons ?? []).filter((words) => CONTROLS.includes(words));
          expect(controls, "an opened closed cycle draws no control").toEqual([]);
          expect(fold?.ledger?.options, "a closed cycle keeps its `…` menu, for the map alone").toBe(1);
        }
      } finally {
        await app.close();
        rmTempTugbank(tugbankPath);
      }
    },
    TEST_TIMEOUT_MS,
  );
});
