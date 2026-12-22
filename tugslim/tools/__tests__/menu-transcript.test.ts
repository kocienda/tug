/*
 * A menu reading's two logs, native and slak, come to one list of facts when
 * the menus did the same, and differ where they did not.
 */
import { describe, expect, test } from "bun:test";

import { menuFacts, menuTimes } from "../transcript";

const NATIVE = `
  1000.0 delegate menu menuWillOpen: menu=context highlighted=none
  1010.0 state menuwindow w1 frame=0,0,210x273 alpha=1.00 layer=101
  2010.0 state menu now menu=context highlighted=More first=0,0,210x24
  2210.0 delegate menu menuWillOpen: menu=More highlighted=none
  3010.0 event menuloop leftMouseUp at=1,1 clicks=1
  3140.0 state menuwindow w1 frame=0,0,210x273 alpha=0.86 layer=101
  3360.0 delegate menu menuDidClose: menu=More
  3361.0 delegate menu menuDidClose: menu=context
  3362.0 action owner picked: item=Mail openMenus=0
`;
const NATIVE_STEPS = "  900.0 click row14 -180 0 right\n 1300.0 wait 0.6\n 2000.0 move item:More\n 3000.0 click item:Mail\n";

const SLAK = `
   500.0 state menu opened menu=context highlighted=none
  1510.0 state menu now menu=context highlighted=More first=0,0,178x25 panel=0,0,178x267
  1740.0 state menu opened menu=More highlighted=none
  2510.0 event menuloop leftMouseUp at=1,1 clicks=1
  2640.0 state menuwindow w1 frame=0,0,225x313 alpha=0.84 layer=101
  2850.0 state menu closed menu=context
  2850.1 state menu closed menu=More
  2851.0 action owner picked: item=Mail menu=context row=2
`;
const SLAK_STEPS = "  400.0 click row7 -140 0 right\n 1500.0 move item:More\n 2500.0 click item:Mail\n";

describe("menuFacts", () => {
    test("the same menus, told in each side's own words, are the same facts", () => {
        const facts = menuFacts(NATIVE, NATIVE_STEPS);
        expect(facts).toEqual([
            "click there right",
            "  opens context",
            "  context: none",
            "move item:More",
            "  opens More",
            "  context: More",
            "  More: none",
            "click item:Mail",
            "  closes More context, fading",
            "  picks Mail",
        ]);
        expect(menuFacts(SLAK, SLAK_STEPS)).toEqual(facts);
    });

    test("a menu that went with no fade, or picked something else, differs", () => {
        const facts = menuFacts(NATIVE, NATIVE_STEPS);
        expect(menuFacts(SLAK.replace(/.*alpha=0\.84.*\n/, ""), SLAK_STEPS)).not.toEqual(facts);
        expect(menuFacts(SLAK.replace("item=Mail", "item=Notes"), SLAK_STEPS)).not.toEqual(facts);
    });
});

test("menuTimes reads a submenu's delay and a pick's leaving", () => {
    const times = menuTimes(NATIVE);
    expect(times.submenu).toEqual([200]);
    expect(times["pick to fade"]).toEqual([130]);
    expect(times["pick to action"]).toEqual([352]);
    expect(times["dismiss to closed"]).toEqual([]);
});
