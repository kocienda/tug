/**
 * at1014-setup-folder-one-project.test.ts — setup in a folder that is one
 * project: the section says so without asking, and Start opens a session there.
 *
 * The stored projects folder is a repository. The section names it, says that
 * every new session opens in it, and does not ask how one should. Start goes
 * straight to a session in the folder: a prompt, with no Choose Session.
 *
 * Gating: `describe.skipIf(!SHOULD_RUN)`. Needs a logged-in machine.
 *
 * @covers tugdeck/src/components/chrome/configure-tug-projects.tsx
 * @covers tugdeck/src/components/chrome/configure-tug-sections.ts
 * @covers tugdeck/src/components/chrome/configure-tug.tsx
 * @covers tugdeck/src/lib/shell-gate-deck.ts
 */

import { describe, expect, test } from "bun:test";

import { note, type BodyApp } from "./_harness";
import { openGroup, present, repositoryFolder } from "./configure-tug-fixture";
import { folderReads, inSetup, startSession } from "./setup-folder-fixture";

const SHOULD_RUN = process.env.TUGAPP_APP_TEST === "1";
const PICKER_OPEN = '[data-testid="session-card-picker-open"]';
const PROMPT_INPUT = '[data-slot="tug-text-editor"] .cm-content';
const HOW_IT_OPENS = '[role="radiogroup"][aria-label="A new session opens"]';

describe.skipIf(!SHOULD_RUN)("at1014 — setup in one project", () => {
  test("the section names the folder, and Start opens a session in it", async () => {
    const repo = repositoryFolder();
    await inSetup("at1014-setup-folder-one-project", repo, async (app, overlay) => {
      await openGroup(overlay, "projects");
      const read = await folderReads(
        overlay,
        {
          state: "done",
          description: repo,
          found: "One project. Every session opens in it.",
          outcome: `Every new session opens in ${repo}.`,
          canUse: false,
          canStart: true,
        },
        "a repository settles the section",
      );
      note(`at1014 one project: ${JSON.stringify(read)}`);
      expect(await overlay.evalJS<boolean>(present(HOW_IT_OPENS)), "there is nothing to ask").toBe(false);

      const { cardId, body: started } = await startSession(app, overlay);
      const body: BodyApp = started;
      await body.waitForCondition<boolean>(present(PROMPT_INPUT), { timeoutMs: 30_000 });
      expect(await body.evalJS<boolean>(present(PICKER_OPEN)), "no Choose Session").toBe(false);
      expect(
        await app.evalJS<string>(`window.__tug.cardLineFacts(${JSON.stringify(cardId)}).projectDir`),
        "the session is in the folder",
      ).toBe(repo);
    });
  }, 120_000);
});
