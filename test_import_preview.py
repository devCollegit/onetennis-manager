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


class ImportPreviewTest(unittest.TestCase):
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

    def test_admin_read_only_fixture_counts_statuses_and_issue_codes(self):
        self.start()
        original = self.db.read_bytes()
        owner = self.login("admin")
        path = "/api/import-preview"
        status, report, _ = self.call(path, cookie=owner)
        self.assertEqual(200, status)
        self.assertEqual({"summary", "rows"}, set(report))
        self.assertEqual({"valid": 2, "duplicate": 3, "invalid": 2}, report["summary"])
        rows = report["rows"]
        self.assertEqual(list(range(2, 9)), [row["line"] for row in rows])
        self.assertTrue(all(set(row) == {"line", "id", "name", "status", "issues"} for row in rows))
        self.assertEqual([
            ("valid", []), ("valid", []), ("duplicate", ["existing_id"]),
            ("duplicate", ["duplicate_id"]), ("duplicate", ["duplicate_id"]),
            ("invalid", ["required", "weekly", "minutes", "start_date", "remaining", "paid"]),
            ("invalid", ["member_id", "coach"]),
        ], [(row["status"], row["issues"]) for row in rows])
        self.assertEqual(["csv-repeat", "csv-repeat"], [row["id"] for row in rows if "duplicate_id" in row["issues"]])
        self.assertEqual(report, self.call(path, cookie=owner)[1])
        self.assertEqual(404, self.call(path, {}, owner)[0])
        self.assertEqual(original, self.db.read_bytes())

    def test_read_requires_staff_admin(self):
        self.start()
        self.assertEqual(401, self.call("/api/import-preview")[0])
        self.assertEqual(403, self.call("/api/import-preview", cookie=self.login("coach-a"))[0])

    def test_flag_off_disables_endpoint(self):
        self.start(enabled=False)
        self.assertEqual(404, self.call("/api/import-preview?role=admin")[0])
        self.assertEqual(404, self.call("/api/import-preview?role=admin", {})[0])


if __name__ == "__main__":
    unittest.main()
