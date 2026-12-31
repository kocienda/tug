/**
 * tug-atom-img.ts — Atom rendering as <img> elements with PNG data URIs.
 *
 * Atoms are replaced elements — WebKit treats them as atomic inline units.
 * Caret navigation, selection, undo, and clipboard all work natively.
 * No contentEditable="false", no ZWSP, no caret fixup.
 *
 * Each atom is an <img> with data attributes:
 *   data-atom-type, data-atom-label, data-atom-value
 *
 * The chip is painted with Canvas 2D and baked to a PNG data URL. The
 * paint is SYNCHRONOUS and uses the parent document's already-loaded
 * fonts — the pixels in the data URL are final before the `<img>` ever
 * enters the DOM, so the first raster is the correct raster. (The
 * previous bake was an SVG data URI with the editor font embedded as a
 * base64 `@font-face` inside the image's own document; WebKit loads
 * such fonts asynchronously and does not reliably re-rasterize the
 * image when they land, so a chip could paint its label in a fallback
 * font — or not at all — until an unrelated repaint invalidated it.)
 *
 * Colors read from theme tokens via getTokenValue. The bake is
 * regenerated on theme change (see TugTextEngine.regenerateAtoms).
 */

import { getTokenValue } from "@/theme-tokens";
import { applyAtomIdentityAttrs } from "@/lib/atom-identity-attrs";
import type {
  AtomArcRef,
  AtomCommitRef,
  AtomCycleRef,
  AtomSessionRef,
  AtomSketchRef,
} from "@/lib/atom-identity-attrs";
import {
  chipStyle,
  chipDisplayLabel,
  chipHasIcon,
  ATOM_KEY_WASH,
  PILL_CHIP_BORDER_ALPHA,
  PILL_CHIP_GEOMETRY,
  PILL_CHIP_INK_TOKEN,
  PILL_CHIP_MISSING_DASH,
  PILL_CHIP_MISSING_INK_TOKEN,
  PILL_CHIP_PREFIX_INK_TOKEN,
  isPillAtomType,
  chipMark,
} from "./command-atom";
import type { ChipVariant } from "./command-atom";
import { progressRoleFillToken } from "@/lib/progress-role-token";
import { sessionSessionPhaseVisual } from "@/lib/code-session-store/session-phase-visual";
import { sessionPhaseNow } from "@/lib/code-session-store/use-session-phase";
import {
  SESSION_PAIR_SEPARATOR,
  isSessionAtomType,
  sessionAtomCallsign,
  sessionAtomProject,
  sessionVerdictAskKey,
  splitSessionPair,
} from "@/lib/session-atom-shape";
import { sessionCitationStore } from "@/lib/session-citation-store";
import {
  projectLeafName,
  resolveSessionIdentity,
  sessionTitleParts,
} from "@/lib/session-identity";
import { sessionTagStore } from "@/lib/session-tag-store";
import { sessionLineStore } from "@/lib/session-line-store";
import { applyDotWellAttrs } from "@/lib/session-dot-overlay";
import type { DotWell } from "@/lib/session-dot-overlay";
import { arcForSessionNow } from "@/lib/arc-session-index";
import { type Callsign, callsignNow } from "@/lib/callsign";
import { type EmblemNode, emblemNode } from "@/lib/emblems";
import { withArcSigil } from "@/lib/arc-sigil-text";
import {
  atomBaselineOffsetPx,
  atomRegisterMetrics,
  ATOM_LANE_BAND,
} from "@/lib/atom-register";
import { atomMeasureFamily } from "@/lib/atom-font";

// The atom font family and the editor line-height live in `atom-font.ts` so
// the editor settings store can write and read them without importing this
// bake. Re-exported for every caller that reaches them through here.
export { editorLineHeightFor, setAtomFont } from "@/lib/atom-font";

/**
 * Recess-edge geometry shared by both renderers so the inline-`<svg>` chip
 * (`TugAtomChip`) and the baked data-URI chip paint an identical recess. The
 * edge is two soft layers in place of a hard stroke:
 *  - a top inner shade (the `inset 0 1px …` of a recess) — a vertical gradient
 *    from `border @ shadeOpacity` fading to transparent by `shadeStop` of the
 *    height, painted over the rounded shape;
 *  - a faint all-round inset hairline (`inset 0 0 0 1px`) — a stroked rounded
 *    rect at `hairlineOpacity`, inset half a pixel so it reads as an inner
 *    bound rather than an outline.
 */
export const ATOM_RECESS = {
  hairlineOpacity: 0.32,
  // A thin soft shade hugging the top edge — the SVG analogue of the mockup's
  // `inset 0 1px 2px`, not a half-height band. Low peak opacity, fading out
  // within the top ~12% of the box.
  shadeOpacity: 0.14,
  shadeStop: 0.12,
} as const;

// ---- Types ----

export { TUG_ATOM_CHAR } from "./tug-atom-char";

/**
 * Segment type used by TugTextEngine.
 *
 * The optional `id` field is a UUID minted at drop / paste time for
 * image atoms that have associated bytes in the per-card
 * `AtomBytesStore`. Atoms inserted via `@`-completion / typing /
 * legacy paths do not carry an id. The reducer-side substrate, state
 * preservation, and clipboard sidecar all round-trip the field
 * verbatim — present-when-known, absent otherwise.
 *
 * The id pairs an atom (display surface) with its bytes (storage
 * surface). At submit time, `buildWirePayload` consults the
 * bytes-store by id; at transcript-commit time, the same id moves
 * onto `AttachmentRecord.id` for click-to-enlarge lookup. Per
 * [D03](arc/dev-atoms.md#d03-atom-bytes-store).
 */
export interface AtomSegment {
  kind: "atom";
  type: string;
  label: string;
  value: string;
  /** UUID minted at drop / paste; pairs the atom with its byte payload. */
  id?: string;
  /**
   * For a session atom: the uuid and project dir of the session it names.
   *
   * `value` is `<project>/<callsign>`, which only a ledger holding that
   * callsign can resolve. This is the pair that lets a reader find the
   * session on any instance, so it travels with the atom through the sidecar,
   * the DOM attributes and the wire.
   */
  session?: AtomSessionRef;
  /**
   * For an arc atom: the checkout its arc lives in and, when pinned, the
   * generation's start. `value` is `<project leaf>/<name>`, which only that
   * checkout's arc log can answer.
   */
  arc?: AtomArcRef;
  /** For a sketch atom: the checkout its sketch belongs to. */
  sketch?: AtomSketchRef;
  /** For a cycle atom: the checkout its cycle belongs to. */
  cycle?: AtomCycleRef;
  /** For a commit atom: the repository its commit belongs to. */
  commit?: AtomCommitRef;
}

/** Label display mode for file paths. */
export type AtomLabelMode = "filename" | "relative" | "absolute";

/** Options for createAtomImgElement. */
export interface AtomImgOptions {
  /** Maximum label width in pixels before truncation with ellipsis. */
  maxLabelWidth?: number;
  /**
   * Bake this chip for the live dot overlay: leave the phase dot unpainted and
   * record its centre on the `<img>` as the two well attributes.
   *
   * The editor's session chips ask for this and nothing else does. A chip that
   * asks and has no dot — a commit pill, any glyph type — bakes exactly as it
   * would have and carries no well, so the layer's selector never finds it and
   * nothing has to decide afterwards whether the chip wanted a dot.
   */
  dotOverlay?: boolean;
  /**
   * Atom id (UUID minted at drop / paste). When present, the rendered
   * `<img>` carries a `data-atom-id` attribute the pending-sync
   * `ViewPlugin` keys off when mutating `data-pending` after bytes
   * arrive. Atoms without an id (legacy completion atoms, link /
   * command atoms) don't get this attribute.
   */
  id?: string;
  /**
   * When `true`, the rendered `<img>` carries a `data-pending="true"`
   * attribute. CSS in `atom-decoration.ts`'s `baseTheme` block
   * applies a dimmed + pulsing appearance so the user sees the atom
   * is mid-processing. The pending-sync `ViewPlugin` toggles this
   * attribute via direct DOM mutation when the bytes-store's matching
   * id transitions to "has bytes" — no CM6 widget rebuild, no React.
   * [L06].
   */
  pending?: boolean;
  /**
   * For a session atom: the session the chip names, written onto the `<img>`
   * as `data-atom-session-id` / `data-atom-session-project-dir`.
   *
   * Here rather than on the positional parameters because this function takes
   * `(type, label, value)` and no `AtomSegment` — a caller holding a segment
   * passes `segment.session` straight through.
   */
  session?: AtomSessionRef;
  /** For an arc atom: written onto the `<img>` as `data-atom-arc-*`. */
  arc?: AtomArcRef;
  /** For a sketch atom: written onto the `<img>` as `data-atom-sketch-*`. */
  sketch?: AtomSketchRef;
  /** For a cycle atom: written onto the `<img>` as `data-atom-cycle-*`. */
  cycle?: AtomCycleRef;
  /** For a commit atom: written onto the `<img>` as `data-atom-commit-*`. */
  commit?: AtomCommitRef;
  /**
   * Which face to bake, and the value the `<img>` records in
   * `data-chip-variant`. Defaults to `"default"`. The widget passes
   * `"missing"` for a session reference nothing on this machine answers for
   * ({@link sessionChipVerdict} in `session-chip-verdict.ts` decides it).
   */
  variant?: ChipVariant;
}

/** Lucide-style icon paths (24x24 viewBox) for atom types. */
const ATOM_ICON_PATHS: Record<string, string> = {
  file: '<path d="M15 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V7Z"/><path d="M14 2v4a2 2 0 0 0 2 2h4"/><path d="M10 9H8"/><path d="M16 13H8"/><path d="M16 17H8"/>',
  directory: '<path d="M20 20a2 2 0 0 0 2-2V8a2 2 0 0 0-2-2h-7.9a2 2 0 0 1-1.69-.9L9.6 3.9A2 2 0 0 0 7.93 3H4a2 2 0 0 0-2 2v13a2 2 0 0 0 2 2Z"/>',
  doc: '<path d="M4 19.5v-15A2.5 2.5 0 0 1 6.5 2H19a1 1 0 0 1 1 1v18a1 1 0 0 1-1 1H6.5a1 1 0 0 1 0-5H20"/>',
  image: '<rect width="18" height="18" x="3" y="3" rx="2" ry="2"/><circle cx="9" cy="9" r="2"/><path d="m21 15-3.086-3.086a2 2 0 0 0-2.828 0L6 21"/>',
  link: '<path d="M10 13a5 5 0 0 0 7.54.54l3-3a5 5 0 0 0-7.07-7.07l-1.72 1.71"/><path d="M14 11a5 5 0 0 0-7.54-.54l-3 3a5 5 0 0 0 7.07 7.07l1.71-1.71"/>',
  // MessageSquareText — the app's session mark, the same glyph the identity
  // component paints in both of its registers.
  session:
    '<path d="M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z"/><path d="M13 8H7"/><path d="M17 12H7"/>',
  // ChevronUp — the arc sigil's `^` drawn as a stroke, so the chip carries
  // the same mark the arc's name runs wear in prose.
  arc: '<path d="m18 15-6-6-6 6"/>',
  // PencilLine — a sketch is the drawn shape of an idea.
  sketch:
    '<path d="M12 20h9"/><path d="M16.376 3.622a1 1 0 0 1 3.002 3.002L7.368 18.635a2 2 0 0 1-.855.506l-2.872.838a.5.5 0 0 1-.62-.62l.838-2.872a2 2 0 0 1 .506-.854z"/>',
  // Repeat — a cycle is a run of related work that comes back round.
  cycle:
    '<path d="m17 2 4 4-4 4"/><path d="M3 11v-1a4 4 0 0 1 4-4h14"/><path d="m7 22-4-4 4-4"/><path d="M21 13v1a4 4 0 0 1-4 4H3"/>',
};

// ---- Layout constants ----

function iconSizeFor(size: number): number { return size; }

// ---- Text measurement ----

/** Shared canvas for text measurement. */
let _measureCanvas: HTMLCanvasElement | null = null;

/** Measure text width using Canvas 2D API. */
function measureTextWidth(text: string, font: string): number {
  if (!_measureCanvas) _measureCanvas = document.createElement("canvas");
  const ctx = _measureCanvas.getContext("2d")!;
  ctx.font = font;
  return ctx.measureText(text).width;
}

/** Construct a CSS font shorthand for Canvas measurement. */
function atomFontFor(family: string, size: number): string {
  return `${size}px ${family}`;
}
/** Current atom font as a CSS font shorthand, at the default register. */
function atomFont(): string {
  return atomFontFor(atomMeasureFamily(), atomRegisterMetrics().fontSize);
}

/** Truncate text to fit within maxWidth, appending "…" if needed. */
function truncateLabel(label: string, maxWidth: number, fontShorthand: string = atomFont()): string {
  if (measureTextWidth(label, fontShorthand) <= maxWidth) return label;
  const ellipsis = "…";
  const font = fontShorthand;
  const ellipsisW = measureTextWidth(ellipsis, font);
  let lo = 1, hi = label.length - 1, best = 0;
  while (lo <= hi) {
    const mid = (lo + hi) >>> 1;
    if (measureTextWidth(label.slice(0, mid), font) + ellipsisW <= maxWidth) {
      best = mid;
      lo = mid + 1;
    } else {
      hi = mid - 1;
    }
  }
  return label.slice(0, best) + ellipsis;
}

// ---- The session atom's callsign ----

/**
 * The session atom's inside, in the pixels the bake draws it in. The live
 * inline pill reads the same numbers from `session-identity.css` and
 * `tug-callsign.css`, and they are edited together, so a session keeps its
 * shape when the message naming it is sent. The dot's box is centred in the
 * chip's left cap, then {@link dotGap} to the mark, then {@link nameGap} to
 * the name. The chip's one border goes round all of it, in the lane's hue
 * while there is a lane.
 */
export const ATOM_CALLSIGN = {
  /** The live dot's box in the inline atom, in px, centred in the left cap. */
  dotBox: 8,
  /** Px between the dot's box and the mark. */
  dotGap: 5.5,
  /** Px between the mark, or a dot with no mark, and the name. */
  nameGap: 5,
  /** Px between the name and the border's inner edge at the right end. */
  padEnd: 10,
  /** The emblem's size, in px. */
  glyph: 14,
  /** The border's width while the session is on a lane, in px. */
  band: ATOM_LANE_BAND,
  /** Px between the emblem and the lane number. */
  innerGap: 2,
  /** The lane number's type size, in px, set bold. */
  numberSize: 13,
} as const;

/** Where the parts of a session atom's lead sit, in chip px. */
export interface CallsignMarkLayout {
  /** The dot's centre. */
  dotX: number;
  /** The emblem's left edge, or null when there is no emblem to draw. */
  emblemX: number | null;
  /** The lane number's left edge, or null with no lane. */
  numberX: number | null;
  /** The name's left edge. */
  nameX: number;
}

/**
 * Lay out a session atom's lead, the dot, the emblem and the lane number, in a
 * chip `height` tall, and say where the name after it starts. Pure;
 * `numberWidth` is the lane number's measured width (0 with no lane).
 *
 * Nothing here depends on the border's width: the dot is centred in the cap,
 * and everything else is measured from it, so a session that takes a lane
 * gains its number and moves nothing before it.
 */
export function callsignMarkLayout(
  height: number,
  mark: { emblem: boolean; lane: boolean },
  numberWidth: number,
): CallsignMarkLayout {
  const { dotBox, dotGap, nameGap, glyph, innerGap } = ATOM_CALLSIGN;
  const dotX = height / 2;
  const markX = dotX + dotBox / 2 + dotGap;
  const emblemX = mark.emblem ? markX : null;
  const numberX = mark.lane ? markX + (mark.emblem ? glyph + innerGap : 0) : null;
  const end =
    numberX !== null
      ? numberX + numberWidth
      : emblemX !== null
        ? emblemX + glyph
        : dotX + dotBox / 2;
  return { dotX, emblemX, numberX, nameX: end + nameGap };
}

/** The chart series token a lane's hue paints in. */
function laneHueToken(hue: number): string {
  return `--tug7-element-chart-fill-normal-series${hue}-rest`;
}

/**
 * A session chip's callsign, as the aggregate holds it at bake time: a
 * snapshot, for the same reason {@link sessionDotToken} is one. Null for a
 * session this run cannot place, which bakes the dot alone.
 */
function sessionChipCallsign(value: string): Callsign | null {
  const lineId = sessionTagStore.lineWearing(sessionAtomCallsign(value));
  const sessionId = lineId === null ? null : sessionLineStore.seatOf(lineId);
  if (sessionId === null) return null;
  const identity = resolveSessionIdentity(sessionId, {
    recordedProject: sessionAtomProject(value),
  });
  return callsignNow(sessionId, arcForSessionNow(sessionId), identity.emblem, identity.tint);
}

// ---- Chip geometry (shared between data-URI and inline-SVG renderers) ----

/**
 * Pure layout description for an atom chip. Produced by
 * {@link computeAtomChipGeometry}; consumed by both the editor's
 * data-URI baker ({@link bakeAtomChipDataUri}) and the React-side
 * inline-`<svg>` component (`TugAtomChip`). Carries everything a
 * renderer needs to paint the chip *except* the four theme colors —
 * those are baked as pixels by the data-URI path (an `<img
 * src="data:...">` can't reach the host cascade) and resolved as CSS
 * variables by the inline-`<svg>` path (so a theme switch re-paints
 * for free).
 */
export interface AtomChipGeometry {
  /** Raw `<path>`/`<rect>`/`<circle>` SVG markup for the icon shape. */
  iconPath: string;
  /** Label after `maxLabelWidth` truncation (with `…` suffix if applied). */
  displayLabel: string;
  /** Chip width in px. */
  width: number;
  /** Chip height in px. */
  height: number;
  /** Corner radius (`rx`) of the chip rect, in px — from {@link chipStyle}. */
  radius: number;
  /** Whether the chip draws its leading icon glyph. A slash command has no
   *  icon (its `/` is the marker); renderers skip the icon element and the
   *  geometry reserves no icon space. */
  hasIcon: boolean;
  /** `transform` attribute for the icon `<g>` (translate + scale). */
  iconTransform: string;
  /** Icon origin (px) — the numeric pieces of {@link iconTransform},
   *  for renderers that place the icon via Canvas transforms. */
  iconX: number;
  iconY: number;
  /** Scale factor from the icon's 24×24 viewBox to its rendered size. */
  iconScale: number;
  /** `x` for the label text. */
  textX: number;
  /** `y` for the label text (baseline). */
  textY: number;
  /** Effective font size in px. */
  fontSize: number;
  /** The font-family stack used for label measurement. Renderers MUST
   *  paint with the same stack or the measured bounds won't fit. */
  fontFamily: string;
  /** The mark's painted diameter, in px, from the register: a session's dot, or a commit's ring. */
  dotSize: number;
  /** Vertical-align offset (px) for `<img>`-based renderers — see
   *  {@link atomBaselineOffsetPx}. Inline-`<svg>` renderers ignore
   *  this and align via the shared `.atom-chip` CSS rule. */
  baselineOffset: number;
  /**
   * A session chip's callsign mark, between its dot and its name, or null for
   * every chip that draws none: every other type, and a session with no emblem
   * and no lane to show.
   */
  callsign: AtomChipCallsign | null;
}

/** The callsign mark a session chip draws, laid out. */
export interface AtomChipCallsign {
  readonly layout: CallsignMarkLayout;
  /** The emblem's picture, or null when there is none. */
  readonly node: EmblemNode | null;
  /** The lane number as drawn, or null with no lane. */
  readonly number: string | null;
  /** The token the chip's border paints in, or null with no lane. */
  readonly hueToken: string | null;
  /** The token the emblem paints in, its tint's; null for the chip's ink. */
  readonly tintToken: string | null;
}

/**
 * Compute the geometry for an atom chip. Pure on the inputs, the register
 * table, and the module-state family `atomMeasureFamily()` reads. Two calls in the same
 * font frame return value-equal geometry.
 *
 * The vertical — type size and box height — comes from the register and from
 * nowhere else, which is what makes this function and the CSS pill draw the
 * same box. The horizontal is measured from the label, as it always was.
 */
export function computeAtomChipGeometry(
  type: string,
  label: string,
  options?: {
    maxLabelWidth?: number;
    fontFamily?: string;
    /** A session chip's callsign, drawn after its dot ({@link ATOM_CALLSIGN}). */
    callsign?: Callsign | null;
  },
): AtomChipGeometry {
  const family = options?.fontFamily ?? atomMeasureFamily();
  const metrics = atomRegisterMetrics();
  const size = metrics.fontSize;
  const font = atomFontFor(family, size);
  const displayLabel = options?.maxLabelWidth != null
    ? truncateLabel(label, options.maxLabelWidth, font)
    : label;
  const textWidth = measureTextWidth(displayLabel, font);
  const icon_px = iconSizeFor(size);
  const height_px = metrics.height;
  // Padding / gap / corner radius come from the shared chip style — one place
  // (not duplicated in the two renderers). Every atom type shares this layout;
  // a slash command differs only in that it has no icon (its `/` is the
  // marker), so it reserves no icon span. A session takes only the radius: its
  // dot needs room to pulse, so its lead is laid out from the dot instead.
  const { paddingX, gap, radius } = isPillAtomType(type)
    ? PILL_CHIP_GEOMETRY
    : chipStyle().geometry;
  const hasIcon = chipHasIcon(type);
  const dotted = chipMark(type) === "dot";
  const callsign = options?.callsign ?? null;
  const marked =
    dotted && callsign !== null && (callsign.emblem !== null || callsign.lane !== null);
  const number = marked && callsign.lane !== null ? String(callsign.lane.n) : null;
  const layout = dotted
    ? callsignMarkLayout(
        height_px,
        { emblem: marked && callsign.emblem !== null, lane: number !== null },
        number === null ? 0 : measureTextWidth(number, `bold ${ATOM_CALLSIGN.numberSize}px ${family}`),
      )
    : null;
  const textX = layout !== null
    ? layout.nameX
    : paddingX + (hasIcon ? icon_px + gap : 0);
  // Whole pixels: an `<img>`'s width attribute is an integer, and a fraction
  // dropped there would squeeze the bitmap and move the well under the dot.
  const width = Math.ceil(
    textX +
      Math.ceil(textWidth) +
      (layout !== null
        ? ATOM_CALLSIGN.padEnd + (number !== null ? ATOM_CALLSIGN.band : metrics.borderWidth)
        : paddingX),
  );
  // The dot's centre is `iconX + size / 2` to every reader ({@link dotWellFor}),
  // so a dot centred in its cap sets `iconX` back from the middle.
  const iconX = layout !== null ? layout.dotX - size / 2 : paddingX;
  const iconY = (height_px - icon_px) / 2;
  const iconScale = icon_px / 24;
  return {
    iconPath: ATOM_ICON_PATHS[type] ?? ATOM_ICON_PATHS.file,
    displayLabel,
    width,
    height: height_px,
    radius,
    hasIcon,
    iconTransform: `translate(${iconX},${iconY}) scale(${iconScale})`,
    iconX,
    iconY,
    iconScale,
    textX,
    textY: height_px / 2 + size * 0.32,
    fontSize: size,
    fontFamily: family,
    dotSize: dotted ? metrics.sessionDotSize : metrics.dotSize,
    baselineOffset: atomBaselineOffsetPx(),
    callsign: marked && layout !== null
      ? {
          layout,
          node: callsign.emblem !== null ? emblemNode(callsign.emblem) : null,
          number,
          hueToken: callsign.lane !== null ? laneHueToken(callsign.lane.hue) : null,
          tintToken: callsign.tint !== null ? laneHueToken(callsign.tint) : null,
        }
      : null,
  };
}

// ---- Canvas painting helpers ----

/**
 * Raster scale for the PNG bake, in device pixels per CSS px. Uses the
 * screen's own density with 2× headroom so the chip stays crisp when
 * View › Zoom scales the deck root up — the baked bitmap is displayed at
 * CSS size via the `<img width/height>` attributes, so extra resolution
 * costs only a few KB per chip. The root's transform never moves
 * `devicePixelRatio`, so the bake does not track the factor; the 2×
 * headroom is what covers it, and it reaches exactly the 200 % ceiling.
 */
function bakeScale(): number {
  const dpr =
    typeof window !== "undefined" && window.devicePixelRatio
      ? window.devicePixelRatio
      : 1;
  return Math.min(6, Math.max(2, dpr * 2));
}

/** Trace a rounded-rect path (the Canvas analogue of `<rect rx>`). */
function traceRoundedRect(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  r: number,
): void {
  const rr = Math.max(0, Math.min(r, w / 2, h / 2));
  ctx.beginPath();
  ctx.moveTo(x + rr, y);
  ctx.arcTo(x + w, y, x + w, y + h, rr);
  ctx.arcTo(x + w, y + h, x, y + h, rr);
  ctx.arcTo(x, y + h, x, y, rr);
  ctx.arcTo(x, y, x + w, y, rr);
  ctx.closePath();
}

/**
 * Stroke the elements of an {@link ATOM_ICON_PATHS} markup string onto
 * a Canvas whose transform already maps the icon's 24×24 viewBox to
 * its rendered box. The icon set uses exactly three element kinds —
 * `<path d>`, `<rect x y width height rx ry>`, `<circle cx cy r>` — so
 * a targeted parse covers it; an unrecognized element would simply not
 * draw, which the gallery smoke would catch on the next icon addition.
 */
function strokeIconMarkup(ctx: CanvasRenderingContext2D, markup: string): void {
  const elementRe = /<(path|rect|circle)\b([^>]*?)\/>/g;
  for (const el of markup.matchAll(elementRe)) {
    const attrs: Record<string, string> = {};
    for (const a of el[2]!.matchAll(/([a-zA-Z-]+)="([^"]*)"/g)) {
      attrs[a[1]!] = a[2]!;
    }
    switch (el[1]) {
      case "path":
        ctx.stroke(new Path2D(attrs.d ?? ""));
        break;
      case "rect":
        traceRoundedRect(
          ctx,
          Number(attrs.x ?? 0),
          Number(attrs.y ?? 0),
          Number(attrs.width ?? 0),
          Number(attrs.height ?? 0),
          Number(attrs.rx ?? 0),
        );
        ctx.stroke();
        break;
      case "circle":
        ctx.beginPath();
        ctx.arc(
          Number(attrs.cx ?? 0),
          Number(attrs.cy ?? 0),
          Number(attrs.r ?? 0),
          0,
          Math.PI * 2,
        );
        ctx.stroke();
        break;
    }
  }
}

/**
 * Draw an emblem's picture on a Canvas whose transform already maps its 24px
 * grid to the box it fills. Strokes in the current stroke style; an element
 * the icon fills (`fill="currentColor"`, a dot) is filled in `ink` as well.
 * The hundred use four element kinds, which is what this reads.
 */
function paintEmblemNode(ctx: CanvasRenderingContext2D, node: EmblemNode, ink: string): void {
  const n = (v: string | number | undefined): number => Number(v ?? 0);
  for (const [tag, attrs] of node) {
    let path: Path2D | null = null;
    switch (tag) {
      case "path":
        path = new Path2D(String(attrs.d ?? ""));
        break;
      case "circle":
        path = new Path2D();
        path.arc(n(attrs.cx), n(attrs.cy), n(attrs.r), 0, Math.PI * 2);
        break;
      case "ellipse":
        path = new Path2D();
        path.ellipse(n(attrs.cx), n(attrs.cy), n(attrs.rx), n(attrs.ry), 0, 0, Math.PI * 2);
        break;
      case "rect": {
        path = new Path2D();
        const x = n(attrs.x), y = n(attrs.y), w = n(attrs.width), h = n(attrs.height);
        const r = Math.max(0, Math.min(n(attrs.rx ?? attrs.ry), w / 2, h / 2));
        path.roundRect(x, y, w, h, r);
        break;
      }
    }
    if (path === null) continue;
    if (attrs.fill !== undefined && attrs.fill !== "none") {
      ctx.fillStyle = ink;
      ctx.fill(path);
    }
    ctx.stroke(path);
  }
}

/**
 * Paint a session chip's callsign mark ({@link AtomChipCallsign}): the emblem
 * in its tint or else the chip's ink, and the bold lane number beside it on
 * the label's baseline. It draws no edge: the lane's hue is the chip's own
 * border, which {@link paintPillChip} strokes round the dot, the mark and the
 * name.
 */
function paintCallsignMark(ctx: CanvasRenderingContext2D, g: AtomChipGeometry, ink: string): void {
  const c = g.callsign;
  if (c === null) return;
  const { layout } = c;
  const { glyph, numberSize } = ATOM_CALLSIGN;
  if (c.node !== null && layout.emblemX !== null) {
    ctx.save();
    ctx.translate(layout.emblemX, (g.height - glyph) / 2);
    ctx.scale(glyph / 24, glyph / 24);
    const emblemInk = c.tintToken !== null ? getTokenValue(c.tintToken) : ink;
    ctx.strokeStyle = emblemInk;
    ctx.lineWidth = 2;
    ctx.lineCap = "round";
    ctx.lineJoin = "round";
    paintEmblemNode(ctx, c.node, emblemInk);
    ctx.restore();
  }
  if (c.number !== null && layout.numberX !== null) {
    ctx.font = `bold ${numberSize}px ${g.fontFamily}`;
    ctx.fillStyle = ink;
    ctx.fillText(c.number, layout.numberX, g.textY);
  }
}

/**
 * Paint the recess top shade: `border` color fading from
 * `shadeOpacity` at the top edge to transparent by `shadeStop` of the
 * height, clipped to the chip's rounded shape. Painted through an
 * offscreen alpha mask because Canvas gradient stops need their alpha
 * inline in the color string, and the resolved theme token can be any
 * CSS color format — `destination-in` applies a pure alpha ramp to the
 * already-filled shape without ever parsing the color.
 */
function paintRecessShade(
  ctx: CanvasRenderingContext2D,
  width: number,
  height: number,
  radius: number,
  borderColor: string,
  scale: number,
): void {
  const off = document.createElement("canvas");
  off.width = Math.max(1, Math.round(width * scale));
  off.height = Math.max(1, Math.round(height * scale));
  const octx = off.getContext("2d");
  if (octx === null) return;
  octx.scale(off.width / width, off.height / height);
  octx.fillStyle = borderColor;
  traceRoundedRect(octx, 0, 0, width, height, radius);
  octx.fill();
  octx.globalCompositeOperation = "destination-in";
  const ramp = octx.createLinearGradient(0, 0, 0, height);
  ramp.addColorStop(0, `rgba(0,0,0,${ATOM_RECESS.shadeOpacity})`);
  ramp.addColorStop(ATOM_RECESS.shadeStop, "rgba(0,0,0,0)");
  ramp.addColorStop(1, "rgba(0,0,0,0)");
  octx.fillStyle = ramp;
  octx.fillRect(0, 0, width, height);
  ctx.drawImage(off, 0, 0, width, height);
}

/**
 * A session chip's text, and how many of its leading characters are the
 * project prefix — the `tugtool:` the painter draws in quiet ink, as the
 * mounted pill's `.session-identity-project` run does. Zero for a custom name,
 * a foreign session's title, or a pair with no project half.
 */
interface SessionChipText {
  text: string;
  prefix: number;
}

/**
 * The text a session chip draws — the identity's display title ([D141]), not
 * the reference the atom stores.
 *
 * The atom's `label` and `value` are both `<project>:<callsign>` and both stay
 * that: the value is the wire marker and the clipboard sidecar, and the label
 * is what an unresolvable chip falls back to. What a *reader* sees is the same
 * thing the masthead and the Cards card show them — a session they have named reads
 * as that name here too, and the callsign returns only under a collision.
 *
 * A **snapshot**, and the only honest one available here, exactly as
 * {@link sessionDotToken} is: the chip is a Canvas bake inside an `<img>`,
 * which can neither subscribe nor cascade ([P14]). A `/rename` therefore
 * reaches an already-baked chip through the widget regeneration in
 * `atom-decoration.ts`, the same door a theme switch comes through.
 *
 * This is one of the sanctioned non-React callers of `resolveSessionIdentity`
 * — there is no render to subscribe from, which is the whole point of the
 * regeneration path above.
 *
 * A session this run's tag index has never heard of has one more place to
 * look before it gives up: the citation store's answer, which reaches the
 * whole machine. A session another instance recorded answers `elsewhere` and
 * carries the name that instance knows it by, and showing that name is the
 * point of having asked: a chip's text is a LABEL, and every other session
 * chip's label is its title, so a foreign one reading `<project>:<callsign>`
 * would be the only chip in the composer naming a session by its spelling.
 *
 * The transcript pill does the opposite with the same answer, and the two are
 * not in disagreement. A pill's run is composed by `sessionIdentityLine` and
 * spent by `sessionCitation`, so what stands in it has to be the callsign or
 * the citation it writes is unreadable; the title reaches the reader there
 * through the tooltip instead. Label where a label goes, spelling where a
 * spelling goes.
 *
 * Failing both, the stored label stands. An unresolvable reference showing
 * what it recorded is the honest rendering, and it is what the transcript's
 * live chip does with the same fact.
 *
 * **The bound arc rides the label**, because a session on an arc is never
 * named without it — the rule the identity runs follow everywhere ([D167]),
 * and the one this chip could not follow while its text came from
 * `sessionDisplayTitle` alone. There the sigil is a composed-in leaf
 * subscription; here there is nothing to subscribe with, so it is resolved at
 * bake time beside the title and reaches a bound-since chip through the same
 * widget regeneration a rename does.
 *
 * The atom's `value` is untouched by any of this. It stays
 * `<project>:<callsign>` — the wire marker and the resolution key — so a chip
 * showing an arc still resolves through the callsign the ledger answers on.
 */
function sessionChipLabel(
  label: string,
  value: string,
  session?: AtomSessionRef,
): SessionChipText {
  const lineId = sessionTagStore.lineWearing(sessionAtomCallsign(value));
  const sessionId = lineId === null ? null : sessionLineStore.seatOf(lineId);
  if (sessionId === null) {
    // Read only — the ask belongs to the widget that mounts the chip, under
    // this same key ({@link sessionVerdictAskKey}).
    const answer = sessionCitationStore.getAnswer(
      sessionVerdictAskKey({ value, ...(session !== undefined ? { session } : {}) }),
    );
    if (answer.status === "elsewhere") {
      // A named session leads with its project, as every title does.
      if (answer.title !== null) {
        const project =
          answer.projectDir.length > 0
            ? `${projectLeafName(answer.projectDir)}${SESSION_PAIR_SEPARATOR}`
            : "";
        return { text: `${project}${answer.title}`, prefix: project.length };
      }
      if (answer.callsign !== null) return { text: answer.callsign, prefix: 0 };
    }
    // The stored reference, its project half quiet just as a resolved pair's
    // is: whatever separator it was written with stays in the prefix.
    const { project, callsign } = splitSessionPair(label);
    return {
      text: label,
      prefix: project === null ? 0 : label.length - callsign.length,
    };
  }
  const parts = sessionTitleParts(
    resolveSessionIdentity(sessionId, {
      recordedProject: sessionAtomProject(value),
    }),
  );
  const prefix = parts.project ?? "";
  return {
    text: withArcSigil(
      `${prefix}${parts.name}`,
      arcForSessionNow(sessionId)?.name ?? null,
    ),
    prefix: prefix.length,
  };
}

/**
 * The color a session atom's dot paints, for the session its value names.
 *
 * A **snapshot**, and the only honest one available here: the chip is a Canvas
 * bake inside an `<img>`, which can neither subscribe nor cascade ([P14]). The
 * callsign is resolved through the tag index this run has built — a session
 * nothing has mentioned yet is unknown, which reads `idle` exactly as an
 * unreachable one does ([P02]: doubt is quiet, never red).
 *
 * `null` means the phase paints in the chip's own ink (the `inherit` role) —
 * the quiet mark for a session with no turn in flight.
 */
function sessionDotToken(value: string): string | null {
  const lineId = sessionTagStore.lineWearing(sessionAtomCallsign(value));
  const sessionId = lineId === null ? null : sessionLineStore.seatOf(lineId);
  if (sessionId === null) return null;
  const { tone: role } = sessionSessionPhaseVisual(sessionPhaseNow(sessionId));
  return progressRoleFillToken(role ?? "inherit");
}

/**
 * Paint a PILL atom: a transparent pill in text ink, hairline-bounded, led by
 * its mark. No ground, no Key wash, no recess — the family's treatment says
 * "inline reference", and this chip's shape says it instead (Spec S05).
 *
 * Two types reach here and they differ in one stroke, which is why this is one
 * painter rather than two. A **session** leads with a filled dot in its phase
 * colour: the mark says what the session is *doing*, and colour is the only
 * channel that can. A **commit** leads with a ring in the chip's own ink: a
 * commit cannot change after it exists, so there is no state to report and no
 * colour to report it in. Both diameters are the register's, so neither can
 * drift from the live pill's, which reads the same table as CSS. The dot is
 * the smaller of the two, because it pulses and needs the room.
 *
 * The pill has one border. It is the lane's hue at the lane's width while a
 * session runs an arc on a cycle, under the selection too, and the hairline
 * in the chip's ink otherwise.
 *
 * `missing` is the third face and it is drawn rather than tokened: a dashed
 * hairline and muted ink, mirroring the `data-missing` rule in
 * `session-identity.css`. The dot goes to the chip's own ink too — a
 * phase colour on a reference nothing can find would be this client reporting
 * on a session it does not have.
 *
 * `omitDot` is the one face that paints no mark at all, and only for the dot:
 * the session chip in the editor leaves its dot to the overlay layer, which
 * places the real `TugSessionPhaseDot` over the gap so the mark breathes and
 * follows the session instead of being a snapshot of one moment. The commit's
 * ring is never omitted — a commit has no state to report, so there is nothing
 * live to put there ([B01], [B04]).
 */
function paintPillChip(
  ctx: CanvasRenderingContext2D,
  g: AtomChipGeometry,
  type: string,
  value: string,
  variant: ChipVariant,
  missing: boolean,
  omitDot: boolean,
  prefix: number,
): void {
  // Under the editor's selection the chip takes the family's selected text
  // token — the one the theme authors to stay legible over the blue wash. A
  // transparent pill has no ground to swap, so the ink is the whole swap.
  //
  // A missing chip under the selection keeps the selected ink and dashes
  // anyway: legibility over the wash is the selected token's whole job, and
  // the dash is what carries the fact across the swap.
  const ink = getTokenValue(
    variant === "selected"
      ? chipStyle("selected").tokens.text
      : missing
        ? PILL_CHIP_MISSING_INK_TOKEN
        : PILL_CHIP_INK_TOKEN,
  );
  const mark = chipMark(type);
  // Only a session has a phase to ask about; a commit's ring is the ink.
  const dotToken = mark === "dot" && !missing ? sessionDotToken(value) : null;

  const hueToken = g.callsign?.hueToken ?? null;
  const edge = hueToken !== null ? ATOM_CALLSIGN.band : 1;
  ctx.globalAlpha = hueToken !== null ? 1 : PILL_CHIP_BORDER_ALPHA;
  ctx.strokeStyle = hueToken !== null ? getTokenValue(hueToken) : ink;
  ctx.lineWidth = edge;
  if (missing) ctx.setLineDash([...PILL_CHIP_MISSING_DASH]);
  traceRoundedRect(
    ctx,
    edge / 2,
    edge / 2,
    g.width - edge,
    g.height - edge,
    Math.max(0, g.radius - edge / 2),
  );
  ctx.stroke();
  if (missing) ctx.setLineDash([]);
  ctx.globalAlpha = 1;

  if (g.hasIcon) {
    // The mark's painted diameter is the register's, so this circle and the
    // live pill's are the same mark rather than two sizes of one.
    const box = g.fontSize;
    const cx = g.iconX + box / 2;
    const cy = g.height / 2;
    if (mark === "ring") {
      // A ring, not a disc, and stroked INSIDE its diameter: the live node is
      // a `box-sizing: border-box` element whose 1.5px border eats into the
      // register's dot size rather than growing past it, so the stroke is
      // centred half a width in and the two marks occupy the same circle.
      const w = 1.5;
      ctx.beginPath();
      ctx.arc(cx, cy, Math.max(0, (g.dotSize - w) / 2), 0, Math.PI * 2);
      ctx.strokeStyle = ink;
      ctx.lineWidth = w;
      ctx.stroke();
    } else if (mark === "icon") {
      // An arc's, a sketch's or a cycle's glyph, stroked in the pill's own ink: the pill
      // has no wash for a separate icon token to read against.
      ctx.save();
      ctx.translate(g.iconX, g.iconY);
      ctx.scale(g.iconScale, g.iconScale);
      ctx.strokeStyle = ink;
      ctx.lineWidth = 2;
      ctx.lineCap = "round";
      ctx.lineJoin = "round";
      strokeIconMarkup(ctx, g.iconPath);
      ctx.restore();
    } else if (!omitDot) {
      ctx.beginPath();
      ctx.arc(cx, cy, g.dotSize / 2, 0, Math.PI * 2);
      ctx.fillStyle = dotToken === null ? ink : getTokenValue(dotToken);
      ctx.fill();
    }
  }
  // A session's callsign, after its dot. A missing chip was laid out with
  // none, so this paints nothing for it.
  paintCallsignMark(ctx, g, ink);

  ctx.font = `${g.fontSize}px ${g.fontFamily}`;
  ctx.fillStyle = ink;
  // A session's project prefix in quiet ink, then the rest in the pill's own,
  // as the mounted pill's two runs are drawn. Only the default face splits: a
  // missing chip is muted whole, and the selected ink is one token over the
  // wash. A label the width cap cut short keeps whatever of the prefix is left.
  const quiet = variant === "default" && !missing
    ? Math.min(prefix, g.displayLabel.length)
    : 0;
  if (quiet > 0) {
    const head = g.displayLabel.slice(0, quiet);
    ctx.fillStyle = getTokenValue(PILL_CHIP_PREFIX_INK_TOKEN);
    ctx.fillText(head, g.textX, g.textY);
    ctx.fillStyle = ink;
    ctx.fillText(
      g.displayLabel.slice(quiet),
      g.textX + ctx.measureText(head).width,
      g.textY,
    );
  } else {
    ctx.fillText(g.displayLabel, g.textX, g.textY);
  }
}

/**
 * Where a dot-marked chip's mark sits inside its own box, or `null` for a chip
 * whose mark is not a dot.
 *
 * This is the geometry the overlay layer needs and the only copy of it: the
 * layer positions from a measured client rect plus this constant rather than
 * re-deriving the chip's layout, so the two cannot drift ([B05]). It is the
 * same `iconX + fontSize / 2`, `height / 2` the painter above uses, lifted out
 * so the bake can report it whether or not it painted there.
 *
 * A commit pill answers `null` even though it has a mark: its ring is ink, not
 * phase, and nothing about it changes after the commit exists. So does a chip
 * with no mark at all, and every non-pill type, whose mark is a glyph.
 */
export function dotWellFor(type: string, g: AtomChipGeometry): DotWell | null {
  if (!g.hasIcon) return null;
  if (!isPillAtomType(type) || chipMark(type) !== "dot") return null;
  return { x: g.iconX + g.fontSize / 2, y: g.height / 2 };
}

// ---- Public API ----

/**
 * Result of {@link bakeAtomChipDataUri}: a self-describing chip bitmap
 * the caller can apply to an `<img>` (the editor's CM6 widget) or
 * a React-rendered `<img>` (the transcript walker), without either
 * surface re-implementing the paint / theme-token / baseline math.
 *
 * Pure data — no DOM references. Both numeric fields are in px.
 */
export interface AtomChipBake {
  /** `data:image/png;base64,…` URI ready for `<img src=...>`. */
  dataUri: string;
  /** Chip width in CSS px — set on `<img width=...>` for layout stability. */
  width: number;
  /** Chip height in CSS px — set on `<img height=...>`. */
  height: number;
  /**
   * Vertical-align offset in px (typically negative). Apply as
   * `verticalAlign: \`${baselineOffset}px\`` so the chip's internal
   * text baseline lines up with the surrounding line's baseline.
   */
  baselineOffset: number;
  /**
   * The text the bake actually PAINTED — after the type's own display rule
   * (a session chip resolves its own; a slash command wears its `/`) and
   * after any truncation to `maxLabelWidth`.
   *
   * The chip is pixels, so this is the only reading of it a caller has: it is
   * what `createAtomImgElement` gives the `<img>` as its `alt`, which is the
   * chip's whole accessible name, and what a test asserts on rather than
   * inferring the text from the bitmap's width.
   */
  displayLabel: string;
  /**
   * Where the chip's phase dot sits in its own box, for a chip that has one.
   *
   * Reported whether or not the dot was painted: `omitDot` decides the pixels,
   * this reports the geometry, and the caller that asked for the overlay wants
   * both. Absent for every chip whose mark is not a dot ({@link dotWellFor}).
   */
  dotWell?: DotWell;
}

/**
 * Paint an atom chip with Canvas 2D and bake it to a PNG data URI.
 * Used by the editor's `createAtomImgElement` (imperative `<img>` for
 * CM6 widgets) — colors are baked as pixels because the `<img>` can't
 * reach the host CSS cascade. React-side surfaces use `TugAtomChip`
 * (inline `<svg>`) instead, which re-paints for free on theme switch
 * via CSS-variable cascading.
 *
 * The bake is synchronous and final: the label is drawn with the
 * parent document's fonts (already loaded — the same faces the Canvas
 * measurement used), so the `<img>`'s first raster shows the finished
 * chip. No font resolution happens inside the image.
 *
 * Reads theme tokens via `getTokenValue` at call time. The CM6
 * widget's regeneration counter ({@link AtomWidget} in
 * `atom-decoration.ts`) busts the reconciliation cache so the editor
 * refreshes after a theme switch.
 */
export function bakeAtomChipDataUri(
  type: string,
  label: string,
  value: string,
  options?: {
    maxLabelWidth?: number;
    /**
     * Override the font family used for label painting AND label
     * measurement (the two must match or the chip's bounds won't fit
     * the rendered text). When omitted, the chip uses the
     * module-state family last set via {@link setAtomFont}
     * — which the editor settings store calls when the user's font
     * preference changes.
     */
    fontFamily?: string;
    /**
     * Which appearance to bake. `"selected"` resolves the
     * `-selected-rest` chip tokens so a chip covered by the editor
     * selection reads forward of the blue selection wash. Defaults to
     * `"default"`. Geometry is variant-independent, so the selected and
     * default bakes are pixel-identical in size.
     */
    variant?: ChipVariant;
    /**
     * Bake the missing face — dashed hairline, muted ink, no phase colour on
     * the dot — **on top of** whatever {@link variant} resolves.
     *
     * Separate from `variant: "missing"` because the two facts are
     * independent: a chip covered by the editor's selection is still a chip
     * naming a session nothing can find, and a selection that swallowed the
     * dash would be the one moment the reference looked reachable. The
     * widget's resting bake passes `variant: "missing"`; the selection
     * re-bake passes `{ variant: "selected", missing: true }`.
     */
    missing?: boolean;
    /**
     * Leave the phase dot unpainted, for a session chip whose dot is placed
     * live by the overlay layer.
     *
     * Only the dot: the pill, its hairline and its label are painted as ever,
     * and a commit's ring is untouched. The pill's surface is already
     * transparent, so what is left behind is an ABSENCE of paint rather than a
     * punched hole — nothing to composite through and no halo where the baked
     * chip meets the live mark ([B04]).
     */
    omitDot?: boolean;
    /**
     * For a session atom: the session the chip names. Read for one thing
     * only — the verdict key the label's `elsewhere` fallback looks under,
     * which is the uuid whenever the atom carries one.
     */
    session?: AtomSessionRef;
  },
): AtomChipBake {
  // A slash command displays its leading slash (`/tugplug:commit`); every
  // other type shows its stored label. Both renderers route through
  // `chipDisplayLabel` so the text is identical across editor and transcript.
  //
  // The session atom is the exception, and only here: the transcript renders
  // one as the live `SessionCitation` rather than as a chip, so this bake
  // is the only session chip there is and it resolves its own text. The
  // substitution happens BEFORE the geometry, because the string it returns is
  // what the chip has to be wide enough to hold.
  const sessionText = isSessionAtomType(type)
    ? sessionChipLabel(label, value, options?.session)
    : null;
  const displayLabel = sessionText !== null
    ? sessionText.text
    : chipDisplayLabel(type, label, value);
  // A session chip leads with its callsign, as the mounted pill does; a chip
  // naming a session nothing can find has no line to read one from.
  const chipMissing = options?.variant === "missing" || options?.missing === true;
  const callsign = isSessionAtomType(type) && !chipMissing ? sessionChipCallsign(value) : null;
  const g = computeAtomChipGeometry(type, displayLabel, {
    ...(options?.maxLabelWidth !== undefined ? { maxLabelWidth: options.maxLabelWidth } : {}),
    ...(options?.fontFamily !== undefined ? { fontFamily: options.fontFamily } : {}),
    callsign,
  });
  const scale = bakeScale();
  const canvas = document.createElement("canvas");
  canvas.width = Math.max(1, Math.round(g.width * scale));
  canvas.height = Math.max(1, Math.round(g.height * scale));
  const ctx = canvas.getContext("2d");
  if (ctx === null) {
    // No 2D context (should not happen in WebKit) — a blank chip of the
    // right size beats a thrown widget render.
    return {
      dataUri: canvas.toDataURL("image/png"),
      width: g.width,
      height: g.height,
      baselineOffset: g.baselineOffset,
      displayLabel: g.displayLabel,
    };
  }
  ctx.scale(canvas.width / g.width, canvas.height / g.height);

  // The pills are the types outside the shared family: their own paint, their
  // own tokens, and a mark where the others carry a glyph.
  if (isPillAtomType(type)) {
    const variant = options?.variant ?? "default";
    paintPillChip(
      ctx,
      g,
      type,
      value,
      variant,
      variant === "missing" || options?.missing === true,
      options?.omitDot === true,
      sessionText?.prefix ?? 0,
    );
    const dotWell = dotWellFor(type, g);
    return {
      dataUri: canvas.toDataURL("image/png"),
      width: g.width,
      height: g.height,
      baselineOffset: g.baselineOffset,
      displayLabel: g.displayLabel,
      ...(dotWell !== null ? { dotWell } : {}),
    };
  }

  // Colors come from the shared chip style, resolved to concrete values
  // at bake time.
  const tokens = chipStyle(options?.variant).tokens;
  const surfaceColor = getTokenValue(tokens.surface);
  const keyColor = getTokenValue(tokens.key);
  const borderColor = getTokenValue(tokens.border);
  const iconInk = getTokenValue(tokens.icon);
  const textColor = getTokenValue(tokens.text);

  // Base surface (opaque), then the Key wash overlay — together a 9%
  // wash, no hard stroke.
  ctx.fillStyle = surfaceColor;
  traceRoundedRect(ctx, 0, 0, g.width, g.height, g.radius);
  ctx.fill();
  ctx.globalAlpha = ATOM_KEY_WASH;
  ctx.fillStyle = keyColor;
  traceRoundedRect(ctx, 0, 0, g.width, g.height, g.radius);
  ctx.fill();
  ctx.globalAlpha = 1;

  // Recess: top inner shade, then a faint inset hairline.
  paintRecessShade(ctx, g.width, g.height, g.radius, borderColor, scale);
  ctx.globalAlpha = ATOM_RECESS.hairlineOpacity;
  ctx.strokeStyle = borderColor;
  ctx.lineWidth = 1;
  traceRoundedRect(
    ctx,
    0.5,
    0.5,
    g.width - 1,
    g.height - 1,
    Math.max(0, g.radius - 0.5),
  );
  ctx.stroke();
  ctx.globalAlpha = 1;

  if (g.hasIcon) {
    ctx.save();
    ctx.translate(g.iconX, g.iconY);
    ctx.scale(g.iconScale, g.iconScale);
    ctx.strokeStyle = iconInk;
    ctx.lineWidth = 2;
    ctx.lineCap = "round";
    ctx.lineJoin = "round";
    strokeIconMarkup(ctx, g.iconPath);
    ctx.restore();
  }

  ctx.font = `${g.fontSize}px ${g.fontFamily}`;
  ctx.fillStyle = textColor;
  ctx.fillText(g.displayLabel, g.textX, g.textY);

  return {
    dataUri: canvas.toDataURL("image/png"),
    width: g.width,
    height: g.height,
    baselineOffset: g.baselineOffset,
    displayLabel: g.displayLabel,
  };
}

/** Create an atom <img> element with a baked PNG data URI. */
export function createAtomImgElement(
  type: string,
  label: string,
  value: string,
  options?: AtomImgOptions,
): HTMLImageElement {
  // The resting face the chip is baked in, and the one `data-chip-variant`
  // records. `syncSelectedAtoms` reads that attribute back to re-bake a
  // selected chip without losing the fact it was baked with — the attribute
  // is the only memory of it, because the bitmap cannot be asked.
  const variant: ChipVariant = options?.variant ?? "default";
  const { dataUri, width, height, baselineOffset, displayLabel, dotWell } =
    bakeAtomChipDataUri(
      type,
      label,
      value,
      {
        ...(options?.maxLabelWidth !== undefined
          ? { maxLabelWidth: options.maxLabelWidth }
          : {}),
        ...(options?.session !== undefined ? { session: options.session } : {}),
        ...(options?.dotOverlay === true ? { omitDot: true } : {}),
        variant,
      },
    );

  const img = document.createElement("img");
  img.src = dataUri;
  img.width = width;
  img.height = height;
  img.style.verticalAlign = `${baselineOffset}px`;
  img.style.margin = "0 2px";
  // The same four attributes the three React renderers spread, from the one
  // function that authors them — set rather than spread, because this chip is
  // built as DOM. The id below is folded in here too, so the `<img>` and the
  // components cannot drift in spelling.
  applyAtomIdentityAttrs(img, {
    type,
    label,
    value,
    ...(options?.id !== undefined ? { id: options.id } : {}),
    ...(options?.session !== undefined ? { session: options.session } : {}),
    ...(options?.arc !== undefined ? { arc: options.arc } : {}),
    ...(options?.sketch !== undefined ? { sketch: options.sketch } : {}),
    ...(options?.cycle !== undefined ? { cycle: options.cycle } : {}),
    ...(options?.commit !== undefined ? { commit: options.commit } : {}),
  });
  img.title = value;
  // [L06] — the face is DOM, not state. Written always, including the
  // `"default"` that a selector could have inferred from its absence, because
  // a reader (the selection re-bake, an app-test) asking one attribute for
  // the answer beats one asking whether an attribute is there.
  img.dataset.chipVariant = variant;
  // The chip's accessible name, and the only reading of its text there is:
  // everything else about it is pixels. It is the PAINTED label, not the
  // stored one — a renamed session, or one on an arc, reads here as what the
  // reader sees rather than as what the atom recorded.
  img.alt = displayLabel;

  // The overlay's half of the contract. Written only where the caller asked
  // for it AND the chip actually has a dot, so the attribute's presence is the
  // whole test the layer applies — it never finds a chip and then has to work
  // out whether the pixels under it are empty.
  if (options?.dotOverlay === true && dotWell !== undefined) {
    applyDotWellAttrs(img, dotWell);
  }

  // `data-atom-id` was written above with the rest of the identity. The
  // pending-sync ViewPlugin queries `[data-atom-id]` to toggle `data-pending`
  // once bytes arrive (skeleton → ready transition), and reads the same
  // attribute either way.
  if (options?.pending === true) {
    img.dataset.pending = "true";
  }

  return img;
}

/**
 * Create atom img as HTML string (for execCommand insertHTML).
 *
 * `options` is the same record {@link createAtomImgElement} takes and is
 * passed straight through, so this form is not the one chip that silently
 * drops a session atom's identity.
 */
export function atomImgHTML(
  type: string,
  label: string,
  value?: string,
  options?: AtomImgOptions,
): string {
  const el = createAtomImgElement(type, label, value ?? label, options);
  const wrapper = document.createElement("div");
  wrapper.appendChild(el);
  return wrapper.innerHTML;
}

// ---- Label formatting ----

/**
 * Format an atom value for display as a label.
 *
 * - "filename": last path component (e.g., "main.ts")
 * - "relative": project-relative path (e.g., "src/main.ts")
 * - "absolute": full path as-is
 *
 * For non-path values (URLs, commands), returns the value unchanged.
 */
export function formatAtomLabel(value: string, mode: AtomLabelMode): string {
  if (mode === "absolute") return value;

  // URLs — return as-is for filename mode, or strip protocol for relative
  if (value.startsWith("http://") || value.startsWith("https://")) {
    if (mode === "filename") {
      const url = value.split("?")[0].split("#")[0];
      const lastSlash = url.lastIndexOf("/");
      const filename = lastSlash >= 0 ? url.slice(lastSlash + 1) : url;
      return filename || value;
    }
    return value;
  }

  // Commands — return as-is
  if (value.startsWith("/")) {
    if (mode === "filename") {
      const lastSlash = value.lastIndexOf("/");
      return lastSlash >= 0 && lastSlash < value.length - 1
        ? value.slice(lastSlash + 1)
        : value;
    }
  }

  // File paths
  if (mode === "filename") {
    const lastSlash = value.lastIndexOf("/");
    return lastSlash >= 0 ? value.slice(lastSlash + 1) : value;
  }

  // "relative" — strip leading slash if present
  return value.startsWith("/") ? value.slice(1) : value;
}

