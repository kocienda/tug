/**
 * dom-attribute.ts — write an attribute only when its value changes.
 *
 * A `setAttribute` with the value the element already carries still runs the
 * engine's attribute-changed path, which invalidates style for every selector
 * that names the attribute. A listener that fires on each keystroke and
 * mirrors a fact that changes rarely (an editor's emptiness) writes through
 * this, so a key that changes nothing writes nothing. The read is an
 * attribute lookup, not layout.
 */

/** Set `name` to `value` on `el` unless it already holds that value; a null `el` is a no-op. */
export function setAttributeOnChange(
  el: Element | null,
  name: string,
  value: string,
): void {
  if (el !== null && el.getAttribute(name) !== value) el.setAttribute(name, value);
}
