/**
 * transcript-previews.ts — every asset a session transcript can preview, in
 * transcript order, as one lightbox item source.
 *
 * A preview opened from the transcript is a walk through the conversation's
 * pictures, not a window on one of them: the lightbox opens on the item that
 * was clicked, and its arrows step to the assets before and after it,
 * wherever in the transcript they sit. Four kinds of row hold assets:
 *
 *  - a user message's **image attachments**, by atom id, with the bytes the
 *    session's atom bytes store holds for them;
 *  - a finished **Read** of a file the deck can display (an image or a PDF),
 *    by its tool use id, which is also the version its thumbnail asks for;
 *  - a finished **Write**, **Edit** or **NotebookEdit** of such a file, the
 *    same way, so the file is shown as it stood after that change;
 *  - a **confirmed path in the assistant's text** to such a file, keyed and
 *    versioned by the message that names it (`pathPreviewKey`), which is the
 *    key the chip beside the path carries.
 *
 * The list is read from the session's snapshot, never from the DOM: the
 * transcript unmounts rows far off screen, and an asset whose row is not
 * mounted is still in the conversation. A Read still streaming or that failed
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
 * Laws: [L02] the open lightbox reads the list through `useSyncExternalStore`
 * on this source; `getItems` returns the same array until an item changes.
 *
 * @module components/tugways/cards/transcript-previews
 */

import React from "react";

import type { CodeSessionStore } from "@/lib/code-session-store";
import type { AtomBytesStore } from "@/lib/atom-bytes-store";
import type { CodeSessionSnapshot, Message } from "@/lib/code-session-store/types";
import { scanPathReferences } from "@/lib/annotator/detect-path-reference";
import type { PathReference } from "@/lib/annotator/detect-path-reference";
import { payloadForReference } from "@/lib/annotator/payloads";
import type { PathVerdict } from "@/lib/annotator/path-resolution";
import type { VerdictKey } from "@/lib/annotator/verdict-keys";

import { attachmentLightboxItem } from "./attachment-preview";
import { basename, previewKindOf, type PreviewKind } from "./file-preview-sheet";
import { pathPreviewKey } from "./open-app-preview";
import type { PreviewLightboxItem, PreviewLightboxItemSource } from "./preview-lightbox";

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
    source:
      kind === "pdf"
        ? { kind: "pdf-path", path }
        : version !== undefined
          ? { kind: "image-path", path, version }
          : { kind: "image-path", path },
  };
}

/**
 * The item a confirmed path in an assistant message opens: the file, keyed
 * and versioned by the message (`scope`), as the chip beside the path is.
 */
export function textPathLightboxItem(path: string, kind: PreviewKind, scope: string): PreviewLightboxItem {
  return {
    key: pathPreviewKey(path, scope),
    title: basename(path),
    source: kind === "pdf" ? { kind: "pdf-path", path } : { kind: "image-path", path, version: scope },
  };
}

/** The tools whose finished call leaves a file worth previewing, and the field naming it. */
const FILE_TOOLS: Readonly<Record<string, string>> = {
  Read: "file_path",
  Write: "file_path",
  Edit: "file_path",
  NotebookEdit: "notebook_path",
};

/** The file a tool's input names under `field`, or `null` when it names none. */
function inputPath(input: unknown, field: string): string | null {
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
    } else if (message.kind === "tool_use") {
      const field = FILE_TOOLS[message.toolName];
      if (field === undefined || message.status !== "done") continue;
      const path = inputPath(message.input, field);
      if (path === null) continue;
      const kind = previewKindOf(path);
      if (kind === null) continue;
      out.push(readLightboxItem(path, kind, message.toolUseId));
    } else if (message.kind === "assistant_text" && resolvePath !== null) {
      for (const [path, kind] of textPaths(message.text, resolvePath)) {
        out.push(textPathLightboxItem(path, kind, message.messageKey));
      }
    }
  }
}

/**
 * Every previewable asset in the snapshot, oldest first: the committed turns,
 * then the turn in flight. A key seen twice keeps its first place (an image
 * sent again with the same atom id is one asset). Text paths are taken in
 * only with a `resolvePath`.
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
