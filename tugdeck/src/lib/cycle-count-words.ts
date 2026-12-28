/**
 * cycle-count-words — what stands beside a cycle's landed count, in words:
 * its open questions, its checklists' items and its stubs. Only arcs land, so
 * none of these is ever in the fraction. Every surface that counts them says
 * it this way and in this order, as `tugtool cycle show` does.
 *
 * Pure: no React, no DOM, no store.
 *
 * @module lib/cycle-count-words
 */

/** What a cycle counts beside its arcs. */
export interface CycleBesideCounts {
  /** How many spikes are still to be answered. */
  questions: number;
  /** How many items of its checklists are settled, of `items`. */
  checked: number;
  items: number;
  /** How many entries have no brief yet. */
  stubs: number;
}

/** A cycle's whole count: the arcs landed of all of them, and what stands beside them. */
export interface CycleCounts extends CycleBesideCounts {
  landed: number;
  total: number;
}

/** `1 stub`, or `14 stubs`. */
export const stubCountWords = (stubs: number): string => (stubs === 1 ? "1 stub" : `${stubs} stubs`);

/** `1 open question`, `3/7 checked` and `1 stub`, each left out when there is none of it. */
export function cycleBesideWords(counts: Readonly<CycleBesideCounts>): string[] {
  const { questions, checked, items, stubs } = counts;
  return [
    ...(questions > 0 ? [questions === 1 ? "1 open question" : `${questions} open questions`] : []),
    ...(items > 0 ? [`${checked}/${items} checked`] : []),
    ...(stubs > 0 ? [stubCountWords(stubs)] : []),
  ];
}
