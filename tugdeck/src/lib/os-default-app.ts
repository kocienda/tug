/**
 * os-default-app — whether a file is on disk, and which app macOS would open
 * it in.
 *
 * The preview lightbox offers Open in Default App, which hands the file to
 * `NSWorkspace` the way `open` does. Two things about that only the host
 * knows: whether the file is still there (a button that opens nothing is a
 * dead click), and the app's name, which is what the button's tooltip says:
 * "Open in Preview" rather than "Open in Default App". The question goes
 * through the host bridge (`defaultApp` in `tugapp/Sources/MainWindow.swift`).
 *
 * The answer is cached by path and read through `useSyncExternalStore`
 * ([L02]). Unlike a QuickLook thumbnail it can change under the reader (a
 * render rewrites the file, the user changes a type's default app), so every
 * {@link requestDefaultApp} asks again; the last answer stays readable while
 * the next is in flight, so a lightbox opened on a known file shows its app
 * name at once.
 *
 * @module lib/os-default-app
 */

import { createSubscribable } from "./subscribable";
import { hostAvailable, onHostMessage, postToHost } from "../host/channel";
import { defaultAppToHost, defaultAppToPage } from "../host/declarations/services";

/** What the host said about a path. */
export interface DefaultAppAnswer {
  /** The file is on disk. */
  readonly exists: boolean;
  /** The display name of the app that opens it, or null when none does. */
  readonly appName: string | null;
}

/** Answers by path. A path absent from the map has never been answered. */
const answers = new Map<string, DefaultAppAnswer>();

/** Paths with a question in flight, so a re-render never asks twice at once. */
const inFlight = new Set<string>();

const listeners = createSubscribable();

/** Subscribe to answers — the `useSyncExternalStore` half. */
export function subscribeToDefaultApps(listener: () => void): () => void {
  return listeners.subscribe(listener);
}

/**
 * The last answer for `path`, or `undefined` before the first. Snapshot-stable:
 * the same object until a new answer replaces it.
 */
export function defaultAppFor(path: string): DefaultAppAnswer | undefined {
  return answers.get(path);
}

/** The host answers from `NSWorkspace` and the file system: a quick question. */
const DEFAULT_APP_TIMEOUT_MS = 5_000;

const pending = new Map<string, (answer: DefaultAppAnswer) => void>();

let callbackInstalled = false;
let requestSeq = 0;

function installCallback(): void {
  if (callbackInstalled) return;
  callbackInstalled = true;
  onHostMessage(defaultAppToPage, ({ requestId, exists, appName }) => {
    pending.get(requestId)?.({ exists, appName });
  });
}

/** The same answer, so an unchanged reply does not re-render its readers. */
function sameAnswer(a: DefaultAppAnswer | undefined, b: DefaultAppAnswer): boolean {
  return a !== undefined && a.exists === b.exists && a.appName === b.appName;
}

/**
 * Ask the host about `path` again. Returns at once; the answer lands in the
 * store and notifies. Nothing happens outside Tug.app, or while a question
 * about the same path is already in flight.
 */
export function requestDefaultApp(path: string): void {
  if (path.length === 0 || inFlight.has(path)) return;
  if (!hostAvailable(defaultAppToHost)) return;

  installCallback();
  inFlight.add(path);
  const requestId = `tug-default-app-${Date.now()}-${requestSeq++}`;
  const finish = (): void => {
    pending.delete(requestId);
    inFlight.delete(path);
    clearTimeout(timeoutHandle);
  };
  // A host that never answers leaves the last answer standing; the next ask
  // tries again.
  const timeoutHandle = setTimeout(finish, DEFAULT_APP_TIMEOUT_MS);
  pending.set(requestId, (answer) => {
    finish();
    if (sameAnswer(answers.get(path), answer)) return;
    answers.set(path, answer);
    listeners.notify();
  });
  postToHost(defaultAppToHost, { requestId, path });
}

/**
 * What the Open in Default App button says: the app by name once the host
 * has named it, and the generic words until then or when no app claims the
 * file.
 */
export function openInDefaultAppLabel(answer: DefaultAppAnswer | undefined): string {
  const name = answer?.appName;
  return name !== undefined && name !== null && name.length > 0
    ? `Open in ${name}`
    : "Open in Default App";
}
