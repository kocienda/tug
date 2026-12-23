/**
 * at1014-setup-folder-holds-projects.test.ts — setup in a folder that holds
 * repositories: the row counts them without asking, and Start opens Choose
 * Session on them.
 *
 * The Start row says a project is chosen next. Choose Session lists the
 * repositories with none of them chosen; `at1013` holds the rest of that sheet.
 *
 * Gating: `describe.skipIf(!SHOULD_RUN)`. Needs a logged-in machine.
 *
 * @covers tugdeck/src/components/chrome/project-dir-row.tsx
 * @covers tugdeck/src/components/chrome/configure-tug.tsx
 * @covers tugdeck/src/lib/shell-gate-deck.ts
 */

import { describe, expect, test } from "bun:test";
import { mkdirSync, realpathSync } from "node:fs";
import { join } from "node:path";

import { note } from "./_harness";
import { testTmpDir } from "./_harness/test-cleanup";
import { PICKER_PATH_FIELD } from "./picker-sessions-fixture";
import { folderRowReads, inSetup, startSession } from "./setup-folder-fixture";

const SHOULD_RUN = process.env.TUGAPP_APP_TEST === "1";
const BAND = '[data-testid="session-card-picker-group"]';

describe.skipIf(!SHOULD_RUN)("at1014 — setup where projects live", () => {
  test("the row counts the repositories, and Start opens Choose Session on them", async () => {
    const code = realpathSync(testTmpDir("at1014-code-"));
    const repos = ["atlas", "mast"].map((name) => join(code, name));
    for (const repo of repos) mkdirSync(join(repo, ".git"), { recursive: true });
    await inSetup("at1014-setup-folder-holds-projects", code, async (app, overlay) => {
      const row = await folderRowReads(
        overlay,
        {
          state: "done",
          detail: `${code} · Holds 2 repositories`,
          question: null,
          startState: "active",
          startDetail: "Choose a project next",
        },
        "a folder of repositories settles the row",
      );
      note(`at1014 holds projects: ${JSON.stringify(row)}`);

      const { body } = await startSession(app, overlay);
      const bands = `Array.from(document.querySelectorAll(${JSON.stringify(BAND)})).map(function (b) { return b.getAttribute("data-project-dir"); })`;
      await body.waitForCondition<boolean>(`${bands}.length === 3`, { timeoutMs: 20_000 });
      expect(await body.evalJS<string[]>(bands)).toEqual([...repos, code]);
      expect(
        await body.evalJS<string>(`document.querySelector(${JSON.stringify(PICKER_PATH_FIELD)}).value`),
        "no project is chosen for the user",
      ).toBe("");
    });
  }, 120_000);
});
