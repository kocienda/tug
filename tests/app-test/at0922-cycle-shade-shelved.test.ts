/**
 * at0922-cycle-shade-shelved.test.ts — a session whose own cycle is shelved:
 * the shade draws that cycle's header alone, marked Shelved, with Unshelve,
 * and the CYCLE:ARC cell reads `Shelved`, dimmed.
 *
 * The fixture is a real cycle of two entries, written under the session's
 * id so it is the session's own, with no arc opened.
 *
 * What only the rendered card can say, and so what is asserted here:
 *
 *   1. Before anything is shelved the cell reads the cycle's fraction and
 *      the shade holds the cycle body, with Shelve in its header.
 *   2. Shelve, pressed in the shade, leaves the shade up over the cycle's
 *      header alone: its name, the Shelved mark, how much has landed, and
 *      Unshelve. There is no cycle body, no map and no row.
 *   3. The cell reads `Shelved` in place of its fraction, never the name,
 *      in the cell's dimmed voice, and its label names the shelved cycle.
 *   4. Unshelve brings the cycle body back with both entries as they were,
 *      and the cell reads the fraction again.
 *
 * @covers tugdeck/src/components/tugways/cards/session-cycle-shade.tsx
 * @covers tugdeck/src/components/tugways/cards/session-cycle-shade.css
 * @covers tugdeck/src/components/tugways/cards/session-cycle-shade-model.ts
 * @covers tugdeck/src/components/tugways/cards/session-arc-shade-content.tsx
 * @covers tugdeck/src/components/tugways/cards/session-card-telemetry-renderers.tsx
 * @covers tugdeck/src/components/tugways/cards/session-telemetry-cell.css
 * @covers tugdeck/src/lib/cycle-drop.ts
 */

import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { realpathSync } from "node:fs";
import { resolve } from "node:path";

import { launchTugApp, note } from "./_harness";
import { sessionCardShape } from "./_harness/shapes";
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

const SHOULD_RUN = process.env.TUGAPP_APP_TEST === "1";
const TEST_TIMEOUT_MS = 180_000;

const SID = "a7c0d1ea-0000-4000-8000-000000000922";
const CYCLE_NAME = "at0922 cycle";

const CARD = '[data-card-id="A"]';
const SHADE = `${CARD} [data-slot="session-arc-shade"]`;
const BODY = `${SHADE} [data-slot="session-cycle-shade"]`;
const SHELVE = `${BODY} [data-slot="cycle-surface-shelve"] button`;
const SHELVED = `${SHADE} [data-slot="session-cycle-shelved"]`;
const UNSHELVE = `${SHELVED} button`;
const CELL = `${CARD} [data-slot="status-cell"][data-priority="arc"]`;

/** This checkout — the build under test. */
const CHECKOUT = realpathSync(resolve(import.meta.dir, "..", ".."));

let scratch: ArcScratchRepo | null = null;
let fixtureDir = "";
const projectDir = (): string => scratch?.repo ?? "";

/** Run one `tugtool` verb in the scratch project, as the fixture's session. */
const run = (args: string[], stdin?: string): string =>
  tugtool(args, {
    cwd: projectDir(),
    binaryRoot: scratch?.cli.binaryRoot,
    env: { ...scratch?.cli.env, TUG_SESSION_ID: SID },
    stdin,
  }).trim();

beforeAll(() => {
  if (!SHOULD_RUN) return;
  scratch = makeArcScratchRepo({
    prefix: "at0922",
    checkout: CHECKOUT,
    files: {
      "briefs/first.md": "# First brief\n\nThe entry that is ready.\n",
      "briefs/second.md": "# Second brief\n\nThe entry that waits.\n",
    },
  });
  fixtureDir = seedScratchSession(projectDir(), SID);
  // `sketch record` prints "sketch <id> v1 (minted)"; the id is its second word.
  const recorded = run(["sketch", "record"], "# Sketch\n\nA cycle of two.\n");
  const id = run(["cycle", "create", "--name", CYCLE_NAME]);
  run(["cycle", "add-sketch", id, recorded.split(/\s+/)[1] ?? ""]);
  run(["cycle", "add-entry", id, "--brief", "briefs/first.md", "--from", "A"]);
  run(["cycle", "add-entry", id, "--brief", "briefs/second.md", "--wait", "1", "--from", "A"]);
});

afterAll(() => {
  if (!SHOULD_RUN) return;
  rmArcScratchRepo(scratch);
  rmScratchSession(fixtureDir);
});

interface Reading {
  raised: boolean;
  form: string | null;
  /** The cycle body: whether it is mounted, and its header's controls. */
  body: boolean;
  controls: string[];
  /** The shelved header, or null when the shade does not draw one. */
  shelved: { name: string; mark: string; landed: string; verbs: string[]; rows: number; maps: number } | null;
  refused: string | null;
  cell: {
    fraction: string | null;
    name: string | null;
    empty: boolean;
    label: string | null;
    color: string;
    fractionColor: string;
  };
}

const read = `(() => {
  const text = (el) => (el ? (el.textContent ?? "").replace(/\\s+/g, " ").trim() : null);
  const shade = document.querySelector(${JSON.stringify(SHADE)});
  const body = document.querySelector(${JSON.stringify(BODY)});
  const shelved = document.querySelector(${JSON.stringify(SHELVED)});
  const cell = document.querySelector(${JSON.stringify(CELL)});
  const name = cell?.querySelector('[data-slot="session-telemetry-cycle-shelved"]') ?? null;
  const value = cell?.querySelector('[data-slot="session-telemetry-arc-value"], [data-slot="session-telemetry-arc-none"]') ?? null;
  const fraction = cell?.querySelector('[data-slot="session-telemetry-cycle-fraction"]') ?? null;
  return {
    raised: shade?.getAttribute("data-raised") === "true",
    form: shade?.getAttribute("data-form") ?? null,
    body: body !== null,
    controls: body
      ? Array.from(body.querySelectorAll('[data-slot="cycle-surface-shelve"] button, [data-slot="cycle-surface-drop-all"] button')).map((b) => (b.textContent ?? "").trim())
      : [],
    shelved: shelved
      ? {
          name: text(shelved.querySelector('[data-slot="session-cycle-shelved-name"]')) ?? "",
          mark: text(shelved.querySelector('[data-slot="session-cycle-shelved-mark"]')) ?? "",
          landed: text(shelved.querySelector('[data-slot="session-cycle-shelved-landed"]')) ?? "",
          verbs: Array.from(shelved.querySelectorAll("button")).map((b) => (b.textContent ?? "").trim()),
          rows: shade.querySelectorAll('[data-slot="cycle-surface-asset"]').length,
          maps: shade.querySelectorAll('[data-slot="cycle-map"], [data-slot="cycle-surface-strip"]').length,
        }
      : null,
    refused: text(shade?.querySelector('[data-slot="cycle-surface-refused"], [data-slot="session-cycle-shelved-refused"]') ?? null),
    cell: {
      fraction: text(cell?.querySelector('[data-slot="session-telemetry-cycle-fraction"]') ?? null),
      name: text(name),
      empty: cell?.querySelector(".session-telemetry-status-value-wrap")?.getAttribute("data-empty") === "true",
      label: value?.getAttribute("aria-label") ?? null,
      color: name ? getComputedStyle(name).color : "",
      fractionColor: fraction ? getComputedStyle(fraction).color : "",
    },
  };
})()`;

describe.skipIf(!SHOULD_RUN)("AT0922: a session's shelved cycle is a header alone, and its cell reads Shelved dimmed", () => {
  test(
    "Shelve in the shade leaves the cycle's header with Unshelve, the cell reads Shelved dimmed, and Unshelve brings the cycle back",
    async () => {
      const tugbankPath = mkTempTugbank();
      seedTugbankForLaunch(tugbankPath, { sourceTreePath: CHECKOUT });
      const app = await launchTugApp({
        testName: "at0922-cycle-shade-shelved",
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
        const card = app.body("A");
        const reading = (): Promise<Reading> => card.evalJS<Reading>(read);
        const until = (condition: string): Promise<unknown> =>
          card
            .waitForCondition<boolean>(`(() => { const r = ${read}; return ${condition}; })()`, { timeoutMs: 20_000 })
            .catch(() => undefined);

        // ── The cycle in view: the fraction, and the cycle body ───────────
        await until(`r.cell.fraction === "0/2"`);
        await card.click(CELL);
        await until(`r.raised && r.controls.length === 2`);
        const before = await reading();
        note("at0922 before", JSON.stringify(before));
        expect(before.cell.fraction, "the cell reads the cycle's fraction").toBe("0/2");
        expect(before.cell.name, "and no name").toBeNull();
        expect(before.form, "the shade holds the cycle body").toBe("several");
        expect(before.controls, "whose header has Shelve, then Drop All").toEqual(["Shelve", "Drop All"]);
        expect(before.shelved, "and no shelved header").toBeNull();

        // ── Shelve: the header alone, with Unshelve ───────────────────────
        await card.click(SHELVE);
        await until(`r.shelved !== null || r.refused !== null`);
        const shelved = await reading();
        note("at0922 shelved", JSON.stringify(shelved));
        expect(shelved.refused, "the writer refused nothing").toBeNull();
        expect(shelved.raised, "the shade stays up").toBe(true);
        expect(shelved.form, "in its shelved form").toBe("shelved");
        expect(shelved.body, "with no cycle body").toBe(false);
        expect(shelved.shelved, "the cycle's header alone: its name, the mark, what has landed, and Unshelve").toEqual({
          name: CYCLE_NAME,
          mark: "Shelved",
          landed: "0 of 2 landed",
          verbs: ["Unshelve"],
          rows: 0,
          maps: 0,
        });

        // ── The cell: `Shelved`, dimmed, never the name ───────────────────
        expect(shelved.cell.name, "the cell reads Shelved, not the cycle's name").toBe("Shelved");
        expect(shelved.cell.fraction, "in place of its fraction").toBeNull();
        expect(shelved.cell.empty, "in the cell's dimmed voice").toBe(true);
        expect(shelved.cell.color.length, "which has an ink").toBeGreaterThan(0);
        expect(shelved.cell.color, "that is not the ink the fraction wore").not.toBe(before.cell.fractionColor);
        expect(shelved.cell.label, "and its label says the cycle is shelved").toBe(`cycle ${CYCLE_NAME}, shelved`);

        // ── Unshelve: the cycle is back, whole ────────────────────────────
        await card.click(UNSHELVE);
        await until(`r.body && r.cell.fraction === "0/2"`);
        const back = await reading();
        note("at0922 back", JSON.stringify(back));
        expect(back.refused, "the writer refused nothing").toBeNull();
        expect(back.form, "the shade holds the cycle body again").toBe("several");
        expect(back.shelved, "with no shelved header").toBeNull();
        expect(back.controls, "and Shelve, then Drop All").toEqual(["Shelve", "Drop All"]);
        expect(back.cell.fraction, "and the cell reads the fraction").toBe("0/2");
        expect(back.cell.name, "and no name").toBeNull();
      } finally {
        await app.close();
        rmTempTugbank(tugbankPath);
      }
    },
    TEST_TIMEOUT_MS,
  );
});
