/**
 * at1043-folded-configurators.test.ts — folded, the cards that open on
 * controls say what they are on instead.
 *
 * Settings, Keyboard Shortcuts and DevTools stand beside a Session card.
 * Asserted with each folded:
 *
 *   1. The face fills the band, stands inside it, and holds no control.
 *   2. Settings shows the icon and the name of the section it is on.
 *   3. Keyboard Shortcuts counts the commands and the one the user changed.
 *   4. DevTools on Log shows the newest lines its filter lets through, one
 *      line each, and one logged while it is folded arrives.
 *   5. DevTools on Telemetry names the session it follows, on one line.
 *   6. The unfold puts each face away.
 *
 * @covers tugdeck/src/components/chrome/card-folded-line.tsx
 * @covers tugdeck/src/components/chrome/card-folded-line.css
 * @covers tugdeck/src/components/devtools/log-folded-face.tsx
 * @covers tugdeck/src/components/devtools/log-folded-face.css
 * @covers tugdeck/src/components/devtools/devtools-card-folded.ts
 * @covers tugdeck/src/components/devtools/log-inspector.tsx
 * @covers tugdeck/src/components/devtools/telemetry-inspector.tsx
 * @covers tugdeck/src/components/tugways/cards/settings-card.tsx
 * @covers tugdeck/src/components/tugways/cards/settings-keymap-body.tsx
 */

import { describe, expect, test } from "bun:test";

import { launchTugApp, note } from "./_harness";
import { sessionCardShape } from "./_harness/shapes";
import { mkTempTugbank, rmTempTugbank, seedTugbankForLaunch, tugbankWrite } from "./_harness/tugbank-helpers";

const SHOULD_RUN = process.env.TUGAPP_APP_TEST === "1";
const TEST_TIMEOUT_MS = 120_000;
const READ_MS = 6000;
const SID = "a7c0d1ea-0000-4000-8000-000000001043";

const CARDS = [
  { id: "settings", title: "Settings" },
  { id: "keyboard", title: "Keyboard Shortcuts" },
  { id: "devtools", title: "DevTools" },
] as const;
type Card = (typeof CARDS)[number]["id"];

/** A Session card, and the three in a column beside it. */
function deck() {
  const base = sessionCardShape({ width: 560, height: 640 });
  return {
    ...base,
    cards: [...base.cards, ...CARDS.map(({ id, title }) => ({ id, componentId: id, title, closable: true }))],
    panes: [
      ...base.panes,
      ...CARDS.map(({ id }, i) => ({
        id: `p-${id}`,
        position: { x: 760, y: 20 + i * 160 },
        size: { width: 680, height: 600 },
        cardIds: [id],
        activeCardId: id,
        title: "",
        acceptsFamilies: ["standard"],
      })),
    ],
  };
}

interface Face {
  shown: boolean;
  fills: boolean;
  outside: string[];
  controls: number;
  title: string | null;
  detail: string | null;
  icon: boolean;
  log: string[];
  /** Every row of the face is one line high. */
  tallest: number;
}

const READ_FACE = `(() => {
  const face = document.querySelector('[data-slot="card-folded-face"]');
  const band = document.querySelector(".tug-pane-content").getBoundingClientRect();
  const f = face.getBoundingClientRect();
  const labels = Array.from(face.querySelectorAll("label, .tug-badge"));
  const text = (slot) => face.querySelector('[data-slot="' + slot + '"]')?.textContent ?? null;
  return {
    shown: getComputedStyle(face).display !== "none",
    fills: Math.abs(f.width - band.width) < 1.5 && Math.abs(f.height - band.height) < 1.5,
    outside: labels.filter((el) => { const r = el.getBoundingClientRect();
      return r.left < band.left - 0.6 || r.right > band.right + 0.6 || r.top < band.top - 0.6 || r.bottom > band.bottom + 0.6;
    }).map((el) => el.textContent),
    controls: face.querySelectorAll("button, input, select, textarea, a, [tabindex]").length,
    title: text("card-folded-line-title"),
    detail: text("card-folded-line-detail"),
    icon: face.querySelector('[data-slot="card-folded-line-title"] svg, .tug-label-icon svg') !== null,
    log: Array.from(face.querySelectorAll('[data-slot="devlog-folded-message"]')).map((el) => el.textContent),
    tallest: Math.max(0, ...labels.map((el) => el.getBoundingClientRect().height)),
  };
})()`;

describe.skipIf(!SHOULD_RUN)("AT1043: folded Settings, Keyboard Shortcuts and DevTools", () => {
  test(
    "each says what it is on, and shows none of its controls",
    async () => {
      const tugbankPath = mkTempTugbank();
      seedTugbankForLaunch(tugbankPath);
      tugbankWrite(tugbankPath, "dev.tugapp.settings-card", "selectedSection", "string", "viewerCard");
      // One command with no chord, which is a change of the user's.
      tugbankWrite(tugbankPath, "dev.tugapp.keymap", "toggle-bullseye", "string", "[]");
      const app = await launchTugApp({
        testName: "at1043-folded-configurators",
        env: { TUGBANK_PATH: tugbankPath },
      });
      try {
        await app.seedDeckState({ state: deck(), focusCardId: "A" } as Parameters<typeof app.seedDeckState>[0]);
        await app.waitForCondition<boolean>(
          `(typeof window.__tug !== "undefined") && window.__tug.assertHostRootRegistered("A")`,
          { timeoutMs: 15_000 },
        );
        await app.bindSession("A", { tugSessionId: SID, sessionMode: "new" });
        const setFolded = async (id: Card, folded: boolean): Promise<void> => {
          await app.evalJS(
            `(window.__tug.dispatchControlAction("set-card-folded",{cardId:${JSON.stringify(id)},folded:${folded}}), null)`,
          );
          await app.body(id).waitForCondition<boolean>(
            `document.querySelector("[data-card-host]")?.getAttribute("data-card-fold") === ${folded ? '"settled"' : "null"} &&
             (document.querySelector(".tug-pane-content").clientHeight < 120) === ${folded}`,
            { timeoutMs: READ_MS },
          );
        };
        const read = async (id: Card): Promise<Face> => {
          const face = await app.body(id).evalJS<Face>(READ_FACE);
          note(`at1043 ${id}`, JSON.stringify(face));
          expect([face.shown, face.fills], `${id}: the face fills the band`).toEqual([true, true]);
          expect(face.outside, `${id}: all of it stands in the band`).toEqual([]);
          expect(face.controls, `${id}: nothing in it takes a press`).toBe(0);
          expect(face.tallest, `${id}: every row is one line`).toBeLessThan(30);
          return face;
        };
        const log = (messages: string[]): Promise<null> =>
          // card-dom: shell
          app.evalJS<null>(`(${JSON.stringify(messages)}.forEach(function (m) { window.tugDevLog.warn("at1043", m); }), null)`);

        await app.body("devtools").waitForCondition<boolean>(`document.querySelector(".devlog-text input") !== null`, { timeoutMs: READ_MS });
        // Raised from the Session card, which is then the card it follows.
        await app.dispatchControlAction("show-devtools");
        await app.waitForCondition<boolean>(`window.__tug.getActiveCardId() === "devtools"`, { timeoutMs: READ_MS });
        await app.body("devtools").nativeClickAtElement(".devlog-text input");
        await app.body("devtools").waitForCondition<boolean>(
          `document.activeElement === document.querySelector(".devlog-text input")`,
          { timeoutMs: READ_MS },
        );
        await app.nativeType("fold pick");
        const long = `fold pick 5 ${"runs on ".repeat(40)}`;
        await log(["fold pick 1", "fold pick 2", "another", "fold pick 3", "fold pick 4", long]);
        for (const { id } of CARDS) await setFolded(id, true);

        const settings = await read("settings");
        expect([settings.title, settings.icon, settings.detail]).toEqual(["Viewer Cards", true, null]);

        const keyboard = await read("keyboard");
        expect(keyboard.title).toMatch(/^\d{2,} commands$/);
        expect(keyboard.detail).toBe("1 shortcut changed");

        const lastLine = (message: string): string =>
          `Array.from(document.querySelectorAll('[data-slot="devlog-folded-message"]')).at(-1)?.textContent === ${JSON.stringify(message)}`;
        await app.body("devtools").waitForCondition<boolean>(lastLine(long), { timeoutMs: READ_MS });
        expect((await read("devtools")).log).toEqual(["fold pick 2", "fold pick 3", "fold pick 4", long]);
        await log(["fold pick 6"]);
        await app.body("devtools").waitForCondition<boolean>(lastLine("fold pick 6"), { timeoutMs: READ_MS });

        await setFolded("devtools", false);
        await app.body("devtools").nativeClickAtElement('[data-testid="devtools-card"] [data-tab-value="telemetry"]');
        await app.body("devtools").waitForCondition<boolean>(
          `(document.querySelector('[data-slot="card-folded-line-detail"]')?.textContent ?? "") !== ""`,
          { timeoutMs: READ_MS },
        );
        await setFolded("devtools", true);
        const telemetry = await read("devtools");
        expect(telemetry.log, "the log's face has gone with its tab").toEqual([]);
        expect(telemetry.title, "it names the session as its own card does").toMatch(/^[^:]+:\S+$/);
        expect(telemetry.detail).toMatch(/ · no turns yet$/);

        for (const { id } of CARDS) {
          await setFolded(id, false);
          expect((await app.body(id).evalJS<Face>(READ_FACE)).shown, `${id}: unfolded`).toBe(false);
        }
      } finally {
        await app.close();
        rmTempTugbank(tugbankPath);
      }
    },
    TEST_TIMEOUT_MS,
  );
});
