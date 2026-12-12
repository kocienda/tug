/**
 * at0954-confirm-popover-keys-card.test.ts — a danger confirm asked by anchor
 * from a card opens with the key view on Cancel, and ⌘. takes it back without
 * touching the card that asked.
 *
 * The jots card asks "Delete this jot?" through `useTugConfirm`, anchored to
 * the row's ✕ column. A danger confirm rests Return on Cancel, so a reflexive
 * Return destroys nothing; ⌘. takes the popover back and leaves the host
 * alone. The popover claims no first responder (its buttons and surface
 * refuse the chain's focus promotion), so this is what holds the keys with
 * no claim in place. The second half, inside a sheet, is
 * `at0955-confirm-popover-keys-sheet.test.ts`.
 *
 * @covers tugdeck/src/components/tugways/tug-confirm-popover.tsx
 * @covers tugdeck/src/components/tugways/use-tug-confirm.tsx
 */

import { describe, expect, test } from "bun:test";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { launchTugApp } from "./_harness";
import { priorCardDeck } from "./_harness/shapes";
import {
  mkTempTugbank,
  rmTempTugbank,
  seedTugbankForLaunch,
} from "./_harness/tugbank-helpers";
import { jots, settleSidebar, SHOULD_RUN, TEST_TIMEOUT_MS } from "./jot-open-close-fixture";

const CONFIRM = '[data-slot="tug-confirm-popover"]';
const KEY_VIEW_IS_CANCEL = `(function(){
  var el = document.querySelector('[data-key-view-kbd]');
  return el !== null && el.getAttribute('data-slot') === 'tug-confirm-cancel';
})()`;

describe.skipIf(!SHOULD_RUN)("at0954 — a card's anchored danger confirm and its keys", () => {
  test(
    "opens on Cancel, and ⌘. closes the popover while the card stays",
    async () => {
      const tugbankPath = mkTempTugbank();
      const jotsDir = mkdtempSync(join(tmpdir(), "tug-at0954-"));
      const jotsPath = join(jotsDir, "jots.json");
      writeFileSync(
        jotsPath,
        `${JSON.stringify({ version: 1, jots: [{ id: "w1", text: "There is a tide" }] }, null, 2)}\n`,
      );
      try {
        seedTugbankForLaunch(tugbankPath);
        const app = await launchTugApp({
          testName: "at0954-confirm-popover-keys-card",
          env: { TUGBANK_PATH: tugbankPath, TUG_JOTS_PATH: jotsPath },
          persistInTestMode: true,
        });
        try {
          await app.seedDeckState({ state: priorCardDeck(), focusCardId: "A" });
          await app.waitForCondition<boolean>(
            `window.__tug.assertHostRootRegistered("A")`,
            { timeoutMs: 5_000 },
          );
          await app.dispatchControlAction("toggle-jots");
          await jots(app).waitForCondition<boolean>(
            `document.querySelector('[data-jot-id="w1"]') !== null`,
            { timeoutMs: 5_000 },
          );
          await settleSidebar(app);

          await jots(app).nativeClickAtElement('[data-jot-id="w1"] .jot-row-delete');
          await jots(app).waitForCondition<boolean>(
            `document.querySelector(${JSON.stringify(CONFIRM)}) !== null`,
            { timeoutMs: 3_000 },
          );
          expect(
            await jots(app).evalJS<string | null>(
              `document.querySelector(${JSON.stringify(CONFIRM)}).getAttribute('data-anchored')`,
            ),
            "asked by anchor, the box sizes to its question",
          ).toBe("external");
          await jots(app).waitForCondition<boolean>(KEY_VIEW_IS_CANCEL, { timeoutMs: 3_000 });

          await app.nativeKey(".", ["cmd"]);
          await jots(app).waitForCondition<boolean>(
            `document.querySelector(${JSON.stringify(CONFIRM)}) === null`,
            { timeoutMs: 3_000 },
          );
          expect(
            await jots(app).evalJS<boolean>(
              `document.querySelector('[data-jot-id="w1"]') !== null`,
            ),
            "⌘. cancelled: the jot is still there, and so is its card",
          ).toBe(true);
        } finally {
          await app.close();
        }
      } finally {
        rmSync(jotsDir, { recursive: true, force: true });
        rmTempTugbank(tugbankPath);
      }
    },
    TEST_TIMEOUT_MS,
  );
});
