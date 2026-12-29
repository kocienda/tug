/**
 * at0441-configure-tug-git-row.test.ts — Configure Tug's git section offers
 * Apple's Command Line Tools when the machine has no git, says what they cost,
 * and holds Done until there is one.
 *
 * Tug shells out to `git` for everything it shows, saves and undoes, and ships
 * none of it, so the user installs it from Apple. Tug does not work without
 * one, so there is nothing to skip.
 *
 * Every machine that can run this corpus has git. So the real wire is driven
 * first, and the readings this machine cannot produce are then given as
 * `host_tools_result` payloads through the action table a tugcast frame takes.
 *
 * What is pinned:
 *   1. The real probe answers with a version, and Done can be pressed.
 *   2. With no git the section offers Install and nothing else, with the size
 *      of the download in its words, and keeps its room around them. Its header's
 *      check becomes an open ring, and neither it nor the badge moves.
 *   3. Done waits: it is disabled, the footer says for what, and a press on it
 *      leaves the panel up. The other groups still open.
 *   4. A git too old that Apple's installer would not replace offers Recheck.
 *      Pressing it asks tugcast again: the real answer settles the section, and
 *      Done closes the panel.
 *
 * Gating: `describe.skipIf(!SHOULD_RUN)`. Needs a logged-in machine.
 *
 * @covers tugdeck/src/components/chrome/configure-tug.tsx
 * @covers tugdeck/src/components/chrome/configure-tug-git.tsx
 * @covers tugdeck/src/components/chrome/configure-tug-copy.ts
 * @covers tugdeck/src/lib/host-tools-store.ts
 * @covers tugrust/crates/tugcast/src/feeds/host_tools.rs
 */

import { describe, expect, test } from "bun:test";

import { note } from "./_harness";
import {
  answerOnce,
  DONE,
  expectRoom,
  headerEnd,
  inPanel,
  NO_GIT,
  openGroup,
  panelReads,
  part,
  press,
  pressDone,
  sectionRooms,
} from "./configure-tug-fixture";

const SHOULD_RUN = process.env.TUGAPP_APP_TEST === "1";
const TEST_TIMEOUT_MS = 120_000;

/** A git below the floor that the user installed themselves. */
const OLD_GIT = { ...NO_GIT, gitVersion: "2.19.1", gitPath: "/opt/homebrew/bin/git" };

const READY = {
  badges: { git: "git ready" },
  sections: { git: { state: "done", facts: { "git-version": { detail: expect.stringMatching(/^\d+\.\d+/), buttons: [] } } } },
  needed: "",
  leave: { label: "Done", disabled: false },
};

describe.skipIf(!SHOULD_RUN)("AT0441: the git section offers the tools it needs", () => {
  test(
    "offers Apple's Command Line Tools, names the size, and holds Done until there is a git",
    async () => {
      await inPanel("at0441-configure-tug-git-row", {}, async (_app, overlay) => {
        // ---- 1. The real probe ----
        await openGroup(overlay, "git");
        const real = await panelReads(overlay, READY, "the real probe finds this machine's git", 20_000);
        note(`at0441 real probe: ${JSON.stringify(real.sections.git)}`);
        const settled = await headerEnd(overlay, "git");
        note(`at0441 header end: ${JSON.stringify(settled)}`);
        expect(settled.ready, "a git that is ready wears the check").toBe(true);
        const [badgeLeft, badgeTop, badgeWidth, badgeHeight] = settled.badge;
        expect(settled.mark[0], "the mark is right of the badge").toBeGreaterThan(badgeLeft! + badgeWidth!);
        expect([settled.mark[1], settled.mark[3]], "the mark is as tall as the badge, and level with it").toEqual([
          badgeTop,
          badgeHeight,
        ]);

        // The shell and the overlay each ask for the real probe as they boot,
        // and tugcast tells every page each answer. Both have to be in before
        // the injected one, which a real one is meant to replace below.
        await Bun.sleep(1500);

        // ---- 2. No git ----
        await answerOnce(overlay, "host_tools_result", NO_GIT);
        const offer = await panelReads(
          overlay,
          {
            badges: { git: "Set up git" },
            sections: {
              git: {
                state: "needs",
                facts: { "git-version": { detail: expect.stringContaining("3 GB"), buttons: ["Install"] } },
                footer: [],
              },
            },
            needed: "Still needed: git.",
            leave: { disabled: true },
          },
          "no git: the offer, its size, and no way to skip it",
        );
        note(`at0441 offer: ${JSON.stringify(offer.sections.git)}`);
        expectRoom(await sectionRooms(overlay), "the git offer");
        expect(await headerEnd(overlay, "git"), "the open ring takes the check's exact place").toEqual({
          ...settled,
          ready: false,
        });

        // ---- 3. Done waits ----
        await overlay.nativeClickAtElement(DONE);
        await Bun.sleep(500);
        await openGroup(overlay, "ai");
        await panelReads(
          overlay,
          { sections: { claude: { state: "done" }, git: { state: "needs" } } },
          "the panel is still up, and the rest of it is in reach",
        );

        // ---- 4. A git of the user's own, too old ----
        await answerOnce(overlay, "host_tools_result", OLD_GIT);
        await panelReads(
          overlay,
          {
            sections: {
              git: {
                state: "needs",
                facts: {
                  "git-version": {
                    detail: "2.19.1 at /opt/homebrew/bin/git · Needs 2.23 or later",
                    buttons: ["Recheck"],
                  },
                },
              },
            },
            leave: { disabled: true },
          },
          "an old git is not enough",
        );
        await press(overlay, part("host-tools-secondary"));
        await panelReads(overlay, READY, "Recheck asks tugcast again", 20_000);
        await pressDone(overlay);
      });
    },
    TEST_TIMEOUT_MS,
  );
});
