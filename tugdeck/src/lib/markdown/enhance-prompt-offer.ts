/**
 * `enhance-prompt-offer` — the frame a `tugprompt` fence wears.
 *
 * A `tugprompt` fence is a prompt the model wrote for the user to give to a
 * session. It is not code to read, so it does not wear the code-fence
 * chrome: its frame has an accent rail, a strip naming it a prompt (with the
 * project it runs in, when the fence names one) and its controls, and under
 * the strip the prompt itself, reflowed and rendered as prose. Nothing is
 * clipped and nothing is monospace that the prompt did not put in code.
 *
 * The fence stays a `<pre><code class="language-tugprompt">` in the DOM,
 * hidden inside the frame. That is what lets every reader of a fence go on
 * reading this one: the selection serializer and Find find its text where
 * they always do, and a copy of the transcript writes the fence (under a
 * plain language), not the prose drawn from it.
 *
 * The project rides the `<code>` as `data-tug-project`, stamped by the
 * `tugprompt` block transformer from the fence's opening line, because the
 * markdown renderer keeps only an info string's first word.
 *
 * Every way out of the frame sends the prompt through {@link reflowPrompt}:
 * Copy here, and Use here, Run and Edit first once a surface adopts the
 * frame. A frame as built can only be copied; its other controls are built
 * disabled and hidden by CSS until a surface that has a composer and can
 * start a session adopts it with
 * {@link syncPromptOfferFrame}, and reads a press with
 * {@link promptOfferPress}.
 *
 * Built by {@link enhanceFencedCode} on every pass over a block, so a
 * streaming delta's `innerHTML` rewrite and the windowing engine's rebuild
 * both arrive at the same frame. It holds no state.
 *
 * Laws: [L06] appearance via DOM and CSS, not React state.
 *
 * @module lib/markdown/enhance-prompt-offer
 */

import "./enhance-prompt-offer.css";

import { buildCopyButton, buildIcon, type IconChild } from "./enhance-block-chrome";
import { parseMarkdownToSanitizedBlocks } from "./parse-markdown-to-sanitized-blocks";
import { PROMPT_OFFER_LANG, PROMPT_PROJECT_ATTR } from "./block-transformers/tugprompt";
import { reflowPrompt } from "@/lib/prompt-offer-text";
import { buildPressable } from "@/lib/pressable-dom";

export { PROMPT_OFFER_LANG };

/** Whether a fence's language declares a prompt offer. */
export function isPromptOfferLang(lang: string | null): boolean {
  return lang !== null && lang.toLowerCase() === PROMPT_OFFER_LANG;
}

/** The class of a prompt offer's frame; an enhanced offer's `<pre>` sits inside one. */
export const PROMPT_OFFER_CLASS = "tugx-md-prompt";

/** The class of the strip across the frame's top: its name, project and controls. */
export const PROMPT_OFFER_STRIP_CLASS = "tugx-md-prompt-strip";

/** The class of the prompt drawn as prose. Its text is the frame's, never
 *  the fence's, so the selection serializer reads past it. */
export const PROMPT_OFFER_BODY_CLASS = "tugx-md-prompt-body";

/** The class of the Run control: start a session and send the prompt. */
export const PROMPT_OFFER_RUN_CLASS = "tugx-md-prompt-run";

/** The class of the Edit first control: start a session with the prompt
 *  in its composer, unsent. */
export const PROMPT_OFFER_EDIT_CLASS = "tugx-md-prompt-edit";

/** The class of the Use here control: put the prompt in the composer of the
 *  card the offer is in, unsent — the prompt for this session to take next,
 *  as after a compaction. */
export const PROMPT_OFFER_HERE_CLASS = "tugx-md-prompt-here";

/** Every control that waits for a surface to adopt the frame. */
const ADOPTED_CONTROL_CLASSES = [PROMPT_OFFER_HERE_CLASS, PROMPT_OFFER_EDIT_CLASS, PROMPT_OFFER_RUN_CLASS] as const;

/** Lucide `Play` icon (24×24 viewBox) — Run. */
const RUN_ICON: ReadonlyArray<IconChild> = [
  { tag: "polygon", attrs: { points: "6 3 20 12 6 21 6 3" } },
];

/** Lucide `SquarePen` icon (24×24 viewBox) — Edit first. */
const EDIT_ICON: ReadonlyArray<IconChild> = [
  { tag: "path", attrs: { d: "M12 3H5a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2v-7" } },
  {
    tag: "path",
    attrs: { d: "M18.375 2.625a1 1 0 0 1 3 3l-9.013 9.014a2 2 0 0 1-.853.505l-2.873.84a.5.5 0 0 1-.62-.62l.84-2.873a2 2 0 0 1 .506-.852z" },
  },
];

/** Lucide `ArrowDownToLine` icon (24×24 viewBox) — Use here: down into the
 *  composer below. */
const HERE_ICON: ReadonlyArray<IconChild> = [
  { tag: "path", attrs: { d: "M12 17V3" } },
  { tag: "path", attrs: { d: "m6 11 6 6 6-6" } },
  { tag: "path", attrs: { d: "M19 21H5" } },
];

/** Build a control that waits for a surface to adopt the frame. */
function buildOfferButton(className: string, label: string, icon: ReadonlyArray<IconChild>): HTMLButtonElement {
  const button = buildPressable({ className: `tugx-md-chrome-btn ${className}` });
  button.setAttribute("aria-label", label);
  button.title = label;
  button.disabled = true;
  button.appendChild(buildIcon(icon, `${className}-icon`, "default"));
  return button;
}

/** The prompt as the fence holds it, without the newline the fence's
 *  closing line leaves behind. */
function fenceText(codeEl: HTMLElement): string {
  return (codeEl.textContent ?? "").replace(/\n+$/, "");
}

/**
 * The prompt's prose: the reflowed text rendered as markdown, through the
 * same parser and sanitizer every message's text goes through. With no
 * parser to hand (the WASM module not yet loaded), the text is drawn as one
 * paragraph per blank-line-separated run, which is still prose.
 */
function drawBody(body: HTMLElement, text: string): void {
  try {
    body.innerHTML = parseMarkdownToSanitizedBlocks(text)
      .map((block) => block.html)
      .join("");
    return;
  } catch {
    // Fall through to plain paragraphs.
  }
  body.replaceChildren();
  for (const para of text.split(/\n{2,}/)) {
    if (para.trim() === "") continue;
    const p = document.createElement("p");
    p.textContent = para;
    body.appendChild(p);
  }
}

/**
 * Wrap a prompt offer's `<pre>` in its frame and return the frame. The
 * caller has established that the `<pre>` is not already inside one.
 */
export function buildPromptOfferFrame(pre: HTMLElement, codeEl: HTMLElement): HTMLDivElement {
  const frame = document.createElement("div");
  frame.className = PROMPT_OFFER_CLASS;

  const strip = document.createElement("div");
  strip.className = PROMPT_OFFER_STRIP_CLASS;

  const name = document.createElement("span");
  name.className = "tugx-md-prompt-name";
  name.textContent = "Prompt";
  strip.appendChild(name);

  const project = codeEl.getAttribute(PROMPT_PROJECT_ATTR);
  if (project !== null && project !== "") {
    frame.dataset.project = project;
    // An inline `<code>`, so the annotation pass rules the path as the
    // directory atom a backticked path in prose becomes.
    const chip = document.createElement("span");
    chip.className = "tugx-md-prompt-project";
    const code = document.createElement("code");
    code.textContent = project;
    chip.appendChild(code);
    strip.appendChild(chip);
  }

  const actions = document.createElement("span");
  actions.className = "tugx-md-chrome-actions tugx-md-prompt-actions";
  actions.appendChild(buildOfferButton(PROMPT_OFFER_HERE_CLASS, "Use here: put in this session's prompt", HERE_ICON));
  actions.appendChild(buildOfferButton(PROMPT_OFFER_EDIT_CLASS, "Edit first in a new session", EDIT_ICON));
  actions.appendChild(buildCopyButton(() => reflowPrompt(fenceText(codeEl)), "Copy prompt"));
  actions.appendChild(buildOfferButton(PROMPT_OFFER_RUN_CLASS, "Run in a new session", RUN_ICON));
  strip.appendChild(actions);

  const body = document.createElement("div");
  body.className = PROMPT_OFFER_BODY_CLASS;
  drawBody(body, reflowPrompt(fenceText(codeEl)));

  pre.hidden = true;
  // The frame takes the `<pre>`'s slot first, then the `<pre>` moves into
  // it, so the document never briefly loses the block.
  pre.replaceWith(frame);
  frame.appendChild(pre);
  frame.appendChild(strip);
  frame.appendChild(body);
  return frame;
}

/** Every prompt offer's frame in a container, in document order. */
export function promptOfferFrames(container: HTMLElement): HTMLElement[] {
  return Array.from(container.querySelectorAll<HTMLElement>(`.${PROMPT_OFFER_CLASS}`));
}

/** The prompt a frame would send: its fence's text, reflowed. */
export function promptOfferText(frame: HTMLElement): string {
  const codeEl = frame.querySelector<HTMLElement>(":scope > pre > code");
  return codeEl === null ? "" : reflowPrompt(fenceText(codeEl));
}

/** The project a frame's fence names, or `null` when it names none. */
export function promptOfferProject(frame: HTMLElement): string | null {
  const project = frame.dataset.project;
  return project === undefined || project === "" ? null : project;
}

/**
 * Adopt a frame: show Use here, Run and Edit first, and enable them when `canRun`,
 * which is whether the prompt is final (its turn has finished, so the text
 * can no longer change under the press). Idempotent; writes nothing that is
 * already so.
 */
export function syncPromptOfferFrame(frame: HTMLElement, canRun: boolean): void {
  if (frame.dataset.runnable === undefined) frame.dataset.runnable = "";
  for (const cls of ADOPTED_CONTROL_CLASSES) {
    const button = frame.querySelector<HTMLButtonElement>(`.${cls}`);
    if (button !== null && button.disabled === canRun) button.disabled = !canRun;
  }
}

/**
 * Which control was pressed: `run` sends the prompt as a new session's first
 * turn, `edit` leaves it in a new session's composer, unsent, and `here`
 * puts it in the composer of the card the offer is in, unsent.
 */
export type PromptOfferAction = "run" | "edit" | "here";

/** What a press on a prompt offer's Use here, Run or Edit first asks for. */
export interface PromptOfferPress {
  /** The prompt, reflowed. */
  prompt: string;
  /** The project the fence names, or `null` for the card's own. A `here`
   *  press stays in the card's own session whatever the fence names. */
  project: string | null;
  action: PromptOfferAction;
}

/**
 * The press a click on `target` makes, or `null` when it is not on an
 * enabled Use here, Run or Edit first of a frame inside `container`, or the
 * prompt is empty.
 */
export function promptOfferPress(target: EventTarget | null, container: HTMLElement): PromptOfferPress | null {
  if (!(target instanceof Element)) return null;
  const button = target.closest<HTMLButtonElement>(ADOPTED_CONTROL_CLASSES.map((cls) => `.${cls}`).join(", "));
  if (button === null || button.disabled || !container.contains(button)) return null;
  const frame = button.closest<HTMLElement>(`.${PROMPT_OFFER_CLASS}`);
  if (frame === null) return null;
  const prompt = promptOfferText(frame);
  if (prompt.trim() === "") return null;
  return {
    prompt,
    project: promptOfferProject(frame),
    action: button.classList.contains(PROMPT_OFFER_HERE_CLASS)
      ? "here"
      : button.classList.contains(PROMPT_OFFER_EDIT_CLASS)
        ? "edit"
        : "run",
  };
}
