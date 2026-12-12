import json
import tempfile
import threading
import unittest
from contextlib import closing
from http.client import HTTPConnection
from http.cookies import SimpleCookie
from http.server import ThreadingHTTPServer
from pathlib import Path

from server import RENEWAL_PREVIEW_SECONDS, SESSION_COOKIE, StaffDemo, connect, initialize, make_handler


class RenewalPreviewTest(unittest.TestCase):
    def start(self, enabled=True):
        temp = tempfile.TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        self.db = Path(temp.name) / "demo.sqlite3"
        initialize(self.db)
        self.now = 0
        self.staff = StaffDemo(clock=lambda: self.now)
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
        self.assertEqual({"referenceDate", "current", "proposed", "previewToken"}, set(result))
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
        self.assertEqual(404, self.call("/api/renewal-setting")[0])
        self.assertEqual(404, self.call("/api/renewal-undo", {"confirm": True})[0])

    def test_confirmed_apply_changes_display_only_and_rejects_stale_or_replayed_preview(self):
        self.start()
        owner = self.login("admin")
        original = self.db.read_bytes()
        path = "/api/renewal-setting"
        prep = lambda days: self.call(f"/api/renewal-preview?days={days}", cookie=owner)[1]
        proposed = prep(14)
        stale = prep(7)
        self.assertEqual({"days": 7, "undoToken": None}, self.call(path, cookie=owner)[1])
        self.assertEqual(400, self.call(path, {"previewToken": proposed["previewToken"], "confirm": False}, owner)[0])
        self.assertEqual(409, self.call(path, {"confirm": True}, owner)[0])
        self.assertEqual({"days": 7, "undoToken": None}, self.call(path, cookie=owner)[1])
        payload = {"previewToken": proposed["previewToken"], "confirm": True}
        status, data, _ = self.call(path, payload, owner)
        self.assertEqual((200, 14), (status, data["days"]))
        self.assertIsInstance(data["undoToken"], str)
        self.assertEqual(data, self.call(path, cookie=owner)[1])
        self.assertEqual(409, self.call(path, payload, owner)[0])
        self.assertEqual(409, self.call(path, {"previewToken": stale["previewToken"], "confirm": True}, owner)[0])
        narrower = prep(7)
        self.assertEqual((14, 4), (narrower["current"]["days"], len(narrower["current"]["members"])))
        self.assertEqual((7, 3), (narrower["proposed"]["days"], len(narrower["proposed"]["members"])))
        self.assertEqual(original, self.db.read_bytes())

    def test_expired_preview_and_session_scope(self):
        self.start()
        path = "/api/renewal-setting"
        self.assertEqual(401, self.call(path)[0])
        coach = self.login("coach-a")
        self.assertEqual(403, self.call(path, cookie=coach)[0])
        self.assertEqual(403, self.call(path, {"confirm": True}, coach)[0])
        owner = self.login("admin")
        token = self.call("/api/renewal-preview?days=14", cookie=owner)[1]["previewToken"]
        self.now = RENEWAL_PREVIEW_SECONDS
        self.assertEqual(409, self.call(path, {"previewToken": token, "confirm": True}, owner)[0])
        self.assertEqual({"days": 7, "undoToken": None}, self.call(path, cookie=owner)[1])
        current = self.call("/api/renewal-preview?days=14", cookie=owner)[1]["previewToken"]
        self.assertEqual(200, self.call("/api/logout", {}, owner)[0])
        self.assertEqual(401, self.call(path, {"previewToken": current, "confirm": True}, owner)[0])

    def test_undo_restores_only_latest_change_and_invalidates_preview(self):
        self.start()
        owner = self.login("admin")
        source = self.db.read_bytes()
        setting, undo = "/api/renewal-setting", "/api/renewal-undo"
        preview = lambda days: self.call(f"/api/renewal-preview?days={days}", cookie=owner)[1]["previewToken"]
        apply = lambda token: self.call(setting, {"previewToken": token, "confirm": True}, owner)[:2]
        restore = lambda token: self.call(undo, {"undoToken": token, "confirm": True}, owner)[:2]
        self.assertEqual((200, {"days": 7, "undoToken": None}), apply(preview(7)))
        self.assertEqual(409, self.call(undo, {"confirm": True}, owner)[0])
        _, first = apply(preview(14))
        self.assertEqual(first, self.call(setting, cookie=owner)[1])
        self.assertEqual((200, first), apply(preview(14)))
        _, second = apply(preview(7))
        self.assertNotEqual(first["undoToken"], second["undoToken"])
        self.assertEqual(409, restore(first["undoToken"])[0])
        still_pending = preview(14)
        self.assertEqual(400, self.call(undo, {"undoToken": second["undoToken"], "confirm": 1}, owner)[0])
        self.assertEqual((200, {"days": 14, "undoToken": None}), restore(second["undoToken"]))
        self.assertEqual((14, None), tuple(self.call(setting, cookie=owner)[1].values()))
        self.assertEqual(409, restore(second["undoToken"])[0])
        self.assertEqual(409, apply(still_pending)[0])
        self.assertEqual(source, self.db.read_bytes())

    def test_undo_requires_staff_admin(self):
        self.start()
        path = "/api/renewal-undo"
        self.assertEqual(401, self.call(path, {"confirm": True})[0])
        coach = self.login("coach-b")
        self.assertEqual(403, self.call(path, {"confirm": True}, coach)[0])

    def test_due_uses_only_current_setting_without_creating_or_consuming_tokens(self):
        self.start()
        path = "/api/renewal-due"
        self.assertEqual(401, self.call(path)[0])
        self.assertEqual(403, self.call(path, cookie=self.login("coach-a"))[0])
        owner = self.login("admin")
        original = self.db.read_bytes()
        status, first, _ = self.call(path, cookie=owner)
        self.assertEqual(200, status)
        self.assertEqual({"referenceDate", "days", "members"}, set(first))
        self.assertEqual(("2026-12-14", 7), (first["referenceDate"], first["days"]))
        self.assertEqual(["m2", "m4", "m5"], [m["id"] for m in first["members"]])
        self.assertTrue(all(set(m) == {"id", "name", "renewalDate"} for m in first["members"]))
        self.assertEqual({}, self.staff.renewal_previews)
        preview = self.call("/api/renewal-preview?days=14", cookie=owner)[1]["previewToken"]
        for _ in range(2):
            self.assertEqual(first, self.call(path, cookie=owner)[1])
        self.assertEqual([preview], list(self.staff.renewal_previews))
        applied = self.call("/api/renewal-setting", {"previewToken": preview, "confirm": True}, owner)[1]
        status, expanded, _ = self.call(path, cookie=owner)
        self.assertEqual(200, status)
        self.assertEqual(14, expanded["days"])
        self.assertEqual(["m2", "m4", "m5", "m1"], [m["id"] for m in expanded["members"]])
        self.assertEqual(expanded, self.call(path, cookie=owner)[1])
        status, _, _ = self.call("/api/renewal-undo", {"undoToken": applied["undoToken"], "confirm": True}, owner)
        self.assertEqual(200, status)
        self.assertEqual(first, self.call(path, cookie=owner)[1])
        self.assertEqual(original, self.db.read_bytes())

    def test_due_disabled_in_picker_demo(self):
        self.start(enabled=False)
        self.assertEqual(404, self.call("/api/renewal-due?role=admin")[0])

    def test_history_only_tracks_effective_apply_and_undo(self):
        self.start()
        history = "/api/renewal-history"
        self.assertEqual(401, self.call(history)[0])
        self.assertEqual(403, self.call(history, cookie=self.login("coach-a"))[0])
        owner = self.login("admin")
        source = self.db.read_bytes()
        self.assertEqual({"entries": []}, self.call(history, cookie=owner)[1])
        preview = lambda days: self.call(f"/api/renewal-preview?days={days}", cookie=owner)[1]["previewToken"]
        apply = lambda token: self.call("/api/renewal-setting",
                                        {"previewToken": token, "confirm": True}, owner)
        apply(preview(7))
        token = preview(14)
        self.assertEqual(400, self.call("/api/renewal-setting", {"previewToken": token, "confirm": False}, owner)[0])
        self.assertEqual({"entries": []}, self.call(history, cookie=owner)[1])
        result = apply(token)[1]
        self.assertEqual(409, apply(token)[0])
        undo = {"undoToken": result["undoToken"], "confirm": True}
        self.assertEqual(200, self.call("/api/renewal-undo", undo, owner)[0])
        self.assertEqual(409, self.call("/api/renewal-undo", undo, owner)[0])
        status, body, _ = self.call(history, cookie=owner)
        self.assertEqual(200, status)
        self.assertEqual({"entries"}, set(body))
        self.assertEqual([("undo", 14, 7), ("apply", 7, 14)],
                         [(e["action"], e["beforeDays"], e["afterDays"]) for e in body["entries"]])
        for e in body["entries"]:
            self.assertEqual({"action", "beforeDays", "afterDays", "at"}, set(e))
            self.assertTrue(e["at"].endswith("+00:00"))
        self.assertEqual(source, self.db.read_bytes())

    def test_history_capped_at_twenty(self):
        self.start()
        owner = self.login("admin")
        # Add an oldest undo followed by over twenty applies so we can verify
        # the distinctive oldest action is dropped rather than returning the first 20.
        token = self.call("/api/renewal-preview?days=14", cookie=owner)[1]["previewToken"]
        applied = self.call("/api/renewal-setting", {"previewToken": token, "confirm": True}, owner)[1]
        self.call("/api/renewal-undo", {"undoToken": applied["undoToken"], "confirm": True}, owner)
        for index in range(21):
            proposed = 14 if index % 2 == 0 else 7
            token = self.call(f"/api/renewal-preview?days={proposed}", cookie=owner)[1]["previewToken"]
            self.assertEqual(200, self.call("/api/renewal-setting", {"previewToken": token, "confirm": True}, owner)[0])
        entries = self.call("/api/renewal-history", cookie=owner)[1]["entries"]
        self.assertEqual(20, len(entries))
        self.assertTrue(all(e["action"] == "apply" for e in entries))
        self.assertEqual([14, 7] * 10, [e["afterDays"] for e in entries])

    def test_history_disabled_in_picker_demo(self):
        self.start(enabled=False)
        self.assertEqual(404, self.call("/api/renewal-history?role=admin")[0])


if __name__ == "__main__":
    unittest.main()
