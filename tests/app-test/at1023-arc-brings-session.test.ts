/**
 * at1023-arc-brings-session.test.ts — opening an arc in the Cycles & Arcs
 * sidebar card brings its session to the user.
 *
 * On one launch: the session card `A`, bound to the arc on a cycle's second
 * entry, stands beside the label cards `B` and `C`. The cycle's first entry
 * has no arc, so no session. Every press is a trusted one on a tile of the
 * map, and what is read is the deck.
 *
 *   1. **A click** opens the arc, raises `A` and gives it the keyboard.
 *   2. **A click that closes it** moves nothing.
 *   3. **A key that opens it** brings `A` forward and leaves the keyboard in
 *      the sidebar card.
 *   4. **In bullseye a click** puts `A` in the center in place of `B`, with
 *      one settle, and bullseye holds. So does a key, with the keyboard still
 *      in the sidebar card.
 *   5. **An arc with no session** opens and moves nothing, bullseye included.
 *   6. **From another workspace in bullseye** a click goes to the session's
 *      workspace, where it stands in the center from the first; the workspace
 *      left behind comes back out of bullseye.
 *
 * @covers tugdeck/src/components/tugways/cycle-surface/cycle-follow.ts
 * @covers tugdeck/src/components/tugways/cycle-surface/cycle-map.tsx
 * @covers tugdeck/src/components/tugways/cycle-surface/cycle-rail.tsx
 * @covers tugdeck/src/lib/session-open.ts
 * @covers tugdeck/src/lib/raise-beneath.ts
 * @covers tugdeck/src/lib/activation-policy.ts
 */

import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { realpathSync } from "node:fs";
import { resolve } from "node:path";

import { launchTugApp, note, type App } from "./_harness";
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

const SID = "a7c0d1ea-0000-4000-8000-000000001023";
const ARC_NAME = "at1023-bring";

const tileOf = (n: number): string =>
  `.arcs-section [data-slot="cycle-surface"] [data-slot="cycle-map"] .cycle-map-tile[data-key="e${n}"]`;

/** Long enough for a settle, and an arc's opening or closing, to finish. */
const AFTER_LAND_MS = 450;
const wait = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms));

/** This checkout, the build under test. */
const CHECKOUT = realpathSync(resolve(import.meta.dir, "..", ".."));

let scratch: ArcScratchRepo | null = null;
let fixtureDir = "";
const projectDir = (): string => scratch?.repo ?? "";

beforeAll(() => {
  if (!SHOULD_RUN) return;
  scratch = makeArcScratchRepo({
    prefix: "at1023",
    checkout: CHECKOUT,
    files: {
      "briefs/first.md": "# First brief\n\nNobody runs this one.\n",
      "briefs/second.md": "# Second brief\n\nThe lane the session card is bound to.\n",
    },
  });
  const run = (args: string[], stdin?: string): string =>
    tugtool(args, {
      cwd: projectDir(),
      binaryRoot: scratch?.cli.binaryRoot,
      env: scratch?.cli.env,
      ...(stdin !== undefined ? { stdin } : {}),
    }).trim();
  fixtureDir = seedScratchSession(projectDir(), SID);
  createArc(projectDir(), ARC_NAME, "at1023 fixture", scratch.cli);
  const id = run(["cycle", "create", "--name", "at1023 cycle"]);
  // `sketch record` prints "sketch <id> v1 (minted)"; the id is its second word.
  const recorded = run(["sketch", "record"], "# Sketch\n\nSwitch sessions from the map.\n");
  run(["cycle", "add-sketch", id, recorded.split(/\s+/)[1] ?? ""]);
  run(["cycle", "add-entry", id, "--brief", "briefs/first.md", "--from", "A"]);
  run(["cycle", "add-entry", id, "--brief", "briefs/second.md", "--from", "A"]);
  run(["cycle", "attach", id, "2", ARC_NAME]);
});

afterAll(() => {
  if (!SHOULD_RUN) return;
  rmArcScratchRepo(scratch);
  rmScratchSession(fixtureDir);
});

/** `A`, `B` and `C`, each in a slot of its own. */
function deckShape() {
  const pane = (id: string, cardId: string, slot: number) => ({
    id,
    position: { x: 40 + slot * 420, y: 40 },
    size: { width: 400, height: 600 },
    cardIds: [cardId],
    activeCardId: cardId,
    title: "",
    acceptsFamilies: ["maker"],
    slot,
  });
  const label = (id: string) => ({ id, componentId: "gallery-label", title: id, closable: true });
  return {
    cards: [{ id: "A", componentId: "session", title: "Session", closable: true }, label("B"), label("C")],
    panes: [pane("pA", "A", 0), pane("pB", "B", 1), pane("pC", "C", 2)],
    activePaneId: "pA",
    imposition: { kind: "three-up", sidebars: {} },
    hasFocus: true,
  };
}

interface Deck {
  /** The first responder. */
  focus: string | null;
  /** The pane drawn in bullseye in the shown workspace. */
  center: string | null;
  /** The panes of the shown workspace's cards, back to front. */
  order: string[];
  space: string;
}

const readDeck = (app: App): Promise<Deck> =>
  app.evalJS<Deck>(`(function () {
    var state = window.tugdeck.diag.getDeckState();
    var ids = state.panes.map(function (p) { return p.id; });
    var center = Array.prototype.map.call(document.querySelectorAll(".tug-pane[data-bullseye]"), function (el) {
      return el.getAttribute("data-pane-id");
    }).filter(function (id) { return ids.indexOf(id) !== -1; });
    return {
      focus: window.__tug.getActiveCardId(),
      center: center[0] || null,
      order: ids.filter(function (id) { return /^p[ABC]$/.test(id); }),
      space: window.tugdeck.diag.getSpaces().activeSpaceId,
    };
  })()`);

/** How many settles since `mark` moved a pane. */
async function settlesSince(app: App, mark: number): Promise<number> {
  const events = (await app.getDeckTrace({ since: mark })) as unknown as readonly {
    kind: string;
    outcome?: string;
    panes?: number;
  }[];
  return events.filter((e) => e.kind === "settle-arm" && e.outcome === "carried" && (e.panes ?? 0) > 0).length;
}

describe.skipIf(!SHOULD_RUN)("at1023 — opening an arc brings its session", () => {
  test(
    "a click hands it the keyboard, a key does not, and bullseye swaps its card in one motion",
    async () => {
      const app = await launchTugApp({
        testName: "at1023-arc-brings-session",
        env: { TUG_DATA_DIR: scratch?.dataRoot ?? "" },
      });
      try {
        await app.seedDeckState({ state: deckShape() as never, focusCardId: "A" });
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
        // The tile says it will front a card once the page knows one holds
        // its arc's session.
        await card.waitForCondition<boolean>(
          `document.querySelector(${JSON.stringify(`${tileOf(2)}[data-no-activate]`)}) !== null`,
          { timeoutMs: 15_000 },
        );
        const sidebar = await app.evalJS<string>(
          `window.tugdeck.diag.getDeckState().cards.filter(function (c) { return c.componentId === "dashes"; })[0].id`,
        );
        await app.evalJS<null>(`(window.__deckTrace.enable(true), null)`);
        await wait(AFTER_LAND_MS);

        const isOpen = (n: number): Promise<boolean> =>
          card.evalJS<boolean>(
            `document.querySelector(${JSON.stringify(tileOf(n))}).getAttribute("aria-expanded") === "true"`,
          );
        const click = async (n: number): Promise<void> => {
          await card.nativeClickAtElement(tileOf(n));
          await wait(AFTER_LAND_MS);
        };
        /**
         * Walk the keyboard to entry `n`'s tile and press it: Tab to the
         * card's accordion, Return into the cycle's section, then Tab along
         * its marks.
         */
        const pressByKey = async (n: number): Promise<void> => {
          const at = (): Promise<string> =>
            card.evalJS<string>(`(function () {
              var el = document.querySelector("[data-key-view]");
              if (el === null) return "none";
              if (el.matches(${JSON.stringify(tileOf(n))})) return "tile";
              return el.matches(".arcs-accordion") ? "accordion" : (el.getAttribute("aria-label") || el.className);
            })()`);
          const walked: string[] = [];
          for (let i = 0; i < 24; i += 1) {
            const now = await at();
            walked.push(now);
            if (now === "tile") break;
            // Each key is read once the key view has left the stop it was on:
            // a read before the move would send a second Return, which presses
            // the first mark.
            await card.evalJS<null>(`((window.__at1023Was = document.querySelector("[data-key-view]")), null)`);
            await app.nativeKey(now === "accordion" ? "Enter" : "Tab");
            await card.waitForCondition<boolean>(
              `document.querySelector("[data-key-view]") !== window.__at1023Was`,
              { timeoutMs: 4_000 },
            );
          }
          note(`at1023 walked to e${n}: ${walked.join(" > ")}`);
          expect(walked.at(-1), "the keyboard reaches the tile").toBe("tile");
          await app.nativeKey("Enter");
          await wait(AFTER_LAND_MS);
        };
        /** Entry 2 closed, by a click of its own. */
        const closeArc = async (): Promise<void> => {
          if (await isOpen(2)) await click(2);
          expect(await isOpen(2), "the arc is closed").toBe(false);
        };
        const front = async (cardId: string): Promise<void> => {
          await app.evalJS<null>(`(window.__tug.activateCard(${JSON.stringify(cardId)}), null)`);
          await wait(100);
        };
        const bullseye = async (cardId: string, paneId: string): Promise<void> => {
          await front(cardId);
          if ((await readDeck(app)).center !== paneId) await app.dispatchControlAction("set-bullseye", { paneId });
          await wait(AFTER_LAND_MS);
          expect((await readDeck(app)).center, `${cardId} stands in the center`).toBe(paneId);
        };

        // ---- 1. A click. ----
        await front("B");
        await click(2);
        const clicked = await readDeck(app);
        note(`at1023 clicked: ${JSON.stringify(clicked)}`);
        expect(await isOpen(2), "the arc opened").toBe(true);
        expect(clicked.focus, "its session has the keyboard").toBe("A");
        expect(clicked.order.at(-1), "and stands in front").toBe("pA");

        // ---- 2. The click that closes it. ----
        await front("B");
        await click(2);
        const closed = await readDeck(app);
        note(`at1023 closed: ${JSON.stringify(closed)}`);
        expect(await isOpen(2)).toBe(false);
        expect(closed.focus, "the press landed in the sidebar card").toBe(sidebar);
        expect(closed.order.at(-1), "and raised nothing").toBe("pB");

        // ---- 3. A key. ----
        await pressByKey(2);
        const keyed = await readDeck(app);
        note(`at1023 keyed: ${JSON.stringify(keyed)}`);
        expect(await isOpen(2), "the key opened the arc").toBe(true);
        expect(keyed.focus, "the keyboard stays in the sidebar card").toBe(sidebar);
        expect(keyed.order.at(-1), "its session came forward").toBe("pA");

        // ---- 4. In bullseye: a click, then a key. ----
        await closeArc();
        await bullseye("B", "pB");
        const mark = await app.markDeckTrace();
        await click(2);
        const swapped = await readDeck(app);
        const settles = await settlesSince(app, mark);
        note(`at1023 swapped: ${JSON.stringify(swapped)}; settles ${settles}`);
        expect(swapped.center, "the session took the center").toBe("pA");
        expect(swapped.focus).toBe("A");
        expect(settles, "in one motion").toBe(1);

        await closeArc();
        await bullseye("B", "pB");
        await card.nativeClickAtElement(tileOf(1));
        await wait(AFTER_LAND_MS);

        // ---- 5. An arc with no session: B is still in the center. ----
        const still = await readDeck(app);
        note(`at1023 still: ${JSON.stringify(still)}`);
        expect(await isOpen(1), "the arc opened").toBe(true);
        expect(still.center, "and nothing moved").toBe("pB");
        expect(still.focus).toBe(sidebar);

        await pressByKey(2);
        const keyedIn = await readDeck(app);
        note(`at1023 keyed in bullseye: ${JSON.stringify(keyedIn)}`);
        expect(await isOpen(2), "the key opened the arc").toBe(true);
        expect(keyedIn.center, "the session took the center").toBe("pA");
        expect(keyedIn.focus, "the keyboard stays in the sidebar card").toBe(sidebar);

        // ---- 6. From another workspace. ----
        await closeArc();
        const home = keyedIn.space;
        const away = await app.evalJS<string>(`window.tugdeck.lab.createSpace()`);
        await app.evalJS<null>(
          `(window.tugdeck.lab.dispatch("activate-space", { spaceId: ${JSON.stringify(home)} }), null)`,
        );
        await wait(200);
        await app.evalJS<null>(
          `(window.tugdeck.lab.moveCardToSpace("C", ${JSON.stringify(away)}), null)`,
        );
        await app.evalJS<null>(
          `(window.tugdeck.lab.dispatch("activate-space", { spaceId: ${JSON.stringify(away)} }), null)`,
        );
        await wait(AFTER_LAND_MS);
        await bullseye("C", "pC");
        await card.nativeClickAtElement(tileOf(2));
        await app.waitForCondition<boolean>(
          `window.tugdeck.diag.getSpaces().activeSpaceId === ${JSON.stringify(home)}`,
          { timeoutMs: 5_000 },
        );
        const arrived = await readDeck(app);
        await wait(AFTER_LAND_MS);
        const landed = await readDeck(app);
        note(`at1023 arrived: ${JSON.stringify(arrived)}; landed ${JSON.stringify(landed)}`);
        expect(landed.focus).toBe("A");
        expect(landed.center, "it arrives in the center").toBe("pA");
        await app.evalJS<null>(
          `(window.tugdeck.lab.dispatch("activate-space", { spaceId: ${JSON.stringify(away)} }), null)`,
        );
        await wait(AFTER_LAND_MS);
        expect((await readDeck(app)).center, "the workspace left behind dropped bullseye").toBeNull();
      } finally {
        await app.close();
      }
    },
    TEST_TIMEOUT_MS,
  );
});
