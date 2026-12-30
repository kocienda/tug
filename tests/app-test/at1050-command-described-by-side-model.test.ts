/**
 * at1050-command-described-by-side-model.test.ts — a Bash call that reaches
 * tugcast with no description is given one line, and a card that reads the
 * call back later is given the same line from the session ledger.
 *
 * Codex's shell calls, and any Claude call that omits the field, arrive with
 * a command and no description. With Describe Commands on, tugcast asks its
 * shared side model for one line as the call opens, keeps it in the session
 * ledger, and sends it to the card as a `command_descriptions` frame. A
 * replayed call is never asked about again: the bridge reads the kept line
 * and sends it after the line that carried the call.
 *
 * ## How
 *
 * A stub session (`tugcode/src/stub-replay.ts`) plays two turns, each one
 * Bash call with no description, through the real tugcast. The side model
 * spawns no worker under an app-test, so the launch names its answer in
 * `TUG_DESCRIBE_COMMAND_SCRIPT`.
 *
 * The first turn is heard live: the call's header says the line, and its
 * well says a second model wrote it. The card is then put on another space
 * until its body is dormant, and the second turn's prompt reaches the session
 * from outside the card, so the body hears neither the call nor the line
 * written for it. Shown again, the body's catch-up replays that turn, and the
 * second call's header says the line: read back from the ledger, which is
 * the one place it can have come from. A stub session keeps no transcript
 * file, so this catch-up stands in for a reload; both are a replay through
 * the same bridge.
 *
 * @covers tugrust/crates/tugcast/src/describe_commands.rs
 * @covers tugrust/crates/tugcast/src/feeds/agent_supervisor/mod.rs
 * @covers tugrust/crates/tugcast/src/feeds/agent_bridge.rs
 * @covers tugrust/crates/tugcast/src/session_ledger.rs
 * @covers tugrust/crates/tugcast/src/shared_agent.rs
 * @covers tugdeck/src/lib/code-session-store/hooks/use-command-description.ts
 * @covers tugdeck/src/components/tugways/cards/blocks/bash-tool-block.tsx
 */

import { describe, expect, test } from "bun:test";
import { randomUUID } from "node:crypto";
import { mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { launchTugApp, TUGCODE_TRANSCRIPT_SCHEMA_VERSION, type BodyApp, type TugcodeTranscript } from "./_harness";
import { onTestRunEnd } from "./_harness/test-cleanup";
import { STUB_TRANSCRIPT_DIR_ENV, stubDirectory } from "./streaming-stub-fixture";
import { bodyOf, pollFor, promptPhase, sessionPane, waitForBody } from "./body-grounding/_bodies";

const SHOULD_RUN = process.env.TUGAPP_APP_TEST === "1";
const TEST_TIMEOUT_MS = 120_000;

const A = "at1050-a";
/** The body's delay before dormancy, shortened from five minutes. */
const DORMANT_AFTER_MS = 300;
/** Milliseconds between one stub output and the next. */
const PACE_MS = 100;
const IPC_VERSION = 2;
const ACTIVE_SPACE = "window.tugdeck.diag.getSpaces().activeSpaceId";
const LINE = "Count the lines in every source file";
const NOTE = "The heading above was written by a second model from this command, not by the model that ran it.";
const LIVE_CALL = "at1050-call-live";
const SLEPT_CALL = "at1050-call-slept";

function deck(): Record<string, unknown> {
  return {
    cards: [{ id: A, componentId: "session", title: "A", closable: true }],
    panes: [sessionPane(A, 0)],
    activePaneId: `${A}-pane`,
    imposition: { kind: "one-up", layout: "fit", sidebars: {} },
    hasFocus: true,
  };
}

/** Two turns, each one Bash call that names no description. */
function transcript(): TugcodeTranscript {
  const turn = (index: number, callId: string, command: string) => ({
    index,
    description: `a turn with one undescribed Bash call (${callId})`,
    outputs: [
      { type: "tool_use", msg_id: `stub-msg-${index}`, tool_use_id: callId, tool_name: "Bash", input: { command }, seq: 0, ipc_version: IPC_VERSION },
      { type: "tool_result", tool_use_id: callId, is_error: false, output: "412 total\n", ipc_version: IPC_VERSION },
      { type: "content_block_start", msg_id: `stub-msg-${index}`, block_index: 1, kind: "text", ipc_version: IPC_VERSION },
      { type: "assistant_text", msg_id: `stub-msg-${index}`, block_index: 1, seq: 1, rev: 0, text: "Counted.", is_partial: false, status: "complete", ipc_version: IPC_VERSION },
      { type: "turn_complete", msg_id: `stub-msg-${index}`, seq: 2, result: "success", ipc_version: IPC_VERSION },
    ],
  });
  return {
    schemaVersion: TUGCODE_TRANSCRIPT_SCHEMA_VERSION,
    tugcodeVersion: "stub",
    paceMs: PACE_MS,
    turns: [
      turn(0, LIVE_CALL, "find src -name '*.ts' | xargs wc -l"),
      turn(1, SLEPT_CALL, "find tests -name '*.ts' | xargs wc -l"),
    ],
  } as TugcodeTranscript;
}

const blockOf = (id: string): string => `[data-tool-use-id="${id}"].tool-block-chrome`;

interface Read {
  dormant: boolean;
  phase: string | null;
  live: string | null;
  slept: string | null;
  /** The second call's block is drawn at all. */
  sleptDrawn: boolean;
}

const READ = `(function () {
  const line = (id) => {
    const block = document.querySelector('[data-tool-use-id="' + id + '"].tool-block-chrome');
    const d = block === null ? null : block.querySelector('[data-slot="bash-tool-block-description"]');
    return d === null || getComputedStyle(d).display === "none" ? null : d.textContent;
  };
  return {
    dormant: window.__tug.bodyDormancy().dormant,
    phase: ${promptPhase},
    live: line(${JSON.stringify(LIVE_CALL)}),
    slept: line(${JSON.stringify(SLEPT_CALL)}),
    sleptDrawn: document.querySelector('[data-tool-use-id="${SLEPT_CALL}"].tool-block-chrome') !== null,
  };
})()`;

const read = (body: BodyApp): Promise<Read> => body.evalJS<Read>(READ);

describe.skipIf(!SHOULD_RUN)("AT1050: a call with no description is given one line, and keeps it", () => {
  test(
    "the line is written as the call opens, and a card that slept through a call reads its line back",
    async () => {
      const stubDir = stubDirectory();
      const app = await launchTugApp({
        testName: "at1050-command-described-by-side-model",
        env: { [STUB_TRANSCRIPT_DIR_ENV]: stubDir, TUG_DESCRIBE_COMMAND_SCRIPT: LINE },
      });
      try {
        await app.seedDeckState({ state: deck(), focusCardId: A });
        const tugSessionId = randomUUID();
        const projectDir = realpathSync(mkdtempSync(join(tmpdir(), "tug-at1050-project-")));
        onTestRunEnd(() => rmSync(projectDir, { recursive: true, force: true }));
        writeFileSync(join(stubDir, `${tugSessionId}.json`), JSON.stringify(transcript()));
        await app.spawnSessionNew(A, { tugSessionId, projectDir });
        await waitForBody(app, A);
        const body = app.body(A);
        await app.bodyDelays({ dormantAfterMs: DORMANT_AFTER_MS });
        // Held out of the kept set, so the body sleeps through a turn as a
        // card the shell does not keep would.
        await app.unkeptCards("all");
        await body.waitForCondition<boolean>(`${promptPhase} === "idle"`, { timeoutMs: 10_000 });

        // Describe Commands on, in the bank tugcast reads at each call.
        await body.evalJS(`(function () {
          fetch("/api/defaults/dev.tugapp.transcript/describe_commands", {
            method: "PUT",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ kind: "bool", value: true }),
          });
          return true;
        })()`);
        await body.waitForCondition<boolean>(`document.documentElement.hasAttribute("data-describe-commands")`, {
          timeoutMs: 10_000,
        });

        // ── Heard live: the call opens with its command and is given a line ──
        await body.driveSession({ op: "send", text: "How long is the source?" });
        const heard = await pollFor(() => read(body), (r) => r.live !== null && r.phase === "idle", 15_000);
        expect(heard.live, "the live call's header says the written line").toBe(LINE);
        await body.click(`${blockOf(LIVE_CALL)} [data-slot="tool-block-well-toggle"]`);
        await body.waitForCondition<boolean>(
          `document.querySelector(${JSON.stringify(`${blockOf(LIVE_CALL)} [data-slot="tool-block-well-note"]`)}) !== null`,
          { timeoutMs: 10_000 },
        );
        expect(
          await body.evalJS<string>(
            `document.querySelector(${JSON.stringify(`${blockOf(LIVE_CALL)} [data-slot="tool-block-well-note"]`)}).textContent`,
          ),
        ).toBe(NOTE);

        // ── The card is put away and sleeps ──────────────────────────────
        const home = await app.evalJS<string>(ACTIVE_SPACE);
        await app.evalJS<null>(`(window.tugdeck.lab.createSpace(), null)`);
        await pollFor(() => app.evalJS<string>(ACTIVE_SPACE), (id) => id !== home, 5_000);
        await pollFor(() => bodyOf(app, A), (b) => b?.shown === false, 5_000);
        const slept = await pollFor(() => read(body), (r) => r.dormant, 5_000);
        expect(slept.dormant, "the hidden card went dormant").toBe(true);

        // ── Asleep: a second call runs, is described, and the body hears neither ──
        const sentAt = Date.now();
        await body.driveSession({ op: "promptElsewhere", text: "And the tests?" });
        await Bun.sleep(Math.max(0, sentAt + 5 * PACE_MS + 1_500 - Date.now()));
        const asleep = await read(body);
        expect(asleep.dormant).toBe(true);
        expect(asleep.sleptDrawn, "the sleeping body heard nothing of the second call").toBe(false);

        // ── Shown again: the catch-up replays the call, and its line is read back ──
        await app.evalJS<null>(`(window.tugdeck.lab.dispatch("activate-space", { spaceId: ${JSON.stringify(home)} }), null)`);
        const back = await pollFor(() => read(body), (r) => !r.dormant && r.slept !== null, 15_000);
        expect(back.sleptDrawn, "the catch-up brought the second call back").toBe(true);
        expect(back.slept, "the replayed call's header says the line kept for it").toBe(LINE);
        expect(back.live, "the first call kept its line").toBe(LINE);
      } finally {
        await app.close();
      }
    },
    TEST_TIMEOUT_MS,
  );
});
