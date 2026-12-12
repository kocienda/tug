/**
 * editor-type-controls.tsx — the face, size and tab-width controls for an
 * editor, written once for every panel that sets them.
 *
 * Two editors take these settings: the prompt editor (the Settings card's
 * Session Card section) and the file editor (its Text Files section and each
 * Text card's gear sheet). Both lay them out on `TugSettingsRow`s, and both
 * dispatch through the caller's own responder: each control carries the
 * caller's sender id, so these components hold no state and no handlers.
 *
 * Laws: controls emit actions to the caller's responder ([L11]); layout in
 * `editor-type-controls.css` and the settings rows ([L06]); composes real
 * Tug components ([L20]).
 *
 * @module components/tugways/cards/editor-type-controls
 */

import "./editor-type-controls.css";

import React from "react";

import { TugPopupButton } from "../tug-popup-button";
import { TugSettingsRow } from "../tug-settings-group";
import { TugValueInput } from "../tug-value-input";
import { EDITOR_FONT_OPTIONS, FONT_SIZE_OPTIONS } from "./editor-font-options";

/** Props for {@link EditorFontRow}. */
export interface EditorFontRowProps {
  /** The current face's `FONT_STACKS` id. */
  fontId: string;
  /** The current size, in px. */
  fontSize: number;
  /** Sender id the Font popup dispatches `setValue` (string) under. */
  fontSenderId: string;
  /** Sender id the Size popup dispatches `setValue` (number) under. */
  sizeSenderId: string;
}

/**
 * The Font and Size popups on one row. Each popup is pinned at the width of
 * its widest option, so choosing another never reflows the row.
 */
export function EditorFontRow({ fontId, fontSize, fontSenderId, sizeSenderId }: EditorFontRowProps) {
  return (
    <TugSettingsRow data-slot="editor-font-row">
      <TugPopupButton
        className="editor-type-controls-font"
        topLabel="Font"
        label={EDITOR_FONT_OPTIONS.find((f) => f.value === fontId)?.label ?? "Font"}
        items={EDITOR_FONT_OPTIONS}
        senderId={fontSenderId}
        size="sm"
      />
      <TugPopupButton
        className="editor-type-controls-size"
        topLabel="Size"
        label={`${fontSize}px`}
        items={FONT_SIZE_OPTIONS}
        senderId={sizeSenderId}
        size="sm"
      />
    </TugSettingsRow>
  );
}

/** Props for {@link EditorTabSizeRow}. */
export interface EditorTabSizeRowProps {
  /** Spaces per tab. */
  value: number;
  /** Sender id the field dispatches `setValue` (number) under. */
  senderId: string;
}

/**
 * Spaces per tab: the indent unit the Tab key inserts when auto-expand is on,
 * and the render width of a literal tab either way.
 */
export function EditorTabSizeRow({ value, senderId }: EditorTabSizeRowProps) {
  return (
    <TugSettingsRow label="Spaces per tab" data-slot="editor-tab-size-row">
      {(captionId) => (
        <TugValueInput
          value={value}
          senderId={senderId}
          min={1}
          max={16}
          step={1}
          size="sm"
          aria-labelledby={captionId}
        />
      )}
    </TugSettingsRow>
  );
}
