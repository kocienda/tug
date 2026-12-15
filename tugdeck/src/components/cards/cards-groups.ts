/**
 * cards-groups.ts — which group a card's pane row files under in the Cards card.
 *
 * The Cards card is a mirror of the deck canvas, and it buckets pane
 * rows into three groups: Sessions, Files, Tools. The bucket is read off the
 * card registry rather than from a table kept here, so a card type declares its
 * own Cards card home the same way it declares its type-picker category.
 *
 * Resolution runs in three steps, first hit wins:
 *
 *   1. an explicit `cardsGroup` on the registration
 *   2. `category.label === "Files"` → `"files"` (the type-picker taxonomy
 *      already says so — the Diff card is registered exactly this way)
 *   3. `"tools"`
 *
 * The final fallback makes coverage total by construction: a card type cannot
 * be registered without resolving somewhere. `__tests__/cards-groups.test.ts`
 * then pins the specific mapping for every registration so drift is caught.
 *
 * @module components/cards/cards-groups
 */

import type { CardRegistration } from "@/card-registry";

/** A group in the Cards card. */
export type CardsGroup = "sessions" | "files" | "tools";

/**
 * The order groups render in before the user has moved any. Sessions above
 * Files reproduces the order the two retired sections stood in, so the section
 * reads as a refinement of what was there rather than a rearrangement.
 */
export const GROUP_ORDER: readonly CardsGroup[] = [
  "sessions",
  "files",
  "tools",
];

/** Whether `name` is a live group — the guard the persisted order is read through. */
export function isCardsGroup(name: string): name is CardsGroup {
  return (GROUP_ORDER as readonly string[]).includes(name);
}

/**
 * The groups in the order they render, given the user's persisted arrangement.
 *
 * Tolerant in both directions, so the persisted list never needs a migration: a
 * name that is no longer a group is dropped, and a group the list does not
 * mention trails the ones it does, in declaration order. Trailing rather than
 * slotting in beside a declared neighbour is deliberate — once the user has
 * rearranged, declaration order says nothing about where they would want a new
 * group, and the bottom is the one place that never displaces an arrangement
 * they made. It is also where a group they have never seen is easiest to find.
 */
export function orderedGroups(
  persisted: readonly string[],
): readonly CardsGroup[] {
  const named: CardsGroup[] = [];
  for (const name of persisted) {
    if (isCardsGroup(name) && !named.includes(name)) named.push(name);
  }
  if (named.length === 0) return GROUP_ORDER;
  return [...named, ...GROUP_ORDER.filter((g) => !named.includes(g))];
}

/** Display titles for the group header rows. */
export const GROUP_TITLES: Readonly<Record<CardsGroup, string>> = {
  sessions: "Sessions",
  files: "Files",
  tools: "Tools",
};

/**
 * The group `reg`'s cards file under, or `"none"` for a card that has no Cards card
 * representation at all (the Cards card itself — the mirror does not reflect itself).
 */
export function resolveCardsGroup(
  reg: CardRegistration,
): CardsGroup | "none" {
  if (reg.cardsGroup !== undefined) return reg.cardsGroup;
  if (reg.category?.label === "Files") return "files";
  return "tools";
}

/**
 * The block key a group's run carries in the DOM, scoped to its workspace.
 *
 * **The group name alone will not do.** `useBlockReorder` gathers a block by
 * querying the whole list for elements sharing a key, and two expanded
 * workspaces each render a Sessions header and Sessions rows — so an unscoped
 * key would hand a drag of one workspace's Sessions group the other
 * workspace's rows as well, and carry them across the list.
 *
 * A space id is a UUID and a group name holds no colon, so the join is
 * unambiguous and {@link groupOfRunKey} reads it back.
 */
export function groupRunKey(spaceId: string, group: CardsGroup): string {
  return `${spaceId}:${group}`;
}

/**
 * A pane row's step in, one level in again from its group header, which is
 * itself one level in from the workspace header. `data-cards-row-id` rows
 * all take it — the session monitor rows and the one-line rows alike — so
 * their leading edges stay equal to each other while both move in from the
 * group header. Set as the row's `--tugx-list-row-indent` knob through
 * {@link cardsIndentStyle}, since the step is the rail's own geometry rather
 * than a scale size.
 */
export const CARDS_PANE_ROW_INDENT =
  "calc(var(--tugx-group-header-inset) + 2 * var(--tugx-cards-level-indent))";

/**
 * A subrow's step in: a card inside a multi-card pane, one leading column in
 * from the pane row holding it, so its glyph starts where its pane row's name
 * does. The sum is restated rather than added to the pane row's, because the
 * two are one property on one element: left at a flat 20px a subrow would sit
 * LEFT of its pane row at any level step above 8px.
 */
export const CARDS_SUBROW_INDENT =
  "calc(var(--tugx-group-header-inset) + 2 * var(--tugx-cards-level-indent) + 20px)";

/** The inline style that sets a row's indent knob to one of the steps above. */
export function cardsIndentStyle(indent: string | undefined): Record<string, string> | undefined {
  return indent === undefined ? undefined : { "--tugx-list-row-indent": indent };
}

/** The group half of a {@link groupRunKey}. */
export function groupOfRunKey(runKey: string): CardsGroup {
  return runKey.slice(runKey.lastIndexOf(":") + 1) as CardsGroup;
}

/** The workspace half of a {@link groupRunKey}; empty for a bare group name. */
export function spaceOfRunKey(runKey: string): string {
  return runKey.slice(0, Math.max(0, runKey.lastIndexOf(":")));
}
