/**
 * AT1005: a mark on the full-size Cycles & Arcs card opens where it stands.
 *
 * On both tiles, Titled and Discs:
 *
 *   1. A press grows the mark to 340 px over a run of frames, its disc at one
 *      place in it throughout. The marks after it move over by what it gained,
 *      its wires still end on it, and the card scrolls to show the whole of it.
 *   2. A press on another mark shuts the open one and then opens that one:
 *      there is never more than one open.
 *   3. The open mark's disc closes it, and so does Escape, and the map is then
 *      exactly as it was.
 *
 * A promise on its shelf opens the same way, Enter on a mark opens it, and with
 * motion off a mark is open at once, with no size between.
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
const OPENED = '[data-slot="cycle-map-opened"]';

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
  run(["brief", "promise", "briefs/three.md", "the motion pass", "the docs pass"]);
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
        size: { width: 700, height: 420 },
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
  /** Every mark's disc or letter, by key, in its plane's own px. */
  discs: Record<string, Box>;
  /** The keys of the frames that stand open. */
  open: string[];
  frame: Box | null;
  /** The whole frame stands within the map's and the card's view. */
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
  const within = (el, port) => {
    const a = el.getBoundingClientRect(), b = port.getBoundingClientRect();
    return a.left >= b.left - 1 && a.right <= b.right + 1 && a.top >= b.top - 1 && a.bottom <= b.bottom + 1;
  };
  return {
    marks: Object.fromEntries(buttons.map((el) => [el.dataset.key, inPlane(el)])),
    discs: Object.fromEntries(buttons.map((el) => [el.dataset.key, inPlane(el.querySelector(".tug-callsign, .tug-seal") ?? el)])),
    open: frames.map((el) => el.dataset.key),
    frame: frame === null ? null : inPlane(frame),
    whole: frame !== null && within(frame, frame.closest('[data-slot="cycle-map"]')) && within(frame, card.querySelector('[data-slot="cycles-card-scroll"]')),
    wires: Array.from(card.querySelectorAll(".cycle-map-wire")).map((g) => ({
      from: g.dataset.from, to: g.dataset.to,
      x: Number(g.querySelector(".cycle-map-wire-origin").getAttribute("cx")),
      line: g.querySelector(".cycle-map-wire-line").getAttribute("d"),
    })),
  };
})()`;

/** Record, on every frame, which frames stand open, their width, and where the disc is in the one named. */
const RECORD = `(() => {
  const rows = [];
  window.__at1005 = { rows, live: true };
  const step = () => {
    if (!window.__at1005.live) return;
    const frames = Array.from(document.querySelectorAll('${OPENED}'));
    rows.push(frames.map((el) => {
      const f = el.getBoundingClientRect();
      const d = el.closest(".cycle-map-plane").querySelector('button[data-key="' + el.dataset.key + '"]').querySelector(".tug-callsign, .tug-seal").getBoundingClientRect();
      return { key: el.dataset.key, width: f.width, x: d.left - f.left, y: d.top - f.top };
    }));
    requestAnimationFrame(step);
  };
  requestAnimationFrame(step);
  return true;
})()`;

type Row = { key: string; width: number; x: number; y: number }[];
const stopRecording = `(() => { window.__at1005.live = false; return window.__at1005.rows; })()`;

async function read(card: BodyApp): Promise<Reading> {
  return card.evalJS<Reading>(READ);
}

async function openAt(card: BodyApp, key: string): Promise<Reading> {
  await card.waitForCondition<boolean>(
    `(() => { const r = ${READ}; return r.open.join() === "${key}" && Math.abs(r.frame.width - 340) < 0.5 && r.whole; })()`,
    { timeoutMs: 5000 },
  );
  return read(card);
}

async function shut(card: BodyApp): Promise<Reading> {
  await card.waitForCondition<boolean>(`document.querySelector('${OPENED}') === null`, { timeoutMs: 5000 });
  return read(card);
}

const near = (a: number, b: number): boolean => Math.abs(a - b) < 0.6;

function sameMap(now: Reading, was: Reading, why: string): void {
  for (const [key, box] of Object.entries(was.marks)) {
    const at = now.marks[key];
    expect(at !== undefined && near(at.left, box.left) && near(at.top, box.top) && near(at.width, box.width), `${why}: ${key}`).toBe(true);
  }
  expect(now.wires, `${why}: the wires`).toEqual(was.wires);
}

describe.skipIf(!SHOULD_RUN)("AT1005: a mark on the full-size Cycles & Arcs card opens in place", () => {
  test(
    "in both tiles it opens whole and in view with its disc unmoved, one at a time, and closes to the map as it was",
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
          const own = opening.flat();
          note(`at1005 ${tile} opening`, JSON.stringify(own.map((r) => Math.round(r.width))));
          const widths = new Set(own.map((r) => Math.round(r.width)));
          expect(widths.size, `${tile}: it grows over a run of frames`).toBeGreaterThan(4);
          const inset = { x: rest.discs.e1!.left - rest.marks.e1!.left, y: rest.discs.e1!.top - rest.marks.e1!.top };
          expect(own.every((r) => near(r.x, inset.x) && near(r.y, inset.y)), `${tile}: its disc keeps its place in it on every frame`).toBe(true);
          expect(near(one.discs.e1!.left, rest.discs.e1!.left) && near(one.discs.e1!.top, rest.discs.e1!.top), `${tile}: and on the map`).toBe(true);
          const dx = 340 - rest.marks.e1!.width;
          const dy = one.frame!.height - rest.marks.e1!.height;
          expect(dy, `${tile}: it is taller than it was`).toBeGreaterThan(0);
          for (const [key, box] of Object.entries(rest.marks)) {
            if (key === "e1" || key === "e4" || key === "e5") continue;
            const at = one.marks[key]!;
            expect(near(at.left - box.left, box.left > rest.marks.e1!.left + 1 ? dx : 0), `${tile}: ${key} across`).toBe(true);
            expect(near(at.top - box.top, box.top > rest.marks.e1!.top + 1 ? dy : 0), `${tile}: ${key} down`).toBe(true);
          }
          const out = one.wires.find((w) => w.from === "1" && w.to === "2")!;
          expect(near(out.x, rest.wires.find((w) => w.from === "1" && w.to === "2")!.x + dx), `${tile}: its wire leaves its new edge`).toBe(true);

          // Another mark: the first shuts, then it opens.
          await card.evalJS<boolean>(RECORD);
          await card.nativeClickAtElement(mark("sA"));
          const next = await openAt(card, "sA");
          const turning = await card.evalJS<Row[]>(stopRecording);
          expect(near(next.discs.sA!.left, rest.discs.sA!.left) && near(next.discs.sA!.top, rest.discs.sA!.top), `${tile}: and that one's disc has not moved either`).toBe(true);
          expect(turning.every((r) => r.length <= 1), `${tile}: never two open`).toBe(true);
          const order = turning.flatMap((r) => r.map((x) => x.key)).filter((k, i, all) => k !== all[i - 1]);
          expect(order, `${tile}: one shuts before the next opens`).toEqual(["e1", "sA"]);

          // Its own disc closes it.
          await card.nativeClickAtElement(mark("sA"));
          sameMap(await shut(card), rest, `${tile}: closed by its disc`);

          // A promise opens on its shelf, and Escape closes it.
          await card.nativeClickAtElement(mark("e4"));
          const promise = await openAt(card, "e4");
          expect(near(promise.marks.e5!.left - rest.marks.e5!.left, 340 - rest.marks.e4!.width), `${tile}: its neighbour on the shelf moves over`).toBe(true);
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
        expect([...new Set(still.flat().map((r) => Math.round(r.width)))], "no size between shut and open").toEqual([340]);
      } finally {
        await app.close();
        rmTempTugbank(tugbankPath);
      }
    },
    TEST_TIMEOUT_MS,
  );
});
