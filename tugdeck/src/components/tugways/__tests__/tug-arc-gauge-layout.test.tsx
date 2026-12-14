/**
 * TugArcGauge's layout and its segmented tone.
 *
 * The inline layout is what the telemetry window draws, so the root must say
 * which layout it is in for the stylesheet to arrange it. A segmented gauge's
 * arc carries category colours, so its thresholds read the segments' used
 * total and the root's tone is what inks the readout: the Context popover's
 * dial reads caution and danger from it, the same bands the CONTEXT cell uses.
 */

import { describe, it, expect } from "bun:test";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";

import { TugArcGauge, type TugArcGaugeSegment } from "../tug-arc-gauge";

const BANDS = { caution: 0.75, danger: 0.9 };

function segments(messages: number): ReadonlyArray<TugArcGaugeSegment> {
  return [
    { id: "system_prompt", value: 30, tone: "system_prompt" },
    { id: "messages", value: messages, tone: "messages" },
    { id: "autocompact_buffer", value: 5, tone: "autocompact_buffer" },
  ];
}

describe("TugArcGauge — layout", () => {
  it("is stacked by default and writes the layout it is given", () => {
    expect(renderToStaticMarkup(<TugArcGauge value={3} min={0} max={10} />)).toContain(
      'data-layout="stacked"',
    );
    expect(
      renderToStaticMarkup(<TugArcGauge layout="inline" value={3} min={0} max={10} />),
    ).toContain('data-layout="inline"');
  });
});

describe("TugArcGauge — segmented tone", () => {
  it("reads the thresholds against the used total, not the reserved buffer", () => {
    // 30 + 40 = 70 used: under caution, though the buffer would carry it to 75.
    const below = renderToStaticMarkup(
      <TugArcGauge value={0} min={0} max={100} segments={segments(40)} thresholds={BANDS} />,
    );
    expect(below).toContain('data-tone="default"');

    const caution = renderToStaticMarkup(
      <TugArcGauge value={0} min={0} max={100} segments={segments(50)} thresholds={BANDS} />,
    );
    expect(caution).toContain('data-tone="caution"');

    const danger = renderToStaticMarkup(
      <TugArcGauge value={0} min={0} max={100} segments={segments(62)} thresholds={BANDS} />,
    );
    expect(danger).toContain('data-tone="danger"');
  });

  it("keeps the base tone when no thresholds are given", () => {
    const html = renderToStaticMarkup(
      <TugArcGauge value={0} min={0} max={100} segments={segments(62)} />,
    );
    expect(html).toContain('data-tone="default"');
  });
});
