/**
 * cycle-stub-count — how many stubs a cycle has, in words. A stub is a cycle
 * entry with no brief yet. Every surface that counts them says it this way,
 * as `tugtool cycle show` does.
 *
 * Pure: no React, no DOM, no store.
 *
 * @module lib/cycle-stub-count
 */

/** `1 stub`, or `14 stubs`. */
export const stubCountWords = (stubs: number): string => (stubs === 1 ? "1 stub" : `${stubs} stubs`);
