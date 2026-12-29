/**
 * at1011-configure-tug-section-room.test.ts — Configure Tug's sections have
 * room for what they hold, and the groups scroll when the window is too short
 * for them.
 *
 * What is pinned:
 *   1. In every state driven here, each section keeps at least 10px between
 *      what it holds and its frame on all four sides, and no line's name, value
 *      and buttons run into each other or are cut. The states are the wordy
 *      ones: the git offer, Claude Code below the floor, a paused download, a
 *      failed install with a long reason, a login Tug can't clear with its
 *      command over the shell's note, Codex not installed and too old with
 *      their commands, an account with no plan for it, a code host with a long
 *      install command, the path field of the projects folder, and the question
 *      Log Out… asks. A section grows for them; it never crowds its edge.
 *   2. In a window too short for the groups, the panel stays inside the window,
 *      the groups scroll to the last section, and the header and Done do not
 *      move while they do.
 *   3. In a window with room, nothing scrolls.
 *
 * Every optional tool is in use here, so its lines are on show.
 *
 * Gating: `describe.skipIf(!SHOULD_RUN)`. Needs a logged-in machine.
 *
 * @covers tugdeck/src/components/chrome/configure-tug.tsx
 * @covers tugdeck/src/components/chrome/configure-tug.css
 * @covers tugdeck/src/components/chrome/configure-tug-copy.ts
 * @covers tugdeck/src/components/chrome/configure-tug-fact.tsx
 * @covers tugdeck/src/components/chrome/configure-tug-projects.tsx
 * @covers tugdeck/src/components/chrome/configure-tug-codex.tsx
 * @covers tugdeck/src/components/chrome/configure-tug-host.tsx
 * @covers tugdeck/src/components/tugways/tug-section-frame.css
 */

import { describe, expect, test } from "bun:test";
import { realpathSync } from "node:fs";

import { note } from "./_harness";
import { testTmpDir } from "./_harness/test-cleanup";
import {
  answer,
  DONE,
  expectRoom,
  foldGroup,
  folderSeed,
  inPanel,
  NO_GIT,
  openGroup,
  panelReads,
  part,
  press,
  PROFILE_LOGIN,
  SCROLLER,
  section,
  sectionRooms,
  SETUP,
  SUBSCRIPTION,
  toolSeed,
  type PanelWant,
} from "./configure-tug-fixture";

const SHOULD_RUN = process.env.TUGAPP_APP_TEST === "1";
const TEST_TIMEOUT_MS = 120_000;

const SID = "at1011-configure-tug-section-room";

const LONG_REASON =
  "the download from downloads.claude.ai stopped answering after 84 MB, and three attempts to pick it up again were refused by the server";
const LONG_COMMAND =
  "mkdir -p ~/.local/bin && curl -fsSL https://github.com/cli/cli/releases/download/v2.108.0/gh_2.108.0_macOS_arm64.zip | tar -xf - -C ~/.local/bin --strip-components 2 '*/bin/gh' && chmod +x ~/.local/bin/gh";

const line = (id: "claude" | "codex" | "git" | "github", fact: string, detail: unknown): PanelWant => ({
  sections: { [id]: { facts: { [fact]: { detail } } } },
});
const says = (words: string): unknown => expect.stringContaining(words);

/** The states, in an order each can follow: a CONTROL answer, and what the panel then reads. */
const STATES: { name: string; action: string; payload: Record<string, unknown>; reads: PanelWant }[] = [
  { name: "no git", action: "host_tools_result", payload: NO_GIT, reads: line("git", "git-version", says("3 GB")) },
  {
    name: "no gh, and a long command",
    action: "gh_result",
    payload: { state: "missing", offer: LONG_COMMAND, download: null, version: null, versionAsked: true },
    reads: { sections: { github: { facts: { "github-cli": { command: LONG_COMMAND } } } } },
  },
  {
    name: "no codex",
    action: "codex_version_result",
    payload: {
      installed: null,
      floor: "0.166.0",
      latest: "0.179.0",
      path: null,
      command: "curl -fsSL https://chatgpt.com/codex/install.sh | sh",
    },
    reads: line("codex", "codex-version", says("Not installed.")),
  },
  {
    name: "codex too old",
    action: "codex_version_result",
    payload: {
      installed: "0.150.0",
      floor: "0.166.0",
      latest: "0.179.0",
      path: null,
      command: "npm install -g @openai/codex@latest",
    },
    reads: line("codex", "codex-version", says("· Needs")),
  },
  {
    name: "chatgpt without a plan",
    action: "openai_auth_result",
    payload: { signedIn: false, reason: "no_plan_usage", account: null, keyLastFour: null, environmentKey: true },
    reads: line("codex", "codex-account", says("plan doesn’t include Codex")),
  },
  {
    name: "chatgpt logged in and a stored key in use",
    action: "openai_auth_result",
    payload: {
      signedIn: true,
      reason: null,
      email: "a.long.name.at.work@engineering.example.com",
      planType: "enterprise",
      account: "key",
      keyLastFour: "4f2a",
      environmentKey: true,
    },
    reads: line("codex", "codex-account", says("Not in use")),
  },
  {
    name: "a console profile, over the shell's note",
    action: "claude_auth_result",
    payload: { ...PROFILE_LOGIN, shellAuthVars: ["CLAUDE_CODE_OAUTH_TOKEN"] },
    reads: { sections: { claude: { logout: says("which can't be removed here") } } },
  },
  {
    name: "claude too old",
    action: "claude_version_result",
    payload: { installed: "2.1.200", latest: "2.1.901" },
    reads: line("claude", "claude-version", says("· Needs")),
  },
  {
    name: "claude paused",
    action: "claude_download_stopped",
    payload: { reason: "paused", received: 84_000_000, expected: 210_000_000, version: "9.9.9" },
    reads: line("claude", "claude-version", says("Paused")),
  },
  {
    name: "claude install failed",
    action: "claude_install_result",
    payload: { ok: false, error: LONG_REASON },
    reads: line("claude", "claude-version", says(LONG_REASON)),
  },
];

/** The panel's parts, in the window's own px. */
interface PanelBox {
  window: number;
  top: number;
  bottom: number;
  header: number;
  done: { top: number; bottom: number };
  groups: { top: number; bottom: number; at: number };
  lastSection: { bottom: number };
}

const READ_BOX = `(function () {
  var panel = document.querySelector(${JSON.stringify(SETUP)});
  var p = panel.getBoundingClientRect();
  var groups = document.querySelector(${JSON.stringify(SCROLLER)});
  var g = groups.getBoundingClientRect();
  var d = document.querySelector(${JSON.stringify(DONE)}).getBoundingClientRect();
  return {
    window: window.innerHeight,
    top: p.top,
    bottom: p.bottom,
    header: panel.querySelector(".tug-alert-title").getBoundingClientRect().top,
    done: { top: d.top, bottom: d.bottom },
    groups: { top: g.top, bottom: g.bottom, at: groups.scrollTop },
    lastSection: { bottom: document.querySelector(${JSON.stringify(section("gitlab"))}).getBoundingClientRect().bottom },
  };
})()`;

/** How far the groups can scroll. */
const OVERFLOW = `(function () {
  var groups = document.querySelector(${JSON.stringify(SCROLLER)});
  return groups.scrollHeight - groups.clientHeight;
})()`;

describe.skipIf(!SHOULD_RUN)("AT1011: Configure Tug's sections have room", () => {
  test(
    "every section keeps 10px around what it holds, and a short window scrolls the groups",
    async () => {
      const seeds = [
        folderSeed(realpathSync(testTmpDir("at1011-empty-"))),
        toolSeed("codex", true),
        toolSeed("github", true),
        toolSeed("gitlab", true),
      ];
      await inPanel(SID, { seeds }, async (app, overlay) => {
        await openGroup(overlay, "projects");
        await openGroup(overlay, "git");
        await panelReads(
          overlay,
          {
            badges: {
              codex: expect.not.stringContaining("Checking"),
              git: "git ready",
              github: expect.not.stringContaining("Checking"),
              gitlab: expect.not.stringContaining("Checking"),
            },
          },
          "the real probes answer",
          20_000,
        );

        // ---- 1. The room, as opened and in each wordy state ----
        const roomIn = async (state: string): Promise<void> => {
          const rooms = await sectionRooms(overlay);
          note(`at1011 ${state}: ${JSON.stringify(rooms)}`);
          expect(rooms.length, `${state}: every section is on show`).toBe(6);
          expectRoom(rooms, state);
        };
        await roomIn("opened");
        await press(overlay, `${section("projects")} [data-radio-value="other"]`);
        await overlay.waitForCondition<boolean>(
          `document.querySelector(${JSON.stringify(`${section("projects")} input`)}) !== null`,
          { timeoutMs: 5000 },
        );
        await roomIn("another folder");
        for (const { name, action, payload, reads } of STATES) {
          await answer(overlay, action, payload);
          await panelReads(overlay, reads, name);
          await roomIn(name);
        }
        await answer(overlay, "claude_auth_result", SUBSCRIPTION);
        await press(overlay, part("signin-secondary"));
        await panelReads(overlay, { sections: { claude: { footer: ["Cancel", "Log Out"] } } }, "Log Out… asks");
        await roomIn("the logout question");
        await press(overlay, part("claude-logout-cancel"));

        // ---- 2. A short window ----
        // The deck draws itself smaller in a window under its floor, so the
        // zoom takes the rest of the room away.
        const took = await app.setWindowContentSize({ width: 1200, height: 620 });
        const zoom = await app.setPageZoom(1.5);
        await overlay.waitForCondition<boolean>(`${OVERFLOW} > 40`, { timeoutMs: 5000 });
        const scrollTo = (at: string): Promise<null> =>
          overlay.evalJS<null>(
            `(function () { var g = document.querySelector(${JSON.stringify(SCROLLER)}); g.scrollTop = ${at}; return null; })()`,
          );
        await scrollTo("0");
        const before = await overlay.evalJS<PanelBox>(READ_BOX);
        note(`at1011 short window ${took.width}x${took.height} at ${zoom}: ${JSON.stringify(before)}`);
        expect(before.top, "the panel's top is in the window").toBeGreaterThan(0);
        expect(before.bottom, "the panel's bottom is in the window").toBeLessThan(before.window);
        expect(before.header, "the header is in the panel").toBeGreaterThan(before.top);
        expect(before.groups.top, "the groups start under the header").toBeGreaterThan(before.header);
        expect(before.done.top, "Done stands under the groups").toBeGreaterThanOrEqual(before.groups.bottom);
        expect(before.done.bottom, "Done is in the panel").toBeLessThan(before.bottom);
        expect(before.lastSection.bottom, "the last section starts out of sight").toBeGreaterThan(before.groups.bottom);
        // A section in a scrolling panel is as tall as it was, not squeezed to fit.
        await roomIn("short window");

        await scrollTo("g.scrollHeight");
        const after = await overlay.evalJS<PanelBox>(READ_BOX);
        note(`at1011 scrolled: ${JSON.stringify(after)}`);
        expect(after.groups.at, "the groups scrolled").toBeGreaterThan(0);
        expect(after.lastSection.bottom, "the last section is in sight").toBeLessThanOrEqual(after.groups.bottom + 1);
        // Within a pixel: rects under a fractional zoom carry rounding.
        expect(Math.abs(after.header - before.header), "the header stands").toBeLessThan(1);
        expect(Math.abs(after.done.top - before.done.top), "Done stands").toBeLessThan(1);

        // ---- 3. Room again ----
        await app.setPageZoom(1);
        await foldGroup(overlay, "git");
        await foldGroup(overlay, "ai");
        await app.setPageZoom(0.5);
        await overlay.waitForCondition<boolean>(`${OVERFLOW} === 0`, { timeoutMs: 5000 });
      });
    },
    TEST_TIMEOUT_MS,
  );
});
