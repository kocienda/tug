/**
 * _hero.ts — what the site's hero clips share.
 *
 * The Tug home page (kocienda.com/tug) leads each of its three feature
 * sections with one hero clip: a recording shown at the page's full content
 * width, with the app's own text at its real size or close to it. A hero's
 * frame is therefore small in points — about 880 wide, the page's column —
 * and every hero driver records one Session card that fills it.
 *
 * The transcript hero is five chapters, each its own driver and its own
 * recording (`sc-hero-transcript-<chapter>.test.ts`), so one chapter can be
 * re-cut alone; the site's `tools/clip hero` joins them in order. Every
 * chapter stages the same card — the same pane, the same session identity
 * on the masthead — so the join reads as one session shown five ways. A
 * chapter's `loop-start` and `loop-end` marks are its trim: the site reads
 * them from the run's `reading.json`, so no trim is written by hand.
 *
 * A chapter is built the way `video/vd-transcript.test.ts` builds its turn:
 * a card bound synthetically, the prompt sent through the card, then the
 * turn's frames ingested on the code feed on a timeline.
 */

import { mkdirSync, mkdtempSync, realpathSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import type { App } from "../_harness";
import { onTestRunEnd } from "../_harness/test-cleanup";
import { CODE_OUTPUT_FEED } from "../arc-run-transcript-fixture";
import type { Rect } from "../one-view-fixture";
import { cropFor, launchForMode, outDirFor, type Scene } from "./_site-clips";

/**
 * The window and the one pane in it: the hero's frame is the pane from its
 * top to its status row, 880 points wide. A Session card does not reflow
 * much narrower than this, so there is no second, narrow recording for a
 * phone: the page shows the left of this frame there and lets it pan.
 */
export const HERO_CONTENT_SIZE = { width: 920, height: 920 };
export const HERO_PANE = { x: 20, y: 20, width: 880, height: 880 };
/** The burst runs this long past a chapter's last entry. */
export const HERO_SETTLE_MS = 600;
const STATUS_BAR = '[data-slot="session-card-status-bar"]';

const PROJECT_NAME = "harbor";
/** The session every chapter shows: its name, callsign and synopsis, as a ledger would hold them. */
const IDENTITY = { name: "tide-table", name_user_set: true, tag: "amber-quay", synopsis: "Show today's tides on the harbor page" };
const METADATA = { model: "claude-fable-5-2", version: "2.1.285", permissionMode: "auto" };

/** Where a chapter's frames go: `hero-<hero>-<chapter>/<mode>`; the transcript hero unless `hero` is given. */
export function heroOutDir(chapter: string, hero = "transcript"): string {
  return outDirFor(`hero-${hero}-${chapter}`);
}

/**
 * A hero's column of Session cards: one slot, split, so `cardIds` stand one
 * above another, each as wide as {@link HERO_PANE}. A Session card is never
 * shorter than 600 points nor narrower than 675, which is why a hero that
 * shows more than one session stacks them rather than setting them side by
 * side: side by side they would have to be shrunk to fit the page's column.
 */
export function heroColumnDeck(cardIds: readonly string[]): Record<string, unknown> {
  return {
    cards: cardIds.map((id) => ({ id, componentId: "session", title: "Session", closable: true })),
    panes: cardIds.map((id) => ({
      id: `${id}-pane`,
      position: { x: HERO_PANE.x, y: HERO_PANE.y },
      size: { width: HERO_PANE.width, height: 600 },
      cardIds: [id],
      activeCardId: id,
      title: "",
      acceptsFamilies: ["maker"],
      slot: 0,
    })),
    activePaneId: `${cardIds[0]}-pane`,
    imposition: { kind: "one-up", layout: "fit", slots: { 0: { mode: "split", order: cardIds.map((id) => `${id}-pane`) } }, sidebars: {} },
    hasFocus: true,
  };
}

/** A one-up deck holding one Session card in {@link HERO_PANE}. */
export function heroDeck(cardId: string): Record<string, unknown> {
  return {
    cards: [{ id: cardId, componentId: "session", title: "Session", closable: true }],
    panes: [
      {
        id: `${cardId}-pane`,
        position: { x: HERO_PANE.x, y: HERO_PANE.y },
        size: { width: HERO_PANE.width, height: HERO_PANE.height },
        cardIds: [cardId],
        activeCardId: cardId,
        title: "",
        acceptsFamilies: ["maker"],
      },
    ],
    activePaneId: `${cardId}-pane`,
    imposition: { kind: "one-up", layout: "fit", sidebars: {} },
    hasFocus: true,
  };
}

/** A staged hero card: the app, where its project is, its crop, and the ways a chapter feeds it. */
export interface HeroCard extends HeroSession {
  app: App;
  projectDir: string;
  /** The card from its masthead to its status row, in content points: the composer is left out. */
  crop: Rect;
}

/** The identity a session's masthead shows, as a ledger row holds it. */
export interface HeroIdentity {
  name: string;
  name_user_set: boolean;
  tag: string;
  synopsis: string;
}

/** A synthetic session bound to one card, and the ways a chapter feeds it. */
export interface HeroSession {
  /** The session's id, as every frame for it is addressed. */
  sessionId: string;
  /** Ingest one decoded frame on the code feed, as the session's. */
  ingest(decoded: Record<string, unknown>): Promise<unknown>;
  /** Send `prompt` through the card and open the turn on it, with the Observer's `current` line for the masthead. */
  open(prompt: string, current: string): Promise<void>;
  /** Change the Observer's `current` line, the masthead's second line while the turn runs. */
  current(text: string): Promise<unknown>;
  /** The usage frame the status row's context cell reads: the window at `tokens`. */
  usage(msgId: string, tokens: number): Promise<unknown>;
}

/**
 * Bind `cardId` to a synthetic session in `projectDir` and put `identity` on
 * its masthead. The card's host root must be registered. A hero that shows
 * several sessions binds each of its cards this way, which is what lets it
 * name them: a spawned stub session is named by the app, anew each run.
 */
export async function bindHeroSession(app: App, cardId: string, sessionId: string, projectDir: string, identity: HeroIdentity): Promise<HeroSession> {
  await app.bindSession(cardId, { tugSessionId: sessionId, projectDir, workspaceKey: projectDir });
  await app.awaitEngineReady(cardId, { timeoutMs: 30_000 });
  await app.ingestSessionMetadata(cardId, { type: "system_metadata", cwd: projectDir, ...METADATA, ipc_version: 2 });
  await Bun.sleep(800);
  await app.body(cardId).evalJS<boolean>(
    `window.__tug.publishSessionUpdated(${JSON.stringify(JSON.stringify({ session_id: sessionId, fields: identity }))})`,
  );
  await Bun.sleep(400);

  const ingest = (decoded: Record<string, unknown>) =>
    app.driveSession(cardId, { op: "ingestFrame", feedId: CODE_OUTPUT_FEED, decoded: { tug_session_id: sessionId, ipc_version: 2, ...decoded } });
  const publish = (fn: string, payload: Record<string, unknown>) =>
    app.body(cardId).evalJS<boolean>(`window.__tug.${fn}(${JSON.stringify(JSON.stringify(payload))})`);
  const current = (text: string) => publish("publishOverviewPost", { kind: "session_current", session_id: sessionId, at_ms: Date.now(), current: text });

  return {
    sessionId,
    ingest,
    current,
    async open(prompt, line) {
      await app.driveSession(cardId, { op: "send", text: prompt });
      await ingest({ type: "prompt_anchor", promptUuid: `${sessionId}-p1` });
      await ingest({ type: "session_init", session_id: `claude-${sessionId}` });
      await publish("publishDigestFrame", { type: "digest", text: `asked: ${prompt}`, scopes: [sessionId], beat: 1, at: Date.now(), kind: "ask" });
      await current(line);
    },
    usage: (msgId, tokens) =>
      ingest({
        type: "streaming_usage",
        msg_id: msgId,
        usage: { input_tokens: 2_400, output_tokens: 1_800, cache_creation_input_tokens: 6_200, cache_read_input_tokens: tokens - 10_400 },
      }),
  };
}

/**
 * Launch the app in the mode being recorded with one Session card in the
 * hero's pane, bind it to a synthetic session, and put the session's
 * identity on its masthead. `chapter` names the launch and the session.
 */
export async function heroCard(chapter: string, cardId: string): Promise<HeroCard> {
  const sessionId = `sc-hero-${chapter}-session`;
  const scratch = realpathSync(mkdtempSync(join(tmpdir(), `sc-hero-${chapter}-`)));
  onTestRunEnd(() => rmSync(scratch, { recursive: true, force: true }));
  const projectDir = join(scratch, PROJECT_NAME);
  mkdirSync(projectDir);

  const app = await launchForMode(`sc-hero-transcript-${chapter}`, heroDeck(cardId), undefined, { contentSize: HERO_CONTENT_SIZE });
  let session: HeroSession;
  try {
    await app.waitForCondition<boolean>(
      `(typeof window.__tug !== "undefined") && window.__tug.assertHostRootRegistered(${JSON.stringify(cardId)})`,
      { timeoutMs: 30_000 },
    );
    session = await bindHeroSession(app, cardId, sessionId, projectDir, IDENTITY);
  } catch (e) {
    await app.close();
    throw e;
  }

  return {
    ...session,
    app,
    projectDir,
    crop: await cropFor(app, [cardId], { endAt: { card: cardId, selector: STATUS_BAR }, pad: 0 }),
  };
}

/** How a streamed block is addressed: its message, its index in it, its sequence number, and its kind. */
export interface StreamTarget {
  msgId: string;
  blockIndex: number;
  seq: number;
  kind: "text" | "thinking";
}

/**
 * Schedule `text` streamed into one block from `at` ms on `scene`, a chunk
 * every `chunkMs`, and answer the ms at which the whole text has landed.
 * Chunks are words, each with the whitespace that follows it, so a
 * markdown table or a code block arrives a cell and a token at a time, as
 * it does from the model. `tail` lands whole with the last frame, after the
 * streamed text: a figure's fence, which draws only once it is closed.
 */
export function stream(scene: Scene, at: number, card: HeroCard, to: StreamTarget, text: string, chunkMs: number, tail = ""): number {
  const frame = to.kind === "text" ? "assistant_text" : "thinking_text";
  const chunks = text.match(/\S+\s*/g) ?? [];
  const head = { msg_id: to.msgId, block_index: to.blockIndex, seq: to.seq };
  scene.at(at, () => card.ingest({ type: "content_block_start", msg_id: to.msgId, block_index: to.blockIndex, kind: to.kind }));
  chunks.forEach((chunk, i) => {
    scene.at(at + (i + 1) * chunkMs, () => card.ingest({ type: frame, ...head, rev: i, text: chunk, is_partial: true, status: "partial" }));
  });
  const done = at + (chunks.length + 1) * chunkMs;
  scene.at(done, () => card.ingest({ type: frame, ...head, rev: chunks.length, text: text + tail, is_partial: false, status: "complete" }));
  return done;
}
