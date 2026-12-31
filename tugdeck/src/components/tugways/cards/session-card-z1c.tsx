/**
 * session-card-z1c.tsx — `SessionZ1C`, the now line at the foot of a running
 * turn.
 *
 * It says what the turn is doing at this moment: the state in words, what it
 * is about, how much of a call is written while one is, and for how long. The
 * rows above it may compress what the turn has done; this never compresses
 * what it is doing. The words are `lib/now-line`'s.
 *
 * A turn can pass through a state faster than it can be read, so each state
 * shown stands for a moment and what came and went meanwhile is passed over.
 * A turn that comes to wait on the user, or is stopped, says so at once.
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

import React, { useMemo } from "react";

import { TugMiddleCut } from "@/components/tugways/tug-middle-cut";
import { TugProgressIndicator } from "@/components/tugways/tug-progress-indicator";
import { TugStateMark } from "@/components/tugways/tug-state-mark";
import type { CodeSessionStore } from "@/lib/code-session-store";
import { phaseCanInterrupt } from "@/lib/code-session-store/lifecycle-state";
import type { CodeSessionPhase } from "@/lib/code-session-store/types";
import { useSyncExternalStore } from "@/lib/gesture-scope";
import { useLiveTick } from "@/lib/live-tick";
import { type NowLine, type NowLineSnapshot, sessionNowLine } from "@/lib/now-line";
import { pacedReading } from "@/lib/paced-reading";
import { formatElapsed } from "@/lib/run-liveness";

/** How long a state stands on the line before the next takes its place. */
const STAND_MS = 600;

/** How long a state lasts before the line says for how long. */
const TIMED_FROM_MS = 30_000;

/** The session, as far as the line reads it. */
export type SessionZ1CSnapshot = NowLineSnapshot;

/** What the line draws. */
export interface SessionZ1CReading extends Omit<NowLine, "callId"> {
  /** Work is under way, so the wave beside the words moves. */
  moving: boolean;
}

/**
 * Whether the wave moves. It rests the moment a stop is asked for, before the
 * echo lands, and while the turn waits on the user: neither is work under way.
 */
export function sessionZ1CMoves(phase: CodeSessionPhase, interruptInFlight: boolean): boolean {
  return phaseCanInterrupt(phase) && phase !== "awaiting_approval" && !interruptInFlight;
}

/** What the line draws of a session, or `null` when no turn is running. */
export function sessionZ1CReading(snapshot: SessionZ1CSnapshot): SessionZ1CReading | null {
  const line = sessionNowLine(snapshot);
  if (line === null) return null;
  return {
    state: line.state,
    subject: line.subject,
    join: line.join,
    size: line.size,
    since: line.since,
    // A question from outside the turn waits on the user without a phase of its own.
    moving: snapshot.pendingAsk === null && sessionZ1CMoves(snapshot.phase, snapshot.interruptInFlight),
  };
}

/** Whether two readings say the same words, however much is written and since when. */
function sameWords(a: SessionZ1CReading | null, b: SessionZ1CReading | null): boolean {
  if (a === null || b === null) return a === b;
  return a.state === b.state && a.subject === b.subject && a.join === b.join && a.moving === b.moving;
}

/** Whether two readings draw the same line. */
export function sameReading(a: SessionZ1CReading | null, b: SessionZ1CReading | null): boolean {
  return sameWords(a, b) && a?.size === b?.size && a?.since === b?.since;
}

/** Whether a reading is shown at once: the line comes or goes, or the work comes to rest or goes on. */
export function urgentReading(shown: SessionZ1CReading | null, next: SessionZ1CReading | null): boolean {
  return shown === null || next === null || !shown.moving || !next.moving;
}

/**
 * The session's reading, at a pace it can be read. A turn's text arrives many
 * times a second and changes no word of the line, so the last reading is kept
 * until one does.
 */
function useReading(session: CodeSessionStore): SessionZ1CReading | null {
  const paced = useMemo(
    () =>
      pacedReading({
        subscribe: session.subscribe,
        read: () => sessionZ1CReading(session.getSnapshot()),
        same: sameReading,
        urgent: urgentReading,
        more: sameWords,
        standMs: STAND_MS,
      }),
    [session],
  );
  return useSyncExternalStore(paced.subscribe, paced.getSnapshot);
}

/** How long the state has lasted, once that is long: a leaf, so the clock draws it and no more. */
function Elapsed({ since }: { since: number }): React.ReactElement | null {
  useLiveTick();
  const lasted = Date.now() - since;
  return lasted < TIMED_FROM_MS ? null : <>{`· ${formatElapsed(lasted)}`}</>;
}

export interface SessionZ1CProps {
  /** The card's session. */
  codeSessionStore: CodeSessionStore;
}

export const SessionZ1C: React.FC<SessionZ1CProps> = ({ codeSessionStore }) => {
  const reading = useReading(codeSessionStore);
  if (reading === null) return null;

  const { state, subject, join, size, since, moving } = reading;
  return (
    <div className="session-z1c" data-slot="session-z1c">
      <TugStateMark
        className="session-z1c-mark"
        role="status"
        icon={
          <TugProgressIndicator variant="wave" state={moving ? "running" : "stopped"} tone="inherit" size={16} />
        }
        // With no subject the state may be a call's own words, of any length.
        labelGives={subject === undefined}
        // Both halves stay mounted, so words that replace others are cut before they are painted.
        label={<TugMiddleCut text={join === "awaited" ? `${state}:` : state} />}
        description={
          <span className="session-z1c-about">
            {subject !== undefined && join === undefined ? <span>{"· "}</span> : null}
            <TugMiddleCut text={subject ?? ""} className="session-z1c-subject" />
            {subject === undefined ? null : <span> </span>}
            {/* A screen reader would read every kilobyte and second out. */}
            <span aria-hidden="true">
              {size === undefined ? null : `· ${size} `}
              {since === null ? null : <Elapsed since={since} />}
            </span>
          </span>
        }
      />
    </div>
  );
};
