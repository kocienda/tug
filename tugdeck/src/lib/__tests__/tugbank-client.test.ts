import { describe, expect, it } from "bun:test";

import { TugbankClient } from "@/lib/tugbank-client";
import type { TugConnection } from "@/connection";

/** Minimal fake connection that captures the DEFAULTS frame handler. */
function fakeConnection(): {
  connection: TugConnection;
  push: (payload: Uint8Array) => void;
} {
  let handler: ((payload: Uint8Array) => void) | null = null;
  const connection = {
    onFrame: (_feedId: number, cb: (payload: Uint8Array) => void) => {
      handler = cb;
      return () => {};
    },
  } as unknown as TugConnection;
  return { connection, push: (p) => handler?.(p) };
}

const frame = (obj: unknown): Uint8Array =>
  new TextEncoder().encode(JSON.stringify(obj));

describe("TugbankClient boot gate", () => {
  it("resolves ready() on the first DEFAULTS frame, not degraded", async () => {
    const { connection, push } = fakeConnection();
    const client = new TugbankClient(connection, 50);
    push(frame({ domains: {} }));
    await client.ready();
    expect(client.bootDegraded()).toBe(false);
  });

  it("resolves ready() degraded on the timeout when no frame arrives", async () => {
    // The deadline (not a real DEFAULTS frame) is what unblocks boot — this
    // is the un-brickable guarantee: an over-cap frame that never decodes
    // must not hang the splash forever.
    const { connection } = fakeConnection();
    const client = new TugbankClient(connection, 20);
    await client.ready();
    expect(client.bootDegraded()).toBe(true);
  });

  it("ignores the frame subscription flag but ready() is idempotent", () => {
    const { connection, push } = fakeConnection();
    const client = new TugbankClient(connection, 10_000);
    push(frame({ domains: { "dev.tugapp.app": { generation: 1, entries: {} } } }));
    // A second frame after ready must not throw or re-arm anything.
    push(frame({ domains: {} }));
    expect(client.bootDegraded()).toBe(false);
  });
});

describe("TugbankClient single-domain frames", () => {
  it("merges a frame naming one domain and keeps every other domain", () => {
    // tugcast sends every domain once at connect, then each changed domain
    // alone: a frame that names one domain must not drop the rest.
    const { connection, push } = fakeConnection();
    const client = new TugbankClient(connection, 10_000);
    push(
      frame({
        domains: {
          "dev.tugapp.app": { generation: 1, entries: { theme: { kind: "string", value: "brio" } } },
          "dev.tugapp.deck.layout": { generation: 4, entries: { layout: { kind: "json", value: { v: 1 } } } },
        },
      }),
    );
    const heard: string[] = [];
    client.onDomainChanged((domain) => heard.push(domain));

    push(
      frame({
        domains: {
          "dev.tugapp.app": { generation: 2, entries: { theme: { kind: "string", value: "harbor" } } },
        },
      }),
    );

    expect(client.getValue("dev.tugapp.app", "theme")).toBe("harbor");
    expect(client.getValue("dev.tugapp.deck.layout", "layout")).toEqual({ v: 1 });
    expect(heard).toEqual(["dev.tugapp.app"]);
  });

  it("drops a single-domain frame at a generation it already holds", () => {
    // A change that lands between a connection's lane subscription and its
    // snapshot arrives twice; the second copy must be a no-op.
    const { connection, push } = fakeConnection();
    const client = new TugbankClient(connection, 10_000);
    push(frame({ domains: { "dev.tugapp.app": { generation: 3, entries: { theme: { kind: "string", value: "brio" } } } } }));
    const heard: string[] = [];
    client.onDomainChanged((domain) => heard.push(domain));

    push(frame({ domains: { "dev.tugapp.app": { generation: 3, entries: { theme: { kind: "string", value: "stale" } } } } }));

    expect(client.getValue("dev.tugapp.app", "theme")).toBe("brio");
    expect(heard).toEqual([]);
  });
});
