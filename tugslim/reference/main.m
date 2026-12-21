/*
 * main.m — tugslim-reference: a native AppKit window that writes down
 * everything it does, to read slak against.
 */
#import "Reference.h"

#include <stdio.h>
#include <string.h>

static void usage(FILE *out) {
    fputs("usage: tugslim-reference [--log <path>] [--title <text>] [--multi] [--legacy-scroll]\n"
          "                         [--script] [--parts <path>] [--segments-none]\n"
          "                         [--looks] [--disabled]\n"
          "\n"
          "A window of AppKit's own table, push button, segmented control and switch,\n"
          "and a plain view that reports hover. Every event, call, delegate method,\n"
          "notification, action and change of state is written as one line:\n"
          "\n"
          "    <ms> <kind> <who> <what> <fields>\n"
          "\n"
          "  --log <path>     write the lines to <path>; without it, to standard output\n"
          "  --title <text>   show <text> in the window's title, after its name\n"
          "  --multi          the table takes multiple selection (default: single)\n"
          "  --legacy-scroll  override scrollWheel: in the table, the scroll view and the\n"
          "                   clip view. That takes them out of responsive scrolling and\n"
          "                   shows every scroll event of a gesture. Without it, scrolling\n"
          "                   is read through an event monitor, the clip view's bounds\n"
          "                   and the live-scroll notifications, and stays responsive.\n"
          "  --script         send the window a fixed run of keys and presses made in the\n"
          "                   process, off screen and with the app not active, and quit\n"
          "  --parts <path>   write where the window's parts are, once it is shown, for\n"
          "                   tugslim-drive to aim at\n"
          "  --segments-none  start the segmented control with no segment selected\n"
          "  --looks          write a look line each time a control's rendered bitmap\n"
          "                   changes: whether it is the one it drew at rest, and a\n"
          "                   signature of it, so two looks can be told apart\n"
          "  --disabled       the button, segmented control, switch and table disabled\n"
          "  --help           print this and exit\n",
          out);
}

int main(int argc, const char **argv) {
    @autoreleasepool {
        RefOwner *owner = [RefOwner new];
        const char *log = "-";
        for (int i = 1; i < argc; i++) {
            const char *argument = argv[i];
            if (strcmp(argument, "--help") == 0 || strcmp(argument, "-h") == 0) {
                usage(stdout);
                return 0;
            } else if (strcmp(argument, "--log") == 0 && i + 1 < argc) {
                log = argv[++i];
            } else if (strcmp(argument, "--title") == 0 && i + 1 < argc) {
                owner.note = @(argv[++i]);
            } else if (strcmp(argument, "--multi") == 0) {
                owner.multi = YES;
            } else if (strcmp(argument, "--legacy-scroll") == 0) {
                owner.legacyScroll = YES;
            } else if (strcmp(argument, "--script") == 0) {
                owner.script = YES;
            } else if (strcmp(argument, "--segments-none") == 0) {
                owner.segmentsNone = YES;
            } else if (strcmp(argument, "--looks") == 0) {
                owner.looks = YES;
            } else if (strcmp(argument, "--disabled") == 0) {
                owner.disabled = YES;
            } else if (strcmp(argument, "--parts") == 0 && i + 1 < argc) {
                owner.partsPath = @(argv[++i]);
            } else {
                fprintf(stderr, "tugslim-reference: unknown or incomplete argument '%s'\n\n", argument);
                usage(stderr);
                return 2;
            }
        }
        if (!slak_trace_open(log)) {
            fprintf(stderr, "tugslim-reference: cannot write the log at '%s'\n", log);
            return 1;
        }

        NSApplication *app = [RefApplication sharedApplication];
        /* The self-driven pass shows no Dock icon and is never active. */
        app.activationPolicy = owner.script ? NSApplicationActivationPolicyAccessory
                                            : NSApplicationActivationPolicyRegular;
        app.delegate = owner;
        [app run];
    }
    return 0;
}
