/**
 * AT1005: a mark on the full-size Cycles & Arcs card opens across the card,
 * under its own row.
 *
 * On both tiles, Titled and Discs:
 *
 *   1. A press uncovers what the mark opens over a run of frames, directly
 *      under the mark and as wide as the map from the first. The mark and
 *      every other keep their size and their place across, the rows below go
 *      down by what opened, and no mark's words are wrapped again. The wires
 *      still leave where they did, and the card scrolls to show the mark and
 *      the whole of what it opened.
 *   2. A press on another mark shuts the open one and then opens that one:
 *      a plain press never leaves more than one open (at1010 has Shift-press).
 *   3. A press on the open mark closes it, and so does Escape, and the map is then
 *      exactly as it was.
 *
 * A stub in the stubs' plane opens the same way, Enter on a mark opens it, and with
 * motion off a mark is open at once, with no height between.
 *
 * @covers tugdeck/src/components/arcs/cycles-card.tsx
 * @covers tugdeck/src/components/arcs/cycles-card-opened.ts
 * @covers tugdeck/src/components/arcs/cycles-card-detail.tsx
 * @covers tugdeck/src/components/arcs/cycles-card-detail.css
 * @covers tugdeck/src/components/tugways/cycle-surface/cycle-map.tsx
 * @covers tugdeck/src/components/tugways/cycle-surface/cycle-map.css
 * @covers tugdeck/src/components/tugways/cycle-surface/cycle-map-layout.ts
 * @covers tugdeck/src/components/tugways/cycle-surface/cycle-map-opening.tsx
 * @covers tugdeck/src/components/tugways/cycle-surface/cycle-map-reveal.ts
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

const SID = "a7c0d1ea-0000-4000-8000-000000001005";
const CHECKOUT = realpathSync(resolve(import.meta.dir, "..", ".."));
const OPENED = '[data-slot="cycle-map-under"]';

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
    prefix: "at1005",
    checkout: CHECKOUT,
    files: {
      "briefs/one.md": "# First brief\n\nReady.\n",
      "briefs/two.md": "# Second brief\n\nWaits.\n",
      "briefs/three.md": "# Third brief\n\nReady too.\n",
    },
  });
  fixtureDir = seedScratchSession(scratch.repo, SID);
  const recorded = run(["sketch", "record"], "# Sketch\n\nA cycle of three.\n");
  const id = run(["cycle", "create", "--name", "at1005"]);
  run(["cycle", "add-sketch", id, recorded.split(/\s+/)[1] ?? ""]);
  run(["cycle", "add-entry", id, "--brief", "briefs/one.md", "--from", "A"]);
  run(["cycle", "add-entry", id, "--brief", "briefs/two.md", "--wait", "1", "--from", "A"]);
  run(["cycle", "add-entry", id, "--brief", "briefs/three.md", "--from", "A"]);
  run(["brief", "stub", "briefs/three.md", "the motion pass", "the docs pass"]);
});

afterAll(() => {
  if (!SHOULD_RUN) return;
  rmArcScratchRepo(scratch);
  rmScratchSession(fixtureDir);
});

/** A Session card, whose session opens the project, and the cycles card beside it. */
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
        // Tall enough for an entry with its recap to stand whole in it.
        size: { width: 700, height: 680 },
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
  /** Every mark's button, by key, in its plane's own px. */
  marks: Record<string, Box>;
  /** The keys of the marks that stand open. */
  open: string[];
  /** What the first of them opened. */
  frame: Box | null;
  /** How much of it shows, from 0 to 1. */
  grown: number;
  /** The map's own width. */
  map: number;
  /** The open mark and the whole of what it opened stand within the map's and the card's view. */
  whole: boolean;
  /** Each wire's first point, and the marks it leaves and enters. */
  wires: { from: string; to: string; x: number; line: string }[];
}

const mark = (key: string): string => `[data-slot="cycles-card"] button[data-key="${key}"]`;

const READ = `(() => {
  const card = document.querySelector('[data-slot="cycles-card"]');
  const inPlane = (el) => {
    const r = el.getBoundingClientRect();
    const p = el.closest(".cycle-map-plane").getBoundingClientRect();
    return { left: r.left - p.left, top: r.top - p.top, width: r.width, height: r.height };
  };
  const buttons = Array.from(card.querySelectorAll("button[data-key][data-mark]"));
  const frames = Array.from(card.querySelectorAll('${OPENED}'));
  const frame = frames[0] ?? null;
  const pressed = frame === null ? null : card.querySelector('button[data-mark][data-key="' + frame.dataset.key + '"]');
  const within = (el, port) => {
    const a = el.getBoundingClientRect(), b = port.getBoundingClientRect();
    return a.left >= b.left - 1 && a.right <= b.right + 1 && a.top >= b.top - 1 && a.bottom <= b.bottom + 1;
  };
  return {
    marks: Object.fromEntries(buttons.map((el) => [el.dataset.key, inPlane(el)])),
    open: frames.map((el) => el.dataset.key),
    frame: frame === null ? null : inPlane(frame),
    grown: frame === null ? 0 : frame.offsetHeight / (frame.firstElementChild.offsetHeight + 9),
    map: card.querySelector('[data-slot="cycle-map"]')?.clientWidth ?? 0,
    whole: frame !== null && [frame, pressed].every((el) => within(el, frame.closest('[data-slot="cycle-map"]')) && within(el, card.querySelector('[data-slot="cycles-card-scroll"]'))),
    wires: Array.from(card.querySelectorAll(".cycle-map-wire")).map((g) => ({
      from: g.dataset.from, to: g.dataset.to,
      x: Number(g.querySelector(".cycle-map-wire-origin").getAttribute("cx")),
      line: g.querySelector(".cycle-map-wire-line").getAttribute("d"),
    })),
  };
})()`;

/** Record, on every frame, which marks stand open, the box of what each opened under its mark, and how entry 2's words are set. */
const RECORD = `(() => {
  const rows = [];
  const words = [];
  window.__at1005 = { rows, words, live: true };
  const step = () => {
    if (!window.__at1005.live) return;
    const said = document.querySelector('${mark("e2")} [data-slot="cycle-map-mark-words"]');
    words.push(said === null ? "" : said.offsetWidth + "x" + said.offsetHeight);
    const frames = Array.from(document.querySelectorAll('${OPENED}'));
    rows.push(frames.map((el) => {
      const f = el.getBoundingClientRect();
      const m = el.closest(".cycle-map-plane").querySelector('button[data-key="' + el.dataset.key + '"]').getBoundingClientRect();
      return { key: el.dataset.key, width: f.width, height: f.height, below: f.top - m.bottom };
    }));
    requestAnimationFrame(step);
  };
  requestAnimationFrame(step);
  return true;
})()`;

type Row = { key: string; width: number; height: number; below: number }[];
const stopRecording = `(() => { window.__at1005.live = false; return window.__at1005.rows; })()`;
const WORDS = `[...new Set(window.__at1005.words)]`;

async function read(card: BodyApp): Promise<Reading> {
  return card.evalJS<Reading>(READ);
}

async function openAt(card: BodyApp, key: string): Promise<Reading> {
  await card.waitForCondition<boolean>(
    `(() => { const r = ${READ}; return r.open.join() === "${key}" && r.grown === 1 && r.whole; })()`,
    { timeoutMs: 5000 },
  );
  return read(card);
}

async function shut(card: BodyApp): Promise<Reading> {
  await card.waitForCondition<boolean>(`document.querySelector('${OPENED}') === null`, { timeoutMs: 5000 });
  return read(card);
}

const near = (a: number, b: number): boolean => Math.abs(a - b) < 0.6;
const right = (box: Box): number => box.left + box.width;

/** What is open runs from the map's one left edge to its right one, directly under its mark, and every mark stands within the map. */
function fits(now: Reading, why: string): void {
  expect(near(right(now.frame!), now.map), `${why}: to the map's right edge`).toBe(true);
  expect(now.frame!.left, `${why}: from its left edge`).toBeLessThan(12.6);
  const own = now.marks[now.open[0]!]!;
  expect(near(now.frame!.top, own.top + own.height + 4), `${why}: directly under its mark`).toBe(true);
  for (const [key, box] of [...Object.entries(now.marks), ["the frame", now.frame!] as const]) {
    expect(box.left > -0.6 && right(box) < now.map + 0.6, `${why}: ${key} within the map, ${JSON.stringify(box)} in ${now.map}`).toBe(true);
  }
}

function sameMap(now: Reading, was: Reading, why: string): void {
  for (const [key, box] of Object.entries(was.marks)) {
    const at = now.marks[key];
    expect(at !== undefined && near(at.left, box.left) && near(at.top, box.top) && near(at.width, box.width), `${why}: ${key}`).toBe(true);
  }
  expect(now.wires, `${why}: the wires`).toEqual(was.wires);
}

describe.skipIf(!SHOULD_RUN)("AT1005: a mark on the full-size Cycles & Arcs card opens across the card", () => {
  test(
    "in both tiles it opens whole and in view under its own row, one at a time, and closes to the map as it was",
    async () => {
      const tugbankPath = mkTempTugbank();
      seedTugbankForLaunch(tugbankPath, { sourceTreePath: CHECKOUT });
      const app = await launchTugApp({
        testName: "at1005-cycles-deck-card-open",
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
        const ready = `(() => { const r = ${READ}; return Object.keys(r.marks).length === 6 && r.wires.length === 3; })()`;

        for (const tile of ["titled", "discs"] as const) {
          await card.waitForCondition<boolean>(`document.querySelector('[data-slot="cycles-card"]') !== null && ${ready}`, { timeoutMs: 15_000 });
          await card.nativeClickAtElement(`[data-testid="cycles-card-tile"] [data-segment-value="${tile}"]`);
          await card.waitForCondition<boolean>(
            `document.querySelector('[data-slot="cycle-map"]').dataset.size === "${tile === "titled" ? "titled" : "full"}" && ${ready}`,
            { timeoutMs: 5000 },
          );
          const rest = await read(card);

          // One mark opens.
          await card.evalJS<boolean>(RECORD);
          await card.nativeClickAtElement(mark("e1"));
          const one = await openAt(card, "e1");
          const opening = await card.evalJS<Row[]>(stopRecording);
          expect((await card.evalJS<string[]>(WORDS)).length, `${tile}: a mark's words are set once`).toBe(1);
          const own = opening.flat();
          note(`at1005 ${tile} opening`, JSON.stringify(own.map((r) => Math.round(r.height))));
          expect(new Set(own.map((r) => Math.round(r.height))).size, `${tile}: it is uncovered over a run of frames`).toBeGreaterThan(4);
          // One the motion has not reached yet has no place: it is mounted at no height.
          const showing = own.filter((r) => r.height > 0);
          expect(showing.every((r) => near(r.below, 4) && near(r.width, one.frame!.width)), `${tile}: under its mark and as wide on every frame`).toBe(true);
          note(`at1005 ${tile} open`, JSON.stringify({ rest: rest.marks, open: one.marks, frame: one.frame, map: one.map }));
          fits(one, tile);
          let lower = 0;
          for (const [key, box] of Object.entries(rest.marks)) {
            const at = one.marks[key]!;
            // The stubs stand on a plane of their own, which goes down whole.
            const below = key !== "e4" && key !== "e5" && box.top > rest.marks.e1!.top;
            if (below) lower += 1;
            expect(near(at.top - box.top, below ? one.frame!.height : 0), `${tile}: ${key} down`).toBe(true);
            expect(near(at.left, box.left) && near(at.width, box.width) && near(at.height, box.height), `${tile}: ${key} as it was`).toBe(true);
          }
          // As discs the whole graph has room on one row.
          if (tile === "titled") expect(lower, "a mark stands in a row below").toBeGreaterThan(0);
          expect(one.wires.map((w) => w.x), `${tile}: every wire leaves where it did`).toEqual(rest.wires.map((w) => w.x));

          // Another mark: the first shuts, then it opens.
          await card.evalJS<boolean>(RECORD);
          await card.nativeClickAtElement(mark("sA"));
          const next = await openAt(card, "sA");
          const turning = await card.evalJS<Row[]>(stopRecording);
          fits(next, `${tile}, the sketch`);
          expect(turning.every((r) => r.length <= 1), `${tile}: never two open`).toBe(true);
          const order = turning.flatMap((r) => r.map((x) => x.key)).filter((k, i, all) => k !== all[i - 1]);
          expect(order, `${tile}: one shuts before the next opens`).toEqual(["e1", "sA"]);

          // A press on it closes it.
          await card.nativeClickAtElement(mark("sA"));
          sameMap(await shut(card), rest, `${tile}: closed by a press`);

          // A stub opens in its plane, and Escape closes it.
          await card.nativeClickAtElement(mark("e4"));
          const stub = await openAt(card, "e4");
          fits(stub, `${tile}, a stub`);
          expect(near(stub.marks.e5!.left, rest.marks.e5!.left), `${tile}: its neighbour in the plane stays`).toBe(true);
          await app.nativeKey("Escape");
          sameMap(await shut(card), rest, `${tile}: closed by Escape`);
        }

        // The keyboard is on the mark last pressed: Enter opens it.
        await app.nativeKey("Enter");
        await openAt(card, "e4");
        await app.nativeKey("Escape");
        await shut(card);

        // Motion off: shut, then open, with nothing between.
        await card.evalJS<boolean>(`(() => { document.documentElement.style.setProperty("--tug-motion", "0"); return true; })()`);
        await card.evalJS<boolean>(RECORD);
        await card.nativeClickAtElement(mark("e1"));
        await openAt(card, "e1");
        const still = await card.evalJS<Row[]>(stopRecording);
        // It stands at its height at once, and at one more when its conversation has been read.
        const heights = [...new Set(still.flat().map((r) => Math.round(r.height)))];
        note("at1005 motion off", JSON.stringify(heights));
        expect(heights.length, "no height between shut and open").toBeLessThanOrEqual(2);
        expect(Math.min(...heights), "whole from its first frame").toBeGreaterThan(200);
      } finally {
        await app.close();
        rmTempTugbank(tugbankPath);
      }
    },
    TEST_TIMEOUT_MS,
  );
});
