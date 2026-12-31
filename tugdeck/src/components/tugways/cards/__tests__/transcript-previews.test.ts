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
  leadingDirectory,
  transcriptPreviewItems,
  transcriptPreviewSource,
  transcriptPreviewStart,
  TURN_STRIP_LIMIT,
  turnStrip,
  turnStripSource,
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

function bash(
  toolUseId: string,
  command: string,
  stdout = "",
  status: "pending" | "done" | "error" = "done",
): Message {
  return {
    ...tool("Bash", toolUseId, { command }),
    status,
    result: stdout,
    structuredResult: { stdout, stderr: "" },
  } as Message;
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

describe("a Bash call's pictures", () => {
  const keysOf = (
    messages: Message[],
    resolve: ((reference: PathReference) => PathVerdict) | null,
  ): string[] =>
    transcriptPreviewItems({ transcript: [turn(messages)], activeTurn: null }, createAtomBytesStore(), resolve).map(
      (i) => i.key,
    );

  test("a command that names a PNG and output that names a .mov are two items of one call", () => {
    const call = bash("b1", "liven render --out /w/lines.png | tee /w/log.txt", "wrote /w/lines.png\nwrote /w/muscles.mov\n");
    const items = transcriptPreviewItems(
      { transcript: [turn([call])], activeTurn: null },
      createAtomBytesStore(),
      resolverFor(["/w/lines.png", "/w/muscles.mov", "/w/log.txt"]),
    );
    expect(items.map((i) => [i.key, i.source])).toEqual([
      [pathPreviewKey("/w/lines.png", "b1"), { kind: "image-path", path: "/w/lines.png", version: "b1" }],
      [pathPreviewKey("/w/muscles.mov", "b1"), { kind: "video-path", path: "/w/muscles.mov", version: "b1" }],
    ]);
  });

  test("a relative path is found under the directory the command moved to, before the session's", () => {
    // The shape of the liven session's own calls.
    const command =
      "cd /l/face-muscles/people/making && ./liven.sh still a.liven --out ../../scratch/nets.png && open nets.png";
    const session = (reference: PathReference): PathVerdict =>
      resolverFor(["/l/face-muscles/scratch/nets.png", "/l/face-muscles/people/making/nets.png", "/s/here.png"])(
        reference.path.startsWith("/") ? reference : { ...reference, path: `/s/${reference.path}` },
      );
    expect(keysOf([bash("b1", command, "./here.png")], (r) => session({ ...r, path: r.path.replace(/^\.\//, "") }))).toEqual([
      pathPreviewKey("/l/face-muscles/scratch/nets.png", "b1"),
      pathPreviewKey("/l/face-muscles/people/making/nets.png", "b1"),
      pathPreviewKey("/s/here.png", "b1"),
    ]);
  });

  test("a bare name is looked for in the session's directory, never by name across the project", () => {
    const asked: PathReference[] = [];
    const resolve = (reference: PathReference): PathVerdict => {
      asked.push(reference);
      return reference.path === "./here.png"
        ? { state: "confirmed", canonical: "/s/here.png", isDir: false }
        : { state: "missing" };
    };
    expect(keysOf([bash("b1", "draw -o here.png", "sub/there.png\n../up.png")], resolve)).toEqual([
      pathPreviewKey("/s/here.png", "b1"),
    ]);
    expect(asked).toEqual([
      { path: "./here.png", shape: "path" },
      { path: "./sub/there.png", shape: "path" },
      { path: "../up.png", shape: "path" },
    ]);
  });

  test("while the moved-to directory's answer is out, the session's is not taken", () => {
    const resolve = (reference: PathReference): PathVerdict =>
      reference.path === "/l/a.png"
        ? { state: "pending" }
        : { state: "confirmed", canonical: "/s/a.png", isDir: false };
    expect(keysOf([bash("b1", "cd /l && draw a.png")], resolve)).toEqual([]);
  });

  test("a path that does not resolve, a directory, a failed call and a running one give nothing", () => {
    const resolve = resolverFor(["/w/a.png"]);
    expect(keysOf([bash("b1", "draw /w/gone.png")], resolve)).toEqual([]);
    expect(keysOf([bash("b1", "draw /w/a.png", "", "error")], resolve)).toEqual([]);
    expect(keysOf([bash("b1", "draw /w/a.png", "", "pending")], resolve)).toEqual([]);
    expect(keysOf([bash("b1", "draw /w/a.png")], null)).toEqual([]);
    const folder = (): PathVerdict => ({ state: "confirmed", canonical: "/w/a.png", isDir: true });
    expect(keysOf([bash("b1", "ls /w/a.png")], folder)).toEqual([]);
  });

  test("only paths that preview are asked about, once each", () => {
    const asked: string[] = [];
    const resolve = (reference: PathReference): PathVerdict => {
      asked.push(reference.path);
      return { state: "missing" };
    };
    keysOf([bash("b1", "cat /w/a.ts /w/b.md /w/c.png", "/w/c.png\n/w/d.rs")], resolve);
    expect(asked).toEqual(["/w/c.png"]);
  });

  test("a leading cd is read quoted, escaped or bare, and only when absolute", () => {
    expect(leadingDirectory("cd /w/x && ls")).toBe("/w/x");
    expect(leadingDirectory("cd '/w/my app'; ls")).toBe("/w/my app");
    expect(leadingDirectory('cd "/w/my app"\nls')).toBe("/w/my app");
    expect(leadingDirectory("cd /w/my\\ app && ls")).toBe("/w/my app");
    expect(leadingDirectory("cd sub && ls")).toBeNull();
    expect(leadingDirectory('cd "$ROOT" && ls')).toBeNull();
    expect(leadingDirectory("ls && cd /w/x")).toBeNull();
  });
});

describe("turnStrip", () => {
  const looks = (messages: Message[], resolve: ((reference: PathReference) => PathVerdict) | null) =>
    turnStrip(messages, resolve).shown.map(({ path, item }) => [path, item.key]);

  test("a file drawn several times is one thumbnail, in its first place, at its latest look", () => {
    const messages = [
      bash("b1", "draw --out /w/lines.png"),
      read("r1", "/w/other.png"),
      bash("b2", "draw --out /w/lines.png"),
      read("r2", "/w/lines.png"),
    ];
    expect(looks(messages, resolverFor(["/w/lines.png", "/w/other.png"]))).toEqual([
      ["/w/lines.png", "r2"],
      ["/w/other.png", "r1"],
    ]);
  });

  test("eight are drawn and the rest counted, and every one of them is in the walk", () => {
    const paths = Array.from({ length: 11 }, (_, i) => `/w/${i}.png`);
    const messages = [userWith([image("img-1")]), bash("b1", "ls /w", paths.join("\n")), read("r1", "/w/doc.pdf")];
    const resolve = resolverFor([...paths, "/w/doc.pdf"]);
    const { shown, rest } = turnStrip(messages, resolve);
    expect(shown.map((a) => a.path)).toEqual(paths.slice(0, TURN_STRIP_LIMIT));
    expect(rest.map((a) => a.path)).toEqual([...paths.slice(TURN_STRIP_LIMIT), "/w/doc.pdf"]);
    const walk = transcriptPreviewItems(
      { transcript: [turn(messages)], activeTurn: null },
      createAtomBytesStore(),
      resolve,
    ).map((i) => i.key);
    for (const { item } of [...shown, ...rest]) expect(walk).toContain(item.key);
  });

  test("a row with no assets, or only the user's own, has an empty strip", () => {
    const none = { shown: [], rest: [] };
    expect(turnStrip([], null)).toEqual(none);
    expect(turnStrip([userWith([image("img-1")]), said("m1", "Done."), read("r1", "/w/a.ts")], resolverFor([]))).toEqual(none);
  });

  test("a file the turn's text names is in the strip, once with the call that drew it", () => {
    const messages = [bash("b1", "draw --out /w/a.png"), said("m1", "Drew /w/a.png beside /w/b.png.")];
    expect(looks(messages, resolverFor(["/w/a.png", "/w/b.png"]))).toEqual([
      ["/w/a.png", pathPreviewKey("/w/a.png", "m1")],
      ["/w/b.png", pathPreviewKey("/w/b.png", "m1")],
    ]);
  });

  test("two spellings of one file are one thumbnail, and it waits for the answer that says so", () => {
    const messages = [bash("b1", "draw /real/a.png"), read("r1", "/link/a.png")];
    const canonical: PathVerdict = { state: "confirmed", canonical: "/real/a.png", isDir: false };
    const waiting = (reference: PathReference): PathVerdict =>
      reference.path === "/link/a.png" ? { state: "pending" } : canonical;
    expect(looks(messages, waiting)).toEqual([["/real/a.png", pathPreviewKey("/real/a.png", "b1")]]);
    expect(looks(messages, () => canonical)).toEqual([["/real/a.png", "r1"]]);
  });

  test("a file deleted after the turn keeps its thumbnail, and its place in the walk", () => {
    const messages = [bash("b1", "draw --out /w/a.png")];
    const kept = [["/w/a.png", pathPreviewKey("/w/a.png", "b1")]];
    expect(looks(messages, resolverFor(["/w/a.png"]))).toEqual(kept);
    const gone = (): PathVerdict => ({ state: "missing" });
    expect(looks(messages, gone)).toEqual(kept);
    const walk = transcriptPreviewItems({ transcript: [turn(messages)], activeTurn: null }, createAtomBytesStore(), gone);
    expect(walk.map((i) => i.key)).toEqual([pathPreviewKey("/w/a.png", "b1")]);
  });

  test("a file that is gone says so, and a source tells of it", () => {
    let there = true;
    let tell: (() => void) | null = null;
    const source = turnStripSource([read("r1", "/w/a.png")], {
      resolvePath: () => (there ? { state: "confirmed", canonical: "/w/a.png", isDir: false } : { state: "missing" }),
      subscribe: (listener) => {
        tell = () => listener([]);
        return () => {};
      },
    });
    source.subscribe(() => {});
    expect(source.getStrip().shown.map((a) => a.gone)).toEqual([false]);
    there = false;
    tell!();
    expect(source.getStrip().shown.map((a) => [a.path, a.gone])).toEqual([["/w/a.png", true]]);
  });

  test("as a source it is the same object until a verdict adds a file, one that lands before anyone listens included", () => {
    const onDisk: string[] = [];
    let tell: (() => void) | null = null;
    const source = turnStripSource([bash("b1", "draw /w/a.png /w/b.png")], {
      resolvePath: (reference) => resolverFor(onDisk)(reference),
      subscribe: (listener) => {
        tell = () => listener([]);
        return () => {};
      },
    });
    const paths = () => source.getStrip().shown.map((a) => a.path);
    expect(paths()).toEqual([]);
    onDisk.push("/w/a.png");
    source.subscribe(() => {});
    expect(paths()).toEqual(["/w/a.png"]);
    const held = source.getStrip();
    tell!();
    expect(source.getStrip()).toBe(held);
    onDisk.push("/w/b.png");
    tell!();
    expect(paths()).toEqual(["/w/a.png", "/w/b.png"]);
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
