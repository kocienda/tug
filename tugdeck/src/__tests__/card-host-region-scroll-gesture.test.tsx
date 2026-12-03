/**
 * `CardHost`'s raw-pixel region-scroll restore stands down for the reader,
 * under jsdom.
 *
 * A region saved as a bare pixel is re-applied on every mutation of the card
 * until the saved position is seen to hold. A region that landed on its last
 * retry is still armed, and on a quiet card the next mutation is the reader's
 * own scroll: the retry wrote the saved pixel back over it, so a reader
 * scrolling the Overview after a reload was returned to where the column had
 * been saved. A wheel or a press inside the region, or a key anywhere in the
 * card, ends the restore.
 *
 * Read over a real `DeckManager` mounted into a jsdom container. Each test
 * has a region of its own, because a restore that has stood down stays down,
 * and the key test runs last, because a key ends every region's.
 *
 * @covers tugdeck/src/components/chrome/card-host.tsx
 */

import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import React from "react";

import type { DeckManager } from "../deck-manager";
import { errorBannerText, installJsdom, mountDeck, onePaneDeck, settle, unmountDeck } from "./jsdom-deck";

// Installed before any deck module loads; the deck is imported in `beforeAll`.
const substrate = installJsdom();
const { container } = substrate;

const COMPONENT = "region-probe";
const CARD = "card-1";
const REGIONS = ["armed", "wheel", "press", "outside", "key"] as const;
type Region = (typeof REGIONS)[number];
const SAVED_Y = 300;
const READER_Y = 100;

let manager: DeckManager;

beforeAll(async () => {
  const { registerCard } = await import("../card-registry");

  function RegionProbe(): React.ReactElement {
    return (
      <div>
        {REGIONS.map((name) => (
          <div key={name} data-tug-scroll-key={`region-${name}`} data-probe={`region-${name}`}>
            <p data-probe={`line-${name}`}>a line of the region</p>
          </div>
        ))}
        <button type="button" data-probe="outside">
          outside
        </button>
      </div>
    );
  }

  registerCard({
    componentId: COMPONENT,
    contentFactory: () => <RegionProbe />,
    defaultMeta: { title: "Region probe", closable: true },
  });

  manager = await mountDeck(substrate, onePaneDeck(COMPONENT, [CARD]), {
    cardStates: new Map([
      [
        CARD,
        {
          regionScroll: Object.fromEntries(
            REGIONS.map((name) => [`region-${name}`, { x: 0, y: SAVED_Y }]),
          ),
        },
      ],
    ]),
  });
  await settle();
});

afterAll(async () => {
  await unmountDeck(substrate, manager);
});

/** One region saved at `SAVED_Y`, a line inside it, and a control outside every region. */
function parts(name: Region): { region: HTMLElement; line: HTMLElement; outside: HTMLElement } {
  expect(errorBannerText(container)).toBeNull();
  const region = container.querySelector<HTMLElement>(`[data-probe="region-${name}"]`);
  const line = container.querySelector<HTMLElement>(`[data-probe="line-${name}"]`);
  const outside = container.querySelector<HTMLElement>('[data-probe="outside"]');
  if (region === null || line === null || outside === null) throw new Error("probe did not mount");
  return { region, line, outside };
}

/**
 * Something in the card writes a style, as the Overview's pinned header does
 * per frame, and the restore takes its pass. Every region but `under` is
 * moved off the saved pixel first: a pass that sees a region resting on it
 * ends that region's restore, and each test needs its own still armed.
 */
let stirs = 0;
async function stir(under: Region | null): Promise<void> {
  for (const name of REGIONS) {
    if (name !== under) parts(name).region.scrollTop = 0;
  }
  stirs += 1;
  parts("armed").line.style.opacity = stirs % 2 === 0 ? "0.5" : "0.6";
  await settle();
}

describe("card-host region-scroll restore and the reader's gesture", () => {
  test("a saved pixel is re-applied while nothing has claimed the region", async () => {
    const { region } = parts("armed");
    // Moved with no gesture at all, and written back.
    await stir(null);
    expect(region.scrollTop).toBe(SAVED_Y);
  });

  test("a wheel inside the region ends its restore", async () => {
    const { region, line } = parts("wheel");
    await stir(null);
    expect(region.scrollTop).toBe(SAVED_Y);
    line.dispatchEvent(new Event("wheel", { bubbles: true }));
    region.scrollTop = READER_Y;
    await stir("wheel");
    expect(region.scrollTop).toBe(READER_Y);
  });

  test("a press inside the region ends its restore", async () => {
    const { region } = parts("press");
    await stir(null);
    expect(region.scrollTop).toBe(SAVED_Y);
    region.dispatchEvent(new Event("pointerdown", { bubbles: true }));
    region.scrollTop = READER_Y;
    await stir("press");
    expect(region.scrollTop).toBe(READER_Y);
  });

  test("a wheel outside the region leaves its restore armed", async () => {
    const { region, outside } = parts("outside");
    outside.dispatchEvent(new Event("wheel", { bubbles: true }));
    await stir(null);
    expect(region.scrollTop).toBe(SAVED_Y);
  });

  test("a key anywhere in the card ends its restore", async () => {
    const { region, outside } = parts("key");
    await stir(null);
    expect(region.scrollTop).toBe(SAVED_Y);
    outside.dispatchEvent(new Event("keydown", { bubbles: true }));
    region.scrollTop = READER_Y;
    await stir("key");
    expect(region.scrollTop).toBe(READER_Y);
  });
});
