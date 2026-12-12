"""Developer-only rehearsal: create, back up, and restore disposable synthetic data."""

import argparse
import os
import sqlite3
import tempfile
from contextlib import closing
from pathlib import Path

from server import ApiError, MEMBERS, StaffDemo, get_state, initialize, save_attendance, save_member_note


FIXTURE_MEMBERS = {member[0]: member[1] for member in MEMBERS}


def check_demo(conn):
    marker = conn.execute("SELECT value FROM metadata WHERE key='one_tennis_demo_schema'").fetchone()
    names = dict(conn.execute("SELECT id,name FROM members"))
    if marker != ("1",) or names != FIXTURE_MEMBERS:
        raise ValueError("이 도구는 원테니스 기본 가상 회원으로 만든 데모 DB에서만 동작합니다.")
    if list(conn.execute("PRAGMA integrity_check")) != [("ok",)]:
        raise ValueError("SQLite 무결성 검사에 실패했습니다.")
    if conn.execute("PRAGMA foreign_key_check").fetchone() is not None:
        raise ValueError("SQLite 참조 무결성 검사에 실패했습니다.")


def backup_demo(source, destination):
    """Verify a fixture-only SQLite DB and atomically publish its copy, never overwrite."""
    source, destination = Path(source), Path(destination)
    if source.resolve() == destination.resolve() or os.path.lexists(destination):
        raise FileExistsError("이미 존재하는 파일은 덮어쓰지 않습니다.")
    fd, tmp_path = tempfile.mkstemp(prefix=".one-tennis-rehearsal-", suffix=".sqlite3", dir=destination.parent)
    os.close(fd)
    temporary = Path(tmp_path)
    try:
        source_uri = source.resolve().as_uri() + "?mode=ro"
        with closing(sqlite3.connect(source_uri, uri=True, timeout=5)) as existing:
            # Keep validation and backup on the same read snapshot.
            existing.execute("BEGIN")
            check_demo(existing)
            with closing(sqlite3.connect(temporary, timeout=5)) as copied:
                existing.backup(copied)
                check_demo(copied)
        # Publish atomically without replacing an existing name, even if it appeared
        # after the earlier check. Temporary file is on the same filesystem.
        os.link(temporary, destination)
    finally:
        temporary.unlink(missing_ok=True)


def require(condition, message):
    if not condition:
        raise RuntimeError(message)


def run_rehearsal():
    with tempfile.TemporaryDirectory(prefix="onetennis-backup-rehearsal-") as working:
        base = Path(working)
        source, snapshot, restored = (base / name for name in ("demo.sqlite3", "snapshot.sqlite3", "restored.sqlite3"))
        initialize(source)
        synthetic_note = "가상 수업: 포핸드 리듬 연습"
        save_member_note(source, "coach-a", {"memberId": "m1", "lessonNote": synthetic_note})
        payload = {"slotId": "s1", "memberId": "m1", "status": "present", "deducted": True}
        expected = save_attendance(source, "admin", payload, include_assignment=True)

        live_staff = StaffDemo()
        _, session = live_staff.login({"role": "coach-a", "code": live_staff.codes["coach-a"]})
        require(live_staff.role_for(session) == "coach-a", "가상 세션 사전 확인에 실패했습니다.")
        backup_demo(source, snapshot)

        save_member_note(source, "coach-a", {"memberId": "m1", "lessonNote": "스냅샷 이후 메모 변경"})
        save_attendance(source, "admin", {**payload, "status": "absent", "deducted": False})
        divergent = get_state(source, "admin", include_assignment=True)
        require(divergent != expected, "복사 이후 원본 변경을 확인하지 못했습니다.")

        backup_demo(snapshot, restored)
        imported = get_state(restored, "admin", include_assignment=True)
        require(imported == expected, "복구된 회원·수업·차감·이력이 백업 시점과 다릅니다.")
        member = next(m for m in imported["members"] if m["id"] == "m1")
        entry = imported["history"][0]
        require(member["remaining"] == 3 and member["lessonNote"] == synthetic_note and
                entry["memberId"] == "m1" and entry["balanceDelta"] == -1 and len(imported["history"]) == 1,
                "복구된 잔여·메모·차감 이력 확인에 실패했습니다.")

        try:
            StaffDemo().role_for(session)
        except ApiError as error:
            require(error.status == 401, "복구 서버의 세션 응답을 확인할 수 없습니다.")
        else:
            raise RuntimeError("이전 직원 세션이 새 프로세스에 남았습니다.")


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.parse_args()
    run_rehearsal()
    print("통과: 가상 SQLite 백업·복구 무결성, 회원 메모·출결·잔여 3회·차감 이력 복원.")
    print("통과: 이전 직원 세션 미복원, 기존 DB·운영 데이터 접근 없이 임시 파일 정리.")


if __name__ == "__main__":
    main()
