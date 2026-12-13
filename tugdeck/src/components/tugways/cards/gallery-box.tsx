/**
 * gallery-box.tsx -- TugBox as the app uses it.
 *
 * The app uses TugBox for one thing of its own: a `plain` container with no
 * inset whose `disabled` cascades to every control inside it, as the session
 * card's entry pane does while its session has errored. Its other use, the
 * labelled `group` variant, is the settings group, shown on that page. The
 * controls inside report through the chain as usual [L11]; the cascade needs
 * nothing from them.
 *
 * @shows tug-box
 * @module components/tugways/cards/gallery-box
 */

import React, { useId, useState } from "react";
import { TugBox } from "@/components/tugways/tug-box";
import { TugCheckbox } from "@/components/tugways/tug-checkbox";
import { TugSwitch } from "@/components/tugways/tug-switch";
import { TugInput } from "@/components/tugways/tug-input";
import { TugPushButton } from "@/components/tugways/tug-push-button";
import { TugSegmentedControl } from "@/components/tugways/tug-segmented-control";
import { useResponderForm } from "@/components/tugways/use-responder-form";
import { TugLabel } from "@/components/tugways/tug-label";
import { TugSeparator } from "@/components/tugways/tug-separator";

export function GalleryBox() {
  const [errored, setErrored] = useState(false);
  const [attach, setAttach] = useState(true);
  const [plan, setPlan] = useState(false);
  const [mode, setMode] = useState("ask");

  const erroredId = useId();
  const attachId = useId();
  const planId = useId();
  const modeId = useId();

  const { ResponderScope, responderRef } = useResponderForm({
    toggle: {
      [erroredId]: setErrored,
      [attachId]: setAttach,
      [planId]: setPlan,
    },
    selectValue: {
      [modeId]: setMode,
    },
  });

  return (
    <ResponderScope>
    <div
      className="cg-content"
      data-testid="gallery-box"
      ref={responderRef as (el: HTMLDivElement | null) => void}
    >
      <div className="cg-section">
        <TugLabel size="2xs" volume="eyebrow" className="cg-section-title">Disabled Cascade</TugLabel>
        <TugLabel size="2xs" volume="calm">
          The box is `plain`, with no inset, so it draws nothing of its own. Turn
          on "Session errored" and every control inside it is disabled at once,
          as the session card's entry pane is.
        </TugLabel>
        <TugSwitch size="md" label="Session errored" checked={errored} senderId={erroredId} />
        <TugBox variant="plain" inset={false} disabled={errored}>
          <div style={{ display: "flex", flexDirection: "column", gap: "8px", maxWidth: "420px" }}>
            <TugInput size="sm" placeholder="Ask anything" aria-label="Prompt" />
            <div style={{ display: "flex", gap: "12px", alignItems: "center", flexWrap: "wrap" }}>
              <TugCheckbox size="sm" label="Attach context" checked={attach} senderId={attachId} />
              <TugSwitch size="sm" label="Plan first" checked={plan} senderId={planId} />
              <TugSegmentedControl
                size="xs"
                value={mode}
                senderId={modeId}
                aria-label="Permission mode"
                items={[
                  { value: "ask", label: "Ask" },
                  { value: "accept", label: "Accept" },
                  { value: "plan", label: "Plan" },
                ]}
              />
              <TugPushButton emphasis="primary" role="action" size="sm" neverDefaultButton>Send</TugPushButton>
            </div>
          </div>
        </TugBox>
      </div>

      <TugSeparator />

      <div className="cg-section">
        <TugLabel size="2xs" volume="calm">
          A labelled group of settings is a TugSettingsGroup, on its own page.
        </TugLabel>
      </div>
    </div>
    </ResponderScope>
  );
}
