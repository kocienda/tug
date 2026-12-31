/**
 * The charts drawn from a transcript's own record.
 */

import { beforeAll, describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";

import { runMeasureLoop } from "@/lib/chart/chart-measure";
import type { ChartRound } from "@/lib/lazy/load-tuggraphics";

import { compile_round, initSync } from "../../../../crates/tuggraphics-wasm/pkg/tuggraphics_wasm.js";
import { type SessionTurn, sessionHeadSpec } from "../figures";

const ENGINE = join(import.meta.dir, "../../../../crates/tuggraphics-wasm/pkg/tuggraphics_wasm_bg.wasm");

beforeAll(() => {
  initSync({ module: readFileSync(ENGINE) });
});

interface Spec {
  form: string;
  title: string;
  subtitle?: string;
  categories?: string[];
  series?: { values: number[] }[];
}

/** `source` read back, once the chart engine itself has drawn it. */
function compiled(source: string | null): Spec | null {
  if (source === null) return null;
  const opts = JSON.stringify({ id_prefix: "t", motion: false, layers: "chart" });
  const round = runMeasureLoop(
    (table) => compile_round(source, opts, JSON.stringify(table)) as ChartRound,
    (_role, text) => ({ w: text.length * 6, a: 10, d: 3 }),
  );
  expect(round.status).toBe("done");
  return JSON.parse(source) as Spec;
}

describe("the session's turns", () => {
  /** Finished turns that worked for `secs` each, all settled but the last. */
  const turnsOf = (secs: readonly number[]): SessionTurn[] =>
    secs.map((sec, at) => ({ origin: "user", activeMs: sec * 1000, settled: at < secs.length - 1 }));
  const head = (turns: readonly SessionTurn[], first = 1): Spec | null => compiled(sessionHeadSpec(turns, first));

  test("say so when a few of them took over half the time", () => {
    const spec = head(turnsOf([106, 327, 18, 1134, 29, 328, 675, 63, 145, 201]));
    expect(spec?.title).toBe("2 of these 10 turns took over half the time");
    expect(spec?.subtitle).toBeUndefined();
    expect(spec?.categories).toEqual(["1", "2", "3", "4", "5", "6", "7", "8", "9", "10"]);
    expect(spec?.series?.[0].values.slice(0, 2)).toEqual([106, 327]);
  });

  test("are counted, with their time in all, when none stand out", () => {
    expect(head(turnsOf([60, 60, 60]))?.title).toBe("3 turns, 3m 00s of work");
    // Two of four is more than a third of them.
    expect(head(turnsOf([90, 90, 60, 60]))?.title).toBe("4 turns, 5m 00s of work");
    // A session kept from before turns were timed still draws.
    expect(head(turnsOf([0, 0, 0]))?.title).toBe("3 turns, 0ms of work");
  });

  test("leave out the shell's, which keep their numbers", () => {
    const turns = turnsOf([10, 20, 30, 40, 50]);
    turns[1] = { ...turns[1], origin: "shell" };
    turns[2] = { ...turns[2], origin: "refs" };
    expect(head(turns)?.categories).toEqual(["1", "4", "5"]);
  });

  test("are the latest sixty, and say which", () => {
    const spec = head(turnsOf(Array.from({ length: 100 }, () => 10)));
    expect(spec?.categories).toHaveLength(60);
    expect(spec?.subtitle).toBe("Turns 41 to 100");
    expect(spec?.title).toBe("60 turns, 10m 00s of work");
  });

  test("keep the session's numbers when only its later ones are loaded", () => {
    const spec = head(turnsOf([10, 20, 30]), 41);
    expect(spec?.categories).toEqual(["41", "42", "43"]);
    expect(spec?.subtitle).toBe("Turns 41 to 43");
  });

  test("are not drawn until two have settled", () => {
    expect(head([])).toBeNull();
    expect(head(turnsOf([10]))).toBeNull();
    expect(head(turnsOf([10, 20]))).toBeNull();
    expect(head(turnsOf([10, 20]).map((turn) => ({ ...turn, settled: true })))).not.toBeNull();
    // A shell exchange settles nothing.
    const [one, two] = turnsOf([10, 20]);
    expect(head([one, { ...one, origin: "shell" }, two])).toBeNull();
  });
});
