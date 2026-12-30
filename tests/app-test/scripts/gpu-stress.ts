/**
 * gpu-stress.ts — start many GPU canaries at once, and say where the ones that time out were stuck.
 *
 * On 2026-12-13 three of the app-test runner's own WebKit GPU processes stalled in CoreAudio HAL
 * plug-in registration under load, and the machine was fine. This script asks how that depends
 * on what the machine is doing: it starts `--n` copies of the canary helper (`tug-gpu-canary`, the
 * same canary the recipe and the app run) at the same instant, `--rounds` times, optionally with
 * every core kept busy (`--load` runs one `/usr/bin/yes` per core for the length of the run). After
 * each round it reads the log since the round began, and records:
 *
 * - each canary's result, its failed stage and its time;
 * - every GPU process the log says was declared unresponsive, with the stage its own log places it
 *   in (Table T01 in `gpu-health.ts`);
 * - the stall stage of each failed canary's own GPU process;
 * - for every canary's GPU process, whether its log shows it setting up CoreAudio at all, which
 *   says whether a page that plays no audio still pays for audio setup.
 *
 *     bun gpu-stress.ts [--n 8] [--rounds 3] [--load] [--deadline 10]
 *     bun gpu-stress.ts --summary
 *
 * A run is recorded, with the machine's condition (whether Audio Hijack and SoundSource were
 * running, the HAL plug-ins installed, the load flag, the load at the start, the core count), to
 * `~/Library/Application Support/Tug/apptest-stalls/stress/<UTC>.json`. `--summary` reads every
 * recorded run and prints one row per condition: canaries, timeouts, the timeouts' stall stages,
 * hung GPU processes, and how many canaries set up CoreAudio. It never quits the user's audio apps;
 * a run with them closed is a run the user starts, and it fills its own row.
 *
 * The whole run holds the machine-wide app-test gate (`tugtool host gate run --name apptest`), so
 * it never overlaps an app-test run, and it reports each round as a unit (`tugtool report unit`).
 * Inside the gate it asks burse for a quiet Mac (`tugrust/scripts/burse-run.sh --quiet --wait=60`),
 * as an app-test run does, so that while it measures, the other projects that ask burse keep to one
 * core each. It starts after that wait whatever the answer, and at once on a Mac with no burse.
 */

import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join, resolve } from "node:path";

import {
    canaryBin,
    classifyStage,
    gpuHangLines,
    hungGpuPids,
    logShowArgs,
    machineCondition,
    parseCanaryJson,
    utcStamp,
    type StallStage,
} from "./gpu-health";

export interface Condition {
    audio_apps: Record<string, boolean>;
    hal_plugins: { name: string; version: string | null }[];
    load_flag: boolean;
    load1_start: number | null;
    ncpu: number | null;
    n: number;
}

export interface RoundRecord {
    round: number;
    started_at: string;
    /** The one-minute load average as the round started. */
    load1: number | null;
    results: { result: string; stage: string | null; ms: number; gpu_pid: number | null }[];
    timeouts: number;
    timeout_stages: Record<string, number>;
    hung: { pid: number; stage: StallStage }[];
    coreaudio_setup: { yes: number; no: number; unknown: number };
}

export interface StressRecord {
    recorded_at: string;
    condition: Condition;
    rounds: RoundRecord[];
}

/** The lines of a `log show --style compact` read of GPU processes, grouped by pid. */
export function linesByPid(gpuLog: string): Map<number, string[]> {
    const byPid = new Map<number, string[]>();
    for (const line of gpuLog.split("\n")) {
        const m = /com\.apple\.WebKit\.GPU\[(\d+):/.exec(line);
        if (!m) continue;
        const pid = Number(m[1]);
        const list = byPid.get(pid) ?? [];
        list.push(line);
        byPid.set(pid, list);
    }
    return byPid;
}

/**
 * One round's tally from what the helpers printed, the GPU processes' log since the round began,
 * and the hang lines in that window.
 */
export function tallyRound(round: number, startedAt: string, load1: number | null, helperOutputs: string[], gpuLog: string, hangLines: string[]): RoundRecord {
    const byPid = linesByPid(gpuLog);
    const stageOf = (pid: number | null): StallStage => (pid !== null && byPid.has(pid) ? classifyStage(byPid.get(pid)!).stage : "unknown");
    const results: RoundRecord["results"] = [];
    const timeoutStages: Record<string, number> = {};
    const setup = { yes: 0, no: 0, unknown: 0 };
    for (const out of helperOutputs) {
        const r = parseCanaryJson(out);
        if (r.result === "unknown") {
            results.push({ result: "unknown", stage: null, ms: 0, gpu_pid: null });
            setup.unknown++;
            continue;
        }
        results.push({ result: r.result, stage: r.result === "fail" ? r.stage : null, ms: r.ms, gpu_pid: r.gpuPid });
        if (r.result === "fail") {
            const stage = stageOf(r.gpuPid);
            timeoutStages[stage] = (timeoutStages[stage] ?? 0) + 1;
        }
        const lines = r.gpuPid !== null ? byPid.get(r.gpuPid) : undefined;
        if (!lines) setup.unknown++;
        else if (lines.some((l) => classifyStage([l]).stage === "coreaudio")) setup.yes++;
        else setup.no++;
    }
    return {
        round,
        started_at: startedAt,
        load1,
        results,
        timeouts: results.filter((r) => r.result === "fail").length,
        timeout_stages: timeoutStages,
        hung: hungGpuPids(hangLines).map((pid) => ({ pid, stage: stageOf(pid) })),
        coreaudio_setup: setup,
    };
}

/** The condition a summary row groups by. */
export function conditionKey(c: Condition): string {
    const apps = Object.entries(c.audio_apps)
        .sort(([a], [b]) => a.localeCompare(b))
        .map(([app, on]) => `${app.replace(/\s+/g, "")} ${on ? "on" : "off"}`)
        .join(", ");
    return `n=${c.n}, load ${c.load_flag ? "on" : "off"}${apps ? `, ${apps}` : ""}`;
}

export interface SummaryRow {
    condition: string;
    runs: number;
    rounds: number;
    canaries: number;
    timeouts: number;
    timeout_stages: Record<string, number>;
    hung: number;
    hung_stages: Record<string, number>;
    coreaudio_setup: { yes: number; no: number; unknown: number };
    load1: number[];
    /** The slowest canary that passed, in ms. */
    slowest_pass_ms: number;
}

/** Every recorded run folded into one row per condition, in the order conditions were first seen. */
export function summarize(records: StressRecord[]): SummaryRow[] {
    const rows = new Map<string, SummaryRow>();
    for (const rec of records) {
        const key = conditionKey(rec.condition);
        const row = rows.get(key) ?? {
            condition: key,
            runs: 0,
            rounds: 0,
            canaries: 0,
            timeouts: 0,
            timeout_stages: {},
            hung: 0,
            hung_stages: {},
            coreaudio_setup: { yes: 0, no: 0, unknown: 0 },
            load1: [],
            slowest_pass_ms: 0,
        };
        row.runs++;
        for (const round of rec.rounds) {
            row.rounds++;
            const load1 = round.load1 ?? rec.condition.load1_start;
            if (load1 !== null && load1 !== undefined) row.load1.push(load1);
            for (const r of round.results) if (r.result === "pass") row.slowest_pass_ms = Math.max(row.slowest_pass_ms, r.ms);
            row.canaries += round.results.length;
            row.timeouts += round.timeouts;
            for (const [stage, n] of Object.entries(round.timeout_stages)) row.timeout_stages[stage] = (row.timeout_stages[stage] ?? 0) + n;
            row.hung += round.hung.length;
            for (const h of round.hung) row.hung_stages[h.stage] = (row.hung_stages[h.stage] ?? 0) + 1;
            row.coreaudio_setup.yes += round.coreaudio_setup.yes;
            row.coreaudio_setup.no += round.coreaudio_setup.no;
            row.coreaudio_setup.unknown += round.coreaudio_setup.unknown;
        }
        rows.set(key, row);
    }
    return [...rows.values()];
}

/** The summary as the table `--summary` prints. */
export function summaryTable(rows: SummaryRow[]): string {
    if (rows.length === 0) return "no stress runs recorded";
    const stages = (s: Record<string, number>) =>
        Object.keys(s).length ? Object.entries(s).map(([k, v]) => `${k} ${v}`).join(", ") : "-";
    const lines = ["condition | runs | rounds | canaries | timeouts (stall stage) | hung (stage) | set up CoreAudio | slowest pass | load1 per round"];
    for (const r of rows) {
        const load = r.load1.length ? r.load1.map((l) => l.toFixed(1)).join(" ") : "-";
        lines.push(
            `${r.condition} | ${r.runs} | ${r.rounds} | ${r.canaries} | ${r.timeouts} (${stages(r.timeout_stages)}) | ${r.hung} (${stages(r.hung_stages)}) | ${r.coreaudio_setup.yes} of ${r.coreaudio_setup.yes + r.coreaudio_setup.no}${r.coreaudio_setup.unknown ? ` (${r.coreaudio_setup.unknown} unread)` : ""} | ${r.slowest_pass_ms} ms | ${load}`,
        );
    }
    return lines.join("\n");
}

/** Where stress runs are recorded. */
export function stressDir(env: Record<string, string | undefined> = process.env): string {
    return env.TUG_GPU_STRESS_DIR || join(homedir(), "Library", "Application Support", "Tug", "apptest-stalls", "stress");
}

function readRecords(dir: string): StressRecord[] {
    if (!existsSync(dir)) return [];
    const out: StressRecord[] = [];
    for (const name of readdirSync(dir).sort()) {
        if (!name.endsWith(".json")) continue;
        try {
            out.push(JSON.parse(readFileSync(join(dir, name), "utf8")));
        } catch {
            // A record cut short says nothing.
        }
    }
    return out;
}

function report(...args: string[]): void {
    try {
        Bun.spawnSync(["tugtool", "report", "unit", ...args], { stdout: "ignore", stderr: "ignore" });
    } catch {
        // Reporting is a view; a run never depends on it.
    }
}

async function logText(args: string[]): Promise<string> {
    try {
        const proc = Bun.spawn(["/usr/bin/log", ...args], { stdout: "pipe", stderr: "ignore" });
        const timer = setTimeout(() => proc.kill(), 60_000);
        const text = await new Response(proc.stdout).text();
        clearTimeout(timer);
        return text;
    } catch {
        return "";
    }
}

async function runHelper(bin: string, deadline: number): Promise<string> {
    try {
        const proc = Bun.spawn([bin, "--deadline", String(deadline)], { stdout: "pipe", stderr: "ignore" });
        const timer = setTimeout(() => proc.kill(9), (deadline + 5) * 1000);
        const text = await new Response(proc.stdout).text();
        await proc.exited;
        clearTimeout(timer);
        return text || JSON.stringify({ result: "fail", stage: "load", ms: (deadline + 5) * 1000, gpu_pid: null, detail: "killed at the deadline" });
    } catch {
        return "";
    }
}

function argValue(argv: string[], flag: string): string | null {
    const at = argv.indexOf(flag);
    return at >= 0 && at + 1 < argv.length ? argv[at + 1] : null;
}

async function stress(argv: string[]): Promise<void> {
    const n = Math.max(1, Number(argValue(argv, "--n")) || 8);
    const rounds = Math.max(1, Number(argValue(argv, "--rounds")) || 3);
    const deadline = Math.max(1, Number(argValue(argv, "--deadline")) || 10);
    const withLoad = argv.includes("--load");
    const bin = canaryBin();
    if (!existsSync(bin)) {
        console.error(`no canary helper at ${bin}; build it with tugrust/scripts/compile-gpu-canary.sh`);
        process.exit(1);
    }

    const before = machineCondition();
    const condition: Condition = {
        audio_apps: before.audioApps,
        hal_plugins: before.halPlugins,
        load_flag: withLoad,
        load1_start: before.load.load1,
        ncpu: before.load.ncpu,
        n,
    };
    const burners: ReturnType<typeof Bun.spawn>[] = [];
    const stopBurners = () => {
        for (const b of burners) b.kill(9);
    };
    process.on("SIGINT", () => {
        stopBurners();
        process.exit(130);
    });
    process.on("SIGTERM", () => {
        stopBurners();
        process.exit(143);
    });
    if (withLoad) {
        for (let i = 0; i < (condition.ncpu ?? 8); i++) {
            burners.push(Bun.spawn(["/usr/bin/yes"], { stdout: "ignore", stderr: "ignore" }));
        }
        // Let the one-minute load average climb before the first round; each round records
        // the load it started at.
        await Bun.sleep(20_000);
    }

    const names = Array.from({ length: rounds }, (_, i) => `round-${i + 1}`);
    report("plan", "gpu-stress", "--unit", "round", "--of", ...names);
    const record: StressRecord = { recorded_at: new Date().toISOString(), condition, rounds: [] };
    try {
        for (let i = 0; i < rounds; i++) {
            report("start", "gpu-stress", names[i]);
            const load1 = machineCondition().load.load1;
            const started = new Date(Date.now() - 1000);
            const outputs = await Promise.all(Array.from({ length: n }, () => runHelper(bin, deadline)));
            // Give the log a moment to take the last lines before reading it back.
            await Bun.sleep(1500);
            const since = Math.floor(started.getTime() / 1000);
            const [gpuLog, hangLog] = await Promise.all([
                logText(["show", "--start", utcStamp(started), "--style", "compact", "--predicate", 'process == "com.apple.WebKit.GPU"']),
                logText(logShowArgs({ since })),
            ]);
            const round = tallyRound(i + 1, started.toISOString(), load1, outputs, gpuLog, gpuHangLines(hangLog));
            record.rounds.push(round);
            const passed = round.results.filter((r) => r.result === "pass").length;
            console.log(
                `round ${i + 1}/${rounds} (load ${load1 ?? "?"}): ${passed}/${n} passed, ${round.timeouts} timed out` +
                    (round.timeouts ? ` (${Object.entries(round.timeout_stages).map(([k, v]) => `${k} ${v}`).join(", ")})` : "") +
                    `, ${round.hung.length} GPU process(es) declared unresponsive, ${round.coreaudio_setup.yes} of ${n} set up CoreAudio`,
            );
            if (round.timeouts) {
                report("done", "gpu-stress", names[i], "fail", "--passed", String(passed), "--total", String(n), "--title", "canaries timed out", "--message", `${round.timeouts} of ${n} timed out`);
            } else {
                report("done", "gpu-stress", names[i], "pass", "--passed", String(passed), "--total", String(n));
            }
        }
    } finally {
        stopBurners();
        report("finish", "gpu-stress");
    }
    const dir = stressDir();
    mkdirSync(dir, { recursive: true });
    const path = join(dir, `${record.recorded_at.slice(0, 19).replace(/:/g, "-")}Z.json`);
    writeFileSync(path, JSON.stringify(record, null, 2) + "\n");
    console.log(`recorded ${path}`);
}

async function main(argv: string[]): Promise<void> {
    if (argv.includes("--summary")) {
        console.log(summaryTable(summarize(readRecords(stressDir()))));
        return;
    }
    if (!process.env.TUG_GPU_STRESS_GATED) {
        // Hold the machine-wide app-test gate for the whole run, re-entering this script under it,
        // and inside the gate ask burse for a quiet Mac.
        const tugtool = resolve(import.meta.dir, "../../../tugrust/target/debug/tugtool");
        const burseRun = resolve(import.meta.dir, "../../../tugrust/scripts/burse-run.sh");
        const quiet = [burseRun, "--quiet", "--wait=60", "--what", "gpu-stress", "--"];
        const proc = Bun.spawn([tugtool, "host", "gate", "run", "--name", "apptest", "--label", "gpu-stress", "--", ...quiet, "bun", import.meta.path, ...argv], {
            stdout: "inherit",
            stderr: "inherit",
            env: { ...process.env, TUG_GPU_STRESS_GATED: "1" },
        });
        process.exit(await proc.exited);
    }
    await stress(argv);
}

if (import.meta.main) {
    await main(process.argv.slice(2));
}
