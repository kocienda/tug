/**
 * gpu-health.ts — whether the machine's shared WebKit GPU service is suspect, and the canary
 * that decides whether it is stuck.
 *
 * When macOS's GPU service wedges, every app that shows web content stalls with it. A runner
 * that keeps launching instances onto it makes things worse and records a batch of reds that
 * say nothing about the code. But the evidence a runner can read after the fact does not prove
 * a wedge: WebKit kills and relaunches a GPU process that hangs for its own reasons (on
 * 2026-12-13 three of the runner's own stalled in CoreAudio setup under load, and the machine
 * was fine). So evidence here only ever makes the machine **suspect**, and the recipe answers a
 * suspect by holding launches, letting the running files finish, and running the canary: a tiny
 * page in a fresh process that must load, draw and snapshot inside a deadline. Only a failed
 * canary stops a run.
 *
 * Two kinds of evidence make the machine suspect:
 *
 * - **A page-load stall reading from one of the run's own instances.** An app-test
 *   instance writes the reading it takes when its shell page overruns its budget, or its
 *   content process dies mid-load, into the directory the runner names in
 *   `TUG_APPTEST_STALL_DIR`, starting with a `trigger.json`.
 * - **The unified log's signature.** WebKit writes `GPUProcessProxy::didBecomeUnresponsive`
 *   from whichever app's GPU process hung, Safari's as readily as Tug's. Any number of them
 *   is a suspicion and no more.
 *
 * `log` records its own arguments, so a `log show` whose predicate names the signature
 * matches itself; those lines are not hangs.
 *
 * Every command prints one line and always exits 0, because a check that cannot run must
 * never stop a run:
 *
 *     bun gpu-health.ts --last 10m                          → ok | suspect\t<why>
 *     bun gpu-health.ts --since <epoch secs> --stall-dir <dir>
 *     bun gpu-health.ts --no-log --stall-dir <dir>
 *     bun gpu-health.ts canary [--deadline <secs>]          → pass\t<ms>\t<gpu pid|->
 *                                                             fail\t<stage>\t<ms>\t<gpu pid|->\t<detail>
 *                                                             unknown\t<why>
 *
 * The window never reaches back past the last boot: a restart is the remedy for a wedge, so a
 * hang logged before it says nothing about the machine now, and counting it would stop the
 * first run after the very restart the stop asked for. `--since` is the runner's judged-since
 * mark, and it filters the readings too, by their `trigger.json`'s mtime, so evidence a canary
 * has already answered is not judged again.
 *
 * `--no-log` reads the instances' readings alone, which costs nothing; the log costs about
 * a second for a run's window and several for ten minutes, so the recipe reads it before
 * the batch and after a file that did not pass, which is how a wedge first shows.
 *
 * `canary` spawns `$TUG_GPU_CANARY_BIN` (else `<repo>/tugrust/target/debug/tug-gpu-canary`, built
 * by `tugrust/scripts/compile-gpu-canary.sh` from `tugapp/Sources/GpuCanary.swift`, the same
 * canary the app runs), and kills it five seconds past its deadline. A helper that is missing,
 * crashes or says nothing readable is `unknown`, which the recipe prints and runs on past.
 *
 * A failed canary is not yet a stop. The recipe first repairs what it can in place, re-running
 * the canary after each rung (`nextRung`):
 *
 *     bun gpu-health.ts stage --since <epoch> [--pid <n>]... [--hangs-since <epoch>]
 *                                                     → <stage>\t<pid|->\t<last line>
 *     bun gpu-health.ts rung --stage <stage> [--tried kill-gpu,coreaudiod]
 *                                                     → kill-gpu | coreaudiod | stop
 *     bun gpu-health.ts recover kill-gpu              → killed\t<n>\t<pids>\tleft alone: <n> | unknown\t<why>
 *     bun gpu-health.ts recover coreaudiod [--deadline <secs>] [--reading-dir <dir>]
 *                                                     → done | declined | timeout | unknown\t<why>
 *     bun gpu-health.ts reading --dir <dir> --since <epoch> [--why <text>] [--canary <line>]...
 *                               [--rung <rung>=<outcome>]...
 *                                                     → wrote\t<dir>/reading.json
 *
 * `stage` reads the hung GPU process's own log (the canary's, then the ones the hang lines
 * name) and classifies its last classifiable line: `coreaudio`, `metal`, `ipc` or `unknown`.
 * The 2026-12-13 stalls sat in CoreAudio HAL plug-in registration. `recover kill-gpu` kills only
 * the GPU processes an app-test instance is charged to (never a Liven shoot's, never another
 * app's), read through `tug-gpu-canary --list-gpu`. `recover coreaudiod` asks for the
 * administrator password through `osascript` at that moment, once per run, and restarts
 * `coreaudiod` (launchd relaunches it); a declined or unanswered prompt stops the run with the
 * command to run by hand. `TUG_APPTEST_OSASCRIPT` replaces `osascript`, for tests only. With
 * `--reading-dir`, the script that runs as root first samples `coreaudiod` and `WindowServer` into
 * that directory, which nothing else can: an unprivileged `sample` of either is refused.
 *
 * `reading` is what a suspect cycle leaves behind, one directory per cycle
 * (`<stall dir>/suspect-<UTC>/reading.json`): the hung GPU processes with their stage and last
 * 20 log lines, the cycle's canary and the rungs it tried, `coreaudiod`'s log over the window, the
 * GPU samples `gpu-watch.ts` caught, the root samples if the prompt ran (else null, "needs
 * root"), whether Audio Hijack and SoundSource were running, the HAL plug-ins installed with their
 * versions, and the load. It is evidence for a classification and for a bug report, and nothing
 * reads it back.
 */

import { copyFileSync, existsSync, mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";

/** The unified-log text WebKit writes when a GPU process stops answering. */
export const GPU_HANG_SIGNATURE = "GPUProcessProxy::didBecomeUnresponsive";

/** Evidence only ever makes the machine suspect; the canary alone decides a wedge. */
export type GpuVerdict = { verdict: "ok" } | { verdict: "suspect"; why: string };

/** One reading an instance left in the runner's stall directory. */
export interface StallReading {
    dir: string;
    instance: string | null;
    trigger: string | null;
    elapsedMs: number | null;
    /** When its `trigger.json` was written, in epoch seconds. */
    mtimeSecs: number;
}

/** The hang lines in `log show --style compact` output, without `log`'s own. */
export function gpuHangLines(logText: string): string[] {
    return logText
        .split("\n")
        .filter((line) => line.includes(GPU_HANG_SIGNATURE))
        .filter((line) => !/^\S+ \S+ +\S+ +log\[/.test(line));
}

/** Every reading under `stallDir`, oldest first by name. A missing directory is none. */
export function stallReadings(stallDir: string): StallReading[] {
    if (!stallDir || !existsSync(stallDir)) return [];
    const found: StallReading[] = [];
    for (const name of readdirSync(stallDir).sort()) {
        const triggerPath = join(stallDir, name, "trigger.json");
        if (!existsSync(triggerPath)) continue;
        let parsed: Record<string, unknown> = {};
        try {
            parsed = JSON.parse(readFileSync(triggerPath, "utf8"));
        } catch {
            // A reading caught mid-write still says the instance stalled.
        }
        found.push({
            dir: join(stallDir, name),
            instance: typeof parsed.instance === "string" ? parsed.instance : null,
            trigger: typeof parsed.trigger === "string" ? parsed.trigger : null,
            elapsedMs: typeof parsed.elapsed_ms === "number" ? parsed.elapsed_ms : null,
            mtimeSecs: mtimeSecs(triggerPath),
        });
    }
    return found;
}

/** A file's mtime in epoch seconds; one gone since it was listed is new. */
function mtimeSecs(path: string): number {
    try {
        return Math.floor(statSync(path).mtimeMs / 1000);
    } catch {
        return Math.floor(Date.now() / 1000);
    }
}

/** The readings written at or after `sinceSecs`: what the runner has not yet judged. */
export function readingsSince(readings: StallReading[], sinceSecs: number): StallReading[] {
    return readings.filter((r) => r.mtimeSecs >= sinceSecs);
}

/** What the evidence adds up to: healthy, or suspect with the sentence the run prints. */
export function judge(hangs: string[], readings: StallReading[]): GpuVerdict {
    if (readings.length > 0) {
        const r = readings[0];
        const what = [r.trigger, r.elapsedMs !== null ? `${(r.elapsedMs / 1000).toFixed(1)}s` : null]
            .filter(Boolean)
            .join(", ");
        return {
            verdict: "suspect",
            why: `instance ${r.instance ?? "(unnamed)"} took a page-load stall reading${what ? ` (${what})` : ""}: ${r.dir}`,
        };
    }
    if (hangs.length > 0) {
        const count = hangs.length === 1 ? "one WebKit GPU process was" : `${hangs.length} WebKit GPU processes were`;
        return { verdict: "suspect", why: `${count} declared unresponsive (${GPU_HANG_SIGNATURE})` };
    }
    return { verdict: "ok" };
}

/** The verdict as the one line the recipe reads. */
export function verdictLine(v: GpuVerdict): string {
    return v.verdict === "ok" ? "ok" : `${v.verdict}\t${v.why.replace(/[\t\n]/g, " ")}`;
}

/** What one canary run found, as the recipe reads it. */
export type CanaryResult =
    | { result: "pass"; ms: number; gpuPid: number | null }
    | { result: "fail"; stage: string; ms: number; gpuPid: number | null; detail: string }
    | { result: "unknown"; why: string };

/** The helper's stdout read as a result: its last line that is a pass or a fail, else unknown. */
export function parseCanaryJson(text: string): CanaryResult {
    const lines = text.split("\n").map((l) => l.trim()).filter(Boolean);
    for (const line of lines.reverse()) {
        let parsed: Record<string, unknown>;
        try {
            parsed = JSON.parse(line);
        } catch {
            continue;
        }
        if (parsed === null || typeof parsed !== "object") continue;
        const ms = typeof parsed.ms === "number" ? parsed.ms : 0;
        const gpuPid = typeof parsed.gpu_pid === "number" ? parsed.gpu_pid : null;
        if (parsed.result === "pass") return { result: "pass", ms, gpuPid };
        if (parsed.result === "fail") {
            return {
                result: "fail",
                stage: typeof parsed.stage === "string" ? parsed.stage : "load",
                ms,
                gpuPid,
                detail: typeof parsed.detail === "string" ? parsed.detail : "",
            };
        }
    }
    return { result: "unknown", why: lines.length ? "the canary helper printed no result" : "the canary helper printed nothing" };
}

/** A canary result as the one line the recipe reads. */
export function canaryLine(r: CanaryResult): string {
    const clean = (s: string) => s.replace(/[\t\n]/g, " ");
    switch (r.result) {
        case "pass":
            return `pass\t${r.ms}\t${r.gpuPid ?? "-"}`;
        case "fail":
            return `fail\t${clean(r.stage)}\t${r.ms}\t${r.gpuPid ?? "-"}\t${clean(r.detail)}`;
        case "unknown":
            return `unknown\t${clean(r.why)}`;
    }
}

/** The canary helper this checkout builds. */
export function canaryBin(env: Record<string, string | undefined> = process.env): string {
    return env.TUG_GPU_CANARY_BIN || resolve(import.meta.dir, "../../../tugrust/target/debug/tug-gpu-canary");
}

/** Run the helper once and read what it says; never throws. */
async function runCanary(deadlineSecs: number): Promise<CanaryResult> {
    const bin = canaryBin();
    if (!existsSync(bin)) return { result: "unknown", why: `no canary helper at ${bin}` };
    try {
        const proc = Bun.spawn([bin, "--deadline", String(deadlineSecs)], { stdout: "pipe", stderr: "ignore" });
        let killed = false;
        const timer = setTimeout(() => {
            killed = true;
            proc.kill(9);
        }, (deadlineSecs + 5) * 1000);
        const text = await new Response(proc.stdout).text();
        await proc.exited;
        clearTimeout(timer);
        const result = parseCanaryJson(text);
        if (result.result === "unknown" && killed) {
            return { result: "fail", stage: "load", ms: (deadlineSecs + 5) * 1000, gpuPid: null, detail: "the helper did not answer and was killed" };
        }
        return result;
    } catch (e) {
        return { result: "unknown", why: `the canary helper could not run: ${e instanceof Error ? e.message : String(e)}` };
    }
}

/** The stage a stalled GPU process was stuck in, read from its own log. */
export type StallStage = "coreaudio" | "metal" | "ipc" | "unknown";

/** Each stage's line patterns, tried in this order on each line. */
const STAGE_PATTERNS: [StallStage, RegExp][] = [
    ["coreaudio", /HALPlugInManagement|HALC_|HALPlugIn|AudioObject|CoreAudio|AudioSession|AUVoiceIO|voice ?I\/?O|chat flavor|AudioUnit/i],
    ["metal", /\bMetal\b|MTL|AGX|IOGPU|IOSurface|RemoteRenderingBackend/i],
    ["ipc", /IPC::|Connection::|XPC/i],
];

/** The stage of one log line, or null when it says nothing about one. */
export function lineStage(line: string): StallStage | null {
    for (const [stage, pattern] of STAGE_PATTERNS) {
        if (pattern.test(line)) return stage;
    }
    return null;
}

/** The stage of a process's log: its last classifiable line decides. */
export function classifyStage(lines: string[]): { stage: StallStage; line: string } {
    for (let i = lines.length - 1; i >= 0; i--) {
        const stage = lineStage(lines[i]);
        if (stage) return { stage, line: lines[i] };
    }
    return { stage: "unknown", line: "" };
}

/** The GPU pids the hang lines name (`GPUProcess with PID <n> became unresponsive`), once each. */
export function hungGpuPids(hangLines: string[]): number[] {
    const pids: number[] = [];
    for (const line of hangLines) {
        const m = /GPUProcess with PID (\d+)/.exec(line);
        if (m && !pids.includes(Number(m[1]))) pids.push(Number(m[1]));
    }
    return pids;
}

export type Rung = "kill-gpu" | "coreaudiod" | "stop";

/**
 * The next repair after a failed canary: kill the app-test GPU processes first; then, only when
 * the stall sat in CoreAudio and the prompt has not been raised this run, restart `coreaudiod`;
 * otherwise stop.
 */
export function nextRung(state: { tried: string[]; stage: string }): Rung {
    if (!state.tried.includes("kill-gpu")) return "kill-gpu";
    if (state.stage === "coreaudio" && !state.tried.includes("coreaudiod")) return "coreaudiod";
    return "stop";
}

/** One line of `tug-gpu-canary --list-gpu`. */
export interface GpuProcessEntry {
    pid: number;
    responsible_pid: number | null;
    responsible_alive: boolean | null;
    responsible_bundle_id: string | null;
}

/** The bundle every app-test instance runs. */
export const APPTEST_BUNDLE_ID = "dev.tugapp.app.apptest";

/**
 * Whether a GPU process is ours to kill: charged to a live app-test instance, read from that
 * instance's environment (`ps -E -ww -o command=`). A Liven shoot runs the same bundle as an
 * `apptest-shoot-` instance and is spared, as the runner's orphan reap spares it.
 */
export function killable(entry: GpuProcessEntry, responsibleCommand: string): boolean {
    if (entry.responsible_pid === null || entry.responsible_alive === false) return false;
    if (entry.responsible_bundle_id !== APPTEST_BUNDLE_ID) return false;
    return responsibleCommand.includes("TUG_INSTANCE_ID=apptest-") && !responsibleCommand.includes("TUG_INSTANCE_ID=apptest-shoot-");
}

/** The prompt `recover coreaudiod` shows beside the password field. */
export const COREAUDIOD_PROMPT =
    "Tug's app-tests found the Mac's audio service stuck while starting web content. Restarting it (coreaudiod) clears this without a restart of the Mac; your audio will drop out for a moment.";

/** A string as one shell word. */
function shellWord(s: string): string {
    return `'${s.replace(/'/g, `'\\''`)}'`;
}

/**
 * The shell script `recover coreaudiod` runs as root. With a reading directory it first samples
 * `coreaudiod` and `WindowServer` into it, which only root can, while the stall is still there to
 * see; each sample may fail, and the restart runs either way.
 */
export function coreaudiodShell(readingDir: string | null): string {
    const samples = readingDir
        ? ["coreaudiod", "WindowServer"]
              .map((p) => `/usr/bin/sample ${p} 1 -file ${shellWord(join(readingDir, `sample-${p}.txt`))} >/dev/null 2>&1 || true; `)
              .join("")
        : "";
    return `${samples}/usr/bin/killall coreaudiod`;
}

/** The AppleScript `recover coreaudiod` runs: the shell script as an AppleScript string. */
export function coreaudiodScript(readingDir: string | null = null): string {
    const quoted = coreaudiodShell(readingDir).replace(/\\/g, "\\\\").replace(/"/g, '\\"');
    return `do shell script "${quoted}" with prompt "${COREAUDIOD_PROMPT}" with administrator privileges`;
}

/**
 * Ask for the administrator password and restart `coreaudiod`. `done` when the script ran,
 * `declined` when the user cancelled (osascript's -128), `timeout` when nobody answered by the
 * deadline (osascript is killed), `unknown` for anything else.
 */
export async function recoverCoreaudiod(opts: { osascript: string; deadlineSecs: number; readingDir?: string | null }): Promise<string> {
    let proc;
    try {
        if (opts.readingDir) mkdirSync(opts.readingDir, { recursive: true });
        proc = Bun.spawn([opts.osascript, "-e", coreaudiodScript(opts.readingDir ?? null)], { stdout: "pipe", stderr: "pipe" });
    } catch (e) {
        return `unknown\tosascript could not run: ${e instanceof Error ? e.message : String(e)}`;
    }
    let timedOut = false;
    const timer = setTimeout(() => {
        timedOut = true;
        proc.kill(9);
    }, opts.deadlineSecs * 1000);
    const [out, err, code] = await Promise.all([
        new Response(proc.stdout).text(),
        new Response(proc.stderr).text(),
        proc.exited,
    ]);
    clearTimeout(timer);
    if (timedOut) return "timeout";
    if (code === 0) return "done";
    if (/-128\b/.test(out + err)) return "declined";
    return `unknown\tosascript exited ${code}: ${(err || out).trim().replace(/[\t\n]/g, " ")}`;
}

/** Kill the GPU processes app-test instances are charged to, and say what was left alone. */
async function recoverKillGpu(): Promise<string> {
    const bin = canaryBin();
    if (!existsSync(bin)) return `unknown\tno canary helper at ${bin}`;
    const listed = Bun.spawnSync([bin, "--list-gpu"]).stdout.toString();
    const entries: GpuProcessEntry[] = [];
    for (const line of listed.split("\n")) {
        if (!line.trim()) continue;
        try {
            entries.push(JSON.parse(line));
        } catch {
            // A line the helper could not finish says nothing.
        }
    }
    if (entries.length > 0 && entries.every((e) => e.responsible_pid === null)) {
        return "unknown\tthe helper could not say which app any GPU process belongs to; killed none";
    }
    const killed: number[] = [];
    for (const entry of entries) {
        if (entry.responsible_pid === null) continue;
        const command = Bun.spawnSync(["/bin/ps", "-E", "-ww", "-o", "command=", "-p", String(entry.responsible_pid)]).stdout.toString();
        if (!killable(entry, command)) continue;
        try {
            process.kill(entry.pid, "SIGKILL");
            killed.push(entry.pid);
        } catch {
            // Gone already is as good as killed.
        }
    }
    return `killed\t${killed.length}\t${killed.join(",") || "-"}\tleft alone: ${entries.length - killed.length}`;
}

/** Read one process's log over the window; never throws. */
async function processLog(pid: number, since: number): Promise<string[]> {
    try {
        const proc = Bun.spawn(
            ["/usr/bin/log", "show", "--start", utcStamp(new Date(since * 1000)), "--style", "compact", "--predicate", `processID == ${pid}`],
            { stdout: "pipe", stderr: "ignore" },
        );
        const timer = setTimeout(() => proc.kill(), 20_000);
        const text = await new Response(proc.stdout).text();
        clearTimeout(timer);
        return text.split("\n");
    } catch {
        return [];
    }
}

/** Read the log window once; never throws. */
async function readLog(window: { last: string } | { since: number }): Promise<string> {
    try {
        const proc = Bun.spawn(["/usr/bin/log", ...logShowArgs(window)], { stdout: "pipe", stderr: "ignore" });
        const timer = setTimeout(() => proc.kill(), 20_000);
        const text = await new Response(proc.stdout).text();
        clearTimeout(timer);
        return text;
    } catch {
        return "";
    }
}

/** The stall's stage: the canary's GPU process first, then each hung one, first classified wins. */
async function stallStage(pids: number[], since: number, hangsSince: number): Promise<string> {
    const all = [...pids];
    for (const pid of hungGpuPids(gpuHangLines(await readLog({ since: hangsSince })))) {
        if (!all.includes(pid)) all.push(pid);
    }
    for (const pid of all) {
        const { stage, line } = classifyStage(await processLog(pid, since));
        if (stage !== "unknown") return `${stage}\t${pid}\t${line.replace(/[\t\n]/g, " ")}`;
    }
    return `unknown\t${all[0] ?? "-"}\t`;
}

/** What a suspect cycle gathered, ready to be written as `reading.json`. */
export interface ReadingInputs {
    capturedAt: string;
    why: string;
    hung: { pid: number; stage: StallStage; lastLines: string[] }[];
    /** The cycle's last canary line, as `canary` prints it. */
    canary: string | null;
    /** Each rung tried, as `<rung>=<outcome>`. */
    rungs: string[];
    coreaudiodLog: string | null;
    gpuSamples: string[];
    coreaudiodSample: string | null;
    windowServerSample: string | null;
    audioApps: Record<string, boolean>;
    halPlugins: { name: string; version: string | null }[];
    load: { load1: number | null; ncpu: number | null; build_running: boolean };
}

/** A canary line read back into the object a reading carries. */
export function canaryFromLine(line: string): Record<string, unknown> | null {
    const f = line.split("\t");
    const pid = (s: string | undefined) => (s && /^\d+$/.test(s) ? Number(s) : null);
    if (f[0] === "pass") return { result: "pass", stage: null, ms: Number(f[1]) || 0, gpu_pid: pid(f[2]) };
    if (f[0] === "fail") return { result: "fail", stage: f[1] ?? "load", ms: Number(f[2]) || 0, gpu_pid: pid(f[3]), detail: f[4] ?? "" };
    if (f[0] === "unknown") return { result: "unknown", why: f.slice(1).join(" ") };
    return null;
}

/** The reading a suspect cycle leaves (`reading.json`); a sample not taken is null, and says why. */
export function buildReading(i: ReadingInputs): Record<string, unknown> {
    const missing: Record<string, string> = {};
    if (i.coreaudiodSample === null) missing.coreaudiod = "needs root: taken only inside the coreaudiod password prompt";
    if (i.windowServerSample === null) missing.WindowServer = "needs root: taken only inside the coreaudiod password prompt";
    return {
        kind: "gpu-suspect",
        captured_at: i.capturedAt,
        why: i.why,
        hung: i.hung.map((h) => ({ pid: h.pid, stage: h.stage, last_lines: h.lastLines.slice(-20) })),
        canary: i.canary ? canaryFromLine(i.canary) : null,
        rungs: i.rungs.map((r) => {
            const at = r.indexOf("=");
            return at < 0 ? { rung: r, outcome: "" } : { rung: r.slice(0, at), outcome: r.slice(at + 1) };
        }),
        coreaudiod_log: i.coreaudiodLog,
        samples: { gpu: i.gpuSamples, coreaudiod: i.coreaudiodSample, WindowServer: i.windowServerSample },
        ...(Object.keys(missing).length ? { samples_missing: missing } : {}),
        audio_apps: i.audioApps,
        hal_plugins: i.halPlugins,
        load: i.load,
    };
}

/** The one-minute load average in `sysctl -n vm.loadavg` output (`{ 1.23 2.34 3.45 }`), or null. */
export function loadavg1(text: string): number | null {
    const m = /\{\s*([\d.]+)/.exec(text);
    return m ? Number(m[1]) : null;
}

/** The apps whose audio processing sits in the path the 2026-12-13 stalls went through. */
export const AUDIO_APPS = ["Audio Hijack", "SoundSource"];

/** Build processes whose running means the machine is busy compiling. */
export const BUILD_PROCESSES = ["rustc", "cargo", "swift-frontend", "clang", "ld", "xcodebuild"];

function running(name: string): boolean {
    try {
        return Bun.spawnSync(["/usr/bin/pgrep", "-x", name]).exitCode === 0;
    } catch {
        return false;
    }
}

/** The machine's audio and load condition, shared by the reading and the stress script. */
export function machineCondition(): {
    audioApps: Record<string, boolean>;
    halPlugins: { name: string; version: string | null }[];
    load: { load1: number | null; ncpu: number | null; build_running: boolean };
} {
    const audioApps: Record<string, boolean> = {};
    for (const app of AUDIO_APPS) audioApps[app] = running(app);
    const halPlugins: { name: string; version: string | null }[] = [];
    const halDir = "/Library/Audio/Plug-Ins/HAL";
    try {
        for (const name of readdirSync(halDir).sort()) {
            if (name.startsWith(".")) continue;
            let version: string | null = null;
            try {
                const out = Bun.spawnSync([
                    "/usr/libexec/PlistBuddy",
                    "-c",
                    "Print :CFBundleShortVersionString",
                    join(halDir, name, "Contents", "Info.plist"),
                ]);
                if (out.exitCode === 0) version = out.stdout.toString().trim() || null;
            } catch {
                // An unreadable bundle still names a plug-in.
            }
            halPlugins.push({ name, version });
        }
    } catch {
        // No HAL plug-ins directory is no plug-ins.
    }
    const sysctl = (key: string) => {
        try {
            return Bun.spawnSync(["/usr/sbin/sysctl", "-n", key]).stdout.toString();
        } catch {
            return "";
        }
    };
    const ncpu = Number(sysctl("hw.ncpu").trim());
    return {
        audioApps,
        halPlugins,
        load: {
            load1: loadavg1(sysctl("vm.loadavg")),
            ncpu: Number.isFinite(ncpu) && ncpu > 0 ? ncpu : null,
            build_running: BUILD_PROCESSES.some(running),
        },
    };
}

/** The lines of a process's log worth keeping: its own, without `log show`'s header. */
function ownLines(lines: string[]): string[] {
    return lines.filter((l) => l.trim() && !l.startsWith("Timestamp") && !l.startsWith("Filtering"));
}

/**
 * Gather a suspect cycle's reading into `dir` and write `reading.json`: the hung GPU processes the
 * log names since `since` and the failed canaries' own, each with its stage and last lines;
 * coreaudiod's log over the window; the watcher's GPU samples taken in it (copied from the stall
 * directory's `gpu-samples/`); the root samples the password prompt took, if it ran.
 */
async function writeReading(opts: { dir: string; since: number; why: string; canaries: string[]; rungs: string[] }): Promise<string> {
    mkdirSync(opts.dir, { recursive: true });
    const pids: number[] = [];
    for (const line of opts.canaries) {
        const c = canaryFromLine(line);
        if (c && c.result === "fail" && typeof c.gpu_pid === "number" && !pids.includes(c.gpu_pid)) pids.push(c.gpu_pid);
    }
    for (const pid of hungGpuPids(gpuHangLines(await readLog({ since: opts.since })))) {
        if (!pids.includes(pid)) pids.push(pid);
    }
    const hung: ReadingInputs["hung"] = [];
    for (const pid of pids.slice(0, 8)) {
        const lines = ownLines(await processLog(pid, opts.since));
        hung.push({ pid, stage: classifyStage(lines).stage, lastLines: lines.slice(-20) });
    }
    let coreaudiodLog: string | null = null;
    try {
        const proc = Bun.spawn(
            ["/usr/bin/log", "show", "--start", utcStamp(new Date(opts.since * 1000)), "--style", "compact", "--predicate", 'process == "coreaudiod"'],
            { stdout: "pipe", stderr: "ignore" },
        );
        const timer = setTimeout(() => proc.kill(), 20_000);
        const text = await new Response(proc.stdout).text();
        clearTimeout(timer);
        writeFileSync(join(opts.dir, "coreaudiod.txt"), text);
        coreaudiodLog = "coreaudiod.txt";
    } catch {
        // No log is a reading without it.
    }
    const gpuSamples: string[] = [];
    const watched = join(dirname(opts.dir), "gpu-samples");
    try {
        for (const name of readdirSync(watched).sort()) {
            const from = join(watched, name);
            if (statSync(from).mtimeMs / 1000 < opts.since) continue;
            mkdirSync(join(opts.dir, "gpu-samples"), { recursive: true });
            copyFileSync(from, join(opts.dir, "gpu-samples", name));
            gpuSamples.push(`gpu-samples/${name}`);
        }
    } catch {
        // No watcher, or nothing it caught.
    }
    const sampleOf = (p: string) => (existsSync(join(opts.dir, `sample-${p}.txt`)) ? `sample-${p}.txt` : null);
    const reading = buildReading({
        capturedAt: new Date().toISOString(),
        why: opts.why,
        hung,
        canary: opts.canaries.length ? opts.canaries[opts.canaries.length - 1] : null,
        rungs: opts.rungs,
        coreaudiodLog,
        gpuSamples,
        coreaudiodSample: sampleOf("coreaudiod"),
        windowServerSample: sampleOf("WindowServer"),
        ...machineCondition(),
    });
    const path = join(opts.dir, "reading.json");
    writeFileSync(path, JSON.stringify(reading, null, 2) + "\n");
    return `wrote\t${path}`;
}

function argValues(argv: string[], flag: string): string[] {
    const found: string[] = [];
    argv.forEach((a, i) => {
        if (a === flag && i + 1 < argv.length) found.push(argv[i + 1]);
    });
    return found;
}

/** The `log show` arguments for the window the command was asked about. */
export function logShowArgs(window: { last: string } | { since: number }): string[] {
    const range =
        "last" in window
            ? ["--last", window.last]
            : ["--start", utcStamp(new Date(window.since * 1000))];
    return [
        "show",
        ...range,
        "--style",
        "compact",
        "--predicate",
        `eventMessage CONTAINS "${GPU_HANG_SIGNATURE}" AND process != "log"`,
    ];
}

/** The boot instant in `sysctl -n kern.boottime` output (`{ sec = N, usec = M } …`), or null. */
export function bootSecs(text: string): number | null {
    const m = /sec = (\d+)/.exec(text);
    return m ? Number(m[1]) : null;
}

/** Seconds in a `log`-style span such as `10m`, `1h` or `30s`, or null. */
export function spanSecs(span: string): number | null {
    const m = /^(\d+)([smhd])$/.exec(span.trim());
    if (!m) return null;
    return Number(m[1]) * { s: 1, m: 60, h: 3600, d: 86400 }[m[2] as "s" | "m" | "h" | "d"];
}

/**
 * The window the log is read over, moved to start at the last boot when it would reach back
 * past it. An unknown boot or an unreadable span leaves the window as asked.
 */
export function clampToBoot(
    window: { last: string } | { since: number },
    nowSecs: number,
    boot: number | null,
): { last: string } | { since: number } {
    if (boot === null) return window;
    let start: number | null;
    if ("since" in window) {
        start = window.since;
    } else {
        const secs = spanSecs(window.last);
        start = secs === null ? null : nowSecs - secs;
    }
    return start !== null && start < boot ? { since: boot } : window;
}

/**
 * A `log show` time with its offset spelled out. `log` reads a bare time as the machine's local
 * time, and the process asking may not share it (bun under the harness runs in UTC), so the
 * stamp carries `+0000` and means one instant wherever it is read.
 */
export function utcStamp(d: Date): string {
    return d.toISOString().slice(0, 19).replace("T", " ") + "+0000";
}

function argValue(argv: string[], flag: string): string | null {
    const at = argv.indexOf(flag);
    return at >= 0 && at + 1 < argv.length ? argv[at + 1] : null;
}

async function main(argv: string[]): Promise<void> {
    if (argv[0] === "canary") {
        const deadline = Number(argValue(argv, "--deadline"));
        console.log(canaryLine(await runCanary(Number.isFinite(deadline) && deadline > 0 ? deadline : 10)));
        return;
    }
    if (argv[0] === "stage") {
        const since = Number(argValue(argv, "--since")) || Math.floor(Date.now() / 1000) - 600;
        const hangsSince = Number(argValue(argv, "--hangs-since")) || since;
        const pids = argValues(argv, "--pid").map(Number).filter((n) => Number.isInteger(n) && n > 0);
        console.log(await stallStage(pids, since, hangsSince));
        return;
    }
    if (argv[0] === "reading") {
        const dir = argValue(argv, "--dir");
        if (!dir) {
            console.log("unknown\treading needs --dir");
            return;
        }
        try {
            console.log(
                await writeReading({
                    dir,
                    since: Number(argValue(argv, "--since")) || Math.floor(Date.now() / 1000) - 600,
                    why: argValue(argv, "--why") ?? "",
                    canaries: argValues(argv, "--canary"),
                    rungs: argValues(argv, "--rung"),
                }),
            );
        } catch (e) {
            console.log(`unknown\tthe reading could not be written: ${e instanceof Error ? e.message : String(e)}`);
        }
        return;
    }
    if (argv[0] === "rung") {
        const tried = (argValue(argv, "--tried") ?? "").split(",").filter(Boolean);
        console.log(nextRung({ tried, stage: argValue(argv, "--stage") ?? "unknown" }));
        return;
    }
    if (argv[0] === "recover") {
        if (argv[1] === "kill-gpu") {
            console.log(await recoverKillGpu());
        } else if (argv[1] === "coreaudiod") {
            const deadline = Number(argValue(argv, "--deadline"));
            console.log(
                await recoverCoreaudiod({
                    osascript: process.env.TUG_APPTEST_OSASCRIPT || "/usr/bin/osascript",
                    deadlineSecs: Number.isFinite(deadline) && deadline > 0 ? deadline : 120,
                    readingDir: argValue(argv, "--reading-dir"),
                }),
            );
        } else {
            console.log(`unknown\tno such repair: ${argv[1] ?? "(none)"}`);
        }
        return;
    }
    const last = argValue(argv, "--last");
    const since = Number(argValue(argv, "--since"));
    const stallDir = argValue(argv, "--stall-dir") ?? "";
    const asked: { last: string } | { since: number } = last ? { last } : Number.isFinite(since) && since > 0 ? { since } : { last: "10m" };
    let boot: number | null = null;
    try {
        boot = bootSecs(Bun.spawnSync(["/usr/sbin/sysctl", "-n", "kern.boottime"]).stdout.toString());
    } catch {
        // An unknown boot leaves the window as asked.
    }
    const window = clampToBoot(asked, Math.floor(Date.now() / 1000), boot);
    let logText = "";
    if (!argv.includes("--no-log")) {
        try {
            const proc = Bun.spawn(["/usr/bin/log", ...logShowArgs(window)], { stdout: "pipe", stderr: "ignore" });
            const timer = setTimeout(() => proc.kill(), 20_000);
            logText = await new Response(proc.stdout).text();
            clearTimeout(timer);
        } catch {
            // No log to read is no evidence, never a stop.
        }
    }
    let readings = stallReadings(stallDir);
    if ("since" in asked) readings = readingsSince(readings, asked.since);
    console.log(verdictLine(judge(gpuHangLines(logText), readings)));
}

if (import.meta.main) {
    await main(process.argv.slice(2));
}
