"""Build one self-contained HTML file (Rust and Python standard library only)."""
from pathlib import Path
from base64 import b64encode
import subprocess

root = Path(__file__).resolve().parent
subprocess.run(["cargo", "build", "--release", "--lib", "--target", "wasm32-unknown-unknown"], cwd=root, check=True)
wasm = (root/"target/wasm32-unknown-unknown/release/dem_dong.wasm").read_bytes()
page = (root/"web/index.html").read_text(encoding="utf-8").replace("__INLINE_WASM__", b64encode(wasm).decode())
app = (root/"web/app.js").read_text(encoding="utf-8")
dist = root/"dist"
dist.mkdir(exist_ok=True)
(dist/"index.html").write_text(page+app+"\n</script>\n</body></html>\n", encoding="utf-8")
