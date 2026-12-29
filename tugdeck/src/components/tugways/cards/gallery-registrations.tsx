/**
 * Gallery card registrations.
 *
 * Registers every Component Gallery card in the global card registry, and
 * exports GALLERY_DEFAULT_CARDS plus a few small adapter components.
 *
 * ## What belongs here
 *
 * One thing: an **exemplary demo of an established `Tug*` component** — a card
 * that shows proper usage and the range of the component's API, and is meant to
 * be browsed as documentation. That is the whole membership test.
 *
 * Plus the **demos**, listed under their own "Demos" heading apart from the
 * component pages: the instruments (the theme-accessibility audit, the
 * scale-and-timing bench, the motion bench), the hand-run views of a mechanism
 * nothing else shows (state preservation), and the
 * feature surfaces app-tests drive (the prompt entry, chart recipes, the JSON
 * tree). A demo stays only while it is the one place its subject is seen by
 * hand; one whose mechanism has tests and real consumers goes.
 *
 * ## What does not
 *
 * - A **mockup** — an exploratory surface, a layout idea, a settled
 *   reference that began as one. Those live in `tugdeck/src/mockups/`, which has
 *   its own registry, its own `mk-*` layout vocabulary, and its own door onto
 *   the deck. See `mockups/README.md`.
 * - An **app-test fixture** — a card whose only consumer is the test harness.
 *   Those live in `tugdeck/src/fixtures/`, are all `hidden`, and are reachable
 *   only through `seedDeckState`.
 *
 * The gallery used to hold all three, which is how it came to contain cards no
 * human could browse to and cards that documented nothing. `card-taxonomy.test.ts`
 * now enforces the split: no registration in this file may be `hidden`, because
 * a hidden demo is a contradiction in terms.
 *
 * **Authoritative references:**
 * - [D01] Seven separate componentIds for gallery sections
 * - [D08] Normal tabs: each section is a distinct componentId
 * - [D09] Every registration has a contentFactory
 * - [D06] Gallery palette tab follows existing gallery card pattern
 *
 * @module components/tugways/cards/gallery-registrations
 */

import React, { useId, useState } from "react";
import { Star } from "lucide-react";
import { registerCard, type CardSizePolicy } from "@/card-registry";
import { TugPopupButton } from "@/components/tugways/tug-popup-button";
import type { TugPopupButtonItem } from "@/components/tugways/tug-popup-button";
import { useResponderForm } from "@/components/tugways/use-responder-form";
import type { CardState } from "@/layout-tree";
import { GalleryBadge } from "./gallery-badge";
import { GalleryPushButton } from "./gallery-push-button";
import { GalleryScaleTiming } from "./gallery-scale-timing";
import { GalleryInput } from "./gallery-input";
import { GalleryFileChooser } from "./gallery-file-chooser";
import { GalleryLabel } from "./gallery-label";
import { GalleryCheckbox } from "./gallery-checkbox";
import { GallerySwitch } from "./gallery-switch";
import { GalleryThemeAccessibility } from "./gallery-theme-accessibility";
import { GalleryPopupButton } from "./gallery-popup-button";
import { GalleryIconButton } from "./gallery-icon-button";
import { GallerySlider } from "./gallery-slider";
import { GalleryValueInput } from "./gallery-value-input";
import { GalleryRadioGroup } from "./gallery-radio-group";
import { GalleryConfirmPopover } from "./gallery-confirm-popover";
import { GalleryContextMenu } from "./gallery-context-menu";
import { GalleryPopover } from "./gallery-popover";
import { GalleryBox } from "./gallery-box";
import { GallerySeparator } from "./gallery-separator";
import { GalleryAccordion } from "./gallery-accordion";
import { GalleryTooltip } from "./gallery-tooltip";
import { GalleryBanner } from "./gallery-banner";
import { GalleryCardBanner } from "./gallery-card-banner";
import { GalleryAlert } from "./gallery-alert";
import { GalleryTugDialogButton } from "./gallery-tug-dialog-button";
import { GallerySheet } from "./gallery-sheet";
import { GalleryBulletin } from "./gallery-bulletin";
import { GalleryPaneBulletin } from "./gallery-pane-bulletin";
import { GalleryTugListView } from "./gallery-tug-list-view";
import { GalleryListViewFilter } from "./gallery-list-view-filter";
import { GalleryTugListRow } from "./gallery-tug-list-row";
import { GalleryTranscriptEntry } from "./gallery-transcript-entry";
import { GalleryAtom } from "./gallery-atom";
import { GalleryPromptEntry } from "./gallery-prompt-entry";
import { GalleryTextEditor } from "./gallery-text-editor";
import { GalleryStatePreservation } from "./gallery-state-preservation";
import { GalleryJsonTreeBlock } from "./gallery-json-tree-block";
import { GalleryChartRecipes } from "./gallery-chart-recipes";
import { GalleryTugLinearGauge } from "./gallery-tug-linear-gauge";
import { GalleryTugArcGauge } from "./gallery-tug-arc-gauge";
import { GalleryTugProgressIndicator } from "./gallery-tug-progress-indicator";
import { GalleryTugStateLine } from "./gallery-tug-state-line";
import { GalleryTugChip } from "./gallery-tug-chip";
import { GalleryTugKeyValueRow } from "./gallery-tug-key-value-row";
import { GalleryTugNamedIcon } from "./gallery-tug-named-icon";
import { GalleryTugDisclosure } from "./gallery-tug-disclosure";
import { GalleryTugTabs } from "./gallery-tug-tabs";
import { GalleryTugPressable } from "./gallery-tug-pressable";
import { GalleryTugFoldHeader } from "./gallery-tug-fold-header";
import { GalleryTugSettingsGroup } from "./gallery-tug-settings-group";
import { GalleryTugPopupMenu } from "./gallery-tug-popup-menu";
import { GalleryTugSegmentedControl } from "./gallery-tug-segmented-control";
import { GalleryTugSegmentedBadge } from "./gallery-tug-segmented-badge";
import { GalleryTugArcTrack } from "./gallery-tug-arc-track";
import { GalleryTugBlockFoldCue } from "./gallery-tug-block-fold-cue";
import { GalleryTugSessionRow } from "./gallery-tug-session-row";
import { GalleryTugComposerAccessories } from "./gallery-tug-composer-accessories";
import { GalleryTugRailCardShell } from "./gallery-tug-rail-card-shell";
import { GalleryTugCommitShaText } from "./gallery-tug-commit-sha-text";
import { GalleryTugComboBox } from "./gallery-tug-combo-box";
import { GalleryTugMarkdownBlock } from "./gallery-tug-markdown-block";
import { GalleryMotionBench } from "./gallery-motion-bench";
import { GalleryTugAlertSheet } from "./gallery-tug-alert-sheet";
import { GalleryTugAtomRef } from "./gallery-tug-atom-ref";
import { GalleryTugCodeView } from "./gallery-tug-code-view";
import { GalleryTugSlotBadge } from "./gallery-tug-slot-badge";
import { GalleryTugEditorContextMenu } from "./gallery-tug-editor-context-menu";
import { GalleryTugEntryShell } from "./gallery-tug-entry-shell";
import { GalleryTugFindBar } from "./gallery-tug-find-bar";
import { GalleryTugIcons } from "./gallery-tug-icons";
import { GalleryTugInlineAlert } from "./gallery-tug-inline-alert";
import { GalleryTugInlineMarkdown } from "./gallery-tug-inline-markdown";
import { GalleryTugJumpToBottomButton } from "./gallery-tug-jump-to-bottom-button";
import { GalleryTugLink } from "./gallery-tug-link";
import { GalleryTugMarkdownText } from "./gallery-tug-markdown-text";
import { GalleryTugMessageEditor } from "./gallery-tug-message-editor";
import { GalleryTugMetaRun } from "./gallery-tug-meta-run";
import { GalleryTugSeal } from "./gallery-tug-seal";
import { GalleryTugCallsign } from "./gallery-tug-callsign";
import { GalleryTugEdgePill } from "./gallery-tug-edge-pill";
import { GalleryTugPath } from "./gallery-tug-path";
import { GalleryTugPopupList } from "./gallery-tug-popup-list";
import { GalleryTugQuietLine } from "./gallery-tug-quiet-line";
import { GalleryTugStateMark } from "./gallery-tug-state-mark";
import { GalleryTugProgressFigure } from "./gallery-tug-progress-figure";
import { GalleryTugSectionLabel } from "./gallery-tug-section-label";
import { GalleryTugSectionFrame } from "./gallery-tug-section-frame";
import { GalleryTugSectionGroup } from "./gallery-tug-section-group";
import { GalleryTugSheetScaffold } from "./gallery-tug-sheet-scaffold";
import { GalleryTugSheetActions } from "./gallery-tug-sheet-actions";
import { GalleryTugSheetHeader } from "./gallery-tug-sheet-header";
import { GalleryTugModalPanel } from "./gallery-tug-modal-panel";
import { GalleryTugWizard } from "./gallery-tug-wizard";
import { GalleryTugSlotLayout } from "./gallery-tug-slot-layout";
import { GalleryTugSlot } from "./gallery-tug-slot";
import { GalleryTugSparkline } from "./gallery-tug-sparkline";
import { GalleryTugSpriteIcon } from "./gallery-tug-sprite-icon";
import { GalleryTugStatusMark } from "./gallery-tug-status-mark";
import { GalleryTugStepFraction } from "./gallery-tug-step-fraction";
import { GalleryTugStepRow } from "./gallery-tug-step-row";
import { GalleryTugTextCardEditor } from "./gallery-tug-text-card-editor";
import "./gallery.css";
import { TUG_ACTIONS } from "../action-vocabulary";
import { TugLabel } from "@/components/tugways/tug-label";

// ---------------------------------------------------------------------------
// GALLERY_DEFAULT_CARDS
// ---------------------------------------------------------------------------

/**
 * Default card templates for the gallery host stack.
 *
 * Only `gallery-buttons` uses these — passed as `defaultCards` so that
 * `addCard("gallery-buttons")` creates a starter stack with one card from
 * each of the first four `+` menu groups (Buttons, Text Input & Display,
 * Selection, Overlays). The remaining component demos are still discoverable
 * via the `+` type picker. Template `id` values are placeholders:
 * `DeckManager.addCard` replaces them with fresh UUIDs.
 */
export const GALLERY_DEFAULT_CARDS: readonly CardState[] = [
  { id: "template", componentId: "gallery-buttons",  title: "TugPushButton", closable: true },
  { id: "template", componentId: "gallery-input",    title: "TugInput",      closable: true },
  { id: "template", componentId: "gallery-checkbox", title: "TugCheckbox",   closable: true },
  { id: "template", componentId: "gallery-popover",  title: "TugPopover",    closable: true },
];

// ---------------------------------------------------------------------------
// TugPopupButtonDemo
// ---------------------------------------------------------------------------

/** Sample items for the TugPopupButton gallery demo. Module-scope to avoid recreation. */
const DEMO_POPUP_BUTTON_ITEMS: TugPopupButtonItem<string>[] = [
  { action: TUG_ACTIONS.SET_VALUE, value: "option-alpha", label: "Alpha",            icon: <Star size={12} /> },
  { action: TUG_ACTIONS.SET_VALUE, value: "option-beta",  label: "Beta",             icon: <Star size={12} /> },
  { action: TUG_ACTIONS.SET_VALUE, value: "option-gamma", label: "Gamma (disabled)", disabled: true },
];

/**
 * TugPopupButtonDemo -- standalone TugPopupButton demo.
 *
 * Renders a TugPopupButton with sample items. Selecting an item updates status text.
 */
export function TugPopupButtonDemo() {
  const [lastSelected, setLastSelected] = useState<string | null>(null);
  const popupId = useId();
  const { ResponderScope, responderRef } = useResponderForm({
    setValueString: {
      [popupId]: setLastSelected,
    },
  });

  return (
    <ResponderScope>
    <div
      className="cg-popup-button-demo"
      ref={responderRef as (el: HTMLDivElement | null) => void}
    >
      <TugPopupButton
        label="Open Menu"
        size="sm"
        senderId={popupId}
        items={DEMO_POPUP_BUTTON_ITEMS}
      />
      {lastSelected !== null && (
        <TugLabel size="2xs" volume="calm">{`Selected: ${lastSelected}`}</TugLabel>
      )}
    </div>
    </ResponderScope>
  );
}

// ---------------------------------------------------------------------------
// registerGalleryCards
// ---------------------------------------------------------------------------

/**
 * Register all gallery card types in the global card registry.
 *
// ---------------------------------------------------------------------------
// Gallery size policies
// ---------------------------------------------------------------------------

/** Component Gallery (multi-tab entry point): large enough to show content. */
const GALLERY_ENTRY_SIZE: CardSizePolicy = {
  min: { width: 450, height: 350 },
  preferred: { width: 900, height: 1000 },
};

/** Standard gallery component card (most variant grids, form demos). */
const GALLERY_COMPONENT_SIZE: CardSizePolicy = {
  min: { width: 300, height: 250 },
  preferred: { width: 500, height: 400 },
};

/** Complex gallery cards (palette, theme generator, animator, markdown, sheet). */
const GALLERY_COMPLEX_SIZE: CardSizePolicy = {
  min: { width: 400, height: 350 },
  preferred: { width: 640, height: 520 },
};

/**
 * Must be called before `DeckManager.addCard("gallery-buttons")` is invoked.
 * In `main.tsx`, call this before constructing the DeckManager.
 *
 * Each gallery card type:
 * - `family: "maker"` -- appears only in maker-family type pickers
 * - `acceptsFamilies: ["maker"]` -- type picker shows only maker cards
 * - `closable: true` -- gallery cards can be closed and re-added via [+]
 *
 * Only `gallery-buttons` has `defaultCards` and `defaultTitle`:
 * - `defaultCards: GALLERY_DEFAULT_CARDS` -- seeds the gallery stack with one
 *    card from each of the first four `+` menu groups
 * - `defaultTitle: "Component Gallery"` -- card header prefix
 *
 * **Authoritative reference:** (#s03-gallery-registrations), [D06]
 */
/**
 * Category declarations for the [+] type picker. Each gallery card
 * registration passes one of these as its `category` field. `PaneTabBar`
 * sorts sections by label and items within each section by label, so
 * declaration order here has no effect on menu placement.
 */
const CATEGORIES = {
  buttons: { label: "Buttons", icon: "MousePointerClick" },
  dataViews: { label: "Data Views", icon: "List" },
  demos: { label: "Demos", icon: "FlaskConical" },
  feedback: { label: "Feedback & Status", icon: "Activity" },
  layout: { label: "Layout & Structure", icon: "Box" },
  overlays: { label: "Overlays", icon: "MessageSquareMore" },
  selection: { label: "Selection", icon: "CheckSquare" },
  textInput: { label: "Text Input", icon: "TextCursorInput" },
} as const;

export function registerGalleryCards(): void {

  // ===========================================================================
  // Demos — instruments, hand-run views of a mechanism, and the feature
  // surfaces app-tests drive. Not component pages.
  // ===========================================================================

  registerCard({
    componentId: "gallery-scale-timing",
    contentFactory: (_cardId) => <GalleryScaleTiming />,
    defaultMeta: { title: "Scale & Timing", icon: "SlidersHorizontal", closable: true },
    family: "maker",
    acceptsFamilies: ["maker"],
    sizePolicy: GALLERY_COMPONENT_SIZE,
    category: CATEGORIES.demos,
  });

  registerCard({
    componentId: "gallery-theme-accessibility",
    contentFactory: (_cardId) => <GalleryThemeAccessibility />,
    defaultMeta: { title: "Theme Accessibility", icon: "Paintbrush", closable: true },
    family: "maker",
    acceptsFamilies: ["maker"],
    sizePolicy: GALLERY_COMPLEX_SIZE,
    category: CATEGORIES.demos,
  });

  // Canonical manual-verification card for the Component State
  // Preservation Protocol ([D13], [A9]). Every component that opts in
  // should land a new section here so reload / tab-switch / cmd-tab
  // survival is easy to sanity-check by hand.
  registerCard({
    componentId: "gallery-state-preservation",
    contentFactory: (_cardId) => <GalleryStatePreservation />,
    defaultMeta: { title: "State Preservation", icon: "Save", closable: true },
    family: "maker",
    acceptsFamilies: ["maker"],
    sizePolicy: GALLERY_COMPONENT_SIZE,
    category: CATEGORIES.demos,
  });

  // Chart Recipes — one live example per recipe, over the frontmost project.
  registerCard({
    componentId: "gallery-chart-recipes",
    contentFactory: (_cardId) => <GalleryChartRecipes />,
    defaultMeta: { title: "Chart Recipes", icon: "ChartColumn", closable: true },
    family: "maker",
    acceptsFamilies: ["maker"],
    sizePolicy: GALLERY_COMPLEX_SIZE,
    category: CATEGORIES.demos,
  });

  // JsonTreeBlock — the collapsible JSON body kind, standalone.
  registerCard({
    componentId: "gallery-json-tree-block",
    contentFactory: (_cardId) => <GalleryJsonTreeBlock />,
    defaultMeta: { title: "JsonTreeBlock", icon: "Braces", closable: true },
    family: "maker",
    acceptsFamilies: ["maker"],
    sizePolicy: GALLERY_COMPLEX_SIZE,
    category: CATEGORIES.demos,
  });
  // ===========================================================================
  // Buttons
  // ===========================================================================

  registerCard({
    componentId: "gallery-icon-button",
    contentFactory: (_cardId) => <GalleryIconButton />,
    defaultMeta: { title: "TugIconButton", icon: "MousePointer2", closable: true },
    family: "maker",
    acceptsFamilies: ["maker"],
    sizePolicy: GALLERY_COMPONENT_SIZE,
    category: CATEGORIES.buttons,
  });

  registerCard({
    componentId: "gallery-popup-button",
    contentFactory: (_cardId) => <GalleryPopupButton />,
    defaultMeta: { title: "TugPopupButton", icon: "ChevronDown", closable: true },
    family: "maker",
    acceptsFamilies: ["maker"],
    sizePolicy: GALLERY_COMPONENT_SIZE,
    category: CATEGORIES.buttons,
  });

  // gallery-buttons is the multi-tab entry point: it carries
  // `defaultCards` and `defaultTitle` so `addCard("gallery-buttons")`
  // seeds a starter stack. Display title is "TugPushButton".
  registerCard({
    componentId: "gallery-buttons",
    contentFactory: (_cardId) => <GalleryPushButton />,
    defaultMeta: { title: "TugPushButton", icon: "MousePointerClick", closable: true },
    family: "maker",
    acceptsFamilies: ["maker"],
    defaultCards: GALLERY_DEFAULT_CARDS,
    defaultTitle: "Component Gallery",
    sizePolicy: GALLERY_ENTRY_SIZE,
    category: CATEGORIES.buttons,
  });

  // ===========================================================================
  // Data Views
  // ===========================================================================

  registerCard({
    componentId: "gallery-list-view",
    contentFactory: (_cardId) => <GalleryTugListView />,
    defaultMeta: { title: "TugListView", icon: "List", closable: true },
    family: "maker",
    acceptsFamilies: ["maker"],
    sizePolicy: GALLERY_COMPLEX_SIZE,
    category: CATEGORIES.dataViews,
  });

  // `TugFilterField` over a list, through `useFilteredDataSource` — the
  // UISearchController-style decorator hook. A `TugInput` above the
  // list view drives a substring predicate; the host owns the input
  // and the primitive consumes the derived data source.
  registerCard({
    componentId: "gallery-list-view-filter",
    contentFactory: (_cardId) => <GalleryListViewFilter />,
    defaultMeta: { title: "TugFilterField", icon: "Search", closable: true },
    family: "maker",
    acceptsFamilies: ["maker"],
    sizePolicy: GALLERY_COMPONENT_SIZE,
    category: CATEGORIES.dataViews,
  });

  // `TugListRow` — the presentational row-chrome primitive composed by
  // `TugListView` cell renderers (and usable standalone). The card
  // catalogs both variants, the accessory slots, the trailing-reveal
  // policy, the state inputs, and the consumer-owned-selection
  // contract.
  registerCard({
    componentId: "gallery-tug-list-row",
    contentFactory: (_cardId) => <GalleryTugListRow />,
    defaultMeta: { title: "TugListRow", icon: "List", closable: true },
    family: "maker",
    acceptsFamilies: ["maker"],
    sizePolicy: GALLERY_COMPLEX_SIZE,
    category: CATEGORIES.dataViews,
  });

  // ===========================================================================
  // Feedback & Status
  // ===========================================================================

  registerCard({
    componentId: "gallery-tug-arc-gauge",
    contentFactory: (_cardId) => <GalleryTugArcGauge />,
    defaultMeta: { title: "TugArcGauge", icon: "Gauge", closable: true },
    family: "maker",
    acceptsFamilies: ["maker"],
    sizePolicy: GALLERY_COMPLEX_SIZE,
    category: CATEGORIES.feedback,
  });

  registerCard({
    componentId: "gallery-tug-progress-indicator",
    contentFactory: (_cardId) => <GalleryTugProgressIndicator />,
    defaultMeta: { title: "TugProgressIndicator", icon: "Activity", closable: true },
    family: "maker",
    acceptsFamilies: ["maker"],
    sizePolicy: GALLERY_COMPLEX_SIZE,
    category: CATEGORIES.feedback,
  });

  // An instrument rather than a showcase — a pinned population of one glyph so
  // a profile can be compared to the one before it. See the file header.
  registerCard({
    componentId: "gallery-motion-bench",
    contentFactory: (_cardId) => <GalleryMotionBench />,
    defaultMeta: { title: "Motion bench", icon: "Activity", closable: true },
    family: "maker",
    acceptsFamilies: ["maker"],
    sizePolicy: GALLERY_COMPLEX_SIZE,
    category: CATEGORIES.demos,
  });

  // The same instrument populated with the pulsing dot — the glyph whose
  // residency the motion work is about, and the population the render-cost
  // tripwire measures. A second id rather than a knob, so a test can seat it
  // by name.
  registerCard({
    componentId: "gallery-motion-bench-dot",
    contentFactory: (_cardId) => <GalleryMotionBench variant="pulsing-dot" />,
    defaultMeta: { title: "Motion bench (dot)", icon: "Activity", closable: true },
    family: "maker",
    acceptsFamilies: ["maker"],
    sizePolicy: GALLERY_COMPLEX_SIZE,
    category: CATEGORIES.demos,
  });

  // The same population one glyph to a row inside a `TugListView` scroller,
  // so nearly all of it sits out of view — the placement the off-screen rule
  // is about. Two ids: the list as it is, and the list asking the primitive
  // to skip its off-screen rows with `content-visibility: auto`, so the
  // mechanism bench can read one population both ways.
  registerCard({
    componentId: "gallery-motion-bench-dot-list",
    contentFactory: (_cardId) => (
      <GalleryMotionBench variant="pulsing-dot" host="list" />
    ),
    defaultMeta: {
      title: "Motion bench (dot, list)",
      icon: "Activity",
      closable: true,
    },
    family: "maker",
    acceptsFamilies: ["maker"],
    sizePolicy: GALLERY_COMPLEX_SIZE,
    category: CATEGORIES.demos,
  });
  registerCard({
    componentId: "gallery-motion-bench-dot-list-skip",
    contentFactory: (_cardId) => (
      <GalleryMotionBench variant="pulsing-dot" host="list" offscreenSkip />
    ),
    defaultMeta: {
      title: "Motion bench (dot, list, skip)",
      icon: "Activity",
      closable: true,
    },
    family: "maker",
    acceptsFamilies: ["maker"],
    sizePolicy: GALLERY_COMPLEX_SIZE,
    category: CATEGORIES.demos,
  });

  registerCard({
    componentId: "gallery-badge",
    contentFactory: (_cardId) => <GalleryBadge />,
    defaultMeta: { title: "TugBadge", icon: "Tag", closable: true },
    family: "maker",
    acceptsFamilies: ["maker"],
    sizePolicy: GALLERY_COMPLEX_SIZE,
    category: CATEGORIES.feedback,
  });

  registerCard({
    componentId: "gallery-banner",
    contentFactory: (_cardId) => <GalleryBanner />,
    defaultMeta: { title: "TugBanner", icon: "TriangleAlert", closable: true },
    family: "maker",
    acceptsFamilies: ["maker"],
    sizePolicy: GALLERY_COMPONENT_SIZE,
    category: CATEGORIES.feedback,
  });

  registerCard({
    componentId: "gallery-bulletin",
    contentFactory: (_cardId) => <GalleryBulletin />,
    defaultMeta: { title: "TugBulletin", icon: "Bell", closable: true },
    family: "maker",
    acceptsFamilies: ["maker"],
    sizePolicy: GALLERY_COMPONENT_SIZE,
    category: CATEGORIES.feedback,
  });

  registerCard({
    componentId: "gallery-pane-bulletin",
    contentFactory: (_cardId) => <GalleryPaneBulletin />,
    defaultMeta: { title: "TugPaneBulletin", icon: "Bell", closable: true },
    family: "maker",
    acceptsFamilies: ["maker"],
    sizePolicy: GALLERY_COMPONENT_SIZE,
    category: CATEGORIES.feedback,
  });

  registerCard({
    componentId: "gallery-tug-linear-gauge",
    contentFactory: (_cardId) => <GalleryTugLinearGauge />,
    defaultMeta: { title: "TugLinearGauge", icon: "Gauge", closable: true },
    family: "maker",
    acceptsFamilies: ["maker"],
    sizePolicy: GALLERY_COMPLEX_SIZE,
    category: CATEGORIES.feedback,
  });

  registerCard({
    componentId: "gallery-card-banner",
    contentFactory: (_cardId) => <GalleryCardBanner />,
    defaultMeta: { title: "TugPaneBanner", icon: "CircleAlert", closable: true },
    family: "maker",
    acceptsFamilies: ["maker"],
    sizePolicy: GALLERY_COMPONENT_SIZE,
    category: CATEGORIES.feedback,
  });

  // ===========================================================================
  // Layout & Structure
  // ===========================================================================

  registerCard({
    componentId: "gallery-accordion",
    contentFactory: (_cardId) => <GalleryAccordion />,
    defaultMeta: { title: "TugAccordion", icon: "ChevronDown", closable: true },
    family: "maker",
    acceptsFamilies: ["maker"],
    sizePolicy: GALLERY_COMPLEX_SIZE,
    category: CATEGORIES.layout,
  });

  registerCard({
    componentId: "gallery-atom",
    contentFactory: (_cardId) => <GalleryAtom />,
    defaultMeta: { title: "TugAtom", icon: "AtSign", closable: true },
    family: "maker",
    acceptsFamilies: ["maker"],
    sizePolicy: GALLERY_COMPONENT_SIZE,
    category: CATEGORIES.layout,
  });

  registerCard({
    componentId: "gallery-box",
    contentFactory: (_cardId) => <GalleryBox />,
    defaultMeta: { title: "TugBox", icon: "Box", closable: true },
    family: "maker",
    acceptsFamilies: ["maker"],
    sizePolicy: GALLERY_COMPONENT_SIZE,
    category: CATEGORIES.layout,
  });

  registerCard({
    componentId: "gallery-separator",
    contentFactory: (_cardId) => <GallerySeparator />,
    defaultMeta: { title: "TugSeparator", icon: "Minus", closable: true },
    family: "maker",
    acceptsFamilies: ["maker"],
    sizePolicy: GALLERY_COMPONENT_SIZE,
    category: CATEGORIES.layout,
  });


  // ===========================================================================
  // Overlays
  // ===========================================================================

  registerCard({
    componentId: "gallery-alert",
    contentFactory: (_cardId) => <GalleryAlert />,
    defaultMeta: { title: "TugAlert", icon: "CircleAlert", closable: true },
    family: "maker",
    acceptsFamilies: ["maker"],
    sizePolicy: GALLERY_COMPONENT_SIZE,
    category: CATEGORIES.overlays,
  });

  registerCard({
    componentId: "gallery-confirm-popover",
    contentFactory: (_cardId) => <GalleryConfirmPopover />,
    defaultMeta: { title: "TugConfirmPopover", icon: "ShieldAlert", closable: true },
    family: "maker",
    acceptsFamilies: ["maker"],
    sizePolicy: GALLERY_COMPONENT_SIZE,
    category: CATEGORIES.overlays,
  });

  registerCard({
    componentId: "gallery-context-menu",
    contentFactory: (_cardId) => <GalleryContextMenu />,
    defaultMeta: { title: "TugContextMenu", icon: "MousePointer2", closable: true },
    family: "maker",
    acceptsFamilies: ["maker"],
    sizePolicy: GALLERY_COMPONENT_SIZE,
    category: CATEGORIES.overlays,
  });

  registerCard({
    componentId: "gallery-tug-dialog-button",
    contentFactory: (_cardId) => <GalleryTugDialogButton />,
    defaultMeta: {
      title: "TugDialogButton",
      icon: "MousePointerClick",
      closable: true,
    },
    family: "maker",
    acceptsFamilies: ["maker"],
    sizePolicy: GALLERY_COMPLEX_SIZE,
    category: CATEGORIES.overlays,
  });


  registerCard({
    componentId: "gallery-popover",
    contentFactory: (_cardId) => <GalleryPopover />,
    defaultMeta: { title: "TugPopover", icon: "MessageSquareMore", closable: true },
    family: "maker",
    acceptsFamilies: ["maker"],
    sizePolicy: GALLERY_COMPONENT_SIZE,
    category: CATEGORIES.overlays,
  });

  registerCard({
    componentId: "gallery-sheet",
    contentFactory: (_cardId) => <GallerySheet />,
    defaultMeta: { title: "TugSheet", icon: "PanelTopOpen", closable: true },
    family: "maker",
    acceptsFamilies: ["maker"],
    sizePolicy: GALLERY_COMPLEX_SIZE,
    category: CATEGORIES.overlays,
  });

  registerCard({
    componentId: "gallery-tooltip",
    contentFactory: (_cardId) => <GalleryTooltip />,
    defaultMeta: { title: "TugTooltip", icon: "MessageSquare", closable: true },
    family: "maker",
    acceptsFamilies: ["maker"],
    sizePolicy: GALLERY_COMPONENT_SIZE,
    category: CATEGORIES.overlays,
  });

  // ===========================================================================
  // Selection
  // ===========================================================================

  registerCard({
    componentId: "gallery-checkbox",
    contentFactory: (_cardId) => <GalleryCheckbox />,
    defaultMeta: { title: "TugCheckbox", icon: "SquareCheck", closable: true },
    family: "maker",
    acceptsFamilies: ["maker"],
    sizePolicy: GALLERY_COMPONENT_SIZE,
    category: CATEGORIES.selection,
  });

  registerCard({
    componentId: "gallery-radio-group",
    contentFactory: (_cardId) => <GalleryRadioGroup />,
    defaultMeta: { title: "TugRadioGroup", icon: "CircleCheck", closable: true },
    family: "maker",
    acceptsFamilies: ["maker"],
    sizePolicy: GALLERY_COMPONENT_SIZE,
    category: CATEGORIES.selection,
  });

  registerCard({
    componentId: "gallery-slider",
    contentFactory: (_cardId) => <GallerySlider />,
    defaultMeta: { title: "TugSlider", icon: "SlidersHorizontal", closable: true },
    family: "maker",
    acceptsFamilies: ["maker"],
    sizePolicy: GALLERY_COMPONENT_SIZE,
    category: CATEGORIES.selection,
  });

  registerCard({
    componentId: "gallery-switch",
    contentFactory: (_cardId) => <GallerySwitch />,
    defaultMeta: { title: "TugSwitch", icon: "ToggleRight", closable: true },
    family: "maker",
    acceptsFamilies: ["maker"],
    sizePolicy: GALLERY_COMPONENT_SIZE,
    category: CATEGORIES.selection,
  });

  // ===========================================================================
  // Text Input
  // ===========================================================================

  registerCard({
    componentId: "gallery-input",
    contentFactory: (_cardId) => <GalleryInput />,
    defaultMeta: { title: "TugInput", icon: "TextCursorInput", closable: true },
    family: "maker",
    acceptsFamilies: ["maker"],
    sizePolicy: GALLERY_COMPONENT_SIZE,
    category: CATEGORIES.textInput,
  });

  registerCard({
    componentId: "gallery-file-chooser",
    contentFactory: (_cardId) => <GalleryFileChooser />,
    defaultMeta: { title: "TugFileChooser", icon: "FolderOpen", closable: true },
    family: "maker",
    acceptsFamilies: ["maker"],
    sizePolicy: GALLERY_COMPONENT_SIZE,
    category: CATEGORIES.textInput,
  });

  registerCard({
    componentId: "gallery-label",
    contentFactory: (_cardId) => <GalleryLabel />,
    defaultMeta: { title: "TugLabel", icon: "Type", closable: true },
    family: "maker",
    acceptsFamilies: ["maker"],
    sizePolicy: GALLERY_COMPONENT_SIZE,
    category: CATEGORIES.textInput,
  });

  registerCard({
    componentId: "gallery-prompt-entry",
    contentFactory: (cardId) => <GalleryPromptEntry cardId={cardId} />,
    defaultMeta: { title: "PromptEntry", icon: "MessageSquareText", closable: true },
    family: "maker",
    acceptsFamilies: ["maker"],
    sizePolicy: GALLERY_COMPLEX_SIZE,
    category: CATEGORIES.demos,
    engineKind: "em",
  });

  registerCard({
    componentId: "gallery-text-editor",
    contentFactory: (cardId) => <GalleryTextEditor cardId={cardId} />,
    defaultMeta: { title: "TugTextEditor", icon: "TextCursorInput", closable: true },
    family: "maker",
    acceptsFamilies: ["maker"],
    sizePolicy: GALLERY_COMPLEX_SIZE,
    category: CATEGORIES.textInput,
    engineKind: "em",
  });

  registerCard({
    componentId: "gallery-transcript-entry",
    contentFactory: (_cardId) => <GalleryTranscriptEntry />,
    defaultMeta: { title: "TugTranscriptEntry", icon: "MessagesSquare", closable: true },
    family: "maker",
    acceptsFamilies: ["maker"],
    sizePolicy: GALLERY_COMPONENT_SIZE,
    category: CATEGORIES.textInput,
  });

  registerCard({
    componentId: "gallery-value-input",
    contentFactory: (_cardId) => <GalleryValueInput />,
    defaultMeta: { title: "TugValueInput", icon: "Hash", closable: true },
    family: "maker",
    acceptsFamilies: ["maker"],
    sizePolicy: GALLERY_COMPONENT_SIZE,
    category: CATEGORIES.textInput,
  });

  // ===========================================================================
  // One card per remaining primitive
  // ===========================================================================

  const PRIMITIVE_CARDS: {
    componentId: string;
    title: string;
    icon: string;
    category: { label: string; icon: string };
    complex?: boolean;
    render: () => React.ReactNode;
  }[] = [
    { componentId: "gallery-tug-alert-sheet", title: "TugAlertSheet", icon: "TriangleAlert", category: CATEGORIES.overlays, render: () => <GalleryTugAlertSheet /> },
    { componentId: "gallery-tug-state-line", title: "TugStateLine", icon: "Info", category: CATEGORIES.feedback, render: () => <GalleryTugStateLine /> },
    { componentId: "gallery-tug-chip", title: "TugChip", icon: "Tag", category: CATEGORIES.dataViews, render: () => <GalleryTugChip /> },
    { componentId: "gallery-tug-key-value-row", title: "TugKeyValueRow", icon: "Rows3", category: CATEGORIES.dataViews, render: () => <GalleryTugKeyValueRow /> },
    { componentId: "gallery-tug-named-icon", title: "TugNamedIcon", icon: "Shapes", category: CATEGORIES.layout, render: () => <GalleryTugNamedIcon /> },
    { componentId: "gallery-tug-disclosure", title: "TugDisclosure", icon: "ChevronRight", category: CATEGORIES.layout, render: () => <GalleryTugDisclosure /> },
    { componentId: "gallery-tug-tabs", title: "TugTabs & TugTabView", icon: "PanelTop", category: CATEGORIES.layout, render: () => <GalleryTugTabs /> },
    { componentId: "gallery-tug-pressable", title: "TugPressable", icon: "Pointer", category: CATEGORIES.buttons, render: () => <GalleryTugPressable /> },
    { componentId: "gallery-tug-fold-header", title: "TugFoldHeader", icon: "ChevronsDownUp", category: CATEGORIES.buttons, render: () => <GalleryTugFoldHeader /> },
    { componentId: "gallery-tug-block-fold-cue", title: "TugBlockFoldCue", icon: "ChevronsUpDown", category: CATEGORIES.buttons, render: () => <GalleryTugBlockFoldCue /> },
    { componentId: "gallery-tug-settings-group", title: "TugSettingsGroup", icon: "Settings", category: CATEGORIES.layout, complex: true, render: () => <GalleryTugSettingsGroup /> },
    { componentId: "gallery-tug-popup-menu", title: "TugPopupMenu", icon: "Menu", category: CATEGORIES.overlays, render: () => <GalleryTugPopupMenu /> },
    { componentId: "gallery-tug-segmented-control", title: "TugSegmentedControl", icon: "ToggleLeft", category: CATEGORIES.selection, render: () => <GalleryTugSegmentedControl /> },
    { componentId: "gallery-tug-segmented-badge", title: "TugSegmentedBadge", icon: "ToggleLeft", category: CATEGORIES.selection, render: () => <GalleryTugSegmentedBadge /> },
    { componentId: "gallery-tug-arc-track", title: "Arc marks", icon: "Route", category: CATEGORIES.feedback, render: () => <GalleryTugArcTrack /> },
    { componentId: "gallery-tug-session-row", title: "TugSessionRow", icon: "Users", category: CATEGORIES.dataViews, render: () => <GalleryTugSessionRow /> },
    { componentId: "gallery-tug-composer-accessories", title: "Composer find & dictation", icon: "Mic", category: CATEGORIES.textInput, complex: true, render: () => <GalleryTugComposerAccessories /> },
    { componentId: "gallery-tug-rail-card-shell", title: "TugRailCard", icon: "PanelLeft", category: CATEGORIES.layout, render: () => <GalleryTugRailCardShell /> },
    { componentId: "gallery-tug-commit-sha-text", title: "TugCommitShaText", icon: "GitCommitHorizontal", category: CATEGORIES.dataViews, render: () => <GalleryTugCommitShaText /> },
    { componentId: "gallery-tug-combo-box", title: "TugComboBox", icon: "SearchCode", category: CATEGORIES.textInput, render: () => <GalleryTugComboBox /> },
    { componentId: "gallery-tug-markdown-block", title: "TugMarkdownBlock", icon: "FileText", category: CATEGORIES.textInput, render: () => <GalleryTugMarkdownBlock /> },
    { componentId: "gallery-tug-atom-ref", title: "TugAtomRef", icon: "AtSign", category: CATEGORIES.dataViews, render: () => <GalleryTugAtomRef /> },
    { componentId: "gallery-tug-code-view", title: "TugCodeView", icon: "Code", category: CATEGORIES.textInput, complex: true, render: () => <GalleryTugCodeView /> },
    { componentId: "gallery-tug-slot-badge", title: "TugSlotBadge", icon: "Columns2", category: CATEGORIES.layout, render: () => <GalleryTugSlotBadge /> },
    { componentId: "gallery-tug-editor-context-menu", title: "TugEditorContextMenu", icon: "MousePointer2", category: CATEGORIES.overlays, render: () => <GalleryTugEditorContextMenu /> },
    { componentId: "gallery-tug-entry-shell", title: "TugEntryShell", icon: "PanelBottom", category: CATEGORIES.textInput, render: () => <GalleryTugEntryShell /> },
    { componentId: "gallery-tug-find-bar", title: "TugFindBar", icon: "Search", category: CATEGORIES.textInput, complex: true, render: () => <GalleryTugFindBar /> },
    { componentId: "gallery-tug-icons", title: "TugIcons", icon: "Shapes", category: CATEGORIES.layout, render: () => <GalleryTugIcons /> },
    { componentId: "gallery-tug-inline-alert", title: "TugInlineAlert", icon: "Info", category: CATEGORIES.feedback, render: () => <GalleryTugInlineAlert /> },
    { componentId: "gallery-tug-inline-markdown", title: "TugInlineMarkdown", icon: "Type", category: CATEGORIES.textInput, render: () => <GalleryTugInlineMarkdown /> },
    { componentId: "gallery-tug-jump-to-bottom-button", title: "TugJumpToBottomButton", icon: "ArrowDown", category: CATEGORIES.buttons, render: () => <GalleryTugJumpToBottomButton /> },
    { componentId: "gallery-tug-link", title: "TugLink", icon: "Link", category: CATEGORIES.buttons, render: () => <GalleryTugLink /> },
    { componentId: "gallery-tug-markdown-text", title: "TugMarkdownText", icon: "FileText", category: CATEGORIES.textInput, render: () => <GalleryTugMarkdownText /> },
    { componentId: "gallery-tug-message-editor", title: "TugMessageEditor", icon: "MessageSquareText", category: CATEGORIES.textInput, complex: true, render: () => <GalleryTugMessageEditor /> },
    { componentId: "gallery-tug-meta-run", title: "TugMetaRun", icon: "Ellipsis", category: CATEGORIES.dataViews, render: () => <GalleryTugMetaRun /> },
    { componentId: "gallery-tug-seal", title: "TugSeal", icon: "Circle", category: CATEGORIES.dataViews, render: () => <GalleryTugSeal /> },
    { componentId: "gallery-tug-callsign", title: "TugCallsign", icon: "Circle", category: CATEGORIES.dataViews, render: () => <GalleryTugCallsign /> },
    { componentId: "gallery-tug-edge-pill", title: "TugEdgePill", icon: "PanelTop", category: CATEGORIES.feedback, render: () => <GalleryTugEdgePill /> },
    { componentId: "gallery-tug-modal-panel", title: "TugModalPanel", icon: "AppWindow", category: CATEGORIES.overlays, render: () => <GalleryTugModalPanel /> },
    { componentId: "gallery-tug-wizard", title: "TugWizard", icon: "ListChecks", category: CATEGORIES.overlays, render: () => <GalleryTugWizard /> },
    { componentId: "gallery-tug-path", title: "TugPath", icon: "FolderTree", category: CATEGORIES.dataViews, render: () => <GalleryTugPath /> },
    { componentId: "gallery-tug-popup-list", title: "TugPopupList", icon: "ListCollapse", category: CATEGORIES.overlays, render: () => <GalleryTugPopupList /> },
    { componentId: "gallery-tug-progress-figure", title: "TugProgressFigure", icon: "ChartNoAxesGantt", category: CATEGORIES.feedback, render: () => <GalleryTugProgressFigure /> },
    { componentId: "gallery-tug-quiet-line", title: "TugQuietLine", icon: "Minus", category: CATEGORIES.feedback, render: () => <GalleryTugQuietLine /> },
    { componentId: "gallery-tug-section-frame", title: "TugSectionFrame", icon: "PanelTop", category: CATEGORIES.layout, render: () => <GalleryTugSectionFrame /> },
    { componentId: "gallery-tug-section-group", title: "TugSectionGroup", icon: "Rows3", category: CATEGORIES.layout, complex: true, render: () => <GalleryTugSectionGroup /> },
    { componentId: "gallery-tug-section-label", title: "TugSectionLabel", icon: "Heading", category: CATEGORIES.layout, render: () => <GalleryTugSectionLabel /> },
    { componentId: "gallery-tug-sheet-scaffold", title: "TugSheetScaffold", icon: "PanelTop", category: CATEGORIES.overlays, render: () => <GalleryTugSheetScaffold /> },
    { componentId: "gallery-tug-sheet-actions", title: "TugSheetActions", icon: "PanelBottom", category: CATEGORIES.overlays, render: () => <GalleryTugSheetActions /> },
    { componentId: "gallery-tug-sheet-header", title: "TugSheetHeader", icon: "PanelTop", category: CATEGORIES.overlays, render: () => <GalleryTugSheetHeader /> },
    { componentId: "gallery-tug-slot", title: "TugSlot", icon: "Square", category: CATEGORIES.layout, render: () => <GalleryTugSlot /> },
    { componentId: "gallery-tug-slot-layout", title: "TugSlotLayout", icon: "LayoutPanelLeft", category: CATEGORIES.layout, render: () => <GalleryTugSlotLayout /> },
    { componentId: "gallery-tug-sparkline", title: "TugSparkline", icon: "ChartSpline", category: CATEGORIES.feedback, render: () => <GalleryTugSparkline /> },
    { componentId: "gallery-tug-sprite-icon", title: "TugSpriteIcon", icon: "Image", category: CATEGORIES.layout, render: () => <GalleryTugSpriteIcon /> },
    { componentId: "gallery-tug-state-mark", title: "TugStateMark", icon: "CirclePause", category: CATEGORIES.feedback, render: () => <GalleryTugStateMark /> },
    { componentId: "gallery-tug-status-mark", title: "TugStatusMark", icon: "FileDiff", category: CATEGORIES.feedback, render: () => <GalleryTugStatusMark /> },
    { componentId: "gallery-tug-step-fraction", title: "TugStepFraction", icon: "Percent", category: CATEGORIES.feedback, render: () => <GalleryTugStepFraction /> },
    { componentId: "gallery-tug-step-row", title: "TugStepRow", icon: "ListChecks", category: CATEGORIES.feedback, render: () => <GalleryTugStepRow /> },
    { componentId: "gallery-tug-text-card-editor", title: "TugTextCardEditor", icon: "FileCode", category: CATEGORIES.textInput, complex: true, render: () => <GalleryTugTextCardEditor /> },
  ];

  for (const card of PRIMITIVE_CARDS) {
    registerCard({
      componentId: card.componentId,
      contentFactory: (_cardId) => card.render(),
      defaultMeta: { title: card.title, icon: card.icon, closable: true },
      family: "maker",
      acceptsFamilies: ["maker"],
      sizePolicy: card.complex === true ? GALLERY_COMPLEX_SIZE : GALLERY_COMPONENT_SIZE,
      category: card.category,
    });
  }
}
