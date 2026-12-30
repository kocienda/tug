/**
 * cycle-parts — the small parts every drawing of a cycle shares: what a part
 * takes from the surface's host, a session as its chip, one source turn, one
 * earlier version of a sketch, and the keeper's account of what it did to one
 * sketch or arc.
 *
 * They stand apart from `CycleSurface` so the arc line and the sketch's
 * reading mount the same ones the surface does. Their classes are the
 * surface's (`cycle-surface.css`), which every mount of them loads.
 *
 * Laws: [L02] reads no store but through hooks; [L19] component authoring
 *       guide; [L20] the session chip keeps its own tokens.
 *
 * @module components/tugways/cycle-surface/cycle-parts
 */

import React from "react";
import { TugLabel } from "../tug-label";

import { recordBody } from "@/components/tugways/cards/session-arc-record";
import { SessionCitation, SessionIdentityView } from "@/components/tugways/cards/session-identity";
import type {
  CycleRead,
  CycleReadEntry,
  CycleReadSource,
  CycleReadVersion,
  CycleStartedFrom,
  CycleWorkedBy,
} from "@/components/tugways/cycle-surface/cycle-read";
import { useCardIdForSession } from "@/lib/card-session-binding-store";
import { useCitedSession } from "@/lib/session-citation-store";
import { useSessionIdentity } from "@/lib/session-identity";
import { performSessionOpenAct, sessionOpenAct } from "@/lib/session-open";
import { turnOpenedAt } from "@/lib/work-conversation-store";
import { TugFoldHeader } from "@/components/tugways/tug-fold-header";
import { TugPressable } from "@/components/tugways/tug-pressable";
import { formatTurnAddress } from "@/components/tugways/tug-transcript-entry";

/** What a user answers a proposal with: a want of its own, or keep following. */
export type CycleProposalAnswer = "own" | "follows";

/** What a cycle's parts take from the surface's host. */
export interface CycleHostParts {
  /** The host's own verb row for an entry: its controls, or nothing. */
  verbs?: (entry: CycleReadEntry) => React.ReactNode;
  /** The host's own live body for an entry, in place of its steps and verbs. */
  body?: (entry: CycleReadEntry) => React.ReactNode;
  onOpenSession?: (session: string) => void;
  onProposal?: (letter: string, answer: CycleProposalAnswer) => void;
  onDrop?: (item: string) => void;
  /** Start a ready entry. A host with no card to fill passes none, and gets no Start. */
  onStart?: (entry: CycleReadEntry) => void;
  /** Show an entry or a sketch, by its key, in a full-size Cycles & Arcs card. The sidebar card alone passes it. */
  onShowInCard?: (key: string) => void;
  /** Open an entry or a sketch of the cycle, by its key: what a row naming one does. With `beside`, next to those open. */
  onMark?: (key: string, beside: boolean) => void;
}

export const CycleHostPartsContext = React.createContext<CycleHostParts>({});

/**
 * A session, as the atom it is everywhere else. One press goes to it, and the
 * press is the chip's own: it never reaches what the chip stands in.
 */
export function CycleSessionChip({ session }: { session: string }): React.ReactElement {
  const identity = useSessionIdentity(session);
  const { onOpenSession } = React.useContext(CycleHostPartsContext);
  return (
    <SessionIdentityView
      identity={identity}
      tier="chip"
      arc={false}
      tooltip="truncated"
      {...(onOpenSession !== undefined ? { onOpen: () => onOpenSession(session) } : {})}
    />
  );
}

/**
 * The sessions that worked a landed arc. Such a session may have no card, so
 * each is a citation: a press raises its card or resumes it, and opens it
 * where the arc began for it.
 */
export function CycleWorkedByChips({ sessions }: { sessions: readonly CycleWorkedBy[] }): React.ReactElement {
  return (
    <>
      {sessions.map((worked) => (
        <SessionCitation
          key={worked.session}
          citedId={worked.session}
          recordedTag={worked.callsign ?? null}
          arc={false}
          openAt={worked.at}
        />
      ))}
    </>
  );
}

/** The session that queued an entry, and the turn it did so in. */
export function CycleStartedFromLine({ from }: { from: CycleStartedFrom }): React.ReactElement {
  return (
    <span className="cycle-surface-line">
      <SessionCitation citedId={from.session} arc={false} />
      {from.turn !== undefined ? <CycleStartedFromTurn from={from} turn={from.turn} /> : null}
    </span>
  );
}

/**
 * The turn an entry was queued in, as a press that shows it in its session: on
 * the card that has it, or one that resumes it. When the turn can no longer be
 * read the press only opens the session, and a session that cannot be opened
 * leaves the address as words.
 */
function CycleStartedFromTurn({ from, turn }: { from: CycleStartedFrom; turn: number }): React.ReactElement {
  const { session, subject } = from;
  // Subscribed, so the link follows its session's card opening and closing.
  useCitedSession(session);
  useCardIdForSession(session);
  const address = formatTurnAddress({ speaker: "assistant", turn });
  if (subject === undefined || sessionOpenAct(session) === null) {
    return <span className="cycle-surface-quiet">{address}</span>;
  }
  const open = async (): Promise<void> => {
    const at = await turnOpenedAt(subject, session, turn);
    // Asked again: a card may have opened or closed while the turn was looked up.
    const act = sessionOpenAct(session);
    if (act !== null) performSessionOpenAct(act, at);
  };
  return (
    <TugPressable
      variant="link"
      className="cycle-surface-quiet cycle-surface-turn-link"
      data-slot="cycle-started-from-turn"
      aria-label={`Show ${address} in its session`}
      onClick={() => void open()}
    >
      {address}
    </TugPressable>
  );
}

/**
 * A running arc's session and its arc as one lockup, the way a Session
 * card's masthead names its own session: the session's live dot and name,
 * then `^` and the arc. It is bare type, not an atom.
 *
 * With `pressable`, and while a card holds the session, a press raises that
 * card through the host's `onOpenSession`: the lockup is the link from the
 * arc to the panel running it. Where it stands inside the arc's line, which
 * is itself the press that opens the line, it is not pressable.
 *
 * With `dot` false it leads with the name: the shade's arc line wears the
 * session's dot as the badge on its lane disc instead.
 */
export function CycleSessionArcLockup({
  session,
  arc,
  pressable = false,
  dot = true,
}: {
  session: string;
  arc?: string;
  pressable?: boolean;
  dot?: boolean;
}): React.ReactElement {
  const identity = useSessionIdentity(session);
  const { onOpenSession } = React.useContext(CycleHostPartsContext);
  // Subscribed, so the link appears when the session's card opens and goes
  // away when it closes.
  const cardId = useCardIdForSession(session);
  const onOpen =
    pressable && onOpenSession !== undefined && cardId !== null ? () => onOpenSession(session) : undefined;
  return (
    <SessionIdentityView
      className="cycle-arc-lockup"
      identity={identity}
      tier="line"
      arc={arc !== undefined ? { name: arc } : false}
      dot={dot}
      {...(onOpen !== undefined ? { onOpen, linkLine: true } : {})}
    />
  );
}

/** One source of a sketch: who, which turn, and the words said there. */
export function CycleSourceLine({ source }: { source: CycleReadSource }): React.ReactElement {
  return (
    <span className="cycle-surface-line">
      <CycleSessionChip session={source.session} />
      <span className="cycle-surface-quiet">{`#u${source.turn}`}</span>
      {source.said !== "" ? <span className="cycle-surface-said">{`“${source.said}”`}</span> : null}
    </span>
  );
}

/** One earlier version of a sketch's text. A press opens it whole, in place. */
export function CycleVersionRow({
  version,
  n,
  open,
  onToggle,
}: {
  version: CycleReadVersion;
  n: number;
  open: boolean;
  onToggle: () => void;
}): React.ReactElement {
  return (
    <div className="cycle-surface-related" data-open={open || undefined}>
      <TugFoldHeader
        className="cycle-surface-related-press"
        open={open}
        chevron="trailing"
        chevronSize="xs"
        onClick={onToggle}
      >
        <TugLabel size="2xs" volume="eyebrow" className="cycle-surface-eyebrow">{`Version ${n}`}</TugLabel>
        <span className="cycle-surface-related-want">{version.want}</span>
      </TugFoldHeader>
      <span className="cycle-surface-line">
        {version.source !== undefined ? (
          <>
            <CycleSessionChip session={version.source.session} />
            <span className="cycle-surface-quiet">{`#u${version.source.turn}`}</span>
          </>
        ) : null}
        <span className="cycle-surface-quiet">{version.when}</span>
      </span>
      {open ? <div className="cycle-surface-related-body">{recordBody(version.text)}</div> : null}
    </div>
  );
}

/** The keeper's account of the sketch or arc at `on`: what it did there and why, and what it was told. */
export function CycleKeeperBlocks({ read, on }: { read: CycleRead; on: string }): React.ReactElement | null {
  const acts = read.keeper.acts.filter((a) => a.on === on);
  const pins = read.keeper.pins.filter((p) => p.on === on);
  if (acts.length === 0 && pins.length === 0) return null;
  return (
    <>
      {acts.map((act) => (
        <span key={act.id} className="cycle-surface-block">
          <TugLabel size="2xs" volume="eyebrow" className="cycle-surface-eyebrow">Keeper</TugLabel>
          <span className="cycle-surface-line">
            {act.what}
            <span className="cycle-surface-quiet">{act.when}</span>
          </span>
          <span className="cycle-surface-line cycle-surface-quiet">{act.why}</span>
          {act.evidence.map((source) => (
            <CycleSourceLine key={`${source.session}-${source.turn}`} source={source} />
          ))}
        </span>
      ))}
      {pins.map((pin) => (
        <span key={pin.holds} className="cycle-surface-block">
          <TugLabel size="2xs" volume="eyebrow" className="cycle-surface-eyebrow">You told the keeper</TugLabel>
          {pin.source !== undefined ? <CycleSourceLine source={pin.source} /> : null}
          <span className="cycle-surface-line cycle-surface-quiet">{pin.holds}</span>
        </span>
      ))}
    </>
  );
}
