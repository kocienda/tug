/**
 * spike-connection-pill.tsx — what should the deck show when it loses tugcast,
 * and how does that end?
 *
 * The connection banner ships as a full-width caution strip drawn by the shell
 * page, which every card's web view now stands above: what the user sees is a
 * yellow sliver flashing in the gaps between cards. The sketch moves it to the
 * overlay page (above every card, on its own connection) as a pill at the
 * window's top centre, the update pill's anchor, that changes its one sentence
 * in place:
 *
 *   grace         — lost, nothing shown for 2 s; a blip that heals here never draws
 *   reconnecting  — "Reconnecting to Tug's server", the next try's countdown, Try Now
 *   restoring     — the socket is back but cards are rebuilding; says so when the
 *                   server restarted (ServerIdentity tells the two apart)
 *   back          — "Reconnected", about 1.5 s, then fades
 *   not answering — after 30 s of tries; stronger words, Try Now kept
 *
 * Two treatments are compared: A paints the pill in the state's tone (the
 * update pill's filled pair, per tone); B is a quiet raised pill whose glyph
 * alone carries the tone. The stage plays the timelines with their real
 * timings (the long outage compressed), over mock cards pinned to the top edge
 * so the pill is seen covering them, as it will in the overlay.
 *
 * Nothing here ships. The in-pill Try Now is the update pill's bare-button
 * idiom, because that is the pill this one would sit beside.
 *
 * @module spikes/spike-connection-pill
 */

import "./spike.css";
import "./spike-connection-pill.css";

import React, { useEffect, useId, useRef, useState } from "react";
import { Check, CircleAlert } from "lucide-react";

import type { SpikeDef } from "./spike-registry";
import { TugChoiceGroup, type TugChoiceItem } from "@/components/tugways/tug-choice-group";
import { TugLabel } from "@/components/tugways/tug-label";
import { TugProgressIndicator } from "@/components/tugways/tug-progress-indicator";
import { TugPushButton } from "@/components/tugways/tug-push-button";
import { TugTooltip } from "@/components/tugways/tug-tooltip";
import { useResponderForm } from "@/components/tugways/use-responder-form";

// ---- The model ----

type Phase = "connected" | "grace" | "reconnecting" | "restoring" | "back" | "fading" | "stuck";
type ShownPhase = "reconnecting" | "restoring" | "back" | "stuck";
type Treatment = "toned" | "quiet";
type Server = "restarted" | "dropped";

interface Frame {
  phase: Phase;
  /** Seconds to the next try while reconnecting; 0 is a try in flight. */
  countdown: number;
}

/** One step of a timeline: at `at` ms after the start, the pill reads `frame`. */
interface Step extends Frame {
  at: number;
  note: string;
}

const REASON = "The connection closed (1006: abnormal closure).";

function step(at: number, phase: Phase, countdown: number, note: string): Step {
  return { at, phase, countdown, note };
}

/** A drop that outlasts the grace: two tries, then the restore, then back. */
const DROP: readonly Step[] = [
  step(0, "grace", 0, "Socket closed. Grace: nothing is shown yet."),
  step(2000, "reconnecting", 2, "2 s passed: the pill appears, counting to the next try."),
  step(3000, "reconnecting", 1, "Counting down."),
  step(4000, "reconnecting", 0, "Trying now."),
  step(4600, "reconnecting", 3, "That try failed; backing off."),
  step(5600, "reconnecting", 2, "Counting down."),
  step(6600, "reconnecting", 1, "Counting down."),
  step(7600, "reconnecting", 0, "Trying now."),
  step(8100, "restoring", 0, "Socket open. Cards are rebuilding; the pill stays."),
  step(9900, "back", 0, "Restore settled: Reconnected."),
  step(11400, "fading", 0, "Fading."),
  step(12000, "connected", 0, "Connected. Nothing shown."),
];

/** A blip that heals inside the grace: nothing is ever drawn. */
const BLIP: readonly Step[] = [
  step(0, "grace", 0, "Socket closed. Grace: nothing is shown yet."),
  step(1200, "connected", 0, "Healed inside the grace. Nothing was ever drawn."),
];

/** A long outage, its 30 s compressed to 6 s, ending in Try Now. */
const OUTAGE: readonly Step[] = [
  step(0, "grace", 0, "Socket closed. Grace: nothing is shown yet."),
  step(2000, "reconnecting", 2, "The pill appears."),
  step(3000, "reconnecting", 1, "Counting down."),
  step(4000, "reconnecting", 0, "Trying now."),
  step(4600, "reconnecting", 4, "Failed; backing off (the next 30 s compressed)."),
  step(6000, "reconnecting", 0, "Trying now."),
  step(6600, "reconnecting", 8, "Failed; backing off."),
  step(8000, "stuck", 0, "30 s of tries: not answering. Press Try Now in the pill."),
];

/** What Try Now plays from the stuck state: one try that lands. */
const TRY_NOW: readonly Step[] = [
  step(0, "reconnecting", 0, "Try Now pressed: trying now."),
  step(700, "restoring", 0, "Socket open. Cards are rebuilding."),
  step(2500, "back", 0, "Restore settled: Reconnected."),
  step(4000, "fading", 0, "Fading."),
  step(4600, "connected", 0, "Connected. Nothing shown."),
];

// ---- The pill ----

function sentence(phase: ShownPhase, countdown: number, server: Server): string {
  switch (phase) {
    case "reconnecting":
      return countdown > 0
        ? `Reconnecting to Tug's server · next try in ${countdown}s`
        : "Reconnecting to Tug's server…";
    case "restoring":
      return server === "restarted"
        ? "Tug's server restarted · restoring your sessions…"
        : "Restoring your sessions…";
    case "back":
      return "Reconnected";
    case "stuck":
      return "Tug's server isn't answering";
  }
}

function Glyph({ phase, treatment }: { phase: ShownPhase; treatment: Treatment }): React.ReactElement {
  // On a filled tone the spinner takes the pill's own ink.
  const inked = treatment === "toned";
  switch (phase) {
    case "reconnecting":
      return <TugProgressIndicator variant="spinner" state="running" tone={inked ? "inherit" : "caution"} size={12} />;
    case "restoring":
      return <TugProgressIndicator variant="spinner" state="running" tone={inked ? "inherit" : "action"} size={12} />;
    case "back":
      return <Check size={13} />;
    case "stuck":
      return <CircleAlert size={13} />;
  }
}

interface PillProps {
  phase: ShownPhase;
  countdown: number;
  server: Server;
  treatment: Treatment;
  fading?: boolean;
  onTryNow?: () => void;
}

function ConnectionPill({ phase, countdown, server, treatment, fading, onTryNow }: PillProps): React.ReactElement {
  const offersTry = phase === "stuck" || (phase === "reconnecting" && countdown > 0);
  return (
    <div
      className="sp-cp-pill"
      data-treatment={treatment}
      data-phase={phase}
      data-fading={fading ? "" : undefined}
      role="status"
      aria-live="polite"
    >
      <span className="sp-cp-glyph">
        <Glyph phase={phase} treatment={treatment} />
      </span>
      <TugTooltip content={REASON}>
        <span className="sp-cp-text">{sentence(phase, countdown, server)}</span>
      </TugTooltip>
      {offersTry ? (
        <button type="button" className="sp-cp-try" onClick={onTryNow}>
          Try Now
        </button>
      ) : null}
    </div>
  );
}

// ---- The stage ----

/** Mock cards pinned to the top edge, so the pill is seen standing over them. */
function MockDeck({ children }: { children: React.ReactNode }): React.ReactElement {
  return (
    <div className="sp-cp-stage">
      <div className="sp-cp-card" style={{ left: 6, width: "54%" }}>
        <div className="sp-cp-card-bar">nat-memory/holy-coach</div>
        <div className="sp-cp-card-body">Plan, review, and build vector indexes…</div>
      </div>
      <div className="sp-cp-card" style={{ right: 6, width: "40%" }}>
        <div className="sp-cp-card-bar">Settings</div>
        <div className="sp-cp-card-body">IBM Plex Mono · 13px</div>
      </div>
      <div className="sp-cp-overlay">{children}</div>
    </div>
  );
}

const TREATMENTS: TugChoiceItem[] = [
  { value: "toned", label: "A · Toned fill" },
  { value: "quiet", label: "B · Quiet, toned glyph" },
];

const SERVERS: TugChoiceItem[] = [
  { value: "restarted", label: "Server restarted" },
  { value: "dropped", label: "Socket dropped" },
];

const SHOWN: readonly ShownPhase[] = ["reconnecting", "restoring", "back", "stuck"];

const SHOWN_LABEL: Record<ShownPhase, string> = {
  reconnecting: "Reconnecting",
  restoring: "Restoring",
  back: "Back",
  stuck: "Not answering",
};

const IDLE: Frame & { note: string } = { phase: "connected", countdown: 0, note: "Connected. Press a timeline to play it." };

function SpikeConnectionPill(): React.ReactElement {
  const [treatment, setTreatment] = useState<Treatment>("toned");
  const [server, setServer] = useState<Server>("restarted");
  const [frame, setFrame] = useState<Frame & { note: string }>(IDLE);
  const [elapsed, setElapsed] = useState<number | null>(null);
  const timers = useRef<number[]>([]);
  const treatmentId = useId();
  const serverId = useId();
  const { ResponderScope, responderRef } = useResponderForm({
    selectValue: {
      [treatmentId]: (v) => setTreatment(v as Treatment),
      [serverId]: (v) => setServer(v as Server),
    },
  });

  const stop = () => {
    for (const t of timers.current) window.clearTimeout(t);
    timers.current = [];
  };
  useEffect(() => stop, []);

  const play = (steps: readonly Step[]) => {
    stop();
    for (const s of steps) {
      timers.current.push(
        window.setTimeout(() => {
          setFrame({ phase: s.phase, countdown: s.countdown, note: s.note });
          setElapsed(s.at);
        }, s.at),
      );
    }
  };

  const reset = () => {
    stop();
    setFrame(IDLE);
    setElapsed(null);
  };

  const shown: ShownPhase | null =
    frame.phase === "connected" || frame.phase === "grace"
      ? null
      : frame.phase === "fading"
        ? "back"
        : frame.phase;

  return (
    <ResponderScope>
      <div className="sp-content" ref={responderRef as (el: HTMLDivElement | null) => void}>
        <section className="sp-section">
          <h2 className="sp-section-title">The pill over the cards, played on its real timings</h2>
          <div className="sp-cp-controls">
            <TugChoiceGroup items={TREATMENTS} value={treatment} senderId={treatmentId} size="sm" />
            <TugChoiceGroup items={SERVERS} value={server} senderId={serverId} size="sm" />
          </div>
          <div className="sp-cp-controls">
            <TugPushButton size="sm" onClick={() => play(DROP)}>Play a drop</TugPushButton>
            <TugPushButton size="sm" onClick={() => play(BLIP)}>Play a blip</TugPushButton>
            <TugPushButton size="sm" onClick={() => play(OUTAGE)}>Play a long outage</TugPushButton>
            <TugPushButton size="sm" emphasis="ghost" onClick={reset}>Reset</TugPushButton>
          </div>
          <MockDeck>
            {shown !== null ? (
              <ConnectionPill
                phase={shown}
                countdown={frame.countdown}
                server={server}
                treatment={treatment}
                fading={frame.phase === "fading"}
                onTryNow={() => play(TRY_NOW)}
              />
            ) : null}
          </MockDeck>
          <p className="sp-cp-note">
            <TugLabel size="2xs" emphasis="calm">
              {elapsed === null ? "—" : `${(elapsed / 1000).toFixed(1)} s`}
            </TugLabel>{" "}
            <span className="sp-cp-phase">{frame.phase}</span> · {frame.note}
          </p>
        </section>

        <section className="sp-section">
          <h2 className="sp-section-title">Every state, both treatments</h2>
          <p className="sp-cp-note">Hover a sentence for the close reason, which moves out of the line into the tooltip.</p>
          <div className="sp-cp-grid">
            <span />
            <TugLabel size="2xs" emphasis="calm">A · Toned fill</TugLabel>
            <TugLabel size="2xs" emphasis="calm">B · Quiet, toned glyph</TugLabel>
            {SHOWN.map((phase) => (
              <React.Fragment key={phase}>
                <TugLabel size="2xs" emphasis="calm">{SHOWN_LABEL[phase]}</TugLabel>
                <div className="sp-cp-strip">
                  <ConnectionPill phase={phase} countdown={4} server={server} treatment="toned" />
                </div>
                <div className="sp-cp-strip">
                  <ConnectionPill phase={phase} countdown={4} server={server} treatment="quiet" />
                </div>
              </React.Fragment>
            ))}
          </div>
        </section>
      </div>
    </ResponderScope>
  );
}

export const spike: SpikeDef = {
  name: "connection-pill",
  title: "Connection Pill",
  blurb: "What the deck shows when it loses tugcast, above every card, and how that ends",
  icon: "WifiOff",
  size: {
    min: { width: 560, height: 480 },
    preferred: { width: 820, height: 720 },
  },
  component: () => <SpikeConnectionPill />,
};
