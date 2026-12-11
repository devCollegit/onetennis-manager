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


class StaffDemoTest(unittest.TestCase):
    def setUp(self):
        temp = tempfile.TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        self.db = Path(temp.name) / "staff.db"
        initialize(self.db)
        self.now = 0
        self.staff = StaffDemo(lifetime=30, clock=lambda: self.now)

    def start(self, enabled=True):
        server = ThreadingHTTPServer(("127.0.0.1", 0),
                                     make_handler(self.db, staff_demo=self.staff if enabled else None))
        self.addCleanup(server.server_close)
        thread = threading.Thread(target=server.serve_forever, daemon=True)
        thread.start()
        self.addCleanup(thread.join, 2)
        self.addCleanup(server.shutdown)
        self.port = server.server_port

    def call(self, method, path, payload=None, cookie=None):
        headers = {"Content-Type": "application/json"}
        if cookie:
            headers["Cookie"] = cookie
        with closing(HTTPConnection("127.0.0.1", self.port, timeout=3)) as client:
            client.request(method, path, json.dumps(payload) if payload is not None else None, headers)
            response = client.getresponse()
            return response.status, json.loads(response.read()), response.getheader("Set-Cookie")

    def login(self, role):
        code = self.staff.codes[role]
        status, state, value = self.call("POST", "/api/login", {"role": role, "code": code})
        self.assertEqual(200, status)
        self.assertEqual(role, state["role"])
        jar = SimpleCookie(value)
        cookie = jar[SESSION_COOKIE]
        self.assertTrue(cookie["httponly"])
        self.assertEqual("Strict", cookie["samesite"])
        self.assertEqual("/", cookie["path"])
        self.assertEqual("30", cookie["max-age"])
        self.assertEqual("", cookie["domain"])
        return state, f"{SESSION_COOKIE}={cookie.value}"

    def test_positive_coach_session_saved_note_and_logout(self):
        self.start()
        self.assertEqual(401, self.call("GET", "/api/session")[0])
        self.assertEqual(401, self.call("GET", "/api/state")[0])
        state, cookie = self.login("coach-a")
        self.assertEqual({"coach-a"}, {m["coach"] for m in state["members"]})
        self.assertTrue(all("paid" not in m for m in state["members"]))
        status, reloaded, _ = self.call("GET", "/api/session", cookie=cookie)
        self.assertEqual((200, state), (status, reloaded))
        status, note, _ = self.call("POST", "/api/member-note",
                                    {"memberId": "m1", "lessonNote": "가상 발리 연습"}, cookie)
        self.assertEqual(200, status)
        self.assertEqual("가상 발리 연습", note["members"][0]["lessonNote"])
        status, attendance, _ = self.call("POST", "/api/attendance",
              {"slotId": "s1", "memberId": "m1", "status": "present", "deducted": True}, cookie)
        self.assertEqual(200, status)
        self.assertEqual(3, attendance["members"][0]["remaining"])
        status, result, value = self.call("POST", "/api/logout", {}, cookie)
        self.assertEqual((200, {"ok": True}), (status, result))
        self.assertEqual("0", SimpleCookie(value)[SESSION_COOKIE]["max-age"])
        self.assertEqual(401, self.call("GET", "/api/session", cookie=cookie)[0])

    def test_one_time_code_and_expired_session(self):
        self.start()
        consumed = self.staff.codes["admin"]
        state, cookie = self.login("admin")
        self.assertTrue(all("paid" in m for m in state["members"]))
        self.assertEqual(401, self.call("POST", "/api/login", {"role": "admin", "code": consumed})[0])
        self.now = 30
        self.assertEqual(401, self.call("GET", "/api/session", cookie=cookie)[0])
        self.assertEqual(413, self.call("POST", "/api/login", {"role": "coach-b", "code": "x" * 1024})[0])

    def test_optional_flag_leaves_existing_demo_available(self):
        self.start(enabled=False)
        self.assertEqual(404, self.call("GET", "/api/session")[0])
        self.assertEqual(404, self.call("POST", "/api/login", {})[0])
        self.assertEqual(404, self.call("POST", "/api/logout", {})[0])
        self.assertEqual(200, self.call("GET", "/api/state?role=coach-a")[0])


if __name__ == "__main__":
    unittest.main()
