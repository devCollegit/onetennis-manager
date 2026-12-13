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


class WeekPreviewTest(unittest.TestCase):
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

    def test_admin_preview_matches_patterns_and_saved_overlaps_without_writes(self):
        self.start()
        with closing(connect(self.db)) as db, db:
            db.executemany("INSERT INTO slots VALUES (?,?,?,?,?,?,?)", [
                ("concrete-court", "2026-12-21", "18:39", 20, "1코트", "coach-b", "가상"),
                ("concrete-coach", "2026-12-21", "17:59", 2, "2코트", "coach-a", "가상"),
                ("concrete-touch", "2026-12-21", "18:40", 20, "1코트", "coach-a", "가상"),
                ("outside", "2026-12-28", "18:05", 20, "1코트", "coach-a", "가상"),
            ])
        snapshot = self.db.read_bytes()
        owner = self.login("admin")
        status, result, _ = self.call("/api/week-preview", cookie=owner)
        self.assertEqual(200, status)
        self.assertEqual({"weekStart", "weekEnd", "entries"}, set(result))
        self.assertEqual(("2026-12-21", "2026-12-25"), (result["weekStart"], result["weekEnd"]))
        self.assertEqual(["2026-12-21", "2026-12-21", "2026-12-22", "2026-12-23",
                          "2026-12-24", "2026-12-25"], [r["date"] for r in result["entries"]])
        for row in result["entries"]:
            self.assertEqual({"id", "date", "time", "duration", "court", "coach", "title", "conflicts"}, set(row))
        intro, example = result["entries"][:2]
        self.assertEqual({("court", example["id"]), ("coach", example["id"]),
                          ("court", "concrete-court"), ("coach", "concrete-coach")},
                         {(c["resource"], c["otherId"]) for c in intro["conflicts"]})
        self.assertEqual({("court", intro["id"]), ("coach", intro["id"]), ("court", "concrete-court")},
                         {(c["resource"], c["otherId"]) for c in example["conflicts"]})
        by_source = {(c["otherSource"], c["otherId"], c["resource"]): c for c in intro["conflicts"]}
        self.assertEqual(by_source["saved", "concrete-court", "court"], {
            "resource": "court", "otherId": "concrete-court", "otherSource": "saved",
            "otherTime": "18:39", "otherDuration": 20, "otherCourt": "1코트", "otherCoach": "coach-b",
        })
        self.assertEqual(by_source["projection", example["id"], "coach"]["otherDuration"], 20)
        self.assertTrue(all(not row["conflicts"] for row in result["entries"][2:]))
        self.assertEqual(result, self.call("/api/week-preview", cookie=owner)[1])
        self.assertEqual(snapshot, self.db.read_bytes())

    def test_coach_session_cannot_view(self):
        self.start()
        self.assertEqual(401, self.call("/api/week-preview")[0])
        self.assertEqual(403, self.call("/api/week-preview", cookie=self.login("coach-a"))[0])

    def test_default_demo_cannot_view(self):
        self.start(enabled=False)
        self.assertEqual(404, self.call("/api/week-preview?role=admin")[0])


if __name__ == "__main__":
    unittest.main()
