/**
 * at0911-question-typed-answer.test.ts — the question dialog for a question
 * that offers no choices.
 *
 * Codex may ask for something only the user can name, with no options at all.
 * The dialog then has a text field and nothing to choose from: the keyboard
 * opens in the field, Submit waits for an answer, and the typed answer is
 * sent and shown. A second question asked while the first is open is drawn
 * once the first is answered, and one closed with no answer stays on the card
 * as unanswered instead of leaving it.
 *
 * @family at0911
 * @covers tugdeck/src/components/tugways/chrome/session-question-dialog.tsx
 * @covers tugdeck/src/components/tugways/cards/blocks/ask-user-question-tool-block.tsx
 */

import { describe, expect, test } from "bun:test";

import { launchTugApp, type App } from "./_harness";
import type { SessionDriveAction } from "./_harness/client";
import { waitForBodyReady } from "./_harness/card-reach";
import { sessionCardShape } from "./_harness/shapes";
import { expectKeyAt, expectStoodDown, type WalkHost } from "./question-walk-fixture";

const SHOULD_RUN = process.env.TUGAPP_APP_TEST === "1";
const SID = "at0911-typed";
const MSG = `${SID}-m`;
const FEED_CODE_OUTPUT = 0x40;
const CARD = '[data-card-id="A"]';
const BLOCK = `${CARD} [data-slot="ask-user-question-tool-block"]`;
const HOST: WalkHost = { card: CARD, dialog: `${BLOCK} [data-slot="session-question-dialog"]` };
const NAME = "What should the boat be named?";
const PORT = "Which port does it sail from?";

function frame(decoded: Record<string, unknown>): SessionDriveAction {
  return { op: "ingestFrame", feedId: FEED_CODE_OUTPUT, decoded: { tug_session_id: SID, ...decoded } };
}

/** The frames of one question with no choices. */
function asking(tag: string, question: string): SessionDriveAction[] {
  const input = { questions: [{ question, multiSelect: false, options: [] }] };
  const call = { tool_name: "AskUserQuestion", tool_use_id: `${SID}-tu-${tag}`, input };
  return [
    frame({ type: "tool_use", msg_id: MSG, seq: 1, ...call }),
    frame({ type: "control_request_forward", request_id: `${SID}-rq-${tag}`, is_question: true, ...call }),
  ];
}

interface Drawn {
  /** The question the open dialog is putting, if one is open. */
  asking: string | null;
  options: number;
  submitEnabled: boolean;
  /** Each question already over, with the answer its block shows. */
  over: Array<[string, string]>;
}

function drawn(app: App): Promise<Drawn> {
  return app.body("A").evalJS<Drawn>(`(function(){
  var dlg = document.querySelector(${JSON.stringify(HOST.dialog)});
  var head = dlg === null ? null : dlg.querySelector('[data-slot="session-question-dialog-panel-face"] .session-question-dialog-panel-heading');
  var submit = dlg === null ? undefined : Array.from(dlg.querySelectorAll("button")).find(function(b){ return b.textContent.trim() === "Submit"; });
  var over = [];
  document.querySelectorAll(${JSON.stringify(`${BLOCK} [data-slot="ask-user-question-tool-block-answered"]`)}).forEach(function(a){
    var row = a.querySelector('[data-slot="question-summary-row"]');
    var answer = row.querySelector('[data-slot="question-summary-row-answer"]').textContent.replace("→", "").trim();
    over.push([row.querySelector(".question-summary-row-heading").textContent.replace(/^\\s*1\\.\\s*/, "").trim(), answer]);
  });
  return {
    asking: head === null ? null : head.textContent.replace(/^\\s*1\\.\\s*/, "").trim(),
    options: dlg === null ? 0 : dlg.querySelectorAll("[data-option-label], .session-question-dialog-options-list").length,
    submitEnabled: submit !== undefined && !submit.disabled && submit.getAttribute("aria-disabled") !== "true",
    over: over,
  };
})()`);
}

/** Wait for the open dialog to be putting `question`. */
async function expectAsking(app: App, question: string, why: string): Promise<Drawn> {
  await app
    .body("A")
    .waitForCondition<boolean>(
      `(function(){ var d = document.querySelector(${JSON.stringify(HOST.dialog)}); return d !== null && d.textContent.indexOf(${JSON.stringify(question)}) !== -1; })()`,
      { timeoutMs: 10_000 },
    );
  const now = await drawn(app);
  expect(now.asking, why).toBe(question);
  return now;
}

describe.skipIf(!SHOULD_RUN)("AT0911: a question with no choices", () => {
  test("is a text field alone, and its typed answer is sent and shown", async () => {
    const app = await launchTugApp({ testName: "at0911-question-typed-answer" });
    try {
      await app.seedDeckState({ state: sessionCardShape({ width: 900, height: 660 }), focusCardId: "A" });
      await waitForBodyReady(app, "A");
      await app.bindSession("A", { tugSessionId: SID });
      await app.awaitEngineReady("A", { timeoutMs: 20_000 });
      await app.driveSessionBatch("A", [
        { op: "send", text: "ask me" },
        ...asking("name", NAME),
        ...asking("port", PORT),
      ]);

      const open = await expectAsking(app, NAME, "OPEN: the first question asked is the one shown");
      expect(open.options, "OPEN: there is nothing to choose from").toBe(0);
      expect(open.submitEnabled, "OPEN: Submit waits for an answer").toBe(false);
      expect(open.over, "OPEN: the second question is not drawn yet").toEqual([]);
      await expectKeyAt(app, HOST, "freetext", "OPEN: the keyboard opens in the text field");
      await expectStoodDown(app, HOST, "OPEN");

      await app.nativeType("Halcyon");
      await app.nativeKey("Return", ["shift"]);
      await expectKeyAt(app, HOST, "button:Submit", "TYPED: Shift-Return lands on Submit");
      expect((await drawn(app)).submitEnabled, "TYPED: the answer lights Submit").toBe(true);
      await app.nativeKey("Return");

      const next = await expectAsking(app, PORT, "SENT: the question that waited is shown");
      expect(next.over, "SENT: the first question shows its typed answer").toEqual([[NAME, "Halcyon"]]);
      await expectKeyAt(app, HOST, "freetext", "SENT: the keyboard moves to the next question's field");

      // The turn stops with the second still open.
      await app.driveSessionBatch("A", [
        frame({
          type: "tool_use_structured",
          tool_name: "AskUserQuestion",
          tool_use_id: `${SID}-tu-port`,
          structured_result: { answers: {}, interrupted: true },
        }),
        frame({ type: "tool_result", tool_use_id: `${SID}-tu-port`, output: "closed", is_error: false }),
        frame({ type: "turn_cancelled", msg_id: MSG, seq: 2, partial_result: "User interrupted" }),
      ]);
      await app.body("A").waitForCondition<boolean>(`document.querySelector(${JSON.stringify(HOST.dialog)}) === null`, {
        timeoutMs: 10_000,
      });
      expect((await drawn(app)).over, "STOPPED: the second question stays, unanswered").toEqual([
        [NAME, "Halcyon"],
        [PORT, ""],
      ]);
    } catch (err) {
      const tail = app.tailLog(200);
      if (tail !== "") process.stderr.write(`\n[at0911-question-typed-answer] log tail:\n${tail}\n`);
      throw err;
    } finally {
      await app.close();
    }
  }, 120_000);
});
