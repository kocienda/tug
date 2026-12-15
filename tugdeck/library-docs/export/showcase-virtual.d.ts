/**
 * The modules `showcasePlates()` (`showcase-plugins.ts`) serves to the
 * showcase plate page.
 */

declare module "virtual:showcase-plates" {
  import type { GalleryPiece } from "@/gallery-piece-mount";

  /** One page's plate module: its plate description, and the piece a live window holds (null for a still). */
  export interface ShowcasePlateModule {
    plate: unknown;
    piece: GalleryPiece | null;
  }

  /** Each page id under `library-docs/generated/`, to a loader of its own chunk. */
  export const PLATES: Record<string, () => Promise<ShowcasePlateModule>>;
}
