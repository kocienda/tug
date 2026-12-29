/**
 * at1014-setup-folder-unexplained.test.ts — setup in a folder nothing on disk
 * explains: the section says what Tug takes it for before anything is made, and
 * a press or Return keeps it.
 *
 * With no folder stored the panel opens the projects group by itself, and Start
 * waits. The field is typed into, as a user who wants none of the suggestions
 * does:
 *
 *   - **A repository is one project**, and the sentence says that every new
 *     session opens in it.
 *   - **A folder not made yet is where projects live.** The sentence says so,
 *     and nothing is made by looking. Use This Folder makes it, stores that
 *     answer, and settles the section. Start then opens Choose Session, whose
 *     one group is the folder itself.
 *   - **Return in the field keeps the path that was typed**, though it is
 *     pressed before the completions for it are in: those left from an earlier
 *     path must not be taken instead.
 *
 * Gating: `describe.skipIf(!SHOULD_RUN)`. Needs a logged-in machine.
 *
 * @covers tugdeck/src/components/chrome/configure-tug-projects.tsx
 * @covers tugdeck/src/components/chrome/configure-tug-sections.ts
 * @covers tugdeck/src/components/chrome/configure-tug.tsx
 * @covers tugdeck/src/components/tugways/tug-combo-box.tsx
 * @covers tugdeck/src/lib/folder-store.ts
 * @covers tugrust/crates/tugcast/src/folder.rs
 */

import { describe, expect, test } from "bun:test";
import { existsSync, mkdirSync, realpathSync } from "node:fs";
import { join } from "node:path";

import { note, type BodyApp } from "./_harness";
import { testTmpDir } from "./_harness/test-cleanup";
import { tugbankRead } from "./_harness/tugbank-helpers";
import { panelReads, press, present } from "./configure-tug-fixture";
import {
  FOLDER_FIELD,
  folderReads,
  inSetup,
  OTHER_FOLDER,
  startSession,
  typeFolder,
  USE_FOLDER,
} from "./setup-folder-fixture";

const SHOULD_RUN = process.env.TUGAPP_APP_TEST === "1";
const BAND = '[data-testid="session-card-picker-group"]';

const whereProjectsLive = (path: string): string =>
  `Your first session starts a new project inside ${path}. Nothing is ever opened in ${path} itself.`;

/** The projects group has opened by itself; pick "Another folder…" and wait for its field. */
async function anotherFolder(overlay: BodyApp): Promise<void> {
  await panelReads(
    overlay,
    { open: ["projects"], needed: "Still needed: projects folder.", leave: { label: "Start", disabled: true } },
    "with no folder the panel opens on the projects group, and Start waits",
    30_000,
  );
  await press(overlay, OTHER_FOLDER);
  await overlay.waitForCondition<boolean>(present(FOLDER_FIELD), { timeoutMs: 5_000 });
}

describe.skipIf(!SHOULD_RUN)("at1014 — setup in a folder nothing explains", () => {
  test("the sentence says what it is taken for, and Use This Folder keeps it", async () => {
    const root = realpathSync(testTmpDir("at1014-unexplained-"));
    const repo = join(root, "repo");
    const code = join(root, "code");
    mkdirSync(join(repo, ".git"), { recursive: true });
    await inSetup("at1014-setup-folder-unexplained", null, async (app, overlay, tugbank) => {
      await anotherFolder(overlay);

      // ---- A repository explains itself ----
      await typeFolder(overlay, repo);
      await folderReads(
        overlay,
        {
          state: "needs",
          outcome: `Every new session opens in ${repo}. Tug never asks which project.`,
          canUse: true,
          canStart: false,
        },
        "a repository is one project",
      );

      // ---- A folder not made yet ----
      await typeFolder(overlay, code);
      const said = await folderReads(
        overlay,
        { state: "needs", outcome: whereProjectsLive(code), canUse: true, canStart: false },
        "an unknown folder is where projects live, and the sentence says it",
      );
      note(`at1014 unexplained: ${JSON.stringify(said)}`);
      expect(existsSync(code), "looking makes nothing").toBe(false);

      // ---- The press keeps it ----
      await press(overlay, USE_FOLDER);
      await folderReads(
        overlay,
        { state: "done", description: code, outcome: whereProjectsLive(code), canUse: false, needed: "", canStart: true },
        "Use This Folder settles the section",
      );
      expect(existsSync(code), "the folder is made").toBe(true);
      expect(tugbankRead(tugbank, "dev.tugapp.app", "folder-answer")?.value).toEqual({ path: code, kind: "projects" });

      const { body } = await startSession(app, overlay);
      const bands = `Array.from(document.querySelectorAll(${JSON.stringify(BAND)})).map(function (b) { return b.getAttribute("data-project-dir"); })`;
      await body.waitForCondition<boolean>(`${bands}.length > 0`, { timeoutMs: 20_000 });
      expect(await body.evalJS<string[]>(bands), "the folder itself is all there is").toEqual([code]);
    });
  }, 120_000);

  test("Return keeps the path that was typed", async () => {
    const fresh = join(realpathSync(testTmpDir("at1014-return-")), "fresh");
    await inSetup("at1014-setup-folder-return", null, async (app, overlay, tugbank) => {
      await anotherFolder(overlay);
      await typeFolder(overlay, fresh);
      await app.nativeKey("Enter");
      await folderReads(
        overlay,
        { state: "done", description: fresh, outcome: whereProjectsLive(fresh), canStart: true },
        "Return settles the section",
      );
      expect(existsSync(fresh), "the folder is made").toBe(true);
      expect(tugbankRead(tugbank, "dev.tugapp.app", "folder-answer")?.value).toEqual({ path: fresh, kind: "projects" });
    });
  }, 120_000);
});
