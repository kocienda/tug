/**
 * at1051-started-from-turn-link.test.ts — the turn an arc was queued in is a
 * link to that turn, pressed from the arc shade of the very card that holds it.
 *
 * The session has twelve tall turns, stands at its last, and is bound to an
 * arc its third turn queued. What is read:
 *
 *   1. The arc's `Started from` row says `#a3`, as a press.
 *   2. A press lowers the shade, which stands over the transcript, and brings
 *      the third turn to the top of the transcript.
 *
 * @covers tugdeck/src/components/tugways/cycle-surface/cycle-parts.tsx
 * @covers tugdeck/src/components/tugways/cycle-surface/cycle-read.ts
 * @covers tugdeck/src/lib/work-conversation-store.ts
 * @covers tugdeck/src/lib/session-moment.ts
 * @covers tugdeck/src/lib/session-open.ts
 */

import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { readFileSync, realpathSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";

import { launchTugApp, note } from "./_harness";
import { sessionCardShape } from "./_harness/shapes";
import { mkTempTugbank, rmTempTugbank, seedTugbankForLaunch } from "./_harness/tugbank-helpers";
import {
  arcLogPath,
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
import { historyOf, text, writeHistory } from "./conversation-fixture";
import { restoreSettled } from "./overlay-fixture";

const SHOULD_RUN = process.env.TUGAPP_APP_TEST === "1";
const TEST_TIMEOUT_MS = 120_000;

const SID = "a7c0d1ea-0000-4000-8000-000000001051";
const ARC_NAME = "at1051-first";
const TURNS = 12;
const QUEUED_IN = 3;
const CHECKOUT = realpathSync(resolve(import.meta.dir, "..", ".."));

const CARD = '[data-card-id="A"]';
const SHADE = `${CARD} [data-slot="session-arc-shade"]`;
const CELL = `${CARD} [data-slot="status-cell"][data-priority="arc"]`;
const LINK = `${SHADE} [data-slot="cycle-started-from-turn"]`;

let scratch: ArcScratchRepo | null = null;
let fixtureDir = "";

beforeAll(() => {
  if (!SHOULD_RUN) return;
  scratch = makeArcScratchRepo({
    prefix: "at1051",
    checkout: CHECKOUT,
    files: {
      "briefs/first.md": "# First brief\n\nThe entry the session is working.\n",
      "briefs/second.md": "# Second brief\n\nWaits on the first.\n",
    },
  });
  const { repo, cli } = scratch;
  const cycle = (...args: string[]): string =>
    tugtool(["cycle", ...args], { cwd: repo, binaryRoot: cli.binaryRoot, env: cli.env }).trim();

  fixtureDir = seedScratchSession(repo, SID);
  const history = historyOf(SID, repo);
  const began = Date.now() - TURNS * 60_000;
  const tall = Array.from({ length: 30 }, (_, i) => `Line ${i + 1}.`).join("\n\n");
  writeHistory(
    fixtureDir,
    SID,
    Array.from({ length: TURNS }, (_, i) => [
      history.sent(began + i * 60_000, text(`Question ${i + 1}.`)),
      history.answered(began + i * 60_000 + 5_000, text(tall)),
    ]).flat(),
  );

  const arc = createArc(repo, ARC_NAME, "at1051 fixture", cli);
  recordStampedPlan(repo, ARC_NAME, arc.worktree, { ...cli, rows: 2 });
  const id = cycle("create", "--name", "at1051 cycle");
  // `sketch record` prints "sketch <id> v1 (minted)"; the id is its second word.
  const recorded = tugtool(["sketch", "record"], {
    cwd: repo,
    binaryRoot: cli.binaryRoot,
    env: cli.env,
    stdin: "# Sketch\n\nGo from an arc to the turn that queued it.\n",
  }).trim();
  cycle("add-sketch", id, recorded.split(/\s+/)[1] ?? "");
  cycle("add-entry", id, "--brief", "briefs/first.md", "--from", "A");
  cycle("add-entry", id, "--brief", "briefs/second.md", "--wait", "1", "--from", "A");
  cycle("attach", id, "1", ARC_NAME);
  // What an answer that states a run leaves on the entry it queued.
  const record = join(dirname(arcLogPath(scratch.dataRoot)), "cycles", id, "cycle.json");
  const kept = JSON.parse(readFileSync(record, "utf8")) as { entries: { n: number; stated_by?: object }[] };
  for (const entry of kept.entries) if (entry.n === 1) entry.stated_by = { session: SID, turn: QUEUED_IN };
  writeFileSync(record, JSON.stringify(kept, null, 2));
});

afterAll(() => {
  if (!SHOULD_RUN) return;
  rmArcScratchRepo(scratch);
  rmScratchSession(fixtureDir);
});

/** Where the queuing turn's question stands below the top of the transcript, or null while it is not drawn. */
const TURN_TOP = `(() => {
  const address = Array.from(document.querySelectorAll('${CARD} [data-slot="tug-transcript-entry-sequence"]'))
    .find((el) => el.textContent.trim() === "#u${QUEUED_IN}");
  const row = address?.closest(".tug-transcript-entry");
  const list = row?.closest('[data-slot="tug-list-view"]');
  if (!row || !list) return null;
  return Math.round(row.getBoundingClientRect().top - list.getBoundingClientRect().top);
})()`;

describe.skipIf(!SHOULD_RUN)("AT1051: the turn an arc was queued in is a link to it", () => {
  test(
    "a press in the card's own arc shade lowers the shade and shows the turn",
    async () => {
      const tugbankPath = mkTempTugbank();
      seedTugbankForLaunch(tugbankPath, { sourceTreePath: CHECKOUT });
      const app = await launchTugApp({
        testName: "at1051-started-from-turn-link",
        env: { TUGBANK_PATH: tugbankPath, TUG_DATA_DIR: scratch?.dataRoot ?? "" },
      });
      try {
        await app.seedDeckState({ state: sessionCardShape({ width: 900, height: 900 }), focusCardId: "A" });
        await app.waitForCondition<boolean>(
          `(typeof window.__tug !== "undefined") && window.__tug.assertHostRootRegistered("A")`,
          { timeoutMs: 30_000 },
        );
        const repo = scratch?.repo ?? "";
        await app.spawnSessionResume("A", { tugSessionId: SID, projectDir: repo });
        await app.awaitEngineReady("A", { timeoutMs: 30_000 });
        await restoreSettled(app, "A");
        bindArc(repo, ARC_NAME, SID, { binaryRoot: CHECKOUT, env: scratch?.cli.env });

        const card = app.body("A");
        await card.waitForCondition<boolean>(
          `(document.querySelector(${JSON.stringify(CELL)})?.textContent ?? "").includes("0/2")`,
          { timeoutMs: 30_000 },
        );
        const before = await card.evalJS<number | null>(TURN_TOP);
        note("at1051 the turn before the press", String(before));
        expect(before === null || before < 0, "the transcript stands at its end, past the turn").toBe(true);

        await card.click(CELL);
        await card.waitForCondition<boolean>(
          `(() => {
             const shade = document.querySelector(${JSON.stringify(SHADE)});
             return shade?.getAttribute("data-raised") === "true" && shade.getAnimations().length === 0
               && document.querySelector(${JSON.stringify(LINK)}) !== null;
           })()`,
          { timeoutMs: 15_000 },
        );
        expect(await card.evalJS<string>(`document.querySelector(${JSON.stringify(LINK)}).textContent.trim()`)).toBe(
          `#a${QUEUED_IN}`,
        );

        await card.click(LINK);
        await card.waitForCondition<boolean>(
          `document.querySelector(${JSON.stringify(SHADE)})?.getAttribute("data-raised") === "false"`,
          { timeoutMs: 10_000 },
        );
        await card.waitForCondition<boolean>(
          `(() => { const top = ${TURN_TOP}; return top !== null && Math.abs(top) <= 60; })()`,
          { timeoutMs: 10_000 },
        );
        note("at1051 the turn after the press", String(await card.evalJS<number | null>(TURN_TOP)));
      } finally {
        await app.close();
        rmTempTugbank(tugbankPath);
      }
    },
    TEST_TIMEOUT_MS,
  );
});
