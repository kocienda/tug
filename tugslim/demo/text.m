/*
 * text.m — text fields that are edited as AppKit's are.
 *
 * Slak draws a field's text until it is edited; the window's field editor then
 * stands over it, with the same glyphs on the same pixels, so nothing moves.
 * The left column is a field in each of its looks, one of which says whether
 * what is in it is an address as it is typed. The right is a field with each of
 * the system's text features on a switch, all of them off until asked for.
 */
#import "panes.h"

static const char *const kSizes[] = {"Small", "Medium", "Large"};
static const char *const kValidations[] = {"None", "Valid", "Warning", "Invalid"};
static const slim_validation kValidationValues[] = {SLIM_VALIDATION_DEFAULT, SLIM_VALIDATION_VALID,
                                                    SLIM_VALIDATION_WARNING, SLIM_VALIDATION_INVALID};

static const struct {
    const char *label;
    NSString *property;
} kFeatures[] = {
    {"Spelling", @"continuousSpellCheckingEnabled"},
    {"Grammar", @"grammarCheckingEnabled"},
    {"Correction", @"automaticSpellingCorrectionEnabled"},
    {"Smart quotes", @"automaticQuoteSubstitutionEnabled"},
    {"Smart dashes", @"automaticDashSubstitutionEnabled"},
    {"Replacement", @"automaticTextReplacementEnabled"},
    {"Links", @"automaticLinkDetectionEnabled"},
    {"Data", @"automaticDataDetectionEnabled"},
    {"Smart insert", @"smartInsertDeleteEnabled"},
    {"Completion", @"automaticTextCompletionEnabled"},
    {"Prediction", @"inlinePredictionEnabled"},
    {"Math", @"mathExpressionCompletionEnabled"},
    {"Writing Tools", @"writingToolsEnabled"},
    {"Accent popup", @"accentPopupEnabled"},
};
enum { kFeatureCount = sizeof kFeatures / sizeof kFeatures[0] };

@implementation DemoTextPane {
    NSMutableArray<SlakPart *> *_captions, *_fields, *_switches;
    SlakPart *_plain, *_long, *_empty, *_email, *_ghost, *_featured;
    SlakPart *_sizeLabel, *_size, *_validLabel, *_valid, *_featuresHead, *_featuresHint, *_all, *_none, *_menuHint;
}

- (instancetype)initWithKit:(DemoKit *)kit {
    if ((self = [super initWithKit:kit
                              name:"text"
                             title:@"Text fields"
                              hint:@"Tab goes from field to field, Return sends the field's action, and a right-click opens slak's own menu."])) {
        _captions = [NSMutableArray array];
        _fields = [NSMutableArray array];
        _switches = [NSMutableArray array];
        _plain = [self add:"Plain" text:@"Click to put the caret here" look:(slim_text_field){0}];
        _empty = [self add:"Placeholder" text:@"" look:(slim_text_field){0}];
        _empty.placeholder = @"Nothing yet";
        _long = [self add:"Overflowing" text:@"The quick brown fox jumps over the lazy dog and keeps on running to the end of the line" look:(slim_text_field){0}];
        _email = [self add:"Checked" text:@"someone@example" look:(slim_text_field){0}];
        _email.placeholder = @"name@example.com";
        [self check:_email];
        [self add:"Read-only" text:@"Select and copy this, but not change it" look:(slim_text_field){.read_only = true}];
        [self add:"Disabled" text:@"Not now" look:(slim_text_field){0}].enabled = NO;
        [self add:"Heavy" text:@"Bold type" look:(slim_text_field){.weight = 700}];
        [self add:"No border" text:@"Its border shows only as it is edited" look:(slim_text_field){.borderless = true}];
        _ghost = [self add:"Ghost" text:@"A line of text until it is clicked" look:[self ghostLook]];

        _sizeLabel = [self text:"sizelabel" size:12 weight:500 ink:DEMO_MUTED value:^{ return @"Size"; }];
        _size = [self segments:"size"
                          look:(slim_segmented_control){.items = kSizes, .count = 3, .size = SLIM_SIZE_SM}
                      selected:1
                           act:^(SlakPart *part) {
                             [self sizeFields:(slim_size)(SLIM_SIZE_SM + part.selected)];
                           }];
        _validLabel = [self text:"validlabel" size:12 weight:500 ink:DEMO_MUTED value:^{ return @"Border"; }];
        _valid = [self segments:"valid"
                           look:(slim_segmented_control){.items = kValidations, .count = 4, .size = SLIM_SIZE_SM}
                       selected:0
                            act:^(SlakPart *part) {
                              for (SlakPart *field in @[ self->_plain, self->_empty, self->_long ]) {
                                  slim_text_field look = field.fieldLook;
                                  look.validation = kValidationValues[part.selected];
                                  field.fieldLook = look;
                              }
                            }];
        [self buildFeatures];
        [self sizeFields:SLIM_SIZE_MD];
        SlakSurface *surface = self.surface;
        surface.layout = ^(SlakSurface *s, CGSize size) {
          (void)s;
          [self layOut:size];
        };
    }
    return self;
}

- (SlakPart *)add:(const char *)label text:(NSString *)text look:(slim_text_field)look {
    char name[48];
    snprintf(name, sizeof name, "caption %s", label);
    [_captions addObject:[self text:name size:12 weight:500 ink:DEMO_MUTED value:^{ return @(label); }]];
    snprintf(name, sizeof name, "field %s", label);
    if (!look.ghost) {
        look.size = SLIM_SIZE_MD;
    }
    SlakPart *field = [self field:name width:290 look:look];
    field.stringValue = text;
    [self on:field
          do:^(SlakPart *part) {
            [self.kit note:[NSString stringWithFormat:@"%s sent its action: “%@”", label, part.stringValue]];
          }];
    [_fields addObject:field];
    return field;
}

- (slim_text_field)ghostLook {
    return (slim_text_field){
        .ghost = true, .line = {.size = 15, .weight = 500, .line_height = 22, .ink = [self.kit color:DEMO_INK]}};
}

- (void)themeChanged {
    _ghost.fieldLook = [self ghostLook];
    [super themeChanged];
}

- (void)sizeFields:(slim_size)size {
    for (SlakPart *field in _fields) {
        slim_text_field look = field.fieldLook;
        if (!look.ghost) {
            look.size = size;
            field.fieldLook = look;
        }
    }
    self.surface.view.needsLayout = YES;
}

/* An address as it stands: nothing, not one yet, or one. */
- (void)check:(SlakPart *)field {
    NSString *text = field.stringValue;
    NSRange at = [text rangeOfString:@"@"];
    BOOL whole = at.location != NSNotFound && at.location > 0 &&
                 [text rangeOfString:@"." options:0 range:NSMakeRange(NSMaxRange(at), text.length - NSMaxRange(at))].location != NSNotFound &&
                 ![text hasSuffix:@"."];
    slim_text_field look = field.fieldLook;
    look.validation = !text.length ? SLIM_VALIDATION_DEFAULT : whole ? SLIM_VALIDATION_VALID : SLIM_VALIDATION_INVALID;
    field.fieldLook = look;
}

- (void)slakFieldDidChange:(SlakPart *)field {
    if (field == _email) {
        [self check:field];
    }
    [self.kit note:[NSString stringWithFormat:@"Changed: %d character(s)", (int)field.stringValue.length]];
}

- (void)slakFieldDidBeginEditing:(SlakPart *)field {
    (void)field;
    [self.kit note:@"Began editing"];
}

- (void)slakField:(SlakPart *)field didEndEditing:(NSTextMovement)movement {
    (void)field;
    [self.kit note:movement == NSTextMovementReturn ? @"Ended by Return"
                   : movement == NSTextMovementTab  ? @"Ended by Tab"
                                                    : @"Ended"];
}

#pragma mark - The system's text features

- (void)buildFeatures {
    _featuresHead = [self text:"featureshead" size:15 weight:600 ink:DEMO_INK value:^{ return @"The system's text features"; }];
    _featuresHint = [self text:"featureshint" size:12 weight:400 ink:DEMO_MUTED value:^{ return @"Each is off until its owner asks for it."; }];
    _featured = [self field:"featured" width:330 look:(slim_text_field){.size = SLIM_SIZE_MD}];
    _featured.stringValue = @"teh quick \"fox\" -- 2+2=";
    char name[48];
    for (int i = 0; i < kFeatureCount; i++) {
        snprintf(name, sizeof name, "feature %s", kFeatures[i].label);
        [_switches addObject:[self switchNamed:name
                                          look:(slim_switch){.label = kFeatures[i].label, .size = SLIM_SIZE_MD}
                                           act:^(SlakPart *part) {
                                             [self feature:i on:part.on];
                                             [self again];
                                           }]];
    }
    slim_push_button look = {.label = "All on", .emphasis = SLIM_EMPHASIS_OUTLINED, .role = SLIM_ROLE_ACTION, .size = SLIM_SIZE_SM};
    _all = [self button:"allon"
                   look:look
                    act:^(SlakPart *part) {
                      (void)part;
                      [self everyFeature:YES];
                    }];
    look.label = "All off";
    _none = [self button:"alloff"
                    look:look
                     act:^(SlakPart *part) {
                       (void)part;
                       [self everyFeature:NO];
                     }];
    _menuHint = [self text:"menuhint" size:12 weight:400 ink:DEMO_MUTED value:^{ return @"With Accent popup on, hold down e."; }];
}

- (void)feature:(int)i on:(BOOL)on {
    [_featured setValue:@(on) forKey:kFeatures[i].property];
    [self.kit note:[NSString stringWithFormat:@"%s is %s", kFeatures[i].label, on ? "on" : "off"]];
}

/* A feature is the next edit's, so one under way begins again to show it. */
- (void)again {
    if (self.surface.editedField == _featured) {
        [_featured selectText:nil];
    }
}

- (void)everyFeature:(BOOL)on {
    for (int i = 0; i < kFeatureCount; i++) {
        _switches[(NSUInteger)i].on = on;
        [self feature:i on:on];
    }
    [self.surface refresh];
    [self again];
    [self.kit note:on ? @"Every text feature is on" : @"Every text feature is off"];
}

- (void)layOut:(CGSize)size {
    const float left = 120, line = 44;
    float right = MAX(500, roundf((float)size.width / 2) + 40), y = 88;
    float width = MIN(420, right - left - 48);
    [self line:@[ _sizeLabel ] at:(slim_point){24, y} gap:0 height:28];
    [self line:@[ _size ] at:(slim_point){left, y} gap:0 height:28];
    [self line:@[ _validLabel ] at:(slim_point){24, y + 38} gap:0 height:28];
    [self line:@[ _valid ] at:(slim_point){left, y + 38} gap:0 height:28];
    y += 84;
    for (NSUInteger i = 0; i < _fields.count; i++) {
        _fields[i].fieldWidth = width;
        [self line:@[ _captions[i] ] at:(slim_point){24, y} gap:0 height:36];
        [self line:@[ _fields[i] ] at:(slim_point){left, y} gap:0 height:36];
        y += line;
    }
    y = 88;
    [self.surface movePart:_featuresHead to:(slim_point){right, y}];
    [self.surface movePart:_featuresHint to:(slim_point){right, y + 24}];
    _featured.fieldWidth = MIN(420, (float)size.width - right - 24);
    [self line:@[ _featured ] at:(slim_point){right, y + 52} gap:0 height:36];
    for (NSUInteger i = 0; i < _switches.count; i++) {
        [self line:@[ _switches[i] ]
                at:(slim_point){right + (float)(i % 2) * 170, y + 106 + (float)(i / 2) * 36}
               gap:0
            height:28];
    }
    y += 106 + kFeatureCount / 2 * 36 + 12;
    [self line:@[ _all, _none, _menuHint ] at:(slim_point){right, y} gap:10 height:28];
}

@end
