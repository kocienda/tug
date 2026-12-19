/**
 * at0988-cycle-tile-change-emblem.test.ts — a right-click on a tile of the
 * Session card's cycle map offers Change Emblem…, which opens the emblem
 * picker on the tile's cycle, and a pick with a tint reaches every surface
 * that wears the cycle's emblem.
 *
 * A tile wears its cycle's emblem, so its menu changes the cycle's look. The
 * fixture is a real cycle of two entries, each carried by a real arc, with
 * the session bound to the first so its shade shows the cycle's map. What is
 * asserted:
 *
 *   - a right-click on a tile opens a menu whose item reads Change Emblem…;
 *   - choosing it opens the picker in the card's page, on the tile's cycle;
 *   - a press on another emblem and on a tint is written through tugcast,
 *     and the emblem disc that heads the shade then wears the emblem picked
 *     and the tint picked, and every tile on the map the tint picked. A tile
 *     draws its number alone (since `c36eb348d`), so it wears no emblem: the
 *     head's disc is where the cycle's emblem is drawn;
 *   - the cycle's record carries both;
 *   - Escape closes the picker.
 *
 * @covers tugdeck/src/components/tugways/cycle-surface/cycle-map-well.tsx
 * @covers tugdeck/src/components/tugways/cycle-surface/cycle-emblem-menu.tsx
 * @covers tugdeck/src/components/tugways/cycle-surface/cycle-name-atom.tsx
 * @covers tugdeck/src/components/tugways/cycle-surface/cycle-mapped.tsx
 * @covers tugdeck/src/components/chrome/emblem-picker-host.tsx
 * @covers tugdeck/src/lib/emblem-picker-store.ts
 * @covers tugdeck/src/lib/emblem-owner.ts
 * @covers tugdeck/src/body/body-root.tsx
 */

import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { realpathSync } from "node:fs";
import { resolve } from "node:path";

import { launchTugApp, note } from "./_harness";
import { sessionCardShape } from "./_harness/shapes";
import { mkTempTugbank, rmTempTugbank, seedTugbankForLaunch } from "./_harness/tugbank-helpers";
import {
  bindArc,
  createArc,
  makeArcScratchRepo,
  recordStampedPlan,
  rmArcScratchRepo,
  rmScratchSession,
  seedScratchSession,
  tugtool,
  type ArcScratchRepo,
} from "./arc-fixture";
import { seedShadePage } from "./cycle-shade-page-fixture";

const SHOULD_RUN = process.env.TUGAPP_APP_TEST === "1";
const TEST_TIMEOUT_MS = 180_000;

const SID = "a7c0d1ea-0000-4000-8000-000000000988";
const CYCLE_NAME = "at0988-cycle";
const FIRST = "at0988-first";
const SECOND = "at0988-second";
const TINT = "5";

const BODY = '[data-card-id="A"] [data-slot="session-cycle-shade"]';
const MAP = `${BODY} [data-slot="cycle-surface"] .cycle-map`;
const TILE_SHIPS = `${MAP} .cycle-map-tile .tug-callsign`;
const NAME_ATOM = `${BODY} [data-slot="cycle-surface-header"] [data-slot="cycle-rail-emblem"]`;
const MENU = ".tug-editor-context-menu";
const CHANGE = `${MENU} [role="menuitem"][data-item-action="change-emblem"]`;
const HOST = '[data-slot="emblem-picker-host"]';
const PICKER = `${HOST} [data-slot="tug-emblem-picker"]`;

/** This checkout — the build under test, and never the tree a cycle is cut in. */
const CHECKOUT = realpathSync(resolve(import.meta.dir, "..", ".."));
let scratch: ArcScratchRepo | null = null;
let fixtureDir = "";
let cycleId = "";
const projectDir = (): string => scratch?.repo ?? "";

const run = (args: string[], stdin?: string): string =>
  tugtool(args, { cwd: projectDir(), binaryRoot: scratch?.cli.binaryRoot, env: scratch?.cli.env, stdin }).trim();

beforeAll(() => {
  if (!SHOULD_RUN) return;
  scratch = makeArcScratchRepo({
    prefix: "at0988",
    checkout: CHECKOUT,
    files: {
      "briefs/first.md": "# First brief\n\nTwo steps.\n",
      "briefs/second.md": "# Second brief\n\nTwo steps.\n",
    },
  });
  const cli = scratch.cli;
  const first = createArc(projectDir(), FIRST, "at0988 first", cli);
  recordStampedPlan(projectDir(), FIRST, first.worktree, { ...cli, rows: 2 });
  const second = createArc(projectDir(), SECOND, "at0988 second", cli);
  recordStampedPlan(projectDir(), SECOND, second.worktree, { ...cli, rows: 2 });

  // `sketch record` prints "sketch <id> v1 (minted)"; the id is its second word.
  const recorded = run(["sketch", "record"], "# Sketch\n\nChange a cycle's emblem from its map.\n");
  cycleId = run(["cycle", "create", "--name", CYCLE_NAME]);
  run(["cycle", "add-sketch", cycleId, recorded.split(/\s+/)[1] ?? ""]);
  run(["cycle", "add-entry", cycleId, "--brief", "briefs/first.md", "--from", "A"]);
  run(["cycle", "add-entry", cycleId, "--brief", "briefs/second.md", "--from", "A"]);
  run(["cycle", "attach", cycleId, "1", FIRST]);
  run(["cycle", "attach", cycleId, "2", SECOND]);
  fixtureDir = seedScratchSession(projectDir(), SID);
});

afterAll(() => {
  if (!SHOULD_RUN) return;
  rmArcScratchRepo(scratch);
  rmScratchSession(fixtureDir);
});

/** An emblem's drawing, by the glyph's own class, which names the icon. */
const GLYPH = `function glyph(el) { var svg = el && el.querySelector("svg"); return svg ? svg.getAttribute("class") || "" : ""; }`;

/** Right-click the first tile's callsign at its middle, the way a right press reaches the map. */
const RIGHT_CLICK = `(() => {
  const ship = document.querySelector(${JSON.stringify(TILE_SHIPS)});
  if (!ship) return false;
  const r = ship.getBoundingClientRect();
  ship.dispatchEvent(new MouseEvent("contextmenu", {
    bubbles: true, cancelable: true, button: 2,
    clientX: Math.round(r.left + r.width / 2), clientY: Math.round(r.top + r.height / 2),
  }));
  return true;
})()`;

/** The picker's owner, and an emblem it offers that the cycle does not wear now. */
const PICK_TARGET = `(() => {
  ${GLYPH}
  const host = document.querySelector(${JSON.stringify(HOST)});
  if (!host) return null;
  const worn = glyph(document.querySelector(${JSON.stringify(TILE_SHIPS)}));
  const other = Array.from(host.querySelectorAll(".tug-emblem-picker-emblem"))
    .find((b) => b.getAttribute("aria-pressed") !== "true" && glyph(b) !== worn);
  return {
    owner: host.getAttribute("data-owner"),
    emblems: host.querySelectorAll(".tug-emblem-picker-emblem").length,
    worn,
    emblem: other ? other.getAttribute("data-emblem") : null,
    glyph: other ? glyph(other) : "",
  };
})()`;

/** The picker's pressed buttons: the tint, then the emblem. */
const PRESSED = `Array.from(document.querySelectorAll(${JSON.stringify(`${PICKER} [aria-pressed="true"]`)})).map((b) =>
  b.getAttribute("data-emblem") || (b.hasAttribute("data-ink") ? "ink" : "hue" + b.getAttribute("data-hue")))`;

interface Surfaces {
  tiles: Array<{ tint: string | null; glyph: string }>;
  atom: { tint: string | null; glyph: string } | null;
}

const SURFACES = `(() => {
  ${GLYPH}
  const tiles = Array.from(document.querySelectorAll(${JSON.stringify(TILE_SHIPS)})).map((s) => ({
    tint: s.getAttribute("data-tint"),
    glyph: glyph(s.querySelector(".tug-callsign-emblem")),
  }));
  const a = document.querySelector(${JSON.stringify(NAME_ATOM)});
  return {
    tiles,
    atom: a ? { tint: a.getAttribute("data-tint"), glyph: glyph(a.querySelector(".cycle-rail-emblem-glyph")) } : null,
  };
})()`;

describe.skipIf(!SHOULD_RUN)("AT0988: a map tile's Change Emblem… changes its cycle's look everywhere", () => {
  test(
    "right-click a tile, choose Change Emblem…, pick an emblem and a tint, and the head's emblem disc wears them, every tile the tint",
    async () => {
      const tugbankPath = mkTempTugbank();
      seedTugbankForLaunch(tugbankPath, { sourceTreePath: CHECKOUT });
      // The Cycle page is the one that draws the map.
      seedShadePage(tugbankPath, "cycle");
      const app = await launchTugApp({
        testName: "at0988-cycle-tile-change-emblem",
        env: { TUGBANK_PATH: tugbankPath, TUG_DATA_DIR: scratch?.dataRoot ?? "" },
      });
      try {
        await app.seedDeckState({ state: sessionCardShape(), focusCardId: "A" });
        await app.waitForCondition<boolean>(
          `(typeof window.__tug !== "undefined") && window.__tug.assertHostRootRegistered("A")`,
        );
        // Spawning registers the scratch repo as a workspace, so its cycles
        // reach the aggregate.
        await app.spawnSessionResume("A", { tugSessionId: SID, projectDir: projectDir() });
        await app.awaitEngineReady("A", { timeoutMs: 15000 });
        bindArc(projectDir(), FIRST, SID, { binaryRoot: CHECKOUT, env: scratch?.cli.env });
        const card = app.body("A");
        await card.waitForCondition<boolean>(
          `(document.querySelector(${JSON.stringify(`${BODY} [data-slot="cycle-surface-name"]`)})?.textContent ?? "").includes(${JSON.stringify(CYCLE_NAME)})`,
          { timeoutMs: 30000 },
        );
        await app.dispatchControlAction("toggle-arc-shade");
        await card.waitForCondition<boolean>(`document.querySelectorAll(${JSON.stringify(TILE_SHIPS)}).length === 2`, {
          timeoutMs: 30000,
        });

        // The right-click offers Change Emblem….
        expect(await card.evalJS<boolean>(RIGHT_CLICK), "the tile is on the map").toBe(true);
        await card.waitForCondition<boolean>(`document.querySelector(${JSON.stringify(CHANGE)}) !== null`, {
          timeoutMs: 5000,
        });
        const label = await card.evalJS<string>(
          `(document.querySelector(${JSON.stringify(CHANGE)}).querySelector(".tug-menu-item-label") || document.querySelector(${JSON.stringify(CHANGE)})).textContent.trim()`,
        );
        expect(label, "the tile's menu offers Change Emblem…").toBe("Change Emblem…");

        // Choosing it opens the picker on the tile's cycle, in the card's page.
        await card.nativeClickAtElement(CHANGE);
        await card.waitForCondition<boolean>(`document.querySelector(${JSON.stringify(PICKER)}) !== null`, {
          timeoutMs: 5000,
        });
        const target = await card.evalJS<{ owner: string; emblems: number; worn: string; emblem: string | null; glyph: string }>(
          PICK_TARGET,
        );
        note(`picker: ${JSON.stringify(target)}`);
        expect(target.owner, "the picker is open on the tile's cycle").toBe(`cycle:${cycleId}`);
        expect(target.emblems, "it offers the hundred").toBe(100);
        expect(target.emblem, "an emblem the cycle does not wear is offered").not.toBeNull();

        // A pick and a tint reach every tile and the head's emblem disc.
        await card.click(`${PICKER} [data-emblem="${target.emblem}"]`);
        await card.click(`${PICKER} .tug-emblem-picker-tint[data-hue="${TINT}"]`);
        note(`pressed after the tint: ${JSON.stringify(await card.evalJS<string[]>(PRESSED))}`);
        const wearsIt = `(() => { const s = ${SURFACES}; return s.atom !== null && s.atom.tint === ${JSON.stringify(TINT)} && s.atom.glyph === ${JSON.stringify(target.glyph)} && s.tiles.length === 2 && s.tiles.every((t) => t.tint === ${JSON.stringify(TINT)}); })()`;
        await card.waitForCondition<boolean>(wearsIt, { timeoutMs: 15000 }).catch(() => undefined);
        const after = await card.evalJS<Surfaces>(SURFACES);
        note(`after the pick: ${JSON.stringify(after)}`);
        expect(after.tiles.length, "both tiles are still on the map").toBe(2);
        for (const [i, t] of after.tiles.entries()) {
          expect(t, `tile ${i + 1} wears the tint picked, and its number alone`).toEqual({ tint: TINT, glyph: "" });
        }
        expect(after.atom, "the head's emblem disc wears the emblem and the tint picked").toEqual({
          tint: TINT,
          glyph: target.glyph,
        });

        // The cycle's record carries both.
        const shown = JSON.stringify(JSON.parse(run(["cycle", "show", cycleId, "--json"])));
        expect(shown, "the record names the emblem").toContain(`"emblem":"${target.emblem}"`);
        expect(shown, "the record carries the tint").toContain(`"tint":${TINT}`);

        // Escape closes the picker.
        await app.nativeKey("Escape");
        await card.waitForCondition<boolean>(`document.querySelector(${JSON.stringify(HOST)}) === null`, {
          timeoutMs: 5000,
        });
      } finally {
        await app.close();
        rmTempTugbank(tugbankPath);
      }
    },
    TEST_TIMEOUT_MS,
  );
});
