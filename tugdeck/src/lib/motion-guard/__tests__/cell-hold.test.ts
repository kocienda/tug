/**
 * cell-hold.test.ts — a loop on screen keeps its list row out of
 * `content-visibility: auto`, and only while one is held.
 *
 * @covers tugdeck/src/lib/motion-guard/cell-hold.ts
 */

import { afterAll, describe, expect, test } from "bun:test";

import { installJsdom } from "../../../__tests__/jsdom-deck";
import { CELL_MOTION_ATTRIBUTE, holdCellRendered } from "../cell-hold";

const substrate = installJsdom();
afterAll(() => substrate.restore());

function row(): { cell: HTMLElement; figures: HTMLElement[] } {
  const cell = document.createElement("div");
  cell.className = "tug-list-view-cell";
  const figures = [0, 1].map(() => {
    const chip = document.createElement("span");
    const figure = document.createElement("span");
    chip.appendChild(figure);
    cell.appendChild(chip);
    return figure;
  });
  document.body.appendChild(cell);
  return { cell, figures };
}

describe("holdCellRendered", () => {
  test("marks the figure's row while held and clears it on release", () => {
    const { cell, figures } = row();
    const release = holdCellRendered(figures[0]);
    expect(cell.hasAttribute(CELL_MOTION_ATTRIBUTE)).toBe(true);
    release();
    expect(cell.hasAttribute(CELL_MOTION_ATTRIBUTE)).toBe(false);
  });

  test("a row with two figures stays held until the last one lets go", () => {
    const { cell, figures } = row();
    const first = holdCellRendered(figures[0]);
    const second = holdCellRendered(figures[1]);
    first();
    expect(cell.hasAttribute(CELL_MOTION_ATTRIBUTE)).toBe(true);
    second();
    expect(cell.hasAttribute(CELL_MOTION_ATTRIBUTE)).toBe(false);
  });

  test("a release called twice counts once", () => {
    const { cell, figures } = row();
    const first = holdCellRendered(figures[0]);
    const second = holdCellRendered(figures[1]);
    first();
    first();
    expect(cell.hasAttribute(CELL_MOTION_ATTRIBUTE)).toBe(true);
    second();
    expect(cell.hasAttribute(CELL_MOTION_ATTRIBUTE)).toBe(false);
  });

  test("a figure outside any list row holds nothing", () => {
    const loose = document.createElement("span");
    document.body.appendChild(loose);
    const release = holdCellRendered(loose);
    expect(() => release()).not.toThrow();
    expect(document.querySelector(`[${CELL_MOTION_ATTRIBUTE}]`)).toBeNull();
  });
});
