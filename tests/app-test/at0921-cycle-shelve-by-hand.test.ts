/**
 * at0921-cycle-shelve-by-hand.test.ts — Shelve on a cycle opened on the
 * Cycles & Arcs card: one press takes the cycle off the card with nothing
 * dropped, and Unshelve in the card's Shelved disclosure brings it back
 * whole.
 *
 * Shelve stood in the cycle's header, folded or open. On the card it is now
 * an item of the cycle's `…` options menu, offered before Drop All… when
 * they apply. What the press does is the same guarantee. How each entry
 * stands is read from its tile on the cycle's map, which draws every entry.
 *
 * The fixture is a real cycle of two entries in a scratch project, with no
 * arc opened: the first entry reads ready and the second waits on it. A
 * second cycle of one entry stands beside it, so the card still has a cycle
 * to draw once the first is shelved.
 *
 * What only the rendered card can say, and so what is asserted here:
 *
 *   1. A cycle with no arc running offers, after the map, Shelve and then
 *      Drop All… in its `…` menu.
 *   2. Choosing Shelve takes that cycle off the card:
 *      no confirm is raised, the writer refuses nothing, and the other cycle
 *      stays.
 *   3. Nothing was dropped: the record says shelved and `cycle list` leaves
 *      it out.
 *   4. The card has no Shelved disclosure until a cycle is shelved. Then it
 *      stands at the card's foot, folded, with its count; open, it has one
 *      row for the cycle, named as an open cycle's header names it: its
 *      emblem's disc, its project and count (`0/2`) over its name. The row's
 *      `…` menu's Unshelve puts the cycle back on the card with both
 *      entries as they were, and takes the disclosure away. (What the menu
 *      offers, and Drop All… from the shelf, are at0990's.)
 *
 * @covers tugdeck/src/components/tugways/cycle-surface/cycle-surface.tsx
 * @covers tugdeck/src/components/tugways/cycle-surface/cycle-surface.css
 * @covers tugdeck/src/components/tugways/cycle-surface/cycle-rail.tsx
 * @covers tugdeck/src/components/tugways/cycle-surface/cycle-rail.css
 * @covers tugdeck/src/components/tugways/cycle-surface/cycle-read.ts
 * @covers tugdeck/src/components/arcs/arcs-card.tsx
 * @covers tugdeck/src/components/arcs/arcs-projection.ts
 * @covers tugdeck/src/lib/cycle-drop.ts
 * @covers tugrust/crates/tugcast/src/feeds/agent_supervisor/control/records.rs
 * @covers tugrust/crates/tugcast/src/feeds/changeset.rs
 * @covers tugrust/crates/tugarc-core/src/cycle.rs
 */

import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { realpathSync } from "node:fs";
import { resolve } from "node:path";

import { launchTugApp, note } from "./_harness";
import { kindBody } from "./_harness/card-reach";
import { sessionCardShape } from "./_harness/shapes";
import { CYCLE_OPTIONS_MENU, chooseCycleOption, cycleOptions, openCycleOptions } from "./cycle-rail-options-fixture";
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

const SID = "a7c0d1ea-0000-4000-8000-000000000921";
const CYCLE_NAME = "at0921-shelved";
const OTHER_NAME = "at0921-stays";

const RAIL = ".arcs-section";

/** This checkout — the build under test. */
const CHECKOUT = realpathSync(resolve(import.meta.dir, "..", ".."));

let scratch: ArcScratchRepo | null = null;
let fixtureDir = "";
let cycleId = "";
let otherId = "";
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
    prefix: "at0921",
    checkout: CHECKOUT,
    files: {
      "briefs/first.md": "# First brief\n\nThe entry that is ready.\n",
      "briefs/second.md": "# Second brief\n\nThe entry that waits.\n",
      "briefs/other.md": "# Other brief\n\nThe cycle that stays.\n",
    },
  });
  fixtureDir = seedScratchSession(projectDir(), SID);
  // `sketch record` prints "sketch <id> v1 (minted)"; the id is its second word.
  const recorded = run(["sketch", "record"], "# Sketch\n\nA cycle of two.\n");
  cycleId = run(["cycle", "create", "--name", CYCLE_NAME]);
  run(["cycle", "add-sketch", cycleId, recorded.split(/\s+/)[1] ?? ""]);
  run(["cycle", "add-entry", cycleId, "--brief", "briefs/first.md", "--from", "A"]);
  run(["cycle", "add-entry", cycleId, "--brief", "briefs/second.md", "--wait", "1", "--from", "A"]);
  otherId = run(["cycle", "create", "--name", OTHER_NAME]);
  const second = run(["sketch", "record"], "# Sketch\n\nA cycle of one.\n");
  run(["cycle", "add-sketch", otherId, second.split(/\s+/)[1] ?? ""]);
  run(["cycle", "add-entry", otherId, "--brief", "briefs/other.md", "--from", "A"]);
});

afterAll(() => {
  if (!SHOULD_RUN) return;
  rmArcScratchRepo(scratch);
  rmScratchSession(fixtureDir);
});

interface CardReading {
  /** The ids of the cycles the card draws. */
  cycles: string[];
  /** The header's controls on the fixture's cycle, in document order. */
  controls: string[];
  confirming: boolean;
  refused: string | null;
  folded: boolean;
  states: string[];
  /** The Shelved disclosure: null when the card has none. */
  shelf: {
    open: boolean;
    count: string;
    rows: { id: string; name: string; project: string; landed: string; landedLabel: string; emblem: boolean }[];
  } | null;
  /** Whether the disclosure is the last thing the card draws. */
  shelfLast: boolean;
}

describe.skipIf(!SHOULD_RUN)("AT0921: Shelve on an opened cycle takes it out of view and drops nothing", () => {
  test(
    "the menu offers Shelve before Drop All; choosing it takes the cycle off the card; unshelved, it is back whole",
    async () => {
      const surface = `${RAIL} [data-slot="cycle-surface"][data-cycle="${cycleId}"]`;
      const pin = surface;
      const shelfHead = `${RAIL} [data-slot="arcs-shelved-head"]`;
      const shelfRow = `${RAIL} [data-slot="arcs-shelved-row"][data-cycle="${cycleId}"]`;
      const readCard = `(() => {
        const text = (el) => (el ? (el.textContent ?? "").replace(/\\s+/g, " ").trim() : null);
        const pin = document.querySelector(${JSON.stringify(pin)});
        return {
          cycles: Array.from(document.querySelectorAll(${JSON.stringify(`${RAIL} [data-slot="cycle-surface"]`)})).map((el) => el.getAttribute("data-cycle") ?? ""),
          controls: pin
            ? Array.from(pin.querySelectorAll('[data-slot="cycle-surface-shelve"] button, [data-slot="cycle-surface-drop-all"] button')).map((b) => (b.textContent ?? "").trim())
            : [],
          confirming: pin?.querySelector('[data-slot="cycle-surface-drop-all"]')?.getAttribute("data-confirming") === "true",
          refused: text(document.querySelector(${JSON.stringify(`${RAIL} [data-slot="cycle-surface-refused"]`)})),
          folded: document.querySelector(${JSON.stringify(`${surface} [data-slot="cycle-rail-foot"]`)}) === null,
          states: Array.from(document.querySelectorAll(${JSON.stringify(`${surface} .cycle-map-tile:not([data-standalone])`)})).map((el) => el.getAttribute("data-state") ?? ""),
          shelf: (() => {
            const shelf = document.querySelector(${JSON.stringify(`${RAIL} [data-slot="arcs-shelved"]`)});
            if (!shelf) return null;
            return {
              open: shelf.querySelector('[data-slot="arcs-shelved-head"]')?.getAttribute("aria-expanded") === "true",
              count: text(shelf.querySelector('[data-slot="arcs-shelved-count"]')) ?? "",
              rows: Array.from(shelf.querySelectorAll('[data-slot="arcs-shelved-row"]')).map((row) => ({
                id: row.getAttribute("data-cycle") ?? "",
                name: text(row.querySelector('[data-slot="arcs-shelved-name"]')) ?? "",
                project: text(row.querySelector('[data-slot="arcs-shelved-project"]')) ?? "",
                landed: text(row.querySelector('[data-slot="arcs-shelved-landed"]')) ?? "",
                landedLabel: row.querySelector('[data-slot="arcs-shelved-landed"]')?.getAttribute("aria-label") ?? "",
                emblem: row.querySelector('[data-slot="cycle-rail-emblem"] svg') !== null,
              })),
            };
          })(),
          shelfLast: (() => {
            const shelf = document.querySelector(${JSON.stringify(`${RAIL} [data-slot="arcs-shelved"]`)});
            return shelf !== null && shelf.parentElement?.lastElementChild === shelf;
          })(),
        };
      })()`;

      const tugbankPath = mkTempTugbank();
      seedTugbankForLaunch(tugbankPath, { sourceTreePath: CHECKOUT });
      const app = await launchTugApp({
        testName: "at0921-cycle-shelve-by-hand",
        env: { TUGBANK_PATH: tugbankPath, TUG_DATA_DIR: scratch?.dataRoot ?? "" },
      });
      try {
        await app.seedDeckState({ state: sessionCardShape(), focusCardId: "A" });
        await app.waitForCondition<boolean>(
          `(typeof window.__tug !== "undefined") && window.__tug.assertHostRootRegistered("A")`,
          { timeoutMs: 30_000 },
        );
        // A spawned session: spawning is what registers the scratch repo as
        // a workspace, so its cycles reach the aggregate.
        await app.spawnSessionResume("A", { tugSessionId: SID, projectDir: projectDir() });
        await app.awaitEngineReady("A", { timeoutMs: 30_000 });
        await app.dispatchControlAction("toggle-arcs");
        const rail = kindBody(app, "dashes");
        const card = (): Promise<CardReading> => rail.evalJS<CardReading>(readCard);
        const until = (condition: string): Promise<unknown> =>
          rail
            .waitForCondition<boolean>(`(() => { const r = ${readCard}; return ${condition}; })()`, { timeoutMs: 15_000 })
            .catch(() => undefined);

        // ── No arc running: Shelve stands before Drop All ─────────────────
        await rail.waitForCondition<boolean>(`(${readCard}).cycles.length === 2`, { timeoutMs: 30_000 });
        const open = await card();
        note("at0921 open", JSON.stringify(open));
        expect(open.cycles.sort(), "the card draws both cycles").toEqual([cycleId, otherId].sort());
        expect(open.states, "one entry is ready and one waits on it").toEqual(["ready", "waiting"]);
        await openCycleOptions(rail, surface);
        expect((await cycleOptions(rail)).map((o) => o.label), "the menu offers the map, the moves, then Shelve, then Drop All…").toEqual([
          "Hide Map",
          "Limit Map Height",
          "Close All Arcs",
          "Open in Card",
          "Change Emblem…",
          "Move Up",
          "Move Down",
          "Shelve",
          "Drop All…",
        ]);
        await app.nativeKey("Escape");
        await rail.waitForCondition<boolean>(`document.querySelector(${JSON.stringify(CYCLE_OPTIONS_MENU)}) === null`, {
          timeoutMs: 5000,
        });
        expect(open.shelf, "with nothing shelved the card has no Shelved disclosure").toBeNull();

        // ── Shelve: the cycle leaves the card ─────────────────────────────
        await chooseCycleOption(rail, surface, "shelve");
        await until(`!r.cycles.includes(${JSON.stringify(cycleId)}) || r.confirming || r.refused !== null`);
        const shelved = await card();
        note("at0921 shelved", JSON.stringify(shelved));
        expect(shelved.confirming, "Shelve raises no confirm").toBe(false);
        expect(shelved.refused, "the writer refused nothing").toBeNull();
        expect(shelved.cycles, "the shelved cycle has left the card and the other stays").toEqual([otherId]);

        // ── Nothing was dropped ───────────────────────────────────────────
        const shown = run(["cycle", "show", cycleId]);
        note("at0921 show", shown.slice(0, 300));
        expect(shown.split("\n")[0], "the record says shelved").toContain("shelved");
        expect(run(["cycle", "list"]), "the list of cycles leaves it out").not.toContain(cycleId);

        // ── The Shelved disclosure: folded with its count, then its row ───
        expect(shelved.shelf, "the card has a Shelved disclosure, folded, with its count").toEqual({ open: false, count: "1", rows: [] });
        expect(shelved.shelfLast, "at the card's foot").toBe(true);
        await rail.click(shelfHead);
        // The head shows the press at once; the row follows at the beat's end.
        await until(`r.shelf !== null && r.shelf.rows.length > 0`);
        const listed = await card();
        note("at0921 listed", JSON.stringify(listed.shelf));
        expect(listed.shelf?.rows.length, "open, it has one row").toBe(1);
        const row = listed.shelf?.rows[0];
        expect(row?.id, "for the shelved cycle").toBe(cycleId);
        expect(row?.name, "with its name").toBe(CYCLE_NAME);
        expect(row?.project.length ?? 0, "its project").toBeGreaterThan(0);
        expect(row?.landed, "how much has landed, as a header counts it").toBe("0/2");
        expect(row?.landedLabel, "and in words").toBe("0 of 2 landed");
        expect(row?.emblem, "led by the cycle's emblem").toBe(true);

        // ── Unshelve, from the row's menu: the cycle is back, whole ───────
        // What the menu offers is at0990's; here it is the way back.
        await chooseCycleOption(rail, shelfRow, "unshelve");
        await until(`r.cycles.includes(${JSON.stringify(cycleId)})`);
        // The map draws every entry, so both are read with no press.
        await until(`r.states.length === 2`);
        const back = await card();
        note("at0921 back", JSON.stringify(back));
        expect(back.cycles.sort(), "the cycle is back on the card").toEqual([cycleId, otherId].sort());
        expect(back.states, "with both entries as they were").toEqual(["ready", "waiting"]);
        expect(back.shelf, "and with nothing shelved the disclosure is gone").toBeNull();
      } finally {
        await app.close();
        rmTempTugbank(tugbankPath);
      }
    },
    TEST_TIMEOUT_MS,
  );
});
