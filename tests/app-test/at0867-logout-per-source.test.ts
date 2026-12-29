/**
 * at0867-logout-per-source.test.ts — Log Out is offered for a login Tug can
 * clear, a login it can't is stated with the step that does, and what a logout
 * came to is said in the section.
 *
 * Every state is a fixture frame; no logout is ever run:
 *   1. **The login is a Console profile.** There is no Log Out…, since
 *      `claude auth logout` would change nothing. The section says so and shows
 *      the `ant` CLI's own command, with Recheck.
 *   2. **The login is an API key in Claude Code's settings.** No Log Out… and no
 *      command; the section says where the key is set.
 *   3. **A logout failed.** The reason is said, that the user is still logged in,
 *      and Log Out… is there to try again.
 *   4. **A logout left a profile in place.** The section names it and its step.
 *      Closing the panel ends the report, and the next visit states the login
 *      plainly.
 *
 * Gating: `describe.skipIf(!SHOULD_RUN)`. Needs a logged-in machine.
 *
 * @covers tugdeck/src/components/chrome/use-claude-logout.ts
 * @covers tugdeck/src/components/chrome/configure-tug.tsx
 * @covers tugdeck/src/components/chrome/configure-tug-sections.ts
 * @covers tugdeck/src/components/chrome/configure-tug-copy.ts
 * @covers tugdeck/src/lib/auth-store.ts
 */

import { describe, expect, test } from "bun:test";

import { note, type BodyApp } from "./_harness";
import {
  answer,
  inPanel,
  openPanel,
  panelReads,
  part,
  pressDone,
  present,
  PROFILE_LOGIN,
  SUBSCRIPTION,
} from "./configure-tug-fixture";

const SHOULD_RUN = process.env.TUGAPP_APP_TEST === "1";
const TEST_TIMEOUT_MS = 120_000;

const COMMAND = part("claude-logout-command");

const commandShown = (overlay: BodyApp): Promise<string | null> =>
  overlay.evalJS<string | null>(`document.querySelector(${JSON.stringify(COMMAND)})?.textContent ?? null`);

const UNCLEARED = "You're logged in through the ant CLI's \"default\" Console profile, which can't be removed here.";

describe.skipIf(!SHOULD_RUN)("AT0867: Log Out acts per source and reports what it came to", () => {
  test(
    "a login Tug can't clear is stated with its step, a failure and a remaining login are reported",
    async () => {
      await inPanel("at0867-logout-per-source", {}, async (app, overlay) => {
        // ---- 1. A Console profile ----
        await answer(overlay, "claude_auth_result", PROFILE_LOGIN);
        const profile = await panelReads(
          overlay,
          { sections: { claude: { state: "done", logout: expect.stringContaining(UNCLEARED), footer: [] } } },
          "a Console profile is stated, with nothing to press",
        );
        note(`at0867 profile: ${profile.sections.claude!.logout}`);
        expect(profile.sections.claude!.logout).toContain("To log out of it, run ant auth logout in a terminal.");
        expect(await commandShown(overlay), "the command is there to copy").toBe("ant auth logout");
        expect(await overlay.evalJS<boolean>(present(part("claude-logout-recheck"))), "with Recheck").toBe(true);

        // ---- 2. An API key in the settings ----
        await answer(overlay, "claude_auth_result", {
          loggedIn: true,
          reason: null,
          email: null,
          authMethod: "api_key",
          apiKeySource: "ANTHROPIC_API_KEY",
          loginSource: "environment_key",
          subscriptionStored: false,
          profile: null,
        });
        const key = await panelReads(
          overlay,
          {
            sections: {
              claude: {
                facts: { "claude-account": { detail: "API key · Billed per token, not your Claude plan" } },
                logout: expect.stringContaining(
                  "remove ANTHROPIC_API_KEY from the env block of Claude Code's settings.json",
                ),
                footer: [],
              },
            },
          },
          "a settings key says where it is set",
        );
        note(`at0867 key: ${key.sections.claude!.logout}`);
        expect(await commandShown(overlay), "no command clears it").toBeNull();

        // ---- 3. A logout that failed ----
        await answer(overlay, "claude_auth_result", SUBSCRIPTION);
        await answer(overlay, "claude_logout_result", { ok: false, error: "the keychain is locked", stillLoggedIn: false });
        await panelReads(
          overlay,
          {
            sections: {
              claude: {
                state: "done",
                logout: "the keychain is locked. You’re still logged in.",
                footer: ["Log Out…"],
              },
            },
          },
          "a failed logout says why, and can be tried again",
        );

        // ---- 4. A logout that left a profile ----
        // The state the re-probe found lands first, then the result.
        await answer(overlay, "claude_auth_result", PROFILE_LOGIN);
        await answer(overlay, "claude_logout_result", { ok: true, error: null, stillLoggedIn: true });
        const left = await panelReads(
          overlay,
          {
            sections: {
              claude: {
                logout: expect.stringContaining(
                  `Claude Code is still logged in through the ant CLI's "default" Console profile`,
                ),
              },
            },
          },
          "a login that remains is named",
        );
        note(`at0867 remaining: ${left.sections.claude!.logout}`);
        expect(left.sections.claude!.logout).toContain("run ant auth logout in a terminal");
        await pressDone(overlay);
        await openPanel(app, overlay);
        await panelReads(
          overlay,
          { sections: { claude: { logout: expect.stringContaining(UNCLEARED) } } },
          "the report ends with the visit",
        );
      });
    },
    TEST_TIMEOUT_MS,
  );
});
