/**
 * Pin the cache in front of `read_arc`: driven through the constructor's
 * `send` seam, whose record is the store's output, and through the frame
 * decoder, so the wire's spelling is what the store is fed.
 */

import { describe, expect, test } from "bun:test";

import { ArcReadStore, arcReadKey } from "@/lib/arc-read-store";
import { decodeReadArcOk } from "@/protocol";

function storeWithWire() {
  const sent: { projectDir: string; name: string; created: string | undefined; key: string }[] = [];
  const store = new ArcReadStore((projectDir, name, created, key) => {
    sent.push({ projectDir, name, created, key });
    return true;
  });
  return { store, sent };
}

function answer(over: Record<string, unknown>) {
  const decoded = decodeReadArcOk({
    action: "read_arc_ok",
    project_dir: "/repo",
    name: "parser",
    created: "2026-11-01T00:00:00Z",
    status: "joined",
    steps_from: "tasks",
    steps: [
      { title: "The calendar", status: "done" },
      { title: "The coin", status: "withdrawn" },
    ],
    documents: [{ kind: "tasks", path: "/archive/parser/tasks.md" }],
    join_sha: "a34061901aa",
    ...over,
  });
  if (decoded === null) throw new Error("the fixture frame did not decode");
  return decoded;
}

const KEY = arcReadKey("/repo", "parser", "2026-11-01T00:00:00Z");

describe("arc read store", () => {
  test("a landed arc's record is read with its steps and never asked for again", () => {
    const { store, sent } = storeWithWire();
    store.request("/repo", "parser", "2026-11-01T00:00:00Z");
    store.request("/repo", "parser", "2026-11-01T00:00:00Z");
    expect(sent).toEqual([{ projectDir: "/repo", name: "parser", created: "2026-11-01T00:00:00Z", key: KEY }]);
    expect(store.getRecord(KEY)).toBeUndefined();

    let told = 0;
    store.subscribe(() => {
      told += 1;
    });
    store.applyRead(answer({}));
    expect(told).toBe(1);
    const record = store.getRecord(KEY);
    expect(record?.status).toBe("joined");
    expect(record?.steps).toEqual([
      { title: "The calendar", status: "done" },
      { title: "The coin", status: "withdrawn" },
    ]);
    expect(record?.stepsFrom).toBe("tasks");
    expect(record?.joinSha).toBe("a34061901aa");

    store.request("/repo", "parser", "2026-11-01T00:00:00Z");
    expect(sent.length).toBe(1);
  });

  test("an arc still open is asked about again, and keeps its last answer meanwhile", () => {
    const { store, sent } = storeWithWire();
    store.request("/repo", "parser", "2026-11-01T00:00:00Z");
    store.applyRead(answer({ status: "live", steps: [{ title: "First", status: "in progress" }] }));
    store.request("/repo", "parser", "2026-11-01T00:00:00Z");
    expect(sent.length).toBe(2);
    expect(store.getRecord(KEY)?.steps).toEqual([{ title: "First", status: "in progress" }]);
  });

  test("absent is an answer, asked about again next time", () => {
    const { store, sent } = storeWithWire();
    store.request("/repo", "parser", "2026-11-01T00:00:00Z");
    store.applyRead(answer({ status: "absent", steps: [], documents: [], steps_from: null }));
    expect(store.getRecord(KEY)?.status).toBe("absent");
    expect(store.getRecord(KEY)?.steps).toEqual([]);
    store.request("/repo", "parser", "2026-11-01T00:00:00Z");
    expect(sent.length).toBe(2);
  });

  test("two generations of one name are two arcs", () => {
    const { store } = storeWithWire();
    store.applyRead(answer({}));
    store.applyRead(answer({ created: "2026-11-09T00:00:00Z", steps: [] }));
    expect(store.getRecord(KEY)?.steps.length).toBe(2);
    expect(store.getRecord(arcReadKey("/repo", "parser", "2026-11-09T00:00:00Z"))?.steps.length).toBe(0);
    // An ask that named no generation is keyed apart from both.
    store.applyRead(answer({ created: null, steps: [{ title: "Only", status: "done" }] }));
    expect(store.getRecord(arcReadKey("/repo", "parser", undefined))?.steps.length).toBe(1);
  });

  test("a refused ask holds nothing and is asked again", () => {
    const { store, sent } = storeWithWire();
    store.request("/repo", "parser", "2026-11-01T00:00:00Z");
    store.applyFailed(KEY);
    expect(store.getRecord(KEY)).toBeUndefined();
    store.request("/repo", "parser", "2026-11-01T00:00:00Z");
    expect(sent.length).toBe(2);
  });

  test("with no transport nothing is claimed, and the next request asks", () => {
    let up = false;
    let asks = 0;
    const store = new ArcReadStore(() => {
      asks += 1;
      return up;
    });
    store.request("/repo", "parser", undefined);
    up = true;
    store.request("/repo", "parser", undefined);
    store.request("/repo", "parser", undefined);
    expect(asks).toBe(2);
  });

  test("a reconnect forgets every record", () => {
    const { store, sent } = storeWithWire();
    store.applyRead(answer({}));
    store.forgetAll();
    expect(store.getRecord(KEY)).toBeUndefined();
    store.request("/repo", "parser", "2026-11-01T00:00:00Z");
    expect(sent.length).toBe(1);
  });
});

describe("decodeReadArcOk", () => {
  test("drops a malformed step and keeps the rest", () => {
    const decoded = answer({ steps: [{ title: "Kept", status: "done" }, { title: 7 }, null] });
    expect(decoded.record.steps).toEqual([{ title: "Kept", status: "done" }]);
  });

  test("refuses a frame with no name, no project or an unknown status", () => {
    const base = { action: "read_arc_ok", project_dir: "/repo", name: "parser", status: "joined" };
    expect(decodeReadArcOk(base)).not.toBeNull();
    expect(decodeReadArcOk({ ...base, name: "" })).toBeNull();
    expect(decodeReadArcOk({ ...base, project_dir: undefined })).toBeNull();
    expect(decodeReadArcOk({ ...base, status: "sideways" })).toBeNull();
    expect(decodeReadArcOk({ ...base, action: "resolve_arcs_ok" })).toBeNull();
    expect(decodeReadArcOk(null)).toBeNull();
  });
});
