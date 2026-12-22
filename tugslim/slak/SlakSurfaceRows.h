/*
 * SlakSurfaceRows.h — a list's rows by key, inside slak.
 *
 * Each row of a list has a key that does not change when its index does
 * (`slak_row_keys`), and its item is `slim_id_index(partId, key)`, so the
 * view's state and layer for a row follow the row through a change of rows
 * above it. A list loaded once and never changed keys each row by its
 * index, which is the id `SlakSurface.h` promises for it.
 *
 * The list's own verbs (`SlakPart`'s `insertRowsAtIndexes:` and the rest)
 * come here; a test reads a row's item through `itemIdOfRow:inList:`.
 */
#import "SlakSurface.h"

#include "slak_input.h"

NS_ASSUME_NONNULL_BEGIN

@interface SlakPart ()
/* The list's `rowHeight` taken, as measured, with no re-tiling. */
- (void)takeRowHeight:(float)rowHeight;
@end

@interface SlakSurface ()

/* The list's count, box and rows follow its keys and heights. */
- (void)rowsChangedIn:(SlakPart *)list;
/* Each of `rows` asked its height again, and the rows re-tiled. */
- (void)noteHeightsOfRows:(NSIndexSet *)rows inList:(SlakPart *)list;

/* The item of row `row` of `list`: `slim_id_index(partId, key)`. */
- (slim_id)itemIdOfRow:(int)row inList:(SlakPart *)list;

/* The list's load: its data source's count asked once, and every row made
 * anew under a key never given before (`reloadData`, and setting the data
 * source). */
- (void)reloadList:(SlakPart *)list;
/* The list's count asked once, and rows added or dropped at its end, each
 * row that stays keeping its key (`noteNumberOfRowsChanged`). */
- (void)noteCountOfList:(SlakPart *)list;

/* `change` at each of `rows`, in the order the verb takes them: inserts
 * from the lowest index, removes from the highest, a move from the one row
 * to `to`. The selection, a press in flight and a held search follow their
 * rows through each. */
- (void)changeList:(SlakPart *)list
                by:(slak_row_change)change
              rows:(NSIndexSet *)rows
                to:(int)to
         animation:(SlakRowAnimation)animation;
/* Each of `rows` drawn again under its key. */
- (void)reloadRows:(NSIndexSet *)rows inList:(SlakPart *)list;
/* A pair opens and closes; the outermost close tells the did-change a
 * removed selected row owes. */
- (void)beginUpdatesOfList:(SlakPart *)list;
- (void)endUpdatesOfList:(SlakPart *)list;

@end

NS_ASSUME_NONNULL_END
