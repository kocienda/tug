/**
 * gallery-tug-wizard.tsx — `TugWizard` demo tab for the Component Gallery.
 *
 * A button raises a three-step checklist: a settled step with its check, a
 * step waiting on its call to action, and a step still pending, over a fold
 * that holds one more. Escape, ⌘. or Done closes it.
 *
 * @shows tug-wizard
 *
 * @module components/tugways/cards/gallery-tug-wizard
 */

import React from "react";
import { Rocket } from "lucide-react";

import { TugWizard, TugWizardStepCheck, type TugWizardStep } from "@/components/tugways/tug-wizard";
import { TugPushButton } from "@/components/tugways/tug-push-button";
import { TugLabel } from "@/components/tugways/tug-label";

export function GalleryTugWizard() {
  const [open, setOpen] = React.useState(false);
  const [connected, setConnected] = React.useState(false);
  const [foldOpen, setFoldOpen] = React.useState(false);

  const steps: TugWizardStep[] = [
    {
      id: "install",
      state: "done",
      label: "Install the tools",
      description: "Version 2.4 is installed.",
      trailing: <TugWizardStepCheck />,
    },
    {
      id: "connect",
      state: connected ? "done" : "active",
      label: "Connect your account",
      description: connected ? "Connected." : "Opens a browser to sign in.",
      trailing: connected ? (
        <TugWizardStepCheck />
      ) : (
        <TugPushButton size="sm" emphasis="filled" role="action" onClick={() => setConnected(true)}>
          Connect
        </TugPushButton>
      ),
    },
    {
      id: "open",
      state: "pending",
      label: "Open your first project",
      description: "Available once you are connected.",
    },
  ];

  return (
    <div className="cg-content" data-testid="gallery-tug-wizard">
      <div className="cg-section">
        <TugLabel className="cg-section-title">Setup wizard</TugLabel>
        <TugPushButton size="sm" onClick={() => setOpen(true)}>
          Show Wizard
        </TugPushButton>
        <TugWizard
          open={open}
          cancel={{ via: "responder", onCancel: () => setOpen(false) }}
          initialFocus={null}
          icon={<Rocket />}
          iconTone="action"
          title="Set Up"
          steps={steps}
          fold={{
            label: "Extras",
            open: foldOpen,
            onOpenChange: setFoldOpen,
            steps: [{ id: "extra", state: "active", label: "Add a helper", description: "Optional." }],
          }}
          footer={
            <TugPushButton size="sm" emphasis="primary" role="action" onClick={() => setOpen(false)}>
              Done
            </TugPushButton>
          }
        />
      </div>
    </div>
  );
}
