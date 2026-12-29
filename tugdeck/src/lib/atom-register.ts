/**
 * atom-register.ts — how big an atom is, decided once, for every renderer.
 *
 * An atom is drawn four ways: the live CSS pill (`session-identity.css`'s
 * chip tier), the inline `<svg>` chip ({@link TugAtomChip}), the Canvas → PNG
 * bake the editor's CM6 widget mounts, and the read-only ref that draws no box
 * at all. The first three each used to derive their own box from whatever host
 * they landed in — a CSS line-height for the pill, `size × line-height` for the
 * two baked paths — so one session atom stood 18px tall in the composer, 20px
 * in the transcript it was sent to, 21px cited in an Overview post, and 25px in
 * the Changes shade. Four boxes, one mark, and nothing that could notice.
 *
 * **There are two registers, and neither is a parameter of an atom.** A size
 * is a value a call site invents and no reviewer can check, which is why this
 * table replaced a `sm` / `2xs` size prop. A second row was tried once before
 * and retired on 2026-09-04: `reading`, at 24px, was chosen by a per-call-site
 * `register` prop, so the ARC placard drew a session 24px beside a transcript
 * citation of the same session at 22px, and nothing measured two surfaces
 * against each other. The table held one row from then until the session's dot
 * was given room to pulse, which reversed that narrowly: an atom that stands
 * ALONE, as the whole value of a labeled row, has no neighbor to disagree with
 * and takes the taller row. What the retired row lacked is what this one
 * keeps: the host surface publishes the register, and an atom takes no size.
 * Everywhere an atom sits beside text, an arc or a commit it is `inline`, and
 * `at0513-atom-surfaces-one-height` measures five surfaces against that number.
 *
 * **Every renderer reads this table, in the units each of them speaks.** The
 * chip reads `var(--tugx-atom-*, fallback)` with this table's numbers as the
 * stylesheet's fallbacks, and never publishes its own; a host publishes
 * {@link atomRegisterVars} only to floor a line box or to match a bake, which
 * is what lets a CSS pill be sized by the same numbers a Canvas bake measures
 * with. The pixel paths take {@link atomRegisterMetrics} directly. There is no
 * third place a number can be authored, which is the property that was missing.
 *
 * The surface constants a chip's *shape* is made of — corner radius, inline
 * padding, icon gap, the session pill's own variants of those — stay in
 * `command-atom.ts` beside the color tokens they ship with. This module owns
 * the vertical: how tall the box is and how big the type inside it is.
 *
 * Laws: [L06] appearance travels as CSS custom properties and pixel geometry,
 *       never React state; [L20] the chip carries the fallbacks and a host
 *       publishes the vars only at a point of use that needs them, so a
 *       surface that publishes nothing still renders a whole atom at the inline
 *       register.
 *
 * @module lib/atom-register
 */

/** Which row of the table a surface draws its atoms at. */
export type AtomRegisterName =
  /** On a line with text, an arc or a commit. What a host gets by saying nothing. */
  | "inline"
  /** The value of a labeled row holding nothing but session atoms. */
  | "alone";

/** The vertical metrics the register decides. */
export interface AtomRegisterMetrics {
  /** Label type size, in px. */
  fontSize: number;
  /** The atom's whole box height, borders included, in px. */
  height: number;
  /**
   * The diameter of an atom's STATIC mark, in px: a commit's ring and the
   * completion menu's marks. They do not pulse, so they need no room to do it
   * in, and they stay at one size whatever the session's dot does.
   */
  dotSize: number;
  /**
   * The resting painted diameter of the session atom's phase dot, in px.
   *
   * Painted, not boxed: the live dot is a ring glyph that paints at half its
   * declared box and lets the ring overhang, while the bake paints a plain
   * circle. Publishing the painted size is what lets the two agree.
   *
   * **It is sized with {@link sessionDotReach}, for the pulse.** A line of text
   * fixes how tall an inline atom may be, so there the dot gives up pixels and
   * the ring gets them; an atom standing alone is taller instead.
   *
   * **And it is a WHOLE, EVEN number of pixels.** A mark this small is its raster: the
   * dot and the ring are two boxes centred on one point, and the browser snaps
   * each of them onto the device grid on its own. Their centres only survive
   * that if the offset between the boxes — half the difference of their
   * diameters — is a whole number of device pixels, which needs both diameters
   * whole and of the same parity. At 4.5 it was neither: the dot's box began on
   * a half device pixel, so a pill landing on a fractional layout position
   * (an ordinary Overview row does) painted the dot half a pixel off the ring
   * it sits in, and shed a pixel of its own width doing it. Measured, not
   * reasoned: at 4.5 the dot's ink centre moved ±0.5 device px as the host's
   * sub-pixel offset changed while the ring's never moved at all.
   */
  sessionDotSize: number;
  /**
   * How far the session dot's ring travels, as a multiple of its glyph box.
   *
   * It is a splash, not a cap: `inline` is above the reach the dot would take
   * by itself, because a 4px dot needs a longer throw to read as pulsing. At
   * its widest the ring ends no further out than the outer edge of the border
   * round it. That replaces a rule that kept 2px of air inside the border,
   * which held the ring so close to the dot that the pulse barely showed.
   */
  sessionDotReach: number;
  /** The pill's border, in px. Part of {@link height}. */
  borderWidth: number;
}

/**
 * The table.
 *
 * The numbers are the settled ones, not derived at runtime: an atom's box is a
 * design decision about how much air sits around 13px of type, and a formula
 * over some host's line-height is exactly the indirection that let four
 * surfaces disagree. 13px is the app's `sm` type size — the size the Changes
 * shade, the Overview and every list hint already drew their atoms at, and one
 * step under the transcript's 14px prose, which is what makes a chip read as an
 * object in the sentence rather than as a word of it.
 *
 * 22px around 13px type leaves ~3.5px of air above and below the label inside
 * the border — the proportion the Overview's citation already had and that the
 * transcript's did not.
 *
 * The session dot's two numbers are one choice per row. `inline` is a 4px dot
 * in an 8px box, thrown to 18px inside a 22px border; `alone` is a 6px dot in
 * a 12px box, thrown to 21px inside 26px. The user chose both by eye, against
 * a tuning mockup, for how the pulse reads. `atom-register.test` holds what
 * each comes to.
 */
export const ATOM_REGISTERS: Readonly<Record<AtomRegisterName, AtomRegisterMetrics>> = {
  inline: {
    fontSize: 13,
    height: 22,
    dotSize: 6,
    sessionDotSize: 4,
    sessionDotReach: 2.25,
    borderWidth: 1,
  },
  alone: {
    fontSize: 13,
    height: 26,
    dotSize: 6,
    sessionDotSize: 6,
    sessionDotReach: 1.75,
    borderWidth: 1,
  },
};

/**
 * The width of a lane's border round a session atom, in px: the live pill's
 * `--session-identity-edge` on a lane, which `ATOM_CALLSIGN.band` bakes.
 */
export const ATOM_LANE_BAND = 1.5;

/**
 * The metrics of one row. A renderer names no row, and so draws `inline`; only
 * a host surface whose atoms stand alone names the other.
 */
export function atomRegisterMetrics(
  register: AtomRegisterName = "inline",
): AtomRegisterMetrics {
  return ATOM_REGISTERS[register];
}

/**
 * Px a host must floor its line box to so an atom in it never moves the
 * leading of the lines around it.
 *
 * Two floors, because the two prose surfaces clip differently. A transcript
 * body clips at its box, and a baseline-aligned atom's box reaches above the
 * prose cap line — on a message's first line there is no line above to overflow
 * into, so the room for that overhang has to be inside the line
 * ({@link ATOM_LINE_BOX_CUSHION}). An editor line does not clip; what it needs
 * is only that two atoms on adjacent wrapped rows of one long line keep air
 * between them, which is a single pixel.
 */
export function atomLineBoxFloorPx(register?: AtomRegisterName): number {
  return atomRegisterMetrics(register).height + ATOM_LINE_BOX_CUSHION;
}

/** The editor's floor — see {@link atomLineBoxFloorPx}. */
export function atomEditorLineBoxFloorPx(): number {
  return atomRegisterMetrics().height + ATOM_ROW_SLACK;
}

/**
 * Px of `vertical-align` that lands a BAKED atom's internal text baseline on
 * the baseline of the prose around it — negative, because the box hangs below.
 *
 * The bake draws its label with the baseline at `height/2 + fontSize × 0.32`
 * from the top of the box (it writes that `textY` literally), so the box's
 * bottom has to sit `height/2 − fontSize × 0.32` BELOW the host's baseline for
 * the two baselines to coincide.
 *
 * Only the baked renderers take it, and the asymmetry is the point rather than
 * an omission: a bitmap and an `<svg>` have no baseline to offer a line of
 * text, so one is computed for them from where they are about to paint the
 * ink. The live CSS pill has the ink itself — it exposes its label's own
 * baseline (`session-identity.css`'s strut) and needs no correction on top
 * of it. What both renderings owe is the same OUTCOME, the label sitting on
 * the host's line; `at0512` measures the live pill's against its neighbor in a
 * sentence rather than trusting either.
 *
 * It lives here rather than in the bake because it is the last of the atom's
 * vertical numbers, and the register is where those are decided.
 */
export function atomBaselineOffsetPx(): number {
  const m = atomRegisterMetrics();
  return Math.round(m.fontSize * 0.32 - m.height / 2);
}

/** The room a baseline-aligned atom's overhang needs above the cap line. */
const ATOM_LINE_BOX_CUSHION = 4;

/** Air between atoms on adjacent wrapped rows of one editor line. */
const ATOM_ROW_SLACK = 1;

/**
 * The register as custom properties, for a host to publish on the element its
 * atoms live inside.
 *
 * The CSS pill reads these; so does the transcript's line-height floor. Every
 * use site pairs them with a fallback ([L20]), so an atom mounted on a surface
 * that publishes nothing is still a whole atom.
 *
 * The session dot's reach has a name the pulsing dot does not read. A whole
 * host publishes these, and under the dot's own name the reach would inherit
 * onto every other pulsing dot on the surface. The pill hands it to its one
 * dot, and the composer's dot host takes the same number from the table.
 */
export function atomRegisterVars(register?: AtomRegisterName): Record<string, string> {
  const m = atomRegisterMetrics(register);
  return {
    "--tugx-atom-font-size": `${m.fontSize}px`,
    "--tugx-atom-height": `${m.height}px`,
    "--tugx-atom-dot-size": `${m.dotSize}px`,
    "--tugx-atom-session-dot-size": `${m.sessionDotSize}px`,
    "--tugx-atom-session-dot-reach": `${m.sessionDotReach}`,
    "--tugx-atom-border-width": `${m.borderWidth}px`,
    "--tugx-atom-line-box-floor": `${atomLineBoxFloorPx(register)}px`,
  };
}

