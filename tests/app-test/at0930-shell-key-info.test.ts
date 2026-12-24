/**
 * at0930-shell-key-info.test.ts — the login row's shell-key line explains
 * itself behind an (i), and the explanation opens above the wizard.
 *
 * A `claude_auth_result` naming `ANTHROPIC_API_KEY` among the shell's auth
 * variables is injected into the overlay after the real probe has landed, on
 * a wizard the user opened themselves (where the line shows on a logged-in
 * row too). The row then carries one short line — "Your shell’s API key
 * isn’t used." — and an (i). Pressing the (i) opens a popover whose
 * text says why. The popover portals beside the wizard's modal dialog rather
 * than inside it, so the test reads the element at the popover's own centre:
 * if the popover drew beneath the wizard, that element would be the wizard's.
 *
 * No login is touched: the frame is a fixture, and the wizard is closed by
 * its Done button.
 *
 * Gating: `describe.skipIf(!SHOULD_RUN)`.
 *
 * @covers tugdeck/src/components/chrome/configure-tug.tsx
 * @covers tugdeck/src/components/chrome/configure-tug.css
 * @covers tugdeck/src/components/chrome/setup-info.tsx
 * @covers tugdeck/src/components/chrome/setup-info.css
 * @covers tugdeck/src/components/chrome/configure-tug-copy.ts
 */

import { describe, expect, test } from "bun:test";
import { launchTugApp, note } from "./_harness";
import { overlayReady } from "./overlay-fixture";

const SHOULD_RUN = process.env.TUGAPP_APP_TEST === "1";
const TEST_TIMEOUT_MS = 120_000;

const SID = "at0930-shell-key-info";
const SETUP = '[data-slot="configure-tug"]';
const SIGNIN_ROW = `${SETUP} .configure-tug-step[data-step-key="signin"]`;
const SHELL_NOTE = `${SIGNIN_ROW} [data-testid="configure-tug-shell-auth-note"]`;
const INFO_BUTTON = `${SIGNIN_ROW} [data-testid="configure-tug-info-button"]`;
const INFO = '[data-testid="configure-tug-info"]';
const SETUP_DONE = `${SETUP} .tug-alert-actions [data-slot="tug-push-button"]`;

function deckShape() {
  return {
    cards: [{ id: "A", componentId: "session", title: "Session", closable: true }],
    panes: [
      {
        id: "p1",
        position: { x: 40, y: 40 },
        size: { width: 900, height: 660 },
        cardIds: ["A"],
        activeCardId: "A",
        title: "",
        acceptsFamilies: ["work"],
      },
    ],
    activePaneId: "p1",
    hasFocus: true,
  };
}

function text(selector: string): string {
  return `(function () {
    var node = document.querySelector(${JSON.stringify(selector)});
    return node === null ? "" : node.textContent;
  })()`;
}

function present(selector: string): string {
  return `document.querySelector(${JSON.stringify(selector)}) !== null`;
}

/** Whether the element at the node's own centre is the node or inside it. */
function onTop(selector: string): string {
  return `(function () {
    var node = document.querySelector(${JSON.stringify(selector)});
    if (node === null) return false;
    var r = node.getBoundingClientRect();
    var hit = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
    return hit !== null && node.contains(hit);
  })()`;
}

describe.skipIf(!SHOULD_RUN)("AT0930: the shell-key line's (i) explains it, above the wizard", () => {
  test(
    "one short line, and an (i) whose popover says why and is not covered",
    async () => {
      const app = await launchTugApp({ testName: SID });
      try {
        await app.seedDeckState({ state: deckShape(), focusCardId: "A" });
        await app.waitForCondition<boolean>(
          `(typeof window.__tug !== "undefined") && window.__tug.assertHostRootRegistered("A")`,
        );
        await app.bindSession("A", { tugSessionId: SID });
        const overlay = await overlayReady(app);

        await app.evalJS<null>(
          `(window.__tug.dispatchControlAction("configure-tug", {}), null)`,
        );
        await overlay.waitForCondition<boolean>(present(SETUP), { timeoutMs: 8000 });
        // Let the real probe land first, or it overwrites the injected frame.
        await overlay.waitForCondition<boolean>(
          `(function () {
            var row = document.querySelector(${JSON.stringify(SIGNIN_ROW)});
            return row !== null && row.getAttribute("data-state") === "done";
          })()`,
          { timeoutMs: 20_000 },
        );

        const frame = {
          loggedIn: true,
          reason: null,
          email: "user@example.com",
          subscriptionType: "max",
          authMethod: "claude.ai",
          loginSource: "subscription",
          subscriptionStored: true,
          profile: null,
          shellAuthVars: ["ANTHROPIC_API_KEY"],
        };
        await overlay.evalJS<null>(
          `(window.tugdeck.lab.dispatch("claude_auth_result", ${JSON.stringify(frame)}), null)`,
        );
        await overlay.waitForCondition<boolean>(present(SHELL_NOTE), { timeoutMs: 5000 });
        const line = (await overlay.evalJS<string>(text(SHELL_NOTE))).trim();
        expect(line).toBe("Your shell’s API key isn’t used.");
        expect(await overlay.evalJS<boolean>(present(INFO)), "the why is behind the (i)").toBe(false);

        await overlay.nativeClickAtElement(INFO_BUTTON);
        await overlay.waitForCondition<boolean>(present(INFO), { timeoutMs: 5000 });
        const info = (await overlay.evalJS<string>(text(INFO))).trim();
        note(`at0930 info: ${info}`);
        expect(info).toContain("Tug leaves it out of your sessions");
        expect(info).toContain("claude in a terminal still uses it");
        expect(
          await overlay.evalJS<boolean>(onTop(INFO)),
          "the popover draws above the wizard, not beneath it",
        ).toBe(true);

        // A second press closes it.
        await overlay.nativeClickAtElement(INFO_BUTTON);
        await overlay.waitForCondition<boolean>(`!(${present(INFO)})`, { timeoutMs: 5000 });

        await overlay.nativeClickAtElement(SETUP_DONE);
        await overlay.waitForCondition<boolean>(`!(${present(SETUP)})`, { timeoutMs: 8000 });
      } catch (err) {
        const tail = app.tailLog(200);
        if (tail !== "") {
          process.stderr.write(`\n[${SID}] log tail:\n${tail}\n`);
        }
        throw err;
      } finally {
        await app.close();
      }
    },
    TEST_TIMEOUT_MS,
  );
});
