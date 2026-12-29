/**
 * configure-tug-sections — the rules of Configure Tug, as pure functions over
 * plain facts: where each section stands, what its group's header says of it,
 * whether the panel claims the app, what Start and Done wait on, which groups
 * open by themselves, and which button is Return's home. [D106]
 *
 * **The claim and the wait are two questions.** The claim raises the panel and
 * holds it up, so it stands only on what is known to be missing and can be put
 * right now. The wait holds Start or Done back until all that Tug needs is
 * there, and an answer still on its way holds it too.
 *
 * @module components/chrome/configure-tug-sections
 */

import type { AuthSnapshot } from "@/lib/auth-store";
import type { FolderReading } from "@/lib/folder-store";
import type { GhView } from "@/lib/gh-view";
import type { HostToolsSnapshot } from "@/lib/host-tools-store";
import type { NewSessionOpens } from "@/lib/new-session-opens";
import { codexAvailability, type OpenaiAuthSnapshot } from "@/lib/openai-auth-store";
import type { ProjectFolder, ProjectFoldersReading } from "@/lib/project-folders-store";
import type { SetupGroup } from "@/lib/configure-tug-request-store";
import {
  chatgptLogoutConfirmMessage,
  claudeLogoutQuestion,
  logoutActionFor,
  logoutRemainingCopy,
  logoutUnavailableCopy,
  projectFolderFound,
} from "./configure-tug-copy";

export type SectionId = "claude" | "codex" | "projects" | "git" | "github" | "gitlab";

/** `off` is an optional tool that is not in use. */
export type SectionState = "needs" | "busy" | "done" | "off";

/** Where one section stands. */
export interface Standing {
  id: SectionId;
  state: SectionState;
  /**
   * Tug has asked about it and has no answer yet, so it is neither met nor
   * unmet. A question that has waited too long is no longer one of these: the
   * section says so and offers to ask again.
   */
  looking: boolean;
}

/** What is said of a section away from the section itself. */
interface SectionFacts {
  group: SetupGroup;
  required: boolean;
  /** Its name in the middle of a sentence, and at the head of one. */
  name: string;
  Name: string;
}

export const SECTIONS: Readonly<Record<SectionId, SectionFacts>> = {
  claude: { group: "ai", required: true, name: "Claude Code", Name: "Claude Code" },
  codex: { group: "ai", required: false, name: "Codex", Name: "Codex" },
  projects: { group: "projects", required: true, name: "projects folder", Name: "Projects folder" },
  // git's own spelling, wherever it stands.
  git: { group: "git", required: true, name: "git", Name: "git" },
  github: { group: "git", required: false, name: "GitHub", Name: "GitHub" },
  gitlab: { group: "git", required: false, name: "GitLab", Name: "GitLab" },
};

/** The groups, top to bottom. */
export const GROUPS: readonly { id: SetupGroup; label: string }[] = [
  { id: "ai", label: "AI" },
  { id: "projects", label: "Projects" },
  { id: "git", label: "git and code hosts" },
];

// ---- Where a section stands ----

/**
 * Claude Code. An update of one Tug can already run on leaves it settled:
 * nothing waits on being a version behind.
 */
export function claudeStanding(
  auth: Pick<
    AuthSnapshot,
    "loggedIn" | "reason" | "signingIn" | "installing" | "verifyingInstall"
  >,
  { tooOld, updating, overdue }: { tooOld: boolean; updating: boolean; overdue: boolean },
): Standing {
  const settled = auth.loggedIn === true && !tooOld;
  const busy = auth.signingIn || auth.installing || auth.verifyingInstall || updating;
  const looking = !busy && !overdue && auth.loggedIn === null && auth.reason === null;
  return {
    id: "claude",
    state: settled ? "done" : busy || looking ? "busy" : "needs",
    looking,
  };
}

/** git: required, so it is never off. */
export function gitStanding(
  tools: Pick<HostToolsSnapshot, "probed" | "usable" | "offering">,
  overdue: boolean,
): Standing {
  const looking = !tools.probed && !overdue;
  return {
    id: "git",
    state: tools.usable ? "done" : looking || tools.offering ? "busy" : "needs",
    looking,
  };
}

/** The projects folder: settled once one is stored. */
export function projectsStanding(stored: string, saving: boolean): Standing {
  return { id: "projects", state: stored !== "" ? "done" : saving ? "busy" : "needs", looking: false };
}

/** An optional tool, from whether it is in use and whether it is ready. */
export function optionalStanding(
  id: "codex" | "github" | "gitlab",
  tool: { inUse: boolean; ready: boolean | null; looking: boolean; working?: boolean },
): Standing {
  const { inUse, ready, looking, working = false } = tool;
  if (!inUse) return { id, state: "off", looking };
  return { id, state: ready === true ? "done" : looking || working ? "busy" : "needs", looking };
}

/**
 * Whether Codex could run a session: installed, new enough and on an account.
 * `null` while a probe is out, and when the login check failed, since neither
 * says anything about the user.
 */
export function codexReady(openai: OpenaiAuthSnapshot): boolean | null {
  if (!openai.versionProbed) return null;
  if (codexAvailability(openai).available) return true;
  if (openai.installed === null) return false;
  return openai.authProbed && openai.signedIn !== null ? false : null;
}

/** Tug has no answer yet about Codex, or about who is logged in to one that is here. */
export function codexLooking(openai: OpenaiAuthSnapshot): boolean {
  return !openai.versionProbed || (openai.installed !== null && !openai.authProbed);
}

/** Whether a code host's CLI is here and logged in; `null` when nobody could say. */
export function hostReady(cli: GhView | null): boolean | null {
  switch (cli?.state) {
    case "signedIn":
      return true;
    case "missing":
    case "signedOut":
      return false;
    default:
      return null;
  }
}

/** Whether a required section holds what Tug needs; `null` while nobody has answered. */
export function requirementMet({ state, looking }: Standing): boolean | null {
  return state === "done" ? true : looking ? null : false;
}

const isRequired = ({ id }: Standing): boolean => SECTIONS[id].required;

// ---- A group's header ----

/** How a badge in a group's header reads. */
export interface Badge {
  /** Something to do, something settled, or something only on offer. */
  look: "todo" | "settled" | "offered";
  text: string;
}

export function standingBadge(standing: Standing): Badge {
  const { name, Name, required } = SECTIONS[standing.id];
  switch (standing.state) {
    case "done":
      return { look: "settled", text: `${Name} ${required ? "ready" : "in use"}` };
    case "off":
      return { look: "offered", text: `${Name} optional` };
    default:
      // A question still out is no call to action.
      return standing.looking
        ? { look: "offered", text: `Checking ${name}` }
        : { look: "todo", text: `Set up ${name}` };
  }
}

// ---- The claim ----

/** What decides whether the panel holds the app. */
export interface ClaimFacts {
  /** The app-test harness keeps the panel out of its way. */
  suppressed: boolean;
  /** This is a first launch, and Start has not been pressed. */
  firstRun: boolean;
  /** Something Tug needs is not there, or not yet known to be. */
  unmet: boolean;
  /** The login probe answered that it could not tell, or never answered in time. */
  loginUnknown: boolean;
  loggedIn: boolean | null;
  reason: AuthSnapshot["reason"];
  claudeTooOld: boolean;
  /** git was looked for, and there is none Tug can use. */
  gitMissing: boolean;
  /** The host's last word on the network, or `null` when it has said nothing. */
  pathStatus: string | null;
}

/**
 * `standing` holds the app. `relaxed` would, if what puts it right could be
 * had, so the panel lets go at once. `none` has nothing to ask.
 */
export type Claim = "standing" | "relaxed" | "none";

/**
 * Whether the panel claims the app.
 *
 * Each term is something Tug knows is missing, except a first run, which
 * claims from its first frame so a new user never sees an empty deck flash by.
 *
 * **With no network route a claim whose cure is a download is relaxed**, since
 * holding the app behind a button that cannot work is a door with no handle.
 * Only the believed negative counts: `satisfied` is what captive wifi reports
 * while nothing gets through, and `null` is a host that has said nothing, so
 * neither relaxes anything. A missing Claude Code keeps its claim whatever the
 * path says.
 *
 * A login probe that could not tell is no claim, and it lets a first run go.
 */
export function setupClaim(facts: ClaimFacts): Claim {
  if (facts.suppressed) return "none";
  const offline = facts.pathStatus === "unsatisfied";
  const out = facts.loggedIn === false;
  const terms: readonly { on: boolean; relaxed: boolean }[] = [
    { on: facts.firstRun, relaxed: facts.loginUnknown || (offline && facts.unmet) },
    { on: out, relaxed: offline && facts.reason === "logged_out" },
    { on: facts.claudeTooOld, relaxed: offline },
    { on: facts.gitMissing, relaxed: offline },
  ];
  if (terms.some(({ on, relaxed }) => on && !relaxed)) return "standing";
  return terms.some(({ on }) => on) ? "relaxed" : "none";
}

/**
 * Whether a panel a claim raised is still up. `met` is a claim that has been
 * answered: the panel stays until the user leaves it.
 */
export type Raised = "no" | "claimed" | "met";

/** The next {@link Raised}, given the claim as it now reads. */
export function raisedBy(raised: Raised, claim: Claim): Raised {
  if (claim === "standing") return "claimed";
  if (claim === "relaxed") return "no";
  return raised === "claimed" ? "met" : raised;
}

// ---- The wait ----

/** What Start and Done wait on, in order. */
export function stillNeeded(standings: readonly Standing[]): SectionId[] {
  return standings
    .filter((standing) => isRequired(standing) && standing.state !== "done")
    .map(({ id }) => id);
}

/** The footer's line, or nothing when nothing is needed. */
export function stillNeededLine(needed: readonly SectionId[]): string {
  if (needed.length === 0) return "";
  return `Still needed: ${needed.map((id) => SECTIONS[id].name).join(", ")}.`;
}

// ---- What opens by itself ----

/** Which groups are open, and how they came to be. */
export interface Opening {
  open: readonly SetupGroup[];
  /** The first group has been chosen; until then what is open is provisional. */
  chosen: boolean;
  /** The user has folded or unfolded something, so nothing new opens on an answer. */
  folded: boolean;
}

/** How a visit begins: on the group it was asked for, or on the first until the probes answer. */
export function openingFor(asked: SetupGroup | null): Opening {
  return { open: [asked ?? GROUPS[0].id], chosen: asked !== null, folded: false };
}

const withGroup = (open: readonly SetupGroup[], group: SetupGroup): readonly SetupGroup[] =>
  open.includes(group) ? open : [...open, group];

/** The group of the first requirement known to be unmet. */
function firstUnmetGroup(standings: readonly Standing[]): SetupGroup | null {
  const unmet = standings.find((s) => isRequired(s) && requirementMet(s) === false);
  return unmet === undefined ? null : SECTIONS[unmet.id].group;
}

/**
 * What is open after the sections go from `before` to `after`.
 *
 * What opens by itself is what Tug cannot run without. The first choice is the
 * group of the first requirement that is unmet, or the first group when none
 * is; it is held until every requirement ahead of that one has answered.
 * After that a requirement that is met opens the group of the next one unmet,
 * and one an answer shows to be unmet opens its own, unless the user has
 * already chosen what is open. Nothing here ever closes a group that was
 * chosen, and an optional tool opens nothing.
 */
export function openingAfter(
  opening: Opening,
  before: readonly Standing[],
  after: readonly Standing[],
): Opening {
  if (!opening.chosen) {
    const first = after.find((s) => isRequired(s) && requirementMet(s) !== true);
    if (first !== undefined && requirementMet(first) === null) return opening;
    return { ...opening, open: [firstUnmetGroup(after) ?? GROUPS[0].id], chosen: true };
  }
  let { open } = opening;
  for (const now of after.filter(isRequired)) {
    const was = before.find(({ id }) => id === now.id);
    if (was === undefined) continue;
    const [met, wasMet] = [requirementMet(now), requirementMet(was)];
    if (met === true && wasMet === false) {
      const next = firstUnmetGroup(after);
      if (next !== null) open = withGroup(open, next);
    } else if (met === false && wasMet !== false && !opening.folded) {
      open = withGroup(open, SECTIONS[now.id].group);
    }
  }
  return open === opening.open ? opening : { ...opening, open };
}

/** The user folded or unfolded a group. */
export function openingFolded(open: readonly SetupGroup[]): Opening {
  return { open, chosen: true, folded: true };
}

/** A request that names a group, over a panel already up. */
export function openingAsked(opening: Opening, asked: SetupGroup | null): Opening {
  return asked === null ? opening : { ...opening, open: withGroup(opening.open, asked), chosen: true };
}

/** One time the panel is up: what is open, and what that was last decided on. */
export interface Visit {
  up: boolean;
  opening: Opening;
  standings: readonly Standing[];
  /** The last request heard, by number. */
  seq: number;
}

export const NO_VISIT: Visit = { up: false, opening: openingFor(null), standings: [], seq: 0 };

const sameStandings = (a: readonly Standing[], b: readonly Standing[]): boolean =>
  a.length === b.length && a.every((s, i) => s.state === b[i].state && s.looking === b[i].looking);

/**
 * The visit as it stands now, and `visit` itself when nothing moved. What was
 * open is held while the panel is down, so it does not fold as it fades.
 */
export function visitAfter(
  visit: Visit,
  now: {
    up: boolean;
    /** The panel is up by request, and the request that last said so. */
    asked: { open: boolean; seq: number; group: SetupGroup | null };
    standings: readonly Standing[];
  },
): Visit {
  const { up, asked, standings } = now;
  if (!up) return visit.up ? { ...visit, up } : visit;
  if (!visit.up) {
    const opening = openingAfter(openingFor(asked.open ? asked.group : null), [], standings);
    return { up, opening, standings, seq: asked.seq };
  }
  const again = asked.seq !== visit.seq;
  if (!again && sameStandings(visit.standings, standings)) return visit;
  const opening = again ? openingAsked(visit.opening, asked.group) : visit.opening;
  return { up, opening: openingAfter(opening, visit.standings, standings), standings, seq: asked.seq };
}

// ---- Logging out ----

/** The two logins that can be logged out of here. */
export type LogoutId = "claude" | "codex";

/** What stands where a section says its logout, above its buttons. */
export interface LogoutView {
  /** The question, what a logout came to, or why Tug can't; absent when there is nothing to say. */
  words?: string;
  /** A logout is under way. */
  running: boolean;
  /** The command that clears a login Tug can't. */
  command: boolean;
  /**
   * What the button row holds: `offer` is Log Out… beside the section's own,
   * `answers` is Cancel and Log Out alone, `none` is nothing to press.
   */
  row: "offer" | "answers" | "none";
}

const NO_LOGOUT: LogoutView = { running: false, command: false, row: "none" };

/** Claude Code's logout, from the login it holds and whether the question is up. */
export function claudeLogoutView(
  auth: Pick<
    AuthSnapshot,
    "loggedIn" | "account" | "loggingOut" | "logoutError" | "logoutRemaining"
  >,
  { asked, working }: { asked: boolean; working: number },
): LogoutView {
  if (auth.loggingOut) return { ...NO_LOGOUT, words: "Logging out…", running: true };
  if (auth.loggedIn !== true) return NO_LOGOUT;
  const { account, logoutRemaining } = auth;
  const action = logoutActionFor(account);
  if (action === "logout" && asked) {
    return { ...NO_LOGOUT, words: claudeLogoutQuestion(account, working), row: "answers" };
  }
  const words =
    auth.logoutError !== null
      ? `${auth.logoutError.replace(/[.!?]?$/, ".")} You’re still logged in.`
      : logoutRemaining !== null
        ? logoutRemainingCopy(logoutRemaining)
        : account !== null && action !== "logout"
          ? logoutUnavailableCopy(account)
          : undefined;
  return {
    words,
    running: false,
    command: action === "offer_command",
    row: action === "logout" ? "offer" : "none",
  };
}

/** ChatGPT's logout. Its result is the account's own line. */
export function codexLogoutView(openai: OpenaiAuthSnapshot, asked: boolean): LogoutView {
  if (openai.signedIn !== true || openai.signingIn) return NO_LOGOUT;
  return asked
    ? {
        ...NO_LOGOUT,
        words: `Log out of ChatGPT? ${chatgptLogoutConfirmMessage(openai)}`,
        row: "answers",
      }
    : { ...NO_LOGOUT, row: "offer" };
}

// ---- Return's home ----

/**
 * The one button Return presses, which wears the double ring: the first
 * required section on show with something to press, or else Start or Done
 * (`"leave"`) when it can be pressed. An optional section is never the home,
 * because nothing waits on it, and a folded one has no button to wear it.
 * While a logout is being asked its Cancel is the home, and nothing here is.
 */
export function returnHome(
  standings: readonly Standing[],
  open: readonly SetupGroup[],
  wants: Readonly<Partial<Record<SectionId, boolean>>>,
  canLeave: boolean,
): SectionId | "leave" | null {
  const home = standings.find(
    (s) => isRequired(s) && wants[s.id] === true && open.includes(SECTIONS[s.id].group),
  );
  return home?.id ?? (canLeave ? "leave" : null);
}

// ---- The projects folder ----

/**
 * A folder on offer or picked. `kind` is what choosing it comes to: it `holds`
 * projects, it is `one`, or it has none yet (`new`).
 */
export type FolderChoice = Pick<ProjectFolder, "path" | "kind" | "projects" | "partial" | "lastWorked"> & {
  /** What Tug found there, under the path. */
  found: string;
};

const fromSuggestion = (folder: ProjectFolder): FolderChoice => ({
  path: folder.path,
  kind: folder.kind,
  projects: folder.projects,
  partial: folder.partial,
  lastWorked: folder.lastWorked,
  found: projectFolderFound(folder),
});

/**
 * A folder read by itself rather than suggested; `null` until it has been
 * read. One the look explains nothing about is where projects live.
 */
export function choiceFromReading(path: string, folder: FolderReading): FolderChoice | null {
  if (folder == null) return null;
  const choice = (kind: ProjectFolder["kind"], projects: number): Omit<FolderChoice, "found"> => ({
    path,
    kind,
    projects,
    partial: folder.partial,
    lastWorked: null,
  });
  if (folder.kind === "project") {
    return { ...choice("one", 1), found: projectFolderFound({ ...choice("one", 1), worked: 0 }) };
  }
  const count = folder.repositories.length;
  return count > 0
    ? { ...choice("holds", count), found: projectFolderFound({ ...choice("holds", count), worked: 0 }) }
    : { ...choice("new", 0), found: "No projects yet. Each project gets a folder inside." };
}

/** The folder offered when nothing was found, for the home directory `home`. */
const freshFolder = (home: string): FolderChoice =>
  fromSuggestion({
    path: `${home}/Developer`,
    kind: "new",
    projects: 0,
    partial: false,
    worked: 0,
    lastWorked: null,
  });

/**
 * The folders to list. The stored one leads, whether or not Tug would have
 * suggested it; then the suggestions, best first. With neither, once Tug has
 * looked, a folder to be made. `picked` is kept when a later look drops it, so
 * a pick never vanishes under the user.
 */
export function folderChoices(facts: {
  stored: string;
  storedReading: FolderReading;
  suggested: ProjectFoldersReading;
  home: string | null;
  picked: FolderChoice | null;
}): FolderChoice[] {
  const { stored, storedReading, suggested, home, picked } = facts;
  const found = (suggested ?? []).map(fromSuggestion);
  const list: FolderChoice[] = [];
  if (stored !== "") {
    const known =
      found.find(({ path }) => path === stored) ?? choiceFromReading(stored, storedReading);
    list.push(
      known ?? {
        path: stored,
        kind: "new",
        projects: 0,
        partial: false,
        lastWorked: null,
        found: storedReading === undefined ? "Looking at it…" : "Tug couldn’t look at it.",
      },
    );
  }
  list.push(...found.filter(({ path }) => path !== stored));
  if (list.length === 0 && suggested !== undefined && home !== null) list.push(freshFolder(home));
  if (picked !== null && !list.some(({ path }) => path === picked.path)) list.push(picked);
  return list;
}

/** `path` with the home directory as `~`. */
export function homeRelative(path: string, home: string | null): string {
  if (home === null) return path;
  return path === home ? "~" : path.startsWith(`${home}/`) ? `~${path.slice(home.length)}` : path;
}

/** What the folder and how a session opens come to, in one sentence or two. */
export function folderOutcome(
  choice: Pick<FolderChoice, "kind" | "projects" | "partial">,
  opens: NewSessionOpens,
  shown: string,
): string {
  switch (choice.kind) {
    case "holds": {
      if (opens === "last") {
        return `A new session opens in the project you last worked in. New projects go in ${shown}.`;
      }
      // A count that may be short, or of one, is no count to choose among.
      const which = choice.partial || choice.projects < 2 ? "project" : `of the ${choice.projects} projects`;
      return `Each new session asks which ${which} in ${shown} to open. New projects go in ${shown}.`;
    }
    case "one":
      return `Every new session opens in ${shown}. Tug never asks which project.`;
    case "new":
      return `Your first session starts a new project inside ${shown}. Nothing is ever opened in ${shown} itself.`;
  }
}

/** Where Start opens the first session: a project, or `""` for the picker. */
export function firstSessionIn(
  choice: Pick<FolderChoice, "path" | "kind" | "lastWorked">,
  opens: NewSessionOpens,
): string {
  if (choice.kind === "one") return choice.path;
  return choice.kind === "holds" && opens === "last" ? (choice.lastWorked ?? "") : "";
}
