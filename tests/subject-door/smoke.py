#!/usr/bin/env python3
"""Drive Tug's subject door end to end from a client that is not the harness.

Launches the app-test bundle exactly as the subject door's launch contract
states, speaks the subject protocol (one JSON object a line over the unix
socket the launch names), and checks each verb's answer. Standard library
only: the point is that a filming client needs nothing of Tug's.

    smoke.py <path to the app-test .app bundle>

Runs three launches. The first launches under the user's own data root, with
the ledgers in its instance directory there. The second sets `TUG_DATA_DIR` to
a scratch root, as a shoot that stages real arcs does: it cuts an arc in a
scratch repository with the checkout's built `tugtool` under that root,
writes a made-up start into the root's arc log, and checks that the app reads
the same log, that the ledgers it requires are the ones under that root, and
that `quit` reclaims the instance there. The third is not isolated, its
instance id lacking the shoot prefix (its ledgers are still its own), and
checks that `hello` is refused `IsolationError` and that every other verb is
refused the same way after it; closing the socket ends that app.

`$TUGTOOL` names the `tugtool` to use; by default the checkout's debug build.
Every call waits a bounded time for its answer, so a door that never answers
fails the shoot rather than hanging it.

Prints one line per check, `ok <name>` or `fail <name>: <why>`, and ends
`VERDICT: PASS` or `VERDICT: FAIL`. Exits 0 only on a pass.
"""

import json
import os
import shutil
import socket
import subprocess
import sys
import tempfile
import time
import uuid

CHECKOUT = os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
TUGTOOL = os.environ.get("TUGTOOL") or os.path.join(CHECKOUT, "tugrust", "target", "debug", "tugtool")
SCRATCH_ARC = "shoot-scratch"
# How long a call waits for its answer beyond what it asks the app to wait.
CALL_GRACE_S = 30.0
# A call that names no wait of its own: `tug.seedDeck` takes up to 15 s and
# `tug.seedLedger` up to 60 s inside the app.
CALL_DEFAULT_S = 90.0

LEDGERS = [
    ("TUG_CHANGES_DB", "changes.db"),
    ("TUG_PROMPT_HISTORY_DB", "prompt_history.db"),
    ("TUG_SESSIONS_DB", "sessions.db"),
    ("TUG_SESSION_INDEX_DB", "session_index.db"),
    ("TUG_SEMANTIC_DB", "semantic.db"),
    ("TUG_REPORT_GAPS_DB", "report_gaps.db"),
    ("TUG_EMBLEM_ROTATION_DB", "emblem_rotation.db"),
]

CORE_VERBS = ["hello", "window.get", "window.setContentSize", "locate", "act", "wait", "quit"]
TUG_VERBS = [
    "tug.evalJS", "tug.waitForCondition", "tug.dispatchControlAction", "tug.setPageZoom",
    "tug.spawnSessionNew", "tug.ingestSessionMetadata", "tug.driveSession", "tug.seedLedger",
    "tug.seedDeckState", "tug.seedSessionState", "tug.seedDeck",
]

# One card in one pane: the deck `tug.seedDeck` stages.
SHOOT_DECK = {
    "cards": [{"id": "A", "componentId": "gallery-prompt-entry", "title": "Shoot", "closable": True}],
    "panes": [{
        "id": "p1", "position": {"x": 40, "y": 40}, "size": {"width": 480, "height": 320},
        "cardIds": ["A"], "activeCardId": "A", "title": "", "acceptsFamilies": ["maker"],
    }],
    "activePaneId": "p1",
    "hasFocus": True,
}

failures = []


def check(name, ok, why=""):
    if ok:
        print(f"ok {name}", flush=True)
    else:
        failures.append(name)
        print(f"fail {name}: {why}", flush=True)


class DoorError(Exception):
    def __init__(self, error):
        self.name = (error or {}).get("name", "")
        self.message = (error or {}).get("message", "")
        super().__init__(f"{self.name}: {self.message}")


class Door:
    """One subject connection. The listener accepts exactly one client and
    its EOF quits the app, so this connection is kept for the whole shoot."""

    def __init__(self, sock):
        self.sock = sock
        self.reader = sock.makefile("r", encoding="utf-8")
        self.next_id = 0

    def call(self, method, **fields):
        self.next_id += 1
        request = dict(fields, id=self.next_id, method=method)
        asked = fields.get("timeoutMs")
        limit = asked / 1000 + CALL_GRACE_S if is_number(asked) and 0 <= asked < 1e7 else CALL_DEFAULT_S
        answer = self.send(json.dumps(request), method, limit)
        if answer.get("id") != self.next_id:
            raise ConnectionError(f"{method}: answer id {answer.get('id')} for request {self.next_id}")
        if not answer.get("ok"):
            raise DoorError(answer.get("error"))
        return answer.get("value")

    def send(self, line, method, limit=CALL_DEFAULT_S):
        """Write one line and read one answer within `limit` seconds."""
        self.sock.settimeout(limit)
        try:
            self.sock.sendall((line + "\n").encode("utf-8"))
            answer = self.reader.readline()
        except (socket.timeout, TimeoutError):
            raise ConnectionError(f"no answer to {method} within {limit:.0f} s") from None
        if not answer:
            raise ConnectionError(f"the app closed the socket during {method}")
        return json.loads(answer)

    def close(self):
        # The reader holds the socket's descriptor too: closing the socket
        # alone defers the real close until the reader goes, and the app
        # never sees its client leave. Shut the connection down first.
        try:
            self.sock.shutdown(socket.SHUT_RDWR)
        except OSError:
            pass
        try:
            self.reader.close()
            self.sock.close()
        except OSError:
            pass


def connect(path, deadline_s=30.0):
    """Retry until one connection succeeds, and keep that one."""
    deadline = time.monotonic() + deadline_s
    while True:
        sock = socket.socket(socket.AF_UNIX, socket.SOCK_STREAM)
        try:
            sock.connect(path)
            return sock
        except (FileNotFoundError, ConnectionRefusedError):
            sock.close()
            if time.monotonic() >= deadline:
                raise TimeoutError(f"no socket at {path} within {deadline_s:.0f} s")
            time.sleep(0.1)


def wait_until(predicate, deadline_s):
    deadline = time.monotonic() + deadline_s
    while time.monotonic() < deadline:
        if predicate():
            return True
        time.sleep(0.1)
    return predicate()


def main():
    if len(sys.argv) != 2:
        print("usage: smoke.py <app bundle>", file=sys.stderr)
        return 2
    bundle = sys.argv[1]
    if not os.path.isdir(bundle):
        print(f"no app bundle at {bundle}; run `just app-test-build` first", file=sys.stderr)
        return 2

    shoot(bundle, run_checks)
    shoot_in_a_data_root(bundle)
    shoot(bundle, run_isolation_checks, isolated=False)

    if failures:
        print("VERDICT: FAIL", flush=True)
        return 1
    print("VERDICT: PASS", flush=True)
    return 0


def shoot_in_a_data_root(bundle):
    """The second shoot: everything under a `TUG_DATA_DIR` of its own."""
    if not os.access(TUGTOOL, os.X_OK):
        check("data-root-tugtool", False, f"no built tugtool at {TUGTOOL}")
        return
    scratch = tempfile.mkdtemp(prefix="tug-shoot-root-")
    try:
        data_root = os.path.join(scratch, "data")
        repo = os.path.join(scratch, "repo")
        os.makedirs(repo)
        if not cut_scratch_arc(repo, data_root):
            return
        project = os.path.realpath(repo)
        shoot(bundle, lambda door: run_data_root_checks(door, project), data_root=data_root)
    finally:
        shutil.rmtree(scratch, ignore_errors=True)


def cut_scratch_arc(repo, data_root):
    """Cut an arc in `repo` with the built `tugtool` under `data_root`, and
    record a start for it in that root's arc log, the way a shoot's setup
    writes a made-up history."""
    env = dict(os.environ, TUG_DATA_DIR=data_root)
    git = ["git", "-c", "user.name=shoot", "-c", "user.email=shoot@example.invalid"]
    for command in (git + ["init", "-q", "-b", "main"], git + ["commit", "-q", "--allow-empty", "-m", "init"]):
        subprocess.run(command, cwd=repo, check=True)
    created = subprocess.run(
        [TUGTOOL, "arc", "create", SCRATCH_ARC, "--description", "a shoot's arc", "--base", "main", "--json"],
        cwd=repo, env=env, capture_output=True, text=True,
    )
    check("data-root-arc-create", created.returncode == 0, created.stderr.strip() or created.stdout.strip())
    if created.returncode != 0:
        return False
    projects = os.path.join(data_root, "Tug", "projects")
    logs = [
        os.path.join(projects, entry, "arc-log.md")
        for entry in (os.listdir(projects) if os.path.isdir(projects) else [])
        if os.path.isfile(os.path.join(projects, entry, "arc-log.md"))
    ]
    check("data-root-arc-log", len(logs) == 1, f"arc logs under {projects}: {logs}")
    if len(logs) != 1:
        return False
    at = time.strftime("%Y-%m-%dT%H:%M:%S.000Z", time.gmtime())
    with open(logs[0], "a", encoding="utf-8") as log:
        log.write(f"{at}  {SCRATCH_ARC}  arc-start  {SCRATCH_ARC}\n")
    return True


def run_data_root_checks(door, project):
    hello = door.call("hello")
    check("data-root-hello", hello.get("protocol") == 1, f"protocol {hello.get('protocol')!r}")
    window = door.call("window.get")
    check("data-root-window-get", window["contentSize"]["width"] > 0, f"window {window!r}")
    # The app's own tugcast reads the project's arc log through the data root
    # it resolved. Under the user's root there is no log for this scratch
    # repository at all; under the shoot's it holds the arc `tugtool` cut.
    url = "/api/chart/arcs?project=" + project
    door.call(
        "tug.evalJS",
        script="(function () { window.__shootArcs = undefined;"
        f" fetch({json.dumps(url)}).then(function (r) {{ return r.json(); }})"
        " .then(function (j) { window.__shootArcs = JSON.stringify(j); },"
        " function (e) { window.__shootArcs = 'error: ' + e; }); return null; })()",
    )
    answer = door.call("tug.waitForCondition", script="window.__shootArcs", timeoutMs=10000)
    check("data-root-arc-visible", "1 started" in str(answer), f"the app's arcs chart answered {answer}")


def run_isolation_checks(door):
    expect_error(door, "isolation-hello", "IsolationError", "hello")
    expect_error(door, "isolation-holds-core-verbs", "IsolationError", "window.get")
    expect_error(door, "isolation-holds-tug-verbs", "IsolationError", "tug.evalJS", script="1 + 1")
    expect_error(door, "isolation-holds-quit", "IsolationError", "quit")


def shoot(bundle, checks, data_root=None, isolated=True):
    """One launch under the subject-door contract, `checks(door)` on its
    connection, then `quit` and the instance reclaimed. With `data_root`,
    the launch sets `TUG_DATA_DIR` to it and every ledger lives under it.
    With `isolated` false, the instance id is not a shoot's (its ledgers
    are still inside its own directory), nothing but `hello` is answered,
    and the app is ended by closing the socket."""
    token = str(uuid.uuid4())
    instance_id = f"apptest-shoot-{token}" if isolated else f"apptest-smoke-unisolated-{token}"
    tag = "data-root-" if data_root else ("unisolated-" if not isolated else "")
    root = os.path.join(data_root, "Tug") if data_root else os.path.expanduser("~/Library/Application Support/Tug")
    data_dir = os.path.join(root, "instances", instance_id)
    socket_path = os.path.join(tempfile.gettempdir(), f"tug-shoot-{token}.sock")
    log_path = os.path.join(tempfile.gettempdir(), f"tug-shoot-{token}.log")

    env = [
        ("TUGAPP_TEST_SOCKET", socket_path),
        ("TUG_INSTANCE_ID", instance_id),
        ("TUGAPP_NATIVE_EVENT_MODE", "pid"),
        ("TUGAPP_HARNESS_VISIBLE", "1"),
        ("TUGAPP_CLIP_MODE", "1"),
    ] + [(name, os.path.join(data_dir, file)) for name, file in LEDGERS]
    if data_root:
        env.append(("TUG_DATA_DIR", data_root))
    command = ["/usr/bin/open", "-n", "-g", "-W", "--stdout", log_path, "--stderr", log_path]
    for name, value in env:
        command += ["--env", f"{name}={value}"]
    command += [bundle, "--args", "-ApplePersistenceIgnoreState", "YES"]

    print(f"[smoke] launching {instance_id}" + (f" under {data_root}" if data_root else ""), flush=True)
    failed_before = len(failures)
    opener = subprocess.Popen(command)
    door = None
    quit_sent = False
    try:
        door = Door(connect(socket_path))
        checks(door)
        if isolated:
            try:
                check(tag + "quit-answers", door.call("quit") is None, "quit answered a value")
                quit_sent = True
            except (DoorError, ConnectionError) as error:
                check(tag + "quit-answers", False, str(error))
    except Exception as error:  # noqa: BLE001 — any escape is a failed shoot
        check(tag + "shoot", False, f"{type(error).__name__}: {error}")
    finally:
        if door is not None and not quit_sent and isolated:
            try:
                door.call("quit")
                quit_sent = True
            except Exception:  # noqa: BLE001
                pass
        if door is not None:
            door.close()
        exited = wait_until(lambda: opener.poll() is not None, 20)
        if not exited:
            stop_env = dict(os.environ, TUG_DATA_DIR=data_root) if data_root else None
            subprocess.run([TUGTOOL, "host", "instance", "stop", instance_id], check=False, env=stop_env)
            wait_until(lambda: opener.poll() is not None, 10)
        if quit_sent:
            check(tag + "app-exits", exited, "the app was still running 20 s after quit")
            check(
                tag + "data-dir-reclaimed",
                wait_until(lambda: not os.path.exists(data_dir), 5),
                f"{data_dir} still exists 5 s after the app exited",
            )
        if not isolated:
            check(tag + "app-exits-on-close", exited, "the app was still running 20 s after its socket closed")
            # Nothing reclaims an instance that was never told to quit; this
            # one is the smoke's own `apptest-` id, so the smoke removes it.
            shutil.rmtree(data_dir, ignore_errors=True)

    if len(failures) > failed_before:
        print(f"[smoke] app log: {log_path}", flush=True)


def run_checks(door):
    hello = door.call("hello")
    check("hello-protocol", hello.get("protocol") == 1, f"protocol {hello.get('protocol')!r}")
    check(
        "hello-bundle-id",
        hello.get("bundleId") == "dev.tugapp.app.apptest",
        f"bundleId {hello.get('bundleId')!r}",
    )
    capabilities = set(hello.get("capabilities") or [])
    check(
        "hello-capabilities",
        {"background", "clip"} <= capabilities,
        f"capabilities {sorted(capabilities)}",
    )
    verbs = hello.get("verbs") or []
    missing = [verb for verb in CORE_VERBS if verb not in verbs]
    check("hello-core-verbs", not missing, f"missing {missing}")
    missing = [verb for verb in TUG_VERBS if verb not in verbs]
    check("hello-tug-verbs", not missing, f"missing {missing}")

    granted = door.call("window.setContentSize", width=1280, height=800)
    print(f"[smoke] setContentSize granted {granted['width']:.0f}x{granted['height']:.0f}", flush=True)
    check(
        "window-set-content-size",
        (granted["width"], granted["height"]) == (1280, 800) or (granted["width"] <= 1280 and granted["height"] <= 800),
        f"granted {granted}",
    )

    window = door.call("window.get")
    content = window["contentRect"]
    frame = window["frame"]
    check(
        "window-get-content-size",
        window["contentSize"] == {"width": granted["width"], "height": granted["height"]},
        f"contentSize {window['contentSize']} after granting {granted}",
    )
    check("window-get-title-bar", content["y"] > 0, f"contentRect {content}")
    check(
        "window-get-frame-height",
        abs(frame["height"] - (content["y"] + content["height"])) < 0.5,
        f"frame {frame}, contentRect {content}",
    )
    check("window-get-scale", window["scale"] >= 1, f"scale {window['scale']}")
    check(
        "window-get-window-number",
        window["windowNumber"] in window["windowNumbers"],
        f"windowNumber {window['windowNumber']} not in {window['windowNumbers']}",
    )

    try:
        door.call("captureWindow")
        check("test-verb-refused", False, "captureWindow answered on a subject connection")
    except DoorError as error:
        check("test-verb-refused", error.name == "NotImplemented", str(error))

    # An id that is not an integer is refused under a null id.
    answer = door.send(json.dumps({"id": 1.5, "method": "window.get"}), "window.get")
    check(
        "id-not-an-integer",
        answer.get("id") is None and not answer.get("ok") and (answer.get("error") or {}).get("name") == "ProtocolError",
        f"answered {answer!r}",
    )

    check_locate_act_wait(door, content)
    check_tug_verbs(door)


def expect_error(door, name, expected, method, **fields):
    """Check that a call is refused with the named error."""
    try:
        value = door.call(method, **fields)
        check(name, False, f"answered {value!r}, wanted {expected}")
    except DoorError as error:
        check(name, error.name == expected, str(error))


def is_number(value):
    return isinstance(value, (int, float)) and not isinstance(value, bool)


def check_locate_act_wait(door, content):
    body = door.call("locate", anchor="css:body")
    check(
        "locate-body-is-content",
        all(abs(body[k] - content[k]) < 0.5 for k in ("x", "y", "width", "height")),
        f"locate css:body {body}, contentRect {content}",
    )
    expect_error(door, "locate-no-match", "AnchorError", "locate", anchor="css:#no-such")
    expect_error(door, "locate-no-body", "NoSuchBody", "locate", anchor="card:nope css:body")
    expect_error(door, "locate-malformed", "AnchorError", "locate", anchor="xpath:/a")

    for name, act in [
        ("act-key", {"kind": "key", "key": "Escape"}),
        ("act-click", {"kind": "click", "x": content["x"] + 20, "y": content["y"] + 20}),
    ]:
        answer = door.call("act", **act)
        check(
            name,
            is_number(answer.get("deliveredAt")) and is_number(answer.get("uptimeMs")),
            f"answered {answer!r}",
        )
    expect_error(door, "act-title-bar", "PointOutOfContentError", "act", kind="click", x=5, y=5)
    expect_error(door, "act-no-menu-item", "NoSuchMenuItem", "act", kind="menu", identifier="no-such-item")
    expect_error(door, "act-unknown-kind", "ProtocolError", "act", kind="swipe")

    settled = door.call("wait", condition="settled")
    check("wait-settled", settled == {"held": True}, f"answered {settled!r}")
    held = door.call("wait", condition="js:false", timeoutMs=200)
    check("wait-false-times-out", held == {"held": False}, f"answered {held!r}")
    held = door.call("wait", condition="js:window.__noSuchShootFlag", timeoutMs=200)
    check("wait-undefined-times-out", held == {"held": False}, f"answered {held!r}")
    expect_error(door, "wait-malformed", "ConditionError", "wait", condition="card:B")
    # A wait longer than the longest is held to it, never trapped; one that
    # is no wait at all is refused.
    held = door.call("wait", condition="js:true", timeoutMs=1e300)
    check("wait-huge-timeout-clamped", held == {"held": True}, f"answered {held!r}")
    expect_error(door, "wait-negative-timeout", "ProtocolError", "wait", condition="js:true", timeoutMs=-1)
    expect_error(door, "wait-boolean-timeout", "ProtocolError", "wait", condition="js:true", timeoutMs=True)


def answers_not_unbuilt(door, name, method, allowed=None, **fields):
    """Check that a verb is routed: it answers, or is refused by a name
    other than NotImplemented (and, when `allowed` is given, by that one)."""
    try:
        door.call(method, **fields)
        check(name, True)
    except DoorError as error:
        ok = error.name != "NotImplemented" and (allowed is None or error.name == allowed)
        check(name, ok, str(error))


def check_tug_verbs(door):
    check("tug-eval", door.call("tug.evalJS", script="1 + 1") == 2, "1 + 1 did not answer 2")
    check("tug-wait", door.call("tug.waitForCondition", script="true") is True, "true did not hold")
    zoom = door.call("tug.setPageZoom", zoom=1)
    check("tug-zoom", zoom == 1, f"zoom {zoom!r}")

    seeded = door.call("tug.seedDeck", theme="ironclad", deck=SHOOT_DECK)
    check("seed-deck-boot-theme", seeded == {"cards": 1, "theme": "ironclad"}, f"answered {seeded!r}")
    seeded = door.call("tug.seedDeck", theme="barque", deck=SHOOT_DECK)
    check("seed-deck-theme", seeded == {"cards": 1, "theme": "barque"}, f"answered {seeded!r}")
    card = door.call("tug.evalJS", script="window.tugdeck.diag.getDeckState().cards[0].id")
    check("seed-deck-card", card == "A", f"first card {card!r}")
    space_theme = door.call(
        "tug.evalJS",
        script="(function () { var s = window.tugdeck.diag.getSpaces();"
        " var a = s.spaces.find(function (x) { return x.id === s.activeSpaceId; });"
        " return a ? a.theme : null; })()",
    )
    check("seed-deck-space-theme", space_theme == "barque", f"active space theme {space_theme!r}")
    started = time.monotonic()
    seeded = door.call("tug.seedDeck", theme="barque", deck=SHOOT_DECK)
    check(
        "seed-deck-same-theme",
        seeded == {"cards": 1, "theme": "barque"} and time.monotonic() - started < 15,
        f"answered {seeded!r}",
    )

    value = door.call("tug.seedDeckState", state=SHOOT_DECK)
    check("tug-seed-deck-state", value is None, f"answered {value!r}")
    value = door.call("tug.dispatchControlAction", action="set-theme", payload={"theme": "ironclad"})
    check("tug-dispatch-control-action", value is None, f"answered {value!r}")

    answers_not_unbuilt(
        door, "tug-spawn-session-new", "tug.spawnSessionNew",
        card="no-such-card", tugSessionId="shoot-smoke-session", projectDir="/tmp",
    )
    answers_not_unbuilt(
        door, "tug-ingest-session-metadata", "tug.ingestSessionMetadata", card="no-such-card", payload={},
    )
    answers_not_unbuilt(
        door, "tug-drive-session", "tug.driveSession",
        card="no-such-card", actions=[{"op": "transportClose"}], timeoutMs=1000,
    )
    answers_not_unbuilt(
        door, "tug-seed-session-state", "tug.seedSessionState",
        card="no-such-card", sessionId="shoot-smoke-session", fields={},
    )
    answers_not_unbuilt(door, "tug-seed-ledger", "tug.seedLedger", allowed="SeedLedgerError", spec={})


if __name__ == "__main__":
    sys.exit(main())
