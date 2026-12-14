/**
 * Tug's own glyphs draw as sprite instances, pinned by their root attributes.
 *
 * `Operator` is called like a lucide icon and renders a `TugSpriteIcon`: an
 * `<svg>` on lucide's 24×24 box, stroked in `currentColor`, carrying the
 * `lucide-<name>` class and a `<use>` of the shared `tug-i-<name>` symbol.
 * Those attributes are the whole contract — the symbol's geometry is checked
 * drawn in the running app — so they are read from static markup, with no
 * DOM faked.
 */

import { describe, expect, test } from "bun:test";
import { renderToStaticMarkup } from "react-dom/server";

import { Operator, TUG_ICON_NODES, operatorIconNode } from "./tug-icons";
import { TugSpriteIcon } from "./tug-sprite-icon";

describe("Operator", () => {
  test("draws a sprite instance of the operator symbol at lucide's default size", () => {
    const html = renderToStaticMarkup(<Operator />);
    expect(html).toContain('data-slot="tug-sprite-icon"');
    expect(html).toContain('class="lucide lucide-operator"');
    expect(html).toContain('width="24"');
    expect(html).toContain('height="24"');
    expect(html).toContain('viewBox="0 0 24 24"');
    expect(html).toContain('stroke="currentColor"');
    expect(html).toContain('<use href="#tug-i-operator"></use>');
  });

  test("takes a size and a class the way a lucide icon does", () => {
    const html = renderToStaticMarkup(<Operator size={16} className="extra" />);
    expect(html).toContain('width="16"');
    expect(html).toContain('height="16"');
    expect(html).toContain('class="lucide lucide-operator extra"');
  });

  test("is hidden from assistive technology unless told otherwise", () => {
    expect(renderToStaticMarkup(<Operator />)).toContain('aria-hidden="true"');
    expect(renderToStaticMarkup(<Operator aria-hidden={false} />)).toContain('aria-hidden="false"');
  });
});

describe("TUG_ICON_NODES", () => {
  test("keys the operator glyph by the name its symbol takes", () => {
    expect(TUG_ICON_NODES.operator).toBe(operatorIconNode);
    const html = renderToStaticMarkup(<TugSpriteIcon name="operator" node={TUG_ICON_NODES.operator} />);
    expect(html).toContain('<use href="#tug-i-operator"></use>');
  });

  test("every glyph is lucide-shaped geometry: a tag and its attributes", () => {
    for (const node of Object.values(TUG_ICON_NODES)) {
      expect(node.length).toBeGreaterThan(0);
      for (const [tag, attrs] of node) {
        expect(typeof tag).toBe("string");
        expect(typeof attrs).toBe("object");
      }
    }
  });
});
