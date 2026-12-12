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
 * `TugComboBox`, `TugInput` (with a `senderId`) and `TugValueInput` build
 * every event they dispatch here, so the three surfaces cannot drift.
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
