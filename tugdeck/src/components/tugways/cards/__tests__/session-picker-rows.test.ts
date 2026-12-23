/**
 * Unit tests for the Choose Session sheet's list rows and the selection that
 * walks them.
 *
 * Two things are under test. Which rows stand: a group shows its band, an
 * unfolded one its New session row and its sessions, and a filter trades the
 * structure for the matches. And where Open goes when the reader's pick is no
 * longer on screen: never to something hidden, and with nothing picked, to
 * the first group's New session row — the project the sheet opens on. The
 * project directory field's selection names no row, so it stands whatever the
 * list shows. The New project row is chosen for the reader only when there is
 * nothing else in the folder. And how a long project is paged: its newest sessions a page at a
 * time, a Show more row while it holds more, and a filter that reads only the
 * sessions paged in.
 */

import { describe, expect, it } from "bun:test";

import type { SessionRow } from "@/protocol";

import { pickerGroupFrom, type PickerGroup } from "../session-picker-groups";
import {
  effectiveSelection,
  groupOfSelection,
  pickerRowId,
  pickerRowsFrom,
  pickerSelectionOf,
  PICKER_PAGE_SIZE,
  showMoreLabel,
  type PickerRow,
} from "../session-picker-rows";

function row(id: string, prompt: string, opts: { live?: boolean } = {}): SessionRow {
  return {
    session_id: id,
    line_id: id,
    workspace_key: "w",
    project_dir: "/p",
    created_at: 0,
    last_used_at: 0,
    turn_count: 2,
    last_user_prompt: prompt,
    state: opts.live === true ? "live" : "closed",
    card_id: null,
    background: false,
    name: null,
    name_user_set: false,
    tag: id,
    synopsis: null,
    origin: "tug",
    terminal_live: null,
    file_size: 10,
  } as SessionRow;
}

function group(
  dir: string,
  rows: SessionRow[],
  opts: {
    inWorkspace?: boolean;
    status?: "pending" | "missing";
    folder?: "inside" | "itself";
  } = {},
): PickerGroup {
  return pickerGroupFrom(
    { projectDir: dir, inWorkspace: opts.inWorkspace ?? false, folder: opts.folder },
    opts.status === "pending"
      ? { status: "pending", rows: [] }
      : { status: "ready", rows, dirExists: opts.status !== "missing" },
  );
}

const ids = (rows: readonly PickerRow[]): string[] => rows.map(pickerRowId);

const TUG = group("/src/tug", [row("t1", "fold the band"), row("t2", "heron audit")], {
  inWorkspace: true,
});
const EUCIT = group("/src/eucit", [row("e1", "heron register"), row("e2", "people index")]);
const GONE = group("/src/gone", [], { status: "missing" });
const WAITING = group("/src/waiting", [], { status: "pending" });

const openOnly =
  (...dirs: string[]) =>
  (dir: string): boolean =>
    dirs.includes(dir);

describe("the New project row", () => {
  const ATLAS = group("/code/atlas", [], { folder: "inside" });
  const CODE = group("/code", [], { folder: "itself" });
  const rowsIn = (groups: PickerGroup[], filter = "", ...open: string[]): PickerRow[] =>
    pickerRowsFrom(groups, openOnly(...open), filter, undefined, "/code");
  const OFFER = { kind: "project-new", projectDir: "/code" } as const;

  it("heads the folder's own groups, after the projects already there", () => {
    expect(ids(rowsIn([EUCIT, ATLAS, CODE]))).toEqual([
      "group:/src/eucit",
      "project-new:/code",
      "group:/code/atlas",
      "group:/code",
    ]);
    expect(ids(rowsIn([EUCIT]))).toEqual(["group:/src/eucit", "project-new:/code"]);
  });

  it("is absent where projects do not live, and under a filter", () => {
    expect(ids(pickerRowsFrom([EUCIT], openOnly(), ""))).toEqual(["group:/src/eucit"]);
    expect(ids(rowsIn([EUCIT, ATLAS, CODE], "people"))).toEqual(["group:/src/eucit", "resume:e2"]);
  });

  it("is chosen for the reader in an empty folder, and only there", () => {
    expect(effectiveSelection(rowsIn([CODE]), null)).toEqual(OFFER);
    expect(effectiveSelection(rowsIn([ATLAS, CODE]), null)).toBeNull();
    // Unfolding the folder says where a session goes.
    expect(effectiveSelection(rowsIn([CODE], "", "/code"), null)).toEqual({
      kind: "session-new",
      projectDir: "/code",
    });
  });

  it("stays chosen while it is shown, and is no pick of the whole folder when it is not", () => {
    expect(effectiveSelection(rowsIn([ATLAS, CODE]), OFFER)).toBe(OFFER);
    const gone = pickerRowsFrom([TUG, CODE], openOnly("/src/tug", "/code"), "");
    expect(effectiveSelection(gone, OFFER)).toEqual({ kind: "session-new", projectDir: "/src/tug" });
    expect(groupOfSelection([CODE], OFFER)).toBeNull();
  });
});

describe("pickerRowsFrom — the rows the list shows", () => {
  it("shows every band, and an open group's New session row and sessions", () => {
    expect(ids(pickerRowsFrom([TUG, EUCIT], openOnly("/src/tug"), ""))).toEqual([
      "group:/src/tug",
      "new:/src/tug",
      "resume:t1",
      "resume:t2",
      "group:/src/eucit",
    ]);
  });

  it("gives a missing directory no New session row — there is nowhere to start one", () => {
    expect(ids(pickerRowsFrom([GONE], openOnly("/src/gone"), ""))).toEqual([
      "group:/src/gone",
    ]);
  });

  it("lets a pending group offer its New session row before its sessions arrive", () => {
    expect(ids(pickerRowsFrom([WAITING], openOnly("/src/waiting"), ""))).toEqual([
      "group:/src/waiting",
      "new:/src/waiting",
    ]);
  });

  it("under a filter unfolds every group with a match, hides the rest, and drops the New rows", () => {
    // EUCIT is folded, and the filter opens it anyway: the reader asked for rows.
    expect(ids(pickerRowsFrom([TUG, EUCIT, GONE], openOnly("/src/tug"), "heron"))).toEqual([
      "group:/src/tug",
      "resume:t2",
      "group:/src/eucit",
      "resume:e1",
    ]);
  });

  it("yields no rows at all when nothing matches", () => {
    expect(pickerRowsFrom([TUG, EUCIT], openOnly("/src/tug"), "zebra")).toEqual([]);
  });
});

describe("effectiveSelection — where Open goes", () => {
  const rows = pickerRowsFrom([TUG, EUCIT], openOnly("/src/tug"), "");

  it("with nothing picked, is the first group's New session row", () => {
    expect(effectiveSelection(rows, null)).toEqual({
      kind: "session-new",
      projectDir: "/src/tug",
    });
  });

  it("keeps a pick the list still shows", () => {
    const pick = { kind: "session-resume", projectDir: "/src/tug", sessionId: "t2" } as const;
    expect(effectiveSelection(rows, pick)).toBe(pick);
    const band = { kind: "group", projectDir: "/src/eucit" } as const;
    expect(effectiveSelection(rows, band)).toBe(band);
  });

  it("falls back to the pick's own project's New session row when its row is hidden", () => {
    const hidden = { kind: "session-resume", projectDir: "/src/tug", sessionId: "gone" } as const;
    expect(effectiveSelection(rows, hidden)).toEqual({
      kind: "session-new",
      projectDir: "/src/tug",
    });
  });

  it("under a filter, falls to the first match — never to a row the reader cannot see", () => {
    const filtered = pickerRowsFrom([TUG, EUCIT], openOnly("/src/tug"), "register");
    expect(effectiveSelection(filtered, { kind: "session-new", projectDir: "/src/tug" })).toEqual({
      kind: "session-resume",
      projectDir: "/src/eucit",
      sessionId: "e1",
    });
  });

  it("never picks a live session", () => {
    const live = group("/src/live", [row("l1", "busy", { live: true })]);
    const only = pickerRowsFrom([live], openOnly("/src/live"), "busy");
    expect(effectiveSelection(only, null)).toBeNull();
  });

  it("keeps the field's selection whatever the list shows — it names no row", () => {
    const field = { kind: "field" } as const;
    expect(effectiveSelection(rows, field)).toBe(field);
    expect(effectiveSelection([], field)).toBe(field);
    const filtered = pickerRowsFrom([TUG, EUCIT], openOnly("/src/tug"), "register");
    expect(effectiveSelection(filtered, field)).toBe(field);
  });

  it("gives the field's selection no group — the directory is the picker's to hold", () => {
    expect(groupOfSelection([TUG, EUCIT], { kind: "field" })).toBeNull();
    expect(groupOfSelection([TUG, EUCIT], { kind: "group", projectDir: "/src/eucit" })).toBe(EUCIT);
  });
});

describe("paging — a project shows its newest sessions a page at a time", () => {
  // 45 sessions, newest first: s00 … s44. Only s30 mentions the osprey.
  const many = Array.from({ length: 45 }, (_, i) => {
    const id = `s${String(i).padStart(2, "0")}`;
    return row(id, i === 30 ? "osprey census" : i === 3 ? "kestrel census" : `prompt ${id}`);
  });
  const LONG = group("/src/long", many, { inWorkspace: true });
  const open = openOnly("/src/long", "/src/tug");
  const shows =
    (count: number) =>
    (dir: string): number =>
      dir === "/src/long" ? count : PICKER_PAGE_SIZE;
  const resumeIds = (rows: readonly PickerRow[]): string[] =>
    rows.filter((r) => r.kind === "session-resume").map(pickerRowId);
  const moreRow = (rows: readonly PickerRow[]): Extract<PickerRow, { kind: "more" }> | undefined =>
    rows.find((r): r is Extract<PickerRow, { kind: "more" }> => r.kind === "more");

  it("caps a project at its first page, and ends it on a Show more row", () => {
    const rows = pickerRowsFrom([LONG], open, "");
    expect(resumeIds(rows)).toHaveLength(PICKER_PAGE_SIZE);
    expect(resumeIds(rows)[0]).toBe("resume:s00");
    expect(resumeIds(rows)[PICKER_PAGE_SIZE - 1]).toBe("resume:s19");
    expect(ids(rows)[rows.length - 1]).toBe("more:/src/long");
    expect(moreRow(rows)).toMatchObject({ shown: 20, total: 45 });
  });

  it("gives a project that fits its page no Show more row", () => {
    const rows = pickerRowsFrom([TUG, LONG], open, "", shows(45));
    expect(moreRow(rows)).toBeUndefined();
    expect(resumeIds(rows)).toHaveLength(2 + 45);
  });

  it("shows as many as the count says, per project", () => {
    const rows = pickerRowsFrom([LONG, TUG], open, "", shows(40));
    expect(resumeIds(rows).filter((id) => id.startsWith("resume:s"))).toHaveLength(40);
    expect(moreRow(rows)).toMatchObject({ shown: 40, total: 45 });
    // The other project is untouched by this one's count.
    expect(resumeIds(rows)).toContain("resume:t2");
  });

  it("drops the Show more row once the last page is in, whatever the count overshoots by", () => {
    const rows = pickerRowsFrom([LONG], open, "", shows(60));
    expect(resumeIds(rows)).toHaveLength(45);
    expect(moreRow(rows)).toBeUndefined();
  });

  it("gives a folded project no Show more row", () => {
    expect(ids(pickerRowsFrom([LONG], openOnly(), ""))).toEqual(["group:/src/long"]);
  });

  it("says how many the next page adds, and the true remainder on the last one", () => {
    expect(showMoreLabel(20, 143)).toBe("Show 20 more · 20 of 143");
    expect(showMoreLabel(40, 45)).toBe("Show 5 more · 40 of 45");
  });

  it("filters only the sessions paged in, and shows no Show more row while it does", () => {
    // s03 is on the first page; s30 is not.
    expect(ids(pickerRowsFrom([LONG], open, "kestrel"))).toEqual([
      "group:/src/long",
      "resume:s03",
    ]);
    expect(pickerRowsFrom([LONG], open, "osprey")).toEqual([]);
    // Paged in, the same session is found.
    expect(ids(pickerRowsFrom([LONG], open, "osprey", shows(40)))).toEqual([
      "group:/src/long",
      "resume:s30",
    ]);
    // A term both pages match yields only the shown one's row.
    expect(resumeIds(pickerRowsFrom([LONG], open, "census"))).toEqual(["resume:s03"]);
  });

  it("reads the Show more row as its project, as a band does", () => {
    const rows = pickerRowsFrom([LONG], open, "");
    const more = moreRow(rows);
    expect(more).toBeDefined();
    const pick = pickerSelectionOf(more as PickerRow);
    expect(pick).toEqual({ kind: "more", projectDir: "/src/long" });
    expect(effectiveSelection(rows, pick)).toBe(pick);
    expect(groupOfSelection([LONG], pick)).toBe(LONG);
  });

  it("falls back to the project's New session row when a page boundary moves past the pick", () => {
    // A session picked on the second page, then the page is no longer shown.
    const pick = { kind: "session-resume", projectDir: "/src/long", sessionId: "s30" } as const;
    expect(effectiveSelection(pickerRowsFrom([LONG], open, "", shows(40)), pick)).toBe(pick);
    expect(effectiveSelection(pickerRowsFrom([LONG], open, ""), pick)).toEqual({
      kind: "session-new",
      projectDir: "/src/long",
    });
    // The Show more row itself goes when the last page lands.
    const more = { kind: "more", projectDir: "/src/long" } as const;
    expect(effectiveSelection(pickerRowsFrom([LONG], open, "", shows(45)), more)).toEqual({
      kind: "session-new",
      projectDir: "/src/long",
    });
  });
});
