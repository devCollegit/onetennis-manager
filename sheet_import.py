"""원장 스프레드시트(회원명단 탭) 표기를 해석한다. 읽기 전용, 저장하지 않는다.

실제 시트 열: 등록일 | 이름 | 시간 | 연락처 | 재등록일 | 결제방식 | 특이사항 | 비고
- 시간 예: "월수-오후6:40", "수-오후7:00", "화목-오전10:20", "월수금 오후 7:00"
- 날짜 예: "2026-11-03", "2026.11.3", "26/11/03", 엑셀 일련번호 46085
- 연락처는 읽지 않고 버린다(이관 범위 밖).
"""
import csv
import io
import re
from datetime import date, timedelta

DAY_CHARS = "월화수목금토일"
NAME_KEYS = ("이름", "성명", "회원명", "회원")
TIME_KEYS = ("시간", "레슨시간", "요일")
START_KEYS = ("등록일", "시작일", "레슨시작")
RENEWAL_KEYS = ("재등록일", "갱신일", "다음결제")
PAYMENT_KEYS = ("결제방식", "결제", "납부")
NOTE_KEYS = ("특이사항", "비고", "메모")
DROP_KEYS = ("연락처", "전화", "휴대", "핸드폰")

_TIME_RE = re.compile(r"(오전|오후|낮|저녁|아침)?\s*(\d{1,2})(?::(\d{2}))?\s*(?:시)?\s*(\d{2})?\s*분?")
_SERIAL_RE = re.compile(r"^\d{5}(?:\.0+)?$")
_MONTH_DAY_RE = re.compile(r"^(\d{1,2})/(\d{1,2})\b")


def _find(header, keys, exclude=()):
    for i, h in enumerate(header):
        compact = re.sub(r"\s", "", h)
        if any(k in compact for k in keys) and not any(x in compact for x in exclude):
            return i
    return None


def _guess_date_column(header, rows, taken):
    """머리글이 '....'처럼 비어 있는 열 중 날짜가 절반 이상이면 등록일로 본다."""
    for i, h in enumerate(header):
        if i in taken or re.search(r"[가-힣A-Za-z]", h):
            continue
        values = [r[i].strip() for r in rows if i < len(r) and r[i].strip()]
        if values and sum(1 for v in values if parse_date(v)) * 2 >= len(values):
            return i
    return None


def _cell(row, i):
    return (row[i] if i is not None and i < len(row) else "").strip()


def parse_days(text):
    """'월수' -> ['월','수']; 요일 글자가 아닌 것이 섞여도 요일만 뽑는다."""
    seen = []
    text = text.replace("요일", "")
    for ch in text:
        if ch in DAY_CHARS and ch not in seen:
            seen.append(ch)
    return seen


def parse_time(text):
    """'오후6:40' -> '18:40', '오전10:20' -> '10:20', '19:00' -> '19:00'. 실패 시 None."""
    m = _TIME_RE.search(text)
    if not m or not m.group(2):
        return None
    meridiem, hour, minute, minute2 = m.group(1), int(m.group(2)), m.group(3), m.group(4)
    minute = int(minute or minute2 or 0)
    if hour > 23 or minute > 59:
        return None
    if meridiem in ("오후", "저녁") and hour < 12:
        hour += 12
    elif meridiem in ("오전", "아침") and hour == 12:
        hour = 0
    elif meridiem is None and hour <= 7:
        # 레슨장은 아침 7시 전엔 열지 않으므로 '6:40'은 저녁으로 본다
        hour += 12
    return "%02d:%02d" % (hour, minute)


def parse_slot(text):
    """'월수-오후6:40' -> (['월','수'], '18:40')."""
    if not text:
        return [], None
    day_part, _, time_part = text.partition("-") if "-" in text else (text, "", text)
    days = parse_days(day_part) or parse_days(text)
    # 요일 글자를 지운 나머지에서 시각을 읽는다
    rest = re.sub(r"[%s]" % DAY_CHARS, " ", time_part if time_part else text)
    return days, parse_time(rest)


def parse_date(text):
    text = text.strip()
    if not text:
        return None
    if _SERIAL_RE.match(text):
        return (date(1899, 12, 30) + timedelta(days=int(float(text)))).isoformat()
    m = re.fullmatch(r"(\d{2,4})[./-](\d{1,2})[./-](\d{1,2})\.?", text)
    if not m:
        return None
    y, mo, d = (int(x) for x in m.groups())
    if y < 100:
        y += 2000
    try:
        return date(y, mo, d).isoformat()
    except ValueError:
        return None


def month_day_only(text):
    """'11/28(1/4)'처럼 연도 없는 날짜 표기인지."""
    return bool(_MONTH_DAY_RE.match(text.strip()))


def parse_roster(text):
    """CSV 본문 -> {'columns': {...}, 'rows': [...]}. 각 행은 issues 목록을 가진다."""
    data = list(csv.reader(io.StringIO(text)))
    if not data:
        return {"columns": {}, "rows": []}
    header, body = data[0], data[1:]
    col = {
        "name": _find(header, NAME_KEYS), "slot": _find(header, TIME_KEYS),
        "start": _find(header, START_KEYS, exclude=("재등록", "갱신")),
        "renewal": _find(header, RENEWAL_KEYS), "payment": _find(header, PAYMENT_KEYS),
    }
    if col["start"] is None:
        col["start"] = _guess_date_column(header, body, {v for v in col.values() if v is not None})
    note_cols = [i for i, h in enumerate(header) if any(k in h for k in NOTE_KEYS)]
    rows = []
    for line, raw in enumerate(body, start=2):
        name = _cell(raw, col["name"])
        slot_text = _cell(raw, col["slot"])
        start_text, renewal_text = _cell(raw, col["start"]), _cell(raw, col["renewal"])
        payment = _cell(raw, col["payment"])
        if not any((name, slot_text, start_text, renewal_text, payment)):
            continue
        days, time = parse_slot(slot_text)
        coupon = "쿠폰" in slot_text
        issues = []
        if not name:
            issues.append("name_missing")
        if not slot_text:
            issues.append("slot_missing")
        elif coupon:
            issues.append("coupon")
        elif not days:
            issues.append("slot_format")
        elif not time:
            issues.append("time_missing")
        start = parse_date(start_text)
        if start_text and not start:
            issues.append("start_no_year" if month_day_only(start_text) else "start_date")
        renewal = parse_date(renewal_text)
        if renewal_text and not renewal:
            issues.append("renewal_no_year" if month_day_only(renewal_text) else "renewal_date")
        if not payment:
            issues.append("payment_missing")
        rows.append({
            "line": line, "name": name, "slotText": slot_text, "days": days, "time": time,
            "weekly": (len(days) or None) if not coupon else None, "coupon": coupon,
            "start": start, "startText": start_text, "renewal": renewal, "renewalText": renewal_text, "payment": payment,
            "paid": "Y" if payment else "N",
            "note": " / ".join(n for n in (_cell(raw, i) for i in note_cols) if n),
            "issues": issues,
        })
    return {"columns": {k: (header[v] if v is not None else None) for k, v in col.items()}, "rows": rows}


# 이관은 막지 않지만 원장 확인이 필요한 표기
SOFT_ISSUES = {"payment_missing", "time_missing", "coupon", "start_no_year", "renewal_no_year"}


def roster_preview(text):
    """미리보기 응답. 이름이 같은 행은 duplicate(재등록 이력), 해석 실패는 invalid, 나머지는 valid.
    SOFT_ISSUES는 상태를 바꾸지 않고 사유만 남긴다."""
    parsed = parse_roster(text)
    rows = parsed["rows"]
    names = {}
    for r in rows:
        if r["name"]:
            names[r["name"]] = names.get(r["name"], 0) + 1
    summary = {"valid": 0, "duplicate": 0, "invalid": 0}
    weekly = {"1": 0, "2": 0, "3": 0, "other": 0}
    for r in rows:
        blocking = [i for i in r["issues"] if i not in SOFT_ISSUES]
        if r["name"] and names[r["name"]] > 1:
            r["issues"].append("duplicate_name")
        status = "invalid" if blocking else ("duplicate" if "duplicate_name" in r["issues"] else "valid")
        r["status"] = status
        summary[status] += 1
        if status != "invalid":
            weekly[str(r["weekly"]) if r["weekly"] in (1, 2, 3) else "other"] += 1
    return {"source": "file", "columns": parsed["columns"], "summary": summary, "weekly": weekly, "rows": rows}


# ---------------------------------------------------------------------------
# 가명 명단을 체험판 DB에 넣기 (원장이 화면에서 보고 빠진 점을 알려주기 위한 시범 이관)
# 기준: 같은 이름은 최근 재등록일 행만, 주n회→4·8·12회권, 만료=재등록일+35일(원장 답변),
#       잔여 횟수는 시트에 없으므로 전체 횟수로 두고 메모에 '잔여 미확인' 표시.
# ---------------------------------------------------------------------------
import hashlib
import json
import sqlite3

DAY_ORDER = ["월", "화", "수", "목", "금"]


def week_dates(today=None):
    """오늘(KST)이 속한 주의 월~금. 주말이면 다음 주 월요일부터(시범 주간이 과거가 되지 않게)."""
    from datetime import datetime, timedelta, timezone
    today = today or datetime.now(timezone(timedelta(hours=9))).date()
    monday = today - timedelta(days=today.weekday())
    if today.weekday() >= 5:
        monday += timedelta(days=7)
    return {label: (monday + timedelta(days=i)).isoformat() for i, label in enumerate(DAY_ORDER)}
PASS_PER_WEEKLY, PASS_WINDOW_DAYS, LESSON_MINUTES = 4, 35, 20
# 시트는 2022년부터의 누적 기록이라, 수강권 2회분(70일) 안에 재등록한 회원만 이번 주 수업에 올린다.
ACTIVE_WINDOW_DAYS = 70


def active_since(week):
    from datetime import date, timedelta
    return (date.fromisoformat(week["월"]) - timedelta(days=ACTIVE_WINDOW_DAYS)).isoformat()
# 시트 주인(담당 프로) 표시 이름. 회원 이름과 달리 원장이 밝힌 직원 이름이라 화면에 그대로 쓴다.
SEED_COACH_LABELS = {"coach-a": "이승헌 프로"}


def roster_members(text):
    """이름별 최근 행 하나. 반환 행은 roster_preview 행에 'history' 수(다른 행 개수)를 더한 것."""
    latest = {}
    for row in roster_preview(text)["rows"]:
        if not row["name"]:
            continue
        key = (row["renewal"] or "", row["start"] or "", row["line"])
        cur = latest.get(row["name"])
        if cur is None or key > cur[0]:
            latest[row["name"]] = (key, row, (cur[2] if cur else 0) + 1)
        else:
            latest[row["name"]] = (cur[0], cur[1], cur[2] + 1)
    out = []
    for name, (_, row, count) in latest.items():
        row = dict(row)
        row["history"] = count - 1
        out.append(row)
    out.sort(key=lambda r: r["line"])
    return out


class RosterSeedRefused(RuntimeError):
    """첫 이관을 안전하게 할 수 없는 DB."""


def seed_roster(db, text, coach="coach-a", today=None):
    """DB에 가명 명단을 넣는다. 이미 같은 명단이 들어 있으면 건너뛴다. 반환: 요약 dict."""
    digest = hashlib.sha256(text.encode("utf-8")).hexdigest()[:16]
    conn = sqlite3.connect(db)
    conn.row_factory = sqlite3.Row
    try:
        with conn:
            conn.execute("BEGIN IMMEDIATE")
            marker = conn.execute("SELECT value FROM metadata WHERE key='roster_seed'").fetchone()
            if marker is not None:
                return {"skipped": True, "same": marker[0] == digest}
            # #12: 반복 일정이 이미 저장된 DB는 첫 이관 대상이 아니다. 아무것도 바꾸지 않고 중단.
            existing = conn.execute("SELECT name FROM sqlite_master WHERE type='table'").fetchall()
            tables = {row[0] for row in existing}
            busy = [t for t in ("member_schedules", "schedule_lessons", "schedule_created_slots", "schedule_requests")
                    if t in tables and conn.execute(f"SELECT 1 FROM {t} LIMIT 1").fetchone()]
            if busy:
                raise RosterSeedRefused(
                    "이 DB에는 반복 일정 기록이 이미 있어 명단을 넣지 않았습니다(" + ", ".join(busy)
                    + "). 빈 이관 대상 DB를 새로 지정해 주세요.")
            # 내장 가상 회원·수업은 치우고 명단만 보이게 한다
            for table in ("attendance_history", "attendance", "pass_history", "slots", "members"):
                conn.execute(f"DELETE FROM {table}")
            members = roster_members(text)
            week = week_dates(today)
            since = active_since(week)
            conn.execute("INSERT OR REPLACE INTO metadata VALUES ('week_start', ?)", (week["월"],))
            slot_groups = {}
            for n, m in enumerate(members, start=1):
                member_id = f"r{n}"
                weekly = m["weekly"] if m["weekly"] in (1, 2, 3) else 1
                pass_start = m["renewal"] or m["start"] or ""
                active = pass_start >= since
                if active:
                    y, mo, d = (int(x) for x in pass_start.split("-"))
                    next_renewal = (date(y, mo, d) + timedelta(days=PASS_WINDOW_DAYS)).isoformat()
                else:
                    next_renewal = ""  # 화면에는 "미정"으로 보임. 옛 기록을 재등록 예정으로 세지 않는다.
                bits = ["시트 " + (m["slotText"] or "요일·시간 없음")]
                if m["renewalText"] and not m["renewal"]:
                    bits.append("재등록 " + m["renewalText"])
                if m["payment"]:
                    bits.append(m["payment"])
                if m["history"]:
                    bits.append(f"이전 등록 {m['history']}회")
                if not active:
                    bits.append(("마지막 등록 " + pass_start if pass_start else "등록일 없음") + " · 현재 수강 여부 확인")
                bits.append("잔여 미확인")
                note = " · ".join(bits)[:120]
                conn.execute(
                    "INSERT INTO members (id,name,coach,remaining,next_renewal,paid,lesson_note,weekly,pass_start,lesson_minutes)"
                    " VALUES (?,?,?,?,?,?,?,?,?,?)",
                    (member_id, m["name"], coach, PASS_PER_WEEKLY * weekly, next_renewal, 1 if m["payment"] else 0,
                     note, weekly, pass_start, LESSON_MINUTES))
                if m["time"] and active:
                    for day in m["days"]:
                        if day in week:
                            slot_groups.setdefault((week[day], m["time"], day), []).append(member_id)
            for (slot_date, time, day), ids in sorted(slot_groups.items()):
                slot_id = f"r-{slot_date}-{time.replace(':', '')}"
                conn.execute("INSERT INTO slots VALUES (?,?,?,?,?,?,?)",
                             (slot_id, slot_date, time, LESSON_MINUTES, "1코트", coach,
                              f"{day} {time} 레슨" + (f" ({len(ids)}명)" if len(ids) > 1 else "")))
                conn.executemany("INSERT INTO attendance(slot_id, member_id) VALUES (?,?)",
                                 [(slot_id, mid) for mid in ids])
            conn.execute("INSERT INTO metadata VALUES ('roster_seed', ?)", (digest,))
            conn.execute("INSERT OR REPLACE INTO metadata VALUES ('coach_labels', ?)",
                         (json.dumps(SEED_COACH_LABELS, ensure_ascii=False),))
            return {"skipped": False, "members": len(members),
                    "active": sum(1 for m in members if (m["renewal"] or m["start"] or "") >= since),
                    "weekStart": week["월"], "activeSince": since,
                    "slots": len(slot_groups),
                    "enrollments": sum(len(v) for v in slot_groups.values())}
    finally:
        conn.close()
