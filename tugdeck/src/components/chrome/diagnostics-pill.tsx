/**
 * DiagnosticsPill — "Diagnostics on", at the window's edge, for as long as
 * the switch is on.
 *
 * Turning Diagnostics on lets other programs on this Mac inspect Tug and
 * drive it, and the switch persists across a relaunch, so the on state has to
 * stay in sight: the pill stands from the first loaded reading of the bank
 * until the switch goes off, in the page nothing covers (it is one of the
 * `AppGates`). It sits at the top edge's right end, so it stands beside the
 * connection and update pills at the centre rather than taking their anchor.
 *
 * Pressing it opens Settings on the Diagnostics section, through the gate
 * deck, since the overlay holds no Settings card of its own. It has no
 * dismiss: the way to take it down is to turn the switch off.
 *
 * Laws: [L02] the switch enters through `useTugbankValue`; [L06] where it
 * stands is the edge pill's `align`, in CSS.
 *
 * @module components/chrome/diagnostics-pill
 */

import { Stethoscope } from "lucide-react";
import type { ReactElement } from "react";
import { createPortal } from "react-dom";

import { DIAGNOSTICS_DOMAIN, DIAGNOSTICS_ENABLED_KEY } from "@tugproto/diagnostics-tools";

import { TugEdgePill } from "@/components/tugways/tug-edge-pill";
import { readSwitchValue } from "@/lib/diagnostics-switch";
import { useGateDeck } from "@/lib/gate-deck";
import type { TaggedValue } from "@/lib/tugbank-client";
import { useCanvasOverlay } from "@/lib/use-canvas-overlay";
import { useTugbankValue } from "@/lib/use-tugbank-value";

/** The master, read as the gates read it: only an on reading is on. */
function parseEnabled(entry: TaggedValue | undefined): boolean {
  return readSwitchValue(entry) === true;
}

export function DiagnosticsPill(): ReactElement | null {
  const enabled = useTugbankValue(DIAGNOSTICS_DOMAIN, DIAGNOSTICS_ENABLED_KEY, parseEnabled, false);
  const gateDeck = useGateDeck();
  const overlayRoot = useCanvasOverlay();
  if (!enabled) return null;

  return createPortal(
    // The overlay takes the pointer inside the pill and nowhere beside it (`overlay/overlay-claim.ts`).
    <TugEdgePill
      anchorSlot="diagnostics-pill"
      align="end"
      className="tugx-diagnostics-pill"
      icon={<Stethoscope size={12} aria-hidden />}
      label="Diagnostics on"
      tooltip="Other programs on this Mac can inspect and control Tug. Turn Diagnostics off in Settings when you are done."
      onPress={() => gateDeck.revealSettings("diagnostics")}
      openLabel="Diagnostics on — open Settings → Diagnostics"
      openTestId="diagnostics-pill"
      data-overlay-claim=""
      role="status"
    />,
    overlayRoot,
  );
}
