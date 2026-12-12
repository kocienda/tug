/**
 * use-card-chrome-teardown.ts — what a card published to its pane goes away
 * with the card, and only then ([L27]).
 *
 * A card publishes its title and masthead to `cardTitleStore`, and its
 * title-bar controls to `paneTitleBarItemsStore`. Each publish runs in a layout
 * effect keyed on what it reads, and each store's equality guard keeps a
 * re-publish with the same payload silent. So the teardown cannot ride a
 * publish effect's cleanup — that cleanup runs before every re-publish, and a
 * clear there would notify unconditionally, which is what the guard exists to
 * avoid. It is a separate layout effect keyed on the card alone, with an empty
 * mount body and a cleanup that clears.
 *
 * Name the channels in the order they are cleared. A card that cleared its
 * channels in separate effects calls this once per effect, where each stood,
 * so its unmount order is the one it had.
 */

import { useLayoutEffect } from "react";

import { cardTitleStore } from "@/lib/card-title-store";
import { paneTitleBarItemsStore } from "@/lib/pane-title-bar-items-store";

/** A pane channel a card publishes to. */
export type CardChromeChannel = "title" | "titleBarItems";

function clearChannel(cardId: string, channel: CardChromeChannel): void {
  if (channel === "title") cardTitleStore.clear(cardId);
  else paneTitleBarItemsStore.set(cardId, null);
}

export function useCardChromeTeardown(
  cardId: string,
  ...channels: readonly CardChromeChannel[]
): void {
  const first = channels[0];
  const second = channels[1];
  useLayoutEffect(
    () => () => {
      if (first !== undefined) clearChannel(cardId, first);
      if (second !== undefined) clearChannel(cardId, second);
    },
    [cardId, first, second],
  );
}
