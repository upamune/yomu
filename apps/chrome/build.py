"""Build an unpacked Chrome extension and its release archive, offline."""
import json
import shutil
from pathlib import Path
from zipfile import ZIP_DEFLATED, ZipFile, ZipInfo

app = Path(__file__).resolve().parent
root = app.parents[1]
source = app / "src"
web = app.parent / "web" / "src"
version = (root / "VERSION").read_text().strip()
manifest = json.loads((source / "manifest.json.in").read_text())
manifest["version"] = version
dist = app / "dist"
archive = root / ".local" / "release-assets" / f"yomu-{version}-chrome.zip"
archive.parent.mkdir(exist_ok=True, parents=True)
if dist.exists():
    shutil.rmtree(dist)
dist.mkdir()
(dist / "manifest.json").write_text(json.dumps(manifest, ensure_ascii=False, indent=2) + "\n")
for name in ("tokens.css", "wordmark.svg"):
    shutil.copyfile(web / name, dist / name)
for name in ("options.html", "options.js", "popup.html", "popup.js", "style.css",
             "theme.js", "urls.js", "worker.js", *manifest["icons"].values()):
    (dist / name).parent.mkdir(exist_ok=True)
    shutil.copyfile(source / name, dist / name)
with ZipFile(archive, "w") as bundle:
    for path in sorted(dist.rglob("*")):
        if path.is_file():
            info = ZipInfo(path.relative_to(dist).as_posix())
            info.external_attr = 0o100644 << 16
            bundle.writestr(info, path.read_bytes(), compress_type=ZIP_DEFLATED)
print(dist.relative_to(root), archive.relative_to(root))
