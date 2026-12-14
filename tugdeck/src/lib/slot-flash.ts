/**
 * slot-flash — the names a vacant `TugSlot`'s "here it is" flash is keyed on.
 *
 * The flash is the slot's own appearance (`tug-slot.css`), and the deck's
 * flash (`flash-pane-border.ts`) sets the class on the slot and waits on the
 * keyframes' `animationend`. Both sides read these two names from here, since
 * `lib` does not import from components; `tug-slot.tsx` re-exports them.
 *
 * @module lib/slot-flash
 */

/** The class a flash sets on a vacant slot to ring it. */
export const TUG_SLOT_FLASH_CLASS = "tug-slot-flashing";

/** The keyframes that class runs, which a flash's `animationend` names. */
export const TUG_SLOT_FLASH_ANIMATION = "tug-slot-flash";
