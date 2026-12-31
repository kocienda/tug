/**
 * mockup-registry.tsx — the whole of a mockup's registration machinery.
 *
 * A **mockup** is an exploratory design surface on the deck: a place to try a
 * layout, a typography question, or a new card shape against real components,
 * without any of it being a commitment. Mockups are not component demos — the
 * Component Gallery is the home for exemplary uses of established `Tug*`
 * components, and a mockup that settles into a permanent showcase belongs there
 * instead.
 *
 * Adding a mockup is one file plus two lines here: an `import` and an entry in
 * {@link MOCKUPS}. Everything a card registration normally has to decide — the
 * family, the accepted families, the size policy, the category, the closable
 * flag — is answered once, below, for every mockup at once. A mockup author
 * writes a `MockupDef` and nothing else.
 *
 * The list is explicit rather than globbed. Vite's `import.meta.glob` would
 * make discovery zero-touch, but the registry-walking unit tests run under
 * `bun test`, which does not implement that transform; an explicit array is the
 * version that works in both runtimes.
 *
 * Two exits, both fine: a mockup **graduates** (its component work moves to
 * `components/tugways/`, its durable findings to `tuglaws/`, and the mockup file
 * is deleted), or it is simply **deleted**. Nothing here is meant to be
 * permanent.
 *
 * @module mockups/mockup-registry
 */

import type React from "react";

import { registerCard, type CardSizePolicy } from "@/card-registry";
import { MockupHome, mockupComponentId } from "./mockup-home";
import { mockup as sessionEmblemsMockup } from "./mockup-session-emblems";
import { mockup as cycleMapFoldMockup } from "./mockup-cycle-map-fold";
import { mockup as cycleShelfMockup } from "./mockup-cycle-shelf";
import { mockup as cycleCompletionMockup } from "./mockup-cycle-completion";
import { mockup as crossProjectOpenMockup } from "./mockup-cross-project-open";
import { mockup as cycleSwitcherMockup } from "./mockup-cycle-switcher";
import { mockup as configureTugMockup } from "./mockup-configure-tug";
import { mockup as configureTugPathMockup } from "./mockup-configure-tug-path";
import { mockup as progressReportsMockup } from "./mockup-progress-reports";
import { mockup as workKindsMockup } from "./mockup-work-kinds";
import { mockup as arcRecapMockup } from "./mockup-arc-recap";
import { mockup as openedMarkMockup } from "./mockup-opened-mark";
import { mockup as transcriptProposalsMockup } from "./mockup-transcript-proposals";
import { mockup as transcriptEvolutionMockup } from "./mockup-transcript-evolution";
import { mockup as reportAuditMockup } from "./mockup-report-audit";
import { mockup as reportFitMockup } from "./mockup-report-fit";
import { mockup as thinkingBlocksMockup } from "./mockup-thinking-blocks";
import { mockup as transcriptTypeMockup } from "./mockup-transcript-type";

/**
 * One mockup. The shape a mockup file exports as `mockup`.
 */
export interface MockupDef {
  /** Kebab-case slug. The componentId is `mockup-${name}`. */
  name: string;
  /** Card title, shown in the pane title bar and on the index row. */
  title: string;
  /** One line: the question this mockup explores. Rendered by the index card. */
  blurb: string;
  /** lucide-react icon name. Defaults to `"FlaskConical"`. */
  icon?: string;
  /** Overrides {@link MOCKUP_SIZE} for a mockup that needs unusual room. */
  size?: CardSizePolicy;
  /**
   * True when the mockup's subject IS the focus language, so it must read with
   * keyboard-focus rings on at rest rather than only once the keyboard drives.
   */
  kbfAtRest?: boolean;
  /** The card body. Receives the cardId the host assigned. */
  component: (cardId: string) => React.ReactNode;
}

/**
 * The size every mockup gets unless it overrides it — the values most mockups
 * already picked by hand back when each one had to choose.
 */
export const MOCKUP_SIZE: CardSizePolicy = {
  min: { width: 400, height: 350 },
  preferred: { width: 640, height: 520 },
};

/**
 * The single category every mockup files under, so a multi-card mockup pane's
 * `+` picker groups them all in one section.
 */
export const MOCKUP_CATEGORY = { label: "Mockups", icon: "FlaskConical" } as const;

/** The componentId of the Mockups index card. */
export const MOCKUP_HOME_ID = "mockup-home";

/** The card family every mockup registers under. */
export const MOCKUP_FAMILY = "mockup";

// The componentId a mockup's `name` resolves to. Lives in `mockup-home.tsx`,
// which needs it and which this module imports; re-exported for callers.
export { mockupComponentId };

/**
 * Every mockup on the deck, alphabetized by title — the order the index card
 * lists them and the `+` picker offers them. The sort is done here, so where a
 * new entry lands in the array below does not matter.
 *
 * To add one: write `mockups/mockup-<name>.tsx` exporting `mockup: MockupDef`,
 * then add its `import` above and its entry here.
 */
export const MOCKUPS: readonly MockupDef[] = byTitle([
  sessionEmblemsMockup,
  cycleMapFoldMockup,
  cycleShelfMockup,
  cycleCompletionMockup,
  crossProjectOpenMockup,
  cycleSwitcherMockup,
  configureTugMockup,
  configureTugPathMockup,
  progressReportsMockup,
  workKindsMockup,
  arcRecapMockup,
  openedMarkMockup,
  transcriptProposalsMockup,
  transcriptEvolutionMockup,
  reportAuditMockup,
  reportFitMockup,
  thinkingBlocksMockup,
  transcriptTypeMockup,
]);

/** A copy of `defs`, alphabetized by title. */
function byTitle(defs: MockupDef[]): MockupDef[] {
  return [...defs].sort((a, b) => a.title.localeCompare(b.title));
}

/**
 * Register the Mockups index card and every entry in {@link MOCKUPS}.
 *
 * Called from `main.tsx` alongside the other card registrations, and from the
 * `beforeAll` of any test that walks the registry. A register function that
 * exists but is never called does not fail loudly — it makes cards vanish from
 * saved layouts, because `filterDeckStateByRegistration` drops restored cards
 * whose componentId no longer resolves.
 */
export function registerMockupCards(): void {
  registerCard({
    componentId: MOCKUP_HOME_ID,
    contentFactory: () => <MockupHome mockups={MOCKUPS} />,
    defaultMeta: { title: "Mockups", icon: "FlaskConical", closable: true },
    family: MOCKUP_FAMILY,
    acceptsFamilies: [MOCKUP_FAMILY],
    sizePolicy: MOCKUP_SIZE,
    category: MOCKUP_CATEGORY,
  });

  for (const def of MOCKUPS) {
    registerCard({
      componentId: mockupComponentId(def.name),
      contentFactory: def.component,
      defaultMeta: {
        title: def.title,
        icon: def.icon ?? "FlaskConical",
        closable: true,
      },
      family: MOCKUP_FAMILY,
      acceptsFamilies: [MOCKUP_FAMILY],
      sizePolicy: def.size ?? MOCKUP_SIZE,
      category: MOCKUP_CATEGORY,
      ...(def.kbfAtRest === true ? { kbfAtRest: true } : {}),
    });
  }
}
