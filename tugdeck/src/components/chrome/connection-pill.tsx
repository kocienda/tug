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
 * The pill is quiet: a raised neutral surface, the tone carried by its glyph
 * alone (the spinner's, the check's, the alert's), so it reads as a status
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
import { TugPressable } from "@/components/tugways/tug-pressable";
import { TugTooltip } from "@/components/tugways/tug-tooltip";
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
    <div className="tugx-connection-pill-anchor" data-slot="connection-pill">
      {/* The overlay takes the pointer inside the pill and nowhere beside it (`overlay/overlay-claim.ts`). */}
      <div
        className="tugx-connection-pill"
        data-phase={snapshot.phase}
        data-fading={snapshot.fading ? "" : undefined}
        data-overlay-claim=""
        role="status"
        aria-live="polite"
      >
        <span className="tugx-connection-pill-glyph">
          <Glyph phase={snapshot.phase} />
        </span>
        <TugTooltip content={connectionPillDetail(snapshot)}>
          <span className="tugx-connection-pill-text">{connectionPillSentence(snapshot)}</span>
        </TugTooltip>
        {offersTry ? (
          <TugPressable
            className="tugx-connection-pill-try"
            data-testid="connection-pill-try"
            onClick={retryConnection}
          >
            Try Now
          </TugPressable>
        ) : null}
      </div>
    </div>,
    overlayRoot,
  );
}
