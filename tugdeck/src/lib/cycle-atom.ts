/**
 * cycle-atom.ts — the cycle reference as a real Tug atom.
 *
 * The same three flavours a sketch atom writes, for a cycle:
 *
 * | Flavor                    | Payload                                  |
 * |---------------------------|------------------------------------------|
 * | `text/plain`              | `cycle:<id>`                             |
 * | `dev.tugapp.prompt-atoms` | a one-atom sidecar with a `cycle` segment |
 * | wire marker (at submit)   | `` `@cycle:<id>` ``                      |
 *
 * The id is unique on the machine, so the value is the id alone; the chip
 * wears the cycle's name, which is what a reader knows it by, and the
 * checkout's directory rides in the segment so a reader can tell this
 * project's cycle from another's.
 *
 * @module lib/cycle-atom
 */

import type { TugAtomsClipboardPayload } from "@/components/tugways/tug-text-editor/clipboard-filters";
import { writeClipboardViaNative } from "@/lib/tug-native-clipboard";
import type { AtomSegment } from "@/lib/tug-atom-img";
import { TUG_ATOM_CHAR } from "@/lib/tug-atom-char";
import { cycleCitationStore } from "@/lib/cycle-citation-store";
import {
  CYCLE_ATOM_TYPE,
  cycleAtomText,
  isCycleAtomType,
} from "@/lib/record-atom-shape";

export { CYCLE_ATOM_TYPE, cycleAtomText, isCycleAtomType } from "@/lib/record-atom-shape";

/**
 * The atom segment for a cycle: the id as the value, the name as the label.
 * A cycle with no name yet wears `cycle:<id>`, so the chip is never blank.
 */
export function cycleAtomSegment(cycle: {
  id: string;
  name: string;
  projectDir: string;
}): AtomSegment {
  return {
    kind: "atom",
    type: CYCLE_ATOM_TYPE,
    label: cycle.name !== "" ? cycle.name : cycleAtomText(cycle.id),
    value: cycle.id,
    ...(cycle.projectDir !== "" ? { cycle: { projectDir: cycle.projectDir } } : {}),
  };
}

/** The one-atom sidecar a paste into any Tug editor re-materializes. */
export function cycleAtomClipboardPayload(segment: AtomSegment): TugAtomsClipboardPayload {
  return {
    version: 1,
    text: TUG_ATOM_CHAR,
    atoms: [{ position: 0, segment }],
  };
}

/**
 * Copy a cycle atom: `cycle:<id>` as plain text, the atom sidecar beside it.
 * Returns `false` when the native bridge is unavailable.
 */
export function copyCycleAtom(segment: AtomSegment): boolean {
  return writeClipboardViaNative(
    cycleAtomText(segment.value),
    JSON.stringify(cycleAtomClipboardPayload(segment)),
  );
}

/**
 * Ask the cycle store about a cycle chip's id. The asking directory is the
 * one the atom recorded; a chip with none has nothing to ask under.
 */
export function requestCycleChipVerdict(atom: AtomSegment): void {
  if (!isCycleAtomType(atom.type) || atom.cycle === undefined) return;
  cycleCitationStore.request(atom.cycle.projectDir, atom.value);
}

/** Whether a cycle chip bakes in the `missing` face; only `missing` is. */
export function cycleChipVerdict(atom: AtomSegment): "default" | "missing" {
  if (!isCycleAtomType(atom.type) || atom.cycle === undefined) return "default";
  return cycleCitationStore.getAnswer(atom.value).status === "missing"
    ? "missing"
    : "default";
}
