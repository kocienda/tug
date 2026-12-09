/**
 * at0942-clear-keeps-its-new-session.test.ts — after `/clear`, the card's
 * next prompt reaches a session tugcast still holds.
 *
 * ## Why this exists
 *
 * `/clear` moves a card onto a fresh session. It used to do that with two
 * frames: a `spawn_session` for the new one and a `close_session` for the
 * old. tugcast resolves a close to the whole card — every bridge the card
 * holds goes — so the close took the session it had just spawned along with
 * the one it named. The card was left bound to a session tugcast had
 * forgotten, and its next prompt was answered `session_unknown`: a red
 * "Session unknown" banner and a card that could not be used again
 * (kocienda/tug#179). No test sent a prompt after a `/clear`, so nothing
 * went red when the card-wide close landed.
 *
 * The clear is now one plain spawn, and tugcast closes every other session
 * the card holds once it is acknowledged, sparing the new one.
 *
 * ## What it reads
 *
 * The gesture is the real one: `/clear` typed into the card's entry and sent.
 * The card must re-bind to a different tug session, and a prompt sent after
 * that must show in the transcript without the card erroring as
 * `Session unknown`. tugcast answers a prompt for a session it does not hold
 * at once, from its dispatcher, before any subprocess is involved; so the
 * banner is watched for a second after the prompt lands and no longer.
 *
 * ## The gate
 *
 * The prompt goes to a real tugcode, as a card's own would. What claude does
 * with it is not this file's business and is not waited for, so the file
 * needs no credentials the harness lacks and runs in the ordinary selection.
 *
 * @covers tugdeck/src/lib/session-lifecycle.ts
 * @covers tugrust/crates/tugcast/src/feeds/agent_supervisor/spawn.rs
 */

import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { randomUUID } from "node:crypto";
import { mkdtempSync, realpathSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { launchTugApp, note, type App } from "./_harness";
import { sessionCardShape } from "./_harness/shapes";
import { claudeProjectDir } from "./_harness/claude-home";
import { settleFor } from "./body-grounding/_bodies";

const SHOULD_RUN = process.env.TUGAPP_APP_TEST === "1";

const TEST_TIMEOUT_MS = 120_000;

/** The word the prompt after the clear carries. */
const WORD = "COPPER-HERON";
/** How long the card is watched for the refusal after its prompt shows. */
const REFUSAL_WATCH_MS = 1_000;

const CARD = '[data-card-id="A"]';
const TRANSCRIPT = `${CARD} .session-card-transcript`;
const EDITOR = `${CARD} [data-slot="tug-text-editor"] .cm-content`;

let projectDir = "";

beforeAll(() => {
  if (!SHOULD_RUN) return;
  projectDir = realpathSync(mkdtempSync(join(tmpdir(), "at0942-")));
});

afterAll(() => {
  if (projectDir === "") return;
  rmSync(projectDir, { recursive: true, force: true });
  rmSync(claudeProjectDir(projectDir), { recursive: true, force: true });
});

/** The tug session the deck has card A bound to, or `""` while it has none. */
const BOUND_SID = `(() => { try { return window.__tug.cardLineFacts("A").tugSessionId; } catch { return ""; } })()`;

/** Whether the card's body shows the `session_unknown` banner. */
const REFUSED = `(document.querySelector(${JSON.stringify(CARD)})?.textContent ?? "").includes("Session unknown")`;

/** Type a line into the card's entry and send it, dismissing any completion popup first. */
async function typeAndSend(app: App, text: string): Promise<void> {
  await app.body("A").nativeClickAtElement(EDITOR);
  await app.nativeType(text);
  await new Promise((r) => setTimeout(r, 200));
  await app.nativeKey("Escape");
  await new Promise((r) => setTimeout(r, 200));
  await app.nativeKey("Return", ["cmd"]);
}

describe.skipIf(!SHOULD_RUN)("AT0942: /clear keeps the session it opens", () => {
  test(
    "a prompt sent after /clear is not answered session_unknown",
    async () => {
      const app = await launchTugApp({ testName: "at0942-clear-keeps-its-new-session" });
      try {
        await app.seedDeckState({ state: sessionCardShape(), focusCardId: "A" });
        await app.waitForCondition<boolean>(
          `(typeof window.__tug !== "undefined") && window.__tug.assertHostRootRegistered("A")`,
          { timeoutMs: 30_000 },
        );
        const firstSid = randomUUID();
        await app.spawnSessionNew("A", { tugSessionId: firstSid, projectDir });
        await app.waitForCondition<boolean>(`${BOUND_SID} === ${JSON.stringify(firstSid)}`, {
          timeoutMs: 30_000,
        });
        await app.body("A").waitForCondition<boolean>(
          `document.querySelector(${JSON.stringify(EDITOR)}) !== null`,
          { timeoutMs: 30_000 },
        );

        // ---- The clear: the card re-binds to a different session ----
        await typeAndSend(app, "/clear");
        await app.waitForCondition<boolean>(
          `(() => { const sid = ${BOUND_SID}; return sid !== "" && sid !== ${JSON.stringify(firstSid)}; })()`,
          { timeoutMs: 30_000 },
        );
        const secondSid = await app.evalJS<string>(BOUND_SID);
        note("at0942 sessions", JSON.stringify({ before: firstSid, after: secondSid }));
        expect(secondSid, "the clear moved the card onto a new session").not.toBe(firstSid);

        // ---- The next prompt lands on it ----
        await typeAndSend(app, `Say the code word ${WORD}.`);
        await app.body("A").waitForCondition<boolean>(
          `(document.querySelector(${JSON.stringify(TRANSCRIPT)})?.textContent ?? "").includes(${JSON.stringify(WORD)})`,
          { timeoutMs: 30_000 },
        );

        // tugcast refuses a prompt for a session it does not hold at once, so
        // a refusal that is coming has come well inside this window.
        const refused = await settleFor(
          () => app.body("A").evalJS<boolean>(REFUSED),
          (seen) => seen,
          REFUSAL_WATCH_MS,
        );
        expect(refused, "the card's prompt was answered session_unknown after /clear").toBe(false);
        expect(
          await app.evalJS<string>(BOUND_SID),
          "the card is still bound to the session the clear opened",
        ).toBe(secondSid);
      } finally {
        await app.close();
      }
    },
    TEST_TIMEOUT_MS,
  );
});
