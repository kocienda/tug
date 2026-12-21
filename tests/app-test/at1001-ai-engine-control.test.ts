/**
 * at1001-ai-engine-control.test.ts — the Session card names its AI engine in
 * a choice it can be changed from, and Settings chooses the engine new
 * sessions run on ([AT1001]).
 *
 * ## Why this exists
 *
 * A session runs on Claude Code or OpenAI Codex. The Z4B strip's engine
 * control shows which, and offers OpenAI Codex only when `codex` is installed
 * at or above its floor and the user is signed in with ChatGPT; otherwise the
 * item is disabled and the control says what is missing. Two properties have
 * to hold in the real app:
 *
 *   1. **A fresh card is on Claude Code, and Codex says why it cannot be
 *      chosen.** The harness gives each launch a credential file of its own
 *      and an empty one is no sign-in, so whatever `codex` is on this machine,
 *      Codex is disabled with "Sign in with ChatGPT", "Install Codex" or the
 *      version it is older than.
 *   2. **Settings has the Default Engine row**, beside the AI Model editor.
 *
 * Gating: `describe.skipIf(!SHOULD_RUN)`.
 *
 * @covers tugdeck/src/components/tugways/chrome/session-engine-control.tsx
 * @covers tugdeck/src/components/tugways/cards/settings-session-card-body.tsx
 * @covers tugdeck/src/lib/openai-auth-store.ts
 */

import { describe, expect, test } from "bun:test";
import { launchTugApp } from "./_harness";
import { kindBody } from "./_harness/card-reach";
import { sessionCardShape } from "./_harness/shapes";

const SHOULD_RUN = process.env.TUGAPP_APP_TEST === "1";
const TEST_TIMEOUT_MS = 120_000;

const CARD = '[data-card-id="A"]';
const CONTROL = `${CARD} [data-slot="session-engine-control"]`;
const SEGMENT = (engine: string): string => `${CONTROL} [data-segment-value="${engine}"]`;

const SETTINGS = '[data-testid="settings-session-card"]';
const DEFAULT_ENGINE = `${SETTINGS} [data-testid="settings-default-engine"]`;

/** What the control knows of Codex: its reason, or null once it is offered. */
const CODEX_REASON = `(function(){
  var el = document.querySelector(${JSON.stringify(CONTROL)});
  return el ? el.getAttribute("data-codex-unavailable") : null;
})()`;

describe.skipIf(!SHOULD_RUN)("AT1001: the AI Engine control and the Default Engine row", () => {
  test(
    "a fresh card is on Claude Code with Codex disabled for a reason, and Settings names the default engine",
    async () => {
      const app = await launchTugApp({ testName: "at1001-ai-engine-control" });
      try {
        await app.seedDeckState({ state: sessionCardShape({ width: 820, height: 560 }), focusCardId: "A" });
        await app.waitForCondition<boolean>(
          `(typeof window.__tug !== "undefined") && window.__tug.assertHostRootRegistered("A")`,
        );
        await app.bindSession("A");
        await app.awaitEngineReady("A");

        const body = app.body("A");
        await body.waitForCondition<boolean>(
          `document.querySelector(${JSON.stringify(SEGMENT("claude"))}) !== null`,
          { timeoutMs: 8000 },
        );
        expect(
          await body.evalJS<string | null>(
            `document.querySelector(${JSON.stringify(SEGMENT("claude"))}).getAttribute("data-state")`,
          ),
        ).toBe("on");

        // The Codex answers arrive after connect; wait for the probe to settle
        // past "Checking for Codex…".
        await body.waitForCondition<boolean>(
          `(function(){ var r = ${CODEX_REASON}; return r !== null && r.indexOf("Checking") !== 0; })()`,
          { timeoutMs: 15000 },
        );
        const reason = await body.evalJS<string | null>(CODEX_REASON);
        expect(
          reason === "Sign in with ChatGPT" ||
            reason === "Install Codex" ||
            (reason !== null && /^Codex \S+ is older than \S+$/.test(reason)),
        ).toBe(true);
        expect(
          await body.evalJS<boolean>(
            `document.querySelector(${JSON.stringify(SEGMENT("codex"))}).disabled === true`,
          ),
        ).toBe(true);

        // Settings, on its Session Card tab, carries the Default Engine row.
        await app.evalJS(`window.__tug.dispatchControlAction("show-card", { component: "settings" })`);
        const settings = kindBody(app, "settings");
        await settings.waitForCondition<boolean>(
          `document.querySelector('[data-testid="settings-card"]') !== null`,
          { timeoutMs: 8000 },
        );
        await settings.click('[data-testid="tug-tab-view-list"] [data-tab-value="sessionCard"]');
        await settings.waitForCondition<boolean>(
          `document.querySelector(${JSON.stringify(DEFAULT_ENGINE)}) !== null`,
          { timeoutMs: 8000 },
        );
        expect(
          await settings.evalJS<string | null>(
            `(function(){
              var el = document.querySelector(${JSON.stringify(`${DEFAULT_ENGINE} [data-segment-value="claude"]`)});
              return el ? el.getAttribute("data-state") : null;
            })()`,
          ),
        ).toBe("on");
      } finally {
        await app.close();
      }
    },
    TEST_TIMEOUT_MS,
  );
});
