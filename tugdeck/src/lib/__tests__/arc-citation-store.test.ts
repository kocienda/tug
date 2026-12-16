/**
 * Pin the cache in front of `resolve_arcs` — whether a project's arc log holds
 * the arc an `arc:` reference names.
 *
 * The store is driven through its own constructor seam: `send` records what a
 * batch would put on the wire, which is the store's output rather than a mock
 * of something it calls. The annotator's reading of it is app-tested.
 */

import { describe, expect, test } from "bun:test";

import { ArcCitationStore, liveArcArrived, liveArcKeys, liveArcLeft } from "@/lib/arc-citation-store";
import type { WorkspacesChangesetSnapshot } from "@/lib/changeset-types";
import { arcVerdictKey } from "@/lib/annotator/verdict-keys";
import { decodeResolveArcsOk } from "@/protocol";

function storeWithWire() {
  const sent: { projectDir: string; names: string[] }[] = [];
  const store = new ArcCitationStore((projectDir, names) => {
    sent.push({ projectDir, names: [...names] });
    return true;
  });
  return { store, sent };
}

const flush = () => new Promise<void>((resolve) => queueMicrotask(resolve));

describe("arc citation store", () => {
  test("asks once per name, batched per project", async () => {
    const { store, sent } = storeWithWire();
    store.request("/repo", "a");
    store.request("/repo", "b");
    store.request("/repo", "a");
    store.request("/other", "a");
    await flush();
    expect(sent).toEqual([
      { projectDir: "/repo", names: ["a", "b"] },
      { projectDir: "/other", names: ["a"] },
    ]);
    store.request("/repo", "a");
    await flush();
    expect(sent.length).toBe(2);
  });

  test("files found and missing answers, and names the keys that moved", () => {
    const { store } = storeWithWire();
    const notified: string[][] = [];
    store.subscribe((keys) => notified.push([...keys]));
    const reply = decodeResolveArcsOk({
      action: "resolve_arcs_ok",
      project_dir: "/repo",
      found: [
        { name: "open", fate: "live" },
        { name: "landed", fate: "joined", join_sha: "302d43b5d1" },
      ],
      missing: ["gone"],
    });
    expect(reply).not.toBeNull();
    store.applyResolved(reply!);
    expect(store.getAnswer("/repo", "open")).toEqual({
      status: "found",
      fate: "live",
    });
    expect(store.getAnswer("/repo", "landed")).toEqual({
      status: "found",
      fate: "joined",
      joinSha: "302d43b5d1",
    });
    expect(store.getAnswer("/repo", "gone")).toEqual({ status: "missing" });
    expect(store.getAnswer("/other", "open")).toEqual({ status: "pending" });
    expect(notified).toEqual([
      [
        arcVerdictKey("/repo", "open"),
        arcVerdictKey("/repo", "landed"),
        arcVerdictKey("/repo", "gone"),
      ],
    ]);
  });

  test("a refusal forgets the asks in flight without caching a miss", async () => {
    const { store, sent } = storeWithWire();
    store.request("/repo", "a");
    await flush();
    store.applyFailed();
    expect(store.getAnswer("/repo", "a")).toEqual({ status: "pending" });
    store.request("/repo", "a");
    await flush();
    expect(sent.length).toBe(2);
  });

  test("with no wire, the ask is dropped so a later pass asks again", async () => {
    let live = false;
    const sent: string[] = [];
    const store = new ArcCitationStore((_, names) => {
      if (!live) return false;
      sent.push(...names);
      return true;
    });
    store.request("/repo", "a");
    await flush();
    live = true;
    store.request("/repo", "a");
    await flush();
    expect(sent).toEqual(["a"]);
  });

  test("forgetting everything names every key it dropped", () => {
    const { store } = storeWithWire();
    store.applyResolved({ projectDir: "/repo", found: [], missing: ["x"] });
    const notified: string[][] = [];
    store.subscribe((keys) => notified.push([...keys]));
    store.forgetAll();
    expect(notified).toEqual([[arcVerdictKey("/repo", "x")]]);
    expect(store.getAnswer("/repo", "x")).toEqual({ status: "pending" });
  });

  test("a discarded arc is found with its start, and offers no join commit", () => {
    const { store } = storeWithWire();
    store.applyResolved({
      projectDir: "/repo",
      found: [{ name: "thrown", fate: "discarded", created: "2026-10-02T00:00:00Z" }],
      missing: [],
    });
    expect(store.getAnswer("/repo", "thrown")).toEqual({
      status: "found",
      fate: "discarded",
      created: "2026-10-02T00:00:00Z",
    });
  });

  test("a found arc carries the canonical project key its verdict compares", () => {
    const { store } = storeWithWire();
    store.applyResolved({
      projectDir: "/u/src/tug",
      projectKey: "/Users/k/src/tug",
      found: [{ name: "open", fate: "live" }],
      missing: [],
    });
    expect(store.getAnswer("/u/src/tug", "open")).toEqual({
      status: "found",
      fate: "live",
      projectKey: "/Users/k/src/tug",
    });
  });

  test("forgetting the live answers keeps every settled one and names what moved", async () => {
    const { store, sent } = storeWithWire();
    store.applyResolved({
      projectDir: "/repo",
      found: [
        { name: "open", fate: "live" },
        { name: "landed", fate: "joined", joinSha: "302d43b5d1" },
      ],
      missing: ["gone"],
    });
    const notified: string[][] = [];
    store.subscribe((keys) => notified.push([...keys]));
    store.forgetLive();
    expect(notified).toEqual([[arcVerdictKey("/repo", "open")]]);
    expect(store.getAnswer("/repo", "open")).toEqual({ status: "pending" });
    expect(store.getAnswer("/repo", "landed").status).toBe("found");
    expect(store.getAnswer("/repo", "gone")).toEqual({ status: "missing" });
    // The arc that was live is asked again; nothing settled is.
    store.request("/repo", "open");
    store.request("/repo", "landed");
    await flush();
    expect(sent).toEqual([{ projectDir: "/repo", names: ["open"] }]);
    // With no live answer left, a second forget tells nobody.
    store.forgetLive();
    expect(notified.length).toBe(1);
  });

  test("an arc leaving or arriving in the aggregate's live arcs is seen, keyed canonically", () => {
    const snapshot = (...names: string[]) =>
      ({
        projects: [
          {
            // The spelling the project was opened under, and its canonical
            // key: the live keys are the key's ([L29]).
            project_dir: "/u/repo",
            workspace_key: "/repo",
            changesets: [
              ...names.map((name) => ({ kind: "arc", display_name: name })),
              { kind: "session", display_name: "a-session" },
            ],
          },
        ],
      }) as unknown as WorkspacesChangesetSnapshot;
    const two = liveArcKeys(snapshot("a", "b"));
    expect([...two]).toEqual([arcVerdictKey("/repo", "a"), arcVerdictKey("/repo", "b")]);
    expect(liveArcLeft(two, liveArcKeys(snapshot("a")))).toBe(true);
    expect(liveArcLeft(two, liveArcKeys(snapshot("a", "b", "c")))).toBe(false);
    expect(liveArcLeft(two, two)).toBe(false);
    expect(liveArcArrived(two, liveArcKeys(snapshot("a", "b", "c")))).toBe(true);
    expect(liveArcArrived(two, liveArcKeys(snapshot("a")))).toBe(false);
    expect(liveArcArrived(two, two)).toBe(false);
  });

  test("forgetting the missing answers re-asks a name asked before its arc opened", async () => {
    // A fence names its arcs before they exist, so its first ask answers
    // missing. Once the arc opens, that miss must not stand.
    const { store, sent } = storeWithWire();
    store.applyResolved({
      projectDir: "/repo",
      found: [
        { name: "open", fate: "live" },
        { name: "landed", fate: "joined", joinSha: "302d43b5d1" },
      ],
      missing: ["queued"],
    });
    const notified: string[][] = [];
    store.subscribe((keys) => notified.push([...keys]));
    store.forgetMissing();
    expect(notified).toEqual([[arcVerdictKey("/repo", "queued")]]);
    expect(store.getAnswer("/repo", "queued")).toEqual({ status: "pending" });
    expect(store.getAnswer("/repo", "open").status).toBe("found");
    expect(store.getAnswer("/repo", "landed").status).toBe("found");
    store.request("/repo", "queued");
    store.request("/repo", "landed");
    await flush();
    expect(sent).toEqual([{ projectDir: "/repo", names: ["queued"] }]);
    // With no miss left, a second forget tells nobody.
    store.forgetMissing();
    expect(notified.length).toBe(1);
  });

  test("a joined row with no sha is dropped by the decoder", () => {
    expect(
      decodeResolveArcsOk({
        action: "resolve_arcs_ok",
        project_dir: "/repo",
        found: [{ name: "x", fate: "joined" }],
        missing: [],
      })?.found,
    ).toEqual([]);
  });
});
