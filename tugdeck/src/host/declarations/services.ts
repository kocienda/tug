/**
 * The host's services: pickers, the clipboard, the OS, the window's settings,
 * the menus, dictation, updates and the frame meter.
 *
 * A payload here is typed field by field, as the geometry family's are: a
 * field the writer always writes is required, and a payload that does not
 * decode is refused whole. A payload that varies by kind is a union keyed on
 * its tag ([B04]).
 *
 * @module host/declarations/services
 */

import { INVALID, arr, bool, empty, literal, nullable, num, obj, oneOf, optional, rec, str, type Codec } from "../../bus/codec";
import { definePageCall, defineToHost, defineToPage, noReply } from "../declare";
import type { MenuCommandGate, MenuStateBodyPayload, MenuStatePayload } from "../../lib/host-menu-state";
import type { SkeletonPalette } from "../../lib/skeleton-palette";

export const sourceTreeToHost = defineToHost({
  name: "sourceTree",
  from: "shell",
  codec: empty,
  samples: [{}],
  refused: [true],
});

/** Maker ▸ Reload All Modules, asked for from the command palette. */
export const reloadAllModulesToHost = defineToHost({
  name: "reloadAllModules",
  from: "shell",
  codec: empty,
  samples: [{}],
  refused: [true],
});

export const choosePathToHost = defineToHost({
  name: "choosePath",
  from: "any",
  codec: obj({
    id: str,
    kind: literal("directory", "file", "save", "insert"),
    initialPath: nullable(str),
    suggestedName: nullable(str),
  }),
  samples: [
    { id: "path-1", kind: "directory", initialPath: "~/src", suggestedName: null },
    { id: "path-2", kind: "save", initialPath: null, suggestedName: "Untitled-2" },
  ],
  refused: [
    "path-1",
    { id: "path-1", initialPath: null, suggestedName: null },
    { id: "path-1", kind: "folder", initialPath: null, suggestedName: null },
    { id: "path-1", kind: "file", suggestedName: null },
  ],
});

export const getSettingsToHost = defineToHost({
  name: "getSettings",
  from: "any",
  codec: empty,
  samples: [{}],
  refused: [true],
});

/**
 * A theme's ground and skeleton colours, as `readSkeletonPalette` reads them
 * (`lib/skeleton-palette.ts`): the host keeps one per theme name and draws a
 * workspace's ground and its cards' skeletons in it.
 */
export const skeletonPaletteCodec: Codec<SkeletonPalette> = obj({
  theme: str,
  canvas: str,
  grid: str,
  surface: str,
  band: str,
  ink: str,
  border: str,
});

/** A sample palette, shared by the declarations that carry one. */
export const SAMPLE_PALETTE: SkeletonPalette = {
  theme: "ironclad",
  canvas: "#16181d",
  grid: "#2a2d34",
  surface: "#1c1e22",
  band: "#24272d",
  ink: "#c8ccd4",
  border: "#30343c",
};

export const setThemeToHost = defineToHost<{ color: string; palette?: SkeletonPalette }>({
  name: "setTheme",
  from: "shell",
  // `palette` is the on-screen theme's skeleton palette, under its name: the
  // host draws its grounds and skeletons in it.
  codec: obj({ color: str, palette: optional(skeletonPaletteCodec) }),
  samples: [
    { color: "#1c1e22" },
    { color: "#1c1e22", palette: SAMPLE_PALETTE },
  ],
  refused: ["#1c1e22", {}, { color: 0x1c1e22 }],
});

/**
 * How long an OS tooltip waits before it appears, in milliseconds — the
 * Tooltip Delay setting applied to the `title` tooltips WebKit hands AppKit
 * (`lib/tooltip-delay.ts`). Posted by the shell's tooltip provider.
 */
export const tooltipDelayToHost = defineToHost({
  name: "tooltipDelay",
  from: "shell",
  codec: obj({ delayMs: num }),
  samples: [{ delayMs: 1500 }, { delayMs: 0 }],
  refused: [1500, {}, { delayMs: "1500" }],
});

/**
 * A session card the user is not watching finished its turn (`complete`) or
 * needs their answer (`input`), or a pull request's checks Lookout saw
 * running passed or failed (`checks`, whose `cardId` may be the Lookout
 * card's registry id): bounce the dock as `bounce` says and, when
 * `notification` is on, post a macOS notification with `title` and `body`
 * that opens `cardId`'s card when clicked. The host acts only while Tug is
 * not the frontmost app. Posted by the shell's watcher
 * (`lib/session-notify.ts`), which has already read the user's settings.
 */
export const sessionNotifyToHost = defineToHost({
  name: "sessionNotify",
  from: "shell",
  codec: obj({
    event: literal("complete", "input", "checks"),
    bounce: literal("continued", "once", "never"),
    notification: bool,
    cardId: str,
    title: str,
    body: str,
  }),
  samples: [
    {
      event: "complete",
      bounce: "once",
      notification: false,
      cardId: "card-1",
      title: "Session finished",
      body: "brave-otter in tug is done and waiting for you.",
    },
    {
      event: "input",
      bounce: "continued",
      notification: true,
      cardId: "card-2",
      title: "Session needs your input",
      body: "A session is waiting for your answer.",
    },
    {
      event: "checks",
      bounce: "once",
      notification: true,
      cardId: "lookout",
      title: "Checks failed",
      body: "octo/tug#12, “Add the Lookout card”",
    },
  ],
  refused: [
    "complete",
    {},
    { event: "done", bounce: "once", notification: false, cardId: "c", title: "t", body: "b" },
    { event: "complete", bounce: "twice", notification: false, cardId: "c", title: "t", body: "b" },
    { event: "complete", bounce: "once", notification: "yes", cardId: "c", title: "t", body: "b" },
  ],
});

/**
 * The Settings card asks what macOS will do with a Tug notification, answered
 * with `onNotifyStatus` under `requestId`. `status` only reads; `authorize`
 * asks macOS for permission first; `test` posts a notification after a few
 * seconds, unless Tug is still frontmost then; `settings` opens Tug's pane in
 * System Settings.
 */
export const notifyCheckToHost = defineToHost({
  name: "notifyCheck",
  from: "any",
  codec: obj({ requestId: str, verb: literal("status", "authorize", "test", "settings") }),
  samples: [
    { requestId: "notify-1", verb: "status" },
    { requestId: "notify-2", verb: "test" },
  ],
  refused: ["status", { requestId: "notify-1" }, { requestId: "notify-1", verb: "ask" }, { requestId: 1, verb: "status" }],
});

export const clipboardReadToHost = defineToHost({
  name: "clipboardRead",
  from: "any",
  codec: obj({ requestId: str }),
  samples: [{ requestId: "clip-1" }],
  refused: ["clip-1", { requestId: 7 }],
});

/** A copy's plain text, its atom sidecar and its rich text; `""` for a flavour it has none of. */
export const clipboardWriteToHost = defineToHost({
  name: "clipboardWrite",
  from: "any",
  codec: obj({ text: str, atoms: str, html: str }),
  samples: [
    { text: "hello", atoms: "", html: "<p>hello</p>" },
    { text: "hello", atoms: "{\"atoms\":[]}", html: "" },
  ],
  refused: ["hello", { text: "hello" }, { text: "hello", atoms: null, html: "" }],
});

export const clipboardWriteImageToHost = defineToHost({
  name: "clipboardWriteImage",
  from: "any",
  codec: obj({ base64: str }),
  samples: [{ base64: "iVBORw0KGgo=" }],
  refused: ["iVBORw0KGgo=", {}],
});

/**
 * A key equivalent in the host's alphabet. Each modifier is absent or a
 * boolean, and absent reads as up.
 */
const chordSpec = obj({
  keyEquivalent: str,
  command: optional(bool),
  shift: optional(bool),
  option: optional(bool),
  control: optional(bool),
});

/**
 * One menu item's gate. Every field is optional, because absence is a reading
 * of its own — "the host's tier keeps the item" — and `chord` has three: absent
 * leaves the key equivalent alone, `null` detaches it, a spec applies one.
 */
const menuCommandGate: Codec<MenuCommandGate> = obj({
  enabled: optional(bool),
  state: optional(oneOf(bool, literal("mixed"))),
  title: optional(str),
  chord: optional(nullable(chordSpec)),
});

const menuSessionBlock = obj({
  cardId: str,
  sessionBound: bool,
  canInterrupt: bool,
  canChangeSettings: bool,
  permissionMode: str,
  aiSummary: str,
  hasAssistantMessage: bool,
  hasTurns: bool,
  changesVisible: bool,
  historyVisible: bool,
  commitReady: bool,
  hasCustomName: bool,
  hasArc: bool,
  engine: str,
  engineUnavailable: rec(str),
});

const menuFileBlock = obj({
  cardId: str,
  mode: literal("manual", "automatic"),
  dirty: bool,
  untitled: bool,
  readOnly: bool,
  hasPath: bool,
  conflict: bool,
});

const menuEditBlock = obj({
  cut: bool,
  copy: bool,
  paste: bool,
  delete: bool,
  selectAll: bool,
  undo: bool,
  redo: bool,
  undoLabel: str,
  redoLabel: str,
  nativeUndoToken: num,
  find: bool,
  findNext: bool,
  findPrevious: bool,
});

/** The blocks that belong to the key card: all a body page posts. */
const menuCardBlocks = {
  session: nullable(menuSessionBlock),
  file: nullable(menuFileBlock),
  document: nullable(obj({ cardId: str })),
  edit: menuEditBlock,
  commands: rec(menuCommandGate),
};

const menuStatePayload: Codec<MenuStatePayload> = obj({
  panes: arr(obj({ id: str, title: str, focused: bool, cardCount: num, closable: bool, section: literal("sidebar", "session", "other") })),
  spaces: arr(obj({ id: str, name: str, active: bool })),
  activeCard: nullable(obj({ cardId: str, component: str, closable: bool })),
  selectionActive: bool,
  stackDepth: num,
  ...menuCardBlocks,
  recentDocuments: arr(str),
  activeTheme: str,
  openQuickly: bool,
  captureArmed: bool,
  appModalOpen: bool,
});

const menuCardBlocksCodec = obj(menuCardBlocks);

/**
 * A body page's blocks. A payload carrying `panes`, which only the shell's
 * whole state carries, is never read as its blocks alone.
 */
const menuStateBodyPayload: Codec<MenuStateBodyPayload> = {
  decode: (v) => (typeof v === "object" && v !== null && "panes" in v ? INVALID : menuCardBlocksCodec.decode(v)),
  sample: menuCardBlocksCodec.sample,
};

const editIdle = {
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

/**
 * The menu-relevant state a page's aggregator publishes
 * (`lib/host-menu-state.ts`): the shell's whole payload, or a body page's
 * card-scoped blocks, which the host merges over the shell's while the body's
 * card is the key card. The two are told apart by `panes`: a malformed whole
 * payload is refused, never read as its blocks alone.
 */
export const menuStateToHost = defineToHost<MenuStatePayload | MenuStateBodyPayload>({
  name: "menuState",
  from: "any",
  codec: oneOf(menuStatePayload, menuStateBodyPayload),
  samples: [
    {
      panes: [{ id: "p1", title: "Session", focused: true, cardCount: 1, closable: true, section: "session" }],
      spaces: [{ id: "s1", name: "Main", active: true }],
      activeCard: { cardId: "c1", component: "session", closable: true },
      selectionActive: true,
      stackDepth: 1,
      session: null,
      file: { cardId: "c1", mode: "manual", dirty: true, untitled: false, readOnly: false, hasPath: true, conflict: false },
      document: null,
      edit: { ...editIdle, undo: true, undoLabel: "Typing", nativeUndoToken: 3 },
      commands: {
        "view.zoomIn": { chord: { keyEquivalent: "+", command: true } },
        "card.close": { chord: null },
        "window.jots": { enabled: true, state: "mixed", title: "Hide Jots" },
      },
      recentDocuments: ["/a.md"],
      activeTheme: "ironclad",
      openQuickly: true,
      captureArmed: false,
      appModalOpen: false,
    },
    {
      session: {
        cardId: "c1",
        sessionBound: true,
        canInterrupt: false,
        canChangeSettings: true,
        permissionMode: "default",
        aiSummary: "",
        hasAssistantMessage: false,
        hasTurns: false,
        changesVisible: false,
        historyVisible: false,
        commitReady: false,
        hasCustomName: false,
        hasArc: false,
        engine: "claude",
        engineUnavailable: { codex: "Log in" },
      },
      file: null,
      document: { cardId: "c1" },
      edit: editIdle,
      commands: { "session.stop": { enabled: false, state: false } },
    },
  ],
  refused: [
    [],
    { canUndo: false, canRedo: false, enabled: { "close-card": true } },
    { session: null, file: null, document: null, edit: editIdle, commands: { x: { state: "sideways" } } },
    { session: null, file: null, document: null, edit: editIdle, commands: { x: { chord: { command: true } } } },
    { file: null, document: null, edit: editIdle, commands: {} },
    { panes: [], session: null, file: null, document: null, edit: editIdle, commands: {} },
  ],
});

export const openPathToHost = defineToHost({
  name: "openPath",
  from: "any",
  codec: obj({ path: str, kind: literal("file", "folder", "reveal", "app") }),
  samples: [
    { path: "~/CLAUDE.md", kind: "file" },
    { path: "~/Projects", kind: "folder" },
    { path: "/tmp/shots/one.png", kind: "reveal" },
    { path: "/tmp/shots/one.png", kind: "app" },
  ],
  refused: ["~/CLAUDE.md", { path: "~/CLAUDE.md" }, { path: "~/CLAUDE.md", kind: "edit" }],
});

/** The selected text and the baseline origin and font its callout is drawn with. */
export const lookUpInDictionaryToHost = defineToHost({
  name: "lookUpInDictionary",
  from: "any",
  codec: obj({ text: str, x: num, y: num, fontFamily: str, fontSize: num, bold: bool, italic: bool }),
  samples: [{ text: "lexicon", x: 120, y: 340, fontFamily: "Inter", fontSize: 14, bold: false, italic: false }],
  refused: ["lexicon", { text: "lexicon" }, { text: "lexicon", x: "120", y: 340, fontFamily: "", fontSize: 14, bold: false, italic: false }],
});

/** A word to check, answered with `onSpellingGuesses` under `requestId`. */
export const spellingGuessesToHost = defineToHost({
  name: "spellingGuesses",
  from: "any",
  codec: obj({ requestId: str, word: str }),
  samples: [{ requestId: "spell-1", word: "frsutrated" }],
  refused: ["frsutrated", { requestId: "spell-1" }, { requestId: 1, word: "frsutrated" }],
});

/**
 * A word the spell checker should stop flagging: `learn` adds it to the
 * user's dictionary for good, `ignore` accepts it for as long as the app runs.
 */
export const rememberSpellingToHost = defineToHost({
  name: "rememberSpelling",
  from: "any",
  codec: obj({ word: str, kind: literal("learn", "ignore") }),
  samples: [
    { word: "tugdeck", kind: "learn" },
    { word: "frsutrated", kind: "ignore" },
  ],
  refused: ["tugdeck", { word: "tugdeck" }, { word: "tugdeck", kind: "forget" }],
});

export const trashPathToHost = defineToHost({
  name: "trashPath",
  from: "any",
  codec: obj({ requestId: str, path: str }),
  samples: [{ requestId: "trash-1", path: "~/Desktop/a.png" }],
  refused: ["~/Desktop/a.png", { requestId: "trash-1" }],
});

export const restorePathToHost = defineToHost({
  name: "restorePath",
  from: "any",
  codec: obj({ requestId: str, trashedPath: str, destination: str }),
  samples: [{ requestId: "trash-2", trashedPath: "~/.Trash/a.png", destination: "~/Desktop/a.png" }],
  refused: ["~/.Trash/a.png", { requestId: "trash-2", trashedPath: "~/.Trash/a.png" }],
});

export const thumbnailPathToHost = defineToHost({
  name: "thumbnailPath",
  from: "any",
  codec: obj({ requestId: str, path: str, size: num }),
  samples: [{ requestId: "thumb-1", path: "~/Documents/report.pdf", size: 64 }],
  refused: ["~/Documents/report.pdf", { requestId: "thumb-1", path: "~/Documents/report.pdf" }],
});

/**
 * Whether a file is there and which app `open` would hand it to, answered with
 * `onDefaultApp` under `requestId`. The preview lightbox asks before it offers
 * Open in Default App, so the button can name the app and stay disabled for a
 * file that is gone.
 */
export const defaultAppToHost = defineToHost({
  name: "defaultApp",
  from: "any",
  codec: obj({ requestId: str, path: str }),
  samples: [{ requestId: "app-1", path: "/tmp/shots/one.png" }],
  refused: ["/tmp/shots/one.png", { requestId: "app-1" }, { requestId: 1, path: "/tmp/a.png" }],
});

/** A session's two renderings, which the save panel's format popup chooses between. */
export const exportSessionToHost = defineToHost({
  name: "exportSession",
  from: "any",
  codec: obj({ id: str, baseName: str, markdown: str, jsonl: str }),
  samples: [{ id: "export-1", baseName: "tug-session", markdown: "# Session", jsonl: "{}\n" }],
  refused: ["export-1", { id: "export-1" }, { id: "export-1", baseName: "s", markdown: "# S", jsonl: null }],
});

/**
 * The four formats a share makes. A Markdown artifact travels as `text`; an
 * RTF, PDF or PNG is a file the host rendered, named by `path`.
 */
const shareFormat = literal("markdown", "rtf", "pdf", "png");

/**
 * Show a share's artifact in the host's preview sheet: the scrubbed Markdown
 * as `text`, or a rendered file at `path` (`""` for the one unused).
 * The sheet has one button, Done. Answered with `onShareDone` under `id`:
 * `done` when it is dismissed.
 */
export const sharePreviewToHost = defineToHost({
  name: "sharePreview",
  from: "any",
  codec: obj({ id: str, format: shareFormat, text: str, path: str }),
  samples: [
    { id: "share-1", format: "markdown", text: "# Session\n", path: "" },
    { id: "share-2", format: "pdf", text: "", path: "/tmp/tug-share/share-2.pdf" },
    { id: "share-5", format: "rtf", text: "", path: "/tmp/tug-share/share-5.rtf" },
  ],
  refused: [
    "share-1",
    { id: "share-1", format: "docx", text: "", path: "" },
    { id: "share-1", format: "markdown", text: "# S" },
  ],
});

/**
 * Save a previewed share artifact through the save panel, offering only its
 * one format. Answered with `onShareDone` under `id`.
 */
export const shareSaveToHost = defineToHost({
  name: "shareSave",
  from: "any",
  codec: obj({ id: str, baseName: str, format: shareFormat, text: str, path: str }),
  samples: [
    { id: "share-3", baseName: "tug-share-tug", format: "markdown", text: "# Session\n", path: "" },
    { id: "share-4", baseName: "tug-share-tug", format: "png", text: "", path: "/tmp/tug-share/share-4.png" },
  ],
  refused: [
    { id: "share-3", format: "markdown", text: "", path: "" },
    { id: "share-3", baseName: "b", format: "markdown", text: null, path: "" },
  ],
});

/**
 * Copy a rendered share: the PDF or PNG at `path` as itself
 * (`com.adobe.pdf`, `public.png`), with the Markdown `text` as its
 * plain-text flavour. A Markdown share's Copy goes through `clipboardWrite`.
 * Answered with `onShareDone` under `id`.
 */
export const shareCopyToHost = defineToHost({
  name: "shareCopy",
  from: "any",
  codec: obj({ id: str, path: str, text: str }),
  samples: [{ id: "share-7", path: "/tmp/tug-share/share-7.png", text: "# Session\n" }],
  refused: ["share-7", { id: "share-7", path: "/tmp/a.png" }, { id: "share-7", path: 7, text: "" }],
});

/**
 * Show the system share picker over a previewed artifact: the rendered file at
 * `path`, or the Markdown `text`. `x`, `y`, `w`, `h` are the Share… button's
 * rect in the posting page's viewport. Answered with `onShareDone` under `id`.
 */
export const sharePickToHost = defineToHost({
  name: "sharePick",
  from: "any",
  codec: obj({ id: str, format: shareFormat, path: str, text: str, x: num, y: num, w: num, h: num }),
  samples: [
    { id: "share-8", format: "pdf", path: "/tmp/tug-share/share-8.pdf", text: "", x: 400, y: 600, w: 72, h: 24 },
    { id: "share-9", format: "markdown", path: "", text: "# Session\n", x: 0, y: 0, w: 1, h: 1 },
  ],
  refused: [
    "share-8",
    { id: "share-8", format: "pdf", path: "", text: "", x: 0, y: 0, w: 1 },
    { id: "share-8", format: "docx", path: "", text: "", x: 0, y: 0, w: 1, h: 1 },
  ],
});

/**
 * The formats the host renders: a PDF or PNG from the share page, and RTF
 * converted from standalone HTML with no page at all.
 */
const shareRenderFormat = literal("pdf", "png", "rtf");

/**
 * Render a share document (`ShareRenderDocument`, as JSON) to a file: the host
 * loads the share page in a hidden view, hands it the document, and answers
 * `onShareRendered` under `id`.
 */
export const shareRenderToHost = defineToHost({
  name: "shareRender",
  from: "any",
  codec: obj({ id: str, format: shareRenderFormat, document: str }),
  samples: [
    { id: "share-render-1", format: "png", document: "{\"version\":1}" },
    { id: "share-render-2", format: "pdf", document: "{}" },
    { id: "share-render-3", format: "rtf", document: "<!DOCTYPE html><p>Hi</p>" },
  ],
  refused: [
    "share-render-1",
    { id: "share-render-1", format: "markdown", document: "{}" },
    { id: "share-render-1", format: "png" },
  ],
});

/**
 * The share page booted and is listening for its document. Taken only from a
 * view the host's renderer made.
 */
export const shareHelloToHost = defineToHost({
  name: "shareHello",
  from: "any",
  codec: obj({ id: str }),
  samples: [{ id: "share-render-1" }],
  refused: ["share-render-1", {}, { id: 7 }],
});

/**
 * The share page has mounted its document and every enhancement a reader
 * would see has landed: `width` and `height` are the document's full size in
 * CSS pixels. A turns document is as wide as its column; a figure is as wide
 * as it drew. Taken only from a view the host's renderer made.
 */
export const shareRenderReadyToHost = defineToHost({
  name: "shareRenderReady",
  from: "any",
  codec: obj({ id: str, width: num, height: num }),
  samples: [
    { id: "share-render-1", width: 720, height: 1840 },
    { id: "share-render-2", width: 488, height: 356 },
  ],
  refused: [
    "share-render-1",
    { id: "share-render-1" },
    { id: "share-render-1", height: 1840 },
    { id: "share-render-1", width: 720, height: "1840" },
  ],
});

/**
 * The share page's inline-styled HTML of what it drew, answering the host's
 * `onShareHtmlRequest`: the rich flavour a PDF's Copy writes beside the
 * Markdown. Taken only from a view the host's renderer made.
 */
export const shareRenderHtmlToHost = defineToHost({
  name: "shareRenderHtml",
  from: "any",
  codec: obj({ id: str, html: str }),
  samples: [{ id: "share-render-1", html: "<div style=\"color: rgb(0, 0, 0)\">Hi</div>" }],
  refused: ["share-render-1", { id: "share-render-1" }, { html: "" }],
});

/**
 * The name of one update-flow control, posted bare: `UpdateAction` in
 * `tugapp/Sources/UpdateState.swift`, one for one.
 */
export const updateActionToHost = defineToHost({
  name: "updateAction",
  from: "shell",
  codec: literal("install", "later", "skip", "cancel", "pause", "resume", "retry", "dismiss", "check"),
  samples: ["install", "later", "check"],
  refused: [{ action: "install" }, "sideways"],
});

/**
 * A dictation verb for the session `id`: `start` claims the mic, `stop`
 * truncates, `finish` asks for the settled reading of what was heard.
 */
export const dictationToHost = defineToHost({
  name: "dictation",
  from: "any",
  codec: obj({ id: str, verb: literal("start", "stop", "finish") }),
  samples: [
    { id: "d1", verb: "start" },
    { id: "d1", verb: "finish" },
  ],
  refused: ["start", { id: "d1", verb: "listen" }, { verb: "stop" }],
});

/** The Layout card's Zoom row asks for a level; the host owns the factor. */
export const pageZoomToHost = defineToHost({
  name: "pageZoom",
  from: "any",
  codec: obj({ factor: num }),
  samples: [{ factor: 1.25 }],
  refused: [1.25, { factor: "1.25" }],
});

/**
 * A card's or the overlay's page has written the zoom's transform: the host
 * may rasterize it at that scale. Said after the write, so the page lays out
 * once at the factor it is drawn at rather than first at the one it is leaving.
 */
export const zoomDrawnToHost = defineToHost({
  name: "zoomDrawn",
  from: "any",
  codec: obj({ factor: num }),
  samples: [{ factor: 1.25 }],
  refused: [1.25, { factor: "1.25" }],
});

export const hostFramesToHost = defineToHost({
  name: "hostFrames",
  from: "shell",
  codec: obj({ requestId: str, windowMs: num }),
  samples: [{ requestId: "frames-1", windowMs: 2000 }],
  refused: ["frames-1", { requestId: "frames-1" }, { requestId: 7, windowMs: 2000 }],
});

/**
 * Settings → Diagnostics' Capture frames: the host writes a burst of the
 * window's composited frames to a folder and reveals it. From any page, since
 * the Settings card may be a body; the host honours it only while Diagnostics
 * is on.
 */
export const captureFramesToHost = defineToHost({
  name: "captureFrames",
  from: "any",
  codec: empty,
  samples: [{}],
  refused: [true],
});

// Host → page.

/** The host's settings: the maker-mode gate and the source tree, null when unset. */
export const settingsLoadedToPage = defineToPage({
  member: "onSettingsLoaded",
  to: "any",
  codec: obj({ makerMode: bool, sourceTree: nullable(str) }),
  samples: [
    { makerMode: true, sourceTree: "/Users/me/src/tug" },
    { makerMode: false, sourceTree: null },
  ],
  refused: [true, { makerMode: "yes", sourceTree: null }, { sourceTree: null }],
});

/** The path a picker chose, or null when it was dismissed. */
export const pathChosenToPage = defineToPage({
  member: "onPathChosen",
  to: "any",
  codec: obj({ id: str, path: nullable(str), paths: arr(str) }),
  samples: [
    { id: "tug-path-1", path: "/Users/me/notes.md", paths: ["/Users/me/notes.md"] },
    { id: "tug-path-2", path: null, paths: [] },
    { id: "tug-path-3", path: "/Users/me/a.png", paths: ["/Users/me/a.png", "/Users/me/b.png"] },
  ],
  refused: [
    "tug-path-1",
    { path: "/Users/me/notes.md", paths: ["/Users/me/notes.md"] },
    { id: "tug-path-1", path: 7, paths: [] },
    { id: "tug-path-1", path: "/Users/me/notes.md" },
  ],
});

/**
 * The file paths a drag entering this page carries, read by the host off the
 * drag's pasteboard — empty for a drag with no files. WebKit hides a Finder
 * drag's locations from the page, so this is how a drop learns them.
 *
 * `openable` is the host's verdict on each path, in the same order: whether
 * Tug can open it in a card. The page can read neither a file's type nor its
 * bytes, so a surface that opens what is dropped on it judges by this.
 */
export const dragFilesToPage = defineToPage({
  member: "onDragFiles",
  to: "any",
  codec: obj({ paths: arr(str), openable: arr(bool) }),
  samples: [
    { paths: ["/Users/me/Desktop/notes.pdf", "/Users/me/Desktop/Folder"], openable: [true, false] },
    { paths: [], openable: [] },
  ],
  refused: [
    ["/Users/me/Desktop/notes.pdf"],
    { paths: [7], openable: [true] },
    { paths: ["/Users/me/Desktop/notes.pdf"] },
    { paths: ["/Users/me/Desktop/notes.pdf"], openable: ["yes"] },
    {},
  ],
});

export const exportDoneToPage = defineToPage({
  member: "onExportDone",
  to: "any",
  codec: obj({ id: str, result: literal("saved", "canceled") }),
  samples: [
    { id: "tug-export-1", result: "saved" },
    { id: "tug-export-2", result: "canceled" },
  ],
  refused: ["saved", { id: "tug-export-1", result: "failed" }, { result: "saved" }],
});

/** How a share's preview, save, copy or pick ended. */
export const shareDoneToPage = defineToPage({
  member: "onShareDone",
  to: "any",
  codec: obj({ id: str, result: literal("done", "canceled", "shown", "failed") }),
  samples: [
    { id: "share-1", result: "done" },
    { id: "share-3", result: "canceled" },
    { id: "share-5", result: "shown" },
    { id: "share-6", result: "failed" },
  ],
  refused: ["done", { id: "share-1", result: "saved" }, { result: "done" }],
});

/** The document the share page is to render, as the JSON the requester posted. */
export const shareDocumentToPage = defineToPage({
  member: "onShareDocument",
  to: "any",
  codec: obj({ id: str, document: str }),
  samples: [{ id: "share-render-1", document: "{\"version\":1}" }],
  refused: ["share-render-1", { id: "share-render-1" }, { document: "{}" }],
});

/** The host asks the share page for the inline-styled HTML of what it drew. */
export const shareHtmlRequestToPage = defineToPage({
  member: "onShareHtmlRequest",
  to: "any",
  codec: obj({ id: str }),
  samples: [{ id: "share-render-1" }],
  refused: ["share-render-1", {}, { id: 7 }],
});

/**
 * How a render ended: `ok` with the file at `path`, its height in CSS pixels
 * and its page count (one: a PDF is a single continuous page, and an image
 * has no height cap); `failed` otherwise. `html` is `""` except for an `ok` PDF.
 */
export const shareRenderedToPage = defineToPage({
  member: "onShareRendered",
  to: "any",
  codec: obj({
    id: str,
    result: literal("ok", "failed"),
    path: str,
    height: num,
    pages: num,
    html: str,
  }),
  samples: [
    { id: "share-render-1", result: "ok", path: "/tmp/tug-share/share-render-1.png", height: 1840, pages: 1, html: "" },
    { id: "share-render-2", result: "failed", path: "", height: 0, pages: 0, html: "" },
  ],
  refused: [
    "ok",
    { id: "share-render-1", result: "done", path: "", height: 0, pages: 0, html: "" },
    { id: "share-render-1", result: "tooTall", path: "", height: 9100, pages: 0, html: "" },
    { id: "share-render-1", result: "ok", path: "", height: 0, pages: 0 },
  ],
});

/** The pasteboard's plain text, rich text and atom sidecar; `""` for a flavour it has none of. */
export const clipboardReadToPage = defineToPage({
  member: "onClipboardRead",
  to: "any",
  codec: obj({ requestId: str, text: str, html: str, atoms: str }),
  samples: [{ requestId: "clip-1", text: "it's \"quoted\" and split", html: "<b>x</b>", atoms: "" }],
  refused: ["clip-1", { requestId: "clip-1", text: "x" }],
});

/**
 * Whether the system spell checker flags the word, and its guesses in the
 * order the checker ranks them; `[]` when it has none or the word is spelled.
 */
export const spellingGuessesToPage = defineToPage({
  member: "onSpellingGuesses",
  to: "any",
  codec: obj({ requestId: str, misspelled: bool, guesses: arr(str) }),
  samples: [
    { requestId: "spell-1", misspelled: true, guesses: ["frustrated", "frustrate"] },
    { requestId: "spell-2", misspelled: false, guesses: [] },
  ],
  refused: ["spell-1", { requestId: "spell-1", misspelled: true }, { requestId: "spell-1", misspelled: "yes", guesses: [] }],
});

/**
 * What macOS will do with a Tug notification, and how a `test` went.
 * `banners` is false when the alert style is None or alerts are off, where a
 * notification goes straight to Notification Center. `test` is `none` for
 * every verb but `test`; `frontmost` is a test not posted because Tug was
 * still the frontmost app; `dropped` is a post macOS accepted and then did not
 * deliver; `error` is `""` unless `test` is `failed`.
 */
export const notifyStatusToPage = defineToPage({
  member: "onNotifyStatus",
  to: "any",
  codec: obj({
    requestId: str,
    authorization: literal("notDetermined", "denied", "authorized"),
    banners: bool,
    test: literal("none", "delivered", "dropped", "frontmost", "failed"),
    error: str,
  }),
  samples: [
    { requestId: "notify-1", authorization: "authorized", banners: true, test: "none", error: "" },
    { requestId: "notify-2", authorization: "authorized", banners: true, test: "delivered", error: "" },
    { requestId: "notify-3", authorization: "denied", banners: false, test: "failed", error: "macOS does not allow notifications from Tug." },
    { requestId: "notify-4", authorization: "notDetermined", banners: false, test: "none", error: "" },
    { requestId: "notify-5", authorization: "authorized", banners: true, test: "frontmost", error: "" },
  ],
  refused: [
    "authorized",
    { requestId: "notify-1", authorization: "authorized", banners: true, test: "none" },
    { requestId: "notify-1", authorization: "provisional", banners: true, test: "none", error: "" },
    { requestId: "notify-1", authorization: "authorized", banners: "on", test: "none", error: "" },
    { requestId: "notify-1", authorization: "authorized", banners: true, test: "sent", error: "" },
  ],
});

/** What a trash or a restore came to: where the file went, or why it did not move. */
export type TrashResult =
  | { readonly requestId: string; readonly ok: true; readonly trashedPath: string }
  | { readonly requestId: string; readonly ok: true; readonly restoredPath: string }
  | { readonly requestId: string; readonly ok: false; readonly error: string };

const trashResultCodec: Codec<TrashResult> = oneOf(
  obj({ requestId: str, ok: literal(true), trashedPath: str }),
  obj({ requestId: str, ok: literal(true), restoredPath: str }),
  obj({ requestId: str, ok: literal(false), error: str }),
);

export const trashResultToPage = defineToPage<TrashResult>({
  member: "onTrashResult",
  to: "any",
  codec: trashResultCodec,
  samples: [
    { requestId: "trash-1", ok: true, trashedPath: "/Users/me/.Trash/a.png" },
    { requestId: "trash-2", ok: true, restoredPath: "/Users/me/Desktop/a-2.png" },
    { requestId: "trash-3", ok: false, error: "outside the project" },
  ],
  refused: [false, { requestId: "trash-1", ok: true }, { requestId: "trash-1", ok: false, trashedPath: "/x" }],
});

/** A QuickLook thumbnail as a PNG data URL, or null when the file has none. */
export const thumbnailToPage = defineToPage({
  member: "onThumbnail",
  to: "any",
  codec: obj({ requestId: str, dataUrl: nullable(str) }),
  samples: [
    { requestId: "thumb-1", dataUrl: "data:image/png;base64,iVBORw0KGgo=" },
    { requestId: "thumb-2", dataUrl: null },
  ],
  refused: [null, { requestId: "thumb-1" }, { requestId: "thumb-1", dataUrl: false }],
});

/**
 * The answer to `defaultApp`: whether the file exists, and the display name of
 * the app that opens it, or null when it is gone or no app claims its type.
 */
export const defaultAppToPage = defineToPage({
  member: "onDefaultApp",
  to: "any",
  codec: obj({ requestId: str, exists: bool, appName: nullable(str) }),
  samples: [
    { requestId: "app-1", exists: true, appName: "Preview" },
    { requestId: "app-2", exists: true, appName: null },
    { requestId: "app-3", exists: false, appName: null },
  ],
  refused: [null, { requestId: "app-1", exists: true }, { requestId: "app-1", exists: "yes", appName: null }],
});

/** One presentation sample of a metered layer: ms from arming, position, opacity. */
export interface HostFrameSample {
  t: number;
  x: number;
  y: number;
  opacity: number;
}

/** A window of host display-link ticks (Spec S06's `HostFrameReading`). */
export interface HostFrameReading {
  periodMs: number;
  ticks: number;
  expectedTicks: number;
  missed: number;
  worstGapMs: number;
  gapsOverPeriod: Array<{ atMs: number; gapMs: number }>;
  /** The single sampled layer's samples, when the meter was armed sampling one. */
  samples?: HostFrameSample[];
  /** The wall clock (ms since 1970) at the meter's arming; its `t` are from there. */
  armedWallMs: number;
  /** Every tick inside the window, ms from arming. */
  tickMs: number[];
  /**
   * Each layer the meter sampled by name — a carried body's container under
   * its card id — with the spans its beats move it over, and across those
   * the share of ticks its presentation advanced on and its longest still run.
   */
  layers: Record<
    string,
    {
      samples: HostFrameSample[];
      active: Array<{ fromMs: number; toMs: number }>;
      activeTicks: number;
      advancedRatio: number | null;
      worstStillMs: number;
    }
  >;
}

const sample: Codec<HostFrameSample> = obj({ t: num, x: num, y: num, opacity: num });

const hostFrameReadingCodec: Codec<HostFrameReading> = obj({
  periodMs: num,
  ticks: num,
  expectedTicks: num,
  missed: num,
  worstGapMs: num,
  gapsOverPeriod: arr(obj({ atMs: num, gapMs: num })),
  samples: optional(arr(sample)),
  armedWallMs: num,
  tickMs: arr(num),
  layers: rec(
    obj({
      samples: arr(sample),
      active: arr(obj({ fromMs: num, toMs: num })),
      activeTicks: num,
      advancedRatio: nullable(num),
      worstStillMs: num,
    }),
  ),
});

const reading: HostFrameReading = {
  periodMs: 8.33,
  ticks: 238,
  expectedTicks: 240,
  missed: 2,
  worstGapMs: 25,
  gapsOverPeriod: [{ atMs: 812.5, gapMs: 25 }],
  armedWallMs: 1760000000000.5,
  tickMs: [8.3, 16.7],
  layers: {},
};

/** What the host's display link read over a page's window. */
export const hostFramesToPage = defineToPage<{ requestId: string; reading: HostFrameReading }>({
  member: "onHostFrames",
  to: "shell",
  codec: obj({ requestId: str, reading: hostFrameReadingCodec }),
  samples: [
    { requestId: "frames-1", reading },
    {
      requestId: "frames-2",
      reading: {
        ...reading,
        samples: [{ t: 0, x: 10, y: 20, opacity: 1 }],
        layers: {
          c1: {
            samples: [{ t: 0, x: 10, y: 20, opacity: 1 }],
            active: [{ fromMs: 0, toMs: 300 }],
            activeTicks: 36,
            advancedRatio: 0.97,
            worstStillMs: 16.7,
          },
          c2: { samples: [], active: [], activeTicks: 0, advancedRatio: null, worstStillMs: 0 },
        },
      },
    },
  ],
  refused: ["frames-1", { requestId: "frames-1", reading: {} }, { requestId: "frames-1", reading: { ...reading, tickMs: undefined } }],
});

/** Why a dictation session never started. The button speaks each of these. */
export type DictationRefusalReason =
  | "microphone-permission"
  | "speech-permission"
  | "no-model"
  | "no-input-device"
  | "unavailable"
  | "error";

/** Why a live dictation session ended. */
export type DictationEndReason = "stopped" | "superseded" | "device-lost" | "error";

/**
 * One dictation event from the host: `DictationEvent` in
 * `tugapp/Sources/DictationState.swift`, keyed on `kind`.
 *
 * The ordering rules are the host's to keep: zero or more `preparing`, then
 * exactly one of `ready` or `refused`; after `ready`, any interleaving of
 * `volatile` and `final`, then exactly one `ended`, and nothing after it.
 * `volatile.text` is the whole provisional tail since the last `final` and
 * each one replaces the previous; the concatenation of every `final.text` is
 * the transcript.
 */
export type DictationEvent =
  | { id: string; kind: "preparing" }
  | { id: string; kind: "ready" }
  /** Reserved. The host never sends one: the live face is the wave. */
  | { id: string; kind: "level"; level: number }
  | { id: string; kind: "volatile"; text: string }
  | { id: string; kind: "final"; text: string }
  | { id: string; kind: "ended"; reason: DictationEndReason; message?: string }
  | { id: string; kind: "refused"; reason: DictationRefusalReason; message?: string };

const dictationEventCodec: Codec<DictationEvent> = oneOf(
  obj({ id: str, kind: literal("preparing") }),
  obj({ id: str, kind: literal("ready") }),
  obj({ id: str, kind: literal("level"), level: num }),
  obj({ id: str, kind: literal("volatile"), text: str }),
  obj({ id: str, kind: literal("final"), text: str }),
  obj({ id: str, kind: literal("ended"), reason: literal("stopped", "superseded", "device-lost", "error"), message: optional(str) }),
  obj({
    id: str,
    kind: literal("refused"),
    reason: literal("microphone-permission", "speech-permission", "no-model", "no-input-device", "unavailable", "error"),
    message: optional(str),
  }),
);

export const dictationToPage = defineToPage<DictationEvent>({
  member: "onDictation",
  to: "any",
  codec: dictationEventCodec,
  samples: [
    { id: "d1", kind: "preparing" },
    { id: "d1", kind: "ready" },
    { id: "d1", kind: "level", level: 0.4 },
    { id: "d1", kind: "volatile", text: "hello \"there\"" },
    { id: "d1", kind: "final", text: "hello there" },
    { id: "d1", kind: "ended", reason: "device-lost" },
    { id: "d1", kind: "ended", reason: "error", message: "the tap fell over" },
    { id: "d1", kind: "refused", reason: "no-model" },
  ],
  refused: [
    "ready",
    { id: "d1", kind: "listening" },
    { id: "d1", kind: "volatile" },
    { id: "d1", kind: "ended", reason: "finished" },
    { id: "d1", kind: "refused", reason: "superseded" },
    { id: "d1", kind: "ended", reason: "stopped", message: null },
  ],
});

/**
 * The update flow's state: `UpdateSnapshot` in
 * `tugapp/Sources/UpdateState.swift`.
 *
 * One object rather than a union keyed on `stage`, and on purpose: the host
 * writes every field in every stage (an `idle` snapshot still carries the
 * running version and the reveal count), and the store keeps the snapshot
 * whole, so a stage's variant would differ from the next only in which of
 * the same fourteen fields it reads, never in which it carries.
 */
export const updateStateToPage = defineToPage({
  member: "onUpdateState",
  to: "shell",
  codec: obj({
    stage: literal("idle", "checking", "available", "downloading", "paused", "extracting", "readyToInstall", "installing", "upToDate", "error"),
    version: str,
    build: str,
    currentVersion: str,
    releaseNotes: nullable(str),
    releaseNotesFailed: bool,
    claudeCodeFloor: nullable(str),
    userInitiated: bool,
    percent: nullable(num),
    receivedBytes: num,
    expectedBytes: num,
    message: str,
    cancellable: bool,
    revealCount: num,
  }),
  samples: [
    {
      stage: "available",
      version: "1.4.0",
      build: "140",
      currentVersion: "1.3.2",
      releaseNotes: null,
      releaseNotesFailed: false,
      claudeCodeFloor: null,
      userInitiated: true,
      percent: null,
      receivedBytes: 0,
      expectedBytes: 0,
      message: "",
      cancellable: false,
      revealCount: 1,
    },
    {
      stage: "available",
      version: "1.4.0",
      build: "140",
      currentVersion: "1.3.2",
      releaseNotes: null,
      releaseNotesFailed: false,
      claudeCodeFloor: "2.1.285",
      userInitiated: true,
      percent: null,
      receivedBytes: 0,
      expectedBytes: 0,
      message: "",
      cancellable: false,
      revealCount: 1,
    },
  ],
  refused: [
    "available",
    { stage: "available" },
    {
      stage: "sideways",
      version: "",
      build: "",
      currentVersion: "1.3.2",
      releaseNotes: null,
      releaseNotesFailed: false,
      claudeCodeFloor: null,
      userInitiated: false,
      percent: null,
      receivedBytes: 0,
      expectedBytes: 0,
      message: "",
      cancellable: false,
      revealCount: 0,
    },
  ],
});

/** The window's standing zoom, with no transition. */
export const pageZoomToPage = defineToPage<{ factor: number; fit?: number; level?: number }>({
  member: "onPageZoom",
  to: "shell",
  codec: obj({ factor: num, fit: optional(num), level: optional(num) }),
  samples: [{ factor: 1.25 }, { factor: 0.73, fit: 0.733, level: 1 }],
  refused: [1.25, { factor: "1.25" }],
});

/** A click on an inactive window, at its viewport point. */
export const activationClickToPage = defineToPage({
  member: "onActivationClick",
  to: "shell",
  codec: obj({ x: num, y: num }),
  samples: [{ x: 412.5, y: 96 }],
  refused: [[412.5, 96], { x: 412.5 }],
});

/**
 * The host's network-path hint. `unknown` is a status this host build does
 * not know, which the store reads as no evidence at all.
 */
export const networkPathToPage = defineToPage({
  member: "onNetworkPath",
  to: "shell",
  codec: obj({
    status: literal("satisfied", "unsatisfied", "requiresConnection", "unknown"),
    isExpensive: bool,
    isConstrained: bool,
  }),
  samples: [
    { status: "unsatisfied", isExpensive: false, isConstrained: true },
    { status: "unknown", isExpensive: false, isConstrained: false },
  ],
  refused: ["satisfied", { status: "online", isExpensive: false, isConstrained: false }, { status: "satisfied" }],
});

/** A trackpad scroll's phase edge: `touched`, `lifted` or `momentum`. */
export const scrollPhaseToPage = defineToPage({
  member: "onScrollPhase",
  to: "any",
  codec: literal("touched", "lifted", "momentum"),
  samples: ["touched", "lifted", "momentum"],
  refused: [{ edge: "touched" }, "began"],
});

/**
 * Travel a card's page took for the flow strip before the host latched its
 * swipe to the shell: the shell's wheel adds it to its gesture as if the
 * deltas had reached the canvas, so the strip loses none of the swipe.
 */
export const swipeHeldToPage = defineToPage({
  member: "onSwipeHeld",
  to: "shell",
  codec: obj({ delta: num }),
  samples: [{ delta: 20 }, { delta: -3.5 }],
  refused: [20, {}, { delta: "20" }],
});

/**
 * Write the deck root's zoom, and resolve once the new factor has painted and
 * whatever it re-tunes has landed. The host awaits it (`callAsyncJavaScript`),
 * and the reply is only the settling: `null`.
 */
export const pageZoomApplyCall = definePageCall({
  receiver: "bridge",
  member: "onPageZoomApply",
  codec: num,
  replyCodec: noReply,
  samples: [1.25, 0.5],
  refused: ["1.25", { factor: 1.25 }, null],
  replies: [null],
  refusedReplies: [{ ok: true }, 0],
});
