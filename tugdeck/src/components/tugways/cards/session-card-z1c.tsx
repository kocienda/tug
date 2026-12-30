/**
 * session-card-z1c.tsx — `SessionZ1C`, the now line at the foot of a running
 * turn.
 *
 * It says what the turn is doing at this moment: the state in words, what it
 * is about, how much of a call is written while one is, and for how long. The
 * rows above it may compress what the turn has done; this never compresses
 * what it is doing. The words are `lib/now-line`'s.
 *
 * It is one line of one fixed height in every state, its subject giving up its
 * middle when it is long, so nothing it says moves the transcript.
 *
 * It stands in `TugTranscriptEntry`'s `inflightFooter` slot, on the one row
 * whose turn is running; every other row passes `null` and subscribes to
 * nothing. Between turns there is no line, and the slot collapses.
 *
 * Laws: [L02] the session enters through `useSyncExternalStore`, as a reading
 *       that keeps its identity until a word of it changes; [L06] the fixed
 *       height and the slot's collapse are CSS; [L19] paired with
 *       `session-card-z1c.css`; [L26] the line stays mounted as its state
 *       changes; [L43] composed from library parts
 *
 * @module components/tugways/cards/session-card-z1c
 */

import "./session-card-z1c.css";

import React, { useCallback, useContext, useRef } from "react";

import { TugMiddleCut } from "@/components/tugways/tug-middle-cut";
import { TugProgressIndicator } from "@/components/tugways/tug-progress-indicator";
import { TugPushButton } from "@/components/tugways/tug-push-button";
import { TugStateMark } from "@/components/tugways/tug-state-mark";
import { CardIdContext } from "@/lib/card-id-context";
import type { CodeSessionStore } from "@/lib/code-session-store";
import { phaseCanInterrupt } from "@/lib/code-session-store/lifecycle-state";
import type {
  ActiveTurnSnapshot,
  CodeSessionPhase,
  CodeSessionSnapshot,
} from "@/lib/code-session-store/types";
import { useIsCompactingCard } from "@/lib/compaction-progress-store";
import { useSyncExternalStore } from "@/lib/gesture-scope";
import { useLiveTick } from "@/lib/live-tick";
import { type NowLine, nowLine, type NowLineInput } from "@/lib/now-line";
import { formatElapsed } from "@/lib/run-liveness";

type TurnParts = Pick<ActiveTurnSnapshot, "messages" | "inputProgress" | "inputLandedAt" | "lastHeardAt">;

/** The session, as far as the line reads it. */
export type SessionZ1CSnapshot = Omit<NowLineInput, keyof TurnParts | "submitAt"> &
  Pick<CodeSessionSnapshot, "activeTurn">;

/** What the line draws. */
export interface SessionZ1CReading extends Omit<NowLine, "callId"> {
  /** Work is under way, so the wave beside the words moves. */
  moving: boolean;
  /** The turn can be stopped: one already being stopped cannot be again. */
  stoppable: boolean;
}

const NO_TURN: TurnParts = { messages: [], inputProgress: {}, inputLandedAt: {}, lastHeardAt: null };

/**
 * Whether the wave moves. It rests the moment a stop is asked for, before the
 * echo lands, and while the turn waits on the user: neither is work under way.
 */
export function sessionZ1CMoves(phase: CodeSessionPhase, interruptInFlight: boolean): boolean {
  return phaseCanInterrupt(phase) && phase !== "awaiting_approval" && !interruptInFlight;
}

/** What the line draws of a session, or `null` when no turn is running. */
export function sessionZ1CReading(snapshot: SessionZ1CSnapshot): SessionZ1CReading | null {
  const line = nowLine({
    ...snapshot,
    ...(snapshot.activeTurn ?? NO_TURN),
    submitAt: snapshot.activeTurn?.submitAt ?? null,
  });
  if (line === null) return null;
  return {
    state: line.state,
    subject: line.subject,
    size: line.size,
    since: line.since,
    // A question from outside the turn waits on the user without a phase of its own.
    moving: snapshot.pendingAsk === null && sessionZ1CMoves(snapshot.phase, snapshot.interruptInFlight),
    stoppable: !snapshot.interruptInFlight,
  };
}

/** Whether two readings draw the same line. */
export function sameReading(a: SessionZ1CReading | null, b: SessionZ1CReading | null): boolean {
  if (a === null || b === null) return a === b;
  return (
    a.state === b.state &&
    a.subject === b.subject &&
    a.size === b.size &&
    a.since === b.since &&
    a.moving === b.moving &&
    a.stoppable === b.stoppable
  );
}

/**
 * The session's reading. A turn's text arrives many times a second and changes
 * no word of the line, so the last reading is kept until one does.
 */
function useReading(session: CodeSessionStore): SessionZ1CReading | null {
  const last = useRef<{ snapshot: CodeSessionSnapshot; reading: SessionZ1CReading | null } | null>(null);
  const read = useCallback((): SessionZ1CReading | null => {
    const snapshot = session.getSnapshot();
    const kept = last.current;
    if (kept?.snapshot === snapshot) return kept.reading;
    const next = sessionZ1CReading(snapshot);
    const reading = kept !== null && sameReading(kept.reading, next) ? kept.reading : next;
    last.current = { snapshot, reading };
    return reading;
  }, [session]);
  return useSyncExternalStore(session.subscribe, read);
}

/** How long the state has lasted, a leaf so the clock draws it and no more. */
function Elapsed({ since }: { since: number }): React.ReactElement {
  useLiveTick();
  return <>{formatElapsed(Date.now() - since)}</>;
}

export interface SessionZ1CProps {
  /** The card's session. */
  codeSessionStore: CodeSessionStore;
}

export const SessionZ1C: React.FC<SessionZ1CProps> = ({ codeSessionStore }) => {
  const reading = useReading(codeSessionStore);
  // A `/compact` run has a cover of its own with a Cancel on it.
  const covered = useIsCompactingCard(useContext(CardIdContext) ?? undefined);
  if (reading === null) return null;

  const { state, subject, size, since, moving, stoppable } = reading;
  return (
    <div className="session-z1c" data-slot="session-z1c">
      <TugStateMark
        className="session-z1c-mark"
        role="status"
        icon={
          <TugProgressIndicator variant="wave" state={moving ? "running" : "stopped"} tone="inherit" size={14} />
        }
        label={state}
        description={
          <span className="session-z1c-about">
            {subject === undefined ? null : (
              <>
                <span>{"· "}</span>
                <TugMiddleCut text={subject} className="session-z1c-subject" />
                <span> </span>
              </>
            )}
            {/* A screen reader would read every kilobyte and second out. */}
            <span aria-hidden="true">
              {size === undefined ? null : `· ${size} `}
              {since === null ? null : (
                <>
                  {"· "}
                  <Elapsed since={since} />
                </>
              )}
            </span>
          </span>
        }
        trailing={
          stoppable && !covered ? (
            <TugPushButton
              size="2xs"
              subtype="text"
              emphasis="ghost"
              aria-label="Stop the turn"
              onClick={() => codeSessionStore.interrupt()}
            >
              Stop
            </TugPushButton>
          ) : undefined
        }
      />
    </div>
  );
};
