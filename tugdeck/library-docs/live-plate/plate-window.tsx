/**
 * What stands in a live plate's window, and the menu that themes it.
 *
 * A `piece` window mounts one Component Gallery page under the providers
 * the standalone gallery uses (`src/gallery-mount.tsx`), on its theme's
 * surface: the window wears the theme and the paper does not. A `picture`
 * window shows the still.
 *
 * **The theme menu changes only the window.** The deck's themes are
 * document-wide — one sheet of tokens on `body` — and the plate's paper,
 * words and leaders read only the folio's inks, so putting a theme on
 * screen changes the component and nothing around it. The menu reads which
 * theme is on screen through `useSyncExternalStore` ([L02]) and asks for
 * another with `applyTheme`, so the theme provider stays the one owner of
 * that state.
 */

import React, { useId, useMemo, useSyncExternalStore } from "react";

import { SHIPPED_THEME_NAMES } from "@/action-dispatch";
import { applyTheme, getOnScreenTheme, subscribeOnScreenTheme } from "@/contexts/theme-provider";
import { GalleryMount, galleryPages, type GalleryStandaloneReadings } from "@/gallery-mount";

import type { PlateWindow } from "./plate";

/** A native menu of the shipped themes, in the key voice, naming the one on screen. */
export function PlateThemeMenu() {
  const id = useId();
  // The server snapshot is the same read, so the plate's HTML can be drawn before any script runs.
  const onScreen = useSyncExternalStore(subscribeOnScreenTheme, getOnScreenTheme, getOnScreenTheme);
  return (
    <span className="folio-plate-theme">
      <label className="folio-voice-key" htmlFor={id}>
        Theme
      </label>
      <select
        id={id}
        className="folio-plate-theme-menu folio-voice-param"
        value={onScreen}
        onChange={(event) => void applyTheme(event.target.value)}
      >
        {SHIPPED_THEME_NAMES.map((name) => (
          <option key={name} value={name}>
            {name}
          </option>
        ))}
      </select>
    </span>
  );
}

/** A gallery page, mounted live on its theme's surface. */
function LivePiece({ page }: { page: string }) {
  const known = useMemo(() => galleryPages().some((p) => p.componentId === page), [page]);
  const readings = useMemo<GalleryStandaloneReadings>(
    () => ({ pages: galleryPages(), page, mounted: false, error: null, deckAsked: [] }),
    [page],
  );
  if (!known) {
    return (
      <p role="alert" className="folio-voice-statement">
        No gallery page is called {page}
      </p>
    );
  }
  return (
    <div className="folio-plate-stage" data-slot="folio-plate-stage" data-page={page}>
      <GalleryMount componentId={page} readings={readings} fit="width" />
    </div>
  );
}

/** What stands in the window: the live piece, or the still picture. */
export function PlateWindowContent({ window: win }: { window: PlateWindow }) {
  if (win.piece) return <LivePiece page={win.piece.page} />;
  if (win.picture) return <img className="folio-plate-picture" src={win.picture} alt={win.caption} />;
  return null;
}
