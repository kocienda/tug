/**
 * spike-configure-tug.tsx — Configure Tug as it is, improved: what do its own
 * rows look like when they fit their content, say less, and put every control
 * in the same place?
 *
 * The design is the shipped one and stays so: the header, the checklist of
 * `TugStepRow` plinths, the dots, the green check on a settled step, the
 * button on the trailing edge, the rows and their order. "Today" draws those
 * rows with the wizard's own copy functions, from the same pretend state, so
 * the two can be switched between and compared.
 *
 * What "Improved" changes:
 *
 * - **Room.** A row has padding above and below (`--tugx-step-row-pad`), so
 *   its height comes from its content and no row needs a height of its own.
 *   The list scrolls when the window is too short for it.
 * - **Words.** A detail is a few words, or is not there. A button is one word
 *   or two, except the one OpenAI words. A button never narrates work: the
 *   bar and the detail do.
 * - **One place for each control.** A button is on the trailing edge. A field
 *   or a command takes the row's own second line with its button beside it,
 *   as the project directory row already does; the API key and the install
 *   commands join it there.
 * - **GitHub.** Two more of the same rows, behind a fold, for Lookout.
 * - **The project directory looks first** (issue #184). The row says what the
 *   chosen folder is: a repository is a project; a folder that holds
 *   repositories is where projects live. Only an empty folder is asked about,
 *   with nothing chosen beforehand. Where projects live, starting a session
 *   asks which one.
 *
 * Every button works and nothing it does is real.
 */

import "./spike.css";
import "./spike-configure-tug.css";

import React, { useEffect, useId, useRef, useState } from "react";
import { Copy, Rocket } from "lucide-react";

import {
  chatgptSignInRowCopy,
  CHATGPT_SIGN_IN_LABEL,
  claudeInstalledCopy,
  CODEX_INSTALL_COMMANDS,
  codexInstallRowCopy,
  hostToolsCopy,
  openaiKeyRowCopy,
  type CodexRowAction,
  type CodexRowCopy,
} from "@/components/chrome/configure-tug-copy";
import { TugFileChooser, useFileChooserHost } from "@/components/tugways/tug-file-chooser";
import { TugFoldHeader } from "@/components/tugways/tug-fold-header";
import { TugIconButton } from "@/components/tugways/tug-icon-button";
import { TugInput } from "@/components/tugways/tug-input";
import { TugLabel } from "@/components/tugways/tug-label";
import { TugProgressIndicator } from "@/components/tugways/tug-progress-indicator";
import { TugPushButton } from "@/components/tugways/tug-push-button";
import { TugRadioGroup } from "@/components/tugways/tug-radio-group";
import { TugSegmentedControl } from "@/components/tugways/tug-segmented-control";
import { TugStepRow, type TugStepRowState } from "@/components/tugways/tug-step-row";
import { TugWizardStepCheck } from "@/components/tugways/tug-wizard";
import { useResponderForm } from "@/components/tugways/use-responder-form";
import { useHostFacts } from "@/lib/host-facts-store";
import type { OpenaiAuthSnapshot } from "@/lib/openai-auth-store";

import type { SpikeDef } from "./spike-registry";

// ---- The pretend machine ----

interface Machine {
  git: "missing" | "busy" | "skipped" | "done";
  claude: "missing" | "busy" | "paused" | "failed" | "done";
  login: "out" | "busy" | "failed" | "in";
  folder: "unset" | "failed" | "set";
  codex: "missing" | "done";
  chatgpt: "out" | "busy" | "noPlan" | "in";
  key: "none" | "busy" | "bad" | "added";
  using: "plan" | "key";
  gh: "missing" | "done";
  github: "out" | "in";
}

type ScenarioId = "fresh" | "midway" | "trouble" | "revisit";
type VersionId = "today" | "improved";
type WindowId = "tall" | "short";
/** What is in the chosen folder, which the row reads rather than asks. */
type FolderKind = "empty" | "repository" | "many";
/** What an empty folder is for, once the user has said. */
type FolderUse = "one" | "many";

const FRESH: Machine = {
  git: "missing",
  claude: "missing",
  login: "out",
  folder: "unset",
  codex: "missing",
  chatgpt: "out",
  key: "none",
  using: "plan",
  gh: "missing",
  github: "out",
};

const SCENARIOS: Record<ScenarioId, Machine> = {
  fresh: FRESH,
  midway: { ...FRESH, git: "done", claude: "done", login: "in", codex: "done" },
  trouble: {
    ...FRESH,
    git: "done",
    claude: "done",
    login: "failed",
    codex: "done",
    chatgpt: "noPlan",
    key: "bad",
    gh: "done",
  },
  revisit: {
    ...FRESH,
    git: "done",
    claude: "done",
    login: "in",
    codex: "done",
    chatgpt: "in",
    key: "added",
  },
};

const VERSION_ITEMS = [
  { value: "today", label: "Today" },
  { value: "improved", label: "Improved" },
];

const SCENARIO_ITEMS = [
  { value: "fresh", label: "New Mac" },
  { value: "midway", label: "Midway" },
  { value: "trouble", label: "Trouble" },
  { value: "revisit", label: "Revisit" },
];

const FOLDER_ITEMS = [
  { value: "empty", label: "Empty Folder" },
  { value: "repository", label: "One Repository" },
  { value: "many", label: "Many" },
];

const FOLDER_LEAF: Record<FolderKind, string> = { empty: "tug", repository: "src/meerkat", many: "Code" };

const WINDOW_ITEMS = [
  { value: "tall", label: "Tall" },
  { value: "short", label: "Short" },
];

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
  const [machine, setMachine] = useState<Machine>(FRESH);
  const timers = useRef(new Set<number>());
  const stop = (): void => {
    for (const timer of timers.current) window.clearTimeout(timer);
    timers.current.clear();
  };
  useEffect(() => stop, []);
  const set = (patch: Partial<Machine>): void => setMachine((m) => ({ ...m, ...patch }));
  return {
    machine,
    set,
    work: (during, after) => {
      set(during);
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

// ---- A row ----

interface Verb {
  label: string;
  run: () => void;
  disabled?: boolean;
}

interface Row {
  key: string;
  status: TugStepRowState;
  label: string;
  detail?: React.ReactNode;
  /** The row's second line: a field or a command, with its button. */
  body?: React.ReactNode;
  cta?: Verb;
  secondary?: Verb;
  /** Replaces the button or the check. Only today's API key row does this. */
  trailing?: React.ReactNode;
  /** The Codex and GitHub rows, whose buttons are never the filled one. */
  optional?: boolean;
}

/** The wizard's trailing slot: the quiet button, then the button or the check. */
function trailingOf(row: Row, plain: boolean): React.ReactNode {
  if (row.trailing !== undefined) return row.trailing;
  const { cta, secondary, status } = row;
  const filled = row.optional !== true && status === "active";
  // An empty slot would still take its gap from the row's second line.
  if (cta === undefined && secondary === undefined && status !== "done") return null;
  return (
    <>
      {secondary !== undefined ? (
        <TugPushButton
          size="sm"
          emphasis="ghost"
          labelCase={plain ? "plain" : "caps"}
          neverDefaultButton
          onClick={secondary.run}
        >
          {secondary.label}
        </TugPushButton>
      ) : null}
      {cta !== undefined ? (
        <TugPushButton
          size="sm"
          emphasis={filled ? "filled" : "outlined"}
          role={status === "error" ? "danger" : "action"}
          // OpenAI's button reads exactly as its guidelines give it, case included.
          labelCase={plain || cta.label === CHATGPT_SIGN_IN_LABEL ? "plain" : "caps"}
          neverDefaultButton
          disabled={cta.disabled}
          onClick={cta.run}
        >
          {cta.label}
        </TugPushButton>
      ) : status === "done" ? (
        <TugWizardStepCheck />
      ) : null}
    </>
  );
}

function RowView({ row, version }: { row: Row; version: VersionId }): React.ReactElement {
  // Today the Codex rows set their buttons in a case of their own.
  const plain = version === "today" && row.optional === true;
  return (
    <TugStepRow
      className="sp-cfg-row"
      stepKey={row.key}
      state={row.status}
      label={row.label}
      detail={row.detail}
      body={row.body}
      trailing={trailingOf(row, plain)}
      edge={
        row.status === "busy" ? (
          <TugProgressIndicator variant="bar" state="running" size={6} aria-label="Working" />
        ) : undefined
      }
    />
  );
}

// ---- Fields and commands ----

function FolderBody({
  path,
  onPath,
  verb,
  failed,
}: {
  path: string;
  onPath: (path: string) => void;
  verb: Verb;
  failed: boolean;
}): React.ReactElement {
  // Return in the field is the button, so it waits when the button does.
  const submit = (): void => {
    if (verb.disabled !== true) verb.run();
  };
  const Host = useFileChooserHost({ onChange: onPath, onSubmit: submit });
  return (
    <>
      <Host>
        <TugFileChooser
          className="sp-cfg-fill"
          value={path}
          base={path}
          kind="directory"
          size="md"
          aria-label="Default project directory"
        />
      </Host>
      <TugPushButton
        size="sm"
        emphasis={failed ? "outlined" : "filled"}
        role={failed ? "danger" : "action"}
        neverDefaultButton
        disabled={verb.disabled}
        onClick={submit}
      >
        {verb.label}
      </TugPushButton>
    </>
  );
}

/** The one question, put only to a folder that cannot answer it. */
function FolderQuestion({
  use,
  onUse,
}: {
  use: FolderUse | null;
  onUse: (use: FolderUse) => void;
}): React.ReactElement {
  const sender = useId();
  const { ResponderScope, responderRef } = useResponderForm({
    selectValue: { [sender]: (v) => onUse(v as FolderUse) },
  });
  return (
    <ResponderScope>
      <div ref={responderRef as (el: HTMLDivElement | null) => void}>
        <TugRadioGroup
          size="sm"
          label="What is this folder?"
          value={use ?? ""}
          senderId={sender}
          items={[
            { value: "one", label: "One project" },
            { value: "many", label: "Where my projects live" },
          ]}
        />
      </div>
    </ResponderScope>
  );
}

function KeyBody({ onAdd, plain, size }: { onAdd: () => void; plain: boolean; size: "sm" | "md" }): React.ReactElement {
  const [empty, setEmpty] = useState(true);
  return (
    <>
      <TugInput
        className="sp-cfg-fill"
        size={size}
        type="password"
        autoComplete="off"
        placeholder="sk-…"
        aria-label="OpenAI API key"
        onChange={(event) => setEmpty(event.target.value.trim() === "")}
      />
      <TugPushButton
        size="sm"
        emphasis="outlined"
        role="action"
        labelCase={plain ? "plain" : "caps"}
        neverDefaultButton
        disabled={empty}
        onClick={onAdd}
      >
        Add
      </TugPushButton>
    </>
  );
}

/** A command to run in a terminal, its Copy, and the button that looks again. */
function CommandBody({ command, onRecheck }: { command: string; onRecheck: () => void }): React.ReactElement {
  return (
    <>
      <span className="sp-cfg-well sp-cfg-fill">
        <code className="sp-cfg-command">{command}</code>
        <TugIconButton
          icon={<Copy />}
          size="xs"
          aria-label={`Copy ${command}`}
          onClick={() => void navigator.clipboard?.writeText(command)}
        />
      </span>
      <TugPushButton size="sm" emphasis="outlined" role="action" neverDefaultButton onClick={onRecheck}>
        Recheck
      </TugPushButton>
    </>
  );
}

// ---- Today's rows, from the wizard's own copy ----

function openaiSnapshot(m: Machine): OpenaiAuthSnapshot {
  const signedIn = m.chatgpt === "in";
  const keyed = m.key === "added";
  return {
    installed: m.codex === "done" ? "0.179.0" : null,
    floor: null,
    versionProbed: true,
    signedIn,
    email: signedIn || m.chatgpt === "noPlan" ? "sam@example.com" : null,
    planType: signedIn ? "plus" : null,
    reason: signedIn ? null : m.chatgpt === "noPlan" ? "no_plan_usage" : "signed_out",
    authProbed: true,
    account: signedIn && (m.using === "plan" || !keyed) ? "plan" : keyed ? "key" : null,
    keyLastFour: keyed ? "4f2a" : null,
    environmentKey: false,
    addingKey: m.key === "busy",
    keyUnchecked: false,
    accountError: m.key === "bad" ? { request: "add_key", message: "OpenAI didn’t accept that key." } : null,
    signingIn: m.chatgpt === "busy",
    signInAlreadyOpen: false,
    signInFailed: false,
    signInError: null,
    firstSignInNotice: false,
  };
}

/** The Codex rows' presses, on the pretend machine. */
function codexPress({ machine: m, set, work }: Hold, action: CodexRowAction): () => void {
  switch (action) {
    case "recheck":
      return () => set({ codex: "done" });
    case "sign-in":
      return () => work({ chatgpt: "busy" }, { chatgpt: "in" });
    case "cancel-sign-in":
    case "sign-out":
      return () => set({ chatgpt: "out", using: m.key === "added" ? "key" : "plan" });
    case "use-plan":
      return () => set({ using: "plan" });
    case "use-key":
      return () => set({ using: "key" });
    case "remove-key":
      return () => set({ key: "none", using: "plan" });
  }
}

const addKey = ({ machine: m, work }: Hold) => (): void =>
  work({ key: "busy" }, { key: "added", using: m.chatgpt === "in" ? m.using : "key" });

function todayCodexRow(hold: Hold, key: string, copy: CodexRowCopy): Row {
  const verb = (v: CodexRowCopy["cta"]): Verb | undefined =>
    v === undefined ? undefined : { label: v.label, run: codexPress(hold, v.action) };
  return {
    key,
    optional: true,
    status: copy.status,
    label: copy.label,
    detail: (
      <>
        {copy.detail}
        {(copy.commands ?? []).map((command, i) => (
          <React.Fragment key={command}>
            {i === 0 ? " " : " or "}
            <code className="sp-cfg-command">{command}</code>
          </React.Fragment>
        ))}
      </>
    ),
    cta: verb(copy.cta),
    secondary: verb(copy.secondaryCta),
    ...(copy.keyField !== undefined
      ? {
          trailing: (
            <span className="sp-cfg-today-key">
              <KeyBody plain size="sm" onAdd={addKey(hold)} />
            </span>
          ),
        }
      : {}),
  };
}

interface Folder {
  path: string;
  onPath: (path: string) => void;
  kind: FolderKind;
  use: FolderUse | null;
  onUse: (use: FolderUse) => void;
}

/** What the folder turned out to be, in a few words; nothing while only the user can say. */
function folderFinding({ kind, use }: Folder): string | undefined {
  if (kind === "repository") return "One project";
  if (kind === "many") return "Holds 14 repositories";
  return use === "one" ? "One project" : use === "many" ? "Where projects live" : undefined;
}

function todayRows(hold: Hold, folder: Folder, revisit: boolean): Row[] {
  const { machine: m, set, work } = hold;
  const installClaude = (): void => work({ claude: "busy" }, { claude: "done" });
  const logIn = (): void => work({ login: "busy" }, { login: "in" });
  const choose = (): void => set({ folder: "set" });
  const git = hostToolsCopy({
    gitVersion: m.git === "done" ? "2.50.1" : null,
    gitPath: null,
    developerDir: null,
    gitFloor: null,
    usable: m.git === "done",
    probed: true,
    offering: m.git === "busy",
    offerError: null,
  });
  const loggedIn = m.login === "in";
  const settled = loggedIn && m.folder === "set";
  const snapshot = openaiSnapshot(m);

  const gitRow: Row = {
    key: "host-tools",
    status: git.status,
    label: git.label,
    detail: git.detail,
    ...(git.cta !== undefined
      ? {
          cta: {
            label: git.cta,
            disabled: git.status === "busy",
            run: () => work({ git: "busy" }, { git: "done" }),
          },
        }
      : {}),
    ...(git.secondaryCta !== undefined
      ? {
          secondary: {
            label: git.secondaryCta,
            run: () => set({ git: git.secondaryCta === "Recheck" ? "done" : "skipped" }),
          },
        }
      : {}),
  };
  const claude: Row =
    m.claude === "done"
      ? {
          key: "install",
          status: "done",
          label: "Claude Code installed",
          detail: claudeInstalledCopy("2.1.311", "2.1.311").detail,
        }
      : m.claude === "busy"
        ? {
            key: "install",
            status: "busy",
            label: "Install Claude Code",
            detail: "84 MB of 210 MB",
            cta: { label: "Pause", run: () => set({ claude: "paused" }) },
          }
        : m.claude === "paused"
          ? {
              key: "install",
              status: "paused",
              label: "Install Claude Code",
              detail: "Paused at 84 MB of 210 MB — Resume picks up where it stopped.",
              cta: { label: "Resume", run: installClaude },
              secondary: { label: "Cancel", run: () => set({ claude: "missing" }) },
            }
          : m.claude === "failed"
            ? {
                key: "install",
                status: "error",
                label: "Install Claude Code",
                detail: "Install failed: the disk is full",
                cta: { label: "Retry", run: installClaude },
              }
            : {
                key: "install",
                status: "active",
                label: "Install Claude Code",
                detail: "It will be installed for you.",
                cta: { label: "Install", run: installClaude },
              };
  const signIn: Row = loggedIn
    ? {
        key: "signin",
        status: "done",
        label: "Logged in as sam@example.com",
        detail: "Claude Max plan",
        ...(revisit ? { secondary: { label: "Log Out…", run: () => set({ login: "out" }) } } : {}),
      }
    : m.claude !== "done"
      ? { key: "signin", status: "pending", label: "Log in to Claude" }
      : m.login === "busy"
        ? {
            key: "signin",
            status: "busy",
            label: "Log in to Claude",
            cta: { label: "Logging In…", run: logIn, disabled: true },
          }
        : m.login === "failed"
          ? {
              key: "signin",
              status: "error",
              label: "Log in to Claude",
              detail: "Login didn’t finish.",
              cta: { label: "Try Again", run: logIn },
            }
          : {
              key: "signin",
              status: "active",
              label: "Log in to Claude",
              detail: "Uses your Claude plan.",
              cta: { label: "Log In", run: logIn },
            };
  const project: Row = !loggedIn
    ? { key: "project-dir", status: "pending", label: "Choose a default project directory" }
    : m.folder === "set"
      ? { key: "project-dir", status: "done", label: "Default project directory", detail: folder.path }
      : {
          key: "project-dir",
          status: "active",
          label: "Choose a default project directory",
          detail: "New sessions open in this directory by default. You can change it later in Settings → General.",
          body: (
            <FolderBody
              path={folder.path}
              onPath={folder.onPath}
              verb={{ label: "Choose", run: choose }}
              failed={false}
            />
          ),
        };
  const open: Row = {
    key: "open",
    status: settled ? "active" : "pending",
    label: "Start a session",
    detail: !loggedIn
      ? undefined
      : settled
        ? "Start working in a new session."
        : "Waiting for a default project directory.",
    ...(settled ? { cta: { label: "Start", run: () => undefined } } : {}),
  };
  return [
    ...(m.git === "skipped" ? [] : [gitRow]),
    claude,
    signIn,
    project,
    ...(revisit ? [] : [open]),
    todayCodexRow(hold, "codex-install", codexInstallRowCopy(snapshot)),
    todayCodexRow(hold, "codex-signin", chatgptSignInRowCopy(snapshot)),
    todayCodexRow(hold, "codex-key", openaiKeyRowCopy(snapshot)),
  ];
}

// ---- The same rows, improved ----

function improvedRows(hold: Hold, folder: Folder, revisit: boolean): { steps: Row[]; github: Row[] } {
  const { machine: m, set, work } = hold;
  const installClaude = (): void => work({ claude: "busy" }, { claude: "done" });
  const logIn = (): void => work({ login: "busy" }, { login: "in" });
  const choose = (): void => set({ folder: "set" });
  const loggedIn = m.login === "in";
  const settled = loggedIn && m.folder === "set";
  const finding = folderFinding(folder);
  const manyProjects = folder.kind === "many" || (folder.kind === "empty" && folder.use === "many");

  const git: Row =
    m.git === "done"
      ? { key: "host-tools", status: "done", label: "git installed", detail: "Version 2.50.1" }
      : m.git === "busy"
        ? {
            key: "host-tools",
            status: "busy",
            label: "Install git",
            detail: "Installing from Apple…",
            secondary: { label: "Recheck", run: () => set({ git: "done" }) },
          }
        : {
            key: "host-tools",
            status: "active",
            label: "Install git",
            detail: "From Apple, about 3 GB",
            cta: { label: "Install", run: () => work({ git: "busy" }, { git: "done" }) },
            secondary: { label: "Skip", run: () => set({ git: "skipped" }) },
          };
  const claude: Row =
    m.claude === "done"
      ? { key: "install", status: "done", label: "Claude Code installed", detail: "Version 2.1.311" }
      : m.claude === "busy"
        ? {
            key: "install",
            status: "busy",
            label: "Install Claude Code",
            detail: "84 MB of 210 MB",
            cta: { label: "Pause", run: () => set({ claude: "paused" }) },
          }
        : m.claude === "paused"
          ? {
              key: "install",
              status: "paused",
              label: "Install Claude Code",
              detail: "Paused at 84 MB of 210 MB",
              cta: { label: "Resume", run: installClaude },
              secondary: { label: "Cancel", run: () => set({ claude: "missing" }) },
            }
          : m.claude === "failed"
            ? {
                key: "install",
                status: "error",
                label: "Install Claude Code",
                detail: "The disk is full.",
                cta: { label: "Retry", run: installClaude },
              }
            : {
                key: "install",
                status: "active",
                label: "Install Claude Code",
                cta: { label: "Install", run: installClaude },
              };
  const signIn: Row = loggedIn
    ? {
        key: "signin",
        status: "done",
        label: "Logged in as sam@example.com",
        detail: "Claude Max plan",
        ...(revisit ? { secondary: { label: "Log Out…", run: () => set({ login: "out" }) } } : {}),
      }
    : m.claude !== "done"
      ? { key: "signin", status: "pending", label: "Log in to Claude" }
      : m.login === "busy"
        ? { key: "signin", status: "busy", label: "Log in to Claude", detail: "Waiting for the browser…" }
        : {
            key: "signin",
            status: m.login === "failed" ? "error" : "active",
            label: "Log in to Claude",
            ...(m.login === "failed" ? { detail: "Login didn’t finish." } : {}),
            cta: { label: m.login === "failed" ? "Retry" : "Log In", run: logIn },
          };
  const project: Row = !loggedIn
    ? { key: "project-dir", status: "pending", label: "Choose a default project directory" }
    : m.folder === "set"
      ? {
          key: "project-dir",
          status: "done",
          label: "Default project directory",
          detail: `${folder.path} · ${finding ?? ""}`,
        }
      : {
          key: "project-dir",
          status: "active",
          label: "Choose a default project directory",
          detail: folder.kind === "empty" ? undefined : finding,
          body: (
            <div className="sp-cfg-stack">
              <div className="sp-cfg-line">
                <FolderBody
                  path={folder.path}
                  onPath={folder.onPath}
                  verb={{ label: "Choose", run: choose, disabled: finding === undefined }}
                  failed={false}
                />
              </div>
              {folder.kind === "empty" ? <FolderQuestion use={folder.use} onUse={folder.onUse} /> : null}
            </div>
          ),
        };
  const open: Row = {
    key: "open",
    status: settled ? "active" : "pending",
    label: "Start a session",
    ...(settled && manyProjects ? { detail: "Choose a project next" } : {}),
    ...(settled ? { cta: { label: "Start", run: () => undefined } } : {}),
  };

  // OpenAI Codex
  const planInUse = m.chatgpt === "in" && (m.using === "plan" || m.key !== "added");
  const codex: Row =
    m.codex === "done"
      ? { key: "codex-install", optional: true, status: "done", label: "OpenAI Codex installed", detail: "Version 0.179.0" }
      : {
          key: "codex-install",
          optional: true,
          status: "active",
          label: "Install OpenAI Codex",
          detail: "Optional. Run in a terminal:",
          body: <CommandBody command={CODEX_INSTALL_COMMANDS[0]!} onRecheck={() => set({ codex: "done" })} />,
        };
  const chatgpt: Row =
    m.chatgpt === "in"
      ? {
          key: "codex-signin",
          optional: true,
          status: "done",
          label: "Signed in with ChatGPT",
          detail: `sam@example.com · Plus${planInUse ? "" : " · Not in use"}`,
          secondary: { label: "Sign Out", run: codexPress(hold, "sign-out") },
          ...(planInUse ? {} : { cta: { label: "Use", run: codexPress(hold, "use-plan") } }),
        }
      : m.codex !== "done"
        ? { key: "codex-signin", optional: true, status: "pending", label: "Sign in with ChatGPT" }
        : m.chatgpt === "busy"
          ? {
              key: "codex-signin",
              optional: true,
              status: "busy",
              label: "Sign in with ChatGPT",
              detail: "Waiting for the browser…",
              secondary: { label: "Cancel", run: codexPress(hold, "cancel-sign-in") },
            }
          : {
              key: "codex-signin",
              optional: true,
              status: m.chatgpt === "noPlan" ? "error" : "active",
              label: "Sign in with ChatGPT",
              detail: m.chatgpt === "noPlan" ? "This account’s plan doesn’t include Codex." : "Uses your ChatGPT plan",
              cta: { label: CHATGPT_SIGN_IN_LABEL, run: codexPress(hold, "sign-in") },
            };
  const apiKey: Row =
    m.key === "added"
      ? {
          key: "codex-key",
          optional: true,
          status: "done",
          label: "OpenAI API key added",
          detail: `Ends in 4f2a · ${planInUse ? "Not in use" : "Billed per token"}`,
          secondary: { label: "Remove", run: codexPress(hold, "remove-key") },
          ...(planInUse ? { cta: { label: "Use", run: codexPress(hold, "use-key") } } : {}),
        }
      : m.codex !== "done"
        ? { key: "codex-key", optional: true, status: "pending", label: "Use an OpenAI API key" }
        : m.key === "busy"
          ? {
              key: "codex-key",
              optional: true,
              status: "busy",
              label: "Use an OpenAI API key",
              detail: "Checking the key…",
            }
          : {
              key: "codex-key",
              optional: true,
              status: m.key === "bad" ? "error" : "active",
              label: "Use an OpenAI API key",
              detail: m.key === "bad" ? "OpenAI didn’t accept that key." : "Billed per token",
              body: <KeyBody plain={false} size="md" onAdd={addKey(hold)} />,
            };

  // GitHub, for Lookout
  const gh: Row =
    m.gh === "done"
      ? { key: "gh-install", optional: true, status: "done", label: "GitHub CLI installed", detail: "Version 2.83.0" }
      : {
          key: "gh-install",
          optional: true,
          status: "active",
          label: "Install the GitHub CLI",
          detail: "Run in a terminal:",
          body: <CommandBody command="brew install gh" onRecheck={() => set({ gh: "done" })} />,
        };
  const ghLogin: Row =
    m.github === "in"
      ? { key: "gh-signin", optional: true, status: "done", label: "Logged in to GitHub", detail: "samexample" }
      : m.gh !== "done"
        ? { key: "gh-signin", optional: true, status: "pending", label: "Log in to GitHub" }
        : {
            key: "gh-signin",
            optional: true,
            status: "active",
            label: "Log in to GitHub",
            detail: "Run in a terminal:",
            body: <CommandBody command="gh auth login" onRecheck={() => set({ github: "in" })} />,
          };

  return {
    steps: [
      ...(m.git === "skipped" ? [] : [git]),
      claude,
      signIn,
      project,
      ...(revisit ? [] : [open]),
      codex,
      chatgpt,
      apiKey,
    ],
    github: [gh, ghLogin],
  };
}

// ---- The panel ----

function Panel({
  hold,
  version,
  revisit,
  kind,
}: {
  hold: Hold;
  version: VersionId;
  revisit: boolean;
  kind: FolderKind;
}): React.ReactElement {
  const home = useHostFacts()?.home ?? "/Users/you";
  const [draft, setDraft] = useState<string | null>(null);
  const [use, setUse] = useState<FolderUse | null>(null);
  const [githubOpen, setGithubOpen] = useState(false);
  const githubId = useId();
  const folder: Folder = {
    path: draft ?? `${home.replace(/\/+$/, "")}/${FOLDER_LEAF[kind]}`,
    onPath: setDraft,
    kind,
    use,
    onUse: setUse,
  };
  const improved = version === "improved" ? improvedRows(hold, folder, revisit) : null;
  const steps = improved?.steps ?? todayRows(hold, folder, revisit);

  return (
    <div className="sp-cfg-panel" data-version={version} role="group" aria-label="Configure Tug">
      <header className="sp-cfg-head">
        <Rocket className="sp-cfg-head-icon" aria-hidden="true" />
        <span className="sp-cfg-title">Configure Tug</span>
      </header>
      <div className="sp-cfg-list">
        <ol className="sp-cfg-steps">
          {steps.map((row) => (
            <RowView key={row.key} row={row} version={version} />
          ))}
        </ol>
        {improved !== null ? (
          <>
            <TugFoldHeader
              className="sp-cfg-fold"
              chevronSize="sm"
              open={githubOpen}
              controls={githubId}
              onOpenChange={setGithubOpen}
            >
              <span>GitHub, for Lookout</span>
            </TugFoldHeader>
            <ol id={githubId} className="sp-cfg-steps" hidden={!githubOpen}>
              {improved.github.map((row) => (
                <RowView key={row.key} row={row} version={version} />
              ))}
            </ol>
          </>
        ) : null}
      </div>
      {revisit ? (
        <footer className="sp-cfg-foot">
          <TugPushButton size="sm" emphasis="primary" role="action" neverDefaultButton>
            Done
          </TugPushButton>
        </footer>
      ) : null}
    </div>
  );
}

// ---- The card ----

function SpikeConfigureTug(): React.ReactElement {
  const [version, setVersion] = useState<VersionId>("improved");
  const [scenario, setScenario] = useState<ScenarioId>("fresh");
  const [windowHeight, setWindowHeight] = useState<WindowId>("tall");
  const [kind, setKind] = useState<FolderKind>("empty");
  // A new take on the panel, so no typed path or answer outlives a reset.
  const [take, setTake] = useState(0);
  const hold = useMachine();

  const load = (id: ScenarioId): void => {
    setScenario(id);
    hold.load(SCENARIOS[id]);
    setTake((n) => n + 1);
  };

  const versionSender = useId();
  const scenarioSender = useId();
  const folderSender = useId();
  const windowSender = useId();
  const { ResponderScope, responderRef } = useResponderForm({
    selectValue: {
      [versionSender]: (v) => setVersion(v as VersionId),
      [scenarioSender]: (v) => load(v as ScenarioId),
      [folderSender]: (v) => {
        setKind(v as FolderKind);
        hold.set({ folder: "unset" });
        setTake((n) => n + 1);
      },
      [windowSender]: (v) => setWindowHeight(v as WindowId),
    },
  });

  return (
    <ResponderScope>
      <div className="sp-content" ref={responderRef as (el: HTMLDivElement | null) => void}>
        <section className="sp-section">
          <div className="sp-cfg-controls">
            <TugSegmentedControl size="sm" items={VERSION_ITEMS} value={version} senderId={versionSender} />
            <TugSegmentedControl size="sm" items={SCENARIO_ITEMS} value={scenario} senderId={scenarioSender} />
            <TugSegmentedControl size="sm" items={FOLDER_ITEMS} value={kind} senderId={folderSender} />
            <TugSegmentedControl size="sm" items={WINDOW_ITEMS} value={windowHeight} senderId={windowSender} />
            <TugPushButton size="sm" emphasis="ghost" onClick={() => load(scenario)}>
              Reset
            </TugPushButton>
          </div>
          <TugLabel size="2xs" volume="calm">
            Every button works and nothing it does is real.
          </TugLabel>
          <div className="sp-cfg-window" data-window={windowHeight}>
            <Panel key={take} hold={hold} version={version} revisit={scenario === "revisit"} kind={kind} />
          </div>
        </section>
      </div>
    </ResponderScope>
  );
}

export const spike: SpikeDef = {
  name: "configure-tug",
  title: "Configure Tug",
  blurb: "Configure Tug’s own rows, with room for their content, fewer words, and every control in one place. Today and improved, side by side.",
  icon: "Rocket",
  size: {
    min: { width: 480, height: 420 },
    preferred: { width: 680, height: 960 },
  },
  component: () => <SpikeConfigureTug />,
};
