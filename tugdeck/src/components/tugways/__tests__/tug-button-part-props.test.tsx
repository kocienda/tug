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

  test("a button reserves the width of every word it can wear, as no text", () => {
    const reserved = renderToStaticMarkup(
      <TugButton subtype="icon-text" icon={<svg />} widthStabilize={{ alternateLabels: ["Stop", "Resume", "Re-audit"] }}>
        Stop
      </TugButton>,
    );
    expect(reserved.match(/data-tug-stable="alternate"/g)?.length).toBe(3);
    expect(reserved).toContain('data-word="Re-audit"');
    // The words it might wear are attributes, never text: the only text in
    // the button is the word it shows.
    expect(reserved.replace(/<[^>]*>/g, "")).toBe("Stop");
  });

  test("without an activityLabel, busy keeps its in-place pose", () => {
    const inPlace = renderToStaticMarkup(
      <TugButton subtype="icon-text" icon={<svg />} activity="busy" activityIcon={<i>wave</i>}>
        Stop
      </TugButton>,
    );
    expect(inPlace).toContain("tug-button-activity-icon");
    expect(inPlace).not.toContain("data-tug-activity-report");
    expect(inPlace).not.toContain("data-tug-tip");
  });

  test("the cycling ancestor attribute is the one the stylesheet reads", () => {
    expect(FOCUS_CYCLING_ATTRIBUTE).toBe("data-focus-cycling");
  });

  test("showLabel wraps the label only when it is hidden, and says so", () => {
    const shown = renderToStaticMarkup(
      <TugButton subtype="icon-text" icon={<svg />}>Copy</TugButton>,
    );
    expect(shown).not.toContain("data-show-label");
    expect(shown).not.toContain("tug-button-hideable-label");

    const hidden = renderToStaticMarkup(
      <TugButton subtype="icon-text" icon={<svg />} showLabel={false}>Copy</TugButton>,
    );
    expect(hidden).toContain('data-show-label="false"');
    expect(hidden).toContain('<span class="tug-button-hideable-label">Copy</span>');
  });

  test("labelCase writes plain and leaves caps, the default, unwritten", () => {
    const plain = renderToStaticMarkup(<TugPushButton labelCase="plain">tugcast</TugPushButton>);
    expect(plain).toContain('data-label-case="plain"');

    const caps = renderToStaticMarkup(<TugPushButton>Save</TugPushButton>);
    expect(caps).not.toContain("data-label-case");
  });
});
