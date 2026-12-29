/**
 * at0866-logout-confirm-names-console-profile.test.ts — the account line and
 * the question Log Out… asks name the login's source when a Console profile is
 * involved.
 *
 * Two fixture logins, given as `claude_auth_result` frames:
 *   1. **A profile beneath the subscription.** The question names the account,
 *      says that logging out leaves Claude Code on the `ant` CLI's profile, and
 *      drops the promise of having to log in again, which would be false.
 *   2. **The profile is the login.** The account line names the profile and
 *      says it is billed per token rather than to the plan. What stands in Log
 *      Out…'s place is at0867's subject.
 *
 * The question is only ever answered with Cancel.
 *
 * Gating: `describe.skipIf(!SHOULD_RUN)`. Needs a logged-in machine.
 *
 * @covers tugdeck/src/components/chrome/configure-tug-copy.ts
 * @covers tugdeck/src/components/chrome/configure-tug-claude.tsx
 * @covers tugdeck/src/components/chrome/configure-tug-sections.ts
 * @covers tugdeck/src/lib/auth-store.ts
 */

import { describe, expect, test } from "bun:test";

import { note } from "./_harness";
import { answer, inPanel, panelReads, part, press, PROFILE, PROFILE_LOGIN, SUBSCRIPTION } from "./configure-tug-fixture";

const SHOULD_RUN = process.env.TUGAPP_APP_TEST === "1";
const TEST_TIMEOUT_MS = 120_000;

describe.skipIf(!SHOULD_RUN)("AT0866: the logout question names a Console profile", () => {
  test(
    "names a profile beneath the subscription, and a profile that is the login",
    async () => {
      await inPanel("at0866-logout-confirm-names-console-profile", {}, async (_app, overlay) => {
        // ---- 1. A subscription with a profile beneath it ----
        await answer(overlay, "claude_auth_result", { ...SUBSCRIPTION, profile: PROFILE });
        await panelReads(
          overlay,
          {
            sections: {
              claude: { facts: { "claude-account": { detail: "user@example.com · Claude Max" } }, footer: ["Log Out…"] },
            },
          },
          "the subscription is the login",
        );
        await press(overlay, part("signin-secondary"));
        const asked = await panelReads(
          overlay,
          { sections: { claude: { logout: expect.stringContaining("You're logged in as user@example.com"), footer: ["Cancel", "Log Out"] } } },
          "Log Out… asks",
        );
        const question = asked.sections.claude!.logout!;
        note(`at0866 question: ${question}`);
        expect(question).toContain(`fall back to the ant CLI's "default" Console profile`);
        expect(question, "a logout that leaves a login does not promise a re-login").not.toContain("log in again");
        await press(overlay, part("claude-logout-cancel"));
        await panelReads(overlay, { sections: { claude: { logout: null } } }, "Cancel takes the question back");

        // ---- 2. The profile is the login ----
        await answer(overlay, "claude_auth_result", PROFILE_LOGIN);
        await panelReads(
          overlay,
          {
            sections: {
              claude: {
                state: "done",
                facts: {
                  "claude-account": { detail: "Console profile “default” · Billed per token, not your Claude plan" },
                },
              },
            },
          },
          "the profile is the login",
        );
      });
    },
    TEST_TIMEOUT_MS,
  );
});
