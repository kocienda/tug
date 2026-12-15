/**
 * The props that took over what feature CSS used to reach in for.
 *
 * Each one is a want a host used to draw by naming a library class: a sha's
 * mono face, a shield a touch larger than its badge, a file chip that clips
 * its name, a path whose filename never gives way, a path set in a sentence,
 * a slot held open with nothing in it, a box whose rows divide its height, a
 * pill fading out, and a copy label sitting at the start of its cell. The
 * stylesheet keys each on the attribute the component writes, so the root
 * must write it, and must write nothing when the prop is at its default.
 */

import { describe, it, expect } from "bun:test";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";

import { TugBadge } from "../tug-badge";
import { TugAtomRef } from "../tug-atom-ref";
import { TugPath } from "../tug-path";
import { TugSlot } from "../tug-slot";
import { TugEdgePill } from "../tug-edge-pill";
import { TugStableOverlay } from "../internal/tug-stable-overlay";
import { TugInput } from "../tug-input";
import { SplitGlyph, StackGlyph, TugSlotBadge } from "../tug-slot-badge";

describe("TugBadge — mono, iconSize", () => {
  it("writes nothing at the defaults", () => {
    const html = renderToStaticMarkup(<TugBadge>abc</TugBadge>);
    expect(html).not.toContain("data-mono");
    expect(html).not.toContain("data-icon-size");
  });

  it("marks the mono face and carries the icon size", () => {
    const html = renderToStaticMarkup(
      <TugBadge mono iconSize={15} icon={<svg />}>
        63de5762a
      </TugBadge>,
    );
    expect(html).toContain('data-mono="true"');
    expect(html).toContain("data-icon-size");
    expect(html).toContain("--tugx-badge-icon-size:15px");
  });
});

describe("TugAtomRef — ellipsis", () => {
  it("writes the mode it is given, and nothing for none", () => {
    // An arc atom stamps no annotation, so it renders without a document.
    const entity = { kind: "arc", name: "library-css-e" } as const;
    expect(renderToStaticMarkup(<TugAtomRef entity={entity} />)).not.toContain("data-ellipsis");
    expect(renderToStaticMarkup(<TugAtomRef entity={entity} ellipsis="end" />)).toContain(
      'data-ellipsis="end"',
    );
    expect(renderToStaticMarkup(<TugAtomRef entity={entity} ellipsis="label" />)).toContain(
      'data-ellipsis="label"',
    );
  });
});

describe("TugPath — holdTail, layout", () => {
  it("writes nothing at the defaults", () => {
    const html = renderToStaticMarkup(<TugPath path="a/b/c.ts" />);
    expect(html).not.toContain("data-hold-tail");
    expect(html).not.toContain("data-layout");
  });

  it("holds the tail and sets inline", () => {
    const html = renderToStaticMarkup(<TugPath path="a/b/c.ts" holdTail layout="inline" />);
    expect(html).toContain("data-hold-tail");
    expect(html).toContain('data-layout="inline"');
  });
});

describe("TugSlot — vacant", () => {
  it("marks a vacant slot and leaves an occupied one bare", () => {
    expect(renderToStaticMarkup(<TugSlot number={1} />)).not.toContain("data-vacant");
    expect(renderToStaticMarkup(<TugSlot number={1} vacant />)).toContain("data-vacant");
  });
});

describe("TugEdgePill — fading", () => {
  it("marks a fading pill", () => {
    expect(renderToStaticMarkup(<TugEdgePill label="Reconnected" />)).not.toContain("data-fading");
    expect(renderToStaticMarkup(<TugEdgePill label="Reconnected" fading />)).toContain("data-fading");
  });
});

describe("TugStableOverlay — align", () => {
  it("marks start and leaves centre bare", () => {
    expect(renderToStaticMarkup(<TugStableOverlay active="Copy" alternates={["Copied"]} />)).not.toContain(
      "data-align",
    );
    expect(
      renderToStaticMarkup(<TugStableOverlay active="Copy" alternates={["Copied"]} align="start" />),
    ).toContain('data-align="start"');
  });
});

describe("TugInput — layout", () => {
  it("marks inline and leaves block bare", () => {
    expect(renderToStaticMarkup(<TugInput defaultValue="x" />)).not.toContain("data-layout");
    expect(renderToStaticMarkup(<TugInput defaultValue="x" layout="inline" />)).toContain('data-layout="inline"');
  });
});

describe("TugSlotBadge — tone, and a bare glyph's variant", () => {
  it("writes the inherit tone, and nothing at the default", () => {
    expect(renderToStaticMarkup(<TugSlotBadge kind="stack" count={3} tone="inherit" />)).toContain('data-tone="inherit"');
    expect(renderToStaticMarkup(<TugSlotBadge kind="stack" count={3} />)).not.toContain("data-tone");
  });

  it("writes the solid variant on a bare glyph, and nothing at the default", () => {
    expect(renderToStaticMarkup(<StackGlyph lit={null} variant="solid" />)).toContain('data-variant="solid"');
    expect(renderToStaticMarkup(<SplitGlyph lit={null} variant="solid" />)).toContain('data-variant="solid"');
    expect(renderToStaticMarkup(<SplitGlyph lit={null} />)).not.toContain("data-variant");
  });
});
