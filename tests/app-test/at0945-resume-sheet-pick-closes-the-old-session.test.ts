/**
 * at0945-resume-sheet-pick-closes-the-old-session.test.ts — picking another
 * conversation in the Resume sheet, on a card that already has a session,
 * leaves the card holding the one it picked and nothing else.
 *
 * ## Why this exists
 *
 * A pick in the sheet is a `mode=resume` spawn of a session on another line.
 * Nothing in the spawn names the session the card is leaving, and before
 * tugcast closed every other session a card holds once its spawn is
 * acknowledged, that session went on running: its bridge, its claude, its
 * slot under the session cap, and a ledger row that read `live`, which the
 * sheet itself treats as held elsewhere and will not resume. #181 found it
 * and asked for this file. `at0943` pins the sheet's other door, "New
 * session"; this is the pick.
 *
 * ## What it reads
 *
 * The conversation to pick is a seeded claude transcript in the card's
 * project, which the sheet lists from its bytes, so no turn is run and the
 * file needs no credentials the harness lacks. The gesture is the real one:
 * `/resume` sent from the card, then a click on that conversation's row.
 * Then four readings:
 *
 *   - the card re-binds to the session it picked;
 *   - the session it left reads `closed` in this page's ledger store;
 *   - the session it picked reads `live`, so the close spared it;
 *   - the card's transcript shows the picked conversation's history.
 *
 * @covers tugdeck/src/components/tugways/cards/resume-sheet.tsx
 * @covers tugdeck/src/lib/session-restore.ts
 * @covers tugrust/crates/tugcast/src/feeds/agent_supervisor/spawn.rs
 */

import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { randomUUID } from "node:crypto";
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { launchTugApp, note, type App } from "./_harness";
import { sessionCardShape } from "./_harness/shapes";
import { claudeProjectDir } from "./_harness/claude-home";

const SHOULD_RUN = process.env.TUGAPP_APP_TEST === "1";

const TEST_TIMEOUT_MS = 120_000;

/** The conversation the sheet offers. `claude --resume` needs a UUID. */
const PICKED_SID = "a7c0d1ea-0000-4000-8000-000000000945";
/** A word only the picked conversation's history carries. */
const WORD = "BASALT-PLOVER";

const CARD = '[data-card-id="A"]';
const TRANSCRIPT = `${CARD} .session-card-transcript`;
const EDITOR = `${CARD} [data-slot="tug-text-editor"] .cm-content`;
const SHEET = '[data-slot="tug-sheet"]';
const PICKED_ROW = `${SHEET} [data-testid="session-card-picker-session-resume"][data-session-id="${PICKED_SID}"]`;

let projectDir = "";

/** The picked conversation's history: one turn that carries the word. */
function seedPicked(): void {
  mkdirSync(claudeProjectDir(projectDir), { recursive: true });
  const base = {
    isSidechain: false,
    userType: "external",
    cwd: projectDir,
    sessionId: PICKED_SID,
    version: "2.1.105",
    gitBranch: "main",
  };
  const rows = [
    {
      ...base,
      parentUuid: null,
      type: "user",
      uuid: "00000000-0000-4000-8000-000000094501",
      timestamp: new Date(Date.now() - 2000).toISOString(),
      message: { role: "user", content: [{ type: "text", text: `Keep the word ${WORD} for me.` }] },
    },
    {
      ...base,
      parentUuid: "00000000-0000-4000-8000-000000094501",
      type: "assistant",
      uuid: "00000000-0000-4000-8000-000000094502",
      timestamp: new Date(Date.now() - 1000).toISOString(),
      message: {
        id: "msg-at0945-picked",
        type: "message",
        role: "assistant",
        model: "claude-opus-4-8",
        content: [{ type: "text", text: `Kept: ${WORD}.` }],
        stop_reason: "end_turn",
        stop_sequence: null,
        usage: { input_tokens: 1200, output_tokens: 20 },
      },
    },
  ];
  writeFileSync(
    join(claudeProjectDir(projectDir), `${PICKED_SID}.jsonl`),
    rows.map((r) => JSON.stringify(r)).join("\n") + "\n",
  );
}

beforeAll(() => {
  if (!SHOULD_RUN) return;
  projectDir = realpathSync(mkdtempSync(join(tmpdir(), "at0945-")));
  seedPicked();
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

/** Type a line into the card's entry and send it, dismissing any completion popup first. */
async function typeAndSend(app: App, text: string): Promise<void> {
  await app.body("A").nativeClickAtElement(EDITOR);
  await app.nativeType(text);
  await new Promise((r) => setTimeout(r, 200));
  await app.nativeKey("Escape");
  await new Promise((r) => setTimeout(r, 200));
  await app.nativeKey("Return", ["cmd"]);
}

describe.skipIf(!SHOULD_RUN)("AT0945: a Resume sheet pick leaves the card one session", () => {
  test(
    "the session the card left closes and the picked one is live",
    async () => {
      const app = await launchTugApp({ testName: "at0945-resume-sheet-pick-closes-the-old-session" });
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

        // ---- The Resume sheet's row for the other conversation ----
        await typeAndSend(app, "/resume");
        await app.body("A").waitForCondition<boolean>(
          `document.querySelector(${JSON.stringify(PICKED_ROW)}) !== null`,
          { timeoutMs: 15_000 },
        );
        await app.body("A").nativeClickAtElement(PICKED_ROW);
        await app.waitForCondition<boolean>(`${BOUND_SID} === ${JSON.stringify(PICKED_SID)}`, {
          timeoutMs: 30_000,
        });

        // ---- The session the card left is closed, the picked one is not ----
        await app.waitForCondition<boolean>(`${rowState(firstSid)} === "closed"`, {
          timeoutMs: 15_000,
        });
        await app.waitForCondition<boolean>(`${rowState(PICKED_SID)} === "live"`, {
          timeoutMs: 15_000,
        });
        note(
          "at0945 sessions",
          JSON.stringify({
            left: firstSid,
            leftRow: await app.evalJS<string>(rowState(firstSid)),
            picked: PICKED_SID,
            pickedRow: await app.evalJS<string>(rowState(PICKED_SID)),
          }),
        );

        // ---- The card shows the conversation it picked ----
        await app.body("A").waitForCondition<boolean>(
          `(document.querySelector(${JSON.stringify(TRANSCRIPT)})?.textContent ?? "").includes(${JSON.stringify(WORD)})`,
          { timeoutMs: 30_000 },
        );
        expect(await app.evalJS<string>(BOUND_SID), "the card is still on the session it picked").toBe(
          PICKED_SID,
        );
        expect(await app.evalJS<string>(rowState(firstSid)), "the session the card left").toBe("closed");
      } finally {
        await app.close();
      }
    },
    TEST_TIMEOUT_MS,
  );
});
