/**
 * preview-lightbox.tsx — the body of the one preview every file preview opens.
 *
 * A preview is a list of **items**, each a title and a source, shown large in
 * the app-wide preview over the whole window (`chrome/preview-overlay.tsx`),
 * which a card asks for through `open-app-preview.ts`. The lightbox knows nothing about where an
 * item came from: the attachment strip adapts its atoms and bytes store into
 * items, and any other surface that previews a file hands over the items it
 * has. One surface means one look and one set of gestures wherever a file is
 * previewed.
 *
 * A source is one of:
 *  - `image-bytes` — an image whose pixels are a data URL held in JS (a drafted
 *    or sent attachment, or its baked thumbnail); `null` while there are none,
 *    which paints the empty state.
 *  - `image-path` — an image on disk, painted by `/api/fs/blob` and never held
 *    in JS.
 *  - `pdf-path` — a PDF on disk, shown by the PDF card's own surface
 *    (`PdfView`), so paging, zoom and the text layer come with it. The image
 *    area takes the first page's proportions, so the panel keeps them.
 *  - `video-path` — a video on disk, played by `VideoPlayer` from
 *    `/api/fs/blob`: paused on its first frame under a play HUD, with the
 *    standard media controls, never playing on its own. The image area takes
 *    the video's proportions once its metadata loads.
 *
 * The chrome is fixed ({@link lightboxVerbs}); the top bar is the title alone:
 *  - **Delete**, in the footer's left cell, when the caller can remove items.
 *  - **The pager**, in the centre, for more than one item: a roving
 *    item-container whose dots page the item with ←/→ while it has focus.
 *    A PDF's own arrows are its own once the reader clicks into it, and a
 *    lone PDF, with no pager, has them from the start.
 *    A video's Space and arrows are its own once the reader clicks into it,
 *    as a PDF's are; a lone video has them from the start too.
 *  - **Open in Tug**, the first icon button in the footer's right cell, for
 *    every item, enabled when a file is behind it. It hands the path to
 *    `OPEN_FILE`, so the file becomes a card of its own.
 *  - **Open in Default App**, next, which hands the file to macOS the way
 *    `open` does. The host is asked about the file as the item shows
 *    (`lib/os-default-app.ts`): the tooltip names the app ("Open in
 *    Preview"), and a file that is gone disables the button.
 *  - **Show in Finder**, next, which opens the file's folder with the file
 *    selected.
 *  - **Copy**, an icon button just before Done, for every item, enabled when
 *    there is an image or a PDF to copy (never a video: the host's copy path
 *    takes an `NSImage`, which a movie is not). Its glyph turns to a check on
 *    a confirmed write.
 *  - **Done**, last, is the default: seeded and wearing the persistent default
 *    ring, so Return dismisses.
 *
 * The image area reports the item's proportions (`onAspect`), and the panel
 * that holds the body sizes itself to them.
 *
 * Laws:
 *  - [L02] a caller whose items change while the lightbox is open (the
 *    attachment strip, whose bytes and thumbnails land late) hands a
 *    subscribable {@link PreviewLightboxItemSource}, read through
 *    `useSyncExternalStore`.
 *  - [L03] the pager's item range is registered in a layout effect, before
 *    the key events that depend on it.
 *  - [L06] the image area's aspect is written to the DOM on load, never held
 *    in state.
 *  - [L11] Delete is the caller's control (it dispatches through the chain
 *    from where the caller lives); Open dispatches `OPEN_FILE`.
 *  - [L19] file pair, module docstring, exported props interfaces,
 *    `data-slot="preview-lightbox"` on the root.
 *  - [L20] composes `TugPushButton`, `BlockCopyButton`, `PdfView` and `VideoPlayer`;
 *    owns the `--tugx-preview-lightbox-*` slot family.
 *
 * @module components/tugways/cards/preview-lightbox
 */

import "./preview-lightbox.css";

import * as React from "react";
import { TugPressable } from "@/components/tugways/tug-pressable";
import { AppWindow, FolderOpenDot, SquareArrowOutUpRight } from "lucide-react";

import { useSyncExternalStore } from "@/lib/gesture-scope";
import { blobUrl, retryImageLoadOnce } from "@/lib/file-kinds";
import { mediaFailureText, probeMediaFailure, type MediaFailure } from "@/lib/media-failure";
import { TugStateLine } from "@/components/tugways/tug-state-line";
import { dispatchCommand } from "@/command-dispatch";
import { TUG_ACTIONS } from "@/lib/action-vocabulary";
import { writeImageToNativeClipboard } from "@/lib/tug-native-clipboard";
import { toBase64 } from "@/lib/attachment-upload";
import { openPathInDefaultApp, revealPathInFinder } from "@/lib/os-open";
import {
  defaultAppFor,
  openInDefaultAppLabel,
  requestDefaultApp,
  subscribeToDefaultApps,
} from "@/lib/os-default-app";
import { TugTooltip } from "@/components/tugways/tug-tooltip";
import { TugPushButton } from "@/components/tugways/tug-push-button";
import { BlockCopyButton } from "@/components/tugways/body-kinds/affordances/block-copy-button";
import { useSeedKeyView } from "@/components/tugways/use-focusable";
import { useItemGroupKeyboard } from "@/components/tugways/use-item-group-keyboard";
import { useSpatialOrder } from "@/components/tugways/use-spatial-order";
import type { SpatialOrder } from "@/components/tugways/spatial-order";
import { useOptionalResponder } from "@/components/tugways/use-responder";
import { ResponderChainContext } from "@/components/tugways/responder-chain";
import { PdfView } from "./pdf-view";
import { VideoPlayer } from "./video-player";

// ---------------------------------------------------------------------------
// Items
// ---------------------------------------------------------------------------

/** Where an item's pixels come from. */
export type PreviewLightboxSource =
  | {
      readonly kind: "image-bytes";
      /** A `data:` URL, or `null` while no pixels exist (the empty state). */
      readonly dataUrl: string | null;
      /** The file behind the bytes, when there is one (what Open opens). */
      readonly path?: string;
    }
  | {
      readonly kind: "image-path";
      readonly path: string;
      /** Carried on the URL, so this look at the file is its own (`blobUrl`). */
      readonly version?: string;
    }
  | { readonly kind: "pdf-path"; readonly path: string }
  | {
      readonly kind: "video-path";
      readonly path: string;
      /** Carried on the URL, as an image's is. */
      readonly version?: string;
    };

/** One thing the lightbox shows. */
export interface PreviewLightboxItem {
  /** Stable identity across a list's rebuilds (the pager dot's key). */
  readonly key: string;
  /** Shown in the top bar and on the item's pager dot. */
  readonly title: string;
  /** The image's alternative text. Defaults to the title. */
  readonly alt?: string;
  readonly source: PreviewLightboxSource;
}

/**
 * Items that change while the lightbox is open. `getItems` must return the
 * same array until the items change, as `useSyncExternalStore` requires.
 */
export interface PreviewLightboxItemSource {
  readonly subscribe: (listener: () => void) => () => void;
  readonly getItems: () => ReadonlyArray<PreviewLightboxItem>;
}

/** The path an item opens, or `null` for one with no file behind it. */
export function itemPath(item: PreviewLightboxItem): string | null {
  const path = item.source.path;
  return path !== undefined && path.length > 0 ? path : null;
}

/** The URL an item's pixels paint from, or `null` when there are none yet. */
export function itemImageUrl(item: PreviewLightboxItem): string | null {
  switch (item.source.kind) {
    case "image-bytes":
      return item.source.dataUrl;
    case "image-path":
      return blobUrl(item.source.path, item.source.version);
    case "pdf-path":
    case "video-path":
      return null;
  }
}

/** Which verbs the lightbox offers over the item on show. */
export interface PreviewLightboxVerbs {
  readonly copy: boolean;
  readonly delete: boolean;
  readonly pager: boolean;
  readonly open: boolean;
  readonly openInApp: boolean;
  readonly reveal: boolean;
}

/**
 * What each verb can do over the item on show. Open in Tug, Open in Default
 * App, Show in Finder and Copy are always drawn for an item, and these say
 * whether each is live: the three that go to the file when a file is behind
 * it, Copy when there are pixels or a PDF. (The host's answer that the file
 * is gone disables Open in Default App on top of this.) Delete appears when
 * the caller can remove, the pager for more than one item. Done is always
 * there. A video has no Copy: the host's clipboard takes images and PDFs.
 */
export function lightboxVerbs(
  item: PreviewLightboxItem | undefined,
  count: number,
  canRemove: boolean,
): PreviewLightboxVerbs {
  const hasFile = item !== undefined && itemPath(item) !== null;
  return {
    copy: item !== undefined && (itemImageUrl(item) !== null || item.source.kind === "pdf-path"),
    delete: canRemove && item !== undefined,
    pager: count > 1,
    open: hasFile,
    openInApp: hasFile,
    reveal: hasFile,
  };
}

// ---------------------------------------------------------------------------
// Copy
// ---------------------------------------------------------------------------

/**
 * Decode `url` to a PNG `Blob` for the clipboard. A PNG source passes
 * through; anything else re-encodes through an offscreen canvas. Returned as
 * a promise so the caller can hand it straight to a `ClipboardItem` — WebKit
 * honors a promise-valued item, keeping the decode inside the user gesture.
 */
async function buildPngBlob(url: string): Promise<Blob> {
  const sourceBlob = await (await fetch(url)).blob();
  if (sourceBlob.type === "image/png") return sourceBlob;
  const objectUrl = URL.createObjectURL(sourceBlob);
  try {
    const png = await new Promise<Blob | null>((resolve) => {
      const img = new Image();
      img.onload = () => {
        const canvas = document.createElement("canvas");
        canvas.width = img.naturalWidth;
        canvas.height = img.naturalHeight;
        const ctx = canvas.getContext("2d");
        if (ctx === null) {
          resolve(null);
          return;
        }
        ctx.drawImage(img, 0, 0);
        canvas.toBlob((out) => resolve(out), "image/png");
      };
      img.onerror = () => resolve(null);
      img.src = objectUrl;
    });
    if (png === null) throw new Error("png re-encode failed");
    return png;
  } finally {
    URL.revokeObjectURL(objectUrl);
  }
}

/**
 * Write the image at `url` to the clipboard. Resolves `true` on a confirmed
 * write (so {@link BlockCopyButton} flashes "Copied"), `false` when no
 * clipboard path takes it — the honest-feedback contract ([L23]).
 */
async function copyImageToClipboard(url: string): Promise<boolean> {
  // Prefer the native NSPasteboard bridge inside Tug.app; the WKWebView's JS
  // clipboard image write does not work there. Only a `data:` URL carries its
  // bytes inline; a blob-route URL is fetched and handed over as base64.
  if (url.startsWith("data:")) {
    const comma = url.indexOf(",");
    const base64 = comma >= 0 ? url.slice(comma + 1) : "";
    if (writeImageToNativeClipboard(base64)) return true;
  } else if (url.length > 0) {
    try {
      const blob = await (await fetch(url)).blob();
      const buffer = new Uint8Array(await blob.arrayBuffer());
      if (writeImageToNativeClipboard(toBase64(buffer))) return true;
    } catch {
      // Fall through to the web clipboard path.
    }
  }
  const clip = navigator.clipboard;
  if (
    clip === undefined ||
    clip === null ||
    typeof ClipboardItem === "undefined" ||
    typeof clip.write !== "function"
  ) {
    return false;
  }
  try {
    await clip.write([new ClipboardItem({ "image/png": buildPngBlob(url) })]);
    return true;
  } catch {
    return false;
  }
}

/**
 * Write a PDF to the clipboard. The host reads the bytes as an `NSImage`,
 * which takes a PDF as readily as a bitmap and writes it as one, so the same
 * bridge serves both. Outside Tug.app there is no clipboard path for it.
 */
async function copyPdfToClipboard(path: string): Promise<boolean> {
  try {
    const blob = await (await fetch(blobUrl(path))).blob();
    return writeImageToNativeClipboard(toBase64(new Uint8Array(await blob.arrayBuffer())));
  } catch {
    return false;
  }
}

/** Copy the item on show: its pixels, or its PDF. */
function copyItemToClipboard(item: PreviewLightboxItem | undefined): Promise<boolean> {
  if (item === undefined) return Promise.resolve(false);
  if (item.source.kind === "pdf-path") return copyPdfToClipboard(item.source.path);
  const url = itemImageUrl(item);
  return url === null ? Promise.resolve(false) : copyImageToClipboard(url);
}

// ---------------------------------------------------------------------------
// The body
// ---------------------------------------------------------------------------

/** A responder that exists for identity alone handles nothing. Hoisted so
 *  the registration is not a fresh object on every render. */
const EMPTY_LIGHTBOX_ACTIONS = {};

// Focus-group order of the keyboard stops, in Tab order: the pager in the top
// bar, then the footer left to right. The pager and Delete are conditional,
// and a disabled icon button takes no stop; an absent stop's slot is simply
// missing from the ring.
const PAGER_ORDER = 0;
const DELETE_ORDER = 1;
const OPEN_ORDER = 2;
const OPEN_IN_APP_ORDER = 3;
const REVEAL_ORDER = 4;
const COPY_ORDER = 5;
const DONE_ORDER = 6;

/** The most pager dots shown at once; a longer list shows a window of them. */
export const PAGER_WINDOW = 5;

/**
 * The dots the pager shows for item `index` of `count`: at most
 * {@link PAGER_WINDOW}, centred on the current item where the list allows,
 * held against either end where it does not. `first` and `last` are
 * inclusive item indices.
 */
export function pagerWindow(index: number, count: number): { first: number; last: number } {
  const first = Math.max(
    0,
    Math.min(index - Math.floor(PAGER_WINDOW / 2), count - PAGER_WINDOW),
  );
  return { first, last: Math.min(count, first + PAGER_WINDOW) - 1 };
}

/** The item the lightbox shows: where it stood when it was chosen, and its key. */
export interface LightboxShown {
  readonly index: number;
  readonly key: string | null;
}

/**
 * Where the item on show stands in `items` now. A live list can grow ahead
 * of it while the lightbox is open (a transcript path confirmed in an
 * earlier message joins the walk behind the item being looked at), so the
 * item is followed by its key; only an item that has left the list falls
 * back to its old place, clamped.
 */
export function lightboxShownIndex(items: ReadonlyArray<PreviewLightboxItem>, shown: LightboxShown): number {
  if (shown.key !== null) {
    const at = items.findIndex((item) => item.key === shown.key);
    if (at >= 0) return at;
  }
  return Math.min(Math.max(shown.index, 0), Math.max(items.length - 1, 0));
}

export interface PreviewLightboxProps {
  /** The items, read through `useSyncExternalStore` ([L02]). */
  source: PreviewLightboxItemSource;
  /** The item it opens on. Clamped. */
  startIndex: number;
  /** The hosting card: Open's origin. */
  cardId: string | null;
  /** Dismiss — answers the preview as closed. */
  onClose: () => void;
  /** Remove the item on show and close; Delete appears only when set. */
  onRemove?: (item: PreviewLightboxItem) => void;
  /** Hears the item on show, at mount and at each page: the app-wide preview closes on it. */
  onIndexChange?: (index: number) => void;
  /** Open `path` as a card of its own, in place of `OPEN_FILE` from this page: the overlay asks the shell. */
  onOpen?: (path: string) => void;
  /** Hears the item's proportions as they are learned: an image's natural size, a PDF's first page, or a video's frame. */
  onAspect?: (width: number, height: number, kind: "image" | "pdf" | "video") => void;
  /**
   * Space on the pager. The pager pages as its cursor moves, so its own Space
   * has nothing left to commit; the app-wide preview closes on it, as Quick
   * Look does. Absent, Space pages to the item under the cursor.
   */
  onPagerSpace?: () => void;
}

/** The lightbox's content: the item, large, under its title and over its verbs. */
export function PreviewLightbox({
  source,
  startIndex,
  cardId,
  onClose,
  onRemove,
  onIndexChange,
  onOpen,
  onAspect,
  onPagerSpace,
}: PreviewLightboxProps): React.ReactElement {
  const items = useSyncExternalStore(
    source.subscribe,
    source.getItems,
    source.getItems,
  );
  const count = items.length;
  const clamp = React.useCallback(
    (i: number): number => Math.min(Math.max(i, 0), Math.max(count - 1, 0)),
    [count],
  );
  // The item on show is held by its key as well as its place, so a list that
  // grows ahead of it while the lightbox is open does not change the picture.
  const [shown, setShown] = React.useState<LightboxShown>(() => {
    const at = clamp(startIndex);
    return { index: at, key: items[at]?.key ?? null };
  });
  const index = lightboxShownIndex(items, shown);
  const setIndex = React.useCallback(
    (i: number): void => setShown({ index: i, key: items[i]?.key ?? null }),
    [items],
  );
  const item = items[index];
  const title = item?.title ?? "";
  const imageUrl = item !== undefined ? itemImageUrl(item) : null;
  // Why the image in the well failed for good, once the blob route has said.
  // Keyed by the URL it is about, so a step to another item shows nothing
  // stale and needs no reset.
  const [imageFailure, setImageFailure] = React.useState<{
    url: string;
    failure: MediaFailure;
  } | null>(null);
  const pdfPath = item?.source.kind === "pdf-path" ? item.source.path : null;
  const video = item?.source.kind === "video-path" ? item.source : null;
  const verbs = lightboxVerbs(item, count, onRemove !== undefined);
  React.useEffect(() => {
    onIndexChange?.(index);
  }, [index, onIndexChange]);

  // Open in Default App asks the host about the file each time an item with
  // one shows: whether it is still there, and the app that would open it
  // ([L02]). Until the answer, the button is live and generic; a press then
  // opens what is there and never creates a file.
  const filePath = item !== undefined ? itemPath(item) : null;
  React.useEffect(() => {
    if (filePath !== null) requestDefaultApp(filePath);
  }, [filePath]);
  const appAnswer = useSyncExternalStore(
    subscribeToDefaultApps,
    () => (filePath !== null ? defaultAppFor(filePath) : undefined),
    () => (filePath !== null ? defaultAppFor(filePath) : undefined),
  );
  const openInAppLive = verbs.openInApp && appAnswer?.exists !== false;
  const openInAppLabel = openInDefaultAppLabel(appAnswer);

  // The node exists for identity — the sheet's trapped focus rests inside
  // this root — and handles nothing. ⌘C is `routing: "native"`, so claiming
  // COPY here would only make Edit ▸ Copy read as available over an image it
  // cannot serve; copying the image is the Copy button.
  const responderId = React.useId();
  const chainManager = React.useContext(ResponderChainContext);
  const { ResponderScope, responderRef } = useOptionalResponder({
    id: responderId,
    actions: EMPTY_LIGHTBOX_ACTIONS,
  });
  const makeLightboxFirst = React.useCallback((): void => {
    if (
      chainManager !== null &&
      chainManager.getFirstResponder() !== responderId
    ) {
      chainManager.makeFirstResponder(responderId);
    }
  }, [chainManager, responderId]);

  // Who owns ←/→ (and a video's Space) is who is on the first-responder
  // walk. A PDF's navigation keys and a video's playback keys are registered
  // bindings on the surface's own responder, and bindings resolve ahead of
  // the engine's arrow plane, so while the surface is first responder its
  // keys are its own; while the lightbox root is, the arrows fall to the key
  // view — the pager when it holds it. So a pointer into the surface hands
  // it the walk, a pointer anywhere else in the lightbox takes it back, and a
  // lone PDF or video (no pager to own them) is handed the walk as soon as it
  // is showing.
  const surfaceAreaRef = React.useRef<HTMLDivElement | null>(null);
  const makeSurfaceFirst = React.useCallback((): void => {
    const surface = surfaceAreaRef.current?.querySelector<HTMLElement>(
      "[data-responder-id]",
    );
    const id = surface?.getAttribute("data-responder-id") ?? null;
    if (chainManager !== null && id !== null && chainManager.getFirstResponder() !== id) {
      chainManager.makeFirstResponder(id);
    }
  }, [chainManager]);
  const inSurface = (target: EventTarget | null): boolean =>
    target instanceof Node && surfaceAreaRef.current?.contains(target) === true;
  const handleRootFocus = React.useCallback(
    (event: React.FocusEvent<HTMLDivElement>): void => {
      if (inSurface(event.target)) return;
      makeLightboxFirst();
    },
    [makeLightboxFirst],
  );
  const handleRootPointerDown = React.useCallback(
    (event: React.PointerEvent<HTMLDivElement>): void => {
      if (inSurface(event.target)) makeSurfaceFirst();
      else makeLightboxFirst();
    },
    [makeSurfaceFirst, makeLightboxFirst],
  );

  // Focus language ([tuglaws/focus-language.md]). The sheet wraps this body
  // in a `FocusModeScope` trap, so these calls bind to the trapped mode.
  //
  //  - Every keyboard stop is authored into ONE focus group and placed in ONE
  //    closed spatial ring on both axes, so Tab walks them in order and no
  //    arrow direction is left undeclared.
  //  - The pager is a roving item-container ([P01]): its dots are interior
  //    cursor members, and in `live` commit each move pages the item. So ←/→
  //    page while the cursor is inside the pager, and only then.
  //  - Done is the persistent default ring, so Return always dismisses. The
  //    opening key view is the pager for several items — so arrows page the
  //    instant the lightbox opens — and Done for one.
  const focusGroup = React.useId();
  useSeedKeyView(`${focusGroup}:${verbs.pager ? PAGER_ORDER : DONE_ORDER}`);
  const spatialOrder = React.useMemo<SpatialOrder>(() => {
    const pagerNode = `${focusGroup}:${PAGER_ORDER}`;
    const nodes: string[] = [];
    if (verbs.pager) nodes.push(pagerNode);
    if (verbs.delete) nodes.push(`${focusGroup}:${DELETE_ORDER}`);
    if (verbs.open) nodes.push(`${focusGroup}:${OPEN_ORDER}`);
    if (openInAppLive) nodes.push(`${focusGroup}:${OPEN_IN_APP_ORDER}`);
    if (verbs.reveal) nodes.push(`${focusGroup}:${REVEAL_ORDER}`);
    if (verbs.copy) nodes.push(`${focusGroup}:${COPY_ORDER}`);
    nodes.push(`${focusGroup}:${DONE_ORDER}`);
    return {
      rings: [
        { axis: "horizontal", nodes, closed: true },
        { axis: "vertical", nodes, closed: true },
      ],
      // The pager is a delegating selection group: an in-bounds arrow roves
      // the dots, and only an off-the-end arrow falls through to the ring.
      groups: verbs.pager ? [{ node: pagerNode, length: count }] : [],
    };
  }, [focusGroup, verbs.copy, verbs.delete, verbs.pager, verbs.open, openInAppLive, verbs.reveal, count]);
  useSpatialOrder(spatialOrder);

  const pagerId = React.useId();
  const dotRefs = React.useRef<(HTMLButtonElement | null)[]>([]);
  const pageTo = React.useCallback(
    (i: number): void => setIndex(clamp(i)),
    [clamp, setIndex],
  );
  const pager = useItemGroupKeyboard({
    id: pagerId,
    group: focusGroup,
    order: PAGER_ORDER,
    register: verbs.pager,
    commit: "live",
    collectItems: () => dotRefs.current.slice(0, count),
    initialIndex: () => index,
    onSelect: (_el, i) => (onPagerSpace !== undefined ? onPagerSpace() : pageTo(i)),
    onMove: (_el, i) => pageTo(i),
  });
  // The cursor's item range must be registered before key events fire
  // ([L03]). `syncItems` is stable, so this re-runs only on a count change.
  const pagerSyncItems = pager.syncItems;
  React.useLayoutEffect(() => {
    pagerSyncItems();
  }, [count, pagerSyncItems]);
  // An item that moved because the list grew ahead of it takes the pager's
  // cursor with it, so the next arrow steps from the item on show.
  const pagerSetCursor = pager.setCursor;
  const pagerCursorIndex = pager.cursorIndex;
  React.useLayoutEffect(() => {
    if (verbs.pager && pagerCursorIndex() !== index) pagerSetCursor(index);
  }, [index, verbs.pager, pagerCursorIndex, pagerSetCursor]);

  // A transcript can hold dozens of assets, so the pager shows a window of at
  // most PAGER_WINDOW dots around the current one. Every dot stays mounted —
  // the roving group counts them all — and the ones outside the window are
  // hidden. Once the list is longer than the window, a count either side says
  // how many items lie before and after it: the window slides with the
  // current dot, so without the counts a step would look like no change.
  const { first: windowStart, last: windowEnd } = pagerWindow(index, count);
  const windowed = count > PAGER_WINDOW;

  // The image area holds the item's proportions: its `aspect-ratio`,
  // set from the image's natural size on load or a PDF's first page once its
  // document resolves, drives the panel's content height. Written to the DOM
  // directly ([L06]).
  const imageAreaRef = React.useRef<HTMLDivElement>(null);
  const setAspect = React.useCallback((width: number, height: number): void => {
    const area = imageAreaRef.current;
    if (area === null || width <= 0 || height <= 0) return;
    area.style.setProperty("--preview-aspect", String(width / height));
  }, []);
  const handleImageLoad = React.useCallback(
    (event: React.SyntheticEvent<HTMLImageElement>): void => {
      const img = event.currentTarget;
      setAspect(img.naturalWidth, img.naturalHeight);
      onAspect?.(img.naturalWidth, img.naturalHeight, "image");
    },
    [setAspect, onAspect],
  );
  const lonePdf = pdfPath !== null && !verbs.pager;
  const handlePdfInfo = React.useCallback(
    (info: { firstPage?: { width: number; height: number } }): void => {
      if (info.firstPage !== undefined) {
        setAspect(info.firstPage.width, info.firstPage.height);
        onAspect?.(info.firstPage.width, info.firstPage.height, "pdf");
      }
      if (lonePdf) makeSurfaceFirst();
    },
    [setAspect, onAspect, lonePdf, makeSurfaceFirst],
  );
  const loneVideo = video !== null && !verbs.pager;
  const handleVideoAspect = React.useCallback(
    (width: number, height: number): void => {
      setAspect(width, height);
      onAspect?.(width, height, "video");
    },
    [setAspect, onAspect],
  );
  // A lone video holds Space and the arrows from the start, as a lone PDF
  // does. Its responder registers in a layout effect ([L03]), so it is on the
  // chain by the time this runs.
  React.useLayoutEffect(() => {
    if (loneVideo) makeSurfaceFirst();
  }, [loneVideo, video?.path, makeSurfaceFirst]);

  const open = React.useCallback((): void => {
    const path = item !== undefined ? itemPath(item) : null;
    if (path === null) return;
    onClose();
    if (onOpen !== undefined) {
      onOpen(path);
      return;
    }
    dispatchCommand(TUG_ACTIONS.OPEN_FILE, {
      path,
      ...(cardId !== null ? { originCardId: cardId } : {}),
    });
  }, [item, onClose, onOpen, cardId]);

  return (
    <ResponderScope>
      <div
        ref={responderRef}
        data-slot="preview-lightbox"
        className="preview-lightbox"
        // The whole lightbox refuses first-responder promotion: a pointer-down
        // inside must NOT coarsen the key view onto the sheet box and strip
        // Done of its seeded default ring.
        data-tug-focus="refuse"
        onFocus={handleRootFocus}
        onPointerDownCapture={handleRootPointerDown}
      >
        {/* Top bar — the title, and the pager at its end for more than one
            item. The panel has no header of its own, so this bar is it. The
            pager lives here rather than in the footer so the footer's buttons
            never share a row with it. */}
        <div data-slot="preview-lightbox__bar" className="preview-lightbox__bar">
          <span className="preview-lightbox__title">{title}</span>
          {verbs.pager ? (
            <div
              ref={pager.attachRoot}
              onKeyDown={pager.onKeyDown}
              data-slot="preview-lightbox__pager"
              className="preview-lightbox__pager"
              role="tablist"
              aria-label="Item"
            >
              {windowed ? (
                <span
                  className="preview-lightbox__count"
                  data-side="before"
                  data-slot="preview-lightbox__count-before"
                  aria-hidden="true"
                >
                  {windowStart > 0 ? windowStart : ""}
                </span>
              ) : null}
              {items.map((it, i) => (
                <TugPressable
                  key={it.key.length > 0 ? `id-${it.key}` : `pos-${i}`}
                  ref={(el) => {
                    dotRefs.current[i] = el;
                  }}
                  className="preview-lightbox__dot"
                  data-active={i === index ? "" : undefined}
                  data-off={i < windowStart || i > windowEnd ? "" : undefined}
                  role="tab"
                  aria-selected={i === index ? "true" : "false"}
                  aria-label={it.title}
                  onClick={() => {
                    pager.setCursor(i);
                    setIndex(clamp(i));
                  }}
                />
              ))}
              {windowed ? (
                <span
                  className="preview-lightbox__count"
                  data-side="after"
                  data-slot="preview-lightbox__count-after"
                  aria-hidden="true"
                >
                  {windowEnd < count - 1 ? count - 1 - windowEnd : ""}
                </span>
              ) : null}
            </div>
          ) : null}
        </div>
        <div
          ref={imageAreaRef}
          data-slot="preview-lightbox__image-area"
          data-tug-aspect-region=""
          className="preview-lightbox__image-area"
          data-kind={pdfPath !== null ? "pdf" : video !== null ? "video" : "image"}
        >
          {pdfPath !== null ? (
            <div
              ref={surfaceAreaRef}
              key={pdfPath}
              data-slot="preview-lightbox__pdf"
              className="preview-lightbox__pdf"
            >
              <PdfView path={pdfPath} cardId={cardId ?? ""} onDocumentInfo={handlePdfInfo} />
            </div>
          ) : video !== null ? (
            <div
              ref={surfaceAreaRef}
              key={`${video.path}\u0000${video.version ?? ""}`}
              data-slot="preview-lightbox__video"
              className="preview-lightbox__video"
            >
              <VideoPlayer
                path={video.path}
                {...(video.version !== undefined ? { version: video.version } : {})}
                label={title}
                onAspect={handleVideoAspect}
              />
            </div>
          ) : imageUrl !== null ? (
            <>
            <img
              key={imageUrl}
              data-slot="preview-lightbox__image"
              className="preview-lightbox__image"
              src={imageUrl}
              alt={item?.alt ?? title}
              onLoad={handleImageLoad}
              onError={(event) => {
                const img = event.currentTarget;
                if (retryImageLoadOnce(img)) return;
                // A second failure is final: the well shows empty rather
                // than WebKit's broken-image glyph and the alt text [L06].
                img.setAttribute("data-status", "error");
                // An empty well says why it is empty: the route is asked
                // what it answers for the file, once.
                const failedUrl = imageUrl;
                void probeMediaFailure(failedUrl).then((failure) =>
                  setImageFailure({ url: failedUrl, failure }),
                );
              }}
            />
            {imageFailure !== null && imageFailure.url === imageUrl ? (
              <TugStateLine
                kind="error"
                layout="fill"
                className="preview-lightbox__failure"
                data-slot="preview-lightbox__failure"
              >
                {mediaFailureText(imageFailure.failure, "image")}
              </TugStateLine>
            ) : null}
            </>
          ) : (
            <div
              data-slot="preview-lightbox__empty"
              className="preview-lightbox__empty"
              aria-hidden="true"
            />
          )}
        </div>
        {/* Footer — Delete at the start, and at the end Open in Tug, Open in
            Default App, Show in Finder, Copy, then Done. Each cell is as wide
            as its buttons, the space between them taking up the slack. */}
        <div className="preview-lightbox__footer">
          <div className="preview-lightbox__footer-side">
            {verbs.delete ? (
              <TugPushButton
                emphasis="outlined"
                role="danger"
                size="md"
                minWidth="action"
                onClick={() => {
                  if (item !== undefined) onRemove?.(item);
                }}
                focusGroup={focusGroup}
                focusOrder={DELETE_ORDER}
              >
                Delete
              </TugPushButton>
            ) : null}
          </div>
          <div className="preview-lightbox__footer-side preview-lightbox__footer-end">
            {item !== undefined ? (
              <>
                <TugTooltip content="Open in Tug">
                  <TugPushButton
                    subtype="icon"
                    icon={<AppWindow />}
                    emphasis="outlined"
                    role="action"
                    size="md"
                    aria-label="Open in Tug"
                    data-slot="preview-lightbox__open"
                    disabled={!verbs.open}
                    onClick={open}
                    focusGroup={focusGroup}
                    focusOrder={OPEN_ORDER}
                  >
                    Open in Tug
                  </TugPushButton>
                </TugTooltip>
                <TugTooltip content={openInAppLabel}>
                  <TugPushButton
                    subtype="icon"
                    icon={<SquareArrowOutUpRight />}
                    emphasis="outlined"
                    role="action"
                    size="md"
                    aria-label={openInAppLabel}
                    data-slot="preview-lightbox__open-in-app"
                    disabled={!openInAppLive}
                    onClick={() => {
                      if (filePath !== null) openPathInDefaultApp(filePath);
                    }}
                    focusGroup={focusGroup}
                    focusOrder={OPEN_IN_APP_ORDER}
                  >
                    {openInAppLabel}
                  </TugPushButton>
                </TugTooltip>
                <TugTooltip content="Show in Finder">
                  <TugPushButton
                    subtype="icon"
                    icon={<FolderOpenDot />}
                    emphasis="outlined"
                    role="action"
                    size="md"
                    aria-label="Show in Finder"
                    data-slot="preview-lightbox__reveal"
                    disabled={!verbs.reveal}
                    onClick={() => {
                      if (filePath !== null) revealPathInFinder(filePath);
                    }}
                    focusGroup={focusGroup}
                    focusOrder={REVEAL_ORDER}
                  >
                    Show in Finder
                  </TugPushButton>
                </TugTooltip>
                {/* A span carries the tooltip: the copy button forwards no
                    ref for the tooltip's trigger to hold. */}
                <TugTooltip content={pdfPath !== null ? "Copy PDF" : "Copy Image"}>
                  <span className="preview-lightbox__tip">
                    <BlockCopyButton
                      subtype="icon"
                      size="md"
                      emphasis="outlined"
                      aria-label={pdfPath !== null ? "Copy PDF" : "Copy image"}
                      data-slot="preview-lightbox__copy"
                      disabled={!verbs.copy}
                      copyAction={() => copyItemToClipboard(item)}
                      focusGroup={focusGroup}
                      focusOrder={COPY_ORDER}
                    />
                  </span>
                </TugTooltip>
              </>
            ) : null}
            <TugPushButton
              emphasis="primary"
              role="action"
              size="md"
              minWidth="action"
              onClick={onClose}
              focusGroup={focusGroup}
              focusOrder={DONE_ORDER}
              persistentDefaultRing
            >
              Done
            </TugPushButton>
          </div>
        </div>
      </div>
    </ResponderScope>
  );
}
