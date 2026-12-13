/**
 * command-dispatch.ts — funnel #1: the one front door every command goes
 * through.
 *
 * A command can arrive from a Swift menu item's control frame, a chord, a
 * button, or a slash bridge. Each of those resolves a command id and calls
 * `dispatchCommand`; the mechanism that carries it to its implementation is
 * read from the registry entry's `routing` field rather than chosen at the
 * call site ([P04]). Which page runs it is the entry's owner (`ownerOf`,
 * `bus/command-route.ts`): in the shell, a key-card command while the key
 * card is a body card goes to that card's body, which runs it as its own.
 *
 * ## Validation gates doors, not dispatch
 *
 * `validateCommand` answers whether a command is applicable right now, and
 * its consumers are the surfaces that show a command: the native menu's
 * enablement mirror, buttons, context menus. `dispatchCommand` does not
 * consult it — the responder that would perform the command is the thing
 * that decides what happens, and a command nobody handles is already a
 * silent no-op at the end of the chain walk. This is Cocoa's split:
 * `validateUserInterfaceItem:` dims the door; `sendAction:` just sends.
 */

import type {
  CommandEntry,
} from "@/components/tugways/command-registry";
import {
  COMMANDS_BY_ID,
  commandAction,
  commandWire,
} from "@/components/tugways/command-registry";
import {
  getRegistryHandler,
  getResponderChainManager,
} from "./action-registry";
import type { DispatchResult } from "@/components/tugways/responder-chain";
import { forwardToShell, ownerOf, routeToKeyCard } from "./bus/command-route";
import { cardContentAction, commandForShell } from "./bus/declarations/verbs";
import type { PageBus } from "./bus/page-bus";
import { page } from "./bus/page";
import { bodyCardsStore } from "./lib/body-cards-store";

/** Notified after every dispatch, handled or not. */
export type CommandObserver = (id: string, handled: boolean) => void;

const observers = new Set<CommandObserver>();

/** Observe every command dispatch. Returns an unsubscribe. */
export function observeCommands(observer: CommandObserver): () => void {
  observers.add(observer);
  return () => {
    observers.delete(observer);
  };
}

function notifyCommandObservers(id: string, handled: boolean): void {
  for (const observer of observers) observer(id, handled);
}

/**
 * Send `action` to `cardId`'s content responder, wherever that card's
 * content lives, and say whether anything took it. A body card's content is
 * in its body, which runs it in its own chain (`card.contentAction`).
 *
 * The target is the card-content scope, not the bare card id: `sendToTarget`
 * walks upward from its target, the bare id is `card-host`'s, and a card's
 * handlers live one scope beneath it. A card whose content is not mounted
 * registers no such responder, so the miss is reported rather than thrown.
 */
export function sendToCardContent(cardId: string, action: string): boolean {
  if (cardId !== page.cardId && bodyCardsStore.has(cardId)) {
    cardContentAction.dispatch({ action }, { card: cardId });
    return true;
  }
  const manager = getResponderChainManager();
  const target = `${cardId}-card-content`;
  if (manager === null || !manager.hasResponder(target)) return false;
  manager.sendToTarget(target, { action, phase: "discrete" });
  return true;
}

export interface DispatchCommandOptions {
  /**
   * Dispatch in this document only: consult neither the key-card route nor
   * the hand-off to the shell. The shell uses it for a command a body handed
   * it, which must not be sent back.
   */
  local?: boolean;
  /**
   * The responder a door that knows its own surface dispatches from — a
   * popup or context menu's owner, which need not hold first responder. A
   * chain-routed command (`first-responder`, `key-card`) walks from this
   * responder instead of from the routing's own start, and a miss there is
   * that surface's answer: it is not forwarded to the shell. A `registry`
   * command goes to a responder on the walk from here when one handles it —
   * the surface that builds the handler's payload from what it opened over —
   * and to its registry handler otherwise. `target` and `native` commands
   * ignore it, because their routing names no walk. Still the funnel: the command is looked up, observed and routed by
   * its row like any other.
   */
  from?: string;
  /** The `ActionEvent.sender` the chain dispatch carries — the door that sent it. */
  sender?: unknown;
}

/**
 * The record a `registry` handler receives. An entry with a static payload
 * object ([P05]) overlays it on the caller's frame, so the handler sees the
 * same fields the Swift wire would have sent.
 */
function registryPayload(
  entry: CommandEntry,
  payload: Record<string, unknown> | undefined,
): Record<string, unknown> {
  const base = payload ?? {};
  if (typeof entry.payload === "object" && entry.payload !== null) {
    return { ...base, ...(entry.payload as Record<string, unknown>) };
  }
  return base;
}

/**
 * The `ActionEvent.value` a chain dispatch carries.
 *
 * Three shapes reach here, in priority order:
 *
 * 1. The entry's static payload — a per-value row ([P05]) says what it
 *    carries and no caller may override it.
 * 2. The caller's `value` — what a chain-native caller sends, and the shape
 *    a context-menu item or a button uses.
 * 3. The caller's remaining fields — what a **control frame** sends. The
 *    host's `sendControl(action, params:)` puts its parameters at the top
 *    level of the frame (`{ action: "focus-pane", paneId: "p1" }`), because
 *    that is the wire the registered handlers were written against. A
 *    command that has since moved onto a responder still has to receive
 *    them, so the frame's own fields become the value rather than being
 *    dropped on the floor.
 *
 * `action` is stripped: it is the frame's envelope, not a parameter, and a
 * handler reading it back would be reading its own name.
 */
function resolveValue(
  entry: CommandEntry,
  payload: Record<string, unknown> | undefined,
): unknown {
  if (entry.payload !== undefined) return entry.payload;
  if (payload === undefined) return undefined;
  if (payload.value !== undefined) return payload.value;
  const { action: _envelope, ...params } = payload;
  return Object.keys(params).length > 0 ? params : undefined;
}

/**
 * Dispatch a command by id, running any continuation its handler returns at
 * once. Returns whether anything handled it.
 *
 * A door that plays its own activation first — a menu's blink — calls
 * {@link dispatchCommandForContinuation} instead and runs the continuation
 * when the blink ends.
 */
export function dispatchCommand(
  id: string,
  payload?: Record<string, unknown>,
  options?: DispatchCommandOptions,
): boolean {
  const result = dispatchCommandForContinuation(id, payload, options);
  result.continuation?.();
  return result.handled;
}

/**
 * Dispatch a command by id and hand back its handler's continuation
 * unrun. Returns whether anything handled it.
 *
 * An unknown id warns and returns unhandled — the same posture
 * `dispatchAction` takes for an unregistered wire.
 */
export function dispatchCommandForContinuation(
  id: string,
  payload?: Record<string, unknown>,
  options?: DispatchCommandOptions,
): DispatchResult {
  const from = options?.from;
  const local = options?.local === true;
  const NONE: DispatchResult = { handled: false, continuation: undefined };
  const DONE: DispatchResult = { handled: true, continuation: undefined };
  const entry = COMMANDS_BY_ID.get(id);
  if (entry === undefined) {
    console.warn(`dispatchCommand: unknown command: ${id}`, payload);
    // Observers hear this one too — a typo'd id is exactly the failed
    // dispatch an observer counting failures most wants to see.
    notifyCommandObservers(id, false);
    return NONE;
  }
  const unhandled = (): DispatchResult => {
    if (!local && forwardToShell(entry, payload)) {
      notifyCommandObservers(id, true);
      return DONE;
    }
    notifyCommandObservers(id, false);
    return NONE;
  };

  // The key card's command, in the shell while that card is a body card: its
  // body runs it, against the chain and registry that hold the card. A door
  // that names its own surface keeps the command there.
  if (
    !local &&
    from === undefined &&
    page.isShell &&
    ownerOf(entry) === "key-card" &&
    routeToKeyCard(entry, payload)
  ) {
    notifyCommandObservers(id, true);
    return DONE;
  }

  // A registry command sent from a named surface is that surface's first.
  // A context menu's row carries only its own `value` (a per-model row's
  // selector); the surface's responder is what knows what the menu opened
  // over — the right-clicked command, file or sha — and builds the payload
  // the registry handler needs, then re-dispatches with it, without a
  // `from`. Going straight to the registry dropped that payload: Run in New
  // Session, Open Diff, Open Commit and Open Help from an annotation menu
  // all reached their handler with nothing to act on. Nothing on the
  // surface takes it: the registry answers, as below.
  if (from !== undefined && entry.routing === "registry") {
    const action = commandAction(entry);
    const manager = getResponderChainManager();
    if (action !== null && manager !== null && manager.handlesFrom(from, action)) {
      const result = manager.sendToTargetForContinuation(from, {
        action,
        value: resolveValue(entry, payload),
        ...(options?.sender !== undefined ? { sender: options.sender } : {}),
        phase: "discrete",
      });
      notifyCommandObservers(id, result.handled);
      return result;
    }
  }

  if (entry.routing === "registry") {
    const handler = getRegistryHandler(commandWire(entry));
    if (handler === undefined) {
      if (local || !page.isBody) console.warn(`dispatchCommand: ${id} has no registered handler`);
      return unhandled();
    }
    handler(registryPayload(entry, payload));
    notifyCommandObservers(id, true);
    return DONE;
  }

  if (entry.routing === "native") {
    // AppKit performs these; the entry exists so the keymap UI can show
    // Hide, Minimize and the NSText four rather than leaving them
    // as commands the user cannot find.
    console.warn(`dispatchCommand: ${id} is performed natively and is not JS-routable`);
    notifyCommandObservers(id, false);
    return NONE;
  }

  const manager = getResponderChainManager();
  if (manager === null) {
    console.warn(`dispatchCommand: ${id}: responder chain manager not registered yet`);
    // A page with no chain yet — a body that has just taken its card — has
    // nothing to run the command against, so it goes where any unanswered
    // command goes: a body hands it back to the shell, whose chain answers
    // it. Dropping it here lost a menu command sent in that window.
    return unhandled();
  }

  const action = commandAction(entry);
  if (action === null) {
    console.warn(`dispatchCommand: ${id} declares no chain action`);
    notifyCommandObservers(id, false);
    return NONE;
  }

  const event = {
    action,
    value: resolveValue(entry, payload),
    ...(options?.sender !== undefined ? { sender: options.sender } : {}),
    phase: "discrete",
  } as const;

  // A door that names its surface: the walk starts there, and a miss is that
  // surface's answer rather than something to hand the shell.
  if (from !== undefined && (entry.routing === "first-responder" || entry.routing === "key-card")) {
    if (!manager.hasResponder(from)) {
      notifyCommandObservers(id, false);
      return NONE;
    }
    const result = manager.sendToTargetForContinuation(from, event);
    notifyCommandObservers(id, result.handled);
    return result;
  }

  let handled = false;
  let continuation: (() => void) | undefined;
  switch (entry.routing) {
    case "first-responder": {
      // Continuation-aware. Handlers built for the in-app context menu defer
      // their visible side effect into a returned continuation so it lands
      // after the menu blink; `dispatchCommand` runs it at once, because a
      // native menu round-trip arrives after AppKit already played its own
      // blink, so there is nothing left to defer past.
      const result = manager.sendToFirstResponderForContinuation(event);
      handled = result.handled;
      continuation = result.continuation;
      break;
    }
    case "key-card": {
      // Continuation-aware for the same reason first-responder is: a handler
      // that defers its visible work into a continuation gets that work run.
      // `sendToKeyCard` drops it, which would be a silent no-op for exactly
      // the handlers careful enough to two-phase themselves.
      const result = manager.sendToKeyCardForContinuation(event);
      handled = result.handled;
      continuation = result.continuation;
      break;
    }
    case "target": {
      const targetId = payload?.targetId;
      if (typeof targetId !== "string") {
        console.warn(`dispatchCommand: ${id} needs a targetId on its payload`, payload);
        break;
      }
      // `sendToTarget` throws on an unregistered target ([D03]); a target
      // named by a stale id (a row outliving its pane by a frame) is an
      // unhandled dispatch here, not an exception in the emitter's click
      // handler.
      if (!manager.hasResponder(targetId)) {
        console.warn(`dispatchCommand: ${id}: target ${targetId} is not registered`);
        break;
      }
      handled = manager.sendToTarget(targetId, event);
      break;
    }
  }

  if (!handled) return unhandled();
  notifyCommandObservers(id, true);
  return { handled: true, continuation };
}

/**
 * Validity and state live on the table itself — every surface that shows a
 * command asks the same function there. Re-exported here because this is
 * the module a caller reaches for when it is thinking about commands.
 */
export {
  queryCommandState,
  validateCommand,
  validateCommandId,
} from "@/components/tugways/command-registry";

/**
 * The shell's answer to `command.shell`: a command a body card's own chain
 * did not answer runs here, in this page's chain and registry, as a local
 * dispatch, so it is never sent back. `installBodyShell` installs it.
 * Returns the release ([L27]).
 */
export function answerBodyCommands(bus: PageBus): () => void {
  return commandForShell.on(bus).handle(({ id, payload }, from) => {
    if (from.cardId === null || !bodyCardsStore.has(from.cardId)) return;
    dispatchCommand(id, payload, { local: true });
  });
}
