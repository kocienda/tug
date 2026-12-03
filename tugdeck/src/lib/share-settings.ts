/**
 * share-settings.ts — what Share Turns used last, kept app-wide.
 *
 * The Include choice, the format and the action a share was made with are
 * remembered beyond the card, so a share started from any card, after any
 * launch, opens on the settings used last. A machine that has never shared
 * starts from Response only, PDF and Copy ({@link DEFAULT_SHARE_SETTINGS}).
 *
 * Persisted deck-wide through tugbank defaults
 * (`/api/defaults/dev.tugapp.share/<key>`, [D07]), never in local storage.
 * The store reads and writes through a {@link ShareSettingsPort}, so it can be
 * driven over memory in a test; {@link tugbankShareSettings} is the real one.
 * A stored value the build no longer knows reads as never set.
 *
 * @module lib/share-settings
 */

import { getTugbankClient } from "./tugbank-singleton";
import type { TaggedValue } from "./tugbank-client";
import type { ShareFormat, ShareToolMode } from "./share-turns";
import type { ShareAction } from "./share-turns-store";

/** The three settings a share remembers. */
export interface ShareSettings {
  toolMode: ShareToolMode;
  format: ShareFormat;
  action: ShareAction;
}

/** Where a machine that has never shared starts. */
export const DEFAULT_SHARE_SETTINGS: ShareSettings = {
  toolMode: "response",
  format: "pdf",
  action: "copy",
};

export const SHARE_SETTINGS_DOMAIN = "dev.tugapp.share";

/** Each setting's tugbank key. */
export const SHARE_SETTINGS_KEYS: Readonly<Record<keyof ShareSettings, string>> = {
  toolMode: "include",
  format: "format",
  action: "action",
};

const VALUES: Readonly<Record<keyof ShareSettings, ReadonlyArray<string>>> = {
  toolMode: ["response", "summaries", "full"],
  format: ["pdf", "png", "markdown", "rtf"],
  action: ["preview", "copy", "save", "share"],
};

/** Reads and writes the remembered settings. */
export interface ShareSettingsPort {
  read(): ShareSettings;
  write<K extends keyof ShareSettings>(key: K, value: ShareSettings[K]): void;
}

/**
 * The settings `entries` hold, by setting: each the stored value when it is
 * one this build knows, the default otherwise.
 */
export function parseShareSettings(
  entries: Partial<Record<keyof ShareSettings, TaggedValue | undefined>>,
): ShareSettings {
  const pick = <K extends keyof ShareSettings>(key: K): ShareSettings[K] => {
    const value = entries[key]?.value;
    return typeof value === "string" && VALUES[key].includes(value)
      ? (value as ShareSettings[K])
      : DEFAULT_SHARE_SETTINGS[key];
  };
  return { toolMode: pick("toolMode"), format: pick("format"), action: pick("action") };
}

/** The real port: the tugbank cache for reads, an optimistic local write plus a PUT for writes. */
export const tugbankShareSettings: ShareSettingsPort = {
  read(): ShareSettings {
    const client = getTugbankClient();
    if (client === null) return DEFAULT_SHARE_SETTINGS;
    return parseShareSettings({
      toolMode: client.get(SHARE_SETTINGS_DOMAIN, SHARE_SETTINGS_KEYS.toolMode),
      format: client.get(SHARE_SETTINGS_DOMAIN, SHARE_SETTINGS_KEYS.format),
      action: client.get(SHARE_SETTINGS_DOMAIN, SHARE_SETTINGS_KEYS.action),
    });
  },
  write(key, value): void {
    const client = getTugbankClient();
    if (client === null) return;
    const tugbankKey = SHARE_SETTINGS_KEYS[key];
    client.setLocalValue(SHARE_SETTINGS_DOMAIN, tugbankKey, { kind: "string", value });
    fetch(`/api/defaults/${SHARE_SETTINGS_DOMAIN}/${tugbankKey}`, {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ kind: "string", value }),
    }).catch((err) => {
      console.warn("[share-settings] PUT failed:", err);
    });
  },
};

/** A port over memory: what a test drives the store with. */
export function memoryShareSettings(initial: Partial<ShareSettings> = {}): ShareSettingsPort & {
  current: ShareSettings;
} {
  const port = {
    current: { ...DEFAULT_SHARE_SETTINGS, ...initial },
    read(): ShareSettings {
      return { ...port.current };
    },
    write<K extends keyof ShareSettings>(key: K, value: ShareSettings[K]): void {
      port.current = { ...port.current, [key]: value };
    },
  };
  return port;
}
