# shellcheck shell=sh
# Asking burse from a shell script. Copy this file into a project and read it in:
#
#     . scripts/burse.sh
#     burse_run --wait -- ./test-one "$name"
#     burse_run --cores 12 -- sh -c 'swift build -j "$BURSE_CORES"'
#     burse_run --jobs 12 -- make all
#     burse_run --guest --cores 4 --memory 8 --wait -- ./start-guest
#
# The words are those of `burse run` and `burse ask`. On a Mac with no burse, the
# command is run as it would be when burse does not answer, so a script needs
# nothing else. This is for sh, bash and zsh.

burse_run() {
    if command -v burse >/dev/null 2>&1; then
        burse run "$@"
    else
        (burse_without run "$@")
    fi
}

burse_ask() {
    if command -v burse >/dev/null 2>&1; then
        burse ask "$@"
    else
        (burse_without ask "$@")
    fi
}

# What burse does when no agent answers. It is run in a shell of its own.
burse_without() {
    verb=$1
    cores=
    memory=
    kind=
    jobs=
    shift
    while [ $# -gt 0 ]; do
        case $1 in
        --)
            shift
            break
            ;;
        --cores | --jobs)
            cores=${2:-}
            case $cores in
            '' | *[!0-9]* | 0)
                echo "burse $verb: not a number of ${1#--}: $cores" >&2
                exit 64
                ;;
            esac
            [ "$1" = --cores ] || jobs=$cores
            shift 2
            ;;
        --memory)
            memory=${2:-}
            case $memory in
            '' | . | *[!0-9.]* | *.*.*)
                echo "burse $verb: not a number of GB: $memory" >&2
                exit 64
                ;;
            esac
            shift 2
            ;;
        --slot | --guest | --fixed | --gpu | --quiet)
            kind=$1
            shift
            ;;
        --wait | --wait=*) shift ;;
        --waited | --project | --what | --can | --jobs-style)
            [ $# -gt 1 ] || exit 64
            shift 2
            ;;
        --*)
            echo "burse $verb: there is no option $1" >&2
            exit 64
            ;;
        *) break ;;
        esac
    done
    if [ "$verb" = ask ]; then
        if [ -n "$kind$memory" ]; then
            echo yes
        else
            echo "${cores:-yes}"
        fi
        exit 0
    fi
    if [ $# -eq 0 ]; then
        echo "burse run: there is no command to run" >&2
        exit 64
    fi
    # An ask for memory, the GPU or a quiet Mac says nothing of cores.
    if [ -n "$cores" ] || [ -z "${kind#--slot}$memory" ]; then
        BURSE_CORES=${cores:-1}
        export BURSE_CORES
    fi
    # With no word of jobs, make would do one at a time.
    if [ -n "$jobs" ]; then
        flags=" ${MAKEFLAGS:-}"
        case $flags in
        *--jobserver*) ;;
        *" -- "*) MAKEFLAGS="${flags%% -- *} -j$jobs -- ${flags#* -- }" ;;
        *) MAKEFLAGS="$flags -j$jobs" ;;
        esac
        export MAKEFLAGS
    fi
    "$@"
}
