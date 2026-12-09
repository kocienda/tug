/**
 * at0943-resume-sheet-new-closes-the-old-session.test.ts — "New session" from
 * the Resume sheet on a card that already has a session leaves the card
 * holding the new one and nothing else.
 *
 * ## Why this exists
 *
 * A card holds one session. The Resume sheet's "New session" row is a plain
 * `mode=new` spawn, and it used to name nothing the card was leaving, so the
 * session the card sat on kept its bridge, its claude and its slot under the
 * session cap with no card to reach it. tugcast now closes every other
 * session a card holds once that card's spawn is acknowledged.
 *
 * ## What it reads
 *
 * The gesture is the real one: `/resume` sent from the card, then a click on
 * the sheet's "New session" row. Then three readings:
 *
 *   - the card re-binds to a session other than the one it had;
 *   - the old session's ledger row, as this page's ledger store mirrors it,
 *     reads `closed` (it read `live` while the leaked bridge ran);
 *   - a prompt sent after the swap shows in the transcript and the card is
 *     not answered `Session unknown`, so the close spared the new session.
 *
 * What claude does with the prompt is not waited for, so the file needs no
 * credentials the harness lacks.
 *
 * @covers tugdeck/src/components/tugways/cards/resume-sheet.tsx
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

/** The word the prompt after the swap carries. */
const WORD = "SLATE-OSPREY";
/** How long the card is watched for the refusal after its prompt shows. */
const REFUSAL_WATCH_MS = 1_000;

const CARD = '[data-card-id="A"]';
const TRANSCRIPT = `${CARD} .session-card-transcript`;
const EDITOR = `${CARD} [data-slot="tug-text-editor"] .cm-content`;
const SHEET = '[data-slot="tug-sheet"]';
const NEW_ROW = `${SHEET} [data-testid="session-card-picker-session-new"]`;

let projectDir = "";

beforeAll(() => {
  if (!SHOULD_RUN) return;
  projectDir = realpathSync(mkdtempSync(join(tmpdir(), "at0943-")));
});

afterAll(() => {
  if (projectDir === "") return;
  rmSync(projectDir, { recursive: true, force: true });
  rmSync(claudeProjectDir(projectDir), { recursive: true, force: true });
});

/** The tug session the deck has card A bound to, or `""` while it has none. */
const BOUND_SID = `(() => { try { return window.__tug.cardLineFacts("A").tugSessionId; } catch { return ""; } })()`;

/** `sid`'s ledger row state as this page's store holds it, or `""` with no row. */
const rowState = (sid: string): string =>
  `(() => { const r = window.__tug.sessionRowFacts(${JSON.stringify(sid)}); return r === null ? "" : r.state; })()`;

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

describe.skipIf(!SHOULD_RUN)("AT0943: Resume sheet New session leaves the card one session", () => {
  test(
    "the old session closes and a prompt reaches the new one",
    async () => {
      const app = await launchTugApp({ testName: "at0943-resume-sheet-new-closes-the-old-session" });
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
        await app.waitForCondition<boolean>(`${rowState(firstSid)} === "live"`, {
          timeoutMs: 30_000,
        });
        await app.body("A").waitForCondition<boolean>(
          `document.querySelector(${JSON.stringify(EDITOR)}) !== null`,
          { timeoutMs: 30_000 },
        );

        // ---- The Resume sheet's New session row ----
        await typeAndSend(app, "/resume");
        await app.body("A").waitForCondition<boolean>(
          `document.querySelector(${JSON.stringify(NEW_ROW)}) !== null`,
          { timeoutMs: 8_000 },
        );
        await app.body("A").nativeClickAtElement(NEW_ROW);
        await app.waitForCondition<boolean>(
          `(() => { const sid = ${BOUND_SID}; return sid !== "" && sid !== ${JSON.stringify(firstSid)}; })()`,
          { timeoutMs: 30_000 },
        );
        const secondSid = await app.evalJS<string>(BOUND_SID);

        // ---- The session the card left is closed ----
        await app.waitForCondition<boolean>(`${rowState(firstSid)} === "closed"`, {
          timeoutMs: 15_000,
        });
        note(
          "at0943 sessions",
          JSON.stringify({ before: firstSid, after: secondSid, oldRow: await app.evalJS<string>(rowState(firstSid)) }),
        );

        // ---- The next prompt lands on the new one ----
        await typeAndSend(app, `Say the code word ${WORD}.`);
        await app.body("A").waitForCondition<boolean>(
          `(document.querySelector(${JSON.stringify(TRANSCRIPT)})?.textContent ?? "").includes(${JSON.stringify(WORD)})`,
          { timeoutMs: 30_000 },
        );
        const refused = await settleFor(
          () => app.body("A").evalJS<boolean>(REFUSED),
          (seen) => seen,
          REFUSAL_WATCH_MS,
        );
        expect(refused, "the card's prompt was answered session_unknown after the swap").toBe(false);
        expect(await app.evalJS<string>(BOUND_SID), "the card is still on the session it opened").toBe(
          secondSid,
        );
      } finally {
        await app.close();
      }
    },
    TEST_TIMEOUT_MS,
  );
});
