/**
 * `TugDisclosure` maps its `open` prop onto the glyph it draws and the
 * `data-expanded` its stylesheet reads, and is never announced itself.
 *
 * The mark is controlled and inert: its owner carries `aria-expanded` and the
 * press, so the root's attributes are its whole contract. They are read from
 * static markup, with no DOM faked.
 */

import { describe, expect, test } from "bun:test";
import { renderToStaticMarkup } from "react-dom/server";

import { TugDisclosure } from "./tug-disclosure";

describe("TugDisclosure", () => {
  test("closed points right", () => {
    const html = renderToStaticMarkup(<TugDisclosure open={false} />);
    expect(html).toContain('data-slot="tug-disclosure"');
    expect(html).toContain('data-expanded="false"');
    expect(html).toContain("lucide-chevron-right");
    expect(html).not.toContain("lucide-chevron-down");
  });

  test("open points down", () => {
    const html = renderToStaticMarkup(<TugDisclosure open />);
    expect(html).toContain('data-expanded="true"');
    expect(html).toContain("lucide-chevron-down");
    expect(html).not.toContain("lucide-chevron-right");
  });

  test("owner-turned draws the closed glyph for its owner's stylesheet to turn", () => {
    const html = renderToStaticMarkup(<TugDisclosure open="owner" />);
    expect(html).toContain('data-expanded="owner"');
    expect(html).toContain("lucide-chevron-right");
  });

  test("a caller's data-expanded or aria-hidden cannot override the mark's own", () => {
    const html = renderToStaticMarkup(
      <TugDisclosure open={false} {...{ "data-expanded": "true", "aria-hidden": false }} />,
    );
    expect(html).toContain('data-expanded="false"');
    expect(html).toContain('aria-hidden="true"');
  });

  test("each size name draws its glyph width", () => {
    const widths = (["2xs", "xs", "sm", "md"] as const).map((size) => {
      const match = /<svg[^>]*\swidth="(\d+)"/.exec(renderToStaticMarkup(<TugDisclosure open={false} size={size} />));
      return match === null ? null : Number(match[1]);
    });
    expect(widths).toEqual([11, 12, 14, 16]);
  });
});
