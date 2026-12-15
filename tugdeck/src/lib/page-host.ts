/**
 * Whether a host stands behind this page: tugcast serving its `/api/*`
 * routes, and the app's connection.
 *
 * The deck's own pages always have one. The pages that show components
 * outside the app — the standalone gallery, the live plate's sample page,
 * the showcase's plate — have none, and say so in their markup with
 * `<html data-tug-no-host>`. A component that asks the host for something
 * reads {@link pageHasHost} first and, on a page with no host, asks for
 * nothing: a request that can only answer 404 reads as a broken site in a
 * visitor's console, and the component already treats an absent answer as
 * an empty one.
 *
 * The attribute is in the page's HTML, so it is readable while modules are
 * still loading — before any boot code could run — which is when the
 * host-facts store makes its one fetch.
 *
 * @module lib/page-host
 */

/** The attribute a page with no host behind it carries on `<html>`. */
export const NO_HOST_ATTRIBUTE = "data-tug-no-host";

let override: boolean | null = null;

/**
 * True unless this page declares it has no host. A context with no
 * document (a unit test, a worker) reads as having one, so code under test
 * takes the path the app takes.
 */
export function pageHasHost(): boolean {
  if (override !== null) return override;
  if (typeof document === "undefined") return true;
  return !document.documentElement.hasAttribute(NO_HOST_ATTRIBUTE);
}

/** Test-only: answer `value` from {@link pageHasHost}, or `null` to read the page again. */
export function __setPageHasHostForTest(value: boolean | null): void {
  override = value;
}
