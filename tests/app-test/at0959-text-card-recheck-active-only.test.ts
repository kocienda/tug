/**
 * at0959-text-card-recheck-active-only.test.ts — when the app comes forward,
 * only the active Text card rechecks its file against the disk; a background
 * card with unsaved edits leaves the disk alone until it is brought forward.
 *
 * Every card's page hears the app's moments. A recheck of an `editing`
 * buffer runs the merge, which can raise a conflict sheet, so a recheck on a
 * card the user is not looking at would merge or ask about a file they never
 * returned to. The window `focus` listener the card used before reached only
 * the focused page; this gates the same reach on the deck's active card.
 *
 * Two Text cards in two panes, both with unsaved typing, card B active. The
 * app resigns and comes back, and each card's page records the moment it
 * heard (`text-card-activation`) with whether it rechecked: B rechecks and A
 * does not. Restoring the old ungated recheck turns A's reading true.
 *
 * @covers tugdeck/src/components/tugways/cards/text-card.tsx
 * @covers tugdeck/src/lib/card-environment.ts
 */

import { describe, expect, test } from "bun:test";

import { launchTugApp, note, type App, type BodyApp } from "./_harness";
import { waitForBodyReady } from "./_harness/card-reach";
import { mkTextFixture } from "./_harness/fixtures";
import {
  FIXTURE_CONTENT,
  FIXTURE_LINES,
  SHOULD_RUN,
  TEST_TIMEOUT_MS,
  deckShapeTwoPanes,
  rmFixture,
  seedTwoTextCards,
} from "./text-card-disk-sync-fixture";

const editorIn = (cardId: string) => `[data-card-id="${cardId}"] [data-slot="tug-text-card-editor"] .cm-content`;

async function editorShowing(body: BodyApp, cardId: string): Promise<void> {
  await body.waitForCondition<boolean>(
    `(function(){
      var el = document.querySelector(${JSON.stringify(editorIn(cardId))});
      return el !== null && el.innerText.indexOf(${JSON.stringify(FIXTURE_LINES[0])}) !== -1;
    })()`,
    { timeoutMs: 8_000 },
  );
}

/** Type through CM6's input pipeline, as the at0602 fixture does. */
async function typeInto(body: BodyApp, cardId: string, text: string): Promise<void> {
  const ok = await body.evalJS<boolean>(`(function(){
    var el = document.querySelector(${JSON.stringify(editorIn(cardId))});
    if (!el) return false;
    el.focus();
    return document.execCommand("insertText", false, ${JSON.stringify(text)});
  })()`);
  expect(ok, `typing reached card ${cardId}`).toBe(true);
}

interface Activation {
  kind: "text-card-activation";
  cardId: string;
  moment: string;
  rechecks: boolean;
}

/** The app-active readings a card's page recorded since `mark`. */
async function appActive(body: BodyApp, mark: number): Promise<Activation[]> {
  const events = await body.getDeckTrace({ since: mark });
  return (events as readonly unknown[] as readonly Activation[]).filter(
    (e) => e.kind === "text-card-activation" && e.moment === "app-active",
  );
}

async function waitForAppActive(body: BodyApp, mark: number, cardId: string): Promise<Activation> {
  await body.waitForCondition<boolean>(
    `window.__deckTrace.since(${mark}).some(function (e) {
      return e.kind === "text-card-activation" && e.cardId === ${JSON.stringify(cardId)} && e.moment === "app-active";
    })`,
    { timeoutMs: 5_000 },
  );
  return (await appActive(body, mark))[0]!;
}

async function waitForKeyCard(app: App, cardId: string): Promise<void> {
  await app.waitForCondition<boolean>(`window.__tug.getActiveCardId() === ${JSON.stringify(cardId)}`, {
    timeoutMs: 4_000,
  });
}

describe.skipIf(!SHOULD_RUN)("AT0959: the app coming forward rechecks only the active Text card", () => {
  test(
    "a background editing card does not recheck; the active one does",
    async () => {
      const a = mkTextFixture("at0959-a-", FIXTURE_CONTENT, { realpath: true });
      const b = mkTextFixture("at0959-b-", FIXTURE_CONTENT, { realpath: true });
      const app = await launchTugApp({ testName: "at0959-text-card-recheck-active-only" });
      const readings: Record<string, unknown> = {};
      try {
        await seedTwoTextCards(app, deckShapeTwoPanes(), a.file, b.file, "B", "manual");
        const bodyA = await waitForBodyReady(app, "A");
        const bodyB = await waitForBodyReady(app, "B");
        await editorShowing(bodyA, "A");
        await editorShowing(bodyB, "B");

        // Both buffers dirty, so each would take the merge path; B is the
        // card the user is in when the app goes to the back.
        await typeInto(bodyA, "A", "BACKGROUND TYPING ");
        await bodyB.nativeClickAtElement(editorIn("B"));
        await waitForKeyCard(app, "B");
        await typeInto(bodyB, "B", "ACTIVE TYPING ");
        await waitForKeyCard(app, "B");

        const markA = await bodyA.markDeckTrace();
        const markB = await bodyB.markDeckTrace();
        await app.simulateAppResign();
        await app.simulateAppBecomeActive();

        const heardB = await waitForAppActive(bodyB, markB, "B");
        const heardA = await waitForAppActive(bodyA, markA, "A");
        readings.A = heardA;
        readings.B = heardB;
        note("app-active readings", readings);
        expect(heardB.rechecks, "the active card rechecks the disk").toBe(true);
        expect(heardA.rechecks, "the background card leaves the disk alone").toBe(false);
      } catch (err) {
        note("app-active readings (to the failure)", readings);
        throw err;
      } finally {
        await app.close();
        rmFixture(a.dir);
        rmFixture(b.dir);
      }
    },
    TEST_TIMEOUT_MS,
  );
});
