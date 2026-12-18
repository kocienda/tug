#!/usr/bin/env bun
/**
 * rest-gauge.ts — what a Tug at rest costs the window server.
 *
 * A deck can report zero rendering updates on every page and still have WindowServer
 * compositing it at the display's rate, so the page-side readings say nothing about this cost.
 * The gauge is a difference on one machine in one state: WindowServer's share of a core and the
 * GPU's utilization over a window with Tug frontmost and at rest, less the same window with Tug
 * hidden. What is left is what Tug asks the window server for while nothing moves.
 *
 *     just rest-gauge --instance <id>                 # shown, then hidden after ⌘H, then the difference
 *     just rest-gauge --instance <id> --phase shown   # one window
 *     just rest-gauge --instance <id> --secs 60 --json /tmp/reading.json
 *
 * A window is two `ps` snapshots of every process (a process's share of a core is its CPU time
 * between them over the wall time between them), `ioreg`'s IOAccelerator `Device Utilization %`
 * once a second, and each page's `document.visibilityState` at both ends, asked through the
 * instance's own `/api/eval`. With `--phase both` (the default) the shown window is read,
 * the command waits for the app to be hidden, which is the user's ⌘H, and reads the hidden window.
 * It sends the app no key and no click.
 *
 * **Whether a reading counts is part of its output.** A covered window is a reading of nothing:
 * WebKit stops a covered page and the window server composites none of it, so a deck behind
 * another window once read 0.32% of a core against 3.68% visible. So a shown window counts only
 * when the shell page says `visible` at both ends and Tug is the frontmost app at both ends, a
 * hidden window only when every page says `hidden` at both ends and Tug is not frontmost, and
 * neither counts inside the first three minutes after the app launched or with a tenth of its
 * GPU samples missing. A window that does not count is printed as `VOID` with each reason, and a
 * difference is drawn only from two windows that count.
 *
 * A body page that says `hidden` in a shown window does not void it: a page nobody can see is
 * meant to say so. The count of them is printed, since it is the first thing a cut to hidden
 * pages moves.
 *
 * The WebKit rows are machine-wide: `ps` cannot say which app a WebContent or GPU process serves.
 * They are context for a reading that looks wrong, as are the busiest processes listed under
 * them. The gauge itself is the WindowServer row and the GPU row.
 *
 * `/api/eval` answers only while the instance's Settings → Diagnostics is on. With it off the
 * gauge prints the instance's refusal, which says where the switch is, and exits 2.
 */

import { writeFileSync } from "node:fs";

/** Seconds a window reads for unless told otherwise. */
export const DEFAULT_SECS = 60;
/** No reading counts inside this many seconds of the app's launch. */
export const MIN_APP_AGE_SECS = 180;
/** The share of a window's once-a-second GPU samples that must have been read. */
export const MIN_SAMPLE_SHARE = 0.9;
/** How long `--phase both` waits for the app to be hidden. */
export const HIDE_WAIT_SECS = 300;
/** The rest between the app going hidden and the hidden window opening. */
export const HIDE_SETTLE_SECS = 5;
/** Seconds between the progress reports a window sends its Bash block. */
export const REPORT_EVERY_SECS = 5;

export type Phase = "shown" | "hidden";

/** One row of `ps -axo pid=,ppid=,etime=,time=,comm=`. */
export interface PsRow {
    pid: number;
    ppid: number;
    /** Seconds since the process started. */
    elapsedSecs: number;
    /** CPU seconds the process has used. */
    cpuSecs: number;
    comm: string;
}

/** A process's share of one core over a window, in percent. */
export interface Share {
    pid: number;
    comm: string;
    percent: number;
}

/** One page's visibility at the two ends of a window. */
export interface PageReading {
    role: string;
    card: string | null;
    start: string;
    end: string;
}

export interface GpuSummary {
    samples: number;
    mean: number;
    median: number;
    max: number;
}

/** Everything a window read, before it is judged. */
export interface WindowFacts {
    phase: Phase;
    secs: number;
    /** Wall seconds between the two `ps` snapshots. */
    wallSecs: number;
    appPid: number;
    /** The app's age at the first snapshot, or null when `ps` did not list it. */
    appAgeSecs: number | null;
    frontmostStart: number | null;
    frontmostEnd: number | null;
    before: PsRow[];
    after: PsRow[];
    gpuSamples: number[];
    pages: PageReading[];
    /** The shell's viewport, `<width>x<height>@<scale>`, or null when it did not answer. */
    viewport: string | null;
}

/** A judged window: the numbers, and whether they count. */
export interface WindowReading {
    phase: Phase;
    secs: number;
    wallSecs: number;
    /** WindowServer's share of a core, percent. */
    windowServer: number | null;
    gpu: GpuSummary | null;
    /** The app's own process and its tugcast. */
    app: number | null;
    tugcast: number | null;
    /** Machine-wide sums over every WebKit process of the kind. */
    webContent: number;
    webKitGpu: number;
    /** The busiest processes of the window, WindowServer left out. */
    busiest: Share[];
    pages: { visible: number; hidden: number; unreachable: number; shell: string };
    viewport: string | null;
    appAgeSecs: number | null;
    frontmost: { start: boolean; end: boolean };
    counts: boolean;
    reasons: string[];
}

/** Tug's difference: a shown window less a hidden one. */
export interface Difference {
    /** Points of a core. */
    windowServer: number | null;
    /** Points of GPU utilization, from the two means. */
    gpu: number | null;
    counts: boolean;
    reasons: string[];
}

/** `[[dd-]hh:]mm:ss[.cc]` as seconds; null when it is not that. */
export function parseClock(text: string): number | null {
    const m = /^(?:(\d+)-)?(?:(\d+):)?(\d+):(\d+(?:\.\d+)?)$/.exec(text.trim());
    if (m === null) return null;
    const [, days, hours, minutes, seconds] = m;
    return Number(days ?? 0) * 86400 + Number(hours ?? 0) * 3600 + Number(minutes) * 60 + Number(seconds);
}

/** The rows of `ps -axo pid=,ppid=,etime=,time=,comm=`; a line that is not a row is skipped. */
export function parsePs(text: string): PsRow[] {
    const rows: PsRow[] = [];
    for (const line of text.split("\n")) {
        const m = /^\s*(\d+)\s+(\d+)\s+(\S+)\s+(\S+)\s+(.+?)\s*$/.exec(line);
        if (m === null) continue;
        const elapsedSecs = parseClock(m[3] ?? "");
        const cpuSecs = parseClock(m[4] ?? "");
        if (elapsedSecs === null || cpuSecs === null) continue;
        rows.push({ pid: Number(m[1]), ppid: Number(m[2]), elapsedSecs, cpuSecs, comm: m[5] ?? "" });
    }
    return rows;
}

/**
 * Each process's share of a core between two snapshots, busiest first. A process counts only
 * when both snapshots hold its pid under the same command: a pid that left, arrived, or was
 * reused has no difference to take.
 */
export function shares(before: PsRow[], after: PsRow[], wallSecs: number): Share[] {
    if (!(wallSecs > 0)) return [];
    const was = new Map(before.map((r) => [r.pid, r]));
    const out: Share[] = [];
    for (const now of after) {
        const then = was.get(now.pid);
        if (then === undefined || then.comm !== now.comm) continue;
        const used = now.cpuSecs - then.cpuSecs;
        if (used < 0) continue;
        out.push({ pid: now.pid, comm: now.comm, percent: (used / wallSecs) * 100 });
    }
    return out.sort((a, b) => b.percent - a.percent);
}

/**
 * The GPU's utilization in one `ioreg -r -d 1 -w 0 -c IOAccelerator` reading: the highest
 * `Device Utilization %` among the accelerators it lists, or null when it lists none.
 */
export function parseIoreg(text: string): number | null {
    let best: number | null = null;
    for (const m of text.matchAll(/"Device Utilization %"\s*=\s*(\d+)/g)) {
        const n = Number(m[1]);
        if (best === null || n > best) best = n;
    }
    return best;
}

/** The pid in `lsappinfo info -only pid <asn>`'s answer. */
export function parseFrontmostPid(text: string): number | null {
    const m = /"?pid"?\s*=\s*(\d+)/.exec(text);
    return m === null ? null : Number(m[1]);
}

export function summarize(samples: number[]): GpuSummary | null {
    if (samples.length === 0) return null;
    const sorted = [...samples].sort((a, b) => a - b);
    const mid = Math.floor(sorted.length / 2);
    const median = sorted.length % 2 === 1 ? (sorted[mid] ?? 0) : ((sorted[mid - 1] ?? 0) + (sorted[mid] ?? 0)) / 2;
    return {
        samples: sorted.length,
        mean: sorted.reduce((a, b) => a + b, 0) / sorted.length,
        median,
        max: sorted[sorted.length - 1] ?? 0,
    };
}

const base = (comm: string): string => comm.slice(comm.lastIndexOf("/") + 1);

/** Judge a window: take its numbers and say whether they count, with every reason they do not. */
export function judge(facts: WindowFacts): WindowReading {
    const all = shares(facts.before, facts.after, facts.wallSecs);
    const named = (name: string): Share[] => all.filter((s) => base(s.comm) === name);
    const sum = (rows: Share[]): number => rows.reduce((a, s) => a + s.percent, 0);
    const windowServer = named("WindowServer")[0]?.percent ?? null;
    const app = all.find((s) => s.pid === facts.appPid)?.percent ?? null;
    const tugcastPids = new Set(
        facts.after.filter((r) => r.ppid === facts.appPid && base(r.comm) === "tugcast").map((r) => r.pid),
    );
    const tugcast = all.find((s) => tugcastPids.has(s.pid))?.percent ?? null;
    const gpu = summarize(facts.gpuSamples);

    const shell = facts.pages.find((p) => p.role === "shell");
    const settled = (p: PageReading): string => (p.start === p.end ? p.start : "changed");
    const tally = { visible: 0, hidden: 0, unreachable: 0 };
    for (const p of facts.pages) {
        const state = settled(p);
        if (state === "visible") tally.visible += 1;
        else if (state === "hidden") tally.hidden += 1;
        else tally.unreachable += 1;
    }
    const frontmost = { start: facts.frontmostStart === facts.appPid, end: facts.frontmostEnd === facts.appPid };

    const reasons: string[] = [];
    if (windowServer === null) reasons.push("WindowServer was not in both ps snapshots");
    if (gpu === null || gpu.samples < Math.ceil(facts.secs * MIN_SAMPLE_SHARE)) {
        reasons.push(`${gpu?.samples ?? 0} GPU samples of ${facts.secs}`);
    }
    if (facts.appAgeSecs === null) reasons.push("the app was not in the first ps snapshot");
    else if (facts.appAgeSecs < MIN_APP_AGE_SECS) {
        reasons.push(`the app launched ${Math.round(facts.appAgeSecs)} s ago, under ${MIN_APP_AGE_SECS} s`);
    }
    if (shell === undefined) reasons.push("no shell page answered");
    if (facts.phase === "shown") {
        if (shell !== undefined && (shell.start !== "visible" || shell.end !== "visible")) {
            reasons.push(`the shell page read ${shell.start} then ${shell.end}: the window was covered or hidden`);
        }
        if (!frontmost.start || !frontmost.end) reasons.push("Tug was not the frontmost app at both ends");
    } else {
        const seen = facts.pages.filter((p) => p.start !== "hidden" || p.end !== "hidden");
        if (seen.length > 0) reasons.push(`${seen.length} page(s) did not read hidden at both ends`);
        if (frontmost.start || frontmost.end) reasons.push("Tug was the frontmost app during a hidden window");
    }

    return {
        phase: facts.phase,
        secs: facts.secs,
        wallSecs: facts.wallSecs,
        windowServer,
        gpu,
        app,
        tugcast,
        webContent: sum(all.filter((s) => base(s.comm).startsWith("com.apple.WebKit.WebContent"))),
        webKitGpu: sum(named("com.apple.WebKit.GPU")),
        busiest: all.filter((s) => base(s.comm) !== "WindowServer").slice(0, 5),
        pages: { ...tally, shell: shell === undefined ? "unreachable" : `${shell.start} → ${shell.end}` },
        viewport: facts.viewport,
        appAgeSecs: facts.appAgeSecs,
        frontmost,
        counts: reasons.length === 0,
        reasons,
    };
}

/** Tug's difference, drawn only from two windows that count. */
export function difference(shown: WindowReading, hidden: WindowReading): Difference {
    const reasons: string[] = [];
    if (shown.phase !== "shown" || hidden.phase !== "hidden") reasons.push("a difference is a shown window less a hidden one");
    if (!shown.counts) reasons.push("the shown window does not count");
    if (!hidden.counts) reasons.push("the hidden window does not count");
    const counts = reasons.length === 0;
    const sub = (a: number | null | undefined, b: number | null | undefined): number | null =>
        counts && typeof a === "number" && typeof b === "number" ? a - b : null;
    return {
        windowServer: sub(shown.windowServer, hidden.windowServer),
        gpu: sub(shown.gpu?.mean, hidden.gpu?.mean),
        counts,
        reasons,
    };
}

const pct = (n: number | null | undefined): string => (typeof n === "number" ? `${n.toFixed(2)}%` : "—");
const signed = (n: number | null): string => (n === null ? "—" : `${n >= 0 ? "+" : "−"}${Math.abs(n).toFixed(2)}`);

/** A window as the lines the command prints. */
export function renderWindow(r: WindowReading, label = ""): string {
    const head = [`rest gauge`, r.phase, `${r.secs} s`, label].filter((s) => s !== "").join(" · ");
    const gpu =
        r.gpu === null
            ? "—"
            : `mean ${r.gpu.mean.toFixed(1)}%  median ${r.gpu.median.toFixed(1)}%  max ${r.gpu.max}%  (${r.gpu.samples} samples)`;
    const lines = [
        head,
        `  WindowServer  ${pct(r.windowServer)} of a core`,
        `  GPU           ${gpu}`,
        `  Tug           app ${pct(r.app)}  tugcast ${pct(r.tugcast)}`,
        `  WebKit        content ${pct(r.webContent)}  gpu ${pct(r.webKitGpu)}  (every app's, machine-wide)`,
        `  busiest       ${r.busiest.map((s) => `${base(s.comm)} ${s.percent.toFixed(1)}%`).join(", ") || "—"}`,
        `  pages         ${r.pages.visible} visible, ${r.pages.hidden} hidden, ${r.pages.unreachable} other; shell ${r.pages.shell}`,
        `  window        ${r.viewport ?? "—"}; Tug frontmost ${r.frontmost.start ? "yes" : "no"} → ${r.frontmost.end ? "yes" : "no"}; app age ${r.appAgeSecs === null ? "—" : `${Math.round(r.appAgeSecs)} s`}`,
        r.counts ? `  COUNTS` : `  VOID: ${r.reasons.join("; ")}`,
    ];
    return lines.join("\n");
}

/** A difference as the lines the command prints. */
export function renderDifference(d: Difference): string {
    if (!d.counts) return `Tug's difference: VOID: ${d.reasons.join("; ")}`;
    return `Tug's difference: WindowServer ${signed(d.windowServer)} points of a core, GPU ${signed(d.gpu)} points`;
}

// ---- The machine -----------------------------------------------------------------------------

/** Where a reading is taken: the instance's tugcast port and its app's pid. */
export interface Target {
    port: number;
    appPid: number;
}

async function run(cmd: string[]): Promise<string> {
    const proc = Bun.spawn(cmd, { stdout: "pipe", stderr: "ignore" });
    const text = await new Response(proc.stdout).text();
    await proc.exited;
    return text;
}

const sleep = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms));

/** The live instance `id`, from tugtool's registry. */
export async function resolveTarget(id: string, tugtool = "tugtool"): Promise<Target> {
    const text = await run([tugtool, "host", "instance", "list", "--json"]);
    let instances: { instance_id?: string; host_pid?: number; tugcast_port?: number }[] = [];
    try {
        instances = JSON.parse(text).data.instances;
    } catch {
        throw new Error(`rest-gauge: \`${tugtool} host instance list --json\` gave no instance list`);
    }
    const found = instances.find((i) => i.instance_id === id);
    if (found === undefined || typeof found.host_pid !== "number" || typeof found.tugcast_port !== "number") {
        const live = instances.map((i) => i.instance_id).join(", ") || "none";
        throw new Error(`rest-gauge: no live instance ${id} (live: ${live})`);
    }
    return { port: found.tugcast_port, appPid: found.host_pid };
}

const PAGE_CODE = `JSON.stringify({ v: document.visibilityState, w: innerWidth, h: innerHeight, s: devicePixelRatio })`;

interface PageAnswer {
    v: string;
    w: number;
    h: number;
    s: number;
}

/** Ask one page; "gated" when the door is shut, null when the page did not answer. */
async function askPage(port: number, card: string | null): Promise<PageAnswer | "gated" | null> {
    try {
        const res = await fetch(`http://127.0.0.1:${port}/api/eval`, {
            method: "POST",
            headers: { "content-type": "application/json" },
            body: JSON.stringify(card === null ? { code: PAGE_CODE } : { code: PAGE_CODE, card }),
            signal: AbortSignal.timeout(5000),
        });
        if (res.status === 403) return "gated";
        const body = (await res.json()) as { status?: string; result?: unknown };
        if (body.status !== "ok" || typeof body.result !== "string") return null;
        return JSON.parse(body.result) as PageAnswer;
    } catch {
        return null;
    }
}

/**
 * The instance's refusal when `/api/eval` is refused, or null when it answers. The sentence is
 * the instance's own, naming where the Diagnostics switch is.
 */
export async function evalRefusal(port: number): Promise<string | null> {
    const res = await fetch(`http://127.0.0.1:${port}/api/eval`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ code: "1" }),
        signal: AbortSignal.timeout(5000),
    });
    if (res.status !== 403) return null;
    const body = (await res.json().catch(() => null)) as { message?: unknown } | null;
    return typeof body?.message === "string"
        ? body.message
        : "Diagnostics are off in Tug. Turn them on in Settings → Diagnostics.";
}

interface Visibility {
    pages: { role: string; card: string | null; state: string }[];
    viewport: string | null;
}

/** Every page's visibility now: the shell's, then each card page's. */
export async function readVisibility(port: number): Promise<Visibility> {
    let listed: { role?: string; card_id?: string | null }[] = [];
    try {
        const res = await fetch(`http://127.0.0.1:${port}/api/pages`, { signal: AbortSignal.timeout(5000) });
        listed = ((await res.json()) as { pages?: typeof listed }).pages ?? [];
    } catch {
        listed = [];
    }
    let viewport: string | null = null;
    const asked = listed
        .map((p) => ({ role: p.role ?? "?", card: p.role === "shell" ? null : (p.card_id ?? null) }))
        .filter((p) => p.role === "shell" || p.card !== null);
    const pages = await Promise.all(
        asked.map(async ({ role, card }) => {
            const answer = await askPage(port, card);
            const state = answer === null || answer === "gated" ? "unreachable" : answer.v;
            if (role === "shell" && answer !== null && answer !== "gated") viewport = `${answer.w}x${answer.h}@${answer.s}`;
            return { role, card, state };
        }),
    );
    return { pages, viewport };
}

async function frontmostPid(): Promise<number | null> {
    const asn = (await run(["lsappinfo", "front"])).trim();
    if (asn === "") return null;
    return parseFrontmostPid(await run(["lsappinfo", "info", "-only", "pid", asn]));
}

const PS = ["ps", "-axo", "pid=,ppid=,etime=,time=,comm="];

/** How a window tells its Bash block how far it has got; a failed report is no failure. */
export type Progress = (done: number, total: number, text: string, finished: boolean) => void;

/** Progress through `tugtool report count --unit second`, which draws the block's bar. */
export function tugtoolProgress(tugtool: string): Progress {
    return (done, total, text, finished) => {
        const cmd = [tugtool, "report", "count", "--label", "rest-gauge", "--unit", "second", "--needle", "rest-gauge"];
        cmd.push("--done", String(done), "--total", String(total));
        if (finished) cmd.push("--finished");
        try {
            Bun.spawn([...cmd, text], { stdout: "ignore", stderr: "ignore" });
        } catch {
            // No tugtool, no report.
        }
    };
}

/** Read one window of `secs` seconds and judge it. The eval door must be open. */
export async function readWindow(
    target: Target,
    phase: Phase,
    secs = DEFAULT_SECS,
    progress: Progress = () => {},
): Promise<WindowReading> {
    const startVisibility = await readVisibility(target.port);
    const frontmostStart = await frontmostPid();
    const before = parsePs(await run(PS));
    const t0 = performance.now();
    const gpuSamples: number[] = [];
    for (let i = 1; i <= secs; i += 1) {
        const sample = parseIoreg(await run(["ioreg", "-r", "-d", "1", "-w", "0", "-c", "IOAccelerator"]));
        if (sample !== null) gpuSamples.push(sample);
        if (i % REPORT_EVERY_SECS === 0 && i < secs) progress(i, secs, `${phase} window`, false);
        const rest = t0 + i * 1000 - performance.now();
        if (rest > 0) await sleep(rest);
    }
    const after = parsePs(await run(PS));
    const wallSecs = (performance.now() - t0) / 1000;
    const frontmostEnd = await frontmostPid();
    const endVisibility = await readVisibility(target.port);

    const ends = new Map(endVisibility.pages.map((p) => [`${p.role}:${p.card ?? ""}`, p.state]));
    const pages: PageReading[] = startVisibility.pages.map((p) => ({
        role: p.role,
        card: p.card,
        start: p.state,
        end: ends.get(`${p.role}:${p.card ?? ""}`) ?? "gone",
    }));
    return judge({
        phase,
        secs,
        wallSecs,
        appPid: target.appPid,
        appAgeSecs: before.find((r) => r.pid === target.appPid)?.elapsedSecs ?? null,
        frontmostStart,
        frontmostEnd,
        before,
        after,
        gpuSamples,
        pages,
        viewport: startVisibility.viewport ?? endVisibility.viewport,
    });
}

/** Wait until the shell page reads `state`; false when `withinSecs` ran out first. */
export async function waitForShell(port: number, state: string, withinSecs: number): Promise<boolean> {
    const deadline = performance.now() + withinSecs * 1000;
    for (;;) {
        const shell = (await readVisibility(port)).pages.find((p) => p.role === "shell");
        if (shell?.state === state) return true;
        if (performance.now() >= deadline) return false;
        await sleep(1000);
    }
}

interface Args {
    instance: string | null;
    port: number | null;
    pid: number | null;
    secs: number;
    phase: Phase | "both";
    label: string;
    json: string | null;
    tugtool: string;
}

export function parseArgs(argv: string[]): Args | string {
    const args: Args = {
        instance: null,
        port: null,
        pid: null,
        secs: DEFAULT_SECS,
        phase: "both",
        label: "",
        json: null,
        tugtool: "tugtool",
    };
    for (let i = 0; i < argv.length; i += 1) {
        const flag = argv[i];
        const value = argv[i + 1];
        if (value === undefined) return `rest-gauge: ${flag} needs a value`;
        i += 1;
        if (flag === "--instance") args.instance = value;
        else if (flag === "--port") args.port = Number(value);
        else if (flag === "--pid") args.pid = Number(value);
        else if (flag === "--secs") args.secs = Number(value);
        else if (flag === "--label") args.label = value;
        else if (flag === "--json") args.json = value;
        else if (flag === "--tugtool") args.tugtool = value;
        else if (flag === "--phase") {
            if (value !== "shown" && value !== "hidden" && value !== "both") return `rest-gauge: --phase is shown, hidden or both`;
            args.phase = value;
        } else return `rest-gauge: unknown flag ${flag}`;
    }
    if (!Number.isInteger(args.secs) || args.secs < 5) return "rest-gauge: --secs is a whole number of seconds, 5 or more";
    const direct = args.port !== null && args.pid !== null;
    if (args.instance === null && !direct) return "rest-gauge: name the instance with --instance <id>, or give --port and --pid";
    if (direct && (!Number.isInteger(args.port) || !Number.isInteger(args.pid))) return "rest-gauge: --port and --pid are numbers";
    return args;
}

async function main(): Promise<number> {
    const args = parseArgs(process.argv.slice(2));
    if (typeof args === "string") {
        console.error(args);
        return 2;
    }
    const target: Target =
        args.port !== null && args.pid !== null
            ? { port: args.port, appPid: args.pid }
            : await resolveTarget(args.instance ?? "", args.tugtool);
    const refused = await evalRefusal(target.port);
    if (refused !== null) {
        console.error(refused);
        return 2;
    }
    const progress = tugtoolProgress(args.tugtool);
    const total = args.phase === "both" ? args.secs * 2 : args.secs;
    const readings: WindowReading[] = [];
    let diff: Difference | null = null;
    try {
        if (args.phase !== "both") {
            const r = await readWindow(target, args.phase, args.secs, (done, _total, text) => progress(done, total, text, false));
            readings.push(r);
            console.log(renderWindow(r, args.label));
        } else {
            const shown = await readWindow(target, "shown", args.secs, (done, _total, text) => progress(done, total, text, false));
            readings.push(shown);
            console.log(renderWindow(shown, args.label));
            console.log(`\nHide Tug now (⌘H). Waiting up to ${HIDE_WAIT_SECS} s for its pages to read hidden…`);
            progress(args.secs, total, "waiting for Tug to be hidden (⌘H)", false);
            if (!(await waitForShell(target.port, "hidden", HIDE_WAIT_SECS))) {
                console.log("Tug was not hidden; no hidden window was read.");
            } else {
                await sleep(HIDE_SETTLE_SECS * 1000);
                const hidden = await readWindow(target, "hidden", args.secs, (done, _total, text) =>
                    progress(args.secs + done, total, text, false),
                );
                readings.push(hidden);
                console.log(`\n${renderWindow(hidden, args.label)}`);
                diff = difference(shown, hidden);
                console.log(`\n${renderDifference(diff)}`);
            }
        }
    } finally {
        progress(total, total, "read", true);
    }
    if (args.json !== null) {
        writeFileSync(args.json, `${JSON.stringify({ label: args.label, readings, difference: diff }, null, 2)}\n`);
    }
    const counted = args.phase === "both" ? diff?.counts === true : readings.every((r) => r.counts);
    return counted ? 0 : 1;
}

if (import.meta.main) {
    process.exit(await main());
}
