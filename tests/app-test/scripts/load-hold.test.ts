/**
 * The load rule: when the next app-test launch waits for the machine to ease.
 */
import { describe, expect, test } from "bun:test";

import { ALONE_FACTOR, decisionLine, holdDecision, parseLoadavg } from "./load-hold";

describe("parseLoadavg", () => {
    test("reads sysctl's spelling", () => {
        expect(parseLoadavg("{ 28.37 18.49 13.70 }\n")).toEqual({ load1: 28.37, load5: 18.49, load15: 13.7 });
    });

    test("garbage is null", () => {
        expect(parseLoadavg("")).toBeNull();
        expect(parseLoadavg("{ 1.2 nope 3 }")).toBeNull();
        expect(parseLoadavg("load average: 1.2 3.4 5.6")).toBeNull();
    });
});

describe("holdDecision", () => {
    test("the 2026-12-13 shape holds: load 40 on 16 cores beside rustc", () => {
        const d = holdDecision({ load1: 40, ncpu: 16, buildRunning: true, buildName: "rustc" });
        expect(d).toEqual({ hold: true, why: "load 40.0 on 16 cores beside rustc" });
        expect(decisionLine(d)).toBe("hold\tload 40.0 on 16 cores beside rustc");
    });

    test("the measured core-tier peak with no build goes", () => {
        expect(holdDecision({ load1: 27.9, ncpu: 16, buildRunning: false })).toEqual({ hold: false });
        expect(decisionLine({ hold: false })).toBe("go");
    });

    test("a build holds sooner than the load alone", () => {
        expect(holdDecision({ load1: 33, ncpu: 16, buildRunning: true }).hold).toBe(true);
        expect(holdDecision({ load1: 33, ncpu: 16, buildRunning: false }).hold).toBe(false);
    });

    test("the load alone holds past its factor", () => {
        expect(holdDecision({ load1: 16 * ALONE_FACTOR, ncpu: 16, buildRunning: false })).toEqual({ hold: true, why: "load 40.0 on 16 cores" });
    });

    test("turned off, it always goes", () => {
        expect(holdDecision({ load1: 99, ncpu: 16, buildRunning: true, enabled: false })).toEqual({ hold: false });
    });
});
