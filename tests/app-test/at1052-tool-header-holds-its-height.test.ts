/**
 * at1052-tool-header-holds-its-height.test.ts — a tool block whose header
 * holds text is the same height before that text arrives as after.
 *
 * A call is on screen under its tool's name before its input arrives. The
 * header used to be laid out one way with no text and another way with it,
 * 3px apart, so everything below the block hopped when the input landed.
 *
 * The drive: for each tool, a call with no input, its header measured; then
 * the same call with a short input, measured again. Bash has its own reading,
 * with Describe Commands on, in at1047.
 *
 * @covers tugdeck/src/components/tugways/blocks/block-chrome.tsx
 * @covers tugdeck/src/components/tugways/blocks/block-header.css
 * @covers tugdeck/src/components/tugways/cards/blocks/cron-tool-block.tsx
 * @covers tugdeck/src/components/tugways/cards/blocks/design-sync-tool-block.tsx
 * @covers tugdeck/src/components/tugways/cards/blocks/glob-tool-block.tsx
 * @covers tugdeck/src/components/tugways/cards/blocks/grep-tool-block.tsx
 * @covers tugdeck/src/components/tugways/cards/blocks/monitor-tool-block.tsx
 * @covers tugdeck/src/components/tugways/cards/blocks/remote-trigger-tool-block.tsx
 * @covers tugdeck/src/components/tugways/cards/blocks/report-findings-tool-block.tsx
 * @covers tugdeck/src/components/tugways/cards/blocks/save-plugin-tool-block.tsx
 * @covers tugdeck/src/components/tugways/cards/blocks/send-message-tool-block.tsx
 * @covers tugdeck/src/components/tugways/cards/blocks/share-onboarding-guide-tool-block.tsx
 * @covers tugdeck/src/components/tugways/cards/blocks/skill-tool-block.tsx
 * @covers tugdeck/src/components/tugways/cards/blocks/task-mgmt-tool-block.tsx
 * @covers tugdeck/src/components/tugways/cards/blocks/task-tool-block.tsx
 * @covers tugdeck/src/components/tugways/cards/blocks/web-fetch-tool-block.tsx
 * @covers tugdeck/src/components/tugways/cards/blocks/web-search-tool-block.tsx
 * @covers tugdeck/src/components/tugways/cards/blocks/workflow-tool-block.tsx
 * @covers tugdeck/src/components/tugways/cards/blocks/worktree-tool-block.tsx
 */

import { describe, expect, test } from "bun:test";

import { launchTugApp } from "./_harness";
import { sessionCardShape } from "./_harness/shapes";

const SHOULD_RUN = process.env.TUGAPP_APP_TEST === "1";
const TEST_TIMEOUT_MS = 120_000;
const FEED_CODE_OUTPUT = 0x40;
const SID = "at1052-A";

/** One tool per block, with an input whose header text fits on one line. */
const CALLS: ReadonlyArray<readonly [tool: string, input: Record<string, unknown>]> = [
  ["Grep", { pattern: "marmot" }],
  ["Glob", { pattern: "*.ts" }],
  ["Skill", { skill: "brief" }],
  ["WebFetch", { url: "https://docs.example/", prompt: "Read it" }],
  ["WebSearch", { query: "marmot" }],
  ["Agent", { description: "Look around", prompt: "Look", subagent_type: "Explore" }],
  ["SendMessage", { to: "scout", summary: "Say hello", message: "hello" }],
  ["Monitor", { command: "ls" }],
  ["CronCreate", { cron: "0 9 * * *", prompt: "Check" }],
  ["TaskStop", { task_id: "b12" }],
  ["EnterWorktree", { path: "out" }],
  ["RemoteTrigger", { action: "get", trigger_id: "t12" }],
  ["ReportFindings", { level: "high", findings: [] }],
  ["SavePlugin", { path: "out" }],
  ["Workflow", { name: "review" }],
  ["DesignSync", { method: "get_project", projectId: "p12" }],
  ["ShareOnboardingGuide", { short_code: "abc" }],
];

describe.skipIf(!SHOULD_RUN)("AT1052: a tool header holds its height when its text arrives", () => {
  test(
    "every text-headed block is one height with and without its text",
    async () => {
      const app = await launchTugApp({ testName: "at1052-tool-header-holds-its-height" });
      try {
        await app.seedDeckState({ state: sessionCardShape({ width: 900, height: 900 }), focusCardId: "A" });
        await app.waitForCondition<boolean>(
          `(typeof window.__tug !== "undefined") && window.__tug.assertHostRootRegistered("A")`,
        );
        await app.bindSession("A", { tugSessionId: SID });
        await app.awaitEngineReady("A", { timeoutMs: 20_000 });
        const card = app.body("A");
        const frame = (decoded: Record<string, unknown>): Promise<unknown> =>
          app.driveSession("A", {
            op: "ingestFrame",
            feedId: FEED_CODE_OUTPUT,
            decoded: { tug_session_id: SID, ...decoded },
          });
        await app.driveSession("A", { op: "send", text: "use every tool" });
        await frame({ type: "prompt_anchor", promptUuid: `${SID}-u1` });

        const before: Record<string, number> = {};
        const after: Record<string, number> = {};
        for (const [index, [tool, input]] of CALLS.entries()) {
          const id = `${SID}-tc${index}`;
          const use = (value: Record<string, unknown>): Promise<unknown> =>
            frame({
              type: "tool_use",
              msg_id: `${SID}-m${index}`,
              tool_use_id: id,
              tool_name: tool,
              input: value,
              seq: index + 1,
            });
          const header = `document.querySelector(${JSON.stringify(`[data-tool-use-id="${id}"].tool-block-chrome > .tool-call-header`)})`;
          // The header's text, without the buttons and clock seated in the same column.
          const text = `(function () {
            const detail = ${header}.querySelector(".tool-call-header-detail").cloneNode(true);
            const trailing = detail.querySelector(".tool-call-header-trailing");
            if (trailing !== null) trailing.remove();
            return detail.textContent;
          })()`;
          await use({});
          await card.waitForCondition<boolean>(`${header} !== null`, { timeoutMs: 10_000 });
          expect(await card.evalJS<string>(text), `${tool} has only its name`).toBe("");
          before[tool] = await card.evalJS<number>(`${header}.getBoundingClientRect().height`);
          await use(input);
          await card.waitForCondition<boolean>(`${text} !== ""`, { timeoutMs: 10_000 });
          after[tool] = await card.evalJS<number>(`${header}.getBoundingClientRect().height`);
          await frame({ type: "tool_result", tool_use_id: id, is_error: false, output: "ok\n" });
        }
        expect(after).toEqual(before);
      } finally {
        await app.close();
      }
    },
    TEST_TIMEOUT_MS,
  );
});
