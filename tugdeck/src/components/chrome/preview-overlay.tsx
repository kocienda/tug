/**
 * PreviewOverlay — the app-wide preview of an image or a PDF, drawn over the
 * whole window.
 *
 * A card asks for it (`lib/preview-request.ts`) and the shell holds the
 * question; this is where it is drawn. It is mounted once in the overlay
 * page, above every card, and in the shell's page only where the host keeps
 * no overlay — the pair Open Quickly and a bullseyed diagram mount in.
 *
 * The panel takes the window, not the card: it fills the window less a
 * margin and keeps the item's proportions, and an image is never drawn
 * larger than its natural size (`lib/preview-geometry.ts`). Its body is the
 * preview's one look — the title bar and pager, the item, and the footer of
 * Open in Tug, Open in Default App, Show in Finder, Copy and Done, with
 * Delete for an asker that can remove (`cards/preview-lightbox.tsx`).
 *
 * ## Modality and the answer
 *
 * Drawn on `TugModalPanel` with the `dialog` role, so the overlay claims the
 * whole window and the host makes its view the key one
 * (`overlay/overlay-claim.ts`). Escape (the trap's ladder), ⌘., a press on
 * the scrim, Return (Done is the default) and Done all close it, answering
 * *closed on the item now on show*, and so does Space, as in Quick Look: on
 * the pager (the key view for several items) through its own act, on Done
 * (the key view for one) by pressing it, and on anything that is not a
 * control through the panel's own key handler. Delete answers
 * *remove item k*; the asking card does the removal from where it lives
 * ([L11]). Open in Tug asks the shell to open the file as a card of its own
 * (`overlay.openFile`), since this page holds no deck. An answer makes the
 * question `closing` here at once, and the panel answers nothing more while
 * the shell finds where to run back to.
 *
 * ## Pasted images and a live list
 *
 * A pasted image's bytes stay in the card that holds them until the image
 * comes up: when it is the item on show, the body wants its bytes
 * (`wantPreviewBytes`), the shell asks the card once, and the answer comes
 * back beside the question (`getPreviewBytes`), read here through
 * `useSyncExternalStore` ([L02]). Until then it shows the empty well. The
 * question's list is live too: a card that publishes a changed list while
 * the preview is open changes the items here, under the same question, so
 * the body is not remounted and the item on show stays.
 *
 * ## The zoom in
 *
 * A question carries the clicked thumbnail's rect as `from`, in window
 * points, and the panel zooms in from it on the shared zoom rectangles
 * (`chrome/zoom-rects.ts`), held hidden for the run's length by the panel's
 * `data-zoom` marks (`TugModalPanel`'s `zoom`), and planted two frames after
 * the mount, as the naming dialog plants its own. The run lands on the
 * panel's box as it is measured at the mount, so the panel has to stand at
 * its real size then: the first item's proportions are learned before the
 * panel opens, by decoding an image from its path, bounded by
 * {@link PREVIEW_SHAPE_BOUND_MS}. A PDF or a pasted image opens at once.
 * Reduced motion or a zero timing scale marks nothing and runs nothing.
 *
 * ## The zoom out
 *
 * A close runs the rectangles from the panel back to the thumbnail of the
 * item on show, which paging may have moved, at the rect the shell set as
 * the question's `to` after asking the card. The panel is measured as the
 * closed snapshot arrives, in the store's own notification, before React
 * re-renders and Radix takes the content down, and a run shortens the
 * panel's fade to the run's first two-fifths. A close with no `to` — the
 * thumbnail is not on screen, the card did not answer in time, or it was a
 * removal — leaves by the overlays' shared fade.
 *
 * Laws: [L02] the question enters React through `useSyncExternalStore`;
 * [L06] the panel's size is written to the DOM from measured numbers, and
 * the zoom's hold is CSS keyed on a `data-zoom` the panel writes, never
 * React state; [L11] Delete is the asking card's to perform; [L19]
 * `data-slot` names the parts; mounted into the canvas overlay by the panel
 * (`pane-model.md`'s App-modal row).
 *
 * @module components/chrome/preview-overlay
 */

import "./preview-overlay.css";

import React, { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";

import { overlayOpenFile } from "@/bus/declarations/overlay";
import { page } from "@/bus/page";
import { runZoomRects, ZOOM_SURFACE_FADE_MS } from "@/components/chrome/zoom-rects";
import {
  PreviewLightbox,
  type PreviewLightboxItem,
  type PreviewLightboxItemSource,
} from "@/components/tugways/cards/preview-lightbox";
import { TugModalPanel, type TugModalPanelHandle, type TugModalPanelZoom } from "@/components/tugways/tug-modal-panel";
import { blobUrl } from "@/lib/file-kinds";
import { useSyncExternalStore } from "@/lib/gesture-scope";
import { previewPanelSize } from "@/lib/preview-geometry";
import {
  answerPreview,
  getPreviewBytes,
  getPreviewRequest,
  previewBytesOf,
  subscribePreviewBytes,
  subscribePreviewRequest,
  wantPreviewBytes,
  type PreviewBytes,
  type PreviewItem,
  type PreviewRequest,
} from "@/lib/preview-request";
import { getTugTiming, isTugMotionEnabled } from "@/lib/scale-timing";

/** How long the panel waits to learn its first image's size before it opens anyway, ms. */
export const PREVIEW_SHAPE_BOUND_MS = 200;

/** What an item has told of its proportions: its width over its height, and an image's natural width. */
interface ItemShape {
  aspect?: number;
  naturalWidth?: number;
}

/** An item as the preview's body draws it: a pasted image paints from `dataUrl`, or shows the empty well while it is `null`. */
export function lightboxItemOf(item: PreviewItem, dataUrl: string | null = null): PreviewLightboxItem {
  const source = item.source;
  return {
    key: item.key,
    title: item.title,
    ...(item.alt !== undefined ? { alt: item.alt } : {}),
    source:
      source.kind === "image-bytes"
        ? { kind: "image-bytes", dataUrl, ...(source.path !== undefined ? { path: source.path } : {}) }
        : source.kind === "image-path"
          ? { kind: "image-path", path: source.path, ...(source.version !== undefined ? { version: source.version } : {}) }
          : source.kind === "video-path"
            ? { kind: "video-path", path: source.path, ...(source.version !== undefined ? { version: source.version } : {}) }
            : { kind: "pdf-path", path: source.path },
  };
}

/** Whether a key press lands in a place that types: Space there is a space, not a dismissal. */
function typesHere(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false;
  return target.isContentEditable || target.tagName === "INPUT" || target.tagName === "TEXTAREA";
}

/**
 * Learn `item`'s proportions before the panel opens: an image on disk is
 * decoded from its path, which also warms the cache the panel paints from.
 * Resolves with what was learned, or nothing past the bound.
 */
function learnShape(item: PreviewItem | undefined): Promise<ItemShape> {
  if (item === undefined || item.source.kind !== "image-path") return Promise.resolve({});
  const img = new Image();
  img.src = blobUrl(item.source.path, item.source.version);
  const decoded = img
    .decode()
    .then((): ItemShape =>
      img.naturalWidth > 0 && img.naturalHeight > 0
        ? { aspect: img.naturalWidth / img.naturalHeight, naturalWidth: img.naturalWidth }
        : {},
    )
    .catch((): ItemShape => ({}));
  const bound = new Promise<ItemShape>((resolve) => setTimeout(() => resolve({}), PREVIEW_SHAPE_BOUND_MS));
  return Promise.race([decoded, bound]);
}

export function PreviewOverlay(): React.ReactElement {
  const request = useSyncExternalStore(subscribePreviewRequest, getPreviewRequest);
  const bytes = useSyncExternalStore(subscribePreviewBytes, getPreviewBytes);
  // The question whose first item's shape is learned: the panel opens on it.
  // Structure, not appearance — it decides whether the panel is open at all.
  const [readySeq, setReadySeq] = useState(0);
  const shapesRef = useRef(new Map<number, ItemShape>());
  useEffect(() => {
    if (!request.open || request.seq === readySeq) return;
    const seq = request.seq;
    let live = true;
    void learnShape(request.items[request.startIndex]).then((shape) => {
      if (!live) return;
      shapesRef.current.clear();
      shapesRef.current.set(seq, shape);
      setReadySeq(seq);
    });
    return () => {
      live = false;
    };
  }, [request.open, request.seq, request.items, request.startIndex, readySeq]);
  const open = request.open && request.seq === readySeq;

  // The panel's last question, held through the close animation so the
  // panel does not repaint empty on its way out.
  const shownRef = useRef<PreviewRequest>(request);
  if (open) shownRef.current = request;
  const shown = shownRef.current;
  const contentRef = useRef<HTMLDivElement | null>(null);
  const panelRef = useRef<TugModalPanelHandle | null>(null);
  // The item on show, which a close answers with. Read at the answer, never rendered.
  const indexRef = useRef(shown.startIndex);

  const answer = useCallback((kind: "closed" | "remove") => {
    const question = getPreviewRequest();
    if (!question.open) return;
    answerPreview(question.seq, { kind, index: indexRef.current });
  }, []);
  const close = useCallback(() => answer("closed"), [answer]);

  // The zoom in, from the clicked thumbnail to this panel, planted once per
  // question and abandoned if another question has taken the panel by the
  // time its first frames have passed.
  const zoomedSeqRef = useRef(0);
  const zoom = useRef<TugModalPanelZoom>({
    from: () => {
      const question = shownRef.current;
      if (question.seq === zoomedSeqRef.current) return null;
      zoomedSeqRef.current = question.seq;
      return question.from;
    },
    canPlant: () => isTugMotionEnabled() && getTugTiming() !== 0,
    run: (from, to) => runZoomRects(from, to, "sheet"),
    plant: "after-first-frame",
    scrim: true,
    current: () => shownRef.current.seq === zoomedSeqRef.current,
  }).current;

  // The zoom out, from this panel to the thumbnail of the item on show. A
  // store listener rather than an effect on the closed render: by that
  // render's commit Radix may already have taken the content down, and the
  // listener runs as the snapshot changes, with the panel still in the DOM.
  useLayoutEffect(() => {
    let last = getPreviewRequest();
    return subscribePreviewRequest(() => {
      const previous = last;
      const next = getPreviewRequest();
      last = next;
      if (!previous.open || next.open || next.seq !== previous.seq || next.to === null) return;
      const node = contentRef.current;
      if (node === null) return;
      const box = node.getBoundingClientRect();
      if (runZoomRects({ top: box.top, left: box.left, width: box.width, height: box.height }, next.to, "sheet")) {
        panelRef.current?.shortenNextExit(ZOOM_SURFACE_FADE_MS);
      }
    });
  }, []);

  return (
    <TugModalPanel
      ref={panelRef}
      open={open}
      role="dialog"
      // The window less a margin until the body writes the width it fits.
      width="fill"
      // The engine's Escape ladder owns Escape, through the trap; ⌘. and the
      // chain's `cancelDialog` close it too, and so does a press on the scrim.
      cancel={{ via: "trap", onCancel: close }}
      outsidePressDismisses
      // The body seeds its own key view: the pager for several items, Done for one.
      initialFocus={null}
      aria-label="Preview"
      contentRef={contentRef}
      overlayClassName="preview-overlay-scrim"
      overlaySlot="preview-overlay-scrim"
      className="preview-overlay"
      data-slot="preview-overlay"
      data-closing={request.open && request.closing ? "" : undefined}
      zoom={zoom}
      onKeyDown={(e) => {
        // Space closes, as it does in Quick Look, wherever it does not type.
        if (e.key !== " " || e.metaKey || e.ctrlKey || e.altKey || typesHere(e.target)) return;
        e.preventDefault();
        close();
      }}
    >
      {shown.items.length > 0 ? (
        <PreviewPanelBody
          key={shown.seq}
          request={shown}
          bytes={bytes}
          initialShape={shapesRef.current.get(shown.seq) ?? {}}
          onIndex={(index) => {
            indexRef.current = index;
          }}
          onClose={close}
          onRemove={shown.canRemove ? () => answer("remove") : undefined}
        />
      ) : null}
    </TugModalPanel>
  );
}

interface PreviewPanelBodyProps {
  request: PreviewRequest;
  /** The pasted images' bytes the question has been given. */
  bytes: PreviewBytes;
  /** What was learned of the first item's proportions before the panel opened. */
  initialShape: ItemShape;
  onIndex: (index: number) => void;
  onClose: () => void;
  onRemove: (() => void) | undefined;
}

/** One question's body: the items, and the panel sized to the item on show. Remounted for each question. */
function PreviewPanelBody({ request, bytes, initialShape, onIndex, onClose, onRemove }: PreviewPanelBodyProps): React.ReactElement {
  const source = useMemo<PreviewLightboxItemSource>(() => {
    const items = request.items.map((item) =>
      lightboxItemOf(
        item,
        item.source.kind === "image-bytes" ? (previewBytesOf(bytes, request.seq, item.source.atomId) ?? null) : null,
      ),
    );
    return { subscribe: () => () => {}, getItems: () => items };
  }, [request.items, request.seq, bytes]);

  // What the item on show has told of its proportions, read by `fit`.
  const shapeRef = useRef<ItemShape>(initialShape);
  const shownIndexRef = useRef(request.startIndex);

  // The pasted image on show wants its bytes, once it shows and whenever the
  // list or the bytes change under it: a list republished without them is
  // asked again. The shell asks the card once per image.
  const latestRef = useRef({ request, bytes });
  latestRef.current = { request, bytes };
  const wantShown = useCallback(() => {
    const { request: question, bytes: given } = latestRef.current;
    const item = question.items[Math.min(shownIndexRef.current, question.items.length - 1)];
    if (item === undefined || item.source.kind !== "image-bytes") return;
    if (previewBytesOf(given, question.seq, item.source.atomId) !== undefined) return;
    wantPreviewBytes(question.seq, item.source.atomId);
  }, []);
  useEffect(() => {
    wantShown();
  }, [request.items, bytes, wantShown]);
  // The body's own box, from which the panel it stands in is found: this
  // ref is set before the body's layout effect runs, the panel's own is not.
  const rootRef = useRef<HTMLDivElement | null>(null);

  // The panel's width and the item area's height limit, from the window and
  // the chrome as it stands, written to the DOM ([L06]).
  const fit = useCallback(() => {
    const panel = rootRef.current?.closest<HTMLElement>('[data-slot="preview-overlay"]') ?? null;
    if (panel === null) return;
    const area = panel.querySelector<HTMLElement>('[data-slot="preview-lightbox__image-area"]');
    if (area === null) return;
    const size = previewPanelSize({
      viewport: { width: window.innerWidth, height: window.innerHeight },
      chrome: { width: panel.offsetWidth - area.offsetWidth, height: panel.offsetHeight - area.offsetHeight },
      ...shapeRef.current,
    });
    panel.style.width = `${size.width}px`;
    panel.style.setProperty("--preview-item-max-height", `${size.itemMaxHeight}px`);
    if (shapeRef.current.aspect !== undefined) area.style.setProperty("--preview-aspect", String(shapeRef.current.aspect));
  }, []);

  useLayoutEffect(() => {
    fit();
    window.addEventListener("resize", fit);
    return () => window.removeEventListener("resize", fit);
  }, [fit]);

  const handleIndex = useCallback(
    (index: number) => {
      onIndex(index);
      // A new item's proportions are not known until it loads.
      if (index !== shownIndexRef.current) shapeRef.current = {};
      shownIndexRef.current = index;
      wantShown();
    },
    [onIndex, wantShown],
  );
  const handleAspect = useCallback(
    (width: number, height: number, kind: "image" | "pdf" | "video") => {
      shapeRef.current = { aspect: width / height, ...(kind === "image" ? { naturalWidth: width } : {}) };
      fit();
    },
    [fit],
  );
  // The overlay holds no deck: the shell opens the file as a card. In the
  // shell's own page the body's `OPEN_FILE` does it where it stands.
  const handleOpen = useMemo(
    () => (page.isShell ? undefined : (path: string) => overlayOpenFile.dispatch({ path, line: null })),
    [],
  );

  return (
    <div ref={rootRef} className="preview-overlay-body" data-slot="preview-overlay-body">
      <PreviewLightbox
        source={source}
        startIndex={request.startIndex}
        cardId={null}
        onClose={onClose}
        onRemove={onRemove === undefined ? undefined : () => onRemove()}
        onPagerSpace={onClose}
        onIndexChange={handleIndex}
        onOpen={handleOpen}
        onAspect={handleAspect}
      />
    </div>
  );
}
