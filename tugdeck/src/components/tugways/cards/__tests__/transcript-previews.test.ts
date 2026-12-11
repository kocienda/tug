/**
 * transcript-previews.test.ts — the transcript's assets, in order, as the
 * lightbox walks them.
 *
 * No DOM: per the project's testing policy these are `bun:test` pure-logic
 * assertions over a hand-built snapshot.
 */

import { describe, expect, test } from "bun:test";

import { createAtomBytesStore } from "@/lib/atom-bytes-store";
import type {
  ActiveTurnSnapshot,
  CodeSessionSnapshot,
  Message,
  TurnEntry,
} from "@/lib/code-session-store/types";
import type { AtomSegment } from "@/lib/tug-atom-img";

import {
  transcriptPreviewItems,
  transcriptPreviewSource,
  transcriptPreviewStart,
} from "../transcript-previews";

function read(
  toolUseId: string,
  path: string,
  status: "pending" | "done" | "error" = "done",
): Message {
  return {
    kind: "tool_use",
    messageKey: toolUseId,
    createdAt: 0,
    toolUseId,
    toolName: "Read",
    input: { file_path: path },
    status,
    result: null,
    structuredResult: null,
    toolWallMs: null,
  };
}

function image(id: string): AtomSegment {
  return { kind: "atom", type: "image", label: id, value: `${id}.png`, id };
}

function userWith(atoms: AtomSegment[]): Message {
  return {
    kind: "user_message",
    messageKey: "u",
    createdAt: 0,
    text: "",
    attachments: atoms,
    origin: "user",
    submitAt: 0,
  };
}

function turn(messages: Message[]): TurnEntry {
  return { messages } as unknown as TurnEntry;
}

function active(messages: Message[], suppressed = false): ActiveTurnSnapshot {
  return { turnKey: "t", submitAt: 0, origin: "user", suppressed, messages };
}

type Snap = Pick<CodeSessionSnapshot, "transcript" | "activeTurn">;

describe("transcriptPreviewItems", () => {
  test("walks prompt images and finished Reads, oldest first, through the turn in flight", () => {
    const bytes = createAtomBytesStore();
    bytes.put("img-1", { content: "AAAA", mediaType: "image/png" });
    const snap: Snap = {
      transcript: [
        turn([
          userWith([image("img-1")]),
          read("r1", "/w/a.png"),
          read("r2", "/w/notes.txt"),
          read("r3", "/w/b.png", "error"),
        ]),
        turn([read("r4", "/w/doc.pdf"), read("r5", "/w/c.png", "pending")]),
      ],
      activeTurn: active([read("r6", "/w/d.jpg")]),
    };
    const items = transcriptPreviewItems(snap, bytes);
    expect(items.map((i) => i.key)).toEqual(["img-1", "r1", "r4", "r6"]);
    expect(items.map((i) => i.source.kind)).toEqual([
      "image-bytes",
      "image-path",
      "pdf-path",
      "image-path",
    ]);
  });

  test("the same file read twice is two assets, each by its own read", () => {
    const bytes = createAtomBytesStore();
    const snap: Snap = {
      transcript: [turn([read("r1", "/w/face.png"), read("r2", "/w/face.png")])],
      activeTurn: null,
    };
    const items = transcriptPreviewItems(snap, bytes);
    expect(items.map((i) => i.key)).toEqual(["r1", "r2"]);
    expect(items.map((i) => i.title)).toEqual(["face.png", "face.png"]);
  });

  test("a suppressed turn in flight holds no assets", () => {
    const bytes = createAtomBytesStore();
    const snap: Snap = {
      transcript: [],
      activeTurn: active([read("r1", "/w/a.png")], true),
    };
    expect(transcriptPreviewItems(snap, bytes)).toEqual([]);
  });
});

describe("transcriptPreviewSource", () => {
  function fakeStore(initial: Snap) {
    let snap = initial;
    const listeners = new Set<() => void>();
    const bytes = createAtomBytesStore();
    return {
      bytes,
      set(next: Snap) {
        snap = next;
        for (const l of listeners) l();
      },
      store: {
        subscribe: (l: () => void) => {
          listeners.add(l);
          return () => listeners.delete(l);
        },
        getSnapshot: () => snap as CodeSessionSnapshot,
        getAtomBytesStore: () => bytes,
      },
    };
  }

  test("returns the same array until the items change, and sees a new Read land", () => {
    const transcript = [turn([read("r1", "/w/a.png")])];
    const fake = fakeStore({ transcript, activeTurn: null });
    const source = transcriptPreviewSource(fake.store);
    const off = source.subscribe(() => {});
    const first = source.getItems();
    expect(source.getItems()).toBe(first);
    fake.set({ transcript: [...transcript], activeTurn: null });
    expect(source.getItems()).toBe(first);
    fake.set({ transcript, activeTurn: active([read("r2", "/w/b.png")]) });
    expect(source.getItems().map((i) => i.key)).toEqual(["r1", "r2"]);
    off();
  });

  test("a click finds its own place, and a Read not yet in the list finds none", () => {
    const fake = fakeStore({
      transcript: [turn([read("r1", "/w/a.png"), read("r2", "/w/b.png")])],
      activeTurn: null,
    });
    const source = transcriptPreviewSource(fake.store);
    expect(transcriptPreviewStart(source, "r2")?.startIndex).toBe(1);
    expect(transcriptPreviewStart(source, "r9")).toBeNull();
  });
});
