/**
 * gallery-tug-combo-box.tsx — `TugComboBox` page for the Component Gallery.
 *
 * A text field with a list of matches under it, as Open Quickly and the file
 * chooser use it: a seeded list filtered by the query, a list of commands
 * that opens on a press (`menuMode`), the three sizes, and disabled. The
 * field reports `set-value` through the responder chain as the value moves
 * and comes to rest, and the page's binding holds the value.
 *
 * @shows tug-combo-box
 * @module components/tugways/cards/gallery-tug-combo-box
 */

import React, { useId, useState } from "react";

import { TugComboBox, type TugComboBoxItem } from "@/components/tugways/tug-combo-box";
import { TugLabel } from "@/components/tugways/tug-label";
import { TugSeparator } from "@/components/tugways/tug-separator";
import { useResponderForm } from "@/components/tugways/use-responder-form";

const FILES = [
  "tugdeck/src/main.tsx",
  "tugdeck/src/card-registry.ts",
  "tugdeck/src/components/tugways/tug-combo-box.tsx",
  "tugdeck/src/components/tugways/tug-file-chooser.tsx",
  "tuglaws/component-authoring.md",
];

const COMMANDS = ["Open Session", "Open Text", "Open Overview", "Open Arcs"];

function seedFrom(values: readonly string[]): (query: string) => TugComboBoxItem[] {
  return (query) => {
    const q = query.trim().toLowerCase();
    return values
      .filter((v) => q === "" || v.toLowerCase().includes(q))
      .map((v) => ({ value: v, label: v }));
  };
}

const seedFiles = seedFrom(FILES);
const seedCommands = seedFrom(COMMANDS);

export function GalleryTugComboBox() {
  const [path, setPath] = useState("");
  const [command, setCommand] = useState("");
  const [small, setSmall] = useState("");
  const [large, setLarge] = useState("");

  const pathId = useId();
  const commandId = useId();
  const smallId = useId();
  const largeId = useId();

  const { ResponderScope, responderRef } = useResponderForm({
    setValueString: { [pathId]: setPath, [commandId]: setCommand, [smallId]: setSmall, [largeId]: setLarge },
  });

  return (
    <ResponderScope>
      <div
        className="cg-content"
        data-testid="gallery-tug-combo-box"
        ref={responderRef as (el: HTMLDivElement | null) => void}
      >
        <div className="cg-section">
          <TugLabel size="2xs" volume="eyebrow" className="cg-section-title">Matches under the field</TugLabel>
          <div style={{ maxWidth: "420px" }}>
            <TugComboBox
              value={path}
              senderId={pathId}
              seed={seedFiles}
              placeholder="Open a file…"
              aria-label="File"
            />
          </div>
        </div>

        <TugSeparator />

        <div className="cg-section">
          <TugLabel size="2xs" volume="eyebrow" className="cg-section-title">A menu of commands</TugLabel>
          <div style={{ maxWidth: "420px" }}>
            <TugComboBox
              value={command}
              senderId={commandId}
              seed={seedCommands}
              menuMode
              placeholder="Choose a command"
              aria-label="Command"
            />
          </div>
        </div>

        <TugSeparator />

        <div className="cg-section">
          <TugLabel size="2xs" volume="eyebrow" className="cg-section-title">Sizes, and disabled</TugLabel>
          <div style={{ display: "flex", flexDirection: "column", gap: "8px", maxWidth: "420px" }}>
            <TugComboBox value={small} senderId={smallId} seed={seedFiles} size="sm" placeholder="sm" aria-label="Small" />
            <TugComboBox value={large} senderId={largeId} seed={seedFiles} size="lg" placeholder="lg" aria-label="Large" />
            <TugComboBox value="tuglaws/component-authoring.md" seed={seedFiles} disabled aria-label="Disabled" />
          </div>
        </div>

        <TugSeparator />

        <TugLabel size="2xs" volume="calm" data-testid="gallery-tug-combo-box-result">{`File: ${path || "—"} · Command: ${command || "—"}`}</TugLabel>
      </div>
    </ResponderScope>
  );
}
