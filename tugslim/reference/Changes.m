/*
 * Changes.m — the reference's table changed as a host changes one.
 *
 * Under SLIM_READING_CHANGES the table's rows are a model of titles held
 * here, and the Rows menu changes them through `NSTableView`'s own verbs:
 * an insert, a remove, a move, a reload of rows and of everything, a note
 * that the count changed, a note that heights changed, and pairs of
 * `beginUpdates` and `endUpdates`, nested and not. Each verb is told only
 * what the header says it is told: the model is changed first, as a host's
 * would be, and the table is then told of it. A change named "in 1.5 s" is
 * made by a timer in the common modes 1.5 s after it is chosen, so it lands inside a press's
 * tracking loop or a held type-select search the driver is making.
 *
 * What it writes, beside the reference's own lines:
 *
 *   call owner change <name> begin effect=<e> duration=<s>   before the verbs
 *   call owner change <name> end rows=<n>                    after them
 *   state table selection=<rows>                             after them
 *   delegate table numberOfRowsInTableView: -> <n>           (Reference.m)
 *   delegate table tableView:viewForTableColumn:row: row=<i> (Reference.m)
 *   delegate table tableView:didAddRowView:forRow: view=<v> row=<i>
 *   delegate table tableView:didRemoveRowView:forRow: view=<v> row=<i>
 *   delegate table tableView:heightOfRow: row=<i> -> <h>     (HEIGHTS only)
 *   call rowview setSelected: view=<v> row=<i> selected=<b>
 *   state rowview view=<v> row=<i> y=<y> x=<x> h=<h> opacity=<o>
 *   state table views=<a>-<b> n=<n> visible=<c>-<d>
 *   state table shown=<titles> / state owner model=<titles>
 *
 * Every row view is a `RefRowView` with a serial number, so a line says
 * whether the table kept a row's view through a change or made a new one.
 * The `state rowview` lines are the row views' presentation layers, read on
 * a 1/120 s timer for a second after each change and written only as they
 * move; the line before the change gives where each stood.
 */
#import "Reference.h"
#import <QuartzCore/QuartzCore.h>

#include <stdlib.h>

#define CALL(who, ...) slak_trace(SLAK_TRACE_CALL, who, __VA_ARGS__)
#define STATE(who, ...) slak_trace(SLAK_TRACE_STATE, who, __VA_ARGS__)
#define DELEGATE(who, ...) slak_trace(SLAK_TRACE_DELEGATE, who, __VA_ARGS__)

BOOL RefChangesOn(void) {
    return getenv("SLIM_READING_CHANGES") != NULL;
}

static BOOL HeightsOn(void) {
    return RefChangesOn() && getenv("SLIM_READING_HEIGHTS") != NULL;
}

/* The model: one title a row. A grown row's height is kept by its title. */
static NSMutableArray<NSString *> *gModel;
static NSMutableDictionary<NSString *, NSNumber *> *gHeights;
static NSInteger gMade;
static NSTableViewAnimationOptions gEffect;
static NSInteger gRowViews;

/* The sampler's state: each row view's last written place, by serial. */
static NSMutableDictionary<NSNumber *, NSString *> *gPlaces;
static NSTimer *gSampler;
static NSTimeInterval gSampleUntil;

static NSString *EffectName(NSTableViewAnimationOptions effect) {
    switch (effect) {
    case NSTableViewAnimationEffectNone:
        return @"none";
    case NSTableViewAnimationEffectFade:
        return @"fade";
    case NSTableViewAnimationEffectGap:
        return @"gap";
    case NSTableViewAnimationSlideUp:
        return @"slideUp";
    case NSTableViewAnimationSlideDown:
        return @"slideDown";
    case NSTableViewAnimationSlideLeft:
        return @"slideLeft";
    case NSTableViewAnimationSlideRight:
        return @"slideRight";
    default:
        return [NSString stringWithFormat:@"0x%lx", (unsigned long)effect];
    }
}

/* A row view the reading can tell from every other. */
@interface RefRowView : NSTableRowView
@property(nonatomic) NSInteger serial;
@end

@implementation RefRowView

- (NSInteger)row {
    NSTableView *table = (NSTableView *)self.superview;
    return [table isKindOfClass:NSTableView.class] ? [table rowForView:self] : -1;
}

- (void)setSelected:(BOOL)selected {
    if (selected != self.selected) {
        CALL("rowview", @"setSelected: view=%ld row=%ld selected=%s", (long)self.serial, (long)[self row],
             selected ? "YES" : "NO");
    }
    [super setSelected:selected];
}

- (void)setEmphasized:(BOOL)emphasized {
    if (emphasized != self.emphasized) {
        CALL("rowview", @"setEmphasized: view=%ld row=%ld emphasized=%s", (long)self.serial, (long)[self row],
             emphasized ? "YES" : "NO");
    }
    [super setEmphasized:emphasized];
}

- (void)drawSelectionInRect:(NSRect)dirtyRect {
    CALL("rowview", @"drawSelectionInRect: view=%ld row=%ld", (long)self.serial, (long)[self row]);
    [super drawSelectionInRect:dirtyRect];
}

@end

@implementation RefOwner (Changes)

#pragma mark The model

- (void)startChanges {
    NSInteger count = RefRowCount();
    gModel = [NSMutableArray arrayWithCapacity:(NSUInteger)count];
    for (NSInteger row = 0; row < count; row++) {
        [gModel addObject:RefRowTitle(row)];
    }
    gHeights = [NSMutableDictionary dictionary];
    gPlaces = [NSMutableDictionary dictionary];
    gEffect = NSTableViewAnimationEffectNone;
    STATE("owner", @"changes rows=%ld heights=%s", (long)count, HeightsOn() ? "delegate" : "table");
    /* A scroll's end is where the kept views are counted. */
    dispatch_async(dispatch_get_main_queue(), ^{
      [NSNotificationCenter.defaultCenter addObserver:self
                                             selector:@selector(liveScrollEnded:)
                                                 name:NSScrollViewDidEndLiveScrollNotification
                                               object:self.scroll];
    });
}

- (NSInteger)changesRowCount {
    return (NSInteger)gModel.count;
}

- (NSString *)changesTitleForRow:(NSInteger)row {
    return row >= 0 && row < (NSInteger)gModel.count ? gModel[(NSUInteger)row] : @"";
}

- (NSString *)madeTitle {
    gMade++;
    return [NSString stringWithFormat:@"new %ld", (long)gMade];
}

#pragma mark The delegate's answers that only a changed table asks

- (BOOL)respondsToSelector:(SEL)selector {
    if (selector == @selector(tableView:heightOfRow:)) {
        return HeightsOn();
    }
    if (selector == @selector(tableView:rowViewForRow:) || selector == @selector(tableView:didAddRowView:forRow:) ||
        selector == @selector(tableView:didRemoveRowView:forRow:)) {
        return RefChangesOn();
    }
    return [super respondsToSelector:selector];
}

- (NSTableRowView *)tableView:(NSTableView *)tableView rowViewForRow:(NSInteger)row {
    RefRowView *view = [tableView makeViewWithIdentifier:@"rowview" owner:self];
    if (!view) {
        view = [[RefRowView alloc] initWithFrame:NSZeroRect];
        view.identifier = @"rowview";
        view.serial = ++gRowViews;
    }
    return view;
}

- (void)tableView:(NSTableView *)tableView didAddRowView:(NSTableRowView *)rowView forRow:(NSInteger)row {
    DELEGATE("table", @"tableView:didAddRowView:forRow: view=%ld row=%ld", (long)((RefRowView *)rowView).serial,
             (long)row);
}

- (void)tableView:(NSTableView *)tableView didRemoveRowView:(NSTableRowView *)rowView forRow:(NSInteger)row {
    DELEGATE("table", @"tableView:didRemoveRowView:forRow: view=%ld row=%ld", (long)((RefRowView *)rowView).serial,
             (long)row);
}

- (CGFloat)tableView:(NSTableView *)tableView heightOfRow:(NSInteger)row {
    NSNumber *grown = row >= 0 && row < (NSInteger)gModel.count ? gHeights[gModel[(NSUInteger)row]] : nil;
    CGFloat height = grown ? grown.doubleValue : tableView.rowHeight;
    DELEGATE("table", @"tableView:heightOfRow: row=%ld -> %.1f", (long)row, height);
    return height;
}

#pragma mark The record around a change

/* Every row view under the table, the ones it lists and the ones it is
 * animating out, which it has taken from its list and may have put in a
 * container of its own. */
static void CollectRowViews(NSView *view, int depth, NSMutableArray<RefRowView *> *into) {
    for (NSView *child in view.subviews) {
        if ([child isKindOfClass:RefRowView.class]) {
            [into addObject:(RefRowView *)child];
        } else if (depth < 3) {
            CollectRowViews(child, depth + 1, into);
        }
    }
}

/* Where a row view is drawn: its presentation frame carried up through each
 * layer above it to the table's, its opacity the product of theirs, and its
 * cell's offset and opacity within it. A row view the table animates inside
 * a container is placed where it is seen, not where its own frame says. */
static NSString *PlaceOf(RefRowView *view, NSTableView *table) {
    CALayer *top = table.layer;
    CGPoint origin = CGPointZero;
    float opacity = 1;
    NSMutableArray<NSString *> *within = [NSMutableArray array];
    for (CALayer *layer = view.layer; layer && layer != top; layer = layer.superlayer) {
        CALayer *shown = layer.presentationLayer ?: layer;
        origin.x += shown.frame.origin.x;
        origin.y += shown.frame.origin.y;
        opacity *= shown.opacity;
        CALayer *above = layer.superlayer;
        if (above && above != top) {
            CALayer *aboveShown = above.presentationLayer ?: above;
            origin.x -= aboveShown.bounds.origin.x;
            origin.y -= aboveShown.bounds.origin.y;
            NSView *owner = (NSView *)above.delegate;
            [within addObject:[owner isKindOfClass:NSView.class] ? owner.className : @"layer"];
        }
    }
    CALayer *shown = view.layer.presentationLayer ?: view.layer;
    NSView *cell = view.subviews.firstObject;
    CALayer *cellShown = cell.layer.presentationLayer ?: cell.layer;
    return [NSString stringWithFormat:@"row=%ld y=%.1f x=%.1f h=%.1f opacity=%.2f cellx=%.1f cellopacity=%.2f "
                                      @"hidden=%s within=%@",
                                      (long)[table rowForView:view], origin.y, origin.x, shown.bounds.size.height,
                                      opacity, cellShown ? cellShown.frame.origin.x : 0,
                                      cellShown ? cellShown.opacity : 1, view.hidden ? "YES" : "NO",
                                      within.count ? [within componentsJoinedByString:@","] : @"table"];
}

/* The animations Core Animation is running for a row view, each written
 * once: on the row view's layer, the layers inside it, and the layers
 * between it and the table. Each line gives the key path, the duration, the
 * timing curve's control points, and the values it runs between, which
 * says exactly what the samples only show at the display's pace. */
static NSMutableSet<NSString *> *gAnimations;

static NSString *ValueText(id value) {
    if (!value) {
        return @"-";
    }
    if ([value isKindOfClass:NSValue.class] && strcmp([value objCType], @encode(CGPoint)) == 0) {
        CGPoint p = [value pointValue];
        return [NSString stringWithFormat:@"%.1f,%.1f", p.x, p.y];
    }
    if ([value isKindOfClass:NSValue.class] && strcmp([value objCType], @encode(CGRect)) == 0) {
        CGRect r = [value rectValue];
        return [NSString stringWithFormat:@"%.1f,%.1f,%.1fx%.1f", r.origin.x, r.origin.y, r.size.width, r.size.height];
    }
    return [[value description] stringByReplacingOccurrencesOfString:@" " withString:@""];
}

static void LogAnimation(CAAnimation *animation, NSString *key, NSString *on, RefRowView *view, NSString *depth, NSTableView *table) {
    if ([animation isKindOfClass:CAAnimationGroup.class]) {
        for (CAAnimation *part in ((CAAnimationGroup *)animation).animations) {
            LogAnimation(part, key, on, view, depth, table);
        }
        return;
    }
    float c1[2] = {0, 0}, c2[2] = {1, 1};
    if (animation.timingFunction) {
        [animation.timingFunction getControlPointAtIndex:1 values:c1];
        [animation.timingFunction getControlPointAtIndex:2 values:c2];
    }
    NSString *keyPath = [animation isKindOfClass:CAPropertyAnimation.class] ? ((CAPropertyAnimation *)animation).keyPath : @"-";
    NSString *values = @"";
    if ([animation isKindOfClass:CABasicAnimation.class]) {
        CABasicAnimation *basic = (CABasicAnimation *)animation;
        values = [NSString stringWithFormat:@" from=%@ to=%@ by=%@ additive=%s", ValueText(basic.fromValue),
                                            ValueText(basic.toValue), ValueText(basic.byValue),
                                            basic.additive ? "YES" : "NO"];
    }
    NSString *kind = NSStringFromClass(animation.class);
    if ([animation isKindOfClass:CASpringAnimation.class]) {
        CASpringAnimation *spring = (CASpringAnimation *)animation;
        kind = [NSString stringWithFormat:@"%@ mass=%.2f stiffness=%.1f damping=%.1f settling=%.3f", kind, spring.mass,
                                          spring.stiffness, spring.damping, spring.settlingDuration];
    }
    STATE("rowview", @"animation view=%ld row=%ld on=%@%@ key=%@ keyPath=%@ duration=%.3f curve=%.2f,%.2f,%.2f,%.2f "
                     @"kind=%@%@",
          (long)view.serial, (long)[table rowForView:view], on, depth, key, keyPath, animation.duration,
          c1[0], c1[1], c2[0], c2[1], kind, values);
}

static void LogAnimations(RefRowView *view, NSTableView *table) {
    if (!gAnimations) {
        gAnimations = [NSMutableSet set];
    }
    void (^scan)(CALayer *, NSString *, NSString *) = ^(CALayer *layer, NSString *on, NSString *depth) {
      for (NSString *key in layer.animationKeys) {
          CAAnimation *animation = [layer animationForKey:key];
          NSString *identity = [NSString stringWithFormat:@"%p/%@/%p", layer, key, animation];
          if (!animation || [gAnimations containsObject:identity]) {
              continue;
          }
          [gAnimations addObject:identity];
          LogAnimation(animation, key, on, view, depth, table);
      }
    };
    scan(view.layer, @"row", @"");
    int depth = 0;
    for (CALayer *inside in view.layer.sublayers) {
        scan(inside, @"inside", [NSString stringWithFormat:@"%d", depth++]);
        for (CALayer *deeper in inside.sublayers) {
            scan(deeper, @"inside", [NSString stringWithFormat:@"%d.", depth - 1]);
        }
    }
    depth = 0;
    for (CALayer *above = view.layer.superlayer; above; above = above.superlayer) {
        scan(above, above == table.layer ? @"table" : @"above", [NSString stringWithFormat:@"%d", depth++]);
        if (above == table.layer) {
            break;
        }
    }
}

/* Where each row view stands now, from its presentation layer, written for
 * each one that moved since it was last written. */
- (void)sampleRowViews {
    NSTableView *table = self.table;
    NSMutableArray<RefRowView *> *views = [NSMutableArray array];
    CollectRowViews(table, 0, views);
    for (RefRowView *view in views) {
        LogAnimations(view, table);
        NSString *place = PlaceOf(view, table);
        NSNumber *serial = @(view.serial);
        if (![gPlaces[serial] isEqualToString:place]) {
            gPlaces[serial] = place;
            STATE("rowview", @"view=%@ %@", serial, place);
        }
    }
}

/* The rows that have views, beside the rows in view. */
- (void)census {
    NSTableView *table = self.table;
    __block NSInteger first = -1, last = -1, count = 0;
    [table enumerateAvailableRowViewsUsingBlock:^(NSTableRowView *view, NSInteger row) {
      (void)view;
      first = first < 0 || row < first ? row : first;
      last = row > last ? row : last;
      count++;
    }];
    NSRange visible = [table rowsInRect:table.visibleRect];
    STATE("table", @"views=%ld-%ld n=%ld visible=%ld-%ld rows=%ld", (long)first, (long)last, (long)count,
          (long)visible.location, (long)NSMaxRange(visible) - 1, (long)table.numberOfRows);
}

/* The first rows' titles as the table shows them and as the model holds
 * them, so a verb's index rule is checked as well as read. */
- (void)checkShown {
    NSTableView *table = self.table;
    NSMutableArray<NSString *> *shown = [NSMutableArray array];
    NSMutableArray<NSString *> *model = [NSMutableArray array];
    for (NSInteger row = 0; row < 8 && row < table.numberOfRows; row++) {
        NSTextField *field = [table viewAtColumn:0 row:row makeIfNecessary:NO];
        [shown addObject:field ? field.stringValue : @"-"];
    }
    for (NSInteger row = 0; row < 8 && row < (NSInteger)gModel.count; row++) {
        [model addObject:gModel[(NSUInteger)row]];
    }
    STATE("table", @"shown=%@", [shown componentsJoinedByString:@"|"]);
    STATE("owner", @"model=%@", [model componentsJoinedByString:@"|"]);
}

- (void)sampleFor:(NSTimeInterval)seconds {
    gSampleUntil = NSProcessInfo.processInfo.systemUptime + seconds;
    if (gSampler) {
        return;
    }
    gSampler = [NSTimer timerWithTimeInterval:1.0 / 120
                                      repeats:YES
                                        block:^(NSTimer *timer) {
                                          [self sampleRowViews];
                                          if (NSProcessInfo.processInfo.systemUptime >= gSampleUntil) {
                                              [timer invalidate];
                                              gSampler = nil;
                                              [self census];
                                              [self checkShown];
                                          }
                                        }];
    [NSRunLoop.currentRunLoop addTimer:gSampler forMode:NSRunLoopCommonModes];
}

/* One change: where the row views stood, the verbs, the selection after,
 * and a second of the row views' movement. */
- (void)change:(NSString *)name verbs:(void (^)(NSTableView *table))verbs {
    NSTableView *table = self.table;
    [self sampleRowViews];
    NSAnimationContext *context = NSAnimationContext.currentContext;
    CALL("owner", @"change %@ begin effect=%@ duration=%.3f implicit=%s selection=%@", name, EffectName(gEffect),
         context.duration, context.allowsImplicitAnimation ? "YES" : "NO", RefSelection(table));
    verbs(table);
    CALL("owner", @"change %@ end rows=%ld", name, (long)table.numberOfRows);
    STATE("table", @"selection=%@", RefSelection(table));
    /* The animations the verbs attached, read before anything runs. */
    [self sampleRowViews];
    [self sampleFor:1.0];
}

- (void)liveScrollEnded:(NSNotification *)notification {
    (void)notification;
    dispatch_after(dispatch_time(DISPATCH_TIME_NOW, (int64_t)(0.2 * NSEC_PER_SEC)), dispatch_get_main_queue(), ^{
      [self census];
    });
}

#pragma mark The verbs, each on the model first

- (void)insertAt:(NSInteger)row {
    [gModel insertObject:[self madeTitle] atIndex:(NSUInteger)row];
    [self.table insertRowsAtIndexes:[NSIndexSet indexSetWithIndex:(NSUInteger)row] withAnimation:gEffect];
}

- (void)removeAt:(NSInteger)row {
    if (row < 0 || row >= (NSInteger)gModel.count) {
        CALL("owner", @"change skipped: no row %ld", (long)row);
        return;
    }
    [gModel removeObjectAtIndex:(NSUInteger)row];
    [self.table removeRowsAtIndexes:[NSIndexSet indexSetWithIndex:(NSUInteger)row] withAnimation:gEffect];
}

- (void)moveFrom:(NSInteger)from to:(NSInteger)to {
    if (from < 0 || from >= (NSInteger)gModel.count) {
        CALL("owner", @"change skipped: no row %ld", (long)from);
        return;
    }
    NSString *title = gModel[(NSUInteger)from];
    [gModel removeObjectAtIndex:(NSUInteger)from];
    [gModel insertObject:title atIndex:(NSUInteger)to];
    [self.table moveRowAtIndex:from toIndex:to];
}

- (void)reloadAt:(NSInteger)row {
    gModel[(NSUInteger)row] = [gModel[(NSUInteger)row] stringByAppendingString:@" again"];
    [self.table reloadDataForRowIndexes:[NSIndexSet indexSetWithIndex:(NSUInteger)row]
                          columnIndexes:[NSIndexSet indexSetWithIndex:0]];
}

#pragma mark The menu's items

- (void)insertTwo:(id)sender {
    [self change:@"insert 2" verbs:^(NSTableView *table) { (void)table; [self insertAt:2]; }];
}

- (void)insertZero:(id)sender {
    [self change:@"insert 0" verbs:^(NSTableView *table) { (void)table; [self insertAt:0]; }];
}

- (void)insertAtSelected:(id)sender {
    NSInteger row = self.table.selectedRow;
    [self change:@"insert at selected" verbs:^(NSTableView *table) { (void)table; [self insertAt:row < 0 ? 0 : row]; }];
}

- (void)removeTwo:(id)sender {
    [self change:@"remove 2" verbs:^(NSTableView *table) { (void)table; [self removeAt:2]; }];
}

- (void)removeTwoThree:(id)sender {
    [self change:@"remove 2-3"
           verbs:^(NSTableView *table) {
             [gModel removeObjectsInRange:NSMakeRange(2, 2)];
             [table removeRowsAtIndexes:[NSIndexSet indexSetWithIndexesInRange:NSMakeRange(2, 2)] withAnimation:gEffect];
           }];
}

- (void)removeSelected:(id)sender {
    [self change:@"remove selected" verbs:^(NSTableView *table) { [self removeAt:table.selectedRow]; }];
}

- (void)moveFiveOne:(id)sender {
    [self change:@"move 5 to 1" verbs:^(NSTableView *table) { (void)table; [self moveFrom:5 to:1]; }];
}

- (void)moveOneFive:(id)sender {
    [self change:@"move 1 to 5" verbs:^(NSTableView *table) { (void)table; [self moveFrom:1 to:5]; }];
}

- (void)moveSelectedZero:(id)sender {
    [self change:@"move selected to 0" verbs:^(NSTableView *table) { [self moveFrom:table.selectedRow to:0]; }];
}

- (void)moveZeroPastSelected:(id)sender {
    [self change:@"move 0 below selected"
           verbs:^(NSTableView *table) {
             NSInteger selected = table.selectedRow;
             [self moveFrom:0 to:selected < 0 ? 1 : selected];
           }];
}

- (void)reloadThree:(id)sender {
    [self change:@"reload 3" verbs:^(NSTableView *table) { (void)table; [self reloadAt:3]; }];
}

- (void)reloadSelected:(id)sender {
    [self change:@"reload selected"
           verbs:^(NSTableView *table) {
             if (table.selectedRow >= 0) {
                 [self reloadAt:table.selectedRow];
             }
           }];
}

- (void)reloadAll:(id)sender {
    [self change:@"reload all" verbs:^(NSTableView *table) { [table reloadData]; }];
}

- (void)noteNumberChanged:(id)sender {
    [self change:@"note number changed"
           verbs:^(NSTableView *table) {
             for (int i = 0; i < 3; i++) {
                 [gModel addObject:[self madeTitle]];
             }
             [table noteNumberOfRowsChanged];
           }];
}

- (void)growThree:(id)sender {
    [self change:@"grow 3"
           verbs:^(NSTableView *table) {
             gHeights[gModel[3]] = @(table.rowHeight * 2);
             [table noteHeightOfRowsWithIndexesChanged:[NSIndexSet indexSetWithIndex:3]];
           }];
}

/* Inside a pair the removes are read against the rows before it began and
 * the inserts are final positions: remove row 2 of before, then a row
 * inserted to stand at 0. */
- (void)paired:(id)sender {
    [self change:@"pair remove 2 insert 0"
           verbs:^(NSTableView *table) {
             [table beginUpdates];
             [gModel removeObjectAtIndex:2];
             [table removeRowsAtIndexes:[NSIndexSet indexSetWithIndex:2] withAnimation:gEffect];
             [gModel insertObject:[self madeTitle] atIndex:0];
             [table insertRowsAtIndexes:[NSIndexSet indexSetWithIndex:0] withAnimation:gEffect];
             [table endUpdates];
           }];
}

/* The same, the other way round: an insert first, then a remove named by
 * the row before the pair, which the insert has pushed down by one. */
- (void)pairedInsertFirst:(id)sender {
    [self change:@"pair insert 0 remove 2"
           verbs:^(NSTableView *table) {
             [table beginUpdates];
             [gModel insertObject:[self madeTitle] atIndex:0];
             [table insertRowsAtIndexes:[NSIndexSet indexSetWithIndex:0] withAnimation:gEffect];
             [gModel removeObjectAtIndex:3];
             [table removeRowsAtIndexes:[NSIndexSet indexSetWithIndex:2] withAnimation:gEffect];
             [table endUpdates];
           }];
}

/* A pair inside a pair: the remove in the outer, the insert in the inner. */
- (void)nested:(id)sender {
    [self change:@"nested remove 4 insert 1"
           verbs:^(NSTableView *table) {
             [table beginUpdates];
             [gModel removeObjectAtIndex:4];
             [table removeRowsAtIndexes:[NSIndexSet indexSetWithIndex:4] withAnimation:gEffect];
             [table beginUpdates];
             [gModel insertObject:[self madeTitle] atIndex:1];
             [table insertRowsAtIndexes:[NSIndexSet indexSetWithIndex:1] withAnimation:gEffect];
             [table endUpdates];
             CALL("owner", @"inner pair ended rows=%ld", (long)table.numberOfRows);
             [table endUpdates];
           }];
}

/* A move inside a pair with a remove before it: row 0 of before removed,
 * and row 5 of before moved, its new place named as a final position. */
- (void)pairedMove:(id)sender {
    [self change:@"pair remove 0 move 5 to 2"
           verbs:^(NSTableView *table) {
             [table beginUpdates];
             NSString *moved = gModel[5];
             [gModel removeObjectAtIndex:0];
             [table removeRowsAtIndexes:[NSIndexSet indexSetWithIndex:0] withAnimation:gEffect];
             [gModel removeObject:moved];
             [gModel insertObject:moved atIndex:2];
             [table moveRowAtIndex:5 toIndex:2];
             [table endUpdates];
           }];
}

/* The selected row removed inside a pair: the did-change the header says
 * comes after the end. */
- (void)pairedRemoveSelected:(id)sender {
    [self change:@"pair remove selected"
           verbs:^(NSTableView *table) {
             [table beginUpdates];
             [self removeAt:table.selectedRow];
             CALL("owner", @"pair still open selection=%@", RefSelection(table));
             [table endUpdates];
           }];
}

/* A change a second and a half from now, by a timer that runs in every mode, so it
 * lands inside whatever the driver is doing then. */
- (void)later:(SEL)selector name:(NSString *)name {
    CALL("owner", @"change %@ in 1.5 s", name);
    NSTimer *timer = [NSTimer timerWithTimeInterval:1.5
                                            repeats:NO
                                              block:^(NSTimer *t) {
                                                (void)t;
                                                ((void (*)(id, SEL, id))[self methodForSelector:selector])(self, selector, nil);
                                              }];
    [NSRunLoop.currentRunLoop addTimer:timer forMode:NSRunLoopCommonModes];
}

- (void)removeTwoLater:(id)sender {
    [self later:@selector(removeTwo:) name:@"remove 2"];
}

- (void)insertZeroLater:(id)sender {
    [self later:@selector(insertZero:) name:@"insert 0"];
}

- (void)removeSelectedLater:(id)sender {
    [self later:@selector(removeSelected:) name:@"remove selected"];
}

- (void)reloadAllLater:(id)sender {
    [self later:@selector(reloadAll:) name:@"reload all"];
}

- (void)chooseEffect:(NSMenuItem *)sender {
    gEffect = (NSTableViewAnimationOptions)sender.tag;
    CALL("owner", @"effect=%@", EffectName(gEffect));
}

- (void)reportCensus:(id)sender {
    [self census];
    [self checkShown];
}

- (void)addChangesMenus:(NSMenu *)bar {
    NSMenuItem *rowsItem = [bar addItemWithTitle:@"Rows" action:nil keyEquivalent:@""];
    rowsItem.submenu = [[NSMenu alloc] initWithTitle:@"Rows"];
    NSArray<NSArray *> *rows = @[
        @[ @"Insert at 2", @"insertTwo:" ],
        @[ @"Insert at 0", @"insertZero:" ],
        @[ @"Insert at the selected row", @"insertAtSelected:" ],
        @[ @"Remove 2", @"removeTwo:" ],
        @[ @"Remove 2 and 3", @"removeTwoThree:" ],
        @[ @"Remove the selected row", @"removeSelected:" ],
        @[ @"Move 5 to 1", @"moveFiveOne:" ],
        @[ @"Move 1 to 5", @"moveOneFive:" ],
        @[ @"Move the selected row to 0", @"moveSelectedZero:" ],
        @[ @"Move 0 to the selected row", @"moveZeroPastSelected:" ],
        @[ @"Reload 3", @"reloadThree:" ],
        @[ @"Reload the selected row", @"reloadSelected:" ],
        @[ @"Reload all", @"reloadAll:" ],
        @[ @"Note number changed", @"noteNumberChanged:" ],
        @[ @"Grow 3", @"growThree:" ],
        @[ @"Pair: remove 2, insert 0", @"paired:" ],
        @[ @"Pair: insert 0, remove 2", @"pairedInsertFirst:" ],
        @[ @"Nested: remove 4, insert 1", @"nested:" ],
        @[ @"Pair: remove 0, move 5 to 2", @"pairedMove:" ],
        @[ @"Pair: remove the selected row", @"pairedRemoveSelected:" ],
        @[ @"Remove 2 in 1.5 s", @"removeTwoLater:" ],
        @[ @"Insert at 0 in 1.5 s", @"insertZeroLater:" ],
        @[ @"Remove the selected row in 1.5 s", @"removeSelectedLater:" ],
        @[ @"Reload all in 1.5 s", @"reloadAllLater:" ],
        @[ @"Census", @"reportCensus:" ],
    ];
    for (NSArray *entry in rows) {
        [rowsItem.submenu addItemWithTitle:entry[0] action:NSSelectorFromString(entry[1]) keyEquivalent:@""].target =
            self;
    }

    NSMenuItem *effectItem = [bar addItemWithTitle:@"Effect" action:nil keyEquivalent:@""];
    effectItem.submenu = [[NSMenu alloc] initWithTitle:@"Effect"];
    NSArray<NSNumber *> *effects = @[
        @(NSTableViewAnimationEffectNone), @(NSTableViewAnimationEffectFade), @(NSTableViewAnimationEffectGap),
        @(NSTableViewAnimationSlideUp), @(NSTableViewAnimationSlideDown), @(NSTableViewAnimationSlideLeft),
        @(NSTableViewAnimationSlideRight)
    ];
    for (NSNumber *effect in effects) {
        NSMenuItem *item = [effectItem.submenu
            addItemWithTitle:[@"Effect " stringByAppendingString:EffectName(effect.unsignedIntegerValue)]
                      action:@selector(chooseEffect:)
               keyEquivalent:@""];
        item.target = self;
        item.tag = effect.integerValue;
    }
}

@end
