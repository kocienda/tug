// What each `burse <name>` runs. The arguments are those after the name, and the
// result is the exit status.

#ifndef BURSE_COMMANDS_H
#define BURSE_COMMANDS_H

#define BURSE_VERSION "0.1.0"

enum { USAGE_ERROR = 64 };

int command_agent(int count, char **arguments);
int command_ask(int count, char **arguments);
int command_held(int count, char **arguments);
int command_install(int count, char **arguments);
int command_log(int count, char **arguments);
int command_replay(int count, char **arguments);
int command_run(int count, char **arguments);
int command_set(int count, char **arguments);
int command_uninstall(int count, char **arguments);

#endif
