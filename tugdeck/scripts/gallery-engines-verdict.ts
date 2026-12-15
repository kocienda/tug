/**
 * What the cross-engine check holds a gallery page to, over the readings
 * `gallery-engines.ts` takes. Pure: no browser, no page, only data.
 *
 * A page passes in an engine when it mounts, throws nothing, logs no console
 * error, has no request fail, and every scripted gesture lands: the typing
 * arrives in the field and the press reaches the button. And it passes only
 * when every engine run did the same thing: the same field typed into, the
 * same button pressed, the press changing the card in all or in none, the
 * same faults. Whether a press changes the card is not required of one
 * engine, since a selected option or a demo button with no action rightly
 * changes nothing; it is required to be the same in all of them. There is no
 * recorded baseline; the claim is that the engines agree, so each is compared
 * with the others.
 *
 * A console warning is kept in the readings but fails nothing: an engine
 * warns about its own performance advice (Firefox's note on scroll-linked
 * positioning), and the claim is a clean console of errors.
 *
 * @module scripts/gallery-engines-verdict
 */

export interface PageMount {
  booted: boolean;
  mounted: boolean;
  error: { message: string; stack: string; componentStack: string } | null;
  deckAsked: string[];
}

export interface PressReading {
  label: string;
  clicked: boolean;
  /** The press reached the button: its pointer-down's target was inside it. */
  landed: boolean;
  /** The card's markup changed after the press. */
  changed: boolean;
  error: string | null;
}

export interface KeysReading {
  kind: string;
  typed: boolean;
  changed: boolean;
  error: string | null;
}

export interface LogEntry {
  /** `error` / `warning` (console), `pageerror` (uncaught), `http` (a failed request), `driver` (the driver itself). */
  kind: string;
  text: string;
}

export interface PageReading {
  componentId: string;
  title: string;
  category: string;
  mount: PageMount;
  logs: LogEntry[];
  press: PressReading | null;
  keys: KeysReading | null;
  ms: number;
}

/** The log kinds that fail a page. A console warning is not among them. */
const FAILING_LOGS = new Set(["error", "pageerror", "http", "driver"]);

/** Every way one engine's reading of a page falls short, in words; empty when it passes. */
export function faults(r: PageReading): string[] {
  const out: string[] = [];
  if (!r.mount.booted) out.push("did not boot");
  else if (r.mount.error !== null) out.push(`threw while mounting: ${firstLine(r.mount.error.message)}`);
  else if (!r.mount.mounted) out.push("did not mount");
  for (const log of r.logs) {
    if (FAILING_LOGS.has(log.kind)) out.push(`${log.kind}: ${firstLine(log.text)}`);
  }
  if (r.keys !== null) {
    if (!r.keys.typed) out.push(`typing into the ${r.keys.kind} failed: ${r.keys.error ?? "unknown"}`);
    else if (!r.keys.changed) out.push(`typing did not reach the ${r.keys.kind}`);
  }
  if (r.press !== null) {
    if (!r.press.clicked) out.push(`pressing "${r.press.label}" failed: ${r.press.error ?? "unknown"}`);
    else if (!r.press.landed) out.push(`the press on "${r.press.label}" never reached it`);
  }
  return out;
}

/**
 * What an engine did on a page, as a comparable summary: which field it
 * typed into and which button it pressed, and its faults. Two engines that
 * did the same thing give the same string.
 */
export function behaviour(r: PageReading): string {
  return JSON.stringify({
    keys: r.keys === null ? null : r.keys.kind,
    press: r.press === null ? null : r.press.label,
    changed: r.press === null ? null : r.press.changed,
    faults: faults(r),
  });
}

export interface EngineVerdict {
  engine: string;
  ok: boolean;
  /** Every reason the unit fails, its own faults first, then any disagreement. */
  reasons: string[];
}

/**
 * One verdict per engine for a page read in each of `readings`' engines. An
 * engine fails on its own faults, and every engine fails when they disagree,
 * since a page whose engines differ does not do one thing.
 */
export function verdicts(readings: Map<string, PageReading>): EngineVerdict[] {
  const byBehaviour = new Map<string, string[]>();
  for (const [engine, r] of readings) {
    const key = behaviour(r);
    byBehaviour.set(key, [...(byBehaviour.get(key) ?? []), engine]);
  }
  const disagreement =
    byBehaviour.size > 1
      ? `the engines disagree: ${[...byBehaviour.entries()].map(([key, engines]) => `${engines.join("+")} ${describe(key)}`).join("; ")}`
      : null;
  return [...readings].map(([engine, r]) => {
    const reasons = faults(r);
    if (disagreement !== null) reasons.push(disagreement);
    return { engine, ok: reasons.length === 0, reasons };
  });
}

function describe(key: string): string {
  const b = JSON.parse(key) as { keys: string | null; press: string | null; changed: boolean | null; faults: string[] };
  const parts = [
    `typed ${b.keys ?? "nowhere"}`,
    `pressed ${b.press === null ? "nothing" : `"${b.press}"`}`,
    ...(b.changed === null ? [] : [b.changed ? "the card changed" : "the card did not change"]),
    b.faults.length === 0 ? "clean" : `${b.faults.length} fault(s)`,
  ];
  return `(${parts.join(", ")})`;
}

function firstLine(text: string): string {
  return text.split("\n")[0]!.slice(0, 200);
}
