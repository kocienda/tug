/**
 * at1012-configure-tug-github-fold.test.ts — Configure Tug's "GitHub, for
 * Lookout" fold.
 *
 * What is pinned:
 *   1. The fold is closed when the wizard opens, and holds no rows. Pressing
 *      its heading opens it with both rows brought into the list's view.
 *   2. The real `check_gh` round trip settles the install row, whatever `gh`
 *      this machine has.
 *   3. In each state the rows show what fixes it and keep their room: one
 *      command with Copy and Recheck when `gh` is missing, cut to one line when
 *      it is long; Download and Recheck when there is no command; the login
 *      command when signed out; the reason and Recheck, with `gh` still said to
 *      be installed, when it did not say; two checks when it is ready.
 *   4. No button in the fold is ever Return's home.
 *   5. The fold is closed again on the next visit.
 *
 * Reached through Tug ▸ Configure Tug… as `at0440` is, and read in the overlay
 * page (`overlay-fixture.ts`). Each state is a `gh_result` given there in the
 * real probe's place.
 *
 * Gating: `describe.skipIf(!SHOULD_RUN)`.
 *
 * @covers tugdeck/src/components/chrome/configure-tug.tsx
 * @covers tugdeck/src/components/chrome/configure-tug-copy.ts
 * @covers tugdeck/src/components/chrome/gh-setup-rows.tsx
 * @covers tugdeck/src/components/chrome/setup-command.tsx
 * @covers tugdeck/src/components/chrome/setup-command.css
 * @covers tugdeck/src/components/tugways/tug-wizard.tsx
 * @covers tugdeck/src/components/tugways/tug-wizard.css
 * @covers tugdeck/src/lib/gh-setup-store.ts
 * @covers tugdeck/src/lib/gh-view.ts
 * @covers tugrust/crates/tugcast/src/feeds/gh_setup.rs
 */

import { describe, expect, test } from "bun:test";
import { launchTugApp, note } from "./_harness";
import { expectRoom, rowRooms } from "./configure-tug-fixture";
import { overlayReady } from "./overlay-fixture";

const SHOULD_RUN = process.env.TUGAPP_APP_TEST === "1";
const TEST_TIMEOUT_MS = 120_000;

const SID = "at1012-configure-tug-github-fold";
const SETUP = '[data-slot="configure-tug"]';
const HEADING = `${SETUP} [data-slot="tug-fold-header"]`;
const DONE = `${SETUP} .tug-alert-actions [data-slot="tug-push-button"]`;
const row = (key: string): string => `${SETUP} .configure-tug-step[data-step-key="${key}"]`;

const LONG_COMMAND =
  "mkdir -p ~/.local/bin && curl -fsSL https://github.com/cli/cli/releases/download/v2.108.0/gh_2.108.0_macOS_arm64.zip | tar -xf - -C ~/.local/bin --strip-components 2 '*/bin/gh' && chmod +x ~/.local/bin/gh";
const NO_GH = { state: "missing", offer: null, download: null, version: null, versionAsked: true };
const GH = { path: "/Users/a/.local/bin/gh", offer: null, download: null, version: "2.108.0", versionAsked: false };

interface RowRead {
  state: string;
  label: string;
  detail: string;
  command: string | null;
  buttons: string[];
}

interface FoldRead {
  expanded: string | null;
  install: RowRead | null;
  login: RowRead | null;
  ringed: number;
}

const READ_FOLD = `(function () {
  function read(selector) {
    var node = document.querySelector(selector);
    if (node === null) return null;
    var command = node.querySelector(".setup-command-text");
    var detail = node.querySelector(".tug-step-row-detail");
    return {
      state: node.getAttribute("data-state"),
      label: node.querySelector(".tug-step-row-label").textContent,
      detail: detail === null ? "" : detail.textContent,
      command: command === null ? null : command.textContent,
      buttons: Array.from(node.querySelectorAll('[data-slot="tug-push-button"]')).map(function (b) { return b.textContent.trim(); }),
    };
  }
  return {
    expanded: document.querySelector(${JSON.stringify(HEADING)}).getAttribute("aria-expanded"),
    install: read(${JSON.stringify(row("gh-install"))}),
    login: read(${JSON.stringify(row("gh-login"))}),
    ringed: document.querySelectorAll(${JSON.stringify(`${SETUP} .tug-wizard-fold [data-default-ring]`)}).length,
  };
})()`;

const STATES: { name: string; payload: Record<string, unknown>; install: RowRead; login: RowRead }[] = [
  {
    name: "missing, with Homebrew",
    payload: { ...NO_GH, offer: "brew install gh" },
    install: {
      state: "active",
      label: "Install the GitHub CLI",
      detail: "Run in a terminal:",
      command: "brew install gh",
      buttons: ["Recheck"],
    },
    login: { state: "pending", label: "Log in to GitHub", detail: "", command: null, buttons: [] },
  },
  {
    name: "missing, with GitHub's own line",
    payload: { ...NO_GH, offer: LONG_COMMAND },
    install: {
      state: "active",
      label: "Install the GitHub CLI",
      detail: "Run in a terminal:",
      command: LONG_COMMAND,
      buttons: ["Recheck"],
    },
    login: { state: "pending", label: "Log in to GitHub", detail: "", command: null, buttons: [] },
  },
  {
    name: "missing, with no command",
    payload: { ...NO_GH, download: "https://example.com/install" },
    install: {
      state: "active",
      label: "Install the GitHub CLI",
      detail: "From GitHub",
      command: null,
      buttons: ["Recheck", "Download"],
    },
    login: { state: "pending", label: "Log in to GitHub", detail: "", command: null, buttons: [] },
  },
  {
    name: "signed out",
    payload: { ...GH, state: "signedOut", detail: "not logged in", offer: `${GH.path} auth login` },
    install: { state: "done", label: "GitHub CLI installed", detail: "Version 2.108.0", command: null, buttons: [] },
    login: {
      state: "active",
      label: "Log in to GitHub",
      detail: "Run in a terminal:",
      command: `${GH.path} auth login`,
      buttons: ["Recheck"],
    },
  },
  {
    name: "unknown",
    payload: {
      ...GH,
      state: "unknown",
      detail: "check your internet connection or https://githubstatus.com, then ask gh auth status again",
    },
    install: { state: "done", label: "GitHub CLI installed", detail: "Version 2.108.0", command: null, buttons: [] },
    login: {
      state: "error",
      label: "Couldn’t check your GitHub login",
      detail: "check your internet connection or https://githubstatus.com, then ask gh auth status again",
      command: null,
      buttons: ["Recheck"],
    },
  },
  {
    name: "ready",
    payload: { ...GH, state: "signedIn", account: "octo" },
    install: { state: "done", label: "GitHub CLI installed", detail: "Version 2.108.0", command: null, buttons: [] },
    login: { state: "done", label: "Logged in to GitHub", detail: "octo", command: null, buttons: [] },
  },
];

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

describe.skipIf(!SHOULD_RUN)("AT1012: Configure Tug's GitHub fold", () => {
  test(
    "closed on every visit; open, each state shows what fixes it",
    async () => {
      const app = await launchTugApp({ testName: SID });
      try {
        await app.seedDeckState({ state: deckShape(), focusCardId: "A" });
        await app.waitForCondition<boolean>(
          `(typeof window.__tug !== "undefined") && window.__tug.assertHostRootRegistered("A")`,
        );
        await app.bindSession("A", { tugSessionId: SID });
        const overlay = await overlayReady(app);
        const openWizard = async (): Promise<void> => {
          await app.evalJS<null>(`(window.__tug.dispatchControlAction("configure-tug", {}), null)`);
          await overlay.waitForCondition<boolean>(`document.querySelector(${JSON.stringify(HEADING)}) !== null`, {
            timeoutMs: 8000,
          });
        };

        // ---- 1. Closed, then opened by a press ------------------------------
        await openWizard();
        const closed = await overlay.evalJS<FoldRead>(READ_FOLD);
        expect(closed, "closed, with no rows").toEqual({ expanded: "false", install: null, login: null, ringed: 0 });
        await overlay.evalJS<null>(
          `(document.querySelector(${JSON.stringify(HEADING)}).scrollIntoView({ block: "nearest" }), null)`,
        );
        await overlay.nativeClickAtElement(HEADING);
        await overlay.waitForCondition<boolean>(
          `document.querySelector(${JSON.stringify(row("gh-login"))}) !== null`,
          { timeoutMs: 5000 },
        );
        const inView = await overlay.evalJS<{ row: number; list: number }>(`({
          row: document.querySelector(${JSON.stringify(row("gh-login"))}).getBoundingClientRect().bottom,
          list: document.querySelector(${JSON.stringify(`${SETUP} .configure-tug-steps`)}).getBoundingClientRect().bottom,
        })`);
        expect(inView.row, "the opened rows are in view").toBeLessThanOrEqual(inView.list + 1);

        // ---- 2. The real probe ----------------------------------------------
        await overlay.waitForCondition<boolean>(
          `document.querySelector(${JSON.stringify(row("gh-install"))}).getAttribute("data-state") !== "busy"`,
          { timeoutMs: 15_000 },
        );
        const real = await overlay.evalJS<FoldRead>(READ_FOLD);
        note(`at1012 this machine's gh: ${real.install?.label} / ${real.login?.label} (${real.login?.state})`);
        expect(real.install?.label, "tugcast answered").toMatch(/^(GitHub CLI installed|Install the GitHub CLI)$/);

        // ---- 3 and 4. Each state --------------------------------------------
        for (const { name, payload, install, login } of STATES) {
          await overlay.evalJS<null>(`(window.tugdeck.lab.answer("gh_result", ${JSON.stringify(payload)}), null)`);
          await overlay.waitForCondition<boolean>(
            `(function () { var f = ${READ_FOLD}; return f.install.command === ${JSON.stringify(install.command)}
              && f.install.detail === ${JSON.stringify(install.detail)} && f.login.label === ${JSON.stringify(login.label)}
              && f.login.state === ${JSON.stringify(login.state)}; })()`,
            { timeoutMs: 5000 },
          );
          expect(await overlay.evalJS<FoldRead>(READ_FOLD), name).toEqual({
            expanded: "true",
            install,
            login,
            ringed: 0,
          });
          expectRoom(await rowRooms(overlay), name);
          if (install.command === LONG_COMMAND) {
            const cut = await overlay.evalJS<{ lines: number; clipped: boolean }>(`(function () {
              var text = document.querySelector(${JSON.stringify(`${row("gh-install")} .setup-command-text`)});
              var line = parseFloat(getComputedStyle(text).fontSize) * 2;
              return { lines: text.offsetHeight < line ? 1 : 2, clipped: text.scrollWidth > text.clientWidth };
            })()`);
            expect(cut, "a long command is one line, cut").toEqual({ lines: 1, clipped: true });
          }
        }

        // ---- 5. Closed on the next visit ------------------------------------
        await overlay.nativeClickAtElement(DONE);
        await overlay.waitForCondition<boolean>(`document.querySelector(${JSON.stringify(SETUP)}) === null`, {
          timeoutMs: 5000,
        });
        await openWizard();
        expect((await overlay.evalJS<FoldRead>(READ_FOLD)).expanded, "closed again").toBe("false");
      } catch (err) {
        process.stderr.write(`\n[${SID}] log tail:\n${app.tailLog(200)}\n`);
        throw err;
      } finally {
        await app.close();
      }
    },
    TEST_TIMEOUT_MS,
  );
});
