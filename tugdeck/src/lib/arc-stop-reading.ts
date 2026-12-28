/**
 * arc-stop-reading — what a stopped arc says about itself, in one place.
 *
 * A stop is one of three states, and they are not one state in three colours:
 * the user stopped it, it failed, or it is asking them something. Each has a
 * word that says which without repeating "stopped", and a `why` that says what
 * the word leaves out. The arc's line, the verbs' band, the compact mark, the
 * track's lit cell and the Wheel's row all read this.
 *
 * @module lib/arc-stop-reading
 */

import { ARC_ASK_STOP_WORD } from "./arc-ask-question";
import type { ArcRunState } from "./changeset-types";

/** The word every register says for an arc stopped on its question. */
export const ARC_ASKED_WORD = "Asked";

/**
 * `yours` is a gesture of the user's own and no fault; `asked` waits on their
 * answer; `failed` is every other stop.
 */
export type ArcStopKind = "yours" | "failed" | "asked";

export interface ArcStopReading {
  kind: ArcStopKind;
  /** The state in a word or two. */
  word: string;
  /** Where, and what the word leaves out. */
  why: string;
}

/** The log's words for a stop the user made, with what each says to them. */
const YOURS: ReadonlyMap<string, string> = new Map([
  ["stopped by user", "You stopped it"],
  ["card taken", "You took the card back"],
]);

/** A log word as the start of a sentence. */
function sentenceCase(word: string): string {
  return word.replace(/^api\b/, "API").replace(/^./, (first) => first.toUpperCase());
}

/** Which of the three a stop word is. Pure. */
export function arcStopKind(stopped: string): ArcStopKind {
  if (stopped === ARC_ASK_STOP_WORD) return "asked";
  return YOURS.has(stopped) ? "yours" : "failed";
}

/**
 * The reading of one stop: its log word, the stage it happened in, and the
 * server's sentence for it when there is one. Pure.
 */
export function arcStopReading(stop: {
  stopped: string;
  stage: string;
  why?: string | null;
}): ArcStopReading {
  const kind = arcStopKind(stop.stopped);
  const where = `in ${stop.stage}`;
  switch (kind) {
    case "asked":
      return { kind, word: ARC_ASKED_WORD, why: "waiting on your answer" };
    case "yours":
      return { kind, word: YOURS.get(stop.stopped)!, why: where };
    case "failed": {
      const why = stop.why ?? "";
      return {
        kind,
        word: sentenceCase(stop.stopped),
        why: why === "" ? where : `${where}, ${why}`,
      };
    }
  }
}

/** The reading of an arc's run record, or `null` while it is not stopped. Pure. */
export function arcRunStop(run: ArcRunState | null | undefined): ArcStopReading | null {
  if (run === null || run === undefined) return null;
  if (run.done === true || (run.stopped ?? "") === "") return null;
  return arcStopReading({
    stopped: run.stopped!,
    stage: run.stopped_stage ?? run.stage ?? "an unnamed stage",
    why: run.stopped_why,
  });
}
