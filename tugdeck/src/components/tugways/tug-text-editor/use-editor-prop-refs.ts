/**
 * The live refs `TugTextEditor` mirrors its props into, so the extensions
 * built once at mount read the current prop through a thunk at fire time
 * rather than the value they were born with ([L07]). Moved out of the
 * component verbatim and called from it in the same place, so its hooks run
 * in the order they always have.
 */

import {
  useLayoutEffect,
  useRef,
} from "react";
import type { Extension } from "@codemirror/state";
import type { AtomBytesStore } from "@/lib/atom-bytes-store";
import type { AtomPathRoots } from "@/lib/atom-file-path";
import {
  type ArgumentHintRefreshSource,
  type ArgumentHintResolver,
} from "../editor-kit/argument-hint-extension";
import type { InlineCommandMatcher } from "@/lib/inline-command-ghost";
import {
  type PastedCommandResolver,
} from "../editor-kit/clipboard-filters";
import type {
  TugTextEditorProps,
} from "../editor-kit/types";
import type {
  CompletionProvider,
  DropHandler,
} from "@/lib/tug-text-types";
type Props = TugTextEditorProps;

export interface EditorPropRefsArgs {
  argumentHintRefresh: Props["argumentHintRefresh"];
  argumentHintResolver: Props["argumentHintResolver"];
  atomPathRoots: Props["atomPathRoots"];
  attachmentBytesStore: Props["attachmentBytesStore"];
  completionDirection: NonNullable<Props["completionDirection"]>;
  completionProviders: Props["completionProviders"];
  disabled: NonNullable<Props["disabled"]>;
  dropHandler: Props["dropHandler"];
  extensionsProp: Props["extensions"];
  highlightActiveLineGutterProp: NonNullable<Props["highlightActiveLineGutter"]>;
  inlineCommandMatcher: Props["inlineCommandMatcher"];
  lineNumbersProp: NonNullable<Props["lineNumbers"]>;
  lineWrap: NonNullable<Props["lineWrap"]>;
  markdownTextStyling: NonNullable<Props["markdownTextStyling"]>;
  onAttachmentError: Props["onAttachmentError"];
  onJotDrop: Props["onJotDrop"];
  onPastedOrigins: Props["onPastedOrigins"];
  onTypeaheadChange: Props["onTypeaheadChange"];
  pastedCommandResolver: Props["pastedCommandResolver"];
  placeholder: NonNullable<Props["placeholder"]>;
  softTabs: NonNullable<Props["softTabs"]>;
  tabMovesFocus: NonNullable<Props["tabMovesFocus"]>;
  tabSize: NonNullable<Props["tabSize"]>;
}

export function useEditorPropRefs({
  argumentHintRefresh,
  argumentHintResolver,
  atomPathRoots,
  attachmentBytesStore,
  completionDirection,
  completionProviders,
  disabled,
  dropHandler,
  extensionsProp,
  highlightActiveLineGutterProp,
  inlineCommandMatcher,
  lineNumbersProp,
  lineWrap,
  markdownTextStyling,
  onAttachmentError,
  onJotDrop,
  onPastedOrigins,
  onTypeaheadChange,
  pastedCommandResolver,
  placeholder,
  softTabs,
  tabMovesFocus,
  tabSize,
}: EditorPropRefsArgs) {
  // Live providers ref. The typeahead extension reads this via a
  // thunk on every transaction, so swapping providers across
  // renders takes effect without rebuilding the editor [L07].
  const completionProvidersRef = useRef<Record<string, CompletionProvider>>(
    completionProviders ?? {},
  );
  useLayoutEffect(() => {
    completionProvidersRef.current = completionProviders ?? {};
  }, [completionProviders]);

  // Live argument-hint resolver ref — read through a thunk by the
  // placeholder plugin, so a resolver swapped across renders (the catalog
  // growing after the handshake) takes effect without rebuilding the
  // editor [L07]. Default no-op when the host supplies none.
  const argumentHintResolverRef = useRef<ArgumentHintResolver>(
    argumentHintResolver ?? (() => null),
  );
  useLayoutEffect(() => {
    argumentHintResolverRef.current = argumentHintResolver ?? (() => null);
  }, [argumentHintResolver]);

  // Same [L07] live-ref pattern for the hint-refresh source, so the plugin
  // re-subscribes to a fresh metadata store (e.g. after `/compact` + resume)
  // without rebuilding the editor. Default null ⇒ the plugin never subscribes.
  const argumentHintRefreshRef = useRef<ArgumentHintRefreshSource | null>(
    argumentHintRefresh ?? null,
  );
  useLayoutEffect(() => {
    argumentHintRefreshRef.current = argumentHintRefresh ?? null;
  }, [argumentHintRefresh]);

  // [L07] live ref: the host handler can arrive or change after mount, and
  // the extension below is built once.
  const onPastedOriginsRef = useRef(onPastedOrigins);
  onPastedOriginsRef.current = onPastedOrigins;

  // Same [L07] live-ref pattern for the pasted-command resolver, so paste
  // recognition reads the current catalog without rebuilding the editor.
  const pastedCommandResolverRef = useRef<PastedCommandResolver | null>(
    pastedCommandResolver ?? null,
  );
  useLayoutEffect(() => {
    pastedCommandResolverRef.current = pastedCommandResolver ?? null;
  }, [pastedCommandResolver]);

  // Same [L07] live-ref pattern for the inline-ghost matcher, so a catalog
  // that grows after the handshake takes effect without rebuilding the editor.
  const inlineCommandMatcherRef = useRef<InlineCommandMatcher>(
    inlineCommandMatcher ?? (() => null),
  );
  useLayoutEffect(() => {
    inlineCommandMatcherRef.current = inlineCommandMatcher ?? (() => null);
  }, [inlineCommandMatcher]);

  // Live observer ref for the optional `onTypeaheadChange` callback
  // — same [L07] pattern: the field-listener captured below reads
  // the current callback so a re-render with a new callback
  // identity doesn't require re-subscribing.
  const onTypeaheadChangeRef = useRef(onTypeaheadChange);
  useLayoutEffect(() => {
    onTypeaheadChangeRef.current = onTypeaheadChange;
  }, [onTypeaheadChange]);

  // Live preferred-direction ref read by the popup positioner.
  const completionDirectionRef = useRef(completionDirection);
  useLayoutEffect(() => {
    completionDirectionRef.current = completionDirection;
  }, [completionDirection]);

  // Live drop-handler ref. The drop extension reads this thunk on
  // every drop so the latest host-supplied handler runs without
  // rebuilding the editor [L07].
  const dropHandlerRef = useRef<DropHandler | null>(dropHandler ?? null);
  useLayoutEffect(() => {
    dropHandlerRef.current = dropHandler ?? null;
  }, [dropHandler]);

  // Live attachment-store ref + error-callback ref. Drop and paste
  // extensions read these thunks at fire time so a late-arriving
  // store (or a host that swaps stores between cards) is picked up
  // without rebuilding the editor [L07]. The default `null` /
  // no-op keeps stand-alone harnesses, gallery cards, and other
  // non-bytes-store consumers running unchanged.
  const attachmentBytesStoreRef = useRef<AtomBytesStore | null>(
    attachmentBytesStore ?? null,
  );
  useLayoutEffect(() => {
    attachmentBytesStoreRef.current = attachmentBytesStore ?? null;
  }, [attachmentBytesStore]);

  // Live path-roots ref, on the same terms and for the same reason: the
  // card's project binding and the session's cwd both land after mount,
  // and an atom mounted before them still has to be stamped with an
  // openable target when they arrive ([L07]).
  const atomPathRootsRef = useRef<(() => AtomPathRoots | null) | undefined>(
    atomPathRoots,
  );
  useLayoutEffect(() => {
    atomPathRootsRef.current = atomPathRoots;
  }, [atomPathRoots]);

  const onAttachmentErrorRef = useRef<(message: string) => void>(
    onAttachmentError ?? (() => undefined),
  );
  useLayoutEffect(() => {
    onAttachmentErrorRef.current = onAttachmentError ?? (() => undefined);
  }, [onAttachmentError]);

  const onJotDropRef = useRef<(() => void) | undefined>(onJotDrop);
  useLayoutEffect(() => {
    onJotDropRef.current = onJotDrop;
  }, [onJotDrop]);

  // Snapshot of host-supplied extensions captured at mount only;
  // reactivity inside the host extension itself must come through
  // refs read at fire time per [L07]. Stored in a ref so the StrictMode
  // re-mount path reads the same value even though the closure
  // would otherwise be stale.
  const extensionsRef = useRef<readonly Extension[]>(
    extensionsProp === undefined
      ? []
      : Array.isArray(extensionsProp)
        ? (extensionsProp as readonly Extension[])
        : [extensionsProp as Extension],
  );

  // Snapshot refs for Compartment-wrapped extensions. The mount
  // effect (empty-deps) reads these refs to seed initial values into
  // `buildExtensions`. Subsequent prop changes flow through the
  // matching reconfigure effects below — the refs aren't read again
  // after mount, but they're convenient for the mount path because
  // React 19 StrictMode runs mount → cleanup → mount in dev and the
  // re-mount needs the latest values, not the values from the
  // closure that was captured at first mount [L07].
  const placeholderRef = useRef(placeholder);
  const lineWrapRef = useRef(lineWrap);
  const lineNumbersRef = useRef(lineNumbersProp);
  const softTabsRef = useRef(softTabs);
  const tabSizeRef = useRef(tabSize);
  const highlightActiveLineGutterRef = useRef(highlightActiveLineGutterProp);
  // Read at async-load fire time so a grammar load that resolves after the
  // prop has flipped back off doesn't strand styling on (the flip-during-
  // load race — e.g. the prompt entry switching to the `$` route while the
  // markdown chunk is still downloading) [L07].
  const markdownTextStylingRef = useRef(markdownTextStyling);
  const disabledRef = useRef(disabled);
  // Mount-time only (no compartment) — the value never changes at runtime.
  const tabMovesFocusRef = useRef(tabMovesFocus);
  useLayoutEffect(() => {
    placeholderRef.current = placeholder;
  }, [placeholder]);
  useLayoutEffect(() => {
    lineWrapRef.current = lineWrap;
  }, [lineWrap]);
  useLayoutEffect(() => {
    lineNumbersRef.current = lineNumbersProp;
  }, [lineNumbersProp]);
  useLayoutEffect(() => {
    softTabsRef.current = softTabs;
  }, [softTabs]);
  useLayoutEffect(() => {
    tabSizeRef.current = tabSize;
  }, [tabSize]);
  useLayoutEffect(() => {
    highlightActiveLineGutterRef.current = highlightActiveLineGutterProp;
  }, [highlightActiveLineGutterProp]);
  useLayoutEffect(() => {
    markdownTextStylingRef.current = markdownTextStyling;
  }, [markdownTextStyling]);
  useLayoutEffect(() => {
    disabledRef.current = disabled;
  }, [disabled]);
  return {
    argumentHintRefreshRef,
    argumentHintResolverRef,
    atomPathRootsRef,
    attachmentBytesStoreRef,
    completionDirectionRef,
    completionProvidersRef,
    disabledRef,
    dropHandlerRef,
    extensionsRef,
    highlightActiveLineGutterRef,
    inlineCommandMatcherRef,
    lineNumbersRef,
    lineWrapRef,
    markdownTextStylingRef,
    onAttachmentErrorRef,
    onJotDropRef,
    onPastedOriginsRef,
    onTypeaheadChangeRef,
    pastedCommandResolverRef,
    placeholderRef,
    softTabsRef,
    tabMovesFocusRef,
    tabSizeRef,
  };
}

export type EditorPropRefs = ReturnType<typeof useEditorPropRefs>;
