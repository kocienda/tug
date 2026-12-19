/**
 * preview-path-source.ts — the preview source a file on disk is shown from,
 * by its kind.
 *
 * It lives apart from `preview-lightbox.tsx` so that the modules which build
 * preview items (`transcript-previews.ts`, `open-app-preview.ts`) take only
 * types from the lightbox. A value import would pull the lightbox, and every
 * stylesheet it reaches, into the static closure of each surface those
 * modules sit under, the overlay's drawn surfaces among them
 * (`overlay-surface-styles.ts`).
 *
 * @module components/tugways/cards/preview-path-source
 */

import type { FileKind } from "@/lib/file-kinds";
import type { PreviewLightboxSource } from "./preview-lightbox";

/**
 * The source a file on disk of `kind` is shown from. `version` makes this look
 * at the file its own for an image or a video; a PDF's surface keys itself.
 */
export function pathSource(
  kind: Exclude<FileKind, "text">,
  path: string,
  version?: string,
): PreviewLightboxSource {
  const versioned = version !== undefined ? { version } : {};
  switch (kind) {
    case "pdf":
      return { kind: "pdf-path", path };
    case "video":
      return { kind: "video-path", path, ...versioned };
    case "image":
      return { kind: "image-path", path, ...versioned };
  }
}
