/**
 * CycleSurface — one cycle, drawn the same way wherever a cycle is shown: the
 * Session card's cycle shade and the Cycles & Arcs sidebar card.
 *
 * It draws a {@link CycleRead} and nothing else, so the product feeds it a
 * read made from the wire and a fixture feeds it one made by hand. The host
 * changes only the density (the map's size, the row's padding and type) and
 * what the header's chevron does: a shade lowers, the card folds its map to
 * a strip of states. Where each scrolls is the host's too. The shade holds a
 * height, so the list is its scroller; the card is one scroller for all it
 * draws, so there the header and the map hold the top of it while the
 * cycle's rows pass under, and a press on the map reveals its row below them.
 *
 * The header is the cycle's name, how much has landed and the view. In All
 * the map is `CycleMap`, wrapped to the host's width; in Pending and Active
 * it is one line of the view's own arcs. Every mark on either is one sketch
 * or one arc, never a count standing for several, and a press on a mark
 * never changes the view, which is the user's alone to set. Every row is
 * label first. A sketch row opens to its text, where it was written from and
 * what it follows; an arc row opens to its steps, what it is from, its brief and
 * its note. The footer says what the surface's session runs now and what is
 * ready next.
 *
 * Drop is on the open row of what the cycle's writer would drop: an entry
 * that has not started, and a sketch no entry came from. It is one press and
 * the host's to send; a refusal is shown on the row in the writer's words.
 *
 * Drop All is in the header, so a folded cycle has it: it stands while no
 * arc is running and something is left to drop. The first press replaces the
 * header's second row with the line naming what will be dropped, beside
 * Drop All and Cancel; the second sends it. Cancel, Escape and a press
 * anywhere else on the header put the row back. Whether the confirm is up is
 * the surface's own and is kept nowhere.
 *
 * Shelve stands beside Drop All, wherever Drop All does. It is one press and
 * the host's to send: nothing is dropped, so there is nothing to confirm. It
 * steps aside while Drop All's confirm is up. A refusal of either is shown
 * under the header in the writer's words.
 *
 * The keeper has no row of its own. What it did is a flag on the row it
 * changed and a dot on that row's map mark, new until the row is opened; the
 * open row gives its account; and a run that failed, or changes nobody has
 * opened, are footer lines.
 *
 * What is the host's: the view and where it is kept, which keeper changes
 * have been seen, an open arc row's verbs, and what Start, Drop, a session chip
 * and a proposal's two buttons do. A host that passes no `onStart` gets no
 * Start button.
 *
 * Click, then adjust: under a host that passes an `adjust` port, a press
 * picks at once (the mark and the row show as selected) and what it opens
 * and closes is held through the port for the beat (a row, a mark on the map
 * or the strip, a sketch named from a row, an earlier version, the map's
 * clear, Back), so the rows change in the frame the host starts its one
 * movement. The fold is told to the port after its commit. With no port a
 * press opens its row at once, as before. A press never changes the view:
 * that is the host's, which holds its own change through the port.
 *
 * Laws: [L02] reads no store but through hooks, [L06] the open rows and the
 *       fold are structure and are React state, while hover, selection and
 *       tone are `data-*` and CSS, [L16] pairings declared, [L31] a Drop
 *       that is refused says why on its row, [L40] what may be dropped is
 *       the writer's rule, read once in `cycleMayDrop`,
 *       [L19] component authoring guide, [L20] owns `--tugx-cycle-surface-*`
 *       and sets the seal's size and the track's cell where it hosts them
 *
 * @module components/tugways/cycle-surface/cycle-surface
 */

import "./cycle-surface.css";

import React, { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { Ban, Bot, ChevronDown, ChevronUp, ListX, Play, TriangleAlert } from "lucide-react";

import { ArcLifecycleLine } from "@/components/tugways/arc-lifecycle-line";
import { ArcLifecycleMark } from "@/components/tugways/arc-lifecycle-mark";
import { ArcStepItems } from "@/components/tugways/arc-step-list";
import { recordBody } from "@/components/tugways/cards/session-arc-record";
import { cycleListView, cycleRevealTop, pressCycleAsset, pressCycleRow } from "@/components/tugways/cards/session-cycle-shade-model";
import { SessionIdentityView } from "@/components/tugways/cards/session-identity";
import { CycleEntryMark } from "@/components/tugways/cycle-entry-mark";
import { CycleMap } from "@/components/tugways/cycle-map";
import { entryKey, NO_PICKS, sketchKey } from "@/components/tugways/cycle-map-layout";
import { CycleOnlyBar } from "@/components/tugways/cycle-only-bar";
import { CycleSeal } from "@/components/tugways/cycle-seal";
import type { CycleAdjustPort } from "@/components/tugways/cycle-surface/cycle-adjust";
import type {
  CycleRead,
  CycleReadEntry,
  CycleReadSketch,
  CycleReadSource,
  CycleReadVersion,
} from "@/components/tugways/cycle-surface/cycle-read";
import { cycleDropAllItems, cycleDropAllWords, cycleDropName, cycleMayDrop, cycleMayShelve } from "@/components/tugways/cycle-surface/cycle-read";
import {
  cycleDotOf,
  cycleMapMarks,
  cycleSealLines,
  cycleStaleWord,
  cycleViewEntries,
  type CycleView,
} from "@/components/tugways/cycle-surface/cycle-surface-view";
import { CycleWaits } from "@/components/tugways/cycle-waits";
import { TugArcAtom } from "@/components/tugways/tug-arc-atom";
import { TugAtomRef } from "@/components/tugways/tug-atom-ref";
import { TugChoiceGroup, type TugChoiceItem } from "@/components/tugways/tug-choice-group";
import { TugListRow } from "@/components/tugways/tug-list-row";
import { TugPushButton } from "@/components/tugways/tug-push-button";
import { TugTooltip } from "@/components/tugways/tug-tooltip";
import { useFocusTrap } from "@/components/tugways/use-focus-trap";
import { annotationClaimsClick } from "@/components/tugways/use-annotation-clicks";
import { useArcRead } from "@/lib/arc-read-store";
import { layoutPxOf } from "@/lib/page-zoom-store";
import { CYCLE_ITSELF, useCycleDropRefusal } from "@/lib/cycle-drop";
import { useSessionIdentity } from "@/lib/session-identity";

type Entry = CycleReadEntry;
type Source = CycleReadSource;
type Version = CycleReadVersion;
type Sketch = CycleReadSketch;

/** Which surface is drawing: the Session card's shade, or the sidebar card. */
export type CycleSurfaceHost = "shade" | "rail";
type Host = CycleSurfaceHost;

/** What a user answers a proposal with: a want of its own, or keep following. */
export type CycleProposalAnswer = "own" | "follows";

/** What the rows take from the surface's host. */
interface HostParts {
  verbs?: (entry: Entry) => React.ReactNode;
  body?: (entry: Entry) => React.ReactNode;
  onOpenSession?: (session: string) => void;
  onProposal?: (letter: string, answer: CycleProposalAnswer) => void;
  onDrop?: (item: string) => void;
}

const HostPartsContext = React.createContext<HostParts>({});

/**
 * Drop, on an open row: the one press that settles an item that will not
 * run, and under it the writer's refusal of the last press, if it refused.
 * The button stands only where the writer would drop the item and the host
 * can send the press; the refusal stands wherever there is one.
 */
function DropLine({ read, item, may }: { read: CycleRead; item: string; may: boolean }): React.ReactElement | null {
  const { onDrop } = React.useContext(HostPartsContext);
  const refusal = useCycleDropRefusal(read.id, item);
  const offered = may && onDrop !== undefined;
  if (!offered && refusal === null) return null;
  return (
    // A press on Drop is not a press on the row.
    <span className="tug-cycle-surface-verbs" data-slot="cycle-surface-drop" onClick={(e) => e.stopPropagation()}>
      {offered ? (
        <TugPushButton size="2xs" subtype="text" emphasis="ghost" onClick={() => onDrop(item)}>
          Drop
        </TugPushButton>
      ) : null}
      {refusal !== null ? (
        <span className="tug-cycle-surface-note" data-slot="cycle-surface-drop-refused" role="status">
          {refusal}
        </span>
      ) : null}
    </span>
  );
}

function SessionChip({ session }: { session: string }): React.ReactElement {
  const identity = useSessionIdentity(session);
  const { onOpenSession } = React.useContext(HostPartsContext);
  return (
    <SessionIdentityView
      identity={identity}
      tier="chip"
      arc={false}
      tooltip={false}
      {...(onOpenSession !== undefined ? { onOpen: () => onOpenSession(session) } : {})}
    />
  );
}

/** One source of a sketch: who, which turn, and the words said there. */
function SourceLine({ source }: { source: Source }): React.ReactElement {
  return (
    <span className="tug-cycle-surface-line">
      <SessionChip session={source.session} />
      <span className="tug-cycle-surface-quiet">{`#u${source.turn}`}</span>
      {source.said !== "" ? <span className="tug-cycle-surface-said">{`“${source.said}”`}</span> : null}
    </span>
  );
}

/**
 * What a row needs to know to mark the keeper's work: which of its changes
 * have been opened, and whether the view is the full one. In the pending and
 * active views a change already seen draws no mark; a new one always does.
 */
const KeeperSight = React.createContext<{ seen: ReadonlySet<string>; all: boolean }>({ seen: NO_PICKS, all: true });

/**
 * One flag on a row: an icon and a few words, at the row's own reading size,
 * in a tone that says what kind of thing it is. `fresh` is a keeper change
 * nobody has opened; `stale` is a brief that may need another look; `quiet`
 * is a plain fact.
 */
function Flag({
  tone,
  icon,
  children,
}: {
  tone: "fresh" | "stale" | "quiet";
  icon: React.ReactNode;
  children: React.ReactNode;
}): React.ReactElement {
  return (
    <span className="tug-cycle-surface-flag" data-tone={tone}>
      {icon}
      {children}
    </span>
  );
}

/** The closed row's mark for the keeper's changes to the row at `on`. */
function KeeperMark({ read, on }: { read: CycleRead; on: string }): React.ReactElement | null {
  const { seen, all } = React.useContext(KeeperSight);
  const acts = read.keeper.acts.filter((a) => a.on === on);
  const fresh = acts.some((a) => !seen.has(a.id));
  if (acts.length === 0 || (!fresh && !all)) return null;
  return (
    <Flag tone={fresh ? "fresh" : "quiet"} icon={<Bot size={14} aria-hidden />}>
      {fresh ? <span className="tug-cycle-surface-flag-new">New</span> : null}
      {acts[0]!.mark}
    </Flag>
  );
}


/** A sketch row's flags, on a line of their own under its want: a proposal waiting on you, and the keeper's mark. */
function SketchFlags({
  read,
  sketchKey: key,
  proposed,
  dropped,
  written,
}: {
  read: CycleRead;
  sketchKey: string;
  proposed: boolean;
  /** Dropped by hand: no entry will come from it. */
  dropped: boolean;
  /** How the sketch was written, where no change of the keeper's says. */
  written: Sketch["written"];
}): React.ReactElement | null {
  const mark = <KeeperMark read={read} on={key} />;
  const { seen, all } = React.useContext(KeeperSight);
  const acts = read.keeper.acts.filter((a) => a.on === key);
  const marked = acts.length > 0 && (all || acts.some((a) => !seen.has(a.id)));
  // A sketch the keeper filled in afterwards says so even when no change of
  // the keeper's is on record for it. With no change there is nothing to be
  // new, so it draws as a change already seen does: in the full view.
  const filled = acts.length === 0 && written === "afterwards" && all;
  if (!proposed && !dropped && !marked && !filled) return null;
  return (
    <span className="tug-cycle-surface-line tug-cycle-surface-flags">
      {proposed ? (
        <Flag tone="stale" icon={<TriangleAlert size={14} aria-hidden />}>
          Own want proposed
        </Flag>
      ) : null}
      {dropped ? (
        <Flag tone="quiet" icon={<Ban size={14} aria-hidden />}>
          Dropped
        </Flag>
      ) : null}
      {mark}
      {filled ? (
        <Flag tone="quiet" icon={<Bot size={14} aria-hidden />}>
          Filled in by the keeper
        </Flag>
      ) : null}
    </span>
  );
}

/** The open row's account of the keeper: what it did here and why, and what it was told. */
function KeeperBlocks({ read, on }: { read: CycleRead; on: string }): React.ReactElement | null {
  const acts = read.keeper.acts.filter((a) => a.on === on);
  const pins = read.keeper.pins.filter((p) => p.on === on);
  if (acts.length === 0 && pins.length === 0) return null;
  return (
    <>
      {acts.map((act) => (
        <span key={act.id} className="tug-cycle-surface-block">
          <span className="tug-cycle-surface-eyebrow">Keeper</span>
          <span className="tug-cycle-surface-line">
            {act.what}
            <span className="tug-cycle-surface-quiet">{act.when}</span>
          </span>
          <span className="tug-cycle-surface-line tug-cycle-surface-quiet">{act.why}</span>
          {act.evidence.map((source) => (
            <SourceLine key={`${source.session}-${source.turn}`} source={source} />
          ))}
        </span>
      ))}
      {pins.map((pin) => (
        <span key={pin.holds} className="tug-cycle-surface-block">
          <span className="tug-cycle-surface-eyebrow">You told the keeper</span>
          {pin.source !== undefined ? <SourceLine source={pin.source} /> : null}
          <span className="tug-cycle-surface-line tug-cycle-surface-quiet">{pin.holds}</span>
        </span>
      ))}
    </>
  );
}


/** A sketch's seal, ringed in its want's colour. */
function Seal({ letter, read }: { letter: string; read: CycleRead }): React.ReactElement {
  return <CycleSeal letter={letter} hue={read.hues.get(letter)} />;
}

/**
 * The mark between a sketch and the one that follows it, at text size: the
 * map's dotted link with its head, in the want's colour. It stands wherever
 * two seals stand side by side in a row, pointing at the follower.
 */
function FollowsLink({ hue }: { hue: number | undefined }): React.ReactElement {
  return (
    <svg className="tug-cycle-surface-follows" data-hue={hue} width={18} height={8} viewBox="0 0 18 8" aria-hidden>
      <path className="tug-cycle-surface-follows-line" d="M 1 4 L 11 4" />
      <path className="tug-cycle-surface-follows-head" d="M 17 4 L 11.5 1 L 11.5 7 Z" />
    </svg>
  );
}

/** A sketch named from another's open row. A press opens its own row. */
function SketchLink({
  word,
  sketch,
  read,
  onSketch,
}: {
  word: string;
  sketch: Sketch;
  read: CycleRead;
  onSketch: (letter: string) => void;
}): React.ReactElement {
  return (
    <button type="button" className="tug-cycle-surface-related-press" onClick={() => onSketch(sketch.letter)}>
      <span className="tug-cycle-surface-eyebrow">{word}</span>
      <Seal letter={sketch.letter} read={read} />
      <span className="tug-cycle-surface-related-want">{sketch.want}</span>
    </button>
  );
}

/** One earlier version of a sketch's text. A press opens it whole, in place. */
function VersionRow({
  version,
  n,
  open,
  onToggle,
}: {
  version: Version;
  n: number;
  open: boolean;
  onToggle: () => void;
}): React.ReactElement {
  return (
    <div className="tug-cycle-surface-related" data-open={open || undefined}>
      <button type="button" className="tug-cycle-surface-related-press" aria-expanded={open} onClick={onToggle}>
        <span className="tug-cycle-surface-eyebrow">{`Version ${n}`}</span>
        <span className="tug-cycle-surface-related-want">{version.want}</span>
        {open ? <ChevronUp size={12} aria-hidden /> : <ChevronDown size={12} aria-hidden />}
      </button>
      <span className="tug-cycle-surface-line">
        {version.source !== undefined ? (
          <>
            <SessionChip session={version.source.session} />
            <span className="tug-cycle-surface-quiet">{`#u${version.source.turn}`}</span>
          </>
        ) : null}
        <span className="tug-cycle-surface-quiet">{version.when}</span>
      </span>
      {open ? <div className="tug-cycle-surface-related-body">{recordBody(version.text)}</div> : null}
    </div>
  );
}

function SketchRow({
  sketch,
  read,
  open,
  picked,
  host,
  versionsOpen,
  onVersion,
  onSketch,
  onChoose,
}: {
  sketch: Sketch;
  read: CycleRead;
  open: boolean;
  /** Picked: selected at once, where `open` may wait for the host's beat. */
  picked: boolean;
  host: Host;
  /** The earlier versions opened whole. */
  versionsOpen: ReadonlySet<string>;
  onVersion: (id: string) => void;
  /** Open another sketch's row. */
  onSketch: (letter: string) => void;
  onChoose: (key: string) => void;
}): React.ReactElement {
  const key = sketchKey(sketch.letter);
  const versions = sketch.versions ?? [];
  const { onProposal } = React.useContext(HostPartsContext);
  const parent = read.sketches.find((s) => s.letter === sketch.follows);
  const followers = read.sketches.filter((s) => s.follows === sketch.letter);
  const proposed = sketch.standing === "proposed";
  return (
    <div className="tug-cycle-surface-asset" data-slot="cycle-surface-asset" data-asset={key} data-kind="sketch" data-chosen={picked || undefined} data-open={open || undefined}>
      <TugListRow
        variant="flush"
        density={host === "rail" ? "compact" : undefined}
        selected={picked}
        onClick={() => onChoose(key)}
      >
        <span className="tug-cycle-surface-content">
          <span className="tug-cycle-surface-title">
            <span className="tug-cycle-surface-eyebrow">Sketch</span>
            <Seal letter={sketch.letter} read={read} />
            {parent !== undefined ? (
              <>
                <span className="tug-cycle-surface-eyebrow">Follows</span>
                <Seal letter={parent.letter} read={read} />
              </>
            ) : null}
            {versions.length > 0 ? <span className="tug-cycle-surface-count">{`${versions.length + 1} versions`}</span> : null}
            {sketch.entries.length > 0 ? (
              <span className="tug-cycle-surface-title-end" data-run="">
                <CycleWaits label="Arcs" items={sketch.entries.map((n) => ({ n, met: true }))} checks={false} />
              </span>
            ) : null}
          </span>
          {open ? null : <span className="tug-cycle-surface-want">{sketch.want}</span>}
          <SketchFlags read={read} sketchKey={key} proposed={proposed} dropped={sketch.dropped === true} written={sketch.written} />
        </span>
      </TugListRow>
      {open ? (
        <div className="tug-cycle-surface-sketch-body" data-slot="cycle-surface-sketch-body">
          {recordBody(sketch.text)}
          {sketch.dropped === true ? (
            <span className="tug-cycle-surface-line tug-cycle-surface-quiet">
              Dropped. No arc will come from it unless an entry names it.
            </span>
          ) : null}
          <DropLine read={read} item={cycleDropName(sketch)} may={cycleMayDrop(sketch)} />
          {proposed && parent !== undefined ? (
            <div className="tug-cycle-surface-block">
              <span className="tug-cycle-surface-eyebrow">Proposed as a want of its own</span>
              <span className="tug-cycle-surface-line tug-cycle-surface-quiet">{sketch.proposed}</span>
              <span className="tug-cycle-surface-line">
                <TugPushButton size="2xs" subtype="text" emphasis="outlined" onClick={() => onProposal?.(sketch.letter, "own")}>
                  Make it a want of its own
                </TugPushButton>
                <TugPushButton size="2xs" subtype="text" emphasis="ghost" onClick={() => onProposal?.(sketch.letter, "follows")}>
                  {`Keep following ${parent.letter}`}
                </TugPushButton>
              </span>
            </div>
          ) : sketch.confirmed !== undefined && sketch.proposed !== undefined ? (
            <div className="tug-cycle-surface-block">
              <span className="tug-cycle-surface-eyebrow">A want of its own because</span>
              <span className="tug-cycle-surface-line">{sketch.proposed}</span>
              <span className="tug-cycle-surface-line tug-cycle-surface-quiet">{`Proposed by the model. You confirmed it, ${sketch.confirmed}.`}</span>
            </div>
          ) : null}
          {sketch.sources !== undefined && sketch.sources.length > 0 ? (
            <div className="tug-cycle-surface-block">
              <span className="tug-cycle-surface-eyebrow">Written from</span>
              {sketch.sources.map((source) => (
                <SourceLine key={`${source.session}-${source.turn}`} source={source} />
              ))}
            </div>
          ) : null}
          <KeeperBlocks read={read} on={key} />
          {parent !== undefined || followers.length > 0 ? (
            <div className="tug-cycle-surface-block">
              {parent !== undefined ? <SketchLink word="Follows" sketch={parent} read={read} onSketch={onSketch} /> : null}
              {followers.map((s) => (
                <SketchLink key={s.letter} word="Followed by" sketch={s} read={read} onSketch={onSketch} />
              ))}
            </div>
          ) : null}
          {versions.length > 0 ? (
            <div className="tug-cycle-surface-block">
              <span className="tug-cycle-surface-eyebrow">Earlier versions</span>
              {versions.map((version, i) => (
                <VersionRow
                  key={version.id}
                  version={version}
                  n={versions.length - i}
                  open={versionsOpen.has(version.id)}
                  onToggle={() => onVersion(version.id)}
                />
              ))}
            </div>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}

function EntryRow({
  entry,
  read,
  open,
  picked,
  host,
  onSketch,
  onChoose,
}: {
  entry: Entry;
  read: CycleRead;
  open: boolean;
  /** Picked: selected at once, where `open` may wait for the host's beat. */
  picked: boolean;
  host: Host;
  /** Open the row of a sketch this entry came from. */
  onSketch: (letter: string) => void;
  onChoose: (key: string) => void;
}): React.ReactElement {
  const key = entryKey(entry.n);
  const joined = new Set(read.entries.filter((e) => e.state === "joined").map((e) => e.n));
  const carried = entry.arc !== undefined && (entry.state === "running" || entry.state === "joined");
  // The sketches it came from, each as its line back to its want: the sketch
  // itself drawn full, and the ones it follows drawn quiet before it. A
  // closed row says so only when that line has more than one sketch in it.
  const chains = entry.from.map((letter) => read.chains.get(letter) ?? [letter]);
  const through = chains.some((chain) => chain.length > 1);
  const { seen, all } = React.useContext(KeeperSight);
  const { verbs, body } = React.useContext(HostPartsContext);
  // A host's own live body for the entry stands under the open row, and then
  // the row draws neither its steps nor its verbs: the body holds both.
  const live = open ? body?.(entry) : null;
  const hasLive = live !== null && live !== undefined && live !== false;
  const verbRow = open && !hasLive ? verbs?.(entry) : null;
  // Every arc opens to its steps. A running one has them on the frame; any
  // other asks for its record, which for an ended arc is its archive.
  const arcName = entry.arc ?? entry.name;
  // Asked for at the pick, so the record is usually in hand when the row opens.
  const record = useArcRead(read.projectDir, arcName, entry.arcCreated, ((open && !hasLive) || (picked && !open)) && entry.state !== "running");
  const steps = entry.state === "running" ? entry.steps : (record?.steps ?? []);
  const stale = read.keeper.stale?.ahead.includes(entry.n) ? read.keeper.stale : undefined;
  const marked = all || read.keeper.acts.some((a) => a.on === key && !seen.has(a.id));
  // What the keeper found or did here: always shown when it needs a look,
  // and in the full view otherwise.
  const marks =
    stale !== undefined || entry.unlisted === true || (marked && read.keeper.acts.some((a) => a.on === key)) ? (
      <span className="tug-cycle-surface-line tug-cycle-surface-flags">
        {stale !== undefined ? (
          <Flag tone="stale" icon={<TriangleAlert size={14} aria-hidden />}>
            {cycleStaleWord(stale)}
          </Flag>
        ) : null}
        {entry.unlisted === true ? (
          <Flag tone="quiet" icon={<ListX size={14} aria-hidden />}>
            On no list
          </Flag>
        ) : null}
        <KeeperMark read={read} on={key} />
      </span>
    ) : null;
  const from = (
    <span className="tug-cycle-surface-line">
      <span className="tug-cycle-surface-eyebrow">From</span>
      {chains.map((chain) => (
        <span key={chain.join("")} className="tug-cycle-surface-chain">
          {chain.map((letter, i) => (
            <React.Fragment key={letter}>
              {i > 0 ? <FollowsLink hue={read.hues.get(letter)} /> : null}
              <span
                role="link"
                tabIndex={0}
                className="tug-cycle-surface-seal-link"
                data-quiet={!entry.from.includes(letter) || undefined}
                onClick={(e) => {
                  e.stopPropagation();
                  onSketch(letter);
                }}
              >
                <Seal letter={letter} read={read} />
              </span>
            </React.Fragment>
          ))}
        </span>
      ))}
      {open ? (
        entry.briefPath !== undefined ? (
          <TugAtomRef entity={{ kind: "file", path: entry.briefPath }} />
        ) : (
          // A brief no longer on disk is named, and is not a link.
          <span className="tug-cycle-surface-quiet">{entry.brief}</span>
        )
      ) : null}
    </span>
  );
  const facts =
    carried || entry.session !== undefined ? (
      <span className="tug-cycle-surface-line">
        {carried ? <TugArcAtom name={entry.arc!} /> : null}
        {entry.state === "running" && entry.session !== undefined ? <SessionChip session={entry.session} /> : null}
      </span>
    ) : null;
  const waits =
    entry.state === "waiting" && entry.waits.length > 0 ? (
      <span className="tug-cycle-surface-line">
        <CycleWaits label="Waits on" items={entry.waits.map((n) => ({ n, met: joined.has(n) }))} />
      </span>
    ) : null;
  const sentence =
    entry.state === "joined"
      ? "Landed. Its rounds and commit stay on record."
      : entry.state === "dropped"
        ? "Dropped. Starting its brief again brings it back."
        : entry.state === "ready"
          ? "Ready to start: everything it waits on has landed."
          : entry.state === "waiting"
            ? "Waiting on the entries above."
            : steps.length === 0
              ? "Devising its plan. Its steps appear once the plan is written."
              : null;
  return (
    <div
      className="tug-cycle-surface-asset"
      data-slot="cycle-surface-asset"
      data-asset={key}
      data-kind="entry"
      data-state={entry.state}
      data-chosen={picked || undefined}
      data-open={open || undefined}
      // An open row still waiting on a record it asked for: its height is not
      // yet its own. A row with no arc to name asks for nothing, and waits on nothing.
      data-awaiting={(open && !hasLive && entry.state !== "running" && arcName !== undefined && record === undefined) || undefined}
    >
      <TugListRow
        variant="flush"
        density={host === "rail" ? "compact" : undefined}
        selected={picked}
        // A press on a file atom opens the file and leaves the row as it is:
        // one press, one act.
        onClick={(event) => {
          if (annotationClaimsClick(event.nativeEvent)) return;
          onChoose(key);
        }}
      >
        <span className="tug-cycle-surface-content">
          <span className="tug-cycle-surface-title">
            <span className="tug-cycle-surface-eyebrow">Arc</span>
            <span className="tug-cycle-surface-number">{entry.n}</span>
            {entry.label !== undefined ? (
              <>
                <span className="tug-cycle-surface-label">{entry.label}</span>
                <span className="tug-cycle-surface-headline tug-cycle-surface-quiet" data-slot="cycle-surface-headline">
                  {entry.title}
                </span>
              </>
            ) : (
              <span className="tug-cycle-surface-headline" data-slot="cycle-surface-headline">
                {entry.title}
              </span>
            )}
            <span className="tug-cycle-surface-title-end">
              <CycleEntryMark state={entry.state} size="row" model={entry.track} name={entry.arc ?? entry.title} />
            </span>
          </span>
          {facts !== null || waits !== null || marks !== null || through || open ? (
            <span className="tug-cycle-surface-facts">
              {facts}
              {waits}
              {marks}
              {through || open ? from : null}
              {open ? (
                <>
                  {!hasLive && sentence !== null ? (
                    <span className="tug-cycle-surface-line tug-cycle-surface-quiet">{sentence}</span>
                  ) : null}
                  {hasLive ? null : steps.length > 0 ? (
                    <span className="tug-cycle-surface-steps" data-slot="cycle-surface-steps">
                      <ArcStepItems steps={steps} live={entry.state === "running"} />
                    </span>
                  ) : entry.state === "joined" && record !== undefined ? (
                    <span className="tug-cycle-surface-line tug-cycle-surface-quiet">
                      {record.status === "absent" || record.documents.length === 0
                        ? "No documents were kept for this arc, so its steps cannot be shown."
                        : "This arc kept no step list."}
                    </span>
                  ) : null}
                  {entry.note !== undefined ? <span className="tug-cycle-surface-line tug-cycle-surface-note">{entry.note}</span> : null}
                  {stale !== undefined ? (
                    <span className="tug-cycle-surface-line tug-cycle-surface-note">
                      {`Arc ${stale.landed.join(", ")} landed on no list after this brief was last changed. The brief may need another look.`}
                    </span>
                  ) : null}
                  {entry.unlisted === true ? (
                    <span className="tug-cycle-surface-line tug-cycle-surface-quiet">No list named this arc. It is not counted in the run.</span>
                  ) : null}
                  <KeeperBlocks read={read} on={key} />
                  <DropLine read={read} item={cycleDropName(entry)} may={cycleMayDrop(entry)} />
                  {verbRow !== null && verbRow !== undefined && verbRow !== false ? (
                    // The verbs are the host's own controls. A press on one is
                    // not a press on the row.
                    <span className="tug-cycle-surface-verbs" onClick={(e) => e.stopPropagation()}>
                      {verbRow}
                    </span>
                  ) : null}
                </>
              ) : null}
            </span>
          ) : null}
        </span>
      </TugListRow>
      {hasLive ? (
        <div className="tug-cycle-surface-body" data-slot="cycle-surface-body">
          {live}
        </div>
      ) : null}
    </div>
  );
}

function Footer({
  read,
  host,
  onShow,
  onStart,
}: {
  read: CycleRead;
  host: Host;
  /** Open the rows the keeper changed and nobody has looked at. */
  onShow: (keys: readonly string[]) => void;
  onStart: ((entry: Entry) => void) | undefined;
}): React.ReactElement {
  const running = read.now;
  const ready = read.next;
  const { seen } = React.useContext(KeeperSight);
  const fresh = read.keeper.acts.filter((a) => !seen.has(a.id));
  const run = read.keeper.run;
  // The keeper speaks here only when something went wrong or something is
  // new. A cycle it tended cleanly, all of it seen, has no line.
  const trouble =
    run?.failed !== undefined
      ? `Its last run failed: ${run.failed}`
      : run !== undefined && run.rejected.length > 0
        ? `Could not make ${run.rejected.length === 1 ? "a change" : `${run.rejected.length} changes`}. ${run.rejected[0]!.what}: ${run.rejected[0]!.reason}.`
        : undefined;
  return (
    <div className="tug-cycle-surface-footer" data-slot="cycle-surface-footer" data-host={host}>
      <div className="tug-cycle-surface-footer-line" data-line="now">
        <span className="tug-cycle-surface-eyebrow tug-cycle-surface-footer-word">Now</span>
        {running !== null ? (
          <span className="tug-cycle-surface-footer-what">
            <span className="tug-cycle-surface-label">{running.label ?? running.title}</span>
            {running.track !== null ? (
              <ArcLifecycleMark model={running.track} name={running.arc ?? ""} size="row" showWord />
            ) : null}
          </span>
        ) : (
          <span className="tug-cycle-surface-quiet">
            {host === "rail" ? "The followed session runs nothing here" : "This session runs nothing here"}
          </span>
        )}
      </div>
      <div className="tug-cycle-surface-footer-line" data-line="next">
        <span className="tug-cycle-surface-eyebrow tug-cycle-surface-footer-word">Next</span>
        {ready !== null ? (
          <span className="tug-cycle-surface-footer-what">
            <span className="tug-cycle-surface-label">{ready.label ?? ready.title}</span>
            {onStart !== undefined ? (
              <TugPushButton
                size="2xs"
                subtype="text"
                emphasis="outlined"
                icon={<Play size={12} />}
                onClick={() => onStart(ready)}
              >
                Start
              </TugPushButton>
            ) : null}
          </span>
        ) : (
          <span className="tug-cycle-surface-quiet">Nothing is ready until an arc lands</span>
        )}
      </div>
      {trouble !== undefined ? (
        <div className="tug-cycle-surface-footer-line">
          <span className="tug-cycle-surface-eyebrow tug-cycle-surface-footer-word">Keeper</span>
          <span className="tug-cycle-surface-footer-what tug-cycle-surface-note">{trouble}</span>
        </div>
      ) : null}
      {fresh.length > 0 ? (
        <div className="tug-cycle-surface-footer-line">
          <span className="tug-cycle-surface-eyebrow tug-cycle-surface-footer-word">{trouble === undefined ? "Keeper" : ""}</span>
          <span className="tug-cycle-surface-footer-what">
            <span className="tug-cycle-surface-footer-told">
              {fresh.length === 1 ? fresh[0]!.what : `${fresh[0]!.what}, and ${fresh.length - 1} more`}
            </span>
            <TugPushButton size="2xs" subtype="text" emphasis="ghost" onClick={() => onShow(fresh.map((a) => a.on))}>
              Show
            </TugPushButton>
          </span>
        </div>
      ) : null}
    </div>
  );
}

const VIEW_ITEMS: TugChoiceItem[] = [
  { value: "all", label: "All" },
  { value: "pending", label: "Pending" },
  { value: "active", label: "Active" },
];

/**
 * How many lines of tiles the strip shows before it folds the rest behind a
 * count.
 */
const STRIP_LINES = 3;

/**
 * Fold the strip's tiles to `STRIP_LINES` lines, in the DOM alone ([L06]):
 * the tiles past the fold and the count that stands for them are marked
 * `data-folded`, and the count's text is how many it hides. A strip marked
 * `data-expanded` shows every tile and its count reads `Fewer`. Lines are
 * read from the tiles' own boxes, so the fold follows the width it is given.
 */
function foldStrip(live: HTMLElement): void {
  const more = live.querySelector<HTMLElement>('[data-slot="cycle-surface-more"]');
  if (more === null) return;
  const tiles = Array.from(live.querySelectorAll<HTMLElement>(".tug-cycle-surface-live-tile"));
  for (const tile of tiles) tile.removeAttribute("data-folded");
  more.setAttribute("data-folded", "");
  // The lines the tiles stand on with nothing folded: a tile starts a new
  // line when its top is at or below the bottom of the line before it.
  let lines = 0;
  let bottom = -Infinity;
  let kept = tiles.length;
  let keptBottom = Infinity;
  for (const [i, tile] of tiles.entries()) {
    const box = tile.getBoundingClientRect();
    if (box.top >= bottom - 1) {
      lines += 1;
      if (lines === STRIP_LINES + 1) {
        kept = i;
        keptBottom = bottom;
      }
      bottom = box.bottom;
    } else bottom = Math.max(bottom, box.bottom);
  }
  if (kept === tiles.length) {
    live.removeAttribute("data-expanded");
    return;
  }
  more.removeAttribute("data-folded");
  if (live.hasAttribute("data-expanded")) {
    more.textContent = "Fewer";
    more.setAttribute("aria-label", "Show fewer arcs");
    return;
  }
  const say = (): void => {
    for (const tile of tiles.slice(kept)) tile.setAttribute("data-folded", "");
    more.textContent = `+${tiles.length - kept}`;
    more.setAttribute("aria-label", `Show ${tiles.length - kept} more arcs`);
  };
  say();
  // The count takes a tile's place: give it one more until it stands on the
  // last line shown.
  while (kept > 1 && more.getBoundingClientRect().top >= keptBottom - 1) {
    kept -= 1;
    say();
  }
}

/**
 * The map of the pending and active views: the sketches the shown entries
 * came from, then each shown entry as a tile, wrapped to the host's width.
 * A running tile holds its arc's whole line and stands first; a ready or
 * waiting tile is its number alone, in its state's outline. Past
 * `STRIP_LINES` lines the rest fold behind a count, which a press unfolds.
 * What the view leaves out has no mark here.
 */
function FocusStrip({
  read,
  shown,
  chosen,
  onPress,
}: {
  read: CycleRead;
  shown: readonly Entry[];
  chosen: ReadonlySet<string>;
  onPress: (key: string) => void;
}): React.ReactElement {
  // Running first, so the fold only ever hides what is ready or waiting.
  const ordered = [...shown.filter((e) => e.state === "running"), ...shown.filter((e) => e.state !== "running")];
  const labels = new Map(read.tiles.map((t) => [t.n, t.label]));
  const liveRef = useRef<HTMLSpanElement>(null);
  const shownKey = ordered.map((e) => `${e.n}:${e.state}`).join(" ");
  useLayoutEffect(() => {
    const live = liveRef.current;
    if (live === null) return;
    foldStrip(live);
    // The fold follows the strip's width. It is idempotent, so the height
    // change it makes itself brings one more call and then rest.
    const observer = new ResizeObserver(() => foldStrip(live));
    observer.observe(live);
    return () => observer.disconnect();
  }, [shownKey]);
  const toggleFold = (event: React.MouseEvent<HTMLButtonElement>): void => {
    const live = event.currentTarget.parentElement;
    if (live === null) return;
    live.toggleAttribute("data-expanded");
    foldStrip(live);
  };
  // The sketches the shown entries came from, as the lines they stand in: a
  // sketch that follows another is drawn after it on one line, as an arc
  // row's `From` draws it, and a want of its own starts a line of its own.
  const lines = cycleSealLines(shown, read.chains);
  const wants = new Map(read.sketches.map((s) => [s.letter, s.want]));
  const { seen } = React.useContext(KeeperSight);
  return (
    <div className="tug-cycle-surface-active">
      {lines.length > 0 ? (
        <>
          <span className="tug-cycle-surface-seals">
            {lines.map((line) => (
              <span key={line.join("")} className="tug-cycle-surface-seal-line">
                {line.map((letter, i) => (
                  <React.Fragment key={letter}>
                    {i > 0 ? <FollowsLink hue={read.hues.get(letter)} /> : null}
                    <TugTooltip content={wants.get(letter) ?? `Sketch ${letter}`}>
                      <button
                        type="button"
                        className="tug-cycle-surface-seal-press"
                        data-chosen={chosen.has(sketchKey(letter)) || undefined}
                        aria-label={`Sketch ${letter}`}
                        onClick={() => onPress(sketchKey(letter))}
                      >
                        <Seal letter={letter} read={read} />
                        <span className="tug-cycle-surface-dot" data-kind={cycleDotOf(read, seen, sketchKey(letter))} aria-hidden="true" />
                      </button>
                    </TugTooltip>
                  </React.Fragment>
                ))}
              </span>
            ))}
          </span>
          <span className="tug-cycle-surface-wire" aria-hidden="true" />
        </>
      ) : null}
      {shown.length > 0 ? (
        <span ref={liveRef} className="tug-cycle-surface-live">
          {ordered.map((e) => (
            <TugTooltip key={e.n} content={labels.get(e.n) ?? e.sentence}>
              <button
                type="button"
                className="tug-cycle-surface-live-tile"
                data-entry={e.n}
                data-state={e.state}
                data-chosen={chosen.has(entryKey(e.n)) || undefined}
                aria-label={`${e.n}, ${labels.get(e.n) ?? e.sentence}`}
                onClick={() => onPress(entryKey(e.n))}
              >
                <span className="tug-cycle-surface-live-n">{e.n}</span>
                {e.state === "running" && e.track !== null ? <ArcLifecycleLine model={e.track} /> : null}
                <span className="tug-cycle-surface-dot" data-kind={cycleDotOf(read, seen, entryKey(e.n), e.n)} aria-hidden="true" />
              </button>
            </TugTooltip>
          ))}
          <button
            type="button"
            className="tug-cycle-surface-live-more"
            data-slot="cycle-surface-more"
            data-folded=""
            onClick={toggleFold}
          />
        </span>
      ) : (
        <span className="tug-cycle-surface-quiet">Nothing is running</span>
      )}
    </div>
  );
}

/**
 * Reveal one row of a surface that is not its own scroller, in the scroller
 * around it, below the surface's pinned header and map. It scrolls only as
 * far as the row needs, by the rule the shade's list follows.
 */
function revealUnderPin(surface: HTMLElement, asset: HTMLElement): void {
  let scroller = surface.parentElement;
  while (scroller !== null && !/auto|scroll/.test(getComputedStyle(scroller).overflowY)) {
    scroller = scroller.parentElement;
  }
  if (scroller === null) return;
  const pin = surface.querySelector<HTMLElement>('[data-slot="cycle-surface-pin"]');
  const held = pin?.offsetHeight ?? 0;
  // A rect is in viewport px and a scroll offset in layout px; under page
  // zoom the two differ, so the rect is read back into layout px.
  const offsetTop =
    layoutPxOf(asset.getBoundingClientRect().top - scroller.getBoundingClientRect().top) + scroller.scrollTop;
  const top =
    cycleRevealTop(scroller.scrollTop + held, scroller.clientHeight - held, offsetTop, asset.offsetHeight) - held;
  if (Math.abs(top - scroller.scrollTop) > 0.5) scroller.scrollTo({ top: Math.max(0, top), behavior: "smooth" });
}

export interface CycleSurfaceProps {
  read: CycleRead;
  host: Host;
  /** The keeper's changes someone has opened. It is the cycle's, so both hosts share it. */
  seen: ReadonlySet<string>;
  onSeen: (ids: readonly string[]) => void;
  /** Which assets show. The host keeps it, so it outlasts the cycle drawn. */
  view: CycleView;
  /** The sender the view's choice group reports as. */
  viewId: string;
  onAll: () => void;
  /** An open arc row's verbs. They are the host's, and the row only places them. */
  verbs?: (entry: CycleReadEntry) => React.ReactNode;
  /**
   * A host's own live body for an entry, standing under its open row in place
   * of the row's steps and verbs. The shade passes the arc its session holds.
   */
  body?: (entry: CycleReadEntry) => React.ReactNode;
  /** Lower the shade. The rail folds its own map and takes none. */
  onLower?: () => void;
  /** The focus seat of the header's chevron, where its host's frame gives it one. */
  lowerFocus?: { focusGroup?: string; focusOrder?: number } | null;
  /** Start the ready entry on the Next line. Absent, the line has no Start. */
  onStart?: (entry: CycleReadEntry) => void;
  /** Answer a sketch's proposal as a want of its own. */
  onProposal?: (letter: string, answer: CycleProposalAnswer) => void;
  /**
   * Drop one item: an entry by its number, a sketch by its letter. Absent,
   * no row has Drop.
   */
  onDrop?: (item: string) => void;
  /** Drop all of the cycle that has not started. Absent, the header has no Drop All. */
  onDropAll?: () => void;
  /** Shelve the cycle: out of view, with nothing dropped. Absent, the header has no Shelve. */
  onShelve?: () => void;
  /** Open the session a chip names. Absent, a chip is not pressable. */
  onOpenSession?: (session: string) => void;
  /**
   * Told of every commit a press made that changed what is open, so the host
   * can adjust its height a beat later. Absent, nothing is told.
   */
  adjust?: CycleAdjustPort;
}

/** One cycle, on either host. Only density and the fold control's verb differ. */
export function CycleSurface({
  read,
  host,
  view,
  viewId,
  seen,
  onSeen,
  onAll,
  verbs,
  body,
  onLower,
  lowerFocus,
  onStart,
  onProposal,
  onDrop,
  onDropAll,
  onShelve,
  onOpenSession,
  adjust,
}: CycleSurfaceProps): React.ReactElement {
  // Two readings of one selection. `chosen` is what the user has picked, and
  // it is what the marks and the rows' selection show, at once. `opened` is
  // what the rows draw open, and under a host that adjusts it changes only at
  // the beat's end, in the frame the host's height starts to move: a press
  // that closes one row and opens another would otherwise throw the list
  // about under the pointer a beat before its host made room for it.
  const [chosen, setChosen] = useState<ReadonlySet<string>>(NO_PICKS);
  const [opened, setOpened] = useState<ReadonlySet<string>>(NO_PICKS);
  const chosenRef = useRef<ReadonlySet<string>>(NO_PICKS);
  const [versionsOpen, setVersionsOpen] = useState<ReadonlySet<string>>(NO_PICKS);
  const [folded, setFolded] = useState(false);
  // A view holds its own rows, so a change of view closes whatever was open,
  // unless the change of view was made to open some.
  const opening = useRef<ReadonlySet<string> | null>(null);
  useEffect(() => {
    // The host held the change of view for the beat already, so the rows the
    // view opens land with it.
    const next = opening.current ?? NO_PICKS;
    chosenRef.current = next;
    setChosen(next);
    setOpened(next);
    opening.current = null;
  }, [view]);
  const all = view === "all";
  // A change of the keeper's is new until its row has been opened.
  useEffect(() => {
    const ids = read.keeper.acts.filter((a) => opened.has(a.on) && !seen.has(a.id)).map((a) => a.id);
    if (ids.length > 0) onSeen(ids);
  }, [opened, read, seen, onSeen]);
  const sight = useMemo(() => ({ seen, all }), [seen, all]);
  const hostParts = useMemo<HostParts>(
    () => ({
      ...(verbs !== undefined ? { verbs } : {}),
      ...(body !== undefined ? { body } : {}),
      ...(onOpenSession !== undefined ? { onOpenSession } : {}),
      ...(onProposal !== undefined ? { onProposal } : {}),
      ...(onDrop !== undefined ? { onDrop } : {}),
    }),
    [verbs, body, onOpenSession, onProposal, onDrop],
  );
  // The map's marks, all from the read: each want's colour, the sketch each
  // follows, and the corner dot for a change nobody has opened, a proposal
  // waiting or a brief gone stale.
  const { tiles: mapTiles, sketches: mapSketches } = useMemo(() => cycleMapMarks(read, seen), [read, seen]);
  const showChanged = (keys: readonly string[]): void => {
    const next = new Set(keys);
    if (all) pick(() => next);
    else {
      opening.current = next;
      onAll();
    }
  };
  const shown = cycleViewEntries(read.entries, view);
  // The sketches stay in every view, for the entries the view shows: the work
  // in hand is read against what it was for.
  const shownKeys = new Set(shown.map((e) => entryKey(e.n)));
  for (const e of shown) {
    for (const letter of e.from.flatMap((l) => read.chains.get(l) ?? [l])) shownKeys.add(sketchKey(letter));
  }
  // The full view holds every sketch besides: one no entry came from is on
  // the map, and its row is where it is read and dropped.
  const list = cycleListView(all ? read.keys : read.keys.filter((key) => shownKeys.has(key)), opened);
  const entryByKey = new Map(read.entries.map((e) => [entryKey(e.n), e]));
  const sketchByKey = new Map(read.sketches.map((s) => [sketchKey(s.letter), s]));
  // A press on something other than the selection that changes what is open
  // (the fold) owes the host a word once it commits.
  const adjustOwed = useRef(false);
  const rootRef = useRef<HTMLDivElement | null>(null);
  // Pick: the selection shows at once, and the rows follow, at once with no
  // adjusting host and at the beat's end under one.
  const pick = (update: (prev: ReadonlySet<string>) => ReadonlySet<string>): void => {
    const next = update(chosenRef.current);
    chosenRef.current = next;
    setChosen(next);
    if (adjust === undefined) setOpened(next);
    else adjust.hold(rootRef.current, () => setOpened(next), chosenRef);
  };
  const choose = (key: string) => pick((prev) => pressCycleRow(prev, key));
  // A press on the map opens the pressed asset and asks the list to bring it
  // into view, scrolling only as far as that needs. The scroll runs after the
  // commit, since the selection decides which rows the list holds and how
  // tall the opened one is. On the rail the scroller is the card's, around
  // the surface.
  const listRef = useRef<HTMLDivElement | null>(null);
  const scrollOwed = useRef(false);
  const pressOnMap = (key: string | null, shift: boolean): void => {
    scrollOwed.current = true;
    pick((prev) => pressCycleAsset(prev, key, shift));
  };
  const pressOnStrip = (key: string): void => {
    scrollOwed.current = true;
    choose(key);
  };
  useLayoutEffect(() => {
    // The reveal follows the commit that opened the row, which under an
    // adjusting host is the beat's end, not the press.
    if (!scrollOwed.current || opened !== chosenRef.current) return;
    scrollOwed.current = false;
    const el = listRef.current;
    if (el === null) return;
    if (host === "rail") {
      const row = list.top !== null ? el.querySelector<HTMLElement>(`[data-asset="${list.top}"]`) : null;
      if (rootRef.current !== null && row !== null) revealUnderPin(rootRef.current, row);
      return;
    }
    if (list.narrowed) {
      el.scrollTo({ top: 0 });
      return;
    }
    const asset = list.top !== null ? el.querySelector<HTMLElement>(`[data-asset="${list.top}"]`) : null;
    if (asset === null) return;
    const top = cycleRevealTop(el.scrollTop, el.clientHeight, asset.offsetTop, asset.offsetHeight);
    if (top !== el.scrollTop) el.scrollTo({ top });
  });
  // After the commit the press made, and after the reveal above, tell the host.
  useLayoutEffect(() => {
    if (!adjustOwed.current) return;
    adjustOwed.current = false;
    adjust?.press(rootRef.current);
  });
  const clearChosen = (): void => {
    if (chosenRef.current.size > 0) pick(() => NO_PICKS);
  };
  // A press on the strip's ground, off every mark, closes what is open, as a
  // press on the map's ground does.
  const pressStripGround = (event: React.MouseEvent<HTMLDivElement>): void => {
    if (event.target instanceof Element && event.target.closest("button") === null) clearChosen();
  };
  const toggleVersion = (id: string) => {
    const flip = (): void =>
      setVersionsOpen((prev) => {
        const next = new Set(prev);
        if (!next.delete(id)) next.add(id);
        return next;
      });
    if (adjust === undefined) flip();
    else adjust.hold(rootRef.current, flip, {});
  };
  // From an arc, or from a sketch, back along the lineage: the sketch's row
  // opens beside whatever is open.
  const openSketch = (letter: string) => pick((prev) => new Set([...prev, sketchKey(letter)]));
  const verb = host === "shade" ? "Lower the cycle" : folded ? "Show the map" : "Hide the map";
  // Drop All, and its confirm. What it would drop is read from the cycle as
  // it stands, so a confirm left up over a cycle that changed names the
  // cycle's items now, and one over a cycle Drop All no longer applies to is
  // gone.
  const dropAll = onDropAll !== undefined ? cycleDropAllItems(read) : null;
  const [confirmUp, setConfirmUp] = useState(false);
  const confirming = confirmUp && dropAll !== null;
  // Shelve stands where Drop All would, and gives way to its confirm.
  const shelving = onShelve !== undefined && !confirming && cycleMayShelve(read);
  // What the writer refused of the cycle itself: a Drop All or a Shelve.
  const refusal = useCycleDropRefusal(read.id, CYCLE_ITSELF);
  const pressDropAll = (): void => {
    if (!confirming) {
      setConfirmUp(true);
      return;
    }
    setConfirmUp(false);
    onDropAll?.();
  };
  // Escape takes the confirm down. While it is up it stands on the focus
  // mode stack, above the shade's own trap, so the engine's Escape ladder
  // spends the press on it and the shade stays up for the next one. It is
  // opened by a pointer and has no stops to ring, so it engages no keyboard
  // mode: stack presence alone, as the editor's context menu takes.
  useFocusTrap({ active: confirming, onEscapeDismiss: () => setConfirmUp(false), kbf: false });
  // A press on the header that is not on the confirm's own buttons.
  const pressHeader = (event: React.MouseEvent<HTMLDivElement>): void => {
    if (!confirming) return;
    if (event.target instanceof Element && event.target.closest('[data-slot="cycle-surface-drop-all"]') !== null) return;
    setConfirmUp(false);
  };
  return (
    <HostPartsContext.Provider value={hostParts}>
    <KeeperSight.Provider value={sight}>
    <div className="tug-cycle-surface" data-slot="cycle-surface" data-cycle={read.id} data-host={host} data-folded={folded || undefined} data-narrowed={list.narrowed || undefined} ref={rootRef}>
      {/* What stays put while the rows move: the header, and the map or the strip. */}
      <div className="tug-cycle-surface-pin" data-slot="cycle-surface-pin">
      <div className="tug-cycle-surface-header" data-slot="cycle-surface-header" onClick={pressHeader}>
        <div className="tug-cycle-surface-header-row">
          <span className="tug-cycle-surface-eyebrow tug-cycle-surface-kind">Cycle</span>
          <span className="tug-cycle-surface-name" data-slot="cycle-surface-name">{read.name}</span>
          <span className="tug-cycle-surface-spacer" />
          {/* Which project the cycle is in, on the host that lists cycles
              of several. It stays when the cycle is folded. */}
          {host === "rail" && read.project !== undefined ? (
            <span
              className="tug-cycle-surface-eyebrow tug-cycle-surface-project"
              data-slot="cycle-surface-project"
              title={read.project}
            >
              {read.project}
            </span>
          ) : null}
          <TugTooltip content={verb}>
            <TugPushButton
              size="xs"
              subtype="icon"
              emphasis="ghost"
              icon={host === "rail" && !folded ? <ChevronUp size={16} /> : <ChevronDown size={16} />}
              aria-label={verb}
              focusGroup={lowerFocus?.focusGroup}
              focusOrder={lowerFocus?.focusOrder}
              onClick={() => {
                if (host !== "rail") {
                  onLower?.();
                  return;
                }
                adjustOwed.current = true;
                setFolded((f) => !f);
              }}
            />
          </TugTooltip>
        </div>
        <div className="tug-cycle-surface-header-row tug-cycle-surface-header-sub">
          {confirming ? (
            <span className="tug-cycle-surface-drop-all-words" data-slot="cycle-surface-drop-all-words" role="status">
              {cycleDropAllWords(dropAll)}
            </span>
          ) : (
            <span className="tug-cycle-surface-landed" data-slot="cycle-surface-landed">{read.landedText}</span>
          )}
          {confirming ? null : <span className="tug-cycle-surface-spacer" />}
          {folded || confirming ? null : <TugChoiceGroup items={VIEW_ITEMS} value={view} senderId={viewId} size="2xs" />}
          {/* One press, and the cycle is out of view with nothing dropped. */}
          {shelving ? (
            <span className="tug-cycle-surface-shelve" data-slot="cycle-surface-shelve">
              <TugPushButton size="2xs" subtype="text" emphasis="ghost" onClick={() => onShelve?.()}>
                Shelve
              </TugPushButton>
            </span>
          ) : null}
          {/* Drop All holds its place across the two presses, so the second lands where the first did. */}
          {dropAll !== null ? (
            <span className="tug-cycle-surface-drop-all" data-slot="cycle-surface-drop-all" data-confirming={confirming || undefined}>
              <TugPushButton
                size="2xs"
                subtype="text"
                emphasis={confirming ? "outlined" : "ghost"}
                {...(confirming ? { role: "danger" } : {})}
                onClick={pressDropAll}
              >
                Drop All
              </TugPushButton>
              {confirming ? (
                <TugPushButton size="2xs" subtype="text" emphasis="ghost" onClick={() => setConfirmUp(false)}>
                  Cancel
                </TugPushButton>
              ) : null}
            </span>
          ) : null}
        </div>
        {refusal !== null ? (
          <div className="tug-cycle-surface-header-row">
            <span className="tug-cycle-surface-note" data-slot="cycle-surface-refused" role="status">
              {refusal}
            </span>
          </div>
        ) : null}
      </div>
      {folded ? (
        <div className="tug-cycle-surface-strip" data-slot="cycle-surface-strip" aria-hidden="true">
          {read.entries.map((e) => (
            <span key={e.n} data-state={e.state} />
          ))}
        </div>
      ) : (
        <>
          <div className="tug-cycle-surface-well" onClick={all ? undefined : pressStripGround}>
            {all ? (
              <CycleMap
                className="tug-cycle-surface-map"
                tiles={mapTiles}
                sketches={mapSketches}
                wrap
                size={host === "shade" ? "full" : "compact"}
                chosen={chosen}
                onPress={pressOnMap}
                onClear={clearChosen}
              />
            ) : (
              <FocusStrip read={read} shown={shown} chosen={chosen} onPress={pressOnStrip} />
            )}
          </div>
          {list.narrowed ? (
            <CycleOnlyBar className="tug-cycle-surface-only" count={opened.size} onBack={clearChosen} />
          ) : null}
        </>
      )}
      </div>
      {folded ? null : (
        <>
          <div className="tug-cycle-surface-list" data-slot="cycle-surface-list" ref={listRef}>
            {list.shown.map((key) => {
              const entry = entryByKey.get(key);
              if (entry !== undefined) {
                return (
                  <EntryRow
                    key={key}
                    entry={entry}
                    read={read}
                    open={opened.has(key)}
                    picked={chosen.has(key)}
                    host={host}
                    onSketch={openSketch}
                    onChoose={choose}
                  />
                );
              }
              const sketch = sketchByKey.get(key);
              return sketch !== undefined ? (
                <SketchRow
                  key={key}
                  sketch={sketch}
                  read={read}
                  open={opened.has(key)}
                  picked={chosen.has(key)}
                  host={host}
                  versionsOpen={versionsOpen}
                  onVersion={toggleVersion}
                  onSketch={openSketch}
                  onChoose={choose}
                />
              ) : null;
            })}
          </div>
          <Footer read={read} host={host} onShow={showChanged} onStart={onStart} />
        </>
      )}
    </div>
    </KeeperSight.Provider>
    </HostPartsContext.Provider>
  );
}
