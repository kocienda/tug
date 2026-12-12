/**
 * VersionGate — the app-wide, blocking "update macOS" gate. A sibling of
 * {@link ConfigureTug} at the deck root, drawn on `TugModalPanel` with the alert
 * chrome (portalled into the canvas overlay, `tug-alert-overlay`/
 * `tug-alert-content` at z 99990/99991). It opens only when the host macOS
 * version is *known* to be below its line's floor ([P05], Spec S02); above the
 * floor — or while the host is still unknown (pre-handshake) — it renders
 * nothing and the deck/ConfigureTug proceed.
 *
 * Precedence: the gate wins over ConfigureTug. Both read `useVersionGateOpen`, and
 * ConfigureTug suppresses its own `open` while the gate is open, so the two
 * app-modals never stack (Spec S02).
 *
 * No dismiss — like ConfigureTug, this is strictly required. Pure read of
 * `hostInfoStore` via the gate derivation ([L02]).
 */

import { TriangleAlert } from "lucide-react";
import type { ReactElement } from "react";
import { useHostInfo } from "@/lib/host-info-store";
import { useVersionGateOpen, requiredMinimumLabel } from "@/lib/macos-support";
import { usePublishAppModalOpen } from "@/lib/app-modal-store";
import { TugModalPanel } from "@/components/tugways/tug-modal-panel";
import "./version-gate.css";

export function VersionGate(): ReactElement {
  const open = useVersionGateOpen();
  const host = useHostInfo();
  const required = requiredMinimumLabel(host);

  // Freeze the deck's card count while the gate is up ([B01]): the menu bar
  // is not inside Radix's focus trap, so ⌘N would open a card behind it.
  usePublishAppModalOpen("version-gate", open);

  return (
    // Strictly required: nothing dismisses it (`cancel: none`), focus lands
    // nowhere at open, and it leaves by the overlays' shared exit should it
    // ever close while the app runs. The panel's in-jail key sink keeps the
    // engine's park inside Radix's trapped focus scope.
    <TugModalPanel
      open={open}
      exit="fade"
      cancel={{ via: "none" }}
      initialFocus={null}
      icon={<TriangleAlert />}
      title="Update macOS to Continue"
      messageAs="div"
      message={
        <>
          <p>
            Requires macOS {required} or later.
            {host !== null ? ` This Mac is running macOS ${host.version}.` : ""}
          </p>
          <p className="tug-version-gate-hint">
            Update in System Settings → General → Software Update, then
            reopen Tug.
          </p>
        </>
      }
      className="tug-version-gate"
      data-slot="tug-version-gate"
    />
  );
}
