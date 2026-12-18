import { describe, expect, test } from "bun:test";

import {
  createDiagnosticsRegistry,
  DECK_READINGS_TOOL,
  DRIVE_DECK_TOOL,
  MOTION_RECORDING_TOOL,
  type FollowedBank,
  type GlobalRoot,
} from "../lib/diagnostics-registry";
import { DIAGNOSTICS_DOMAIN, DIAGNOSTICS_ENABLED_KEY } from "../lib/diagnostics-switch";
import type { TaggedValue } from "../lib/tugbank-client";
import { createOutsideDeckTrace, type DeckTrace } from "../deck-trace";

const on: TaggedValue = { kind: "bool", value: true };
const off: TaggedValue = { kind: "bool", value: false };

/** A bank the test loads and changes by hand. */
class FakeBank implements FollowedBank {
  entries: Record<string, TaggedValue> = {};
  private loaded = false;
  private listeners: ((domain: string) => void)[] = [];
  private resolveReady: () => void = () => {};
  private readonly readyPromise = new Promise<void>((resolve) => {
    this.resolveReady = resolve;
  });

  get(domain: string, key: string): TaggedValue | undefined {
    return domain === DIAGNOSTICS_DOMAIN ? this.entries[key] : undefined;
  }
  hasLoaded(): boolean {
    return this.loaded;
  }
  ready(): Promise<void> {
    return this.readyPromise;
  }
  onDomainChanged(callback: (domain: string) => void): () => void {
    this.listeners.push(callback);
    return () => {};
  }
  /** The first frame: listeners fire before the bank reads as loaded, as the real client's do. */
  async load(entries: Record<string, TaggedValue>): Promise<void> {
    this.entries = entries;
    for (const l of this.listeners) l(DIAGNOSTICS_DOMAIN);
    this.loaded = true;
    this.resolveReady();
    await this.readyPromise;
  }
  set(key: string, value: TaggedValue | undefined, domain = DIAGNOSTICS_DOMAIN): void {
    if (value === undefined) delete this.entries[key];
    else this.entries[key] = value;
    for (const l of this.listeners) l(domain);
  }
}

function setup() {
  const root: GlobalRoot = {};
  const registry = createDiagnosticsRegistry(() => root);
  const bank = new FakeBank();
  return { root, registry, bank };
}

describe("diagnostics registry", () => {
  test("nothing is installed before the bank has loaded, whatever its cache says", () => {
    const { root, registry, bank } = setup();
    bank.entries = { [DIAGNOSTICS_ENABLED_KEY]: on };
    registry.register({ global: "__probe", tool: DECK_READINGS_TOOL, read: () => 1 });
    registry.attach(bank);
    expect("__probe" in root).toBe(false);
    expect(registry.isOn(DECK_READINGS_TOOL)).toBe(false);
  });

  test("a loaded bank with the master on installs a default-on tool's handles as live getters", async () => {
    const { root, registry, bank } = setup();
    let value = 1;
    registry.register({ global: "__probe", tool: DECK_READINGS_TOOL, read: () => value });
    registry.attach(bank);
    await bank.load({ [DIAGNOSTICS_ENABLED_KEY]: on });
    expect(root.__probe).toBe(1);
    value = 2;
    expect(root.__probe).toBe(2);
  });

  test("a loaded bank with the master off installs nothing", async () => {
    const { root, registry, bank } = setup();
    registry.register({ global: "__probe", tool: DECK_READINGS_TOOL, read: () => 1 });
    registry.attach(bank);
    await bank.load({});
    expect("__probe" in root).toBe(false);
  });

  test("a handle registered while its tool is on is installed at once", async () => {
    const { root, registry, bank } = setup();
    registry.attach(bank);
    await bank.load({ [DIAGNOSTICS_ENABLED_KEY]: on });
    registry.register({ global: "__late", tool: DECK_READINGS_TOOL, read: () => "late" });
    expect(root.__late).toBe("late");
  });

  test("the master's off edge removes every handle and runs off-hooks in reverse order", async () => {
    const { root, registry, bank } = setup();
    const ran: string[] = [];
    registry.register({ global: "__a", tool: DECK_READINGS_TOOL, read: () => "a" });
    registry.register({ global: "__b", tool: DECK_READINGS_TOOL, read: () => "b" });
    registry.attach(bank);
    await bank.load({ [DIAGNOSTICS_ENABLED_KEY]: on });
    registry.onOff(DECK_READINGS_TOOL, () => ran.push("first"));
    registry.onOff(DECK_READINGS_TOOL, () => ran.push("second"));
    expect(root.__a).toBe("a");

    bank.set(DIAGNOSTICS_ENABLED_KEY, off);
    expect("__a" in root).toBe(false);
    expect("__b" in root).toBe(false);
    expect(ran).toEqual(["second", "first"]);

    bank.set(DIAGNOSTICS_ENABLED_KEY, on);
    expect(root.__b).toBe("b");
  });

  test("a tool's own key turns it off under the master", async () => {
    const { root, registry, bank } = setup();
    registry.register({ global: "__a", tool: DECK_READINGS_TOOL, read: () => "a" });
    registry.attach(bank);
    await bank.load({ [DIAGNOSTICS_ENABLED_KEY]: on });
    bank.set(DECK_READINGS_TOOL, off);
    expect("__a" in root).toBe(false);
  });

  test("the first loaded reading runs the off-hooks of a tool that reads off, once", async () => {
    const { registry, bank } = setup();
    let cleared = 0;
    registry.onOff(MOTION_RECORDING_TOOL, () => cleared++);
    registry.attach(bank);
    await bank.load({ [DIAGNOSTICS_ENABLED_KEY]: on });
    expect(cleared).toBe(1);
    bank.set("unrelated", on);
    expect(cleared).toBe(1);
  });

  test("a default-off tool needs its own key, and its on-hook runs at the on edge", async () => {
    const { registry, bank } = setup();
    let adopted = 0;
    registry.onOn(MOTION_RECORDING_TOOL, () => adopted++);
    registry.attach(bank);
    await bank.load({ [DIAGNOSTICS_ENABLED_KEY]: on });
    expect(registry.isOn(MOTION_RECORDING_TOOL)).toBe(false);
    expect(adopted).toBe(0);
    bank.set(MOTION_RECORDING_TOOL, on);
    expect(registry.isOn(MOTION_RECORDING_TOOL)).toBe(true);
    expect(adopted).toBe(1);
    registry.onOn(MOTION_RECORDING_TOOL, () => adopted++);
    expect(adopted).toBe(2);
  });

  test("a change in another domain is not read", async () => {
    const { root, registry, bank } = setup();
    registry.register({ global: "__a", tool: DECK_READINGS_TOOL, read: () => "a" });
    registry.attach(bank);
    await bank.load({});
    bank.entries[DIAGNOSTICS_ENABLED_KEY] = on;
    bank.set("theme", on, "dev.tugapp.app");
    expect("__a" in root).toBe(false);
  });

  test("a dotted global installs on its parent, and waits for no missing parent", async () => {
    const { root, registry, bank } = setup();
    registry.attach(bank);
    await bank.load({ [DIAGNOSTICS_ENABLED_KEY]: on });
    registry.register({ global: "tugdeck.lab", tool: DRIVE_DECK_TOOL, read: () => "lab" });
    expect("tugdeck" in root).toBe(false);

    root.tugdeck = { saveState: () => {} };
    registry.register({ global: "tugdeck.lab", tool: DRIVE_DECK_TOOL, read: () => "lab" });
    expect((root.tugdeck as GlobalRoot).lab).toBe("lab");
    bank.set(DRIVE_DECK_TOOL, off);
    expect("lab" in (root.tugdeck as GlobalRoot)).toBe(false);
    expect("saveState" in (root.tugdeck as GlobalRoot)).toBe(true);
  });

  test("a throwing hook does not stop the others", async () => {
    const { registry, bank } = setup();
    const ran: string[] = [];
    registry.attach(bank);
    await bank.load({ [DIAGNOSTICS_ENABLED_KEY]: on });
    registry.onOff(DECK_READINGS_TOOL, () => ran.push("kept"));
    registry.onOff(DECK_READINGS_TOOL, () => {
      throw new Error("boom");
    });
    const warn = console.warn;
    console.warn = () => {};
    try {
      bank.set(DIAGNOSTICS_ENABLED_KEY, off);
    } finally {
      console.warn = warn;
    }
    expect(ran).toEqual(["kept"]);
  });
});

describe("the outside trace handle", () => {
  /** A ring that only remembers whether it records everything. */
  function fakeTrace(): { enabled: boolean; trace: DeckTrace } {
    const state = { enabled: false, trace: {} as DeckTrace };
    state.trace = {
      enable(flag: boolean) {
        state.enabled = flag;
      },
      isEnabled() {
        return state.enabled;
      },
    } as unknown as DeckTrace;
    return state;
  }

  test("full recording is refused while Trace ring records all kinds is off", () => {
    const ring = fakeTrace();
    const outside = createOutsideDeckTrace(ring.trace, () => false, () => false);
    expect(() => outside.handle.enable(true)).toThrow(/Trace ring records all kinds/);
    expect(ring.enabled).toBe(false);
    outside.handle.enable(false);
    expect(ring.enabled).toBe(false);
    expect(outside.handle.isEnabled()).toBe(false);
  });

  test("the tool's off edge turns off what the handle turned on, unless the page holds it", () => {
    const ring = fakeTrace();
    let held = false;
    const outside = createOutsideDeckTrace(ring.trace, () => true, () => held);
    outside.handle.enable(true);
    expect(ring.enabled).toBe(true);
    held = true;
    outside.release();
    expect(ring.enabled).toBe(true);

    held = false;
    outside.handle.enable(true);
    outside.release();
    expect(ring.enabled).toBe(false);

    // Nothing turned on through the handle: a release leaves the ring alone.
    ring.trace.enable(true);
    outside.release();
    expect(ring.enabled).toBe(true);
  });

  test("a member written through the handle is written on the ring", () => {
    const ring = fakeTrace();
    const outside = createOutsideDeckTrace(ring.trace, () => true, () => false);
    const tap = (): void => {};
    (outside.handle as unknown as { record: () => void }).record = tap;
    expect((ring.trace as unknown as { record: () => void }).record).toBe(tap);
    expect((outside.handle as unknown as { record: () => void }).record).toBe(tap);
  });
});
