/**
 * gallery-tug-jump-to-bottom-button.tsx — `TugJumpToBottomButton` as the
 * transcript uses it.
 *
 * The button is absolutely positioned and its host owns its visibility
 * through `data-visible`, so the page gives it a positioned box and shows it
 * shown and hidden. Its press is a command, `last-turn`, which travels the
 * responder chain to whatever owns the scroll; here the page's own responder
 * takes it and counts the presses [L11]. It is the one round (`rounded="full"`)
 * button the app has.
 *
 * @shows tug-jump-to-bottom-button
 *
 * @module components/tugways/cards/gallery-tug-jump-to-bottom-button
 */

import React, { useId, useState } from "react";

import { TugJumpToBottomButton } from "@/components/tugways/tug-jump-to-bottom-button";
import { TugLabel } from "@/components/tugways/tug-label";
import { useResponder } from "@/components/tugways/use-responder";
import { TUG_ACTIONS } from "@/components/tugways/action-vocabulary";

const boxStyle: React.CSSProperties = {
  position: "relative",
  width: "240px",
  height: "96px",
  border: "1px dashed var(--tug7-element-global-border-normal-default-rest)",
  borderRadius: "6px",
};

export function GalleryTugJumpToBottomButton() {
  const [presses, setPresses] = useState(0);
  const { ResponderScope, responderRef } = useResponder({
    id: useId(),
    actions: {
      [TUG_ACTIONS.LAST_TURN]: () => setPresses((n) => n + 1),
    },
  });

  return (
    <ResponderScope>
    <div
      className="cg-content"
      data-testid="gallery-tug-jump-to-bottom-button"
      ref={responderRef as (el: HTMLDivElement | null) => void}
    >
      <div className="cg-section">
        <TugLabel size="2xs" volume="eyebrow" className="cg-section-title">data-visible</TugLabel>
        <div style={{ display: "flex", gap: "16px" }}>
          {(["true", "false"] as const).map((visible) => (
            <div key={visible} style={{ display: "flex", flexDirection: "column", gap: "4px" }}>
              <TugLabel size="2xs" volume="calm">{`data-visible="${visible}"`}</TugLabel>
              <div style={boxStyle}>
                <TugJumpToBottomButton data-visible={visible} aria-label="Jump to latest" />
              </div>
            </div>
          ))}
        </div>
        <TugLabel size="2xs" volume="calm">{`last-turn received: ${presses}`}</TugLabel>
      </div>
    </div>
    </ResponderScope>
  );
}
