/**
 * mockup-session-emblems.tsx — where a session's marks go, and where they are
 * said twice.
 *
 * Five pieces name a session at work on an arc:
 *
 * - the **dot**: what the session is doing (working, asking, idle);
 * - the **emblem**: which cycle (a loose session wears its own);
 * - the **number**: which arc on that cycle, its lane;
 * - **`tug:orange-agate`**: the session;
 * - **`^video-preview`**: the arc.
 *
 * The emblem and the number together are the session's **mark**, drawn as
 * one stadium (`TugCallsign`). Until 2026-12-19 a surface that named a session
 * led with the mark, then named the arc with the mark again before `^name`
 * (`ArcCallsignOf`, since removed), and the Cycle:Arc shade put the map
 * tile's running dot beside the session's own dot. The rule and option A are
 * in the product now (`tuglaws/cycles.md`); the page keeps the before and
 * after.
 *
 * Since 2026-12-19 the lane's stadium encloses the dot as well as the mark,
 * in the capsule and the atom alike; the product draws it, and so does
 * every cell here.
 *
 * The question open now (2026-12-28) is that enclosure. The lane's border
 * stands so close to the dot that it caps the pulse, and in the atom it stops
 * after the number, so one session reads as two things. Section 1 proposes:
 *
 * - the pulse is not capped by its border: it travels as far as it did before
 *   the cap (1.75 times the dot's box) or as far as the sliders say;
 * - the capsule, and an atom standing alone, grow until the pulse has room;
 * - an atom in a sentence keeps its 22px, and its dot shrinks instead;
 * - the atom has one border, the lane's, round the dot, the mark and the name.
 *
 * The 28px circled numbers of a cycle map are right as they are. Everything
 * earlier this mockup explored is settled or shipped, and is in the git
 * history.
 *
 * @module mockups/mockup-session-emblems
 */

import "./mockup.css";
import "./mockup-session-emblems.css";
import "@/components/tugways/cycle-surface/cycle-rail.css";
import "@/components/tugways/cycle-surface/cycle-arc-line.css";
import "@/components/tugways/cards/session-identity.css";

import React from "react";
import { CornerDownRight } from "lucide-react";

import { TugProgressIndicator } from "@/components/tugways/tug-progress-indicator";
import { sessionSessionPhaseVisual } from "@/lib/code-session-store/session-phase-visual";
import { TugArcSigil } from "@/components/tugways/tug-arc-sigil";
import { TugCallsign } from "@/components/tugways/tug-callsign";
import { TugSessionRow } from "@/components/tugways/tug-session-row";
import { CycleNameAtom } from "@/components/tugways/cycle-surface/cycle-name-atom";
import { CycleRailEmblem } from "@/components/tugways/cycle-surface/cycle-rail-emblem";
import { markBoxForDot, sizeGeometry } from "@/components/tugways/internal/tug-progress-pulsing-dot";
import { ArcCallsign } from "@/components/arcs/arc-callsign";
import { CycleMapTileBadge, type CycleMapTileState } from "@/components/tugways/cycle-surface/cycle-map";
import { TugSeal } from "@/components/tugways/tug-seal";
import { TugSlider } from "@/components/tugways/tug-slider";
import { useResponderForm } from "@/components/tugways/use-responder-form";
import { createNumberFormatter } from "@/lib/tug-format";
import { laneCallsign, type Callsign } from "@/lib/callsign";
import { atomRegisterMetrics } from "@/lib/atom-register";

import type { MockupDef } from "./mockup-registry";
import { HeaderFitSection } from "./mockup-cycle-header-fit";

// ---------------------------------------------------------------------------
// The subject: one session, running arc 1 of the "Video previews" cycle
// ---------------------------------------------------------------------------

const CYCLE = {
  id: "5e1d0a7c",
  name: "Video previews",
  projectDir: "/Users/you/src/tug",
  emblem: "map",
  landed: 0,
  total: 1,
  stubs: 0,
  landedText: "0/1 landed",
};

const ARC = {
  n: 1,
  name: "video-preview",
  title: "Video previews in the transcript",
  stage: "Executing",
  at: 1,
  of: 6,
};

const SESSION = { project: "tug:", callsign: "orange-agate", phase: "streaming" };

const MARK: Callsign = laneCallsign(ARC.n, CYCLE.emblem);

const STEPS: readonly string[] = ["Add the video kind across all three mirrors", "Video thumbnails through QuickLook"];

// ---------------------------------------------------------------------------
// Pieces, drawn with the product's own components
// ---------------------------------------------------------------------------

/** The session's pulsing dot. */
function Dot({ size, phase = SESSION.phase }: { size: number; phase?: string }): React.ReactElement {
  return (
    <TugProgressIndicator
      variant="pulsing-dot"
      size={size}
      phase={phase}
      phaseVisual={sessionSessionPhaseVisual}
      aria-hidden
    />
  );
}

/** `tug:orange-agate`, as the line tier sets it. */
function SessionName(): React.ReactElement {
  return (
    <span className="session-identity-title">
      <span className="session-identity-project">{SESSION.project}</span>
      <span className="session-identity-name">{SESSION.callsign}</span>
    </span>
  );
}

/** `^video-preview`, with the mark before it when `twice`. */
function ArcName({ twice }: { twice: boolean }): React.ReactElement {
  return (
    <>
      {twice ? <ArcCallsign n={ARC.n} emblem={CYCLE.emblem} /> : null}
      <TugArcSigil name={ARC.name} data-slot="session-identity-arc" />
    </>
  );
}

/** The arc's track, reduced to its words: a stand-in for `ArcLifecycleMark`. */
function Track(): React.ReactElement {
  return (
    <span className="mk-se-track">
      <span className="mk-se-track-bar" aria-hidden="true">
        <span className="mk-se-track-fill" style={{ inlineSize: `${(ARC.at / ARC.of) * 100}%` }} />
      </span>
      <span>{`${ARC.stage} ${ARC.at} / ${ARC.of}`}</span>
    </span>
  );
}

/** The session's identity in a run of text, as the line tier draws it. */
function IdentityLine({ dot, twice, arc = true }: { dot: boolean; twice: boolean; arc?: boolean }): React.ReactElement {
  return (
    <span className="tug-session-identity" data-slot="tug-session-identity" data-tier="line">
      {dot ? (
        <span className="session-identity-dot">
          <Dot size={14} />
        </span>
      ) : null}
      <span className="session-identity-run">
        <SessionName />
        {arc ? <ArcName twice={twice} /> : null}
      </span>
    </span>
  );
}

/** The lane's band, in px: the border every lane-marked enclosure wears. */
const BAND = 1.5;

/** Px of air between the ring at the end of its travel and the border. */
const CLEARANCE = 2;

/** The throw a small dot had before any border capped it, as a multiple of its box. */
const ORIGINAL_SPLASH = 1.75;

/** The pulse the Proposed marks draw, as the sliders set it. */
interface Pulse {
  /** How far the ring travels, as a multiple of the dot's box. */
  splash: number;
  /** The same, for the smaller dot of an atom in a sentence. */
  inlineSplash: number;
  /** The dot's size at the top of its breath, as a multiple of its resting size. */
  swell: number;
  /** The ring's stroke, as a multiple of the resting ring's. */
  weight: number;
}

const DEFAULT_PULSE: Pulse = { splash: ORIGINAL_SPLASH, inlineSplash: 2.25, swell: 1.5, weight: 1.6 };

const PulseContext = React.createContext<Pulse>(DEFAULT_PULSE);

/** Where the dot's edge is when the ring leaves it, for a dot that swells to `swell`. */
function ringBirth(size: number, swell: number): number {
  const g = sizeGeometry(size);
  const atIgnition = (g.birth / g.ratio - g.scaleMin) / (g.scaleMax - g.scaleMin);
  return g.ratio * (g.scaleMin + (swell - g.scaleMin) * atIgnition);
}

/** Where a ring `ring` px across ends, against a border `height` px tall. */
function ringEnds(height: number, ring: number): string {
  const px = (n: number): string => `${Math.round(n * 10) / 10}px`;
  const opening = height - 2 * BAND;
  if (ring <= opening) return `${px((opening - ring) / 2)} inside the border`;
  if (ring <= height) return "on the border";
  return `${px((ring - height) / 2)} outside the border`;
}

/** The capsule's dot box, unchanged from the product. */
const CAPSULE_DOT = 16;

/** The atom's dot box where it stands alone: the product's 12px. */
const ALONE_DOT = 12;

/**
 * Px from the dot's box to the emblem. It follows the border's height and not
 * the splash, so the layout holds still while the splash slider moves.
 */
function markGap(height: number, box: number): number {
  return Math.max(0, height - 2 * (BAND + CLEARANCE) - box) / 2 + 2;
}

/** The dot, pulsing as the sliders say, with no cap from the border round it. */
function RoomyDot({ size, inline = false, phase }: { size: number; inline?: boolean; phase?: string }): React.ReactElement {
  const pulse = React.useContext(PulseContext);
  return (
    <span
      className="mk-se-roomy-dot"
      style={
        {
          "--tugx-progress-pulsing-dot-emit-reach": `${inline ? pulse.inlineSplash : pulse.splash}`,
          "--tugx-progress-pulsing-dot-dot-scale-max": `${pulse.swell}`,
          "--tugx-progress-pulsing-dot-emit-birth": `${ringBirth(size, pulse.swell)}`,
          "--tugx-progress-pulsing-dot-pulse-weight": `${pulse.weight}`,
        } as React.CSSProperties
      }
    >
      <Dot size={size} phase={phase} />
    </span>
  );
}

/** The proposed capsule: taller, round the same 16px dot box. */
function RoomyCapsule({ height, phase, callsign = MARK }: { height: number; phase?: string; callsign?: Callsign }): React.ReactElement {
  return (
    <TugCallsign
      form="capsule"
      className="mk-se-capsule"
      callsign={callsign}
      dot={<RoomyDot size={CAPSULE_DOT} phase={phase} />}
      style={{ "--mk-se-h": `${height}px`, "--mk-se-gap": `${markGap(height, CAPSULE_DOT)}px` } as React.CSSProperties}
    />
  );
}

/** The proposed atom: one border, in the lane's hue, round the dot, the mark and the name. */
function WholeAtom({
  height,
  dot,
  inline = false,
  arc = false,
  phase,
  callsign = MARK,
}: {
  height: number;
  dot: number;
  /** Whether it stands in a sentence, whose small dot has a splash of its own. */
  inline?: boolean;
  arc?: boolean;
  phase?: string;
  callsign?: Callsign;
}): React.ReactElement {
  const hue = callsign.lane?.hue;
  return (
    <span
      className="tug-session-identity mk-se-atom"
      data-slot="tug-session-identity"
      data-tier="chip"
      data-lane={hue === undefined ? undefined : ""}
      style={
        {
          "--tugx-atom-height": `${height}px`,
          "--mk-se-dot": `${dot}px`,
          "--mk-se-gap": `${markGap(height, dot)}px`,
          ...(hue === undefined ? {} : { "--mk-se-hue": `var(--tug7-element-chart-fill-normal-series${hue}-rest)` }),
        } as React.CSSProperties
      }
    >
      <TugCallsign
        form="atom"
        className="session-identity-callsign mk-se-atom-mark"
        callsign={callsign}
        dot={
          <span className="session-identity-dot">
            <RoomyDot size={dot} inline={inline} phase={phase} />
          </span>
        }
      />
      <span className="session-identity-run">
        <SessionName />
        {arc ? <ArcName twice={false} /> : null}
      </span>
    </span>
  );
}

/** The session atom as the chip tier drew it before the proposal. */
function SessionAtom({ arc = true }: { arc?: boolean }): React.ReactElement {
  return (
    <span
      className="tug-session-identity"
      data-slot="tug-session-identity"
      data-tier="chip"
      style={
        {
          // The cap the pill published until 2026-12-28.
          "--tugx-progress-pulsing-dot-emit-reach": "1.25",
          "--mk-se-hue": `var(--tug7-element-chart-fill-normal-series${MARK.lane?.hue ?? 1}-rest)`,
        } as React.CSSProperties
      }
    >
      <TugCallsign
        form="atom"
        className="mk-se-old-mark"
        callsign={MARK}
        dot={
          <span className="session-identity-dot">
            <Dot size={markBoxForDot(atomRegisterMetrics().dotSize)} />
          </span>
        }
      />
      <span className="session-identity-run">
        <SessionName />
        {arc ? <ArcName twice={false} /> : null}
      </span>
    </span>
  );
}

/** The capsule a masthead or a Workspaces row led with before the proposal: its border capped the pulse. */
function Capsule({ size }: { size: 22 | 26 }): React.ReactElement {
  return (
    <TugCallsign
      form="capsule"
      className="mk-se-capsule"
      callsign={MARK}
      dot={
        <span
          className="mk-se-roomy-dot"
          style={{ "--tugx-progress-pulsing-dot-emit-reach": size === 22 ? "0.9375" : "1.1875" } as React.CSSProperties}
        >
          <Dot size={16} />
        </span>
      }
      style={{ "--mk-se-h": `${size}px`, "--mk-se-gap": "3px" } as React.CSSProperties}
    />
  );
}

// ---------------------------------------------------------------------------
// The surfaces
// ---------------------------------------------------------------------------

/** The Session card's masthead row, led by `lead`. */
function Masthead({ lead }: { lead: React.ReactNode }): React.ReactElement {
  return (
    <div className="mk-se-frame" data-width="wide">
      <TugSessionRow
        presentation="masthead"
        indicator={lead}
        indicatorFit="content"
        subAlign="title"
        name={
          <span className="mk-se-run">
            <IdentityLine dot={false} twice={false} />
            <Track />
          </span>
        }
        description="Add video previews to the transcript, from brief…"
        activity="Reading transcript-media.tsx"
      />
    </div>
  );
}

/** A Workspaces card row, led by `lead`, whose height the row's title line takes. */
function WorkspacesRow({ lead }: { lead: React.ReactNode }): React.ReactElement {
  return (
    <div
      className="mk-se-frame"
      data-width="rail"
    >
      <TugSessionRow
        indicator={lead}
        indicatorFit="content"
        subAlign="edge"
        activityLine={false}
        name={<IdentityLine dot={false} twice={false} arc={false} />}
        standing={
          <span className="mk-se-run mk-se-standing">
            <ArcName twice={false} />
            <Track />
          </span>
        }
        description="Add video previews to the transcript, from brief…"
      />
    </div>
  );
}

/** The session atom where prose cites it, among enough text to show the leading holds. */
function AtomSentence({ atom }: { atom: React.ReactNode }): React.ReactElement {
  return (
    <p className="mk-se-sentence">
      The index is still building, so nothing can land on it yet. Ask {atom} to rebase once it does, then run the tests
      again before the join.
    </p>
  );
}

/** An opened arc's facts, where the atom stands alone on a line of its own. */
function Facts({ atom }: { atom: React.ReactNode }): React.ReactElement {
  return (
    <div className="mk-se-frame" data-width="wide">
      <dl className="mk-se-facts">
        <dt>Steps</dt>
        <dd>1 2 3 4 more after this</dd>
        <dt>Worktree</dt>
        <dd>
          <code>.tug/worktrees/video-preview</code>
        </dd>
        <dt>Session</dt>
        <dd>{atom}</dd>
      </dl>
    </div>
  );
}

// ---- The Cycle:Arc shade --------------------------------------------------

type ShadeLead = "today" | "tile" | "capsule";

/** The shade's head today: the cycle atom, a colon, the arc's short title. */
function ShadeHeadToday(): React.ReactElement {
  return (
    <div className="mk-se-shade-head" data-look="today">
      <CycleNameAtom
        id={CYCLE.id}
        name={CYCLE.name}
        projectDir={CYCLE.projectDir}
        atom={{ emblem: CYCLE.emblem, tint: null, landed: CYCLE.landed, total: CYCLE.total, stubs: CYCLE.stubs, countText: CYCLE.landedText }}
      />
      <span className="mk-se-colon">:</span>
      <span className="mk-se-shade-title">{ARC.title}</span>
    </div>
  );
}

/**
 * The shade's head as the Cycles & Arcs card now draws a cycle: the emblem in
 * its disc, then the project and count over the name. The arc in hand rides
 * the name line after a colon, quieter, as the CYCLE:ARC pair is written.
 */
function ShadeHeadDisc(): React.ReactElement {
  return (
    <div className="mk-se-shade-head" data-look="disc">
      <CycleRailEmblem read={CYCLE} />
      <span className="cycle-rail-stack">
        <span className="cycle-rail-eyebrow">
          <span className="cycle-rail-project">tug</span>
          <span className="cycle-rail-dot" aria-hidden="true">
            ·
          </span>
          <span className="cycle-rail-count">{`${CYCLE.landed}/${CYCLE.total}`}</span>
        </span>
        <span className="cycle-rail-name">
          {CYCLE.name}
          <span className="mk-se-shade-arc">{`: ${ARC.title}`}</span>
        </span>
      </span>
    </div>
  );
}

/** The map tile the line hangs from: the lane number, with its running badge when `badge`. */
function Tile({ badge }: { badge: boolean }): React.ReactElement {
  return (
    <TugCallsign
      form="compact"
      size={28}
      callsign={laneCallsign(ARC.n, null)}
      selected
      {...(badge ? { badge: <Dot size={12} /> } : {})}
    />
  );
}

/** The arc line under the shade's head. */
function ShadeLine({ lead }: { lead: ShadeLead }): React.ReactElement {
  if (lead === "tile") {
    // A: the lane number in the same 28px disc the header's emblem stands
    // in, on the same vertical, with the same 10px gap, so the line's text
    // starts where the cycle's name does.
    return (
      <div className="mk-se-shade-head mk-se-line" data-look="disc" data-state="running">
        <span className="cycle-rail-emblem mk-se-lane-disc" aria-label={`Arc ${ARC.n}`}>
          <span className="cycle-rail-emblem-glyph">{ARC.n}</span>
        </span>
        <span className="cycle-rail-stack mk-se-line-stack">
          <IdentityLine dot twice={false} />
          <Track />
        </span>
      </div>
    );
  }
  return (
    <div className="cycle-arc mk-se-line" data-host="shade" data-state="running">
      <div className="cycle-arc-line">
        <span className="cycle-arc-number">
          {lead === "capsule" ? <Capsule size={22} /> : <Tile badge={lead === "today"} />}
        </span>
        <span className="cycle-arc-head" data-stacked>
          <IdentityLine dot={lead !== "capsule"} twice={lead === "today"} />
          <span className="cycle-arc-mark" data-kind="track">
            <Track />
          </span>
        </span>
      </div>
    </div>
  );
}

/** The first steps of the open arc, as the shade lists them. */
function ShadeSteps(): React.ReactElement {
  return (
    <ol className="mk-se-steps">
      {STEPS.map((step, i) => (
        <li key={step} className="mk-se-step" data-current={i === 0 || undefined}>
          <span className="mk-se-step-mark">{i === 0 ? <Dot size={12} /> : <span className="mk-se-step-ring" />}</span>
          <span>{`${i + 1}. ${step}`}</span>
        </li>
      ))}
    </ol>
  );
}

function Shade({ lead }: { lead: ShadeLead }): React.ReactElement {
  return (
    <div className="mk-se-frame mk-se-shade" data-width="shade" data-lead={lead}>
      {lead === "today" ? <ShadeHeadToday /> : <ShadeHeadDisc />}
      <ShadeLine lead={lead} />
      <ShadeSteps />
    </div>
  );
}

// ---------------------------------------------------------------------------
// The page
// ---------------------------------------------------------------------------

/** A today / proposed pair, labelled. */
function Pair({
  today,
  proposed,
  change,
}: {
  today: React.ReactNode;
  proposed: React.ReactNode;
  change: string;
}): React.ReactElement {
  return (
    <div className="mk-se-pair">
      <div className="mk-se-cell">
        <span className="mk-se-label">Today</span>
        {today}
      </div>
      <div className="mk-se-cell">
        <span className="mk-se-label">Proposed</span>
        {proposed}
        <span className="mk-se-note">{change}</span>
      </div>
    </div>
  );
}

/** Where each piece is drawn, surface by surface, once the rule holds. */
const WHERE: readonly { surface: string; lead: string; after: string; change: string }[] = [
  { surface: "Session masthead", lead: "capsule: dot + mark", after: "tug:orange-agate ^video-preview, track", change: "the capsule grows, so the pulse has room" },
  { surface: "Workspaces row", lead: "capsule: dot + mark", after: "tug:orange-agate / ^video-preview, track", change: "the capsule grows, and the title line with it" },
  { surface: "Session atom (standing alone)", lead: "dot + mark", after: "tug:orange-agate, inside the same border", change: "one border round it all, and taller" },
  { surface: "Session atom (prose)", lead: "dot + mark", after: "tug:orange-agate ^video-preview, inside the same border", change: "one border round it all; still 22px, with a smaller dot" },
  { surface: "Cycle atom (prose)", lead: "emblem", after: "Video previews 0/1", change: "none" },
  { surface: "Cycles & Arcs: cycle header", lead: "emblem in its disc", after: "TUG · 0/1 over the name", change: "none (shipped)" },
  { surface: "Cycles & Arcs: arc line", lead: "number tile", after: "short title, how it stands", change: "none" },
  { surface: "Cycle:Arc shade: header", lead: "emblem in its disc", after: "TUG · 0/1 over the name : arc title", change: "none (shipped)" },
  { surface: "Cycle:Arc shade: arc line", lead: "lane number in the header's disc", after: "tug:orange-agate ^video-preview, track", change: "none (shipped)" },
  { surface: "Cycle map tiles", lead: "number tile with its badge", after: "nothing", change: "none: the circled numbers are right as they are" },
];

function RuleSection(): React.ReactElement {
  return (
    <section className="mk-section">
      <h2 className="mk-section-title">2 · The rule: one dot, one mark and one border for each session</h2>
      <p className="mk-se-prose">
        The <b>mark</b> is the emblem and the lane number together. Where a surface names a session, the mark leads it, with
        the dot, and <code>^video-preview</code> follows bare. Inside a cycle&rsquo;s own surface the header&rsquo;s disc says
        the emblem once, so a line needs only its number.
      </p>
      <table className="mk-se-table">
        <thead>
          <tr>
            <th>Surface</th>
            <th>Leads with</th>
            <th>Then</th>
            <th>Change</th>
          </tr>
        </thead>
        <tbody>
          {WHERE.map((row) => (
            <tr key={row.surface} data-change={row.change.startsWith("none") ? undefined : ""}>
              <td>{row.surface}</td>
              <td>{row.lead}</td>
              <td>{row.after}</td>
              <td>{row.change}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </section>
  );
}

/** The lanes and phases the proposed marks are shown in. */
const STATES: readonly { label: string; phase: string; callsign: Callsign }[] = [
  { label: "Working", phase: "streaming", callsign: MARK },
  { label: "Asking", phase: "awaiting_approval", callsign: laneCallsign(4, "anchor") },
  { label: "Ready to join", phase: "ready", callsign: laneCallsign(12, "map") },
  { label: "Idle", phase: "idle", callsign: laneCallsign(2, "anchor") },
  { label: "No arc", phase: "streaming", callsign: { ...MARK, lane: null } },
];

function EnclosureSection(): React.ReactElement {
  const [splash, setSplash] = React.useState(DEFAULT_PULSE.splash);
  const [inlineSplash, setInlineSplash] = React.useState(DEFAULT_PULSE.inlineSplash);
  const [swell, setSwell] = React.useState(DEFAULT_PULSE.swell);
  const [weight, setWeight] = React.useState(DEFAULT_PULSE.weight);
  const pulse = React.useMemo<Pulse>(() => ({ splash, inlineSplash, swell, weight }), [splash, inlineSplash, swell, weight]);
  const splashId = React.useId();
  const inlineSplashId = React.useId();
  const swellId = React.useId();
  const weightId = React.useId();
  const [masthead, setMasthead] = React.useState(32);
  const [row, setRow] = React.useState(28);
  const [alone, setAlone] = React.useState(26);
  const [inlineDot, setInlineDot] = React.useState(4);
  const mastheadId = React.useId();
  const rowId = React.useId();
  const aloneId = React.useId();
  const inlineDotId = React.useId();
  const { ResponderScope, responderRef } = useResponderForm({
    setValueNumber: {
      [splashId]: setSplash,
      [inlineSplashId]: setInlineSplash,
      [swellId]: setSwell,
      [weightId]: setWeight,
      [mastheadId]: setMasthead,
      [rowId]: setRow,
      [aloneId]: setAlone,
      [inlineDotId]: setInlineDot,
    },
  });
  const inlineHeight = atomRegisterMetrics().height;
  // A small dot is half its box.
  const inlineBox = inlineDot * 2;
  const says = (height: number, ring: number): string =>
    `${Math.round(ring * 10) / 10}px across, ending ${ringEnds(height, ring)}`;
  return (
    <PulseContext.Provider value={pulse}>
    <section className="mk-section">
      <h2 className="mk-section-title">1 · A pulse that pulses, and one border round the whole atom</h2>
      <p className="mk-se-prose">
        The sliders set every Proposed drawing below. <b>Splash</b> is how far the ring travels, as a multiple of the
        dot&rsquo;s box: {ORIGINAL_SPLASH}× is the pulse as it was before the border capped it, and today the masthead has
        1.19×. Nothing caps it here, so a large splash passes over the border.
      </p>
      <div className="mk-se-splash">
        <span className="mk-se-label">Before the cap</span>
        <span className="mk-se-label">Today, masthead</span>
        <span className="mk-se-label">Today, Workspaces</span>
        <span className="mk-se-label">Proposed, masthead</span>
        <span className="mk-se-label">Proposed, Workspaces</span>
        <Dot size={CAPSULE_DOT} />
        <Capsule size={26} />
        <Capsule size={22} />
        <RoomyCapsule height={masthead} />
        <RoomyCapsule height={row} />
      </div>
      <ResponderScope>
        <div className="mk-se-room-sliders" ref={responderRef as (el: HTMLDivElement | null) => void}>
          <TugSlider value={splash} senderId={splashId} min={1} max={3} step={0.05} label="Splash" layout="stacked" size="sm" formatter={SLIDER_TIMES} />
          <TugSlider value={inlineSplash} senderId={inlineSplashId} min={1} max={4} step={0.05} label="Splash in a sentence" layout="stacked" size="sm" formatter={SLIDER_TIMES} />
          <TugSlider value={swell} senderId={swellId} min={1} max={2} step={0.05} label="Dot swell" layout="stacked" size="sm" formatter={SLIDER_TIMES} />
          <TugSlider value={weight} senderId={weightId} min={1} max={5} step={0.1} label="Ring weight" layout="stacked" size="sm" formatter={SLIDER_TIMES} />
          <TugSlider value={masthead} senderId={mastheadId} min={26} max={36} step={1} label="Masthead capsule height" layout="stacked" size="sm" formatter={SLIDER_PX} />
          <TugSlider value={row} senderId={rowId} min={22} max={34} step={1} label="Workspaces capsule height" layout="stacked" size="sm" formatter={SLIDER_PX} />
          <TugSlider value={alone} senderId={aloneId} min={22} max={32} step={1} label="Atom height, standing alone" layout="stacked" size="sm" formatter={SLIDER_PX} />
          <TugSlider value={inlineDot} senderId={inlineDotId} min={3} max={6} step={1} label="Dot in a sentence" layout="stacked" size="sm" formatter={SLIDER_PX} />
        </div>
      </ResponderScope>
      <Pair
        today={<Masthead lead={<Capsule size={26} />} />}
        proposed={<Masthead lead={<RoomyCapsule height={masthead} />} />}
        change={`Session masthead: 26px to ${masthead}px. Ring: 19px today, now ${says(masthead, splash * CAPSULE_DOT)}.`}
      />
      <Pair
        today={<WorkspacesRow lead={<Capsule size={22} />} />}
        proposed={<WorkspacesRow lead={<RoomyCapsule height={row} />} />}
        change={`Workspaces row: 22px to ${row}px. Ring: 15px today, now ${says(row, splash * CAPSULE_DOT)}. The title line grows with the capsule.`}
      />
      <Pair
        today={<Facts atom={<SessionAtom arc={false} />} />}
        proposed={<Facts atom={<WholeAtom height={alone} dot={ALONE_DOT} />} />}
        change={`Atom standing alone: one border in the lane's color round the dot, the mark and the name. 22px to ${alone}px. Ring: 15px today, now ${says(alone, splash * ALONE_DOT)}.`}
      />
      <Pair
        today={<AtomSentence atom={<SessionAtom />} />}
        proposed={<AtomSentence atom={<WholeAtom height={inlineHeight} dot={inlineBox} inline arc />} />}
        change={`Atom in a sentence: the same one border, still ${inlineHeight}px tall. The dot goes from 6px to ${inlineDot}px. Ring: 15px today, now ${says(inlineHeight, inlineSplash * inlineBox)}.`}
      />
      <div className="mk-se-states">
        <span className="mk-se-label">Proposed, by state</span>
        <span className="mk-se-label">Capsule</span>
        <span className="mk-se-label">Atom alone</span>
        <span className="mk-se-label">Atom in a sentence</span>
        {STATES.map((s) => (
          <React.Fragment key={s.label}>
            <span className="mk-se-label">{s.label}</span>
            <RoomyCapsule height={masthead} phase={s.phase} callsign={s.callsign} />
            <WholeAtom height={alone} dot={ALONE_DOT} phase={s.phase} callsign={s.callsign} />
            <WholeAtom height={inlineHeight} dot={inlineBox} inline phase={s.phase} callsign={s.callsign} />
          </React.Fragment>
        ))}
      </div>
    </section>
    </PulseContext.Provider>
  );
}

function ShadeSection(): React.ReactElement {
  return (
    <section className="mk-section">
      <h2 className="mk-section-title">3 · The Cycle:Arc shade (A, shipped)</h2>
      <div className="mk-se-cell">
        <span className="mk-se-label">Before: two dots side by side, the lane said three times, the atom pill</span>
        <Shade lead="today" />
      </div>
      <div className="mk-se-choices">
        <div className="mk-se-cell">
          <span className="mk-se-label">A · The lane disc leads (chosen)</span>
          <Shade lead="tile" />
          <span className="mk-se-note">
            The lane number stands in the same 28px disc as the cycle&rsquo;s emblem, on the same vertical, so the arc&rsquo;s
            text and the steps hang from the column the cycle&rsquo;s name starts. The session&rsquo;s dot is the one dot, and
            the line repeats nothing the disc above says.
          </span>
        </div>
        <div className="mk-se-cell">
          <span className="mk-se-label">B · The capsule leads</span>
          <Shade lead="capsule" />
          <span className="mk-se-note">
            The line leads with the capsule the masthead and the Workspaces row wear. The same mark everywhere, but the
            emblem is said twice on the shade (disc and capsule), and the masthead right above says the same capsule.
          </span>
        </div>
      </div>
    </section>
  );
}

// ---------------------------------------------------------------------------
// 4 · The circles: type and badge
// ---------------------------------------------------------------------------

/** The marks a map holds, in the order a strip shows them. */
const DISC_MARKS: readonly (
  | { kind: "seal"; letter: string; hue: number }
  | { kind: "tile"; n: number; state: CycleMapTileState }
  | { kind: "port"; n: number }
)[] = [
  { kind: "seal", letter: "A", hue: 1 },
  { kind: "seal", letter: "G", hue: 3 },
  { kind: "tile", n: 1, state: "running" },
  { kind: "tile", n: 9, state: "ready" },
  { kind: "tile", n: 12, state: "joined" },
  { kind: "tile", n: 19, state: "running" },
  { kind: "tile", n: 88, state: "ready" },
  { kind: "tile", n: 14, state: "waiting" },
  { kind: "port", n: 19 },
];

/** One strip of the map's marks, drawn with the product's own parts. */
function DiscStrip(): React.ReactElement {
  return (
    <div className="mk-se-discs">
      {DISC_MARKS.map((mark) =>
        mark.kind === "seal" ? (
          <span key={`s${mark.letter}`} className="mk-se-disc">
            <TugSeal variant="tile" hue={mark.hue} className="cycle-map-seal-face">
              {mark.letter}
            </TugSeal>
          </span>
        ) : mark.kind === "port" ? (
          <span key={`p${mark.n}`} className="mk-se-disc">
            <span className="cycle-map-port-chip">
              <span className="cycle-map-port-arrow" aria-hidden="true">
                <CornerDownRight aria-hidden />
              </span>
              {mark.n}
            </span>
          </span>
        ) : (
          <span key={`t${mark.n}`} className="mk-se-disc">
            <TugCallsign
              form="compact"
              size={28}
              callsign={laneCallsign(mark.n, null)}
              {...(mark.state === "waiting" ? { standing: "waiting" as const } : {})}
              {...(CycleMapTileBadge({ state: mark.state }) !== null
                ? { badge: <CycleMapTileBadge state={mark.state} /> }
                : {})}
            />
          </span>
        ),
      )}
    </div>
  );
}

const DISC_FONTS: readonly { font: "plex" | "condensed"; size: 13 | 15; label: string }[] = [
  { font: "plex", size: 13, label: "Plex Sans Bold 13px (in the product now)" },
  { font: "condensed", size: 13, label: "Plex Sans Condensed Bold 13px" },
  { font: "condensed", size: 15, label: "Plex Sans Condensed Bold 15px" },
  { font: "plex", size: 15, label: "Plex Sans Bold 15px (the first cut)" },
];

const DISC_BADGES: readonly { badge: "corner" | "rim"; label: string }[] = [
  { badge: "corner", label: "Badge off the corner (now: 5px right, 6px up)" },
  { badge: "rim", label: "Badge on the rim (4px out, the first cut)" },
];

const SLIDER_PX = createNumberFormatter({ decimals: 1, grouping: false, suffix: "px" });
const SLIDER_TIMES = createNumberFormatter({ decimals: 2, grouping: false, suffix: "×" });

function DiscSection(): React.ReactElement {
  // Plex Condensed Bold, badge off the corner, tuned live: the number's
  // size and how far the badge stands right of and above the circle.
  const [type, setType] = React.useState(13);
  const [right, setRight] = React.useState(5);
  const [up, setUp] = React.useState(6);
  const typeId = React.useId();
  const rightId = React.useId();
  const upId = React.useId();
  const { ResponderScope, responderRef } = useResponderForm({
    setValueNumber: { [typeId]: setType, [rightId]: setRight, [upId]: setUp },
  });
  return (
    <section className="mk-section">
      <h2 className="mk-section-title">4 · The 28px circles: settled, and unchanged</h2>
      <ResponderScope>
        <div className="mk-se-disc-live" ref={responderRef as (el: HTMLDivElement | null) => void}>
          <span className="mk-se-label">
            Plex Sans Condensed Bold, badge off the corner: {type}px, {right}px right, {up}px up
          </span>
          <div className="mk-se-disc-sliders">
            <TugSlider value={type} senderId={typeId} min={10} max={16} step={0.5} label="Number and letter size" layout="stacked" size="sm" formatter={SLIDER_PX} />
            <TugSlider value={right} senderId={rightId} min={-2} max={14} step={1} label="Badge right of the circle" layout="stacked" size="sm" formatter={SLIDER_PX} />
            <TugSlider value={up} senderId={upId} min={-2} max={14} step={1} label="Badge above the circle" layout="stacked" size="sm" formatter={SLIDER_PX} />
          </div>
          <div
            className="mk-se-disc-cell"
            data-font="condensed"
            data-badge="live"
            style={
              {
                "--mk-se-disc-type": `${type}px`,
                "--mk-se-badge-right": `${right}px`,
                "--mk-se-badge-up": `${up}px`,
              } as React.CSSProperties
            }
          >
            <DiscStrip />
          </div>
        </div>
      </ResponderScope>
      <p className="mk-se-prose">
        Each strip is a map&rsquo;s marks as the product draws them: two sketch seals, tiles running, ready,
        joined and waiting, one and two digits, and a port. Rows change the type of every letter and number;
        columns move the badge (and the port&rsquo;s arrow, mirrored).
      </p>
      <div className="mk-se-disc-grid">
        <span />
        {DISC_BADGES.map((b) => (
          <span key={b.badge} className="mk-se-label">
            {b.label}
          </span>
        ))}
        {DISC_FONTS.map((f) => (
          <React.Fragment key={`${f.font}${f.size}`}>
            <span className="mk-se-label">{f.label}</span>
            {DISC_BADGES.map((b) => (
              <div
                key={b.badge}
                className="mk-se-disc-cell"
                data-font={f.font}
                data-badge={b.badge}
                style={{ "--mk-se-disc-type": `${f.size}px` } as React.CSSProperties}
              >
                <DiscStrip />
              </div>
            ))}
          </React.Fragment>
        ))}
      </div>
    </section>
  );
}

function SettledSection(): React.ReactElement {
  return (
    <details className="mk-se-settled">
      <summary className="mk-section-title">Settled: the cycle header fit (E, shipped)</summary>
      <HeaderFitSection />
    </details>
  );
}

function MockupSessionEmblems(): React.ReactElement {
  return (
    <div className="mk-content">
      <EnclosureSection />
      <RuleSection />
      <ShadeSection />
      <DiscSection />
      <SettledSection />
    </div>
  );
}

export const mockup: MockupDef = {
  name: "session-emblems",
  title: "Session Emblems",
  blurb: "Room for a session's pulse, and one border round its whole atom.",
  icon: "Anchor",
  size: {
    min: { width: 420, height: 350 },
    preferred: { width: 900, height: 760 },
  },
  component: () => <MockupSessionEmblems />,
};
