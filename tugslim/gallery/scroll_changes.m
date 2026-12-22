/*
 * scroll_changes.m — the scrolling page's list changed as a host changes one.
 *
 * The reference's change steps over slak's list (`tugslim/reference/
 * Changes.m` is the other side): the model is changed first, as a host's
 * would be, and the list is then told of it with its own verbs. A change
 * named "in 1.5 s" is made by a timer in the common modes 1.5 s after it is
 * chosen, so it lands inside a press or a held type-select search.
 *
 * What it writes, in the reference's order and words where slak has the
 * same fact (a row's layer stands where the table's row view does, named by
 * its item, which keeps through a change as a kept row view's serial does):
 *
 *   call owner change <name> begin effect=<e> selection=<rows>   before the verbs
 *   call owner change <name> end rows=<n>                        after them
 *   state list selection=<rows>                                  after them
 *   delegate list numberOfRowsInSlakList: -> <n>                 (scroll.m)
 *   delegate list slakList:didAddRow: row=<i>                    (scroll.m)
 *   delegate list slakList:didRemoveRow: row=<i>                 (scroll.m)
 *   delegate list slakList:heightOfRow: row=<i> -> <h>           (HEIGHTS only)
 *   state rowlayer item=<k> row=<i> y=<y> x=<x> h=<h> opacity=<o> clip=<c>
 *   state rowlayer animation item=<k> row=<i> on=<row|mask> keyPath=<p> ...
 *   state list layers=<a>-<b> n=<n> visible=<c>-<d> rows=<n>
 *   state owner model=<titles>
 */
#import "scroll_changes.h"

#import <QuartzCore/QuartzCore.h>

#import "SlakSurfaceRows.h"

#include <stdlib.h>

#include "slak_trace.h"

#define CALL(who, ...) slak_trace(SLAK_TRACE_CALL, who, __VA_ARGS__)
#define STATE(who, ...) slak_trace(SLAK_TRACE_STATE, who, __VA_ARGS__)

BOOL SlakScrollChangesOn(void) {
    return getenv("SLIM_READING_CHANGES") != NULL;
}

BOOL SlakScrollHeightsOn(void) {
    return SlakScrollChangesOn() && getenv("SLIM_READING_HEIGHTS") != NULL;
}

static NSString *EffectName(SlakRowAnimation effect) {
    switch (effect) {
    case SlakRowAnimationNone:
        return @"none";
    case SlakRowAnimationFade:
        return @"fade";
    case SlakRowAnimationGap:
        return @"gap";
    case SlakRowAnimationSlideUp:
        return @"slideUp";
    case SlakRowAnimationSlideDown:
        return @"slideDown";
    case SlakRowAnimationSlideLeft:
        return @"slideLeft";
    case SlakRowAnimationSlideRight:
        return @"slideRight";
    default:
        return [NSString stringWithFormat:@"0x%lx", (unsigned long)effect];
    }
}

static NSString *Selection(SlakPart *list) {
    return list.selected < 0 ? @"none" : @(list.selected).stringValue;
}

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

@implementation SlakScrollChanges {
    NSMutableArray<NSString *> *_model;
    NSMutableDictionary<NSString *, NSNumber *> *_heights;
    NSInteger _made;
    SlakRowAnimation _effect;
    __weak SlakSurface *_surface;
    __weak SlakPart *_list;
    __weak NSScrollView *_scroll;
    /* The sampler's state: each row layer's last written place, by item. */
    NSMutableDictionary<NSNumber *, NSString *> *_places;
    NSMutableSet<NSString *> *_animations;
    NSTimer *_sampler;
    NSTimeInterval _sampleUntil;
}

- (instancetype)initWithTitles:(NSArray<NSString *> *)titles {
    if ((self = [super init])) {
        _model = [titles mutableCopy];
        _heights = [NSMutableDictionary dictionary];
        _places = [NSMutableDictionary dictionary];
        _animations = [NSMutableSet set];
        _effect = SlakRowAnimationNone;
        STATE("owner", @"changes rows=%lu heights=%s", (unsigned long)_model.count,
              SlakScrollHeightsOn() ? "delegate" : "list");
    }
    return self;
}

- (void)attachSurface:(SlakSurface *)surface list:(SlakPart *)list scroll:(NSScrollView *)scroll {
    _surface = surface;
    _list = list;
    _scroll = scroll;
    /* A scroll's end is where the kept layers are counted, as the
     * reference counts its kept views. */
    [NSNotificationCenter.defaultCenter addObserver:self
                                           selector:@selector(liveScrollEnded:)
                                               name:NSScrollViewDidEndLiveScrollNotification
                                             object:scroll];
}

- (void)dealloc {
    [NSNotificationCenter.defaultCenter removeObserver:self];
    [_sampler invalidate];
}

- (int)count {
    return (int)_model.count;
}

- (NSString *)titleForRow:(int)row {
    return row >= 0 && row < (int)_model.count ? _model[(NSUInteger)row] : @"";
}

- (float)heightOfRow:(int)row {
    NSNumber *grown = row >= 0 && row < (int)_model.count ? _heights[_model[(NSUInteger)row]] : nil;
    /* -1 is the list's own height, as it is before the list has one. */
    return grown ? grown.floatValue : -1;
}

- (NSString *)madeTitle {
    _made++;
    return [NSString stringWithFormat:@"new %ld", (long)_made];
}

#pragma mark The record around a change

/* Each row's item, so a layer is named by the row it stands for. */
- (NSDictionary<NSNumber *, NSNumber *> *)rowsByItem {
    NSMutableDictionary<NSNumber *, NSNumber *> *rows = [NSMutableDictionary dictionary];
    SlakPart *list = _list;
    int count = list.count;
    for (int row = 0; row < count; row++) {
        rows[@([_surface itemIdOfRow:row inList:list])] = @(row);
    }
    return rows;
}

/* Where a row layer is drawn: its presentation frame in the view, its
 * opacity, and the height of the mask a slide wipes it through. */
static NSString *PlaceOf(CALayer *layer, int row) {
    CALayer *shown = layer.presentationLayer ?: layer;
    CALayer *mask = layer.mask ? (layer.mask.presentationLayer ?: layer.mask) : nil;
    return [NSString stringWithFormat:@"row=%d y=%.1f x=%.1f h=%.1f opacity=%.2f clip=%@", row, shown.frame.origin.y,
                                      shown.frame.origin.x, shown.bounds.size.height, shown.opacity,
                                      mask ? [NSString stringWithFormat:@"%.1f", mask.bounds.size.height] : @"none"];
}

/* The animations Core Animation is running on a row layer and its mask,
 * each written once with its key path, duration, curve and values. */
- (void)logAnimationsOf:(CALayer *)layer item:(NSNumber *)item row:(int)row {
    void (^scan)(CALayer *, NSString *) = ^(CALayer *on, NSString *name) {
      for (NSString *key in on.animationKeys) {
          CAAnimation *animation = [on animationForKey:key];
          NSString *identity = [NSString stringWithFormat:@"%p/%@/%p", on, key, animation];
          if (!animation || [self->_animations containsObject:identity]) {
              continue;
          }
          [self->_animations addObject:identity];
          float c1[2] = {0, 0}, c2[2] = {1, 1};
          if (animation.timingFunction) {
              [animation.timingFunction getControlPointAtIndex:1 values:c1];
              [animation.timingFunction getControlPointAtIndex:2 values:c2];
          }
          NSString *keyPath =
              [animation isKindOfClass:CAPropertyAnimation.class] ? ((CAPropertyAnimation *)animation).keyPath : @"-";
          NSString *values = @"";
          if ([animation isKindOfClass:CABasicAnimation.class]) {
              CABasicAnimation *basic = (CABasicAnimation *)animation;
              values = [NSString stringWithFormat:@" from=%@ to=%@", ValueText(basic.fromValue), ValueText(basic.toValue)];
          }
          STATE("rowlayer", @"animation item=%@ row=%d on=%@ keyPath=%@ duration=%.3f curve=%.2f,%.2f,%.2f,%.2f%@", item,
                row, name, keyPath, animation.duration, c1[0], c1[1], c2[0], c2[1], values);
      }
    };
    scan(layer, @"row");
    if (layer.mask) {
        scan(layer.mask, @"mask");
    }
}

/* Where each row layer stands now, the ones kept and the ones leaving,
 * written for each that moved since it was last written. */
- (void)sampleRowLayers {
    SlakView *view = _surface.view;
    NSDictionary<NSNumber *, NSNumber *> *rows = [self rowsByItem];
    NSMutableDictionary<NSNumber *, CALayer *> *layers = [NSMutableDictionary dictionary];
    for (SlakItem *item in view.rowItems) {
        CALayer *layer = [view layerForItem:item.itemId];
        if (layer) {
            layers[@(item.itemId)] = layer;
        }
    }
    [layers addEntriesFromDictionary:view.leavingRowLayers];
    NSArray<NSNumber *> *items = [layers.allKeys sortedArrayUsingSelector:@selector(compare:)];
    for (NSNumber *item in items) {
        NSNumber *row = rows[item];
        int index = row ? row.intValue : -1;
        CALayer *layer = layers[item];
        [self logAnimationsOf:layer item:item row:index];
        NSString *place = PlaceOf(layer, index);
        if (![_places[item] isEqualToString:place]) {
            _places[item] = place;
            STATE("rowlayer", @"item=%@ %@", item, place);
        }
    }
}

/* The rows that have layers, beside the rows in view. */
- (void)census {
    SlakView *view = _surface.view;
    SlakPart *list = _list;
    NSDictionary<NSNumber *, NSNumber *> *rows = [self rowsByItem];
    int first = -1, last = -1, count = 0;
    for (SlakItem *item in view.rowItems) {
        NSNumber *row = rows[@(item.itemId)];
        if (!row) {
            continue;
        }
        int r = row.intValue;
        first = first < 0 || r < first ? r : first;
        last = r > last ? r : last;
        count++;
    }
    NSRect visible = view.visibleRect;
    int top = -1, bottom = -1;
    for (int r = 0; r < list.count; r++) {
        slim_rect box = [_surface boxOf:list row:r];
        if (box.y + box.h > NSMinY(visible) && box.y < NSMaxY(visible)) {
            top = top < 0 ? r : top;
            bottom = r;
        } else if (box.y >= NSMaxY(visible)) {
            break;
        }
    }
    STATE("list", @"layers=%d-%d n=%d visible=%d-%d rows=%d", first, last, count, top, bottom, list.count);
}

/* The first rows' titles as the model holds them, so a verb's index rule is
 * checked as well as read. */
- (void)checkModel {
    NSMutableArray<NSString *> *model = [NSMutableArray array];
    for (NSUInteger row = 0; row < 8 && row < _model.count; row++) {
        [model addObject:_model[row]];
    }
    STATE("owner", @"model=%@", [model componentsJoinedByString:@"|"]);
}

- (void)sampleFor:(NSTimeInterval)seconds {
    _sampleUntil = NSProcessInfo.processInfo.systemUptime + seconds;
    if (_sampler) {
        return;
    }
    __weak SlakScrollChanges *weakSelf = self;
    _sampler = [NSTimer timerWithTimeInterval:1.0 / 120
                                      repeats:YES
                                        block:^(NSTimer *timer) {
                                          SlakScrollChanges *s = weakSelf;
                                          if (!s) {
                                              [timer invalidate];
                                              return;
                                          }
                                          [s sampleRowLayers];
                                          if (NSProcessInfo.processInfo.systemUptime >= s->_sampleUntil) {
                                              [timer invalidate];
                                              s->_sampler = nil;
                                              [s census];
                                              [s checkModel];
                                          }
                                        }];
    [NSRunLoop.currentRunLoop addTimer:_sampler forMode:NSRunLoopCommonModes];
}

/* One change: where the row layers stood, the verbs, the selection after,
 * and a second of the row layers' movement. */
- (void)change:(NSString *)name verbs:(void (^)(SlakPart *list))verbs {
    SlakPart *list = _list;
    [self sampleRowLayers];
    CALL("owner", @"change %@ begin effect=%@ selection=%@", name, EffectName(_effect), Selection(list));
    verbs(list);
    if (self.rowsChanged) {
        self.rowsChanged();
    }
    CALL("owner", @"change %@ end rows=%d", name, list.count);
    STATE("list", @"selection=%@", Selection(list));
    /* The animations the verbs attached, read before anything runs. */
    [self sampleRowLayers];
    if (self.later) {
        /* Under a replay's clock: the motion over as it would be, and the
         * census a second on, where the sampler below writes it. */
        __weak SlakScrollChanges *weak = self;
        self.later(_effect == SlakRowAnimationNone ? SlakRowSettleSeconds : SlakRowMoveSeconds, ^{
          SlakScrollChanges *s = weak;
          [s->_surface.view finishRowMotion];
          [s sampleRowLayers];
        });
        self.later(1.0, ^{
          [weak census];
          [weak checkModel];
        });
    } else {
        [self sampleFor:1.0];
    }
}

- (void)liveScrollEnded:(NSNotification *)notification {
    (void)notification;
    dispatch_after(dispatch_time(DISPATCH_TIME_NOW, (int64_t)(0.2 * NSEC_PER_SEC)), dispatch_get_main_queue(), ^{
      [self census];
    });
}

#pragma mark The verbs, each on the model first

- (void)insertAt:(int)row {
    [_model insertObject:[self madeTitle] atIndex:(NSUInteger)row];
    [_list insertRowsAtIndexes:[NSIndexSet indexSetWithIndex:(NSUInteger)row] withAnimation:_effect];
}

- (void)removeAt:(int)row {
    if (row < 0 || row >= (int)_model.count) {
        CALL("owner", @"change skipped: no row %d", row);
        return;
    }
    [_model removeObjectAtIndex:(NSUInteger)row];
    [_list removeRowsAtIndexes:[NSIndexSet indexSetWithIndex:(NSUInteger)row] withAnimation:_effect];
}

- (void)moveFrom:(int)from to:(int)to {
    if (from < 0 || from >= (int)_model.count) {
        CALL("owner", @"change skipped: no row %d", from);
        return;
    }
    NSString *title = _model[(NSUInteger)from];
    [_model removeObjectAtIndex:(NSUInteger)from];
    [_model insertObject:title atIndex:(NSUInteger)to];
    [_list moveRowAtIndex:from toIndex:to];
}

- (void)reloadAt:(int)row {
    _model[(NSUInteger)row] = [_model[(NSUInteger)row] stringByAppendingString:@" again"];
    [_list reloadRowsAtIndexes:[NSIndexSet indexSetWithIndex:(NSUInteger)row]];
}

#pragma mark The menu's items

- (void)insertTwo:(id)sender {
    [self change:@"insert 2" verbs:^(SlakPart *list) { (void)list; [self insertAt:2]; }];
}

- (void)insertZero:(id)sender {
    [self change:@"insert 0" verbs:^(SlakPart *list) { (void)list; [self insertAt:0]; }];
}

- (void)insertAtSelected:(id)sender {
    int row = _list.selected;
    [self change:@"insert at selected" verbs:^(SlakPart *list) { (void)list; [self insertAt:row < 0 ? 0 : row]; }];
}

- (void)removeTwo:(id)sender {
    [self change:@"remove 2" verbs:^(SlakPart *list) { (void)list; [self removeAt:2]; }];
}

- (void)removeTwoThree:(id)sender {
    [self change:@"remove 2-3"
           verbs:^(SlakPart *list) {
             [self->_model removeObjectsInRange:NSMakeRange(2, 2)];
             [list removeRowsAtIndexes:[NSIndexSet indexSetWithIndexesInRange:NSMakeRange(2, 2)]
                         withAnimation:self->_effect];
           }];
}

- (void)removeSelected:(id)sender {
    [self change:@"remove selected" verbs:^(SlakPart *list) { [self removeAt:list.selected]; }];
}

- (void)moveFiveOne:(id)sender {
    [self change:@"move 5 to 1" verbs:^(SlakPart *list) { (void)list; [self moveFrom:5 to:1]; }];
}

- (void)moveOneFive:(id)sender {
    [self change:@"move 1 to 5" verbs:^(SlakPart *list) { (void)list; [self moveFrom:1 to:5]; }];
}

- (void)moveSelectedZero:(id)sender {
    [self change:@"move selected to 0" verbs:^(SlakPart *list) { [self moveFrom:list.selected to:0]; }];
}

- (void)moveZeroPastSelected:(id)sender {
    [self change:@"move 0 below selected"
           verbs:^(SlakPart *list) {
             int selected = list.selected;
             [self moveFrom:0 to:selected < 0 ? 1 : selected];
           }];
}

- (void)reloadThree:(id)sender {
    [self change:@"reload 3" verbs:^(SlakPart *list) { (void)list; [self reloadAt:3]; }];
}

- (void)reloadSelected:(id)sender {
    [self change:@"reload selected"
           verbs:^(SlakPart *list) {
             if (list.selected >= 0) {
                 [self reloadAt:list.selected];
             }
           }];
}

- (void)reloadAll:(id)sender {
    [self change:@"reload all" verbs:^(SlakPart *list) { [list reloadData]; }];
}

- (void)noteNumberChanged:(id)sender {
    [self change:@"note number changed"
           verbs:^(SlakPart *list) {
             for (int i = 0; i < 3; i++) {
                 [self->_model addObject:[self madeTitle]];
             }
             [list noteNumberOfRowsChanged];
           }];
}

- (void)growThree:(id)sender {
    [self change:@"grow 3"
           verbs:^(SlakPart *list) {
             self->_heights[self->_model[3]] = @(list.rowHeight * 2);
             [list noteHeightOfRowsWithIndexesChanged:[NSIndexSet indexSetWithIndex:3]];
           }];
}

/* Inside a pair each verb is read against the rows as the verbs before it
 * left them (R35-pairs): remove row 2, then a row inserted at 0. */
- (void)paired:(id)sender {
    [self change:@"pair remove 2 insert 0"
           verbs:^(SlakPart *list) {
             [list beginUpdates];
             [self->_model removeObjectAtIndex:2];
             [list removeRowsAtIndexes:[NSIndexSet indexSetWithIndex:2] withAnimation:self->_effect];
             [self->_model insertObject:[self madeTitle] atIndex:0];
             [list insertRowsAtIndexes:[NSIndexSet indexSetWithIndex:0] withAnimation:self->_effect];
             [list endUpdates];
           }];
}

/* The same, the other way round, the model told as the reference's is:
 * the row before the pair's 2, which the insert has pushed to 3, leaves it,
 * and the list is told row 2. */
- (void)pairedInsertFirst:(id)sender {
    [self change:@"pair insert 0 remove 2"
           verbs:^(SlakPart *list) {
             [list beginUpdates];
             [self->_model insertObject:[self madeTitle] atIndex:0];
             [list insertRowsAtIndexes:[NSIndexSet indexSetWithIndex:0] withAnimation:self->_effect];
             [self->_model removeObjectAtIndex:3];
             [list removeRowsAtIndexes:[NSIndexSet indexSetWithIndex:2] withAnimation:self->_effect];
             [list endUpdates];
           }];
}

/* A pair inside a pair: the remove in the outer, the insert in the inner. */
- (void)nested:(id)sender {
    [self change:@"nested remove 4 insert 1"
           verbs:^(SlakPart *list) {
             [list beginUpdates];
             [self->_model removeObjectAtIndex:4];
             [list removeRowsAtIndexes:[NSIndexSet indexSetWithIndex:4] withAnimation:self->_effect];
             [list beginUpdates];
             [self->_model insertObject:[self madeTitle] atIndex:1];
             [list insertRowsAtIndexes:[NSIndexSet indexSetWithIndex:1] withAnimation:self->_effect];
             [list endUpdates];
             CALL("owner", @"inner pair ended rows=%d", list.count);
             [list endUpdates];
           }];
}

/* A move inside a pair with a remove before it: row 0 removed, and the row
 * standing at 5 after it moved to 2. */
- (void)pairedMove:(id)sender {
    [self change:@"pair remove 0 move 5 to 2"
           verbs:^(SlakPart *list) {
             [list beginUpdates];
             NSString *moved = self->_model[5];
             [self->_model removeObjectAtIndex:0];
             [list removeRowsAtIndexes:[NSIndexSet indexSetWithIndex:0] withAnimation:self->_effect];
             [self->_model removeObject:moved];
             [self->_model insertObject:moved atIndex:2];
             [list moveRowAtIndex:5 toIndex:2];
             [list endUpdates];
           }];
}

/* The selected row removed inside a pair: the did-change comes after the
 * end. */
- (void)pairedRemoveSelected:(id)sender {
    [self change:@"pair remove selected"
           verbs:^(SlakPart *list) {
             [list beginUpdates];
             [self removeAt:list.selected];
             CALL("owner", @"pair still open selection=%@", Selection(list));
             [list endUpdates];
           }];
}

/* A change a second and a half from now, by a timer that runs in every
 * mode, so it lands inside whatever the driver is doing then. */
- (void)later:(SEL)selector name:(NSString *)name {
    CALL("owner", @"change %@ in 1.5 s", name);
    __weak SlakScrollChanges *weakSelf = self;
    if (self.later) {
        self.later(1.5, ^{
          SlakScrollChanges *s = weakSelf;
          if (s) {
              ((void (*)(id, SEL, id))[s methodForSelector:selector])(s, selector, nil);
          }
        });
        return;
    }
    NSTimer *timer = [NSTimer timerWithTimeInterval:1.5
                                            repeats:NO
                                              block:^(NSTimer *t) {
                                                (void)t;
                                                SlakScrollChanges *s = weakSelf;
                                                if (s) {
                                                    ((void (*)(id, SEL, id))[s methodForSelector:selector])(
                                                        s, selector, nil);
                                                }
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
    _effect = (SlakRowAnimation)sender.tag;
    CALL("owner", @"effect=%@", EffectName(_effect));
}

- (void)reportCensus:(id)sender {
    CALL("owner", @"census");
    [self census];
    [self checkModel];
}

- (NSMenu *)menuBar {
    NSMenu *bar = [NSMenu new];
    NSMenuItem *appItem = [bar addItemWithTitle:@"" action:nil keyEquivalent:@""];
    appItem.submenu = [NSMenu new];
    [appItem.submenu addItemWithTitle:@"Quit" action:@selector(terminate:) keyEquivalent:@"q"];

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
        @(SlakRowAnimationNone), @(SlakRowAnimationFade), @(SlakRowAnimationGap), @(SlakRowAnimationSlideUp),
        @(SlakRowAnimationSlideDown), @(SlakRowAnimationSlideLeft), @(SlakRowAnimationSlideRight)
    ];
    for (NSNumber *effect in effects) {
        NSMenuItem *item =
            [effectItem.submenu addItemWithTitle:[@"Effect " stringByAppendingString:EffectName(effect.unsignedIntegerValue)]
                                          action:@selector(chooseEffect:)
                                   keyEquivalent:@""];
        item.target = self;
        item.tag = effect.integerValue;
    }
    return bar;
}

@end
