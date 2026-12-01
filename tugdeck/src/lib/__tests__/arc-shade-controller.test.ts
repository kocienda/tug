import { describe, it, expect } from "bun:test";

import { ArcShadeController, SHADE_KINDS, readingShadeOf, type RaisedShade } from "../arc-shade-controller";

describe("ArcShadeController", () => {
  it("rests with no shade up", () => {
    const c = new ArcShadeController();
    expect(c.getSnapshot()).toBe(null);
    expect(c.anyRaised()).toBe(false);
  });

  it("raise and lower commit the state", () => {
    const c = new ArcShadeController();
    c.raise("cycle");
    expect(c.getSnapshot()).toBe("cycle");
    expect(c.anyRaised()).toBe(true);
    c.lower();
    expect(c.getSnapshot()).toBe(null);
    expect(c.anyRaised()).toBe(false);
  });

  it("toggle flips one kind both ways", () => {
    const c = new ArcShadeController();
    c.toggle("cycle");
    expect(c.getSnapshot()).toBe("cycle");
    c.toggle("cycle");
    expect(c.getSnapshot()).toBe(null);
  });

  it("counts each kind's rises, and nothing else", () => {
    const c = new ArcShadeController();
    expect(c.risesOf("cycle")).toBe(0);
    c.raise("cycle");
    c.raise("cycle");
    expect(c.risesOf("cycle")).toBe(1);
    c.raise("time");
    expect(c.risesOf("cycle")).toBe(1);
    expect(c.risesOf("time")).toBe(1);
    c.lower();
    expect(c.risesOf("cycle")).toBe(1);
    c.toggle("cycle");
    expect(c.risesOf("cycle")).toBe(2);
  });

  it("holds one kind at a time, whichever is raised", () => {
    const c = new ArcShadeController();
    for (const kind of SHADE_KINDS) {
      c.raise(kind);
      expect(c.getSnapshot()).toBe(kind);
      for (const other of SHADE_KINDS) {
        expect(c.isRaised(other)).toBe(other === kind);
      }
    }
  });

  it("toggling another kind replaces the raised one in a single change", () => {
    const c = new ArcShadeController();
    const seen: RaisedShade[] = [];
    c.subscribe(() => seen.push(c.getSnapshot()));
    c.toggle("context");
    c.toggle("jobs");
    c.toggle("jobs");
    expect(seen).toEqual(["context", "jobs", null]);
  });

  it("a lower that names a kind leaves another kind's shade up", () => {
    const c = new ArcShadeController();
    c.raise("time");
    c.lower("cycle");
    expect(c.getSnapshot()).toBe("time");
    c.lower("time");
    expect(c.getSnapshot()).toBe(null);
  });

  it("tells its listeners of a change and not of a no-op", () => {
    const c = new ArcShadeController();
    let heard = 0;
    const off = c.subscribe(() => {
      heard += 1;
    });
    c.raise("cycle");
    c.raise("cycle");
    expect(heard).toBe(1);
    c.lower("state");
    expect(heard).toBe(1);
    c.lower();
    c.lower();
    expect(heard).toBe(2);
    off();
    c.raise("cycle");
    expect(heard).toBe(2);
  });

  it("a listener that lowers another surface sees the new state", () => {
    const c = new ArcShadeController();
    const seen: RaisedShade[] = [];
    c.subscribe(() => seen.push(c.getSnapshot()));
    c.toggle("cycle");
    c.toggle("cycle");
    expect(seen).toEqual(["cycle", null]);
  });

  it("reads every raised kind but the cycle's as a reading", () => {
    expect(readingShadeOf(null)).toBe(null);
    expect(readingShadeOf("cycle")).toBe(null);
    for (const kind of ["state", "time", "context", "jobs"] as const) {
      expect(readingShadeOf(kind)).toBe(kind);
    }
  });
});
