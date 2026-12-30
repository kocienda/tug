/**
 * AT1030: a spike opened and worked, on the full-size Cycles & Arcs card, the
 * sidebar card and the Session card's shade.
 *
 * The fixture is a real cycle written through `tugtool`: a spike two arcs wait
 * on, whose first option would make one of them and a third arc pointless.
 *
 *   1. On the full-size card the spike opens to its question, what was tried,
 *      its two answers as one choice, and what it is blocking. Its verbs are
 *      the row every entry has, Drop and Spike. Nothing is marked, so there is
 *      no answer to record yet.
 *   2. A session that takes it up is named, and wears the spike's number in
 *      its own masthead from then on. The answer it leans to is
 *      marked. The user marks the other one, and Record Answer records that.
 *      Ask Again stands under it, and each entry the answer names has Keep
 *      and Drop.
 *   3. Keep and Drop each settle their entry, and the dropped arc's tile says
 *      so.
 *   4. Ask Again opens the question, and the body says which entry stays
 *      dropped.
 *   5. The sidebar card and the shade open it to the same body. The card's
 *      line says the question whole; the shade's line has no title, so its
 *      body says it. Informs, pressed on the raised shade, is pressed on every
 *      surface, and lets the arc that waited go. The sidebar card's heading
 *      and the status cell count the arcs alone, and say the open question
 *      beside them on hover.
 *   6. Spike leaves `/spike` and a sentence naming the question and its place,
 *      ending on its address, in a new card's composer, unsent.
 *
 * @covers tugdeck/src/components/tugways/cycle-surface/spike-body.tsx
 * @covers tugdeck/src/components/tugways/cycle-surface/spike-body.css
 * @covers tugdeck/src/components/tugways/cycle-surface/spike-read.ts
 * @covers tugdeck/src/components/tugways/cycle-surface/cycle-start-button.tsx
 * @covers tugdeck/src/lib/callsign.ts
 * @covers tugdeck/src/lib/arc-lane.ts
 * @covers tugdeck/src/components/tugways/cycle-surface/cycle-relations.ts
 * @covers tugdeck/src/components/tugways/cycle-surface/cycle-entry-list.tsx
 * @covers tugdeck/src/components/tugways/cycle-surface/cycle-entry-list.css
 * @covers tugdeck/src/components/tugways/cycle-surface/cycle-arc-line.tsx
 * @covers tugdeck/src/components/tugways/cycle-surface/cycle-arc-line.css
 * @covers tugdeck/src/components/arcs/cycles-card-detail.tsx
 * @covers tugdeck/src/lib/work-press.ts
 * @covers tugdeck/src/components/tugways/cards/session-cycle-shade-model.ts
 */

import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { copyFileSync, realpathSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

import { launchTugApp, note, type BodyApp } from "./_harness";
import { kindBody, waitForBodyReady } from "./_harness/card-reach";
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
import { seedShadePage } from "./cycle-shade-page-fixture";
import { restoreSettled } from "./overlay-fixture";

const SHOULD_RUN = process.env.TUGAPP_APP_TEST === "1";
const TEST_TIMEOUT_MS = 180_000;

const SID = "a7c0d1ea-0000-4000-8000-000000001030";
const CHECKOUT = realpathSync(resolve(import.meta.dir, "..", ".."));
const QUESTION = "Keep articles on disk or in memory?";

let scratch: ArcScratchRepo | null = null;
let fixtureDir = "";
let cycle = "";
let spike = "";

const run = (args: string[], stdin?: string): string =>
  // As the card's session, which is how a session bound to no arc finds its
  // cycle on its shade.
  tugtool(args, {
    cwd: scratch?.repo ?? "",
    binaryRoot: scratch?.cli.binaryRoot,
    env: { ...scratch?.cli.env, TUG_SESSION_ID: SID },
    stdin,
  }).trim();

beforeAll(() => {
  if (!SHOULD_RUN) return;
  scratch = makeArcScratchRepo({
    prefix: "at1030",
    checkout: CHECKOUT,
    files: {
      "briefs/two.md": "# A cache\n\nOnly without a disk.\n",
      "briefs/three.md": "# Reading offline\n\nWaits on the answer.\n",
      "briefs/four.md": "# Eviction\n\nOnly without a disk.\n",
    },
  });
  fixtureDir = seedScratchSession(scratch.repo, SID);
  const sketch = run(["sketch", "record"], "# Sketch\n\nWhere articles live.\n").split(/\s+/)[1] ?? "";
  cycle = run(["cycle", "create", "--name", "at1030"]);
  run(["cycle", "add-sketch", cycle, sketch]);
  const said = run(["spike", "record", QUESTION, "--mockup", "Two shelves", "--option", "On disk", "--option", "In memory", "--cycle", cycle, "--from", "A", "--json"]);
  spike = /"id":\s*"([0-9a-f]{8})"/.exec(said)?.[1] ?? "";
  if (spike === "") throw new Error(`no id in ${said}`);
  run(["cycle", "add-entry", cycle, "--brief", "briefs/two.md", "--wait", "1", "--from", "A"]);
  run(["cycle", "add-entry", cycle, "--brief", "briefs/three.md", "--wait", "1", "--from", "A"]);
  run(["cycle", "add-entry", cycle, "--brief", "briefs/four.md", "--from", "A"]);
  run(["spike", "found", spike, "1", "Opens in 40 ms, and survives a restart"]);
  run(["spike", "drops", spike, "1", "2", "4"]);
});

afterAll(() => {
  if (!SHOULD_RUN) return;
  rmArcScratchRepo(scratch);
  rmScratchSession(fixtureDir);
});

/** A Session card, whose session opens the project, and the cycles card beside it. */
function deck() {
  const base = sessionCardShape({ width: 460, height: 700 });
  return {
    ...base,
    cards: [...base.cards, { id: "B", componentId: "cycles", title: "Cycles & Arcs", closable: true }],
    panes: [
      ...base.panes,
      {
        id: "p2",
        position: { x: 740, y: 40 },
        size: { width: 700, height: 680 },
        cardIds: ["B"],
        activeCardId: "B",
        title: "",
        acceptsFamilies: ["standard"],
      },
    ],
  };
}

/** Where a surface draws the opened spike. */
const ON_CARD = '[data-slot="cycles-card"] [data-slot="cycles-card-mark"]';
const ON_RAIL = '.arcs-section [data-slot="cycle-surface-asset"][data-asset="e1"]';
const ON_SHADE = '[data-card-id="A"] [data-slot="session-cycle-shade"]';

interface Opened {
  question: string | null;
  tried: string | null;
  /** The answers to choose among, while the question is open. */
  choices: { label: string; found: string | null; marked: boolean }[];
  /** The answer and the ones not chosen, once it is settled. */
  options: { label: string; standing: string }[];
  /** What the body offers to do, and whether it can be done now. */
  acts: [words: string, can: boolean][];
  /** Which session is finding out, and what it leans to. */
  running: string | null;
  leaning: string | null;
  relations: { heading: string; entries: string[] }[];
  suggestions: { text: string; buttons: string[] }[];
  stays: string | null;
  effect: string | null;
  /** The verbs row, wherever the surface seats it. */
  verbs: string[];
  /** Whether everything in the body stands within its width. */
  fits: boolean;
}

const readOf = (surface: string): string => `(() => {
  const root = document.querySelector('${surface}');
  const body = root?.querySelector('[data-slot="spike-body"]');
  if (!body) return null;
  const said = (slot) => body.querySelector('[data-slot="' + slot + '"]')?.textContent ?? null;
  const words = (el) => Array.from(el.querySelectorAll("button")).map((b) => b.textContent.trim());
  const right = body.getBoundingClientRect().right;
  return {
    question: said("spike-question"),
    tried: said("spike-tried"),
    choices: Array.from(body.querySelectorAll('[data-slot="tug-radio-item"]')).map((el) => ({
      label: el.querySelector(".spike-body-label").textContent,
      found: el.querySelector(".spike-body-found")?.textContent ?? null,
      marked: el.getAttribute("aria-checked") === "true",
    })),
    options: Array.from(body.querySelectorAll('[data-slot="spike-option"]')).map((el) => ({
      label: el.firstElementChild.textContent,
      standing: el.dataset.standing,
    })),
    acts: Array.from(body.querySelectorAll('[data-slot="spike-acts"] button')).map((b) => [b.textContent.trim(), !b.disabled && b.getAttribute("aria-disabled") !== "true"]),
    running: said("spike-running"),
    leaning: said("spike-leaning"),
    relations: Array.from(body.querySelectorAll('[data-slot="cycle-entry-group"]')).map((el) => ({
      heading: el.querySelector(".cycle-entry-group-heading").textContent,
      entries: Array.from(el.querySelectorAll(".cycle-entry-list-title")).map((t) => t.textContent),
    })),
    suggestions: Array.from(body.querySelectorAll('[data-slot="spike-suggestion"]')).map((el) => ({
      text: el.querySelector(".spike-body-words").textContent,
      buttons: words(el),
    })),
    stays: said("spike-stays-dropped"),
    effect: body.querySelector('[data-slot="spike-effect"] [aria-checked="true"]')?.textContent ?? null,
    verbs: Array.from(root.querySelectorAll('[data-slot="cycle-arc-verbs"] button')).map((b) => b.textContent.trim()).filter((t) => t !== ""),
    fits: Array.from(body.querySelectorAll("*")).every((el) => el.getBoundingClientRect().right <= right + 1),
  };
})()`;

/** The opened spike on `surface`, once `holds` is true of it as `s`. */
async function openedWhen(page: BodyApp, surface: string, holds: string): Promise<Opened> {
  await page.waitForCondition<boolean>(`(() => { const s = ${readOf(surface)}; return s !== null && (${holds}); })()`, {
    timeoutMs: 15_000,
  });
  return page.evalJS<Opened>(readOf(surface));
}

const tileState = (n: number): string =>
  `document.querySelector('[data-slot="cycles-card"] .cycle-map-tile[data-key="e${n}"]')?.dataset.state`;

/** Keep a picture of the page where the run's note says, once what was pressed has done moving. */
async function picture(page: BodyApp, name: string): Promise<void> {
  await page.waitForCondition<boolean>(
    `(() => {
      const under = document.querySelector('[data-slot="cycle-map-under"]');
      const at = under === null ? "" : String(under.offsetHeight);
      const moving = document.getAnimations().some((a) => a.playState === "running" && a.effect?.getTiming().iterations !== Infinity);
      const was = window.__at1030;
      if (was === undefined || was.at !== at || moving) window.__at1030 = { at, since: performance.now() };
      return !moving && was !== undefined && was.at === at && performance.now() - was.since > 200;
    })()`,
    { timeoutMs: 5000 },
  );
  const kept = join(tmpdir(), `at1030-${name}.png`);
  copyFileSync((await page.screenshot()).path, kept);
  note(`at1030 ${name}`, kept);
}

describe.skipIf(!SHOULD_RUN)("AT1030: an opened spike", () => {
  test(
    "is answered, its drops kept or dropped, and asked again, and every surface opens it to the same body",
    async () => {
      const tugbankPath = mkTempTugbank();
      seedTugbankForLaunch(tugbankPath, { sourceTreePath: CHECKOUT });
      seedShadePage(tugbankPath, "cycle");
      const app = await launchTugApp({
        testName: "at1030-cycle-spike-opened",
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

        // ── 1. The full-size card ──────────────────────────────────────────
        const card = app.body("B");
        await card.waitForCondition<boolean>(`${tileState(4)} === "ready"`, { timeoutMs: 15_000 });
        await card.nativeClickAtElement('[data-slot="cycles-card"] button[data-key="e1"]');
        const open = await openedWhen(card, ON_CARD, "s.choices.length === 2");
        note("at1030 open", JSON.stringify(open));
        await picture(card, "open");
        expect(open.question, "it heads the page").toBe(QUESTION);
        expect(open.tried).toBe("Mockup · Two shelves");
        expect(open.choices.map((c) => [c.label, c.marked])).toEqual([
          ["On disk", false],
          ["In memory", false],
        ]);
        expect(open.choices[0]!.found).toContain("Opens in 40 ms, and survives a restart");
        expect(open.acts).toEqual([["Record Answer", false]]);
        expect(open.effect).toBe("Blocks");
        expect(open.relations).toEqual([{ heading: "Blocking:", entries: ["A cache", "Reading offline"] }]);
        expect(open.verbs, "Drop first and the next step last, as on any entry").toEqual(["Drop", "Spike"]);
        const MASTHEAD_NUMBER = `document.querySelector('[data-card-id="A"] .tug-callsign[data-form="capsule"] .tug-callsign-number')?.textContent ?? null`;
        const session = app.body("A");
        expect(await session.evalJS<string | null>(MASTHEAD_NUMBER), "on nothing yet").toBeNull();
        expect(open.fits).toBe(true);

        // ── 2. Finding out, and the answer ─────────────────────────────────
        run(["spike", "take", `${cycle}/1`]);
        const taken = await openedWhen(card, ON_CARD, "s.running !== null");
        await picture(card, "running");
        expect(taken.running).toContain("is finding out");
        expect(taken.verbs, "a session is on it already").toEqual(["Drop"]);
        await session.waitForCondition<boolean>(`(${MASTHEAD_NUMBER}) === "1"`, { timeoutMs: 10_000 });
        expect(await card.evalJS<string>(tileState(1))).toBe("running");
        run(["spike", "lean", spike, "2", "Nothing has to survive a restart."]);
        const leaning = await openedWhen(card, ON_CARD, "s.leaning !== null");
        await picture(card, "leaning");
        expect(leaning.leaning).toContain("Nothing has to survive a restart.");
        expect(leaning.choices.map((c) => c.marked), "the one it leans to is marked").toEqual([false, true]);
        expect(leaning.acts[0]).toEqual(["Record Answer", true]);
        await card.click(`${ON_CARD} [data-radio-value="1"]`);
        await openedWhen(card, ON_CARD, "s.choices[0].marked");
        await card.click(`${ON_CARD} [data-slot="spike-acts"] button`);
        const chosen = await openedWhen(card, ON_CARD, "s.suggestions.length === 2");
        await picture(card, "answered");
        expect(chosen.options, "the user's answer, not the session's").toEqual([
          { label: "On disk", standing: "answer" },
          { label: "In memory", standing: "passed" },
        ]);
        expect(chosen.choices).toEqual([]);
        expect(chosen.acts).toEqual([["Ask Again", true]]);
        expect(chosen.relations.map((r) => r.heading)).toEqual(["No longer blocking:"]);
        expect(chosen.suggestions).toEqual([
          { text: "Drop 2 · A cache?", buttons: ["Keep", "Drop"] },
          { text: "Drop 4 · Eviction?", buttons: ["Keep", "Drop"] },
        ]);
        expect(chosen.verbs).toEqual([]);
        expect(await session.evalJS<string | null>(MASTHEAD_NUMBER), "the answer leaves the number").toBe("1");
        expect(await card.evalJS<string>(tileState(3)), "what waited on the answer is ready").toBe("ready");

        // ── 3. Keep one, drop the other ────────────────────────────────────
        await card.click(`${ON_CARD} [data-entry="4"] button[aria-label="Keep 4"]`);
        await openedWhen(card, ON_CARD, `s.suggestions[1].text.startsWith("Kept")`);
        await card.click(`${ON_CARD} [data-entry="2"] button[aria-label="Drop 2"]`);
        const settled = await openedWhen(card, ON_CARD, `s.suggestions[0].text.startsWith("Dropped")`);
        expect(settled.suggestions).toEqual([
          { text: "Dropped 2 · A cache", buttons: [] },
          { text: "Kept 4 · Eviction", buttons: ["Drop"] },
        ]);
        expect(await card.evalJS<string>(tileState(2))).toBe("dropped");

        // ── 4. Ask Again ───────────────────────────────────────────────────
        await card.click(`${ON_CARD} [data-slot="spike-acts"] button`);
        const again = await openedWhen(card, ON_CARD, "s.choices.length === 2");
        await picture(card, "asked-again");
        expect(again.stays).toBe("2 · A cache stays dropped, whatever the answer.");
        expect(again.suggestions).toEqual([]);
        expect([again.running, again.leaning], "nobody is on it, and nothing is leaned to").toEqual([null, null]);
        expect(again.choices.map((c) => c.marked)).toEqual([false, false]);
        expect(again.relations, "a dropped arc is held back by nothing").toEqual([{ heading: "Blocking:", entries: ["Reading offline"] }]);
        expect(await card.evalJS<string>(tileState(2)), "nothing undrops").toBe("dropped");
        expect(await card.evalJS<string>(tileState(3)), "what it blocks waits again").toBe("waiting");

        // ── 5. The sidebar card and the shade ──────────────────────────────
        await app.dispatchControlAction("toggle-arcs");
        const rail = kindBody(app, "dashes");
        const RAIL_TILE = '.arcs-section .cycle-map-tile[data-key="e1"]';
        await rail.waitForCondition<boolean>(`document.querySelector('${RAIL_TILE}') !== null`, { timeoutMs: 30_000 });
        await rail.click(RAIL_TILE);
        const onRail = await openedWhen(rail, ON_RAIL, "s.choices.length === 2");
        note("at1030 rail", JSON.stringify(onRail));
        expect(onRail.question, "the line says it").toBeNull();
        expect(
          await rail.evalJS<{ text: string; whole: boolean }>(
            `(() => { const t = document.querySelector('${ON_RAIL} [data-slot="cycle-arc-title"]'); return { text: t.textContent, whole: t.scrollWidth <= t.clientWidth }; })()`,
          ),
        ).toEqual({ text: QUESTION, whole: true });
        await picture(rail, "rail");
        expect(onRail.choices).toEqual(again.choices);
        expect(onRail.relations).toEqual(again.relations);
        expect(onRail.stays).toBe(again.stays);
        expect(onRail.acts).toEqual(again.acts);
        expect(onRail.verbs, "Drop is said once").toEqual(["Drop", "Spike"]);
        expect(onRail.fits).toBe(true);

        const COUNT = "0/3 landed · 1 open question";
        expect(
          await rail.evalJS<string | null>(
            `document.querySelector('.arcs-section [data-slot="cycle-surface-landed"]')?.getAttribute("title") ?? null`,
          ),
        ).toBe(COUNT);

        const shade = app.body("A");
        const FRACTION = `document.querySelector('[data-card-id="A"] [data-slot="session-telemetry-cycle-fraction"]')`;
        await shade.waitForCondition<boolean>(`${FRACTION}?.textContent === "0/3"`, { timeoutMs: 10_000 });
        await shade.evalJS<null>(`(() => {
          for (const type of ["pointerenter", "pointermove"]) {
            ${FRACTION}.dispatchEvent(new PointerEvent(type, { bubbles: true, cancelable: true, pointerType: "mouse" }));
          }
          return null;
        })()`);
        await shade.waitForCondition<boolean>(`document.querySelector('[data-slot="tug-tooltip"]') !== null`, { timeoutMs: 8000 });
        expect(await shade.getElementText('[data-slot="tug-tooltip"]')).toContain(COUNT);
        // The shade is mounted while it is down, so it is raised from the
        // card's own cell and seen to be up and still before anything in it
        // is pressed.
        await shade.click('[data-card-id="A"] [data-slot="status-cell"][data-priority="arc"]');
        const RAISED = `(() => {
          const el = document.querySelector('[data-card-id="A"] [data-slot="session-arc-shade"]');
          return el?.dataset.raised === "true" && el.getAnimations().length === 0 && getComputedStyle(el).transform === "none";
        })()`;
        await shade.waitForCondition<boolean>(RAISED, { timeoutMs: 15_000 });
        const SHADE_TILE = `${ON_SHADE} .cycle-map-tile[data-key="e1"]`;
        await shade.waitForCondition<boolean>(`document.querySelector('${SHADE_TILE}') !== null`, { timeoutMs: 15_000 });
        await shade.click(SHADE_TILE);
        const onShade = await openedWhen(shade, ON_SHADE, "s.choices.length === 2");
        note("at1030 shade", JSON.stringify(onShade));
        expect(onShade.question).toBe(QUESTION);
        expect(onShade.choices).toEqual(again.choices);
        expect(onShade.acts.map(([words]) => words)).toEqual(["Record Answer"]);
        expect(onShade.verbs, "the shade's foot has them").toEqual(["Drop", "Spike"]);
        expect(onShade.fits).toBe(true);
        expect(
          await shade.evalJS<string | null>(
            `document.querySelector('${ON_SHADE} [data-slot="cycle-arc-line"] [data-slot="cycle-map-work"]')?.dataset.kind ?? null`,
          ),
          "the line's number wears the diamond",
        ).toBe("spike");

        await shade.click(`${ON_SHADE} [data-slot="spike-effect"] [data-segment-value="informs"]`);
        await openedWhen(shade, ON_SHADE, `s.effect === "Informs"`);
        await openedWhen(rail, ON_RAIL, `s.effect === "Informs"`);
        const informs = await openedWhen(card, ON_CARD, `s.effect === "Informs"`);
        expect(informs.relations.map((r) => r.heading)).toEqual(["Informing:"]);
        await card.waitForCondition<boolean>(`${tileState(3)} === "ready"`, { timeoutMs: 10_000 });
        expect(await shade.evalJS<boolean>(RAISED), "the press leaves the shade up").toBe(true);
        await picture(shade, "shade");

        // ── 6. Spike ───────────────────────────────────────────────────────
        await card.click(`${ON_CARD} [data-slot="cycle-arc-spike"] button`);
        let fresh = "";
        for (const deadline = Date.now() + 20_000; fresh === "" && Date.now() < deadline; await Bun.sleep(100)) {
          fresh = (await app.bodies()).find((b) => b.componentId === "session" && b.cardId !== null && b.cardId !== "A")?.cardId ?? "";
        }
        expect(fresh, "a new Session card opened").not.toBe("");
        const theirs = await waitForBodyReady(app, fresh);
        const PROMPT = `document.querySelector('[data-card-id="${fresh}"] [data-slot="tug-text-editor"] .cm-content')`;
        await theirs.waitForCondition<boolean>(`(${PROMPT}?.textContent ?? "").includes("${cycle}/1")`, { timeoutMs: 20_000 });
        expect(
          await theirs.evalJS<string[]>(
            `Array.from(${PROMPT}.querySelectorAll("img[data-atom-type]")).map((img) => img.getAttribute("data-atom-type") + ":" + img.getAttribute("data-atom-value"))`,
          ),
        ).toEqual(["command:spike"]);
        expect(await theirs.evalJS<string>(`${PROMPT}.textContent`)).toContain(
          `Run the spike “${QUESTION}”, entry 1 of the at1030 cycle (${cycle}/1).`,
        );
        await picture(theirs, "prompt");
        const facts = await theirs.evalJS<{ activeTurnKey: string | null; queuedTurnKeys: string[] }>(
          `window.__tug.turnFacts(${JSON.stringify(fresh)})`,
        );
        expect([facts.activeTurnKey, facts.queuedTurnKeys], "nothing was sent").toEqual([null, []]);
      } finally {
        await app.close();
        rmTempTugbank(tugbankPath);
      }
    },
    TEST_TIMEOUT_MS,
  );
});
