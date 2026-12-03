/**
 * follows-fixture — the cycle every drawing of how sketches relate is checked
 * against.
 *
 * Three sketches in one line: A is a want of its own, B follows A, and C
 * follows B with a proposal waiting that it is a want of its own. Entries 1
 * to 3 came from A and wait on each other, 4 came from B and 5 from C. Laid
 * out whole the map is four columns: A; B and 1; C, 4 and 2; 5 and 3. Cut at
 * four entries to a row, entry 5 starts a second row, and C is sealed there
 * while the sketch it follows stands on the first.
 */

import golden from "@/__tests__/fixtures/workspaces-changeset-snapshot.golden.json";
import type { CycleEntryWire, CycleWire, WorkspacesChangesetSnapshot } from "@/lib/changeset-types";

const GOLDEN = (golden as WorkspacesChangesetSnapshot).projects[0]!.cycles![0]!;

const entry = (
  n: number,
  state: CycleEntryWire["state"],
  from: string,
  waits: number[] = [],
): CycleEntryWire => ({
  n,
  brief: `briefs/${n}.md`,
  waits,
  from: [from],
  added: "2026-11-27T10:00:00Z",
  state,
});

export const FOLLOWS_CYCLE: CycleWire = {
  ...GOLDEN,
  id: "0f0110a5",
  name: "Built-in cast styles",
  landed: 1,
  entries: [
    entry(1, "joined", "A"),
    entry(2, "ready", "A", [1]),
    entry(3, "waiting", "A", [1, 2]),
    entry(4, "ready", "B"),
    entry(5, "ready", "C"),
  ],
  sketches: [
    { letter: "A", id: "0a0a0a0a", added: "2026-11-27T10:00:00Z", want: "Give a cast a built-in look." },
    { letter: "B", id: "0b0b0b0b", added: "2026-11-28T10:00:00Z", want: "Let a look be edited.", follows: "A" },
    {
      letter: "C",
      id: "0c0c0c0c",
      added: "2026-11-29T10:00:00Z",
      want: "Save a moment as a picture.",
      follows: "B",
      proposal: { reason: "Saving a picture is not a look.", by: "keeper", at: "2026-11-29T11:00:00Z" },
    },
  ],
};
