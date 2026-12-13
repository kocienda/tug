/**
 * gpu-watch.ts — samples a WebKit GPU process caught stalled in CoreAudio setup, while it is
 * still alive to be sampled.
 *
 * By the time WebKit logs `GPUProcessProxy::didBecomeUnresponsive` it is already killing the
 * process, so a sample taken when the runner reads that line samples nothing. Only something
 * watching as the run goes sees the stalled process alive. So the app-test recipe starts this
 * after its pre-batch check and stops it at the end of the batch (`TUG_APPTEST_GPU_WATCH=0` turns
 * it off). It streams the GPU processes' log, keeps each pid's last line and the stage that line
 * places it in (Table T01 in `gpu-health.ts`), and samples a pid whose last classifiable line is
 * CoreAudio and which has been silent for 1.0 s: once per pid, and at most three times a run.
 *
 *     bun gpu-watch.ts --stall-dir <dir> [--parent <pid>]
 *
 * It writes `<dir>/gpu-samples/sample-<pid>.txt`, or `refused-<pid>.txt` with `sample`'s own
 * words if it was refused, and nothing else: no stdout, no reading. The suspect cycle's reading
 * (`gpu-health.ts reading`) copies the samples taken in its window.
 *
 * What a healthy GPU process does after HAL registration, read on 2026-12-13 from the canary's
 * own GPU process: `HALPlugInManagement::RegisterPlugIns: skipping in-process plug-ins`, then
 * `AddInstanceForFactory: No factory registered…`, then, 67 ms later,
 * `AVAUVoiceIOGetPreferredChatFlavorForBundleID: … get value: 0`, then the audio component
 * registrar's XPC connection and Metal shader compiles. The hung process of 06:12 (pid 91700)
 * logged the first two and nothing after. So the chat-flavor read closes the stage
 * (`STAGE_CLOSED`), and so does any Metal line: a pid past either is never sampled. A healthy
 * process passes the whole stage in about 25–70 ms, so 1.0 s of silence inside it is already
 * fifteen times its healthy length; the cap bounds the cost if a healthy process also rests
 * there.
 *
 * Whether an unprivileged `sample` of a live GPU process works was checked on 2026-12-13 on a
 * GPU process charged to the debug app: it does (a 119 KB call-tree report), so `refused-` files
 * are a fallback rather than the expected result. `coreaudiod` and `WindowServer` are refused
 * without root, which is why those samples ride the `coreaudiod` password prompt instead.
 *
 * On SIGTERM or SIGINT it kills its `log stream` child before exiting, because a killed bun does
 * not take its children with it.
 * With `--parent`, it also stops on its own once that process is gone, so a runner killed
 * outright does not leave it streaming.
 */

import { mkdirSync, writeFileSync } from "node:fs";
import { basename, join } from "node:path";

import { lineStage, type StallStage } from "./gpu-health";

/** How long a pid must have been silent after a CoreAudio line before it is sampled. */
export const SILENCE_MS = 1000;
/** Samples a run takes at most. */
export const MAX_SAMPLES = 3;
/** The line a healthy GPU process logs right after HAL plug-in registration: the stage is over. */
export const STAGE_CLOSED = /GetPreferredChatFlavorForBundleID/;

export interface PidWatch {
    lastMs: number;
    stage: StallStage | null;
    closed: boolean;
}

export interface WatchState {
    pids: Record<number, PidWatch>;
    sampled: number[];
}

export function initialWatch(): WatchState {
    return { pids: {}, sampled: [] };
}

/** One `log stream --style ndjson` line as a pid and the text the stage patterns read, or null. */
export function parseStreamLine(raw: string): { pid: number; text: string } | null {
    let e: Record<string, unknown>;
    try {
        e = JSON.parse(raw);
    } catch {
        return null;
    }
    if (!e || typeof e !== "object" || e.eventType !== "logEvent" || typeof e.processID !== "number") return null;
    const sender = typeof e.senderImagePath === "string" ? basename(e.senderImagePath) : "";
    const where = e.subsystem ? `[${e.subsystem}:${e.category ?? ""}] ` : "";
    return { pid: e.processID, text: `${sender ? `(${sender}) ` : ""}${where}${typeof e.eventMessage === "string" ? e.eventMessage : ""}` };
}

/** The pids due a sample at `nowMs`, oldest silence first, within the run's cap. */
export function dueSamples(state: WatchState, nowMs: number): number[] {
    const room = MAX_SAMPLES - state.sampled.length;
    if (room <= 0) return [];
    return Object.entries(state.pids)
        .filter(([pid, w]) => !w.closed && w.stage === "coreaudio" && nowMs - w.lastMs >= SILENCE_MS && !state.sampled.includes(Number(pid)))
        .sort((a, b) => a[1].lastMs - b[1].lastMs)
        .slice(0, room)
        .map(([pid]) => Number(pid));
}

/** The state with `pid` counted as sampled. */
export function markSampled(state: WatchState, pid: number): WatchState {
    return state.sampled.includes(pid) ? state : { ...state, sampled: [...state.sampled, pid] };
}

/**
 * Take one streamed line at `nowMs`: the pid's last line moves, its stage follows the line when
 * the line names one, and the chat-flavor read or a Metal line closes the stage for good. Then the
 * first pid due, if any, is returned and counted as sampled.
 */
export function watchStep(state: WatchState, line: string, nowMs: number): { state: WatchState; sample?: number } {
    let next = state;
    const parsed = parseStreamLine(line);
    if (parsed) {
        const prev = state.pids[parsed.pid] ?? { lastMs: nowMs, stage: null, closed: false };
        const stage = lineStage(parsed.text) ?? prev.stage;
        const closed = prev.closed || STAGE_CLOSED.test(parsed.text) || stage === "metal";
        next = { ...state, pids: { ...state.pids, [parsed.pid]: { lastMs: nowMs, stage, closed } } };
    }
    const [due] = dueSamples(next, nowMs);
    if (due === undefined) return { state: next };
    return { state: markSampled(next, due), sample: due };
}

async function sample(dir: string, pid: number): Promise<void> {
    const out = join(dir, "gpu-samples");
    try {
        mkdirSync(out, { recursive: true });
        const proc = Bun.spawn(["/usr/bin/sample", String(pid), "1", "-file", join(out, `sample-${pid}.txt`)], {
            stdout: "ignore",
            stderr: "pipe",
        });
        const err = await new Response(proc.stderr).text();
        if ((await proc.exited) !== 0) writeFileSync(join(out, `refused-${pid}.txt`), err);
    } catch (e) {
        try {
            writeFileSync(join(out, `refused-${pid}.txt`), e instanceof Error ? e.message : String(e));
        } catch {
            // Nowhere to say it is nothing to say.
        }
    }
}

async function main(argv: string[]): Promise<void> {
    const at = argv.indexOf("--stall-dir");
    const dir = at >= 0 ? argv[at + 1] : undefined;
    if (!dir) {
        console.error("usage: gpu-watch.ts --stall-dir <dir>");
        process.exit(2);
    }
    const stream = Bun.spawn(
        ["/usr/bin/log", "stream", "--style", "ndjson", "--predicate", 'process == "com.apple.WebKit.GPU"'],
        { stdout: "pipe", stderr: "ignore" },
    );
    const stop = () => {
        stream.kill();
        process.exit(0);
    };
    process.on("SIGTERM", stop);
    process.on("SIGINT", stop);

    let state = initialWatch();
    const take = (pid: number | undefined) => {
        if (pid !== undefined) void sample(dir, pid);
    };
    const parent = argv.includes("--parent") ? Number(argv[argv.indexOf("--parent") + 1]) : 0;
    setInterval(() => {
        if (Number.isInteger(parent) && parent > 0) {
            try {
                process.kill(parent, 0);
            } catch {
                stop();
            }
        }
        for (const pid of dueSamples(state, Date.now())) {
            state = markSampled(state, pid);
            take(pid);
        }
    }, 250);

    const decoder = new TextDecoder();
    let pending = "";
    for await (const chunk of stream.stdout) {
        pending += decoder.decode(chunk, { stream: true });
        let nl: number;
        while ((nl = pending.indexOf("\n")) >= 0) {
            const line = pending.slice(0, nl);
            pending = pending.slice(nl + 1);
            const step = watchStep(state, line, Date.now());
            state = step.state;
            take(step.sample);
        }
    }
    process.exit(0);
}

if (import.meta.main) {
    await main(process.argv.slice(2));
}
