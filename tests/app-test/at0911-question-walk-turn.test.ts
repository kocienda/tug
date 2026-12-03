/**
 * at0911-question-walk-turn.test.ts — the question dialog's keyboard walk,
 * hosted by a turn's `AskUserQuestion`.
 *
 * The walk is `question-walk-fixture.ts`, and the arc's stop receipt runs
 * the same one in `at0911-question-walk-arc-send` and `-arc-cancel`. Here a
 * streamed turn asks: the walk sends an answer, and the dialog leaves with
 * the card's hold; a second question is cancelled with Escape, and the turn
 * is interrupted.
 *
 * Between the two it takes the reading the arc's brief left open: whether a
 * pending dialog's row stays mounted when the transcript is scrolled away
 * from it. The transcript evicts offscreen rows, so the reading is noted
 * whichever way it falls; what is asserted is the part that must hold either
 * way, that the composer stays stood down while the row is away and the
 * dialog takes the keyboard again when the reader comes back.
 *
 * @family at0911
 * @covers tugdeck/src/components/tugways/chrome/session-question-dialog.tsx
 * @covers tugdeck/src/components/tugways/cards/blocks/ask-user-question-tool-block.tsx
 */

import { describe, expect, test } from "bun:test";

import { launchTugApp, note, type App } from "./_harness";
import type { SessionDriveAction } from "./_harness/client";
import { waitForBodyReady } from "./_harness/card-reach";
import { sessionCardShape } from "./_harness/shapes";
import { expectKeyAt, expectStoodDown, walkToCancel, walkToSend, type WalkHost } from "./question-walk-fixture";

const SHOULD_RUN = process.env.TUGAPP_APP_TEST === "1";
const SID = "at0911-turn";
const FEED_CODE_OUTPUT = 0x40;
const TURNS = 30;
const CARD = '[data-card-id="A"]';
const SCROLLER = '[data-tug-scroll-key="session-card-transcript"]';
const HOST: WalkHost = {
  card: CARD,
  dialog: `${CARD} [data-slot="ask-user-question-tool-block"] [data-slot="session-question-dialog"]`,
};
const SUBMIT_MODE = `(function(){var b=document.querySelector(${JSON.stringify(
  `${CARD} .tug-prompt-entry-submit-button`,
)});return b===null?"":(b.getAttribute("data-mode")||"");})()`;

function frame(decoded: Record<string, unknown>): SessionDriveAction {
  return { op: "ingestFrame", feedId: FEED_CODE_OUTPUT, decoded: { tug_session_id: SID, ...decoded } };
}

function seedTurn(app: App, n: number): Promise<void> {
  const msgId = `${SID}-m${n}`;
  return app.driveSessionBatch("A", [
    { op: "send", text: `prompt ${n}` },
    frame({ type: "prompt_anchor", promptUuid: `${SID}-u${n}` }),
    frame({ type: "content_block_start", msg_id: msgId, block_index: 0, kind: "text" }),
    frame({
      type: "assistant_text",
      seq: 0,
      rev: 0,
      status: "complete",
      msg_id: msgId,
      block_index: 0,
      text: `## reply ${n}\n\nA paragraph of reply ${n}, long enough to give its row some height.\n\n- marker ${n}`,
      is_partial: false,
    }),
    frame({ type: "turn_complete", seq: 0, msg_id: msgId, result: "success" }),
  ]);
}

/** A live single-select question in a streamed turn; returns its msg id. */
async function ask(app: App, tag: string): Promise<string> {
  const msgId = `${SID}-q-${tag}`;
  const questions = [
    {
      question: "Which cover hides the band?",
      header: "Cover",
      multiSelect: false,
      options: [
        { label: "a new one", description: "adds a cover of its own" },
        { label: "the neighbour", description: "widens the neighbour over the band" },
      ],
    },
  ];
  await app.driveSessionBatch("A", [
    { op: "send", text: `ask me ${tag}` },
    frame({
      type: "tool_use",
      msg_id: msgId,
      tool_use_id: `${SID}-tu-${tag}`,
      tool_name: "AskUserQuestion",
      input: { questions },
      seq: 1,
    }),
    frame({
      type: "control_request_forward",
      request_id: `${SID}-rq-${tag}`,
      tool_use_id: `${SID}-tu-${tag}`,
      is_question: true,
      tool_name: "AskUserQuestion",
      input: { questions },
    }),
  ]);
  await app.body("A").waitForCondition<boolean>(`document.querySelector(${JSON.stringify(HOST.dialog)}) !== null`, {
    timeoutMs: 10_000,
  });
  return msgId;
}

async function frames(app: App): Promise<void> {
  await app.body("A").evalJS<boolean>(
    `(function(){ window.__at0911 = false; requestAnimationFrame(function(){ requestAnimationFrame(function(){ window.__at0911 = true; }); }); return true; })()`,
  );
  await app.body("A").waitForCondition<boolean>(`window.__at0911 === true`, { timeoutMs: 5_000 });
}

describe.skipIf(!SHOULD_RUN)("AT0911: the question walk, on a turn's question", () => {
  test("keys and clicks answer a turn's question, and Escape interrupts it", async () => {
    const app = await launchTugApp({ testName: "at0911-question-walk-turn" });
    try {
      await app.enableDeckTrace(true);
      await app.seedDeckState({ state: sessionCardShape({ width: 900, height: 660 }), focusCardId: "A" });
      await waitForBodyReady(app, "A");
      await app.bindSession("A", { tugSessionId: SID });
      await app.awaitEngineReady("A", { timeoutMs: 20_000 });
      for (let n = 0; n < TURNS; n += 1) await seedTurn(app, n);

      // --- the walk to a sent answer ---------------------------------
      const first = await ask(app, "send");
      const sent = await walkToSend(app, HOST);
      expect(sent).toBe("a new one");
      await app.body("A").waitForCondition<boolean>(
        `document.querySelector(${JSON.stringify(HOST.dialog)}) === null`,
        { timeoutMs: 10_000 },
      );
      expect(
        await app.body("A").evalJS<boolean>(
          `document.querySelector(${JSON.stringify(`${CARD} [data-slot="session-card"]`)}).hasAttribute("data-inline-dialog-pending")`,
        ),
        "SENT: the card lets go once the answer is sent",
      ).toBe(false);
      await app.driveSession("A", frame({ type: "turn_complete", seq: 0, msg_id: first, result: "success" }));

      // --- scrolled away and back ------------------------------------
      await ask(app, "cancel");
      await frames(app);
      await app.body("A").evalJS<number>(
        `(function(){ var el = document.querySelector(${JSON.stringify(SCROLLER)}); el.scrollTop = 0; return el.scrollTop; })()`,
      );
      await frames(app);
      await frames(app);
      const away = await app.body("A").evalJS<{ mounted: boolean; evicting: boolean }>(
        `(function(){
  var el = document.querySelector(${JSON.stringify(SCROLLER)});
  return {
    mounted: document.querySelector(${JSON.stringify(HOST.dialog)}) !== null,
    evicting: el !== null && el.hasAttribute("data-evict-active"),
  };
})()`,
      );
      note("at0911 scrolled away from a pending question", JSON.stringify(away));
      const held = await app.body("A").evalJS<boolean>(
        `document.querySelector(${JSON.stringify(`${CARD} [data-slot="session-card"]`)}).hasAttribute("data-inline-dialog-pending")`,
      );
      expect(held, "AWAY: the card stays held while the question's row is scrolled away").toBe(true);
      await app.body("A").evalJS<number>(
        `(function(){ var el = document.querySelector(${JSON.stringify(SCROLLER)}); el.scrollTop = el.scrollHeight; return el.scrollTop; })()`,
      );
      await app.body("A").waitForCondition<boolean>(`document.querySelector(${JSON.stringify(HOST.dialog)}) !== null`, {
        timeoutMs: 10_000,
      });
      await expectKeyAt(app, HOST, "options", "BACK: the dialog takes the keyboard again on return");
      await expectStoodDown(app, HOST, "BACK");

      // --- the walk to a cancel --------------------------------------
      await walkToCancel(app, HOST);
      await app.body("A").waitForCondition<boolean>(`${SUBMIT_MODE} === "stopping"`, { timeoutMs: 6_000 });
      expect(await app.body("A").evalJS<string>(SUBMIT_MODE), "ESCAPE: Escape interrupts the turn").toBe("stopping");
    } catch (err) {
      const tail = app.tailLog(200);
      if (tail !== "") process.stderr.write(`\n[at0911-question-walk-turn] log tail:\n${tail}\n`);
      throw err;
    } finally {
      await app.close();
    }
  }, 120_000);
});
