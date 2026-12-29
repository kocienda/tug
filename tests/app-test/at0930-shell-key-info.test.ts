/**
 * at0930-shell-key-info.test.ts — the note about the shell's own API key
 * explains itself behind an (i), and the explanation opens above the panel.
 *
 * A `claude_auth_result` naming `ANTHROPIC_API_KEY` among the shell's auth
 * variables is given on a panel the user opened themselves, where the note
 * shows on a logged-in account too. The account then carries one short line,
 * "Your shell’s API key isn’t used.", and an (i) whose popover says why. The
 * popover portals beside the modal panel rather than inside it, so the test
 * reads the element at the popover's own centre: were it drawn beneath the
 * panel, that element would be the panel's.
 *
 * Gating: `describe.skipIf(!SHOULD_RUN)`. Needs a logged-in machine.
 *
 * @covers tugdeck/src/components/chrome/configure-tug-claude.tsx
 * @covers tugdeck/src/components/chrome/configure-tug.css
 * @covers tugdeck/src/components/chrome/setup-info.tsx
 * @covers tugdeck/src/components/chrome/setup-info.css
 * @covers tugdeck/src/components/chrome/configure-tug-copy.ts
 */

import { describe, expect, test } from "bun:test";

import { note } from "./_harness";
import { answer, fact, inPanel, present, press, pressDone, SUBSCRIPTION } from "./configure-tug-fixture";

const SHOULD_RUN = process.env.TUGAPP_APP_TEST === "1";
const TEST_TIMEOUT_MS = 120_000;

const NOTE = `${fact("claude-account")} [data-testid="configure-tug-shell-auth-note"]`;
const INFO_BUTTON = `${fact("claude-account")} [data-testid="configure-tug-info-button"]`;
const INFO = '[data-testid="configure-tug-info"]';

const text = (selector: string): string =>
  `(document.querySelector(${JSON.stringify(selector)})?.textContent ?? "").trim()`;

/** Whether the element at the node's own centre is the node or inside it. */
const onTop = (selector: string): string => `(function () {
  var node = document.querySelector(${JSON.stringify(selector)});
  if (node === null) return false;
  var r = node.getBoundingClientRect();
  var hit = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
  return hit !== null && node.contains(hit);
})()`;

describe.skipIf(!SHOULD_RUN)("AT0930: the shell-key note's (i) explains it, above the panel", () => {
  test(
    "one short line, and an (i) whose popover says why and is not covered",
    async () => {
      await inPanel("at0930-shell-key-info", {}, async (_app, overlay) => {
        await answer(overlay, "claude_auth_result", { ...SUBSCRIPTION, shellAuthVars: ["ANTHROPIC_API_KEY"] });
        await overlay.waitForCondition<boolean>(present(NOTE), { timeoutMs: 5000 });
        expect(await overlay.evalJS<string>(text(NOTE))).toBe("Your shell’s API key isn’t used.");
        expect(await overlay.evalJS<boolean>(present(INFO)), "the why is behind the (i)").toBe(false);

        await press(overlay, INFO_BUTTON);
        await overlay.waitForCondition<boolean>(present(INFO), { timeoutMs: 5000 });
        const info = await overlay.evalJS<string>(text(INFO));
        note(`at0930 info: ${info}`);
        expect(info).toContain("Tug leaves it out of your sessions");
        expect(info).toContain("claude in a terminal still uses it");
        expect(await overlay.evalJS<boolean>(onTop(INFO)), "the popover draws above the panel").toBe(true);

        // A second press closes it.
        await overlay.nativeClickAtElement(INFO_BUTTON);
        await overlay.waitForCondition<boolean>(`!(${present(INFO)})`, { timeoutMs: 5000 });
        await pressDone(overlay);
      });
    },
    TEST_TIMEOUT_MS,
  );
});
