import json
import os
import socket
import sqlite3
import subprocess
import sys
import tempfile
import time
import unittest
from contextlib import closing
from http.client import HTTPConnection
from http.cookies import SimpleCookie
from pathlib import Path

from rehearse_backup import backup_demo
from server import SESSION_COOKIE


BASE = Path(__file__).resolve().parent


def available_port():
    with closing(socket.socket()) as sock:
        sock.bind(("127.0.0.1", 0))
        return sock.getsockname()[1]


def wait_for_server(process, port):
    deadline = time.monotonic() + 5
    while time.monotonic() < deadline:
        if process.poll() is not None:
            raise AssertionError(f"server exited during startup with status {process.returncode}")
        try:
            with closing(socket.create_connection(("127.0.0.1", port), timeout=0.1)):
                return
        except OSError:
            time.sleep(0.05)
    raise AssertionError("server did not start")


def start_server(db_path, roster_path):
    port = available_port()
    env = {**os.environ, "ONETENNIS_BIND": "127.0.0.1",
           "ONETENNIS_IMPORT_FILE": str(roster_path), "PYTHONUNBUFFERED": "1"}
    process = subprocess.Popen(
        [sys.executable, str(BASE / "server.py"), "--port", str(port),
         "--persistent-db", str(db_path), "--staff-demo", "--quick-codes"],
        cwd=BASE, env=env, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL,
    )
    try:
        wait_for_server(process, port)
    except Exception:
        process.terminate()
        process.wait(timeout=5)
        raise
    return process, port


def stop_server(process):
    process.terminate()
    try:
        process.wait(timeout=5)
    except subprocess.TimeoutExpired:
        process.kill()
        process.wait(timeout=5)


def call(port, endpoint, body=None, cookie=None):
    headers = {"Content-Type": "application/json"}
    if cookie:
        headers["Cookie"] = cookie
    with closing(HTTPConnection("127.0.0.1", port, timeout=3)) as http:
        http.request("GET" if body is None else "POST", endpoint,
                     None if body is None else json.dumps(body), headers)
        response = http.getresponse()
        return response.status, json.loads(response.read()), response.getheader("Set-Cookie")


def login(port):
    status, _, header = call(port, "/api/login", {"role": "admin", "code": "admin-demo"})
    if status != 200:
        raise AssertionError("synthetic admin login failed")
    return SimpleCookie(header)[SESSION_COOKIE].OutputString()


def assert_persisted_state(test, state):
    member = next(row for row in state["members"] if row["id"] == "m1")
    slot = next(row for row in state["slots"] if row["id"] == "s1")
    entry = next(row for row in slot["members"] if row["id"] == "m1")
    test.assertEqual(3, member["remaining"])
    test.assertEqual(("present", True, 3), (entry["status"], entry["deducted"], entry["remaining"]))
    test.assertEqual(1, len(state["history"]))
    test.assertEqual(("s1", "m1", "present", -1),
                     tuple(state["history"][0][key] for key in ("slotId", "memberId", "afterStatus", "balanceDelta")))


class PersistentStorageTest(unittest.TestCase):
    def test_missing_storage_directory_fails_without_creating_database(self):
        with tempfile.TemporaryDirectory() as root:
            missing = Path(root) / "missing-volume" / "manager.sqlite3"
            env = {**os.environ, "ONETENNIS_IMPORT_FILE": str(Path(root) / "no-roster.csv")}
            result = subprocess.run(
                [sys.executable, str(BASE / "server.py"), "--persistent-db", str(missing),
                 "--staff-demo", "--quick-codes"],
                cwd=BASE, env=env, capture_output=True, text=True, timeout=10,
            )
            self.assertNotEqual(0, result.returncode)
            self.assertIn("--persistent-db storage directory is missing", result.stderr)
            self.assertFalse(missing.parent.exists())

            empty_volume = Path(root) / "empty-volume"
            empty_volume.mkdir()
            result = subprocess.run(
                [sys.executable, str(BASE / "server.py"), "--persistent-db",
                 str(empty_volume / "manager.sqlite3"), "--staff-demo", "--quick-codes"],
                cwd=BASE, env=env, capture_output=True, text=True, timeout=10,
            )
            self.assertNotEqual(0, result.returncode)
            self.assertIn("--persistent-db database file is missing", result.stderr)
            self.assertEqual([], list(empty_volume.iterdir()))

            empty_database = empty_volume / "manager.sqlite3"
            empty_database.touch()
            result = subprocess.run(
                [sys.executable, str(BASE / "server.py"), "--persistent-db", str(empty_database),
                 "--staff-demo", "--quick-codes"],
                cwd=BASE, env=env, capture_output=True, text=True, timeout=10,
            )
            self.assertNotEqual(0, result.returncode)
            self.assertIn("기존 영속 DB에 스키마가 없습니다", result.stderr)
            self.assertEqual(0, empty_database.stat().st_size)

    def test_restart_redeploy_and_restore_keep_synthetic_attendance_balance_and_history(self):
        with tempfile.TemporaryDirectory(prefix="onetennis-persistence-test-") as root:
            root = Path(root)
            source = root / "volume" / "manager.sqlite3"
            source.parent.mkdir()
            roster = root / "no-roster.csv"
            subprocess.run(
                [sys.executable, str(BASE / "server.py"), "--initialize-persistent-db", str(source)],
                cwd=BASE, check=True, capture_output=True, text=True, timeout=10,
            )
            process, port = start_server(source, roster)
            try:
                admin = login(port)
                status, _, _ = call(port, "/api/attendance", {
                    "slotId": "s1", "memberId": "m1", "status": "present", "deducted": True,
                }, admin)
                self.assertEqual(200, status)
                status, expected, _ = call(port, "/api/state", cookie=admin)
                self.assertEqual(200, status)
                assert_persisted_state(self, expected)
                self.assertEqual(200, call(port, "/api/import-preview", cookie=admin)[0])
                self.assertEqual(200, call(port, "/api/renewal-due", cookie=admin)[0])
            finally:
                stop_server(process)

            for deployment in ("restart", "redeploy"):
                process, port = start_server(source, roster)
                try:
                    status, actual, _ = call(port, "/api/state", cookie=login(port))
                    self.assertEqual(200, status, deployment)
                    self.assertEqual(expected, actual, deployment)
                    assert_persisted_state(self, actual)
                finally:
                    stop_server(process)

            snapshot = root / "backup.sqlite3"
            restored = root / "restore-test" / "manager.sqlite3"
            restored.parent.mkdir()
            backup_demo(source, snapshot)
            backup_demo(snapshot, restored)
            for database in (snapshot, restored):
                with closing(sqlite3.connect(database)) as conn:
                    self.assertEqual([("ok",)], list(conn.execute("PRAGMA integrity_check")))
                    self.assertEqual([], list(conn.execute("PRAGMA foreign_key_check")))
            process, port = start_server(restored, roster)
            try:
                status, actual, _ = call(port, "/api/state", cookie=login(port))
                self.assertEqual(200, status, "restored test database")
                self.assertEqual(expected, actual, "restored test database")
                assert_persisted_state(self, actual)
            finally:
                stop_server(process)


if __name__ == "__main__":
    unittest.main()
