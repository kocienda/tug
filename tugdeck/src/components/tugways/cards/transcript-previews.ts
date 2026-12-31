/**
 * transcript-previews.ts — every asset a session transcript can preview, in
 * transcript order, as one lightbox item source.
 *
 * A preview opened from the transcript is a walk through the conversation's
 * pictures, not a window on one of them: the lightbox opens on the item that
 * was clicked, and its arrows step to the assets before and after it,
 * wherever in the transcript they sit. Five kinds of row hold assets:
 *
 *  - a user message's **image attachments**, by atom id, with the bytes the
 *    session's atom bytes store holds for them;
 *  - a finished **Read** of a file the deck can display (an image or a PDF),
 *    by its tool use id, which is also the version its thumbnail asks for;
 *  - a finished **Write**, **Edit** or **NotebookEdit** of such a file, the
 *    same way, so the file is shown as it stood after that change;
 *  - a finished **Bash** call whose command or output names such a file, once
 *    the resolver confirms it ({@link bashPaths}), keyed and versioned by the
 *    call as a text path is by its message;
 *  - a **confirmed path in the assistant's text** to such a file, keyed and
 *    versioned by the message that names it (`pathPreviewKey`), which is the
 *    key the chip beside the path carries.
 *
 * The list is read from the session's snapshot, never from the DOM: the
 * transcript unmounts rows far off screen, and an asset whose row is not
 * mounted is still in the conversation. A call still streaming or that failed
 * is no asset — its thumbnail is not live either — so it joins the list when
 * its result lands, which an open lightbox sees through the source ([L02]).
 *
 * **Text paths are found the way the annotator finds them.** The annotator
 * marks a path in rendered text by running the path grammar
 * (`scanPathReferences`) over the words and keeping a reference only once
 * the resolver says it is `confirmed`; the resolver is synchronous and
 * cached, and its later answers arrive as verdict batches. The walk does the
 * same over each assistant message's recorded text, through the transcript's
 * own resolver, and rebuilds when a batch lands, so a path joins the walk
 * exactly when its mark (and its chip) appears. A text path the walk cannot
 * resolve yet is simply not in it yet.
 *
 * A Bash call's text goes through the same grammar and resolver, with three
 * differences. Only paths whose extension previews are asked about, and the
 * text is scanned once per call, since output can be very long. A relative
 * path is tried first in the directory the command opened by moving to. And a
 * relative path or a bare name is looked for in those directories alone, never
 * by name across the project: a listing of `icon.png` in one directory must not
 * show another directory's.
 *
 * **A turn's strip is this list, cut to one row.** The thumbnails that stand
 * above a turn's answer ({@link turnStrip}, drawn by `transcript-turn-strip`)
 * are every item above but the user's own attachments, which their own message
 * shows: the files the turn's calls made or looked at and the ones its text
 * names, one per file, showing its latest look. A thumbnail carries its item's
 * key, so a press opens the walk at that file.
 *
 * Laws: [L02] the open lightbox reads the list through `useSyncExternalStore`
 * on this source; `getItems` returns the same array until an item changes.
 *
 * @module components/tugways/cards/transcript-previews
 */

import React from "react";

import type { CodeSessionStore } from "@/lib/code-session-store";
import type { AtomBytesStore } from "@/lib/atom-bytes-store";
import type { CodeSessionSnapshot, Message, ToolUseMessage } from "@/lib/code-session-store/types";
import { stripCallIdPrefix } from "@/lib/call-id-prefix";
import { scanPathReferences } from "@/lib/annotator/detect-path-reference";
import type { PathReference } from "@/lib/annotator/detect-path-reference";
import { payloadForReference } from "@/lib/annotator/payloads";
import { joinPath } from "@/lib/annotator/path-resolution";
import type { PathVerdict } from "@/lib/annotator/path-resolution";
import type { VerdictKey } from "@/lib/annotator/verdict-keys";

import { attachmentLightboxItem } from "./attachment-preview";
import { basename, previewKindOf, type PreviewKind } from "./file-preview-sheet";
import { pathPreviewKey } from "./open-app-preview";
import type { PreviewLightboxItem, PreviewLightboxItemSource } from "./preview-lightbox";
import { pathSource } from "./preview-path-source";

/**
 * The one lightbox item a Read's thumbnail opens: the file by its path, an
 * image or a PDF by its kind, so the lightbox's Open makes it a card of its
 * own. An image carries the thumbnail's `version`, so the lightbox shows the
 * same picture the thumbnail does.
 *
 * Keyed by `version` when there is one: the same file read twice is two
 * assets in the transcript, each showing what it held when it was read.
 */
export function readLightboxItem(
  path: string,
  kind: PreviewKind,
  version?: string,
): PreviewLightboxItem {
  return {
    key: version ?? path,
    title: basename(path),
    source: pathSource(kind, path, version),
  };
}

/**
 * The item a confirmed path in an assistant message opens: the file, keyed
 * and versioned by the message (`scope`), as the chip beside the path is. A
 * path a Bash call names is the same, scoped by the call.
 */
export function textPathLightboxItem(path: string, kind: PreviewKind, scope: string): PreviewLightboxItem {
  return {
    key: pathPreviewKey(path, scope),
    title: basename(path),
    source: pathSource(kind, path, scope),
  };
}

/** The tools whose finished call leaves a file worth previewing, and the field naming it. */
const FILE_TOOLS: Readonly<Record<string, string>> = {
  Read: "file_path",
  Write: "file_path",
  Edit: "file_path",
  NotebookEdit: "notebook_path",
};

/** The text a tool's input holds under `field`, or `null` when it holds none. */
function inputText(input: unknown, field: string): string | null {
  if (typeof input !== "object" || input === null) return null;
  const path = (input as Record<string, unknown>)[field];
  return typeof path === "string" && path.length > 0 ? path : null;
}

/** The resolver the walk reads text paths through: the transcript's annotator's. */
export type TextPathResolver = (reference: PathReference) => PathVerdict;

/** The confirmed image and PDF paths `text` names, once each, in order. */
export function textPaths(text: string, resolvePath: TextPathResolver): Array<[string, PreviewKind]> {
  const out: Array<[string, PreviewKind]> = [];
  const seen = new Set<string>();
  for (const reference of scanPathReferences(text)) {
    const payload = payloadForReference(reference, resolvePath(reference));
    if (payload === null || payload.kind !== "file-path" || seen.has(payload.path)) continue;
    const kind = previewKindOf(payload.path);
    if (kind === null) continue;
    seen.add(payload.path);
    out.push([payload.path, kind]);
  }
  return out;
}

/** The media paths one Bash call names, and the directory it moved to first. */
interface BashNaming {
  /** Once each as written, the command's before the output's. */
  references: readonly PathReference[];
  /** The absolute directory of a leading `cd`, or `null` without one. */
  movedTo: string | null;
}

/** `cd <dir>` opening a command and followed by another: quoted, or a bare word with escapes. */
const LEADING_CD =
  /^\s*cd\s+(?:--\s+)?(?:"([^"$`\\]+)"|'([^']+)'|((?:\\.|[^\s\\"'$`;&|<>()])+))\s*(?:&&|;|\n)/;

/** The absolute directory `command` opens by moving to, or `null`. */
export function leadingDirectory(command: string): string | null {
  const match = LEADING_CD.exec(command);
  if (match === null) return null;
  const dir = match[1] ?? match[2] ?? (match[3] ?? "").replace(/\\(.)/g, "$1");
  return dir.startsWith("/") ? dir : null;
}

/** What a Bash call printed: both streams when the result names them, else its text. */
function bashOutput(call: ToolUseMessage): string {
  const structured = call.structuredResult as { stdout?: unknown; stderr?: unknown } | null;
  const streams = [structured?.stdout, structured?.stderr].filter(
    (stream): stream is string => typeof stream === "string",
  );
  if (streams.length > 0) return streams.join("\n");
  if (typeof call.result === "string") return call.result;
  const output = (call.result as { output?: unknown } | null)?.output;
  return typeof output === "string" ? output : "";
}

/** Messages are never changed in place, so a finished call is scanned once. */
const bashNamings = new WeakMap<ToolUseMessage, BashNaming>();

function bashNaming(call: ToolUseMessage): BashNaming {
  const known = bashNamings.get(call);
  if (known !== undefined) return known;
  const written = inputText(call.input, "command") ?? "";
  const command = stripCallIdPrefix(written, call.toolUseId);
  const references = new Map<string, PathReference>();
  for (const text of [command, bashOutput(call)]) {
    for (const { path, shape } of scanPathReferences(text)) {
      if (previewKindOf(path) !== null && !references.has(path)) references.set(path, { path, shape });
    }
  }
  const naming = { references: [...references.values()], movedTo: leadingDirectory(command) };
  bashNamings.set(call, naming);
  return naming;
}

/**
 * The confirmed image, PDF and video paths a finished Bash call's command and
 * output name, once each, in order.
 *
 * A relative path or a bare name is asked about in the directory the command
 * moved to, then in the session's, and one in neither is no asset. While the
 * first answer is on its way the second is not taken, so a path never joins as
 * one file and then turns into another.
 */
export function bashPaths(
  call: ToolUseMessage,
  resolvePath: TextPathResolver,
): Array<[string, PreviewKind]> {
  const { references, movedTo } = bashNaming(call);
  const out = new Map<string, PreviewKind>();
  for (const reference of references) {
    let verdict: PathVerdict | null = null;
    const { path } = reference;
    const absolute = path.startsWith("/");
    if (movedTo !== null && !absolute) {
      verdict = resolvePath({ path: joinPath(movedTo, path), shape: "path" });
      if (verdict.state === "pending") continue;
    }
    if (verdict?.state !== "confirmed") {
      // Spelled from here, so the resolver answers from the session's
      // directory and does not search the project for the name.
      const fromHere = absolute || /^\.\.?\//.test(path) ? path : `./${path}`;
      verdict = resolvePath({ path: fromHere, shape: "path" });
    }
    const payload = payloadForReference(reference, verdict);
    if (payload === null || payload.kind !== "file-path") continue;
    const kind = previewKindOf(payload.path);
    if (kind !== null) out.set(payload.path, kind);
  }
  return [...out];
}

/** The files each message has been told are there, by the path asked about. */
const confirmedIn = new WeakMap<Message, Map<string, PathVerdict>>();

/**
 * `resolvePath` as `message` asks it: a path once confirmed stays confirmed.
 * A picture can be deleted long after the turn that drew it, and the resolver
 * hears of that; the thumbnail standing in the turn must not go with it
 * ([L44]). It holds for one message, since the same words in another can be
 * counted from another directory.
 */
function keepingConfirmed(message: Message, resolvePath: TextPathResolver): TextPathResolver {
  return (reference) => {
    const known = confirmedIn.get(message)?.get(reference.path);
    if (known !== undefined) return known;
    const verdict = resolvePath(reference);
    if (verdict.state === "confirmed") {
      const kept = confirmedIn.get(message) ?? new Map<string, PathVerdict>();
      confirmedIn.set(message, kept.set(reference.path, verdict));
    }
    return verdict;
  };
}

/** The assets one of the assistant's messages holds, in order: a call's or its text's. */
function assistantItems(message: Message, resolver: TextPathResolver | null): PreviewLightboxItem[] {
  const resolvePath = resolver === null ? null : keepingConfirmed(message, resolver);
  if (message.kind === "assistant_text") {
    if (resolvePath === null) return [];
    return textPaths(message.text, resolvePath).map(([path, kind]) =>
      textPathLightboxItem(path, kind, message.messageKey),
    );
  }
  if (message.kind !== "tool_use" || message.status !== "done") return [];
  if (message.toolName.toLowerCase() === "bash") {
    if (resolvePath === null) return [];
    return bashPaths(message, resolvePath).map(([path, kind]) =>
      textPathLightboxItem(path, kind, message.toolUseId),
    );
  }
  const field = FILE_TOOLS[message.toolName];
  const path = field === undefined ? null : inputText(message.input, field);
  const kind = path === null ? null : previewKindOf(path);
  return path === null || kind === null ? [] : [readLightboxItem(path, kind, message.toolUseId)];
}

function pushMessageItems(
  messages: ReadonlyArray<Message>,
  bytesStore: AtomBytesStore,
  resolvePath: TextPathResolver | null,
  out: PreviewLightboxItem[],
): void {
  for (const message of messages) {
    if (message.kind === "user_message") {
      for (const atom of message.attachments) {
        if (atom.type !== "image" || (atom.id ?? "") === "") continue;
        out.push(attachmentLightboxItem(atom, bytesStore));
      }
    } else {
      out.push(...assistantItems(message, resolvePath));
    }
  }
}

/**
 * Every previewable asset in the snapshot, oldest first: the committed turns,
 * then the turn in flight. A key seen twice keeps its first place (an image
 * sent again with the same atom id is one asset). Text paths are taken in
 * only with a `resolvePath`, and so are a Bash call's.
 */
export function transcriptPreviewItems(
  snapshot: Pick<CodeSessionSnapshot, "transcript" | "activeTurn">,
  bytesStore: AtomBytesStore,
  resolvePath: TextPathResolver | null = null,
): PreviewLightboxItem[] {
  const all: PreviewLightboxItem[] = [];
  for (const turn of snapshot.transcript) pushMessageItems(turn.messages, bytesStore, resolvePath, all);
  const active = snapshot.activeTurn;
  if (active !== null && !active.suppressed) {
    pushMessageItems(active.messages, bytesStore, resolvePath, all);
  }
  const seen = new Set<string>();
  return all.filter((item) => {
    if (seen.has(item.key)) return false;
    seen.add(item.key);
    return true;
  });
}

/** How many thumbnails a turn's strip draws before it counts the rest. */
export const TURN_STRIP_LIMIT = 8;

/** One file in a turn's strip. */
export interface TurnStripAsset {
  /** The file, by its canonical path when the resolver knows it; unique in the strip. */
  path: string;
  kind: PreviewKind;
  /** The message that looked last: what makes the thumbnail this look's own. */
  version: string;
  /** The turn's latest look at it, an item of the transcript's walk. */
  item: PreviewLightboxItem;
  /** The file is no longer there: it keeps its place, and opens nothing. */
  gone: boolean;
}

/** A turn's pictures: the ones drawn, and the ones past the limit. */
export interface TurnStrip {
  shown: readonly TurnStripAsset[];
  /** Counted, not drawn; the first still there is where the count opens the lightbox. */
  rest: readonly TurnStripAsset[];
}

/**
 * The strip over `messages`, one assistant row's slice of a turn. The user's
 * attachments are not in it: their own message shows them.
 *
 * A file has one thumbnail, in the place it first had, showing the turn's
 * latest look, so a file drawn again moves nothing. A Read or a Write names
 * its file as the call spelled it, which a symlink can make differ from the
 * path a command's confirmed as; both are placed by the canonical path, and a
 * file waits out of the strip while that answer is on its way.
 */
export function turnStrip(
  messages: ReadonlyArray<Message>,
  resolvePath: TextPathResolver | null,
): TurnStrip {
  const byPath = new Map<string, TurnStripAsset>();
  for (const message of messages) {
    const resolve = resolvePath === null ? null : keepingConfirmed(message, resolvePath);
    const version = message.kind === "tool_use" ? message.toolUseId : message.messageKey;
    for (const item of assistantItems(message, resolvePath)) {
      const written = item.source.path;
      const kind = previewKindOf(written);
      if (written === undefined || kind === null) continue;
      const verdict = resolve?.({ path: written, shape: "path" });
      if (verdict?.state === "pending") continue;
      const path = verdict?.state === "confirmed" ? verdict.canonical : written;
      // Asked past what the message keeps, which is only that it was there.
      const gone = resolvePath?.({ path, shape: "path" }).state === "missing";
      byPath.set(path, { path, kind, version, item, gone });
    }
  }
  const assets = [...byPath.values()];
  return { shown: assets.slice(0, TURN_STRIP_LIMIT), rest: assets.slice(TURN_STRIP_LIMIT) };
}

function sameAssets(a: readonly TurnStripAsset[], b: readonly TurnStripAsset[]): boolean {
  return a.length === b.length && a.every((one, i) => one.path === b[i]?.path && one.item.key === b[i]?.item.key && one.gone === b[i]?.gone);
}

/** A strip as a store React can read: it moves when a path's verdict does. */
export interface TurnStripSource {
  subscribe: (listener: () => void) => () => void;
  /** The same object until an asset changes. */
  getStrip: () => TurnStrip;
}

/** The strip over `messages`, kept as the resolver's verdicts land ([L02]). */
export function turnStripSource(
  messages: ReadonlyArray<Message>,
  resolution: TextPathResolution | null,
): TurnStripSource {
  let last: TurnStrip = { shown: [], rest: [] };
  let moved = true;
  return {
    subscribe: (listener) => {
      // A verdict that landed before anyone listened was not heard.
      moved = true;
      return (
        resolution?.subscribe?.(() => {
          moved = true;
          listener();
        }) ?? (() => {})
      );
    },
    getStrip: () => {
      if (!moved) return last;
      moved = false;
      const next = turnStrip(messages, resolution?.resolvePath ?? null);
      if (!sameAssets(next.shown, last.shown) || !sameAssets(next.rest, last.rest)) last = next;
      return last;
    },
  };
}

function sameItems(
  a: ReadonlyArray<PreviewLightboxItem>,
  b: ReadonlyArray<PreviewLightboxItem>,
): boolean {
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i += 1) {
    const x = a[i] as PreviewLightboxItem;
    const y = b[i] as PreviewLightboxItem;
    if (x.key !== y.key || x.title !== y.title || x.source.kind !== y.source.kind) return false;
    if (x.source.kind === "image-bytes" && y.source.kind === "image-bytes") {
      if (x.source.dataUrl !== y.source.dataUrl) return false;
    }
  }
  return true;
}

/**
 * The annotator's resolver the walk reads text paths through, and its
 * verdict batches. Read through a getter, since the transcript's resolver
 * moves with its cwd while the source lives for the card's life.
 */
export interface TextPathResolution {
  resolvePath: TextPathResolver;
  subscribe?: (listener: (keys: readonly VerdictKey[]) => void) => () => void;
}

/**
 * The transcript's assets as a live item source: it changes as turns commit
 * and as late bytes and path verdicts land. While a lightbox listens, the
 * list is rebuilt only when the transcript, the turn in flight, the bytes
 * store or a verdict moved; with no listener (the read a click makes to find
 * its place) it is rebuilt every time, since nothing told it what moved. The
 * previous array is returned while the items are the same.
 */
export function transcriptPreviewSource(
  store: Pick<CodeSessionStore, "subscribe" | "getSnapshot" | "getAtomBytesStore">,
  resolution: () => TextPathResolution | null = () => null,
): PreviewLightboxItemSource {
  const bytesStore = store.getAtomBytesStore();
  let last: ReadonlyArray<PreviewLightboxItem> = [];
  let lastTranscript: unknown = null;
  let lastActive: unknown = null;
  let moved = true;
  let listening = 0;
  return {
    subscribe: (listener) => {
      listening += 1;
      let released = false;
      const offStore = store.subscribe(listener);
      const offBytes = bytesStore.subscribe(() => {
        moved = true;
        listener();
      });
      const offVerdicts =
        resolution()?.subscribe?.(() => {
          moved = true;
          listener();
        }) ?? (() => {});
      return () => {
        if (released) return;
        released = true;
        listening -= 1;
        offStore();
        offBytes();
        offVerdicts();
      };
    },
    getItems: () => {
      const snapshot = store.getSnapshot();
      if (
        listening > 0 &&
        !moved &&
        snapshot.transcript === lastTranscript &&
        snapshot.activeTurn === lastActive
      ) {
        return last;
      }
      moved = false;
      lastTranscript = snapshot.transcript;
      lastActive = snapshot.activeTurn;
      const next = transcriptPreviewItems(snapshot, bytesStore, resolution()?.resolvePath ?? null);
      if (!sameItems(next, last)) last = next;
      return last;
    },
  };
}

/**
 * Where a transcript asset's lightbox opens: the whole transcript's list, on
 * the item keyed `key`. `null` when the item is not in the list (a Read whose
 * result has not landed, or a surface outside a live transcript), and the
 * caller then opens its own item alone.
 */
export function transcriptPreviewStart(
  source: PreviewLightboxItemSource,
  key: string,
): { items: PreviewLightboxItemSource; startIndex: number } | null {
  const index = source.getItems().findIndex((item) => item.key === key);
  return index < 0 ? null : { items: source, startIndex: index };
}

/**
 * The transcript's asset source, provided once by the transcript host for the
 * card's life ([L02]: a constant value, so no row re-renders on its account).
 * Absent outside a live transcript — a share page, a composer — where a
 * preview shows its own item alone.
 */
export const TranscriptPreviewsContext = React.createContext<PreviewLightboxItemSource | null>(
  null,
);
