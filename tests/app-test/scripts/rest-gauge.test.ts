/**
 * The rest gauge over recorded samples: how `ps` and `ioreg` are read, how a share of a core is
 * taken from two snapshots, and which windows count.
 */
import { describe, expect, test } from "bun:test";

import {
    MIN_APP_AGE_SECS,
    difference,
    judge,
    parseArgs,
    parseClock,
    parseFrontmostPid,
    parseIoreg,
    parsePs,
    renderDifference,
    renderWindow,
    shares,
    summarize,
    type PageReading,
    type WindowFacts,
} from "./rest-gauge";

const WS = "/System/Library/PrivateFrameworks/SkyLight.framework/Resources/WindowServer";
const TUG = "/Applications/Tug.app/Contents/MacOS/Tug";
const TUGCAST = "/Applications/Tug.app/Contents/MacOS/tugcast";
const CONTENT = "/System/Library/Frameworks/WebKit.framework/Versions/A/XPCServices/com.apple.WebKit.WebContent.xpc/Contents/MacOS/com.apple.WebKit.WebContent";
const WKGPU = "/System/Library/Frameworks/WebKit.framework/Versions/A/XPCServices/com.apple.WebKit.GPU.xpc/Contents/MacOS/com.apple.WebKit.GPU";

/** Recorded from this machine on 2026-12-17, trimmed. */
const PS_BEFORE = [
    `  434     1 02-02:04:14 705:11.17 ${WS}`,
    ` 1197     1 02-02:03:50  21:55.33 ${WKGPU}`,
    ` 1954     1       03:52   0:13.58 ${CONTENT}`,
    ` 2367     1       03:50   0:00.71 ${CONTENT}`,
    `58769     1    01:12:40   2:10.00 ${TUG}`,
    `58777 58769    01:12:39   0:30.00 ${TUGCAST}`,
    ` 9000     1       00:05   0:00.10 /usr/bin/leaving`,
].join("\n");
const PS_AFTER = [
    `  434     1 02-02:05:14 705:29.17 ${WS}`,
    ` 1197     1 02-02:04:50  21:58.33 ${WKGPU}`,
    ` 1954     1       04:52   0:14.18 ${CONTENT}`,
    ` 2367     1       04:50   0:00.71 ${CONTENT}`,
    `58769     1    01:13:40   2:10.60 ${TUG}`,
    `58777 58769    01:13:39   0:30.06 ${TUGCAST}`,
    ` 9100     1       00:02   0:00.90 /usr/bin/arriving`,
].join("\n");

const IOREG =
    `+-o AGXAcceleratorG14X  <class AGXAcceleratorG14X, id 0x100000a1f, registered, matched, active, busy 0 (5 ms), retain 60>\n` +
    `    "PerformanceStatistics" = {"In use system memory (driver)"=0,"Tiler Utilization %"=17,"Renderer Utilization %"=37,"Device Utilization %"=37,"SplitSceneCount"=0}\n`;

const page = (role: string, card: string | null, start: string, end = start): PageReading => ({ role, card, start, end });

function facts(over: Partial<WindowFacts> = {}): WindowFacts {
    return {
        phase: "shown",
        secs: 60,
        wallSecs: 60,
        appPid: 58769,
        appAgeSecs: 4360,
        frontmostStart: 58769,
        frontmostEnd: 58769,
        before: parsePs(PS_BEFORE),
        after: parsePs(PS_AFTER),
        gpuSamples: Array.from({ length: 60 }, (_, i) => 20 + (i % 5)),
        pages: [page("shell", null, "visible"), page("body", "deck-overlay", "visible"), page("body", "A", "visible")],
        viewport: "1440x900@2",
        ...over,
    };
}

describe("parseClock", () => {
    test("ps's elapsed and CPU times, with and without days and hours", () => {
        expect(parseClock("03:52")).toBe(232);
        expect(parseClock("01:12:40")).toBe(4360);
        expect(parseClock("02-02:04:14")).toBe(2 * 86400 + 2 * 3600 + 4 * 60 + 14);
        expect(parseClock("705:11.17")).toBeCloseTo(705 * 60 + 11.17, 5);
        expect(parseClock("ELAPSED")).toBeNull();
    });
});

describe("parsePs", () => {
    test("each row is read, a path with spaces in it kept whole", () => {
        const rows = parsePs(`${PS_BEFORE}\n  77     1    00:10   0:01.00 /Applications/Some App.app/Contents/MacOS/Some App\n`);
        expect(rows).toHaveLength(8);
        expect(rows[0]).toEqual({ pid: 434, ppid: 1, elapsedSecs: 180254, cpuSecs: 42311.17, comm: WS });
        expect(rows[7]?.comm).toBe("/Applications/Some App.app/Contents/MacOS/Some App");
    });

    test("a line that is not a row is skipped", () => {
        expect(parsePs("  PID  PPID ELAPSED TIME COMM\n\n")).toEqual([]);
    });
});

describe("shares", () => {
    test("a share is CPU seconds over wall seconds, busiest first", () => {
        const all = shares(parsePs(PS_BEFORE), parsePs(PS_AFTER), 60);
        expect(all[0]?.comm).toBe(WS);
        expect(all[0]?.percent).toBeCloseTo(30, 5);
        expect(all.find((s) => s.pid === 1954)?.percent).toBeCloseTo(1, 5);
        expect(all.find((s) => s.pid === 2367)?.percent).toBe(0);
    });

    test("a process that left or arrived has no share", () => {
        const pids = shares(parsePs(PS_BEFORE), parsePs(PS_AFTER), 60).map((s) => s.pid);
        expect(pids).not.toContain(9000);
        expect(pids).not.toContain(9100);
    });

    test("a pid reused under another command has no share", () => {
        const before = parsePs(`  10     1    00:10   0:05.00 /bin/old`);
        const after = parsePs(`  10     1    00:01   0:09.00 /bin/new`);
        expect(shares(before, after, 60)).toEqual([]);
    });
});

describe("parseIoreg", () => {
    test("the device utilization of the accelerator", () => {
        expect(parseIoreg(IOREG)).toBe(37);
    });

    test("the highest of several accelerators, and null for none", () => {
        expect(parseIoreg(`${IOREG}${IOREG.replace('"Device Utilization %"=37', '"Device Utilization %"=52')}`)).toBe(52);
        expect(parseIoreg("")).toBeNull();
    });
});

describe("parseFrontmostPid", () => {
    test("lsappinfo's answer in either spelling", () => {
        expect(parseFrontmostPid(`    pid = 58769 !cgsConnection`)).toBe(58769);
        expect(parseFrontmostPid(`"pid"=812`)).toBe(812);
        expect(parseFrontmostPid("[ NULL ]")).toBeNull();
    });
});

describe("summarize", () => {
    test("mean, median and max", () => {
        expect(summarize([10, 30, 20, 40])).toEqual({ samples: 4, mean: 25, median: 25, max: 40 });
        expect(summarize([5, 1, 9])?.median).toBe(5);
        expect(summarize([])).toBeNull();
    });
});

describe("judge", () => {
    test("a shown window with the shell visible and Tug frontmost counts", () => {
        const r = judge(facts());
        expect(r.counts).toBe(true);
        expect(r.windowServer).toBeCloseTo(30, 5);
        expect(r.app).toBeCloseTo(1, 5);
        expect(r.tugcast).toBeCloseTo(0.1, 5);
        expect(r.webContent).toBeCloseTo(1, 5);
        expect(r.webKitGpu).toBeCloseTo(5, 5);
        expect(r.gpu?.mean).toBeCloseTo(22, 5);
        expect(r.pages).toEqual({ visible: 3, hidden: 0, unreachable: 0, shell: "visible → visible" });
        expect(r.busiest.map((s) => s.comm)).not.toContain(WS);
    });

    test("a covered window is a reading of nothing", () => {
        const r = judge(facts({ pages: [page("shell", null, "hidden"), page("body", "A", "hidden")] }));
        expect(r.counts).toBe(false);
        expect(r.reasons.join(" ")).toContain("covered or hidden");
    });

    test("a window covered part-way through does not count", () => {
        const r = judge(facts({ pages: [page("shell", null, "visible", "hidden")] }));
        expect(r.counts).toBe(false);
    });

    test("a hidden body page does not void a shown window, and is counted", () => {
        const r = judge(facts({ pages: [page("shell", null, "visible"), page("body", "A", "visible"), page("body", "B", "hidden")] }));
        expect(r.counts).toBe(true);
        expect(r.pages.hidden).toBe(1);
    });

    test("Tug behind another app does not count as shown", () => {
        const r = judge(facts({ frontmostEnd: 812 }));
        expect(r.counts).toBe(false);
        expect(r.reasons).toContain("Tug was not the frontmost app at both ends");
    });

    test("nothing counts in the first three minutes after launch", () => {
        const r = judge(facts({ appAgeSecs: MIN_APP_AGE_SECS - 1 }));
        expect(r.counts).toBe(false);
        expect(r.reasons.join(" ")).toContain("launched");
        expect(judge(facts({ appAgeSecs: MIN_APP_AGE_SECS })).counts).toBe(true);
    });

    test("a window missing a tenth of its GPU samples does not count", () => {
        expect(judge(facts({ gpuSamples: Array.from({ length: 53 }, () => 20) })).counts).toBe(false);
        expect(judge(facts({ gpuSamples: Array.from({ length: 54 }, () => 20) })).counts).toBe(true);
    });

    test("a hidden window counts only with every page hidden and Tug not frontmost", () => {
        const hiddenPages = [page("shell", null, "hidden"), page("body", "A", "hidden")];
        const hidden = facts({ phase: "hidden", pages: hiddenPages, frontmostStart: 812, frontmostEnd: 812 });
        expect(judge(hidden).counts).toBe(true);
        expect(judge({ ...hidden, pages: [page("shell", null, "hidden"), page("body", "A", "visible")] }).counts).toBe(false);
        expect(judge({ ...hidden, frontmostStart: 58769 }).counts).toBe(false);
    });

    test("a window with no WindowServer row, or no shell, does not count", () => {
        expect(judge(facts({ before: [] })).counts).toBe(false);
        expect(judge(facts({ pages: [] })).reasons).toContain("no shell page answered");
    });
});

describe("difference", () => {
    const shown = judge(facts());
    const hiddenFacts = facts({
        phase: "hidden",
        pages: [page("shell", null, "hidden")],
        frontmostStart: 812,
        frontmostEnd: 812,
        after: parsePs(PS_AFTER.replace("705:29.17", "705:14.17")),
        gpuSamples: Array.from({ length: 60 }, () => 12),
    });
    const hidden = judge(hiddenFacts);

    test("shown less hidden, in points", () => {
        const d = difference(shown, hidden);
        expect(d.counts).toBe(true);
        expect(d.windowServer).toBeCloseTo(25, 5);
        expect(d.gpu).toBeCloseTo(10, 5);
        expect(renderDifference(d)).toContain("WindowServer +25.00 points of a core, GPU +10.00 points");
    });

    test("no difference is drawn from a window that does not count", () => {
        const d = difference(judge(facts({ frontmostStart: 812 })), hidden);
        expect(d.counts).toBe(false);
        expect(d.windowServer).toBeNull();
        expect(renderDifference(d)).toContain("VOID: the shown window does not count");
    });

    test("the windows are a shown one and a hidden one, in that order", () => {
        expect(difference(hidden, shown).counts).toBe(false);
    });
});

describe("renderWindow", () => {
    test("the last line says whether the window counts, and why not", () => {
        expect(renderWindow(judge(facts()), "windowed").split("\n").at(-1)).toBe("  COUNTS");
        expect(renderWindow(judge(facts()), "windowed").split("\n")[0]).toBe("rest gauge · shown · 60 s · windowed");
        const voided = renderWindow(judge(facts({ frontmostStart: 812, appAgeSecs: 20 })));
        expect(voided.split("\n").at(-1)).toBe(
            "  VOID: the app launched 20 s ago, under 180 s; Tug was not the frontmost app at both ends",
        );
    });
});

describe("parseArgs", () => {
    test("an instance, or a port and a pid", () => {
        expect(parseArgs(["--instance", "release-main"])).toMatchObject({ instance: "release-main", phase: "both", secs: 60 });
        expect(parseArgs(["--port", "5000", "--pid", "12", "--phase", "shown", "--secs", "10"])).toMatchObject({
            port: 5000,
            pid: 12,
            phase: "shown",
            secs: 10,
        });
    });

    test("what it refuses", () => {
        expect(parseArgs([])).toContain("--instance");
        expect(parseArgs(["--instance", "x", "--phase", "front"])).toContain("--phase");
        expect(parseArgs(["--instance", "x", "--secs", "2"])).toContain("--secs");
        expect(parseArgs(["--instance"])).toContain("needs a value");
        expect(parseArgs(["--instance", "x", "--loud", "1"])).toContain("unknown flag");
    });
});
