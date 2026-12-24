/**
 * project-dir-row — Configure Tug's "Choose a default project directory" row:
 * the path field, what the folder it names is, and the one question asked when
 * looking at the folder can't tell.
 *
 * {@link useProjectDirRow} holds the row's state and gives it in the shape the
 * wizard composes its own rows from, with the chosen folder for the Start row
 * beneath it. The field is prefilled with the stored directory, or `~/tug`.
 *
 * What the folder is comes from `folderStore`, looked at as the row comes on
 * screen, again once typing pauses, and again as the choice is made. For a
 * repository, or a folder that holds some, the row's detail says what it means
 * for a new session, with an (i) beside it that explains why. Any other folder
 * is asked about: "What is this folder?", with "One project" picked until the
 * user says otherwise. An answer belongs to the
 * path it was given for, so typing another path clears it. When tugcast cannot
 * say anything about the folder nothing is asked, since no answer could be
 * kept, and the folder is chosen as one project.
 *
 * Choosing makes the folder, stores the answer if it was asked, and writes the
 * default project directory. It is settled only once tugbank holds it.
 *
 * Laws: [L02] the stored path and the folder through `useSyncExternalStore`;
 * [L11] the field and the question report through the responder chain; [L20],
 * [L43] composes `TugFileChooser`, `TugRadioGroup` and `TugPushButton`; [L29]
 * the path kept is the server's canonical one.
 *
 * @module components/chrome/project-dir-row
 */

import { useEffect, useId, useState, type ReactElement, type ReactNode } from "react";

import { folderStore, useFolder, type FolderKind, type FolderReading } from "@/lib/folder-store";
import { makeDirectory } from "@/lib/fs-mkdir";
import { useHostFacts } from "@/lib/host-facts-store";
import type { TaggedValue } from "@/lib/tugbank-client";
import { useTugbankValue } from "@/lib/use-tugbank-value";
import {
  putDefaultProjectPath,
  DEFAULT_PROJECT_DIR_LEAF,
  DEFAULT_PROJECT_PATH_DOMAIN,
  DEFAULT_PROJECT_PATH_KEY,
} from "@/settings-api";
import { TugFileChooser, useFileChooserHost } from "../tugways/tug-file-chooser";
import { TugPushButton } from "../tugways/tug-push-button";
import { TugRadioGroup } from "../tugways/tug-radio-group";
import type { TugStepRowState } from "../tugways/tug-step-row";
import { useResponderForm } from "../tugways/use-responder-form";
import {
  FOLDER_ANSWERS,
  FOLDER_QUESTION,
  folderAnswer,
  folderFinding,
  folderInfo,
} from "./configure-tug-copy";
import { SetupInfo } from "./setup-info";

/** How long typing rests before the folder it names is looked at (ms). */
const TYPING_PAUSE_MS = 250;

/** The row, for the wizard to draw as it draws its own. */
export interface ProjectDirRow {
  key: "project-dir";
  status: TugStepRowState;
  label: string;
  detail?: ReactNode;
  /** The field with its button, and the question beneath them. */
  body?: (returnHome: boolean) => ReactElement;
}

/** The row, and the folder it names, for the row that starts a session. */
export interface ProjectDir {
  row: ProjectDirRow;
  path: string;
  folder: FolderReading;
}

/** Read the explicit default project path out of a tugbank entry. */
function parseProjectPath(entry: TaggedValue | undefined): string {
  return entry?.kind === "string" && typeof entry.value === "string" ? entry.value : "";
}

/** What the folder is, in the row's own words, and the (i) that explains it. */
function FolderFinding({ words, folder }: { words: string; folder: FolderReading }): ReactElement {
  const paragraphs = folderInfo(folder);
  return (
    <span className="configure-tug-finding">
      <span>{words}</span>
      {paragraphs !== undefined ? (
        <SetupInfo label="How Tug uses this folder" paragraphs={paragraphs} />
      ) : null}
    </span>
  );
}

/** The one question, put only to a folder that cannot answer it. */
function FolderQuestion({
  answer,
  disabled,
  onAnswer,
}: {
  answer: FolderKind;
  disabled: boolean;
  onAnswer: (kind: FolderKind) => void;
}): ReactElement {
  const sender = useId();
  const { ResponderScope, responderRef } = useResponderForm({
    selectValue: { [sender]: (value) => onAnswer(value as FolderKind) },
  });
  return (
    <ResponderScope>
      <div ref={responderRef as (el: HTMLDivElement | null) => void} data-testid="project-dir-question">
        <TugRadioGroup
          size="sm"
          label={FOLDER_QUESTION}
          value={answer}
          senderId={sender}
          disabled={disabled}
          items={[...FOLDER_ANSWERS]}
        />
      </div>
    </ResponderScope>
  );
}

/**
 * @param active the wizard is up and a login has reached this row
 * @param onDemand the user opened the wizard, which is the gesture for
 *   changing the directory, so a stored one is offered for change
 * @param revisiting `onDemand` as the panel on screen was opened with
 */
export function useProjectDirRow({
  active,
  onDemand,
  revisiting,
}: {
  active: boolean;
  onDemand: boolean;
  revisiting: boolean;
}): ProjectDir {
  const stored = useTugbankValue(
    DEFAULT_PROJECT_PATH_DOMAIN,
    DEFAULT_PROJECT_PATH_KEY,
    parseProjectPath,
    "",
  );
  const home = useHostFacts()?.home;
  const prefill =
    stored !== "" ? stored : home ? `${home.replace(/\/+$/, "")}/${DEFAULT_PROJECT_DIR_LEAF}` : "";
  const [draft, setDraft] = useState<string | null>(null);
  const field = draft ?? prefill;
  const path = field.trim();
  const [confirmed, setConfirmed] = useState(false);
  const [busy, setBusy] = useState(false);
  /** Why the last choice did not take. */
  const [failure, setFailure] = useState<string | null>(null);
  const [given, setGiven] = useState<{ path: string; kind: FolderKind } | null>(null);

  // Each on-demand visit starts fresh: nothing latched in an earlier one
  // outlives it.
  useEffect(() => {
    if (!onDemand) return;
    setConfirmed(false);
    setFailure(null);
    setDraft(null);
    setGiven(null);
  }, [onDemand]);

  // The path last looked at, which trails the field while the user types.
  const [looked, setLooked] = useState("");
  const typing = draft !== null;
  useEffect(() => {
    if (!active || path === "") return;
    const look = (): void => {
      setLooked(path);
      void folderStore.refresh(path);
    };
    if (!typing) {
      look();
      return;
    }
    const timer = window.setTimeout(look, TYPING_PAUSE_MS);
    return () => window.clearTimeout(timer);
  }, [active, path, typing]);
  const reading = useFolder(looked);
  // The last answer stands until the next one lands, so the question does not
  // come and go under the user's typing.
  const [folder, setFolder] = useState<FolderReading>(undefined);
  if (reading !== undefined && reading !== folder) setFolder(reading);

  const asks = folder != null && folder.source !== "disk";
  // Read from this path's own reading, never the one still standing in for it.
  const answer = folderAnswer(path, given, looked === path ? reading : undefined);

  const choose = async (): Promise<void> => {
    if (path === "" || busy) return;
    setBusy(true);
    setFailure(null);
    setLooked(path);
    const failed = (words: string): void => {
      setBusy(false);
      setFailure(words);
    };
    // Return in the field can come before the look typing asked for.
    const found = await folderStore.refresh(path);
    const unknown = found !== null && found.source !== "disk";
    if (!(await makeDirectory(path))) return failed(`Couldn’t create ${path}.`);
    // Read again from what was just found, so an answer kept from an earlier
    // visit is not lost to the default.
    if (unknown && (await folderStore.answer(path, folderAnswer(path, given, found))) === null) {
      return failed(`Couldn’t save ${path}.`);
    }
    const kept = await putDefaultProjectPath(path);
    if (kept === null) return failed(`Couldn’t save ${path}.`);
    setBusy(false);
    setDraft(kept);
    setConfirmed(true);
  };

  const FieldHost = useFileChooserHost({
    onChange: setDraft,
    onSubmit: () => void choose(),
  });

  const finding = folderFinding(folder);
  if (confirmed || (stored !== "" && !revisiting)) {
    return {
      path,
      folder,
      row: {
        key: "project-dir",
        status: "done",
        label: "Default project directory",
        detail: <FolderFinding words={finding !== undefined ? `${path} · ${finding}` : path} folder={folder} />,
      },
    };
  }

  // The field and its button share one full-width line, so the field gets the
  // whole row; the question, when there is one, stands beneath them.
  const body = (returnHome: boolean): ReactElement => (
    <div className="configure-tug-stack">
      <div className="configure-tug-line">
        <FieldHost>
          <TugFileChooser
            className="configure-tug-chooser"
            value={field}
            base={field !== "" ? field : (home ?? "/")}
            kind="directory"
            size="md"
            disabled={busy}
            aria-label="Default project directory"
          />
        </FieldHost>
        <TugPushButton
          size="sm"
          emphasis={failure !== null ? "outlined" : "filled"}
          role={failure !== null ? "danger" : "action"}
          disabled={busy}
          persistentDefaultRing={returnHome}
          neverDefaultButton={!returnHome}
          data-testid="project-dir-choose"
          onClick={() => void choose()}
        >
          {failure !== null ? "Retry" : "Choose"}
        </TugPushButton>
      </div>
      {asks ? (
        <FolderQuestion
          answer={answer}
          disabled={busy}
          onAnswer={(kind) => setGiven({ path, kind })}
        />
      ) : null}
    </div>
  );
  const status = busy ? "busy" : failure !== null ? "error" : "active";
  return {
    path,
    folder,
    row: {
      key: "project-dir",
      status,
      label: "Choose a default project directory",
      // The question says what the row wants; a finding needs saying.
      detail: busy
        ? "Creating the folder…"
        : (failure ??
          (asks || finding === undefined ? undefined : <FolderFinding words={finding} folder={folder} />)),
      body,
    },
  };
}
