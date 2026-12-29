/**
 * setup-folder-fixture.ts — Configure Tug as a new user meets it, from the
 * projects folder to the first session.
 *
 * The launch keeps setup live over a fresh tugbank, so the panel claims the
 * app as on a first run, and the deck starts with no card on it. Claude Code
 * and git are settled by the machine's own, which these tests need. Getting
 * Started is marked seen, so the one card setup opens is the session's.
 *
 * The folders Tug suggests come from the real histories of the user running
 * the test, so a test reads the folder it stored or typed and never the list.
 *
 * Not a test: no `describe` here.
 */

import { expect } from "bun:test";

import { launchTugApp, type App, type BodyApp } from "./_harness";
import { mkSeededTugbank, rmTempTugbank } from "./_harness/tugbank-helpers";
import { folderSeed, panelUp, part, press, section, START, withApp } from "./configure-tug-fixture";
import { overlayReady } from "./overlay-fixture";

const PROJECTS = section("projects");
/** The choice that opens the path field, and the field. */
export const OTHER_FOLDER = `${PROJECTS} [data-radio-value="other"]`;
export const FOLDER_FIELD = `${PROJECTS} input`;
export const USE_FOLDER = part("projects-use");

/** The projects section, and what the panel's footer makes of it. */
export interface FolderRead {
  state: string | null;
  description: string | null;
  /** What Tug found in the folder that is picked, under its path. */
  found: string | null;
  /** What the choices come to. */
  outcome: string | null;
  /** Use This Folder is there and can be pressed. */
  canUse: boolean;
  needed: string;
  canStart: boolean;
}

const READ_FOLDER = `(function () {
  var projects = document.querySelector(${JSON.stringify(PROJECTS)});
  var start = document.querySelector(${JSON.stringify(START)});
  if (projects === null || start === null) return null;
  var words = function (node) { return node === null ? null : node.textContent.trim(); };
  var use = document.querySelector(${JSON.stringify(USE_FOLDER)});
  var place = projects.querySelector('[data-slot="tug-radio-item"][data-state="checked"] .configure-tug-place');
  return {
    state: projects.getAttribute("data-state"),
    description: words(projects.querySelector(".tug-sheet-description")),
    found: place === null ? null : words(place.lastElementChild),
    outcome: words(projects.querySelector('[data-testid="projects-outcome"]')),
    canUse: use !== null && !use.disabled,
    needed: words(document.querySelector(${JSON.stringify(part("configure-tug-status"))})),
    canStart: !start.disabled,
  };
})()`;

/** Wait until the section reads as `want` in the fields it names. */
export async function folderReads(overlay: BodyApp, want: Partial<FolderRead>, when: string): Promise<FolderRead> {
  const deadline = Date.now() + 15_000;
  for (;;) {
    const read = await overlay.evalJS<FolderRead | null>(READ_FOLDER);
    try {
      expect(read, when).toMatchObject(want);
      return read as FolderRead;
    } catch (mismatch) {
      if (Date.now() > deadline) throw mismatch;
    }
    await Bun.sleep(100);
  }
}

/** Put `path` in the field, in place of what it held. */
export async function typeFolder(overlay: BodyApp, path: string): Promise<void> {
  await overlay.focusElement(FOLDER_FIELD);
  await overlay.evalJS<null>(`(function () {
    var el = document.querySelector(${JSON.stringify(FOLDER_FIELD)});
    var setter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, "value").set;
    setter.call(el, ${JSON.stringify(path)});
    el.dispatchEvent(new Event("input", { bubbles: true }));
    return null;
  })()`);
}

/** Launch into setup, with `folder` stored when one is given, and run `body`. */
export async function inSetup(
  testName: string,
  folder: string | null,
  body: (app: App, overlay: BodyApp, tugbank: string) => Promise<void>,
): Promise<void> {
  const tugbank = mkSeededTugbank([
    { domain: "dev.tugapp.app", key: "getting-started-seen", type: "bool", value: "true" },
    ...(folder === null ? [] : [folderSeed(folder)]),
  ]);
  try {
    const app = await launchTugApp({ testName, keepSetup: true, env: { TUGBANK_PATH: tugbank } });
    await withApp(testName, app, async () => {
      const overlay = await overlayReady(app);
      await panelUp(overlay);
      await body(app, overlay, tugbank);
    });
  } finally {
    rmTempTugbank(tugbank);
  }
}

/** Press Start and resolve with the one Session card it opens. */
export async function startSession(app: App, overlay: BodyApp): Promise<{ cardId: string; body: BodyApp }> {
  await press(overlay, START);
  const deadline = Date.now() + 20_000;
  for (;;) {
    const cards = (await app.bodies()).filter((b) => b.componentId === "session" && b.cardId !== null);
    if (cards.length > 0) {
      expect(cards.length, "Start opens one session card").toBe(1);
      const cardId = cards[0]!.cardId as string;
      return { cardId, body: app.body(cardId) };
    }
    if (Date.now() > deadline) throw new Error("Start opened no session card");
    await Bun.sleep(100);
  }
}
