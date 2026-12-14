/**
 * TugQuietLine's layout.
 *
 * A markdown description is a block, and the wake and notice rows lay it out
 * through the line's own `layout="block"`, so the root must say which layout
 * it is in for the stylesheet to arrange the head.
 */

import { describe, it, expect } from "bun:test";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";

import { TugQuietLine } from "../tug-quiet-line";

describe("TugQuietLine — layout", () => {
  it("is inline by default", () => {
    const html = renderToStaticMarkup(<TugQuietLine icon={null} label="Completed" description="done" />);
    expect(html).toContain('data-layout="inline"');
  });

  it("writes the block layout it is given", () => {
    const html = renderToStaticMarkup(
      <TugQuietLine icon={null} label="notice" layout="block" description={<div>md</div>} />,
    );
    expect(html).toContain('data-layout="block"');
    expect(html).toContain("tug-quiet-line-description");
  });
});
