/**
 * shade-displace — a pushup shade that another takes the place of is gone at
 * once, with no fall.
 *
 * A Session card has one pushup shade up at a time. Lowering one with nothing
 * replacing it falls on the ordinary curve. Raising another in its place does
 * not: the outgoing shade disappears in the frame the change is made, the
 * transcript has the whole slot again in that frame, and the incoming shade
 * then plays its whole rise from the floor, pushing the transcript as it
 * goes. That is how the popups the shades replaced behaved.
 *
 * Every write here is to the DOM, in the layout effect of the commit that
 * changed the raised kind, so nothing is painted between the snap and the
 * rise ([L06], [L22]).
 *
 * @module components/tugways/cards/shade-displace
 */

/**
 * Put a lowered shade on the floor now. `root` is the shade, already marked
 * lowered, and `pane` the transcript pane with the shade's push already
 * taken off; `riseProperty` is the registered number that is this shade's
 * share of the pane's push, and `<riseProperty>-ms` is what times it. Both
 * transitions are switched off, the style is resolved so the lowered values
 * land with no movement, and the transitions are put back for the next rise.
 *
 * A rise of this shade's term that is still running is cancelled outright.
 * Resolving the style does not end it, and one left running already aims at
 * the value the next rise aims at, so the engine would start no new
 * transition and the transcript would jump the whole push instead of
 * travelling with the incoming shade.
 */
export function snapShadeDown(root: HTMLElement, pane: HTMLElement | null, riseProperty: string): void {
  const riseMsProperty = `${riseProperty}-ms`;
  root.dataset.displaced = "true";
  pane?.style.setProperty(riseMsProperty, "0s");
  for (const animation of pane?.getAnimations() ?? []) {
    if (animation instanceof CSSTransition && animation.transitionProperty === riseProperty) animation.cancel();
  }
  // Reading a computed value resolves the style with the transitions off.
  void getComputedStyle(root).transform;
  if (pane !== null) void getComputedStyle(pane).marginBlockEnd;
  delete root.dataset.displaced;
  pane?.style.removeProperty(riseMsProperty);
}
