/**
 * ConnectionPill — the deck's one word about losing tugcast, and how that
 * ended.
 *
 * It replaces the full-width caution strip the shell drew, which every card's
 * web view stood above: all the user saw was a yellow sliver flashing in the
 * gaps between cards. The pill is drawn in the page nothing covers (it is one
 * of the `AppGates`), at the window's top centre, the update pill's anchor,
 * and changes its one sentence in place as `connection-pill-store.ts` moves:
 *
 * - **reconnecting** — "Reconnecting to Tug's server", with the next try's
 *   countdown and Try Now while one is counting;
 * - **restoring** — the socket is back and the deck is rebuilding, saying so
 *   when the server restarted;
 * - **back** — "Reconnected", then a fade;
 * - **stuck** — "Tug's server isn't answering", with Try Now.
 *
 * The pill is a `TugEdgePill`: quiet in its neutral tone while it tries, its
 * success tone once back, its danger tone when stuck, so it reads as a status
 * rather than an alarm. Why the wire closed, when it said, is in the pill's
 * tooltip rather than its line.
 *
 * Laws: [L02] the snapshot enters through `useSyncExternalStore`; [L19]
 * `.tsx`/`.css` pair, `data-slot`.
 *
 * @module components/chrome/connection-pill
 */

import "./connection-pill.css";

import { Check, CircleAlert } from "lucide-react";
import type { ReactElement } from "react";
import { createPortal } from "react-dom";

import { TugProgressIndicator } from "@/components/tugways/tug-progress-indicator";
import { TugEdgePill, type TugEdgePillTone } from "@/components/tugways/tug-edge-pill";
import {
  retryConnection,
  useConnectionPill,
  type ConnectionPillSnapshot,
} from "@/lib/connection-pill-store";
import { useCanvasOverlay } from "@/lib/use-canvas-overlay";

/** The pill's one sentence. */
export function connectionPillSentence(snapshot: ConnectionPillSnapshot): string {
  switch (snapshot.phase) {
    case "reconnecting":
      return snapshot.countdown > 0
        ? `Reconnecting to Tug's server · next try in ${snapshot.countdown}s`
        : "Reconnecting to Tug's server…";
    case "restoring":
      return snapshot.restarted
        ? "Tug's server restarted · restoring your sessions…"
        : "Restoring your sessions…";
    case "back":
      return "Reconnected";
    case "stuck":
      return "Tug's server isn't answering";
    case "hidden":
      return "";
  }
}

export function connectionPillTone(phase: ConnectionPillSnapshot["phase"]): TugEdgePillTone {
  return phase === "back" ? "success" : phase === "stuck" ? "danger" : "neutral";
}

/** What the tooltip says: why the wire closed, when it said. */
export function connectionPillDetail(snapshot: ConnectionPillSnapshot): string {
  return snapshot.reason === null
    ? "Tug lost its connection to its server."
    : `Tug lost its connection to its server: ${snapshot.reason}.`;
}

function Glyph({ phase }: { phase: ConnectionPillSnapshot["phase"] }): ReactElement | null {
  switch (phase) {
    case "reconnecting":
      return <TugProgressIndicator variant="spinner" state="running" tone="caution" size={12} />;
    case "restoring":
      return <TugProgressIndicator variant="spinner" state="running" tone="action" size={12} />;
    case "back":
      return <Check size={13} aria-hidden />;
    case "stuck":
      return <CircleAlert size={13} aria-hidden />;
    case "hidden":
      return null;
  }
}

export function ConnectionPill(): ReactElement | null {
  const snapshot = useConnectionPill();
  const overlayRoot = useCanvasOverlay();
  if (snapshot.phase === "hidden") return null;

  const offersTry = snapshot.phase === "stuck" || (snapshot.phase === "reconnecting" && snapshot.countdown > 0);
  return createPortal(
    // The overlay takes the pointer inside the pill and nowhere beside it (`overlay/overlay-claim.ts`).
    <TugEdgePill
      anchorSlot="connection-pill"
      className="tugx-connection-pill"
      tone={connectionPillTone(snapshot.phase)}
      icon={<Glyph phase={snapshot.phase} />}
      label={connectionPillSentence(snapshot)}
      tooltip={connectionPillDetail(snapshot)}
      button={
        offersTry
          ? { label: "Try Now", onPress: retryConnection, "data-testid": "connection-pill-try" }
          : undefined
      }
      data-phase={snapshot.phase}
      data-fading={snapshot.fading ? "" : undefined}
      data-overlay-claim=""
      role="status"
      aria-live="polite"
    />,
    overlayRoot,
  );
}
