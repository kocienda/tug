/**
 * file-kinds.ts — which card a path opens into, decided by extension.
 *
 * The deck edits text and *views* everything else. This module is the one
 * place that draws that line: `classifyFileKind` maps a path to the kind of
 * card it belongs in, and every open flows through it via
 * `openFileInCard`.
 *
 * The table is a closed allowlist, never a conformance test. Camera RAW
 * conforms to `public.image` but WebKit's `<img>` cannot reliably decode it,
 * so a type appears here only when the deck can actually render it. Anything
 * unlisted classifies as `"text"` and takes the Text card path unchanged.
 *
 * The same extension list lives in tugcast's `fs_blob.rs` MIME table and in
 * `OpenableFiles.viewableContentTypes`; all three move together when a type is
 * added.
 *
 * @module lib/file-kinds
 */

/** The card family a path opens into. */
export type FileKind = "text" | "image" | "pdf" | "video";

/**
 * Extensions the deck can display, lowercase and without the dot. Any
 * extension absent from this map is text.
 */
export const VIEWABLE_EXTENSIONS: Readonly<Record<string, FileKind>> = {
  png: "image",
  jpg: "image",
  jpeg: "image",
  jfif: "image",
  gif: "image",
  webp: "image",
  heic: "image",
  heif: "image",
  avif: "image",
  tiff: "image",
  tif: "image",
  bmp: "image",
  ico: "image",
  pdf: "pdf",
  // Video: what WebKit's `<video>` plays natively. Formats it cannot play
  // (avi, mkv, wmv, …) stay out, as RAW stays out of the image rows.
  mp4: "video",
  m4v: "video",
  mov: "video",
  webm: "video",
};

/**
 * The lowercase extension of `path` without its dot, or null when the
 * basename has none (or is a dotfile like `.env`, whose leading dot names
 * the file rather than an extension).
 */
export function extensionOf(path: string): string | null {
  const basename = path.slice(path.lastIndexOf("/") + 1);
  const dot = basename.lastIndexOf(".");
  if (dot <= 0) return null;
  return basename.slice(dot + 1).toLowerCase();
}

/** The card family `path` opens into. */
export function classifyFileKind(path: string): FileKind {
  const ext = extensionOf(path);
  if (ext === null) return "text";
  return VIEWABLE_EXTENSIONS[ext] ?? "text";
}

/** True when `path` opens into a read-only viewer card rather than a Text card. */
export function isViewableFile(path: string): boolean {
  return classifyFileKind(path) !== "text";
}

/**
 * The tugcast URL a viewer card points an `<img>` / `<embed>` at. Relative,
 * so it resolves against the page origin in both serving modes — tugcast
 * serving the built frontend, and the Vite dev server proxying `/api`.
 *
 * `version` makes the URL a different one for the same path. WebKit hands
 * back an image it has already loaded for a URL anywhere in the page, cache
 * headers or not, so a file that is rewritten in place (a render's output,
 * read again after each render) keeps showing its first picture, and a load
 * that failed keeps failing, unless each look at it asks by its own URL. The
 * route ignores the parameter.
 */
export function blobUrl(path: string, version?: string): string {
  const base = `/api/fs/blob?path=${encodeURIComponent(path)}`;
  return version !== undefined && version.length > 0
    ? `${base}&v=${encodeURIComponent(version)}`
    : base;
}

/**
 * Answer an `<img>`'s `error` by loading its URL once more under a fresh
 * version, and report whether it did. A blob load fails when it lands while
 * the file is being written; the next one, a moment later, usually finds it
 * whole. One retry, caused by the failure itself, never a timer: a second
 * failure returns `false` and the caller shows its failed state. The mark
 * lives on the element, so a new element (a new URL) starts over.
 */
export function retryImageLoadOnce(img: HTMLImageElement): boolean {
  if (img.dataset.tugRetried !== undefined) return false;
  img.dataset.tugRetried = "";
  const url = new URL(img.src, window.location.href);
  url.searchParams.set("v", `${url.searchParams.get("v") ?? ""}-retry-${Date.now()}`);
  img.src = `${url.pathname}${url.search}`;
  return true;
}

/**
 * The tugcast URL for a file's raw bytes, whatever its type.
 *
 * {@link blobUrl} types its response from an extension table and refuses
 * anything outside it, because a viewer card points an `<img>` / `<embed>`
 * straight at it. That table has no business in the way of a caller reading an
 * attachment's bytes to copy it somewhere, and it was: a `.txt` in a document's
 * `assets/` could be written but never read back, so copying one into another
 * document silently did nothing.
 *
 * This route serves every type as an opaque download, which is exactly what
 * makes serving every type safe. Use it for bytes; use `blobUrl` for pixels.
 */
export function bytesUrl(path: string): string {
  return `/api/fs/bytes?path=${encodeURIComponent(path)}`;
}

/**
 * `name` shortened to at most `max` characters, elided in the MIDDLE.
 *
 * A file name carries its identity at both ends — the subject at the front and
 * the extension at the back — so the end-ellipsis every text overflow reaches
 * for is exactly the wrong cut here: `Screenshot 2026-08-14 at 10.4…` tells a
 * reader nothing the tile's own glyph didn't. Taking the middle out keeps both
 * ends: `Screensh…5 AM.png`.
 *
 * Counts by code point, so an astral character is never split into half a
 * surrogate pair. Returns `name` untouched when it already fits.
 */
export function elideFileName(name: string, max: number): string {
  const chars = Array.from(name);
  if (chars.length <= max) return name;
  if (max <= 1) return "…";
  // One character of the budget is the ellipsis itself. The tail is the half
  // that gets rounded up, because that is the half holding the extension.
  const keep = max - 1;
  const tail = Math.ceil(keep / 2);
  const head = keep - tail;
  return `${chars.slice(0, head).join("")}…${chars.slice(chars.length - tail).join("")}`;
}
