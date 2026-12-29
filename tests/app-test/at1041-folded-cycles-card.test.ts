/**
 * at1041-folded-cycles-card.test.ts — a folded Cycles & Arcs card draws its
 * cycles as lines of discs, and neither of its choices.
 *
 * The card holds three cycles and stands at its narrowest. What the lines say
 * is a pure function with its own unit tests (`cycles-card-folded`); what only
 * the app can say is asserted here:
 *
 *   1. Open, no face is drawn. Folded, the face fills the band, the row of
 *      choices and the maps are hidden, and nothing in the face takes a press.
 *   2. Two lines stand and "+1 more" counts the third. Every disc, its badge
 *      with it, and every count stands inside the band.
 *   3. Each disc wears the state the card's own map gives that entry.
 *   4. A line too long for the card counts what it leaves out at each end, and
 *      the count and the discs add up to the cycle.
 *   5. The unfold puts the face away and the card is scrolled where it was.
 *   6. The face rides the moving edge both ways: up from the open card's
 *      bottom on a fold, and off the card on an unfold, whose picture is cut
 *      at the face's top. So it neither snaps in at the land nor stands over
 *      the opening card.
 *
 * @covers tugdeck/src/components/arcs/cycles-card-folded-face.tsx
 * @covers tugdeck/src/components/arcs/cycles-card-folded-face.css
 * @covers tugdeck/src/components/arcs/cycles-card-folded.ts
 * @covers tugdeck/src/components/arcs/cycles-card.tsx
 * @covers tugdeck/src/components/chrome/card-folded-face.tsx
 * @covers tugdeck/src/components/chrome/card-folded-face.css
 * @covers tugdeck/src/lib/crossing-band.ts
 */

import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { realpathSync } from "node:fs";
import { resolve } from "node:path";

import { launchTugApp, note, type App } from "./_harness";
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

const SID = "a7c0d1ea-0000-4000-8000-000000001041";
const CHECKOUT = realpathSync(resolve(import.meta.dir, "..", ".."));
/** The long cycle's entries, the first five of them dropped. */
const LONG = 14;
const DROPPED = 5;

let scratch: ArcScratchRepo | null = null;
let fixtureDir = "";

const run = (args: string[], stdin?: string): string =>
  tugtool(args, { cwd: scratch?.repo ?? "", binaryRoot: scratch?.cli.binaryRoot, env: scratch?.cli.env, stdin }).trim();

beforeAll(() => {
  if (!SHOULD_RUN) return;
  const names = (of: string, count: number): string[] => Array.from({ length: count }, (_, i) => `briefs/${of}-${i + 1}.md`);
  const long = names("long", LONG);
  const short = names("short", 3);
  scratch = makeArcScratchRepo({
    prefix: "at1041",
    checkout: CHECKOUT,
    files: Object.fromEntries([...long, ...short, "briefs/last-1.md"].map((path) => [path, `# ${path}\n\nWork.\n`])),
  });
  fixtureDir = seedScratchSession(scratch.repo, SID);
  // Each entry waits on the one before it.
  const make = (name: string, briefs: string[]): string => {
    const sketch = run(["sketch", "record"], `# Sketch\n\nA cycle called ${name}.\n`).split(/\s+/)[1] ?? "";
    const id = run(["cycle", "create", "--name", name]);
    run(["cycle", "add-sketch", id, sketch]);
    briefs.forEach((path, i) => run(["cycle", "add-entry", id, "--brief", path, "--from", "A", ...(i > 0 ? ["--wait", String(i)] : [])]));
    return id;
  };
  make("Last", ["briefs/last-1.md"]);
  make("Short", short);
  const id = make("Long", long);
  for (let n = 1; n <= DROPPED; n += 1) run(["cycle", "drop", id, String(n)]);
});

afterAll(() => {
  if (!SHOULD_RUN) return;
  rmArcScratchRepo(scratch);
  rmScratchSession(fixtureDir);
});

/** A Session card, whose session opens the project, and a cycles card at its narrowest. */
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
        size: { width: 508, height: 620 },
        cardIds: ["B"],
        activeCardId: "B",
        title: "",
        acceptsFamilies: ["standard"],
      },
    ],
  };
}

interface Reading {
  face: string;
  bar: string;
  map: string;
  fills: boolean;
  controls: number;
  /** What of the face stands outside the band. */
  outside: string[];
  lines: { cycle: string; discs: Record<string, string>; counts: number[] }[];
  more: string | null;
  /** Each cycle's own map: the state of every entry, by number. */
  maps: Record<string, Record<string, string>>;
  top: number;
}

const READ = `(() => {
  const face = document.querySelector('[data-slot="card-folded-face"]');
  const band = document.querySelector(".tug-pane-content").getBoundingClientRect();
  const f = face.getBoundingClientRect();
  const parts = Array.from(face.querySelectorAll('[data-slot="cycle-map-tile-face"], .tug-callsign-badge, .cycle-map-work-badge, label'));
  const tiles = (root, sel) => Object.fromEntries(Array.from(root.querySelectorAll(sel)).map((el) =>
    [el.querySelector(".tug-callsign-number, .cycle-map-work-number").textContent.trim(), el.dataset.state]));
  return {
    face: getComputedStyle(face).display,
    bar: getComputedStyle(document.querySelector('[data-slot="cycles-card-bar"]')).visibility,
    map: getComputedStyle(document.querySelector('[data-slot="cycles-card-cycle"] .cycle-map')).visibility,
    fills: Math.abs(f.width - band.width) < 1.5 && Math.abs(f.height - band.height) < 1.5,
    controls: face.querySelectorAll("button, input, select, textarea, a, [tabindex]").length,
    outside: parts.filter((el) => { const r = el.getBoundingClientRect();
      return r.left < band.left - 0.6 || r.right > band.right + 0.6 || r.top < band.top - 0.6 || r.bottom > band.bottom + 0.6;
    }).map((el) => el.className + " " + el.textContent),
    lines: Array.from(face.querySelectorAll('[data-slot="cycles-card-folded-line"]')).map((line) => ({
      cycle: line.dataset.cycle,
      discs: tiles(line, '[data-slot="cycle-map-tile-face"]'),
      counts: Array.from(line.querySelectorAll('[data-slot="cycles-card-folded-left"]')).map((el) => Number(el.textContent)),
    })),
    more: face.querySelector('[data-slot="cycles-card-folded-more"]')?.textContent ?? null,
    maps: Object.fromEntries(Array.from(document.querySelectorAll('[data-slot="cycles-card-cycle"]')).map((el) =>
      [el.dataset.cycle, tiles(el, "button.cycle-map-tile")])),
    top: document.querySelector('[data-slot="cycles-card-scroll"]').scrollTop,
  };
})()`;

const wait = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms));

/** How the host carried the card's last change of height. */
interface Carried {
  band: { restTop: number; height: number; reach: number } | null;
  split: { splitY: number; follows: boolean; tailShift: number; coverHeight: number } | null;
}

async function carried(app: App): Promise<Carried> {
  const body = (await app.bodies()).find((one) => one.cardId === "B") as unknown as { crossing: Carried };
  return body.crossing;
}

describe.skipIf(!SHOULD_RUN)("AT1041: a folded Cycles & Arcs card", () => {
  test(
    "two lines of discs in their states, what they leave out counted, and no control",
    async () => {
      const tugbankPath = mkTempTugbank();
      seedTugbankForLaunch(tugbankPath, { sourceTreePath: CHECKOUT });
      const app = await launchTugApp({
        testName: "at1041-folded-cycles-card",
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
          `document.querySelectorAll('[data-slot="cycles-card-cycle"] button.cycle-map-tile').length === ${LONG + 3 + 1}`,
          { timeoutMs: 15_000 },
        );
        const setFolded = async (folded: boolean): Promise<void> => {
          await app.evalJS(`(window.__tug.dispatchControlAction("set-card-folded",{cardId:"B",folded:${folded}}), null)`);
          await card.waitForCondition<boolean>(
            `document.querySelector("[data-card-host]").getAttribute("data-card-fold") === ${folded ? '"settled"' : "null"}`,
            { timeoutMs: 6000 },
          );
        };

        await card.evalJS(`(document.querySelector('[data-slot="cycles-card-scroll"]').scrollTop = 120, null)`);
        const open = await card.evalJS<Reading>(READ);
        expect([open.face, open.bar], "open").toEqual(["none", "visible"]);
        expect(open.top, "the card is scrolled").toBeGreaterThan(60);

        await setFolded(true);
        // The band is the folded card's once the pane has its folded height.
        await card.waitForCondition<boolean>(`document.querySelector(".tug-pane-content").clientHeight < 100`, { timeoutMs: 6000 });
        const folded = await card.evalJS<Reading>(READ);
        note("at1041 folded", JSON.stringify(folded));
        expect([folded.face, folded.bar, folded.map], "folded").toEqual(["flex", "hidden", "hidden"]);
        expect(folded.fills, "the face fills the band").toBe(true);
        expect(folded.controls, "nothing in it takes a press").toBe(0);
        expect(folded.outside, "all of it stands in the band").toEqual([]);
        expect(folded.lines.length).toBe(2);
        expect(folded.more).toBe("+1 more");
        for (const line of folded.lines) {
          const map = folded.maps[line.cycle]!;
          for (const [n, state] of Object.entries(line.discs)) expect(state, `${line.cycle} entry ${n}`).toBe(map[n]!);
          const left = line.counts.reduce((sum, n) => sum + n, 0);
          expect(Object.keys(line.discs).length + left, `${line.cycle} is all there`).toBe(Object.keys(map).length);
        }
        const long = folded.lines.find((line) => Object.keys(folded.maps[line.cycle]!).length === LONG)!;
        expect(long.counts.length, "the long one is cut at both ends").toBe(2);
        expect(long.discs[String(DROPPED + 1)], "and shows its first entry left to do").toBeDefined();

        await setFolded(false);
        const again = await card.evalJS<Reading>(READ);
        expect([again.face, again.bar, again.top], "unfolded").toEqual(["none", "visible", open.top]);

        // 6. The fold's and the unfold's own motion, each from rest.
        await wait(1000);
        await setFolded(true);
        await wait(1000);
        const band = (await carried(app)).band;
        await setFolded(false);
        await wait(1000);
        const { split } = await carried(app);
        note("at1041 carried", JSON.stringify({ band, split }));
        expect(band, "the fold carries the face").not.toBeNull();
        expect(band!.height, "all of it").toBeGreaterThan(60);
        expect(band!.restTop, "from the open card's bottom edge").toBeGreaterThan(400);
        expect(split, "the unfold cuts the face's picture").not.toBeNull();
        expect(split!.follows, "and leaves the open card where it stands").toBe(false);
        expect(split!.tailShift, "the face has left by the edge at the land").toBeCloseTo(split!.coverHeight - split!.splitY, 0);
      } finally {
        await app.close();
        rmTempTugbank(tugbankPath);
      }
    },
    TEST_TIMEOUT_MS,
  );
});
