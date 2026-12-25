/**
 * at0911-question-worked-past.test.ts — the question dialog for a question
 * the agent does not wait on.
 *
 * Codex may ask by message and go on working. Such a question holds nothing:
 * the composer keeps the keyboard and still takes words, the dialog stays when
 * the turn is over, and the choice made in it so far survives a trip to
 * another workspace. After the page reloads the engine offers it again, and
 * the answer is shown where it was asked, in a turn long committed.
 *
 * @family at0911
 * @covers tugdeck/src/components/tugways/chrome/session-question-dialog.tsx
 * @covers tugdeck/src/components/tugways/cards/blocks/ask-user-question-tool-block.tsx
 */

import { describe, expect, test } from "bun:test";

import { launchTugApp, type App } from "./_harness";
import type { SessionDriveAction } from "./_harness/client";
import { waitForBodyReady } from "./_harness/card-reach";
import { restoreSettled } from "./overlay-fixture";
import { mkTempTugbank, rmTempTugbank, seedTugbankForLaunch, tugbankWrite } from "./_harness/tugbank-helpers";

const SHOULD_RUN = process.env.TUGAPP_APP_TEST === "1";
const SID = "at0911-past";
const MSG = `${SID}-m`;
const TOOL = `${SID}-tu`;
const FEED_CODE_OUTPUT = 0x40;
const CARD = '[data-card-id="A"]';
const BLOCK = `${CARD} [data-slot="ask-user-question-tool-block"]`;
const DIALOG = `${BLOCK} [data-slot="session-question-dialog"]`;
const COMPOSER = `${CARD} [data-slot="prompt-entry"] .cm-content`;
const QUESTION = "Which colour should the hull be?";
const HOME = "space-session";
const AWAY = "space-plain";

const pane = (id: string, cardId: string, family: string) => ({
  id,
  position: { x: 40, y: 40 },
  size: { width: 900, height: 660 },
  cardIds: [cardId],
  activeCardId: cardId,
  title: "",
  acceptsFamilies: [family],
});

const LAYOUT = {
  version: 5,
  activeSpaceId: HOME,
  spaces: [
    {
      id: HOME,
      name: "Session",
      deck: {
        cards: [{ id: "A", componentId: "session", title: "Session", closable: true }],
        panes: [pane("p-a", "A", "maker")],
        activePaneId: "p-a",
        imposition: { kind: "one-up", sidebars: {} },
      },
    },
    {
      id: AWAY,
      name: "Plain",
      deck: {
        cards: [{ id: "T", componentId: "text", title: "File", closable: true }],
        panes: [pane("p-t", "T", "standard")],
        activePaneId: "p-t",
        imposition: { kind: "one-up", sidebars: {} },
      },
    },
  ],
};

function frame(decoded: Record<string, unknown>): SessionDriveAction {
  return { op: "ingestFrame", feedId: FEED_CODE_OUTPUT, decoded: { tug_session_id: SID, ...decoded } };
}

const input = { questions: [{ question: QUESTION, multiSelect: false, options: [{ label: "red" }, { label: "blue" }] }] };
const call = { tool_name: "AskUserQuestion", tool_use_id: TOOL, input };
const CALLED = frame({ type: "tool_use", msg_id: MSG, seq: 1, ...call });
const OFFERED = frame({
  type: "control_request_forward",
  request_id: `${SID}-rq`,
  is_question: true,
  holds_turn: false,
  ...call,
});
const SAID = frame({ type: "assistant_text", msg_id: MSG, block_index: 1, text: "Sanding meanwhile.", is_partial: false, seq: 2 });
const ENDED = frame({ type: "turn_complete", msg_id: MSG, seq: 3, result: "success" });

interface Reading {
  open: boolean;
  checked: string | null;
  held: boolean;
  draft: string;
  keyInComposer: boolean;
  /** The answer the block shows, once it is over. */
  answer: string | null;
}

function read(app: App): Promise<Reading> {
  return app.body("A").evalJS<Reading>(`(function(){
  var dlg = document.querySelector(${JSON.stringify(DIALOG)});
  var on = dlg === null ? null : dlg.querySelector('[data-option-label][aria-checked="true"]');
  var root = document.querySelector(${JSON.stringify(`${CARD} [data-slot="session-card"]`)});
  var composer = document.querySelector(${JSON.stringify(COMPOSER)});
  var answer = document.querySelector(${JSON.stringify(`${BLOCK} [data-slot="question-summary-row-answer"]`)});
  return {
    open: dlg !== null,
    checked: on === null ? null : on.getAttribute("data-option-label"),
    held: root !== null && root.hasAttribute("data-inline-dialog-pending"),
    draft: composer === null ? "" : composer.textContent,
    keyInComposer: composer !== null && composer.contains(document.activeElement),
    answer: dlg !== null || answer === null ? null : answer.textContent.replace("→", "").trim(),
  };
})()`);
}

async function waitOpen(app: App): Promise<void> {
  await app.body("A").waitForCondition<boolean>(`document.querySelector(${JSON.stringify(DIALOG)}) !== null`, {
    timeoutMs: 10_000,
  });
}

/** Click the first element `find` answers with, once it is on screen. */
async function click(app: App, find: string): Promise<void> {
  await app.body("A").waitForCondition<boolean>(
    `(function(){
  var hit = ${find};
  if (hit === undefined || hit === null) return false;
  hit.setAttribute("data-at-target", "at0911-past");
  var r = hit.getBoundingClientRect();
  var under = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
  if (under !== null && (under === hit || hit.contains(under))) return true;
  hit.scrollIntoView({ block: "center" });
  return false;
})()`,
    { timeoutMs: 10_000 },
  );
  await app.body("A").nativeClickAtElement(`[data-at-target="at0911-past"]`);
  await app.body("A").evalJS<null>(`(document.querySelector('[data-at-target="at0911-past"]')?.removeAttribute("data-at-target"), null)`);
}

/** The live option reading `label`, past the panel's hidden sizers. */
const option = (label: string) =>
  `Array.from(document.querySelectorAll(${JSON.stringify(`${DIALOG} [data-slot="session-question-dialog-panel-face"] [data-option-label="${label}"]`)})).pop()`;

async function showSpace(app: App, spaceId: string): Promise<void> {
  await app.evalJS<null>(`(window.tugdeck.lab.dispatch("activate-space", { spaceId: ${JSON.stringify(spaceId)} }), null)`);
  await app.waitForCondition<boolean>(`window.tugdeck.diag.getSpaces().activeSpaceId === ${JSON.stringify(spaceId)}`, {
    timeoutMs: 8_000,
  });
}

describe.skipIf(!SHOULD_RUN)("AT0911: a question the agent works on past", () => {
  test("holds nothing, outlives its turn, a workspace switch and a reload, and is answered where it was asked", async () => {
    const tugbankPath = mkTempTugbank();
    seedTugbankForLaunch(tugbankPath);
    tugbankWrite(tugbankPath, "dev.tugapp.deck.layout", "layout", "json", JSON.stringify(LAYOUT));
    const app = await launchTugApp({
      testName: "at0911-question-worked-past",
      env: { TUGBANK_PATH: tugbankPath },
      persistInTestMode: true,
      restoreInTestMode: true,
    });
    try {
      await waitForBodyReady(app, "A");
      await app.bindSession("A", { tugSessionId: SID });
      await app.awaitEngineReady("A", { timeoutMs: 20_000 });
      await app.body("A").nativeClickAtElement(COMPOSER);
      await app.driveSessionBatch("A", [{ op: "send", text: "paint the boat" }, CALLED, OFFERED, SAID]);
      await waitOpen(app);

      await app.nativeType("use primer");
      await app.body("A").waitForCondition<boolean>(
        `document.querySelector(${JSON.stringify(COMPOSER)}).textContent.indexOf("use primer") !== -1`,
        { timeoutMs: 5_000 },
      );
      expect(await read(app), "ASKED: the composer keeps the keyboard beside the open question").toMatchObject({
        open: true,
        held: false,
        keyInComposer: true,
      });

      await click(app, option("blue"));
      await app.driveSession("A", ENDED);
      expect(await read(app), "ENDED: the turn is over and the question is not").toMatchObject({
        open: true,
        checked: "blue",
        held: false,
        draft: "use primer",
      });

      await showSpace(app, AWAY);
      await showSpace(app, HOME);
      await waitOpen(app);
      expect(await read(app), "SWITCHED: the choice made so far is still there").toMatchObject({ open: true, checked: "blue" });

      await app.body("A").evalJS<boolean>(`(window.__at0911Kept = true)`);
      await app.appReload();
      await app.body("A").evalJS<null>(`(location.reload(), null)`).catch(() => null);
      await app.body("A").waitForCondition<boolean>(
        `window.__at0911Kept !== true && typeof window.__tug !== "undefined"`,
        { timeoutMs: 15_000 },
      );
      await waitForBodyReady(app, "A");
      await app.bindSession("A", { tugSessionId: SID, sessionMode: "resume" });
      await app.awaitEngineReady("A", { timeoutMs: 20_000 });
      // The journal, and then the question the engine still has open.
      await app.driveSessionBatch("A", [
        frame({ type: "replay_started" }),
        frame({ type: "add_user_message", content: [{ type: "text", text: "paint the boat" }] }),
        CALLED,
        SAID,
        ENDED,
        frame({ type: "replay_complete", count: 1 }),
        OFFERED,
      ]);
      await waitOpen(app);
      expect((await read(app)).held, "RELOADED: the question is open again and holds nothing").toBe(false);
      // The gate over a resumed card takes any press made under it.
      await restoreSettled(app, "A");

      await click(app, option("blue"));
      expect((await read(app)).checked, "RELOADED: the press chose the option").toBe("blue");
      await click(
        app,
        `Array.from(document.querySelectorAll(${JSON.stringify(`${DIALOG} button`)})).find(function(b){ return b.textContent.trim() === "Submit" && !b.disabled; })`,
      );
      // As the engine reports an answer given after its turn.
      await app.driveSessionBatch("A", [
        frame({
          type: "tool_use_structured",
          tool_name: "AskUserQuestion",
          tool_use_id: TOOL,
          structured_result: { ...input, answers: { [QUESTION]: "blue" } },
        }),
        frame({ type: "tool_result", tool_use_id: TOOL, output: "blue", is_error: false }),
      ]);
      await app.body("A").waitForCondition<boolean>(`document.querySelector(${JSON.stringify(DIALOG)}) === null`, {
        timeoutMs: 10_000,
      });
      expect((await read(app)).answer, "ANSWERED: the block that asked shows the answer").toBe("blue");
    } catch (err) {
      const tail = app.tailLog(200);
      if (tail !== "") process.stderr.write(`\n[at0911-question-worked-past] log tail:\n${tail}\n`);
      throw err;
    } finally {
      await app.close();
      rmTempTugbank(tugbankPath);
    }
  }, 120_000);
});
