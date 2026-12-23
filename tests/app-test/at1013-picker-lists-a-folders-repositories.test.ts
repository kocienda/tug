/**
 * at1013-picker-lists-a-folders-repositories.test.ts — Choose Session offers
 * the repositories inside a default project directory that holds them.
 *
 * ## What this gates
 *
 * The default project directory holds two repositories no session was ever
 * opened in, beside a plain folder and a file. No card is bound and nothing is
 * recent, as after setup on a new Mac.
 *
 *   - **The repositories are the groups, and the folder is last.** Read off the
 *     bands in order; the plain folder is not among them.
 *   - **None is chosen for the user.** Every band is folded, no row is
 *     selected, the directory field is empty and Open is disabled, though the
 *     list holds the keyboard.
 *   - **Each settles on its own listing.** The bands' facts say so, and the
 *     folder's says it is the whole folder.
 *   - **Picking one is a click.** It unfolds onto its New session row, and
 *     Open goes there.
 *
 * Gating: `describe.skipIf(!SHOULD_RUN)`.
 *
 * @covers tugdeck/src/components/tugways/cards/session-picker-groups.ts
 * @covers tugdeck/src/components/tugways/cards/session-picker-form.tsx
 * @covers tugdeck/src/components/tugways/cards/session-picker-cells.tsx
 * @covers tugdeck/src/lib/folder-store.ts
 * @covers tugrust/crates/tugcast/src/folder.rs
 */

import { describe, expect, test } from "bun:test";
import { mkdirSync, realpathSync, writeFileSync } from "node:fs";
import { join } from "node:path";

import { launchTugApp, note } from "./_harness";
import { waitForBodyReady } from "./_harness/card-reach";
import { sessionCardShape, SESSION_CARD_SIZE } from "./_harness/shapes";
import { testTmpDir } from "./_harness/test-cleanup";
import { mkSeededTugbank, rmTempTugbank } from "./_harness/tugbank-helpers";
import { PICKER_PATH_FIELD } from "./picker-sessions-fixture";

const SHOULD_RUN = process.env.TUGAPP_APP_TEST === "1";
const TEST_TIMEOUT_MS = 120_000;
const WAIT = { timeoutMs: 10_000 };

const BAND = '[data-testid="session-card-picker-group"]';
const FACTS = '[data-testid="session-card-picker-group-facts"]';
const NEW_ROW = '[data-testid="session-card-picker-session-new"]';
const OPEN = '[data-testid="session-card-picker-open"]';
const LIST = ".session-card-picker-list-view";

const q = (v: string): string => JSON.stringify(v);

interface PickerReading {
  bands: { dir: string; expanded: string; facts: string }[];
  selected: number;
  field: string;
  openDisabled: boolean;
}

const READING = `(function () {
  var open = document.querySelector(${q(OPEN)});
  var field = document.querySelector(${q(PICKER_PATH_FIELD)});
  if (open === null || field === null) return null;
  return {
    bands: Array.from(document.querySelectorAll(${q(BAND)})).map(function (b) {
      return {
        dir: b.getAttribute("data-project-dir"),
        expanded: b.getAttribute("data-expanded"),
        facts: b.querySelector(${q(FACTS)}).textContent.trim(),
      };
    }),
    selected: document.querySelectorAll(${q(`${LIST} [data-selected="true"]`)}).length,
    field: field.value,
    openDisabled: open.disabled,
  };
})()`;

describe.skipIf(!SHOULD_RUN)("at1013 — the picker lists a folder's repositories", () => {
  test(
    "after setup in the folder projects live in, each repository is offered and none is chosen",
    async () => {
      const code = realpathSync(testTmpDir("at1013-code-"));
      const atlas = join(code, "atlas");
      const mast = join(code, "mast");
      for (const repo of [mast, atlas]) mkdirSync(join(repo, ".git"), { recursive: true });
      mkdirSync(join(code, "drafts"));
      writeFileSync(join(code, "todo.txt"), "x");

      const tugbank = mkSeededTugbank([
        { domain: "dev.tugapp.app", key: "default-project-path", type: "string", value: code },
      ]);
      const app = await launchTugApp({
        testName: "at1013-picker-lists-a-folders-repositories",
        env: { TUGBANK_PATH: tugbank },
      });
      try {
        await app.seedDeckState({ state: sessionCardShape(SESSION_CARD_SIZE), focusCardId: "A" });
        await waitForBodyReady(app, "A");
        const body = app.body("A");

        // ---- The repositories, then the folder, each settled ----
        await body.waitForCondition<boolean>(
          `(function () {
            var r = ${READING};
            return r !== null && r.bands.length === 3 &&
              r.bands.every(function (b) { return /no sessions$/.test(b.facts); });
          })()`,
          WAIT,
        );
        const reading = (await body.evalJS<PickerReading | null>(READING)) as PickerReading;
        note(`at1013 on open: ${JSON.stringify(reading)}`);
        expect(reading.bands).toEqual([
          { dir: atlas, expanded: "false", facts: "no sessions" },
          { dir: mast, expanded: "false", facts: "no sessions" },
          { dir: code, expanded: "false", facts: "whole folder · no sessions" },
        ]);

        // ---- None of them is chosen ----
        expect(reading.selected, "no row is selected").toBe(0);
        expect(reading.field, "the field names no directory").toBe("");
        expect(reading.openDisabled, "Open has nowhere to go").toBe(true);

        // ---- A click on one is the choice ----
        await body.evalJS<null>(
          `(document.querySelector(${q(`${BAND}[data-project-dir=${q(mast)}]`)})
            .dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true })), null)`,
        );
        const mastNew = `${NEW_ROW}[data-project-dir=${q(mast)}][data-selected="true"]`;
        await body.waitForCondition<boolean>(
          `(function () {
            var r = ${READING};
            return document.querySelector(${q(mastNew)}) !== null &&
              r.field === ${q(mast)} && r.openDisabled === false;
          })()`,
          WAIT,
        );
      } catch (err) {
        const tail = app.tailLog(200);
        if (tail !== "") process.stderr.write(`\n[at1013] log tail:\n${tail}\n`);
        throw err;
      } finally {
        await app.close();
        rmTempTugbank(tugbank);
      }
    },
    TEST_TIMEOUT_MS,
  );
});
