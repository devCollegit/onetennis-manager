"""원장 답변(2026-12-14) 기준 수강권: 주1/2/3회 = 4/8/12회, 5주 소진 기한은 안내만, 재등록 처리는 운영자만."""
import tempfile
import unittest
from contextlib import closing
from pathlib import Path

from server import ApiError, connect, get_state, initialize, save_member_pass


def member(state, member_id="m4"):
    return next(m for m in state["members"] if m["id"] == member_id)


def payload(**over):
    base = {"memberId": "m4", "startDate": "2026-12-14", "weekly": 2, "minutes": 30, "added": 8, "paid": False}
    return {**base, **over}


class MemberPassTest(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory()
        self.addCleanup(self.temp.cleanup)
        self.path = Path(self.temp.name) / "demo.db"
        initialize(self.path)

    def test_seed_exposes_pass_size_and_five_week_deadline(self):
        m5 = member(get_state(self.path, "admin"), "m5")
        self.assertEqual((3, 12, 20, "2026-11-16", "2026-12-21"),
                         (m5["weekly"], m5["passSize"], m5["lessonMinutes"], m5["passStart"], m5["passDeadline"]))
        m1 = member(get_state(self.path, "admin"), "m1")
        self.assertEqual((1, 40), (m1["weekly"], m1["lessonMinutes"]))
        coach_view = member(get_state(self.path, "coach-b"), "m4")
        self.assertEqual((1, 4), (coach_view["weekly"], coach_view["passSize"]))
        self.assertNotIn("paid", coach_view)

    def test_admin_starts_new_pass_adds_sessions_and_logs(self):
        before = member(get_state(self.path, "admin"))
        self.assertEqual(0, before["remaining"])
        state = save_member_pass(self.path, "admin", payload())
        after = member(state)
        self.assertEqual(8, after["remaining"])
        self.assertEqual((2, 8, 30, "2026-12-14", "2027-01-18", "2027-01-18", False),
                         (after["weekly"], after["passSize"], after["lessonMinutes"], after["passStart"],
                          after["passDeadline"], after["nextRenewal"], after["paid"]))
        [entry] = state["passHistory"]
        self.assertEqual(("m4", "2026-12-14", 2, 30, 8, 8, False),
                         (entry["memberId"], entry["startDate"], entry["weekly"], entry["lessonMinutes"],
                          entry["added"], entry["remainingAfter"], entry["paid"]))
        # 남은 횟수가 있어도 덮어쓰지 않고 더한다(이월 여부는 운영자가 추가 횟수로 조정).
        again = member(save_member_pass(self.path, "admin", payload(added=4, paid=True)))
        self.assertEqual((12, True), (again["remaining"], again["paid"]))

    def test_coach_cannot_start_pass_and_bad_input_rejected(self):
        with self.assertRaises(ApiError) as error:
            save_member_pass(self.path, "coach-b", payload())
        self.assertEqual(403, error.exception.status)
        for bad, code in (
            (payload(weekly=4), 400), (payload(weekly="2"), 400), (payload(added=13), 400),
            (payload(minutes=25), 400), (payload(minutes="30"), 400),
            (payload(added=-1), 400), (payload(startDate="2026-13-01"), 400),
            (payload(startDate="2026-1-1"), 400), (payload(paid="yes"), 400),
            (payload(memberId="nobody"), 404), ({**payload(), "extra": 1}, 400),
        ):
            with self.assertRaises(ApiError) as error:
                save_member_pass(self.path, "admin", bad)
            self.assertEqual(code, error.exception.status, bad)
        self.assertEqual(0, member(get_state(self.path, "admin"))["remaining"])
        with closing(connect(self.path)) as conn:
            self.assertEqual(0, conn.execute("SELECT count(*) FROM pass_history").fetchone()[0])


if __name__ == "__main__":
    unittest.main()
