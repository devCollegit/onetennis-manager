import json
import sqlite3
import tempfile
import threading
import unittest
from contextlib import closing
from datetime import datetime, timedelta
from http.client import HTTPConnection
from http.server import ThreadingHTTPServer
from pathlib import Path
from unittest.mock import patch

from server import (ApiError, KST, StaffDemo, connect, get_state, initialize, make_handler,
                    member_schedule_preview, save_attendance, save_member_schedule)


class MemberScheduleTest(unittest.TestCase):
    def setUp(self):
        temp = tempfile.TemporaryDirectory(dir=Path.cwd())
        self.addCleanup(temp.cleanup)
        self.db = Path(temp.name) / "demo.sqlite3"
        initialize(self.db)
        self.start = (datetime.now(KST).date() + timedelta(days=14))
        self.payload = {
            "memberId": "new-1", "name": "New", "coach": "coach-a",
            "startDate": self.start.isoformat(), "weekly": 2, "minutes": 30,
            "court": "1코트", "days": [{"weekday": 1, "time": "10:00"},
                                        {"weekday": 3, "time": "10:00"}],
            "expectedRevision": None, "totalSessions": 4,
        }

    def preview(self, **changes):
        if changes.get("memberId") == "m5" and "expectedRevision" not in changes:
            changes["expectedRevision"] = self.member(get_state(self.db, "admin"), "m5")["scheduleRevision"]
        return member_schedule_preview(self.db, "admin", {**self.payload, **changes})

    def save(self, request="request-1", **changes):
        if changes.get("memberId") == "m5" and "expectedRevision" not in changes:
            changes["expectedRevision"] = self.member(get_state(self.db, "admin"), "m5")["scheduleRevision"]
        return save_member_schedule(self.db, "admin", {**self.payload, **changes, "requestId": request})

    def member(self, state, member="new-1"):
        return next(m for m in state["members"] if m["id"] == member)

    def test_create_idempotency_edit_and_pass_preservation(self):
        preview = self.preview()
        self.assertEqual(4, len(preview["occurrences"]))
        self.assertEqual([], preview["conflicts"])
        weekdays = [datetime.fromisoformat(x["date"]).weekday() for x in preview["occurrences"]]
        self.assertEqual({1, 3}, set(weekdays))
        self.assertTrue(all(a != b for a, b in zip(weekdays, weekdays[1:])))
        state = self.save()
        member = self.member(state)
        self.assertEqual((0, False, None, ""), (member["remaining"], member["paid"],
                                                member["passStart"], member["nextRenewal"]))
        self.assertEqual(4, member["schedule"]["totalSessions"])
        self.assertEqual(4, len(member["lessons"]))
        self.assertEqual(state, self.save())
        with self.assertRaises(ApiError) as error:
            self.save(name="Different")
        self.assertEqual(409, error.exception.status)
        with closing(connect(self.db)) as conn, conn:
            conn.execute("UPDATE members SET remaining=5, paid=1, pass_start='2026-01-01', next_renewal='2026-02-01' WHERE id='new-1'")
        revision = member["scheduleRevision"]
        edited = self.save("request-2", expectedRevision=revision, name="Edited", court="2코트")
        member = self.member(edited)
        self.assertEqual((5, True, "2026-01-01", "2026-02-01"),
                         (member["remaining"], member["paid"], member["passStart"], member["nextRenewal"]))
        self.assertEqual("Edited", member["name"])
        self.assertTrue(all(x["court"] == "2코트" for x in member["lessons"]))
        self.assertEqual(409, self.assert_error(lambda: self.save("request-3", expectedRevision=revision)).status)
        initialize(self.db)
        self.assertEqual(edited, get_state(self.db, "admin"))
        self.assertEqual(edited, self.save("request-2", expectedRevision=revision, name="Edited", court="2코트"))

    def assert_error(self, callback):
        with self.assertRaises(ApiError) as error:
            callback()
        return error.exception

    def test_conflicts_intervals_and_explicit_groups(self):
        first = self.preview()["occurrences"][0]
        with closing(connect(self.db)) as conn, conn:
            conn.execute("INSERT INTO slots VALUES (?,?,?,?,?,?,?)",
                         ("group", first["date"], "10:00", 30, "1코트", "coach-a", "입문 그룹 레슨"))
            conn.execute("INSERT INTO slots VALUES (?,?,?,?,?,?,?)",
                         ("overlap", first["date"], "10:20", 20, "2코트", "coach-a", "개인"))
        conflicts = self.preview()["conflicts"]
        self.assertEqual({"coach", "court"}, set(next(x for x in conflicts if x["slotId"] == "group")["reasons"]))
        self.assertEqual(["coach"], next(x for x in conflicts if x["slotId"] == "overlap")["reasons"])
        self.assertEqual(409, self.assert_error(self.save).status)
        with closing(connect(self.db)) as conn, conn:
            conn.execute("UPDATE slots SET time='10:30' WHERE id='overlap'")
        group = {first["date"]: "group"}
        self.assertEqual([], self.preview(groupSlots=group)["conflicts"])
        state = self.save(groupSlots=group)
        self.assertIn("group", [x["slotId"] for x in self.member(state)["lessons"]])
        with closing(connect(self.db)) as conn, conn:
            conn.execute("UPDATE slots SET title='개인' WHERE id='group'")
        revision = self.member(state)["scheduleRevision"]
        self.assertEqual(409, self.assert_error(
            lambda: self.preview(groupSlots=group, expectedRevision=revision)).status)

    def test_history_protected_and_unrelated_untouched(self):
        state = self.save(memberId="m5")
        member = self.member(state, "m5")
        lesson = member["lessons"][0]
        save_attendance(self.db, "admin", {"memberId": "m5", "slotId": lesson["slotId"],
                                            "status": "present", "deducted": False})
        save_attendance(self.db, "admin", {"memberId": "m5", "slotId": lesson["slotId"],
                                            "status": "pending", "deducted": False})
        with closing(connect(self.db)) as conn, conn:
            conn.execute("INSERT INTO slots VALUES ('unrelated','2099-01-01','10:00',20,'2코트','coach-a','개인')")
            conn.execute("INSERT INTO attendance(slot_id,member_id) VALUES ('unrelated','m5')")
        edit = {"memberId": "m5", "expectedRevision": self.member(get_state(self.db, "admin"), "m5")["scheduleRevision"], "court": "2코트"}
        preview = self.preview(**edit)
        self.assertEqual(1, sum(x["preserved"] for x in preview["occurrences"]))
        self.assertEqual(3, len(preview["changes"]["removed"]))
        state = self.save("edit", **edit)
        lessons = self.member(state, "m5")["lessons"]
        self.assertIn(lesson["slotId"], [x["slotId"] for x in lessons])
        with closing(connect(self.db)) as conn:
            self.assertTrue(conn.execute("SELECT 1 FROM attendance WHERE slot_id='unrelated' AND member_id='m5'").fetchone())
            self.assertEqual(2, conn.execute("SELECT count(*) FROM attendance_history WHERE slot_id=?", (lesson["slotId"],)).fetchone()[0])
        self.assertEqual(409, self.assert_error(lambda: self.save(
            "coach", memberId="m5", coach="coach-b", expectedRevision=self.member(state, "m5")["scheduleRevision"])).status)

    def test_member_conflict_and_preserved_count_limit(self):
        state = self.save(totalSessions=8)
        member = self.member(state)
        for lesson in member["lessons"][:5]:
            save_attendance(self.db, "admin", {"memberId": "new-1", "slotId": lesson["slotId"],
                                                "status": "present", "deducted": False})
        self.assertEqual(409, self.assert_error(
            lambda: self.preview(expectedRevision=self.member(get_state(self.db, "admin"))["scheduleRevision"])).status)
        other = self.preview(memberId="m5")["occurrences"][0]
        with closing(connect(self.db)) as conn, conn:
            conn.execute("INSERT INTO slots VALUES (?,?,?,?,?,?,?)",
                         ("other", other["date"], other["time"], 20, "2코트", "coach-b", "개인"))
            conn.execute("INSERT INTO attendance(slot_id,member_id) VALUES ('other','m5')")
        conflicts = self.preview(memberId="m5")["conflicts"]
        self.assertEqual(["member"], next(x for x in conflicts if x["slotId"] == "other")["reasons"])

    def test_year_rollover(self):
        class FixedDatetime(datetime):
            @classmethod
            def now(cls, tz=None):
                return cls(2026, 12, 1, tzinfo=tz)
        with patch("server.datetime", FixedDatetime):
            preview = self.preview(startDate="2026-12-29")
        self.assertEqual(["2026-12-29", "2026-12-31", "2027-01-05", "2027-01-07"],
                         [x["date"] for x in preview["occurrences"]])

    def test_explicit_total_session_dates(self):
        class FixedDatetime(datetime):
            @classmethod
            def now(cls, tz=None):
                return cls(2026, 12, 1, tzinfo=tz)
        expected = [
            "2027-01-05", "2027-01-07", "2027-01-12", "2027-01-14",
            "2027-01-19", "2027-01-21", "2027-01-26", "2027-01-28",
            "2027-02-02", "2027-02-04", "2027-02-09", "2027-02-11",
        ]
        days = [{"weekday": 1, "time": "17:10"}, {"weekday": 3, "time": "18:30"}]
        with patch("server.datetime", FixedDatetime):
            for total in (4, 8, 12):
                with self.subTest(total=total):
                    plan = self.preview(startDate="2027-01-04", days=days, totalSessions=total)
                    self.assertEqual(expected[:total], [x["date"] for x in plan["occurrences"]])
                    self.assertEqual(["17:10", "18:30"] * (total // 2),
                                     [x["time"] for x in plan["occurrences"]])

    def test_interval_end_exclusive_for_each_duration(self):
        weekday = self.start.weekday()
        for duration in (20, 30, 40):
            with self.subTest(duration=duration):
                existing_time = f"09:{60 - duration:02}"
                with closing(connect(self.db)) as conn, conn:
                    conn.execute("INSERT INTO slots VALUES (?,?,?,?,?,?,?)",
                                 ("boundary", self.start.isoformat(), existing_time, duration,
                                  "1코트", "coach-a", "개인"))
                changes = {"weekly": 1, "minutes": duration, "days": [{"weekday": weekday, "time": "10:00"}]}
                self.assertEqual([], self.preview(**changes)["conflicts"])
                changes["days"] = [{"weekday": weekday, "time": "09:59"}]
                conflicts = self.preview(**changes)["conflicts"]
                self.assertEqual(["boundary"], [x["slotId"] for x in conflicts])
                with closing(connect(self.db)) as conn, conn:
                    conn.execute("DELETE FROM slots WHERE id='boundary'")

    def test_failed_create_and_edit_roll_back_and_same_request_retries(self):
        def snapshot():
            with closing(connect(self.db)) as conn:
                return {table: [tuple(row) for row in conn.execute(f"SELECT * FROM {table} ORDER BY rowid")]
                        for table in ("members", "slots", "attendance", "schedule_lessons",
                                      "member_schedules", "schedule_created_slots", "schedule_requests")}

        def fail_second_slot(court):
            with closing(connect(self.db)) as conn, conn:
                conn.execute(f"""CREATE TRIGGER fail_second_schedule_slot BEFORE INSERT ON slots
                    WHEN NEW.title='개인 레슨' AND NEW.court='{court}' AND
                         (SELECT count(*) FROM slots s JOIN schedule_created_slots c ON c.slot_id=s.id
                          WHERE s.court='{court}') >= 1
                    BEGIN SELECT RAISE(ABORT, 'injected failure'); END""")

        def remove_trigger():
            with closing(connect(self.db)) as conn, conn:
                conn.execute("DROP TRIGGER fail_second_schedule_slot")

        before = snapshot()
        fail_second_slot("2코트")
        with self.assertRaises(sqlite3.IntegrityError):
            self.save("create-failure", court="2코트")
        self.assertEqual(before, snapshot())
        remove_trigger()
        state = self.save("create-failure", court="2코트")
        self.assertEqual(4, len(self.member(state)["lessons"]))
        self.assertEqual(state, self.save("create-failure", court="2코트"))

        revision = self.member(state)["scheduleRevision"]
        before = snapshot()
        fail_second_slot("1코트")
        with self.assertRaises(sqlite3.IntegrityError):
            self.save("edit-failure", expectedRevision=revision)
        self.assertEqual(before, snapshot())
        remove_trigger()
        edited = self.save("edit-failure", expectedRevision=revision)
        self.assertEqual(4, len(self.member(edited)["lessons"]))
        self.assertTrue(all(x["court"] == "1코트" for x in self.member(edited)["lessons"]))
        self.assertEqual(edited, self.save("edit-failure", expectedRevision=revision))

    def test_initial_start_date_inclusive_even_when_past_kst(self):
        class FixedDatetime(datetime):
            @classmethod
            def now(cls, tz=None):
                return cls(2030, 1, 10, 12, 0, tzinfo=tz)
        with patch("server.datetime", FixedDatetime):
            preview = self.preview(startDate="2030-01-07", weekly=1, minutes=20,
                                   days=[{"weekday": 0, "time": "10:00"}])
            self.assertEqual("2030-01-07", preview["occurrences"][0]["date"])
            state = self.save(startDate="2030-01-07", weekly=1, minutes=20,
                              days=[{"weekday": 0, "time": "10:00"}])
            revision = self.member(state)["scheduleRevision"]
            edited = self.preview(startDate="2030-01-07", weekly=1, minutes=20,
                                  days=[{"weekday": 0, "time": "10:00"}], expectedRevision=revision)
            self.assertTrue(edited["occurrences"][0]["preserved"])

    def test_protected_late_occurrence_is_renumbered_without_changing_attendance(self):
        state = self.save(totalSessions=12)
        member = self.member(state)
        late = member["lessons"][-1]
        save_attendance(self.db, "admin", {"memberId": "new-1", "slotId": late["slotId"],
                                            "status": "present", "deducted": False})
        edit = {"expectedRevision": self.member(get_state(self.db, "admin"))["scheduleRevision"], "startDate": self.start.isoformat()}
        preview = self.preview(**edit)
        self.assertEqual([1, 2, 3, 4], [x["number"] for x in preview["occurrences"]])
        self.assertEqual(4, next(x["number"] for x in preview["occurrences"] if x["preserved"]))
        state = self.save("shorter", **edit)
        lessons = self.member(state)["lessons"]
        self.assertEqual([1, 2, 3, 4], [x["number"] for x in lessons])
        self.assertEqual(("present", late["slotId"]), (lessons[-1]["status"], lessons[-1]["slotId"]))

    def test_validation_scoping_and_overflow(self):
        invalid = [
            {"minutes": 25}, {"totalSessions": 5}, {"days": [{"weekday": 1, "time": "23:45"},
                                                               {"weekday": 3, "time": "10:00"}]},
            {"days": [{"weekday": 1, "time": "10:00"}, {"weekday": 1, "time": "11:00"}]},
            {"startDate": "9999-12-31"}, {"court": "3코트"},
        ]
        for changes in invalid:
            with self.subTest(changes=changes):
                self.assertEqual(400, self.assert_error(lambda: self.preview(**changes)).status)
        state = self.save()
        self.assertNotIn("new-1", [m["id"] for m in get_state(self.db, "coach-b")["members"]])
        self.assertEqual(self.member(state)["lessons"], self.member(get_state(self.db, "coach-a"))["lessons"])
        self.assertEqual(403, self.assert_error(lambda: member_schedule_preview(self.db, "coach-a", self.payload)).status)
        self.assertEqual(4, len(self.preview(memberId="new-40", minutes=40)["occurrences"]))

    def test_revision_invalidated_by_attendance_and_unscheduled_assignment(self):
        state = self.save()
        member = self.member(state)
        lesson = member["lessons"][0]
        save_attendance(self.db, "admin", {"memberId": "new-1", "slotId": lesson["slotId"],
                                            "status": "present", "deducted": False})
        self.assertEqual(409, self.assert_error(lambda: self.save(
            "stale", expectedRevision=member["scheduleRevision"])).status)
        old = self.member(get_state(self.db, "admin"), "m5")["scheduleRevision"]
        with closing(connect(self.db)) as conn, conn:
            conn.execute("UPDATE members SET coach='coach-b' WHERE id='m5'")
        self.assertEqual(409, self.assert_error(lambda: self.preview(memberId="m5", expectedRevision=old)).status)

    def test_coach_change_replaces_only_removable_lessons(self):
        state = self.save()
        member = self.member(state)
        old_ids = {x["slotId"] for x in member["lessons"]}
        with closing(connect(self.db)) as conn, conn:
            conn.execute("UPDATE members SET remaining=7,paid=1,pass_start='2026-01-01',next_renewal='2026-02-01' WHERE id='new-1'")
        state = self.save("move-coach", expectedRevision=member["scheduleRevision"], coach="coach-b")
        member = self.member(state)
        self.assertEqual((7, True, "2026-01-01", "2026-02-01"),
                         (member["remaining"], member["paid"], member["passStart"], member["nextRenewal"]))
        self.assertEqual(4, len(member["lessons"]))
        self.assertTrue(all(x["coach"] == "coach-b" for x in member["lessons"]))
        self.assertTrue(old_ids.isdisjoint(x["slotId"] for x in member["lessons"]))
        self.assertNotIn("new-1", [x["id"] for x in get_state(self.db, "coach-a")["members"]])
        self.assertEqual(4, len(self.member(get_state(self.db, "coach-b"))["lessons"]))
        with closing(connect(self.db)) as conn, conn:
            conn.execute("INSERT INTO slots VALUES ('unmanaged','2099-01-01','10:00',20,'2코트','coach-b','개인')")
            conn.execute("INSERT INTO attendance(slot_id,member_id) VALUES ('unmanaged','new-1')")
        revision = self.member(get_state(self.db, "admin"))["scheduleRevision"]
        self.assertEqual(409, self.assert_error(lambda: self.save(
            "blocked", expectedRevision=revision, coach="coach-a")).status)

    def test_revision_invalidated_at_kst_lesson_start(self):
        class Before(datetime):
            @classmethod
            def now(cls, tz=None):
                return cls(2030, 1, 7, 9, 59, tzinfo=tz)
        class AtStart(datetime):
            @classmethod
            def now(cls, tz=None):
                return cls(2030, 1, 7, 10, 0, tzinfo=tz)
        changes = {"startDate": "2030-01-07", "weekly": 1, "minutes": 20,
                   "days": [{"weekday": 0, "time": "10:00"}]}
        with patch("server.datetime", Before):
            state = self.save(**changes)
            revision = self.member(state)["scheduleRevision"]
        with patch("server.datetime", AtStart):
            self.assertEqual(409, self.assert_error(lambda: self.save(
                "started", expectedRevision=revision, **changes)).status)
            revision = self.member(get_state(self.db, "admin"))["scheduleRevision"]
            self.assertTrue(self.preview(expectedRevision=revision, **changes)["occurrences"][0]["preserved"])

    def test_http_routes_require_admin_and_return_conflict_details(self):
        staff = StaffDemo(quick_codes=True)
        http = ThreadingHTTPServer(("127.0.0.1", 0), make_handler(self.db, staff_demo=staff))
        thread = threading.Thread(target=http.serve_forever, daemon=True)
        thread.start()
        self.addCleanup(http.server_close)
        self.addCleanup(thread.join, 2)
        self.addCleanup(http.shutdown)

        def call(path, body, cookie=None):
            headers = {"Content-Type": "application/json"}
            if cookie:
                headers["Cookie"] = cookie
            with closing(HTTPConnection("127.0.0.1", http.server_port, timeout=3)) as client:
                client.request("POST", path, json.dumps(body), headers)
                response = client.getresponse()
                return response.status, json.loads(response.read()), response.getheader("Set-Cookie")

        _, _, admin = call("/api/login", {"role": "admin", "code": "admin-demo"})
        _, _, coach = call("/api/login", {"role": "coach-a", "code": "coach-a-demo"})
        self.assertEqual(401, call("/api/member-schedule-preview", self.payload)[0])
        self.assertEqual(403, call("/api/member-schedule-preview", self.payload, coach)[0])
        self.assertEqual(403, call("/api/member-schedule", {**self.payload, "requestId": "r"}, coach)[0])
        payload = {**self.payload, "minutes": 40}
        status, preview, _ = call("/api/member-schedule-preview", payload, admin)
        self.assertEqual(200, status)
        self.assertTrue(all(x["duration"] == 40 for x in preview["occurrences"]))
        first = preview["occurrences"][0]
        with closing(connect(self.db)) as conn, conn:
            conn.execute("INSERT INTO slots VALUES (?,?,?,?,?,?,?)",
                         ("conflict", first["date"], first["time"], 30, "1코트", "coach-a", "개인"))
        status, body, _ = call("/api/member-schedule", {**payload, "requestId": "r"}, admin)
        self.assertEqual(409, status)
        self.assertEqual("conflict", body["conflicts"][0]["slotId"])
        self.assertIn(first["date"], body["error"])
        with closing(connect(self.db)) as conn, conn:
            conn.execute("DELETE FROM slots WHERE id='conflict'")
        status, body, _ = call("/api/member-schedule", {**payload, "requestId": "r"}, admin)
        self.assertEqual(200, status)
        self.assertTrue(all(x["duration"] == 40 for x in self.member(body)["lessons"]))
        status, body, _ = call("/api/member-schedule", {**payload, "requestId": "new"}, admin)
        self.assertEqual((409, "STALE_SCHEDULE"), (status, body["code"]))


if __name__ == "__main__":
    unittest.main()
