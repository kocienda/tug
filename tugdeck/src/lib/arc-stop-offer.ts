/**
 * What an arc's stop receipt offers, read off the row alone.
 *
 * Two readers ask the same question of one row: the receipt block, which
 * renders the offer, and the transcript's supersession walk, which names the
 * one receipt per arc that offers the question dialog so the card can hold
 * itself while that question is up. They share this predicate so they cannot
 * disagree about which rows offer what. It lives in `lib` because the walk
 * does, and the walk may not reach into a component for it.
 *
 * Pure, and tested as data: the deck's tests are `bun:test` with no fake DOM.
 *
 * @module lib/arc-stop-offer
 */

import type { ParsedQuestion } from "@/components/tugways/chrome/session-question-dialog";

import { arcAskEvidence, arcAskQuestion } from "./arc-ask-question";
import { isArcAsk, type ParsedArcReceipt } from "./arc-receipt";

/**
 * Whether this row should end with the offer to pick the arc back up.
 *
 * Three facts, and **all three come from the row itself**. The receipt has to
 * be a stop; the transcript must not already carry a later row answering it;
 * and the stop must not be one of the two that end the arc, which the frozen
 * terminal sentence is the marker of.
 *
 * There is deliberately no fourth fact asking whether the arc is *still*
 * stopped, because the only way to ask is a live store and a receipt may not
 * read the present into a row that reports a past. What makes that safe is
 * the server: a resume on an arc carrying no stop binds and writes nothing, so
 * the worst case — an arc something else already resumed, still fronting a
 * button — is a press that changes nothing.
 */
export function shouldOfferResume(
  parsed: ParsedArcReceipt,
  superseded: boolean | undefined,
): boolean {
  return (
    parsed.outcome === "stopped" &&
    parsed.stop !== null &&
    !parsed.stop.terminal &&
    superseded !== true
  );
}

/** The caption under an ask's question: who is asking. */
export function arcAskCaption(stage: string): string {
  return `the ${stage} stage asks`;
}

/**
 * What a stop receipt offers.
 *
 * An **ask** that carries its question offers it as the app's question
 * dialog: one question built from the receipt's own text, each choice an
 * option with what it does, the recommended one first, a typed reply beside
 * them, and cancel as Keep Stopped. A receipt written with labels alone, or
 * with no choices at all, offers the same dialog with what it has. Beside it
 * stands what the stage verified, guessed and tried. Every other stop offers
 * the one Resume it always has.
 */
export type ArcStopOffer =
  | { kind: "resume" }
  | {
      kind: "ask";
      question: ParsedQuestion;
      caption: string;
      evidence: ReturnType<typeof arcAskEvidence>;
    };

/**
 * The offer a stop receipt makes, or `null` where {@link shouldOfferResume}
 * says there is nothing to offer.
 */
export function arcStopOffer(
  parsed: ParsedArcReceipt,
  superseded: boolean | undefined,
): ArcStopOffer | null {
  if (!shouldOfferResume(parsed, superseded) || parsed.stop === null) return null;
  // An ask whose question did not land is a stop with nothing to answer, so
  // it takes the plain offer rather than a dialog with no title.
  const question = isArcAsk(parsed) ? arcAskQuestion(parsed.stop) : null;
  if (question === null) return { kind: "resume" };
  return {
    kind: "ask",
    question,
    caption: arcAskCaption(parsed.stop.stage),
    evidence: arcAskEvidence(parsed.stop),
  };
}
