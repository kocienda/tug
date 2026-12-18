/**
 * at0683-arc-row-join-closed-card.test.ts — once the bound card is closed,
 * Join… on the arc's row refuses, says why, and its press does nothing.
 *
 * ## What this gates
 *
 * Closing a card releases the arc it held ([L27]): the close returns the
 * binding, so the arc reads unbound, an arc with rounds and no live session.
 * Join… is a door onto the bound card's join mode, and with no bound card
 * there is no room to open, so the row's Join… is refused, and the refusal is
 * spoken on the button: "no card holds it" ([L31]). A press on it opens no
 * card and lands nothing. The arc comes back to a card by Bind, never by a
 * Join… that resumes a session the user closed.
 *
 * The press is on the Arcs card's row, the one surface that still shows the
 * arc once no card holds it. "Opens no card" is read as no session card's body
 * standing after the press; "lands nothing" is the base's git log not moving.
 * `-lane` carries the other half: Join… on an open bound card enters its join
 * mode, and the card's own Join lands. The fixture and the shared reading are
 * `arc-row-join-fixture.ts`.
 *
 * @covers tugdeck/src/lib/arc-room.ts
 * @covers tugdeck/src/lib/arc-verbs.ts
 * @covers tugdeck/src/components/arcs/arc-row-verbs.tsx
 * @covers tugdeck/src/components/arcs/arc-verb-row.tsx
 * @family at0683-arc-row-join
 */

import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { randomUUID } from "node:crypto";

import { launchTugApp, note } from "./_harness";
import { kindBody } from "./_harness/card-reach";
import { sessionCardShape } from "./_harness/shapes";
import {
  mkTempTugbank,
  rmTempTugbank,
  seedTugbankForLaunch,
} from "./_harness/tugbank-helpers";
import {
  ARC,
  CHECKOUT,
  SHOULD_RUN,
  TEST_TIMEOUT_MS,
  baseSubject,
  launchBoundCard,
  projectDir,
  rmArcRowJoinScratch,
  scratch,
  seedArcRowJoinScratch,
  settle,
  writeDraft,
} from "./arc-row-join-fixture";

/**
 * Card `A`, bound to the arc, and card `B` beside it on a session of its own
 * in the same project. The Arcs card lists the arcs of open projects, so `B`
 * is what keeps the project, and the arc's row, on the card once `A` closes:
 * the user who closes the bound card is still working the project.
 */
function twoCardShape() {
  const one = sessionCardShape();
  return {
    ...one,
    cards: [...one.cards, { id: "B", componentId: "session", title: "Other", closable: true }],
    panes: [
      ...one.panes,
      { ...one.panes[0], id: "p2", position: { x: 960, y: 40 }, cardIds: ["B"], activeCardId: "B" },
    ],
  };
}
const OTHER_SID = randomUUID();

const SECTION = ".arcs-section";
const ROW = `${SECTION} [data-slot="arcs-row"][data-arc="${ARC}"]`;
const JOIN = `${ROW} [data-slot="arc-verb"][data-verb="join"]`;
const CLOSE_CONFIRM = '[data-slot="tug-confirm-confirm"]';
const REFUSAL = "no card holds it";

let tugbankPath = "";

beforeAll(() => seedArcRowJoinScratch("at0683-closed"));
afterAll(() => {
  rmArcRowJoinScratch();
  if (tugbankPath !== "") rmTempTugbank(tugbankPath);
});

describe.skipIf(!SHOULD_RUN)("AT0683: Join… on a row whose card is closed refuses", () => {
  test(
    "closing the bound card releases the arc, and the row's Join… refuses and opens nothing",
    async () => {
      tugbankPath = mkTempTugbank();
      seedTugbankForLaunch(tugbankPath, { sourceTreePath: CHECKOUT });
      const app = await launchTugApp({
        testName: "at0683-arc-row-join-closed-card",
        env: { TUGBANK_PATH: tugbankPath, TUG_DATA_DIR: scratch?.dataRoot ?? "" },
      });
      try {
        const t0 = Date.now();
        const lap = (label: string): void => note(`at0683 +${((Date.now() - t0) / 1000).toFixed(1)}s ${label}`);
        await launchBoundCard(app, twoCardShape());
        await app.spawnSessionNew("B", { tugSessionId: OTHER_SID, projectDir: projectDir() });
        await app.awaitEngineReady("B", { timeoutMs: 15000 });
        await app.dispatchControlAction("toggle-arcs");
        const arcs = kindBody(app, "dashes");
        await arcs.waitForCondition<boolean>(
          `document.querySelector(${JSON.stringify(ROW)}) !== null`,
          { timeoutMs: 30000 },
        );

        // ── Precondition: while the card is open, Join… is offered. ──
        await writeDraft(
          app,
          arcs,
          `document.querySelector(${JSON.stringify(JOIN)})?.getAttribute("data-refused") === null`,
        );
        lap("Join… is offered while the bound card is open");

        // ── Close the bound card, by the door the user has. ──
        await app.body("A").click('[data-testid="tug-pane-title-bar"]');
        await settle(300);
        await app.dispatchControlAction("close");
        // A Session card asks first (at0772), and the close is the answer.
        await app.body("A").waitForCondition<boolean>(
          `document.querySelector(${JSON.stringify(CLOSE_CONFIRM)}) !== null`,
          { timeoutMs: 5_000 },
        );
        await app.body("A").evalJS<null>(
          `(document.querySelector(${JSON.stringify(CLOSE_CONFIRM)}).click(), null)`,
        );
        const closeBy = Date.now() + 10_000;
        while ((await app.bodies()).some((b) => b.cardId === "A")) {
          if (Date.now() > closeBy) throw new Error("at0683: card A never closed");
          await settle(100);
        }
        lap("the bound card is closed");

        // ── The arc is released: Join… refuses, and says why. ──
        await arcs.waitForCondition<boolean>(
          `(() => {
             const el = document.querySelector(${JSON.stringify(JOIN)});
             return el !== null && el.getAttribute("data-refused") === "true" &&
               (el.getAttribute("aria-label") ?? "").includes(${JSON.stringify(REFUSAL)});
           })()`,
          { timeoutMs: 15000 },
        );
        const label = await arcs.evalJS<string>(
          `document.querySelector(${JSON.stringify(JOIN)})?.getAttribute("aria-label") ?? ""`,
        );
        note(`at0683 Join… once the card is closed: ${JSON.stringify(label)}`);
        expect(label).toContain(`Join arc ${ARC} onto`);
        expect(label, "the refusal is spoken on the button").toContain(REFUSAL);
        lap("Join… refuses");

        // ── A press opens no card and lands nothing. ──
        const subjectBefore = baseSubject();
        await arcs.evalJS<null>(
          `(() => {
             document.querySelector(${JSON.stringify(ROW)})?.scrollIntoView({ block: "center" });
             return null;
           })()`,
        );
        await settle(250);
        await arcs.nativeClickAtElement(JOIN);
        await settle(2000);
        const bodies = await app.bodies();
        const sessionCards = bodies.filter((b) => b.componentId === "session").map((b) => b.cardId);
        const subject = baseSubject();
        note(`at0683 after the refused press: ${JSON.stringify({ sessionCards, subject })}`);
        expect(sessionCards, "the refused press opened no card beside B").toEqual(["B"]);
        expect(subject, "the refused press landed nothing").toBe(subjectBefore);
        process.stdout.write("VERDICT: PASS\n");
      } catch (err) {
        process.stdout.write("VERDICT: FAIL\n");
        const tail = app.tailLog(200);
        if (tail !== "") process.stderr.write(`\n[at0683] log tail:\n${tail}\n`);
        throw err;
      } finally {
        await app.close();
      }
    },
    TEST_TIMEOUT_MS,
  );
});
