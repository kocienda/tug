/**
 * mockup-thinking-blocks.tsx — the thinking block as a headed note: a gray
 * band with a yellow light bulb over an italic body on the sunk well.
 *
 * The block is the card's own `SessionThinkingBlock`: its heading, its Copy,
 * its fold and its markdown body are untouched, and only the stylesheet
 * beside this file restyles it.
 *
 * It stands in one stretch of a real turn. The first thought is shut, to show
 * the one-line preview, and the second is open and holds two paragraphs and a
 * list, to show the body at its fullest.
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

/** The turn's folds: the first thought shut, the second open. */
function folds(): ToolBlockExpansionState {
  const state = new ToolBlockExpansionState();
  state.set(thinkingCollapseKey("lanes"), false, true);
  return state;
}

/** The stretch of the turn the block stands in. */
function Turn(): React.ReactElement {
  const [expansion] = useState(folds);
  return (
    <ToolBlockExpansionContext.Provider value={expansion}>
      <div className="mk-th-turn">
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

function MockupThinkingBlocks(): React.ReactElement {
  return (
    <div className="mk-content">
      <Turn />
    </div>
  );
}

export const mockup: MockupDef = {
  name: "thinking-blocks",
  title: "Thinking Blocks",
  blurb: "The thinking block as a headed note: a gray band with a yellow light bulb over an italic body.",
  icon: "Lightbulb",
  size: { min: { width: 480, height: 400 }, preferred: { width: 760, height: 820 } },
  component: () => <MockupThinkingBlocks />,
};
