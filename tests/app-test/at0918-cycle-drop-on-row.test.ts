/**
 * at0918-cycle-drop-on-row.test.ts — Drop on a cycle's open row: one press
 * settles an entry that has not started, or a sketch no entry came from, and
 * the row redraws as dropped from the record.
 *
 * The fixture is a real cycle, written through the verbs that write one in
 * life: two sketches, and two entries from the first. No arc is opened, so
 * entry 1 reads ready and entry 2, which waits on it, reads waiting; the
 * second sketch has no entry and is pending.
 *
 * What only the rendered card can say, and so what is asserted here:
 *
 *   - a sketch no entry came from has a row in the All view, and a sketch an
 *     entry came from has no Drop on its open row;
 *   - an open row of an entry that has not started has Drop, and it is a
 *     button in the row's own tab order;
 *   - one press, with no confirm, and the entry's row reads `dropped` from
 *     the record and offers Drop no more, while the cycle stays on the card
 *     because another entry has not settled;
 *   - one press on the pending sketch's Drop and its row is flagged Dropped
 *     and offers Drop no more.
 *
 * @covers tugdeck/src/components/tugways/cycle-surface/cycle-surface.tsx
 * @covers tugdeck/src/components/tugways/cycle-surface/cycle-read.ts
 * @covers tugdeck/src/components/arcs/arcs-card.tsx
 * @covers tugdeck/src/lib/cycle-drop.ts
 * @covers tugrust/crates/tugcast/src/feeds/agent_supervisor/control/records.rs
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

const SID = "a7c0d1ea-0000-4000-8000-000000000918";
const CYCLE_NAME = "at0918-cycle";

const CARD = ".arcs-section";
const SURFACE = `${CARD} [data-slot="cycle-surface"]`;
const VIEW_ALL = `${SURFACE} [data-slot="tug-choice-group"] [data-choice-value="all"]`;
const ASSETS = `${SURFACE} [data-slot="cycle-surface-asset"]`;
const row = (key: string): string => `${ASSETS}[data-asset="${key}"]`;
const press = (key: string): string => `${row(key)} .tug-list-row`;
const drop = (key: string): string => `${row(key)} [data-slot="cycle-surface-drop"] button`;

/** This checkout — the build under test, and never the tree a cycle is cut in. */
const CHECKOUT = realpathSync(resolve(import.meta.dir, "..", ".."));
let scratch: ArcScratchRepo | null = null;
let fixtureDir = "";
const projectDir = (): string => scratch?.repo ?? "";

beforeAll(() => {
  if (!SHOULD_RUN) return;
  scratch = makeArcScratchRepo({ prefix: "at0918", checkout: CHECKOUT });
  const cli = scratch.cli;
  const run = (args: string[], stdin?: string): string =>
    tugtool(args, {
      cwd: projectDir(),
      binaryRoot: cli.binaryRoot,
      env: cli.env,
      stdin,
    }).trim();

  mkdirSync(join(projectDir(), "briefs"), { recursive: true });
  for (const name of ["one", "two"]) {
    writeFileSync(
      join(projectDir(), "briefs", `at0918-${name}.md`),
      `# at0918 brief ${name}\n\nA brief the cycle carries.\n`,
    );
  }

  // `sketch record` prints "sketch <id> v1 (minted)"; the id is its second word.
  const sketch = (text: string): string => run(["sketch", "record"], text).split(/\s+/)[1] ?? "";
  const first = sketch("Drop what will not run.\n\nOne press on the open row.\n");
  const second = sketch("A want nothing came of.\n\nNo entry names it.\n");
  const cycleId = run(["cycle", "create", "--name", CYCLE_NAME]);
  run(["cycle", "add-sketch", cycleId, first]);
  run(["cycle", "add-sketch", cycleId, second]);
  run(["cycle", "add-entry", cycleId, "--brief", "briefs/at0918-one.md", "--from", "A"]);
  run(["cycle", "add-entry", cycleId, "--brief", "briefs/at0918-two.md", "--wait", "1", "--from", "A"]);

  fixtureDir = seedScratchSession(projectDir(), SID);
});

afterAll(() => {
  if (!SHOULD_RUN) return;
  rmArcScratchRepo(scratch);
  rmScratchSession(fixtureDir);
});

describe.skipIf(!SHOULD_RUN)("AT0918: Drop on a cycle's open row settles what will not run", () => {
  test(
    "one press drops an entry that has not started and a sketch no entry came from, and a sketch with an entry has no Drop",
    async () => {
      const tugbankPath = mkTempTugbank();
      seedTugbankForLaunch(tugbankPath, { sourceTreePath: CHECKOUT });
      const app = await launchTugApp({
        testName: "at0918-cycle-drop-on-row",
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
        await card.waitForCondition<boolean>(
          `document.querySelector(${JSON.stringify(SURFACE)}) !== null`,
          { timeoutMs: 30000 },
        );
        await card.click(VIEW_ALL);
        await card.waitForCondition<boolean>(
          `document.querySelectorAll(${JSON.stringify(ASSETS)}).length === 4`,
          { timeoutMs: 10000 },
        );

        /** Every row: its key, its state, whether it is open, and what its Drop line holds. */
        const readRows = `(() => Array.from(document.querySelectorAll(${JSON.stringify(ASSETS)})).map((el) => ({
          key: el.getAttribute("data-asset") ?? "",
          state: el.getAttribute("data-state"),
          open: el.getAttribute("data-open") === "true",
          drop: el.querySelectorAll('[data-slot="cycle-surface-drop"] button').length,
          refused: (el.querySelector('[data-slot="cycle-surface-drop-refused"]')?.textContent ?? "").trim(),
          flags: Array.from(el.querySelectorAll(".tug-cycle-surface-flag")).map((f) => (f.textContent ?? "").trim()),
        })))()`;
        type Row = { key: string; state: string | null; open: boolean; drop: number; refused: string; flags: string[] };
        const rowOf = (rows: Row[], key: string): Row => rows.find((r) => r.key === key)!;

        const closed = await card.evalJS<Row[]>(readRows);
        note(`closed: ${JSON.stringify(closed)}`);
        expect(closed.map((r) => r.key), "every sketch has a row, the pending one after the entries").toEqual([
          "sA",
          "e1",
          "e2",
          "sB",
        ]);
        expect(closed.map((r) => r.drop), "a closed row has no Drop").toEqual([0, 0, 0, 0]);

        // ── A sketch an entry came from has no Drop ────────────────────────
        await card.click(press("sA"));
        await card.waitForCondition<boolean>(
          `document.querySelector(${JSON.stringify(row("sA"))})?.getAttribute("data-open") === "true"`,
          { timeoutMs: 5000 },
        );
        expect(rowOf(await card.evalJS<Row[]>(readRows), "sA").drop, "sketch A has entries, so no Drop").toBe(0);

        // ── An entry that has not started: Drop, one press ─────────────────
        await card.click(press("e2"));
        await card.waitForCondition<boolean>(
          `document.querySelector(${JSON.stringify(drop("e2"))}) !== null`,
          { timeoutMs: 5000 },
        );
        const stop = await card.evalJS<{ tag: string; tabIndex: number; disabled: boolean; text: string }>(
          `(() => { const b = document.querySelector(${JSON.stringify(drop("e2"))}); return { tag: b.tagName, tabIndex: b.tabIndex, disabled: b.disabled, text: (b.textContent ?? "").trim() }; })()`,
        );
        note(`drop button: ${JSON.stringify(stop)}`);
        expect(stop, "Drop is a button in the row's tab order").toEqual({
          tag: "BUTTON",
          tabIndex: 0,
          disabled: false,
          text: "Drop",
        });
        await card.click(drop("e2"));
        await card.waitForCondition<boolean>(
          `document.querySelector(${JSON.stringify(row("e2"))})?.getAttribute("data-state") === "dropped"`,
          { timeoutMs: 10000 },
        );
        const afterEntry = await card.evalJS<Row[]>(readRows);
        note(`after entry drop: ${JSON.stringify(afterEntry)}`);
        expect(rowOf(afterEntry, "e2").drop, "a dropped entry offers Drop no more").toBe(0);
        expect(rowOf(afterEntry, "e2").refused, "the writer refused nothing").toBe("");
        expect(rowOf(afterEntry, "e1").state, "the other entry is as it was, so the cycle stays").toBe("ready");

        // ── A sketch no entry came from: Drop, one press ───────────────────
        await card.click(press("sB"));
        await card.waitForCondition<boolean>(
          `document.querySelector(${JSON.stringify(drop("sB"))}) !== null`,
          { timeoutMs: 5000 },
        );
        await card.click(drop("sB"));
        await card.waitForCondition<boolean>(
          `Array.from(document.querySelectorAll(${JSON.stringify(`${row("sB")} .tug-cycle-surface-flag`)})).some((f) => (f.textContent ?? "").trim() === "Dropped")`,
          { timeoutMs: 10000 },
        );
        const afterSketch = await card.evalJS<Row[]>(readRows);
        note(`after sketch drop: ${JSON.stringify(afterSketch)}`);
        expect(rowOf(afterSketch, "sB").drop, "a dropped sketch offers Drop no more").toBe(0);
        expect(rowOf(afterSketch, "sB").refused, "the writer refused nothing").toBe("");
        expect(afterSketch.map((r) => r.key), "nothing left the card: entry 1 has not settled").toEqual([
          "sA",
          "e1",
          "e2",
          "sB",
        ]);
      } finally {
        await app.close();
        rmTempTugbank(tugbankPath);
      }
    },
    TEST_TIMEOUT_MS,
  );
});
