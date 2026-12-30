/**
 * Every stylesheet the overlay's drawn copy of a body surface is written
 * against.
 *
 * The overlay draws the Z2 placard from the body's markup
 * (`overlay-surface-drawer.ts`), not by rendering its components, so nothing
 * the components import reaches this page on its own. Whatever the placard can
 * mount — the ARC head's lifecycle block, a step fraction, an atom — is styled
 * here or not at all: a copy whose stylesheet is missing draws as bare text,
 * and only in the overlay, while the hidden original in the body looks right.
 *
 * The list is the CSS closure of the modules whose surfaces the overlay
 * draws, `session-card-telemetry-renderers.tsx` (the Z2 placard) and then
 * `cycle-surface/cycle-sketch.tsx` (a sketch's reading beside a sidebar
 * card), and `cycle-surface/cycle-map.tsx` (a tile's hover copy, the card's
 * float), each in import-graph order so the cascade matches the body page's.
 * It is not hand-picked: the four files it replaced were, and the ARC head's
 * block drew unstyled for it.
 * `__tests__/overlay-surface-styles.test.ts` walks the closure and fails on
 * any stylesheet it reaches that is not imported here.
 *
 * @module overlay/overlay-surface-styles
 */

import "../components/tugways/cards/session-card-telemetry-renderers.css";
import "../components/tugways/tug-linear-gauge.css";
import "../components/tugways/tug-arc-gauge.css";
import "../components/tugways/tug-pane.css";
import "../components/tugways/tug-tabs.css";
import "../components/chrome/pane-tab-bar.css";
import "../components/tugways/internal/tug-button.css";
import "../components/tugways/tug-menu.css";
import "../components/tugways/tug-key-sink.css";
import "../components/tugways/internal/tug-stable-overlay.css";
import "../components/tugways/tug-tooltip.css";
import "../components/tugways/tug-confirm-popover.css";
import "../components/tugways/tug-popover.css";
import "../components/tugways/tug-label.css";
import "../components/tugways/tug-editor-context-menu.css";
import "../components/tugways/tug-push-button.css";
import "../components/tugways/tug-alert.css";
import "../components/tugways/tug-modal-panel.css";
import "../components/tugways/tug-sheet-actions.css";
import "../components/chrome/masthead-frame.css";
import "../components/tugways/cards/session-masthead.css";
import "../components/tugways/tug-popup-list.css";
import "../components/tugways/tug-inline-markdown.css";
import "../components/tugways/cards/session-activity-card.css";
import "../components/tugways/tug-sparkline.css";
import "../components/tugways/body-kinds/affordances/block-actions-cluster.css";
import "../components/tugways/body-kinds/affordances/body-kind-strip.css";
import "../components/tugways/cards/beat-text.css";
import "../components/tugways/tug-atom-ref.css";
import "../components/tugways/cards/entity-tips.css";
import "../components/tugways/tug-badge.css";
import "../components/tugways/tug-status-mark.css";
import "../components/tugways/cards/session-identity.css";
import "../components/tugways/cards/session-name-editor.css";
import "../components/tugways/tug-input.css";
import "../components/tugways/tug-filter-field.css";
import "../components/tugways/internal/tug-progress-pulsing-dot.css";
import "../components/tugways/tug-progress-indicator.css";
import "../components/tugways/internal/tug-progress-ring.css";
import "../components/tugways/internal/tug-progress-bar.css";
import "../components/tugways/tug-middle-cut.css";
import "../components/tugways/internal/tug-progress-pie.css";
import "../components/tugways/internal/tug-progress-spinner.css";
import "../components/tugways/internal/tug-progress-wave.css";
import "../components/tugways/tug-progress-figure.css";
import "../components/tugways/cards/session-identity-row.css";
import "../components/tugways/tug-markdown-block.css";
import "../lib/markdown/enhance-arc-statement.css";
import "../lib/markdown/enhance-prompt-offer.css";
import "../components/tugways/body-kinds/chart-block.css";
import "../components/tugways/tug-bulletin.css";
import "../components/tugways/cards/chart-ref-report.css";
import "../components/tugways/use-read-only-text-surface.css";
import "../components/tugways/tug-commit-atom.css";
import "../components/arcs/arc-lifecycle-mark.css";
import "../components/tugways/tug-state-mark.css";
import "../components/arcs/arc-phase-mark.css";
import "../components/tugways/tug-arc-track.css";
import "../components/tugways/tug-step-fraction.css";
import "../components/tugways/tug-session-row.css";
import "../components/tugways/tug-list-row.css";
import "../components/tugways/internal/tug-activity-line.css";
import "../components/tugways/tug-path.css";
import "../components/chrome/card-masthead.css";
import "../components/tugways/cards/commit-presentation.css";
import "../components/tugways/tug-commit-sha-text.css";
import "../components/tugways/tug-markdown-text.css";
import "../components/tugways/cards/session-changes/changes-list.css";
import "../components/tugways/tug-checkbox.css";
import "../components/tugways/body-kinds/diff-block.css";
import "../components/tugways/body-kinds/cue.css";
import "../components/tugways/tug-segmented-control.css";
import "../components/tugways/internal/tug-group-utils.css";
import "../components/tugways/blocks/block-chrome.css";
import "../components/tugways/blocks/block-header.css";
import "../components/tugways/chrome/session-caution-badge.css";
import "../components/tugways/blocks/block-strip.css";
import "../components/tugways/blocks/block-notice.css";
import "../components/tugways/tug-meta-run.css";
import "../components/tugways/tug-section-label.css";
import "../components/tugways/tug-key-value-row.css";
import "../components/tugways/tug-disclosure.css";
import "../components/tugways/tug-pressable.css";
import "../components/tugways/tug-fold-header.css";
import "../components/tugways/cards/commit-masthead.css";
import "../components/chrome/card-slot-badge.css";
import "../components/tugways/tug-slot.css";
import "../components/tugways/tug-slot-layout.css";
import "../components/tugways/tug-slot-badge.css";
import "../components/tugways/tug-rail-card-shell.css";
import "../components/tugways/tug-block-drop-caret.css";
import "../components/tugways/cards/compaction-progress-sheet.css";
import "../components/tugways/tug-icon-button.css";
import "../components/tugways/cards/session-placard.css";
import "../components/tugways/cards/session-arc-shade.css";
import "../components/tugways/cards/session-telemetry-cell.css";
import "../components/tugways/cards/side-question-overlay.css";
import "../components/tugways/cards/session-card-telemetry-popovers.css";
import "../components/tugways/tug-transcript-entry.css";
import "../components/arcs/arc-step-list.css";
import "../components/arcs/arc-verb-row.css";
import "../components/arcs/reaudit-rows.css";
import "../components/tugways/tug-list-view.css";
import "../components/arcs/arc-lifecycle-block.css";
import "../components/arcs/arc-lifecycle-line.css";
import "../components/tugways/tug-arc-atom.css";
import "../components/arcs/arc-callsign.css";
import "../components/tugways/tug-callsign.css";
import "../components/tugways/cycle-surface/cycle-surface.css";
import "../components/tugways/cycle-surface/cycle-rail-emblem.css";
import "../components/tugways/cycle-surface/cycle-sketch.css";
import "../components/tugways/tug-state-line.css";
import "../components/tugways/tug-seal.css";
import "../components/tugways/cycle-surface/cycle-map.css";
import "../components/tugways/cycle-surface/cycle-waits.css";
import "../components/tugways/cards/file-preview-sheet.css";
