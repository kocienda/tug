/**
 * project-folders-store — folders the user's projects may live in, best guess
 * first, as tugcast finds them.
 *
 * The answer comes from `GET /api/fs/project-folders`, which reads where work
 * has been done and a few well-known places. It is asked for only by
 * {@link ProjectFoldersStore.refresh}, called when the setup panel comes up,
 * since nothing says when a project is made. What one folder is, once picked, is
 * `folder-store`'s to say.
 *
 * Laws: [L02] read through {@link useProjectFolders} (`useSyncExternalStore`);
 * the list is replaced, never mutated. [L29] each path is the server's.
 *
 * @module lib/project-folders-store
 */

import { useSyncExternalStore } from "@/lib/gesture-scope";
import { Subscribable } from "@/lib/subscribable";

/**
 * What a suggested folder is: it `holds` projects, it is `one` project, the only
 * one worked in, or it is `new`, offered because nothing was found.
 */
export type ProjectFolderKind = "holds" | "one" | "new";

export interface ProjectFolder {
  /** Canonical. */
  path: string;
  kind: ProjectFolderKind;
  /** How many projects it holds, as far as could be told. */
  projects: number;
  /** It may hold more than `projects`. */
  partial: boolean;
  /** How many of them a session has been opened on. */
  worked: number;
  /** The one worked in last, or `null` when none has been. */
  lastWorked: string | null;
}

/** The folders, `null` when tugcast could not be asked, `undefined` until it answers. */
export type ProjectFoldersReading = readonly ProjectFolder[] | null | undefined;

const count = (value: unknown): number =>
  typeof value === "number" && Number.isInteger(value) && value > 0 ? value : 0;

function parseProjectFolder(body: unknown): ProjectFolder | null {
  if (typeof body !== "object" || body === null) return null;
  const { path, kind, projects, partial, worked, last_worked } = body as Record<string, unknown>;
  if (typeof path !== "string" || path === "") return null;
  if (kind !== "holds" && kind !== "one" && kind !== "new") return null;
  return {
    path,
    kind,
    projects: count(projects),
    partial: partial === true,
    worked: count(worked),
    lastWorked: typeof last_worked === "string" && last_worked !== "" ? last_worked : null,
  };
}

/**
 * Read a `/api/fs/project-folders` reply, or `null` when it is not one. A folder
 * that cannot be read is left out, and the rest stand.
 */
export function parseProjectFolders(body: unknown): readonly ProjectFolder[] | null {
  if (typeof body !== "object" || body === null) return null;
  const { folders } = body as Record<string, unknown>;
  if (!Array.isArray(folders)) return null;
  return folders.map(parseProjectFolder).filter((folder) => folder !== null);
}

async function askProjectFolders(): Promise<readonly ProjectFolder[] | null> {
  try {
    const res = await fetch("/api/fs/project-folders");
    return res.ok ? parseProjectFolders(await res.json()) : null;
  } catch {
    return null;
  }
}

export class ProjectFoldersStore extends Subscribable {
  private reading: ProjectFoldersReading;
  /** The newest ask; an older one landing late is dropped. */
  private asked = 0;

  getSnapshot = (): ProjectFoldersReading => this.reading;

  /** Look again. The last list stands until a new one lands, and over a failure. */
  async refresh(): Promise<void> {
    const ask = ++this.asked;
    const folders = await askProjectFolders();
    if (ask !== this.asked || (folders === null && this.reading)) return;
    this.reading = folders;
    this.notify();
  }
}

/** The page's one store of suggested folders. */
export const projectFoldersStore = new ProjectFoldersStore();

/** React read of the suggested folders ([L02]). */
export function useProjectFolders(): ProjectFoldersReading {
  const { subscribe, getSnapshot } = projectFoldersStore;
  return useSyncExternalStore(subscribe, getSnapshot, getSnapshot);
}
