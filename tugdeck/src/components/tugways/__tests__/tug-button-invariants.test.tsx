/**
 * The base button's invariants win over a caller's spread.
 *
 * `TugButton` forwards unknown props to the DOM button through a spread, and
 * writes four attributes of its own after it: `data-tug-focus` (focus refusal
 * is `stealsFocusOnClick`), `role` (the ARIA role, from the role
 * disambiguation), `disabled`, and `aria-disabled` (unavailability is
 * `disabled` or `refused`). A stray attribute arriving through the spread,
 * from a Radix `Slot` merge or a careless caller, must not override them:
 * a button that says it refuses focus but takes it, or reads unavailable to
 * assistive technology while it presses, is the defect this pins.
 *
 * Rendered to static markup, so the attributes read are the ones React
 * writes; no DOM is faked.
 */

import { describe, expect, test } from "bun:test";
import { renderToStaticMarkup } from "react-dom/server";

import { TugButton } from "../internal/tug-button";

/** Attributes a caller might spread that the button owns. */
function strayAttributes(attrs: Record<string, string | boolean>): object {
  return attrs;
}

function render(element: React.ReactElement): string {
  return renderToStaticMarkup(element);
}

describe("TugButton invariants after the spread", () => {
  test("a spread data-tug-focus cannot accept focus the button refuses", () => {
    const html = render(
      <TugButton {...strayAttributes({ "data-tug-focus": "accept" })}>Go</TugButton>,
    );
    expect(html).toContain('data-tug-focus="refuse"');
    expect(html).not.toContain('data-tug-focus="accept"');
  });

  test("a spread data-tug-focus cannot refuse focus the button takes", () => {
    const html = render(
      <TugButton stealsFocusOnClick {...strayAttributes({ "data-tug-focus": "refuse" })}>
        Go
      </TugButton>,
    );
    expect(html).not.toContain("data-tug-focus");
  });

  test("a spread aria-disabled cannot make an available button read unavailable", () => {
    const html = render(
      <TugButton {...strayAttributes({ "aria-disabled": "true" })}>Go</TugButton>,
    );
    expect(html).not.toContain("aria-disabled");
  });

  test("refused writes aria-disabled whatever the spread says", () => {
    const html = render(
      <TugButton refused {...strayAttributes({ "aria-disabled": "false" })}>Go</TugButton>,
    );
    expect(html).toContain('aria-disabled="true"');
  });

  test("disabled and the ARIA role are the button's own", () => {
    const html = render(
      <TugButton disabled role="tab">
        Go
      </TugButton>,
    );
    expect(html).toContain('role="tab"');
    expect(html).toMatch(/<button[^>]* disabled=""/);
    const semantic = render(<TugButton role="danger">Go</TugButton>);
    expect(semantic).not.toMatch(/<button[^>]* role=/);
  });
});
