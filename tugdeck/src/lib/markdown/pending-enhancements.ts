/**
 * pending-enhancements.ts — the markdown enhancements still in flight.
 *
 * A rendered block is drawn synchronously, and then four passes may still
 * change what it looks like: a fenced block's syntax colouring, whose grammar
 * chunk loads lazily, math, whose KaTeX engine does, a chart or diagram,
 * whose graphics engine does, and a diff computed from two texts, whose diff
 * engine does. Each is a promise that patches the DOM when it resolves. A
 * live transcript never waits on them; a page that is about to be
 * photographed has to, or the picture shows plain code, raw TeX, a figure's
 * placeholder and "Computing diff…".
 *
 * The chart pass registers inside `renderChartInto`, so a figure is waited
 * for whether it came from a fence in prose or from a tool block's output.
 *
 * So each such pass registers its promise here, and
 * {@link enhancementsSettled} resolves once none is outstanding — including
 * any a resolving pass started in turn. It is the completion signal itself,
 * not a guess at one: no frame, no timer.
 *
 * A pass that says where it draws can also be asked for by place
 * ({@link enhancementsIn}): a list that measures its rows takes no height as
 * final while something in the row is still to be drawn.
 *
 * @module lib/markdown/pending-enhancements
 */

/** Each outstanding pass, and the element it will patch when it said. */
const inFlight = new Map<Promise<unknown>, Element | null>();

/**
 * Register `work`, a pass that will patch rendered markdown when it settles.
 * `host` is the element it patches, for a pass that changes its height.
 */
export function trackEnhancement<T>(work: Promise<T>, host: Element | null = null): Promise<T> {
  inFlight.set(work, host);
  const done = (): void => {
    inFlight.delete(work);
  };
  work.then(done, done);
  return work;
}

/** The outstanding passes that will patch `root` or something inside it. */
export function enhancementsIn(root: Element): Promise<unknown>[] {
  return [...inFlight].filter(([, host]) => host !== null && root.contains(host)).map(([work]) => work);
}

/** How many passes are outstanding now (diagnostics and tests). */
export function pendingEnhancementCount(): number {
  return inFlight.size;
}

/**
 * Resolve once every registered pass has settled, whether it succeeded or
 * not, including passes registered while waiting.
 */
export async function enhancementsSettled(): Promise<void> {
  while (inFlight.size > 0) {
    await Promise.allSettled([...inFlight.keys()]);
  }
}
