/**
 * gallery-tug-rail-card-shell.tsx — the rail card shell family page for the
 * Component Gallery: `TugRailCard` and its parts, and the `TugBlockDropCaret`
 * its list wrap carries.
 *
 * A rail card as the Cards, Jots, Arcs and Layout cards stand in one: the
 * scroller, the content column, a toolbar, and a list wrap whose reorder
 * caret a drag positions in the gap at the target index. The page places the
 * caret the way the drag handler does — an inline `top` and `data-visible`,
 * written to the DOM — so it can be seen at rest.
 *
 * @shows tug-rail-card-shell
 * @shows tug-block-drop-caret
 * @module components/tugways/cards/gallery-tug-rail-card-shell
 */

import React, { useLayoutEffect, useRef } from "react";

import {
  TugRailCard,
  TugRailCardContent,
  TugRailCardListWrap,
  TugRailCardToolbar,
} from "@/components/tugways/tug-rail-card-shell";
import { TugStateLine } from "@/components/tugways/tug-state-line";
import { TugLabel } from "@/components/tugways/tug-label";
import { TugSeparator } from "@/components/tugways/tug-separator";

const ROWS = ["Session card", "Text card", "Overview", "Arcs"];
const ROW_HEIGHT = 28;
const FRAME: React.CSSProperties = {
  height: "200px",
  maxWidth: "280px",
  border: "1px solid var(--tug7-element-global-border-normal-default-rest)",
};

export function GalleryTugRailCardShell() {
  const caretRef = useRef<HTMLDivElement | null>(null);

  // The drag handler's own write: a top in the gap after the second row.
  useLayoutEffect(() => {
    const caret = caretRef.current;
    if (caret === null) return;
    caret.style.top = `${ROW_HEIGHT * 2}px`;
    caret.dataset.visible = "true";
  }, []);

  return (
    <div className="cg-content" data-testid="gallery-tug-rail-card-shell">
      <div className="cg-section">
        <TugLabel size="2xs" volume="eyebrow" className="cg-section-title">A list card, its caret in the gap after the second row</TugLabel>
        <div style={FRAME}>
          <TugRailCard>
            <TugRailCardContent>
              <TugRailCardToolbar>
                <TugLabel size="xs" volume="calm">Toolbar</TugLabel>
              </TugRailCardToolbar>
              <TugRailCardListWrap caretRef={caretRef}>
                {ROWS.map((row) => (
                  <div key={row} style={{ height: `${ROW_HEIGHT}px`, display: "flex", alignItems: "center", paddingInline: "8px" }}>
                    <TugLabel size="sm">{row}</TugLabel>
                  </div>
                ))}
              </TugRailCardListWrap>
            </TugRailCardContent>
          </TugRailCard>
        </div>
      </div>

      <TugSeparator />

      <div className="cg-section">
        <TugLabel size="2xs" volume="eyebrow" className="cg-section-title">An empty card</TugLabel>
        <div style={FRAME}>
          <TugRailCard>
            <TugRailCardContent>
              <TugStateLine>None</TugStateLine>
            </TugRailCardContent>
          </TugRailCard>
        </div>
      </div>
    </div>
  );
}
