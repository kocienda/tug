/**
 * at1014-setup-folder-one-project.test.ts — setup in a folder that is one
 * project: the row says so without asking, and Start opens a session there.
 *
 * The default project directory is a repository. Its row settles to the path
 * and what that means for a new session, and the (i) beside it opens a
 * popover, above the wizard, that says why. The Start row has nothing more to
 * say, and Start goes straight to a session in the folder: a prompt, with no
 * Choose Session.
 *
 * Gating: `describe.skipIf(!SHOULD_RUN)`. Needs a logged-in machine.
 *
 * @covers tugdeck/src/components/chrome/project-dir-row.tsx
 * @covers tugdeck/src/components/chrome/setup-info.tsx
 * @covers tugdeck/src/components/chrome/configure-tug.tsx
 * @covers tugdeck/src/lib/shell-gate-deck.ts
 */

import { describe, expect, test } from "bun:test";
import { mkdirSync, realpathSync } from "node:fs";
import { join } from "node:path";

import { note } from "./_harness";
import { testTmpDir } from "./_harness/test-cleanup";
import { FOLDER_INFO, FOLDER_INFO_BUTTON, folderRowReads, inSetup, startSession } from "./setup-folder-fixture";

const SHOULD_RUN = process.env.TUGAPP_APP_TEST === "1";
const PICKER_OPEN = '[data-testid="session-card-picker-open"]';
const PROMPT_INPUT = '[data-slot="tug-text-editor"] .cm-content';

describe.skipIf(!SHOULD_RUN)("at1014 — setup in one project", () => {
  test("the row names the folder, and Start opens a session in it", async () => {
    const repo = realpathSync(testTmpDir("at1014-repo-"));
    mkdirSync(join(repo, ".git"));
    await inSetup("at1014-setup-folder-one-project", repo, async (app, overlay) => {
      const row = await folderRowReads(
        overlay,
        {
          state: "done",
          detail: `${repo} · New sessions open in this folder`,
          question: null,
          startState: "active",
          startDetail: null,
        },
        "a repository settles the row",
      );
      note(`at1014 one project: ${JSON.stringify(row)}`);

      const info = `document.querySelector(${JSON.stringify(FOLDER_INFO)})`;
      await overlay.nativeClickAtElement(FOLDER_INFO_BUTTON);
      await overlay.waitForCondition<boolean>(`${info} !== null`, { timeoutMs: 5000 });
      expect(await overlay.evalJS<string>(`${info}.textContent`)).toContain("This folder is a git repository");
      expect(
        await overlay.evalJS<boolean>(`(function () {
          var r = ${info}.getBoundingClientRect();
          var top = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
          return ${info}.contains(top);
        })()`),
        "the explanation is drawn above the wizard",
      ).toBe(true);
      await overlay.nativeClickAtElement(FOLDER_INFO_BUTTON);
      await overlay.waitForCondition<boolean>(`${info} === null`, { timeoutMs: 5000 });

      const { cardId, body } = await startSession(app, overlay);
      await body.waitForCondition<boolean>(
        `document.querySelector(${JSON.stringify(PROMPT_INPUT)}) !== null`,
        { timeoutMs: 30_000 },
      );
      expect(
        await body.evalJS<boolean>(`document.querySelector(${JSON.stringify(PICKER_OPEN)}) === null`),
        "no Choose Session",
      ).toBe(true);
      expect(
        await app.evalJS<string>(`window.__tug.cardLineFacts(${JSON.stringify(cardId)}).projectDir`),
        "the session is in the folder",
      ).toBe(repo);
    });
  }, 120_000);
});
