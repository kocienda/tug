/**
 * at1062-transcript-relaunched.test.ts — a condensed transcript is the same
 * after the app is quit and launched again.
 *
 * The first launch runs three turns through the real tugcast, its engine a
 * stub (`tugcode/src/stub-replay.ts`), and their checks report by running
 * `tugtool report`. It opens the second turn's "Worked" row, a row under it,
 * and a row of the last turn, and quits as a person does. The second launch is
 * the same instance over the same bank with no stub: it restores the card, and
 * tugcode reads the session back from the transcript Claude Code would have
 * left. Nothing is told to the page, so what it draws came from disk:
 *
 *   1. **A condensed turn** is condensed, and says what it said.
 *   2. **The last turn's work stands.** No prompt came after it.
 *   3. **Reports** are in view in both, red and green, cell for cell.
 *   4. **What was opened is open**, and nothing else is.
 *   5. **The line under the card's name** is the last prompt as it was typed,
 *      without what Tug adds to it for the model.
 *
 * @covers tugdeck/src/lib/session-transcript-data-source.ts
 * @covers tugdeck/src/lib/report-store.ts
 * @covers tugdeck/src/components/tugways/blocks/expansion-state.ts
 * @covers tugdeck/src/components/tugways/blocks/transcript-row-context.ts
 * @covers tugdeck/src/components/tugways/cards/transcript-worked.ts
 * @covers tugdeck/src/components/tugways/cards/reds-made-good.ts
 * @covers tugrust/crates/tugcast/src/session_ledger.rs
 * @covers tugrust/crates/tugcast/src/feeds/agent_bridge.rs
 */

import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { randomUUID } from "node:crypto";
import { copyFileSync, mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

import { type App, type BodyApp, launchTugApp, note, TUGCODE_TRANSCRIPT_SCHEMA_VERSION } from "./_harness";
import { claudeProjectDir } from "./_harness/claude-home";
import { mkTempTugbank, rmTempTugbank, seedTugbankForLaunch } from "./_harness/tugbank-helpers";
import { tugtool } from "./arc-fixture";
import { waitForBody } from "./body-grounding/_bodies";
import { sessionDeckShape } from "./find-probes";
import {
  answerOf,
  blockOf,
  callsOf,
  DRAWN_TURNS,
  type DrawnTurn,
  FIGURE,
  HEAD,
  HEAD_FOLD,
  onDisk,
  type RanTurn,
  reportCommands,
  stubOutputs,
  type Turn,
  turnOf,
  WORKED,
  WORKED_FOLD,
  workTurn,
} from "./grouped-turn-fixture";
import { restoreSettled } from "./overlay-fixture";
import { STUB_TRANSCRIPT_DIR_ENV, stubDirectory } from "./streaming-stub-fixture";

const SHOULD_RUN = process.env.TUGAPP_APP_TEST === "1";
const TEST_TIMEOUT_MS = 180_000;
const CHECKOUT = realpathSync(resolve(import.meta.dir, "..", ".."));
/** Between one stub output and the next. */
const PACE_MS = 30;

const SID = randomUUID();
/** One instance across both launches, so they share its ledgers. */
const INSTANCE_ID = `${process.env.TUG_APPTEST_ID_PREFIX ?? "apptest"}-at1062-${randomUUID()}`;

/** A turn of work less its checks. */
const unchecked = (turn: Turn): Turn => ({
  ...turn,
  steps: turn.steps.filter((step) => "say" in step || step.reported === undefined),
});
const TURNS = [workTurn("t1"), unchecked(workTurn("t2")), workTurn("t3")];

let projectDir = "";
let tugbankPath = "";

beforeAll(() => {
  if (!SHOULD_RUN) return;
  projectDir = realpathSync(mkdtempSync(join(tmpdir(), "tug-at1062-")));
  tugbankPath = mkTempTugbank();
  seedTugbankForLaunch(tugbankPath, { sourceTreePath: CHECKOUT });
});

afterAll(() => {
  if (!SHOULD_RUN) return;
  rmSync(claudeProjectDir(projectDir), { recursive: true, force: true });
  rmSync(projectDir, { recursive: true, force: true });
  rmTempTugbank(tugbankPath);
});

const launch = (phase: "ran" | "relaunched", env: Record<string, string> = {}): Promise<App> =>
  launchTugApp({
    testName: `at1062-${phase}`,
    instanceId: INSTANCE_ID,
    env: { TUGBANK_PATH: tugbankPath, ...env },
    persistInTestMode: true,
    restoreInTestMode: true,
    // The second launch reads the view the bank holds, as a user's does.
    ...(phase === "ran" ? { transcriptView: "condensed" } : {}),
  });

const until = (card: BodyApp, probe: string, timeoutMs = 10_000): Promise<unknown> =>
  card.waitForCondition<boolean>(probe, { timeoutMs });

const there = (selector: string): string => `document.querySelector(${JSON.stringify(selector)}) !== null`;

const hosted = (app: App): Promise<unknown> =>
  app.waitForCondition<boolean>(
    `(typeof window.__tug !== "undefined") && window.__tug.assertHostRootRegistered("A")`,
    { timeoutMs: 30_000 },
  );

/** Send a turn's prompt, and report for each of its checks while the check runs. */
async function run(card: BodyApp, turn: Turn): Promise<RanTurn> {
  const beganMs = Date.now();
  await card.driveSession({ op: "send", text: turn.prompt });
  await until(card, `window.__tug.turnFacts("A").activeTurnKey !== null`);
  const submissionId = await card.evalJS<string>(`window.__tug.turnFacts("A").activeTurnKey`);
  for (const call of callsOf(turn)) {
    if (call.reported === undefined) continue;
    await until(card, there(blockOf(call.id)));
    for (const args of reportCommands(call)) {
      tugtool(args, {
        cwd: projectDir,
        binaryRoot: CHECKOUT,
        env: { TUG_INSTANCE_ID: INSTANCE_ID, TUG_SESSION_ID: SID, TUG_TOOL_USE_ID: call.id },
      });
    }
  }
  await until(
    card,
    `window.__tug.turnFacts("A").phase === "idle" && document.body.textContent.includes(${JSON.stringify(answerOf(turn.id))})`,
  );
  return { turn, submissionId, beganMs, endedMs: Date.now() };
}

/** What the card says under its name. */
const masthead = (card: BodyApp): Promise<string> =>
  card.evalJS<string>(`document.querySelector('[data-slot="session-masthead"]').textContent`);

/** The drawing, once two readings of it a moment apart agree. */
async function settled(card: BodyApp): Promise<DrawnTurn[]> {
  let last = "";
  for (let reads = 0; reads < 30; reads += 1) {
    // Written out in the page: the bridge does not keep the order of an object's keys.
    const now = await card.evalJS<string>(`JSON.stringify(${DRAWN_TURNS})`);
    if (now === last) return JSON.parse(now) as DrawnTurn[];
    last = now;
    await Bun.sleep(400);
  }
  throw new Error(`at1062: the transcript never stood still: ${last}`);
}

async function keep(card: BodyApp, what: string): Promise<void> {
  const kept = join(tmpdir(), `at1062-${what}.png`);
  copyFileSync((await card.screenshot()).path, kept);
  note(`at1062 screenshot: ${kept}`);
}

describe.skipIf(!SHOULD_RUN)("AT1062: a condensed transcript, relaunched", () => {
  test(
    "each turn, its reports and what was opened are drawn as they were before the quit",
    async () => {
      const ran: RanTurn[] = [];
      let before: DrawnTurn[] = [];
      let after: DrawnTurn[] = [];
      const mastheads: string[] = [];

      // ── 1. The turns run, some of what they did is opened, and a quit ────
      const stubDir = stubDirectory();
      writeFileSync(
        join(stubDir, `${SID}.json`),
        JSON.stringify({
          schemaVersion: TUGCODE_TRANSCRIPT_SCHEMA_VERSION,
          tugcodeVersion: "stub",
          paceMs: PACE_MS,
          turns: TURNS.map((turn, index) => ({ index, outputs: stubOutputs(turn) })),
        }),
      );
      const app = await launch("ran", { [STUB_TRANSCRIPT_DIR_ENV]: stubDir });
      try {
        await app.seedDeckState({ state: sessionDeckShape(["A"], { width: 900, height: 900 }), focusCardId: "A" });
        await hosted(app);
        await app.spawnSessionNew("A", { tugSessionId: SID, projectDir });
        await waitForBody(app, "A");
        const card = app.body("A");
        for (const turn of TURNS) ran.push(await run(card, turn));

        const press = (selector: string): Promise<unknown> =>
          card.evalJS(`(document.querySelector(${JSON.stringify(selector)}).click(), true)`);
        await press(`${turnOf("t2")} ${WORKED} ${WORKED_FOLD}`);
        await until(card, there(`${turnOf("t2")} ${HEAD}[data-worked-part="open"]`));
        await press(`${turnOf("t2")} ${HEAD} ${HEAD_FOLD}`);
        await press(`${turnOf("t3")} ${HEAD} ${HEAD_FOLD}`);
        before = await settled(card);
        mastheads.push(await masthead(card));
        note("at1062 before", JSON.stringify(before));
        await keep(card, "before");
        await app.quitGracefully();
      } finally {
        await app.close();
      }

      // ── 2. The transcript on disk, and the app again ─────────────────────
      const transcripts = claudeProjectDir(projectDir);
      mkdirSync(transcripts, { recursive: true });
      writeFileSync(join(transcripts, `${SID}.jsonl`), onDisk(projectDir, SID, ran));
      const again = await launch("relaunched");
      try {
        await hosted(again);
        await restoreSettled(again, "A");
        const card = again.body("A");
        await until(card, there(FIGURE));
        after = await settled(card);
        mastheads.push(await masthead(card));
        note("at1062 after", JSON.stringify(after));
        note("at1062 mastheads", JSON.stringify(mastheads));
        await keep(card, "after");
      } finally {
        await again.close();
      }

      expect(before.length, "every turn was read").toBe(TURNS.length);
      const [condensed, opened, last] = before as [DrawnTurn, DrawnTurn, DrawnTurn];
      expect(condensed.worked, "the first turn was condensed").not.toBeNull();
      expect(condensed.workedOpen, "and left closed").toBe(false);
      expect(condensed.rows.map((row) => row.cells), "with its reports in view").toEqual([
        ["pass", "fail"],
        ["pass", "fail", "pass", "pass"],
      ]);
      expect(opened.workedOpen, "the second turn's work was opened").toBe(true);
      expect(opened.rows.map((row) => row.open), "and the first row of it").toEqual([true, false]);
      expect(opened.calls, "whose calls are in view").toContain("t2-look1");
      expect(last.worked, "the last turn's work stands").toBeNull();
      expect(last.rows[0]!.open, "with a row open").toBe(true);
      expect(after, "a relaunch draws what was on screen").toEqual(before);
      expect(mastheads.length).toBe(2);
      for (const line of mastheads) {
        expect(line, "the card's line is the last prompt").toContain(TURNS[2]!.prompt);
        expect(line, "and nothing Tug added to it").not.toContain("The user wants");
      }
    },
    TEST_TIMEOUT_MS,
  );
});
