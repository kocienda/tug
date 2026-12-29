/**
 * at1002-configure-tug-codex-rows.test.ts — Configure Tug's optional OpenAI
 * Codex section: the ChatGPT account, Codex's version, and using it or not.
 *
 * What is pinned:
 *   1. With a fixture credential (a ChatGPT login carrying the plan scope,
 *      written into this launch's own credential file before the app starts),
 *      the real `openai_check` round trip settles the section in use, with the
 *      account's email and no Continue with ChatGPT. It stands after Claude
 *      Code's. Log Out… asks in the section, and Stop Using Codex is out of the
 *      way while it does; the test presses Cancel.
 *   2. Stop Using Codex leaves the section saying what Tug found, with one
 *      button that puts it back.
 *   3. With no credential Codex is not in use. Set Up Codex shows its lines, and
 *      the account's button reads exactly "Continue with ChatGPT", case
 *      included ([B23]). It is never Return's home.
 *   4. With no `codex` found, the version line shows the one command tugcast
 *      chose, with Copy and Recheck beside it, and never an Install button,
 *      because Tug does not install Codex ([B14]). There is then no account to
 *      ask about. Copy says when it has copied. tugcast looks for `codex` past
 *      `PATH`, so a harness `PATH` cannot hide one this machine has; the answer
 *      a machine without one gets is given in the real probe's place.
 *
 * Gating: `describe.skipIf(!SHOULD_RUN)`. Needs a logged-in machine.
 *
 * @covers tugdeck/src/components/chrome/configure-tug.tsx
 * @covers tugdeck/src/components/chrome/configure-tug-codex.tsx
 * @covers tugdeck/src/components/chrome/configure-tug-fact.tsx
 * @covers tugdeck/src/components/chrome/setup-command.tsx
 * @covers tugdeck/src/components/chrome/setup-command.css
 * @covers tugdeck/src/components/chrome/configure-tug-copy.ts
 * @covers tugdeck/src/lib/tool-use.ts
 * @covers tugdeck/src/lib/openai-auth-store.ts
 * @covers tugrust/crates/tugcast/src/feeds/openai_auth.rs
 */

import { describe, expect, test } from "bun:test";

import { note } from "./_harness";
import { codexIs, inPanel, panelReads, part, present, press, section } from "./configure-tug-fixture";

const SHOULD_RUN = process.env.TUGAPP_APP_TEST === "1";
const TEST_TIMEOUT_MS = 120_000;

const COPY = `${section("codex")} [data-slot="setup-command-copy"]`;
const INSTALLER = "curl -fsSL https://chatgpt.com/codex/install.sh | sh";

/** A ChatGPT login with the plan scope, as tugopenai's file store keeps it. */
const LOGGED_IN = {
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

describe.skipIf(!SHOULD_RUN)("AT1002: Configure Tug's Codex section", () => {
  test(
    "a stored ChatGPT login is in use, can be stopped, and asks before it logs out",
    async () => {
      await inPanel("at1002-logged-in", { launch: { openaiCredential: LOGGED_IN } }, async (_app, overlay) => {
        await codexIs(overlay, "0.179.0");
        const inUse = {
          badges: { codex: "Codex in use" },
          sections: {
            codex: {
              state: "done",
              logout: null,
              facts: {
                "codex-version": { detail: "0.179.0", command: null, buttons: [] },
                "codex-account": { detail: "at1002@example.com", buttons: [] },
              },
              footer: ["Stop Using Codex", "Log Out…"],
            },
          },
        };
        const read = await panelReads(overlay, inUse, "the stored login settles the section", 15_000);
        note(`at1002 logged in: ${JSON.stringify(read.sections.codex)}`);
        expect(read.shown, "the engine Tug needs, then the one it doesn't").toEqual(["claude", "codex"]);
        expect(
          await overlay.evalJS<boolean>(present(`${part("codex-signin-secondary")}.tug-button-outlined-danger`)),
          "Log Out… is red",
        ).toBe(true);

        // ---- Log Out… asks ----
        await press(overlay, part("codex-signin-secondary"));
        const asked = await panelReads(
          overlay,
          {
            sections: {
              codex: { logout: expect.stringMatching(/^Log out of ChatGPT\? /), footer: ["Cancel", "Log Out"] },
            },
            rings: ["codex-logout-cancel"],
          },
          "Log Out… asks in the section",
        );
        note(`at1002 question: ${asked.sections.codex!.logout}`);
        expect(asked.sections.codex!.logout).toContain("You're logged in as at1002@example.com.");
        await press(overlay, part("codex-logout-cancel"));
        await panelReads(overlay, inUse, "Cancel changes nothing");

        // ---- Stop using it, and use it again ----
        await press(overlay, part("codex-stop"));
        await panelReads(
          overlay,
          {
            badges: { codex: "Codex optional" },
            sections: {
              codex: {
                state: "off",
                description: "Codex 0.179.0 found. Logged in as at1002@example.com.",
                facts: {},
                footer: ["Use Codex"],
              },
            },
          },
          "not in use, it says what Tug found",
        );
        await press(overlay, part("codex-use"));
        await panelReads(overlay, inUse, "the login was left alone");
      });
    },
    TEST_TIMEOUT_MS,
  );

  test(
    "no login offers Continue with ChatGPT; no codex shows the one command and no account",
    async () => {
      await inPanel("at1002-logged-out", {}, async (_app, overlay) => {
        await codexIs(overlay, "0.179.0");
        await panelReads(
          overlay,
          {
            badges: { codex: "Codex optional" },
            sections: {
              codex: {
                state: "off",
                description: "Codex 0.179.0 found. No login.",
                footer: ["Set Up Codex"],
              },
            },
          },
          "a Codex nobody is logged in to is not in use",
          15_000,
        );
        await press(overlay, part("codex-use"));
        const offered = await panelReads(
          overlay,
          {
            badges: { codex: "Set up Codex" },
            sections: {
              codex: {
                state: "needs",
                facts: { "codex-account": { detail: "Logged out", buttons: ["Continue with ChatGPT"] } },
                footer: ["Stop Using Codex"],
              },
            },
            leave: { disabled: false },
            rings: ["configure-tug-done"],
          },
          "the button is exactly OpenAI's, and nothing waits on it",
        );
        note(`at1002 logged out: ${JSON.stringify(offered.sections.codex)}`);
        expect(
          await overlay.evalJS<string>(
            `getComputedStyle(document.querySelector(${JSON.stringify(part("codex-signin-cta"))})).textTransform`,
          ),
          "OpenAI's case is kept",
        ).toBe("none");

        await codexIs(overlay, null, INSTALLER);
        const missing = await panelReads(
          overlay,
          {
            sections: {
              codex: {
                state: "needs",
                facts: {
                  "codex-version": {
                    detail: "Not installed. Run this in a terminal:",
                    command: INSTALLER,
                    buttons: ["Recheck"],
                  },
                },
              },
            },
          },
          "a missing codex shows one command, and never an install",
        );
        expect(missing.sections.codex!.lines, "no account without a codex").toEqual(["codex-version"]);

        await press(overlay, COPY);
        await overlay.waitForCondition<boolean>(
          `document.querySelector(${JSON.stringify(COPY)}).getAttribute("data-tug-confirming") === "true"`,
          { timeoutMs: 5000 },
        );
      });
    },
    TEST_TIMEOUT_MS,
  );
});
