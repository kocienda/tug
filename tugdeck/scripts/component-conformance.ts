/**
 * component-conformance — the rules that keep the tugways component library a
 * library: which files are primitives, what a primitive may import, and who
 * may reach into `components/tugways/internal/`.
 *
 * Every check is a pure function of a repo-relative path and the file's
 * source text, so the test drives them over fixture strings with no tree and
 * no DOM. `audit-components.ts` walks `tugdeck/src`, applies them, and holds
 * the result against `component-conformance-allowlist.json` with
 * {@link ratchet}: each entry records how many violations of its rule its
 * file holds, and the check fails when the count rises, when it falls without
 * the entry being lowered, and when an entry no longer violates, so the
 * allowlist can only shrink.
 *
 * Terms:
 *
 *  - A **primitive** is `components/tugways/tug-*.tsx` (a top-level
 *    primitive) or `components/tugways/internal/tug-*.tsx`.
 *  - A **primitive module** is a `.ts`/`.tsx` file directly inside
 *    `components/tugways/tug-<name>/`, the directory a primitive too large
 *    for one file is split into. It is the primitive's own code, so the
 *    rules that read what a primitive imports and declares (T01, V01–V05,
 *    L11, D01, R01, R02) read it as they read the entry; the
 *    structure rules (C01–C09), G01 and T02 read the entry alone.
 *  - The **editor kit** is `components/tugways/editor-kit/`: the CodeMirror
 *    modules every editor and the atoms clipboard share. It is library code
 *    with no single door, so each module is imported where it is needed;
 *    the tier rules (T02, T04) read a module in it as they read a top-level
 *    module, and T05 has no door to hold it to.
 *  - An import specifier is **resolved** before any rule reads it: a relative
 *    specifier against the importing file, `@/` against `tugdeck/src`. A
 *    package specifier resolves to nothing and no rule reads it.
 *
 * Rules:
 *
 *  - **T01 internal-import.** Outside the primitives and the exempt set
 *    (everything under `internal/`, `cards/gallery-*.tsx`, `src/mockups/`,
 *    tests), no import resolves under `components/tugways/internal/`. The
 *    internal building blocks are reached through the public primitives.
 *  - **T02 library-reach.** Library code — every primitive, top-level or
 *    under `internal/`, a library hook (`use-*` at the top level, or
 *    anything under `hooks/`), every other top-level module, and every
 *    module of the editor kit — imports
 *    no domain store (`lib/…-store…`, `deck-store-registry`,
 *    `connection-singleton`), and no primitive or hook imports from a
 *    feature directory ({@link FEATURE_DIRS}; a top-level or kit module's
 *    feature reach is T04's). The environment stores — `page-zoom-store`,
 *    `tug-dev-log-store/…`, `property-store`, `card-modal-hold-store` — are
 *    not app domain and do not make library code a feature. The fix is to
 *    invert the dependency, so the feature passes in what the library code
 *    needs; library code that must reach one says so on the allowlist with
 *    its reason. A primitive split into parts is read with them: what a
 *    module under its own directory imports ({@link ownParts}) is charged
 *    to the primitive.
 *  - **T03 prefix-placement.** Every `tug-*.tsx` under `components/tugways/`
 *    is a primitive. The `tug-` prefix promises a library component, so a
 *    feature file that wears it is in the wrong place or has the wrong name.
 *  - **T04 tier.** A `.ts`/`.tsx` module at the top level of
 *    `components/tugways/`, whatever its name, or in the editor kit,
 *    imports nothing from a
 *    feature directory ({@link FEATURE_DIRS}: the library's `cards/`,
 *    `chrome/`, `blocks/`, `body-kinds/`, `cycle-surface/`, every other
 *    `components/` directory, and the one-surface `lib/` directories). A
 *    module that does is a feature and lives beside the feature that owns
 *    it. From the other side, a module at the top of `components/tugways/`
 *    that is neither a primitive, a hook, nor named on
 *    {@link LIBRARY_MACHINERY} is refused its place ({@link checkTopLevelPlace}).
 *    A store it reaches is T02's, recorded with a reason. T04 takes no
 *    allowlist: {@link ratchet} refuses an entry for it.
 *  - **T05 split-door.** A primitive split into `components/tugways/tug-<name>/`
 *    has one door, its entry `tug-<name>.tsx`. Code outside the directory —
 *    the entry aside, and tests, which read a part to test it — imports the
 *    entry and never a module under the directory, so the parts stay the
 *    primitive's own and can move without breaking a consumer. What a
 *    consumer needs is re-exported from the entry.
 *  - **V01 vocabulary.** A primitive takes the shared vocabulary of
 *    `tug-vocabulary.ts` rather than redeclaring it: no literal size union
 *    made only of `TugSize` members (`"sm" | "md" | "lg"`), no literal
 *    `…Density` union, and no `…Props` interface declaring a removed
 *    spelling (`ariaLabel`, `visible`, `subtitle`, `dataSlot`, `fillRole`,
 *    `confirmRole`, `iconRole`, `busyRole`, `onColorRole`, `iconColor`). A
 *    scale that reaches past `TugSize` (a type scale) is its own axis.
 *  - **C01–C09 structure.** A primitive is built the way the authoring guide
 *    (`tuglaws/component-authoring.md`) says: an exported
 *    `Tug<Name>Props` (C01) that extends native props (C02), the exported
 *    component created by `forwardRef` (C03), `data-slot="tug-<basename>"`
 *    written on an element, its root (C04), the root's `className` through
 *    `cn()` (C05), `{...rest}` spread on an element (C06), and a docblock
 *    opening the module (C07) that carries no history — `Phase `, `Spec S`, `[tugplan`, `A2.`,
 *    a backticked commit hash (C08) — and no appearance held in `useState`
 *    (C09), read as a named setter from {@link APPEARANCE_STATE}.
 *  - **V02 vocabulary winners.** No `…Props` interface or `type …Props`
 *    alias of a primitive, and no exported option type of a library hook,
 *    declares a spelling the guide's Prop Vocabulary table removed in favour
 *    of a winner ({@link VOCABULARY_WINNERS}): `selectionStyle` for
 *    `selectedGlyph`, `position` for `placement`, `subject`/`meta`/`hint` for
 *    `description` (`meta` for `detail` on `TugQuietLine`), the frame words
 *    `look`/`face`/`chrome`/`shape`/`kind` and the slot's `state` for
 *    `variant`, `status` for `state`, `borderless` for `showBorder`,
 *    `showBorder` for the editors' `variant`,
 *    `accessory`/`controls`/`trailingContent`/`actions` for `trailing`, a
 *    boolean `commitOnEnter`, a literal `columns`, a label's or radio
 *    group's `emphasis`, `title` as an icon button's tooltip, an
 *    array `options` for `items`, `selectedOption` for `value` and
 *    `iconSlot` for `icon`.
 *    The table is held by pattern too ({@link patternWinner}), on every
 *    component: a boolean `hide…`/`no…`/`without…` for `show<Part>`, a node
 *    `leading…`/`trailing…` for `leading`/`trailing`, and a look word
 *    ({@link LOOK_WORDS}) for `variant`. An
 *    exported item type (`Tug…Item`, `…Step`, `…Segment`) is read the same
 *    way ({@link ITEM_VOCABULARY_WINNERS}): `hint` for `description`, `key`
 *    for `id`, `status` for `state`, and a `Tug…Option` name for `Tug…Item`.
 *  - **V03 state-preservation key.** No `…Props` interface of a primitive
 *    names its saved-state key anything but `componentStatePreservationKey`
 *    ({@link STATE_KEY_SPELLINGS}).
 *  - **V04 part props.** A prop that addresses one part of a component is
 *    the part's name followed by what it sets (`expandedAriaLabel`,
 *    `inputClassName`, `openTestId`), so no `…Props` interface of a
 *    primitive declares the part last: `ariaLabel<Part>`, `className<Part>`
 *    or `testId<Part>` ({@link partLastProp}). `label<Part>` is left to
 *    review: `label` is a part too, and its own settings (`labelAlign`,
 *    `labelVolume`) read the same way, so the spelling cannot tell the two
 *    apart. `testIdPrefix`, a prefix for every part's hook, is not a part.
 *  - **V05 attribute names.** A `data-*` attribute a primitive writes
 *    straight from one of its props, `data-<name>={<prop>}`, takes the
 *    prop's name ({@link attributeMatchesProp}): `data-show-rule` for
 *    `showRule`, or a name ending in it (`data-row-state` for `state`), or,
 *    on the part a part prop addresses, the prop's last words (`data-gap`
 *    for `headerGap`). `data-slot`, `data-testid` and `data-tug-state-key`
 *    are hooks no prop names and are not read. An attribute computed from a prop —
 *    `data-show-rule={showRule ? undefined : "false"}`, a value resolved
 *    through a default — cannot be matched to its prop by reading, and is
 *    left to review.
 *  - **L11 callbacks.** No exported `…Props` interface of a primitive
 *    declares a callback for a command ({@link ACTION_CALLBACKS}); a command
 *    travels the responder chain. `onClick` is not on the list: a press
 *    private to its view may take it, by the guide's chain law. An `Omit` in
 *    the `extends` clause is not a declaration.
 *  - **M01 usage model.** Each common task has one usage model
 *    (`tuglaws/component-authoring.md`, *Usage models*), and the spellings
 *    the models replaced are refused anywhere under `tugdeck/src`, comments
 *    aside ({@link REMOVED_USAGE}): the `presentAlertSheet…` functions (a
 *    question is asked through `useTugConfirm`'s `ask`), `TugRadioItem` (a
 *    radio group takes `items`), `TugPaneBulletinApi` and the app-wide
 *    `bulletin.success` / `.danger` / `.caution` (a notice takes its tone as
 *    an option), and in a bulletin primitive an exported interface declaring
 *    a tone method. A feature file importing the alert's or the confirm
 *    popover's own handles ({@link LIBRARY_ASK_HANDLES}) is refused too: a
 *    question goes through `useTugConfirm`, and those handles are what it is
 *    built from. The library, its tests and the gallery are not feature
 *    files. M01 takes no allowlist.
 *  - **M02 api type.** No library module exports a type or interface named
 *    `…Api`: a hook returns the function it is for, or a named object of
 *    values, never a bag of methods named for one axis. M02 takes no
 *    allowlist.
 *  - **P01 press callback.** A press a primitive reports by callback is
 *    `onPress`, or `on<Part>Press` for one of several pressable parts, so no
 *    exported `…Props` interface of a primitive declares the replaced press
 *    names `onActivate`, `onOpen` or `onDismiss` ({@link PRESS_SPELLINGS}).
 *    A wrapper over a native element keeps `onClick`, the element's own
 *    event, and presence keeps `onOpenChange`. P01 takes no allowlist.
 *  - **D01 handle name.** A primitive's `forwardRef` exposes a `…Handle`,
 *    never a `…Delegate`: a delegate is what a consumer supplies.
 *  - **D02 delegate methods.** Every member of an exported `Tug…Delegate`
 *    interface anywhere under `tugdeck/src` is named for the component
 *    first — `listViewDidSelect`, `cardWillActivate` — and none is spelled
 *    `on…`. An interface a `forwardRef` in its own file exposes is a handle
 *    misnamed, and D01's, not D02's.
 *  - **R01 slot-before-rest.** In a primitive, a JSX tag that spreads
 *    `{...rest}` writes its `data-slot` before the spread, so a caller's
 *    `data-slot` overrides it ([L19]: identity and defaults, then the spread,
 *    then what the component must keep).
 *  - **R02 handler-after-rest.** In a primitive, no `on…` attribute precedes
 *    `{...rest}` in the same tag: a handler written there is silently replaced
 *    by a caller's handler of the same name. The control destructures the
 *    name and writes the composed handler after the spread.
 *  - **R03 state-after-rest.** In a primitive, no `role`, no `aria-*` and no
 *    `data-*` but `data-slot` precedes `{...rest}` in the same tag. The guide
 *    puts the roles, the ARIA a component manages and the `data-*` that
 *    report its state after the spread, so a caller cannot falsify them; one
 *    written before it is silently replaced by a caller's attribute of the
 *    same name.
 *  - **U01 raw-control.** Feature code — a `.ts` or `.tsx` outside the
 *    library ({@link inLibrary}), a gallery card and a test — makes no raw
 *    control the library draws, however it makes one: no `<button>`,
 *    `<input>`, `<textarea>` or `<select>` element in JSX, no
 *    `createElement` of one on `React` or on a document, no hand-made
 *    `role="button"` (in JSX or by `setAttribute`), no `role` on an element
 *    whose value is not a literal, and no `onClick` beside a `tabIndex` on a
 *    non-interactive element. A need a primitive answers is met by composing
 *    it (`tuglaws/library-use.md`, search first); chrome built outside
 *    React takes the press from `buildPressable` (`lib/pressable-dom.ts`,
 *    re-exported by `TugPressable`), which U01 reads as the library's.
 *  - **U02 reach.** No feature stylesheet — under `tugdeck/src` or among the
 *    deck's global stylesheets — holds a selector of true reach, as
 *    `component-reach.ts` sorts them: one that styles a library component's
 *    inside rather than seating its root, whether it lands there by a `tug-`
 *    class, a library `data-slot`, a CodeMirror class or a bare library
 *    element. Placement is not counted. A gap is closed in the primitive,
 *    never around it.
 *  - **U03 library-token.** No feature stylesheet assigns a library token
 *    that is not a knob, as `component-tokens.ts` rules them: a knob is one
 *    its owner offers with an `@knob` line, and any other library token set
 *    from outside is an override of a value the library sets for itself. Nor
 *    does it set a knob through an alias: a knob's value reads no other
 *    `--tugx-*` token.
 *  - **U05 library-restyle.** No library stylesheet restyles another
 *    primitive than its own, as `component-reach.ts`'s `libraryReachSites`
 *    sorts them; a parent styling the parts it draws is composition.
 *    U02, U03 and U05 read stylesheets, so they are {@link checkConsumerCss}'s.
 *  - **U04 feature-prefix.** No feature stylesheet styles, and no feature
 *    code writes, a class or a `data-slot` value that wears `tug-` and is
 *    not the library's, as `component-reach.ts`'s `featurePrefixNames`
 *    sorts them: the prefix says the library drew it. A feature's class
 *    takes the feature's own stem. One violation per name per file that
 *    styles or writes it ({@link checkFeaturePrefix}). It takes no allowlist.
 *    Its second clause: a feature name has at least two segments. A class
 *    or `data-slot` value of one word (`.tab`, `data-slot="notice"`) carries
 *    no stem to say whose it is, so it takes its owner's, as
 *    `featureBareNames` sorts them; a name the library draws, a foreign
 *    renderer writes, or a shadow root scopes is not a feature's
 *    ({@link checkFeatureBare}). It stands at zero.
 *  - **N01 new-primitive-test.** A primitive outside the baseline
 *    ({@link primitiveOf}, `component-baseline.json`) is named by an
 *    `@covers` line in at least one real-app test under `tests/app-test/`,
 *    and that test's code, or a helper it imports, reaches the primitive by
 *    a name headed with its `tug-<name>` ({@link heldCovers}): a docblock
 *    line alone covers nothing. Whether the test exercises what it reaches
 *    is the reviewer's. The baseline's primitives no test reaches so are a
 *    count, `uncovered`, that may only fall ({@link uncoveredFloor}).
 *  - **K01 kit door.** The editor kit's front door is `editor-kit/index.ts`.
 *    Every import outside the kit and its tests that names one of the kit's
 *    modules instead is counted ({@link kitDoorReaches}), and the count is
 *    held against `component-baseline.json`'s `kitPastDoor`, a number that
 *    may only fall ({@link kitDoorFloor}).
 *  - **G01 gallery.** Every top-level primitive has exactly one gallery page:
 *    one `cards/gallery-*.tsx` whose header docblock declares it with an
 *    `@shows tug-<name>` line ({@link showsOf}) and whose code, or a module
 *    it imports, names `tug-<name>` ({@link namesSlot}). A primitive no page
 *    shows, one two pages show, an `@shows` naming no top-level primitive,
 *    and an `@shows` the page's code never draws fail.
 *    It reads the whole tree, so it is {@link checkTree}'s, not
 *    {@link checkFile}'s.
 *
 * **Born clean.** `component-baseline.json` records the primitives the
 * library held when the library-use law (`tuglaws/library-use.md`) was laid
 * in. Every other primitive is new, and a new primitive is born clean:
 * {@link bornClean} refuses an allowlist entry, under any rule, for a
 * primitive outside the baseline or a module of one, so its violations are
 * fixed rather than recorded. The list may only shrink: an entry naming no
 * primitive in the tree must be removed ({@link baselineStaleness}), and an
 * entry added to it is a review's to refuse, since no tool can tell an added
 * line from one that was always there. The census snapshot
 * (`component-surface.md`) is not the baseline: it is regenerated whenever a
 * primitive changes, so a new primitive would enter it on its first commit.
 *
 * The baseline closes the feature rules' allowlist too: under U01, U02, U03
 * and U05 it names the files permitted an entry when those checks were
 * widened, and {@link allowlistBaseline} refuses an entry for any other file,
 * so a count may only fall and a new debt is never written down.
 *
 * A primitive split into parts may declare its `Tug<Name>Props` in a module
 * it re-exports them from; {@link checkTree} reads that module as part of the
 * primitive ({@link withPropsModule}), so the props rules still reach them.
 *
 * @module scripts/component-conformance
 */

import path from "path";

import type { BareName, PrefixName, ReachSite } from "./component-reach";
import type { TokenSite } from "./component-tokens";

export type RuleId =
  | "T01"
  | "T02"
  | "T03"
  | "T04"
  | "T05"
  | "C01"
  | "C02"
  | "C03"
  | "C04"
  | "C05"
  | "C06"
  | "C07"
  | "C08"
  | "C09"
  | "V01"
  | "V02"
  | "V03"
  | "V04"
  | "V05"
  | "L11"
  | "M01"
  | "M02"
  | "P01"
  | "D01"
  | "D02"
  | "R01"
  | "R02"
  | "R03"
  | "U01"
  | "U02"
  | "U03"
  | "U04"
  | "U05"
  | "N01"
  | "G01";

export interface Violation {
  rule: RuleId;
  /** Repo-relative path of the offending file (`tugdeck/src/…`). */
  path: string;
  /** What was found: the resolved module reached, or the misplaced name. */
  detail: string;
}

/** One allowlisted file under one rule: how many violations it holds, and why. */
export interface AllowlistEntry {
  count: number;
  reason: string;
}

/** `{ "<rule>": { "<repo-relative path>": { "count": n, "reason": "…" } } }`. */
export type Allowlist = Partial<Record<RuleId, Record<string, AllowlistEntry>>>;

const SRC = "tugdeck/src";
const TUGWAYS = `${SRC}/components/tugways`;
const INTERNAL = `${TUGWAYS}/internal`;
const EDITOR_KIT = `${TUGWAYS}/editor-kit`;

/** Whether a file lives where the library does: top level, `internal/`, `editor-kit/`, or a `tug-<name>/` directory. */
export function inLibrary(file: string): boolean {
  const dir = path.posix.dirname(file);
  return (
    dir === TUGWAYS ||
    dir === INTERNAL ||
    dir === EDITOR_KIT ||
    (path.posix.dirname(dir) === TUGWAYS && path.posix.basename(dir).startsWith("tug-"))
  );
}

/** A top-level primitive: `components/tugways/tug-*.tsx`. */
export function isTopLevelPrimitive(file: string): boolean {
  return path.posix.dirname(file) === TUGWAYS && isTugTsx(file);
}

/** A primitive: top-level, or `components/tugways/internal/tug-*.tsx`. */
export function isPrimitive(file: string): boolean {
  return (
    isTopLevelPrimitive(file) ||
    (path.posix.dirname(file) === INTERNAL && isTugTsx(file))
  );
}

/** A primitive module: a `.ts`/`.tsx` directly inside `components/tugways/tug-<name>/`. */
export function isPrimitiveModule(file: string): boolean {
  const dir = path.posix.dirname(file);
  const base = path.posix.basename(file);
  return (
    path.posix.dirname(dir) === TUGWAYS &&
    path.posix.basename(dir).startsWith("tug-") &&
    /\.tsx?$/.test(base) &&
    !/\.test\.tsx?$/.test(base)
  );
}

/** Whether the import and declaration rules read a file as a primitive's own code. */
function readsAsPrimitive(file: string): boolean {
  return isPrimitive(file) || isPrimitiveModule(file);
}

function isTugTsx(file: string): boolean {
  const base = path.posix.basename(file);
  return base.startsWith("tug-") && base.endsWith(".tsx") && !base.endsWith(".test.tsx");
}

/** Files T01 does not read: `internal/`, gallery cards, mockups and tests. */
export function isT01Exempt(file: string): boolean {
  const base = path.posix.basename(file);
  return (
    file.startsWith(`${INTERNAL}/`) ||
    file.startsWith(`${SRC}/mockups/`) ||
    (path.posix.dirname(file) === `${TUGWAYS}/cards` &&
      base.startsWith("gallery-") &&
      base.endsWith(".tsx")) ||
    file.split("/").includes("__tests__") ||
    /\.test\.tsx?$/.test(base)
  );
}

// `import … from "x"` (the clause may span lines), `import "x"`, and the
// re-export `export … from "x"`, which reaches the module just as an import
// does. A `;` or a quote ends the clause, so one statement never swallows the
// next.
const IMPORT_RE =
  /^[ \t]*(?:import|export)\b[^;"'`]*?\bfrom\s*["']([^"']+)["']|^[ \t]*import\s*["']([^"']+)["']/gm;

/** Every module specifier the source imports or re-exports, in order. */
export function importSpecifiers(source: string): string[] {
  const out: string[] = [];
  for (const m of source.matchAll(IMPORT_RE)) out.push(m[1] ?? m[2]);
  return out;
}

/**
 * The repo-relative path a specifier names, without extension, or `null` for
 * a package specifier.
 */
export function resolveSpecifier(fromFile: string, specifier: string): string | null {
  let resolved: string;
  if (specifier.startsWith("@/")) {
    resolved = `${SRC}/${specifier.slice(2)}`;
  } else if (specifier.startsWith("./") || specifier.startsWith("../")) {
    resolved = path.posix.join(path.posix.dirname(fromFile), specifier);
  } else {
    return null;
  }
  return path.posix.normalize(resolved).replace(/\.(tsx?|jsx?)$/, "");
}

function resolvedImports(file: string, source: string): string[] {
  const out = new Set<string>();
  for (const spec of importSpecifiers(source)) {
    const resolved = resolveSpecifier(file, spec);
    if (resolved !== null) out.add(resolved);
  }
  return [...out];
}

/** T01: a non-primitive outside the exempt set reaches into `internal/`. */
export function checkInternalImport(file: string, source: string): Violation[] {
  if (!file.startsWith(`${SRC}/`) || !/\.tsx?$/.test(file)) return [];
  if (readsAsPrimitive(file) || isT01Exempt(file)) return [];
  return resolvedImports(file, source)
    .filter((target) => target.startsWith(`${INTERNAL}/`))
    .map((target) => ({ rule: "T01", path: file, detail: target }));
}

const ENVIRONMENT_STORES = [
  `${SRC}/lib/page-zoom-store`,
  `${SRC}/lib/tug-dev-log-store/`,
  `${SRC}/lib/property-store`,
  `${SRC}/lib/card-modal-hold-store`,
];

/** Whether a resolved module is a domain store ([P11]'s line). */
export function isDomainStore(resolved: string): boolean {
  if (
    ENVIRONMENT_STORES.some((env) =>
      env.endsWith("/") ? resolved.startsWith(env) : resolved === env,
    )
  ) {
    return false;
  }
  const base = path.posix.basename(resolved);
  if (base === "deck-store-registry" || base === "connection-singleton") return true;
  return resolved.startsWith(`${SRC}/lib/`) && resolved.slice(SRC.length + 5).includes("-store");
}

/** A library hook: `use-*` at the top level of `components/tugways/`, or any module under `hooks/`. */
export function isLibraryHook(file: string): boolean {
  const base = path.posix.basename(file);
  if (!/\.tsx?$/.test(base) || /\.test\.tsx?$/.test(base) || file.split("/").includes("__tests__")) return false;
  if (path.posix.dirname(file) === TUGWAYS) return base.startsWith("use-");
  return file.startsWith(`${TUGWAYS}/hooks/`);
}

/** What T02 charges a file of the given kind with reaching. */
function reachesFor(file: string): (target: string) => boolean {
  // A top-level or kit module's feature reach is T04's, which takes no allowlist.
  if (isTopLevelModule(file) || isKitModule(file)) return isDomainStore;
  return (target) => isDomainStore(target) || isFeatureModule(target);
}

/**
 * T02: library code imports a domain store, or a primitive or hook imports
 * from a feature directory. Library code that must reach one says so on the
 * allowlist with its reason.
 */
export function checkPrimitiveStore(file: string, source: string): Violation[] {
  if (!isPrimitive(file) && !isTopLevelModule(file) && !isKitModule(file) && !isLibraryHook(file)) return [];
  return resolvedImports(file, source)
    .filter(reachesFor(file))
    .map((target) => ({ rule: "T02", path: file, detail: target }));
}

/**
 * T03: a `tug-*.tsx` under `components/tugways/` that is not a primitive. A
 * test named for the component it tests is not a component, so `__tests__/`
 * is not read.
 */
export function checkPrefixPlacement(file: string): Violation[] {
  if (!file.startsWith(`${TUGWAYS}/`) || !isTugTsx(file) || isPrimitive(file)) return [];
  if (file.split("/").includes("__tests__")) return [];
  return [
    {
      rule: "T03",
      path: file,
      detail: `${path.posix.basename(file)} wears the primitive prefix outside the primitive tier`,
    },
  ];
}

/**
 * The feature directories: under them is code that serves one surface. A
 * library module that imports from one has taken on a feature's dependency.
 * Every `components/` directory but the library's own is one, and so is each
 * `lib/` directory that serves one surface. The flat `lib/` modules are not,
 * nor are `lib/markdown/` and `lib/chart/`: they are the machinery the
 * library is built on (the motion guard, the gesture scope, the environment
 * stores, the renderer `TugMarkdownBlock` draws with), and a card's id
 * module among them is a name, not a surface.
 */
export const FEATURE_DIRS: readonly string[] = [
  `${TUGWAYS}/cards/`,
  `${TUGWAYS}/chrome/`,
  `${TUGWAYS}/blocks/`,
  `${TUGWAYS}/body-kinds/`,
  `${TUGWAYS}/cycle-surface/`,
  `${SRC}/components/arcs/`,
  `${SRC}/components/cards/`,
  `${SRC}/components/chrome/`,
  `${SRC}/components/devtools/`,
  `${SRC}/components/jots/`,
  `${SRC}/components/layout/`,
  `${SRC}/components/overview/`,
  `${SRC}/lib/beat-line/`,
  `${SRC}/lib/code-session-store/`,
  `${SRC}/lib/diff/`,
  `${SRC}/lib/ingest/`,
];

/** Whether a resolved module lives under a feature directory. */
export function isFeatureModule(resolved: string): boolean {
  return FEATURE_DIRS.some((dir) => resolved.startsWith(dir));
}

/**
 * T04: a top-level `components/tugways/` module, or a module of the editor
 * kit, that imports from a feature directory. The rule reads what a module
 * imports, never what it is called.
 * A store it reaches is T02's, which takes a reason; primitives and `use-*`
 * hooks are not read here, and tests are not modules.
 */
export function checkTier(file: string, source: string): Violation[] {
  const stray = checkTopLevelPlace(file);
  if (!isTopLevelModule(file) && !isKitModule(file)) return [];
  const base = path.posix.basename(file);
  return [...stray, ...resolvedImports(file, source)
    .filter(isFeatureModule)
    .map((target) => ({
      rule: "T04" as const,
      path: file,
      detail: `${base} imports ${target}; a library module may not reach a feature, so move it beside the feature that owns it`,
    }))];
}

/**
 * The library machinery at the top of `components/tugways/`: the modules
 * that are neither a primitive (`tug-*`) nor a hook (`use-*`) and may stand
 * there. The list may only shrink: a new module at the top level is a
 * primitive, a hook, or a feature that lives beside its feature, and an
 * addition here is a review's to refuse.
 */
export const LIBRARY_MACHINERY: readonly string[] = [
  "action-vocabulary.ts", "annotation-scope.tsx", "attached-filter.ts", "block-reorder.ts",
  "bulletin-icons.tsx", "chord-format.ts", "command-registry.ts", "component-state-preservation-registry.ts",
  "compose-refs.ts", "document-find-engine.ts", "entity-menu-items.ts", "filter-highlight.tsx",
  "find-flash.ts", "find-reveal.ts", "find-target-registry.tsx", "find-wrap-overlay.tsx",
  "focus-act.ts", "focus-manager.ts", "focus-marks.ts", "focus-reveal.ts",
  "followed-card.ts", "forwarded-keydown.ts", "gauge-math.ts", "gutter-line-selection.ts",
  "keybinding-map.ts", "keymap-registry.ts", "list-multi-select.ts", "modifier-latch.ts",
  "overlay-motion.ts", "pane-raise.ts", "press-collapses-selection.ts", "prompt-insert-target.ts",
  "rail-list-presentation.ts", "responder-chain-provider.tsx", "responder-chain.ts", "seed-command-in-card.ts",
  "selection-extension.ts", "selection-guard.ts", "shade-height.ts", "spatial-order.ts",
  "spelling-actions.ts", "static-list-data-source.ts", "text-editing-keybindings.ts", "text-editing-menu.ts",
  "text-selection-adapter.ts", "theme-accessibility.ts", "theme-live-snapshot.ts", "theme-pairings.ts",
  "transcript-find-highlighter.ts", "tugcolor.ts",
];

/**
 * T04, from the other side: a `.ts`/`.tsx` module at the top of
 * `components/tugways/` that wears neither the library's prefix nor a
 * hook's, and is not named on {@link LIBRARY_MACHINERY}. Its directory
 * would read it as library code whatever it does, so its place is refused.
 */
export function checkTopLevelPlace(file: string): Violation[] {
  if (path.posix.dirname(file) !== TUGWAYS || !/\.tsx?$/.test(file)) return [];
  const base = path.posix.basename(file);
  if (/\.test\.tsx?$/.test(base) || base.startsWith("tug-") || base.startsWith("use-")) return [];
  if (LIBRARY_MACHINERY.includes(base)) return [];
  return [
    {
      rule: "T04",
      path: file,
      detail: `${base} stands at the top of the library and is neither a primitive, a hook, nor named library machinery; move it beside the feature that owns it`,
    },
  ];
}

/** Each {@link LIBRARY_MACHINERY} name no module in the tree answers to, which the list must lose. */
export function machineryStaleness(files: { path: string }[]): string[] {
  const present = new Set(files.filter((f) => path.posix.dirname(f.path) === TUGWAYS).map((f) => path.posix.basename(f.path)));
  return LIBRARY_MACHINERY.filter((name) => !present.has(name)).map(
    (name) => `T04 ${TUGWAYS}/${name}: named library machinery that is not in the tree; remove it from LIBRARY_MACHINERY`,
  );
}

/**
 * A top-level `components/tugways/` module that is neither a primitive nor a
 * `use-*` hook: the modules the library's primitives are built on.
 */
export function isTopLevelModule(file: string): boolean {
  if (path.posix.dirname(file) !== TUGWAYS || !/\.tsx?$/.test(file)) return false;
  const base = path.posix.basename(file);
  return !/\.test\.tsx?$/.test(base) && !isTopLevelPrimitive(file) && !base.startsWith("use-");
}

/**
 * A module of the editor kit, `components/tugways/editor-kit/`: the shared
 * CodeMirror pieces, read by the tier rules as library code.
 */
export function isKitModule(file: string): boolean {
  if (path.posix.dirname(file) !== EDITOR_KIT || !/\.tsx?$/.test(file)) return false;
  return !/\.test\.tsx?$/.test(path.posix.basename(file));
}

/**
 * The split directory a resolved module lives under, `components/tugways/tug-<name>`,
 * or `null` when it lives under none.
 */
export function splitDirectoryOf(resolved: string): string | null {
  const m = resolved.match(/^(tugdeck\/src\/components\/tugways\/tug-[^/]+)\/./);
  return m ? m[1] : null;
}

/**
 * T05: code outside a split directory imports one of its parts rather than
 * its entry. The entry, `tug-<name>.tsx` beside the directory, is the door;
 * modules inside the directory and tests read the parts freely.
 */
export function checkSplitDoor(file: string, source: string): Violation[] {
  if (!file.startsWith(`${SRC}/`) || !/\.tsx?$/.test(file)) return [];
  const base = path.posix.basename(file);
  if (file.split("/").includes("__tests__") || /\.test\.tsx?$/.test(base)) return [];
  const self = file.replace(/\.tsx?$/, "");
  return resolvedImports(file, source).flatMap((target) => {
    const dir = splitDirectoryOf(target);
    if (dir === null || self === dir || file.startsWith(`${dir}/`)) return [];
    return [
      {
        rule: "T05" as const,
        path: file,
        detail: `imports ${target}; reach ${path.posix.basename(dir)} through its entry, which re-exports what a consumer needs`,
      },
    ];
  });
}

const TUG_SIZES = new Set(["2xs", "xs", "sm", "md", "lg", "xl", "2xl"]);

const REMOVED_PROPS = [
  "ariaLabel",
  "visible",
  "subtitle",
  "dataSlot",
  "fillRole",
  "confirmRole",
  "iconRole",
  "busyRole",
  "onColorRole",
  "iconColor",
];

// A literal union: two or more quoted members joined by `|`, nothing else.
const LITERAL_UNION = /^\s*\|?\s*("[^"]+"\s*(\|\s*"[^"]+"\s*)+)/;

function literalMembers(text: string): string[] | null {
  const m = LITERAL_UNION.exec(text);
  if (m === null) return null;
  const rest = text.slice(m[0].length).trimStart();
  if (rest.length > 0 && !rest.startsWith(";") && !rest.startsWith("\n")) return null;
  return [...m[1].matchAll(/"([^"]+)"/g)].map((x) => x[1]);
}

/**
 * The bodies of the `interface …Props` blocks and the `type …Props = {…}`
 * aliases, at their top level only; with `exportedOnly`, of the exported
 * ones. An alias is read from its first object literal, so
 * `type XProps = Omit<Y, "z"> & { … }` gives the braces it adds.
 */
function propsInterfaceBodies(source: string, exportedOnly = false): string[] {
  const re = exportedOnly ? /\bexport\s+interface\s+\w*Props\b[^{]*\{/g : /\binterface\s+\w*Props\b[^{]*\{/g;
  const alias = exportedOnly ? /\bexport\s+type\s+\w*Props\b[^=;]*=[^;{]*\{/g : /\btype\s+\w*Props\b[^=;]*=[^;{]*\{/g;
  return [...interfaceBodies(source, re), ...interfaceBodies(source, alias)];
}

/**
 * The bodies of a library hook's exported option types: an
 * `interface …Options`, `…Config` or `…Params`, or a `type` of those names
 * given as an object literal. They are a hook's props.
 */
function hookOptionBodies(source: string): string[] {
  return [
    ...interfaceBodies(source, /\bexport\s+interface\s+\w*(?:Options|Config|Params)\b[^{]*\{/g),
    ...interfaceBodies(source, /\bexport\s+type\s+\w*(?:Options|Config|Params)\b[^=;]*=[^;{]*\{/g),
  ];
}

/** The top-level bodies of every interface block `re` (global) opens. */
function interfaceBodies(source: string, re: RegExp): string[] {
  const bodies: string[] = [];
  for (const m of source.matchAll(re)) {
    let depth = 1;
    let i = (m.index ?? 0) + m[0].length;
    let top = "";
    for (; i < source.length && depth > 0; i++) {
      const c = source[i];
      if (c === "{" || c === "(" || c === "<") depth++;
      else if (c === "}" || c === ")" || (c === ">" && source[i - 1] !== "=")) depth--;
      if (depth === 1 && c !== "}") top += c;
      else if (depth === 1) top += "\n";
    }
    bodies.push(top);
  }
  return bodies;
}

/** V01: a primitive redeclares the shared vocabulary or a removed spelling. */
export function checkVocabulary(file: string, source: string): Violation[] {
  if (!readsAsPrimitive(file)) return [];
  const found: string[] = [];
  for (const m of source.matchAll(/\btype\s+(\w*(Size|Density))\s*=([^;]*);/g)) {
    const members = literalMembers(m[3]);
    if (members === null) continue;
    if (m[2] === "Density") found.push(`${m[1]} is a local density union`);
    else if (members.every((x) => TUG_SIZES.has(x))) found.push(`${m[1]} is a local size union`);
  }
  for (const m of source.matchAll(/^\s+size\??:\s*([^;\n]*);/gm)) {
    const members = literalMembers(m[1]);
    if (members !== null && members.every((x) => TUG_SIZES.has(x))) found.push("a size prop declares a literal size union");
  }
  for (const body of propsInterfaceBodies(source)) {
    for (const name of REMOVED_PROPS) {
      if (new RegExp(`(^|\\n)\\s*${name}\\??\\s*:`).test(body)) found.push(`a props interface declares \`${name}\``);
    }
  }
  return [...new Set(found)].map((detail) => ({ rule: "V01", path: file, detail }));
}

/**
 * A spelling the guide's Prop Vocabulary table removed, and its winner. A
 * declaration matches by name; with `type`, only when the declared type
 * matches too; with `file`, only in that primitive.
 */
export interface VocabularyWinner {
  name: string;
  winner: string;
  type?: RegExp;
  file?: string;
  /** A file the entry does not apply to, where another entry names the winner. */
  except?: string;
}

export const VOCABULARY_WINNERS: VocabularyWinner[] = [
  { name: "selectionStyle", winner: "selectedGlyph" },
  { name: "position", winner: "placement", type: /"(top|bottom)/ },
  { name: "subject", winner: "description" },
  { name: "meta", winner: "description", except: `${TUGWAYS}/tug-quiet-line.tsx` },
  // `TugQuietLine`'s second line of facts is a `detail`, as `TugStepRow`'s is.
  { name: "meta", winner: "detail", file: `${TUGWAYS}/tug-quiet-line.tsx` },
  { name: "hint", winner: "description" },
  { name: "qualifier", winner: "description" },
  // The table removes `detail` on `TugInlineAlert` alone: `TugStepRow` keeps it
  // ("Step detail"), a node a host paints a fast-changing figure into.
  { name: "detail", winner: "description", file: `${TUGWAYS}/tug-inline-alert.tsx` },
  { name: "accessory", winner: "trailing" },
  { name: "controls", winner: "trailing", type: /ReactNode/ },
  { name: "trailingContent", winner: "trailing" },
  { name: "actions", winner: "trailing", type: /ReactNode/ },
  { name: "commitOnEnter", winner: "commitOnEnter?: TugEnterCommit", type: /^boolean\b/ },
  { name: "columns", winner: "columns?: number", type: /^"/ },
  { name: "emphasis", winner: "volume", file: `${TUGWAYS}/tug-label.tsx` },
  { name: "emphasis", winner: "variant", file: `${TUGWAYS}/tug-radio-group.tsx` },
  { name: "title", winner: "tooltip", file: `${TUGWAYS}/tug-icon-button.tsx` },
  { name: "collapsed", winner: "open", file: `${TUGWAYS}/tug-block-fold-cue.tsx` },
  { name: "onToggle", winner: "onOpenChange", file: `${TUGWAYS}/tug-block-fold-cue.tsx` },
  // Part visibility is `show<Part>`, its default stated per component.
  { name: "hideHeader", winner: "showHeader" },
  { name: "hideHeaderRule", winner: "showHeaderRule" },
  { name: "hideRule", winner: "showRule" },
  { name: "hideExternalIcon", winner: "showExternalIcon" },
  { name: "arrow", winner: "showArrow", type: /^boolean\b/ },
  { name: "lead", winner: "showRule", type: /^"/ },
  // The two ends of a component's main axis are `leading` and `trailing`.
  { name: "lead", winner: "leading", type: /ReactNode/ },
  { name: "leadingAccessory", winner: "leading" },
  { name: "leadingActions", winner: "leading" },
  { name: "leadingContent", winner: "leading" },
  { name: "leadingIcon", winner: "leading" },
  { name: "trailingIcon", winner: "trailing" },
  // A list of things the user chooses or acts on is `items`, and the chosen
  // item's identity is the control's `value`.
  { name: "options", winner: "items", type: /ReadonlyArray|\[\]/ },
  { name: "selectedOption", winner: "value" },
  // The look has two words: `layout` arranges the parts, and `variant` is the
  // treatment of the frame or which drawing is shown. `kind` stays where it
  // names what the content is, and `shape` on the progress indicator stays as
  // the geometry of the mark its `variant` draws.
  { name: "look", winner: "variant", file: `${TUGWAYS}/tug-pressable.tsx` },
  { name: "face", winner: "variant", file: `${TUGWAYS}/tug-linear-gauge.tsx` },
  { name: "chrome", winner: "variant", file: `${TUGWAYS}/tug-modal-panel.tsx` },
  { name: "shape", winner: "variant", file: `${TUGWAYS}/tug-seal.tsx` },
  { name: "kind", winner: "variant", file: `${TUGWAYS}/tug-popup-list.tsx` },
  { name: "state", winner: "variant", file: `${TUGWAYS}/tug-slot.tsx` },
  { name: "states", winner: "variants", file: `${TUGWAYS}/tug-slot-layout.tsx` },
  // The condition of what a component shows is `state`; a `status` that takes
  // a node is a slot and keeps its name.
  { name: "status", winner: "state", type: /^(?!(?:React\.)?ReactNode\b)/ },
  { name: "borderless", winner: "showBorder" },
  // The editors' frame is a treatment, so it is `variant`; `showBorder` stays
  // the part-visibility spelling on `TugInput`.
  { name: "showBorder", winner: "variant", file: `${TUGWAYS}/tug-text-editor/types.ts` },
  { name: "showBorder", winner: "variant", file: `${TUGWAYS}/tug-message-editor.tsx` },
  // A node in the icon's place is still the `icon`, whatever draws it.
  { name: "iconSlot", winner: "icon" },
];

/**
 * A spelling the guide's Prop Vocabulary table removed from an item type —
 * an exported `Tug…Item`, `Tug…Step` or `Tug…Segment` interface — and its
 * winner. An item is identified by `value` when choosing it sets the
 * control's `value`, and by `id` otherwise; never by `key`, which is also
 * React's reserved prop.
 */
export const ITEM_VOCABULARY_WINNERS: VocabularyWinner[] = [
  { name: "hint", winner: "description" },
  { name: "key", winner: "id" },
  { name: "status", winner: "state" },
];

/** Opens each exported item type, capturing its name. */
const ITEM_INTERFACE = /\bexport\s+interface\s+(Tug\w*(?:Item|Step|Segment|Option))\b[^{]*\{/g;

/** Every spelling of a saved-state key but the winner. */
export const STATE_KEY_SPELLINGS = ["persistKey", "scrollKey", "heightLedgerKey"];

/**
 * Each `name?: type` declared at a props interface's top level, and in a
 * library hook ({@link isLibraryHook}), at its option types' too.
 */
function propsDeclarations(source: string, file = ""): { name: string; type: string }[] {
  const out: { name: string; type: string }[] = [];
  const bodies = isLibraryHook(file) ? [...propsInterfaceBodies(source), ...hookOptionBodies(source)] : propsInterfaceBodies(source);
  for (const body of bodies) {
    for (const m of body.matchAll(/(?:^|\n)\s*(?:readonly\s+)?(\w+)\??\s*:\s*([^\n;]*)/g)) {
      out.push({ name: m[1], type: m[2].trim() });
    }
  }
  return out;
}

/**
 * The words for a component's look that the vocabulary table removed: the
 * look is `variant` (the treatment) and `layout` (the arrangement), on every
 * component, so these are refused wherever they are declared. `kind` (what
 * the content is) and `shape` (a mark's geometry) are not look words.
 */
export const LOOK_WORDS = ["look", "face", "chrome", "appearance", "skin", "treatment", "flavor"];

/**
 * The vocabulary held by pattern, for a declaration no
 * {@link VOCABULARY_WINNERS} entry matched: a boolean that hides a part
 * (`hide…`, `no…`, `without…`) is `show<Part>`; a node at an end of the main
 * axis (`leading…`, `trailing…`) is `leading` or `trailing`; and a look word
 * is `variant`. Returns the winner, or `null`.
 */
export function patternWinner(name: string, type: string): string | null {
  const hide = /^(?:hide|no|without)([A-Z]\w*)$/.exec(name);
  if (hide !== null && /^boolean\b/.test(type)) return `show${hide[1]}`;
  const end = /^(leading|trailing)[A-Z]\w*$/.exec(name);
  if (end !== null && /ReactNode/.test(type)) return end[1];
  if (LOOK_WORDS.includes(name)) return "variant";
  return null;
}

/** V02: a primitive, or a library hook's options, declares a spelling a vocabulary winner replaced. */
export function checkVocabularyWinners(file: string, source: string): Violation[] {
  if (!readsAsPrimitive(file) && !isLibraryHook(file)) return [];
  const found = new Set<string>();
  for (const decl of propsDeclarations(source, file)) {
    let matched = false;
    for (const w of VOCABULARY_WINNERS) {
      if (w.name !== decl.name) continue;
      if (w.file !== undefined && w.file !== file) continue;
      if (w.except !== undefined && w.except === file) continue;
      if (w.type !== undefined && !w.type.test(decl.type)) continue;
      matched = true;
      found.add(`a props interface declares \`${w.name}\` where the vocabulary says \`${w.winner}\``);
    }
    const winner = matched ? null : patternWinner(decl.name, decl.type);
    if (winner !== null) found.add(`a props interface declares \`${decl.name}\` where the vocabulary says \`${winner}\``);
  }
  for (const m of source.matchAll(ITEM_INTERFACE)) {
    const name = m[1];
    if (name.endsWith("Option")) {
      found.add(`an item type is named \`${name}\` where the vocabulary says \`${name.replace(/Option$/, "Item")}\``);
    }
    const [body] = interfaceBodies(source.slice(m.index ?? 0), new RegExp(ITEM_INTERFACE.source, "g"));
    for (const d of body.matchAll(/(?:^|\n)\s*(?:readonly\s+)?(\w+)\??\s*:/g)) {
      const w = ITEM_VOCABULARY_WINNERS.find((x) => x.name === d[1]);
      if (w !== undefined) {
        found.add(`\`${name}\` declares \`${w.name}\` where the vocabulary says \`${w.winner}\``);
      }
    }
  }
  return [...found].map((detail) => ({ rule: "V02", path: file, detail }));
}

/** V03: a primitive names its saved-state key another way. */
export function checkStateKey(file: string, source: string): Violation[] {
  if (!readsAsPrimitive(file)) return [];
  const found = new Set<string>();
  for (const decl of propsDeclarations(source)) {
    if (STATE_KEY_SPELLINGS.includes(decl.name)) {
      found.add(`a props interface declares \`${decl.name}\` where the key is \`componentStatePreservationKey\``);
    }
  }
  return [...found].map((detail) => ({ rule: "V03", path: file, detail }));
}

/** What a part prop may set after its part's name, and the root's plain spelling of each. */
const PART_PROP_WHATS = ["ariaLabel", "className", "testId"];

/** A suffix after a part-prop word that names no part. */
const NOT_A_PART = new Set(["Prefix"]);

/**
 * The part-first spelling of a prop that puts its part last
 * (`ariaLabelExpand` → `expandAriaLabel`), or null when the name does not.
 */
export function partLastProp(name: string): string | null {
  for (const what of PART_PROP_WHATS) {
    const m = new RegExp(`^${what}([A-Z]\\w*)$`).exec(name);
    if (m === null || NOT_A_PART.has(m[1])) continue;
    const part = m[1].charAt(0).toLowerCase() + m[1].slice(1);
    return `${part}${what.charAt(0).toUpperCase()}${what.slice(1)}`;
  }
  return null;
}

/** V04: a primitive declares a part prop with the part last. */
export function checkPartProps(file: string, source: string): Violation[] {
  if (!readsAsPrimitive(file)) return [];
  const found = new Set<string>();
  for (const decl of propsDeclarations(source)) {
    const winner = partLastProp(decl.name);
    if (winner !== null) {
      found.add(`a props interface declares \`${decl.name}\`, the part last; a part prop is \`${winner}\``);
    }
  }
  return [...found].map((detail) => ({ rule: "V04", path: file, detail }));
}

/** `showRule` → `show-rule`. */
function kebab(name: string): string {
  return name.replace(/[A-Z]/g, (c) => `-${c.toLowerCase()}`);
}

/**
 * Whether `data-<attribute>` is a name the prop that writes it may take: the
 * prop's own, one ending in it, or the prop's last words (a part prop on its
 * part).
 */
export function attributeMatchesProp(attribute: string, prop: string): boolean {
  const k = kebab(prop);
  return attribute === k || attribute.endsWith(`-${k}`) || k.endsWith(`-${attribute}`);
}

/**
 * The hooks no prop names: `data-slot` and `data-testid`, which every element
 * takes, and `data-tug-state-key`, the state-preservation hook the card host
 * and the focus manager read off whatever element carries it.
 */
const HOOK_ATTRIBUTES = new Set(["slot", "testid", "tug-state-key"]);

/** V05: a primitive writes a prop straight to a `data-*` attribute of another name. */
export function checkAttributeNames(file: string, source: string): Violation[] {
  if (!readsAsPrimitive(file)) return [];
  const props = new Set(propsDeclarations(source).map((d) => d.name));
  const found = new Set<string>();
  for (const m of codeOf(source).matchAll(/\bdata-([a-z][a-z0-9-]*)=\{\s*([A-Za-z_]\w*)\s*\}/g)) {
    const [, attribute, prop] = m;
    if (HOOK_ATTRIBUTES.has(attribute) || !props.has(prop)) continue;
    if (!attributeMatchesProp(attribute, prop)) {
      found.add(`\`data-${attribute}\` is written from \`${prop}\`; it takes the prop's name, \`data-${kebab(prop)}\``);
    }
  }
  return [...found].map((detail) => ({ rule: "V05", path: file, detail }));
}

/** The type names a file's `forwardRef<…>` calls expose. */
export function forwardRefTypes(source: string): string[] {
  return [...codeOf(source).matchAll(/\bforwardRef<\s*([\w.]+)/g)].map((m) => m[1]);
}

/** D01: a primitive's `forwardRef` exposes a type named `…Delegate`. */
export function checkHandleName(file: string, source: string): Violation[] {
  if (!readsAsPrimitive(file)) return [];
  return [...new Set(forwardRefTypes(source))]
    .filter((t) => t.endsWith("Delegate"))
    .map((t) => ({
      rule: "D01" as const,
      path: file,
      detail: `\`forwardRef\` exposes \`${t}\`, which names a handle as a delegate; call it \`${t.replace(/Delegate$/, "Handle")}\``,
    }));
}

/** `TugListViewDelegate` → `listView`. */
export function delegateNoun(name: string): string {
  const middle = name.replace(/^Tug/, "").replace(/Delegate$/, "");
  return middle.charAt(0).toLowerCase() + middle.slice(1);
}

/**
 * D02: a member of an exported `Tug…Delegate` interface is not named for the
 * component first, or is spelled `on…`. A member starting with a longer
 * word the noun begins (`application…` for `TugAppDelegate`) is named for it.
 */
export function checkDelegateMethods(file: string, source: string): Violation[] {
  if (!file.startsWith(`${SRC}/`) || !/\.tsx?$/.test(file)) return [];
  if (file.split("/").includes("__tests__") || /\.test\.tsx?$/.test(file)) return [];
  const handles = new Set(forwardRefTypes(source));
  const out: Violation[] = [];
  // Walk the text with its comments blanked, so a `(` or `<` in a member's
  // JSDoc cannot unbalance the depth count.
  const code = blankComments(source);
  for (const m of code.matchAll(/\bexport\s+interface\s+(Tug\w*Delegate)\b[^{]*\{/g)) {
    if (handles.has(m[1])) continue;
    const noun = delegateNoun(m[1]);
    let depth = 1;
    let i = (m.index ?? 0) + m[0].length;
    let top = "";
    for (; i < code.length && depth > 0; i++) {
      const c = code[i];
      if (c === "{" || c === "(" || c === "<") depth++;
      else if (c === "}" || c === ")" || (c === ">" && code[i - 1] !== "=")) depth--;
      if (depth === 1 && c !== "}") top += c;
      else if (depth === 1) top += "\n";
    }
    // A method's parameter list is below the top level, so its `(` is gone
    // and its `)` remains: `estimatedHeightForKind?): number`.
    const members = [...top.matchAll(/(?:^|\n)\s*(?:readonly\s+)?(\w+)\??\s*[():]/g)].map((x) => x[1]);
    const bad = members.filter((name) => /^on[A-Z]/.test(name) || !name.startsWith(noun));
    for (const name of [...new Set(bad)]) {
      out.push({ rule: "D02", path: file, detail: `\`${m[1]}.${name}\` is not named \`${noun}Will…\`, \`${noun}Did…\` or \`${noun}<Question>\`` });
    }
  }
  return out;
}

/** `tug-combo-box.tsx` → `combo-box`. */
function componentBase(file: string): string {
  return path.posix.basename(file, ".tsx").slice("tug-".length);
}

/** `tug-combo-box.tsx` → `TugComboBox`. */
export function componentName(file: string): string {
  return (
    "Tug" +
    componentBase(file)
      .split("-")
      .map((part) => part.charAt(0).toUpperCase() + part.slice(1))
      .join("")
  );
}

/** The file's leading block comment, or `""` when it opens on code. */
export function leadingDocblock(source: string): string {
  return /^\s*(\/\*\*[\s\S]*?\*\/)/.exec(source)?.[1] ?? "";
}

/**
 * The source with its comments removed, so a rule that looks for code — a
 * `forwardRef`, a `data-slot` literal, a `cn(`, a `{...rest}` — is not
 * satisfied by prose that names it. A line comment starts at `//` after
 * whitespace or the line's start, which leaves `http://` in a string alone.
 */
export function codeOf(source: string): string {
  return source.replace(/\/\*[\s\S]*?\*\//g, "").replace(/(^|\s)\/\/.*$/gm, "$1");
}

const HISTORY_MARKERS: { label: string; re: RegExp }[] = [
  { label: "`Phase `", re: /Phase / },
  { label: "`Spec S`", re: /Spec S/ },
  { label: "`[tugplan`", re: /\[tugplan/ },
  { label: "`A2.`", re: /A2\./ },
  { label: "a backticked commit hash", re: /`[0-9a-f]{7,12}`/ },
];

/**
 * Appearance held in `useState`, by the setter that holds it. A setter named
 * here is appearance in that file — a highlight, a measured position, a
 * counter's text — and belongs in a ref and the DOM ([L06]).
 */
export const APPEARANCE_STATE: Record<string, string[]> = {
  [`${TUGWAYS}/tug-label.tsx`]: ["setTruncatedText"],
  [`${TUGWAYS}/tug-combo-box.tsx`]: ["setActiveIndex", "setPos"],
};

/**
 * Whether a primitive's file exports a component named for it: `TugComboBox`
 * from `tug-combo-box.tsx`, by any binding but a context. A file that exports
 * none — a context, a helper module, an imperative API with its provider, a
 * family of parts with no part named for the file — is a module rather than a
 * component, and the component rules C01–C06 do not read it; its docblock
 * rules C07 and C08 still do.
 */
export function exportsComponent(file: string, source: string): boolean {
  const name = componentName(file);
  const binding = new RegExp(`export\\s+(const|function)\\s+${name}\\b([^=\\n]*=\\s*(React\\.)?createContext\\b)?`).exec(source);
  return binding !== null && binding[2] === undefined;
}

/**
 * An `extends` clause that reaches native props: a React props type
 * (`React.ComponentPropsWithoutRef<"div">`, `React.HTMLAttributes<…>`,
 * `Omit<React.…>`), one imported bare (`HTMLAttributes`, `ComponentProps…`,
 * `SVGProps`, `AriaAttributes`), another primitive's `Tug…Props`, or the
 * `…Props` a package exports for the component it wraps (`LucideProps`),
 * each of which carries them. An interface that extends only a local shape
 * does not.
 */
const NATIVE_PROPS =
  /\bextends\b[^]*(?:\bReact\.\w+|\b(?:ComponentProps\w*|\w*HTMLAttributes|SVGProps|AriaAttributes)\b|\bTug\w*Props\b)/;

/** Whether an interface's heritage clause reaches native props ({@link NATIVE_PROPS}). */
function extendsNativeProps(clause: string, source: string): boolean {
  if (NATIVE_PROPS.test(clause)) return true;
  if (!/\bextends\b/.test(clause)) return false;
  for (const m of source.matchAll(/^import\s+(?:type\s+)?[^;]*?\{([^}]*)\}\s*from\s*["']([^"']+)["']/gm)) {
    if (m[2].startsWith(".") || m[2].startsWith("@/")) continue;
    for (const item of m[1].split(",")) {
      const local = item.replace(/^\s*type\s+/, "").split(/\s+as\s+/).pop()?.trim() ?? "";
      if (local.endsWith("Props") && new RegExp(`\\b${local}\\b`).test(clause)) return true;
    }
  }
  return false;
}

/** C01–C09: a primitive is built the way the authoring guide says. */
export function checkStructure(file: string, source: string): Violation[] {
  if (!isPrimitive(file)) return [];
  const out: Violation[] = [];
  const add = (rule: RuleId, detail: string) => out.push({ rule, path: file, detail });
  const component = exportsComponent(file, source);
  const name = `${componentName(file)}Props`;
  const iface = new RegExp(`export\\s+interface\\s+${name}\\b([^{]*)\\{`).exec(source);
  // A component that renders no element of its own — a compound's root that
  // holds state in context for its parts, or a wrapper whose element is the
  // primitive it composes — says so with `@no-element` in its props
  // interface's docblock. The guide extends native props "when wrapping a
  // native element" and forwards its ref to a DOM root, and an element-less
  // component has no root to forward to, name or class, so C02–C05 do not
  // read it; `...rest` (C06) still reaches whatever it composes.
  const noElement = new RegExp(
    `/\\*\\*(?:(?!\\*/)[\\s\\S])*@no-element(?:(?!\\*/)[\\s\\S])*\\*/\\s*export\\s+interface\\s+${name}\\b`,
  ).test(source);
  // A discriminated union cannot be an interface, so `export type TugXProps =`
  // satisfies C01, and it satisfies C02 when one of the interfaces it names
  // in this file has an `extends` clause — the native props reach it there.
  const alias = iface === null ? new RegExp(`export\\s+type\\s+${name}\\b[^=]*=([^;]*);`).exec(source) : null;
  const aliasExtends =
    alias !== null &&
    [...alias[1].matchAll(/\b(Tug\w*Props)\b/g)].some(([, member]) =>
      extendsNativeProps(new RegExp(`interface\\s+${member}\\b([^{]*)\\{`).exec(source)?.[1] ?? "", source),
    );
  if (component && iface === null && alias === null) add("C01", `no \`export interface ${name}\``);
  else if (component && !noElement && iface !== null && !extendsNativeProps(iface[1], source)) {
    add("C02", `\`${name}\` does not extend native props`);
  } else if (component && !noElement && alias !== null && !aliasExtends) {
    add("C02", `\`${name}\` names no interface that extends native props`);
  }
  const code = codeOf(source);
  // C03–C06 read where the guide puts each piece, not whether it appears: the
  // exported binding is a `forwardRef` component (directly, or a cast of a
  // local one, for a generic that `forwardRef` would collapse), the root —
  // the element the slot is written on — composes its `className` with
  // `cn()`, and `{...rest}` is spread on an element rather than into an
  // object.
  const exported = componentName(file);
  const forwardRefBinding = (name: string) =>
    new RegExp(`\\bconst\\s+${name}\\b[^=]*=\\s*(?:React\\.memo\\(\\s*)?(?:React\\.)?forwardRef\\b`).test(code);
  const cast = new RegExp(`export\\s+const\\s+${exported}\\b[^=]*=\\s*(\\w+)\\s+as\\b`).exec(code)?.[1];
  const madeByForwardRef =
    new RegExp(`export\\s+const\\s+${exported}\\b`).test(code) &&
    (forwardRefBinding(exported) || (cast !== undefined && forwardRefBinding(cast)));
  if (component && !noElement && !madeByForwardRef) {
    add("C03", `\`${exported}\` is not created with \`forwardRef\``);
  }
  const slot = `tug-${componentBase(file)}`;
  const roots = slotTags(source, slot);
  if (component && !noElement && roots.length === 0) {
    add("C04", `the root does not carry \`data-slot="${slot}"\``);
  }
  // `className={cn(…)}`, or a name or a call whose value is composed by
  // `cn()`: `const classes = unstyled ? className : cn(…)`, or a builder
  // whose body returns `cn(…)`. The name is read at its declaration, so a
  // root that passes `className` through untouched is not excused by a
  // child's `className={cn(…)}`.
  const cnOn = (tag: string) => {
    if (/className=\{\s*cn\(/.test(tag)) return true;
    const value = /className=\{\s*(\w+)\s*(\()?/.exec(tag);
    if (value === null) return false;
    return value[2] === undefined
      ? new RegExp(`\\b(?:const|let|var)\\s+${value[1]}\\b[^=;]*=[^;]*\\bcn\\(`).test(code)
      : new RegExp(`function\\s+${value[1]}\\b[^{]*\\{[^}]*\\breturn\\s+cn\\(`).test(code);
  };
  // A missing root is C04's; C05 judges the class of a root that exists.
  if (component && !noElement && roots.length > 0 && !roots.some(cnOn)) {
    add("C05", "the root's `className` is not composed with `cn()`");
  }
  if (component && restSpreadTags(source).length === 0) add("C06", "no element spreads `{...rest}`");
  const doc = leadingDocblock(source);
  if (doc === "") add("C07", "the module does not open with a docblock");
  const history = HISTORY_MARKERS.filter((m) => m.re.test(doc)).map((m) => m.label);
  if (history.length > 0) add("C08", `the leading docblock carries history: ${history.join(", ")}`);
  for (const setter of APPEARANCE_STATE[file] ?? []) {
    if (new RegExp(`,\\s*${setter}\\s*\\]\\s*=\\s*(React\\.)?useState\\b`).test(source)) {
      add("C09", `\`${setter}\` holds appearance in \`useState\``);
    }
  }
  return out;
}

/**
 * The callbacks a command would travel, which [L11] sends through the chain
 * instead. `onClick` is absent: a press private to its view may take it.
 */
export const ACTION_CALLBACKS = [
  "onCheckedChange",
  "onPressedChange",
  "onSelect",
  "onSelectSlot",
  "onSelectOption",
  "onClose",
  "onChange",
  "onSubmit",
  "onSettle",
];

/** L11: an exported props interface of a primitive declares a command callback. */
export function checkCallbacks(file: string, source: string): Violation[] {
  if (!readsAsPrimitive(file)) return [];
  const found = new Set<string>();
  for (const body of propsInterfaceBodies(source, true)) {
    for (const name of ACTION_CALLBACKS) {
      if (new RegExp(`(^|\\n)\\s*${name}\\??\\s*:`).test(body)) found.add(name);
    }
  }
  return [...found].map((name) => ({
    rule: "L11",
    path: file,
    detail: `a props interface declares \`${name}\``,
  }));
}

/**
 * M01: the spellings each usage model replaced, as a pattern over code with
 * its comments blanked, and the model that replaced it.
 */
export const REMOVED_USAGE: ReadonlyArray<{ re: RegExp; use: string }> = [
  { re: /\bpresentAlertSheet\w*/g, use: "ask through `useTugConfirm`'s `ask`" },
  { re: /\bTugRadioItem\w*/g, use: "give `TugRadioGroup` its `items`" },
  { re: /\bTugPaneBulletinApi\b/g, use: "`useTugPaneBulletin()` returns a `TugPaneBulletinRaise`" },
  { re: /\bbulletin\s*\.\s*(?:success|danger|caution)\b/g, use: "`bulletin(message, { tone })`" },
];

/**
 * M01's tone methods: a member a bulletin primitive's exported interface may
 * not declare. {@link interfaceBodies} keeps a method's closing paren and
 * drops what was inside it, so a method reads `success): string`.
 */
const TONE_METHOD = /(^|\n)\s*(success|danger|caution)\??\s*[:()]/;

/**
 * M01: what `useTugConfirm` is built from, which a feature file may not import.
 * A question is asked through `ask(…, "alert")` or a sheet or an anchor.
 */
export const LIBRARY_ASK_HANDLES = ["useTugAlert", "useOptionalTugAlert", "TugAlertHandle", "TugConfirmPopoverHandle"] as const;

const IMPORT_CLAUSE_RE = /^[ \t]*(?:import|export)\b([^;"'`]*?)\bfrom\s*["'][^"']+["']/gm;
const ASK_HANDLE_RE = new RegExp(`\\b(${LIBRARY_ASK_HANDLES.join("|")})\\b`, "g");

/** Whether a file is feature code: under `tugdeck/src`, outside the library, the gallery and the tests. */
function isFeatureFile(file: string): boolean {
  return (
    file.startsWith(`${SRC}/`) &&
    /\.tsx?$/.test(file) &&
    !inLibrary(file) &&
    !isGalleryCard(file) &&
    !file.split("/").includes("__tests__") &&
    !/\.test\.tsx?$/.test(file)
  );
}

/** M01: a removed usage-model spelling, anywhere under `tugdeck/src`. */
export function checkUsageModel(file: string, source: string): Violation[] {
  if (!file.startsWith(`${SRC}/`)) return [];
  const code = blankComments(source);
  const lineAt = (index: number) => code.slice(0, index).split("\n").length;
  const out: Violation[] = [];
  for (const { re, use } of REMOVED_USAGE) {
    for (const m of code.matchAll(re)) {
      out.push({ rule: "M01", path: file, detail: `\`${m[0]}\` at line ${lineAt(m.index ?? 0)}; ${use}` });
    }
  }
  if (isFeatureFile(file)) {
    for (const clause of code.matchAll(IMPORT_CLAUSE_RE)) {
      for (const m of clause[1].matchAll(ASK_HANDLE_RE)) {
        out.push({
          rule: "M01",
          path: file,
          detail: `imports \`${m[1]}\` at line ${lineAt(clause.index ?? 0)}; ask through \`useTugConfirm\`'s \`ask\``,
        });
      }
    }
  }
  if (readsAsPrimitive(file) && /bulletin/.test(path.posix.basename(file))) {
    for (const body of interfaceBodies(code, /\bexport\s+interface\s+\w+\b[^{]*\{/g)) {
      const m = TONE_METHOD.exec(body);
      if (m !== null) {
        out.push({ rule: "M01", path: file, detail: `an exported interface declares the tone method \`${m[2]}\`; tone is an option` });
      }
    }
  }
  return out;
}

const API_TYPE = /\bexport\s+(?:type|interface)\s+(\w+Api)\b/g;

/** M02: a library module exports a type or interface named `…Api`. */
export function checkApiType(file: string, source: string): Violation[] {
  if (!inLibrary(file) || /\.test\.tsx?$/.test(file)) return [];
  return [...blankComments(source).matchAll(API_TYPE)].map((m) => ({
    rule: "M02" as const,
    path: file,
    detail: `exports \`${m[1]}\``,
  }));
}

/** P01: the press names `onPress` / `on<Part>Press` replaced. */
export const PRESS_SPELLINGS = ["onActivate", "onOpen", "onDismiss"];

/** P01: an exported props interface of a primitive declares a replaced press name. */
export function checkPressCallbacks(file: string, source: string): Violation[] {
  if (!readsAsPrimitive(file)) return [];
  const found = new Set<string>();
  for (const body of propsInterfaceBodies(source, true)) {
    for (const name of PRESS_SPELLINGS) {
      if (new RegExp(`(^|\\n)\\s*${name}\\??\\s*:`).test(body)) found.add(name);
    }
  }
  return [...found].map((name) => ({
    rule: "P01" as const,
    path: file,
    detail: `a props interface declares \`${name}\`; a press is \`onPress\` or \`on<Part>Press\``,
  }));
}

/**
 * The authoring guide's code held to the same [L11] list. A fenced
 * TypeScript block in the guide that declares, in a props interface, a
 * callback the chain carries instead teaches the shape the checker refuses
 * in a primitive. Returns one line per problem, naming the block's opening
 * line; empty means the guide's interfaces are clean. Nothing is
 * allowlisted. The one exemption is the guide's own counter-example: a
 * declaration whose line carries `❌` is the guide showing what not to write.
 */
export function checkGuide(markdown: string): string[] {
  const problems: string[] = [];
  const lines = markdown.split("\n");
  for (let i = 0; i < lines.length; i++) {
    if (!/^```(ts|tsx|typescript)\s*$/.test(lines[i])) continue;
    const open = i + 1;
    const body: string[] = [];
    for (i++; i < lines.length && !/^```\s*$/.test(lines[i]); i++) body.push(lines[i]);
    for (const iface of propsInterfaceBodies(body.join("\n"))) {
      for (const line of iface.split("\n")) {
        if (line.includes("❌")) continue;
        for (const name of ACTION_CALLBACKS) {
          if (new RegExp(`^\\s*${name}\\??\\s*:`).test(line)) {
            problems.push(`guide line ${open}: a props interface declares \`${name}\`, which [L11] sends through the chain`);
          }
        }
      }
    }
  }
  return problems;
}

/**
 * The source with every comment blanked to spaces, newlines kept, so an
 * offset into it is an offset into the file and a line number reads true.
 */
export function blankComments(source: string): string {
  return source
    .replace(/\/\*[\s\S]*?\*\//g, (m) => m.replace(/[^\n]/g, " "))
    .replace(/(^|\s)\/\/.*$/gm, (m, lead: string) => lead + " ".repeat(m.length - lead.length));
}

/**
 * The text with everything inside `{…}` and inside a quoted attribute value
 * blanked, so what remains is a tag's attribute names at its own level.
 */
function attributeLevel(text: string): string {
  let out = "";
  let depth = 0;
  let quote: string | null = null;
  for (const c of text) {
    if (quote !== null) {
      out += c === quote ? c : " ";
      if (c === quote) quote = null;
    } else if (c === "{") {
      depth++;
      out += " ";
    } else if (c === "}") {
      depth = Math.max(0, depth - 1);
      out += " ";
    } else if (depth > 0) {
      out += c === "\n" ? c : " ";
    } else {
      if (c === '"' || c === "'") quote = c;
      out += c;
    }
  }
  return out;
}

/** One JSX opening tag that spreads `{...rest}`, split at the spread. */
export interface RestSpreadTag {
  /** The tag's name: `div`, `Comp`, `LabelPrimitive.Root`. */
  name: string;
  /** The 1-based line of the spread. */
  line: number;
  /** The tag's attributes before the spread, at the tag's own level. */
  before: string;
  /** The tag's attributes after the spread, at the tag's own level. */
  after: string;
}

/**
 * The JSX opening tag an attribute at `at` sits in, scanning forward for its
 * close from `from`: the offsets of its `<` and its `>`, or `null` when the
 * text at `at` is not inside a tag's attributes — walking back from it meets
 * an enclosing `{` or the end of a statement before it meets a `<`.
 */
function openingTagAround(code: string, at: number, from: number): { start: number; end: number } | null {
  let depth = 0;
  let start = -1;
  for (let i = at - 1; i >= 0; i--) {
    const c = code[i];
    if (c === "}") depth++;
    else if (c === "{") {
      if (depth === 0) break;
      depth--;
    } else if (depth === 0 && (c === ";" || c === ">")) break;
    else if (depth === 0 && c === "<" && /[A-Za-z]/.test(code[i + 1] ?? "")) {
      start = i;
      break;
    }
  }
  if (start < 0) return null;
  let quote: string | null = null;
  depth = 0;
  for (let i = from; i < code.length; i++) {
    const c = code[i];
    if (quote !== null) {
      if (c === quote) quote = null;
    } else if (c === "{") depth++;
    else if (c === "}") depth--;
    else if (depth === 0 && (c === '"' || c === "'")) quote = c;
    else if (depth === 0 && c === ">") return { start, end: i };
  }
  return null;
}

/**
 * Every JSX opening tag that carries the primitive's slot as an attribute —
 * `data-slot="tug-x"`, `data-slot={dataSlot ?? "tug-x"}`, or the name a
 * destructured `"data-slot": slot = "tug-x"` binds — with its text. These are
 * the primitive's root: the element its identity is written on.
 */
export function slotTags(source: string, slot: string): string[] {
  const code = blankComments(source);
  const bound = new RegExp(`"data-slot":\\s*(\\w+)\\s*=\\s*"${slot}"`).exec(code)?.[1];
  const forms = [`"${slot}"`, `\\{\\w+\\s*\\?\\?\\s*"${slot}"\\}`];
  if (bound !== undefined) forms.push(`\\{${bound}\\}`);
  const out: string[] = [];
  for (const m of code.matchAll(new RegExp(`(?<=\\s)data-slot=(?:${forms.join("|")})`, "g"))) {
    const at = m.index ?? 0;
    const tag = openingTagAround(code, at, at);
    if (tag !== null) out.push(code.slice(tag.start, tag.end + 1));
  }
  return out;
}

/**
 * Every JSX opening tag in the source that spreads `{...rest}` among its
 * attributes. An object spread (`{ ...rest, x }`, `const p = {...rest}`) is
 * not a tag's and is not returned: walking back from it meets an enclosing
 * `{` or the end of a statement before it meets a `<`.
 */
export function restSpreadTags(source: string): RestSpreadTag[] {
  const code = blankComments(source);
  const out: RestSpreadTag[] = [];
  for (const m of code.matchAll(/\{\s*\.\.\.rest\s*\}/g)) {
    const at = m.index ?? 0;
    const from = at + m[0].length;
    const tag = openingTagAround(code, at, from);
    if (tag === null) continue;
    const { start, end } = tag;
    const name = /^<([\w.]+)/.exec(code.slice(start))?.[1] ?? "?";
    out.push({
      name,
      line: code.slice(0, at).split("\n").length,
      before: attributeLevel(code.slice(start + 1 + name.length, at)),
      after: attributeLevel(code.slice(from, end)),
    });
  }
  return out;
}

/**
 * R01, R02 and R03: the root order. A tag that spreads `{...rest}` writes its
 * `data-slot` before the spread, and no handler, role, ARIA or other `data-*`
 * before it.
 */
export function checkRootOrder(file: string, source: string): Violation[] {
  if (!readsAsPrimitive(file)) return [];
  const out: Violation[] = [];
  for (const tag of restSpreadTags(source)) {
    if (/(^|\s)data-slot\s*=/.test(tag.after)) {
      out.push({ rule: "R01", path: file, detail: `<${tag.name}> at line ${tag.line} writes \`data-slot\` after \`{...rest}\`` });
    }
    for (const h of tag.before.matchAll(/(?:^|\s)(on[A-Z]\w*)\s*=/g)) {
      out.push({ rule: "R02", path: file, detail: `<${tag.name}> at line ${tag.line} writes \`${h[1]}\` before \`{...rest}\`` });
    }
    for (const a of tag.before.matchAll(/(?:^|\s)(role|aria-[\w-]+|data-(?!slot(?![\w-]))[\w-]+)(?=\s*=|\s|$)/g)) {
      out.push({ rule: "R03", path: file, detail: `<${tag.name}> at line ${tag.line} writes \`${a[1]}\` before \`{...rest}\`` });
    }
  }
  return out;
}

/** Every per-file rule over one file. */
export function checkFile(file: string, source: string): Violation[] {
  return [
    ...checkInternalImport(file, source),
    ...checkPrimitiveStore(file, source),
    ...checkPrefixPlacement(file),
    ...checkTier(file, source),
    ...checkSplitDoor(file, source),
    ...checkStructure(file, source),
    ...checkVocabulary(file, source),
    ...checkVocabularyWinners(file, source),
    ...checkStateKey(file, source),
    ...checkPartProps(file, source),
    ...checkAttributeNames(file, source),
    ...checkCallbacks(file, source),
    ...checkUsageModel(file, source),
    ...checkApiType(file, source),
    ...checkPressCallbacks(file, source),
    ...checkHandleName(file, source),
    ...checkDelegateMethods(file, source),
    ...checkRootOrder(file, source),
    ...checkRawControls(file, source),
  ];
}

/** The controls the library draws, which feature code never makes raw. */
const CONTROLS = new Set(["button", "input", "textarea", "select"]);
// The library's DOM press: it lives in `lib/` only because `lib/` may not
// import components, and `TugPressable` re-exports it.
const DOM_PRESS = `${SRC}/lib/pressable-dom.ts`;
// The intrinsic elements a press with a `tabIndex` belongs on already.
const INTERACTIVE = new Set([...CONTROLS, "a", "summary", "option"]);
// A JSX opening tag: its name, intrinsic (lowercase) or a component.
const TAG_RE = /<([A-Za-z][\w.-]*)(?=[\s/>])/g;
// `createElement` of a control on `React` or on a document.
const CREATE_CONTROL_RE =
  /\b(?:React|document|[\w$]*[dD]ocument)\s*\.\s*createElement\(\s*(["'`])(button|input|textarea|select)\1/g;
// A role set from script.
const SET_ROLE_RE = /\.setAttribute\(\s*["']role["']\s*,\s*([^)]*?)\s*\)/g;
const LITERAL_RE = /^(?:"([^"]*)"|'([^']*)'|`([^`$]*)`)$/;

/** The text a string literal holds, or null when the expression is not one. */
function literalOf(expression: string): string | null {
  const m = LITERAL_RE.exec(expression.trim());
  return m === null ? null : (m[1] ?? m[2] ?? m[3] ?? "");
}

/**
 * The literals an expression can take: one literal, or a conditional
 * (`cond ? "a" : "b"`, chained) whose every branch is one. Null when the
 * expression can take a value that cannot be read.
 */
function literalsOf(expression: string): string[] | null {
  const one = literalOf(expression);
  if (one !== null) return [one];
  const split = splitTop(expression, "?");
  if (split.length < 2) return null;
  const branches = splitTop(split.slice(1).join("?"), ":");
  if (branches.length !== 2) return null;
  const first = literalOf(branches[0]);
  const rest = literalsOf(branches[1]);
  return first === null || rest === null ? null : [first, ...rest];
}

/** Split on a character outside brackets and quotes; a `?` of `?.` or `??` is no conditional. */
function splitTop(text: string, sep: string): string[] {
  const out: string[] = [];
  let depth = 0;
  let quote: string | null = null;
  let start = 0;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (quote !== null) {
      if (c === "\\") i++;
      else if (c === quote) quote = null;
    } else if (c === '"' || c === "'" || c === "`") quote = c;
    else if (c === "(" || c === "[" || c === "{") depth++;
    else if (c === ")" || c === "]" || c === "}") depth--;
    else if (depth === 0 && c === sep && !(sep === "?" && (text[i + 1] === "." || text[i + 1] === "?" || text[i - 1] === "?"))) {
      out.push(text.slice(start, i));
      start = i + 1;
    }
  }
  out.push(text.slice(start));
  return out;
}

/** The attributes of the JSX tag opened at `from`: the text to its closing `>`, braces and quotes skipped. */
function tagAttributes(code: string, from: number): string {
  let depth = 0;
  let quote: string | null = null;
  for (let i = from; i < code.length; i++) {
    const c = code[i];
    if (quote !== null) {
      if (c === "\\") i++;
      else if (c === quote) quote = null;
    } else if (c === '"' || c === "'" || c === "`") quote = c;
    else if (c === "{") depth++;
    else if (c === "}") depth--;
    else if (c === ">" && depth === 0) return code.slice(from, i);
  }
  return "";
}

/** A top-level attribute's value as written: `"…"`, `'…'`, or the expression inside `{…}`; null when absent. */
function attributeValue(attributes: string, name: string): string | null {
  const m = new RegExp(`(?:^|\\s)${name}\\s*=\\s*`).exec(attributes);
  if (m === null) return null;
  const at = m.index + m[0].length;
  const open = attributes[at];
  if (open === '"' || open === "'") {
    const end = attributes.indexOf(open, at + 1);
    return end < 0 ? null : attributes.slice(at, end + 1);
  }
  if (open !== "{") return null;
  let depth = 0;
  for (let i = at; i < attributes.length; i++) {
    if (attributes[i] === "{") depth++;
    else if (attributes[i] === "}" && --depth === 0) return attributes.slice(at + 1, i).trim();
  }
  return null;
}

/** Whether a tag's attributes name one, by itself or with a value. */
function hasAttribute(attributes: string, name: string): boolean {
  return new RegExp(`(?:^|\\s)${name}(?=[\\s=/]|$)`).test(attributes);
}

/**
 * U01: the raw controls a feature `.ts` or `.tsx` makes, one violation per
 * site, each named with its line. Comments are blanked line for line first,
 * so prose that names a `<button>` is not one and the lines still count true.
 * The JSX shapes are read in a `.tsx` alone; `createElement` and a role set
 * by `setAttribute` in either. A `role` on a component is the component's
 * own prop (a tone, as on `TugButton`), so only `role="button"` is read there;
 * on an intrinsic element any role that is not a literal is counted, since
 * what it makes the element cannot be read.
 */
export function checkRawControls(file: string, source: string): Violation[] {
  if (!/\.tsx?$/.test(file) || inLibrary(file) || isGalleryCard(file) || file === DOM_PRESS) return [];
  if (file.split("/").includes("__tests__") || /\.test\.tsx?$/.test(file)) return [];
  const code = source
    .replace(/\/\*[\s\S]*?\*\//g, (m) => m.replace(/[^\n]/g, " "))
    .replace(/(^|\s)\/\/.*$/gm, (m, lead: string) => lead + " ".repeat(m.length - lead.length));
  const lineAt = (index: number) => code.slice(0, index).split("\n").length;
  const out: { at: number; detail: string }[] = [];
  if (file.endsWith(".tsx")) {
    for (const m of code.matchAll(TAG_RE)) {
      const at = m.index ?? 0;
      const tag = m[1];
      const intrinsic = /^[a-z]/.test(tag);
      if (intrinsic && CONTROLS.has(tag)) out.push({ at, detail: `raw <${tag}>` });
      const attributes = tagAttributes(code, at + m[0].length);
      const role = attributeValue(attributes, "role");
      if (role !== null) {
        const literals = role.startsWith('"') || role.startsWith("'") ? [role.slice(1, -1)] : literalsOf(role);
        if (literals?.includes("button")) out.push({ at, detail: 'hand-made role="button"' });
        else if (literals === null && intrinsic) out.push({ at, detail: `non-literal role on <${tag}>` });
      }
      if (intrinsic && !INTERACTIVE.has(tag) && hasAttribute(attributes, "onClick") && hasAttribute(attributes, "tabIndex")) {
        out.push({ at, detail: `onClick with tabIndex on <${tag}>` });
      }
    }
  }
  for (const m of code.matchAll(CREATE_CONTROL_RE)) {
    out.push({ at: m.index ?? 0, detail: `createElement("${m[2]}")` });
  }
  for (const m of code.matchAll(SET_ROLE_RE)) {
    const literals = literalsOf(m[1]);
    if (literals?.includes("button")) out.push({ at: m.index ?? 0, detail: 'hand-made role="button"' });
    else if (literals === null) out.push({ at: m.index ?? 0, detail: "non-literal role" });
  }
  return out
    .sort((a, b) => a.at - b.at)
    .map(({ at, detail }) => ({ rule: "U01" as const, path: file, detail: `${detail} at line ${lineAt(at)}` }));
}

/**
 * U02, U03 and U05 over the stylesheets, from the sites the reach and token
 * reports already sort: each true-reach feature selector is a U02, each
 * assignment of a library token that is not a knob, or of a knob through an
 * alias, a U03, and each library restyle a U05. The sites are passed in, so
 * this module reads no stylesheet and imports neither report.
 */
export function checkConsumerCss(reach: ReachSite[], tokens: TokenSite[], libraryReach: ReachSite[] = []): Violation[] {
  return [
    ...reach
      .filter((s) => s.kind === "reach")
      .map((s) => ({
        rule: "U02" as const,
        path: s.file,
        detail: `\`${s.selector}\` at line ${s.line} reaches into ${s.targets.join(", ")}`,
      })),
    ...tokens
      .filter((s) => s.library && (!s.knob || s.alias))
      .map((s) => ({
        rule: "U03" as const,
        path: s.file,
        detail: s.knob
          ? `knob \`${s.token}\` at line ${s.line} is set through an alias (\`${s.value}\`); set it to a value`
          : `\`${s.token}\` at line ${s.line} overrides a library token that is no knob`,
      })),
    ...libraryReach.map((s) => ({
      rule: "U05" as const,
      path: s.file,
      detail: `\`${s.selector}\` at line ${s.line} restyles ${s.targets.join(", ")}`,
    })),
  ];
}

/**
 * U04 over the prefixed feature names `featurePrefixNames` sorts: one
 * violation for each name in each file that styles or writes it, at the
 * first line it stands on there. The names are passed in, so this module
 * reads no stylesheet.
 */
export function checkFeaturePrefix(names: PrefixName[]): Violation[] {
  const out: Violation[] = [];
  for (const n of names) {
    const lines = new Map<string, number>();
    for (const s of n.sites) if (!lines.has(s.file) || s.line < (lines.get(s.file) ?? 0)) lines.set(s.file, s.line);
    for (const [file, line] of lines) {
      out.push({
        rule: "U04",
        path: file,
        detail: `${n.kind} \`${n.name}\` at line ${line} wears the library's prefix, and the library neither styles nor writes it`,
      });
    }
  }
  return out.sort((a, b) => a.path.localeCompare(b.path) || a.detail.localeCompare(b.detail));
}

/**
 * U04's second clause over the one-segment feature names `featureBareNames`
 * sorts: one violation for each name in each file that styles or writes it,
 * at the first line it stands on there.
 */
export function checkFeatureBare(names: BareName[]): Violation[] {
  const out: Violation[] = [];
  for (const n of names) {
    const lines = new Map<string, number>();
    for (const s of n.sites) if (!lines.has(s.file) || s.line < (lines.get(s.file) ?? 0)) lines.set(s.file, s.line);
    for (const [file, line] of lines) {
      out.push({
        rule: "U04",
        path: file,
        detail: `${n.kind} \`${n.name}\` at line ${line} is one segment; a feature name carries its owner's stem`,
      });
    }
  }
  return out.sort((a, b) => a.path.localeCompare(b.path) || a.detail.localeCompare(b.detail));
}

/** Whether a file is a gallery card: `components/tugways/cards/gallery-*.tsx`. */
export function isGalleryCard(file: string): boolean {
  const base = path.posix.basename(file);
  return (
    path.posix.dirname(file) === `${TUGWAYS}/cards` && base.startsWith("gallery-") && base.endsWith(".tsx")
  );
}

/**
 * The primitives a gallery page declares it is the page of: the names on its
 * `@shows tug-<name>` lines, read from the page's leading docblock alone, so
 * a sample string or a later comment that happens to hold the words is not a
 * declaration.
 */
export function showsOf(source: string): string[] {
  return [...leadingDocblock(source).matchAll(/^\s*\*?\s*@shows\s+(tug-[a-z0-9-]+)\s*$/gm)].map((m) => m[1]);
}

/**
 * G01: every top-level primitive has exactly one gallery page. A page is
 * "of" a primitive when its header docblock carries `@shows tug-<name>` for
 * it, and holds it when its code or a module it imports names the primitive;
 * importing a primitive alone is not showing it. A primitive no page
 * declares, one two pages declare, a page declaring a name that is no
 * top-level primitive, and a page declaring one it never draws each fail.
 */
export function checkGallery(files: { path: string; source: string }[]): Violation[] {
  const primitives = new Set(files.filter((f) => isTopLevelPrimitive(f.path)).map((f) => f.path));
  const codes = new Map(files.map((f) => [f.path, codeOf(f.source)]));
  const pagesOf = new Map<string, string[]>();
  const out: Violation[] = [];
  for (const f of files) {
    if (!isGalleryCard(f.path)) continue;
    // What the page draws: its own code and the code of each module it
    // imports, so a page built from gallery sections, or one that draws a
    // primitive through its hook, still holds what it declares.
    const drawn = [
      codes.get(f.path) ?? "",
      ...resolvedImports(f.path, f.source).map(
        (r) => codes.get(`${r}.tsx`) ?? codes.get(`${r}.ts`) ?? codes.get(`${r}/index.ts`) ?? "",
      ),
    ];
    for (const name of showsOf(f.source)) {
      const target = `${TUGWAYS}/${name}.tsx`;
      if (!primitives.has(target)) {
        out.push({ rule: "G01", path: f.path, detail: `shows ${name}, which is no top-level primitive` });
        continue;
      }
      if (!drawn.some((code) => namesSlot(code, name))) {
        out.push({ rule: "G01", path: f.path, detail: `declares it shows ${name} but neither imports it nor names its slot` });
        continue;
      }
      const pages = pagesOf.get(target) ?? [];
      if (!pages.includes(f.path)) pages.push(f.path);
      pagesOf.set(target, pages);
    }
  }
  for (const p of [...primitives].sort()) {
    const pages = pagesOf.get(p) ?? [];
    if (pages.length === 0) out.push({ rule: "G01", path: p, detail: "no gallery page shows it" });
    else if (pages.length > 1) {
      const names = pages.map((page) => path.posix.basename(page)).sort().join(", ");
      out.push({ rule: "G01", path: p, detail: `shown by ${pages.length} gallery pages: ${names}` });
    }
  }
  return out;
}

// `export { … } from "x"` and `export type { … } from "x"`, with the names in
// the braces captured.
export const NAMED_REEXPORT_RE = /^[ \t]*export\s+(?:type\s+)?\{([^}]*)\}\s*from\s*["']([^"']+)["']/gm;

/**
 * A primitive's source read together with the module its props live in.
 *
 * A component split into parts may declare `Tug<Name>Props` in a module of
 * its own and re-export it (`export type { TugXProps } from "./tug-x/types"`).
 * The props rules — C01, C02, V01–V04, L11 — read the props where they are
 * declared, and a split must not take them out of reach, so the module that
 * re-export names is appended to the primitive's source. Any other file, a
 * primitive that declares its props itself, or a re-export from a module the
 * tree does not hold, is returned unchanged.
 */
export function withPropsModule(file: string, source: string, sources: Map<string, string>): string {
  const module = propsModuleOf(file, source, sources);
  return module === null ? source : `${source}\n${sources.get(module)}`;
}

/**
 * The path of the module a primitive re-exports its `Tug<Name>Props` from,
 * when the tree holds it; null for any other file, or a primitive that
 * declares its props itself. {@link withPropsModule} appends that module to
 * the primitive's source.
 */
export function propsModuleOf(file: string, source: string, sources: Map<string, string>): string | null {
  if (!isPrimitive(file)) return null;
  const name = `${componentName(file)}Props`;
  for (const m of source.matchAll(NAMED_REEXPORT_RE)) {
    if (!new RegExp(`\\b${name}\\b`).test(m[1])) continue;
    const resolved = resolveSpecifier(file, m[2]);
    if (resolved === null) continue;
    for (const candidate of [`${resolved}.ts`, `${resolved}.tsx`]) {
      if (sources.has(candidate)) return candidate;
    }
  }
  return null;
}

/**
 * The modules a top-level primitive is made of: those under its own
 * directory (`tug-x/` beside `tug-x.tsx`) that it imports, and the ones
 * those import in turn, each once. Empty for anything else.
 */
export function ownParts(file: string, sources: Map<string, string>): string[] {
  if (!isTopLevelPrimitive(file)) return [];
  const dir = `${file.replace(/\.tsx$/, "")}/`;
  const out: string[] = [];
  const seen = new Set<string>();
  const visit = (from: string, source: string): void => {
    for (const target of resolvedImports(from, source)) {
      if (!target.startsWith(dir) || seen.has(target)) continue;
      seen.add(target);
      const part = sources.has(`${target}.ts`) ? `${target}.ts` : `${target}.tsx`;
      const partSource = sources.get(part);
      if (partSource === undefined) continue;
      out.push(part);
      visit(part, partSource);
    }
  };
  visit(file, sources.get(file) ?? "");
  return out;
}

/**
 * T02 through a primitive's parts: a store or feature module one of its
 * {@link ownParts} imports is the primitive's reach, so splitting a
 * primitive cannot take it out of the rule's sight. Each is charged once,
 * and not at all when the primitive's own file already imports it.
 */
export function checkPartsStore(file: string, sources: Map<string, string>): Violation[] {
  const own = new Set(resolvedImports(file, sources.get(file) ?? ""));
  const found = new Set<string>();
  for (const part of ownParts(file, sources)) {
    for (const target of resolvedImports(part, sources.get(part) ?? "")) {
      if ((isDomainStore(target) || isFeatureModule(target)) && !own.has(target)) found.add(target);
    }
  }
  return [...found].map((target) => ({ rule: "T02", path: file, detail: target }));
}

/** The rules that read a primitive's props, which {@link withPropsModule} keeps in reach. */
const PROPS_RULES = new Set<RuleId>(["C01", "C02", "V01", "V02", "V03", "V04", "L11", "P01"]);

/** Every rule over the whole tree: the per-file rules and G01. */
export function checkTree(files: { path: string; source: string }[]): Violation[] {
  const sources = new Map(files.map((f) => [f.path, f.source]));
  // A props module is read into its primitive, which carries its props-rule
  // violations; a primitive module ({@link isPrimitiveModule}) is also read on
  // its own, and must not be charged a second time for the same props.
  const charged = new Set(
    files.map((f) => propsModuleOf(f.path, f.source, sources)).filter((m): m is string => m !== null),
  );
  return [
    ...files
      .flatMap((f) => checkFile(f.path, withPropsModule(f.path, f.source, sources)))
      .filter((v) => !(charged.has(v.path) && PROPS_RULES.has(v.rule))),
    ...files.flatMap((f) => checkPartsStore(f.path, sources)),
    ...checkGallery(files),
  ];
}

/**
 * The primitive a file belongs to: a primitive is its own, a module under a
 * split primitive's `tug-<name>/` directory belongs to `tug-<name>.tsx`, and
 * any other file belongs to none.
 */
export function primitiveOf(file: string): string | null {
  if (isPrimitive(file)) return file;
  if (isPrimitiveModule(file)) return `${path.posix.dirname(file)}.tsx`;
  return null;
}

/**
 * Born clean: one problem for each allowlist entry, under any rule, whose
 * file is a primitive outside the baseline or a module of one. The existing
 * entries are debts of the old library; a new primitive's are a choice.
 */
export function bornClean(allowlist: Allowlist, baseline: ReadonlySet<string>): string[] {
  const problems: string[] = [];
  for (const [rule, entries] of Object.entries(allowlist)) {
    for (const file of Object.keys(entries ?? {})) {
      const primitive = primitiveOf(file);
      if (primitive === null || baseline.has(primitive)) continue;
      const of = primitive === file ? "is a new primitive" : `belongs to the new primitive ${primitive}`;
      problems.push(`${rule} ${file}: ${of}, and a new primitive is born clean; fix the violation rather than listing it`);
    }
  }
  return problems.sort();
}

/** Each baseline entry that names no primitive in the tree, which the list must lose. */
export function baselineStaleness(baseline: Iterable<string>, files: { path: string }[]): string[] {
  const present = new Set(files.map((f) => f.path).filter(isPrimitive));
  return [...baseline]
    .filter((p) => !present.has(p))
    .sort()
    .map((p) => `baseline ${p}: names no primitive in the tree; remove it from component-baseline.json`);
}

/** The paths named on `@covers` lines in a test's source. */
export function coversOf(source: string): string[] {
  return [...source.matchAll(/^\s*\*?\s*@covers\s+(\S+)\s*$/gm)].map((m) => m[1]);
}

/**
 * Whether code names `tug-<name>` as a whole word: the primitive's root
 * `data-slot`, or its module in an import. A part slot (`tug-<name>-row`)
 * is another name, and so is a longer primitive's.
 */
export function namesSlot(code: string, name: string): boolean {
  return new RegExp(`(?<![\\w-])${name}(?![\\w-])`).test(code);
}

/**
 * Whether code reaches `tug-<name>` by any name headed with it: its root
 * slot, a part slot (`tug-<name>-row`), its gallery page's test ids
 * (`gallery-tug-<name>-tile`), or its module in an import. A longer name that
 * is itself another primitive's (`tug-popup-menu` for `tug-popup`) is not a
 * reach of the shorter.
 */
export function reachesPrimitive(code: string, name: string, primitives: ReadonlySet<string>): boolean {
  for (const m of code.matchAll(new RegExp(`(?<![a-z0-9])${name}((?:-[a-z0-9]+)*)`, "g"))) {
    let longer = name;
    let other = false;
    for (const part of m[1].split("-").slice(1)) {
      longer = `${longer}-${part}`;
      if (primitives.has(longer)) other = true;
    }
    if (!other) return true;
  }
  return false;
}

/**
 * The covers a test makes good on. A cover of a primitive, or of a module
 * under a split primitive's directory, holds only when the test's code
 * (its comments, and so its own `@covers` lines, removed) reaches the
 * primitive by name ({@link reachesPrimitive}); a docblock line alone covers
 * nothing. A cover of any other file is held as written. `primitives` is the
 * set of every primitive's `tug-<name>`, and `helpers` the source of each
 * module the test imports, whose code counts as the test's.
 */
export function heldCovers(source: string, primitives: ReadonlySet<string> = new Set(), helpers: string[] = []): string[] {
  const code = [source, ...helpers].map(codeOf).join("\n");
  return coversOf(source).filter((p) => {
    const primitive = primitiveOf(p);
    return primitive === null || reachesPrimitive(code, path.posix.basename(primitive, ".tsx"), primitives);
  });
}

/**
 * N01: every primitive outside the baseline is named by an `@covers` line
 * in a real-app test. `covered` holds every path the app-tests hold a cover
 * of ({@link heldCovers}).
 */
export function checkNewPrimitiveTests(
  files: { path: string }[],
  baseline: ReadonlySet<string>,
  covered: ReadonlySet<string>,
): Violation[] {
  return files
    .map((f) => f.path)
    .filter((p) => isPrimitive(p) && !baseline.has(p) && !covered.has(p))
    .sort()
    .map((p) => ({ rule: "N01" as const, path: p, detail: "a new primitive no app-test `@covers`" }));
}

/**
 * Every primitive no app-test `@covers`, baseline or not, sorted. A cover on a
 * module under a split primitive's `tug-<name>/` directory counts for the
 * primitive, as `primitiveOf` reads it; a cover on a stylesheet does not. N01
 * refuses the ones outside the baseline; this is the census of all of them,
 * which the audit prints and holds against the baseline's `uncovered`.
 */
export function uncoveredPrimitives(files: { path: string }[], covered: ReadonlySet<string>): string[] {
  const owned = new Set([...covered].map(primitiveOf).filter((p): p is string => p !== null));
  return files
    .map((f) => f.path)
    .filter((p) => isPrimitive(p) && !owned.has(p))
    .sort();
}

/** The checked-in baseline, `component-baseline.json`. */
export interface Baseline {
  primitives: string[];
  /** Per rule of {@link BASELINED_RULES}, the files permitted an allowlist entry. */
  allowlisted: Partial<Record<RuleId, string[]>>;
  /** How many primitives no app-test holds a cover of; it may only fall. */
  uncovered: number;
  /** How many imports outside the editor kit reach past its front door; it may only fall. */
  kitPastDoor: number;
}

/**
 * The rules whose allowlist is closed to new files: a feature file's raw
 * control, reach, library token or restyle is a debt only where the baseline
 * says it was one when the checks were widened. Every other U rule takes no
 * allowlist at all.
 */
export const BASELINED_RULES: readonly RuleId[] = ["U01", "U02", "U03", "U05"];

/**
 * One problem for each allowlist entry under a {@link BASELINED_RULES} rule
 * whose file the baseline does not permit, and one for each permitted file
 * that has no entry any more, which the baseline must lose. The list only
 * shrinks.
 */
export function allowlistBaseline(allowlist: Allowlist, allowlisted: Baseline["allowlisted"]): string[] {
  const problems: string[] = [];
  for (const rule of BASELINED_RULES) {
    const permitted = new Set(allowlisted[rule] ?? []);
    const entries = Object.keys(allowlist[rule] ?? {});
    for (const file of entries) {
      if (!permitted.has(file)) {
        problems.push(`${rule} ${file}: not on the baseline, so it takes no allowlist entry; fix the violation`);
      }
    }
    for (const file of permitted) {
      if (!entries.includes(file)) {
        problems.push(`${rule} ${file}: on the baseline with no allowlist entry; remove it from component-baseline.json`);
      }
    }
  }
  return problems.sort();
}

/** The uncovered count held against its floor: a rise fails, and a fall fails until the floor is lowered. */
export function uncoveredFloor(count: number, floor: number): string[] {
  if (count > floor) {
    return [`N01: ${count} primitive(s) no app-test reaches by name where the baseline records ${floor}; cover what was added`];
  }
  if (count < floor) {
    return [`N01: ${count} primitive(s) no app-test reaches by name where the baseline records ${floor}; lower \`uncovered\` to ${count}`];
  }
  return [];
}

const KIT_PAST_DOOR_RE = /^[ \t]*(?:import|export)\b[^;"'`]*?\bfrom\s*["']([^"']*\beditor-kit\/(?!index["'])[\w-]+)["']|^[ \t]*import\s*["']([^"']*\beditor-kit\/(?!index["'])[\w-]+)["']/gm;

/**
 * K01: every import outside the editor kit that names one of its modules
 * rather than its front door, `editor-kit/index.ts`, as `path: specifier`.
 * The kit's own modules and every test read the modules by name.
 */
export function kitDoorReaches(files: readonly { path: string; source: string }[]): string[] {
  const out: string[] = [];
  for (const f of files) {
    if (!f.path.startsWith(`${SRC}/`) || !/\.tsx?$/.test(f.path)) continue;
    if (f.path.startsWith(`${EDITOR_KIT}/`)) continue;
    if (f.path.split("/").includes("__tests__") || /\.test\.tsx?$/.test(f.path)) continue;
    for (const m of f.source.matchAll(KIT_PAST_DOOR_RE)) out.push(`${f.path}: ${m[1] ?? m[2]}`);
  }
  return out.sort();
}

/** The kit-door count held against its floor: a rise fails, and a fall fails until the floor is lowered. */
export function kitDoorFloor(count: number, floor: number): string[] {
  if (count > floor) {
    return [`K01: ${count} import(s) reach past editor-kit/index.ts where the baseline records ${floor}; import from the kit's front door`];
  }
  if (count < floor) {
    return [`K01: ${count} import(s) reach past editor-kit/index.ts where the baseline records ${floor}; lower \`kitPastDoor\` to ${count}`];
  }
  return [];
}

/** The rules that take no allowlist entry, each with what to do instead. */
const NO_ALLOWLIST = new Map<RuleId, string>([
  ["T04", "the tier rule takes no allowlist; move the file instead"],
  ["M01", "a removed usage-model spelling takes no allowlist; move the caller to the one model"],
  ["M02", "an `…Api` type takes no allowlist; return the function or name the values"],
  ["P01", "a press callback takes no allowlist; name it `onPress` or `on<Part>Press`"],
  ["U04", "a feature name wearing the library's prefix, or of one segment, takes no allowlist; drop `tug-` and keep the rest of the name, or put the owner's stem in front"],
]);

/**
 * Hold violations against the allowlist, both ways. An allowlist entry names
 * a file and a rule and records how many violations of that rule the file
 * holds. A file whose count rises fails, so an allowlisted file cannot take
 * on a new violation of a rule it already breaks; a count that falls fails
 * until the entry is lowered to match, so the ratchet holds the file at its
 * new floor; and an entry whose file no longer violates fails until it is
 * removed. Returns one line per problem; empty means the tree and the list
 * agree.
 */
export function ratchet(violations: Violation[], allowlist: Allowlist): string[] {
  const problems: string[] = [];
  const found = new Map<string, Violation[]>();
  for (const v of violations) {
    const key = `${v.rule} ${v.path}`;
    found.set(key, [...(found.get(key) ?? []), v]);
  }
  for (const [key, vs] of found) {
    const entry = allowlist[vs[0].rule]?.[vs[0].path];
    if (entry !== undefined && NO_ALLOWLIST.has(vs[0].rule)) continue; // refused below
    if (entry === undefined) {
      for (const v of vs) problems.push(`${key}: ${v.detail}`);
    } else if (!Number.isInteger(entry.count) || entry.count < 1 || typeof entry.reason !== "string" || entry.reason === "") {
      problems.push(`${key}: an entry is { "count": <violations>, "reason": "<why>" }`);
    } else if (vs.length > entry.count) {
      problems.push(
        `${key}: ${vs.length} violations where the allowlist records ${entry.count}; fix what was added (${vs.map((v) => v.detail).join("; ")})`,
      );
    } else if (vs.length < entry.count) {
      problems.push(`${key}: ${vs.length} violations where the allowlist records ${entry.count}; lower the count to ${vs.length}`);
    }
  }
  for (const [rule, entries] of Object.entries(allowlist)) {
    for (const file of Object.keys(entries ?? {})) {
      if (NO_ALLOWLIST.has(rule as RuleId)) {
        problems.push(`${rule} ${file}: ${NO_ALLOWLIST.get(rule as RuleId)}`);
        continue;
      }
      if (!found.has(`${rule} ${file}`)) {
        problems.push(`${rule} ${file}: allowlisted but no longer violates; remove the entry`);
      }
    }
  }
  return problems;
}
