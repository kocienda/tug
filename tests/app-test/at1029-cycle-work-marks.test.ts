/**
 * AT1029: a spike and a checklist on a cycle's map, at the Titled and the
 * Discs tile of the full-size Cycles & Arcs card.
 *
 * The fixture is a real cycle written through `tugtool`: a spike an arc waits
 * on, a checklist half settled, and a second spike nothing waits on.
 *
 *   1. The waited-on spike is in the graph as a diamond, 28 px from point to
 *      point. The checklist, a square filled to half its height, and the other
 *      spike stand on a shelf that says nothing waits on them.
 *   2. Pointing at a disc raises a copy that wears the same shape, with its
 *      number over the mark's own.
 *   3. Answering the waited-on spike gives it the landed check and its wire
 *      the met tone, and moves no mark.
 *   4. A stub that waits on the spike and the checklist is led by a port for
 *      each, across the planes, and each port keeps its entry's shape.
 *
 * @covers tugdeck/src/components/tugways/cycle-surface/cycle-map.tsx
 * @covers tugdeck/src/components/tugways/cycle-surface/cycle-map.css
 * @covers tugdeck/src/components/tugways/cycle-surface/cycle-map-layout.ts
 * @covers tugdeck/src/components/tugways/cycle-surface/cycle-read.ts
 */

import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { copyFileSync, realpathSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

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

const SID = "a7c0d1ea-0000-4000-8000-000000001029";
const CHECKOUT = realpathSync(resolve(import.meta.dir, "..", ".."));

let scratch: ArcScratchRepo | null = null;
let fixtureDir = "";
let question = "";
let cycle = "";

const run = (args: string[], stdin?: string): string =>
  tugtool(args, {
    cwd: scratch?.repo ?? "",
    binaryRoot: scratch?.cli.binaryRoot,
    env: scratch?.cli.env,
    stdin,
  }).trim();

/** Run a `record`, and the id it printed. */
const recorded = (args: string[]): string => {
  const said = run([...args, "--json"]);
  const id = /"id":\s*"([0-9a-f]{8})"/.exec(said)?.[1];
  if (id === undefined) throw new Error(`no id in ${said}`);
  return id;
};

beforeAll(() => {
  if (!SHOULD_RUN) return;
  scratch = makeArcScratchRepo({
    prefix: "at1029",
    checkout: CHECKOUT,
    files: { "briefs/one.md": "# Store the articles\n\nWaits on the answer.\n" },
  });
  fixtureDir = seedScratchSession(scratch.repo, SID);
  const sketch = run(["sketch", "record"], "# Sketch\n\nA cycle of every kind.\n").split(/\s+/)[1] ?? "";
  cycle = run(["cycle", "create", "--name", "at1029"]);
  run(["cycle", "add-sketch", cycle, sketch]);
  const on = ["--cycle", cycle, "--from", "A"];
  question = recorded(["spike", "record", "Keep articles on disk or in memory?", "--option", "On disk", "--option", "In memory", ...on]);
  run(["cycle", "add-entry", cycle, "--brief", "briefs/one.md", "--wait", "1", "--from", "A"]);
  const list = recorded(["checklist", "record", "Loose ends", "--item", "Say how much space it takes", "--item", "Remove the old setting", ...on]);
  run(["checklist", "check", list, "1"]);
  run(["spike", "record", "Is the text readable at night?", ...on]);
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
        size: { width: 760, height: 560 },
        cardIds: ["B"],
        activeCardId: "B",
        title: "",
        acceptsFamilies: ["standard"],
      },
    ],
  };
}

interface Mark {
  key: string;
  kind: string | null;
  state: string;
  shelf: string | null;
  label: string;
  /** Its place on the page, and the box its shape fills, in px. */
  at: string;
  shape: { width: number; height: number } | null;
  /** The filled part of the shape's inside, from 0 to 1. */
  filled: number | null;
  badge: string | null;
}

const READ = `Array.from(document.querySelectorAll('[data-slot="cycles-card"] .cycle-map-tile[data-key]')).map((el) => {
  const box = (e) => { const r = e.getBoundingClientRect(); return { width: r.width, height: r.height }; };
  const shape = el.querySelector(".cycle-map-work-shape");
  const fill = el.querySelector(".cycle-map-work-fill");
  const r = el.getBoundingClientRect();
  return {
    key: el.dataset.key,
    kind: el.dataset.kind ?? null,
    state: el.dataset.state,
    shelf: el.closest('[data-slot="cycle-map-shelf"]')?.querySelector(".cycle-map-shelf-words").textContent ?? null,
    label: el.getAttribute("aria-label"),
    at: [r.left, r.top, r.width, r.height].map(Math.round).join(),
    shape: shape === null ? null : box(shape),
    filled: fill === null ? null : fill.offsetHeight / shape.clientHeight,
    badge: el.querySelector('[data-slot="cycle-map-badge"]')?.dataset.state ?? null,
  };
})`;

const marks = (card: BodyApp): Promise<Mark[]> => card.evalJS<Mark[]>(READ);

/** Keep a picture of the card where the run's note says. */
async function picture(card: BodyApp, name: string): Promise<void> {
  const kept = join(tmpdir(), `at1029-${name}.png`);
  copyFileSync((await card.screenshot()).path, kept);
  note(`at1029 ${name}`, kept);
}

describe.skipIf(!SHOULD_RUN)("AT1029: a spike and a checklist on a cycle's map", () => {
  test(
    "wear their own shapes, stand by what waits on them, and stay put when a question is answered",
    async () => {
      const tugbankPath = mkTempTugbank();
      seedTugbankForLaunch(tugbankPath, { sourceTreePath: CHECKOUT });
      const app = await launchTugApp({
        testName: "at1029-cycle-work-marks",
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
        await card.waitForCondition<boolean>(`${READ}.length === 4`, { timeoutMs: 15_000 });

        for (const tile of ["titled", "discs"] as const) {
          await card.nativeClickAtElement(`[data-testid="cycles-card-tile"] [data-segment-value="${tile}"]`);
          await card.waitForCondition<boolean>(
            `document.querySelector('[data-slot="cycle-map"]').dataset.size === "${tile === "titled" ? "titled" : "full"}" && document.querySelector(".cycle-map-wire") !== null`,
            { timeoutMs: 10_000 },
          );
          const drawn = await marks(card);
          note(`at1029 ${tile}`, JSON.stringify(drawn));
          await picture(card, tile);
          expect(drawn.map((m) => [m.key, m.kind, m.state, m.shelf])).toEqual([
            ["e1", "spike", "ready", null],
            ["e2", null, "waiting", null],
            ["e3", "checklist", "ready", "2 beside the work · nothing waits on them"],
            ["e4", "spike", "ready", "2 beside the work · nothing waits on them"],
          ]);
          const [spike, arc, list] = drawn as [Mark, Mark, Mark];
          expect(spike.label).toBe("1, Spike · Keep articles on disk or in memory? · Waiting for an answer");
          expect(arc.shape, "an arc keeps its disc").toBeNull();
          for (const side of [spike.shape!.width, spike.shape!.height]) expect(Math.abs(side - 28)).toBeLessThanOrEqual(1);
          expect(list.shape).toEqual({ width: 26, height: 26 });
          expect(Math.abs(list.filled! - 0.5)).toBeLessThanOrEqual(0.05);
        }

        // The copy a hover raises, drawn on the overlay as the card's float.
        // A bubbling `pointerover` is what the map listens for.
        await card.evalJS<boolean>(
          `document.querySelector('.cycle-map-tile[data-key="e1"]').dispatchEvent(new PointerEvent("pointerover", { bubbles: true, relatedTarget: null }))`,
        );
        await card.waitForCondition<boolean>(`document.querySelector('.cycle-map-tile[data-key="e1"]').hasAttribute("data-covered")`, {
          timeoutMs: 5000,
        });
        const off = await card.evalJS<number>(`(() => {
          const left = (s) => document.querySelector(s + " .cycle-map-work-number").getBoundingClientRect().left;
          return left('.cycle-map-copy[data-key="e1"]') - left('.cycle-map-tile[data-key="e1"]');
        })()`);
        expect(Math.abs(off), "the copy's number stands over the mark's").toBeLessThanOrEqual(0.5);

        await card.evalJS<boolean>(
          `document.querySelector('[data-slot="cycle-map"]').dispatchEvent(new PointerEvent("pointerout", { bubbles: true, relatedTarget: null }))`,
        );

        // Answered: the check, the met wire, and every mark where it was.
        const before = await marks(card);
        run(["spike", "choose", question, "1"]);
        await card.waitForCondition<boolean>(`document.querySelector('.cycle-map-tile[data-key="e1"]').dataset.state === "joined"`, {
          timeoutMs: 15_000,
        });
        const after = await marks(card);
        note("at1029 answered", JSON.stringify(after));
        await picture(card, "answered");
        expect(after.map((m) => [m.key, m.at, m.shelf])).toEqual(before.map((m) => [m.key, m.at, m.shelf]));
        expect(after[0]!.badge).toBe("joined");
        expect(after[1]!.state, "what waited on the answer is ready").toBe("ready");
        expect(await card.evalJS<boolean>(`document.querySelector('.cycle-map-wire[data-from="1"][data-to="2"]').hasAttribute("data-met")`)).toBe(true);

        // A question nothing waits on neither blocks nor informs, and says so.
        await card.nativeClickAtElement('[data-slot="cycles-card"] button[data-key="e4"]');
        const EFFECT = '[data-slot="cycles-card-opened"] [data-slot="spike-effect"]';
        await card.waitForCondition<boolean>(`document.querySelector('${EFFECT}') !== null`, { timeoutMs: 5000 });
        expect(
          await card.evalJS<unknown>(`(() => {
            const el = document.querySelector('${EFFECT}');
            return {
              off: el.querySelector('[role="radiogroup"]').getAttribute("aria-disabled"),
              says: el.textContent.includes("Nothing here to block or inform"),
            };
          })()`),
        ).toEqual({ off: "true", says: true });

        // A port is its entry's own shape, dashed, at the tile's size.
        run(["brief", "stub", "briefs/one.md", "Search the articles", "--cycle", cycle]);
        run(["cycle", "wait", cycle, "2", "3"]);
        run(["cycle", "wait", cycle, "5", "1", "3"]);
        const PORT = '[data-slot="cycles-card"] [data-slot="cycle-map-port"]';
        await card.waitForCondition<boolean>(`document.querySelectorAll('${PORT}').length === 2`, { timeoutMs: 15_000 });
        await card.evalJS<null>(`(document.querySelector('${PORT}').scrollIntoView({ block: "center" }), null)`);
        await picture(card, "ports");
        expect(
          await card.evalJS<unknown>(`Array.from(document.querySelectorAll('${PORT}')).map((port) => {
            const chip = port.querySelector(".cycle-map-port-chip");
            const shape = getComputedStyle(chip, "::before");
            return {
              n: port.dataset.port,
              kind: chip.dataset.kind ?? null,
              ring: getComputedStyle(chip).borderTopStyle,
              edge: shape.borderTopStyle,
              width: Math.round(parseFloat(shape.width)),
              turned: shape.transform !== "none",
            };
          }).sort((a, b) => Number(a.n) - Number(b.n))`),
        ).toEqual([
          { n: "1", kind: "spike", ring: "none", edge: "dashed", width: 20, turned: true },
          { n: "3", kind: "checklist", ring: "none", edge: "dashed", width: 26, turned: false },
        ]);
      } finally {
        await app.close();
        rmTempTugbank(tugbankPath);
      }
    },
    TEST_TIMEOUT_MS,
  );
});
