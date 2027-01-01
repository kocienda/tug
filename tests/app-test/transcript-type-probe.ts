/**
 * transcript-type-probe.ts — reads the type a transcript is drawn in, and says
 * which role each piece of text wears.
 *
 * `tuglaws/transcript-type.md` gives every piece of transcript text one of ten
 * roles. The stylesheet audit refuses a type declaration in a transcript
 * stylesheet, and cannot see text with no role, a size inherited from outside,
 * or an `em`. This reads the drawn text instead: the face, size, weight, slant,
 * tracking and case the page computed for every text node, held against the
 * table below.
 *
 * **The table states the law's numbers itself.** Reading them from the role
 * file would let a change to that file pass unread.
 *
 * @module tests/app-test/transcript-type-probe
 */

import type { BodyApp } from "./_harness";

/** What the page computed for one piece of text. */
export interface DrawnType {
  /** `words`, `bytes`, `heading`, or the whole stack when it is none of them. */
  face: string;
  size: number;
  weight: number;
  italic: boolean;
  /** In px; `normal` is 0. */
  tracking: number;
  uppercase: boolean;
}

/** One kind of text on screen: where it is, how it is drawn, and a sample. */
export interface DrawnText extends DrawnType {
  /** The elements that hold it, innermost last. */
  where: string;
  text: string;
  /** The role its own element names, when it names one. */
  role: string | null;
  /** What something other than the role decides here, by {@link FREED}. */
  freed: readonly Axis[];
}

/** An axis that something other than a role may decide. */
export type Axis = "weight" | "slant" | "tracking";

/** Where text keeps part of its type from elsewhere. Every other axis is still read. */
const FREED: readonly { selector: string; axes: readonly Axis[] }[] = [
  // The slant an author gave prose, and a thought's own slant on its bold words.
  { selector: ".tugx-md-block em", axes: ["slant"] },
  { selector: '[data-type-role="thought"] strong', axes: ["slant"] },
  // A syntax slot's weight and slant are the theme's, in a fence and in the
  // file editor, and what a program printed bold is bold.
  { selector: '[class*="tug-syn-"], .cm-line span, .tugx-term-line span', axes: ["weight", "slant"] },
  // A hash's figures are spaced by the commit atom, wherever it is drawn.
  { selector: ".tug-commit-atom-hash", axes: ["tracking"] },
];

interface RoleType {
  face: "words" | "bytes" | "heading";
  sizes: readonly number[];
  weight: number;
  italic?: true;
  key?: true;
}

/** The sizes of the two depths, and the two that do not move. */
const READ = 14;
const INNER = 13;
const HEAD = 15;
const SMALL = 11;
/** The mono face, under the words beside it. */
const DROP = 1;
/** A key's tracking, in `em`. */
const KEY_TRACKING = 0.06;

/** The ten roles as the law states them. */
export const ROLES: Readonly<Record<string, RoleType>> = {
  speaker: { face: "words", sizes: [HEAD], weight: 600 },
  heading: { face: "heading", sizes: [HEAD], weight: 600 },
  prose: { face: "words", sizes: [READ, INNER], weight: 400 },
  thought: { face: "words", sizes: [READ, INNER], weight: 400, italic: true },
  name: { face: "words", sizes: [READ, INNER], weight: 600 },
  line: { face: "words", sizes: [READ, INNER], weight: 400 },
  aside: { face: "words", sizes: [READ, INNER], weight: 400 },
  literal: { face: "bytes", sizes: [READ, INNER, HEAD, SMALL].map((size) => size - DROP), weight: 400 },
  measure: { face: "words", sizes: [SMALL], weight: 500 },
  key: { face: "words", sizes: [SMALL], weight: 600, key: true },
};

function wears(drawn: DrawnText, role: RoleType): boolean {
  const tracking = role.key === true ? drawn.size * KEY_TRACKING : 0;
  const free = (axis: Axis): boolean => drawn.freed.includes(axis);
  return (
    drawn.face === role.face &&
    role.sizes.includes(drawn.size) &&
    (free("weight") || drawn.weight === role.weight) &&
    (free("slant") || drawn.italic === (role.italic === true)) &&
    (free("tracking") || Math.abs(drawn.tracking - tracking) < 0.01) &&
    drawn.uppercase === (role.key === true)
  );
}

/** One place and type, whatever it says. Field by field: the bridge keeps no order. */
export const kindOf = (t: DrawnText): string =>
  [t.where, t.role, t.freed.join(), t.face, t.size, t.weight, t.italic, t.tracking, t.uppercase].join("|");

/** The roles this text could be wearing. Empty is the failure. */
export function rolesOf(drawn: DrawnText): string[] {
  return Object.keys(ROLES).filter((name) => wears(drawn, ROLES[name]!));
}

/**
 * What is wrong with a piece of text, or `null`. Text whose own element names a
 * role is held to that one; any other, to some role, since what stands between
 * it and the element that named one may have changed it.
 */
export function wrongWith(drawn: DrawnText): string | null {
  const roles = rolesOf(drawn);
  if (drawn.role === null ? roles.length > 0 : roles.includes(drawn.role)) return null;
  const type = [
    drawn.face,
    `${drawn.size}px`,
    drawn.weight,
    ...(drawn.italic ? ["italic"] : []),
    ...(drawn.tracking === 0 ? [] : [`tracked ${drawn.tracking}px`]),
    ...(drawn.uppercase ? ["uppercase"] : []),
  ].join(" ");
  return `${drawn.where} "${drawn.text}" ${drawn.role === null ? "matches no role" : `says ${drawn.role}`}: ${type}`;
}

/**
 * Read every kind of text drawn inside `root`, one entry for each place and
 * type. Text that takes no room on screen is not drawn; text inside `exempt`
 * is not the transcript's to type.
 */
export function readDrawnText(card: BodyApp, root: string, exempt: readonly string[]): Promise<DrawnText[]> {
  return card.evalJS<DrawnText[]>(`(function () {
    const root = document.querySelector(${JSON.stringify(root)});
    const exempt = ${JSON.stringify(exempt.join(", "))};
    const freed = ${JSON.stringify(FREED)};
    const stackOf = (token) => {
      const el = document.createElement("span");
      el.style.fontFamily = "var(" + token + ")";
      document.body.appendChild(el);
      const stack = getComputedStyle(el).fontFamily;
      el.remove();
      return stack;
    };
    const faces = {
      words: stackOf("--tug-font-family-sans"),
      bytes: stackOf("--tug-font-family-mono"),
      heading: stackOf("--tug-font-family-condensed"),
    };
    const nameOf = (el) => {
      const slot = el.getAttribute("data-slot");
      const cls = typeof el.className === "string" ? el.className.trim().split(/\\s+/)[0] : "";
      return slot ? "[" + slot + "]" : el.localName + (cls ? "." + cls : "");
    };
    const whereOf = (el) => {
      const names = [];
      for (let at = el; at !== null && at !== root && names.length < 4; at = at.parentElement) names.unshift(nameOf(at));
      return names.join(" > ");
    };
    const range = document.createRange();
    const drawn = (node) => {
      range.selectNodeContents(node);
      const box = range.getBoundingClientRect();
      // A screen reader's text is clipped to a pixel.
      const held = node.parentElement.getBoundingClientRect();
      return box.width > 0 && box.height > 0 && held.width > 1.5 && held.height > 1.5;
    };
    const found = new Map();
    const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
    for (let node = walker.nextNode(); node !== null; node = walker.nextNode()) {
      const text = node.data.trim();
      const el = node.parentElement;
      if (text === "" || el === null) continue;
      if (exempt !== "" && el.closest(exempt) !== null) continue;
      const style = getComputedStyle(el);
      if (style.visibility === "hidden" || !drawn(node)) continue;
      const entry = {
        where: whereOf(el),
        text: text.slice(0, 40),
        role: el.getAttribute("data-type-role"),
        freed: freed.flatMap(({ selector, axes }) => (el.closest(selector) === null ? [] : axes)),
        face: Object.keys(faces).find((face) => faces[face] === style.fontFamily) || style.fontFamily,
        size: Math.round(parseFloat(style.fontSize) * 100) / 100,
        weight: Number(style.fontWeight),
        italic: style.fontStyle !== "normal",
        tracking: style.letterSpacing === "normal" ? 0 : Math.round(parseFloat(style.letterSpacing) * 1000) / 1000,
        uppercase: style.textTransform === "uppercase",
      };
      const key = JSON.stringify({ ...entry, text: "" });
      if (!found.has(key)) found.set(key, entry);
    }
    return Array.from(found.values());
  })()`);
}
