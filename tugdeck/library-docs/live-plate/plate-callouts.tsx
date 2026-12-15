/**
 * A live plate's window with its callouts: the words in the margins either
 * side of the drawing, and a leader from each to a dot on the live part it
 * names.
 *
 * **What is React's and what is the page's.** Which callouts there are,
 * their words and their sides are structure, rendered once from the
 * description. Where each stands and where its leader runs is appearance,
 * which moves whenever the layout does, so it is written straight to the
 * DOM by one measure pass and never held in React state ([L06]); the pass
 * is armed in a layout effect, before the first paint ([L03]).
 *
 * **When it re-measures.** On any change of the window's size, a callout's
 * size or the drawing's size; on a scroll anywhere inside the window; on a
 * change to the live component's markup; on the page's resize; and once
 * the fonts have loaded. Each schedules one pass on the next frame.
 *
 * **What a reader is given.** The callout words are real text, in the
 * folio's voices, read in the margins' order. The leaders and dots are
 * decoration: drawn in front of the component, taking no pointer events so
 * the component stays pressable, and hidden from screen readers.
 *
 * **A still window.** A picture's callouts name no live part: each dot
 * stands at the callout's `at`, fractions of the picture as drawn, and the
 * words and leaders are laid exactly as a live window's are.
 *
 * **The narrow layout.** When the plate is narrow its stylesheet hides the
 * margins and shows a keyed list under the window instead, and says so on
 * `--folio-plate-layout`. The pass reads that, draws no leaders, and puts a
 * numbered dot on each part; the list carries the same numbers.
 *
 * **What is reported.** A callout that is not drawn because its part is
 * missing, its margin is full or its leader would cross another is named
 * on the console by its path in the description, once each time the set
 * changes, and its index is on the window's `data-callouts-refused`. One
 * whose part is scrolled out of view is hidden until it scrolls back.
 */

import React, { useLayoutEffect, useRef } from "react";

import {
  dotOnBox,
  layoutCallouts,
  layoutKeyed,
  pointOnPicture,
  refusalMessage,
  type CalloutMeasure,
  type CalloutRefusal,
  type MarginExtent,
  type Point,
} from "./callout-layout";
import type { CalloutSide, PlateCallout } from "./plate";

/** One pass: measure every callout and part, lay them, and write the result to the DOM. */
function measureAndPlace(frame: HTMLElement, callouts: readonly PlateCallout[], reported: { key: string }): void {
  const origin = frame.getBoundingClientRect();
  const rel = (r: DOMRect) => ({ left: r.left - origin.left, top: r.top - origin.top, width: r.width, height: r.height });
  const css = getComputedStyle(frame);
  const px = (name: string) => parseFloat(css.getPropertyValue(name)) || 0;

  const drawing = frame.querySelector<HTMLElement>(":scope > .folio-plate-drawing");
  if (!drawing) return;
  const view = rel(drawing.getBoundingClientRect());

  const margins: Partial<Record<CalloutSide, MarginExtent>> = {};
  for (const side of ["left", "right"] as const) {
    const el = frame.querySelector<HTMLElement>(`:scope > .folio-plate-margin[data-side="${side}"]`);
    if (el) {
      const r = rel(el.getBoundingClientRect());
      margins[side] = { left: r.left, right: r.left + r.width };
    }
  }

  // By description index: the margins hold the words left side first, not in index order.
  const blocks: HTMLElement[] = [];
  frame.querySelectorAll<HTMLElement>(".folio-plate-callout").forEach((el) => {
    blocks[Number(el.dataset.index)] = el;
  });
  const inView = ([x, y]: Point) => x >= view.left && x <= view.left + view.width && y >= view.top && y <= view.top + view.height;
  const picture = drawing.querySelector<HTMLImageElement>("img.folio-plate-picture");
  const pictureBox = picture ? rel(picture.getBoundingClientRect()) : null;
  const narrow = css.getPropertyValue("--folio-plate-layout").trim() === "narrow";
  const radius = (narrow ? px("--folio-plate-key-disc") : px("--folio-leader-dot")) / 2;

  /** Where the callout's part is: its dot, or why there is none. */
  const partOf = (callout: PlateCallout): CalloutMeasure["part"] => {
    if (callout.at) {
      if (!pictureBox || pictureBox.width === 0 || pictureBox.height === 0) return "hidden";
      const dot = pointOnPicture(pictureBox, callout.at);
      return inView(dot) ? dot : "hidden";
    }
    const parts = callout.slot ? drawing.querySelectorAll<HTMLElement>(`[data-slot="${CSS.escape(callout.slot)}"]`) : [];
    const part = parts[(callout.nth ?? 1) - 1];
    if (!part) return "missing";
    const box = rel(part.getBoundingClientRect());
    if (box.width + box.height === 0 || !inView([box.left + box.width / 2, box.top + box.height / 2])) return "hidden";
    return dotOnBox(box, callout.side, radius);
  };

  const measures: CalloutMeasure[] = callouts.map((callout, i) => {
    const block = blocks[i];
    const name = block.querySelector<HTMLElement>(".folio-voice-callout");
    const cap = name ? name.offsetTop + name.offsetHeight / 2 : block.offsetHeight / 2;
    return { side: callout.side, part: partOf(callout), w: block.offsetWidth, h: block.offsetHeight, cap };
  });

  const lines = frame.querySelectorAll<SVGLineElement>(".folio-plate-leaders line");
  const dots = frame.querySelectorAll<SVGCircleElement>(".folio-plate-leaders circle");
  const numbers = frame.querySelectorAll<SVGTextElement>(".folio-plate-leaders text");
  const refused = narrow
    ? placeKeyed(measures, { lines, dots, numbers, radius })
    : placeInMargins(measures, blocks, view, margins, { lines, dots, numbers, radius }, px);

  const reportable = refused.filter((r) => r.reason !== "hidden");
  const key = reportable.map((r) => `${r.index}:${r.reason}`).join(" ");
  frame.dataset.calloutsRefused = reportable.map((r) => r.index).join(" ");
  if (key !== reported.key) {
    reported.key = key;
    for (const r of reportable) {
      const message = refusalMessage(r, callouts[r.index].slot);
      if (message) console.warn(`live plate: ${message}`);
    }
  }
}

interface Marks {
  lines: NodeListOf<SVGLineElement>;
  dots: NodeListOf<SVGCircleElement>;
  numbers: NodeListOf<SVGTextElement>;
  radius: number;
}

function show(el: SVGElement | HTMLElement, shown: boolean): void {
  const display = shown ? "" : "none";
  if (el.style.display !== display) el.style.display = display;
}

/** The wide layout: words in the margins, a leader from each to its dot. */
function placeInMargins(
  measures: readonly CalloutMeasure[],
  blocks: readonly HTMLElement[],
  view: { top: number; height: number },
  margins: Partial<Record<CalloutSide, MarginExtent>>,
  marks: Marks,
  px: (name: string) => number,
): CalloutRefusal[] {
  const layout = layoutCallouts(measures, {
    margins,
    top: view.top,
    bottom: view.top + view.height,
    spacing: px("--folio-callout-spacing"),
    standoff: px("--folio-callout-standoff"),
  });

  const placed = new Map(layout.placed.map((p) => [p.index, p]));
  measures.forEach((_, i) => {
    const p = placed.get(i);
    const block = blocks[i];
    const line = marks.lines[i];
    const dot = marks.dots[i];
    show(marks.numbers[i], false);
    if (!p) {
      block.style.visibility = "hidden";
      show(line, false);
      show(dot, false);
      return;
    }
    const marginTop = `${p.top - view.top}px`;
    if (block.style.marginTop !== marginTop) block.style.marginTop = marginTop;
    block.style.visibility = "visible";
    const [[x1, y1], [x2, y2]] = p.leader;
    line.setAttribute("x1", String(x1));
    line.setAttribute("y1", String(y1));
    line.setAttribute("x2", String(x2));
    line.setAttribute("y2", String(y2));
    show(line, true);
    dot.setAttribute("cx", String(x2));
    dot.setAttribute("cy", String(y2));
    dot.setAttribute("r", String(marks.radius));
    show(dot, true);
  });
  return layout.refused;
}

/** The narrow layout: no leaders, a numbered dot on each part, the words in the list. */
function placeKeyed(measures: readonly CalloutMeasure[], marks: Marks): CalloutRefusal[] {
  const { dots, refused } = layoutKeyed(measures);
  const drawn = new Map(dots.map((d) => [d.index, d]));
  measures.forEach((_, i) => {
    const d = drawn.get(i);
    show(marks.lines[i], false);
    show(marks.dots[i], Boolean(d));
    show(marks.numbers[i], Boolean(d));
    if (!d) return;
    const [x, y] = d.at;
    marks.dots[i].setAttribute("cx", String(x));
    marks.dots[i].setAttribute("cy", String(y));
    marks.dots[i].setAttribute("r", String(marks.radius));
    marks.numbers[i].setAttribute("x", String(x));
    marks.numbers[i].setAttribute("y", String(y));
  });
  return refused;
}

/** Keeps the callouts laid while the window lives; returns the teardown. */
function watchCallouts(frame: HTMLElement, callouts: readonly PlateCallout[]): () => void {
  const reported = { key: "" };
  let frameRequest = 0;
  const schedule = () => {
    if (frameRequest !== 0) return;
    frameRequest = requestAnimationFrame(() => {
      frameRequest = 0;
      measureAndPlace(frame, callouts, reported);
    });
  };

  const resize = new ResizeObserver(schedule);
  resize.observe(frame);
  const drawing = frame.querySelector<HTMLElement>(":scope > .folio-plate-drawing");
  if (drawing) resize.observe(drawing);
  // A still picture is sized once it loads.
  const picture = drawing?.querySelector("img.folio-plate-picture");
  if (picture) resize.observe(picture);
  frame.querySelectorAll(".folio-plate-callout").forEach((el) => resize.observe(el));

  // The live component's own changes, which our writes never touch: they
  // land outside the drawing.
  const mutation = new MutationObserver(schedule);
  if (drawing) mutation.observe(drawing, { childList: true, subtree: true, attributes: true });

  frame.addEventListener("scroll", schedule, true);
  window.addEventListener("resize", schedule);
  let alive = true;
  void document.fonts?.ready.then(() => {
    if (alive) schedule();
  });

  measureAndPlace(frame, callouts, reported);
  return () => {
    alive = false;
    cancelAnimationFrame(frameRequest);
    resize.disconnect();
    mutation.disconnect();
    frame.removeEventListener("scroll", schedule, true);
    window.removeEventListener("resize", schedule);
  };
}

function CalloutWords({ callout, index }: { callout: PlateCallout; index: number }) {
  return (
    <div className="folio-plate-callout" data-index={index}>
      <span className="folio-voice-callout">{callout.name}</span>
      {callout.note ? <span className="folio-voice-callout-note">{callout.note}</span> : null}
    </div>
  );
}

/** The narrow layout's list under the window: each callout's number and words. */
function KeyList({ callouts }: { callouts: readonly PlateCallout[] }) {
  return (
    <ol className="folio-plate-key-list">
      {callouts.map((c, i) => (
        <li key={i} className="folio-plate-key-item">
          <span className="folio-plate-key-number" aria-hidden="true">
            {i + 1}
          </span>
          <span className="folio-plate-key-words">
            <span className="folio-voice-callout">{c.name}</span>
            {c.note ? <span className="folio-voice-callout-note">{c.note}</span> : null}
          </span>
        </li>
      ))}
    </ol>
  );
}

/**
 * The window: its margins of callout words, the drawing, and the leaders in
 * front; and under it the keyed list the narrow layout shows in place of
 * the margins.
 */
export function PlateWindowFrame({ callouts, children }: { callouts: readonly PlateCallout[]; children: React.ReactNode }) {
  const frameRef = useRef<HTMLDivElement>(null);
  const shape = JSON.stringify(callouts);

  useLayoutEffect(() => {
    const frame = frameRef.current;
    if (!frame || callouts.length === 0) return;
    return watchCallouts(frame, callouts);
    // The callouts are read through `shape`, so a new array with the same callouts arms nothing new.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [shape]);

  // The words stand in description order within each margin; the pass moves each to its place.
  const margin = (side: CalloutSide) => {
    const mine = callouts.map((c, i) => ({ c, i })).filter(({ c }) => c.side === side);
    if (mine.length === 0) return null;
    return (
      <div className="folio-plate-margin" data-side={side}>
        {mine.map(({ c, i }) => (
          <CalloutWords key={i} callout={c} index={i} />
        ))}
      </div>
    );
  };

  return (
    // One block, so the window and its keyed list stand in one row of the sheet.
    <div className="folio-plate-window-block">
      <div ref={frameRef} className="folio-plate-window">
        {margin("left")}
        <div className="folio-plate-drawing">{children}</div>
        {margin("right")}
        {callouts.length > 0 ? (
          <svg className="folio-plate-leaders" aria-hidden="true" focusable="false">
            {callouts.map((_, i) => (
              <line key={`line-${i}`} style={{ display: "none" }} />
            ))}
            {callouts.map((_, i) => (
              <circle key={`dot-${i}`} style={{ display: "none" }} />
            ))}
            {callouts.map((_, i) => (
              <text key={`key-${i}`} style={{ display: "none" }}>
                {i + 1}
              </text>
            ))}
          </svg>
        ) : null}
      </div>
      {callouts.length > 0 ? <KeyList callouts={callouts} /> : null}
    </div>
  );
}
