/**
 * at0898-cycle-shade.test.ts — the cycle shade and the CYCLE:ARC cell, for a
 * session working one arc of a cycle of several entries.
 *
 * The cycle is made through `tugtool cycle` in a scratch project: one
 * sketch, A, and three entries from it, the second and third waiting on the
 * first, and the first carried by the arc the session is bound to. What is
 * read:
 *
 *   1. The status row's fourth cell is labelled CYCLE:ARC and shows two
 *      readings: how many entries have landed of how many there are, and
 *      beside it the bound arc's own reading. Both stay inside the cell.
 *   2. A press on the cell raises the shade in its several-entry form, on
 *      its Arc page: the cycle's head as the Cycles & Arcs card draws it
 *      (its emblem in a disc, then its project and count, `0/3`, over its
 *      name) and one arc line, the session's own arc. The arc
 *      is running, so the shade rises with it
 *      open to its live ledger and, in the shade's pinned foot, its own
 *      verbs and the switch between the pages. The key view is on the
 *      header's lowering control. There is no view to choose, no row per
 *      entry, no sketch row and no footer. The line's number is the arc's
 *      lane in a disc the size of the emblem's, on the same edge, and the
 *      line's text starts where the cycle's name does.
 *      (Until 2026-12-19 the head was the cycle's atom, a pill, and the
 *      line's number the arc's tile.)
 *   3. The arc's title and its track are drawn once, on the line: the
 *      opening repeats neither. A press on the line closes it, and a second
 *      opens it.
 *   4. The switch turns to the Cycle page: the map alone, at full scale, the
 *      only drawing of the cycle, with the tile of the arc in hand selected
 *      and its first mark on the emblem disc's edge.
 *   5. A press on a tile takes that arc in hand and turns to the Arc page,
 *      where it is the line, open. Selection is one arc: a press on a second
 *      tile, Shift held or not, takes the first one's place. A press on the
 *      map's ground returns the arc in hand to the shade's rest: the
 *      session's arc, open.
 *   6. A press on the seal raises the sketch's reading, which holds its
 *      text, and turns no page. No sketch text is drawn in the shade itself.
 *   7. Every tile and the seal is a stop in the Cycle page's Tab walk: Tab
 *      reaches the seal, where Return raises its reading, and Tab reaches a
 *      tile, where Return takes its arc to the Arc page.
 *   8. No entry of this cycle is ready, so the shade holds no Start control
 *      (`at0913`).
 *   9. The page's scroller is the shade's one vertical scroller: a running
 *      arc's steps, once it is open, are laid out in full inside it, so a
 *      popup list set into it scrolls nothing of its own.
 *
 * This file asserted the three views and the shade rising in Active, a row
 * per sketch and entry, the Now and Next footer, the Back bar over a list
 * narrowed by a shift-press, and the live body's own verb footer standing in
 * equal air. Those parts are removed from the shade, and their assertions
 * with them; a shift-press is asserted to select one arc, as any press does.
 *
 * It then asserted the map and the line standing together: the map drawn
 * compact, at the scale of the shade's text, over the line; a tile press
 * putting its arc on the line in place, and a second press on that tile
 * closing it there. The shade is two pages now, the map on one at full scale
 * and the arc on the other, and those three decisions are reversed with it:
 * the map is asserted at full scale, a tile press as the turn to the Arc
 * page, and the close as the line's own press. The page switch is a choice
 * group, so "no view to choose" counts every choice group but that one.
 *
 * It asserted that the running arc's tile, beside its line, drew the arc's
 * track inside it. Reversed 2026-12-15: a tile is the map's narrow width
 * and marks a running entry with the pulsing dot on its one line, so the
 * tile beside the line draws no track and the line's own track is the one.
 *
 * It asserted that the chosen tile wore a thin ring in the muted ink, close
 * to its edge. Reversed 2026-12-18: every tile is the entry's compact
 * callsign, and a chosen one is its stadium washed in its own lane hue. The
 * guarantee held is the same: the chosen mark is quiet and never the accent.
 * So the chosen tile is asserted to wear no ring and its callsign to be the
 * selected one, washed apart from an unchosen tile's.
 *
 *
 *
 * @covers tugdeck/src/components/tugways/cards/session-cycle-shade.tsx
 * @covers tugdeck/src/components/tugways/tug-callsign.css
 * @covers tugdeck/src/components/arcs/arc-row-verbs.tsx
 * @covers tugdeck/src/components/tugways/cards/session-cycle-shade.css
 * @covers tugdeck/src/components/tugways/cards/session-cycle-shade-model.ts
 * @covers tugdeck/src/components/tugways/cards/use-session-cycle.ts
 * @covers tugdeck/src/components/tugways/cards/session-arc-shade.tsx
 * @covers tugdeck/src/components/tugways/cards/session-arc-shade-content.tsx
 * @covers tugdeck/src/components/tugways/cards/session-card-telemetry-renderers.tsx
 * @covers tugdeck/src/components/tugways/cycle-surface/cycle-map.tsx
 * @covers tugdeck/src/components/tugways/cycle-surface/cycle-mapped.tsx
 * @covers tugdeck/src/components/tugways/cycle-surface/cycle-mapped.css
 * @covers tugdeck/src/components/tugways/cycle-surface/cycle-name-atom.tsx
 * @covers tugdeck/src/components/tugways/cycle-surface/cycle-name-atom.css
 * @covers tugdeck/src/components/tugways/cycle-surface/cycle-map-well.tsx
 * @covers tugdeck/src/components/tugways/cycle-surface/cycle-map-well.css
 * @covers tugdeck/src/components/tugways/cycle-surface/cycle-arc-line.tsx
 * @covers tugdeck/src/components/tugways/cycle-surface/cycle-sketch.tsx
 * @covers tugdeck/src/components/tugways/cycle-surface/cycle-lines.ts
 * @covers tugdeck/src/lib/cycle-store.ts
 * @covers tugdeck/src/lib/lazy/load-tuggraphics.ts
 */

import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { realpathSync } from "node:fs";
import { resolve } from "node:path";

import { launchTugApp, note, type App } from "./_harness";
import { sessionCardShape } from "./_harness/shapes";
import { restoreSettled } from "./overlay-fixture";
import {
  mkTempTugbank,
  rmTempTugbank,
  seedTugbankForLaunch,
} from "./_harness/tugbank-helpers";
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
import { shadePageDrawn, shadePageSegment } from "./cycle-shade-page-fixture";

const SHOULD_RUN = process.env.TUGAPP_APP_TEST === "1";
const TEST_TIMEOUT_MS = 180_000;

const SID = "a7c0d1ea-0000-4000-8000-000000000898";
const ARC_NAME = "at0898-first";
const CYCLE_NAME = "at0898 cycle";

const CARD = '[data-card-id="A"]';
const SHADE = `${CARD} [data-slot="session-arc-shade"]`;
const BODY = `${SHADE} [data-slot="session-cycle-shade"]`;
const MAP = `${BODY} [data-slot="cycle-map"]`;
const LIST = `${BODY} [data-slot="cycle-surface-list"]`;
const LINE = `${LIST} [data-slot="cycle-arc-line"]`;
const SEAL = `${MAP} .cycle-map-seal[aria-label="Sketch A"]`;
const HERE = `${BODY} [data-slot="session-cycle-shade-here"]`;
const READING = '[data-slot="cycle-sketch-reading"]';
const CELL = `${CARD} [data-slot="status-cell"][data-priority="arc"]`;
const tile = (n: number): string => `${MAP} .cycle-map-tile[aria-label^="${n},"]`;

/** This checkout — the build under test. */
const CHECKOUT = realpathSync(resolve(import.meta.dir, "..", ".."));

let scratch: ArcScratchRepo | null = null;
let fixtureDir = "";
const projectDir = (): string => scratch?.repo ?? "";

/** Run one `tugtool cycle` verb in the scratch project. */
const cycle = (...args: string[]): string =>
  tugtool(["cycle", ...args], {
    cwd: projectDir(),
    binaryRoot: scratch?.cli.binaryRoot,
    env: scratch?.cli.env,
  }).trim();

beforeAll(() => {
  if (!SHOULD_RUN) return;
  scratch = makeArcScratchRepo({
    prefix: "at0898",
    checkout: CHECKOUT,
    files: {
      "briefs/first.md": "# First brief\n\nThe entry the session is working.\n",
      "briefs/second.md": "# Second brief\n\nWaits on the first.\n",
      "briefs/third.md": "# Third brief\n\nWaits on the first.\n",
    },
  });
  fixtureDir = seedScratchSession(projectDir(), SID);
  const arc = createArc(projectDir(), ARC_NAME, "at0898 fixture", scratch.cli);
  // Three steps, the first open, so the running entry draws its steps.
  recordStampedPlan(projectDir(), ARC_NAME, arc.worktree, { ...scratch.cli, rows: 3 });
  const id = cycle("create", "--name", CYCLE_NAME);
  // `sketch record` prints "sketch <id> v1 (minted)"; the id is its second word.
  const recorded = tugtool(["sketch", "record"], {
    cwd: projectDir(),
    binaryRoot: scratch.cli.binaryRoot,
    env: scratch.cli.env,
    stdin: "# Sketch\n\nShow the cycle the session works in.\n",
  }).trim();
  cycle("add-sketch", id, recorded.split(/\s+/)[1] ?? "");
  cycle("add-entry", id, "--brief", "briefs/first.md", "--from", "A");
  cycle("add-entry", id, "--brief", "briefs/second.md", "--wait", "1", "--from", "A");
  cycle("add-entry", id, "--brief", "briefs/third.md", "--wait", "1", "--from", "A");
  cycle("attach", id, "1", ARC_NAME);
});

afterAll(() => {
  if (!SHOULD_RUN) return;
  rmArcScratchRepo(scratch);
  rmScratchSession(fixtureDir);
});

interface ShadeReading {
  form: string | null;
  frameHead: boolean;
  frameFoot: boolean;
  name: string;
  landed: string;
  mapHeight: number;
  /** The arcs with a line under the map, by key. */
  assets: string[];
  /** Those drawn open. */
  opened: string[];
  /** The arc in hand's title, in the head beside the cycle's name. */
  title: string;
  chosenTiles: string[];
  tileNames: string[];
  /** Parts the shade no longer draws: each must count nothing. */
  gone: Record<string, number>;
  /** The buttons that are the shade's own, leaving out the opened arc's foot verbs. */
  shadeButtons: string[];
  keyViewLabel: string | null;
  hereShown: boolean;
  /** Left edges: the emblem disc, the map's first mark, the line's number, the cycle's name and the line's text. */
  edges: { name: number; mark: number; number: number; cycleText: number; lineText: number };
  /** The emblem disc's and the lane disc's sizes, in px. */
  discs: { emblem: number[]; lane: number[] };
}

const read = (app: App): Promise<ShadeReading> =>
  app.body("A").evalJS<ShadeReading>(
    `(() => {
       const shade = document.querySelector(${JSON.stringify(SHADE)});
       const body = document.querySelector(${JSON.stringify(BODY)});
       const map = document.querySelector(${JSON.stringify(MAP)});
       const list = document.querySelector(${JSON.stringify(LIST)});
       const text = (el) => (el?.textContent ?? "").replace(/\\s+/g, " ").trim();
       const round = (n) => Math.round(n * 10) / 10;
       const left = (el) => (el ? round(el.getBoundingClientRect().left) : -1);
       const size = (el) => (el ? [round(el.getBoundingClientRect().width), round(el.getBoundingClientRect().height)] : []);
       const assets = Array.from(list.querySelectorAll('[data-slot="cycle-surface-asset"]'));
       const keyView = document.querySelector("[data-key-view]");
       const marks = Array.from(map?.querySelectorAll(".cycle-map-tile, .cycle-map-seal") ?? []);
       const count = (sel) => body.querySelectorAll(sel).length;
       return {
         form: shade.getAttribute("data-form"),
         frameHead: shade.querySelector('[data-slot="session-arc-shade-head"]') !== null,
         frameFoot: shade.querySelector('[data-slot="session-arc-shade-foot"]') !== null,
         name: text(body.querySelector('[data-slot="cycle-surface-name"]')),
         landed: text(body.querySelector('[data-slot="cycle-surface-landed"]')),
         mapHeight: map ? round(map.getBoundingClientRect().height) : 0,
         assets: assets.map((el) => el.getAttribute("data-asset")),
         opened: assets.filter((el) => el.hasAttribute("data-open")).map((el) => el.getAttribute("data-asset")),
         title: text(body.querySelector('[data-slot="cycle-surface-header"] [data-slot="cycle-mapped-arc-title"]')),
         chosenTiles: Array.from(map?.querySelectorAll(".cycle-map-tile[data-chosen]") ?? []).map(
           (el) => (el.getAttribute("aria-label") ?? "").split(",")[0],
         ),
         tileNames: Array.from(map?.querySelectorAll(".cycle-map-tile") ?? []).map((el) => el.getAttribute("aria-label") ?? ""),
         gone: {
           views: Array.from(body.querySelectorAll('[data-slot="tug-segmented-control"]')).filter((el) => el.closest('[data-slot="cycle-shade-pager"]') === null).length,
           footer: count('[data-slot="cycle-surface-footer"]'),
           sketchRows: count('[data-slot="cycle-surface-asset"][data-kind="sketch"]'),
           sketchText: count('[data-slot="cycle-sketch-text"], [data-slot="cycle-surface-sketch-body"], [data-slot="session-arc-record-text"]'),
           head: count('[data-slot="session-arc-popover-head"]'),
         },
         shadeButtons: Array.from(shade.querySelectorAll("button"))
           .filter((el) => el.closest('[data-slot="cycle-arc-foot"], [data-slot="cycle-shade-foot"]') === null)
           .map((el) => (text(el) + " " + (el.getAttribute("aria-label") ?? "")).trim()),
         keyViewLabel: keyView !== null && shade.contains(keyView) ? keyView.getAttribute("aria-label") : null,
         hereShown: body.querySelector('[data-slot="session-cycle-shade-here"]') !== null,
         edges: {
           name: left(body.querySelector('[data-slot="cycle-surface-header"] [data-slot="cycle-rail-emblem"]')),
           mark: marks.length > 0 ? Math.min(...marks.map(left)) : -1,
           number: left(list.querySelector(".cycle-arc-number")),
           cycleText: left(body.querySelector('[data-slot="cycle-surface-header"] .cycle-rail-stack')),
           lineText: left(list.querySelector(".cycle-arc-head")),
         },
         discs: {
           emblem: size(body.querySelector('[data-slot="cycle-surface-header"] [data-slot="cycle-rail-emblem"]')),
           lane: size(list.querySelector('[data-slot="cycle-arc-lane"]')),
         },
       };
     })()`,
  );

/** The shade stands still: no beat pending, and the same height on two readings. */
const settled = (app: App): Promise<boolean> =>
  app.body("A").waitForCondition<boolean>(
    `(() => {
       const shade = document.querySelector(${JSON.stringify(SHADE)});
       if (!shade || document.querySelector(${JSON.stringify(`${BODY} [data-cycle-adjust-pending]`)})) return false;
       const h = shade.getBoundingClientRect().height;
       const same = window.__at0898Height === h;
       window.__at0898Height = h;
       return same;
     })()`,
    { timeoutMs: 8_000 },
  );

/** The line shows `asset`, open or closed as asked. */
const lineIs = (app: App, asset: string, open: boolean): Promise<boolean> =>
  app.body("A").waitForCondition<boolean>(
    `(() => {
       const el = document.querySelector(${JSON.stringify(`${LIST} [data-slot="cycle-surface-asset"]`)});
       return el !== null && el.getAttribute("data-asset") === ${JSON.stringify(asset)} && el.hasAttribute("data-open") === ${open};
     })()`,
    { timeoutMs: 8_000 },
  );

describe.skipIf(!SHOULD_RUN)("AT0898: the cycle shade and the CYCLE cell", () => {
  test(
    "a cycle of several entries reads on the cell and stands in the shade as a page for its map and a page for its arc",
    async () => {
      const tugbankPath = mkTempTugbank();
      seedTugbankForLaunch(tugbankPath, { sourceTreePath: CHECKOUT });
      const app = await launchTugApp({
        testName: "at0898-cycle-shade",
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
        bindArc(projectDir(), ARC_NAME, SID, {
          binaryRoot: CHECKOUT,
          env: scratch?.cli.env,
        });

        // ── The cell: CYCLE:ARC, landed of total, and the arc's reading ─
        await app.body("A").waitForCondition<boolean>(
          `(() => {
             const value = document.querySelector(${JSON.stringify(CELL)})?.querySelector('[data-slot="session-telemetry-arc-value"]');
             return (value?.querySelector('[data-slot="session-telemetry-cycle-fraction"]')?.textContent ?? "").trim() === "0/3"
               && (value?.querySelector('[data-slot="session-telemetry-arc-reading"]')?.textContent ?? "").trim() !== ""
               && (value?.getAttribute("aria-label") ?? "").includes(${JSON.stringify(`arc ${ARC_NAME}`)});
           })()`,
          { timeoutMs: 30_000 },
        );
        const cell = await app.body("A").evalJS<{
          label: string;
          cycle: string;
          arc: string;
          text: string;
          aria: string | null;
          pairRight: number;
          cellRight: number;
        }>(
          `(() => {
             const cell = document.querySelector(${JSON.stringify(CELL)});
             const value = cell.querySelector('[data-slot="session-telemetry-arc-value"]');
             const pair = value?.querySelector(".session-telemetry-cycle-arc-pair");
             return {
               label: (cell.querySelector(".session-telemetry-endcap-label")?.textContent ?? "").trim(),
               cycle: (value?.querySelector('[data-slot="session-telemetry-cycle-fraction"]')?.textContent ?? "").trim(),
               arc: (value?.querySelector('[data-slot="session-telemetry-arc-reading"]')?.textContent ?? "").trim(),
               text: (pair?.textContent ?? "").replace(/\\s+/g, " ").trim(),
               aria: value?.getAttribute("aria-label") ?? null,
               pairRight: pair?.getBoundingClientRect().right ?? Infinity,
               cellRight: cell.getBoundingClientRect().right,
             };
           })()`,
        );
        note("at0898 cell", JSON.stringify(cell));
        expect(cell.label, "the cell is labelled CYCLE:ARC").toBe("CYCLE:ARC");
        expect(cell.cycle, "its first reading is landed of total").toBe("0/3");
        expect(cell.arc, "and its second is the bound arc's own reading").not.toBe("");
        expect(cell.text, "the two are written as the label is, joined by a spaced colon").toBe(`0/3 : ${cell.arc}`);
        expect(cell.pairRight, "both readings stay inside the cell").toBeLessThanOrEqual(cell.cellRight + 0.5);
        expect(cell.aria, "its accessible label names the cycle").toContain(CYCLE_NAME);
        expect(cell.aria, "and how much has landed").toContain("0 of 3 landed");
        expect(cell.aria, "and the session's own arc").toContain(`arc ${ARC_NAME}`);

        // ── The shade, raised by the cell ─────────────────────────────────
        await app.body("A").click(CELL);
        // Raised, and at rest: the rise is a transform, and a reading taken
        // during it would place the map wherever the shade had got to.
        await app.body("A").waitForCondition<boolean>(
          `(() => {
             const shade = document.querySelector(${JSON.stringify(SHADE)});
             if (shade?.getAttribute("data-raised") !== "true") return false;
             if (document.querySelector(${JSON.stringify(LINE)}) === null) return false;
             if (document.querySelector(${JSON.stringify(HERE)}) === null) return false;
             return shade.getAnimations().length === 0 && getComputedStyle(shade).transform === "none";
           })()`,
          { timeoutMs: 10_000 },
        );
        /** Turn to `page` with the switch, and wait for it to be drawn and still. */
        const turnTo = async (page: "cycle" | "arc"): Promise<void> => {
          await app.body("A").click(shadePageSegment(BODY, page));
          await app.body("A").waitForCondition<boolean>(
            `document.querySelector(${JSON.stringify(shadePageDrawn(BODY, page))}) !== null
               && (${page === "cycle"} ? document.querySelector(${JSON.stringify(MAP)}) !== null : document.querySelector(${JSON.stringify(LINE)}) !== null)`,
            { timeoutMs: 8_000 },
          );
          await settled(app);
          // The page slides in sideways, so an edge read before the slide
          // ends is an edge in flight.
          await app.body("A").waitForCondition<boolean>(
            `(document.querySelector(${JSON.stringify(`${BODY} [data-slot="cycle-surface"] > [data-slot="cycle-surface-list"]`)})?.getAnimations().length ?? 0) === 0`,
            { timeoutMs: 4_000 },
          );
        };
        /** The page the shade draws. */
        const pageDrawn = (): Promise<string | null> =>
          app.body("A").evalJS<string | null>(
            `document.querySelector(${JSON.stringify(`${BODY} [data-slot="cycle-surface"]`)})?.getAttribute("data-page") ?? null`,
          );

        const rest = await read(app);
        note("at0898 shade at rest", JSON.stringify(rest));
        expect(rest.form, "the shade is in its several-entry form").toBe("several");
        expect(await pageDrawn(), "a card that kept no page rises on Arc").toBe("arc");
        expect(rest.name, "it names the cycle").toBe(CYCLE_NAME);
        expect(rest.landed, "its eyebrow counts what has landed of all the entries").toBe("0/3");
        expect(rest.mapHeight, "the Arc page draws no map").toBe(0);
        expect(rest.assets, "one line stands on the page: the session's own arc").toEqual(["e1"]);
        expect(rest.opened, "and, running, it rises open to its steps").toEqual(["e1"]);
        expect(rest.title, "the head names the arc in hand by its brief's title").toBe("First brief");
        expect(rest.gone, "no view, no footer, no sketch row and no sketch text").toEqual({
          views: 0,
          footer: 0,
          sketchRows: 0,
          sketchText: 0,
          head: 0,
        });
        expect(rest.hereShown, "the session's own ledger and verbs are drawn as it rises").toBe(true);
        expect(rest.frameHead, "the frame draws no header of its own").toBe(false);
        expect(rest.frameFoot, "and no Done footer").toBe(false);
        expect(rest.keyViewLabel, "the key view is on the lowering control").toBe("Lower the cycle");
        expect(
          rest.shadeButtons.filter((b) => /start/i.test(b)),
          "with no entry ready, the shade holds no Start control",
        ).toEqual([]);
        expect(Math.abs(rest.edges.number - rest.edges.name), "the line's number starts on the emblem disc's edge").toBeLessThanOrEqual(1);
        expect(rest.discs.lane, "the line's number is a disc the size of the emblem's").toEqual(rest.discs.emblem);
        expect(rest.discs.emblem, "a 28px disc").toEqual([28, 28]);
        expect(
          Math.abs(rest.edges.lineText - rest.edges.cycleText),
          "the line's text starts where the cycle's name does",
        ).toBeLessThanOrEqual(1);

        // ── The switch: both pages named, in the foot, a real target ──────
        const pager = await app.body("A").evalJS<{ labels: string[]; current: string | null; heights: number[]; inFoot: boolean }>(
          `(() => {
             const pager = document.querySelector(${JSON.stringify(`${BODY} [data-slot="cycle-shade-pager"]`)});
             const segments = Array.from(pager?.querySelectorAll("[data-segment-value]") ?? []);
             const on = segments.find((el) => el.getAttribute("aria-checked") === "true");
             return {
               labels: segments.map((el) => (el.textContent ?? "").trim()),
               current: on?.getAttribute("data-segment-value") ?? null,
               heights: segments.map((el) => Math.round(el.getBoundingClientRect().height)),
               inFoot: pager?.closest('[data-slot="cycle-shade-foot"]') != null,
             };
           })()`,
        );
        note("at0898 the page switch", JSON.stringify(pager));
        expect(pager.labels, "the switch names both pages").toEqual(["Cycle", "Arc"]);
        expect(pager.current, "and stands on the page drawn").toBe("arc");
        expect(pager.inFoot, "in the shade's foot").toBe(true);
        expect(Math.min(...pager.heights), "each page is a target of a control's height, not a dot").toBeGreaterThanOrEqual(18);

        // ── The session's arc, open as the shade rose ─────────────────────
        const own = await app.body("A").evalJS<{
          titles: number;
          lineTracks: number;
          headTracks: number;
          headWord: number;
          openTracks: number;
          head: number;
          footVerbs: number;
          popupFooters: number;
          lists: number;
          overflows: string[];
          tile: { number: string; dots: number; tiles: number; tracks: number } | null;
          lockup: { session: string; arc: string; clear: number } | null;
          brief: { below: number; left: number; stepsLeft: number } | null;
          notes: number;
        }>(
          `(() => {
             const body = document.querySelector(${JSON.stringify(BODY)});
             const list = document.querySelector(${JSON.stringify(LIST)});
             const open = list.querySelector('[data-slot="cycle-arc-open"]');
             return {
               titles: Array.from(body.querySelectorAll("*")).filter(
                 (el) => el.children.length === 0 && (el.textContent ?? "").trim() === "First brief",
               ).length,
               lineTracks: list.querySelectorAll('[data-slot="cycle-arc-line"] [data-slot="cycle-arc-head"][data-stacked] > .cycle-arc-mark [data-slot="tug-arc-track"]').length,
               headTracks: body.querySelectorAll('[data-slot="cycle-surface-header"] [data-slot="tug-arc-track"]').length,
               headWord: Math.round(list.querySelector('[data-slot="cycle-arc-head"] [data-slot="arc-lifecycle-note"]')?.getBoundingClientRect().width ?? 0),
               openTracks: open.querySelectorAll('[data-slot="tug-arc-track"]').length,
               head: body.querySelectorAll('[data-slot="session-arc-popover-head"]').length,
               footVerbs: body.querySelectorAll('[data-slot="cycle-shade-foot"] [data-slot="arc-verb-row"]').length,
               popupFooters: open.querySelectorAll(".tug-popup-list-footer").length,
               lists: body.querySelectorAll('[data-slot="tug-popup-list"]').length,
               overflows: Array.from(body.querySelectorAll(".tug-popup-list-scroller")).map((el) => getComputedStyle(el).overflowY),
               tile: (() => {
                 const lane = list.querySelector('[data-slot="cycle-arc-line"] [data-slot="cycle-arc-lane"]');
                 return lane === null ? null : {
                   number: (lane.textContent ?? "").trim(),
                   dots: lane.querySelectorAll('[data-slot="tug-progress-indicator"]').length,
                   tiles: list.querySelectorAll('[data-slot="cycle-arc-line"] [data-slot="cycle-map-tile-face"]').length,
                   tracks: lane.querySelectorAll('[data-slot="tug-arc-track"]').length,
                 };
               })(),
               lockup: (() => {
                 const lock = list.querySelector('[data-slot="cycle-arc-line"] .cycle-arc-lockup');
                 const tileBox = list.querySelector('[data-slot="cycle-arc-line"] [data-slot="cycle-arc-lane"]');
                 return lock === null ? null : {
                   session: (lock.querySelector(".session-identity-title")?.textContent ?? "").trim(),
                   arc: (lock.querySelector('[data-slot="session-identity-arc"]')?.textContent ?? "").trim(),
                   clear: tileBox === null ? -1 : Math.round(lock.getBoundingClientRect().left - tileBox.getBoundingClientRect().right),
                 };
               })(),
               brief: (() => {
                 const brief = open.querySelector('[data-slot="cycle-arc-brief"]');
                 const steps = open.querySelector('[data-slot="cycle-surface-body"], [data-slot="cycle-surface-steps"]');
                 if (brief === null || steps === null) return null;
                 const b = brief.getBoundingClientRect();
                 const s = steps.getBoundingClientRect();
                 return { below: Math.round(b.top - s.bottom), left: Math.round(b.left), stepsLeft: Math.round(s.left) };
               })(),
               notes: open.querySelectorAll(".cycle-surface-note").length,
             };
           })()`,
        );
        note("at0898 the session's arc, opened", JSON.stringify(own));
        // Reversed 2026-12-20: the session's dot stood at the head of the
        // lockup, in the steps' column of dots. It is the lane disc's badge
        // now, just off the disc's upper right as a tile's badge stands off
        // its circle on the card, and the lockup leads with the name.
        // Moved 2026-12-20: the badge stands 5px right of and 6px above the
        // disc, its middle on the ring or just outside it, clear of the number.
        const dots = await app.body("A").evalJS<{ lockup: number; badge: { dots: number; upperRight: boolean; offCorner: boolean } | null }>(
          `(() => {
             const list = document.querySelector(${JSON.stringify(LIST)});
             const lane = list.querySelector('[data-slot="cycle-arc-line"] [data-slot="cycle-arc-lane"]');
             const badge = lane?.querySelector('[data-slot="cycle-arc-lane-badge"]') ?? null;
             const dot = badge?.querySelector('[data-slot="tug-progress-indicator"]') ?? null;
             const reading = (() => {
               if (lane === null || badge === null || dot === null) return null;
               const l = lane.getBoundingClientRect();
               const d = dot.getBoundingClientRect();
               const cx = l.left + l.width / 2, cy = l.top + l.height / 2;
               const mx = d.left + d.width / 2, my = d.top + d.height / 2;
               return {
                 dots: badge.querySelectorAll('[data-slot="tug-progress-indicator"]').length,
                 upperRight: mx > cx && my < cy,
                 offCorner: Math.hypot(mx - cx, my - cy) - l.height / 2 >= 0 && Math.hypot(mx - cx, my - cy) - l.height / 2 <= 8,
               };
             })();
             return {
               lockup: list.querySelectorAll('[data-slot="cycle-arc-line"] .cycle-arc-lockup .session-identity-dot').length,
               badge: reading,
             };
           })()`,
        );
        note("at0898 the session's dot", JSON.stringify(dots));
        expect(dots.badge, "the session's dot is drawn, as the lane disc's badge").not.toBeNull();
        expect(dots.badge!.dots, "one dot").toBe(1);
        expect(dots.badge!.upperRight, "at the disc's upper right").toBe(true);
        expect(dots.badge!.offCorner, "standing just off the disc's ring").toBe(true);
        expect(dots.lockup, "and the lockup draws no dot of its own").toBe(0);
        expect(own.titles, "the arc's title is drawn once").toBe(1);
        expect(own.lineTracks, "its track is drawn on the line, a row of its own under the lockup").toBe(1);
        expect(own.headTracks, "and not in the shade's head").toBe(0);
        expect(own.headWord, "with its reading's word shown whole beside it").toBeGreaterThan(20);
        // Reversed 2026-12-19: the line's number was the arc's map tile, with
        // its running badge beside the session's own dot. It is the lane in a
        // disc now. Reversed 2026-12-20: the disc wears the session's dot as
        // its badge, the line's one dot.
        expect(own.tile, "the line's number is the arc's lane in a disc, wearing the session's dot, with no track").toEqual({
          number: "1",
          dots: 1,
          tiles: 0,
          tracks: 0,
        });
        expect(own.lockup?.arc, "after the title, the session and then its arc, as one lockup").toBe(`^${ARC_NAME}`);
        expect(own.lockup?.session, "the session named first").not.toBe("");
        expect(own.lockup?.clear ?? -1, "the lockup stands clear of the lane disc").toBeGreaterThanOrEqual(8);
        expect(own.brief, "the brief stands under the work").not.toBeNull();
        expect(own.brief!.below, "below the steps, not beside them").toBeGreaterThanOrEqual(0);
        expect(Math.abs(own.brief!.left - own.brief!.stepsLeft), "in the one column the steps stand in").toBeLessThanOrEqual(1);
        expect(own.notes, "and no note stands in the opening").toBe(0);
        expect(own.openTracks, "and not again in what the line opens").toBe(0);
        expect(own.head, "the live body draws no head of its own").toBe(0);
        expect(own.footVerbs, "the arc's own verb row stands in the shade's foot").toBe(1);
        expect(own.popupFooters, "and the live body keeps no footer of its own").toBe(0);
        expect(own.lists, "the running arc's ledger is drawn under the line").toBeGreaterThan(0);
        expect(
          own.overflows.filter((o) => o !== "visible"),
          "no popup list under the line scrolls on its own",
        ).toEqual([]);

        // ── A press on the line closes it, and a second opens it ──────────
        await app.body("A").click(LINE);
        await app.body("A").waitForCondition<boolean>(`document.querySelector(${JSON.stringify(HERE)}) === null`, {
          timeoutMs: 8_000,
        });
        expect((await read(app)).opened, "a press on the line closes it").toEqual([]);
        await settled(app);
        await app.body("A").click(LINE);
        await lineIs(app, "e1", true);
        await settled(app);

        // ── The Cycle page: the map alone, at full scale ──────────────────
        await turnTo("cycle");
        const onCycle = await read(app);
        note("at0898 the Cycle page", JSON.stringify(onCycle));
        expect(onCycle.mapHeight, "the map is drawn").toBeGreaterThan(0);
        expect(onCycle.assets, "and nothing else: no line stands on the Cycle page").toEqual([]);
        expect(onCycle.tileNames[0], "a tile's name is its number, its brief's title, then where it stands").toMatch(
          /^1, First brief · Running/,
        );
        expect(onCycle.tileNames[1]).toBe("2, Second brief · Waits on 1");
        expect(onCycle.chosenTiles, "the tile of the arc in hand shows as selected").toEqual(["1"]);
        expect(Math.abs(onCycle.edges.mark - onCycle.edges.name), "the map's first mark starts on the emblem disc's edge").toBeLessThanOrEqual(1);

        // ── The map is at full scale, whole, and its chosen mark quiet ────
        const quiet = await app.body("A").evalJS<{
          size: string | null;
          ringStyle: string;
          selected: boolean;
          otherSelected: boolean;
          washed: boolean;
          cut: string[];
        }>(
          `(() => {
             const map = document.querySelector(${JSON.stringify(MAP)});
             const list = document.querySelector(${JSON.stringify(LIST)}).getBoundingClientRect();
             const one = document.querySelector(${JSON.stringify(tile(1))});
             const two = document.querySelector(${JSON.stringify(tile(2))});
             const ring = getComputedStyle(one);
             const washOf = (el) => getComputedStyle(el.querySelector(".tug-callsign")).backgroundColor;
             const marks = Array.from(map.querySelectorAll(".cycle-map-tile, .cycle-map-seal"));
             return {
               size: map.getAttribute("data-size"),
               ringStyle: ring.outlineStyle,
               selected: one.querySelector(".tug-callsign")?.hasAttribute("data-selected") ?? false,
               otherSelected: two.querySelector(".tug-callsign")?.hasAttribute("data-selected") ?? true,
               washed: washOf(one) !== washOf(two),
               // Every mark stands wholly inside the page's box: none is cut at an edge.
               cut: marks
                 .filter((el) => {
                   const r = el.getBoundingClientRect();
                   return r.left < list.left - 0.5 || r.right > list.right + 0.5 || r.top < list.top - 0.5;
                 })
                 .map((el) => el.getAttribute("aria-label") ?? ""),
             };
           })()`,
        );
        note("at0898 the map's measures and marks", JSON.stringify(quiet));
        expect(quiet.size, "the Cycle page draws the map at full scale").toBe("full");
        expect(quiet.cut, "no mark of the map is cut off at the page's edge").toEqual([]);
        expect(quiet.ringStyle, "the chosen tile wears no ring").toBe("none");
        expect(quiet.selected, "its callsign is the selected one").toBe(true);
        expect(quiet.otherSelected, "and an unchosen tile's is not").toBe(false);
        expect(quiet.washed, "the chosen stadium is washed apart from an unchosen one").toBe(true);

        // ── A press on a tile takes that arc to the Arc page, open ────────
        await app.body("A").click(tile(3));
        await lineIs(app, "e3", true);
        await settled(app);
        const picked = await read(app);
        note("at0898 one tile pressed", JSON.stringify(picked));
        expect(await pageDrawn(), "the press turned to the Arc page").toBe("arc");
        expect(picked.assets, "its arc is the one line").toEqual(["e3"]);
        expect(picked.title).toBe("Third brief");
        // Back on the map, the pressed tile is the one selected, and the wire
        // into it, from arc 1, is lit in the text's own ink, its arrowhead
        // stopping clear of the chosen ring. The diagram pen draws the wires
        // once the lazy engine has loaded.
        await turnTo("cycle");
        expect((await read(app)).chosenTiles, "the pressed tile is selected").toEqual(["3"]);
        await app.body("A").waitForCondition<boolean>(
          `document.querySelector(${JSON.stringify(`${MAP} .cycle-map-wire[data-to="3"] .cycle-map-wire-head`)}) !== null`,
          { timeoutMs: 10_000 },
        );
        const wire = await app.body("A").evalJS<{ hot: boolean; stroke: string; ink: string; left: number; tip: number }>(
          `(() => {
             const three = document.querySelector(${JSON.stringify(tile(3))});
             const wire = document.querySelector(${JSON.stringify(`${MAP} .cycle-map-wire[data-to="3"]`)});
             const head = wire.querySelector(".cycle-map-wire-head").getAttribute("d");
             return {
               hot: wire.hasAttribute("data-hot"),
               stroke: getComputedStyle(wire.querySelector(".cycle-map-wire-line")).stroke,
               // The text's own ink, as the running tile 1 wears it; tile 3 waits, in the muted ink.
               ink: getComputedStyle(document.querySelector(${JSON.stringify(tile(1))})).color,
               left: Number.parseFloat(three.style.left),
               // The pen's head path opens at its tip: "M<x> <y> L…".
               tip: Number(head.slice(1).split(" ")[0]),
             };
           })()`,
        );
        note("at0898 the wire into the chosen tile", JSON.stringify(wire));
        expect(wire.hot, "the wire into the chosen tile is lit").toBe(true);
        expect(wire.stroke, "in the text's own ink, never the accent").toBe(wire.ink);
        expect(wire.left - wire.tip, "its arrowhead stops clear of the ring's 2 px reach").toBeGreaterThan(2);

        // ── Selection is one arc, Shift held or not ───────────────────────
        await app.body("A").evalJS<boolean>(
          `(() => {
             const el = document.querySelector(${JSON.stringify(tile(2))});
             el.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true, shiftKey: true }));
             return true;
           })()`,
        );
        await lineIs(app, "e2", true);
        await settled(app);
        const second = await read(app);
        note("at0898 a second tile, shift held", JSON.stringify(second));
        expect(second.assets, "the line is the second arc alone").toEqual(["e2"]);
        await turnTo("cycle");
        expect((await read(app)).chosenTiles, "the second tile takes the first one's place").toEqual(["2"]);

        // ── A press on the seal raises the reading and turns no page ──────
        await app.body("A").click(SEAL);
        await app.body("A").waitForCondition<boolean>(
          `document.querySelector(${JSON.stringify(`${READING} [data-slot="cycle-sketch-text"]`)}) !== null`,
          { timeoutMs: 8_000 },
        );
        const reading = await app.body("A").evalJS<{ text: string; inShade: boolean; textHeight: number; shown: number }>(
          `(() => {
             const el = document.querySelector(${JSON.stringify(READING)});
             const text = el.querySelector('[data-slot="cycle-sketch-text"]');
             const box = text.getBoundingClientRect();
             const pop = el.closest(".cycle-sketch-pop")?.getBoundingClientRect();
             return {
               text: (el.querySelector('[data-slot="cycle-sketch-text"]')?.textContent ?? "").replace(/\\s+/g, " ").trim(),
               inShade: document.querySelector(${JSON.stringify(BODY)}).contains(el),
               textHeight: Math.round(box.height),
               // How much of the text's first line the reading's own box shows.
               shown: pop === undefined ? 0 : Math.round(Math.min(pop.bottom, box.bottom) - Math.max(pop.top, box.top)),
             };
           })()`,
        );
        note("at0898 the sketch's reading", JSON.stringify(reading));
        expect(reading.text, "the reading holds the sketch's text").toContain("Show the cycle the session works in.");
        expect(reading.inShade, "and stands over the shade, not in it").toBe(false);
        expect(reading.textHeight, "the text has a height").toBeGreaterThan(10);
        expect(reading.shown, "and the reading's box shows it: it is not held to a hairline").toBeGreaterThan(10);
        expect(await pageDrawn(), "the page is as it was").toBe("cycle");
        expect((await read(app)).chosenTiles, "and so is the arc in hand").toEqual(["2"]);
        // A second press on the seal takes the reading down.
        await app.body("A").click(SEAL);
        await app.body("A").waitForCondition<boolean>(`document.querySelector(${JSON.stringify(READING)}) === null`, {
          timeoutMs: 8_000,
        });

        // ── A press on the map's ground returns the arc in hand to the rest
        await app.body("A").evalJS<boolean>(
          `(() => {
             document.querySelector(${JSON.stringify(MAP)}).dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true }));
             return true;
           })()`,
        );
        await app.body("A").waitForCondition<boolean>(
          `document.querySelector(${JSON.stringify(`${tile(1)}[data-chosen]`)}) !== null`,
          { timeoutMs: 8_000 },
        );
        expect((await read(app)).chosenTiles, "the session's arc, and its tile selected").toEqual(["1"]);
        expect(await pageDrawn(), "the ground's press turns no page").toBe("cycle");

        // ── Every tile and the seal is a keyboard stop ────────────────────
        const stops = await app.body("A").evalJS<{ marks: number; seated: number }>(
          `(() => {
             const map = document.querySelector(${JSON.stringify(MAP)});
             const marks = Array.from(map.querySelectorAll(".cycle-map-tile, .cycle-map-seal"));
             return { marks: marks.length, seated: marks.filter((el) => el.hasAttribute("data-tug-focusable")).length };
           })()`,
        );
        note("at0898 map stops", JSON.stringify(stops));
        expect(stops.marks, "three tiles and one seal").toBe(4);
        expect(stops.seated, "each is seated in the shade's walk").toBe(4);
        await settled(app);
        // Tab until the key view is the mark named: the walk is the lowering
        // control, the seal, the three tiles, the switch and the arc's
        // verbs, so sixteen presses go round it at least once.
        // Each press is read once the key view has left the stop it was on: no
        // two neighbours share a name, and a read before the move would name
        // the stop before the one Return then presses.
        const keyView = `(document.querySelector("[data-key-view]")?.getAttribute("aria-label") ?? "")`;
        const tabTo = async (label: string): Promise<string[]> => {
          const seen: string[] = [];
          for (let i = 0; i < 16; i += 1) {
            const was = await app.body("A").evalJS<string>(keyView);
            await app.nativeKey("Tab");
            await app
              .body("A")
              .waitForCondition<boolean>(`${keyView} !== ${JSON.stringify(was)}`, { timeoutMs: 4_000 });
            const now = await app.body("A").evalJS<string>(keyView);
            seen.push(now);
            if (now.startsWith(label)) break;
          }
          return seen;
        };
        const toSeal = await tabTo("Sketch A");
        note("at0898 Tab to the seal", JSON.stringify(toSeal));
        expect(toSeal[toSeal.length - 1], "Tab reaches the seal").toBe("Sketch A");
        await app.nativeKey("Return");
        await app.body("A").waitForCondition<boolean>(
          `document.querySelector(${JSON.stringify(`${READING} [data-slot="cycle-sketch-text"]`)}) !== null`,
          { timeoutMs: 8_000 },
        );
        await app.nativeKey("Escape");
        await app.body("A").waitForCondition<boolean>(`document.querySelector(${JSON.stringify(READING)}) === null`, {
          timeoutMs: 8_000,
        });
        const toTile = await tabTo("3, Third brief");
        note("at0898 Tab to tile 3", JSON.stringify(toTile));
        expect(toTile[toTile.length - 1], "Tab reaches a tile").toMatch(/^3, Third brief/);
        await app.nativeKey("Return");
        await lineIs(app, "e3", true);
        expect(await pageDrawn(), "Return on a tile takes its arc to the Arc page").toBe("arc");
        expect(
          await app.body("A").evalJS<string | null>(`document.querySelector(${JSON.stringify(SHADE)})?.getAttribute("data-raised") ?? null`),
          "Escape took the reading down and left the shade up",
        ).toBe("true");

        // ── Each rise starts at the rest, on the page the card kept ───────
        // The line holds arc 3 now. Lowered and raised again, the shade
        // rises on the Arc page with the session's arc open, as it first did.
        await app.body("A").click(CELL);
        await app.body("A").waitForCondition<boolean>(
          `(() => {
             const shade = document.querySelector(${JSON.stringify(SHADE)});
             return shade?.getAttribute("data-raised") === "false" && shade.getAnimations().length === 0;
           })()`,
          { timeoutMs: 10_000 },
        );
        await app.body("A").click(CELL);
        await app.body("A").waitForCondition<boolean>(
          `(() => {
             const shade = document.querySelector(${JSON.stringify(SHADE)});
             if (shade?.getAttribute("data-raised") !== "true") return false;
             if (document.querySelector(${JSON.stringify(HERE)}) === null) return false;
             return shade.getAnimations().length === 0 && getComputedStyle(shade).transform === "none";
           })()`,
          { timeoutMs: 10_000 },
        );
        const again = await read(app);
        note("at0898 raised again", JSON.stringify(again));
        expect(await pageDrawn(), "raised again, the shade is on the page it last showed").toBe("arc");
        expect(again.assets, "and the line is the session's arc").toEqual(["e1"]);
        expect(again.opened, "open, as at the first rise").toEqual(["e1"]);
        await turnTo("cycle");
        expect((await read(app)).chosenTiles, "with its tile selected").toEqual(["1"]);
      } finally {
        await app.close();
        rmTempTugbank(tugbankPath);
      }
    },
    TEST_TIMEOUT_MS,
  );
});

