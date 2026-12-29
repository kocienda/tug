/**
 * at1014-setup-folder-holds-projects.test.ts — setup in a folder that holds
 * repositories: the section counts them and says what a new session will ask,
 * and Start opens Choose Session on them.
 *
 * With all that Tug needs already there the panel comes up on its first group,
 * and Start can be pressed. Choose Session lists the repositories with none of
 * them chosen; `at1013` holds the rest of that sheet.
 *
 * Gating: `describe.skipIf(!SHOULD_RUN)`. Needs a logged-in machine.
 *
 * @covers tugdeck/src/components/chrome/configure-tug-projects.tsx
 * @covers tugdeck/src/components/chrome/configure-tug-sections.ts
 * @covers tugdeck/src/components/chrome/configure-tug.tsx
 * @covers tugdeck/src/lib/shell-gate-deck.ts
 */

import { describe, expect, test } from "bun:test";
import { mkdirSync, realpathSync } from "node:fs";
import { join } from "node:path";

import { note } from "./_harness";
import { testTmpDir } from "./_harness/test-cleanup";
import { openGroup, panelReads } from "./configure-tug-fixture";
import { PICKER_PATH_FIELD } from "./picker-sessions-fixture";
import { folderReads, inSetup, startSession } from "./setup-folder-fixture";

const SHOULD_RUN = process.env.TUGAPP_APP_TEST === "1";
const BAND = '[data-testid="session-card-picker-group"]';

describe.skipIf(!SHOULD_RUN)("at1014 — setup where projects live", () => {
  test("the section counts the repositories, and Start opens Choose Session on them", async () => {
    const code = realpathSync(testTmpDir("at1014-code-"));
    const repos = ["atlas", "mast"].map((name) => join(code, name));
    for (const repo of repos) mkdirSync(join(repo, ".git"), { recursive: true });
    await inSetup("at1014-setup-folder-holds-projects", code, async (app, overlay) => {
      await panelReads(
        overlay,
        { open: ["ai"], leave: { label: "Start", disabled: false }, rings: ["configure-tug-start"] },
        "nothing is needed, so Start is Return's",
        30_000,
      );
      await openGroup(overlay, "projects");
      const read = await folderReads(
        overlay,
        {
          state: "done",
          description: code,
          found: "2 projects.",
          outcome: `Each new session asks which of the 2 projects in ${code} to open. New projects go in ${code}.`,
          canUse: false,
          canStart: true,
        },
        "a folder of repositories is counted",
      );
      note(`at1014 holds projects: ${JSON.stringify(read)}`);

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
