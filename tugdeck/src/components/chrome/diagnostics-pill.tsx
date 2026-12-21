/**
 * DiagnosticsPill — "Diagnostics on", at the window's top edge, for as long
 * as the switch is on.
 *
 * Turning Diagnostics on lets other programs on this Mac inspect Tug and
 * drive it, and the switch persists across a relaunch, so the on state has to
 * stay in sight: the pill stands from the first loaded reading of the bank
 * until the switch goes off or the user puts it away, in the page nothing
 * covers (it is one of the `AppGates`). It shares the top edge's centred row
 * with the connection and update pills, standing to their right when either
 * shows.
 *
 * Pressing it opens Settings on the Diagnostics section, through the gate
 * deck, since the overlay holds no Settings card of its own. Its `x` hides
 * it, as the update pill's does: the switch stays on, and Tug ▸ Diagnostics
 * On… stays in the menu for as long as it is, so the state is still in reach.
 * The hide lasts until the switch goes off (or the page reloads), so turning
 * Diagnostics on again brings the pill back.
 *
 * Laws: [L02] the switch enters through `useTugbankValue`; [L06] where it
 * stands is the edge row's, in CSS.
 *
 * @module components/chrome/diagnostics-pill
 */

import { Stethoscope } from "lucide-react";
import { type ReactElement, useEffect, useState } from "react";

import { DIAGNOSTICS_DOMAIN, DIAGNOSTICS_ENABLED_KEY } from "@tugproto/diagnostics-tools";

import { TugEdgePill } from "@/components/tugways/tug-edge-pill";
import { readSwitchValue } from "@/lib/diagnostics-switch";
import { useGateDeck } from "@/lib/gate-deck";
import type { TaggedValue } from "@/lib/tugbank-client";
import { useTugbankValue } from "@/lib/use-tugbank-value";

/** The master, read as the gates read it: only an on reading is on. */
function parseEnabled(entry: TaggedValue | undefined): boolean {
  return readSwitchValue(entry) === true;
}

export function DiagnosticsPill(): ReactElement | null {
  const enabled = useTugbankValue(DIAGNOSTICS_DOMAIN, DIAGNOSTICS_ENABLED_KEY, parseEnabled, false);
  const gateDeck = useGateDeck();
  const [hidden, setHidden] = useState(false);
  // The hide lasts while the switch is on and no longer.
  useEffect(() => {
    if (!enabled) setHidden(false);
  }, [enabled]);
  if (!enabled || hidden) return null;

  return (
    // The overlay takes the pointer inside the pill and nowhere beside it (`overlay/overlay-claim.ts`).
    <TugEdgePill
      anchorSlot="diagnostics-pill"
      className="tugx-diagnostics-pill"
      tone="accent"
      icon={<Stethoscope size={12} aria-hidden />}
      label="Diagnostics on"
      tooltip="Other programs on this Mac can inspect and control Tug. Turn Diagnostics off in Settings when you are done."
      onPress={() => gateDeck.revealSettings("diagnostics")}
      openLabel="Diagnostics on — open Settings → Diagnostics"
      openTestId="diagnostics-pill"
      onDismissPress={() => setHidden(true)}
      dismissLabel="Hide the Diagnostics notice"
      dismissTestId="diagnostics-pill-hide"
      data-overlay-claim=""
      role="status"
    />
  );
}
