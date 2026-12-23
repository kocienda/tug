/**
 * folder-store — what a folder is, as tugcast answers it: one project, where
 * projects live with the repositories inside, or unknown.
 *
 * The answer comes from `POST /api/fs/folder`, which looks at the disk first
 * and uses the user's own answer only while the look finds nothing. Every
 * surface that treats the two kinds of folder differently reads this store, so
 * none works the question out for itself. Unknown is treated as one project;
 * {@link holdsProjects} is that rule, written once.
 *
 * The first read of a path asks for it, and the answer is kept until something
 * asks again: a surface that opens over a folder calls `refresh`, since
 * repositories come and go on disk with nothing to say so. The user's answer is
 * a setting every page hears change, so an answer given in Configure Tug's page
 * has each other page ask again about the folders it has read.
 *
 * Laws: [L02] read through {@link useFolder} (`useSyncExternalStore`); an entry
 * is replaced, never mutated. [L29] the canonical path is the server's.
 *
 * @module lib/folder-store
 */

import { useCallback } from "react";

import { useSyncExternalStore } from "@/lib/gesture-scope";
import { Subscribable } from "@/lib/subscribable";
import { getTugbankClient } from "@/lib/tugbank-singleton";
import { DEFAULT_PROJECT_PATH_DOMAIN } from "@/settings-api";

/** The setting tugcast keeps the user's answer in. Only tugcast writes it. */
const FOLDER_ANSWER_KEY = "folder-answer";

/** What a folder is, when that is known. */
export type FolderKind = "project" | "projects";

/** A repository found directly inside a folder. */
export interface FolderRepository {
  name: string;
  /** Canonical. */
  path: string;
}

export interface Folder {
  /** Canonical. */
  path: string;
  /** `null` is unknown. */
  kind: FolderKind | null;
  /** Whether the disk said so or the user did; `null` when unknown. */
  source: "disk" | "user" | null;
  /** By name; empty unless the disk found them. */
  repositories: readonly FolderRepository[];
  /** The look stopped at its bound, so the folder may hold more. */
  partial: boolean;
}

/** A folder, `null` when tugcast could not be asked, `undefined` until it answers. */
export type FolderReading = Folder | null | undefined;

/** Whether projects live in this folder. Anything not known to is one project. */
export function holdsProjects(folder: FolderReading): boolean {
  return folder?.kind === "projects";
}

/** Read a `/api/fs/folder` reply, or `null` when it is not one. */
export function parseFolder(body: unknown): Folder | null {
  if (typeof body !== "object" || body === null) return null;
  const { path, kind, source, repositories, partial } = body as Record<string, unknown>;
  if (typeof path !== "string" || !Array.isArray(repositories)) return null;
  return {
    path,
    kind: kind === "project" || kind === "projects" ? kind : null,
    source: source === "disk" || source === "user" ? source : null,
    repositories: repositories.filter(
      (found): found is FolderRepository =>
        typeof found?.name === "string" && typeof found?.path === "string",
    ),
    partial: partial === true,
  };
}

async function askFolder(path: string, answer?: FolderKind): Promise<Folder | null> {
  try {
    const res = await fetch("/api/fs/folder", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ path, answer }),
    });
    return res.ok ? parseFolder(await res.json()) : null;
  } catch {
    return null;
  }
}

export class FolderStore extends Subscribable {
  private readonly readings = new Map<string, Folder | null>();
  /** The newest ask per path; an older one landing late is dropped. */
  private readonly asks = new Map<string, number>();
  private watching = false;

  /** What the folder at `path` is. The first read of a path asks for it. */
  read(path: string): FolderReading {
    if (path === "") return null;
    if (!this.asks.has(path)) void this.refresh(path);
    return this.readings.get(path);
  }

  /** Look again. The last reading stands until the new one lands. */
  async refresh(path: string): Promise<Folder | null> {
    return this.ask(path);
  }

  /**
   * Store the user's answer to "What is this folder?" and resolve with the
   * folder as it now reads, or `null` when nothing was stored; the last
   * reading then stands.
   */
  async answer(path: string, kind: FolderKind): Promise<Folder | null> {
    return this.ask(path, kind);
  }

  private async ask(path: string, answer?: FolderKind): Promise<Folder | null> {
    if (path === "") return null;
    this.watchAnswer();
    const ask = (this.asks.get(path) ?? 0) + 1;
    this.asks.set(path, ask);
    const folder = await askFolder(path, answer);
    const kept = folder === null && this.readings.get(path);
    if (this.asks.get(path) === ask && !kept) {
      this.readings.set(path, folder);
      this.notify();
    }
    return folder;
  }

  /** Ask again about every folder read when the user's answer changes. */
  private watchAnswer(): void {
    const client = getTugbankClient();
    if (this.watching || client === null) return;
    this.watching = true;
    const stored = () =>
      JSON.stringify(client.get(DEFAULT_PROJECT_PATH_DOMAIN, FOLDER_ANSWER_KEY)?.value ?? null);
    let last = stored();
    client.onDomainChanged((domain) => {
      if (domain !== DEFAULT_PROJECT_PATH_DOMAIN) return;
      const now = stored();
      if (now === last) return;
      last = now;
      for (const path of this.asks.keys()) void this.refresh(path);
    });
  }
}

/** The page's one folder store. */
export const folderStore = new FolderStore();

/** React read of what the folder at `path` is ([L02]). */
export function useFolder(path: string): FolderReading {
  const read = useCallback(() => folderStore.read(path), [path]);
  return useSyncExternalStore(folderStore.subscribe, read, read);
}
