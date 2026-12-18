"""web/ 소스를 고친 뒤 build_standalone.py를 안 돌리면 GitHub Pages(docs/index.html)와
원테니스_체험판.html이 옛 화면으로 남는다(PR #10에서 실제로 발생). 커밋된 산출물이 최신인지 검사."""
import unittest
from pathlib import Path

from build_standalone import build


class BuildArtifactsTest(unittest.TestCase):
    def test_committed_standalone_files_match_web_sources(self):
        root = Path(__file__).resolve().parent
        expected = build(root)
        for name in ("원테니스_체험판.html", "docs/index.html"):
            self.assertEqual(expected, (root / name).read_text(encoding="utf-8"),
                             f"{name}이 web/와 다릅니다. `python3 build_standalone.py`를 실행해 다시 커밋하세요.")


if __name__ == "__main__":
    unittest.main()
