/**
 * configure-tug-projects — Configure Tug's projects section, which asks two
 * things and says what they come to: where the user's projects live, and how a
 * new session opens.
 *
 * The folders on offer are where work has already happened and where projects
 * are usually kept (`projectFoldersStore`), each with what it holds, and the
 * stored one leads. "Another folder…" opens the path field, and what is typed
 * there is looked at once typing pauses. A repository is one project, and any
 * other folder is where projects live, so there is no question about what a
 * folder is: the sentence under the choices says it.
 *
 * **A folder is stored by a press.** Picking one changes only the sentence.
 * Use This Folder makes the folder if it is not there, tells tugcast what it
 * is when looking could not, and writes the setting. How a session opens is
 * asked only of a folder that holds projects. It is stored as it is picked,
 * and for a folder not yet stored, with it.
 *
 * Laws: [L02] the stored path and every folder through `useSyncExternalStore`;
 * [L11] the choices and the field report through the responder chain; [L29]
 * the path kept is the server's canonical one.
 *
 * @module components/chrome/configure-tug-projects
 */

import { useEffect, useState, type ReactElement } from "react";
import { FolderOpen } from "lucide-react";

import { folderStore, useFolder } from "@/lib/folder-store";
import { makeDirectory } from "@/lib/fs-mkdir";
import { useHostFacts } from "@/lib/host-facts-store";
import {
  useNewSessionOpens,
  writeNewSessionOpens,
  type NewSessionOpens,
} from "@/lib/new-session-opens";
import { projectFoldersStore, useProjectFolders } from "@/lib/project-folders-store";
import type { TaggedValue } from "@/lib/tugbank-client";
import { useTugbankValue } from "@/lib/use-tugbank-value";
import {
  DEFAULT_PROJECT_PATH_DOMAIN,
  DEFAULT_PROJECT_PATH_KEY,
  putDefaultProjectPath,
} from "@/settings-api";
import { TugFileChooser, useFileChooserHost } from "../tugways/tug-file-chooser";
import { TugRadioGroup } from "../tugways/tug-radio-group";
import { Body, CONFIGURE_FOCUS_GROUP, Secondary, SetupSection, Verb } from "./configure-tug-fact";
import {
  choiceFromReading,
  firstSessionIn,
  folderChoices,
  folderOutcome,
  homeRelative,
  projectsStanding,
  type FolderChoice,
  type Standing,
} from "./configure-tug-sections";

/** How long typing rests before the folder it names is looked at (ms). */
const TYPING_PAUSE_MS = 250;

/** The choice that opens the path field; no path reads like it. */
const OTHER = "other";

/** Read the explicit default project path out of a tugbank entry. */
function parseProjectPath(entry: TaggedValue | undefined): string {
  return entry?.kind === "string" && typeof entry.value === "string" ? entry.value : "";
}

export interface ProjectsSectionModel {
  standing: Standing;
  /** Use This Folder is up, so there is a pick to keep. */
  wants: boolean;
  home: string | null;
  stored: string;
  /** Tug is still looking for folders to suggest. */
  looking: boolean;
  choices: readonly FolderChoice[];
  /** The radio that is on: a path, {@link OTHER}, or `""` with nothing to pick. */
  pick: string;
  /** The folder picked, once Tug knows what it is. */
  current: FolderChoice | null;
  typed: string;
  opens: NewSessionOpens;
  saving: boolean;
  /** Why the last press did not take. */
  failure: string | null;
  setPick: (pick: string) => void;
  setTyped: (path: string) => void;
  setOpens: (opens: NewSessionOpens) => void;
  use: () => Promise<void>;
  /** Where the first session opens: a project, or `""` for the picker. */
  firstSession: () => Promise<string>;
}

export function useProjectsSection({ up }: { up: boolean }): ProjectsSectionModel {
  const stored = useTugbankValue(
    DEFAULT_PROJECT_PATH_DOMAIN,
    DEFAULT_PROJECT_PATH_KEY,
    parseProjectPath,
    "",
  );
  const home = useHostFacts()?.home?.replace(/\/+$/, "") ?? null;
  const suggested = useProjectFolders();
  const storedOpens = useNewSessionOpens();

  const [pick, setPick] = useState<string | null>(null);
  const [picked, setPicked] = useState<FolderChoice | null>(null);
  const [typed, setTyped] = useState("");
  /** How a session opens, picked for a folder that is not stored yet. */
  const [pendingOpens, setPendingOpens] = useState<NewSessionOpens | null>(null);
  const [saving, setSaving] = useState(false);
  const [failure, setFailure] = useState<string | null>(null);
  const forget = (): void => {
    setPick(null);
    setPicked(null);
    setTyped("");
    setPendingOpens(null);
    setFailure(null);
  };
  // Each visit starts from what is stored: a pick nobody kept does not outlive
  // the panel it was made in. Forgotten on the way in, so nothing moves as the
  // panel fades.
  const [wasUp, setWasUp] = useState(false);
  if (up !== wasUp) {
    setWasUp(up);
    if (up) forget();
  }

  useEffect(() => {
    if (up) void projectFoldersStore.refresh();
  }, [up]);

  // The stored folder is looked at only when it is not among the suggestions.
  const readsStored =
    up && stored !== "" && suggested !== undefined && !suggested?.some(({ path }) => path === stored);
  useEffect(() => {
    if (readsStored) void folderStore.refresh(stored);
  }, [readsStored, stored]);
  const storedRead = useFolder(readsStored ? stored : "");

  // The path last looked at, which trails the field while the user types.
  const [looked, setLooked] = useState("");
  const typedPath = pick === OTHER ? typed.trim() : "";
  useEffect(() => {
    if (typedPath === "") return;
    const timer = window.setTimeout(() => {
      setLooked(typedPath);
      void folderStore.refresh(typedPath);
    }, TYPING_PAUSE_MS);
    return () => window.clearTimeout(timer);
  }, [typedPath]);
  const typedRead = useFolder(looked);

  const choices = folderChoices({
    stored,
    storedReading: readsStored ? storedRead : undefined,
    suggested,
    home,
    picked,
  });
  const current =
    pick === OTHER
      ? choiceFromReading(typedPath, looked === typedPath && typedPath !== "" ? typedRead : undefined)
      : ((pick === null ? choices[0] : choices.find(({ path }) => path === pick)) ?? null);
  const opens = pendingOpens ?? storedOpens;
  const target = pick === OTHER ? typedPath : (current?.path ?? "");
  const standing = projectsStanding(stored, saving);

  const use = async (): Promise<void> => {
    if (target === "" || saving) return;
    setSaving(true);
    setFailure(null);
    const why = await keepFolder(target, pick === OTHER ? null : current, opens);
    setSaving(false);
    if (why === null) forget();
    else setFailure(why);
  };

  return {
    standing,
    wants: target !== "" && target !== stored && !saving,
    home,
    stored,
    looking: suggested === undefined,
    choices,
    pick: pick ?? choices[0]?.path ?? "",
    current,
    typed,
    opens,
    saving,
    failure,
    setPick: (next) => {
      setPick(next);
      setPicked(choices.find(({ path }) => path === next) ?? null);
      setFailure(null);
    },
    setTyped: (path) => {
      setTyped(path);
      setFailure(null);
    },
    setOpens: (next) => {
      if (target === stored) writeNewSessionOpens(next);
      else setPendingOpens(next);
    },
    use,
    firstSession: async () => {
      const known = suggested?.some(({ path }) => path === stored)
        ? choices.find(({ path }) => path === stored)
        : choiceFromReading(stored, storedRead ?? (await folderStore.refresh(stored)));
      return known == null ? "" : firstSessionIn(known, storedOpens);
    },
  };
}

/**
 * Store `path` as the projects folder, and how a session opens in it. `offered`
 * is the folder as it was suggested, or `null` for one the user typed. Resolves
 * with why it could not, or `null`.
 */
async function keepFolder(
  path: string,
  offered: FolderChoice | null,
  opens: NewSessionOpens,
): Promise<string | null> {
  // Return in the field can come before the look typing asked for.
  const found = await folderStore.refresh(path);
  const read = choiceFromReading(path, found);
  if (found === null || read === null) return `Couldn’t look at ${path}.`;
  if (!(await makeDirectory(path))) return `Couldn’t create ${path}.`;
  // The disk's word stands. Where it had none, a folder is what it was offered
  // as, and one nobody can explain is where projects live.
  const { kind } = found.source === "disk" ? read : (offered ?? read);
  if (
    found.source !== "disk" &&
    (await folderStore.answer(path, kind === "one" ? "project" : "projects")) === null
  ) {
    return `Couldn’t save ${path}.`;
  }
  if ((await putDefaultProjectPath(path)) === null) return `Couldn’t save ${path}.`;
  // Only a folder of projects has a project last worked in.
  writeNewSessionOpens(kind === "holds" ? opens : "ask");
  return null;
}

/** Where things stand, under the title. */
function projectsDescription({ stored, choices, looking, home }: ProjectsSectionModel): string {
  if (stored !== "") return homeRelative(stored, home);
  if (choices.length > 0) return `Tug suggests ${homeRelative(choices[0].path, home)}.`;
  return looking ? "Tug is looking for your projects…" : "Choose the folder that holds them.";
}

/** What the sentence under the choices says. */
function outcome({ current, pick, opens, home }: ProjectsSectionModel): string | null {
  if (current !== null) return folderOutcome(current, opens, homeRelative(current.path, home));
  return pick === OTHER
    ? "Tug looks when you choose it: a git repository is one project, and any other folder is where projects live."
    : null;
}

export function ProjectsSection({
  section,
  home: isHome,
  ids,
}: {
  section: ProjectsSectionModel;
  home: boolean;
  /** What each radio group's answers are sent as. */
  ids: { pick: string; opens: string };
}): ReactElement {
  const { choices, pick, current, typed, home, saving, failure, wants } = section;
  const FieldHost = useFileChooserHost({
    onChange: section.setTyped,
    onSubmit: () => void section.use(),
  });
  const sentence = outcome(section);
  return (
    <SetupSection
      standing={section.standing}
      icon={<FolderOpen />}
      title="Where do your projects live?"
      description={projectsDescription(section)}
      footer={
        wants || saving ? (
          <Verb
            label={failure !== null ? "Retry" : "Use This Folder"}
            main
            home={isHome}
            disabled={saving}
            onPress={() => void section.use()}
            testId="projects-use"
          />
        ) : undefined
      }
    >
      <div className="configure-tug-stack">
        <TugRadioGroup
          size="lg"
          aria-label="Where do your projects live?"
          value={pick}
          senderId={ids.pick}
          focusGroup={CONFIGURE_FOCUS_GROUP}
          disabled={saving}
          items={[
            ...choices.map((choice) => ({
              value: choice.path,
              label: (
                <span className="configure-tug-place">
                  <Body mono>{homeRelative(choice.path, home)}</Body>
                  <Secondary>{choice.found}</Secondary>
                </span>
              ),
            })),
            { value: OTHER, label: <Body>Another folder…</Body> },
          ]}
        />
        {pick === OTHER ? (
          <FieldHost>
            <TugFileChooser
              value={typed}
              base={typed !== "" ? typed : (home ?? "/")}
              kind="directory"
              focusGroup={CONFIGURE_FOCUS_GROUP}
              size="md"
              disabled={saving}
              aria-label="Projects folder"
            />
          </FieldHost>
        ) : null}
        {current?.kind === "holds" ? (
          <div className="configure-tug-question">
            <Secondary>A new session opens…</Secondary>
            <TugRadioGroup
              size="lg"
              aria-label="A new session opens"
              value={section.opens}
              senderId={ids.opens}
              focusGroup={CONFIGURE_FOCUS_GROUP}
              disabled={saving}
              items={[
                { value: "ask", label: <Body>By asking which project</Body> },
                { value: "last", label: <Body>In the project you last worked in</Body> },
              ]}
            />
          </div>
        ) : null}
        {failure !== null || sentence !== null ? (
          <Secondary data-testid="projects-outcome">{failure ?? sentence}</Secondary>
        ) : null}
      </div>
    </SetupSection>
  );
}
