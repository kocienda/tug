/**
 * The stress script's tally of a round and its summary by condition.
 */
import { describe, expect, test } from "bun:test";

import { GPU_HANG_SIGNATURE } from "./gpu-health";
import { conditionKey, linesByPid, summarize, summaryTable, tallyRound, type Condition, type StressRecord } from "./gpu-stress";

const helper = (result: "pass" | "fail", gpuPid: number | null, stage: string | null = null, ms = 300) =>
    JSON.stringify({ detail: "", gpu_pid: gpuPid, ms, result, stage });

const gpuLine = (pid: number, text: string) => `2026-12-13 06:12:10.095 Df com.apple.WebKit.GPU[${pid}:54b4c35] ${text}`;
const REGISTER = "(CoreAudio)   HALPlugInManagement.cpp:440    HALPlugInManagement::RegisterPlugIns: skipping in-process plug-ins";

const GPU_LOG = [
    "Timestamp               Ty Process[PID:TID]",
    gpuLine(100, REGISTER),
    gpuLine(100, "(Metal) Metal Compiling Shader"),
    gpuLine(200, "[com.apple.WebKit:Process] GPUProcess::initializeGPUProcess:"),
    gpuLine(300, REGISTER),
    gpuLine(300, "[com.apple.CFBundle:plugin] AddInstanceForFactory: No factory registered for id"),
].join("\n");

const HANG = (pid: number) =>
    `2026-12-13 06:12:13.101 E  tug-gpu-canary[9:1a2b] [com.apple.WebKit:Process] ${GPU_HANG_SIGNATURE}: GPUProcess with PID ${pid} became unresponsive, terminating it`;

describe("a round's tally", () => {
    test("results, timeouts by the stall stage of their own GPU process, hangs, and CoreAudio setup", () => {
        const round = tallyRound(1, "2026-12-13T14:12:00.000Z", 4.2,
            [helper("pass", 100), helper("pass", 200), helper("fail", 300, "canvas", 10012), "garbage"],
            GPU_LOG,
            [HANG(300)],
        );
        expect(round.results).toEqual([
            { result: "pass", stage: null, ms: 300, gpu_pid: 100 },
            { result: "pass", stage: null, ms: 300, gpu_pid: 200 },
            { result: "fail", stage: "canvas", ms: 10012, gpu_pid: 300 },
            { result: "unknown", stage: null, ms: 0, gpu_pid: null },
        ]);
        expect(round.timeouts).toBe(1);
        expect(round.timeout_stages).toEqual({ coreaudio: 1 });
        expect(round.hung).toEqual([{ pid: 300, stage: "coreaudio" }]);
        // 100 and 300 set up CoreAudio; 200 never did; the garbage line's process is unread.
        expect(round.coreaudio_setup).toEqual({ yes: 2, no: 1, unknown: 1 });
    });

    test("a failed canary whose GPU process logged nothing is unknown", () => {
        const round = tallyRound(1, "", 4.2, [helper("fail", 999, "load", 15000)], GPU_LOG, []);
        expect(round.timeout_stages).toEqual({ unknown: 1 });
        expect(round.coreaudio_setup).toEqual({ yes: 0, no: 0, unknown: 1 });
    });

    test("the GPU log is grouped by pid, without its header", () => {
        const byPid = linesByPid(GPU_LOG);
        expect([...byPid.keys()]).toEqual([100, 200, 300]);
        expect(byPid.get(300)).toHaveLength(2);
    });
});

describe("the summary", () => {
    const condition = (over: Partial<Condition>): Condition => ({
        audio_apps: { "Audio Hijack": true, SoundSource: true },
        hal_plugins: [],
        load_flag: false,
        load1_start: 3,
        ncpu: 16,
        n: 8,
        ...over,
    });
    const record = (c: Condition, timeouts: number): StressRecord => ({
        recorded_at: "",
        condition: c,
        rounds: [
            {
                round: 1,
                started_at: "",
                load1: c.load1_start,
                results: Array.from({ length: c.n }, (_, i) => ({ result: i < timeouts ? "fail" : "pass", stage: null, ms: 1, gpu_pid: i })),
                timeouts,
                timeout_stages: timeouts ? { coreaudio: timeouts } : {},
                hung: Array.from({ length: timeouts }, (_, i) => ({ pid: i, stage: "coreaudio" as const })),
                coreaudio_setup: { yes: c.n, no: 0, unknown: 0 },
            },
        ],
    });

    test("runs group by condition, in the order first seen", () => {
        const idle = condition({});
        const loaded = condition({ n: 30, load_flag: true, load1_start: 20 });
        const rows = summarize([record(idle, 0), record(loaded, 2), record(idle, 1), record(loaded, 3)]);
        expect(rows.map((r) => r.condition)).toEqual([conditionKey(idle), conditionKey(loaded)]);
        expect(rows[0]).toMatchObject({ runs: 2, rounds: 2, canaries: 16, timeouts: 1, timeout_stages: { coreaudio: 1 }, load1: [3, 3], slowest_pass_ms: 1 });
        expect(rows[1]).toMatchObject({ runs: 2, canaries: 60, timeouts: 5, hung: 5, hung_stages: { coreaudio: 5 } });
    });

    test("closing the audio apps is a condition of its own", () => {
        const closed = condition({ audio_apps: { "Audio Hijack": false, SoundSource: false } });
        expect(conditionKey(closed)).toBe("n=8, load off, AudioHijack off, SoundSource off");
        expect(conditionKey(closed)).not.toBe(conditionKey(condition({})));
    });

    test("the table has a row per condition, and says when nothing is recorded", () => {
        const table = summaryTable(summarize([record(condition({}), 0), record(condition({ load_flag: true }), 1)]));
        expect(table.split("\n")).toHaveLength(3);
        expect(table).toContain("1 (coreaudio 1)");
        expect(summaryTable([])).toBe("no stress runs recorded");
    });
});
