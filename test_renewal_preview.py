import json
import tempfile
import threading
import unittest
from contextlib import closing
from http.client import HTTPConnection
from http.cookies import SimpleCookie
from http.server import ThreadingHTTPServer
from pathlib import Path

from server import SESSION_COOKIE, StaffDemo, connect, initialize, make_handler


class RenewalPreviewTest(unittest.TestCase):
    def start(self, enabled=True):
        temp = tempfile.TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        self.db = Path(temp.name) / "demo.sqlite3"
        initialize(self.db)
        self.staff = StaffDemo()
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
        status, _, value = self.call("/api/login", {"role": role, "code": self.staff.codes[role]})
        self.assertEqual(200, status)
        return f"{SESSION_COOKIE}={SimpleCookie(value)[SESSION_COOKIE].value}"

    def test_read_only_renewal_preview_inclusive_and_deterministic(self):
        self.start()
        with closing(connect(self.db)) as db, db:
            db.executemany("INSERT INTO members (id,name,coach,remaining,next_renewal,paid) VALUES (?,?,?,?,?,?)", [
                ("qa-expired","가상 만료","coach-a",1,"2026-12-13",0),
                ("qa-today","가상 오늘","coach-a",1,"2026-12-14",1),
                ("qa-outside","가상 범위 밖","coach-b",1,"2026-12-29",0),
            ])
        snapshot = self.db.read_bytes()
        owner = self.login("admin")
        status, result, _ = self.call("/api/renewal-preview?days=14", cookie=owner)
        self.assertEqual(200, status)
        self.assertEqual({"referenceDate", "current", "proposed"}, set(result))
        self.assertEqual("2026-12-14", result["referenceDate"])
        for key, days, ids in (
            ("current", 7, ["qa-today", "m2", "m4", "m5"]),
            ("proposed", 14, ["qa-today", "m2", "m4", "m5", "m1"]),
        ):
            with self.subTest(key=key):
                window = result[key]
                self.assertEqual(days, window["days"])
                self.assertEqual(ids, [m["id"] for m in window["members"]])
                self.assertTrue(all(set(m) == {"id", "name", "renewalDate"} for m in window["members"]))
                self.assertEqual("2026-12-14", window["members"][0]["renewalDate"])
        self.assertEqual("2026-12-21", result["current"]["members"][-1]["renewalDate"])
        self.assertEqual("2026-12-28", result["proposed"]["members"][-1]["renewalDate"])
        seven = self.call("/api/renewal-preview?days=7", cookie=owner)[1]
        self.assertEqual(seven["current"], seven["proposed"])
        self.assertEqual(404, self.call("/api/renewal-preview?days=14", {"days": 14}, owner)[0])
        self.assertEqual(snapshot, self.db.read_bytes())

    def test_requires_staff_admin_and_exactly_one_supported_parameter(self):
        self.start()
        self.assertEqual(401, self.call("/api/renewal-preview?days=7")[0])
        coach = self.login("coach-b")
        self.assertEqual(403, self.call("/api/renewal-preview?days=7", cookie=coach)[0])
        owner = self.login("admin")
        for suffix in ("", "?days=0", "?days=07", "?days", "?days=7&days=7", "?days=14&role=admin", "?days=14&", "?days="):
            with self.subTest(suffix=suffix):
                self.assertEqual(400, self.call("/api/renewal-preview"+suffix, cookie=owner)[0])

    def test_not_available_in_default_demo(self):
        self.start(enabled=False)
        self.assertEqual(404, self.call("/api/renewal-preview?days=7&role=admin")[0])


if __name__ == "__main__":
    unittest.main()
