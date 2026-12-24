/**
 * setup-info — an (i) beside a Configure Tug row's line that opens a short
 * explanation: the why behind a what the row states in a few words.
 *
 * The popover is raised above the wizard's own modal tier (it portals beside
 * the dialog, not inside it) and leaves focus on the button, so the dialog's
 * focus jail never fights it.
 *
 * Laws: [L11] the press is private to its row; [L19] `.tsx`/`.css` pair with
 * `data-slot`; [L20], [L43] composes `TugPopover` and `TugIconButton`,
 * restyling neither.
 *
 * @module components/chrome/setup-info
 */

import "./setup-info.css";

import type { ReactElement } from "react";
import { Info } from "lucide-react";

import { TugIconButton } from "../tugways/tug-icon-button";
import { TugPopover, TugPopoverContent, TugPopoverTrigger } from "../tugways/tug-popover";

export function SetupInfo({
  label,
  paragraphs,
}: {
  /** What the button explains, for a reader who can't see the row. */
  label: string;
  paragraphs: readonly string[];
}): ReactElement {
  return (
    <TugPopover>
      <TugPopoverTrigger asChild>
        <TugIconButton
          icon={<Info size={18} />}
          aria-label={label}
          size="sm"
          emphasis="ghost"
          data-testid="configure-tug-info-button"
        />
      </TugPopoverTrigger>
      <TugPopoverContent
        side="bottom"
        align="start"
        sideOffset={8}
        showArrow
        onOpenAutoFocus={(event) => event.preventDefault()}
      >
        <div className="setup-info" data-slot="setup-info" data-testid="configure-tug-info">
          {paragraphs.map((paragraph) => (
            <p key={paragraph}>{paragraph}</p>
          ))}
        </div>
      </TugPopoverContent>
    </TugPopover>
  );
}
