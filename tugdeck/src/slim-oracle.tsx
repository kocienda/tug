/**
 * The slim oracle's web side: one slim gallery page, drawn by the deck's own
 * components at the places slim drew them.
 *
 * It loads as `slim-oracle.html`, built beside the standalone gallery by
 * `vite.gallery.config.ts`, and boots as that gallery does. It draws nothing
 * of its own choosing: the driver (`scripts/slim-oracle.ts`) puts the record
 * `tugslim-gallery --states` wrote on `window.__slimOracle.spec` before the
 * page loads, and the page renders each state in it — the component its
 * `spec` names, with those props, at its box's top-left, on the page's
 * ground — so the two pictures differ only where the components do.
 *
 * Pointer states are not drawn here: a state whose spec says `hover` or
 * `active` is drawn at rest, and the driver puts the real pointer on it
 * before it reads that state, because the deck draws those looks from
 * `:hover` and `:active` and nothing else. A field's focus is the same: it is
 * drawn at rest, and the driver focuses it before it reads that state. Such a
 * field is recorded empty, so what is judged is its box, and never the text
 * and caret the browser's own editor would put in it.
 *
 * `window.__slimOracle.mounted` turns true once the one render has
 * committed, or `error` says why it did not.
 */

import "./css-imports";
import "./components/tugways/tug-tooltip.css";
import "./components/tugways/cards/entity-tips.css";

import React from "react";
import { createRoot } from "react-dom/client";
import { ChevronRight } from "lucide-react";
import { PieceMount, type GalleryPiece, type GalleryStandaloneReadings } from "./gallery-piece-mount";
import { applyTheme } from "./contexts/theme-provider";
import { flushSync, installGestureScope } from "./lib/gesture-scope";
import { TugBadge } from "./components/tugways/tug-badge";
import { TugChip } from "./components/tugways/tug-chip";
import { TugInput } from "./components/tugways/tug-input";
import { TUG_ACTIONS } from "./components/tugways/action-vocabulary";
import { TugListRow } from "./components/tugways/tug-list-row";
import { TugNamedIcon } from "./components/tugways/tug-named-icon";
import { TugMenuItemContent } from "./components/tugways/tug-popup-menu";
import { operatorIconNode } from "./components/tugways/tug-icons";
import { DiffSummaryBadges } from "./components/tugways/blocks/diff-summary-badges";
import { TugStatusMark } from "./components/tugways/tug-status-mark";
import { TugPushButton } from "./components/tugways/tug-push-button";
import { TugPopupButton } from "./components/tugways/tug-popup-button";
import { TugSegmentedControl } from "./components/tugways/tug-segmented-control";
import { TugSpriteIcon } from "./components/tugways/tug-sprite-icon";
import { TugSwitch } from "./components/tugways/tug-switch";

/** One entry of an open menu; `check` null is an item with no check column. */
interface OracleMenuEntry {
  kind: "item" | "separator" | "label";
  label: string | null;
  icon: string | null;
  iconSize: number;
  check: boolean | null;
  shortcut: string | null;
  disabled: boolean;
  reason: string | null;
  submenu: boolean;
}

/** One row of a tooltip's block of facts; only a `files` row has files, and `more` counts those left out. */
interface OracleFact {
  kind: "title" | "secondary" | "mono" | "summary" | "files";
  text: string | null;
  more: number;
  files: { state: string; path: string; added: number; removed: number }[];
}

interface OracleTooltipSpec {
  c: "tooltip";
  /** Where it stands against its part, and the middle of its arrow along that edge in points; null has no arrow. */
  side: "top" | "right" | "bottom" | "left" | null;
  at: number;
  text: string | null;
  shortcut: string | null;
  facts: OracleFact[];
}

/** What one state is: the web component's props, as slim recorded them. */
type OracleSpec =
  /** `label` null with an icon is the icon-only button; `stroke` is in grid units. */
  | { c: "push-button"; label: string | null; icon: string | null; stroke: number; emphasis: string; role: string; size: string; pointer: string; disabled: boolean; toggle: boolean; on: boolean; plain: boolean }
  /** `labels` are what a width-stabilized one can show; empty is one as wide as its own. */
  | { c: "popup-button"; label: string; size: string; pointer: string; disabled: boolean; labels: string[] }
  | { c: "switch"; label: string | null; size: string; on: boolean; pointer: string; disabled: boolean; role: string | null }
  /** `pointer` is the ✕'s. */
  | { c: "chip"; label: string; removable: boolean; pointer: string }
  | { c: "badge"; label: string; icon: string | null; emphasis: string; role: string; size: string; disabled: boolean }
  | { c: "list-row"; title: string; subtitle: string | null; icon: string | null; iconSize: number; variant: string; selected: boolean; pointer: string }
  /** An item whose `label` is null is an icon-only segment; `at` is its icon's position. */
  | { c: "segmented-control"; items: { label: string | null; icon: string | null; at: "left" | "right" | "both" }[]; selected: number; hovered: number; size: string; disabled: boolean }
  | { c: "menu"; highlighted: number; items: OracleMenuEntry[] }
  | OracleTooltipSpec
  /** `name` as the deck writes it, `stroke` in grid units, `ink` a token. */
  | { c: "icon"; name: string; size: number; stroke: number; ink: string }
  /** A run of text no wider than `max`, lengths in points: its ink a token, its font one too or a family's own name. */
  | { c: "wrapped-text"; text: string; max: number; family: string; size: number; weight: number; tracking: number; lineHeight: number; ink: string }
  | {
      c: "text-field";
      value: string | null;
      placeholder: string | null;
      size: string;
      validation: string;
      pointer: string;
      focused: boolean;
      disabled: boolean;
      readOnly: boolean;
      border: boolean;
      ghost: boolean;
      inline: boolean;
      /** The weight knob; 0 leaves it unset. */
      weight: number;
      /** The line of text a ghost or inline field stands in, lengths in points and its ink a token. */
      line: { size: number; weight: number; lineHeight: number; tracking: number; ink: string } | null;
    };

/** One state slim drew: its name, its box in points, and what it is. */
export interface OracleState {
  name: string;
  x: number;
  y: number;
  w: number;
  h: number;
  spec: OracleSpec;
}

/** The record `tugslim-gallery --states` writes for one page. */
export interface OracleRecord {
  page: string;
  theme: string;
  scale: number;
  width: number;
  height: number;
  /** The token the page's ground is painted with. */
  background: string;
  states: OracleState[];
}

declare global {
  interface Window {
    __slimOracle?: {
      spec: OracleRecord;
      mounted: boolean;
      error: string | null;
    };
  }
}

/**
 * An open menu, standing still. The deck's own menus open into an overlay
 * from a press, one at a time, so a page of them open cannot be had from the
 * components. This is the panel they render, in the classes `tug-menu.css`
 * styles, around the content every one of them draws its items with
 * (`TugMenuItemContent`). The highlight is Radix's attribute, or the open
 * state of a submenu's parent.
 */
function OracleMenu({ items, highlighted }: { items: OracleMenuEntry[]; highlighted: number }): React.ReactElement {
  return (
    <div className="tug-menu-content" role="menu">
      {items.map((item, index) => {
        const icon = item.icon === null ? undefined : <TugNamedIcon name={item.icon} size={item.iconSize} />;
        if (item.kind === "separator") return <div key={index} className="tug-menu-separator" role="separator" />;
        if (item.kind === "label") {
          return (
            <div key={index} className="tug-menu-label">
              {icon !== undefined && (
                <span className="tug-menu-item-icon" aria-hidden="true">
                  {icon}
                </span>
              )}
              {item.label}
            </div>
          );
        }
        const lit = index === highlighted;
        return (
          <div
            key={index}
            className={item.submenu ? "tug-menu-item tug-menu-sub-trigger" : "tug-menu-item"}
            role="menuitem"
            data-disabled={item.disabled ? "" : undefined}
            data-highlighted={lit && !item.submenu ? "" : undefined}
            data-state={item.submenu ? (lit ? "open" : "closed") : undefined}
          >
            <TugMenuItemContent
              selected={item.check ?? undefined}
              icon={icon}
              label={item.label}
              shortcut={item.shortcut ?? undefined}
              description={item.reason ?? undefined}
              disabled={item.disabled}
            />
            {item.submenu && (
              <span className="tug-menu-sub-chevron" aria-hidden="true">
                <ChevronRight size={12} />
              </span>
            )}
          </div>
        );
      })}
    </div>
  );
}

/** The arrow as Radix's popper places it, by the side its bubble stands on: the inline style of the span around its svg. */
function arrowStyle(side: "top" | "right" | "bottom" | "left", at: number): React.CSSProperties {
  const along = side === "top" || side === "bottom" ? { left: at - 5 } : { top: at - 2.5 };
  return {
    position: "absolute",
    ...along,
    [{ top: "bottom", right: "left", bottom: "top", left: "right" }[side]]: 0,
    transformOrigin: { top: "", right: "0 0", bottom: "center 0", left: "100% 0" }[side],
    transform: {
      top: "translateY(100%)",
      right: "translateY(50%) rotate(90deg) translateX(-50%)",
      bottom: "rotate(180deg)",
      left: "translateY(50%) rotate(-90deg) translateX(50%)",
    }[side],
  };
}

/** One row of the block of facts, in the classes `entity-tips.tsx` gives each. */
function OracleFactRow({ fact }: { fact: OracleFact }): React.ReactElement {
  switch (fact.kind) {
    case "title":
      return <span className="tugx-tip-title">{fact.text}</span>;
    case "secondary":
      return <span className="tugx-tip-meta">{fact.text}</span>;
    case "mono":
      return <span className="tugx-tip-mono">{fact.text}</span>;
    case "summary":
      return <span className="tugx-tip-shape">{fact.text}</span>;
    case "files":
      return (
        <>
          <span className="tugx-tip-roster">
            {fact.files.map((file) => (
              <React.Fragment key={file.path}>
                <TugStatusMark state={file.state} />
                <span className="tugx-tip-roster-path">{file.path}</span>
                <span className="tugx-tip-roster-counts">
                  <DiffSummaryBadges added={file.added} removed={file.removed} />
                </span>
              </React.Fragment>
            ))}
          </span>
          {fact.more > 0 && <span className="tugx-tip-more">{`… and ${fact.more} more`}</span>}
        </>
      );
  }
}

/**
 * A tooltip, standing still. The deck's own opens into an overlay, one at a
 * time, for as long as the pointer rests on its control, so a page of them
 * cannot be had from the component. This is the bubble it renders, in the
 * classes `tug-tooltip.css` styles, with Radix's arrow placed as its popper
 * places it. The state's wrapper stands in for the popper's own.
 */
function OracleTooltip({ spec }: { spec: OracleTooltipSpec }): React.ReactElement {
  return (
    <div className="tug-tooltip-content" data-variant={spec.facts.length > 0 ? "entity" : "text"}>
      {spec.facts.length > 0 ? (
        <span className="tugx-tip">
          {spec.facts.map((fact, index) => (
            <OracleFactRow key={index} fact={fact} />
          ))}
        </span>
      ) : (
        spec.text
      )}
      {spec.shortcut !== null && <kbd className="tug-tooltip-shortcut">{spec.shortcut}</kbd>}
      {spec.side !== null && (
        <span style={arrowStyle(spec.side, spec.at)}>
          <svg className="tug-tooltip-arrow" width={10} height={5} viewBox="0 0 30 10" preserveAspectRatio="none" style={{ display: "block" }}>
            <polygon points="0,0 30,0 15,10" />
          </svg>
        </span>
      )}
    </div>
  );
}

// The deck's components take narrow unions for these; the record carries
// slim's names, which are the same words.
/* eslint-disable @typescript-eslint/no-explicit-any */
function OracleComponent({ spec, width }: { spec: OracleSpec; width: number }): React.ReactElement {
  switch (spec.c) {
    case "push-button":
      return (
        <TugPushButton
          emphasis={spec.emphasis as any}
          role={spec.role as any}
          size={spec.size as any}
          disabled={spec.disabled}
          pressed={spec.toggle ? spec.on : undefined}
          labelCase={spec.plain ? "plain" : "caps"}
          subtype={spec.icon === null ? "text" : spec.label === null ? "icon" : "icon-text"}
          icon={spec.icon === null ? undefined : <TugNamedIcon name={spec.icon} strokeWidth={spec.stroke} />}
          aria-label={spec.label === null ? (spec.icon ?? undefined) : undefined}
        >
          {spec.label}
        </TugPushButton>
      );
    case "popup-button":
      // A press opens the menu, which would stand in the picture. The button
      // looks the same while its menu is open as under the press, so its
      // pressed look is drawn by the state an open menu puts on it.
      return (
        <TugPopupButton
          label={spec.label}
          items={spec.labels.map((label) => ({ action: TUG_ACTIONS.SET_VALUE, label }))}
          size={spec.size as any}
          stableWidth={spec.labels.length > 0}
          disabled={spec.disabled}
          ref={spec.pointer === "active" ? (button) => button?.setAttribute("data-state", "open") : undefined}
        />
      );
    case "switch":
      return (
        <TugSwitch
          checked={spec.on}
          size={spec.size as any}
          label={spec.label ?? undefined}
          role={(spec.role ?? undefined) as any}
          disabled={spec.disabled}
        />
      );
    case "chip":
      return <TugChip removeAction={spec.removable ? TUG_ACTIONS.UNSTAGE_CONTEXT : undefined}>{spec.label}</TugChip>;
    case "badge":
      return (
        <TugBadge
          emphasis={spec.emphasis as any}
          role={spec.role as any}
          size={spec.size as any}
          disabled={spec.disabled}
          icon={spec.icon === null ? undefined : <TugNamedIcon name={spec.icon} />}
        >
          {spec.label}
        </TugBadge>
      );
    case "list-row":
      return (
        <div style={{ width }}>
          <TugListRow
            variant={spec.variant as any}
            title={spec.title}
            description={spec.subtitle ?? undefined}
            leading={spec.icon === null ? undefined : <TugNamedIcon name={spec.icon} size={spec.iconSize} />}
            selected={spec.selected}
          />
        </div>
      );
    case "segmented-control":
      return (
        <TugSegmentedControl
          items={spec.items.map((item, index) => ({
            value: String(index),
            label: item.label ?? undefined,
            icon: item.icon === null ? undefined : <TugNamedIcon name={item.icon} />,
            iconPosition: item.at,
            "aria-label": item.label ?? item.icon ?? undefined,
          }))}
          value={String(Math.max(0, spec.selected))}
          size={spec.size as any}
          disabled={spec.disabled}
          animated={false}
        />
      );
    case "menu":
      return <OracleMenu items={spec.items} highlighted={spec.highlighted} />;
    case "tooltip":
      return <OracleTooltip spec={spec} />;
    case "icon":
      return spec.name === "operator" ? (
        <TugSpriteIcon name="operator" node={operatorIconNode} size={spec.size} strokeWidth={spec.stroke} />
      ) : (
        <TugNamedIcon name={spec.name} size={spec.size} strokeWidth={spec.stroke} />
      );
    case "wrapped-text":
      // The deck has no component that is only text: this is the wrapping a
      // tooltip's text has, with a newline kept as a line's end.
      return (
        <div
          style={{
            maxWidth: spec.max,
            whiteSpace: "pre-line",
            overflowWrap: "anywhere",
            fontFamily: spec.family.startsWith("tug-") ? `var(--${spec.family})` : `"${spec.family}"`,
            fontSize: spec.size,
            fontWeight: spec.weight,
            letterSpacing: spec.tracking,
            lineHeight: `${spec.lineHeight}px`,
            color: `var(--${spec.ink})`,
          }}
        >
          {spec.text}
        </div>
      );
    case "text-field":
      return (
        <TugInput
          defaultValue={spec.value ?? undefined}
          placeholder={spec.placeholder ?? undefined}
          size={spec.size as any}
          validation={spec.validation as any}
          disabled={spec.disabled}
          readOnly={spec.readOnly}
          showBorder={spec.border}
          emphasis={spec.ghost ? "ghost" : "filled"}
          layout={spec.inline ? "inline" : "block"}
        />
      );
  }
}
/* eslint-enable @typescript-eslint/no-explicit-any */

/** What a state's wrapper gives the component from outside: an icon's ink, a field's weight knob, and the line of text it stands in. */
function surroundings(spec: OracleSpec): React.CSSProperties {
  if (spec.c === "icon") return { color: `var(--${spec.ink})` };
  if (spec.c !== "text-field") return {};
  const style: Record<string, string | number> = {};
  if (spec.weight > 0) style["--tugx-input-weight"] = spec.weight;
  if (spec.line !== null) {
    style.fontSize = `${spec.line.size}px`;
    style.fontWeight = spec.line.weight;
    style.lineHeight = `${spec.line.lineHeight}px`;
    style.letterSpacing = `${spec.line.tracking}px`;
    style.color = `var(--${spec.line.ink})`;
  }
  return style as React.CSSProperties;
}

/** The components that fill their container's width, so their wrapper is slim's box wide. */
const FILLS_WIDTH: ReadonlySet<OracleSpec["c"]> = new Set(["list-row", "text-field"]);

/**
 * Every state, each at its box's top-left, on the page's ground. Each
 * wrapper is a flex box, so an inline-flex component (a badge, a button)
 * is laid out as a block at the wrapper's top rather than on a line's
 * baseline below a strut, which would put it lower than slim's box.
 */
function OraclePage({ record }: { record: OracleRecord }): React.ReactElement {
  return (
    <div
      data-slot="slim-oracle-page"
      style={{ position: "relative", width: record.width, height: record.height, background: `var(--${record.background})` }}
    >
      {record.states.map((state) => (
        <div
          key={state.name}
          data-oracle-state={state.name}
          style={{ position: "absolute", display: "flex", alignItems: "flex-start", left: state.x, top: state.y, width: FILLS_WIDTH.has(state.spec.c) ? state.w : "max-content", ...surroundings(state.spec) }}
        >
          <OracleComponent spec={state.spec} width={state.w} />
        </div>
      ))}
    </div>
  );
}

async function boot(): Promise<void> {
  installGestureScope(window);
  const oracle = window.__slimOracle;
  if (oracle === undefined) throw new Error("slim oracle: no record on window.__slimOracle");
  await applyTheme(oracle.spec.theme);
  const readings: GalleryStandaloneReadings = { pages: [], page: oracle.spec.page, mounted: false, error: null, deckAsked: [] };
  const piece: GalleryPiece = {
    componentId: `slim-oracle-${oracle.spec.page}`,
    render: () => <OraclePage record={oracle.spec} />,
    size: { width: oracle.spec.width, height: oracle.spec.height },
  };
  const container = document.getElementById("oracle-root") ?? document.body;
  const root = createRoot(container);
  // One render, at mount ([L01]).
  flushSync(() => {
    root.render(<PieceMount piece={piece} readings={readings} />);
  });
  oracle.error = readings.error?.message ?? null;
  oracle.mounted = readings.error === null;
}

boot().catch((err: unknown) => {
  if (window.__slimOracle !== undefined) window.__slimOracle.error = err instanceof Error ? err.message : String(err);
  console.error("slim oracle: boot failed", err);
});
