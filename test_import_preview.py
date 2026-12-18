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

    def test_seed_roster_puts_pseudonymous_members_into_demo_db(self):
        import sqlite3
        from datetime import date
        from sheet_import import roster_members, seed_roster
        members = roster_members(self.ROSTER)
        self.assertEqual(["가상회원 하나", "가상회원 둘", "가상회원 셋", "가상회원 넷", "가상회원 다섯"],
                         [m["name"] for m in members])
        dul = next(m for m in members if m["name"] == "가상회원 둘")
        self.assertEqual("2026-11-20", dul["renewal"], "같은 이름은 최근 재등록일 행만 남긴다")
        self.assertEqual(1, dul["history"])

        temp = tempfile.TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        db = Path(temp.name) / "seed.sqlite3"
        initialize(db)
        result = seed_roster(db, self.ROSTER, today=date(2026, 12, 16))
        self.assertFalse(result["skipped"])
        self.assertEqual("2026-12-14", result["weekStart"])
        self.assertEqual("2026-10-05", result["activeSince"])
        self.assertEqual(5, result["members"])
        # 하나(월수 18:40, 11-04), 둘(화목 10:20, 11-20)만 최근 재등록 + 시간 있음 → 4개 수업
        self.assertEqual(4, result["slots"])
        self.assertEqual(4, result["enrollments"])
        with closing(sqlite3.connect(db)) as conn:
            conn.row_factory = sqlite3.Row
            names = {r["name"] for r in conn.execute("SELECT name FROM members")}
            self.assertNotIn("가상 회원 1", names, "내장 가상 회원은 치운다")
            self.assertEqual(0, conn.execute("SELECT COUNT(*) FROM slots WHERE id LIKE 's%'").fetchone()[0])
            rows = {r["name"]: r for r in conn.execute("SELECT * FROM members")}
            self.assertEqual("2026-12-09", rows["가상회원 하나"]["next_renewal"])  # 11-04 + 35일
            self.assertEqual(8, rows["가상회원 둘"]["remaining"])  # 주2회 × 4
            self.assertEqual("", rows["가상회원 셋"]["next_renewal"], "옛 기록·연도 없는 재등록은 미정")
            self.assertIn("현재 수강 여부 확인", rows["가상회원 셋"]["lesson_note"])
            self.assertIn("이전 등록 1회", rows["가상회원 둘"]["lesson_note"])
            self.assertEqual(0, rows["가상회원 셋"]["paid"])
            titles = sorted(r["title"] for r in conn.execute("SELECT title FROM slots"))
            self.assertEqual(["목 10:20 레슨", "수 18:40 레슨", "월 18:40 레슨", "화 10:20 레슨"], titles)
            for r in rows.values():
                self.assertNotRegex(r["lesson_note"] or "", r"01[016-9]|\d{3,4}-\d{4}")
        from server import coach_labels, get_state
        self.assertEqual({"coach-a": "이승헌 프로"}, coach_labels(db))
        self.assertEqual("이승헌 프로", get_state(db, "coach-a")["coachLabels"]["coach-a"])
        again = seed_roster(db, self.ROSTER)
        self.assertTrue(again["skipped"])
        self.assertTrue(again["same"])

    def test_seed_week_follows_today_and_state_exposes_days(self):
        import sqlite3
        from datetime import date
        from server import get_state, get_week_preview
        from sheet_import import seed_roster, week_dates
        self.assertEqual("2026-12-21", week_dates(date(2026, 12, 19))["월"], "주말이면 다음 주로")
        self.assertEqual("2026-12-14", week_dates(date(2026, 12, 18))["월"])
        temp = tempfile.TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        db = Path(temp.name) / "week.sqlite3"
        initialize(db)
        demo = get_state(db, "admin")
        self.assertEqual(["2026-12-14", "2026-12-15", "2026-12-16", "2026-12-17", "2026-12-18"], demo["days"],
                         "내장 가상 샘플은 고정 주간을 유지한다")
        self.assertEqual("2026-12-21", get_week_preview(db)["weekStart"])
        result = seed_roster(db, self.ROSTER, today=date(2027, 1, 6))
        self.assertEqual("2027-01-04", result["weekStart"])
        self.assertEqual("2026-10-26", result["activeSince"])
        state = get_state(db, "admin")
        self.assertEqual(["2027-01-04", "2027-01-05", "2027-01-06", "2027-01-07", "2027-01-08"], state["days"])
        self.assertTrue(state["slots"], "70일 안 재등록 회원이 그 주 수업에 들어간다")
        self.assertTrue(all(s["date"] in state["days"] for s in state["slots"]))
        self.assertEqual("2027-01-11", get_week_preview(db)["weekStart"], "다음 주 미리보기도 따라간다")
        with closing(sqlite3.connect(db)) as conn:
            self.assertEqual("2027-01-04", conn.execute("SELECT value FROM metadata WHERE key='week_start'").fetchone()[0])

    def test_seed_refuses_db_with_recurring_schedules_and_keeps_integrity(self):
        import sqlite3
        from datetime import datetime, timedelta
        from server import KST, member_schedule_preview, save_member_schedule
        from sheet_import import RosterSeedRefused, seed_roster
        temp = tempfile.TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        db = Path(temp.name) / "busy.sqlite3"
        initialize(db)
        start = (datetime.now(KST).date() + timedelta(days=14)).isoformat()
        request = {
            "memberId": "new-1", "name": "New", "coach": "coach-a", "startDate": start, "weekly": 1,
            "minutes": 20, "court": "1코트", "days": [{"weekday": 1, "time": "10:00"}],
            "expectedRevision": None, "totalSessions": 4}
        plan = member_schedule_preview(db, "admin", request)
        save_member_schedule(db, "admin", {**request, "requestId": "req-1", "previewToken": plan["previewToken"]})
        with closing(sqlite3.connect(db)) as conn:
            before = conn.execute("SELECT COUNT(*) FROM members").fetchone()[0], \
                conn.execute("SELECT COUNT(*) FROM slots").fetchone()[0]
        with self.assertRaises(RosterSeedRefused):
            seed_roster(db, self.ROSTER)
        with closing(sqlite3.connect(db)) as conn:
            after = conn.execute("SELECT COUNT(*) FROM members").fetchone()[0], \
                conn.execute("SELECT COUNT(*) FROM slots").fetchone()[0]
            self.assertEqual(before, after, "거절 시 아무것도 바뀌지 않는다")
            self.assertIsNone(conn.execute("SELECT value FROM metadata WHERE key='roster_seed'").fetchone())
            self.assertEqual([], conn.execute("PRAGMA foreign_key_check").fetchall())

        fresh = Path(temp.name) / "fresh.sqlite3"
        initialize(fresh)
        self.assertFalse(seed_roster(fresh, self.ROSTER)["skipped"])
        self.assertTrue(seed_roster(fresh, self.ROSTER)["skipped"])
        with closing(sqlite3.connect(fresh)) as conn:
            self.assertEqual([], conn.execute("PRAGMA foreign_key_check").fetchall())
            orphans = conn.execute(
                "SELECT COUNT(*) FROM attendance a WHERE NOT EXISTS (SELECT 1 FROM members m WHERE m.id=a.member_id)"
                " OR NOT EXISTS (SELECT 1 FROM slots s WHERE s.id=a.slot_id)").fetchone()[0]
            self.assertEqual(0, orphans)


if __name__ == "__main__":
    unittest.main()
