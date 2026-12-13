/**
 * GalleryPushButton -- TugPushButton as the app uses it.
 *
 * The emphases, roles, sizes and subtypes here are the ones the app's call
 * sites pass: outlined, primary, ghost, filled and tinted; the action,
 * danger, accent and option roles; 2xs through md, with lg for icon buttons.
 * Every press on the page reports through the responder chain — the buttons
 * carry `action=` and the page's own responder reads them into the "last
 * press" line — except the width-stabilized view toggle, whose press is
 * private to the page and takes `onClick` (tuglaws/component-authoring.md,
 * "commands travel the chain, private presses need not").
 *
 * `rounded="full"` is shown on the jump-to-bottom button's page, which is
 * the one call site that passes it.
 *
 * @shows tug-push-button
 *
 * @module components/tugways/cards/gallery-push-button
 */

import React, { useId, useState } from "react";
import { Star, ChevronDown, Check, Copy, Columns2, Gauge, TriangleAlert } from "lucide-react";
import type { TugButtonEmphasis, TugButtonRole, TugButtonSize, TugButtonSubtype } from "@/components/tugways/internal/tug-button";
import { TugPushButton } from "@/components/tugways/tug-push-button";
import { TugPopupButton } from "@/components/tugways/tug-popup-button";
import { TugCheckbox } from "@/components/tugways/tug-checkbox";
import { useResponderForm } from "@/components/tugways/use-responder-form";
import { TUG_ACTIONS } from "../action-vocabulary";
import { TugLabel } from "@/components/tugways/tug-label";
import { TugSeparator } from "@/components/tugways/tug-separator";
import { TugBox } from "@/components/tugways/tug-box";

// ---------------------------------------------------------------------------
// Constants
// ---------------------------------------------------------------------------

/** The emphasis × role pairs the app's call sites pass. */
const APP_COMBOS: Array<{ emphasis: TugButtonEmphasis; role: TugButtonRole }> = [
  { emphasis: "outlined", role: "action" },
  { emphasis: "outlined", role: "danger" },
  { emphasis: "outlined", role: "accent" },
  { emphasis: "outlined", role: "option" },
  { emphasis: "primary",  role: "action" },
  { emphasis: "ghost",    role: "action" },
  { emphasis: "ghost",    role: "danger" },
  { emphasis: "filled",   role: "action" },
  { emphasis: "filled",   role: "accent" },
  { emphasis: "filled",   role: "danger" },
];
const APP_EMPHASES: TugButtonEmphasis[] = ["outlined", "primary", "ghost", "filled", "tinted"];
const APP_ROLES: TugButtonRole[] = ["action", "danger", "accent", "option"];
const TEXT_SIZES: TugButtonSize[] = ["2xs", "xs", "sm", "md"];
const ICON_SIZES: TugButtonSize[] = ["2xs", "xs", "sm", "md", "lg"];
const SUBTYPES: TugButtonSubtype[] = ["text", "icon", "icon-text"];

/** The two view-toggle faces the width-stabilized button cycles between. */
const VIEW_PRIMARY = "Inline";
const VIEW_ALTERNATE = "Side by side";

// ---------------------------------------------------------------------------
// SubtypeButton helper
// ---------------------------------------------------------------------------

/** One button of the emphasis × role matrix, reporting its press through the chain. */
function SubtypeButton({
  subtype,
  emphasis,
  role,
  size,
  senderId,
}: {
  subtype: TugButtonSubtype;
  emphasis: TugButtonEmphasis;
  role: TugButtonRole;
  size: TugButtonSize;
  senderId: string;
}) {
  const name = `${emphasis} ${role} ${subtype} ${size}`;
  const press = { action: TUG_ACTIONS.SELECT_VALUE, senderId, value: name } as const;
  switch (subtype) {
    case "text":
      return (
        <TugPushButton emphasis={emphasis} role={role} size={size} {...press}>
          {size}
        </TugPushButton>
      );
    case "icon":
      return (
        <TugPushButton
          subtype="icon"
          emphasis={emphasis}
          role={role}
          size={size}
          icon={<Star />}
          aria-label={name}
          {...press}
        />
      );
    case "icon-text":
      return (
        <TugPushButton subtype="icon-text" emphasis={emphasis} role={role} size={size} icon={<Star />} {...press}>
          {size}
        </TugPushButton>
      );
    default:
      return null;
  }
}

// ---------------------------------------------------------------------------
// GalleryPushButton
// ---------------------------------------------------------------------------

export function GalleryPushButton() {
  const [previewEmphasis, setPreviewEmphasis] = useState<TugButtonEmphasis>("outlined");
  // undefined means the default role, action — no role prop passed.
  const [previewRole, setPreviewRole] = useState<TugButtonRole | undefined>(undefined);
  const [previewSize, setPreviewSize] = useState<TugButtonSize>("sm");
  const [previewDisabled, setPreviewDisabled] = useState(false);
  const [previewActivity, setPreviewActivity] = useState(false);
  const [lastPress, setLastPress] = useState<string>("none yet");
  // The width-stabilized view-toggle cycles its label between two faces.
  // Cycling the *label* is data, not appearance — the reserved width is
  // owned by CSS ([L06], [R01]).
  const [viewToggle, setViewToggle] = useState(false);
  const viewLabel = viewToggle ? VIEW_ALTERNATE : VIEW_PRIMARY;
  const viewAlternate = viewToggle ? VIEW_PRIMARY : VIEW_ALTERNATE;

  const pressId = useId();
  const previewDisabledId = useId();
  const previewActivityId = useId();
  const emphasisPopupId = useId();
  const rolePopupId = useId();
  const sizePopupId = useId();
  const { ResponderScope, responderRef } = useResponderForm({
    toggle: {
      [previewDisabledId]: setPreviewDisabled,
      [previewActivityId]: setPreviewActivity,
    },
    selectValue: {
      [pressId]: setLastPress,
    },
    setValueString: {
      [emphasisPopupId]: (v) => setPreviewEmphasis(v as TugButtonEmphasis),
      [rolePopupId]: (v) => setPreviewRole(v === "__default__" ? undefined : (v as TugButtonRole)),
      [sizePopupId]: (v) => setPreviewSize(v as TugButtonSize),
    },
  });

  const press = (value: string) => ({ action: TUG_ACTIONS.SELECT_VALUE, senderId: pressId, value }) as const;
  const roleItems = [
    { action: TUG_ACTIONS.SET_VALUE, value: "__default__", label: "action (default)" },
    ...APP_ROLES.filter((r) => r !== "action").map((r) => ({ action: TUG_ACTIONS.SET_VALUE, value: r, label: r })),
  ];

  return (
    <ResponderScope>
    <div
      className="cg-content"
      data-testid="gallery-buttons"
      ref={responderRef as (el: HTMLDivElement | null) => void}
    >
      <div className="cg-section">
        <TugLabel size="2xs" volume="calm" data-testid="button-last-press">{`Last press: ${lastPress}`}</TugLabel>
      </div>

      {/* ---- Focus Language ---- */}
      {/* One focus group, so the engine drives Tab in this card. An outlined
          button promotes to its filled role style and a role ring on keyboard
          focus; a filled button keeps its fill and gains the ring. */}
      <div className="cg-section" data-testid="button-focus-demo">
        <TugLabel size="2xs" volume="eyebrow" className="cg-section-title">Focus Language</TugLabel>
        <TugLabel size="2xs" volume="calm">
          Tab to walk these. Each outlined button promotes to its filled role
          style and role ring on keyboard focus; the filled button keeps its fill
          and gains the ring.
        </TugLabel>
        <div className="cg-variant-row">
          <TugPushButton emphasis="outlined" role="action" size="sm" focusGroup="gallery-button-focus" focusOrder={0} {...press("outlined action")}>Action</TugPushButton>
          <TugPushButton emphasis="outlined" role="danger" size="sm" focusGroup="gallery-button-focus" focusOrder={1} {...press("outlined danger")}>Danger</TugPushButton>
          <TugPushButton emphasis="outlined" role="accent" size="sm" focusGroup="gallery-button-focus" focusOrder={2} {...press("outlined accent")}>Accent</TugPushButton>
          <TugPushButton emphasis="ghost" role="action" size="sm" focusGroup="gallery-button-focus" focusOrder={3} {...press("ghost action")}>Ghost</TugPushButton>
          <TugPushButton emphasis="filled" role="action" size="sm" focusGroup="gallery-button-focus" focusOrder={4} {...press("filled action")}>Filled</TugPushButton>
        </div>
        <TugLabel size="2xs" volume="calm">
          A PRIMARY button (the recommended default of a sheet or dialog) rests at
          a quiet tint and promotes to the solid role fill only when engaged —
          hovered, or holding the keyboard key view.
        </TugLabel>
        <div className="cg-variant-row">
          <TugPushButton emphasis="outlined" role="action" size="sm" focusGroup="gallery-button-focus" focusOrder={5} {...press("cancel")}>Cancel</TugPushButton>
          <TugPushButton emphasis="primary" role="action" size="sm" focusGroup="gallery-button-focus" focusOrder={6} {...press("primary action")}>Continue</TugPushButton>
        </div>
      </div>

      <TugSeparator />

      {/* ---- Preview Controls ---- */}
      <div className="cg-section">
        <TugLabel size="2xs" volume="eyebrow" className="cg-section-title">Preview Controls</TugLabel>
        <TugBox variant="bordered" rounded="sm" style={{ display: "flex", alignItems: "center", gap: "16px", flexWrap: "wrap" }}>
          <div className="cg-control-group">
            <TugLabel size="2xs" volume="calm">Emphasis</TugLabel>
            <TugPopupButton
              label={previewEmphasis}
              size="sm"
              senderId={emphasisPopupId}
              items={APP_EMPHASES.map((v) => ({ action: TUG_ACTIONS.SET_VALUE, value: v, label: v }))}
            />
          </div>
          <div className="cg-control-group">
            <TugLabel size="2xs" volume="calm">Role</TugLabel>
            <TugPopupButton
              label={previewRole ?? "action (default)"}
              size="sm"
              senderId={rolePopupId}
              items={roleItems}
            />
          </div>
          <div className="cg-control-group">
            <TugLabel size="2xs" volume="calm">Size</TugLabel>
            <TugPopupButton
              label={previewSize}
              size="sm"
              senderId={sizePopupId}
              items={TEXT_SIZES.map((s) => ({ action: TUG_ACTIONS.SET_VALUE, value: s, label: s }))}
            />
          </div>
          <div className="cg-control-group">
            <TugCheckbox checked={previewDisabled} senderId={previewDisabledId} label="Disabled" size="sm" />
          </div>
          <div className="cg-control-group">
            <TugCheckbox checked={previewActivity} senderId={previewActivityId} label="Loading" size="sm" />
          </div>
        </TugBox>
      </div>

      {/* ---- Interactive Preview ---- */}
      <div className="cg-section">
        <TugLabel size="2xs" volume="eyebrow" className="cg-section-title">Interactive Preview</TugLabel>
        <div className="cg-variant-row">
          {SUBTYPES.map((subtype) => (
            <TugPushButton
              key={subtype}
              subtype={subtype}
              emphasis={previewEmphasis}
              role={previewRole}
              size={previewSize}
              disabled={previewDisabled}
              activity={previewActivity ? "loading" : undefined}
              icon={subtype === "text" ? undefined : <Star />}
              aria-label={subtype === "icon" ? "Preview icon button" : undefined}
              {...press(`preview ${subtype}`)}
            >
              {subtype === "icon" ? undefined : "Push"}
            </TugPushButton>
          ))}
        </div>
      </div>

      <TugSeparator />

      {/* ---- Emphasis × role ---- */}
      <div className="cg-section">
        <TugLabel size="2xs" volume="eyebrow" className="cg-section-title">Emphasis × Role × Size</TugLabel>
        <div className="cg-matrix">
          {SUBTYPES.map((subtype) => (
            <div key={subtype} className="cg-subtype-block">
              <TugLabel size="2xs" volume="calm">{`subtype: ${subtype}`}</TugLabel>
              {APP_COMBOS.map(({ emphasis, role }) => (
                <div key={`${emphasis}-${role}`} className="cg-variant-row">
                  <TugLabel size="2xs" volume="calm">{`${emphasis} ${role}`}</TugLabel>
                  <div className="cg-size-group">
                    {(subtype === "icon" ? ICON_SIZES : TEXT_SIZES).map((size) => (
                      <SubtypeButton key={size} subtype={subtype} emphasis={emphasis} role={role} size={size} senderId={pressId} />
                    ))}
                  </div>
                </div>
              ))}
            </div>
          ))}
        </div>
      </div>

      <TugSeparator />

      {/* ---- Status chips ---- */}
      <div className="cg-section">
        <TugLabel size="2xs" volume="eyebrow" className="cg-section-title">Status Chips (tinted, label-top)</TugLabel>
        <TugLabel size="2xs" volume="calm">
          The session card's chips: a letter-spaced caption over the value, on
          the faint role wash TugBadge uses.
        </TugLabel>
        <div className="cg-variant-row" data-testid="button-label-top-row">
          <TugPushButton layout="label-top" label="Project" emphasis="tinted" role="action" size="sm" {...press("project chip")}>
            tug
          </TugPushButton>
          <TugPushButton layout="label-top" label="AI Model Settings" emphasis="tinted" role="action" size="sm" {...press("ai chip")}>
            Opus · high
          </TugPushButton>
          <TugPushButton layout="label-top" label="Claude Code" emphasis="tinted" role="action" size="sm" icon={<TriangleAlert aria-hidden="true" />} {...press("route chip")}>
            2.1.400
          </TugPushButton>
          <TugPushButton layout="label-top" label="Limit" emphasis="tinted" role="action" size="sm" icon={<Gauge aria-hidden="true" />} disabled>
            5h 23m
          </TugPushButton>
        </div>
      </div>

      <TugSeparator />

      {/* ---- Trailing icon ---- */}
      <div className="cg-section">
        <TugLabel size="2xs" volume="eyebrow" className="cg-section-title">Trailing Icon</TugLabel>
        <TugLabel size="2xs" volume="calm">A menu trigger: an option-role button with a chevron after its label.</TugLabel>
        <div className="cg-variant-row">
          <TugPushButton emphasis="outlined" role="option" size="xs" trailingIcon={<ChevronDown size={10} />} {...press("source filter")}>
            All sources
          </TugPushButton>
        </div>
      </div>

      <TugSeparator />

      {/* ---- Disabled ---- */}
      <div className="cg-section">
        <TugLabel size="2xs" volume="eyebrow" className="cg-section-title">Disabled</TugLabel>
        <div className="cg-variant-row">
          <TugPushButton emphasis="outlined" role="action" size="sm" disabled>Outlined</TugPushButton>
          <TugPushButton emphasis="primary" role="action" size="sm" disabled>Primary</TugPushButton>
          <TugPushButton emphasis="ghost" role="action" size="sm" disabled>Ghost</TugPushButton>
          <TugPushButton emphasis="filled" role="action" size="sm" disabled>Filled</TugPushButton>
          <TugPushButton subtype="icon" emphasis="ghost" role="action" size="xs" icon={<Star />} aria-label="Disabled icon" disabled />
          <TugPushButton emphasis="outlined" role="danger" size="sm" disabled>Danger</TugPushButton>
        </div>
      </div>

      <TugSeparator />

      {/* ---- Activity ---- */}
      <div className="cg-section">
        <TugLabel size="2xs" volume="eyebrow" className="cg-section-title">Activity</TugLabel>
        <TugLabel size="2xs" volume="calm">
          `loading` while the action a press fired is resolving; `busy` while a
          long-running piece of work the button started is under way.
        </TugLabel>
        <div className="cg-variant-row">
          <TugPushButton emphasis="primary" role="action" size="sm" activity="loading">Join</TugPushButton>
          <TugPushButton emphasis="outlined" role="action" size="sm" activity="loading">Resolve</TugPushButton>
          <TugPushButton emphasis="outlined" role="action" size="sm" activity="busy">Drafting</TugPushButton>
          <TugPushButton subtype="icon" emphasis="ghost" role="action" size="sm" icon={<Star />} aria-label="Busy icon" activity="busy" />
        </div>
      </div>

      <TugSeparator />

      {/* ---- Confirmation feedback ---- */}
      <div className="cg-section">
        <TugLabel size="2xs" volume="eyebrow" className="cg-section-title">Confirmation Feedback</TugLabel>
        <TugLabel size="2xs" volume="calm">
          Press to enter the confirmed state — the icon and label swap for about
          1.5 s, then restore. Driven by CSS, never React state ([L06]).
        </TugLabel>
        <div className="cg-variant-row">
          <TugPushButton
            subtype="icon-text"
            emphasis="ghost"
            role="action"
            size="xs"
            icon={<Copy />}
            confirmation={{ icon: <Check size={12} />, label: "Copied" }}
            widthStabilize={{ alternateLabel: "Copied" }}
            {...press("copy")}
          >
            Copy
          </TugPushButton>
          <TugPushButton
            subtype="icon"
            emphasis="ghost"
            role="action"
            size="xs"
            icon={<Copy />}
            aria-label="Copy"
            confirmation={{ icon: <Check size={12} />, ariaLabel: "Copied" }}
            {...press("copy icon")}
          />
        </div>
      </div>

      <TugSeparator />

      {/* ---- Width-stabilized label ---- */}
      <div className="cg-section">
        <TugLabel size="2xs" volume="eyebrow" className="cg-section-title">Width-Stabilized Label</TugLabel>
        <TugLabel size="2xs" volume="calm">
          A view toggle reserves the wider of its two labels, so flipping it never
          reflows its neighbour ([R01]). Its press is private to the view, so it
          takes `onClick`.
        </TugLabel>
        <div className="cg-variant-row">
          <TugPushButton
            subtype="icon-text"
            emphasis="outlined"
            role="action"
            size="xs"
            icon={<Columns2 />}
            widthStabilize={{ alternateLabel: viewAlternate }}
            onClick={() => setViewToggle((v) => !v)}
          >
            {viewLabel}
          </TugPushButton>
          <TugPushButton emphasis="ghost" role="action" size="xs" {...press("neighbour")}>
            neighbour stays put
          </TugPushButton>
        </div>
      </div>
    </div>
    </ResponderScope>
  );
}
