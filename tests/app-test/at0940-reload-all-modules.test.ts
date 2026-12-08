/**
 * at0940-reload-all-modules.test.ts — Maker ▸ Reload All Modules reloads
 * every page the window holds and keeps each card.
 *
 * The command is the one door to new interface code when Hot Module Reload
 * is off: the host purges WebKit's cache, reloads every card's body through
 * the path a scoped reload takes (each body writes its card's state first),
 * replaces the warm spare, and reloads the shell, whose reload replaces the
 * overlay page too. Under the harness Maker mode is off, so the command runs
 * no build and goes straight to the reload — the build half is the running
 * app's, read in a debug instance, not here.
 *
 * The reloaded shell restores each card the production way, from tugbank,
 * so the test runs with the deck's writes and its boot restore both on
 * (`persistInTestMode`, `restoreInTestMode`, into the test's own tugbank),
 * and each card's state is written there before launch, as a running app
 * saved it when the file was opened. With test mode's bypasses on, the
 * reloaded shell starts with no card state and opens each card empty.
 *
 * Scenario:
 *   1. Two Text cards in automatic save mode, each on its own scratch file;
 *      both bodies ready and painted. A sentinel is typed into card A, and
 *      the automatic save writes it to A's file.
 *   2. A marker global is planted in the shell page, in each body page, and
 *      in the overlay page (`deck-overlay`).
 *   3. `maker.reload` is performed as the real menu item.
 *   4. Every marker is gone — each page is a fresh document — every body is
 *      ready and painted again, and card A's editor shows its sentinel.
 *
 * Not reached: the warm spare has no card id, so no view verb evaluates in
 * it and its replacement cannot be told from here; it is read in the running
 * app instead.
 *
 * @covers tugapp/Sources/AppDelegate.swift
 * @covers tugapp/Sources/BodyViewController.swift
 * @covers tugapp/Sources/MenuBarBuilder.swift
 */

import { describe, expect, test } from "bun:test";
import * as fs from "node:fs";

import { launchTugApp, note, type App } from "./_harness";
import { mkTextFixture } from "./_harness/fixtures";
import { AUTOMATIC_SAVE_MODE, mkSeededTugbank, rmTempTugbank, tugbankWrite } from "./_harness/tugbank-helpers";
import { bodyOf, settleFor } from "./body-grounding/_bodies";

const SHOULD_RUN = process.env.TUGAPP_APP_TEST === "1";
const TEST_TIMEOUT_MS = 60_000;

const EDITOR = '[data-slot="tug-text-card-editor"] .cm-content';
const SENTINEL = "RELOAD-SENTINEL ";
const MARK = "__at0940Mark";
const OVERLAY = "deck-overlay";
const CARDS = ["A", "B"] as const;
/** The domain the deck keeps each card's state bag under, one key per card. */
const CARDSTATE_DOMAIN = "dev.tugapp.deck.cardstate";

const textCardState = (path: string) => ({ content: { path, anchor: { line: 1, ch: 0 }, scrollTop: 0 } });

function textPane(cardId: string, x: number): Record<string, unknown> {
  return {
    id: `p${cardId}`,
    position: { x, y: 60 },
    size: { width: 460, height: 380 },
    cardIds: [cardId],
    activeCardId: cardId,
    title: "",
    acceptsFamilies: ["standard"],
  };
}

const editorHas = (text: string) => `(function () {
  var el = document.querySelector(${JSON.stringify(EDITOR)});
  return el !== null && el.innerText.indexOf(${JSON.stringify(text)}) !== -1;
})()`;

const plant = `(window[${JSON.stringify(MARK)}] = "before", null)`;
const markOf = `(window[${JSON.stringify(MARK)}] === undefined ? null : window[${JSON.stringify(MARK)}])`;

/** Read a page's marker, answering "gone" while the page is mid-navigation and cannot answer. */
async function markGone(read: () => Promise<string | null>, timeoutMs: number): Promise<boolean> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    try {
      if ((await read()) === null) return true;
    } catch {
      // Mid-navigation: the page is being replaced; ask again.
    }
    await Bun.sleep(100);
  }
  return false;
}

async function waitReadyPainted(app: App, cardId: string): Promise<void> {
  const body = await settleFor(() => bodyOf(app, cardId), (b) => b !== null && b.state === "ready" && b.painted && b.visible, 15_000);
  expect(body?.state === "ready" && body.painted, `${cardId}: the body is ready and painted`).toBe(true);
}

describe.skipIf(!SHOULD_RUN)("at0940 — Reload All Modules", () => {
  test(
    "every page reloads, and each card comes back with its content",
    async () => {
      const tugbankPath = mkSeededTugbank([AUTOMATIC_SAVE_MODE]);
      const a = mkTextFixture("at0940-a-", "alpha\n", { name: "a.txt" });
      const b = mkTextFixture("at0940-b-", "bravo\n", { name: "b.txt" });
      // Each card's state as a running app holds it: saved when the file was
      // opened, long before any reload. A harness seed only fills the shell's
      // memory, which a shell reload drops.
      const cardStates = { A: textCardState(a.file), B: textCardState(b.file) };
      for (const [id, bag] of Object.entries(cardStates)) tugbankWrite(tugbankPath, CARDSTATE_DOMAIN, id, "json", JSON.stringify(bag));
      try {
        const app = await launchTugApp({ testName: "at0940-reload-all-modules", env: { TUGBANK_PATH: tugbankPath }, persistInTestMode: true, restoreInTestMode: true });
        try {
          await app.seedDeckState({
            state: {
              cards: CARDS.map((id) => ({ id, componentId: "text", title: "File", closable: true })),
              panes: [textPane("A", 40), textPane("B", 520)],
              activePaneId: "pA",
              hasFocus: true,
            },
            cardStates,
            focusCardId: "A",
          });
          for (const id of CARDS) await waitReadyPainted(app, id);
          await app.body("A").waitForCondition<boolean>(editorHas("alpha"), { timeoutMs: 15_000 });
          await app.body("B").waitForCondition<boolean>(editorHas("bravo"), { timeoutMs: 15_000 });

          // 1. A's content, written through the card's own save.
          const typed = await app.body("A").evalJS<boolean>(`(function () {
            var el = document.querySelector(${JSON.stringify(EDITOR)});
            if (el === null) return false;
            el.focus();
            return document.execCommand("insertText", false, ${JSON.stringify(SENTINEL)});
          })()`);
          expect(typed, "the sentinel is typed into card A").toBe(true);
          const saved = await settleFor(async () => fs.readFileSync(a.file, "utf8"), (text) => text.includes(SENTINEL), 10_000);
          expect(saved, "the automatic save writes the sentinel to A's file").toContain(SENTINEL);

          // 2. A marker in every page that can be reached.
          await app.evalJS<null>(plant);
          for (const id of CARDS) await app.body(id).evalJS<null>(plant);
          await app.body(OVERLAY).evalJS<null>(plant);
          expect(await app.evalJS<string | null>(markOf)).toBe("before");
          expect(await app.body(OVERLAY).evalJS<string | null>(markOf)).toBe("before");

          // 3. The real menu item.
          const performed = await app.performMenuItem("maker.reload");
          note("at0940 performMenuItem", JSON.stringify(performed));
          expect(performed.found && performed.performed, "maker.reload performs").toBe(true);

          // 4. Every page is a fresh document.
          expect(await markGone(() => app.evalJS<string | null>(markOf), 15_000), "the shell page reloaded").toBe(true);
          for (const id of CARDS) {
            expect(await markGone(() => app.body(id).evalJS<string | null>(markOf), 15_000), `${id}: its body reloaded`).toBe(true);
          }
          expect(await markGone(() => app.body(OVERLAY).evalJS<string | null>(markOf), 15_000), "a new overlay answers").toBe(true);

          // …and each card is back as it was.
          for (const id of CARDS) await waitReadyPainted(app, id);
          await app.body("A").waitForCondition<boolean>(editorHas(SENTINEL.trim()), { timeoutMs: 15_000 });
          await app.body("B").waitForCondition<boolean>(editorHas("bravo"), { timeoutMs: 15_000 });
        } finally {
          await app.close();
        }
      } finally {
        rmTempTugbank(tugbankPath);
        fs.rmSync(a.dir, { recursive: true, force: true });
        fs.rmSync(b.dir, { recursive: true, force: true });
      }
    },
    TEST_TIMEOUT_MS,
  );
});
