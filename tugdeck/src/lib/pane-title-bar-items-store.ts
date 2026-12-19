/**
 * PaneTitleBarItemsStore — the per-card channel for a card to contribute
 * controls to its pane's title bar.
 *
 * This is the generic mechanism behind the `toggleMenu` pane affordance
 * (`pane-model.md`): the title bar's card-contributed controls are NOT
 * card-specific chrome baked into `TugPane`. Any card publishes its items
 * here; `CardTitleBar` subscribes for the active card and renders them,
 * and nothing when there are none. `tug-pane.tsx` imports only this store —
 * never a card-specific module ([L10]/[L25]).
 *
 * An item is worn one of two ways. By default it is a ghost icon button in the
 * title bar's rollup, one press with no menu to open first — the shape a verb
 * the card offers every time it is open wants. A `placement: "menu"` item is
 * a row in a `⋯` menu standing beside the place badge, outside the rollup, and
 * is for a rail: a rail has no rollup, and its verbs are occasional ones that
 * a confirm guards rather than a press a hand repeats (the Overview's Clear).
 * An earlier `⋮` popup inside the rollup was cut because it put a verb two
 * gestures deep behind a hover; this menu is visible at rest.
 *
 * The exact precedent is `card-title-store.ts`: a card publishes into a
 * per-card store, the pane subscribes and renders — no card coupling in
 * the chrome. Icons follow that store's rule too: a lucide icon NAME, which
 * the chrome resolves, so no component travels this channel.
 *
 * Laws: [L02] subscribable store consumed via `useSyncExternalStore`;
 * [L10]/[L25] chrome and content stay in their lanes with this store as
 * the channel; [L24] structure-zone state across the pane/card boundary.
 *
 * @module lib/pane-title-bar-items-store
 */

import { Subscribable } from "./subscribable";
import type {
  CommandEntry,
  CommandValidationSource,
} from "@/components/tugways/command-registry";

/**
 * A single title-bar item a card contributes — a COMMAND REFERENCE, not a
 * label and a callback.
 *
 * An item is a command ([L30] names one first in its list), so a card says
 * only *which* commands belong on its pane's title bar and in what order.
 * `CardTitleBar` resolves the item's title and its enablement from
 * `command-registry.ts` and invokes it with `dispatchCommand`, so an item can
 * never disagree with the same command's chord or its item in the native menu
 * bar.
 *
 * There is deliberately no `disabled` field. Enablement is the registry's
 * answer via `validate(chain)`; a card-supplied one would be the second
 * opinion the law forbids, and it would drift from ⌘S the first time a gate
 * changed. What the card decides is MEMBERSHIP — whether the item is in the
 * title bar at all — which is a different question and genuinely the card's.
 */
export interface PaneTitleBarItem {
  /** The command this item names — a `TUG_ACTIONS` value / command id. */
  commandId: string;
  /**
   * Lucide icon name, resolved against the `icons` map by the chrome (the
   * `card-title-store` rule). An item with no icon the chrome can resolve
   * renders nothing — a button is its glyph.
   */
  icon?: string;
  /**
   * What to say while the command validates disabled — "No file", not
   * "Show in Finder" greyed out with no explanation.
   *
   * This is NOT the second opinion `disabled` would be. Whether the command
   * is applicable stays the registry's answer, asked of the chain; this is
   * the card saying *why*, which is a fact only the card holds. A control
   * that dims without a reason is a dead end for the reader, and a button
   * that vanished instead would be a cluster the hand cannot learn.
   */
  unavailableHint?: string;
  /**
   * The registry's enablement answer, asked in the page that holds the
   * card's chain — set only for a body card's items, whose responders the
   * shell's chain does not hold. Absent, the title bar asks its own chain.
   * Not a card's opinion: the body computes it with `validateCommand`.
   */
  enabled?: boolean;
  /**
   * The registry's dynamic title, asked in the page that holds the card's
   * chain — set only for a body card's items, beside `enabled` and for the
   * same reason. Absent, the title bar asks the command's `dynamicTitle` of
   * its own chain, and falls back to the command's fixed title.
   */
  title?: string;
  /** Absent, a button in the rollup; `"menu"`, a row in the bar's `⋯` menu. */
  placement?: "menu";
  /**
   * For a menu row: a separator line goes before this row, ending the group
   * above it. Ignored on the first row drawn, which has nothing above it to
   * separate from, and on a rollup button.
   */
  separatorBefore?: boolean;
  /**
   * For a menu row: a heading drawn above it, naming the group it begins (a
   * card's "Updates" above its update modes). Drawn after the separator when
   * the row asks for both. Ignored on a rollup button.
   */
  heading?: string;
  /**
   * For a menu row that is one choice of several: true draws its check, false
   * leaves the check column empty so its label aligns with the checked one.
   * Absent on a row that is a verb rather than a choice. The card's answer,
   * because which choice holds is the card's state.
   */
  selected?: boolean;
  /**
   * For a menu row whose command the reader should confirm: the chrome raises
   * a confirm popover off the `⋯` with this copy, and dispatches the command
   * only on Confirm.
   */
  confirm?: { message: string; confirmLabel: string };
}

class PaneTitleBarItemsStore extends Subscribable {
  private readonly _byCard = new Map<string, readonly PaneTitleBarItem[]>();

  /** Publish (or replace) the title-bar items for `cardId`. Passing `null`
   *  (or an empty array) clears them — no card-contributed control renders. */
  set(cardId: string, items: readonly PaneTitleBarItem[] | null): void {
    if (items === null || items.length === 0) {
      if (!this._byCard.has(cardId)) return;
      this._byCard.delete(cardId);
      this.notify();
      return;
    }
    this._byCard.set(cardId, items);
    this.notify();
  }

  /** Read the items for `cardId`, or `null` when none. */
  get(cardId: string | null): readonly PaneTitleBarItem[] | null {
    if (cardId === null) return null;
    return this._byCard.get(cardId) ?? null;
  }
}

export const paneTitleBarItemsStore = new PaneTitleBarItemsStore();

/** A row of the bar's `⋯` menu, in the shape the popup menu draws. */
export type TitleBarMenuEntry =
  | { id: string; label: string; disabled: boolean; description?: string; selected?: boolean }
  | { type: "separator" }
  | { type: "label"; label: string };

/**
 * The `⋯` menu's entries for `items`, in order: each item a row labelled and
 * enabled as `resolve` answers from the registry, with a separator before
 * every row that asks for one except the first, and a heading before every
 * row that names one. A disabled row carries its item's `unavailableHint` as
 * its description, which the menu draws on the row: it takes no pointer, so
 * the reason cannot wait in a tooltip. A choice row carries whether it is
 * the one that holds. Pure, so the rows the menu builds are read without
 * drawing it.
 */
export function titleBarMenuEntries(
  items: readonly PaneTitleBarItem[],
  resolve: (item: PaneTitleBarItem) => { label: string; disabled: boolean },
): TitleBarMenuEntry[] {
  const entries: TitleBarMenuEntry[] = [];
  for (const item of items) {
    if (item.separatorBefore === true && entries.length > 0) entries.push({ type: "separator" });
    if (item.heading !== undefined) entries.push({ type: "label", label: item.heading });
    const { label, disabled } = resolve(item);
    const description = disabled ? item.unavailableHint : undefined;
    entries.push({
      id: item.commandId,
      label,
      disabled,
      ...(description !== undefined ? { description } : {}),
      ...(item.selected !== undefined ? { selected: item.selected } : {}),
    });
  }
  return entries;
}

/**
 * What an item is called: the body's answer when it carries one, else the
 * command's `dynamicTitle` asked of `chain` (what its next press will do, as
 * Hide Sidebars / Show Sidebars reads), else the command's fixed title, else
 * the bare id for a command the registry does not know.
 */
export function titleBarItemLabel(
  item: PaneTitleBarItem,
  entry: CommandEntry | undefined,
  chain: CommandValidationSource,
): string {
  return item.title ?? entry?.dynamicTitle?.(chain) ?? entry?.title ?? item.commandId;
}
