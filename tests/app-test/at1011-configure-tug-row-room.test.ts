/**
 * at1011-configure-tug-row-room.test.ts — Configure Tug's rows have room for
 * what they hold, and its list scrolls when the window is too short for it.
 *
 * What is pinned:
 *   1. In every state driven here, each row keeps at least 10px between what
 *      it holds and its edge, above and below. The states are the wordy ones:
 *      the git offer, Claude Code below the floor, a paused download, a failed
 *      install with a long reason, a long login name over the shell's note,
 *      Codex not installed and Codex too old with their commands, an account
 *      with no plan for it, a key with the shell's note under it, and the
 *      project directory's field, which stands open on every on-demand visit,
 *      with its question under it over an empty folder. A row grows for them;
 *      what it never does is crowd its edge.
 *   2. In a window too short for the list, the panel stays inside the window,
 *      the list scrolls to its last row, and the header and the Done button
 *      do not move while it does.
 *   3. In a window with room, nothing scrolls.
 *
 * Reached through Tug ▸ Configure Tug… as `at0440` is, and read in the overlay
 * page (`overlay-fixture.ts`). Each state is a CONTROL answer given there in
 * the real probe's place.
 *
 * Gating: `describe.skipIf(!SHOULD_RUN)`.
 *
 * @covers tugdeck/src/components/chrome/configure-tug.tsx
 * @covers tugdeck/src/components/chrome/configure-tug.css
 * @covers tugdeck/src/components/chrome/configure-tug-copy.ts
 * @covers tugdeck/src/components/chrome/project-dir-row.tsx
 * @covers tugdeck/src/components/chrome/codex-setup-rows.tsx
 * @covers tugdeck/src/components/tugways/tug-wizard.tsx
 * @covers tugdeck/src/components/tugways/tug-wizard.css
 * @covers tugdeck/src/components/tugways/tug-step-row.css
 */

import { describe, expect, test } from "bun:test";
import { realpathSync } from "node:fs";
import { launchTugApp, note } from "./_harness";
import { testTmpDir } from "./_harness/test-cleanup";
import { mkSeededTugbank, rmTempTugbank } from "./_harness/tugbank-helpers";
import { CONFIGURE_ROWS, expectRoom, rowRooms } from "./configure-tug-fixture";
import { overlayReady } from "./overlay-fixture";

const SHOULD_RUN = process.env.TUGAPP_APP_TEST === "1";
const TEST_TIMEOUT_MS = 120_000;

const SID = "at1011-configure-tug-row-room";
const SETUP = '[data-slot="configure-tug"]';
const LIST = `${SETUP} .configure-tug-steps`;
const row = (key: string): string => `${SETUP} .configure-tug-step[data-step-key="${key}"]`;

const LONG_REASON =
  "the download from downloads.claude.ai stopped answering after 84 MB, and three attempts to pick it up again were refused by the server";

function deckShape() {
  return {
    cards: [{ id: "A", componentId: "session", title: "Session", closable: true }],
    panes: [
      {
        id: "p1",
        position: { x: 40, y: 40 },
        size: { width: 900, height: 660 },
        cardIds: ["A"],
        activeCardId: "A",
        title: "",
        acceptsFamilies: ["work"],
      },
    ],
    activePaneId: "p1",
    hasFocus: true,
  };
}

/** Whether a row's text holds `words`. */
function says(key: string, words: string): string {
  return `(function () {
    var node = document.querySelector(${JSON.stringify(row(key))});
    return node !== null && node.textContent.indexOf(${JSON.stringify(words)}) !== -1;
  })()`;
}

/**
 * The states, in an order each can follow: a CONTROL answer, and what the row
 * it changes says once the wizard has taken it.
 */
const STATES: { name: string; action: string; payload: Record<string, unknown>; ready: string }[] = [
  {
    name: "no git",
    action: "host_tools_result",
    payload: { gitVersion: null, gitPath: null, developerDir: null, gitFloor: "2.23", usable: false },
    ready: says("host-tools", "Install git"),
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
    ready: says("codex-install", "Install OpenAI Codex"),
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
    ready: says("codex-install", "Tug needs"),
  },
  {
    name: "chatgpt without a plan, and no key",
    action: "openai_auth_result",
    payload: { signedIn: false, reason: "no_plan_usage", account: null, keyLastFour: null, environmentKey: true },
    ready: says("codex-signin", "plan doesn’t include Codex"),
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
    ready: says("codex-signin", "Not in use"),
  },
  {
    name: "console profile",
    action: "claude_auth_result",
    payload: {
      loggedIn: true,
      reason: null,
      loginSource: "console_profile",
      profile: { name: "platform-research", configDir: null, authType: null, organizationId: null, workspaceId: null },
      shellAuthVars: ["CLAUDE_CODE_OAUTH_TOKEN"],
    },
    ready: says("signin", "Your shell’s Claude login isn’t used."),
  },
  {
    name: "claude too old",
    action: "claude_version_result",
    payload: { installed: "2.1.200", latest: "2.1.901" },
    ready: says("install", "Tug needs"),
  },
  {
    name: "claude paused",
    action: "claude_download_stopped",
    payload: { reason: "paused", received: 84_000_000, expected: 210_000_000, version: "9.9.9" },
    ready: says("install", "Paused"),
  },
  {
    name: "claude install failed",
    action: "claude_install_result",
    payload: { ok: false, error: LONG_REASON },
    ready: says("install", LONG_REASON),
  },
];

/** The panel's parts, in the window's own px. */
interface PanelRead {
  window: number;
  top: number;
  bottom: number;
  header: number;
  done: { top: number; bottom: number };
  list: { top: number; bottom: number; client: number; scroll: number; at: number };
  lastRow: { top: number; bottom: number };
}

const READ_PANEL = `(function () {
  var panel = document.querySelector(${JSON.stringify(SETUP)});
  var p = panel.getBoundingClientRect();
  var list = document.querySelector(${JSON.stringify(LIST)});
  var l = list.getBoundingClientRect();
  var d = panel.querySelector('.tug-alert-actions [data-slot="tug-push-button"]').getBoundingClientRect();
  var rows = document.querySelectorAll(${JSON.stringify(CONFIGURE_ROWS)});
  var r = rows[rows.length - 1].getBoundingClientRect();
  return {
    window: window.innerHeight,
    top: p.top,
    bottom: p.bottom,
    header: panel.querySelector(".tug-alert-title").getBoundingClientRect().top,
    done: { top: d.top, bottom: d.bottom },
    list: { top: l.top, bottom: l.bottom, client: list.clientHeight, scroll: list.scrollHeight, at: list.scrollTop },
    lastRow: { top: r.top, bottom: r.bottom },
  };
})()`;

describe.skipIf(!SHOULD_RUN)("AT1011: Configure Tug's rows have room", () => {
  test(
    "every row keeps 10px around what it holds, and a short window scrolls the list",
    async () => {
      const tugbank = mkSeededTugbank([
        {
          domain: "dev.tugapp.app",
          key: "default-project-path",
          type: "string",
          value: realpathSync(testTmpDir("at1011-empty-")),
        },
      ]);
      const app = await launchTugApp({ testName: SID, env: { TUGBANK_PATH: tugbank } });
      try {
        await app.seedDeckState({ state: deckShape(), focusCardId: "A" });
        await app.waitForCondition<boolean>(
          `(typeof window.__tug !== "undefined") && window.__tug.assertHostRootRegistered("A")`,
        );
        await app.bindSession("A", { tugSessionId: SID });
        const overlay = await overlayReady(app);
        await app.evalJS<null>(`(window.__tug.dispatchControlAction("configure-tug", {}), null)`);
        // Settled on the real probes first, for the room as a user opens it.
        await overlay.waitForCondition<boolean>(
          `(function () {
            var rows = document.querySelectorAll(${JSON.stringify(CONFIGURE_ROWS)});
            return document.querySelector(${JSON.stringify(row("codex-signin"))}) !== null
              && document.querySelector('[data-testid="project-dir-question"]') !== null
              && Array.prototype.every.call(rows, function (r) { return r.getAttribute("data-state") !== "busy"; });
          })()`,
          { timeoutMs: 20_000 },
        );

        // ---- 1. The room, as opened and in each wordy state ----------------
        const opened = await rowRooms(overlay);
        note(`at1011 opened: ${JSON.stringify(opened)}`);
        expectRoom(opened, "opened");
        for (const { name, action, payload, ready } of STATES) {
          await overlay.evalJS<null>(
            `(window.tugdeck.lab.answer(${JSON.stringify(action)}, ${JSON.stringify(payload)}), null)`,
          );
          await overlay.waitForCondition<boolean>(ready, { timeoutMs: 5000 });
          const rows = await rowRooms(overlay);
          note(`at1011 ${name}: ${JSON.stringify(rows)}`);
          expectRoom(rows, name);
        }

        // ---- 2. A short window ----------------------------------------------
        // The deck draws itself smaller in a window under its floor, so the
        // zoom takes the rest of the room away.
        const took = await app.setWindowContentSize({ width: 1200, height: 620 });
        const zoom = await app.setPageZoom(1.5);
        await overlay.waitForCondition<boolean>(
          `(function () {
            var list = document.querySelector(${JSON.stringify(LIST)});
            return list !== null && list.scrollHeight > list.clientHeight + 40;
          })()`,
          { timeoutMs: 5000 },
        );
        const before = await overlay.evalJS<PanelRead>(READ_PANEL);
        note(`at1011 short window ${took.width}x${took.height} at ${zoom}: ${JSON.stringify(before)}`);
        expect(before.top, "the panel's top is in the window").toBeGreaterThan(0);
        expect(before.bottom, "the panel's bottom is in the window").toBeLessThan(before.window);
        expect(before.header, "the header is in the panel").toBeGreaterThan(before.top);
        expect(before.list.top, "the list starts under the header").toBeGreaterThan(before.header);
        expect(before.done.top, "Done stands under the list").toBeGreaterThanOrEqual(before.list.bottom);
        expect(before.done.bottom, "Done is in the panel").toBeLessThan(before.bottom);
        expect(before.lastRow.bottom, "the last row starts out of sight").toBeGreaterThan(before.list.bottom);
        // A row in a scrolling list is as tall as it was, not squeezed to fit.
        expectRoom(await rowRooms(overlay), "short window");

        await overlay.evalJS<null>(
          `(function () { var l = document.querySelector(${JSON.stringify(LIST)}); l.scrollTop = l.scrollHeight; return null; })()`,
        );
        const after = await overlay.evalJS<PanelRead>(READ_PANEL);
        note(`at1011 scrolled: ${JSON.stringify(after)}`);
        expect(after.list.at, "the list scrolled").toBeGreaterThan(0);
        expect(after.lastRow.bottom, "the last row is in the list").toBeLessThanOrEqual(after.list.bottom + 1);
        // Within a pixel: rects under a fractional zoom carry rounding.
        expect(Math.abs(after.header - before.header), "the header stands").toBeLessThan(1);
        expect(Math.abs(after.done.top - before.done.top), "Done stands").toBeLessThan(1);

        // ---- 3. Room again ---------------------------------------------------
        await app.setPageZoom(0.5);
        await overlay.waitForCondition<boolean>(
          `(function () {
            var list = document.querySelector(${JSON.stringify(LIST)});
            return list.scrollHeight === list.clientHeight;
          })()`,
          { timeoutMs: 5000 },
        );
      } catch (err) {
        process.stderr.write(`\n[${SID}] log tail:\n${app.tailLog(200)}\n`);
        throw err;
      } finally {
        await app.close();
        rmTempTugbank(tugbank);
      }
    },
    TEST_TIMEOUT_MS,
  );
});
