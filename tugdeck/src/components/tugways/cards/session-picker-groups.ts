/**
 * The Choose Session sheet's project groups, as data.
 *
 * The sheet is one list of sessions grouped by project, and which projects it
 * shows is decided here: the workspace's own projects first — every project a
 * bound card in this deck has open, frontmost first — then the recent
 * projects in their stored order, minus any already shown, and nothing else
 * the list adds on its own — save that when neither names a project, the
 * seed's last rungs (the default-project setting, the host's hint, home) do,
 * so a first launch opens on somewhere rather than on an empty list. When the
 * default project directory is the folder projects live in, the repositories
 * inside it follow, whether or not one ever had a session, and the folder
 * itself is the last group of all: working across several repositories at once
 * is a real use, and a quiet one. None of those opens unfolded or selected.
 * The one other group is a directory the user TYPED or browsed into the project
 * directory field: it comes after every project, so what that directory
 * already holds is in view before a session is started there. A project is a group
 * whether or not it holds sessions, so a workspace project with none still
 * offers somewhere to start one.
 *
 * A group is a DIRECTORY, not a spelling. One directory reached through a
 * symlink and through its target is two strings and one project, and only the
 * server can say so ([L29]), so every candidate path is identified by its
 * canonical spelling from the server's gateway (`canonical-dir-store`) and a
 * group's `projectDir` is that spelling — the one it is listed, compared and
 * opened under. Until the server has answered, a path stands for itself.
 *
 * Each group's rows come from its own `list_sessions` listing: there is no
 * cross-project listing on the wire, and the store already caches one
 * snapshot per path. So a group settles on its own, and until it does it
 * says so rather than reading as empty. A folder can hold a great many
 * repositories, so theirs are asked for a few at a time.
 *
 * The derivations are pure functions over data, so the sheet's render and a
 * read taken outside one ({@link readPickerGroupSpecs}) agree; the hook
 * ({@link usePickerGroups}) only feeds them their live inputs.
 *
 * @module components/tugways/cards/session-picker-groups
 */

import { useLayoutEffect, useMemo } from "react";

import { basename } from "@/lib/display-path";
import {
  canonicalDirStore,
  useCanonicalLookup,
  type CanonicalLookup,
} from "@/lib/canonical-dir-store";
import {
  useWorkspaceProjectDirs,
  workspaceProjectDirs,
} from "@/lib/frontmost-project";
import {
  folderStore,
  holdsProjects,
  useFolder,
  type FolderReading,
} from "@/lib/folder-store";
import {
  listingInFlight,
  PACED_LISTINGS,
  useSessionLedgers,
  type SessionLedgerStore,
  type WorkspaceSnapshot,
} from "@/lib/session-ledger-store";
import type { SessionRow } from "@/protocol";

import {
  readDefaultProjectDir,
  readFallbackProjectDir,
  readRecents,
  useDefaultProjectDir,
  useFallbackProjectDir,
  useRecents,
} from "@/lib/session-picker-seed";

/** Which project a group is, and why it is in the sheet. */
export interface PickerGroupSpec {
  projectDir: string;
  /** Open in a bound card of the workspace the sheet stands in. */
  inWorkspace: boolean;
  /** Named by the user in the project directory field, not by the deck or the recents. */
  typed?: boolean;
  /**
   * The seed's last rungs standing in for a list that named nothing — the
   * default-project setting, the host's hint, or home. Not a recent project,
   * so there is nothing to remove it from.
   */
  fallback?: boolean;
  /**
   * Here because projects live in the default project directory: a repository
   * `inside` it, or the folder `itself`. The user has not worked in it, so it
   * neither opens unfolded nor is selected for them.
   */
  folder?: "inside" | "itself";
  /**
   * The server has not yet named this path's canonical spelling, so
   * `projectDir` is the spelling it was handed. Such a group is drawn pending
   * and its listing is not asked for: a listing keyed on an unconfirmed
   * spelling would be thrown away the moment the answer re-keyed the group,
   * and the rows would vanish and come back ([L29]).
   */
  unresolved?: boolean;
}

/**
 * The groups the sheet shows, in order: the workspace's projects, then the
 * recents not already among them — or, when those two name nothing, the
 * fallback project — then the typed folder when it is none of those. When
 * projects live in `folder`, the default project directory, its repositories
 * stand between the recents and the typed folder in place of the fallback, and
 * the folder itself is last.
 * Every path is identified by `canonicalOf` — the server's canonical spelling
 * ([L29]) — and a group's `projectDir` is that identity, so two spellings of
 * one directory are one group whichever list named it first. Empty paths are
 * dropped. The first group is the seed path (`seedPathFrom`), by construction,
 * unless it is there only for `folder`.
 */
export function pickerGroupSpecsFrom(
  workspaceDirs: readonly string[],
  recents: readonly string[],
  fallbackDir = "",
  typedDir = "",
  canonicalOf: CanonicalLookup = (path) => path,
  folder: FolderReading = null,
): PickerGroupSpec[] {
  const specs: PickerGroupSpec[] = [];
  const seen = new Set<string>();
  const add = (spec: PickerGroupSpec): void => {
    if (spec.projectDir === "" || seen.has(spec.projectDir)) return;
    seen.add(spec.projectDir);
    specs.push(spec);
  };
  // A path's identity, and whether the server has confirmed it.
  const id = (dir: string): { projectDir: string; unresolved?: true } => {
    if (dir === "") return { projectDir: "" };
    const canonical = canonicalOf(dir);
    return canonical === undefined ? { projectDir: dir, unresolved: true } : { projectDir: canonical };
  };
  for (const dir of workspaceDirs) add({ ...id(dir), inWorkspace: true });
  for (const dir of recents) add({ ...id(dir), inWorkspace: false });
  const holder = holdsProjects(folder) ? folder : null;
  if (specs.length === 0 && !holder) {
    add({ ...id(fallbackDir), inWorkspace: false, fallback: true });
  }
  // The folder's paths come from the server canonical already.
  for (const { path } of holder?.repositories ?? []) {
    add({ projectDir: path, inWorkspace: false, folder: "inside" });
  }
  add({ ...id(typedDir), inWorkspace: false, typed: true });
  if (holder) add({ projectDir: holder.path, inWorkspace: false, folder: "itself" });
  return specs;
}

/**
 * The groups that open unfolded: the workspace's, or — when no card in the
 * workspace is bound — the first group, unless it is there only because of the
 * folder projects live in: which of those to work in is the user's to say.
 */
export function defaultOpenDirs(specs: readonly PickerGroupSpec[]): string[] {
  const workspace = specs.filter((s) => s.inWorkspace).map((s) => s.projectDir);
  if (workspace.length > 0) return workspace;
  return specs.length > 0 && specs[0].folder === undefined ? [specs[0].projectDir] : [];
}

/**
 * Where a group's listing stands. `pending` until its first `list_sessions`
 * settles; `missing` when the host says the directory is not there, which
 * outranks the rows (there are none to offer, and Open would fail);
 * `error` when the listing failed; `ready` otherwise.
 */
export type PickerGroupStatus = "pending" | "ready" | "missing" | "error";

/** One group as the sheet draws it. */
export interface PickerGroup extends PickerGroupSpec {
  /** The project's name: the path's last segment. */
  name: string;
  status: PickerGroupStatus;
  /**
   * The sessions the sheet lists for the group — those with resumable
   * content ({@link hasResumableContent}) — in the ledger's newest-first
   * order. Empty unless `ready`.
   */
  rows: readonly SessionRow[];
  /**
   * Every row the listing holds, shown or not. The Trash sweep takes these:
   * a session with nothing in it is not listed, but it is still the group's.
   */
  listed: readonly SessionRow[];
  /** Listed sessions open right now, in Tug or in a terminal. */
  live: number;
  /** Listed sessions that could be moved to the Trash: those not live. */
  trashable: number;
  /** The host is still scanning on-disk transcripts for this folder. */
  scanning: boolean;
  /** How far that scan has got, when the host has said. */
  scanProgress?: { parsed: number; total: number };
}

const NO_ROWS: readonly SessionRow[] = Object.freeze([]);

/**
 * Whether a group is one of the recent projects, and so carries the band's
 * remove-from-recents button: the workspace's own projects are there because a
 * bound card is, and a typed folder, the fallback, or a group there for the
 * folder projects live in was never in the recents.
 */
export function isRecentGroup(spec: PickerGroupSpec): boolean {
  return (
    !spec.inWorkspace &&
    spec.typed !== true &&
    spec.fallback !== true &&
    spec.folder === undefined
  );
}

/** Whether a row is open right now — such a row can be neither trashed nor resumed twice. */
export function isLiveSessionRow(row: SessionRow): boolean {
  return row.state === "live" || row.terminal_live !== null;
}

/**
 * Whether a session has anything to resume, by ANY signal: on-disk bytes, a
 * canonical turn, or a live process. Only a truly empty row — an opened and
 * closed card with nothing in it — is left out of the list.
 */
export function hasResumableContent(row: SessionRow): boolean {
  return (row.file_size ?? 0) > 0 || row.turn_count > 0 || row.state === "live";
}

/** A group's facts, from its spec and its listing's snapshot. */
export function pickerGroupFrom(
  spec: PickerGroupSpec,
  snapshot: WorkspaceSnapshot,
): PickerGroup {
  const name = basename(spec.projectDir) || spec.projectDir;
  const status: PickerGroupStatus =
    snapshot.dirExists === false
      ? "missing"
      : snapshot.status === "ready"
        ? "ready"
        : snapshot.status === "error"
          ? "error"
          : "pending";
  const listed = status === "ready" ? snapshot.rows : NO_ROWS;
  const rows = listed.length === 0 ? NO_ROWS : listed.filter(hasResumableContent);
  const live = rows.filter(isLiveSessionRow).length;
  return {
    ...spec,
    name,
    status,
    rows,
    listed,
    live,
    trashable: rows.length - live,
    scanning: snapshot.scanning === true,
    scanProgress: snapshot.scanProgress,
  };
}

/**
 * The group set as it stands, read outside a render (no typed folder: none is
 * typed yet), and whether the server has said all the set rests on: every
 * candidate's canonical spelling — until it has, two spellings of one
 * directory may still read as two groups — and what the default project
 * directory is, which may add groups.
 */
export function readPickerGroupSpecs(): { specs: PickerGroupSpec[]; resolved: boolean } {
  const workspaceDirs = workspaceProjectDirs();
  const recents = readRecents();
  const fallbackDir = readFallbackProjectDir();
  const folder = folderStore.read(readDefaultProjectDir());
  const named = canonicalDirStore.allResolved([
    ...workspaceDirs,
    ...recents,
    fallbackDir,
  ]);
  return {
    specs: pickerGroupSpecsFrom(
      workspaceDirs,
      recents,
      fallbackDir,
      "",
      (path) => canonicalDirStore.canonicalOf(path),
      folder,
    ),
    resolved: named && folder !== undefined,
  };
}

/**
 * Re-ask each group's listing once per opening of the sheet, noting in
 * `refreshed` the ones done. A group there for the folder projects live in
 * takes its turn: one whose first listing is still to come needs no second,
 * and the rest wait while {@link PACED_LISTINGS} are in flight, for the call
 * the next settle brings.
 */
export function refreshPickerListings(
  store: Pick<SessionLedgerStore, "peek" | "refresh">,
  groups: readonly PickerGroupSpec[],
  refreshed: Set<string>,
): void {
  const waits = (g: PickerGroupSpec): boolean => listingInFlight(store.peek(g.projectDir));
  let inFlight = groups.filter((g) => g.folder !== undefined && waits(g)).length;
  for (const group of groups) {
    const dir = group.projectDir;
    // A group the server has not named yet has no listing to refresh, and a
    // refresh under its raw spelling would key one ([L29]).
    if (group.unresolved === true || refreshed.has(dir)) continue;
    if (group.folder !== undefined) {
      if (store.peek(dir) === undefined || waits(group)) {
        refreshed.add(dir);
        continue;
      }
      if (inFlight >= PACED_LISTINGS) continue;
      inFlight += 1;
    }
    refreshed.add(dir);
    store.refresh(dir);
  }
}

/**
 * The folder a new project can be made in: the default project directory when
 * projects live there, in the server's canonical spelling, live ([L02]); `""`
 * otherwise.
 */
export function useNewProjectParent(): string {
  const folder = useFolder(useDefaultProjectDir());
  return folder && holdsProjects(folder) ? folder.path : "";
}

/**
 * The sheet's groups, live: the group set from the workspace's bound cards,
 * the recents, the folder projects live in and the typed folder, each with its
 * own listing's facts ([L02]
 * — both stores and every listing are read through `useSyncExternalStore`).
 * Reading a group's listing is what asks for it, so the fan-out happens here.
 */
export function usePickerGroups(typedDir = ""): readonly PickerGroup[] {
  const workspaceDirs = useWorkspaceProjectDirs();
  const recents = useRecents();
  const fallbackDir = useFallbackProjectDir();
  const canonicalOf = useCanonicalLookup();
  const defaultDir = useDefaultProjectDir();
  const folder = useFolder(defaultDir);
  // Repositories come and go on disk with nothing to say so: look again each
  // time the sheet opens. A first look, still on its way, is new enough.
  useLayoutEffect(() => {
    if (folderStore.read(defaultDir) !== undefined) void folderStore.refresh(defaultDir);
  }, [defaultDir]);
  const specs = useMemo(
    () => pickerGroupSpecsFrom(workspaceDirs, recents, fallbackDir, typedDir, canonicalOf, folder),
    [workspaceDirs, recents, fallbackDir, typedDir, canonicalOf, folder],
  );
  // An unresolved group asks for no listing; the empty path reads as idle,
  // which the group draws as pending.
  const dirs = useMemo(
    () => specs.map((s) => (s.unresolved === true ? "" : s.projectDir)),
    [specs],
  );
  const paced = useMemo(
    () => new Set(specs.filter((s) => s.folder !== undefined).map((s) => s.projectDir)),
    [specs],
  );
  const snapshots = useSessionLedgers(dirs, paced);
  return useMemo(
    () => specs.map((spec, i) => pickerGroupFrom(spec, snapshots[i])),
    [specs, snapshots],
  );
}
