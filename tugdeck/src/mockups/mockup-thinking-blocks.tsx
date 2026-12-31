/**
 * mockup-thinking-blocks.tsx — what should the thinking block wear, kept as a
 * block of its own that reads apart from everything else in a turn?
 *
 * The block is the card's own `SessionThinkingBlock` in every section: its
 * heading, its Copy, its fold and its markdown body are untouched. Each
 * section only restyles it, through its `--tugx-thinking-*` slots and a few
 * rules keyed on the section's class, so a style chosen here is a stylesheet
 * change and nothing else.
 *
 * One stretch of a real turn is drawn under each style. Its first thought is
 * shut, to show the one-line preview, and its second is open and holds two
 * paragraphs and a list, to show the body at its fullest.
 */

import "./mockup.css";
import "./mockup-thinking-blocks.css";

import React, { useState } from "react";

import { BlockChrome } from "@/components/tugways/blocks/block-chrome";
import { ToolBlockExpansionContext, ToolBlockHistoryCollapse } from "@/components/tugways/blocks/collapse-context";
import { ToolBlockExpansionState } from "@/components/tugways/blocks/expansion-state";
import { ToolHeaderDetail } from "@/components/tugways/blocks/tool-header-detail";
import { SessionThinkingBlock, thinkingCollapseKey } from "@/components/tugways/chrome/session-thinking-block";
import { TugMarkdownBlock } from "@/components/tugways/tug-markdown-block";

import type { MockupDef } from "./mockup-registry";

// ---- The turn's own content ----

const THOUGHT_FAULT =
  "Found the fault: the points beside the middle use a slanted, sideways direction that the new level, straight-out one already covers without the error. I'll keep only the straight-out version and simplify the formulas.";

const THOUGHT_LANES = `All checks pass on the hard faces, so the full clearance run is next. Splitting it across the four lanes \`liven.sh\` allows keeps it fast:

- two lanes for the five hard faces
- two lanes for every face's points

Leaving its output open to catch failures as they come.`;

const SAID =
  "Folds are gone, `random-16` passes, and only 36 points on the visitor's chin remain. Reading that chin once more.";

// ---- Pieces ----

interface CallProps {
  id: string;
  tool?: string;
  line: string;
  failed?: boolean;
  files?: number;
}

/** One call as the card draws it: a row with its own Copy and fold. */
function Call({ id, tool, line, failed = false, files }: CallProps): React.ReactElement {
  return (
    <ToolBlockHistoryCollapse toolUseId={id} copyText={line}>
      <BlockChrome
        toolName={tool}
        ariaName={tool ?? "Bash"}
        command={<ToolHeaderDetail data-slot="mk-th-line">{line}</ToolHeaderDetail>}
        resultSummary={
          failed ? { kind: "text", text: "1 failed" } : files !== undefined ? { kind: "count", count: files, noun: "file" } : undefined
        }
        status={failed ? "error" : "ready"}
        phase={failed ? "error" : "success"}
      >
        {null}
      </BlockChrome>
    </ToolBlockHistoryCollapse>
  );
}

/** A section's own folds: the first thought shut, the second open. */
function folds(): ToolBlockExpansionState {
  const state = new ToolBlockExpansionState();
  state.set(thinkingCollapseKey("lanes"), false, true);
  return state;
}

/** The stretch of the turn, wearing the style its class names. */
function Turn({ style }: { style?: string }): React.ReactElement {
  const [expansion] = useState(folds);
  return (
    <ToolBlockExpansionContext.Provider value={expansion}>
      <div className={style === undefined ? "mk-th-turn" : `mk-th-turn mk-th-styled mk-th-${style}`}>
        <Call id="rings" line="Read the visitor's chin rings one list at a time" />
        <SessionThinkingBlock initialText={THOUGHT_FAULT} collapseKey={thinkingCollapseKey("fault")} />
        <Call id="lines" tool="Read" line="Listed the lines where the two ways are written" />
        <Call id="jaw" tool="Changed" line="Replaced the jaw's slanted way with the level one and rechecked alignment" files={2} />
        <TugMarkdownBlock initialText={SAID} />
        <Call id="skin" line="Read the visitor's chin against its skin" />
        <SessionThinkingBlock initialText={THOUGHT_LANES} collapseKey={thinkingCollapseKey("lanes")} />
        <Call id="clearance" tool="Changed" line="Tested clearance across four lanes on five faces to validate the fix" failed />
      </div>
    </ToolBlockExpansionContext.Provider>
  );
}

// ---- The card ----

interface Style {
  /** The class suffix the stylesheet keys on; absent for today's block. */
  key?: string;
  title: string;
  note: string;
}

const STYLES: readonly Style[] = [
  {
    title: "Today",
    note: "A hairline box on the same surface as the rows, a plain heading, and an italic body set in a full step from the heading's left edge.",
  },
  {
    key: "tint",
    title: "1 · Tinted card",
    note: "No outline. The block stands on a surface tinted with the accent, the one tinted thing in the turn, and its heading takes the accent with a light bulb. The body is upright and starts at the heading's own left edge.",
  },
  {
    key: "rail",
    title: "2 · Accent rail",
    note: "No fill and no box: an accent rail down the left edge is the whole frame, so the block is the one thing in the turn that is not a panel. Heading and body share one left edge inside the rail.",
  },
  {
    key: "dashed",
    title: "3 · Dashed outline",
    note: "A dashed outline with no fill, which reads as provisional: words on the way to an answer. The italic body stays, since here it agrees with the frame.",
  },
  {
    key: "band",
    title: "4 · Headed note",
    note: "The heading sits on an accent-tinted band and the body on the sunk well beneath it, inside an accent hairline: a note with a head, as a callout is drawn in a document.",
  },
];

function MockupThinkingBlocks(): React.ReactElement {
  return (
    <div className="mk-content">
      {STYLES.map((style) => (
        <section key={style.title} className="mk-section">
          <h2 className="mk-section-title">{style.title}</h2>
          <p className="mk-th-note">{style.note}</p>
          <Turn style={style.key} />
        </section>
      ))}
    </div>
  );
}

export const mockup: MockupDef = {
  name: "thinking-blocks",
  title: "Thinking Blocks",
  blurb: "What should the thinking block wear, kept as a block of its own that reads apart from the rest of a turn?",
  icon: "Lightbulb",
  size: { min: { width: 480, height: 400 }, preferred: { width: 760, height: 820 } },
  component: () => <MockupThinkingBlocks />,
};
