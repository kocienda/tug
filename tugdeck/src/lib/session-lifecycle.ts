/**
 * session-lifecycle — thin wire helpers that pair CONTROL frame sends
 * with `cardSessionBindingStore` mutations.
 *
 * These functions exist so a future session-bootstrap flow (T3.4.c) can
 * call a single helper instead of remembering to clear/set the binding
 * store alongside every frame it sends. For W2 the helpers are
 * standalone — nothing in tugdeck's current production code spawns
 * or closes sessions via the wire yet.
 *
 * **spawn** is asymmetric: sending the frame is easy, but populating
 * the binding store has to wait for the server's `spawn_session_ok`
 * CONTROL ack because only the server knows the canonical
 * `workspace_key` (macOS firmlink handling). The ack handler lives in
 * `action-dispatch.ts::initActionDispatch` — this module only needs
 * a send helper, not a setBinding helper.
 *
 * **close** is symmetric: the binding can be cleared optimistically
 * at send time because the client owns the binding state and the
 * server's close path is best-effort (logs + continues on failure).
 *
 * @module lib/session-lifecycle
 */

import type { TugConnection } from "../connection";
import {
  encodeCloseSession,
  encodeRequestInflight,
  encodeRequestReplay,
  encodeSpawnSession,
  type SpawnSessionMode,
} from "../protocol";
import type { ReplayWindow } from "@tugproto/inbound";
import { cardSessionBindingStore } from "./card-session-binding-store";
import {
  notePendingReload,
  type ReplayRequestReason,
  type SpawnReason,
} from "./reload-reasons";
import { logSessionLifecycle } from "./session-lifecycle-log";
import { mintTag } from "./session-tag";
import { sessionLineStore } from "./session-line-store";
import { sessionTagStore } from "./session-tag-store";
import { CLAUDE_ENGINE } from "./session-metadata-store";
import {
  engineDefaultKey,
  engineDomain,
  readCardEngine,
  readDefaultEngine,
  writeCardEngine,
} from "./engine-settings";
import { getTugbankClient } from "./tugbank-singleton";
import { getSessionLedgerStore } from "./session-ledger-store";
import type { SessionRow } from "../protocol";
import {
  PERMISSION_MODE_DEFAULT_DOMAIN,
  PERMISSION_MODE_DEFAULT_KEY,
  PERMISSION_MODE_DOMAIN,
  parsePersistedPermissionMode,
  resolveSeedPermissionMode,
} from "./permission-mode";
import {
  EFFORT_DEFAULT_DOMAIN,
  EFFORT_DEFAULT_KEY,
  EFFORT_DOMAIN,
  parsePersistedEffort,
  resolveSeedEffort,
} from "./effort";

/**
 * Resolve the permission mode a freshly-spawned session should start in,
 * read synchronously from the tugbank cache at spawn time: the card's own
 * per-card persisted mode if any, else the deck-wide default, else the
 * built-in `DEFAULT_PERMISSION_MODE`. `undefined` only when the tugbank client
 * isn't ready yet — the caller then sends no `permission_mode` and the
 * post-spawn seed in `usePermissionMode` applies it once the session is alive.
 *
 * Forwarded in the `spawn_session` frame so tugcast passes `--permission-mode`
 * to tugcode and the spawned claude starts in the right mode from its first
 * instant. This is the creation-time counterpart to the post-spawn
 * `permission_mode` frame `usePermissionMode` still sends once the session is
 * alive — the seed frame is then an idempotent confirmation rather than the
 * sole (and race-prone) carrier of the default.
 */
function resolveSpawnPermissionMode(cardId: string, engine: string): string | undefined {
  const client = getTugbankClient();
  if (client === null) return undefined;
  const persisted = parsePersistedPermissionMode(
    client.get(engineDomain(PERMISSION_MODE_DOMAIN, engine), cardId),
  );
  const globalDefault = parsePersistedPermissionMode(
    client.get(
      PERMISSION_MODE_DEFAULT_DOMAIN,
      engine === CLAUDE_ENGINE ? PERMISSION_MODE_DEFAULT_KEY : engineDefaultKey(engine),
    ),
  );
  return resolveSeedPermissionMode(persisted, globalDefault);
}

/**
 * The engine a new session on `cardId` is to run on: the Settings card's
 * Default Engine, Claude Code when it is unset. A card moves to another engine
 * by switching its session, never by a new spawn reading something else.
 */
export function resolveSpawnEngine(_cardId: string): string {
  return readDefaultEngine();
}

/**
 * The engine an existing session resumes on, as far as the deck can tell: the
 * one its ledger row names, else the one its card was last spawned on, else
 * `null`. A session reopened in a new card has only its row to say so. tugcast
 * decides the engine from its own ledger; this picks which engine's effort and
 * mode ride the spawn.
 */
function resolveResumeEngine(
  cardId: string,
  tugSessionId: string,
  projectDir: string,
): string | null {
  const row = getSessionLedgerStore()
    ?.peek(projectDir)
    ?.rows.find(({ session_id }) => session_id === tugSessionId);
  if (row !== undefined) return row.engine ?? CLAUDE_ENGINE;
  return readCardEngine(cardId);
}

/**
 * Resolve the reasoning effort a freshly-spawned session should start at,
 * read synchronously from the tugbank cache at spawn time exactly as the
 * card's mount-restore reads its seed: the card's own remembered level, else
 * the deck-wide default. `undefined` when neither is set or the tugbank client
 * isn't ready — the spawn then carries no level and the restore aligns the
 * session after it is up, as it did before effort rode the spawn.
 */
function resolveSpawnEffort(cardId: string, engine: string): string | undefined {
  const client = getTugbankClient();
  if (client === null) return undefined;
  const persisted = parsePersistedEffort(client.get(engineDomain(EFFORT_DOMAIN, engine), cardId));
  const globalDefault = parsePersistedEffort(
    client.get(
      EFFORT_DEFAULT_DOMAIN,
      engine === CLAUDE_ENGINE ? EFFORT_DEFAULT_KEY : engineDefaultKey(engine),
    ),
  );
  return resolveSeedEffort(persisted, globalDefault) ?? undefined;
}

/**
 * Resolve the **line** a spawn seats its card on ([P03]), and record the pair
 * so every identity cache can key by it.
 *
 * - **A session the deck already knows a line for** — a resume, a re-fire, a
 *   retry — re-seats that line. Nothing is born: the conversation the card is
 *   going back to already has an identity, and minting a second one here is
 *   the move this model exists to remove.
 * - **A session with no line** — a fresh spawn from the drop — mints a uuid.
 *   The deck mints it rather than waiting for the server because the callsign
 *   is minted here too, in the same breath, and both have to name the same
 *   thing for the optimistic chip to be the one the ledger later confirms. The
 *   ledger births a line under this exact id at `record_spawn`.
 *
 * `known` is the line a caller holding the row or the binding can name
 * outright; it wins over the store.
 *
 * Returns the line to thread into {@link provisionSpawnTag} and
 * {@link sendSpawnSession}.
 */
export function provisionSpawnLine(
  tugSessionId: string,
  known?: string | null,
): string {
  const settled = (known ?? sessionLineStore.lineOf(tugSessionId) ?? "").trim();
  const lineId = settled.length > 0 ? settled : crypto.randomUUID();
  sessionLineStore.seat(tugSessionId, lineId);
  return lineId;
}

/**
 * The line a **resume** offers, or `undefined` when the deck knows none.
 *
 * Adoption is why the absence matters. Resuming a session the deck has never
 * seen — a picker row the external scan discovered — must seat the card on the
 * line that scan already birthed for it ([P07]), under the callsign the picker
 * has been showing. Minting one here and sending it would name a second
 * identity for a conversation that already has one; sending nothing lets the
 * ledger answer with the line it holds.
 */
export function resumeSpawnLine(tugSessionId: string): string | undefined {
  return sessionLineStore.lineOf(tugSessionId) ?? undefined;
}

/**
 * Resolve the provisional mnemonic tag to send on a spawn, and set it in the
 * tag store optimistically so the Z4B chip shows one instantly "from the drop".
 *
 * - **Resume of an already-tagged line:** reuse its tag verbatim — the callsign
 *   belongs to the line and never moves. Taken from `existingTag` when the
 *   caller has the row in hand, else from the store (seeded from
 *   `list_sessions_ok` / card bindings under the same line).
 * - **Fresh spawn or legacy tagless resume:** mint a fresh tag, re-rolled
 *   against every tag currently known so the client avoids collisions the
 *   server would otherwise have to suffix.
 *
 * Returns the tag to thread into {@link sendSpawnSession}.
 */
export function provisionSpawnTag(
  lineId: string,
  existingTag?: string | null,
): string {
  const reuse = (existingTag ?? sessionTagStore.getTag(lineId))?.trim() ?? "";
  const tag = reuse.length > 0 ? reuse : mintTag(sessionTagStore.knownTags());
  sessionTagStore.setTag(lineId, tag);
  return tag;
}

/**
 * Send a `spawn_session` CONTROL frame for `(cardId, tugSessionId,
 * projectDir)`.
 *
 * Spawn is asymmetric: the ack (`spawn_session_ok`) is what populates
 * `cardSessionBindingStore`, because only the server knows the
 * canonical `workspace_key` (macOS firmlink handling). Callers send
 * the frame here and wait for the binding to appear via
 * `cardSessionBindingStore.subscribe`.
 *
 * `reason` is why the card is being given this session, and so why its
 * transcript will be read once the ack binds it ([B01] of the reload-reasons
 * brief): it is recorded here and taken by the `spawn_session_ok` handler,
 * which makes the one transcript request the new stores get. A `rebind` is
 * the one spawn that reads nothing: the card's stores stand ([B03]).
 */
export function sendSpawnSession(
  connection: TugConnection,
  cardId: string,
  tugSessionId: string,
  projectDir: string,
  sessionMode: SpawnSessionMode,
  reason: SpawnReason,
  tag?: string,
  lineId?: string,
  relocateFrom?: string,
  switchTo?: { engine: string; from: string },
  continuesEngine?: string,
): void {
  // Named on a new session only: a resume runs on its segment's own engine,
  // which tugcast reads off the segment's row. Its seeds are read from that
  // engine's keys, as far as the deck knows it; with none known it seeds from
  // Claude's, and the card's hooks align the rest once it is up. A switch
  // knows the engine it is moving to, new or resumed. `continuesEngine` is
  // the engine of a session spawned `new` under an id it already had, which
  // keeps its engine rather than taking the default.
  const engine =
    switchTo !== undefined
      ? switchTo.engine
      : sessionMode === "new"
        ? (continuesEngine ?? resolveSpawnEngine(cardId))
        : undefined;
  const knownEngine = engine ?? resolveResumeEngine(cardId, tugSessionId, projectDir);
  if (knownEngine !== null) writeCardEngine(cardId, knownEngine);
  const seedEngine = knownEngine ?? CLAUDE_ENGINE;
  const permissionMode = resolveSpawnPermissionMode(cardId, seedEngine);
  const effort = resolveSpawnEffort(cardId, seedEngine);
  const frame = encodeSpawnSession(
    cardId,
    tugSessionId,
    projectDir,
    sessionMode,
    permissionMode,
    tag,
    lineId,
    relocateFrom,
    effort,
    engine,
    switchTo?.from,
  );
  logSessionLifecycle("spawn.frame_send", {
    card_id: cardId,
    tug_session_id: tugSessionId,
    project_dir: projectDir,
    session_mode: sessionMode,
    permission_mode: permissionMode ?? "",
    tag: tag ?? "",
    line_id: lineId ?? "",
    relocate_from: relocateFrom ?? "",
    effort: effort ?? "",
    engine: engine ?? "",
    switch_from: switchTo?.from ?? "",
    reason,
  });
  notePendingReload(cardId, reason);
  connection.send(frame.feedId, frame.payload);
}

/**
 * `/clear`, and the Resume sheet's "New session": give `cardId` a fresh
 * session in the directory it is already in.
 *
 * One frame: a plain `mode=new` spawn (see {@link encodeSpawnSession}).
 * tugcast closes the session the card held once the new one is acknowledged,
 * and the ack flips the binding, which is what swaps in a fresh, empty store.
 * A refused spawn closes nothing, and the card stays on the session it had.
 *
 * Returns the new tug session id.
 */
export function sendClearSession(
  connection: TugConnection,
  cardId: string,
  current: { tugSessionId: string; projectDir: string },
): string {
  const newSessionId = crypto.randomUUID();
  // A plain `/new`: a fresh line, not the card's ([P03]).
  const lineId = provisionSpawnLine(newSessionId);
  sendSpawnSession(
    connection,
    cardId,
    newSessionId,
    current.projectDir,
    "new",
    // A `/clear` shows a different session afterwards; building it is an open.
    "restore-open",
    provisionSpawnTag(lineId),
    lineId,
  );
  return newSessionId;
}

/**
 * The newest segment of `lineId` that runs on `engine`, from the rows the
 * deck holds for the line's project, or `null` when the line has none: the
 * segment a switch resumes, or the sign that it opens one. Pure over `rows`.
 */
export function newestSegmentOnEngine(
  rows: readonly SessionRow[],
  lineId: string,
  engine: string,
): string | null {
  let newest: SessionRow | null = null;
  for (const row of rows) {
    if (row.line_id !== lineId) continue;
    if ((row.engine ?? CLAUDE_ENGINE) !== engine) continue;
    if (newest === null || row.created_at > newest.created_at) newest = row;
  }
  return newest?.session_id ?? null;
}

/**
 * Move `cardId`'s session to `engine`, carrying the conversation ([B18]).
 *
 * A switch is a spawn on the card's own line naming the session it leaves
 * (`switch_from`): it resumes the line's newest segment on `engine`, or opens
 * a fresh one the first time the line uses that engine. tugcast hands the
 * incoming segment the turns it has not seen, and the ack re-seats the card
 * as a reload does. Returns the tug session id the card is moving to.
 */
export function sendSwitchEngine(
  connection: TugConnection,
  cardId: string,
  current: { tugSessionId: string; projectDir: string },
  engine: string,
): string {
  const lineId = provisionSpawnLine(current.tugSessionId);
  const rows = getSessionLedgerStore()?.getSnapshot(current.projectDir).rows ?? [];
  const existing = newestSegmentOnEngine(rows, lineId, engine);
  const target = existing ?? crypto.randomUUID();
  sessionLineStore.seat(target, lineId);
  sendSpawnSession(
    connection,
    cardId,
    target,
    current.projectDir,
    existing !== null ? "resume" : "new",
    // The card shows the line again afterwards, read from its runs.
    "restore-open",
    provisionSpawnTag(lineId),
    lineId,
    undefined,
    { engine, from: current.tugSessionId },
  );
  return target;
}

/**
 * Send a `close_session` CONTROL frame for `(cardId, tugSessionId)` and
 * optimistically clear the card's workspace binding.
 *
 * The clear happens BEFORE the frame is sent: in the unlikely event
 * that the send fails (connection drop), the binding is still cleared,
 * which matches "card is being torn down" semantics. A `clearBinding`
 * on an unknown card id is a no-op, so calling this helper twice for
 * the same card is safe.
 */
export function sendCloseSession(
  connection: TugConnection,
  cardId: string,
  tugSessionId: string,
): void {
  logSessionLifecycle("close.frame_send", {
    card_id: cardId,
    tug_session_id: tugSessionId,
  });
  cardSessionBindingStore.clearBinding(cardId);
  const frame = encodeCloseSession(cardId, tugSessionId);
  connection.send(frame.feedId, frame.payload);
}

/**
 * Send a `close_session` CONTROL frame for `(cardId, tugSessionId)` WITHOUT
 * touching the card binding.
 *
 * Used by the test surface to drive a close under a card that stays bound.
 * Like every `close_session`, it closes every bridge the card holds, so it is
 * never the second half of a swap: see {@link sendClearSession}. (Contrast
 * {@link sendCloseSession}, which clears the binding because it means "the
 * card is going away.")
 */
export function sendCloseSessionKeepingBinding(
  connection: TugConnection,
  cardId: string,
  tugSessionId: string,
): void {
  logSessionLifecycle("close.frame_send_keep_binding", {
    card_id: cardId,
    tug_session_id: tugSessionId,
  });
  const frame = encodeCloseSession(cardId, tugSessionId);
  connection.send(frame.feedId, frame.payload);
}

/**
 * Send a `request_replay` CONTROL frame for `tugSessionId` per [D12].
 *
 * Asks the supervisor to forward a `request_replay` verb to the live
 * tugcode subprocess, which re-runs `runReplay()` against the on-disk
 * JSONL and streams the transcript back through CODE_OUTPUT. The
 * fresh `CodeSessionStore` that triggered this dispatch is already
 * subscribed to CODE_OUTPUT before this helper returns, so no race
 * against the inbound replay frames.
 *
 * Used by `cardServicesStore.requestTranscript`, which is the one place a
 * card's transcript is asked for, and only with a {@link ReloadReason}.
 * `reason` rides the frame and both logs, so every reload says why.
 *
 * Bindings, the binding store, and React state are unchanged; this
 * helper is pure wire emission.
 */
export function sendRequestReplay(
  connection: TugConnection,
  tugSessionId: string,
  reason: ReplayRequestReason,
  window?: ReplayWindow,
): void {
  logSessionLifecycle("request_replay.dispatch", {
    tug_session_id: tugSessionId,
    reason,
  });
  const frame = encodeRequestReplay(tugSessionId, reason, window);
  connection.send(frame.feedId, frame.payload);
}

/**
 * Ask a session's tugcode for its turn as it now stands — what a card whose
 * stores stood through a reconnect to the same tugcast missed while its
 * socket was down ([B05]). Not a reload: nothing committed is read.
 */
export function sendRequestInflight(connection: TugConnection, tugSessionId: string): void {
  logSessionLifecycle("request_inflight.dispatch", { tug_session_id: tugSessionId });
  const frame = encodeRequestInflight(tugSessionId);
  connection.send(frame.feedId, frame.payload);
}
