/**
 * `BashCommandWell` — a Bash call's whole command, set out for reading: a
 * statement a line, coloured as shell, each line numbered.
 *
 * The text is `shellStatements(command)`, which `tool-header-projection`
 * projects for Find through the same function. It is one run of preformatted
 * text with its newlines in it, and a line's number is an empty element at the
 * line's start whose digits CSS draws, so a selection, a search and a copy
 * read the command and never the gutter.
 *
 * Colour arrives with the grammar, after the first paint, and moves nothing.
 * The annotator marks paths by rewriting the element's own text nodes, which
 * React must not then reconcile, so new text or new colour mounts a new
 * element.
 *
 * Laws: [L06] colour and numbering are classes and CSS; [L19] file pair,
 * docstring, `data-slot`; [L20] it draws the code view's gutter from that
 * component's own `--tugx-codeview-gutter-*` tokens and declares none.
 *
 * @module components/tugways/cards/blocks/bash-command-well
 */

import "./bash-command-well.css";

import React from "react";

import { useAnnotatedElement } from "@/components/tugways/annotation-scope";
import {
  tokenizeFragmentByLangId,
  tugClassHighlighter,
  type FragmentToken,
} from "@/lib/language-registry";
import { shellStatements } from "@/lib/shell-statements";

export interface BashCommandWellProps {
  /** The command as it ran. */
  command: string;
}

/** A line's text with its coloured runs as spans. */
function colouredLine(line: string, runs: readonly FragmentToken[]): React.ReactNode[] {
  const out: React.ReactNode[] = [];
  let at = 0;
  for (const run of runs) {
    if (run.start > at) out.push(line.slice(at, run.start));
    out.push(
      <span key={run.start} className={run.className}>
        {line.slice(run.start, run.end)}
      </span>,
    );
    at = run.end;
  }
  if (at < line.length) out.push(line.slice(at));
  return out;
}

export function BashCommandWell({ command }: BashCommandWellProps): React.ReactElement {
  const text = React.useMemo(() => shellStatements(command), [command]);
  const [coloured, setColoured] = React.useState<{ text: string; runs: FragmentToken[][] } | null>(null);
  React.useEffect(() => {
    let current = true;
    void tokenizeFragmentByLangId(text, "bash", tugClassHighlighter).then((runs) => {
      if (current) setColoured({ text, runs });
    });
    return () => {
      current = false;
    };
  }, [text]);
  const runs = coloured !== null && coloured.text === text ? coloured.runs : null;
  const ref = useAnnotatedElement<HTMLElement>([text, runs]);
  const lines = text.split("\n");
  return (
    <code
      key={`${runs === null ? "plain" : "coloured"}:${text}`}
      ref={ref}
      data-slot="bash-tool-block-command-well"
      data-tugx-findable=""
      className="bash-command-well"
      data-type-role="literal"
    >
      {lines.map((line, i) => (
        // Lines are positions in one fixed text, so the index is the key.
        <React.Fragment key={i}>
          <span className="bash-command-well-number" aria-hidden="true" />
          {runs === null ? line : colouredLine(line, runs[i] ?? [])}
          {i < lines.length - 1 ? "\n" : null}
        </React.Fragment>
      ))}
    </code>
  );
}
