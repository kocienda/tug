/**
 * AT1004: the full-size Cycles & Arcs card holds the cycles and the tile the
 * user chose, and holds the same ones after a relaunch.
 *
 *   1. A new card is on All Open and Titled: it draws both of the project's
 *      cycles, each with its whole map under a head naming it, every mark
 *      saying its words. A stub says them too, in the stubs' plane within the card.
 *   2. Choosing one cycle leaves the card on it alone, with no head, since the
 *      card is then that cycle. Its map is no wider than the card.
 *      Choosing Discs draws the same marks with no words.
 *   3. In a second launch, given back what the card saved, it opens on that
 *      one cycle, and the choice reads its name; and it opens on Discs.
 *   4. When that cycle closes it stays on the card, marked closed.
 *   5. All Open brings the other cycle back beside it, and Remove Closed takes
 *      the closed one out.
 *   6. All along, the title bar's three lines say what the card is on: the
 *      choice and the names with several, and with one its emblem, project and
 *      name, what its sketch wants, and how it stands. The three share one
 *      edge, beside the disc.
 *
 * @covers tugdeck/src/components/arcs/cycles-card.tsx
 * @covers tugdeck/src/components/arcs/cycles-card.css
 * @covers tugdeck/src/components/arcs/cycles-card-header.ts
 * @covers tugdeck/src/components/chrome/card-masthead.tsx
 * @covers tugdeck/src/components/tugways/cycle-surface/cycle-rail-emblem.tsx
 * @covers tugdeck/src/components/arcs/cycles-card-scope.ts
 * @covers tugdeck/src/lib/cycles-scope.ts
 * @covers tugdeck/src/components/arcs/cycles-card-registration.tsx
 * @covers tugdeck/src/components/arcs/cycle-hosting.tsx
 * @covers tugdeck/src/lib/cycles-card-id.ts
 * @covers tugdeck/src/components/tugways/cycle-surface/cycle-map.tsx
 * @covers tugdeck/src/components/tugways/cycle-surface/cycle-map.css
 * @covers tugdeck/src/components/tugways/cycle-surface/cycle-map-layout.ts
 * @covers tugdeck/src/components/tugways/cycle-surface/cycle-map-well.tsx
 * @covers tugdeck/src/components/tugways/tug-popup-button.tsx
 */

import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { realpathSync } from "node:fs";
import { basename, resolve } from "node:path";

import { launchTugApp, note, type App, type BodyApp } from "./_harness";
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
const TEST_TIMEOUT_MS = 180_000;

const SID = "a7c0d1ea-0000-4000-8000-000000001004";
const CHECKOUT = realpathSync(resolve(import.meta.dir, "..", ".."));
const CHOICE = '[data-testid="cycles-card-choice"]';
const TILE = '[data-testid="cycles-card-tile"]';
const MENU = '[data-testid="cycles-card-choice-menu"]';

let scratch: ArcScratchRepo | null = null;
let fixtureDir = "";
let chosenId = "";
let otherId = "";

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
    prefix: "at1004",
    checkout: CHECKOUT,
    files: {
      "briefs/first.md": "# First brief\n\nReady.\n",
      "briefs/second.md": "# Second brief\n\nWaits.\n",
      "briefs/other.md": "# Other brief\n\nThe other cycle.\n",
    },
  });
  fixtureDir = seedScratchSession(scratch.repo, SID);
  const cycle = (name: string, sketch: string): string => {
    const recorded = run(["sketch", "record"], sketch);
    const id = run(["cycle", "create", "--name", name]);
    run(["cycle", "add-sketch", id, recorded.split(/\s+/)[1] ?? ""]);
    return id;
  };
  chosenId = cycle("at1004-chosen", "# Sketch\n\nA cycle of two.\n");
  run(["cycle", "add-entry", chosenId, "--brief", "briefs/first.md", "--from", "A"]);
  run(["cycle", "add-entry", chosenId, "--brief", "briefs/second.md", "--wait", "1", "--from", "A"]);
  otherId = cycle("at1004-other", "# Sketch\n\nA cycle of one.\n");
  run(["cycle", "add-entry", otherId, "--brief", "briefs/other.md", "--from", "A"]);
  const stubs = ["the motion pass", "the docs pass", "the last pass", "the pass after it"];
  run(["brief", "stub", "briefs/other.md", ...stubs]);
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
        size: { width: 700, height: 640 },
        cardIds: ["B"],
        activeCardId: "B",
        title: "",
        acceptsFamilies: ["standard"],
      },
    ],
  };
}

interface Reading {
  choice: string;
  tile: string;
  cycles: {
    id: string;
    standing: string;
    headed: boolean;
    tiles: number;
    note: string | null;
    cut: boolean;
    /** The words each mark says beside its disc or letter. */
    words: string[];
    /** How much of the map is past the card's edge. */
    past: number;
    /** Every mark on a shelf stands within the card. */
    shelved: boolean;
  }[];
}

const READ = `(() => {
  const text = (el) => (el ? (el.textContent ?? "").trim() : null);
  return {
    choice: text(document.querySelector('${CHOICE}')) ?? "",
    tile: text(document.querySelector('${TILE} [data-state="on"]')) ?? "",
    cycles: Array.from(document.querySelectorAll('[data-slot="cycles-card-cycle"]')).map((el) => {
      const map = el.querySelector('[data-slot="cycle-map"]');
      return {
        id: el.getAttribute("data-cycle") ?? "",
        standing: el.getAttribute("data-standing") ?? "",
        headed: el.querySelector('[data-slot="cycles-card-head"]') !== null,
        tiles: el.querySelectorAll('.cycle-map-tile:not([data-standalone])').length,
        note: text(el.querySelector('[data-slot="cycles-card-note"]')),
        cut: map !== null && map.scrollHeight > map.clientHeight + 1,
        words: Array.from(el.querySelectorAll('[data-slot="cycle-map-mark-words"]')).map(text),
        past: map === null ? 0 : map.scrollWidth - map.clientWidth,
        shelved: map !== null && Array.from(map.querySelectorAll('.cycle-map-plane[data-stubs] .cycle-map-tile'))
          .every((mark) => mark.getBoundingClientRect().right <= map.getBoundingClientRect().right),
      };
    }),
  };
})()`;

interface Header {
  title: string;
  want: string;
  detail: string;
  /** The cycle's disc leads the title, and holds an emblem. */
  disc: boolean;
  /** How far the lower lines start from the title's edge. */
  offEdge: number;
  /** How far the disc's middle is from the title's. */
  offLine: number;
}

/** Wait for the title bar's lead line to read `title`, and read all three. */
async function header(card: BodyApp, title: string): Promise<Header> {
  const line = (part: string): string => `document.querySelector('[data-testid="card-masthead-${part}"]')`;
  await card.waitForCondition<boolean>(`${line("title")}?.textContent === ${JSON.stringify(title)}`, { timeoutMs: 5000 });
  return card.evalJS<Header>(`(() => {
    const title = ${line("title")}, want = ${line("description")}, detail = ${line("detail")};
    const disc = document.querySelector('[data-slot="card-masthead"] [data-slot="cycle-rail-emblem"]');
    const box = (el) => el.getBoundingClientRect();
    const mid = (el) => box(el).top + box(el).height / 2;
    return {
      title: title.textContent,
      want: want?.textContent ?? "",
      detail: detail?.textContent ?? "",
      disc: disc !== null && disc.querySelector("svg") !== null,
      offEdge: Math.max(...[want, detail].filter(Boolean).map((el) => Math.abs(box(el).left - box(title).left))),
      offLine: disc === null ? 0 : Math.abs(mid(disc) - mid(title)),
    };
  })()`);
}

async function until(card: BodyApp, condition: string): Promise<Reading> {
  await card.waitForCondition<boolean>(`(() => { const r = ${READ}; return ${condition}; })()`, { timeoutMs: 15_000 });
  return card.evalJS<Reading>(READ);
}

/** Open the choice and press the row reading `label`. */
async function choose(card: BodyApp, label: string): Promise<void> {
  await card.nativeClickAtElement(CHOICE);
  await card.waitForCondition<boolean>(`document.querySelector('${MENU}') !== null`, { timeoutMs: 5000 });
  const id = await card.evalJS<string | null>(
    `Array.from(document.querySelectorAll('${MENU} [data-item-id]')).find((el) => (el.textContent ?? "").trim() === ${JSON.stringify(label)})?.getAttribute("data-item-id") ?? null`,
  );
  expect(id, `the choice offers ${label}`).not.toBeNull();
  await card.nativeClickAtElement(`${MENU} [data-item-id="${id}"]`);
  await card.waitForCondition<boolean>(`document.querySelector('${MENU}') === null`, { timeoutMs: 5000 });
}

async function launch(tugbankPath: string, phase: string, cardStates?: Record<string, unknown>): Promise<App> {
  const app = await launchTugApp({
    testName: `at1004-cycles-deck-card-scope-${phase}`,
    env: { TUGBANK_PATH: tugbankPath, TUG_DATA_DIR: scratch?.dataRoot ?? "" },
  });
  await app.seedDeckState({
    state: deck(),
    focusCardId: "A",
    ...(cardStates !== undefined ? { cardStates } : {}),
  } as Parameters<App["seedDeckState"]>[0]);
  await app.waitForCondition<boolean>(
    `(typeof window.__tug !== "undefined") && window.__tug.assertHostRootRegistered("A")`,
    { timeoutMs: 30_000 },
  );
  await app.spawnSessionResume("A", { tugSessionId: SID, projectDir: scratch?.repo ?? "" });
  await app.awaitEngineReady("A", { timeoutMs: 30_000 });
  // The restore's gate covers the whole deck and takes every press until it goes.
  await restoreSettled(app, "A");
  return app;
}

describe.skipIf(!SHOULD_RUN)("AT1004: a full-size Cycles & Arcs card keeps the cycles it was put on", () => {
  test(
    "one cycle chosen is the one it opens on after a relaunch, and it stays there once closed",
    async () => {
      const tugbankPath = mkTempTugbank();
      seedTugbankForLaunch(tugbankPath, { sourceTreePath: CHECKOUT });
      try {
        let content: unknown;
        {
          const app = await launch(tugbankPath, "a");
          try {
            const card = app.body("B");
            const all = await until(card, `r.cycles.length === 2 && r.cycles.every((c) => c.tiles > 0)`);
            note("at1004 all open", JSON.stringify(all));
            expect(all.choice, "a new card is on all open cycles").toBe("All Open");
            expect(all.cycles.map((c) => c.id).sort()).toEqual([chosenId, otherId].sort());
            expect(all.cycles.every((c) => c.headed && c.standing === "open" && !c.cut), "each has a head and its whole map").toBe(true);
            expect(all.tile, "a new card is Titled").toBe("Titled");
            const other = all.cycles.find((c) => c.id === otherId);
            expect(other?.words.slice().sort()).toEqual(
              ["A cycle of one.", "Other brief", "the docs pass", "the last pass", "the motion pass", "the pass after it"].sort(),
            );
            expect(other?.shelved, "a stub stands where the card shows it").toBe(true);
            const several = await header(card, "All Open Cycles");
            note("at1004 header, all open", JSON.stringify(several));
            expect(several.want.split(", ").sort()).toEqual(["at1004-chosen", "at1004-other"]);
            expect(several.detail).toStartWith("0/3 landed · 4 stubs. Arc 1 of at1004-");
            expect(several.disc, "the card's own glyph leads").toBe(false);

            await choose(card, "at1004-chosen");
            const one = await until(card, `r.cycles.length === 1`);
            expect(one.cycles[0]).toMatchObject({ id: chosenId, headed: false, tiles: 2 });
            expect(one.choice).toBe("at1004-chosen");
            expect(one.cycles[0]?.words.slice().sort()).toEqual(["A cycle of two.", "First brief", "Second brief"]);
            expect(one.cycles[0]?.past, "a titled map fits the card").toBe(0);
            const single = await header(card, `${basename(scratch?.repo ?? "")}: at1004-chosen`);
            note("at1004 header, one", JSON.stringify(single));
            expect(single).toMatchObject({ want: "A cycle of two.", detail: "0/2 landed. Arc 1 is ready to start", disc: true });
            expect(single.offEdge, "the three lines share an edge").toBeLessThanOrEqual(1);
            expect(single.offLine, "the disc is on the title's line").toBeLessThanOrEqual(2);

            await card.nativeClickAtElement(`${TILE} [data-segment-value="discs"]`);
            const discs = await until(card, `r.tile === "Discs" && r.cycles[0].words.length === 0`);
            expect(discs.cycles[0], "the same marks, and the map fits").toMatchObject({ id: chosenId, tiles: 2, past: 0 });
            content = await card.evalJS<unknown>(
              `(() => { window.tugdeck.saveState(); return JSON.parse(JSON.stringify(window.__tug.getCardStateBag("B")?.content ?? null)); })()`,
            );
            note("at1004 saved", JSON.stringify(content));
          } finally {
            await app.close();
          }
        }
        {
          const app = await launch(tugbankPath, "b", { B: { content } });
          try {
            const card = app.body("B");
            const back = await until(card, `r.cycles.length > 0 && r.cycles.every((c) => c.tiles > 0)`);
            note("at1004 relaunched", JSON.stringify(back));
            expect(back.cycles.map((c) => c.id), "the one chosen, and no other").toEqual([chosenId]);
            expect(back.choice).toBe("at1004-chosen");
            expect(back.tile, "and the tile chosen").toBe("Discs");
            expect(back.cycles[0]?.words).toEqual([]);

            run(["cycle", "drop", chosenId, "--all"]);
            const closed = await until(card, `r.cycles.length === 1 && r.cycles[0].standing === "closed"`);
            note("at1004 closed", JSON.stringify(closed));
            expect(closed.cycles[0], "it stays, whole, and says it closed").toMatchObject({ id: chosenId, tiles: 2 });
            expect(closed.cycles[0]?.note).toStartWith("Closed ");
            const record = await header(card, `${basename(scratch?.repo ?? "")}: at1004-chosen`);
            expect(record.want, "a closed one still says what it was for").toBe("A cycle of two.");
            expect(record.detail).toContain(". Closed ");

            await choose(card, "All Open");
            const both = await until(card, `r.cycles.length === 2`);
            expect(both.cycles.map((c) => [c.id, c.standing])).toEqual([
              [chosenId, "closed"],
              [otherId, "open"],
            ]);
            await card.nativeClickAtElement('[data-slot="cycles-card-bar"] > button:last-child');
            const cleared = await until(card, `r.cycles.length === 1`);
            expect(cleared.cycles[0]?.id, "Remove Closed leaves the open one").toBe(otherId);
          } finally {
            await app.close();
          }
        }
      } finally {
        rmTempTugbank(tugbankPath);
      }
    },
    TEST_TIMEOUT_MS,
  );
});
