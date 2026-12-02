/**
 * at0926-bullseye-workspace-leave.test.ts — leaving a bullseyed card through
 * the Workspaces card starts no un-bullseye on the press.
 *
 * A Workspaces row fronts its card on the CLICK. Its press used to make the
 * Workspaces card the deck's first responder, and every first-responder flip
 * ends a bullseye, so the press armed the settle that walks the bullseyed pane
 * back to its arranged place — and the click then cut to another workspace
 * over it, or raised another card while it moved. A row that fronts something
 * now claims nothing on its press (`data-no-activate`), so the click is the
 * one focus change.
 *
 * Three legs, on one launch, every press a trusted native click on the row's
 * title in the Workspaces card's own page:
 *
 *   1. **Another workspace.** With A in bullseye, a click on C's row goes to
 *      the workspace holding C. Between the press and the switch's `"cut"`
 *      arm, no settle arm carries panes on a `"cross"` landing: nothing moved
 *      the leaving deck before the cut.
 *   2. **Back again.** The workspace left in bullseye comes back out of it
 *      (a record keeps no bullseye posture), with A standing where it stood
 *      before the bullseye, and no settle carries anything on the way in.
 *   3. **The same workspace.** With A in bullseye again, a click on B's row
 *      raises B, and exactly one settle carries the panes: the click's own,
 *      not a press's un-bullseye retargeted by the click's raise.
 *
 * @covers tugdeck/src/lib/activation-policy.ts
 * @covers tugdeck/src/body/body-publisher.ts
 * @covers tugdeck/src/components/cards/cards-card.tsx
 * @covers tugdeck/src/components/cards/cards-session-cell.tsx
 * @covers tugdeck/src/components/cards/cards-space-header.tsx
 * @covers tugdeck/src/components/cards/cards-row-slot.tsx
 */

import { describe, expect, test } from "bun:test";

import { launchTugApp, note, type App } from "./_harness";
import { kindBody } from "./_harness/card-reach";
import {
  mkTempTugbank,
  rmTempTugbank,
  seedTugbankForLaunch,
  tugbankWrite,
} from "./_harness/tugbank-helpers";

const SHOULD_RUN = process.env.TUGAPP_APP_TEST === "1";
const TEST_TIMEOUT_MS = 120_000;

const HOME = "at0926-home";
const AWAY = "at0926-away";
/** Long enough for a settle to finish and the switch epoch to close. */
const AFTER_LAND_MS = 700;

const wait = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms));

function slotted(id: string, cardId: string, slot: number): Record<string, unknown> {
  return {
    id,
    position: { x: 40 + slot * 420, y: 40 },
    size: { width: 400, height: 400 },
    cardIds: [cardId],
    activeCardId: cardId,
    title: "",
    acceptsFamilies: ["maker"],
    slot,
  };
}

function hello(id: string): Record<string, unknown> {
  return { id, componentId: "hello", title: `Card ${id}`, closable: true };
}

/** HOME holds A and B side by side under three-up; AWAY holds C. The
 *  Workspaces card is the window rail's, shared by both. */
const LAYOUT = {
  version: 5,
  activeSpaceId: HOME,
  rail: {
    cards: [{ id: "CH", componentId: "cards", title: "Workspaces", closable: true }],
    panes: [
      {
        id: "pch",
        position: { x: 0, y: 0 },
        size: { width: 420, height: 900 },
        cardIds: ["CH"],
        activeCardId: "CH",
        title: "",
        acceptsFamilies: [],
      },
    ],
    imposition: { sidebars: { cards: { side: "right" } } },
  },
  spaces: [
    {
      id: HOME,
      name: "Home",
      deck: {
        cards: [hello("A"), hello("B")],
        panes: [slotted("p1", "A", 0), slotted("p2", "B", 1)],
        activePaneId: "p1",
        imposition: { kind: "three-up", sidebars: {} },
        hasFocus: true,
      },
    },
    {
      id: AWAY,
      name: "Away",
      deck: {
        cards: [hello("C")],
        panes: [slotted("p3", "C", 0)],
        activePaneId: "p3",
        imposition: { kind: "three-up", sidebars: {} },
        hasFocus: true,
      },
    },
  ],
};

interface Arm {
  kind: string;
  panes?: number;
  armed?: boolean;
  landing?: string;
  outcome?: string;
  reason?: string;
}

/** The settle arms recorded since `mark`, in order. */
async function armsSince(app: App, mark: number): Promise<Arm[]> {
  const events = (await app.getDeckTrace({ since: mark })) as unknown as readonly Arm[];
  return events.filter((e) => e.kind === "settle-arm");
}

const describeArms = (arms: Arm[]): string =>
  arms
    .map((a) => `${a.landing}/${a.outcome}${a.reason ? `(${a.reason})` : ""}:${a.panes}`)
    .join(" ") || "none";

/** The row title for `title` in the shown Workspaces card. */
const rowTitle = (title: string): string =>
  `Array.prototype.find.call(document.querySelectorAll(".cards-list .cards-row .tug-list-row-title"), function (el) {
    return el.textContent.indexOf(${JSON.stringify(title)}) !== -1;
  }) || null`;

/** A trusted native click on `title`'s row, at the middle of its title. */
async function clickRow(app: App, title: string): Promise<void> {
  const page = kindBody(app, "cards");
  const point = await page.evalJS<{ x: number; y: number } | null>(
    `(function () {
      var el = ${rowTitle(title)};
      if (el === null) return null;
      var r = el.getBoundingClientRect();
      return { x: r.left + r.width / 2, y: r.top + r.height / 2 };
    })()`,
  );
  if (point === null) throw new Error(`no Workspaces row titled ${title}`);
  await page.nativeClick(point);
}

const bullseyePane = (app: App): Promise<string | null> =>
  app.evalJS<string | null>(`(window.tugdeck.diag.getDeckState().bullseyePaneId || null)`);

const firstResponder = (app: App): Promise<string | null> =>
  app.evalJS<string | null>(`window.__tug.getActiveCardId()`);

/** `p1`'s frame on screen, in the shell's page. */
const paneRect = (app: App): Promise<{ left: number; top: number; width: number; height: number }> =>
  app.evalJS(
    `(function () {
      var r = document.querySelector('[data-pane-id="p1"]').getBoundingClientRect();
      return { left: r.left, top: r.top, width: r.width, height: r.height };
    })()`,
  );

/** Put A's pane in bullseye, A first responder, and wait for it to land. */
async function bullseyeA(app: App): Promise<void> {
  await app.evalJS<null>(`(window.__tug.activateCard("A"), null)`);
  await wait(AFTER_LAND_MS);
  await app.evalJS<null>(
    `(window.__tug.dispatchControlAction("set-bullseye", { paneId: "p1" }), null)`,
  );
  await wait(AFTER_LAND_MS);
  expect(await bullseyePane(app), "A's pane stands in bullseye").toBe("p1");
}

describe.skipIf(!SHOULD_RUN)("at0926 — a Workspaces row leaves a bullseye without un-bullseying on the press", () => {
  test(
    "another workspace cuts with no motion before it, comes back arranged, and a same-workspace row settles once",
    async () => {
      const tugbankPath = mkTempTugbank();
      seedTugbankForLaunch(tugbankPath);
      tugbankWrite(tugbankPath, "dev.tugapp.deck.layout", "layout", "json", JSON.stringify(LAYOUT));
      const app = await launchTugApp({
        testName: "at0926-bullseye-workspace-leave",
        env: { TUGBANK_PATH: tugbankPath },
        skipAccessibilityPreflight: true,
        persistInTestMode: true,
        restoreInTestMode: true,
      });
      try {
        await app.waitForCondition<boolean>(
          `typeof window.tugdeck !== "undefined" && window.tugdeck.diag.getSpaces().spaces.length === 2`,
          { timeoutMs: 15_000 },
        );
        await kindBody(app, "cards").waitForCondition<boolean>(
          `(${rowTitle("Card C")}) !== null && (${rowTitle("Card B")}) !== null`,
          { timeoutMs: 15_000 },
        );
        await app.evalJS<null>(`(window.__deckTrace.enable(true), null)`);
        await app.evalJS<null>(`(window.__tug.activateCard("A"), null)`);
        await wait(AFTER_LAND_MS);
        const arranged = await paneRect(app);
        await bullseyeA(app);

        // ---- 1. Another workspace: one cut, nothing moved before it. ----
        const leaveMark = await app.markDeckTrace();
        await clickRow(app, "Card C");
        await app.waitForCondition<boolean>(
          `window.tugdeck.diag.getSpaces().activeSpaceId === ${JSON.stringify(AWAY)}`,
          { timeoutMs: 8_000 },
        );
        await wait(AFTER_LAND_MS);
        const leaveArms = await armsSince(app, leaveMark);
        const cutAt = leaveArms.findIndex((a) => a.landing === "cut");
        note(`at0926 leave: ${describeArms(leaveArms)}; first responder ${await firstResponder(app)}`);
        expect(cutAt, "the switch lands as a cut").toBeGreaterThanOrEqual(0);
        expect(
          leaveArms.slice(0, cutAt).filter((a) => a.landing === "cross" && (a.panes ?? 0) > 0),
          "no settle moved the leaving deck between the press and the cut",
        ).toEqual([]);
        expect(await firstResponder(app), "the click fronted C").toBe("C");

        // ---- 2. Back again: out of bullseye, arranged, nothing carried. ----
        const backMark = await app.markDeckTrace();
        await app.evalJS<null>(
          `(window.tugdeck.lab.dispatch("activate-space", { spaceId: ${JSON.stringify(HOME)} }), null)`,
        );
        await app.waitForCondition<boolean>(
          `window.tugdeck.diag.getSpaces().activeSpaceId === ${JSON.stringify(HOME)}`,
          { timeoutMs: 8_000 },
        );
        await wait(AFTER_LAND_MS);
        const backArms = await armsSince(app, backMark);
        const returned = await paneRect(app);
        note(
          `at0926 back: ${describeArms(backArms)}; p1 arranged ${JSON.stringify(arranged)} returned ${JSON.stringify(returned)}`,
        );
        expect(await bullseyePane(app), "the workspace comes back out of bullseye").toBeNull();
        expect(
          backArms.filter((a) => a.outcome === "carried"),
          "no settle carries a pane on the way back",
        ).toEqual([]);
        expect(Math.abs(returned.left - arranged.left), "A stands at its arranged left").toBeLessThanOrEqual(1);
        expect(Math.abs(returned.width - arranged.width), "at its arranged width").toBeLessThanOrEqual(1);

        // ---- 3. The same workspace: one settle, the click's. ----
        await bullseyeA(app);
        const raiseMark = await app.markDeckTrace();
        await clickRow(app, "Card B");
        await app.waitForCondition<boolean>(
          `window.__tug.getActiveCardId() === "B"`,
          { timeoutMs: 8_000 },
        );
        await wait(AFTER_LAND_MS);
        const raiseArms = await armsSince(app, raiseMark);
        note(`at0926 raise: ${describeArms(raiseArms)}`);
        expect(await bullseyePane(app), "the raise ended the bullseye").toBeNull();
        expect(
          raiseArms.filter((a) => a.outcome === "carried" && (a.panes ?? 0) > 0),
          "exactly one settle carried the panes",
        ).toHaveLength(1);
      } finally {
        await app.close();
        rmTempTugbank(tugbankPath);
      }
    },
    TEST_TIMEOUT_MS,
  );
});
