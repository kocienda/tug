/**
 * gallery-tug-popup-menu.tsx — `TugPopupMenu` page for the Component Gallery.
 *
 * The menu a press opens, composed with the trigger its site already has: an
 * icon button's options menu with labels, separators, a submenu, a disabled
 * item and a selected one, as the cycle rail and the Cards card hold theirs;
 * and a push button whose items are commands, each with an `action` and a
 * `value` that travel the responder chain. A menu whose choice is private to
 * its view takes `onSelect`.
 *
 * @shows tug-popup-menu
 * @module components/tugways/cards/gallery-tug-popup-menu
 */

import React, { useId, useState } from "react";
import { ChevronDown, MoreHorizontal, Paintbrush, Pencil, Trash2 } from "lucide-react";

import { TugPopupMenu, type TugPopupMenuEntry } from "@/components/tugways/tug-popup-menu";
import { TugIconButton } from "@/components/tugways/tug-icon-button";
import { TugPushButton } from "@/components/tugways/tug-push-button";
import { TugLabel } from "@/components/tugways/tug-label";
import { TugSeparator } from "@/components/tugways/tug-separator";
import { useResponderForm } from "@/components/tugways/use-responder-form";
import { TUG_ACTIONS } from "@/components/tugways/action-vocabulary";

const OPTIONS: TugPopupMenuEntry[] = [
  { type: "label", label: "Arc" },
  { id: "rename", label: "Rename…", icon: <Pencil size={12} />, shortcut: "⌘R" },
  { id: "pinned", label: "Pinned", selected: true },
  {
    type: "sub",
    label: "Theme",
    icon: <Paintbrush size={12} />,
    items: [
      { id: "theme-ironclad", label: "Ironclad", selected: true },
      { id: "theme-sloop", label: "Sloop" },
    ],
  },
  { type: "separator" },
  { id: "replay", label: "Replay (nothing to replay)", disabled: true },
  { id: "discard", label: "Discard…", icon: <Trash2 size={12} />, description: "Keeps the brief" },
];

const ROW: React.CSSProperties = { display: "flex", gap: "16px", alignItems: "center" };

export function GalleryTugPopupMenu() {
  const [chosen, setChosen] = useState("nothing yet");
  const sizeMenuId = useId();

  const sizes: TugPopupMenuEntry[] = [
    { id: "sm", label: "Small", action: TUG_ACTIONS.SET_VALUE, value: "Small" },
    { id: "md", label: "Medium", action: TUG_ACTIONS.SET_VALUE, value: "Medium" },
    { id: "lg", label: "Large", action: TUG_ACTIONS.SET_VALUE, value: "Large" },
  ];

  const { ResponderScope, responderRef } = useResponderForm({
    setValueString: { [sizeMenuId]: setChosen },
  });

  return (
    <ResponderScope>
      <div
        className="cg-content"
        data-testid="gallery-tug-popup-menu"
        ref={responderRef as (el: HTMLDivElement | null) => void}
      >
        <div className="cg-section">
          <TugLabel size="2xs" volume="eyebrow" className="cg-section-title">An options menu — choice private to the view</TugLabel>
          <div style={ROW}>
            <TugPopupMenu
              trigger={<TugIconButton icon={<MoreHorizontal />} aria-label="Options for gallery-conformance" size="2xs" />}
              align="end"
              items={OPTIONS}
              onSelect={(id) => setChosen(id)}
              data-testid="gallery-tug-popup-menu-options"
            />
            <TugLabel size="xs" volume="calm">Labels, a submenu, a separator, a disabled item</TugLabel>
          </div>
        </div>

        <TugSeparator />

        <div className="cg-section">
          <TugLabel size="2xs" volume="eyebrow" className="cg-section-title">Commands — each item travels the chain</TugLabel>
          <div style={ROW}>
            <TugPopupMenu
              trigger={
                <TugPushButton emphasis="outlined" size="sm" trailing={<ChevronDown size={12} />}>
                  Size
                </TugPushButton>
              }
              items={sizes}
              senderId={sizeMenuId}
              data-testid="gallery-tug-popup-menu-sizes"
            />
          </div>
        </div>

        <TugSeparator />

        <TugLabel size="2xs" volume="calm" data-testid="gallery-tug-popup-menu-result">{`Chosen: ${chosen}`}</TugLabel>
      </div>
    </ResponderScope>
  );
}
