import json
from contextlib import closing
from concurrent.futures import ThreadPoolExecutor
import sqlite3
import tempfile
import threading
import unittest
from http.client import HTTPConnection
from http.server import ThreadingHTTPServer
from pathlib import Path

from server import ApiError, SCHEMA, StaffDemo, connect, get_state, initialize, make_handler, save_attendance, save_member_note


def request_payload(slot="s1", member="m1", status="present", deducted=False):
    return {"slotId": slot, "memberId": member, "status": status, "deducted": deducted}


def balance(state, member="m1"):
    return next(row["remaining"] for row in state["members"] if row["id"] == member)


class DemoTest(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory()
        self.addCleanup(self.temp.cleanup)
        self.path = Path(self.temp.name) / "demo.db"
        initialize(self.path)

    def change(self, payload=None, role="admin"):
        return save_attendance(self.path, role, request_payload() if payload is None else payload)

    def state(self):
        return get_state(self.path, "admin")

    def log_count(self):
        with closing(connect(self.path)) as conn:
            return conn.execute("SELECT count(*) FROM attendance_history").fetchone()[0]

    def test_scope_and_payment_redaction(self):
        state_a = get_state(self.path, "coach-a")
        state_b = get_state(self.path, "coach-b")
        self.assertEqual(["s1", "s3"], [row["id"] for row in state_a["slots"]])
        self.assertEqual(["s2", "s4"], [row["id"] for row in state_b["slots"]])
        self.assertEqual({"m1", "m2", "m5"}, {row["id"] for row in state_a["members"]})
        for state in (state_a, state_b):
            self.assertNotIn('"paid"', json.dumps(state))
        self.assertTrue(all(type(row["paid"]) is bool for row in self.state()["members"]))
        initial = self.state()
        with self.assertRaises(ApiError) as error:
            self.change(request_payload("s2", "m3", deducted=True), "coach-a")
        self.assertEqual(404, error.exception.status)
        self.assertEqual(initial, self.state())
        self.assertEqual(0, self.log_count())

    def test_no_automatic_deduction_and_refund_once(self):
        self.assertEqual(4, balance(self.change()))
        self.assertEqual(4, balance(self.change(request_payload(status="absent"))))
        self.assertEqual(3, balance(self.change(request_payload(status="absent", deducted=True))))
        self.assertEqual(3, balance(self.change(request_payload(status="absent", deducted=True))))
        self.assertEqual(3, balance(self.change(request_payload(status="present", deducted=True))))
        self.assertEqual(4, balance(self.change(request_payload(status="pending"))))
        self.assertEqual(4, balance(self.change(request_payload(status="pending"))))
        self.assertEqual(5, self.log_count())

    def test_history_is_admin_only_latest_first_and_excludes_repeated_saves(self):
        self.assertEqual([], self.state()["history"])
        debit = request_payload(status="absent", deducted=True)
        reverse = request_payload(status="absent")
        for payload in (debit, debit, reverse, reverse):
            self.assertNotIn("history", self.change(payload, "coach-a"))
        self.assertNotIn("history", get_state(self.path, "coach-b"))
        newest, oldest = self.state()["history"]
        for entry in (newest, oldest):
            self.assertEqual({"slotId", "memberId", "beforeStatus", "afterStatus",
                              "beforeDeducted", "afterDeducted", "balanceDelta", "at"}, set(entry))
            self.assertEqual(("s1", "m1"), (entry["slotId"], entry["memberId"]))
            self.assertTrue(entry["at"].endswith("+00:00"))
        self.assertEqual(("absent", "absent", True, False, 1),
                         tuple(newest[key] for key in ("beforeStatus", "afterStatus",
                                                       "beforeDeducted", "afterDeducted", "balanceDelta")))
        self.assertEqual(("pending", "absent", False, True, -1),
                         tuple(oldest[key] for key in ("beforeStatus", "afterStatus",
                                                       "beforeDeducted", "afterDeducted", "balanceDelta")))

    def test_history_keeps_only_twenty_latest_entries_in_state(self):
        # Twenty-two transitions with distinct consecutive statuses. Use a different
        # member for the newest change so an ascending query cannot pass.
        for index in range(22):
            self.change(request_payload(status="present" if index % 2 == 0 else "absent"))
        state = self.change(request_payload(member="m2", status="makeup"))
        history = state["history"]
        self.assertEqual(20, len(history))
        self.assertEqual(23, self.log_count())
        self.assertEqual("m2", history[0]["memberId"])
        self.assertEqual("makeup", history[0]["afterStatus"])
        self.assertEqual("absent", history[1]["afterStatus"])
        self.assertTrue(all(entry["balanceDelta"] == 0 for entry in history))

    def test_deduction_uses_shared_member_balance(self):
        state = self.change(request_payload(deducted=True), "coach-a")
        memberships = [m for s in state["slots"] for m in s["members"] if m["id"] == "m1"]
        self.assertEqual([3, 3], [m["remaining"] for m in memberships])
        self.assertEqual([True, False], [m["deducted"] for m in memberships])

    def test_group_attendance_and_credit_are_independent(self):
        def group():
            members = next(s for s in self.state()["slots"] if s["id"] == "s1")["members"]
            return {m["id"]: (m["status"], m["deducted"], m["remaining"]) for m in members}

        present = request_payload("s1", "m1", "present", True)
        absent = request_payload("s1", "m2", "absent", False)
        self.change(present, "coach-a")
        self.change(absent, "coach-a")
        self.change(present, "coach-a")
        self.assertEqual({"m1": ("present", True, 3), "m2": ("absent", False, 2)}, group())
        self.assertEqual(2, self.log_count())

        self.change(request_payload("s1", "m1", "present", False), "coach-a")
        self.change(absent, "coach-a")
        self.assertEqual({"m1": ("present", False, 4), "m2": ("absent", False, 2)}, group())
        self.assertEqual(3, self.log_count())

    def test_overdraft_is_atomic(self):
        initial = self.state()
        with self.assertRaises(ApiError) as error:
            self.change(request_payload("s2", "m4", "absent", True))
        self.assertEqual(409, error.exception.status)
        self.assertEqual(initial, self.state())
        self.assertEqual(0, self.log_count())

    def test_stale_screen_cannot_rededuct_after_other_role_corrected(self):
        """Owner's screen still shows present+deducted after the coach reverted it."""
        seen = {"status": "pending", "deducted": False}
        self.assertEqual(3, balance(self.change(dict(request_payload(deducted=True), expected=seen))))
        seen = {"status": "present", "deducted": True}
        self.assertEqual(4, balance(self.change(
            dict(request_payload(status="absent"), expected=seen), "coach-a")))
        before = self.state()
        with self.assertRaises(ApiError) as error:
            self.change(dict(request_payload(deducted=True), expected=seen))
        self.assertEqual(409, error.exception.status)
        self.assertIn("다른 화면에서", str(error.exception))
        self.assertEqual(before, self.state())
        self.assertEqual(2, self.log_count())
        current = {"status": "absent", "deducted": False}
        self.assertEqual(3, balance(self.change(dict(request_payload(deducted=True), expected=current))))
        self.assertEqual(3, balance(self.change(request_payload(deducted=True))))
        for bad in [{"status": "present"}, {"status": "nope", "deducted": True},
                    {"status": "present", "deducted": 1}, "present", None]:
            with self.subTest(bad=bad), self.assertRaises(ApiError) as error:
                self.change(dict(request_payload(), expected=bad))
            self.assertEqual(400, error.exception.status)
        self.assertEqual(3, self.log_count())

    def test_bad_request_never_mutates(self):
        initial = self.state()
        invalid = [[], {}, dict(request_payload(), paid=True),
                   request_payload(status=[]), request_payload(deducted=1),
                   request_payload(status="pending", deducted=True), request_payload(slot=True),
                   request_payload(member="m" * 80), request_payload(status="unrecognized")]
        for data in invalid:
            with self.subTest(data=data), self.assertRaises(ApiError) as error:
                self.change(data)
            self.assertEqual(400, error.exception.status)
        self.assertEqual(initial, self.state())

    def test_persistence_and_no_reseed(self):
        self.change(request_payload(deducted=True))
        initialize(self.path)
        self.assertEqual(3, balance(self.state()))
        self.assertEqual(1, self.log_count())

    def test_rejects_unrelated_database(self):
        path = self.path.with_name("unrelated.db")
        with closing(sqlite3.connect(path)) as conn, conn:
            conn.execute("CREATE TABLE unrelated (id TEXT)")
        with self.assertRaises(ValueError):
            initialize(path)
        with closing(sqlite3.connect(path)) as conn:
            self.assertEqual(["unrelated"], [r[0] for r in conn.execute("SELECT name FROM sqlite_master")])

    def test_member_note_own_save_reload_admin_visibility_and_clear(self):
        before = self.state()
        note = "포핸드 리듬 연습"
        result = save_member_note(self.path, "coach-a", {"memberId": "m1", "lessonNote": "  " + note + " "})
        changed = next(row for row in result["members"] if row["id"] == "m1")
        self.assertEqual(note, changed["lessonNote"])
        self.assertNotIn("paid", changed)
        self.assertNotIn("m1", {m["id"] for m in get_state(self.path, "coach-b")["members"]})
        self.assertEqual(note, next(m["lessonNote"] for m in get_state(self.path, "coach-a")["members"] if m["id"] == "m1"))
        after = self.state()
        expected = before
        next(row for row in expected["members"] if row["id"] == "m1")["lessonNote"] = note
        self.assertEqual(expected, after)
        cleared = save_member_note(self.path, "admin", {"memberId": "m1", "lessonNote": " "})
        self.assertEqual("", next(row["lessonNote"] for row in cleared["members"] if row["id"] == "m1"))

    def test_stale_note_editor_cannot_overwrite_other_role(self):
        note = lambda role, text, **extra: save_member_note(
            self.path, role, {"memberId": "m1", "lessonNote": text, **extra})
        self.assertEqual("코치 메모", note("coach-a", "코치 메모", expected="")["members"][0]["lessonNote"])
        with self.assertRaises(ApiError) as error:
            note("admin", "원장의 오래된 편집", expected="")
        self.assertEqual(409, error.exception.status)
        self.assertIn("다른 화면에서", str(error.exception))
        self.assertEqual("코치 메모", get_state(self.path, "coach-a")["members"][0]["lessonNote"])
        self.assertEqual("합친 메모", note("admin", "합친 메모", expected="코치 메모")["members"][0]["lessonNote"])
        self.assertEqual("옛 방식", note("admin", "옛 방식")["members"][0]["lessonNote"])
        with self.assertRaises(ApiError) as error:
            note("admin", "형식 오류", expected=None)
        self.assertEqual(400, error.exception.status)
        self.assertEqual("옛 방식", get_state(self.path, "admin")["members"][0]["lessonNote"])

    def test_member_note_scope_and_validation(self):
        initial = self.state()
        for member, note, code in (
            ("m3", "연습", 404), ("m999", "연습", 404), (12, "연습", 400),
            ("m1", None, 400), ("m1", "가" * 121, 400),
        ):
            with self.subTest(member=member, code=code), self.assertRaises(ApiError) as error:
                save_member_note(self.path, "coach-a", {"memberId": member, "lessonNote": note})
            self.assertEqual(code, error.exception.status)
        self.assertEqual(initial, self.state())
        state = save_member_note(self.path, "coach-a", {"memberId": "m1", "lessonNote": "가" * 120})
        self.assertEqual(120, len(state["members"][0]["lessonNote"]))

    def test_member_note_migrates_legacy_db_once_without_reseeding(self):
        path = self.path.with_name("old.db")
        old = SCHEMA.replace(",\n    lesson_note TEXT NOT NULL DEFAULT '' CHECK(length(lesson_note) <= 120)", "")
        old = old.replace(",\n    weekly INTEGER NOT NULL DEFAULT 1 CHECK(weekly BETWEEN 1 AND 3),\n    pass_start TEXT NOT NULL DEFAULT '',\n    lesson_minutes INTEGER NOT NULL DEFAULT 20 CHECK(lesson_minutes IN (20, 30, 40))", "")
        self.assertNotIn("weekly", old)
        with closing(connect(path)) as conn, conn:
            conn.executescript(old)
            conn.execute("INSERT INTO metadata VALUES ('one_tennis_demo_schema','1')")
            conn.execute("INSERT INTO members VALUES ('old1','가상회원','coach-a',7,'2027-01-01',1)")
        initialize(path)
        self.assertEqual("", get_state(path, "coach-a")["members"][0]["lessonNote"])
        save_member_note(path, "coach-a", {"memberId": "old1", "lessonNote": "발리 연습"})
        initialize(path)
        [member] = get_state(path, "admin")["members"]
        self.assertEqual(("old1", 7, "발리 연습", True),
                         tuple(member[k] for k in ("id", "remaining", "lessonNote", "paid")))
        # 수강권 열은 기본값(주1회, 시작일 없음)으로 채워지고 기한은 비어 있다.
        self.assertEqual((1, 4, 20, None, None),
                         tuple(member[k] for k in ("weekly", "passSize", "lessonMinutes", "passStart", "passDeadline")))

    def test_concurrent_repeated_saves_charge_once(self):
        with ThreadPoolExecutor(max_workers=8) as pool:
            results = list(pool.map(lambda _: self.change(request_payload(deducted=True)), range(12)))
        self.assertTrue(all(balance(result) == 3 for result in results))
        self.assertEqual(1, self.log_count())

    def test_loopback_http(self):
        web = Path(self.temp.name) / "web"
        web.mkdir()
        (web / "index.html").write_text("테스트용 HTML", encoding="utf-8")
        (web / "app.js").write_text("console.info('test');", encoding="utf-8")
        try:
            server = ThreadingHTTPServer(("127.0.0.1", 0), make_handler(self.path, web))
        except PermissionError as error:
            self.skipTest(f"localhost socket unavailable: {error}")
        self.addCleanup(server.server_close)
        thread = threading.Thread(target=server.serve_forever, daemon=True)
        thread.start()
        self.addCleanup(thread.join, 2)
        self.addCleanup(server.shutdown)
        client = HTTPConnection("127.0.0.1", server.server_port, timeout=3)
        self.addCleanup(client.close)

        def call(method, path, payload=None, headers=None):
            client.request(method, path, payload, headers or {})
            response = client.getresponse()
            return response.status, response.read()

        self.assertEqual((200, "테스트용 HTML".encode()), call("GET", "/"))
        self.assertEqual(200, call("GET", "/app.js")[0])
        self.assertEqual(404, call("GET", "/../server.py")[0])
        self.assertEqual(400, call("GET", "/api/state")[0])
        self.assertEqual(400, call("GET", "/api/state?role=admin&role=coach-a")[0])
        status, raw = call("GET", "/api/state?role=coach-b")
        self.assertEqual(200, status)
        self.assertEqual("coach-b", json.loads(raw)["role"])
        self.assertEqual(400, call("POST", "/api/attendance?role=coach-a", "{",
                                   {"Content-Type": "application/json"})[0])
        self.assertEqual(403, call("POST", "/api/attendance?role=coach-a",
                                   json.dumps(request_payload(deducted=True)),
                                   {"Content-Type": "application/json", "Origin": "http://unrelated.example"})[0])
        status, raw = call("POST", "/api/attendance?role=coach-a",
                           json.dumps(request_payload(deducted=True)),
                           {"Content-Type": "application/json"})
        self.assertEqual(200, status)
        self.assertEqual(3, balance(json.loads(raw)))
        status, raw = call("POST", "/api/member-note?role=coach-a",
                           json.dumps({"memberId": "m1", "lessonNote": "발리 자세 연습"}),
                           {"Content-Type": "application/json"})
        self.assertEqual(200, status)
        self.assertEqual("발리 자세 연습", json.loads(raw)["members"][0]["lessonNote"])
        status, raw = call("GET", "/api/state?role=coach-a")
        self.assertEqual(200, status)
        self.assertEqual("발리 자세 연습", json.loads(raw)["members"][0]["lessonNote"])


if __name__ == "__main__":
    unittest.main()


class QuickCodesTests(unittest.TestCase):
    def test_default_demo_hides_codes_and_keeps_single_use(self):
        demo = StaffDemo()
        with self.assertRaises(ApiError) as ctx:
            demo.published_codes()
        self.assertEqual(ctx.exception.status, 404)
        code = demo.codes["admin"]
        demo.login({"role": "admin", "code": code})
        with self.assertRaises(ApiError):
            demo.login({"role": "admin", "code": code})

    def test_quick_codes_are_published_and_reusable(self):
        demo = StaffDemo(quick_codes=True)
        published = demo.published_codes()["codes"]
        self.assertEqual(published, {"admin": "admin-demo", "coach-a": "coach-a-demo", "coach-b": "coach-b-demo"})
        role, first = demo.login({"role": "admin", "code": published["admin"]})
        self.assertEqual(role, "admin")
        role, second = demo.login({"role": "admin", "code": published["admin"]})
        self.assertEqual(role, "admin")
        with self.assertRaises(ApiError, msg="a new sign-in still replaces the older session"):
            demo.role_for(first)
        self.assertEqual(demo.role_for(second), "admin")
        with self.assertRaises(ApiError):
            demo.login({"role": "coach-a", "code": "wrong"})

    def test_quick_coach_codes_do_not_expire(self):
        clock = [0.0]
        demo = StaffDemo(quick_codes=True, clock=lambda: clock[0])
        clock[0] += 60 * 60
        for coach in ("coach-a", "coach-b"):
            role, _ = demo.login({"role": coach, "code": demo.published_codes()["codes"][coach]})
            self.assertEqual(role, coach)
        statuses = {c["role"]: c["status"] for c in demo.access_state()["coaches"]}
        self.assertEqual(statuses, {"coach-a": "active", "coach-b": "active"})

    def test_default_coach_codes_still_expire(self):
        clock = [0.0]
        demo = StaffDemo(clock=lambda: clock[0])
        code = demo.codes["coach-a"]
        clock[0] += 11 * 60
        with self.assertRaises(ApiError):
            demo.login({"role": "coach-a", "code": code})

    def test_quick_invite_and_revoke_keep_fixed_codes(self):
        demo = StaffDemo(quick_codes=True)
        reply = demo.staff_mutation("invite", {"role": "coach-a"})
        self.assertEqual(reply["invitation"]["code"], "coach-a-demo")
        self.assertIsNone(reply["invitation"]["expiresAt"])
        _, token = demo.login({"role": "coach-a", "code": "coach-a-demo"})
        demo.staff_mutation("revoke", {"role": "coach-a"})
        with self.assertRaises(ApiError):
            demo.role_for(token)
        self.assertEqual(demo.published_codes()["codes"]["coach-a"], "coach-a-demo")
        role, _ = demo.login({"role": "coach-a", "code": "coach-a-demo"})
        self.assertEqual(role, "coach-a")


class PublicHostTests(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory()
        self.addCleanup(self.temp.cleanup)
        self.path = Path(self.temp.name) / "pub.sqlite3"
        initialize(self.path)
        web = Path(self.temp.name) / "web"
        web.mkdir()
        (web / "index.html").write_text("pub", encoding="utf-8")
        (web / "app.js").write_text("", encoding="utf-8")
        handler = make_handler(self.path, web, staff_demo=StaffDemo(quick_codes=True),
                               public_host="demo.example.test")
        try:
            self.server = ThreadingHTTPServer(("127.0.0.1", 0), handler)
        except PermissionError as error:
            self.skipTest(f"localhost socket unavailable: {error}")
        self.addCleanup(self.server.server_close)
        thread = threading.Thread(target=self.server.serve_forever, daemon=True)
        thread.start()
        self.addCleanup(thread.join, 2)
        self.addCleanup(self.server.shutdown)

    def call(self, method, path, payload=None, headers=None):
        client = HTTPConnection("127.0.0.1", self.server.server_port, timeout=3)
        try:
            client.request(method, path, payload, headers or {})
            response = client.getresponse()
            return response.status, response.read(), response.getheader("Set-Cookie")
        finally:
            client.close()

    def test_public_host_accepted_and_cookie_secure(self):
        status, body, _ = self.call("GET", "/api/session", headers={"Host": "demo.example.test"})
        self.assertEqual(status, 401)
        self.assertIn(b"quickCodes", body)
        status, _, cookie = self.call("POST", "/api/login", json.dumps({"role": "admin", "code": "admin-demo"}),
                                      {"Host": "demo.example.test", "Origin": "https://demo.example.test",
                                       "Content-Type": "application/json"})
        self.assertEqual(status, 200)
        self.assertIn("Secure", cookie)
        self.assertEqual(200, self.call("GET", "/", headers={"Host": "127.0.0.1"})[0])

    def test_other_hosts_and_origins_refused(self):
        self.assertEqual(400, self.call("GET", "/api/session", headers={"Host": "evil.example"})[0])
        status, _, _ = self.call("POST", "/api/login", json.dumps({"role": "admin", "code": "admin-demo"}),
                                 {"Host": "demo.example.test", "Origin": "https://evil.example",
                                  "Content-Type": "application/json"})
        self.assertEqual(status, 403)
