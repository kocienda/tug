/**
 * at0928-cycle-arc-divider.test.ts — the divider between an open arc's steps
 * and its panel on the Session card's cycle shade, and the card's memory of
 * where it was left.
 *
 * The cycle is the one `at0898` makes: one sketch, three entries, the first
 * carried by the arc the session is bound to, which is running and so rises
 * open. The card is wide enough for the shade to stand the arc's links in a
 * panel beside its steps. What is read:
 *
 *   1. The open arc stands beside: a divider between the steps and the
 *      panel, a focusable vertical separator, and the panel as wide as its
 *      contents, and the verbs in the shade's pinned foot under both, at
 *      least the opening's whole width. Nothing is kept for the card at
 *      mount.
 *   2. Dragged toward the steps, the divider widens the panel, and on
 *      release the panel's share is kept for this card, beside the shade's
 *      height and under a key of its own; the shade's height is untouched.
 *   3. The divider is a stop in the shade's focus walk: the press leaves the
 *      key view on it (Tab reaches it otherwise), and Left Arrow there grows
 *      the panel a step, and the step is kept.
 *   4. The shade lowered and raised again, the arc opens with the panel at
 *      the share the card kept.
 *   5. A double press gives the panel back its own width, and the card keeps
 *      nothing again.
 *
 * @covers tugdeck/src/components/tugways/cycle-surface/cycle-arc-line.tsx
 * @covers tugdeck/src/components/tugways/cycle-surface/cycle-arc-line.css
 * @covers tugdeck/src/components/tugways/cycle-surface/cycle-arc-split.ts
 * @covers tugdeck/src/components/tugways/cycle-surface/cycle-mapped.tsx
 */

import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { realpathSync } from "node:fs";
import { resolve } from "node:path";

import { launchTugApp, note, type App } from "./_harness";
import { sessionCardShape } from "./_harness/shapes";
import { restoreSettled } from "./overlay-fixture";
import { mkTempTugbank, rmTempTugbank, seedTugbankForLaunch } from "./_harness/tugbank-helpers";
import {
  bindArc,
  createArc,
  makeArcScratchRepo,
  recordStampedPlan,
  rmArcScratchRepo,
  rmScratchSession,
  seedScratchSession,
  tugtool,
  type ArcScratchRepo,
} from "./arc-fixture";

const SHOULD_RUN = process.env.TUGAPP_APP_TEST === "1";
const TEST_TIMEOUT_MS = 180_000;

const SID = "a7c0d1ea-0000-4000-8000-000000000928";
const ARC_NAME = "at0928-first";
const CYCLE_NAME = "at0928 cycle";

const DOMAIN = "dev.tugapp.dev.shade-height";
const SPLIT_KEY = "cycle-arc-split:A";
const HEIGHT_KEY = "cycle-shade:A";

const CARD = '[data-card-id="A"]';
const SHADE = `${CARD} [data-slot="session-arc-shade"]`;
const BODY = `${SHADE} [data-slot="session-cycle-shade"]`;
const LIST = `${BODY} [data-slot="cycle-surface-list"]`;
const OPEN = `${LIST} [data-slot="cycle-arc-open"]`;
const DIVIDER = `${OPEN} [data-slot="cycle-arc-divider"]`;
const VERBS = `${BODY} [data-slot="cycle-shade-foot"] [data-slot="cycle-arc-verbs"]`;
const CELL = `${CARD} [data-slot="tug-status-cell"][data-priority="arc"]`;

/** How far the drag moves the divider toward the steps, in CSS px. */
const DRAG_PX = 120;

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
    prefix: "at0928",
    checkout: CHECKOUT,
    files: {
      "briefs/first.md": "# First brief\n\nThe entry the session is working.\n",
      "briefs/second.md": "# Second brief\n\nWaits on the first.\n",
      "briefs/third.md": "# Third brief\n\nWaits on the first.\n",
    },
  });
  fixtureDir = seedScratchSession(projectDir(), SID);
  const arc = createArc(projectDir(), ARC_NAME, "at0928 fixture", scratch.cli);
  recordStampedPlan(projectDir(), ARC_NAME, arc.worktree, { ...scratch.cli, rows: 3 });
  const id = cycle("create", "--name", CYCLE_NAME);
  const recorded = tugtool(["sketch", "record"], {
    cwd: projectDir(),
    binaryRoot: scratch.cli.binaryRoot,
    env: scratch.cli.env,
    stdin: "# Sketch\n\nShow the cycle the session works in.\n",
  }).trim();
  cycle("add-sketch", id, recorded.split(/\s+/)[1] ?? "");
  cycle("add-entry", id, "--brief", "briefs/first.md", "--from", "A");
  cycle("add-entry", id, "--brief", "briefs/second.md", "--wait", "1", "--from", "A");
  cycle("add-entry", id, "--brief", "briefs/third.md", "--wait", "1", "--from", "A");
  cycle("attach", id, "1", ARC_NAME);
});

afterAll(() => {
  if (!SHOULD_RUN) return;
  rmArcScratchRepo(scratch);
  rmScratchSession(fixtureDir);
});

interface Room {
  /** The divider's computed display, `none` when the panel does not stand. */
  display: string;
  role: string | null;
  orientation: string | null;
  tabIndex: number;
  valueNow: string | null;
  split: string | null;
  /** The panel's share of the room, as laid out. */
  share: number;
  footWidth: number;
  /** What the card keeps: the divider's share and the shade's height. */
  kept: number | null;
  height: number | null;
  /** How far the verbs' row stands under the lower of the two columns, in px. */
  verbsBelow: number;
  /** The verbs' row's share of the room's width. */
  verbsShare: number;
}

const room = (app: App): Promise<Room> =>
  app.body("A").evalJS<Room>(
    `(() => {
       const divider = document.querySelector(${JSON.stringify(DIVIDER)});
       const room = divider.parentElement;
       const foot = room.querySelector(':scope > [data-slot="cycle-arc-foot"] > [data-slot="cycle-arc-about"]');
       const kept = (key) => {
         const v = window.__tug.getTugbankValue(${JSON.stringify(DOMAIN)}, key);
         return v === null ? null : v.value;
       };
       const width = room.getBoundingClientRect().width;
       const verbs = document.querySelector(${JSON.stringify(VERBS)}).getBoundingClientRect();
       const main = room.querySelector(':scope > .tug-cycle-arc-main').getBoundingClientRect();
       return {
         display: getComputedStyle(divider).display,
         role: divider.getAttribute("role"),
         orientation: divider.getAttribute("aria-orientation"),
         tabIndex: divider.tabIndex,
         valueNow: divider.getAttribute("aria-valuenow"),
         split: room.getAttribute("data-split"),
         share: foot.getBoundingClientRect().width / width,
         footWidth: foot.getBoundingClientRect().width,
         kept: kept(${JSON.stringify(SPLIT_KEY)}),
         height: kept(${JSON.stringify(HEIGHT_KEY)}),
         verbsBelow: verbs.top - Math.max(main.bottom, foot.getBoundingClientRect().bottom),
         verbsShare: verbs.width / width,
       };
     })()`,
  );

/** Raised, at rest, with the session's arc open and its divider laid out. */
const raisedOpen = (app: App): Promise<boolean> =>
  app.body("A").waitForCondition<boolean>(
    `(() => {
       const shade = document.querySelector(${JSON.stringify(SHADE)});
       if (shade?.getAttribute("data-raised") !== "true") return false;
       const divider = document.querySelector(${JSON.stringify(DIVIDER)});
       if (divider === null || getComputedStyle(divider).display === "none") return false;
       return shade.getAnimations().length === 0 && getComputedStyle(shade).transform === "none";
     })()`,
    { timeoutMs: 10_000 },
  );

describe.skipIf(!SHOULD_RUN)("AT0928: the divider in the shade's open arc", () => {
  test(
    "moves with the pointer and the arrow keys, is kept for the card, and comes back on the next rise",
    async () => {
      const tugbankPath = mkTempTugbank();
      seedTugbankForLaunch(tugbankPath, { sourceTreePath: CHECKOUT });
      const app = await launchTugApp({
        testName: "at0928-cycle-arc-divider",
        env: { TUGBANK_PATH: tugbankPath, TUG_DATA_DIR: scratch?.dataRoot ?? "" },
      });
      try {
        await app.seedDeckState({ state: sessionCardShape({ width: 1100, height: 1000 }), focusCardId: "A" });
        await app.waitForCondition<boolean>(
          `(typeof window.__tug !== "undefined") && window.__tug.assertHostRootRegistered("A")`,
          { timeoutMs: 30_000 },
        );
        await app.spawnSessionResume("A", { tugSessionId: SID, projectDir: projectDir() });
        await app.awaitEngineReady("A", { timeoutMs: 30_000 });
        await restoreSettled(app, "A");
        bindArc(projectDir(), ARC_NAME, SID, { binaryRoot: CHECKOUT, env: scratch?.cli.env });
        await app.body("A").waitForCondition<boolean>(`document.querySelector(${JSON.stringify(CELL)}) !== null`, {
          timeoutMs: 30_000,
        });

        // 1. Beside, with the panel at its own width and nothing kept.
        await app.body("A").click(CELL);
        await raisedOpen(app);
        const rest = await room(app);
        note("at0928 rest", JSON.stringify(rest));
        expect(rest.display, "the divider stands between the steps and the panel").not.toBe("none");
        expect(rest.role, "it is a separator").toBe("separator");
        expect(rest.orientation, "a vertical one").toBe("vertical");
        expect(rest.tabIndex, "and a focus stop").toBe(0);
        expect(rest.valueNow, "it says where it stands").not.toBeNull();
        expect(rest.split, "until it is moved, the panel is as wide as its contents").toBeNull();
        expect(rest.share, "which is no more than 45% of the opening").toBeLessThanOrEqual(0.45 + 0.005);
        expect(rest.kept, "nothing is kept for the card at mount").toBeNull();
        expect(rest.verbsBelow, "the verbs stand in the foot, under both columns").toBeGreaterThanOrEqual(0);
        expect(rest.verbsShare, "at least the opening's whole width").toBeGreaterThan(0.99);

        // 2. Dragged toward the steps: the panel widens, and its share is kept.
        const box = await app.body("A").getElementBounds(DIVIDER);
        const to = { x: Math.round(box.x + box.width / 2) - DRAG_PX, y: Math.round(box.y + box.height / 2) };
        await app.body("A").nativeDragElement(DIVIDER, to);
        await app.body("A").waitForCondition<boolean>(
          `window.__tug.getTugbankValue(${JSON.stringify(DOMAIN)}, ${JSON.stringify(SPLIT_KEY)}) !== null`,
          { timeoutMs: 8_000 },
        );
        const dragged = await room(app);
        note("at0928 dragged", JSON.stringify(dragged));
        expect(dragged.split, "the room carries the share").toBe("set");
        expect(dragged.footWidth - rest.footWidth, "the panel widened by about the drag").toBeGreaterThan(DRAG_PX / 2);
        expect(dragged.kept, "the share is kept for the card").not.toBeNull();
        expect(Math.abs(dragged.share - (dragged.kept ?? 0)), "the panel stands at the share kept").toBeLessThan(0.02);
        expect(dragged.height, "the shade's height is not touched").toBeNull();

        // 3. The key view on the divider (the press put it there; Tab reaches
        //    it otherwise), Left Arrow grows the panel a step.
        const onDivider = (): Promise<boolean> =>
          app.body("A").evalJS<boolean>(`document.querySelector(${JSON.stringify(DIVIDER)})?.hasAttribute("data-key-view") ?? false`);
        const walked: string[] = [];
        for (let i = 0; i < 16 && !(await onDivider()); i += 1) {
          await app.nativeKey("Tab");
          walked.push(
            await app.body("A").evalJS<string>(`document.querySelector("[data-key-view]")?.getAttribute("aria-label") ?? ""`),
          );
        }
        note("at0928 Tab to the divider", JSON.stringify(walked));
        expect(await onDivider(), "the key view is on the divider").toBe(true);
        await app.nativeKey("ArrowLeft");
        await app.body("A").waitForCondition<boolean>(
          `(() => {
             const v = window.__tug.getTugbankValue(${JSON.stringify(DOMAIN)}, ${JSON.stringify(SPLIT_KEY)});
             return v !== null && Math.abs(v.value - ${dragged.kept ?? 0} - 0.05) < 0.001;
           })()`,
          { timeoutMs: 8_000 },
        );
        const stepped = await room(app);
        note("at0928 stepped", JSON.stringify(stepped));
        expect(stepped.footWidth, "the panel grew").toBeGreaterThan(dragged.footWidth);

        // 4. Lowered and raised again, the panel stands at the kept share.
        await app.body("A").click(CELL);
        await app.body("A").waitForCondition<boolean>(
          `(() => {
             const shade = document.querySelector(${JSON.stringify(SHADE)});
             return shade?.getAttribute("data-raised") === "false" && shade.getAnimations().length === 0;
           })()`,
          { timeoutMs: 10_000 },
        );
        await app.body("A").click(CELL);
        await raisedOpen(app);
        const again = await room(app);
        note("at0928 raised again", JSON.stringify(again));
        expect(again.split, "raised again, the room carries the share").toBe("set");
        expect(Math.abs(again.share - (stepped.kept ?? 0)), "the panel stands where it was left").toBeLessThan(0.02);

        // 5. A double press gives the panel back its own width.
        await app.body("A").nativeDoubleClickAtElement(DIVIDER);
        await app.body("A").waitForCondition<boolean>(
          `window.__tug.getTugbankValue(${JSON.stringify(DOMAIN)}, ${JSON.stringify(SPLIT_KEY)}) === null`,
          { timeoutMs: 8_000 },
        );
        const reset = await room(app);
        note("at0928 reset", JSON.stringify(reset));
        expect(reset.split, "the room carries no share").toBeNull();
        expect(Math.abs(reset.footWidth - rest.footWidth), "the panel is as wide as its contents again").toBeLessThan(2);
      } finally {
        await app.close();
        rmTempTugbank(tugbankPath);
      }
    },
    TEST_TIMEOUT_MS,
  );
});
