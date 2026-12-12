/**
 * WorkspaceNameDialog — the app-modal that asks for a workspace's name
 * before New Workspace or Duplicate Workspace makes anything.
 *
 * One component with two callers. The shell asks the question
 * (`lib/workspace-name-request.ts`): its snapshot names the verb and the
 * proposed name, `Workspace N` for New and `Duplicate of <source name>` for
 * Duplicate. The modal is a scrim over the whole window and a small panel on
 * the TugAlert chrome holding one text field, with the proposed name filled
 * in and selected, a Cancel button and a commit button. Return commits and
 * Escape (and ⌘.) cancels. A name that is empty after trimming does not
 * commit: the commit button is disabled and Return does nothing. The answer
 * goes back through the page's gate deck ({@link useGateDeck}). That is
 * `workspace-name-request.ts` directly in the shell, and the bus in the
 * overlay, which is where the modal is drawn wherever the host keeps one, so
 * the scrim covers the card pages too.
 *
 * ## Modality and focus
 *
 * Drawn on `TugModalPanel`, which portals it into the canvas overlay root
 * with the `alertdialog` role, so the overlay claims the whole window and the
 * host makes its view the key one (`overlay/overlay-claim.ts`). The panel's
 * trap is typing-first (`kbf: false`): the engine seeds the field as the key view —
 * from the per-question panel, since a seed is once per mount — and
 * grants it real DOM focus, and the field selects its whole text the first
 * time it takes focus, so typing replaces the proposed name. Escape is the
 * engine's Escape ladder's, through the trap's `onEscapeDismiss`.
 *
 * ## Open and close
 *
 * `open` is the question being open and not yet answered from this page.
 * Answering closes the panel here at once, before the shell's closed
 * snapshot comes back across the bus, and Radix keeps the content mounted
 * through the CSS close animation the alert chrome already carries. Each
 * question remounts the panel's state by its number, so a second question
 * never inherits the first one's typing.
 *
 * A cancel closes the panel here at once. A commit does not: the asker may
 * have work to do under the scrim before the question closes (New
 * Workspace's cut), so the panel stays until the shell's snapshot says
 * `waiting` or closed. While it waits the panel shows the deck's progress
 * wave where its buttons were, in the same box, so the panel keeps its size,
 * and nothing the user does answers it again.
 *
 * ## The zoom in
 *
 * A question raised from a place on screen — the Workspaces card's `+`, a
 * header row's `···` menu — carries that place's rect as `from`, in window
 * points, and the panel zooms in from it on classic zoom rectangles
 * (`chrome/zoom-rects.ts`), held hidden for the run's length by the panel's
 * `data-zoom` marks (`TugModalPanel`'s `zoom`, which marks, measures and
 * plants; this dialog says where from and runs the rectangles). The update
 * wizard's pattern, with one difference: the run is planted two frames after
 * the mount, not in it. The panel's first frame lays out and paints the scrim and the panel
 * and is long, and a run planted before it would paint its first rectangles
 * only after, already partway to the panel. So the panel is marked `hold`
 * (hidden, measured at its real size) at the mount and `run` when the
 * rectangles plant, which starts its delayed fade. Reduced motion or a zero
 * timing scale marks nothing, so the panel is up on its first frame as
 * before, and a question with no `from` (the Window menu, a chord) gets no
 * run and no mark.
 *
 * ## The zoom out
 *
 * A committed question closes with `to` when the asker learned where its
 * workspace's row landed, and the panel zooms out to that row as the scrim
 * fades. The panel is measured as the closed snapshot arrives, in the store's
 * own notification, which runs before React re-renders and Radix takes the
 * content down, so the box read is the panel still standing. A close with no
 * `to` leaves by the overlays' shared exit (`overlay-motion.ts`): the
 * panel and scrim fade out over 200ms while Radix stays open, and Radix
 * closes when the exit settles or at its deadline. A close a zoom carries
 * shortens that fade to the run's first two-fifths, so the panel and the
 * scrim are going as the rectangles leave the panel.
 *
 * A cancel — the Cancel button, Escape, ⌘. — zooms back the way it came,
 * from the panel to the question's `from`, as a window closes back into its
 * icon. The page closes the panel itself on a cancel, before the shell's
 * closed snapshot returns, so the run is taken in the cancel with the panel
 * still standing. A question with no `from` cancels with the fade alone.
 *
 * ## The surface rides the run
 *
 * The panel and the scrim move with the rectangles, so the order reads as
 * one gesture (`zoom-rects.ts` has the figures): in, they come up together
 * over the run's last two-fifths, under its last frames; out, they fade
 * together over its first two-fifths, as its first frames leave the panel.
 * In, the scrim wears the panel's marks, `hold` and then `run`; out, the
 * shared exit fades both.
 *
 * Laws: [L02] the question enters React through `useSyncExternalStore`;
 * [L06] the panel's look is the alert's CSS, keyed on Radix's `data-state`,
 * and the zoom's hold is CSS keyed on a `data-zoom` the ref callback sets on
 * the DOM, never React state; [L19] `data-slot` names the parts; mounted
 * into the canvas overlay by the panel (`pane-model.md`'s App-modal row).
 *
 * @module components/chrome/workspace-name-dialog
 */

import React, { useCallback, useLayoutEffect, useRef, useState } from "react";

import { runZoomRects, ZOOM_SURFACE_FADE_MS } from "@/components/chrome/zoom-rects";
import { getTugTiming, isTugMotionEnabled } from "@/lib/scale-timing";
import { useGateDeck } from "@/lib/gate-deck";
import { useSyncExternalStore } from "@/lib/gesture-scope";
import {
  getWorkspaceNameRequest,
  subscribeWorkspaceNameRequest,
  type WorkspaceNameRequest,
} from "@/lib/workspace-name-request";
import { suppressButtonFocusShift } from "@/components/tugways/tug-alert";
import { TugInput } from "@/components/tugways/tug-input";
import {
  TugModalPanel,
  TugModalPanelFooter,
  type TugModalPanelHandle,
  type TugModalPanelZoom,
} from "@/components/tugways/tug-modal-panel";
import { TugProgressIndicator } from "@/components/tugways/tug-progress-indicator";
import { TugPushButton } from "@/components/tugways/tug-push-button";
import { useSeedKeyView } from "@/components/tugways/use-focusable";
import "./workspace-name-dialog.css";

/** The focus group the dialog's stops are authored into. */
const FOCUS_GROUP = "tug-workspace-name-dialog";
const FIELD_ORDER = 0;
const CANCEL_ORDER = 1;
const COMMIT_ORDER = 2;

const TITLES: Record<WorkspaceNameRequest["verb"], string> = {
  new: "New Workspace",
  duplicate: "Duplicate Workspace",
};
const COMMIT_LABELS: Record<WorkspaceNameRequest["verb"], string> = {
  new: "Create",
  duplicate: "Duplicate",
};

export function WorkspaceNameDialog(): React.ReactElement {
  const request = useSyncExternalStore(subscribeWorkspaceNameRequest, getWorkspaceNameRequest);
  const deck = useGateDeck();
  // The question this page has answered: closed here before the shell's
  // closed snapshot returns. Structure, not appearance — it decides whether
  // the dialog is open at all.
  const [answered, setAnswered] = useState(0);
  const open = request.open && request.seq !== answered;
  // The panel's last question, held through the close animation so the
  // panel does not repaint as a different verb on its way out.
  const shownRef = useRef<WorkspaceNameRequest>(request);
  if (request.open) shownRef.current = request;
  const shown = shownRef.current;
  // The panel as it stands: what the zoom out measures.
  const contentRef = useRef<HTMLDivElement | null>(null);
  // The panel's exit: a zoom that carries the panel away shortens its fade.
  const panelRef = useRef<TugModalPanelHandle | null>(null);

  const answer = useCallback(
    (name: string | null) => {
      if (!open || request.waiting) return;
      if (name !== null && name.trim() === "") return;
      // A cancel closes here at once, and zooms back to where the question
      // came from, measured now while the panel stands; a commit waits for
      // the shell, and zooms out to its row when the shell says where.
      if (name === null) {
        const from = shownRef.current.from;
        const node = contentRef.current;
        if (from !== null && node !== null) {
          const box = node.getBoundingClientRect();
          if (runZoomRects({ top: box.top, left: box.left, width: box.width, height: box.height }, from, "sheet")) {
            panelRef.current?.shortenNextExit(ZOOM_SURFACE_FADE_MS);
          }
        }
        setAnswered(request.seq);
      }
      deck.answerWorkspaceName(request.seq, name);
    },
    [open, request.waiting, request.seq, deck],
  );
  const cancel = useCallback(() => answer(null), [answer]);

  // The zoom in, from the place that raised the question to this panel. The
  // panel plants it once per open; a question already zoomed for is not
  // zoomed for again, and the run is abandoned if another question has taken
  // the panel by the time its first frame has passed.
  const zoomedSeqRef = useRef(0);
  const zoom = useRef<TugModalPanelZoom>({
    from: () => {
      const question = shownRef.current;
      if (question.seq === zoomedSeqRef.current) return null;
      zoomedSeqRef.current = question.seq;
      return question.from;
    },
    // A run that would plant nothing — reduced motion, a zero timing scale —
    // marks nothing, so the panel is up on its first frame.
    canPlant: () => isTugMotionEnabled() && getTugTiming() !== 0,
    run: (from, to) => runZoomRects(from, to, "sheet"),
    plant: "after-first-frame",
    scrim: true,
    current: () => shownRef.current.seq === zoomedSeqRef.current,
  }).current;

  // The zoom out, from this panel to the row the committed name landed on.
  // A store listener rather than an effect on the closed render: by that
  // render's commit Radix may already have taken the content down, and the
  // listener runs as the snapshot changes, with the panel still in the DOM.
  useLayoutEffect(() => {
    let last = getWorkspaceNameRequest();
    return subscribeWorkspaceNameRequest(() => {
      const previous = last;
      const next = getWorkspaceNameRequest();
      last = next;
      if (!previous.open || next.open || next.seq !== previous.seq || next.to === null) return;
      const node = contentRef.current;
      if (node === null) return;
      const box = node.getBoundingClientRect();
      if (runZoomRects({ top: box.top, left: box.left, width: box.width, height: box.height }, next.to, "sheet")) {
        panelRef.current?.shortenNextExit(ZOOM_SURFACE_FADE_MS);
      }
    });
  }, []);

  return (
    <TugModalPanel
      ref={panelRef}
      open={open}
      // The engine's Escape ladder owns Escape, through the trap; ⌘. and the
      // chain's `cancelDialog` answer Cancel too. Nothing outside dismisses.
      cancel={{ via: "trap", onCancel: cancel, kbf: false }}
      // The engine seeds the field from the per-question panel.
      initialFocus={null}
      title={TITLES[shown.verb]}
      headerScale="alert"
      contentRef={contentRef}
      overlayClassName="tug-workspace-name-scrim"
      overlaySlot="tug-workspace-name-scrim"
      className="tug-workspace-name-dialog"
      data-slot="tug-workspace-name-dialog"
      data-verb={shown.verb}
      onMouseDown={suppressButtonFocusShift}
      zoom={zoom}
    >
      <NamePanel key={shown.seq} request={shown} waiting={open && request.waiting} onCommit={answer} onCancel={cancel} />
    </TugModalPanel>
  );
}

interface NamePanelProps {
  request: WorkspaceNameRequest;
  /** A committed name's settle is running: the wave stands where the buttons were. */
  waiting: boolean;
  onCommit: (name: string) => void;
  onCancel: () => void;
}

/** One question's panel under the panel's title: its field and its buttons. Remounted for each question. */
function NamePanel({ request, waiting, onCommit, onCancel }: NamePanelProps): React.ReactElement {
  const [name, setName] = useState(request.proposed);
  // Seeded from the panel, which each question remounts: the seed is once per
  // mount, and the dialog itself stays mounted across questions.
  useSeedKeyView(`${FOCUS_GROUP}:${FIELD_ORDER}`);
  // The proposed name is selected the first time the field takes focus,
  // so typing replaces it; later focus leaves the user's caret alone.
  const selectedOnceRef = useRef(false);
  const committable = name.trim() !== "";
  const commit = (): void => {
    if (committable) onCommit(name);
  };
  return (
    <>
      <TugInput
        className="tug-workspace-name-field"
        data-slot="tug-workspace-name-field"
        type="text"
        spellCheck={false}
        autoComplete="off"
        aria-label="Workspace name"
        value={name}
        onChange={(e) => setName(e.target.value)}
        onFocus={(e) => {
          if (selectedOnceRef.current) return;
          selectedOnceRef.current = true;
          e.currentTarget.select();
        }}
        onKeyDown={(e) => {
          if (e.key === "Enter") {
            e.preventDefault();
            commit();
          } else if (e.key === "Escape") {
            e.preventDefault();
            onCancel();
          }
        }}
        focusGroup={FOCUS_GROUP}
        focusOrder={FIELD_ORDER}
      />
      <TugModalPanelFooter className="tug-workspace-name-actions" data-waiting={waiting ? "" : undefined}>
        <TugPushButton
          size="sm"
          emphasis="outlined"
          onClick={onCancel}
          focusGroup={FOCUS_GROUP}
          focusOrder={CANCEL_ORDER}
          data-slot="tug-workspace-name-cancel"
        >
          Cancel
        </TugPushButton>
        <TugPushButton
          size="sm"
          emphasis="primary"
          role="action"
          persistentDefaultRing
          disabled={!committable}
          onClick={commit}
          focusGroup={FOCUS_GROUP}
          focusOrder={COMMIT_ORDER}
          data-slot="tug-workspace-name-commit"
        >
          {COMMIT_LABELS[request.verb]}
        </TugPushButton>
        {waiting ? (
          <div className="tug-workspace-name-wave" data-slot="tug-workspace-name-wave" role="status" aria-label="Opening">
            <TugProgressIndicator variant="wave" size={20} aria-hidden />
          </div>
        ) : null}
      </TugModalPanelFooter>
    </>
  );
}
