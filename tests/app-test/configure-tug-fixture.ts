/**
 * configure-tug-fixture.ts — Configure Tug, opened, read and pressed.
 *
 * Every selector of the panel is here, so a change to its markup is one edit.
 * A test names a section, a line or a button and says what it reads; the whole
 * panel is one reading ({@link readPanel}), and {@link panelReads} waits until
 * the parts a test names are as it says.
 *
 * The panel is drawn in the overlay page (`overlay-fixture.ts`), and a frame a
 * test gives is given there, where the panel's stores hear tugcast. Setup never
 * raises itself under the harness, so a test opens the panel as the menu item
 * does ({@link openPanel}).
 *
 * **Never press `claude-logout-confirm`**: it logs the test machine out.
 *
 * Not a test: no `describe` here.
 */

import { expect } from "bun:test";
import { mkdirSync, realpathSync } from "node:fs";
import { join } from "node:path";

import { launchTugApp, type App, type BodyApp } from "./_harness";
import { testTmpDir } from "./_harness/test-cleanup";
import { mkSeededTugbank, rmTempTugbank, type TugbankSeed } from "./_harness/tugbank-helpers";
import type { LaunchTugAppOptions } from "./_harness/types";
import { overlayReady } from "./overlay-fixture";

// ---- Where things are ----

export type GroupId = "ai" | "projects" | "git";
export type SectionId = "claude" | "codex" | "projects" | "git" | "github" | "gitlab";

export const SETUP = '[data-slot="configure-tug"]';
/** The part of the panel that scrolls. */
export const SCROLLER = `${SETUP} .configure-tug-body`;
export const section = (id: SectionId): string => `${SETUP} [data-section="${id}"]`;
export const fact = (id: string): string => `${SETUP} [data-fact="${id}"]`;
export const groupHeader = (id: GroupId): string => `${SETUP} [data-accordion-value="${id}"]`;
/** Anything in the panel with a test id; its buttons, mostly. */
export const part = (testId: string): string => `${SETUP} [data-testid="${testId}"]`;
export const DONE = part("configure-tug-done");
export const START = part("configure-tug-start");

export const present = (selector: string): string =>
  `document.querySelector(${JSON.stringify(selector)}) !== null`;

/** The panel is gone, and the host has let the window go. */
export const PANEL_GONE = `(!(${present(SETUP)}) && document.documentElement.getAttribute("data-overlay-claim-state") !== "all")`;

// ---- What it says ----

export interface FactRead {
  detail: string;
  /** The command it asks the user to run. */
  command: string | null;
  buttons: string[];
}

export interface SectionRead {
  /** Its lines' ids, top to bottom. */
  lines: string[];
  /** `needs`, `busy`, `done` or `off`. */
  state: string;
  description: string;
  /** What it says of a logout: the question, or what one came to. */
  logout: string | null;
  facts: Record<string, FactRead>;
  /** Its button row. */
  footer: string[];
}

export interface PanelRead {
  open: string[];
  /** The ids of the sections on show, top to bottom. */
  shown: string[];
  /** Each group header's badges, by section. */
  badges: Record<string, string>;
  /** The sections on show, by id. */
  sections: Record<string, SectionRead>;
  /** The footer's line. */
  needed: string;
  leave: { label: string; disabled: boolean };
  /**
   * The test ids of the buttons that wear the double ring. While the keyboard is
   * itself on a button there is none: Return presses that one.
   */
  rings: string[];
  /** The control the keyboard is on, while it is in use: its test id, or its slot when it has none. */
  keyboard: string | null;
}

const READ_PANEL = `(function () {
  var panel = document.querySelector(${JSON.stringify(SETUP)});
  if (panel === null) return null;
  var all = function (root, selector) { return Array.from(root.querySelectorAll(selector)); };
  var words = function (node) { return node === null ? "" : node.textContent.trim(); };
  var BUTTON = '[data-slot="tug-push-button"]';
  var byId = function (nodes, id, read) {
    var out = {};
    nodes.forEach(function (n) { out[id(n)] = read(n); });
    return out;
  };
  var command = function (root) {
    var node = root.querySelector(".setup-command-text");
    return node === null ? null : node.textContent;
  };
  var leave = panel.querySelector('[data-testid="configure-tug-done"], [data-testid="configure-tug-start"]');
  var keyboard = panel.querySelector("[data-key-view-kbd]");
  return {
    open: all(panel, '[data-accordion-value][data-state="open"]').map(function (h) {
      return h.getAttribute("data-accordion-value");
    }),
    shown: all(panel, "[data-section]").map(function (s) { return s.getAttribute("data-section"); }),
    badges: byId(all(panel, '[data-testid^="configure-tug-standing-"]'), function (b) {
      return b.getAttribute("data-testid").slice("configure-tug-standing-".length);
    }, words),
    sections: byId(all(panel, "[data-section]"), function (s) { return s.getAttribute("data-section"); }, function (s) {
      var logout = s.querySelector('[data-testid$="-logout-words"]');
      return {
        lines: all(s, "[data-fact]").map(function (f) { return f.getAttribute("data-fact"); }),
        state: s.getAttribute("data-state"),
        description: words(s.querySelector(".tug-sheet-description")),
        logout: logout === null ? null : words(logout.firstElementChild),
        facts: byId(all(s, "[data-fact]"), function (f) { return f.getAttribute("data-fact"); }, function (f) {
          return {
            detail: words(f.querySelector(".configure-tug-fact-detail")),
            command: command(f),
            buttons: all(f, BUTTON).map(words),
          };
        }),
        footer: all(s, BUTTON).filter(function (b) {
          return b.closest('[data-fact], [data-testid$="-logout-words"]') === null;
        }).map(words),
      };
    }),
    needed: words(panel.querySelector('[data-testid="configure-tug-status"]')),
    leave: { label: words(leave), disabled: leave.disabled },
    rings: all(panel, "[data-default-ring]").map(function (b) { return b.getAttribute("data-testid"); }),
    keyboard: keyboard === null ? null : keyboard.getAttribute("data-testid") || keyboard.getAttribute("data-slot"),
  };
})()`;

export async function readPanel(overlay: BodyApp): Promise<PanelRead> {
  const read = await overlay.evalJS<PanelRead | null>(READ_PANEL);
  if (read === null) throw new Error("Configure Tug is not up");
  return read;
}

/** The parts of the panel a test has something to say about, each a value or an `expect` matcher. */
export type PanelWant = {
  [K in keyof PanelRead]?: K extends "sections"
    ? Record<
        string,
        { [F in keyof SectionRead]?: F extends "facts" ? Record<string, { [P in keyof FactRead]?: unknown }> : unknown }
      >
    : unknown;
};

/** The parts of `read` that `want` names, copied: matching writes the matchers it is given into what it matched. */
function named(read: unknown, want: unknown): unknown {
  const plain = (v: unknown): v is Record<string, unknown> =>
    typeof v === "object" && v !== null && Object.getPrototypeOf(v) === Object.prototype;
  if (!plain(read) || !plain(want)) return structuredClone(read);
  return Object.fromEntries(Object.entries(want).map(([key, part]) => [key, named(read[key], part)]));
}

/** Wait until the panel reads as `want`, and answer the whole reading. */
export async function panelReads(
  overlay: BodyApp,
  want: PanelWant,
  when: string,
  timeoutMs = 8_000,
): Promise<PanelRead> {
  const deadline = Date.now() + timeoutMs;
  for (;;) {
    const read = await overlay.evalJS<PanelRead | null>(READ_PANEL);
    try {
      expect(named(read, want), when).toEqual(want);
      return read as PanelRead;
    } catch (mismatch) {
      if (Date.now() > deadline) throw mismatch;
    }
    await Bun.sleep(100);
  }
}

// ---- What a test does to it ----

/** A press waits for whatever is moving; a fold and the panel's rise are well under this. */
const STILL = { timeoutMs: 5_000 };

/** Bring `selector` into the scroller's view, wait until nothing moves it, and click it. */
export async function press(overlay: BodyApp, selector: string): Promise<void> {
  const node = `document.querySelector(${JSON.stringify(selector)})`;
  await overlay.waitForCondition<boolean>(
    `(function () {
      var node = ${node};
      if (node === null) return false;
      var moving = document.querySelector(${JSON.stringify(SETUP)}).getAnimations({ subtree: true }).some(function (a) {
        return a.playState === "running" && a.effect !== null && a.effect.getComputedTiming().iterations !== Infinity;
      });
      if (moving) return false;
      node.scrollIntoView({ block: "nearest" });
      var r = node.getBoundingClientRect();
      var hit = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
      return hit !== null && node.contains(hit);
    })()`,
    STILL,
  );
  await overlay.nativeClickAtElement(selector);
}

/** Unfold `group`, if it is folded. */
export async function openGroup(overlay: BodyApp, group: GroupId): Promise<void> {
  if ((await readPanel(overlay)).open.includes(group)) return;
  await press(overlay, groupHeader(group));
  await panelReads(overlay, { open: expect.arrayContaining([group]) }, `${group} opens`);
}

/** Fold `group`, if it is open. */
export async function foldGroup(overlay: BodyApp, group: GroupId): Promise<void> {
  if (!(await readPanel(overlay)).open.includes(group)) return;
  await press(overlay, groupHeader(group));
  await panelReads(overlay, { open: expect.not.arrayContaining([group]) }, `${group} folds`);
}

/** Wait until the panel is up and a press can reach it. */
export async function panelUp(overlay: BodyApp): Promise<void> {
  await overlay.waitForCondition<boolean>(
    `${present(SETUP)} && document.documentElement.getAttribute("data-overlay-claim-state") === "all"`,
    { timeoutMs: 8_000 },
  );
}

/** Open the panel as Tug ▸ Configure Tug… does. */
export async function openPanel(app: App, overlay: BodyApp): Promise<void> {
  await app.evalJS<null>(`(window.__tug.dispatchControlAction("configure-tug", {}), null)`);
  await panelUp(overlay);
}

/** Press Done, which has to be ready, and wait for the panel to go. */
export async function pressDone(overlay: BodyApp): Promise<void> {
  await panelReads(overlay, { leave: { label: "Done", disabled: false } }, "Done is ready");
  await press(overlay, DONE);
  await overlay.waitForCondition<boolean>(PANEL_GONE, { timeoutMs: 8_000 });
}

/**
 * Give a CONTROL answer in the real probe's place, for good: tugcast's own
 * frames of that action are not heard from here on.
 */
export async function answer(overlay: BodyApp, action: string, payload: Record<string, unknown>): Promise<void> {
  await overlay.evalJS<null>(
    `(window.tugdeck.lab.answer(${JSON.stringify(action)}, ${JSON.stringify(payload)}), null)`,
  );
}

/** Give a CONTROL answer once; a real one that follows is still heard. */
export async function answerOnce(overlay: BodyApp, action: string, payload: Record<string, unknown>): Promise<void> {
  await overlay.evalJS<null>(
    `(window.tugdeck.lab.dispatch(${JSON.stringify(action)}, ${JSON.stringify(payload)}), null)`,
  );
}

/** A `host_tools_result` for a machine with no git, and for one with a git. */
export const NO_GIT = { gitVersion: null, gitPath: null, developerDir: null, gitFloor: "2.23", usable: false };
export const A_GIT = { ...NO_GIT, gitVersion: "2.50.1", gitPath: "/usr/bin/git", usable: true };

/** Answer the version check as a machine with this `codex` would. */
export async function codexIs(overlay: BodyApp, installed: string | null, command: string | null = null): Promise<void> {
  await answer(overlay, "codex_version_result", {
    installed,
    floor: "0.166.0",
    latest: "0.179.0",
    path: null,
    command,
  });
}

/** A `claude_auth_result` for someone logged in on a Claude Max plan. */
export const SUBSCRIPTION = {
  loggedIn: true,
  reason: null,
  email: "user@example.com",
  subscriptionType: "max",
  authMethod: "claude.ai",
  loginSource: "subscription",
  subscriptionStored: true,
  profile: null,
};

/** The Console profile {@link PROFILE_LOGIN} is logged in through. */
export const PROFILE = {
  name: "default",
  configDir: "/Users/user/.config/anthropic",
  authType: "user_oauth",
  organizationId: "org-1",
  workspaceId: "ws-1",
};

/** A `claude_auth_result` for a login the `ant` CLI holds, which Tug can't clear. */
export const PROFILE_LOGIN = {
  loggedIn: true,
  reason: null,
  email: null,
  authMethod: "oauth_token",
  loginSource: "console_profile",
  subscriptionStored: false,
  profile: PROFILE,
};

/** The projects folder's setting, as a tugbank seed. */
export const folderSeed = (path: string): TugbankSeed => ({
  domain: "dev.tugapp.app",
  key: "default-project-path",
  type: "string",
  value: path,
});

/** An optional tool's stored answer, as a tugbank seed. */
export const toolSeed = (tool: "codex" | "github" | "gitlab", inUse: boolean): TugbankSeed => ({
  domain: "dev.tugapp.tools",
  key: tool,
  type: "bool",
  value: String(inUse),
});

/** A folder that is a git repository, so it is one project. */
export function repositoryFolder(): string {
  const repo = realpathSync(testTmpDir("configure-tug-repo-"));
  mkdirSync(join(repo, ".git"));
  return repo;
}

/** One plain card, so the deck is a deck and nothing in it is in the way. */
const PLAIN_DECK = {
  cards: [{ id: "A", componentId: "gallery-input", title: "A", closable: true }],
  panes: [
    {
      id: "p1",
      position: { x: 60, y: 60 },
      size: { width: 900, height: 620 },
      cardIds: ["A"],
      activeCardId: "A",
      title: "",
      acceptsFamilies: ["maker"],
    },
  ],
  activePaneId: "p1",
  hasFocus: true,
};

/** Print the app's log tail when `run` throws, and always close the app. */
export async function withApp(testName: string, app: App, run: () => Promise<void>): Promise<void> {
  try {
    await run();
  } catch (err) {
    const tail = app.tailLog(200);
    if (tail !== "") process.stderr.write(`\n[${testName}] log tail:\n${tail}\n`);
    throw err;
  } finally {
    await app.close();
  }
}

/**
 * Launch a set-up Tug with a projects folder, open the panel, and run `body`
 * once Claude Code's own probe has answered. It needs a logged-in machine.
 */
export async function inPanel(
  testName: string,
  opts: {
    seeds?: readonly TugbankSeed[];
    launch?: Partial<LaunchTugAppOptions>;
    /** The deck, and what to do with it before the panel opens. */
    deck?: { state: unknown; ready?: (app: App) => Promise<void> };
  },
  body: (app: App, overlay: BodyApp) => Promise<void>,
): Promise<void> {
  const tugbank = mkSeededTugbank(opts.seeds ?? [folderSeed(repositoryFolder())]);
  const app = await launchTugApp({ ...opts.launch, testName, env: { ...opts.launch?.env, TUGBANK_PATH: tugbank } });
  try {
    await withApp(testName, app, async () => {
      await app.seedDeckState({ state: opts.deck?.state ?? PLAIN_DECK, focusCardId: "A" });
      await app.waitForCondition<boolean>(
        `(typeof window.__tug !== "undefined") && window.__tug.assertHostRootRegistered("A")`,
      );
      await opts.deck?.ready?.(app);
      const overlay = await overlayReady(app);
      await openPanel(app, overlay);
      await panelReads(
        overlay,
        { sections: { claude: { state: "done" } } },
        "Claude Code answers, on a machine that is logged in",
        30_000,
      );
      await body(app, overlay);
    });
  } finally {
    rmTempTugbank(tugbank);
  }
}

/** The end of a section's header: whether its mark says ready, and where the badge and the mark stand. */
export interface HeaderEnd {
  ready: boolean;
  /** Each box as left, top, width and height, measured from the section's own corner. */
  badge: number[];
  mark: number[];
}

export async function headerEnd(overlay: BodyApp, id: SectionId): Promise<HeaderEnd> {
  return overlay.evalJS<HeaderEnd>(`(function () {
    var section = document.querySelector(${JSON.stringify(section(id))});
    var corner = section.getBoundingClientRect();
    var mark = section.querySelector('[data-slot="configure-tug-ready"]');
    var box = function (node) {
      var r = node.getBoundingClientRect();
      return [r.left - corner.left, r.top - corner.top, r.width, r.height].map(function (n) {
        return Math.round(n * 10) / 10;
      });
    };
    return {
      ready: mark.getAttribute("data-ready") === "true",
      badge: box(mark.previousElementSibling),
      mark: box(mark),
    };
  })()`);
}

// ---- The room it keeps ----

/** The least a section keeps between what it holds and its frame, in layout px. */
export const SECTION_ROOM_PX = 10;

/** One section, measured in layout px. */
export interface SectionRoom {
  id: string;
  height: number;
  /** From the frame to the nearest thing it holds; negative when it spills. */
  above: number;
  below: number;
  before: number;
  after: number;
  /** The lines whose parts run into each other or are cut. */
  crowded: string[];
}

/**
 * Every section on show, top to bottom. What a section holds is every element
 * in it; a progress bar's moving parts are its own and are clipped by it. Rects
 * are divided by the section's own scale, so a zoomed deck reads the same.
 */
export async function sectionRooms(overlay: BodyApp): Promise<SectionRoom[]> {
  return overlay.evalJS<SectionRoom[]>(`(function () {
    var round = function (n) { return Math.round(n * 10) / 10; };
    var PROGRESS = '[data-slot="tug-progress-indicator"]';
    return Array.from(document.querySelectorAll(${JSON.stringify(`${SETUP} [data-section]`)})).map(function (section) {
      var box = section.getBoundingClientRect();
      var scale = box.height / section.offsetHeight;
      var top = Infinity, bottom = -Infinity, left = Infinity, right = -Infinity;
      section.querySelectorAll("*").forEach(function (el) {
        if (el.parentElement.closest(PROGRESS) !== null) return;
        var r = el.getBoundingClientRect();
        if (r.width <= 1 || r.height <= 1) return;
        top = Math.min(top, r.top);
        bottom = Math.max(bottom, r.bottom);
        left = Math.min(left, r.left);
        right = Math.max(right, r.right);
      });
      var crowded = [];
      section.querySelectorAll(".configure-tug-fact-line").forEach(function (line) {
        var parts = Array.from(line.children);
        var cut = parts.some(function (p) { return p.scrollWidth > p.clientWidth + 1; });
        var runsInto = parts.some(function (p, i) {
          return i > 0 && p.getBoundingClientRect().left < parts[i - 1].getBoundingClientRect().right - 0.5;
        });
        if (cut || runsInto) crowded.push(line.closest("[data-fact]").getAttribute("data-fact"));
      });
      return {
        id: section.getAttribute("data-section"),
        height: section.offsetHeight,
        above: round((top - box.top) / scale),
        below: round((box.bottom - bottom) / scale),
        before: round((left - box.left) / scale),
        after: round((box.right - right) / scale),
        crowded: crowded,
      };
    });
  })()`);
}

/** Assert every section keeps its room, naming the section and the state it was in. */
export function expectRoom(rooms: readonly SectionRoom[], state: string): void {
  expect(rooms.length, `${state}: there are sections on show`).toBeGreaterThan(0);
  for (const room of rooms) {
    const why = `${state}: ${room.id} (${room.height}px)`;
    for (const side of ["above", "below", "before", "after"] as const) {
      // Half a pixel is layout's own rounding.
      expect(room[side], `${why} keeps its room ${side}`).toBeGreaterThan(SECTION_ROOM_PX - 0.5);
    }
    expect(room.crowded, `${why} has lines that run together or are cut`).toEqual([]);
  }
}
