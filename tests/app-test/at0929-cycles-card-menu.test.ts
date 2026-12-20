/**
 * at0929-cycles-card-menu.test.ts — the Cycles & Arcs card's title-bar `⋯`
 * menu: Resize to Fit, then the rows that change every cycle, then the rows
 * that open the foot sections.
 *
 * The rail is two cards on the left: the Cycles & Arcs card over Jots, with
 * the Arcs card given two thirds of the run, so two cycles at their maps and
 * arcs in hand leave blank room under the card's content. Two cycles are
 * written through `tugtool cycle` in a scratch project by a spawned session,
 * beside a third that is shelved and a fourth whose one arc has landed and
 * that is moved to Completed, so the card draws its Shelved and Completed
 * sections. Reversed, 2026-12-20: the join alone once filed the fourth under
 * Completed; a finished cycle now waits for the user's move
 * (`tuglaws/cycles.md`, *The move to Completed*), so the fixture makes it.
 *
 *   - The card's `⋯` stands in its title bar, and its first row reads Resize
 *     to Fit and is enabled: the card shares its rail.
 *   - Choosing it stands the card at the height of its content, with nothing
 *     to scroll and no blank room under it. Jots, the card below, takes the
 *     room the card gave up, and its top moves up while the Arcs card's top
 *     holds.
 *   - The answer is stored as the rail's shares, the way a sash's release
 *     stores it: the shares are no longer the seeded ones, and the rail
 *     allocates straight back to the fitted heights.
 *   - The menu reads, in order: Resize to Fit, a separator, Fold All Cycles
 *     and Hide All Maps, a separator, Show Shelved and Show Completed.
 *   - Each of those four changes the whole card at one press: every cycle
 *     folds and unfolds, every map hides and shows, each foot section opens
 *     and closes. Each row's title flips to name its next press.
 *
 * Driven by real clicks in the card's own page, where it draws its pane's
 * chrome: the menu, the dispatch to the card's card-content responder, and
 * the shell's fit are all production.
 *
 * @covers tugdeck/src/components/arcs/arcs-card.tsx
 * @covers tugdeck/src/components/chrome/card-title-bar.tsx
 * @covers tugdeck/src/lib/pane-title-bar-items-store.ts
 * @covers tugdeck/src/lib/rail-fit.ts
 * @covers tugdeck/src/body/body-card-deck.ts
 */

import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { realpathSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";

import { launchTugApp, note, type App, type BodyApp } from "./_harness";
import { kindBody } from "./_harness/card-reach";
import { mkSeededTugbank, rmTempTugbank } from "./_harness/tugbank-helpers";
import {
  commitRound,
  createArc,
  makeArcScratchRepo,
  rmArcScratchRepo,
  rmScratchSession,
  seedScratchSession,
  tugtool,
  type ArcScratchRepo,
} from "./arc-fixture";
import { restoreSettled } from "./overlay-fixture";

const SHOULD_RUN = process.env.TUGAPP_APP_TEST === "1";
const TEST_TIMEOUT_MS = 120_000;

const SID = "a7c0d1ea-0000-4000-8000-000000000929";
const SIDE = "left";
const RAIL_WIDTH = 420;
/** Geometry tolerance, in px: sub-pixel rounding, never a real disagreement. */
const EPSILON = 1;
/** How long the rail's rects must stand unchanged to count as still. */
const STILL_MS = 150;
/** The Arcs card's declared least height (`arcs-card-registration.tsx`). */
const ARCS_MIN_HEIGHT = 240;

const CARD = ".arcs-section";
const SURFACES = `${CARD} [data-slot="cycle-surface"]`;
const MORE = '.body-chrome-frame [data-testid="tug-pane-title-bar-verb-menu-button"]';
const MENU = '[data-testid="tug-pane-title-bar-verb-menu"]';
const ROW = (id: string): string => `.tug-menu-item[data-item-id="${id}"]`;
const SEPARATOR = "—";
const ARC_NAME = "at0929-landed";

/** This checkout — the build under test. */
const CHECKOUT = realpathSync(resolve(import.meta.dir, "..", ".."));

let scratch: ArcScratchRepo | null = null;
let fixtureDir = "";
const projectDir = (): string => scratch?.repo ?? "";

const run = (args: string[], stdin?: string): string =>
  tugtool(args, {
    cwd: projectDir(),
    binaryRoot: scratch?.cli.binaryRoot,
    env: { ...scratch?.cli.env, TUG_SESSION_ID: SID },
    stdin,
  }).trim();

const BRIEF = (n: number): string => `# Brief ${n}\n\nEntry ${n}.\n`;

/** A cycle with one sketch and an entry per brief, each after the first waiting on the one before. */
function makeCycle(name: string, briefs: readonly string[]): string {
  const id = run(["cycle", "create", "--name", name]);
  const recorded = run(["sketch", "record"], `# Sketch\n\n${name}: fit the card to what it shows.\n`);
  run(["cycle", "add-sketch", id, recorded.split(/\s+/)[1] ?? ""]);
  briefs.forEach((brief, i) => {
    run(["cycle", "add-entry", id, "--brief", brief, "--from", "A", ...(i > 0 ? ["--wait", String(i)] : [])]);
  });
  return id;
}

beforeAll(() => {
  if (!SHOULD_RUN) return;
  scratch = makeArcScratchRepo({
    prefix: "at0929",
    checkout: CHECKOUT,
    files: Object.fromEntries([1, 2, 3, 4, 5, 6, 7, 8].map((n) => [`briefs/b${n}.md`, BRIEF(n)])),
  });
  fixtureDir = seedScratchSession(projectDir(), SID);
  makeCycle("at0929 first", ["briefs/b1.md", "briefs/b2.md", "briefs/b3.md", "briefs/b4.md"]);
  makeCycle("at0929 second", ["briefs/b5.md", "briefs/b6.md"]);
  // A shelved cycle, for the Shelved section.
  run(["cycle", "shelve", makeCycle("at0929 shelved", ["briefs/b7.md"])]);
  // A cycle whose one arc has landed, for the Completed section.
  const arc = createArc(projectDir(), ARC_NAME, "at0929 fixture", scratch.cli);
  writeFileSync(join(arc.worktree, "at0929.txt"), "the arc's one change\n");
  commitRound(projectDir(), ARC_NAME, "at0929(round): add a file", scratch.cli);
  const landed = makeCycle("at0929 completed", ["briefs/b8.md"]);
  run(["cycle", "attach", landed, "1", ARC_NAME]);
  run(["arc", "join", ARC_NAME, "--json"]);
  // Finished is not closed: the move to Completed is the user's.
  run(["cycle", "complete", landed]);
});

afterAll(() => {
  if (!SHOULD_RUN) return;
  rmArcScratchRepo(scratch);
  rmScratchSession(fixtureDir);
});

/** A Session card on the deck and two cards on the left rail, the Arcs card over Jots at two thirds of the run. */
function deckShape() {
  const pane = (id: string, cardId: string, title: string) => ({
    id,
    position: { x: 0, y: 0 },
    size: { width: RAIL_WIDTH, height: 900 },
    cardIds: [cardId],
    activeCardId: cardId,
    title,
    acceptsFamilies: [],
  });
  return {
    cards: [
      { id: "A", componentId: "session", title: "Session", closable: true },
      { id: "D", componentId: "dashes", title: "Arcs", closable: true },
      { id: "J", componentId: "jots", title: "Jots", closable: true },
    ],
    panes: [
      {
        id: "p1",
        position: { x: 40, y: 40 },
        size: { width: 900, height: 680 },
        cardIds: ["A"],
        activeCardId: "A",
        title: "",
        acceptsFamilies: ["maker"],
      },
      pane("pArcs", "D", "Arcs"),
      pane("pJots", "J", "Jots"),
    ],
    activePaneId: "p1",
    imposition: {
      kind: "three-up",
      sidebars: { dashes: { side: SIDE }, jots: { side: SIDE } },
      rails: { [SIDE]: { order: ["dashes", "jots"], shares: { dashes: 2, jots: 1 } } },
    },
    hasFocus: true,
  };
}

interface Rect {
  top: number;
  height: number;
}
type Rail = Record<string, Rect>;

const RAIL_READ = `(function () {
  var out = {};
  document.querySelectorAll('.tug-pane[data-rail-side="${SIDE}"]').forEach(function (el) {
    var r = el.getBoundingClientRect();
    out[el.getAttribute("data-rail-member")] = { top: Math.round(r.top * 10) / 10, height: Math.round(r.height * 10) / 10 };
  });
  return out;
})()`;

const railRead = (app: App): Promise<Rail> => app.evalJS<Rail>(RAIL_READ);

const railShares = (app: App): Promise<Record<string, number>> =>
  app.evalJS<Record<string, number>>(
    `(((window.tugdeck.diag.getDeckState().imposition.rails || {})["${SIDE}"] || {}).shares || {})`,
  );

/** The shell's settle over, and the rail standing still for {@link STILL_MS}. */
async function railSettled(app: App): Promise<void> {
  await app.waitForCondition<boolean>(`document.querySelector("[data-imposer-settling]") === null`, { timeoutMs: 8_000 });
  await app.evalJS<boolean>(`(window.__railStill = null, true)`);
  await app.waitForCondition<boolean>(
    `(() => {
       const now = JSON.stringify(${RAIL_READ});
       const at = performance.now();
       const s = window.__railStill;
       if (!s || s.last !== now) {
         window.__railStill = { last: now, since: at };
         return false;
       }
       return at - s.since >= ${STILL_MS};
     })()`,
    { timeoutMs: 8_000 },
  );
}

interface CardFit {
  client: number;
  content: number;
}

/** The card's scroller against its content: its height, and where its content ends. */
const cardFit = (card: BodyApp): Promise<CardFit> =>
  card.evalJS<CardFit>(
    `(() => {
       const root = document.querySelector(${JSON.stringify(CARD)});
       const last = root.lastElementChild;
       const pad = parseFloat(getComputedStyle(root).paddingBlockEnd) || 0;
       const end = last ? last.getBoundingClientRect().bottom - root.getBoundingClientRect().top + root.scrollTop : 0;
       return { client: root.clientHeight, content: end + pad };
     })()`,
  );

/** The open `⋯` menu's rows, by id, with their labels and whether each is disabled. */
const menuRows = (card: BodyApp): Promise<Array<{ id: string; label: string; disabled: boolean }>> =>
  card.evalJS(
    `Array.from(document.querySelectorAll(${JSON.stringify(`${MENU} [data-item-id]`)})).map((el) => ({
       id: el.getAttribute("data-item-id") || "",
       label: (el.querySelector(".tug-menu-item-label") || el).textContent.trim(),
       disabled: el.hasAttribute("data-disabled") || el.getAttribute("aria-disabled") === "true",
     }))`,
  );

/** The open menu's rows and separators in order: a row by its id, a separator as {@link SEPARATOR}. */
const menuLayout = (card: BodyApp): Promise<string[]> =>
  card.evalJS(
    `Array.from(document.querySelectorAll(${JSON.stringify(`${MENU} [data-item-id], ${MENU} .tug-menu-separator`)})).map((el) =>
       el.hasAttribute("data-item-id") ? el.getAttribute("data-item-id") : ${JSON.stringify(SEPARATOR)})`,
  );

/** Wait, with the menu open, until row `id` reads `label`. */
const rowReads = (card: BodyApp, id: string, label: string): Promise<boolean> =>
  card.waitForCondition<boolean>(
    `(() => {
       const el = document.querySelector(${JSON.stringify(`${MENU} ${ROW(id)}`)});
       return el !== null && (el.querySelector(".tug-menu-item-label") || el).textContent.trim() === ${JSON.stringify(label)};
     })()`,
    { timeoutMs: 5_000 },
  );

/** Open the card's `⋯` menu, pressing again on a miss: a first native press can be spent activating the page. */
async function openMenu(card: BodyApp): Promise<void> {
  const open = `document.querySelector(${JSON.stringify(MENU)}) !== null`;
  for (let i = 1; ; i += 1) {
    await card.nativeClickAtElement(MORE);
    try {
      await card.waitForCondition<boolean>(open, { timeoutMs: 2_000 });
      return;
    } catch (err) {
      if (i >= 3) throw err;
    }
  }
}

describe.skipIf(!SHOULD_RUN)("AT0929: the Cycles & Arcs card's ⋯ menu", () => {
  test(
    "Resize to Fit stands the card at its content on a shared rail, and the card below takes the difference",
    async () => {
      const tugbankPath = mkSeededTugbank([]);
      const app = await launchTugApp({
        testName: "at0929-cycles-card-menu",
        env: { TUGBANK_PATH: tugbankPath, TUG_DATA_DIR: scratch?.dataRoot ?? "" },
      });
      try {
        await app.seedDeckState({ state: deckShape(), focusCardId: "A" });
        await app.waitForCondition<boolean>(
          `(typeof window.__tug !== "undefined") && window.__tug.assertHostRootRegistered("A")`,
          { timeoutMs: 30_000 },
        );
        await app.waitForCondition<boolean>(
          `document.querySelectorAll('.tug-pane[data-rail-side="${SIDE}"]').length === 2`,
          { timeoutMs: 15_000 },
        );
        // A spawned session is what registers the scratch repo as a
        // workspace, so its cycles reach the card.
        await app.spawnSessionResume("A", { tugSessionId: SID, projectDir: projectDir() });
        await app.awaitEngineReady("A", { timeoutMs: 30_000 });
        await restoreSettled(app, "A");
        const card = kindBody(app, "dashes");
        await card.waitForCondition<boolean>(
          `document.querySelectorAll(${JSON.stringify(SURFACES)}).length === 2`,
          { timeoutMs: 30_000 },
        );
        await railSettled(app);

        const rest = await railRead(app);
        const sharesAtRest = await railShares(app);
        const fitAtRest = await cardFit(card);
        note("at rest", JSON.stringify({ rest, shares: sharesAtRest, fit: fitAtRest }));
        expect(sharesAtRest, "the seeded shares are the hand's division").toEqual({ dashes: 2, jots: 1 });
        expect(fitAtRest.client - fitAtRest.content, "the card stands taller than its content").toBeGreaterThan(20);

        // The ⋯ stands in the card's title bar; its first row is Resize to Fit, enabled.
        await card.waitForCondition<boolean>(`document.querySelector(${JSON.stringify(MORE)}) !== null`, {
          timeoutMs: 5_000,
        });
        await openMenu(card);
        const rows = await menuRows(card);
        note("menu", JSON.stringify(rows));
        expect(rows[0], "the first row resizes the card to fit, and the card shares its rail").toEqual({
          id: "resize-to-fit",
          label: "Resize to Fit",
          disabled: false,
        });

        await card.nativeClickAtElement(ROW("resize-to-fit"));
        await app.waitForCondition<boolean>(
          `JSON.stringify((((window.tugdeck.diag.getDeckState().imposition.rails || {})["${SIDE}"] || {}).shares || {})) !== ${JSON.stringify(JSON.stringify(sharesAtRest))}`,
          { timeoutMs: 5_000 },
        );
        await railSettled(app);

        const fitted = await railRead(app);
        const fit = await cardFit(card);
        note("fitted", JSON.stringify({ fitted, shares: await railShares(app), fit }));
        expect(fitted.dashes!.height, "the Arcs card came down to its content").toBeLessThan(rest.dashes!.height - EPSILON);
        expect(Math.abs(fitted.dashes!.top - rest.dashes!.top), "its top held").toBeLessThanOrEqual(EPSILON);
        expect(fitted.jots!.height, "Jots took the room it gave up").toBeGreaterThan(rest.jots!.height + EPSILON);
        expect(
          Math.abs(fitted.dashes!.height + fitted.jots!.height - (rest.dashes!.height + rest.jots!.height)),
          "and the rail's run is what it was",
        ).toBeLessThanOrEqual(EPSILON);
        expect(fit.content - fit.client, `the card's ${fit.client} px show all ${fit.content} px of its content`).toBeLessThanOrEqual(2);
        if (Math.abs(fitted.dashes!.height - ARCS_MIN_HEIGHT) > EPSILON) {
          expect(fit.client - fit.content, `the card's ${fit.client} px leave no blank room under its ${fit.content} px`).toBeLessThanOrEqual(2);
        }

        // The menu's three groups, in order, each row titled for its next press.
        await card.waitForCondition<boolean>(
          `document.querySelector('${CARD} [data-slot="arcs-shelved"]') !== null && document.querySelector('${CARD} [data-slot="arcs-completed"]') !== null`,
          { timeoutMs: 15_000 },
        );
        await openMenu(card);
        await rowReads(card, "toggle-completed", "Show Completed");
        const layout = await menuLayout(card);
        note("menu layout", JSON.stringify({ layout, rows: await menuRows(card) }));
        expect(layout, "Resize to Fit, the cycles' rows, the sections' rows").toEqual([
          "resize-to-fit",
          SEPARATOR,
          "toggle-all-cycles-folded",
          "toggle-all-cycle-maps",
          SEPARATOR,
          "toggle-shelved",
          "toggle-completed",
        ]);
        await rowReads(card, "toggle-all-cycles-folded", "Fold All Cycles");
        await rowReads(card, "toggle-all-cycle-maps", "Hide All Maps");
        await rowReads(card, "toggle-shelved", "Show Shelved");

        // Each press changes the whole card, and its row then names the press back.
        const presses: Array<{ id: string; done: string; next: string; undone: string; back: string }> = [
          {
            id: "toggle-all-cycles-folded",
            done: `Array.from(document.querySelectorAll(${JSON.stringify(SURFACES)})).every((el) => el.hasAttribute("data-folded"))`,
            next: "Unfold All Cycles",
            undone: `Array.from(document.querySelectorAll(${JSON.stringify(SURFACES)})).every((el) => !el.hasAttribute("data-folded"))`,
            back: "Fold All Cycles",
          },
          {
            id: "toggle-all-cycle-maps",
            done: `document.querySelectorAll('${CARD} [data-slot="cycle-map-well"]').length === 0`,
            next: "Show All Maps",
            undone: `document.querySelectorAll('${CARD} [data-slot="cycle-map-well"]').length === 2`,
            back: "Hide All Maps",
          },
          {
            id: "toggle-shelved",
            done: `document.querySelectorAll('${CARD} [data-slot="arcs-shelved"][data-open] [data-slot="arcs-shelved-row"]').length === 1`,
            next: "Hide Shelved",
            undone: `document.querySelector('${CARD} [data-slot="arcs-shelved"][data-open]') === null`,
            back: "Show Shelved",
          },
          {
            id: "toggle-completed",
            done: `document.querySelectorAll('${CARD} [data-slot="arcs-completed"][data-open] [data-slot="arcs-closed-item"]').length === 1`,
            next: "Hide Completed",
            undone: `document.querySelector('${CARD} [data-slot="arcs-completed"][data-open]') === null`,
            back: "Show Completed",
          },
        ];
        for (const press of presses) {
          for (const [condition, label] of [
            [press.done, press.next],
            [press.undone, press.back],
          ] as const) {
            if (!(await card.evalJS<boolean>(`document.querySelector(${JSON.stringify(MENU)}) !== null`))) {
              await openMenu(card);
            }
            await card.nativeClickAtElement(ROW(press.id));
            await card.waitForCondition<boolean>(condition, { timeoutMs: 5_000 });
            await openMenu(card);
            await rowReads(card, press.id, label);
            note(press.id, label);
          }
        }
      } finally {
        await app.close();
        rmTempTugbank(tugbankPath);
      }
    },
    TEST_TIMEOUT_MS,
  );
});
