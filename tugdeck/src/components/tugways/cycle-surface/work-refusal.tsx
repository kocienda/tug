/**
 * WorkRefusal — what a spike's or a checklist's record said to the last press
 * on one part of it, under that part. Nothing while there is no refusal.
 *
 * Laws: [L02] the refusal enters through `useWorkRefusal`; [L19] component
 *       authoring guide; [L31] a refused press says why where it was pressed.
 *
 * @module components/tugways/cycle-surface/work-refusal
 */

import "./cycle-surface.css";

import React from "react";

import { useWorkRefusal } from "@/lib/work-press";

export interface WorkRefusalProps {
  /** The record's id. */
  id: string;
  /** The part pressed, as `useWorkRefusal` names it. */
  part: number | string | null;
}

export function WorkRefusal({ id, part }: WorkRefusalProps): React.ReactElement | null {
  const refusal = useWorkRefusal(id, part);
  return refusal !== null ? (
    <span className="cycle-surface-note" data-slot="work-refused" role="status">
      {refusal}
    </span>
  ) : null;
}
