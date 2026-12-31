/**
 * transcript-view.ts — how a launch's transcripts are drawn, condensed or
 * verbose, and how a test changes it.
 *
 * Every launch opens a bank of its own, and a new bank reads Condensed. Most
 * tests read calls as separate blocks, so a launch is told Verbose unless it
 * asks for Condensed. A bank a test hands from one launch to the next keeps
 * what it holds, as a user's does.
 */

import type { BodyApp } from "./index";
import { tugbankRead, tugbankWrite } from "./tugbank-helpers";

export type TranscriptView = "condensed" | "verbose";

const DOMAIN = "dev.tugapp.transcript";
const KEY = "view";

/** Store `view` in the bank at `bankPath`, or Verbose where none is asked for and none is held. */
export function seedTranscriptView(bankPath: string, view: TranscriptView | undefined): void {
  if (view === undefined && tugbankRead(bankPath, DOMAIN, KEY) !== null) return;
  tugbankWrite(bankPath, DOMAIN, KEY, "string", view ?? "verbose");
}

/** An expression: whether the page draws its transcripts condensed. */
export const TRANSCRIPT_CONDENSED = `document.documentElement.hasAttribute("data-transcript-condensed")`;

/** Choose `view` as Settings does, and wait for the card's page to draw by it. */
export async function setTranscriptView(card: BodyApp, view: TranscriptView): Promise<void> {
  // The page answers with a plain value; the wait below is what reads the result.
  await card.evalJS(`(function () {
    fetch("/api/defaults/${DOMAIN}/${KEY}", {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ kind: "string", value: ${JSON.stringify(view)} }),
    });
    return true;
  })()`);
  await card.waitForCondition<boolean>(`${TRANSCRIPT_CONDENSED} === ${view === "condensed"}`, { timeoutMs: 10_000 });
}
