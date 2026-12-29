/**
 * at0899-cycles-arcs-card-section.test.ts — a cycle on the Cycles & Arcs
 * card is its name line and its map: the name line holds the top of the card
 * while the cycle passes under it, a tile press opens its arc directly under
 * the map, the name line's menu offers Shelve and Drop All, and the card is
 * still one vertical scroller. With the map put away the cycle is a line for
 * the arc in hand.
 *
 * Reversed 2026-12-29: from 2026-12-23 a tile press opened its arc in the map,
 * under the tile's row, beside any others open ([B05] and [B07] of
 * `briefs/cycles-sidebar-switcher-brief.md`). It opens under the map now, and
 * one arc of a cycle is open at a time while its map is shown. An arc that is
 * neither running nor open still has no line there; what a line in hand
 * guarantees (its tile's copy, its Option-press, its look) is asserted with
 * the map away ([B08]).
 *
 * The card drew a map, three views, a folded strip and a row per sketch;
 * then a ledger with no map and a chevron that showed a line for every
 * arc. The map is back, the same map the Session card's shade draws, and
 * the views, the strip and sketch rows stay gone. What each drawing
 * guaranteed is asserted on this one: a cycle is a surface and no row of
 * the list, its header names its project, a press that opens an arc
 * reveals it under what is pinned, and the card has one scroller.
 *
 * The fixture is a real cycle, written through the verbs that write one in
 * life: `tugtool sketch record` keeps a sketch, `tugtool cycle create` opens
 * the cycle, and `add-sketch` and `add-entry` give it one sketch and three
 * entries. No arc is opened, so the first entry reads ready and the two that
 * wait on it read waiting. The card draws the cycle through `CycleSurface`,
 * the mount point the Session card's cycle shade uses.
 *
 * What only the rendered card can say, and so what is asserted here:
 *
 *   - a cycle is its name line, with its name, its project and the count;
 *     and its map, with a tile per entry and a seal per sketch; with nothing
 *     running there is no line, and there is no view choice of the cycle's
 *     own, no strip and no row for a sketch;
 *   - a cycle is no row of the card's list of loose arcs;
 *   - the name line's `…` menu offers Hide Map, Shelve and Drop All…, and
 *     Drop All… raises its confirm in a row at the cycle's foot, which
 *     Cancel takes down; it opens no line;
 *   - a press on a tile opens that arc under the map, which draws nothing in
 *     itself for it: on a card too short to show it, the card scrolls, the
 *     cycle's name line stays at the top of the card, opaque, and the opened
 *     arc ends below it and in view;
 *   - the card has one vertical scroller: the card root is the only element
 *     inside it that can scroll up and down;
 *   - a second press on the tile closes the arc;
 *   - a press on another tile opens that arc in place of the first (until
 *     2026-12-29 it opened beside it; `briefs/cycles-card-accordion-brief.md`
 *     [B04], [B05], [B07]), and the menu's Close All Arcs closes it; with the
 *     map away Option-press on a line opens every line of the cycle, or on an
 *     open one closes them all, and the map brought back over several open
 *     arcs keeps one;
 *   - a line's own tile has the map's hover copy: pointed at, it is
 *     covered by its callsign with the cycle's emblem and the entry's name,
 *     its hit area kept to its own bounds (`6d4cc13c2`), and leaving uncovers it;
 *   - the name line leads with the cycle's emblem alone in a disc, and its
 *     eyebrow carries the count beside the project (the CYCLE badge it led
 *     with was removed 2026-12-19, and the tally that replaced it gave way
 *     to the disc the same day, so a long name has the room);
 *   - the menu's Hide Map puts the map away and leaves the arc in hand's
 *     line, its chevron in the cycle header's own chevron column, and Show
 *     Map brings it back;
 *   - a press on the name line closes the cycle's section to that line, map
 *     and lines put away, and a second press opens it.
 *
 * The cycle's own parts on the card are read into the `cycles-arcs-card`
 * style census once its row is opened.
 *
 * @covers tugdeck/src/components/arcs/arcs-card.tsx
 * @covers tugdeck/src/components/arcs/arcs-card.css
 * @covers tugdeck/src/components/arcs/arcs-projection.ts
 * @covers tugdeck/src/components/tugways/tug-seal.tsx
 * @covers tugdeck/src/components/tugways/tug-seal.css
 * @covers tugdeck/src/components/tugways/cycle-surface/cycle-surface.tsx
 * @covers tugdeck/src/components/tugways/cycle-surface/cycle-surface.css
 * @covers tugdeck/src/components/tugways/tug-accordion.tsx
 * @covers tugdeck/src/components/tugways/tug-accordion.css
 * @covers tugdeck/src/components/tugways/cycle-surface/cycle-rail.tsx
 * @covers tugdeck/src/components/tugways/cycle-surface/cycle-map-well.tsx
 * @covers tugdeck/src/components/tugways/cycle-surface/cycle-map-well.css
 * @covers tugdeck/src/components/tugways/cycle-surface/cycle-rail.css
 * @covers tugdeck/src/components/tugways/cycle-surface/cycle-arc-line.tsx
 * @covers tugdeck/src/components/tugways/cycle-surface/cycle-arc-line.css
 * @covers tugdeck/src/components/tugways/cycle-surface/cycle-map.tsx
 * @covers tugdeck/src/components/tugways/cycle-surface/cycle-lines.ts
 * @covers tugdeck/src/components/tugways/cycle-surface/cycle-sketch.tsx
 * @covers tugdeck/src/components/tugways/cycle-surface/cycle-sketch.css
 * @covers tugdeck/src/components/tugways/cycle-surface/cycle-entry-mark.tsx
 */

import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { mkdirSync, realpathSync, writeFileSync } from "node:fs";
import { basename, join, resolve } from "node:path";

import { launchTugApp, note } from "./_harness";
import { kindBody } from "./_harness/card-reach";
import { sessionCardShape } from "./_harness/shapes";
import { CENSUS_DEFAULT_PROPERTIES, censusRead, expectCensus } from "./_harness/style-census";
import { CYCLE_OPTIONS_MENU, chooseCycleOption, cycleOptionItem, cycleOptions, cycleOptionsButton, openCycleOptions } from "./cycle-rail-options-fixture";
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

const SID = "a7c0d1ea-0000-4000-8000-000000000899";
const CYCLE_NAME = "at0899-cycle";

const CARD = ".arcs-section";
const SURFACE = `${CARD} [data-slot="cycle-surface"]`;
// The name line is the cycle section's sticky header.
const PIN = `${SURFACE} > .tug-accordion-header`;
const OPTIONS = cycleOptionsButton(SURFACE);
const FOOT = `${SURFACE} [data-slot="cycle-rail-foot"]`;
const MAP = `${SURFACE} [data-slot="cycle-map"]`;
const SEALS = `${MAP} .cycle-map-seal`;
const TILES = `${MAP} .cycle-map-tile`;
const tileOf = (n: number): string => `${TILES}[data-key="e${n}"]`;
const ASSETS = `${SURFACE} [data-slot="cycle-surface-asset"]`;
const ENTRIES = `${ASSETS}[data-kind="entry"]`;
const entryRow = (n: number): string => `${ENTRIES}[data-asset="e${n}"]`;
const lineOf = (n: number): string => `${entryRow(n)} [data-slot="cycle-arc-line"]`;

/** This checkout — the build under test, and never the tree a cycle is cut in. */
const CHECKOUT = realpathSync(resolve(import.meta.dir, "..", ".."));
let scratch: ArcScratchRepo | null = null;
let fixtureDir = "";
const projectDir = (): string => scratch?.repo ?? "";

beforeAll(() => {
  if (!SHOULD_RUN) return;
  scratch = makeArcScratchRepo({ prefix: "at0899", checkout: CHECKOUT });
  const cli = scratch.cli;
  const run = (args: string[], stdin?: string): string =>
    tugtool(args, {
      cwd: projectDir(),
      binaryRoot: cli.binaryRoot,
      env: cli.env,
      stdin,
    }).trim();

  // Three briefs on disk, so each entry's row has a brief to name.
  mkdirSync(join(projectDir(), "briefs"), { recursive: true });
  for (const name of ["one", "two", "three"]) {
    writeFileSync(
      join(projectDir(), "briefs", `at0899-${name}.md`),
      `# at0899 brief ${name}\n\nA brief the cycle carries.\n`,
    );
  }

  // `sketch record` prints "sketch <id> v1 (minted)"; the id is its second word.
  const recorded = run(
    ["sketch", "record"],
    "Draw the cycle on the card.\n\nA pin over one row per asset.\n",
  );
  const sketchId = recorded.split(/\s+/)[1] ?? "";
  const cycleId = run(["cycle", "create", "--name", CYCLE_NAME]);
  run(["cycle", "add-sketch", cycleId, sketchId]);
  run(["cycle", "add-entry", cycleId, "--brief", "briefs/at0899-one.md", "--from", "A"]);
  run(["cycle", "add-entry", cycleId, "--brief", "briefs/at0899-two.md", "--wait", "1", "--from", "A"]);
  run(["cycle", "add-entry", cycleId, "--brief", "briefs/at0899-three.md", "--wait", "1", "--from", "A"]);

  // A second cycle, shelved: it is drawn nowhere but in the Shelved
  // disclosure at the card's foot, whose head the census reads.
  const shelvedId = run(["cycle", "create", "--name", "at0899-shelved"]);
  const second = run(["sketch", "record"], "A cycle that is shelved.\n");
  run(["cycle", "add-sketch", shelvedId, second.split(/\s+/)[1] ?? ""]);
  run(["cycle", "add-entry", shelvedId, "--brief", "briefs/at0899-one.md", "--from", "A"]);
  run(["cycle", "shelve", shelvedId]);

  fixtureDir = seedScratchSession(projectDir(), SID);
});

afterAll(() => {
  if (!SHOULD_RUN) return;
  rmArcScratchRepo(scratch);
  rmScratchSession(fixtureDir);
});

/** The census's properties less width, for a cell whose text is drawn at random. */
const UNSIZED = CENSUS_DEFAULT_PROPERTIES.filter((p) => p !== "width" && p !== "min-width" && p !== "max-width");

describe.skipIf(!SHOULD_RUN)("AT0899: a cycle is its name line and its map on the Cycles & Arcs card", () => {
  test(
    "a cycle is a name line and a map, the arc in hand's line stands with the map away, the `…` menu offers the map, Shelve and Drop All, a tile press reveals its arc under the pinned name line, a second press closes it, and the name line folds the cycle",
    async () => {
      const tugbankPath = mkTempTugbank();
      seedTugbankForLaunch(tugbankPath, { sourceTreePath: CHECKOUT });
      const app = await launchTugApp({
        testName: "at0899-cycles-arcs-card-section",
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
        // The resume stands the restore gate, whose claim on the window takes
        // the first native press anywhere: the `…` menu's, below.
        await restoreSettled(app, "A");

        await app.dispatchControlAction("toggle-arcs");
        const card = kindBody(app, "dashes");

        // ── At a glance: the name line and the map ─────────────────────────
        await card.waitForCondition<boolean>(
          `document.querySelector(${JSON.stringify(SURFACE)}) !== null`,
          { timeoutMs: 30000 },
        );
        interface Glance {
          surfaces: number;
          host: string | null;
          name: string;
          project: string;
          seals: string[];
          tiles: string[];
          count: string;
          options: number;
          entries: string[];
          states: string[];
          titles: string[];
          open: string[];
          sketchRows: number;
          maps: number;
          views: number;
          strips: number;
          foot: number;
          cells: number;
        }
        const readGlance = `(() => {
           const all = (sel) => Array.from(document.querySelectorAll(sel));
           const text = (sel) => (document.querySelector(sel)?.textContent ?? "").trim();
           return {
             surfaces: all(${JSON.stringify(SURFACE)}).length,
             host: document.querySelector(${JSON.stringify(SURFACE)})?.getAttribute("data-host") ?? null,
             name: text(${JSON.stringify(`${PIN} [data-slot="cycle-surface-name"]`)}),
             project: text(${JSON.stringify(`${PIN} [data-slot="cycle-surface-project"]`)}),
             seals: all(${JSON.stringify(SEALS)}).map((el) => (el.getAttribute("data-key") ?? "").slice(1)),
             tiles: all(${JSON.stringify(TILES)}).map((el) => (el.getAttribute("data-key") ?? "") + ":" + (el.getAttribute("data-state") ?? "")),
             count: text(${JSON.stringify(`${PIN} [data-slot="cycle-surface-landed"]`)}),
             options: all(${JSON.stringify(OPTIONS)}).length,
             entries: all(${JSON.stringify(ENTRIES)}).map((el) => el.getAttribute("data-asset") ?? ""),
             states: all(${JSON.stringify(ENTRIES)}).map((el) => el.getAttribute("data-entry-state") ?? ""),
             titles: all(${JSON.stringify(`${ENTRIES} [data-slot="cycle-arc-title"]`)}).map((el) => (el.textContent ?? "").trim()),
             open: all(${JSON.stringify(`${ENTRIES}[data-open="true"]`)}).map((el) => el.getAttribute("data-asset") ?? ""),
             sketchRows: all(${JSON.stringify(`${ASSETS}[data-kind="sketch"]`)}).length,
             // A line's tile is a map of one, standing alone; the cycle's map is not.
             maps: all(${JSON.stringify(`${CARD} .cycle-map:not([data-standalone])`)}).length,
             views: all(${JSON.stringify(`${SURFACE} [data-slot="tug-segmented-control"]`)}).length,
             strips: all(${JSON.stringify(`${SURFACE} [data-slot="cycle-surface-strip"]`)}).length,
             foot: all(${JSON.stringify(FOOT)}).length,
             cells: all(${JSON.stringify(`${CARD} .tug-list-view-cell`)}).length,
           };
         })()`;
        const glance = await card.evalJS<Glance>(readGlance);
        note(`glance: ${JSON.stringify(glance)}`);
        expect(glance.surfaces, "one cycle, one surface").toBe(1);
        expect(glance.host, "the card is the rail host").toBe("rail");
        expect(glance.name, "the name line names the cycle").toBe(CYCLE_NAME);
        expect(glance.project, "and the cycle's project").toBe(basename(projectDir()));
        expect(glance.maps, "the card draws the cycle's map").toBe(1);
        expect(glance.tiles, "a tile per entry: the first ready, the others waiting on it").toEqual([
          "e1:ready",
          "e2:waiting",
          "e3:waiting",
        ]);
        expect(glance.seals, "its one sketch is a seal on the map").toEqual(["A"]);
        expect(glance.count, "the count says how many have landed of how many there are").toBe("0/3");
        expect(glance.options, "the name line has its `…` options button").toBe(1);
        expect(glance.entries, "nothing is running, so no line stands under the map").toEqual([]);
        expect(glance.sketchRows, "a sketch has no row").toBe(0);
        expect(glance.views, "no view choice of the cycle's own").toBe(0);
        expect(glance.strips, "and no strip").toBe(0);
        expect(glance.foot, "with no confirm up there is no row at the foot").toBe(0);
        expect(glance.cells, "a cycle is no row of the list of loose arcs").toBe(0);

        // ── With the map away, the arc in hand has its line ────────────────
        await chooseCycleOption(card, SURFACE, "map");
        await card.waitForCondition<boolean>(`document.querySelectorAll(${JSON.stringify(ENTRIES)}).length === 1`, { timeoutMs: 10000 });
        const lines = await card.evalJS<Glance>(readGlance);
        expect(lines.maps, "the map is put away").toBe(0);
        expect(lines.entries, "the one line is the arc in hand: the first ready entry").toEqual(["e1"]);
        expect(lines.states, "which is ready").toEqual(["ready"]);
        expect(lines.titles, "and is headed by its brief's title").toEqual(["at0899 brief one"]);
        const lineCensus = await censusRead(card, [
          { selector: `${SURFACE} [data-slot="cycle-surface-list"]` },
          { selector: entryRow(1) },
          { selector: lineOf(1) },
          { selector: `${lineOf(1)} .cycle-arc-number` },
          { selector: `${lineOf(1)} [data-slot="cycle-arc-title"]` },
        ]);

        // ── The line's tile has the map's hover copy ────────────────────────
        // Pointed at, the line's own tile is covered by its copy, which carries
        // the cycle's emblem before the number and the entry's name after it,
        // and the tile's hit area stays its own bounds, so leaving the tile ends
        // the hover even where the copy runs on (`6d4cc13c2`). Leaving uncovers it.
        // (The card is a body page: the overlay draws the copy over every card,
        // which at0900 asserts for a tile on the map through the same code.)
        const FACE = `${lineOf(1)} [data-slot="cycle-map-tile-face"]`;
        const lineHover = await card.evalJS<{ found: boolean; covered: boolean; hitW: number; copyW: number; tileW: number; emblem: boolean; label: string }>(`(() => {
          const el = document.querySelector(${JSON.stringify(FACE)});
          const copy = document.querySelector(".cycle-map-copy[data-face-copy]");
          if (!el || !copy) return { found: false, covered: false, hitW: 0, copyW: 0, tileW: 0, emblem: false, label: "" };
          el.dispatchEvent(new PointerEvent("pointerover", { bubbles: true, relatedTarget: null }));
          return {
            found: true,
            covered: el.hasAttribute("data-covered"),
            hitW: Math.round(parseFloat(getComputedStyle(el, "::before").width) || 0),
            copyW: Math.round(copy.getBoundingClientRect().width),
            tileW: Math.round(el.getBoundingClientRect().width),
            emblem: copy.querySelector(".tug-callsign-emblem svg") !== null,
            label: (copy.textContent ?? "").trim(),
          };
        })()`);
        note(`line hover: ${JSON.stringify(lineHover)}`);
        expect(lineHover.found, "the open line draws its tile, with a copy").toBe(true);
        expect(lineHover.covered, "pointed at, the line's tile is covered by its copy").toBe(true);
        expect(lineHover.emblem, "the copy carries the cycle's emblem").toBe(true);
        expect(lineHover.label, "and names the entry after its number").toContain("at0899 brief one");
        expect(lineHover.copyW, "the copy runs past the tile").toBeGreaterThan(lineHover.tileW);
        expect(lineHover.hitW, "the tile's hit area stays its own bounds: no area as wide as the copy").toBe(0);
        const lineLeft = await card.evalJS<boolean>(`(() => {
          const el = document.querySelector(${JSON.stringify(FACE)});
          el?.dispatchEvent(new PointerEvent("pointerout", { bubbles: true, relatedTarget: document.body }));
          return el?.hasAttribute("data-covered") ?? true;
        })()`);
        expect(lineLeft, "leaving the line's tile uncovers it").toBe(false);
        await chooseCycleOption(card, SURFACE, "map");
        await card.waitForCondition<boolean>(`document.querySelectorAll(${JSON.stringify(TILES)}).length === 3`, { timeoutMs: 10000 });

        // ── The `…` menu offers the map, the moves, Shelve and Drop All ────
        await openCycleOptions(card, SURFACE);
        expect(await cycleOptions(card), "the menu offers the map, then Move Up and Move Down, then Shelve and Drop All").toEqual([
          { id: "map", label: "Hide Map" },
          { id: "whole-map", label: "Limit Map Height" },
          { id: "close-arcs", label: "Close All Arcs" },
          { id: "open-in-card", label: "Open in Card" },
          { id: "change-emblem", label: "Change Emblem…" },
          { id: "move-up", label: "Move Up" },
          { id: "move-down", label: "Move Down" },
          { id: "shelve", label: "Shelve" },
          { id: "drop-all", label: "Drop All…" },
        ]);
        await card.nativeClickAtElement(cycleOptionItem("drop-all"));
        await card.waitForCondition<boolean>(
          `document.querySelectorAll(${JSON.stringify(FOOT)}).length === 1`,
          { timeoutMs: 10000 },
        );
        const opened = await card.evalJS<Glance>(readGlance);
        note(`opened: ${JSON.stringify(opened)}`);
        expect(opened.foot, "Drop All… raises its confirm in a row at the cycle's foot").toBe(1);
        expect(opened.entries, "and still no line").toEqual([]);
        expect(opened.sketchRows, "and still no row for a sketch").toBe(0);

        // ── The cycle's parts on the card, in the style census ─────────────
        expectCensus(
          "cycles-arcs-card",
          { ...lineCensus, ...(await censusRead(card, [
            { selector: SURFACE },
            { selector: PIN },
            { selector: `${PIN} [data-slot="cycle-surface-header"]` },
            { selector: `${PIN} [data-slot="cycle-rail-emblem"]` },
            { selector: `${PIN} [data-slot="cycle-surface-landed"]` },
            // The project is the scratch directory's random name, so its width
            // and the name's beside it move with the letters drawn: read the
            // two cells for their look, not their width.
            { selector: `${PIN} [data-slot="cycle-surface-name"]`, properties: UNSIZED },
            { selector: `${PIN} [data-slot="cycle-surface-project"]`, properties: UNSIZED },
            { selector: `${SEALS} .tug-seal` },
            { selector: tileOf(1) },
            { selector: `${SURFACE} [data-slot="cycle-map-well"]` },
            // The `…` button is a TugIconButton, read here only for where it
            // stands: its look a moment after its menu closes is passing.
            // The Drop All confirm's row at the cycle's foot.
            { selector: FOOT },
            { selector: `${SURFACE} [data-slot="cycle-surface-drop-all"]` },
            // The Shelved disclosure's head, folded, at the card's foot.
            { selector: `${CARD} [data-slot="arcs-shelved"]` },
            { selector: `${CARD} [data-slot="arcs-shelved-head"]` },
          ])) },
        );

        // ── A press on a tile reveals its arc, under the pinned name line ──
        // Cancel takes the confirm down first, with nothing dropped.
        await card.nativeClickAtElement(`${SURFACE} [data-slot="cycle-surface-drop-all"] button:last-child`);
        await card.waitForCondition<boolean>(
          `document.querySelectorAll(${JSON.stringify(FOOT)}).length === 0`,
          { timeoutMs: 10000 },
        );
        // The card is far shorter than its rail here, so it is held to the
        // height of a short sidebar: the opened arc starts out of view.
        await card.evalJS<boolean>(
          `(() => {
             const root = document.querySelector(${JSON.stringify(CARD)});
             const pin = document.querySelector(${JSON.stringify(PIN)});
             if (!root || !pin) return false;
             root.style.blockSize = (pin.offsetHeight + 60) + "px";
             root.style.flex = "none";
             return true;
           })()`,
        );
        await card.click(tileOf(3));
        const under = `(() => {
          const pin = document.querySelector(${JSON.stringify(PIN)});
          const row = document.querySelector(${JSON.stringify(entryRow(3))});
          const tile = document.querySelector(${JSON.stringify(tileOf(3))});
          const root = document.querySelector(${JSON.stringify(CARD)});
          if (!pin || !row || !tile || !root) return null;
          const rootBox = root.getBoundingClientRect();
          const rowBox = row.getBoundingClientRect();
          const pinBox = pin.getBoundingClientRect();
          return {
            open: row.getAttribute("data-open") === "true",
            chosen: tile.getAttribute("data-chosen") === "true",
            // The arc's top against the pin's foot, and its foot against the card's.
            gap: Math.round(rowBox.top - pinBox.bottom),

            under: rowBox.top >= document.querySelector(${JSON.stringify(MAP)}).getBoundingClientRect().bottom - 1,
            split: document.querySelectorAll(${JSON.stringify(`${MAP} [data-slot="cycle-map-under"]`)}).length,
            expanded: tile.getAttribute("aria-expanded"),
            over: Math.round(rowBox.bottom - rootBox.bottom),
            pinTop: Math.round(pinBox.top - rootBox.top),
            scrollTop: Math.round(root.scrollTop),
            // What the scroll had to work with, for a failure to read.
            rootClient: root.clientHeight,
            rootScroll: root.scrollHeight,
            rowHeight: Math.round(rowBox.height),
            pinPosition: getComputedStyle(pin).position,
            // The pin's ground: lines pass under it, so it must be opaque.
            pinAlpha: (() => {
              const m = getComputedStyle(pin).backgroundColor.match(/\\/\\s*([\\d.]+)\\s*\\)$|rgba\\([^)]*,\\s*([\\d.]+)\\)$/);
              return m === null ? 1 : Number(m[1] ?? m[2]);
            })(),
          };
        })()`;
        // A wait that runs out is reported by the reading below, which says
        // which part of the press did not land.
        await card
          .waitForCondition<boolean>(
            `(() => { const r = ${under}; return r !== null && r.open && r.scrollTop > 0 && r.gap >= -1 && (r.over <= 1 || Math.abs(r.gap) <= 1); })()`,
            { timeoutMs: 5000 },
          )
          .catch(() => undefined);
        const pressed = await card.evalJS<{
          open: boolean;
          chosen: boolean;
          gap: number;
          under: boolean;
          split: number;
          expanded: string | null;
          over: number;
          pinTop: number;
          scrollTop: number;
          pinPosition: string;
          pinAlpha: number;
        }>(under);
        note(`pressed: ${JSON.stringify(pressed)}`);
        expect(pressed.open, "the pressed arc is open").toBe(true);
        expect(pressed.chosen, "the pressed tile is the chosen one").toBe(true);
        expect(pressed.expanded, "and says it is expanded").toBe("true");
        expect(pressed.under, "and the arc stands under the map").toBe(true);
        expect(pressed.split, "which opens nothing in itself").toBe(0);
        expect(pressed.scrollTop, "the card scrolled to bring the arc into view").toBeGreaterThan(0);
        expect(pressed.pinPosition, "the cycle's name line is pinned").toBe("sticky");
        expect(Math.abs(pressed.pinTop), "the pin holds the top of the card").toBeLessThanOrEqual(1);
        expect(pressed.gap, "the arc's top is not under the pin").toBeGreaterThanOrEqual(-1);
        expect(
          pressed.over <= 1 || Math.abs(pressed.gap) <= 1,
          "the arc ends in view, or starts at the pin's foot when it is taller than the room",
        ).toBe(true);
        expect(pressed.pinAlpha, "the pin is opaque, so the lines under it never show through").toBe(1);
        expect((await card.evalJS<Glance>(readGlance)).open, "only the pressed arc is open").toEqual(["e3"]);

        // ── One vertical scroller ──────────────────────────────────────────
        // Read while the card has something to scroll, so the root counts.
        const scrollers = await card.evalJS<string[]>(
          `(() => {
             const root = document.querySelector(${JSON.stringify(CARD)});
             const inside = [root, ...Array.from(root.querySelectorAll("*"))];
             return inside
               .filter((el) => {
                 const y = getComputedStyle(el).overflowY;
                 return (y === "auto" || y === "scroll") && el.scrollHeight > el.clientHeight + 1;
               })
               .map((el) => el === root ? "root" : (el.getAttribute("data-slot") ?? el.className));
           })()`,
        );
        note(`vertical scrollers: ${JSON.stringify(scrollers)}`);
        expect(scrollers, "the card root is the only vertical scroller").toEqual(["root"]);

        // ── A second press closes the arc ──────────────────────────────────
        await card.click(tileOf(3));
        await card.waitForCondition<boolean>(
          `document.querySelectorAll(${JSON.stringify(ENTRIES)}).length === 0`,
          { timeoutMs: 10000 },
        );
        const folded = await card.evalJS<Glance>(readGlance);
        note(`closed again: ${JSON.stringify(folded)}`);
        expect(folded.entries, "the closed arc's line is gone").toEqual([]);
        expect(folded.open, "nothing is open").toEqual([]);
        expect(folded.project, "the cycle still names its project").toBe(basename(projectDir()));
        expect(folded.foot, "and no row stands at its foot").toBe(0);

        // ── A press on another tile takes the open arc's place; Close All Arcs closes it
        const openOf = `Array.from(document.querySelectorAll(${JSON.stringify(`${ENTRIES}[data-open="true"]`)})).map((el) => el.getAttribute("data-asset")).join(",")`;
        await card.click(tileOf(2));
        await card.waitForCondition<boolean>(`${openOf} === "e2"`, { timeoutMs: 10000 });
        await card.click(tileOf(3));
        await card.waitForCondition<boolean>(`${openOf} === "e3"`, { timeoutMs: 10000 });
        const swapped = await card.evalJS<Glance>(readGlance);
        note(`opened in place: ${JSON.stringify(swapped)}`);
        expect(swapped.entries, "the arc pressed is the one line under the map").toEqual(["e3"]);
        expect(swapped.open, "and the one open").toEqual(["e3"]);
        await chooseCycleOption(card, SURFACE, "close-arcs");
        await card.waitForCondition<boolean>(`${openOf} === ""`, { timeoutMs: 10000 });
        const none = await card.evalJS<Glance>(readGlance);
        expect(none.entries, "Close All Arcs closes it").toEqual([]);
        expect(none.open, "nothing is open").toEqual([]);

        // ── Option-press does every line of the cycle at once ──────────────
        // The accelerator for the menu rows: on a closed line it opens every
        // line of the cycle, and on an open one it closes them all. An arc
        // opened from the map keeps its line once the map is away.
        const optionPress = (n: number): string =>
          `document.querySelector(${JSON.stringify(lineOf(n))}).dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true, altKey: true }))`;
        await card.click(tileOf(2));
        await card.waitForCondition<boolean>(`${openOf} === "e2"`, { timeoutMs: 10000 });
        await chooseCycleOption(card, SURFACE, "map");
        await card.waitForCondition<boolean>(`document.querySelectorAll(${JSON.stringify(ENTRIES)}).length === 2 && ${openOf} === "e2"`, { timeoutMs: 10000 });
        await card.evalJS<boolean>(optionPress(1));
        await card.waitForCondition<boolean>(`${openOf} === "e1,e2"`, { timeoutMs: 10000 });
        // The map brought back over two open arcs keeps the one opened last.
        await chooseCycleOption(card, SURFACE, "map");
        await card.waitForCondition<boolean>(`document.querySelectorAll(${JSON.stringify(TILES)}).length === 3 && document.querySelectorAll(${JSON.stringify(`${ENTRIES}[data-open="true"]`)}).length === 1`, { timeoutMs: 10000 });
        await chooseCycleOption(card, SURFACE, "map");
        await card.waitForCondition<boolean>(`document.querySelector(${JSON.stringify(lineOf(1))}) !== null && document.querySelectorAll(${JSON.stringify(TILES)}).length === 0`, { timeoutMs: 10000 });
        note(`after the map came and went: ${await card.evalJS<string>(openOf)}`);
        if ((await card.evalJS<string>(openOf)) !== "e1") {
          await card.evalJS<boolean>(optionPress(1));
          await card.waitForCondition<boolean>(`${openOf} === "e1,e2"`, { timeoutMs: 10000 });
        }
        await card.evalJS<boolean>(optionPress(1));
        await card.waitForCondition<boolean>(`${openOf} === ""`, { timeoutMs: 10000 });
        const swept = await card.evalJS<Glance>(readGlance);
        expect(swept.entries, "Option-press on an open line closes every line, back to the arc in hand").toEqual(["e1"]);

        // ── The disc and the count, the map toggle, and the fold ───────────
        const parts = `({ map: document.querySelectorAll(${JSON.stringify(MAP)}).length, lines: document.querySelectorAll(${JSON.stringify(ENTRIES)}).length })`;
        const lead = await card.evalJS<{ disc: boolean; count: string | null }>(
          `({ disc: document.querySelector(${JSON.stringify(`${PIN} [data-slot="cycle-rail-emblem"] svg`)}) !== null,
              count: document.querySelector(${JSON.stringify(`${PIN} [data-slot="cycle-surface-header"] [data-slot="cycle-surface-landed"]`)})?.textContent?.trim() ?? null })`,
        );
        expect(lead, "the name line leads with the emblem's disc, and its eyebrow holds the count").toEqual({ disc: true, count: "0/3" });
        const away = await card.evalJS<{ map: number; lines: number }>(parts);
        expect(away, "the map is still away and the arc in hand keeps its line").toEqual({ map: 0, lines: 1 });
        // A line's chevron stands in the column of the cycle header's own.
        const chevronColumn = await card.evalJS<{ header: number; line: number } | null>(
          `(() => {
            const edge = (at) => document.querySelector(at + ' > [data-slot="tug-accordion-end-chevron"] svg')?.getBoundingClientRect().right;
            const header = edge(${JSON.stringify(PIN)});
            const line = edge(${JSON.stringify(`${SURFACE} [data-slot="cycle-surface-list"] .tug-accordion-header`)});
            return header === undefined || line === undefined ? null : { header, line };
          })()`,
        );
        note(`end chevrons: ${JSON.stringify(chevronColumn)}`);
        expect(chevronColumn, "the header and the line each draw an end chevron").not.toBeNull();
        expect(Math.abs(chevronColumn!.header - chevronColumn!.line), "the two chevrons share a trailing edge").toBeLessThanOrEqual(0.5);
        await openCycleOptions(card, SURFACE);
        expect((await cycleOptions(card))[0], "with the map away the menu offers it back").toEqual({ id: "map", label: "Show Map" });
        await card.nativeClickAtElement(cycleOptionItem("map"));
        await card.waitForCondition<boolean>(`${parts}.map === 1`, { timeoutMs: 10000 });

        // ── A map that shows whole offers no toggle; one past its cap does ──
        // Reversed 2026-12-20: a cycle's map stood at its own cap until Show
        // Whole Map lifted it. The whole map is the default now: a cycle with
        // no height set shows all of itself, and Limit Map Height sets the cap.
        const WELL = `${SURFACE} [data-slot="cycle-map-well"]`;
        type MapCap = { height: string | null; cap: string; grip: number } | null;
        const capOf = `(() => { const w = document.querySelector(${JSON.stringify(WELL)}); const m = w?.querySelector('[data-slot="cycle-map"]'); return w && m ? { height: w.dataset.height ?? null, cap: getComputedStyle(m).maxBlockSize, grip: w.querySelectorAll('[data-slot="cycle-map-well-grip"]').length } : null; })()`;
        expect(await card.evalJS<MapCap>(capOf), "the map stands whole, with a grip under it").toEqual({ height: "whole", cap: "none", grip: 1 });
        // Three tiles are one line of marks: the whole map already shows, so
        // the toggle, the grip's drag and the menu item have nothing to do.
        const WHOLE_BUTTON = `${WELL} [data-slot="cycle-map-well-whole"]`;
        const roomOf = `(() => { const b = document.querySelector(${JSON.stringify(WHOLE_BUTTON)}); const g = document.querySelector(${JSON.stringify(`${WELL} [data-slot="cycle-map-well-grip"]`)}); return b && g ? { button: b.disabled, grip: g.hasAttribute("data-inert") } : null; })()`;
        await card.waitForCondition<boolean>(`${roomOf}?.button === true`, { timeoutMs: 10000 });
        note(`map heights: ${JSON.stringify(await card.evalJS<unknown>(`(() => { const m = document.querySelector(${JSON.stringify(`${WELL} [data-slot="cycle-map"]`)}); return m ? { whole: m.scrollHeight, box: m.offsetHeight, planes: Array.from(m.querySelectorAll(".cycle-map-plane")).map((p) => p.offsetHeight) } : null; })()`))}`);
        expect(await card.evalJS<unknown>(roomOf), "a map shown whole disables the toggle and the grip").toEqual({ button: true, grip: true });
        await openCycleOptions(card, SURFACE);
        expect(
          await card.evalJS<boolean>(`document.querySelector(${JSON.stringify(cycleOptionItem("whole-map"))})?.hasAttribute("data-disabled") ?? false`),
          "and the menu's Limit Map Height is disabled",
        ).toBe(true);
        await app.nativeKey("Escape");
        await card.waitForCondition<boolean>(`document.querySelector(${JSON.stringify(CYCLE_OPTIONS_MENU)}) === null`, { timeoutMs: 5000 });
        // A map taller than its cap: the plane is stood taller than the cap,
        // so the cap would cut the map and the toggle has room again.
        await card.evalJS<void>(`(() => { const s = document.createElement("style"); s.id = "at0899-tall-map"; s.textContent = ${JSON.stringify(`${WELL} .cycle-map-plane { min-block-size: 400px; }`)}; document.head.append(s); })()`);
        await card.waitForCondition<boolean>(`${roomOf}?.button === false`, { timeoutMs: 10000 });
        expect(await card.evalJS<unknown>(roomOf), "a map past its cap enables the toggle and the grip").toEqual({ button: false, grip: false });

        // ── Limit Map Height sets the map's cap; Show Whole Map lifts it ───
        await chooseCycleOption(card, SURFACE, "whole-map");
        await card.waitForCondition<boolean>(`${capOf}?.height === null`, { timeoutMs: 10000 });
        expect(await card.evalJS<MapCap>(capOf), "Limit Map Height sets the map's own cap").toEqual({ height: null, cap: "320px", grip: 1 });
        // An arc opens under the map, so the cap is what it was (until
        // 2026-12-29 the arc opened in the map and added its own height). A
        // tile is a stop, since an arc that is not running has no line.
        expect(await card.evalJS<boolean>(`document.querySelector(${JSON.stringify(tileOf(2))}).hasAttribute("data-tug-focusable")`), "a tile is a stop in the card's walk").toBe(true);
        await card.click(tileOf(2));
        await card.waitForCondition<boolean>(`${openOf} === "e2"`, { timeoutMs: 5000 });
        expect(await card.evalJS<MapCap>(capOf), "an open arc leaves the map's cap alone").toEqual({ height: null, cap: "320px", grip: 1 });
        await card.click(tileOf(2));
        await card.waitForCondition<boolean>(`${capOf}?.cap === "320px" && ${openOf} === ""`, { timeoutMs: 5000 });
        await openCycleOptions(card, SURFACE);
        expect((await cycleOptions(card))[1], "and the menu offers the whole map back").toEqual({ id: "whole-map", label: "Show Whole Map" });
        await card.nativeClickAtElement(cycleOptionItem("whole-map"));
        await card.waitForCondition<boolean>(`${capOf}?.height === "whole"`, { timeoutMs: 10000 });
        expect(await card.evalJS<MapCap>(capOf), "Show Whole Map lifts the cap").toEqual({ height: "whole", cap: "none", grip: 1 });
        await card.evalJS<void>(`document.getElementById("at0899-tall-map")?.remove()`);

        const NAME_LINE = `${PIN} [data-slot="cycle-surface-project"]`;
        await card.click(NAME_LINE);
        await card.waitForCondition<boolean>(`${parts}.map === 0 && ${parts}.lines === 0`, { timeoutMs: 10000 });
        expect(
          await card.evalJS<number>(`document.querySelectorAll(${JSON.stringify(PIN)}).length`),
          "a folded cycle keeps its name line",
        ).toBe(1);
        await card.click(NAME_LINE);
        await card.waitForCondition<boolean>(`${parts}.map === 1 && ${parts}.lines === 0`, { timeoutMs: 10000 });
      } finally {
        await app.close();
        rmTempTugbank(tugbankPath);
      }
    },
    TEST_TIMEOUT_MS,
  );
});
