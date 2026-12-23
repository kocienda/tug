/**
 * at0951-cycle-arc-session-link.test.ts — on the Cycles & Arcs card, the
 * session running an arc is a link to the panel running it: a press on the
 * session's name in the arc's open line brings that session's card forward.
 *
 * The deck has two panes: the session card `A`, bound to an arc on a cycle's
 * second entry, and a label card `B` in front of it. What is read:
 *
 *   1. The arc's open line on the card names the session running it, and that
 *      name presses (`data-interactive`), because a card holds the session.
 *   2. A press on it focuses card `A`, away from `B`.
 *
 * The loop is real throughout: the cycle is written by `tugtool cycle`, the
 * arc by `tugtool arc create`, and the bind by `tugtool arc bind`, against a
 * scratch repository this file owns.
 *
 * @covers tugdeck/src/components/tugways/cycle-surface/cycle-parts.tsx
 * @covers tugdeck/src/components/tugways/cycle-surface/cycle-arc-line.tsx
 * @covers tugdeck/src/components/tugways/cards/session-identity.tsx
 * @covers tugdeck/src/components/tugways/cards/session-identity.css
 */

import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { realpathSync } from "node:fs";
import { resolve } from "node:path";

import { launchTugApp, note } from "./_harness";
import { kindBody } from "./_harness/card-reach";
import { restoreSettled } from "./overlay-fixture";
import {
  bindArc,
  createArc,
  makeArcScratchRepo,
  rmArcScratchRepo,
  rmScratchSession,
  seedScratchSession,
  tugtool,
  type ArcScratchRepo,
} from "./arc-fixture";

const SHOULD_RUN = process.env.TUGAPP_APP_TEST === "1";
const TEST_TIMEOUT_MS = 180_000;

const SID = "a7c0d1ea-0000-4000-8000-000000000951";
const ARC_NAME = "at0951-link";
const CYCLE_NAME = "at0951 cycle";

const SURFACE = '.arcs-section [data-slot="cycle-surface"]';
const TILE = `${SURFACE} [data-slot="cycle-map"] .cycle-map-tile[data-key="e2"]`;
/** The arc as it stands open on the map; its line under the map, as a running arc's, opens nothing. */
const ENTRY = `${SURFACE} [data-slot="cycle-map-under"] [data-slot="cycle-surface-asset"][data-asset="e2"]`;
const LINK = `${ENTRY} [data-slot="cycle-arc-open"] .cycle-arc-lockup[data-interactive="true"]`;

/** This checkout — the build under test. */
const CHECKOUT = realpathSync(resolve(import.meta.dir, "..", ".."));

let scratch: ArcScratchRepo | null = null;
let fixtureDir = "";
const projectDir = (): string => scratch?.repo ?? "";

const cycle = (...args: string[]): string =>
  tugtool(["cycle", ...args], {
    cwd: projectDir(),
    binaryRoot: scratch?.cli.binaryRoot,
    env: scratch?.cli.env,
  }).trim();

beforeAll(() => {
  if (!SHOULD_RUN) return;
  scratch = makeArcScratchRepo({
    prefix: "at0951",
    checkout: CHECKOUT,
    files: {
      "briefs/first.md": "# First brief\n\nAnother lane.\n",
      "briefs/second.md": "# Second brief\n\nThe lane the session card is bound to.\n",
    },
  });
  fixtureDir = seedScratchSession(projectDir(), SID);
  createArc(projectDir(), ARC_NAME, "at0951 fixture", scratch.cli);
  const id = cycle("create", "--name", CYCLE_NAME);
  // `sketch record` prints "sketch <id> v1 (minted)"; the id is its second word.
  const recorded = tugtool(["sketch", "record"], {
    cwd: projectDir(),
    binaryRoot: scratch.cli.binaryRoot,
    env: scratch.cli.env,
    stdin: "# Sketch\n\nGo from an arc to the panel running it.\n",
  }).trim();
  cycle("add-sketch", id, recorded.split(/\s+/)[1] ?? "");
  cycle("add-entry", id, "--brief", "briefs/first.md", "--from", "A");
  cycle("add-entry", id, "--brief", "briefs/second.md", "--from", "A");
  cycle("attach", id, "2", ARC_NAME);
});

afterAll(() => {
  if (!SHOULD_RUN) return;
  rmArcScratchRepo(scratch);
  rmScratchSession(fixtureDir);
});

/** The session card `A` beside a label card `B`, each in a pane of its own. */
function deckShape() {
  return {
    cards: [
      { id: "A", componentId: "session", title: "Session", closable: true },
      { id: "B", componentId: "gallery-label", title: "B", closable: true },
    ],
    panes: [
      {
        id: "pA",
        position: { x: 40, y: 40 },
        size: { width: 640, height: 560 },
        cardIds: ["A"],
        activeCardId: "A",
        title: "",
        acceptsFamilies: ["maker"],
      },
      {
        id: "pB",
        position: { x: 700, y: 40 },
        size: { width: 300, height: 200 },
        cardIds: ["B"],
        activeCardId: "B",
        title: "",
        acceptsFamilies: ["maker"],
      },
    ],
    activePaneId: "pA",
    hasFocus: true,
  };
}

describe.skipIf(!SHOULD_RUN)("AT0951: the session running an arc links to its panel", () => {
  test(
    "a press on the session in the arc's open line on the Cycles & Arcs card focuses its card",
    async () => {
      const app = await launchTugApp({
        testName: "at0951-cycle-arc-session-link",
        env: { TUG_DATA_DIR: scratch?.dataRoot ?? "" },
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
        bindArc(projectDir(), ARC_NAME, SID, { binaryRoot: CHECKOUT, env: scratch?.cli.env });

        await app.dispatchControlAction("toggle-arcs");
        const card = kindBody(app, "dashes");
        await card.waitForCondition<boolean>(`document.querySelector(${JSON.stringify(TILE)}) !== null`, {
          timeoutMs: 30_000,
        });
        // Open the arc's line, unless the card already holds it open.
        const open = await card.evalJS<boolean>(
          `document.querySelector(${JSON.stringify(ENTRY)})?.getAttribute("data-open") === "true"`,
        );
        if (!open) await card.click(TILE);
        await card.waitForCondition<boolean>(`document.querySelector(${JSON.stringify(LINK)}) !== null`, {
          timeoutMs: 30_000,
        });

        // Put the label card in front by its own title bar, so the press has
        // somewhere to move focus from.
        await app.body("B").click('[data-slot="tug-pane-title-bar"]');
        await app.expectFocusedCard("B", { timeoutMs: 5_000 });
        note("at0951 focused before", String(await app.getFocusedCardId()));

        await card.click(LINK);
        await app.expectFocusedCard("A", { timeoutMs: 5_000 });
        note("at0951 focused after", String(await app.getFocusedCardId()));
        expect(await app.getFocusedCardId(), "the press on the session brings its card forward").toBe("A");
      } finally {
        await app.close();
      }
    },
    TEST_TIMEOUT_MS,
  );
});
