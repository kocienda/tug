/**
 * atom-chip-verdicts.test.ts — the kit reads chip verdicts from its host.
 *
 * The atom widget binds no citation store: it reads whatever verdicts the
 * editor hands it through `atomChipVerdictsFacet`, and an editor that hands
 * none in bakes every chip's resting face. The text editor hands in
 * `lib/atom-chip-verdicts`, which answers from the four citation stores and
 * leaves an atom that names no reference at its resting face.
 */

import { describe, expect, test } from "bun:test";
import { EditorState } from "@codemirror/state";
import { atomChipVerdicts } from "@/lib/atom-chip-verdicts";
import type { AtomSegment } from "@/lib/tug-atom-img";
import { atomChipVerdictsFacet, type AtomChipVerdicts } from "../atom-decoration";

const FILE_ATOM: AtomSegment = {
  kind: "atom",
  type: "file",
  label: "atom-text.ts",
  value: "tugdeck/src/lib/atom-text.ts",
};

describe("atomChipVerdictsFacet", () => {
  test("an editor that hands in no verdicts reads null", () => {
    expect(EditorState.create({ doc: "" }).facet(atomChipVerdictsFacet)).toBeNull();
  });

  test("the host's verdicts are the ones the widget reads", () => {
    const asked: string[] = [];
    const host: AtomChipVerdicts = {
      request: (atom) => asked.push(atom.value),
      verdict: () => "missing",
      subscribe: () => () => {},
    };
    const read = EditorState.create({ doc: "", extensions: [atomChipVerdictsFacet.of(host)] }).facet(
      atomChipVerdictsFacet,
    );
    expect(read).toBe(host);
    read?.request(FILE_ATOM);
    expect(asked).toEqual([FILE_ATOM.value]);
    expect(read?.verdict(FILE_ATOM)).toBe("missing");
  });
});

describe("lib/atom-chip-verdicts", () => {
  test("an atom that names no reference bakes its resting face", () => {
    atomChipVerdicts.request(FILE_ATOM);
    expect(atomChipVerdicts.verdict(FILE_ATOM)).toBe("default");
  });

  test("subscribing to the four stores returns one unsubscribe", () => {
    const off = atomChipVerdicts.subscribe(() => {});
    expect(typeof off).toBe("function");
    off();
  });

  test("it satisfies the kit's contract", () => {
    const contract: AtomChipVerdicts = atomChipVerdicts;
    expect(contract).toBe(atomChipVerdicts);
  });
});
