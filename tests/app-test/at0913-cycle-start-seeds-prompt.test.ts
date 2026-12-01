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
 *   1. The line under the map names the ready entry and, closed, holds no
 *      Start; opened, its foot holds one Start button. Start stood on the
 *      footer's Next line, which is removed from the shade: the guarantee,
 *      that Start fills the prompt and never sends, is asserted where Start
 *      stands now.
 *   2. A press on Start leaves the arc command in the card's composer: the
 *      command chip for `arc`, then the name `/arc` derives from the brief's
 *      path, then the brief.
 *   3. The press rings the pane of the card the command landed in ([P04]).
 *   4. Nothing was sent: the session has no turn in flight and none queued.
 *
 * @covers tugdeck/src/components/tugways/cards/session-cycle-shade.tsx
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
const FOOT = `${LIST} [data-slot="cycle-arc-foot"]`;
const START = `${FOOT} [data-slot="cycle-arc-verbs"] button`;
const CELL = `${CARD} [data-slot="tug-status-cell"][data-priority="arc"]`;
const PROMPT = `${CARD} [data-slot="tug-text-editor"] .cm-content`;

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

        // ── The line names the ready entry; opened, its foot offers Start ─
        const text = `(el) => (el?.textContent ?? "").replace(/\\s+/g, " ").trim()`;
        const closed = await app.body("A").evalJS<{ text: string; starts: number }>(
          `(() => {
             const text = ${text};
             const body = document.querySelector(${JSON.stringify(BODY)});
             return {
               text: text(document.querySelector(${JSON.stringify(LINE)})),
               starts: Array.from(body.querySelectorAll("button")).filter((b) => text(b) === "Start").length,
             };
           })()`,
        );
        note("at0913 the line, closed", JSON.stringify(closed));
        expect(closed.text, "the line names the ready entry by its brief's title").toContain("The only door");
        expect(closed.text, "and says it is ready").toContain("Ready");
        expect(closed.starts, "a closed line holds no Start").toBe(0);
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
});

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
