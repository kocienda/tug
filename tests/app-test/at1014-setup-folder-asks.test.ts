/**
 * at1014-setup-folder-asks.test.ts — setup in a folder nothing on disk
 * explains: the row asks what it is, once, and keeps the answer.
 *
 * The field is typed into, as a user who does not want `~/tug` does:
 *
 *   - **A repository is not asked about.** The row says that new sessions open
 *     in it, and Choose is ready.
 *   - **A folder not made yet is.** "What is this folder?", with "One
 *     project" already picked and Choose ready. Return in the field takes it.
 *   - **The answer settles it.** The folder is made, the row reads the path and
 *     that new sessions ask, and Start opens Choose Session, whose one group is
 *     the folder itself.
 *
 * Gating: `describe.skipIf(!SHOULD_RUN)`. Needs a logged-in machine.
 *
 * @covers tugdeck/src/components/chrome/project-dir-row.tsx
 * @covers tugdeck/src/components/chrome/configure-tug.tsx
 * @covers tugdeck/src/lib/folder-store.ts
 * @covers tugrust/crates/tugcast/src/folder.rs
 */

import { describe, expect, test } from "bun:test";
import { existsSync, mkdirSync, realpathSync } from "node:fs";
import { join } from "node:path";

import { note } from "./_harness";
import { testTmpDir } from "./_harness/test-cleanup";
import { tugbankRead } from "./_harness/tugbank-helpers";
import { expectRoom, rowRooms } from "./configure-tug-fixture";
import {
  answerButton,
  CHOOSE,
  FOLDER_FIELD,
  folderRowReads,
  inSetup,
  startSession,
  typeFolder,
} from "./setup-folder-fixture";

const SHOULD_RUN = process.env.TUGAPP_APP_TEST === "1";
const BAND = '[data-testid="session-card-picker-group"]';

const DEFAULTED = [
  { label: "One project", picked: true },
  { label: "Where my projects live", picked: false },
];

describe.skipIf(!SHOULD_RUN)("at1014 — setup asks what a folder is", () => {
  test("one project is picked beforehand, another answer can be, and it is kept", async () => {
    const root = realpathSync(testTmpDir("at1014-asks-"));
    const repo = join(root, "repo");
    const code = join(root, "code");
    mkdirSync(join(repo, ".git"), { recursive: true });
    await inSetup("at1014-setup-folder-asks", null, async (app, overlay, tugbank) => {
      await overlay.waitForCondition<boolean>(
        `document.querySelector(${JSON.stringify(FOLDER_FIELD)}) !== null`,
        { timeoutMs: 20_000 },
      );

      // ---- A repository explains itself ----
      await typeFolder(overlay, repo);
      await folderRowReads(
        overlay,
        { state: "active", detail: "New sessions open in this folder", question: null, chooseDisabled: false, startState: "pending" },
        "a repository is not asked about",
      );

      // ---- A folder not made yet is asked about ----
      await typeFolder(overlay, code);
      const asked = await folderRowReads(
        overlay,
        { state: "active", detail: null, question: DEFAULTED, chooseDisabled: false },
        "an unknown folder is asked about",
      );
      note(`at1014 asked: ${JSON.stringify(asked)}`);
      const rooms = await rowRooms(overlay);
      note(`at1014 rooms: ${JSON.stringify(rooms)}`);
      expectRoom(rooms, "the question showing");
      expect(existsSync(code), "asking makes nothing").toBe(false);

      // ---- The answer settles it ----
      await overlay.nativeClickAtElement(answerButton("projects"));
      await folderRowReads(
        overlay,
        { question: DEFAULTED.map((a) => ({ ...a, picked: !a.picked })), chooseDisabled: false },
        "the other answer takes the pick",
      );
      await overlay.nativeClickAtElement(CHOOSE);
      await folderRowReads(
        overlay,
        {
          state: "done",
          detail: `${code} · New sessions ask which project to open`,
          startState: "active",
          startDetail: "Choose a project next",
        },
        "the answer settles the row",
      );
      expect(existsSync(code), "the folder is made").toBe(true);
      expect(tugbankRead(tugbank, "dev.tugapp.app", "folder-answer")?.value).toEqual({
        path: code,
        kind: "projects",
      });

      const { body } = await startSession(app, overlay);
      const bands = `Array.from(document.querySelectorAll(${JSON.stringify(BAND)})).map(function (b) { return b.getAttribute("data-project-dir"); })`;
      await body.waitForCondition<boolean>(`${bands}.length > 0`, { timeoutMs: 20_000 });
      expect(await body.evalJS<string[]>(bands), "the folder itself is all there is").toEqual([code]);
    });
  }, 120_000);

  test("Return takes the answer already picked", async () => {
    const fresh = join(realpathSync(testTmpDir("at1014-default-")), "fresh");
    await inSetup("at1014-setup-folder-default", null, async (app, overlay, tugbank) => {
      await overlay.waitForCondition<boolean>(
        `document.querySelector(${JSON.stringify(FOLDER_FIELD)}) !== null`,
        { timeoutMs: 20_000 },
      );
      await typeFolder(overlay, fresh);
      await folderRowReads(overlay, { question: DEFAULTED, chooseDisabled: false }, "one project is picked");
      // Pressed at once, before the completions for this path are in: those
      // left from the path the field opened on must not be taken instead.
      await app.nativeKey("Enter");
      await folderRowReads(
        overlay,
        { state: "done", detail: `${fresh} · New sessions open in this folder`, startState: "active", startDetail: null },
        "Return settles the row",
      );
      expect(existsSync(fresh), "the folder is made").toBe(true);
      expect(tugbankRead(tugbank, "dev.tugapp.app", "folder-answer")?.value).toEqual({
        path: fresh,
        kind: "project",
      });
    });
  }, 120_000);
});
