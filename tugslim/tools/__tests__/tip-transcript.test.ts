/*
 * A tooltip reading's two logs, native and slak, come to one list of facts
 * when the tooltips did the same, and differ where they did not.
 */
import { describe, expect, test } from "bun:test";

import { tipFacts, tipTimes } from "../transcript";

const NATIVE = `
    10.0 state screen frame=0.0,0.0,1024.0x768.0 visible=0.0,30.0,1024.0x680.0
  1050.0 state pointer at=265.4,92.0
  2650.0 state tipwindow w1 frame=265,111,76x20 alpha=1.00 layer=103
  4040.0 state pointer at=360.0,92.0
  4350.0 state tipwindow w1 frame=360,111,56x20 alpha=1.00 layer=103
  7050.0 state pointer at=430.0,150.0
  7650.0 state tipwindow w1 frame=360,111,56x20 alpha=0.90 layer=103
  7900.0 state tipwindow w1 frame=360,111,56x20 alpha=0.30 layer=103
  8300.0 state tipwindow w1 gone
`;
const NATIVE_STEPS =
    "  1000.0 move button\n  2000.0 wait 2.5\n  4000.0 move segment1\n  5000.0 wait 2\n  7000.0 move hover\n  7100.0 wait 2\n  9500.0 key escape\n";

/* The same, in a window of slak's: larger than its bubble by a margin that
 * is not the same for each size, and seen with nothing in it as it comes. */
const SLAK = `
    10.0 state screen frame=0.0,0.0,1024.0x768.0
    10.1 state tips window=136x79 margin=24
    10.2 state tips window=120x77 margin=23
   550.0 state pointer at=265.4,92.0
  2100.0 state tipwindow w1 frame=241,87,136x79 alpha=0.00 layer=101
  2120.0 state tipwindow w1 frame=241,87,136x79 alpha=1.00 layer=101
  3540.0 state pointer at=360.0,92.0
  3880.0 state tipwindow w1 frame=337,88,120x77 alpha=1.00 layer=101
  6550.0 state pointer at=430.0,150.0
  7120.0 state tipwindow w1 frame=337,88,120x77 alpha=0.95 layer=101
  7750.0 state tipwindow w1 gone
`;
const SLAK_STEPS = "   500.0 move button\n  3500.0 move segment1\n  6500.0 move hover\n  9000.0 key escape\n";

describe("tipFacts", () => {
    test("the same tooltips in windows of two sizes are the same facts", () => {
        const facts = tipFacts(NATIVE, NATIVE_STEPS);
        expect(facts).toEqual([
            "move button",
            "  opens in full time: left edge at the pointer, 19 below",
            "  one is up",
            "move segment1",
            "  opens soon: left edge at the pointer, 19 below",
            "  one is up",
            "move hover",
            "  goes, fading",
            "key escape",
        ]);
        expect(tipFacts(SLAK, SLAK_STEPS)).toEqual(facts);
    });

    test("one that goes with no fade differs from one that fades", () => {
        const cut = NATIVE.replace(/.*alpha=0\..*\n/g, "");
        expect(tipFacts(cut, NATIVE_STEPS)).toContain("  goes at once");
    });

    test("a menu's window is no tooltip, and its going takes none away", () => {
        const menu = (at: number, size: string) =>
            `${at}.0 state tipwindow w9 frame=300,200,${size} alpha=1.00 layer=101\n${at + 100}.0 state tipwindow w9 gone\n`;
        expect(tipFacts(NATIVE.replace("  4040.0", menu(3000, "118x54") + "  4040.0"), NATIVE_STEPS)).toEqual(tipFacts(NATIVE, NATIVE_STEPS));
        expect(tipFacts(SLAK.replace("  3540.0", menu(3000, "133x98") + "  3540.0"), SLAK_STEPS)).toEqual(tipFacts(NATIVE, NATIVE_STEPS));
    });

    test("one above the pointer, and one held back by the screen, say so", () => {
        const above = NATIVE.replaceAll("frame=265,111,76x20", "frame=265,55,76x20");
        expect(tipFacts(above, NATIVE_STEPS)[1]).toBe("  opens in full time: left edge at the pointer, 17 above");
        const right = NATIVE.replace("at=265.4,92.0", "at=1000.0,92.0").replaceAll("frame=265,111,76x20", "frame=947,111,76x20");
        expect(tipFacts(right, NATIVE_STEPS)[1]).toBe("  opens in full time: against the right edge, 19 below");
        const rounded = NATIVE.replace("at=265.4,92.0", "at=266.0,92.0");
        expect(tipFacts(rounded, NATIVE_STEPS)[1]).toBe("  opens in full time: left edge at the pointer, 19 below");
    });
});

test("tipTimes counts each length from the step that began it", () => {
    expect(tipTimes(NATIVE, NATIVE_STEPS)).toEqual({
        opens: [1650, 350],
        "leaves to fade": [650],
        fade: [650],
        "closed at once": [],
    });
});
