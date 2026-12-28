/**
 * gh-setup-rows — Configure Tug's two GitHub rows, which stand in a fold
 * because Lookout, the one card that needs them, is not for everybody: install
 * the GitHub CLI, then log in with it.
 *
 * {@link useGhSetupRows} reads each row's state, words and presses from
 * `ghSetupStore` and the copy in `configure-tug-copy.ts`, in the shape the
 * wizard composes its own rows from. Each shows the one command tugcast chose
 * for this Mac with Copy and Recheck; Tug runs neither. A `gh` that is missing
 * with no command to show offers GitHub's install page instead.
 *
 * Laws: [L02] the store through `useSyncExternalStore`; [L11] every press here
 * is private to its row; [L20], [L43] composes `SetupCommand`.
 *
 * @module components/chrome/gh-setup-rows
 */

import type { ReactElement } from "react";

import { getConnection } from "@/lib/connection-singleton";
import { ghSetupStore, useGhSetup } from "@/lib/gh-setup-store";
import { openUrlInOS } from "@/lib/os-open";
import type { TugStepRowState } from "../tugways/tug-step-row";
import { glabSetupStore, useGlabSetup } from "@/lib/glab-setup-store";
import {
  ghInstallRowCopy,
  ghLoginRowCopy,
  glabInstallRowCopy,
  glabLoginRowCopy,
  type GhRowCopy,
} from "./configure-tug-copy";
import { SetupCommand } from "./setup-command";

/** One GitHub row, for the wizard to draw as it draws its own. */
export interface GhSetupRow {
  key: "gh-install" | "gh-login" | "glab-install" | "glab-login";
  status: TugStepRowState;
  label: string;
  detail?: string;
  /** The row's second line: the command. */
  body?: () => ReactElement;
  cta?: { label: string; onClick: () => void };
  secondaryCtas?: readonly { label: string; onClick: () => void }[];
}

/** Look again. The rows are open to be pressed, so the version may be read too. */
function recheck(): void {
  ghSetupStore.requestCheck(getConnection(), true);
}

function rowFrom(key: GhSetupRow["key"], copy: GhRowCopy, onRecheck: () => void = recheck): GhSetupRow {
  const { status, label, detail, command, download } = copy;
  const again = { label: "Recheck", onClick: onRecheck };
  return {
    key,
    status,
    label,
    detail,
    ...(command !== undefined
      ? { body: () => <SetupCommand command={command} testId={key} onRecheck={onRecheck} /> }
      : download !== undefined
        ? { cta: { label: "Download", onClick: () => openUrlInOS(download) }, secondaryCtas: [again] }
        : copy.recheck === true
          ? { cta: again }
          : {}),
  };
}

/** The two rows, from the store. */
export function useGhSetupRows(): GhSetupRow[] {
  const snapshot = useGhSetup();
  return [
    rowFrom("gh-install", ghInstallRowCopy(snapshot)),
    rowFrom("gh-login", ghLoginRowCopy(snapshot)),
  ];
}

function recheckGlab(): void {
  glabSetupStore.requestCheck(getConnection());
}

/** GitLab's two rows, which stand in the same fold. */
export function useGlabSetupRows(): GhSetupRow[] {
  const snapshot = useGlabSetup();
  return [
    rowFrom("glab-install", glabInstallRowCopy(snapshot), recheckGlab),
    rowFrom("glab-login", glabLoginRowCopy(snapshot), recheckGlab),
  ];
}
