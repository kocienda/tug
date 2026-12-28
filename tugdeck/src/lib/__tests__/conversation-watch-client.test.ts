/**
 * conversation-watch-client: one follow on the wire per entry however many
 * readers it has, news to exactly those readers, and every gap healed by
 * asking again.
 */

import { describe, expect, it } from "bun:test";

import { ConversationWatch } from "@/lib/conversation-watch-client";
import { FeedId } from "@/protocol";

/** A wire that records what is sent and is spoken for by hand. */
function wired() {
  const sent: unknown[] = [];
  let frame: (payload: Uint8Array) => void = () => {};
  let open = (): void => {};
  const watch = new ConversationWatch({
    connection: () => ({
      send: (feed: number, payload: Uint8Array) => {
        expect(feed).toBe(FeedId.CONVERSATION_WATCH_QUERY);
        sent.push(JSON.parse(new TextDecoder().decode(payload)));
      },
      onFrame: (feed: number, heard: (payload: Uint8Array) => void) => {
        expect(feed).toBe(FeedId.CONVERSATION_WATCH);
        frame = heard;
        return () => {};
      },
    }),
    onOpen: (heard) => {
      open = heard;
      return () => {};
    },
  });
  const hear = (body: string): void => frame(new TextEncoder().encode(body));
  return { watch, sent, hear, open: () => open() };
}

const one = { cycle: "ab", entry: 1 };
const two = { cycle: "ab", entry: 2 };

describe("ConversationWatch", () => {
  it("tells an entry's readers, and nobody else's", () => {
    const { watch, hear } = wired();
    const told: string[] = [];
    watch.follow(one, () => told.push("one"));
    watch.follow(one, () => told.push("one too"));
    watch.follow(two, () => told.push("two"));
    hear(JSON.stringify({ type: "changed", ...one }));
    expect(told).toEqual(["one", "one too"]);
    hear(JSON.stringify({ type: "resync" }));
    expect(told.slice(2)).toEqual(["one", "one too", "two"]);
    for (const bytes of ["{", "null", "{}", '{"type":"changed","cycle":1,"entry":1}']) hear(bytes);
    expect(told.length).toBe(5);
  });

  it("lets go with the last reader", () => {
    const { watch, sent } = wired();
    const offs = [watch.follow(one, () => {}), watch.follow(one, () => {})];
    sent.length = 0;
    offs[0]();
    offs[0]();
    expect(sent).toEqual([]);
    offs[1]();
    expect(sent).toEqual([{ type: "unwatch", ...one }]);
  });

  it("asks again for what is still followed when a connection opens", () => {
    const { watch, sent, open } = wired();
    watch.follow(one, () => {});
    watch.follow(two, () => {})();
    sent.length = 0;
    open();
    expect(sent).toEqual([{ type: "reset" }, { type: "watch", ...one }]);
  });
});
