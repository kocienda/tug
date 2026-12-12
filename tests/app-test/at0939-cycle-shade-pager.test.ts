/**
 * at0939-cycle-shade-pager.test.ts — the cycle shade's page switch turns its
 * page by press and by arrow key, and the shade moves to the new page's
 * height in one movement, with no cut.
 *
 * The fixture is a real cycle of two entries, each carried by a real arc with
 * a stamped plan whose first step is open; the card's session works entry
 * 1's arc. The card has kept no page, so the shade rises on Arc. Frames are
 * read by the recorder `cycle-adjust-probe.ts` arms in the card's page before
 * each press. What is read:
 *
 *   1. The switch stands at the foot's leading edge, on the name's edge,
 *      and the arc's next step at its trailing edge: one named
 *      segment per page, Cycle then Arc, Arc's the current one, its words
 *      in an ink that is not the ground's.
 *   2. A press on Cycle's segment moves the switch at once, and the page
 *      turns with no beat: the shade starts moving within a few frames of
 *      the press, moves in one direction, through heights between where it
 *      was and where it lands, to the map the Cycle page holds, and has
 *      landed within the turn's time. Then it stands still: no step after
 *      the movement, which is how a fit read in whole pixels showed itself.
 *      The new page slid in from the left, the side its segment stands on,
 *      and the card keeps it.
 *   3. With the keyboard on the switch, Right Arrow turns back to Arc, the
 *      page after: the same prompt start, the same one movement with no cut
 *      and no step after it, to the open arc the Arc page holds, the slide
 *      from the right, and the card keeps Arc.
 *
 * This file asserted the pager as four dots. The dots are replaced by the
 * named switch, and the two-page shade has one turn each way to assert.
 *
 * @covers tugdeck/src/components/tugways/cycle-surface/cycle-shade-pager.tsx
 * @covers tugdeck/src/components/tugways/cycle-surface/cycle-mapped.tsx
 * @covers tugdeck/src/components/tugways/cycle-surface/cycle-mapped.css
 * @covers tugdeck/src/components/tugways/cycle-surface/cycle-shade-pages.ts
 * @covers tugdeck/src/components/tugways/cycle-surface/cycle-arc-line.tsx
 * @covers tugdeck/src/components/arcs/arc-verb-row.tsx
 */

import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { realpathSync } from "node:fs";
import { resolve } from "node:path";

import { launchTugApp, note, type BodyApp } from "./_harness";
import { sessionCardShape } from "./_harness/shapes";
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
import {
  armAdjustRecorder,
  collectAdjustSamples,
  expectFrames,
  expectOneMovement,
  lastSample,
  type AdjustSample,
} from "./cycle-adjust-probe";
import { SHADE_PAGE_DOMAIN, shadePageKey } from "./cycle-shade-page-fixture";

const SHOULD_RUN = process.env.TUGAPP_APP_TEST === "1";
/** The product's page turn, unscaled (`CYCLE_SHADE_TURN_MS`). */
const TURN_MS = 180;
/** The longest from the press to the shade's first move: the next task, a commit, a frame. */
const TURN_START_MS = 100;
/** The time past the turn by which the easing's sub-pixel tail is over. */
const TURN_SLACK_MS = 150;
const TEST_TIMEOUT_MS = 180_000;

const SID = "a7c0d1ea-0000-4000-8000-000000000939";
const CYCLE_NAME = "at0939-cycle";
const FIRST = "at0939-first";
const SECOND = "at0939-second";

const SHADE = '[data-card-id="A"] [data-slot="session-arc-shade"]';
const BODY = `${SHADE} [data-slot="session-cycle-shade"]`;
const SURFACE = `${BODY} [data-slot="cycle-surface"]`;
const PIN = `${SURFACE} [data-slot="cycle-surface-pin"]`;
const LIST = `${SURFACE} [data-slot="cycle-surface-list"]`;
const FOOT = `${SURFACE} [data-slot="cycle-shade-foot"]`;
const NAME = `${SURFACE} [data-slot="cycle-surface-name"]`;
const PAGER = `${FOOT} [data-slot="cycle-shade-pager"]`;
const GROUP = `${PAGER} [data-slot="tug-segmented-control"]`;
const segment = (page: string): string => `${PAGER} [data-segment-value="${page}"]`;

const CHECKOUT = realpathSync(resolve(import.meta.dir, "..", ".."));
let scratch: ArcScratchRepo | null = null;
let fixtureDir = "";
const projectDir = (): string => scratch?.repo ?? "";

beforeAll(() => {
  if (!SHOULD_RUN) return;
  scratch = makeArcScratchRepo({
    prefix: "at0939",
    checkout: CHECKOUT,
    files: {
      "briefs/first.md": "# First brief\n\nThe session's own arc.\n",
      "briefs/second.md": "# Second brief\n\nAnother running arc.\n",
    },
  });
  const cli = scratch.cli;
  const run = (args: string[], stdin?: string): string =>
    tugtool(args, { cwd: projectDir(), binaryRoot: cli.binaryRoot, env: cli.env, stdin }).trim();

  const first = createArc(projectDir(), FIRST, "at0939 first", cli);
  recordStampedPlan(projectDir(), FIRST, first.worktree, { ...cli, rows: 4 });
  const second = createArc(projectDir(), SECOND, "at0939 second", cli);
  recordStampedPlan(projectDir(), SECOND, second.worktree, { ...cli, rows: 3 });

  // `sketch record` prints "sketch <id> v1 (minted)"; the id is its second word.
  const recorded = run(["sketch", "record"], "# Sketch\n\nTurn the shade's page.\n");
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

interface PagerReading {
  page: string | null;
  dots: string[];
  labels: string[];
  /** The segments' ink, and the shade's ground. */
  ink: string;
  ground: string;
  active: string[];
  /** How far the switch's leading edge is from the cycle name's, in px; -1 with no switch in the foot. */
  offEdge: number;
  /** Whether the arc's next step is the foot's last button, at its trailing edge. */
  leadLast: boolean;
  /** The widest space between two of the foot's verbs, in px: they stand as one cluster before the next step. */
  verbGap: number;
  hasMap: boolean;
}

const readPager = `(() => {
  const surface = document.querySelector(${JSON.stringify(SURFACE)});
  const pager = document.querySelector(${JSON.stringify(PAGER)});
  const dots = Array.from(pager?.querySelectorAll("[data-segment-value]") ?? []);
  const name = document.querySelector(${JSON.stringify(NAME)});
  const foot = document.querySelector(${JSON.stringify(FOOT)});
  const buttons = Array.from(foot?.querySelectorAll("button") ?? []);
  const verbs = buttons.filter((b) => b.closest('[data-slot="cycle-shade-pager"]') === null).map((b) => b.getBoundingClientRect()).sort((a, b) => a.left - b.left);
  const gaps = verbs.slice(1).map((r, i) => r.left - verbs[i].right);
  const last = buttons[buttons.length - 1] ?? null;
  return {
    page: surface?.getAttribute("data-page") ?? null,
    dots: dots.map((d) => d.getAttribute("data-segment-value")),
    labels: dots.map((d) => (d.textContent ?? "").trim()),
    ink: dots[0] ? getComputedStyle(dots[0]).color : "",
    ground: getComputedStyle(document.querySelector(${JSON.stringify(SHADE)})).backgroundColor,
    active: dots.filter((d) => d.getAttribute("aria-checked") === "true").map((d) => d.getAttribute("data-segment-value")),
    offEdge: pager && name ? Math.round(Math.abs(pager.getBoundingClientRect().left - name.getBoundingClientRect().left) * 10) / 10 : -1,
    verbGap: gaps.length > 0 ? Math.round(Math.max(...gaps)) : 0,
    leadLast: last !== null && last.getAttribute("data-lead") === "true" && Math.abs(last.getBoundingClientRect().right - foot.getBoundingClientRect().right) <= 1,
    hasMap: surface?.querySelector('[data-slot="tug-cycle-map"]') != null,
  };
})()`;

/** The shade raised, its own movement over, and no adjustment pending. */
const settledCondition = `(() => {
  const shade = document.querySelector(${JSON.stringify(SHADE)});
  if (shade?.getAttribute("data-raised") !== "true") return false;
  const surface = document.querySelector(${JSON.stringify(SURFACE)});
  if (surface === null || surface.dataset.cycleAdjustPending !== undefined) return false;
  return shade.getAnimations().length === 0 && getComputedStyle(shade).transform === "none";
})()`;

/**
 * Catch the page's slide while it runs, and say the side it came in from:
 * 1 from the right, -1 from the left. The running arc's track breathes for as
 * long as it is drawn, so only the slide's own animation is read.
 */
async function armSlide(card: BodyApp): Promise<void> {
  // The slide is shorter than a poll, so a frame watcher armed before the
  // press reads it as it starts.
  await card.evalJS<boolean>(
    `(() => {
       window.__at0939Slide = null;
       const start = performance.now();
       const look = () => {
         const list = document.querySelector(${JSON.stringify(LIST)});
         const slide = list?.getAnimations().find((a) => a.playState === "running" && a.effect.getKeyframes().some((k) => k.transform !== undefined));
         if (slide !== undefined) {
           const from = String(slide.effect.getKeyframes()[0].transform ?? "");
           window.__at0939Slide = from.includes("-") ? -1 : 1;
           return;
         }
         if (performance.now() - start < 3000) requestAnimationFrame(look);
       };
       requestAnimationFrame(look);
       return true;
     })()`,
  );
}

async function slideFrom(card: BodyApp): Promise<number> {
  await card.waitForCondition<boolean>(`window.__at0939Slide !== null`, { timeoutMs: 4000 });
  return card.evalJS<number>("window.__at0939Slide");
}

/** The movement is over: nothing pending, the shade still, and no slide running. */
async function awaitTurned(card: BodyApp, turnMs: number): Promise<void> {
  await card.waitForCondition<boolean>(
    `(() => {
       const rec = window.__cycleAdjustRec;
       if (!rec || rec.t0 === null || performance.now() - rec.t0 < ${turnMs} + 120) return false;
       const surface = document.querySelector(${JSON.stringify(SURFACE)});
       const shade = document.querySelector(${JSON.stringify(SHADE)});
       if (!surface || !shade) return false;
       const busy =
         surface.dataset.cycleAdjustPending !== undefined ||
         shade.getAnimations().some((a) => a.playState === "running") ||
         document.querySelector(${JSON.stringify(LIST)})?.getAnimations().some((a) => a.playState === "running") === true ||
         shade.getAnimations({ subtree: true }).some((a) => a instanceof CSSTransition && a.transitionProperty === "height" && a.playState === "running");
       rec.quiet = busy ? 0 : (rec.quiet ?? 0) + 1;
       return rec.quiet >= 3;
     })()`,
    { timeoutMs: 8000 },
  );
}

/**
 * No cut: a movement of more than a few pixels passes through heights between
 * where it started and where it landed, rather than jumping from one to the
 * other in a frame.
 */
function expectNoCut(samples: readonly AdjustSample[], label: string): void {
  const before = samples.filter((s) => s.t < 0);
  const from = (before[before.length - 1] ?? samples[0])!.height;
  const to = lastSample(samples).height;
  expect(Math.abs(to - from), `${label}: the page changes the shade's height`).toBeGreaterThan(4);
  const lo = Math.min(from, to) + 1;
  const hi = Math.max(from, to) - 1;
  const between = samples.filter((s) => s.t >= 0 && s.height > lo && s.height < hi);
  expect(between.length, `${label}: frames between ${from} and ${to}`).toBeGreaterThanOrEqual(2);
}

/**
 * Prompt and done: the shade starts moving within `TURN_START_MS` of the
 * press, has landed within a pixel of where it ends by the turn's time and
 * `TURN_SLACK_MS`, and from then on stands still to the tenth of a pixel.
 */
function expectPromptTurn(samples: readonly AdjustSample[], turnMs: number, label: string): void {
  const before = samples.filter((s) => s.t < 0);
  const from = (before[before.length - 1] ?? samples[0])!.height;
  const to = lastSample(samples).height;
  const moving = samples.find((s) => s.t >= 0 && Math.abs(s.height - from) > 0.5);
  expect(moving, `${label}: the shade moves`).toBeDefined();
  expect(moving!.t, `${label}: it starts moving promptly`).toBeLessThanOrEqual(TURN_START_MS);
  const landed = samples.find((s) => s.t >= 0 && samples.filter((r) => r.t >= s.t).every((r) => Math.abs(r.height - to) <= 1));
  expect(landed, `${label}: the shade lands`).toBeDefined();
  expect(landed!.t, `${label}: it has landed within the turn's time`).toBeLessThanOrEqual(turnMs + TURN_SLACK_MS);
  for (const s of samples.filter((r) => r.t >= turnMs + TURN_SLACK_MS)) {
    expect(Math.abs(s.height - to), `${label}: still at ${s.t} ms`).toBeLessThanOrEqual(0.1);
  }
}

describe.skipIf(!SHOULD_RUN)("AT0939: the shade's page switch turns its page in one movement", () => {
  test(
    "a segment press and an arrow key each turn the page, slide it in from the segment's side, and move the shade with no cut",
    async () => {
      const tugbankPath = mkTempTugbank();
      seedTugbankForLaunch(tugbankPath, { sourceTreePath: CHECKOUT });
      const app = await launchTugApp({
        testName: "at0939-cycle-shade-pager",
        env: { TUGBANK_PATH: tugbankPath, TUG_DATA_DIR: scratch?.dataRoot ?? "" },
      });
      try {
        await app.seedDeckState({ state: sessionCardShape(), focusCardId: "A" });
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
        await card.waitForCondition<boolean>(settledCondition, { timeoutMs: 10000 });
        const turnMs = await card.evalJS<number>(
          `${TURN_MS} * (parseFloat(getComputedStyle(document.documentElement).getPropertyValue("--tug-timing")) || 1)`,
        );
        const kept = (): Promise<string | null> =>
          card.evalJS<string | null>(
            `(() => { const v = window.__tug.getTugbankValue(${JSON.stringify(SHADE_PAGE_DOMAIN)}, ${JSON.stringify(shadePageKey("A"))}); return v === null ? null : v.value; })()`,
          );

        // 1. The switch at the foot's leading edge, the next step at its trailing edge, on Arc.
        const risen = await card.evalJS<PagerReading>(readPager);
        note("at0939 risen", JSON.stringify(risen));
        expect(risen.page, "a card that kept no page rises on Arc").toBe("arc");
        expect(risen.dots, "one segment per page, in the order offered").toEqual(["cycle", "arc"]);
        expect(risen.labels, "each named").toEqual(["Cycle", "Arc"]);
        expect(risen.active, "Arc's segment is the current one").toEqual(["arc"]);
        expect(risen.offEdge, "the switch stands in the foot").toBeGreaterThanOrEqual(0);
        expect(risen.offEdge, "at its leading edge, on the name's edge").toBeLessThanOrEqual(1);
        expect(risen.leadLast, "and the arc's next step is last, at the trailing edge").toBe(true);
        expect(risen.verbGap, "the other verbs stand immediately before it, as one cluster").toBeLessThanOrEqual(12);
        expect(risen.ink, "its words are drawn in an ink that is not the ground's").not.toBe(risen.ground);
        expect(risen.ink, "and never the browser's own black").not.toBe("rgb(0, 0, 0)");

        // 2. A press on Cycle's segment.
        await armAdjustRecorder(card, { host: SHADE, map: PIN, scroller: LIST });
        await armSlide(card);
        await card.click(segment("cycle"));
        const atPress = await card.evalJS<PagerReading>(readPager);
        note("at0939 at press", JSON.stringify(atPress));
        expect(atPress.active, "the switch moves at once").toEqual(["cycle"]);
        expect(await slideFrom(card), "Cycle slides in from the left, where its segment stands").toBe(-1);
        await awaitTurned(card, turnMs);
        const pressed = await collectAdjustSamples(card);
        note("at0939 press frames", JSON.stringify(pressed.filter((s) => s.t < turnMs + 600)));
        expectFrames(pressed);
        expectPromptTurn(pressed, turnMs, "press");
        expectOneMovement(pressed, "press");
        expectNoCut(pressed, "press");
        const overview = await card.evalJS<PagerReading>(readPager);
        expect(overview.page, "the page is Cycle").toBe("cycle");
        expect(overview.hasMap, "which draws the map").toBe(true);
        expect(await kept(), "and the card keeps it").toBe("cycle");

        // 3. The keyboard on the pager, and Right Arrow.
        // Tab walks the shade's stops until the ring stands on the switch.
        const ringed = (): Promise<string | null> =>
          card.evalJS<string | null>(
            `(() => {
               const el = document.querySelector("[data-key-view-kbd]");
               if (el === null) return null;
               if (el.matches(${JSON.stringify(GROUP)})) return "switch";
               return (el.getAttribute("aria-label") ?? el.getAttribute("data-slot") ?? el.tagName).slice(0, 40);
             })()`,
          );
        const walked: (string | null)[] = [];
        for (let i = 0; i < 12 && walked.at(-1) !== "switch"; i += 1) {
          await app.nativeKey("Tab");
          await card.waitForCondition<boolean>(`document.querySelector("[data-key-view-kbd]") !== null`, { timeoutMs: 4000 });
          walked.push(await ringed());
        }
        note("at0939 Tab walk", JSON.stringify(walked));
        expect(walked.at(-1), "Tab reaches the page switch").toBe("switch");
        await armAdjustRecorder(card, { host: SHADE, map: PIN, scroller: LIST });
        await armSlide(card);
        // An arrow reaches the page through the focus engine, not as a DOM
        // key event the recorder could time, so the key is timed from here.
        await card.evalJS<boolean>("(window.__cycleAdjustRec.t0 = performance.now(), true)");
        await app.nativeKey("ArrowRight");
        expect(await slideFrom(card), "Arc slides in from the right, where its segment stands").toBe(1);
        await awaitTurned(card, turnMs);
        const keyed = await collectAdjustSamples(card);
        note("at0939 key frames", JSON.stringify(keyed.filter((s) => s.t < turnMs + 600)));
        expectFrames(keyed);
        expectPromptTurn(keyed, turnMs, "key");
        expectOneMovement(keyed, "key");
        expectNoCut(keyed, "key");
        const work = await card.evalJS<PagerReading>(readPager);
        note("at0939 arc", JSON.stringify(work));
        expect(work.page, "Right Arrow turns to the page after").toBe("arc");
        expect(work.active, "and its segment is the current one").toEqual(["arc"]);
        expect(work.hasMap, "which has no map").toBe(false);
        expect(await kept(), "and the card keeps it").toBe("arc");
      } finally {
        await app.close();
        rmTempTugbank(tugbankPath);
      }
    },
    TEST_TIMEOUT_MS,
  );
});
