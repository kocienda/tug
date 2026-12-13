/**
 * The two elements a pane lends the content it hosts, as React contexts.
 *
 * Library surfaces that attach inside a pane — a sheet, a banner, a scrim, a
 * tooltip layer — read where to portal from these. The pane chrome provides
 * them; the library defines them here, so a primitive reads a slot the pane
 * fills rather than importing the pane. `CardHost` re-bridges the portal
 * element for card content outside the `TugPane` tree, beside
 * {@link CardIdContext} (`lib/card-id-context.ts`).
 *
 * @module lib/pane-portal-context
 */

import { createContext } from "react";

/**
 * React context: the pane frame's root element (`HTMLDivElement`, the
 * `.tug-pane-chrome` host). Sheet and tooltip layers portal here so overlays attach
 * inside the pane's chrome. Card content outside the `TugPane` tree
 * (e.g. `CardHost`) re-bridges this via `pane-root-registry`.
 */
export const TugPanePortalContext = createContext<HTMLDivElement | null>(null);

/**
 * React context: the pane frame element (`HTMLDivElement`, the `.tug-pane`
 * outer frame, parent of the chrome). Pane-modal surfaces (`TugSheet`,
 * future modal-class surfaces) portal into this element so their panel
 * moves with the pane through drags, resizes and slot reflows with no
 * applier of its own [D19, D20]. Paint ORDER against peer panes is a
 * separate question and the frame answers it the other way: while a
 * pane-modal surface is up the frame wears `data-sheet-open` and is
 * lifted above every peer (`tug-pane.css`), because a surface the user
 * is being asked to answer should not be partly under a neighbour.
 * `tuglaws/pane-model.md` carries the argument.
 *
 * The frame's `position: absolute` + inline `z-index` makes it its own
 * stacking context. The frame has `overflow: visible` (default) so a
 * panel whose natural height exceeds the chrome's body can extend into
 * the canvas grid below, and past the frame's own edges in either
 * direction — which is what the ban on `overflow`/`transform`/`contain`
 * in `tug-pane.css` exists to keep possible.
 *
 * Standalone consumers (gallery preview, tests rendered without a
 * `TugPane` ancestor) read `null` and fall back to `document.body` —
 * same shape as `useCanvasOverlay`'s null fallback. Production code
 * always renders pane-modal surfaces inside a `TugPane`.
 */
export const TugPaneFrameContext = createContext<HTMLDivElement | null>(null);
