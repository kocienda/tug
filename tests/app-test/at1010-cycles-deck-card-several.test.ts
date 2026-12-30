/**
 * AT1010: Shift-press opens marks beside each other on the full-size Cycles &
 * Arcs card.
 *
 *   1. A press opens a mark alone, and a Shift-press on another of its row
 *      opens that one too, while the first stays open on every frame. Neither
 *      stands over the other nor over any mark, and each is as wide as the map
 *      and as tall as what it holds.
 *   2. A Shift-press on a stub, in the stubs' plane, opens a third.
 *   3. A press on one open mark's number shuts that one and leaves the rest,
 *      and a plain press on a shut mark shuts them all and opens it alone.
 *   4. Escape shuts every open mark, and the map is as it was.
 *   5. Every mark of a row can stand open at once: none gives way.
 *   6. The open marks are lit and nothing on the map draws back.
 *
 * @covers tugdeck/src/components/arcs/cycles-card.tsx
 * @covers tugdeck/src/components/arcs/cycles-card-opened.ts
 * @covers tugdeck/src/components/tugways/cycle-surface/cycle-map.tsx
 * @covers tugdeck/src/components/tugways/cycle-surface/cycle-map-layout.ts
 * @covers tugdeck/src/components/tugways/cycle-surface/cycle-map-opening.tsx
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
import { restoreSettled } from "./overlay-fixture";

const SHOULD_RUN = process.env.TUGAPP_APP_TEST === "1";
const TEST_TIMEOUT_MS = 120_000;

const SID = "a7c0d1ea-0000-4000-8000-000000001010";
const CHECKOUT = realpathSync(resolve(import.meta.dir, "..", ".."));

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
  scratch = makeArcScratchRepo({
    prefix: "at1010",
    checkout: CHECKOUT,
    files: {
      "briefs/one.md": "# First brief\n\nReady.\n",
      "briefs/two.md": "# Second brief\n\nWaits.\n",
      "briefs/three.md": "# Third brief\n\nWaits too.\n",
    },
  });
  fixtureDir = seedScratchSession(scratch.repo, SID);
  const recorded = run(["sketch", "record"], "# Sketch\n\nA cycle of three in a row.\n");
  const id = run(["cycle", "create", "--name", "at1010"]);
  run(["cycle", "add-sketch", id, recorded.split(/\s+/)[1] ?? ""]);
  // A row of four: the sketch and three entries, each waiting on the one before.
  run(["cycle", "add-entry", id, "--brief", "briefs/one.md", "--from", "A"]);
  run(["cycle", "add-entry", id, "--brief", "briefs/two.md", "--wait", "1", "--from", "A"]);
  run(["cycle", "add-entry", id, "--brief", "briefs/three.md", "--wait", "2", "--from", "A"]);
  run(["brief", "stub", "briefs/three.md", "the motion pass"]);
});

afterAll(() => {
  if (!SHOULD_RUN) return;
  rmArcScratchRepo(scratch);
  rmScratchSession(fixtureDir);
});

/** A Session card, whose session opens the project, and a cycles card wide enough for its row on one band. */
function deck() {
  const base = sessionCardShape({ width: 400, height: 640 });
  return {
    ...base,
    cards: [...base.cards, { id: "B", componentId: "cycles", title: "Cycles & Arcs", closable: true }],
    panes: [
      ...base.panes,
      {
        id: "p2",
        position: { x: 460, y: 40 },
        size: { width: 780, height: 620 },
        cardIds: ["B"],
        activeCardId: "B",
        title: "",
        acceptsFamilies: ["standard"],
      },
    ],
  };
}

interface Box {
  left: number;
  top: number;
  width: number;
  height: number;
}

interface Reading {
  /** The open frames, by key, in the card's px, and how far each has grown. */
  frames: Record<string, Box & { grown: number; clipped: number }>;
  /** Every mark, by key. */
  marks: Record<string, Box>;
  map: Box;
  /** The marks with a lit wire into them. */
  lit: string[];
  /** Planes that draw back what is not chosen. */
  faded: number;
}

const mark = (key: string): string => `[data-slot="cycles-card"] button[data-key="${key}"]`;

const READ = `(() => {
  const card = document.querySelector('[data-slot="cycles-card"]');
  const box = (el) => { const r = el.getBoundingClientRect(); return { left: r.left, top: r.top, width: r.width, height: r.height }; };
  const frames = Array.from(card.querySelectorAll('[data-slot="cycle-map-under"]'));
  const holds = (el) => el.firstElementChild.offsetHeight + 9;
  return {
    frames: Object.fromEntries(frames.map((el) => [el.dataset.key, {
      ...box(el),
      grown: el.offsetHeight / holds(el),
      clipped: holds(el) - el.offsetHeight,
    }])),
    marks: Object.fromEntries(Array.from(card.querySelectorAll("button[data-key][data-mark]")).map((el) => [el.dataset.key, box(el)])),
    map: box(card.querySelector('[data-slot="cycle-map"]')),
    lit: Array.from(card.querySelectorAll(".cycle-map-wire[data-hot]")).map((g) => g.dataset.to).sort(),
    faded: card.querySelectorAll("[data-filtering]").length,
  };
})()`;

/** Record which frames stand open, on every frame. */
const RECORD = `(() => {
  const rows = [];
  window.__at1010 = { rows, live: true };
  const step = () => {
    if (!window.__at1010.live) return;
    rows.push(Array.from(document.querySelectorAll('[data-slot="cycle-map-under"]')).map((el) => ({
      key: el.dataset.key, grown: el.offsetHeight / (el.firstElementChild.offsetHeight + 9), height: el.offsetHeight,
    })));
    requestAnimationFrame(step);
  };
  requestAnimationFrame(step);
  return true;
})()`;
type Row = { key: string; grown: number; height: number }[];
const stopRecording = `(() => { window.__at1010.live = false; return window.__at1010.rows; })()`;

const read = (card: BodyApp): Promise<Reading> => card.evalJS<Reading>(READ);

/** Wait out the scroll that brings an opened mark into view: a press aims at where a disc is. */
const STILL = `(() => {
  const top = document.querySelector('[data-slot="cycles-card-scroll"]').scrollTop;
  const was = window.__at1010still;
  const count = was !== undefined && was.top === top ? was.count + 1 : 0;
  window.__at1010still = { top, count };
  return count >= 4;
})()`;

/** Wait until exactly these marks stand open, whole, and the card is still. */
async function standing(card: BodyApp, keys: readonly string[], why: string): Promise<Reading> {
  const want = JSON.stringify([...keys].sort());
  try {
    await card.waitForCondition<boolean>(
      `(() => { const r = ${READ}; return JSON.stringify(Object.keys(r.frames).sort()) === ${JSON.stringify(want)} && Object.values(r.frames).every((f) => f.grown === 1); })()`,
      { timeoutMs: 5000 },
    );
  } catch (err) {
    throw new Error(`${why}: ${JSON.stringify(await read(card))}; ${String(err)}`);
  }
  await card.evalJS<boolean>(`(() => { delete window.__at1010still; return true; })()`);
  await card.waitForCondition<boolean>(STILL, { timeoutMs: 5000 });
  return read(card);
}

const overlap = (a: Box, b: Box): boolean =>
  a.left < b.left + b.width - 0.6 && b.left < a.left + a.width - 0.6 && a.top < b.top + b.height - 0.6 && b.top < a.top + a.height - 0.6;

/** What is open stands clear of the rest and of every mark, across the map, each showing all it holds. */
function clear(now: Reading, why: string): void {
  const frames = Object.entries(now.frames);
  frames.forEach(([key, frame], i) => {
    expect(frame.width, `${why}: ${key} is as wide as the map`).toBeGreaterThan(now.map.width - 13);
    expect(frame.clipped, `${why}: ${key} is as tall as what it holds`).toBe(0);
    expect(frame.left > now.map.left - 0.6 && frame.left + frame.width < now.map.left + now.map.width + 0.6, `${why}: ${key} within the map`).toBe(true);
    for (const [other, box] of [...frames.slice(i + 1), ...Object.entries(now.marks)]) {
      expect(overlap(frame, box), `${why}: ${key} over ${other}`).toBe(false);
    }
  });
}

describe.skipIf(!SHOULD_RUN)("AT1010: several marks open on the full-size Cycles & Arcs card", () => {
  test(
    "Shift-press opens a mark and leaves the rest open, each shuts alone, Escape shuts them all, and a whole row can stand open",
    async () => {
      const tugbankPath = mkTempTugbank();
      seedTugbankForLaunch(tugbankPath, { sourceTreePath: CHECKOUT });
      const app = await launchTugApp({
        testName: "at1010-cycles-deck-card-several",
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
        await card.waitForCondition<boolean>(
          `document.querySelector('[data-slot="cycles-card"]') !== null && document.querySelectorAll('[data-slot="cycles-card"] button[data-key][data-mark]').length === 5 && document.querySelectorAll(".cycle-map-wire").length > 0`,
          { timeoutMs: 15_000 },
        );
        // The card scrolls to what opened last, which can leave another mark under its bar.
        const press = async (key: string): Promise<void> => {
          await card.evalJS<boolean>(`(() => { document.querySelector('${mark(key)}').scrollIntoView({ block: "center", behavior: "instant" }); return true; })()`);
          await card.nativeClickAtElement(mark(key));
        };
        const shiftPress = (key: string): Promise<void> =>
          app.withModifiersHeld(["shift"], async () => {
            await press(key);
          });
        const rest = await read(card);
        note("at1010 rest", JSON.stringify(rest));

        // 1. One alone, then one beside it.
        await press("e1");
        const alone = await standing(card, ["e1"], "a press opens one");
        clear(alone, "one open");
        await card.evalJS<boolean>(RECORD);
        await shiftPress("e2");
        const both = await standing(card, ["e1", "e2"], "a Shift-press opens a second");
        const rows = await card.evalJS<Row[]>(stopRecording);
        note("at1010 both", JSON.stringify(both));
        clear(both, "two open");
        expect(rows.every((row) => row.some((f) => f.key === "e1" && f.grown === 1)), "the first stays open on every frame").toBe(true);
        const growing = new Set(rows.flatMap((row) => row.filter((f) => f.key === "e2").map((f) => f.height)));
        expect(growing.size, "the second grows over a run of frames").toBeGreaterThan(4);
        // The pointer is on the mark it pressed, and a mark pointed at lights its own wires alone.
        await card.nativeClickAtElement('[data-slot="cycle-map-under"][data-key="e2"] [data-slot="cycles-card-mark-title"]');
        await card.waitForCondition<boolean>(`(() => { const { lit } = ${READ}; return lit.includes("1") && lit.includes("2"); })()`, { timeoutMs: 3000 });
        expect(both.faded, "and nothing draws back").toBe(0);

        // 2. A third, in the stubs' plane.
        await shiftPress("e4");
        clear(await standing(card, ["e1", "e2", "e4"], "a stub opens beside them"), "three open");

        // 3. One shuts alone; a plain press opens alone.
        await press("e1");
        clear(await standing(card, ["e2", "e4"], "a press on an open mark shuts that one"), "one shut");
        await shiftPress("e4");
        await standing(card, ["e2"], "and so does a Shift-press");
        await shiftPress("e1");
        await standing(card, ["e1", "e2"], "it opens again");
        await press("sA");
        clear(await standing(card, ["sA"], "a plain press opens one alone"), "alone again");
        await app.nativeKey("Escape");
        await standing(card, [], "Escape shuts one");
        await card.nativeClickAtElement(`[data-testid="cycles-card-tile"] [data-segment-value="discs"]`);
        await card.waitForCondition<boolean>(
          `document.querySelector('[data-slot="cycle-map"]').dataset.size === "full" && document.querySelectorAll('[data-slot="cycles-card"] button[data-key][data-mark]').length === 5`,
          { timeoutMs: 5000 },
        );
        const discs = await read(card);
        const row = ["sA", "e1", "e2", "e3"].map((key) => discs.marks[key]!.top);
        expect(Math.max(...row) - Math.min(...row), "the row stands on one band").toBeLessThan(0.6);
        await press("sA");
        await standing(card, ["sA"], "the sketch, as a disc");

        // 5. As discs the row is one band, and all four of it stand open.
        await shiftPress("e1");
        await standing(card, ["sA", "e1"], "beside the sketch");
        await shiftPress("e2");
        const three = await standing(card, ["sA", "e1", "e2"], "three in a row");
        clear(three, "three in a row");
        await shiftPress("e3");
        clear(await standing(card, ["sA", "e1", "e2", "e3"], "none gives way"), "the whole row");

        // 4. Escape shuts them all.
        await app.nativeKey("Escape");
        const shut = await standing(card, [], "Escape shuts them all");
        for (const [key, box] of Object.entries(discs.marks)) {
          const now = shut.marks[key]!;
          const same = (["left", "top", "width", "height"] as const).every((side) => Math.abs(now[side] - box[side]) < 0.6);
          expect(same, `${key} is where it was: ${JSON.stringify([now, box])}`).toBe(true);
        }
      } finally {
        await app.close();
        rmTempTugbank(tugbankPath);
      }
    },
    TEST_TIMEOUT_MS,
  );
});
