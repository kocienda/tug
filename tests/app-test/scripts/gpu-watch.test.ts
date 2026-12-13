/**
 * The watcher's decision: which GPU process is due a sample, and when.
 */
import { describe, expect, test } from "bun:test";

import { MAX_SAMPLES, SILENCE_MS, dueSamples, initialWatch, parseStreamLine, watchStep, type WatchState } from "./gpu-watch";

/** A `log stream --style ndjson` event as the GPU process writes it. */
const event = (pid: number, message: string, sender = "CoreAudio") =>
    JSON.stringify({
        eventType: "logEvent",
        processID: pid,
        subsystem: "",
        category: "",
        senderImagePath: `/System/Library/Frameworks/${sender}.framework/Versions/A/${sender}`,
        eventMessage: message,
    });

const REGISTER = "  HALPlugInManagement.cpp:440    HALPlugInManagement::RegisterPlugIns: skipping in-process plug-ins";
const CHAT_FLAVOR = "<<<< AVAUVoiceIOChatFlavor >>>> AVAUVoiceIOGetPreferredChatFlavorForBundleID: <private>-><private> get value: 0";

function feed(lines: [number, string, string?][], at: number): WatchState {
    let state = initialWatch();
    for (const [pid, message, sender] of lines) state = watchStep(state, event(pid, message, sender), at).state;
    return state;
}

describe("parseStreamLine", () => {
    test("an event reads as its pid and a line the stage patterns can read", () => {
        expect(parseStreamLine(event(91700, REGISTER))).toEqual({ pid: 91700, text: `(CoreAudio) ${REGISTER}` });
    });

    test("the stream's banner and activity events are not lines", () => {
        expect(parseStreamLine('Filtering the log data using "process == "com.apple.WebKit.GPU""')).toBeNull();
        expect(parseStreamLine(JSON.stringify({ eventType: "activityCreateEvent", processID: 1 }))).toBeNull();
    });
});

describe("which GPU process is due a sample", () => {
    test("a pid silent a full second after a CoreAudio line is due, once", () => {
        const state = feed([[91700, REGISTER]], 0);
        expect(dueSamples(state, SILENCE_MS - 1)).toEqual([]);
        expect(dueSamples(state, SILENCE_MS)).toEqual([91700]);
        const step = watchStep(state, "", SILENCE_MS);
        expect(step.sample).toBe(91700);
        expect(dueSamples(step.state, SILENCE_MS * 5)).toEqual([]);
        expect(watchStep(step.state, "", SILENCE_MS * 5).sample).toBeUndefined();
    });

    test("a line that names no stage leaves the pid in the stage it was in", () => {
        // The 06:12 hang's last line was a CFBundle error after the plug-in registration.
        const state = feed([[91700, REGISTER], [91700, "AddInstanceForFactory: No factory registered for id", "CoreFoundation"]], 0);
        expect(dueSamples(state, SILENCE_MS)).toEqual([91700]);
    });

    test("a pid whose stage closed is never due", () => {
        expect(dueSamples(feed([[1, REGISTER], [1, CHAT_FLAVOR]], 0), SILENCE_MS * 10)).toEqual([]);
        expect(dueSamples(feed([[2, REGISTER], [2, "Metal Compiling Shader", "Metal"]], 0), SILENCE_MS * 10)).toEqual([]);
        // Closed for good: a later CoreAudio line, such as playback, does not reopen it.
        expect(dueSamples(feed([[3, REGISTER], [3, CHAT_FLAVOR], [3, REGISTER]], 0), SILENCE_MS * 10)).toEqual([]);
    });

    test("a pid still talking is not due", () => {
        let state = feed([[4, REGISTER]], 0);
        state = watchStep(state, event(4, REGISTER), SILENCE_MS - 10).state;
        expect(dueSamples(state, SILENCE_MS + 10)).toEqual([]);
    });

    test("a run samples at most three processes", () => {
        let state = feed([[1, REGISTER], [2, REGISTER], [3, REGISTER], [4, REGISTER], [5, REGISTER]], 0);
        const taken: number[] = [];
        for (let i = 0; i < 5; i++) {
            const step = watchStep(state, "", SILENCE_MS);
            state = step.state;
            if (step.sample !== undefined) taken.push(step.sample);
        }
        expect(taken).toHaveLength(MAX_SAMPLES);
        expect(dueSamples(state, SILENCE_MS * 10)).toEqual([]);
    });
});
