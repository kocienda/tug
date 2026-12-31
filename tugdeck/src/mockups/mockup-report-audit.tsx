/**
 * mockup-report-audit.tsx — can a report's run be one 24 px row whose bar is
 * the row itself?
 *
 * It was asked when the product's row was two lines, words and then a bar under
 * them. The mockup plays the design that took its place, the filled row
 * (`mockup-report-audit-live.tsx`): the bar fills behind the words while the
 * run goes and is gone when it ends.
 */

import "./mockup.css";

import React from "react";

import type { MockupDef } from "./mockup-registry";
import { LiveRows } from "./mockup-report-audit-live";

function MockupReportAudit(): React.ReactElement {
  return (
    <div className="mk-content">
      <LiveRows />
    </div>
  );
}

export const mockup: MockupDef = {
  name: "report-audit",
  title: "Report Audit",
  blurb: "Can a report's run be one 24 px row whose bar is the row itself?",
  icon: "ListChecks",
  size: { min: { width: 420, height: 420 }, preferred: { width: 820, height: 860 } },
  component: () => <MockupReportAudit />,
};
