/**
 * at1034-cards-modified-clicks.test.ts — ⇧-click and ⌘-click build a
 * selection in the Cards list.
 *
 * The list is in a body page, which has no gesture interpreter, so the press's
 * own event is the only place its modifiers can be read. Read from the missing
 * gesture record they are always absent, and every modified click is a plain
 * one: it replaces the set and fronts the card. Real clicks with the key held,
 * and both halves are read: the set, and which card is in front.
 *
 * @covers tugdeck/src/components/tugways/tug-list-view/use-cell-callbacks.ts
 * @covers tugdeck/src/components/tugways/list-multi-select.ts
 * @covers tugdeck/src/components/cards/cards-card.tsx
 */

import { describe, expect, test } from "bun:test";

import { launchTugApp } from "./_harness";
import { settleFor } from "./body-grounding/_bodies";
import {
  AFTER_LAND_MS,
  FRAMES,
  SHOULD_RUN,
  clickRowTitled,
  deckShape,
  focusCardsList,
  frontCard,
  getSelection,
  seedCardsPreferred,
  setSelection,
  wait,
} from "./cards-multiselect-fixture";

const READ_MS = 4_000;

describe.skipIf(!SHOULD_RUN)("at1034: modified clicks in the Cards list", () => {
  test("a ⇧-click ranges, a ⌘-click toggles, and neither fronts a card", async () => {
    const app = await launchTugApp({ testName: "at1034-cards-modified-clicks" });
    try {
      await seedCardsPreferred(app);
      await app.seedDeckState({ state: deckShape(), focusCardId: "A" });
      await app.waitForCondition<boolean>(
        `document.querySelectorAll(${JSON.stringify(FRAMES)}).length === 4`,
        { timeoutMs: 5_000 },
      );
      await wait(AFTER_LAND_MS);
      await focusCardsList(app);
      await setSelection(app, []);

      const expectSet = async (ids: string[], why: string): Promise<void> => {
        const got = await settleFor(
          async () => [...(await getSelection(app))].sort(),
          (s) => s.join() === ids.join(),
          READ_MS,
        );
        expect(got, why).toEqual(ids);
      };

      expect(await clickRowTitled(app, "Card A")).toBe(true);
      await expectSet(["A"], "a plain click selects its row");
      const front = await frontCard(app);

      expect(await clickRowTitled(app, "Card C", "shift")).toBe(true);
      await expectSet(["A", "B", "C"], "a ⇧-click selects the range from it");
      expect(await clickRowTitled(app, "Card B", "cmd")).toBe(true);
      await expectSet(["A", "C"], "a ⌘-click takes one row out");
      expect(await clickRowTitled(app, "Card B", "cmd")).toBe(true);
      await expectSet(["A", "B", "C"], "and puts it back");
      expect(await frontCard(app), "a modified click fronts nothing").toBe(front);
    } finally {
      await app.close();
    }
  });
});
