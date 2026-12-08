/**
 * at0913-cycle-start-seeds-prompt.test.ts — Start on a cycle's opened ready
 * arc leaves the entry's arc command in the Session card's prompt, and does
 * not send it.
 *
 * The cycle is a cycle of one, made through `tugtool cycle` in a scratch
 * project by the card's own session: one sketch, A, and one ready entry from
 * it, queued under no name. Nothing is running and the session is bound to no
 * arc, so the shade shows the cycle the session wrote. What is read:
 *
 *   1. The line under the map names the ready entry and holds no Start of
 *      its own: the shade's pinned foot holds the one Start button, for the
 *      arc in hand, closed or opened. Start stood on the footer's Next line,
 *      and then in the opened arc's foot: the guarantee, that Start fills
 *      the prompt and never sends, is asserted where Start stands now.
 *   2. A press on Start leaves the arc command in the card's composer: the
 *      command chip for `arc`, then the name `/arc` derives from the brief's
 *      path, then the brief.
 *   3. The press rings the pane of the card the command landed in ([P04]).
 *   4. Nothing was sent: the session has no turn in flight and none queued.
 *
 * The second test presses the same Start in the Cycles & Arcs sidebar card,
 * which follows card A. That card is a body of its own, so its Start reaches
 * card A's prompt through the shell (`seed-command-in-card`) rather than on
 * its own page, the path the shade's Start takes. The same draft lands, the
 * same card is rung, and nothing is sent.
 *
 * Its Start also carries a menu of its own, read before the press: a
 * right-click offers Run in New Session, Copy Command and Copy Command as
 * Plain Text, and nothing else. Each copy is read off the system pasteboard,
 * and after the press Run in New Session opens a second Session card.
 *
 * @covers tugdeck/src/components/tugways/cards/session-cycle-shade.tsx
 * @covers tugdeck/src/components/tugways/cycle-surface/cycle-start-button.tsx
 * @covers tugdeck/src/components/tugways/cycle-surface/cycle-surface.tsx
 * @covers tugdeck/src/components/tugways/cycle-surface/cycle-mapped.tsx
 * @covers tugdeck/src/components/tugways/cycle-surface/cycle-arc-line.tsx
 * @covers tugdeck/src/components/tugways/seed-command-in-card.ts
 * @covers tugdeck/src/lib/arc-statement.ts
 */

import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { realpathSync } from "node:fs";
import { resolve } from "node:path";

import { launchTugApp, note } from "./_harness";
import { kindBody } from "./_harness/card-reach";
import { sessionCardShape } from "./_harness/shapes";
import { waitForRing } from "./card-chrome-fixture";
import { restoreSettled } from "./overlay-fixture";
import {
  mkTempTugbank,
  rmTempTugbank,
  seedTugbankForLaunch,
} from "./_harness/tugbank-helpers";
import {
  makeArcScratchRepo,
  rmArcScratchRepo,
  rmScratchSession,
  seedScratchSession,
  tugtool,
  type ArcScratchRepo,
} from "./arc-fixture";

const SHOULD_RUN = process.env.TUGAPP_APP_TEST === "1";
const TEST_TIMEOUT_MS = 180_000;

const SID = "a7c0d1ea-0000-4000-8000-000000000913";
const CYCLE_NAME = "at0913 cycle";
const BRIEF = "briefs/only-door-brief.md";
/** The name `/arc` derives from the brief's path: its stem, less `-brief`. */
const DERIVED = "only-door";

const CARD = '[data-card-id="A"]';
const SHADE = `${CARD} [data-slot="session-arc-shade"]`;
const BODY = `${SHADE} [data-slot="session-cycle-shade"]`;
const LIST = `${BODY} [data-slot="cycle-surface-list"]`;
const LINE = `${LIST} [data-slot="cycle-arc-line"]`;
const FOOT = `${BODY} [data-slot="cycle-shade-foot"]`;
/** The shade's head, which names the arc in hand and says how it stands. */
const HEAD = `${BODY} [data-slot="cycle-surface-header"]`;
/** Start, which stands last in the foot, after the arc's other verbs. */
const START = `${FOOT} [data-slot="cycle-arc-verbs"] .tug-cycle-arc-start button`;
const CELL = `${CARD} [data-slot="tug-status-cell"][data-priority="arc"]`;
const PROMPT = `${CARD} [data-slot="tug-text-editor"] .cm-content`;
/** The Cycles & Arcs card's line for the ready entry, and the verbs in its foot. */
const RAIL_LINE = '.arcs-section [data-slot="arcs-cycles"] [data-slot="cycle-arc-line"]';
const RAIL_START = '.arcs-section [data-slot="arcs-cycles"] [data-slot="cycle-arc-verbs"] button';

/** This checkout — the build under test. */
const CHECKOUT = realpathSync(resolve(import.meta.dir, "..", ".."));

let scratch: ArcScratchRepo | null = null;
let fixtureDir = "";
const projectDir = (): string => scratch?.repo ?? "";

/** Run one `tugtool cycle` verb in the scratch project, as the card's session. */
const cycle = (...args: string[]): string =>
  tugtool(["cycle", ...args], {
    cwd: projectDir(),
    binaryRoot: scratch?.cli.binaryRoot,
    env: { ...scratch?.cli.env, TUG_SESSION_ID: SID },
  }).trim();

beforeAll(() => {
  if (!SHOULD_RUN) return;
  scratch = makeArcScratchRepo({
    prefix: "at0913",
    checkout: CHECKOUT,
    files: {
      [BRIEF]: "# The only door\n\nThe one entry of a cycle of one.\n",
    },
  });
  fixtureDir = seedScratchSession(projectDir(), SID);
  const id = cycle("create", "--name", CYCLE_NAME);
  // `sketch record` prints "sketch <id> v1 (minted)"; the id is its second word.
  const recorded = tugtool(["sketch", "record"], {
    cwd: projectDir(),
    binaryRoot: scratch.cli.binaryRoot,
    env: scratch.cli.env,
    stdin: "# Sketch\n\nStart the one ready entry from its cycle.\n",
  }).trim();
  cycle("add-sketch", id, recorded.split(/\s+/)[1] ?? "");
  cycle("add-entry", id, "--brief", BRIEF, "--from", "A");
});

afterAll(() => {
  if (!SHOULD_RUN) return;
  rmArcScratchRepo(scratch);
  rmScratchSession(fixtureDir);
});

interface PromptReading {
  /** The composer's own text, its atoms left out. */
  text: string;
  /** Each atom in the composer, in order, as `type:value`. */
  atoms: string[];
}

describe.skipIf(!SHOULD_RUN)("AT0913: Start leaves the arc command in the prompt, unsent", () => {
  test(
    "a press on Start seeds the ready entry's arc command and sends nothing",
    async () => {
      const tugbankPath = mkTempTugbank();
      seedTugbankForLaunch(tugbankPath, { sourceTreePath: CHECKOUT });
      const app = await launchTugApp({
        testName: "at0913-cycle-start-seeds-prompt",
        env: { TUGBANK_PATH: tugbankPath, TUG_DATA_DIR: scratch?.dataRoot ?? "" },
      });
      try {
        await app.seedDeckState({ state: sessionCardShape({ width: 900, height: 900 }), focusCardId: "A" });
        await app.waitForCondition<boolean>(
          `(typeof window.__tug !== "undefined") && window.__tug.assertHostRootRegistered("A")`,
          { timeoutMs: 30_000 },
        );
        await app.spawnSessionResume("A", { tugSessionId: SID, projectDir: projectDir() });
        await app.awaitEngineReady("A", { timeoutMs: 30_000 });
        await restoreSettled(app, "A");

        // The cell reads the session's cycle once the frame carries it.
        await app.body("A").waitForCondition<boolean>(
          `(document.querySelector(${JSON.stringify(CELL)})?.querySelector('[data-slot="session-telemetry-cycle-fraction"]')?.textContent ?? "").trim() === "0/1"`,
          { timeoutMs: 30_000 },
        );
        await app.body("A").click(CELL);
        await app.body("A").waitForCondition<boolean>(
          `(() => {
             const shade = document.querySelector(${JSON.stringify(SHADE)});
             if (shade?.getAttribute("data-raised") !== "true") return false;
             if (document.querySelector(${JSON.stringify(LIST)}) === null) return false;
             return shade.getAnimations().length === 0 && getComputedStyle(shade).transform === "none";
           })()`,
          { timeoutMs: 10_000 },
        );

        // ── The head names the ready entry; the shade's foot offers Start ─
        const text = `(el) => (el?.textContent ?? "").replace(/\\s+/g, " ").trim()`;
        const closed = await app.body("A").evalJS<{ text: string; starts: number; footStarts: number }>(
          `(() => {
             const text = ${text};
             const starts = (el) => (el === null ? 0 : Array.from(el.querySelectorAll("button")).filter((b) => text(b) === "Start").length);
             return {
               text: text(document.querySelector(${JSON.stringify(HEAD)})),
               starts: starts(document.querySelector(${JSON.stringify(LIST)})),
               footStarts: starts(document.querySelector(${JSON.stringify(FOOT)})),
             };
           })()`,
        );
        note("at0913 the line, closed", JSON.stringify(closed));
        expect(closed.text, "the head names the ready entry by its brief's title").toContain("The only door");
        expect(closed.text, "and says it is ready").toContain("Ready");
        expect(closed.starts, "the line holds no Start of its own").toBe(0);
        expect(closed.footStarts, "the shade's foot offers the arc in hand's Start while it is closed").toBe(1);
        await app.body("A").click(LINE);
        await app.body("A").waitForCondition<boolean>(`document.querySelector(${JSON.stringify(START)}) !== null`, {
          timeoutMs: 8_000,
        });
        const next = await app.body("A").evalJS<{ buttons: string[] }>(
          `(() => {
             const text = ${text};
             const foot = document.querySelector(${JSON.stringify(FOOT)});
             return { buttons: Array.from(foot.querySelectorAll('[data-slot="cycle-arc-verbs"] button')).map(text).filter((t) => t === "Start") };
           })()`,
        );
        note("at0913 the opened arc's foot", JSON.stringify(next));
        expect(next.buttons, "the opened ready arc holds one Start button").toEqual(["Start"]);

        const before = await app.body("A").evalJS<PromptReading>(readPrompt());
        note("at0913 prompt before", JSON.stringify(before));
        expect(before.atoms, "the composer starts with no command in it").toEqual([]);

        // ── Start leaves the command in the prompt ────────────────────────
        await app.body("A").click(START);
        await app.body("A").waitForCondition<boolean>(
          `document.querySelector(${JSON.stringify(PROMPT)})?.querySelector('img[data-atom-type="command"]') != null`,
          { timeoutMs: 8_000 },
        );
        const seeded = await app.body("A").evalJS<PromptReading>(readPrompt());
        note("at0913 prompt after Start", JSON.stringify(seeded));
        expect(seeded.atoms[0], "the draft leads with the arc command's chip").toBe("command:arc");
        expect(seeded.text, "then the name /arc derives from the brief's path").toContain(DERIVED);
        expect(
          seeded.text.includes(BRIEF) || seeded.atoms.slice(1).some((a) => a.endsWith(BRIEF)),
          "then the entry's brief",
        ).toBe(true);

        // ── The card the command landed in is rung ────────────────────────
        await waitForRing(app, "A");

        // ── Nothing was sent ──────────────────────────────────────────────
        const facts = await app.body("A").evalJS<{ activeTurnKey: string | null; queuedTurnKeys: string[] }>(
          `window.__tug.turnFacts("A")`,
        );
        note("at0913 turn facts after Start", JSON.stringify(facts));
        expect(facts.activeTurnKey, "no turn is in flight").toBeNull();
        expect(facts.queuedTurnKeys, "and none is queued").toEqual([]);
        const still = await app.body("A").evalJS<PromptReading>(readPrompt());
        expect(still.atoms[0], "the command is still in the composer, for the user to send").toBe("command:arc");
      } finally {
        await app.close();
        rmTempTugbank(tugbankPath);
      }
    },
    TEST_TIMEOUT_MS,
  );

  test(
    "a press on Start in the Cycles & Arcs card seeds the followed Session card's prompt and sends nothing",
    async () => {
      const tugbankPath = mkTempTugbank();
      seedTugbankForLaunch(tugbankPath, { sourceTreePath: CHECKOUT });
      const app = await launchTugApp({
        testName: "at0913-cycle-start-seeds-prompt-sidebar",
        env: { TUGBANK_PATH: tugbankPath, TUG_DATA_DIR: scratch?.dataRoot ?? "" },
      });
      try {
        await app.seedDeckState({ state: sessionCardShape({ width: 900, height: 900 }), focusCardId: "A" });
        await app.waitForCondition<boolean>(
          `(typeof window.__tug !== "undefined") && window.__tug.assertHostRootRegistered("A")`,
          { timeoutMs: 30_000 },
        );
        await app.spawnSessionResume("A", { tugSessionId: SID, projectDir: projectDir() });
        await app.awaitEngineReady("A", { timeoutMs: 30_000 });
        await restoreSettled(app, "A");
        await app.dispatchControlAction("toggle-arcs");
        const rail = kindBody(app, "dashes");

        // ── The sidebar's line for the ready entry, opened to its Start ───
        await rail.waitForCondition<boolean>(`document.querySelector(${JSON.stringify(RAIL_LINE)}) !== null`, {
          timeoutMs: 30_000,
        });
        await rail.click(RAIL_LINE);
        await rail.waitForCondition<boolean>(
          `Array.from(document.querySelectorAll(${JSON.stringify(RAIL_START)})).some((b) => (b.textContent ?? "").trim() === "Start")`,
          { timeoutMs: 8_000 },
        );
        const before = await app.body("A").evalJS<PromptReading>(readPrompt());
        note("at0913 sidebar prompt before", JSON.stringify(before));
        expect(before.atoms, "the composer starts with no command in it").toEqual([]);

        // ── Start's own menu: one run and the two copies ──────────────────
        const COMMAND = `/arc ${DERIVED} @${BRIEF}`;
        const items = await openStartMenu(rail);
        note("at0913 Start's menu", JSON.stringify(items));
        // The run is one row plain and one more per model the instance's
        // catalog lists, all under the one action; read as one run here.
        const kinds = items.filter((item, i) => i === 0 || item !== items[i - 1]);
        expect(kinds, "Start's menu is the run and the two copies").toEqual([
          "run-command-in-new-session",
          "copy-command",
          "copy-command-as-plain-text",
        ]);
        setPasteboard("at0913-sentinel");
        await pickRailItem(rail, "copy-command-as-plain-text");
        expect(await pasteboardOff("at0913-sentinel"), "the plain copy is the bare command").toBe(COMMAND);
        await openStartMenu(rail);
        setPasteboard("at0913-sentinel");
        await pickRailItem(rail, "copy-command");
        expect(await pasteboardOff("at0913-sentinel"), "the copy is the command, backticked").toBe("`" + COMMAND + "`");

        // ── Start, pressed in another card, lands in card A's prompt ──────
        await rail.evalJS<boolean>(
          `(() => {
             const start = Array.from(document.querySelectorAll(${JSON.stringify(RAIL_START)})).find((b) => (b.textContent ?? "").trim() === "Start");
             start?.click();
             return start !== undefined;
           })()`,
        );
        await app.body("A").waitForCondition<boolean>(
          `document.querySelector(${JSON.stringify(PROMPT)})?.querySelector('img[data-atom-type="command"]') != null`,
          { timeoutMs: 8_000 },
        );
        const seeded = await app.body("A").evalJS<PromptReading>(readPrompt());
        note("at0913 sidebar prompt after Start", JSON.stringify(seeded));
        expect(seeded.atoms[0], "the draft leads with the arc command's chip").toBe("command:arc");
        expect(seeded.text, "then the name /arc derives from the brief's path").toContain(DERIVED);

        // ── The card the command landed in is rung, and nothing was sent ──
        await waitForRing(app, "A");
        const facts = await app.body("A").evalJS<{ activeTurnKey: string | null; queuedTurnKeys: string[] }>(
          `window.__tug.turnFacts("A")`,
        );
        note("at0913 sidebar turn facts after Start", JSON.stringify(facts));
        expect(facts.activeTurnKey, "no turn is in flight").toBeNull();
        expect(facts.queuedTurnKeys, "and none is queued").toEqual([]);

        // ── Run in New Session opens a second Session card ────────────────
        // card-dom: shell — the deck's cards: one placeholder per card in the shell.
        const COUNT_CARDS = `document.querySelectorAll('[data-card-id]').length`;
        const cardsBefore = await app.evalJS<number>(COUNT_CARDS);
        await openStartMenu(rail);
        await pickRailItem(rail, "run-command-in-new-session");
        await app.waitForCondition<boolean>(`${COUNT_CARDS} > ${cardsBefore}`, { timeoutMs: 15_000 });
      } finally {
        await app.close();
        rmTempTugbank(tugbankPath);
      }
    },
    TEST_TIMEOUT_MS,
  );
});

type RailBody = ReturnType<typeof kindBody>;

/** Right-click the sidebar's Start; the action of each row its menu opens with, in order. */
async function openStartMenu(rail: RailBody): Promise<string[]> {
  const start = '.arcs-section [data-slot="arcs-cycles"] [data-slot="cycle-arc-start"] button';
  await rail.nativeRightClickAtElement(start);
  await rail.waitForCondition<boolean>(`document.querySelector('[data-item-action="copy-command"]') !== null`, {
    timeoutMs: 6_000,
  });
  return rail.evalJS<string[]>(
    `Array.from(document.querySelectorAll('[data-item-action]')).map((el) => el.getAttribute("data-item-action") ?? "")`,
  );
}

/** Click a row of the open menu by the action it dispatches, and wait for the menu to go. */
async function pickRailItem(rail: RailBody, action: string): Promise<void> {
  const point = await rail.evalJS<{ x: number; y: number } | null>(
    `(() => {
       const item = document.querySelector('[data-item-action=${JSON.stringify(action)}]');
       if (item === null) return null;
       const r = item.getBoundingClientRect();
       return { x: Math.round(r.left + r.width / 2), y: Math.round(r.top + r.height / 2) };
     })()`,
  );
  expect(point, `the menu has a ${action} row`).not.toBeNull();
  await rail.nativeClick(point as { x: number; y: number });
  await rail.waitForCondition<boolean>(`document.querySelector('[data-item-action]') === null`, { timeoutMs: 6_000 });
}

/** Put `text` on the system pasteboard: a copy is read as a change from it. */
function setPasteboard(text: string): void {
  Bun.spawnSync(["pbcopy"], { stdin: Buffer.from(text) });
}

/** The pasteboard once it has moved off `sentinel`, or the sentinel after 3 s. */
async function pasteboardOff(sentinel: string): Promise<string> {
  const deadline = Date.now() + 3_000;
  let seen = Bun.spawnSync(["pbpaste"]).stdout.toString();
  while (seen === sentinel && Date.now() < deadline) {
    await Bun.sleep(50);
    seen = Bun.spawnSync(["pbpaste"]).stdout.toString();
  }
  return seen;
}

/** The script that reads the composer: its text, and each atom as `type:value`. */
function readPrompt(): string {
  return `(() => {
     const cm = document.querySelector(${JSON.stringify(PROMPT)});
     return {
       text: (cm?.textContent ?? "").replace(/\\s+/g, " ").trim(),
       atoms: Array.from(cm?.querySelectorAll("img[data-atom-type]") ?? []).map(
         (img) => img.getAttribute("data-atom-type") + ":" + (img.getAttribute("data-atom-value") ?? ""),
       ),
     };
   })()`;
}
