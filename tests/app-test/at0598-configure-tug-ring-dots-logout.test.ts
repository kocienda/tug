/**
 * at0598-configure-tug-ring-dots-logout.test.ts — Configure Tug rings the one
 * button Return presses, moves nothing that is only waiting, and asks Log Out…
 * in its own section, where it can be cancelled.
 *
 * What is pinned, on a set-up and logged-in machine:
 *   1. **One ring.** With nothing left to do Done wears it. When git goes
 *      missing the git group opens by itself, git's Install wears it, and Done
 *      does not. An optional section's button never does.
 *   2. **Only work moves.** A section waiting on the user animates nothing. An
 *      install under way draws a moving bar in its own section, and nowhere
 *      else.
 *   3. **Log Out… asks in place.** The section's button row turns into Cancel
 *      and Log Out, with no dialog over the panel, and Cancel wears the ring.
 *      Escape answers Cancel and leaves the panel up, and so does a press on
 *      Cancel; the login is still there after both. Asked from the keyboard,
 *      the keyboard is on Cancel.
 *
 * The red Log Out is never pressed: it would log the test machine out.
 *
 * Gating: `describe.skipIf(!SHOULD_RUN)`. Needs a logged-in machine.
 *
 * @covers tugdeck/src/components/chrome/configure-tug.tsx
 * @covers tugdeck/src/components/chrome/configure-tug-sections.ts
 * @covers tugdeck/src/components/chrome/configure-tug-fact.tsx
 * @covers tugdeck/src/components/chrome/configure-tug-claude.tsx
 * @covers tugdeck/src/components/chrome/configure-tug-copy.ts
 */

import { describe, expect, test } from "bun:test";

import type { BodyApp } from "./_harness";
import {
  A_GIT,
  answer,
  inPanel,
  NO_GIT,
  panelReads,
  part,
  press,
  pressDone,
  present,
  readPanel,
  SETUP,
} from "./configure-tug-fixture";

const SHOULD_RUN = process.env.TUGAPP_APP_TEST === "1";
const TEST_TIMEOUT_MS = 120_000;

const ALERT = '[data-slot="tug-alert"]';

/** The sections holding an animation that runs without end, which is what work under way draws. */
async function moving(overlay: BodyApp): Promise<string[]> {
  return overlay.evalJS<string[]>(`(function () {
    return Array.from(document.querySelectorAll(${JSON.stringify(`${SETUP} [data-section]`)})).filter(function (s) {
      return s.getAnimations({ subtree: true }).some(function (a) {
        return a.playState === "running" && a.effect !== null && a.effect.getComputedTiming().iterations === Infinity;
      });
    }).map(function (s) { return s.getAttribute("data-section"); });
  })()`);
}

describe.skipIf(!SHOULD_RUN)("AT0598: Configure Tug's ring, its motion, and Log Out…", () => {
  test(
    "rings what Return presses, moves only for work, and asks a logout that can be cancelled",
    async () => {
      await inPanel("at0598-configure-tug-ring-dots-logout", {}, async (app, overlay) => {
        // ---- 1. One ring ----
        await answer(overlay, "host_tools_result", A_GIT);
        await panelReads(
          overlay,
          { open: ["ai"], leave: { label: "Done", disabled: false }, rings: ["configure-tug-done"] },
          "with nothing left to do, Done is Return's",
        );
        await answer(overlay, "host_tools_result", NO_GIT);
        await panelReads(
          overlay,
          { open: ["ai", "git"], sections: { git: { state: "needs" } }, rings: ["host-tools-cta"], leave: { disabled: true } },
          "a missing git opens its group and takes the ring",
        );

        // ---- 2. Only work moves ----
        // Whatever this machine's optional tools are, their probes are in.
        await panelReads(
          overlay,
          {
            badges: {
              codex: expect.not.stringContaining("Checking"),
              github: expect.not.stringContaining("Checking"),
              gitlab: expect.not.stringContaining("Checking"),
            },
          },
          "the optional tools' probes answer",
          20_000,
        );
        expect(await moving(overlay), "a section that waits moves nothing").toEqual([]);
        // The official script, whose length nobody knows, so its bar keeps moving.
        await answer(overlay, "claude_install_fallback", {});
        await panelReads(
          overlay,
          { sections: { claude: { facts: { "claude-version": { detail: "Installing…", buttons: [] } } } } },
          "an install under way",
        );
        expect(await moving(overlay), "the work moves in its own section").toEqual(["claude"]);
        await answer(overlay, "claude_download_stopped", { reason: "cancelled" });
        await answer(overlay, "host_tools_result", A_GIT);
        await panelReads(
          overlay,
          { open: ["ai", "git"], rings: ["configure-tug-done"], leave: { disabled: false } },
          "the ring goes back to Done, and nothing folds",
        );
        expect(await moving(overlay), "nothing moves once the work is over").toEqual([]);

        // ---- 3. Log Out… ----
        const asked = {
          sections: {
            claude: {
              state: "done",
              logout: expect.stringMatching(/^Log out of Claude\? /),
              footer: ["Cancel", "Log Out"],
            },
          },
          rings: ["claude-logout-cancel"],
        };
        const back = {
          sections: { claude: { state: "done", logout: null, footer: ["Log Out…"] } },
          rings: ["configure-tug-done"],
        };
        await panelReads(overlay, back, "at rest the section offers Log Out…");
        expect(await overlay.evalJS<boolean>(present(`${part("signin-secondary")}.tug-button-outlined-danger`)), "Log Out… is red").toBe(true);
        await press(overlay, part("signin-secondary"));
        await panelReads(overlay, asked, "Log Out… asks in its own section");
        expect(await overlay.evalJS<boolean>(present(ALERT)), "no dialog over the panel").toBe(false);

        await app.nativeKey("Escape");
        await panelReads(overlay, back, "Escape answers Cancel, and the panel stays");

        await press(overlay, part("signin-secondary"));
        await panelReads(overlay, asked, "it asks again");
        await press(overlay, part("claude-logout-cancel"));
        await panelReads(overlay, back, "Cancel leaves the login alone");

        // From the keyboard, which ⌥⇥ puts in use. Return goes into the group, so it is pressed only
        // on the groups; Space presses a button, so only on Log Out….
        const walkTo = async (stop: string): Promise<void> => {
          const passed: (string | null)[] = [];
          for (let i = 0; i < 12; i += 1) {
            const { keyboard } = await readPanel(overlay);
            if (keyboard === stop) return;
            passed.push(keyboard);
            await app.nativeKey("Tab");
            await Bun.sleep(100);
          }
          throw new Error(`Tab never reached ${stop}: ${JSON.stringify(passed)}`);
        };
        await app.nativeKey("Tab", ["alt"]);
        await Bun.sleep(100);
        await walkTo("tug-accordion");
        await app.nativeKey("Enter");
        await Bun.sleep(100);
        await walkTo("signin-secondary");
        await app.nativeKey(" ");
        await panelReads(
          overlay,
          { sections: { claude: { footer: ["Cancel", "Log Out"] } }, keyboard: "claude-logout-cancel" },
          "asked from the keyboard, the keyboard is on Cancel",
        );
        await app.nativeKey("Escape");
        await panelReads(overlay, { sections: { claude: { logout: null } } }, "Escape answers Cancel");
        await pressDone(overlay);
      });
    },
    TEST_TIMEOUT_MS,
  );
});
