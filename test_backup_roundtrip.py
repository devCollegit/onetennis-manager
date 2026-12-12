"""Exercise the restored synthetic database through the real application API."""
import json
import tempfile
import threading
import unittest
from contextlib import closing, contextmanager
from http.client import HTTPConnection
from http.cookies import SimpleCookie
from http.server import ThreadingHTTPServer
from pathlib import Path

from rehearse_backup import backup_demo
from server import SESSION_COOKIE, StaffDemo, initialize, make_handler


@contextmanager
def local_demo(path):
    staff = StaffDemo()
    with ThreadingHTTPServer(("127.0.0.1", 0), make_handler(path, staff_demo=staff)) as httpd:
        worker = threading.Thread(target=httpd.serve_forever, daemon=True)
        worker.start()
        try:
            yield httpd.server_port, staff
        finally:
            httpd.shutdown()
            worker.join(timeout=3)


def call(port, path, cookie=None, body=None):
    headers = {"Content-Type": "application/json"}
    if cookie:
        headers["Cookie"] = cookie
    with closing(HTTPConnection("127.0.0.1", port, timeout=3)) as http:
        http.request("GET" if body is None else "POST", path,
                     None if body is None else json.dumps(body), headers)
        response = http.getresponse()
        return response.status, json.loads(response.read()), response.getheader("Set-Cookie")


class BackupRoundtripTest(unittest.TestCase):
    def login(self, port, staff, role):
        status, _, header = call(port, "/api/login", body={"role": role, "code": staff.codes[role]})
        self.assertEqual(status, 200)
        return SimpleCookie(header)[SESSION_COOKIE].OutputString()

    def test_restore_after_source_changes(self):
        with tempfile.TemporaryDirectory() as folder:
            source, snapshot, restored = (Path(folder) / f"{name}.sqlite3" for name in ("source", "snapshot", "restored"))
            initialize(source)
            with local_demo(source) as (port, staff):
                original_admin = self.login(port, staff, "admin")
                coach = self.login(port, staff, "coach-a")
                self.assertEqual(call(port, "/api/attendance", coach, {
                    "slotId":"s1", "memberId":"m1", "status":"present", "deducted":True
                })[0], 200)
                self.assertEqual(call(port, "/api/member-note", coach, {
                    "memberId":"m1", "lessonNote":"가상 복원 확인"
                })[0], 200)
                _, checkpoint, _ = call(port, "/api/state", original_admin)
                backup_demo(source, snapshot)
                self.assertEqual(call(port, "/api/attendance", coach, {
                    "slotId":"s1", "memberId":"m1", "status":"present", "deducted":False
                })[0], 200)
                self.assertNotEqual(call(port, "/api/state", original_admin)[1], checkpoint)
            backup_demo(snapshot, restored)
            with local_demo(restored) as (port, staff):
                self.assertEqual(call(port, "/api/session", original_admin)[0], 401)
                new_admin = self.login(port, staff, "admin")
                self.assertEqual(call(port, "/api/state", new_admin)[1], checkpoint)
                coach = self.login(port, staff, "coach-a")
                state = call(port, "/api/state", coach)[1]
                self.assertNotIn("history", state)
                self.assertTrue(all("paid" not in row for row in state["members"]))
                self.assertEqual({row["id"] for row in state["members"]}, {"m1","m2","m5"})
                m1 = next(row for row in state["members"] if row["id"] == "m1")
                self.assertEqual((m1["remaining"], m1["lessonNote"]), (3, "가상 복원 확인"))
                m2 = next(row for row in state["members"] if row["id"] == "m2")
                self.assertEqual(m2["remaining"], 2)


if __name__ == "__main__":
    unittest.main()
