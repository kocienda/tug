/**
 * What the Mac app reports for Settings → Diagnostics, and the buttons it
 * answers.
 *
 * Three rows of the section only show state — the WebKit feature override,
 * the update feed override and the test harness — and the state is the
 * host's: it read the environment at launch. One row, Capture frames, is a
 * button the host carries out. Neither can be read from the switch, so the
 * host writes its report once per launch into its own tugbank domain,
 * {@link DIAGNOSTICS_HOST_DOMAIN} (`tugapp/Sources/Diagnostics.swift`): each
 * state row's sentence under the tool's id, and `capture-frames` true when the
 * host carries the button out. Every page reads it like any setting ([L02]),
 * so a Settings card in a body page sees what the shell would.
 *
 * Until the host reports — a page in a plain browser has none — a state row
 * reads as not reported and a host button is not offered: the section never
 * claims a state nobody told it. The domain is a report and never a switch;
 * nothing gates on it.
 *
 * @module lib/diagnostics-host-report
 */

import { hostAvailable, postToHost } from "@/host/channel";
import { captureFramesToHost } from "@/host/declarations/services";
import type { TaggedValue } from "./tugbank-client";
import { useTugbankValue } from "./use-tugbank-value";

/** The tugbank domain the host writes its report into. */
export const DIAGNOSTICS_HOST_DOMAIN = "dev.tugapp.diagnostics-host";

/** The host-carried button. */
export const CAPTURE_FRAMES_TOOL = "capture-frames";

/** A sentence the host wrote, or `null`. */
export function parseReportSentence(entry: TaggedValue | undefined): string | null {
  return entry?.kind === "string" && typeof entry.value === "string" && entry.value !== ""
    ? entry.value
    : null;
}

/** Whether the host said it carries a button out. */
export function parseReportButton(entry: TaggedValue | undefined): boolean {
  return entry?.kind === "bool" && entry.value === true;
}

/** The state row's sentence for `tool`, or `null` until the host reports. */
export function useDiagnosticsHostState(tool: string): string | null {
  return useTugbankValue(DIAGNOSTICS_HOST_DOMAIN, tool, parseReportSentence, null);
}

/** Whether the host offers `tool`'s button. */
export function useDiagnosticsHostButton(tool: string): boolean {
  return useTugbankValue(DIAGNOSTICS_HOST_DOMAIN, tool, parseReportButton, false);
}

/**
 * Press a host-carried button; false when there is no host to ask. The host
 * refuses it while Diagnostics is off, so the section offers it only then.
 */
export function pressHostButton(tool: string): boolean {
  if (tool !== CAPTURE_FRAMES_TOOL || !hostAvailable(captureFramesToHost)) return false;
  postToHost(captureFramesToHost, {});
  return true;
}
