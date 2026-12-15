/**
 * gallery-engines-verdict.test.ts — what fails a gallery page in an engine,
 * and that engines which did different things all fail together.
 */

import { describe, expect, test } from "bun:test";
import { faults, verdicts, type PageReading } from "../gallery-engines-verdict";

function reading(over: Partial<PageReading> = {}): PageReading {
  return {
    componentId: "gallery-x",
    title: "X",
    category: "Inputs",
    mount: { booted: true, mounted: true, error: null, deckAsked: [] },
    logs: [],
    keys: { kind: "input[text]", typed: true, changed: true, error: null },
    press: { label: "Clear", clicked: true, landed: true, changed: true, error: null },
    ms: 10,
    ...over,
  };
}

describe("faults", () => {
  test("a page that mounts, logs nothing and lands every gesture has none", () => {
    expect(faults(reading())).toEqual([]);
  });

  test("a page with no field and no button is held to mounting alone", () => {
    expect(faults(reading({ keys: null, press: null }))).toEqual([]);
  });

  test("not booting, a mount error and not mounting are each a fault", () => {
    expect(faults(reading({ mount: { booted: false, mounted: false, error: null, deckAsked: [] } }))).toEqual(["did not boot"]);
    const threw = { message: "boom\nat x", stack: "", componentStack: "" };
    expect(faults(reading({ mount: { booted: true, mounted: false, error: threw, deckAsked: [] } }))).toEqual([
      "threw while mounting: boom",
    ]);
    expect(faults(reading({ mount: { booted: true, mounted: false, error: null, deckAsked: [] } }))).toEqual(["did not mount"]);
  });

  test("a console error, an uncaught error, a failed request and a driver error fail; a warning does not", () => {
    const logs = [
      { kind: "error", text: "bad" },
      { kind: "pageerror", text: "TypeError: x" },
      { kind: "http", text: "404 /api/host" },
      { kind: "driver", text: "timeout" },
      { kind: "warning", text: "scroll-linked positioning" },
    ];
    expect(faults(reading({ logs }))).toEqual(["error: bad", "pageerror: TypeError: x", "http: 404 /api/host", "driver: timeout"]);
  });

  test("typing that did not arrive and a press that never reached its button are faults", () => {
    expect(
      faults(
        reading({
          keys: { kind: "contenteditable", typed: true, changed: false, error: null },
          press: { label: "Send", clicked: true, landed: false, changed: false, error: null },
        }),
      ),
    ).toEqual(["typing did not reach the contenteditable", 'the press on "Send" never reached it']);
    expect(faults(reading({ press: { label: "Send", clicked: false, landed: false, changed: false, error: "timeout" } }))).toEqual([
      'pressing "Send" failed: timeout',
    ]);
  });

  test("a press that landed and changed nothing is no fault in one engine", () => {
    expect(faults(reading({ press: { label: "Alpha", clicked: true, landed: true, changed: false, error: null } }))).toEqual([]);
  });
});

describe("verdicts", () => {
  test("engines that did the same clean thing all pass", () => {
    const v = verdicts(new Map([["webkit", reading()], ["chromium", reading()], ["firefox", reading()]]));
    expect(v.map((x) => [x.engine, x.ok])).toEqual([["webkit", true], ["chromium", true], ["firefox", true]]);
  });

  test("an engine that pressed a different button fails every engine, naming the split", () => {
    const other = reading({ press: { label: "Open list", clicked: true, landed: true, changed: true, error: null } });
    const v = verdicts(new Map([["webkit", reading()], ["chromium", other], ["firefox", reading()]]));
    expect(v.every((x) => !x.ok)).toBe(true);
    const reason = v[0]!.reasons.at(-1)!;
    expect(reason).toContain("the engines disagree");
    expect(reason).toContain('webkit+firefox (typed input[text], pressed "Clear", the card changed, clean)');
    expect(reason).toContain('chromium (typed input[text], pressed "Open list", the card changed, clean)');
  });

  test("a press that changed the card in one engine and not another fails them all", () => {
    const still = reading({ press: { label: "Clear", clicked: true, landed: true, changed: false, error: null } });
    const v = verdicts(new Map([["webkit", reading()], ["chromium", still]]));
    expect(v.every((x) => !x.ok)).toBe(true);
    expect(v[1]!.reasons[0]).toContain('chromium (typed input[text], pressed "Clear", the card did not change, clean)');
  });

  test("a fault in one engine is that engine's own reason first, and a disagreement for all", () => {
    const red = reading({ keys: { kind: "input[text]", typed: true, changed: false, error: null } });
    const v = verdicts(new Map([["webkit", reading()], ["firefox", red]]));
    expect(v[1]!.reasons[0]).toBe("typing did not reach the input[text]");
    expect(v[0]!.reasons).toHaveLength(1);
    expect(v[0]!.reasons[0]).toContain("the engines disagree");
  });

  test("every engine red the same way fails each on its own fault, with no disagreement", () => {
    const red = reading({ logs: [{ kind: "http", text: "404 /api/host" }] });
    const v = verdicts(new Map([["webkit", red], ["chromium", red]]));
    expect(v.map((x) => x.reasons)).toEqual([["http: 404 /api/host"], ["http: 404 /api/host"]]);
  });
});
