/**
 * What stands in a live plate's window, and the menu that themes it.
 *
 * A `piece` window holds whatever its caller draws for the page: the plate
 * takes a `renderPiece` from outside, so this module never loads the
 * gallery's registrations and a bundle carrying one plate carries one piece.
 * The sample page draws a registered gallery page (`plate-sample.tsx`); the
 * showcase export draws the one piece its chunk carries. Either stands in a
 * `PieceStage`, on its theme's surface: the window wears the theme and the
 * paper does not. A `picture` window shows the still.
 *
 * **The theme menu changes only the window.** The deck's themes are
 * document-wide — one sheet of tokens on `body` — and the plate's paper,
 * words and leaders read only the folio's inks, so putting a theme on
 * screen changes the component and nothing around it. The menu reads which
 * theme is on screen through `useSyncExternalStore` ([L02]) and asks for
 * another with `applyTheme`, so the theme provider stays the one owner of
 * that state.
 */

import React, { useId, useSyncExternalStore } from "react";

import { SHIPPED_THEME_NAMES } from "@/action-dispatch";
import { applyTheme, getOnScreenTheme, subscribeOnScreenTheme } from "@/contexts/theme-provider";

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

/** The stage a live piece stands on: its theme's surface, named by the page it holds. */
export function PieceStage({ page, children }: { page: string; children: React.ReactNode }) {
  return (
    <div className="folio-plate-stage" data-slot="folio-plate-stage" data-page={page}>
      {children}
    </div>
  );
}

/** What stands in the window: the live piece its caller draws, or the still picture. */
export function PlateWindowContent({
  window: win,
  renderPiece,
}: {
  window: PlateWindow;
  renderPiece: (page: string) => React.ReactNode;
}) {
  if (win.piece) return <>{renderPiece(win.piece.page)}</>;
  if (win.picture) return <img className="folio-plate-picture" src={win.picture} alt={win.caption} />;
  return null;
}
