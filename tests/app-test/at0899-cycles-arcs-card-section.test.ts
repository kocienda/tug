/**
 * at0899-cycles-arcs-card-section.test.ts — a cycle on the Cycles & Arcs
 * card is a ledger: its own line over a line for the arc in hand, the count
 * and chevron showing a line for every arc, the cycle's line holding the top
 * of the card while its lines pass under, and the card still one vertical
 * scroller.
 *
 * The card drew a map, three views, a folded strip and a row per sketch.
 * Those parts are removed, and their assertions with them: the views and
 * their one-line strip, the map on the card, the fold strip, and sketch
 * rows. What is kept is asserted in its new place: a cycle is a surface and
 * no row of the list, its header names its project, a press that opens an
 * arc reveals it under what is pinned, and the card has one scroller.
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
 *   - at a glance a cycle is two lines: its own, with its name, its project,
 *     a seal per sketch and the count, and the one arc in hand; there is no
 *     map, no view choice of the cycle's own, no strip and no row for a
 *     sketch;
 *   - the card has one view choice above its cycles, All, Pending and
 *     Active, showing Active; Pending gives every entry still to land a
 *     line, and Active returns the cycle to its two lines;
 *   - a cycle is no row of the card's list of loose arcs;
 *   - the chevron shows a line for every entry in number order, and the row
 *     of Shelve and Drop All at the cycle's foot;
 *   - a press on a line opens that arc and reveals it: on a card too short
 *     to show it, the card scrolls, the cycle's own line stays at the top of
 *     the card, opaque, and the opened line ends below it and in view;
 *   - the card has one vertical scroller: the card root is the only element
 *     inside it that can scroll up and down;
 *   - a second press on the chevron returns to the two lines, and closes an
 *     arc that lost its line.
 *
 * The ledger's own parts on the card are read into the `cycles-arcs-card`
 * style census once the cycle is opened.
 *
 * @covers tugdeck/src/components/arcs/arcs-card.tsx
 * @covers tugdeck/src/components/arcs/arcs-card.css
 * @covers tugdeck/src/components/arcs/arcs-projection.ts
 * @covers tugdeck/src/components/tugways/cycle-surface/cycle-surface.tsx
 * @covers tugdeck/src/components/tugways/cycle-surface/cycle-surface.css
 * @covers tugdeck/src/components/tugways/cycle-surface/cycle-ledger.tsx
 * @covers tugdeck/src/components/tugways/cycle-surface/cycle-ledger.css
 * @covers tugdeck/src/components/tugways/cycle-surface/cycle-arc-line.tsx
 * @covers tugdeck/src/components/tugways/cycle-surface/cycle-arc-line.css
 * @covers tugdeck/src/components/tugways/cycle-surface/cycle-lines.ts
 * @covers tugdeck/src/components/tugways/cycle-surface/cycle-sketch.tsx
 * @covers tugdeck/src/components/tugways/cycle-surface/cycle-sketch.css
 * @covers tugdeck/src/components/tugways/cycle-seal.tsx
 * @covers tugdeck/src/components/tugways/cycle-entry-mark.tsx
 */

import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { mkdirSync, realpathSync, writeFileSync } from "node:fs";
import { basename, join, resolve } from "node:path";

import { launchTugApp, note } from "./_harness";
import { kindBody } from "./_harness/card-reach";
import { sessionCardShape } from "./_harness/shapes";
import { censusRead, expectCensus } from "./_harness/style-census";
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
const PIN = `${SURFACE} [data-slot="cycle-surface-pin"]`;
const CHEVRON = `${SURFACE} [data-slot="cycle-ledger-all"]`;
const SEALS = `${SURFACE} [data-slot="cycle-sketch-seal"]`;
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

describe.skipIf(!SHOULD_RUN)("AT0899: a cycle is a ledger on the Cycles & Arcs card", () => {
  test(
    "a cycle is two lines, the chevron shows every arc, a line press reveals its arc under the pinned cycle line, and a second chevron press returns to two lines",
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

        await app.dispatchControlAction("toggle-arcs");
        const card = kindBody(app, "dashes");

        // ── At a glance: two lines ─────────────────────────────────────────
        await card.waitForCondition<boolean>(
          `document.querySelector(${JSON.stringify(SURFACE)}) !== null`,
          { timeoutMs: 30000 },
        );
        interface Glance {
          surfaces: number;
          host: string | null;
          all: boolean;
          name: string;
          project: string;
          seals: string[];
          count: string;
          expanded: string | null;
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
             all: document.querySelector(${JSON.stringify(SURFACE)})?.getAttribute("data-all") === "true",
             name: text(${JSON.stringify(`${PIN} [data-slot="cycle-surface-name"]`)}),
             project: text(${JSON.stringify(`${PIN} [data-slot="cycle-surface-project"]`)}),
             seals: all(${JSON.stringify(SEALS)}).map((el) => el.getAttribute("data-letter") ?? ""),
             count: text(${JSON.stringify(`${CHEVRON} [data-slot="cycle-surface-landed"]`)}),
             expanded: document.querySelector(${JSON.stringify(CHEVRON)})?.getAttribute("aria-expanded") ?? null,
             entries: all(${JSON.stringify(ENTRIES)}).map((el) => el.getAttribute("data-asset") ?? ""),
             states: all(${JSON.stringify(ENTRIES)}).map((el) => el.getAttribute("data-state") ?? ""),
             titles: all(${JSON.stringify(`${ENTRIES} [data-slot="cycle-arc-title"]`)}).map((el) => (el.textContent ?? "").trim()),
             open: all(${JSON.stringify(`${ENTRIES}[data-open="true"]`)}).map((el) => el.getAttribute("data-asset") ?? ""),
             sketchRows: all(${JSON.stringify(`${ASSETS}[data-kind="sketch"]`)}).length,
             maps: all(${JSON.stringify(`${CARD} .tug-cycle-map`)}).length,
             views: all(${JSON.stringify(`${SURFACE} [data-slot="tug-choice-group"]`)}).length,
             strips: all(${JSON.stringify(`${SURFACE} [data-slot="cycle-surface-strip"]`)}).length,
             foot: all(${JSON.stringify(`${SURFACE} [data-slot="cycle-ledger-foot"]`)}).length,
             cells: all(${JSON.stringify(`${CARD} .tug-list-view-cell`)}).length,
           };
         })()`;
        const glance = await card.evalJS<Glance>(readGlance);
        note(`glance: ${JSON.stringify(glance)}`);
        expect(glance.surfaces, "one cycle, one surface").toBe(1);
        expect(glance.host, "the card is the rail host").toBe("rail");
        expect(glance.name, "the cycle's line names the cycle").toBe(CYCLE_NAME);
        expect(glance.project, "and the cycle's project").toBe(basename(projectDir()));
        expect(glance.seals, "its one sketch is a seal on that line").toEqual(["A"]);
        expect(glance.count, "the count says how many have landed of how many there are").toBe("0/3");
        expect(glance.expanded, "the cycle is not opened").toBe("false");
        expect(glance.entries, "line two is the arc in hand: the first ready entry").toEqual(["e1"]);
        expect(glance.states, "which is ready").toEqual(["ready"]);
        expect(glance.titles, "and is headed by its brief's title").toEqual(["at0899 brief one"]);
        expect(glance.sketchRows, "a sketch has no row").toBe(0);
        expect(glance.maps, "the card draws no map").toBe(0);
        expect(glance.views, "no view choice of the cycle's own").toBe(0);
        expect(glance.strips, "and no strip").toBe(0);
        expect(glance.foot, "a two-line cycle has no housekeeping row").toBe(0);
        expect(glance.cells, "a cycle is no row of the list of loose arcs").toBe(0);

        // ── The card's one view choice, above its cycles ───────────────────
        const VIEW = `${CARD} [data-slot="arcs-cycles-view"] [data-slot="tug-choice-group"]`;
        const viewNow = `(() => {
          const groups = Array.from(document.querySelectorAll(${JSON.stringify(VIEW)}));
          const group = groups[0];
          const surface = document.querySelector(${JSON.stringify(SURFACE)});
          return {
            groups: groups.length,
            choices: group ? Array.from(group.querySelectorAll('[role="radio"]')).map((el) => (el.textContent ?? "").trim()) : [],
            chosen: group?.querySelector('[role="radio"][aria-checked="true"]')?.getAttribute("data-choice-value") ?? null,
            above: group && surface ? group.getBoundingClientRect().bottom <= surface.getBoundingClientRect().top + 1 : false,
          };
        })()`;
        const view = await card.evalJS<{ groups: number; choices: string[]; chosen: string | null; above: boolean }>(viewNow);
        note(`view: ${JSON.stringify(view)}`);
        expect(view.groups, "the card has one view choice").toBe(1);
        expect(view.choices, "of All, Pending and Active").toEqual(["All", "Pending", "Active"]);
        expect(view.chosen, "a card that has never chosen shows Active").toBe("active");
        expect(view.above, "and it stands above the cycles").toBe(true);
        await card.click(`${VIEW} [data-choice-value="pending"]`);
        await card.waitForCondition<boolean>(
          `document.querySelectorAll(${JSON.stringify(ENTRIES)}).length === 3`,
          { timeoutMs: 10000 },
        );
        const pending = await card.evalJS<Glance>(readGlance);
        expect(pending.entries, "Pending gives every entry still to land a line").toEqual(["e1", "e2", "e3"]);
        expect(pending.foot, "and no housekeeping row: the cycle is not opened").toBe(0);
        await card.click(`${VIEW} [data-choice-value="active"]`);
        await card.waitForCondition<boolean>(
          `document.querySelectorAll(${JSON.stringify(ENTRIES)}).length === 1`,
          { timeoutMs: 10000 },
        );

        // ── The chevron shows a line for every arc ─────────────────────────
        await card.click(CHEVRON);
        await card.waitForCondition<boolean>(
          `document.querySelectorAll(${JSON.stringify(ENTRIES)}).length === 3`,
          { timeoutMs: 10000 },
        );
        const opened = await card.evalJS<Glance>(readGlance);
        note(`opened: ${JSON.stringify(opened)}`);
        expect(opened.all, "the surface says it shows every arc").toBe(true);
        expect(opened.expanded, "and so does the chevron").toBe("true");
        expect(opened.entries, "one line per entry, in number order").toEqual(["e1", "e2", "e3"]);
        expect(opened.states, "the first entry is ready and the others wait on it").toEqual([
          "ready",
          "waiting",
          "waiting",
        ]);
        expect(opened.titles, "each line is headed by its brief's title").toEqual([
          "at0899 brief one",
          "at0899 brief two",
          "at0899 brief three",
        ]);
        expect(opened.foot, "an opened cycle has its housekeeping row").toBe(1);
        expect(opened.sketchRows, "and still no row for a sketch").toBe(0);

        // ── The ledger's parts on the card, in the style census ────────────
        expectCensus(
          "cycles-arcs-card",
          await censusRead(card, [
            { selector: SURFACE },
            { selector: PIN },
            { selector: `${PIN} [data-slot="cycle-surface-header"]` },
            { selector: `${PIN} [data-slot="cycle-surface-name"]` },
            { selector: `${PIN} [data-slot="cycle-surface-project"]` },
            { selector: SEALS },
            { selector: CHEVRON },
            { selector: `${SURFACE} [data-slot="cycle-surface-list"]` },
            { selector: entryRow(1) },
            { selector: lineOf(1) },
            { selector: `${lineOf(1)} .tug-cycle-arc-number` },
            { selector: `${lineOf(1)} [data-slot="cycle-arc-title"]` },
            // The housekeeping row of a cycle with no arc running.
            { selector: `${SURFACE} [data-slot="cycle-ledger-foot"]` },
            { selector: `${SURFACE} [data-slot="cycle-surface-shelve"]` },
            { selector: `${SURFACE} [data-slot="cycle-surface-drop-all"]` },
            // The Shelved disclosure's head, folded, at the card's foot.
            { selector: `${CARD} [data-slot="arcs-shelved"]` },
            { selector: `${CARD} [data-slot="arcs-shelved-head"]` },
          ]),
        );

        // ── A press on a line reveals its arc, under the pinned cycle line ─
        // The card is far shorter than its rail here, so it is held to the
        // height of a short sidebar: the pressed line starts out of view.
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
        await card.click(lineOf(3));
        const under = `(() => {
          const pin = document.querySelector(${JSON.stringify(PIN)});
          const row = document.querySelector(${JSON.stringify(entryRow(3))});
          const root = document.querySelector(${JSON.stringify(CARD)});
          if (!pin || !row || !root) return null;
          const rootBox = root.getBoundingClientRect();
          const rowBox = row.getBoundingClientRect();
          const pinBox = pin.getBoundingClientRect();
          return {
            open: row.getAttribute("data-open") === "true",
            chosen: row.getAttribute("data-chosen") === "true",
            // The line's top against the pin's foot, and its foot against the card's.
            gap: Math.round(rowBox.top - pinBox.bottom),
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
          over: number;
          pinTop: number;
          scrollTop: number;
          pinPosition: string;
          pinAlpha: number;
        }>(under);
        note(`pressed: ${JSON.stringify(pressed)}`);
        expect(pressed.open, "the pressed arc is open").toBe(true);
        expect(pressed.chosen, "the pressed line is the chosen one").toBe(true);
        expect(pressed.scrollTop, "the card scrolled to bring the arc into view").toBeGreaterThan(0);
        expect(pressed.pinPosition, "the cycle's own line is pinned").toBe("sticky");
        expect(Math.abs(pressed.pinTop), "the pin holds the top of the card").toBeLessThanOrEqual(1);
        expect(pressed.gap, "the line's top is not under the pin").toBeGreaterThanOrEqual(-1);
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

        // ── A second press on the chevron returns to two lines ─────────────
        await card.click(CHEVRON);
        await card.waitForCondition<boolean>(
          `document.querySelectorAll(${JSON.stringify(ENTRIES)}).length === 1`,
          { timeoutMs: 10000 },
        );
        const folded = await card.evalJS<Glance>(readGlance);
        note(`two lines again: ${JSON.stringify(folded)}`);
        expect(folded.all, "the surface is back to its lines in hand").toBe(false);
        expect(folded.expanded, "and the chevron says so").toBe("false");
        expect(folded.entries, "the arc in hand is the one line").toEqual(["e1"]);
        expect(folded.open, "an arc that lost its line is closed").toEqual([]);
        expect(folded.project, "the cycle still names its project").toBe(basename(projectDir()));
        expect(folded.foot, "and its housekeeping row is gone").toBe(0);
      } finally {
        await app.close();
        rmTempTugbank(tugbankPath);
      }
    },
    TEST_TIMEOUT_MS,
  );
});
