/**
 * Host menu state — the aggregator behind the `menuState` WKScriptMessage
 * push.
 *
 * The Swift host validates its menu bar from a cached snapshot of
 * frontend state (`AppDelegate.swift`, `MenuState` struct +
 * `validateMenuItem(_:)`). This module owns the frontend half of that
 * wire contract: it projects the deck store into the menu-relevant
 * shape, diffs, coalesces, and posts to
 * the host channel as `menuState`. Keep the payload fields in sync
 * with the Swift parser.
 *
 * Why an aggregator module rather than a push inside
 * `DeckManager.notify()`: menu enablement depends on more than deck
 * structure — the session card's session state (bound, can-interrupt,
 * permission mode) changes without any deck mutation, so a second
 * publisher has to feed the same channel. One module owning the merged
 * payload keeps one wire channel and one diff.
 *
 * Why diff + coalesce: deck notifications fire on every mutation and
 * session stores emit on every streaming token, but the menu-relevant
 * projection changes far less often. Posting only when the serialized
 * projection changes — coalesced on a microtask — keeps WKScriptMessage
 * traffic proportional to menu-relevant change, not store churn.
 *
 * No React consumer reads this state; it mirrors stores outward to the
 * host and never drives render.
 */

import type { DeckState } from "../layout-tree";
import { NO_SPACES, spaceThemesDiffer, type SpacesSnapshot } from "../spaces";
import {
  bullseyePaneIdOf,
  equalizableSlotsOf,
  isSidebarStanding,
  slotStackOf,
} from "../deck-store-selectors";
import { paneTitleBarTextFor } from "./pane-title";
import { cardTitleStore } from "./card-title-store";
import { scheduleAfterPaint, type CancelAfterPaint } from "./after-paint";
import { TUG_ACTIONS } from "@/lib/action-vocabulary";
import { cardSessionBindingStore } from "./card-session-binding-store";
import { spaceBindingsLedgerStore } from "./space-bindings-ledger-store";
import { visibleCardCount } from "./card-ring";
import { getAllRegistrations, isSidebarCard } from "../card-registry";
import {
  impositionLayout,
  slotCount,
  isSidebarPinned,
  sidebarSide,
  type ContentWidth,
} from "./layout-imposer";
import { BASE_THEME_NAME } from "../theme-constants";
import {
  COMMANDS,
  EMPTY_MENU_FACTS,
  queryCommandState,
  validateCommand,
} from "../components/tugways/command-registry";
import type { SidebarMenuFact } from "../components/tugways/command-registry";
import { keymapRegistry } from "../components/tugways/keymap-registry";
import { tugDevLogStore } from "./tug-dev-log-store/tug-dev-log-store";
import { chordCaptureState } from "./chord-capture-state";
import { bodyChordCaptureStore } from "./body-chord-capture-store";
import { appModalStore } from "./app-modal-store";
import { dictationStore } from "./dictation-store";
import { getSettings, lastKnownMakerMode } from "./maker-mode-bridge";
import { resolveSlotMenuFact } from "./layout-selection";
import { focusTravelDirections } from "./directional-focus";
import type { DeckMenuValue } from "../bus/declarations/deck";
import {
  cardsSelectionStore,
  subscribeLayoutCursorCard,
} from "./cards-selection-store";
import type { IDeckManagerStore } from "../deck-manager-store";
import type { CardDeck, DeckView } from "../card-deck";
import type {
  CommandEntry,
  CommandMenuFacts,
  CommandValidationSource,
} from "../components/tugways/command-registry";

/**
 * Edit-menu capability block: per-action enablement for the native
 * Edit menu (and the Find submenu), derived from the responder chain's
 * `validateAction` — the suite's single source of truth for whether the
 * focused surface handles an edit action (design decision D05). Each
 * flag is `true` iff a focused responder currently handles that action;
 * `false` when nothing in focus does (e.g. only the Settings card is
 * up), which is exactly when the menu item should be disabled.
 *
 * The Swift host validates the Edit items against this block, the same
 * pull-based way it validates the close items against `panes`. The
 * clipboard actions still execute natively (Swift re-dispatches the
 * AppKit selector) so the system pasteboard and the in-gesture clipboard
 * path are preserved — for those, this block governs *enablement only*.
 *
 * Undo / Redo are here AND card-specific. The platform's NSUndoManager
 * (which AppKit would otherwise validate `undo:` against) is per-web-view:
 * it accumulates the whole view's edit history and knows nothing about
 * card activation, so a deactivated card's undo state would keep leaking
 * into the menu. The responder chain is card-scoped by construction — the
 * first responder lives inside the active card — so undo/redo ride this
 * block like the other edit actions, with the depth-accuracy supplied by
 * each editor's `validateAction` (CM6 reports `undoDepth`/`redoDepth` of
 * its own per-instance history).
 *
 * Native `<input>`/`<textarea>` take the third path: their undo stack is
 * the browser's (JS-opaque), reachable through the web view's
 * NSUndoManager. When the focused element is a native text control,
 * `nativeUndoToken` is non-zero and the Swift side validates Undo/Redo
 * LIVE from `webView.undoManager.canUndo`/`canRedo` and executes the
 * native `undo:`/`redo:` selectors. The token changes whenever the
 * focused native control changes (and drops to 0 on blur); the host
 * clears the web view's undo stack on every token change, so the
 * per-web-view stack never outlives focus in one control — that is what
 * keeps the native path card-safe.
 *
 * A chord whose menu item validates DISABLED is eaten at the menu bar
 * with a beep (standard macOS) — it does NOT fall through to the web
 * view. That is why the native path must light the item: a dark Undo
 * means a dead ⌘Z.
 */
export interface MenuStateEditBlock {
  cut: boolean;
  copy: boolean;
  paste: boolean;
  delete: boolean;
  selectAll: boolean;
  undo: boolean;
  redo: boolean;
  /** Menu-title noun for Undo ("Typing", "Paste", …); "" → plain "Undo". */
  undoLabel: string;
  /** Menu-title noun for Redo; "" → plain "Redo". */
  redoLabel: string;
  /**
   * Non-zero iff the focused element is an editable native text control
   * (`<input>`/`<textarea>`). Changes value when the focused control
   * changes. Drives the Swift side's NSUndoManager undo path and its
   * clear-on-blur.
   */
  nativeUndoToken: number;
  find: boolean;
  findNext: boolean;
  findPrevious: boolean;
}

/** All-disabled default — nothing focused handles any edit action. */
export const EMPTY_EDIT_CAPABILITIES: MenuStateEditBlock = {
  cut: false,
  copy: false,
  paste: false,
  delete: false,
  selectAll: false,
  undo: false,
  redo: false,
  undoLabel: "",
  redoLabel: "",
  nativeUndoToken: 0,
  find: false,
  findNext: false,
  findPrevious: false,
};

/** Minimal slice of the responder chain the cap computation needs. */
export interface EditCapabilitySource {
  validateAction(action: string): boolean;
}

/**
 * Compute the edit-menu capability block from the responder chain.
 * Pure (given the chain's current focus) — exported for unit tests.
 * Each flag mirrors `chain.validateAction(<action>)`, which returns
 * false when no focused responder handles the action.
 */
export function computeEditCapabilities(
  chain: EditCapabilitySource,
): MenuStateEditBlock {
  return {
    cut: chain.validateAction(TUG_ACTIONS.CUT),
    copy: chain.validateAction(TUG_ACTIONS.COPY),
    paste: chain.validateAction(TUG_ACTIONS.PASTE),
    delete: chain.validateAction(TUG_ACTIONS.DELETE),
    selectAll: chain.validateAction(TUG_ACTIONS.SELECT_ALL),
    undo: chain.validateAction(TUG_ACTIONS.UNDO),
    redo: chain.validateAction(TUG_ACTIONS.REDO),
    // Filled in by the publisher (responder-chain provider): labels come
    // from the focused editor's registry entry, the token from the
    // focused-native-control tracker.
    undoLabel: "",
    redoLabel: "",
    nativeUndoToken: 0,
    find: chain.validateAction(TUG_ACTIONS.FIND),
    findNext: chain.validateAction(TUG_ACTIONS.FIND_NEXT),
    findPrevious: chain.validateAction(TUG_ACTIONS.FIND_PREVIOUS),
  };
}

// ---------------------------------------------------------------------------
// The per-command menu gate mirror ([P13], Spec S03)
// ---------------------------------------------------------------------------

/**
 * A chord in the host's alphabet. Declared where the conversion that
 * produces it lives, so the wire shape and the only function that can fill
 * it are never two separate opinions.
 */
import { mark as perfMark } from "@/lib/perf-marks";
import type { ChordSpec } from "@/components/tugways/chord-format";
import { postToHost } from "@/host/channel";
import { menuStateToHost } from "@/host/declarations/services";
export type { ChordSpec };

/**
 * One menu item's gate: everything the host needs to present the item,
 * keyed on the wire by the item's `NSUserInterfaceItemIdentifier` ([P02]).
 *
 * All four facts change together and are read by the same two host sites —
 * the validator for enablement, state, and title; the chord sweep for the
 * key equivalent — so they ride as one object rather than four blocks.
 */
export interface MenuCommandGate {
  /**
   * Absent means the command has no opinion on enablement and the host's own
   * tier still owns the item.
   *
   * The two halves of a gate move independently: an item's *chord* can be
   * the registry's while its *enablement* is not. View ▸ Zoom In is the
   * case — its predicate reads `window.currentPageZoom`, host state the
   * frontend cannot see — and publishing `enabled: true` for it would light
   * an item its own tier was gating. So a chord-only gate says nothing about
   * enablement rather than guessing at it.
   */
  readonly enabled?: boolean;
  /**
   * Checkmark; absent means "this item does not participate in the check
   * slot".
   *
   * Three readings rather than two, because a row that stands for a card
   * has three things to say and a checkbox has two: `false` is the empty
   * mark, `true` is the plain check, and `"mixed"` is the intermediate one
   * the host draws for the card that shows AND holds the keyboard.
   */
  readonly state?: boolean | "mixed";
  /** Dynamic title; absent means "keep the title the host constructed". */
  readonly title?: string;
  /**
   * Three-state, and all three are load-bearing: absent means "leave the
   * constructed key equivalent alone", `null` means "detach it", and a spec
   * means "apply it".
   */
  readonly chord?: ChordSpec | null;
}

/**
 * The chain half of a predicate's world. The publisher owns the facts half
 * and joins the two at flush time, so a predicate never reaches for a store
 * itself.
 */
export interface MenuValidationChain {
  validateAction(action: string): boolean;
  validateActionInKeyCard(action: string): boolean;
  queryActionState(action: string): boolean | string | undefined;
  queryActionStateInKeyCard(action: string): boolean | string | undefined;
}

/** A chain that answers "nobody handles anything" — the pre-mount state. */
const NO_CHAIN: MenuValidationChain = {
  validateAction: () => false,
  validateActionInKeyCard: () => false,
  queryActionState: () => undefined,
  queryActionStateInKeyCard: () => undefined,
};

/** Whether an entry's *enablement* rides the mirror. */
function isMirroredEntry(entry: CommandEntry): boolean {
  return (
    entry.mirrored === true &&
    entry.menuItemId !== undefined &&
    entry.parameterized !== true
  );
}

/**
 * The `chord` half of one item's gate, as a spreadable fragment so the three
 * wire states stay three ([P10], Spec S03).
 *
 * *Absent* is the answer for every command whose chord the host still owns:
 * the key equivalent it was constructed with stays put. *Null* releases the
 * chord, and it is a distinct sentence from "the item is dark" — a chord left
 * on a dimmed item is eaten at the menu bar with a beep rather than falling
 * through to the web view, so a command that wants to be shadowable while
 * inapplicable has to hand the chord back. *A spec* applies it.
 *
 * Two conditions release a chord, and they are different questions. A
 * `disabledChord: "detach"` command releases it while its own item validates
 * dark. A `chordActive` command releases it while some other condition says
 * the chord is not its right now — which is how ⌘R moves between the two
 * slot-stack items and how ⇧⌘S follows the frontmost Text card.
 */
function chordField(
  entry: CommandEntry,
  chain: CommandValidationSource,
  enabled: boolean | undefined,
  chords: Record<string, ChordSpec | null>,
  menuItemId: string,
): { chord?: ChordSpec | null } {
  if (!(menuItemId in chords)) return {};
  const detachedByGate = enabled === false && entry.disabledChord === "detach";
  const claimed = entry.chordActive?.(chain) ?? true;
  return { chord: detachedByGate || !claimed ? null : chords[menuItemId] };
}

/**
 * Project the registry's mirrored entries into the per-item gate block the
 * host validates from.
 *
 * Enablement comes from the entry's own `validate` when it has one, and
 * otherwise from the chain walk that matches its routing ([P06]) — validity
 * is asked of the object that would perform, which is the idiom the chain
 * already implements and the registry defers to rather than duplicates.
 *
 * State narrows to the wire's three marks here — a boolean or the literal
 * `"mixed"` — because a per-value entry turns "the current value is X" into
 * "this item is checked"; the hook keeps the wider return type for the
 * off-menu readers that want the value itself.
 *
 * An entry that is not mirrored still gets a gate when the keymap has
 * claimed its item's chord, carrying the chord alone: enablement and chord
 * migrate on their own schedules, and View ▸ Zoom In — registry chord, host
 * predicate — is permanently in that state rather than passing through it.
 *
 * A `changesCardCount` entry is the one other way in: it publishes a gate
 * while an app-modal wizard is open, whether or not it is mirrored, because
 * the rule it carries is the frontend's answer even for an item whose
 * ordinary enablement is not ([B02]). Outside a modal it contributes
 * nothing, so an unmirrored item never gains a default-true gate.
 *
 * Pure given the chain's current answers — exported for unit tests.
 */
export function computeCommandCapabilities(
  chain: CommandValidationSource,
  entries: readonly CommandEntry[] = COMMANDS,
  chords: Record<string, ChordSpec | null> = keymapRegistry.menuChords(),
): Record<string, MenuCommandGate> {
  const gates: Record<string, MenuCommandGate> = {};
  for (const entry of entries) {
    const mirrored = isMirroredEntry(entry);
    const menuItemId = entry.menuItemId;
    if (menuItemId === undefined) continue;
    const frozenByModal = entry.changesCardCount === true && chain.menu.appModalOpen;
    if (!mirrored && !frozenByModal && !(menuItemId in chords)) continue;
    // A throwing predicate loses its own item's gate and nothing else. The
    // whole block is computed inside the payload flush, so letting one
    // predicate escape would abort the push and freeze every menu fact the
    // host has — the item that falls back to its own default is a far
    // smaller failure than a menu bar stuck on a stale snapshot.
    try {
      // The modal wins over the entry's own answer, and supplies one where
      // the entry has none — an unmirrored item's gate exists only for the
      // span the modal is up.
      const enabled = frozenByModal
        ? false
        : mirrored
          ? validateCommand(entry, chain)
          : undefined;
      const rawState = mirrored ? queryCommandState(entry, chain) : undefined;
      const title = mirrored ? entry.dynamicTitle?.(chain) : undefined;
      gates[menuItemId] = {
        ...(enabled !== undefined ? { enabled } : {}),
        ...(typeof rawState === "boolean" || rawState === "mixed"
          ? { state: rawState }
          : {}),
        ...(title !== undefined ? { title } : {}),
        ...chordField(entry, chain, enabled, chords, menuItemId),
      };
    } catch (error) {
      tugDevLogStore.error(
        "menu-state",
        `command "${entry.id}" threw while computing its menu gate`,
        { error: String(error) },
      );
    }
  }
  return gates;
}

// ---------------------------------------------------------------------------
// Undo/redo menu-label registry
// ---------------------------------------------------------------------------

/** Menu-title nouns for an editor's next undo/redo steps. */
export interface EditUndoLabels {
  undo: string;
  redo: string;
}

/**
 * Per-editor undo/redo label registry, keyed by a DOM element inside the
 * editor (CM6 registers `view.dom`). The publisher resolves the focused
 * responder's element and picks the entry contained within it, so labels
 * are only ever shown for the editor that actually owns the lit Undo —
 * a registry keyed by element (not a single "current" slot) is what keeps
 * two mounted editors from leaking titles into each other.
 */
const editUndoLabelRegistry = new Map<Element, EditUndoLabels>();

/** Publish (or clear, with null) an editor's undo/redo menu labels. */
export function setEditUndoLabels(el: Element, labels: EditUndoLabels | null): void {
  if (labels === null) {
    editUndoLabelRegistry.delete(el);
  } else {
    editUndoLabelRegistry.set(el, labels);
  }
}

/**
 * Resolve the labels for the editor inside (or at) the given responder
 * element. Returns empty labels when no registered editor is in scope.
 */
export function editUndoLabelsWithin(scope: Element): EditUndoLabels {
  for (const [el, labels] of editUndoLabelRegistry) {
    if (scope === el || scope.contains(el)) return labels;
  }
  return { undo: "", redo: "" };
}

/** One pane entry, in stable creation order (see {@link projectDeckState}). */
export interface MenuStatePaneEntry {
  id: string;
  title: string;
  focused: boolean;
  cardCount: number;
  closable: boolean;
  /**
   * The Window menu section the pane's row belongs to. The list arrives
   * sidebar cards first, then session cards, then every other card, and the
   * host draws a separator wherever the section changes.
   */
  section: MenuStatePaneSection;
}

/** A pane row's section in the Window menu, in the order the sections list. */
export type MenuStatePaneSection = "sidebar" | "session" | "other";

const PANE_SECTION_ORDER: Record<MenuStatePaneSection, number> = {
  sidebar: 0,
  session: 1,
  other: 2,
};

/** The Session card's component id — the one kind with a section of its own. */
const SESSION_COMPONENT_ID = "session";

/**
 * One workspace row for the Window menu's Workspaces section ([P12], [B10]).
 *
 * The decks are absent by design: a menu row is a name and a mark, and
 * carrying a parked deck here would make the payload — which is diffed whole
 * on every flush — change on every mutation inside any workspace. The spaces
 * snapshot carries the mounted workspaces' parked decks for the canvas's
 * sake; nothing about this projection wants them.
 */
export interface MenuStateSpaceEntry {
  id: string;
  name: string;
  active: boolean;
}

/** The focused pane's active card; null when the deck has no panes. */
export interface MenuStateActiveCard {
  /** The card's id: the host merges a body card's card-scoped blocks by it. */
  cardId: string;
  component: string;
  closable: boolean;
}

/**
 * Session-card session block, published by the session card's menu-state
 * effect. Rides the payload only while its card is the focused pane's
 * active card.
 */
export interface MenuStateSessionBlock {
  cardId: string;
  /** A session binding exists for the card. */
  sessionBound: boolean;
  /** The session's turn can be interrupted (Stop enablement). */
  canInterrupt: boolean;
  /**
   * The Mode / Model / Effort settings may be changed — the session is idle
   * (`canSubmit`). Gates the Permission Mode submenu the same way the Z4B
   * chips gate on it, so a mode change never races a running turn.
   */
  canChangeSettings: boolean;
  /** Effective mode: live metadata ?? persisted ?? `DEFAULT_PERMISSION_MODE`. */
  permissionMode: string;
  /**
   * The composite `model · effort · mode` line the AI chip shows — the same
   * `formatAiConfigSummary` output, so the Session menu's AI item and the chip
   * cannot word the same state differently. Empty when nothing is known yet.
   */
  aiSummary: string;
  /** The transcript holds at least one assistant message. */
  hasAssistantMessage: boolean;
  /** The transcript holds at least one completed turn (rewind gate). */
  hasTurns: boolean;
  /**
   * The Changes Shade is showing ([P05], Spec S04). Drives the Swift Session
   * menu's dynamic verb — "Hide Changes" when true, "Show Changes" when false.
   */
  changesVisible: boolean;
  /** The History Shade is showing — drives the "Show/Hide History" verb. */
  historyVisible: boolean;
  /**
   * Commit mode is active, the session is idle, the changeset is non-empty and
   * a message is written — every gate Session ▸ Commit Changes needs. Folded
   * into one boolean by `CommitModeController`, which owns all four facts;
   * spreading them across the payload would invite a second opinion here.
   */
  commitReady: boolean;
  /**
   * The bound session carries a user-set name, so there is something to clear.
   * Gates Session ▸ Unname Session: an item that does nothing is its own small
   * lie.
   */
  hasCustomName: boolean;
  /**
   * The engine the session runs on, by wire name. Checks its row in
   * Session ▸ AI Engine.
   */
  engine: string;
  /**
   * The engines that cannot be chosen, by wire name, each with why in the
   * words the card's engine control shows under its name. Dims the engine's
   * row and rides its title.
   */
  engineUnavailable: Record<string, string>;
  /**
   * The bound session is working on an arc. No menu item reads it yet: there
   * is no control that starts an arc.
   */
  hasArc: boolean;
}

/**
 * Text-card block, published by the Text card's menu-state effect. Rides
 * the payload only while its card is the focused pane's
 * active card, exactly like the dev block. Gates the classic File menu
 * items (Save / Save As… / Save a Copy… / Revert / Reload).
 */
export interface MenuStateFileBlock {
  cardId: string;
  /** Save contract — automatic Save is always live; manual gates on dirty. */
  mode: "manual" | "automatic";
  /** Unsaved changes (manual). Automatic mode is always `false`. */
  dirty: boolean;
  /** Untitled buffer (manual, `path === null`) — Save runs the panel. */
  untitled: boolean;
  readOnly: boolean;
  /** A disk file is bound — gates Revert / Reload. */
  hasPath: boolean;
  /** An unresolved external-change conflict — Save disabled until resolved. */
  conflict: boolean;
}

/**
 * A document surface that owns zoom for itself — today the viewer card's PDF
 * branch. Its presence is what tells the host to route View ▸ Zoom In / Zoom
 * Out / Actual Size into the deck instead of scaling the whole web view.
 *
 * The host owns those chords: AppKit resolves a menu key equivalent before
 * the WKWebView sees a keydown, so a deck-side binding for the same chord
 * can never fire and no amount of `preventDefault` reaches it. Publishing
 * this block is therefore the only way a card can claim ⌘+ / ⌘- / ⌘0.
 */
export interface MenuStateDocumentBlock {
  cardId: string;
}

/** Per-item enablement for the File menu, derived from a block. */
export interface FileMenuGates {
  save: boolean;
  saveAs: boolean;
  saveACopy: boolean;
  revert: boolean;
  reload: boolean;
}

/**
 * Compute the File menu enablement from a block. Pure; exported
 * to unit-test the gate matrix the Swift `validateMenuItem` mirrors —
 * notably that automatic-mode Save stays enabled (else its ⌘S would beep
 * instead of flushing) while a clean titled manual card disables it.
 *
 * A manual-mode conflict ENABLES Save rather than gating it off: the user
 * may have cancelled the conflict sheet (the badge state), and Save is
 * then the re-entry — it re-issues the conditional write, which
 * re-adjudicates against the current disk and re-presents the sheet. With
 * Save gated off there, "Save Anyway" would be unreachable after a Cancel.
 * Automatic mode keeps the conflict gate: its flush no-ops on conflict, so
 * an enabled Save would be a live shortcut to a stub.
 */
export function computeFileMenuGates(block: MenuStateFileBlock): FileMenuGates {
  return {
    save:
      !block.readOnly &&
      (block.mode === "automatic"
        ? !block.conflict
        : block.dirty || block.untitled || block.conflict),
    saveAs: true,
    saveACopy: true,
    revert: block.dirty && block.hasPath,
    reload: block.hasPath,
  };
}

/**
 * What {@link projectDeckState} sees when no spaces store is handed to it —
 * the shape a unit test of the pane projection wants, and the honest reading
 * before the first spaces snapshot lands: no workspaces, so no section.
 */
const EMPTY_SPACES_SNAPSHOT: SpacesSnapshot = {
  spaces: [],
  activeSpaceId: "",
  mountedSpaceIds: [],
  mountedDecks: new Map(),
};

/** Deck-derived half of the payload (everything except the dev block). */
export interface MenuStateDeckProjection {
  panes: MenuStatePaneEntry[];
  /**
   * Every workspace, in the user's order, with the rendered one marked —
   * the Window menu's Workspaces section ([P12], [B10]). Projected from the
   * spaces snapshot rather than from `DeckState`, which is one workspace's
   * deck and knows nothing of the level above it.
   */
  spaces: MenuStateSpaceEntry[];
  /**
   * Some workspace wears a theme other than the current one. Gates View ▸
   * Theme ▸ Apply To All Workspaces, which would otherwise be an enabled
   * item that does nothing.
   */
  spaceThemesDiffer: boolean;
  activeCard: MenuStateActiveCard | null;
  /**
   * Whether a card is selected — `activePaneId` is set. A canvas-background
   * click deselects (clears it); the host enables the card / pane navigation
   * commands when this is `false` (with panes present) so a deselected deck
   * can re-activate a card by keyboard or menu.
   */
  selectionActive: boolean;
  /**
   * Panes sharing the focused pane's slot. 0 when the focused pane holds no
   * slot (free pane or rail) and when nothing is selected. Gates the
   * Go menu's three stack items, enabled iff this exceeds 1.
   */
  stackDepth: number;
  /**
   * Cards in the deck's lateral ring — every tab of every visible pane,
   * sidebars included (see `lib/card-ring.ts`). Gates Go ▸
   * Previous/Next Card.
   */
  visibleCardCount: number;
  /**
   * Id of the focused pane's active card — used by the publisher to
   * select which dev block rides the payload. Module-internal: never
   * serialized onto the wire.
   */
  focusedActiveCardId: string | null;
  /**
   * The focused pane's named width, gating and check-marking View ▸
   * Slim / Comfy / Wide. Null when the commands do not apply; a null
   * `preset` inside means a hand-dragged width (see
   * {@link CommandMenuFacts.cardWidth}). Module-internal: the mirror
   * carries the gates, so this never rides the wire.
   */
  cardWidth: { preset: ContentWidth | null } | null;
  /**
   * Whether the focused pane stands in bullseye, gating and check-marking
   * View ▸ Bullseye. Null when the command does not apply — the same two
   * gates {@link MenuStateDeckProjection.cardWidth} uses. Module-internal:
   * the mirror carries the gates, so this never rides the wire.
   */
  bullseye: { on: boolean } | null;
  /**
   * The focused pane's fold, before the Session card's bound gate — the same
   * two gates {@link MenuStateDeckProjection.cardWidth} uses, with the pane's
   * own flag inside. The flush narrows it to `null` over an unbound Session
   * card, which only the session block can say. Module-internal: the mirror
   * carries the gates, so this never rides the wire.
   */
  cardFold: { folded: boolean } | null;
  /**
   * How many slots the deck can travel to — `slotCount(kind)` under flow, and 0
   * otherwise. Gates Go ▸ Go to Slot 1…6: a slot the arrangement does not
   * have is nothing to travel to, and under FIT nothing travels at all, since
   * every slot's anchor is already inside the band. Module-internal: the
   * mirror carries the gates, so this never rides the wire.
   */
  reachableSlots: number;
  /**
   * How many split slots have two or more members standing. Gates View ▸
   * Equalize All Heights. Module-internal: the mirror carries the gates, so
   * this never rides the wire.
   */
  equalizableSlots: number;
  /**
   * Every registered sidebar card, keyed by component id. Gates and marks the
   * View menu's per-card rows. Module-internal: the mirror carries the
   * gates, so this never rides the wire.
   */
  sidebars: Record<string, SidebarMenuFact>;
}

/** The full wire payload posted to the host as `menuState`. */
export interface MenuStatePayload {
  panes: MenuStatePaneEntry[];
  /** Every workspace, active one marked (see {@link MenuStateDeckProjection.spaces}). */
  spaces: MenuStateSpaceEntry[];
  activeCard: MenuStateActiveCard | null;
  /** Whether a card is selected (see {@link MenuStateDeckProjection.selectionActive}). */
  selectionActive: boolean;
  /** Focused pane's slot-stack depth (see {@link MenuStateDeckProjection.stackDepth}). */
  stackDepth: number;
  /** Session-card session block; null unless the active card is a session card. */
  session: MenuStateSessionBlock | null;
  /** Text-card block; null unless the active card is a Text card. */
  file: MenuStateFileBlock | null;
  /**
   * Document-surface block; null unless the active card hosts a surface that
   * owns its own zoom. Routes the host's zoom commands into the deck.
   */
  document: MenuStateDocumentBlock | null;
  /** Edit-menu capabilities of the current first responder. */
  edit: MenuStateEditBlock;
  /**
   * Per-menu-item gates projected from the command registry, keyed by the
   * item's `NSUserInterfaceItemIdentifier` ([P13]). The host reads this
   * ahead of its hand-rolled validation cases; an item absent from the
   * block falls through to whichever case still owns it.
   */
  commands: Record<string, MenuCommandGate>;
  /**
   * Recent-document paths (newest first) for File ▸ Open Recent. The host
   * filters to files that still exist and caps the visible list.
   */
  recentDocuments: string[];
  /**
   * The active theme's name, for the Theme submenu's checkmark. The
   * submenu's *membership* is still discovered from disk by the host — it
   * is genuinely dynamic — but which one is current is the frontend's fact,
   * and the frontend changes it by paths the host never sees.
   */
  activeTheme: string;
  /**
   * Whether Open Quickly is available. Always true: the frontmost card's
   * project is the search root when there is one, and the user's default
   * project directory is the root when there is not — so there is no deck
   * state in which the command has nowhere to look. Gates File ▸ Open
   * Quickly, which keeps the field so the host contract is unchanged.
   */
  openQuickly: boolean;
  /**
   * A chord-capture surface is armed: the Keyboard pane is recording a
   * chord, and every key the user presses is an answer rather than a
   * command. While true, the host parks every key equivalent in the menu
   * bar (restoring them on disarm), so a chord that currently means
   * something falls through to the web view to be recorded instead of
   * firing — AppKit's key-equivalent scan runs before the web view sees a
   * keydown, and detaching is the only way through it. A chord on an item
   * the host never releases this way (there are none today) would be eaten,
   * not recorded.
   */
  captureArmed: boolean;
  /**
   * An app-modal wizard — `ConfigureTug`, `UpdateTug` or `VersionGate` —
   * is on screen, so nothing may change the number of cards on the deck
   * ([B01]). Radix traps the web view; AppKit's menu bar is not trapped, and
   * ⌘N under an open wizard would otherwise open a Session card behind it.
   *
   * The fact rides the push twice, because enablement has two tiers ([B02]).
   * Every `changesCardCount` registry entry has it folded into its own gate
   * in `commands`, and this field is what the host reads for the items it
   * still validates by hand — New Session, New Jot, About, Settings,
   * Keyboard Shortcuts, and the Open Recent entries. No chord is detached:
   * a dimmed item eats its chord with a beep, which is the wanted answer.
   */
  appModalOpen: boolean;
}

/**
 * What a body page posts as `menuState`: the key card's blocks alone
 * ({@link bodyMenuPayload}). The deck's facts are the shell's.
 */
export type MenuStateBodyPayload = Pick<
  MenuStatePayload,
  "session" | "file" | "document" | "edit" | "commands"
>;

/**
 * Project the deck store snapshot into the menu-relevant shape.
 *
 * `spaces` is the second input because the level above the deck is not IN the
 * deck: `DeckState` is one workspace's arrangement, and the Window menu's
 * Workspaces section lists all of them. It defaults to a single unnamed
 * workspace's worth of nothing, which is what a caller with no spaces store —
 * every unit test of the pane projection — should see.
 *
 * Exported for unit tests. The pane projection marks the focused pane (the
 * last in z-order) and lists every pane in creation order, so the Window
 * menu's rows hold still as the user raises one after another.
 *
 * Pane names come from {@link paneTitleBarTextFor} — the same string the
 * pane's own title bar renders — so the Window menu, the slot-stack picker,
 * and the title bar cannot disagree about what a pane is called. That read
 * folds in the live `cardTitleStore` override and, behind it, what the
 * durable record says a card that is not standing holds ([B05]) — neither of
 * which is deck state. The publisher wiring below subscribes to both stores
 * as well as to the deck, so a card that renames itself renames its menu
 * entry.
 */
export function projectDeckState(
  state: DeckState,
  spaces: SpacesSnapshot = EMPTY_SPACES_SNAPSHOT,
): MenuStateDeckProjection {
  const stacks = state.panes;
  const cardsById = new Map(state.cards.map((c) => [c.id, c]));
  const focusedStack = stacks.length > 0 ? stacks[stacks.length - 1] : null;
  const focusedId = focusedStack ? focusedStack.id : null;
  // The Window menu lists panes in a STABLE order, never z-order: choosing a
  // row raises its pane, and a list sorted by z-order would then move the row
  // the user just chose to the top — the reader chases the entry they want.
  // The key is creation order: `state.cards` only ever grows by appending
  // (and serializes in that order), while a raise reorders `state.panes` and
  // leaves `cards` alone. A pane sorts by the earliest card it holds, so it
  // keeps its row however often it is raised. The focused pane is still
  // marked by `focused`, which is all the checkmark reads.
  //
  // The rows fall in three sections, in this order: sidebar cards, session
  // cards, then every other card (text cards and the rest). A pane holding a
  // session card is a session row whatever else is tabbed into it.
  //
  // Sidebar panes sort as a group of their own, BEFORE every deck pane. The
  // window rail is saved apart from each workspace's deck and rejoined behind
  // it at load and on a workspace switch, so a sidebar card's place in
  // `state.cards` relative to a deck card does not survive either one; an
  // interleaved order would move rows across a relaunch. The sidebar group
  // takes the registry's order, which is the same on every launch, so those
  // rows are a fixed head to the list. The deck panes follow, each section in
  // creation order, which is what puts a newly opened card on the last row of
  // its own section.
  const cardOrder = new Map(state.cards.map((c, i) => [c.id, i]));
  const creationRank = (s: (typeof stacks)[number]): number => {
    let rank = Number.POSITIVE_INFINITY;
    for (const cid of s.cardIds) {
      const i = cardOrder.get(cid);
      if (i !== undefined && i < rank) rank = i;
    }
    return rank;
  };
  const sidebarOrder = new Map<string, number>();
  for (const [componentId, registration] of getAllRegistrations()) {
    if (registration.layoutRole === "sidebar") {
      sidebarOrder.set(componentId, sidebarOrder.size);
    }
  }
  /** A sidebar pane's place in the registry's order; undefined for a deck pane. */
  const railRank = (s: (typeof stacks)[number]): number | undefined => {
    let rank: number | undefined;
    for (const cid of s.cardIds) {
      const c = cardsById.get(cid);
      const i = c === undefined ? undefined : sidebarOrder.get(c.componentId);
      if (i !== undefined && (rank === undefined || i < rank)) rank = i;
    }
    return rank;
  };
  const panes = stacks
    .map((s, zIndex) => {
      const activeCard = cardsById.get(s.activeCardId);
      const sidebarRank = railRank(s);
      const section: MenuStatePaneSection =
        sidebarRank !== undefined
          ? "sidebar"
          : s.cardIds.some((cid) => cardsById.get(cid)?.componentId === SESSION_COMPONENT_ID)
            ? "session"
            : "other";
      return {
        entry: {
          id: s.id,
          title: paneTitleBarTextFor(s, cardsById),
          focused: s.id === focusedId,
          cardCount: s.cardIds.length,
          closable: activeCard?.closable ?? false,
          section,
        },
        group: PANE_SECTION_ORDER[section],
        rank: sidebarRank ?? creationRank(s),
        zIndex,
      };
    })
    .sort((a, b) => a.group - b.group || a.rank - b.rank || a.zIndex - b.zIndex)
    .map(({ entry }) => entry);

  const focusedActiveCard = focusedStack
    ? cardsById.get(focusedStack.activeCardId)
    : undefined;
  const activeCard: MenuStateActiveCard | null = focusedActiveCard
    ? {
        cardId: focusedActiveCard.id,
        component: focusedActiveCard.componentId,
        closable: focusedActiveCard.closable,
      }
    : null;

  // How many panes share the focused pane's slot.
  //
  // The two "focused"s here are not the same concept, so the invariant is
  // worth stating: `focusedStack` is `panes[panes.length - 1]` (z-order top),
  // while the chord this gates dispatches to the FIRST RESPONDER, which is
  // `activePaneId`'s pane. They agree because every raise path moves the pane
  // to the end of the array and writes `activePaneId` in the same commit, so
  // whenever `activePaneId` is set its pane IS the last element. The
  // `undefined` guard covers the one state where they part — a deselected
  // deck, where the array still has a last element and no pane is the first
  // responder. Reveal Stack acts on a specific pane's stack; with nothing
  // selected there is no such pane, and a command that silently picks one for
  // the user is the non-obvious-target failure.
  const stackDepth =
    state.activePaneId === undefined
      ? 0
      : slotStackOf(state, focusedStack?.slot).length;

  // The focused pane's width, on the same two gates the title bar's width
  // popup already renders itself behind: a pane is width-settable when one
  // is selected and it is not a rail. Reading the same conditions here is
  // what keeps the menu's three rows and the popup's three rows from ever
  // disagreeing about which is checked.
  const focusedIsRail =
    focusedStack?.cardIds.some((cid) => {
      const card = cardsById.get(cid);
      return card !== undefined && isSidebarCard(card.componentId);
    }) ?? false;
  const cardWidth =
    state.activePaneId === undefined || focusedStack === null || focusedIsRail
      ? null
      : { preset: focusedStack.widthPreset ?? null };

  // Bullseye rides BOTH of the width row's gates, and the rail one is the
  // reason this row and that row now read alike: a sidebar card is pinned to a
  // deck edge and is holding a place open there, so it no longer takes the
  // posture at all ([D131]). `DeckManager.toggleBullseye` is where that refusal
  // lives; answering `null` here is what keeps the menu from offering a press
  // the store would swallow. `on` reads the DERIVED id, so the menu's check
  // mark can never disagree with the geometry — one rule answers both.
  const bullseye =
    state.activePaneId === undefined || focusedStack === null || focusedIsRail
      ? null
      : { on: bullseyePaneIdOf(state) === focusedStack.id };

  // The fold rides the same two gates: a pane is foldable when one is
  // selected and it is not a rail, and `setPaneFolded` refuses a rail for the
  // same reason the width row does not offer one a preset ([B05]). `folded`
  // reads the pane's own flag, which is what the deck commit writes.
  const cardFold =
    state.activePaneId === undefined || focusedStack === null || focusedIsRail
      ? null
      : { folded: focusedStack.folded === true };

  // Every registered sidebar card, open or not. The set comes from the
  // registry rather than from the deck, because a hidden card's row still
  // has to draw itself and say "hidden"; registration is a boot step, so the
  // keys are the same on every flush.
  //
  // `focused` IS the first responder, taking the same `activePaneId` guard
  // the three facts above take, because the mark is the ladder read back and
  // the ladder's own top rung is `getFirstResponderCardId()`. A deselected
  // deck is exactly the state where the z-frontmost pane and the first
  // responder part — the array still has a last element and no pane holds
  // the keyboard — and reading the z-frontmost there would draw the mixed
  // mark and promise Hide over a click that activates.
  const sidebars: Record<string, SidebarMenuFact> = {};
  for (const [componentId, registration] of getAllRegistrations()) {
    if (registration.layoutRole !== "sidebar") continue;
    const instance = state.cards.find((c) => c.componentId === componentId);
    sidebars[componentId] = {
      // Showing, not present: a hidden rail parks its members on the deck.
      showing: instance !== undefined && isSidebarStanding(state, componentId),
      side: sidebarSide(state.imposition, componentId),
      pinned: isSidebarPinned(state.imposition, componentId),
      focused:
        instance !== undefined &&
        state.activePaneId !== undefined &&
        instance.id === focusedActiveCard?.id,
    };
  }

  // Centering is a fact about the ARRANGEMENT, not about the selection, so it
  // takes none of the gates above: it moves the band, and the band is the
  // deck's. Under fit the strip does not exist and no slot has anywhere to
  // travel to, which is why the count is the kind's only under flow.
  const reachableSlots =
    state.imposition.kind === undefined ||
    impositionLayout(state.imposition) !== "flow"
      ? 0
      : slotCount(state.imposition.kind);

  return {
    panes,
    spaces: spaces.spaces.map((space) => ({
      id: space.id,
      name: space.name,
      active: space.id === spaces.activeSpaceId,
    })),
    spaceThemesDiffer: spaceThemesDiffer(spaces),
    activeCard,
    selectionActive: state.activePaneId !== undefined,
    stackDepth,
    visibleCardCount: visibleCardCount(state),
    focusedActiveCardId: focusedActiveCard?.id ?? null,
    cardWidth,
    bullseye,
    cardFold,
    reachableSlots,
    // Like the slot count, a fact about the arrangement and not the
    // selection: Equalize All Heights acts on every slot.
    equalizableSlots: equalizableSlotsOf(state).length,
    sidebars,
  };
}

/**
 * The unit tests' clock: a microtask, with a release that keeps a flush
 * cancelled before the queue drains from running.
 */
function scheduleMicrotask(flush: () => void): CancelAfterPaint {
  let live = true;
  queueMicrotask(() => {
    if (live) flush();
  });
  return () => {
    live = false;
  };
}

/**
 * Diff-and-coalesce publisher. Holds the latest inputs, schedules a
 * microtask flush on any change, and posts through the injected sink
 * only when the serialized payload differs from the last one sent.
 *
 * The sink is injected so unit tests can observe posts directly; the
 * production sink is {@link postMenuState}.
 */
export class HostMenuStatePublisher {
  private readonly post: (payload: MenuStatePayload) => void;
  /**
   * When a scheduled flush runs. Production hands in {@link scheduleAfterPaint}
   * so the projection, the validation walk and the host post leave the
   * gesture's task; the default microtask is the unit tests' clock.
   * The scheduler returns the flush's release ([L27]).
   */
  private readonly schedule: (flush: () => void) => CancelAfterPaint;
  private deckProjection: MenuStateDeckProjection = {
    panes: [],
    spaces: [],
    spaceThemesDiffer: false,
    activeCard: null,
    selectionActive: false,
    stackDepth: 0,
    visibleCardCount: 0,
    focusedActiveCardId: null,
    cardWidth: null,
    bullseye: null,
    cardFold: null,
    reachableSlots: 0,
    equalizableSlots: 0,
    sidebars: {},
  };
  /**
   * Per-card dev blocks. Every mounted session card publishes its own
   * block unconditionally; the flush (not the card) decides which one
   * rides the payload, by checking the focused pane's active card.
   */
  private readonly sessionBlocks = new Map<string, MenuStateSessionBlock>();
  /**
   * Per-card File blocks, same rider discipline as {@link sessionBlocks}:
   * every mounted Text card publishes its own; the flush picks the one
   * whose card is the focused pane's active card.
   */
  private readonly fileBlocks = new Map<string, MenuStateFileBlock>();
  /**
   * Per-card document-surface blocks, same rider discipline. Published by
   * the surface that owns zoom rather than by the card, so a viewer card
   * claims the host's zoom chords only while it is actually showing a
   * document that can be zoomed.
   */
  private readonly documentBlocks = new Map<string, MenuStateDocumentBlock>();
  /**
   * Edit-menu capabilities of the current first responder. A single
   * publisher (the responder-chain provider) feeds this; defaults to
   * all-disabled until the first push.
   */
  private editCapabilities: MenuStateEditBlock = EMPTY_EDIT_CAPABILITIES;
  /**
   * The chain the command predicates ask. Registered by the responder-chain
   * provider at mount; until then the gates compute against a chain that
   * handles nothing, which is the truth before anything is mounted.
   */
  private validationChain: MenuValidationChain = NO_CHAIN;
  /** The facts the last flush computed its gates from. */
  private lastFacts: CommandMenuFacts = EMPTY_MENU_FACTS;
  /**
   * What the slot verbs could do right now, asked rather than stored.
   *
   * A source and not a value because the fact reads the layout selection's
   * ladder, whose lower rungs are not deck state: the Cards list's cursor is a
   * module variable nothing subscribes to. Reading it at flush time means the
   * answer is as fresh as whatever triggered the flush, and the two inputs
   * that move on their own — the selection store and the cursor — schedule one
   * (see {@link initHostMenuState}).
   */
  private slotFactSource: (() => CommandMenuFacts["slot"]) | null = null;
  /**
   * Which directions a focus move could take right now, asked rather than
   * stored — for {@link slotFactSource}'s reason one axis over. The fact reads
   * the runs the deck's places divide, and a run is a MEASUREMENT off the store
   * rather than a field of `DeckState`, so it cannot be projected: it has to be
   * asked at flush time, where the answer is as fresh as whatever caused the
   * flush.
   */
  private focusTravelFactSource:
    | (() => CommandMenuFacts["focusTravel"])
    | null = null;
  /**
   * Asked for {@link CommandMenuFacts.focusTrail} on every flush, never
   * stored: the trail lives on the deck store and not in `DeckState`, so it
   * cannot be projected, {@link focusTravelFactSource}'s reason again.
   */
  private focusTrailFactSource:
    | (() => CommandMenuFacts["focusTrail"])
    | null = null;
  /** Recent-document MRU, mirrored outward for the Open Recent submenu. */
  private recentDocuments: string[] = [];
  /** The active theme, for the Theme submenu's checkmark. */
  private activeTheme: string = BASE_THEME_NAME;
  /** Whether a chord capture is armed (see {@link MenuStatePayload.captureArmed}). */
  private captureArmed = false;
  /** Whether an app-modal wizard is up (see {@link MenuStatePayload.appModalOpen}). */
  private appModalOpen = false;
  /** Whether `UpdateTug` specifically is up (see {@link CommandMenuFacts.updateTugOpen}). */
  private updateTugOpen = false;
  /** The gates of the last flush, for {@link lastGateFor}. */
  private lastGates: Record<string, MenuCommandGate> = {};
  private lastSent: string | null = null;
  /** The release of the one scheduled flush; null when none is pending. */
  private cancelFlush: CancelAfterPaint | null = null;

  constructor(
    post: (payload: MenuStatePayload) => void,
    schedule: (flush: () => void) => CancelAfterPaint = scheduleMicrotask,
  ) {
    this.post = post;
    this.schedule = schedule;
  }

  /** Register the closure the flush asks for {@link CommandMenuFacts.column}. */
  setSlotFactSource(source: () => CommandMenuFacts["slot"]): void {
    this.slotFactSource = source;
    this.scheduleFlush();
  }

  /** Register the closure the flush asks for
   *  {@link CommandMenuFacts.focusTravel}. */
  setFocusTravelFactSource(
    source: () => CommandMenuFacts["focusTravel"],
  ): void {
    this.focusTravelFactSource = source;
    this.scheduleFlush();
  }

  /** Register the closure the flush asks for
   *  {@link CommandMenuFacts.focusTrail}. */
  setFocusTrailFactSource(
    source: () => CommandMenuFacts["focusTrail"],
  ): void {
    this.focusTrailFactSource = source;
    this.scheduleFlush();
  }

  setDeckProjection(projection: MenuStateDeckProjection): void {
    this.deckProjection = projection;
    this.scheduleFlush();
  }

  setSessionBlock(cardId: string, block: MenuStateSessionBlock): void {
    this.sessionBlocks.set(cardId, block);
    this.scheduleFlush();
  }

  clearSessionBlock(cardId: string): void {
    if (!this.sessionBlocks.delete(cardId)) return;
    this.scheduleFlush();
  }

  setDocumentBlock(cardId: string, block: MenuStateDocumentBlock): void {
    this.documentBlocks.set(cardId, block);
    this.scheduleFlush();
  }

  clearDocumentBlock(cardId: string): void {
    if (!this.documentBlocks.delete(cardId)) return;
    this.scheduleFlush();
  }

  setFileBlock(cardId: string, block: MenuStateFileBlock): void {
    this.fileBlocks.set(cardId, block);
    this.scheduleFlush();
  }

  clearFileBlock(cardId: string): void {
    if (!this.fileBlocks.delete(cardId)) return;
    this.scheduleFlush();
  }

  setEditCapabilities(caps: MenuStateEditBlock): void {
    this.editCapabilities = caps;
    this.scheduleFlush();
  }

  setValidationChain(chain: MenuValidationChain | null): void {
    this.validationChain = chain ?? NO_CHAIN;
    this.scheduleFlush();
  }

  setCaptureArmed(armed: boolean): void {
    this.captureArmed = armed;
    this.scheduleFlush();
  }

  /**
   * Publish whether an app-modal wizard is on screen ([B01]), and whether
   * the one holding the app is `UpdateTug` ([B04]).
   *
   * Both facts move together because one store answers both, and splitting
   * them into two setters would mean two flushes for one change.
   */
  setAppModalState(open: boolean, updateTugOpen: boolean): void {
    this.appModalOpen = open;
    this.updateTugOpen = updateTugOpen;
    this.scheduleFlush();
  }

  /**
   * The gate an item carried in the last flush, for readers outside the
   * push — the native layer of `resolveChord` joins each menu chord claim
   * to the enablement its own mirror computed, so the pane's shadowing
   * answer and the menu bar cannot disagree about the same item.
   */
  lastGateFor(menuItemId: string): MenuCommandGate | undefined {
    return this.lastGates[menuItemId];
  }

  /**
   * Recompute and republish because something the gates read outside this
   * publisher changed — today, a keymap binding. The flush is already
   * coalesced and diffed, so a call that changes nothing costs nothing.
   */
  refresh(): void {
    this.scheduleFlush();
  }

  setActiveTheme(theme: string): void {
    this.activeTheme = theme;
    this.scheduleFlush();
  }

  setRecentDocuments(paths: string[]): void {
    this.recentDocuments = paths;
    this.scheduleFlush();
  }

  /**
   * Join the registered chain to the flush's facts into the one value a
   * predicate reads.
   *
   * Delegating call by call rather than spreading the chain: the manager is
   * a class instance, so its methods live on the prototype and an object
   * spread would silently produce a source whose every query is undefined.
   */
  /**
   * The source as of the last flush, for in-page surfaces that show the
   * same commands the menu bar does. The facts are a snapshot; the chain
   * queries are live, which is what an in-page menu wants — it samples at
   * open time, and open time is after the flush that set the facts.
   */
  currentValidationSource(): CommandValidationSource {
    return this.validationSource(this.lastFacts);
  }

  private validationSource(menu: CommandMenuFacts): CommandValidationSource {
    const chain = this.validationChain;
    return {
      validateAction: (action) => chain.validateAction(action),
      validateActionInKeyCard: (action) => chain.validateActionInKeyCard(action),
      queryActionState: (action) => chain.queryActionState(action),
      queryActionStateInKeyCard: (action) => chain.queryActionStateInKeyCard(action),
      menu,
    };
  }

  private scheduleFlush(): void {
    if (this.cancelFlush !== null) return;
    let ran = false;
    const cancel = this.schedule(() => {
      ran = true;
      this.cancelFlush = null;
      perfMark("tug:menu-flush");
      this.flush();
      perfMark("tug:menu-flush-end");
    });
    // A scheduler that ran the flush inline has nothing left to release.
    if (!ran) this.cancelFlush = cancel;
  }

  /** Release a scheduled flush that has not run ([L27]). */
  dispose(): void {
    this.cancelFlush?.();
    this.cancelFlush = null;
  }

  private flush(): void {
    const {
      panes,
      spaces,
      spaceThemesDiffer,
      activeCard,
      selectionActive,
      stackDepth,
      visibleCardCount,
      focusedActiveCardId,
      cardWidth,
      bullseye,
      cardFold,
      reachableSlots,
      equalizableSlots,
      sidebars,
    } = this.deckProjection;
    const session =
      activeCard?.component === "session" && focusedActiveCardId !== null
        ? (this.sessionBlocks.get(focusedActiveCardId) ?? null)
        : null;
    const file =
      activeCard?.component === "text" && focusedActiveCardId !== null
        ? (this.fileBlocks.get(focusedActiveCardId) ?? null)
        : null;
    // Keyed by card rather than by component id: the block is published by
    // the surface that owns zoom, so the card only claims the chords while
    // that surface is actually mounted (a viewer card showing an image does
    // not).
    const document =
      focusedActiveCardId !== null
        ? (this.documentBlocks.get(focusedActiveCardId) ?? null)
        : null;
    // Open Quickly always has a root: the frontmost card's project, or the
    // default project directory when no card is bound.
    const openQuickly = true;
    const focusedPane = panes.find((pane) => pane.focused);
    // The gates are computed here, at the one place that holds both halves
    // of what a predicate needs: the chain, and the merged blocks. The
    // predicates then stay pure functions of their inputs, and the
    // recompute rides the flush that is already coalesced and diffed rather
    // than firing on every chain notification.
    const facts: CommandMenuFacts = {
      sessionCardFrontmost: activeCard?.component === "session",
      session:
        session === null
          ? null
          : {
              sessionBound: session.sessionBound,
              canInterrupt: session.canInterrupt,
              canChangeSettings: session.canChangeSettings,
              permissionMode: session.permissionMode,
              aiSummary: session.aiSummary,
              hasAssistantMessage: session.hasAssistantMessage,
              hasTurns: session.hasTurns,
              changesVisible: session.changesVisible,
              historyVisible: session.historyVisible,
              commitReady: session.commitReady,
              hasCustomName: session.hasCustomName,
              hasArc: session.hasArc,
              engine: session.engine,
              engineUnavailable: session.engineUnavailable,
            },
      fileGates: file === null ? null : computeFileMenuGates(file),
      openQuickly,
      paneCount: panes.length,
      focusedPaneCardCount: focusedPane?.cardCount ?? 0,
      visibleCardCount,
      focusedPaneActiveCardClosable: focusedPane?.closable ?? false,
      selectionActive,
      stackDepth,
      cardWidth,
      bullseye,
      // An unbound Session card is the one content card that does not fold:
      // its picker is the whole of it. Its block says so, and a Session card
      // with no block yet is treated the same way.
      cardFold:
        activeCard?.component === "session" && session?.sessionBound !== true
          ? null
          : cardFold,
      reachableSlots,
      equalizableSlots,
      sidebars,
      slot: this.slotFactSource?.() ?? null,
      focusTravel: this.focusTravelFactSource?.() ?? null,
      focusTrail: this.focusTrailFactSource?.() ?? null,
      // The same array the payload's Workspaces section is built from, so the
      // Delete row's gate and the rows it would delete from can never
      // disagree about how many there are ([P07]).
      spaceCount: spaces.length,
      spaceThemesDiffer,
      appModalOpen: this.appModalOpen,
      updateTugOpen: this.updateTugOpen,
    };
    this.lastFacts = facts;
    perfMark("tug:menu-facts");
    const commands = computeCommandCapabilities(this.validationSource(facts));
    perfMark("tug:menu-commands");
    this.lastGates = commands;
    const payload: MenuStatePayload = {
      panes,
      spaces,
      activeCard,
      selectionActive,
      stackDepth,
      session,
      file,
      document,
      edit: this.editCapabilities,
      commands,
      recentDocuments: this.recentDocuments,
      activeTheme: this.activeTheme,
      openQuickly,
      captureArmed: this.captureArmed,
      appModalOpen: this.appModalOpen,
    };
    const serialized = JSON.stringify(payload);
    perfMark("tug:menu-serialized");
    if (serialized === this.lastSent) return;
    this.lastSent = serialized;
    this.post(payload);
  }
}

/** Production sink: post to the Swift host; nothing outside a WKWebView (browser dev mode). */
function postMenuState(payload: MenuStatePayload | MenuStateBodyPayload): void {
  postToHost(menuStateToHost, payload);
}

/** The boot-time singleton behind the module-level publish functions. */
let activePublisher: HostMenuStatePublisher | null = null;

/**
 * The validity source as of the last flush — the same value the menu gates
 * were computed from, so an in-page surface that asks it cannot disagree
 * with the native menu about the same command.
 *
 * Returns an all-negative source before the first flush, which is the truth
 * at that point: nothing is focused and no card is frontmost.
 */
export function commandValidationSource(): CommandValidationSource {
  return activePublisher?.currentValidationSource() ?? {
    ...NO_CHAIN,
    menu: EMPTY_MENU_FACTS,
  };
}

/**
 * Wire the aggregator to the deck store. Called once at boot
 * (`main.tsx`) right after the DeckManager is constructed; publishes
 * the initial state immediately so the host's menu validation never
 * runs against a stale cache.
 */
export function initHostMenuState(deck: IDeckManagerStore): void {
  const publisher = new HostMenuStatePublisher(postMenuState, scheduleAfterPaint);
  activePublisher = publisher;
  const push = (): void => {
    publisher.setDeckProjection(
      projectDeckState(deck.getSnapshot(), deck.getSpacesSnapshot()),
    );
  };
  deck.subscribe(push);
  // The workspace list is the level above the deck, so it changes without any
  // deck mutation — a rename, a new workspace, a reorder. Its own subscription
  // re-projects; the publisher's diff swallows a push that changed nothing.
  deck.subscribeSpaces(push);
  // The slot verbs act on the layout selection, so the fact that gates their
  // menu items is asked at flush time rather than projected from deck state
  // ([P05]). Its two non-deck inputs push a flush themselves: the selection
  // store, and the Cards list's cursor.
  publisher.setSlotFactSource(() => resolveSlotMenuFact(deck));
  // The focus family's gate, per direction. It needs no subscription of its own:
  // its one non-deck input is the pair of measured runs, and a run only moves
  // when the canvas re-lays out, which pushes a projection anyway. What it must
  // NOT be is projected, because `projectDeckState` sees the state and not the
  // store the measurements live on.
  publisher.setFocusTravelFactSource(() =>
    focusTravelDirections(
      deck.getSnapshot(),
      { rail: deck.getRailRunHeight(), slot: deck.getSlotRunHeight() },
      deck.getFirstResponderCardId(),
    ),
  );
  // Back and Forward's gate. The trail moves only with an activation or a
  // close, each of which notifies the deck and so pushes a projection.
  publisher.setFocusTrailFactSource(() => ({
    back: deck.canGoBack(),
    forward: deck.canGoForward(),
  }));
  cardsSelectionStore.subscribe(() => {
    publisher.refresh();
  });
  subscribeLayoutCursorCard(() => {
    publisher.refresh();
  });
  // Session bindings appear/disappear without a deck mutation, and Open
  // Quickly's gate reads them — re-project so the flush recomputes it.
  cardSessionBindingStore.subscribe(push);
  // Pane names are the title bar's own text, which folds in a card's live
  // title override; that override is not deck state either, so a Session card
  // binding to a project would otherwise keep its stale Window-menu entry
  // until some unrelated deck mutation came along. The publisher already
  // diffs the serialized payload, so a push that changes nothing costs
  // nothing.
  cardTitleStore.subscribe(push);
  // And the durable half behind it: a card that is not standing takes its
  // name from the bindings ledger cache, which fills on a FRAME rather than
  // on any deck mutation. Without this the menu would hold whatever it could
  // say before the listing landed.
  spaceBindingsLedgerStore.subscribe(push);
  // Every chord the host applies is projected from the keymap registry, so a
  // rebind has to republish or the menu bar keeps the chord the user just
  // moved away.
  keymapRegistry.subscribe(() => {
    publisher.refresh();
  });
  // Arming a chord capture rides the same push: the host parks every key
  // equivalent while the pane records, so a bound chord falls through to be
  // captured instead of firing ([P15] — AppKit resolves ahead of the web
  // view, and detaching is the only way through its scan).
  // A capture armed in a body parks the same bar: the body says so over the
  // bus and the shell keeps the answer in `bodyChordCaptureStore`.
  const captureArmed = (): boolean => chordCaptureState.isArmed() || bodyChordCaptureStore.isArmed();
  chordCaptureState.subscribe(() => {
    publisher.setCaptureArmed(captureArmed());
  });
  bodyChordCaptureStore.subscribe(() => {
    publisher.setCaptureArmed(captureArmed());
  });
  // The two dictation items are gated on which composer registered which
  // handler, and a claim moving re-registers handlers without bumping the
  // chain's validation version — so the store's own emits republish. The
  // flush runs after paint, by which time the composer has re-rendered.
  dictationStore.subscribe(() => {
    publisher.refresh();
  });
  // An app-modal wizard freezes the deck's card count ([B01]). The fact rides
  // the push twice — folded into the `changesCardCount` entries' gates, and
  // as the top-level field the host reads for the items it still owns — so
  // one subscription feeds both tiers.
  appModalStore.subscribe(() => {
    publisher.setAppModalState(
      appModalStore.isOpen(),
      appModalStore.isOpenFor("update-tug"),
    );
  });
  // The native layer of `resolveChord`, joined from the registry's menu
  // claims and this publisher's own last-computed gates ([P15]). An item
  // whose enablement is not mirrored reads as enabled — the claim exists
  // because the item carries the chord, and "probably fires" is the honest
  // default for an item this mirror does not gate. Maker-menu items claim
  // only while the menu is visible; its hidden chords fall through.
  keymapRegistry.setEnvironment({
    nativeChords: () =>
      keymapRegistry.menuClaims().map((claim) => ({
        ...claim,
        enabled: publisher.lastGateFor(claim.menuItemId)?.enabled ?? true,
        claims: claim.menuItemId.startsWith("maker.")
          ? lastKnownMakerMode() === true
          : true,
      })),
  });
  // Settle the maker-mode fact the claims above read. Fire-and-forget: the
  // reply lands through the bridge's cache, and maker mode cannot change
  // without a page reload, so one round trip answers for the page's life.
  void getSettings();
  push();
}

/**
 * The ids of the menu items that belong to the key card rather than to the
 * deck: those whose command routes to the first responder or the key card,
 * and the native-routed ones AppKit performs on the first responder but
 * whose enablement is the page's own chain query (Cut, Copy, Paste, Delete,
 * Select All) — a body with its composer focused is the page whose chain
 * can answer, and the shell's answer, with nothing of its own focused, is
 * dark, which left ⌘X beeping at the menu bar from a body (row 5).
 */
const CARD_SCOPED_MENU_ITEMS: ReadonlySet<string> = new Set(
  COMMANDS.flatMap((entry) =>
    (entry.routing === "first-responder" ||
      entry.routing === "key-card" ||
      (entry.routing === "native" && entry.validate !== undefined)) &&
    entry.menuItemId !== undefined
      ? [entry.menuItemId]
      : [],
  ),
);

/**
 * The ids whose gate folds in the deck's app-modal flag. A body never sees
 * the modal — it is the shell's — so a body's gate for one of these, mirrored
 * from its own chain, would light an item the shell had just darkened: Open
 * Quickly… stayed enabled under UpdateTug while a body was the key card.
 * The shell's gate is the deck's answer, and a body posts none.
 */
const DECK_COUNT_MENU_ITEMS: ReadonlySet<string> = new Set(
  COMMANDS.flatMap((entry) =>
    entry.changesCardCount === true && entry.menuItemId !== undefined ? [entry.menuItemId] : [],
  ),
);

/**
 * What a body posts of a payload: the card-scoped blocks and the gates of the
 * key card's own menu items. The host merges these over the shell's payload
 * while the body's card is the key card; the deck's own facts —
 * panes, workspaces, recents, theme, the capture and modal flags — and the
 * gates of the deck's own commands, every `changesCardCount` entry among
 * them, stay the shell's.
 *
 * While the deck holds no selection (a canvas-background click cleared it),
 * the body posts an empty edit block and none of its gates. In the shell a
 * deselected card resigns first responder and the chain's answers fall to
 * the canvas; a body's chain is its one card and resigns nothing, so its
 * editor's Undo would stay lit over a deck with nothing selected. Its
 * session, file and document blocks still ride, as the shell's do for the
 * frontmost card.
 */
export function bodyMenuPayload(payload: MenuStatePayload): MenuStateBodyPayload {
  const keyed = payload.selectionActive;
  const commands: Record<string, MenuCommandGate> = {};
  if (keyed) {
    for (const [id, gate] of Object.entries(payload.commands)) {
      if (CARD_SCOPED_MENU_ITEMS.has(id) && !DECK_COUNT_MENU_ITEMS.has(id)) commands[id] = gate;
    }
  }
  return {
    session: payload.session,
    file: payload.file,
    document: payload.document,
    edit: keyed ? payload.edit : EMPTY_EDIT_CAPABILITIES,
    commands,
  };
}

/** The shell's menu facts a body last received, and the body's projection push. */
let shellMenuFacts: DeckMenuValue | null = null;
let bodyPush: (() => void) | null = null;

/**
 * A body received the shell's menu facts (the `deck.menu` store): re-project
 * from them. A no-op in the shell, which projects its own.
 */
export function applyShellMenuFacts(menu: DeckMenuValue): void {
  shellMenuFacts = menu;
  bodyPush?.();
}

/**
 * Wire the aggregator in a body page, over its one-card deck, and over the
 * deck view when the page's card lists the deck (`view`; null otherwise, when
 * the page knows no workspaces). The card's surfaces publish their blocks
 * through the same module functions they call in the shell; what reaches the
 * host is {@link bodyMenuPayload}.
 */
export function initBodyHostMenuState(deck: CardDeck, view: DeckView | null): void {
  const publisher = new HostMenuStatePublisher(
    (payload) => postMenuState(bodyMenuPayload(payload)),
    scheduleAfterPaint,
  );
  activePublisher = publisher;
  // The shell's arrangement facts, once it has sent them: a body's own deck
  // is its one card, which cannot say how many panes stand or what lies to
  // the right, so the gates it posts for the key card's items would read
  // dark for every Go, View and Window item that asks ([F19]). Until the
  // shell's facts arrive, the body projects its own.
  shellMenuFacts = null;
  const push = (): void => {
    publisher.setDeckProjection(
      (shellMenuFacts?.projection as MenuStateDeckProjection | undefined) ??
        projectDeckState(deck.getSnapshot(), view?.getSpacesSnapshot() ?? NO_SPACES),
    );
  };
  bodyPush = push;
  publisher.setFocusTravelFactSource(
    () => (shellMenuFacts?.focusTravel as CommandMenuFacts["focusTravel"] | undefined) ?? null,
  );
  publisher.setFocusTrailFactSource(
    () => (shellMenuFacts?.focusTrail as CommandMenuFacts["focusTrail"] | undefined) ?? null,
  );
  publisher.setSlotFactSource(
    () => (shellMenuFacts?.slot as CommandMenuFacts["slot"] | undefined) ?? null,
  );
  deck.subscribe(push);
  cardSessionBindingStore.subscribe(push);
  cardTitleStore.subscribe(push);
  keymapRegistry.subscribe(() => {
    publisher.refresh();
  });
  dictationStore.subscribe(() => {
    publisher.refresh();
  });
  push();
}

/**
 * Publish (or refresh) a session card's session block. Called by the dev
 * card's menu-state effect on every relevant store change; a no-op
 * before {@link initHostMenuState} runs (browser-dev edge — the boot
 * sequence wires the publisher before any card mounts in-app).
 */
export function publishSessionMenuState(cardId: string, block: MenuStateSessionBlock): void {
  activePublisher?.setSessionBlock(cardId, block);
}

/** Drop a session card's session block (card unmount / services teardown). */
export function clearSessionMenuState(cardId: string): void {
  activePublisher?.clearSessionBlock(cardId);
}

/**
 * Publish (or refresh) a Text card's menu block. Called by the
 * Text card's menu-state effect on every relevant snapshot change; a
 * no-op before {@link initHostMenuState} runs.
 */
export function publishFileMenuState(cardId: string, block: MenuStateFileBlock): void {
  activePublisher?.setFileBlock(cardId, block);
}

/**
 * Publish a document surface's claim on the host's zoom commands. Called by
 * the surface that owns zoom; a no-op before {@link initHostMenuState} runs.
 */
export function publishDocumentMenuState(
  cardId: string,
  block: MenuStateDocumentBlock,
): void {
  activePublisher?.setDocumentBlock(cardId, block);
}

/** Drop a document surface's zoom claim (surface unmount). */
export function clearDocumentMenuState(cardId: string): void {
  activePublisher?.clearDocumentBlock(cardId);
}

/** Drop a Text card's menu block (card unmount). */
export function clearFileMenuState(cardId: string): void {
  activePublisher?.clearFileBlock(cardId);
}

/**
 * Publish the current first responder's edit-menu capabilities. Called
 * by the responder-chain provider on every validation change (focus /
 * register / unregister); a no-op before {@link initHostMenuState} runs.
 */
export function publishEditMenuState(caps: MenuStateEditBlock): void {
  activePublisher?.setEditCapabilities(caps);
}

/**
 * Register (or clear, with null) the chain the command predicates ask.
 * Called by the responder-chain provider at mount; a no-op before
 * {@link initHostMenuState} runs.
 */
export function registerMenuValidationChain(chain: MenuValidationChain | null): void {
  activePublisher?.setValidationChain(chain);
}

/**
 * Recompute-and-publish hook for menu-capability changes that the chain's
 * validation version cannot see. Focus / register / unregister all bump
 * the version, but a capability can flip *within* a focused responder —
 * the canonical case is an editor's undo/redo depth changing as the user
 * types. The responder-chain provider registers its publish closure here;
 * substrates call {@link requestMenuStateRefresh} when such a flip
 * happens. Deliberately NOT a validationVersion bump: that would re-render
 * every chain-subscribed component on each keystroke. The publisher's
 * serialized diff suppresses no-op posts, so over-calling is cheap.
 *
 * The closure republishes the edit block and the command gates together —
 * one walk of the chain answers both, and a caller that could refresh one
 * without the other would be able to make them disagree.
 */
let menuCapsRefresher: (() => void) | null = null;

/** Register (or clear, with null) the provider's recompute-and-publish closure. */
export function registerMenuCapsRefresher(refresh: (() => void) | null): void {
  menuCapsRefresher = refresh;
}

/** Ask the provider to recompute and republish the menu capabilities. */
export function requestMenuStateRefresh(): void {
  menuCapsRefresher?.();
}

/**
 * Publish the recent-document list to the host (File ▸ Open Recent). A
 * no-op before {@link initHostMenuState} runs; the recents module calls
 * it at boot and on every list change.
 */
export function publishRecentDocuments(paths: string[]): void {
  activePublisher?.setRecentDocuments(paths);
}

/**
 * Publish the active theme (View ▸ Theme's checkmark). Called by the theme
 * provider on mount and on every change; a no-op before
 * {@link initHostMenuState} runs.
 *
 * The host used to read this from tugbank on every menu open — a subprocess
 * read inside `menuNeedsUpdate`, on the path that has to finish before the
 * menu can draw. It read tugbank because the frontend changes the theme by
 * paths the host never sees (Next Theme, the Settings pane), and a value
 * cached at selection time would go stale. Pushing it closes that gap
 * without the read: the frontend tells the host every time it changes.
 */
export function publishActiveTheme(theme: string): void {
  activePublisher?.setActiveTheme(theme);
}
