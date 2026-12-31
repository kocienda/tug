/**
 * at1049-described-command-preview.test.ts — in a condensed transcript, the
 * permission dialog still shows the command it is asking about.
 *
 * What a person approves is the command. So the dialog's preview of a
 * pending Bash call holds the command whole and no description, whatever the
 * view says, and its one-line clamp does not reach it: the
 * preview's own cap of eight rows, with a scroll past it, is the only limit.
 *
 * The drive: a condensed transcript, then a permission request for a Bash call
 * that carries a description and a command of several lines. The preview
 * holds a command element and no description element, the command element is
 * shown, it holds the command whole, and none of it is cut off. Going back to
 * verbose then changes nothing about it.
 *
 * @covers tugdeck/src/components/tugways/cards/blocks/bash-tool-block.tsx
 * @covers tugdeck/src/components/tugways/cards/blocks/bash-tool-block.css
 * @covers tugdeck/src/components/tugways/chrome/session-permission-dialog.tsx
 * @covers tugdeck/src/lib/transcript-view-store.ts
 */

import { describe, expect, test } from "bun:test";

import { launchTugApp } from "./_harness";
import { sessionCardShape } from "./_harness/shapes";
import { setTranscriptView, TRANSCRIPT_CONDENSED } from "./_harness/transcript-view";

const SHOULD_RUN = process.env.TUGAPP_APP_TEST === "1";
const TEST_TIMEOUT_MS = 120_000;
const FEED_CODE_OUTPUT = 0x40;
const SID = "at1049-A";
const PREVIEW = '[data-slot="session-permission-dialog"] .session-permission-dialog-preview';

/** Four short lines: under the preview's cap, so all of it should show. */
const COMMAND = ["mkdir -p out", "ls -la out", "du -sh out", "echo lastlinemarker"].join("\n");

interface Reading {
  on: boolean;
  command: string | null;
  commandShown: boolean;
  /** The command element shows all of its text. */
  whole: boolean;
  height: number;
  hasDescription: boolean;
}

describe.skipIf(!SHOULD_RUN)("AT1049: the permission preview shows the command, whichever way transcripts are drawn", () => {
  test(
    "condensed, a described call's preview is its command, whole",
    async () => {
      const app = await launchTugApp({ testName: "at1049-described-command-preview", transcriptView: "condensed" });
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
        await app.driveSession("A", { op: "send", text: "fetch the docs" });
        await frame({
          type: "assistant_text",
          status: "partial",
          msg_id: `${SID}-m1`,
          text: "Fetching the pages.",
          is_partial: true,
          rev: 0,
          seq: 0,
        });
        await frame({
          type: "control_request_forward",
          request_id: `${SID}-perm-1`,
          is_question: false,
          tool_name: "Bash",
          input: { command: COMMAND, description: "Fetch the pages and pack them" },
          permission_suggestions: [],
        });
        await card.waitForCondition<boolean>(
          `document.querySelector(${JSON.stringify(`${PREVIEW} [data-slot="bash-tool-block-command"]`)}) !== null`,
          { timeoutMs: 10_000 },
        );

        const READ = `(function () {
          const preview = document.querySelector(${JSON.stringify(PREVIEW)});
          const command = preview.querySelector('[data-slot="bash-tool-block-command"]');
          return {
            on: ${TRANSCRIPT_CONDENSED},
            command: command.textContent,
            commandShown: getComputedStyle(command).display !== "none",
            whole: command.scrollHeight <= command.clientHeight + 1,
            height: command.getBoundingClientRect().height,
            hasDescription: preview.querySelector('[data-slot="bash-tool-block-description"]') !== null,
          };
        })()`;
        const reading = await card.evalJS<Reading>(READ);
        expect(reading.on).toBe(true);
        expect(reading.hasDescription, "the preview holds no description").toBe(false);
        expect(reading.commandShown, "the preview shows the command").toBe(true);
        expect(reading.command).toBe(COMMAND);
        expect(reading.whole, "none of the command is cut off").toBe(true);

        // Verbose, the preview is what it was: the view never reached it.
        await setTranscriptView(card, "verbose");
        const off = await card.evalJS<Reading>(READ);
        expect(off.height, "the view does not change the preview's command").toBe(reading.height);
        expect(off.whole).toBe(true);
      } finally {
        await app.close();
      }
    },
    TEST_TIMEOUT_MS,
  );
});
