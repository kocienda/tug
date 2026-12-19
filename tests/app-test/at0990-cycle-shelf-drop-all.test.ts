/**
 * at0990-cycle-shelf-drop-all.test.ts — Drop All on a shelved cycle, from
 * its row in the Cycles & Arcs card's Shelved section: the row's `…` menu
 * offers it beside Unshelve, a confirm under the row names what it drops,
 * Cancel takes it back, and the confirm's Drop All closes the cycle.
 *
 * Before this a shelved cycle could only be unshelved: to drop one, the user
 * had to bring it back first. The row is now named as an open cycle's header
 * names it (the emblem's disc, the project and count over the name), and its
 * verbs live in the `…` menu.
 *
 * The fixture is a real cycle of one ready entry in a scratch project,
 * shelved by `tugtool cycle shelve` before the app launches, so the card
 * draws no open cycle and the Shelved section alone.
 *
 * What only the rendered card can say, and so what is asserted here:
 *
 *   1. The row's `…` menu offers Unshelve, then Drop All….
 *   2. Choosing Drop All… raises a confirm under the row naming the drop,
 *      "Drop entry 1, and close the cycle? Nothing undrops.", with nothing
 *      dropped yet; Cancel takes it down.
 *   3. Chosen again, the confirm's Drop All closes the cycle: the writer
 *      refuses nothing, the Shelved section goes, and `cycle list --all`
 *      marks the cycle closed.
 *
 * `arcs-card.tsx`, where the row is drawn, is left out of the covers: it is
 * already at the fan-out the selector accepts, and its own row styles, the
 * projection that gives the row its drops, and the heading it shares with an
 * open cycle select this file instead.
 *
 * @covers tugdeck/src/components/arcs/arcs-card.css
 * @covers tugdeck/src/components/arcs/arcs-projection.ts
 * @covers tugdeck/src/components/tugways/cycle-surface/cycle-rail.tsx
 * @covers tugdeck/src/components/tugways/cycle-surface/cycle-rail.css
 * @covers tugdeck/src/lib/cycle-drop.ts
 */

import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { realpathSync } from "node:fs";
import { resolve } from "node:path";

import { launchTugApp, note } from "./_harness";
import { kindBody } from "./_harness/card-reach";
import { sessionCardShape } from "./_harness/shapes";
import { CYCLE_OPTIONS_MENU, cycleOptionItem, cycleOptions, openCycleOptions } from "./cycle-rail-options-fixture";
import { mkTempTugbank, rmTempTugbank, seedTugbankForLaunch } from "./_harness/tugbank-helpers";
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

const SID = "a7c0d1ea-0000-4000-8000-000000000990";
const CYCLE_NAME = "at0990-shelved";

const RAIL = ".arcs-section";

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
    prefix: "at0990",
    checkout: CHECKOUT,
    files: { "briefs/first.md": "# First brief\n\nThe entry that is ready.\n" },
  });
  fixtureDir = seedScratchSession(projectDir(), SID);
  // `sketch record` prints "sketch <id> v1 (minted)"; the id is its second word.
  const recorded = run(["sketch", "record"], "# Sketch\n\nA cycle of one.\n");
  cycleId = run(["cycle", "create", "--name", CYCLE_NAME]);
  run(["cycle", "add-sketch", cycleId, recorded.split(/\s+/)[1] ?? ""]);
  run(["cycle", "add-entry", cycleId, "--brief", "briefs/first.md", "--from", "A"]);
  run(["cycle", "shelve", cycleId]);
});

afterAll(() => {
  if (!SHOULD_RUN) return;
  rmArcScratchRepo(scratch);
  rmScratchSession(fixtureDir);
});

interface ShelfReading {
  /** Whether the card draws a Shelved section. */
  shelf: boolean;
  open: boolean;
  /** The fixture cycle's row, or null when it has none. */
  row: { name: string; landed: string; emblem: boolean } | null;
  confirming: boolean;
  words: string | null;
  refused: string | null;
}

describe.skipIf(!SHOULD_RUN)("AT0990: Drop All on a shelved cycle, from its row's menu", () => {
  test(
    "the row's menu offers Drop All…; its confirm names the drop, Cancel takes it back, and Drop All closes the cycle",
    async () => {
      const shelfHead = `${RAIL} [data-slot="arcs-shelved-head"]`;
      const row = `${RAIL} [data-slot="arcs-shelved-row"][data-cycle="${cycleId}"]`;
      const confirm = `${row} [data-slot="arcs-shelved-confirm"]`;
      const readShelf = `(() => {
        const text = (el) => (el ? (el.textContent ?? "").replace(/\\s+/g, " ").trim() : null);
        const shelf = document.querySelector(${JSON.stringify(`${RAIL} [data-slot="arcs-shelved"]`)});
        const r = document.querySelector(${JSON.stringify(row)});
        return {
          shelf: shelf !== null,
          open: shelf?.querySelector('[data-slot="arcs-shelved-head"]')?.getAttribute("aria-expanded") === "true",
          row: r
            ? {
                name: text(r.querySelector('[data-slot="arcs-shelved-name"]')) ?? "",
                landed: text(r.querySelector('[data-slot="arcs-shelved-landed"]')) ?? "",
                emblem: r.querySelector('[data-slot="cycle-rail-emblem"] svg') !== null,
              }
            : null,
          confirming: r?.getAttribute("data-confirming") === "true",
          words: text(document.querySelector(${JSON.stringify(`${row} [data-slot="arcs-shelved-drop-words"]`)})),
          refused: text(document.querySelector(${JSON.stringify(`${RAIL} [data-slot="arcs-shelved-refused"]`)})),
        };
      })()`;

      const tugbankPath = mkTempTugbank();
      seedTugbankForLaunch(tugbankPath, { sourceTreePath: CHECKOUT });
      const app = await launchTugApp({
        testName: "at0990-cycle-shelf-drop-all",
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
        const shelf = (): Promise<ShelfReading> => rail.evalJS<ShelfReading>(readShelf);
        const until = (condition: string): Promise<unknown> =>
          rail
            .waitForCondition<boolean>(`(() => { const r = ${readShelf}; return ${condition}; })()`, { timeoutMs: 15_000 })
            .catch(() => undefined);
        const chooseDropAll = async (): Promise<void> => {
          await openCycleOptions(rail, row);
          await rail.nativeClickAtElement(cycleOptionItem("drop-all"));
          await until(`r.confirming`);
        };

        // ── The row, and its menu ─────────────────────────────────────────
        await rail.waitForCondition<boolean>(`(${readShelf}).shelf`, { timeoutMs: 30_000 });
        await rail.click(shelfHead);
        await until(`r.row !== null`);
        const listed = await shelf();
        note("at0990 listed", JSON.stringify(listed));
        expect(listed.row?.name, "the row names the shelved cycle").toBe(CYCLE_NAME);
        expect(listed.row?.landed, "with its count").toBe("0/1");
        expect(listed.row?.emblem, "led by its emblem").toBe(true);
        await openCycleOptions(rail, row);
        expect((await cycleOptions(rail)).map((o) => o.label), "the row's menu offers Unshelve, then Drop All…").toEqual([
          "Unshelve",
          "Drop All…",
        ]);
        await rail.nativeClickAtElement(cycleOptionItem("drop-all"));
        await rail.waitForCondition<boolean>(`document.querySelector(${JSON.stringify(CYCLE_OPTIONS_MENU)}) === null`, {
          timeoutMs: 5000,
        });

        // ── The confirm names the drop; Cancel takes it back ──────────────
        await until(`r.confirming`);
        const asked = await shelf();
        note("at0990 asked", JSON.stringify(asked));
        expect(asked.confirming, "Drop All… raises the confirm").toBe(true);
        expect(asked.words, "which names the drop").toBe("Drop entry 1, and close the cycle? Nothing undrops.");
        await rail.click(`${confirm} button:first-child`);
        await until(`!r.confirming`);
        const cancelled = await shelf();
        expect(cancelled.confirming, "Cancel takes the confirm down").toBe(false);
        expect(cancelled.words, "and its words").toBeNull();
        expect(cancelled.row, "with the cycle still shelved").not.toBeNull();

        // ── Drop All closes the cycle ─────────────────────────────────────
        await chooseDropAll();
        await rail.click(`${confirm} button:last-child`);
        await until(`!r.shelf || r.refused !== null`);
        const dropped = await shelf();
        note("at0990 dropped", JSON.stringify(dropped));
        expect(dropped.refused, "the writer refused nothing").toBeNull();
        expect(dropped.shelf, "and with nothing shelved the section is gone").toBe(false);
        const all = (JSON.parse(run(["cycle", "list", "--all", "--json"])) as { data: { id: string; closed?: boolean }[] }).data;
        note("at0990 list", JSON.stringify(all));
        expect(all.find((c) => c.id === cycleId)?.closed, "the record says closed").toBe(true);
      } finally {
        await app.close();
        rmTempTugbank(tugbankPath);
      }
    },
    TEST_TIMEOUT_MS,
  );
});
