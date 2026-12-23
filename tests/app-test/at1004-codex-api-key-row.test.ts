/**
 * at1004-codex-api-key-row.test.ts — the API-key row of Configure Tug's
 * optional OpenAI Codex rows, and the way there from Settings.
 *
 * What is pinned:
 *   1. With a ChatGPT sign-in and a key both stored, sessions are on the plan
 *      and the key row names its last four characters alone. Each row's Use
 *      moves the choice, through tugcast and the credential file, and exactly
 *      one row offers to be used at a time.
 *   2. Remove takes the key away and moves nothing onto the plan: the
 *      sign-in row offers it.
 *   3. The field that takes a key's place is masked. Return in it adds, never
 *      pressing the wizard's own button, and text that is no key is refused
 *      with the field emptied. The text is too short to be a key, so tugcast
 *      refuses it without asking OpenAI, and the test needs no network.
 *   4. A set `OPENAI_API_KEY` is said to be unused.
 *   5. Settings draws none of the rows. Its Default Engine row has a
 *      Configure button, which opens the wizard they are in.
 *
 * The key is made up, and lives in this launch's own credential file
 * (`TUG_OPENAI_CREDENTIAL_FILE`).
 *
 * Gating: `describe.skipIf(!SHOULD_RUN)`.
 *
 * @covers tugdeck/src/components/chrome/codex-setup-rows.tsx
 * @covers tugdeck/src/components/chrome/codex-setup-rows.css
 * @covers tugdeck/src/components/chrome/configure-tug-copy.ts
 * @covers tugdeck/src/lib/openai-auth-store.ts
 * @covers tugdeck/src/components/tugways/cards/settings-session-card-body.tsx
 * @covers tugrust/crates/tugcast/src/feeds/openai_auth.rs
 * @covers tugrust/crates/tugopenai/src/account.rs
 */

import { describe, expect, test } from "bun:test";
import { launchTugApp, note, type BodyApp } from "./_harness";
import { kindBody, waitForBodyPainted } from "./_harness/card-reach";
import { overlayReady } from "./overlay-fixture";

const SHOULD_RUN = process.env.TUGAPP_APP_TEST === "1";
const TEST_TIMEOUT_MS = 60_000;

const SID = "at1004-codex-api-key-row";
const PLAN_ROW = '[data-step-key="codex-signin"]';
const KEY_ROW = '[data-step-key="codex-key"]';
const USE_PLAN = `${PLAN_ROW} [data-testid="codex-signin-cta"]`;
const USE_KEY = `${KEY_ROW} [data-testid="codex-key-cta"]`;
const REMOVE = `${KEY_ROW} [data-testid="codex-key-secondary"]`;
const FIELD = `${KEY_ROW} [data-testid="codex-key-field"]`;
const CONFIGURE = '[data-testid="settings-configure-engine"]';
const NOTE = `${KEY_ROW} [data-testid="codex-key-note"]`;

const FAKE_KEY = "sk-at1004-made-up-key-0000wxyz";

/** A ChatGPT sign-in with the plan scope beside a made-up key, the plan in use. */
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
};

function present(selector: string): string {
  return `document.querySelector(${JSON.stringify(selector)}) !== null`;
}

function detail(row: string): string {
  return `(function () {
    var node = document.querySelector(${JSON.stringify(`${row} .tug-step-row-detail`)});
    return node === null ? "" : node.textContent;
  })()`;
}

/** Wait until exactly one row offers to be used: the one that is not. */
async function settledOn(page: BodyApp, account: "plan" | "key"): Promise<void> {
  const [offered, inUse] = account === "plan" ? [USE_KEY, USE_PLAN] : [USE_PLAN, USE_KEY];
  await page.waitForCondition<boolean>(`${present(offered)} && !(${present(inUse)})`, { timeoutMs: 8000 });
}

describe.skipIf(!SHOULD_RUN)("AT1004: the Codex API-key row", () => {
  test(
    "Configure Tug: choose the key, the plan, remove the key, and refuse what is no key",
    async () => {
      const app = await launchTugApp({
        testName: `${SID}-wizard`,
        openaiCredential: BOTH_ACCOUNTS,
        env: { OPENAI_API_KEY: "at1004-set-for-other-work" },
      });
      try {
        const overlay = await overlayReady(app);
        await app.evalJS<null>(`(window.__tug.dispatchControlAction("configure-tug", {}), null)`);
        await settledOn(overlay, "plan");
        // A machine with no codex dims the row the field is in, so this one
        // has it, whatever the real probe says.
        await overlay.evalJS<null>(
          `(window.tugdeck.lab.answer("codex_version_result", { installed: "0.179.0", floor: "0.166.0", latest: "0.179.0", path: null, command: null }), null)`,
        );
        const atRest = await overlay.evalJS<{ key: string; note: string; page: string }>(
          `({ key: ${detail(KEY_ROW)}, note: document.querySelector(${JSON.stringify(NOTE)}).textContent, page: document.documentElement.outerHTML })`,
        );
        expect(atRest.key).toStartWith("Ends in wxyz · Not in use");
        expect(atRest.note).toBe("Your shell’s OPENAI_API_KEY isn’t used.");
        expect(atRest.page.includes(FAKE_KEY), "the key itself reaches no page").toBe(false);

        await overlay.nativeClickAtElement(USE_KEY);
        await settledOn(overlay, "key");
        expect(await overlay.evalJS<string>(detail(KEY_ROW))).toStartWith("Ends in wxyz · Billed per token");
        expect(await overlay.evalJS<string>(detail(PLAN_ROW))).toBe("at1004@example.com · Not in use");

        await overlay.nativeClickAtElement(USE_PLAN);
        await settledOn(overlay, "plan");

        // Removing the key in use leaves nothing in use, and the plan offered.
        await overlay.nativeClickAtElement(USE_KEY);
        await settledOn(overlay, "key");
        await overlay.nativeClickAtElement(REMOVE);
        await overlay.waitForCondition<boolean>(present(FIELD), { timeoutMs: 8000 });
        expect(await overlay.evalJS<boolean>(present(USE_PLAN)), "the plan is offered, not taken").toBe(true);

        const fit = await overlay.evalJS<Record<string, unknown>>(
          `(function () {
            var panel = document.querySelector('[data-slot="configure-tug"]').getBoundingClientRect();
            var heights = Array.from(document.querySelectorAll(".configure-tug-step")).map(function (row) {
              return row.getAttribute("data-step-key") + " " + Math.round(row.getBoundingClientRect().height);
            });
            return { top: Math.round(panel.top), bottom: Math.round(panel.bottom), window: window.innerHeight, heights: heights };
          })()`,
        );
        note(`at1004 wizard: ${JSON.stringify(fit)}`);

        await overlay.nativeClickAtElement(FIELD);
        await overlay.nativeType("no-key");
        // The keys are posted, not yet all heard, when `nativeType` returns.
        await overlay.waitForCondition<boolean>(
          `document.querySelector(${JSON.stringify(FIELD)}).value.length >= ${"no-key".length}`,
          { timeoutMs: 8000 },
        );
        const typed = await overlay.evalJS<{ type: string; value: string }>(
          `(function () { var f = document.querySelector(${JSON.stringify(FIELD)}); return { type: f.type, value: f.value }; })()`,
        );
        expect(typed).toEqual({ type: "password", value: "no-key" });
        await app.nativeKey("Return");
        await overlay.waitForCondition<boolean>(
          `${detail(KEY_ROW)}.indexOf("That isn’t an OpenAI API key.") === 0`,
          { timeoutMs: 8000 },
        );
        expect(
          await overlay.evalJS<string>(`document.querySelector(${JSON.stringify(FIELD)}).value`),
          "the field is emptied as the key goes",
        ).toBe("");
        expect(await overlay.evalJS<boolean>(present(PLAN_ROW)), "Return left the wizard open").toBe(true);
      } catch (err) {
        process.stderr.write(`\n[${SID}-wizard] log tail:\n${app.tailLog(200)}\n`);
        throw err;
      } finally {
        await app.close();
      }
    },
    TEST_TIMEOUT_MS,
  );

  test(
    "Settings: no Codex rows, and Configure opens the wizard they are in",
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
          await settings.evalJS<number>(`document.querySelectorAll('[data-slot="tug-step-row"]').length`),
          "Codex is set up in the wizard alone",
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
        await settledOn(overlay, "plan");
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
