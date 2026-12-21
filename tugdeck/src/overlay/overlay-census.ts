/**
 * The transient-surface census: every module that draws above a page's
 * content — through the canvas overlay root (`use-canvas-overlay.ts`), or a
 * body's mirror of a surface the overlay draws (`surface-mirror.ts`) — and
 * the page it is drawn in ([B07], [B08]).
 *
 * Built by reading each surface's imports: what it reads decides where it can
 * live. A surface is drawn in one of three pages:
 *
 * - **overlay** — the page above every card. `self-hosted` when the overlay's
 *   own connection carries what it shows (tugcast broadcasts its CONTROL
 *   frames to every page); `relayed` when its truth stays in the shell and
 *   crosses as an overlay-scoped store or action (`bus/declarations/overlay.ts`).
 * - **card** — the card's own page, inside the card's own box: a popover, a
 *   menu or a tooltip a card raises over itself. Every page mounts its own
 *   canvas overlay root, so these never cross.
 * - **shell** — drawn by the shell. None is left: the shell's page goes
 *   beneath the cards, and the shell draws nothing over a card ([B08]).
 *
 * `infrastructure` marks the modules the surfaces are drawn through rather
 * than a surface. `__tests__/overlay-census.test.ts` holds this list to the
 * source: every importer is listed, and nothing listed for the overlay reads
 * a card's geometry.
 *
 * @module overlay/overlay-census
 */

export type SurfacePage = "overlay" | "card" | "shell";

export interface SurfaceCensusEntry {
  /** The module, under `tugdeck/src/`. */
  readonly module: string;
  readonly page: SurfacePage | "infrastructure";
  /** How an overlay surface gets what it shows; absent elsewhere. */
  readonly how?: "self-hosted" | "relayed";
  /** What decided it, read from the module's imports. */
  readonly why: string;
}

export const SURFACE_CENSUS: readonly SurfaceCensusEntry[] = [
  // ---- In the overlay ----
  {
    module: "components/chrome/version-gate.tsx",
    page: "overlay",
    how: "self-hosted",
    why: "An app-modal. Reads the host's version from the tugcast handshake, which the overlay's own connection makes.",
  },
  {
    module: "components/chrome/restore-gate.tsx",
    page: "overlay",
    how: "relayed",
    why: "An app-modal. Reads the restore fold, which only the shell can compute over every card: `overlay.restoreGate`.",
  },
  {
    module: "components/chrome/configure-tug.tsx",
    page: "overlay",
    how: "self-hosted",
    why: "An app-modal. Its auth, version, install and host-tools frames are tugcast broadcasts; the deck's work-card count is `deck.cards`, and its first session is `overlay.openFirstSession`.",
  },
  {
    module: "components/chrome/update-tug.tsx",
    page: "overlay",
    how: "relayed",
    why: "An app-modal. The host reports update state to the shell, which sends each snapshot on in order (`overlay.updateState`), beside the live-turn count (`overlay.liveTurns`); its asks go back as `overlay.updateAction`.",
  },
  {
    module: "components/chrome/update-pill.tsx",
    page: "overlay",
    how: "relayed",
    why: "The update notice. Shares one zoom rect with the wizard, so it is drawn in the wizard's page; reads the same relayed state.",
  },
  {
    module: "components/chrome/connection-pill.tsx",
    page: "overlay",
    how: "self-hosted",
    why: "The word about losing tugcast. Reads the overlay's own connection, because the relay from the shell is a tugcast feed and goes down with what it would report; its Try Now asks the host (`wireRetry`), not the shell.",
  },
  {
    module: "components/chrome/diagnostics-pill.tsx",
    page: "overlay",
    how: "self-hosted",
    why: "\"Diagnostics on\", for as long as the switch is. Reads the switch from the overlay's own bank over its DEFAULTS feed; its press asks the shell to reveal Settings → Diagnostics through the gate deck.",
  },
  {
    module: "components/chrome/zoom-rects.ts",
    page: "overlay",
    how: "relayed",
    why: "The pill's and the wizard's zoom between them, drawn in their page.",
  },
  {
    module: "components/tugways/tug-alert.tsx",
    page: "overlay",
    how: "relayed",
    why: "The shell's alerts (logout, Configure Tug…) are asked of the overlay (`overlay.alert`). A card's own alert stays in its page, which mounts its own provider.",
  },
  {
    module: "components/chrome/open-quickly-overlay.tsx",
    page: "overlay",
    how: "relayed",
    why: "The deck-global Open Quickly dialog. Its open state is the shell's (`overlay.openQuickly`) and so is the project it searches (`deck.frontmostProject`); it searches on the overlay's own connection, and its choice and its close go back (`overlay.openFile`, `overlay.closeOpenQuickly`).",
  },
  {
    module: "components/chrome/figure-bullseye-overlay.tsx",
    page: "overlay",
    how: "relayed",
    why: "A diagram bullseyed from a card, drawn over the whole deck at its natural width. The figure is the shell's (`overlay.figureBullseye`), asked by the page the target was pressed in (`overlay.showFigureBullseye`); the overlay draws it again from its spec, and its close goes back (`overlay.closeFigureBullseye`).",
  },
  {
    module: "components/chrome/workspace-name-dialog.tsx",
    page: "overlay",
    how: "relayed",
    why: "An app-modal. New and Duplicate Workspace ask the shell's question (`overlay.workspaceName`), and the name or the cancel goes back (`overlay.workspaceNameAnswer`).",
  },
  {
    module: "components/chrome/preview-overlay.tsx",
    page: "overlay",
    how: "relayed",
    why: "An app-modal. A card asks the shell for the preview of an image or a PDF (`overlay.openPreview`), the shell's question is drawn here over the whole window (`overlay.preview`), and closed-on-item or remove-item goes back (`overlay.previewAnswer`); Open in Tug asks the shell (`overlay.openFile`).",
  },
  {
    module: "components/chrome/zoom-readout.tsx",
    page: "overlay",
    how: "relayed",
    why: "The View › Zoom readout. The overlay applies the deck's zoom to its own root from `deck.facts` and raises the readout in the task that writes that transform.",
  },
  {
    module: "overlay/overlay-surface-drawer.ts",
    page: "overlay",
    how: "relayed",
    why: "A body's surface that escapes its card — the Z2 placard off its line, a sketch's reading beside its pane — drawn at the card's rest rect from `overlay.surfaces`, which the shell withdraws while the card moves.",
  },
  {
    module: "overlay/overlay-float-drawer.ts",
    page: "overlay",
    how: "relayed",
    why: "A body's float that must show whole past its card's edge — a cycle map tile's hover copy — drawn at the card's rest rect from `overlay.floats`, which the shell withdraws while the card moves.",
  },
  {
    module: "overlay/overlay-drawing.ts",
    page: "overlay",
    how: "relayed",
    why: "Draws the surfaces and a drag's indication (`overlay.indication`: zone, merge band, snap guides, ghost tab) into the overlay root, against stationary zones and the pointer.",
  },

  // ---- In the card's own page ----
  {
    module: "components/tugways/tug-popover.tsx",
    page: "card",
    why: "Raised by a control in a card, over that card, from the card's own canvas overlay root.",
  },
  {
    module: "lib/chart/chart-hover.ts",
    page: "card",
    why: "A chart mark's row of its table, in the tooltip's bubble, in the page that draws the chart.",
  },
  {
    module: "components/tugways/tug-tooltip.tsx",
    page: "card",
    why: "A control's tooltip, in the page that draws the control.",
  },
  {
    module: "components/tugways/tug-context-menu.tsx",
    page: "card",
    why: "A right-click menu, in the page the press landed in.",
  },
  {
    module: "components/tugways/tug-editor-context-menu.tsx",
    page: "card",
    why: "The editor's right-click menu, in the editor's page.",
  },
  {
    module: "components/tugways/tug-combo-box.tsx",
    page: "card",
    why: "A field's list, under the field, in the field's page.",
  },
  {
    module: "components/tugways/cycle-surface/cycle-map.tsx",
    page: "card",
    why: "A map tile's hover copy, over the tile, in the map's page.",
  },
  {
    module: "components/chrome/emblem-picker-host.tsx",
    page: "card",
    why: "The emblem picker, where Change Emblem… was chosen, in the page whose menu offered it.",
  },
  {
    module: "components/tugways/tug-popup-menu.tsx",
    page: "card",
    why: "A popup button's menu, in the button's page.",
  },
  {
    module: "components/tugways/tug-text-editor/completion-overlay.tsx",
    page: "card",
    why: "The editor's completion menus, in the editor's page.",
  },
  {
    module: "components/tugways/find-wrap-overlay.tsx",
    page: "card",
    why: "The Session card's Find wrap indicator, centred over that card's page.",
  },
  {
    module: "components/chrome/modal-input-dialog.tsx",
    page: "card",
    why: "A dialog the page that raises it draws. The shell raises one, Open Quickly, which is listed under the shell.",
  },
  {
    module: "components/tugways/cards/session-card-telemetry-renderers.tsx",
    page: "card",
    why: "The card's half of a surface the overlay draws for it (`getSurfaceHost`): rendered here, hidden, and mirrored.",
  },
  {
    module: "components/tugways/cycle-surface/cycle-sketch.tsx",
    page: "card",
    why: "The card's half of a sketch's reading the overlay draws beside its pane (`getSurfaceHost`): rendered here, hidden, and mirrored.",
  },

  // ---- What surfaces are drawn through ----
  { module: "components/chrome/canvas-overlay-root.tsx", page: "infrastructure", why: "Every page's portal root." },
  { module: "lib/use-canvas-overlay.ts", page: "infrastructure", why: "The portal root's hook." },
  { module: "lib/canvas-overlay-registry.ts", page: "infrastructure", why: "The portal root's registry." },
  { module: "components/tugways/use-focus-trap.tsx", page: "infrastructure", why: "Traps focus inside a surface drawn in the root." },
  { module: "components/tugways/tug-modal-panel.tsx", page: "infrastructure", why: "The app-modals' shared shell: each one portals into the root through it." },
  { module: "components/chrome/app-gates.tsx", page: "infrastructure", why: "Stands the top edge's notices (connection, update, Diagnostics) in one row and portals that row into the root; each notice is listed above." },
  { module: "components/tugways/responder-chain-provider.tsx", page: "infrastructure", why: "Reads the root to keep the responder chain on a drawn surface." },
  { module: "lib/surface-mirror.ts", page: "infrastructure", why: "A body's mirror of a surface the overlay draws: its markup, line and anchor, published as `card.surface`." },
  { module: "body/body-main.ts", page: "infrastructure", why: "A body gone dormant withholds its mirror's surface, and draws it again when it wakes." },
];
