/**
 * The project path the Session picker opens on, before the user has touched
 * the field — and the one read of it that happens OUTSIDE a render.
 *
 * It lives here rather than beside `SessionProjectPickerForm` because `lib`
 * opens sessions by it too, and because `session-card.tsx` and
 * `session-picker-form.tsx` are frozen Fast Refresh boundaries
 * (`src/lib/__tests__/fast-refresh-boundary.test.ts`): a runtime non-component
 * export there re-mixes the boundary and puts a full page reload back into the
 * transcript spine.
 */

import type { TaggedValue } from "@/lib/tugbank-client";
import { getTugbankClient } from "@/lib/tugbank-singleton";
import { useTugbankValue } from "@/lib/use-tugbank-value";
import { hostFactsStore, useHostFacts } from "@/lib/host-facts-store";
import { useWorkspaceProjectDirs } from "@/lib/frontmost-project";
import { holdsProjects, useFolder } from "@/lib/folder-store";
import {
  DEFAULT_PROJECT_PATH_DOMAIN,
  DEFAULT_PROJECT_PATH_KEY,
} from "@/settings-api";

/** Where the deck keeps the user's recently opened project paths. */
export const RECENT_PROJECTS_DOMAIN = "dev.tugapp.dev";
export const RECENT_PROJECTS_KEY = "recent-projects";

/**
 * Where the Swift host writes the path it suggests at every launch — the repo
 * source tree on debug builds, `$HOME` on release.
 */
export const INITIAL_PROJECT_PATH_DOMAIN = "dev.tugapp.app";
export const INITIAL_PROJECT_PATH_KEY = "initial-project-path";

/**
 * Pure parser for the `dev.tugapp.dev / recent-projects` tagged-value
 * entry. Mirrors `readSessionRecentProjects` in shape — split out so the
 * picker can subscribe to live updates via `useTugbankValue` instead of
 * reading once into `useState` (an L02 violation when external state
 * is copied into React state, even via a lazy initial value).
 */
export function parseRecents(entry: TaggedValue | undefined): string[] {
  if (!entry || entry.kind !== "json" || entry.value === undefined) return [];
  const raw = entry.value as { paths?: unknown } | null;
  if (!raw || typeof raw !== "object" || !Array.isArray(raw.paths)) return [];
  return raw.paths.filter(
    (p): p is string => typeof p === "string" && p.length > 0,
  );
}

/**
 * Parse a tugbank string value. The Swift host writes
 * `dev.tugapp.app/initial-project-path` as `{ kind: "string" }` via
 * `TugbankClient.setString` — empty string when the key is missing
 * or shaped unexpectedly.
 */
export function parseString(entry: TaggedValue | undefined): string {
  if (!entry || entry.kind !== "string" || typeof entry.value !== "string")
    return "";
  return entry.value;
}

/**
 * The seed precedence: the workspace's frontmost project, then the most-recent
 * project, then the user's default project directory, then the Swift-provided
 * hint, then the backend home directory, then nothing.
 *
 * The workspace leads because the recents are machine-global: after a stint in
 * another workspace, the most-recent project is that workspace's, and a new
 * session opened here would land there. The workspace's own bound cards say
 * which project it is for (`workspaceProjectDirs`).
 *
 * The default tier reads the *explicit* setting, never the `<home>/tug`
 * resolution: an unset key falls through to the Swift hint (which seeds the
 * repo source tree on debug builds) instead of being shadowed by a computed
 * path the user never chose.
 *
 * It is a pure function called at render rather than an effect writing state
 * ([P10], [L02]) because the picker's FIRST render has to carry the path the
 * picker will be drawn with. A picker rendered at the empty path lists no
 * sessions and stands some 174px shorter than the one the user sees, and the
 * height read before a card commits is read off that first render.
 */
export function seedPathFrom(
  workspaceDirs: readonly string[],
  recents: readonly string[],
  defaultProjectPath: string,
  initialProjectPath: string,
  homeDir: string | undefined,
): string {
  if (workspaceDirs.length > 0) return workspaceDirs[0];
  if (recents.length > 0) return recents[0];
  if (defaultProjectPath !== "") return defaultProjectPath;
  if (initialProjectPath !== "") return initialProjectPath;
  return homeDir ?? "";
}

/**
 * The seed's last three rungs — the default-project setting, the host's hint,
 * home — as one path: the project the picker offers when no bound card and no
 * recent project names one, so a first launch opens on somewhere rather than
 * on an empty list.
 */
export function fallbackProjectDirFrom(
  defaultProjectPath: string,
  initialProjectPath: string,
  homeDir: string | undefined,
): string {
  return seedPathFrom([], [], defaultProjectPath, initialProjectPath, homeDir);
}

/**
 * {@link fallbackProjectDirFrom} as it stands right now, read straight off the
 * stores — for the arriving card's quiet source, which runs outside any render
 * and so cannot read them through `useTugbankValue` / `useHostFacts`.
 */
export function readFallbackProjectDir(): string {
  const client = getTugbankClient();
  return fallbackProjectDirFrom(
    readDefaultProjectDir(),
    client === null
      ? ""
      : parseString(
          client.get(INITIAL_PROJECT_PATH_DOMAIN, INITIAL_PROJECT_PATH_KEY),
        ),
    hostFactsStore.getSnapshot()?.home,
  );
}

/** The default project directory the user chose, live ([L02]); `""` when unset. */
export function useDefaultProjectDir(): string {
  return useTugbankValue(
    DEFAULT_PROJECT_PATH_DOMAIN,
    DEFAULT_PROJECT_PATH_KEY,
    parseString,
    "",
  );
}

/** {@link useDefaultProjectDir}, read outside a render. */
export function readDefaultProjectDir(): string {
  const client = getTugbankClient();
  return client === null
    ? ""
    : parseString(client.get(DEFAULT_PROJECT_PATH_DOMAIN, DEFAULT_PROJECT_PATH_KEY));
}

/** {@link fallbackProjectDirFrom}, live ([L02]). */
export function useFallbackProjectDir(): string {
  const defaultProjectPath = useDefaultProjectDir();
  const initialProjectPath = useTugbankValue(
    INITIAL_PROJECT_PATH_DOMAIN,
    INITIAL_PROJECT_PATH_KEY,
    parseString,
    "",
  );
  const hostFacts = useHostFacts();
  return fallbackProjectDirFrom(
    defaultProjectPath,
    initialProjectPath,
    hostFacts?.home,
  );
}

const NO_RECENTS: string[] = [];

/** The recents as they stand, read outside a render. */
export function readRecents(): string[] {
  const client = getTugbankClient();
  return client === null
    ? NO_RECENTS
    : parseRecents(client.get(RECENT_PROJECTS_DOMAIN, RECENT_PROJECTS_KEY));
}

/** The recents, live ([L02]). */
export function useRecents(): string[] {
  return useTugbankValue(
    RECENT_PROJECTS_DOMAIN,
    RECENT_PROJECTS_KEY,
    parseRecents,
    NO_RECENTS,
  );
}

/**
 * The seed path, live — the same five inputs through the same precedence,
 * each read through its store's hook ([L02]).
 *
 * For a surface that has to say where a Session card that has not connected
 * yet is about to open, without being the picker: the Workspaces card names
 * such a card by this path's project. It is the project of the group the
 * picker OPENS on — the first group, which holds the initial selection — not
 * whatever the user has since picked in it. A picker offering only what is in
 * the folder projects live in opens on none of them, and this is `""`.
 */
export function useSeedPath(): string {
  const workspaceDirs = useWorkspaceProjectDirs();
  const recents = useRecents();
  const fallback = useFallbackProjectDir();
  const opensOnNone = holdsProjects(useFolder(useDefaultProjectDir()));
  return seedPathFrom(workspaceDirs, recents, opensOnNone ? "" : fallback, "", undefined);
}
