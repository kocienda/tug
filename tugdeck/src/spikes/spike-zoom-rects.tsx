/**
 * spike-zoom-rects.tsx — what should a zoom run be, now that the classic one
 * is built and found too slow and too coarse?
 *
 * The shipped run (`components/chrome/zoom-rects.ts`) is Apple's `ZoomRect`
 * nearly figure for figure: fourteen stepped frames, four up at once, a
 * stippled pen, 600ms, and a surface that snaps in when the last frame goes
 * out and snaps away before the first frame home is drawn. Judged on the
 * user's deck on 2026-12-09 it reads as sluggish and low in quality, and the
 * snap on dismiss reads as a fault: the wizard is gone and rectangles stand
 * where it was.
 *
 * What the run is for has not changed: it leads the eye from a small control
 * to the surface it raised, and back. So this spike sets four runs side by
 * side on one stage, each with the surface's own arrival and departure made
 * part of the motion:
 *
 *   - **Classic**: the run shipped until 2026-12-09, Apple's `ZoomRecter`
 *     ladder stretched to both ends, as the thing being left.
 *   - **Steps**: still discrete frames that stand where they are planted, so
 *     it reads as zoom rects, but fewer, spaced to settle into the
 *     destination, and each one fades up and away instead of blinking.
 *   - **Glide**: a lead rectangle that travels from box to box on an ease,
 *     with echoes behind it at falling strength. Smooth at the display's own
 *     rate, and the trail is what says "zoom rects".
 *   - **Bloom**: Glide, and the surface itself rides inside the lead
 *     rectangle, growing out of the control and shrinking back into it.
 *
 * In all but Classic the surface prefigures and dismisses: it fades up under
 * the run's tail on the way in, and fades away under the run's head on the
 * way out, with the control returning the same way. **Overlap** is how much
 * of the run that fade shares; at 0 the surface waits for the run to end,
 * which is the shipped behaviour.
 *
 * Press the pill or the `+` to present, and a button in the surface to
 * dismiss. Everything is drawn inside the stage, in its own layout pixels, so
 * the spike borrows none of the product's cross-page plumbing.
 */

import "./spike.css";
import "./spike-zoom-rects.css";

import React, { useCallback, useEffect, useId, useRef, useState } from "react";
import { Plus } from "lucide-react";

import type { SpikeDef } from "./spike-registry";
import { animate } from "@/components/tugways/tug-animator";
import { TugChoiceGroup, type TugChoiceItem } from "@/components/tugways/tug-choice-group";
import { TugPushButton } from "@/components/tugways/tug-push-button";
import { TugSlider } from "@/components/tugways/tug-slider";
import { useResponderForm } from "@/components/tugways/use-responder-form";

// ---------------------------------------------------------------------------
// The settings
// ---------------------------------------------------------------------------

type Treatment = "classic" | "steps" | "glide" | "bloom";
type Scene = "update" | "workspace";
type Pen = "stipple" | "hairline" | "ink" | "accent";
type Speed = "1" | "0.5" | "0.25";

const TREATMENTS: TugChoiceItem[] = [
  { value: "classic", label: "Classic" },
  { value: "steps", label: "Steps" },
  { value: "glide", label: "Glide" },
  { value: "bloom", label: "Bloom" },
];

const TREATMENT_BLURB: Record<Treatment, string> = {
  classic:
    "The shipped run: stepped frames that blink on and off, four up at once, bunched at the small end. The surface snaps.",
  steps:
    "Frames stand where they are planted, as the classic ones do, but there are fewer, they settle into the destination, and each fades up and away.",
  glide:
    "A lead rectangle travels from box to box on an ease, with echoes trailing it at falling strength.",
  bloom:
    "Glide, with the surface itself riding inside the lead rectangle: it grows out of the control and shrinks back into it.",
};

const SCENES: TugChoiceItem[] = [
  { value: "update", label: "Update pill" },
  { value: "workspace", label: "New workspace" },
];

const PENS: TugChoiceItem[] = [
  { value: "stipple", label: "Stipple 2px" },
  { value: "hairline", label: "Solid 1px" },
  { value: "ink", label: "Solid 2px" },
  { value: "accent", label: "Accent 1.5px" },
];

const SPEEDS: TugChoiceItem[] = [
  { value: "1", label: "1×" },
  { value: "0.5", label: "½×" },
  { value: "0.25", label: "¼×" },
];

interface Knobs {
  /** The run's length, in ms at 1×. */
  duration: number;
  /** Frames for Classic and Steps; the lead and its echoes for Glide and Bloom. */
  rects: number;
  /** The share of the run the surface's fade overlaps, in percent. */
  overlap: number;
  pen: Pen;
}

/** Where each treatment starts. Choosing a treatment resets the knobs to these. */
const DEFAULTS: Record<Treatment, Knobs> = {
  classic: { duration: 600, rects: 14, overlap: 0, pen: "stipple" },
  steps: { duration: 350, rects: 8, overlap: 40, pen: "hairline" },
  glide: { duration: 280, rects: 4, overlap: 50, pen: "hairline" },
  bloom: { duration: 300, rects: 3, overlap: 60, pen: "hairline" },
};

/** The travel easing: off quickly, a long settle into the destination. */
const EASE = "cubic-bezier(0.2, 0, 0, 1)";

/** A fade no shorter than this reads as a fade; a shorter one is a snap. */
const SNAP_MS = 1;

// ---------------------------------------------------------------------------
// Geometry, in the stage's own layout pixels
// ---------------------------------------------------------------------------

interface Box {
  readonly left: number;
  readonly top: number;
  readonly width: number;
  readonly height: number;
}

/** `el`'s box relative to `stage`, by offsets, so no transform or zoom enters it. */
function boxIn(stage: HTMLElement, el: HTMLElement): Box {
  let left = 0;
  let top = 0;
  let node: HTMLElement | null = el;
  while (node !== null && node !== stage) {
    left += node.offsetLeft;
    top += node.offsetTop;
    node = node.offsetParent as HTMLElement | null;
  }
  return { left, top, width: el.offsetWidth, height: el.offsetHeight };
}

function lerp(a: Box, b: Box, f: number): Box {
  const mix = (x: number, y: number): number => x + (y - x) * f;
  return {
    left: mix(a.left, b.left),
    top: mix(a.top, b.top),
    width: mix(a.width, b.width),
    height: mix(a.height, b.height),
  };
}

function px(box: Box): Record<string, string> {
  return {
    left: `${box.left}px`,
    top: `${box.top}px`,
    width: `${box.width}px`,
    height: `${box.height}px`,
  };
}

function makeRect(layer: HTMLElement, box: Box): HTMLDivElement {
  const el = document.createElement("div");
  el.className = "sp-zr-rect";
  Object.assign(el.style, px(box), { maskPosition: `${-box.left}px ${-box.top}px` });
  layer.appendChild(el);
  return el;
}

// ---------------------------------------------------------------------------
// The four runs. Each plants its rectangles and returns their effects.
// ---------------------------------------------------------------------------

/**
 * The classic run's ladder, as shipped until 2026-12-09: fourteen rungs at a
 * ratio of 5/6 from the small rect, stretched so the first is 0 and the last 1.
 */
function classicLadder(growing: boolean): number[] {
  const ratio = 5 / 6;
  const steps = 14;
  const floor = Math.pow(ratio, steps - 1);
  const fractions: number[] = [];
  for (let i = 0; i < steps; i += 1) {
    fractions.push((Math.pow(ratio, steps - 1 - i) - floor) / (1 - floor));
  }
  return growing ? fractions : fractions.reverse();
}

/** The classic run: its ladder, each frame on for four steps, nothing fades. */
function runClassic(layer: HTMLElement, from: Box, to: Box, ms: number, n: number): Promise<void>[] {
  const growing = to.width * to.height >= from.width * from.height;
  const small = growing ? from : to;
  const large = growing ? to : from;
  // The ladder is fourteen rungs; a different count samples it.
  const ladder = classicLadder(growing);
  const visible = 4;
  const total = (n + visible) * 2 + 1;
  const out: Promise<void>[] = [];
  for (let i = 0; i < n; i += 1) {
    const rung = n === 1 ? ladder.length - 1 : Math.round((i * (ladder.length - 1)) / (n - 1));
    const el = makeRect(layer, lerp(small, large, ladder[rung]));
    const on = (i * 2 + 0.5) / total;
    const off = on + (visible * 2) / total;
    out.push(
      animate(
        el,
        [
          { opacity: 0, offset: 0 },
          { opacity: 0, offset: on },
          { opacity: 1, offset: on },
          { opacity: 1, offset: off },
          { opacity: 0, offset: off },
          { opacity: 0, offset: 1 },
        ],
        { duration: ms, easing: "linear" },
      ).finished,
    );
  }
  return out;
}

/**
 * Steps: frames planted on an ease-out from source to destination, so they
 * crowd into the destination whichever way the run goes. Each fades up in
 * half a step, stands a step, and fades away over a step and a half, and
 * each is stronger than the one before, so the last is the surface's edge.
 */
function runSteps(layer: HTMLElement, from: Box, to: Box, ms: number, n: number): Promise<void>[] {
  const step = ms / (n + 2);
  const out: Promise<void>[] = [];
  for (let i = 0; i < n; i += 1) {
    const t = n === 1 ? 1 : i / (n - 1);
    const f = 1 - Math.pow(1 - t, 3);
    const el = makeRect(layer, lerp(from, to, f));
    const peak = 0.45 + 0.55 * t;
    out.push(
      animate(
        el,
        [
          { opacity: 0, offset: 0 },
          { opacity: peak, offset: 1 / 6 },
          { opacity: peak, offset: 1 / 2 },
          { opacity: 0, offset: 1 },
        ],
        { duration: step * 3, delay: i * step, easing: "linear" },
      ).finished,
    );
  }
  return out;
}

/** How long the lead of a trail travels, and the gap between it and each echo. */
function trailTiming(ms: number, n: number): { travel: number; stagger: number } {
  const stagger = n > 1 ? Math.min(36, (ms * 0.36) / (n - 1)) : 0;
  return { travel: ms - (n - 1) * stagger, stagger };
}

/**
 * Glide: a lead and its echoes, every one travelling the whole way on the
 * same ease, each echo a beat behind and fainter. Each fades up as it leaves
 * the source and away as it lands.
 */
function runGlide(layer: HTMLElement, from: Box, to: Box, ms: number, n: number): Promise<void>[] {
  const { travel, stagger } = trailTiming(ms, n);
  const out: Promise<void>[] = [];
  for (let k = 0; k < n; k += 1) {
    const el = makeRect(layer, from);
    const peak = Math.pow(0.6, k);
    const delay = k * stagger;
    out.push(
      animate(el, [px(from), px(to)], { duration: travel, delay, easing: EASE }).finished,
      animate(
        el,
        [
          { opacity: 0, offset: 0 },
          { opacity: peak, offset: 0.15 },
          { opacity: peak, offset: 0.6 },
          { opacity: 0, offset: 1 },
        ],
        { duration: travel, delay, easing: "linear" },
      ).finished,
    );
  }
  return out;
}

// ---------------------------------------------------------------------------
// The choreography: the run, the surface, the scrim and the control together
// ---------------------------------------------------------------------------

interface Cast {
  stage: HTMLElement;
  layer: HTMLElement;
  source: HTMLElement;
  panel: HTMLElement;
  scrim: HTMLElement;
  /** Whether the control gives way to the surface, as the update pill does. */
  sourceLeaves: boolean;
}

/** The transform that lays `panel`'s box over `over`, from its own top left. */
function rideTransform(panel: Box, over: Box): string {
  const sx = over.width / panel.width;
  const sy = over.height / panel.height;
  return `translate(${over.left - panel.left}px, ${over.top - panel.top}px) scale(${sx}, ${sy})`;
}

function play(
  cast: Cast,
  direction: "in" | "out",
  treatment: Treatment,
  knobs: Knobs,
  speed: number,
): Promise<void>[] {
  const { stage, layer, source, panel, scrim, sourceLeaves } = cast;
  const presenting = direction === "in";
  const ms = knobs.duration / speed;
  const sourceBox = boxIn(stage, source);
  const panelBox = boxIn(stage, panel);
  const from = presenting ? sourceBox : panelBox;
  const to = presenting ? panelBox : sourceBox;

  layer.replaceChildren();
  stage.dataset.pen = knobs.pen;

  const rects =
    treatment === "classic"
      ? runClassic(layer, from, to, ms, knobs.rects)
      : treatment === "steps"
        ? runSteps(layer, from, to, ms, knobs.rects)
        : runGlide(layer, from, to, ms, knobs.rects);

  // The surface's fade shares `overlap` of the run: its tail presenting, its
  // head dismissing. The control's fade takes the other end.
  const share = Math.max(SNAP_MS, (ms * knobs.overlap) / 100);
  const tail = ms - share;
  const surface = presenting ? { delay: tail, to: 1 } : { delay: 0, to: 0 };
  const control = presenting ? { delay: 0, to: 0 } : { delay: tail, to: 1 };
  const fade = (el: HTMLElement, key: string, at: { delay: number; to: number }): void => {
    animate(el, [{ opacity: 1 - at.to }, { opacity: at.to }], {
      key,
      duration: share,
      delay: at.delay,
      easing: "ease-out",
      fill: "both",
    });
  };
  fade(panel, "sp-zr-panel-fade", surface);
  fade(scrim, "sp-zr-scrim-fade", surface);
  if (sourceLeaves) fade(source, "sp-zr-source-fade", control);

  if (treatment === "bloom") {
    // The surface rides the lead: the same travel and the same ease, so it is
    // inside the lead rectangle at every frame.
    const { travel } = trailTiming(ms, knobs.rects);
    const small = rideTransform(panelBox, sourceBox);
    const rest = "translate(0px, 0px) scale(1, 1)";
    animate(panel, [{ transform: presenting ? small : rest }, { transform: presenting ? rest : small }], {
      key: "sp-zr-panel-move",
      duration: travel,
      easing: EASE,
      fill: "both",
    });
  } else if (treatment !== "classic") {
    // A small settle with the fade, so the surface arrives rather than appears.
    // Written as a ride over its own box drawn in a little, since the
    // surface's transform origin is its corner, for Bloom.
    const inset = { x: panelBox.width * 0.0175, y: panelBox.height * 0.0175 };
    const near = rideTransform(panelBox, {
      left: panelBox.left + inset.x,
      top: panelBox.top + inset.y,
      width: panelBox.width - 2 * inset.x,
      height: panelBox.height - 2 * inset.y,
    });
    const rest = "translate(0px, 0px) scale(1, 1)";
    animate(panel, [{ transform: presenting ? near : rest }, { transform: presenting ? rest : near }], {
      key: "sp-zr-panel-move",
      duration: share,
      delay: surface.delay,
      easing: "ease-out",
      fill: "both",
    });
  } else {
    // Classic moves nothing, but a pose another run left has to be undone.
    const rest = "translate(0px, 0px) scale(1, 1)";
    animate(panel, [{ transform: rest }, { transform: rest }], {
      key: "sp-zr-panel-move",
      duration: SNAP_MS,
    });
  }

  return rects;
}

// ---------------------------------------------------------------------------
// The stage
// ---------------------------------------------------------------------------

function Stage(props: {
  scene: Scene;
  onPresent: () => void;
  onDismiss: () => void;
  refs: {
    stage: React.RefObject<HTMLDivElement | null>;
    layer: React.RefObject<HTMLDivElement | null>;
    source: React.RefObject<HTMLDivElement | null>;
    panel: React.RefObject<HTMLDivElement | null>;
    scrim: React.RefObject<HTMLDivElement | null>;
  };
}): React.ReactElement {
  const { scene, onPresent, onDismiss, refs } = props;
  return (
    <div className="sp-zr-stage" data-scene={scene} data-open="false" data-pen="hairline" ref={refs.stage}>
      <div className="sp-zr-rail">
        <div className="sp-zr-rail-head">
          <span>Workspaces</span>
          {scene === "workspace" ? (
            <div className="sp-zr-plus" ref={refs.source}>
              <TugPushButton
                size="2xs"
                subtype="icon"
                emphasis="ghost"
                aria-label="New workspace"
                icon={<Plus size={12} />}
                onClick={onPresent}
              />
            </div>
          ) : null}
        </div>
        <div className="sp-zr-rail-row" data-current="true">tug</div>
        <div className="sp-zr-rail-row">liven</div>
        <div className="sp-zr-rail-row">eucit</div>
      </div>
      <div className="sp-zr-deck">
        <div className="sp-zr-card" />
        <div className="sp-zr-card" />
      </div>
      {scene === "update" ? (
        <div className="sp-zr-pill" ref={refs.source}>
          <TugPushButton size="2xs" subtype="text" emphasis="filled" role="accent" onClick={onPresent}>
            Update Available
          </TugPushButton>
        </div>
      ) : null}
      <div className="sp-zr-scrim" ref={refs.scrim} />
      <div className="sp-zr-panel" ref={refs.panel}>
        {scene === "update" ? (
          <>
            <div className="sp-zr-panel-title">Tug 0.9.12 is available</div>
            <p className="sp-zr-panel-text">
              You have 0.9.11. The update downloads in the background and installs when you
              restart.
            </p>
            <div className="sp-zr-panel-lines">
              <span />
              <span />
              <span />
            </div>
          </>
        ) : (
          <>
            <div className="sp-zr-panel-title">Name this workspace</div>
            <div className="sp-zr-panel-field">Untitled Workspace</div>
          </>
        )}
        <div className="sp-zr-panel-buttons">
          <TugPushButton size="xs" subtype="text" emphasis="ghost" onClick={onDismiss}>
            {scene === "update" ? "Later" : "Cancel"}
          </TugPushButton>
          <TugPushButton size="xs" subtype="text" emphasis="filled" role="action" onClick={onDismiss}>
            {scene === "update" ? "Install Update" : "Create"}
          </TugPushButton>
        </div>
      </div>
      <div className="sp-zr-layer" ref={refs.layer} />
    </div>
  );
}

// ---------------------------------------------------------------------------
// The spike
// ---------------------------------------------------------------------------

function SpikeZoomRects(): React.ReactElement {
  const [treatment, setTreatment] = useState<Treatment>("steps");
  const [scene, setScene] = useState<Scene>("update");
  const [knobs, setKnobs] = useState<Knobs>(DEFAULTS.steps);
  const [speed, setSpeed] = useState<Speed>("1");

  const treatmentId = useId();
  const sceneId = useId();
  const penId = useId();
  const speedId = useId();
  const durationId = useId();
  const rectsId = useId();
  const overlapId = useId();

  const { ResponderScope, responderRef } = useResponderForm({
    selectValue: {
      [treatmentId]: (v) => {
        setTreatment(v as Treatment);
        setKnobs(DEFAULTS[v as Treatment]);
      },
      [sceneId]: (v) => setScene(v as Scene),
      [penId]: (v) => setKnobs((k) => ({ ...k, pen: v as Pen })),
      [speedId]: (v) => setSpeed(v as Speed),
    },
    setValueNumber: {
      [durationId]: (v) => setKnobs((k) => ({ ...k, duration: v })),
      [rectsId]: (v) => setKnobs((k) => ({ ...k, rects: v })),
      [overlapId]: (v) => setKnobs((k) => ({ ...k, overlap: v })),
    },
  });

  const stage = useRef<HTMLDivElement | null>(null);
  const layer = useRef<HTMLDivElement | null>(null);
  const source = useRef<HTMLDivElement | null>(null);
  const panel = useRef<HTMLDivElement | null>(null);
  const scrim = useRef<HTMLDivElement | null>(null);

  // What a press plays is whatever the knobs say at the press, read through a
  // ref so the stage's handlers never change identity.
  const settings = useRef({ treatment, knobs, speed, scene });
  useEffect(() => {
    settings.current = { treatment, knobs, speed, scene };
  }, [treatment, knobs, speed, scene]);

  // Whether the surface is up is the stage's own attribute, never React
  // state ([L06]); the token keeps an older run's sweep off a newer run.
  const token = useRef(0);
  const run = useCallback((direction: "in" | "out") => {
    const els = {
      stage: stage.current,
      layer: layer.current,
      source: source.current,
      panel: panel.current,
      scrim: scrim.current,
    };
    if (!els.stage || !els.layer || !els.source || !els.panel || !els.scrim) return;
    const open = els.stage.dataset.open === "true";
    if ((direction === "in") === open) return;
    els.stage.dataset.open = direction === "in" ? "true" : "false";
    const now = settings.current;
    const mine = ++token.current;
    const effects = play(
      {
        stage: els.stage,
        layer: els.layer,
        source: els.source,
        panel: els.panel,
        scrim: els.scrim,
        sourceLeaves: now.scene === "update",
      },
      direction,
      now.treatment,
      now.knobs,
      Number(now.speed),
    );
    const sweep = els.layer;
    void Promise.allSettled(effects).then(() => {
      if (token.current === mine) sweep.replaceChildren();
    });
  }, []);

  const present = useCallback(() => run("in"), [run]);
  const dismiss = useCallback(() => run("out"), [run]);

  const trail = treatment === "glide" || treatment === "bloom";

  return (
    <ResponderScope>
      <div className="sp-content" ref={responderRef as (el: HTMLDivElement | null) => void}>
        <section className="sp-section">
          <h2 className="sp-section-title">The run</h2>
          <TugChoiceGroup items={TREATMENTS} value={treatment} senderId={treatmentId} size="sm" />
          <p className="sp-zr-caption">{TREATMENT_BLURB[treatment]}</p>
        </section>

        <section className="sp-section">
          <h2 className="sp-section-title">The stage</h2>
          <div className="sp-zr-bar">
            <TugChoiceGroup items={SCENES} value={scene} senderId={sceneId} size="sm" />
            <TugChoiceGroup items={SPEEDS} value={speed} senderId={speedId} size="sm" />
            <TugPushButton size="sm" subtype="text" emphasis="outlined" onClick={present}>
              Present
            </TugPushButton>
            <TugPushButton size="sm" subtype="text" emphasis="outlined" onClick={dismiss}>
              Dismiss
            </TugPushButton>
          </div>
          {/* Keyed by scene: a fresh stage carries no pose from the last one. */}
          <Stage
            key={scene}
            scene={scene}
            onPresent={present}
            onDismiss={dismiss}
            refs={{ stage, layer, source, panel, scrim }}
          />
        </section>

        <section className="sp-section">
          <h2 className="sp-section-title">Tune</h2>
          <div className="sp-zr-tuner">
            <TugSlider
              label="Length (ms)"
              senderId={durationId}
              value={knobs.duration}
              min={120}
              max={700}
              step={10}
              size="sm"
            />
            <TugSlider
              label={trail ? "Lead and echoes" : "Frames"}
              senderId={rectsId}
              value={knobs.rects}
              min={1}
              max={14}
              step={1}
              size="sm"
            />
            <TugSlider
              label="Overlap (%)"
              senderId={overlapId}
              value={knobs.overlap}
              min={0}
              max={100}
              step={5}
              size="sm"
            />
            <TugChoiceGroup items={PENS} value={knobs.pen} senderId={penId} size="sm" />
          </div>
        </section>
      </div>
    </ResponderScope>
  );
}

export const spike: SpikeDef = {
  name: "zoom-rects",
  title: "Zoom Rects",
  blurb:
    "What should a zoom run be, now that the classic one reads as slow and coarse, and how should the surface arrive and leave with it?",
  icon: "Scan",
  size: {
    min: { width: 560, height: 520 },
    preferred: { width: 760, height: 820 },
  },
  component: () => <SpikeZoomRects />,
};
