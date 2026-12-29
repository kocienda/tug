/**
 * at0900-cycle-tile-running-dot.test.ts — a running tile on the Session
 * card's cycle shade is the map's own narrow width and wears its session's
 * dot as the badge on its callsign's end.
 *
 * This file asserted that a running tile drew its arc's track, shrunk into a
 * 64 px tile, with a tick a step, no cell past the tile's edge, and the step
 * in hand breathing. Reversed 2026-12-15: the tile is 46 px wide at the full
 * size, too narrow for a track to say anything, and the arc's complete track
 * is drawn once, on its line under the map. It then asserted the pulsing dot
 * inside the tile's edge, on its number's line. Reversed 2026-12-18: every
 * tile is the entry's compact callsign, a 36 px stadium at the full size
 * holding its number alone (the emblem left the tile 2026-12-19), and
 * what the entry is doing stands as a badge on the stadium's end, an opaque
 * disc riding its edge. Reshaped 2026-12-20: every tile is a 28 px circle
 * (`CYCLE_DISC`), and the badge stands just off the circle's upper right,
 * 5 px right of it and 6 px above, clear of a two-digit number.
 * Reversed in part 2026-12-23: the dot no longer pulses on every running
 * tile. It is the live dot of the session running the arc, so it is still
 * while that session is idle, and pulses as a working session's only where no
 * session is known.
 * The guarantee asserted here: a running tile keeps the map's width whatever
 * its plan holds, draws no track, and wears its session's dot as its
 * callsign's badge, riding its edge at the trailing side, now just off the
 * circle's upper right.
 *
 * Hovering a tile shows its copy, the same callsign labelled with its arc,
 * drawn over the tile: the copy's number stands where the tile's does, on
 * the same line; the copy grows left of the stadium to hold the cycle's
 * emblem and right of it to hold the arc, and names the arc; the tile under it hides
 * its own callsign and keeps its hit area to its own bounds (`6d4cc13c2`); and leaving
 * the tile hides the copy again. The copy is drawn by the overlay page,
 * above every card (`overlay/overlay-float-drawer.ts`), so a card's edge
 * never cuts it: the body keeps its own copy hidden, and the overlay's stands
 * at the body's place in the window.
 *
 * The fixture is a real cycle of two entries, each carried by a real arc with
 * a stamped plan whose first step is open: entry 1's arc has thirteen steps,
 * entry 2's has seven, so a long plan and a short one are both read. What is
 * asserted, for each tile:
 *
 *   - it is running, and drawn at the map's own measure, never widened;
 *   - it draws no track;
 *   - its badge holds one session dot: still on entry 1, whose session is
 *     idle, and pulsing on entry 2, whose arc no session holds;
 *   - the dot rides the circle's rim, at its upper right;
 *   - hovered, its copy's number registers over the tile's number, in the
 *     overlay page, and the copy reaches past the stadium on both sides and
 *     names its arc.
 *
 * @covers tugdeck/src/components/tugways/cycle-surface/cycle-map.tsx
 * @covers tugdeck/src/components/tugways/cycle-surface/cycle-map.css
 * @covers tugdeck/src/components/tugways/cycle-surface/cycle-map-layout.ts
 * @covers tugdeck/src/components/tugways/cycle-surface/cycle-mapped.tsx
 * @covers tugdeck/src/components/tugways/cycle-surface/cycle-read.ts
 * @covers tugdeck/src/components/tugways/tug-callsign.tsx
 * @covers tugdeck/src/components/tugways/tug-callsign.css
 * @covers tugdeck/src/overlay/overlay-float-drawer.ts
 * @covers tugdeck/src/lib/body-shell.ts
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
import { overlayReady } from "./overlay-fixture";

const SHOULD_RUN = process.env.TUGAPP_APP_TEST === "1";
const TEST_TIMEOUT_MS = 180_000;

/** A tile's width on the full-scale map (`CYCLE_MAP_MEASURES.full.tileW`, `CYCLE_DISC`). */
const TILE_WIDTH_PX = 28;

const SID = "a7c0d1ea-0000-4000-8000-000000000900";
const CYCLE_NAME = "at0900-cycle";
const LONG = "at0900-long";
const SHORT = "at0900-short";

const BODY = '[data-card-id="A"] [data-slot="session-cycle-shade"]';
const MAP = `${BODY} [data-slot="cycle-surface"] .cycle-map`;
const TILES = `${MAP} .cycle-map-tile`;
/** A tile by its entry's number: the map names a tile "<n>, <where it stands>". */
const tile = (n: number): string => `${TILES}[aria-label^="${n}, "]`;
const DOT = '.tug-callsign-badge [data-slot="tug-progress-indicator"][data-variant="pulsing-dot"]';

/** This checkout — the build under test, and never the tree a cycle is cut in. */
const CHECKOUT = realpathSync(resolve(import.meta.dir, "..", ".."));
let scratch: ArcScratchRepo | null = null;
let fixtureDir = "";
const projectDir = (): string => scratch?.repo ?? "";

beforeAll(() => {
  if (!SHOULD_RUN) return;
  scratch = makeArcScratchRepo({
    prefix: "at0900",
    checkout: CHECKOUT,
    files: {
      "briefs/long.md": "# Long brief\n\nThirteen steps.\n",
      "briefs/short.md": "# Short brief\n\nSeven steps.\n",
    },
  });
  const cli = scratch.cli;
  const run = (args: string[], stdin?: string): string =>
    tugtool(args, { cwd: projectDir(), binaryRoot: cli.binaryRoot, env: cli.env, stdin }).trim();

  const long = createArc(projectDir(), LONG, "at0900 thirteen steps", cli);
  recordStampedPlan(projectDir(), LONG, long.worktree, { ...cli, rows: 13 });
  const short = createArc(projectDir(), SHORT, "at0900 seven steps", cli);
  recordStampedPlan(projectDir(), SHORT, short.worktree, { ...cli, rows: 7 });

  // `sketch record` prints "sketch <id> v1 (minted)"; the id is its second word.
  const recorded = run(["sketch", "record"], "# Sketch\n\nMark a running tile.\n");
  const cycleId = run(["cycle", "create", "--name", CYCLE_NAME]);
  run(["cycle", "add-sketch", cycleId, recorded.split(/\s+/)[1] ?? ""]);
  run(["cycle", "add-entry", cycleId, "--brief", "briefs/long.md", "--from", "A"]);
  run(["cycle", "add-entry", cycleId, "--brief", "briefs/short.md", "--from", "A"]);
  run(["cycle", "attach", cycleId, "1", LONG]);
  run(["cycle", "attach", cycleId, "2", SHORT]);
  fixtureDir = seedScratchSession(projectDir(), SID);
});

afterAll(() => {
  if (!SHOULD_RUN) return;
  rmArcScratchRepo(scratch);
  rmScratchSession(fixtureDir);
});

interface TileReading {
  state: string;
  width: number;
  tracks: number;
  dots: number;
  animations: number;
  /** The dot's middle stands in the circle's upper right quarter, just outside its ring. */
  upperRight: boolean;
  offCorner: boolean;
  dot: { left: number; right: number; top: number; bottom: number };
  stadium: { left: number; right: number; top: number; bottom: number };
}

const readTile = (n: number): string => `(() => {
  const el = document.querySelector(${JSON.stringify(tile(n))});
  if (!el) return null;
  const box = el.getBoundingClientRect();
  const dots = Array.from(el.querySelectorAll(${JSON.stringify(DOT)}));
  const d = dots[0]?.getBoundingClientRect() ?? { left: 0, right: 0, top: 0, bottom: 0 };
  const s = el.querySelector(".tug-callsign").getBoundingClientRect();
  const midX = (d.left + d.right) / 2;
  const midY = (d.top + d.bottom) / 2;
  const round = (v) => Math.round(v * 10) / 10;
  return {
    state: el.getAttribute("data-state") ?? "",
    width: round(box.width),
    tracks: el.querySelectorAll('[data-slot="tug-arc-track"], .tug-arc-track').length,
    dots: dots.length,
    animations: dots[0]?.getAnimations({ subtree: true }).length ?? 0,
    // In the circle's upper right quarter, past its middle on both axes.
    upperRight: midX > (s.left + s.right) / 2 && midY < (s.top + s.bottom) / 2,
    // Off the corner: the dot's middle stands on the ring or up to 8 px
    // outside it (5px right, 6px up puts it about 1 px out), clear of the
    // number.
    offCorner: ((r) => r >= 0 && r <= 8)(Math.hypot(midX - (s.left + s.right) / 2, midY - (s.top + s.bottom) / 2) - s.height / 2),
    dot: { left: round(d.left), right: round(d.right), top: round(d.top), bottom: round(d.bottom) },
    stadium: { left: round(s.left), right: round(s.right), top: round(s.top), bottom: round(s.bottom) },
  };
})()`;

interface CopyReading {
  covered: boolean;
  tileHidden: boolean;
  hitW: number;
  /** The body's own copy, kept hidden. */
  bodyCopyW: number;
  stadium: { left: number; right: number; top: number; bottom: number };
  number: { left: number; top: number } | null;
}

/** The copy the overlay page draws: whether it shows, what it says, where it stands in the window. */
interface FloatReading {
  count: number;
  shown: boolean;
  text: string;
  copy: { left: number; right: number; top: number; bottom: number };
  number: { left: number; top: number };
}

/** Hover tile `n` the way the map listens for it, a bubbling `pointerover`, and read the tile and the body's copy. */
const hoverTile = (n: number): string => `(() => {
  const el = document.querySelector(${JSON.stringify(tile(n))});
  if (!el) return null;
  el.dispatchEvent(new PointerEvent("pointerover", { bubbles: true, relatedTarget: null }));
  const copy = document.querySelector('.cycle-map-copy[data-key="' + el.getAttribute("data-key") + '"]');
  if (!copy) return null;
  const ship = el.querySelector(".tug-callsign");
  const s = ship.getBoundingClientRect();
  const round = (v) => Math.round(v * 10) / 10;
  return {
    covered: el.hasAttribute("data-covered"),
    tileHidden: getComputedStyle(ship).visibility === "hidden",
    hitW: round(parseFloat(getComputedStyle(el, "::before").width) || 0),
    bodyCopyW: round(copy.getBoundingClientRect().width),
    stadium: { left: round(s.left), right: round(s.right), top: round(s.top), bottom: round(s.bottom) },
    number: (() => { const r = ship.querySelector(".tug-callsign-number")?.getBoundingClientRect(); return r ? { left: round(r.left), top: round(r.top) } : null; })(),
  };
})()`;

/** The overlay page's copies: how many, and the first one's reading. */
const readFloat = `(() => {
  const all = document.querySelectorAll(".cycle-map-copy[data-overlay-float]");
  const el = all[0];
  if (!el) return { count: 0, shown: false, text: "", copy: { left: 0, right: 0, top: 0, bottom: 0 }, number: { left: 0, top: 0 } };
  const ship = el.querySelector(".tug-callsign") ?? el;
  const c = ship.getBoundingClientRect();
  const round = (v) => Math.round(v * 10) / 10;
  return {
    count: all.length,
    shown: getComputedStyle(el).visibility === "visible",
    text: el.textContent ?? "",
    copy: { left: round(c.left), right: round(c.right), top: round(c.top), bottom: round(c.bottom) },
    number: (() => { const r = ship.querySelector(".tug-callsign-number")?.getBoundingClientRect(); return r ? { left: round(r.left), top: round(r.top) } : { left: 0, top: 0 }; })(),
  };
})()`;

/** Leave tile `n` for the card's ground, and say whether any copy still shows. */
const leaveTile = (n: number): string => `(() => {
  const el = document.querySelector(${JSON.stringify(tile(n))});
  el?.dispatchEvent(new PointerEvent("pointerout", { bubbles: true, relatedTarget: document.body }));
  return { covered: document.querySelectorAll(".cycle-map-tile[data-covered]").length };
})()`;

describe.skipIf(!SHOULD_RUN)("AT0900: a running tile wears its session's dot as its callsign's badge", () => {
  test(
    "thirteen and seven steps alike: the tile keeps the map's width, draws no track, and wears its session's dot on its stadium's end",
    async () => {
      const tugbankPath = mkTempTugbank();
      seedTugbankForLaunch(tugbankPath, { sourceTreePath: CHECKOUT });
      // The Cycle page is the one that draws the map.
      seedShadePage(tugbankPath, "cycle");
      const app = await launchTugApp({
        testName: "at0900-cycle-tile-running-dot",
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

        // The session works entry 1's arc, so its shade shows this cycle.
        bindArc(projectDir(), LONG, SID, { binaryRoot: CHECKOUT, env: scratch?.cli.env });
        const card = app.body("A");
        await card.waitForCondition<boolean>(
          `(document.querySelector(${JSON.stringify(`${BODY} [data-slot="cycle-surface-name"]`)})?.textContent ?? "").includes(${JSON.stringify(CYCLE_NAME)})`,
          { timeoutMs: 30000 },
        );
        await app.dispatchControlAction("toggle-arc-shade");

        // Both tiles running, each wearing its dot.
        await card
          .waitForCondition<boolean>(
            `[1, 2].every((n) => document.querySelector(${JSON.stringify(TILES)} + '[aria-label^="' + n + ', "][data-state="running"] ' + ${JSON.stringify(DOT)}) !== null)`,
            { timeoutMs: 30000 },
          )
          .catch(() => undefined);
        const long = await card.evalJS<TileReading | null>(readTile(1));
        const short = await card.evalJS<TileReading | null>(readTile(2));
        note(`thirteen steps: ${JSON.stringify(long)}`);
        note(`seven steps: ${JSON.stringify(short)}`);

        expect(long, "entry 1's tile is on the map").not.toBeNull();
        expect(short, "entry 2's tile is on the map").not.toBeNull();

        for (const [reading, steps, pulses] of [
          [long!, 13, false],
          [short!, 7, true],
        ] as const) {
          expect(reading.state, `${steps} steps: the entry is running`).toBe("running");
          expect(reading.width, `${steps} steps: the tile keeps the map's width`).toBeLessThanOrEqual(TILE_WIDTH_PX + 0.5);
          expect(reading.tracks, `${steps} steps: the tile draws no track`).toBe(0);
          expect(reading.dots, `${steps} steps: its badge is one session dot`).toBe(1);
          expect(reading.animations > 0, `${steps} steps: the dot pulses only when no idle session is known`).toBe(pulses);
          expect(reading.upperRight, `${steps} steps: the dot stands at the circle's upper right`).toBe(true);
          expect(reading.offCorner, `${steps} steps: standing just off the circle's ring`).toBe(true);
        }

        // Hovered, the tile's copy stands over its stadium and names its arc,
        // drawn by the overlay page above every card. Its place in the window
        // is the body's view's place plus the stadium's place in the body, to
        // the pixel.
        const ui = await overlayReady(app);
        const hovered = await card.evalJS<CopyReading | null>(hoverTile(1));
        note(`hovered: ${JSON.stringify(hovered)}`);
        expect(hovered, "entry 1's tile has a copy").not.toBeNull();
        await ui
          .waitForCondition<boolean>(`(${readFloat}).count === 1`, { timeoutMs: 5000 })
          .catch(() => undefined);
        const float = await ui.evalJS<FloatReading>(readFloat);
        const frame = (await app.bodies()).find((b) => b.cardId === "A" && b.state === "ready")?.frame ?? null;
        note(`overlay copy: ${JSON.stringify({ float, frame })}`);
        expect(float.count, "the overlay draws the one copy").toBe(1);
        expect(float.shown, "the copy shows").toBe(true);
        expect(float.text, "the copy names the tile's arc").toContain(LONG);
        expect(frame, "the host holds the card's page").not.toBeNull();
        expect(hovered!.number, "the tile shows its number").not.toBeNull();
        const at = { left: frame!.x + hovered!.number!.left, top: frame!.y + hovered!.number!.top };
        expect(Math.abs(float.number.left - at.left), "the copy's number stands where the tile's does").toBeLessThanOrEqual(1);
        expect(Math.abs(float.number.top - at.top), "on the same line").toBeLessThanOrEqual(1);
        expect(Math.abs(float.copy.top - (frame!.y + hovered!.stadium.top)), "on the stadium's line").toBeLessThanOrEqual(1);
        expect(float.copy.left, "the copy grows left of the stadium, to hold the cycle's emblem").toBeLessThan(frame!.x + hovered!.stadium.left - 1);
        expect(float.copy.right, "and right of it, to hold the arc").toBeGreaterThan(frame!.x + hovered!.stadium.right + 1);
        expect(
          Math.abs(float.copy.bottom - float.copy.top - (hovered!.stadium.bottom - hovered!.stadium.top)),
          "as tall as the stadium",
        ).toBeLessThanOrEqual(1);
        expect(
          float.copy.right - float.copy.left,
          "and runs past the stadium's end, to hold the arc",
        ).toBeGreaterThan(hovered!.stadium.right - hovered!.stadium.left);
        expect(hovered!.covered && hovered!.tileHidden, "the tile under it stands its callsign down").toBe(true);
        expect(
          hovered!.hitW,
          "the tile's hit area stays its own bounds: no area as wide as the copy",
        ).toBe(0);

        const left = await card.evalJS<{ covered: number }>(leaveTile(1));
        note(`left: ${JSON.stringify(left)}`);
        expect(left, "leaving the tile uncovers it").toEqual({ covered: 0 });
        await ui
          .waitForCondition<boolean>(`(${readFloat}).count === 0`, { timeoutMs: 5000 })
          .catch(() => undefined);
        expect((await ui.evalJS<FloatReading>(readFloat)).count, "and the overlay takes its copy down").toBe(0);

        // A press puts the copy away, and a pointer the browser finds on the
        // tile again, as it does when a card scrolls or resizes under a still
        // one, does not bring it back. Leaving the tile does.
        expect((await card.evalJS<CopyReading | null>(hoverTile(1)))?.covered, "hovered again, it is covered").toBe(true);
        await card.evalJS(`(() => {
          document.querySelector(${JSON.stringify(tile(1))}).dispatchEvent(new PointerEvent("pointerdown", { bubbles: true }));
          return true;
        })()`);
        expect((await card.evalJS<CopyReading | null>(hoverTile(1)))?.covered, "pressed, it stays uncovered under the pointer").toBe(false);
        await ui
          .waitForCondition<boolean>(`(${readFloat}).count === 0`, { timeoutMs: 5000 })
          .catch(() => undefined);
        expect((await ui.evalJS<FloatReading>(readFloat)).count, "and the overlay draws no copy").toBe(0);
        await card.evalJS(`(() => {
          document.querySelector(${JSON.stringify(tile(1))}).closest('[data-slot="cycle-map"]')
            .dispatchEvent(new PointerEvent("pointerover", { bubbles: true, relatedTarget: null }));
          return true;
        })()`);
        expect((await card.evalJS<CopyReading | null>(hoverTile(1)))?.covered, "left and hovered again, it is covered").toBe(true);
      } finally {
        await app.close();
        rmTempTugbank(tugbankPath);
      }
    },
    TEST_TIMEOUT_MS,
  );
});
