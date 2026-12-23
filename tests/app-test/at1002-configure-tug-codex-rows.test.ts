/**
 * at1002-configure-tug-codex-rows.test.ts — Configure Tug's optional OpenAI
 * Codex section: the ChatGPT sign-in row and the Codex install row.
 *
 * What is pinned:
 *   1. With a fixture credential (a ChatGPT sign-in carrying the plan scope,
 *      written into this launch's own credential file before the app starts),
 *      the real `openai_check` round trip settles the sign-in row signed in:
 *      "Logged in to ChatGPT", the account's email, and Log Out… — no
 *      Continue with ChatGPT. Log Out… asks first, as Claude's does, and the
 *      test presses Cancel. The rows stand after Claude's and before the
 *      project directory.
 *   2. With no credential file the same round trip offers the sign-in, and
 *      its button reads exactly "Continue with ChatGPT", case included
 *      ([B23]).
 *   3. With no `codex` found, the install row shows the one command tugcast
 *      chose, with Copy and Recheck beside it — never an Install button,
 *      because Tug does not install Codex ([B14]) — and the two account rows
 *      are dimmed and offer nothing. Copy says when it has copied. tugcast
 *      looks for `codex` past `PATH`, so a harness `PATH` cannot hide one this
 *      machine has; the `codex_version_result` a machine without one gets is
 *      given in the overlay page in the real probe's place.
 *   4. The optional rows never take Return's home: their buttons carry no
 *      persistent default ring.
 *
 * Reached through Tug ▸ Configure Tug… (`dispatchControlAction("configure-tug")`),
 * as `at0440` is, because the blocking wizard is suppressed under the harness.
 * The wizard is drawn in the overlay page (`overlay-fixture.ts`).
 *
 * Gating: `describe.skipIf(!SHOULD_RUN)`.
 *
 * @covers tugdeck/src/components/chrome/configure-tug.tsx
 * @covers tugdeck/src/components/chrome/codex-setup-rows.tsx
 * @covers tugdeck/src/components/chrome/setup-command.tsx
 * @covers tugdeck/src/components/chrome/setup-command.css
 * @covers tugdeck/src/components/chrome/configure-tug-copy.ts
 * @covers tugdeck/src/lib/openai-auth-store.ts
 * @covers tugrust/crates/tugcast/src/feeds/openai_auth.rs
 */

import { describe, expect, test } from "bun:test";
import { launchTugApp, note, type App, type BodyApp } from "./_harness";
import { overlayPage, overlayReady } from "./overlay-fixture";

const SHOULD_RUN = process.env.TUGAPP_APP_TEST === "1";
const TEST_TIMEOUT_MS = 120_000;

const SID = "at1002-configure-tug-codex-rows";
const SETUP = '[data-slot="configure-tug"]';
const SIGNIN_ROW = `${SETUP} .configure-tug-step[data-step-key="codex-signin"]`;
const SIGNIN_LABEL = `${SIGNIN_ROW} .tug-step-row-label`;
const SIGNIN_DETAIL = `${SIGNIN_ROW} .tug-step-row-detail`;
const SIGNIN_CTA = `${SIGNIN_ROW} [data-testid="codex-signin-cta"]`;
const SIGNIN_SECONDARY = `${SIGNIN_ROW} [data-testid="codex-signin-secondary"]`;
const INSTALL_ROW = `${SETUP} .configure-tug-step[data-step-key="codex-install"]`;
const INSTALL_LABEL = `${INSTALL_ROW} .tug-step-row-label`;
const INSTALL_CTA = `${INSTALL_ROW} [data-testid="codex-install-cta"]`;
const INSTALL_COMMAND = `${INSTALL_ROW} [data-testid="codex-install-command"]`;
const INSTALL_COPY = `${INSTALL_ROW} [data-slot="setup-command-copy"]`;
const INSTALL_RECHECK = `${INSTALL_ROW} [data-testid="codex-install-recheck"]`;
const KEY_ROW = `${SETUP} .configure-tug-step[data-step-key="codex-key"]`;
const ALERT = '[data-slot="tug-alert"]';
const ALERT_CANCEL = `${ALERT} .tug-alert-actions [data-slot="tug-push-button"]`;

const INSTALLER = "curl -fsSL https://chatgpt.com/codex/install.sh | sh";

/** A ChatGPT sign-in with the plan scope, as tugopenai's file store keeps it. */
const SIGNED_IN = {
  registration: null,
  credential: {
    issuer: "https://auth.openai.com",
    subject: "at1002-subject",
    email: "at1002@example.com",
    client_id: "oaiapp_at1002",
    host_id: "at1002-host",
    id_token: "at1002-id-token",
    access_token: "at1002-access-token",
    refresh_token: "at1002-refresh-token",
    token_type: "Bearer",
    expires_in: 3600,
    scopes: ["openid", "chatgpt.tokens.use.direct"],
    saved_at: Math.floor(Date.now() / 1000),
  },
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

/** Open Configure Tug on demand and wait for the sign-in row to settle. */
async function openWizard(app: App, suffix: string) {
  const overlay = overlayPage(app);
  await app.seedDeckState({ state: deckShape(), focusCardId: "A" });
  await app.waitForCondition<boolean>(
    `(typeof window.__tug !== "undefined") && window.__tug.assertHostRootRegistered("A")`,
  );
  await app.bindSession("A", { tugSessionId: `${SID}-${suffix}` });
  await overlayReady(app);
  await app.evalJS<null>(`(window.__tug.dispatchControlAction("configure-tug", {}), null)`);
  await overlay.waitForCondition<boolean>(present(SIGNIN_ROW), { timeoutMs: 8000 });
  // The account rows are dimmed without a codex, so this machine has one; the
  // sign-in row then settles when the real `openai_auth_result` lands.
  await codexIs(overlay, "0.179.0", null);
  await overlay.waitForCondition<boolean>(
    `["active", "done"].indexOf(document.querySelector(${JSON.stringify(SIGNIN_ROW)}).getAttribute("data-state")) !== -1`,
    { timeoutMs: 15_000 },
  );
  return overlay;
}

/** Answer the version check as a machine with this `codex` would, in the real probe's place. */
async function codexIs(overlay: BodyApp, installed: string | null, command: string | null): Promise<void> {
  const payload = { installed, floor: "0.166.0", latest: "0.179.0", path: null, command };
  await overlay.evalJS<null>(
    `(window.tugdeck.lab.answer("codex_version_result", ${JSON.stringify(payload)}), null)`,
  );
}

describe.skipIf(!SHOULD_RUN)("AT1002: Configure Tug's Codex rows", () => {
  test(
    "a stored ChatGPT sign-in reads signed in",
    async () => {
      const app = await launchTugApp({ testName: `${SID}-signed-in`, openaiCredential: SIGNED_IN });
      try {
        const overlay = await openWizard(app, "signed-in");
        const label = await overlay.evalJS<string>(text(SIGNIN_LABEL));
        const detail = await overlay.evalJS<string>(text(SIGNIN_DETAIL));
        const secondary = await overlay.evalJS<string>(text(SIGNIN_SECONDARY));
        const offersSignIn = await overlay.evalJS<boolean>(present(SIGNIN_CTA));
        note(`at1002 signed-in row: ${JSON.stringify({ label, detail, secondary })}`);
        expect(label).toBe("Logged in to ChatGPT");
        expect(detail).toBe("at1002@example.com");
        expect(secondary.trim()).toBe("Log Out…");
        expect(offersSignIn, "a signed-in row offers no sign-in").toBe(false);

        const order = await overlay.evalJS<string[]>(
          `Array.from(document.querySelectorAll(${JSON.stringify(`${SETUP} .configure-tug-step`)})).map(function (row) { return row.getAttribute("data-step-key"); })`,
        );
        note(`at1002 row order: ${order.join(", ")}`);
        const account = order.indexOf("signin");
        expect(order.slice(account, account + 5), "the engines, then where to work").toEqual([
          "signin", "codex-install", "codex-signin", "codex-key", "project-dir",
        ]);

        await overlay.nativeClickAtElement(SIGNIN_SECONDARY);
        await overlay.waitForCondition<boolean>(present(ALERT), { timeoutMs: 5000 });
        expect((await overlay.evalJS<string>(text(`${ALERT} .tug-alert-title`))).trim()).toBe("Log Out of ChatGPT?");
        const asked = await overlay.evalJS<string>(text(`${ALERT} .tug-alert-message`));
        note(`at1002 logout confirm: ${asked}`);
        expect(asked).toContain("You're logged in as at1002@example.com.");
        expect((await overlay.evalJS<string>(text(ALERT_CANCEL))).trim()).toBe("Cancel");
        await overlay.nativeClickAtElement(ALERT_CANCEL);
        await overlay.waitForCondition<boolean>(`!(${present(ALERT)})`, { timeoutMs: 5000 });
        expect(await overlay.evalJS<string>(text(SIGNIN_LABEL)), "Cancel changes nothing").toBe("Logged in to ChatGPT");
      } catch (err) {
        process.stderr.write(`\n[${SID}-signed-in] log tail:\n${app.tailLog(200)}\n`);
        throw err;
      } finally {
        await app.close();
      }
    },
    TEST_TIMEOUT_MS,
  );

  test(
    "no sign-in offers Continue with ChatGPT; no codex shows the one command and dims the accounts",
    async () => {
      const app = await launchTugApp({ testName: `${SID}-signed-out` });
      try {
        const overlay = await openWizard(app, "signed-out");
        const label = await overlay.evalJS<string>(text(SIGNIN_LABEL));
        const cta = await overlay.evalJS<string>(text(SIGNIN_CTA));
        const ringed = await overlay.evalJS<boolean>(
          `document.querySelector(${JSON.stringify(SIGNIN_CTA)}).hasAttribute("data-default-ring")`,
        );
        note(`at1002 signed-out row: ${JSON.stringify({ label, cta, ringed })}`);
        expect(label).toBe("Log in to ChatGPT");
        expect(cta.trim(), "the button is exactly OpenAI's").toBe("Continue with ChatGPT");
        expect(ringed, "an optional row is never Return's home").toBe(false);

        const drawnCase = await overlay.evalJS<string>(
          `getComputedStyle(document.querySelector(${JSON.stringify(SIGNIN_CTA)})).textTransform`,
        );
        expect(drawnCase, "OpenAI's case is kept").toBe("none");

        await codexIs(overlay, null, INSTALLER);
        await overlay.waitForCondition<boolean>(
          `${text(INSTALL_LABEL)} === "Install OpenAI Codex"`,
          { timeoutMs: 5000 },
        );
        const commands = await overlay.evalJS<string[]>(
          `Array.from(document.querySelectorAll(${JSON.stringify(INSTALL_COMMAND)})).map(function (n) { return n.textContent; })`,
        );
        const recheck = await overlay.evalJS<string>(text(INSTALL_RECHECK));
        const accounts = await overlay.evalJS<{ state: string; buttons: number }[]>(
          `[${JSON.stringify(SIGNIN_ROW)}, ${JSON.stringify(KEY_ROW)}].map(function (selector) {
            var row = document.querySelector(selector);
            return { state: row.getAttribute("data-state"), buttons: row.querySelectorAll("button, input").length };
          })`,
        );
        note(`at1002 install row: ${JSON.stringify({ commands, recheck, accounts })}`);
        expect(commands, "one command, never a choice of several").toEqual([INSTALLER]);
        expect(recheck.trim(), "Tug offers a recheck").toBe("Recheck");
        expect(await overlay.evalJS<boolean>(present(INSTALL_CTA)), "never an install").toBe(false);
        expect(accounts).toEqual([
          { state: "pending", buttons: 0 },
          { state: "pending", buttons: 0 },
        ]);

        await overlay.nativeClickAtElement(INSTALL_COPY);
        await overlay.waitForCondition<boolean>(
          `document.querySelector(${JSON.stringify(INSTALL_COPY)}).getAttribute("data-tug-confirming") === "true"`,
          { timeoutMs: 5000 },
        );
      } catch (err) {
        process.stderr.write(`\n[${SID}-signed-out] log tail:\n${app.tailLog(200)}\n`);
        throw err;
      } finally {
        await app.close();
      }
    },
    TEST_TIMEOUT_MS,
  );
});
