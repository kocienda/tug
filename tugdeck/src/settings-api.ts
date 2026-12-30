/**
 * Settings API client for tugcast.
 *
 * Read functions pull from the TugbankClient in-memory cache (populated via
 * the DEFAULTS WebSocket feed). Write functions PUT to the tugcast HTTP API.
 *
 * Domain/key mapping:
 *   Layout    → domain `dev.tugapp.deck.layout`,   key `layout`        (Value::Json)
 *   Theme     → domain `dev.tugapp.app`,            key `theme`         (Value::String)
 *   Card state → domain `dev.tugapp.deck.cardstate`, key `<cardId>`      (Value::Json) — `putCardState` / `readCardStates`
 *   Guard word → domain `dev.tugapp.deck.guardasks`, key `<cardId>`      (Value::Json `true`) — `putGuardWord` / `readGuardWords`
 *   Deck state→ domain `dev.tugapp.deck.state`,     key `focusedCardId` (Value::String)
 *
 * The tagged-value wire format is `{"kind":"json","value":{...}}` for JSON
 * values and `{"kind":"string","value":"ironclad"}` for strings.
 */

import type { CardStateBag, RegionScrollSnapshot } from "./layout-tree";
import type { TugbankClient, TaggedValue } from "./lib/tugbank-client";
import { tugDevLogStore } from "./lib/tug-dev-log-store/tug-dev-log-store";
import { PERMISSION_MODE_DOMAIN } from "./lib/permission-mode";
import { CARD_ENGINE_DOMAIN, SUFFIXED_ENGINES, engineDomain } from "./lib/engine-settings";
import {
  COMPACT_FLOOR_KEY,
  DEFAULT_COMPACT_FLOOR,
  MODEL_DEFAULT_DOMAIN,
  MODEL_DOMAIN,
  PLAN_REVIEW_LAST_DOMAIN,
} from "./lib/model-domains";
import { TEXT_CARD_DOMAIN } from "./lib/text-card-settings";
import { IMAGE_CARD_DOMAIN } from "./lib/image-card-settings";
import { PDF_CARD_DOMAIN } from "./lib/pdf-card-settings";
import { getTugbankClient } from "./lib/tugbank-singleton";
import { SETUP_SEEN_DOMAIN, SETUP_SEEN_KEY, parseSetupSeen } from "./lib/tool-use";
import { DIAGNOSTICS_DOMAIN, DIAGNOSTICS_ENABLED_KEY } from "./lib/diagnostics-switch";
import { canonicalizeDirPath, probeDirs } from "./lib/dir-existence";
import type { FindOptions } from "./lib/transcript-search";

const CARDSTATE_DOMAIN = "dev.tugapp.deck.cardstate";
/** The cards whose close asks on the word of an evicted page (`lib/kept-guard-word.ts`): an entry while the word stands. */
const GUARD_ASKS_DOMAIN = "dev.tugapp.deck.guardasks";

/**
 * Cap a card-state bag before the tugbank write — the seam where the
 * **durable** copy is allowed to diverge from the full in-memory bag. The
 * in-memory `cardStateCache` keeps everything (so HMR Fast Refresh restores
 * a card byte-for-byte); this function decides what is worth persisting past
 * a page reload or app relaunch, both of which read only the durable copy.
 *
 * Two caps, both about size:
 *
 *  1. **`content.attachmentBytes`** — in-flight image-attachment payloads
 *     carried by the prompt entry. The bag is not dropped; each entry is
 *     reduced to a **reference**: `{content: "", mediaType, path}`, where
 *     `path` is where tugcast rested the original at drop time. What made
 *     the old wholesale strip necessary was size — base64 at megabytes
 *     scale, the bloat that once stalled boot at ~18 MB — and a path is
 *     tens of bytes. No image data of any kind is persisted here, not even
 *     the baked thumbnail: it is derivable from the bytes the restore is
 *     already fetching, and three of them written on every durable save
 *     (including the synchronous XHR at quit) would re-grow exactly the
 *     surface that caused the problem.
 *
 *     `content` is the empty string rather than an absent field on purpose:
 *     both filters on the restore path require `content` to be a string and
 *     skip the entry otherwise, and `buildWirePayload` already reads an
 *     empty `content` as "preview-only, do not ship" — so a not-yet-rehydrated
 *     entry falls through to a mention marker rather than shipping nothing.
 *
 *     An entry with no `path` — the upload was still in flight at quit, or
 *     it was refused — keeps `{content: "", mediaType}` and degrades exactly
 *     as every entry did before paths existed: its atom is pruned on restore
 *     (see `coerceRestorePayload`'s caller). [L23].
 *
 *  2. **`regionScroll[*].meta.cellHeights`** — a dead per-cell
 *     measured-height seed for the old `content-visibility` / estimate
 *     first-paint path; the transcript now renders every row at its real
 *     measured height, so there is no estimate to seed. Never written
 *     anymore, so this is purely a **migration** that removes the field
 *     from any legacy durable bag on the next save. The tiny `anchor` is
 *     always kept so a true reload still restores to the right cell.
 *
 * Exported for unit testing; callers use {@link putCardState}.
 */
/**
 * Reduce an `attachmentBytes` map to the references worth persisting, or
 * `null` when there is nothing left to write.
 *
 * Every surviving entry is `{content: "", mediaType, path?}` — no base64
 * payload, no thumbnail data URL, nothing else the in-memory entry happened
 * to carry. See {@link capDurableCardState}'s docblock for why the shape is
 * exactly this.
 */
export function capAttachmentBytes(value: unknown): Record<string, unknown> | null {
  if (value === null || typeof value !== "object") return null;
  const out: Record<string, unknown> = {};
  let any = false;
  for (const [id, entry] of Object.entries(value as Record<string, unknown>)) {
    if (entry === null || typeof entry !== "object") continue;
    const e = entry as { mediaType?: unknown; path?: unknown };
    if (typeof e.mediaType !== "string") continue;
    out[id] =
      typeof e.path === "string" && e.path.length > 0
        ? { content: "", mediaType: e.mediaType, path: e.path }
        : { content: "", mediaType: e.mediaType };
    any = true;
  }
  return any ? out : null;
}

export function capDurableCardState(bag: CardStateBag): CardStateBag {
  let next = bag;

  // Cap 1 — attachment bytes become references (see docblock).
  if (
    next.content !== null &&
    typeof next.content === "object" &&
    "attachmentBytes" in (next.content as Record<string, unknown>)
  ) {
    const { attachmentBytes, ...restContent } =
      next.content as Record<string, unknown>;
    const capped = capAttachmentBytes(attachmentBytes);
    next = {
      ...next,
      content:
        capped === null ? restContent : { ...restContent, attachmentBytes: capped },
    };
  }

  // Cap 2 — dead cellHeights seed (migration, see docblock).
  if (next.regionScroll !== undefined && next.regionScroll !== null) {
    let changed = false;
    const capped: RegionScrollSnapshot = {};
    for (const [key, snap] of Object.entries(next.regionScroll)) {
      const meta = snap.meta as Record<string, unknown> | undefined | null;
      if (meta !== null && meta !== undefined && "cellHeights" in meta) {
        const { cellHeights: _drop, ...restMeta } = meta;
        void _drop;
        capped[key] = { x: snap.x, y: snap.y, meta: restMeta };
        changed = true;
      } else {
        capped[key] = snap;
      }
    }
    if (changed) next = { ...next, regionScroll: capped };
  }

  return next;
}

// ── Read functions (TugbankClient cache) ─────────────────────────────────────

/**
 * Read the deck layout from the TugbankClient cache.
 * Returns the unwrapped layout object, or null if not stored.
 */
export function readLayout(client: TugbankClient): object | null {
  const entry = client.get("dev.tugapp.deck.layout", "layout");
  if (entry && entry.kind === "json" && entry.value !== undefined) {
    return entry.value as object;
  }
  return null;
}

/**
 * Read the app theme from the TugbankClient cache.
 * Returns the theme string, or null if not stored.
 */
export function readTheme(client: TugbankClient): string | null {
  const entry = client.get("dev.tugapp.app", "theme");
  if (entry && entry.kind === "string" && typeof entry.value === "string") {
    return entry.value;
  }
  return null;
}

/**
 * Read the keyboard-access mode (`standard` / `accessibility`) from the
 * TugbankClient cache. Returns the raw string, or null if unset; the caller
 * normalizes it. Stored under `dev.tugapp.app` / `keyboardAccess`, the same
 * domain as the theme.
 */
export function readKeyboardAccess(client: TugbankClient): string | null {
  const entry = client.get("dev.tugapp.app", "keyboardAccess");
  if (entry && entry.kind === "string" && typeof entry.value === "string") {
    return entry.value;
  }
  return null;
}

/**
 * Read the focus-ring modality from the TugbankClient cache. Returns the raw
 * string, or null if unset; the caller normalizes it. Stored under
 * `dev.tugapp.app` / `focusRingModality`, the same domain as the theme.
 */
export function readFocusRingModality(client: TugbankClient): string | null {
  const entry = client.get("dev.tugapp.app", "focusRingModality");
  if (entry && entry.kind === "string" && typeof entry.value === "string") {
    return entry.value;
  }
  return null;
}


/**
 * Read the focused card ID from the TugbankClient cache.
 * Returns the string value, or null if not stored.
 */
export function readDeckState(client: TugbankClient): string | null {
  const entry = client.get("dev.tugapp.deck.state", "focusedCardId");
  if (entry && entry.kind === "string" && typeof entry.value === "string") {
    return entry.value;
  }
  return null;
}

/**
 * Read per-card state bags from the TugbankClient cache for the given card ids.
 * Returns a Map of cardId → CardStateBag for cards that have stored state under
 * `dev.tugapp.deck.cardstate`.
 *
 * Backward-compat coercion: persisted bags from before Phase E.11 stored
 * `{ kind: "component-owned" }` in `bag.focus` for engine-owned focus
 * targets. The current `FocusSnapshot` union names this variant
 * `engine`; the structure (no payload fields beyond `kind`) is
 * identical, so the rename is a pure relabel. We coerce on read so
 * downstream consumers see the post-E.11 shape exclusively. Bags
 * written by this client after Phase E.11 already carry
 * `kind: "engine"`; the coercion is a no-op for them.
 */
export function readCardStates(client: TugbankClient, cardIds: string[]): Map<string, CardStateBag> {
  const map = new Map<string, CardStateBag>();
  const domain = client.readDomain(CARDSTATE_DOMAIN);
  if (!domain) return map;

  for (const cardId of cardIds) {
    const entry = domain[cardId] as TaggedValue | undefined;
    if (entry && entry.kind === "json" && entry.value !== undefined) {
      map.set(cardId, coerceFocusSnapshotOnRead(entry.value as CardStateBag));
    }
  }
  return map;
}

/**
 * Coerce legacy `{ kind: "component-owned" }` in `bag.focus` to
 * `{ kind: "engine" }` on read. Information-preserving — the variants
 * are structurally identical and represent the same focus state — so
 * the rewrite is safe to apply unconditionally at the deserialization
 * boundary. Returns the input bag (possibly with a new `focus` field)
 * when a coercion fires, the same reference otherwise.
 */
function coerceFocusSnapshotOnRead(bag: CardStateBag): CardStateBag {
  const focus = bag.focus;
  if (focus === undefined || focus === null) return bag;
  // The persisted value may carry a kind string the current
  // `FocusSnapshot` union no longer names; cast through `unknown` to
  // read the legacy tag without losing type safety on the rewrite.
  if ((focus as unknown as { kind: string }).kind === "component-owned") {
    return { ...bag, focus: { kind: "engine" } };
  }
  return bag;
}

// ── Write functions (HTTP PUT, unchanged) ────────────────────────────────────

/**
 * PUT the deck layout to tugbank.
 *
 * Resolves `true` when tugbank accepted the write and `false` when the request
 * failed or came back non-2xx. Normal saves ignore the result; teardown-class
 * callers read it, because a write that never landed must be reported rather
 * than assumed ([L23]).
 */
export function putLayout(layout: object): Promise<boolean> {
  return fetch("/api/defaults/dev.tugapp.deck.layout/layout", {
    method: "PUT",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ kind: "json", value: layout }),
  })
    .then((response) => {
      if (!response.ok) {
        tugDevLogStore.warn("settings", "PUT layout rejected", {
          status: response.status,
        });
        return false;
      }
      return true;
    })
    .catch((err) => {
      tugDevLogStore.warn("settings", "PUT layout failed", { error: String(err) });
      return false;
    });
}

/**
 * PUT the app theme to tugbank (fire-and-forget).
 */
export function putTheme(theme: string): void {
  fetch("/api/defaults/dev.tugapp.app/theme", {
    method: "PUT",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ kind: "string", value: theme }),
  }).catch((err) => {
    console.warn("[settings] PUT theme failed:", err);
  });
}

/**
 * Persist the keyboard-access mode to tugbank under
 * `dev.tugapp.app` / `keyboardAccess`. Fire-and-forget, mirroring `putTheme`.
 */
export function putKeyboardAccess(mode: string): void {
  fetch("/api/defaults/dev.tugapp.app/keyboardAccess", {
    method: "PUT",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ kind: "string", value: mode }),
  }).catch((err) => {
    console.warn("[settings] PUT keyboardAccess failed:", err);
  });
}

/**
 * Persist the focus-ring modality to tugbank under
 * `dev.tugapp.app` / `focusRingModality`. Fire-and-forget, mirroring
 * `putKeyboardAccess`.
 */
export function putFocusRingModality(mode: string): void {
  fetch("/api/defaults/dev.tugapp.app/focusRingModality", {
    method: "PUT",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ kind: "string", value: mode }),
  }).catch((err) => {
    console.warn("[settings] PUT focusRingModality failed:", err);
  });
}


/**
 * Read the first-launch flag from the TugbankClient cache. `true` once the
 * user has *completed* ConfigureTug's first launch — Claude Code installed,
 * logged in, a session on the deck; `false`/absent means this is a first run
 * (including one abandoned partway), so ConfigureTug shows itself up front
 * (even before the auth probe answers) instead of waiting behind a blank deck.
 * Stored under `dev.tugapp.app` / `setup-seen` (Value::Bool).
 */
export function readSetupSeen(client: TugbankClient): boolean {
  return parseSetupSeen(client.get(SETUP_SEEN_DOMAIN, SETUP_SEEN_KEY));
}

/**
 * Persist one command's keymap override — a JSON binding list, one tugbank
 * key per command id ([P14], Spec S04).
 *
 * Per-command keys are what make reset a `DELETE` and keep one rebind from
 * racing another; a single blob would turn every change into a
 * read-modify-write of the whole keymap. Fire-and-forget, mirroring
 * `putKeyboardAccess` — the store already holds the value, and the DEFAULTS
 * push reconciles anything that lands out of order.
 */
export function putKeymapOverride(commandId: string, json: string): void {
  const url = `/api/defaults/dev.tugapp.keymap/${encodeURIComponent(commandId)}`;
  fetch(url, {
    method: "PUT",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ kind: "string", value: json }),
  }).catch((err) => {
    console.warn("[settings] PUT keymap override failed for", commandId, err);
  });
}

/**
 * Read the app-test setup-suppression flag from the TugbankClient cache.
 * Seeded by tugcast at startup when the app-test harness marker is present
 * (before the server accepts connections, so it is readable at deck mount):
 * `true` keeps the blocking ConfigureTug wizard closed so focus/selection-driven
 * tests never race it; a ConfigureTug-specific test opts back in through the
 * harness, which seeds `false`. Stored under `dev.tugapp.app` /
 * `suppress-setup` (Value::Bool); absent on normal launches.
 */
export function readSetupSuppressed(client: TugbankClient): boolean {
  const entry = client.get("dev.tugapp.app", "suppress-setup");
  return entry?.kind === "bool" && entry.value === true;
}

/**
 * Persist the first-launch flag to tugbank under `dev.tugapp.app` /
 * `setup-seen`, written when the first run finishes rather than when it
 * starts. Fire-and-forget, mirroring `putTheme`.
 */
export function putSetupSeen(seen: boolean): void {
  fetch(`/api/defaults/${SETUP_SEEN_DOMAIN}/${SETUP_SEEN_KEY}`, {
    method: "PUT",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ kind: "bool", value: seen }),
  }).catch((err) => {
    console.warn("[settings] PUT setup-seen failed:", err);
  });
}

/**
 * Read whether the Getting Started card has been shown, from the TugbankClient
 * cache. `true` once the setup wizard's first session has opened with the card
 * beside it, which happens once per instance; after that the card's door is
 * Help ▸ Getting Started. Stored under `dev.tugapp.app` /
 * `getting-started-seen` (Value::Bool).
 */
export function readGettingStartedSeen(client: TugbankClient): boolean {
  const entry = client.get("dev.tugapp.app", "getting-started-seen");
  return entry?.kind === "bool" && entry.value === true;
}

/**
 * Persist that the Getting Started card has been shown, under
 * `dev.tugapp.app` / `getting-started-seen`. Fire-and-forget, mirroring
 * `putSetupSeen`.
 */
export function putGettingStartedSeen(seen: boolean): void {
  fetch("/api/defaults/dev.tugapp.app/getting-started-seen", {
    method: "PUT",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ kind: "bool", value: seen }),
  }).catch((err) => {
    console.warn("[settings] PUT getting-started-seen failed:", err);
  });
}

/** tugbank domain/key holding whether the Layout card's mixer rows stand open. */
export const LAYOUT_MIXER_OPEN_DOMAIN = "dev.tugapp.app";
export const LAYOUT_MIXER_OPEN_KEY = "layout-card-mixer-open";

/**
 * Persist whether the Layout card draws its control rows. Deck-wide rather
 * than per-card: there is one Layout card, and the fold is a statement about
 * how the user wants that picker to read rather than about a particular
 * pane's instance of it. Fire-and-forget, mirroring `putSetupSeen`;
 * the caller writes the tugbank cache optimistically so the fold answers the
 * press rather than the round-trip. Stored as `Value::Bool`; an absent key
 * means open, which is the shape the card has always had.
 */
export function putLayoutMixerOpen(open: boolean): void {
  fetch(`/api/defaults/${LAYOUT_MIXER_OPEN_DOMAIN}/${LAYOUT_MIXER_OPEN_KEY}`, {
    method: "PUT",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ kind: "bool", value: open }),
  }).catch((err) => {
    console.warn("[settings] PUT layout-card-mixer-open failed:", err);
  });
}

/** tugbank domain/key holding how a card masthead spells a file's path. */
export const MASTHEAD_PATHS_DOMAIN = "dev.tugapp.app";
export const MASTHEAD_PATHS_KEY = "masthead-paths";

/**
 * How a document card's masthead writes the path it names: `"full"`, the
 * absolute path, or `"project"`, the path relative to the open project it sits
 * in (`lib/masthead-path.ts` says which project that is). A path in no open
 * project is written in full either way.
 */
export type MastheadPathStyle = "full" | "project";

/** An absent or unreadable key means full paths, the shape mastheads have always had. */
export function parseMastheadPathStyle(
  entry: TaggedValue | undefined,
): MastheadPathStyle {
  return entry?.kind === "string" && entry.value === "project" ? "project" : "full";
}

/**
 * Persist the masthead path style. Deck-wide: it is a statement about how the
 * user wants paths to read, not about one card. Fire-and-forget like
 * `putLayoutMixerOpen`, with the local cache written first so every masthead
 * answers the choice rather than the round trip. Stored as `Value::String`.
 */
export function putMastheadPathStyle(style: MastheadPathStyle): void {
  getTugbankClient()?.setLocalValue(MASTHEAD_PATHS_DOMAIN, MASTHEAD_PATHS_KEY, {
    kind: "string",
    value: style,
  });
  fetch(`/api/defaults/${MASTHEAD_PATHS_DOMAIN}/${MASTHEAD_PATHS_KEY}`, {
    method: "PUT",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ kind: "string", value: style }),
  }).catch((err) => {
    console.warn("[settings] PUT masthead-paths failed:", err);
  });
}

/** tugbank domain holding the session-notification settings. */
export const SESSION_NOTIFY_DOMAIN = "dev.tugapp.app";

/**
 * The three moments Tug can ask for the user from the background: a working
 * session that `complete`s its turn and goes idle, a working session that
 * needs the user's `input` — a question or a permission request — to proceed
 * (`lib/session-notify.ts` decides which, from the card's phase), and a pull
 * request whose `checks` Lookout saw running and then saw pass or fail.
 */
export type SessionNotifyEvent = "complete" | "input" | "checks";

/**
 * How the dock icon answers an event: `continued` bounces until the app is
 * brought forward, `once` bounces a single time, `never` leaves it still.
 */
export type DockBounce = "continued" | "once" | "never";

/** The bounce key for each event, stored as `Value::String`. */
export const SESSION_NOTIFY_BOUNCE_KEYS: Readonly<Record<SessionNotifyEvent, string>> = {
  complete: "notify-session-complete-bounce",
  input: "notify-session-input-bounce",
  checks: "notify-checks-finished-bounce",
};

/** The macOS-notification key for each event, stored as `Value::Bool`. */
export const SESSION_NOTIFY_BANNER_KEYS: Readonly<Record<SessionNotifyEvent, string>> = {
  complete: "notify-session-complete-notification",
  input: "notify-session-input-notification",
  checks: "notify-checks-finished-notification",
};

/**
 * The Settings rows for the three moments, in the order the group draws them.
 * `description` is what the row says under its caption: the checks moment is
 * caused by Lookout's reads, so it says it cannot fire in Manual, where a
 * read happens only when the user asks for one while looking.
 */
export const SESSION_NOTIFY_ROWS: readonly {
  event: SessionNotifyEvent;
  label: string;
  description: string | null;
}[] = [
  { event: "complete", label: "When a session completes", description: null },
  { event: "input", label: "When a session needs your input", description: null },
  {
    event: "checks",
    label: "When a pull request’s checks finish",
    description:
      "Lookout must update automatically. It can’t notify when it updates manually. Clicking opens the session that made the pull request, or Lookout.",
  },
];

/**
 * An absent key bounces once: a single bounce is the quietest answer that is
 * still an answer, and it asks nothing of macOS — unlike a notification,
 * whose first post raises the permission prompt, so that one is off until
 * the user turns it on.
 */
export const DEFAULT_DOCK_BOUNCE: DockBounce = "once";

/** Read a bounce key; anything unreadable is {@link DEFAULT_DOCK_BOUNCE}. */
export function parseDockBounce(entry: TaggedValue | undefined): DockBounce {
  if (entry?.kind !== "string") return DEFAULT_DOCK_BOUNCE;
  return entry.value === "continued" || entry.value === "once" || entry.value === "never"
    ? entry.value
    : DEFAULT_DOCK_BOUNCE;
}

/** Read a notification key; absent or unreadable is off. */
export function parseNotifyBanner(entry: TaggedValue | undefined): boolean {
  return entry?.kind === "bool" && entry.value === true;
}

/** Write one app-wide key, local cache first, like `putTooltipDelay`. */
function putAppDefault(domain: string, key: string, value: TaggedValue): void {
  getTugbankClient()?.setLocalValue(domain, key, value);
  fetch(`/api/defaults/${domain}/${key}`, {
    method: "PUT",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(value),
  }).catch((err) => {
    console.warn(`[settings] PUT ${key} failed:`, err);
  });
}

/**
 * Persist the Diagnostics master. tugcast takes a write to this domain only
 * with the deck's session cookie, which this page's fetch carries; its gates
 * and every page's registry act on the change.
 */
export function putDiagnosticsEnabled(on: boolean): void {
  putAppDefault(DIAGNOSTICS_DOMAIN, DIAGNOSTICS_ENABLED_KEY, { kind: "bool", value: on });
}

/** Persist one Diagnostics tool's switch, keyed by the tool's id. */
export function putDiagnosticTool(tool: string, on: boolean): void {
  putAppDefault(DIAGNOSTICS_DOMAIN, tool, { kind: "bool", value: on });
}

// ── Performance ────────────────────────────────────────────────────────────

/** The app-wide domain the Performance settings live in. */
export const PERFORMANCE_DOMAIN = "dev.tugapp.app";

/**
 * Keep hidden cards live: every card's page keeps running and painting while
 * it is hidden — in a parked workspace, or behind another card — so switching
 * back shows the live page at once rather than a last frame that catches up.
 * Off by default, because a hidden page that keeps painting costs the window
 * server and the GPU; a Mac with the headroom can turn it on.
 */
export const KEEP_HIDDEN_CARDS_LIVE_KEY = "keepHiddenCardsLive";

/** The stored switch; anything but a stored `true` reads as off. */
export function parseKeepHiddenCardsLive(entry: TaggedValue | undefined): boolean {
  return entry?.kind === "bool" && entry.value === true;
}

/** Persist Keep hidden cards live. The shell hears the change and tells the host. */
export function putKeepHiddenCardsLive(on: boolean): void {
  putAppDefault(PERFORMANCE_DOMAIN, KEEP_HIDDEN_CARDS_LIVE_KEY, { kind: "bool", value: on });
}

/** Persist how the dock bounces for `event`. App-wide and fire-and-forget. */
export function putDockBounce(event: SessionNotifyEvent, bounce: DockBounce): void {
  putAppDefault(SESSION_NOTIFY_DOMAIN, SESSION_NOTIFY_BOUNCE_KEYS[event], { kind: "string", value: bounce });
}

/** Persist whether `event` also posts a macOS notification. */
export function putNotifyBanner(event: SessionNotifyEvent, on: boolean): void {
  putAppDefault(SESSION_NOTIFY_DOMAIN, SESSION_NOTIFY_BANNER_KEYS[event], { kind: "bool", value: on });
}

// ── The compaction floor ───────────────────────────────────────────────────

/**
 * The stored compaction floor: a non-empty family name, else
 * {@link DEFAULT_COMPACT_FLOOR}. tugcast ranks the family itself and treats
 * one it does not know as no floor, so nothing else is checked here.
 */
export function parseCompactFloor(entry: TaggedValue | undefined): string {
  if (entry?.kind !== "string" || typeof entry.value !== "string") return DEFAULT_COMPACT_FLOOR;
  const family = entry.value.trim();
  return family === "" ? DEFAULT_COMPACT_FLOOR : family;
}

/** Read the compaction floor at the moment of a `/compact-then` ([L07]). */
export function readCompactFloor(): string {
  return parseCompactFloor(getTugbankClient()?.get(MODEL_DEFAULT_DOMAIN, COMPACT_FLOOR_KEY));
}

/** Persist the compaction floor, a family name. */
export function putCompactFloor(family: string): void {
  putAppDefault(MODEL_DEFAULT_DOMAIN, COMPACT_FLOOR_KEY, { kind: "string", value: family });
}

// ── Plain-words shell command headers ──────────────────────────────────────

/**
 * tugbank domain and key of **Describe shell commands in plain words**. It is
 * app-wide: the deck reads it to choose what a Bash block's header shows, and
 * tugcast reads the same key before it asks a side model to write a line.
 */
export const DESCRIBE_COMMANDS_DOMAIN = "dev.tugapp.transcript";
export const DESCRIBE_COMMANDS_KEY = "describe_commands";

/** Plain-words headers are off unless set on: absent or mistyped reads as off. */
export function parseDescribeCommands(entry: TaggedValue | undefined): boolean {
  return entry?.kind === "bool" && entry.value === true;
}

/** Persist **Describe shell commands in plain words**. */
export function putDescribeCommands(on: boolean): void {
  putAppDefault(DESCRIBE_COMMANDS_DOMAIN, DESCRIBE_COMMANDS_KEY, { kind: "bool", value: on });
}

// ── Written summaries of finished work ─────────────────────────────────────

/** The tugbank domain of every setting under Transcript. */
export const TRANSCRIPT_DOMAIN = DESCRIBE_COMMANDS_DOMAIN;

/**
 * tugbank key of **Summarize finished work in plain words**. It is app-wide:
 * the deck reads it before it asks for a line and before it shows one, and
 * tugcast reads the same key before it asks a side model.
 */
export const SUMMARIZE_WORK_KEY = "summarize_work";

/** Written summaries are on unless set off: absent or mistyped reads as on. */
export function parseSummarizeWork(entry: TaggedValue | undefined): boolean {
  return !(entry?.kind === "bool" && entry.value === false);
}

/** Persist **Summarize finished work in plain words**. */
export function putSummarizeWork(on: boolean): void {
  putAppDefault(TRANSCRIPT_DOMAIN, SUMMARIZE_WORK_KEY, { kind: "bool", value: on });
}

// ── How the transcript draws a turn's work ─────────────────────────────────

/**
 * The switches under **Summarize finished work in plain words**, in the order
 * Settings shows them. They are app-wide and live in the same domain. Each
 * `key` is the tugbank key, and `label` is the switch's own.
 */
export const TRANSCRIPT_VIEW_SWITCHES = [
  { key: "group_reading", label: "Group reading" },
  { key: "group_checks", label: "Group checks" },
  { key: "group_edits", label: "Group edits" },
  { key: "quiet_records", label: "Quiet work records" },
  { key: "turn_time", label: "Show where a turn's time went" },
  { key: "answer_figures", label: "Let the answer draw what it describes" },
  { key: "fold_finished", label: "Fold a finished turn's work" },
  { key: "reds_made_good", label: "Mark reds made good" },
  { key: "session_head", label: "Show the session's turns at its head" },
] as const;

/** The tugbank key of one transcript switch. */
export type TranscriptViewKey = (typeof TRANSCRIPT_VIEW_SWITCHES)[number]["key"];

export const TRANSCRIPT_VIEW_KEYS: readonly TranscriptViewKey[] = TRANSCRIPT_VIEW_SWITCHES.map(
  ({ key }) => key,
);

/** A transcript switch is off unless set on: absent or mistyped reads as off. */
export function parseTranscriptSwitch(entry: TaggedValue | undefined): boolean {
  return entry?.kind === "bool" && entry.value === true;
}

/** Persist one transcript switch. */
export function putTranscriptSwitch(key: TranscriptViewKey, on: boolean): void {
  putAppDefault(DESCRIBE_COMMANDS_DOMAIN, key, { kind: "bool", value: on });
}

// ── Auto-resume after a usage limit ────────────────────────────────────────

/**
 * tugbank domain of the auto-resume settings. tugcast reads `enabled` at each
 * refusal and the keep-awake pair whenever an armed resume comes or goes.
 */
export const AUTO_RESUME_DOMAIN = "dev.tugapp.autoresume";
export const AUTO_RESUME_ENABLED_KEY = "enabled";
export const AUTO_RESUME_KEEP_AWAKE_KEY = "keep_awake";
export const AUTO_RESUME_BATTERY_FLOOR_KEY = "battery_floor";
/** Whether the Mac has a battery: written by tugcast from Tug.app's report. */
export const AUTO_RESUME_HAS_BATTERY_KEY = "has_battery";

/** The battery level below which keep-awake lets the Mac sleep. */
export type BatteryFloor = "20" | "10" | "5" | "never";
export const DEFAULT_BATTERY_FLOOR: BatteryFloor = "20";

/** Auto-resume is on unless set off: absent or unreadable reads as on. */
export function parseAutoResumeEnabled(entry: TaggedValue | undefined): boolean {
  return !(entry?.kind === "bool" && entry.value === false);
}

/** Keep-awake is off unless set on. */
export function parseKeepAwake(entry: TaggedValue | undefined): boolean {
  return entry?.kind === "bool" && entry.value === true;
}

/** A Mac has a battery unless Tug.app said otherwise. */
export function parseHasBattery(entry: TaggedValue | undefined): boolean {
  return !(entry?.kind === "bool" && entry.value === false);
}

/** The stored battery floor; anything else reads as the default. */
export function parseBatteryFloor(entry: TaggedValue | undefined): BatteryFloor {
  if (entry?.kind !== "string") return DEFAULT_BATTERY_FLOOR;
  return entry.value === "20" || entry.value === "10" || entry.value === "5" || entry.value === "never"
    ? entry.value
    : DEFAULT_BATTERY_FLOOR;
}

/** Persist **Auto-resume after a usage limit**. */
export function putAutoResumeEnabled(on: boolean): void {
  putAppDefault(AUTO_RESUME_DOMAIN, AUTO_RESUME_ENABLED_KEY, { kind: "bool", value: on });
}

/** Persist **Keep the Mac awake while auto-resume is waiting**. */
export function putKeepAwake(on: boolean): void {
  putAppDefault(AUTO_RESUME_DOMAIN, AUTO_RESUME_KEEP_AWAKE_KEY, { kind: "bool", value: on });
}

/** Persist **Stop keeping awake below**. */
export function putBatteryFloor(floor: BatteryFloor): void {
  putAppDefault(AUTO_RESUME_DOMAIN, AUTO_RESUME_BATTERY_FLOOR_KEY, { kind: "string", value: floor });
}

/** tugbank domain/key holding how long a tooltip waits before it appears, in ms. */
export const TOOLTIP_DELAY_DOMAIN = "dev.tugapp.app";
export const TOOLTIP_DELAY_KEY = "tooltip-delay-ms";

/** The setting's default. */
export const DEFAULT_TOOLTIP_DELAY_MS = 200;

/** The stored value for Never: no tooltip opens. */
export const TOOLTIP_DELAY_NEVER = -1;

/** The longest delay the setting will hold; anything past it is unreadable. */
export const MAX_TOOLTIP_DELAY_MS = 10_000;

/**
 * How long every tooltip waits before it appears, in whole milliseconds
 * (`lib/tooltip-delay.ts` says which tips wait less), or
 * {@link TOOLTIP_DELAY_NEVER} for no tooltips at all. An absent, mistyped or
 * out-of-range value reads as {@link DEFAULT_TOOLTIP_DELAY_MS}.
 */
export function parseTooltipDelay(entry: TaggedValue | undefined): number {
  if (entry?.kind !== "i64" || typeof entry.value !== "number") return DEFAULT_TOOLTIP_DELAY_MS;
  const ms = entry.value;
  if (ms === TOOLTIP_DELAY_NEVER) return TOOLTIP_DELAY_NEVER;
  return Number.isInteger(ms) && ms >= 0 && ms <= MAX_TOOLTIP_DELAY_MS ? ms : DEFAULT_TOOLTIP_DELAY_MS;
}

/**
 * Persist the tooltip delay. App-wide, and fire-and-forget like
 * `putMastheadPathStyle`, with the local cache written first so the next hover
 * answers the choice rather than the round trip. Stored as `Value::I64`.
 */
export function putTooltipDelay(ms: number): void {
  const value =
    ms === TOOLTIP_DELAY_NEVER ? TOOLTIP_DELAY_NEVER : Math.round(Math.min(Math.max(ms, 0), MAX_TOOLTIP_DELAY_MS));
  getTugbankClient()?.setLocalValue(TOOLTIP_DELAY_DOMAIN, TOOLTIP_DELAY_KEY, { kind: "i64", value });
  fetch(`/api/defaults/${TOOLTIP_DELAY_DOMAIN}/${TOOLTIP_DELAY_KEY}`, {
    method: "PUT",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ kind: "i64", value }),
  }).catch((err) => {
    console.warn("[settings] PUT tooltip-delay-ms failed:", err);
  });
}

/** tugbank domain/key holding the app-wide default project directory. */
export const DEFAULT_PROJECT_PATH_DOMAIN = "dev.tugapp.app";
export const DEFAULT_PROJECT_PATH_KEY = "default-project-path";

/** Leaf directory name appended to the home directory when nothing is set. */
export const DEFAULT_PROJECT_DIR_LEAF = "tug";

/**
 * Read the **explicit** default project directory — the path the user chose in
 * ConfigureTug or Settings ▸ General — or null when the key was never written.
 *
 * Explicit and resolved are different values and callers must pick
 * deliberately. The session picker's seed chain uses the explicit value, so an
 * unset key falls through to the Swift `initial-project-path` launch hint
 * rather than being shadowed by a computed `~/tug`. Everything that needs a
 * directory to actually operate on — Open Quickly's fallback root, the setup
 * step's prefill — uses {@link resolveDefaultProjectPath}.
 *
 * Stored under `dev.tugapp.app` / `default-project-path` (Value::String).
 */
export function readDefaultProjectPath(client: TugbankClient): string | null {
  const entry = client.get(
    DEFAULT_PROJECT_PATH_DOMAIN,
    DEFAULT_PROJECT_PATH_KEY,
  );
  if (entry && entry.kind === "string" && typeof entry.value === "string") {
    return entry.value;
  }
  return null;
}

/**
 * Persist the default project directory to tugbank under `dev.tugapp.app` /
 * `default-project-path`, and resolve with the value that is now stored — the
 * canonical spelling of `path`, `""` when the setting was cleared, or **null**
 * when nothing was stored at all.
 *
 * Awaited, not fire-and-forget, and the local cache is written only after the
 * server has taken the value. This setting is displayed back to the user by
 * the field that sets it and by Open Quickly's search bar, so a write that
 * silently didn't land would leave both of them naming a directory Tug is not
 * using. The caller shows what this resolves with, never what it asked for.
 *
 * The path is canonicalized through the server gateway first ([L29]): it is a
 * persisted key, compared against project bindings and recent projects to
 * decide whether two entries name one directory, so it may not be stored in
 * whatever spelling the user happened to type. A path the gateway won't
 * resolve is not stored — a refusal, reported as null.
 */
export async function putDefaultProjectPath(
  path: string,
): Promise<string | null> {
  const canonical = path === "" ? "" : await canonicalizeDirPath(path);
  if (canonical === null) {
    tugDevLogStore.warn("settings", "default-project-path not canonical", {
      path,
    });
    return null;
  }
  try {
    const response = await fetch(
      `/api/defaults/${DEFAULT_PROJECT_PATH_DOMAIN}/${DEFAULT_PROJECT_PATH_KEY}`,
      {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ kind: "string", value: canonical }),
      },
    );
    if (!response.ok) {
      tugDevLogStore.warn("settings", "PUT default-project-path rejected", {
        status: response.status,
      });
      return null;
    }
  } catch (err) {
    tugDevLogStore.warn("settings", "PUT default-project-path failed", {
      error: String(err),
    });
    return null;
  }
  // Reflect it locally now that the server holds it: the local cache is what
  // `readDefaultProjectPath` reads, and the server's DEFAULTS frame comes back
  // around a beat later. Without this an Open Quickly opened in the same breath
  // as the commit searches the directory the user just stopped using.
  getTugbankClient()?.setLocalValue(
    DEFAULT_PROJECT_PATH_DOMAIN,
    DEFAULT_PROJECT_PATH_KEY,
    { kind: "string", value: canonical },
  );
  return canonical;
}

/** tugbank domain/key holding the app-wide briefs directory. */
export const BRIEFS_PATH_DOMAIN = "dev.tugapp.app";
export const BRIEFS_PATH_KEY = "briefs-path";

/**
 * The briefs directory when the key is unset — a **template**, not a path.
 *
 * `{project_dir}` stands for the project a brief is being written in, so one
 * stored string answers for every project. `tugtool brief dir` is what
 * resolves it, and the binary holds this same default: an unset key means
 * "the project's own `briefs/`", stated once on each side rather than written
 * into the store as if the user had chosen it.
 */
export const DEFAULT_BRIEFS_TEMPLATE = "{project_dir}/briefs";

/**
 * Persist the briefs-directory template under `dev.tugapp.app` / `briefs-path`
 * and resolve with the string now stored, or **null** when nothing was stored
 * at all. Like {@link putDefaultProjectPath} it resolves with the value rather
 * than a boolean, because the field displays what the write resolved with.
 *
 * **The template is stored verbatim — deliberately not canonicalized, and
 * [L29] does not reach it.** That law is about a persisted path being compared
 * against another spelling of the same directory; nothing compares this key
 * against anything, so its failure mode cannot arise. The exemption is forced
 * as well as correct: `canonicalizeDirPath` resolves a path that does not
 * exist to null, and `{project_dir}/briefs` never exists, so a template could
 * not be stored at all.
 */
export async function putBriefsPath(
  template: string,
): Promise<string | null> {
  const value = template.trim();
  try {
    const response = await fetch(
      `/api/defaults/${BRIEFS_PATH_DOMAIN}/${BRIEFS_PATH_KEY}`,
      {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ kind: "string", value }),
      },
    );
    if (!response.ok) {
      tugDevLogStore.warn("settings", "PUT briefs-path rejected", {
        status: response.status,
      });
      return null;
    }
  } catch (err) {
    tugDevLogStore.warn("settings", "PUT briefs-path failed", {
      error: String(err),
    });
    return null;
  }
  // Reflect it locally now that the server holds it, for the same reason the
  // neighbour above does: the local cache is what the field reads back, and
  // the server's DEFAULTS frame arrives a beat later.
  getTugbankClient()?.setLocalValue(BRIEFS_PATH_DOMAIN, BRIEFS_PATH_KEY, {
    kind: "string",
    value,
  });
  return value;
}

/**
 * Resolve the default project directory: the explicit value when set, else
 * `<home>/tug`. Returns null only when nothing is set and the host's home
 * directory is not yet known (host facts still in flight) — callers defer.
 *
 * The computed `<home>/tug` is never written back to tugbank; it stays a
 * read-side fallback so users who will never re-run setup get the feature
 * without a migration, and so the explicit tier stays meaningfully empty.
 */
export function resolveDefaultProjectPath(
  client: TugbankClient,
  home: string | null,
): string | null {
  return resolveProjectPathFrom(readDefaultProjectPath(client), home);
}

/**
 * The same resolution, over an explicit value the caller already has, for a
 * React caller that subscribes to the setting rather than reading the cache
 * ([L02] — the subscribed read is the only one that re-renders on a change).
 * One fallback rule, two ways in.
 */
export function resolveProjectPathFrom(
  explicit: string | null,
  home: string | null,
): string | null {
  if (explicit !== null && explicit !== "") return explicit;
  if (home === null || home === "") return null;
  return `${home.replace(/\/+$/, "")}/${DEFAULT_PROJECT_DIR_LEAF}`;
}

/**
 * The longest a body's bind waits on {@link fetchCardState} before it takes
 * the cached copy ([L33]): the read is one key from a local server.
 */
const CARD_STATE_READ_MS = 3_000;

/**
 * Read one card's state bag from tugbank itself, rather than from the page's
 * DEFAULTS cache. A body page's cache does not follow card-state changes —
 * tugcast sends those to shells only — so a body binding a card whose bag the
 * shell did not hand it asks here. Resolves `undefined` when the card has no
 * stored bag. When the read fails or outlasts {@link CARD_STATE_READ_MS}
 * (logged), it resolves the page's cached copy from `client`: a bag as old
 * as the page's connection, where binding with none would let the card's
 * next save write an empty bag over the stored one ([L23]).
 */
export async function fetchCardState(
  cardId: string,
  client: TugbankClient,
): Promise<CardStateBag | undefined> {
  const cached = (): CardStateBag | undefined => readCardStates(client, [cardId]).get(cardId);
  try {
    const response = await fetch(`/api/defaults/${CARDSTATE_DOMAIN}/${encodeURIComponent(cardId)}`, {
      signal: AbortSignal.timeout(CARD_STATE_READ_MS),
    });
    if (response.status === 404) return undefined;
    if (!response.ok) {
      tugDevLogStore.warn("settings", "GET cardState rejected", { cardId, status: response.status });
      return cached();
    }
    const entry = (await response.json()) as TaggedValue;
    if (entry.kind !== "json" || entry.value === undefined) return undefined;
    return coerceFocusSnapshotOnRead(entry.value as CardStateBag);
  } catch (err) {
    tugDevLogStore.warn("settings", "GET cardState failed", { cardId, error: String(err) });
    return cached();
  }
}

/**
 * PUT a single per-card state bag to tugbank under `dev.tugapp.deck.cardstate/{cardId}`.
 *
 * Resolves `true` when tugbank accepted the write and `false` when it failed
 * or answered non-2xx — on both the synchronous XHR branch and the fetch
 * branch. The result is the only evidence a card's typed state actually
 * reached disk: tugbank can be mid-restart at quit time, and an unreported
 * failure there is silent data loss ([L23]).
 */
export function putCardState(cardId: string, bag: CardStateBag, options?: { keepalive?: boolean; sync?: boolean }): Promise<boolean> {
  const url = `/api/defaults/${CARDSTATE_DOMAIN}/${encodeURIComponent(cardId)}`;
  // Durable copy only — an over-cap cellHeights seed is dropped so the
  // store stays bounded; the in-memory cache keeps the full bag.
  const body = JSON.stringify({ kind: "json", value: capDurableCardState(bag) });

  if (options?.sync) {
    try {
      const xhr = new XMLHttpRequest();
      xhr.open("PUT", url, false);
      xhr.setRequestHeader("Content-Type", "application/json");
      xhr.send(body);
      if (xhr.status < 200 || xhr.status >= 300) {
        tugDevLogStore.warn("settings", "PUT cardState (sync) rejected", {
          cardId,
          status: xhr.status,
        });
        return Promise.resolve(false);
      }
      return Promise.resolve(true);
    } catch (err) {
      tugDevLogStore.warn("settings", "PUT cardState (sync) failed", {
        cardId,
        error: String(err),
      });
      return Promise.resolve(false);
    }
  }

  return fetch(url, {
    method: "PUT",
    headers: { "Content-Type": "application/json" },
    body,
    keepalive: options?.keepalive,
  })
    .then((response) => {
      if (!response.ok) {
        tugDevLogStore.warn("settings", "PUT cardState rejected", {
          cardId,
          status: response.status,
        });
        return false;
      }
      return true;
    })
    .catch((err) => {
      tugDevLogStore.warn("settings", "PUT cardState failed", {
        cardId,
        error: String(err),
      });
      return false;
    });
}

/**
 * Persist whether `cardId`'s close asks on the word of an evicted page: PUT
 * while it does, DELETE once it does not. One card's writes go in the order
 * they were asked, each after the last has landed, so a late PUT never
 * outlives the DELETE that followed it. Settles once this write has landed
 * (`true`) or failed (`false`, logged): it never rejects.
 */
export function putGuardWord(cardId: string, asks: boolean): Promise<boolean> {
  const write = (guardWordWrites.get(cardId) ?? Promise.resolve()).then(() => writeGuardWord(cardId, asks));
  guardWordWrites.set(cardId, write);
  void write.then(() => {
    if (guardWordWrites.get(cardId) === write) guardWordWrites.delete(cardId);
  });
  return write;
}

/** Each card's last guard-word write, which its next one waits on. */
const guardWordWrites = new Map<string, Promise<boolean>>();

function writeGuardWord(cardId: string, asks: boolean): Promise<boolean> {
  const url = `/api/defaults/${GUARD_ASKS_DOMAIN}/${encodeURIComponent(cardId)}`;
  const request: RequestInit = asks
    ? { method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ kind: "json", value: true }) }
    : { method: "DELETE" };
  return fetch(url, request)
    .then((response) => {
      if (!response.ok) console.warn(`[settings] ${request.method} guard word failed for`, cardId, response.status);
      return response.ok;
    })
    .catch((err) => {
      console.warn(`[settings] ${request.method} guard word failed for`, cardId, err);
      return false;
    });
}

/** The cards whose persisted word says their close asks, from the TugbankClient cache. */
export function readGuardWords(client: TugbankClient): string[] {
  const domain = client.readDomain(GUARD_ASKS_DOMAIN);
  if (!domain) return [];
  return Object.entries(domain)
    .filter(([, entry]) => (entry as TaggedValue).kind === "json" && (entry as TaggedValue).value === true)
    .map(([cardId]) => cardId);
}

/**
 * Card-keyed defaults domains — one entry per card id, written as a card
 * gains state and never removed by the close path. All accumulate the same
 * way, so all get the same orphan sweep at startup.
 */
export const CARD_KEYED_DOMAINS: readonly string[] = [
  CARDSTATE_DOMAIN,
  GUARD_ASKS_DOMAIN,
  PERMISSION_MODE_DOMAIN,
  MODEL_DOMAIN,
  // Every other engine's per-card model, effort and mode, beside Claude's.
  // Effort's domain is spelled here because `lib/effort` reaches this module
  // back through the model catalog; it is `EFFORT_DOMAIN`.
  ...SUFFIXED_ENGINES.flatMap((engine) => [
    engineDomain(PERMISSION_MODE_DOMAIN, engine),
    engineDomain(MODEL_DOMAIN, engine),
    engineDomain("dev.effort", engine),
  ]),
  CARD_ENGINE_DOMAIN,
  PLAN_REVIEW_LAST_DOMAIN,
  // The per-card view settings, one domain per card kind. They accumulate
  // exactly like the others — a card that was tuned once and closed leaves
  // its blob behind — so they belong in the same sweep.
  TEXT_CARD_DOMAIN,
  IMAGE_CARD_DOMAIN,
  PDF_CARD_DOMAIN,
];

/** DELETE a single defaults entry from tugbank. Fire-and-forget. */
export function deleteDefault(domain: string, key: string): Promise<void> {
  const url = `/api/defaults/${domain}/${encodeURIComponent(key)}`;
  return fetch(url, { method: "DELETE" })
    .then(() => {})
    .catch((err) => {
      console.warn("[settings] DELETE failed for", domain, key, err);
    });
}

/**
 * Delete durable per-card defaults for cards no longer present in the deck.
 * Run once at startup after the deck mounts: a card's close path flushes its
 * last bag / permission mode / model to tugbank but never removes them, so
 * without this sweep each {@link CARD_KEYED_DOMAINS} domain grows unbounded
 * across the app's life — the leak that bloated the store to 18 MB and
 * stalled the boot-time DEFAULTS frame. Reads each domain's keys from the
 * (already-populated) TugbankClient cache and DELETEs any card id not live.
 * Fire-and-forget; a failed delete just lingers until the next boot.
 */
export function pruneOrphanedCardDefaults(
  client: TugbankClient,
  liveCardIds: Set<string>,
): void {
  for (const domain of CARD_KEYED_DOMAINS) {
    const entries = client.readDomain(domain);
    if (entries === undefined) continue;
    for (const cardId of Object.keys(entries)) {
      if (!liveCardIds.has(cardId)) {
        void deleteDefault(domain, cardId);
      }
    }
  }
}

/**
 * Session-keyed durable domains ([P07]): the `/btw` history and the
 * staged-context queue survive an app relaunch keyed by `tug_session_id`
 * (preserved across relaunch by the F1 fresh-spawn fix). The values are small
 * JSON blobs (capped per session), read from the TugbankClient cache at store
 * construction. Entries for evicted sessions age with the ledger — a future
 * sweep can prune them by live session id, mirroring `pruneOrphanedCardDefaults`.
 */
export const SIDE_QUESTIONS_DOMAIN = "dev.tugapp.side-questions";
export const PENDING_CONTEXT_DOMAIN = "dev.tugapp.pending-context";

/** PUT a session's `/btw` history to tugbank (fire-and-forget). */
export function putSideQuestionHistory(sessionId: string, history: unknown): void {
  const url = `/api/defaults/${SIDE_QUESTIONS_DOMAIN}/${encodeURIComponent(sessionId)}`;
  fetch(url, {
    method: "PUT",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ kind: "json", value: history }),
  })
    .then(() => {})
    .catch((err) => {
      console.warn("[settings] PUT side-questions failed for", sessionId, err);
    });
}

/** PUT a session's staged-context queue + VISIBILITY to tugbank (fire-and-forget). */
export function putPendingContext(sessionId: string, state: unknown): void {
  const url = `/api/defaults/${PENDING_CONTEXT_DOMAIN}/${encodeURIComponent(sessionId)}`;
  fetch(url, {
    method: "PUT",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ kind: "json", value: state }),
  })
    .then(() => {})
    .catch((err) => {
      console.warn("[settings] PUT pending-context failed for", sessionId, err);
    });
}

// ── Editor settings ─────────────────────────────────────────────────────────

/** Editor settings shape stored in tugbank. */
export interface EditorSettings {
  fontId: string;
  fontSize: number;
  /** Whether the editor wraps long lines. Defaults to false on the
   *  substrate; opt-in via the editor settings sheet. */
  lineWrap: boolean;
  /** Whether the editor renders the line-numbers gutter. */
  lineNumbers: boolean;
  /** Auto-expand tabs: the Tab key inserts `tabSize` spaces rather than
   *  a literal tab. */
  softTabs: boolean;
  /** Spaces per tab — the indent unit width, and the render width of a
   *  literal tab already in the buffer. */
  tabSize: number;
  /** Whether the editor highlights the gutter cell of the line containing
   *  the cursor. Independent of `lineNumbers`. */
  highlightActiveLineGutter: boolean;
  /** Main Return-key submit policy. `"newline"` (default) → Return
   *  inserts a newline, Shift+Return submits; `"submit"` → the inverse. */
  returnKeyAction: "submit" | "newline";
  /** Numpad-Enter submit policy, independent of the Return key.
   *  `"submit"` (default) → Enter submits, Shift+Enter inserts a newline;
   *  `"newline"` → the inverse. */
  numpadEnterAction: "submit" | "newline";
}

/**
 * Read editor settings from the TugbankClient cache.
 */
export function readEditorSettings(client: TugbankClient): EditorSettings | null {
  const entry = client.get("dev.tugapp.editor", "settings");
  if (entry && entry.kind === "json" && entry.value !== undefined) {
    return entry.value as EditorSettings;
  }
  return null;
}

/**
 * PUT editor settings to tugbank (fire-and-forget).
 */
export function putEditorSettings(settings: EditorSettings): void {
  fetch("/api/defaults/dev.tugapp.editor/settings", {
    method: "PUT",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ kind: "json", value: settings }),
  }).catch((err) => {
    console.warn("[settings] PUT editorSettings failed:", err);
  });
}

/**
 * GET editor settings from tugbank (HTTP, for use without TugbankClient).
 */
export async function getEditorSettings(): Promise<EditorSettings | null> {
  try {
    const response = await fetch("/api/defaults/dev.tugapp.editor/settings");
    if (response.status === 404) return null;
    const tagged = await response.json() as { kind: string; value: unknown };
    if (tagged.kind === "json" && tagged.value !== undefined) {
      return tagged.value as EditorSettings;
    }
    return null;
  } catch {
    return null;
  }
}

// ── Text Card defaults ─────────────────────────────────────────────────────

/**
 * Read the deck-wide Text Card defaults from the TugbankClient cache.
 * The raw blob is narrowed by `parseTextCardSettings`; this just
 * fetches the tagged value's `value` (or null when unset).
 */
export function readTextCardDefaults(client: TugbankClient): unknown {
  const entry = client.get("dev.tugapp.text-card", "settings");
  if (entry && entry.kind === "json" && entry.value !== undefined) {
    return entry.value;
  }
  return null;
}

/**
 * PUT the deck-wide defaults for one card kind (fire-and-forget). A newly
 * opened card of that kind adopts these when it has nothing of its own; see
 * `use-card-settings.ts`.
 */
export function putCardSettingsDefaults(
  domain: string,
  key: string,
  defaults: unknown,
): void {
  const url = `/api/defaults/${domain}/${encodeURIComponent(key)}`;
  fetch(url, {
    method: "PUT",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ kind: "json", value: defaults }),
  }).catch((err) => {
    console.warn(`[settings] PUT card defaults failed for ${domain}:`, err);
  });
}

/**
 * PUT one card's per-card view settings to tugbank (fire-and-forget), keyed
 * by cardId under that kind's domain.
 */
export function putCardSettings(
  domain: string,
  cardId: string,
  settings: unknown,
): void {
  const url = `/api/defaults/${domain}/${encodeURIComponent(cardId)}`;
  fetch(url, {
    method: "PUT",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ kind: "json", value: settings }),
  }).catch((err) => {
    console.warn(`[settings] PUT card settings failed for ${cardId}:`, err);
  });
}

/** PUT the deck-wide Text Card defaults. */
export function putTextCardDefaults(defaults: unknown): void {
  putCardSettingsDefaults("dev.tugapp.text-card", "settings", defaults);
}

/** PUT one Text card's per-card editor settings. */
export function putTextCardCardSettings(cardId: string, settings: unknown): void {
  putCardSettings(TEXT_CARD_DOMAIN, cardId, settings);
}

// ── Transcript settings ─────────────────────────────────────────────────────

/**
 * Transcript-settings shape stored in tugbank. Presentation knobs for
 * the Session card's transcript pane (top pane, distinct from the editor
 * pane below it):
 *
 *   - `magnification`: the Settings sheet's Magnification slider value
 *     (1 = 100%). Implemented as CSS `zoom` on the transcript root —
 *     it scales the whole transcript subtree (text, code, atoms, icons)
 *     uniformly via layout zoom, scoped to this card's transcript and
 *     leaving the surrounding chrome at 1×. Distinct from View › Zoom
 *     In / Out, a transform on the whole deck root, which scales the
 *     entire window; the two compose.
 */
export interface TranscriptSettings {
  magnification: number;
}

/**
 * PUT transcript settings to tugbank (fire-and-forget).
 */
export function putTranscriptSettings(settings: TranscriptSettings): void {
  fetch("/api/defaults/dev.tugapp.transcript/settings", {
    method: "PUT",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ kind: "json", value: settings }),
  }).catch((err) => {
    console.warn("[settings] PUT transcriptSettings failed:", err);
  });
}

// ── Default permission mode ─────────────────────────────────────────────────

/**
 * PUT the global default permission mode to tugbank (fire-and-forget). The
 * value is a bare mode string (e.g. `"plan"`) under
 * `dev.tugapp.permission-mode/default`. New cards adopt it on mount; see
 * `resolveSeedPermissionMode` and `use-permission-mode.ts`.
 */
export function putDefaultPermissionMode(mode: string, key = "default"): void {
  fetch(`/api/defaults/dev.tugapp.permission-mode/${key}`, {
    method: "PUT",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ kind: "string", value: mode }),
  }).catch((err) => {
    console.warn("[settings] PUT defaultPermissionMode failed:", err);
  });
}

// ── Default effort ──────────────────────────────────────────────────────────

/**
 * PUT the global default effort level to tugbank (fire-and-forget). The value
 * is a bare level string (e.g. `"high"`) under `dev.tugapp.effort/default`.
 * New cards adopt it on mount; see `resolveSeedEffort` and `use-effort.ts`.
 */
export function putDefaultEffort(level: string, key = "default"): void {
  fetch(`/api/defaults/dev.tugapp.effort/${key}`, {
    method: "PUT",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ kind: "string", value: level }),
  }).catch((err) => {
    console.warn("[settings] PUT defaultEffort failed:", err);
  });
}

// ── Live model catalog ──────────────────────────────────────────────────────

/**
 * PUT the live model catalog to tugbank (fire-and-forget). The value is the
 * `session_capabilities.models` array claude reported on its most recent
 * `initialize` handshake, under `dev.tugapp.models/catalog`. This is the
 * always-current source the picker fallback and the Settings default dropdown
 * read so a resumed / session-less / just-launched card never shows a stale
 * hand-maintained list. See `model-catalog.ts`.
 */
export function putModelCatalog(models: unknown, key = "catalog"): void {
  fetch(`/api/defaults/dev.tugapp.models/${key}`, {
    method: "PUT",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ kind: "json", value: models }),
  }).catch((err) => {
    console.warn("[settings] PUT modelCatalog failed:", err);
  });
}

// ── Default model ───────────────────────────────────────────────────────────

/**
 * PUT the global default model selector to tugbank (fire-and-forget). The value
 * is a bare selector string (`"default"` / `"sonnet"` / `"haiku"`) under
 * `dev.tugapp.model/default`. New cards adopt it on mount; see
 * `resolveSeedModel` and `use-model.ts`. `"default"` means the account default
 * (no forced model).
 */
export function putDefaultModel(selector: string, key = "default"): void {
  fetch(`/api/defaults/dev.tugapp.model/${key}`, {
    method: "PUT",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ kind: "string", value: selector }),
  }).catch((err) => {
    console.warn("[settings] PUT defaultModel failed:", err);
  });
}

// ── Find options ────────────────────────────────────────────────────────────

/**
 * Read the deck-wide Find option toggles (Case sensitive / Entire word / Grep)
 * from the TugbankClient cache. Stored under `dev.tugapp.find` / `options`
 * (Value::Json). Returns null when unset or malformed, so a fresh session falls
 * back to `DEFAULT_FIND_OPTIONS`. The three fields are validated individually —
 * a partial or corrupted blob (e.g. a future renamed key) contributes only the
 * booleans it actually carries, defaulting the rest to `false`.
 */
export function readFindOptions(client: TugbankClient): FindOptions | null {
  const entry = client.get("dev.tugapp.find", "options");
  if (!entry || entry.kind !== "json" || entry.value === undefined) {
    return null;
  }
  const raw = entry.value as Partial<Record<keyof FindOptions, unknown>> | null;
  if (!raw || typeof raw !== "object") return null;
  return {
    caseSensitive: raw.caseSensitive === true,
    wholeWord: raw.wholeWord === true,
    grep: raw.grep === true,
  };
}

/**
 * PUT the deck-wide Find option toggles to tugbank (fire-and-forget). New Find
 * sessions adopt these on construction (see `session-card`'s `findSession` seed) so
 * a toggle survives a card reload.
 */
export function putFindOptions(options: FindOptions): void {
  fetch("/api/defaults/dev.tugapp.find/options", {
    method: "PUT",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ kind: "json", value: options }),
  }).catch((err) => {
    console.warn("[settings] PUT findOptions failed:", err);
  });
}

/**
 * Read the deck-wide remembered Find replacement from the TugbankClient cache.
 * Stored under `dev.tugapp.find` / `replacement` (Value::String) beside the
 * option toggles, so a re-summoned replace row arrives with the last text the
 * user replaced with. Returns `""` when unset or malformed.
 */
export function readFindReplacement(client: TugbankClient): string {
  const entry = client.get("dev.tugapp.find", "replacement");
  if (entry && entry.kind === "string" && typeof entry.value === "string") {
    return entry.value;
  }
  return "";
}

/** Trailing quiet window before a typed replacement is written. */
const FIND_REPLACEMENT_PUT_DELAY_MS = 400;
let findReplacementPutTimer: ReturnType<typeof setTimeout> | null = null;
/** The replacement the pending timer will write; `null` when none is waiting. */
let findReplacementPending: string | null = null;
const FIND_REPLACEMENT_URL = "/api/defaults/dev.tugapp.find/replacement";

function findReplacementBody(replacement: string): string {
  return JSON.stringify({ kind: "string", value: replacement });
}

/**
 * PUT the remembered Find replacement to tugbank (fire-and-forget). The text
 * mirrors on every keystroke, so the write waits for a quiet moment and sends
 * only the last value rather than one request per character.
 */
export function putFindReplacement(replacement: string): void {
  if (findReplacementPutTimer !== null) clearTimeout(findReplacementPutTimer);
  findReplacementPending = replacement;
  findReplacementPutTimer = setTimeout(() => {
    findReplacementPutTimer = null;
    findReplacementPending = null;
    fetch(FIND_REPLACEMENT_URL, {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: findReplacementBody(replacement),
    }).catch((err) => {
      console.warn("[settings] PUT findReplacement failed:", err);
    });
  }, FIND_REPLACEMENT_PUT_DELAY_MS);
}

/**
 * Write a replacement still waiting out its quiet window, now and
 * synchronously, and cancel the timer. The teardown core calls it, because a
 * replacement typed just before a quit would otherwise die with the page
 * before its timer fired. A no-op when nothing is waiting. [L23]
 */
export function flushFindReplacementSync(): void {
  if (findReplacementPutTimer === null || findReplacementPending === null) return;
  clearTimeout(findReplacementPutTimer);
  findReplacementPutTimer = null;
  const replacement = findReplacementPending;
  findReplacementPending = null;
  try {
    const xhr = new XMLHttpRequest();
    xhr.open("PUT", FIND_REPLACEMENT_URL, false);
    xhr.setRequestHeader("Content-Type", "application/json");
    xhr.send(findReplacementBody(replacement));
  } catch (err) {
    console.warn("[settings] sync PUT findReplacement failed:", err);
  }
}

// ── Dev recent projects ────────────────────────────────────────────────────

/** Maximum number of recent-project paths retained in the quick-pick list. */
export const SESSION_RECENT_PROJECTS_MAX = 5;

/**
 * Read the session-card recent-projects list from the TugbankClient cache.
 *
 * Domain: `dev.tugapp.dev`, key: `recent-projects`.
 * Value shape: `{ paths: string[] }`. Returns `[]` if unset or malformed.
 *
 * The list is keyed by the user-typed project path — the same identifier
 * the picker displays, submits on `spawn_session`, and uses to key the
 * `session-id-by-workspace` map. Session bookkeeping uses a single
 * identifier so every consumer (recents, session-id map, bind
 * payload, tugcode's persistence) reads and writes the same string.
 */
export function readSessionRecentProjects(client: TugbankClient): string[] {
  const entry = client.get("dev.tugapp.dev", "recent-projects");
  if (!entry || entry.kind !== "json" || entry.value === undefined) {
    return [];
  }
  const raw = entry.value as { paths?: unknown } | null;
  if (!raw || typeof raw !== "object" || !Array.isArray(raw.paths)) {
    return [];
  }
  return raw.paths.filter((p): p is string => typeof p === "string" && p.length > 0);
}

/**
 * PUT the session-card recent-projects list to tugbank (fire-and-forget).
 * Callers are responsible for dedup + capping; the helper writes the list
 * verbatim.
 */
export function putSessionRecentProjects(paths: string[]): void {
  fetch("/api/defaults/dev.tugapp.dev/recent-projects", {
    method: "PUT",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ kind: "json", value: { paths } }),
  }).catch((err) => {
    console.warn("[settings] PUT recent-projects failed:", err);
  });
}

/**
 * Record `projectDir` as the most recent project — the bind-success write.
 *
 * The recents are a persisted list of paths, so each goes through the
 * server's canonicalization gateway first ([L29]): the stored spelling is the
 * server's canonical one, and an entry already in the list under another
 * spelling of the same directory is that directory, so it is replaced rather
 * than kept beside it. A project reached through a symlink and its target is
 * then one recent, not two. A path the gateway won't resolve is not stored —
 * a refusal, logged — rather than stored raw.
 */
export async function recordSessionRecentProject(
  client: TugbankClient,
  projectDir: string,
): Promise<void> {
  const before = readSessionRecentProjects(client);
  const { canonical } = await probeDirs([projectDir, ...before]);
  const key = canonical[projectDir];
  if (key === undefined) {
    tugDevLogStore.warn("settings", "recent project not canonical", { path: projectDir });
    return;
  }
  // Re-read after the round trip: another write may have landed meanwhile. An
  // entry the probe did not cover stands for itself.
  const current = readSessionRecentProjects(client);
  const identity = (p: string): string => canonical[p] ?? p;
  const next = [key, ...current.filter((p) => identity(p) !== key)].slice(
    0,
    SESSION_RECENT_PROJECTS_MAX,
  );
  if (next.length === current.length && next.every((p, i) => p === current[i])) return;
  putSessionRecentProjects(next);
}
