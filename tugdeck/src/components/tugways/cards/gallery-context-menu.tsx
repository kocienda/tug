/**
 * gallery-context-menu.tsx -- TugContextMenu as the app uses it.
 *
 * The app's context menu is a viewer's: right-click the surface for a set of
 * modes, the one in force marked with a check, then a separator, then
 * commands whose shortcut hints are read from the keymap. Every item carries
 * a typed `action` and travels the responder chain; the mode items carry a
 * `value`, and the page's `setValueString` binding sets the mode the check
 * reads back [L11]. A command that cannot run here is shown disabled.
 *
 * @shows tug-context-menu
 *
 * @module components/tugways/cards/gallery-context-menu
 */

import React, { useId, useState } from "react";
import { useSyncExternalStore } from "@/lib/gesture-scope";
import { Check } from "lucide-react";
import { TugContextMenu } from "../tug-context-menu";
import type { TugContextMenuEntry } from "../tug-context-menu";
import { TUG_ACTIONS } from "@/components/tugways/action-vocabulary";
import { commandShortcut, keymapRegistry } from "@/components/tugways/keymap-registry";
import { useResponderForm } from "@/components/tugways/use-responder-form";
import { TugLabel } from "@/components/tugways/tug-label";

const regionStyle: React.CSSProperties = {
  padding: "2rem",
  borderRadius: "0.5rem",
  backgroundColor: "var(--tug7-surface-field-primary-normal-plain-rest)",
  border: "1px dashed var(--tug7-element-global-border-normal-default-rest)",
  textAlign: "center",
  fontSize: "0.875rem",
  color: "var(--tug7-element-field-text-normal-placeholder-rest)",
  userSelect: "none",
};

const MODES: Record<string, string> = { continuous: "Continuous Scroll", single: "Single Page", two: "Two Pages" };

function check(active: boolean): React.ReactNode {
  return active ? <Check size={14} aria-hidden="true" /> : undefined;
}

export function GalleryContextMenu() {
  // The shortcut hints read the keymap registry at render time, so it is a
  // subscription ([L02]) — a live rebind repaints the hints.
  useSyncExternalStore(keymapRegistry.subscribe, keymapRegistry.getSnapshot, () => 0);
  const [mode, setMode] = useState("continuous");
  const menuId = useId();
  const { ResponderScope, responderRef } = useResponderForm({
    setValueString: { [menuId]: setMode },
  });

  const items: TugContextMenuEntry<string>[] = [
    ...Object.entries(MODES).map(([value, label]) => ({
      action: TUG_ACTIONS.SET_VALUE,
      value,
      label,
      icon: check(mode === value),
    })),
    { type: "separator" },
    { action: TUG_ACTIONS.COPY, label: "Copy", shortcut: commandShortcut(TUG_ACTIONS.COPY) },
    { action: TUG_ACTIONS.SELECT_ALL, label: "Select All", shortcut: commandShortcut(TUG_ACTIONS.SELECT_ALL) },
    { action: TUG_ACTIONS.PASTE, label: "Paste", shortcut: commandShortcut(TUG_ACTIONS.PASTE), disabled: true },
  ];

  return (
    <ResponderScope>
    <div
      className="cg-content"
      data-testid="gallery-context-menu"
      ref={responderRef as (el: HTMLDivElement | null) => void}
    >
      <div className="cg-section">
        <TugLabel size="2xs" volume="eyebrow" className="cg-section-title">A Viewer's Menu</TugLabel>
        <TugLabel size="2xs" volume="calm">{`Mode: ${MODES[mode]}`}</TugLabel>
        <div style={{ maxWidth: "480px" }}>
          <TugContextMenu items={items} senderId={menuId}>
            <div style={regionStyle} data-testid="ctx-region">Right-click here</div>
          </TugContextMenu>
        </div>
      </div>
    </div>
    </ResponderScope>
  );
}
