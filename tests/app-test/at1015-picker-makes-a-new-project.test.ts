/**
 * at1015-picker-makes-a-new-project.test.ts — Choose Session makes a new
 * project in the folder projects live in, and opens a session there.
 *
 * ## What this gates
 *
 * The default project directory holds no repository, and the user has said it
 * is where their projects live. A plain folder in it takes one name.
 *
 *   - **The offer is the first row, and is chosen.** The name field stands
 *     where the project directory field does, at its height, and Open waits for
 *     a name.
 *   - **Return on the row moves to the name.** The keyboard alone gets from the
 *     sheet to a project.
 *   - **A name that is taken is refused and says so.** The folder that had it is
 *     left as it was, and editing the name takes the reason away.
 *   - **A free name becomes a repository with a session in it.**
 *
 * Gating: `describe.skipIf(!SHOULD_RUN)`.
 *
 * @covers tugdeck/src/components/tugways/cards/session-picker-new-project.tsx
 * @covers tugdeck/src/components/tugways/cards/session-picker-rows.ts
 * @covers tugdeck/src/components/tugways/cards/session-picker-form.tsx
 * @covers tugdeck/src/lib/new-project.ts
 * @covers tugrust/crates/tugcast/src/fs_project.rs
 */

import { describe, expect, test } from "bun:test";
import { mkdirSync, readdirSync, readFileSync, realpathSync } from "node:fs";
import { join } from "node:path";

import { launchTugApp, note } from "./_harness";
import { waitForBodyReady } from "./_harness/card-reach";
import { sessionCardShape, SESSION_CARD_SIZE } from "./_harness/shapes";
import { testTmpDir } from "./_harness/test-cleanup";
import { mkSeededTugbank, rmTempTugbank } from "./_harness/tugbank-helpers";

const SHOULD_RUN = process.env.TUGAPP_APP_TEST === "1";
const TEST_TIMEOUT_MS = 120_000;
const WAIT = { timeoutMs: 10_000 };

const LIST = ".session-card-picker-list-view";
const NAME = 'input[data-testid="session-card-picker-project-name"]';
const PROMPT_INPUT = '[data-slot="tug-text-editor"] .cm-content';

interface Reading {
  /** The list's rows in order, by test id. */
  rows: string[];
  selected: string[];
  title: string | null;
  /** The name field's text; null when it is not drawn. */
  name: string | null;
  nameFocused: boolean;
  stripHeight: number;
  refusal: string | null;
  openDisabled: boolean;
}

const READING = `(function () {
  var open = document.querySelector('[data-testid="session-card-picker-open"]');
  if (open === null) return null;
  var ids = function (selector) {
    return Array.from(document.querySelectorAll(selector)).map(function (r) {
      return r.getAttribute("data-testid");
    });
  };
  var rows = '${LIST} [data-testid^="session-card-picker-"][data-slot="tug-list-row"]';
  var offer = document.querySelector('[data-testid="session-card-picker-project-new"]');
  var name = document.querySelector(${JSON.stringify(NAME)});
  var strip = document.querySelector(".session-card-picker-field");
  var refusal = document.querySelector('[data-testid="session-card-picker-project-refusal"]');
  return {
    rows: ids(rows),
    selected: ids(rows + '[data-selected="true"]'),
    title: offer === null ? null : offer.textContent.trim(),
    name: name === null ? null : name.value,
    nameFocused: name !== null && document.activeElement === name,
    stripHeight: strip === null ? 0 : Math.round(strip.getBoundingClientRect().height),
    refusal: refusal === null ? null : refusal.textContent.trim(),
    openDisabled: open.disabled,
  };
})()`;

describe.skipIf(!SHOULD_RUN)("at1015 — the picker makes a new project", () => {
  test(
    "in an empty folder for projects, a name becomes a repository with a session in it",
    async () => {
      const code = realpathSync(testTmpDir("at1015-code-"));
      mkdirSync(join(code, "notes"));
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
        testName: "at1015-picker-makes-a-new-project",
        env: { TUGBANK_PATH: tugbank },
      });
      try {
        await app.seedDeckState({ state: sessionCardShape(SESSION_CARD_SIZE), focusCardId: "A" });
        await waitForBodyReady(app, "A");
        const body = app.body("A");
        const reads = async (when: string, want: Partial<Reading>): Promise<Reading> => {
          const deadline = Date.now() + WAIT.timeoutMs;
          for (;;) {
            const now = await body.evalJS<Reading | null>(READING);
            if (now !== null && Bun.deepEquals({ ...now, ...want }, now)) return now;
            if (Date.now() > deadline) {
              expect(now, when).toMatchObject(want);
              throw new Error(`${when}: unreachable`);
            }
            await Bun.sleep(100);
          }
        };

        // ---- The offer is first, and chosen ----
        const opened = await reads("the sheet offers a new project", {
          rows: ["session-card-picker-project-new", "session-card-picker-group"],
          selected: ["session-card-picker-project-new"],
          name: "",
          nameFocused: false,
          openDisabled: true,
        });
        note(`at1015 on open: ${JSON.stringify(opened)}`);
        expect(opened.title).toBe(`New project in ${code.split("/").at(-1)}…`);

        // ---- Return moves to the name ----
        await app.nativeKey("Enter");
        await reads("Return on the row moves to the name", { nameFocused: true });

        // ---- A taken name is refused ----
        await app.nativeType("notes");
        await reads("a name frees Open", { name: "notes", openDisabled: false });
        await app.nativeKey("Enter");
        await reads("a taken name is refused", { refusal: "“notes” already exists", name: "notes" });
        expect(readdirSync(join(code, "notes")), "the folder is as it was").toEqual([]);
        expect(
          await body.evalJS<boolean>(
            `document.querySelector('[data-testid="session-card-picker-create"]') === null`,
          ),
          "the button that makes a missing directory steps aside",
        ).toBe(true);

        // ---- An edit takes the reason away ----
        await app.nativeType("-app");
        await reads("an edit takes the reason away", { name: "notes-app", refusal: null });

        // ---- The directory field stands at the same height ----
        await body.evalJS<null>(
          `(document.querySelector('[data-testid="session-card-picker-group"]')
            .dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true })), null)`,
        );
        await reads("unfolding the folder leaves the pick alone", {
          rows: [
            "session-card-picker-project-new",
            "session-card-picker-group",
            "session-card-picker-session-new",
          ],
          name: "notes-app",
        });
        await body.nativeClickAtElement('[data-testid="session-card-picker-session-new"]');
        const directory = await reads("a session in the whole folder brings the directory back", {
          name: null,
          selected: ["session-card-picker-session-new"],
          openDisabled: false,
        });
        expect(directory.stripHeight, "the two fields stand at one height").toBe(opened.stripHeight);

        // ---- A click on the row goes back to the name, which was kept ----
        await body.nativeClickAtElement('[data-testid="session-card-picker-project-new"]');
        await reads("a click on the row moves to the name", { nameFocused: true, name: "notes-app" });

        // ---- A free name is a project ----
        await app.nativeKey("Enter");
        await body.waitForCondition<boolean>(
          `document.querySelector(${JSON.stringify(PROMPT_INPUT)}) !== null`,
          { timeoutMs: 30_000 },
        );
        const made = join(code, "notes-app");
        expect(readFileSync(join(made, ".git", "HEAD"), "utf8").trim()).toBe("ref: refs/heads/main");
        expect(
          await app.evalJS<string>(`window.__tug.cardLineFacts("A").projectDir`),
          "the session is in the new project",
        ).toBe(made);
      } catch (err) {
        const tail = app.tailLog(200);
        if (tail !== "") process.stderr.write(`\n[at1015] log tail:\n${tail}\n`);
        throw err;
      } finally {
        await app.close();
        rmTempTugbank(tugbank);
      }
    },
    TEST_TIMEOUT_MS,
  );
});
