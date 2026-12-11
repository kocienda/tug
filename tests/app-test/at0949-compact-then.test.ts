/**
 * at0949-compact-then.test.ts — `/compact-then <prompt>` compacts the
 * conversation, then sends the prompt as the user's own next turn.
 *
 * ## Why this exists
 *
 * Every link is pinned below the app: the compactor policy and tugcast's held
 * prompt over an in-memory supervisor, the deck's user notices, held row and
 * returned draft over recorded frames, the command's slicing in pure tests.
 * What none of them can say is that a real claude, given the command as a
 * person types it, compacts, and that the prompt then arrives as an ordinary
 * user turn and is answered. So this file types it, and it seats a real
 * claude, so it is on demand only:
 *
 *     TUG_REAL_CLAUDE=1 just app-test tests/app-test/at0949-compact-then.test.ts
 *
 * claude declines to compact a conversation with almost nothing in it, so the
 * first turn reads a file of a few thousand words written into the scratch
 * project. Which model ran the compaction is claude's billing, not Tug's
 * frames, and is `note()`d only.
 *
 * @covers tugdeck/src/lib/slash-commands.ts
 * @covers tugdeck/src/lib/compact-then-store.ts
 * @covers tugdeck/src/components/tugways/cards/session-compaction-run.tsx
 * @covers tugrust/crates/tugcast/src/compact_then.rs
 * @covers tugrust/crates/tugcast/src/feeds/agent_supervisor/compact_then.rs
 */

import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { launchTugApp, note, type App } from "./_harness";
import { sessionCardShape } from "./_harness/shapes";
import { rmScratchSession, seedScratchSession } from "./arc-fixture";

/**
 * Two gates: `TUGAPP_APP_TEST` is every app-test's; `TUG_REAL_CLAUDE` is this
 * file's own, because a real compaction is not something a derived selection
 * should start on its own.
 */
const SHOULD_RUN =
  process.env.TUGAPP_APP_TEST === "1" && process.env.TUG_REAL_CLAUDE === "1";
const GATED_OFF = process.env.TUGAPP_APP_TEST === "1" && !SHOULD_RUN;

/** One ordinary turn, one compaction, one reply: minutes, not seconds. */
const TEST_TIMEOUT_MS = 600_000;

const SID = "a7c0d1ea-0000-4000-8000-000000000949";
const CARD = '[data-card-id="A"]';
const TRANSCRIPT = `${CARD} .session-card-transcript`;
const EDITOR = `${CARD} [data-slot="tug-text-editor"] .cm-content`;
const HELD_ROW = `${CARD} [data-slot="session-transcript-held-row"]`;
const ENTRIES = `${CARD} [data-slot="tug-transcript-entry"]`;
const DIVIDER = `${CARD} [data-boundary="compaction"]`;
const COVER = '[data-slot="compaction-progress"]';
const PERMISSION_ALLOW = `${CARD} [data-slot="session-permission-dialog"] .tug-inline-dialog-actions .tug-button-primary-action`;
/** Disabled for the whole of a turn — the turn-idle tell. */
const AI_CHIP_BUTTON = `${CARD} [data-slot="ai-chip"]`;

const NOTES = "notes.md";
const PROMPT = "Reply with the single word DONE.";

let projectDir = "";
let sessionDir = "";

/** A document long enough that claude has something to compact. */
function notesDocument(): string {
  const sections: string[] = [];
  for (let s = 1; s <= 12; s++) {
    const lines: string[] = [`## Section ${s}`, ""];
    for (let p = 1; p <= 4; p++) {
      lines.push(
        `Paragraph ${p} of section ${s} records the harbour survey for district ${s * 7 + p}. ` +
          `The tide gauge read ${(s * 13 + p * 5) % 97} centimetres above datum at the morning check, ` +
          `the north mole showed ${p + s} new cracks along its seaward face, and the dredger crew ` +
          `logged ${s * 40 + p * 3} cubic metres of silt removed from the inner basin before noon. ` +
          `Inspectors noted that the buoy chain at berth ${s + p} needs replacing before the winter storms.`,
        "",
      );
    }
    sections.push(lines.join("\n"));
  }
  return `# Harbour survey\n\n${sections.join("\n")}`;
}

beforeAll(() => {
  if (GATED_OFF) {
    note(
      "at0949 skipped",
      "real-claude only — run with TUG_REAL_CLAUDE=1 just app-test tests/app-test/at0949-compact-then.test.ts",
    );
  }
  if (!SHOULD_RUN) return;
  projectDir = realpathSync(mkdtempSync(join(tmpdir(), "at0949-")));
  writeFileSync(join(projectDir, NOTES), notesDocument());
  sessionDir = seedScratchSession(projectDir, SID);
});

afterAll(() => {
  if (!SHOULD_RUN) return;
  rmScratchSession(sessionDir);
  if (projectDir !== "") rmSync(projectDir, { recursive: true, force: true });
});

/** Answer any permission the turn asks for, the way a person would. */
const allow = (app: App): Promise<null> =>
  app.body("A").evalJS<null>(`(document.querySelector(${JSON.stringify(PERMISSION_ALLOW)})?.click(), null)`);

/** Poll `probe` in the card, answering permissions between reads. */
async function until(app: App, probe: string, timeoutMs: number): Promise<boolean> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    await allow(app);
    if (await app.body("A").evalJS<boolean>(probe)) return true;
    await new Promise((r) => setTimeout(r, 150));
  }
  return false;
}

/** Type `text` into the composer and submit it. */
async function submit(app: App, text: string): Promise<void> {
  await app.body("A").nativeClickAtElement(EDITOR);
  // Keys sent before the editor holds the focus have no responder.
  await app.body("A").waitForCondition<boolean>(
    `document.hasFocus() && document.activeElement === document.querySelector(${JSON.stringify(EDITOR)})`,
    { timeoutMs: 10_000 },
  );
  await app.nativeType(text);
  await new Promise((r) => setTimeout(r, 200));
  // Close any completion popup the text opened, so Return submits.
  await app.nativeKey("Escape");
  await new Promise((r) => setTimeout(r, 200));
  await app.nativeKey("Return", ["cmd"]);
}

const transcriptText = `(document.querySelector(${JSON.stringify(TRANSCRIPT)})?.textContent ?? "")`;
const idle = `(() => {
  const chip = document.querySelector(${JSON.stringify(AI_CHIP_BUTTON)});
  return chip !== null && !chip.hasAttribute("disabled");
})()`;

/**
 * The transcript's rows in order, the held row left out: each row's
 * participant, its header's identifier, and its text.
 */
const rowsExpr = `Array.from(document.querySelectorAll(${JSON.stringify(ENTRIES)}))
  .filter((el) => el.closest('[data-slot="session-transcript-held-row"]') === null)
  .map((el) => ({
    participant: el.getAttribute("data-participant"),
    identifier: el.querySelector(".tug-transcript-entry__identifier")?.textContent ?? "",
    text: el.textContent ?? "",
  }))`;
const rowsProbe = `JSON.stringify(${rowsExpr})`;

interface Row {
  participant: string | null;
  identifier: string;
  text: string;
}

describe.skipIf(!SHOULD_RUN)("AT0949: /compact-then compacts, then sends the prompt", () => {
  test(
    "the prompt is held while the compaction runs and then sent as the user's own turn",
    async () => {
      const app = await launchTugApp({ testName: "at0949-compact-then" });
      try {
        await app.seedDeckState({ state: sessionCardShape(), focusCardId: "A" });
        await app.waitForCondition<boolean>(
          `(typeof window.__tug !== "undefined") && window.__tug.assertHostRootRegistered("A")`,
          { timeoutMs: 30_000 },
        );
        await app.spawnSessionResume("A", { tugSessionId: SID, projectDir });
        await app.awaitEngineReady("A", { timeoutMs: 30_000 });

        // ── Something to compact ─────────────────────────────────────────
        await submit(
          app,
          `This is an automated test. Please read ${NOTES} with the Read tool, then reply with one line saying how many sections it has.`,
        );
        const read = await until(
          app,
          `${idle} && ${transcriptText}.includes(${JSON.stringify(NOTES)}) && document.querySelectorAll(${JSON.stringify(`${ENTRIES}[data-participant="assistant"]`)}).length > 0`,
          180_000,
        );
        if (!read) note("at0949 the card when the read never settled", await app.body("A").evalJS<string>(`${transcriptText}.slice(-1500)`));
        expect(read, "the first turn read the file and ended").toBe(true);

        // ── The command ──────────────────────────────────────────────────
        await submit(app, `/compact-then ${PROMPT}`);

        // While the compaction runs: the prompt is a held row, and the
        // compaction cover stands over the card.
        const held = await until(
          app,
          `(document.querySelector(${JSON.stringify(HELD_ROW)})?.textContent ?? "").includes(${JSON.stringify(PROMPT)})`,
          30_000,
        );
        const coverSeen = await until(app, `document.querySelector(${JSON.stringify(COVER)}) !== null`, 30_000);
        note("at0949 while compacting", (await app.screenshot()).path);
        expect(held, "the prompt is drawn as a held row while the compaction runs").toBe(true);
        expect(coverSeen, "the compaction cover rises").toBe(true);

        // ── Settled: the compaction happened, the prompt was sent and answered
        const settled = await until(
          app,
          `(() => {
            if (!${idle}) return false;
            if (document.querySelector(${JSON.stringify(HELD_ROW)}) !== null) return false;
            if (document.querySelector(${JSON.stringify(COVER)}) !== null) return false;
            if (document.querySelector(${JSON.stringify(DIVIDER)}) === null) return false;
            const rows = ${rowsExpr};
            const lastUser = rows.map((r) => r.participant).lastIndexOf("user");
            return lastUser !== -1 && rows[lastUser].text.includes(${JSON.stringify(PROMPT)}) &&
              rows.slice(lastUser + 1).some((r) => r.participant === "assistant");
          })()`,
          420_000,
        );
        const rows = JSON.parse(await app.body("A").evalJS<string>(rowsProbe)) as Row[];
        note("at0949 rows", JSON.stringify(rows.map((r) => ({ ...r, text: r.text.slice(0, 160) }))));
        note("at0949 settled", (await app.screenshot()).path);
        expect(settled, "the compaction ended and the prompt was sent and answered").toBe(true);

        // The `/compact` turn is the user's, not the Wheel's.
        const compactRow = rows.find((r) => r.participant === "user" && r.text.includes("/compact"));
        expect(compactRow, "a /compact row is drawn").toBeDefined();
        expect(compactRow?.identifier).not.toBe("Wheel");

        // The prompt arrives as an ordinary user turn, after the compaction,
        // and is answered.
        const lastUser = rows.map((r) => r.participant).lastIndexOf("user");
        expect(rows[lastUser]?.text).toContain(PROMPT);
        expect(rows[lastUser]?.identifier).not.toBe("Wheel");
        expect(rows.slice(lastUser + 1).some((r) => r.participant === "assistant")).toBe(true);
        // Sent once.
        expect(rows.filter((r) => r.participant === "user" && r.text.includes(PROMPT)).length).toBe(1);
      } finally {
        await app.close();
      }
    },
    TEST_TIMEOUT_MS,
  );
});
