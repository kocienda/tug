/**
 * A finished run settles in place.
 *
 * The strip a collapsed block shows when its call returns keeps the rows the
 * running panel ended on — the lanes `InFlight` remembered under the call's
 * key, each a dot and a name — with an "All results" fold where the Passed
 * fold stood. Opening the fold draws every unit in run order. With nothing
 * remembered, the strip draws the last units that landed, one per job.
 */

import { afterAll, beforeEach, describe, expect, test } from "bun:test";
import React from "react";

import { installJsdom } from "../../../../../__tests__/jsdom-deck";
import { reportPanelModel } from "../../../../../lib/report-panel-model";
import { _resetLanes } from "../../../../../lib/report-lanes";
import type { Run, RunUnit } from "../../../../../lib/report-store";

const substrate = installJsdom();

afterAll(() => substrate.restore());
beforeEach(() => _resetLanes());

const NAMES = ["at0101-a", "at0102-b", "at0103-c", "at0104-d", "at0105-e", "at0106-f"];

function run(statuses: RunUnit["status"][], finished: boolean): Run {
  const units: RunUnit[] = NAMES.map((name, i) => ({
    name,
    index: i,
    status: statuses[i]!,
    ...(statuses[i] === "pass" || statuses[i] === "fail" ? { secs: 3 } : {}),
    ...(statuses[i] === "fail" ? { title: "it broke", message: "Expected 1\nReceived 0" } : {}),
  }));
  const done = statuses.filter((s) => s === "pass" || s === "fail").length;
  return { runId: "r", label: "app-test", unit: "file", jobs: 2, total: NAMES.length, done, units, finished };
}

async function mount() {
  const { act } = await import("react");
  const { createRoot } = await import("react-dom/client");
  const host = document.createElement("div");
  document.body.appendChild(host);
  const root = createRoot(host);
  return {
    host,
    act,
    render: async (node: React.ReactElement) => {
      await act(async () => root.render(node));
    },
    unmount: async () => {
      await act(async () => root.unmount());
      host.remove();
    },
  };
}

const laneNames = (host: HTMLElement, slot: string) =>
  [...host.querySelectorAll(`[data-slot="${slot}"] [data-slot="report-panel-lane"] .report-panel-name`)].map(
    (n) => n.textContent,
  );

describe("a settled strip", () => {
  test("keeps the rows the running panel ended on, and opens to every result", async () => {
    const { ReportPanel, ReportStrip } = await import("../report-panel");
    const view = await mount();
    // Running: the last two units are in flight, two jobs at a time.
    const live = reportPanelModel(run(["pass", "pass", "pass", "fail", "running", "running"], false), "running", 0);
    await view.render(<ReportPanel m={live} state="running" nowMs={0} laneKey="call-r" />);
    expect(laneNames(view.host, "report-panel-lanes")).toEqual(["at0105-e", "at0106-f"]);

    // Settled: the same two rows, now in their outcomes, and the fold.
    const done = reportPanelModel(run(["pass", "pass", "pass", "fail", "pass", "pass"], true), "finished", 0, {
      callFailed: true,
    });
    await view.render(<ReportStrip m={done} laneKey="call-r" />);
    expect(laneNames(view.host, "report-panel-lanes")).toEqual(["at0105-e", "at0106-f"]);
    const statuses = [...view.host.querySelectorAll('[data-slot="report-panel-lanes"] [data-slot="report-panel-lane"]')].map(
      (r) => r.getAttribute("data-status"),
    );
    expect(statuses).toEqual(["pass", "pass"]);
    const header = view.host.querySelector<HTMLButtonElement>('[data-slot="report-panel-results-header"]');
    expect(header?.textContent).toContain("All results");
    expect(header?.textContent).toContain("6 files");
    expect(header?.getAttribute("aria-expanded")).toBe("false");
    // The red stays at the foot.
    expect(view.host.querySelector('[data-slot="report-panel-red"]')?.textContent).toContain("at0104-d");

    await view.act(async () => header!.click());
    expect(header?.getAttribute("aria-expanded")).toBe("true");
    expect(laneNames(view.host, "report-panel-all")).toEqual(NAMES);
    await view.unmount();
  });

  test("with nothing remembered, draws the last units that landed, one per job", async () => {
    const { ReportStrip } = await import("../report-panel");
    const view = await mount();
    const done = reportPanelModel(run(["pass", "pass", "pass", "pass", "pass", "pass"], true), "finished", 0);
    await view.render(<ReportStrip m={done} laneKey="never-ran-live" />);
    expect(laneNames(view.host, "report-panel-lanes")).toEqual(["at0105-e", "at0106-f"]);
    await view.unmount();
  });
});

describe("a settled strip with child runs", () => {
  const unit = (name: string, index: number, status: RunUnit["status"]): RunUnit => ({
    name,
    index,
    status,
    ...(status === "pass" ? { secs: 2 } : {}),
  });
  const verify = (statuses: [RunUnit["status"], RunUnit["status"]], finished: boolean): Run => ({
    runId: "v",
    label: "arc verify",
    unit: "surface",
    total: 2,
    done: statuses.filter((s) => s === "pass").length,
    units: [unit("rust", 0, statuses[0]), unit("deck", 1, statuses[1])],
    finished,
  });
  const child = (runId: string, label: string, slot: number, status: RunUnit["status"], finished: boolean): Run => ({
    runId,
    label,
    unit: "check",
    total: 2,
    done: status === "pass" ? 2 : 1,
    units: [unit(`${label}-a`, 0, "pass"), unit(`${label}-b`, 1, status)],
    under: { runId: "v", slot },
    finished,
  });
  const childSlots = (host: HTMLElement) =>
    [...host.querySelectorAll('[data-slot="report-panel-child"]')].map((c) => [
      c.getAttribute("data-under"),
      c.getAttribute("data-folded"),
      c.querySelector('[data-slot="report-panel-track"]') !== null,
    ]);

  test("keeps every child drawn when the call returns, and the header folds them", async () => {
    const { ReportPanels, ReportStrips } = await import("../report-panel");
    const view = await mount();
    // Running: rust has landed, deck is still running its checks.
    const live = {
      toolUseId: "call",
      runs: [verify(["pass", "running"], false), child("c1", "clippy", 0, "pass", true), child("c2", "bun", 1, "running", false)],
    };
    await view.render(<ReportPanels entry={live} state="running" nowMs={0} laneKey="call" />);
    expect(childSlots(view.host)).toEqual([
      ["rust", "false", true],
      ["deck", "false", true],
    ]);
    expect(view.host.querySelector('[data-slot="report-panel-children-header"]')?.textContent).toContain("1 of 2");

    // Settled: both children still drawn open, each with its track.
    const done = {
      toolUseId: "call",
      runs: [verify(["pass", "pass"], true), child("c1", "clippy", 0, "pass", true), child("c2", "bun", 1, "pass", true)],
    };
    await view.render(<ReportStrips entry={done} foldKey="call-strip" laneKey="call" />);
    expect(childSlots(view.host)).toEqual([
      ["rust", "false", true],
      ["deck", "false", true],
    ]);
    const header = view.host.querySelector<HTMLButtonElement>('[data-slot="report-panel-children-header"]');
    expect(header?.textContent).toContain("Finished runs");
    expect(header?.getAttribute("aria-expanded")).toBe("true");

    // The header folds every child to its one line, and opens them again.
    await view.act(async () => header!.click());
    expect(childSlots(view.host)).toEqual([
      ["rust", "true", false],
      ["deck", "true", false],
    ]);
    await view.act(async () => header!.click());
    expect(childSlots(view.host)).toEqual([
      ["rust", "false", true],
      ["deck", "false", true],
    ]);
    await view.unmount();
  });

  test("a fold made while the call runs holds when it returns", async () => {
    const { ReportPanels, ReportStrips } = await import("../report-panel");
    const view = await mount();
    const live = {
      toolUseId: "call",
      runs: [verify(["pass", "running"], false), child("c1", "clippy", 0, "pass", true), child("c2", "bun", 1, "running", false)],
    };
    await view.render(<ReportPanels entry={live} state="running" nowMs={0} laneKey="call" />);
    await view.act(async () =>
      view.host.querySelector<HTMLButtonElement>('[data-slot="report-panel-children-header"]')!.click(),
    );
    // The landed child folds; the running one stays open.
    expect(childSlots(view.host)).toEqual([
      ["rust", "true", false],
      ["deck", "false", true],
    ]);

    const done = {
      toolUseId: "call",
      runs: [verify(["pass", "pass"], true), child("c1", "clippy", 0, "pass", true), child("c2", "bun", 1, "pass", true)],
    };
    await view.render(<ReportStrips entry={done} foldKey="call-strip" laneKey="call" />);
    expect(childSlots(view.host)).toEqual([
      ["rust", "true", false],
      ["deck", "true", false],
    ]);
    expect(
      view.host.querySelector('[data-slot="report-panel-children-header"]')?.getAttribute("aria-expanded"),
    ).toBe("false");

    // The expanded panel reads the same choice.
    await view.render(<ReportPanels entry={done} state="finished" nowMs={0} foldKey="call-run" laneKey="call" />);
    expect(childSlots(view.host)).toEqual([
      ["rust", "true", false],
      ["deck", "true", false],
    ]);
    await view.unmount();
  });
});
