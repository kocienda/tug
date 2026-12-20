/**
 * TugAccordion's press rules and the stylesheet that draws them.
 *
 * The press rules are pure functions over open sets, so they are checked here
 * directly: a plain press moves one section, an Option-press moves every
 * sibling the way the pressed section moves, and a single-open accordion has
 * no "all". The stylesheet is read from disk for the four things the component
 * promises its callers in CSS alone — timing that scales with `--tug-timing`, a
 * leading chevron, sticky headers that stay this accordion's own, and a header
 * whose controls share its press and hover.
 */

import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";

import {
  multiToggled,
  siblingsToggled,
  singleToggled,
} from "../tug-accordion-press";

describe("a plain press toggles one section", () => {
  test("single-open: pressing a closed section opens it alone", () => {
    expect(singleToggled("a", "b")).toBe("b");
  });
  test("single-open: pressing the open section closes it", () => {
    expect(singleToggled("a", "a")).toBe("");
  });
  test("multiple-open: pressing a closed section adds it and closes nothing", () => {
    expect(multiToggled(["a", "c"], "b")).toEqual(["a", "c", "b"]);
  });
  test("multiple-open: pressing an open section removes it and nothing else", () => {
    expect(multiToggled(["a", "b", "c"], "b")).toEqual(["a", "c"]);
  });
});

describe("an Option-press moves every sibling with the pressed section", () => {
  const siblings = ["a", "b", "c"];
  test("pressing a closed section opens every sibling", () => {
    expect(siblingsToggled(["a"], siblings, "b")).toEqual(["a", "b", "c"]);
  });
  test("pressing an open section closes every sibling", () => {
    expect(siblingsToggled(["a", "b"], siblings, "b")).toEqual([]);
  });
  test("from nothing open, opening all lists them in order", () => {
    expect(siblingsToggled([], siblings, "c")).toEqual(["a", "b", "c"]);
  });
  test("a value that is not a sibling (a disabled section) keeps its state", () => {
    expect(siblingsToggled(["x", "a"], siblings, "a")).toEqual(["x"]);
    expect(siblingsToggled(["x"], siblings, "a")).toEqual(["x", "a", "b", "c"]);
  });
});

describe("the stylesheet", () => {
  const css = readFileSync(join(import.meta.dir, "..", "tug-accordion.css"), "utf8");
  const tsx = readFileSync(join(import.meta.dir, "..", "tug-accordion.tsx"), "utf8");
  const buttonCss = readFileSync(join(import.meta.dir, "..", "internal", "tug-button.css"), "utf8");

  test("section and chevron timing are tokens on the motion scale, never literals", () => {
    expect(css).toContain(
      "--tugx-accordion-content-duration: var(--tug-motion-duration-moderate);",
    );
    expect(css).toContain(
      "--tugx-accordion-chevron-duration: var(--tug-motion-duration-moderate);",
    );
    expect(css).toContain(
      "animation: tug-accordion-expand var(--tugx-accordion-content-duration) var(--tugx-accordion-easing);",
    );
    expect(css).toContain(
      "animation: tug-accordion-collapse var(--tugx-accordion-content-duration) var(--tugx-accordion-easing);",
    );
    expect(css).toContain(
      "transition: transform var(--tugx-accordion-chevron-duration) var(--tugx-accordion-easing);",
    );
    expect(css).not.toMatch(/animation: tug-accordion-\w+ \d+ms/);
    expect(css).not.toMatch(/transition: transform \d+ms/);
  });

  test("a leading chevron turns a quarter, on this accordion's own headers only", () => {
    expect(css).toContain(
      '.tug-accordion[data-chevron="leading"] > .tug-accordion-item > .tug-accordion-header > .tug-accordion-trigger[data-state="open"] > .tug-accordion-chevron {\n  transform: rotate(90deg);',
    );
  });

  test("sticky headers stick by child combinators, painting the ambient surface", () => {
    expect(css).toContain(
      ".tug-accordion[data-sticky-headers] > .tug-accordion-item > .tug-accordion-header {\n  position: sticky;",
    );
    expect(css).toContain("background-color: var(--tugx-accordion-sticky-bg);");
  });

  test("a header with a trailing cell is one press target and one hover wash", () => {
    expect(css).toContain(".tug-accordion-header[data-has-trailing] {\n  cursor: pointer;");
    expect(css).toContain(".tug-accordion-header[data-has-trailing]:hover {");
  });

  test("flush content drops the inset on this accordion's own sections only", () => {
    expect(css).toContain(
      '.tug-accordion[data-content-inset="none"] > .tug-accordion-item > .tug-accordion-content > .tug-accordion-content-inner {\n  padding: 0;',
    );
  });

  test("a section with nothing to open dims its chevron, never its row", () => {
    // A trigger's chevron is dimmed by the header's rule; an end chevron is a
    // ghost button, disabled on an empty section, which dims itself.
    expect(css).toContain(".tug-accordion-header[data-empty] > .tug-accordion-trigger .tug-accordion-chevron {\n  opacity: var(--tugx-control-disabled-opacity);");
    expect(tsx).toContain("disabled={disabled === true || empty}");
    expect(buttonCss).toContain(".tug-button:disabled {\n  pointer-events: none;\n  opacity: var(--tugx-control-disabled-opacity);");
    expect(css).not.toContain(".tug-accordion-item[data-empty] {");
  });

  test("an end chevron is a ghost button that turns with its item and keeps the row's height", () => {
    expect(tsx).toContain('className="tug-accordion-end-chevron"');
    expect(tsx).toContain('emphasis="ghost"');
    expect(css).toContain(
      '.tug-accordion[data-chevron="end"] > .tug-accordion-item[data-state="open"] > .tug-accordion-header > .tug-accordion-end-chevron .tug-accordion-chevron {\n  transform: rotate(180deg);',
    );
    expect(css).toContain("margin-block: calc(-1 * var(--tugx-accordion-end-chevron-pad));");
  });
});
