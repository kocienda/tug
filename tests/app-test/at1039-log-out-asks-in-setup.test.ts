/**
 * at1039-log-out-asks-in-setup.test.ts — every way to ask for Log Out opens
 * Configure Tug on its AI group, over a turn that keeps running.
 *
 * Asking only opens the panel: it passes no gate and stops nothing, and turns
 * stop once the user has confirmed in the section. So one card streams a turn
 * from start to finish of this test, and after each of these the panel stands
 * with only the AI group open, no question asked and the turn still running:
 *
 *   - Tug ▸ Log Out…, by its menu item;
 *   - `/logout` in the streaming card's own page;
 *   - the shell's `logout` action, which any other door sends.
 *
 * The machine is given no git first. The panel would then open on the git
 * group, so the AI group being open is the request's doing.
 *
 * Pressing Log Out… in the section asks, and says one session is working.
 * Cancel leaves the turn running. The red Log Out is never pressed: it would
 * log the test machine out.
 *
 * Gating: `describe.skipIf(!SHOULD_RUN)`. Needs a logged-in machine.
 *
 * @covers tugdeck/src/lib/logout-store.ts
 * @covers tugdeck/src/lib/configure-tug-request-store.ts
 * @covers tugdeck/src/lib/live-turns-store.ts
 * @covers tugdeck/src/components/chrome/configure-tug.tsx
 * @covers tugdeck/src/components/chrome/configure-tug-sections.ts
 * @covers tugapp/Sources/MenuBarBuilder.swift
 */

import { describe, expect, test } from "bun:test";

import { note } from "./_harness";
import {
  answer,
  folderSeed,
  NO_GIT,
  PANEL_GONE,
  panelReads,
  panelUp,
  part,
  press,
  present,
  repositoryFolder,
  withApp,
} from "./configure-tug-fixture";
import { overlayReady } from "./overlay-fixture";
import { launchStreaming, STREAMING_CARD } from "./quit-guard-fixture";
import { PROMPT_INPUT, promptPhase } from "./session-body-fixture";

const SHOULD_RUN = process.env.TUGAPP_APP_TEST === "1";
const TEST_TIMEOUT_MS = 180_000;

const TEST_NAME = "at1039-log-out-asks-in-setup";
/** Two minutes of turn, past the end of everything here. */
const STREAM_MESSAGES = 40;
const ALERT = '[data-slot="tug-alert"]';

describe.skipIf(!SHOULD_RUN)("AT1039: Log Out… is asked in Configure Tug, over a turn that runs on", () => {
  test(
    "the menu item, /logout and the action each open the AI group, and Cancel stops nothing",
    async () => {
      const app = await launchStreaming(TEST_NAME, STREAM_MESSAGES, [folderSeed(repositoryFolder())]);
      await withApp(TEST_NAME, app, async () => {
        const overlay = await overlayReady(app);
        const body = app.body(STREAMING_CARD);
        const stillRunning = async (when: string): Promise<void> => {
          expect(await body.evalJS<string | null>(promptPhase), `${when}: the turn runs on`).toBe("streaming");
        };
        await answer(overlay, "host_tools_result", NO_GIT);

        const callers: [string, () => Promise<void>][] = [
          [
            "Tug ▸ Log Out…",
            async () => {
              await app.performMenuItem("app.logout");
            },
          ],
          [
            "/logout",
            async () => {
              await body.nativeClickAtElement(PROMPT_INPUT);
              await body.waitForCondition<boolean>(
                `document.hasFocus() && document.activeElement === document.querySelector(${JSON.stringify(PROMPT_INPUT)})`,
                { timeoutMs: 8_000 },
              );
              await app.nativeType("/logout");
              await Bun.sleep(200);
              // The completion list is up; Escape puts it away.
              await app.nativeKey("Escape");
              await Bun.sleep(200);
              await app.nativeKey("Return", ["cmd"]);
            },
          ],
          [
            "the logout action",
            async () => {
              await app.evalJS<null>(`(window.__tug.dispatchControlAction("logout", {}), null)`);
            },
          ],
        ];
        for (const [name, ask] of callers) {
          await ask();
          await panelUp(overlay);
          const read = await panelReads(
            overlay,
            {
              open: ["ai"],
              sections: { claude: { state: "done", logout: null, footer: ["Log Out…"] } },
              needed: "Still needed: git.",
            },
            `${name} opens the panel on its AI group`,
            20_000,
          );
          note(`at1039 ${name}: ${JSON.stringify(read.open)}`);
          expect(await overlay.evalJS<boolean>(present(ALERT)), `${name}: no gate in front of it`).toBe(false);
          await stillRunning(name);

          await press(overlay, part("signin-secondary"));
          await panelReads(
            overlay,
            {
              sections: {
                claude: { logout: expect.stringContaining("1 session is working."), footer: ["Cancel", "Log Out"] },
              },
            },
            `${name}: the question counts the turn it would stop`,
          );
          await press(overlay, part("claude-logout-cancel"));
          await panelReads(overlay, { sections: { claude: { logout: null } } }, `${name}: Cancel takes it back`);
          await stillRunning(`${name}, cancelled`);

          await app.nativeKey("Escape");
          await overlay.waitForCondition<boolean>(PANEL_GONE, { timeoutMs: 8_000 });
        }
        await stillRunning("at the end");
      });
    },
    TEST_TIMEOUT_MS,
  );
});
