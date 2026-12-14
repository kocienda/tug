/**
 * The buttons' part props reach the element as the attributes their CSS reads.
 *
 * `labelSize`, `iconSize` and `fillFollowsFocus` are `TugButton`'s, and
 * `labelCase` is `TugPushButton`'s. Each is a look the library draws from an
 * attribute (`internal/tug-button.css`, `tug-push-button.css`), so the
 * contract a host relies on is that the prop writes that attribute, writes
 * nothing at its default, and that the ancestor attribute the fill reads is
 * the one the library exports.
 *
 * Rendered to static markup, so the attributes read are the ones React
 * writes; no DOM is faked.
 */

import { describe, expect, test } from "bun:test";
import { renderToStaticMarkup } from "react-dom/server";

import { FOCUS_CYCLING_ATTRIBUTE, TugButton } from "../internal/tug-button";
import { TugPushButton } from "../tug-push-button";

describe("button part props", () => {
  test("labelSize and iconSize write their size, and nothing when omitted", () => {
    const sized = renderToStaticMarkup(
      <TugButton size="sm" labelSize="xs" iconSize="md">Load</TugButton>,
    );
    expect(sized).toContain('data-label-size="xs"');
    expect(sized).toContain('data-icon-size="md"');
    expect(sized).toContain("tug-button-size-sm");

    const plain = renderToStaticMarkup(<TugButton size="sm">Load</TugButton>);
    expect(plain).not.toContain("data-label-size");
    expect(plain).not.toContain("data-icon-size");
  });

  test("fillFollowsFocus writes its marker only when set", () => {
    const follows = renderToStaticMarkup(
      <TugButton emphasis="filled" fillFollowsFocus>Send</TugButton>,
    );
    expect(follows).toContain('data-fill-follows-focus=""');

    const standing = renderToStaticMarkup(<TugButton emphasis="filled">Send</TugButton>);
    expect(standing).not.toContain("data-fill-follows-focus");
  });

  test("a stabilized label's align reaches its cell, with an icon or without", () => {
    for (const subtype of ["icon-text", "text"] as const) {
      const start = renderToStaticMarkup(
        <TugButton subtype={subtype} icon={<svg />} widthStabilize={{ alternateLabel: "Copied", align: "start" }}>
          Copy
        </TugButton>,
      );
      expect(start).toContain('data-align="start"');

      const centred = renderToStaticMarkup(
        <TugButton subtype={subtype} icon={<svg />} widthStabilize={{ alternateLabel: "Copied" }}>
          Copy
        </TugButton>,
      );
      expect(centred).not.toContain("data-align");
    }
  });

  test("the cycling ancestor attribute is the one the stylesheet reads", () => {
    expect(FOCUS_CYCLING_ATTRIBUTE).toBe("data-focus-cycling");
  });

  test("showLabel wraps the label only when it can be hidden, and says how", () => {
    const shown = renderToStaticMarkup(
      <TugButton subtype="icon-text" icon={<svg />}>Copy</TugButton>,
    );
    expect(shown).not.toContain("data-show-label");
    expect(shown).not.toContain("tug-button-hideable-label");

    const engaged = renderToStaticMarkup(
      <TugButton subtype="icon-text" icon={<svg />} showLabel="engaged">Copy</TugButton>,
    );
    expect(engaged).toContain('data-show-label="engaged"');
    expect(engaged).toContain('<span class="tug-button-hideable-label">Copy</span>');

    const hidden = renderToStaticMarkup(
      <TugButton subtype="icon-text" icon={<svg />} showLabel={false}>Copy</TugButton>,
    );
    expect(hidden).toContain('data-show-label="false"');
  });

  test("labelCase writes plain and leaves caps, the default, unwritten", () => {
    const plain = renderToStaticMarkup(<TugPushButton labelCase="plain">tugcast</TugPushButton>);
    expect(plain).toContain('data-label-case="plain"');

    const caps = renderToStaticMarkup(<TugPushButton>Save</TugPushButton>);
    expect(caps).not.toContain("data-label-case");
  });
});
