/**
 * at1004-codex-account-choice.test.ts — Configure Tug asks for an OpenAI
 * account and never for an API key, and the way there from Settings.
 *
 * What is pinned:
 *   1. With a ChatGPT login and a key both stored and the key in use, the
 *      panel has no line or field for a key, and the key itself reaches no
 *      page. The account line says it is not in use and offers Use, which moves
 *      Codex to the plan through tugcast and the credential file.
 *   2. Settings draws none of the sections. Its Default Engine row has a
 *      Configure button, which opens the panel they are in, on its AI group.
 *
 * The key is made up, and lives in this launch's own credential file
 * (`TUG_OPENAI_CREDENTIAL_FILE`).
 *
 * Gating: `describe.skipIf(!SHOULD_RUN)`.
 *
 * @covers tugdeck/src/components/chrome/configure-tug-codex.tsx
 * @covers tugdeck/src/components/chrome/configure-tug-copy.ts
 * @covers tugdeck/src/lib/configure-tug-request-store.ts
 * @covers tugdeck/src/lib/openai-auth-store.ts
 * @covers tugdeck/src/components/tugways/cards/settings-session-card-body.tsx
 * @covers tugrust/crates/tugcast/src/feeds/openai_auth.rs
 * @covers tugrust/crates/tugopenai/src/account.rs
 */

import { describe, expect, test } from "bun:test";
import { launchTugApp, note } from "./_harness";
import { kindBody, waitForBodyPainted } from "./_harness/card-reach";
import { codexIs, inPanel, panelReads, panelUp, part, press, SETUP } from "./configure-tug-fixture";
import { overlayReady } from "./overlay-fixture";

const SHOULD_RUN = process.env.TUGAPP_APP_TEST === "1";
const TEST_TIMEOUT_MS = 60_000;

const SID = "at1004-codex-account-choice";
const CONFIGURE = '[data-testid="settings-configure-engine"]';

const FAKE_KEY = "sk-at1004-made-up-key-0000wxyz";

/** A ChatGPT sign-in with the plan scope beside a made-up key, the key in use. */
const BOTH_ACCOUNTS = {
  registration: null,
  credential: {
    issuer: "https://auth.openai.com",
    subject: "at1004-subject",
    email: "at1004@example.com",
    client_id: "oaiapp_at1004",
    host_id: "at1004-host",
    id_token: "at1004-id-token",
    access_token: "at1004-access-token",
    refresh_token: "at1004-refresh-token",
    token_type: "Bearer",
    expires_in: 3600,
    scopes: ["openid", "chatgpt.tokens.use.direct"],
    saved_at: Math.floor(Date.now() / 1000),
  },
  api_key: FAKE_KEY,
  choice: "key",
};

function present(selector: string): string {
  return `document.querySelector(${JSON.stringify(selector)}) !== null`;
}

describe.skipIf(!SHOULD_RUN)("AT1004: the OpenAI account Codex runs on", () => {
  test(
    "Configure Tug: no place for a key, and Use moves Codex from a stored key to the plan",
    async () => {
      await inPanel(`${SID}-panel`, { launch: { openaiCredential: BOTH_ACCOUNTS } }, async (_app, overlay) => {
        await codexIs(overlay, "0.179.0");
        const account = (detail: string, buttons: string[]) => ({
          sections: { codex: { state: "done", facts: { "codex-account": { detail, buttons } } } },
        });
        const read = await panelReads(
          overlay,
          account("at1004@example.com · Not in use", ["Use"]),
          "Codex runs on the key, and the plan is on offer",
          15_000,
        );
        expect(read.sections.codex!.lines, "no line for a key").toEqual(["codex-version", "codex-account"]);
        const atRest = await overlay.evalJS<{ fields: number; page: string }>(
          `({ fields: document.querySelectorAll(${JSON.stringify(`${SETUP} input`)}).length, page: document.documentElement.outerHTML })`,
        );
        expect(atRest.fields, "no field for a key").toBe(0);
        expect(atRest.page.includes(FAKE_KEY), "the key itself reaches no page").toBe(false);

        await press(overlay, part("codex-signin-cta"));
        await panelReads(overlay, account("at1004@example.com", []), "Use moves Codex to the plan");
      });
    },
    TEST_TIMEOUT_MS,
  );

  test(
    "Settings: no Codex section, and Configure opens the panel it is in",
    async () => {
      const app = await launchTugApp({ testName: `${SID}-settings`, openaiCredential: BOTH_ACCOUNTS });
      try {
        await app.evalJS(`window.__tug.dispatchControlAction("show-card", { component: "settings" })`);
        const settings = kindBody(app, "settings");
        const section = '[data-testid="tug-tab-view-list"] [data-tab-value="sessionCard"]';
        await settings.waitForCondition<boolean>(present(section), { timeoutMs: 15_000 });
        // A mounted body may not be placed yet, and a native click then misses it.
        await waitForBodyPainted(app, "settings");
        await settings.nativeClickAtElement(section);
        await settings.waitForCondition<boolean>(present(CONFIGURE), { timeoutMs: 8000 });
        expect(
          await settings.evalJS<number>(`document.querySelectorAll("[data-section]").length`),
          "Codex is set up in the panel alone",
        ).toBe(0);
        await settings.evalJS<null>(
          `(document.querySelector(${JSON.stringify(CONFIGURE)}).scrollIntoView({ block: "center" }), null)`,
        );
        const beside = await settings.evalJS<{ badge: number; button: number; right: number; window: number }>(
          `(function () {
            var mid = function (el) { var r = el.getBoundingClientRect(); return Math.round(r.top + r.height / 2); };
            var button = document.querySelector(${JSON.stringify(CONFIGURE)});
            var badge = document.querySelector('[data-testid="settings-default-engine"] [data-slot="tug-segmented-badge"]');
            return { badge: mid(badge), button: mid(button), right: Math.round(button.getBoundingClientRect().right), window: window.innerWidth };
          })()`,
        );
        note(`at1004 settings row: ${JSON.stringify(beside)}`);
        expect(Math.abs(beside.badge - beside.button), "Configure stands beside the engines").toBeLessThanOrEqual(2);
        expect(beside.right, "Configure is in the card").toBeLessThan(beside.window);
        const overlay = await overlayReady(app);
        await settings.nativeClickAtElement(CONFIGURE);
        await panelUp(overlay);
        const read = await panelReads(overlay, { open: ["ai"] }, "the panel is on its AI group");
        expect(read.shown).toEqual(["claude", "codex"]);
      } catch (err) {
        process.stderr.write(`\n[${SID}-settings] log tail:\n${app.tailLog(200)}\n`);
        throw err;
      } finally {
        await app.close();
      }
    },
    TEST_TIMEOUT_MS,
  );
});
