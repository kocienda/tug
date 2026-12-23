/**
 * new-project — client for `POST /api/fs/project`, tugcast's one operation
 * that makes a project inside the folder projects live in: it creates the
 * folder, initializes a repository in it, and leaves nothing behind when it
 * cannot. A name that is taken is refused, never adopted.
 *
 * @module lib/new-project
 */

import { basename } from "@/lib/display-path";

/** The project's canonical path, or why there is none, in words to show. */
export type NewProject = { path: string } | { refusal: string };

/**
 * Why `name` could not be made in `parent`, from tugcast's name for the reason.
 * `detail` is git's own words, sent only when git is what failed.
 */
export function newProjectRefusal(
  parent: string,
  name: string,
  error: unknown,
  detail?: unknown,
): string {
  const folder = basename(parent) || parent;
  switch (error) {
    case "bad_name":
    case "denied":
      return "Can't use that name";
    case "already_exists":
      return `“${name}” already exists`;
    case "not_found":
      return `${folder} doesn't exist`;
    case "inside_project":
      return `${folder} is a project itself`;
    case "permission_denied":
      return `No permission to write in ${folder}`;
    case "no_git":
      return "git isn't installed";
    case "git_failed":
      return typeof detail === "string" && detail !== "" ? `git failed: ${detail}` : "git failed";
    default:
      return "Couldn't make the project";
  }
}

/** Make the project `name` in the folder `parent`. */
export async function makeProject(parent: string, name: string): Promise<NewProject> {
  try {
    const res = await fetch("/api/fs/project", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ parent, name }),
    });
    const body = (await res.json()) as Record<string, unknown> | null;
    if (res.ok && typeof body?.path === "string") return { path: body.path };
    return { refusal: newProjectRefusal(parent, name, body?.error, body?.detail) };
  } catch {
    return { refusal: newProjectRefusal(parent, name, null) };
  }
}
