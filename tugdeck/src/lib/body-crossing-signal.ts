/**
 * body-crossing-signal — what a card's page hears of its own crossing.
 *
 * The host tells a card's page when a plan that changes its box size begins
 * (`bodyCrossing` `begin`) and when it lands (`land`); `body-main` answers
 * both. A card that holds something still until the host is ready for it —
 * a section whose change is drawn under the crossing's cover — listens here,
 * so it hears the same message the page's own set-up does, in the same task.
 *
 * @module lib/body-crossing-signal
 */

/** The phases a card's page is told of its crossing. */
export type BodyCrossingPhase = "begin" | "land";

const listeners = new Set<(phase: BodyCrossingPhase) => void>();

/** Hear this page's crossings. Returns the unsubscribe. */
export function onBodyCrossing(listener: (phase: BodyCrossingPhase) => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

/** The host told this page of its crossing: `body-main` is the one caller. */
export function noteBodyCrossing(phase: BodyCrossingPhase): void {
  for (const listener of [...listeners]) listener(phase);
}
