/**
 * cycles-card-scope — which cycles a full-size Cycles & Arcs card holds, and
 * what it draws for each.
 *
 * A card holds the cycles the user named, or all open ones. "All open" is a
 * choice in itself: a cycle that starts later joins a card set to it, and
 * never joins a card set to named cycles. Either way a cycle the card has held
 * stays when it finishes or closes, until the user takes it out, so a card set
 * to all open cycles remembers the ones it has drawn.
 *
 * What is held keeps the order it was added in. The frame's order is by latest
 * change, and a card being read must not shuffle under its reader.
 *
 * The tile is the card's other choice: what every mark on its maps is drawn as.
 *
 * Everything here is pure. The card holds both choices and saves them.
 *
 * @module components/arcs/cycles-card-scope
 */

import type { ArcsCardProjection, ClosedCycle, ShelvedCycle } from "./arcs-projection";
import type { CycleRead } from "@/components/tugways/cycle-surface/cycle-read";
import type { CyclesCardScope, HeldCycle } from "@/lib/cycles-scope";

export { parseCyclesScope, type CyclesCardScope, type HeldCycle } from "@/lib/cycles-scope";

/** What a card draws each mark as: a card saying its words, or its disc alone. */
export type CyclesCardTile = "titled" | "discs";

/** The tiles the card offers, a new card's first. */
export const CYCLES_CARD_TILES: readonly { readonly value: CyclesCardTile; readonly label: string }[] = [
  { value: "titled", label: "Titled" },
  { value: "discs", label: "Discs" },
];

/** A saved or chosen tile; anything else is a new card's. */
export function parseCyclesTile(saved: unknown): CyclesCardTile {
  return saved === "discs" ? "discs" : "titled";
}

/** A new card's scope. */
export const CYCLES_SCOPE_ALL: CyclesCardScope = Object.freeze({ all: true, held: Object.freeze([]) });

/** The cycles of a projection the scope is read against. */
export type CyclesCardSource = Pick<ArcsCardProjection, "cycles" | "shelved" | "completed" | "dropped" | "closedMore">;

/** What a card draws for one cycle it holds. */
export type CyclesCardItem =
  | { readonly kind: "open"; readonly id: string; readonly read: CycleRead }
  | { readonly kind: "closed"; readonly id: string; readonly cycle: ClosedCycle }
  | { readonly kind: "shelved"; readonly id: string; readonly cycle: ShelvedCycle }
  /** No frame carries it. `reading` while its project has closed cycles not yet read. */
  | { readonly kind: "missing"; readonly id: string; readonly name: string; readonly reading: boolean };

const heldOf = (read: CycleRead): HeldCycle => ({ id: read.id, name: read.name, dir: read.projectDir });

/**
 * The scope brought up to a frame: a card on all open cycles takes in the ones
 * it does not hold yet, and a renamed cycle takes its new name. The same scope
 * when nothing changes.
 */
export function settleCyclesScope(scope: CyclesCardScope, source: CyclesCardSource): CyclesCardScope {
  const names = new Map<string, string>();
  for (const c of [...source.shelved, ...source.completed, ...source.dropped, ...source.cycles]) names.set(c.id, c.name);
  let changed = false;
  const held = scope.held.map((one) => {
    const name = names.get(one.id);
    if (name === undefined || name === one.name) return one;
    changed = true;
    return { ...one, name };
  });
  if (scope.all) {
    const known = new Set(held.map((one) => one.id));
    for (const read of source.cycles) {
      if (known.has(read.id)) continue;
      changed = true;
      held.push(heldOf(read));
    }
  }
  return changed ? { ...scope, held } : scope;
}

/**
 * What the card draws, in the order the cycles were added. On all open cycles
 * a shelved one is out of view, as it is everywhere, and one no frame carries
 * is not named; a cycle the user named is always accounted for.
 */
export function cyclesCardItems(scope: CyclesCardScope, source: CyclesCardSource): CyclesCardItem[] {
  const open = new Map(source.cycles.map((read) => [read.id, read]));
  const shelved = new Map(source.shelved.map((c) => [c.id, c]));
  const closed = new Map([...source.completed, ...source.dropped].map((c) => [c.id, c]));
  const unread = new Set(source.closedMore.map((m) => m.dir));
  const items: CyclesCardItem[] = [];
  for (const { id, name, dir } of scope.held) {
    const read = open.get(id);
    const done = closed.get(id);
    const away = shelved.get(id);
    if (read !== undefined) items.push({ kind: "open", id, read });
    else if (done !== undefined) items.push({ kind: "closed", id, cycle: done });
    else if (scope.all) continue;
    else if (away !== undefined) items.push({ kind: "shelved", id, cycle: away });
    else items.push({ kind: "missing", id, name, reading: unread.has(dir) });
  }
  return items;
}

/**
 * The projects whose next page of closed cycles may carry a cycle the card
 * holds and no frame does, each with where that page starts.
 */
export function cyclesCardAsks(
  scope: CyclesCardScope,
  source: CyclesCardSource,
): { readonly dir: string; readonly read: number }[] {
  const known = new Set([...source.cycles, ...source.shelved, ...source.completed, ...source.dropped].map((c) => c.id));
  const wanted = new Set(scope.held.filter((one) => !known.has(one.id)).map((one) => one.dir));
  return source.closedMore.filter((m) => wanted.has(m.dir)).map(({ dir, read }) => ({ dir, read }));
}

// ---------------------------------------------------------------------------
// The choice
// ---------------------------------------------------------------------------

/** The value of the choice's All Open row; every other row's is a cycle's id. */
export const CYCLES_CHOICE_ALL = "all-open";

export interface CyclesChoiceRow {
  readonly value: string;
  readonly label: string;
  readonly selected: boolean;
}

/**
 * The choice's rows: All Open, then each open cycle, then, on a card of named
 * cycles, each it holds that is no longer open. Two cycles of one name are
 * told apart by their project.
 */
export function cyclesChoiceRows(scope: CyclesCardScope, source: CyclesCardSource): CyclesChoiceRow[] {
  const held = new Set(scope.held.map((one) => one.id));
  const open = new Set(source.cycles.map((read) => read.id));
  const listed = [
    ...source.cycles.map(heldOf),
    ...(scope.all ? [] : scope.held.filter((one) => !open.has(one.id))),
  ];
  const wearing = new Map<string, number>();
  for (const one of listed) wearing.set(one.name, (wearing.get(one.name) ?? 0) + 1);
  const project = (dir: string): string => dir.split("/").filter((part) => part !== "").pop() ?? dir;
  return [
    { value: CYCLES_CHOICE_ALL, label: "All Open", selected: scope.all },
    ...listed.map((one) => ({
      value: one.id,
      label: (wearing.get(one.name) ?? 0) > 1 ? `${one.name} (${project(one.dir)})` : one.name,
      selected: !scope.all && held.has(one.id),
    })),
  ];
}

/**
 * The scope after a press on a row. A cycle pressed while the card holds all
 * open ones becomes the card's one cycle; pressed again on a card of named
 * cycles it goes in or out.
 */
export function chooseCycles(scope: CyclesCardScope, value: string, source: CyclesCardSource): CyclesCardScope {
  if (value === CYCLES_CHOICE_ALL) return scope.all ? scope : { ...scope, all: true };
  if (!scope.all && scope.held.some((one) => one.id === value)) {
    return { ...scope, held: scope.held.filter((one) => one.id !== value) };
  }
  const read = source.cycles.find((one) => one.id === value);
  if (read === undefined) return scope;
  return { all: false, held: scope.all ? [heldOf(read)] : [...scope.held, heldOf(read)] };
}

/** The scope with a cycle taken in, last; the same scope when the card holds it. */
export function holdCycle(scope: CyclesCardScope, cycle: HeldCycle): CyclesCardScope {
  return scope.held.some((one) => one.id === cycle.id) ? scope : { ...scope, held: [...scope.held, cycle] };
}

/** The scope with every closed cycle taken out; the same scope when it holds none. */
export function withoutClosedCycles(scope: CyclesCardScope, source: CyclesCardSource): CyclesCardScope {
  const closed = new Set([...source.completed, ...source.dropped].map((c) => c.id));
  const held = scope.held.filter((one) => !closed.has(one.id));
  return held.length === scope.held.length ? scope : { ...scope, held };
}

/** What the choice reads as closed: "All Open", the one cycle's name, or how many. */
export function cyclesChoiceLabel(scope: CyclesCardScope): string {
  if (scope.all) return "All Open";
  if (scope.held.length === 0) return "None";
  return scope.held.length === 1 ? scope.held[0]!.name : `${scope.held.length} Cycles`;
}

/** The card's title for the cycles it is on, or null when it is on all open ones or none. */
export function cyclesCardTitle(scope: CyclesCardScope): string | null {
  if (scope.all || scope.held.length === 0) return null;
  return scope.held.map((one) => one.name).join(", ");
}
