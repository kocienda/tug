/**
 * Mounting a registered Component Gallery page outside the deck.
 *
 * Two pages mount gallery pages this way: the standalone gallery
 * (`gallery-standalone.tsx`), one page to a browser tab, and the live
 * plate's sample page (`library-docs/live-plate/plate-sample.tsx`), one page
 * in a plate's window. Both read the gallery's own registrations from the
 * card registry after `registerGalleryCards` runs; none is rewritten for
 * them.
 *
 * This module is the registry's half. It turns a registration into a
 * `GalleryPiece` and hands it to `PieceMount` (`gallery-piece-mount.tsx`),
 * which holds the providers, the deck stub and the card frame and never
 * reads the registry — so a bundle that needs one piece can mount it
 * without this module, and without every other gallery page.
 *
 * @module gallery-mount
 */

import React from "react";
import { getAllRegistrations, getRegistration } from "./card-registry";
import { registerGalleryCards } from "./components/tugways/cards/gallery-registrations";
import {
  PieceMount,
  type GalleryFrameFit,
  type GalleryPiece,
  type GalleryStandalonePage,
  type GalleryStandaloneReadings,
} from "./gallery-piece-mount";

export type { GalleryFrameFit, GalleryStandalonePage, GalleryStandaloneReadings };

// ---------------------------------------------------------------------------
// The pages
// ---------------------------------------------------------------------------

let registered: GalleryStandalonePage[] | null = null;

/** Register the gallery, once, and return its pages: the registrations it added. */
export function galleryPages(): GalleryStandalonePage[] {
  if (registered !== null) return registered;
  const before = new Set(getAllRegistrations().keys());
  registerGalleryCards();
  const pages: GalleryStandalonePage[] = [];
  for (const [componentId, registration] of getAllRegistrations()) {
    if (before.has(componentId)) continue;
    pages.push({
      componentId,
      title: registration.defaultMeta.title,
      category: registration.category?.label ?? "",
    });
  }
  pages.sort((a, b) => a.category.localeCompare(b.category) || a.title.localeCompare(b.title));
  registered = pages;
  return pages;
}

// ---------------------------------------------------------------------------
// The mount
// ---------------------------------------------------------------------------

/** A registered gallery page under the providers it needs, in its card frame. */
export function GalleryMount({
  componentId,
  readings,
  fit = "preferred",
}: {
  componentId: string;
  readings: GalleryStandaloneReadings;
  fit?: GalleryFrameFit;
}): React.ReactElement {
  const piece = React.useMemo<GalleryPiece>(() => {
    const registration = getRegistration(componentId)!;
    return {
      componentId,
      render: registration.contentFactory,
      size: registration.sizePolicy?.preferred ?? { width: 640, height: 520 },
    };
  }, [componentId]);
  return <PieceMount piece={piece} readings={readings} fit={fit} />;
}
