/**
 * at0989-cycles-row-change-emblem.test.ts — the Cycles & Arcs card's cycle
 * row `…` menu offers Change Emblem…, which opens the emblem picker on that
 * cycle, and a pick with a tint reaches the card's own marks of the cycle.
 *
 * The row menu is the door to a cycle's look that is not a right-click on a
 * glyph. The fixture is a real cycle of two entries written through
 * `tugtool cycle` in a scratch project by a spawned session. What is
 * asserted:
 *
 *   - the row's `…` menu offers Change Emblem…;
 *   - choosing it opens the picker in the card's page, on the row's cycle;
 *   - a press on another emblem and on a tint reaches the row's disc, the
 *     ring that leads its name line, which is where the row wears its
 *     cycle's emblem (the map's tiles carry their numbers alone since
 *     2026-12-19);
 *   - the cycle's record carries both.
 *
 * @covers tugdeck/src/components/tugways/cycle-surface/cycle-rail.tsx
 * @covers tugdeck/src/components/tugways/cycle-surface/cycle-rail-emblem.tsx
 * @covers tugdeck/src/components/chrome/emblem-picker-host.tsx
 * @covers tugdeck/src/lib/emblem-picker-store.ts
 * @covers tugrust/crates/tugcast/src/feeds/agent_supervisor/control/rows.rs
 */

import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { realpathSync } from "node:fs";
import { resolve } from "node:path";

import { launchTugApp, note } from "./_harness";
import { kindBody } from "./_harness/card-reach";
import { sessionCardShape } from "./_harness/shapes";
import { mkTempTugbank, rmTempTugbank, seedTugbankForLaunch } from "./_harness/tugbank-helpers";
import {
  makeArcScratchRepo,
  rmArcScratchRepo,
  rmScratchSession,
  seedScratchSession,
  tugtool,
  type ArcScratchRepo,
} from "./arc-fixture";
import { CYCLE_OPTIONS_MENU, cycleOptionItem, cycleOptions, openCycleOptions } from "./cycle-rail-options-fixture";

const SHOULD_RUN = process.env.TUGAPP_APP_TEST === "1";
const TEST_TIMEOUT_MS = 180_000;

const SID = "a7c0d1ea-0000-4000-8000-000000000989";
const CYCLE_NAME = "at0989-cycle";
const TINT = "3";

const RAIL = ".arcs-section";
const HOST = '[data-slot="emblem-picker-host"]';
const PICKER = `${HOST} [data-slot="tug-emblem-picker"]`;

/** This checkout — the build under test. */
const CHECKOUT = realpathSync(resolve(import.meta.dir, "..", ".."));
let scratch: ArcScratchRepo | null = null;
let fixtureDir = "";
let cycleId = "";
const projectDir = (): string => scratch?.repo ?? "";

/** Run one `tugtool` verb in the scratch project. */
const run = (args: string[], stdin?: string): string =>
  tugtool(args, { cwd: projectDir(), binaryRoot: scratch?.cli.binaryRoot, env: scratch?.cli.env, stdin }).trim();

beforeAll(() => {
  if (!SHOULD_RUN) return;
  scratch = makeArcScratchRepo({
    prefix: "at0989",
    checkout: CHECKOUT,
    files: {
      "briefs/first.md": "# First brief\n\nThe entry that is ready.\n",
      "briefs/second.md": "# Second brief\n\nThe entry that waits.\n",
    },
  });
  fixtureDir = seedScratchSession(projectDir(), SID);
  // `sketch record` prints "sketch <id> v1 (minted)"; the id is its second word.
  const recorded = run(["sketch", "record"], "# Sketch\n\nChange a cycle's emblem from its row.\n");
  cycleId = run(["cycle", "create", "--name", CYCLE_NAME]);
  run(["cycle", "add-sketch", cycleId, recorded.split(/\s+/)[1] ?? ""]);
  run(["cycle", "add-entry", cycleId, "--brief", "briefs/first.md", "--from", "A"]);
  run(["cycle", "add-entry", cycleId, "--brief", "briefs/second.md", "--wait", "1", "--from", "A"]);
});

afterAll(() => {
  if (!SHOULD_RUN) return;
  rmArcScratchRepo(scratch);
  rmScratchSession(fixtureDir);
});

/** An emblem's drawing, by the glyph's own class, which names the icon. */
const GLYPH = `function glyph(el) { var svg = el && el.querySelector("svg"); return svg ? svg.getAttribute("class") || "" : ""; }`;

interface Marks {
  tally: Array<{ tint: string | null; glyph: string }>;
}

describe.skipIf(!SHOULD_RUN)("AT0989: the cycle row's … menu opens the emblem picker", () => {
  test(
    "Change Emblem… on the row opens the picker on its cycle, and a pick and a tint reach the row's marks",
    async () => {
      const surface = `${RAIL} [data-slot="cycle-surface"][data-cycle="${cycleId}"]`;
      const marks = `(() => {
        ${GLYPH}
        return {
          tally: Array.from(document.querySelectorAll(${JSON.stringify(`${surface} [data-slot="cycle-rail-emblem"]`)})).map((s) => ({
            tint: s.getAttribute("data-tint"),
            glyph: glyph(s.querySelector(".cycle-rail-emblem-glyph")),
          })),
        };
      })()`;

      const tugbankPath = mkTempTugbank();
      seedTugbankForLaunch(tugbankPath, { sourceTreePath: CHECKOUT });
      const app = await launchTugApp({
        testName: "at0989-cycles-row-change-emblem",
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
        await rail.waitForCondition<boolean>(
          `document.querySelectorAll(${JSON.stringify(`${surface} .cycle-map-tile .tug-callsign`)}).length > 0`,
          { timeoutMs: 30_000 },
        );

        // The row's … menu offers Change Emblem….
        await openCycleOptions(rail, surface);
        const offered = await cycleOptions(rail);
        note(`offered: ${JSON.stringify(offered)}`);
        expect(offered, "the row's menu offers Change Emblem…").toContainEqual({
          id: "change-emblem",
          label: "Change Emblem…",
        });

        // Choosing it opens the picker on the row's cycle, in the card's page.
        await rail.nativeClickAtElement(cycleOptionItem("change-emblem"));
        await rail.waitForCondition<boolean>(`document.querySelector(${JSON.stringify(CYCLE_OPTIONS_MENU)}) === null`, {
          timeoutMs: 5_000,
        });
        await rail.waitForCondition<boolean>(`document.querySelector(${JSON.stringify(PICKER)}) !== null`, {
          timeoutMs: 5_000,
        });
        const before = await rail.evalJS<Marks>(marks);
        const target = await rail.evalJS<{ owner: string | null; emblem: string | null; glyph: string }>(`(() => {
          ${GLYPH}
          const host = document.querySelector(${JSON.stringify(HOST)});
          const worn = ${JSON.stringify(before.tally[0]?.glyph ?? "")};
          const other = Array.from(host.querySelectorAll(".tug-emblem-picker-emblem"))
            .find((b) => b.getAttribute("aria-pressed") !== "true" && glyph(b) !== worn);
          return { owner: host.getAttribute("data-owner"), emblem: other ? other.getAttribute("data-emblem") : null, glyph: other ? glyph(other) : "" };
        })()`);
        note(`before: ${JSON.stringify(before)}; picker: ${JSON.stringify(target)}`);
        expect(target.owner, "the picker is open on the row's cycle").toBe(`cycle:${cycleId}`);
        expect(target.emblem, "an emblem the cycle does not wear is offered").not.toBeNull();

        // A pick and a tint reach the row's disc.
        await rail.click(`${PICKER} [data-emblem="${target.emblem}"]`);
        await rail.click(`${PICKER} .tug-emblem-picker-tint[data-hue="${TINT}"]`);
        const want = { tint: TINT, glyph: target.glyph };
        await rail
          .waitForCondition<boolean>(
            `(() => { const m = ${marks}; const w = ${JSON.stringify(want)}; return m.tally.length === 1 && m.tally.every((t) => t.tint === w.tint && t.glyph === w.glyph); })()`,
            { timeoutMs: 15_000 },
          )
          .catch(() => undefined);
        const after = await rail.evalJS<Marks>(marks);
        note(`after the pick: ${JSON.stringify(after)}`);
        expect(after.tally.length, "the row's name line leads with one disc").toBe(1);
        expect(after.tally[0], "the disc wears the emblem and the tint picked").toEqual(want);

        // The cycle's record carries both.
        const shown = JSON.stringify(JSON.parse(run(["cycle", "show", cycleId, "--json"])));
        expect(shown, "the record names the emblem").toContain(`"emblem":"${target.emblem}"`);
        expect(shown, "the record carries the tint").toContain(`"tint":${TINT}`);
      } finally {
        await app.close();
        rmTempTugbank(tugbankPath);
      }
    },
    TEST_TIMEOUT_MS,
  );
});
