"""Bake the same UI into a standalone browser-only demo."""
from pathlib import Path


def build(root):
    """web/ 세 파일을 하나의 HTML로 굽는다. 테스트가 커밋된 산출물과 비교할 수 있게 함수로 분리."""
    web = root / "web"
    html = (web / "index.html").read_text(encoding="utf-8")
    css = (web / "styles.css").read_text(encoding="utf-8")
    js = (web / "app.js").read_text(encoding="utf-8")
    css_link = '<link rel="stylesheet" href="styles.css">'
    js_link = '<script src="app.js" defer></script>'
    assert html.count(css_link) == html.count(js_link) == 1
    assert '<html lang="ko" data-mode="server">' in html
    assert "</script" not in js.lower() and "</style" not in css.lower()
    html = html.replace('data-mode="server"', 'data-mode="browser"', 1)
    html = html.replace(css_link, f"<style>\n{css.rstrip()}\n</style>", 1)
    html = html.replace(js_link, f"<script>\n{js.rstrip()}\n</script>", 1)
    return html


if __name__ == "__main__":
    root = Path(__file__).resolve().parent
    html = build(root)
    (root / "원테니스_체험판.html").write_text(html, encoding="utf-8")
    # GitHub Pages copy (static trial only; staff sign-in/XLSX need the local server).
    (root / "docs").mkdir(exist_ok=True)
    (root / "docs" / "index.html").write_text(html, encoding="utf-8")
    (root / "docs" / ".nojekyll").write_text("", encoding="utf-8")
