/**
 * MadeGoodMark — the line under a red call's figure once a later run of the
 * turn has made it good.
 *
 * The call keeps its red: it did fail. The mark is added beneath and takes
 * nothing away ([L44]). It is drawn the same in the call's own block and in
 * the row of checks that stands for it. Which calls have one, and in what
 * words, comes down in {@link MadeGoodContext} from the turn that holds them,
 * since what makes a red good is another call.
 *
 * Laws: [L06] appearance via CSS; [L19] `.tsx`/`.css` pair; [L43] composed
 * from the library's quiet line.
 *
 * @module components/tugways/blocks/made-good-mark
 */

import "./made-good-mark.css";

import { CircleCheck } from "lucide-react";
import React from "react";

import { TugQuietLine } from "@/components/tugways/tug-quiet-line";

/** The words of each red call that was made good, by call. */
export type MadeGoodMarks = ReadonlyMap<string, string>;

const NONE: MadeGoodMarks = new Map();

export const MadeGoodContext = React.createContext<MadeGoodMarks>(NONE);

export function MadeGoodMark({ toolUseId }: { toolUseId: string }): React.ReactElement | null {
  const words = React.useContext(MadeGoodContext).get(toolUseId);
  if (words === undefined) return null;
  return (
    <TugQuietLine
      className="made-good-mark"
      depth="inner"
      icon={<CircleCheck size={16} className="made-good-mark-icon" aria-hidden="true" />}
      description={
        <span data-slot="made-good-mark-words" data-tugx-findable="">
          {words}
        </span>
      }
    />
  );
}
