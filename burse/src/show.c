#include "show.h"

#include <errno.h>
#include <math.h>
#include <stdio.h>
#include <string.h>
#include <time.h>
#include <unistd.h>

void show_name(const char *name) {
    for (; *name != '\0'; name++) {
        unsigned char byte = (unsigned char)*name;
        putchar(byte < ' ' || byte == 0x7f ? ' ' : byte);
    }
}

void show_start(const struct log_entry *entry) {
    static int day = -1, year = -1;
    // Of the line's own milliseconds, as the fraction may fall just short of one.
    long long whole = llround(entry->at * 1000);
    time_t seconds = (time_t)(whole / 1000);
    struct tm time;
    if (localtime_r(&seconds, &time) == NULL) return;
    if (time.tm_yday != day || time.tm_year != year) {
        printf("%04d-%02d-%02d\n", time.tm_year + 1900, time.tm_mon + 1, time.tm_mday);
        day = time.tm_yday;
        year = time.tm_year;
    }
    printf("%02d:%02d:%02d.%03d  ", time.tm_hour, time.tm_min, time.tm_sec, (int)(whole % 1000));

    const char *id, *project = "", *command = "";
    if (!line_text(&entry->line, "id", &id)) return;
    line_text(&entry->line, "project", &project);
    line_text(&entry->line, "command", &command);
    show_name(project[0] != '\0' ? project : "(no project)");
    printf(" #%s ", id);
    if (command[0] != '\0') {
        putchar('(');
        show_name(command);
        fputs(") ", stdout);
    }
}

bool show_readable(const char *logs) {
    if (access(logs, R_OK | X_OK) == 0) return true;
    fprintf(stderr, "burse: cannot read the log in %s: %s\n", logs, strerror(errno));
    return false;
}
