/**
 * at0569-sheet-reservation-share-lifts.test.ts — an unbound Session card whose
 * stored share is larger than its opening bid takes the share: the bid is a
 * floor, not a ceiling, and binding the card moves nothing.
 *
 * Split from `at0569-sheet-reservation` to fit the 20 s file budget: its two
 * tests ran 14–18 s together when green, and in a loaded batch this one ran out
 * of file while its picker's Sessions list was still filling. The reservation
 * doctrine this pins is that file's header; the deck both files seed and the
 * readers they share are `sheet-reservation-two-up.ts`.
 *
 * @family at0569
 * @covers tugdeck/src/deck-store-selectors.ts
 * @covers tugdeck/src/lib/layout-imposer.ts
 * @covers tugdeck/src/components/tugways/tug-sheet/sheet-panel.tsx
 * @covers tugdeck/src/components/tugways/tug-sheet/sheet-content.tsx
 * @covers tugdeck/src/lib/sheet-reservation.ts
 * @covers tugdeck/src/lib/opening-bid.ts
 * @covers tugdeck/src/components/tugways/cards/session-card-registration.tsx
 */

import { afterAll, beforeAll, describe, expect, test } from "bun:test";

import { note } from "./_harness";
import { PIXEL_TOL } from "./_harness/tolerances";
import { rmTempTugbank } from "./_harness/tugbank-helpers";
import { IMPOSITION_GAP_PX } from "../../tugdeck/src/lib/layout-imposer";
import {
  PICKER_FORM,
  SHOULD_RUN,
  TEST_TIMEOUT_MS,
  bidMismatches,
  landed,
  launchOnQuietProject,
} from "./sheet-reservation-fixture";
import {
  removePickerSessions,
  seedPickerSessions,
  type PickerSessionsFixture,
} from "./picker-sessions-fixture";
import {
  SEEDED_OPENING_BID_PX,
  SESSION_FLOOR_PX,
  assertFitAtListCap,
  bandBeneath,
  panelMeasure,
  raisePicker,
  rects,
  runOf,
  seed,
} from "./sheet-reservation-two-up";

/**
 * A project whose Sessions list stands at its cap. The picker a quiet project
 * opens lists one empty group, and a fit read against that picker says
 * nothing about a real project's; the fixture is what makes the card here too
 * short for the picker it holds.
 */
let fixture: PickerSessionsFixture | null = null;

beforeAll(() => {
  if (!SHOULD_RUN) return;
  fixture = seedPickerSessions("at0569-share-lifts");
});

afterAll(() => {
  removePickerSessions(fixture);
});

describe.skipIf(!SHOULD_RUN)("AT0569 — an unbound Session card stands at least at its picker's height", () => {
  test(
    "a large stored share DOES lift the unbound member — the declaration is a floor, not a ceiling",
    async () => {
      const { app, tugbankPath } = await launchOnQuietProject(
        "at0569-sheet-reservation-share-lifts",
      );
      try {
        // The shares the other way up, which is the case from the screenshot:
        // three parts of four is well clear of everything the member declares,
        // so the room goes to the card that can use it. This test asserted the
        // opposite until the declaration stopped being a ceiling — the card
        // stood at its declared height with the rest of the column left to the
        // neighbour, which is the dead band the one-rule change removed.
        await seed(app, { p1: 1, p2: 3 });
        const before = await rects(app, ["p1", "p2", "p3"]);
        const run = runOf(before);
        note(
          `share 1:3 unbound: p1=${before.p1.height.toFixed(1)} p2=${before.p2.height.toFixed(1)} of run ${run.toFixed(1)}`,
        );
        expect(
          Math.abs(before.p2.height - (run - IMPOSITION_GAP_PX) * 0.75),
          "the unbound card takes its three parts of four",
        ).toBeLessThanOrEqual(PIXEL_TOL);
        // Read the other way, so a division that merely happened to land near
        // the declaration could not pass: the card stands ABOVE what it
        // declared, which a ceiling could never allow.
        expect(
          before.p2.height,
          "which is well above the height it declared — no ceiling held it",
        ).toBeGreaterThan(SEEDED_OPENING_BID_PX + PIXEL_TOL);
        expect(
          Math.abs(
            before.p1.height - (run - IMPOSITION_GAP_PX) * 0.25,
          ),
          "and the neighbour keeps its own one part, no more",
        ).toBeLessThanOrEqual(PIXEL_TOL);

        // ── The other half of the roomy case: the card that took the room
        //    reaches the bottom of the run, with no band under it. ──
        expect(
          Math.abs(bandBeneath(before)),
          "the member that took the room reaches the bottom of the run",
        ).toBeLessThanOrEqual(PIXEL_TOL);

        await raisePicker(app);

        // The same refusal as `at0569-sheet-reservation`'s, for the same reason: the bid
        // this fixture seeded is a number no picker measures, so the first
        // live report is held to it and written nowhere. What this test is
        // about is downstream of that — the DIVISION, which ignores the bid
        // whichever way the report went.
        const refused = await bidMismatches(app);
        note(`first report against the seeded bid: ${JSON.stringify(refused)}`);
        expect(
          refused.map((m) => m.memberId),
          "the first live report on the seeded member was held to the bid",
        ).toEqual(["p2"]);

        const panel = await panelMeasure(app);
        const open = await rects(app, ["p1", "p2"]);
        expect(
          panel?.overflow ?? 999,
          "and the panel was never capped short here either",
        ).toBeLessThanOrEqual(PIXEL_TOL);
        expect(
          panel?.bottomSlack ?? -1,
          "nor clipped by the frame around it",
        ).toBeGreaterThanOrEqual(0);
        expect(
          Math.abs(open.p2.height - before.p2.height),
          "raising the picker moves nothing — the card is already taller than the claim",
        ).toBeLessThanOrEqual(PIXEL_TOL);
        expect(
          Math.abs(open.p1.height - before.p1.height),
          "so the neighbour does not move either",
        ).toBeLessThanOrEqual(PIXEL_TOL);

        await assertFitAtListCap(app, fixture);

        // ── And binding moves NOTHING here, which is the other half of the
        //    same fact: the card was already standing at its stored share, so
        //    dropping the declaration takes nothing away from it. Under the
        //    old ceiling this was the moment the card jumped. ──
        await app.bindSession("B");
        await app.body("B").waitForCondition<boolean>(
          `document.querySelector(${JSON.stringify(PICKER_FORM)}) === null`,
          { timeoutMs: 8_000 },
        );
        await landed(app);

        const settled = await rects(app, ["p1", "p2"]);
        note(
          `bound at 1:3: p1=${settled.p1.height.toFixed(1)} p2=${settled.p2.height.toFixed(1)}`,
        );
        expect(
          Math.abs(settled.p2.height - before.p2.height),
          "the card does not move across the binding",
        ).toBeLessThanOrEqual(PIXEL_TOL);
        expect(
          settled.p2.height,
          "the bound card takes its three parts of four, well clear of its floor",
        ).toBeGreaterThan(SESSION_FLOOR_PX + PIXEL_TOL);
        expect(
          Math.abs(settled.p2.height - (run - IMPOSITION_GAP_PX) * 0.75),
          "and the division really is the stored 3:1",
        ).toBeLessThanOrEqual(PIXEL_TOL);
      } finally {
        await app.close();
        rmTempTugbank(tugbankPath);
      }
    },
    TEST_TIMEOUT_MS,
  );
});
