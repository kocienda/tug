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
import type { PathReference } from "@/lib/annotator/detect-path-reference";
import type { PathVerdict } from "@/lib/annotator/path-resolution";

import { pathPreviewKey } from "../open-app-preview";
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

function tool(toolName: string, toolUseId: string, input: Record<string, string>): Message {
  return {
    kind: "tool_use",
    messageKey: toolUseId,
    createdAt: 0,
    toolUseId,
    toolName,
    input,
    status: "done",
    result: null,
    structuredResult: null,
    toolWallMs: null,
  };
}

function said(messageKey: string, text: string): Message {
  return { kind: "assistant_text", messageKey, createdAt: 0, text } as Message;
}

/**
 * A resolver that confirms the absolute paths in `onDisk`, as the annotator's
 * would once its probe answered, and leaves the rest unknown.
 */
function resolverFor(onDisk: string[]): (reference: PathReference) => PathVerdict {
  return (reference) =>
    onDisk.includes(reference.path)
      ? { state: "confirmed", canonical: reference.path, isDir: false }
      : { state: "unknown" };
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
  return { turnKey: "t", submitAt: 0, origin: "user", suppressed, messages, inputProgress: {}, inputLandedAt: {}, lastHeardAt: null };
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

  test("takes in Writes, Edits and confirmed text paths, in conversation order", () => {
    const bytes = createAtomBytesStore();
    const snap: Snap = {
      transcript: [
        turn([
          read("r1", "/w/a.png"),
          said("m1", "I drew `/w/chart.png` and the report is /w/report.pdf, notes in /w/notes.md."),
          tool("Write", "w1", { file_path: "/w/chart.png" }),
          tool("Edit", "e1", { file_path: "/w/style.css" }),
          tool("NotebookEdit", "n1", { notebook_path: "/w/book.ipynb" }),
          said("m2", "Here is `/w/chart.png` again, and `/w/missing.png`."),
        ]),
      ],
      activeTurn: null,
    };
    const resolve = resolverFor(["/w/chart.png", "/w/report.pdf", "/w/notes.md"]);
    const items = transcriptPreviewItems(snap, bytes, resolve);
    expect(items.map((i) => i.key)).toEqual([
      "r1",
      pathPreviewKey("/w/chart.png", "m1"),
      pathPreviewKey("/w/report.pdf", "m1"),
      "w1",
      pathPreviewKey("/w/chart.png", "m2"),
    ]);
    // A text path's picture is versioned by its message, as the chip's is.
    expect(items[1]?.source).toEqual({ kind: "image-path", path: "/w/chart.png", version: "m1" });
    expect(items[2]?.source).toEqual({ kind: "pdf-path", path: "/w/report.pdf" });
    expect(items[3]?.source).toEqual({ kind: "image-path", path: "/w/chart.png", version: "w1" });
  });

  test("without a resolver no text path joins, and an unconfirmed one never does", () => {
    const bytes = createAtomBytesStore();
    const snap: Snap = { transcript: [turn([said("m1", "See `/w/chart.png`.")])], activeTurn: null };
    expect(transcriptPreviewItems(snap, bytes)).toEqual([]);
    expect(transcriptPreviewItems(snap, bytes, resolverFor([]))).toEqual([]);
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

  test("a verdict that lands brings its text path into the open walk", () => {
    const fake = fakeStore({ transcript: [turn([said("m1", "See `/w/chart.png`.")])], activeTurn: null });
    const onDisk: string[] = [];
    const verdictListeners = new Set<() => void>();
    const source = transcriptPreviewSource(fake.store, () => ({
      resolvePath: resolverFor(onDisk),
      subscribe: (listener) => {
        const l = () => listener([]);
        verdictListeners.add(l);
        return () => verdictListeners.delete(l);
      },
    }));
    let heard = 0;
    const off = source.subscribe(() => heard++);
    expect(source.getItems()).toEqual([]);
    onDisk.push("/w/chart.png");
    for (const l of verdictListeners) l();
    expect(heard).toBe(1);
    expect(source.getItems().map((i) => i.key)).toEqual([pathPreviewKey("/w/chart.png", "m1")]);
    off();
    expect(verdictListeners.size).toBe(0);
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
