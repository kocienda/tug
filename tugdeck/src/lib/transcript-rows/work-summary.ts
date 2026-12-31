/**
 * work-summary — the names a written line goes by. A side model writes one line
 * for a stretch of finished work, and the line belongs to the stretch it saw:
 * its first call and its last. A stretch that gains a call has a new last call,
 * so the line written before no longer matches it.
 *
 * Pure.
 *
 * @module lib/transcript-rows/work-summary
 */

/** What a line speaks for. A turn whose work is one row begins and ends where the row does. */
export type WorkScope = "row" | "turn";

/** A stretch of finished work, by the `tool_use` ids it begins and ends with. */
export interface WorkStretch {
  scope: WorkScope;
  firstCall: string;
  lastCall: string;
}

/** The answers for finished work, by {@link workStretchKey}: the line written, or `""` when none could be. */
export type WorkSummaries = Readonly<Record<string, string>>;

export const workStretchKey = ({ scope, firstCall, lastCall }: WorkStretch): string =>
  `${scope} ${firstCall} ${lastCall}`;

/** The line written for `stretch`, or `undefined` when there is none, whether it was asked for or not. */
export const writtenLine = (summaries: WorkSummaries, stretch: WorkStretch): string | undefined =>
  summaries[workStretchKey(stretch)] || undefined;

/** A stretch to have a line written for. */
export interface WorkSummaryRequest extends WorkStretch {
  /** What was done, a few words for each part, oldest first. */
  work: readonly string[];
  /** What the assistant said just before the work, when it said anything. */
  said?: string;
}
