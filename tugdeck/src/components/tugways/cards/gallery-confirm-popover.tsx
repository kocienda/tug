/**
 * gallery-confirm-popover.tsx -- TugConfirmPopover demo tab for the Component Gallery.
 *
 * Shows TugConfirmPopover's two placements: anchored to a trigger (danger
 * confirmation, action confirmation, custom labels, bottom vs top, the
 * Promise API) and anchored to an element it is given — one popover for a
 * list's rows. Every demo asks through `useTugConfirm`'s `ask` — `"trigger"`
 * for a popover dropped from its own button through `confirmTrigger`,
 * `{ anchor }` for the list — and awaits the answer to update a persistent
 * result indicator.
 *
 * @shows tug-confirm-popover
 *
 * @module components/tugways/cards/gallery-confirm-popover
 */

import React from "react";
import { TugPushButton } from "@/components/tugways/tug-push-button";
import { TugLabel } from "@/components/tugways/tug-label";
import { TugSeparator } from "@/components/tugways/tug-separator";
import { useTugConfirm } from "@/components/tugways/use-tug-confirm";

const labelStyle: React.CSSProperties = {
  fontSize: "0.75rem",
  color: "var(--tug7-element-field-text-normal-label-rest)",
  marginBottom: "4px",
};

const resultStyle: React.CSSProperties = {
  fontSize: "0.875rem",
  color: "var(--tug7-element-field-text-normal-label-rest)",
  marginTop: "8px",
};

// ---------------------------------------------------------------------------
// GalleryConfirmPopover
// ---------------------------------------------------------------------------

export function GalleryConfirmPopover() {
  const [dangerResult, setDangerResult] = React.useState("none");
  const [actionResult, setActionResult] = React.useState("none");
  const [customResult, setCustomResult] = React.useState("none");
  const [bottomResult, setBottomResult] = React.useState("none");
  const [topResult, setTopResult] = React.useState("none");
  const [promiseResult, setPromiseResult] = React.useState("none");

  // One hook per trigger: each drops its own popover from its own button.
  const danger = useTugConfirm();
  const action = useTugConfirm();
  const custom = useTugConfirm();
  const bottom = useTugConfirm();
  const top = useTugConfirm({ side: "top" });
  const promise = useTugConfirm();

  // The anchor placement: one popover serves every row, anchored to the row
  // whose Delete asked.
  const [anchorResult, setAnchorResult] = React.useState("none");
  const { ask, confirmPopover } = useTugConfirm({ side: "right", showArrow: true });
  const handleRowDelete = (button: HTMLButtonElement | null, name: string) => {
    const row = button?.closest<HTMLElement>("[data-gallery-row]") ?? null;
    if (row === null) return;
    void ask(
      { message: `Delete ${name}?`, confirmLabel: "Delete", confirm: { role: "danger" } },
      { anchor: row },
    ).then((ok) => setAnchorResult(ok ? `deleted ${name}` : "cancelled"));
  };

  // Each handler asks by trigger and awaits the answer, then updates the
  // local display state. The press goes through the popover's Radix trigger
  // (to anchor the positioning) AND through `ask` (to set the resolver).
  // Both converge on the same open state.
  async function handleDanger() {
    const confirmed = await danger.ask(
      { message: "Are you sure?", confirmLabel: "Delete", confirm: { role: "danger" } },
      "trigger",
    );
    setDangerResult(confirmed ? "confirmed" : "cancelled");
  }

  async function handleAction() {
    const confirmed = await action.ask(
      { message: "Are you sure?", confirmLabel: "Publish", confirm: { role: "action" } },
      "trigger",
    );
    setActionResult(confirmed ? "confirmed" : "cancelled");
  }

  async function handleCustom() {
    const confirmed = await custom.ask(
      { message: "Are you sure?", confirmLabel: "Discard", cancelLabel: "Keep Editing" },
      "trigger",
    );
    setCustomResult(confirmed ? "discarded" : "kept editing");
  }

  async function handleBottom() {
    const confirmed = await bottom.ask(
      { message: "Are you sure?", confirmLabel: "Confirm", confirm: { role: "action" } },
      "trigger",
    );
    setBottomResult(confirmed ? "confirmed" : "cancelled");
  }

  async function handleTop() {
    const confirmed = await top.ask(
      { message: "Are you sure?", confirmLabel: "Confirm", confirm: { role: "action" } },
      "trigger",
    );
    setTopResult(confirmed ? "confirmed" : "cancelled");
  }

  async function handlePromise() {
    const confirmed = await promise.ask(
      { message: "Are you sure?", confirmLabel: "Delete", confirm: { role: "danger" } },
      "trigger",
    );
    setPromiseResult(confirmed ? "confirmed" : "cancelled");
  }

  return (
    <div className="cg-content" data-testid="gallery-confirm-popover">

      {/* ---- 1. Danger Confirmation ---- */}
      <div className="cg-section">
        <TugLabel size="2xs" volume="eyebrow" className="cg-section-title">Danger Confirmation</TugLabel>
        <div style={labelStyle}>Default role="danger" — delete action guard</div>
        <div style={{ display: "flex", alignItems: "flex-start" }}>
          {danger.confirmTrigger(
            <TugPushButton role="danger" emphasis="filled" size="sm" onClick={handleDanger}>
              Delete Item
            </TugPushButton>,
          )}
        </div>
        <div style={resultStyle}>
          Result: <strong>{dangerResult}</strong>
        </div>
      </div>

      <TugSeparator />

      {/* ---- 2. Action Confirmation ---- */}
      <div className="cg-section">
        <TugLabel size="2xs" volume="eyebrow" className="cg-section-title">Action Confirmation</TugLabel>
        <div style={labelStyle}>confirm.role="action" — non-destructive confirmation</div>
        <div style={{ display: "flex", alignItems: "flex-start" }}>
          {action.confirmTrigger(
            <TugPushButton role="action" emphasis="filled" size="sm" onClick={handleAction}>
              Publish
            </TugPushButton>,
          )}
        </div>
        <div style={resultStyle}>
          Result: <strong>{actionResult}</strong>
        </div>
      </div>

      <TugSeparator />

      {/* ---- 3. Custom Labels ---- */}
      <div className="cg-section">
        <TugLabel size="2xs" volume="eyebrow" className="cg-section-title">Custom Labels</TugLabel>
        <div style={labelStyle}>Custom confirmLabel and cancelLabel</div>
        <div style={{ display: "flex", alignItems: "flex-start" }}>
          {custom.confirmTrigger(
            <TugPushButton emphasis="outlined" size="sm" onClick={handleCustom}>
              Discard Changes
            </TugPushButton>,
          )}
        </div>
        <div style={resultStyle}>
          Result: <strong>{customResult}</strong>
        </div>
      </div>

      <TugSeparator />

      {/* ---- 4. Positioning ---- */}
      <div className="cg-section">
        <TugLabel size="2xs" volume="eyebrow" className="cg-section-title">Positioning</TugLabel>
        <div style={labelStyle}>side="bottom" (default) vs side="top" — buttons always nearest to trigger</div>
        <div style={{ display: "flex", alignItems: "flex-start", gap: "8px" }}>
          {bottom.confirmTrigger(
            <TugPushButton emphasis="outlined" size="sm" onClick={handleBottom}>
              Bottom (default)
            </TugPushButton>,
          )}

          {top.confirmTrigger(
            <TugPushButton emphasis="outlined" size="sm" onClick={handleTop}>
              Top
            </TugPushButton>,
          )}
        </div>
        <div style={resultStyle}>
          Bottom: <strong>{bottomResult}</strong> | Top: <strong>{topResult}</strong>
        </div>
      </div>

      <TugSeparator />

      {/* ---- 5. Promise API ---- */}
      <div className="cg-section">
        <TugLabel size="2xs" volume="eyebrow" className="cg-section-title">Promise API</TugLabel>
        <div style={labelStyle}>ask(options, "trigger") — resolves true/false</div>
        <div style={{ display: "flex", alignItems: "flex-start" }}>
          {promise.confirmTrigger(
            <TugPushButton
              role="danger"
              emphasis="filled"
              size="sm"
              onClick={handlePromise}
            >
              Delete (Promise)
            </TugPushButton>,
          )}
        </div>
        <div style={resultStyle}>
          Result: <strong>{promiseResult}</strong>
        </div>
      </div>

      <TugSeparator />

      {/* ---- 6. Anchor placement ---- */}
      <div className="cg-section">
        <TugLabel size="2xs" volume="eyebrow" className="cg-section-title">Anchor placement</TugLabel>
        <div style={labelStyle}>One popover for every row, anchored to the row that asked — useTugConfirm</div>
        <div style={{ display: "flex", flexDirection: "column", gap: "4px", maxWidth: "240px" }}>
          {["Alpha", "Beta", "Gamma"].map((name) => (
            <div
              key={name}
              data-gallery-row={name}
              style={{ display: "flex", alignItems: "center", justifyContent: "space-between" }}
            >
              <TugLabel size="sm">{name}</TugLabel>
              <TugPushButton
                role="danger"
                emphasis="outlined"
                size="sm"
                onClick={(event) => handleRowDelete(event?.currentTarget ?? null, name)}
              >
                Delete
              </TugPushButton>
            </div>
          ))}
        </div>
        {confirmPopover}
        <div style={resultStyle}>
          Result: <strong>{anchorResult}</strong>
        </div>
      </div>

    </div>
  );
}
