"""Dockerfile이 server.py가 import하는 로컬 모듈을 모두 복사하는지 확인한다(Render 기동 실패 재발 방지)."""
import re
import unittest
from pathlib import Path

BASE = Path(__file__).resolve().parent


class DockerfileCopiesLocalImports(unittest.TestCase):
    def test_every_local_import_is_copied(self):
        source = (BASE / "server.py").read_text(encoding="utf-8")
        local = {m for m in re.findall(r"^from (\w+) import|^import (\w+)$", source, re.M) for m in m if m}
        local = {name for name in local if (BASE / f"{name}.py").exists()}
        copied = set(re.findall(r"\b(\w+)\.py\b", (BASE / "Dockerfile").read_text(encoding="utf-8")))
        missing = sorted(local - copied)
        self.assertEqual([], missing, f"Dockerfile COPY에 빠진 모듈: {missing}")


if __name__ == "__main__":
    unittest.main()
