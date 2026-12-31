/**
 * TranscriptRowWords — a head's line, with each file it names a reference to
 * that file.
 *
 * A name in the line is a mention: the characters of the sentence, with the
 * quiet rule every confirmed reference wears and the link's own underline
 * under the pointer (`styles/tug-annotation.css`). It carries the annotation a
 * path in prose carries, so the transcript's delegated layer opens it on a
 * click, at the lines the row changed, and gives it the same menu.
 *
 * Laws: [L06] the hover is the stylesheet's; [L11] the name says what it
 * refers to and the deck opens it.
 *
 * @module components/tugways/cards/transcript-row-words
 */

import React from "react";

import { fileReferenceMarks } from "@/components/tugways/tug-atom-ref";
import { TugTooltip } from "@/components/tugways/tug-tooltip";
import { ANNOTATION_CLASS } from "@/lib/annotator/types";
import { fileMentions } from "@/lib/transcript-rows/file-mentions";
import type { ChangedFile } from "@/lib/transcript-rows/head-text";
import { cn } from "@/lib/utils";

import { fileTip } from "./entity-tips";

export interface TranscriptRowWordsProps {
  line: string;
  /** The files behind the line, any of which it may name. */
  files: readonly ChangedFile[];
}

export function TranscriptRowWords({ line, files }: TranscriptRowWordsProps): React.ReactElement {
  // A path from a project's root cannot be opened without the root.
  const runs = React.useMemo(() => fileMentions(line, files.filter(({ path }) => path.startsWith("/"))), [line, files]);
  return (
    <>
      {runs.map(({ text, file }, at) =>
        file === undefined ? (
          <React.Fragment key={at}>{text}</React.Fragment>
        ) : (
          <TugTooltip key={at} variant="entity" align="start" content={fileTip({ path: file.path })}>
            <span
              className={cn("tugx-file-mention", ANNOTATION_CLASS)}
              data-slot="transcript-row-file-mention"
              {...fileReferenceMarks({ path: file.path, range: file.range })}
            >
              {text}
            </span>
          </TugTooltip>
        ),
      )}
    </>
  );
}
