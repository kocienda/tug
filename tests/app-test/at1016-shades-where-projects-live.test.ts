/**
 * at1016-shades-where-projects-live.test.ts — in a session on the folder
 * projects live in, the Changes and History shades offer Choose Session and
 * never Initialize.
 *
 * ## What this gates
 *
 * The session is real, so the folder is an open project and both shades reach
 * their no-repository reading.
 *
 *   - **Empty, and said to be for projects.** Changes says so.
 *   - **Holding a repository.** One is made on disk while the shade is closed;
 *     the next shade to open looks again and says the folder holds it.
 *   - **Choose Session opens the sheet** in a new card, with the repository in
 *     its list.
 *
 * Gating: `describe.skipIf(!SHOULD_RUN)`.
 *
 * @covers tugdeck/src/components/tugways/cards/repo-notice.tsx
 * @covers tugdeck/src/components/tugways/cards/repo-notice-copy.ts
 * @covers tugdeck/src/components/tugways/cards/session-changes/session-changes-view.tsx
 * @covers tugdeck/src/components/tugways/cards/session-history/session-history-view.tsx
 * @covers tugdeck/src/lib/folder-store.ts
 */

import { describe, expect, test } from "bun:test";
import { randomUUID } from "node:crypto";
import { mkdirSync, realpathSync } from "node:fs";
import { join } from "node:path";

import { launchTugApp, note, type BodyApp } from "./_harness";
import { waitForBodyReady } from "./_harness/card-reach";
import { sessionCardShape, SESSION_CARD_SIZE } from "./_harness/shapes";
import { testTmpDir } from "./_harness/test-cleanup";
import { mkSeededTugbank, rmTempTugbank } from "./_harness/tugbank-helpers";

const SHOULD_RUN = process.env.TUGAPP_APP_TEST === "1";
const TEST_TIMEOUT_MS = 120_000;
const WAIT = { timeoutMs: 15_000 };

const EDITOR = '[data-slot="tug-text-editor"] .cm-content';
const CHANGES = '[data-slot="session-changes-view"]';
const HISTORY = '[data-slot="session-history-view"]';
const CHOOSE = '[data-testid="tug-projects-folder-notice-choose"]';
const INITIALIZE = '[data-testid="tug-non-repo-notice-init"]';
const BAND = '[data-testid="session-card-picker-group"]';

const present = (selector: string): string => `document.querySelector(${JSON.stringify(selector)}) !== null`;

/** Wait for the notice inside `shade`, and resolve with what it says. */
async function notice(body: BodyApp, shade: string): Promise<string> {
  const alert = `${shade} [data-testid="tug-projects-folder-notice"]`;
  await body.waitForCondition<boolean>(present(alert), WAIT);
  expect(await body.evalJS<boolean>(present(INITIALIZE)), "Initialize is not offered").toBe(false);
  return body.evalJS<string>(`document.querySelector(${JSON.stringify(alert)}).textContent`);
}

describe.skipIf(!SHOULD_RUN)("at1016 — the shades where projects live", () => {
  test(
    "both shades offer Choose Session, which lists what the folder holds",
    async () => {
      const code = realpathSync(testTmpDir("at1016-code-"));
      const tugbank = mkSeededTugbank([
        { domain: "dev.tugapp.app", key: "default-project-path", type: "string", value: code },
        {
          domain: "dev.tugapp.app",
          key: "folder-answer",
          type: "json",
          value: JSON.stringify({ path: code, kind: "projects" }),
        },
      ]);
      const app = await launchTugApp({
        testName: "at1016-shades-where-projects-live",
        env: { TUGBANK_PATH: tugbank },
      });
      try {
        await app.seedDeckState({ state: sessionCardShape(SESSION_CARD_SIZE), focusCardId: "A" });
        await waitForBodyReady(app, "A");
        await app.spawnSessionNew("A", { tugSessionId: randomUUID(), projectDir: code });
        await app.awaitEngineReady("A", WAIT);
        const body = app.body("A");
        await body.waitForCondition<boolean>(present(EDITOR), WAIT);
        await body.nativeClickAtElement(EDITOR);

        // ---- Changes, with the folder still empty ----
        await app.nativeKey("c", ["ctrl", "cmd"]);
        const empty = await notice(body, CHANGES);
        note(`at1016 changes: ${empty}`);
        expect(empty).toContain("This folder is for projects.");
        await app.nativeKey("c", ["ctrl", "cmd"]);
        await body.waitForCondition<boolean>(`!(${present(CHANGES)})`, WAIT);

        // ---- History, with a repository in it ----
        const atlas = join(code, "atlas");
        mkdirSync(join(atlas, ".git"), { recursive: true });
        await app.nativeKey("h", ["ctrl", "cmd"]);
        await body.waitForCondition<boolean>(
          `(document.querySelector(${JSON.stringify(HISTORY)})?.textContent ?? "").includes("This folder holds repositories.")`,
          WAIT,
        );
        note(`at1016 history: ${await notice(body, HISTORY)}`);

        // ---- Choose Session opens the sheet on it ----
        const sessions = async (): Promise<string[]> =>
          (await app.bodies()).flatMap((b) =>
            b.componentId === "session" && b.cardId !== null && b.cardId !== "A" ? [b.cardId] : [],
          );
        expect(await sessions()).toEqual([]);
        await body.nativeClickAtElement(CHOOSE);
        const deadline = Date.now() + WAIT.timeoutMs;
        while ((await sessions()).length === 0) {
          if (Date.now() > deadline) throw new Error("Choose Session opened no card");
          await Bun.sleep(100);
        }
        const opened = await sessions();
        expect(opened.length, "one card opens").toBe(1);
        const bands = `Array.from(document.querySelectorAll(${JSON.stringify(BAND)})).map(function (b) { return b.getAttribute("data-project-dir"); })`;
        const picker = app.body(opened[0]!);
        await picker.waitForCondition<boolean>(`${bands}.includes(${JSON.stringify(atlas)})`, WAIT);
        note(`at1016 the sheet lists: ${JSON.stringify(await picker.evalJS<string[]>(bands))}`);
      } catch (err) {
        const tail = app.tailLog(200);
        if (tail !== "") process.stderr.write(`\n[at1016] log tail:\n${tail}\n`);
        throw err;
      } finally {
        await app.close();
        rmTempTugbank(tugbank);
      }
    },
    TEST_TIMEOUT_MS,
  );
});
