/**
 * cycles-scope.ts — which cycles a full-size Cycles & Arcs card holds, as the
 * card saves it, and how what was saved is read back.
 *
 * It stands apart from the card's rules for its scope
 * (`components/arcs/cycles-card-scope`), so the shell can read a card's saved
 * scope without the card.
 *
 * @module lib/cycles-scope
 */

/** One cycle a card holds. Its name and checkout are kept so it can be named, and looked for, when no frame carries it. */
export interface HeldCycle {
  readonly id: string;
  readonly name: string;
  /** The checkout the cycle belongs to. */
  readonly dir: string;
}

export interface CyclesCardScope {
  /** Every open cycle, whichever they are. */
  readonly all: boolean;
  /** The cycles named, or, with `all`, every cycle the card has drawn. */
  readonly held: readonly HeldCycle[];
}

/** The cycle a scope is on when it names that one and no other, or null. */
export function onlyCycleOf(scope: CyclesCardScope): string | null {
  return !scope.all && scope.held.length === 1 ? scope.held[0]!.id : null;
}

/** A saved scope, or null when what was saved is not one. */
export function parseCyclesScope(saved: unknown): CyclesCardScope | null {
  if (typeof saved !== "object" || saved === null) return null;
  const { all, held } = saved as { all?: unknown; held?: unknown };
  if (typeof all !== "boolean" || !Array.isArray(held)) return null;
  const seen = new Set<string>();
  const kept: HeldCycle[] = [];
  for (const one of held as unknown[]) {
    if (typeof one !== "object" || one === null) continue;
    const { id, name, dir } = one as Record<string, unknown>;
    if (typeof id !== "string" || id === "" || seen.has(id)) continue;
    seen.add(id);
    kept.push({ id, name: typeof name === "string" ? name : id, dir: typeof dir === "string" ? dir : "" });
  }
  return { all, held: kept };
}
