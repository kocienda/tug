/**
 * The popup list's body face and the slot badge glyphs' host class reach the
 * element as their CSS reads them.
 *
 * `bodyFont` is a look the frame draws from `data-body-font`
 * (`tug-popup-list.css`), written only when it is not the default mono. A
 * glyph's `className` is where a host sets the badge's colour knobs when they
 * have to resolve inside the control the glyph is mounted in, so it rides
 * beside the glyph's own class rather than replacing it.
 *
 * Rendered to static markup, so the attributes read are the ones React
 * writes; no DOM is faked.
 */

import { describe, expect, test } from "bun:test";
import { renderToStaticMarkup } from "react-dom/server";

import { TugPopupListFrame } from "../tug-popup-list";
import { SplitGlyph, StackGlyph } from "../tug-slot-badge";

describe("popup list and slot badge part props", () => {
  test("bodyFont writes sans, and nothing at its mono default", () => {
    const sans = renderToStaticMarkup(
      <TugPopupListFrame variant="item" bodyFont="sans">rows</TugPopupListFrame>,
    );
    expect(sans).toContain('data-body-font="sans"');

    const mono = renderToStaticMarkup(<TugPopupListFrame variant="item">rows</TugPopupListFrame>);
    expect(mono).not.toContain("data-body-font");
  });

  test("a glyph keeps its own class beside the host's", () => {
    const stack = renderToStaticMarkup(<StackGlyph lit={null} className="host-glyph" />);
    expect(stack).toContain('class="tug-slot-badge-glyph host-glyph"');

    const split = renderToStaticMarkup(<SplitGlyph lit={null} />);
    expect(split).toContain('class="tug-slot-badge-glyph"');
  });
});
