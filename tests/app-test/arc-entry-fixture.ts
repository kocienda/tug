/**
 * arc-entry-fixture.ts — reaching a bound arc's own reading in the raised
 * shade.
 *
 * The shade draws the cycle body for every bound arc: the cycle that holds
 * it, or, while none does, the cycle of one it is about to be. The arc is the
 * one line under the map there, open as the shade rises while the arc runs
 * in the card's session, and closed otherwise until it is pressed. The line draws
 * the arc's tile and beside it, as the sidebar card does, two lines: its session
 * and arc over its track (`ARC_SHADE_MARK`); the arc's title stands in the
 * shade's head (`ARC_SHADE_TITLE`). Opening it shows the arc's
 * live ledger and, in its foot, the arc, its session and its brief. Its verbs
 * stand in the shade's own foot, pinned under every page, whether or not the
 * entry is open. A test whose arc is on no cycle finds it as entry 1.
 */

import type { App } from "./_harness";

/** The raised shade. */
export const RAISED_SHADE = '[data-slot="session-arc-shade"][data-raised="true"]';

/** Entry 1's asset in the raised shade: a bound arc on no cycle is that entry. */
export const ARC_ENTRY = `${RAISED_SHADE} [data-slot="cycle-surface-asset"][data-asset="e1"]`;

/** The entry's line, which a press opens and closes it by. */
export const ARC_ENTRY_HEADLINE = `${ARC_ENTRY} [data-slot="cycle-arc-line"]`;

/** The arc in hand's title, in the shade's head beside the cycle's name. */
export const ARC_SHADE_TITLE = `${RAISED_SHADE} [data-slot="cycle-surface-header"] [data-slot="cycle-mapped-arc-title"]`;

/** How the arc in hand stands, its track while it runs, on its line under its session and arc. */
export const ARC_SHADE_MARK = `${RAISED_SHADE} [data-slot="cycle-arc-line"] [data-slot="cycle-arc-head"] > .tug-cycle-arc-mark`;

/** The arc's entry while it is open: its line, and what the line opens. */
export const ARC_ENTRY_BODY = `${ARC_ENTRY}[data-open]`;

/** The shade's pinned foot, where the arc in hand's verbs stand. */
export const ARC_ENTRY_VERBS = `${RAISED_SHADE} [data-slot="cycle-shade-foot"]`;

/** What the open entry's line opens: its ledger, its notes and its foot. */
export const ARC_ENTRY_OPEN = `${ARC_ENTRY_BODY} [data-slot="cycle-arc-open"]`;

/** The open entry's foot: the arc, its session and its brief. */
export const ARC_ENTRY_FOOT = `${ARC_ENTRY_OPEN} [data-slot="cycle-arc-foot"]`;

/**
 * With the shade raised, wait for its rise to end, open the arc's entry if it
 * is closed, and wait for what it opens to draw.
 */
export async function openArcEntry(app: App, cardId = "A", timeoutMs = 10_000): Promise<void> {
  await app.body(cardId).waitForCondition<boolean>(
    `(() => {
       const shade = document.querySelector(${JSON.stringify(RAISED_SHADE)});
       if (shade === null || document.querySelector(${JSON.stringify(ARC_ENTRY_HEADLINE)}) === null) return false;
       return shade.getAnimations().length === 0 && getComputedStyle(shade).transform === "none";
     })()`,
    { timeoutMs },
  );
  const open = await app
    .body(cardId)
    .evalJS<boolean>(`document.querySelector(${JSON.stringify(`${ARC_ENTRY}[data-open]`)}) !== null`);
  if (!open) await app.body(cardId).click(ARC_ENTRY_HEADLINE);
  await app.body(cardId).waitForCondition<boolean>(
    `document.querySelector(${JSON.stringify(ARC_ENTRY_FOOT)}) !== null`,
    { timeoutMs },
  );
}
