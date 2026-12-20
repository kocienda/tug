/*
 * Script.m — the reference window driving itself.
 *
 * `tugslim-reference --script` sends its own window a fixed run of keys and
 * presses, made in the process, and quits. The window is off every screen
 * and the app is never active, so the run takes nothing from the person at
 * the machine, and for the same reason it shows only part of the truth: a
 * key never passes the application's key-equivalent step, a press never
 * meets AppKit's gesture tracking, and nothing that depends on a key window
 * or an active app is as it would be. The run is a check that the tool
 * writes what it should; what AppKit really does is read by hand.
 *
 * Each step is a `call script` line naming it, the lines it caused, and a
 * `state script` line of where it left the window.
 */
#import "Reference.h"

@implementation RefOwner (Script)

- (void)traceResult {
    slak_trace(SLAK_TRACE_STATE, "script", @"selection=%@ clipY=%.1f segment=%ld switch=%s firstResponder=%s",
               RefSelection(self.table), self.scroll.contentView.bounds.origin.y, (long)self.segments.selectedSegment,
               self.toggle.state == NSControlStateValueOn ? "on" : "off", RefName(self.window.firstResponder));
}

- (void)focus:(NSView *)view {
    slak_trace(SLAK_TRACE_CALL, "script", @"focus view=%s", RefName(view));
    [self.window makeFirstResponder:view];
}

/* A key pressed and released, then a wait long enough for an animated
 * scroll to settle. */
- (void)key:(unichar)character code:(unsigned short)code modifiers:(NSEventModifierFlags)modifiers label:(NSString *)label {
    slak_trace(SLAK_TRACE_CALL, "script", @"key '%@' firstResponder=%s", label, RefName(self.window.firstResponder));
    NSString *characters = [NSString stringWithCharacters:&character length:1];
    for (int down = 1; down >= 0; down--) {
        NSEvent *event = [NSEvent keyEventWithType:down ? NSEventTypeKeyDown : NSEventTypeKeyUp
                                          location:NSZeroPoint
                                     modifierFlags:modifiers
                                         timestamp:NSProcessInfo.processInfo.systemUptime
                                      windowNumber:self.window.windowNumber
                                           context:nil
                                        characters:characters
                       charactersIgnoringModifiers:characters
                                         isARepeat:NO
                                           keyCode:code];
        [self.window sendEvent:event];
    }
    [NSRunLoop.currentRunLoop runUntilDate:[NSDate dateWithTimeIntervalSinceNow:0.35]];
    [self traceResult];
}

/* A press at `from` in `view`, dragged to `to` when that is another point,
 * and released. The drags and the release are queued before the press is
 * sent, because the press does not return until its tracking loop has read
 * a release. */
- (void)press:(NSView *)view from:(NSPoint)from to:(NSPoint)to clicks:(NSInteger)clicks label:(NSString *)label {
    slak_trace(SLAK_TRACE_CALL, "script", @"press '%@'", label);
    NSTimeInterval now = NSProcessInfo.processInfo.systemUptime;
    NSInteger number = self.window.windowNumber;
    NSEvent * (^make)(NSEventType, NSPoint) = ^(NSEventType type, NSPoint at) {
        return [NSEvent mouseEventWithType:type
                                  location:at
                             modifierFlags:0
                                 timestamp:now
                              windowNumber:number
                                   context:nil
                               eventNumber:0
                                clickCount:clicks
                                  pressure:type == NSEventTypeLeftMouseUp ? 0 : 1];
    };
    NSPoint start = [view convertPoint:from toView:nil];
    NSPoint end = [view convertPoint:to toView:nil];
    if (!NSEqualPoints(start, end)) {
        for (int step = 1; step <= 4; step++) {
            NSPoint at = NSMakePoint(start.x + (end.x - start.x) * step / 4, start.y + (end.y - start.y) * step / 4);
            [NSApp postEvent:make(NSEventTypeLeftMouseDragged, at) atStart:NO];
        }
    }
    [NSApp postEvent:make(NSEventTypeLeftMouseUp, end) atStart:NO];
    [self.window sendEvent:make(NSEventTypeLeftMouseDown, start)];
    [self traceResult];
}

- (void)click:(NSView *)view at:(NSPoint)at clicks:(NSInteger)clicks label:(NSString *)label {
    [self press:view from:at to:at clicks:clicks label:label];
}

- (void)rightClick:(NSView *)view at:(NSPoint)at label:(NSString *)label {
    slak_trace(SLAK_TRACE_CALL, "script", @"press '%@'", label);
    NSEvent *event = [NSEvent mouseEventWithType:NSEventTypeRightMouseDown
                                        location:[view convertPoint:at toView:nil]
                                   modifierFlags:0
                                       timestamp:NSProcessInfo.processInfo.systemUptime
                                    windowNumber:self.window.windowNumber
                                         context:nil
                                     eventNumber:0
                                      clickCount:1
                                        pressure:1];
    [self.window sendEvent:event];
    [self traceResult];
}

- (void)runScript {
    NSEventModifierFlags function = NSEventModifierFlagFunction;
    NSEventModifierFlags arrow = NSEventModifierFlagFunction | NSEventModifierFlagNumericPad;
    NSTableView *table = self.table;

    [self focus:table];
    [self key:NSDownArrowFunctionKey code:125 modifiers:arrow label:@"Down, no selection"];
    [self key:NSDownArrowFunctionKey code:125 modifiers:arrow label:@"Down"];
    [self key:NSUpArrowFunctionKey code:126 modifiers:arrow label:@"Up"];
    [self key:NSUpArrowFunctionKey code:126 modifiers:arrow label:@"Up at the first row"];
    [self key:NSPageDownFunctionKey code:121 modifiers:function label:@"Page Down"];
    [self key:NSPageUpFunctionKey code:116 modifiers:function label:@"Page Up"];
    [self key:NSEndFunctionKey code:119 modifiers:function label:@"End"];
    [self key:NSHomeFunctionKey code:115 modifiers:function label:@"Home"];
    [self key:NSDownArrowFunctionKey code:125 modifiers:arrow | NSEventModifierFlagOption label:@"Option-Down"];
    [self key:NSDownArrowFunctionKey code:125 modifiers:arrow label:@"Down at the last row"];
    [self key:NSUpArrowFunctionKey code:126 modifiers:arrow | NSEventModifierFlagOption label:@"Option-Up"];
    slak_trace(SLAK_TRACE_CALL, "script", @"deselect");
    [table deselectAll:nil];
    [self traceResult];
    [self key:NSUpArrowFunctionKey code:126 modifiers:arrow label:@"Up, no selection"];
    [table deselectAll:nil];
    [self traceResult];
    [self key:NSDownArrowFunctionKey code:125 modifiers:arrow | NSEventModifierFlagOption label:@"Option-Down, no selection"];
    [table deselectAll:nil];
    [self traceResult];
    [self key:NSUpArrowFunctionKey code:126 modifiers:arrow | NSEventModifierFlagOption label:@"Option-Up, no selection"];
    [table selectRowIndexes:[NSIndexSet indexSetWithIndex:0] byExtendingSelection:NO];
    [self traceResult];
    [self key:NSDownArrowFunctionKey code:125 modifiers:arrow | NSEventModifierFlagCommand label:@"Command-Down"];
    [self key:NSDownArrowFunctionKey code:125 modifiers:arrow | NSEventModifierFlagShift label:@"Shift-Down"];
    [self key:NSUpArrowFunctionKey code:126 modifiers:arrow | NSEventModifierFlagCommand label:@"Command-Up"];
    [self key:NSUpArrowFunctionKey code:126 modifiers:arrow | NSEventModifierFlagShift label:@"Shift-Up"];
    [self key:NSDownArrowFunctionKey code:125 modifiers:arrow | NSEventModifierFlagControl label:@"Control-Down"];
    [self key:NSDownArrowFunctionKey
          code:125
     modifiers:arrow | NSEventModifierFlagOption | NSEventModifierFlagShift
         label:@"Option-Shift-Down"];
    [self key:NSUpArrowFunctionKey
          code:126
     modifiers:arrow | NSEventModifierFlagOption | NSEventModifierFlagCommand
         label:@"Command-Option-Up"];
    [self key:NSEndFunctionKey code:119 modifiers:function | NSEventModifierFlagShift label:@"Shift-End"];
    [self key:NSHomeFunctionKey code:115 modifiers:function | NSEventModifierFlagCommand label:@"Command-Home"];
    [self key:NSLeftArrowFunctionKey code:123 modifiers:arrow label:@"Left"];
    [self key:NSRightArrowFunctionKey code:124 modifiers:arrow label:@"Right"];
    [self key:'k' code:40 modifiers:0 label:@"letter k"];
    [self key:' ' code:49 modifiers:0 label:@"Space"];
    [self key:'\r' code:36 modifiers:0 label:@"Return"];
    [self key:0x1b code:53 modifiers:0 label:@"Escape"];
    [self key:'a' code:0 modifiers:NSEventModifierFlagCommand label:@"Command-A as a key"];
    slak_trace(SLAK_TRACE_CALL, "script", @"menu 'Select All'");
    [NSApp sendAction:@selector(selectAll:) to:nil from:NSApp.mainMenu];
    [self traceResult];
    [self key:'\t' code:48 modifiers:0 label:@"Tab from the table"];
    [self key:'\t' code:48 modifiers:0 label:@"Tab again"];
    [self key:NSBackTabCharacter code:48 modifiers:NSEventModifierFlagShift label:@"Shift-Tab"];

    [self focus:self.button];
    [self key:' ' code:49 modifiers:0 label:@"Space on the button"];
    [self key:'\r' code:36 modifiers:0 label:@"Return on the button"];
    [self key:NSDownArrowFunctionKey code:125 modifiers:arrow label:@"Down on the button"];

    [self focus:self.segments];
    [self key:NSRightArrowFunctionKey code:124 modifiers:arrow label:@"Right on the segmented control"];
    [self key:NSRightArrowFunctionKey code:124 modifiers:arrow label:@"Right again"];
    [self key:NSRightArrowFunctionKey code:124 modifiers:arrow label:@"Right at the last segment"];
    [self key:NSLeftArrowFunctionKey code:123 modifiers:arrow label:@"Left on the segmented control"];
    [self key:' ' code:49 modifiers:0 label:@"Space on the segmented control"];
    [self key:'\t' code:48 modifiers:0 label:@"Tab from the segmented control"];

    [self focus:self.toggle];
    [self key:' ' code:49 modifiers:0 label:@"Space on the switch"];

    [table scrollRowToVisible:0];
    [self.scroll.contentView scrollToPoint:NSZeroPoint];
    CGFloat pitch = table.rowHeight + table.intercellSpacing.height;
    NSPoint third = NSMakePoint(40, pitch * 3.5), sixth = NSMakePoint(40, pitch * 6.5);
    [self click:table at:third clicks:1 label:@"click a table row"];
    [self click:table at:third clicks:1 label:@"click the selected row again"];
    [self click:table at:third clicks:2 label:@"double-click the row"];
    [self press:table from:third to:sixth clicks:1 label:@"press a row, drag three rows down, release"];
    [self rightClick:table at:sixth label:@"right-click a row"];

    NSPoint inButton = NSMakePoint(30, 14);
    [self click:self.button at:inButton clicks:1 label:@"click the button"];
    [self press:self.button from:inButton to:NSMakePoint(30, 200) clicks:1 label:@"press the button, drag off, release"];
    [self click:self.segments at:NSMakePoint(110, 14) clicks:1 label:@"click the middle segment"];
    [self press:self.segments
           from:NSMakePoint(30, 14)
             to:NSMakePoint(180, 14)
         clicks:1
          label:@"press the first segment, drag to the third, release"];
    [self click:self.toggle at:NSMakePoint(20, 12) clicks:1 label:@"click the switch"];

    /* The run ends as a reading does, by closing the window, so the views'
     * departure is written too. */
    slak_trace(SLAK_TRACE_CALL, "script", @"close");
    [self.window close];
}

@end
