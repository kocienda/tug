/**
 * modal-input-dialog.tsx — an app-modal, typing-first input dialog.
 *
 * A search field over a scrolling result list, driven by any
 * {@link CompletionProvider} — the same `(query) => items` contract the `@`-file
 * completion in the composer uses, so a live `FileTreeStore` provider drops
 * straight in. It renders no data source of its own; the caller supplies the
 * provider and handles commit. An optional {@link ModalInputDialogProps.header}
 * sits above the input, inside the jail (Open Quickly's scope-directory chooser).
 *
 * ## Modality
 *
 * The dialog is app-modal in the TugAlert sense: drawn on `TugModalPanel`'s
 * plain chrome, a Radix `Dialog` the panel portals into the canvas overlay root,
 * a blocking overlay, and Radix's own focus jail. The panel carries the trap,
 * ⌘., the `cancelDialog` responder and the KBF restore; this component keeps the
 * field, the list and its own fade. Nothing beneath it can be reached with the pointer, so dismissal is a
 * short closed list — the engine's Escape ladder, ⌘., an outside interaction
 * when the consumer opts in ({@link ModalInputDialogProps.dismissOnOutsideClick}),
 * and the caller's own commit. There is no blur-dismissal and no dismiss guard:
 * focus cannot wander out of a jail, so there is nothing to approximate.
 *
 * Every close path fades out before the consumer's callback unmounts the
 * dialog (TugAnimator, [L13]) and the mount fades in — so the surface never
 * pops. The fade is opacity-only: a transform keyframe would make the panel a
 * containing block for the chooser dropdown portalled into it (see the CSS
 * header comment), exactly while it might be open.
 *
 * ## Typing-first
 *
 * The panel's trap passes `kbf: false` — the typing-first carve-out in
 * `tuglaws/focus-language.md`. The caret belongs in the query field from the
 * first keystroke, and ↑/↓ drive the result list from there through this
 * component's own `onKeyDown`; auto-engaging KBF would hand the arrows to the
 * engine's ring instead. ⌥⇥ inside the dialog still engages the mode manually,
 * and it acts on THIS mode because the toggle applies to the trapped mode that
 * owns the keyboard — the dialog's stops are the input (order 0) and whatever
 * the header authors above it.
 *
 * The field is a {@link TugInput}, not a bare `<input>`, so it registers as a
 * chain responder and carries the substrate CUT / COPY / PASTE / SELECT_ALL /
 * UNDO / REDO handlers. That registration is load-bearing: ⌘V is a
 * capture-phase global binding dispatched to the first responder, and a bare
 * `<input>` carries no `data-responder-id`, so the paste would be swallowed by
 * whatever surface sits behind the dialog.
 *
 * ## Portalling a header control's own dropdown
 *
 * A modal Radix `Content` sets `pointer-events: none` on the body and restores
 * it only on registered dismissable layers, so a header control whose menu
 * portals to the canvas overlay root would be pointer-dead. Header content that
 * portals reads {@link useModalInputDialogPanel} and portals into the panel
 * instead, where it is inside the jail and no layer negotiation is needed.
 *
 * Laws: [L06] appearance via CSS + DOM, no React state for looks; [L19]
 * authoring guide (`data-slot`, tokens); mounted into the canvas overlay by the
 * panel, not a pane (`pane-model.md`'s App-modal row).
 *
 * @module components/chrome/modal-input-dialog
 */

import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
} from "react";
import { Search } from "lucide-react";

import "./modal-input-dialog.css";

import { TugInput } from "@/components/tugways/tug-input";
import { TugPath } from "@/components/tugways/tug-path";
import { group } from "@/components/tugways/tug-animator";
import { runOverlayExit } from "@/components/tugways/overlay-motion";
import { ATTACHED_LIST_ATTRIBUTE } from "@/components/tugways/focus-manager";
import { TugModalPanel, TugModalPanelTitle } from "@/components/tugways/tug-modal-panel";
import { useSeedKeyView } from "@/components/tugways/use-focusable";
import type { CompletionItem, CompletionProvider } from "@/lib/tug-text-types";

/**
 * The focus group the dialog's own stops are authored into. Exported because
 * the `header` is caller-supplied: a header control has to name the same group
 * (at an order above {@link MODAL_INPUT_DIALOG_FIELD_ORDER}) to join this
 * dialog's Tab walk.
 */
export const MODAL_INPUT_DIALOG_FOCUS_GROUP = "tug-modal-input-dialog";

/** The query field's order in {@link MODAL_INPUT_DIALOG_FOCUS_GROUP}. */
export const MODAL_INPUT_DIALOG_FIELD_ORDER = 0;

/**
 * The dialog's panel element, for header content that portals. Null until the
 * panel mounts; a `useState` behind the context, not a ref, so a header that
 * needs the element re-renders when it lands.
 */
const ModalInputDialogPanelContext = createContext<HTMLDivElement | null>(null);

/**
 * The enclosing {@link ModalInputDialog}'s panel element, or null outside
 * one. Header content whose own menu portals passes this as its portal
 * container: a modal Radix `Content` makes every node outside itself
 * pointer-dead, so a dropdown portalled to the canvas overlay root would be
 * unclickable. Inside the panel it is not outside anything.
 */
export function useModalInputDialogPanel(): HTMLDivElement | null {
  return useContext(ModalInputDialogPanelContext);
}

export interface ModalInputDialogProps {
  /**
   * Accessible name for the dialog, and the empty field's placeholder — the
   * one string that names what the surface is for.
   */
  placeholder?: string;
  /**
   * Completion source: `(query) => items`, optionally with a `subscribe` for
   * async result streams (a `FileTreeStore` provider has both).
   */
  provider: CompletionProvider;
  /** Open the chosen item (Return on the highlight, or a row click). */
  onCommit: (item: CompletionItem) => void;
  /** Dismiss without committing (Escape ladder, ⌘., outside interaction). */
  onDismiss: () => void;
  /**
   * Rendered above the query field, inside the trap. Author its controls into
   * {@link MODAL_INPUT_DIALOG_FOCUS_GROUP} at orders above
   * {@link MODAL_INPUT_DIALOG_FIELD_ORDER} to put them in the dialog's Tab
   * walk — a control with no `focusGroup` is a native-only stop the walk never
   * reaches, and reads as "Tab skips it" (`focus-language.md`, Authoring
   * contract).
   */
  header?: React.ReactNode;
  /**
   * Shown in place of the result list when the provider returns nothing — "no
   * files here", as opposed to the blank panel that reads as "still thinking".
   * Returning `null` renders nothing, which is what a caller that cannot yet
   * tell the two apart should do.
   *
   * A callback rather than a string because the answer depends on state the
   * dialog does not own (has the search backend answered yet?) and is read at
   * render time — the same render the provider's notification triggers, so the
   * two can never disagree about whether results are in.
   */
  emptyLabel?: () => string | null;
  /**
   * Launcher posture: an interaction outside the panel dismisses. Default
   * `false` — the alert posture, where the user must answer. The overlay blocks
   * the interaction either way, so nothing beneath it activates.
   */
  dismissOnOutsideClick?: boolean;
  /**
   * The rows are file paths: truncate each in the middle, keeping the
   * filename whole and eliding the directory chain, rather than at the end,
   * which would cut away the one part the reader is looking for. Default
   * `false` — plain labels end-truncate.
   */
  labelsArePaths?: boolean;
}

/**
 * Split `label` into matched / unmatched runs from a provider's `[start, end)`
 * match ranges, so matched characters can be emphasized the way the composer's
 * completion popup does. `from`/`to` render only that slice of the label, with
 * the ranges clipped to it, for a label drawn as more than one run.
 */
export function renderLabel(
  label: string,
  matches: [number, number][] | undefined,
  from = 0,
  to = label.length,
): React.ReactNode {
  if (!matches || matches.length === 0) return label.slice(from, to);
  const ordered = [...matches].sort((a, b) => a[0] - b[0]);
  const parts: React.ReactNode[] = [];
  let cursor = from;
  ordered.forEach(([start, rawEnd], i) => {
    const end = Math.min(rawEnd, to);
    const s = Math.max(cursor, start);
    if (s >= to) return;
    if (s > cursor) parts.push(label.slice(cursor, s));
    if (end > s) {
      parts.push(
        <strong key={i} className="tug-modal-input-dialog-match">
          {label.slice(s, end)}
        </strong>,
      );
    }
    cursor = Math.max(cursor, end);
  });
  if (cursor < to) parts.push(label.slice(cursor, to));
  return parts;
}

/** The empty-result panel, or nothing when the caller has no answer to give. */
function renderEmpty(
  emptyLabel: (() => string | null) | undefined,
): React.ReactElement | null {
  const text = emptyLabel?.() ?? null;
  if (text === null) return null;
  return (
    <div
      className="tug-modal-input-dialog-empty"
      data-slot="tug-modal-input-dialog-empty"
    >
      {text}
    </div>
  );
}

/**
 * Enter / exit fade, run by TugAnimator ([L13]) — never a CSS transition
 * gated on unmount, which would need presence state in every consumer.
 * Opacity ONLY: a transform keyframe would make the panel a containing block
 * for `position: fixed` descendants for the animation's duration, and the
 * chooser's portalled dropdown is exactly such a descendant — an exit can
 * begin while it is open.
 */
const MODAL_INPUT_FADE_DURATION = "--tug-motion-duration-fast";

export function ModalInputDialog({
  placeholder = "Search",
  provider,
  onCommit,
  onDismiss,
  header,
  emptyLabel,
  dismissOnOutsideClick = false,
  labelsArePaths = false,
}: ModalInputDialogProps): React.ReactElement {
  const [panel, setPanel] = useState<HTMLDivElement | null>(null);
  const panelRef = useRef<HTMLDivElement | null>(null);
  const overlayRef = useRef<HTMLDivElement | null>(null);
  // ---- Enter / exit fade ----
  //
  // Every close path funnels through `closeWith`: it fades the panel and
  // overlay out, THEN invokes the caller's callback — which is what unmounts
  // the dialog, so the DOM is still there for the fade and no consumer has to
  // hold presence state. The guard makes a second close gesture during the
  // fade a no-op rather than a double-fire.
  //
  // The fade is the overlays' shared exit (`overlay-motion.ts`): it
  // marks the panel `data-closing`, and the dismissal is RACED against the
  // fade by a deadline rather than sequenced after it, because awaiting
  // `finished` alone is what let a stalled animation latch the panel shut.
  // Motion decorates the close; it does not gate it. This surface keeps its
  // own `fast` fade, the one exception to the overlays' single duration.
  const closingRef = useRef(false);
  const closeWith = useCallback((finish: () => void) => {
    if (closingRef.current) return;
    closingRef.current = true;
    const panelEl = panelRef.current;
    // No panel, no fade: `runOverlayExit` finishes at once when it has nothing
    // to animate. The overlay fades only alongside a panel, as it always has.
    runOverlayExit({
      // The surface has answered; nothing inside it may take another press
      // mid-fade ([L06] — a DOM attribute, styled in the CSS).
      closing: [panelEl],
      duration: MODAL_INPUT_FADE_DURATION,
      tracks: [
        { el: panelEl, frames: [{ opacity: 1 }, { opacity: 0 }], key: "modal-input-panel" },
        {
          el: panelEl === null ? null : overlayRef.current,
          frames: [{ opacity: 1 }, { opacity: 0 }],
          key: "modal-input-overlay",
        },
      ],
      finish,
    });
  }, []);
  const requestDismiss = useCallback(
    () => closeWith(onDismiss),
    [closeWith, onDismiss],
  );

  // The panel's content element. The panel registers it as the chain
  // responder for `cancelDialog` itself (⌘. arrives as a capture-phase global
  // binding dispatched to the first responder, and the walk from the field
  // reaches the panel), so this keeps only the element.
  const setPanelRef = useCallback((el: HTMLDivElement | null) => {
    setPanel(el);
    panelRef.current = el;
  }, []);
  const [query, setQuery] = useState("");
  const [items, setItems] = useState<CompletionItem[]>([]);
  const [selected, setSelected] = useState(0);

  // Pull results for the current query. Kept in a ref so the async
  // subscription re-pulls the live query without re-subscribing.
  const queryRef = useRef(query);
  queryRef.current = query;
  const pull = useCallback(() => {
    const next = provider(queryRef.current);
    setItems(next);
    setSelected((prev) => (prev < next.length ? prev : 0));
  }, [provider]);

  // Re-query on keystroke.
  useEffect(() => {
    pull();
  }, [query, pull]);

  // Async provider results (FileTreeStore streams over the WebSocket): re-pull
  // when the store notifies. [L22]-style direct observation.
  useEffect(() => {
    if (provider.subscribe === undefined) return;
    return provider.subscribe(() => pull());
  }, [provider, pull]);

  // Seed the engine key view onto the field so typing lands there immediately
  // and Tab moves the key view from there ([P12] surface default-seed). The
  // field is a text surface, so the engine grants it real DOM focus. That is
  // the engine's write — the dialog never calls `.focus()` itself
  // (`focus-language.md`, "Raw `.focus()` is legal only inside a granted
  // window").
  useSeedKeyView(
    `${MODAL_INPUT_DIALOG_FOCUS_GROUP}:${MODAL_INPUT_DIALOG_FIELD_ORDER}`,
  );

  // Fade in on mount — panel and overlay together, before first paint
  // ([L03] layout effect), so the surface never flashes at full opacity for
  // a frame and then restarts from transparent.
  useLayoutEffect(() => {
    if (panel === null) return;
    const g = group({ duration: MODAL_INPUT_FADE_DURATION });
    g.animate(panel, [{ opacity: 0 }, { opacity: 1 }], {
      key: "modal-input-panel",
      easing: "ease-out",
    });
    if (overlayRef.current !== null) {
      g.animate(overlayRef.current, [{ opacity: 0 }, { opacity: 1 }], {
        key: "modal-input-overlay",
        easing: "ease-out",
      });
    }
  }, [panel]);

  // The list's highlight belongs to the query field, so it only reads as live
  // while the field holds the caret. ↑/↓ and every keystroke that re-queries
  // arrive at the field's own `onKeyDown` ([P08], the attached-list contract) —
  // once the walk parks on a header control or ⌥⇥ parks the field itself, there
  // is no key that moves the highlight, and a full-strength selection fill
  // claiming otherwise is a resting lie. The panel carries the answer as an
  // attribute and the CSS dims the row; appearance through DOM, never React
  // state ([L06]).
  //
  // `focusin` / `focusout` rather than the input's own handlers because the
  // caret can also leave without the field ever being told — the engine parks
  // `activeElement` on the dialog's key sink, which is a focus move inside the
  // panel and reaches this listener on the way up.
  useLayoutEffect(() => {
    if (panel === null) return;
    const sync = (): void => {
      const field = panel.querySelector<HTMLInputElement>(
        "input.tug-modal-input-dialog-input",
      );
      if (field !== null && document.activeElement === field) {
        panel.setAttribute("data-query-caret", "");
      } else {
        panel.removeAttribute("data-query-caret");
      }
    };
    sync();
    panel.addEventListener("focusin", sync);
    panel.addEventListener("focusout", sync);
    return () => {
      panel.removeEventListener("focusin", sync);
      panel.removeEventListener("focusout", sync);
    };
  }, [panel]);

  // Keep the highlighted row in view as the selection moves.
  useLayoutEffect(() => {
    if (panel === null) return;
    const row = panel.querySelector<HTMLElement>(`[data-index="${selected}"]`);
    row?.scrollIntoView({ block: "nearest" });
  }, [selected, panel]);

  // The commit rides the same fade as a dismissal: the caller's `onCommit`
  // is what closes the dialog, so it runs at the fade's end — a beat of
  // `--tug-motion-duration-fast`, not a pause the user can feel.
  const commit = useCallback(
    (item: CompletionItem | undefined) => {
      if (item !== undefined) closeWith(() => onCommit(item));
    },
    [closeWith, onCommit],
  );

  const onKeyDown = useCallback(
    (e: React.KeyboardEvent<HTMLInputElement>) => {
      switch (e.key) {
        case "ArrowDown":
          e.preventDefault();
          setSelected((i) => (items.length === 0 ? 0 : (i + 1) % items.length));
          break;
        case "ArrowUp":
          e.preventDefault();
          setSelected((i) =>
            items.length === 0 ? 0 : (i - 1 + items.length) % items.length,
          );
          break;
        case "Enter":
          e.preventDefault();
          commit(items[selected]);
          break;
        case "Escape":
          e.preventDefault();
          requestDismiss();
          break;
        default:
          break;
      }
    },
    [items, selected, commit, requestDismiss],
  );

  return (
    <TugModalPanel
      open
      // The consumer mounts the dialog only while open; its own fade
      // (`closeWith`) runs before the unmount, so the panel adds none.
      exit="none"
      variant="plain"
      role="dialog"
      // The engine's Escape ladder, ⌘. and `cancelDialog` all run the same
      // fade-then-dismiss. `kbf: false` is the typing-first carve-out: the
      // caret belongs in the field from the first keystroke.
      cancel={{ via: "trap", onCancel: requestDismiss, kbf: false, keepKbfManual: true }}
      // Outside dismissal is a pointer act and only a pointer act; focus
      // leaving the panel never dismisses (the engine parks on a key sink).
      outsidePressDismisses={dismissOnOutsideClick}
      // The engine seeds the field as the key view.
      initialFocus={null}
      overlayClassName="tug-modal-input-dialog-overlay"
      overlaySlot="tug-modal-input-dialog-overlay"
      overlayRef={overlayRef}
      className="tug-modal-input-dialog"
      data-slot="tug-modal-input-dialog"
      contentRef={setPanelRef}
    >
      {/* `Dialog.Content` logs a `DialogTitleWarning` for any content
          without a `Title`, and an `aria-label` does not silence it —
          this visually-hidden title is the accessible name. */}
      <TugModalPanelTitle className="tug-modal-input-dialog-title">
        {placeholder}
      </TugModalPanelTitle>
      <ModalInputDialogPanelContext.Provider value={panel}>
        {header !== undefined ? (
          <div
            className="tug-modal-input-dialog-header"
            data-slot="tug-modal-input-dialog-header"
          >
            {header}
          </div>
        ) : null}
      </ModalInputDialogPanelContext.Provider>
      {/*
        The attached-list contract: the result list below is this field's
        list, so ↑/↓ drive its cursor and never leave the field — empty
        query or not. The marker rides this wrapper because the caret
        lives in the `TugInput` inside it. With the ladder yielding,
        `onKeyDown` above runs on the first keystroke.
      */}
      <div
        className="tug-modal-input-dialog-field"
        data-slot="tug-modal-input-dialog-field"
        {...{ [ATTACHED_LIST_ATTRIBUTE]: "" }}
      >
        <Search
          className="tug-modal-input-dialog-field-icon"
          aria-hidden
        />
        <TugInput
          className="tug-modal-input-dialog-input"
          emphasis="ghost"
          type="text"
          spellCheck={false}
          autoComplete="off"
          placeholder={placeholder}
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          onKeyDown={onKeyDown}
          focusGroup={MODAL_INPUT_DIALOG_FOCUS_GROUP}
          focusOrder={MODAL_INPUT_DIALOG_FIELD_ORDER}
        />
      </div>
      {items.length > 0 ? (
        <ul
          className="tug-modal-input-dialog-list"
          data-slot="tug-modal-input-dialog-list"
          role="listbox"
        >
          {items.map((item, i) => (
            <li
              key={item.label + i}
              data-index={i}
              data-selected={i === selected ? "true" : undefined}
              className="tug-modal-input-dialog-row"
              data-slot="tug-modal-input-dialog-row"
              role="option"
              aria-selected={i === selected}
              onMouseMove={() => setSelected(i)}
              // Keep the caret in the field so the click commits against
              // a field that never lost it.
              onMouseDown={(e) => e.preventDefault()}
              onClick={() => commit(item)}
            >
              {labelsArePaths ? (
                <TugPath
                  path={item.label}
                  renderRun={(text, start) =>
                    renderLabel(
                      item.label,
                      item.matches,
                      start,
                      start + text.length,
                    )
                  }
                />
              ) : (
                renderLabel(item.label, item.matches)
              )}
            </li>
          ))}
        </ul>
      ) : (
        renderEmpty(emptyLabel)
      )}
    </TugModalPanel>
  );
}
