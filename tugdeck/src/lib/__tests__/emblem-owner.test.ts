/**
 * Whose look a Change Emblem… changes, who wears what, and the picker's store:
 * what it opens on, where, what a pick writes and what it shows.
 *
 * @covers tugdeck/src/lib/emblem-owner.ts
 * @covers tugdeck/src/lib/emblem-picker-store.ts
 * @covers tugdeck/src/components/chrome/emblem-picker-host.tsx
 * @covers tugdeck/src/components/tugways/cycle-surface/cycle-emblem-menu.tsx
 */

import { describe, expect, test } from "bun:test";

import { TUG_ACTIONS } from "@/lib/action-vocabulary";
import type { CycleEntryWire, CycleWire } from "@/lib/changeset-types";
import {
  cycleEmblemOwner,
  cycleWearers,
  emblemOwnerKey,
  type EmblemOwner,
  isEmblemTarget,
  sessionEmblemOwner,
  wornEmblems,
} from "../emblem-owner";
import { emblemPickerStore } from "../emblem-picker-store";
import { installJsdom } from "../../__tests__/jsdom-deck";
import { emblemMarkFor, emblemPickerPlace } from "@/components/chrome/emblem-picker-host";
import { cycleEmblemMenuItems } from "@/components/tugways/cycle-surface/cycle-emblem-menu";

function entry(n: number, rest: Partial<CycleEntryWire> = {}): CycleEntryWire {
  return { n, brief: `briefs/entry-${n}-brief.md`, waits: [], added: "2026-12-01T00:00:00Z", state: "running", ...rest };
}

function cycle(id: string, entries: CycleEntryWire[], rest: Partial<CycleWire> = {}): CycleWire {
  return {
    id,
    name: `cycle ${id}`,
    created: "2026-12-01T00:00:00Z",
    updated: "2026-12-01T00:00:00Z",
    project_dir: "/work/tug",
    entries,
    landed: 0,
    ...rest,
  };
}

const PINE = cycle("aaaa0001", [entry(1, { arc: { name: "search-index" } })], { name: "Pine", emblem: "pine", tint: 4 });
const LOOSE = { lineId: "line-1", label: "brisk-otter", emblem: "crane", tint: null, arc: null };

describe("the owner of a look is the resolver's", () => {
  test("a session bound to an arc on a cycle changes the cycle", () => {
    const owner = sessionEmblemOwner([PINE], { ...LOOSE, arc: { name: "search-index", ownerId: "o" } });
    expect(owner).toEqual({ kind: "cycle", cycle: "aaaa0001", projectDir: "/work/tug", label: "Pine", emblem: "pine", tint: 4 });
  });

  test("a session that took up a spike changes the cycle it wears", () => {
    const question = {
      id: "50000001",
      title: "Which font?",
      question: "Which font?",
      state: "open" as const,
      effect: "blocks" as const,
      options: [],
      taken_by: "seg-1",
      taken_line: "line-1",
      created: "2026-12-01T00:00:00Z",
      updated: "2026-12-01T00:00:00Z",
    };
    const spiked = { ...PINE, entries: [entry(2, { brief: "", kind: "spike", state: "ready", spike: question })] };
    expect(sessionEmblemOwner([spiked], LOOSE)).toMatchObject({ kind: "cycle", cycle: "aaaa0001" });
  });

  test("a loose session, or one bound to an arc on no cycle, changes its own line", () => {
    const loose: EmblemOwner = { kind: "line", lineId: "line-1", label: "brisk-otter", emblem: "crane", tint: null };
    expect(sessionEmblemOwner([PINE], LOOSE)).toEqual(loose);
    expect(sessionEmblemOwner([PINE], { ...LOOSE, arc: { name: "elsewhere", ownerId: "x" } })).toEqual(loose);
  });

  test("a cycle's own look is its emblem and its tint, the ink when it has none", () => {
    const bare = cycleEmblemOwner(cycle("bbbb0002", []));
    expect(bare).toMatchObject({ kind: "cycle", emblem: null, tint: null });
  });

  test("an item's target is a session or a cycle, and nothing else", () => {
    expect(isEmblemTarget({ session: "s" })).toBe(true);
    expect(isEmblemTarget({ cycle: "c" })).toBe(true);
    for (const v of [null, "s", {}, { session: "" }, { cycle: 3 }]) expect(isEmblemTarget(v)).toBe(false);
  });
});

describe("who wears what", () => {
  test("only open cycles wear an emblem, and cycles are named before lines", () => {
    const closed = cycle("cccc0003", [], { name: "Done", emblem: "boat", closed_at: "2026-12-02T00:00:00Z" });
    const shelved = cycle("dddd0004", [], { name: "Later", emblem: "sun", shelved: "2026-12-02T00:00:00Z" });
    const wearers = [
      ...cycleWearers([PINE, closed, shelved]),
      { emblem: "pine", key: "line:line-9", label: "a line" },
      { emblem: "crane", key: "line:line-1", label: "brisk-otter" },
    ];
    const worn = wornEmblems(wearers, null);
    expect(worn.get("pine")).toBe("Pine");
    expect(worn.has("boat")).toBe(false);
    expect(worn.has("sun")).toBe(false);
    expect(worn.get("crane")).toBe("brisk-otter");
  });

  test("the owner being changed is not another wearer of its own emblem", () => {
    const owner = sessionEmblemOwner([], LOOSE);
    expect(emblemOwnerKey(owner)).toBe("line:line-1");
    const worn = wornEmblems([{ emblem: "crane", key: "line:line-1", label: "brisk-otter" }], owner);
    expect(worn.has("crane")).toBe(false);
  });
});

describe("the picker's store", () => {
  test("opens where the menu stood, shows a pick at once, and closes", () => {
    emblemPickerStore.notePoint(120, 80);
    emblemPickerStore.openOwner(cycleEmblemOwner(PINE), new Map([["crane", "brisk-otter"]]));
    const open = emblemPickerStore.getOpen();
    expect(open?.x).toBe(120);
    expect(open?.y).toBe(80);
    expect(open?.worn.get("crane")).toBe("brisk-otter");
    emblemPickerStore.pick("boat", 6);
    expect(emblemPickerStore.getOpen()?.owner).toMatchObject({ emblem: "boat", tint: 6 });
    // An emblem the set does not hold, and a tint out of range, are not taken.
    emblemPickerStore.pick("nonesuch", 2);
    expect(emblemPickerStore.getOpen()?.owner.emblem).toBe("boat");
    emblemPickerStore.pick("sun", 12);
    expect(emblemPickerStore.getOpen()?.owner).toMatchObject({ emblem: "sun", tint: null });
    emblemPickerStore.close();
    expect(emblemPickerStore.getOpen()).toBeNull();
  });

  test("marks what tugcast says was used this round, and nothing when it cannot say", () => {
    emblemPickerStore.setUsed(["anchor", "boat"], true);
    expect([...emblemPickerStore.getUsed()]).toEqual(["anchor", "boat"]);
    emblemPickerStore.setUsed(["anchor"], false);
    expect(emblemPickerStore.getUsed().size).toBe(0);
  });

  test("stands just below the press, kept inside the overlay, in its own px", () => {
    const overlay = { left: 100, top: 50, width: 1000, height: 800, scale: 2 };
    expect(emblemPickerPlace(300, 250, overlay)).toEqual({ left: 100, top: 104 });
    // Past the right and bottom edges it is pulled back in, 8px clear of them.
    expect(emblemPickerPlace(2100, 1650, overlay)).toEqual({ left: 1000 - 8 - 312, top: 800 - 8 - 380 });
    expect(emblemPickerPlace(0, 0, overlay)).toEqual({ left: 8, top: 8 });
  });

  test("in a body page, stays inside the pane, off the apron past the window edge", () => {
    const overlay = { left: 0, top: 0, width: 400, height: 900, scale: 1 };
    const inset = { top: 12, left: 12, bottom: 30, right: 30 };
    expect(emblemPickerPlace(200, 800, overlay, inset)).toEqual({ left: 400 - 30 - 8 - 312, top: 900 - 30 - 8 - 380 });
    expect(emblemPickerPlace(0, 0, overlay, inset)).toEqual({ left: 20, top: 20 });
  });

  test("finds the emblem of the row pressed, and none for a press on a list of rows", () => {
    const substrate = installJsdom();
    const list = document.createElement("div");
    list.innerHTML =
      '<div class="row"><span class="tug-callsign-mark" id="a"></span><span class="name">one</span></div>' +
      '<div class="row"><span class="tug-callsign-mark" id="b"></span><span class="name">two</span></div>';
    document.body.appendChild(list);
    try {
      expect(emblemMarkFor(list.querySelector("#b + .name"))?.id).toBe("b");
      expect(emblemMarkFor(list.querySelector("#a"))?.id).toBe("a");
      expect(emblemMarkFor(list)).toBeNull();
    } finally {
      list.remove();
      substrate.restore();
    }
  });
});

describe("a ship's menu", () => {
  test("offers Change Emblem… for its cycle, and nothing else", () => {
    expect(cycleEmblemMenuItems("aaaa0001")).toEqual([
      { action: TUG_ACTIONS.CHANGE_EMBLEM, label: "Change Emblem…", value: { cycle: "aaaa0001" } },
    ]);
  });
});
