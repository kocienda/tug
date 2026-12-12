/**
 * text-card-controls.tsx — the shared Typography + Editing + Display controls for
 * the Text Card's view settings, rendered identically in two places:
 * the Settings card's "Text Files" tab (bound to the deck-wide
 * defaults) and each Text card's gear popover (bound to that card's
 * local settings). One component so the two always look the same.
 *
 * Presentational + chain-wired: the caller passes the current
 * `settings` and an `onChange` that persists a partial; the controls
 * dispatch through this component's own `useResponderForm` responder.
 *
 * Laws: controls emit actions to this panel's responder ([L11]);
 * layout lives in the settings rows [L06]; composes real Tug
 * components [use-tug-components].
 *
 * @module components/tugways/cards/text-card-controls
 */

import React, { useId } from "react";
import { TugSettingsGroup, TugSettingsStack, TugSettingsSwitches } from "../tug-settings-group";
import { TugSwitch } from "../tug-switch";
import { useResponderForm } from "../use-responder-form";
import { EditorFontRow, EditorTabSizeRow } from "./editor-type-controls";
import { FONT_DEFAULT_SIZES } from "@/lib/editor-settings-store";
import { clampTabSize, type TextCardSettings } from "@/lib/text-card-settings";

export interface TextCardControlsProps {
  settings: TextCardSettings;
  onChange: (partial: Partial<TextCardSettings>) => void;
}

export function TextCardControls({ settings, onChange }: TextCardControlsProps) {
  const fontPopupId = useId();
  const fontSizePopupId = useId();
  const softTabsId = useId();
  const lineWrapId = useId();
  const tabSizeId = useId();
  const lineNumbersId = useId();
  const foldGutterId = useId();
  const activeLineId = useId();
  const showSpacesId = useId();
  const showTabsId = useId();

  const { ResponderScope, responderRef } = useResponderForm({
    toggle: {
      [softTabsId]: (v: boolean) => onChange({ softTabs: v }),
      [lineWrapId]: (v: boolean) => onChange({ lineWrap: v }),
      [lineNumbersId]: (v: boolean) => onChange({ lineNumbers: v }),
      [foldGutterId]: (v: boolean) => onChange({ foldGutter: v }),
      [activeLineId]: (v: boolean) => onChange({ highlightActiveLine: v }),
      [showSpacesId]: (v: boolean) => onChange({ showSpaces: v }),
      [showTabsId]: (v: boolean) => onChange({ showTabs: v }),
    },
    setValueNumber: {
      [tabSizeId]: (v: number) => onChange({ tabSize: clampTabSize(v) }),
      [fontSizePopupId]: (v: number) => onChange({ fontSize: v }),
    },
    setValueString: {
      // Picking a face carries its own default size, exactly as the prompt
      // editor's store does — a mono face reads larger than a proportional
      // one at the same point size.
      [fontPopupId]: (v: string) =>
        onChange({ fontId: v, fontSize: FONT_DEFAULT_SIZES[v] ?? settings.fontSize }),
    },
  });

  return (
    <ResponderScope>
      <TugSettingsStack
        className="text-card-controls"
        data-slot="text-card-controls"
        ref={responderRef as (el: HTMLDivElement | null) => void}
      >
        <TugSettingsGroup label="Typography">
          <EditorFontRow
            fontId={settings.fontId}
            fontSize={settings.fontSize}
            fontSenderId={fontPopupId}
            sizeSenderId={fontSizePopupId}
          />
        </TugSettingsGroup>

        <TugSettingsGroup label="Tabs & Spaces" layout="inline">
          <TugSettingsSwitches>
            <TugSwitch
              label="Auto-expand tabs"
              checked={settings.softTabs}
              senderId={softTabsId}
              size="md"
              data-testid="text-card-option-soft-tabs"
            />
            <TugSwitch
              label="Soft wrap text"
              checked={settings.lineWrap}
              senderId={lineWrapId}
              size="md"
              data-testid="text-card-option-line-wrap"
            />
          </TugSettingsSwitches>
          <EditorTabSizeRow value={settings.tabSize} senderId={tabSizeId} />
        </TugSettingsGroup>

        <TugSettingsGroup label="Display">
          <TugSettingsSwitches layout="columns">
            <TugSwitch
              label="Line numbers"
              checked={settings.lineNumbers}
              senderId={lineNumbersId}
              size="md"
              data-testid="text-card-option-line-numbers"
            />
            <TugSwitch
              label="Fold gutter"
              checked={settings.foldGutter}
              senderId={foldGutterId}
              size="md"
              data-testid="text-card-option-fold-gutter"
            />
            <TugSwitch
              label="Active line"
              checked={settings.highlightActiveLine}
              senderId={activeLineId}
              size="md"
              data-testid="text-card-option-active-line"
            />
            <TugSwitch
              label="Show spaces"
              checked={settings.showSpaces}
              senderId={showSpacesId}
              size="md"
              data-testid="text-card-option-show-spaces"
            />
            <TugSwitch
              label="Show tabs"
              checked={settings.showTabs}
              senderId={showTabsId}
              size="md"
              data-testid="text-card-option-show-tabs"
            />
          </TugSettingsSwitches>
        </TugSettingsGroup>
      </TugSettingsStack>
    </ResponderScope>
  );
}
