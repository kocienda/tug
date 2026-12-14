/**
 * gallery-icon-button.tsx — TugIconButton as the app uses it.
 *
 * The app's icon buttons are `2xs`, `xs` and `sm` glyphs in rows and
 * headers, the default role or `danger`. Three things are shown:
 *
 *  1. Focus refusal: pressing one does not move browser focus off the field
 *     or responder that held it, so a caret survives the press.
 *  2. A command: a row's remove button dispatches through the chain with the
 *     row's id as its `value`, and the page's responder hears it [L11].
 *  3. A private press: a row's star moves only this page's state, so it
 *     takes `onClick` (tuglaws/component-authoring.md, "commands travel the
 *     chain, private presses need not").
 *  4. An open popover: a button stays drawn pressed while the popover it
 *     opened is up, read from its `TugPopoverTrigger`, or said with
 *     `popoverOpen` when the popover is anchored to it from outside.
 *
 * @shows tug-icon-button
 *
 * @module components/tugways/cards/gallery-icon-button
 */

import React, { useId, useState } from "react";
import { Trash2, Pencil, Info, Star, X, Plus } from "lucide-react";

import { TugIconButton } from "@/components/tugways/tug-icon-button";
import { TugInput } from "@/components/tugways/tug-input";
import { TugLabel } from "@/components/tugways/tug-label";
import {
  TugPopover,
  TugPopoverContent,
  TugPopoverTrigger,
} from "@/components/tugways/tug-popover";
import { TugSeparator } from "@/components/tugways/tug-separator";
import { useResponderForm } from "@/components/tugways/use-responder-form";
import { TUG_ACTIONS } from "@/components/tugways/action-vocabulary";

const sectionStyle: React.CSSProperties = { display: "flex", flexDirection: "column", gap: "8px" };
const rowStyle: React.CSSProperties = { display: "flex", alignItems: "center", gap: "12px" };
const swatchRowStyle: React.CSSProperties = {
  display: "flex",
  alignItems: "center",
  gap: "16px",
  padding: "8px 12px",
  borderRadius: "8px",
  background: "var(--tug7-surface-global-primary-normal-sunken-rest)",
};

interface Row {
  readonly id: string;
  readonly title: string;
}

const ROWS: ReadonlyArray<Row> = [
  { id: "row-1", title: "Project alpha" },
  { id: "row-2", title: "Project beta" },
  { id: "row-3", title: "Project gamma" },
];

const SIZES = ["2xs", "xs", "sm"] as const;

/** The places mark's knobs, set on the row as a host sets them on its class. */
const GHOST_KNOBS = {
  "--tugx-button-ink": "var(--tug7-element-global-text-normal-default-rest)",
  "--tugx-button-engaged-ink": "var(--tug7-surface-global-primary-normal-default-rest)",
  "--tugx-button-engaged-fill": "var(--tug7-element-global-text-normal-default-rest)",
  "--tugx-button-focus-ring": "var(--tug7-element-global-fill-normal-accent-rest)",
} as React.CSSProperties;

export function GalleryIconButton() {
  const [lastRemoved, setLastRemoved] = useState<string>("none yet");
  const [starredId, setStarredId] = useState<string | null>(null);

  const removeId = useId();
  const { ResponderScope, responderRef } = useResponderForm({
    selectValue: { [removeId]: setLastRemoved },
  });

  return (
    <ResponderScope>
      <div
        ref={responderRef as (el: HTMLDivElement | null) => void}
        className="cg-content"
        data-testid="gallery-icon-button"
      >
        {/* ---- Focus refusal ---- */}
        <div className="cg-section" style={sectionStyle}>
          <TugLabel size="2xs" volume="eyebrow" className="cg-section-title">Focus Refusal</TugLabel>
          <TugLabel size="2xs" volume="calm">
            Type into the field, then press any icon button on this page: the
            caret stays in the field, because every TugIconButton refuses focus.
          </TugLabel>
          <TugInput size="sm" placeholder="Type something, then press an icon" />
        </div>

        <TugSeparator />

        {/* ---- A command ---- */}
        <div className="cg-section" style={sectionStyle}>
          <TugLabel size="2xs" volume="eyebrow" className="cg-section-title">A Command</TugLabel>
          <TugLabel size="2xs" volume="calm">
            Each remove button dispatches through the chain with its row's id as
            the value; the page's responder reads it.
          </TugLabel>
          {ROWS.map((row) => (
            <div key={row.id} style={rowStyle}>
              <span style={{ flex: 1 }}>{row.title}</span>
              <TugIconButton
                size="xs"
                icon={<Trash2 aria-hidden="true" />}
                aria-label={`Remove ${row.title}`}
                tooltip={`Remove ${row.title}`}
                role="danger"
                action={TUG_ACTIONS.SELECT_VALUE}
                senderId={removeId}
                value={row.id}
              />
            </div>
          ))}
          <TugLabel size="2xs" volume="calm" data-testid="icon-button-last-removed">{`Last removed: ${lastRemoved}`}</TugLabel>
        </div>

        <TugSeparator />

        {/* ---- A private press ---- */}
        <div className="cg-section" style={sectionStyle}>
          <TugLabel size="2xs" volume="eyebrow" className="cg-section-title">A Private Press</TugLabel>
          <TugLabel size="2xs" volume="calm">
            A star moves only this page's state, and no menu or chord reaches
            it, so it takes `onClick`.
          </TugLabel>
          {ROWS.map((row) => (
            <div key={row.id} style={rowStyle}>
              <span style={{ flex: 1 }}>
                {row.title} {starredId === row.id ? <em>★ starred</em> : null}
              </span>
              <TugIconButton
                size="xs"
                icon={<Star aria-hidden="true" />}
                aria-label={`Star ${row.title}`}
                tooltip={`Star ${row.title}`}
                onClick={() => setStarredId(row.id)}
              />
            </div>
          ))}
        </div>

        <TugSeparator />

        {/* ---- Sizes and roles ---- */}
        <div className="cg-section" style={sectionStyle}>
          <TugLabel size="2xs" volume="eyebrow" className="cg-section-title">Sizes and Roles</TugLabel>
          {SIZES.map((size) => (
            <div key={size} style={swatchRowStyle}>
              <TugLabel size="2xs" volume="calm">{size}</TugLabel>
              <TugIconButton size={size} icon={<Plus />} aria-label="Add" />
              <TugIconButton size={size} icon={<Pencil />} aria-label="Edit" />
              <TugIconButton size={size} icon={<Info />} aria-label="Info" />
              <TugIconButton size={size} icon={<X />} aria-label="Dismiss" />
              <TugIconButton size={size} icon={<Trash2 />} aria-label="Remove" role="danger" />
            </div>
          ))}
          <div style={swatchRowStyle}>
            <TugLabel size="2xs" volume="calm">disabled</TugLabel>
            <TugIconButton size="sm" icon={<Pencil />} aria-label="Edit" disabled />
            <TugIconButton size="sm" icon={<Trash2 />} aria-label="Remove" role="danger" disabled />
          </div>
        </div>

        <TugSeparator />

        {/* ---- Open popover ---- */}
        <div className="cg-section" style={sectionStyle}>
          <TugLabel size="2xs" volume="eyebrow" className="cg-section-title">An Open Popover</TugLabel>
          <TugLabel size="xs" volume="calm">
            A button whose popover is up stays drawn pressed until the popover closes. Inside a
            popover trigger it reads that itself; the second is anchored from outside and says so
            with popoverOpen.
          </TugLabel>
          <div style={swatchRowStyle}>
            <TugPopover>
              <TugPopoverTrigger>
                <TugIconButton size="sm" icon={<Trash2 />} aria-label="Remove" role="danger" />
              </TugPopoverTrigger>
              <TugPopoverContent>
                <div style={{ padding: "0.75rem" }}>
                  <TugLabel size="sm">Move this item to the Trash?</TugLabel>
                </div>
              </TugPopoverContent>
            </TugPopover>
            <TugIconButton size="sm" icon={<Trash2 />} aria-label="Remove, popover open" role="danger" popoverOpen />
          </div>
        </div>

        <TugSeparator />

        {/* ---- Ghost engaged knobs ---- */}
        <div className="cg-section" style={sectionStyle}>
          <TugLabel size="2xs" volume="eyebrow" className="cg-section-title">Ghost Knobs</TugLabel>
          <TugLabel size="xs" volume="calm">
            A ghost button whose host sets its ink at rest, its ink and ground under the hand and
            the keyboard cursor, and its ring colour: the page's two colours, swapping into an
            opaque chip, with an accent ring.
          </TugLabel>
          <div style={{ ...swatchRowStyle, ...GHOST_KNOBS }}>
            <TugIconButton size="xs" emphasis="ghost" icon={<Star />} aria-label="Ghost on knobs" />
            <TugIconButton size="sm" emphasis="ghost" icon={<Pencil />} aria-label="Ghost on knobs, small" />
          </div>
        </div>
      </div>
    </ResponderScope>
  );
}
