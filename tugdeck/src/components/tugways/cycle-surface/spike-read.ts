/**
 * spike-read — what an opened spike says: its options and how each stands,
 * the drops its answer suggests, and what stays dropped once it is asked
 * again.
 *
 * Which entries are still suggested is the server's to say; this names them.
 * An entry the cycle does not hold is not named, so a spike on no cycle has
 * no drops to say.
 *
 * Pure: no React, no DOM, and no store.
 *
 * @module components/tugways/cycle-surface/spike-read
 */

import { cycleMayDrop, type CycleReadEntry } from "@/components/tugways/cycle-surface/cycle-read";
import type { SpikeTriedWire, SpikeWire } from "@/lib/changeset-types";

/** The cycle a spike stands on, as far as its opened body needs it. */
export interface SpikePlace {
  entries: readonly Pick<CycleReadEntry, "n" | "title" | "state" | "stub">[];
  /** The entries its answer suggests dropping that can still be dropped. */
  suggested: readonly number[];
}

/** One option: `open` while nothing is chosen, then the `answer` or `passed` over. */
export interface SpikeOptionRead {
  n: number;
  label: string;
  found?: string;
  /**
   * `Suggests dropping 5 · Title`, leaving out any already dropped. Absent on
   * the answer, whose drops have rows of their own.
   */
  drops?: string;
  standing: "open" | "answer" | "passed";
}

/** One drop the answer suggested, and what became of it. */
export interface SpikeSuggestionRead {
  n: number;
  text: string;
  standing: "suggested" | "kept" | "dropped";
  /** Whether it can still be dropped: a kept one can, should the user think again. */
  mayDrop: boolean;
}

/** What an opened spike says. */
export interface SpikeRead {
  options: readonly SpikeOptionRead[];
  suggestions: readonly SpikeSuggestionRead[];
  /** While the question is open, the entries its options name that are dropped and stay so. */
  staysDropped?: string;
}

const NOWHERE: SpikePlace = { entries: [], suggested: [] };

/** "a", "a and b", "a, b and c". */
const listed = (names: readonly string[]): string =>
  names.length <= 1 ? names.join("") : `${names.slice(0, -1).join(", ")} and ${names[names.length - 1]}`;

const named = (entry: Pick<CycleReadEntry, "n" | "title">): string => `${entry.n} · ${entry.title}`;

export function readSpike(spike: SpikeWire, place: SpikePlace = NOWHERE): SpikeRead {
  const heldIn = (drops: readonly number[]) => place.entries.filter((e) => drops.includes(e.n));
  const chosen = spike.state === "answered" ? spike.options.find((o) => o.n === spike.answer) : undefined;
  const options = spike.options.map((option): SpikeOptionRead => {
    const standing = chosen === undefined ? "open" : option === chosen ? "answer" : "passed";
    const drops = standing === "answer" ? [] : heldIn(option.drops ?? []).filter((e) => e.state !== "dropped");
    return {
      n: option.n,
      label: option.label,
      ...(option.found !== undefined ? { found: option.found } : {}),
      ...(drops.length > 0 ? { drops: `Suggests dropping ${listed(drops.map(named))}` } : {}),
      standing,
    };
  });
  const suggestions = heldIn(chosen?.drops ?? []).flatMap((entry): SpikeSuggestionRead[] => {
    const made = (standing: SpikeSuggestionRead["standing"], text: string): SpikeSuggestionRead[] => [
      { n: entry.n, text, standing, mayDrop: cycleMayDrop(entry) },
    ];
    if (entry.state === "dropped") return made("dropped", `Dropped ${named(entry)}`);
    if (place.suggested.includes(entry.n)) return made("suggested", `Drop ${named(entry)}?`);
    if (spike.kept?.includes(entry.n) === true) return made("kept", `Kept ${named(entry)}`);
    // It is running or has landed, so there is nothing left to suggest.
    return [];
  });
  const gone =
    spike.state === "open"
      ? heldIn(spike.options.flatMap((o) => o.drops ?? [])).filter((e) => e.state === "dropped")
      : [];
  return {
    options,
    suggestions,
    ...(gone.length > 0
      ? { staysDropped: `${listed(gone.map(named))} ${gone.length === 1 ? "stays" : "stay"} dropped, whatever the answer.` }
      : {}),
  };
}

/** What was made to find out: `Mockup · Shelf heights`. */
export const spikeTriedWords = (tried: Pick<SpikeTriedWire, "by" | "name">): string =>
  `${tried.by === "mockup" ? "Mockup" : "Code test"} · ${tried.name}`;
