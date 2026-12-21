/**
 * AppGates — the app-modals and the update notice, in the one page that
 * shows them.
 *
 * Where the host keeps an overlay above the cards ([B07]) these mount in the
 * overlay page (`overlay/overlay-root.tsx`), the one page nothing covers; in
 * a page the host serves no overlay — a plain browser — the shell mounts them
 * itself (`deck-manager.ts`). Either way it is this one tree, reading the
 * deck through {@link GateDeckContext} rather than the card deck, so neither
 * page has a second copy of what they show.
 *
 * - `VersionGate` — app-wide blocking "update macOS" gate. Opens only when
 *   the host version is known-below its line's floor; takes precedence over
 *   ConfigureTug (which suppresses itself while the gate is open) so the two
 *   app-modals never stack (Spec S02).
 * - `RestoreGate` — app-wide blocking restore gate. A cold restore's
 *   reveal is one uninterruptible task on the thread every card shares, so
 *   the app answers nothing while it runs; the gate says so for exactly that
 *   long. Suppresses itself under the version gate.
 * - `ConfigureTug` — app-wide blocking setup wizard. Covers the deck until
 *   Claude Code is installed, signed in, and the first session is opened.
 * - `UpdateTug` and `UpdatePill` — the update wizard and its modeless pill,
 *   which hand one zoom rect between them and so share a page.
 * - `ConnectionPill` — the word about losing tugcast and getting it back,
 *   which must stand above every card. The update pill steps aside for it.
 * - `DiagnosticsPill` — "Diagnostics on", standing while the switch that lets
 *   other programs inspect and drive Tug is on.
 * - `WorkspaceNameDialog` — the name New Workspace and Duplicate
 *   Workspace ask for before they make anything, the question the shell
 *   asked (`workspace-name-request.ts`), answered through the gate deck.
 *
 * The three pills share the top edge as one centred row (`EdgeNotices`), so
 * two that show at once stand side by side — the connection or update pill
 * on the left, Diagnostics on the right — rather than on one anchor.
 *
 * @module components/chrome/app-gates
 */

import React from "react";
import { createPortal } from "react-dom";

import { ConnectionPill } from "@/components/chrome/connection-pill";
import { DiagnosticsPill } from "@/components/chrome/diagnostics-pill";
import { UpdatePill } from "@/components/chrome/update-pill";
import { ConfigureTug } from "./configure-tug";
import { RestoreGate } from "@/components/chrome/restore-gate";
import { VersionGate } from "@/components/chrome/version-gate";
import { WorkspaceNameDialog } from "@/components/chrome/workspace-name-dialog";
import { TugEdgePillRow } from "@/components/tugways/tug-edge-pill";
import { useCanvasOverlay } from "@/lib/use-canvas-overlay";
import { UpdateTug } from "./update-tug";

/**
 * The top edge's notices, in one row, left to right. The connection pill
 * and the update pill never show together (the update pill steps aside), so
 * whichever stands takes the left, and Diagnostics stands to its right.
 */
function EdgeNotices(): React.ReactElement {
  const overlayRoot = useCanvasOverlay();
  return createPortal(
    <TugEdgePillRow>
      <ConnectionPill />
      <UpdatePill />
      <DiagnosticsPill />
    </TugEdgePillRow>,
    overlayRoot,
  );
}

export function AppGates(): React.ReactElement {
  return (
    <>
      <VersionGate />
      <RestoreGate />
      <ConfigureTug />
      <UpdateTug />
      <EdgeNotices />
      <WorkspaceNameDialog />
    </>
  );
}
