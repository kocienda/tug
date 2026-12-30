#include "commands.h"

#include <stdio.h>
#include <string.h>

static int command_version(int count, char **arguments) {
    (void)arguments;
    if (count != 0) {
        fputs("usage: burse version\n", stderr);
        return USAGE_ERROR;
    }
    printf("burse %s\n", BURSE_VERSION);
    return 0;
}

static const struct {
    const char *name;
    int (*run)(int count, char **arguments);
} commands[] = {
    {"run", command_run},
    {"ask", command_ask},
    {"held", command_held},
    {"set", command_set},
    {"log", command_log},
    {"replay", command_replay},
    {"install", command_install},
    {"uninstall", command_uninstall},
    {"agent", command_agent},
    {"version", command_version},
};

int main(int count, char **arguments) {
    const int known = sizeof commands / sizeof *commands;
    for (int i = 0; count > 1 && i < known; i++) {
        if (strcmp(arguments[1], commands[i].name) == 0)
            return commands[i].run(count - 2, arguments + 2);
    }
    fputs("usage: burse", stderr);
    for (int i = 0; i < known; i++) fprintf(stderr, "%s %s", i > 0 ? " |" : "", commands[i].name);
    fputs("\n", stderr);
    return USAGE_ERROR;
}
