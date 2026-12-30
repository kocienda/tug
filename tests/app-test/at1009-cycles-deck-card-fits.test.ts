/**
 * AT1009: the full-size Cycles & Arcs card never scrolls sideways, at the
 * narrowest it can be, and closing it asks first.
 *
 *   1. At its least width, 508 px, on both tiles, a cycle whose sketches each
 *      follow the one before folds into bands, with the stubs' plane under
 *      them. The card's scroller holds nothing wider than itself, and every
 *      mark, frame and plane stands within it. On the titled tile each stub
 *      says its group before its words, inside the one height every titled
 *      tile has.
 *   2. The same holds with a mark open: the one furthest to the right, and the
 *      stub furthest to the right. Each opens to the map's whole width, and the card
 *      has one scroller, no map being one.
 *   3. The X and File › Close Card both ask "Close Cycles & Arcs?". Cancel
 *      keeps the card, and Close closes it.
 *
 * @covers tugdeck/src/components/arcs/cycles-card.tsx
 * @covers tugdeck/src/components/arcs/cycles-card.css
 * @covers tugdeck/src/components/arcs/cycles-card-registration.tsx
 * @covers tugdeck/src/components/tugways/cycle-surface/cycle-map-layout.ts
 * @covers tugdeck/src/components/tugways/cycle-surface/cycle-map-opening.tsx
 * @covers tugdeck/src/components/tugways/cycle-surface/cycle-map-well.tsx
 * @covers tugdeck/src/components/tugways/cycle-surface/cycle-map.tsx
 * @covers tugdeck/src/components/tugways/cycle-surface/cycle-map.css
 */

import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { realpathSync } from "node:fs";
import { resolve } from "node:path";

import { launchTugApp, note, type BodyApp } from "./_harness";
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
import { closePopoverUp, pressCloseOfPopover, settleFor } from "./body-grounding/_bodies";
import { restoreSettled } from "./overlay-fixture";

const SHOULD_RUN = process.env.TUGAPP_APP_TEST === "1";
const TEST_TIMEOUT_MS = 120_000;

const SID = "a7c0d1ea-0000-4000-8000-000000001009";
const CHECKOUT = realpathSync(resolve(import.meta.dir, "..", ".."));
const LEAST = 508;
const SKETCHES = 5;
const PANE_CLOSE = '.body-chrome-frame [data-testid="tug-pane-close-button"]';
const POPOVER = '[data-slot="tug-confirm-popover"]';

let scratch: ArcScratchRepo | null = null;
let fixtureDir = "";

const run = (args: string[], stdin?: string): string =>
  tugtool(args, {
    cwd: scratch?.repo ?? "",
    binaryRoot: scratch?.cli.binaryRoot,
    env: scratch?.cli.env,
    stdin,
  }).trim();

beforeAll(() => {
  if (!SHOULD_RUN) return;
  const letters = "ABCDE".slice(0, SKETCHES).split("");
  scratch = makeArcScratchRepo({
    prefix: "at1009",
    checkout: CHECKOUT,
    files: Object.fromEntries(letters.map((l) => [`briefs/${l}.md`, `# Brief of ${l}\n\nWork.\n`])),
  });
  fixtureDir = seedScratchSession(scratch.repo, SID);
  const id = run(["cycle", "create", "--name", "at1009"]);
  // Each sketch follows the one before it, and has one entry, which waits on the last.
  letters.forEach((letter, i) => {
    const recorded = run(["sketch", "record"], `# Sketch\n\nThe want of ${letter}.\n`);
    run(["cycle", "add-sketch", id, recorded.split(/\s+/)[1] ?? ""]);
    const wait = i === 0 ? [] : ["--wait", String(i)];
    run(["cycle", "add-entry", id, "--brief", `briefs/${letter}.md`, ...wait, "--from", letter]);
  });
  run(["brief", "stub", "briefs/A.md", "the motion pass", "the docs pass", "the last pass", "the pass after it", "--group", "Later passes"]);
});

afterAll(() => {
  if (!SHOULD_RUN) return;
  rmArcScratchRepo(scratch);
  rmScratchSession(fixtureDir);
});

/** A Session card, whose session opens the project, and the cycles card beside it at its least width. */
function deck() {
  const base = sessionCardShape({ width: 460, height: 640 });
  return {
    ...base,
    cards: [...base.cards, { id: "B", componentId: "cycles", title: "Cycles & Arcs", closable: true }],
    panes: [
      ...base.panes,
      {
        id: "p2",
        position: { x: 740, y: 40 },
        size: { width: LEAST, height: 640 },
        cardIds: ["B"],
        activeCardId: "B",
        title: "",
        acceptsFamilies: ["standard"],
      },
    ],
  };
}

interface Reading {
  /** The card's own width, its scroller's, and what the scroller holds. */
  card: number;
  room: number;
  content: number;
  map: number;
  bands: number;
  /** What stands past the map's edges. */
  outside: string[];
  /** The scrollers within the card's own. */
  scrollers: string[];
  open: string | null;
  width: number;
  grown: number;
  /** The mark furthest right in the briefed bands, and the stub furthest right in the stubs' plane. */
  rightmost: string;
  shelfmost: string;
  /** What each stub's tile says its group is, and the heights the map's tiles have. */
  groups: string[];
  heights: number[];
}

const READ = `(() => {
  const port = document.querySelector('[data-slot="cycles-card-scroll"]');
  const map = port.querySelector('[data-slot="cycle-map"]');
  const edge = map.getBoundingClientRect();
  const held = Array.from(map.querySelectorAll('.cycle-map-plane, [data-mark], [data-slot="cycle-map-under"], [data-slot="cycle-map-block"], [data-slot="cycle-map-shelf-frame"], [data-slot="cycle-map-exit"]'));
  const frame = map.querySelector('[data-slot="cycle-map-under"]');
  const last = (els) => els.reduce((a, b) => (b.getBoundingClientRect().right > a.getBoundingClientRect().right + 1 ? b : a)).dataset.key;
  const marks = Array.from(map.querySelectorAll("button[data-key][data-mark]"));
  const shelved = (el) => el.closest('.cycle-map-plane[data-stubs]') !== null;
  return {
    card: document.querySelector('[data-slot="cycles-card"]').getBoundingClientRect().width,
    room: port.clientWidth,
    content: port.scrollWidth,
    map: edge.width,
    bands: map.querySelectorAll('.cycle-map-plane:not([data-stubs]):not([data-slot="cycle-map-shelf"])').length,
    outside: held.filter((el) => {
      const r = el.getBoundingClientRect();
      return r.left < edge.left - 1 || r.right > edge.right + 1;
    }).map((el) => (el.dataset.slot ?? el.className) + " " + (el.dataset.key ?? "") + " " + el.getBoundingClientRect().right + " of " + edge.right),
    scrollers: Array.from(port.querySelectorAll("*")).filter((el) => {
      const s = getComputedStyle(el);
      const past = el.scrollWidth > el.clientWidth + 1;
      return past && (s.overflowX === "auto" || s.overflowX === "scroll");
    }).concat(Array.from(port.querySelectorAll('[data-slot="cycle-map"]')).filter((el) => getComputedStyle(el).overflowY !== "clip")).map((el) => String(el.className)),
    open: frame === null ? null : frame.dataset.key,
    width: frame === null ? 0 : frame.getBoundingClientRect().width,
    grown: frame !== null && frame.offsetHeight === frame.firstElementChild.offsetHeight + 9 ? 1 : 0,
    rightmost: last(marks.filter((el) => !shelved(el))),
    shelfmost: last(marks.filter(shelved)),
    groups: marks.filter(shelved).map((el) => el.querySelector('[data-slot="cycle-map-mark-group"]')?.textContent ?? ""),
    heights: [...new Set(Array.from(map.querySelectorAll(".cycle-map-tile")).map((el) => Math.round(el.getBoundingClientRect().height)))],
  };
})()`;

async function until(card: BodyApp, condition: string): Promise<Reading> {
  await card.waitForCondition<boolean>(
    `document.querySelector('[data-slot="cycles-card-scroll"] [data-mark]') !== null && (() => { const r = ${READ}; return ${condition}; })()`,
    { timeoutMs: 10_000 },
  );
  return card.evalJS<Reading>(READ);
}

function fits(now: Reading, why: string): void {
  note(`at1009 ${why}`, JSON.stringify(now));
  expect(now.content, `${why}: the scroller holds nothing wider than itself`).toBeLessThanOrEqual(now.room);
  expect(now.outside, `${why}: nothing stands past the map's edges`).toEqual([]);
  expect(now.map, `${why}: the map is no wider than the scroller`).toBeLessThanOrEqual(now.room);
  expect(now.scrollers, `${why}: nothing in it scrolls`).toEqual([]);
}

describe.skipIf(!SHOULD_RUN)("AT1009: the full-size Cycles & Arcs card fits its width", () => {
  test(
    "at its least width nothing is wider than it, closed or with a mark open at the right edge, and closing it asks",
    async () => {
      const tugbankPath = mkTempTugbank();
      seedTugbankForLaunch(tugbankPath, { sourceTreePath: CHECKOUT });
      const app = await launchTugApp({
        testName: "at1009-cycles-deck-card-fits",
        env: { TUGBANK_PATH: tugbankPath, TUG_DATA_DIR: scratch?.dataRoot ?? "" },
      });
      try {
        await app.seedDeckState({ state: deck(), focusCardId: "A" } as Parameters<typeof app.seedDeckState>[0]);
        await app.waitForCondition<boolean>(
          `(typeof window.__tug !== "undefined") && window.__tug.assertHostRootRegistered("A")`,
          { timeoutMs: 30_000 },
        );
        await app.spawnSessionResume("A", { tugSessionId: SID, projectDir: scratch?.repo ?? "" });
        await app.awaitEngineReady("A", { timeoutMs: 30_000 });
        await restoreSettled(app, "A");
        const card = app.body("B");

        for (const tile of ["titled", "discs"] as const) {
          await until(card, "r.bands > 0");
          await card.nativeClickAtElement(`[data-testid="cycles-card-tile"] [data-segment-value="${tile}"]`);
          await card.waitForCondition<boolean>(
            `document.querySelector('[data-slot="cycle-map"]').dataset.size === "${tile === "titled" ? "titled" : "full"}"`,
            { timeoutMs: 5000 },
          );
          const shut = await until(card, "r.bands > 0 && r.open === null");
          expect(shut.card, "the card is at its least width").toBeLessThanOrEqual(LEAST);
          fits(shut, `${tile}, closed`);
          if (tile === "titled") expect(shut.bands, "the titled map folds").toBeGreaterThan(1);
          if (tile === "titled") {
            expect(shut.groups, "each stub's tile says its group").toEqual(["Later passes", "Later passes", "Later passes", "Later passes"]);
            expect(shut.heights.length, "and every tile keeps the one height").toBe(1);
          }

          for (const key of [shut.rightmost, shut.shelfmost]) {
            const at = `[data-slot="cycles-card"] button[data-key="${key}"]`;
            await card.evalJS<null>(`(document.querySelector('${at}').scrollIntoView({ block: "center" }), null)`);
            await card.nativeClickAtElement(at);
            const opened = await until(card, `r.open === "${key}" && r.grown === 1`);
            fits(opened, `${tile}, ${key} open`);
            expect(opened.width, `${tile}, ${key}: open to the map's width, past its one left edge`).toBeGreaterThan(opened.map - 13);
            await app.nativeKey("Escape");
            await until(card, "r.open === null");
          }
        }

        // The X asks, and Cancel keeps the card.
        const held = `window.tugdeck.diag.getDeckState().cards.some((c) => c.id === "B")`;
        await card.nativeClickAtElement(PANE_CLOSE);
        await card.waitForCondition<boolean>(`document.querySelector('${POPOVER}') !== null`, { timeoutMs: 5000 });
        expect(await card.evalJS<string>(`document.querySelector('${POPOVER}').textContent`)).toContain("Close Cycles & Arcs?");
        await card.nativeClickAtElement(`${POPOVER} [data-slot="tug-confirm-cancel"]`);
        await card.waitForCondition<boolean>(`document.querySelector('${POPOVER}') === null`, { timeoutMs: 5000 });
        expect(await app.evalJS<boolean>(held), "Cancel keeps it").toBe(true);

        // So does File › Close Card, and Close closes it.
        await app.performMenuItem("file.closeCard");
        expect(await settleFor(() => closePopoverUp(app, "B"), (up) => up, 5000), "the menu's close asks").toBe(true);
        expect(await app.evalJS<boolean>(held), "and it stands while asked").toBe(true);
        expect(await pressCloseOfPopover(app, "B")).toBe(true);
        await app.waitForCondition<boolean>(`!${held}`, { timeoutMs: 5000 });
      } finally {
        await app.close();
        rmTempTugbank(tugbankPath);
      }
    },
    TEST_TIMEOUT_MS,
  );
});
