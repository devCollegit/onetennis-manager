"""Integration regression tests for the owner-only export preview."""
import threading
import unittest
from tempfile import TemporaryDirectory
from pathlib import Path
from http.server import ThreadingHTTPServer
from http.client import HTTPConnection
import json

from server import StaffDemo, initialize, make_handler


PATH = "/api/attendance-export-preview"
DATES = "?start=2026-12-14&end=2026-12-16"


class AttendanceExportTest(unittest.TestCase):
    def setUp(self):
        self.temp = TemporaryDirectory()
        self.addCleanup(self.temp.cleanup)
        self.db = Path(self.temp.name) / "demo.sqlite3"
        initialize(self.db)

    def start(self, enabled=True):
        self.staff = StaffDemo() if enabled else None
        self.server = ThreadingHTTPServer(("127.0.0.1", 0), make_handler(self.db, staff_demo=self.staff))
        worker = threading.Thread(target=self.server.serve_forever, daemon=True)
        worker.start()
        self.addCleanup(self.server.server_close)
        self.addCleanup(worker.join, 2)
        self.addCleanup(self.server.shutdown)

    def call(self, path, body=None, cookie=None):
        client = HTTPConnection("127.0.0.1", self.server.server_port, timeout=3)
        headers = {"Content-Type": "application/json"}
        if cookie:
            headers["Cookie"] = cookie
        try:
            client.request("GET" if body is None else "POST", path,
                           None if body is None else json.dumps(body), headers)
            response = client.getresponse()
            return response.status, json.loads(response.read()), response.getheader("Set-Cookie")
        finally:
            client.close()

    def login(self, role):
        status, _, cookie = self.call("/api/login", {"role": role, "code": self.staff.codes[role]})
        self.assertEqual(status, 200)
        return cookie.split(";", 1)[0]

    def test_default_demo_never_exposes_preview(self):
        self.start(enabled=False)
        self.assertEqual(self.call(PATH + DATES)[0], 404)

    def test_owner_only_and_no_write_route(self):
        self.start()
        self.assertEqual(self.call(PATH + DATES)[0], 401)
        for role in ("coach-a", "coach-b"):
            coach = self.login(role)
            self.assertEqual(self.call(PATH + DATES, cookie=coach)[0], 403)
        owner = self.login("admin")
        self.assertEqual(self.call(PATH + DATES, cookie=owner, body={})[0], 404)
        self.assertEqual(self.call(PATH + DATES, cookie=owner)[0], 200)

    def test_inclusive_minimal_snapshot_and_group_deduction(self):
        self.start()
        owner = self.login("admin")
        payload = {"slotId": "s1", "memberId": "m1", "status": "present", "deducted": True}
        self.assertEqual(self.call("/api/attendance", body=payload, cookie=owner)[0], 200)
        before = self.db.read_bytes()
        status, report, _ = self.call(PATH + DATES, cookie=owner)
        self.assertEqual(status, 200)
        self.assertEqual(set(report), {"start", "end", "rowCount", "rows"})
        self.assertEqual(report["rowCount"], 7)
        self.assertEqual(set(report["rows"][0]), {"date", "time", "court", "coach", "memberName", "status", "deducted"})
        self.assertEqual(report["rows"][0]["date"], "2026-12-14")
        self.assertEqual(report["rows"][-1]["date"], "2026-12-16")
        self.assertEqual([(r["status"], r["deducted"]) for r in report["rows"][:2]],
                         [("present", True), ("pending", False)])
        self.assertEqual(self.db.read_bytes(), before)

    def test_bad_dates_maximum_and_empty_range(self):
        self.start()
        owner = self.login("admin")
        for query in ["", "?start=2026-02-30&end=2026-03-02",
                      "?start=2026-12-16&end=2026-12-14",
                      "?start=2026-12-01&end=2027-01-01",
                      "?start=2026-12-14&start=2026-12-15"]:
            self.assertEqual(self.call(PATH + query, cookie=owner)[0], 400, query)
        status, report, _ = self.call(PATH + "?start=2027-01-01&end=2027-01-31", cookie=owner)
        self.assertEqual((status, report["rows"], report["rowCount"]), (200, [], 0))
