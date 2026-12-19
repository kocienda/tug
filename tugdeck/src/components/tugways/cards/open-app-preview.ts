/**
 * open-app-preview.ts — how a card opens the app-wide preview on the items it
 * already has.
 *
 * A card's surfaces speak in lightbox items (`preview-lightbox.tsx`): the
 * attachment strip and the transcript's walk hand over a live
 * {@link PreviewLightboxItemSource} whose pasted images carry their bytes as
 * `data:` URLs. The preview is drawn in another page, so this is the adapter
 * between the two (`lib/preview-request.ts`):
 *
 * - **Items cross as data, bytes on demand.** Each item becomes a
 *   {@link PreviewItem} by its key; a pasted image crosses as its key, which
 *   is its atom id, and its bytes are read from the source only when the
 *   preview shows it ({@link previewItemOf}).
 * - **The list stays live.** The source is followed while the preview is
 *   open, so a Read that finishes or bytes that land reach it ([L02]).
 * - **The zoom runs from the clicked thumbnail and back to the one on show.**
 *   Every thumbnail that opens a preview names its item with
 *   `data-preview-key`, and a close asks for the thumbnail of the item now on
 *   show by that key, in the clicked thumbnail's card, and only while it is
 *   on screen ({@link previewThumbnailOf}).
 * - **Delete is the card's.** A `remove` answer calls the caller's `onRemove`
 *   with the item it names, from where the caller lives ([L11]).
 * - **A path names its own item.** A click on an image or PDF path in prose
 *   opens the preview from the chip beside the path, which names its item by
 *   {@link pathPreviewKey}. Inside a surface that registered a walk (the
 *   transcript, {@link registerPreviewWalk}) holding that item, it opens the
 *   walk there; anywhere else, the file alone ({@link openPathPreview}).
 *
 * @module components/tugways/cards/open-app-preview
 */

import { page } from "@/bus/page";
import { registerPathPreviewOpener, type PathPreviewAsk } from "@/lib/path-preview-open";
import { requestPreview, type PreviewItem } from "@/lib/preview-request";

import type { PreviewLightboxItem, PreviewLightboxItemSource } from "./preview-lightbox";
import { pathSource } from "./preview-path-source";

/** The attribute a thumbnail names its preview item with. */
export const PREVIEW_KEY_ATTR = "data-preview-key";

/** An item as the preview carries it across pages: a pasted image by its key, never its bytes. */
export function previewItemOf(item: PreviewLightboxItem): PreviewItem {
  const base = { key: item.key, title: item.title, ...(item.alt !== undefined ? { alt: item.alt } : {}) };
  const source = item.source;
  switch (source.kind) {
    case "image-bytes":
      return { ...base, source: { kind: "image-bytes", atomId: item.key, ...(source.path !== undefined ? { path: source.path } : {}) } };
    case "image-path":
      return { ...base, source: { kind: "image-path", path: source.path, ...(source.version !== undefined ? { version: source.version } : {}) } };
    case "pdf-path":
      return { ...base, source: { kind: "pdf-path", path: source.path } };
    case "video-path":
      return { ...base, source: { kind: "video-path", path: source.path, ...(source.version !== undefined ? { version: source.version } : {}) } };
  }
}

/** Whether `el` shows some of itself inside the window. */
function onScreen(el: Element): boolean {
  const box = el.getBoundingClientRect();
  if (box.width <= 0 || box.height <= 0) return false;
  return box.bottom > 0 && box.right > 0 && box.top < window.innerHeight && box.left < window.innerWidth;
}

/**
 * The thumbnail that names item `key` in `scope`, while it is on screen; else
 * `null`, and the preview's close fades rather than running back.
 */
export function previewThumbnailOf(key: string, scope: ParentNode): Element | null {
  for (const el of scope.querySelectorAll(`[${PREVIEW_KEY_ATTR}]`)) {
    if (el.getAttribute(PREVIEW_KEY_ATTR) === key && onScreen(el)) return el;
  }
  return null;
}

/** What a card opens the preview on. */
export interface OpenAppPreviewOptions {
  /** The card the preview is asked from; this page's card when absent. */
  readonly cardId: string | null;
  /** The items: a fixed list, or a source that changes while the preview is open. */
  readonly items: ReadonlyArray<PreviewLightboxItem> | PreviewLightboxItemSource;
  /** The item it opens on. @default 0 */
  readonly startIndex?: number;
  /** The thumbnail that was clicked: where the zoom runs from, and the card its siblings are looked for in. */
  readonly from?: Element | null;
  /** Remove an item: the preview offers Delete, and calls this with the item named. */
  readonly onRemove?: (item: PreviewLightboxItem) => void;
}

function asItemSource(items: OpenAppPreviewOptions["items"]): PreviewLightboxItemSource {
  if ("getItems" in items) return items as PreviewLightboxItemSource;
  const fixed = items as ReadonlyArray<PreviewLightboxItem>;
  return { subscribe: () => () => {}, getItems: () => fixed };
}

/** Open the app-wide preview on a card's items. Returns the ask's token. */
export function openAppPreview(options: OpenAppPreviewOptions): string {
  const source = asItemSource(options.items);
  const from = options.from ?? null;
  // Siblings are looked for in the clicked thumbnail's card, as the close asks.
  const scope = (): ParentNode => from?.closest(".tug-pane") ?? document;
  // The source's items and their crossing form, rebuilt only when the source
  // hands over a new array, so the followed list is the same until it moves.
  let held: ReadonlyArray<PreviewLightboxItem> | null = null;
  let crossing: readonly PreviewItem[] = [];
  const items = (): readonly PreviewItem[] => {
    const next = source.getItems();
    if (next !== held) {
      held = next;
      crossing = next.map(previewItemOf);
    }
    return crossing;
  };
  const onRemove = options.onRemove;
  return requestPreview({
    cardId: options.cardId ?? page.cardId ?? "",
    items: items(),
    startIndex: options.startIndex ?? 0,
    from,
    canRemove: onRemove !== undefined,
    onOutcome: (outcome) => {
      if (outcome.kind !== "remove" || onRemove === undefined) return;
      const item = held?.[outcome.index];
      if (item !== undefined) onRemove(item);
    },
    locate: (index) => {
      const item = items()[index];
      return item === undefined ? null : previewThumbnailOf(item.key, scope());
    },
    bytes: (atomId) => {
      const item = source.getItems().find((it) => it.key === atomId);
      return item?.source.kind === "image-bytes" ? item.source.dataUrl : null;
    },
    follow: { subscribe: source.subscribe, getItems: items },
  });
}

/**
 * The preview key a path's chip and its item share: the path, marked as one,
 * within `scope` when there is one (the transcript message that names it, so
 * the same file named in two messages is two items, as two Reads are).
 */
export function pathPreviewKey(path: string, scope?: string): string {
  return scope === undefined || scope.length === 0 ? `path:${path}` : `${scope}:path:${path}`;
}

/** The walks a path click can open into, each over the DOM root it covers. */
const walks = new Map<Element, PreviewLightboxItemSource>();

/**
 * Offer `source` as the walk a path clicked under `root` opens into, as the
 * transcript does with its assets. Returns the release, for the unmount.
 */
export function registerPreviewWalk(root: Element, source: PreviewLightboxItemSource): () => void {
  walks.set(root, source);
  return () => {
    if (walks.get(root) === source) walks.delete(root);
  };
}

/** The walk under `element` that holds `key`, with where in it `key` sits. */
function walkHolding(
  element: Element,
  key: string,
): { items: PreviewLightboxItemSource; startIndex: number } | null {
  for (const [root, source] of walks) {
    if (!root.contains(element)) continue;
    const index = source.getItems().findIndex((item) => item.key === key);
    if (index >= 0) return { items: source, startIndex: index };
  }
  return null;
}

/**
 * What {@link openPathPreview} opens: the file, the clicked path's mark (the
 * zoom runs from the chip inside it, or from the mark), and the card the
 * click came from (the page's own card when absent).
 */
export type OpenPathPreviewOptions = PathPreviewAsk;

/**
 * Open the app-wide preview on the file a path names. The zoom runs from the
 * path's chip when it carries one, else from the path's own words. Inside a
 * registered walk that holds the chip's item it opens the walk on it, so the
 * arrows step through the rest; otherwise it shows the file alone.
 */
export function openPathPreview(options: OpenPathPreviewOptions): string {
  const { path, kind, element } = options;
  const chip = element?.querySelector(`[${PREVIEW_KEY_ATTR}]`) ?? null;
  const key = chip?.getAttribute(PREVIEW_KEY_ATTR) ?? pathPreviewKey(path);
  const from = element !== undefined ? { from: chip ?? element } : {};
  const cardId = options.cardId ?? null;
  const walk = element !== undefined ? walkHolding(element, key) : null;
  if (walk !== null) return openAppPreview({ cardId, ...walk, ...from });
  const item: PreviewLightboxItem = {
    key,
    title: path.slice(path.lastIndexOf("/") + 1),
    source: pathSource(kind, path),
  };
  return openAppPreview({ cardId, items: [item], ...from });
}

// The annotator's path click reaches the preview through `lib/`'s seam.
registerPathPreviewOpener((ask) => {
  openPathPreview(ask);
});
