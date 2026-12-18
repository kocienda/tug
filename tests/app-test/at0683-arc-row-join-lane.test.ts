/**
 * at0683-arc-row-join-lane.test.ts — Join… on an arc row opens the bound
 * card's join mode and sends nothing; the card's own Join lands the arc.
 *
 * ## What this gates
 *
 * There is one join flow: the bound card's join mode, landed from that card's
 * Z5 Join (⇧↑). Every Join button outside Z5 reads **Join…** and is a door onto
 * that flow, never a landing of its own. A row Join that sent
 * `changeset_join` itself was the second landing path, and the one that
 * behaved differently from the card's (no staged land, no progress row in the
 * transcript, no return to the room on a failure).
 *
 * So the press here is on the Changes shade's arc lane, open on the bound
 * card in commit mode, and it must leave that card in **join mode** — the shade
 * up, the composer's Z5 button reading Join, the editor holding the arc's
 * draft — with **nothing sent**: the base's git log has not moved. Then the
 * composer's Join is pressed, and the base's log gains the squash carrying the
 * draft's subject, which is the proof the card's own flow landed the arc with
 * the arc's own message rather than any face that could be painted without
 * one.
 *
 * `-closed-card` carries the other half: once the bound card is closed, the
 * arc is released ([L27]) and the row's Join… refuses "no card holds it",
 * opening no card and landing nothing. The fixture and the shared reading are
 * `arc-row-join-fixture.ts`.
 *
 * @covers tugdeck/src/lib/arc-room.ts
 * @covers tugdeck/src/lib/arc-verbs.ts
 * @covers tugdeck/src/components/arcs/arc-verb-row.tsx
 * @covers tugdeck/src/components/tugways/cards/session-changes/session-changes-arc-lane.tsx
 * @family at0683-arc-row-join
 */

import { afterAll, beforeAll, describe, expect, test } from "bun:test";

import { launchTugApp, note, type App } from "./_harness";
import {
  mkTempTugbank,
  rmTempTugbank,
  seedTugbankForLaunch,
} from "./_harness/tugbank-helpers";
import {
  ARC,
  CHECKOUT,
  COMPOSER_JOIN,
  DRAFT_SUBJECT,
  EDITOR,
  LANE,
  LANE_JOIN,
  LANE_ROW,
  READY,
  SHEET,
  SHOULD_RUN,
  TEST_TIMEOUT_MS,
  baseSubject,
  launchBoundCard,
  readJoinMode,
  rmArcRowJoinScratch,
  scratch,
  seedArcRowJoinScratch,
  settle,
  writeDraft,
} from "./arc-row-join-fixture";

const CARD = '[data-card-id="A"]';

let tugbankPath = "";

beforeAll(() => seedArcRowJoinScratch("at0683-lane"));
afterAll(() => {
  rmArcRowJoinScratch();
  if (tugbankPath !== "") rmTempTugbank(tugbankPath);
});

/** Open the Changes shade the way a user does, retried until the lane shows
 *  the arc — the feed arrives on its own schedule. */
async function openTheShade(app: App): Promise<void> {
  const deadline = Date.now() + 90_000;
  for (let attempt = 1; Date.now() < deadline; attempt += 1) {
    await app.body("A").nativeClickAtElement(`${CARD} ${EDITOR}`);
    await settle();
    await app.nativeKey("a", ["cmd"]);
    await app.nativeKey("Delete");
    await app.nativeType("/commit");
    await settle();
    await app.nativeKey("Escape");
    await settle();
    await app.nativeKey("Return", ["cmd"]);
    // Polled on this file's own clock rather than through `waitForCondition`,
    // whose timeout the runner multiplies by its job count. A good attempt
    // shows the row inside a second; a bad one (one run in three, 2026-10-16)
    // never does, and the attempt after it succeeds at once.
    const attemptBy = Date.now() + 5_000;
    while (Date.now() < attemptBy) {
      if (await app.body("A").evalJS<boolean>(`document.querySelector(${JSON.stringify(LANE_ROW)}) !== null`)) return;
      await settle(100);
    }
    const seen = await app.body("A").evalJS<string>(
      `JSON.stringify({
        sheet: document.querySelector(${JSON.stringify(SHEET)}) !== null,
        lane: document.querySelector(${JSON.stringify(LANE)}) !== null,
        rows: Array.from(document.querySelectorAll(${JSON.stringify(`${LANE} [data-slot="session-changes-arc-row"]`)})).map((el) => el.getAttribute("data-arc")),
      })`,
    );
    note(`at0683 the shade did not show the arc (attempt ${attempt}): ${seen}`);
  }
  throw new Error("at0683: the Changes shade never showed the arc");
}

describe.skipIf(!SHOULD_RUN)("AT0683: Join… on an arc row is a door onto the card's join mode", () => {
  test(
    "Join… leaves the bound card in join mode with nothing sent, and the card's Join lands the draft",
    async () => {
      tugbankPath = mkTempTugbank();
      seedTugbankForLaunch(tugbankPath, { sourceTreePath: CHECKOUT });
      const app = await launchTugApp({
        testName: "at0683-arc-row-join-lane",
        env: { TUGBANK_PATH: tugbankPath, TUG_DATA_DIR: scratch?.dataRoot ?? "" },
      });
      try {
        const t0 = Date.now();
        const lap = (label: string): void => note(`at0683 +${((Date.now() - t0) / 1000).toFixed(1)}s ${label}`);
        await launchBoundCard(app);
        lap("bound");
        await openTheShade(app);
        lap("the shade shows the arc");

        // ── Join… leads the row on a ready arc, and says it is a door. ──
        await app.body("A").waitForCondition<boolean>(
          `document.querySelector(${JSON.stringify(LANE_JOIN)}) !== null`,
          { timeoutMs: 30000 },
        );
        const offered = await app.body("A").evalJS<{ word: string; label: string; lead: boolean }>(
          `(() => {
             const el = document.querySelector(${JSON.stringify(LANE_JOIN)});
             const row = el.closest('[data-slot="arc-verb-row"]');
             return {
               word: (el.textContent ?? "").trim(),
               label: el.getAttribute("aria-label") ?? "",
               lead: row.querySelector('[data-slot="arc-verb"]') === el,
             };
           })()`,
        );
        note(`at0683 Join… offered: ${JSON.stringify(offered)}`);
        expect(offered.lead, "Join… is the row's first verb on a ready arc").toBe(true);
        expect(offered.word, "the row's Join is a door, and says so").toContain("Join…");
        expect(offered.label).toContain(`Join arc ${ARC} onto`);

        // ── The arc carries a draft of the test's own, and the row admits
        //    the press. ──
        await writeDraft(
          app,
          app.body("A"),
          `(document.querySelector(${JSON.stringify(`${LANE_ROW} [data-slot="session-changes-arc-brief-subject"]`)})?.textContent ?? "").includes(${JSON.stringify(DRAFT_SUBJECT)})`,
        );
        await app.body("A").waitForCondition<boolean>(
          `document.querySelector(${JSON.stringify(LANE_JOIN)})?.getAttribute("data-refused") === null`,
          { timeoutMs: 30000 },
        );
        lap("the draft is on the row and Join… is admitted");
        const subjectBefore = baseSubject();

        // ── Press Join…: the card enters join mode, and nothing lands. ──
        await app.body("A").nativeClickAtElement(LANE_JOIN);
        const mode = await readJoinMode(app.body("A"), subjectBefore, "at0683");
        lap("join mode");
        expect(mode.sheet, "the shade stays up").toBe(true);
        expect(mode.join, "the composer's Z5 button is Join").toBe(true);
        expect(mode.editor, "the editor holds the arc's draft").toContain(DRAFT_SUBJECT);
        expect(mode.subject, "Join… sent nothing: the base has not moved").toBe(subjectBefore);

        // ── The card's own Join lands the arc with its draft. ──
        await app.body("A").waitForCondition<boolean>(
          `document.querySelector(${JSON.stringify(`${CARD} ${READY}`)}) !== null`,
          { timeoutMs: 60000 },
        );
        await app.body("A").nativeClickAtElement(`${CARD} ${COMPOSER_JOIN}`);
        const deadline = Date.now() + 60_000;
        let subject = subjectBefore;
        while (Date.now() < deadline && !subject.includes(DRAFT_SUBJECT)) {
          await settle(500);
          subject = baseSubject();
        }
        lap("the card's Join landed");
        note(`at0683 base subject after the card's Join: ${JSON.stringify(subject)}`);
        expect(subject, "the card's Join landed the arc with its draft").toContain(DRAFT_SUBJECT);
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
