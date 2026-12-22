/**
 * at1005-codex-session-account.test.ts — a Codex session says which OpenAI
 * account it runs on, and a spend limit on a key stops it with an alert
 * ([AT1005]).
 *
 * ## Why this exists
 *
 * Whether a session is spending the ChatGPT plan or an API key billed by the
 * token follows the account its process was started on, which only the
 * session's own metadata carries. In the real app:
 *
 *   1. **The chip and the AI Model Settings sheet name the account**, with
 *      that account's usage link, and both follow a change of account while
 *      the sheet is up.
 *   2. **A turn refused at a key's spend limit draws the limit alert** under
 *      its own title, with Codex's text and the API usage link.
 *
 * No `codex` runs: the frames are the ones tugcode sends.
 *
 * @covers tugdeck/src/components/chrome/chatgpt-plan.tsx
 * @covers tugdeck/src/components/tugways/cards/ai-chip.tsx
 * @covers tugdeck/src/components/tugways/cards/ai-config-sheet.tsx
 * @covers tugdeck/src/components/tugways/cards/session-usage-limit-notice.tsx
 * @covers tugdeck/src/lib/session-metadata-store.ts
 */

import { describe, expect, test } from "bun:test";

import { launchTugApp } from "./_harness";
import type { SessionDriveAction } from "./_harness/client";
import { sessionCardShape } from "./_harness/shapes";

const SHOULD_RUN = process.env.TUGAPP_APP_TEST === "1";
const TEST_TIMEOUT_MS = 60_000;
const FEED_CODE_OUTPUT = 0x40;
const SID = "at1005-A";
const MSG = `${SID}-m1`;

const CHIP = '[data-slot="ai-chip"]';
const LINE = '[data-slot="ai-config-sheet"] [data-slot="chatgpt-plan-line"]';
const NOTICE = ".session-usage-limit-notice";

/** What an account's surface says and where its link goes, or null when it is not up. */
function reading(scope: string): string {
  return `(function () {
    var el = document.querySelector(${JSON.stringify(scope)});
    var link = el && el.querySelector('[data-slot="chatgpt-manage-usage"]');
    return link ? { text: el.textContent, href: link.getAttribute("data-href") } : null;
  })()`;
}

const says = (selector: string, text: string): string => `(function () {
  var el = document.querySelector(${JSON.stringify(selector)});
  return el !== null && el.textContent.indexOf(${JSON.stringify(text)}) !== -1;
})()`;

function metadata(account: "plan" | "key"): Record<string, unknown> {
  return { type: "system_metadata", cwd: "/p", engine: "codex", account, model: "gpt-5.5", ipc_version: 2 };
}

function frame(decoded: Record<string, unknown>): SessionDriveAction {
  return { op: "ingestFrame", feedId: FEED_CODE_OUTPUT, decoded: { tug_session_id: SID, ...decoded } };
}

describe.skipIf(!SHOULD_RUN)("AT1005: the account a Codex session runs on", () => {
  test(
    "the chip, the sheet and the spend-limit alert name the session's own account",
    async () => {
      const app = await launchTugApp({ testName: "at1005-codex-session-account" });
      try {
        await app.seedDeckState({ state: sessionCardShape({ width: 820, height: 640 }), focusCardId: "A" });
        await app.bindSession("A", { tugSessionId: SID });
        await app.awaitEngineReady("A");
        const card = app.body("A");

        await app.ingestSessionMetadata("A", metadata("key"));
        await card.waitForCondition<boolean>(says(CHIP, "Using API key"), { timeoutMs: 8000 });

        await card.click(CHIP);
        await card.waitForCondition<boolean>(says(LINE, "Using API key"), { timeoutMs: 8000 });
        expect(await card.evalJS<unknown>(reading(LINE))).toEqual({
          text: "Using API keyAPI usage",
          href: "https://platform.openai.com/usage",
        });

        // The session's process restarts on the plan while the sheet is up.
        await app.ingestSessionMetadata("A", metadata("plan"));
        await card.waitForCondition<boolean>(says(LINE, "Using ChatGPT plan"), { timeoutMs: 8000 });
        expect(await card.evalJS<unknown>(reading(LINE))).toEqual({
          text: "Using ChatGPT planManage usage",
          href: "https://chatgpt.com/settings/usage",
        });
        expect(await card.evalJS<boolean>(says(CHIP, "Using ChatGPT plan"))).toBe(true);
        await card.click('[data-slot="ai-config-cancel"]');

        await app.driveSessionBatch("A", [
          { op: "send", text: "hi" },
          frame({
            type: "content_block_start",
            msg_id: MSG,
            block_index: 0,
            kind: "text",
            api_error: { error: "projectSpendLimitExceeded" },
          }),
          frame({
            type: "assistant_text",
            seq: 0,
            rev: 0,
            status: "complete",
            msg_id: MSG,
            block_index: 0,
            text: "This project has reached its spend limit.",
            is_partial: false,
          }),
          frame({ type: "turn_complete", seq: 0, msg_id: MSG, result: "error" }),
        ]);
        await card.waitForCondition<boolean>(says(NOTICE, "API spend limit reached"), { timeoutMs: 8000 });
        const notice = await card.evalJS<{ text: string; href: string }>(reading(NOTICE));
        expect(notice.text).toContain("This project has reached its spend limit.");
        expect(notice.href).toBe("https://platform.openai.com/usage");
      } catch (err) {
        process.stderr.write(`\n[at1005] log tail:\n${app.tailLog(200)}\n`);
        throw err;
      } finally {
        await app.close();
      }
    },
    TEST_TIMEOUT_MS,
  );
});
