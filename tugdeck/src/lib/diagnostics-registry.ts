/**
 * The diagnostics registry — the one owner of every diagnostic global a deck
 * page puts on `window`.
 *
 * A diagnostic global is a door: anything that can run code in the page, or
 * ask the host to, reads it. So no module assigns one. A module *registers*
 * its handle here — the global's name, the Diagnostics tool it answers to,
 * and a function that reads it — and the registry installs it when that tool
 * is on and removes it when the tool goes off. A handle is installed as a
 * live getter, so a reading that changes (the last stale period, the make-
 * ahead pauses) needs no re-install.
 *
 * The registry reads the switch from the page's tugbank cache. Until the bank
 * has loaded it reads every tool as off, so a page whose bank arrives late
 * starts with diagnostics off and installs on the change. A module may
 * register before or after the bank loads; a handle registered while its tool
 * is on is installed at once.
 *
 * Beside the handles, a module may register what must happen at a tool's
 * edges: `onDiagnosticOff` runs when the tool goes from on to off — and once
 * at the first loaded reading when it reads off, so a flag left from an
 * earlier load is cleared — and `onDiagnosticOn` runs when it goes on.
 * Off-hooks run in the reverse of their registration, as teardown does.
 *
 * Records that product code depends on keep recording whatever the switch
 * says; only their outside handles are here. `scripts/deck-globals-lint.ts`
 * fails on a `window.__*` or `window.tugdeck.*` assignment anywhere else.
 *
 * @module lib/diagnostics-registry
 */

import { DIAGNOSTIC_TOOLS, DIAGNOSTICS_DOMAIN } from "@tugproto/diagnostics-tools";

import { diagnosticToolOn, type DiagnosticsBank } from "./diagnostics-switch";

/** The "Deck readings" tool: the page's diagnostic handles answer to it. */
export const DECK_READINGS_TOOL = "deck-readings";
/** The "Drive the deck" tool: `tugdeck.lab` answers to it. */
export const DRIVE_DECK_TOOL = "drive-deck";
/** The "Motion recording" tool. */
export const MOTION_RECORDING_TOOL = "motion-recording";
/** The "Still looping animations" tool: the motion demote answers to it. */
export const STILL_LOOPS_TOOL = "still-loops";
/** The "Trace ring records all kinds" tool: `__deckTrace.enable(true)` answers to it. */
export const TRACE_ALL_KINDS_TOOL = "trace-all-kinds";

/** One handle on `window`. */
export interface DiagnosticHandle {
  /** The global: `__name` on `window`, or `tugdeck.<member>` on `window.tugdeck`. */
  readonly global: string;
  /** The switch tool it answers to. */
  readonly tool: string;
  /** Reads the handle, at each access. */
  readonly read: () => unknown;
}

/** A bank the registry can follow: the switch reader's, and a change signal. */
export interface FollowedBank extends DiagnosticsBank {
  ready(): Promise<void>;
  onDomainChanged(callback: (domain: string) => void): () => void;
}

/** Where handles are installed; `window` in a page. */
export type GlobalRoot = Record<string, unknown>;

type Hook = () => void;

export interface DiagnosticsRegistry {
  register(handle: DiagnosticHandle): void;
  onOff(tool: string, hook: Hook): void;
  onOn(tool: string, hook: Hook): void;
  /** Follow `bank`; once per page. */
  attach(bank: FollowedBank): void;
  /** Read the switch again and act on every edge. */
  evaluate(): void;
  /** Whether `tool` reads on now. */
  isOn(tool: string): boolean;
}

/** The switch tools, with their defaults. */
const SWITCH_TOOLS = DIAGNOSTIC_TOOLS.filter((t) => t.kind === "switch");

function runAll(hooks: readonly Hook[], tool: string): void {
  for (const hook of hooks) {
    try {
      hook();
    } catch (err) {
      console.warn(`[diagnostics] ${tool} edge hook threw:`, err);
    }
  }
}

/** A registry installing into `root()`; the page's is {@link diagnosticsRegistry}. */
export function createDiagnosticsRegistry(root: () => GlobalRoot | undefined): DiagnosticsRegistry {
  const handles: DiagnosticHandle[] = [];
  const offHooks = new Map<string, Hook[]>();
  const onHooks = new Map<string, Hook[]>();
  const reading = new Map<string, boolean>();
  let bank: FollowedBank | null = null;
  let loadedOnce = false;

  const targetOf = (handle: DiagnosticHandle): { target: GlobalRoot; key: string } | null => {
    const top = root();
    if (top === undefined) return null;
    const dot = handle.global.indexOf(".");
    if (dot < 0) return { target: top, key: handle.global };
    const parent = top[handle.global.slice(0, dot)];
    if (parent === null || typeof parent !== "object") return null;
    return { target: parent as GlobalRoot, key: handle.global.slice(dot + 1) };
  };

  const install = (handle: DiagnosticHandle): void => {
    const at = targetOf(handle);
    if (at === null) return;
    Object.defineProperty(at.target, at.key, { get: handle.read, configurable: true, enumerable: true });
  };

  const remove = (handle: DiagnosticHandle): void => {
    const at = targetOf(handle);
    if (at === null) return;
    Reflect.deleteProperty(at.target, at.key);
  };

  const isOn = (tool: string): boolean => reading.get(tool) === true;

  const evaluate = (): void => {
    const loaded = bank !== null && bank.hasLoaded();
    const first = loaded && !loadedOnce;
    if (loaded) loadedOnce = true;
    for (const tool of SWITCH_TOOLS) {
      const was = isOn(tool.id);
      const now = diagnosticToolOn(bank, tool.id, tool.defaultOn);
      reading.set(tool.id, now);
      if (now && !was) {
        for (const h of handles) if (h.tool === tool.id) install(h);
        runAll(onHooks.get(tool.id) ?? [], tool.id);
      } else if (!now && (was || first)) {
        for (const h of handles) if (h.tool === tool.id) remove(h);
        runAll([...(offHooks.get(tool.id) ?? [])].reverse(), tool.id);
      }
    }
  };

  return {
    register(handle) {
      handles.push(handle);
      if (isOn(handle.tool)) install(handle);
    },
    onOff(tool, hook) {
      offHooks.set(tool, [...(offHooks.get(tool) ?? []), hook]);
    },
    onOn(tool, hook) {
      onHooks.set(tool, [...(onHooks.get(tool) ?? []), hook]);
      if (isOn(tool)) runAll([hook], tool);
    },
    attach(next) {
      if (bank !== null) return;
      bank = next;
      next.onDomainChanged((domain) => {
        if (domain === DIAGNOSTICS_DOMAIN) evaluate();
      });
      // The first frame fires its change before the bank reads as loaded,
      // so the loaded reading is taken when `ready()` resolves.
      void next.ready().then(evaluate);
      evaluate();
    },
    evaluate,
    isOn,
  };
}

/** This page's registry, installing on `window`. */
export const diagnosticsRegistry: DiagnosticsRegistry = createDiagnosticsRegistry(() =>
  typeof window === "undefined" ? undefined : (window as unknown as GlobalRoot),
);

/** Register a handle with this page's registry. */
export function registerDiagnostic(handle: DiagnosticHandle): void {
  diagnosticsRegistry.register(handle);
}

/** Run `hook` when `tool` goes off in this page. */
export function onDiagnosticOff(tool: string, hook: () => void): void {
  diagnosticsRegistry.onOff(tool, hook);
}

/** Run `hook` when `tool` goes on in this page, and now if it is on. */
export function onDiagnosticOn(tool: string, hook: () => void): void {
  diagnosticsRegistry.onOn(tool, hook);
}

/** Whether `tool` reads on in this page now. */
export function diagnosticOn(tool: string): boolean {
  return diagnosticsRegistry.isOn(tool);
}

/** Follow this page's bank. Called once by each page's entry, after `setTugbankClient`. */
export function attachDiagnostics(bank: FollowedBank): void {
  diagnosticsRegistry.attach(bank);
}
