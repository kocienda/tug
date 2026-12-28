/**
 * mockup-cycle-header-fit.tsx — the cycle header on the Cycles & Arcs card,
 * against the names real cycles carry, at the widths a sidebar card is drawn.
 *
 * Today's header is one line: the tally, then `project:name`, then `…`. A
 * long name, a long project or a three-digit count overruns it, and the
 * project is cut to `t…` before the name is. Each row here draws the same
 * real-world cycles one way, at two card widths, so the cut is seen where it
 * happens.
 *
 * The samples are the user's own cycles (liven, tug, buckaroo), plus one
 * project and one name longer than any yet, and a cycle whose count runs to
 * three digits.
 *
 * Exported for `mockup-session-emblems.tsx`, which draws {@link HeaderFitSection}
 * first, and for `mockup-cycle-shelf.tsx`, which lists the same cycles shelved.
 */

import "./mockup-cycle-header-fit.css";

import React from "react";
import { MoreHorizontal } from "lucide-react";

import { TugAccordion, TugAccordionItem } from "@/components/tugways/tug-accordion";
import { cycleCountText } from "@/components/tugways/cards/session-cycle-shade-model";
import { CycleRailEmblem } from "@/components/tugways/cycle-surface/cycle-rail-emblem";
import "@/components/tugways/cycle-surface/cycle-rail.css";
import "@/components/tugways/cycle-surface/cycle-surface.css";
import { emblemById, emblemTint } from "@/lib/emblems";

/** One real-world cycle, as the header reads it. */
export interface FitCycle {
  id: string;
  project: string;
  name: string;
  emblem: string;
  tint: number | null;
  landed: number;
  total: number;
  stubs: number;
}

/** The cycles the header is tried against. */
export const FIT_CYCLES: readonly FitCycle[] = [
  { id: "c0000001", project: "liven", name: "Material patterns", emblem: "bulb", tint: null, landed: 2, total: 3, stubs: 0 },
  { id: "c0000002", project: "tug", name: "Small-screen fit", emblem: "rose", tint: null, landed: 0, total: 1, stubs: 0 },
  { id: "c0000003", project: "tug", name: "Component library showcase", emblem: "sun", tint: null, landed: 8, total: 10, stubs: 1 },
  { id: "c0000004", project: "buckaroo", name: "Tested investment cases", emblem: "shield", tint: 2, landed: 21, total: 22, stubs: 1 },
  { id: "c0000005", project: "buckaroo", name: "Research bench", emblem: "telescope", tint: 6, landed: 13, total: 20, stubs: 5 },
  { id: "c0000006", project: "liven", name: "Turning flat members", emblem: "hand", tint: 3, landed: 0, total: 2, stubs: 0 },
  { id: "c0000007", project: "tug", name: "Cycles & Arcs card accordion", emblem: "map", tint: 4, landed: 3, total: 12, stubs: 4 },
  {
    id: "c0000008",
    project: "example-site",
    name: "Writing archive migration and redirects",
    emblem: "scroll",
    tint: 5,
    landed: 104,
    total: 120,
    stubs: 14,
  },
];

/** How much has landed, in words, as the tally's title and the shelf say it. */
export function fitLandedText(c: FitCycle): string {
  return cycleCountText({ landed: c.landed, total: c.total, questions: 0, checked: 0, items: 0, stubs: c.stubs });
}

/** The cycle as the production tally reads it. */
export function fitRead(c: FitCycle) {
  return {
    id: c.id,
    emblem: c.emblem,
    ...(c.tint !== null ? { tint: c.tint } : {}),
    landed: c.landed,
    total: c.total,
    stubs: c.stubs,
    landedText: fitLandedText(c),
  };
}

/** The cycle's emblem, tinted, at 1em. */
export function FitEmblem({ c }: { c: FitCycle }): React.ReactElement | null {
  const Icon = emblemById(c.emblem)?.icon;
  if (Icon === undefined) return null;
  return (
    <span className="mk-fit-emblem" data-tint={emblemTint(c.tint) ?? undefined} aria-hidden="true">
      <Icon size="1em" strokeWidth={2} />
    </span>
  );
}

/** The `…` the header ends on, drawn still. */
export function FitOptions(): React.ReactElement {
  return (
    <span className="mk-fit-options" aria-hidden="true">
      <MoreHorizontal size={16} />
    </span>
  );
}

/** The count, compact: `8/10`, and `+1` muted beside it. */
export function FitCount({ c }: { c: FitCycle }): React.ReactElement {
  return (
    <span className="mk-fit-count">
      {c.landed}/{c.total}
      {c.stubs > 0 ? <span className="mk-fit-stubs"> +{c.stubs}</span> : null}
    </span>
  );
}

/** The ways the header is tried. */
type FitStyle = "chosen" | "today" | "wrap" | "eyebrow" | "eyebrow-wrap" | "disc";

const FIT_STYLES: readonly { key: FitStyle; label: string; note: string }[] = [
  {
    key: "chosen",
    label: "Chosen · E, the name at body size",
    note: "E as chosen, with the cycle's name a size down from the header size the others use: semibold at the body size, still wrapping once. The rows that follow are the options as they were.",
  },
  {
    key: "today",
    label: "A · Today: one line, cut",
    note: "The tally, then project:name on one line. The project is cut first, to t…, then the name.",
  },
  {
    key: "wrap",
    label: "B · Wrap: project:name runs onto a second line",
    note: "Nothing is cut until a third line would be needed. The tally and … centre on the two lines.",
  },
  {
    key: "eyebrow",
    label: "C · Eyebrow: the project over the name, small and quiet",
    note: "The project is an eyebrow above the name, so the name has the whole line. Still one line of name, cut if longer.",
  },
  {
    key: "eyebrow-wrap",
    label: "D · Eyebrow, and the name wraps",
    note: "C, with the name allowed a second line. Every sample here reads whole at 300 px.",
  },
  {
    key: "disc",
    label: "E · Emblem disc, count in the eyebrow",
    note: "The tally shrinks to the emblem alone; the count rides the eyebrow beside the project. The name wraps, and gets the most room.",
  },
];

/** The header's trailing part, drawn as `style` says. */
function FitTrailing({ c, style }: { c: FitCycle; style: FitStyle }): React.ReactElement {
  if (style === "today" || style === "wrap") {
    return (
      <span className="mk-fit-head" data-style={style}>
        <span className="mk-fit-title">
          <span className="mk-fit-old-project">{c.project}</span>
          <span className="mk-fit-old-name">{c.name}</span>
        </span>
        <FitOptions />
      </span>
    );
  }
  return (
    <span className="mk-fit-head" data-style={style}>
      <FitStack c={c} count={style === "disc" || style === "chosen"} />
      <FitOptions />
    </span>
  );
}

/**
 * E's two lines: the eyebrow, the project and (with `count`) the count, then
 * the name, which wraps once. `project={false}` leaves the project out, for a
 * list grouped under it.
 */
export function FitStack({
  c,
  count,
  project = true,
  size,
}: {
  c: FitCycle;
  count: boolean;
  project?: boolean;
  /** `md` draws the name at body size, as the chosen header does. */
  size?: "md";
}): React.ReactElement {
  return (
    <span className="mk-fit-stack" data-size={size}>
      <span className="mk-fit-eyebrow">
        {project ? <span className="mk-fit-eyebrow-project">{c.project}</span> : null}
        {project && count ? (
          <span className="mk-fit-eyebrow-dot" aria-hidden="true">
            ·
          </span>
        ) : null}
        {count ? <FitCount c={c} /> : null}
      </span>
      <span className="mk-fit-name">{c.name}</span>
    </span>
  );
}

/** E's lead: the cycle's emblem alone, in a ring the tally's height. */
export function FitDisc({ c }: { c: FitCycle }): React.ReactElement {
  return (
    <span className="mk-fit-disc" title={fitLandedText(c)}>
      <FitEmblem c={c} />
    </span>
  );
}

/**
 * The header's lead before E: the tally, a stadium holding the emblem and
 * the count. Kept here, drawn the way the card drew it, for the comparison.
 */
function FitTally({ c }: { c: FitCycle }): React.ReactElement {
  return (
    <span className="mk-fit-tally" title={fitLandedText(c)}>
      <FitEmblem c={c} />
      <FitCount c={c} />
    </span>
  );
}

/** The header's lead: the old tally, or the emblem alone in a disc (the production disc for the chosen row). */
function FitLead({ c, style }: { c: FitCycle; style: FitStyle }): React.ReactElement {
  if (style === "chosen") return <CycleRailEmblem read={fitRead(c)} />;
  if (style === "disc") return <FitDisc c={c} />;
  return <FitTally c={c} />;
}

/** Every sample, as a card of `width` would stack their headers. */
function FitCard({ style, width }: { style: FitStyle; width: number }): React.ReactElement {
  return (
    <div className="mk-fit-card" style={{ inlineSize: `${width}px` }}>
      <span className="mk-fit-width">{width} px</span>
      <TugAccordion type="multiple" value={[]} variant="plain" density="compact" chevron="leading" contentInset="none">
        {FIT_CYCLES.map((c) => (
          <TugAccordionItem
            key={c.id}
            value={c.id}
            className="cycle-rail-section mk-fit-item"
            data-style={style}
            fill="trailing"
            trigger={<FitLead c={c} style={style} />}
            trailing={<FitTrailing c={c} style={style} />}
          >
            <span />
          </TugAccordionItem>
        ))}
      </TugAccordion>
    </div>
  );
}

/** Section 0 of the emblems mockup: the header against real names. */
export function HeaderFitSection(): React.ReactElement {
  return (
    <section className="mk-section">
      <h2 className="mk-section-title">0 · The cycle header, against the names real cycles carry</h2>
      <span className="mk-emblem-label">
        Today&rsquo;s one-line header cuts a long project to <code>t…</code> and a long name mid-word. Each row draws
        the same eight cycles one way, folded, at 300 px (a narrow sidebar) and 360 px (the width in the screenshot).
        The last two samples are longer than any cycle yet, and the last counts to three digits.
      </span>
      {FIT_STYLES.map((s) => (
        <div key={s.key} className="mk-emblem-block">
          <span className="mk-cs-join-label">{s.label}</span>
          <span className="mk-emblem-label">{s.note}</span>
          <div className="mk-fit-cards">
            <FitCard style={s.key} width={300} />
            <FitCard style={s.key} width={360} />
          </div>
        </div>
      ))}
    </section>
  );
}
