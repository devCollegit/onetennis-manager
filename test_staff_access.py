import json
import tempfile
import threading
import unittest
from contextlib import closing
from http.client import HTTPConnection
from http.cookies import SimpleCookie
from http.server import ThreadingHTTPServer
from pathlib import Path

from server import INVITE_SECONDS, SESSION_COOKIE, StaffDemo, initialize, make_handler


class StaffAccessTest(unittest.TestCase):
    def start(self, enabled=True):
        temp = tempfile.TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        db = Path(temp.name) / "demo.sqlite3"
        initialize(db)
        self.now = 0
        self.staff = StaffDemo(clock=lambda: self.now)
        server = ThreadingHTTPServer(("127.0.0.1", 0),
            make_handler(db, staff_demo=self.staff if enabled else None))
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

    def login(self, role, code=None):
        status, _, cookie = self.call("/api/login", {"role": role, "code": code or self.staff.codes[role]})
        self.assertEqual(200, status)
        return f"{SESSION_COOKIE}={SimpleCookie(cookie)[SESSION_COOKIE].value}"

    def invite(self, admin, role="coach-a"):
        status, body, _ = self.call("/api/staff-invite", {"role": role}, admin)
        self.assertEqual(200, status)
        return body["invitation"]

    def test_lifecycle_audit_and_revoke_invalidates_cookie(self):
        self.start()
        admin = self.login("admin")
        invite = self.invite(admin)
        self.assertEqual("coach-a", invite["role"])
        self.assertTrue(invite["expiresAt"].endswith("+00:00"))
        coach = self.login("coach-a", invite["code"])
        self.assertEqual(401, self.call("/api/login", {"role": "coach-a", "code": invite["code"]})[0])
        status, body, _ = self.call("/api/staff-access", cookie=admin)
        self.assertEqual(200, status)
        self.assertEqual("active", body["coaches"][0]["status"])
        self.assertEqual(200, self.call("/api/member-assignment", {"memberId": "m5", "coach": "coach-b"}, admin)[0])
        status, body, _ = self.call("/api/staff-revoke", {"role": "coach-a"}, admin)
        self.assertEqual(200, status)
        self.assertEqual("inactive", body["coaches"][0]["status"])
        self.assertEqual(401, self.call("/api/session", cookie=coach)[0])
        self.assertEqual(200, self.call("/api/session", cookie=admin)[0])
        self.assertEqual(["revoke", "reassignment", "invite"], [e["action"] for e in body["audit"]])
        self.assertEqual({"memberId": "m5", "fromCoach": "coach-a", "toCoach": "coach-b"},
                         {k:v for k,v in body["audit"][1].items() if k not in ("at", "action", "actorRole")})
        self.assertTrue(all(e["actorRole"] == "admin" for e in body["audit"]))
        self.assertEqual(("active", "inactive"),
                         (body["audit"][0]["beforeStatus"], body["audit"][0]["afterStatus"]))
        self.assertEqual("invited", body["audit"][2]["afterStatus"])
        self.assertNotIn("invitation", body)
        self.assertIsNone(next((v for event in body["audit"] for k,v in event.items() if k == "code"), None))

    def test_replacement_expiry_and_pending_revocation(self):
        self.start()
        admin = self.login("admin")
        first = self.invite(admin)["code"]
        second = self.invite(admin)["code"]
        self.assertEqual(401, self.call("/api/login", {"role": "coach-a", "code": first})[0])
        self.now = INVITE_SECONDS
        self.assertEqual(401, self.call("/api/login", {"role": "coach-a", "code": second})[0])
        pending = self.invite(admin)["code"]
        self.assertEqual(200, self.call("/api/staff-revoke", {"role": "coach-a"}, admin)[0])
        self.assertEqual(401, self.call("/api/login", {"role": "coach-a", "code": pending})[0])
        self.login("coach-a", self.invite(admin)["code"])

    def test_owner_only_and_default_disabled(self):
        self.start()
        staff = self.login("coach-b")
        admin = self.login("admin")
        for path, body in (("/api/staff-access", None), ("/api/staff-invite", {"role": "coach-a"}),
                           ("/api/staff-revoke", {"role": "coach-a"})):
            self.assertEqual(401, self.call(path, body)[0])
            self.assertEqual(403, self.call(path, body, staff)[0])
        self.assertEqual(400, self.call("/api/staff-invite", {"role": "admin"}, admin)[0])
        self.assertEqual([], self.call("/api/staff-access", cookie=admin)[1]["audit"])

    def test_default_disabled(self):
        self.start(enabled=False)
        self.assertEqual(404, self.call("/api/staff-access")[0])
        self.assertEqual(404, self.call("/api/staff-invite", {"role": "coach-a"})[0])
        self.assertEqual(404, self.call("/api/staff-revoke", {"role": "coach-a"})[0])


if __name__ == "__main__":
    unittest.main()
