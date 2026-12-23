/**
 * at0867-logout-per-source.test.ts — Log Out acts on the source it can clear,
 * and a logout that leaves a login behind says so.
 *
 * Three fixture auth states, injected as `claude_auth_result` frames into both
 * pages after the real probe has landed:
 *   1. **The login is a Console profile.** The signed-in row says it is billed
 *      per token and offers Log Out…, which does not run `claude auth logout`
 *      (that would change nothing): it opens an alert naming the `ant` CLI's
 *      own logout command, offered to copy.
 *   2. **The login is an API key in Claude Code's settings.** The row offers
 *      Log Out… too, and its alert says where the key is set.
 *   3. **A logout left a profile in place.** A `claude_logout_result` that
 *      succeeded with `stillLoggedIn` raises an alert naming the profile and
 *      its step, rather than leaving the user in silence.
 *
 * No logout is ever run: the remaining-login report is driven by a fixture
 * result frame, the copy button is never pressed (it would write the test
 * machine's clipboard), and every alert is dismissed by a button whose label
 * is checked first ("Close" or "OK").
 *
 * Gating: `describe.skipIf(!SHOULD_RUN)`.
 *
 * @covers tugdeck/src/components/chrome/logout.tsx
 * @covers tugdeck/src/components/chrome/configure-tug.tsx
 * @covers tugdeck/src/components/chrome/configure-tug-copy.ts
 * @covers tugdeck/src/lib/auth-store.ts
 */

import { describe, expect, test } from "bun:test";
import { launchTugApp, note } from "./_harness";
import { overlayReady } from "./overlay-fixture";

const SHOULD_RUN = process.env.TUGAPP_APP_TEST === "1";
const TEST_TIMEOUT_MS = 120_000;

const SID = "at0867-logout-per-source";
const SETUP = '[data-slot="configure-tug"]';
const SIGNIN_ROW = `${SETUP} .configure-tug-step[data-step-key="signin"]`;
const SIGNIN_LABEL = `${SIGNIN_ROW} .tug-step-row-label`;
const SIGNIN_DETAIL = `${SIGNIN_ROW} .tug-step-row-detail`;
const SIGNIN_BUTTON = `${SIGNIN_ROW} [data-slot="tug-push-button"]`;
const SETUP_DONE = `${SETUP} .tug-alert-actions [data-slot="tug-push-button"]`;
const ALERT = '[data-slot="tug-alert"]';
const ALERT_TITLE = `${ALERT} .tug-alert-title`;
const ALERT_MESSAGE = `${ALERT} .tug-alert-message`;
const ALERT_BUTTON = `${ALERT} .tug-alert-actions [data-slot="tug-push-button"]`;

const PROFILE = {
  name: "default",
  configDir: "/Users/user/.config/anthropic",
  authType: "user_oauth",
  organizationId: "org-1",
  workspaceId: "ws-1",
};

const PROFILE_LOGIN = {
  email: null,
  authMethod: "oauth_token",
  loginSource: "console_profile",
  subscriptionStored: false,
  profile: PROFILE,
};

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

describe.skipIf(!SHOULD_RUN)("AT0867: Log Out acts per source and reports what remains", () => {
  test(
    "Log Out… names the ant command, says where a settings key is set, and names a remaining profile",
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

        // Each page keeps its own `authStore`: the wizard's row reads the
        // overlay's, and the Logout orchestrator reads the deck page's.
        const dispatchBoth = async (action: string, payload: Record<string, unknown>) => {
          const frame = `(window.tugdeck.lab.dispatch(${JSON.stringify(action)}, ${JSON.stringify(payload)}), null)`;
          await app.evalJS<null>(frame);
          await overlay.evalJS<null>(frame);
        };
        const inject = (payload: Record<string, unknown>) =>
          dispatchBoth("claude_auth_result", { loggedIn: true, reason: null, ...payload });

        // Press the row's Log Out…, read the alert it raises, and dismiss it by
        // the one button whose label says it changes nothing.
        const readLogOutAlert = async (dismissLabel: string) => {
          const button = (await overlay.evalJS<string>(text(SIGNIN_BUTTON))).trim();
          expect(button, "every login is offered Log Out…").toBe("Log Out…");
          await overlay.nativeClickAtElement(SIGNIN_BUTTON);
          await overlay.waitForCondition<boolean>(present(ALERT_MESSAGE), { timeoutMs: 8000 });
          const message = (await overlay.evalJS<string>(text(ALERT_MESSAGE))).trim();
          const first = (await overlay.evalJS<string>(text(ALERT_BUTTON))).trim();
          if (first !== dismissLabel) {
            throw new Error(`refusing to click ${JSON.stringify(first)} in the logout alert`);
          }
          await overlay.nativeClickAtElement(ALERT_BUTTON);
          await overlay.waitForCondition<boolean>(`!(${present(ALERT)})`, { timeoutMs: 8000 });
          return message;
        };

        // 1. A Console profile: billed per token, and Log Out… names the ant command.
        await inject(PROFILE_LOGIN);
        await overlay.waitForCondition<boolean>(
          `${text(SIGNIN_DETAIL)}.startsWith("Console profile “default”")`,
          { timeoutMs: 5000 },
        );
        const profileDetail = (await overlay.evalJS<string>(text(SIGNIN_DETAIL))).trim();
        expect(profileDetail).toBe("Console profile “default” · Billed per token, not your Claude plan");
        expect(await overlay.evalJS<string>(text(SIGNIN_LABEL))).toBe("Logged in to Claude");
        const profileAlert = await readLogOutAlert("Close");
        note(`at0867 profile row: ${profileDetail} — alert: ${profileAlert}`);
        expect(profileAlert, "a profile is not logged out by Tug; the alert names the step").toContain(
          "To log out of it, run ant auth logout in a terminal.",
        );

        // 2. An API key in Claude Code's settings: Log Out… says where it is set.
        await inject({
          email: null,
          authMethod: "api_key",
          apiKeySource: "ANTHROPIC_API_KEY",
          loginSource: "environment_key",
          subscriptionStored: false,
          profile: null,
        });
        await overlay.waitForCondition<boolean>(
          `${text(SIGNIN_DETAIL)}.startsWith("API key")`,
          { timeoutMs: 5000 },
        );
        const keyDetail = (await overlay.evalJS<string>(text(SIGNIN_DETAIL))).trim();
        expect(keyDetail).toBe("API key · Billed per token, not your Claude plan");
        const keyAlert = await readLogOutAlert("OK");
        note(`at0867 key row: ${keyDetail} — alert: ${keyAlert}`);
        expect(keyAlert).toContain(
          "remove ANTHROPIC_API_KEY from the env block of Claude Code's settings.json",
        );

        // 3. A logout that succeeded but left the profile in place. The state
        // the re-probe found lands first, then the result that names it.
        await inject(PROFILE_LOGIN);
        await dispatchBoth("claude_logout_result", { ok: true, error: null, stillLoggedIn: true });
        await overlay.waitForCondition<boolean>(present(ALERT_MESSAGE), { timeoutMs: 8000 });
        const title = (await overlay.evalJS<string>(text(ALERT_TITLE))).trim();
        const message = (await overlay.evalJS<string>(text(ALERT_MESSAGE))).trim();
        note(`at0867 remaining report: ${title} — ${message}`);
        expect(title).toBe("Still Logged In");
        expect(message).toContain(
          `Claude Code is still logged in through the ant CLI's "default" Console profile`,
        );
        expect(message).toContain("run ant auth logout in a terminal");
        const okLabel = (await overlay.evalJS<string>(text(ALERT_BUTTON))).trim();
        if (okLabel !== "OK") {
          throw new Error(`refusing to click ${JSON.stringify(okLabel)} in the report`);
        }
        await overlay.nativeClickAtElement(ALERT_BUTTON);
        await overlay.waitForCondition<boolean>(`!(${present(ALERT)})`, { timeoutMs: 8000 });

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
