/**
 * at1012-configure-tug-github-section.test.ts — Configure Tug's GitHub section:
 * on offer until the user uses it, and then each state shows what fixes it.
 *
 * What is pinned:
 *   1. The real `check_gh` round trip settles GitHub's badge, whatever `gh` this
 *      machine has, while its group is still folded.
 *   2. With no `gh`, GitHub is on offer: the section says so and has one button.
 *      Set Up GitHub shows its lines, and Stop Using GitHub puts it back.
 *   3. In use, each state shows what fixes it, and keeps its room: one command
 *      with Copy and Recheck when `gh` is missing, cut to one line when it is
 *      long; Download and Recheck when there is no command; the login command
 *      when logged out; the reason and Recheck, with the version still said,
 *      when `gh` did not say; the version and the account when it is ready.
 *   4. No button in the section is ever Return's home, and Done never waits on
 *      it.
 *   5. The group is folded again on the next visit.
 *
 * Each state is a `gh_result` given in the real probe's place.
 *
 * Gating: `describe.skipIf(!SHOULD_RUN)`. Needs a logged-in machine.
 *
 * @covers tugdeck/src/components/chrome/configure-tug.tsx
 * @covers tugdeck/src/components/chrome/configure-tug-copy.ts
 * @covers tugdeck/src/components/chrome/configure-tug-host.tsx
 * @covers tugdeck/src/components/chrome/configure-tug-fact.tsx
 * @covers tugdeck/src/components/chrome/setup-command.tsx
 * @covers tugdeck/src/components/chrome/setup-command.css
 * @covers tugdeck/src/lib/gh-setup-store.ts
 * @covers tugdeck/src/lib/gh-view.ts
 * @covers tugdeck/src/lib/tool-use.ts
 * @covers tugrust/crates/tugcast/src/feeds/gh_setup.rs
 */

import { describe, expect, test } from "bun:test";

import { note } from "./_harness";
import {
  answer,
  expectRoom,
  fact,
  inPanel,
  openGroup,
  openPanel,
  panelReads,
  part,
  press,
  pressDone,
  sectionRooms,
  type FactRead,
} from "./configure-tug-fixture";

const SHOULD_RUN = process.env.TUGAPP_APP_TEST === "1";
const TEST_TIMEOUT_MS = 120_000;

const LONG_COMMAND =
  "mkdir -p ~/.local/bin && curl -fsSL https://github.com/cli/cli/releases/download/v2.108.0/gh_2.108.0_macOS_arm64.zip | tar -xf - -C ~/.local/bin --strip-components 2 '*/bin/gh' && chmod +x ~/.local/bin/gh";
const NO_GH = { state: "missing", offer: null, download: null, version: null, versionAsked: true };
const GH = { path: "/Users/a/.local/bin/gh", offer: null, download: null, version: "2.108.0", versionAsked: false };
const NO_ANSWER = "check your internet connection or https://githubstatus.com, then ask gh auth status again";

const missing = (command: string): FactRead => ({
  detail: "Not installed. Run this in a terminal:",
  command,
  buttons: ["Recheck"],
});
const VERSION: FactRead = { detail: "2.108.0", command: null, buttons: [] };

const STATES: { name: string; payload: Record<string, unknown>; state: string; facts: Record<string, FactRead> }[] = [
  {
    name: "missing, with Homebrew",
    payload: { ...NO_GH, offer: "brew install gh" },
    state: "needs",
    facts: { "github-cli": missing("brew install gh") },
  },
  {
    name: "missing, with GitHub's own line",
    payload: { ...NO_GH, offer: LONG_COMMAND },
    state: "needs",
    facts: { "github-cli": missing(LONG_COMMAND) },
  },
  {
    name: "missing, with no command",
    payload: { ...NO_GH, download: "https://example.com/install" },
    state: "needs",
    facts: { "github-cli": { detail: "Not installed.", command: null, buttons: ["Recheck", "Download"] } },
  },
  {
    name: "logged out",
    payload: { ...GH, state: "signedOut", detail: "not logged in", offer: `${GH.path} auth login` },
    state: "needs",
    facts: {
      "github-cli": VERSION,
      "github-account": {
        detail: "Logged out. Run this in a terminal:",
        command: `${GH.path} auth login`,
        buttons: ["Recheck"],
      },
    },
  },
  {
    name: "unknown",
    payload: { ...GH, state: "unknown", detail: NO_ANSWER },
    state: "needs",
    facts: { "github-cli": VERSION, "github-account": { detail: NO_ANSWER, command: null, buttons: ["Recheck"] } },
  },
  {
    name: "ready",
    payload: { ...GH, state: "signedIn", account: "octo" },
    state: "done",
    facts: { "github-cli": VERSION, "github-account": { detail: "octo", command: null, buttons: [] } },
  },
];

describe.skipIf(!SHOULD_RUN)("AT1012: Configure Tug's GitHub section", () => {
  test(
    "on offer until it is used; in use, each state shows what fixes it",
    async () => {
      await inPanel("at1012-configure-tug-github-section", {}, async (app, overlay) => {
        // ---- 1. The real probe, with the group folded ----
        const real = await panelReads(
          overlay,
          {
            open: ["ai"],
            badges: { github: expect.stringMatching(/^(GitHub in use|GitHub optional|Set up GitHub)$/) },
          },
          "tugcast answers about this machine's gh",
          15_000,
        );
        note(`at1012 this machine's gh: ${real.badges.github}`);

        // ---- 2. On offer ----
        const offered = {
          badges: { github: "GitHub optional" },
          sections: {
            github: {
              state: "off",
              description: expect.stringContaining("Tug didn’t find the GitHub CLI."),
              facts: {},
              footer: ["Set Up GitHub"],
            },
          },
        };
        await answer(overlay, "gh_result", NO_GH);
        await openGroup(overlay, "git");
        await panelReads(overlay, offered, "with no gh, GitHub is on offer");
        await press(overlay, part("github-use"));
        await panelReads(
          overlay,
          { badges: { github: "Set up GitHub" }, sections: { github: { state: "needs", footer: ["Stop Using GitHub"] } } },
          "Set Up GitHub shows its lines",
        );
        await press(overlay, part("github-stop"));
        await panelReads(overlay, offered, "Stop Using GitHub puts it back");
        await press(overlay, part("github-use"));

        // ---- 3 and 4. Each state ----
        for (const { name, payload, state, facts } of STATES) {
          await answer(overlay, "gh_result", payload);
          const read = await panelReads(
            overlay,
            { sections: { github: { state, facts } }, leave: { disabled: false }, rings: ["configure-tug-done"] },
            name,
          );
          expect(read.sections.github!.lines, `${name}: its lines`).toEqual(Object.keys(facts));
          expectRoom(await sectionRooms(overlay), name);
          if (facts["github-cli"]!.command === LONG_COMMAND) {
            const cut = await overlay.evalJS<{ lines: number; clipped: boolean }>(`(function () {
              var text = document.querySelector(${JSON.stringify(`${fact("github-cli")} .setup-command-text`)});
              var line = parseFloat(getComputedStyle(text).fontSize) * 2;
              return { lines: text.offsetHeight < line ? 1 : 2, clipped: text.scrollWidth > text.clientWidth };
            })()`);
            expect(cut, "a long command is one line, cut").toEqual({ lines: 1, clipped: true });
          }
        }

        // ---- 5. Folded on the next visit ----
        await pressDone(overlay);
        await openPanel(app, overlay);
        await panelReads(overlay, { open: ["ai"], badges: { github: "GitHub in use" } }, "folded again, and still in use");
      });
    },
    TEST_TIMEOUT_MS,
  );
});
