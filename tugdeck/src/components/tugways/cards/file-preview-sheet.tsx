/**
 * file-preview-sheet.tsx — the header thumbnail of a viewable file (an image,
 * a PDF or a video), and the rule for which files have one.
 *
 * A transcript names files the model looked at: a Read of
 * `skull-schematic.png` is a header row and nothing else, so the reader
 * cannot see what the model saw. For the kinds the deck can display
 * (`classifyFileKind` in `lib/file-kinds.ts`), the header's file glyph gains
 * a small **thumbnail** ({@link FilePreviewThumbnail}). What a click on it
 * opens is its caller's: the Read header opens the app-wide preview
 * (`open-app-preview.ts`), which zooms from the thumbnail and back to it, so
 * the thumbnail names its preview item with `data-preview-key`.
 *
 * Pixels come from the path, never from bytes held in JS: an image's, a
 * PDF's and a video's thumbnail alike are QuickLook renderings at the chip's
 * size (a video's is its poster frame), through
 * the host bridge (`os-thumbnail-store`), so a large image is never loaded
 * whole to paint a chip. The store keys each one by path and the caller's
 * `version`, so a file rewritten between two Reads shows each Read its own
 * picture, and it is asked for only once the thumbnail is on screen. With no
 * host bridge (a browser tab) an image paints from `/api/fs/blob`, lazily;
 * a PDF or a video paints its kind's glyph, since an `<img>` cannot draw one.
 * A transcript replayed long after the Read still shows the file, as long as
 * it is still on disk. One that is gone says so: a struck-out glyph in a dashed
 * well (`data-status="gone"`), named in its tooltip, that opens nothing. The
 * path resolver is what knows ({@link useFileStanding}), since QuickLook draws
 * a blank document for a file that is not there.
 *
 * Laws:
 *  - [L02] the QuickLook thumbnail store enters React through
 *    `useSyncExternalStore`.
 *  - [L06] a thumbnail whose image fails to load is marked by a DOM
 *    attribute (`data-status="error"`) the stylesheet reads, not by state.
 *  - [L19] file pair, exported props interfaces, `data-slot` on each root.
 *  - [L20] owns the `--tugx-file-preview-*` slot family.
 *
 * @module components/tugways/cards/file-preview-sheet
 */

import "./file-preview-sheet.css";

import React from "react";
import { TugPressable } from "@/components/tugways/tug-pressable";
import { FileText, FileX, Film, Image as ImageIcon, ImageOff, VideoOff } from "lucide-react";

import { TugProgressIndicator } from "@/components/tugways/tug-progress-indicator";

import {
  blobUrl,
  classifyFileKind,
  retryImageLoadOnce,
  type FileKind,
} from "@/lib/file-kinds";
import { pathResolutionStore } from "@/lib/annotator/path-resolution";
import { useSyncExternalStore } from "@/lib/gesture-scope";
import {
  hasOSThumbnailBridge,
  onceOnScreen,
  osThumbnailFor,
  requestOSThumbnail,
  subscribeToOSThumbnails,
} from "@/lib/os-thumbnail-store";

/** The viewable kinds a preview exists for. */
export type PreviewKind = Exclude<FileKind, "text">;

/**
 * The preview kind for `path`, or `null` when the deck cannot display it
 * (and so the header keeps its plain glyph).
 */
export function previewKindOf(path: string | undefined): PreviewKind | null {
  if (path === undefined || path.length === 0) return null;
  const kind = classifyFileKind(path);
  return kind === "text" ? null : kind;
}

/** The file name at the end of `path`. */
export function basename(path: string): string {
  return path.slice(path.lastIndexOf("/") + 1);
}

/**
 * Edge, in points, a thumbnail is asked of QuickLook at: the chip's CSS edge
 * with headroom, which the host scales by the backing factor, so the picture
 * is never upscaled. Fixed, so one file at one version is one cache entry.
 */
const QUICKLOOK_EDGE_PX = 96;

/**
 * Where a thumbnail of `kind` comes from. QuickLook draws every kind; only an
 * image may paint from the blob route instead, when there is no host bridge
 * (a browser tab). A PDF or a video has no picture without QuickLook, and an
 * `<img>` pointed at either draws nothing, so it shows its glyph.
 */
export function thumbnailSourceFor(kind: PreviewKind, hasBridge: boolean): "quicklook" | "blob" {
  return kind === "image" && !hasBridge ? "blob" : "quicklook";
}

/**
 * The glyph a thumbnail shows while it has no picture: a film for a video,
 * the file glyph for the rest.
 */
function thumbnailGlyphFor(kind: PreviewKind): typeof FileText {
  return kind === "video" ? Film : FileText;
}

/** The glyph of a file that is no longer there. */
function goneGlyphFor(kind: PreviewKind): typeof FileText {
  return kind === "video" ? VideoOff : kind === "image" ? ImageOff : FileX;
}

// ---------------------------------------------------------------------------
// The picture
// ---------------------------------------------------------------------------

/**
 * The picture a thumbnail of `path` paints, or `null` while there is none.
 *
 * QuickLook draws every kind when the host is there; only an image in a
 * browser tab, with no bridge, paints from the blob route instead, and a PDF
 * or a video there has no picture ({@link thumbnailSourceFor}). The
 * QuickLook picture is asked for once `elementRef`'s element is on screen,
 * never for a row scrolled away, and is keyed by `version` so a file
 * rewritten between two looks shows each its own picture. Until `ready`
 * nothing is asked and `null` comes back.
 */
export function useFileThumbnailSrc(
  path: string,
  kind: PreviewKind,
  elementRef: React.RefObject<HTMLElement | null>,
  ready = true,
  version?: string,
): string | null {
  const viaQuickLook = thumbnailSourceFor(kind, hasOSThumbnailBridge()) === "quicklook";
  React.useLayoutEffect(() => {
    const element = elementRef.current;
    if (!ready || !viaQuickLook || element === null) return;
    return onceOnScreen(element, () => requestOSThumbnail(path, QUICKLOOK_EDGE_PX, version));
  }, [elementRef, ready, viaQuickLook, path, version]);
  const quickLook = useSyncExternalStore(
    subscribeToOSThumbnails,
    () => osThumbnailFor(path, version),
    () => osThumbnailFor(path, version),
  );
  return !ready ? null : viaQuickLook ? quickLook : blobUrl(path, version);
}

/**
 * What the path resolver says of the file at `path`: `missing` is a file that
 * is gone, `pending` one still being asked about ([L02]). Each look at the file
 * asks afresh, since the held answer may be older than the look: a "no" from
 * before the file was drawn, or a "yes" from before it was deleted somewhere
 * nothing watches.
 */
function useFileStanding(path: string, ready: boolean, version?: string): string {
  React.useLayoutEffect(() => {
    if (ready) pathResolutionStore.recheck(path);
  }, [path, ready, version]);
  const standing = (): string => (ready ? pathResolutionStore.lookup(path, null).state : "pending");
  return useSyncExternalStore(pathResolutionStore.subscribe, standing, standing);
}

/** An image that fails to load marks its well (`data-status="error"`) [L06]. */
function handleThumbnailError(event: React.SyntheticEvent<HTMLImageElement>): void {
  const img = event.currentTarget;
  if (retryImageLoadOnce(img)) return;
  img.parentElement?.setAttribute("data-status", "error");
}

// ---------------------------------------------------------------------------
// The header thumbnail
// ---------------------------------------------------------------------------

export interface FilePreviewThumbnailProps {
  /** Absolute path of the file; its kind decides where the pixels come from. */
  path: string;
  kind: PreviewKind;
  /**
   * Whether the file can be fetched yet. A Read's header mounts as soon as
   * its input streams in, which can be before the command that writes the
   * file has run (the two often come in one assistant message); a fetch then
   * fails, and the failure would stick. Until `ready`, the thumbnail paints
   * the glyph and fetches nothing. Defaults to `true`.
   */
  ready?: boolean;
  /**
   * What makes this look at the file its own: the image's URL carries it, so
   * two Reads of one path, before and after the file changed, each show what
   * was there when they ran. The Read passes its tool-use id.
   */
  version?: string;
  /** The key of the preview item this thumbnail shows: where the preview's close runs back to. */
  previewKey?: string;
  /** Activation — opens the caller's preview, zooming from `thumbnail`. */
  onActivate: (thumbnail: HTMLElement) => void;
}

/**
 * A small picture of the file, for a block header. An image paints itself; a
 * PDF paints its QuickLook thumbnail. With no picture to show — no host
 * bridge, a file since deleted — it paints the file glyph.
 *
 * Not a Tab stop: the transcript's tool headers are read, not walked, and a
 * new always-live stop in every Read row would reorder each card's focus
 * cycle. The pointer opens it, as it opens the header's file ref.
 */
export function FilePreviewThumbnail({
  path,
  kind,
  ready = true,
  version,
  previewKey,
  onActivate,
}: FilePreviewThumbnailProps): React.ReactElement {
  const elementRef = React.useRef<HTMLButtonElement>(null);
  const standing = useFileStanding(path, ready, version);
  const gone = standing === "missing";
  // No picture is asked for until the file is known to be there, or cannot be
  // asked about at all.
  const there = ready && !gone && standing !== "pending";
  const latest = useFileThumbnailSrc(path, kind, elementRef, there, version);
  // A new look at the same file keeps the last picture until its own arrives,
  // so a file drawn again never blinks to the glyph.
  const [held, setHeld] = React.useState<{ path: string; src: string } | null>(null);
  if (latest !== null && (held?.src !== latest || held.path !== path)) setHeld({ path, src: latest });
  const src = latest ?? (ready && !gone && held?.path === path ? held.src : null);
  // A failed load marked the element; the next picture has not failed.
  React.useLayoutEffect(() => {
    const element = elementRef.current;
    if (element?.getAttribute("data-status") === "error") element.removeAttribute("data-status");
  }, [src]);
  const Glyph = gone ? goneGlyphFor(kind) : thumbnailGlyphFor(kind);
  return (
    <TugPressable
      ref={elementRef}
      tabIndex={-1}
      className="file-preview-thumbnail"
      data-slot="file-preview-thumbnail"
      data-kind={kind}
      data-preview-key={previewKey}
      data-status={!ready ? "pending" : gone ? "gone" : src === null ? "empty" : undefined}
      aria-label={gone ? `${basename(path)} is no longer on disk` : `Preview ${basename(path)}`}
      refused={gone}
      title={gone ? `${basename(path)} is no longer on disk` : undefined}
      // Until the Read has run there is no file to show, or only an older
      // one: a lightbox opened then would fetch it and paint a broken image.
      // A file that is gone has nothing to open either.
      onClick={
        ready && !gone
          ? (event: React.MouseEvent<HTMLElement>) => {
              onActivate(event.currentTarget);
              pathResolutionStore.recheck(path);
            }
          : undefined
      }
    >
      {src !== null ? <img key={src} src={src} alt="" loading="lazy" onError={handleThumbnailError} /> : null}
      {ready ? (
        <Glyph className="file-preview-thumbnail-glyph" aria-hidden="true" />
      ) : (
        // Waiting on the Read, which can sit behind a long command: a spinner
        // says so, where an empty well reads as a failed picture.
        <TugProgressIndicator
          variant="spinner"
          state="running"
          tone="inherit"
          size={14}
          aria-hidden="true"
        />
      )}
    </TugPressable>
  );
}

// ---------------------------------------------------------------------------
// The chip beside a path in prose
// ---------------------------------------------------------------------------

export interface PathPreviewChipProps {
  /** Absolute path of the file the path in prose names. */
  path: string;
  kind: PreviewKind;
  /** The key of the preview item the chip shows: where the preview's close runs back to. */
  previewKey: string;
  /** Which look at the file this is; see {@link useFileThumbnailSrc}. */
  version?: string;
  /**
   * How the chip shows the file. `thumbnail` (the default) is a small picture
   * of it, for a row whose icon cell it fills. `icon` is the kind's glyph set
   * on the line's baseline, for a path inside running prose, where a picture
   * at the size of a letter shows nothing anyone can read.
   */
  face?: "thumbnail" | "icon";
}

/**
 * A small picture of the file a confirmed path in prose names, set beside
 * the path's words inside its mark.
 *
 * Not a control of its own: it sits inside the path's annotated run, so a
 * click on it is a click on the path, and the path's kind decides what that
 * opens (the preview). The path's words already name the file, so the chip
 * is hidden from the accessibility tree rather than announced twice.
 */
export function PathPreviewChip({
  path,
  kind,
  previewKey,
  version,
  face = "thumbnail",
}: PathPreviewChipProps): React.ReactElement {
  if (face === "icon") {
    return <PathPreviewIcon kind={kind} previewKey={previewKey} />;
  }
  return <PathPreviewThumbnail path={path} kind={kind} previewKey={previewKey} version={version} />;
}

/**
 * The chip's prose face: the file kind's glyph, sized to the text and sitting
 * on its baseline, in the path's own ink. It asks for no picture.
 */
function PathPreviewIcon({
  kind,
  previewKey,
}: Pick<PathPreviewChipProps, "kind" | "previewKey">): React.ReactElement {
  const Glyph = kind === "image" ? ImageIcon : thumbnailGlyphFor(kind);
  return (
    <span
      className="path-preview-chip"
      data-slot="path-preview-chip"
      data-face="icon"
      data-kind={kind}
      data-preview-key={previewKey}
      aria-hidden="true"
    >
      <Glyph className="path-preview-chip-icon" aria-hidden="true" />
    </span>
  );
}

function PathPreviewThumbnail({
  path,
  kind,
  previewKey,
  version,
}: Omit<PathPreviewChipProps, "face">): React.ReactElement {
  const elementRef = React.useRef<HTMLSpanElement>(null);
  const src = useFileThumbnailSrc(path, kind, elementRef, true, version);
  const Glyph = thumbnailGlyphFor(kind);
  return (
    <span
      ref={elementRef}
      className="path-preview-chip"
      data-slot="path-preview-chip"
      data-kind={kind}
      data-preview-key={previewKey}
      data-status={src === null ? "empty" : undefined}
      aria-hidden="true"
    >
      {src !== null ? <img key={src} src={src} alt="" loading="lazy" onError={handleThumbnailError} /> : null}
      <Glyph className="path-preview-chip-glyph" aria-hidden="true" />
    </span>
  );
}
