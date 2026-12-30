# Builds burse. Written for the make that macOS has, GNU Make 3.81.
#
#     make             build/burse
#     make check       build it, and run the tests on a build with the sanitizers
#     make trial       see whether it works on this Mac, for two busy minutes
#     make install     have launchd run it for whoever asks
#     make clean
#
# With SANITIZE=1 the address and undefined-behaviour sanitizers are built in,
# and everything goes to build/check/ instead of build/.

# By way of xcrun, since the clang on PATH may be another one.
CC := xcrun -sdk macosx clang
CFLAGS := -std=c11 -O2 -g -Wall -Wextra -Werror
LDFLAGS := -framework IOKit -framework CoreFoundation

ifeq ($(SANITIZE),1)
OUT := build/check
CFLAGS += -fsanitize=address,undefined -fno-sanitize-recover=all -fno-omit-frame-pointer
else
OUT := build
endif

# A test is linked with everything but main.c.
SOURCES := $(filter-out src/main.c,$(wildcard src/*.c))
OBJECTS := $(SOURCES:%.c=$(OUT)/%.o)
TESTS := $(patsubst %.c,$(OUT)/%,$(wildcard tests/*_test.c))

HELPERS := $(addprefix $(OUT)/tests/,hold fake caller caller_threads)

.PHONY: all tests check trial install clean
.SECONDARY:

all: $(OUT)/burse

tests: all $(TESTS) $(HELPERS)

check: all
	@$(MAKE) --no-print-directory SANITIZE=1 tests
	@tests/run.sh build/check

trial: all $(OUT)/trials/record $(OUT)/trials/work
	@/bin/bash trials/trial.sh $(OUT)

install: all
	build/burse install

clean:
	rm -rf build

$(OUT)/burse: $(OUT)/src/main.o $(OBJECTS)
	$(CC) $(CFLAGS) $^ $(LDFLAGS) -o $@

$(OUT)/tests/%_test: $(OUT)/tests/%_test.o $(OBJECTS)
	$(CC) $(CFLAGS) $^ $(LDFLAGS) -o $@

# The header has to do for each language, and for two files of one program.
HEADER_USERS := $(addprefix $(OUT)/tests/header_,c.o objc.o cxx.o)
$(OUT)/tests/header_test: $(HEADER_USERS)
$(OUT)/tests/header_c.o: LANGUAGE := -x c -std=c11
$(OUT)/tests/header_objc.o: LANGUAGE := -x objective-c -std=c11
$(OUT)/tests/header_cxx.o: LANGUAGE := -x c++ -std=c++17
$(HEADER_USERS): $(OUT)/tests/header_%.o: tests/header_user.c Makefile
	@mkdir -p $(@D)
	$(CC) $(filter-out -std=c11,$(CFLAGS)) $(LANGUAGE) -DUSER=header_user_$* -Iinclude -MMD -MP -c $< -o $@

# One that has the header and nothing else of burse, as another project would.
$(OUT)/tests/caller: $(OUT)/tests/caller.o
	$(CC) $(CFLAGS) $^ -o $@

# The same with the thread sanitizer, which cannot be had beside the others.
$(OUT)/tests/caller_threads: tests/caller.c include/burse.h Makefile
	@mkdir -p $(@D)
	$(CC) $(filter-out -fsanitize% -fno-sanitize%,$(CFLAGS)) -fsanitize=thread -Iinclude $< -o $@

$(OUT)/tests/fake: $(OUT)/tests/fake.o
	$(CC) $(CFLAGS) $^ -o $@

# The recorder is built with nothing of burse's to be found.
$(OUT)/trials/record: trials/record.c Makefile
	@mkdir -p $(@D)
	$(CC) $(CFLAGS) $< $(LDFLAGS) -o $@

$(OUT)/trials/work: $(OUT)/trials/work.o
	$(CC) $(CFLAGS) $^ -o $@

# The tests' own caller shares the line format with burse and nothing more.
$(OUT)/tests/hold: $(OUT)/tests/hold.o $(OUT)/src/line.o
	$(CC) $(CFLAGS) $^ -o $@

$(OUT)/%.o: %.c Makefile
	@mkdir -p $(@D)
	$(CC) $(CFLAGS) -Iinclude -Isrc -MMD -MP -c $< -o $@

-include $(wildcard $(OUT)/src/*.d $(OUT)/tests/*.d $(OUT)/trials/*.d)
