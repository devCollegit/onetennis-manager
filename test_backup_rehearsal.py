import sqlite3
import tempfile
import unittest
from contextlib import closing
from pathlib import Path

from rehearse_backup import backup_demo, run_rehearsal
from server import connect, get_state, initialize


class BackupRehearsalTest(unittest.TestCase):
    def test_rehearsal(self):
        run_rehearsal()

    def test_existing_target_is_unchanged_and_distinct_snapshot_matches(self):
        with tempfile.TemporaryDirectory() as root:
            source = Path(root) / "source.db"
            destination = Path(root) / "destination.db"
            initialize(source)
            destination.write_bytes(b"synthetic sentinel")
            with self.assertRaises(FileExistsError):
                backup_demo(source, destination)
            self.assertEqual(b"synthetic sentinel", destination.read_bytes())
            with self.assertRaises(FileExistsError):
                backup_demo(source, source)
            destination.unlink()
            original = source.read_bytes()
            backup_demo(source, destination)
            self.assertEqual(get_state(source, "admin"), get_state(destination, "admin"))
            self.assertEqual(original, source.read_bytes())

    def test_rejects_unknown_or_non_fixture_db_and_cleans_temporary_copy(self):
        with tempfile.TemporaryDirectory() as root:
            root = Path(root)
            other = root / "other.db"
            substitute = root / "substitute.db"
            destination = root / "destination.db"
            with closing(sqlite3.connect(other)) as conn, conn:
                conn.execute("CREATE TABLE other (id INTEGER PRIMARY KEY)")
            with self.assertRaises(sqlite3.DatabaseError):
                backup_demo(other, destination)
            initialize(substitute)
            with closing(connect(substitute)) as conn, conn:
                conn.execute("UPDATE members SET name=? WHERE id='m1'", ("가상 대체 이름",))
            with self.assertRaises(ValueError):
                backup_demo(substitute, destination)
            self.assertEqual({"other.db", "substitute.db"}, {path.name for path in root.iterdir()})


if __name__ == "__main__":
    unittest.main()
