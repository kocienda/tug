/**
 * at1004-codex-api-key-row.test.ts — the API-key row of the optional OpenAI
 * Codex section, in Configure Tug and in Settings.
 *
 * What is pinned:
 *   1. With a ChatGPT sign-in and a key both stored, sessions are on the plan
 *      and the key row names its last four characters alone. Use API Key and
 *      Use ChatGPT Plan each move the choice, through tugcast and the
 *      credential file, and exactly one row offers to be used at a time.
 *   2. Remove takes the key away and moves nothing onto the plan: the
 *      sign-in row offers it.
 *   3. The field that takes a key's place is masked. Return in it adds, never
 *      pressing the wizard's own button, and text that is no key is refused
 *      with the field emptied. The text is too short to be a key, so tugcast
 *      refuses it without asking OpenAI, and the test needs no network.
 *   4. A set `OPENAI_API_KEY` is said to be unused.
 *   5. Settings draws the same row, and a press there reaches its own page.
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
const NOTE = `${KEY_ROW} [data-testid="codex-key-detail-note"]`;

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
        const atRest = await overlay.evalJS<{ key: string; note: string; page: string }>(
          `({ key: ${detail(KEY_ROW)}, note: document.querySelector(${JSON.stringify(NOTE)}).textContent, page: document.documentElement.outerHTML })`,
        );
        expect(atRest.key).toStartWith("Ends in wxyz · Not in use");
        expect(atRest.note).toBe("Tug doesn’t use the OPENAI_API_KEY in your environment.");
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
    "Settings: the same row, and a press there moves the choice",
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
        await settledOn(settings, "plan");
        await settings.evalJS<null>(
          `(document.querySelector(${JSON.stringify(USE_KEY)}).scrollIntoView({ block: "center" }), null)`,
        );
        await settings.nativeClickAtElement(USE_KEY);
        await settledOn(settings, "key");
        expect(await settings.evalJS<string>(detail(KEY_ROW))).toBe("Ends in wxyz · Billed per token");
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
