/**
 * setup-folder-fixture.ts — Configure Tug as a new user meets it, from the
 * project directory row to the first session.
 *
 * The launch keeps setup live over a fresh tugbank, so the wizard claims the
 * app as on a first run, and the deck starts with no card on it. The rows
 * above are settled by the machine's own Claude Code and login, which these
 * tests need. Getting Started is marked seen, so the one card setup opens is
 * the session's.
 */

import { expect } from "bun:test";

import { launchTugApp, type App, type BodyApp } from "./_harness";
import { mkSeededTugbank, rmTempTugbank } from "./_harness/tugbank-helpers";
import { overlayReady } from "./overlay-fixture";

const WAIT = { timeoutMs: 10_000 };

export const SETUP = '[data-slot="configure-tug"]';
const ROW = `${SETUP} .configure-tug-step[data-step-key="project-dir"]`;
const OPEN_ROW = `${SETUP} .configure-tug-step[data-step-key="open"]`;
export const FOLDER_FIELD = `${ROW} input`;
export const CHOOSE = '[data-testid="project-dir-choose"]';
export const START = '[data-testid="open-cta"]';
export const FOLDER_INFO_BUTTON = `${ROW} [data-testid="configure-tug-info-button"]`;
export const FOLDER_INFO = '[data-testid="configure-tug-info"]';
export const answerButton = (kind: "project" | "projects"): string =>
  `${ROW} [data-slot="tug-radio-item"][data-radio-value="${kind}"]`;

/** The project directory row, and the detail of the Start row under it. */
export interface FolderRow {
  state: string | null;
  detail: string | null;
  /** The question's answers and which is picked; null when it is not asked. */
  question: { label: string; picked: boolean }[] | null;
  chooseDisabled: boolean | null;
  startState: string | null;
  startDetail: string | null;
}

const FOLDER_ROW = `(function () {
  var row = document.querySelector(${JSON.stringify(ROW)});
  var start = document.querySelector(${JSON.stringify(OPEN_ROW)});
  if (row === null || start === null) return null;
  var detail = function (r) {
    var d = r.querySelector(".tug-step-row-detail");
    return d === null ? null : d.textContent.trim();
  };
  var question = row.querySelector('[data-testid="project-dir-question"]');
  var choose = row.querySelector(${JSON.stringify(CHOOSE)});
  return {
    state: row.getAttribute("data-state"),
    detail: detail(row),
    question: question === null ? null
      : Array.from(question.querySelectorAll('[data-slot="tug-radio-item"]')).map(function (b) {
          return { label: b.textContent.trim(), picked: b.getAttribute("data-state") === "checked" };
        }),
    chooseDisabled: choose === null ? null : choose.disabled,
    startState: start.getAttribute("data-state"),
    startDetail: detail(start),
  };
})()`;

/** Wait until the row reads exactly `want` in the fields it names. */
export async function folderRowReads(overlay: BodyApp, want: Partial<FolderRow>, when: string): Promise<FolderRow> {
  const deadline = Date.now() + WAIT.timeoutMs;
  let row: FolderRow | null = null;
  for (;;) {
    row = await overlay.evalJS<FolderRow | null>(FOLDER_ROW);
    const now = row;
    if (now !== null && Bun.deepEquals({ ...now, ...want }, now)) return now;
    if (Date.now() > deadline) break;
    await Bun.sleep(100);
  }
  expect(row, when).toMatchObject(want);
  throw new Error(`${when}: unreachable`);
}

/** Put `path` in the project directory's field, in place of what it held. */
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

/** Launch into setup, run `body`, and clean up after it. */
export async function inSetup(
  testName: string,
  folder: string | null,
  body: (app: App, overlay: BodyApp, tugbank: string) => Promise<void>,
): Promise<void> {
  const tugbank = mkSeededTugbank([
    { domain: "dev.tugapp.app", key: "getting-started-seen", type: "bool", value: "true" },
    ...(folder === null
      ? []
      : [{ domain: "dev.tugapp.app", key: "default-project-path", type: "string" as const, value: folder }]),
  ]);
  const app = await launchTugApp({ testName, keepSetup: true, env: { TUGBANK_PATH: tugbank } });
  try {
    await body(app, await overlayReady(app), tugbank);
  } catch (err) {
    const tail = app.tailLog(200);
    if (tail !== "") process.stderr.write(`\n[${testName}] log tail:\n${tail}\n`);
    throw err;
  } finally {
    await app.close();
    rmTempTugbank(tugbank);
  }
}

/** Press Start and resolve with the one Session card it opens. */
export async function startSession(app: App, overlay: BodyApp): Promise<{ cardId: string; body: BodyApp }> {
  await overlay.nativeClickAtElement(START);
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
