"""One Tennis synthetic-data demo. Local use only; the role picker is not authentication."""

import argparse
import os
import csv
import hashlib
import io
import json
import re
import secrets
import sqlite3
import tempfile
import time
from collections import Counter
from contextlib import closing
from datetime import date, datetime, timedelta, timezone
from http.cookies import CookieError, SimpleCookie
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from threading import RLock
from urllib.parse import parse_qs, urlsplit

from attendance_xlsx import MIME_TYPE as XLSX_MIME, make_attendance_workbook
from sheet_import import roster_preview, seed_roster


BASE = Path(__file__).resolve().parent
ROLES = {"admin", "coach-a", "coach-b"}
STATUSES = {"pending", "present", "absent", "member_cancel", "coach_cancel", "makeup"}
SESSION_COOKIE = "onetennis_staff_demo"
SESSION_SECONDS = 30 * 60
INVITE_SECONDS = 10 * 60


def database_uri(db, mode):
    if isinstance(db, str) and db.startswith("file:"):
        location = db.partition("?")[0]
    else:
        location = Path(db).resolve().as_uri()
    return f"{location}?mode={mode}"
COACH_ROLES = ("coach-a", "coach-b")
# 원장 답변(2026-12-14): 주1회=4회, 주2회=8회, 주3회=12회. 소진 기간은 5주 이내(잘 지켜지지 않음) → 안내만, 강제 없음.
PASS_PER_WEEKLY = 4
PASS_WINDOW_DAYS = 35
PASS_START_DEFAULT = "2026-12-14"
# 김수현 전달(2026-12-14 13:31): 주1회 20·30·40분, 주2회 20·30분, 주3회 20분.
LESSON_MINUTES = (20, 30, 40)
SCHEMA = """
CREATE TABLE IF NOT EXISTS metadata (key TEXT PRIMARY KEY, value TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS members (
    id TEXT PRIMARY KEY, name TEXT NOT NULL, coach TEXT NOT NULL,
    remaining INTEGER NOT NULL CHECK(remaining >= 0),
    next_renewal TEXT NOT NULL, paid INTEGER NOT NULL CHECK(paid IN (0, 1)),
    lesson_note TEXT NOT NULL DEFAULT '' CHECK(length(lesson_note) <= 120),
    weekly INTEGER NOT NULL DEFAULT 1 CHECK(weekly BETWEEN 1 AND 3),
    pass_start TEXT NOT NULL DEFAULT '',
    lesson_minutes INTEGER NOT NULL DEFAULT 20 CHECK(lesson_minutes IN (20, 30, 40))
);
CREATE TABLE IF NOT EXISTS slots (
    id TEXT PRIMARY KEY, date TEXT NOT NULL, time TEXT NOT NULL,
    duration INTEGER NOT NULL, court TEXT NOT NULL, coach TEXT NOT NULL, title TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS attendance (
    slot_id TEXT REFERENCES slots NOT NULL, member_id TEXT REFERENCES members NOT NULL,
    status TEXT NOT NULL DEFAULT 'pending' CHECK(status IN ('pending','present','absent','member_cancel','coach_cancel','makeup')),
    deducted INTEGER NOT NULL DEFAULT 0 CHECK(deducted IN (0, 1)),
    CHECK(status <> 'pending' OR deducted = 0), PRIMARY KEY(slot_id, member_id)
);
CREATE TABLE IF NOT EXISTS attendance_history (
    id INTEGER PRIMARY KEY, slot_id TEXT NOT NULL, member_id TEXT NOT NULL,
    demo_role TEXT NOT NULL, status_before TEXT NOT NULL, status_after TEXT NOT NULL,
    deducted_before INTEGER NOT NULL, deducted_after INTEGER NOT NULL,
    remaining_after INTEGER NOT NULL, changed_at TEXT NOT NULL,
    FOREIGN KEY(slot_id, member_id) REFERENCES attendance(slot_id, member_id)
);
"""

PASS_HISTORY_SCHEMA = """
CREATE TABLE IF NOT EXISTS pass_history (
    id INTEGER PRIMARY KEY, member_id TEXT NOT NULL REFERENCES members,
    demo_role TEXT NOT NULL, start_date TEXT NOT NULL, weekly INTEGER NOT NULL,
    added INTEGER NOT NULL, remaining_after INTEGER NOT NULL, paid INTEGER NOT NULL,
    changed_at TEXT NOT NULL, lesson_minutes INTEGER NOT NULL DEFAULT 20
)"""

SCHEDULE_SCHEMA = (
    """CREATE TABLE IF NOT EXISTS member_schedules (
        member_id TEXT PRIMARY KEY REFERENCES members(id), schedule TEXT NOT NULL, revision TEXT NOT NULL
    )""",
    """CREATE TABLE IF NOT EXISTS schedule_lessons (
        member_id TEXT NOT NULL, slot_id TEXT NOT NULL, number INTEGER NOT NULL,
        PRIMARY KEY(member_id, slot_id), UNIQUE(member_id, number),
        FOREIGN KEY(slot_id, member_id) REFERENCES attendance(slot_id, member_id)
    )""",
    """CREATE TABLE IF NOT EXISTS schedule_created_slots (
        slot_id TEXT PRIMARY KEY REFERENCES slots(id)
    )""",
    """CREATE TABLE IF NOT EXISTS schedule_requests (
        request_id TEXT PRIMARY KEY, digest TEXT NOT NULL
    )""",
)

# (id, name, coach, remaining, next_renewal, paid, weekly, pass_start, lesson_minutes)
MEMBERS = [
    ("m1", "가상회원 가람", "coach-a", 4, "2026-12-28", 1, 1, "2026-11-23", 40),
    ("m2", "가상회원 나래", "coach-a", 2, "2026-12-18", 0, 2, "2026-11-13", 30),
    ("m3", "가상회원 다온", "coach-b", 5, "2027-01-05", 1, 2, "2026-12-01", 20),
    ("m4", "가상회원 라온", "coach-b", 0, "2026-12-18", 0, 1, "2026-11-02", 20),
    ("m5", "가상회원 마루", "coach-a", 1, "2026-12-21", 1, 3, "2026-11-16", 20),
]
SLOTS = [
    ("s1", "2026-12-14", "18:00", 40, "1코트", "coach-a", "입문 그룹 레슨"),
    ("s2", "2026-12-14", "19:00", 40, "2코트", "coach-b", "저녁 그룹 레슨"),
    ("s3", "2026-12-16", "18:00", 20, "1코트", "coach-a", "개인 레슨"),
    ("s4", "2026-12-16", "19:00", 40, "2코트", "coach-b", "저녁 그룹 레슨"),
]
ENROLLMENTS = [
    ("s1", "m1"), ("s1", "m2"), ("s2", "m3"), ("s2", "m4"),
    ("s3", "m1"), ("s4", "m3"), ("s4", "m4"),
]

PREVIEW_WEEK_START = "2026-12-21"
PREVIEW_WEEK_END = "2026-12-25"
# Patterns are synthetic and separate from saved lessons. One extra Monday
# row intentionally overlaps two resources for the operator to inspect.
WEEKLY_PATTERNS = (
    ("intro", (0, 2), "18:00", 40, "1코트", "coach-a", "입문 그룹 레슨"),
    ("evening", (1, 3, 4), "19:00", 40, "2코트", "coach-b", "저녁 그룹 레슨"),
    ("example", (0,), "18:20", 20, "1코트", "coach-a", "겹침 확인용 가상 레슨"),
)

# 원장 답변 5(이관 범위): 담당 프로, 회원 이름, 레슨 시작일과 주당 횟수(→4/8/12회), 결제 안내 여부. 전화번호는 넣지 않음.
IMPORT_SAMPLE = """id,name,coach,weekly,minutes,pass_start,remaining,paid
csv-new-1,가상 이관회원 하나,coach-a,1,40,2026-12-07,3,Y
csv-new-2,가상 이관회원 둘,coach-b,2,30,2026-11-30,0,N
m1,가상 이관회원 셋,coach-a,3,20,2026-12-01,9,Y
csv-repeat,가상 이관회원 넷,coach-a,1,20,2026-12-14,3,N
csv-repeat,가상 이관회원 다섯,coach-b,2,20,2026-12-14,6,Y
csv-invalid-1,,coach-b,4,25,2027-02-30,-1,예
잘못된번호,가상 이관회원 일곱,coach-z,2,30,2026-12-10,2,N
"""

RENEWAL_REFERENCE = date(2026, 12, 14)
CURRENT_RENEWAL_DAYS = 7
RENEWAL_PREVIEW_SECONDS = 5 * 60


def get_renewal_preview(db, proposed_days, current_days=CURRENT_RENEWAL_DAYS):
    reference = RENEWAL_REFERENCE.isoformat()
    current_end = (RENEWAL_REFERENCE + timedelta(days=current_days)).isoformat()
    proposed_end = (RENEWAL_REFERENCE + timedelta(days=proposed_days)).isoformat()
    uri = database_uri(db, "ro")
    with closing(sqlite3.connect(uri, uri=True, timeout=5)) as conn:
        rows = [
            {"id": member_id, "name": name, "renewalDate": renewal_date}
            for member_id, name, renewal_date in conn.execute(
                "SELECT id,name,next_renewal FROM members WHERE next_renewal BETWEEN ? AND ? "
                "ORDER BY next_renewal,id",
                (reference, max(current_end, proposed_end)),
            )
        ]
    return {
        "referenceDate": reference,
        "current": {"days": current_days,
                    "members": [row for row in rows if row["renewalDate"] <= current_end]},
        "proposed": {"days": proposed_days,
                     "members": [row for row in rows if row["renewalDate"] <= proposed_end]},
    }


# Render Secret File 기본 경로. 파일이 있으면 자동으로 읽고, 없으면 내장 샘플.
DEFAULT_SECRET_ROSTER = "/etc/secrets/roster.csv"


def read_import_file(path):
    raw = Path(path).read_bytes()
    for enc in ("utf-8-sig", "cp949"):
        try:
            return raw.decode(enc)
        except UnicodeDecodeError:
            continue
    raise ValueError("이관 파일 인코딩을 읽지 못했습니다(UTF-8 또는 CP949).")


def looks_identified(path):
    """전화번호 꼴이 남아 있으면 가명 처리 전 파일로 보고 거부한다."""
    try:
        text = read_import_file(path)
    except (OSError, ValueError):
        return False
    return bool(re.search(r"01[016789][-.\s]?\d{3,4}[-.\s]?\d{4}|(?<!\d)1[016789]\d{7,8}(?!\d)", text))


def get_import_preview(db, import_file=None, public=False):
    """import_file이 있으면 원장 시트(가명 사본) 표기를 해석하고, 없으면 내장 가상 샘플을 검사한다.
    public(공개 호스트)이면 자유 메모(특이사항·비고)와 파일 이름은 내보내지 않는다."""
    if import_file:
        result = roster_preview(read_import_file(import_file))
        result["fileName"] = "가명 사본 (Secret File)" if public else Path(import_file).name
        result["public"] = public
        if public:
            for row in result["rows"]:
                row["note"] = ""
        return result
    reader = csv.DictReader(io.StringIO(IMPORT_SAMPLE))
    source = [(reader.line_num, {k: v.strip() for k, v in row.items()}) for row in reader]
    repeated = Counter(row["id"] for _, row in source if row["id"])
    uri = database_uri(db, "ro")
    with closing(sqlite3.connect(uri, uri=True, timeout=5)) as conn:
        existing = {row[0] for row in conn.execute("SELECT id FROM members")}
    summary = dict.fromkeys(("valid", "duplicate", "invalid"), 0)
    rows = []
    for line, row in source:
        member_id = row["id"]
        issues = []
        if not all(row.values()):
            issues.append("required")
        if member_id and not re.fullmatch(r"[A-Za-z0-9_-]{1,32}", member_id):
            issues.append("member_id")
        if row["coach"] and row["coach"] not in COACH_ROLES:
            issues.append("coach")
        if row["weekly"] and row["weekly"] not in {"1", "2", "3"}:
            issues.append("weekly")
        if row["minutes"] and row["minutes"] not in {"20", "30", "40"}:
            issues.append("minutes")
        if row["pass_start"]:
            try:
                parsed = date.fromisoformat(row["pass_start"])
                if parsed.isoformat() != row["pass_start"]:
                    raise ValueError("ISO date required")
            except ValueError:
                issues.append("start_date")
        if row["remaining"] and not re.fullmatch(r"[0-9]+", row["remaining"]):
            issues.append("remaining")
        if row["paid"] and row["paid"].upper() not in {"Y", "N"}:
            issues.append("paid")
        status = "invalid" if issues else "valid"
        if member_id and member_id in existing:
            issues.append("existing_id")
        if repeated[member_id] > 1:
            issues.append("duplicate_id")
        if status == "valid" and issues:
            status = "duplicate"
        summary[status] += 1
        rows.append({"line": line, "id": member_id, "name": row["name"], "status": status, "issues": issues})
    return {"source": "sample", "expectedFile": os.environ.get("ONETENNIS_IMPORT_FILE") or DEFAULT_SECRET_ROSTER,
            "summary": summary, "rows": rows}


def get_week_preview(db):
    first = datetime.fromisoformat(PREVIEW_WEEK_START)
    entries = [
        {"id": f"preview-{pattern}-{day}", "date": (first + timedelta(days=day)).date().isoformat(),
         "time": start, "duration": duration, "court": court, "coach": coach, "title": title}
        for pattern, days, start, duration, court, coach, title in WEEKLY_PATTERNS
        for day in days
    ]
    entries.sort(key=lambda row: (row["date"], row["time"], row["id"]))
    with closing(connect(db)) as conn:
        existing = [
            dict(row) for row in conn.execute(
                "SELECT id,date,time,duration,court,coach FROM slots "
                "WHERE date BETWEEN ? AND ? ORDER BY date,time,id",
                (PREVIEW_WEEK_START, PREVIEW_WEEK_END),
            )
        ]

    def interval(row):
        hour, minute = map(int, row["time"].split(":"))
        start = hour * 60 + minute
        return start, start + row["duration"]

    candidates = [("projection", row) for row in entries] + [("saved", row) for row in existing]
    for entry in entries:
        start, end = interval(entry)
        conflicts = []
        for source, other in candidates:
            if other is entry or entry["date"] != other["date"]:
                continue
            other_start, other_end = interval(other)
            if start < other_end and other_start < end:
                other_details = {"otherId": other["id"], "otherSource": source,
                                 "otherTime": other["time"], "otherDuration": other["duration"],
                                 "otherCourt": other["court"], "otherCoach": other["coach"]}
                conflicts.extend({"resource": resource, **other_details}
                                 for resource in ("court", "coach") if entry[resource] == other[resource])
        entry["conflicts"] = conflicts
    return {"weekStart": PREVIEW_WEEK_START, "weekEnd": PREVIEW_WEEK_END, "entries": entries}


class ApiError(Exception):
    def __init__(self, status, message, *, details=None, code=None):
        super().__init__(message)
        self.status = status
        self.details = details
        self.code = code


def connect(db, *, require_existing=False):
    if require_existing:
        uri = database_uri(db, "rw")
        conn = sqlite3.connect(uri, uri=True, timeout=5)
    elif isinstance(db, str) and db.startswith("file:"):
        conn = sqlite3.connect(db, uri=True, timeout=5)
    else:
        conn = sqlite3.connect(db, timeout=5)
    conn.row_factory = sqlite3.Row
    conn.execute("PRAGMA foreign_keys = ON")
    return conn


def initialize(db, *, require_existing=False):
    path = Path(db)
    if not require_existing:
        path.parent.mkdir(parents=True, exist_ok=True)
    with closing(connect(path, require_existing=require_existing)) as conn, conn:
        conn.execute("BEGIN IMMEDIATE")
        objects = {
            row["name"] for row in conn.execute(
                "SELECT name FROM sqlite_master WHERE name NOT LIKE 'sqlite_%'"
            )
        }
        if not objects and require_existing:
            raise ValueError("기존 영속 DB에 스키마가 없습니다. 명시적 초기화 또는 복원을 확인하세요.")
        if objects:
            marker = conn.execute(
                "SELECT value FROM metadata WHERE key='one_tennis_demo_schema'"
            ).fetchone() if "metadata" in objects else None
            if marker is None or marker[0] != "1":
                raise ValueError("기존 데이터베이스는 원테니스 데모가 아닙니다.")
            columns = {row["name"] for row in conn.execute("PRAGMA table_info(members)")}
            if "lesson_note" not in columns:
                conn.execute("ALTER TABLE members ADD COLUMN lesson_note TEXT NOT NULL DEFAULT '' CHECK(length(lesson_note) <= 120)")
            if "weekly" not in columns:
                conn.execute("ALTER TABLE members ADD COLUMN weekly INTEGER NOT NULL DEFAULT 1 CHECK(weekly BETWEEN 1 AND 3)")
                conn.execute("ALTER TABLE members ADD COLUMN pass_start TEXT NOT NULL DEFAULT ''")
            if "lesson_minutes" not in columns:
                conn.execute("ALTER TABLE members ADD COLUMN lesson_minutes INTEGER NOT NULL DEFAULT 20 CHECK(lesson_minutes IN (20, 30, 40))")
            if "pass_history" in objects and "lesson_minutes" not in {
                row["name"] for row in conn.execute("PRAGMA table_info(pass_history)")}:
                conn.execute("ALTER TABLE pass_history ADD COLUMN lesson_minutes INTEGER NOT NULL DEFAULT 20")
            if "pass_history" not in objects:
                conn.execute(PASS_HISTORY_SCHEMA)
            for statement in SCHEDULE_SCHEMA:
                conn.execute(statement)
            return
        for statement in SCHEMA.split(";"):
            if statement.strip():
                conn.execute(statement)
        conn.execute(PASS_HISTORY_SCHEMA)
        for statement in SCHEDULE_SCHEMA:
            conn.execute(statement)
        conn.execute("INSERT INTO metadata VALUES ('one_tennis_demo_schema', '1')")
        conn.executemany(
            "INSERT INTO members (id,name,coach,remaining,next_renewal,paid,weekly,pass_start,lesson_minutes) VALUES (?,?,?,?,?,?,?,?,?)",
            MEMBERS
        )
        conn.executemany("INSERT INTO slots VALUES (?, ?, ?, ?, ?, ?, ?)", SLOTS)
        conn.executemany(
            "INSERT INTO attendance(slot_id, member_id) VALUES (?, ?)", ENROLLMENTS
        )


def validate_persistent_db(path, *, allow_missing=False):
    if not path.is_absolute():
        raise ValueError("--persistent-db must be an absolute path.")
    if not path.parent.is_dir():
        raise ValueError(f"--persistent-db storage directory is missing: {path.parent}")
    if not path.exists() and not allow_missing:
        raise ValueError(f"--persistent-db database file is missing: {path}")
    try:
        with tempfile.NamedTemporaryFile(prefix=".onetennis-write-check-", dir=path.parent):
            pass
        if path.exists():
            if not path.is_file():
                raise ValueError(f"--persistent-db is not a regular file: {path}")
            with path.open("rb+"):
                pass
    except OSError as error:
        raise ValueError(f"--persistent-db storage is not accessible: {error}") from error


def pass_fields(weekly, pass_start, lesson_minutes=20):
    """Derived pass info: size by weekly frequency and the 5-week use-by date (guidance only)."""
    deadline = None
    if pass_start:
        deadline = (date.fromisoformat(pass_start) + timedelta(days=PASS_WINDOW_DAYS)).isoformat()
    return {"weekly": weekly, "passSize": weekly * PASS_PER_WEEKLY, "lessonMinutes": lesson_minutes,
            "passStart": pass_start or None, "passDeadline": deadline}


def validate_role(role):
    if not isinstance(role, str) or role not in ROLES:
        raise ApiError(400, "데모 역할을 확인해 주세요.")
    return role


def coach_labels(db_or_conn):
    """시범 이관이 남긴 코치 표시 이름({"coach-a": "이승헌 프로"}). 없으면 None."""
    if isinstance(db_or_conn, sqlite3.Connection):
        row = db_or_conn.execute("SELECT value FROM metadata WHERE key='coach_labels'").fetchone()
    else:
        with closing(connect(db_or_conn)) as conn:
            row = conn.execute("SELECT value FROM metadata WHERE key='coach_labels'").fetchone()
    return json.loads(row[0]) if row else None


def effective_schedule_revision(conn, member, now=None):
    row = conn.execute("""SELECT m.id,m.name,m.coach,m.weekly,m.lesson_minutes,s.revision
                          FROM members m LEFT JOIN member_schedules s ON s.member_id=m.id
                          WHERE m.id=?""", (member,)).fetchone()
    if row is None:
        return None
    if now is None:
        now = datetime.now(KST).replace(tzinfo=None)
    lessons = []
    for lesson in conn.execute("""
        SELECT s.id,s.date,s.time,s.duration,s.court,s.coach,a.status,a.deducted,l.number,
               (SELECT count(*) FROM attendance_history h WHERE h.slot_id=s.id AND h.member_id=a.member_id) AS history_count
        FROM attendance a JOIN slots s ON s.id=a.slot_id
        LEFT JOIN schedule_lessons l ON l.slot_id=a.slot_id AND l.member_id=a.member_id
        WHERE a.member_id=? ORDER BY s.id
    """, (member,)):
        values = list(lesson)
        values.append(datetime.fromisoformat(lesson["date"] + "T" + lesson["time"]) <= now)
        lessons.append(values)
    content = json.dumps([list(row), lessons], ensure_ascii=True, separators=(",", ":"))
    return hashlib.sha256(content.encode()).hexdigest()


def make_state(conn, role, *, include_assignment=False):
    show_assignment = include_assignment and role == "admin"
    member_filter = "" if role == "admin" else " WHERE coach = ?"
    params = () if role == "admin" else (role,)
    members = [
        {"id": row["id"], "name": row["name"], "coach": row["coach"],
         "remaining": row["remaining"], "nextRenewal": row["next_renewal"],
         "lessonNote": row["lesson_note"], **pass_fields(row["weekly"], row["pass_start"], row["lesson_minutes"]),
         **({"assignmentEditable": bool(row["assignment_editable"])} if show_assignment else {}),
         **({"paid": bool(row["paid"])} if role == "admin" else {})}
        for row in conn.execute(
            "SELECT id,name,coach,remaining,next_renewal,lesson_note,weekly,pass_start,lesson_minutes"
            + (",paid" if role == "admin" else "")
            + (",NOT EXISTS (SELECT 1 FROM attendance a WHERE a.member_id=members.id) AS assignment_editable"
               if show_assignment else "")
            + " FROM members" + member_filter + " ORDER BY id", params
        )
    ]
    allowed = {member["id"]: member for member in members}
    for member in members:
        schedule = conn.execute("SELECT schedule,revision FROM member_schedules WHERE member_id=?",
                                (member["id"],)).fetchone()
        member["schedule"] = json.loads(schedule["schedule"]) if schedule else None
        member["scheduleRevision"] = effective_schedule_revision(conn, member["id"])
        member["lessons"] = [
            {"number": row["number"], "date": row["date"], "time": row["time"],
             "duration": row["duration"], "court": row["court"], "coach": row["coach"],
             "slotId": row["id"], "status": row["status"]}
            for row in conn.execute("""
                SELECT s.*, a.status, l.number FROM schedule_lessons l
                JOIN slots s ON s.id=l.slot_id
                JOIN attendance a ON a.slot_id=l.slot_id AND a.member_id=l.member_id
                WHERE l.member_id=? AND (?='admin' OR s.coach=?)
                ORDER BY l.number
            """, (member["id"], role, role))
        ]
    slots = []
    for row in conn.execute(
        "SELECT * FROM slots" + member_filter + " ORDER BY date,time,id", params
    ):
        slot = dict(row)
        slot["members"] = [
            {"id": member["id"], "name": member["name"], "status": a["status"],
             "deducted": bool(a["deducted"]), "remaining": member["remaining"]}
            for a in conn.execute(
                "SELECT member_id,status,deducted FROM attendance WHERE slot_id=? ORDER BY member_id",
                (row["id"],)
            )
            if (member := allowed.get(a["member_id"])) is not None
        ]
        slots.append(slot)
    state = {"role": role, "slots": slots, "members": members}
    labels = coach_labels(conn)
    if labels:
        state["coachLabels"] = labels
    if role == "admin":
        state["history"] = [
            {
                "slotId": row["slot_id"],
                "memberId": row["member_id"],
                "beforeStatus": row["status_before"],
                "afterStatus": row["status_after"],
                "beforeDeducted": bool(row["deducted_before"]),
                "afterDeducted": bool(row["deducted_after"]),
                "balanceDelta": row["deducted_before"] - row["deducted_after"],
                "at": row["changed_at"],
            }
            for row in conn.execute("""
                SELECT slot_id, member_id, status_before, status_after,
                       deducted_before, deducted_after, changed_at
                FROM attendance_history
                ORDER BY id DESC LIMIT 20
            """)
        ]
        state["passHistory"] = [
            {"memberId": row["member_id"], "startDate": row["start_date"], "weekly": row["weekly"],
             "lessonMinutes": row["lesson_minutes"], "added": row["added"], "remainingAfter": row["remaining_after"], "paid": bool(row["paid"]),
             "at": row["changed_at"]}
            for row in conn.execute("SELECT * FROM pass_history ORDER BY id DESC LIMIT 20")
        ]
    return state


def get_state(db, role, *, include_assignment=False):
    validate_role(role)
    with closing(connect(db)) as conn, conn:
        conn.execute("BEGIN")
        return make_state(conn, role, include_assignment=include_assignment)


def parse_export_range(query):
    """Return a bounded, inclusive lesson-date range."""
    message = "시작일과 종료일을 YYYY-MM-DD 형식으로 지정해 주세요."
    try:
        params = parse_qs(query, keep_blank_values=True, max_num_fields=2, strict_parsing=True)
        if set(params) != {"start", "end"} or any(
            len(values) != 1 or not re.fullmatch(r"[0-9]{4}-[0-9]{2}-[0-9]{2}", values[0])
            for values in params.values()
        ):
            raise ValueError
        start, end = (date.fromisoformat(params[key][0]) for key in ("start", "end"))
    except ValueError:
        raise ApiError(400, message) from None
    if end < start:
        raise ApiError(400, "종료일은 시작일과 같거나 뒤여야 합니다. 날짜 순서를 확인해 주세요.")
    if (end - start).days >= 31:
        raise ApiError(400, "시작일부터 종료일까지 최대 31일을 선택해 주세요.")
    return start.isoformat(), end.isoformat()


def attendance_export_preview(db, query):
    """Preview current attendance; no payments, notes, balances, or change history."""
    start, end = parse_export_range(query)
    with closing(sqlite3.connect(database_uri(db, "ro"), uri=True)) as conn:
        conn.row_factory = sqlite3.Row
        rows = [
            {**dict(row), "deducted": bool(row["deducted"])}
            for row in conn.execute("""
                SELECT s.date, s.time, s.court, s.coach, m.name AS memberName,
                       a.status, a.deducted
                FROM slots s
                JOIN attendance a ON a.slot_id = s.id
                JOIN members m ON m.id = a.member_id
                WHERE s.date BETWEEN ? AND ?
                ORDER BY s.date, s.time, s.court, s.id, m.id
            """, (start, end))
        ]
    return {"start": start, "end": end, "rowCount": len(rows), "rows": rows}


STALE_ATTENDANCE = "다른 화면에서 이 출결이 먼저 바뀌었습니다. 새로 불러온 값을 확인한 뒤 다시 저장해 주세요."


def parse_expected_attendance(data):
    """Optional snapshot of what the saver saw; None when the client sent none."""
    if "expected" not in data:
        return None
    expected = data["expected"]
    if (not isinstance(expected, dict) or set(expected) != {"status", "deducted"}
            or expected["status"] not in STATUSES or type(expected["deducted"]) is not bool):
        raise ApiError(400, "저장 전 출결 상태를 확인할 수 없습니다. 화면을 새로 불러와 주세요.")
    return expected["status"], int(expected["deducted"])


def parse_attendance(data):
    if not isinstance(data, dict) or set(data) - {"expected"} != {"slotId", "memberId", "status", "deducted"}:
        raise ApiError(400, "수업, 회원, 출결 상태, 차감 여부가 필요합니다.")
    slot, member, status, deducted = (data[k] for k in ("slotId", "memberId", "status", "deducted"))
    if any(not isinstance(value, str) or not re.fullmatch(r"[A-Za-z0-9_-]{1,32}", value)
           for value in (slot, member)):
        raise ApiError(400, "수업 또는 회원 번호가 올바르지 않습니다.")
    if not isinstance(status, str) or status not in STATUSES or type(deducted) is not bool:
        raise ApiError(400, "출결 상태 또는 차감 여부가 올바르지 않습니다.")
    if status == "pending" and deducted:
        raise ApiError(400, "미입력 상태에서는 횟수를 차감할 수 없습니다.")
    return slot, member, status, int(deducted)


def save_attendance(db, role, data, *, include_assignment=False):
    validate_role(role)
    slot, member, status, deducted = parse_attendance(data)
    expected = parse_expected_attendance(data)
    with closing(connect(db)) as conn, conn:
        conn.execute("BEGIN IMMEDIATE")
        record = conn.execute("""
            SELECT a.status, a.deducted, s.coach AS slot_coach, m.coach AS member_coach, m.remaining
            FROM attendance a JOIN slots s ON s.id=a.slot_id JOIN members m ON m.id=a.member_id
            WHERE a.slot_id=? AND a.member_id=?
        """, (slot, member)).fetchone()
        if record is None or (
            role != "admin" and (role != record["slot_coach"] or role != record["member_coach"])
        ):
            raise ApiError(404, "수정할 수 있는 수업·회원 기록이 없습니다.")
        if expected is not None and expected != (record["status"], record["deducted"]):
            raise ApiError(409, STALE_ATTENDANCE)
        remaining = record["remaining"] + record["deducted"] - deducted
        if remaining < 0:
            raise ApiError(409, "잔여 횟수가 없어 차감할 수 없습니다.")
        if (record["status"], record["deducted"]) != (status, deducted):
            conn.execute("UPDATE members SET remaining=? WHERE id=?", (remaining, member))
            conn.execute(
                "UPDATE attendance SET status=?, deducted=? WHERE slot_id=? AND member_id=?",
                (status, deducted, slot, member)
            )
            conn.execute("""
                INSERT INTO attendance_history
                (slot_id,member_id,demo_role,status_before,status_after,
                 deducted_before,deducted_after,remaining_after,changed_at)
                VALUES (?,?,?,?,?,?,?,?,?)
            """, (slot, member, role, record["status"], status, record["deducted"],
                  deducted, remaining, datetime.now(timezone.utc).isoformat()))
        return make_state(conn, role, include_assignment=include_assignment)


STALE_NOTE = "다른 화면에서 이 메모가 먼저 바뀌었습니다. 현재 저장된 메모를 확인한 뒤 다시 저장해 주세요."


def save_member_note(db, role, data, *, include_assignment=False):
    validate_role(role)
    if not isinstance(data, dict) or set(data) - {"expected"} != {"memberId", "lessonNote"}:
        raise ApiError(400, "회원 번호와 레슨 메모가 필요합니다.")
    member, note = data["memberId"], data["lessonNote"]
    expected = data.get("expected")
    if "expected" in data and not isinstance(expected, str):
        raise ApiError(400, "편집 전 메모를 확인할 수 없습니다. 화면을 새로 불러와 주세요.")
    if not isinstance(member, str) or not re.fullmatch(r"[A-Za-z0-9_-]{1,32}", member):
        raise ApiError(400, "회원 번호가 올바르지 않습니다.")
    if not isinstance(note, str):
        raise ApiError(400, "레슨 메모는 글자로 입력해 주세요.")
    note = note.strip()
    if len(note) > 120:
        raise ApiError(400, "레슨 메모는 120자까지 입력할 수 있습니다.")
    if re.search(r"[\x00-\x08\x0B\x0C\x0E-\x1F\uD800-\uDFFF]", note):
        raise ApiError(400, "메모에서 사용할 수 없는 문자가 있습니다.")
    with closing(connect(db)) as conn, conn:
        conn.execute("BEGIN IMMEDIATE")
        record = conn.execute("SELECT coach, lesson_note FROM members WHERE id=?", (member,)).fetchone()
        if record is None or (role != "admin" and role != record["coach"]):
            raise ApiError(404, "수정할 수 있는 회원이 없습니다.")
        if expected is not None and expected != (record["lesson_note"] or ""):
            raise ApiError(409, STALE_NOTE)
        conn.execute("UPDATE members SET lesson_note=? WHERE id=?", (note, member))
        return make_state(conn, role, include_assignment=include_assignment)


def save_member_pass(db, role, data, *, include_assignment=False):
    """Operator starts a new pass: adds sessions, records the start date, weekly frequency, payment state."""
    validate_role(role)
    if role != "admin":
        raise ApiError(403, "운영자만 수강권을 시작할 수 있습니다.")
    if not isinstance(data, dict) or set(data) != {"memberId", "startDate", "weekly", "minutes", "added", "paid"}:
        raise ApiError(400, "회원 번호, 시작일, 주당 횟수, 레슨 시간, 추가 횟수, 결제 여부가 필요합니다.")
    member, start, weekly, minutes, added, paid = (
        data[k] for k in ("memberId", "startDate", "weekly", "minutes", "added", "paid"))
    if not isinstance(member, str) or not re.fullmatch(r"[A-Za-z0-9_-]{1,32}", member):
        raise ApiError(400, "회원 번호가 올바르지 않습니다.")
    try:
        if not isinstance(start, str) or date.fromisoformat(start).isoformat() != start:
            raise ValueError
    except ValueError:
        raise ApiError(400, "시작일을 YYYY-MM-DD 형식으로 입력해 주세요.") from None
    if type(weekly) is not int or not 1 <= weekly <= 3:
        raise ApiError(400, "주당 횟수는 1~3회 중에서 고르세요.")
    if type(minutes) is not int or minutes not in LESSON_MINUTES:
        raise ApiError(400, "레슨 시간은 20·30·40분 중에서 고르세요.")
    if type(added) is not int or not 0 <= added <= 3 * PASS_PER_WEEKLY:
        raise ApiError(400, f"추가 횟수는 0~{3 * PASS_PER_WEEKLY}회 사이여야 합니다.")
    if type(paid) is not bool:
        raise ApiError(400, "결제 여부를 확인해 주세요.")
    deadline = (date.fromisoformat(start) + timedelta(days=PASS_WINDOW_DAYS)).isoformat()
    with closing(connect(db)) as conn, conn:
        conn.execute("BEGIN IMMEDIATE")
        record = conn.execute("SELECT remaining FROM members WHERE id=?", (member,)).fetchone()
        if record is None:
            raise ApiError(404, "가상 회원을 찾을 수 없습니다.")
        remaining = record["remaining"] + added
        conn.execute("UPDATE members SET remaining=?, weekly=?, lesson_minutes=?, pass_start=?, paid=?, next_renewal=? "
                     "WHERE id=?", (remaining, weekly, minutes, start, int(paid), deadline, member))
        conn.execute("""
            INSERT INTO pass_history (member_id,demo_role,start_date,weekly,lesson_minutes,added,remaining_after,paid,changed_at)
            VALUES (?,?,?,?,?,?,?,?,?)
        """, (member, role, start, weekly, minutes, added, remaining, int(paid), datetime.now(timezone.utc).isoformat()))
        return make_state(conn, role, include_assignment=include_assignment)


def save_member_assignment(db, role, data, *, include_assignment=False, on_reassignment=None):
    if not include_assignment:
        raise ApiError(404, "페이지 또는 API를 찾을 수 없습니다.")
    if role != "admin":
        raise ApiError(403, "운영자만 담당 코치를 변경할 수 있습니다.")
    if not isinstance(data, dict) or set(data) != {"memberId", "coach"}:
        raise ApiError(400, "회원 번호와 담당 코치가 필요합니다.")
    member, coach = data["memberId"], data["coach"]
    if not isinstance(member, str) or not re.fullmatch(r"[A-Za-z0-9_-]{1,32}", member):
        raise ApiError(400, "회원 번호가 올바르지 않습니다.")
    if coach not in COACH_ROLES:
        raise ApiError(400, "담당 코치를 확인해 주세요.")
    previous = None
    with closing(connect(db)) as conn, conn:
        conn.execute("BEGIN IMMEDIATE")
        record = conn.execute("SELECT coach FROM members WHERE id=?", (member,)).fetchone()
        if record is None:
            raise ApiError(404, "가상 회원을 찾을 수 없습니다.")
        if record["coach"] != coach:
            if conn.execute("SELECT 1 FROM attendance WHERE member_id=? LIMIT 1", (member,)).fetchone():
                raise ApiError(409, "편성된 수업이 있어 담당 코치를 변경할 수 없습니다.")
            conn.execute("UPDATE members SET coach=? WHERE id=?", (coach, member))
            previous = record["coach"]
        state = make_state(conn, role, include_assignment=True)
    if previous is not None and on_reassignment:
        on_reassignment(member, previous, coach)
    return state


KST = timezone(timedelta(hours=9))


def parse_member_schedule(data, *, save):
    required = {"memberId", "name", "coach", "startDate", "weekly", "minutes", "court",
                "days", "expectedRevision"} | ({"requestId"} if save else set())
    if not isinstance(data, dict) or not required <= data.keys() or set(data) - required - {"groupSlots", "totalSessions"}:
        raise ApiError(400, "일정 요청 형식을 확인해 주세요.")
    member, name, coach = data["memberId"], data["name"], data["coach"]
    if not isinstance(member, str) or not re.fullmatch(r"[A-Za-z0-9_-]{1,32}", member):
        raise ApiError(400, "회원 번호가 올바르지 않습니다.")
    if not isinstance(name, str) or not name.strip() or len(name.strip()) > 120 or re.search(r"[\x00-\x1f\uD800-\uDFFF]", name):
        raise ApiError(400, "회원 이름을 확인해 주세요.")
    if not isinstance(coach, str) or coach not in COACH_ROLES:
        raise ApiError(400, "담당 코치를 확인해 주세요.")
    start = data["startDate"]
    try:
        if not isinstance(start, str) or not re.fullmatch(r"\d{4}-\d{2}-\d{2}", start) or date.fromisoformat(start).isoformat() != start:
            raise ValueError
    except ValueError:
        raise ApiError(400, "시작일을 YYYY-MM-DD 형식으로 입력해 주세요.") from None
    weekly, minutes = data["weekly"], data["minutes"]
    if type(weekly) is not int or weekly not in (1, 2, 3) or type(minutes) is not int or minutes not in LESSON_MINUTES:
        raise ApiError(400, "주당 횟수와 레슨 시간을 확인해 주세요.")
    total = data.get("totalSessions", weekly * 4)
    if type(total) is not int or total not in (4, 8, 12):
        raise ApiError(400, "총 수업 횟수는 4, 8, 12회 중 하나여야 합니다.")
    if data["court"] not in ("1코트", "2코트"):
        raise ApiError(400, "코트를 확인해 주세요.")
    days = data["days"]
    if not isinstance(days, list) or len(days) != weekly:
        raise ApiError(400, "주당 횟수만큼 요일을 선택해 주세요.")
    seen = set()
    for day in days:
        if (not isinstance(day, dict) or set(day) != {"weekday", "time"}
                or type(day["weekday"]) is not int or not 0 <= day["weekday"] <= 6
                or day["weekday"] in seen or not isinstance(day["time"], str)
                or not re.fullmatch(r"(?:[01][0-9]|2[0-3]):[0-5][0-9]", day["time"])):
            raise ApiError(400, "중복되지 않는 요일과 시간을 확인해 주세요.")
        hour, minute = map(int, day["time"].split(":"))
        if hour * 60 + minute + minutes > 24 * 60:
            raise ApiError(400, "수업은 자정을 넘을 수 없습니다.")
        seen.add(day["weekday"])
    groups = data.get("groupSlots", {})
    if not isinstance(groups, dict):
        raise ApiError(400, "그룹 수업 선택을 확인해 주세요.")
    for day, slot in groups.items():
        try:
            if not isinstance(day, str) or not re.fullmatch(r"\d{4}-\d{2}-\d{2}", day) or date.fromisoformat(day).isoformat() != day:
                raise ValueError
        except ValueError:
            raise ApiError(400, "그룹 수업 날짜를 확인해 주세요.") from None
        if not isinstance(slot, str) or not re.fullmatch(r"[A-Za-z0-9_-]{1,32}", slot):
            raise ApiError(400, "그룹 수업 번호를 확인해 주세요.")
    revision = data["expectedRevision"]
    if revision is not None and (not isinstance(revision, str) or not 1 <= len(revision) <= 128):
        raise ApiError(400, "일정 버전을 확인해 주세요.")
    if save and (not isinstance(data["requestId"], str) or not re.fullmatch(r"[A-Za-z0-9_-]{1,128}", data["requestId"])):
        raise ApiError(400, "요청 번호를 확인해 주세요.")
    return {"startDate": start, "court": data["court"], "days": sorted(days, key=lambda x: x["weekday"]),
            "weekly": weekly, "minutes": minutes, "totalSessions": total, "groupSlots": groups}


def schedule_plan(conn, data, schedule):
    member = data["memberId"]
    old = conn.execute("SELECT coach FROM members WHERE id=?", (member,)).fetchone()
    now = datetime.now(KST).replace(tzinfo=None)
    revision = effective_schedule_revision(conn, member, now)
    if data["expectedRevision"] != revision:
        raise ApiError(409, "일정이 변경되었습니다. 다시 불러와 주세요.", code="STALE_SCHEDULE")
    managed = list(conn.execute("""
        SELECT s.*, a.status, l.number,
               EXISTS(SELECT 1 FROM attendance_history h WHERE h.slot_id=s.id AND h.member_id=l.member_id) AS has_history
        FROM schedule_lessons l JOIN slots s ON s.id=l.slot_id
        JOIN attendance a ON a.slot_id=l.slot_id AND a.member_id=l.member_id
        WHERE l.member_id=? ORDER BY l.number
    """, (member,)))
    protected, removable = [], []
    for row in managed:
        start = datetime.fromisoformat(row["date"] + "T" + row["time"])
        (protected if row["status"] != "pending" or row["has_history"] or start <= now else removable).append(row)
    if old and old["coach"] != data["coach"]:
        removable_ids = {row["id"] for row in removable}
        if any(row["id"] not in removable_ids for row in conn.execute(
                """SELECT s.id FROM attendance a JOIN slots s ON s.id=a.slot_id
                   WHERE a.member_id=? AND s.coach<>?""", (member, data["coach"]))):
            raise ApiError(409, "편성된 수업이 있어 담당 코치를 변경할 수 없습니다.")
    if len(protected) > schedule["totalSessions"]:
        raise ApiError(409, "보존해야 하는 수업이 선택한 총 횟수보다 많습니다.")
    def occurrence(row, preserved):
        return {"number": row["number"], "date": row["date"], "time": row["time"],
                "duration": row["duration"], "court": row["court"], "coach": row["coach"],
                "slotId": row["id"], "preserved": preserved}
    occurrences = [occurrence(row, True) for row in protected]
    removed = [occurrence(row, False) for row in removable]
    used_dates = {row["date"] for row in protected}
    day_times = {day["weekday"]: day["time"] for day in schedule["days"]}
    cursor = date.fromisoformat(schedule["startDate"])
    if managed:
        cursor = max(cursor, now.date())
    try:
        while len(occurrences) < schedule["totalSessions"]:
            day = cursor.isoformat()
            clock = day_times.get(cursor.weekday())
            if clock and day not in used_dates and (not managed or datetime.fromisoformat(day + "T" + clock) > now):
                entry = {"number": 0, "date": day, "time": clock, "duration": schedule["minutes"],
                         "court": schedule["court"], "coach": data["coach"], "preserved": False}
                if day in schedule["groupSlots"]:
                    entry["slotId"] = schedule["groupSlots"][day]
                occurrences.append(entry)
            cursor += timedelta(days=1)
    except OverflowError:
        raise ApiError(400, "선택한 시작일 이후에 일정을 만들 수 없습니다.") from None
    added = [row for row in occurrences if not row["preserved"]]
    protected_groups = {row["date"]: row["id"] for row in protected}
    for day, slot in schedule["groupSlots"].items():
        if day in protected_groups and slot != protected_groups[day]:
            raise ApiError(409, f"{day} 보존된 수업을 변경할 수 없습니다.")
    if set(schedule["groupSlots"]) - {row["date"] for row in occurrences}:
        raise ApiError(400, "그룹 선택 날짜가 새 일정에 없습니다.")
    conflicts = []
    removable_ids = {row["id"] for row in removable}
    for entry in added:
        target = entry.get("slotId")
        if target:
            slot = conn.execute("SELECT * FROM slots WHERE id=?", (target,)).fetchone()
            if (not slot or "그룹" not in slot["title"] or any(
                    slot[k] != entry[k] for k in ("date", "time", "duration", "court", "coach"))):
                raise ApiError(409, f"{entry['date']} {entry['time']} 선택한 그룹 수업이 일치하지 않습니다.")
        start = int(entry["time"][:2]) * 60 + int(entry["time"][3:])
        for slot in conn.execute("""
            SELECT s.*, EXISTS(SELECT 1 FROM attendance a WHERE a.slot_id=s.id AND a.member_id=?) AS enrolled,
                   (SELECT count(*) FROM attendance a WHERE a.slot_id=s.id) AS member_count,
                   EXISTS(SELECT 1 FROM schedule_created_slots c WHERE c.slot_id=s.id) AS created
            FROM slots s WHERE s.date=?
        """, (member, entry["date"])):
            if slot["id"] in removable_ids and slot["created"] and slot["member_count"] == 1 and slot["id"] != target:
                continue
            other = int(slot["time"][:2]) * 60 + int(slot["time"][3:])
            if start >= other + slot["duration"] or other >= start + entry["duration"]:
                continue
            if slot["id"] == target:
                # Re-enrolling an already enrolled, unmanaged member is not a new group join.
                if slot["enrolled"] and slot["id"] not in removable_ids:
                    conflicts.append({"date": entry["date"], "time": entry["time"], "slotId": slot["id"], "reasons": ["member"]})
                continue
            reasons = [key for key in ("coach", "court") if slot[key] == entry[key]]
            if slot["enrolled"] and slot["id"] not in removable_ids:
                reasons.append("member")
            if reasons:
                conflicts.append({"date": entry["date"], "time": entry["time"], "slotId": slot["id"], "reasons": reasons})
    occurrences.sort(key=lambda row: (row["date"], row["time"], row["number"]))
    for number, row in enumerate(occurrences, 1):
        row["number"] = number
    return {"occurrences": occurrences, "conflicts": conflicts,
            "changes": {"removed": removed, "added": added}, "revision": revision}


def member_schedule_preview(db, role, data, *, include_assignment=False):
    if role != "admin":
        raise ApiError(403, "운영자만 회원 일정을 관리할 수 있습니다.")
    schedule = parse_member_schedule(data, save=False)
    with closing(connect(db)) as conn, conn:
        conn.execute("BEGIN")
        return schedule_plan(conn, data, schedule)


def save_member_schedule(db, role, data, *, include_assignment=False):
    if role != "admin":
        raise ApiError(403, "운영자만 회원 일정을 관리할 수 있습니다.")
    schedule = parse_member_schedule(data, save=True)
    digest = hashlib.sha256(json.dumps(data, sort_keys=True, ensure_ascii=True, separators=(",", ":")).encode()).hexdigest()
    with closing(connect(db)) as conn, conn:
        conn.execute("BEGIN IMMEDIATE")
        previous = conn.execute("SELECT digest FROM schedule_requests WHERE request_id=?", (data["requestId"],)).fetchone()
        if previous:
            if previous["digest"] != digest:
                raise ApiError(409, "이미 사용한 요청 번호입니다.")
            return make_state(conn, role, include_assignment=include_assignment)
        plan = schedule_plan(conn, data, schedule)
        if plan["conflicts"]:
            first = plan["conflicts"][0]
            raise ApiError(409, f"{first['date']} {first['time']} 수업이 겹칩니다.", details=plan["conflicts"])
        member = data["memberId"]
        conn.execute("""INSERT INTO members(id,name,coach,remaining,next_renewal,paid,weekly,lesson_minutes)
                        VALUES(?,?,?,0,'',0,?,?)
                        ON CONFLICT(id) DO UPDATE SET name=excluded.name,coach=excluded.coach,
                            weekly=excluded.weekly,lesson_minutes=excluded.lesson_minutes""",
                     (member, data["name"].strip(), data["coach"], schedule["weekly"], schedule["minutes"]))
        for row in plan["changes"]["removed"]:
            slot = row["slotId"]
            conn.execute("DELETE FROM schedule_lessons WHERE member_id=? AND slot_id=?", (member, slot))
            conn.execute("DELETE FROM attendance WHERE member_id=? AND slot_id=?", (member, slot))
            if conn.execute("SELECT 1 FROM schedule_created_slots WHERE slot_id=?", (slot,)).fetchone() and not conn.execute(
                    "SELECT 1 FROM attendance WHERE slot_id=?", (slot,)).fetchone():
                conn.execute("DELETE FROM schedule_created_slots WHERE slot_id=?", (slot,))
                conn.execute("DELETE FROM slots WHERE id=?", (slot,))
        conn.execute("UPDATE schedule_lessons SET number=-number WHERE member_id=?", (member,))
        for row in plan["occurrences"]:
            if row["preserved"]:
                conn.execute("UPDATE schedule_lessons SET number=? WHERE member_id=? AND slot_id=?",
                             (row["number"], member, row["slotId"]))
        for row in plan["changes"]["added"]:
            slot = row.get("slotId")
            if not slot:
                slot = secrets.token_hex(16)
                conn.execute("INSERT INTO slots VALUES (?,?,?,?,?,?,?)",
                             (slot, row["date"], row["time"], row["duration"], row["court"], row["coach"], "개인 레슨"))
                conn.execute("INSERT INTO schedule_created_slots VALUES (?)", (slot,))
            conn.execute("INSERT INTO attendance(slot_id,member_id) VALUES (?,?)", (slot, member))
            conn.execute("INSERT INTO schedule_lessons VALUES (?,?,?)", (member, slot, row["number"]))
        conn.execute("""INSERT INTO member_schedules VALUES (?,?,?)
                        ON CONFLICT(member_id) DO UPDATE SET schedule=excluded.schedule,revision=excluded.revision""",
                     (member, json.dumps(schedule, ensure_ascii=False), secrets.token_urlsafe(24)))
        conn.execute("INSERT INTO schedule_requests VALUES (?,?)", (data["requestId"], digest))
        return make_state(conn, role, include_assignment=include_assignment)


class StaffDemo:
    """Process-local synthetic codes and sessions; never use for actual staff accounts."""

    QUICK_CODES = {"admin": "admin-demo", "coach-a": "coach-a-demo", "coach-b": "coach-b-demo"}

    def __init__(self, *, lifetime=SESSION_SECONDS, clock=time.monotonic, quick_codes=False):
        # quick_codes: local rehearsal convenience only. Codes are fixed, reusable and
        # published to the sign-in screen so the operator can click through roles quickly.
        self.quick_codes = quick_codes
        self.codes = (dict(self.QUICK_CODES) if quick_codes
                      else {role: secrets.token_urlsafe(24) for role in sorted(ROLES)})
        self.sessions = {}
        self.lifetime = lifetime
        self.clock = clock
        self.lock = RLock()
        self.invites = {}
        self.audit = []
        self.renewal_days = CURRENT_RENEWAL_DAYS
        self.renewal_revision = 0
        self.renewal_previews = {}
        self.renewal_undo = None
        self.renewal_history = []
        # Fixed rehearsal codes never expire on their own; only an explicit operator invite/revoke changes them.
        if not quick_codes:
            for role in COACH_ROLES:
                self.invites[role] = self.expiry()

    def expiry(self):
        at = datetime.now(timezone.utc) + timedelta(seconds=INVITE_SECONDS)
        return self.clock() + INVITE_SECONDS, at.isoformat()

    def renewal_owner(self, session):
        if self.role_for(session) != "admin":
            raise ApiError(403, "운영자만 재등록 표시를 관리할 수 있습니다.")

    def renewal_setting(self, session):
        with self.lock:
            self.renewal_owner(session)
            return self.renewal_snapshot()

    def renewal_due(self, db, session):
        with self.lock:
            self.renewal_owner(session)
            window = get_renewal_preview(db, self.renewal_days, self.renewal_days)
            return {"referenceDate": window["referenceDate"], **window["current"]}

    def get_renewal_history(self, session):
        with self.lock:
            self.renewal_owner(session)
            return {"entries": list(self.renewal_history)}

    def record_renewal_change(self, action, before, after):
        self.renewal_history.insert(0, {
            "action": action,
            "beforeDays": before,
            "afterDays": after,
            "at": datetime.now(timezone.utc).isoformat(),
        })
        del self.renewal_history[20:]

    def renewal_snapshot(self):
        return {"days": self.renewal_days, "undoToken": self.renewal_undo[0] if self.renewal_undo else None}

    def renewal_preview(self, db, session, days):
        with self.lock:
            self.renewal_owner(session)
            preview = get_renewal_preview(db, days, self.renewal_days)
            now = self.clock()
            self.renewal_previews = {
                token: entry for token, entry in self.renewal_previews.items()
                if entry[3] > now and entry[1] == self.renewal_revision
            }
            if len(self.renewal_previews) >= 64:
                self.renewal_previews.pop(next(iter(self.renewal_previews)))
            token = secrets.token_urlsafe(32)
            self.renewal_previews[token] = (session, self.renewal_revision, days, now + RENEWAL_PREVIEW_SECONDS)
            return {**preview, "previewToken": token}

    def apply_renewal(self, session, data):
        with self.lock:
            self.renewal_owner(session)
            if not isinstance(data, dict) or set(data) - {"previewToken", "confirm"} or data.get("confirm") is not True:
                raise ApiError(400, "미리보기 확인 후 변경을 승인해 주세요.")
            token = data.get("previewToken")
            if token is not None and (not isinstance(token, str) or len(token) > 128):
                raise ApiError(400, "미리보기 요청 형식을 확인해 주세요.")
            entry = self.renewal_previews.get(token)
            if (entry is None or entry[0] != session or entry[1] != self.renewal_revision
                    or self.clock() >= entry[3]):
                raise ApiError(409, "미리보기가 만료되었거나 사용할 수 없습니다. 다시 미리 보세요.")
            self.renewal_previews.pop(token)
            if entry[2] != self.renewal_days:
                self.record_renewal_change("apply", self.renewal_days, entry[2])
                self.renewal_undo = (secrets.token_urlsafe(32), self.renewal_days)
                self.renewal_days = entry[2]
                self.renewal_revision += 1
                self.renewal_previews.clear()
            return self.renewal_snapshot()

    def undo_renewal(self, session, data):
        with self.lock:
            self.renewal_owner(session)
            if not isinstance(data, dict) or set(data) - {"undoToken", "confirm"} or data.get("confirm") is not True:
                raise ApiError(400, "되돌리려면 변경을 승인해 주세요.")
            token = data.get("undoToken")
            if token is not None and (not isinstance(token, str) or len(token) > 128):
                raise ApiError(400, "되돌리기 요청 형식을 확인해 주세요.")
            if not self.renewal_undo or token != self.renewal_undo[0]:
                raise ApiError(409, "되돌릴 수 있는 최신 변경이 없습니다. 현재 설정을 다시 확인해 주세요.")
            self.record_renewal_change("undo", self.renewal_days, self.renewal_undo[1])
            self.renewal_days = self.renewal_undo[1]
            self.renewal_undo = None
            self.renewal_revision += 1
            self.renewal_previews.clear()
            return self.renewal_snapshot()

    def invalidate_sessions(self, role):
        for token, (session_role, _) in list(self.sessions.items()):
            if session_role == role:
                del self.sessions[token]

    def record(self, action, **fields):
        with self.lock:
            self.audit.insert(0, {"action": action, "actorRole": "admin", "at": datetime.now(timezone.utc).isoformat(), **fields})
            del self.audit[20:]

    def record_reassignment(self, member, before, after):
        self.record("reassignment", memberId=member, fromCoach=before, toCoach=after)

    def access_state(self):
        with self.lock:
            now = self.clock()
            coaches = []
            for role in COACH_ROLES:
                pending = self.invites.get(role)
                active = any(session_role == role and until > now for session_role, until in self.sessions.values())
                invited = pending is not None and role in self.codes and pending[0] > now
                coaches.append({
                    "role": role, "status": "invited" if invited else "active" if active else "inactive",
                    "expiresAt": pending[1] if invited else None,
                })
            return {"coaches": coaches, "audit": list(self.audit)}

    def staff_mutation(self, action, data):
        if not isinstance(data, dict) or set(data) != {"role"} or data["role"] not in COACH_ROLES:
            raise ApiError(400, "대상 코치를 선택해 주세요.")
        role = data["role"]
        with self.lock:
            before = next(c["status"] for c in self.access_state()["coaches"] if c["role"] == role)
            if action == "invite":
                if self.quick_codes:
                    # Fixed rehearsal code stays fixed: invite only (re)publishes it, no expiry.
                    code = self.codes[role] = self.QUICK_CODES[role]
                    self.invites.pop(role, None)
                    self.record("invite", role=role, beforeStatus=before, afterStatus="invited")
                    return {**self.access_state(), "invitation": {"role": role, "code": code, "expiresAt": None}}
                code = self.codes[role] = secrets.token_urlsafe(24)
                self.invites[role] = self.expiry()
                self.record("invite", role=role, beforeStatus=before, afterStatus="invited")
                return {**self.access_state(),
                        "invitation": {"role": role, "code": code, "expiresAt": self.invites[role][1]}}
            if self.quick_codes:
                self.codes[role] = self.QUICK_CODES[role]
            else:
                self.codes.pop(role, None)
            self.invites.pop(role, None)
            self.invalidate_sessions(role)
            if before != "inactive":
                self.record("revoke", role=role, beforeStatus=before, afterStatus="inactive")
            return self.access_state()

    def login(self, data):
        if not isinstance(data, dict) or set(data) != {"role", "code"}:
            raise ApiError(400, "데모 역할과 접속 코드가 필요합니다.")
        role, code = data["role"], data["code"]
        if not isinstance(role, str) or role not in ROLES or not isinstance(code, str) or len(code) > 128:
            raise ApiError(400, "데모 역할과 접속 코드를 확인해 주세요.")
        code = code.strip()
        with self.lock:
            expected = self.codes.get(role)
            pending = self.invites.get(role)
            if pending and self.clock() >= pending[0]:
                self.invites.pop(role, None)
                self.codes.pop(role, None)
                expected = None
            if not expected or not secrets.compare_digest(expected.encode("ascii"), code.encode("utf-8", errors="replace")):
                raise ApiError(401, "데모 접속 코드가 올바르지 않거나 이미 사용되었습니다.")
            if not self.quick_codes:
                del self.codes[role]
            self.invites.pop(role, None)
            self.invalidate_sessions(role)
            token = secrets.token_urlsafe(32)
            self.sessions[token] = (role, self.clock() + self.lifetime)
            return role, token

    def published_codes(self):
        if not self.quick_codes:
            raise ApiError(404, "체험 코드 자동 입력이 꺼져 있습니다.")
        with self.lock:
            return {"codes": dict(self.codes)}

    def role_for(self, token):
        with self.lock:
            session = self.sessions.get(token)
            if session is not None:
                role, expires = session
                if self.clock() < expires:
                    return role
                self.sessions.pop(token, None)
        raise ApiError(401, "직원 로그인 체험에 접속해 주세요.")

    def logout(self, token):
        with self.lock:
            self.sessions.pop(token, None)
            self.renewal_previews = {k: v for k, v in self.renewal_previews.items() if v[0] != token}


def make_handler(db, web_dir=None, *, staff_demo=None, public_host=None, import_file=None):
    web_dir = Path(web_dir) if web_dir is not None else BASE / "web"
    static_paths = {
        "/": ("index.html", "text/html; charset=utf-8"),
        "/app.js": ("app.js", "text/javascript; charset=utf-8"),
        "/styles.css": ("styles.css", "text/css; charset=utf-8"),
    }

    class Handler(BaseHTTPRequestHandler):
        def send_body(self, status, mime, body, cookie=None, *, filename=None):
            self.send_response(status)
            self.send_header("Content-Type", mime)
            self.send_header("Content-Length", str(len(body)))
            self.send_header("Cache-Control", "no-store")
            if filename is not None:
                self.send_header("Content-Disposition", f'attachment; filename="{filename}"')
            self.send_header("X-Content-Type-Options", "nosniff")
            if cookie is not None:
                self.send_header("Set-Cookie", cookie)
            self.send_header("Content-Security-Policy", "default-src 'self'; img-src 'self' data:; object-src 'none'; base-uri 'none'; frame-ancestors 'none'")
            self.end_headers()
            self.wfile.write(body)

        def json_reply(self, status, data, cookie=None):
            self.send_body(status, "application/json; charset=utf-8",
                           json.dumps(data, ensure_ascii=False).encode("utf-8"), cookie)

        def session_token(self):
            jar = SimpleCookie()
            raw = self.headers.get("Cookie", "")
            if len(raw) > 4096:
                return None
            try:
                jar.load(raw)
            except CookieError:
                return None
            value = jar.get(SESSION_COOKIE)
            return value.value if value and re.fullmatch(r"[A-Za-z0-9_-]{43}", value.value) else None

        def session_cookie(self, token):
            return (f"{SESSION_COOKIE}={token}; HttpOnly; SameSite=Strict; Path=/; "
                    + ("Secure; " if public_host else "")
                    + f"Max-Age={staff_demo.lifetime if token else 0}")

        def get_role(self, query):
            if staff_demo is not None:
                return staff_demo.role_for(self.session_token())
            try:
                params = parse_qs(query, keep_blank_values=True, max_num_fields=8)
            except ValueError:
                raise ApiError(400, "주소 형식을 확인해 주세요.") from None
            values = params.get("role", [])
            if len(values) != 1:
                raise ApiError(400, "데모 역할을 하나 지정해 주세요.")
            return validate_role(values[0])

        def get_json(self, max_length=8192):
            if self.headers.get_content_type() != "application/json":
                raise ApiError(415, "JSON 형식으로 보내 주세요.")
            try:
                length = int(self.headers.get("Content-Length", "0"))
            except ValueError:
                raise ApiError(400, "요청 길이가 올바르지 않습니다.") from None
            if not 1 <= length <= max_length:
                raise ApiError(413 if length > max_length else 400, "요청 길이가 올바르지 않습니다.")
            try:
                return json.loads(self.rfile.read(length))
            except (ValueError, UnicodeError, RecursionError):
                raise ApiError(400, "요청 내용을 읽을 수 없습니다.") from None

        def setup(self):
            super().setup()
            self.connection.settimeout(10)

        def log_request(self, code="-", size="-"):
            if staff_demo is None:
                super().log_request(code, size)
            else:
                self.log_message("Staff demo request -> %s", code)

        def process_request_method(self, method):
            parsed = urlsplit(self.path)
            try:
                allowed_hosts = {
                    f"127.0.0.1:{self.server.server_port}", f"localhost:{self.server.server_port}",
                    "127.0.0.1", "localhost",
                }
                if public_host:
                    allowed_hosts.add(public_host)
                if self.headers.get("Host") not in allowed_hosts:
                    raise ApiError(400, "로컬 데모 주소로 접속해 주세요.")
                auth_route = parsed.path in {"/api/login", "/api/session", "/api/logout"}
                staff_route = parsed.path in {"/api/staff-access", "/api/staff-invite",
                                              "/api/staff-revoke", "/api/renewal-setting", "/api/renewal-undo"}
                writers = {"/api/attendance": save_attendance, "/api/member-note": save_member_note,
                           "/api/member-pass": save_member_pass,
                           "/api/member-schedule-preview": member_schedule_preview,
                           "/api/member-schedule": save_member_schedule}
                if staff_demo is not None:
                    writers["/api/member-assignment"] = save_member_assignment
                write_route = parsed.path in writers
                include_assignment = staff_demo is not None
                if staff_demo is not None and not public_host and self.server.server_address[0] != "127.0.0.1":
                    raise ApiError(400, "직원 로그인 체험은 이 컴퓨터에서만 사용할 수 있습니다.")
                if method == "POST" and (write_route or (auth_route or staff_route) and staff_demo is not None):
                    origin = self.headers.get("Origin")
                    allowed_origins = {
                        f"http://127.0.0.1:{self.server.server_port}",
                        f"http://localhost:{self.server.server_port}",
                    }
                    if public_host:
                        allowed_origins.add(f"https://{public_host}")
                    if origin and origin not in allowed_origins:
                        raise ApiError(403, "다른 사이트에서 데모를 변경할 수 없습니다.")
                if method == "GET" and parsed.path in static_paths:
                    filename, mime = static_paths[parsed.path]
                    try:
                        body = (web_dir / filename).read_bytes()
                    except FileNotFoundError:
                        raise ApiError(404, "화면 파일을 찾을 수 없습니다.") from None
                    self.send_body(200, mime, body)
                    return
                if staff_demo is not None and method == "POST" and parsed.path == "/api/login":
                    role, token = staff_demo.login(self.get_json(1024))
                    self.json_reply(200, get_state(db, role, include_assignment=include_assignment),
                                    self.session_cookie(token))
                    return
                if staff_demo is not None and method == "POST" and parsed.path == "/api/logout":
                    if self.get_json(1024) != {}:
                        raise ApiError(400, "로그아웃 요청 형식을 확인해 주세요.")
                    staff_demo.logout(self.session_token())
                    self.json_reply(200, {"ok": True}, self.session_cookie(""))
                    return
                if staff_demo is not None and method == "GET" and parsed.path in {
                    "/api/attendance-export-preview", "/api/attendance-export.xlsx",
                }:
                    if self.get_role(parsed.query) != "admin":
                        raise ApiError(403, "운영자만 출결 내보내기를 사용할 수 있습니다.")
                    report = attendance_export_preview(db, parsed.query)
                    if parsed.path.endswith(".xlsx"):
                        filename = f"onetennis-attendance_{report['start']}_{report['end']}.xlsx"
                        self.send_body(200, XLSX_MIME, make_attendance_workbook(report["rows"]), filename=filename)
                    else:
                        self.json_reply(200, report)
                    return
                if staff_demo is not None and method == "GET" and parsed.path == "/api/week-preview":
                    if self.get_role(parsed.query) != "admin":
                        raise ApiError(403, "운영자만 다음 주 시간표를 미리 볼 수 있습니다.")
                    self.json_reply(200, get_week_preview(db))
                    return
                if staff_demo is not None and method == "GET" and parsed.path == "/api/import-preview":
                    if self.get_role(parsed.query) != "admin":
                        raise ApiError(403, "운영자만 시트 이관을 미리 볼 수 있습니다.")
                    try:
                        self.json_reply(200, get_import_preview(db, import_file, public=bool(public_host)))
                    except (OSError, ValueError) as exc:
                        raise ApiError(500, f"이관 파일을 읽지 못했습니다: {exc}") from exc
                    return
                if staff_demo is not None and method == "GET" and parsed.path == "/api/renewal-preview":
                    if self.get_role(parsed.query) != "admin":
                        raise ApiError(403, "운영자만 재등록 표시를 미리 볼 수 있습니다.")
                    try:
                        params = parse_qs(parsed.query, keep_blank_values=True, max_num_fields=2,
                                          strict_parsing=True)
                    except ValueError:
                        params = {}
                    if set(params) != {"days"} or params["days"] not in (["7"], ["14"]):
                        raise ApiError(400, "조회 기간은 7일 또는 14일 중 하나를 지정해 주세요.")
                    self.json_reply(200, staff_demo.renewal_preview(db, self.session_token(), int(params["days"][0])))
                    return
                if staff_demo is not None and method == "GET" and parsed.path == "/api/renewal-due":
                    self.json_reply(200, staff_demo.renewal_due(db, self.session_token()))
                    return
                if staff_demo is not None and method == "GET" and parsed.path == "/api/renewal-history":
                    self.json_reply(200, staff_demo.get_renewal_history(self.session_token()))
                    return
                if staff_demo is not None and parsed.path == "/api/renewal-setting" and method in {"GET", "POST"}:
                    session = self.session_token()
                    staff_demo.renewal_owner(session)
                    reply = (staff_demo.renewal_setting(session) if method == "GET"
                             else staff_demo.apply_renewal(session, self.get_json(1024)))
                    self.json_reply(200, reply)
                    return
                if staff_demo is not None and method == "POST" and parsed.path == "/api/renewal-undo":
                    session = self.session_token()
                    staff_demo.renewal_owner(session)
                    self.json_reply(200, staff_demo.undo_renewal(session, self.get_json(1024)))
                    return
                if staff_demo is not None and (
                    method == "GET" and parsed.path == "/api/staff-access" or
                    method == "POST" and parsed.path in {"/api/staff-invite", "/api/staff-revoke"}
                ):
                    if self.get_role(parsed.query) != "admin":
                        raise ApiError(403, "운영자만 직원 접속을 관리할 수 있습니다.")
                    if method == "GET":
                        reply = staff_demo.access_state()
                    else:
                        action = "invite" if parsed.path == "/api/staff-invite" else "revoke"
                        reply = staff_demo.staff_mutation(action, self.get_json(1024))
                    self.json_reply(200, reply)
                    return
                if method == "GET" and (parsed.path == "/api/state" or
                                        staff_demo is not None and parsed.path == "/api/session"):
                    reply = get_state(db, self.get_role(parsed.query), include_assignment=include_assignment)
                elif method == "POST" and write_route:
                    role = self.get_role(parsed.query)
                    if parsed.path == "/api/member-assignment" and role != "admin":
                        raise ApiError(403, "운영자만 담당 코치를 변경할 수 있습니다.")
                    payload = self.get_json()
                    if parsed.path == "/api/member-assignment":
                        with staff_demo.lock:
                            reply = save_member_assignment(db, role, payload, include_assignment=True,
                                                           on_reassignment=staff_demo.record_reassignment)
                    else:
                        reply = writers[parsed.path](db, role, payload, include_assignment=include_assignment)
                else:
                    raise ApiError(404, "페이지 또는 API를 찾을 수 없습니다.")
                self.json_reply(200, reply)
            except ApiError as error:
                body = {"error": str(error)}
                if error.code:
                    body["code"] = error.code
                if error.details is not None:
                    body["conflicts"] = error.details
                if error.status == 401 and staff_demo is not None and method == "GET" and parsed.path == "/api/session":
                    if staff_demo.quick_codes:
                        body["quickCodes"] = staff_demo.published_codes()["codes"]
                    labels = coach_labels(db)
                    if labels:
                        body["coachLabels"] = labels
                self.json_reply(error.status, body)
            except sqlite3.Error as error:
                self.log_error("Database failure: %s", type(error).__name__)
                self.json_reply(503, {"error": "데이터를 처리하지 못했습니다. 잠시 후 다시 시도해 주세요."})
            except ValueError:
                self.json_reply(400, {"error": "요청 주소를 확인해 주세요."})

        def do_GET(self):
            self.process_request_method("GET")

        def do_POST(self):
            self.process_request_method("POST")

    return Handler


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--port", type=int, default=8000)
    storage = parser.add_mutually_exclusive_group()
    storage.add_argument("--db", type=Path, default=BASE / "instance" / "demo.sqlite3")
    storage.add_argument("--persistent-db", type=Path,
                         help="Use an existing DB on mounted persistent storage; a missing or inaccessible path is fatal.")
    storage.add_argument("--initialize-persistent-db", type=Path,
                         help="Explicitly create a synthetic fixture DB on mounted storage; staging initialization only.")
    parser.add_argument("--staff-demo", action="store_true",
                        help="Enable a loopback-only staff sign-in rehearsal with synthetic data.")
    parser.add_argument("--quick-codes", action="store_true",
                        help="With --staff-demo: fixed, reusable codes that the sign-in screen fills in automatically (local rehearsal only).")
    parser.add_argument("--public-host",
                        default=(os.environ.get("ONETENNIS_PUBLIC_HOST") or os.environ.get("RENDER_EXTERNAL_HOSTNAME")
                                 or None),
                        help="Hosted trial: public hostname (e.g. onetennis-demo.onrender.com). Binds 0.0.0.0, "
                             "accepts that Host/Origin over https, marks the cookie Secure. Synthetic data only.")
    parser.add_argument("--import-file", type=Path,
                        default=Path(os.environ.get("ONETENNIS_IMPORT_FILE") or DEFAULT_SECRET_ROSTER),
                        help="With --staff-demo: a DE-IDENTIFIED roster CSV (회원NN·시간·재등록일·결제방식, no phone numbers) "
                             "to interpret in the import preview. Read-only. Also via ONETENNIS_IMPORT_FILE "
                             "(e.g. a Render Secret File); on a public host free-text notes are not served.")
    args = parser.parse_args()
    if args.initialize_persistent_db:
        try:
            validate_persistent_db(args.initialize_persistent_db, allow_missing=True)
        except ValueError as error:
            parser.error(str(error))
        if args.initialize_persistent_db.exists():
            parser.error(f"--initialize-persistent-db refuses to overwrite: {args.initialize_persistent_db}")
        initialize(args.initialize_persistent_db)
        print(f"가상 스테이징 DB를 명시적으로 초기화했습니다: {args.initialize_persistent_db}", flush=True)
        return
    if args.quick_codes and not args.staff_demo:
        parser.error("--quick-codes requires --staff-demo")
    if args.import_file and not args.staff_demo:
        parser.error("--import-file requires --staff-demo")
    if args.import_file and not args.import_file.is_file():
        if str(args.import_file) == str(Path(os.environ.get("ONETENNIS_IMPORT_FILE") or DEFAULT_SECRET_ROSTER)):
            print(f"이관 미리보기 파일 없음 → 내장 가상 샘플 사용: {args.import_file}", flush=True)
            args.import_file = None
        else:
            parser.error(f"--import-file not found: {args.import_file}")
    if args.import_file and looks_identified(args.import_file):
        parser.error("--import-file refused: it looks like it still contains phone numbers (run 마스킹.py first)")
    db_path = args.persistent_db or args.db
    if args.persistent_db:
        try:
            validate_persistent_db(args.persistent_db)
        except ValueError as error:
            parser.error(str(error))
        initialize(db_path, require_existing=True)
        runtime_db = database_uri(db_path, "rw")
    else:
        initialize(db_path)
        runtime_db = db_path
    if args.import_file:
        seeded = seed_roster(db_path, read_import_file(args.import_file))
        if seeded.get("skipped"):
            print("가명 명단은 이미 DB에 있음" + ("" if seeded.get("same") else " (다른 명단, 덮어쓰지 않음)"), flush=True)
        else:
            print(f"가명 명단을 체험판 DB에 넣음: 회원 {seeded['members']}명(최근 재등록 {seeded['active']}명), "
                  f"이번 주 수업 {seeded['slots']}건, 등록 {seeded['enrollments']}건", flush=True)
    staff_demo = StaffDemo(quick_codes=args.quick_codes) if args.staff_demo else None
    args.public_host = ((args.public_host or "").strip() or os.environ.get("ONETENNIS_PUBLIC_HOST")
                        or os.environ.get("RENDER_EXTERNAL_HOSTNAME") or "").strip() or None
    bind = os.environ.get("ONETENNIS_BIND") or ("0.0.0.0" if args.public_host else "127.0.0.1")
    with ThreadingHTTPServer((bind, args.port), make_handler(runtime_db, staff_demo=staff_demo,
                                                             public_host=args.public_host,
                                                             import_file=args.import_file)) as server:
        if args.public_host:
            print(f"원테니스 공개 체험 서버: https://{args.public_host} (가상 데이터 전용)", flush=True)
        print(f"원테니스 로컬 데모: http://127.0.0.1:{server.server_port}", flush=True)
        if args.import_file:
            print(f"이관 미리보기 파일(읽기 전용): {args.import_file}", flush=True)
        if staff_demo is not None:
            print("가상 로그인용 " + ("고정 접속 코드 (자동 입력, 재사용 가능)" if args.quick_codes else "1회 접속 코드")
                  + " (실제 직원 계정이 아닙니다):", flush=True)
            for role, code in staff_demo.codes.items():
                print(f"  {role}: {code}", flush=True)
        try:
            server.serve_forever()
        except KeyboardInterrupt:
            pass


if __name__ == "__main__":
    main()
