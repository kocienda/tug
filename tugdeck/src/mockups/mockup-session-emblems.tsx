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
 * The page proposes one rule, shows it on each surface that breaks it, and
 * leaves one real choice: how the shade's arc line leads. Everything earlier
 * this mockup explored (the hundred, the capsule, the tile maps, the ships) is
 * settled or shipped, and is in the git history.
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
import { markBoxForDot } from "@/components/tugways/internal/tug-progress-pulsing-dot";
import { ArcCallsign } from "@/components/arcs/arc-callsign";
import { CycleMapTileBadge, type CycleMapTileState } from "@/components/tugways/cycle-surface/cycle-map";
import { TugSeal } from "@/components/tugways/tug-seal";
import { TugSlider } from "@/components/tugways/tug-slider";
import { useResponderForm } from "@/components/tugways/use-responder-form";
import { createNumberFormatter } from "@/lib/tug-format";
import { laneCallsign, type Callsign } from "@/lib/callsign";
import { atomPillMarkVars, atomRegisterMetrics } from "@/lib/atom-register";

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

/** The session atom in a sentence, as the chip tier draws it. */
function SessionAtom({ twice }: { twice: boolean }): React.ReactElement {
  return (
    <span className="tug-session-identity" data-slot="tug-session-identity" data-tier="chip" style={atomPillMarkVars()}>
      <TugCallsign
        form="atom"
        className="session-identity-callsign"
        callsign={MARK}
        dot={
          <span className="session-identity-dot">
            <Dot size={markBoxForDot(atomRegisterMetrics().dotSize)} />
          </span>
        }
      />
      <span className="session-identity-run">
        <SessionName />
        <ArcName twice={twice} />
      </span>
    </span>
  );
}

/** The capsule a masthead or a Workspaces row leads with: the dot, then the mark. */
function Capsule({ size }: { size: 22 | 26 }): React.ReactElement {
  return <TugCallsign form="capsule" size={size} callsign={MARK} dot={<Dot size={16} />} />;
}

// ---------------------------------------------------------------------------
// The surfaces
// ---------------------------------------------------------------------------

/** The Session card's masthead row. */
function Masthead({ twice }: { twice: boolean }): React.ReactElement {
  return (
    <div className="mk-se-frame" data-width="wide">
      <TugSessionRow
        presentation="masthead"
        indicator={<Capsule size={26} />}
        indicatorFit="content"
        subAlign="title"
        name={
          <span className="mk-se-run">
            <IdentityLine dot={false} twice={twice} />
            <Track />
          </span>
        }
        description="Add video previews to the transcript, from brief…"
        activity="Reading transcript-media.tsx"
      />
    </div>
  );
}

/** A Workspaces card row. */
function WorkspacesRow({ twice }: { twice: boolean }): React.ReactElement {
  return (
    <div className="mk-se-frame" data-width="rail">
      <TugSessionRow
        indicator={<Capsule size={22} />}
        indicatorFit="content"
        subAlign="edge"
        activityLine={false}
        name={<IdentityLine dot={false} twice={false} arc={false} />}
        standing={
          <span className="mk-se-run mk-se-standing">
            <ArcName twice={twice} />
            <Track />
          </span>
        }
        description="Add video previews to the transcript, from brief…"
      />
    </div>
  );
}

/** The session atom where prose cites it. */
function AtomSentence({ twice }: { twice: boolean }): React.ReactElement {
  return (
    <p className="mk-se-sentence">
      Ask <SessionAtom twice={twice} /> to rebase once the index lands.
    </p>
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
  { surface: "Session masthead", lead: "capsule: dot + mark", after: "tug:orange-agate ^video-preview, track", change: "drop the second mark" },
  { surface: "Workspaces row", lead: "capsule: dot + mark", after: "tug:orange-agate / ^video-preview, track", change: "drop the second mark" },
  { surface: "Session atom (prose)", lead: "dot + mark in the pill", after: "tug:orange-agate ^video-preview", change: "drop the second mark" },
  { surface: "Cycle atom (prose)", lead: "emblem", after: "Video previews 0/1", change: "none" },
  { surface: "Cycles & Arcs: cycle header", lead: "emblem in its disc", after: "TUG · 0/1 over the name", change: "none (shipped)" },
  { surface: "Cycles & Arcs: arc line", lead: "number tile", after: "short title, how it stands", change: "none" },
  { surface: "Cycle:Arc shade: header", lead: "emblem in its disc", after: "TUG · 0/1 over the name : arc title", change: "the card's header, in place of the atom" },
  { surface: "Cycle:Arc shade: arc line", lead: "lane number in the header's disc", after: "tug:orange-agate ^video-preview, track", change: "one dot; the lane in a disc the same as the emblem's" },
  { surface: "Cycle map tiles", lead: "number tile with its badge", after: "nothing", change: "none: the badge stays on the map" },
];

function RuleSection(): React.ReactElement {
  return (
    <section className="mk-section">
      <h2 className="mk-section-title">The rule: one dot and one mark for each session, on every surface</h2>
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

function SessionSurfacesSection(): React.ReactElement {
  return (
    <section className="mk-section">
      <h2 className="mk-section-title">1 · Masthead, Workspaces row, session atom: the mark once</h2>
      <Pair
        today={<Masthead twice />}
        proposed={<Masthead twice={false} />}
        change="Session masthead: the capsule says lane 1; ^video-preview follows bare."
      />
      <Pair
        today={<WorkspacesRow twice />}
        proposed={<WorkspacesRow twice={false} />}
        change="Workspaces row: the standing line names the arc and its track, without repeating the mark."
      />
      <Pair
        today={<AtomSentence twice />}
        proposed={<AtomSentence twice={false} />}
        change="Session atom: one mark in the pill."
      />
    </section>
  );
}

function ShadeSection(): React.ReactElement {
  return (
    <section className="mk-section">
      <h2 className="mk-section-title">2 · The Cycle:Arc shade: one dot, one mark, the card&rsquo;s header</h2>
      <div className="mk-se-cell">
        <span className="mk-se-label">Today: two dots side by side, the lane said three times, the atom pill</span>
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
// 0 · The circles: type and badge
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
      <h2 className="mk-section-title">0 · The 28px circles: the number&rsquo;s face and size, and where the badge sits</h2>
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
      <DiscSection />
      <RuleSection />
      <SessionSurfacesSection />
      <ShadeSection />
      <SettledSection />
    </div>
  );
}

export const mockup: MockupDef = {
  name: "session-emblems",
  title: "Session Emblems",
  blurb: "Where a session's dot and mark go, and where they are said twice.",
  icon: "Anchor",
  size: {
    min: { width: 420, height: 350 },
    preferred: { width: 900, height: 760 },
  },
  component: () => <MockupSessionEmblems />,
};
