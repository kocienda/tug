/**
 * text-card-save-sheets.tsx — the pane-modal sheets a manual-mode File
 * card presents: close-with-unsaved-changes, external-change
 * conflict, missing-file, revert, reload, and the open-time aside
 * conflict.
 *
 * `useFileSaveSheets(showSheet)` returns one presenter per sheet, each
 * resolving to the user's decision. The two-button sheets ride
 * `presentAlertSheet`; the three/four-button ones ride
 * `presentAlertSheetChoice`, Cancel drawn alone at the leading edge, so
 * every sheet looks like the rest of the app ([use-tug-components]).
 *
 * Classic button order: destructive-alternative left, Cancel, default
 * right; Return = default, except a destructive default hands Return to
 * Cancel so Enter can't fire it; Escape / ⌘. = Cancel.
 *
 * Laws: [L06] appearance via CSS (the sheet is layout over TugAlert's
 * visual); [L11] the buttons are controls that emit the card's decision;
 * [L19] authoring guide; [L20] composed TugPushButton keeps its own tokens.
 *
 * @module components/tugways/cards/text-card-save-sheets
 */

import "../tug-alert.css";
import "./text-card-save-sheets.css";

import React, { useCallback, useMemo } from "react";
import { TriangleAlert } from "lucide-react";

import { TugPushButton } from "@/components/tugways/tug-push-button";
import { presentAlertSheetChoice } from "@/components/tugways/tug-alert-sheet";
import { useTugConfirm } from "@/components/tugways/use-tug-confirm";
import type { ShowSheetOptions } from "@/components/tugways/tug-sheet";
import { DiffDocument } from "@/components/tugways/cards/diff-document";
import type { GitDiffPayload } from "@/lib/git-diff-store";

type ShowSheet = (options: ShowSheetOptions) => Promise<string | undefined>;

/** Decision from the close-with-unsaved-changes sheet. */
export type CloseSheetChoice = "save" | "dont-save" | "cancel";
/** Decision from the external-change conflict sheet. */
export type ConflictSheetChoice =
  | "save-anyway"
  | "reload"
  | "save-as"
  | "diff"
  | "cancel";
/**
 * Decision from the compare sheet. `cancel` returns to whichever conflict
 * surface opened it — looking at a diff decides nothing by itself.
 */
export type CompareSheetChoice = "reload" | "keep-mine" | "cancel";
/** Decision from the missing-file sheet. */
export type MissingSheetChoice = "save" | "save-as" | "dont-save" | "cancel";
/** Decision from the open-time aside-conflict sheet. */
export type OpenConflictChoice = "keep" | "disk";

/** The card-hosted save-sheet presenters. */
export interface FileSaveSheets {
  presentCloseSheet(fileName: string): Promise<CloseSheetChoice>;
  /**
   * `defaultChoice` overrides which button Return fires. The plain
   * external-edit conflict keeps "Save Anyway"; the sheet raised as the
   * follow-up to a missing-file Save passes `"reload"`, because there the
   * destructive branch would overwrite a file that just came back.
   */
  presentConflictSheet(
    fileName: string,
    opts?: { defaultChoice?: ConflictSheetChoice },
  ): Promise<ConflictSheetChoice>;
  presentMissingSheet(fileName: string): Promise<MissingSheetChoice>;
  presentRevertSheet(fileName: string): Promise<boolean>;
  presentReloadSheet(fileName: string): Promise<boolean>;
  presentOpenConflictSheet(fileName: string): Promise<OpenConflictChoice>;
  /**
   * The disk-versus-buffer diff, with the same two resolutions the conflict
   * surface offers so the user can decide from inside the view rather than
   * having to remember what they saw.
   */
  presentCompareSheet(
    fileName: string,
    payload: GitDiffPayload,
  ): Promise<CompareSheetChoice>;
}

export function useFileSaveSheets(showSheet: ShowSheet): FileSaveSheets {
  const { ask } = useTugConfirm();
  const presentCloseSheet = useCallback(
    (fileName: string): Promise<CloseSheetChoice> =>
      presentAlertSheetChoice(showSheet, {
        title: `Save changes to “${fileName}” before closing?`,
        icon: <TriangleAlert />,
        testIdPrefix: "file-save-sheet",
        slot: "file-save-sheet",
        choices: [
          { label: "Don’t Save", id: "dont-save", role: "danger" },
          { label: "Cancel", id: "cancel", placement: "leading" },
          { label: "Save", id: "save", isDefault: true },
        ],
        sheet: { displayWidth: "sm" },
      }).then((result) => (result as CloseSheetChoice | null) ?? "cancel"),
    [showSheet],
  );

  const presentConflictSheet = useCallback(
    (
      fileName: string,
      opts?: { defaultChoice?: ConflictSheetChoice },
    ): Promise<ConflictSheetChoice> => {
      const defaultChoice = opts?.defaultChoice ?? "save-anyway";
      return presentAlertSheetChoice(showSheet, {
        title: `“${fileName}” was changed by another application.`,
        message: "Your unsaved changes conflict with the version on disk.",
        icon: <TriangleAlert />,
        testIdPrefix: "file-save-sheet",
        slot: "file-save-sheet",
        choices: [
          { label: "Reload", id: "reload", isDefault: defaultChoice === "reload" },
          { label: "Save As…", id: "save-as", isDefault: defaultChoice === "save-as" },
          { label: "Diff…", id: "diff" },
          { label: "Cancel", id: "cancel", placement: "leading" },
          {
            label: "Save Anyway",
            id: "save-anyway",
            isDefault: defaultChoice === "save-anyway",
            role: "danger",
          },
        ],
        // Five buttons in one row — neither `sm`'s nor `md`'s content box
        // holds them since Diff… joined the row.
        sheet: { displayWidth: "lg" },
      }).then((result) => (result as ConflictSheetChoice | null) ?? "cancel");
    },
    [showSheet],
  );

  const presentMissingSheet = useCallback(
    (fileName: string): Promise<MissingSheetChoice> =>
      presentAlertSheetChoice(showSheet, {
        title: `“${fileName}” was deleted by another application.`,
        message: "Save to recreate it, or discard your changes.",
        icon: <TriangleAlert />,
        testIdPrefix: "file-save-sheet",
        slot: "file-save-sheet",
        choices: [
          { label: "Don’t Save", id: "dont-save", role: "danger" },
          { label: "Save As…", id: "save-as" },
          { label: "Cancel", id: "cancel", placement: "leading" },
          { label: "Save", id: "save", isDefault: true },
        ],
        // Four buttons, same as the conflict sheet — the same width holds them.
        sheet: { displayWidth: "md" },
      }).then((result) => (result as MissingSheetChoice | null) ?? "cancel"),
    [showSheet],
  );

  const presentRevertSheet = useCallback(
    (fileName: string): Promise<boolean> =>
      ask({
        title: `Revert “${fileName}” to the last saved version?`,
        message: "Your changes will be lost.",
        confirmLabel: "Revert",
        confirm: { role: "danger" },
        cancelLabel: "Cancel",
        icon: null,
      }, { sheet: showSheet }),
    [ask, showSheet],
  );

  const presentReloadSheet = useCallback(
    (fileName: string): Promise<boolean> =>
      ask({
        title: `Reload “${fileName}” from disk?`,
        message: "Your changes will be lost.",
        confirmLabel: "Reload",
        confirm: { role: "danger" },
        cancelLabel: "Cancel",
        icon: null,
      }, { sheet: showSheet }),
    [ask, showSheet],
  );

  const presentOpenConflictSheet = useCallback(
    (fileName: string): Promise<OpenConflictChoice> =>
      // Keep My Changes is the default (confirm); Use Disk Version is the
      // alternative (cancel / Escape).
      ask({
        title: `“${fileName}” has unsaved changes from a previous session, but the file has changed on disk.`,
        message: "Keep your unsaved changes, or use the version on disk?",
        confirmLabel: "Keep My Changes",
        confirm: { role: "action" },
        cancelLabel: "Use Disk Version",
        icon: null,
      }, { sheet: showSheet }).then((keep) => (keep ? "keep" : "disk")),
    [ask, showSheet],
  );

  const presentCompareSheet = useCallback(
    (fileName: string, payload: GitDiffPayload): Promise<CompareSheetChoice> =>
      showSheet({
        title: `Changes to “${fileName}”`,
        // The widest tier: a side-by-side diff in a narrower box wraps every
        // line, which is the one thing this sheet exists not to do.
        displayWidth: "xl",
        hideHeader: true,
        content: (close) => (
          <div className="text-card-compare-sheet" data-slot="text-card-compare-sheet">
            <DiffDocument
              payload={payload}
              label="Disk → your buffer"
              // The whole reason to open this sheet is to READ the change; a
              // collapsed file would make the button below a guess again.
              openAllByDefault
            />
            <div className="file-save-sheet-actions">
              <div>
                <TugPushButton
                  size="sm"
                  emphasis="outlined"
                  onClick={() => close("cancel")}
                  data-testid="text-card-compare-cancel"
                >
                  Cancel
                </TugPushButton>
              </div>
              <div className="file-save-sheet-actions-right">
                <TugPushButton
                  size="sm"
                  emphasis="outlined"
                  onClick={() => close("reload")}
                  data-testid="text-card-compare-reload"
                >
                  Reload from Disk
                </TugPushButton>
                <TugPushButton
                  size="sm"
                  emphasis="outlined"
                  role="danger"
                  onClick={() => close("keep-mine")}
                  data-testid="text-card-compare-keep-mine"
                >
                  Keep Mine
                </TugPushButton>
              </div>
            </div>
          </div>
        ),
      }).then((result) => (result as CompareSheetChoice) ?? "cancel"),
    [showSheet],
  );

  // Stable identity: the presenters are each `useCallback`-stable, so the
  // returned object must be too — the card's close-guard registration
  // effect depends on it and would otherwise re-run every render.
  return useMemo(
    () => ({
      presentCloseSheet,
      presentConflictSheet,
      presentMissingSheet,
      presentRevertSheet,
      presentReloadSheet,
      presentOpenConflictSheet,
      presentCompareSheet,
    }),
    [
      presentCloseSheet,
      presentConflictSheet,
      presentMissingSheet,
      presentRevertSheet,
      presentReloadSheet,
      presentOpenConflictSheet,
      presentCompareSheet,
    ],
  );
}
