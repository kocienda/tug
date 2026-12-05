/**
 * row-48-kept-live.test.ts — the shell hears a parked session's turn while
 * the card's body sleeps.
 *
 * ## Why this exists
 *
 * A card is to be kept awake while its session is not Idle, and the shell
 * decides that from its own reading of each card's phase — the reading the
 * dock bounce already takes — never from the body's report, because a
 * sleeping body hears nothing. The links are pinned on data in the unit
 * suites: tugcast sends a connection scoped to every session any session's
 * activity, and the shell's following of a card whose body is not listening
 * holds a working reading under tugcast's open turn latch. What no unit test
 * says is that the whole chain holds on a real turn. So this file runs one:
 * it starts a turn whose command takes about forty seconds, parks the card's
 * workspace with the host's dormant delay shortened so the body sleeps within
 * seconds, and reads the shell's phase for the card every half second until
 * the turn ends. Every reading while the turn runs must be a key that keeps a
 * card awake; a resting key must follow once the latch closes.
 *
 * It seats a real claude, so it is on demand only:
 *
 *     TUG_REAL_CLAUDE=1 TUG_APPTEST_FILE_BUDGET_SECS=240 just app-test body-grounding/row-48-kept-live.test.ts
 *
 * The command is a script that sleeps, standing in for a build (claude
 * refuses a bare long `sleep` as a wasted wait).
 *
 * @covers tugdeck/src/lib/session-notify.ts
 * @covers tugdeck/src/lib/bodiless-facts-store.ts
 */

import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { chmodSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { launchTugApp, note, type App } from "../_harness";
import { sessionCardShape } from "../_harness/shapes";
import { rmScratchSession, seedScratchSession } from "../arc-fixture";

/**
 * Two gates: `TUGAPP_APP_TEST` is every app-test's; `TUG_REAL_CLAUDE` is this
 * file's own, because a real turn is not something a derived selection should
 * start on its own.
 */
const SHOULD_RUN = process.env.TUGAPP_APP_TEST === "1" && process.env.TUG_REAL_CLAUDE === "1";
const GATED_OFF = process.env.TUGAPP_APP_TEST === "1" && !SHOULD_RUN;

const TEST_TIMEOUT_MS = 240_000;

const SID = "a7c0d1ea-0000-4000-8000-000000004848";
const A = "A";
const CARD = `[data-card-id="${A}"]`;
const TRANSCRIPT = `${CARD} .session-card-transcript`;
const EDITOR = `${CARD} [data-slot="tug-text-editor"] .cm-content`;
const PERMISSION_ALLOW = `${CARD} [data-slot="session-permission-dialog"] .tug-inline-dialog-actions .tug-button-primary-action`;
/** Disabled for the whole of a turn — the turn-idle tell. */
const AI_CHIP_BUTTON = `${CARD} [data-slot="ai-chip"]`;
const ACTIVE_SPACE = "window.tugdeck.diag.getSpaces().activeSpaceId";

const BUILD = "./build.sh";
/** The host's delay before dormancy, shortened so the body sleeps mid-turn. */
const HOST_DORMANT_AFTER_MS = 2_000;
const READ_EVERY_MS = 500;

/** The phase keys that keep a card awake. */
const KEPT_KEYS = new Set([
  "submitting",
  "awaiting_first_token",
  "streaming",
  "tool_work",
  "waking",
  "interrupting",
  "awaiting_approval",
  "wheel",
]);
/** The keys a session at rest reads. */
const RESTING_KEYS = new Set(["idle", "done", "ready"]);

let projectDir = "";
let sessionDir = "";

beforeAll(() => {
  if (GATED_OFF) {
    note(
      "row-48-kept-live skipped",
      "real-claude only — run with TUG_REAL_CLAUDE=1 TUG_APPTEST_FILE_BUDGET_SECS=240 just app-test body-grounding/row-48-kept-live.test.ts",
    );
  }
  if (!SHOULD_RUN) return;
  projectDir = realpathSync(mkdtempSync(join(tmpdir(), "row-48-kept-live-")));
  const path = join(projectDir, BUILD);
  writeFileSync(path, "#!/bin/sh\nsleep 40\necho built\n");
  chmodSync(path, 0o755);
  sessionDir = seedScratchSession(projectDir, SID);
});

afterAll(() => {
  if (!SHOULD_RUN) return;
  rmScratchSession(sessionDir);
  if (projectDir !== "") rmSync(projectDir, { recursive: true, force: true });
});

/** Answer any permission the turn asks for, the way a person would. */
const allow = (app: App): Promise<null> =>
  app.body(A).evalJS<null>(`(document.querySelector(${JSON.stringify(PERMISSION_ALLOW)})?.click(), null)`);

const transcriptText = `(document.querySelector(${JSON.stringify(TRANSCRIPT)})?.textContent ?? "")`;

/** The command is running: its tool block is drawn and the turn is open. */
const buildRunning = `(() => {
  const chip = document.querySelector(${JSON.stringify(AI_CHIP_BUTTON)});
  return ${transcriptText}.includes(${JSON.stringify(BUILD)}) && chip !== null && chip.hasAttribute("disabled");
})()`;

/** The host's `bodies dormant` lines for `cardId`, from its own log. */
function declarations(log: string, cardId: string): string[] {
  return log.split("\n").filter((line) => line.includes("tugapp::bodies: dormant") && line.includes(`card=${cardId}`));
}

interface Reading {
  atMs: number;
  phase: string;
  dormant: boolean;
}

describe.skipIf(!SHOULD_RUN)("body-grounding row 48: the shell hears a parked session working", () => {
  test(
    "every shell reading of a parked card's phase is a kept key while its turn runs, and a resting key follows",
    async () => {
      const app = await launchTugApp({ testName: "body-grounding-row-48-kept-live" });
      try {
        await app.seedDeckState({ state: sessionCardShape(), focusCardId: A });
        await app.waitForCondition<boolean>(
          `(typeof window.__tug !== "undefined") && window.__tug.assertHostRootRegistered(${JSON.stringify(A)})`,
          { timeoutMs: 30_000 },
        );
        await app.spawnSessionResume(A, { tugSessionId: SID, projectDir });
        await app.awaitEngineReady(A, { timeoutMs: 30_000 });

        await app.body(A).nativeClickAtElement(EDITOR);
        await app.body(A).waitForCondition<boolean>(
          `document.hasFocus() && document.activeElement === document.querySelector(${JSON.stringify(EDITOR)})`,
          { timeoutMs: 10_000 },
        );
        await app.nativeType(
          `This is an automated test of a hidden card. Please use the Bash tool to run ${BUILD} in the foreground; it stands in for a build and takes about forty seconds. When it finishes, reply with one short sentence.`,
        );
        await new Promise((r) => setTimeout(r, 200));
        await app.nativeKey("Escape");
        await new Promise((r) => setTimeout(r, 200));
        await app.nativeKey("Return", ["cmd"]);

        // The command is running, its permission answered while the card is
        // in view: nothing will ask once it is parked.
        const deadline = Date.now() + 90_000;
        let running = false;
        while (!running && Date.now() < deadline) {
          await allow(app);
          running = await app.body(A).evalJS<boolean>(buildRunning);
          if (!running) await new Promise((r) => setTimeout(r, 150));
        }
        if (!running) note("row-48 the card when the build never ran", await app.body(A).evalJS<string>(`${transcriptText}.slice(-1500)`));
        expect(running, "the turn reached its command").toBe(true);

        // ---- Park the workspace, the host's dormant clock shortened ----
        await app.bodyDelays({ dormantAfterMs: HOST_DORMANT_AFTER_MS });
        const home = await app.evalJS<string>(ACTIVE_SPACE);
        await app.evalJS<null>(`(window.tugdeck.lab.createSpace(), null)`);
        const parkedAt = Date.now();
        const parkDeadline = parkedAt + 5_000;
        while ((await app.evalJS<string>(ACTIVE_SPACE)) === home && Date.now() < parkDeadline) {
          await new Promise((r) => setTimeout(r, 100));
        }

        // ---- Read the shell's phase until the turn has ended ----
        const readings: Reading[] = [];
        const readDeadline = parkedAt + 150_000;
        let rested = false;
        while (!rested && Date.now() < readDeadline) {
          const phase = await app.evalJS<string>(`window.__tug.cardPhase(${JSON.stringify(A)})`);
          const lines = declarations(app.tugappLog(), A);
          const dormant = (lines.at(-1) ?? "").includes("dormant=yes");
          readings.push({ atMs: Date.now() - parkedAt, phase, dormant });
          rested = RESTING_KEYS.has(phase);
          if (!rested) await new Promise((r) => setTimeout(r, READ_EVERY_MS));
        }
        for (const r of readings) note(`row-48 +${r.atMs} ms phase=${r.phase} dormant=${r.dormant ? "yes" : "no"}`);

        const working = readings.slice(0, -1);
        const asleepWhileWorking = working.filter((r) => r.dormant);
        note(
          `row-48 ${working.length} readings while the turn ran, ${asleepWhileWorking.length} of them with the body declared dormant; then ${readings.at(-1)?.phase ?? "nothing"} at +${readings.at(-1)?.atMs ?? 0} ms`,
        );
        expect(rested, "a resting key follows once the turn ends").toBe(true);
        expect(asleepWhileWorking.length, "the host declared the body dormant while the turn ran").toBeGreaterThan(0);
        expect(
          working.filter((r) => !KEPT_KEYS.has(r.phase)).map((r) => `+${r.atMs} ${r.phase}`),
          "every reading while the turn ran is a key that keeps a card awake",
        ).toEqual([]);
      } finally {
        await app.close();
      }
    },
    TEST_TIMEOUT_MS,
  );
});
