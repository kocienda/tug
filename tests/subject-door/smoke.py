#!/usr/bin/env python3
"""Drive Tug's subject door end to end from a client that is not the harness.

Launches the app-test bundle exactly as the subject door's launch contract
states, speaks the subject protocol (one JSON object a line over the unix
socket the launch names), and checks each verb's answer. Standard library
only: the point is that a filming client needs nothing of Tug's.

    smoke.py <path to the app-test .app bundle>

Prints one line per check, `ok <name>` or `fail <name>: <why>`, and ends
`VERDICT: PASS` or `VERDICT: FAIL`. Exits 0 only on a pass.
"""

import json
import os
import socket
import subprocess
import sys
import tempfile
import time
import uuid

LEDGERS = [
    ("TUG_CHANGES_DB", "changes.db"),
    ("TUG_PROMPT_HISTORY_DB", "prompt_history.db"),
    ("TUG_SESSIONS_DB", "sessions.db"),
    ("TUG_SESSION_INDEX_DB", "session_index.db"),
    ("TUG_SEMANTIC_DB", "semantic.db"),
    ("TUG_REPORT_GAPS_DB", "report_gaps.db"),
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
        self.sock.sendall((json.dumps(request) + "\n").encode("utf-8"))
        line = self.reader.readline()
        if not line:
            raise ConnectionError(f"the app closed the socket during {method}")
        answer = json.loads(line)
        if answer.get("id") != self.next_id:
            raise ConnectionError(f"{method}: answer id {answer.get('id')} for request {self.next_id}")
        if not answer.get("ok"):
            raise DoorError(answer.get("error"))
        return answer.get("value")

    def close(self):
        try:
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

    shoot = str(uuid.uuid4())
    instance_id = f"apptest-shoot-{shoot}"
    data_dir = os.path.expanduser(f"~/Library/Application Support/Tug/instances/{instance_id}")
    socket_path = os.path.join(tempfile.gettempdir(), f"tug-shoot-{shoot}.sock")
    log_path = os.path.join(tempfile.gettempdir(), f"tug-shoot-{shoot}.log")

    env = [
        ("TUGAPP_TEST_SOCKET", socket_path),
        ("TUG_INSTANCE_ID", instance_id),
        ("TUGAPP_NATIVE_EVENT_MODE", "pid"),
        ("TUGAPP_HARNESS_VISIBLE", "1"),
        ("TUGAPP_CLIP_MODE", "1"),
    ] + [(name, os.path.join(data_dir, file)) for name, file in LEDGERS]
    command = ["/usr/bin/open", "-n", "-g", "-W", "--stdout", log_path, "--stderr", log_path]
    for name, value in env:
        command += ["--env", f"{name}={value}"]
    command += [bundle, "--args", "-ApplePersistenceIgnoreState", "YES"]

    print(f"[smoke] launching {instance_id}", flush=True)
    opener = subprocess.Popen(command)
    door = None
    quit_sent = False
    try:
        door = Door(connect(socket_path))
        run_checks(door)
        try:
            check("quit-answers", door.call("quit") is None, "quit answered a value")
            quit_sent = True
        except (DoorError, ConnectionError) as error:
            check("quit-answers", False, str(error))
    except Exception as error:  # noqa: BLE001 — any escape is a failed shoot
        check("shoot", False, f"{type(error).__name__}: {error}")
    finally:
        if door is not None and not quit_sent:
            try:
                door.call("quit")
                quit_sent = True
            except Exception:  # noqa: BLE001
                pass
        if door is not None:
            door.close()
        exited = wait_until(lambda: opener.poll() is not None, 20)
        if not exited:
            subprocess.run(["tugtool", "host", "instance", "stop", instance_id], check=False)
            wait_until(lambda: opener.poll() is not None, 10)
        if quit_sent:
            check("app-exits", exited, "the app was still running 20 s after quit")
            check(
                "data-dir-reclaimed",
                wait_until(lambda: not os.path.exists(data_dir), 5),
                f"{data_dir} still exists 5 s after the app exited",
            )

    if failures:
        print(f"[smoke] app log: {log_path}", flush=True)
        print("VERDICT: FAIL", flush=True)
        return 1
    print("VERDICT: PASS", flush=True)
    return 0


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
