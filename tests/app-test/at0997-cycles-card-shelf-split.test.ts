/**
 * at0997-cycles-card-shelf-split.test.ts — a section opened or closed on the
 * Cycles & Arcs card is carried by the host's picture cut where the section
 * stood, and its tail lands where the page draws it.
 *
 * A press that moves the card's frame is drawn by the host: a picture of the
 * card held at the press's start, split at the section, its head standing and
 * its tail riding the frame's moving edge (`useRailFit`, `BodyBeats.splitRide`).
 * The tail was once cut a fixed distance from the card's bottom, which is the
 * section's edge only when the card has the same blank room under its content
 * before and after the press. It almost never does: the card stands at its
 * rail's division until a press fits it. So opening a section showed the
 * picture's blank room over the rows being revealed, which then appeared from
 * the bottom up, and closing one carried some of the section's own rows up in
 * the tail, over the same rows in the head.
 *
 * The fixture is a card over Jots on the left rail with one open cycle and
 * eight shelved ones, at a third of the run, so the Shelved section opened
 * does not fit at the card's rest and closing it leaves room under it. For
 * each press the page's own reading of where the section's edge stood in the
 * picture, as a distance from the page's bottom, is held against the host's
 * split: the cover is cut there, and the tail travels by exactly the change
 * in the room under the content, so it lands on the section's solved edge.
 *
 * @family at0915-cycles-card
 * @covers tugdeck/src/components/arcs/use-rail-fit.ts
 * @covers tugdeck/src/lib/crossing-band.ts
 * @covers tugapp/Sources/BodyBeats.swift
 * @covers tugapp/Sources/BodyBeatsRunner.swift
 */

import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { realpathSync } from "node:fs";
import { resolve } from "node:path";

import { launchTugApp, note, type App, type BodyApp } from "./_harness";
import { kindBody } from "./_harness/card-reach";
import { mkSeededTugbank, rmTempTugbank } from "./_harness/tugbank-helpers";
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

const SID = "a7c0d1ea-0000-4000-8000-000000000997";
const SIDE = "left";
const CARD = ".arcs-section";
const SHELF = `${CARD} [data-slot="arcs-shelved"]`;
const HEAD = `${CARD} [data-slot="arcs-shelved-head"]`;
/** A reading this close, in CSS px, is the same edge. */
const EDGE_PX = 1.5;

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

function makeCycle(name: string, briefs: readonly string[]): string {
  const id = run(["cycle", "create", "--name", name]);
  const recorded = run(["sketch", "record"], `# Sketch\n\n${name}.\n`);
  run(["cycle", "add-sketch", id, recorded.split(/\s+/)[1] ?? ""]);
  for (const brief of briefs) run(["cycle", "add-entry", id, "--brief", brief, "--from", "A"]);
  return id;
}

beforeAll(() => {
  if (!SHOULD_RUN) return;
  scratch = makeArcScratchRepo({
    prefix: "at0997",
    checkout: CHECKOUT,
    files: Object.fromEntries(Array.from({ length: 10 }, (_, i) => [`briefs/b${i}.md`, `# Brief ${i}\n\nEntry ${i}.\n`])),
  });
  fixtureDir = seedScratchSession(projectDir(), SID);
  makeCycle("at0997 open", ["briefs/b0.md", "briefs/b1.md"]);
  for (let i = 0; i < 8; i++) run(["cycle", "shelve", makeCycle(`at0997 shelved ${i}`, [`briefs/b${i + 2}.md`])]);
});

afterAll(() => {
  if (!SHOULD_RUN) return;
  rmArcScratchRepo(scratch);
  rmScratchSession(fixtureDir);
});

/** A Session card on the deck and two cards on the left rail, the Arcs card over Jots at a third of the run. */
function deckShape() {
  const pane = (id: string, cardId: string, title: string) => ({
    id,
    position: { x: 0, y: 0 },
    size: { width: 420, height: 900 },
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
      rails: { [SIDE]: { order: ["dashes", "jots"], shares: { dashes: 1, jots: 2 } } },
    },
    hasFocus: true,
  };
}

/** The Shelved section's bottom, as a distance from the card's page bottom, in CSS px. */
async function shelfFromBottom(card: BodyApp): Promise<number> {
  return card.evalJS<number>(
    `(function () { const el = document.querySelector(${JSON.stringify(SHELF)}); return innerHeight - el.getBoundingClientRect().bottom; })()`,
  );
}

interface Split {
  splitY: number;
  follows: boolean;
  tailShift: number;
  coverHeight: number | null;
}

interface Crossing {
  planId: number;
  split: Split | null;
}

/** The Arcs card's last crossing as the host recorded it, and the points per CSS px of its page. */
async function lastCrossing(app: App, card: BodyApp): Promise<{ crossing: Crossing | null; scale: number }> {
  const bodies = (await app.bodies()) as unknown as Array<{
    cardId: string | null;
    crossing: Crossing | null;
    pageSize: { height: number };
  }>;
  const body = bodies.find((b) => b.cardId === "D");
  const inner = await card.evalJS<number>("innerHeight");
  return { crossing: body?.crossing ?? null, scale: body !== undefined && inner > 0 ? body.pageSize.height / inner : 1 };
}

/** Press the Shelved header and wait for the rail to stand still again. */
async function press(app: App, card: BodyApp, open: boolean): Promise<void> {
  await card.click(HEAD);
  await card.waitForCondition<boolean>(
    `document.querySelector(${JSON.stringify(SHELF)})?.hasAttribute("data-open") === ${open}`,
    { timeoutMs: 5_000 },
  );
  await app.waitForCondition<boolean>(`document.querySelector("[data-imposer-settling]") === null`, { timeoutMs: 8_000 });
  await new Promise<void>((r) => setTimeout(r, 400));
}

describe.skipIf(!SHOULD_RUN)("AT0997: a Shelved press is carried by a picture cut where the section stood", () => {
  test(
    "opening and closing the Shelved section cut the cover at its edge and land the tail on the page's",
    async () => {
      const tugbankPath = mkSeededTugbank([]);
      const app = await launchTugApp({
        testName: "at0997-cycles-card-shelf-split",
        env: { TUGBANK_PATH: tugbankPath, TUG_DATA_DIR: scratch?.dataRoot ?? "" },
      });
      try {
        await app.seedDeckState({ state: deckShape(), focusCardId: "A" });
        await app.waitForCondition<boolean>(
          `(typeof window.__tug !== "undefined") && window.__tug.assertHostRootRegistered("A")`,
          { timeoutMs: 30_000 },
        );
        await app.spawnSessionResume("A", { tugSessionId: SID, projectDir: projectDir() });
        await app.awaitEngineReady("A", { timeoutMs: 30_000 });
        await restoreSettled(app, "A");
        const card = kindBody(app, "dashes");
        await card.waitForCondition<boolean>(`document.querySelector(${JSON.stringify(HEAD)}) !== null`, { timeoutMs: 30_000 });
        await app.waitForCondition<boolean>(`document.querySelector("[data-imposer-settling]") === null`, { timeoutMs: 8_000 });

        for (const open of [true, false]) {
          const label = open ? "open" : "close";
          const before = await lastCrossing(app, card);
          const stood = await shelfFromBottom(card);
          await press(app, card, open);
          const landed = await shelfFromBottom(card);
          const { crossing, scale } = await lastCrossing(app, card);
          note(`at0997 ${label}`, JSON.stringify({ stood, landed, scale, crossing }));
          expect(crossing?.planId, `${label}: the press was carried by a crossing of its own`).not.toBe(before.crossing?.planId);
          const split = crossing?.split ?? null;
          expect(split, `${label}: the crossing split the card's picture`).not.toBeNull();
          if (split === null || split.coverHeight === null) continue;
          expect(split.follows, `${label}: the card's content does not follow its bottom`).toBe(false);
          // The cut: the section's edge in the picture, from the cover's bottom.
          expect(
            Math.abs((split.coverHeight - split.splitY) / scale - stood),
            `${label}: the cover is cut where the section's edge stood in the picture`,
          ).toBeLessThanOrEqual(EDGE_PX);
          // The land: the tail's rows travel by the change in the room under
          // the content, so the cut lands where the solved page draws the edge.
          expect(
            Math.abs(split.tailShift / scale - (stood - landed)),
            `${label}: the tail lands on the section's edge in the solved page`,
          ).toBeLessThanOrEqual(EDGE_PX);
        }
      } finally {
        await app.close();
        rmTempTugbank(tugbankPath);
      }
    },
    TEST_TIMEOUT_MS,
  );
});
