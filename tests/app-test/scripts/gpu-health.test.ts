/**
 * The GPU health check: which log lines are hangs, what an instance's reading looks like,
 * that the evidence only ever makes the machine suspect, and how the canary's answer is read.
 */
import { describe, expect, test } from "bun:test";
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, utimesSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import {
    APPTEST_BUNDLE_ID,
    GPU_HANG_SIGNATURE,
    bootSecs,
    buildReading,
    canaryFromLine,
    coreaudiodShell,
    loadavg1,
    canaryLine,
    clampToBoot,
    classifyStage,
    gpuHangLines,
    hungGpuPids,
    judge,
    killable,
    logShowArgs,
    nextRung,
    parseCanaryJson,
    readingsSince,
    recoverCoreaudiod,
    spanSecs,
    stallReadings,
    utcStamp,
    verdictLine,
} from "./gpu-health";

const HANG = (proc: string, pid: number) =>
    `2026-11-22 06:28:42.101 E  ${proc}[${pid}:1a2b] [com.apple.WebKit:Process] ${GPU_HANG_SIGNATURE}: GPUProcess with PID ${pid + 2} became unresponsive, terminating it`;

describe("gpuHangLines", () => {
    test("every app's hang counts, Safari's as well as Tug's", () => {
        const text = ["Timestamp               Ty Process[PID:TID]", HANG("Tug", 1773), HANG("Safari", 812)].join("\n");
        expect(gpuHangLines(text)).toHaveLength(2);
    });

    test("log naming the signature in its own arguments is not a hang", () => {
        const self = `2026-11-22 07:23:27.764 Df log[49716:ce53b] [com.apple.log:] log run noninteractively, parent: 49715 (zsh), args: '/usr/bin/log' 'show' '--predicate' 'eventMessage CONTAINS "${GPU_HANG_SIGNATURE}"'`;
        expect(gpuHangLines(self)).toEqual([]);
    });
});

describe("stallReadings", () => {
    test("each instance's trigger is read, and a missing directory is none", () => {
        const dir = mkdtempSync(join(tmpdir(), "gpu-health-"));
        const reading = join(dir, "apptest-wt-f1-abc-2026-11-22T06-28-50Z");
        mkdirSync(reading);
        writeFileSync(
            join(reading, "trigger.json"),
            JSON.stringify({ kind: "page-load", instance: "apptest-wt-f1-abc", trigger: "budget-elapsed", elapsed_ms: 8004 }),
        );
        mkdirSync(join(dir, "not-a-reading"));
        utimesSync(join(reading, "trigger.json"), 1_797_200_000, 1_797_200_000);
        expect(stallReadings(dir)).toEqual([
            { dir: reading, instance: "apptest-wt-f1-abc", trigger: "budget-elapsed", elapsedMs: 8004, mtimeSecs: 1_797_200_000 },
        ]);
        expect(stallReadings(join(dir, "absent"))).toEqual([]);
    });

    test("a trigger caught mid-write still counts", () => {
        const dir = mkdtempSync(join(tmpdir(), "gpu-health-"));
        mkdirSync(join(dir, "r"));
        writeFileSync(join(dir, "r", "trigger.json"), "{\"kind\":");
        expect(stallReadings(dir)).toHaveLength(1);
    });

    test("a reading written before the judged-since mark has already been answered", () => {
        const at = (dir: string, mtimeSecs: number) => ({ dir, instance: null, trigger: null, elapsedMs: null, mtimeSecs });
        const readings = [at("/s/old", 100), at("/s/edge", 200), at("/s/new", 300)];
        expect(readingsSince(readings, 200).map((r) => r.dir)).toEqual(["/s/edge", "/s/new"]);
    });
});

describe("judge", () => {
    const reading = { dir: "/s/r", instance: "apptest-x", trigger: "terminated-during-load", elapsedMs: 3000, mtimeSecs: 0 };

    test("nothing is healthy", () => {
        expect(judge([], [])).toEqual({ verdict: "ok" });
    });

    test("one hang is only a suspicion", () => {
        expect(judge([HANG("Tug", 1)], []).verdict).toBe("suspect");
    });

    test("any number of hangs is only a suspicion", () => {
        const v = judge([HANG("Tug", 1), HANG("Safari", 2), HANG("Tug", 3)], []);
        expect(v.verdict).toBe("suspect");
        expect(v.verdict !== "ok" && v.why).toContain("3 WebKit GPU processes were declared unresponsive");
    });

    test("a reading is a suspicion and names the instance", () => {
        const v = judge([], [reading]);
        expect(v.verdict).toBe("suspect");
        expect(v.verdict !== "ok" && v.why).toContain("apptest-x");
        expect(v.verdict !== "ok" && v.why).toContain("terminated-during-load, 3.0s");
    });

    test("the line the recipe reads holds one tab and no newline", () => {
        expect(verdictLine({ verdict: "ok" })).toBe("ok");
        const line = verdictLine({ verdict: "suspect", why: "a\tb\nc" });
        expect(line).toBe("suspect\ta b c");
    });
});

describe("the canary's answer", () => {
    test("a pass line", () => {
        const r = parseCanaryJson('{"detail":"every stage completed","gpu_pid":77313,"ms":354,"result":"pass","stage":null}\n');
        expect(r).toEqual({ result: "pass", ms: 354, gpuPid: 77313 });
        expect(canaryLine(r)).toBe("pass\t354\t77313");
    });

    test("a fail line names its stage", () => {
        const r = parseCanaryJson('{"detail":"forced\\tby a test","gpu_pid":null,"ms":0,"result":"fail","stage":"canvas"}');
        expect(r).toEqual({ result: "fail", stage: "canvas", ms: 0, gpuPid: null, detail: "forced\tby a test" });
        expect(canaryLine(r)).toBe("fail\tcanvas\t0\t-\tforced by a test");
    });

    test("anything else is unknown, never a verdict", () => {
        expect(parseCanaryJson("").result).toBe("unknown");
        expect(parseCanaryJson("dyld: library not loaded\n{not json").result).toBe("unknown");
        expect(parseCanaryJson('{"result":"maybe"}').result).toBe("unknown");
        expect(canaryLine({ result: "unknown", why: "no\thelper" })).toBe("unknown\tno helper");
    });
});

/**
 * The last lines of GPU process 91700, one of the three that hung on 2026-12-13, as
 * `log show --style compact --predicate 'processID == 91700'` printed them: it stalled after
 * CoreAudio HAL plug-in registration, and its very last line names no stage.
 */
const HUNG_IN_COREAUDIO = [
    "2026-12-13 06:12:10.083 Df com.apple.WebKit.GPU[91700:54b4c35] [com.apple.xpc:connection] [0x7587110640] invalidated after a failed init",
    "2026-12-13 06:12:10.083 Df com.apple.WebKit.GPU[91700:54b4c35] [com.apple.cameracapture:] <<<< AVAUVoiceIOChatFlavor >>>> AVAUVoiceIOInitializeListenersForBundleID: for <private> -> <private>",
    "2026-12-13 06:12:10.083 Df com.apple.WebKit.GPU[91700:54b4c35] (CoreAudio)             HALSystem.cpp:135    Enabling HAL Voice Isolation support",
    "2026-12-13 06:12:10.083 A  com.apple.WebKit.GPU[91700:54b4c35] (TCC) TCCAccessRequest() IPC",
    "2026-12-13 06:12:10.083 Df com.apple.WebKit.GPU[91700:54b4c35] [com.apple.xpc:connection] [0x7587110640] activating connection: mach=true listener=false peer=false name=com.apple.tccd",
    "2026-12-13 06:12:10.090 Df com.apple.WebKit.GPU[91700:54b4c35] [com.apple.cameracapture:] <<<< AVAUVoiceIOChatFlavor >>>> AVAUVoiceIOSetSupportedChatFlavorsForBundleID: <private>-><private> setting to: <private>",
    "2026-12-13 06:12:10.095 Df com.apple.WebKit.GPU[91700:54b4c35] (CoreAudio)   HALPlugInManagement.cpp:440    HALPlugInManagement::RegisterPlugIns: skipping in-process plug-ins",
    "2026-12-13 06:12:10.095 E  com.apple.WebKit.GPU[91700:54b4c35] [com.apple.CFBundle:plugin] AddInstanceForFactory: No factory registered for id <CFUUID 0x75871b4400> F8BB1C28-BAE8-11D6-9C31-00039315CD46",
];

describe("the stage a stall was stuck in", () => {
    test("the 2026-12-13 stall sat in CoreAudio", () => {
        const { stage, line } = classifyStage(HUNG_IN_COREAUDIO);
        expect(stage).toBe("coreaudio");
        expect(line).toContain("HALPlugInManagement::RegisterPlugIns");
    });

    test("Metal-shaped and IPC-shaped lines", () => {
        expect(classifyStage(["x RemoteRenderingBackend::createImageBuffer", "x unrelated"]).stage).toBe("metal");
        expect(classifyStage(["x IPC::Connection::sendSyncMessage timed out"]).stage).toBe("ipc");
    });

    test("lines that name no stage are unknown", () => {
        expect(classifyStage(["x Couldn't open <private>", ""])).toEqual({ stage: "unknown", line: "" });
    });

    test("the last classifiable line wins", () => {
        expect(classifyStage([...HUNG_IN_COREAUDIO, "x IOSurface allocation failed"]).stage).toBe("metal");
    });

    test("the hang lines name each hung GPU process once", () => {
        expect(hungGpuPids([HANG("Tug", 1773), HANG("Safari", 812), HANG("Tug", 1773)])).toEqual([1775, 814]);
    });
});

describe("the recovery ladder", () => {
    test("the first failure kills the app-test GPU processes", () => {
        expect(nextRung({ tried: [], stage: "coreaudio" })).toBe("kill-gpu");
    });

    test("a CoreAudio stall then restarts coreaudiod, once", () => {
        expect(nextRung({ tried: ["kill-gpu"], stage: "coreaudio" })).toBe("coreaudiod");
        expect(nextRung({ tried: ["kill-gpu", "coreaudiod"], stage: "coreaudio" })).toBe("stop");
    });

    test("any other stall stops after the kill", () => {
        expect(nextRung({ tried: ["kill-gpu"], stage: "metal" })).toBe("stop");
        expect(nextRung({ tried: ["kill-gpu"], stage: "unknown" })).toBe("stop");
    });
});

describe("which GPU processes are ours to kill", () => {
    const entry = { pid: 900, responsible_pid: 800, responsible_alive: true, responsible_bundle_id: APPTEST_BUNDLE_ID };
    const env = (id: string) => `/x/Tug.app/Contents/MacOS/Tug TUG_INSTANCE_ID=${id} HOME=/Users/u`;

    test("an app-test instance's", () => {
        expect(killable(entry, env("apptest-wt-f1-abc"))).toBe(true);
    });

    test("never a Liven shoot's", () => {
        expect(killable(entry, env("apptest-shoot-1234"))).toBe(false);
    });

    test("never another app's", () => {
        expect(killable({ ...entry, responsible_bundle_id: "com.apple.Safari" }, env("apptest-wt-f1-abc"))).toBe(false);
    });

    test("never one nobody is charged for", () => {
        expect(killable({ ...entry, responsible_pid: null }, env("apptest-wt-f1-abc"))).toBe(false);
        expect(killable({ ...entry, responsible_alive: false }, env("apptest-wt-f1-abc"))).toBe(false);
    });
});

describe("restarting coreaudiod behind the administrator prompt", () => {
    const stub = (body: (dir: string) => string) => {
        const dir = mkdtempSync(join(tmpdir(), "gpu-health-osa-"));
        const path = join(dir, "osascript");
        writeFileSync(path, `#!/bin/bash\n${body(dir)}\n`);
        chmodSync(path, 0o755);
        return { dir, path };
    };

    test("a cancelled prompt is declined", async () => {
        const { path } = stub(() => 'echo "execution error: User canceled. (-128)" >&2; exit 1');
        expect(await recoverCoreaudiod({ osascript: path, deadlineSecs: 30 })).toBe("declined");
    });

    test("an unanswered prompt times out, and osascript is killed", async () => {
        const { dir, path } = stub((dir) => `echo $$ > "${dir}/pid"; exec sleep 30`);
        expect(await recoverCoreaudiod({ osascript: path, deadlineSecs: 1 })).toBe("timeout");
        const pid = Number(readFileSync(join(dir, "pid"), "utf8"));
        let alive = true;
        try {
            process.kill(pid, 0);
        } catch {
            alive = false;
        }
        expect(alive).toBe(false);
    });

    test("an answered prompt runs killall coreaudiod", async () => {
        const { dir, path } = stub((dir) => `printf '%s\\n' "$@" > "${dir}/args"; exit 0`);
        expect(await recoverCoreaudiod({ osascript: path, deadlineSecs: 30 })).toBe("done");
        expect(existsSync(join(dir, "args"))).toBe(true);
        expect(readFileSync(join(dir, "args"), "utf8")).toContain('do shell script "/usr/bin/killall coreaudiod"');
    });
});

describe("logShowArgs", () => {
    test("the predicate leaves log's own lines out", () => {
        const args = logShowArgs({ last: "10m" });
        expect(args.slice(0, 3)).toEqual(["show", "--last", "10m"]);
        expect(args.at(-1)).toContain('process != "log"');
    });

    test("a run's window starts at its start, as one instant whatever the reader's zone", () => {
        const args = logShowArgs({ since: 1_792_908_659 });
        expect(args[1]).toBe("--start");
        expect(args[2]).toBe("2026-10-25 06:10:59+0000");
        expect(utcStamp(new Date(0))).toBe("1970-01-01 00:00:00+0000");
    });
});

describe("clampToBoot", () => {
    const boot = 1_797_171_506;

    test("a hang logged before the restart is outside the window", () => {
        // Four minutes after boot, a ten-minute window would reach six minutes before it.
        expect(clampToBoot({ last: "10m" }, boot + 240, boot)).toEqual({ since: boot });
        expect(clampToBoot({ since: boot - 60 }, boot + 240, boot)).toEqual({ since: boot });
    });

    test("a window wholly after the boot is left as asked", () => {
        expect(clampToBoot({ last: "10m" }, boot + 3600, boot)).toEqual({ last: "10m" });
        expect(clampToBoot({ since: boot + 10 }, boot + 3600, boot)).toEqual({ since: boot + 10 });
    });

    test("an unknown boot or span changes nothing", () => {
        expect(clampToBoot({ last: "10m" }, boot + 240, null)).toEqual({ last: "10m" });
        expect(clampToBoot({ last: "soon" }, boot + 240, boot)).toEqual({ last: "soon" });
    });

    test("the boot instant and the span are read from their own spellings", () => {
        expect(bootSecs("{ sec = 1797171506, usec = 844726 } Sun Dec 13 06:18:26 2026")).toBe(boot);
        expect(bootSecs("")).toBeNull();
        expect(spanSecs("10m")).toBe(600);
        expect(spanSecs("1h")).toBe(3600);
        expect(spanSecs("10 minutes")).toBeNull();
    });
});

describe("the reading a suspect cycle leaves", () => {
    const inputs = {
        capturedAt: "2026-12-13T14:12:30.000Z",
        why: "forced by TUG_APPTEST_GPU_FORCE_SUSPECT",
        hung: [{ pid: 91700, stage: "coreaudio" as const, lastLines: HUNG_IN_COREAUDIO }],
        canary: "fail\tcanvas\t10012\t1846\tthe canvas never reported",
        rungs: ["kill-gpu=killed 2", "coreaudiod=done"],
        coreaudiodLog: "coreaudiod.txt",
        gpuSamples: ["gpu-samples/sample-91700.txt"],
        coreaudiodSample: "sample-coreaudiod.txt",
        windowServerSample: "sample-WindowServer.txt",
        audioApps: { "Audio Hijack": true, SoundSource: true },
        halPlugins: [{ name: "ARK.driver", version: "13.6.1" }],
        load: { load1: 12.3, ncpu: 16, build_running: true },
    };

    test("it carries every field of the reading's shape", () => {
        expect(buildReading(inputs)).toEqual({
            kind: "gpu-suspect",
            captured_at: "2026-12-13T14:12:30.000Z",
            why: "forced by TUG_APPTEST_GPU_FORCE_SUSPECT",
            hung: [{ pid: 91700, stage: "coreaudio", last_lines: HUNG_IN_COREAUDIO }],
            canary: { result: "fail", stage: "canvas", ms: 10012, gpu_pid: 1846, detail: "the canvas never reported" },
            rungs: [
                { rung: "kill-gpu", outcome: "killed 2" },
                { rung: "coreaudiod", outcome: "done" },
            ],
            coreaudiod_log: "coreaudiod.txt",
            samples: { gpu: ["gpu-samples/sample-91700.txt"], coreaudiod: "sample-coreaudiod.txt", WindowServer: "sample-WindowServer.txt" },
            audio_apps: { "Audio Hijack": true, SoundSource: true },
            hal_plugins: [{ name: "ARK.driver", version: "13.6.1" }],
            load: { load1: 12.3, ncpu: 16, build_running: true },
        });
    });

    test("a root sample not taken is null and says it needs root", () => {
        const r = buildReading({ ...inputs, coreaudiodSample: null, windowServerSample: null, rungs: [] });
        expect(r.samples).toEqual({ gpu: ["gpu-samples/sample-91700.txt"], coreaudiod: null, WindowServer: null });
        expect(r.samples_missing).toEqual({
            coreaudiod: expect.stringContaining("needs root"),
            WindowServer: expect.stringContaining("needs root"),
        });
    });

    test("only the last twenty lines of a hung process are kept", () => {
        const lines = Array.from({ length: 30 }, (_, n) => `line ${n}`);
        const r = buildReading({ ...inputs, hung: [{ pid: 1, stage: "unknown", lastLines: lines }] });
        expect((r.hung as { last_lines: string[] }[])[0].last_lines).toEqual(lines.slice(10));
    });

    test("a canary line reads back as the object the reading carries", () => {
        expect(canaryFromLine("pass\t335\t90235")).toEqual({ result: "pass", stage: null, ms: 335, gpu_pid: 90235 });
        expect(canaryFromLine("pass\t335\t-")).toEqual({ result: "pass", stage: null, ms: 335, gpu_pid: null });
        expect(canaryFromLine("unknown\tno canary helper")).toEqual({ result: "unknown", why: "no canary helper" });
    });

    test("the load average is read from sysctl's spelling", () => {
        expect(loadavg1("{ 12.34 8.10 6.00 }")).toBe(12.34);
        expect(loadavg1("")).toBeNull();
    });

    test("the root script samples into a directory with a space in its name, then restarts", () => {
        const shell = coreaudiodShell("/Users/x/Library/Application Support/Tug/apptest-stalls/run/suspect-1");
        expect(shell).toContain("/usr/bin/sample coreaudiod 1 -file '/Users/x/Library/Application Support/Tug/apptest-stalls/run/suspect-1/sample-coreaudiod.txt'");
        expect(shell).toContain("sample-WindowServer.txt'");
        expect(shell.endsWith("/usr/bin/killall coreaudiod")).toBe(true);
        expect(coreaudiodShell(null)).toBe("/usr/bin/killall coreaudiod");
    });
});
