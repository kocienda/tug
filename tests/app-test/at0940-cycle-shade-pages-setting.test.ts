/**
 * at0940-cycle-shade-pages-setting.test.ts — the Layout card's Shade Pages
 * row says which pages the cycle shade offers, and in what order, and the
 * shade's dots follow it.
 *
 * The deck is a Session card beside the Layout card on its rail. The Session
 * card's session works the first of a real cycle's two arcs, so its cycle
 * shade has a cycle to page through; the card has kept no page, so it shows
 * Work. Each press is a native click on the Layout card's own row, and each
 * reading is taken off the Session card's shade. What is read:
 *
 *   1. With no setting kept, the shade offers every page, in the order they
 *      ship, and the row lists them all checked.
 *   2. Unchecking Work takes its dot away, and the shade, whose kept page is
 *      Work, shows the first page offered, Overview, with its dot current;
 *      the card still keeps Work.
 *   3. Moving Everything one place earlier puts its dot before Map's.
 *   4. Unchecking Overview and Map leaves one page: the dots are gone, the
 *      shade is Everything, and that page's checkbox cannot be unchecked.
 *   5. Checking Work again brings its dot back where it stood, and the
 *      shade, whose card kept Work all along, shows Work again.
 *
 * @covers tugdeck/src/components/layout/layout-card.tsx
 * @covers tugdeck/src/components/layout/layout-card.css
 * @covers tugdeck/src/components/layout/layout-shade-pages.tsx
 * @covers tugdeck/src/components/tugways/cycle-surface/cycle-shade-pages.ts
 * @covers tugdeck/src/components/tugways/cycle-surface/cycle-mapped.tsx
 * @covers tugdeck/src/components/tugways/cycle-surface/cycle-shade-pager.tsx
 */

import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { realpathSync } from "node:fs";
import { resolve } from "node:path";

import { launchTugApp, note, type App } from "./_harness";
import { waitForBodyPainted } from "./_harness/card-reach";
import { SESSION_CARD_SIZE } from "./_harness/shapes";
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
import { SHADE_PAGE_DOMAIN, shadePageKey } from "./cycle-shade-page-fixture";

const SHOULD_RUN = process.env.TUGAPP_APP_TEST === "1";
const TEST_TIMEOUT_MS = 180_000;

const SID = "a7c0d1ea-0000-4000-8000-000000000940";
const CYCLE_NAME = "at0940-cycle";
const FIRST = "at0940-first";
const SECOND = "at0940-second";

const SHADE = '[data-card-id="A"] [data-slot="session-arc-shade"]';
const BODY = `${SHADE} [data-slot="session-cycle-shade"]`;
const SURFACE = `${BODY} [data-slot="cycle-surface"]`;
const PAGER = `${SURFACE} [data-slot="cycle-shade-foot"] [data-slot="cycle-shade-pager"]`;

const ROW = '[data-testid="layout-card-shade-pages"]';
const checkbox = (page: string): string => `${ROW} [data-page="${page}"] button[data-slot="tug-checkbox"]`;
const earlier = (label: string): string => `${ROW} button[aria-label="Move ${label} earlier"]`;

const CHECKOUT = realpathSync(resolve(import.meta.dir, "..", ".."));
let scratch: ArcScratchRepo | null = null;
let fixtureDir = "";
const projectDir = (): string => scratch?.repo ?? "";

beforeAll(() => {
  if (!SHOULD_RUN) return;
  scratch = makeArcScratchRepo({
    prefix: "at0940",
    checkout: CHECKOUT,
    files: {
      "briefs/first.md": "# First brief\n\nThe session's own arc.\n",
      "briefs/second.md": "# Second brief\n\nAnother running arc.\n",
    },
  });
  const cli = scratch.cli;
  const run = (args: string[], stdin?: string): string =>
    tugtool(args, { cwd: projectDir(), binaryRoot: cli.binaryRoot, env: cli.env, stdin }).trim();

  const first = createArc(projectDir(), FIRST, "at0940 first", cli);
  recordStampedPlan(projectDir(), FIRST, first.worktree, { ...cli, rows: 4 });
  const second = createArc(projectDir(), SECOND, "at0940 second", cli);
  recordStampedPlan(projectDir(), SECOND, second.worktree, { ...cli, rows: 3 });

  // `sketch record` prints "sketch <id> v1 (minted)"; the id is its second word.
  const recorded = run(["sketch", "record"], "# Sketch\n\nChoose the shade's pages.\n");
  const cycleId = run(["cycle", "create", "--name", CYCLE_NAME]);
  run(["cycle", "add-sketch", cycleId, recorded.split(/\s+/)[1] ?? ""]);
  run(["cycle", "add-entry", cycleId, "--brief", "briefs/first.md", "--from", "A"]);
  run(["cycle", "add-entry", cycleId, "--brief", "briefs/second.md", "--from", "A"]);
  run(["cycle", "attach", cycleId, "1", FIRST]);
  run(["cycle", "attach", cycleId, "2", SECOND]);
  fixtureDir = seedScratchSession(projectDir(), SID);
});

afterAll(() => {
  if (!SHOULD_RUN) return;
  rmArcScratchRepo(scratch);
  rmScratchSession(fixtureDir);
});

/** The Session card in the one slot, and the Layout card on the rail at its right. */
function deckShape(): Record<string, unknown> {
  return {
    cards: [
      { id: "A", componentId: "session", title: "Session", closable: true },
      { id: "L", componentId: "layout", title: "Layout", closable: true },
    ],
    panes: [
      {
        id: "p1",
        position: { x: 40, y: 40 },
        size: { width: SESSION_CARD_SIZE.width, height: SESSION_CARD_SIZE.height },
        cardIds: ["A"],
        activeCardId: "A",
        title: "",
        acceptsFamilies: ["maker"],
        slot: 0,
      },
      {
        id: "pRail",
        position: { x: 0, y: 0 },
        size: { width: 420, height: 900 },
        cardIds: ["L"],
        activeCardId: "L",
        title: "Layout",
        acceptsFamilies: [],
      },
    ],
    activePaneId: "p1",
    imposition: { kind: "one-up", sidebars: { layout: { side: "right" } } },
    hasFocus: true,
  };
}

interface DotsReading {
  page: string | null;
  dots: string[] | null;
  active: string[];
}

const readDots = `(() => {
  const surface = document.querySelector(${JSON.stringify(SURFACE)});
  const pager = document.querySelector(${JSON.stringify(PAGER)});
  const dots = pager === null ? null : Array.from(pager.querySelectorAll(".tug-cycle-shade-pager-dot"));
  return {
    page: surface?.getAttribute("data-page") ?? null,
    dots: dots === null ? null : dots.map((d) => d.getAttribute("data-page")),
    active: (dots ?? []).filter((d) => d.hasAttribute("data-active")).map((d) => d.getAttribute("data-page")),
  };
})()`;

/** Wait for the shade's dots to read `dots` (null: no pager), and hand back the reading. */
async function dotsBecome(app: App, dots: readonly string[] | null, label: string): Promise<DotsReading> {
  const want = JSON.stringify(dots);
  await app.body("A").waitForCondition<boolean>(`JSON.stringify((${readDots}).dots) === ${JSON.stringify(want)}`, {
    timeoutMs: 8000,
  });
  const reading = await app.body("A").evalJS<DotsReading>(readDots);
  note(`at0940 ${label}`, JSON.stringify(reading));
  return reading;
}

/** Press a control on the Layout card's row, brought into its view first. */
async function press(app: App, selector: string): Promise<void> {
  const layout = app.body("L");
  await layout.waitForCondition<boolean>(
    `(() => { const el = document.querySelector(${JSON.stringify(selector)}); if (el === null) return false; el.scrollIntoView({ block: "center" }); return true; })()`,
    { timeoutMs: 8000 },
  );
  await layout.nativeClickAtElement(selector);
}

describe.skipIf(!SHOULD_RUN)("AT0940: the Layout card's Shade Pages row sets the shade's dots", () => {
  test(
    "hiding, reordering and showing pages moves the dots, and a hidden kept page falls back to the first shown",
    async () => {
      const tugbankPath = mkTempTugbank();
      seedTugbankForLaunch(tugbankPath, { sourceTreePath: CHECKOUT });
      const app = await launchTugApp({
        testName: "at0940-cycle-shade-pages-setting",
        env: { TUGBANK_PATH: tugbankPath, TUG_DATA_DIR: scratch?.dataRoot ?? "" },
      });
      try {
        await app.seedDeckState({ state: deckShape(), focusCardId: "A" });
        await app.waitForCondition<boolean>(
          `(typeof window.__tug !== "undefined") && window.__tug.assertHostRootRegistered("A")`,
        );
        await app.spawnSessionResume("A", { tugSessionId: SID, projectDir: projectDir() });
        await app.awaitEngineReady("A", { timeoutMs: 15000 });
        bindArc(projectDir(), FIRST, SID, { binaryRoot: CHECKOUT, env: scratch?.cli.env });
        const card = app.body("A");
        await card.waitForCondition<boolean>(
          `(document.querySelector(${JSON.stringify(`${BODY} [data-slot="cycle-surface-name"]`)})?.textContent ?? "").includes(${JSON.stringify(CYCLE_NAME)})`,
          { timeoutMs: 30000 },
        );
        await app.dispatchControlAction("toggle-arc-shade");
        await card.waitForCondition<boolean>(
          `document.querySelector(${JSON.stringify(SHADE)})?.getAttribute("data-raised") === "true"`,
          { timeoutMs: 10000 },
        );
        await waitForBodyPainted(app, "layout");
        const keptPage = (): Promise<string | null> =>
          card.evalJS<string | null>(
            `(() => { const v = window.__tug.getTugbankValue(${JSON.stringify(SHADE_PAGE_DOMAIN)}, ${JSON.stringify(shadePageKey("A"))}); return v === null ? null : v.value; })()`,
          );

        // 1. Every page, in the order they ship, every one checked.
        const all = await dotsBecome(app, ["overview", "work", "map", "everything"], "all");
        expect(all.page, "a card that kept no page shows Work").toBe("work");
        const checked = await app.body("L").evalJS<string[]>(
          `Array.from(document.querySelectorAll(${JSON.stringify(`${ROW} button[data-slot="tug-checkbox"]`)})).map((b) => b.getAttribute("data-state"))`,
        );
        expect(checked, "the row lists every page, checked").toEqual(["checked", "checked", "checked", "checked"]);

        // 2. Work hidden: its dot goes, and the shade falls back to Overview.
        await press(app, checkbox("work"));
        const noWork = await dotsBecome(app, ["overview", "map", "everything"], "work hidden");
        expect(noWork.page, "a hidden kept page shows as the first page offered").toBe("overview");
        expect(noWork.active, "whose dot is the current one").toEqual(["overview"]);
        expect(await keptPage(), "the card keeps nothing new").toBeNull();

        // 3. Everything one place earlier: before Map.
        await press(app, earlier("Everything"));
        await dotsBecome(app, ["overview", "everything", "map"], "everything earlier");

        // 4. Overview and Map hidden: one page, and no dots.
        await press(app, checkbox("overview"));
        await dotsBecome(app, ["everything", "map"], "overview hidden");
        await press(app, checkbox("map"));
        const one = await dotsBecome(app, null, "one page");
        expect(one.page, "the shade is the one page shown").toBe("everything");
        const lastDisabled = await app.body("L").evalJS<boolean>(
          `document.querySelector(${JSON.stringify(checkbox("everything"))})?.disabled === true`,
        );
        expect(lastDisabled, "the last page shown cannot be unchecked").toBe(true);

        // 5. Work shown again: back where it stood, and the shade is Work.
        await press(app, checkbox("work"));
        const back = await dotsBecome(app, ["work", "everything"], "work shown");
        expect(back.page, "the card's kept Work shows again").toBe("work");
        expect(back.active, "with its dot current").toEqual(["work"]);
      } finally {
        await app.close();
        rmTempTugbank(tugbankPath);
      }
    },
    TEST_TIMEOUT_MS,
  );
});
