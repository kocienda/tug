/**
 * gallery-tug-popup-list.tsx — the popup-list parts as a Component Gallery
 * tab.
 *
 * Draws the frame in place, with no popover around it, in each `kind`: an
 * item list with indicators, trailing slots and struck done items, a log that
 * sticks to the bottom, and a key/value grid with a summary.
 *
 * @shows tug-popup-list
 *
 * @module components/tugways/cards/gallery-tug-popup-list
 */

import React from "react";
import { Circle, CircleCheck, FileText } from "lucide-react";

import {
  TugPopupListFrame,
  TugPopupListGrid,
  TugPopupListItem,
  TugPopupListItemText,
  TugPopupListRow,
  TugPopupListScroller,
} from "@/components/tugways/tug-popup-list";
import { TugLabel } from "@/components/tugways/tug-label";
import { TugSeparator } from "@/components/tugways/tug-separator";

const ITEMS = [
  { name: "brief.md", meta: "2 minutes ago", done: true },
  { name: "plan.md", meta: "an hour ago", done: true },
  { name: "baseline.md", meta: "yesterday", done: false },
];

const LOG = Array.from({ length: 14 }, (_, i) => `12:0${i % 10} step ${i + 1} reported`);

const GRID_ROWS = [
  <TugPopupListRow key="model" label="Model" value="opus" />,
  <TugPopupListRow key="effort" label="Effort" value="high" description="set by the arc" />,
  <TugPopupListRow key="tokens" label="Tokens" value="32.5k" />,
];
const GRID_SUMMARY = [<TugPopupListRow key="total" label="Window" value="200k" />];

const frameBox: React.CSSProperties = { maxWidth: "360px" };

/** A prose list's knobs: a fixed lead column, so marks of different sizes
 *  centre in one column, rows at the reading size, and tighter padding. */
const LIST_KNOBS = {
  "--tugx-popup-list-leading-width": "22px",
  "--tugx-popup-list-item-font-size": "var(--tug-font-size-sm)",
  "--tugx-popup-list-item-padding-block": "var(--tug-space-2xs)",
} as React.CSSProperties;

export function GalleryTugPopupList() {
  return (
    <div className="cg-content" data-testid="gallery-tug-popup-list">
      <div className="cg-section">
        <TugLabel size="2xs" volume="eyebrow" className="cg-section-title">variant="item", done items state="struck"</TugLabel>
        <div style={frameBox}>
          <TugPopupListFrame variant="item" title="Documents" icon={<FileText size={14} />}>
            <TugPopupListScroller>
              {ITEMS.map((item) => (
                <TugPopupListItem
                  key={item.name}
                  state={item.done ? "struck" : undefined}
                  indicator={item.done ? <CircleCheck size={12} /> : <Circle size={12} />}
                  trailing={<TugLabel size="2xs" volume="calm">open</TugLabel>}
                >
                  <TugPopupListItemText primary={item.name} description={item.meta} />
                </TugPopupListItem>
              ))}
            </TugPopupListScroller>
          </TugPopupListFrame>
        </div>
      </div>

      <TugSeparator />

      <div className="cg-section">
        <TugLabel size="2xs" volume="eyebrow" className="cg-section-title">variant="log", sticking to the bottom</TugLabel>
        <div style={frameBox}>
          <TugPopupListFrame variant="log" title="Activity">
            <TugPopupListScroller stickToBottom>
              {LOG.map((line) => (
                <TugPopupListItem key={line}>
                  <TugPopupListItemText primary={line} />
                </TugPopupListItem>
              ))}
            </TugPopupListScroller>
          </TugPopupListFrame>
        </div>
      </div>

      <TugSeparator />

      <div className="cg-section">
        <TugLabel size="2xs" volume="eyebrow" className="cg-section-title">variant="state", a grid with a summary</TugLabel>
        <div style={frameBox}>
          <TugPopupListFrame variant="state" title="Session" footer={<TugLabel size="2xs" volume="calm">footer</TugLabel>}>
            <TugPopupListGrid rows={GRID_ROWS} summary={GRID_SUMMARY} />
          </TugPopupListFrame>
        </div>
      </div>

      <TugSeparator />

      <div className="cg-section">
        <TugLabel size="2xs" volume="eyebrow" className="cg-section-title">bodyFont="sans", leading width, item padding and size knobs</TugLabel>
        <div style={{ ...frameBox, ...LIST_KNOBS }}>
          <TugPopupListFrame
            variant="item"
            bodyFont="sans"
            title="Steps"
          >
            <TugPopupListScroller>
              {ITEMS.map((item, index) => (
                <TugPopupListItem
                  key={item.name}
                  state={item.done ? "struck" : undefined}
                  indicator={item.done ? <CircleCheck size={index === 0 ? 16 : 10} /> : <Circle size={12} />}
                >
                  <TugPopupListItemText primary={`Write ${item.name} as a sentence a person reads`} />
                </TugPopupListItem>
              ))}
            </TugPopupListScroller>
          </TugPopupListFrame>
        </div>
      </div>
    </div>
  );
}
