/**
 * at1014-setup-folder-asks.test.ts — setup in a folder nothing on disk
 * explains: the row asks what it is, once, and keeps the answer.
 *
 * The field is typed into, as a user who does not want `~/tug` does:
 *
 *   - **A repository is not asked about.** The row says "One project" and
 *     Choose is ready.
 *   - **A folder not made yet is.** "What is this folder?", neither answer
 *     picked, and Choose held until one is; Return in the field does not get
 *     past it either, and makes no folder.
 *   - **The answer settles it.** The folder is made, the row reads the path and
 *     "Where projects live", and Start opens Choose Session, whose one group is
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

const UNANSWERED = [
  { label: "One project", picked: false },
  { label: "Where my projects live", picked: false },
];

describe.skipIf(!SHOULD_RUN)("at1014 — setup asks what a folder is", () => {
  test("neither answer is picked, Choose waits for one, and the answer is kept", async () => {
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
        { state: "active", detail: "One project", question: null, chooseDisabled: false, startState: "pending" },
        "a repository is not asked about",
      );

      // ---- A folder not made yet is asked about ----
      await typeFolder(overlay, code);
      const asked = await folderRowReads(
        overlay,
        { state: "active", detail: null, question: UNANSWERED, chooseDisabled: true },
        "an unknown folder is asked about",
      );
      note(`at1014 asked: ${JSON.stringify(asked)}`);
      const rooms = await rowRooms(overlay);
      note(`at1014 rooms: ${JSON.stringify(rooms)}`);
      expectRoom(rooms, "the question showing");
      await app.nativeKey("Enter");
      await Bun.sleep(400);
      await folderRowReads(
        overlay,
        { state: "active", question: UNANSWERED, chooseDisabled: true },
        "Return does not get past the question",
      );
      expect(existsSync(code), "nothing is made before the answer").toBe(false);

      // ---- The answer settles it ----
      await overlay.nativeClickAtElement(answerButton("projects"));
      await folderRowReads(
        overlay,
        { question: [UNANSWERED[0]!, { ...UNANSWERED[1]!, picked: true }], chooseDisabled: false },
        "an answer frees Choose",
      );
      await overlay.nativeClickAtElement(CHOOSE);
      await folderRowReads(
        overlay,
        {
          state: "done",
          detail: `${code} · Where projects live`,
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
});
