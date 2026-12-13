/**
 * gallery-tug-composer-accessories.tsx — the composer accessories family page
 * for the Component Gallery: `TugComposerFindBar` and `TugDictationButton`.
 *
 * Both work on a live composer, so the page stands one up: a `TugTextEditor`
 * holding a paragraph, the dictation button beside it inserting into it, and
 * the find bar docked under it over the editor's view, opened and closed the
 * way the Overview card's composer does.
 *
 * @shows tug-composer-find-bar
 * @shows tug-dictation-button
 * @module components/tugways/cards/gallery-tug-composer-accessories
 */

import React, { useCallback, useMemo, useRef, useState } from "react";

import { TugTextEditor } from "@/components/tugways/tug-text-editor";
import type { TugTextEditorHandle } from "@/components/tugways/tug-text-editor/types";
import { dictationHandleFor } from "@/components/tugways/tug-text-editor/dictation-span";
import { TugComposerFindBar } from "@/components/tugways/tug-composer-find-bar";
import { useFindBarHost } from "@/components/tugways/tug-find-bar";
import { TugDictationButton } from "@/components/tugways/tug-dictation-button";
import { TugPushButton } from "@/components/tugways/tug-push-button";
import { TugLabel } from "@/components/tugways/tug-label";
import { TugSeparator } from "@/components/tugways/tug-separator";

const FOCUS_GROUP = "gallery-composer-accessories";

export function GalleryTugComposerAccessories() {
  const editorRef = useRef<TugTextEditorHandle | null>(null);
  const rootRef = useRef<HTMLDivElement | null>(null);
  const [findOpen, setFindOpen] = useState(false);
  const closeFind = useCallback(() => setFindOpen(false), []);
  // The bar's dismissal arrives as `close-find` ([L11]); the gallery answers it.
  const ComposerFindHost = useFindBarHost(closeFind);

  const getView = useCallback(() => editorRef.current?.view() ?? null, []);
  const target = useMemo(() => ({ dictation: dictationHandleFor(getView) }), [getView]);

  return (
    <div className="cg-content" data-testid="gallery-tug-composer-accessories" ref={rootRef}>
      <div className="cg-section">
        <TugLabel size="2xs" volume="eyebrow" className="cg-section-title">A composer, with its mic</TugLabel>
        <div style={{ display: "flex", gap: "8px", alignItems: "flex-end", maxWidth: "520px" }}>
          <div style={{ flex: 1 }}>
            <TugTextEditor
              ref={editorRef}
              placeholder="Type, or press the mic and speak. Find with the button below."
              maxRows={6}
              focusGroup={FOCUS_GROUP}
              focusOrder={0}
            />
          </div>
          <TugDictationButton
            composerId="gallery-composer-accessories"
            target={target}
            owner="gallery-composer-accessories"
            size="sm"
            focusGroup={FOCUS_GROUP}
            focusOrder={1}
          />
        </div>
      </div>

      <TugSeparator />

      <div className="cg-section">
        <TugLabel size="2xs" volume="eyebrow" className="cg-section-title">The find bar, docked under the composer</TugLabel>
        <div style={{ display: "flex", flexDirection: "column", gap: "8px", alignItems: "flex-start", maxWidth: "520px" }}>
          <TugPushButton size="sm" emphasis="outlined" onClick={() => setFindOpen((open) => !open)}>
            {findOpen ? "Close Find" : "Find in the composer"}
          </TugPushButton>
          {findOpen && (
            <ComposerFindHost>
            <TugComposerFindBar
              getView={getView}
              cardRootRef={rootRef}
              focusGroup={FOCUS_GROUP}
              focusOrderBase={2}
              data-slot="gallery-composer-find-bar"
              inputTestId="gallery-composer-find-query"
              replacementTestId="gallery-composer-find-replacement"
            />
            </ComposerFindHost>
          )}
        </div>
      </div>
    </div>
  );
}
