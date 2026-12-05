/**
 * at0936-arc-statement-refused.test.ts — a `tugarcs` fence naming a brief
 * another arc already carries is drawn refused, and says why.
 *
 * Every arc has a brief of its own. The fixture is a real cycle in a scratch
 * project, made through the built `tugtool`, with one entry queued for
 * `at0936-alpha` on `briefs/x.md`. The session's one answer states two arcs:
 * `at0936-beta` on that same brief, and `at0936-gamma` on `briefs/y.md`. The
 * reader refuses such a statement whole at turn end, and nobody is watching
 * then, so the card is where the refusal shows. What is read:
 *
 *   1. The fence draws as one frame of two rows, and no JSON is on screen.
 *   2. Both rows read Refused, with `data-state="refused"`, and neither offers
 *      a command: nothing in a refused run is there to open.
 *   3. The refusal line under the rows is visible, and names the brief and
 *      the arc that carries it.
 *
 * @covers tugdeck/src/lib/arc-statement.ts
 * @covers tugdeck/src/lib/markdown/enhance-arc-statement.ts
 * @covers tugdeck/src/lib/markdown/enhance-arc-statement.css
 * @covers tugdeck/src/components/tugways/cards/use-arc-statements.ts
 * Gating: `describe.skipIf(!SHOULD_RUN)`.
 */

import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { realpathSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";

import { launchTugApp } from "./_harness";
import { sessionCardShape } from "./_harness/shapes";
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

const SID = "a7c0d1ea-0000-4000-8000-000000000936";
const HOLDER = "at0936-alpha";
const BETA = "at0936-beta";
const GAMMA = "at0936-gamma";
const HELD_BRIEF = "briefs/x.md";

const CARD = '[data-card-id="A"]';
const FRAME = `${CARD} .tugx-md-arcs`;

const SPEC = JSON.stringify({
  tugarcs: 1,
  arcs: [
    { name: BETA, brief: HELD_BRIEF, label: "The second piece" },
    { name: GAMMA, brief: "briefs/y.md", label: "The third piece" },
  ],
});
const REPLY = "The run:\n\n```tugarcs\n" + SPEC + "\n```\n";

/** This checkout — the build under test. */
const CHECKOUT = realpathSync(resolve(import.meta.dir, "..", ".."));

let scratch: ArcScratchRepo | null = null;
let fixtureDir = "";
const projectDir = (): string => scratch?.repo ?? "";

/** Run one `tugtool` verb in the scratch project. */
const run = (args: string[], stdin?: string): string =>
  tugtool(args, {
    cwd: projectDir(),
    binaryRoot: scratch?.cli.binaryRoot,
    env: scratch?.cli.env,
    stdin,
  }).trim();

/** The session's transcript: one question, and the answer holding the fence. */
function transcript(cwd: string): string {
  const base = { isSidechain: false, userType: "external", cwd, sessionId: SID, version: "2.1.105", gitBranch: "main" };
  const rows = [
    {
      ...base,
      parentUuid: null,
      type: "user",
      uuid: "00000000-0000-4000-8000-000000936e01",
      timestamp: new Date(Date.now() - 2000).toISOString(),
      message: { role: "user", content: [{ type: "text", text: "lay out the rest of the run" }] },
    },
    {
      ...base,
      parentUuid: "00000000-0000-4000-8000-000000936e01",
      type: "assistant",
      uuid: "00000000-0000-4000-8000-000000936e02",
      timestamp: new Date(Date.now() - 1000).toISOString(),
      message: {
        id: "msg-arcs-936",
        type: "message",
        role: "assistant",
        model: "claude-opus-4-8",
        content: [{ type: "text", text: REPLY }],
        stop_reason: "end_turn",
        stop_sequence: null,
        usage: { input_tokens: 1200, output_tokens: 50, cache_creation_input_tokens: 100, cache_read_input_tokens: 8000 },
      },
    },
  ];
  return rows.map((r) => JSON.stringify(r)).join("\n") + "\n";
}

beforeAll(() => {
  if (!SHOULD_RUN) return;
  scratch = makeArcScratchRepo({
    prefix: "at0936",
    checkout: CHECKOUT,
    files: {
      [HELD_BRIEF]: "# X brief\n\nThe first piece.\n",
      "briefs/y.md": "# Y brief\n\nThe third piece.\n",
    },
  });
  fixtureDir = seedScratchSession(projectDir(), SID);
  writeFileSync(join(fixtureDir, `${SID}.jsonl`), transcript(projectDir()));

  // One entry, queued for an arc nobody has opened yet, holds briefs/x.md.
  const id = run(["cycle", "create", "--name", "at0936 cycle"]);
  // `sketch record` prints "sketch <id> v1 (minted)"; the id is its second word.
  const recorded = run(["sketch", "record"], "# Sketch\n\nA run of pieces.\n");
  run(["cycle", "add-sketch", id, recorded.split(/\s+/)[1] ?? ""]);
  run(["cycle", "queue", HOLDER, "--brief", HELD_BRIEF, "--cycle", id, "--from", "A"]);
});

afterAll(() => {
  if (!SHOULD_RUN) return;
  rmArcScratchRepo(scratch);
  rmScratchSession(fixtureDir);
});

interface RowReading {
  arc: string;
  state: string;
  word: string;
  commandShown: boolean;
}

interface FrameReading {
  frames: number;
  jsonShown: boolean;
  refused: string;
  refusalShown: boolean;
  refusal: string;
  rows: RowReading[];
}

const READ = `(() => {
  const frames = document.querySelectorAll(${JSON.stringify(FRAME)});
  const frame = frames[0];
  const text = (el) => (el?.textContent ?? "").trim();
  const pre = frame?.querySelector(":scope > pre");
  const line = frame?.querySelector(".tugx-md-arcs-refusal");
  return {
    frames: frames.length,
    jsonShown: pre ? getComputedStyle(pre).display !== "none" : false,
    refused: frame?.getAttribute("data-refused") ?? "",
    refusalShown: line ? getComputedStyle(line).display !== "none" : false,
    refusal: text(line),
    rows: Array.from(frame?.querySelectorAll(".tugx-md-arcs-row") ?? []).map((row) => {
      const command = row.querySelector(".tugx-md-arcs-command");
      return {
        arc: row.getAttribute("data-arc") ?? "",
        state: row.getAttribute("data-state") ?? "",
        word: text(row.querySelector(".tugx-md-arcs-state")),
        commandShown: command !== null && getComputedStyle(command).display !== "none",
      };
    }),
  };
})()`;

describe.skipIf(!SHOULD_RUN)("AT0936: a fence on a brief another arc carries draws refused", () => {
  test(
    "every row reads Refused with no command, and the line under them says why",
    async () => {
      const tugbankPath = mkTempTugbank();
      seedTugbankForLaunch(tugbankPath, { sourceTreePath: CHECKOUT });
      const app = await launchTugApp({
        testName: "at0936-arc-statement-refused",
        env: { TUGBANK_PATH: tugbankPath, TUG_DATA_DIR: scratch?.dataRoot ?? "" },
      });
      try {
        await app.seedDeckState({ state: sessionCardShape(), focusCardId: "A" });
        await app.waitForCondition<boolean>(
          `(typeof window.__tug !== "undefined") && window.__tug.assertHostRootRegistered("A")`,
          { timeoutMs: 30_000 },
        );
        await app.spawnSessionResume("A", { tugSessionId: SID, projectDir: projectDir() });
        await app.awaitEngineReady("A", { timeoutMs: 30_000 });
        await restoreSettled(app, "A");

        // Settled once the cycle has arrived and the refusal is written.
        await app
          .body("A")
          .waitForCondition<boolean>(
            `(() => {
               const r = ${READ};
               return r.rows.length === 2 && r.refused === "true" && r.rows.every((row) => row.state === "refused");
             })()`,
            { timeoutMs: 30_000 },
          )
          .catch(() => undefined);
        const drawn = await app.body("A").evalJS<FrameReading>(READ);

        expect(drawn.frames, "one frame for the one fence").toBe(1);
        expect(drawn.jsonShown, "the spec itself is not on screen").toBe(false);
        expect(drawn.rows.map((r) => r.arc), "a row per arc, in the fence's order").toEqual([BETA, GAMMA]);
        for (const row of drawn.rows) {
          expect(row.state, `${row.arc} is refused`).toBe("refused");
          expect(row.word).toBe("Refused");
          expect(row.commandShown, `${row.arc} offers nothing to open`).toBe(false);
        }
        expect(drawn.refused, "the frame says it was refused").toBe("true");
        expect(drawn.refusalShown, "the reason is on screen").toBe(true);
        expect(drawn.refusal).toContain(HELD_BRIEF);
        expect(drawn.refusal).toContain(HOLDER);
        expect(drawn.refusal, "the path prefix is not shown").not.toContain("arcs[");
      } finally {
        await app.close();
        rmTempTugbank(tugbankPath);
      }
    },
    TEST_TIMEOUT_MS,
  );
});
