/**
 * The editor kit's front door: what the editors and feature code take from
 * the kit, and nothing they do not.
 *
 * The kit is the CodeMirror machinery the text editors are built from — atom
 * widgets, the clipboard and drop filters, the keymap, the find engine, the
 * line and quote commands, the carets. Code outside the kit imports it from
 * here. An import that reaches past this file to one of the kit's modules is
 * counted by the conformance check (K01), and the count, recorded in
 * `component-baseline.json`, may only fall: a caller moved to this door
 * lowers it, and a new caller past it fails the audit.
 *
 * The sidecar's wire format and MIME type, and the clipboard provenance
 * helpers, live in `lib/` (`tug-atoms-mime.ts`, `clipboard-origin.ts`) and are
 * taken from there, not through the kit.
 *
 * Laws:
 *  - [L19] file structure / docstring discipline.
 *
 * @module components/tugways/editor-kit
 */

export { annotationLinkExtension } from "./annotation-links";
export {
  argumentHintPlugin,
  argumentHintRefreshFacet,
  argumentHintResolverFacet,
  argumentHintTheme,
  type ArgumentHintRefreshSource,
  type ArgumentHintResolver,
} from "./argument-hint-extension";
export {
  addAtomsEffect,
  atomBytesStoreFacet,
  atomChipVerdictsFacet,
  atomDecorationField,
  atomInvertedEffects,
  atomPathRootsFacet,
  AtomWidget,
  getAtomsInRange,
  getAtomsInState,
  insertAtomAtSelection,
  pendingAtomSyncPlugin,
  pendingAtomTheme,
  regenCaretResync,
  regenerateAtomsEffect,
  removeAtomById,
  replaceAtomsEffect,
  selectedAtomSyncPlugin,
  sessionVerdictRegenPlugin,
  type AtomChipVerdicts,
  type PositionedAtom,
} from "./atom-decoration";
export { revealCaret, tugPaintedCaret } from "./caret-layer";
export {
  clipboardExtension,
  extractImageFiles,
  insertSidecar,
  parseClipboardSidecar,
  serializeClipboard,
  tryInsertLeadingCommandPaste,
  type PastedCommandResolver,
} from "./clipboard-filters";
export {
  acceptCompletionAt,
  cancelCompletion,
  completionPopupIsInteractive,
  getCompletionState,
  navigateCompletion,
  subscribeCompletionState,
  tugCompletionExt,
} from "./completion-extension";
export { dictationHandleFor, dictationSpanExtension } from "./dictation-span";
export {
  clearDropCaret,
  dropOffsetAtCoords,
  imageMimeForPath,
  insertSubstrateAt,
  markEditorDropActive,
  paintDropCaret,
  paintDropCaretAt,
  processAttachmentFiles,
  tugDropCaretExtension,
  tugDropExtension,
} from "./drop-extension";
export { hasBlockComment, hasLineComment, toggleBlockCommentSpec, toggleLineCommentSpec } from "./editor-comments";
export { createEditorFindEngine, findViewObserver, type EditorFindEngine } from "./editor-find-engine";
export { zapGremlinsSpec } from "./editor-gremlins";
export { addLineBreaksSpec, removeLineBreaksSpec, softWrapBreaks } from "./editor-line-breaks";
export { decreaseQuoteLevelSpec, increaseQuoteLevelSpec, stripQuotesSpec } from "./editor-quote-lines";
export { educateQuotesSpec, straightenQuotesSpec } from "./editor-smart-quotes";
export { tugTabKeyBinding } from "./editor-tab-key";
export { accelHeld, FollowAcceleratorObserver } from "./follow-accelerator";
export {
  buildEditStateTransaction,
  captureEditState,
  captureSubstrate,
  tugTextEditorKeymap,
  type TugTextEditorKeymapConfig,
} from "./keymap";
export { landingMessageStructure } from "./landing-message-structure";
export { lineBoxMetric } from "./line-box-metric";
export { mdListHangingIndent } from "./list-hanging-indent";
export { loadMarkdownTextStyling } from "./markdown-text-styling";
export { createCMSelectionAdapter } from "./selection-adapter";
export { padForInsert, padInsert } from "./smart-insert";
export type {
  TugTextEditorFocusStyle,
  TugTextEditorHandle,
  TugTextEditorProps,
  TugTextEditorVariant,
} from "./types";
export { undoMenuStatePlugin } from "./undo-menu-state-plugin";
export { setWaveCaretActive, waveCaretExtension } from "./wave-caret";
