/**
 * ReportRunRow — a run as its row says it, wherever one is shown: in a call's
 * table, among a check's earlier runs, and on the Jobs placard.
 *
 * It is a `TugProgressRow` with the model's words in it, and stands in a
 * `TugProgressTable`. What opens under it and how far in it stands are the
 * caller's.
 *
 * Laws: [L19] exported props, module docstring; [L43] composes
 *       `TugProgressRow`, whose look is its own.
 *
 * @module components/tugways/cards/blocks/report-run-row
 */

import React from "react";

import { TugProgressRow, type TugProgressRowProps } from "@/components/tugways/tug-progress-table";
import type { ReportChildRow, ReportRow } from "@/lib/report-model";

export interface ReportRunRowProps
  extends Omit<TugProgressRowProps, "label" | "state" | "track" | "description" | "count" | "countRoom" | "failed" | "time"> {
  row: ReportRow;
  /** The parent's unit it ran under, by name. */
  underName?: ReportChildRow["underName"];
  /**
   * Whether the row says the time it took and its words after the name. A
   * narrow place leaves both out, and gives their width to the name.
   * @default true
   */
  showTime?: boolean;
}

export function ReportRunRow({
  row,
  underName = null,
  showTime = true,
  ...rest
}: ReportRunRowProps): React.ReactElement {
  return (
    <TugProgressRow
      {...rest}
      label={underName === null || underName === row.label ? row.label : `${underName} · ${row.label}`}
      state={row.state}
      track={row.track}
      description={showTime ? row.aside : undefined}
      count={row.count}
      countRoom={row.countRoom || undefined}
      failed={row.failed}
      time={showTime ? row.spent : undefined}
    />
  );
}
