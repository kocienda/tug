/**
 * setup-command — a command for the user to run in a terminal, as a wizard
 * row's second line: the command in a well with its Copy, and the Recheck
 * that looks again once it has been run. Tug shows the command and never runs
 * it.
 *
 * The well is one line. A command longer than the row is cut at its end, and
 * Copy takes all of it.
 *
 * Laws: [L11] each press is private to its row; [L19] `.tsx`/`.css` pair with
 * `data-slot`; [L20] composes `BlockCopyButton` and `TugPushButton`,
 * restyling neither.
 *
 * @module components/chrome/setup-command
 */

import "./setup-command.css";

import type { ReactElement } from "react";

import { BlockCopyButton } from "../tugways/body-kinds/affordances/block-copy-button";
import { TugPushButton } from "../tugways/tug-push-button";

export function SetupCommand({
  command,
  onRecheck,
  testId,
}: {
  command: string;
  onRecheck: () => void;
  /** Names the command's text, its Copy and its Recheck for a test. */
  testId: string;
}): ReactElement {
  return (
    <>
      <span className="setup-command" data-slot="setup-command">
        <code className="setup-command-text" data-testid={`${testId}-command`}>
          {command}
        </code>
        <BlockCopyButton
          getText={() => command}
          subtype="icon"
          size="xs"
          aria-label="Copy the command"
          data-slot="setup-command-copy"
        />
      </span>
      <TugPushButton
        size="sm"
        emphasis="outlined"
        role="action"
        neverDefaultButton
        data-testid={`${testId}-recheck`}
        onClick={onRecheck}
      >
        Recheck
      </TugPushButton>
    </>
  );
}
