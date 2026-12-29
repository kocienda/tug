/**
 * gallery-tug-modal-panel.tsx — `TugModalPanel` demo tab for the Component
 * Gallery.
 *
 * A button raises an app-modal panel with a header, a body line and a
 * Cancel / OK footer, dismissed through the focus trap (Escape, ⌘.) or either
 * button. A second button raises it 600px wide with the large header.
 *
 * @shows tug-modal-panel
 *
 * @module components/tugways/cards/gallery-tug-modal-panel
 */

import React from "react";
import { Info } from "lucide-react";

import { TugModalPanel } from "@/components/tugways/tug-modal-panel";
import { TugPushButton } from "@/components/tugways/tug-push-button";
import { TugLabel } from "@/components/tugways/tug-label";

export function GalleryTugModalPanel() {
  const [open, setOpen] = React.useState(false);
  const [large, setLarge] = React.useState(false);
  const [answer, setAnswer] = React.useState<string>("none yet");
  const focusGroup = React.useId();

  const close = React.useCallback((value: string) => {
    setAnswer(value);
    setOpen(false);
  }, []);

  return (
    <div className="cg-content" data-testid="gallery-tug-modal-panel">
      <div className="cg-section">
        <TugLabel className="cg-section-title">App-modal panel</TugLabel>
        <TugPushButton
          size="sm"
          onClick={() => {
            setLarge(false);
            setOpen(true);
          }}
          data-testid="gallery-modal-panel-show"
        >
          Show Panel
        </TugPushButton>
        <TugPushButton
          size="sm"
          onClick={() => {
            setLarge(true);
            setOpen(true);
          }}
          data-testid="gallery-modal-panel-show-large"
        >
          Show Large Panel
        </TugPushButton>
        <TugLabel size="2xs" data-testid="gallery-modal-panel-answer">Last answer: {answer}</TugLabel>
        <TugModalPanel
          open={open}
          width={large ? "xwide" : "standard"}
          headerSize={large ? "lg" : "md"}
          cancel={{ via: "trap", onCancel: () => close("cancelled") }}
          initialFocus={`${focusGroup}:1`}
          icon={<Info />}
          title="Replace the open document?"
          message="The document on disk changed since it was opened."
          footer={
            <>
              <TugPushButton
                size="sm"
                emphasis="outlined"
                onClick={() => close("cancelled")}
                focusGroup={focusGroup}
                focusOrder={0}
              >
                Cancel
              </TugPushButton>
              <TugPushButton
                size="sm"
                emphasis="primary"
                onClick={() => close("confirmed")}
                focusGroup={focusGroup}
                focusOrder={1}
              >
                OK
              </TugPushButton>
            </>
          }
        >
          <TugLabel size="2xs">A body line sits between the header and the footer.</TugLabel>
        </TugModalPanel>
      </div>
    </div>
  );
}
