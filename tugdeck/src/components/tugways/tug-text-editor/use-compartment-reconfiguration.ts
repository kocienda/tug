/**
 * Prop changes that reach a live `TugTextEditor` view by reconfiguring its
 * compartments in place, with no view rebuild and no loss of document or
 * selection. Moved out of the component verbatim and called from it in the
 * same place, so its effects run in the order they always have.
 */

import React, {
  useLayoutEffect,
} from "react";
import { EditorState } from "@codemirror/state";
import {
  EditorView,
  highlightActiveLineGutter,
  placeholder as cmPlaceholder,
} from "@codemirror/view";
import { tugLineNumbersGutter } from "./line-numbers-gutter";
import {
  activeLineGutterCompartment,
  lineNumbersCompartment,
  lineWrapCompartment,
  placeholderCompartment,
  readOnlyCompartment,
  tabConfigCompartment,
  tabConfigFor,
  typographyRevCompartment,
} from "./compartments";
import type {
  TugTextEditorProps,
} from "../editor-kit/types";
type Props = TugTextEditorProps;

export interface CompartmentReconfigurationArgs {
  viewRef: React.RefObject<EditorView | null>;
  disabled: NonNullable<Props["disabled"]>;
  fontFamily: Props["fontFamily"];
  fontSize: Props["fontSize"];
  highlightActiveLineGutterProp: NonNullable<Props["highlightActiveLineGutter"]>;
  letterSpacing: Props["letterSpacing"];
  lineHeight: Props["lineHeight"];
  lineNumbersProp: NonNullable<Props["lineNumbers"]>;
  lineWrap: NonNullable<Props["lineWrap"]>;
  placeholder: NonNullable<Props["placeholder"]>;
  softTabs: NonNullable<Props["softTabs"]>;
  tabSize: NonNullable<Props["tabSize"]>;
}

export function useCompartmentReconfiguration({
  viewRef,
  disabled,
  fontFamily,
  fontSize,
  highlightActiveLineGutterProp,
  letterSpacing,
  lineHeight,
  lineNumbersProp,
  lineWrap,
  placeholder,
  softTabs,
  tabSize,
}: CompartmentReconfigurationArgs): void {
  // Reconfigure each Compartment-wrapped extension on prop change.
  // CM6's `compartment.reconfigure(next)` swaps the extension in
  // place — no view rebuild, no document loss, no selection loss.
  // Each effect is independent so a placeholder change doesn't
  // touch the line-wrap state and vice-versa.
  useLayoutEffect(() => {
    const view = viewRef.current;
    if (view === null) return;
    view.dispatch({
      effects: placeholderCompartment.reconfigure(
        placeholder !== "" ? cmPlaceholder(placeholder) : [],
      ),
    });
  // eslint-disable-next-line react-hooks/exhaustive-deps -- the refs are the component's own `useRef`s, passed in, so the rule cannot see they are stable; this array is the component's, unchanged
  }, [placeholder]);
  // `lineWrap` and `lineNumbers` are *structural* prop changes
  // that move the rendered geometry: turning either on or off
  // changes per-line wrap counts (lineWrap) or contentDOM
  // width (lineNumbers, because the gutter takes space from
  // the scroller). Reconfiguring the compartment alone isn't
  // enough — CM6's heightMap caches per-line measurements
  // against the *previous* geometry, so the freshly-built
  // gutter (or the next render after a wrap toggle) reads
  // stale row heights until the next user-input transaction
  // refreshes the cache.
  //
  // Bundling the typography-rev reconfigure into the same
  // dispatch piggybacks the bridge ([typographyRevCompartment])
  // so CM6's `mustMeasureContent` flag flips as part of the
  // same update cycle. The measure pass on the next animation
  // frame refreshes the heightOracle from the now-current
  // computed styles → heightMap rebuilds → the new gutter
  // plugin (or the post-wrap-toggle layout) renders against
  // the fresh metrics. Same RAF, no stale frame.
  useLayoutEffect(() => {
    const view = viewRef.current;
    if (view === null) return;
    view.dispatch({
      effects: [
        lineWrapCompartment.reconfigure(
          lineWrap ? EditorView.lineWrapping : [],
        ),
        typographyRevCompartment.reconfigure(EditorView.theme({})),
      ],
    });
  // eslint-disable-next-line react-hooks/exhaustive-deps -- the refs are the component's own `useRef`s, passed in, so the rule cannot see they are stable; this array is the component's, unchanged
  }, [lineWrap]);
  useLayoutEffect(() => {
    const view = viewRef.current;
    if (view === null) return;
    view.dispatch({
      effects: [
        lineNumbersCompartment.reconfigure(
          lineNumbersProp ? tugLineNumbersGutter : [],
        ),
        typographyRevCompartment.reconfigure(EditorView.theme({})),
      ],
    });
  // eslint-disable-next-line react-hooks/exhaustive-deps -- the refs are the component's own `useRef`s, passed in, so the rule cannot see they are stable; this array is the component's, unchanged
  }, [lineNumbersProp]);
  // Active-line gutter highlight is a pure-appearance toggle
  // (CM6 adds / removes the `cm-activeLineGutter` class on the
  // gutter cell whose line block contains the cursor). It
  // doesn't affect geometry, so no typography-rev piggyback is
  // needed — a plain compartment reconfigure is sufficient.
  useLayoutEffect(() => {
    const view = viewRef.current;
    if (view === null) return;
    view.dispatch({
      effects: activeLineGutterCompartment.reconfigure(
        highlightActiveLineGutterProp ? highlightActiveLineGutter() : [],
      ),
    });
  // eslint-disable-next-line react-hooks/exhaustive-deps -- the refs are the component's own `useRef`s, passed in, so the rule cannot see they are stable; this array is the component's, unchanged
  }, [highlightActiveLineGutterProp]);
  // Tab policy is not geometry: the indent unit only changes what a Tab
  // press inserts, and `tabSize` re-measures an existing literal tab
  // through CM6's own tab widget. A plain compartment swap is enough.
  useLayoutEffect(() => {
    const view = viewRef.current;
    if (view === null) return;
    view.dispatch({
      effects: tabConfigCompartment.reconfigure(tabConfigFor(softTabs, tabSize)),
    });
  // eslint-disable-next-line react-hooks/exhaustive-deps -- the refs are the component's own `useRef`s, passed in, so the rule cannot see they are stable; this array is the component's, unchanged
  }, [softTabs, tabSize]);
  useLayoutEffect(() => {
    const view = viewRef.current;
    if (view === null) return;
    view.dispatch({
      effects: readOnlyCompartment.reconfigure([
        EditorState.readOnly.of(disabled),
        EditorView.editable.of(!disabled),
      ]),
    });
  // eslint-disable-next-line react-hooks/exhaustive-deps -- the refs are the component's own `useRef`s, passed in, so the rule cannot see they are stable; this array is the component's, unchanged
  }, [disabled]);

  // Typography prop changes flow through inline CSS variables on
  // the host wrapper (see `hostStyle` below) — the new values
  // cascade into `.cm-content` and `.cm-gutters` immediately. CM6
  // doesn't observe CSS-variable changes, though: its
  // `heightOracle` caches the measured `font-size` /
  // `line-height` / `char-width` from the last layout pass, and
  // the line-number gutter's per-row heights are part of an
  // internal `RangeSet` that's rebuilt only when an extension
  // reconfigure or a non-empty transaction lands. A
  // CSS-variable-only change leaves both stale — the content
  // re-flows (because plain CSS) but the gutter rows hold their
  // pre-change heights until a transaction fires.
  //
  // Empirically, neither `view.requestMeasure()` nor
  // `view.dispatch({})` (an empty no-op transaction) triggers
  // the gutter's `RangeSet` rebuild — both leave the gutter
  // visibly stale. The reliable hammer is reconfiguring the
  // `lineNumbersCompartment` with its current value: passing
  // the *same* extension instance still forces a compartment
  // swap, which CM6 treats as a structural reconfigure and runs
  // the full update cycle including gutter regeneration. We
  // pair it with `requestMeasure` so any geometry not covered
  // by the reconfigure (e.g. the scroller's height cache) also
  // refreshes on the same frame.
  //
  // The reconfigure is harmless when `lineNumbersProp` is false
  // — it swaps `[]` for `[]` — but it always forces the cycle
  // we need. Heavier than the no-op transaction but the
  // correctness benefit is decisive: gutter rebuilds within one
  // animation frame of the prop change, with no click-to-type
  // required (verified by `at0050`).
  useLayoutEffect(() => {
    const view = viewRef.current;
    if (view === null) return;
    // Bridge typography prop changes (CSS-variable-driven —
    // the browser re-flows automatically) into CM6's
    // `mustMeasureContent` flag — its invalidation primitive,
    // the only thing that tells the next measure pass to
    // re-read computed styles into the `heightOracle`. Without
    // this dispatch, CM6 holds its pre-change cached
    // line-height (and the gutter row heights derived from
    // it) until the next "real" trigger lands — typing,
    // scroll, ResizeObserver. Symptom: the user changes the
    // `lineHeight` prop, the content re-flows immediately,
    // the gutter waits.
    //
    // Mechanism: reconfigure `typographyRevCompartment` to
    // contribute a freshly-built `EditorView.theme({})`. Each
    // call mints a new style-module prefix via
    // `StyleModule.newName()` so the `theme` facet's resolved
    // value differs by reference between transactions. CM6's
    // `view.update` flips the flag in exactly that case:
    //
    //     if (update.startState.facet(theme) != update.state.facet(theme))
    //       this.viewState.mustMeasureContent = true;
    //
    // (`@codemirror/view/dist/index.js`, ~line 7962). The flag
    // flips → next measure pass enters `oracle.refresh(...)`
    // against the now-current computed line-height → the
    // heightMap rebuilds → the gutter plugin picks up the
    // fresh row heights on the post-measure update. End-to-end
    // within one animation frame of the prop change.
    view.dispatch({
      effects: typographyRevCompartment.reconfigure(
        EditorView.theme({}),
      ),
    });
  // eslint-disable-next-line react-hooks/exhaustive-deps -- the refs are the component's own `useRef`s, passed in, so the rule cannot see they are stable; this array is the component's, unchanged
  }, [fontFamily, fontSize, lineHeight, letterSpacing]);
}
