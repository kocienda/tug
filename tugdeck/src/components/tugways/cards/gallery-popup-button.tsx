/**
 * GalleryPopupButton — `TugPopupButton` as the app uses it.
 *
 * The app's popup buttons are `sm` pickers whose label names the current
 * choice: a text card's language and line ending, the Cards card's view.
 * Each item carries a typed `action` and a `value`; choosing one dispatches
 * through the responder chain, and the page's `setValueString` bindings set
 * the state each label reads back [L11]. `stableWidth` reserves the widest
 * item's label so the bar beside it never reflows. The menu a site composes
 * with its own trigger is `TugPopupMenu`, on its own page.
 *
 * @shows tug-popup-button
 *
 * @module components/tugways/cards/gallery-popup-button
 */

import React, { useId, useState } from "react";
import { TugPopupButton } from "@/components/tugways/tug-popup-button";
import type { TugPopupButtonItem } from "@/components/tugways/tug-popup-button";
import { useResponderForm } from "@/components/tugways/use-responder-form";
import "./gallery-popup-button.css";
import { TUG_ACTIONS } from "../action-vocabulary";
import { TugLabel } from "@/components/tugways/tug-label";
import { TugSeparator } from "@/components/tugways/tug-separator";

const LANGUAGES: Record<string, string> = { plain: "Plain Text", markdown: "Markdown", typescript: "TypeScript", rust: "Rust" };
const LINE_ENDINGS: Record<string, string> = { lf: "LF", crlf: "CRLF" };
const VIEWS: Record<string, string> = { list: "List", grouped: "Grouped by Pane", recent: "Recent" };

function itemsOf(labels: Record<string, string>, disabled: string[] = []): TugPopupButtonItem<string>[] {
  return Object.entries(labels).map(([value, label]) => ({
    action: TUG_ACTIONS.SET_VALUE,
    value,
    label,
    disabled: disabled.includes(value) || undefined,
  }));
}

const LANGUAGE_ITEMS = itemsOf(LANGUAGES, ["rust"]);
const LINE_ENDING_ITEMS = itemsOf(LINE_ENDINGS);
const VIEW_ITEMS = itemsOf(VIEWS);

export function GalleryPopupButton() {
  const [language, setLanguage] = useState("markdown");
  const [lineEnding, setLineEnding] = useState("lf");
  const [view, setView] = useState("list");

  const languageId = useId();
  const lineEndingId = useId();
  const viewId = useId();

  const { ResponderScope, responderRef } = useResponderForm({
    setValueString: {
      [languageId]: setLanguage,
      [lineEndingId]: setLineEnding,
      [viewId]: setView,
    },
  });

  return (
    <ResponderScope>
    <div
      className="cg-content"
      data-testid="gallery-popup-button"
      ref={responderRef as (el: HTMLDivElement | null) => void}
    >
      {/* ---- Status-bar pickers ---- */}
      <div className="cg-section">
        <TugLabel size="2xs" volume="eyebrow" className="cg-section-title">Status-Bar Pickers</TugLabel>
        <TugLabel size="2xs" volume="calm">The label is the current choice. Rust is disabled to show a disabled item.</TugLabel>
        <div className="gpb-context-bar">
          <span className="gpb-context-label">Language</span>
          <TugPopupButton size="sm" label={LANGUAGES[language]} items={LANGUAGE_ITEMS} senderId={languageId} />
          <span className="gpb-context-label">Line endings</span>
          <TugPopupButton size="sm" label={LINE_ENDINGS[lineEnding]} items={LINE_ENDING_ITEMS} senderId={lineEndingId} />
        </div>
        <div className="gpb-status">Language <code>{language}</code>, line endings <code>{lineEnding}</code></div>
      </div>

      <TugSeparator />

      {/* ---- Stable width ---- */}
      <div className="cg-section">
        <TugLabel size="2xs" volume="eyebrow" className="cg-section-title">Stable Width</TugLabel>
        <TugLabel size="2xs" volume="calm">The button keeps the width of its widest item, whichever is chosen.</TugLabel>
        <div className="gpb-context-bar">
          <span className="gpb-context-label">View</span>
          <TugPopupButton size="sm" label={VIEWS[view]} items={VIEW_ITEMS} stableWidth senderId={viewId} />
          <span className="gpb-context-label">stays put</span>
        </div>
      </div>
    </div>
    </ResponderScope>
  );
}
