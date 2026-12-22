/**
 * CycleSurface — one cycle, on either of the two hosts that show one: the
 * Session card's cycle shade and the Cycles & Arcs sidebar card.
 *
 * It is the one mount point and draws nothing itself. It takes a
 * {@link CycleRead}, so the product feeds it a read made from the wire and a
 * fixture feeds it one made by hand, and hands it to the host's own drawing:
 * the sidebar card's name line, map and lines for the work in hand
 * (`CycleRail`), or the shade's map with one arc line under it
 * (`CycleMapped`). Both draw the one map (`CycleMapWell`) and are made of the
 * same parts: the arc line and what an arc opens to, and the sketch's
 * reading.
 *
 * What is the host's: which keeper changes have been seen, an open arc's
 * verbs, the shade's live body for the arc its session holds, and what
 * Start, Drop, Drop All, Shelve, a session chip and a proposal's two buttons
 * do. A host that passes no handler for a press gets no control for it.
 *
 * Click, then adjust, on the shade: under a host that passes an `adjust`
 * port, a press picks at once and what it opens and closes is held through
 * the port for the beat, so the drawing changes in the frame the host starts
 * its one movement. On the card a cycle is a section of the card's
 * accordion: what is open is the card's (`rail`), and a press changes it at
 * once.
 *
 * Laws: [L02] reads no store but through hooks, [L19] component authoring
 *       guide, [L20] owns `--tugx-cycle-surface-*`, the measures both
 *       drawings read
 *
 * @module components/tugways/cycle-surface/cycle-surface
 */

import "./cycle-surface.css";

import React from "react";

import type { CycleAdjustPort } from "@/components/tugways/cycle-surface/cycle-adjust";
import { CycleMapped } from "@/components/tugways/cycle-surface/cycle-mapped";
import type { CycleProposalAnswer } from "@/components/tugways/cycle-surface/cycle-parts";
import { CycleRail, CycleRailAlone, type CycleRailHold } from "@/components/tugways/cycle-surface/cycle-rail";
import type { CycleRead, CycleReadEntry } from "@/components/tugways/cycle-surface/cycle-read";

/** Which surface is drawing: the Session card's shade, or the sidebar card. */
export type CycleSurfaceHost = "shade" | "rail";

export type { CycleProposalAnswer };

export interface CycleSurfaceProps {
  read: CycleRead;
  host: CycleSurfaceHost;
  /** The keeper's changes someone has opened. It is the cycle's, so both hosts share it. */
  seen: ReadonlySet<string>;
  onSeen: (ids: readonly string[]) => void;
  /** An open arc's verbs. They are the host's, and the arc only places them. */
  verbs?: (entry: CycleReadEntry) => React.ReactNode;
  /**
   * A host's own live body for an entry, standing under its open line in place
   * of its steps. The shade passes the arc its session holds.
   */
  body?: (entry: CycleReadEntry) => React.ReactNode;
  /** Lower the shade. The card takes none. */
  onLower?: () => void;
  /** The focus seat of the header's chevron, where its host's frame gives it one. */
  lowerFocus?: { focusGroup?: string; focusOrder?: number } | null;
  /** Start a ready entry. Absent, no arc has Start. */
  onStart?: (entry: CycleReadEntry) => void;
  /** Answer a sketch's proposal as a want of its own. */
  onProposal?: (letter: string, answer: CycleProposalAnswer) => void;
  /**
   * Drop one item: an entry by its number, a sketch by its letter. Absent,
   * nothing has Drop.
   */
  onDrop?: (item: string) => void;
  /** Drop all of the cycle that has not started. Absent, the cycle has no Drop All. */
  onDropAll?: () => void;
  /** Shelve the cycle: out of view, with nothing dropped. Absent, the cycle has no Shelve. */
  onShelve?: () => void;
  /**
   * Move the finished cycle to Completed. Absent, the cycle has no band and
   * no Move To Completed. The shade takes none: the card is where a cycle
   * is filed.
   */
  onComplete?: () => void;
  /** Show an entry or a sketch, by its key, in a full-size card. The shade takes none. */
  onShowInCard?: (key: string) => void;
  /** Open the cycle in a full-size card of its own. Absent, its `…` menu has no Open in Card. The shade takes none. */
  onOpenInCard?: () => void;
  /** Open the session a chip names. Absent, a chip is not pressable. */
  onOpenSession?: (session: string) => void;
  /**
   * Told of every commit a press made that changed what is open, so the
   * shade can adjust its height a beat later. Absent, nothing is told. The
   * card takes none.
   */
  adjust?: CycleAdjustPort;
  /**
   * What the sidebar card holds for the cycle: whether it is open, which of
   * its arcs are, and whether its map is put away. The cycle is then a
   * section of the card's accordion. Absent on the card's host, the cycle
   * stands alone in an accordion of its own. The shade takes none.
   */
  rail?: CycleRailHold;
}

/**
 * One cycle, on either host: the one mount point. The sidebar card draws the
 * map and the lines in hand, and the shade draws the map and one arc line,
 * both from the one read and the same parts.
 */
export function CycleSurface(props: CycleSurfaceProps): React.ReactElement {
  const { read, seen, onSeen, verbs, onStart, onProposal, onDrop, onDropAll, onShelve, onComplete, onShowInCard, onOpenInCard, onOpenSession, adjust } =
    props;
  if (props.host !== "rail") {
    const { body, onLower, lowerFocus } = props;
    return (
      <CycleMapped
        read={read}
        seen={seen}
        onSeen={onSeen}
        {...(verbs !== undefined ? { verbs } : {})}
        {...(body !== undefined ? { body } : {})}
        {...(onLower !== undefined ? { onLower } : {})}
        {...(lowerFocus !== undefined ? { lowerFocus } : {})}
        {...(onStart !== undefined ? { onStart } : {})}
        {...(onProposal !== undefined ? { onProposal } : {})}
        {...(onDrop !== undefined ? { onDrop } : {})}
        {...(onDropAll !== undefined ? { onDropAll } : {})}
        {...(onShelve !== undefined ? { onShelve } : {})}
        {...(onOpenSession !== undefined ? { onOpenSession } : {})}
        {...(adjust !== undefined ? { adjust } : {})}
      />
    );
  }
  const parts = {
    read,
    seen,
    onSeen,
    ...(verbs !== undefined ? { verbs } : {}),
    ...(onStart !== undefined ? { onStart } : {}),
    ...(onProposal !== undefined ? { onProposal } : {}),
    ...(onDrop !== undefined ? { onDrop } : {}),
    ...(onDropAll !== undefined ? { onDropAll } : {}),
    ...(onShelve !== undefined ? { onShelve } : {}),
    ...(onComplete !== undefined ? { onComplete } : {}),
    ...(onShowInCard !== undefined ? { onShowInCard } : {}),
    ...(onOpenInCard !== undefined ? { onOpenInCard } : {}),
    ...(onOpenSession !== undefined ? { onOpenSession } : {}),
  };
  return props.rail !== undefined ? <CycleRail {...parts} hold={props.rail} /> : <CycleRailAlone {...parts} />;
}
