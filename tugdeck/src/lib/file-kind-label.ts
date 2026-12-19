/**
 * file-kind-label.ts — what kind of document a viewer card is showing, in the
 * words a reader would use, and the glyph its masthead wears.
 *
 * `classifyFileKind` answers with a coarse `FileKind` — the branches the
 * viewer card's body switches on — and "image" is not what a reader calls a
 * PNG, nor "video" an MP4. So the extension supplies the name and the
 * classification supplies the category, which is why this is composed here
 * rather than asked of the classifier. A PDF also says how long it is, once
 * its surface has told the card.
 *
 * @module lib/file-kind-label
 */

import { classifyFileKind } from "@/lib/file-kinds";

/** The final path segment. */
function basename(path: string): string {
  const slash = path.lastIndexOf("/");
  return slash === -1 ? path : path.slice(slash + 1);
}

/** The masthead's kind line for `path`: "PNG image", "MP4 video", "PDF · 3 pages". */
export function fileKindLabel(path: string, pdfPages: number | null): string {
  const kind = classifyFileKind(path);
  if (kind === "pdf") {
    return pdfPages === null
      ? "PDF"
      : `PDF · ${pdfPages} ${pdfPages === 1 ? "page" : "pages"}`;
  }
  const name = basename(path);
  const dot = name.lastIndexOf(".");
  const ext = dot <= 0 ? null : name.slice(dot + 1).toUpperCase();
  if (kind === "image") return ext === null ? "Image" : `${ext} image`;
  if (kind === "video") return ext === null ? "Video" : `${ext} video`;
  return ext ?? "File";
}

/** The lucide glyph name the masthead wears for `path`. */
export function fileMastheadIcon(path: string): string {
  const kind = classifyFileKind(path);
  if (kind === "image") return "Image";
  if (kind === "video") return "Film";
  return "FileText";
}
