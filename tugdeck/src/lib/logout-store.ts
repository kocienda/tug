/**
 * logout-store — asking for Log Out.
 *
 * Log Out is asked, run and reported inside Configure Tug's AI sections, so a
 * request for it opens that panel on its AI group. The Tug menu's Log Out…,
 * the palette's and a Session card's `/logout` all make this one request. It
 * passes no gate: opening the panel to look stops nothing, and turns are
 * stopped only when the user confirms in the section
 * (`components/chrome/use-claude-logout.ts`).
 *
 * A card's body has no panel to open, so a request made in one is the shell's
 * `app.logout`.
 *
 * @module lib/logout-store
 */

import { appLogout } from "../bus/declarations/verbs";
import { page } from "../bus/page";
import { appModalStore } from "./app-modal-store";
import { openConfigureTugOnDemand } from "./configure-tug-request-store";
import { getConnection } from "./connection-singleton";

/** Open Configure Tug where logging out is asked. */
export function requestLogout(): void {
  if (page.isBody) {
    appLogout.dispatch({});
    return;
  }
  // Two app-modals never stack. The menu item is dark for the same span
  // (`command-registry.ts`), so this is only for a door that is not a menu.
  if (appModalStore.isOpenFor("update-tug")) return;
  // The launch's reading of Claude Code may be days old, and the panel is
  // about to show it.
  getConnection()?.sendControlFrame("check_claude_version");
  openConfigureTugOnDemand("ai");
}
