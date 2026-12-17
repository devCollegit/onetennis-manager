import json
import tempfile
import threading
import unittest
from contextlib import closing
from http.client import HTTPConnection
from http.cookies import SimpleCookie
from http.server import ThreadingHTTPServer
from pathlib import Path

from server import SESSION_COOKIE, StaffDemo, initialize, make_handler


class AssignmentTest(unittest.TestCase):
    def setUp(self):
        temp = tempfile.TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        self.db = Path(temp.name) / "demo.sqlite3"
        initialize(self.db)
        self.staff = StaffDemo()

    def start(self, enabled=True):
        server = ThreadingHTTPServer(("127.0.0.1", 0),
                                     make_handler(self.db, staff_demo=self.staff if enabled else None))
        self.addCleanup(server.server_close)
        thread = threading.Thread(target=server.serve_forever, daemon=True)
        thread.start()
        self.addCleanup(thread.join, 2)
        self.addCleanup(server.shutdown)
        self.port = server.server_port

    def call(self, path, payload=None, cookie=None):
        headers = {"Content-Type": "application/json"}
        if cookie:
            headers["Cookie"] = cookie
        with closing(HTTPConnection("127.0.0.1", self.port, timeout=3)) as client:
            client.request("POST" if payload is not None else "GET", path,
                           json.dumps(payload) if payload is not None else None, headers)
            res = client.getresponse()
            return res.status, json.loads(res.read()), res.getheader("Set-Cookie")

    def login(self, role):
        status, state, value = self.call("/api/login", {"role": role, "code": self.staff.codes[role]})
        self.assertEqual(200, status)
        cookie = SimpleCookie(value)[SESSION_COOKIE]
        return state, f"{SESSION_COOKIE}={cookie.value}"

    @staticmethod
    def members(state):
        return {member["id"]: member for member in state["members"]}

    def test_admin_reassigns_unused_member_only_and_both_coach_sessions_reflect(self):
        self.start()
        _, admin = self.login("admin")
        before_a, coach_a = self.login("coach-a")
        before_b, coach_b = self.login("coach-b")
        self.assertIn("m5", self.members(before_a))
        self.assertNotIn("m5", self.members(before_b))
        for state in (before_a, before_b):
            self.assertTrue(all("assignmentEditable" not in m for m in state["members"]))
        status, before, _ = self.call("/api/member-note",
            {"memberId": "m5", "lessonNote": "가상 레슨 메모"}, admin)
        self.assertEqual(200, status)
        self.assertTrue(self.members(before)["m5"]["assignmentEditable"])
        self.assertFalse(self.members(before)["m1"]["assignmentEditable"])
        status, after, _ = self.call("/api/member-assignment", {"memberId": "m5", "coach": "coach-b"}, admin)
        self.assertEqual(200, status)
        self.assertNotEqual(self.members(before)["m5"]["scheduleRevision"],
                            self.members(after)["m5"]["scheduleRevision"])
        self.members(before)["m5"]["coach"] = "coach-b"
        self.members(before)["m5"]["scheduleRevision"] = self.members(after)["m5"]["scheduleRevision"]
        self.assertEqual(before, after)
        self.assertEqual(after, self.call("/api/session", cookie=admin)[1])
        self.assertNotIn("m5", self.members(self.call("/api/session", cookie=coach_a)[1]))
        moved = self.members(self.call("/api/session", cookie=coach_b)[1])["m5"]
        self.assertEqual((1, "가상 레슨 메모"), (moved["remaining"], moved["lessonNote"]))
        self.assertNotIn("paid", moved)
        self.assertNotIn("assignmentEditable", moved)
        initialize(self.db)
        self.assertEqual(after, self.call("/api/session", cookie=admin)[1])

    def test_blocked_changes_and_noop_preserve_state(self):
        self.start()
        initial, admin = self.login("admin")
        _, coach = self.login("coach-a")
        path = "/api/member-assignment"
        self.assertEqual(401, self.call(path, {"memberId": "m5", "coach": "coach-b"})[0])
        self.assertEqual(403, self.call(path, {"memberId": "m5", "coach": "coach-b"}, coach)[0])
        self.assertEqual(409, self.call(path, {"memberId": "m1", "coach": "coach-b"}, admin)[0])
        self.assertEqual(400, self.call(path, {"memberId": "m5", "coach": "admin"}, admin)[0])
        status, unchanged, _ = self.call(path, {"memberId": "m1", "coach": "coach-a"}, admin)
        self.assertEqual((200, initial), (status, unchanged))
        self.assertEqual(initial, self.call("/api/session", cookie=admin)[1])

    def test_not_available_on_default_demo(self):
        self.start(enabled=False)
        self.assertEqual(404, self.call("/api/member-assignment?role=admin",
                                      {"memberId": "m5", "coach": "coach-b"})[0])
        state = self.call("/api/state?role=admin")[1]
        self.assertTrue(all("assignmentEditable" not in m for m in state["members"]))


if __name__ == "__main__":
    unittest.main()
