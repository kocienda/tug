/**
 * at0953-cycles-card-reorder.test.ts — the Cycles & Arcs card's open cycles
 * are carried by their headers into any order, and the order comes back at
 * relaunch with what is open.
 *
 * Two open cycles and a shelved one are written through `tugtool cycle` in a
 * scratch project by a spawned session, so the card draws `first`, `second`
 * and the Shelved section at its foot.
 *
 *   - A press on the top cycle's header, under the carry's threshold, folds
 *     it: the header is the handle and the toggle both.
 *   - The cycle under it, dragged by its header above the top one, carries
 *     its section, open as it was, to the top. The drop toggles nothing: the
 *     top cycle stays folded and the carried one stays open. Shelved stays at the foot.
 *   - A drag is never the only door. The folded cycle's `…` menu offers Move
 *     Up, which moves it back to the top; then Tab lands the keyboard on the
 *     card's accordion with its cursor on the top header, and ⌥↓ moves that section
 *     down again. Both write the same order a drop does.
 *   - The order is saved in the card's preserved state beside what is open:
 *     after a graceful quit, the card's bag on disk names the carried cycle
 *     first.
 *   - A relaunch seeded from that bag draws the carried cycle, the folded one,
 *     then Shelved, each as it was left.
 *
 * Driven by real mouse and key events: the arm, the carry, the swallowed
 * click, the menu, the key-view delegate and the store write are all
 * production.
 *
 * @covers tugdeck/src/components/arcs/arcs-open.ts
 * @covers tugdeck/src/components/tugways/block-reorder.ts
 * @covers tugdeck/src/components/tugways/cycle-surface/cycle-rail.tsx
 */

import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { realpathSync } from "node:fs";
import { resolve } from "node:path";

import { launchTugApp, note, type App, type BodyApp } from "./_harness";
import { kindBody } from "./_harness/card-reach";
import { mkSeededTugbank, rmTempTugbank, tugbankRead } from "./_harness/tugbank-helpers";
import {
  makeArcScratchRepo,
  rmArcScratchRepo,
  rmScratchSession,
  seedScratchSession,
  tugtool,
  type ArcScratchRepo,
} from "./arc-fixture";
import { restoreSettled } from "./overlay-fixture";
import { chooseCycleOption, cycleOptions, openCycleOptions, CYCLE_OPTIONS_MENU } from "./cycle-rail-options-fixture";

const SHOULD_RUN = process.env.TUGAPP_APP_TEST === "1";
const TEST_TIMEOUT_MS = 150_000;

const SID = "a7c0d1ea-0000-4000-8000-000000000953";
const SIDE = "left";
const ARCS_CARD = "D";

const OUTER = ".arcs-section .arcs-accordion > .tug-accordion-item";
const SECTION = (value: string): string => `${OUTER}[data-accordion-item-value="${value}"]`;
const TRIGGER = (value: string): string => `${SECTION(value)} > .tug-accordion-header .tug-accordion-trigger`;
const SURFACES = `.arcs-section [data-slot="cycle-surface"]`;

/** This checkout — the build under test. */
const CHECKOUT = realpathSync(resolve(import.meta.dir, "..", ".."));

let scratch: ArcScratchRepo | null = null;
let fixtureDir = "";
let first = "";
let second = "";
const projectDir = (): string => scratch?.repo ?? "";

const run = (args: string[], stdin?: string): string =>
  tugtool(args, {
    cwd: projectDir(),
    binaryRoot: scratch?.cli.binaryRoot,
    env: { ...scratch?.cli.env, TUG_SESSION_ID: SID },
    stdin,
  }).trim();

/** A cycle with one sketch and one entry. */
function makeCycle(name: string, brief: string): string {
  const id = run(["cycle", "create", "--name", name]);
  const recorded = run(["sketch", "record"], `# Sketch\n\n${name}: carry the section.\n`);
  run(["cycle", "add-sketch", id, recorded.split(/\s+/)[1] ?? ""]);
  run(["cycle", "add-entry", id, "--brief", brief, "--from", "A"]);
  return id;
}

beforeAll(() => {
  if (!SHOULD_RUN) return;
  scratch = makeArcScratchRepo({
    prefix: "at0953",
    checkout: CHECKOUT,
    files: { "briefs/b1.md": "# Brief 1\n", "briefs/b2.md": "# Brief 2\n", "briefs/b3.md": "# Brief 3\n" },
  });
  fixtureDir = seedScratchSession(projectDir(), SID);
  first = makeCycle("at0953 first", "briefs/b1.md");
  second = makeCycle("at0953 second", "briefs/b2.md");
  run(["cycle", "shelve", makeCycle("at0953 shelved", "briefs/b3.md")]);
});

afterAll(() => {
  if (!SHOULD_RUN) return;
  rmArcScratchRepo(scratch);
  rmScratchSession(fixtureDir);
});

/** A Session card on the deck and the Cycles & Arcs card alone on the left rail. */
function deckShape() {
  return {
    cards: [
      { id: "A", componentId: "session", title: "Session", closable: true },
      { id: ARCS_CARD, componentId: "dashes", title: "Arcs", closable: true },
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
      {
        id: "pArcs",
        position: { x: 0, y: 0 },
        size: { width: 420, height: 900 },
        cardIds: [ARCS_CARD],
        activeCardId: ARCS_CARD,
        title: "Arcs",
        acceptsFamilies: [],
      },
    ],
    activePaneId: "p1",
    imposition: {
      kind: "three-up",
      sidebars: { dashes: { side: SIDE } },
      rails: { [SIDE]: { order: ["dashes"], shares: { dashes: 1 } } },
    },
    hasFocus: true,
  };
}

interface Section {
  value: string;
  open: boolean;
}

/** The outer sections as drawn, in order, and whether each is open. */
const sections = (card: BodyApp): Promise<Section[]> =>
  card.evalJS<Section[]>(
    `Array.from(document.querySelectorAll(${JSON.stringify(OUTER)})).map((el) => ({
       value: el.getAttribute("data-accordion-item-value") || "",
       open: el.getAttribute("data-state") === "open",
     }))`,
  );

/** Launch, seed the deck (and the card's bag, on a relaunch), and wait for both cycles on the card. */
async function launch(tugbankPath: string, name: string, cardStates?: Record<string, unknown>): Promise<{ app: App; card: BodyApp }> {
  const app = await launchTugApp({
    testName: name,
    env: { TUGBANK_PATH: tugbankPath, TUG_DATA_DIR: scratch?.dataRoot ?? "" },
    persistInTestMode: true,
  });
  await app.seedDeckState({ state: deckShape(), focusCardId: "A", ...(cardStates !== undefined ? { cardStates } : {}) });
  await app.waitForCondition<boolean>(
    `(typeof window.__tug !== "undefined") && window.__tug.assertHostRootRegistered("A")`,
    { timeoutMs: 30_000 },
  );
  // A spawned session is what registers the scratch repo as a workspace, so
  // its cycles reach the card.
  await app.spawnSessionResume("A", { tugSessionId: SID, projectDir: projectDir() });
  await app.awaitEngineReady("A", { timeoutMs: 30_000 });
  await restoreSettled(app, "A");
  const card = kindBody(app, "dashes");
  await card.waitForCondition<boolean>(`document.querySelectorAll(${JSON.stringify(SURFACES)}).length === 2`, {
    timeoutMs: 30_000,
  });
  return { app, card };
}

/** The card's saved open state on disk: the bag's `arcs-open` component. */
function savedOpen(tugbankPath: string): { bag: unknown; order: string[] } {
  const onDisk = tugbankRead<{ components?: Record<string, unknown> }>(
    tugbankPath,
    "dev.tugapp.deck.cardstate",
    ARCS_CARD,
  );
  const components = onDisk?.value?.components ?? {};
  const key = Object.keys(components).find((k) => k === "arcs-open" || k.endsWith("/arcs-open"));
  const open = (key !== undefined ? components[key] : undefined) as { order?: unknown } | undefined;
  return { bag: onDisk?.value, order: Array.isArray(open?.order) ? (open.order as string[]) : [] };
}

describe.skipIf(!SHOULD_RUN)("AT0953: the Cycles & Arcs card's sections reorder by their headers", () => {
  test(
    "a press folds, a drag carries the open section to the top, and the order comes back at relaunch",
    async () => {
      const tugbankPath = mkSeededTugbank([]);
      // The top cycle and the one under it, in the projection's order.
      let a = "";
      let b = "";
      try {
        // ── Phase A: fold the top cycle by a press, carry the next above it, quit. ──
        {
          const { app, card } = await launch(tugbankPath, "at0953-cycles-card-reorder-A");
          try {
            const rest = await sections(card);
            note("at rest", JSON.stringify(rest));
            const values = rest.map((s) => s.value);
            expect(values.slice(0, 2).sort(), "the two cycles lead").toEqual([`cycle:${first}`, `cycle:${second}`].sort());
            expect(values[2], "Shelved stands at the foot").toBe("shelved");
            [a, b] = values;

            // A press under the threshold is still the header's toggle: fold the top cycle.
            await card.nativeClickAtElement(TRIGGER(a));
            await card.waitForCondition<boolean>(
              `document.querySelector(${JSON.stringify(SECTION(a))})?.getAttribute("data-state") === "closed"`,
              { timeoutMs: 5_000 },
            );

            // Carry the cycle under it by its header to the top cycle's top edge.
            const firstBounds = await card.getElementBounds(SECTION(a));
            await card.nativeDragElement(TRIGGER(b), {
              x: Math.round(firstBounds.x + firstBounds.width / 2),
              y: Math.round(firstBounds.y + 2),
            });
            await card.waitForCondition<boolean>(
              `document.querySelector(${JSON.stringify(OUTER)})?.getAttribute("data-accordion-item-value") === ${JSON.stringify(b)}`,
              { timeoutMs: 5_000 },
            );
            const dropped = await sections(card);
            note("after the drop", JSON.stringify(dropped));
            expect(dropped, "the carried cycle leads, still open; the folded one follows; Shelved stays at the foot").toEqual([
              { value: b, open: true },
              { value: a, open: false },
              { value: "shelved", open: false },
            ]);
            const carrying = await card.evalJS<boolean>(
              `document.querySelector('[data-tug-carrying], ${OUTER}[data-dragging]') !== null`,
            );
            expect(carrying, "the carry has ended").toBe(false);

            // ── The menu door: the folded cycle moves back up. ──
            note("step", "open the folded cycle's menu");
            await openCycleOptions(card, SECTION(a));
            const rows = (await cycleOptions(card)).map((o) => o.id);
            note("the folded cycle's menu", JSON.stringify(rows));
            expect(rows, "the menu offers Move Up and Move Down").toEqual(expect.arrayContaining(["move-up", "move-down"]));
            await app.nativeKey("Escape");
            await card.waitForCondition<boolean>(`document.querySelector(${JSON.stringify(CYCLE_OPTIONS_MENU)}) === null`, {
              timeoutMs: 5_000,
            });
            note("step", "choose Move Up");
            await chooseCycleOption(card, SECTION(a), "move-up");
            await card.waitForCondition<boolean>(
              `document.querySelector(${JSON.stringify(OUTER)})?.getAttribute("data-accordion-item-value") === ${JSON.stringify(a)}`,
              { timeoutMs: 5_000 },
            );
            expect(await sections(card), "Move Up puts the folded cycle back on top, each as it was").toEqual([
              { value: a, open: false },
              { value: b, open: true },
              { value: "shelved", open: false },
            ]);

            // ── The keyboard door: Tab lands on the card's accordion with its
            // cursor on the top header; ⌥↓ moves that section down. ──
            const onAccordion = `document.querySelector(".arcs-accordion[data-key-view-kbd]") !== null`;
            for (let i = 0; i < 4 && !(await card.evalJS<boolean>(onAccordion)); i += 1) {
              note("step", `Tab (focused card ${await app.evalJS<string | null>("window.__tug.getFocusedCardId()")})`);
              await app.nativeKey("Tab");
              await card.waitForCondition<boolean>(onAccordion, { timeoutMs: 1_000 }).catch(() => undefined);
            }
            expect(await card.evalJS<boolean>(onAccordion), "Tab reaches the card's accordion by keyboard").toBe(true);
            note("step", `⌥↓ on the cursor: ${await card.evalJS<string>(`(() => { const k = document.querySelector("[data-key-view-kbd]"); const c = document.querySelector(".arcs-accordion [data-key-cursor]"); return JSON.stringify({ keyView: k ? k.className : null, cursor: c ? c.getAttribute("data-accordion-value") : null }); })()`)}`);
            await app.nativeKey("ArrowDown", ["alt"]);
            await card.waitForCondition<boolean>(
              `document.querySelector(${JSON.stringify(OUTER)})?.getAttribute("data-accordion-item-value") === ${JSON.stringify(b)}`,
              { timeoutMs: 5_000 },
            );
            expect(await sections(card), "⌥↓ moves the cursor's section down one place").toEqual([
              { value: b, open: true },
              { value: a, open: false },
              { value: "shelved", open: false },
            ]);
          } finally {
            // Flushes every card's bag to the tugbank on disk.
            await app.quitGracefully();
          }
        }

        const saved = savedOpen(tugbankPath);
        note("saved order", JSON.stringify(saved.order));
        expect(saved.order.indexOf(b), "the bag names the carried cycle first").toBe(0);
        expect(saved.order.indexOf(a)).toBe(1);

        // ── Phase B: relaunch from the saved bag. ──
        {
          const { app, card } = await launch(tugbankPath, "at0953-cycles-card-reorder-B", { [ARCS_CARD]: saved.bag });
          try {
            await card.waitForCondition<boolean>(
              `document.querySelector(${JSON.stringify(OUTER)})?.getAttribute("data-accordion-item-value") === ${JSON.stringify(b)}`,
              { timeoutMs: 10_000 },
            );
            const relaunched = await sections(card);
            note("after relaunch", JSON.stringify(relaunched));
            expect(relaunched, "the order and what is open come back together").toEqual([
              { value: b, open: true },
              { value: a, open: false },
              { value: "shelved", open: false },
            ]);
          } finally {
            await app.quitGracefully();
          }
        }
      } finally {
        rmTempTugbank(tugbankPath);
      }
    },
    TEST_TIMEOUT_MS,
  );
});
