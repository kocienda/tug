/**
 * TugLinearGauge's two variants, and TugMetaRun's lead.
 *
 * A rail is a line with no readout: the time popover's step rows read it by
 * its length alone, so a readout appearing under every step would be a
 * regression nobody asked for. A meta run on a line of its own carries no
 * rule ahead of its facts.
 */

import { describe, it, expect } from "bun:test";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";

import { TugLinearGauge } from "../tug-linear-gauge";
import { TugMetaRun } from "../tug-meta-run";

describe("TugLinearGauge — variant", () => {
  it("draws its readout on the bar variant", () => {
    const html = renderToStaticMarkup(<TugLinearGauge value={3} min={0} max={10} />);
    expect(html).toContain('data-variant="bar"');
    expect(html).toContain("tug-linear-gauge-readout");
  });

  it("draws no readout on the rail variant, at any density", () => {
    const html = renderToStaticMarkup(
      <TugLinearGauge variant="rail" density="regular" value={3} min={0} max={10} />,
    );
    expect(html).toContain('data-variant="rail"');
    expect(html).toContain('data-density="compact"');
    expect(html).not.toContain("tug-linear-gauge-readout");
    expect(html).not.toContain("tug-linear-gauge-ticks");
    expect(html).toContain("width:30%");
  });
});

describe("TugMetaRun — showRule", () => {
  it("draws the rule by default and marks the run when the rule is off", () => {
    expect(renderToStaticMarkup(<TugMetaRun parts={[<span key="a">a</span>]} />)).not.toContain(
      "data-show-rule",
    );
    expect(
      renderToStaticMarkup(<TugMetaRun showRule={false} parts={[<span key="a">a</span>]} />),
    ).toContain('data-show-rule="false"');
  });
});
