/**
 * atom-decoration.changed.test.ts — `atomsMayHaveChanged` says yes to every
 * change that can move which atoms stand, and no to a keystroke beside them,
 * so the composer's per-key listener walks the atoms only when it must.
 */

import { test, expect } from "bun:test";
import { EditorState, Transaction } from "@codemirror/state";
import type { TransactionSpec } from "@codemirror/state";
import { TUG_ATOM_CHAR } from "@/lib/tug-atom-img";
import type { AtomSegment } from "@/lib/tug-atom-img";
import {
  addAtomsEffect,
  atomDecorationField,
  atomsMayHaveChanged,
  regenerateAtomsEffect,
} from "./atom-decoration";

const FILE: AtomSegment = { kind: "atom", type: "file", label: "a.ts", value: "/p/a.ts" };

/** "ab" with a file chip between the two letters: `a￼b`. */
function chipBetween(): EditorState {
  return EditorState.create({ doc: "ab", extensions: [atomDecorationField] }).update({
    changes: { from: 1, insert: TUG_ATOM_CHAR },
    effects: addAtomsEffect.of([{ position: 1, segment: FILE }]),
    annotations: Transaction.addToHistory.of(false),
  }).state;
}

function changed(start: EditorState, spec: TransactionSpec): boolean {
  const tr = start.update(spec);
  return atomsMayHaveChanged({ startState: start, changes: tr.changes, transactions: [tr] });
}

test("typing beside a chip does not touch it", () => {
  const s = chipBetween();
  expect(changed(s, { changes: { from: 0, insert: "x" } })).toBe(false);
  expect(changed(s, { changes: { from: 3, insert: "x" } })).toBe(false);
  expect(changed(s, { changes: { from: 1, insert: "x" } })).toBe(false);
  expect(changed(s, { changes: { from: 2, insert: "x" } })).toBe(false);
});

test("deleting a letter next to a chip does not touch it", () => {
  const s = chipBetween();
  expect(changed(s, { changes: { from: 0, to: 1 } })).toBe(false);
  expect(changed(s, { changes: { from: 2, to: 3 } })).toBe(false);
});

test("deleting or replacing over the chip touches it", () => {
  const s = chipBetween();
  expect(changed(s, { changes: { from: 1, to: 2 } })).toBe(true);
  expect(changed(s, { changes: { from: 0, to: 3, insert: "z" } })).toBe(true);
});

test("the field's own effects always count", () => {
  const empty = EditorState.create({ doc: "", extensions: [atomDecorationField] });
  expect(
    changed(empty, {
      changes: { from: 0, insert: TUG_ATOM_CHAR },
      effects: addAtomsEffect.of([{ position: 0, segment: FILE }]),
    }),
  ).toBe(true);
  expect(changed(chipBetween(), { changes: { from: 0, insert: "x" }, effects: regenerateAtomsEffect.of(null) })).toBe(true);
});

test("a document with no atoms never needs the walk for plain text", () => {
  const plain = EditorState.create({ doc: "hello", extensions: [atomDecorationField] });
  expect(changed(plain, { changes: { from: 0, to: 5, insert: "bye" } })).toBe(false);
});
