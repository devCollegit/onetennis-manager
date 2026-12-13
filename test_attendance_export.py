"""Integration regression tests for the owner-only export preview."""
import threading
import unittest
from contextlib import closing
from tempfile import TemporaryDirectory
from pathlib import Path
from http.server import ThreadingHTTPServer
from http.client import HTTPConnection
import json
from io import BytesIO
from xml.etree import ElementTree
from zipfile import ZipFile

from attendance_xlsx import HEADERS, MIME_TYPE, NS, make_attendance_workbook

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

    def test_group_correction_is_reflected_in_new_workbook_only(self):
        self.start()
        coach = self.login("coach-a")
        owner = self.login("admin")
        query = "?start=2026-12-14&end=2026-12-14"
        xlsx = "/api/attendance-export.xlsx" + query
        ns = {"m": NS}

        def save(member, status, deducted):
            code, state, _ = self.call("/api/attendance", cookie=coach, body={
                "slotId": "s1", "memberId": member, "status": status, "deducted": deducted,
            })
            self.assertEqual(code, 200)
            members = next(slot for slot in state["slots"] if slot["id"] == "s1")["members"]
            return {m["id"]: (m["status"], m["deducted"], m["remaining"]) for m in members}

        def workbook():
            with closing(HTTPConnection("127.0.0.1", self.server.server_port, timeout=3)) as client:
                client.request("GET", xlsx, headers={"Cookie": owner})
                response = client.getresponse()
                self.assertEqual(response.status, 200)
                self.assertEqual(response.getheader("Content-Type"), MIME_TYPE)
                return response.read()

        def group_rows(book):
            with ZipFile(BytesIO(book)) as archive:
                sheet = ElementTree.fromstring(archive.read("xl/worksheets/sheet1.xml"))
            rows = sheet.findall("m:sheetData/m:row", ns)[1:3]
            return {row[4].find(".//m:t", ns).text:
                    (row[5].find(".//m:t", ns).text, int(row[6].find("m:v", ns).text))
                    for row in rows}

        save("m1", "present", True)
        group = save("m2", "absent", False)
        self.assertEqual(group["m1"], ("present", True, 3))
        self.assertEqual(group["m2"], ("absent", False, 2))
        original = workbook()

        group = save("m1", "present", False)
        self.assertEqual(group["m1"], ("present", False, 4))
        self.assertEqual(group["m2"], ("absent", False, 2))
        snapshot = self.db.read_bytes()
        self.assertEqual(self.call(PATH + query, cookie=coach)[0], 403)
        self.assertEqual(self.call(xlsx, cookie=coach)[0], 403)
        status, preview, _ = self.call(PATH + query, cookie=owner)
        self.assertEqual(status, 200)
        self.assertEqual({r["memberName"]: (r["status"], r["deducted"]) for r in preview["rows"][:2]},
                         {"가상회원 가람": ("present", False), "가상회원 나래": ("absent", False)})
        corrected = workbook()
        self.assertEqual(group_rows(original), {"가상회원 가람": ("출석", 1), "가상회원 나래": ("결석", 0)})
        self.assertEqual(group_rows(corrected), {"가상회원 가람": ("출석", 0), "가상회원 나래": ("결석", 0)})
        self.assertEqual(self.db.read_bytes(), snapshot)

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

    def test_reversed_range_explains_order_not_maximum(self):
        self.start()
        owner = self.login("admin")
        for path in [PATH, "/api/attendance-export.xlsx"]:
            status, body, _ = self.call(path + "?start=2026-12-16&end=2026-12-14", cookie=owner)
            self.assertEqual(status, 400, path)
            self.assertIn("종료일은 시작일과 같거나 뒤여야", body["error"], path)
            self.assertNotIn("31일", body["error"], path)
        status, body, _ = self.call(PATH + "?start=2026-12-01&end=2027-01-01", cookie=owner)
        self.assertEqual(status, 400)
        self.assertIn("최대 31일", body["error"])
        status, report, _ = self.call(PATH + "?start=2026-12-14&end=2026-12-14", cookie=owner)
        self.assertEqual((status, report["rowCount"]), (200, 4))  # same-day range is inclusive

    def test_xlsx_attachment_reuses_preview_scope_and_date_filter(self):
        self.start()
        path = "/api/attendance-export.xlsx"
        self.assertEqual(self.call(path + DATES)[0], 401)
        self.assertEqual(self.call(path + DATES, cookie=self.login("coach-a"))[0], 403)
        owner = self.login("admin")
        self.assertEqual(self.call(path + "?start=2026-02-30&end=2026-03-02", cookie=owner)[0], 400)
        self.assertEqual(self.call(path + DATES, cookie=owner, body={})[0], 404)
        before = self.db.read_bytes()
        with closing(HTTPConnection("127.0.0.1", self.server.server_port, timeout=3)) as client:
            client.request("GET", path + DATES, headers={"Cookie": owner})
            res = client.getresponse()
            self.assertEqual(res.status, 200)
            self.assertEqual(res.getheader("Content-Type"), MIME_TYPE)
            self.assertEqual(res.getheader("Cache-Control"), "no-store")
            self.assertEqual(res.getheader("Content-Disposition"),
                             'attachment; filename="onetennis-attendance_2026-12-14_2026-12-16.xlsx"')
            book = res.read()
        self.assertEqual(before, self.db.read_bytes())
        with ZipFile(BytesIO(book)) as zf:
            self.assertIsNone(zf.testzip())
            sheet = ElementTree.fromstring(zf.read("xl/worksheets/sheet1.xml"))
        ns = {"m": NS}
        rows = sheet.findall("m:sheetData/m:row", ns)
        self.assertEqual(len(rows), 8)
        self.assertEqual(tuple(c.text for c in rows[0].findall(".//m:t", ns)), HEADERS)
        self.assertEqual(sheet.find("m:autoFilter", ns).get("ref"), "A1:G8")
        self.assertEqual(sheet.find(".//m:pane", ns).get("topLeftCell"), "A2")
        self.assertEqual(rows[1][-1].find("m:v", ns).text, "0")

    def test_empty_workbook_and_text_are_literal(self):
        ns = {"m": NS}
        with ZipFile(BytesIO(make_attendance_workbook([]))) as zf:
            sheet = ElementTree.fromstring(zf.read("xl/worksheets/sheet1.xml"))
        self.assertEqual(len(sheet.findall("m:sheetData/m:row", ns)), 1)
        row = dict(date="2026-12-14", time="18:00", court="1코트", coach="coach-a",
                   memberName="=가상 회원 & <이름>", status="present", deducted=True)
        with ZipFile(BytesIO(make_attendance_workbook([row]))) as zf:
            sheet = ElementTree.fromstring(zf.read("xl/worksheets/sheet1.xml"))
        literal = sheet.find(".//m:c[@r='E2']", ns)
        self.assertEqual(literal.get("t"), "inlineStr")
        self.assertEqual(literal.find(".//m:t", ns).text, row["memberName"])
        self.assertIsNone(sheet.find(".//m:f", ns))
