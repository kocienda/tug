/**
 * The atom sidecar a Tug clipboard carries: its custom MIME type and its wire
 * format, alone in a leaf module.
 *
 * The editor's clipboard filters write and read the sidecar and re-export
 * these; `copy-clipboard` and the atom modules in `lib` write it too, so it
 * lives in `lib` where they can name it without importing the editor.
 *
 * @module lib/tug-atoms-mime
 */

import type { AtomBytesEntry } from "./atom-bytes";
import type { AtomSegment } from "./tug-atom-img";

/** Custom MIME type carrying the atom-sidecar JSON inside a tug clipboard. */
export const TUG_ATOMS_MIME = "application/x-tug-atoms";

/**
 * Schema for the sidecar payload. `version` allows future evolution;
 * any reader should refuse to apply payloads with versions it does
 * not understand and fall back to plain-text paste.
 *
 * `text` carries the document text with U+FFFC at each atom position;
 * `atoms` carries one entry per U+FFFC with the segment data. The
 * payload is fully self-contained — a paste handler can rebuild the
 * destination doc + decorations from this alone, no dependency on
 * `text/plain` (which the browser may or may not have available, and
 * which carries label-substituted text anyway).
 */
export interface TugAtomsClipboardPayload {
  version: 1;
  /** Document text with U+FFFC at atom positions. */
  text: string;
  /** Atoms aligned with U+FFFC characters in `text`. */
  atoms: TugAtomsClipboardEntry[];
  /**
   * The absolute project roots this text was READ against — its provenance.
   *
   * Prose cites files the way people talk about them: `tugdeck/src/x.css:12`,
   * relative to a repo root the sentence never names because everyone reading
   * it in place already knows which one. Carry the text somewhere else and the
   * citation is unresolvable, not because anything was lost but because the
   * root was never written down. This is where it gets written down.
   *
   * It is the same argument {@link TugAtomsClipboardEntry.assetPath} makes for
   * an attachment — a relative link means nothing without its document — one
   * level up: for the sentence rather than the link.
   *
   * A LIST, because a destination accumulates. A jot pasted into twice from
   * two projects is about both, and dropping the first root to record the
   * second would put out links that were working a moment ago. Readers try
   * every root and take the first that confirms.
   *
   * Absent for a copy from a surface with no project — which is honest, and
   * leaves the destination exactly as well off as it was before any of this.
   */
  origins?: string[];
  /**
   * Ranges of `text` that are markdown links to attached files, for the
   * attachments a *document* copy carries that are not atoms.
   *
   * The atom schema is positional — one U+FFFC per entry — and a markdown link
   * is a range of literal text, so the two do not fit the same shape. An image
   * link is substituted with U+FFFC and rides as an ordinary atom entry, which
   * is what lets the prompt entry reconstitute it as an image chip with no
   * special case at all. A **non-image** link stays literal text and is
   * recorded here instead: the prompt inserts it as markup untouched, because
   * there is no atom entry to place — which is how "non-images in the prompt
   * are markup, never atoms" holds by construction rather than by a rule
   * somebody has to remember ([P05]).
   *
   * A destination that also understands documents uses these ranges to copy
   * the bytes into its own asset base and rewrite the link when it resolves
   * somewhere else.
   */
  assets?: TugAtomsClipboardAssetRange[];
}

/** One non-atom asset link inside a copied range. */
export interface TugAtomsClipboardAssetRange {
  /** Offset into the payload's `text` where the link begins. */
  from: number;
  /** Offset just past the link's closing `)`. */
  to: number;
  /** The file's absolute, canonical path — see {@link TugAtomsClipboardEntry.assetPath}. */
  assetPath: string;
  /** The file's own name, for the destination's link label. */
  assetName: string;
}

/**
 * One atom in the sidecar. `segment` carries the display identity
 * (including the optional `id`); `bytes` carries the image payload for
 * atoms whose bytes lived in the source card's `AtomBytesStore`, so the
 * sidecar is self-contained — a paste destination rehydrates the bytes
 * into its own store keyed by `segment.id` without any dependency on the
 * source card. Absent for non-image atoms (file / command / link / doc)
 * and for image atoms whose bytes had been evicted before the copy.
 */
export interface TugAtomsClipboardEntry {
  position: number;
  segment: AtomSegment;
  bytes?: AtomBytesEntry;
  /**
   * Absolute, canonical path of the file this atom stands for.
   *
   * A relative link means nothing without its document, and the absolute path
   * is the only spelling that survives a hop through the clipboard into a
   * surface with a different base — the prompt entry has a project directory,
   * but it is not the document the link was relative to. A destination uses it
   * to copy the bytes into its own asset base when it needs its own copy
   * ([P04]).
   *
   * This is also the *original* file, where `bytes.content` is a downsample.
   * A destination that is writing a file to disk must read from here, never
   * from `content`, or it stores a degraded copy that looks perfectly fine.
   */
  assetPath?: string;
  /** The file's own name, for the destination's link label. */
  assetName?: string;
}
