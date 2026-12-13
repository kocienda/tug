/**
 * text-entry-dispatch — the one builder of what a text field reports.
 *
 * A text field that reports through the chain says one of three things, and
 * says it the same way whichever field it is ([L11]):
 *
 *   - `change` — the value moved (a keystroke, an accepted completion):
 *     `set-value` at phase `change`, carrying the value.
 *   - `commit` — the field came to rest on a value (blur, Enter, an item
 *     accepted): `set-value` at phase `commit`, carrying the value.
 *   - `submit` — the user asked to act on the field (Enter): `submit` at
 *     phase `discrete`, carrying no value.
 *
 * `TugComboBox` and `TugValueInput` build every event they dispatch here, so
 * the two surfaces cannot drift.
 */

import { TUG_ACTIONS } from "../action-vocabulary";
import type { ActionEvent } from "../responder-chain";

/** The three moments a text field reports. */
export type TextEntryMoment = "change" | "commit" | "submit";

/**
 * Build the event a text field dispatches for `moment`. `value` is carried
 * on `change` and `commit` and ignored on `submit`, whose event has no
 * `value` key at all.
 */
export function textEntryEvent(
  moment: TextEntryMoment,
  sender: string,
  value?: string | number,
): ActionEvent {
  if (moment === "submit") {
    return { action: TUG_ACTIONS.SUBMIT, sender, phase: "discrete" };
  }
  return { action: TUG_ACTIONS.SET_VALUE, value, sender, phase: moment };
}

/**
 * The resting value a text field last reported at phase `commit`, so that
 * leaving the field on that same value does not report it a second time.
 *
 * An explicit commit (an accepted item, Enter) always reports. Focus leaving
 * reports only a value the field has not already reported: Enter followed by
 * the field losing focus is one commit, not two, while leaving a field whose
 * value moved since its last commit still reports where it came to rest.
 */
export class TextEntryRestingValue {
  private last: string | null = null;

  /** Whether a commit of `value` caused by focus leaving is news. */
  leavingCommits(value: string): boolean {
    return this.last !== value;
  }

  /** Record that `value` was just reported at phase `commit`. */
  committed(value: string): void {
    this.last = value;
  }
}
