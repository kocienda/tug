/**
 * Pure-logic tests for the atom register.
 *
 * The register decides how big an atom is on every surface, for three renderers
 * that cannot see each other. Two things have to hold in every row and neither
 * is a type: the label has room to sit, and the ring the phase mark sheds,
 * which travels well past its own glyph box, ends no further out than the
 * border drawn round it.
 */

import { describe, expect, test } from "bun:test";

import {
  ATOM_LANE_BAND,
  ATOM_REGISTERS,
  atomBaselineOffsetPx,
  atomEditorLineBoxFloorPx,
  atomRegisterMetrics,
  atomRegisterVars,
  type AtomRegisterName,
} from "../atom-register";
import {
  markBoxForDot,
  markRingEnvelope,
} from "@/components/tugways/internal/tug-progress-pulsing-dot";
import { editorLineHeightFor } from "../tug-atom-img";

const ROWS = Object.keys(ATOM_REGISTERS) as AtomRegisterName[];

/** The session dot's ring at its widest, in a row's own numbers. */
function sessionRing(row: AtomRegisterName): number {
  const m = atomRegisterMetrics(row);
  return markRingEnvelope(markBoxForDot(m.sessionDotSize), m.sessionDotReach);
}

describe("the register", () => {
  // The complaint that produced this register was a box so tight the label had
  // nowhere to sit. Three pixels of air above and below the type, inside the
  // border, is the floor — below it the atom reads as clamped.
  test.each(ROWS)("%s leaves at least 3px of air around its type", (row) => {
    const m = atomRegisterMetrics(row);
    const air = (m.height - 2 * m.borderWidth - m.fontSize) / 2;
    expect(air).toBeGreaterThanOrEqual(3);
  });

  // A renderer names no row. If the default ever moved, every atom beside text
  // would grow with it.
  test("naming no row is the inline row, at 22px", () => {
    expect(atomRegisterMetrics()).toBe(ATOM_REGISTERS.inline);
    expect(atomRegisterMetrics().height).toBe(22);
    expect(atomRegisterVars()).toEqual(atomRegisterVars("inline"));
  });

  test("a host publishes the row it names", () => {
    expect(atomRegisterVars("alone")).toMatchObject({
      "--tugx-atom-height": "26px",
      "--tugx-atom-session-dot-size": "6px",
      "--tugx-atom-session-dot-reach": "1.75",
      "--tugx-atom-line-box-floor": "30px",
    });
  });

  // The commit's ring and the completion menu's marks do not pulse, so they do
  // not follow the session's dot down.
  test.each(ROWS)("%s keeps the static marks at 6px", (row) => {
    expect(atomRegisterVars(row)["--tugx-atom-dot-size"]).toBe("6px");
  });
});

describe("the ring's envelope", () => {
  // The stylesheet paints whatever reach is published. An envelope that took
  // the smaller of the two reported 14px for a ring that painted at 18px.
  test("a reach above the automatic one is a longer pulse", () => {
    expect(markRingEnvelope(8)).toBe(14);
    expect(markRingEnvelope(8, 2.25)).toBe(18);
  });

  test("a reach below the automatic one is a shorter pulse", () => {
    expect(markRingEnvelope(12)).toBe(21);
    expect(markRingEnvelope(12, 1.25)).toBe(15);
  });
});

describe("the phase mark and the border round it", () => {
  // The guarantee: a ring ends no further out than its border's outer edge.
  // It replaces a rule that kept 2px of air inside the border, which bought
  // that air by cutting the pulse until it barely showed. The border is now
  // sized for the pulse, and what is left to refuse is a ring that escapes.
  test.each(ROWS)("%s: the ring ends inside the border's outer edge", (row) => {
    expect(sessionRing(row)).toBeLessThanOrEqual(atomRegisterMetrics(row).height);
  });

  // The accepted geometry, which was chosen by eye and is not derivable: the
  // ring's widest diameter, and the air it leaves inside a lane's border.
  test.each([
    ["inline", 18, 0.5],
    ["alone", 21, 1],
  ] as const)("%s: a %ppx ring, %ppx inside a lane's border", (row, ring, air) => {
    expect(sessionRing(row)).toBe(ring);
    const opening = atomRegisterMetrics(row).height - 2 * ATOM_LANE_BAND;
    expect((opening - ring) / 2).toBe(air);
  });

  // The pulse is the point: no row may throw its ring less far than the dot
  // would throw it with nothing round it.
  test.each(ROWS)("%s: the border does not shorten the pulse", (row) => {
    const box = markBoxForDot(atomRegisterMetrics(row).sessionDotSize);
    expect(sessionRing(row)).toBeGreaterThanOrEqual(markRingEnvelope(box));
  });

  // A mark this small IS its raster. The dot and the ring are two boxes on one
  // centre, and the browser snaps each onto the device grid on its own — so
  // their centres only survive if half the difference of their diameters is a
  // whole number of device pixels, at 1x and at 2x alike. Whole, same-parity
  // px is what buys that. At 4.5 the dot's ink centre moved half a device
  // pixel off the ring's as the pill's sub-pixel position changed, which reads
  // as a dot sitting in the corner of its own pulse.
  test.each(ROWS)("%s: the dot and its glyph box are whole, same-parity pixels", (row) => {
    const { sessionDotSize } = atomRegisterMetrics(row);
    const box = markBoxForDot(sessionDotSize);
    expect(Number.isInteger(sessionDotSize)).toBe(true);
    expect(Number.isInteger(box)).toBe(true);
    expect((box - sessionDotSize) % 2).toBe(0);
  });
});

describe("the atom's baseline", () => {
  // The box hangs BELOW the line it stands on, always: the label sits under
  // the middle of the pill, so the pill's bottom must fall under the prose
  // baseline for the two baselines to meet. A non-negative offset would mean
  // an atom sitting on the line like a word, which is the alignment this
  // replaced.
  test("the box hangs below the host baseline", () => {
    expect(atomBaselineOffsetPx()).toBeLessThan(0);
  });

  // …and the label's own baseline stays inside the box it is painted in. The
  // offset is derived from `height/2 + fontSize × 0.32`, which is a claim about
  // where the ink lands; type that outgrew its box would keep passing the
  // arithmetic while painting the label through the border.
  test("the label's baseline lands inside the box", () => {
    const m = atomRegisterMetrics();
    const textBaseline = m.height / 2 + m.fontSize * 0.32;
    expect(textBaseline).toBeGreaterThan(m.borderWidth);
    expect(textBaseline).toBeLessThan(m.height - m.borderWidth);
  });
});

describe("editorLineHeightFor", () => {
  // An atom must fit inside the line box of every surface it stands on. The
  // editor's leading is derived from the register rather than pinned, so this
  // holds at every font size the editor offers — including the small end,
  // where a pinned 1.5 could not seat the atom and the bake compensated by
  // shrinking the chip, which is how an atom came to change size when it was
  // sent.
  test("the derived editor line box seats an atom at every font size", () => {
    for (const size of [11, 12, 13, 14, 15, 16, 18, 20]) {
      const lineBoxPx = size * editorLineHeightFor(size);
      expect(lineBoxPx).toBeGreaterThanOrEqual(atomEditorLineBoxFloorPx());
    }
  });

  // A line of code with no atom on it should not be pushed apart by one, so
  // the leading never drops below the reading minimum however large the type.
  test("never falls below the editor's own reading leading", () => {
    for (const size of [11, 13, 16, 20, 24]) {
      expect(editorLineHeightFor(size)).toBeGreaterThanOrEqual(1.5);
    }
  });
});
