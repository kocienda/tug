/**
 * TextCard — the Text card body: open a text file from disk, edit it in
 * a `TugTextCardEditor`, and save it in one of two modes.
 *
 * Save modes (from the deck-wide `save-mode` default, resolved by the
 * store): **manual** — the classic document model, with dirty state, a
 * crash-safety set-aside record, explicit Save / Save As… / Save a Copy… /
 * Revert / Reload, and a close guard that prompts when the buffer is dirty;
 * **automatic** — live autosave-in-place with no dirty state, where closing
 * is always safe. The card bag persists positions only
 * (`{ path, anchor, scrollTop }`); content comes from disk (or the aside)
 * on restore.
 *
 * Body states, rendered from the store snapshot:
 *
 *   - `empty`   — a `TugFileChooser` open surface (type a path, or the
 *     native Browse picker); Enter / Open binds the card to the path.
 *   - `loading` — quiet placeholder while the first read is in flight.
 *   - `ready`   — the editor. Mounted ONCE per file binding and kept
 *     mounted across every autosave sub-state (clean / editing /
 *     writing / conflict) — the conflict banner renders ALONGSIDE the
 *     editor, never in its place, so scroll, selection, and the undo
 *     stack survive the moment the user must choose ([L26]: one
 *     component, stable key/type/renderer across the transition).
 *   - `error`   — read failure detail with a Try Again affordance.
 *
 * Conflict UX: automatic mode renders a card-scoped `TugPaneBanner`
 * (error variant) whose footer buttons drive `store.resolveConflict` —
 * "Reload from disk" replaces the buffer, "Keep mine" re-issues the write
 * against the disk hash the conflict reported. Manual mode raises the modal
 * save sheets (see `text-card-save-sheets`) for external-change,
 * missing-file, revert, reload, and open-time aside conflicts. Either way
 * the buffer is preserved until the user chooses.
 *
 * Read-only files: the store never arms autosave and the editor
 * mounts read-only; the title shows a lock suffix.
 *
 * Laws: [L02] all rendering from the store via `useSyncExternalStore`;
 * [L03] lifecycle registrations in `useLayoutEffect`; [L06] no React
 * state for appearance; [L09]/[L10] the card supplies content only —
 * pane owns geometry/chrome; [L23]/[L26] see body-state notes above.
 *
 * @module components/tugways/cards/text-card
 */

import "./text-card.css";

import React, {
  useCallback,
  useEffect,
  useId,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { useSyncExternalStore } from "@/lib/gesture-scope";

import { TextCardStore, type FilePositions } from "@/lib/text-card-store";
import { describeFileReadError } from "@/lib/file-read-error-copy";
import { saveText } from "@/lib/text-card-save-text";
import { unfoldCardForBiddenSurface, useIsCardFolded } from "@/lib/card-fold";
import { cardTitleStore } from "@/lib/card-title-store";
import {
  paneTitleBarItemsStore,
  type PaneTitleBarItem,
} from "@/lib/pane-title-bar-items-store";
import { useCardChromeTeardown } from "@/components/tugways/use-card-chrome-teardown";
import {
  notifyOpenCardsChanged,
  registerOpenCard,
  unregisterOpenCard,
} from "@/lib/open-card-registry";
import { registerCardCloseGuard } from "@/lib/card-close-guard";
import {
  publishFileMenuState,
  clearFileMenuState,
} from "@/lib/host-menu-state";
import { readSaveMode } from "@/lib/open-file-in-card";
import { reserveUntitledNumber } from "@/lib/untitled-naming";
import { noteRecentDocument } from "@/lib/recent-documents";
import { openPathInOS } from "@/lib/os-open";
import { useTugSheet } from "@/components/tugways/tug-sheet";
import { useAppEnvironment, useCardEnvironment } from "../use-environment";
import { cardActiveOf } from "@/lib/card-environment";
import { deckTrace } from "@/deck-trace";
import { useFileSaveSheets } from "./text-card-save-sheets";
import type { CompareSheetChoice } from "./text-card-save-sheets";
import { buildTwoTextDiffPayload } from "@/lib/diff/two-text-diff";

import {
  removeAssetWithUndo,
  TugTextCardEditor,
  type TugTextCardEditorHandle,
} from "../tug-text-card-editor";
import { AssetProjection } from "@/lib/asset-projection";
import { AttachmentPreview } from "./attachment-preview";
import { TugFileChooser, useFileChooserHost } from "../tug-file-chooser";
import { TugPaneBanner } from "../tug-pane-banner";
import { TugPushButton } from "../tug-push-button";
import { TugInlineAlert } from "../tug-inline-alert";
import {
  TextCardFindBar,
  type TextCardFindBarHandle,
} from "./text-card-find-bar";
import { findBarStopCount } from "../tug-find-bar";
import { TugLabel } from "../tug-label";
import { presentCardSettingsSheet } from "./card-settings-sheet";
import { TextCardStatusBar } from "./text-card-status-bar";
import { TugMarkdownBlock } from "../tug-markdown-block";
import { documentFindEngine } from "../document-find-engine";
import { useTextCardSettings } from "@/lib/use-text-card-settings";
import { EditorStatsStore } from "@/lib/editor-stats-store";
import {
  MARKDOWN_LANGUAGE_ID,
  extensionForLanguageId,
  languageIdForPath,
} from "@/lib/language-registry";
import type { LineEnding } from "@/lib/text-card-store";
import { isPathPickerAvailable, pickPath } from "@/lib/native-path-picker";
import {
  useCardId,
  useCardStatePreservation,
} from "../use-card-state-preservation";
import { useResponderChain } from "../responder-chain-provider";
import { useResponder } from "../use-responder";
import { useFocusManager } from "../use-focusable";
import { useCycleMode } from "./use-cycle-mode";
import { useCardDelegate, useCardLifecycle } from "@/lib/card-lifecycle";
import { TUG_ACTIONS } from "../action-vocabulary";
import { openAttachmentPath } from "@/lib/open-attachment";
// Installs the path-preview opener an image or PDF link reaches.
import "./open-app-preview";
import { previewImageUrl, readPreviewHref } from "@/lib/markdown-preview-links";
import { helpAnchorSlug } from "@/lib/help-docs";
import { requestMenuStateRefresh } from "@/lib/host-menu-state";
import { isDictationAvailable } from "@/lib/dictation-bridge";
import {
  dictationStore,
  useDictationFace,
  useDictationFocusRelease,
} from "@/lib/dictation-store";
import { dictationHandleFor } from "../editor-kit/dictation-span";

// ---------------------------------------------------------------------------
// Keyboard-focus cycle ([P09]/[P10])
// ---------------------------------------------------------------------------

/**
 * The Text card's cycle stops all register in one group. `CycleScope` keys the
 * group into this card's own focus mode, so two Text cards on screen never
 * share a walk.
 */
const TEXT_CARD_CYCLE_GROUP = "text-card-cycle";

/**
 * The find bar's consecutive stops — query field, the options control, the
 * two navigation arrows ([D122]), and while the replace row shows the
 * replacement field, Replace and Replace All — walked before the status strip
 * because the bar sits above it: the walk reads the card downward from the
 * editor, the same order the Session card teaches. The strip starts past the
 * bar's largest span, so the row's three stops never land on its popups.
 */
const TEXT_CARD_CYCLE_ORDER_FIND_BASE = 4;
/**
 * The status strip's settable cluster, walked in the order it reads: the
 * Preview toggle, the file-type popup, the line-ending popup. The toggle is
 * there only for a Markdown buffer; its slot stays reserved when it is not,
 * so the popups keep their orders whichever file is open.
 */
const TEXT_CARD_CYCLE_ORDER_PREVIEW =
  TEXT_CARD_CYCLE_ORDER_FIND_BASE + findBarStopCount(true);
/**
 * The editor is LAST, matching the Session card. The lowest order in a group
 * is the engine's seed seat when the group's membership changes, and this
 * editor is a responder with a focus CONTRACT — a seed landing on it GRANTS
 * real DOM focus rather than merely ringing ([P06] `grantTextSurface`), so a
 * ring-only stop holds that seat instead.
 *
 * ⌥⇥ still rings the editor when the caret is in it: entering a mode keeps the
 * key view where the keyboard already is rather than seeding
 * (`enterModeAtKeyView`), and that landing is a movement, so the stop parks.
 */
const TEXT_CARD_CYCLE_ORDER_EDITOR = 19;

/** What the Markdown preview renders, and the mount it renders in. */
interface TextCardPreview {
  /** The buffer's text when the snapshot was taken. */
  text: string;
  /** Keys the rendered block: a new snapshot is a new mount. */
  epoch: number;
}

// ---------------------------------------------------------------------------
// Bag payload
// ---------------------------------------------------------------------------

/** Positions-only persistence payload — never file content. */
export interface TextCardBagContent {
  /** Bound file path; null for an untitled draft. */
  path: string | null;
  /** Draft id for an untitled buffer (content autosaves under the
   * drafts directory); null for a path-bound card. */
  draftId: string | null;
  /** True when the buffer is a manual-mode untitled buffer —
   * restore re-enters `openUntitled` and finds the aside. */
  untitled: boolean;
  /** Session number behind the untitled name ("Untitled-2", …); null
   * for a titled card or a legacy bag. */
  untitledNumber: number | null;
  /** Selection anchor (fixed end). */
  anchor: { line: number; ch: number };
  /** Selection head (caret / moving end). Absent in a legacy bag →
   * restore collapses to `anchor`. */
  head?: { line: number; ch: number };
  scrollTop: number;
  /**
   * A one-time reveal target for a fresh open-from-click (a tool-call
   * file-ref): on first bind the card reveals + flashes this passage
   * instead of silently restoring a viewport. Never written by the
   * persistence save path — only the open seed carries it.
   */
  revealOnOpen?: {
    line: number;
    endLine?: number;
    columns?: readonly [number, number];
  };
}

/** Narrow an unknown `{ line, ch }` pair, or undefined. */
function coerceLineCh(
  value: unknown,
): { line: number; ch: number } | undefined {
  if (value === null || typeof value !== "object") return undefined;
  const obj = value as Record<string, unknown>;
  if (typeof obj.line !== "number" || typeof obj.ch !== "number") {
    return undefined;
  }
  return { line: obj.line, ch: obj.ch };
}

/** Narrow an unknown restored bag payload. */
function coerceBagContent(state: unknown): TextCardBagContent | null {
  if (state === null || typeof state !== "object") return null;
  const obj = state as Record<string, unknown>;
  const path = typeof obj.path === "string" ? obj.path : null;
  const draftId = typeof obj.draftId === "string" ? obj.draftId : null;
  if (path === null && draftId === null) return null;
  const anchor = coerceLineCh(obj.anchor) ?? { line: 1, ch: 0 };
  return {
    path,
    draftId,
    untitled: obj.untitled === true,
    untitledNumber:
      typeof obj.untitledNumber === "number" ? obj.untitledNumber : null,
    anchor,
    head: coerceLineCh(obj.head),
    scrollTop: typeof obj.scrollTop === "number" ? obj.scrollTop : 0,
    revealOnOpen: coerceRevealOnOpen(obj.revealOnOpen),
  };
}

/** Narrow an unknown `{ line, endLine?, columns? }` reveal target, or
 *  undefined. */
function coerceRevealOnOpen(
  value: unknown,
):
  | { line: number; endLine?: number; columns?: readonly [number, number] }
  | undefined {
  if (value === null || typeof value !== "object") return undefined;
  const obj = value as Record<string, unknown>;
  if (typeof obj.line !== "number") return undefined;
  const raw = obj.columns;
  const columns =
    Array.isArray(raw) && typeof raw[0] === "number" && typeof raw[1] === "number"
      ? ([raw[0], raw[1]] as const)
      : undefined;
  return {
    line: obj.line,
    endLine: typeof obj.endLine === "number" ? obj.endLine : undefined,
    columns,
  };
}

/**
 * The masthead's second line for a buffer that is not a file yet — the
 * stand-in rung of the document description ladder ([D132]). A draft does sit
 * on disk, under the Tug drafts directory, but not anywhere the reader put it,
 * and the line's question is where the document LIVES.
 *
 * Two words, in the slot's own terms. The line holds a PATH once there is one,
 * so its stand-in answers the same question a path answers rather than
 * restating the save state the line below it already carries — "Not saved to a
 * file" over "Draft" said one thing twice, in a sentence where the rest of the
 * ladder shows a place. The tier tells the two apart by TYPE: a stand-in is
 * italic where a real path is not.
 */
const UNNAMED_PLACE = "No file";

// ---------------------------------------------------------------------------
// TextCardContent
// ---------------------------------------------------------------------------

export function TextCardContent({ cardId }: { cardId: string }) {
  // One autosave engine per mounted card body. Disk is authoritative
  // and positions ride the bag, so recreating the store on a cold
  // remount is cheap — it re-reads the file.
  const [store] = useState(() => new TextCardStore({ saveMode: readSaveMode() }));
  const snapshot = useSyncExternalStore(store.subscribe, store.getSnapshot);
  const isManual = snapshot.saveMode === "manual";
  const isDirty = snapshot.saveState !== "clean";
  // Bound to a file the USER chose. An untitled buffer has a path too, but
  // it is a drafts-directory name nobody typed and nothing outside this card
  // should be shown it.
  const isBoundFile = snapshot.path !== null && snapshot.draftId === null;
  const editorRef = useRef<TugTextCardEditorHandle | null>(null);
  const manager = useResponderChain();
  const cardLifecycle = useCardLifecycle();
  const focusManager = useFocusManager();
  const senderId = useId();

  // Pane-modal sheet host for the manual save/close/conflict sheets.
  // `renderSheet()` is mounted once in the card body.
  const { showSheet, renderSheet } = useTugSheet();
  // Whether the card's pane is folded ([B10]) — read where the card has to
  // ACT on it: the conflict surfaces wait for the unfold, and the masthead
  // names the conflict while they do.
  const folded = useIsCardFolded(cardId);
  // Every sheet this card raises is presented over an OPEN card. A sheet the
  // user asked for — Save, Revert, Reload, the close guard's — opens the fold
  // first and then appears exactly where it does on an open card ([B09]); the
  // conflict sheets, which nobody asked for, wait for the unfold instead
  // (their effects below), so by the time they reach here this is a no-op.
  const showSheetUnfolded = useCallback<typeof showSheet>(
    (options) => {
      unfoldCardForBiddenSurface(cardId);
      return showSheet(options);
    },
    [cardId, showSheet],
  );
  const sheets = useFileSaveSheets(showSheetUnfolded);

  // Card-local editor settings, seeded from the deck-wide Text Card
  // defaults on first open, then owned by this card ([D07] pattern).
  const { settings: editorSettings } = useTextCardSettings(cardId);

  // The attachment strip, derived from the buffer's own text ([P01]). One
  // instance per card, disposed with it; the editor feeds it the text source
  // and the asset base, and it publishes the tiles below.
  const [assetProjection] = useState(() => new AssetProjection());
  useEffect(() => () => assetProjection.dispose(), [assetProjection]);
  const assetTiles = useSyncExternalStore(
    assetProjection.subscribe,
    assetProjection.getSnapshot,
    assetProjection.getSnapshot,
  );
  const assetAtoms = useSyncExternalStore(
    assetProjection.subscribe,
    assetProjection.getAtoms,
    assetProjection.getAtoms,
  );
  // The responder's action map is built once; the ✕ resolves its tile through
  // this rather than through a captured array ([L07]).
  const assetTilesRef = useRef(assetTiles);
  assetTilesRef.current = assetTiles;

  // Live editor stats (caret + counts) for the bottom status bar. The
  // editor writes it; the status bar reads it — so keystroke-rate
  // updates repaint only the strip, not the editor.
  const [statsStore] = useState(() => new EditorStatsStore());

  // Card-local syntax override from the status-bar file-type popup;
  // null = follow the file's extension. Reset when the card rebinds to
  // a different file (Move To…), so a new file starts on auto-detect.
  const [languageOverrideId, setLanguageOverrideId] = useState<string | null>(
    null,
  );
  useLayoutEffect(() => {
    setLanguageOverrideId(null);
  }, [snapshot.path]);
  const detectedLanguageId = useMemo(
    () => languageIdForPath(snapshot.path, snapshot.seedContent),
    [snapshot.path, snapshot.seedContent],
  );
  const effectiveLanguageId = languageOverrideId ?? detectedLanguageId;
  const effectiveLanguageExt = extensionForLanguageId(effectiveLanguageId);

  // The rendered Markdown preview: null while the card shows its editor, else
  // the buffer text the preview renders. Card-local like the override above:
  // it holds across tab switches and pane visits and starts off on a
  // relaunch. Only a Markdown buffer has a preview, so it is cleared when the
  // effective file type leaves Markdown, by the popup or by the card
  // rebinding to another file, and returning to Markdown starts in the
  // editor.
  //
  // The preview is the BUFFER, unsaved edits included, taken when preview is
  // entered. The Markdown block renders its text once per mount, so each
  // snapshot carries a fresh `epoch` for the block's key: entering preview is
  // a new mount, and so is a change to the buffer from outside while the
  // preview is up (a revert, a reload from disk). The editor refuses edits
  // for as long as it is covered, so nothing else can change the buffer.
  const [preview, setPreview] = useState<TextCardPreview | null>(null);
  const previewAvailable = effectiveLanguageId === MARKDOWN_LANGUAGE_ID;
  useLayoutEffect(() => {
    if (!previewAvailable) setPreview(null);
  }, [previewAvailable]);
  const previewing = previewAvailable && preview !== null;
  // Read by handlers registered once ([L07]).
  const previewingRef = useRef(previewing);
  previewingRef.current = previewing;
  const previewEpochRef = useRef(0);
  const snapshotPreview = useCallback((): TextCardPreview => {
    previewEpochRef.current += 1;
    return {
      text: store.getBufferText() ?? "",
      epoch: previewEpochRef.current,
    };
  }, [store]);
  const togglePreview = useCallback(() => {
    if (previewingRef.current) {
      setPreview(null);
      return;
    }
    // Replace is an edit; its row does not ride into the preview.
    setReplaceShown(false);
    setPreview(snapshotPreview());
  }, [snapshotPreview]);
  const onEditorDocChanged = useCallback(() => {
    if (previewingRef.current) setPreview(snapshotPreview());
  }, [snapshotPreview]);
  // View ▸ Show Markdown Preview is lit by whether this card has a preview
  // and checked by whether it is up. Neither moves a focus or a
  // registration, so nothing in the chain sees them change and the card
  // republishes the menu state itself, a microtask on so the gate is read
  // from the render that moved it.
  useLayoutEffect(() => {
    queueMicrotask(requestMenuStateRefresh);
  }, [previewAvailable, previewing]);

  // The preview's scroller, and where the reader left it. The editor keeps
  // its own scroll by staying mounted; the preview is unmounted when it is
  // left, so its position is held here and put back on the way in. Neither
  // side follows the other. A different file starts at the top.
  const previewScrollerRef = useRef<HTMLDivElement | null>(null);
  const previewScrollTopRef = useRef(0);
  useLayoutEffect(() => {
    previewScrollTopRef.current = 0;
  }, [snapshot.path]);
  const previewEpoch = previewing ? (preview?.epoch ?? null) : null;
  useLayoutEffect(() => {
    if (previewEpoch === null) return;
    const scroller = previewScrollerRef.current;
    if (scroller === null) return;
    // A relative image names a file beside the document, which the page
    // cannot load from its own origin. The block's layout effect has just
    // written the images; this one runs in the same commit, so each is
    // pointed at its file before the browser starts a fetch for the path as
    // written.
    const base = editorRef.current?.assetBase() ?? null;
    for (const img of scroller.querySelectorAll<HTMLImageElement>("img[src]")) {
      const url = previewImageUrl(base, img.getAttribute("src") ?? "");
      if (url !== null) img.setAttribute("src", url);
    }
    scroller.scrollTop = previewScrollTopRef.current;
  }, [previewEpoch]);

  // Links in the preview, caught before the anchor navigates the card's own
  // page ([L03]: live before the first click). A relative link names a file
  // beside the document and opens the way the same link does from the
  // source; a fragment scrolls to its heading; a URL with a scheme is left to
  // the block. A modified click is caught too, for the reason the Help card
  // gives: ⌘ or ⇧ on a relative link would load it into this page.
  useLayoutEffect(() => {
    const scroller = previewScrollerRef.current;
    if (!previewing || scroller === null) return;
    const onClick = (event: MouseEvent) => {
      if (event.button !== 0) return;
      const target = event.target;
      if (!(target instanceof Element)) return;
      const link = target.closest("a[href]");
      if (!(link instanceof HTMLAnchorElement) || !scroller.contains(link)) return;
      const read = readPreviewHref(
        editorRef.current?.assetBase() ?? null,
        link.getAttribute("href") ?? "",
      );
      if (read.kind === "external") return;
      event.preventDefault();
      event.stopPropagation();
      if (read.kind === "anchor") {
        const wanted = helpAnchorSlug(read.anchor);
        if (wanted === "") return;
        for (const heading of scroller.querySelectorAll<HTMLElement>("h1, h2, h3, h4, h5, h6")) {
          if (helpAnchorSlug(heading.textContent ?? "") === wanted) {
            heading.scrollIntoView({ block: "start" });
            return;
          }
        }
        return;
      }
      if (read.path !== null) void openAttachmentPath(read.path, cardId, link);
    };
    scroller.addEventListener("click", onClick, true);
    return () => scroller.removeEventListener("click", onClick, true);
  }, [previewing, cardId]);

  // Find over the preview searches the rendered text, as the Help card's
  // does. One engine per rendering: its matches are ranges into that
  // rendering's text nodes, so a remount gets a fresh engine and the bar
  // replays the standing query into it.
  const previewFindEngine = useMemo(
    () =>
      previewEpoch === null
        ? null
        : documentFindEngine({
            root: () =>
              previewScrollerRef.current?.querySelector<HTMLElement>(
                '[data-slot="tug-markdown-block"]',
              ) ?? null,
            scroller: () => previewScrollerRef.current,
          }),
    [previewEpoch],
  );

  // Put the keyboard where the card's content is. In the editor that is its
  // caret. In preview there is no caret to give: the rendered document takes
  // first responder, so Select All and Copy act on it, and the keyboard
  // leaves the covered editor for the engine, which is what a click on
  // read-only prose does.
  const focusContent = useCallback(() => {
    if (!previewingRef.current) {
      editorRef.current?.focus();
      return;
    }
    const rendered = previewScrollerRef.current?.firstElementChild ?? null;
    const responderId = manager?.findResponderForTarget(rendered) ?? null;
    if (responderId !== null) manager?.makeFirstResponder(responderId);
    focusManager?.place(cardId, { kind: "none" }, { modality: "pointer" });
  }, [manager, focusManager, cardId]);
  // Focus follows the toggle: to the preview on the way in, back to the
  // editor on the way out. Only while this card holds the keyboard, so a
  // preview that ends on a background card takes nothing from the key card.
  const wasPreviewingRef = useRef(false);
  useLayoutEffect(() => {
    if (previewing === wasPreviewingRef.current) return;
    wasPreviewingRef.current = previewing;
    if (cardLifecycle?.getFirstResponderCardId() !== cardId) return;
    focusContent();
  }, [previewing, cardLifecycle, cardId, focusContent]);

  // Status-bar line-ending popup: the store owns the on-disk newline
  // representation (applied at the write boundary) and re-serializes.
  const setLineEnding = useCallback(
    (ending: LineEnding) => store.setLineEnding(ending),
    [store],
  );

  // Chooser input value (empty state only). Controlled-input local
  // data; the committed value is the store's `path` binding.
  const [chooserValue, setChooserValue] = useState("");
  const ChooserHost = useFileChooserHost({
    onChange: setChooserValue,
    onSubmit: () => openPath(chooserValue),
  });

  // Find bar: open/closed is structural (the bar mounts/unmounts below the
  // editor); the query, options, and count live inside `TextCardFindBar`,
  // which drives the editor's CM6 search through the delegate.
  const [findOpen, setFindOpen] = useState(false);
  // Whether the open bar shows its replace row. Set by Find and Replace and
  // kept by a plain ⌘F on a bar that already has it; closing the bar drops it.
  const [replaceShown, setReplaceShown] = useState(false);
  const findBarRef = useRef<TextCardFindBarHandle | null>(null);
  // Root element — the shared wrap overlay's containment box.
  const cardRootRef = useRef<HTMLDivElement | null>(null);

  // ⌘E's seed, handed to a bar that does not exist yet: the bar mounts on the
  // render `setFindOpen` schedules, and reads this as its `initialQuery` then.
  // A ref, not state, because nothing renders FROM it — the bar's CM6 doc owns
  // the query the moment it is up ([L24] structure zone).
  const findSeedRef = useRef("");

  const openFindBar = useCallback(() => {
    // Find is a surface the user asked for, so a folded card opens first and
    // the bar then appears where it does on an open card ([B09]).
    unfoldCardForBiddenSurface(cardId);
    // Fresh bar: it focuses its own field on mount. Already open: ⌘F must
    // still land the caret in the query field, unconditionally.
    //
    // The anchor is captured only on the OPENING ⌘F. A bar that is already
    // up has an anchor its own navigation has been keeping current, and
    // re-reading the viewport here would throw that away — the reader has
    // been stepping through matches, so the scrollport's top line is a
    // stale answer to "where are you".
    // The preview has no caret and no anchor to take: its engine lands on
    // the first match at or below the top of what is showing.
    if (findBarRef.current === null && !previewingRef.current) {
      editorRef.current?.findEngine().captureFindAnchor("viewport");
    }
    findSeedRef.current = "";
    setFindOpen(true);
    findBarRef.current?.focusQuery();
  }, [cardId]);

  // ⌘E — the editor's selection becomes the query and the search runs. Not a
  // toggle: an open bar is re-seeded in place, because "search for this" can
  // never mean "stop searching". The editor supplies the text (it owns the
  // selection) and gates the command; the card owns the bar.
  const findSelection = useCallback((query: string) => {
    unfoldCardForBiddenSurface(cardId);
    // ⌘E means "find THIS", so the anchor is the selection itself — and it
    // is taken before either branch, while the selection is still live.
    // Because the cursor starts AT the anchor, the landing is the selected
    // text rather than the next occurrence after it.
    editorRef.current?.findEngine().captureFindAnchor("selection");
    // The bar's own ref answers "is it up?" without a second flag to keep
    // honest — React nulls it on unmount, which is exactly when the bar is
    // gone and the seed path is the right one.
    if (findBarRef.current !== null) {
      findBarRef.current.setQuery(query);
      return;
    }
    findSeedRef.current = query;
    setFindOpen(true);
  }, [cardId]);

  const closeFindBar = useCallback(() => {
    setFindOpen(false);
    setReplaceShown(false);
    editorRef.current?.findEngine().clear?.();
    focusContent();
  }, [focusContent]);

  // Positions restored from the bag before the editor exists; applied
  // once the file binds and the editor attaches.
  const pendingPositionsRef = useRef<FilePositions | null>(null);
  // A one-time reveal target (open-from-click) applied once the file
  // binds — it reveals + flashes the passage instead of restoring a
  // viewport. Takes precedence over `pendingPositionsRef`.
  const pendingRevealRef = useRef<{
    line: number;
    endLine?: number;
    columns?: readonly [number, number];
  } | null>(
    null,
  );

  const openPath = useCallback(
    (path: string) => {
      const trimmed = path.trim();
      if (trimmed === "") return;
      void store.openPath(trimmed);
    },
    [store],
  );

  // Move To… / Save As… — NSSavePanel chooses the new path; the store
  // re-anchors the buffer there (and GCs the old draft). Resolves whether
  // a path was chosen and written (the close guard awaits it).
  const runSaveAsPanel = useCallback(async (): Promise<boolean> => {
    const snap = store.getSnapshot();
    const initial = snap.draftId !== null ? undefined : (snap.path ?? undefined);
    // Untitled buffer: seed the panel with its session name ("Untitled-2").
    const suggested =
      snap.untitled && snap.fileName !== null ? snap.fileName : undefined;
    const newPath = await pickPath("save", initial, suggested);
    if (newPath === null) return false;
    // Report the real write outcome — not merely "a path was picked" — so
    // the close guard only proceeds to destroy the card when the buffer
    // actually reached disk. A swallowed failure here is silent data loss.
    const ok = (await store.saveAs(newPath)) === "ok";
    // A successful Save As creates (and binds) a document — a recent.
    if (ok) noteRecentDocument(newPath);
    return ok;
  }, [store]);

  // Reveal the bound file in the Finder (path click) — opens Finder with
  // the file itself selected inside its folder, not merely the folder.
  const revealInFinder = useCallback(() => {
    const path = store.getSnapshot().path;
    if (path === null) return;
    openPathInOS(path, "reveal");
  }, [store]);

  // Save a Copy… — write the buffer elsewhere without rebinding or
  // clearing the dirty bit.
  const runSaveACopy = useCallback(async () => {
    const newPath = await pickPath("save", store.getSnapshot().path ?? undefined);
    if (newPath === null) return;
    await store.saveACopy(newPath);
  }, [store]);

  // Save (⌘S / File ▸ Save) — manual explicit save; an untitled buffer
  // routes through the save panel.
  const doSave = useCallback(async (): Promise<boolean> => {
    const result = await store.save();
    if (result === "needs-path") return runSaveAsPanel();
    // conflict / missing → the presentation effect raises the sheet.
    return result === "ok";
  }, [store, runSaveAsPanel]);

  // Revert to Saved — confirm, then discard edits back to disk.
  const doRevert = useCallback(async () => {
    const ok = await sheets.presentRevertSheet(
      store.getSnapshot().fileName ?? "Untitled",
    );
    if (ok) await store.revertToSaved();
  }, [store, sheets]);

  // Reload from Disk — confirm only while dirty; a clean buffer reloads
  // without a sheet.
  const doReload = useCallback(async () => {
    const snap = store.getSnapshot();
    if (snap.saveState === "clean") {
      await store.reloadFromDisk();
      return;
    }
    const ok = await sheets.presentReloadSheet(snap.fileName ?? "Untitled");
    if (ok) await store.reloadFromDisk();
  }, [store, sheets]);

  // Single dispatcher wired to the editor's save-verb chain actions.
  const onSaveCommand = useCallback(
    (
      command:
        | "save"
        | "save-as"
        | "save-a-copy"
        | "revert-to-saved"
        | "reload-from-disk",
    ) => {
      switch (command) {
        case "save":
          void doSave();
          break;
        case "save-as":
          void runSaveAsPanel();
          break;
        case "save-a-copy":
          void runSaveACopy();
          break;
        case "revert-to-saved":
          void doRevert();
          break;
        case "reload-from-disk":
          void doReload();
          break;
      }
    },
    [doSave, runSaveAsPanel, runSaveACopy, doRevert, doReload],
  );

  // ---- Focus destination reclaim ([P20], focus-language.md) ----
  //
  // A title-bar interaction (a reposition drag, or even a zero-move click)
  // promotes the pane as first responder and fires `cardDidMove`. Without
  // restoring the card's focus destination, the editor is no longer the
  // first responder, and every first-responder-routed accelerator —
  // notably ⌘S `save` — walks up from the wrong node and misses the
  // editor's handler. Re-assert the destination through the sanctioned
  // gate: an open card-modal sheet keeps its key view (`adoptKeyCard`),
  // otherwise focus the editor (which re-promotes it via `focusin`). This
  // is the same reclaim the Session card runs; it is what keeps
  // `sendToFirstResponder` reliable across moves.
  const reclaimFocusDestination = useCallback((): void => {
    if (cardLifecycle?.getFirstResponderCardId() !== cardId) return;
    if (focusManager?.adoptKeyCard(cardId) === true) return;
    // `focusResponder`, not a bare `editor.focus()`: it promotes the editor
    // to first responder BEFORE focusing, so it repairs the case where the
    // editor still holds DOM focus but the chain first responder was pulled
    // onto the pane by a title-bar drag (a bare focus() would no-op).
    const editorResponderId = editorRef.current?.responderId();
    if (editorResponderId !== undefined && manager) {
      manager.focusResponder(editorResponderId);
    } else {
      editorRef.current?.focus();
    }
  }, [cardLifecycle, focusManager, cardId, manager]);

  useCardDelegate(cardId, {
    // `cardDidActivate` is deliberately a no-op — the SAME shape as the Dev
    // card. Activation focus for an em card rides the framework single
    // channel, not a delegate reclaim: `applyBagFocus` resolves this card to
    // its registered engine hook and calls
    // `invokeEnginePaintMirrorAsActive`, whose `paintMirrorAsActive` focuses
    // the CM6 view (`tug-text-card-editor.tsx`); the resulting `focusin`
    // promotes the editor's responder ([P21] content half). A late editor
    // bind (Open Quickly's create-before-mount) is covered by the same
    // channel: registering the engine hook bumps the engine-hooks version,
    // and `CardHost`'s `subscribeEngineHooksChange` retry re-runs
    // `applyBagFocus`. A `cardDidActivate` reclaim here would only duplicate
    // that claim — and, draining AFTER the framework's single-channel claim,
    // risk clobbering a framework-axis target ([L05] timing-derived ordering;
    // [L23] single-channel), exactly as the Session card's comment records.
    //
    // `cardDidMove` / `cardDidResize` keep their reclaim: those gestures move
    // the card's DOM identity (cross-pane move) or fire off a title-bar
    // interaction that pulled first responder onto the pane, and re-asserting
    // the editor destination is the recovery path (same as the Session card).
    cardDidMove: () => reclaimFocusDestination(),
    cardDidResize: () => reclaimFocusDestination(),
  });

  // ---- Card state preservation (positions only) ----

  useCardStatePreservation<TextCardBagContent | undefined>({
    onSave: () => {
      // Deactivation is a hard flush point; fire-and-forget with
      // keepalive so the write survives teardown. The bag itself is
      // synchronous — positions only.
      void store.flush({ keepalive: true });
      const snap = store.getSnapshot();
      if (snap.path === null && snap.draftId === null) return undefined;
      const positions = store.snapshotPositions();
      return {
        path: snap.draftId !== null ? null : snap.path,
        draftId: snap.draftId,
        untitled: snap.untitled,
        untitledNumber: snap.untitledNumber,
        anchor: positions?.anchor ?? { line: 1, ch: 0 },
        head: positions?.head,
        scrollTop: positions?.scrollTop ?? 0,
      };
    },
    onRestore: (state) => {
      const content = coerceBagContent(state);
      if (content === null) return;
      if (content.revealOnOpen !== undefined) {
        // A fresh open-from-click seed: reveal + flash the passage once
        // the file binds, rather than restoring a saved viewport.
        pendingRevealRef.current = content.revealOnOpen;
      } else {
        pendingPositionsRef.current = {
          anchor: content.anchor,
          head: content.head,
          scrollTop: content.scrollTop,
        };
      }
      if (content.untitled && content.draftId !== null) {
        // Raise the session floor so a fresh untitled card never reuses
        // this restored number, then rebind under the same name.
        if (content.untitledNumber !== null) {
          reserveUntitledNumber(content.untitledNumber);
        }
        void store.openUntitled(
          content.draftId,
          content.untitledNumber ?? undefined,
        );
      } else if (content.draftId !== null) {
        void store.openDraft(content.draftId);
      } else if (content.path !== null) {
        void store.openPath(content.path);
      }
    },
    onCardActivated: () => {
      // No focus reclaim here: activation focus rides the engine hook via the
      // framework single channel (see the `useCardDelegate` no-op comment).
      // A reclaim at this activation moment would only duplicate that claim.
      // Focus-time recheck, now a BACKSTOP rather than the mechanism: the
      // card watches its own path through FILE_WATCH wherever the file
      // lives, so an external change is caught without anybody activating
      // anything. This rung covers the gap a dropped stream would leave.
      void store.recheckOnActivation();
    },
  });

  // ---- open-file reuse registry ----

  useLayoutEffect(() => {
    registerOpenCard("text", cardId, {
      getPath: () => store.getSnapshot().path,
      getDisplayName: () => store.getSnapshot().fileName,
      isDirty: () => store.getSnapshot().saveState !== "clean",
      hasUnsavedMark: () => {
        const snap = store.getSnapshot();
        return snap.saveMode === "manual" && snap.saveState !== "clean";
      },
      getLastSavedAt: () => store.getSnapshot().lastSavedAt,
      revealLine: (line, endLine, columns) =>
        editorRef.current?.revealLine(line, endLine, columns),
      openFile: (path, line, endLine, columns) => {
        // Reuse this card for a different file: flush the current
        // buffer first (autosave may have pending edits), then open the
        // new path and reveal + flash `line`..`endLine` once it binds
        // via the pending-reveal channel.
        pendingRevealRef.current =
          line === undefined ? null : { line, endLine, columns };
        void store.flush().then(() => store.openPath(path));
      },
    });
    // A fresh card binds its path — and names its buffer — AFTER mount (the
    // async file read / untitled allocation), so registry consumers that
    // project the card (the Cards card Text Files list) must re-read when the path or
    // name lands, not just when the card registers. Notify on every path OR
    // fileName change so the Cards card titles the open row the moment the binding
    // resolves — instead of stranding a nameless row until the next deck
    // re-render.
    // The unsaved mark rides the same channel: the Cards card row paints the dot the
    // card header wears, so it must re-read when the dirty bit sets or clears.
    const unsavedMark = (snap: ReturnType<typeof store.getSnapshot>): boolean =>
      snap.saveMode === "manual" && snap.saveState !== "clean";
    let lastPath = store.getSnapshot().path;
    let lastName = store.getSnapshot().fileName;
    let lastMark = unsavedMark(store.getSnapshot());
    let lastSaved = store.getSnapshot().lastSavedAt;
    const unsubscribe = store.subscribe(() => {
      const snap = store.getSnapshot();
      const mark = unsavedMark(snap);
      // A save moves where a path-less buffer sorts in the Workspaces card's
      // Activity view, so it rides the same channel. A buffer with a file is
      // ordered by the file's time on disk, which reaches that view through
      // `fileModifiedStore`, so its saves stay off this channel.
      if (
        snap.path !== lastPath ||
        snap.fileName !== lastName ||
        mark !== lastMark ||
        (snap.path === null && snap.lastSavedAt !== lastSaved)
      ) {
        lastPath = snap.path;
        lastName = snap.fileName;
        lastMark = mark;
        lastSaved = snap.lastSavedAt;
        notifyOpenCardsChanged("text");
      }
    });
    return () => {
      unsubscribe();
      unregisterOpenCard("text", cardId);
    };
  }, [cardId, store]);

  // ---- Close guard (manual mode) ----
  //
  // A dirty manual buffer must not die silently. Register in a layout
  // effect ([L03]: a close gesture may fire before a passive effect
  // commits, mirroring the open-file registration above); the release
  // returned by `registerCardCloseGuard` runs on cleanup ([L27]).
  useLayoutEffect(() => {
    if (!isManual) return;
    return registerCardCloseGuard(cardId, {
      // The pane activates this card before running the sheet when the
      // buffer is dirty, so the user decides looking at the content.
      needsDecision: () => store.getSnapshot().saveState !== "clean",
      // A page brought back after an eviction knows whether its buffer is
      // dirty only once its restore has bound the document and read its
      // set-aside edits back; before the restore starts its open, nothing
      // is bound yet, and a clean buffer then is no answer.
      answered: () => store.getSnapshot().phase !== "empty" && !store.opening,
      // The answer moves with the store; a body card publishes it on each move.
      subscribe: store.subscribe,
      run: async () => {
        // A close asked of a page that brought the card back after an
        // eviction can arrive while its file is still opening: the buffer
        // is dirty only once its set-aside edits are read back.
        await store.whenOpened();
        const snap = store.getSnapshot();
        if (snap.saveState === "clean") return "close";
        const choice = await sheets.presentCloseSheet(snap.fileName ?? "Untitled");
        if (choice === "cancel") return "cancel";
        if (choice === "dont-save") {
          await store.discardAside();
          return "close";
        }
        const result = await store.save();
        if (result === "needs-path") {
          return (await runSaveAsPanel()) ? "close" : "cancel";
        }
        return result === "ok" ? "close" : "cancel";
      },
    });
  }, [isManual, cardId, store, sheets, runSaveAsPanel]);

  // ---- The disk-versus-buffer compare sheet ----
  //
  // "This file changed on disk while you were editing" is a claim the user
  // has no way to check, and both resolutions throw one side's work away. So
  // every conflict surface can open the diff, computed HERE from a fresh disk
  // read and the live buffer and thrown away when the sheet closes — it is a
  // view of two texts, not state anything renders from ([L02]).
  //
  // A read that fails, or a card with no editor attached, has nothing to
  // compare: answer `cancel` and leave the conflict surface exactly as it
  // was, rather than showing a diff against a guess.
  const openCompareSheet = useCallback(async (): Promise<CompareSheetChoice> => {
    const fileName = snapshot.fileName ?? "Untitled";
    const disk = await store.readDiskText();
    const buffer = store.getBufferText();
    if (disk === null || buffer === null) return "cancel";
    return sheets.presentCompareSheet(
      fileName,
      buildTwoTextDiffPayload(fileName, disk, buffer),
    );
  }, [snapshot.fileName, store, sheets]);

  // ---- Conflict / missing sheet presentation (manual mode) ----
  //
  // A store `conflict` in manual mode is a modal sheet, not
  // the automatic-mode banner. Single-flight via a ref so a snapshot
  // change while the sheet is up never stacks a second one; Cancel leaves
  // the conflict set (the status-bar badge) without re-prompting.
  const conflictSheetUpRef = useRef(false);
  useLayoutEffect(() => {
    if (!isManual) return;
    const conflict = snapshot.conflict;
    if (conflict === null || conflictSheetUpRef.current) return;
    // Unbidden: a folded card says the conflict on its masthead and raises
    // the sheet when it opens ([B10]). `folded` is a dependency, so the unfold
    // is what re-runs this.
    if (folded) return;
    // A missing verdict raised over a CLEAN buffer had nothing at risk, so it
    // renders as the banner instead — a modal claiming unsaved changes are in
    // danger would be asserting a falsehood. The flag is latched in the store
    // at raise time (Spec S03), so this stays true for the verdict's whole
    // life even after the user starts typing.
    if (conflict.reason === "missing" && conflict.raisedOverCleanBuffer === true) {
      return;
    }
    conflictSheetUpRef.current = true;
    const fileName = snapshot.fileName ?? "Untitled";
    void (async () => {
      if (conflict.reason === "missing") {
        const choice = await sheets.presentMissingSheet(fileName);
        if (choice === "save") {
          // Recreate the deleted file. If another process recreated the
          // path meanwhile, this returns a hash conflict — present it here
          // rather than clobber the reappeared file silently.
          if ((await store.resolveMissing()) === "conflict") {
            // The file came back between the verdict and the Save. Default to
            // reloading it: "Save Anyway" here overwrites whatever reappeared
            // — during a join, that is the joined content.
            const c = await sheets.presentConflictSheet(fileName, {
              defaultChoice: "reload",
            });
            if (c === "save-anyway") await store.resolveConflict("overwrite");
            else if (c === "reload") await store.resolveConflict("reload");
            else if (c === "save-as") await runSaveAsPanel();
          }
        } else if (choice === "save-as") {
          await runSaveAsPanel();
        } else if (choice === "dont-save") {
          // Free the user from the "jail": drop the aside (which also marks
          // the buffer clean, so the close guard won't re-prompt) and close.
          await store.discardAside();
          manager?.sendToTarget(cardId, {
            action: TUG_ACTIONS.CLOSE,
            sender: senderId,
            phase: "discrete",
          });
        }
      } else {
        // The loop is what makes "look, then decide" work: the compare sheet
        // is a detour from the conflict sheet rather than a replacement for
        // it, so cancelling out of the diff comes back to the question.
        for (;;) {
          const choice = await sheets.presentConflictSheet(fileName);
          if (choice === "save-anyway") {
            await store.resolveConflict("overwrite");
          } else if (choice === "reload") {
            await store.resolveConflict("reload");
          } else if (choice === "save-as") {
            await runSaveAsPanel();
          } else if (choice === "diff") {
            const verdict = await openCompareSheet();
            if (verdict === "reload") await store.resolveConflict("reload");
            else if (verdict === "keep-mine") {
              await store.resolveConflict("overwrite");
            } else continue;
          }
          break;
        }
      }
      conflictSheetUpRef.current = false;
    })();
  }, [
    isManual,
    snapshot.conflict,
    snapshot.fileName,
    store,
    sheets,
    runSaveAsPanel,
    manager,
    cardId,
    senderId,
    openCompareSheet,
    folded,
  ]);

  // ---- Open-time aside conflict sheet ----
  const asideConflictUpRef = useRef(false);
  useLayoutEffect(() => {
    const pending = snapshot.pendingAsideConflict;
    if (pending === null || asideConflictUpRef.current) return;
    // Unbidden, like the conflict sheet above: it waits for the unfold.
    if (folded) return;
    asideConflictUpRef.current = true;
    const fileName = snapshot.fileName ?? "Untitled";
    void sheets.presentOpenConflictSheet(fileName).then((choice) => {
      store.resolveAsideConflict(choice);
      asideConflictUpRef.current = false;
    });
  }, [snapshot.pendingAsideConflict, snapshot.fileName, store, sheets, folded]);

  // ---- Store lifecycle + final flush ----

  // The card going away flushes, and the user looking at the card again
  // rechecks the disk. Both arrive through the environment hooks: a page
  // being unloaded is the card's destruction, and "looking again" is the
  // app coming forward (an external editor was the thing in front of it)
  // or this card becoming the active one. The delegates are read through a
  // ref, so these objects may be rebuilt every render.
  //
  // The app coming forward rechecks only the ACTIVE card, the one the user
  // returns to. Every card's page hears the app's moments, and a background
  // card with unsaved edits must not merge or raise a conflict unprompted;
  // it rechecks when it next becomes active, through `cardDidActivate`. This
  // is the window-focus listener's old reach: only the focused page heard
  // `focus`. Activity is read at the moment, not from a render, so a card
  // activated in the same task the app came forward is seen as active.
  useCardEnvironment({
    cardDidActivate: () => {
      deckTrace.record({ kind: "text-card-activation", cardId, moment: "card-active", rechecks: true });
      void store.recheckOnActivation();
    },
    cardWillBeginDestruction: () => {
      void store.flush({ keepalive: true });
    },
  });
  useAppEnvironment({
    applicationDidBecomeActive: () => {
      const rechecks = cardLifecycle !== null && cardActiveOf(cardLifecycle, cardId);
      deckTrace.record({ kind: "text-card-activation", cardId, moment: "app-active", rechecks });
      if (rechecks) void store.recheckOnActivation();
    },
  });

  useLayoutEffect(() => {
    // `visibilitychange` fires on BOTH hide and show; flush on hide, but
    // recheck disk ONLY when becoming visible — an unguarded
    // recheck would issue a disk read on every hide too.
    //
    // This one stays a raw listener: document visibility is the engine's
    // own fact, and it covers a minimized or fully occluded window, which
    // neither the app's hide nor the host's page visibility carries.
    const onVisibilityChange = () => {
      if (document.visibilityState === "visible") {
        void store.recheckOnActivation();
      } else {
        void store.flush({ keepalive: true });
      }
    };
    document.addEventListener("visibilitychange", onVisibilityChange);
    return () => {
      document.removeEventListener("visibilitychange", onVisibilityChange);
      void store.flush({ keepalive: true });
      store.dispose();
    };
  }, [store]);

  // ---- Title + masthead sync (pane chrome via cardTitleStore) ----
  //
  // ONE `set` call carries both channels. The string is what the tab bar,
  // the deck canvas, and the Window menu read; the payload is what the pane
  // renders as its document masthead. Publishing them separately would race
  // the store's equality guard and notify twice for one change.
  //
  // An untitled buffer publishes "Untitled" rather than clearing: the tier's
  // height is fixed precisely so chrome does not grow and shrink under a
  // reader, and a card that dropped to 36px while unnamed would reflow its
  // editor the moment it was first saved.
  //
  // `set` compares every payload field before notifying, so the save-state
  // line costs a notify only when its wording actually changes — the same
  // cost the dirty dot in the title already had. That guard is why the
  // teardown below is a SEPARATE effect keyed on the card alone: a `clear`
  // in this effect's cleanup would run before every re-publish and notify
  // unconditionally, which is exactly the traffic the guard exists to
  // suppress. What the card owes the store is one clear when it goes away.
  useLayoutEffect(() => {
    const detail = saveText({
      saveMode: snapshot.saveMode,
      saveState: snapshot.saveState,
      conflict: snapshot.conflict,
      lastSavedAt: snapshot.lastSavedAt,
      bound: isBoundFile,
      folded,
    });
    if (snapshot.fileName === null) {
      cardTitleStore.set(cardId, "Untitled", {
        kind: "card-masthead",
        icon: "FileText",
        title: "Untitled",
        description: UNNAMED_PLACE,
        descriptionStandIn: true,
        detail,
      });
    } else {
      const base = snapshot.readOnly
        ? `${snapshot.fileName} (read-only)`
        : snapshot.fileName;
      // Manual mode marks unsaved changes with a small dot AFTER the name,
      // so the filename doesn't hop as the dirty bit sets and clears.
      const title = isManual && isDirty ? `${base} •` : base;
      cardTitleStore.set(cardId, title, {
        kind: "card-masthead",
        icon: "FileText",
        title,
        // A draft names no place the user chose — its path is a
        // drafts-directory file it was handed — so it stands in for one, a
        // step quieter, rather than leaving the line empty.
        description: isBoundFile ? snapshot.path : UNNAMED_PLACE,
        descriptionKind: isBoundFile ? "path" : "text",
        descriptionStandIn: !isBoundFile,
        detail,
      });
    }
  }, [
    cardId,
    snapshot.fileName,
    snapshot.path,
    isBoundFile,
    snapshot.readOnly,
    snapshot.saveMode,
    snapshot.saveState,
    snapshot.conflict,
    snapshot.lastSavedAt,
    isManual,
    isDirty,
    folded,
  ]);

  // The chrome this card published goes away with the card, and only then
  // ([L27]). Keyed on `cardId` alone so a save-state transition re-publishes
  // through the equality guard instead of clearing and re-setting.
  useCardChromeTeardown(cardId, "title");

  // ---- Menu-state file block (drives the native File menu) ----
  //
  // Publish the block whenever the card is bound (ready); clear it
  // otherwise and on unmount ([L27]). The publisher only rides it onto
  // the payload while this card is the focused pane's active card.
  useLayoutEffect(() => {
    if (snapshot.phase !== "ready") {
      clearFileMenuState(cardId);
      return () => clearFileMenuState(cardId);
    }
    publishFileMenuState(cardId, {
      cardId,
      mode: snapshot.saveMode,
      dirty: isManual && snapshot.saveState !== "clean",
      untitled: snapshot.untitled,
      readOnly: snapshot.readOnly,
      hasPath: snapshot.path !== null,
      conflict: snapshot.conflict !== null,
    });
    return () => clearFileMenuState(cardId);
  }, [
    cardId,
    isManual,
    snapshot.phase,
    snapshot.saveMode,
    snapshot.saveState,
    snapshot.untitled,
    snapshot.readOnly,
    snapshot.path,
    snapshot.conflict,
  ]);

  // ---- What this card puts in its pane's title bar ----
  //
  // What the card publishes is MEMBERSHIP: which commands belong in this
  // pane's title bar, in what order, and in which shape. It never publishes
  // a label, a shortcut, or an enabled bit — `CardTitleBar` resolves all
  // three from the command table, which is the same answer ⌘S and File ▸
  // Save get, so a control here can never disagree with them ([L30]).
  //
  // Two standing buttons, and no `…` menu. Both are verbs the card offers
  // whenever it is open, and a verb reached that often does not belong
  // behind a menu that has to be opened to find out what is in it. Save and
  // Move To… are not here at all: they are File-menu commands with chords
  // (⌘S, ⇧⌘S), and a card that already saves does not need a button that
  // repeats what the keystroke and the menu bar both already do.
  //
  // Both buttons stand on every ready Text card, bound or not. Reveal on an
  // untitled draft has nothing for the Finder to select, so it DIMS — it does
  // not come and go: a control that appears only sometimes is a cluster the
  // hand cannot learn, and its neighbours would shift under the pointer the
  // moment a draft was saved. The dimming itself is the registry's answer,
  // asked of this card's own `validateAction`; the phrase for the dimmed
  // state is the card's, because "there is no file yet" is a fact only the
  // card holds.
  //
  // The effect is keyed on `isBoundFile` so the bar re-renders — and re-asks
  // the registry — the moment a draft becomes a file.
  useLayoutEffect(() => {
    if (snapshot.phase !== "ready") {
      paneTitleBarItemsStore.set(cardId, null);
      return;
    }
    const items: PaneTitleBarItem[] = [
      {
        commandId: TUG_ACTIONS.REVEAL_CARD_FILE,
        icon: "FolderOpenDot",
        unavailableHint: "No file",
      },
      {
        commandId: TUG_ACTIONS.SHOW_CARD_SETTINGS,
        icon: "Settings",
      },
    ];
    paneTitleBarItemsStore.set(cardId, items);
  }, [cardId, snapshot.phase, isBoundFile]);

  // Same shape as the masthead's teardown, and for the same reason: the
  // controls belong to the card's lifetime, not to any one membership fact
  // ([L27]).
  useCardChromeTeardown(cardId, "titleBarItems");

  // ---- Dictation: the status strip's mic, and ⌘D ----
  //
  // The editor is the surface the composer's own dictation span writes into,
  // so the claim, the face and the releases are the composer's, keyed on this
  // card's id. The handle reads the view per call: the editor remounts, and a
  // handle that held one would write into a detached view.
  const dictationTarget = useMemo(
    () => ({ dictation: dictationHandleFor(() => editorRef.current?.view() ?? null) }),
    [],
  );
  const dictationFace = useDictationFace(cardId);
  const dictationOwned =
    dictationFace.mode !== "idle" && dictationFace.mode !== "refused";
  // Focus leaving the card finishes the session, as it does a composer's.
  useDictationFocusRelease(cardId, dictationOwned, cardRootRef);
  // A preview takes no edits, so raising one keeps what was heard and stops.
  useLayoutEffect(() => {
    if (previewing) dictationStore.endIfOwnedBy(cardId, "dismissed");
  }, [previewing, cardId]);
  // The mic goes with the card.
  useLayoutEffect(() => () => dictationStore.endIfOwnedBy(cardId, "dismissed"), [cardId]);

  // The two title-bar verbs the chain has to deliver. They are KEY-CARD
  // routed and land here, on the card's own content responder, rather than
  // on the editor's: both mean "this card", and pressing a title-bar button
  // promotes the PANE as first responder, so a first-responder walk would
  // start above the editor and never reach it. Key-card dispatch starts at
  // this node regardless of where focus sits, which is the same reason the
  // Session card registers its ⌘K and ⌘F here.
  // Keyboard-focus-cycling ([P09]/[P10]). The Text card is text-first: its
  // resting key view is the editor, which owns Tab for indentation, so the
  // card's other keyboard destinations are only reachable once ⌥⇥ has traded
  // Tab away. The cycle's stops are the editor itself and the status strip's
  // two popups; entering rings the editor (a parked text stop — the ring is
  // there, the caret is not, [P12]) and Tab walks on to the line-ending and
  // file-type menus and wraps. Relinquishing lands the caret back in the
  // editor.
  const cycle = useCycleMode({
    restingFocus: focusContent,
  });

  const {
    ResponderScope: CardContentResponderScope,
    responderRef: cardContentResponderRef,
  } = useResponder({
    id: `${cardId}-card-content`,
    kind: "card-content",
    actions: {
      [TUG_ACTIONS.REVEAL_CARD_FILE]: () => {
        revealInFinder();
      },
      [TUG_ACTIONS.SHOW_CARD_SETTINGS]: () => {
        // Bidden, so a folded card opens first ([B09]).
        void presentCardSettingsSheet(showSheetUnfolded, "text", cardId);
      },
      // ⌘F from anywhere in the card that is not the editor — the find bar's
      // own field, or a folded card whose first responder is still that field
      // — lands here and opens the bar, unfolding a folded card first ([B09]).
      // The editor answers it itself on its way up, so this is only ever the
      // fallback.
      [TUG_ACTIONS.FIND]: () => {
        openFindBar();
      },
      // ⌥⌘F — the same bar with its replace row. Validated false while the
      // document is read-only, so the menu item dims and the chord falls
      // through rather than opening a row with nothing to replace into.
      [TUG_ACTIONS.FIND_REPLACE]: () => {
        if (snapshot.readOnly || previewingRef.current) return;
        setReplaceShown(true);
        openFindBar();
      },
      // ⌥⌘G / ⌥⇧⌘G with the caret in the editor. The bar answers them
      // itself with the caret inside it; this card owns the bar, so it
      // answers the rest. Gated below on the bar's replace row.
      [TUG_ACTIONS.FIND_REPLACE_NEXT]: () => {
        findBarRef.current?.replaceNext();
      },
      [TUG_ACTIONS.FIND_REPLACE_ALL]: () => {
        findBarRef.current?.replaceAll();
      },
      // ⌘E / ⌘G / ⇧⌘G over the preview. The editor answers all three from
      // its caret; under the preview the walk starts at the rendered
      // document and arrives here. Validated below, so over the editor these
      // stay the editor's alone.
      [TUG_ACTIONS.FIND_SELECTION]: () => {
        const scroller = previewScrollerRef.current;
        const sel = window.getSelection();
        if (scroller === null || sel === null || sel.rangeCount === 0) return;
        if (!sel.getRangeAt(0).intersectsNode(scroller)) return;
        const query = sel.toString().trim();
        if (query !== "") findSelection(query);
      },
      [TUG_ACTIONS.FIND_NEXT]: () => {
        findBarRef.current?.findNext();
      },
      [TUG_ACTIONS.FIND_PREVIOUS]: () => {
        findBarRef.current?.findPrevious();
      },
      // The Preview toggle, ⌥⌘P and View ▸ Show Markdown Preview. Validated
      // below on the card's effective file type.
      [TUG_ACTIONS.TOGGLE_MARKDOWN_PREVIEW]: () => {
        if (!previewAvailable) return;
        // Bidden, so a folded card opens first.
        unfoldCardForBiddenSurface(cardId);
        togglePreview();
      },
      // ⌥⇥ toggles keyboard-focus-cycling ([P09]/[P10]). Registered on the
      // card-content responder for the same reason the Session card does it
      // there: key-card dispatch starts at this node wherever focus sits, so
      // the gesture works from the editor's caret.
      [TUG_ACTIONS.CYCLE_FOCUS_MODE]: () => {
        cycle.toggle();
      },
      // ⌘D — the strip's mic on a key. Present only where the host can
      // dictate, so a dev browser leaves the chord unclaimed; dimmed by
      // `validateAction` while the document cannot take text.
      ...(isDictationAvailable()
        ? {
            [TUG_ACTIONS.TOGGLE_DICTATION]: () => {
              const handle = dictationTarget.dictation;
              dictationStore.toggle(cardId, cardId, handle);
            },
          }
        : {}),
      // The save verbs, for when the editor is not on the walk. The editor
      // answers them itself on the way up from its caret; under the Markdown
      // preview the first responder is the rendered document, a sibling of
      // the editor, so the walk arrives here instead. A covered buffer that
      // is dirty is still dirty, and these do what the editor's handlers do.
      [TUG_ACTIONS.SAVE]: () => {
        if (store.getSnapshot().saveMode === "manual") onSaveCommand("save");
        else void store.saveNow();
      },
      [TUG_ACTIONS.SAVE_AS]: () => onSaveCommand("save-as"),
      [TUG_ACTIONS.SAVE_A_COPY]: () => onSaveCommand("save-a-copy"),
      [TUG_ACTIONS.REVERT_TO_SAVED]: () => onSaveCommand("revert-to-saved"),
      [TUG_ACTIONS.RELOAD_FROM_DISK]: () => onSaveCommand("reload-from-disk"),
      // The strip's ✕ dispatches through the chain and the owner performs the
      // removal ([L11]) — which here is both halves of a compound gesture: the
      // link comes out of the document and the file goes to the macOS Trash,
      // coupled so one ⌘Z brings both back ([P07]).
      [TUG_ACTIONS.REMOVE_ATTACHMENT]: (payload) => {
        const atomId = typeof payload?.value === "string" ? payload.value : "";
        const tile = assetTilesRef.current.find((t) => t.id === atomId);
        const view = editorRef.current?.view() ?? null;
        // Removing an attachment edits the document, which preview refuses.
        if (tile === undefined || view === null || previewingRef.current) return;
        if (tile.failed) {
          // Nothing on disk to remove — dismissing the failed tile is all a ✕
          // can mean here.
          assetProjection.clearFailure(tile.name);
          return;
        }
        void removeAssetWithUndo(
          view,
          { from: tile.from, to: tile.to },
          tile.path,
          (name, message) => assetProjection.noteFailure(name, message),
        );
      },
    },
    validateAction: (action) => {
      // Nothing for the Finder to select until the buffer is bound to a real
      // file — an untitled draft lives in the drafts directory under a name
      // the user never chose.
      if (action === TUG_ACTIONS.REVEAL_CARD_FILE) return isBoundFile;
      if (action === TUG_ACTIONS.FIND_REPLACE) {
        return !snapshot.readOnly && !previewingRef.current;
      }
      if (action === TUG_ACTIONS.SAVE) return !snapshot.readOnly;
      if (action === TUG_ACTIONS.TOGGLE_DICTATION) {
        return dictationOwned || (!snapshot.readOnly && !previewingRef.current);
      }
      if (action === TUG_ACTIONS.FIND_SELECTION) return previewingRef.current;
      if (action === TUG_ACTIONS.TOGGLE_MARKDOWN_PREVIEW) return previewAvailable;
      if (
        action === TUG_ACTIONS.FIND_NEXT ||
        action === TUG_ACTIONS.FIND_PREVIOUS
      ) {
        return previewingRef.current && findBarRef.current !== null;
      }
      if (
        action === TUG_ACTIONS.FIND_REPLACE_NEXT ||
        action === TUG_ACTIONS.FIND_REPLACE_ALL
      ) {
        return findBarRef.current?.replaceShown() ?? false;
      }
      return true;
    },
    // The View menu row's check mark.
    queryActionState: (action) =>
      action === TUG_ACTIONS.TOGGLE_MARKDOWN_PREVIEW && previewAvailable
        ? previewing
        : undefined,
  });

  // Compose the responder registration onto the card's root node, which the
  // editor branch also captures for the find bar's anchor. A `useCallback` so
  // the ref identity is stable — an inline lambda makes React detach and
  // reattach on every commit.
  const cardRootComposedRef = useCallback(
    (el: HTMLDivElement | null) => {
      cardRootRef.current = el;
      (cardContentResponderRef as (node: Element | null) => void)(el);
    },
    [cardContentResponderRef],
  );

  // ---- Focus the editor when a fresh untitled buffer opens ----
  //
  // New Text Card (⌥⌘N) should drop the caret straight into the editor so
  // the user can type immediately. Route through `reclaimFocusDestination`
  // so the focus resolves the key-card gate (never steal focus from an open
  // sheet) and repairs the chain, not just DOM focus — a bare `focus()` is
  // the resting-editor footgun. In a layout effect the editor is already
  // mounted and its responder registered, so no frame wait is needed. Fires
  // once per open.
  const untitledFocusedRef = useRef(false);
  useLayoutEffect(() => {
    if (snapshot.phase !== "ready") {
      untitledFocusedRef.current = false;
      return;
    }
    if (snapshot.untitled && !untitledFocusedRef.current) {
      untitledFocusedRef.current = true;
      reclaimFocusDestination();
    }
  }, [snapshot.phase, snapshot.untitled, reclaimFocusDestination]);

  // ---- Apply restored positions once the file binds ----

  useLayoutEffect(() => {
    if (snapshot.phase !== "ready") return;
    // A pending open-from-click reveal wins over a restored viewport:
    // reveal + flash the passage.
    const reveal = pendingRevealRef.current;
    if (reveal !== null) {
      pendingRevealRef.current = null;
      pendingPositionsRef.current = null;
      editorRef.current?.revealLine(reveal.line, reveal.endLine, reveal.columns);
      return;
    }
    const pending = pendingPositionsRef.current;
    if (pending === null) return;
    pendingPositionsRef.current = null;
    store.applyPositions(pending);
  }, [snapshot.phase, store]);

  // No editor-attach focus reclaim here: the async editor bind is covered by
  // the framework single channel. When the editor mounts it registers its
  // engine hook, which bumps the engine-hooks version; `CardHost`'s
  // `subscribeEngineHooksChange` retry re-runs `applyBagFocus`, resolves this
  // card to `engine`, and `paintMirrorAsActive` focuses the freshly-created
  // CM6 view. One claim, one channel — the same path the Session card's late
  // editor bind rides.

  // ---- Render ----

  // A card that is reading a file is already bound to a path — it is on its
  // way to the editor, so it renders a bare surface rather than the open
  // prompt. Flashing the chooser here would advertise "no file" for the
  // duration of a disk read that almost always settles in well under a
  // frame budget's worth of perceptible time.
  if (snapshot.phase === "loading") {
    return <div className="text-card text-card--loading" data-slot="text-card" />;
  }

  if (snapshot.phase === "empty") {
    return (
      <div className="text-card text-card--open" data-slot="text-card">
        <div className="text-card-open-surface">
          <TugLabel className="text-card-open-prompt">Open a file</TugLabel>
          <div className="text-card-open-row">
            <ChooserHost>
            <TugFileChooser size="sm"
              value={chooserValue}
              base="/"
              kind="file"
              placeholder="/path/to/file or ~/path/to/file"
              aria-label="File path"
              autoFocus
            />
            </ChooserHost>
            <TugPushButton
              onClick={() => openPath(chooserValue)}
              disabled={chooserValue.trim() === ""}
            >
              Open
            </TugPushButton>
          </div>
          <div className="text-card-open-alt">
            <TugPushButton
              data-testid="text-card-new-draft"
              onClick={() => {
                // Manual: an untitled buffer with no file identity until
                // the first Save. Automatic: a real draft file.
                if (isManual) void store.openUntitled(cardId);
                else void store.openDraft(cardId);
              }}
            >
              New Untitled File
            </TugPushButton>
          </div>
        </div>
      </div>
    );
  }

  if (snapshot.phase === "error") {
    return (
      <div className="text-card text-card--error" data-slot="text-card">
        <div className="text-card-error-surface">
          <TugInlineAlert
            className="text-card-error-alert"
            tone="danger"
            live="alert"
            title="Can't open this file"
            message={describeFileReadError(
              snapshot.error?.kind ?? "internal",
              snapshot.error?.size,
            )}
            description={snapshot.path ?? undefined}
            trailing={
              <TugPushButton
                onClick={() => {
                  if (snapshot.path !== null) openPath(snapshot.path);
                }}
              >
                Try Again
              </TugPushButton>
            }
          />
        </div>
      </div>
    );
  }

  // `ready` — the editor plus (possibly) the conflict banner, mounted
  // side by side. The editor's mount identity is stable across every
  // autosave sub-state [L26].
  const conflict = snapshot.conflict;
  return (
    <CardContentResponderScope>
      <div
        ref={cardRootComposedRef}
        className="text-card text-card--editor"
        data-slot="text-card"
      >
        {/* The editor and, laid over it, the Markdown preview. The stack is
         * always here and the editor is always its first child, so toggling
         * the preview never moves the editor's mount ([L26]): its undo
         * history, selection and scroll are simply still there on the way
         * back. While covered the editor is inert and hidden, takes no
         * edits, and keeps its box. */}
        <div className="text-card-editor-stack">
        <cycle.CycleScope>
          <TugTextCardEditor
            ref={editorRef}
            store={store}
            focusGroup={TEXT_CARD_CYCLE_GROUP}
            focusOrder={TEXT_CARD_CYCLE_ORDER_EDITOR}
            readOnly={snapshot.readOnly}
            covered={previewing}
            inert={previewing}
            data-covered={previewing ? "true" : undefined}
            onDocChanged={onEditorDocChanged}
            settings={editorSettings}
            languageExt={effectiveLanguageExt}
            className="text-card-editor"
            onFindRequested={openFindBar}
            onFindSelectionRequested={findSelection}
            onFindNavigated={() => findBarRef.current?.refreshCount()}
            onSaveCommand={onSaveCommand}
            onStats={statsStore.set}
            assetProjection={assetProjection}
            onOpenPath={(p) => {
              // Decided by what the file *is*: a viewable kind lands in a
              // file-view card, anything textual in a Text card, and anything
              // else — a `.zip`, a `.sketch`, a file that is no longer there —
              // in the Finder. A path already open is reused rather than
              // duplicated, as with every other open. The open is the shell's
              // `OPEN_FILE` command, so it lands the same from a body page.
              void openAttachmentPath(p, cardId);
            }}
          />
        </cycle.CycleScope>
          {previewing && preview !== null ? (
            <div
              ref={previewScrollerRef}
              className="text-card-preview"
              data-slot="text-card-preview"
              data-testid="text-card-preview"
              onScroll={(e) => {
                previewScrollTopRef.current = e.currentTarget.scrollTop;
              }}
            >
              <TugMarkdownBlock
                key={preview.epoch}
                initialText={preview.text}
                className="text-card-preview-body"
              />
            </div>
          ) : null}
        </div>
        {/* What this document has attached, derived from its own text ([P01]).
         * The same component the prompt entry mounts — extended for non-image
         * tiles, never forked. It renders inside `CardContentResponderScope`
         * so its ✕ dispatch resolves to this card ([L11]), and it returns
         * `null` for an empty tile set, so a document with no attachments
         * contributes no height at all. */}
        {assetAtoms.length > 0 ? (
          <AttachmentPreview
            atoms={assetAtoms}
            bytesStore={assetProjection.bytesStore}
            className="text-card-asset-strip"
            data-testid="text-card-asset-strip"
            // Enabled only now that the ✕ has a restore path: no shipped
            // intermediate state could ever remove a file irreversibly.
            deletable={!snapshot.readOnly && !previewing}
            onActivateFile={(atom) => {
              // A tile with no pixels: retry the attach that failed, or
              // reveal the link the tile stands for — the document is where
              // an attachment actually lives, so that is where a click goes.
              const tile = assetTiles.find((t) => t.id === atom.id);
              if (tile === undefined) return;
              if (tile.failed) {
                assetProjection.retryFailure(tile.name);
                return;
              }
              editorRef.current?.revealOffsets(tile.from, tile.to);
            }}
          />
        ) : null}
        {/* Under the SAME cycle the editor and the status strip use, so the
         * bar's stops take their seat in the card's one Tab order instead of
         * opening a walk of their own ([P10]) — the Session card wires its bar
         * the same way. */}
        {findOpen ? (
          <cycle.CycleScope>
            <TextCardFindBar
              ref={findBarRef}
              getEngine={() =>
                previewFindEngine ?? editorRef.current?.findEngine() ?? null
              }
              engineKey={previewEpoch ?? "editor"}
              initialQuery={findSeedRef.current}
              onClose={closeFindBar}
              cardRootRef={cardRootRef}
              focusGroup={TEXT_CARD_CYCLE_GROUP}
              focusOrderBase={TEXT_CARD_CYCLE_ORDER_FIND_BASE}
              replace={replaceShown}
            />
          </cycle.CycleScope>
        ) : null}
        <cycle.CycleScope>
          <TextCardStatusBar
            statsStore={statsStore}
            lineEnding={snapshot.lineEnding}
            onSetLineEnding={setLineEnding}
            languageId={effectiveLanguageId}
            onSetLanguage={setLanguageOverrideId}
            previewing={previewing}
            previewTarget={`${cardId}-card-content`}
            focusGroup={TEXT_CARD_CYCLE_GROUP}
            focusOrder={TEXT_CARD_CYCLE_ORDER_PREVIEW}
            dictation={{ id: cardId, target: dictationTarget }}
          />
        </cycle.CycleScope>
        {renderSheet()}
        {/* The card's ONE banner. There used to be a second one for
         * attachment failures, and the two were a live defect rather than
         * merely redundant: `TugPaneBanner` sets and removes `inert` on the
         * same `.tug-pane-body` with no refcount, so whichever unmounted first
         * un-inerted the body under the other. Attachment failures now render
         * on the tile that failed ([P06]), which leaves exactly one banner and
         * makes the interference impossible by construction — the same shape
         * the Session card gets by deriving a single banner. */}
        <TugPaneBanner
          open={
            conflict !== null &&
            // Held while folded: the masthead says it, and the banner presents
            // on the unfold rather than over an `inert` slit ([B10]).
            !folded &&
            (snapshot.saveMode === "automatic" ||
              // Manual mode's verdicts are modal — except a missing verdict
              // raised over a clean buffer, which the sheet effect declines
              // and this shows instead. Still exactly one banner.
              (conflict.reason === "missing" &&
                conflict.raisedOverCleanBuffer === true))
          }
          kind="error"
          tone="caution"
          label={conflict?.reason === "missing" ? "File deleted" : "File changed"}
          message={
            conflict?.reason === "missing"
              ? "This file was deleted on disk. Your buffer is preserved until you close the card."
              : "This file changed on disk while you were editing."
          }
          footer={
            conflict?.reason === "missing" ? (
              <>
                {isPathPickerAvailable() ? (
                  <TugPushButton
                    data-testid="text-card-missing-save-as"
                    action={TUG_ACTIONS.SAVE_AS}
                  >
                    Save As…
                  </TugPushButton>
                ) : null}
                <TugPushButton
                  data-testid="text-card-missing-close"
                  onClick={() => {
                    // Close the card via the chain: the walk from the card
                    // reaches the host pane's CLOSE handler ([L11] — the
                    // pane owns the card list this action mutates).
                    manager?.sendToTarget(cardId, {
                      action: TUG_ACTIONS.CLOSE,
                      sender: senderId,
                      phase: "discrete",
                    });
                  }}
                >
                  Close
                </TugPushButton>
              </>
            ) : (
              <>
                <TugPushButton
                  data-testid="text-card-conflict-reload"
                  onClick={() => {
                    void store.resolveConflict("reload");
                  }}
                >
                  Reload from Disk
                </TugPushButton>
                <TugPushButton
                  data-testid="text-card-conflict-diff"
                  onClick={() => {
                    void (async () => {
                      const verdict = await openCompareSheet();
                      if (verdict === "reload") {
                        await store.resolveConflict("reload");
                      } else if (verdict === "keep-mine") {
                        await store.resolveConflict("overwrite");
                      }
                    })();
                  }}
                >
                  Diff
                </TugPushButton>
                <TugPushButton
                  data-testid="text-card-conflict-overwrite"
                  role="danger"
                  onClick={() => {
                    void store.resolveConflict("overwrite");
                  }}
                >
                  Keep Mine
                </TugPushButton>
              </>
            )
          }
        />
      </div>
    </CardContentResponderScope>
  );
}

/** CardHost-facing wrapper that resolves its own cardId from context. */
export function TextCardBody() {
  const cardId = useCardId();
  return <TextCardContent cardId={cardId ?? ""} />;
}
