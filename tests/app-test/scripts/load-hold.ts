/**
 * load-hold.ts — whether the machine is too busy to launch another app-test instance.
 *
 * On 2026-12-13 a JOBS=4 run beside a `rustc` build put about 35 WebKit GPU processes up in two
 * minutes at a load of 40 on 16 cores, and three of them stalled in CoreAudio setup. The recipe
 * asks this before each launch and holds while the answer is `hold`, re-asking every 5 s, for at
 * most `TUG_APPTEST_LOAD_HOLD_MAX_SECS` (600) at a time; then it launches one file and asks again,
 * so a machine that never eases slows a run and never stops it.
 *
 *     bun load-hold.ts          → go | hold\t<why>
 *
 * The rule (`holdDecision`) reads the one-minute load average (`sysctl -n vm.loadavg`) against the
 * core count (`hw.ncpu`), and whether a build is running (`pgrep -x` over the build processes):
 * hold when a build is running and the load is at least `ncpu × BUILD_FACTOR`, or when the load
 * alone is at least `ncpu × ALONE_FACTOR`. It always exits 0, and says `go` on any error, because
 * a check that cannot run must never stop a run. `TUG_APPTEST_LOAD_HOLD=0` always says `go`.
 *
 * The factors were measured on 2026-12-13, on 16 cores: a core-tier run (23 files, JOBS=4) beside
 * the user's own working apps (the release and debug Tug's `tugcast`s, a running Liven debug app,
 * a `buck` daemon) peaked at a one-minute load of 27.9, with the machine at 26 before it began and
 * no `rustc` running.
 * `ALONE_FACTOR = 2.5` puts the alone threshold at 40, so that peak sits 30 % below it; the
 * 2026-12-13 shape, load 40 beside `rustc`, holds under either rule, and `BUILD_FACTOR = 2.0`
 * holds a build that pushes the load past 32. The stress script found no sign that starts bunched
 * together raise timeouts at equal load, so no gap is added between launches.
 */

import { BUILD_PROCESSES } from "./gpu-health";

/** Hold while a build runs and the load is at least `ncpu ×` this. */
export const BUILD_FACTOR = 2.0;
/** Hold, build or not, while the load is at least `ncpu ×` this. */
export const ALONE_FACTOR = 2.5;

/** `sysctl -n vm.loadavg` (`{ 1.23 4.56 7.89 }`) read as its three averages, or null. */
export function parseLoadavg(text: string): { load1: number; load5: number; load15: number } | null {
    const m = /^\s*\{\s*([\d.]+)\s+([\d.]+)\s+([\d.]+)\s*\}\s*$/.exec(text);
    if (!m) return null;
    const [load1, load5, load15] = [m[1], m[2], m[3]].map(Number);
    return [load1, load5, load15].every(Number.isFinite) ? { load1, load5, load15 } : null;
}

export type HoldDecision = { hold: false } | { hold: true; why: string };

/** Whether to hold the next launch. */
export function holdDecision(s: {
    load1: number;
    ncpu: number;
    buildRunning: boolean;
    buildName?: string;
    enabled?: boolean;
}): HoldDecision {
    if (s.enabled === false || !(s.ncpu > 0)) return { hold: false };
    const load = `load ${s.load1.toFixed(1)} on ${s.ncpu} cores`;
    if (s.buildRunning && s.load1 >= s.ncpu * BUILD_FACTOR) {
        return { hold: true, why: `${load} beside ${s.buildName ?? "a build"}` };
    }
    if (s.load1 >= s.ncpu * ALONE_FACTOR) return { hold: true, why: load };
    return { hold: false };
}

/** The decision as the one line the recipe reads. */
export function decisionLine(d: HoldDecision): string {
    return d.hold ? `hold\t${d.why.replace(/[\t\n]/g, " ")}` : "go";
}

function main(): string {
    const sysctl = (key: string) => Bun.spawnSync(["/usr/sbin/sysctl", "-n", key]).stdout.toString();
    const avg = parseLoadavg(sysctl("vm.loadavg"));
    const ncpu = Number(sysctl("hw.ncpu").trim());
    if (!avg || !Number.isFinite(ncpu)) return "go";
    const buildName = BUILD_PROCESSES.find((p) => Bun.spawnSync(["/usr/bin/pgrep", "-x", p]).exitCode === 0);
    return decisionLine(
        holdDecision({
            load1: avg.load1,
            ncpu,
            buildRunning: buildName !== undefined,
            buildName,
            enabled: process.env.TUG_APPTEST_LOAD_HOLD !== "0",
        }),
    );
}

if (import.meta.main) {
    let line = "go";
    try {
        line = main();
    } catch {
        // A check that cannot run says go.
    }
    console.log(line);
}
