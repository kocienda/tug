/**
 * The answer-figures block's marker and heading are written in Rust and copied
 * here; a copy that drifts leaves the model's block in the user's own row.
 */

import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";

import {
  ANSWER_FIGURES_HEADING,
  ANSWER_FIGURES_MARKER,
  isAnswerFiguresBlock,
} from "../answer-figures-block";

const SOURCE = readFileSync(
  new URL("../../../../tugrust/crates/tugcore/src/session_transcript.rs", import.meta.url),
  "utf8",
);

function rustConstant(name: string): string | undefined {
  return new RegExp(`pub const ${name}: &str =\\s*"([^"]*)";`).exec(SOURCE)?.[1];
}

describe("the answer-figures block", () => {
  test("the deck's copies equal the source", () => {
    expect(rustConstant("ANSWER_FIGURES_MARKER")).toBe(ANSWER_FIGURES_MARKER);
    expect(rustConstant("ANSWER_FIGURES_HEADING")).toBe(ANSWER_FIGURES_HEADING);
  });

  test("is known by its marker and heading together", () => {
    expect(isAnswerFiguresBlock(`${ANSWER_FIGURES_MARKER}\n${ANSWER_FIGURES_HEADING}\n- draw it`)).toBe(true);
    expect(isAnswerFiguresBlock(`${ANSWER_FIGURES_MARKER}\nwhat is this?`)).toBe(false);
  });
});
