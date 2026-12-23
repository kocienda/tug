/**
 * at1021-cycle-tile-waiting-mark.test.ts — on the Cycles & Arcs sidebar card,
 * a running arc's tile and its line wear the live dot of the session running
 * it, and a "!" in the caution tone in the dot's place while that session
 * waits for the user's answer.
 *
 * The session is card `A`, bound to the arc on a cycle's second entry. It is
 * put into a turn that asks for permission, and the ask is then answered in
 * the card. What is read on the sidebar card, whose page holds no store for
 * that session and so reads its phase as reported:
 *
 *   1. Before the ask: the tile wears a session dot and no "!".
 *   2. While it waits: the tile and the arc's line each wear the "!" and no
 *      dot, in the theme's caution tone, and the tile's and the line's names
 *      say the session is waiting for an answer.
 *   3. Once answered: the "!" is gone, the dot is back, and the names no
 *      longer say it.
 *
 * @covers tugdeck/src/components/tugways/cycle-surface/cycle-map.tsx
 * @covers tugdeck/src/components/tugways/cycle-surface/cycle-map.css
 * @covers tugdeck/src/components/tugways/cycle-surface/cycle-arc-line.tsx
 * @covers tugdeck/src/components/tugways/cycle-surface/cycle-read.ts
 */

import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { realpathSync } from "node:fs";
import { resolve } from "node:path";

import { launchTugApp, note } from "./_harness";
import { kindBody } from "./_harness/card-reach";
import { sessionCardShape } from "./_harness/shapes";
import { restoreSettled } from "./overlay-fixture";
import {
  bindArc,
  createArc,
  makeArcScratchRepo,
  rmArcScratchRepo,
  rmScratchSession,
  seedScratchSession,
  tugtool,
  type ArcScratchRepo,
} from "./arc-fixture";

const SHOULD_RUN = process.env.TUGAPP_APP_TEST === "1";
const TEST_TIMEOUT_MS = 180_000;

const SID = "a7c0d1ea-0000-4000-8000-000000001021";
const ARC_NAME = "at1021-ask";
const FEED_CODE_OUTPUT = 0x40;

const SURFACE = '.arcs-section [data-slot="cycle-surface"]';
const TILE = `${SURFACE} [data-slot="cycle-map"] .cycle-map-tile[data-key="e2"]`;
const LINE = `${SURFACE} [data-slot="cycle-surface-asset"][data-asset="e2"] [data-slot="cycle-arc-line"]`;
const ALLOW = '[data-card-id="A"] [data-slot="session-permission-dialog"] .tug-inline-dialog-actions .tug-button-primary-action';

/** This checkout, the build under test. */
const CHECKOUT = realpathSync(resolve(import.meta.dir, "..", ".."));

let scratch: ArcScratchRepo | null = null;
let fixtureDir = "";
const projectDir = (): string => scratch?.repo ?? "";

beforeAll(() => {
  if (!SHOULD_RUN) return;
  scratch = makeArcScratchRepo({
    prefix: "at1021",
    checkout: CHECKOUT,
    files: {
      "briefs/first.md": "# First brief\n\nAnother lane.\n",
      "briefs/second.md": "# Second brief\n\nThe lane that asks.\n",
    },
  });
  const run = (args: string[], stdin?: string): string =>
    tugtool(args, {
      cwd: projectDir(),
      binaryRoot: scratch?.cli.binaryRoot,
      env: scratch?.cli.env,
      ...(stdin !== undefined ? { stdin } : {}),
    }).trim();
  fixtureDir = seedScratchSession(projectDir(), SID);
  createArc(projectDir(), ARC_NAME, "at1021 fixture", scratch.cli);
  const id = run(["cycle", "create", "--name", "at1021 cycle"]);
  // `sketch record` prints "sketch <id> v1 (minted)"; the id is its second word.
  const recorded = run(["sketch", "record"], "# Sketch\n\nSee which arcs need an answer.\n");
  run(["cycle", "add-sketch", id, recorded.split(/\s+/)[1] ?? ""]);
  run(["cycle", "add-entry", id, "--brief", "briefs/first.md", "--from", "A"]);
  run(["cycle", "add-entry", id, "--brief", "briefs/second.md", "--from", "A"]);
  run(["cycle", "attach", id, "2", ARC_NAME]);
});

afterAll(() => {
  if (!SHOULD_RUN) return;
  rmArcScratchRepo(scratch);
  rmScratchSession(fixtureDir);
});

interface MarkReading {
  asks: number;
  dots: number;
  /** The "!"'s colour is the theme's caution icon tone. */
  caution: boolean;
  name: string;
}

/** What the tile and the line each wear, and what each is called. */
const READ = `(() => {
  const probe = document.createElement("span");
  probe.style.color = "var(--tug7-element-tone-icon-normal-caution-rest)";
  document.body.appendChild(probe);
  const tone = getComputedStyle(probe).color;
  probe.remove();
  const read = (sel) => {
    const el = document.querySelector(sel);
    if (el === null) return null;
    const asks = el.querySelectorAll('.cycle-map-badge[data-state="asks"]');
    return {
      asks: asks.length,
      dots: el.querySelectorAll('[data-slot="tug-progress-indicator"][data-variant="pulsing-dot"]').length,
      caution: asks.length > 0 && getComputedStyle(asks[0]).color === tone,
      name: el.getAttribute("aria-label") ?? "",
    };
  };
  return { tile: read(${JSON.stringify(TILE)}), line: read(${JSON.stringify(LINE)}) };
})()`;

type Reading = { tile: MarkReading | null; line: MarkReading | null };

describe.skipIf(!SHOULD_RUN)("AT1021: a tile says its session waits for an answer", () => {
  test(
    "the \"!\" takes the dot's place while the session asks, and gives it back once answered",
    async () => {
      const app = await launchTugApp({
        testName: "at1021-cycle-tile-waiting-mark",
        env: { TUG_DATA_DIR: scratch?.dataRoot ?? "" },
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
        bindArc(projectDir(), ARC_NAME, SID, { binaryRoot: CHECKOUT, env: scratch?.cli.env });

        await app.dispatchControlAction("toggle-arcs");
        const card = kindBody(app, "dashes");
        const settled = async (asks: number): Promise<Reading> => {
          await card
            .waitForCondition<boolean>(
              `(() => { const r = ${READ}; return r.tile !== null && r.line !== null && r.tile.asks === ${asks} && r.line.asks === ${asks} && r.tile.dots === ${1 - asks}; })()`,
              { timeoutMs: 15_000 },
            )
            .catch(() => undefined);
          return card.evalJS<Reading>(READ);
        };

        const before = await settled(0);
        note(`before: ${JSON.stringify(before)}`);
        expect(before.tile?.dots, "the tile wears its session's dot").toBe(1);
        expect(before.tile?.asks, "and no \"!\"").toBe(0);

        const frame = (decoded: Record<string, unknown>) =>
          app.driveSession("A", {
            op: "ingestFrame",
            feedId: FEED_CODE_OUTPUT,
            decoded: { tug_session_id: SID, ...decoded },
          });
        await app.driveSession("A", { op: "send", text: "count lines" });
        await frame({
          type: "assistant_text",
          status: "partial",
          msg_id: "at1021-msg-1",
          text: "Counting…",
          is_partial: true,
          rev: 0,
          seq: 0,
        });
        await frame({
          type: "control_request_forward",
          request_id: "at1021-req-1",
          is_question: false,
          tool_name: "Bash",
          input: { command: "tokei" },
          permission_suggestions: [],
        });

        const waiting = await settled(1);
        note(`waiting: ${JSON.stringify(waiting)}`);
        for (const [where, mark] of [
          ["the tile", waiting.tile],
          ["the line", waiting.line],
        ] as const) {
          expect(mark?.asks, `${where} wears the "!"`).toBe(1);
          expect(mark?.dots, `${where} wears it in the dot's place`).toBe(0);
          expect(mark?.caution, `${where}'s "!" is in the caution tone`).toBe(true);
          expect(mark?.name, `${where}'s name says so`).toContain("waiting for an answer");
        }

        await app.body("A").click(ALLOW);
        const answered = await settled(0);
        note(`answered: ${JSON.stringify(answered)}`);
        for (const [where, mark] of [
          ["the tile", answered.tile],
          ["the line", answered.line],
        ] as const) {
          expect(mark?.asks, `${where} loses the "!" once answered`).toBe(0);
          expect(mark?.dots, `${where} wears the dot again`).toBe(1);
          expect(mark?.name, `${where}'s name no longer says it`).not.toContain("waiting for an answer");
        }
      } finally {
        await app.close();
      }
    },
    TEST_TIMEOUT_MS,
  );
});
