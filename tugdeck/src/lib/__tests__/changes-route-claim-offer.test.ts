/**
 * ChangesRouteController — Auto-Message's claim offer.
 *
 * A session holding no files has nothing for Auto-Message to describe, and the
 * server refuses the draft as "nothing to describe". When the tree has changes
 * nobody claims, the controller asks instead: it raises a claim offer and sends
 * no draft. Claim all claims every claimable path and owes the draft, which goes
 * out when the claimed files arrive in the session's entry — and is dropped when
 * the claim is refused. Cancel puts the offer down and sends nothing.
 *
 * Drives the real draft and verb stores through a fake `TugConnection`, and the
 * controller's real recompute through a stub aggregate store.
 */
import { describe, it, expect, beforeEach, afterEach } from "bun:test";

import {
  ChangesRouteController,
  type ChangesRouteBinding,
} from "@/lib/changes-route-controller";
import type { ChangesetAllStore } from "@/lib/changeset-all-store";
import type { WorkspacesChangesetSnapshot } from "@/lib/changeset-types";
import {
  attachChangesetDraftStore,
  _resetChangesetDraftStoreForTest,
} from "@/lib/changeset-draft-store";
import {
  attachChangesetVerbStore,
  _resetChangesetVerbStoreForTest,
} from "@/lib/changeset-verb-store";
import golden from "@/__tests__/fixtures/workspaces-changeset-snapshot.golden.json";

const DATA = golden as WorkspacesChangesetSnapshot;

const BINDING: ChangesRouteBinding = {
  tugSessionId: "sess-0197a2b4-c8d1-7e02-9f3a-b5c6d7e8f901",
  workspaceKey: "a1b2c3d4e5f60718",
  projectDir: "/Users/dev/src/tugtool",
};

/** The golden snapshot with this card's session entry gone: it holds no files. */
function unclaimedData(): WorkspacesChangesetSnapshot {
  const data = structuredClone(DATA);
  for (const project of data.projects) {
    project.changesets = project.changesets.filter(
      (changeset) => changeset.owner_id !== BINDING.tugSessionId,
    );
  }
  return data;
}

/** As {@link unclaimedData}, with nothing left to claim either. */
function cleanData(): WorkspacesChangesetSnapshot {
  const data = unclaimedData();
  for (const project of data.projects) {
    project.unattributed = [];
    project.orphaned = [];
  }
  return data;
}

function stubAllStore(initial: WorkspacesChangesetSnapshot): {
  store: ChangesetAllStore;
  publish: (next: WorkspacesChangesetSnapshot) => void;
} {
  let data = initial;
  const listeners = new Set<() => void>();
  const store = {
    getSnapshot: () => data,
    getFeedSnapshot: () => data,
    claimPending: () => {},
    hasPendingClaim: () => false,
    subscribe: (listener: () => void) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
  } as unknown as ChangesetAllStore;
  return {
    store,
    publish: (next) => {
      data = next;
      for (const listener of [...listeners]) listener();
    },
  };
}

interface Sent {
  action: string;
  body: Record<string, unknown>;
}

let sent: Sent[];
let reply: (body: Record<string, unknown>) => void;

beforeEach(() => {
  sent = [];
  const handlers: ((payload: Uint8Array) => void)[] = [];
  const conn = {
    onFrame: (_feed: number, cb: (payload: Uint8Array) => void) => {
      handlers.push(cb);
      return () => {};
    },
    sendControlFrame: (action: string, body: Record<string, unknown>) => {
      sent.push({ action, body });
    },
  } as never;
  attachChangesetDraftStore(conn);
  attachChangesetVerbStore(conn);
  reply = (body) => {
    const payload = new TextEncoder().encode(JSON.stringify(body));
    for (const handler of handlers) handler(payload);
  };
});

afterEach(() => {
  _resetChangesetDraftStoreForTest();
  _resetChangesetVerbStoreForTest();
});

const actions = (): string[] => sent.map((frame) => frame.action);

describe("Auto-Message's claim offer", () => {
  it("asks to claim instead of requesting a draft nothing can answer", () => {
    const controller = new ChangesRouteController(BINDING, stubAllStore(unclaimedData()).store);

    controller.requestDraft(true);

    expect(actions()).toEqual([]);
    expect(controller.claimOffer()).toEqual({
      paths: ["docs/scratch.md", "docs/orphan.md"],
      force: true,
    });
    controller.dispose();
  });

  it("requests the draft as before when the session holds files", () => {
    const controller = new ChangesRouteController(BINDING, stubAllStore(DATA).store);

    controller.requestDraft(true);

    expect(actions()).toEqual(["changeset_draft_request"]);
    expect(controller.claimOffer()).toBeNull();
    controller.dispose();
  });

  it("lets the server speak when there is nothing to claim either", () => {
    const controller = new ChangesRouteController(BINDING, stubAllStore(cleanData()).store);

    controller.requestDraft(true);

    expect(actions()).toEqual(["changeset_draft_request"]);
    expect(controller.claimOffer()).toBeNull();
    controller.dispose();
  });

  it("claims everything on Claim all, then drafts once the files arrive", () => {
    const all = stubAllStore(unclaimedData());
    const controller = new ChangesRouteController(BINDING, all.store);
    controller.requestDraft(true);

    controller.acceptClaimOffer();

    expect(controller.claimOffer()).toBeNull();
    expect(sent).toEqual([
      {
        action: "changeset_claim",
        body: {
          project_dir: BINDING.workspaceKey,
          session_id: BINDING.tugSessionId,
          files: ["docs/scratch.md", "docs/orphan.md"],
        },
      },
    ]);

    // The claim's receipt alone sends nothing: the entry has not moved yet.
    reply({ action: "changeset_claim_ok", project_dir: BINDING.workspaceKey, claimed: 2 });
    expect(actions()).toEqual(["changeset_claim"]);

    // The aggregate recomposes with the files in this session's entry.
    all.publish(DATA);
    expect(actions()).toEqual(["changeset_claim", "changeset_draft_request"]);
    expect(sent[1]?.body.force).toBe(true);

    // Owed once, sent once.
    all.publish(structuredClone(DATA));
    expect(actions()).toEqual(["changeset_claim", "changeset_draft_request"]);
    controller.dispose();
  });

  it("drops the owed draft when the claim is refused", () => {
    const all = stubAllStore(unclaimedData());
    const controller = new ChangesRouteController(BINDING, all.store);
    controller.requestDraft(false);
    controller.acceptClaimOffer();

    reply({
      action: "changeset_claim_err",
      project_dir: BINDING.workspaceKey,
      detail: "refused",
    });
    all.publish(DATA);

    expect(actions()).toEqual(["changeset_claim"]);
    controller.dispose();
  });

  it("puts the offer down on Cancel, claiming and drafting nothing", () => {
    const all = stubAllStore(unclaimedData());
    const controller = new ChangesRouteController(BINDING, all.store);
    controller.requestDraft(true);

    controller.cancelClaimOffer();
    all.publish(DATA);

    expect(controller.claimOffer()).toBeNull();
    expect(actions()).toEqual([]);
    controller.dispose();
  });

  it("withdraws the offer once the session holds files by another door", () => {
    const all = stubAllStore(unclaimedData());
    const controller = new ChangesRouteController(BINDING, all.store);
    controller.requestDraft(true);

    all.publish(DATA);

    expect(controller.claimOffer()).toBeNull();
    expect(actions()).toEqual([]);
    controller.dispose();
  });
});
