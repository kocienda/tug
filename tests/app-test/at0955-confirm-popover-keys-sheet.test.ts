/**
 * at0955-confirm-popover-keys-sheet.test.ts — a danger confirm asked by
 * anchor inside a sheet opens with the key view on Cancel, and ⌘. and Escape
 * each close the popover alone, the sheet staying up.
 *
 * The permission rules editor is presented in a sheet and asks "Delete this
 * rule?" through `useTugConfirm`, anchored to the row's trash button. The
 * sheet has its own `cancelDialog` handler, so a ⌘. or an Escape that missed
 * the popover would dismiss the sheet. The popover claims no first
 * responder, and owns Escape through its dismissable layer; this holds both
 * keys with no claim in place. The card half is
 * `at0954-confirm-popover-keys-card.test.ts`.
 *
 * @covers tugdeck/src/components/tugways/tug-confirm-popover.tsx
 * @covers tugdeck/src/components/tugways/use-tug-confirm.tsx
 */

import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { launchTugApp } from "./_harness";
import { sessionCardShape, SESSION_CARD_SIZE_COMPACT } from "./_harness/shapes";
import { projectClaudeDir } from "./_harness/claude-home";

const SHOULD_RUN = process.env.TUGAPP_APP_TEST === "1";
const TEST_TIMEOUT_MS = 60_000;

const CARD = '[data-card-id="A"]';
const PROMPT_INPUT = `${CARD} [data-slot="tug-text-editor"] .cm-content`;
const SHEET = '[data-slot="tug-sheet"]';
const CONFIRM = '[data-slot="tug-confirm-popover"]';
const MARKER = "Bash(at0955-marker:*)";
const KEY_VIEW_IS_CANCEL = `(function(){
  var el = document.querySelector('[data-key-view-kbd]');
  return el !== null && el.getAttribute('data-slot') === 'tug-confirm-cancel';
})()`;
const PRESS_MARKER_TRASH = `(function(){
  var rows = document.querySelectorAll(${JSON.stringify(`${SHEET} .tug-list-row`)});
  for (var i = 0; i < rows.length; i++) {
    var m = rows[i].querySelector('.permission-rule-matcher');
    if (m && m.textContent.trim() === ${JSON.stringify(MARKER)}) {
      var btn = rows[i].querySelector('button');
      if (btn) { btn.click(); return true; }
    }
  }
  return false;
})()`;

let projectDir = "";

beforeAll(() => {
  if (!SHOULD_RUN) return;
  projectDir = mkdtempSync(join(tmpdir(), "at0955-perms-"));
  const claudeDir = projectClaudeDir(projectDir);
  mkdirSync(claudeDir, { recursive: true });
  writeFileSync(
    join(claudeDir, "settings.local.json"),
    `${JSON.stringify({ permissions: { allow: [MARKER] } }, null, 2)}\n`,
  );
});

afterAll(() => {
  if (projectDir !== "" && existsSync(projectDir)) {
    rmSync(projectDir, { recursive: true, force: true });
  }
});

describe.skipIf(!SHOULD_RUN)("at0955 — a danger confirm inside a sheet and its keys", () => {
  test(
    "opens on Cancel; ⌘. and Escape each close the popover, never the sheet",
    async () => {
      const app = await launchTugApp({ testName: "at0955-confirm-popover-keys-sheet" });
      try {
        await app.seedDeckState({ state: sessionCardShape(SESSION_CARD_SIZE_COMPACT), focusCardId: "A" });
        await app.waitForCondition<boolean>(
          `(typeof window.__tug !== "undefined") && window.__tug.assertHostRootRegistered("A")`,
        );
        await app.bindSession("A", { projectDir });
        await app.awaitEngineReady("A");
        const body = app.body("A");

        // Open the rules editor through the real submit path, as at0090 does.
        await body.nativeClickAtElement(PROMPT_INPUT);
        await app.nativeType("/permissions");
        await new Promise((r) => setTimeout(r, 200));
        await app.nativeKey("Escape");
        await new Promise((r) => setTimeout(r, 200));
        await app.nativeKey("Return", ["cmd"]);
        await body.waitForCondition<boolean>(
          `document.querySelector(${JSON.stringify(SHEET)}) !== null`,
          { timeoutMs: 6_000 },
        );
        await body.waitForCondition<boolean>(PRESS_MARKER_TRASH, { timeoutMs: 6_000 });

        // ⌘. closes the popover and leaves the sheet.
        await body.waitForCondition<boolean>(
          `document.querySelector(${JSON.stringify(CONFIRM)}) !== null`,
          { timeoutMs: 3_000 },
        );
        await body.waitForCondition<boolean>(KEY_VIEW_IS_CANCEL, { timeoutMs: 3_000 });
        await app.nativeKey(".", ["cmd"]);
        await body.waitForCondition<boolean>(
          `document.querySelector(${JSON.stringify(CONFIRM)}) === null`,
          { timeoutMs: 3_000 },
        );
        await new Promise((r) => setTimeout(r, 300));
        expect(
          await body.evalJS<boolean>(`document.querySelector(${JSON.stringify(SHEET)}) !== null`),
          "⌘. closed the popover only; the sheet is still up",
        ).toBe(true);

        // Escape does the same.
        expect(await body.evalJS<boolean>(PRESS_MARKER_TRASH)).toBe(true);
        await body.waitForCondition<boolean>(KEY_VIEW_IS_CANCEL, { timeoutMs: 3_000 });
        await app.nativeKey("Escape");
        await body.waitForCondition<boolean>(
          `document.querySelector(${JSON.stringify(CONFIRM)}) === null`,
          { timeoutMs: 3_000 },
        );
        await new Promise((r) => setTimeout(r, 300));
        expect(
          await body.evalJS<boolean>(`document.querySelector(${JSON.stringify(SHEET)}) !== null`),
          "Escape closed the popover only; the sheet is still up",
        ).toBe(true);
      } finally {
        await app.close();
      }
    },
    TEST_TIMEOUT_MS,
  );
});
