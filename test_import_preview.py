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
    def start(self, enabled=True, import_file=None, public_host=None):
        temp = tempfile.TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        self.db = Path(temp.name) / "demo.sqlite3"
        initialize(self.db)
        self.staff = StaffDemo()
        server = ThreadingHTTPServer(("127.0.0.1", 0),
            make_handler(self.db, staff_demo=self.staff if enabled else None, import_file=import_file,
                         public_host=public_host))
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
        self.assertEqual({"source", "expectedFile", "summary", "rows"}, set(report))
        self.assertEqual("sample", report["source"])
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



    ROSTER = (
        "....,이름,시간,연락처,재등록일,결제방식,특이사항,,비고\n"
        "2025-07-29,가상회원 하나,월수-오후6:40,010-****-****,2026-11-04,계좌,,,\n"
        "2026-03-17,가상회원 둘,화목-오전10:20,,2026-11-20,카드,,,12/8~17일 휴가\n"
        "2024-04-16,가상회원 둘,화목-오후6:00,,2024-07-30,계좌,,,\n"
        "46085,가상회원 셋,금,,11/28(1/4),,,,\n"
        ",가상회원 넷,,,2026-11-01,계좌,,,\n"
        "2026-01-05,가상회원 다섯,쿠폰(8회),,2026-10-01,현금,,,\n"
        ",,,,,,,,\n"
    )

    def test_import_file_interprets_owner_sheet_notation(self):
        import tempfile as _tf
        with _tf.NamedTemporaryFile("w", suffix=".csv", encoding="utf-8-sig", delete=False) as fh:
            fh.write(self.ROSTER)
        self.addCleanup(Path(fh.name).unlink)
        self.start(import_file=fh.name)
        owner = self.login("admin")
        status, report, _ = self.call("/api/import-preview", cookie=owner)
        self.assertEqual(200, status)
        self.assertEqual("file", report["source"])
        self.assertEqual(Path(fh.name).name, report["fileName"])
        self.assertEqual({"name": "이름", "slot": "시간", "start": "....", "renewal": "재등록일", "payment": "결제방식"},
                         report["columns"])
        self.assertEqual({"valid": 3, "duplicate": 2, "invalid": 1}, report["summary"])
        self.assertEqual({"1": 1, "2": 3, "3": 0, "other": 1}, report["weekly"])
        rows = {row["line"]: row for row in report["rows"]}
        self.assertEqual([2, 3, 4, 5, 6, 7], sorted(rows))
        one = rows[2]
        self.assertEqual((["월", "수"], "18:40", 2, "2025-07-29", "2026-11-04", "Y", "valid", []),
                         (one["days"], one["time"], one["weekly"], one["start"], one["renewal"], one["paid"], one["status"], one["issues"]))
        self.assertEqual("10:20", rows[3]["time"])
        self.assertEqual(["duplicate_name"], rows[3]["issues"])
        self.assertEqual("duplicate", rows[4]["status"])
        self.assertEqual("12/8~17일 휴가", rows[3]["note"])
        three = rows[5]
        self.assertEqual("2026-03-04", three["start"])
        self.assertEqual(["time_missing", "renewal_no_year", "payment_missing"], three["issues"])
        self.assertEqual("valid", three["status"])
        self.assertEqual(("invalid", ["slot_missing"]), (rows[6]["status"], rows[6]["issues"]))
        five = rows[7]
        self.assertEqual((True, None, ["coupon"], "valid"), (five["coupon"], five["weekly"], five["issues"], five["status"]))
        self.assertNotIn("010", json.dumps(report, ensure_ascii=False).replace("010-****", ""))
        self.assertEqual(403, self.call("/api/import-preview", cookie=self.login("coach-a"))[0])

    def test_import_file_missing_reports_500_not_crash(self):
        self.start(import_file="/nonexistent/roster.csv")
        status, body, _ = self.call("/api/import-preview", cookie=self.login("admin"))
        self.assertEqual(500, status)
        self.assertIn("이관 파일", body["error"])

    def test_public_host_hides_notes_and_file_name(self):
        import tempfile as _tf
        with _tf.NamedTemporaryFile("w", suffix=".csv", encoding="utf-8-sig", delete=False) as fh:
            fh.write(self.ROSTER)
        self.addCleanup(Path(fh.name).unlink)
        self.start(import_file=fh.name, public_host="127.0.0.1")
        owner = self.login("admin")
        status, report, _ = self.call("/api/import-preview", cookie=owner)
        self.assertEqual(200, status)
        self.assertTrue(report["public"])
        self.assertNotIn(Path(fh.name).name, json.dumps(report))
        self.assertEqual("", report["rows"][1]["note"])
        self.assertNotIn("휴가", json.dumps(report, ensure_ascii=False))
        self.assertEqual({"valid": 3, "duplicate": 2, "invalid": 1}, report["summary"])

    def test_looks_identified_detects_phone_numbers(self):
        from server import looks_identified
        import tempfile as _tf
        for text, expect in ((self.ROSTER, False), (self.ROSTER.replace("010-****-****", "010-1234-5678"), True),
                             (self.ROSTER.replace("010-****-****", "1012345678"), True)):
            with _tf.NamedTemporaryFile("w", suffix=".csv", encoding="utf-8-sig", delete=False) as fh:
                fh.write(text)
            self.addCleanup(Path(fh.name).unlink)
            self.assertEqual(expect, looks_identified(fh.name), text[:60])


if __name__ == "__main__":
    unittest.main()
