/**
 * at1025-transcript-part-missing.test.ts — a restored card says so when a
 * piece of its transcript was too large to arrive ([AT1025]).
 *
 * tugcast refuses a frame over the wire limit and sends a `frame_refused`
 * notice in its place. This feeds that notice to a resumed card inside its
 * replay, as a refused batch would arrive, and reads the card's own page: the
 * bulletin says part of the transcript couldn't be loaded, the transcript's
 * top row says so in place of "All loaded", and the card is not locked. A
 * replay that then arrives whole takes both back.
 *
 * @covers tugdeck/src/lib/frame-refused.ts
 * @covers tugdeck/src/components/tugways/cards/transient-notice.ts
 * @covers tugdeck/src/components/tugways/cards/session-load-control-bar.tsx
 * @covers tugdeck/src/components/tugways/cards/session-load-control-bar-state.ts
 */

import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { existsSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { launchTugApp } from "./_harness";
import { sessionCardShape, SESSION_CARD_SIZE_COMPACT } from "./_harness/shapes";

const SHOULD_RUN = process.env.TUGAPP_APP_TEST === "1";
const TEST_TIMEOUT_MS = 120_000;

const CODE_OUTPUT_FEED = 0x40;
const CONTROL_FEED = 0xc0;
const TUG_SESSION_ID = "test-session-A"; // bindSession default

const BULLETIN_TITLE = ".tug-pane-bulletin [data-title]";
const TOP_ROW = '[data-slot="session-transcript-top-row"]';
const textOf = (selector: string): string =>
  `((document.querySelector(${JSON.stringify(selector)})||{}).textContent||"")`;

let projectDir = "";

beforeAll(() => {
  if (!SHOULD_RUN) return;
  projectDir = mkdtempSync(join(tmpdir(), "at1025-part-missing-"));
});
afterAll(() => {
  if (projectDir !== "" && existsSync(projectDir)) {
    rmSync(projectDir, { recursive: true, force: true });
  }
});

const frame = (feedId: number, decoded: Record<string, unknown>) => ({
  op: "ingestFrame" as const,
  feedId,
  decoded: { ...decoded, tug_session_id: TUG_SESSION_ID },
});
const out = (decoded: Record<string, unknown>) => frame(CODE_OUTPUT_FEED, decoded);

const STARTED = out({ type: "replay_started" });
const COMPLETE = out({
  type: "replay_complete",
  count: 1,
  firstLoadedTurnIndex: 0,
  totalTurns: 1,
  hasOlder: false,
});
const REFUSED = frame(CONTROL_FEED, {
  type: "frame_refused",
  feed: CODE_OUTPUT_FEED,
  feed_name: "CodeOutput",
  frame_type: "replay_batch",
  size: 78_000_000,
  limit: 16_777_216,
});
const TURN = [
  out({ type: "add_user_message", content: [{ type: "text", text: "hello" }] }),
  out({ type: "assistant_text", status: "complete", msg_id: "m-1", text: "hi there", is_partial: false, rev: 0, seq: 0 }),
  out({ type: "turn_complete", seq: 0, msg_id: "m-1", result: "success" }),
];

describe.skipIf(!SHOULD_RUN)("AT1025: a card says part of its transcript is missing", () => {
  test(
    "a refused batch is said on the card and in the top row; a whole replay takes it back",
    async () => {
      const app = await launchTugApp({ testName: "at1025-transcript-part-missing" });
      try {
        await app.seedDeckState({ state: sessionCardShape(SESSION_CARD_SIZE_COMPACT), focusCardId: "A" });
        await app.waitForCondition<boolean>(
          `(typeof window.__tug !== "undefined") && window.__tug.assertHostRootRegistered("A")`,
          { timeoutMs: 15_000 },
        );
        await app.bindSession("A", { projectDir, sessionMode: "resume" });
        await app.awaitEngineReady("A", { timeoutMs: 15_000 });
        const body = app.body("A");

        // The whole of a one-turn session was in the batch tugcast refused.
        for (const action of [STARTED, REFUSED, COMPLETE]) await app.driveSession("A", action);

        await body.waitForCondition<boolean>(
          `${textOf(BULLETIN_TITLE)}.indexOf("Part of this transcript couldn't be loaded") !== -1`,
          { timeoutMs: 6000 },
        );
        await body.waitForCondition<boolean>(
          `${textOf(TOP_ROW)}.indexOf("Part could not be loaded") !== -1`,
          { timeoutMs: 6000 },
        );
        expect(await body.evalJS<string>(textOf(TOP_ROW))).not.toContain("All loaded");
        // It is a fact about the transcript, not a failure of the session.
        expect(
          await body.evalJS<boolean>(
            `(function(){var b=document.querySelector(".tug-pane-body");return b!==null && !b.hasAttribute("inert");})()`,
          ),
        ).toBe(true);

        // The transcript arrives whole.
        for (const action of [STARTED, ...TURN, COMPLETE]) await app.driveSession("A", action);

        await body.waitForCondition<boolean>(
          `${textOf(TOP_ROW)}.indexOf("All loaded") !== -1 && document.querySelector(${JSON.stringify(BULLETIN_TITLE)}) === null`,
          { timeoutMs: 6000 },
        );
        expect(await body.evalJS<string>(textOf(TOP_ROW))).not.toContain("Part could not be loaded");
      } finally {
        await app.close();
      }
    },
    TEST_TIMEOUT_MS,
  );
});
