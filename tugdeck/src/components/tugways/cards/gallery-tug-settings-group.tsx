/**
 * gallery-tug-settings-group.tsx — the settings family page for the Component
 * Gallery: `TugSettingsGroup` and the rows it holds.
 *
 * A panel built the way the Settings card and the Layout card build theirs: a
 * stack of bordered groups; captioned rows, inline and stacked, with a
 * description; a grid whose captions share a column so the controls line up;
 * and a run of switches. The controls report through the responder chain
 * (`toggle`, `selectValue`) to the page's own state.
 *
 * @shows tug-settings-group
 * @module components/tugways/cards/gallery-tug-settings-group
 */

import React, { useId, useState } from "react";

import {
  TugSettingsGroup,
  TugSettingsStack,
  TugSettingsRow,
  TugSettingsGrid,
  TugSettingsSwitches,
} from "@/components/tugways/tug-settings-group";
import { TugSegmentedControl, type TugSegmentedControlItem } from "@/components/tugways/tug-segmented-control";
import { TugSwitch } from "@/components/tugways/tug-switch";
import { TugCheckbox } from "@/components/tugways/tug-checkbox";
import { useResponderForm } from "@/components/tugways/use-responder-form";

const DENSITY: TugSegmentedControlItem[] = [
  { value: "compact", label: "Compact" },
  { value: "comfortable", label: "Comfortable" },
];

const WIDTH: TugSegmentedControlItem[] = [
  { value: "narrow", label: "Narrow" },
  { value: "wide", label: "Wide" },
  { value: "full", label: "Full" },
];

const ZOOM: TugSegmentedControlItem[] = [
  { value: "90", label: "90%" },
  { value: "100", label: "100%" },
  { value: "110", label: "110%" },
];

export function GalleryTugSettingsGroup() {
  const [density, setDensity] = useState("compact");
  const [width, setWidth] = useState("wide");
  const [zoom, setZoom] = useState("100");
  const [autosave, setAutosave] = useState(true);
  const [sync, setSync] = useState(false);
  const [sounds, setSounds] = useState(true);
  const [badges, setBadges] = useState(false);

  const densityId = useId();
  const widthId = useId();
  const zoomId = useId();
  const autosaveId = useId();
  const syncId = useId();
  const soundsId = useId();
  const badgesId = useId();

  const { ResponderScope, responderRef } = useResponderForm({
    selectValue: { [densityId]: setDensity, [widthId]: setWidth, [zoomId]: setZoom },
    toggle: { [autosaveId]: setAutosave, [syncId]: setSync, [soundsId]: setSounds, [badgesId]: setBadges },
  });

  return (
    <ResponderScope>
      <div
        className="cg-content"
        data-testid="gallery-tug-settings-group"
        ref={responderRef as (el: HTMLDivElement | null) => void}
      >
        <div style={{ maxWidth: "460px" }}>
          <TugSettingsStack legendRoom>
            <TugSettingsGroup label="Editing">
              <TugCheckbox label="Save as you type" checked={autosave} senderId={autosaveId} />
              <TugSwitch label="Sync changes" checked={sync} senderId={syncId} />
            </TugSettingsGroup>

            <TugSettingsGroup label="Rows">
              <TugSettingsRow label="Density" description="How much room each row takes.">
                <TugSegmentedControl items={DENSITY} value={density} senderId={densityId} size="sm" />
              </TugSettingsRow>
              <TugSettingsRow label="Width" layout="stacked" subcaption="The card's content column">
                <TugSegmentedControl items={WIDTH} value={width} senderId={widthId} size="sm" />
              </TugSettingsRow>
            </TugSettingsGroup>

            <TugSettingsGroup label="Aligned captions">
              <TugSettingsGrid captionAlign="end" size="sm">
                <TugSettingsRow label="Zoom" size="sm">
                  <TugSegmentedControl items={ZOOM} value={zoom} senderId={zoomId} size="xs" />
                </TugSettingsRow>
                <TugSettingsRow label="Content width" size="sm">
                  <TugSegmentedControl items={WIDTH} value={width} senderId={widthId} size="xs" />
                </TugSettingsRow>
              </TugSettingsGrid>
            </TugSettingsGroup>

            <TugSettingsGroup label="Notifications">
              <TugSettingsSwitches layout="columns">
                <TugSwitch label="Sounds" checked={sounds} senderId={soundsId} />
                <TugSwitch label="Badges" checked={badges} senderId={badgesId} />
              </TugSettingsSwitches>
            </TugSettingsGroup>
          </TugSettingsStack>
        </div>
      </div>
    </ResponderScope>
  );
}
