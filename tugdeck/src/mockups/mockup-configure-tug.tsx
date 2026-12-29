/**
 * mockup-configure-tug.tsx — Configure Tug as groups of sections that each
 * ask one question: can two engines, git, two code hosts, the projects folder
 * and Log Out share one panel if every answer is a button and only a "yes"
 * shows its setup?
 *
 * The panel is an accordion of three groups, each headed by an eyebrow and a
 * line saying where its sections stand, so a closed group hides nothing.
 * Folding is the accordion's alone: no switch and no chevron inside a group
 * opens anything.
 *
 * Every section is the sheet's own header (icon, title, description) in a
 * frame. The title is the question and the icon takes the section's state as
 * its tone. A tool not in use says what Tug found and has one button that
 * adds it. A tool in use shows its setup under the title and a button that
 * stops using it. Claude Code and the projects folder wear a Required badge,
 * because Tug cannot run without them.
 *
 * **What is open is what Tug cannot run without.** One group is always open
 * when the panel comes up: the first that holds something required and unmet,
 * or the first group when nothing is unmet. When a requirement is met the
 * group holding the next unmet requirement opens beneath it. A requirement
 * already met, and anything optional, stays closed for the user to open; its
 * header says where it stands. That one rule serves first launch and
 * Tug ▸ Configure Tug… alike. First launch takes no optional tool as wanted,
 * whatever is installed, and Start waits only for what is required. From
 * Log Out… the AI group is open, each account has its own Log Out… in the
 * section's action row, and the confirm stands in the section instead of in
 * an alert, so with two engines it is never unclear which account is being
 * left.
 *
 * **The projects folder is two answers, not one** (issue 184). "Where do your
 * projects live?" is a short list of folders Tug found, each with what it
 * holds, and one is already picked. "A new session opens…" is asked beneath it
 * only when the folder holds several projects. A sentence under both says what
 * the two answers come to.
 *
 * The machine is pretend. Every button works and nothing it does is real.
 *
 * **This design has shipped** as `components/chrome/configure-tug.tsx`
 * ([D106]), and the page stays as the reference it was built from until the
 * user has confirmed the real panel. They differ in one rule: here git is
 * optional, and in the product it is required, so Start and Done wait on it.
 */

import "./mockup.css";
import "./mockup-configure-tug.css";

import React, { useEffect, useId, useRef, useState } from "react";
import {
  Bot,
  FolderOpen,
  GitBranch,
  GitMerge,
  GitPullRequest,
  Rocket,
  Sparkles,
} from "lucide-react";

import { CHATGPT_SIGN_IN_LABEL } from "@/components/chrome/configure-tug-copy";
import { SetupCommand } from "@/components/chrome/setup-command";
import { TugAccordion, TugAccordionItem } from "@/components/tugways/tug-accordion";
import { TugBadge } from "@/components/tugways/tug-badge";
import { TugFileChooser, useFileChooserHost } from "@/components/tugways/tug-file-chooser";
import { TugLabel } from "@/components/tugways/tug-label";
import { TugProgressIndicator } from "@/components/tugways/tug-progress-indicator";
import { TugPushButton } from "@/components/tugways/tug-push-button";
import { TugRadioGroup } from "@/components/tugways/tug-radio-group";
import { TugSegmentedControl } from "@/components/tugways/tug-segmented-control";
import { TugSheetActions } from "@/components/tugways/tug-sheet-actions";
import { TugSheetHeader } from "@/components/tugways/tug-sheet-header";
import type { TugSheetIconTone } from "@/components/tugways/tug-sheet";
import { useResponderForm } from "@/components/tugways/use-responder-form";
import { useHostFacts } from "@/lib/host-facts-store";

import type { MockupDef } from "./mockup-registry";

// ---- The pretend machine ----

interface Machine {
  claude: "missing" | "busy" | "done";
  login: "out" | "busy" | "in";
  codexWanted: boolean;
  codex: "missing" | "done";
  chatgpt: "out" | "busy" | "in";
  gitWanted: boolean;
  git: "missing" | "busy" | "done";
  githubWanted: boolean;
  gh: "missing" | "done";
  github: "out" | "in";
  gitlabWanted: boolean;
  glab: "missing" | "done";
  gitlab: "out" | "in";
}

/** Nothing installed. The answers are those a later visit finds already given. */
const NEW_MAC: Machine = {
  claude: "missing",
  login: "out",
  codexWanted: false,
  codex: "missing",
  chatgpt: "out",
  gitWanted: true,
  git: "missing",
  githubWanted: false,
  gh: "missing",
  github: "out",
  gitlabWanted: false,
  glab: "missing",
  gitlab: "out",
};

/** A working Mac. The answers are those a later visit finds already given. */
const YOUR_MAC: Machine = {
  claude: "done",
  login: "in",
  codexWanted: true,
  codex: "done",
  chatgpt: "in",
  gitWanted: true,
  git: "done",
  githubWanted: true,
  gh: "done",
  github: "in",
  gitlabWanted: false,
  glab: "missing",
  gitlab: "out",
};

type EntryId = "first" | "later" | "logout";
type MacId = "new" | "yours" | "nocodex";
/** What looking for project folders finds. */
type DiskId = "found" | "none" | "repo";

const MACS: Record<MacId, Machine> = {
  new: NEW_MAC,
  yours: YOUR_MAC,
  // Codex is installed and nobody has logged in to it.
  nocodex: { ...YOUR_MAC, codexWanted: false, chatgpt: "out" },
};

const ENTRY_ITEMS = [
  { value: "first", label: "First Launch" },
  { value: "later", label: "Configure Tug…" },
  { value: "logout", label: "Log Out…" },
];

const MAC_ITEMS = [
  { value: "yours", label: "Your Mac" },
  { value: "nocodex", label: "No Codex Account" },
  { value: "new", label: "New Mac" },
];

const DISK_ITEMS = [
  { value: "found", label: "Folders Found" },
  { value: "none", label: "Nothing Found" },
  { value: "repo", label: "One Repository" },
];

const ENTRY_NOTE: Record<EntryId, string> = {
  first: "First launch: the group with something required and unmet is open, or the first group when nothing is.",
  later: "Tug ▸ Configure Tug…: the group with something required and unmet is open, or the first group when nothing is.",
  logout: "Log Out…: the AI group is open, and each account has its own Log Out….",
};

const EMAIL = "sam@example.com";

/** How long pretend work takes. */
const WORK_MS = 1800;

interface Hold {
  machine: Machine;
  set: (patch: Partial<Machine>) => void;
  /** Show `during`, then settle on `after` unless it was cancelled meanwhile. */
  work: (during: Partial<Machine>, after: Partial<Machine>) => void;
  load: (machine: Machine) => void;
}

function useMachine(initial: Machine): Hold {
  const [machine, setMachine] = useState<Machine>(initial);
  const timers = useRef(new Set<number>());
  const stop = (): void => {
    for (const timer of timers.current) window.clearTimeout(timer);
    timers.current.clear();
  };
  useEffect(() => stop, []);
  return {
    machine,
    set: (patch) => setMachine((m) => ({ ...m, ...patch })),
    work: (during, after) => {
      setMachine((m) => ({ ...m, ...during }));
      const timer = window.setTimeout(() => {
        timers.current.delete(timer);
        setMachine((m) =>
          (Object.keys(during) as (keyof Machine)[]).every((k) => m[k] === during[k]) ? { ...m, ...after } : m,
        );
      }, WORK_MS);
      timers.current.add(timer);
    },
    load: (next) => {
      stop();
      setMachine(next);
    },
  };
}

// ---- The projects folder ----

/** A folder Tug offers, and what it holds. */
interface Place {
  /** Shown with `~` for the home directory. */
  path: string;
  /** Holds projects, will be made, or is one project itself. */
  kind: "holds" | "new" | "one";
  count: number;
  /** What Tug found there, under the path. */
  found: string;
}

/** The choice that opens the path field. */
const OTHER = "other";

/**
 * What Tug offers, best guess first. On a real Mac the list comes from the
 * well-known folders that hold repositories and from the parents of the
 * folders Claude Code and Codex have already worked in.
 */
const PLACES: Record<DiskId, Place[]> = {
  found: [
    { path: "~/Code", kind: "holds", count: 14, found: "14 projects. Claude Code has worked in 6 of them." },
    { path: "~/Developer", kind: "holds", count: 3, found: "3 projects." },
  ],
  none: [
    { path: "~/Developer", kind: "new", count: 0, found: "New. Tug makes it, and each project gets a folder inside." },
  ],
  repo: [
    { path: "~/src", kind: "holds", count: 6, found: "6 projects, with meerkat, where Claude Code last worked." },
    { path: "~/src/meerkat", kind: "one", count: 1, found: "One project. Every session opens in it." },
  ],
};

type Opens = "ask" | "last";

interface Folder {
  places: Place[];
  pick: string;
  place: Place | undefined;
  other: string;
  opens: Opens;
  confirmed: boolean;
  setPick: (pick: string) => void;
  setOther: (path: string) => void;
  setOpens: (opens: Opens) => void;
  confirm: () => void;
}

function useFolder(disk: DiskId, confirmedAtFirst: boolean): Folder {
  const places = PLACES[disk];
  const home = (useHostFacts()?.home ?? "/Users/you").replace(/\/+$/, "");
  const [pick, setPick] = useState(places[0].path);
  const [other, setOther] = useState(`${home}/Projects`);
  const [opens, setOpens] = useState<Opens>("ask");
  const [confirmed, setConfirmed] = useState(confirmedAtFirst);
  return {
    places,
    pick,
    place: places.find((place) => place.path === pick),
    other,
    opens,
    confirmed,
    setPick,
    setOther,
    setOpens,
    confirm: () => setConfirmed(true),
  };
}

/** The chosen folder, in a few words, for the closed section. */
function folderSummary({ place, other }: Folder): string {
  if (place === undefined) return other;
  switch (place.kind) {
    case "holds":
      return `${place.path} · ${place.count} projects`;
    case "new":
      return `${place.path} · New`;
    case "one":
      return `${place.path} · One project`;
  }
}

/** What the two answers come to. */
function folderOutcome({ place, opens }: Folder): string {
  if (place === undefined) {
    return "Tug looks when you choose it: a git repository is one project, and any other folder is where projects live.";
  }
  switch (place.kind) {
    case "holds":
      return opens === "ask"
        ? `Each new session asks which of the ${place.count} projects in ${place.path} to open. New projects go in ${place.path}.`
        : `A new session opens in the project you last worked in. New projects go in ${place.path}.`;
    case "new":
      return `Your first session starts a new project inside ${place.path}. Nothing is ever opened in ${place.path} itself.`;
    case "one":
      return `Every new session opens in ${place.path}. Tug never asks which project.`;
  }
}

// ---- The type roles ----
//
// The panel has five kinds of text and no others:
//
//   Title      the panel's and each section's, from `TugSheetHeader`
//   Eyebrow    a group's name
//   Body       what something is or says: a value, a choice, a question
//   Secondary  what explains it: a name beside a value, a note, a finding
//   Badge      where something stands, or what kind of thing it is
//
// Body and Secondary are one size and one weight; only the ink differs. A
// path is Body in the code face. Buttons are the button's own.

type RoleProps = Omit<React.ComponentProps<typeof TugLabel>, "size" | "volume">;

function Eyebrow(props: RoleProps): React.ReactElement {
  return <TugLabel size="md" volume="eyebrow" {...props} />;
}

function Body(props: RoleProps): React.ReactElement {
  return <TugLabel size="lg" {...props} />;
}

function Secondary(props: RoleProps): React.ReactElement {
  return <TugLabel size="lg" volume="calm" {...props} />;
}

/**
 * A badge is one size, in four looks: filled for something to do, green for
 * settled, tinted blue for what Tug requires, outlined for what is optional.
 */
function Mark({
  look,
  children,
}: {
  look: "todo" | "settled" | "required" | "kind";
  children: string;
}): React.ReactElement {
  return look === "todo" ? (
    <TugBadge size="md" emphasis="filled" role="action">
      {children}
    </TugBadge>
  ) : look === "settled" ? (
    <TugBadge size="md" emphasis="tinted" role="success">
      {children}
    </TugBadge>
  ) : look === "required" ? (
    <TugBadge size="md" emphasis="tinted" role="action">
      {children}
    </TugBadge>
  ) : (
    <TugBadge size="md" emphasis="outlined" role="inherit">
      {children}
    </TugBadge>
  );
}

// ---- Small parts ----

function Verb({
  label,
  run,
  main = false,
  danger = false,
  disabled = false,
}: {
  label: string;
  run: () => void;
  /** The section's one filled button. */
  main?: boolean;
  danger?: boolean;
  disabled?: boolean;
}): React.ReactElement {
  return (
    <TugPushButton
      size="sm"
      emphasis={main ? "filled" : "outlined"}
      role={danger ? "danger" : "action"}
      // OpenAI's button reads exactly as its guidelines give it, case included.
      labelCase={label === CHATGPT_SIGN_IN_LABEL ? "plain" : "caps"}
      neverDefaultButton
      disabled={disabled}
      onClick={run}
    >
      {label}
    </TugPushButton>
  );
}

/** One fact in an open section: its name, where it stands, and what can be done. */
function Fact({
  name,
  detail,
  busy = false,
  children,
  below,
}: {
  name: string;
  detail: string;
  busy?: boolean;
  /** What can be done about it, on the trailing edge. */
  children?: React.ReactNode;
  /** A command or a confirm it opened, on lines of its own. */
  below?: React.ReactNode;
}): React.ReactElement {
  return (
    <div className="mk-cfs-fact">
      <div className="mk-cfs-fact-line">
        {/* A form row as macOS sets one: the name ends in a colon and is set
            against the value, so every value starts on one edge. */}
        <Secondary align="end" className="mk-cfs-fact-name">{`${name}:`}</Secondary>
        <Body maxLines={1} className="mk-cfs-fact-detail">
          {detail}
        </Body>
        {children !== undefined ? <span className="mk-cfs-fact-verbs">{children}</span> : null}
      </div>
      {busy ? (
        <div className="mk-cfs-fact-bar">
          <TugProgressIndicator variant="bar" state="running" size={6} aria-label="Working" />
        </div>
      ) : null}
      {below !== undefined ? <div className="mk-cfs-fact-below">{below}</div> : null}
    </div>
  );
}

function Command({ command, onRecheck }: { command: string; onRecheck: () => void }): React.ReactElement {
  return (
    <div className="mk-cfs-command">
      <SetupCommand command={command} onRecheck={onRecheck} testId="mockup-configure-tug" />
    </div>
  );
}

// ---- The sections ----

type SectionKey = "claude" | "codex" | "projects" | "git" | "github" | "gitlab";
type GroupId = "ai" | "projects" | "git";
type SectionState = "needs" | "busy" | "done" | "off";

interface Section {
  key: SectionKey;
  group: GroupId;
  icon: React.ReactNode;
  /** The question, or the name of what Tug cannot run without. */
  title: string;
  /** Where things stand; for a "no", what a "yes" would give. */
  summary: string;
  state: SectionState;
  /** The machine field holding the answer; absent where Tug requires a yes. */
  wanted?: keyof Machine;
  /** What the question is about, for the button that answers it yes. */
  tool?: string;
  /** What the tool is for, under the title while it is in use. */
  about?: string;
  /** What Tug found on this Mac, said under the question before it is answered. */
  found?: string;
  /** Found whole, so a yes has nothing left to set up. */
  ready?: boolean;
  /** Buttons for the section's own action row, at its bottom right. */
  actions?: React.ReactNode;
  /** A question the action row is asking, said in the section's own text above it. */
  confirm?: string;
  body: React.ReactNode;
}

const GROUPS: readonly { id: GroupId; title: string }[] = [
  { id: "ai", title: "AI" },
  { id: "projects", title: "Projects" },
  { id: "git", title: "git and code hosts" },
];

/** A code host for Lookout: its CLI, then its login. Tug runs neither command. */
function HostBody({
  cliName,
  install,
  login,
  account,
  cli,
  signedIn,
  onCli,
  onLogin,
}: {
  cliName: string;
  install: string;
  login: string;
  account: string;
  cli: "missing" | "done";
  signedIn: boolean;
  onCli: () => void;
  onLogin: () => void;
}): React.ReactElement {
  return (
    <>
      <Fact
        name={cliName}
        detail={cli === "done" ? "Installed" : "Run this in a terminal:"}
        below={cli === "done" ? undefined : <Command command={install} onRecheck={onCli} />}
      />
      {cli === "done" ? (
        <Fact
          name="Account"
          detail={signedIn ? account : "Run this in a terminal:"}
          below={signedIn ? undefined : <Command command={login} onRecheck={onLogin} />}
        />
      ) : null}
    </>
  );
}

function hostState(wanted: boolean, cli: "missing" | "done", signedIn: boolean): SectionState {
  return !wanted ? "off" : cli === "done" && signedIn ? "done" : "needs";
}

function ProjectsBody({
  folder,
  ids,
  first,
}: {
  folder: Folder;
  ids: { pick: string; opens: string };
  first: boolean;
}): React.ReactElement {
  const Host = useFileChooserHost({ onChange: folder.setOther, onSubmit: folder.confirm });
  return (
    <div className="mk-cfs-stack">
      <TugRadioGroup
        size="lg"
        aria-label="Where do your projects live?"
        value={folder.pick}
        senderId={ids.pick}
        items={[
          ...folder.places.map((place) => ({
            value: place.path,
            label: (
              <span className="mk-cfs-place">
                <Body mono>{place.path}</Body>
                <Secondary>{place.found}</Secondary>
              </span>
            ),
          })),
          { value: OTHER, label: <Body>Another folder…</Body> },
        ]}
      />
      {folder.pick === OTHER ? (
        <Host>
          <TugFileChooser
            value={folder.other}
            base={folder.other}
            kind="directory"
            size="md"
            aria-label="Projects folder"
          />
        </Host>
      ) : null}
      {folder.place?.kind === "holds" ? (
        <div className="mk-cfs-question">
          <Secondary>A new session opens…</Secondary>
          <TugRadioGroup
            size="lg"
            aria-label="A new session opens"
            value={folder.opens}
            senderId={ids.opens}
            items={[
              { value: "ask", label: <Body>By asking which project</Body> },
              { value: "last", label: <Body>In the project you last worked in</Body> },
            ]}
          />
        </div>
      ) : null}
      <Secondary>{folderOutcome(folder)}</Secondary>
      {first && !folder.confirmed ? (
        <TugSheetActions>
          <Verb label="Use This Folder" main run={folder.confirm} />
        </TugSheetActions>
      ) : null}
    </div>
  );
}

function useSections(hold: Hold, folder: Folder, first: boolean, ids: { pick: string; opens: string }): Section[] {
  const { machine: m, set, work } = hold;
  /** Whose Log Out is being asked about. */
  const [leaving, setLeaving] = useState<"claude" | "codex" | null>(null);

  const claude: Section = {
    key: "claude",
    group: "ai",
    icon: <Sparkles />,
    title: "Claude Code",
    confirm:
      leaving === "claude"
        ? "Log out of Claude? 2 sessions are working and will stop, and Tug can’t run a session until you log in again."
        : undefined,
    actions:
      leaving === "claude" ? (
        <>
          <Verb label="Cancel" run={() => setLeaving(null)} />
          <Verb
            label="Log Out"
            danger
            main
            run={() => {
              set({ login: "out" });
              setLeaving(null);
            }}
          />
        </>
      ) : m.claude === "done" && m.login === "in" ? (
        <Verb label="Log Out…" run={() => setLeaving("claude")} />
      ) : undefined,
    tool: "Claude Code",
    summary:
      m.claude !== "done"
        ? "Not installed. Tug needs it to run a session."
        : m.login === "in"
          ? "The engine Tug runs sessions on."
          : "Logged out. Tug needs a Claude login to run a session.",
    state: m.claude === "busy" || m.login === "busy" ? "busy" : m.claude === "done" && m.login === "in" ? "done" : "needs",
    body: (
      <>
        <Fact
          name="Version"
          detail={m.claude === "done" ? "2.1.311 · Up to date" : m.claude === "busy" ? "84 MB of 210 MB" : "Not installed · About 210 MB"}
          busy={m.claude === "busy"}
        >
          {m.claude === "missing" ? (
            <Verb label="Install" main run={() => work({ claude: "busy" }, { claude: "done" })} />
          ) : m.claude === "busy" ? (
            <Verb label="Cancel" run={() => set({ claude: "missing" })} />
          ) : undefined}
        </Fact>
        {m.claude === "done" ? (
          <Fact
            name="Account"
            detail={m.login === "in" ? `${EMAIL} · Claude Max` : m.login === "busy" ? "Finish in your browser." : "Logged out"}
            busy={m.login === "busy"}
          >
            {m.login === "in" ? undefined : m.login === "busy" ? (
              <Verb label="Cancel" run={() => set({ login: "out" })} />
            ) : (
              <Verb label="Log In" main run={() => work({ login: "busy" }, { login: "in" })} />
            )}
          </Fact>
        ) : null}
      </>
    ),
  };

  const codex: Section = {
    key: "codex",
    group: "ai",
    icon: <Bot />,
    tool: "Codex",
    found:
      m.codex !== "done"
        ? "Tug didn’t find Codex on this Mac. It is a second engine for sessions, on your ChatGPT plan."
        : m.chatgpt === "in"
          ? `Tug found Codex 0.179.0, logged in as ${EMAIL} on ChatGPT Plus.`
          : "Tug found Codex 0.179.0. Nobody is logged in to it.",
    ready: m.codex === "done" && m.chatgpt === "in",
    title: "Use OpenAI Codex too?",
    confirm:
      leaving === "codex"
        ? "Log out of ChatGPT? Sessions running on Codex will stop. Sessions on Claude keep working."
        : undefined,
    actions:
      leaving === "codex" ? (
        <>
          <Verb label="Cancel" run={() => setLeaving(null)} />
          <Verb
            label="Log Out"
            danger
            main
            run={() => {
              set({ chatgpt: "out" });
              setLeaving(null);
            }}
          />
        </>
      ) : m.codex === "done" && m.chatgpt === "in" ? (
        <Verb label="Log Out…" run={() => setLeaving("codex")} />
      ) : undefined,
    about: "A second engine for sessions, on your ChatGPT plan.",
    wanted: "codexWanted",
    summary: !m.codexWanted
      ? "A second engine for sessions, on your ChatGPT plan."
      : m.codex !== "done"
        ? "Not installed"
        : m.chatgpt === "in"
          ? `${EMAIL} · ChatGPT Plus`
          : "Logged out",
    state: !m.codexWanted
      ? "off"
      : m.chatgpt === "busy"
        ? "busy"
        : m.codex === "done" && m.chatgpt === "in"
          ? "done"
          : "needs",
    body:
      m.codex !== "done" ? (
        <Fact
          name="Version"
          detail="Not installed. Run this in a terminal:"
          below={<Command command="npm install -g @openai/codex@latest" onRecheck={() => set({ codex: "done" })} />}
        />
      ) : (
        <>
          <Fact name="Version" detail="0.179.0" />
          <Fact
            name="Account"
            detail={m.chatgpt === "in" ? `${EMAIL} · ChatGPT Plus` : m.chatgpt === "busy" ? "Finish in your browser." : "Logged out"}
            busy={m.chatgpt === "busy"}
          >
            {m.chatgpt === "in" ? undefined : m.chatgpt === "busy" ? (
              <Verb label="Cancel" run={() => set({ chatgpt: "out" })} />
            ) : (
              <Verb label={CHATGPT_SIGN_IN_LABEL} main run={() => work({ chatgpt: "busy" }, { chatgpt: "in" })} />
            )}
          </Fact>
        </>
      ),
  };

  const projects: Section = {
    key: "projects",
    group: "projects",
    icon: <FolderOpen />,
    title: "Where do your projects live?",
    tool: "Projects folder",
    summary: folder.confirmed ? folderSummary(folder) : `Tug suggests ${folder.places[0].path}.`,
    state: folder.confirmed ? "done" : "needs",
    body: <ProjectsBody folder={folder} ids={ids} first={first} />,
  };

  const git: Section = {
    key: "git",
    group: "git",
    icon: <GitBranch />,
    tool: "git",
    found:
      m.git === "done"
        ? "Tug found git 2.50.1. It is how Tug shows, saves and undoes changes."
        : "Tug didn’t find git on this Mac. Without it Tug can’t show, save or undo changes.",
    ready: m.git === "done",
    title: "Use git to track changes?",
    about: "How Tug shows, saves and undoes changes.",
    wanted: "gitWanted",
    summary: !m.gitWanted
      ? "Without git Tug can’t show, save or undo changes."
      : m.git === "done"
        ? "Version 2.50.1"
        : m.git === "busy"
          ? "Installing from Apple…"
          : "Not installed",
    state: !m.gitWanted ? "off" : m.git === "done" ? "done" : m.git === "busy" ? "busy" : "needs",
    body: (
      <Fact
        name="git"
        detail={
          m.git === "done"
            ? "Version 2.50.1"
            : m.git === "busy"
              ? "Follow Apple’s installer."
              : "From Apple’s Command Line Tools, about 3 GB"
        }
        busy={m.git === "busy"}
      >
        {m.git === "missing" ? (
          <Verb label="Install" main run={() => work({ git: "busy" }, { git: "done" })} />
        ) : m.git === "busy" ? (
          <Verb label="Recheck" run={() => set({ git: "done" })} />
        ) : undefined}
      </Fact>
    ),
  };

  const github: Section = {
    key: "github",
    group: "git",
    icon: <GitPullRequest />,
    tool: "GitHub",
    found:
      m.gh !== "done"
        ? "Tug didn’t find the GitHub CLI. With it, the Lookout card shows pull requests and reviews."
        : m.github === "in"
          ? "Tug found the GitHub CLI, logged in as samexample."
          : "Tug found the GitHub CLI. Nobody is logged in to it.",
    ready: m.gh === "done" && m.github === "in",
    title: "Use GitHub?",
    about: "Pull requests and reviews, in the Lookout card.",
    wanted: "githubWanted",
    summary: !m.githubWanted
      ? "Pull requests and reviews, in the Lookout card."
      : m.gh !== "done"
        ? "The GitHub CLI isn’t installed."
        : m.github === "in"
          ? "samexample"
          : "Logged out",
    state: hostState(m.githubWanted, m.gh, m.github === "in"),
    body: (
      <HostBody
        cliName="GitHub CLI"
        install="brew install gh"
        login="gh auth login"
        account="samexample"
        cli={m.gh}
        signedIn={m.github === "in"}
        onCli={() => set({ gh: "done" })}
        onLogin={() => set({ github: "in" })}
      />
    ),
  };

  const gitlab: Section = {
    key: "gitlab",
    group: "git",
    icon: <GitMerge />,
    tool: "GitLab",
    found:
      m.glab !== "done"
        ? "Tug didn’t find the GitLab CLI. With it, the Lookout card shows merge requests and reviews."
        : m.gitlab === "in"
          ? "Tug found the GitLab CLI, logged in as samexample on gitlab.com."
          : "Tug found the GitLab CLI. Nobody is logged in to it.",
    ready: m.glab === "done" && m.gitlab === "in",
    title: "Use GitLab?",
    about: "Merge requests and reviews, in the Lookout card.",
    wanted: "gitlabWanted",
    summary: !m.gitlabWanted
      ? "Merge requests and reviews, in the Lookout card."
      : m.glab !== "done"
        ? "The GitLab CLI isn’t installed."
        : m.gitlab === "in"
          ? "samexample · gitlab.com"
          : "Logged out",
    state: hostState(m.gitlabWanted, m.glab, m.gitlab === "in"),
    body: (
      <HostBody
        cliName="GitLab CLI"
        install="brew install glab"
        login="glab auth login"
        account="samexample · gitlab.com"
        cli={m.glab}
        signedIn={m.gitlab === "in"}
        onCli={() => set({ glab: "done" })}
        onLogin={() => set({ gitlab: "in" })}
      />
    ),
  };

  return [claude, codex, projects, git, github, gitlab];
}


/** The header icon says where the section stands. */
const STATE_TONE: Record<SectionState, TugSheetIconTone> = {
  needs: "active",
  busy: "active",
  done: "success",
  off: "muted",
};

/** Tug cannot run until this section is settled. */
function unmet(section: Section): boolean {
  return section.wanted === undefined && section.state !== "done";
}

/**
 * Where a section stands, as a badge at the far end of its group's header,
 * apart from the group's label: filled when the user has something to do,
 * green when it is settled, quiet when it is only on offer.
 */
function Standing({ section }: { section: Section }): React.ReactElement {
  const name = section.tool ?? "";
  if (section.state === "done") {
    return (
      <Mark look="settled">{`${name} ${section.wanted === undefined ? "ready" : "in use"}`}</Mark>
    );
  }
  if (section.state === "off") return <Mark look="kind">{`${name} optional`}</Mark>;
  return <Mark look="todo">{`Set up ${name}`}</Mark>;
}

/**
 * The groups open when the panel comes up: the first one Tug cannot run
 * without. What is settled and what is optional stay closed, for the user to
 * open.
 */
function openAtFirst(entry: EntryId, sections: Section[]): GroupId[] {
  if (entry === "logout") return ["ai"];
  // Never a panel of closed headers: with nothing unmet, the first group is
  // open, so there is always something to read.
  return [sections.find(unmet)?.group ?? GROUPS[0].id];
}

/**
 * One section, in the sheet's own header: icon, title and description. What
 * it holds stands under the title, and every answer is a button in the
 * sheet's action row. Nothing in a section folds; its group does.
 */
function SectionFrame({
  section,
  onAnswer,
}: {
  section: Section;
  /** Yes or no to an optional section's question. */
  onAnswer: (yes: boolean) => void;
}): React.ReactElement {
  const { state } = section;
  const optional = section.wanted !== undefined;
  return (
    <section className="mk-cfs-section" data-section={section.key} data-state={state}>
      <TugSheetHeader
        className="mk-cfs-section-header"
        size="lg"
        icon={section.icon}
        iconTone={STATE_TONE[state]}
        title={section.title}
        description={section.summary}
        trailing={
          // Every section says which kind it is, so every title row is one height.
          optional ? <Mark look="kind">Optional</Mark> : <Mark look="required">Required</Mark>
        }
      />
      {state === "off" ? (
        <TugSheetActions>
          <Verb
            label={`${section.ready === true ? "Use" : "Set Up"} ${section.tool ?? ""}`}
            run={() => onAnswer(true)}
          />
        </TugSheetActions>
      ) : (
        <>
          <div className="mk-cfs-body">{section.body}</div>
          {/* The confirm is the section's own row turned to a question: no frame inside the frame. */}
          {section.confirm !== undefined ? (
            <div className="mk-cfs-confirm">
              <Body>{section.confirm}</Body>
            </div>
          ) : null}
          {optional || section.actions !== undefined ? (
            <TugSheetActions>
              {optional && section.confirm === undefined ? (
                <Verb label={`Stop Using ${section.tool ?? ""}`} run={() => onAnswer(false)} />
              ) : null}
              {section.actions}
            </TugSheetActions>
          ) : null}
        </>
      )}
    </section>
  );
}

// ---- The panel ----

function Panel({ hold, entry, disk }: { hold: Hold; entry: EntryId; disk: DiskId }): React.ReactElement {
  const first = entry === "first";
  const folder = useFolder(disk, !first);
  const base = useId();
  const id = (name: string): string => `${base}-${name}`;
  // A tool not in use says what Tug found; one in use says what it is for,
  // since its body says the rest.
  const sections = useSections(hold, folder, first, { pick: id("pick"), opens: id("opens") }).map(
    (section): Section => {
      if (section.wanted === undefined) return section;
      const summary = section.state === "off" ? section.found : section.about;
      return { ...section, summary: summary ?? section.summary };
    },
  );
  const [open, setOpen] = useState<GroupId[]>(() => openAtFirst(entry, sections));
  const [started, setStarted] = useState(false);

  // When a requirement is met, the group holding the next unmet one opens
  // beneath it. Nothing optional ever opens by itself.
  const met = sections.filter((section) => !unmet(section)).map((section) => section.key);
  const [seen, setSeen] = useState(met);
  if (seen.join() !== met.join()) {
    setSeen(met);
    const next = sections.find(unmet);
    if (met.length > seen.length && next !== undefined && !open.includes(next.group)) setOpen([...open, next.group]);
  }

  const { ResponderScope, responderRef } = useResponderForm({
    toggleSectionMulti: { [id("groups")]: (groups) => setOpen(groups as GroupId[]) },
    selectValue: {
      [id("pick")]: folder.setPick,
      [id("opens")]: (value) => folder.setOpens(value as Opens),
    },
  });

  if (started) {
    return (
      <div role="status">
        <Body>
          {folder.place?.kind === "one"
            ? `The panel closes and a session opens in ${folder.place.path}.`
            : folder.place?.kind === "new"
              ? `The panel closes and Tug asks what to name the first project in ${folder.place.path}.`
              : `The panel closes and the project picker opens on ${folder.place?.path ?? folder.other}.`}
        </Body>
      </div>
    );
  }

  // Only what is required holds Start back.
  const missing = sections.filter(unmet).map((section) => section.tool ?? "");

  return (
    <ResponderScope>
      <div
        className="mk-cfs-panel"
        ref={responderRef as (el: HTMLDivElement | null) => void}
        role="group"
        aria-label="Configure Tug"
      >
        <TugSheetHeader size="lg" icon={<Rocket />} iconTone="active" title="Configure Tug" />
        <TugAccordion
          type="multiple"
          variant="plain"
          chevron="end"
          contentInset="none"
          senderId={id("groups")}
          value={open}
        >
          {GROUPS.map((group) => {
            const held = sections.filter((section) => section.group === group.id);
            return (
              <TugAccordionItem
                key={group.id}
                value={group.id}
                variant="section"
                trigger={
                  <Eyebrow>{group.title}</Eyebrow>
                }
                // A closed group still says where each of its sections stands.
                trailing={
                  <span className="mk-cfs-standing">
                    {held.map((section) => (
                      <Standing key={section.key} section={section} />
                    ))}
                  </span>
                }
              >
                <div className="mk-cfs-group">
                  {held.map((section) => (
                    <SectionFrame
                      key={section.key}
                      section={section}
                      onAnswer={(yes) => hold.set({ [section.wanted as keyof Machine]: yes })}
                    />
                  ))}
                </div>
              </TugAccordionItem>
            );
          })}
        </TugAccordion>
        <TugSheetActions
          status={
            <Secondary>{missing.length > 0 ? `Still needed: ${missing.join(", ")}.` : ""}</Secondary>
          }
        >
          <TugPushButton
            size="sm"
            emphasis={first ? "filled" : "primary"}
            role="action"
            neverDefaultButton
            disabled={missing.length > 0}
            onClick={first ? () => setStarted(true) : undefined}
          >
            {first ? "Start" : "Done"}
          </TugPushButton>
        </TugSheetActions>
      </div>
    </ResponderScope>
  );
}

/**
 * The Mac a visit starts on. First launch has no answers yet, so every
 * optional tool starts not in use, whatever is installed.
 */
function machineFor(entry: EntryId, mac: MacId): Machine {
  return entry === "first"
    ? { ...MACS[mac], codexWanted: false, gitWanted: false, githubWanted: false, gitlabWanted: false }
    : MACS[mac];
}

// ---- The card ----

function MockupConfigureTugSections(): React.ReactElement {
  const [entry, setEntry] = useState<EntryId>("first");
  const [mac, setMac] = useState<MacId>("yours");
  const [disk, setDisk] = useState<DiskId>("found");
  // A new take on the panel, so nothing picked or opened outlives a reset.
  const [take, setTake] = useState(0);
  const hold = useMachine(machineFor("first", "yours"));

  const load = (next: MacId): void => {
    setMac(next);
    hold.load(machineFor(entry, next));
    setTake((n) => n + 1);
  };

  const entrySender = useId();
  const macSender = useId();
  const diskSender = useId();
  const { ResponderScope, responderRef } = useResponderForm({
    selectValue: {
      [entrySender]: (v) => {
        setEntry(v as EntryId);
        // Each visit starts from the Mac as the switch gives it.
        hold.load(machineFor(v as EntryId, mac));
        setTake((n) => n + 1);
      },
      [macSender]: (v) => load(v as MacId),
      [diskSender]: (v) => {
        setDisk(v as DiskId);
        setTake((n) => n + 1);
      },
    },
  });

  return (
    <ResponderScope>
      <div className="mk-content" ref={responderRef as (el: HTMLDivElement | null) => void}>
        <section className="mk-section">
          <div className="mk-cfs-controls">
            <TugSegmentedControl size="sm" items={ENTRY_ITEMS} value={entry} senderId={entrySender} />
            <TugSegmentedControl size="sm" items={MAC_ITEMS} value={mac} senderId={macSender} />
            <TugSegmentedControl size="sm" items={DISK_ITEMS} value={disk} senderId={diskSender} />
            <TugPushButton size="sm" emphasis="ghost" onClick={() => load(mac)}>
              Start Over
            </TugPushButton>
          </div>
          <TugLabel size="2xs" volume="calm">
            {`${ENTRY_NOTE[entry]} The third switch says what Tug finds when it looks for your projects.`}
          </TugLabel>
          <Panel key={take} hold={hold} entry={entry} disk={disk} />
        </section>
      </div>
    </ResponderScope>
  );
}

export const mockup: MockupDef = {
  name: "configure-tug",
  title: "Configure Tug",
  blurb:
    "Groups fold; only an unmet requirement opens by itself. Optional tools are added by a button, Log Out is asked inside its section, and the projects folder is a suggestion with what it holds.",
  icon: "Rocket",
  size: {
    min: { width: 480, height: 420 },
    preferred: { width: 700, height: 900 },
  },
  component: () => <MockupConfigureTugSections />,
};
