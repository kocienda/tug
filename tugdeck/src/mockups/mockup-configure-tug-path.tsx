/**
 * mockup-configure-tug-path.tsx — Configure Tug as two screens: can first launch ask
 * one thing at a time, and can the later visit be a place to look things up
 * instead of the same checklist again?
 *
 * **First launch** is a path. One step is open, with its controls and the one
 * filled button; a finished step is a single line with its green check; what is
 * still to come is a dim title. Finishing a step closes it and opens the next.
 * A step that is already done when the wizard opens is only ever its line, and
 * a choice nobody needs yet (an update, a log out, a second account, GitHub) is
 * not here.
 *
 * The folder is the last step and its button starts the session, so nothing
 * waits below it. **No choice is ever put without an answer already picked**:
 * the folder's own contents pick one when they can, and a folder that says
 * nothing is taken as one project, because then a session opens in it and there
 * is nothing further to choose.
 *
 * **Later** is grouped by service, with no step, dot or check: what it is, whose
 * account, and what can be done about it.
 *
 * The machine is pretend. Every button works and nothing it does is real.
 */

import "./mockup.css";
import "./mockup-configure-tug-path.css";

import React, { useEffect, useId, useLayoutEffect, useRef, useState } from "react";
import { Circle, CircleCheck, CircleMinus, Rocket } from "lucide-react";

import { CHATGPT_SIGN_IN_LABEL } from "@/components/chrome/configure-tug-copy";
import { SetupCommand } from "@/components/chrome/setup-command";
import { animate } from "@/components/tugways/tug-animator";
import { TugFileChooser, useFileChooserHost } from "@/components/tugways/tug-file-chooser";
import { TugInput } from "@/components/tugways/tug-input";
import { TugLabel } from "@/components/tugways/tug-label";
import { TugProgressIndicator } from "@/components/tugways/tug-progress-indicator";
import { TugPushButton } from "@/components/tugways/tug-push-button";
import { TugRadioGroup } from "@/components/tugways/tug-radio-group";
import { TugSegmentedControl } from "@/components/tugways/tug-segmented-control";
import { useResponderForm } from "@/components/tugways/use-responder-form";
import { useHostFacts } from "@/lib/host-facts-store";

import type { MockupDef } from "./mockup-registry";

// ---- The pretend machine ----

interface Machine {
  git: "missing" | "busy" | "skipped" | "done";
  claude: "missing" | "busy" | "done";
  login: "out" | "busy" | "in";
  codex: "missing" | "done";
  chatgpt: "out" | "busy" | "in";
  key: "none" | "added";
  codexSkipped: boolean;
  gh: "missing" | "done";
  github: "out" | "in";
}

const NEW_MAC: Machine = {
  git: "missing",
  claude: "missing",
  login: "out",
  codex: "missing",
  chatgpt: "out",
  key: "none",
  codexSkipped: false,
  gh: "missing",
  github: "out",
};

const READY: Machine = {
  ...NEW_MAC,
  git: "done",
  claude: "done",
  login: "in",
  codex: "done",
  chatgpt: "in",
};

type ScenarioId = "ready" | "new" | "codex" | "out";
type ScreenId = "first" | "later";
/** What looking at the folder finds. */
type FolderKind = "empty" | "repository" | "many";
/** Whether sessions open in the folder or in a project inside it. */
type FolderUse = "project" | "projects";

const SCENARIOS: Record<ScenarioId, Machine> = {
  ready: READY,
  new: NEW_MAC,
  codex: { ...READY, chatgpt: "out" },
  out: { ...READY, login: "out" },
};

const SCREEN_ITEMS = [
  { value: "first", label: "First Launch" },
  { value: "later", label: "Later" },
];

const SCENARIO_ITEMS = [
  { value: "ready", label: "Your Mac" },
  { value: "new", label: "New Mac" },
  { value: "codex", label: "Codex, No Account" },
  { value: "out", label: "Claude Logged Out" },
];

const FOLDER_ITEMS = [
  { value: "empty", label: "Empty Folder" },
  { value: "repository", label: "One Repository" },
  { value: "many", label: "Many" },
];

const FOLDER_LEAF: Record<FolderKind, string> = { empty: "tug", repository: "src/meerkat", many: "Code" };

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

function useMachine(): Hold {
  const [machine, setMachine] = useState<Machine>(READY);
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

// ---- The folder: always answered ----

/** The answer a folder starts with: its own where it has one, else one project. */
const DEFAULT_USE: Record<FolderKind, FolderUse> = {
  empty: "project",
  repository: "project",
  many: "projects",
};

/** What was found, and what it means for a session, under the field. */
function folderNote(kind: FolderKind, use: FolderUse): string {
  switch (kind) {
    case "empty":
      return use === "project"
        ? "Nothing here yet. Sessions open in this folder."
        : "Nothing here yet. Each session asks which project to open.";
    case "repository":
      return use === "project"
        ? "This is a git repository. Sessions open in it."
        : "This is a single git repository. If your other projects sit beside it, choose the folder that holds them all.";
    case "many":
      return use === "projects"
        ? "Holds 14 repositories. Each session asks which one to open."
        : "Holds 14 repositories. Sessions open in the folder itself.";
  }
}

interface Folder {
  kind: FolderKind;
  path: string;
  use: FolderUse;
  setPath: (path: string) => void;
  setUse: (use: FolderUse) => void;
}

function useFolderChoice(kind: FolderKind): Folder {
  const home = useHostFacts()?.home ?? "/Users/you";
  const [draft, setDraft] = useState<string | null>(null);
  const [picked, setPicked] = useState<FolderUse | null>(null);
  return {
    kind,
    path: draft ?? `${home.replace(/\/+$/, "")}/${FOLDER_LEAF[kind]}`,
    use: picked ?? DEFAULT_USE[kind],
    // A pick belongs to the folder it was made for.
    setPath: (path) => {
      setDraft(path);
      setPicked(null);
    },
    setUse: setPicked,
  };
}

/** The choice, the folder, and what the two of them come to. */
function FolderFields({ folder, onSubmit }: { folder: Folder; onSubmit: () => void }): React.ReactElement {
  const sender = useId();
  const { ResponderScope, responderRef } = useResponderForm({
    selectValue: { [sender]: (v) => folder.setUse(v as FolderUse) },
  });
  const Host = useFileChooserHost({ onChange: folder.setPath, onSubmit });
  return (
    <>
      <ResponderScope>
        <div ref={responderRef as (el: HTMLDivElement | null) => void}>
          <TugRadioGroup
            size="sm"
            aria-label="Where do you work?"
            value={folder.use}
            senderId={sender}
            items={[
              { value: "project", label: "In one project" },
              { value: "projects", label: "In a folder of projects" },
            ]}
          />
        </div>
      </ResponderScope>
      <Host>
        <TugFileChooser
          value={folder.path}
          base={folder.path}
          kind="directory"
          size="md"
          aria-label={folder.use === "project" ? "Project folder" : "Folder of projects"}
        />
      </Host>
      <p className="mk-cfg-note">{folderNote(folder.kind, folder.use)}</p>
    </>
  );
}

// ---- The OpenAI API key ----

function KeyFields({
  backLabel,
  onAdd,
  onBack,
}: {
  backLabel: string;
  onAdd: () => void;
  onBack: () => void;
}): React.ReactElement {
  const [empty, setEmpty] = useState(true);
  return (
    <>
      <TugInput
        size="md"
        type="password"
        autoComplete="off"
        placeholder="sk-…"
        aria-label="OpenAI API key"
        onChange={(event) => setEmpty(event.target.value.trim() === "")}
      />
      <div className="mk-cfg-verbs">
        <Verb label={backLabel} run={onBack} />
        <Verb label="Add Key" run={onAdd} main disabled={empty} />
      </div>
    </>
  );
}

function Verb({
  label,
  run,
  main = false,
  disabled = false,
}: {
  label: string;
  run: () => void;
  /** The step's one filled button. */
  main?: boolean;
  disabled?: boolean;
}): React.ReactElement {
  return (
    <TugPushButton
      size="sm"
      emphasis={main ? "filled" : "outlined"}
      role="action"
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

// ---- First launch ----

interface Step {
  key: string;
  /** Its short name, on its line before and after its turn. */
  name: string;
  /** Finished, or passed by; absent while it still wants the user. */
  settled?: { detail: string; skipped?: boolean };
  /** What the step says and offers while it is the open one. */
  title: string;
  why?: string;
  busy?: boolean;
  body: React.ReactNode;
}

function codexAccount(m: Machine): string | null {
  if (m.chatgpt === "in") return `${EMAIL} · ChatGPT Plus`;
  if (m.key === "added") return "API key ending in 4f2a";
  return null;
}

/** Using an account with Codex, or going on without one. */
function CodexBody({ hold }: { hold: Hold }): React.ReactElement {
  const { machine: m, set, work } = hold;
  const [keying, setKeying] = useState(false);
  if (m.chatgpt === "busy") {
    return (
      <div className="mk-cfg-verbs">
        <Verb label="Cancel" run={() => set({ chatgpt: "out" })} />
      </div>
    );
  }
  if (keying) return <KeyFields backLabel="Back" onAdd={() => set({ key: "added" })} onBack={() => setKeying(false)} />;
  return (
    <div className="mk-cfg-verbs">
      <Verb label="Skip" run={() => set({ codexSkipped: true })} />
      <span className="mk-cfg-push" />
      <Verb label="Use an API Key" run={() => setKeying(true)} />
      <Verb label={CHATGPT_SIGN_IN_LABEL} main run={() => work({ chatgpt: "busy" }, { chatgpt: "in" })} />
    </div>
  );
}

function firstLaunchSteps(hold: Hold, folder: Folder, onStart: () => void): Step[] {
  const { machine: m, set, work } = hold;

  const git: Step = {
    key: "git",
    name: "git",
    ...(m.git === "done"
      ? { settled: { detail: "Version 2.50.1" } }
      : m.git === "skipped"
        ? { settled: { detail: "Skipped", skipped: true } }
        : {}),
    title: "Install git",
    why:
      m.git === "busy"
        ? "Follow Apple’s installer. This moves on when it finishes."
        : "Tug uses git to show and save changes. It comes from Apple, about 3 GB.",
    busy: m.git === "busy",
    body: (
      <div className="mk-cfg-verbs">
        {m.git === "busy" ? (
          <Verb label="Recheck" run={() => set({ git: "done" })} />
        ) : (
          <>
            <Verb label="Skip" run={() => set({ git: "skipped" })} />
            <span className="mk-cfg-push" />
            <Verb label="Install" main run={() => work({ git: "busy" }, { git: "done" })} />
          </>
        )}
      </div>
    ),
  };

  // Installing it and logging in to it are two turns of the one step.
  const claude: Step =
    m.claude !== "done"
      ? {
          key: "claude",
          name: "Claude Code",
          title: "Install Claude Code",
          why: m.claude === "busy" ? "84 MB of 210 MB" : "It does the work in a session. About 210 MB.",
          busy: m.claude === "busy",
          body: (
            <div className="mk-cfg-verbs">
              {m.claude === "busy" ? (
                <Verb label="Cancel" run={() => set({ claude: "missing" })} />
              ) : (
                <Verb label="Install" main run={() => work({ claude: "busy" }, { claude: "done" })} />
              )}
            </div>
          ),
        }
      : {
          key: "claude",
          name: "Claude Code",
          ...(m.login === "in" ? { settled: { detail: `${EMAIL} · Claude Max` } } : {}),
          title: "Log in to Claude",
          why: m.login === "busy" ? "Finish in your browser." : "Uses your Claude plan. Opens your browser.",
          busy: m.login === "busy",
          body: (
            <div className="mk-cfg-verbs">
              {m.login === "busy" ? (
                <Verb label="Cancel" run={() => set({ login: "out" })} />
              ) : (
                <Verb label="Log In" main run={() => work({ login: "busy" }, { login: "in" })} />
              )}
            </div>
          ),
        };

  const account = codexAccount(m);
  const codex: Step = {
    key: "codex",
    name: "OpenAI Codex",
    ...(account !== null
      ? { settled: { detail: account } }
      : m.codexSkipped
        ? { settled: { detail: "Skipped", skipped: true } }
        : {}),
    title: "Use OpenAI Codex too?",
    why:
      m.chatgpt === "busy"
        ? "Finish in your browser."
        : "Codex is on this Mac. With an account, sessions can use it as well as Claude.",
    busy: m.chatgpt === "busy",
    body: <CodexBody hold={hold} />,
  };

  const where: Step = {
    key: "folder",
    name: "Where you work",
    title: "Where do you work?",
    body: (
      <>
        <FolderFields folder={folder} onSubmit={onStart} />
        <div className="mk-cfg-verbs">
          <Verb label="Start" main run={onStart} />
        </div>
      </>
    ),
  };

  // Codex that isn't installed is nothing to ask about here.
  return [git, claude, ...(m.codex === "done" ? [codex] : []), where];
}

function StepLine({ step }: { step: Step }): React.ReactElement {
  const { settled } = step;
  const [state, Icon] =
    settled === undefined
      ? (["ahead", Circle] as const)
      : settled.skipped === true
        ? (["skipped", CircleMinus] as const)
        : (["done", CircleCheck] as const);
  return (
    <li className="mk-cfg-line" data-step={step.key} data-state={state}>
      <Icon className="mk-cfg-line-icon" size={18} aria-hidden="true" />
      <span className="mk-cfg-line-name">{step.name}</span>
      {settled !== undefined ? <span className="mk-cfg-line-detail">{settled.detail}</span> : null}
    </li>
  );
}

function OpenStep({ step, arrives }: { step: Step; arrives: boolean }): React.ReactElement {
  const ref = useRef<HTMLLIElement>(null);
  // Once, as it mounts: the step takes its turn rather than appearing.
  const arriving = useRef(arrives);
  useLayoutEffect(() => {
    if (!arriving.current || ref.current === null) return;
    arriving.current = false;
    animate(
      ref.current,
      [
        { opacity: 0, transform: "translateY(-6px)" },
        { opacity: 1, transform: "translateY(0)" },
      ],
      { key: "mk-cfg-open", duration: "--tug-motion-duration-moderate", easing: "ease-out" },
    );
  }, []);
  return (
    <li ref={ref} className="mk-cfg-open" data-step={step.key} aria-current="step">
      <h3 className="mk-cfg-open-title">{step.title}</h3>
      {step.why !== undefined ? <p className="mk-cfg-note">{step.why}</p> : null}
      {step.busy === true ? (
        <TugProgressIndicator variant="bar" state="running" size={6} aria-label="Working" />
      ) : null}
      {step.body}
    </li>
  );
}

function FirstLaunch({
  hold,
  folder,
  onStart,
}: {
  hold: Hold;
  folder: Folder;
  onStart: () => void;
}): React.ReactElement {
  const steps = firstLaunchSteps(hold, folder, onStart);
  const open = steps.find((step) => step.settled === undefined);
  const last = open?.key === "folder";
  // The step the wizard opened on is simply there.
  const first = useRef(open?.title);
  return (
    <>
      <ol className="mk-cfg-path">
        {steps.map((step) =>
          step === open ? (
            // Keyed by title, so each turn of a step arrives as a new one.
            <OpenStep key={step.title} step={step} arrives={step.title !== first.current} />
          ) : (
            <StepLine key={step.key} step={step} />
          ),
        )}
      </ol>
      {last ? (
        <p className="mk-cfg-foot-note">
          {hold.machine.codex === "done" ? "Add GitHub" : "Add OpenAI Codex or GitHub"} later in Tug ▸ Configure Tug.
        </p>
      ) : null}
    </>
  );
}

// ---- Later ----

function Fact({
  name,
  detail,
  children,
  below,
}: {
  name: string;
  detail: string;
  /** What can be done about it, on the trailing edge. */
  children?: React.ReactNode;
  /** A field or a command it opened, on lines of its own. */
  below?: React.ReactNode;
}): React.ReactElement {
  return (
    <div className="mk-cfg-fact">
      <div className="mk-cfg-fact-line">
        <span className="mk-cfg-fact-name">{name}</span>
        <span className="mk-cfg-fact-detail">{detail}</span>
        {children !== undefined ? <span className="mk-cfg-fact-verbs">{children}</span> : null}
      </div>
      {below !== undefined ? <div className="mk-cfg-fact-below">{below}</div> : null}
    </div>
  );
}

function Group({ title, children }: { title: string; children: React.ReactNode }): React.ReactElement {
  const id = useId();
  return (
    <section className="mk-cfg-group" aria-labelledby={id}>
      <TugLabel id={id} size="2xs" volume="eyebrow">
        {title}
      </TugLabel>
      <div className="mk-cfg-group-body">{children}</div>
    </section>
  );
}

function Command({ command, onRecheck }: { command: string; onRecheck: () => void }): React.ReactElement {
  return (
    <div className="mk-cfg-command">
      <SetupCommand command={command} onRecheck={onRecheck} testId="mockup-configure-tug" />
    </div>
  );
}

function Later({ hold, folder }: { hold: Hold; folder: Folder }): React.ReactElement {
  const { machine: m, set, work } = hold;
  const [keying, setKeying] = useState(false);
  const [changing, setChanging] = useState(false);
  const before = useRef({ path: folder.path, use: folder.use });
  const change = (): void => {
    before.current = { path: folder.path, use: folder.use };
    setChanging(true);
  };
  const cancelChange = (): void => {
    folder.setPath(before.current.path);
    folder.setUse(before.current.use);
    setChanging(false);
  };
  const plan = m.chatgpt === "in";
  return (
    <div className="mk-cfg-groups">
      <Group title="Claude Code">
        <Fact
          name="Version"
          detail={m.claude === "done" ? "2.1.311 · Up to date" : m.claude === "busy" ? "Installing…" : "Not installed"}
        >
          {m.claude === "missing" ? (
            <Verb label="Install" run={() => work({ claude: "busy" }, { claude: "done" })} />
          ) : undefined}
        </Fact>
        {m.claude === "done" ? (
          <Fact
            name="Account"
            detail={m.login === "in" ? `${EMAIL} · Claude Max` : m.login === "busy" ? "Finish in your browser." : "Logged out"}
          >
            {m.login === "in" ? (
              <Verb label="Log Out…" run={() => set({ login: "out" })} />
            ) : m.login === "busy" ? (
              <Verb label="Cancel" run={() => set({ login: "out" })} />
            ) : (
              <Verb label="Log In" run={() => work({ login: "busy" }, { login: "in" })} />
            )}
          </Fact>
        ) : null}
      </Group>

      <Group title="OpenAI Codex">
        {m.codex !== "done" ? (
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
              detail={plan ? `${EMAIL} · ChatGPT Plus` : m.chatgpt === "busy" ? "Finish in your browser." : "Logged out"}
            >
              {plan ? (
                <Verb label="Log Out…" run={() => set({ chatgpt: "out" })} />
              ) : m.chatgpt === "busy" ? (
                <Verb label="Cancel" run={() => set({ chatgpt: "out" })} />
              ) : (
                <Verb label={CHATGPT_SIGN_IN_LABEL} run={() => work({ chatgpt: "busy" }, { chatgpt: "in" })} />
              )}
            </Fact>
            <Fact
              name="API key"
              detail={m.key === "added" ? `Ends in 4f2a · ${plan ? "Not in use" : "Billed per token"}` : "None"}
              below={
                keying ? (
                  <KeyFields
                    backLabel="Cancel"
                    onAdd={() => {
                      set({ key: "added" });
                      setKeying(false);
                    }}
                    onBack={() => setKeying(false)}
                  />
                ) : undefined
              }
            >
              {m.key === "added" ? (
                <Verb label="Remove" run={() => set({ key: "none" })} />
              ) : keying ? undefined : (
                <Verb label="Add…" run={() => setKeying(true)} />
              )}
            </Fact>
          </>
        )}
      </Group>

      <Group title="Projects">
        <Fact
          name={folder.use === "project" ? "Project" : "Folder"}
          detail={changing ? "" : folder.path}
          below={
            changing ? (
              <>
                <FolderFields folder={folder} onSubmit={() => setChanging(false)} />
                <div className="mk-cfg-verbs">
                  <Verb label="Cancel" run={cancelChange} />
                  <Verb label="Save" main run={() => setChanging(false)} />
                </div>
              </>
            ) : undefined
          }
        >
          {changing ? undefined : <Verb label="Change…" run={change} />}
        </Fact>
      </Group>

      <Group title="git and GitHub">
        <Fact name="git" detail={m.git === "done" ? "2.50.1" : m.git === "busy" ? "Installing from Apple…" : "Not installed"}>
          {m.git === "missing" || m.git === "skipped" ? (
            <Verb label="Install" run={() => work({ git: "busy" }, { git: "done" })} />
          ) : undefined}
        </Fact>
        {m.gh !== "done" ? (
          <Fact
            name="GitHub CLI"
            detail="Lookout needs it. Run this in a terminal:"
            below={<Command command="brew install gh" onRecheck={() => set({ gh: "done" })} />}
          />
        ) : m.github === "in" ? (
          <Fact name="GitHub" detail="samexample" />
        ) : (
          <Fact
            name="GitHub"
            detail="Logged out. Run this in a terminal:"
            below={<Command command="gh auth login" onRecheck={() => set({ github: "in" })} />}
          />
        )}
      </Group>
    </div>
  );
}

// ---- The panel ----

function Panel({ hold, screen, kind }: { hold: Hold; screen: ScreenId; kind: FolderKind }): React.ReactElement {
  const folder = useFolderChoice(kind);
  const [started, setStarted] = useState(false);
  if (started) {
    return (
      <p className="mk-cfg-started" role="status">
        {folder.use === "project"
          ? `The wizard closes and a session opens in ${folder.path}.`
          : `The wizard closes and the project picker opens on ${folder.path}.`}
      </p>
    );
  }
  return (
    <div className="mk-cfg-panel" data-screen={screen} role="group" aria-label="Configure Tug">
      <header className="mk-cfg-head">
        <Rocket className="mk-cfg-head-icon" aria-hidden="true" />
        <span className="mk-cfg-title">Configure Tug</span>
      </header>
      {screen === "first" ? (
        <FirstLaunch hold={hold} folder={folder} onStart={() => setStarted(true)} />
      ) : (
        <>
          <Later hold={hold} folder={folder} />
          <footer className="mk-cfg-foot">
            <TugPushButton size="sm" emphasis="primary" role="action" neverDefaultButton>
              Done
            </TugPushButton>
          </footer>
        </>
      )}
    </div>
  );
}

// ---- The card ----

function MockupConfigureTug(): React.ReactElement {
  const [screen, setScreen] = useState<ScreenId>("first");
  const [scenario, setScenario] = useState<ScenarioId>("ready");
  const [kind, setKind] = useState<FolderKind>("empty");
  // A new take on the panel, so nothing typed or picked outlives a reset.
  const [take, setTake] = useState(0);
  const hold = useMachine();

  const load = (id: ScenarioId): void => {
    setScenario(id);
    hold.load(SCENARIOS[id]);
    setTake((n) => n + 1);
  };

  const screenSender = useId();
  const scenarioSender = useId();
  const folderSender = useId();
  const { ResponderScope, responderRef } = useResponderForm({
    selectValue: {
      [screenSender]: (v) => {
        setScreen(v as ScreenId);
        setTake((n) => n + 1);
      },
      [scenarioSender]: (v) => load(v as ScenarioId),
      [folderSender]: (v) => {
        setKind(v as FolderKind);
        setTake((n) => n + 1);
      },
    },
  });

  return (
    <ResponderScope>
      <div className="mk-content" ref={responderRef as (el: HTMLDivElement | null) => void}>
        <section className="mk-section">
          <div className="mk-cfg-controls">
            <TugSegmentedControl size="sm" items={SCREEN_ITEMS} value={screen} senderId={screenSender} />
            <TugSegmentedControl size="sm" items={SCENARIO_ITEMS} value={scenario} senderId={scenarioSender} />
            <TugSegmentedControl size="sm" items={FOLDER_ITEMS} value={kind} senderId={folderSender} />
            <TugPushButton size="sm" emphasis="ghost" onClick={() => load(scenario)}>
              Start Over
            </TugPushButton>
          </div>
          <TugLabel size="2xs" volume="calm">
            Every button works and nothing it does is real. The third switch says what is in the folder.
          </TugLabel>
          <Panel key={take} hold={hold} screen={screen} kind={kind} />
        </section>
      </div>
    </ResponderScope>
  );
}

export const mockup: MockupDef = {
  name: "configure-tug-path",
  title: "Configure Tug Path",
  blurb: "First launch asks one thing at a time, with every choice already answered. A later visit is grouped by service.",
  icon: "Rocket",
  size: {
    min: { width: 480, height: 420 },
    preferred: { width: 680, height: 860 },
  },
  component: () => <MockupConfigureTug />,
};
