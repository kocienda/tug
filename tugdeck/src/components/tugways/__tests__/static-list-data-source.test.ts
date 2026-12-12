import { describe, expect, test } from "bun:test";

import { StaticListDataSource } from "@/components/tugways/static-list-data-source";

interface Row {
  id: string;
  kind: "a" | "b";
}

const ROWS: readonly Row[] = [
  { id: "one", kind: "a" },
  { id: "two", kind: "b" },
];

describe("StaticListDataSource", () => {
  test("reads id, kind and item off the array", () => {
    const ds = new StaticListDataSource(ROWS, {
      id: (row: Row) => row.id,
      kind: (row: Row) => row.kind,
    });
    expect(ds.numberOfItems()).toBe(2);
    expect(ds.idForIndex(1)).toBe("two");
    expect(ds.kindForIndex(0)).toBe("a");
    expect(ds.kindForIndex(1)).toBe("b");
    expect(ds.itemAt(0)).toBe(ROWS[0]);
  });

  test("a fixed kind answers every row", () => {
    const ds = new StaticListDataSource(ROWS, { id: (row: Row) => row.id, kind: "row" });
    expect(ds.kindForIndex(1)).toBe("row");
  });

  test("roleForIndex exists only when a role is given", () => {
    const flat = new StaticListDataSource(ROWS, { id: (row: Row) => row.id, kind: "row" });
    expect(flat.roleForIndex).toBeUndefined();
    const sectioned = new StaticListDataSource(ROWS, {
      id: (row: Row) => row.id,
      kind: "row",
      role: (row: Row) => (row.kind === "a" ? "header" : "cell"),
    });
    expect(sectioned.roleForIndex?.(0)).toBe("header");
    expect(sectioned.roleForIndex?.(1)).toBe("cell");
  });

  test("the version is the array: stable per instance, distinct across arrays", () => {
    const ds = new StaticListDataSource(ROWS, { id: (row: Row) => row.id, kind: "row" });
    expect(ds.getVersion()).toBe(ds.getVersion());
    const next = new StaticListDataSource([...ROWS], { id: (row: Row) => row.id, kind: "row" });
    expect(Object.is(ds.getVersion(), next.getVersion())).toBe(false);
  });
});
